// @vitest-environment jsdom
// useCurveHover 测试：指针采集合帧、曲线采样夹取、悬浮卡避让与左右夹取、
// 退场保留与重新进入取消退场、卸载取消未决帧与定时器。
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dbY, logX } from "../lib/curve";
import { useCurveHover } from "./useCurveHover";
import { installFakeTimers, installFrameClock, makeRect, mountHook, rectOf, unmountAllHooks } from "./testUtils";

type CurveApi = ReturnType<typeof useCurveHover>;

const CURVE_W = 400;
const WRAP = { left: 0, top: 0, width: 400, height: 260 };
const SVG = { left: 100, top: 50, width: 400, height: 220 };
const TIP_H = 40;
const SAFE_RADIUS = 10;
/** 悬停点在 svg 内垂直居中时映射出的曲线 dBY 值（0 dB 落在绘图区正中）。 */
const CURVE_Y = Number(dbY(0, 12, -12).toFixed(6));

/** 悬浮卡上/下避让后的 top，再夹进退场容器内边距。 */
function expectedTop(above: boolean, py: number) {
  const pointY = SVG.top + py;
  const curveY = SVG.top + CURVE_Y;
  const raw = above
    ? Math.min(pointY, curveY) - SAFE_RADIUS - TIP_H
    : Math.max(pointY, curveY) + SAFE_RADIUS;
  return Math.max(6, Math.min(raw, WRAP.top + WRAP.height - 6 - TIP_H));
}

function mountCurve(over: Partial<Parameters<typeof useCurveHover>[0]> = {}) {
  const h = mountHook(
    () =>
      useCurveHover({
        blocks: [],
        fs: 48000,
        curveW: CURVE_W,
        yTop: 12,
        yBottom: -12,
        preampGainDb: 0,
        ...over,
      }),
    (api) => <svg ref={api.svgRef} data-testid="curve-svg" />,
  );
  const svg = h.current.svgRef.current!;
  rectOf(h.container, makeRect(WRAP.left, WRAP.top, WRAP.width, WRAP.height));
  rectOf(svg, makeRect(SVG.left, SVG.top, SVG.width, SVG.height));
  return h;
}

/** 视口坐标落在 svg 内的 px/py 处（相对 svg 左上角）。 */
function moveSvgTo(api: CurveApi, px: number, py: number) {
  act(() => {
    api.onSvgMove({
      clientX: SVG.left + px,
      clientY: SVG.top + py,
    } as unknown as Parameters<CurveApi["onSvgMove"]>[0]);
  });
}

let clock: ReturnType<typeof installFrameClock>;

beforeEach(() => {
  installFakeTimers();
  clock = installFrameClock();
});

