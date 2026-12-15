import { describe, expect, it } from "vitest";
import {
  buildElevationPs1,
  buildElevationVbs,
  decodeText,
  psArg,
  psQuote,
} from "./elevation.mjs";

describe("提权通道脚本", () => {
  it("单引号字符串里的引号写成两遍", () => {
    expect(psQuote("it's")).toBe("'it''s'");
  });

  it("含空白的参数整体加引号", () => {
    expect(psArg("-d")).toBe("-d");
    expect(psArg("C:\\path with space\\config.toml")).toBe(
      '"C:\\path with space\\config.toml"',
    );
    expect(psArg('say "hi"')).toBe('"say ""hi"""');
  });

  it("ps1 用 Start-Process 直连并把两条流重定向到文件", () => {
    const ps1 = buildElevationPs1({
      cli: "C:\\bin\\vxapo-cli.exe",
      args: ["uninstall", "-d", "{ABC-123}"],
      outPath: "C:\\tmp\\p.progress",
      errPath: "C:\\tmp\\p.err.txt",
      donePath: "C:\\tmp\\p.done",
    });
    expect(ps1).toContain("Start-Process -FilePath 'C:\\bin\\vxapo-cli.exe'");
    expect(ps1).toContain("-RedirectStandardOutput 'C:\\tmp\\p.progress'");
    expect(ps1).toContain("-RedirectStandardError 'C:\\tmp\\p.err.txt'");
    expect(ps1).not.toContain("& $LASTEXITCODE");
    expect(ps1).toContain("exit $code");
  });

  it("启动器把 ps1 路径当整体参数传给 ShellExecute", () => {
    const vbs = buildElevationVbs({
      ps1Path: "C:\\Users\\a b\\Temp\\x.ps1",
      outerPath: "C:\\Users\\a b\\Temp\\x.txt",
    });
    expect(vbs).toContain('-File ""C:\\Users\\a b\\Temp\\x.ps1""');
    expect(vbs).toContain('"runas"');
  });

  it("无参数命令不带 -ArgumentList", () => {
    const ps1 = buildElevationPs1({
      cli: "cli.exe",
      args: [],
      outPath: "o",
      errPath: "e",
      donePath: "d",
    });
    expect(ps1).not.toContain("-ArgumentList");
  });

  it("给出 pidPath 时先写出已提权 PowerShell 的进程号，超时可按它终止进程树", () => {
    const ps1 = buildElevationPs1({
      cli: "cli.exe",
      args: ["install", "-d", "{G}"],
      outPath: "NUL",
      errPath: "e",
      donePath: "d",
      pidPath: "C:\\tmp\\p.pid",
    });
    expect(ps1).toContain("[System.IO.File]::WriteAllText('C:\\tmp\\p.pid', \"$PID\")");
    // 写 PID 在拉起子进程之前，Start-Process 失败时也能按 PID 收尾
    expect(ps1.indexOf("p.pid")).toBeLessThan(ps1.indexOf("Start-Process"));
  });

  it("不给 pidPath 时不写 PID 文件", () => {
    const ps1 = buildElevationPs1({
      cli: "cli.exe",
      args: [],
      outPath: "o",
      errPath: "e",
      donePath: "d",
    });
    expect(ps1).not.toContain("$PID");
  });

  it("按 BOM 解码 UTF-16LE 与带 BOM 的 UTF-8", () => {
    const u16 = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from("失败", "utf16le"),
    ]);
    expect(decodeText(u16)).toBe("失败");
    const u8 = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from("失败", "utf8"),
    ]);
    expect(decodeText(u8)).toBe("失败");
    expect(decodeText(Buffer.from("失败", "utf8"))).toBe("失败");
  });
});
