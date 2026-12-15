import { describe, expect, it } from "vitest";
import {
  DARK_BG,
  LIGHT_BG,
  initialDark,
  nativeThemeSource,
  persistTheme,
  resolveDark,
  readStoredTheme,
  systemUsesDarkMode,
  themeBackground,
} from "./windowTheme.mjs";

/** 只读固定内容的文件系统替身。 */
function makeFs(content: string | null) {
  const writes: string[] = [];
  return {
    writes,
    readFileSync() {
      if (content === null) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return content;
    },
    writeFileSync(p: string, data: string) {
      writes.push(`${p}:${data}`);
    },
    mkdirSync() {},
  };
}

describe("窗口初始底色", () => {
  it("已保存深色时按深色创建窗口", () => {
    const fs = makeFs("dark\n");
    expect(readStoredTheme(fs as never, "theme.txt")).toBe("dark");
    expect(initialDark({ fs: fs as never, themePath: "theme.txt", systemDark: false })).toBe(true);
  });

  it("已保存浅色时按浅色创建窗口", () => {
    const fs = makeFs("light");
    expect(initialDark({ fs: fs as never, themePath: "theme.txt", systemDark: true })).toBe(false);
  });

  it("跟随系统时按系统设置取底色", () => {
    const fs = makeFs("system");
    expect(initialDark({ fs: fs as never, themePath: "theme.txt", systemDark: true })).toBe(true);
    expect(initialDark({ fs: fs as never, themePath: "theme.txt", systemDark: false })).toBe(false);
  });

  it("无记录时按系统设置取底色", () => {
    const fs = makeFs(null);
    expect(initialDark({ fs: fs as never, themePath: "theme.txt", systemDark: true })).toBe(true);
    expect(initialDark({ fs: fs as never, themePath: "theme.txt", systemDark: false })).toBe(false);
  });

  it("内容无法识别时按无记录处理", () => {
    const fs = makeFs("purple");
    expect(readStoredTheme(fs as never, "theme.txt")).toBe(null);
  });

  it("窗口非客户区按界面模式绘制", () => {
    expect(nativeThemeSource("dark")).toBe("dark");
    expect(nativeThemeSource("light")).toBe("light");
    expect(nativeThemeSource("system")).toBe("system");
  });

  it("界面选定的模式直接决定深浅", () => {
    expect(resolveDark("dark", false)).toBe(true);
    expect(resolveDark("light", true)).toBe(false);
    expect(resolveDark("system", true)).toBe(true);
    expect(resolveDark("system", false)).toBe(false);
  });

  it("深色与浅色各自的窗口底色", () => {
    expect(themeBackground(true)).toBe(DARK_BG);
    expect(themeBackground(false)).toBe(LIGHT_BG);
  });

  it("三种模式原样落盘", () => {
    const fs = makeFs(null);
    const path = { dirname: () => "C:\\data" };
    for (const mode of ["dark", "light", "system"] as const) {
      persistTheme(fs as never, path, "C:\\data\\theme.txt", mode);
    }
    expect(fs.writes).toEqual([
      "C:\\data\\theme.txt:dark",
      "C:\\data\\theme.txt:light",
      "C:\\data\\theme.txt:system",
    ]);
  });

  it("落盘失败不向调用方抛出", () => {
    const fs = {
      readFileSync() {
        throw new Error("missing");
      },
      writeFileSync() {
        throw new Error("denied");
      },
      mkdirSync() {},
    };
    expect(() => persistTheme(fs as never, { dirname: () => "x" }, "x/theme.txt", "dark")).not.toThrow();
  });
});

describe("systemUsesDarkMode", () => {
  const regOut = (value: string) => ({
    status: 0,
    stdout: `\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\r\n    AppsUseLightTheme    REG_DWORD    ${value}\r\n\r\n`,
  });

  it("按 REG_DWORD 字段取值：0 为深色、1 为浅色", () => {
    expect(systemUsesDarkMode(() => regOut("0x0"))).toBe(true);
    expect(systemUsesDarkMode(() => regOut("0x1"))).toBe(false);
  });

  it("只按 AppsUseLightTheme 行匹配，不把别的 0x0/0x1 当结果", () => {
    const out = {
      status: 0,
      stdout: "    OtherValue    REG_DWORD    0x0\r\n    AppsUseLightTheme    REG_DWORD    0x1\r\n",
    };
    expect(systemUsesDarkMode(() => out)).toBe(false);
  });

  it("reg 查询失败或输出不可解析时按浅色处理", () => {
    expect(systemUsesDarkMode(() => ({ status: 1, stdout: "" }))).toBe(false);
    expect(systemUsesDarkMode(() => ({ status: 0, stdout: "garbage" }))).toBe(false);
  });
});
