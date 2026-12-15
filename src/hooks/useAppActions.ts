// App 顶层的设备/视图动作：瞬时选择清理、换设备与换页副作用、顶栏与导入导出回调。
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { Device } from "../lib/model";
import { exportConfig, friendlyError, writeConfig } from "../lib/api";
import { parseConfigWithTail } from "../lib/toml";
import { useUiStore } from "../stores/uiStore";
import { t } from "../lib/i18n/core";
import { DEVICE_SETTLE_MS } from "../lib/viewMotion";
import { driveFor } from "../lib/edgetint/renderLoop";

interface UseAppActionsOptions {
  selectedGuid: string | null;
  selected: Device | null | undefined;
  installedDevices: Device[];
  cfgGuid: string | null;
  displayGuid: string | null;
  channelOn: boolean;
  channelNames: string[];
  fs: number;
  setSelectedGuid: (guid: string | null) => void;
  setChannelOn: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveChannel: (ch: string) => void;
  forceReload: () => void;
  setChannelPreampMode: (on: boolean, channelNames: string[]) => void;
  normalizeChainGain: (
    fs: number,
    channelNames: string[],
    channelOn: boolean,
  ) => void;
  blocksDragApi: { cancelDrag: () => void };
  effectsDragApi: { cancelDrag: () => void };
  setSelectedIds: React.Dispatch<React.SetStateAction<string[]>>;
  setCopyOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setUninstallTarget: (d: Device) => void;
  toggleMaximize: () => Promise<void> | void;
  notify: (msg: string) => void;
}

