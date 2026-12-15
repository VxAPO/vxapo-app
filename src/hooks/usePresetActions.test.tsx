// @vitest-environment jsdom
// usePresetActions 测试：保存预设的 id 唯一性、配额失败提示、删除预设清理组配色映射。
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePresetActions } from "./usePresetActions";
import type { Block, PresetLibraryEntry } from "../lib/model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  localStorage.clear();
  vi.restoreAllMocks();
});

const blocks: Block[] = [
  { id: "b1", enabled: true, bands: [{ fc: 1000, gain_db: 3, q: 1 }] },
];

type Api = ReturnType<typeof usePresetActions>;

function mount(over: Partial<Parameters<typeof usePresetActions>[0]> = {}) {
  let api!: Api;
  const notify = vi.fn();
  const applyPreset = vi.fn(() => "组");
  const clearSelection = vi.fn();
  function Harness() {
    api = usePresetActions({
      blocks,
      selectedIds: ["b1"],
      applyPreset,
      notify,
      clearSelection,
      ...over,
    });
    return null;
  }
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Harness />));
  return { get api() { return api; }, notify, applyPreset, clearSelection };
}

describe("usePresetActions", () => {
  it("连续两次保存的自定义预设 id 不同", () => {
    const h = mount();
    act(() => h.api.openSavePreset());
    act(() => h.api.handleSavePreset("A", "", "#fff", ["", ""]));
    act(() => h.api.openSavePreset());
    act(() => h.api.handleSavePreset("B", "", "#fff", ["", ""]));
    const ids = h.api.customPresets.map((p) => p.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(ids[0]).toMatch(/^custom-/);
  });

  it("localStorage 写满时保存不崩并提示用户", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    const h = mount();
    act(() => h.api.openSavePreset());
    expect(() => {
      act(() => h.api.handleSavePreset("A", "", "#fff", ["", ""]));
    }).not.toThrow();
    expect(h.api.customPresets).toHaveLength(1);
    expect(h.notify).toHaveBeenCalledWith(expect.stringContaining("本地存储"));
  });

  it("删除预设同时清掉它的组配色映射", () => {
    const h = mount();
    const preset: PresetLibraryEntry = {
      id: "custom-x",
      group: "自定义",
      name: "X",
      desc: "",
      color: "#123456",
      bands: [{ fc: 1000, gain_db: 0, q: 1 }],
    };
    act(() => h.api.handleApplyPreset(preset));
    expect(Object.values(h.api.presetMeta).some((m) => m.presetId === "custom-x")).toBe(true);
    act(() => h.api.setDeletePresetTarget(preset));
    act(() => h.api.confirmDeletePreset());
    expect(Object.values(h.api.presetMeta).some((m) => m.presetId === "custom-x")).toBe(false);
  });
});
