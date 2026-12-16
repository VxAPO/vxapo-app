// 环带条带的三角网格构建与 GL 绘制：段内均宽、闭合环/折线拓扑、条带外扩与统一变量。
import { segmentRanges } from "./geometry";
import type { Rgb, RingPoint } from "./geometry";
import { glState } from "./glContext";

export interface Band {
  pts: RingPoint[];
  widthAt: (i: number) => number;
  alphaAt: (i: number) => number;
  colorAt: (i: number) => Rgb;
  sigma: number;
  clip: boolean;
  /** circleMap 边峰剖面（贴边亮、向内柔散）；缺省 box⊗gauss 对称剖面 */
  arc?: boolean;
}

/**
 * 复刻 canvas2d strokeChunkBand 的「段内均宽」语义：可变宽条带在每条直边/
 * 圆弧段内以整段平均宽度画一条匀宽带（而非逐点变宽）。逐点变宽会让带缘
 * 随 litAt 起伏，带间出现暗谷/亮脊（衰减带起点的亮点）；匀宽
 * 把这些结构抹平，与 canvas2d 参考一致。
 */
export function meanWidthFn(
  pts: RingPoint[],
  widthAt: (i: number) => number,
  smoothL: number,
): (i: number) => number {
  const n = pts.length;
  const raw = new Float32Array(n);
  for (const [s, e] of segmentRanges(pts)) {
    let sum = 0;
    for (let i = s; i <= e; i++) sum += widthAt(i);
    const mean = Math.max(0.1, sum / (e - s + 1));
    for (let i = s; i <= e; i++) raw[i] = mean;
  }
  // 沿闭合路径弧长做一次小窗平滑：canvas2d 段均宽画完还有整带 isotropic
  // blur，段界宽度台阶被顺带沿路径抹平。GL 剖面逐截面独立，不参与该平滑，
  // 圆角段（短、均宽贴局部光照）与直边段（长、大范围平均）在接缝处
  // 硬台阶，观感「圆角泛光与直边不一样」。窗口 2×blurPx 与参考模糊
  // 的抹平范围同阶。
  const cum = new Float32Array(n);
  for (let i = 1; i < n; i++) {
    cum[i] =
      cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  const total =
    cum[n - 1] + Math.hypot(pts[0].x - pts[n - 1].x, pts[0].y - pts[n - 1].y);
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = raw[i];
    let wsum = 1;
    for (const dir of [-1, 1]) {
      for (let step = 1; step < n; step++) {
        const j = (i + dir * step + n) % n;
        if (j === i) break;
        const d0 = Math.abs(cum[i] - cum[j]);
        const d = Math.min(d0, total - d0);
        if (d > smoothL) break;
        const wt = 1 - d / smoothL;
        sum += raw[j] * wt;
        wsum += wt;
      }
    }
    w[i] = sum / wsum;
  }
  return (i: number) => w[i];
}

export const STRIDE = 9; // pos2 + edge + sd + half + alpha + rgb3

/** 顶点写入缓冲：按最大顶点数扩容，复用前缀，避免每条带分配数组。 */
let stripScratch: Float32Array | null = null;

