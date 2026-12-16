// 边缘染色的光源采集：曲线点源、卡片强调色与环带/内光的状态数组。
import { CURVE_POINT_HALF, CURVE_POINT_POWER, isDark, parseColor } from "./geometry";
import type { ColorSource, Rgb } from "./geometry";
import type { InnerState } from "./primitives";
import { ST, csOf, rootColorCached } from "./state";

export function curvePointSources(): ColorSource[] {
  const path = document.querySelector<SVGPathElement>(
    ".fx-curve svg path[stroke]",
  );
  if (!path) return [];
  const rect = path.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return [];
  const key = `${rect.width.toFixed(1)}|${rect.height.toFixed(1)}|${
    path.getAttribute("d")?.length ?? 0
  }`;
  const hit = ST.curvePointCache.get(path);
  if (hit && hit.key === key) return hit.pts;
  const cs = getComputedStyle(path);
  const color =
    parseColor(cs.stroke) ||
    parseColor(
      getComputedStyle(document.documentElement)
        .getPropertyValue("--curve-path")
        .trim(),
    ) ||
    (isDark() ? { r: 71, g: 195, b: 209 } : { r: 0, g: 154, b: 162 });
  const ctm = path.getScreenCTM();
  if (!ctm) return [];
  const pts: ColorSource[] = [];
  const len = path.getTotalLength();
  // 步长与点尺寸配成近连续线：曲线是多点光源，稀疏小点会让沿环采样
  // 逐点亮灭（描边染色呈一颗颗亮点）。step10 + 8px 方点 ≈ 首尾相接。
  const STEP = 10;
  for (let d = 0; d <= len; d += STEP) {
    const p = path.getPointAtLength(Math.min(len, d));
    const s = p.matrixTransform(ctm);
    pts.push({
      r: new DOMRect(
        s.x - CURVE_POINT_HALF,
        s.y - CURVE_POINT_HALF,
        CURVE_POINT_HALF * 2,
        CURVE_POINT_HALF * 2,
      ),
      power: CURVE_POINT_POWER,
      inner: true,
      color,
    });
  }
  ST.curvePointCache.set(path, { key, pts });
  return pts;
}

export function cardColor(el: HTMLElement): Rgb | null {
  const hit = ST.colorCache.get(el);
  if (hit && performance.now() - hit.at < 500) return hit.color;
  const cs = csOf(el);
  const darkKey = "--card-accent-dark";
  const lightKey = "--card-accent";
  const accent =
    cs.getPropertyValue(isDark() ? darkKey : lightKey).trim() ||
    cs.getPropertyValue(lightKey).trim();
  const fallbackBrand =
    parseColor(cs.getPropertyValue("--brand").trim()) ||
    rootColorCached("brand", () =>
      parseColor(
        getComputedStyle(document.documentElement)
          .getPropertyValue("--brand")
          .trim(),
      ),
    );
  const color =
    parseColor(accent) ||
    (el.dataset.dndGroup === "effects" || !el.classList.contains("sem-group")
      ? fallbackBrand
      : null);
  ST.colorCache.set(el, { at: performance.now(), color });
  return color;
}

export function stateForRing(el: HTMLElement, n: number) {
  let st = ST.ringStates.get(el);
  if (!st || st.a.length !== n) {
    st = {
      a: new Array(n).fill(0),
      r: new Array(n).fill(128),
      g: new Array(n).fill(128),
      b: new Array(n).fill(128),
    };
    ST.ringStates.set(el, st);
  }
  return st;
}

export function stateForInner(el: HTMLElement, n: number): InnerState {
  let st = ST.innerStates.get(el);
  if (!st || st.gl.length !== n) {
    st = {
      gl: new Array(n).fill(0),
      sh: new Array(n).fill(0),
      ir: new Array(n).fill(255),
      ig: new Array(n).fill(255),
      ib: new Array(n).fill(255),
    };
    ST.innerStates.set(el, st);
  }
  return st;
}
