// VxAPO Electron 主进程：窗口创建与生命周期；IPC 命令在 electron/ipc.mjs，
// CLI 子进程与提权通道在 electron/cliRunner.mjs 与 electron/elevation.mjs。
// 命令语义、错误码（E_*）、提权脚本、进度文件格式由前端契约与 CLI 契约共同约束。
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from "electron";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { writeFileAtomic } from "./atomicWrite.mjs";
import { buildElevationPs1, buildElevationVbs, decodeText } from "./elevation.mjs";
import {
  E_CLI_PARSE,
  E_CLI_SPAWN,
  E_ELEVATION,
  E_INSTALL_FAILED,
  E_INSTALL_NO_RESULT,
  E_OP_FAILED,
  E_SCRIPT,
  E_TIMEOUT,
  coded,
} from "./errors.mjs";
import {
  killTree,
  runCliProcess,
  runCliStreamProcess,
  stopElevation,
} from "./cliRunner.mjs";
import {
  initialDark,
  nativeThemeSource,
  readStoredTheme,
  systemUsesDarkMode,
  themeBackground,
} from "./windowTheme.mjs";
import { registerIpc } from "./ipc.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROGRAM_DATA_ROOT = "C:\\ProgramData\\VxAPO";

// 任务栏/进程名称（dev 下默认会显示 "Electron"）
app.setName("VxAPO");

// 独立 userData：默认的 %APPDATA%\\Electron 目录在本机 ACL 损坏（建目录拒绝访问、
// 沙箱授权失败），换到正式命名的 VxAPO 目录，一举绕开坏目录 + 身份正确。
// VXAPO_USER_DATA 可整体重定向（perf bench 等场景需要与主实例隔离 profile/单实例锁）。
app.setPath(
  "userData",
  process.env.VXAPO_USER_DATA ||
    path.join(app.getPath("appData"), "VxAPO"),
);

const deviceDir = (guid) => path.join(PROGRAM_DATA_ROOT, guid);
const deviceConfigPath = (guid) => path.join(deviceDir(guid), "config.toml");
const langFilePath = () => path.join(PROGRAM_DATA_ROOT, "lang.txt");
// 界面主题落在 userData：窗口创建早于页面加载，底色由主进程从这份记录取。
const themeFilePath = () => path.join(app.getPath("userData"), "theme.txt");
const progressPath = (tag) => path.join(os.tmpdir(), `vxapo_${tag}.progress`);

let cliPathMemo = null;
function cliPath() {
  if (cliPathMemo) return cliPathMemo;
  if (process.env.VXAPO_CLI) return (cliPathMemo = process.env.VXAPO_CLI);
  // release：exe 同目录 / resources 子目录（electron-builder extraResources）
  const exeDir = path.dirname(process.execPath);
  for (const p of [
    path.join(exeDir, "vxapo-cli.exe"),
    path.join(exeDir, "resources", "vxapo-cli.exe"),
    path.join(exeDir, "resources", "app", "vxapo-cli.exe"),
  ]) {
    if (fs.existsSync(p)) return (cliPathMemo = p);
  }
  // dev：仓库内 resources 副本
  const devCli = path.join(__dirname, "..", "resources", "vxapo-cli.exe");
  if (fs.existsSync(devCli)) return (cliPathMemo = devCli);
  return (cliPathMemo = path.join(exeDir, "vxapo-cli.exe"));
}

function configRevision(buf) {
  // FNV-1a 64（BigInt 版，与 Rust u64 wrap 语义一致）
  let h = 0xcbf29ce484222325n;
  for (const b of buf) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
}

