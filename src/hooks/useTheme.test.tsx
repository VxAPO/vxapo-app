// @vitest-environment jsdom
// useTheme 测试：主题下发携带实际深浅、卸载清理过渡定时器与过渡类。
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const setWindowTheme = vi.fn(async (_mode: string, _dark: boolean) => {});
vi.mock("../lib/api", () => ({
  setWindowTheme: (mode: string, dark: boolean) => setWindowTheme(mode, dark),
}));

import { useTheme } from "./useTheme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function mockMatchMedia(matches: boolean) {
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  localStorage.clear();
  setWindowTheme.mockClear();
  document.documentElement.classList.remove("theme-transition");
  delete document.documentElement.dataset.theme;
});

function mount() {
  let api!: ReturnType<typeof useTheme>;
  function Harness() {
    api = useTheme();
    return null;
  }
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Harness />));
  return { get api() { return api; } };
}

describe("useTheme", () => {
  it("跟随系统且系统为深色时，下发 dark=true", () => {
    localStorage.setItem("vxapo.theme", "system");
    mockMatchMedia(true);
    mount();
    expect(setWindowTheme).toHaveBeenCalledWith("system", true);
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("显式浅色模式下发 light 且 dark=false", () => {
    localStorage.setItem("vxapo.theme", "light");
    mockMatchMedia(true);
    mount();
    expect(setWindowTheme).toHaveBeenCalledWith("light", false);
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("切换主题时先挂过渡类，到时移除；卸载清理过渡类", () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem("vxapo.theme", "light");
      mockMatchMedia(false);
      const h = mount();
      act(() => h.api.setTheme("dark"));
      expect(document.documentElement.classList.contains("theme-transition")).toBe(true);
      expect(setWindowTheme).toHaveBeenLastCalledWith("dark", true);
      act(() => vi.advanceTimersByTime(500));
      expect(document.documentElement.classList.contains("theme-transition")).toBe(false);
      // 过渡进行中卸载：清理定时器与过渡类
      act(() => h.api.setTheme("light"));
      act(() => h.api.setTheme("dark"));
      act(() => root.unmount());
      root = undefined as unknown as Root;
      expect(document.documentElement.classList.contains("theme-transition")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
