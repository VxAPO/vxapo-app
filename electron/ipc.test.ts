// IPC 处理器测试（electron/ipc.mjs）：参数校验、错误码、导出路径白名单与窗口守卫。
import { describe, expect, it, vi } from "vitest";
import { createHandlers, isUnder, isValidGuid, registerIpc, validateSaveDialogOptions } from "./ipc.mjs";

const GUID = "{12345678-1234-1234-1234-123456789ABC}";
const GUID2 = "{87654321-4321-4321-4321-CBA987654321}";

/** 内存文件系统：按绝对路径存内容，记录创建过的目录。 */
type NodeErr = Error & { code?: string };
function makeFs(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial));
  const dirs: string[] = [];
  return {
    files,
    dirs,
    existsSync: (p: string) => files.has(p) || dirs.includes(p),
    mkdirSync: (p: string) => {
      dirs.push(p);
    },
    readFileSync: (p: string, enc?: string): string | Buffer => {
      if (!files.has(p)) {
        const e: NodeErr = new Error("ENOENT");
        e.code = "ENOENT";
        throw e;
      }
      const v = files.get(p) as string;
      return enc ? v : Buffer.from(v);
    },
    writeFileSync: (p: string, data: string) => {
      files.set(p, data);
    },
    unlinkSync: (p: string) => {
      files.delete(p);
    },
  };
}

function makeWindow() {
  const sent: [string, unknown][] = [];
  const win = {
    destroyed: false,
    visible: false,
    maximized: false,
    bg: null as string | null,
    sent,
    isDestroyed() {
      return this.destroyed;
    },
    isVisible() {
      return this.visible;
    },
    isMaximized() {
      return this.maximized;
    },
    show() {
      this.visible = true;
    },
    maximize() {
      this.maximized = true;
    },
    unmaximize() {
      this.maximized = false;
    },
    minimize: vi.fn(),
    close: vi.fn(),
    setBackgroundColor(c: string) {
      this.bg = c;
    },
    webContents: { send: (ch: string, payload: unknown) => sent.push([ch, payload]) },
  };
  return win;
}

type Deps = Parameters<typeof createHandlers>[0];
function setup(
  over: {
    fs?: ReturnType<typeof makeFs>;
    win?: ReturnType<typeof makeWindow> | null;
    deps?: Partial<Deps>;
  } = {},
) {
  const fs = over.fs ?? makeFs();
  const win = over.win === undefined ? makeWindow() : over.win;
  const showSaveDialog = vi.fn(async () => ({ canceled: false, filePath: "C:\\Users\\u\\export.toml" }));
  const showItemInFolder = vi.fn();
  const deps = {
    fs,
    dialog: { showSaveDialog },
    shell: { showItemInFolder },
    nativeTheme: { themeSource: "system" },
    programDataRoot: "C:\\ProgramData\\VxAPO",
    deviceDir: (g: string) => `C:\\ProgramData\\VxAPO\\${g}`,
    deviceConfigPath: (g: string) => `C:\\ProgramData\\VxAPO\\${g}\\config.toml`,
    langCandidates: ["C:\\ProgramData\\VxAPO\\lang.txt", "C:\\app\\lang.txt"],
    langFilePath: "C:\\ProgramData\\VxAPO\\lang.txt",
    themeFilePath: "C:\\Users\\u\\theme.txt",
    writeFileAtomic: (fsImpl: { writeFileSync(p: string, d: string): void }, target: string, content: string) =>
      fsImpl.writeFileSync(target, content),
    configRevision: () => "rev1",
    getWindow: () => win,
    systemUsesDarkMode: () => false,
    cliPath: () => "vxapo-cli.exe",
    runCli: vi.fn(async () => "[]"),
    runCliWithEvents: vi.fn(async () => ""),
    progressPath: (tag: string) => `C:\\Temp\\vxapo_${tag}.progress`,
    ...over.deps,
  };
  return { handlers: createHandlers(deps as Deps), fs, win, showSaveDialog, showItemInFolder, deps };
}

