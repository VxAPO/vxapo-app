// @vitest-environment jsdom
//
// 拖放兜底：导入区自己处理 drop，其余区域的 dragover/drop 必须被拦下，
// 否则 Chromium 会把窗口导航到被拖入的 file://。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installDragDropGuard } from "./dragDropGuard";

let dispose: (() => void) | null = null;

beforeEach(() => {
  dispose = installDragDropGuard();
});

afterEach(() => {
  dispose?.();
  dispose = null;
  document.body.innerHTML = "";
});

function fireDrag(type: string, target: EventTarget): boolean {
  const e = new Event(type, { bubbles: true, cancelable: true });
  target.dispatchEvent(e);
  return e.defaultPrevented;
}

describe("installDragDropGuard", () => {
  it("拦截拖到普通区域的 dragover 与 drop", () => {
    const plain = document.createElement("div");
    document.body.appendChild(plain);
    expect(fireDrag("dragover", plain)).toBe(true);
    expect(fireDrag("drop", plain)).toBe(true);
  });

  it("放行导入区的 drop，交给对话框自己读文件", () => {
    const zone = document.createElement("div");
    zone.setAttribute("data-drop-target", "");
    const inner = document.createElement("span");
    zone.appendChild(inner);
    document.body.appendChild(zone);
    expect(fireDrag("dragover", inner)).toBe(false);
    expect(fireDrag("drop", inner)).toBe(false);
  });
});
