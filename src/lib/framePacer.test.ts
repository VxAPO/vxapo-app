// framePacer 测试：合帧、原生 rAF 逐帧循环、可选帧率限制、取消。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFramePacer } from "./framePacer";

let rafId = 1;
let queue = new Map<number, FrameRequestCallback>();

function flushAt(now: number): number {
  const entries = [...queue.values()];
  queue = new Map();
  for (const cb of entries) cb(now);
  return entries.length;
}

beforeEach(() => {
  rafId = 1;
  queue = new Map();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = rafId++;
    queue.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    queue.delete(id);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createFramePacer", () => {
  it("同一帧内的多次 schedule 只执行一次并取最后一次状态", () => {
    const seen: number[] = [];
    let value = 0;
    const pacer = createFramePacer(() => seen.push(value));
    pacer.schedule();
    value = 1;
    pacer.schedule();
    value = 2;
    pacer.schedule();
    expect(queue.size).toBe(1);
    flushAt(100);
    expect(seen).toEqual([2]);
    expect(pacer.pending).toBe(false);
  });

  it("默认跟随原生 rAF：每次 schedule 在下一帧执行，不额外限频", () => {
    let runs = 0;
    const pacer = createFramePacer(() => {
      runs += 1;
    });
    pacer.schedule();
    flushAt(100);
    expect(runs).toBe(1);
    expect(queue.size).toBe(0);
    pacer.schedule();
    flushAt(102.5);
    expect(runs).toBe(2);
    pacer.schedule();
    flushAt(105);
    expect(runs).toBe(3);
  });

  it("400Hz 原生节拍下逐帧循环每秒运行 400 次", () => {
    let runs = 0;
    const pacer = createFramePacer(() => {
      runs += 1;
      pacer.schedule();
    });
    pacer.schedule();
    for (let i = 0; i < 400; i++) flushAt(i * 2.5);
    expect(runs).toBe(400);
  });

  it("可选 maxFps 参数保持长期平均限频（120fps 预算）", () => {
    let runs = 0;
    const pacer = createFramePacer(() => {
      runs += 1;
      pacer.schedule();
    }, 120);
    pacer.schedule();
    for (let i = 0; i < 400; i++) flushAt(i * 2.5);
    expect(runs).toBeGreaterThanOrEqual(116);
    expect(runs).toBeLessThanOrEqual(124);
  });

  it("cancel 清除待执行回调，之后的帧不再执行", () => {
    let runs = 0;
    const pacer = createFramePacer(() => {
      runs += 1;
    });
    pacer.schedule();
    pacer.cancel();
    expect(pacer.pending).toBe(false);
    expect(queue.size).toBe(0);
    flushAt(100);
    expect(runs).toBe(0);
  });

  it("回调内再次 schedule 延续到下一帧", () => {
    let runs = 0;
    let times: number[] = [];
    const pacer = createFramePacer(() => {
      runs += 1;
      times.push(performance.now());
      if (runs < 3) pacer.schedule();
    });
    pacer.schedule();
    flushAt(0);
    expect(runs).toBe(1);
    expect(queue.size).toBe(1);
    flushAt(4);
    expect(runs).toBe(2);
    flushAt(8);
    expect(runs).toBe(3);
    expect(queue.size).toBe(0);
  });
});
