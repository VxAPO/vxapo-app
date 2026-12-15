// @vitest-environment jsdom
// storage.ts 测试：saveStored 在配额满/禁用时返回 false 而不抛错。
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadCustomPresets, saveStored } from "./storage";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("saveStored", () => {
  it("正常写入返回 true 且可读回", () => {
    expect(saveStored("k", { a: 1 })).toBe(true);
    expect(localStorage.getItem("k")).toBe('{"a":1}');
  });

  it("setItem 抛 QuotaExceededError 时返回 false，不向调用方抛错", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    expect(() => saveStored("k", { a: 1 })).not.toThrow();
    expect(saveStored("k", { a: 1 })).toBe(false);
    spy.mockRestore();
  });
});

describe("loadCustomPresets", () => {
  it("脏数据回退为空数组", () => {
    localStorage.setItem("vxapo.customPresets", "{not json");
    expect(loadCustomPresets()).toEqual([]);
  });
});
