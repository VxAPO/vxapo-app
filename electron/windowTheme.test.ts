import { describe, expect, it } from "vitest";
import {
  acrylicWindowOptions,
  nativeThemeSource,
  persistTheme,
  readStoredTheme,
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

describe("窗口 Acrylic 选项", () => {
  it("Windows 主窗口为无边框透明底加原生 Acrylic", () => {
    expect(acrylicWindowOptions("win32")).toEqual({
      frame: false,
      backgroundColor: "#00000000",
      backgroundMaterial: "acrylic",
    });
  });

  it("其他平台不启用 Windows 材质参数", () => {
    expect(acrylicWindowOptions("darwin")).toEqual({});
    expect(acrylicWindowOptions("linux")).toEqual({});
  });
});

describe("窗口主题来源", () => {
  it("已保存的模式可读回", () => {
    expect(readStoredTheme(makeFs("dark\n") as never, "theme.txt")).toBe("dark");
    expect(readStoredTheme(makeFs("light") as never, "theme.txt")).toBe("light");
    expect(readStoredTheme(makeFs("system") as never, "theme.txt")).toBe("system");
  });

  it("记录缺失或内容无法识别时返回 null", () => {
    expect(readStoredTheme(makeFs(null) as never, "theme.txt")).toBe(null);
    expect(readStoredTheme(makeFs("purple") as never, "theme.txt")).toBe(null);
  });

  it("窗口非客户区按界面模式绘制", () => {
    expect(nativeThemeSource("dark")).toBe("dark");
    expect(nativeThemeSource("light")).toBe("light");
    expect(nativeThemeSource("system")).toBe("system");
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
      mkdirSync() {},
      writeFileSync() {
        throw new Error("denied");
      },
    };
    expect(() => persistTheme(fs as never, { dirname: () => "x" }, "x/theme.txt", "dark")).not.toThrow();
  });
});
