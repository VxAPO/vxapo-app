// 窗口初始底色（主进程与测试共用）。
//
// 窗口从创建到首次呈现之间由系统按 backgroundColor 绘制，这一层早于页面加载。
// 取系统主题会在「系统浅色 + 界面深色」时露出一次浅色，因此界面主题需要
// 单独落盘，创建窗口时优先读它。

/** 深色界面下的窗口底色。 */
export const DARK_BG = "#16181b";

/** 浅色界面下的窗口底色。 */
export const LIGHT_BG = "#f0f3f6";

/** 落盘的主题取值：跟随系统原样记录，下次启动仍交给系统判定。 */
const MODES = new Set(["dark", "light", "system"]);

/**
 * 读已落盘的主题模式。
 *
 * 文件缺失、不可读或内容不在取值集合内时返回 null，由调用方回退。
 */
export function readStoredTheme(fs, themePath) {
  try {
    const s = fs.readFileSync(themePath, "utf8").trim();
    return MODES.has(s) ? s : null;
  } catch {
    return null;
  }
}

/**
 * 创建窗口时的深色判定：已落盘的模式优先，跟随系统或无记录时看系统设置。
 */
export function initialDark({ fs, themePath, systemDark }) {
  const stored = readStoredTheme(fs, themePath);
  if (stored === "dark") return true;
  if (stored === "light") return false;
  return systemDark;
}

/**
 * 窗口非客户区的绘制主题。
 *
 * 系统边框由 DWM 按 `nativeTheme.themeSource` 绘制，不取窗口底色；
 * 它不跟随界面主题时，深色界面会在这条边上露出一圈浅色。
 */
export function nativeThemeSource(mode) {
  return mode;
}

/**
 * 把界面上的主题模式换算成窗口深色与否。
 *
 * `system` 由主进程读系统设置后传入，界面层的浅深判定与窗口底色始终一致。
 */
export function resolveDark(mode, systemDark) {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return systemDark;
}

/** 窗口底色取值。 */
export function themeBackground(dark) {
  return dark ? DARK_BG : LIGHT_BG;
}

/**
 * 读系统深浅色：解析 reg query 输出里的 AppsUseLightTheme DWORD（0=深色，1=浅色）。
 *
 * 输出形如 `    AppsUseLightTheme    REG_DWORD    0x1`；按字段匹配取值，
 * 不依赖整段文本的子串包含关系。读取失败按浅色处理。
 */
export function systemUsesDarkMode(spawnSyncImpl) {
  const r = spawnSyncImpl(
    "reg",
    [
      "query",
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
      "/v",
      "AppsUseLightTheme",
    ],
    { windowsHide: true, encoding: "utf8" },
  );
  if (r.status === 0 && r.stdout) {
    const m = /AppsUseLightTheme\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(r.stdout);
    if (m) return Number.parseInt(m[1], 16) === 0;
  }
  return false;
}

/**
 * 把主题模式落盘，供下次启动创建窗口时使用。
 *
 * 写入失败只影响下次启动的底色，本次窗口已经生效，因此吞掉异常。
 */
export function persistTheme(fs, path, themePath, mode) {
  try {
    fs.mkdirSync(path.dirname(themePath), { recursive: true });
    fs.writeFileSync(themePath, mode, "utf8");
  } catch {
    /* 下次启动回退到系统主题 */
  }
}
