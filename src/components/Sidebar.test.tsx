// @vitest-environment jsdom
// Sidebar 自定义预设条目测试：内层删除按钮的键盘事件不触发外层应用预设。
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PresetLibraryEntry } from "../lib/model";

vi.mock("../lib/api", () => ({ isInstalled: () => true }));
vi.mock("./OverlayScrollbar", () => ({ default: () => null }));

import Sidebar from "./Sidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const preset: PresetLibraryEntry = {
  id: "custom-1",
  group: "自定义",
  name: "我的预设",
  desc: "",
  bands: [{ fc: 1000, gain_db: 0, q: 1 }],
};

function mount(over: { used?: boolean } = {}) {
  const onApplyPreset = vi.fn();
  const onDeletePreset = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <Sidebar
        side="custom"
        onSideChange={() => {}}
        customPresets={[preset]}
        usedPresets={over.used ? ["custom-1"] : []}
        onApplyPreset={onApplyPreset}
        onDeletePreset={onDeletePreset}
        onToggleChannel={() => {}}
      />,
    );
  });
  return { onApplyPreset, onDeletePreset };
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe("Sidebar 自定义预设条目", () => {
  it("焦点在删除按钮上按 Enter：只触发删除，不触发应用预设", () => {
    const { onApplyPreset, onDeletePreset } = mount();
    const del = container.querySelector<HTMLButtonElement>(".preset-pill-del")!;
    act(() => {
      del.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onApplyPreset).not.toHaveBeenCalled();
    expect(onDeletePreset).not.toHaveBeenCalled();
    // 按钮自身的 click（Enter 激活）走删除
    act(() => {
      del.click();
    });
    expect(onDeletePreset).toHaveBeenCalledWith(preset);
    expect(onApplyPreset).not.toHaveBeenCalled();
  });

  it("外层条目自身按 Enter/Space 触发应用预设", () => {
    const { onApplyPreset } = mount();
    const pill = container.querySelector<HTMLElement>(".preset-pill")!;
    act(() => {
      pill.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onApplyPreset).toHaveBeenCalledWith(preset);
  });
});
