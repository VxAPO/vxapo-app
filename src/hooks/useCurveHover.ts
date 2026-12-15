import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import type { Block } from "../lib/model";
import { snapPx } from "../lib/snap";
import { dbY, logX } from "../lib/curve";
import { bandDbCached } from "../lib/rbj";
import {
  computeTipPos,
  type HoverPt,
  type TipGeom,
  type TipPos,
} from "../lib/tipGeometry";

/**
 * 跟随响应：**临界阻尼弹簧**，FOLLOW_SETTLE_MS 约等于"基本停稳"的时间。
 *
 * 指数趋近（k = 1 - e^(-dt/τ)）的问题：
 * - 指数尾巴极长（τ=280ms 时最后 1px 要爬 1s 以上），观感是"先快后极慢、非线形"；
 * - 弹簧带速度项，中段推进更快、停稳时间有界，且不会过冲。
 * 用"每帧补足剩余距离的比例"会与帧率强相关（本机 rAF ≈400Hz）。
 */
const FOLLOW_SETTLE_MS = 240;
/** 到位判定：位移与速度都足够小就直接贴上，省掉无意义的最后一帧帧微调 */
const FOLLOW_SNAP_PX = 0.5;
const FOLLOW_SNAP_V = 40; // px/s
/** 悬浮卡退场时长，与 curve.css 的 curve-tip-out 保持一致 */
const TIP_EXIT_MS = 150;

interface UseCurveHoverOptions {
  blocks: Block[];
  fs: number;
  curveW: number;
  yTop: number;
  yBottom: number;
  preampGainDb: number;
}

