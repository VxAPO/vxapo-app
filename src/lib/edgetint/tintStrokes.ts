// 边缘染色的描边带绘制：高质量超采样描边与整张离屏模糊泛光。
import { strokeChunkBand } from "./geometry";
import type { RingPoint, Rgb } from "./geometry";
import { ST } from "./state";
import { ensureSoftCanvas, ensureSsCanvas } from "./canvasPool";

export function strokeHighQualityBand(
  bandCtx: CanvasRenderingContext2D,
  pts: Array<RingPoint>,
  lineWidth: number | ((i: number) => number),
  alphaAt: (i: number) => number,
  colorAt: (i: number) => Rgb,
  toolFade: number,
  scale: number = 4,
): void {
  if (pts.length < 2) return;
  // 运行时二分开关（perf 分支归因用）：__vxSS 覆盖超采样倍率
  const SCALE = (globalThis as { __vxSS?: number }).__vxSS ?? scale;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const PAD = 8;
  const ox = Math.floor(minX - PAD);
  const oy = Math.floor(minY - PAD);
  const ow = Math.ceil(maxX - minX + PAD * 2);
  const oh = Math.ceil(maxY - minY + PAD * 2);
  ensureSsCanvas(ow * SCALE, oh * SCALE);
  if (!ST.ssCanvas || !ST.ssCtx) {
    strokeChunkBand(bandCtx, pts, lineWidth, alphaAt, colorAt, toolFade);
    return;
  }
  ST.ssCtx.setTransform(1, 0, 0, 1, 0, 0);
  // 只清本次真正会被读回的窗口：画布会按历史最大尺寸保留，整张清屏纯属浪费
  ST.ssCtx.clearRect(0, 0, ow * SCALE, oh * SCALE);
  ST.ssCtx.setTransform(SCALE, 0, 0, SCALE, -ox * SCALE, -oy * SCALE);
  strokeChunkBand(ST.ssCtx, pts, lineWidth, alphaAt, colorAt, toolFade);
  const smoothing = bandCtx.imageSmoothingEnabled;
  bandCtx.imageSmoothingEnabled = true;
  bandCtx.imageSmoothingQuality = ((globalThis as { __vxSSQ?: string })
    .__vxSSQ ?? "high") as ImageSmoothingQuality;
  bandCtx.drawImage(ST.ssCanvas, 0, 0, ow * SCALE, oh * SCALE, ox, oy, ow, oh);
  bandCtx.imageSmoothingEnabled = smoothing;
}

export function strokeGlowBand(
  bandCtx: CanvasRenderingContext2D,
  pts: Array<RingPoint>,
  lineWidth: number | ((i: number) => number),
  blurPx: number,
  alphaAt: (i: number) => number,
  colorAt: (i: number) => Rgb,
  toolFade: number,
): void {
  // 尖峰归因：每次模糊带绘制计入 blurLast/blurSum（一个 drawPanel 含最多 4 次）
  const t0 = performance.now();
  strokeGlowBandInner(
    bandCtx,
    pts,
    lineWidth,
    blurPx,
    alphaAt,
    colorAt,
    toolFade,
  );
  const dt = performance.now() - t0;
  ST.stats.blurLast += dt;
  ST.stats.blurSum += dt;
}

function strokeGlowBandInner(
  bandCtx: CanvasRenderingContext2D,
  pts: Array<RingPoint>,
  lineWidth: number | ((i: number) => number),
  blurPx: number,
  alphaAt: (i: number) => number,
  colorAt: (i: number) => Rgb,
  toolFade: number,
): void {
  if (pts.length < 2) return;
  if (blurPx <= 0.2) {
    strokeChunkBand(bandCtx, pts, lineWidth, alphaAt, colorAt, toolFade);
    return;
  }
  // 先无 blur 画到离屏小画布，再整张模糊一次：
  // 既比逐 chunk 设 filter 快，也避免 chunk 接缝在圆角处产生锯齿/色带。
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxW = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    const w = typeof lineWidth === "function" ? lineWidth(i) : lineWidth;
    if (w > maxW) maxW = w;
  }
  const pad = Math.ceil(blurPx * 3 + maxW / 2 + 2);
  const ox = Math.floor(minX - pad);
  const oy = Math.floor(minY - pad);
  const ow = Math.ceil(maxX - minX + pad * 2);
  const oh = Math.ceil(maxY - minY + pad * 2);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const sw = Math.max(1, Math.ceil(ow * dpr));
  const sh = Math.max(1, Math.ceil(oh * dpr));
  ensureSoftCanvas(sw, sh);
  if (!ST.softCanvas || !ST.softCtx) {
    const prevFilter = bandCtx.filter;
    bandCtx.filter = `blur(${blurPx}px)`;
    try {
      strokeChunkBand(bandCtx, pts, lineWidth, alphaAt, colorAt, toolFade);
    } finally {
      bandCtx.filter = prevFilter;
    }
    return;
  }
  ST.softCtx.setTransform(1, 0, 0, 1, 0, 0);
  ST.softCtx.clearRect(0, 0, sw, sh);
  // 离屏画布按 DPR 渲染，避免圆角/细线在低分辨率下产生锯齿。
  ST.softCtx.setTransform(dpr, 0, 0, dpr, -ox * dpr, -oy * dpr);
  strokeChunkBand(ST.softCtx, pts, lineWidth, alphaAt, colorAt, toolFade);
  const prevFilter = bandCtx.filter;
  bandCtx.filter = `blur(${blurPx}px)`;
  bandCtx.drawImage(ST.softCanvas, 0, 0, sw, sh, ox, oy, ow, oh);
  bandCtx.filter = prevFilter;
}
