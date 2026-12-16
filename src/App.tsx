import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import "./App.css";
import "./new.css";
import { channelNamesFor } from "./lib/channels";
import { snapPx } from "./lib/snap";
import { useConfig } from "./hooks/useConfig";
import { useDevices } from "./hooks/useDevices";
import { useSelectionStore } from "./stores/selectionStore";
import { useUiStore } from "./stores/uiStore";
import NoDeviceHint from "./components/NoDeviceHint";
import MarqueeBox from "./components/MarqueeBox";
import ViewStage from "./components/ViewStage";
import AppOverlays from "./components/AppOverlays";
import { useTheme } from "./hooks/useTheme";
import { useWindowControls } from "./hooks/useWindowControls";
import OverlayScrollbar from "./components/OverlayScrollbar";
import RootStartupLoading from "./components/RootStartupLoading";
import { useChannelState } from "./hooks/useChannelState";
import { useGlassRing } from "./hooks/useGlassRing";
import { useEdgeTintLayer } from "./hooks/useEdgeTintLayer";
import { usePresetActions } from "./hooks/usePresetActions";
import { useMarqueeSelection } from "./hooks/useMarqueeSelection";
import {
  useViewAnimation,
} from "./hooks/useViewAnimation";
import { useAppDerived } from "./hooks/useAppDerived";
import { useAppActions } from "./hooks/useAppActions";
import CurvePanel from "./components/CurvePanel";
import DevicePropsCard from "./components/DevicePropsCard";
import DeviceTabs from "./components/DeviceTabs";
import SelectionToolbar from "./components/SelectionToolbar";
import Sidebar from "./components/Sidebar";
import StaleInstallBanner from "./components/StaleInstallBanner";
import TopBar from "./components/TopBar";

/** 底部悬浮条预留高度：保证最后一行卡片能完全滚到悬浮条上方 */
const BOTTOM_BAR_PAD = 400;

