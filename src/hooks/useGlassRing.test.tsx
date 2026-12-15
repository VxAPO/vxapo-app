// @vitest-environment jsdom
// useGlassRing.ts 测试：环带角度变量写入与卸载时 rAF 取消。
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useRef } from "react";
import { applyRingAngles, useGlassRing } from "./useGlassRing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

function Harness() {
  const ref = useRef<HTMLDivElement | null>(null);
  useGlassRing(ref);
  return <div ref={ref} data-testid="ring" />;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("applyRingAngles", () => {
  it("写入四角角度与顶部衰减变量", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
      width: 200,
      height: 100,
      left: 0,
      top: 0,
      right: 200,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    applyRingAngles(el);
    expect(el.style.getPropertyValue("--ang-tl")).toMatch(/deg$/);
    expect(el.style.getPropertyValue("--ang-br-edge")).toMatch(/deg$/);
    expect(el.style.getPropertyValue("--ring-fade")).toMatch(/deg$/);
    el.remove();
  });
});

describe("useGlassRing", () => {
  it("卸载时取消未执行的 rAF，不在卸载后调用绑定逻辑", () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    let rafCb: FrameRequestCallback | null = null;
    const raf = vi.fn((cb: FrameRequestCallback) => {
      rafCb = cb;
      return 7;
    });
    const cancel = vi.fn();
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    // MutationObserver 的回调在微任务里派发：挂载前接管回调，挂载后手动触发一次
    let moCb: MutationCallback | null = null;
    class FakeMutationObserver {
      constructor(cb: MutationCallback) {
        moCb = cb;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("MutationObserver", FakeMutationObserver);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<Harness />));
    act(() => {
      moCb?.([], {} as MutationObserver);
    });
    expect(rafCb).not.toBeNull();
    act(() => root.unmount());
    expect(cancel).toHaveBeenCalledWith(7);
  });
});
