import { useCallback, useEffect, useRef, useState } from "react";
import { arrayMove } from "@dnd-kit/sortable";
import type { Block, EffectItem, SideSection, ViewMode } from "../lib/model";
import { buildSemanticUnits, type BandPatch } from "../lib/blocks";
import { useDragSort } from "./useDragSort";
import { useViewTransition } from "./useViewTransition";
import { useViewOverlayCards } from "./useViewOverlayCards";
import { VIEW_COLLAPSE_MS, VIEW_SLIDE_MS } from "../lib/viewMotion";

// 时序契约常量集中放在 lib/viewMotion.ts（App 与本文件共用），这里只做兼容导出
export { VIEW_COLLAPSE_MS, VIEW_SLIDE_MS };

import { useSelectionStore } from "../stores/selectionStore";

interface UseViewAnimationOptions {
  bodyRef: React.RefObject<HTMLDivElement | null>;
  blocks: Block[];
  effects: EffectItem[];
  setBlocks: React.Dispatch<React.SetStateAction<Block[]>>;
  setEffects: React.Dispatch<React.SetStateAction<EffectItem[]>>;
  channelNames: string[];
  markDirty: () => void;
  removeBlock: (idx: number) => void;
  removeGroup: (label: string) => void;
  patchBlock: (idx: number, patch: Partial<Block>) => void;
  patchBand: (blockIdx: number, bandIdx: number, patch: BandPatch) => void;
  toggleEffect: (id: string) => void;
  removeEffect: (id: string) => void;
  patchEffectSemantic: (id: string, strength: number) => void;
  patchEffectParam: (id: string, key: string, value: number | string) => void;
}

/** 预设/高级视图切换动画 + 拖拽 API + 悬浮 overlay 内容。 */
export function useViewAnimation({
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
}: UseViewAnimationOptions) {
  // 选中集与工具栏联动读 selectionStore。
  // 这里用订阅（渲染期一致），事件期读取仍走 getState()。
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const accentOf = useSelectionStore((s) => s.accentOf);
  const [view, setView] = useState<ViewMode>("preset");
  const [side, setSide] = useState<SideSection>("preset");
  const [segDir, setSegDir] = useState<"left" | "right">("right");
  /**
   * 非当前视图的显隐：切换完成后把它 display:none，两套视图常驻 DOM 但只有当前视图参与
   * 布局与绘制，于是反复切换复用同一批 DOM（挂载尖峰消失）。
   */
  const [hiddenStage, setHiddenStage] = useState<ViewMode | null>("advanced");
  const viewRef = useRef(view);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const {
    viewAnimating,
    viewAnimatingRef,
    toolbarHidden,
    viewTransitionH,
    viewCollapsing,
    viewCollapseMs,
    viewMorph,
    beginViewAnim,
    handleStageAnimationComplete,
  } = useViewTransition({ bodyRef, view, viewRef, setHiddenStage });

  /** 视图变化时把新视图从 display:none 放出来（退场那套在动画结束后再收起来）。 */
  useEffect(() => {
    setHiddenStage((h) => (h === view ? null : h));
  }, [view]);

  /** 首屏空闲后再挂载另一套视图，避免拖慢第一帧。 */
  const [stageWarm, setStageWarm] = useState(false);
  useEffect(() => {
    const ric = (
      window as unknown as {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    if (ric) {
      const id = ric(() => setStageWarm(true), { timeout: 600 });
      return () => {
        (
          window as unknown as { cancelIdleCallback?: (id: number) => void }
        ).cancelIdleCallback?.(id);
      };
    }
    const t = window.setTimeout(() => setStageWarm(true), 350);
    return () => window.clearTimeout(t);
  }, []);

  const commitBlockOrder = useCallback(
    (key: string, target: number) => {
      if (key.startsWith("s-") || key.startsWith("g-")) {
        setBlocks((prev) => {
          const units = buildSemanticUnits(prev);
          const oi = units.findIndex((u) => u.key === key);
          if (oi < 0 || oi === target) return prev;
          return arrayMove(units, oi, target).flatMap((u) => u.blocks);
        });
      } else {
        setBlocks((prev) => {
          const oi = prev.findIndex((b) => b.id === key);
          if (oi < 0) return prev;
          const first = channelNames[0] ?? "L";
          const ch = prev[oi].channel ?? first;
          const idxs: number[] = [];
          prev.forEach((b, i) => {
            if ((b.channel ?? first) === ch) idxs.push(i);
          });
          const oPos = idxs.indexOf(oi);
          if (oPos < 0 || oPos === target) return prev;
          const moved = arrayMove(idxs, oPos, target);
          const next = [...prev];
          moved.forEach((src, pos) => {
            next[idxs[pos]] = prev[src];
          });
          return next;
        });
      }
    },
    [setBlocks, channelNames],
  );

  const commitEffectOrder = useCallback(
    (key: string, target: number) => {
      setEffects((prev) => {
        const oi = prev.findIndex((e) => `e-${e.id ?? e.type}` === key);
        if (oi < 0 || oi === target) return prev;
        return arrayMove(prev, oi, target);
      });
    },
    [setEffects],
  );

  const {
    overlayContent,
    effectOverlayContent,
    overlayClassForKey,
    overlayStyleForKey,
    effectOverlayClassForKey,
  } = useViewOverlayCards({
    blocks,
    effects,
    view,
    selectedIds,
    accentOf,
    removeBlock,
    removeGroup,
    patchBlock,
    patchBand,
    toggleEffect,
    removeEffect,
    patchEffectSemantic,
    patchEffectParam,
  });

  const blocksDragApi = useDragSort({
    group: "bands",
    markDirty,
    overlayContent,
    commitOrder: commitBlockOrder,
  });
  const effectsDragApi = useDragSort({
    group: "effects",
    markDirty,
    overlayContent: effectOverlayContent,
    commitOrder: commitEffectOrder,
  });

  const switchView = useCallback(
    (v: ViewMode) => {
      if (v === view) return; // 重复点击当前视图不触发进场/退场动画
      beginViewAnim();
      blocksDragApi.cancelDrag();
      effectsDragApi.cancelDrag();
      setSegDir(v === "advanced" ? "right" : "left");
      setView(v);
    },
    [view, beginViewAnim, blocksDragApi.cancelDrag, effectsDragApi.cancelDrag],
  );

  return {
    view,
    setView,
    side,
    setSide,
    segDir,
    setSegDir,
    viewAnimating,
    toolbarHidden,
    viewTransitionH,
    viewCollapsing,
    viewCollapseMs,
    viewMorph,
    viewRef,
    viewAnimatingRef,
    switchView,
    beginViewAnim,
    handleStageAnimationComplete,
    hiddenStage,
    stageWarm,
    blocksDragApi,
    effectsDragApi,
    overlayClassForKey,
    overlayStyleForKey,
    effectOverlayClassForKey,
    effectOverlayContent,
  };
}
