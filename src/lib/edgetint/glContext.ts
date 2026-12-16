// WebGL 上下文的惰性创建与上下文丢失后的资源回收（共享离屏 GL 画布）。
import { ST } from "./state";
import { VS, FS } from "./glShader";

export const glState: {
  canvas: HTMLCanvasElement | null;
  gl: WebGLRenderingContext | null;
  prog: WebGLProgram | null;
  buf: WebGLBuffer | null;
  locs: Record<string, WebGLUniformLocation | null>;
  /** 顶点属性位置：程序链接后缓存一次，条带绘制直接复用。 */
  attrs: Record<string, number>;
  lost: boolean;
} = { canvas: null, gl: null, prog: null, buf: null, locs: {}, attrs: {}, lost: false };

/** 上下文丢失后重建的调度：等驱动恢复事件，或在恢复前拒绝绘制。 */
function disposeGlResources(g: WebGLRenderingContext) {
  if (glState.prog) {
    try {
      g.deleteProgram(glState.prog);
    } catch {
      /* 上下文已丢失：资源由驱动回收 */
    }
  }
  if (glState.buf) {
    try {
      g.deleteBuffer(glState.buf);
    } catch {
      /* 上下文已丢失：资源由驱动回收 */
    }
  }
  glState.prog = null;
  glState.buf = null;
  glState.locs = {};
  glState.attrs = {};
}

export function ensureGl(): WebGLRenderingContext | null {
  if (glState.gl && !glState.lost) return glState.gl;
  if (glState.gl && glState.lost) disposeGlResources(glState.gl);
  if (!glState.canvas) {
    glState.canvas = document.createElement("canvas");
    glState.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      glState.lost = true;
      // 上下文丢失：所有已渲染内容失效，代数 +1 触发全量重画
      ST.bufGen += 1;
    });
    glState.canvas.addEventListener("webglcontextrestored", () => {
      glState.lost = false;
      // 恢复后下一帧重建 program/buffer 并重画
      ST.bufGen += 1;
    });
  }
  const g = glState.canvas.getContext("webgl", {
    alpha: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
    antialias: false,
  });
  if (!g) return null;
  glState.gl = g;
  glState.lost = false;
  const compile = (type: number, src: string) => {
    const sh = g.createShader(type)!;
    g.shaderSource(sh, src);
    g.compileShader(sh);
    if (!g.getShaderParameter(sh, g.COMPILE_STATUS)) {
      console.error("[edgeTint/gl] shader 编译失败:", g.getShaderInfoLog(sh));
    }
    return sh;
  };
  glState.prog = g.createProgram()!;
  g.attachShader(glState.prog, compile(g.VERTEX_SHADER, VS));
  g.attachShader(glState.prog, compile(g.FRAGMENT_SHADER, FS));
  g.linkProgram(glState.prog);
  if (!g.getProgramParameter(glState.prog, g.LINK_STATUS)) {
    console.error("[edgeTint/gl] 程序链接失败:", g.getProgramInfoLog(glState.prog));
  }
  glState.buf = g.createBuffer();
  glState.locs = {
    uScale: g.getUniformLocation(glState.prog, "uScale"),
    uOff: g.getUniformLocation(glState.prog, "uOff"),
    uSigma: g.getUniformLocation(glState.prog, "uSigma"),
    uClipUse: g.getUniformLocation(glState.prog, "uClipUse"),
    uClipRect: g.getUniformLocation(glState.prog, "uClipRect"),
    uClipRadius: g.getUniformLocation(glState.prog, "uClipRadius"),
    uProfile: g.getUniformLocation(glState.prog, "uProfile"),
  };
  glState.attrs = {};
  for (const name of ["aPos", "aEdge", "aSd", "aHalf", "aAlpha", "aRgb"]) {
    glState.attrs[name] = g.getAttribLocation(glState.prog, name);
  }
  g.enable(g.BLEND);
  // 预乘 alpha 的标准 over：多条带在同一画布上依次叠加也语义正确
  g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
  return g;
}
