// @vitest-environment jsdom
// 统一光源网格采样、环点复用缓冲与矩形影响范围检查。
import { describe, expect, it } from "vitest";
import {
  anyRectWithin,
  buildGrid,
  insetRing,
  insetRingInto,
  mapRingToReference,
  mapRingToReferenceInto,
  ringPoints,
  ringPointsInto,
  sourceFalloff,
  type LightSource,
  type RingPoint,
} from "./geometry";
import {
  sampleColorInto,
  sampleInnerInto,
  type ColorOut,
  type InnerOut,
} from "./primitives";

function rect(l: number, t: number, w: number, h: number): DOMRect {
  return new DOMRect(l, t, w, h);
}

function makeSources(): LightSource[] {
  return [
    {
      r: rect(100, 100, 60, 40),
      lum: 180,
      power: 0.7,
      inner: true,
    },
    {
      r: rect(100, 100, 60, 40),
      color: { r: 100, g: 150, b: 200 },
      border: true,
      power: 1,
    },
    {
      r: rect(112, 108, 8, 8),
      color: { r: 200, g: 120, b: 80 },
      lum: 162,
      power: 1.8,
      inner: true,
    },
    {
      r: rect(132, 118, 6, 6),
      color: { r: 20, g: 20, b: 20 },
      lum: 20,
      power: 1.2,
      inner: true,
    },
    {
      r: rect(80, 90, 30, 30),
      color: { r: 60, g: 190, b: 120 },
      border: true,
      power: 2.6,
    },
  ];
}

type ColorRef = {
  has: boolean;
  r: number;
  g: number;
  b: number;
  s: number;
};

function refColor(
  x: number,
  y: number,
  sources: LightSource[],
  radius: number,
  innerOnly: boolean,
  radiusFor?: (r: DOMRect) => number,
): ColorRef {
  let wSum = 0;
  let wMax = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  for (const c of sources) {
    const color = c.color;
    if (!color) continue;
    if (innerOnly && !c.inner) continue;
    if (0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b < 60) continue;
    const p = c.power ?? 1;
    const sr = radius * Math.sqrt(p) * (radiusFor ? radiusFor(c.r) : 1);
    const w = sourceFalloff(x, y, c.r, c.border, sr) * p;
    if (w <= 0) continue;
    wSum += w;
    if (w > wMax) wMax = w;
    r += color.r * w;
    g += color.g * w;
    b += color.b * w;
  }
  if (wSum <= 0) return { has: false, r: 0, g: 0, b: 0, s: 0 };
  return {
    has: true,
    r: r / wSum,
    g: g / wSum,
    b: b / wSum,
    s: Math.min(2.4, wMax),
  };
}

function refLum(
  x: number,
  y: number,
  sources: LightSource[],
  radius: number,
  radiusFor?: (r: DOMRect) => number,
): { has: boolean; lum: number; prox: number } {
  let wSum = 0;
  let lum = 0;
  for (const c of sources) {
    if (c.lum === undefined) continue;
    const p = c.power ?? 1;
    const sr = radius * Math.sqrt(p) * (radiusFor ? radiusFor(c.r) : 1);
    const w = sourceFalloff(x, y, c.r, c.border, sr) * p;
    if (w <= 0) continue;
    wSum += w;
    lum += c.lum * w;
  }
  if (wSum <= 0) return { has: false, lum: 0, prox: 0 };
  return { has: true, lum: lum / wSum, prox: Math.min(1, wSum / 1.2) };
}

