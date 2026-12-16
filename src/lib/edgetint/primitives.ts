// 边缘染色的零状态原语：网格查询、颜色/亮度采样、圆角路径、可见矩形与脏区计算。
// 本文件不持有任何模块状态，主模块反向 import。

import { MAX_POWER, rgbLuminance, sourceFalloff } from "./geometry";
import type { ColorSource, Grid, LightSource, Rgb } from "./geometry";

export type LightSet = {
  /** 卡片与强调块光源：同一条目可同时携带颜色与亮度 */
  sources: LightSource[];
  /** 统一光源网格：颜色与亮度共用一份空间索引 */
  grid: Grid<LightSource>;
  /** 曲线 SVG 路径的离散点光源，用于影响更高层工具栏 */
  curve: ColorSource[];
};

/** 颜色采样输出槽位：复用对象写入，避免逐采样点分配结果对象。 */
export type ColorOut = {
  has: boolean;
  r: number;
  g: number;
  b: number;
  s: number;
};

/** 内圈采样输出槽位：一次网格遍历同时写入颜色与亮度。 */
export type InnerOut = {
  hasColor: boolean;
  r: number;
  g: number;
  b: number;
  s: number;
  hasLum: boolean;
  lum: number;
  prox: number;
};

export function queryGrid<T>(
  grid: Grid<T>,
  x: number,
  y: number,
  radius: number,
  visit: (entry: T) => void,
): void {
  const cell = grid.cell;
  const minX = Math.floor((x - radius) / cell);
  const maxX = Math.floor((x + radius) / cell);
  const minY = Math.floor((y - radius) / cell);
  const maxY = Math.floor((y + radius) / cell);
  grid.gen++;
  const gen = grid.gen;
  const marks = grid.marks;
  const buckets = grid.buckets;
  const list = grid.list;
  for (let gy = minY; gy <= maxY; gy++) {
    for (let gx = minX; gx <= maxX; gx++) {
      const arr = buckets.get(gy * 100000 + gx);
      if (!arr) continue;
      for (const idx of arr) {
        if (marks[idx] === gen) continue;
        marks[idx] = gen;
        visit(list[idx]);
      }
    }
  }
}

export type CardNode = { el: HTMLElement; accents: HTMLElement[] };

/**
 * 网格采样：内联遍历统一光源网格，按颜色规则累加并写入 out。
 * 只访问带 color 且满足 innerOnly/亮度门槛的条目。
 */