// ── CLI 提权降级通道 ──
// 仅当 CLI 返回「需要管理员权限」时启用（写 HKLM 的子命令）。
// 链路：Node 写 ps1 → 写 vbs 用 runas 拉起 powershell 跑 ps1 → CLI，
// 退出码经 .done/.err 文件回传。VBS 是因为 Node 没有 ShellExecute 接口；
// powershell 只是被提权的载体；文件回传是因为 ShellExecute 不返回退出码。
// 应用本体以 asInvoker 启动，这条链只在单条 CLI 子命令需要写 HKLM 时生效。
//
// 控制文件带唯一后缀：固定名会与残留的提权 pwsh 抢同一个 ps1
// （reset 删不掉被锁的旧文件 → 下次写入 EPERM）。progress 保留固定名。
class ElevationFiles {
  constructor(tag) {
    const uid = `${Date.now().toString(36)}_${process.pid}`;
    const p = (ext) => path.join(os.tmpdir(), `vxapo_${tag}_${uid}.${ext}`);
    this.ps1 = p("ps1");
    this.vbs = p("vbs");
    this.err = p("err.txt");
    this.done = p("done");
    this.outer = p("outer.txt");
    this.logFile = p("log");
    this.stdout = p("stdout.txt");
    this.pid = p("pid");
  }
  reset() {
    for (const p of [
      this.ps1,
      this.vbs,
      this.err,
      this.done,
      this.outer,
      this.logFile,
      this.stdout,
      this.pid,
    ]) {
      try {
        fs.unlinkSync(p);
      } catch {
        /* ignore */
      }
    }
  }
  cleanup() {
    // 失败路径同样清理：错误文本已回传给前端，留在临时目录只会在每次尝试后堆积。
    for (const p of [
      this.ps1,
      this.vbs,
      this.outer,
      this.done,
      this.err,
      this.logFile,
      this.stdout,
      this.pid,
    ]) {
      try {
        fs.unlinkSync(p);
      } catch {
        /* ignore */
      }
    }
  }
  log(m) {
    try {
      fs.writeFileSync(this.logFile, m + "\n");
    } catch {
      /* ignore */
    }
  }
  stderr() {
    try {
      return decodeText(fs.readFileSync(this.err)).trim();
    } catch {
      return "";
    }
  }
  exitCode() {
    try {
      const t = fs.readFileSync(this.done, "utf8").replace(/^\uFEFF/, "").trim();
      if (!t) return null;
      const n = Number.parseInt(t, 10);
      return Number.isFinite(n) ? n : 1;
    } catch {
      return null;
    }
  }
  failOr(code) {
    const msg = this.stderr();
    return msg === "" ? code : msg;
  }
}

function buildElevationScripts(cli, args, f, stdoutTo) {
  const inner = buildElevationPs1({
    cli,
    args,
    outPath: stdoutTo ?? "NUL",
    errPath: f.err,
    donePath: f.done,
    pidPath: f.pid,
  });
  try {
    fs.writeFileSync(f.ps1, inner);
  } catch (e) {
    throw coded(E_SCRIPT, e.message);
  }
  const vbs = buildElevationVbs({ ps1Path: f.ps1, outerPath: f.outer });
  try {
    fs.writeFileSync(f.vbs, vbs);
  } catch (e) {
    throw coded(E_SCRIPT, e.message);
  }
}

function spawnElevation(f) {
  try {
    return spawn("wscript.exe", [f.vbs], {
      windowsHide: true,
      stdio: "ignore",
    });
  } catch (e) {
    f.log(`spawn-error: ${e.message}`);
    throw coded(E_ELEVATION, e.message);
  }
}

/** 超时收尾：先终止提权进程树，再清理控制文件，避免残留进程继续写已删文件。 */
function abortElevation(child, f) {
  stopElevation(child, f.pid, fs, killTree);
  f.cleanup();
}

