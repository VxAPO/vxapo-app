// VxAPO App — 命令封装（文件系统 + CLI --json）

import type { Device, MigrationReport, StaleInstall } from "./model";
import { t } from "./i18n/core";
import { exportFileName } from "./exportName";

/**
 * 主进程 preload 暴露 window.vxapo（invoke/listen）。沙箱化 preload 只在
 * Electron 窗口里注入，它缺席就表示浏览器直开或 vitest。
 */
const isElectron =
  typeof window !== "undefined" &&
  "vxapo" in window &&
  typeof (window as unknown as { vxapo?: { invoke?: unknown } }).vxapo
    ?.invoke === "function";

type VxapoBridge = {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  listen: (channel: string, cb: (payload: unknown) => void) => () => void;
};
const vxapo = (): VxapoBridge =>
  (window as unknown as { vxapo: VxapoBridge }).vxapo;
/**
 * ipcRenderer.invoke 的拒绝会被运行时包成
 * `Error invoking remote method 'xxx': Error: <原错误>`（多层嵌套时前缀可重复），
 * friendlyError 的错误码正则锚定开头，故循环剥掉调用前缀与一层 `Error: `，
 * 让 E_* 码与 OS 错误原文回到行首。
 */
const IPC_PREFIX = /^(?:Error invoking remote method '[^']*':\s*|Error:\s*)/;
function stripIpcPrefix(msg: string): string {
  let out = msg.trim();
  while (IPC_PREFIX.test(out)) out = out.replace(IPC_PREFIX, "").trim();
  return out;
}

/**
 * 浏览器直开与 vitest 下没有主进程，统一在此跳过 IPC 返回兜底值。
 */
async function invokeOrDefault<T>(
  cmd: string,
  args: Record<string, unknown> | undefined,
  fallback: T,
): Promise<T> {
  if (!isElectron) return fallback;
  try {
    return await vxapo().invoke<T>(cmd, args ?? {});
  } catch (e) {
    // 抛纯字符串，friendlyError 按 E_* 码解析，故先剥掉运行时包装前缀
    throw stripIpcPrefix(e instanceof Error ? e.message : String(e));
  }
}

export async function readConfig(guid: string): Promise<string> {
  return invokeOrDefault("read_config", { guid }, "");
}

export interface ConfigReadChecked {
  revision: string;
  /** 内容与传入 revision 相同时为 null（后端已短路，省去回传/解析）。 */
  text: string | null;
}

/** 轮询专用：内容未变时不回传文本，避免每 2s 全量解析 TOML。 */
export async function readConfigChecked(
  guid: string,
  knownRevision: string | null,
): Promise<ConfigReadChecked | null> {
  return invokeOrDefault("read_config_checked", { guid, knownRevision }, null);
}

/** 读取界面语言（"zh" / "en"；无记录返回空串）。 */
export async function readLang(): Promise<string> {
  return invokeOrDefault("read_lang", undefined, "");
}

/** 写入界面语言（设置里切换时调用，与安装器共用 lang.txt）。 */
export async function writeLang(lang: string): Promise<void> {
  try {
    await invokeOrDefault("write_lang", { lang }, undefined);
  } catch {
    /* 尽力而为：写失败时本次会话仍生效 */
  }
}

export async function writeConfig(
  guid: string,
  content: string,
): Promise<void> {
  await invokeOrDefault("write_config", { guid, content }, undefined);
}

export async function listDevices(): Promise<Device[]> {
  return invokeOrDefault("list_devices", undefined, []);
}

export async function uninstallDevice(guid: string): Promise<void> {
  await invokeOrDefault("uninstall_device", { guid }, undefined);
}

/** 旧 GUID 残留列表（只读）。 */
export async function listStaleInstalls(): Promise<StaleInstall[]> {
  return invokeOrDefault("list_stale_installs", undefined, []);
}

/** 迁移旧 GUID 到当前端点（需要管理员，主进程在权限不足时自动提权）。 */
export async function migrateStaleInstall(
  from: string,
  to: string,
  configFrom?: string | null,
  snapshotFrom?: string | null,
): Promise<MigrationReport | null> {
  const raw = await invokeOrDefault<string>(
    "migrate_stale_install",
    {
      from,
      to,
      configFrom: configFrom ?? null,
      snapshotFrom: snapshotFrom ?? null,
    },
    "",
  );
  const line = raw.trim().split("\n").filter(Boolean).pop() ?? "";
  return line ? (JSON.parse(line) as MigrationReport) : null;
}

/** 清理无法匹配活跃端点的旧 GUID 残留。 */
export async function cleanupStaleInstall(guid: string): Promise<void> {
  await invokeOrDefault("cleanup_stale_install", { guid }, undefined);
}

/** 修复迁移后 config 的用户 ACL（权限不足时一次性提权修复）。 */
export async function repairStaleAcl(guid: string): Promise<void> {
  await invokeOrDefault("repair_stale_acl", { guid }, undefined);
}

