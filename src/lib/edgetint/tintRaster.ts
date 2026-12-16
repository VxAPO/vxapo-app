// canvas2d 栅格后端：按采样产物画描边、内光与暗部，并作为 drawPanel 入口。
import {
  LINE_ALPHA,
  MENISCUS_ALPHA,
  MENISCUS_BLUR,
  MENISCUS_HALO_ALPHA,
  MENISCUS_HALO_BLUR,
  MENISCUS_HALO_WIDTH,
  MENISCUS_WIDTH,
  edgeShadeAlpha,
  edgeShadeRgb,
  insetRingInto,
  isDark,
  mapRingToReferenceInto,
  strokeUniformBand,
} from "./geometry";
import type { RingPoint } from "./geometry";
import { roundedRectPath } from "./primitives";
import type { LightSet } from "./primitives";
import { rootColorCached } from "./state";
import { samplePanel } from "./tintSample";
import type { PanelSample } from "./tintSample";
import { strokeGlowBand, strokeHighQualityBand } from "./tintStrokes";

const darkPtsScratch: RingPoint[] = [];
const mapDarkScratch: number[] = [];

/** canvas2d 栅格阶段（原 drawPanel 栅格段逐字搬移；变量从采样产物解构）。 */
export function rasterPanel2d(
  s: PanelSample,
  ctx2: CanvasRenderingContext2D,
  shadeCtx2: CanvasRenderingContext2D,
): void {
  const {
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
  } = s;
  if (isDark()) {
    strokeUniformBand(ctx2, pts, 0.9, 0, baseRgb, toolFade);
  } else {
    strokeUniformBand(shadeCtx2, pts, 0.9, 0, baseRgb, toolFade);
  }
  strokeHighQualityBand(
    ctx2,
    pts,
    1,
    (i) => st.a[i] * LINE_ALPHA,
    (i) => ({ r: st.r[i], g: st.g[i], b: st.b[i] }),
    toolFade,
  );
  // 宽层只在高亮处显现：亮粗暗细由 alpha 控制，避免逐点线宽造成小点
  strokeHighQualityBand(
    ctx2,
    pts,
    2.6,
    (i) => Math.pow(st.a[i] / 2.4, 2) * 0.26,
    (i) => ({ r: st.r[i], g: st.g[i], b: st.b[i] }),
    toolFade,
  );
  // 完整内光 blur：工具栏滚动期间由离屏 buffer 复用承担成本。
  // __vxNoBlur：运行时二分开关（perf 归因），关闭全部模糊带绘制
  if (
    glowAlpha > 0.002 &&
    !(globalThis as { __vxNoBlur?: boolean }).__vxNoBlur
  ) {
    // 染色向内侧轻微 blur：裁剪到卡片内部，避免向外发糊
    ctx2.save();
    roundedRectPath(ctx2, rect.left, rect.top, rect.width, rect.height, corner);
    ctx2.clip();
    strokeGlowBand(
      ctx2,
      pts,
      3,
      2,
      (i) => st.a[i] * LINE_ALPHA * 0.3 * glowAlpha,
      (i) => ({ r: st.r[i], g: st.g[i], b: st.b[i] }),
      toolFade,
    );
    ctx2.restore();
    // 细光核与近光晕：宽度随亮度微调
    const coreW = (i: number): number =>
      Math.max(0.6, MENISCUS_WIDTH * (0.3 + 0.85 * litAt(i)));
    strokeGlowBand(
      ctx2,
      mainPts,
      coreW,
      MENISCUS_BLUR,
      (i) => litAt(i) * MENISCUS_ALPHA * glowAlpha,
      (i) => tintAt(i),
      toolFade,
    );
    // 近光晕：能量越高越宽，亮度降低时半径同步收窄
    strokeGlowBand(
      ctx2,
      mainPts,
      (i) => Math.max(0.5, MENISCUS_HALO_WIDTH * Math.pow(litAt(i), 1.25)),
      MENISCUS_HALO_BLUR,
      (i) => Math.pow(litAt(i), 2) * MENISCUS_HALO_ALPHA * glowAlpha,
      (i) => tintAt(i),
      toolFade,
    );
  }

  // 暗部：独立乘式层。单条软带贴边 + 轻模糊，避免多条 1px 同心环
  // 在抗锯齿下出现脏边的颗粒感。
  const darkRgb = rootColorCached("edgeShade", edgeShadeRgb);
  const darkAlpha = edgeShadeAlpha() * glowAlpha;
  const darkPts = insetRingInto(darkPtsScratch, rect, corner, 1.4);
  if (darkAlpha > 0.002 && darkPts.length >= 2) {
    const mapDark = mapRingToReferenceInto(mapDarkScratch, darkPts, mainPts);
    shadeCtx2.save();
    roundedRectPath(
      shadeCtx2,
      rect.left,
      rect.top,
      rect.width,
      rect.height,
      corner,
    );
    shadeCtx2.clip();
    strokeGlowBand(
      shadeCtx2,
      darkPts,
      1.8,
      1.6,
      (i) => Math.pow(ist.sh[mapDark[i] ?? 0], 1.3) * darkAlpha,
      () => darkRgb,
      toolFade,
    );
    shadeCtx2.restore();
  }
}

/** canvas2d 栅格后端入口（对外行为与拆分前的 drawPanel 一致）：采样 → 栅格。 */
export function drawPanel(
  el: HTMLElement,
  ctx2: CanvasRenderingContext2D,
  shadeCtx2: CanvasRenderingContext2D,
  cards: LightSet,
  frameScale = 1,
): void {
  const s = samplePanel(el, cards, frameScale);
  if (!s) return;
  rasterPanel2d(s, ctx2, shadeCtx2);
}
