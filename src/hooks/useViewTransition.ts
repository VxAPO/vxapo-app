// 视图切换动画的时序状态机：进场/退场令牌、高度收窄、滚动条变形与兜底收尾。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ViewMode } from "../lib/model";
import {
  COLLAPSE_SNAP_PX,
  VIEW_COLLAPSE_MS,
  VIEW_SLIDE_MS,
  heightDeltaMs,
} from "../lib/viewMotion";
import { useSelectionStore } from "../stores/selectionStore";

interface UseViewTransitionOptions {
  bodyRef: React.RefObject<HTMLDivElement | null>;
  view: ViewMode;
  viewRef: React.MutableRefObject<ViewMode>;
  setHiddenStage: React.Dispatch<React.SetStateAction<ViewMode | null>>;
}

export function useViewTransition({
  bodyRef,
  view,
  viewRef,
  setHiddenStage,
}: UseViewTransitionOptions) {
  const [viewAnimating, setViewAnimating] = useState(false);
  const [toolbarHidden, setToolbarHidden] = useState(false);
  const [viewTransitionH, setViewTransitionH] = useState<number | null>(null);
  const [viewCollapsing, setViewCollapsing] = useState(false);
  /** 本次收窄实际使用的时长（按高度差缩放），供 App 拼 transition 用 */
  const [viewCollapseMs, setViewCollapseMs] = useState(VIEW_COLLAPSE_MS);
  /**
   * 滚动条长度变形指令：切到「更高的新内容」时下发（见下面的 useLayoutEffect）。
   * token 变化即触发一次变形，ms 与收窄同一套高度差换算。
   */
  const [viewMorph, setViewMorph] = useState<{ token: number; ms: number } | null>(null);
  const viewAnimTimerRef = useRef<number | undefined>(undefined);
  const viewTransitionPendingRef = useRef(false);
  const viewEnterDoneRef = useRef(false);
  const viewExitDoneRef = useRef(false);
  const viewTransitionTokenRef = useRef(0);
  /** 平移结束那一刻启动收窄的定时器（不依赖动画完成回调，避免晚 1 帧）。 */
  const viewCollapseStartTimerRef = useRef<number | undefined>(undefined);
  /** 收窄结束、清掉 min-height 的定时器。 */
  const viewCollapseTimerRef = useRef<number | undefined>(undefined);
  /** 变形指令的失效定时器：指令只在这次切换窗口内有效 */
  const viewMorphTimerRef = useRef<number | undefined>(undefined);
  const viewScrollTopRef = useRef(0);
  const viewHeightLockRef = useRef(false);
  /** 旧内容高度（px，无论是否锁高都记）：收窄算差值、变高算变形时长都用它 */
  const viewLockHeightRef = useRef(0);
  const viewAnimatingRef = useRef(viewAnimating);
  viewAnimatingRef.current = viewAnimating;

  useEffect(() => () => {
    window.clearTimeout(viewAnimTimerRef.current);
    window.clearTimeout(viewCollapseStartTimerRef.current);
    window.clearTimeout(viewCollapseTimerRef.current);
    window.clearTimeout(viewMorphTimerRef.current);
  }, []);

  // 动画结束、新视图稳定后，在 paint 前恢复原滚动位置。
  useLayoutEffect(() => {
    if (viewAnimating) return;
    const body = bodyRef.current;
    if (body && viewScrollTopRef.current > 0) {
      body.scrollTop = viewScrollTopRef.current;
    }
  }, [viewAnimating]);

  /**
   * 启动高度收窄。由「切换后 VIEW_SLIDE_MS」的定时器触发，正好落在平移最后一帧上，
   * 由自身计时驱动，不等 framer-motion 的动画完成回调（回调会晚 1 帧，观感就是平移完了先停一下再滚）。
   */
  const startCollapse = useCallback(
    (token: number) => {
      if (token !== viewTransitionTokenRef.current) return;
      if (!viewHeightLockRef.current) {
        setViewTransitionH(null);
        setViewCollapsing(false);
        return;
      }
      // 终点必须是新视图的**自然高度**，取 0 会让:
      // min-height 只在「大于内容高度」时才影响渲染高度，终点给 0 的话，
      // 高度动画走到新内容高度那一刻就停了。高度差越小，这段可见动画占比越小，
      // 看起来就像瞬移。终点给新内容高度，收窄才会按 800ms 完整走完。
      const stage = bodyRef.current?.querySelector<HTMLElement>(
        ".view-stage.is-active",
      );
      const naturalH = stage ? Math.round(stage.getBoundingClientRect().height) : 0;
      const delta = viewLockHeightRef.current - naturalH;
      if (delta < COLLAPSE_SNAP_PX) {
        // 差值小到看不出来（含向上变高）：直接对齐，别用 800ms 换一段空等
        setViewTransitionH(null);
        setViewCollapsing(false);
        return;
      }
      const ms = heightDeltaMs(delta);
      setViewCollapseMs(ms);
      setViewTransitionH(naturalH);
      setViewCollapsing(true);
      viewCollapseTimerRef.current = window.setTimeout(() => {
        if (token !== viewTransitionTokenRef.current) return;
        setViewCollapsing(false);
        // 收窄结束就撤掉 min-height：否则之后内容变矮时会被这段残留高度撑住
        setViewTransitionH(null);
      }, ms);
    },
    [bodyRef],
  );

  const finishViewAnim = useCallback((token: number) => {
    if (token !== viewTransitionTokenRef.current) return;
    window.clearTimeout(viewAnimTimerRef.current);
    viewTransitionPendingRef.current = false;
    setViewAnimating(false);
    // 平移动画结束后立即重测几何并让浮窗出场；高度收窄仍在后台继续。
    // 收窄期间若发生滚动，scroll 监听会继续重测，浮窗不会跟丢。
    useSelectionStore.getState().bumpSelGeomTick();
    window.setTimeout(() => {
      if (token !== viewTransitionTokenRef.current) return;
      setToolbarHidden(false);
    }, 0);
  }, []);

  const tryFinishViewAnim = useCallback(() => {
    if (!viewTransitionPendingRef.current) return;
    if (viewEnterDoneRef.current && viewExitDoneRef.current) {
      finishViewAnim(viewTransitionTokenRef.current);
    }
  }, [finishViewAnim]);

  const beginViewAnim = useCallback(() => {
    const token = viewTransitionTokenRef.current + 1;
    viewTransitionTokenRef.current = token;
    viewTransitionPendingRef.current = true;
    viewEnterDoneRef.current = false;
    viewExitDoneRef.current = false;
    window.clearTimeout(viewAnimTimerRef.current);
    window.clearTimeout(viewCollapseStartTimerRef.current);
    window.clearTimeout(viewCollapseTimerRef.current);
    useSelectionStore.getState().cancelToolbarAnim();
    const body = bodyRef.current;
    if (body) {
      // 无论旧内容是否可滚动，都记录当前滚动位置；
      // 低→高切换时旧 scrollTop 为 0，恢复后仍停在新视图顶部。
      viewScrollTopRef.current = body.scrollTop;
      // 仅当旧内容确实可滚动时才锁高并收窄，其余情况跳过高度动画。
      viewHeightLockRef.current = body.scrollHeight > body.clientHeight + 1;
      // 只取 view-stack 的内容高度，而不是整个滚动容器的 scrollHeight；
      // 这样过渡期间的滚动条长度是 max(旧内容, 新内容)，不会先变短再变长。
      // 不锁高时也要记下来：变高方向要靠新旧高度差算滚动条变形时长。
      const stack = body.querySelector<HTMLElement>(".view-stack");
      const stackH = stack
        ? Math.round(stack.getBoundingClientRect().height)
        : 0;
      viewLockHeightRef.current = stackH;
      setViewTransitionH(viewHeightLockRef.current && stackH ? stackH : null);
      setViewCollapsing(false);
    }
    setViewAnimating(true);
    setToolbarHidden(true);
    // 平移正好结束时启动收窄（同一 task 内量高度 + 设终点），与平移动画严格对齐
    viewCollapseStartTimerRef.current = window.setTimeout(
      () => startCollapse(token),
      VIEW_SLIDE_MS,
    );
    // 兜底：正常情况下由进场 onAnimationComplete + 退场 onExitComplete
    // 共同触发 finishViewAnim；若极端卡顿导致回调未触发，1200ms 后强制收尾。
    viewAnimTimerRef.current = window.setTimeout(() => finishViewAnim(token), 1200);
  }, [finishViewAnim, startCollapse]);

  /**
   * 切到「更高的新内容」时，补一次滚动条长度变形。
   *
   * 变高方向 min-height 压不住内容，收窄分支必然走「直接对齐」（见 startCollapse），
   * 于是滚动条长度在布局提交那一帧硬跳；而变矮方向长度是跟着收窄动画逐帧走的。
   * 这里在布局提交后、绘制前量出新视图自然高度，把同一套「高度差→时长」换算交给
   * 滚动条自己做插值，两个方向的观感才对得上（时长/曲线与收窄完全同源）。
   */
  useLayoutEffect(() => {
    if (!viewTransitionPendingRef.current) return;
    if (!viewLockHeightRef.current) return; // 没量到旧内容高度就不派（首帧/异常）
    const stage = bodyRef.current?.querySelector<HTMLElement>(
      ".view-stage.is-active",
    );
    if (!stage) return;
    const grew =
      Math.round(stage.getBoundingClientRect().height) - viewLockHeightRef.current;
    if (grew < COLLAPSE_SNAP_PX) return; // 没变高：走收窄或直接对齐
    const ms = heightDeltaMs(grew);
    const token = viewTransitionTokenRef.current;
    setViewMorph({ token, ms });
    // 指令只在这次切换的窗口内有效：滚动条组件在换语言等重渲染里会被重新挂载，
    // 若指令还留着，重挂载后会把一枚过期 token 当成新指令再演一次变形。
    window.clearTimeout(viewMorphTimerRef.current);
    viewMorphTimerRef.current = window.setTimeout(
      () => setViewMorph((cur) => (cur?.token === token ? null : cur)),
      ms + 250,
    );
  }, [view, bodyRef]);

  /** 单个 stage 的动画结束：当前视图=进场完成；另一套=退场完成，收进 display:none。 */
  const handleStageAnimationComplete = useCallback(
    (v: ViewMode) => {
      if (v === viewRef.current) {
        viewEnterDoneRef.current = true;
        tryFinishViewAnim();
        return;
      }
      setHiddenStage(v);
      viewExitDoneRef.current = true;
      tryFinishViewAnim();
    },
    [setHiddenStage, tryFinishViewAnim, viewRef],
  );

  return {
    viewAnimating,
    viewAnimatingRef,
    toolbarHidden,
    viewTransitionH,
    viewCollapsing,
    viewCollapseMs,
    viewMorph,
    beginViewAnim,
    handleStageAnimationComplete,
  };
}
