// 边缘染色的渲染循环与生命周期：绘制调度、滚动/尺寸/焦点事件与 start/stop，
// 状态经 state.ts 的 ST 共享。
import { MAX_SOURCE_R, rectsWithin } from "./geometry";
import { isToolbar, type LightSet } from "./primitives";
import { ST } from "./state";
import { collectCards, refreshCardNodes } from "./targets";
import { ensureCanvas } from "./canvasPool";
import { targetVisibility } from "./renderBuffer";
import { paintLayerPair, tintBound } from "./renderLayers";
import { applyScrollTranslate, guardTick } from "./renderGuard";
import { createFrameBudget } from "../framePacer";

export { targetVisibility, renderToPanelBuffer } from "./renderBuffer";
export { paintLayerPair } from "./renderLayers";

const paintBudget = createFrameBudget();

/** 原型链方法也按 class token 比较；is-selected 单独由调用方判定。 */
const SELECTED_TOKEN = "is-selected";
const SEL_TOKEN_RE = /(?:^|\s)is-selected(?:\s|$)/;

/**
 * 当前 class 与旧值除 is-selected 外的 token 集合是否一致。
 * 用于区分真正的光源状态变化（如 enabled）与仅选中态切换。
 */
function sameTokensExceptSelection(
  oldValue: string | null,
  target: HTMLElement,
): boolean {
  const old = oldValue ?? "";
  const cls = target.classList;
  let curCount = 0;
  for (let i = 0; i < cls.length; i++) {
    if (cls[i] !== SELECTED_TOKEN) curCount++;
  }
  let oldCount = 0;
  for (const tok of old.split(/\s+/)) {
    if (!tok || tok === SELECTED_TOKEN) continue;
    oldCount++;
    if (!cls.contains(tok)) return false;
  }
  return oldCount === curCount;
}

/**
 * 把选中态变化涉及的卡片标记到其光源影响范围内的采样目标上。
 * 卡片描边光源的最大影响半径是 SAMPLE_R * sqrt(MAX_POWER)；范围外的
 * 目标配色不因该卡选中而改变，继续沿用自身复用窗。
 */
function markSelectionDirty(cards: HTMLElement[]): void {
  if (!cards.length || !ST.targets.size) return;
  const pad = MAX_SOURCE_R + 2;
  const cardRects = cards.map((c) => c.getBoundingClientRect());
  for (const el of ST.targets) {
    if (!el.isConnected) continue;
    const tr = el.getBoundingClientRect();
    for (let i = 0; i < cardRects.length; i++) {
      if (rectsWithin(cardRects[i], tr, pad)) {
        ST.selectionDirty.add(el);
        break;
      }
    }
  }
}

