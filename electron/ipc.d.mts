// electron/ipc.mjs 与 electron/errors.mjs 的类型声明（主进程按 Node ESM 直接加载）。

export const E_TIMEOUT: string;
export const E_ELEVATION: string;
export const E_SCRIPT: string;
export const E_OP_FAILED: string;
export const E_INSTALL_FAILED: string;
export const E_CLI_SPAWN: string;
export const E_CLI_PARSE: string;
export const E_INVALID_LANG: string;
export const E_INSTALL_NO_RESULT: string;
export const E_INVALID_ARG: string;
export function coded(code: string, detail: string): string;

export interface SaveDialogFilter {
  name: string;
  extensions: string[];
}

export interface SaveDialogOptions {
  title?: string;
  defaultPath?: string;
  filters?: SaveDialogFilter[];
}

export interface IpcDeps {
  fs: Record<string, unknown>;
  dialog: {
    showSaveDialog(
      win: unknown,
      options: SaveDialogOptions,
    ): Promise<{ canceled: boolean; filePath?: string }>;
  };
  shell: { showItemInFolder(path: string): void };
  nativeTheme: { themeSource: string };
  programDataRoot: string;
  deviceDir(guid: string): string;
  deviceConfigPath(guid: string): string;
  langCandidates: string[];
  langFilePath: string;
  themeFilePath: string;
  writeFileAtomic(
    fs: unknown,
    target: string,
    content: string,
    options: { tmpPath: string },
  ): void;
  configRevision(buf: Buffer): string;
  getWindow(): {
    isDestroyed(): boolean;
    isVisible(): boolean;
    isMaximized(): boolean;
    show(): void;
    maximize(): void;
    unmaximize(): void;
    minimize(): void;
    close(): void;
    setBackgroundColor(color: string): void;
    webContents: { send(channel: string, payload: unknown): void };
  } | null;
  systemUsesDarkMode(): boolean;
  cliPath(): string;
  runCli(cli: string, args: string[], tag: string, opts?: { elevate?: boolean }): Promise<string>;
  runCliWithEvents(
    cli: string,
    args: string[],
    tag: string,
    onEvent: (ev: Record<string, unknown>) => void,
  ): Promise<string>;
  progressPath(tag: string): string;
  shellShowItemInFolder?: (path: string) => void;
}

export const GUID_RE: RegExp;
export function isValidGuid(value: unknown): boolean;
export function assertGuid(value: unknown, label?: string): string;
export function validateSaveDialogOptions(opts: unknown): SaveDialogOptions;
export function isUnder(root: string, p: string): boolean;
export function createHandlers(deps: IpcDeps): Record<string, (args?: Record<string, unknown>) => unknown>;
export function registerIpc(
  ipcMain: { handle(channel: string, listener: (event: unknown, args?: Record<string, unknown>) => unknown): void },
  deps: IpcDeps,
): Record<string, (args?: Record<string, unknown>) => unknown>;
