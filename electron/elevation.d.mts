// electron/elevation.mjs 的类型声明（主进程按 Node ESM 直接加载该模块）。

export function psQuote(value: unknown): string;
export function psArg(value: unknown): string;
export function psArgList(args: readonly unknown[]): string;

export interface ElevationScriptInput {
  cli: string;
  args: readonly string[];
  outPath: string;
  errPath: string;
  donePath: string;
  /** 已提权 PowerShell 的进程号落盘路径；超时后按它终止进程树。 */
  pidPath?: string;
}

export function buildElevationPs1(input: ElevationScriptInput): string;

export function vbsQuote(value: unknown): string;

export interface ElevationLauncherInput {
  ps1Path: string;
  outerPath: string;
}

export function buildElevationVbs(input: ElevationLauncherInput): string;

export function decodeText(buf: Uint8Array): string;