afterEach(() => {
  unmountAllHooks();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useCurveHover 指针采集", () => {
  it("初始无悬停点、无悬浮位置，也不在退场", () => {
    const h = mountCurve();
    expect(h.current.hoverPt).toBeNull();
    expect(h.current.tipPos).toBeNull();
    expect(h.current.tipLeaving).toBe(false);
  });

  it("同一帧内多次移动合并为一次 rAF，只采用最后一次坐标", () => {
    const h = mountCurve();
    moveSvgTo(h.current, 200, 110);
    moveSvgTo(h.current, 80, 70);
    expect(clock.scheduled).toBe(1);
    expect(h.current.hoverPt).toBeNull();
    act(() => {
      clock.flushOne();
    });
    const pt = h.current.hoverPt!;
    expect(pt).not.toBeNull();
    expect(pt.cvx).toBeCloseTo(80, 6);
    expect(pt.cvy).toBeCloseTo(70, 6);
    expect(pt.f).toBeGreaterThanOrEqual(20);
    expect(pt.f).toBeLessThanOrEqual(20000);
    expect(pt.f).toBeCloseTo(20 * Math.pow(10, ((80 - 40) / (CURVE_W - 80)) * 3), 6);
    expect(pt.x).toBeCloseTo(logX(pt.f, CURVE_W), 6);
    expect(pt.y).toBeCloseTo(dbY(0, 12, -12), 6);
  });

  it("曲线采样频率夹在 20Hz..20kHz，纵坐标按 [yBottom, yTop] 夹取后的增益绘制", () => {
    const high = mountCurve({ preampGainDb: 30 });
    moveSvgTo(high.current, 400, 110);
    act(() => {
      clock.flushOne();
    });
    const top = high.current.hoverPt!;
    expect(top.f).toBe(20000);
    expect(top.x).toBeCloseTo(logX(20000, CURVE_W), 6);
    expect(top.db).toBe(30);
    expect(top.y).toBeCloseTo(dbY(12, 12, -12), 6);
    high.unmount();

    const low = mountCurve({ preampGainDb: -40 });
    moveSvgTo(low.current, 0, 110);
    act(() => {
      clock.flushOne();
    });
    const bottom = low.current.hoverPt!;
    expect(bottom.f).toBe(20);
    expect(bottom.x).toBeCloseTo(logX(20, CURVE_W), 6);
    expect(bottom.db).toBe(-40);
    expect(bottom.y).toBeCloseTo(dbY(-12, 12, -12), 6);
  });
});

describe("useCurveHover 悬浮卡避让", () => {
  it("首次悬停在曲线下方：卡片落在曲线点下方，水平居中不越出绘图区", () => {
    const h = mountCurve();
    moveSvgTo(h.current, 200, 200);
    act(() => {
      clock.flushOne();
    });
    const pos = h.current.tipPos!;
    expect(pos).not.toBeNull();
    expect(pos.above).toBe(false);
    expect(pos.hSide).toBe("center");
    expect(pos.left).toBeCloseTo(SVG.left + 200, 6);
    expect(pos.top).toBe(expectedTop(false, 200));
    expect(pos.top).toBe(WRAP.top + WRAP.height - 6 - TIP_H);
  });

  it("靠左与靠右悬停：左边夹在 23Hz 刻度、右边夹在 12kHz 刻度", () => {
    const h = mountCurve();
    moveSvgTo(h.current, 0, 110);
    act(() => {
      clock.flushOne();
    });
    const left = h.current.tipPos!;
    expect(left.hSide).toBe("left");
    expect(left.left).toBeCloseTo(SVG.left + logX(23, CURVE_W), 6);
    expect(left.above).toBe(true);
    expect(left.top).toBe(expectedTop(true, 110));

    moveSvgTo(h.current, 400, 200);
    act(() => {
      clock.flushOne();
    });
    const right = h.current.tipPos!;
    expect(right.hSide).toBe("right");
    expect(right.left).toBeCloseTo(SVG.left + logX(12000, CURVE_W), 6);
    expect(right.above).toBe(false);
    expect(right.top).toBe(expectedTop(false, 200));
  });

  it("安全区内保持上一侧，离开安全区后按曲线相对位置翻转", () => {
    const h = mountCurve();
    moveSvgTo(h.current, 200, 110);
    act(() => {
      clock.flushOne();
    });
    expect(h.current.tipPos!.above).toBe(true);

    // 指针落到曲线点下方 6px，仍在半径 10 的安全区内，基准侧保持上方
    moveSvgTo(h.current, 200, 120);
    act(() => {
      clock.flushOne();
    });
    expect(h.current.tipPos!.above).toBe(true);
    expect(h.current.tipPos!.top).toBe(expectedTop(true, 120));
    expect(h.current.hoverPt!.cvy).toBeCloseTo(120, 6);

    // 离开安全区（下方 16px）后翻转到下方
    moveSvgTo(h.current, 200, 130);
    act(() => {
      clock.flushOne();
    });
    expect(h.current.tipPos!.above).toBe(false);
    expect(h.current.tipPos!.top).toBe(expectedTop(false, 130));
    expect(h.current.hoverPt!.cvy).toBeCloseTo(130, 6);
  });
});

