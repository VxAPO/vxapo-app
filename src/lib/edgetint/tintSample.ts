// 面板采样阶段：淡入插值、复用时钟的 frameScale 补偿、光源采样与暗部平滑。
import {
  COLOR_K,
  COVERED_DIM,
  COVERED_INNER_DIM,
  CURVE_POINT_HALF,
  CURVE_POINT_POWER,
  CURVE_RING_DIM,
  FADE_K,
  INNER_SAMPLE_R,
  MAX_SOURCE_R,
  MENISCUS_INSET,
  RING_GLOW_K,
  SAMPLE_R,
  SHADE_OUT_SMOOTH_R,
  SHADE_SMOOTH_R,
  insetRingInto,
  mapRingToReferenceInto,
  panelBaseLum,
  panelRectsForTool,
  ringBaseRgb,
  ringPointsInto,
  scaleK,
  sourceFalloff,
  smoothstep,
} from "./geometry";
import type { ColorSource, EdgeSample, Rgb, RingPoint } from "./geometry";
import { isToolbar, sampleColorInto, sampleInnerInto } from "./primitives";
import type { ColorOut, InnerOut, InnerState, LightSet } from "./primitives";
import { ST, csOf, paintEntryOf, rootColorCached } from "./state";
import { stateForInner, stateForRing } from "./tintSources";

// 描边亮度路径平滑的可复用缓冲（每采样建数组会在滚动期制造 GC 抖动）
let smoothCum: Float64Array | null = null;
let smoothOut: Float64Array | null = null;
/** 采样中间量复用缓冲：按需要扩容，复用前缀，避免每帧分配多组长数组。 */
let rawGlScratch: Float64Array | null = null;
let cumLenScratch: Float64Array | null = null;
let shadeGlScratch: Float64Array | null = null;
let rawShScratch: Float64Array | null = null;
function scratchF64(prev: Float64Array | null, n: number): Float64Array {
  return prev && prev.length >= n ? prev : new Float64Array(n);
}

// 点集、曲线光源筛选与索引映射复用缓冲：同帧顺序采样，复用前一次内容。
const ringPtsScratch: RingPoint[] = [];
const mainPtsScratch: RingPoint[] = [];
const nearCurveScratch: ColorSource[] = [];
const mapMainScratch: number[] = [];
const curveOut: ColorOut = { has: false, r: 0, g: 0, b: 0, s: 0 };
const cardOut: ColorOut = { has: false, r: 0, g: 0, b: 0, s: 0 };
const innerOut: InnerOut = {
  hasColor: false,
  r: 0,
  g: 0,
  b: 0,
  s: 0,
  hasLum: false,
  lum: 0,
  prox: 0,
};

/**
 * 曲线点采样：路径按频率从左到右绘制，点中心 x 单调不减；
 * 二分定位 [x - sr - 半宽, x + sr + 半宽] 窗口，跳过必然 w=0 的点。
 * 权重公式与累加顺序与逐点扫描一致，结果写入复用槽位 out。
 */
export function sampleCurveAtInto(
  x: number,
  y: number,
  pts: ColorSource[],
  radius: number,
  out: ColorOut,
): boolean {
  const n = pts.length;
  if (!n) {
    out.has = false;
    return false;
  }
  const sr = radius * Math.sqrt(CURVE_POINT_POWER);
  const minCx = x - sr - CURVE_POINT_HALF;
  const maxCx = x + sr + CURVE_POINT_HALF;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const r = pts[mid].r;
    const cx = r.left + r.width / 2;
    if (cx <= minCx) lo = mid + 1;
    else hi = mid;
  }
  let wSum = 0;
  let wMax = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = lo; i < n; i++) {
    const c = pts[i];
    const cr = c.r;
    if (cr.left + cr.width / 2 >= maxCx) break;
    const p = c.power ?? 1;
    const csr = radius * Math.sqrt(p);
    const w = sourceFalloff(x, y, cr, c.border, csr) * p;
    if (w <= 0) continue;
    wSum += w;
    if (w > wMax) wMax = w;
    r += c.color.r * w;
    g += c.color.g * w;
    b += c.color.b * w;
  }
  if (wSum <= 0) {
    out.has = false;
    return false;
  }
  out.has = true;
  out.r = r / wSum;
  out.g = g / wSum;
  out.b = b / wSum;
  out.s = Math.min(2.4, wMax);
  return true;
}

