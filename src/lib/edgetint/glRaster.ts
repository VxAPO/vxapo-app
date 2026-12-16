// WebGL 栅格后端实现：采样 → 条带绘制（glow/dark 两轮）→ blit 进 PanelBuffer。
import { rootColorCached } from "./state";
import {
  edgeShadeAlpha,
  edgeShadeRgb,
  insetRingInto,
  LINE_ALPHA,
  mapRingToReferenceInto,
  MENISCUS_ALPHA,
  MENISCUS_BLUR,
  MENISCUS_HALO_ALPHA,
  MENISCUS_HALO_BLUR,
  MENISCUS_HALO_WIDTH,
  MENISCUS_WIDTH,
  PANEL_PAD,
} from "./geometry";
import type { Rgb, RingPoint } from "./geometry";
import { samplePanel, rasterPanel2d } from "./tint";
import type { TintRaster } from "./raster";
import { ensureGl, glState } from "./glContext";
import { drawBand, meanWidthFn, type Band } from "./glStrip";

const glDarkPtsScratch: RingPoint[] = [];
const glMapDarkScratch: number[] = [];
const ringColorOut: Rgb = { r: 0, g: 0, b: 0 };

export const glTintRaster: TintRaster = {
  id: "webgl",
  drawPanel(el, ctx2, shadeCtx2, cards, frameScale) {
    const s = samplePanel(el, cards, frameScale);
    if (!s) return;
    const g = ensureGl();
    if (!g || !glState.prog) {
      // WebGL 不可用：静默回退 canvas2d 栅格（采样产物同一份，语义一致）
      rasterPanel2d(s, ctx2, shadeCtx2);
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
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
    } = s;
    const w = rect.width + PANEL_PAD * 2;
    const h = rect.height + PANEL_PAD * 2;
    const gw = Math.max(1, Math.ceil(w * dpr));
    const gh = Math.max(1, Math.ceil(h * dpr));
    if (glState.canvas!.width !== gw) glState.canvas!.width = gw;
    if (glState.canvas!.height !== gh) glState.canvas!.height = gh;
    g.viewport(0, 0, gw, gh);
    g.useProgram(glState.prog);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    // 像素→NDC 变换（y 翻转）：每次按画布尺寸设置
    g.uniform2f(glState.locs.uScale, 2 / gw, -2 / gh);
    g.uniform2f(glState.locs.uOff, -1, 1);
    const ox = rect.left - PANEL_PAD;
    const oy = rect.top - PANEL_PAD;
    // 片元侧 sdRoundRect 语义：xy = 中心，zw = 半尺寸
    const clipRect = {
      x: PANEL_PAD * dpr + (rect.width * dpr) / 2,
      y: PANEL_PAD * dpr + (rect.height * dpr) / 2,
      w: (rect.width * dpr) / 2,
      h: (rect.height * dpr) / 2,
      r: corner * dpr,
    };
    const darkRgb = rootColorCached("edgeShade", edgeShadeRgb);
    const darkAlpha = edgeShadeAlpha() * glowAlpha;
    const darkPts = insetRingInto(glDarkPtsScratch, rect, corner, 1.4);
    const mapDark = mapRingToReferenceInto(glMapDarkScratch, darkPts, mainPts);
    const ringColorAt = (i: number): Rgb => {
      ringColorOut.r = st.r[i];
      ringColorOut.g = st.g[i];
      ringColorOut.b = st.b[i];
      return ringColorOut;
    };

    // ── glow 层条带（与 canvas2d 栅格段逐项同参）──
    g.bindFramebuffer(g.FRAMEBUFFER, null);
    const glowBands: Band[] = [
      {
        pts,
        widthAt: () => 1,
        alphaAt: (i) => st.a[i] * LINE_ALPHA * toolFade,
        colorAt: ringColorAt,
        sigma: 0.3,
        clip: false,
      },
      {
        pts,
        widthAt: () => 2.6,
        alphaAt: (i) => Math.pow(st.a[i] / 2.4, 2) * 0.26 * toolFade,
        colorAt: ringColorAt,
        sigma: 0.3,
        clip: false,
      },
      {
        pts,
        widthAt: () => 3,
        alphaAt: (i) => st.a[i] * LINE_ALPHA * 0.3 * glowAlpha * toolFade,
        colorAt: ringColorAt,
        // canvas2d 参考是 strokeGlowBand(..., 3, 2, ...) → blur(2) → σ=2/2=1。
        // 曾误写 MENISCUS_BLUR/2=0.6：尾巴短够不到描边根部，泛光起点与
        // 描边之间留 1px 暗接缝，直边观感也偏细偏硬。
        sigma: 1,
        clip: true,
        arc: true,
      },
      {
        pts: mainPts,
        widthAt: meanWidthFn(
          mainPts,
          (i) => Math.max(0.6, MENISCUS_WIDTH * (0.3 + 0.85 * litAt(i))),
          2 * MENISCUS_BLUR,
        ),
        alphaAt: (i) => litAt(i) * MENISCUS_ALPHA * glowAlpha * toolFade,
        colorAt: tintAt,
        sigma: MENISCUS_BLUR / 2,
        clip: false,
        arc: true,
      },
      {
        pts: mainPts,
        widthAt: meanWidthFn(
          mainPts,
          (i) => Math.max(0.5, MENISCUS_HALO_WIDTH * Math.pow(litAt(i), 1.25)),
          2 * MENISCUS_HALO_BLUR,
        ),
        alphaAt: (i) =>
          Math.pow(litAt(i), 2) * MENISCUS_HALO_ALPHA * glowAlpha * toolFade,
        colorAt: tintAt,
        sigma: MENISCUS_HALO_BLUR / 2,
        clip: false,
        // halo 也走边峰剖面：box 剖面的等值线贴着条带弦走，圆角处
        // 衰减起点被切成直线（沿半径方向一刀）；circleMap 锚定面板
        // SDF，等值线严格沿着圆角弧。
        arc: true,
      },
    ];
    for (const band of glowBands) drawBand(g, band, dpr, ox, oy, clipRect);
    g.flush();
    // 调试探针（提前到 blit 前）：确认条带绘制是否真的产生像素
    {
      const t = (globalThis as { __vxGLTrace?: unknown[] }).__vxGLTrace;
      if (t) {
        const px = new Uint8Array(gw * gh * 4);
        g.readPixels(0, 0, gw, gh, g.RGBA, g.UNSIGNED_BYTE, px);
        let nz = 0;
        for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) nz++;
        t.push({ op: "preBlitReadback", nz, gw, gh });
      }
    }
    ctx2.drawImage(
      glState.canvas!,
      0,
      0,
      glState.canvas!.width,
      glState.canvas!.height,
      ox,
      oy,
      w,
      h,
    );
    // 调试探针：blit 前读回 GL 画布，确认 glow 内容是否真实存在
    {
      const t = (globalThis as { __vxGLTrace?: unknown[] }).__vxGLTrace;
      if (t) {
        const px = new Uint8Array(gw * gh * 4);
        g.readPixels(0, 0, gw, gh, g.RGBA, g.UNSIGNED_BYTE, px);
        let nz = 0;
        for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) nz++;
        t.push({
          op: "glowReadback",
          nz,
          gw,
          gh,
          scale: Array.from(g.getUniform(glState.prog!, glState.locs.uScale!) as Float32Array),
          off: Array.from(g.getUniform(glState.prog!, glState.locs.uOff!) as Float32Array),
          progOk: g.getParameter(g.CURRENT_PROGRAM) === glState.prog,
        });
      }
    }
    // ── dark 层（清屏后单独一轮）──
    g.clear(g.COLOR_BUFFER_BIT);
    const darkBand: Band = {
      pts: darkPts,
      widthAt: () => 1.8,
      alphaAt: (i) =>
        Math.pow(ist.sh[mapDark[i] ?? 0], 1.3) * darkAlpha * toolFade,
      colorAt: () => darkRgb,
      sigma: 1.6 / 2,
      clip: true,
      arc: true,
    };
    drawBand(g, darkBand, dpr, ox, oy, clipRect);
    shadeCtx2.drawImage(
      glState.canvas!,
      0,
      0,
      glState.canvas!.width,
      glState.canvas!.height,
      ox,
      oy,
      w,
      h,
    );
  },
};