// 进度事件取自 CLI 契约（vxapo-cli/protocol 生成，见 lib/generated/index.ts）。
import type { InstallProgressEvent } from "./generated";

export type { InstallProgressEvent } from "./generated";

/** 安装结果 = 进度流里 `complete` 事件的载荷（主进程取进度文件最后一行）。 */
export type InstallResult = Extract<
  InstallProgressEvent,
  { event: "complete" }
>;

export async function installDevice(guid: string): Promise<InstallResult> {
  return invokeOrDefault(
    "install_device",
    { guid },
    { event: "complete", success: false, attempts: 0 },
  );
}

/** 安装失败后的兜底回滚：清除已写入的注册表配置（CLI uninstall，提权）。 */
export async function rollbackInstall(guid: string): Promise<void> {
  await invokeOrDefault("rollback_install", { guid }, undefined);
}

export async function onInstallProgress(
  cb: (ev: InstallProgressEvent) => void,
): Promise<() => void> {
  if (!isElectron) return () => {};
  return vxapo().listen("install-progress", (payload) =>
    cb(payload as InstallProgressEvent),
  );
}

/**
 * 通知主进程界面已画出首帧，窗口据此呈现。
 *
 * 窗口以 show:false 创建，等这一帧渲染完成再显示，加载期不会露出窗口底色。
 */
export async function notifyAppReady(): Promise<void> {
  await invokeOrDefault("app_ready", undefined, undefined);
}

/**
 * 让窗口底色跟随界面主题，并把主题模式交给主进程落盘。
 *
 * `dark` 是渲染层按 matchMedia 判定的实际深浅，主进程优先采用它，
 * 与页面 data-theme 同源；主进程读系统设置只作缺省回退。
 * 主进程在下次启动创建窗口时直接用这份记录决定底色，窗口呈现早于页面加载。
 */
export async function setWindowTheme(
  mode: "dark" | "light" | "system",
  dark: boolean,
): Promise<void> {
  await invokeOrDefault("set_theme", { mode, dark }, undefined);
}

/** 导出当前设备 config.toml 到用户选择的路径，并在资源管理器中选中。 */
export async function exportConfig(guid: string, deviceName = ""): Promise<void> {
  const opts = {
    title: t("export.title"),
    defaultPath: exportFileName(deviceName, guid),
    filters: [{ name: "TOML", extensions: ["toml"] }],
  };
  if (!isElectron) return;
  const path = await vxapo().invoke<string | null>("save_dialog", opts);
  if (!path) return;
  await invokeOrDefault("export_config", { guid, path }, undefined);
  await invokeOrDefault("open_in_explorer", { path }, undefined);
}

export function isInstalled(d: Device): boolean {
  return (
    !!d.installed_version ||
    Object.values(d.slots ?? {}).some(
      (v) => typeof v === "string" && v.toLowerCase().includes("vxapo"),
    )
  );
}

/** 主进程结构化错误码（`E_*`）→ i18n 键；未知码回落到 error.operation。 */
const ERROR_KEYS: Record<string, string> = {
  E_TIMEOUT: "error.timeout",
  E_ELEVATION: "error.elevation",
  E_SCRIPT: "error.script",
  E_CLI_SPAWN: "error.cliSpawn",
  E_CLI_PARSE: "error.cliParse",
  E_OP_FAILED: "error.operation",
  E_INSTALL_FAILED: "error.install",
  E_INSTALL_NO_RESULT: "error.installNoResult",
  E_INVALID_LANG: "error.lang",
};

/**
 * 把后端错误转成给用户看的文案。
 *
 * 主进程只传错误码（`E_Xxx`，可带 `: 详情`）；码走 i18n，详情（OS 错误码、CLI 输出片段）
 * 原样附在后面供排障。CLI 自己写出的错误文本不含码，按原文透传。
 */
export function friendlyError(e: unknown): string {
  const msg = stripIpcPrefix(String(e));
  const m = /^(E_[A-Z_]+)(?::\s*([\s\S]+))?$/.exec(msg.trim());
  if (m) {
    const base = t(ERROR_KEYS[m[1]] ?? "error.operation");
    return m[2] ? `${base}：${m[2]}` : base;
  }
  if (/os error 5|\beperm\b|access is denied|拒绝访问|operation not permitted/i.test(msg)) {
    return t("error.permission");
  }
  return msg;
}

/** 键序无关的稳定序列化：对象键排序后展开，数组保持原序。 */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return (
      "{" +
      Object.keys(obj)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value) ?? "null";
}

/** 轮询/刷新时避免无变化数据触发整树重渲染（字段顺序不同不影响相等判定） */
export function deviceListsEqual(a: Device[], b: Device[]): boolean {
  return (
    a.length === b.length &&
    a.every((d, i) => stableStringify(d) === stableStringify(b[i]))
  );
}
