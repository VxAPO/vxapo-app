// IPC 处理器工厂：命令名与参数由 src/lib/api.ts 的封装约定。
//
// 所有入口校验参数（GUID 形状、导出路径白名单、对话框选项类型）；
// 处理器只经 ipcMain.handle 注册一次，窗口相关动作每次按 getWindow() 取当前窗口。
import path from "node:path";
import {
  E_CLI_PARSE,
  E_INSTALL_FAILED,
  E_INSTALL_NO_RESULT,
  E_INVALID_ARG,
  E_INVALID_LANG,
  E_OP_FAILED,
  E_TIMEOUT,
  coded,
} from "./errors.mjs";
import {
  nativeThemeSource,
  persistTheme,
  resolveDark,
  themeBackground,
} from "./windowTheme.mjs";

/** 端点 GUID：必须带花括号的 8-4-4-4-12 十六进制形式。 */
export const GUID_RE = /^\{[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}$/;

export function isValidGuid(value) {
  return typeof value === "string" && GUID_RE.test(value);
}

export function assertGuid(value, label = "guid") {
  if (!isValidGuid(value)) {
    throw coded(E_INVALID_ARG, `非法 ${label}`);
  }
  return value;
}

/** 校验 save_dialog 选项：title/defaultPath 为字符串，filters 为 { name, extensions } 数组。 */
export function validateSaveDialogOptions(opts) {
  const input = opts && typeof opts === "object" ? opts : {};
  const out = {};
  if (input.title !== undefined) {
    if (typeof input.title !== "string") throw coded(E_INVALID_ARG, "title");
    out.title = input.title;
  }
  if (input.defaultPath !== undefined) {
    if (typeof input.defaultPath !== "string") throw coded(E_INVALID_ARG, "defaultPath");
    out.defaultPath = input.defaultPath;
  }
  if (input.filters !== undefined) {
    if (!Array.isArray(input.filters)) throw coded(E_INVALID_ARG, "filters");
    out.filters = input.filters.map((f) => {
      if (!f || typeof f !== "object" || typeof f.name !== "string") {
        throw coded(E_INVALID_ARG, "filters.name");
      }
      if (!Array.isArray(f.extensions) || f.extensions.some((x) => typeof x !== "string")) {
        throw coded(E_INVALID_ARG, "filters.extensions");
      }
      return { name: f.name, extensions: [...f.extensions] };
    });
  }
  return out;
}

/** 规范化绝对路径用于比较（Windows 大小写不敏感）。 */
function normalizePath(p) {
  return path.resolve(p).toLowerCase();
}

/** 路径是否位于给定根目录之下。 */
export function isUnder(root, p) {
  if (typeof p !== "string" || !p) return false;
  const rel = path.relative(path.resolve(root), path.resolve(p));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * 构建全部 IPC 处理器。
 *
 * 依赖由主进程注入（fs、dialog、shell、CLI 运行函数、窗口获取函数），
 * 测试可直接调用返回的处理器函数验证参数校验与错误码。
 */
export function createHandlers(deps) {
  const {
    fs,
    dialog,
    shell,
    nativeTheme,
    programDataRoot,
    deviceDir,
    deviceConfigPath,
    langCandidates,
    langFilePath,
    themeFilePath,
    writeFileAtomic,
    configRevision,
    getWindow,
    systemUsesDarkMode,
    cliPath,
    runCli,
    runCliWithEvents,
    progressPath,
    shellShowItemInFolder = shell.showItemInFolder.bind(shell),
  } = deps;
  // 导出路径白名单：只写 save_dialog 刚返回的路径，只允许在资源管理器里定位
  // 刚导出的文件或 ProgramData 下的配置。
  let dialogPath = null;
  const exportedPaths = new Set();
  const tagFor = (prefix, guid) => `${prefix}_${guid.replace(/[{}]/g, "")}`;
  const handlers = {};

  // 目录由安装器授权 INTERACTIVE:Modify（见 build/installer.nsh）。
  // ACL 拒绝或路径异常以外的失败由前端 configStore.writeConfigSafe 捕获并
  // 调 repair_stale_acl 修复后重试；占用类错误在落盘层自己重试。
  handlers.write_config = ({ guid, content } = {}) => {
    assertGuid(guid);
    if (typeof content !== "string") throw coded(E_INVALID_ARG, "content");
    fs.mkdirSync(deviceDir(guid), { recursive: true });
    writeFileAtomic(fs, deviceConfigPath(guid), content, {
      tmpPath: path.join(deviceDir(guid), "config.toml.tmp"),
    });
  };
  handlers.read_config = ({ guid } = {}) => {
    assertGuid(guid);
    try {
      return fs.readFileSync(deviceConfigPath(guid), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return "";
      throw coded(E_OP_FAILED, e.message);
    }
  };
  handlers.read_config_checked = ({ guid, knownRevision } = {}) => {
    assertGuid(guid);
    let bytes;
    try {
      bytes = fs.readFileSync(deviceConfigPath(guid));
    } catch (e) {
      if (e.code === "ENOENT") bytes = Buffer.alloc(0);
      else throw coded(E_OP_FAILED, e.message);
    }
    const revision = configRevision(bytes);
    if (knownRevision != null && knownRevision === revision)
      return { revision, text: null };
    return { revision, text: bytes.toString("utf8") };
  };
  handlers.read_lang = () => {
    for (const p of langCandidates) {
      try {
        const s = fs.readFileSync(p, "utf8");
        const v = s.trim();
        if (v === "zh" || v === "en") return v;
        // 文件存在但内容非法：继续试下一个候选
        continue;
      } catch {
        /* try next */
      }
    }
    return "";
  };
  handlers.write_lang = ({ lang } = {}) => {
    if (lang !== "zh" && lang !== "en") throw E_INVALID_LANG;
    fs.mkdirSync(programDataRoot, { recursive: true });
    fs.writeFileSync(langFilePath, lang, "utf8");
  };
  handlers.show_main_window = () => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      if (!win.isVisible()) win.show();
      if (!win.isMaximized()) win.maximize();
    }
  };
  handlers.export_config = async ({ guid, path: p } = {}) => {
    assertGuid(guid);
    if (typeof p !== "string" || !dialogPath || normalizePath(p) !== normalizePath(dialogPath)) {
      throw coded(E_INVALID_ARG, "导出路径未由保存对话框选择");
    }
    dialogPath = null;
    const content = fs.readFileSync(deviceConfigPath(guid), "utf8");
    fs.writeFileSync(p, content, "utf8");
    exportedPaths.add(normalizePath(p));
  };
  // 首帧渲染完成后由界面层通知：窗口在内容真正画出后才呈现，加载期不露底色。
  handlers.app_ready = () => {
    const win = getWindow();
    if (!win || win.isDestroyed()) return null;
    // 最大化与显示同批执行：内容已画出，窗口一次以最终尺寸呈现。
    if (!win.isMaximized()) win.maximize();
    if (!win.isVisible()) win.show();
    return null;
  };
  handlers.set_theme = ({ mode, dark } = {}) => {
    // 系统边框由 DWM 按这里绘制，跟随界面主题后边色与界面一致。
    nativeTheme.themeSource = nativeThemeSource(mode);
    // 渲染层给出的深浅判定优先（与页面 data-theme 同源）；缺省时回退主进程读系统设置。
    const isDark = typeof dark === "boolean" ? dark : resolveDark(mode, systemUsesDarkMode());
    const win = getWindow();
    if (win && !win.isDestroyed()) win.setBackgroundColor(themeBackground(isDark));
    // 落盘给下次启动：窗口创建时由主进程按这份记录取底色。
    persistTheme(fs, path, themeFilePath, mode);
    return null;
  };
  handlers.save_dialog = async (opts = {}) => {
    const validated = validateSaveDialogOptions(opts);
    const win = getWindow();
    const r = await dialog.showSaveDialog(win, validated);
    if (r.canceled || !r.filePath) return null;
    dialogPath = r.filePath;
    return r.filePath;
  };
  handlers.open_in_explorer = ({ path: p } = {}) => {
    if (typeof p !== "string" || !p) throw coded(E_INVALID_ARG, "path");
    const normalized = normalizePath(p);
    const allowed = exportedPaths.has(normalized) || isUnder(programDataRoot, p);
    if (!allowed) throw coded(E_INVALID_ARG, "定位路径越界");
    return shellShowItemInFolder(p);
  };
  handlers.list_devices = async () => {
    // 只读命令不提权：list 的权限不足只会是环境异常，弹 runas 反而掩盖原因
    const out = await runCli(cliPath(), ["list", "--json"], "list", { elevate: false });
    let parsed;
    try {
      parsed = JSON.parse(out);
    } catch {
      throw coded(E_CLI_PARSE, out.slice(0, 200));
    }
    if (!Array.isArray(parsed)) throw coded(E_CLI_PARSE, out.slice(0, 200));
    // 前端 isInstalled 直接读 slots，缺字段按空表补齐，避免整页崩在渲染里
    return parsed.map((d) => ({ ...d, slots: d.slots ?? {} }));
  };
  handlers.list_stale_installs = async () => {
    const out = await runCli(cliPath(), ["stale", "list", "--json"], "stale_list");
    try {
      return JSON.parse(out);
    } catch {
      throw coded(E_CLI_PARSE, out.slice(0, 200));
    }
  };
  handlers.uninstall_device = ({ guid } = {}) => {
    assertGuid(guid);
    return runCli(cliPath(), ["uninstall", "-d", guid], tagFor("uninstall", guid));
  };
  handlers.rollback_install = ({ guid } = {}) => {
    assertGuid(guid);
    return runCli(cliPath(), ["uninstall", "-d", guid], tagFor("rollback", guid));
  };
  handlers.migrate_stale_install = ({ from, to, configFrom, snapshotFrom } = {}) => {
    assertGuid(from, "from");
    assertGuid(to, "to");
    if (configFrom != null) assertGuid(configFrom, "configFrom");
    if (snapshotFrom != null) assertGuid(snapshotFrom, "snapshotFrom");
    const tag = tagFor("stale_migrate", from);
    const args = ["stale", "migrate", "--from", from, "--to", to, "--json"];
    if (configFrom != null) args.push("--config-from", configFrom);
    if (snapshotFrom != null) args.push("--snapshot-from", snapshotFrom);
    return runCli(cliPath(), args, tag);
  };
  handlers.cleanup_stale_install = ({ guid } = {}) => {
    assertGuid(guid);
    return runCli(
      cliPath(),
      ["stale", "cleanup", "-d", guid, "--json"],
      tagFor("stale_cleanup", guid),
    );
  };
  handlers.repair_stale_acl = ({ guid } = {}) => {
    assertGuid(guid);
    return runCli(
      cliPath(),
      ["stale", "fix-acl", "-d", guid, "--json"],
      tagFor("stale_fix_acl", guid),
    );
  };
  // ── 窗口控制（对应 useWindowControls 的四个动作）──
  handlers.win_minimize = () => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.minimize();
  };
  handlers.win_toggle_maximize = () => {
    const win = getWindow();
    if (!win || win.isDestroyed()) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  };
  handlers.win_is_maximized = () => {
    const win = getWindow();
    return !!(win && !win.isDestroyed() && win.isMaximized());
  };
  handlers.win_close = () => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.close();
  };
  handlers.install_device = async ({ guid } = {}) => {
    assertGuid(guid);
    const win = getWindow();
    const tag = tagFor("install", guid);
    const prog = progressPath(tag);
    const args = ["install", "-d", guid, "--verify", "--progress-file", prog];
    let lastComplete = null;
    const onEvent = (ev) => {
      if (ev.event === "complete") lastComplete = ev;
      if (win && !win.isDestroyed()) win.webContents.send("install-progress", ev);
    };
    let resultErr = null;
    try {
      await runCliWithEvents(cliPath(), args, tag, onEvent);
    } catch (e) {
      resultErr = e;
    }
    if (lastComplete) {
      // 成功清进度文件；失败保留供诊断（与 Rust 一致）
      if (lastComplete.success) {
        try {
          fs.unlinkSync(prog);
        } catch {
          /* ignore */
        }
      }
      const v = lastComplete;
      return {
        success: !!v.success,
        mode: v.mode ?? null,
        score: v.score ?? null,
        attempts: v.attempts ?? 0,
        bestMode: v.best_mode ?? null,
        bestScore: v.best_score ?? null,
      };
    }
    let tail = "";
    try {
      tail = fs
        .readFileSync(prog, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(-12)
        .join("\n");
    } catch {
      /* ignore */
    }
    const msg = resultErr
      ? String(resultErr?.message ?? resultErr)
      : coded(E_INSTALL_NO_RESULT, "");
    throw new Error(tail === "" ? msg : `${msg}\n--- 进度尾部 ---\n${tail}`);
  };
  return handlers;
}

/** 注册全部 IPC 处理器（只调用一次；处理器内部按当前窗口取句柄）。 */
export function registerIpc(ipcMain, deps) {
  const handlers = createHandlers(deps);
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(name, (_e, args = {}) => fn(args));
  }
  return handlers;
}
