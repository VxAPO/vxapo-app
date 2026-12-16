// @vitest-environment jsdom
// 绘制调度层需求：待执行帧保留最强层，没有待执行帧时按本次请求设定。
import { afterEach, describe, expect, it, vi } from "vitest";
import { ST } from "./state";
import { schedule } from "./renderLoop";

describe("schedule 层需求", () => {
  const saved = {
    running: ST.running,
    raf: ST.raf,
    paintMode: ST.paintMode,
  };

  afterEach(() => {
    ST.running = saved.running;
    ST.raf = saved.raf;
    ST.paintMode = saved.paintMode;
    vi.unstubAllGlobals();
  });

  it("已排队的 full 请求不被后续 tool 请求降级", () => {
    ST.running = true;
    ST.raf = 42;
    ST.paintMode = "tool";
    const raf = vi.fn(() => 7);
    vi.stubGlobal("requestAnimationFrame", raf);
    schedule("full");
    expect(ST.paintMode).toBe("full");
    expect(ST.raf).toBe(42);
    schedule("tool");
    expect(ST.paintMode).toBe("full");
    expect(raf).not.toHaveBeenCalled();
  });

  it("无待执行帧时 tool 请求把层需求切到 tool 并排一帧", () => {
    ST.running = true;
    ST.raf = 0;
    ST.paintMode = "full";
    const raf = vi.fn(() => 7);
    vi.stubGlobal("requestAnimationFrame", raf);
    schedule("tool");
    expect(ST.paintMode).toBe("tool");
    expect(ST.raf).toBe(7);
    expect(raf).toHaveBeenCalledTimes(1);
  });
});
