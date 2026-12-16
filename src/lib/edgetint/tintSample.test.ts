// @vitest-environment jsdom
// sampleCurveAt 测试：x 索引窗口与逐点扫描结果逐位一致（精度不变）。
import { describe, expect, it } from "vitest";
import {
  CURVE_POINT_HALF,
  CURVE_POINT_POWER,
  sampleColor,
  type ColorSource,
} from "./geometry";
import { sampleCurveAt } from "./tintSample";

function makeCurve(): ColorSource[] {
  const pts: ColorSource[] = [];
  let x = 40;
  let seed = 1234567;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < 180; i++) {
    x += 2 + rnd() * 8;
    const y = 80 + Math.sin(i * 0.2) * 30 + (rnd() - 0.5) * 6;
    pts.push({
      r: new DOMRect(
        x - CURVE_POINT_HALF,
        y - CURVE_POINT_HALF,
        CURVE_POINT_HALF * 2,
        CURVE_POINT_HALF * 2,
      ),
      power: CURVE_POINT_POWER,
      inner: true,
      color: { r: 64, g: 180, b: 200 },
    });
  }
  return pts;
}

describe("sampleCurveAt", () => {
  it("不同查询位置与半径下与逐点扫描完全一致", () => {
    const pts = makeCurve();
    let seed = 99;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) >>> 0;
      return seed / 0xffffffff;
    };
    for (const radius of [32, 60, 220]) {
      for (let i = 0; i < 400; i++) {
        const x = -60 + rnd() * 1900;
        const y = 20 + rnd() * 170;
        const fast = sampleCurveAt(x, y, pts, radius);
        const ref = sampleColor(x, y, pts, radius);
        expect(fast).toEqual(ref);
      }
    }
  });

  it("空点集与超出范围返回 null", () => {
    expect(sampleCurveAt(10, 10, [], 32)).toBeNull();
    const pts = makeCurve();
    expect(sampleCurveAt(-5000, -5000, pts, 32)).toBeNull();
  });
});