/** 曲线悬停点与悬浮卡：几何避让 + 基准切换平移 + 慢跟随动画。 */
export function useCurveHover({
  blocks,
  fs,
  curveW,
  yTop,
  yBottom,
  preampGainDb,
}: UseCurveHoverOptions) {
  const [hoverPt, setHoverPt] = useState<HoverPt | null>(null);
  /** 退场期间为 true：卡片保留最后一次落点并播放淡出 */
  const [tipLeaving, setTipLeaving] = useState(false);
  /** 最后一次完整渲染过的落点与位置，退场期间据此继续绘制 */
  const lastShownRef = useRef<{ hoverPt: HoverPt; tipPos: TipPos } | null>(null);
  const exitTimerRef = useRef<number | undefined>(undefined);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const tipTargetRef = useRef<{ x: number; y: number } | null>(null);
  const tipPosRef = useRef<{ x: number; y: number } | null>(null);
  const tipRafRef = useRef<number | undefined>(undefined);
  const tipAnchorRef = useRef("");
  const geomRef = useRef<TipGeom | null>(null);
  /** 上一帧时间戳与当前速度：弹簧按真实 dt 积分 */
  const tipLastTsRef = useRef(0);
  const tipVelRef = useRef({ x: 0, y: 0 });

  const measureGeom = (): TipGeom | null => {
    const wrap = svgRef.current?.parentElement?.getBoundingClientRect();
    const svg = svgRef.current?.getBoundingClientRect();
    if (!wrap || !svg) return null;
    return {
      wrap,
      svg,
      tipW: tipRef.current?.offsetWidth ?? 96,
      tipH: tipRef.current?.offsetHeight ?? 40,
    };
  };

  const moveRafRef = useRef(0);
  const pendingPtRef = useRef<{ x: number; y: number } | null>(null);

  /** 采集与重算合并到一帧一次：pointermove 可以比帧更快，中间值从未被渲染过。 */
  const onSvgMove = (e: MouseEvent<SVGSVGElement>) => {
    pendingPtRef.current = { x: e.clientX, y: e.clientY };
    if (moveRafRef.current) return;
    moveRafRef.current = requestAnimationFrame(() => {
      moveRafRef.current = 0;
      const pt = pendingPtRef.current;
      pendingPtRef.current = null;
      const svg = svgRef.current;
      if (!pt || !svg) return;
      // 重新进入：退场动画立即结束，卡片从新落点开始跟随
      window.clearTimeout(exitTimerRef.current);
      setTipLeaving(false);
      const svgRect = svg.getBoundingClientRect();
      const px = pt.x - svgRect.left;
      const py = pt.y - svgRect.top;
      const viewX = (px / svgRect.width) * curveW;
      const viewY = (py / svgRect.height) * 220;
      const t = (viewX - 40) / (curveW - 80);
      const f = 20 * Math.pow(10, t * 3);
      const cl = Math.max(20, Math.min(20000, f));
      const x = logX(cl, curveW);
      let db = preampGainDb;
      for (const b of blocks) {
        if (!b.enabled) continue;
        for (const band of b.bands) db += bandDbCached(cl, band, fs);
      }
      const clamped = Math.max(yBottom, Math.min(yTop, db));
      setHoverPt({
        x,
        y: dbY(clamped, yTop, yBottom),
        f: cl,
        db,
        cvx: viewX,
        cvy: viewY,
      });
    });
  };

  // 悬浮窗几何只在 hover 点/曲线尺寸变化时算一次，避免每次渲染跑两遍全段求和
  const tipPos: TipPos | null = useMemo(() => {
    if (!hoverPt) return null;
    const g = geomRef.current ?? measureGeom();
    if (!g) return null;
    geomRef.current = g;
    return computeTipPos(
      hoverPt,
      g,
      blocks,
      fs,
      curveW,
      yTop,
      yBottom,
      preampGainDb,
      tipAnchorRef.current,
    );
  }, [hoverPt, curveW, blocks, fs, yTop, yBottom, preampGainDb]);

  // 悬浮窗跟随动画：指数趋近，比鼠标慢半拍、先快后慢；
  // 基准点（上/下、左/右）切换时播一段满速 ease 平移，跨过轴线后回到慢跟随
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!hoverPt || !tipPos) {
      geomRef.current = null;
      tipTargetRef.current = null;
      // 位置与速度一起清掉：重新进入时从落点直接贴上，不从上次的位置滑过来
      tipPosRef.current = null;
      tipVelRef.current = { x: 0, y: 0 };
      tipLastTsRef.current = 0;
      if (tipRafRef.current != null) {
        cancelAnimationFrame(tipRafRef.current);
        tipRafRef.current = undefined;
      }
      return;
    }
    const target = { x: snapPx(tipPos.left), y: snapPx(tipPos.top) };
    tipTargetRef.current = target;
    const anchor = `${tipPos.above ? "above" : "below"}-${tipPos.hSide}`;
    if (anchor !== tipAnchorRef.current) {
      tipAnchorRef.current = anchor;
    }
    if (!tipPosRef.current && el) {
      geomRef.current = measureGeom();
      tipPosRef.current = target;
      tipVelRef.current = { x: 0, y: 0 };
      el.style.transform = `translate(${target.x}px, ${target.y}px)`;
    }
    if (tipRafRef.current != null) return;
    const step = () => {
      const node = tipRef.current;
      const t = tipTargetRef.current;
      if (!node || !t) {
        tipRafRef.current = undefined;
        return;
      }
      const now = performance.now();
      /**
       * 目标跳变（含极值处的避让夹紧、上下/左右基准切换）一律走同一条弹簧，
       * 统一的弹簧驱动，省去"满速平移"分支（那条分支会让极值附近的慢跟随被绕过）。
       */
      const cur = tipPosRef.current ?? t;
      const prevTs = tipLastTsRef.current || now;
      const dt = Math.min(64, Math.max(0.5, now - prevTs));
      tipLastTsRef.current = now;
      // 临界阻尼：ω = 6.6 / T（T 内衰减到 1%），半隐式欧拉，分 2 子步保证稳定
      const omega = 6.6 / (FOLLOW_SETTLE_MS / 1000);
      const v = tipVelRef.current;
      let px = cur.x;
      let py = cur.y;
      const h = dt / 1000 / 2;
      for (let i = 0; i < 2; i++) {
        v.x += (-omega * omega * (px - t.x) - 2 * omega * v.x) * h;
        v.y += (-omega * omega * (py - t.y) - 2 * omega * v.y) * h;
        px += v.x * h;
        py += v.y * h;
      }
      const nx = snapPx(px);
      const ny = snapPx(py);
      tipPosRef.current = { x: nx, y: ny };
      node.style.transform = `translate(${nx}px, ${ny}px)`;
      if (
        Math.abs(t.x - nx) < FOLLOW_SNAP_PX &&
        Math.abs(t.y - ny) < FOLLOW_SNAP_PX &&
        Math.abs(v.x) < FOLLOW_SNAP_V &&
        Math.abs(v.y) < FOLLOW_SNAP_V
      ) {
        tipPosRef.current = { x: snapPx(t.x), y: snapPx(t.y) };
        tipVelRef.current = { x: 0, y: 0 };
        node.style.transform = `translate(${snapPx(t.x)}px, ${snapPx(t.y)}px)`;
        tipLastTsRef.current = 0;
        tipRafRef.current = undefined;
        return;
      }
      tipRafRef.current = requestAnimationFrame(step);
    };
    tipRafRef.current = requestAnimationFrame(step);
  }, [hoverPt, tipPos]);

  useEffect(
    () => () => {
      if (tipRafRef.current != null) cancelAnimationFrame(tipRafRef.current);
      if (moveRafRef.current) cancelAnimationFrame(moveRafRef.current);
      window.clearTimeout(exitTimerRef.current);
    },
    [],
  );

  /** 离开图表：丢弃这一帧尚未处理的移动，避免移出后悬浮点又跳回来一次。 */
  const onMouseLeave = useCallback(() => {
    if (moveRafRef.current) {
      cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = 0;
    }
    pendingPtRef.current = null;
    // 有可复用的落点就播退场，没有（从未悬停）直接清空
    if (lastShownRef.current === null) {
      setHoverPt(null);
      return;
    }
    setTipLeaving(true);
    window.clearTimeout(exitTimerRef.current);
    exitTimerRef.current = window.setTimeout(() => {
      setTipLeaving(false);
      setHoverPt(null);
    }, TIP_EXIT_MS);
  }, []);

  useEffect(() => {
    // 图表尺寸变化后重新测量，避免继续用旧几何
    geomRef.current = null;
  }, [curveW]);

  // 退场期间沿用最后一帧的落点与位置，避免卡片在淡出途中跳动或消失
  const shown = tipLeaving ? lastShownRef.current : null;
  const shownHoverPt = hoverPt ?? shown?.hoverPt ?? null;
  const shownTipPos = tipPos ?? shown?.tipPos ?? null;

  useEffect(() => {
    if (hoverPt !== null && tipPos !== null) lastShownRef.current = { hoverPt, tipPos };
  }, [hoverPt, tipPos]);

  return {
    hoverPt: shownHoverPt,
    tipPos: shownTipPos,
    tipLeaving,
    svgRef,
    tipRef,
    onSvgMove,
    onMouseLeave,
  };
}