export function paint(): void {
  ST.raf = 0;
  try {
    if (!ST.running || !ST.targets.size) return;
    const now = performance.now();
    if (!paintBudget.allow(now)) {
      ST.raf = requestAnimationFrame(paint);
      return;
    }
    ST.fadePending = false;
    // 同一帧内的样式读数缓存：入口整体作废（下方所有 getComputedStyle
    // 复合读数在本次 paint 内只算一次）
    ST.paintCache.clear();
    ST.csCache.clear();
    ST.rootColorCache.clear();
    ST.lastPaintAt = now;
    // 光源集合按需采集：全部面板命中复用窗时整帧不调用 collectCards。
    let cardsCache: LightSet | null = null;
    const cards = (): LightSet => (cardsCache ??= collectCards());
    const els = [...ST.targets];
    if (ST.paintMode !== "tool") {
      paintLayerPair(
        ST.canvas,
        ST.ctx,
        ST.shadeCanvas,
        ST.shadeCtx,
        els.filter((el) => !isToolbar(el)),
        cards,
        "base",
      );
    }
    paintLayerPair(
      ST.toolCanvas,
      ST.toolCtx,
      ST.toolShadeCanvas,
      ST.toolShadeCtx,
      els.filter(isToolbar),
      cards,
      "tool",
    );
    // 淡入淡出期间逐帧重绘：DOM 的透明度/玻璃进度在变，画布得跟着走。
    // 只有工具栏在淡就只刷工具栏画布；有页面内目标在淡就必须走 full（底图也在变）。
    // 续帧一律走 schedule()（rAF，与 vsync 对齐）；setTimeout(16) 不对齐
    // 垂直同步，GPU 空闲时都会抖，GPU 紧张时更糟。
    const fadingBase = els.some(
      (el) => !isToolbar(el) && targetVisibility(el) < 0.999,
    );
    const fadingTool = els.some(
      (el) => isToolbar(el) && targetVisibility(el) < 0.999,
    );
    if (fadingBase || fadingTool) {
      window.setTimeout(() => schedule(fadingBase ? "full" : "tool"), 16);
    }
    // driveFor 的截止期：在窗口内无条件逐帧重绘（不依赖采样值），保证 canvas 跟得上 DOM 过渡。
    // 链节奏用 setTimeout(16)：rAF 直连在 400Hz 屏上会让淡出链频率失控。
    if (ST.toolAnimUntil > performance.now()) {
      window.setTimeout(() => schedule("tool"), 16);
    } else if (ST.toolAnimUntil) {
      ST.toolAnimUntil = 0;
    }
    if (ST.paintMode === "full" && ST.fadePending) {
      window.setTimeout(() => schedule("full"), 33);
    } else if (
      ST.paintMode === "full" &&
      ST.viewAnimUntil > performance.now()
    ) {
      window.setTimeout(() => schedule("full"), 16);
    }
    if (
      ST.paintMode === "full" &&
      ST.viewAnimUntil &&
      ST.viewAnimUntil <= performance.now()
    ) {
      // 视图平移窗口到期：代数 +1 强制一帧全量重画（平移期复用放宽到 200ms，
      // 终态必须强制收敛；其余场景清标志即可）
      ST.viewAnimUntil = 0;
      ST.bufGen += 1;
      window.setTimeout(() => schedule("full"), 16);
    }
    // 尖峰归因：本次 paint 的 JS 侧总耗时（采样/绘制/调度全含）
    {
      const st = ST.stats;
      st.paintLast = performance.now() - ST.lastPaintAt;
      st.paints += 1;
      st.paintSum += st.paintLast;
    }
  } catch (err) {
    console.error("[edgeTint] paint failed", err);
  }
}

export function schedule(mode: "tool" | "full" = "full"): void {
  if (!ST.running) return;
  // 已排队的绘制保留最强的层需求：待执行的 full 不被后来的 tool 降级；
  // 没有待执行帧时按本次请求重新设定层范围。
  if (!ST.raf) ST.paintMode = mode;
  else if (mode === "full") ST.paintMode = "full";
  if (ST.raf) return;
  ST.raf = requestAnimationFrame(paint);
}

/**
 * 让绘制循环在接下来 `ms` 毫秒内保持逐帧重绘。
 *
 * 必需的原因：DOM 侧的淡入淡出只改 class/内联样式，**不产生 childList 变更**，
 * 也就不会有 MutationObserver 回调；仅靠"采样到透明度 < 1 再续帧"也不可靠
 * （过渡刚开始那一帧取到的还是起始值 1）。没人推的话，独立图层的 canvas 会一直停在
 * 上一帧，直到元素卸载才被清掉，表现为「canvas 比 DOM 慢一截才消失」。
 *
 * `mode="tool"` 只刷工具栏画布；页面内目标在淡用 `"full"`（底图也在变）。
 */
export function driveFor(ms: number, mode: "tool" | "full" = "tool"): void {
  const until = performance.now() + ms;
  if (mode === "full") ST.viewAnimUntil = Math.max(ST.viewAnimUntil, until);
  else ST.toolAnimUntil = Math.max(ST.toolAnimUntil, until);
  schedule(mode);
}

export function onScroll(): void {
  // 位移补偿同步应用：scroll 事件与 DOM 位移同帧到达，画布平移立即生效，
  // 省去等下一次 rAF 的差一帧跳帧感；guard 仍每帧兜底。
  applyScrollTranslate();
  // 绘制本身已足够快：滚动期间直接全量刷新，
  // 避免底卡/曲线染色要等停顿后才更新。
  window.clearTimeout(ST.scrollIdleTimer);
  document.documentElement.classList.add("is-scrolling");
  ST.scrollingNow = true;
  ST.scrollIdleTimer = window.setTimeout(() => {
    ST.scrollingNow = false;
    document.documentElement.classList.remove("is-scrolling");
    schedule("full");
  }, 140);
  schedule("full");
}

/**
 * 视口变化时先把两对画布的盒子撑到新的取景上界，再排绘制。
 *
 * 盒子由绘制路径按脏区计算写入；窗口放大时那块脏区要等下一次 paint 才更新，
 * 期间画布边缘落在旧位置。画布是 screen 混合层，边缘扫过留边就是可见的抖动。
 * 盒子先跟到新上界，绘制随后填内容。
 */