describe("GUID 校验", () => {
  it("只接受带花括号的 8-4-4-4-12 形式", () => {
    expect(isValidGuid(GUID)).toBe(true);
    expect(isValidGuid(GUID.slice(1, -1))).toBe(false);
    expect(isValidGuid("..\\evil")).toBe(false);
    expect(isValidGuid("{A}")).toBe(false);
    expect(isValidGuid(null)).toBe(false);
  });

  it("write_config 对非法 guid 抛错且不创建目录", () => {
    const { handlers, fs } = setup();
    expect(() => handlers.write_config({ guid: "..\\evil", content: "" })).toThrow(/E_INVALID_ARG/);
    expect(fs.dirs).toHaveLength(0);
  });

  it("read_config / read_config_checked / export_config 拒绝路径穿越", async () => {
    const { handlers } = setup();
    expect(() => handlers.read_config({ guid: "..\\evil" })).toThrow(/E_INVALID_ARG/);
    expect(() => handlers.read_config_checked({ guid: "..\\evil" })).toThrow(/E_INVALID_ARG/);
    await expect(handlers.export_config({ guid: "..\\evil", path: "x" })).rejects.toThrow(
      /E_INVALID_ARG/,
    );
  });
});

describe("export_config / save_dialog / open_in_explorer 路径校验", () => {
  it("export_config 只接受 save_dialog 刚返回的路径", async () => {
    const fs = makeFs({ [`C:\\ProgramData\\VxAPO\\${GUID}\\config.toml`]: "version = 1" });
    const { handlers } = setup({ fs });
    await expect(
      handlers.export_config({ guid: GUID, path: "C:\\Windows\\evil.toml" }),
    ).rejects.toThrow(/E_INVALID_ARG/);
    const p = (await handlers.save_dialog({ defaultPath: "export.toml" })) as string;
    expect(p).toBe("C:\\Users\\u\\export.toml");
    await handlers.export_config({ guid: GUID, path: p });
    expect(fs.files.get(p)).toBe("version = 1");
    // 白名单一次性：同一路径第二次导出被拒
    await expect(handlers.export_config({ guid: GUID, path: p })).rejects.toThrow(/E_INVALID_ARG/);
  });

  it("save_dialog 校验 opts 类型", async () => {
    expect(() => validateSaveDialogOptions({ filters: "x" })).toThrow(/E_INVALID_ARG/);
    expect(() => validateSaveDialogOptions({ defaultPath: 5 })).toThrow(/E_INVALID_ARG/);
    expect(() => validateSaveDialogOptions({ filters: [{ name: "a", extensions: [1] }] })).toThrow(
      /E_INVALID_ARG/,
    );
    expect(validateSaveDialogOptions({ title: "t", filters: [{ name: "TOML", extensions: ["toml"] }] })).toEqual({
      title: "t",
      filters: [{ name: "TOML", extensions: ["toml"] }],
    });
  });

  it("open_in_explorer 只允许刚导出的路径或 ProgramData 下路径", async () => {
    const fs = makeFs({ [`C:\\ProgramData\\VxAPO\\${GUID}\\config.toml`]: "version = 1" });
    const { handlers, showItemInFolder } = setup({ fs });
    expect(() => handlers.open_in_explorer({ path: "C:\\Windows\\evil.exe" })).toThrow(
      /E_INVALID_ARG/,
    );
    handlers.open_in_explorer({ path: "C:\\ProgramData\\VxAPO\\x.toml" });
    expect(showItemInFolder).toHaveBeenCalledWith("C:\\ProgramData\\VxAPO\\x.toml");
    const p = await handlers.save_dialog({});
    await handlers.export_config({ guid: GUID, path: p });
    handlers.open_in_explorer({ path: p });
    expect(showItemInFolder).toHaveBeenCalledWith(p);
  });

  it("isUnder 拒绝前缀相同的兄弟目录", () => {
    expect(isUnder("C:\\ProgramData\\VxAPO", "C:\\ProgramData\\VxAPO\\a.toml")).toBe(true);
    expect(isUnder("C:\\ProgramData\\VxAPO", "C:\\ProgramData\\VxAPOEvil\\a.toml")).toBe(false);
  });
});

