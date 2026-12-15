// configStore 的读写与轮询动作：落盘重试、加载、轮询、去抖保存、设备启用状态初始化。
import type { StoreApi } from "zustand";
import {
  friendlyError,
  readConfig,
  readConfigChecked,
  repairStaleAcl,
  writeConfig,
} from "../lib/api";
import { buildToml, parseConfigWithTail } from "../lib/toml";
import { effectsEqual } from "../lib/effects";
import {
  blocksEqualShape,
  ensureBlockIds,
  mergeBlockIds,
} from "../lib/blocks";
import type { ConfigInputs, ConfigStore } from "./configStoreTypes";
import { normalizeEffects, numberInputFocused } from "./configStorePure";

type ConfigSet = StoreApi<ConfigStore>["setState"];
type ConfigGet = StoreApi<ConfigStore>["getState"];

export type ConfigIoActions = Pick<
  ConfigStore,
  | "setErrorSink"
  | "setNotifySink"
  | "setInputs"
  | "setPollPaused"
  | "writeConfigSafe"
  | "load"
  | "poll"
  | "scheduleSave"
  | "cancelSave"
  | "flushSave"
  | "ensureIds"
  | "initDeviceTuning"
  | "forceReload"
  | "markDirty"
  | "writableBlocks"
>;

