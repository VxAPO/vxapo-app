import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import type { Block } from "../lib/model";
import { snapPx } from "../lib/snap";
import { dbY, logX } from "../lib/curve";
import { bandDbCached } from "../lib/rbj";
import { createFramePacer } from "../lib/framePacer";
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
  /** 独立覆盖层 SVG：承接十字线，使指针移动只重绘该覆盖层 */
  overlayRef?: RefObject<SVGSVGElement | null>;
}

/** 曲线悬停点与悬浮卡：几何避让 + 基准切换平移 + 慢跟随动画。 */
export function useCurveHover({
  blocks,
  fs,
  curveW,
  yTop,
  yBottom,
  preampGainDb,
  overlayRef,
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
  const tipAnchorRef = useRef("");
  const geomRef = useRef<TipGeom | null>(null);
  /** 上一帧时间戳与当前速度：弹簧按真实 dt 积分 */
  const tipLastTsRef = useRef(0);
  const tipVelRef = useRef({ x: 0, y: 0 });
  /** 弹簧循环是否在跑：节拍器 pending 在两次执行之间为 false，单独记账 */
  const springRunningRef = useRef(false);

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

  const pendingPtRef = useRef<{ x: number; y: number } | null>(null);
  const optsRef = useRef({ blocks, fs, curveW, yTop, yBottom, preampGainDb });
  optsRef.current = { blocks, fs, curveW, yTop, yBottom, preampGainDb };
  const sampleMoveRef = useRef<() => void>(() => {});
  const movePacer = useMemo(
    () => createFramePacer(() => sampleMoveRef.current()),
    [],
  );

  /** 采样与重算合并到一帧一次，且不超过 120fps：pointermove 可以比帧更快。 */
  sampleMoveRef.current = () => {
    const pt = pendingPtRef.current;
    pendingPtRef.current = null;
    const svg = svgRef.current;
    if (!pt || !svg) return;
    const o = optsRef.current;
    // 重新进入：退场动画立即结束，卡片从新落点开始跟随
    window.clearTimeout(exitTimerRef.current);
    setTipLeaving(false);
    const svgRect = svg.getBoundingClientRect();
    const px = pt.x - svgRect.left;
    const py = pt.y - svgRect.top;
    const viewX = (px / svgRect.width) * o.curveW;
    const viewY = (py / svgRect.height) * 220;
    const t = (viewX - 40) / (o.curveW - 80);
    const f = 20 * Math.pow(10, t * 3);
    const cl = Math.max(20, Math.min(20000, f));
    const x = logX(cl, o.curveW);
    let db = o.preampGainDb;
    for (const b of o.blocks) {
      if (!b.enabled) continue;
      for (const band of b.bands) db += bandDbCached(cl, band, o.fs);
    }
    const clamped = Math.max(o.yBottom, Math.min(o.yTop, db));
    setHoverPt({
      x,
      y: dbY(clamped, o.yTop, o.yBottom),
      f: cl,
      db,
      cvx: viewX,
      cvy: viewY,
    });
  };

  const onSvgMove = (e: MouseEvent<SVGSVGElement>) => {
    pendingPtRef.current = { x: e.clientX, y: e.clientY };
    movePacer.schedule();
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

  const springStepRef = useRef<() => void>(() => {});
  const springPacer = useMemo(
    () => createFramePacer(() => springStepRef.current()),
    [],
  );

  // 悬浮窗跟随动画：临界阻尼弹簧，按 120fps 封顶的跟随帧推进
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!hoverPt || !tipPos) {
      geomRef.current = null;
      tipTargetRef.current = null;
      // 位置与速度一起清掉：重新进入时从落点直接贴上，不从上次的位置滑过来
      tipPosRef.current = null;
      tipVelRef.current = { x: 0, y: 0 };
      tipLastTsRef.current = 0;
      if (springRunningRef.current) {
        springPacer.cancel();
        springRunningRef.current = false;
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
    const layer = overlayRef?.current;
    const g = geomRef.current;
    if (layer && g && g.svg.width > 0 && g.svg.height > 0) {
      layer.style.left = `${g.svg.left - g.wrap.left}px`;
      layer.style.top = `${g.svg.top - g.wrap.top}px`;
      layer.style.width = `${g.svg.width}px`;
      layer.style.height = `${g.svg.height}px`;
    }
    if (springRunningRef.current) return;
    springRunningRef.current = true;
    const step = () => {
      const node = tipRef.current;
      const t = tipTargetRef.current;
      if (!node || !t) {
        springRunningRef.current = false;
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
        springRunningRef.current = false;
        return;
      }
      springPacer.schedule();
    };
    springStepRef.current = step;
    springPacer.schedule();
  }, [hoverPt, tipPos, overlayRef, springPacer]);

  useEffect(
    () => () => {
      movePacer.cancel();
      springPacer.cancel();
      springRunningRef.current = false;
      window.clearTimeout(exitTimerRef.current);
    },
    [movePacer, springPacer],
  );

  /** 离开图表：丢弃这一帧尚未处理的移动，避免移出后悬浮点又跳回来一次。 */
  const onMouseLeave = useCallback(() => {
    movePacer.cancel();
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
  }, [movePacer]);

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