async function pollCompletion(f, timeoutMs, pollMs, onTick) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    onTick?.();
    const code = f.exitCode();
    if (code !== null) return { kind: "done", code };
    const msg = f.stderr();
    if (msg) {
      f.log(`err: ${msg}`);
      return { kind: "failed", msg };
    }
    let outer = "";
    try {
      outer = fs.readFileSync(f.outer, "utf8");
    } catch {
      /* ignore */
    }
    if (outer.trim()) {
      f.log(`outer-err: ${outer.trim()}`);
      return { kind: "failed", msg: outer.trim() };
    }
    if (Date.now() >= deadline) {
      f.log("timeout");
      return { kind: "timeout" };
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

async function runCliElevated(cli, args, tag) {
  const f = new ElevationFiles(tag);
  f.reset();
  f.log("start");
  buildElevationScripts(cli, args, f, f.stdout);
  const child = spawnElevation(f);
  f.log("spawned");
  const outcome = await pollCompletion(f, 90_000, 300);
  if (outcome.kind === "done" && outcome.code === 0) {
    f.log("done-ok");
    let out = "";
    try {
      out = decodeText(fs.readFileSync(f.stdout));
    } catch {
      /* ignore */
    }
    f.cleanup();
    return out.trim();
  }
  if (outcome.kind === "done") {
    f.log(`done-fail:${outcome.code}`);
    const msg = f.failOr(E_OP_FAILED);
    f.cleanup();
    throw new Error(msg);
  }
  if (outcome.kind === "failed") {
    stopElevation(child, f.pid, fs, killTree);
    f.cleanup();
    throw new Error(outcome.msg);
  }
  abortElevation(child, f);
  throw new Error(E_TIMEOUT);
}

async function runCliElevatedStream(cli, args, tag, onEvent) {
  const f = new ElevationFiles(tag);
  const progress = progressPath(tag);
  f.reset();
  try {
    fs.unlinkSync(progress);
  } catch {
    /* ignore */
  }
  f.log("stream-start");
  buildElevationScripts(cli, args, f, null);
  const child = spawnElevation(f);
  f.log("stream-spawned");
  let offset = 0;
  const drain = () => {
    // 增量读取：只推进到最后一个完整行（含换行），避免切半行丢事件。
    // 推进量按原始字节算：CLI 写的是 UTF-8，字符数换算回字节在含多字节文本时会偏。
    let buf;
    try {
      const stat = fs.statSync(progress);
      if (stat.size <= offset) return;
      const fd = fs.openSync(progress, "r");
      const len = stat.size - offset;
      buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, offset);
      fs.closeSync(fd);
    } catch {
      return;
    }
    const lastNl = buf.lastIndexOf(0x0a);
    if (lastNl < 0) return;
    const full = buf.subarray(0, lastNl + 1).toString("utf8");
    offset += lastNl + 1;
    for (const line of full.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        onEvent(JSON.parse(line));
      } catch {
        /* ignore */
      }
    }
  };
  const outcome = await pollCompletion(f, 300_000, 200, drain);
  drain();
  const msg = f.stderr();
  f.log(`stream-done:${outcome.kind === "done" ? outcome.code : outcome.kind}`);
  if (outcome.kind === "done") {
    f.cleanup();
    if (outcome.code === 0) {
      try {
        fs.unlinkSync(f.logFile);
      } catch {
        /* ignore */
      }
      try {
        fs.unlinkSync(f.err);
      } catch {
        /* ignore */
      }
      return msg;
    }
    throw new Error(msg === "" ? E_INSTALL_FAILED : msg);
  }
  if (outcome.kind === "failed") {
    stopElevation(child, f.pid, fs, killTree);
    f.cleanup();
    throw new Error(outcome.msg);
  }
  abortElevation(child, f);
  throw new Error(E_TIMEOUT);
}

// 先直连，只有失败原因是权限时才降级提权。只读命令不提权；
// 写 HKLM 的命令（install/uninstall/stale fix-acl）在非管理员上下文才降级。
async function runCli(cli, args, tag, opts = {}) {
  // 优先直连（无权限时不弹窗）；仅在「需要管理员权限」时降级隐藏提权
  const r = await runCliProcess({ cli, args });
  if (r.spawnErr) throw coded(E_CLI_SPAWN, r.spawnErr.message);
  if (r.timedOut) throw coded(E_TIMEOUT, tag);
  const out = r.out.trim();
  const err = r.err.trim();
  if (r.code === 0) return out;
  const msg = err === "" ? out : err;
  if (
    opts.elevate !== false &&
    (msg.includes("需要管理员权限") ||
      msg.toLowerCase().includes("administrator privileges"))
  ) {
    return runCliElevated(cli, args, tag);
  }
  throw new Error(msg === "" ? "CLI 执行失败" : msg);
}

async function runCliWithEvents(cli, args, tag, onEvent) {
  const r = await runCliStreamProcess({
    cli,
    args,
    onEvent,
    createInterface: readline.createInterface,
  });
  if (r.spawnErr) throw coded(E_CLI_SPAWN, r.spawnErr.message);
  if (r.timedOut) throw coded(E_TIMEOUT, tag);
  const outTrim = r.out.trim();
  const errTrim = r.err.trim();
  if (r.code === 0) return outTrim;
  const msg = errTrim === "" ? outTrim : errTrim;
  if (
    msg.includes("需要管理员权限") ||
    msg.toLowerCase().includes("administrator privileges")
  ) {
    return runCliElevatedStream(cli, args, tag, onEvent);
  }
  throw new Error(msg);
}

// ── 窗口 ──
// 默认形态 = DWM 带框路径（平滑）+ titleBarStyle hidden（标题栏本体隐藏，窗口
// 控件用应用内按钮）。无边框窗口在本机会掉出 DWM 的 vsync 调度阶梯（滚动卡顿），
// --borderless 仅作对照实验保留。带框路径自带约 1px 系统细边框，
// 这条边框是「上平滑呈现路径」的载体。
let mainWindow = null;
let showFallbackTimer = null;
let ipcRegistered = false;

