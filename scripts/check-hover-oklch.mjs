import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(resolve(root, "src/styles/theme.css"), "utf8");

function block(theme) {
  const m = css.match(new RegExp(`:root\\[data-theme="${theme}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!m) throw new Error(`theme block not found: ${theme}`);
  return m[1];
}

function parseTokens(blockText) {
  const tokens = {};
  for (const m of blockText.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    tokens[m[1]] = m[2].trim();
  }
  return tokens;
}

const themes = {
  light: parseTokens(block("light")),
  dark: parseTokens(block("dark")),
};

function parseColor(value) {
  const v = value.trim();
  if (v.startsWith("#")) {
    const h = v.slice(1);
    const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
    return [full.slice(0, 2), full.slice(2, 4), full.slice(4, 6)].map((x) => parseInt(x, 16));
  }
  const m = v.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/);
  if (!m) throw new Error(`unsupported color: ${value}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
}

function token(theme, name) {
  const value = themes[theme][name];
  if (!value) throw new Error(`missing token --${name} in ${theme}`);
  return parseColor(value);
}

function over(fg, bg) {
  const a = fg.length === 4 ? fg[3] : 1;
  const b = bg.length === 4 ? bg[3] : 1;
  const outA = a + b * (1 - a);
  return [0, 1, 2].map((i) => (fg[i] * a + bg[i] * b * (1 - a)) / (outA || 1));
}

function toOklch(rgb) {
  const [r, g, b] = rgb.slice(0, 3).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const [l_, m_, s_] = [l, m, s].map((x) => Math.cbrt(x));
  return [
    0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  ];
}

const L = (rgb) => toOklch(rgb)[0];
const composite = (fg, bg) => (fg.length === 4 ? over(fg, bg) : fg);

function check(theme, label, rest, hover) {
  const dL = L(hover) - L(rest);
  const dir = theme === "light" ? dL < 0 : dL > 0;
  const ok = dir && Math.abs(dL) >= 0.05 && Math.abs(dL) <= 0.12;
  rows.push({ theme, label, dL, ok });
  return ok;
}

const rows = [];
let failed = false;

for (const theme of ["light", "dark"]) {
  const t = (name) => token(theme, name);
  const content = t("content");
  const frame = t("frame");
  const card = t("card");

  const cases = [
    ["neutral: content + --hover", content, t("hover")],
    ["neutral: frame + --hover-frame", frame, t("hover-frame")],
    ["tint: card + --brand-tint-hover", card, over(t("brand-tint-hover"), card)],
    ["tint: card + --danger-tint-hover", card, over(t("danger-tint-hover"), card)],
    ["soft: brand-soft -> --brand-soft-hover", composite(t("brand-soft"), card), t("brand-soft-hover")],
    ["soft: danger-soft -> --danger-soft-hover", composite(t("danger-soft"), card), t("danger-soft-hover")],
    ["tinted rest + --hover-wash", composite(t("brand-soft"), card), over(t("hover-wash"), composite(t("brand-soft"), card))],
    ["wash over track (theme-seg alternative)", t("track"), over(t("hover-wash"), t("track"))],
    ["filled: --brand -> --brand-fill-hover", t("brand"), t("brand-fill-hover")],
    ["filled: --danger -> --danger-fill-hover", t("danger"), t("danger-fill-hover")],
  ];

  for (const [label, rest, hover] of cases) {
    if (!check(theme, label, rest, hover)) failed = true;
  }

  const rest = t("content");
  const active = t("tab-active-bg");
  const hover = theme === "light" ? t("frame") : t("tab-inactive");
  const sign = theme === "light" ? -1 : 1;
  const step1 = L(hover) - L(rest);
  const step2 = L(active) - L(hover);
  for (const [label, dL] of [["tab ladder rest→hover", step1], ["tab ladder hover→active", step2]]) {
    const ok = sign * dL >= 0.015;
    rows.push({ theme, label, dL, ok });
    if (!ok) failed = true;
  }
}

const fmt = (n) => `${n >= 0 ? "+" : ""}${n.toFixed(3)}`;
for (const r of rows) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.theme.padEnd(5)}  ΔL ${fmt(r.dL)}  ${r.label}`);
}

if (failed) {
  console.error("hover contrast check failed: require correct direction, 0.05 <= |ΔL| <= 0.12");
  process.exit(1);
}
