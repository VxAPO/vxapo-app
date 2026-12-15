// selectionStore 测试：选中集与工具栏联动回调的写入。
import { describe, expect, it } from "vitest";
import { useSelectionStore } from "./selectionStore";

describe("selectionStore", () => {
  it("选中集与工具栏回调按写入值保存", () => {
    const cancel = () => {};
    const bump = () => {};
    const accent = () => "#123456";
    const s = useSelectionStore.getState();
    s.setSelectedIds(["a", "b"]);
    s.setCancelToolbarAnim(cancel);
    s.setBumpSelGeomTick(bump);
    s.setAccentOf(accent);
    const cur = useSelectionStore.getState();
    expect(cur.selectedIds).toEqual(["a", "b"]);
    expect(cur.cancelToolbarAnim).toBe(cancel);
    expect(cur.bumpSelGeomTick).toBe(bump);
    expect(cur.accentOf).toBe(accent);
  });
});
