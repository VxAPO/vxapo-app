// configStore 的配置编辑动作：预设应用、频段/块/效果器增删改、通道模式与归一化。
import type { StoreApi } from "zustand";
import { friendlyError, readConfig } from "../lib/api";
import type { Block, EffectItem, PeqBandKind, PresetLibraryEntry } from "../lib/model";
import { buildToml, parseConfigWithTail } from "../lib/toml";
import {
  applySemanticStrength,
  defaultEffectParams,
} from "../lib/effects";
import { nextGroupName, type BandPatch } from "../lib/blocks";
import { getLang, t } from "../lib/i18n/core";
import { planNormalize } from "../lib/normalize";
import { fmtDb1 } from "../lib/format";
import type { ConfigStore } from "./configStoreTypes";
import { normalizeEffects } from "./configStorePure";

type ConfigSet = StoreApi<ConfigStore>["setState"];
type ConfigGet = StoreApi<ConfigStore>["getState"];

export type ConfigEditActions = Pick<
  ConfigStore,
  | "applyPreset"
  | "addBand"
  | "addEffect"
  | "removeEffect"
  | "toggleEffect"
  | "patchEffectParam"
  | "patchEffectSemantic"
  | "removeBlock"
  | "removeGroup"
  | "patchBlock"
  | "patchBand"
  | "deviceTuningOn"
  | "setChannelPreampMode"
  | "normalizeChainGain"
  | "toggleDeviceTuning"
>;

