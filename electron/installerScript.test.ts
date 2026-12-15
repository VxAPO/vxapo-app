// 安装器脚本静态断言（build/installer.nsh）：regsvr32 的 WOW64 重定向与退出码检查。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const installer = readFileSync(path.join(here, "..", "build", "installer.nsh"), "utf8");

describe("安装器 regsvr32", () => {
  it("关闭 WOW64 文件系统重定向后再调 regsvr32，调用结束后恢复", () => {
    const start = installer.indexOf("!macro VXAPO_REGSVR");
    const end = installer.indexOf("!macroend", start);
    const body = installer.slice(start, end);
    expect(body).toContain("${DisableX64FSRedirection}");
    expect(body).toContain("${EnableX64FSRedirection}");
    expect(body.indexOf("${DisableX64FSRedirection}")).toBeLessThan(
      body.indexOf("regsvr32 /s"),
    );
    expect(body.indexOf("regsvr32 /s")).toBeLessThan(
      body.indexOf("${EnableX64FSRedirection}"),
    );
  });

  it("用 ExecToStack 取回退出码，非 0 写日志", () => {
    const start = installer.indexOf("!macro VXAPO_REGSVR");
    const body = installer.slice(start, installer.indexOf("!macroend", start));
    expect(body).toContain("nsExec::ExecToStack");
    expect(body).toContain("Pop $R9");
    expect(body).toContain("StrCmp $R9 \"0\"");
    expect(body).toContain("DetailPrint");
  });

  it("安装与卸载都经 VXAPO_REGSVR 调用（注册与反注册各一次）", () => {
    expect(installer).toContain("!insertmacro VXAPO_REGSVR install register");
    expect(installer).toContain("!insertmacro VXAPO_REGSVR uninstall u");
    // regsvr32 调用只在宏内出现两处（注册与反注册各一处）
    const calls = installer.match(/nsExec::ExecToStack 'regsvr32[^']*'/g) ?? [];
    expect(calls).toHaveLength(2);
  });
});