export function createConfigIo(
  set: ConfigSet,
  get: ConfigGet,
): ConfigIoActions {
  return {
    setErrorSink(sink) {
      set({ errorSink: sink });
    },

    setNotifySink(sink) {
      set({ notifySink: sink });
    },

    setInputs(next: ConfigInputs) {
      const cur = get().inputs;
      const sameCtx =
        cur.channelCtx.mode === next.channelCtx.mode &&
        cur.channelCtx.first === next.channelCtx.first &&
        cur.channelCtx.active === next.channelCtx.active;
      const sameGuids =
        cur.deviceGuids.length === next.deviceGuids.length &&
        cur.deviceGuids.every((g, i) => g === next.deviceGuids[i]);
      if (cur.selectedGuid === next.selectedGuid && sameCtx && sameGuids) return;
      set({ inputs: next });
    },

    setPollPaused(paused) {
      if (get().pollPaused !== paused) set({ pollPaused: paused });
    },

    // 旧 GUID 迁移后 config.toml 可能继承管理员 ACL；首次写入遇权限错误
    // 时修一次 ACL 再重试。这是 App 内唯一会触发提权的路径（走 CLI fix-acl）。
    async writeConfigSafe(guid, content) {
      const { aclRepairRef } = get();
      try {
        await writeConfig(guid, content);
        return;
      } catch (e: unknown) {
        const msg = String(e);
        // 两边文案都要认：Rust 抛 "os error 5 / 拒绝访问"，
        // Electron 抛 "EPERM: operation not permitted"。
        const denied =
          /os error 5|access is denied|拒绝访问|permission|eperm|operation not permitted/i.test(
            msg,
          );
        if (denied && !aclRepairRef.current.has(guid)) {
          aclRepairRef.current.add(guid);
          await repairStaleAcl(guid);
          await writeConfig(guid, content);
          return;
        }
        throw e;
      }
    },

    async load() {
      const guid = get().inputs.selectedGuid;
      if (!guid) return;
      const seq = get().loadSeq + 1;
      // 只清 loadedGuid（新数据归属），不清 displayGuid：页面继续显示上一台的数据与滚动位置，
      // 直到下面与 blocks 同一步写入新设备。换数据与换页必须原子，否则会闪旧内容帧。
      set({ loadSeq: seq, loaded: false, loadedGuid: null });
      get().configRevisionRef.current = null;
      try {
        const text = await readConfig(guid);
        if (get().loadSeq !== seq) return;
        try {
          const parsed = parseConfigWithTail(text);
          set({
            blocks: ensureBlockIds(parsed.blocks),
            effects: normalizeEffects(parsed.effects),
            configChannelMode: parsed.channelMode,
            displayGuid: guid,
          });
          get().tailRef.current = parsed.tail;
          // 自愈：文件含 driver 不认的键（如 release_ms）→ driver 拒载该文件（降级
          // passthrough 无 EQ）。置脏后 useConfig 的保存 effect 会用净化后的模型重写一次。
          if (parsed.droppedRemovedKeys) get().dirtyRef.current = true;
          set((s) => ({
            tuningMap:
              s.tuningMap[guid] === parsed.enabled
                ? s.tuningMap
                : { ...s.tuningMap, [guid]: parsed.enabled },
          }));
        } catch {
          set({ blocks: [], configChannelMode: false, displayGuid: guid });
          get().tailRef.current = "";
        }
        get().errorSink?.("");
        set({ loaded: true, loadedGuid: guid });
      } catch (e: unknown) {
        if (get().loadSeq !== seq) return;
        set({ blocks: [], configChannelMode: false, displayGuid: guid });
        get().tailRef.current = "";
        get().errorSink?.(friendlyError(e));
        set({ loaded: true, loadedGuid: guid });
      }
    },

    // 监控 config 目录热更新：外部/驱动改写 config.toml 时自动刷新 UI（编辑中跳过，避免覆盖手头改动）
    poll() {
      const { inputs, dirtyRef, configRevisionRef, saveSeq } = get();
      const guid = inputs.selectedGuid;
      if (!guid || dirtyRef.current || numberInputFocused()) return;
      const seq = saveSeq.current;
      const first = inputs.channelCtx.first;
      readConfigChecked(guid, configRevisionRef.current)
        .then((res) => {
          if (!res) return;
          // 发起后又有编辑或保存成功：这份文本可能早于当前编辑，丢弃并等下一轮
          if (saveSeq.current !== seq) return;
          configRevisionRef.current = res.revision;
          // 内容未变：后端已短路，不回传文本，前端省去解析
          // 数字输入框聚焦时同样不回读：写盘夹取后磁盘值可能 ≠ 输入中的临时值
          //（如想打 50、先按了 5），回读会把半截数字替换掉；失焦收口后两者一致再恢复。
          if (res.text == null || dirtyRef.current || numberInputFocused())
            return;
          const parsed = parseConfigWithTail(res.text);
          get().tailRef.current = parsed.tail;
          set({ configChannelMode: parsed.channelMode });
          set((s) => ({
            tuningMap:
              s.tuningMap[guid] === parsed.enabled
                ? s.tuningMap
                : { ...s.tuningMap, [guid]: parsed.enabled },
          }));
          set((s) => {
            const next = normalizeEffects(parsed.effects);
            return { effects: effectsEqual(s.effects, next) ? s.effects : next };
          });
          set((s) => {
            const next = parsed.blocks;
            if (
              s.blocks.length === next.length &&
              s.blocks.every((b, i) => blocksEqualShape(b, next[i], first))
            ) {
              return { blocks: s.blocks };
            }
            return { blocks: mergeBlockIds(s.blocks, next, first) };
          });
        })
        .catch(() => {});
    },

    // 自动保存（300ms 去抖，原子写由 Rust 侧负责）
    scheduleSave() {
      const { inputs, loaded, dirtyRef, saveTimer } = get();
      const guid = inputs.selectedGuid;
      if (!guid || !loaded || !dirtyRef.current) return;
      window.clearTimeout(saveTimer.id);
      saveTimer.id = window.setTimeout(() => {
        get().flushSave();
      }, 300);
    },

    cancelSave() {
      const { saveTimer } = get();
      window.clearTimeout(saveTimer.id);
      saveTimer.id = undefined;
    },

    flushSave() {
      const s = get();
      const guid = s.inputs.selectedGuid;
      if (!guid || !s.dirtyRef.current) return;
      window.clearTimeout(s.saveTimer.id);
      s.saveTimer.id = undefined;
      const seq = ++s.saveSeq.current;
      const effective = s.tuningMap[guid] ?? true;
      const content =
        buildToml(s.blocks, effective, s.effects, s.inputs.channelCtx) +
        s.tailRef.current;
      void s
        .writeConfigSafe(guid, content)
        .then(() => {
          const cur = get();
          if (cur.saveSeq.current === seq) cur.dirtyRef.current = false;
          cur.configRevisionRef.current = null;
        })
        .catch((e: unknown) => get().errorSink?.(friendlyError(e)));
    },

    // 兜底：任何 blocks 变化后给缺失稳定 id 的块补 id（拖拽依赖稳定键）
    ensureIds() {
      const prev = get().blocks;
      if (prev.every((b) => b.id)) return;
      set({ blocks: ensureBlockIds(prev) });
    },

    // 设备列表加载后：为每个未缓存的设备读取启用状态，
    // 保证标签页调音开关初次打开就显示正确，避免停在默认“开”。
    initDeviceTuning() {
      const { inputs, initReq } = get();
      if (inputs.deviceGuids.length === 0) return;
      for (const guid of inputs.deviceGuids) {
        if (initReq.current.has(guid)) continue;
        initReq.current.add(guid);
        readConfig(guid)
          .then((text) => {
            initReq.current.delete(guid);
            const parsed = parseConfigWithTail(text);
            set((s) => ({
              tuningMap:
                s.tuningMap[guid] !== undefined
                  ? s.tuningMap
                  : { ...s.tuningMap, [guid]: parsed.enabled },
            }));
          })
          .catch(() => {
            // 读取失败不写死启用状态：下次设备列表变化或刷新时重试。
            initReq.current.delete(guid);
          });
      }
    },

    // 强制重新读取磁盘配置（导入到当前设备等场景，selectedGuid 未变时不会触发加载 effect）。
    forceReload() {
      get().dirtyRef.current = false;
      get().configRevisionRef.current = null;
      set((s) => ({ reloadNonce: s.reloadNonce + 1 }));
    },

    markDirty() {
      get().saveSeq.current += 1;
      get().dirtyRef.current = true;
    },

    writableBlocks() {
      const { blocks, inputs } = get();
      return inputs.channelCtx.mode
        ? blocks
        : blocks.filter(
            (b) => !b.channel || b.channel === inputs.channelCtx.first,
          );
    },
  };
}