/** 由环带点集构建条带三角网格（逐段、逐点外扩 3σ+1px）。 */
export function buildStrip(
  pts: RingPoint[],
  band: Band,
  dpr: number,
  ox: number,
  oy: number,
): { data: Float32Array; segs: Array<{ start: number; count: number }> } {
  const segs: Array<{ start: number; count: number }> = [];
  const n = pts.length;
  const need = (2 * n + 2) * STRIDE;
  if (!stripScratch || stripScratch.length < need) {
    stripScratch = new Float32Array(Math.max(need, 1024));
  }
  const buf = stripScratch;
  let w = 0;
  let vertices = 0;
  const emit = (i: number, prevIdx: number, nextIdx: number) => {
    const p = pts[i];
    const prev = pts[prevIdx];
    const next = pts[nextIdx];
    let dx = next.x - prev.x;
    let dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const nx = -dy;
    const ny = dx;
    // alpha=0 的点也必须占位：跳过会让条带跨接成弦，闭合环跨角的弦
    // 切进环内（sd≈0 → 满 alpha），形成贯穿面板的对角亮带。
    // 片元里 a<=0.003 会 discard，零 alpha 顶点只是几何占位。
    const a = band.alphaAt(i);
    const c = band.colorAt(i);
    const half = (band.widthAt(i) / 2) * dpr;
    const ext = half + 3 * band.sigma * dpr + 1;
    const px = (p.x - ox) * dpr;
    const py = (p.y - oy) * dpr;
    const rr = c.r / 255;
    const gg = c.g / 255;
    const bb = c.b / 255;
    // 左沿 (+1)：符号距离 +ext
    buf[w++] = px + nx * ext;
    buf[w++] = py + ny * ext;
    buf[w++] = 1;
    buf[w++] = ext;
    buf[w++] = half;
    buf[w++] = a;
    buf[w++] = rr;
    buf[w++] = gg;
    buf[w++] = bb;
    // 右沿 (-1)：符号距离 -ext
    buf[w++] = px - nx * ext;
    buf[w++] = py - ny * ext;
    buf[w++] = -1;
    buf[w++] = -ext;
    buf[w++] = half;
    buf[w++] = a;
    buf[w++] = rr;
    buf[w++] = gg;
    buf[w++] = bb;
    vertices += 2;
  };
  // 闭合环（ringPoints/insetRing 产物首尾同点）：单条带绕环一周，切线用环回
  // 中心差分。圆角矩形直边→圆弧切向连续，brk 处不切断，两段端帽
  // 对顶留下的接缝竖线随之消失。
  const closed =
    n > 3 &&
    Math.abs(pts[0].x - pts[n - 1].x) < 1e-4 &&
    Math.abs(pts[0].y - pts[n - 1].y) < 1e-4;
  if (closed) {
    const m = n - 1; // 去掉重复的闭合点，环回取邻居
    for (let i = 0; i < m; i++) {
      emit(i, i === 0 ? m - 1 : i - 1, i === m - 1 ? 0 : i + 1);
    }
    // 封口：TRIANGLE_STRIP 是线性序列，无法自动环回，故重复第一对顶点，
    // 让末段（pts[m-1]→pts[0]）被四边形覆盖。
    emit(0, m - 1, 1);
    if (vertices >= 4) segs.push({ start: 0, count: vertices });
    return { data: buf.subarray(0, w), segs };
  }
  // 开放折线：按 brk 切段，段内才共享切线；每段独立 TRIANGLE_STRIP，
  // 避免跨段连接出垃圾四边形。
  let segStart = 0;
  const flush = (s: number, e: number) => {
    if (e - s < 1) return;
    const startVertex = vertices;
    for (let i = s; i <= e; i++) {
      emit(i, Math.max(s, i - 1), Math.min(e, i + 1));
    }
    const count = vertices - startVertex;
    if (count >= 3) segs.push({ start: startVertex, count });
  };
  for (let i = 0; i < n; i++) {
    if (pts[i].brk && i > segStart) {
      flush(segStart, i - 1);
      segStart = i;
    }
  }
  flush(segStart, n - 1);
  return { data: buf.subarray(0, w), segs };
}

export function drawBand(
  g: WebGLRenderingContext,
  band: Band,
  dpr: number,
  ox: number,
  oy: number,
  clipRect: { x: number; y: number; w: number; h: number; r: number },
): void {
  // 与 strokeChunkBand 一致：整带最大 alpha ≤0.003 则整带跳过
  let maxA = 0;
  for (let i = 0; i < band.pts.length; i++) {
    const a = band.alphaAt(i);
    if (a > maxA) maxA = a;
  }
  if (maxA <= 0.003) return;
  const { data, segs } = buildStrip(band.pts, band, dpr, ox, oy);
  if (!segs.length) return;
  g.bindBuffer(g.ARRAY_BUFFER, glState.buf!);
  g.bufferData(g.ARRAY_BUFFER, data, g.DYNAMIC_DRAW);
  const B = STRIDE * 4;
  const attr = (name: string, size: number, offset: number) => {
    const loc = glState.attrs[name] ?? -1;
    if (loc >= 0) {
      g.enableVertexAttribArray(loc);
      g.vertexAttribPointer(loc, size, g.FLOAT, false, B, offset);
    }
  };
  attr("aPos", 2, 0);
  attr("aEdge", 1, 8);
  attr("aSd", 1, 12);
  attr("aHalf", 1, 16);
  attr("aAlpha", 1, 20);
  attr("aRgb", 3, 24);
  g.uniform1f(glState.locs.uSigma, Math.max(0.01, band.sigma * dpr));
  g.uniform1f(glState.locs.uProfile, band.arc ? 1 : 0);
  g.uniform1f(glState.locs.uClipUse, band.clip ? 1 : 0);
  g.uniform4f(glState.locs.uClipRect, clipRect.x, clipRect.y, clipRect.w, clipRect.h);
  g.uniform1f(glState.locs.uClipRadius, clipRect.r);
  for (const seg of segs) {
    g.drawArrays(g.TRIANGLE_STRIP, seg.start, seg.count);
  }
  // 调试追踪（__vxGLTrace 数组存在时）：逐带记录 GL 错误码与规模
  {
    const t = (globalThis as { __vxGLTrace?: unknown[] }).__vxGLTrace;
    if (t)
      t.push({
        op: "band",
        err: g.getError(),
        segs: segs.length,
        verts: data.length / STRIDE,
        v0: Array.from(data.subarray(0, 9)),
      });
  }
}
