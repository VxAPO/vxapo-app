// api.ts 错误文案与列表比较测试。
import { describe, expect, it } from "vitest";
import { friendlyError } from "./api";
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
