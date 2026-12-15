// CLI 子进程与提权通道的生命周期管理（纯 Node，供主进程与测试共用）。
//
// 每个子进程都有超时与兜底终止：CLI 卡死或提权脚本无响应时，调用方在超时后
// 收到 timedOut 结果，进程树被 taskkill /T /F 终止，不留下后台进程与临时文件竞争。
import { spawn, spawnSync } from "node:child_process";
import readline from "node:readline";

/** 直连 CLI 命令的超时（ms）。 */
export const DEFAULT_CLI_TIMEOUT_MS = 30_000;
/** 进度流命令（安装）直连的超时（ms）。 */
export const DEFAULT_STREAM_TIMEOUT_MS = 180_000;

/** 环境变量覆盖超时（测试与排障用）。 */
export function envTimeout(name, fallback) {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

/** 进程树强制终止（Windows taskkill /T /F）。失败忽略：进程可能已退出。 */
export function killTree(pid, spawnSyncImpl = spawnSync) {
  if (!pid) return;
  try {
    spawnSyncImpl("taskkill", ["/T", "/F", "/PID", String(pid)], {
      windowsHide: true,
      stdio: "ignore",
    });
  } catch {
    /* 进程已退出或系统无 taskkill：忽略 */
  }
}

/**
 * 运行直连 CLI 并收集两条输出流。
 *
 * 超时后终止进程树并返回 `{ timedOut: true }`，输出保留已收到的部分供排障。
 */
export function runCliProcess({
  cli,
  args,
  timeoutMs = envTimeout("VXAPO_CLI_TIMEOUT_MS", DEFAULT_CLI_TIMEOUT_MS),
  spawnImpl = spawn,
  kill = killTree,
}) {
  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let timer = null;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(r);
    };
    let ch;
    try {
      ch = spawnImpl(cli, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e) {
      finish({ spawnErr: e });
      return;
    }
    let out = "";
    let err = "";
    ch.stdout?.on("data", (d) => (out += d));
    ch.stderr?.on("data", (d) => (err += d));
    ch.on("error", (e) => finish({ spawnErr: e, pid: ch.pid }));
    ch.on("close", (code) => finish({ code, out, err, pid: ch.pid, timedOut }));
    timer = setTimeout(() => {
      timedOut = true;
      kill(ch.pid);
      finish({ timedOut: true, out, err, pid: ch.pid });
    }, timeoutMs);
  });
}

/**
 * 运行进度流 CLI：逐行回调事件，超时后终止进程树。
 *
 * 用事件监听而不是 `for await`：CLI 卡在某个阶段且 stdout 保持打开时，
 * 迭代器永远等不到下一行，超时判定也就到不了。
 */
export function runCliStreamProcess({
  cli,
  args,
  timeoutMs = envTimeout("VXAPO_CLI_TIMEOUT_MS", DEFAULT_STREAM_TIMEOUT_MS),
  onEvent,
  spawnImpl = spawn,
  kill = killTree,
  createInterface = readline.createInterface,
}) {
  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let timer = null;
    let rl = null;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        rl?.close();
      } catch {
        /* 已关闭 */
      }
      resolve(r);
    };
    let ch;
    try {
      ch = spawnImpl(cli, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e) {
      finish({ spawnErr: e });
      return;
    }
    let out = "";
    let err = "";
    ch.stderr?.on("data", (d) => (err += d));
    ch.on("error", (e) => finish({ spawnErr: e, pid: ch.pid }));
    ch.on("close", (code) => finish({ code, out, err, pid: ch.pid, timedOut }));
    rl = createInterface({ input: ch.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      out += line + "\n";
      try {
        onEvent?.(JSON.parse(line));
      } catch {
        /* 非 JSON 行忽略 */
      }
    });
    timer = setTimeout(() => {
      timedOut = true;
      kill(ch.pid);
      finish({ timedOut: true, out, err, pid: ch.pid });
    }, timeoutMs);
  });
}

/** 进程是否仍在运行（测试断言无残留进程用）。 */
export function processAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * 终止提权通道：先杀 VBS 宿主，再按 ps1 写出的 PID 杀已提权的 PowerShell 进程树。
 */
export function stopElevation(child, pidFile, fsImpl, kill = killTree) {
  if (child?.pid) kill(child.pid);
  let pid = null;
  try {
    pid = Number.parseInt(String(fsImpl.readFileSync(pidFile, "utf8")).trim(), 10);
  } catch {
    /* PID 文件尚未写出：提权脚本未启动 */
  }
  if (Number.isFinite(pid) && pid > 0) kill(pid);
}
