// 曲线悬停卡的纯几何：按悬停点、曲线尺寸与响应曲线算落点、避让与上下/左右基准。
import type { Block } from "./model";
import { logX, dbY } from "./curve";
import { sumBandsDbPair } from "./rbj";

export interface TipGeom {
  wrap: DOMRect;
  svg: DOMRect;
  tipW: number;
  tipH: number;
}

export interface HoverPt {
  x: number;
  y: number;
  f: number;
  db: number;
  cvx: number;
  cvy: number;
}

export interface TipPos {
  top: number;
  left: number;
  above: boolean;
  hSide: "left" | "center" | "right";
}

/** 安全区半径：以曲线落点为圆心的圆，光标在圆内不切换基准侧 */
const SAFE_RADIUS = 10;

/** 两端频率总响应输出槽位：复用对象，避免每次悬停计算分配结果。 */
const slopeDbOut = { a: 0, b: 0 };

/**
 * 计算悬浮卡位置。屏幕斜率按悬浮窗宽度对应的曲线段计算平均斜率，
 * 不是实时差值，快慢移动行为一致（对数轴在 20k 附近特别陡）。
 * prevAnchor 为上一帧的 `${above|below}-${hSide}`，空串表示没有历史。
 */
export function computeTipPos(
  hoverPt: HoverPt,
  g: TipGeom,
  blocks: Block[],
  fs: number,
  curveW: number,
  yTop: number,
  yBottom: number,
  preampGainDb: number,
  prevAnchor: string,
): TipPos {
  const { wrap, svg, tipW, tipH } = g;
  const sx = svg.left - wrap.left;
  const sy = svg.top - wrap.top;
  const scaleX = svg.width / curveW;
  const scaleY = svg.height / 220;
  const cx = sx + hoverPt.cvx * scaleX;
  const cy = sy + hoverPt.cvy * scaleY;
  const plotLeft = sx + 40 * scaleX;
  const plotRight = sx + (curveW - 40) * scaleX;
  const fAtX = (x: number) => {
    const t = ((x - sx) / scaleX - 40) / (curveW - 80);
    return 20 * Math.pow(10, t * 3);
  };
  const segW = tipW;
  const xA = Math.max(plotLeft, cx - segW / 2);
  const xB = Math.min(plotRight, cx + segW / 2);
  // xA/xB 两端共用一次 band 系数准备，并各自复用一份频率三角。
  const clA = Math.max(20, Math.min(20000, fAtX(xA)));
  const clB = Math.max(20, Math.min(20000, fAtX(xB)));
  sumBandsDbPair(clA, clB, blocks, fs, preampGainDb, slopeDbOut);
  const yA =
    sy +
    dbY(Math.max(yBottom, Math.min(yTop, slopeDbOut.a)), yTop, yBottom) *
      scaleY;
  const yB =
    sy +
    dbY(Math.max(yBottom, Math.min(yTop, slopeDbOut.b)), yTop, yBottom) *
      scaleY;
  const slope = xB > xA ? (yB - yA) / (xB - xA) : 0;
  const my = sy + hoverPt.y * scaleY;
  const R = SAFE_RADIUS;
  const distY = cy - my;
  const inSafeZone = Math.abs(distY) <= R;
  const prevAbove = prevAnchor ? prevAnchor.startsWith("above") : null;
  let above: boolean;
  if (prevAbove === null) {
    above = distY < 0;
  } else if (inSafeZone) {
    above = prevAbove;
  } else {
    above = distY < 0;
  }
  // 垂直与水平独立补偿：
  // 垂直边距恒为 R（斜→平 保持），水平 gH = R·|m| / √(1+m²) 随斜率增加
  const denom = Math.sqrt(1 + slope * slope);
  const gV = R;
  const gH = (R * Math.abs(slope)) / denom;
  // 水平避让：悬浮窗以左上角为基准，左右两侧都使用固定频率停止点。
  // 右侧最远停到 12 kHz（等效于 20k 线左侧的固定间距 + 悬浮窗宽度）；
  // 左侧有 Y 轴刻度留白，停在 23 Hz 即可。
  const sign = slope >= 0 ? 1 : -1;
  const base = cx + sign * gH;
  const minLeft = sx + logX(23, curveW) * scaleX;
  const maxLeft = sx + logX(12000, curveW) * scaleX;
  const left = Math.max(minLeft, Math.min(base, maxLeft));
  let hSide: "left" | "center" | "right";
  if (base <= minLeft) {
    hSide = "left";
  } else if (base >= maxLeft) {
    hSide = "right";
  } else {
    hSide = "center";
  }
  const top = Math.max(
    6,
    Math.min(
      above ? Math.min(cy, my) - gV - tipH : Math.max(cy, my) + gV,
      wrap.height - 6 - tipH,
    ),
  );
  return { top, left, above, hSide };
}
