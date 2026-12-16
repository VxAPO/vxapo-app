// 框选的几何与命中：内容坐标换算、框选命中包围盒、工具栏落点与选中范围几何。
import type { ViewMode } from "./model";
import { snapPx } from "./snap";

/**
 * 工具栏目标的"停留防抖"（ms）：拖动期目标一变就重置定时器，
 * 只有"框住的卡连续 100ms 没变"才采纳一次。用于滤掉卡片入框次序造成的中间态。
 */
export const TOOLBAR_TARGET_SETTLE_MS = 50;
/** 工具栏与选中范围的间距、与容器边的留白 */
export const TOOLBAR_GAP = 10;
export const TOOLBAR_EDGE = 8;

export interface SelectionGeom {
  cx: number;
  minY: number;
  maxY: number;
  bodyW: number;
  bodyH: number;
}

export interface MarqueeRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** 视口坐标换算到滚动内容坐标（marquee/toolbar 是 `.tuning-scroll` 的绝对定位子元素）。 */
export function contentPoint(
  body: HTMLElement,
  clientX: number,
  clientY: number,
  rect: DOMRect = body.getBoundingClientRect(),
): { x: number; y: number } {
  return {
    x: clientX - rect.left + body.scrollLeft,
    y: clientY - rect.top + body.scrollTop,
  };
}

/** 按选中范围包围盒算工具栏目标位置（React 路径与拖动实时路径共用同一套规则） */
export function toolbarTargetFor(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  bodyW: number,
  bodyH: number,
  toolbarW: number,
  toolbarH: number,
): { x: number; y: number } {
  const cx = (minX + maxX) / 2;
  const x = snapPx(
    Math.max(
      TOOLBAR_EDGE + toolbarW / 2,
      Math.min(cx, bodyW - TOOLBAR_EDGE - toolbarW / 2),
    ),
  );
  const belowY = maxY + TOOLBAR_GAP;
  const aboveY = minY - toolbarH - TOOLBAR_GAP;
  const rawY = belowY + toolbarH + 8 <= bodyH ? belowY : aboveY;
  const y = snapPx(
    Math.max(
      TOOLBAR_EDGE,
      Math.min(rawY, bodyH - toolbarH - TOOLBAR_EDGE),
    ),
  );
  return { x, y };
}

/** 工具栏目标位置（选中范围几何 + 实测工具栏尺寸）。 */
export function toolbarTargetFromGeom(
  selGeom: SelectionGeom,
  toolbarW: number,
  toolbarH: number,
): { x: number; y: number } {
  const gap = 10;
  const x = snapPx(
    Math.max(
      8 + toolbarW / 2,
      Math.min(selGeom.cx, selGeom.bodyW - 8 - toolbarW / 2),
    ),
  );
  // 优先放在选中卡片下方；下方空间不足则放到上方，确保不覆盖选中范围且不超出容器
  const belowY = selGeom.maxY + gap;
  const aboveY = selGeom.minY - toolbarH - gap;
  const rawY = belowY + toolbarH + 8 <= selGeom.bodyH ? belowY : aboveY;
  const y = snapPx(Math.max(8, Math.min(rawY, selGeom.bodyH - toolbarH - 8)));
  return { x, y };
}

/**
 * 框选命中：返回命中的卡片 id **以及它们的包围盒**（内容坐标系）。
 *
 * 包围盒必须由**卡片**算：矩形跟着鼠标走，而工具栏落点
 * 要对齐的是"选中卡片的宽高范围"。矩形中心与卡片包围盒两套目标会互相打架，
 * 工具栏于是在两者之间来回被拽。
 */
