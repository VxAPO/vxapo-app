// 拖拽排序的 DOM 范围查询、悬浮层坐标夹取、槽位命中与布局计划。
import type { ReactNode } from "react";
import { snapPx } from "./snap";
import {
  DRAG_BOUNDS_INSET_PX,
  OUTSIDE_DIST,
  type DragSession,
  type FlyState,
  type Slot,
} from "./dragSortTypes";

/**
 * 卡片查询范围：两套视图常驻 DOM 后必须排除非当前视图，
 * 否则拖拽会同时命中隐藏视图里的同名卡片。
 */
export function cardScope(): ParentNode {
  return (
    document.querySelector<HTMLElement>(".view-stage.is-active") ?? document
  );
}

/** 活动视图舞台元素：滚动增量的测量基准（拖拽只发生在当前视图内）。 */
export function scopeEl(): HTMLElement {
  return document.querySelector<HTMLElement>(".view-stage.is-active") ?? document.documentElement;
}

/**
 * 滚动内容容器（`.tuning-scroll`）：飞行副本的挂载父级，也是**内容坐标**的基准。
 * 副本 portal 进这里、按内容坐标定位，滚动跟随就由浏览器负责（合成线程，零延迟）；
 * 留在容器外只能靠 JS 逐帧补偿，而补偿天然晚一帧，滚动快时看得见滞后。
 */
export function scrollHost(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".tuning-scroll");
}

/**
 * 内容区（`.content`，那个大圆角矩形）：拖拽悬浮层被夹在它里面。
 * 能限制的是跟着光标的这张卡片：系统光标由操作系统管理（pointer lock 是完全另一套体验），
 * 指针可以继续往外移，卡片到边界就停住。
 */
export function contentScope(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".content");
}

export function revealDraggedCards() {
  // 兜底：无论 is-dragging 类是否被状态更新打断，落地动画期间原卡片内容都必须保持隐藏
  document
    .querySelectorAll<HTMLElement>("[data-fly-hidden]")
    .forEach((el) => el.removeAttribute("data-fly-hidden"));
}

export function resetCardStyles() {
  cardScope().querySelectorAll<HTMLElement>("[data-dnd-id]").forEach((el) => {
    // 清掉拖拽期间的内联过渡，恢复 CSS 的 hover 阴影淡入
    el.style.transition = "";
    el.style.transform = "none";
  });
  revealDraggedCards();
}

/**
 * 拖拽期间页面滚动：槽位矩形随内容整体平移同样的量，按滚动增量平移即可。
 * 重新测量卡片会量到动画中间态：布局动画给卡片挂了内联 transform。
 */
export function shiftSlots(d: DragSession, dx: number, dy: number) {
  if (!dx && !dy) return;
  d.slots.forEach((s) => {
    s.rect = new DOMRect(s.rect.left + dx, s.rect.top + dy, s.rect.width, s.rect.height);
  });
}

export function slotIndexAt(x: number, y: number, slots: Slot[]): number {
  // 指针横向落在某列内：优先选垂直最近的槽位（行间距按最近行处理）
  let best = -1;
  let bestDy = Infinity;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (x < s.rect.left || x > s.rect.right) continue;
    const dy = y < s.rect.top ? s.rect.top - y : y > s.rect.bottom ? y - s.rect.bottom : 0;
    if (dy < bestDy) {
      bestDy = dy;
      best = i;
    }
  }
  if (best >= 0) return best;
  // 列间缝隙或卡片区外：取综合最近槽位，阈值内吸附
  let bestIdx = -1;
  let bestDist = Infinity;
  slots.forEach((s, i) => {
    const dx = x < s.rect.left ? s.rect.left - x : x > s.rect.right ? x - s.rect.right : 0;
    const dy = y < s.rect.top ? s.rect.top - y : y > s.rect.bottom ? y - s.rect.bottom : 0;
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  });
  return bestDist <= OUTSIDE_DIST * OUTSIDE_DIST ? bestIdx : -1;
}

/**
 * 以原始卡片位置为锚点，只对移动增量取整到像素网格：
 * 整条位置取整会让不同分数列（243 / 520.75 / 798.5…）的对齐结果不一，
 * 出现偶数列偏移、奇数列不偏移；锚点取原值保证抓取时完全覆盖原卡片。
 *
 * 位移走 `transform: translate()`（`left`/`top` 留在 CSS 的 0 作静态基准）：
 * 逐帧写 left/top 属于布局属性，每帧都要重新布局；transform 只改视觉位置。
 * 刻意避开 translate3d / will-change：那会把悬浮层升成合成层，拖动停住时
 * 文字栅格与常规层不同（见 DragLayer 的「落地交接」注释），跟手过程中得不偿失。
 *
 * 坐标就是**视口坐标**：悬浮层 portal 进 `.content`，容器不带 transform、也不带 clip-path，
 * 所以 fixed 仍相对视口定位、滚动时不位移，跟手锁定靠的就是这一点。
 * 换成 transform 包含块、或挪进滚动容器，fixed 都会跟着内容滚。
 */
