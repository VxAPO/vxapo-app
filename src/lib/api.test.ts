// api.ts 错误文案与列表比较测试。
import { describe, expect, it } from "vitest";
import { deviceListsEqual, friendlyError } from "./api";
import type { Device } from "./model";
import { setLang } from "./i18n/core";

describe("friendlyError", () => {
  it("剥掉 Electron invoke 前缀后识别 E_* 码（含运行时的 Error: 层）", () => {
    setLang("zh");
    const msg = friendlyError(
      new Error("Error invoking remote method 'write_config': Error: E_TIMEOUT: x"),
    );
    expect(msg).toContain("操作超时");
    expect(msg).toContain("x");
    expect(msg).not.toContain("invoking remote method");
  });

  it("多层 invoke 前缀与纯 Error: 层都剥掉", () => {
    setLang("zh");
    expect(
      friendlyError(
        "Error invoking remote method 'a': Error invoking remote method 'b': Error: E_ELEVATION: 失败",
      ),
    ).toContain("无法发起提权");
    expect(friendlyError("Error: E_CLI_SPAWN: ENOENT")).toContain("无法启动 vxapo-cli");
  });

  it("EPERM / Access is denied / 拒绝访问 / os error 5 都映射权限不足文案", () => {
    setLang("zh");
    for (const raw of [
      "os error 5",
      "EPERM: operation not permitted, open 'C:\\x'",
      "Error: EPERM: operation not permitted",
      "Access is denied.",
      "拒绝访问。",
    ]) {
      expect(friendlyError(raw)).toContain("权限不足");
    }
  });

  it("未知文本原样透传", () => {
    expect(friendlyError("CLI 自己写的错误")).toBe("CLI 自己写的错误");
  });
});

function dev(over: Record<string, unknown> = {}): Device {
  return {
    index: 0,
    name: "Dev",
    guid: "{11111111-1111-1111-1111-111111111111}",
    device_id: "",
    connection: "",
    installed_version: "1",
    install_mode: "",
    slots: { LFX: null, GFX: null, SFX: null, MFX: null, EFX: null },
    sample_rate: null,
    channels: null,
    bit_depth: null,
    kind: "playback",
    volume: null,
    ...over,
  } as Device;
}

describe("deviceListsEqual", () => {
  it("键顺序不同但值相同的设备列表视为相等", () => {
    const a = [dev()];
    const b = [
      {
        volume: null,
        kind: "playback",
        bit_depth: null,
        channels: null,
        sample_rate: null,
        slots: { EFX: null, MFX: null, SFX: null, GFX: null, LFX: null },
        install_mode: "",
        installed_version: "1",
        connection: "",
        device_id: "",
        guid: "{11111111-1111-1111-1111-111111111111}",
        name: "Dev",
        index: 0,
      },
    ] as Device[];
    expect(deviceListsEqual(a, b)).toBe(true);
  });

  it("值不同或长度不同时不相等", () => {
    expect(deviceListsEqual([dev()], [dev({ name: "Other" })])).toBe(false);
    expect(deviceListsEqual([dev()], [])).toBe(false);
  });
});