export function sampleColorInto(
  x: number,
  y: number,
  grid: Grid<LightSource>,
  radius: number,
  innerOnly: boolean,
  radiusFor: ((r: DOMRect) => number) | undefined,
  out: ColorOut,
): boolean {
  let wSum = 0;
  let wMax = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  const cell = grid.cell;
  const qr = radius * Math.sqrt(MAX_POWER);
  const minX = Math.floor((x - qr) / cell);
  const maxX = Math.floor((x + qr) / cell);
  const minY = Math.floor((y - qr) / cell);
  const maxY = Math.floor((y + qr) / cell);
  grid.gen++;
  const gen = grid.gen;
  const marks = grid.marks;
  const buckets = grid.buckets;
  const list = grid.list;
  for (let gy = minY; gy <= maxY; gy++) {
    for (let gx = minX; gx <= maxX; gx++) {
      const arr = buckets.get(gy * 100000 + gx);
      if (!arr) continue;
      for (let k = 0; k < arr.length; k++) {
        const idx = arr[k];
        if (marks[idx] === gen) continue;
        marks[idx] = gen;
        const c = list[idx];
        const color = c.color;
        if (!color) continue;
        if (innerOnly && !c.inner) continue;
        // 黑色/暗色内容不是光源：不参与玻璃染色与高光。
        if (rgbLuminance(color) < 60) continue;
        const p = c.power ?? 1;
        const sr =
          radius * Math.sqrt(p) * (radiusFor ? radiusFor(c.r) : 1);
        const w = sourceFalloff(x, y, c.r, c.border, sr) * p;
        if (w <= 0) continue;
        wSum += w;
        if (w > wMax) wMax = w;
        r += color.r * w;
        g += color.g * w;
        b += color.b * w;
      }
    }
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

/**
 * 内圈采样：一次网格遍历同时累加内部颜色光源与亮度光源，
 * 写入 out；背景、开关/圆点在两个字段里共用同一次几何权重计算。
 */
export function sampleInnerInto(
  x: number,
  y: number,
  grid: Grid<LightSource>,
  radius: number,
  radiusFor: (r: DOMRect) => number,
  out: InnerOut,
): void {
  let wSumC = 0;
  let wMaxC = 0;
  let cr = 0;
  let cg = 0;
  let cb = 0;
  let wSumL = 0;
  let lumSum = 0;
  const cell = grid.cell;
  const qr = radius * Math.sqrt(MAX_POWER);
  const minX = Math.floor((x - qr) / cell);
  const maxX = Math.floor((x + qr) / cell);
  const minY = Math.floor((y - qr) / cell);
  const maxY = Math.floor((y + qr) / cell);
  grid.gen++;
  const gen = grid.gen;
  const marks = grid.marks;
  const buckets = grid.buckets;
  const list = grid.list;
  for (let gy = minY; gy <= maxY; gy++) {
    for (let gx = minX; gx <= maxX; gx++) {
      const arr = buckets.get(gy * 100000 + gx);
      if (!arr) continue;
      for (let k = 0; k < arr.length; k++) {
        const idx = arr[k];
        if (marks[idx] === gen) continue;
        marks[idx] = gen;
        const c = list[idx];
        const color: Rgb | undefined = c.color;
        const hasColor =
          color !== undefined &&
          c.inner === true &&
          rgbLuminance(color) >= 60;
        const hasLum = c.lum !== undefined;
        if (!hasColor && !hasLum) continue;
        const p = c.power ?? 1;
        const sr =
          radius * Math.sqrt(p) * (radiusFor ? radiusFor(c.r) : 1);
        const w = sourceFalloff(x, y, c.r, c.border, sr) * p;
        if (w <= 0) continue;
        if (hasLum) {
          wSumL += w;
          lumSum += c.lum! * w;
        }
        if (hasColor) {
          wSumC += w;
          if (w > wMaxC) wMaxC = w;
          cr += color!.r * w;
          cg += color!.g * w;
          cb += color!.b * w;
        }
      }
    }
  }
  if (wSumC > 0) {
    out.hasColor = true;
    out.r = cr / wSumC;
    out.g = cg / wSumC;
    out.b = cb / wSumC;
    out.s = Math.min(2.4, wMaxC);
  } else {
    out.hasColor = false;
  }
  if (wSumL > 0) {
    out.hasLum = true;
    out.lum = lumSum / wSumL;
    out.prox = Math.min(1, wSumL / 1.2);
  } else {
    out.hasLum = false;
  }
}

export function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export type InnerState = {
  gl: number[];
  sh: number[];
  ir: number[];
  ig: number[];
  ib: number[];
};

export function isToolbar(el: HTMLElement): boolean {
  return el.classList.contains("fx-toolbar");
}

/** 经过所有 overflow 祖先裁切后的可见矩形。 */
export function visibleRectOf(el: HTMLElement, pad = 0): {
  left: number;
  top: number;
  w: number;
  h: number;
} {
  const rect = el.getBoundingClientRect();
  let left = rect.left - pad;
  let top = rect.top - pad;
  let right = rect.right + pad;
  let bottom = rect.bottom + pad;
  let parent = el.parentElement;
  while (parent) {
    const cs = getComputedStyle(parent);
    const clipX = cs.overflowX !== "visible";
    const clipY = cs.overflowY !== "visible";
    if (clipX || clipY) {
      const pr = parent.getBoundingClientRect();
      const pl = pr.left + parent.clientLeft;
      const pt = pr.top + parent.clientTop;
      const prr = pl + parent.clientWidth;
      const pb = pt + parent.clientHeight;
      if (clipX) {
        left = Math.max(left, pl);
        right = Math.min(right, prr);
      }
      if (clipY) {
        top = Math.max(top, pt);
        bottom = Math.min(bottom, pb);
      }
    }
    parent = parent.parentElement;
  }
  return {
    left,
    top,
    w: Math.max(0, right - left),
    h: Math.max(0, bottom - top),
  };
}

/** 工具栏绘制裁切：只按 content 可见范围裁。 */
export function clipToolbar(ctx: CanvasRenderingContext2D, vis: { left: number; top: number; w: number; h: number }): void {
  ctx.beginPath();
  ctx.rect(vis.left, vis.top, vis.w, vis.h);
  ctx.clip();
}

export function dirtyForEls(
  els: HTMLElement[],
): { x: number; y: number; w: number; h: number } | null {
  if (!els.length) return null;
  const PAD = 32;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.left - PAD < minX) minX = r.left - PAD;
    if (r.top - PAD < minY) minY = r.top - PAD;
    if (r.right + PAD > maxX) maxX = r.right + PAD;
    if (r.bottom + PAD > maxY) maxY = r.bottom + PAD;
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function clearDirtyUnion(
  k: CanvasRenderingContext2D,
  a: { x: number; y: number; w: number; h: number } | null,
  b: { x: number; y: number; w: number; h: number } | null,
): void {
  if (!a && !b) return;
  if (!a) {
    k.clearRect(b!.x, b!.y, b!.w, b!.h);
    return;
  }
  if (!b) {
    k.clearRect(a.x, a.y, a.w, a.h);
    return;
  }
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const x2 = Math.max(a.x + a.w, b.x + b.w);
  const y2 = Math.max(a.y + a.h, b.y + b.h);
  k.clearRect(x, y, x2 - x, y2 - y);
}