/** 返回新结果对象的曲线采样入口。 */
export function sampleCurveAt(
  x: number,
  y: number,
  pts: ColorSource[],
  radius: number,
): EdgeSample {
  const out: ColorOut = { has: false, r: 0, g: 0, b: 0, s: 0 };
  if (!sampleCurveAtInto(x, y, pts, radius, out)) return null;
  return { c: { r: out.r, g: out.g, b: out.b }, s: out.s };
}

/** 采样产物：语义层（淡入状态已推进）与栅格层之间的唯一契约。 */
export interface PanelSample {
  rect: DOMRect;
  corner: number;
  pts: RingPoint[];
  mainPts: RingPoint[];
  st: { a: number[]; r: number[]; g: number[]; b: number[] };
  ist: InnerState;
  toolFade: number;
  glowAlpha: number;
  litAt: (i: number) => number;
  tintAt: (i: number) => Rgb;
  baseRgb: Rgb;
}

/**
 * 面板采样阶段：淡入插值、复用
 * 时钟的 frameScale 补偿、光源采样与暗部平滑全部在此推进。canvas2d 与
 * WebGL 栅格后端共用同一份采样，保证「染色逻辑不因后端而变」。
 */
export function samplePanel(
  el: HTMLElement,
  cards: LightSet,
  frameScale = 1,
): PanelSample | null {
  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  // 本次全量重画的模糊耗时归零累计（strokeGlowBand 逐次累加）
  ST.stats.blurLast = 0;

  const cs = csOf(el);
  const parsedR = parseFloat(cs.borderRadius);
  const corner = Number.isFinite(parsedR) && parsedR > 0 ? parsedR : 16;
  const o = 1;
  const x0 = rect.left - o;
  const y0 = rect.top - o;
  const x1 = rect.right + o;
  const y1 = rect.bottom + o;
  const rc = corner + o;

  const R = MAX_SOURCE_R;
  const nearCurve = nearCurveScratch;
  nearCurve.length = 0;
  for (const c of cards.curve) {
    if (
      c.r.right >= x0 - R &&
      c.r.left <= x1 + R &&
      c.r.bottom >= y0 - R &&
      c.r.top <= y1 + R
    ) {
      nearCurve.push(c);
    }
  }
  const tool = isToolbar(el);
  const panels = tool ? panelRectsForTool() : null;
  let toolOverPanel = false;
  if (panels) {
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i];
      if (
        rect.left < p.right &&
        rect.right > p.left &&
        rect.top < p.bottom &&
        rect.bottom > p.top
      ) {
        toolOverPanel = true;
        break;
      }
    }
  }
  // 工具栏自带淡入/淡出动画，Canvas 环带直接跟随其透明度，避免退场比工具栏慢
  const toolFade = tool
    ? Math.max(0, Math.min(1, parseFloat(cs.opacity) || 0))
    : 1;
  const glowAlpha = 1;
  // movingTool（快照跟随）：仅滚动中。滚动期工具栏与光源相对几何不变，
  // 染色无真实变化，快照只是防御。框选飞行动画**不走**快照（位置在动但
  // 背景在变，需要 0.3 平滑插值；快照会让它以 100ms 顿挫硬跳）。
  const movingTool = tool && ST.scrollingNow;
  // 按时间推进：frameScale=1（正常 33ms 补帧）时与原常数逐字等价；
  // 复用跳帧时按经过的步数放大，保证褪色总时长不变（只是步数更少、每步更大）。
  const scale = Math.max(1, frameScale);
  // 位移中收敛提速（真源：守卫观测到工具栏位移时刷新 ST.toolMovedAt）：
  // 运动中 K 提到 ~0.54（0.3×1.8，远低于硬跳 1）。否则颜色一直
  // 落后于移动中的目标，停稳后还要再收敛一段，「快停下 vs 完全停下」
  // 两个状态颜色可见地不同。仅加速插值，不跳变，平滑度保留。
  const toolRecent = tool && performance.now() - ST.toolMovedAt < 140;
  const fadeK = movingTool ? 1 : scaleK(FADE_K, scale) * (toolRecent ? 1.8 : 1);
  const colorK = movingTool ? 1 : scaleK(COLOR_K, scale) * (toolRecent ? 1.6 : 1);
  // 面板底色：querySelector + 多段样式读取，同一帧同一面板只算一次
  const pe = paintEntryOf(el);
  if (pe.baseLum === undefined) pe.baseLum = panelBaseLum(el);
  const panelBase = pe.baseLum;

  const pts = ringPointsInto(ringPtsScratch, x0, y0, x1, y1, rc);
  if (pts.length < 2) return null;
  const mainPts = insetRingInto(mainPtsScratch, rect, corner, MENISCUS_INSET);
  // 本次采样的最大插值残差：> 阈值说明过渡还没收敛，写入 ST.fading 供
  // renderToPanelBuffer 豁免复用（复用会冻结这只时钟，过渡变跳变）。
  let maxDelta = 0;
  const st = stateForRing(el, pts.length);
  const ist = stateForInner(el, mainPts.length);
  const rawGl = scratchF64(rawGlScratch, mainPts.length);
  rawGlScratch = rawGl;
  const outsideFade = (sourceRect: DOMRect): number => {
    const gap = Math.max(
      rect.left - sourceRect.right,
      sourceRect.left - rect.right,
      rect.top - sourceRect.bottom,
      sourceRect.top - rect.bottom,
      0,
    );
    // 贴边/在内部为 1；越出边界采样半径连续收窄，外部光源衰减更快。
    // 分母用 10 让退出时尾巴更长、更柔，不会在刚出界时突然收没。
    return 10 / (10 + gap);
  };

  for (let i = 0; i < pts.length; i++) {
    const x = pts[i].x;
    const y = pts[i].y;
    let overPanel = false;
    if (panels) {
      for (let pi = 0; pi < panels.length; pi++) {
        const p = panels[pi];
        if (
          x >= p.left - 4 &&
          x <= p.right + 4 &&
          y >= p.top - 4 &&
          y <= p.bottom + 4
        ) {
          overPanel = true;
          break;
        }
      }
    }
    const curveHas = sampleCurveAtInto(x, y, nearCurve, SAMPLE_R, curveOut);
    // 工具栏叠在曲线/设备卡上时，底下的整卡描边/底色已被玻璃模糊，
    // 视觉上仍清晰的只有开关/圆点/chip，因此只采 inner 光源。
    const cardHas = sampleColorInto(
      x,
      y,
      cards.grid,
      SAMPLE_R,
      overPanel,
      undefined,
      cardOut,
    );
    const curveS =
      curveHas && overPanel ? curveOut.s * CURVE_RING_DIM : curveOut.s;
    const cardS = cardHas && overPanel ? cardOut.s * COVERED_DIM : cardOut.s;
    // 多光混色：强度取最强者（不叠加，防选多爆亮），颜色按强度加权
    // 混合。赢家通吃会在曲线与背景光强度相近处产生色彩突变。
    let hasSample = false;
    let sampleS = 0;
    let sampleR = 0;
    let sampleG = 0;
    let sampleB = 0;
    if (overPanel && curveHas && cardHas) {
      hasSample = true;
      sampleS = Math.max(curveS, cardS);
      const inv = curveS + cardS;
      sampleR = (curveOut.r * curveS + cardOut.r * cardS) / inv;
      sampleG = (curveOut.g * curveS + cardOut.g * cardS) / inv;
      sampleB = (curveOut.b * curveS + cardOut.b * cardS) / inv;
    } else if (overPanel && curveHas) {
      hasSample = true;
      sampleS = curveS;
      sampleR = curveOut.r;
      sampleG = curveOut.g;
      sampleB = curveOut.b;
    } else if (cardHas) {
      hasSample = true;
      sampleS = cardS;
      sampleR = cardOut.r;
      sampleG = cardOut.g;
      sampleB = cardOut.b;
    }
    const targetA = hasSample ? sampleS : 0;
    const aDelta = targetA - st.a[i];
    st.a[i] += aDelta * fadeK;
    if (Math.abs(aDelta) > 0.004) ST.fadePending = true;
    if (Math.abs(aDelta) > maxDelta) maxDelta = Math.abs(aDelta);
    if (hasSample) {
      const fresh = st.a[i] < 0.01 && targetA > 0;
      const k = fresh ? 1 : colorK;
      st.r[i] += (sampleR - st.r[i]) * k;
      st.g[i] += (sampleG - st.g[i]) * k;
      st.b[i] += (sampleB - st.b[i]) * k;
    }
  }
  // 描边亮度沿路径平滑：高强小半径（开关塔）与低强宽半径（边框基底）
  // 并存时，逐点取最强光源会在两者交替主导的区域产生暗亮分层。
  // 与暗部平滑同款的弧长加权窗（12px）抹平沿路径的亮度起伏。
  // 光源的空间分布不变，只让描边的衰减过渡连续。
  {
    const n = st.a.length;
    if (n > 2) {
      let cum = smoothCum;
      let out = smoothOut;
      if (!cum || !out || cum.length < n || out.length < n) {
        cum = smoothCum = new Float64Array(n);
        out = smoothOut = new Float64Array(n);
      }
      cum[0] = 0;
      for (let i = 1; i < n; i++) {
        cum[i] =
          cum[i - 1] +
          Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      }
      const total =
        cum[n - 1] + Math.hypot(pts[0].x - pts[n - 1].x, pts[0].y - pts[n - 1].y);
      const W = 12;
      for (let i = 0; i < n; i++) {
        let sum = st.a[i];
        let wsum = 1;
        for (let di = 0; di < 2; di++) {
          const dir = di === 0 ? -1 : 1;
          for (let step = 1; step < n; step++) {
            const j = (i + dir * step + n) % n;
            if (j === i) break;
            const d0 = Math.abs(cum[i] - cum[j]);
            const d = Math.min(d0, total - d0);
            if (d > W) break;
            const wt = 1 - d / W;
            sum += st.a[j] * wt;
            wsum += wt;
          }
        }
        out[i] = sum / wsum;
      }
      for (let i = 0; i < n; i++) st.a[i] = out[i];
    }
  }
  // 内光直接在内圈路径上逐点采样，省去外圈的序号映射，
  // 圆角处的采样点与绘制点一一对应。
  // 外圈→内圈序号映射：描边染色联动内泛光用（同暗部的映射方式）
  const mapMain = mapRingToReferenceInto(mapMainScratch, mainPts, pts);
  // 曲线内圈采样半径按面板尺度放大：内圈采样点都贴着边，而曲线是从
  // 面板中间穿过的线光源，固定 16px 半径够不到（工具栏悬浮在曲线卡上时
  // 内泛光看不到曲线）。取面板短边的 0.8，
  // 让「线穿过面板中央」也能被边界点采到，且保留位置疏密（离线远的
  // 一侧自然衰减）。
  const curveR = Math.max(
    INNER_SAMPLE_R,
    Math.min(rect.width, rect.height) * 0.8,
  );
  for (let j = 0; j < mainPts.length; j++) {
    const glowP = mainPts[j];
    sampleInnerInto(
      glowP.x,
      glowP.y,
      cards.grid,
      INNER_SAMPLE_R,
      outsideFade,
      innerOut,
    );
    const lum = innerOut.hasLum ? innerOut.lum : panelBase;
    const prox = innerOut.hasLum ? innerOut.prox : 0;
    // 只有比玻璃更亮的部分才算“光”，暗色滑块/描边不参与。
    const contrast = Math.max(0, lum - panelBase) / 255;
    // 曲线光源：工具栏玻璃盖在曲线卡上时，曲线本身作为 inner 光源参与
    // 内泛光（与环带同规则：仅玻璃覆盖时参与，按玻璃厚度衰减）。
    // 必须短路：无条件采样会让每个内圈点遍历整条曲线点集，视图切换
    // 全量重画时每帧都吃 O(内圈点×曲线点)，这是视图切换掉帧的元凶。
    const curveHas = toolOverPanel
      ? sampleCurveAtInto(glowP.x, glowP.y, nearCurve, curveR, curveOut)
      : false;
    // 多光混色：同环带，强度取 max，颜色按强度加权
    let tintHas = false;
    let tintS = 0;
    let tintR = 0;
    let tintG = 0;
    let tintB = 0;
    if (innerOut.hasColor && curveHas) {
      const sa = curveOut.s;
      const sb = innerOut.s;
      const inv = sa + sb;
      tintHas = true;
      tintS = Math.max(sa, sb);
      tintR = (curveOut.r * sa + innerOut.r * sb) / inv;
      tintG = (curveOut.g * sa + innerOut.g * sb) / inv;
      tintB = (curveOut.b * sa + innerOut.b * sb) / inv;
    } else if (innerOut.hasColor) {
      tintHas = true;
      tintS = innerOut.s;
      tintR = innerOut.r;
      tintG = innerOut.g;
      tintB = innerOut.b;
    } else if (curveHas) {
      tintHas = true;
      tintS = curveOut.s;
      tintR = curveOut.r;
      tintG = curveOut.g;
      tintB = curveOut.b;
    }
    const innerFade = toolOverPanel ? COVERED_INNER_DIM : 1;
    const colorEnergy = tintHas ? Math.min(1, (tintS * innerFade) / 1.1) : 0;
    const lumEnergy =
      Math.min(1, contrast * 1.6) * Math.pow(prox, 0.8) * innerFade;
    // 描边被染色即出内泛光：外圈 st.a 映射为内光目标的附加项，
    // 内圈采集的光源可以比玻璃暗。
    const ringIdx = mapMain[j] ?? 0;
    const ringA = st.a[ringIdx];
    const targetGl = Math.min(
      1,
      colorEnergy + lumEnergy * 0.55 + ringA * RING_GLOW_K,
    );
    rawGl[j] = targetGl;
    if (tintHas) {
      const kg =
        ist.gl[j] < 0.01 && targetGl > 0
          ? 1
          : movingTool
            ? COLOR_K
            : scaleK(COLOR_K, scale);
      ist.ir[j] += (tintR - ist.ir[j]) * kg;
      ist.ig[j] += (tintG - ist.ig[j]) * kg;
      ist.ib[j] += (tintB - ist.ib[j]) * kg;
    } else if (ringA > 0.02) {
      // 内圈无染色源但描边有色：内光沿用描边色
      const kg =
        ist.gl[j] < 0.01 && targetGl > 0
          ? 1
          : movingTool
            ? COLOR_K
            : scaleK(COLOR_K, scale);
      ist.ir[j] += (st.r[ringIdx] - ist.ir[j]) * kg;
      ist.ig[j] += (st.g[ringIdx] - ist.ig[j]) * kg;
      ist.ib[j] += (st.b[ringIdx] - ist.ib[j]) * kg;
    }
  }

  const rawN = mainPts.length;
  // 主路径在圆角处点距约 2px、直边约 8px，固定点数窗口算出的局部峰值
  // 否则圆角/直边的暗部形状会不一致。按路径弧长开窗。
  const cumLen = scratchF64(cumLenScratch, rawN);
  cumLenScratch = cumLen;
  cumLen[0] = 0;
  for (let i = 1; i < rawN; i++) {
    cumLen[i] =
      cumLen[i - 1] +
      Math.hypot(
        mainPts[i].x - mainPts[i - 1].x,
        mainPts[i].y - mainPts[i - 1].y,
      );
  }
  const totalLen = cumLen[rawN - 1];
  const pathDist = (a: number, b: number): number => {
    const d = Math.abs(cumLen[a] - cumLen[b]);
    return Math.min(d, Math.max(0, totalLen - d));
  };

  // 平滑与局部峰值都沿整圈路径弧长开窗（跨圆角/直边边界连续），
  // 避免光源靠近圆角时在段边界被切成孤立暗点。
  const shadeGl = scratchF64(shadeGlScratch, rawN);
  shadeGlScratch = shadeGl;
  for (let i = 0; i < rawN; i++) {
    let sum = rawGl[i];
    let wsum = 1;
    for (let di = 0; di < 2; di++) {
      const dir = di === 0 ? -1 : 1;
      for (let step = 1; step < rawN; step++) {
        const j = (i + dir * step + rawN) % rawN;
        if (j === i) break;
        const d = pathDist(i, j);
        if (d > SHADE_SMOOTH_R) break;
        const w = 1 - d / SHADE_SMOOTH_R;
        sum += rawGl[j] * w;
        wsum += w;
      }
    }
    shadeGl[i] = sum / wsum;
  }

  const rawSh = scratchF64(rawShScratch, rawN);
  rawShScratch = rawSh;
  for (let i = 0; i < rawN; i++) {
    const glDelta = rawGl[i] - ist.gl[i];
    ist.gl[i] += glDelta * fadeK;
    if (Math.abs(glDelta) > 0.004) ST.fadePending = true;
    if (Math.abs(glDelta) > maxDelta) maxDelta = Math.abs(glDelta);
    // 暗部只贴在内光带与外光交界处：强度直接跟内光能量走，
    // 沿圆周在亮点两侧做 bump 会围着内光包一圈。
    rawSh[i] = smoothstep(0.08, 0.5, shadeGl[i]);
  }
  // 对暗部目标本身做一次沿路径的宽窗平滑：
  // 圆角点距约 2px，不平滑会把暗部收敛成孤立小点。
  for (let i = 0; i < rawN; i++) {
    let sum = rawSh[i];
    let wsum = 1;
    for (let di = 0; di < 2; di++) {
      const dir = di === 0 ? -1 : 1;
      for (let step = 1; step < rawN; step++) {
        const j = (i + dir * step + rawN) % rawN;
        if (j === i) break;
        const d = pathDist(i, j);
        if (d > SHADE_OUT_SMOOTH_R) break;
        const w = 1 - d / SHADE_OUT_SMOOTH_R;
        sum += rawSh[j] * w;
        wsum += w;
      }
    }
    const shDelta = sum / wsum - ist.sh[i];
    ist.sh[i] += shDelta * fadeK;
    if (Math.abs(shDelta) > 0.004) ST.fadePending = true;
    if (Math.abs(shDelta) > maxDelta) maxDelta = Math.abs(shDelta);
  }
  // 暗部不是压暗，而是在该处停止绘制内光（lit=0），
  // 让底层默认高光样式的暗部自己透出来；shade 只是控制这个“留空”的平滑形状。
  // 暗部为独立乘式层叠暗，内光不受 shade 停光
  const litAt = (i: number): number => ist.gl[i];
  const tintOut: Rgb = { r: 255, g: 255, b: 255 };
  const tintAt = (i: number): Rgb => {
    if (ist.gl[i] > 0.02) {
      tintOut.r = ist.ir[i];
      tintOut.g = ist.ig[i];
      tintOut.b = ist.ib[i];
    } else {
      tintOut.r = 255;
      tintOut.g = 255;
      tintOut.b = 255;
    }
    return tintOut;
  };

  // 外圈染色高光（根级取色每帧缓存一次，省去逐面板读根 computed style）
  const baseRgb = rootColorCached("ringBase", ringBaseRgb);
  if (maxDelta > 0.004) ST.fading.add(el);
  else ST.fading.delete(el);
  return {
    rect,
    corner,
    pts,
    mainPts,
    st,
    ist,
    toolFade,
    glowAlpha,
    litAt,
    tintAt,
    baseRgb,
  };
}