describe("useCurveHover 退场与清理", () => {
  it("从未悬停直接离开：保持无悬停点，不进入退场", () => {
    const h = mountCurve();
    act(() => h.current.onMouseLeave());
    expect(h.current.hoverPt).toBeNull();
    expect(h.current.tipLeaving).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("离开后进入退场并保留最后落点，150ms 后清空", () => {
    const h = mountCurve();
    moveSvgTo(h.current, 200, 110);
    act(() => {
      clock.flushOne();
    });
    const shown = h.current.hoverPt!;
    const shownPos = h.current.tipPos!;
    act(() => h.current.onMouseLeave());
    expect(h.current.tipLeaving).toBe(true);
    // 退场期间沿用最后一帧的落点与位置
    expect(h.current.hoverPt).toBe(shown);
    expect(h.current.tipPos).toEqual(shownPos);
    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(h.current.tipLeaving).toBe(true);
    expect(h.current.hoverPt).toBe(shown);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(h.current.tipLeaving).toBe(false);
    expect(h.current.hoverPt).toBeNull();
    expect(h.current.tipPos).toBeNull();
  });

  it("退场中再次移入：取消退场定时器，新落点不会被旧定时器清掉", () => {
    const h = mountCurve();
    moveSvgTo(h.current, 200, 110);
    act(() => {
      clock.flushOne();
    });
    act(() => h.current.onMouseLeave());
    expect(h.current.tipLeaving).toBe(true);
    moveSvgTo(h.current, 80, 70);
    act(() => {
      clock.flushOne();
    });
    expect(h.current.tipLeaving).toBe(false);
    expect(h.current.hoverPt!.cvx).toBeCloseTo(80, 6);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(h.current.hoverPt).not.toBeNull();
    expect(h.current.hoverPt!.cvx).toBeCloseTo(80, 6);
    expect(h.current.tipLeaving).toBe(false);
  });

  it("离开时丢弃尚未成帧的移动，不把移出后的旧坐标渲染出来", () => {
    const h = mountCurve();
    moveSvgTo(h.current, 200, 110);
    act(() => {
      clock.flushOne();
    });
    const shown = h.current.hoverPt!;
    moveSvgTo(h.current, 40, 200);
    // 移出前同时挂着待采集帧与跟随动画帧
    expect(clock.pending()).toBe(2);
    act(() => h.current.onMouseLeave());
    // 只取消待采集的移动帧，跟随动画帧留到退场结束后的清理分支处理
    expect(clock.cancelledIds.length).toBe(1);
    expect(clock.pending()).toBe(1);
    act(() => {
      clock.flush();
    });
    expect(h.current.tipLeaving).toBe(true);
    expect(h.current.hoverPt).toBe(shown);
  });

  it("卸载时取消跟随帧并清掉退场定时器，之后没有回调再执行", () => {
    const clearSpy = vi.spyOn(window, "clearTimeout");
    const h = mountCurve();
    moveSvgTo(h.current, 200, 110);
    act(() => {
      clock.flushOne();
    });
    // 悬停后跟随动画留有一个未决帧
    expect(clock.pending()).toBe(1);
    act(() => h.current.onMouseLeave());
    expect(vi.getTimerCount()).toBe(1);
    clearSpy.mockClear();
    h.unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(clearSpy).toHaveBeenCalled();
    expect(clock.cancelledIds.length).toBeGreaterThanOrEqual(1);
    expect(clock.pending()).toBe(0);
    // 卸载后推进全部计时器与帧，视图状态保持卸载前的快照
    act(() => {
      vi.advanceTimersByTime(1000);
      clock.flush();
    });
    expect(h.current.hoverPt!.cvx).toBeCloseTo(200, 6);
    expect(h.current.tipLeaving).toBe(true);
  });
});
