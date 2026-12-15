// windowTheme.mjs 的类型声明。

export declare const DARK_BG: string;
export declare const LIGHT_BG: string;

export type ThemeMode = "dark" | "light" | "system";

export declare function readStoredTheme(fs: unknown, themePath: string): ThemeMode | null;

export declare function initialDark(options: {
  fs: unknown;
  themePath: string;
  systemDark: boolean;
}): boolean;

export declare function nativeThemeSource(mode: ThemeMode): ThemeMode;

export declare function resolveDark(mode: ThemeMode, systemDark: boolean): boolean;

export declare function themeBackground(dark: boolean): string;

export declare function persistTheme(
  fs: unknown,
  path: { dirname(p: string): string },
  themePath: string,
  mode: ThemeMode,
): void;

export declare function systemUsesDarkMode(
  spawnSyncImpl: (
    command: string,
    args: string[],
    options: { windowsHide: boolean; encoding: "utf8" },
  ) => { status: number | null; stdout: string | Buffer },
): boolean;