export function useAppActions({
  selectedGuid,
  selected,
  installedDevices,
  cfgGuid,
  displayGuid,
  channelOn,
  channelNames,
  fs,
  setSelectedGuid,
  setChannelOn,
  setActiveChannel,
  forceReload,
  setChannelPreampMode,
  normalizeChainGain,
  blocksDragApi,
  effectsDragApi,
  setSelectedIds,
  setCopyOpen,
  setUninstallTarget,
  toggleMaximize,
  notify,
}: UseAppActionsOptions) {
  /**
   * 设备页换页的 key：跟**数据归属**（displayGuid）走，不跟点击（selectedGuid）走。
   *
   * load() 是异步的：点标签到 readConfig 回来之间，store 里还是上一台的 blocks。
   * 若点下即换页，新容器（scrollTop=0）会先渲染上一台旧内容，旧页滚在半空时
   * 观感是「旧页被生硬切到顶部」闪一下、数据到位后再换一次。
   * displayGuid 与 blocks 在 configStore.load() 里同一步写入，因此「换数据」与「换页」
   * 落在同一帧：退场元素带着的仍是上一台的 props，旧页连同滚动位置原地驻留到新数据
   * 就绪才硬切，与通道态恢复（useChannelState 等 loadedGuid）同一门槛。
   */
  const pageGuid = cfgGuid === null ? null : displayGuid;

  // 设备页是**硬切**（不补间），换页只产生一次 childList 变更，MutationObserver 已会排一次全量重绘；
  // 这段窗口是保险：新页面首帧的几何/配色若晚一两帧才稳定，画布不至于停在上一轮的染色上。
  // 画布是独立图层（`mix-blend-mode: screen` 压在内容之上），晚一帧就是「页面已经换掉、画布还在显示旧染色」。
  // 用 useLayoutEffect（绘制前）而不是 useEffect：rAF 仍在这一帧绘制前跑，画布与换页同帧对齐。
  // 滚动位置由重挂载天然复位：`.device-page` 按设备重挂载，`.tuning-scroll` 在它内部。
  // 依赖是 pageGuid（真正换页的时刻）而不是 selectedGuid（点标签时刻，换页还没发生）。
  useLayoutEffect(() => {
    driveFor(DEVICE_SETTLE_MS, "full");
  }, [pageGuid]);

  // 框选与复制浮窗都是锚定内容层的瞬态 UI：打开任何浮窗 / 切换视图 / 换设备
  // 前先清掉，否则会悬空在浮窗点击层（原 openSettings 注释，多处同因）。
  const clearTransientSelection = useCallback(() => {
    setSelectedIds([]);
    setCopyOpen(false);
  }, []);

  // 设备切换时保存旧设备通道状态并恢复新设备通道状态（逐设备记忆，
  // 原逻辑在通道记忆 effect 内一并清空选中）。
  const prevGuidClearRef = useRef<string | null>(selectedGuid);
  useEffect(() => {
    if (prevGuidClearRef.current === selectedGuid) return;
    prevGuidClearRef.current = selectedGuid;
    clearTransientSelection();
  }, [clearTransientSelection, selectedGuid]);

  const handleChannelChange = useCallback(
    (ch: string) => {
      setActiveChannel(ch);
      clearTransientSelection();
    },
    [clearTransientSelection],
  );
  const handleCurveChannelChange = useCallback(
    (v: string) => {
      if (channelOn) {
        setActiveChannel(v);
        clearTransientSelection();
      }
    },
    [channelOn, clearTransientSelection],
  );
  const handleToggleCopy = useCallback(() => setCopyOpen((o) => !o), []);
  const handleToggleMaximize = useCallback(() => void toggleMaximize(), [toggleMaximize]);
  const handleInstalled = useCallback(
    (name: string) => notify(t("notify.installed", { name })),
    [notify],
  );
  const openUninstall = useCallback(
    (d: Device) => {
      clearTransientSelection();
      setUninstallTarget(d);
    },
    [clearTransientSelection, setUninstallTarget],
  );

  const toggleChannel = useCallback(() => {
    clearTransientSelection();
    // 基准电平的拆分/合并（配置域逻辑）在 configStore 内完成；传入切换前的 channelOn。
    setChannelPreampMode(channelOn, channelNames);
    setChannelOn((v) => !v);
    // 语义视图也按声道过滤（`PresetView` 的 `visible`），
    // 声道切换入口是曲线卡上的选择器，两个视图都能用。
    blocksDragApi.cancelDrag();
    effectsDragApi.cancelDrag();
  }, [
    channelOn,
    channelNames,
    setChannelPreampMode,
    setChannelOn,
    clearTransientSelection,
    blocksDragApi.cancelDrag,
    effectsDragApi.cancelDrag,
  ]);

  const openSettings = useCallback(() => {
    clearTransientSelection();
    useUiStore.getState().setSettingsOpen(true);
  }, [clearTransientSelection]);
  const openInstall = useCallback(() => {
    clearTransientSelection();
    useUiStore.getState().setInstallOpen(true);
  }, [clearTransientSelection]);
  const openImport = useCallback(() => {
    clearTransientSelection();
    const ui = useUiStore.getState();
    ui.setImportDeviceGuid(selectedGuid ?? installedDevices[0]?.guid ?? null);
    ui.setImportOpen(true);
  }, [clearTransientSelection, selectedGuid, installedDevices]);
  const handleImport = useCallback(
    async (guid: string, content: string) => {
      try {
        const parsed = parseConfigWithTail(content);
        if (parsed.tail.trim()) {
          notify(t("import.fail.unknown"));
          return;
        }
        await writeConfig(guid, content);
        setSelectedGuid(guid);
        forceReload();
        useUiStore.getState().setImportOpen(false);
        notify(t("import.success"));
      } catch (e) {
        notify(t("import.fail.detail", { detail: friendlyError(e) }));
      }
    },
    [notify, setSelectedGuid, forceReload],
  );
  const handleExport = useCallback(() => {
    if (!selectedGuid) return;
    exportConfig(selectedGuid, selected?.name ?? "").catch((e: unknown) =>
      notify(t("export.fail.detail", { detail: friendlyError(e) })),
    );
  }, [selectedGuid, selected?.name, notify]);

  const normalizeGain = useCallback(() => {
    normalizeChainGain(fs, channelNames, channelOn);
  }, [normalizeChainGain, fs, channelNames, channelOn]);

  return {
    pageGuid,
    clearTransientSelection,
    handleChannelChange,
    handleCurveChannelChange,
    handleToggleCopy,
    handleToggleMaximize,
    handleInstalled,
    openUninstall,
    toggleChannel,
    openSettings,
    openInstall,
    openImport,
    handleImport,
    handleExport,
    normalizeGain,
  };
}