function ipcDeps() {
  return {
    fs,
    dialog,
    shell,
    nativeTheme,
    programDataRoot: PROGRAM_DATA_ROOT,
    deviceDir,
    deviceConfigPath,
    langCandidates: [
      langFilePath(),
      path.join(path.dirname(process.execPath), "lang.txt"),
    ],
    langFilePath: langFilePath(),
    themeFilePath: themeFilePath(),
    writeFileAtomic,
    configRevision,
    getWindow: () => mainWindow,
    systemUsesDarkMode: () => systemUsesDarkMode(spawnSync),
    cliPath,
    runCli,
    runCliWithEvents,
    progressPath,
  };
}

/** 绑定窗口级事件：旧窗口销毁时解绑，新窗口重新绑定。 */
function bindWindowEvents(win) {
  const sendMax = (v) => {
    if (!win.isDestroyed()) win.webContents.send("win-max-state", v);
  };
  const onMax = () => sendMax(true);
  const onUnmax = () => sendMax(false);
  win.on("maximize", onMax);
  win.on("unmaximize", onUnmax);
  win.once("closed", () => {
    win.removeListener("maximize", onMax);
    win.removeListener("unmaximize", onUnmax);
    if (mainWindow === win) mainWindow = null;
  });
}

function createWindow() {
  const storedMode = readStoredTheme(fs, themeFilePath());
  // 系统边框按这里绘制，创建窗口之前就定好，边与窗口同时出现。
  nativeTheme.themeSource = nativeThemeSource(storedMode ?? "system");
  const dark = initialDark({
    fs,
    themePath: themeFilePath(),
    systemDark: systemUsesDarkMode(spawnSync),
  });
  const borderless =
    process.env.ELECTRON_BORDERLESS === "1" ||
    process.argv.includes("--borderless");
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    minWidth: 800,
    minHeight: 600,
    frame: !borderless,
    ...(borderless ? {} : { titleBarStyle: "hidden" }),
    show: false,
    backgroundColor: themeBackground(dark),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;
  if (!ipcRegistered) {
    registerIpc(ipcMain, ipcDeps());
    ipcRegistered = true;
  }
  bindWindowEvents(win);
  // 任务栏/窗口标题固定 VxAPO：网页 <title> 与任何页面内的 title 更新都不得覆盖
  win.on("page-title-updated", (e) => e.preventDefault());
  win.setTitle("VxAPO");
  // 拖入文件时 Chromium 的默认动作是导航到 file://，会把应用界面顶掉。
  // 页面内已拦掉拖放默认行为，这里再兜一层，非应用自身地址一律拒绝导航。
  const isAppUrl = (url) =>
    url.startsWith("file://") || url.startsWith("http://localhost:1420");
  win.webContents.on("will-navigate", (e) => {
    if (!isAppUrl(e.url)) e.preventDefault();
  });
  win.webContents.on("will-frame-navigate", (e) => {
    if (!isAppUrl(e.url)) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  // 窗口呈现时机交给界面层的 app_ready。maximize 在隐藏窗口上会一并显示窗口，
  // 必须与 show 同批执行，否则窗口会在首帧之前露出底色。
  win.webContents.on("did-finish-load", () => {
    // 渲染层未发出 app_ready 时（脚本异常、加载失败）兜底呈现，避免窗口一直隐藏。
    clearTimeout(showFallbackTimer);
    showFallbackTimer = setTimeout(() => {
      if (win.isDestroyed()) return;
      if (!win.isMaximized()) win.maximize();
      if (!win.isVisible()) win.show();
    }, 3000);
  });
  const devUrl = "http://localhost:1420";
  if (!app.isPackaged) {
    win.loadURL(devUrl).catch(() => {
      win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
    });
  } else {
    win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

async function ensureVite() {
  if (app.isPackaged) return;
  try {
    await fetch("http://localhost:1420/");
    return; // 已有 dev server 在跑
  } catch {
    /* start one */
  }
  // Windows 下 npm 是 npm.cmd，裸 spawn 会 ENOENT，故走 shell
  const child = spawn(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["run", "dev"],
    {
      cwd: path.join(__dirname, ".."),
      windowsHide: true,
      stdio: "ignore",
      shell: process.platform === "win32",
    },
  );
  child.on("error", () => {
    /* 起不来就走 dist 兜底 */
  });
  child.unref();
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      await fetch("http://localhost:1420/");
      return;
    } catch {
      /* retry */
    }
  }
}

// CDP 便于验证：ELECTRON_CDP_PORT=9223 npx electron ...
const cdpPort = process.env.ELECTRON_CDP_PORT;
if (cdpPort) app.commandLine.appendSwitch("remote-debugging-port", cdpPort);

// 单实例锁：重复启动时唤起已有窗口，避免再拉起第二个进程
// （提权通道对二次拉起不友好）。
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    await ensureVite();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
