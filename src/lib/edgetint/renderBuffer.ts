// 面板缓冲的可见度与离屏复用：按元素可见度缩放、复用窗口与全量重画节奏。
import {
  FADE_FRAME_MS,
  PANEL_PAD,
  PANEL_REUSE_MAX,
  PANEL_REUSE_MOTION_MS,
  PANEL_REUSE_MS,
} from "./geometry";
import { isToolbar, type LightSet } from "./primitives";
import { ST, csOf, type PanelBuffer } from "./state";
import { canvas2dRaster } from "./raster";
import { glTintRaster } from "./gl-raster";

// 面板重画相位（滚动期把 fading 面板分散到3个相位错峰重画）：
// 每元素一次随机相位，WeakMap 保证稳定且零 GC。
const elPhase = new WeakMap<HTMLElement, number>();
function elHash(el: HTMLElement): number {
  let h = elPhase.get(el);
  if (h === undefined) {
    h = (Math.random() * 3) | 0;
    elPhase.set(el, h);
  }
  return h;
}

/**
 * 目标当前的可见度（0..1）。染色画布是独立图层，不随 DOM 的淡入淡出变化，
 * 绘制时必须按它缩放透明度，否则会出现「页面/工具栏在淡出、染色纹丝不动，
 * 等 DOM 消失那一刻硬消失」。
 *
 * - 选中工具栏：读 `--glass-t`（0→1 的玻璃进度，见 drag.css；注册过的自定义属性
 *   在过渡期间取到的是插值中的值）；
 * - 页面内目标：读所在设备页的实时 opacity（进入是 CSS 过渡、退出是 framer-motion，
 *   两者都反映在 computed 值上）。
 *
 * 同一帧内多次调用（fade 检测、buffer 生成、blit 各一次）走 paintCache 只算一次：
 * 动画期间这些 getComputedStyle 与 framer-motion 的每帧 style 写入互相踩，读数本身
 * 也会强制样式重算。
 */
export function targetVisibility(el: HTMLElement): number {
  const hit = ST.paintCache.get(el);
  if (hit && hit.vis !== undefined) return hit.vis;
  const clamp01 = (n: number) =>
    Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
  let v = 1;
  if (isToolbar(el)) {
    const cs = csOf(el);
    const t = Number.parseFloat(cs.getPropertyValue("--glass-t"));
    // 兜底：没有 --glass-t（旧路径/未注册）时退回自身 opacity
    v = Number.isFinite(t)
      ? clamp01(t)
      : clamp01(Number.parseFloat(cs.opacity));
  }
  // 再乘所在页面自身的淡入淡出：设备页切换时工具栏若还在（有选中），它得跟着页面一起淡
  const page = el.closest<HTMLElement>(".device-page");
  if (page) v *= clamp01(Number.parseFloat(csOf(page).opacity));
  const entry = ST.paintCache.get(el);
  if (entry) entry.vis = v;
  else ST.paintCache.set(el, { vis: v });
  return v;
}

