// viewMotion.ts 测试：收窄缓动求值与高度差换时长。
import { describe, expect, it } from "vitest";
import { collapseEase, heightDeltaMs } from "./viewMotion";

describe("collapseEase", () => {
  it("端点固定在 0 与 1，单调递增", () => {
    expect(collapseEase(0)).toBe(0);
    expect(collapseEase(1)).toBe(1);
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const v = collapseEase(i / 100);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it("缓出曲线：中点已过半程", () => {
    expect(collapseEase(0.5)).toBeGreaterThan(0.5);
    expect(collapseEase(0.5)).toBeLessThan(1);
  });
});

describe("heightDeltaMs", () => {
  it("按高度差换算并夹在 [260, 800]", () => {
    expect(heightDeltaMs(0)).toBe(260);
    expect(heightDeltaMs(100)).toBe(260);
    expect(heightDeltaMs(200)).toBe(400);
    expect(heightDeltaMs(1000)).toBe(800);
  });
});
