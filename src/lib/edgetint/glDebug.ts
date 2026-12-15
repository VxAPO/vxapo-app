// WebGL 栅格后端的调试入口：条带回放、自检三角形与画布挂载/移除。
import { ringPoints } from "./geometry";
import { ensureGl, glState } from "./glContext";
import { buildStrip, STRIDE, type Band } from "./glStrip";

/** 调试回放：用真实条带管线画一个合成矩形环并读回（隔离 数据 vs 绘制路径）。 */
export function __glReplay(): {
  nzStripHard: number;
  nzStrip: number;
  nzTri: number;
  err: number;
  segs: number;
  v0: number[];
} | null {
  const g = ensureGl();
  if (!g || !glState.prog) return null;
  const gw = (glState.canvas!.width = 256);
  const gh = (glState.canvas!.height = 128);
  g.viewport(0, 0, gw, gh);
  g.useProgram(glState.prog);
  g.uniform2f(glState.locs.uScale, 2 / gw, -2 / gh);
  g.uniform2f(glState.locs.uOff, -1, 1);
  g.clearColor(0, 0, 0, 0);
  g.clear(g.COLOR_BUFFER_BIT);
  // 合成矩形环（借 ringPoints 造点集）
  const pts = ringPoints(20, 20, 236, 108, 12);
  const band: Band = {
    pts,
    widthAt: () => 3,
    alphaAt: () => 1,
    colorAt: () => ({ r: 255, g: 128, b: 32 }),
    sigma: 0.3,
    clip: false,
  };
  const { data, segs } = buildStrip(pts, band, 1, 0, 0);
  const setupAttrs = () => {
    g.bindBuffer(g.ARRAY_BUFFER, glState.buf!);
    g.bufferData(g.ARRAY_BUFFER, data, g.DYNAMIC_DRAW);
    const B = STRIDE * 4;
    const attr = (name: string, size: number, off: number) => {
      const loc = g.getAttribLocation(glState.prog!, name);
      if (loc >= 0) {
        g.enableVertexAttribArray(loc);
        g.vertexAttribPointer(loc, size, g.FLOAT, false, B, off);
      }
    };
    attr("aPos", 2, 0);
    attr("aEdge", 1, 8);
    attr("aSd", 1, 12);
    attr("aHalf", 1, 16);
    attr("aAlpha", 1, 20);
    attr("aRgb", 3, 24);
  };
  const readNz = () => {
    const px = new Uint8Array(gw * gh * 4);
    g.readPixels(0, 0, gw, gh, g.RGBA, g.UNSIGNED_BYTE, px);
    let nz = 0;
    for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) nz++;
    return nz;
  };
  g.uniform1f(glState.locs.uSigma, Math.max(0.01, band.sigma));
  g.uniform1f(glState.locs.uClipUse, 0);
  g.uniform4f(glState.locs.uClipRect, 0, 0, 0, 0);
  g.uniform1f(glState.locs.uClipRadius, 0);
  // ① 硬编码条带（自检同款数值 + STRIP 拓扑 + 4 顶点）
  const stripData = new Float32Array([
    10, 10, 1, 2, 4, 1, 1, 0, 0,
    50, 10, -1, 2, 4, 1, 1, 0, 0,
    10, 50, 1, 2, 4, 1, 1, 0, 0,
    50, 50, -1, 2, 4, 1, 1, 0, 0,
  ]);
  g.bindBuffer(g.ARRAY_BUFFER, glState.buf!);
  g.bufferData(g.ARRAY_BUFFER, stripData, g.DYNAMIC_DRAW);
  {
    const B = STRIDE * 4;
    const attr = (name: string, size: number, off: number) => {
      const loc = g.getAttribLocation(glState.prog!, name);
      if (loc >= 0) {
        g.enableVertexAttribArray(loc);
        g.vertexAttribPointer(loc, size, g.FLOAT, false, B, off);
      }
    };
    attr("aPos", 2, 0);
    attr("aEdge", 1, 8);
    attr("aSd", 1, 12);
    attr("aHalf", 1, 16);
    attr("aAlpha", 1, 20);
    attr("aRgb", 3, 24);
  }
  g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
  const nzStripHard = readNz();
  g.clear(g.COLOR_BUFFER_BIT);
  // ② buildStrip 数据 + 条带拓扑
  setupAttrs();
  const first = segs[0];
  g.drawArrays(g.TRIANGLE_STRIP, first.start, first.count);
  const nzStrip = readNz();
  g.clear(g.COLOR_BUFFER_BIT);
  // ② 三角形拓扑（同一份前3顶点）
  g.drawArrays(g.TRIANGLES, 0, 3);
  const nzTri = readNz();
  const err = g.getError();
  return {
    nzStripHard,
    nzStrip,
    nzTri,
    err,
    segs: segs.length,
    v0: Array.from(data.subarray(0, 27)),
  };
}