describe("统一光源网格采样", () => {
  const sources = makeSources();
  const grid = buildGrid(sources);

  it("sampleColorInto 与独立颜色计算一致（含 innerOnly 与暗色过滤）", () => {
    const out: ColorOut = { has: false, r: 0, g: 0, b: 0, s: 0 };
    for (let iy = 0; iy < 9; iy++) {
      for (let ix = 0; ix < 9; ix++) {
        const x = 70 + ix * 14;
        const y = 80 + iy * 11;
        for (const innerOnly of [false, true]) {
          const radiusFor = (r: DOMRect) => 10 / (10 + Math.max(0, r.left - x));
          const has = sampleColorInto(
            x,
            y,
            grid,
            28,
            innerOnly,
            radiusFor,
            out,
          );
          const ref = refColor(x, y, sources, 28, innerOnly, radiusFor);
          expect(has).toBe(ref.has);
          expect(out.has).toBe(ref.has);
          if (ref.has) {
            expect(out.r).toBeCloseTo(ref.r, 10);
            expect(out.g).toBeCloseTo(ref.g, 10);
            expect(out.b).toBeCloseTo(ref.b, 10);
            expect(out.s).toBeCloseTo(ref.s, 10);
          }
        }
      }
    }
  });

  it("sampleInnerInto 一次遍历同时得到内圈颜色与亮度", () => {
    const out: InnerOut = {
      hasColor: false,
      r: 0,
      g: 0,
      b: 0,
      s: 0,
      hasLum: false,
      lum: 0,
      prox: 0,
    };
    const radiusFor = (r: DOMRect) => 10 / (10 + Math.max(0, 120 - r.right));
    for (let iy = 0; iy < 7; iy++) {
      for (let ix = 0; ix < 7; ix++) {
        const x = 96 + ix * 10;
        const y = 98 + iy * 8;
        sampleInnerInto(x, y, grid, 16, radiusFor, out);
        const refC = refColor(x, y, sources, 16, true, radiusFor);
        const refL = refLum(x, y, sources, 16, radiusFor);
        expect(out.hasColor).toBe(refC.has);
        expect(out.hasLum).toBe(refL.has);
        if (refC.has) {
          expect(out.r).toBeCloseTo(refC.r, 10);
          expect(out.g).toBeCloseTo(refC.g, 10);
          expect(out.b).toBeCloseTo(refC.b, 10);
          expect(out.s).toBeCloseTo(refC.s, 10);
        }
        if (refL.has) {
          expect(out.lum).toBeCloseTo(refL.lum, 10);
          expect(out.prox).toBeCloseTo(refL.prox, 10);
        }
      }
    }
  });

  it("复用槽位在无命中时复位 has 标记", () => {
    const out: InnerOut = {
      hasColor: true,
      r: 1,
      g: 1,
      b: 1,
      s: 1,
      hasLum: true,
      lum: 1,
      prox: 1,
    };
    sampleInnerInto(-1000, -1000, grid, 16, () => 1, out);
    expect(out.hasColor).toBe(false);
    expect(out.hasLum).toBe(false);
  });

  it("亮度采样不因颜色亮度门槛被过滤", () => {
    const dark: LightSource[] = [
      {
        r: rect(10, 10, 8, 8),
        color: { r: 20, g: 20, b: 20 },
        lum: 20,
        power: 1,
        inner: true,
      },
    ];
    const g = buildGrid(dark);
    const c: ColorOut = { has: true, r: 0, g: 0, b: 0, s: 0 };
    const l: InnerOut = {
      hasColor: true,
      r: 0,
      g: 0,
      b: 0,
      s: 0,
      hasLum: false,
      lum: 0,
      prox: 0,
    };
    expect(sampleColorInto(14, 14, g, 32, true, undefined, c)).toBe(false);
    sampleInnerInto(14, 14, g, 32, () => 1, l);
    expect(l.hasColor).toBe(false);
    expect(l.hasLum).toBe(true);
    expect(l.lum).toBeCloseTo(20, 10);
  });
});

describe("环点与映射复用缓冲", () => {
  it("ringPointsInto/insetRingInto 复用数组后几何与新建结果一致", () => {
    const ring: RingPoint[] = [];
    const inset: RingPoint[] = [];
    const cases: Array<[number, number, number, number, number]> = [
      [0, 0, 400, 220, 16],
      [10, 20, 300, 120, 12],
      [0, 0, 900, 400, 20],
      [5, 5, 160, 90, 8],
    ];
    for (const [x0, y0, x1, y1, rc] of cases) {
      const a = ringPointsInto(ring, x0, y0, x1, y1, rc);
      const b = ringPoints(x0, y0, x1, y1, rc);
      expect(a).toBe(ring);
      expect(a).toEqual(b);
      const r = rect(x0, y0, x1 - x0, y1 - y0);
      const ia = insetRingInto(inset, r, rc, 2);
      const ib = insetRing(r, rc, 2);
      expect(ia).toBe(inset);
      expect(ia).toEqual(ib);
    }
  });

  it("mapRingToReferenceInto 结果与新建映射一致且复用数组", () => {
    const target = ringPoints(0, 0, 300, 180, 14);
    const ref = ringPoints(0, 0, 300, 180, 16);
    const out: number[] = [];
    const map = mapRingToReferenceInto(out, target, ref);
    expect(map).toBe(out);
    expect(map).toEqual(mapRingToReference(target, ref));
    // 缩容后再扩容仍按当前 target 长度重写
    const smallTarget = ringPoints(0, 0, 120, 80, 8);
    const smallRef = ringPoints(0, 0, 120, 80, 8);
    const small = mapRingToReferenceInto(out, smallTarget, smallRef);
    expect(small).toBe(out);
    expect(small).toEqual(mapRingToReference(smallTarget, smallRef));
    const again = mapRingToReferenceInto(out, target, ref);
    expect(again).toEqual(mapRingToReference(target, ref));
  });
});

describe("anyRectWithin", () => {
  const r = (l: number, t: number, w: number, h: number) => ({
    left: l,
    top: t,
    right: l + w,
    bottom: t + h,
  });

  it("按 pad 判定相交，边界包含在内", () => {
    const target = [r(0, 0, 100, 100)];
    expect(anyRectWithin([r(152, 0, 10, 10)], target, 52)).toBe(true);
    expect(anyRectWithin([r(153, 0, 10, 10)], target, 52)).toBe(false);
    expect(anyRectWithin([r(-63, 20, 10, 10)], target, 52)).toBe(false);
    expect(anyRectWithin([r(-62, 20, 10, 10)], target, 52)).toBe(true);
    expect(anyRectWithin([], target, 52)).toBe(false);
    expect(anyRectWithin([r(0, 0, 10, 10)], [], 52)).toBe(false);
  });
});
