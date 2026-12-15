// electron/cliRunner.mjs 的类型声明（主进程按 Node ESM 直接加载该模块）。

import type { ChildProcess, spawnSync } from "node:child_process";
import type { createInterface } from "node:readline";

/** 可注入的 spawn：测试传替身，生产用 node:child_process 的 spawn。 */
export type SpawnLike = (
  command: string,
  options: { windowsHide: boolean; stdio: ["ignore", "pipe", "pipe"] },
) => ChildProcess;

export interface CliProcessResult {
  code?: number | null;
  out?: string;
  err?: string;
  pid?: number;
  timedOut?: boolean;
  spawnErr?: Error;
}

export interface CliProcessOptions {
  cli: string;
  args: readonly string[];
  timeoutMs?: number;
  spawnImpl?: SpawnLike;
  kill?: (pid: number | undefined) => void;
}

export interface CliStreamOptions extends CliProcessOptions {
  onEvent?: (event: unknown) => void;
  createInterface?: typeof createInterface;
}

export const DEFAULT_CLI_TIMEOUT_MS: number;
export const DEFAULT_STREAM_TIMEOUT_MS: number;
export function envTimeout(name: string, fallback: number): number;
export function killTree(pid: number | undefined, spawnSyncImpl?: typeof spawnSync): void;
export function runCliProcess(options: CliProcessOptions): Promise<CliProcessResult>;
export function runCliStreamProcess(options: CliStreamOptions): Promise<CliProcessResult>;
export function processAlive(pid: number | undefined): boolean;
export function stopElevation(
  child: Pick<ChildProcess, "pid"> | null | undefined,
  pidFile: string,
  fsImpl: { readFileSync(path: string, encoding: "utf8"): string },
  kill?: (pid: number | undefined) => void,
): void;