export function createConfigEdits(
  set: ConfigSet,
  get: ConfigGet,
): ConfigEditActions {
  return {
    applyPreset(p: PresetLibraryEntry) {
      const s = get();
      const ctx = s.inputs.channelCtx;
      const blocks = s.blocks;
      const counts: Record<string, number> = {};
      let total = 0;
      const writable = s.writableBlocks();
      total = writable.reduce((n, b) => n + b.bands.length, 0);
      if (ctx.mode) {
        for (const b of blocks) {
          const ch = b.channel ?? ctx.first;
          counts[ch] = (counts[ch] ?? 0) + b.bands.length;
        }
      } else {
        counts[ctx.first] = total;
      }
      const current = ctx.mode ? (counts[ctx.active] ?? 0) : total;
      if (current + p.bands.length > 31) {
        s.notifySink?.(t("notify.maxBands", { current, add: p.bands.length }));
        return undefined;
      }
      const lang = getLang();
      const groupBase = lang === "en" ? (p.group_en ?? p.group) : p.group;
      const groups = new Set(
        blocks.map((b) => b.group).filter((g): g is string => !!g),
      );
      const group = nextGroupName(groupBase, groups);
      get().markDirty();
      set((prev) => ({
        blocks: [
          ...prev.blocks,
          ...p.bands.map((b) => {
            const name = lang === "en" ? (b.name_en ?? b.name) : b.name;
            return {
              id: crypto.randomUUID(),
              group,
              // 段名缺省**就留缺省**，不拿预设名兜底：`semanticName` 会回退到按 fc 推出的
              // 感知标签（语义视图的默认映射），那条路径与语言无关，切语言时由
              // `displayBandName` 翻成当前语言，所以「留空」的段同样能反查。
              // 若这里兜底成预设名，段卡会显示预设名（既不是默认映射、也无从翻译）。
              ...(name ? { name } : {}),
              enabled: true,
              channel: ctx.mode ? ctx.active : undefined,
              bands: [
                {
                  fc: b.fc,
                  gain_db: b.gain_db,
                  q: b.q,
                  ...(b.kind ? { kind: b.kind } : {}),
                },
              ],
            };
          }),
        ],
      }));
      return group;
    },

    addBand(kind: PeqBandKind = "peaking", channel?: string) {
      const s = get();
      const ctx = s.inputs.channelCtx;
      const counts: Record<string, number> = {};
      if (ctx.mode) {
        for (const b of s.blocks) {
          const ch = b.channel ?? ctx.first;
          counts[ch] = (counts[ch] ?? 0) + b.bands.length;
        }
      }
      const writable = s.writableBlocks();
      const total = ctx.mode
        ? undefined
        : writable.reduce((n, b) => n + b.bands.length, 0);
      const current = ctx.mode ? (counts[ctx.active] ?? 0) : (total ?? 0);
      if (current >= 31) {
        s.notifySink?.(t("notify.maxBandsChannel"));
        return;
      }
      s.markDirty();
      set((prev) => ({
        blocks: [
          ...prev.blocks,
          {
            id: crypto.randomUUID(),
            enabled: true,
            channel: ctx.mode ? (channel ?? ctx.active) : undefined,
            bands: [
              kind === "low_shelf"
                ? { fc: 200, gain_db: 0, q: 0.707, kind }
                : kind === "high_shelf"
                  ? { fc: 6000, gain_db: 0, q: 0.707, kind }
                  : kind === "low_pass"
                    ? { fc: 1000, gain_db: 0, q: 0.707, kind }
                    : kind === "high_pass"
                      ? { fc: 80, gain_db: 0, q: 0.707, kind }
                      : { fc: 1000, gain_db: 0, q: 1, kind: "peaking" },
            ],
          },
        ],
      }));
    },

    addEffect(type: string) {
      const ctx = get().inputs.channelCtx;
      get().markDirty();
      set((prev) => {
        const channels = type === "preamp" && ctx.mode ? [ctx.active] : undefined;
        const id = `${type}:${channels?.length ? channels.join(",") : "all"}`;
        if (prev.effects.some((e) => e.id === id))
          return { effects: prev.effects };
        const item = {
          id,
          type,
          enabled: true,
          params: defaultEffectParams(type),
          ...(channels ? { channels } : {}),
        };
        // preamp 是前置基准增益：默认放在链首，后续效果器串联在它之后。
        return {
          effects:
            type === "preamp"
              ? [item, ...prev.effects]
              : [...prev.effects, item],
        };
      });
    },

    removeEffect(id: string) {
      get().markDirty();
      set((prev) => ({ effects: prev.effects.filter((e) => e.id !== id) }));
    },

    toggleEffect(id: string) {
      get().markDirty();
      set((prev) => ({
        effects: prev.effects.map((e) =>
          e.id === id ? { ...e, enabled: !e.enabled } : e,
        ),
      }));
    },

    patchEffectParam(id: string, key: string, value: number | string) {
      get().markDirty();
      set((prev) => ({
        effects: prev.effects.map((e) =>
          e.id === id
            ? { ...e, params: { ...(e.params ?? {}), [key]: value } }
            : e,
        ),
      }));
    },

    patchEffectSemantic(id: string, strength: number) {
      get().markDirty();
      set((prev) => ({
        effects: prev.effects.map((e) =>
          e.id === id
            ? {
                ...e,
                params: applySemanticStrength(e.type, strength, {
                  ...defaultEffectParams(e.type),
                  ...(e.params ?? {}),
                }),
              }
            : e,
        ),
      }));
    },

    removeBlock(idx: number) {
      get().markDirty();
      set((prev) => ({ blocks: prev.blocks.filter((_, i) => i !== idx) }));
    },

    removeGroup(label: string) {
      get().markDirty();
      set((prev) => ({ blocks: prev.blocks.filter((b) => b.group !== label) }));
    },

    patchBlock(idx: number, patch: Partial<Block>) {
      get().markDirty();
      set((prev) => ({
        blocks: prev.blocks.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
      }));
    },

    patchBand(blockIdx: number, bandIdx: number, patch: BandPatch) {
      get().markDirty();
      set((prev) => ({
        blocks: prev.blocks.map((b, i) =>
          i === blockIdx
            ? {
                ...b,
                // 频率变了，语义标签就该跟着频响走：清掉旧名字让 semanticName 回退到感知标签
                ...(patch.fc !== undefined ? { name: undefined } : {}),
                bands: b.bands.map((band, j) =>
                  j === bandIdx ? { ...band, ...patch } : band,
                ),
              }
            : b,
        ),
      }));
    },

    deviceTuningOn(guid: string) {
      return get().tuningMap[guid] ?? true;
    },

    setChannelPreampMode(on: boolean, channelNames: string[]) {
      const first = channelNames[0] ?? "L";
      get().markDirty();
      set((prev) => {
        if (!on) {
          // 开启通道选择器：全局基准电平拆成每声道一个
          const globalPreamp = prev.effects.find(
            (e) => e.type === "preamp" && !e.channels?.length,
          );
          if (!globalPreamp) return { effects: prev.effects };
          const gain =
            typeof globalPreamp.params?.gain_db === "number"
              ? globalPreamp.params.gain_db
              : 0;
          const perChannel = channelNames.map((ch) => ({
            id: `preamp:${ch}`,
            type: "preamp" as const,
            enabled: globalPreamp.enabled,
            params: { gain_db: gain },
            channels: [ch],
          }));
          return {
            effects: [
              ...perChannel,
              ...prev.effects.filter((e) => e.type !== "preamp"),
            ],
          };
        }
        // 关闭通道选择器：块与基准电平一起**合并到首声道**，只留无声道标识或首声道的块，并抹掉声道标识。
        // 这条与 buildToml 在 mode=false 时的落盘口径完全相同（只写首声道的块、且不写 channels），于是
        // 内存与文件同一步到位。若只合并 effects，别的声道的块会继续留在内存里、等 2s 轮询读到新文件才
        // 消失，那期间语义视图会把它们画出来、随后又消失，表现为「关掉选择器后右声道的卡片显示一会再消失」。
        // 代价是这些块连同它们的频段一起被丢弃，这是「关闭＝真合并」的既定语义。
        const merged = prev.blocks.some((b) => b.channel)
          ? prev.blocks
              .filter((b) => !b.channel || b.channel === first)
              .map((b) => (b.channel ? { ...b, channel: undefined } : b))
          : prev.blocks;
        const firstPreamp = prev.effects.find(
          (e) => e.type === "preamp" && e.channels?.includes(first),
        );
        if (!firstPreamp) return { blocks: merged, effects: prev.effects };
        const gain =
          typeof firstPreamp.params?.gain_db === "number"
            ? firstPreamp.params.gain_db
            : 0;
        return {
          blocks: merged,
          effects: [
            {
              id: "preamp:all",
              type: "preamp" as const,
              enabled: firstPreamp.enabled,
              params: { gain_db: gain },
            },
            ...prev.effects.filter((e) => e.type !== "preamp"),
          ],
        };
      });
    },

    normalizeChainGain(
      fs: number,
      channelNames: string[],
      channelOn: boolean,
    ) {
      const s = get();
      const { updates } = planNormalize(
        s.blocks,
        s.effects,
        channelNames,
        channelOn,
        fs,
      );
      if (!updates.length) {
        s.notifySink?.(t("normalize.title.disabled"));
        return;
      }
      s.markDirty();
      set((prev) => {
        let next = prev.effects;
        const created: EffectItem[] = [];
        for (const u of updates) {
          const item: EffectItem = {
            id: u.id,
            type: "preamp",
            enabled: true,
            params: { gain_db: u.gain_db },
            ...(u.channels ? { channels: u.channels } : {}),
          };
          const idx = next.findIndex((e) => e.id === u.id);
          if (idx < 0) created.push(item);
          else next = next.map((e, i) => (i === idx ? item : e));
        }
        // 新建的 preamp 默认置链首；已有 preamp 原地更新（尊重用户手动排序）。
        return { effects: [...created, ...next] };
      });
      if (channelOn) {
        const summary = updates
          .map((u) => `${u.channels?.[0]} ${fmtDb1(u.gain_db)} dB`)
          .join("，");
        s.notifySink?.(t("notify.normalizedByChannel", { summary }));
      } else {
        const u = updates[0];
        s.notifySink?.(t("notify.normalized", { db: fmtDb1(u.gain_db) }));
      }
    },

    toggleDeviceTuning(guid: string) {
      const next = !get().deviceTuningOn(guid);
      set((prev) => ({ tuningMap: { ...prev.tuningMap, [guid]: next } }));
      if (guid === get().inputs.selectedGuid) {
        // 当前设备：走自动保存（buildToml 会带上 enabled）。
        get().markDirty();
      } else {
        // 非当前设备：直接改写目标配置的 enabled（只翻转总开关，不动内容），
        // 否则切过去会被磁盘旧值覆盖。
        readConfig(guid)
          .then((text) => {
            const parsed = parseConfigWithTail(text);
            // 目标设备自己的声道口径：当前设备的通道模式与首声道对目标配置不适用，
            // 套用会把目标设备的声道块改写成当前设备的声道分配。
            const first = parsed.blocks.find((b) => b.channel)?.channel ?? "L";
            const content =
              buildToml(
                parsed.blocks,
                next,
                normalizeEffects(parsed.effects),
                { mode: parsed.channelMode, first, active: first },
              ) + parsed.tail;
            return get().writeConfigSafe(guid, content);
          })
          .catch((e: unknown) => get().errorSink?.(friendlyError(e)));
      }
    },
  };
}