/** 调试：把共享 GL 画布贴到页面上（截图用），用完调 __glDetachDebug 移除。 */
export function __glAttachDebug(): number {
  if (!glState.canvas) return -1;
  glState.canvas.style.cssText = `position:fixed;left:0;top:0;width:${glState.canvas.width}px;height:${glState.canvas.height}px;z-index:99999;opacity:0.6;outline:4px solid red;`;
  if (!glState.canvas.parentElement) document.body.appendChild(glState.canvas);
  return glState.canvas.width * 10000 + glState.canvas.height;
}
export function __glDetachDebug(): void {
  glState.canvas?.remove();
}

/** 调试自检：用真实 program/blend 画一个硬编码 NDC 三角形并读回非空像素。 */
export function __glSelfTest(): {
  nz: number;
  err: number;
  gw: number;
  gh: number;
} | null {
  const g = ensureGl();
  if (!g || !glState.prog) return null;
  const gw = glState.canvas!.width || 64;
  const gh = glState.canvas!.height || 64;
  g.viewport(0, 0, gw, gh);
  g.useProgram(glState.prog);
  g.uniform2f(glState.locs.uScale, 2 / gw, -2 / gh);
  g.uniform2f(glState.locs.uOff, -1, 1);
  g.uniform1f(glState.locs.uSigma, 0.5);
  g.uniform1f(glState.locs.uClipUse, 0);
  g.uniform4f(glState.locs.uClipRect, 0, 0, 0, 0);
  g.uniform1f(glState.locs.uClipRadius, 0);
  g.clearColor(0, 0, 0, 0);
  g.clear(g.COLOR_BUFFER_BIT);
  // 覆盖画布左下角区域的直角三角形
  const data = new Float32Array([
    2, gh - 2, 1, 2, 4, 1, 1, 0, 0,
    gw - 2, gh - 2, 1, 2, 4, 1, 0, 1, 0,
    2, 2, 1, 2, 4, 1, 0, 0, 1,
  ]);
  g.bindBuffer(g.ARRAY_BUFFER, glState.buf!);
  g.bufferData(g.ARRAY_BUFFER, data, g.DYNAMIC_DRAW);
  const B = STRIDE * 4;
  const attr = (name: string, size: number, off: number) => {
    const loc = g.getAttribLocation(glState.prog!, name);
    if (loc >= 0) {
      g.enableVertexAttribArray(loc);
      g.vertexAttribPointer(loc, size, g.FLOAT, false, B, off);
    }
  };
  attr("aPos", 2, 0);
  attr("aEdge", 1, 8);
  attr("aSd", 1, 12);
  attr("aHalf", 1, 16);
  attr("aAlpha", 1, 20);
  attr("aRgb", 3, 24);
  g.drawArrays(g.TRIANGLES, 0, 3);
  const err = g.getError();
  const px = new Uint8Array(gw * gh * 4);
  g.readPixels(0, 0, gw, gh, g.RGBA, g.UNSIGNED_BYTE, px);
  let nz = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) nz++;
  return { nz, err, gw, gh };
}