export function collectMarquee(
  m: MarqueeRect,
  body: HTMLElement,
  view: ViewMode,
  bodyRect?: DOMRect,
  markLive = false,
): {
  ids: string[];
  box: { minX: number; maxX: number; minY: number; maxY: number } | null;
} {
  const rect = bodyRect ?? body.getBoundingClientRect();
  const x1 = Math.min(m.x1, m.x2) - body.scrollLeft;
  const x2 = Math.max(m.x1, m.x2) - body.scrollLeft;
  const y1 = Math.min(m.y1, m.y2) - body.scrollTop;
  const y2 = Math.max(m.y1, m.y2) - body.scrollTop;
  if (x2 - x1 < 4 && y2 - y1 < 4) return { ids: [], box: null }; // 点空白：空选择
  const ids: string[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  // 只扫当前视图 stage；切视图动画期间旧 stage 可能仍挂在 DOM 里，
  // 全 body 扫描会把退场卡也框进来。
  const scope = body.querySelector<HTMLElement>(
    `[data-view="${view}"]`,
  ) ?? body;
  scope.querySelectorAll<HTMLElement>("[data-dnd-id]").forEach((el) => {
    const id = el.dataset.dndId;
    let hit = false;
    if (el.dataset.dndGroup !== "effects") {
      const r = el.getBoundingClientRect();
      const rx = r.left - rect.left;
      const ry = r.top - rect.top;
      if (rx < x2 && rx + r.width > x1 && ry < y2 && ry + r.height > y1) {
        if (id) {
          hit = true;
          ids.push(id);
          minX = Math.min(minX, rx + body.scrollLeft);
          maxX = Math.max(maxX, rx + r.width + body.scrollLeft);
          minY = Math.min(minY, ry + body.scrollTop);
          maxY = Math.max(maxY, ry + r.height + body.scrollTop);
        }
      }
    }
    if (markLive) el.classList.toggle("is-selected", hit);
  });
  return {
    ids,
    box: ids.length ? { minX, maxX, minY, maxY } : null,
  };
}

/** 实时高亮被框住的卡片：直接改 DOM class，避免每帧触发 React 重渲。 */
export function markLiveSelection(
  body: HTMLElement,
  view: ViewMode,
  liveSet: Set<string>,
) {
  const scope = body.querySelector<HTMLElement>(
    `[data-view="${view}"]`,
  ) ?? body;
  scope.querySelectorAll<HTMLElement>("[data-dnd-id]").forEach((el) => {
    const id = el.dataset.dndId;
    el.classList.toggle("is-selected", !!id && liveSet.has(id));
  });
}

/** 按选中卡片实测选中范围几何（视图切换后未挂载时给可见的兜底几何）。 */
export function measureSelectionGeom(
  body: HTMLElement,
  selectedIds: string[],
  view: ViewMode,
): SelectionGeom {
  const rect = body.getBoundingClientRect();
  const contentH = body.scrollHeight;
  // 视图切换时 AnimatePresence 可能同时保留退场/进场两个 view-stage；
  // 必须只在当前 view-stage 内测量，否则会量到退场卡片的位置。
  const stage = body.querySelector<HTMLElement>(`[data-view="${view}"]`);
  const els = stage
    ? selectedIds
        .map((id) => stage.querySelector<HTMLElement>(`[data-dnd-id="${id}"]`))
        .filter((el): el is HTMLElement => !!el)
    : [];
  if (!els.length) {
    // 视图切换/通道过滤动画期间选中卡片可能暂不可见：先给一个可见的默认几何，
    // 动画结束后的延迟重测会把浮窗移到正确位置，避免 selGeom 为 null 导致浮窗不显示
    return {
      cx: rect.width / 2 + body.scrollLeft,
      minY: Math.round(rect.height * 0.3 + body.scrollTop),
      maxY: Math.round(rect.height * 0.35 + body.scrollTop),
      bodyW: rect.width,
      bodyH: contentH,
    };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    const x = r.left - rect.left + body.scrollLeft;
    const y = r.top - rect.top + body.scrollTop;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x + r.width);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y + r.height);
  }
  return {
    cx: (minX + maxX) / 2,
    minY,
    maxY,
    bodyW: rect.width,
    bodyH: contentH,
  };
}