function pinLayerBox(): void {
  const bound = tintBound();
  const pairs = [
    [ST.canvas, ST.shadeCanvas],
    [ST.toolCanvas, ST.toolShadeCanvas],
  ];
  for (const [c, sc] of pairs) {
    if (!c || !sc) continue;
    const w = Math.max(1, Math.round(bound.right - parseFloat(c.style.left || "0")));
    const h = Math.max(1, Math.round(bound.bottom - parseFloat(c.style.top || "0")));
    if (c.style.width !== `${w}px`) {
      c.style.width = `${w}px`;
      sc.style.width = `${w}px`;
    }
    if (c.style.height !== `${h}px`) {
      c.style.height = `${h}px`;
      sc.style.height = `${h}px`;
    }
  }
}

export function onResize(): void {
  pinLayerBox();
  schedule("full");
}

export function onFocus(): void {
  schedule("full");
}

export function onVisibilityChange(): void {
  schedule("full");
}

export function start(): void {
  if (ST.running) return;
  ensureCanvas();
  ST.running = true;
  // 归因埋点暴露（perf 分支）：CDP 侧读 window.__vxTint.stats 做窗口差分/逐帧配对
  if (typeof window !== "undefined") {
    (window as unknown as Record<string, unknown>).__vxTint = ST;
  }
  window.addEventListener("scroll", onScroll, {
    capture: true,
    passive: true,
  });
  ST.guardRaf = requestAnimationFrame(guardTick);
  window.addEventListener("resize", onResize);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibilityChange);
  ST.themeObserver = new MutationObserver(() => {
    ST.colorCache = new WeakMap();
    // 主题切换会整体换色：清掉面板缓冲，避免复用窗口把旧配色留在画面上
    ST.panelBuffers = new WeakMap();
    if (document.documentElement.classList.contains("theme-transition")) {
      // 主题过渡期间不抢帧；等 DOM 动画结束后做一次最终刷新。
      window.clearTimeout(ST.themePaintTimer);
      ST.themePaintTimer = window.setTimeout(() => schedule("full"), 460);
    } else {
      schedule("full");
    }
  });
  ST.themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  const syncStyleWatch = () => {
    const obs = ST.styleObserver;
    if (!obs) return;
    obs.disconnect();
    document
      .querySelectorAll<HTMLElement>(".view-stage, .fx-toolbar")
      .forEach((el) => {
        obs.observe(el, { attributes: true, attributeFilter: ["style"] });
      });
  };
  ST.styleObserver = new MutationObserver((records) => {
    let toolbarMoved = false;
    let viewStyleChanged = false;
    for (const m of records) {
      const target = m.target;
      if (!(target instanceof HTMLElement)) continue;
      if (target.classList.contains("fx-toolbar")) toolbarMoved = true;
      else if (target.classList.contains("view-stage")) viewStyleChanged = true;
    }
    if (toolbarMoved) {
      // 位移的同帧对齐由锚点补偿守卫承担，这里只做合并调度。
      schedule("tool");
      return;
    }
    if (viewStyleChanged && !ST.viewAnimUntil) {
      ST.viewAnimUntil = performance.now() + 420;
      schedule("full");
    }
  });
  ST.layoutObserver = new MutationObserver((records) => {
    const inFx = (target: EventTarget | null): boolean =>
      target instanceof Element &&
      !!target.closest(".fx-curve, .fx-dev, .fx-toolbar");
    let structureChanged = false;
    let selectionChanged = false;
    let selectionForce = false;
    const toggledCards: HTMLElement[] = [];
    for (const m of records) {
      if (m.type === "childList") {
        // 玻璃卡与工具栏内部的子节点增减（十字线、提示文本、按钮）不改变目标集合；
        // 框选矩形的挂载/卸载同理，只是拖动起止瞬间的临时覆盖层。
        const nodes = [...m.addedNodes, ...m.removedNodes];
        const onlyMarqueeBox =
          nodes.length > 0 &&
          nodes.every(
            (n) =>
              n instanceof Element && n.classList.contains("marquee-box"),
          );
        if (!inFx(m.target) && !onlyMarqueeBox) structureChanged = true;
        continue;
      }
      if (m.type !== "attributes") continue;
      const target = m.target;
      if (!(target instanceof HTMLElement)) continue;
      if (
        m.attributeName === "data-dnd-id" ||
        m.attributeName === "data-dnd-group"
      ) {
        structureChanged = true;
      } else if (m.attributeName === "class") {
        if (target.classList.contains("view-stage")) structureChanged = true;
        else if (target.hasAttribute("data-dnd-id")) {
          // React 重渲染可能把等值 class 再写一次，等值记录不参与失效。
          if (m.oldValue === target.className) continue;
          const wasSel = SEL_TOKEN_RE.test(m.oldValue ?? "");
          const isSel = target.classList.contains(SELECTED_TOKEN);
          const otherChanged = !sameTokensExceptSelection(m.oldValue, target);
          if (wasSel !== isSel) toggledCards.push(target);
          if (otherChanged) selectionForce = true;
          if (wasSel !== isSel || otherChanged) selectionChanged = true;
        }
      }
    }
    if (structureChanged) {
      refreshCardNodes();
      // 卡片增减会改变光源集合，必须重绘一次。代数 +1 让所有面板缓冲失效，
      // 复用窗口放宽后光靠重绘调度拦不住旧配色滞留。
      ST.bufGen += 1;
      syncStyleWatch();
      schedule("full");
    }
    if (selectionChanged) {
      // 选中态变化只标记受影响的目标：远处面板继续走复用窗。
      // 其他 class 变化（启用态等）维持全量代数 +1。
      if (selectionForce) ST.selectionGen += 1;
      else markSelectionDirty(toggledCards);
      driveFor(320, "tool");
      schedule("full");
      window.clearTimeout(ST.selectionTimer);
      ST.selectionTimer = window.setTimeout(() => schedule("full"), 120);
    }
  });
  ST.layoutObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ["class", "data-dnd-id", "data-dnd-group"],
  });
  syncStyleWatch();
  schedule();
  // HMR/刷新后 DOM 可能晚于模块初始化：分几拍再全量采样，
  // 避免“要滚动一下才开始染色”。
  [80, 220, 500].forEach((ms) => window.setTimeout(() => schedule("full"), ms));
}