describe("窗口守卫与主题", () => {
  it("窗口已销毁时 set_theme / app_ready / 窗口控制不抛错", () => {
    const win = makeWindow();
    win.destroyed = true;
    const { handlers, fs } = setup({ win });
    expect(() => handlers.set_theme({ mode: "dark", dark: true })).not.toThrow();
    expect(win.bg).toBeNull();
    expect(handlers.app_ready()).toBeNull();
    expect(handlers.win_is_maximized()).toBe(false);
    expect(handlers.win_toggle_maximize()).toBe(false);
    expect(() => handlers.win_minimize()).not.toThrow();
    expect(() => handlers.win_close()).not.toThrow();
    expect(fs.files.get("C:\\Users\\u\\theme.txt")).toBe("dark");
  });

  it("set_theme 优先采用渲染层给出的 dark，缺省才回退系统设置", () => {
    const { handlers, win } = setup({ deps: { systemUsesDarkMode: () => true } });
    handlers.set_theme({ mode: "system", dark: false });
    expect(win?.bg).toBe("#f0f3f6");
    handlers.set_theme({ mode: "system" });
    expect(win?.bg).toBe("#16181b");
  });

  it("窗口为 null 时窗口控制与 install_device 进度发送安全返回", async () => {
    const { handlers } = setup({ win: null });
    expect(handlers.win_is_maximized()).toBe(false);
    expect(() => handlers.show_main_window()).not.toThrow();
    await expect(handlers.install_device({ guid: GUID })).rejects.toThrow(/E_INSTALL_NO_RESULT/);
  });
});

describe("read_lang", () => {
  it("首个候选文件损坏时继续读下一个候选", () => {
    const fs = makeFs({
      "C:\\ProgramData\\VxAPO\\lang.txt": "garbage",
      "C:\\app\\lang.txt": "en",
    });
    const { handlers } = setup({ fs });
    expect(handlers.read_lang()).toBe("en");
  });

  it("全部候选缺失或非法时返回空串", () => {
    const { handlers } = setup({ fs: makeFs({ "C:\\ProgramData\\VxAPO\\lang.txt": "xx" }) });
    expect(handlers.read_lang()).toBe("");
  });
});

describe("错误码", () => {
  it("read_config 读取失败抛带 E_OP_FAILED 码的错误", () => {
    const fs = makeFs();
    fs.readFileSync = () => {
      const e: NodeErr = new Error("boom");
      e.code = "EACCES";
      throw e;
    };
    const { handlers } = setup({ fs });
    expect(() => handlers.read_config({ guid: GUID })).toThrow(/^E_OP_FAILED: boom$/);
  });

  it("migrate_stale_install 校验 from/to/configFrom/snapshotFrom 的 GUID 形状", () => {
    const { handlers } = setup();
    expect(() => handlers.migrate_stale_install({ from: "..", to: GUID })).toThrow(/E_INVALID_ARG/);
    expect(() => handlers.migrate_stale_install({ from: GUID, to: GUID, configFrom: "x" })).toThrow(
      /E_INVALID_ARG/,
    );
    expect(() =>
      handlers.migrate_stale_install({ from: GUID, to: GUID2, configFrom: GUID, snapshotFrom: GUID2 }),
    ).not.toThrow();
  });
});

describe("registerIpc", () => {
  it("注册全部处理器且只注册一次；参数经 h 包装传入", async () => {
    const registered = new Map();
    const ipcMain = { handle: (name: string, fn: unknown) => registered.set(name, fn) };
    const { deps } = setup();
    const handlers = registerIpc(ipcMain, deps);
    expect(registered.size).toBe(Object.keys(handlers).length);
    expect(registered.has("read_import_file")).toBe(false);
    expect(registered.get("win_is_maximized")({}, {})).toBe(false);
  });
});
