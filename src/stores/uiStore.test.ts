// @vitest-environment jsdom
// uiStore 测试：错误条、Toast 自动消失、对话框开关与安装忙碌标记。
import { afterEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "./uiStore";

afterEach(() => {
  vi.useRealTimers();
  useUiStore.setState({
    loadErr: "",
    notice: "",
    settingsOpen: false,
    installOpen: false,
    importOpen: false,
    importDeviceGuid: null,
    installBusy: false,
  });
});

describe("uiStore", () => {
  it("setLoadErr 写入并清空错误条", () => {
    useUiStore.getState().setLoadErr("boom");
    expect(useUiStore.getState().loadErr).toBe("boom");
    useUiStore.getState().setLoadErr("");
    expect(useUiStore.getState().loadErr).toBe("");
  });

  it("notify 显示 Toast 并在 2.5s 后自动清空，新提示重置计时", () => {
    vi.useFakeTimers();
    useUiStore.getState().notify("已保存");
    expect(useUiStore.getState().notice).toBe("已保存");
    vi.advanceTimersByTime(2000);
    useUiStore.getState().notify("已删除");
    expect(useUiStore.getState().notice).toBe("已删除");
    vi.advanceTimersByTime(2000);
    expect(useUiStore.getState().notice).toBe("已删除");
    vi.advanceTimersByTime(600);
    expect(useUiStore.getState().notice).toBe("");
  });

  it("对话框开关与导入目标可独立设置", () => {
    const s = useUiStore.getState();
    s.setSettingsOpen(true);
    s.setInstallOpen(true);
    s.setImportOpen(true);
    s.setImportDeviceGuid("{G}");
    s.setInstallBusy(true);
    const cur = useUiStore.getState();
    expect(cur.settingsOpen).toBe(true);
    expect(cur.installOpen).toBe(true);
    expect(cur.importOpen).toBe(true);
    expect(cur.importDeviceGuid).toBe("{G}");
    expect(cur.installBusy).toBe(true);
  });
});