export function stop(): void {
  ST.running = false;
  if (ST.raf) cancelAnimationFrame(ST.raf);
  ST.raf = 0;
  if (ST.guardRaf) cancelAnimationFrame(ST.guardRaf);
  ST.guardRaf = 0;
  window.removeEventListener("scroll", onScroll, {
    capture: true,
  } as EventListenerOptions);
  window.removeEventListener("resize", onResize);
  window.removeEventListener("focus", onFocus);
  document.removeEventListener("visibilitychange", onVisibilityChange);
  window.clearTimeout(ST.scrollIdleTimer);
  ST.scrollIdleTimer = 0;
  document.documentElement.classList.remove("is-scrolling");
  window.clearTimeout(ST.selectionTimer);
  ST.selectionTimer = 0;
  window.clearTimeout(ST.themePaintTimer);
  ST.themePaintTimer = 0;
  ST.viewAnimUntil = 0;
  ST.toolAnimUntil = 0;
  ST.prevBaseOrigin = null;
  ST.prevToolOrigin = null;
  ST.prevBaseDirty = null;
  ST.prevToolDirty = null;
  ST.themeObserver?.disconnect();
  ST.themeObserver = null;
  ST.styleObserver?.disconnect();
  ST.styleObserver = null;
  ST.layoutObserver?.disconnect();
  ST.layoutObserver = null;
  ST.selectionGen = 0;
  ST.selectionDirty = new WeakSet<HTMLElement>();
  ST.colorCache = new WeakMap();
  ST.panelBuffers = new WeakMap();
  ST.paintCache.clear();
  ST.csCache.clear();
  ST.rootColorCache.clear();
  ST.canvas?.remove();
  ST.canvas = null;
  ST.ctx = null;
  ST.shadeCanvas?.remove();
  ST.shadeCanvas = null;
  ST.shadeCtx = null;
  ST.toolCanvas?.remove();
  ST.toolCanvas = null;
  ST.toolCtx = null;
  ST.toolShadeCanvas?.remove();
  ST.toolShadeCanvas = null;
  ST.toolShadeCtx = null;
  ST.softCanvas?.remove();
  ST.softCanvas = null;
  ST.softCtx = null;
  ST.ssCanvas?.remove();
  ST.ssCanvas = null;
  ST.ssCtx = null;
}