export function renderToPanelBuffer(
  el: HTMLElement,
  cards: LightSet | (() => LightSet),
  kind: "base" | "tool",
): PanelBuffer | null {
  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  const PAD = PANEL_PAD;
  const x = rect.left - PAD;
  const y = rect.top - PAD;
  const w = rect.width + PAD * 2;
  const h = rect.height + PAD * 2;
  // 工具栏被滚动容器裁掉/淡出后停止生成 buffer，让上一帧脏区被清掉。
  if (isToolbar(el)) {
    if (targetVisibility(el) <= 0.02) return null;
    if (
      rect.right < -PAD ||
      rect.left > window.innerWidth + PAD ||
      rect.bottom < -PAD ||
      rect.top > window.innerHeight + PAD
    ) {
      return null;
    }
  }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let buf = ST.panelBuffers.get(el);
  if (
    !buf ||
    buf.w !== w ||
    buf.h !== h ||
    buf.dpr !== dpr ||
    buf.c.width !== Math.ceil(w * dpr) ||
    buf.c.height !== Math.ceil(h * dpr) ||
    !buf.sc ||
    !buf.sk
  ) {
    const c = document.createElement("canvas");
    const k = c.getContext("2d");
    const sc = document.createElement("canvas");
    const sk = sc.getContext("2d");
    if (!k || !sk) return null;
    buf = { c, k, sc, sk, at: 0, reused: 0, x, y, w, h, dpr, gen: 0, selGen: 0 };
    ST.panelBuffers.set(el, buf);
  }
  // 假移动（滚动平移）不触发重画：滚动时面板/工具栏与光源的相对几何
  // 不变，缓冲像素本来就是对的，位移由混合层画布的 translate 补偿
  //（guardTick 假移动守卫）。只有真实变化（fading/bufGen/选中/主题）
  // 才走重画。
  // 工具栏染色按元素移动与否做移动快照（fadeK=1 硬跳）会让框选飞行动画
  // 期间颜色以 100ms 顿挫硬跳，因此走连续采样。
  //（快照清收敛标志→踢回复用窗）。已撤，飞行期间恢复0.3 平滑插值。
  // 贴回位置每帧按当前 rect 计算：像素锚定元素，复用/重画两条路径都用它
  buf.x = x;
  buf.y = y;
  if (
    buf.c.width !== Math.ceil(w * dpr) ||
    buf.c.height !== Math.ceil(h * dpr)
  ) {
    buf.c.width = Math.ceil(w * dpr);
    buf.c.height = Math.ceil(h * dpr);
  }
  if (
    buf.sc.width !== Math.ceil(w * dpr) ||
    buf.sc.height !== Math.ceil(h * dpr)
  ) {
    buf.sc.width = Math.ceil(w * dpr);
    buf.sc.height = Math.ceil(h * dpr);
  }
  /**
   * 复用上一帧离屏 buffer：面板绘制（超采样描边 + 最多 4 次整张模糊）是
   * 重绘的固定大头。缓冲像素以**元素自身 rect** 为基准绘制（下方 drawPanel 的
   * transform 就是按 x/y 平移的），内容对元素是锚定的。贴回位置每帧按当前
   * rect 计算（buf.x/y 在进入本函数时已写成本次值），位置变化因此不影响复用。
   *
   * 复用窗口节奏：静止 PANEL_REUSE_MS + PANEL_REUSE_MAX 每 3 帧强制
   * 重算（工具栏滚动期 140ms）。放宽的仅限视图平移（viewAnimUntil 窗口内）：
   * 面板与光源整体同移、采样相对几何不变，重画纯属浪费，到期由 paint() 的
   * 终态分支 bufGen+1 强制全量收敛。结构代数（bufGen）不同直接禁用复用。
   */
  const now = performance.now();
  const slide = now < ST.viewAnimUntil;
  // 重画节奏 = 旧节奏（每 3 帧/100ms 窗口，配色最新鲜）：GL 栅格后把单次
  // 全量重画的成本压没之后，旧节奏在 60卡/646px 滚动实测 p50=3.4ms
  // p95=11.7ms、>34ms 帧=0（canvas2d 同场景 p95=55/尖峰78），
  // 「新鲜+顺滑」可以兼得，缩频折衷已取消。__vxWin/__vxMax 旋钮保留。
  //
  // 过渡中的面板按 30fps（FADE_FRAME_MS=33）重画：采样时钟（st/ist 插值）长在
  // drawPanel 里，复用会把它冻结，滚动期过渡以 ~100ms 粒度跳变（frameScale
  // 把单步补成 3 倍），观感「一段一段、到地方突然冒出来」。33ms 与既有节奏一致。
  // fadePending 续帧链的历史节奏（用户验收过的淡入平滑度）；逐 paint 重画
  // 会让滚动期全量重画每帧都跑（实测 p50 从 3.5ms 涨到 14.4ms），33ms 地板
  // 在两者之间。已收敛的面板走 100ms/MAX2 复用窗（滚动性能主战场）。
  const wasFading = ST.fading.has(el);
  // 工具栏滚动/移动中逐 paint 重画（win=0 永不复用）：描边染色是工具栏
  // 与身下掠过卡片之间逐帧变化的相对几何，任何降频都表现为滞后。
  //
  // 基础面板滚动期按3相错开重画：全部 fading 面板同33ms节奏会在
  // 帧内集中爆发（全量重画 ~10-15ms），超帧 → 该帧画布贴不上 →
  // 描边/泛光整体「慢一拍」。按元素哈希把 fading 面板分到
  // 33/50/67ms 三个相位：每帧只重画 ~1/3，帧成本均匀，控制在单帧预算内；
  // 单面板更新仍有15-30fps（时间补偿插值保总收敛时长）。
  const wasFadingWin = wasFading
    ? FADE_FRAME_MS +
      (ST.scrollingNow ? (elHash(el) % 3) * 17 : 0)
    : 0;
  const win = wasFading
    ? wasFadingWin
    : ((globalThis as { __vxWin?: number }).__vxWin ??
      (slide ? PANEL_REUSE_MOTION_MS : PANEL_REUSE_MS));
  const maxReuse =
    wasFading
      ? Number.POSITIVE_INFINITY
      : ((globalThis as { __vxMax?: number }).__vxMax ??
        (slide ? Infinity : PANEL_REUSE_MAX));
  if (
    buf.at > 0 &&
    buf.gen === ST.bufGen &&
    buf.selGen === ST.selectionGen &&
    !ST.selectionDirty.has(el) &&
    buf.reused < maxReuse &&
    now - buf.at < win
  ) {
    buf.reused += 1;
    return buf;
  }
  // 真正要重画了：记录渲染代数；blit 位置沿用本次写入的当前 rect 值
  buf.gen = ST.bufGen;
  buf.selGen = ST.selectionGen;
  ST.selectionDirty.delete(el);
  // 距上次真实渲染过了多少个基准步：用于把褪色插值按时间推进（复用不改褪色时长）。
  // 仅当上帧仍在过渡（wasFading）才补偿，即「过渡途中被跳帧」。上帧已收敛、
  // 本帧刚探测到的新过渡从 1× 步长起步，避免以 3 倍步长起跳形成突变。
  const frameScale =
    wasFading && buf.at > 0 ? (now - buf.at) / FADE_FRAME_MS : 1;
  buf.reused = 0;
  buf.at = now;
  buf.k.setTransform(1, 0, 0, 1, 0, 0);
  buf.k.clearRect(0, 0, buf.c.width, buf.c.height);
  buf.k.setTransform(dpr, 0, 0, dpr, -x * dpr, -y * dpr);
  buf.sk.setTransform(1, 0, 0, 1, 0, 0);
  buf.sk.clearRect(0, 0, buf.sc.width, buf.sc.height);
  buf.sk.setTransform(dpr, 0, 0, dpr, -x * dpr, -y * dpr);
  const d0 = performance.now();
  // 栅格后端选择：工具栏与基础面板各有一个开关（__vxGLTool / __vxGLBase=false 关闭）。
  // ST.raster 可整体覆盖（测试用）。
  const g = globalThis as { __vxGLTool?: boolean; __vxGLBase?: boolean };
  const raster =
    ST.raster ??
    ((kind === "tool" && g.__vxGLTool !== false) ||
    (kind === "base" && g.__vxGLBase !== false)
      ? glTintRaster
      : canvas2dRaster);
  const lightSet = typeof cards === "function" ? cards() : cards;
  raster.drawPanel(el, buf.k, buf.sk, lightSet, frameScale);
  const drawMs = performance.now() - d0;
  ST.stats.drawLast = drawMs;
  ST.stats.draws += 1;
  ST.stats.drawSum += drawMs;
  // 本层发生过全量重画（同帧内 paintLayerPair 据此决定层必须重贴）
  ST.lastFullRender[kind] = performance.now();
  return buf;
}
