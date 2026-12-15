// windowTheme.mjs 的类型声明。

export declare function acrylicWindowOptions(platform: NodeJS.Platform): {
  frame?: boolean;
  backgroundColor?: string;
  backgroundMaterial?: "acrylic";
};

export type ThemeMode = "dark" | "light" | "system";

export declare function readStoredTheme(fs: unknown, themePath: string): ThemeMode | null;

export declare function nativeThemeSource(mode: ThemeMode): ThemeMode;

export declare function persistTheme(
  fs: unknown,
  path: { dirname(p: string): string },
  themePath: string,
  mode: ThemeMode,
): void;