export function overlayPosition(
  d: DragSession,
  x: number,
  y: number,
): { left: number; top: number; midX: number; midY: number } {
  let left = d.originLeft + snapPx(x - d.startX);
  let top = d.originTop + snapPx(y - d.startY);
  // 再夹进内容区（`.content` 那个大圆角矩形）并留出内缩：指针可以继续往外移，卡片停在边上。
  // 内缩是为了不贴死边缘（阴影与圆角要余地）；卡片比区域还大时（理论上不会）退化成贴左上角，
  // 避免算出反向的夹取区间。
  const ins = DRAG_BOUNDS_INSET_PX;
  const minLeft = d.bounds.left + ins;
  const minTop = d.bounds.top + ins;
  const maxLeft = d.bounds.right - d.cardW - ins;
  const maxTop = d.bounds.bottom - d.cardH - ins;
  left = maxLeft < minLeft ? minLeft : Math.min(Math.max(left, minLeft), maxLeft);
  top = maxTop < minTop ? minTop : Math.min(Math.max(top, minTop), maxTop);
  // 命中判定一律用**卡片中心**（不是指针）：卡片会被夹在内容区边界上，那时指针可能已经在区外
  return {
    left,
    top,
    midX: left + d.cardW / 2,
    midY: top + d.cardH / 2,
  };
}

/**
 * 在网格流里计算避让目标：返回每张卡应占的槽位与被拖卡占用的槽位。
 * idx < 0 时其余卡压回 0..n-2，被拖卡占最后槽位（松手即追加到末尾）。
 */
export function layoutPlan(
  d: DragSession,
  idx: number,
): { target: Map<string, number>; ghostSlot: number } {
  const order = [...d.virtual.entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k);
  const others = order.filter((k) => k !== d.key);
  let target: Map<string, number>;
  let ghostSlot: number;
  if (idx < 0) {
    target = new Map(others.map((k, i) => [k, i]));
    ghostSlot = d.slots.length - 1;
  } else {
    others.splice(Math.min(idx, others.length), 0, d.key);
    target = new Map(others.map((k, i) => [k, i]));
    ghostSlot = idx;
  }
  return { target, ghostSlot };
}

/**
 * 副本挂进滚动内容层，坐标要换成**内容坐标**：此刻量一次容器矩形与 scrollTop 就够，
 * 之后内容怎么滚副本都跟着（浏览器在合成线程处理），省去逐帧补偿。
 * from（悬浮层矩形）与 target（落点）用同一套换算，路径差值不受影响。
 */
export function createFlyState(
  id: number,
  key: string,
  content: ReactNode,
  fromRect: { left: number; top: number; width: number; height: number },
  targetRect: { left: number; top: number; width: number; height: number },
  host: HTMLElement | null,
  hostRect: DOMRect | null,
): FlyState {
  const box = (r: { left: number; top: number; width: number; height: number }) => ({
    left: host && hostRect ? r.left - hostRect.left + host.scrollLeft : r.left,
    top: host && hostRect ? r.top - hostRect.top + host.scrollTop : r.top,
    width: r.width,
    height: r.height,
  });
  const from = box(fromRect);
  const to = box(targetRect);
  return {
    id,
    key,
    content,
    // 起点与终点都在内容坐标系里（同一套换算，路径差值不变）
    from,
    // 飞行副本保持原卡尺寸，只把落点坐标移过去，避免高低不同的卡互相拉伸
    to: { left: to.left, top: to.top, width: fromRect.width, height: fromRect.height },
  };
}

/** 抓取时建立拖拽会话：量全部槽位、内容区边界与舞台基准。 */
export function createDragSession(
  key: string,
  x: number,
  y: number,
  group: string,
): DragSession | null {
  const scope = cardScope();
  const els = Array.from(scope.querySelectorAll<HTMLElement>(`[data-dnd-group="${group}"]`));
  const slots = els.map((el) => ({ key: el.dataset.dndId!, rect: el.getBoundingClientRect() }));
  const order = slots.map((s) => s.key);
  const base = new Map(order.map((k, i) => [k, i]));
  const origin = slots.find((s) => s.key === key);
  if (!origin) return null;
  const originEl = scope.querySelector<HTMLElement>(`[data-dnd-id="${key}"]`);
  const scopeRect = scopeEl().getBoundingClientRect();
  // 内容区矩形：悬浮层的夹取边界（拖动期间窗口/侧栏一般不变，测一次即可）
  const area = contentScope()?.getBoundingClientRect();
  return {
    key,
    slots,
    base,
    virtual: new Map(base),
    entered: base.get(key)!,
    everLeft: false,
    offsetX: x - origin.rect.left,
    offsetY: y - origin.rect.top,
    startX: x,
    startY: y,
    lastX: x,
    lastY: y,
    scopeLeft: scopeRect.left,
    scopeTop: scopeRect.top,
    originLeft: origin.rect.left,
    originTop: origin.rect.top,
    curLeft: origin.rect.left,
    curTop: origin.rect.top,
    curMidX: origin.rect.left + origin.rect.width / 2,
    curMidY: origin.rect.top + origin.rect.height / 2,
    cardW: origin.rect.width,
    cardH: origin.rect.height,
    bounds: {
      left: area?.left ?? 0,
      top: area?.top ?? 0,
      right: area?.right ?? window.innerWidth,
      bottom: area?.bottom ?? window.innerHeight,
    },
    armed: false,
    html: originEl?.innerHTML,
  };
}