export default function App() {
  // 错误条 / Toast / 对话框开关收进 uiStore。
  const loadErr = useUiStore((s) => s.loadErr);
  const notify = useUiStore((s) => s.notify);
  const installBusy = useUiStore((s) => s.installBusy);

  const {
    selectedGuid,
    setSelectedGuid,
    selected,
    loading,
    installedDevices,
    setUninstallTarget,
    staleInstalls,
    staleBusy,
    migrateStaleSafe,
    cleanupStaleSafe,
  } = useDevices(installBusy);
  const { theme, setTheme } = useTheme();

  // 设备页换页是 keyed 单提交硬切（见下方 JSX 注释）：同一 commit 里卸旧页、挂新页，
  // 没有跨帧空档，也没有「带着旧 props 淡出的退场实例」。数据侧即时跟随选中设备即可：
  // 不同设备的曲线本来就不同，跟着页面一起换才是对的观感；「换数据与换页同帧」由
  // configStore.displayGuid 保证（与 blocks 同一步写入）。
  const channelNames = useMemo(() => channelNamesFor(selected?.channels), [selected?.channels]);
  const { channelOn, setChannelOn, setActiveChannel, effActiveChannel, firstChannel } =
    useChannelState(selectedGuid, channelNames);

  // 残留迁移/清理的错误上报已在 deviceStore 的 safe 动作内完成。

  // 配置域的「当前设备」输入：设备列表为空时按 null 传（useConfig 的 load() 对 null 早退）。
  const cfgGuid = installedDevices.length === 0 ? null : selectedGuid;

  const {
    blocks,
    setBlocks,
    effects,
    setEffects,
    markDirty,
    applyPreset,
    removeEffect,
    toggleEffect,
    patchEffectParam,
    patchEffectSemantic,
    removeBlock,
    removeGroup,
    patchBlock,
    patchBand,
    totalBands,
    channelBandCounts,
    tuningMap,
    configChannelMode,
    loaded,
    displayGuid,
    forceReload,
    toggleDeviceTuning,
    setChannelPreampMode,
    normalizeChainGain,
  } = useConfig(cfgGuid, {
    mode: channelOn,
    first: firstChannel,
    active: effActiveChannel,
  }, installedDevices.map((d) => d.guid));

  const { isMax, minimize, toggleMaximize, close } = useWindowControls();

  const { fs, curveSnap, peakGain, yTop, yBottom, channelCounts } = useAppDerived({
    blocks,
    effects,
    selected,
    channelOn,
    firstChannel,
    effActiveChannel,
    channelNames,
    channelBandCounts,
  });

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [bodyNode, setBodyNode] = useState<HTMLDivElement | null>(null);
  /** 拖拽悬浮层的挂载容器（`.content`）：挂在内容区外壳上，才压得住标签带且不被裁剪 */
  const [contentNode, setContentNode] = useState<HTMLElement | null>(null);
  const devFxRef = useRef<HTMLDivElement | null>(null);
  useGlassRing(devFxRef);
  useEdgeTintLayer(devFxRef);
  // 设备切换时滚动容器会重挂载：用回调 ref 把当前节点同步给滚动条，
  // 滚动条组件本身不卸载，才能做平滑淡出。
  const setBodyRef = useCallback((el: HTMLDivElement | null) => {
    bodyRef.current = el;
    setBodyNode(el);
  }, []);

  const [hintShift, setHintShift] = useState(0);

  // 空态提示行水平对齐顶栏视图切换的真实中心（左右按钮簇宽度不同，须按控件中心算）
  useLayoutEffect(() => {
    const scrollEl = bodyRef.current;
    const segEl = document.querySelector<HTMLElement>(".view-seg");
    if (!scrollEl || !segEl) return;
    const update = () => {
      const sRect = scrollEl.getBoundingClientRect();
      const v = segEl.getBoundingClientRect();
      // 提示行实际居中在滚动内容区（clientWidth 已排除滚动条），须用内容区中心算
      const sCenter = sRect.left + scrollEl.clientLeft + scrollEl.clientWidth / 2;
      setHintShift(snapPx(v.left + v.width / 2 - sCenter));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(scrollEl);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  // 选中集与工具栏联动由 selectionStore 承载。

  const {
    view,
    side,
    setSide,
    segDir,
    toolbarHidden,
    viewTransitionH,
    viewCollapsing,
    viewCollapseMs,
    viewMorph,
    viewRef,
      viewAnimatingRef,
    switchView,
    blocksDragApi,
    effectsDragApi,
    overlayClassForKey,
    overlayStyleForKey,
    effectOverlayClassForKey,
    handleStageAnimationComplete,
    hiddenStage,
    stageWarm,
  } = useViewAnimation({
    bodyRef,
    blocks,
    effects,
    setBlocks,
    setEffects,
    channelNames,
    markDirty,
    removeBlock,
    removeGroup,
    patchBlock,
    patchBand,
    toggleEffect,
    removeEffect,
    patchEffectSemantic,
    patchEffectParam,
  });

  // 通道选择器开关跟随磁盘配置：重启/切换设备后从 per-channel 数据还原，
  // 避免界面停在“关”而配置实际是分通道的（还会在保存时丢掉非首通道块）。
  // 从磁盘配置读出的通道模式同步到 store，语义视图同样按声道过滤内容
  // （`PresetView` 的 `visible`）。声道切换入口是曲线卡上的选择器，两个视图里都在。
  // 用 useLayoutEffect（绘制前）而不是 useEffect：`load()` 解析完成的那次提交里，
  // `blocks`/`effects` 已是新设备、`channelOn` 还是上一台的值。在绘制后才改会先画出
  // 一帧「新设备的链按旧通道过滤」，现象是切设备时闪一下左声道的坐标轴。
  useLayoutEffect(() => {
    if (!loaded) return;
    setChannelOn(configChannelMode);
  }, [loaded, configChannelMode, setChannelOn]);

  const {
    selectedIds,
    setSelectedIds,
    copyOpen,
    setCopyOpen,
    marquee,
    marqueeBoxRef,
    marqueeToolbarSuppressed,
    selGeom,
    selGeomReady,
    onBodyPointerDown,
    onBodyPointerMove,
    onBodyPointerUp,
    deleteSelectedCards,
    copySelectedToChannel,
    toolbarElRef,
    cancelToolbarAnim,
    bumpSelGeomTick,
  } = useMarqueeSelection({
    bodyRef,
    viewAnimatingRef,
    viewRef,
    blocks,
    setBlocks,
    markDirty,
    channelOn,
    channelBandCounts,
    notify,
    setActiveChannel,
    toolbarHidden,
  });

  const {
    customPresets,
    savePresetOpen,
    setSavePresetOpen,
    savePresetBlocks,
    savePresetDefaultName,
    deletePresetTarget,
    usedPresetList,
    accentOf,
    openSavePreset,
    handleApplyPreset,
    handleSavePreset,
    confirmDeletePreset,
    closeDeletePreset,
    setDeletePresetTarget,
  } = usePresetActions({
    blocks,
    selectedIds,
    applyPreset,
    notify,
    clearSelection: () => setSelectedIds([]),
  });
  // 这些联动在渲染提交后写入 selectionStore。
  useEffect(() => {
    const s = useSelectionStore.getState();
    s.setCancelToolbarAnim(cancelToolbarAnim);
    s.setBumpSelGeomTick(bumpSelGeomTick);
    s.setAccentOf(accentOf);
    s.setSelectedIds(selectedIds);
  }, [cancelToolbarAnim, bumpSelGeomTick, accentOf, selectedIds]);

  const {
    pageGuid,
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
  } = useAppActions({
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
  });

  // 卸载对话框的开关/确认已随 AppOverlays 抽出（内部直接订阅 deviceStore）。

  if (loading) {
    return <RootStartupLoading />;
  }
  return (
    <div className="app-shell-new">
      <TopBar
        view={view}
        segDir={segDir}
        isMax={isMax}
        onViewChange={switchView}
        onOpenSettings={openSettings}
        onImport={openImport}
        onExport={handleExport}
        onMinimize={minimize}
        onToggleMaximize={handleToggleMaximize}
        onClose={close}
      />

      <div className="main">
        <Sidebar
          side={side}
          onSideChange={setSide}
          customPresets={customPresets}
          usedPresets={usedPresetList}
          onApplyPreset={handleApplyPreset}
          onDeletePreset={setDeletePresetTarget}
          onToggleChannel={toggleChannel}
        />

        <main
          className={`content${installedDevices.length === 0 ? " is-empty" : ""}`}
          ref={setContentNode}
        >
          <DeviceTabs
            devices={installedDevices}
            selectedGuid={selectedGuid}
            tuningMap={tuningMap}
            onSelect={setSelectedGuid}
            onToggleTuning={toggleDeviceTuning}
            onUninstall={openUninstall}
            onAdd={openInstall}
          />
          <StaleInstallBanner
            items={staleInstalls}
            selectedGuid={selectedGuid}
            busy={staleBusy}
            onMigrate={migrateStaleSafe}
            onCleanup={cleanupStaleSafe}
            onDone={notify}
          />

          <div className="device-body">
            {/* 设备页是**单提交硬切**：key=pageGuid（数据归属，配置到位才换页，见上方注释），
                直接 keyed 替换。React 在同一次 commit 里卸旧页、挂新页，浏览器等两者都完成后
                才绘制一次，**不存在「旧页已消失、新页未挂上」的中间帧**。
                AnimatePresence mode="wait" 会把退场/进场拆成两个 commit、要等
                exit 动画结束回调才挂新页，中间必然隔着空帧，换页前后内容差异越大越显眼，
                观感就是设备卡闪没了几帧；退场 opacity 补间还会先把旧页整页画成
                透明，同样是一帧空窗。
                这棵子树上永远不给 opacity 加补间：一旦补间，整棵子树被提升为**合成图层**，
                图层上的文字丢掉次级像素（LCD）抗锯齿、1px 描边的栅格落点也变了；薄元素
                （章节标题的字形、卡片组色描边）会闪一下，实心填充的控件（滑杆/开关/数值）
                看不出差别（实机确认：淡入淡出各闪一次）。
                **bottom-row（设备属性卡 + 曲线卡）刻意不在这棵 keyed 子树里**：CurvePlot 的
                形变状态（prevDRef/动画句柄）挂在组件实例上，随页重挂载会被清零，设备切换会
                退化成「旧曲线闪一帧再从零起变」的另一套过渡。移出后曲线实例跨设备存活，
                设备切换与声道切换走同一条 alignPaths 320ms 形变（含中途打断续跑）。
                bottom-row 是绝对定位且定位块在 .device-body（.device-page 未定位），
                移出不改变任何布局。 */}
            <div
              key={pageGuid ?? "none"}
              className="device-page"
            >
            {installedDevices.length === 0 ? (
              <NoDeviceHint />
            ) : (
            <div
              className="tuning-scroll os-scroll"
              ref={setBodyRef}
              style={{ paddingBottom: BOTTOM_BAR_PAD }}
              onPointerDown={onBodyPointerDown}
              onPointerMove={onBodyPointerMove}
              onPointerUp={onBodyPointerUp}
              onPointerCancel={onBodyPointerUp}
            >
              {loadErr && <div className="hint-row show err">{loadErr}</div>}
              <ViewStage
                view={view}
                stageWarm={stageWarm}
                hiddenStage={hiddenStage}
                viewTransitionH={viewTransitionH}
                viewCollapsing={viewCollapsing}
                viewCollapseMs={viewCollapseMs}
                hintShift={hintShift}
                selectedIds={selectedIds}
                accentOf={accentOf}
                blocksDrag={blocksDragApi}
                effectsDrag={effectsDragApi}
                blocks={blocks}
                effects={effects}
                channelOn={channelOn}
                activeChannel={effActiveChannel}
                channelNames={channelNames}
                onChannelChange={handleChannelChange}
                onStageAnimationComplete={handleStageAnimationComplete}
              />

            <AnimatePresence mode="wait" initial={false}>
              {selGeom && selectedIds.length > 0 && !toolbarHidden && selGeomReady && !marqueeToolbarSuppressed && (
                <SelectionToolbar
                  selectedCount={selectedIds.length}
                  channelOn={channelOn}
                  channelNames={channelNames}
                  activeChannel={effActiveChannel}
                  copyOpen={copyOpen}
                  toolbarRef={toolbarElRef}
                  onToggleCopy={handleToggleCopy}
                  onCopyToChannel={copySelectedToChannel}
                  onSave={openSavePreset}
                  onDelete={deleteSelectedCards}
                />
              )}
            </AnimatePresence>
            {marquee && <MarqueeBox marquee={marquee} boxRef={marqueeBoxRef} />}
            </div>
            )}
              </div>
            {installedDevices.length > 0 && (
            <div className="bottom-row">
              <div className="fx fx-dev" ref={devFxRef}>
                <DevicePropsCard
                  device={selected}
                  peakGain={peakGain}
                  totalBands={totalBands}
                  channelOn={channelOn}
                  channelCounts={channelCounts}
                  onNormalize={normalizeGain}
                />
              </div>
              <CurvePanel
                /* 交给绘制侧的是**快照里的那一份**：与 yTop/yBottom 同档，避免按当前 blocks 现算导致
                   路径与量程错开一档（见上面 liveCurve 的注释） */
                blocks={curveSnap.blocks}
                evalFreqs={curveSnap.freqs}
                fs={fs}
                yTop={yTop}
                yBottom={yBottom}
                /* 同快照：基准电平必须与 blocks/freqs/量程同档（见上面 liveCurve 的注释） */
                preampGainDb={curveSnap.preamp}
                curveChannel={channelOn ? effActiveChannel : firstChannel}
                onCurveChannelChange={handleCurveChannelChange}
                channelOn={channelOn}
                channelNames={channelNames}
              />
            </div>
            )}
            <OverlayScrollbar
              targetRef={bodyRef}
              target={bodyNode}
              deviceKey={pageGuid ?? "none"}
              rightPx={-2}
              thumbRight={-2}
              bottomInset={26}
              morph={viewMorph}
            />
          </div>
        </main>
      </div>

      <AppOverlays
        theme={theme}
        onThemeChange={setTheme}
        savePresetOpen={savePresetOpen}
        onSavePresetOpenChange={setSavePresetOpen}
        savePresetBlocks={savePresetBlocks}
        savePresetDefaultName={savePresetDefaultName}
        onSavePreset={handleSavePreset}
        deletePresetTarget={deletePresetTarget}
        onCloseDeletePreset={closeDeletePreset}
        onConfirmDeletePreset={confirmDeletePreset}
        onImport={handleImport}
        onInstalled={handleInstalled}
        blocksDrag={blocksDragApi}
        effectsDrag={effectsDragApi}
        flyHost={bodyNode}
        overlayHost={contentNode}
        classForKey={overlayClassForKey}
        styleForKey={overlayStyleForKey}
        effectClassForKey={effectOverlayClassForKey}
      />
    </div>
  );
}
