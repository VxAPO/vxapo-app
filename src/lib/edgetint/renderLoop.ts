// 边缘染色的渲染循环与生命周期：绘制调度、滚动/尺寸/焦点事件与 start/stop，
// 状态经 state.ts 的 ST 共享。
import { isToolbar } from "./primitives";
import { ST } from "./state";
import { collectCards, refreshCardNodes } from "./targets";
import { ensureCanvas } from "./canvasPool";
import { targetVisibility } from "./renderBuffer";
import { paintLayerPair, tintBound } from "./renderLayers";
import { applyScrollTranslate, guardTick } from "./renderGuard";

export { targetVisibility, renderToPanelBuffer } from "./renderBuffer";
export { paintLayerPair } from "./renderLayers";

export function paint(): void {
  ST.raf = 0;
  try {
    if (!ST.running || !ST.targets.size) return;
    ST.fadePending = false;
    // 同一帧内的样式读数缓存：入口整体作废（下方所有 getComputedStyle
    // 复合读数在本次 paint 内只算一次）
    ST.paintCache.clear();
    ST.csCache.clear();
    ST.rootColorCache.clear();
    ST.lastPaintAt = performance.now();
    const cards = collectCards();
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
  ST.paintMode = mode;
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
  ST.layoutObserver = new MutationObserver((records) => {
    const toolbarMoved = records.some(
      (m) =>
        m.type === "attributes" &&
        m.attributeName === "style" &&
        m.target instanceof HTMLElement &&
        m.target.classList.contains("fx-toolbar"),
    );
    const selectionChanged = records.some(
      (m) =>
        m.type === "attributes" &&
        m.attributeName === "class" &&
        m.target instanceof HTMLElement &&
        m.target.hasAttribute("data-dnd-id"),
    );
    const structureChanged =
      records.some(
        (m) =>
          m.type === "childList" ||
          (m.type === "attributes" &&
            (m.attributeName === "data-dnd-id" ||
              m.attributeName === "data-dnd-group")),
      ) ||
      // 视图常驻后切换视图只改 .view-stage 的类名：光源集合换了，必须重取卡片
      records.some(
        (m) =>
          m.type === "attributes" &&
          m.attributeName === "class" &&
          m.target instanceof HTMLElement &&
          m.target.classList.contains("view-stage"),
      );
    const viewStyleChanged = records.some(
      (m) =>
        m.type === "attributes" &&
        m.attributeName === "style" &&
        m.target instanceof HTMLElement &&
        // 只认 view-stage 元素自身的样式变化（视图切换的滑动动画写在
        // stage 上）。用 closest('.view-stage') 会把所有后代算进来：
        // 曲线信息浮窗（curve-tip）逐 mousemove 写 style，每帧都被判成
        // 视图动画 → 每帧全量重画，浮窗帧数被自己的联动拖垮（WebGL
        // 接入后染色常开才暴露）。420ms 驱动链已覆盖切换窗口内的子级
        // 变化，后代逐帧样式由父级驱动覆盖。
        m.target.classList.contains("view-stage"),
    );
    const dragStyleChanged = records.some(
      (m) =>
        m.type === "attributes" &&
        m.attributeName === "style" &&
        m.target instanceof HTMLElement &&
        m.target.hasAttribute("data-dnd-id"),
    );
    if (structureChanged) {
      refreshCardNodes();
      // 卡片增减会改变光源集合，必须重绘一次。代数 +1 让所有面板缓冲失效，
      // 复用窗口放宽后光靠重绘调度拦不住旧配色滞留。
      ST.bufGen += 1;
      schedule("full");
    }
    if (toolbarMoved) {
      // 位移的同帧对齐已由锚点补偿守卫承担（guard 逐帧 translate，帧 dump
      // 实证 锚点+translate==本体 每帧相等）。对每次 transform 写入做同步
      // 全量重画会让飞行期每帧两次 paint（同步 tool + 选中链 full），
      // 是「呼出工具栏帧数暴降」的主因之一。降级为合并调度（每帧至多一次）。
      schedule("tool");
      return;
    }
    if (viewStyleChanged) {
      if (!ST.viewAnimUntil) {
        ST.viewAnimUntil = performance.now() + 420;
        schedule("full");
      }
      return;
    }
    if (dragStyleChanged) {
      return;
    }
    if (selectionChanged) {
      // 真移动（框选对象改变 = 光源集合变化）：立即全量触发。
      // 工具栏逐帧驱动（本体跟随）；原120ms 防抖是 canvas2d 时代「全量
      // 重画很贵」的遗留。现在未变化面板走复用零成本、变化面板走
      // fading 分相重画，防抖只会给真移动贡献一拍延迟。尾部保留一次
      // 扫描兜底（连续切换时清掉半截状态）。
      driveFor(320, "tool");
      schedule("full");
      window.clearTimeout(ST.selectionTimer);
      ST.selectionTimer = window.setTimeout(() => schedule("full"), 120);
      return;
    }
    if (!records.length) return;
  });
  ST.layoutObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "style", "data-dnd-id", "data-dnd-group"],
  });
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
  ST.layoutObserver?.disconnect();
  ST.layoutObserver = null;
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
