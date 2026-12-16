// framePacer 测试：合帧、120fps 节流、续帧、取消与自续。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFramePacer, FOLLOW_MIN_MS } from "./framePacer";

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
  it("同一允许帧内的多次 schedule 只执行一次并取最后一次状态", () => {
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

  it("间隔不足 120fps 的请求续到下一帧，达到最小间隔后执行", () => {
    let runs = 0;
    const pacer = createFramePacer(() => {
      runs += 1;
    });
    pacer.schedule();
    flushAt(100);
    expect(runs).toBe(1);
    expect(queue.size).toBe(0);

    pacer.schedule();
    flushAt(100 + FOLLOW_MIN_MS / 2);
    expect(runs).toBe(1);
    // 未到允许时间：回调保留待执行状态并续排一帧
    expect(pacer.pending).toBe(true);
    expect(queue.size).toBe(1);

    flushAt(100 + FOLLOW_MIN_MS);
    expect(runs).toBe(2);
    expect(pacer.pending).toBe(false);
  });

  it("400Hz 帧节拍下长期放行频率贴近 120fps", () => {
    let runs = 0;
    const pacer = createFramePacer(() => {
      runs += 1;
      pacer.schedule();
    });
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

  it("回调内再次 schedule 形成不超过 120fps 的循环", () => {
    const times: number[] = [];
    const pacer = createFramePacer(() => {
      times.push(performance.now());
      if (times.length < 3) pacer.schedule();
    });
    pacer.schedule();
    flushAt(0);
    expect(times.length).toBe(1);
    flushAt(4);
    flushAt(8);
    flushAt(9);
    expect(times.length).toBe(2);
    flushAt(17);
    expect(times.length).toBe(3);
  });
});
