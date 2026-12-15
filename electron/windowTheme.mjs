// 窗口材质与主题来源（主进程与测试共用）。
//
// Windows 主窗口使用透明底和 DWM Acrylic；主题模式决定 nativeTheme.themeSource，
// 创建窗口时优先读界面落盘的选择。

/** 透明底叠 Windows 原生 Acrylic 的窗口选项（与 ZCode 同一组材质参数）。 */
export function acrylicWindowOptions(platform) {
  if (platform === "win32") {
    return {
      frame: false,
      backgroundColor: "#00000000",
      backgroundMaterial: "acrylic",
    };
  }
  return {};
}

/** 落盘的主题取值：跟随系统原样记录，下次启动仍交给系统判定。 */
const MODES = new Set(["dark", "light", "system"]);

/** 读已落盘的主题模式；缺失、不可读或取值非法时返回 null。 */
export function readStoredTheme(fs, themePath) {
  try {
    const s = fs.readFileSync(themePath, "utf8").trim();
    return MODES.has(s) ? s : null;
  } catch {
    return null;
  }
}

/** 系统深浅色来源：Acrylic 材质与原生控件按 nativeTheme.themeSource 绘制。 */
export function nativeThemeSource(mode) {
  return mode;
}

/** 把主题模式落盘，供下次启动创建窗口时使用；写入失败吞掉异常。 */
export function persistTheme(fs, path, themePath, mode) {
  try {
    fs.mkdirSync(path.dirname(themePath), { recursive: true });
    fs.writeFileSync(themePath, mode, "utf8");
  } catch {
    /* 下次启动回退到系统主题 */
  }
}
