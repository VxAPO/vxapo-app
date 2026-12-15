// @vitest-environment jsdom
// snap.ts 测试：DPR 在调用时读取，跨显示器缩放比变化后网格随之变化。
import { afterEach, describe, expect, it } from "vitest";
import { snapPx } from "./snap";

const original = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");

function setDpr(v: number) {
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: v });
}

afterEach(() => {
  if (original) Object.defineProperty(window, "devicePixelRatio", original);
});

describe("snapPx", () => {
  it("按当前 devicePixelRatio 取整", () => {
    setDpr(1);
    expect(snapPx(10.4)).toBe(10);
    setDpr(2);
    expect(snapPx(10.4)).toBe(10.5);
  });

  it("DPR 在调用时读取：模块加载后切换缩放比也生效", () => {
    setDpr(1);
    expect(snapPx(10.3)).toBe(10);
    setDpr(2);
    expect(snapPx(10.3)).toBe(10.5);
    setDpr(1.5);
    // 10.3 * 1.5 = 15.45 → 15 → 10
    expect(snapPx(10.3)).toBe(10);
    expect(snapPx(10.4)).toBeCloseTo(10.6666667, 4);
  });
});
