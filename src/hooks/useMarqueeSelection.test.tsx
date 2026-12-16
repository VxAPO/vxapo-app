// @vitest-environment jsdom
// useMarqueeSelection 测试：指针启动与内容坐标换算、实时框选合帧与节流提交、
// 抬手最终结算、已有选中时工具栏目标跟新、删除/复制选中卡片与卸载清理。
import { act, type Dispatch, type SetStateAction } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../lib/model";
import { channelLabel } from "../lib/channels";
import { t } from "../lib/i18n/core";
import { useMarqueeSelection } from "./useMarqueeSelection";
import {
  installFakeTimers,
  installFrameClock,
  makeRect,
  mountHook,
  rectOf,
  sizeOf,
  unmountAllHooks,
} from "./testUtils";

type MarqueeApi = ReturnType<typeof useMarqueeSelection>;

const BODY = { left: 0, top: 0, width: 1000, height: 800 };
const CARD_W = 150;
const CARD_H = 80;
/** 卡片在内容坐标系（body 左上角）中的槽位：a/b 首行并排，c 左下，d 右上。 */
const SLOTS: Record<string, { left: number; top: number }> = {
  a: { left: 100, top: 100 },
  b: { left: 300, top: 100 },
  c: { left: 100, top: 260 },
  d: { left: 500, top: 100 },
};
const BLOCKS: Block[] = [
  { id: "a", enabled: true, bands: [{ fc: 1000, gain_db: 0, q: 1 }] },
  { id: "b", enabled: true, bands: [{ fc: 2000, gain_db: 3, q: 1 }] },
  { id: "c", enabled: true, bands: [{ fc: 4000, gain_db: -3, q: 1 }] },
  { id: "d", enabled: true, bands: [{ fc: 8000, gain_db: 1, q: 1 }] },
];

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let clock: ReturnType<typeof installFrameClock>;

beforeEach(() => {
  installFakeTimers();
  clock = installFrameClock();
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() => {
  unmountAllHooks();
  document.body.innerHTML = "";
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface RigOptions {
  blocks?: Block[];
  channelOn?: boolean;
  channelBandCounts?: Record<string, number>;
  viewAnimating?: boolean;
}

function mountMarquee(over: RigOptions = {}) {
  const body = document.createElement("div");
  document.body.appendChild(body);
  rectOf(body, makeRect(BODY.left, BODY.top, BODY.width, BODY.height));
  sizeOf(body, {
    scrollHeight: BODY.height,
    clientHeight: 600,
    clientWidth: BODY.width,
    scrollTop: 0,
    scrollLeft: 0,
  });
  const stage = document.createElement("div");
  stage.dataset.view = "preset";
  body.appendChild(stage);
  const blank = document.createElement("div");
  blank.className = "blank-area";
  stage.appendChild(blank);
  const cards: Record<string, HTMLDivElement> = {};
  for (const key of Object.keys(SLOTS)) {
    const el = document.createElement("div");
    el.dataset.dndId = key;
    el.dataset.dndGroup = "bands";
    const slot = SLOTS[key];
    rectOf(el, makeRect(slot.left, slot.top, CARD_W, CARD_H));
    stage.appendChild(el);
    cards[key] = el;
  }

  const blocks = over.blocks ?? BLOCKS;
  const setBlocksSpy = vi.fn();
  const markDirty = vi.fn();
  const notify = vi.fn();
  const setActiveChannel = vi.fn();
  const viewAnimatingRef = { current: over.viewAnimating ?? false };
  const viewRef = { current: "preset" as const };
  const bodyRef = { current: body as HTMLDivElement | null };
  const h = mountHook(
    () =>
      useMarqueeSelection({
        bodyRef,
        viewAnimatingRef,
        viewRef,
        blocks,
        setBlocks: setBlocksSpy as unknown as Dispatch<SetStateAction<Block[]>>,
        markDirty,
        channelOn: over.channelOn ?? false,
        channelBandCounts: over.channelBandCounts ?? {},
        notify,
        setActiveChannel,
        toolbarHidden: false,
      }),
    (api: MarqueeApi) => (
      <>
        <div ref={api.toolbarElRef} data-testid="toolbar" />
        {api.marquee && (
          <div ref={api.marqueeBoxRef} data-testid="marquee" />
        )}
      </>
    ),
  );
  const toolbar = h.container.querySelector<HTMLDivElement>("[data-testid='toolbar']")!;
  rectOf(toolbar, makeRect(0, 0, 280, 64));
  return {
    h,
    body,
    blank,
    cards,
    setBlocks: setBlocksSpy,
    markDirty,
    notify,
    setActiveChannel,
    viewAnimatingRef,
    toolbar,
  };
}

function down(api: MarqueeApi, target: Element, x: number, y: number, button = 0) {
  const capture = vi.fn();
  act(() => {
    api.onBodyPointerDown({
      button,
      pointerId: 1,
      target,
      clientX: x,
      clientY: y,
      currentTarget: { setPointerCapture: capture },
    } as unknown as Parameters<MarqueeApi["onBodyPointerDown"]>[0]);
  });
  return capture;
}

function move(api: MarqueeApi, x: number, y: number) {
  act(() => {
    api.onBodyPointerMove({
      clientX: x,
      clientY: y,
    } as unknown as Parameters<MarqueeApi["onBodyPointerMove"]>[0]);
  });
}

function up(api: MarqueeApi) {
  act(() => api.onBodyPointerUp());
}

/** 推进假时钟（不触发手动帧），用于越过实时提交的 90ms 节流窗口。 */
function advanceTime(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

function flushFrame() {
  act(() => clock.flushOne());
}

/** 读取框选矩形 DOM 的内联样式（拖动期由 hook 直接写样式）。 */
function boxStyle(rig: ReturnType<typeof mountMarquee>) {
  const el = rig.h.current.marqueeBoxRef.current;
  expect(el).toBeTruthy();
  return {
    left: el!.style.left,
    top: el!.style.top,
    width: el!.style.width,
    height: el!.style.height,
  };
}

describe("useMarqueeSelection 启动与实时框选", () => {
  it("空白按下记录起点并捕获指针，左键之外的按键不启动框选", () => {
    const rig = mountMarquee();
    const capture = down(rig.h.current, rig.blank, 50, 50);
    expect(capture).toHaveBeenCalledWith(1);
    expect(rig.h.current.marquee).toEqual({ x1: 50, y1: 50, x2: 50, y2: 50 });
    const captureRight = down(rig.h.current, rig.blank, 60, 60, 2);
    expect(captureRight).not.toHaveBeenCalled();
    expect(rig.h.current.marquee).toEqual({ x1: 50, y1: 50, x2: 50, y2: 50 });
  });

  it("视图动画期间与可交互控件上按下都不启动框选", () => {
    const rigAnim = mountMarquee({ viewAnimating: true });
    down(rigAnim.h.current, rigAnim.blank, 50, 50);
    expect(rigAnim.h.current.marquee).toBeNull();
    rigAnim.h.unmount();

    const rigCard = mountMarquee();
    down(rigCard.h.current, rigCard.cards.a, 110, 110);
    expect(rigCard.h.current.marquee).toBeNull();
    down(rigCard.h.current, rigCard.blank, 50, 50);
    expect(rigCard.h.current.marquee).not.toBeNull();
  });

  it("拖动首帧同步高亮入框卡片，90ms 节流内的提交只改 DOM class；超时后写入 selectedIds", () => {
    const rig = mountMarquee();
    down(rig.h.current, rig.blank, 50, 50);
    move(rig.h.current, 400, 200);
    expect(clock.scheduled).toBe(1);
    // 首个 rAF 到期前端上无新框选矩形。
    expect(rig.h.current.marquee).toEqual({ x1: 50, y1: 50, x2: 50, y2: 50 });
    flushFrame();
    expect(boxStyle(rig)).toEqual({
      left: "50px",
      top: "50px",
      width: "350px",
      height: "150px",
    });
    expect(rig.cards.a.classList.contains("is-selected")).toBe(true);
    expect(rig.cards.b.classList.contains("is-selected")).toBe(true);
    expect(rig.cards.c.classList.contains("is-selected")).toBe(false);
    expect(rig.cards.d.classList.contains("is-selected")).toBe(false);
    // 距上次提交不足 90ms：状态集合保持空，实时高亮由 DOM class 承担。
    expect(rig.h.current.selectedIds).toEqual([]);

    advanceTime(100);
    move(rig.h.current, 401, 201);
    flushFrame();
    expect(rig.h.current.selectedIds).toEqual(["a", "b"]);
  });

  it("滚动容器偏移换算为内容坐标：起止点与命中都加上 scrollLeft/scrollTop", () => {
    const rig = mountMarquee();
    sizeOf(rig.body, { scrollLeft: 120, scrollTop: 80 });
    // 视口 (50,50) → 内容 (170,130)；视口 (250,150) → 内容 (370,230)。滚动后的卡片坐标随内容平移。
    for (const [key, slot] of Object.entries(SLOTS)) {
      rectOf(rig.cards[key], makeRect(slot.left - 120, slot.top - 80, CARD_W, CARD_H));
    }
    down(rig.h.current, rig.blank, 50, 50);
    expect(rig.h.current.marquee).toEqual({ x1: 170, y1: 130, x2: 170, y2: 130 });
    advanceTime(100);
    move(rig.h.current, 250, 150);
    flushFrame();
    expect(boxStyle(rig)).toEqual({
      left: "170px",
      top: "130px",
      width: "200px",
      height: "100px",
    });
    // 内容框 170..370 × 130..230 命中 a(100..250,100..180) 与 b(300..450,100..180)。
    expect(rig.h.current.selectedIds).toEqual(["a", "b"]);
  });
});

describe("useMarqueeSelection 抬手结算与点空白", () => {
  it("未成帧就抬手：取消待结算帧，按 pending 最终坐标提交命中集合", () => {
    const rig = mountMarquee();
    down(rig.h.current, rig.blank, 50, 50);
    move(rig.h.current, 400, 200);
    expect(clock.pending()).toBe(1);
    const cancelledBefore = clock.cancelledIds.length;
    up(rig.h.current);
    expect(clock.cancelledIds.length).toBe(cancelledBefore + 1);
    expect(rig.h.current.marquee).toBeNull();
    expect(rig.h.current.selectedIds).toEqual(["a", "b"]);
    expect(rig.cards.a.classList.contains("is-selected")).toBe(true);
    flushFrame();
    expect(rig.h.current.marquee).toBeNull();
    expect(rig.h.current.selectedIds).toEqual(["a", "b"]);
  });

  it("点空白抬手清空已有选中集，不留下框选矩形", () => {
    const rig = mountMarquee();
    down(rig.h.current, rig.blank, 50, 50);
    move(rig.h.current, 400, 200);
    flushFrame();
    up(rig.h.current);
    expect(rig.h.current.selectedIds).toEqual(["a", "b"]);

    down(rig.h.current, rig.blank, 700, 500);
    up(rig.h.current);
    expect(rig.h.current.marquee).toBeNull();
    expect(rig.h.current.selectedIds).toEqual([]);
  });

  it("小于 4px 的拖动按点空白处理，不选中任何卡片", () => {
    const rig = mountMarquee();
    down(rig.h.current, rig.blank, 50, 50);
    advanceTime(100);
    move(rig.h.current, 52, 52);
    flushFrame();
    expect(boxStyle(rig)).toEqual({
      left: "50px",
      top: "50px",
      width: "2px",
      height: "2px",
    });
    up(rig.h.current);
    expect(rig.h.current.selectedIds).toEqual([]);
    expect(rig.h.current.marquee).toBeNull();
  });
});

describe("useMarqueeSelection 工具栏目标与选中操作", () => {
  it("拖动前已有选中：实时命中防抖 50ms 后更新工具栏，抬手按最终命中集合再对齐目标", () => {
    const rig = mountMarquee();
    // 第一次框选只选中 c（内容框 60..300 × 240..360）。
    down(rig.h.current, rig.blank, 60, 240);
    move(rig.h.current, 300, 360);
    flushFrame();
    up(rig.h.current);
    expect(rig.h.current.selectedIds).toEqual(["c"]);
    act(() => {
      clock.flush();
    });
    expect(rig.h.current.toolbarTarget).toEqual({ x: 175, y: 350 });

    // 第二次框选只选中 a：拖动前已有工具栏，实时与抬手都推送目标。
    down(rig.h.current, rig.blank, 80, 80);
    advanceTime(100);
    move(rig.h.current, 280, 200);
    flushFrame();
    expect(rig.h.current.selectedIds).toEqual(["a"]);
    advanceTime(50);
    act(() => {
      clock.flush();
    });
    // 目标从 c 切到 a：选中的 a 在内容 (100..250, 100..180)，工具栏落到其下方居中。
    expect(rig.h.current.toolbarTarget).toEqual({ x: 175, y: 190 });
    up(rig.h.current);
    expect(rig.h.current.selectedIds).toEqual(["a"]);
    act(() => {
      clock.flush();
    });
    advanceTime(600);
    act(() => {
      clock.flush();
    });
    expect(rig.toolbar.style.transform).toBe("translate3d(175px, 190px, 0)");
  });

  it("deleteSelectedCards：过滤已选块、标记脏并清空选中集", () => {
    const rig = mountMarquee();
    down(rig.h.current, rig.blank, 50, 50);
    move(rig.h.current, 400, 200);
    flushFrame();
    up(rig.h.current);
    expect(rig.h.current.selectedIds).toEqual(["a", "b"]);

    act(() => rig.h.current.deleteSelectedCards());
    expect(rig.markDirty).toHaveBeenCalledTimes(1);
    expect(rig.setBlocks).toHaveBeenCalledTimes(1);
    const updater = rig.setBlocks.mock.calls[0][0] as (prev: Block[]) => Block[];
    expect(updater(BLOCKS).map((b) => b.id)).toEqual(["c", "d"]);
    expect(rig.h.current.selectedIds).toEqual([]);
  });

  it("copySelectedToChannel：目标声道剩余容量不足 31 段时提示且不复制", () => {
    const rig = mountMarquee({ channelOn: true, channelBandCounts: { R: 30 } });
    down(rig.h.current, rig.blank, 50, 50);
    move(rig.h.current, 400, 200);
    flushFrame();
    up(rig.h.current);
    expect(rig.h.current.selectedIds).toEqual(["a", "b"]);

    act(() => rig.h.current.copySelectedToChannel("R"));
    expect(rig.notify).toHaveBeenCalledWith(t("notify.copyLimit", { count: 2 }));
    expect(rig.setBlocks).not.toHaveBeenCalled();
    expect(rig.markDirty).not.toHaveBeenCalled();
    expect(rig.setActiveChannel).not.toHaveBeenCalled();
    expect(rig.h.current.selectedIds).toEqual(["a", "b"]);
  });

  it("copySelectedToChannel：容量足够时追加新 id 的副本并指派声道、清空选中集", () => {
    const rig = mountMarquee({ channelOn: true, channelBandCounts: { R: 2 } });
    down(rig.h.current, rig.blank, 50, 50);
    move(rig.h.current, 400, 200);
    flushFrame();
    up(rig.h.current);
    act(() => rig.h.current.setCopyOpen(true));
    expect(rig.h.current.copyOpen).toBe(true);

    act(() => rig.h.current.copySelectedToChannel("R"));
    expect(rig.setBlocks).toHaveBeenCalledTimes(1);
    const updater = rig.setBlocks.mock.calls[0][0] as (prev: Block[]) => Block[];
    const next = updater(BLOCKS);
    const copied = next.filter((b) => !["a", "b", "c", "d"].includes(b.id ?? ""));
    expect(copied).toHaveLength(2);
    expect(copied.map((b) => b.channel)).toEqual(["R", "R"]);
    expect(copied.map((b) => b.group)).toEqual([undefined, undefined]);
    expect(new Set(copied.map((b) => b.id)).size).toBe(2);
    expect(copied.map((b) => b.bands[0].fc)).toEqual([1000, 2000]);
    expect(rig.markDirty).toHaveBeenCalledTimes(1);
    expect(rig.setActiveChannel).toHaveBeenCalledWith("R");
    expect(rig.h.current.copyOpen).toBe(false);
    expect(rig.h.current.selectedIds).toEqual([]);
    expect(rig.notify).toHaveBeenCalledWith(
      t("notify.copied", { count: 2, ch: channelLabel("R") }),
    );
  });
});

describe("useMarqueeSelection 卸载清理", () => {
  it("框选拖动挂着待结算帧时卸载：取消该帧并移除 window 滚动监听", () => {
    const rig = mountMarquee();
    const removeSpy = vi.spyOn(window, "removeEventListener");
    down(rig.h.current, rig.blank, 50, 50);
    move(rig.h.current, 400, 200);
    expect(clock.pending()).toBeGreaterThanOrEqual(1);
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame");
    rig.h.unmount();
    expect(cancelSpy).toHaveBeenCalled();
    expect(removeSpy).toHaveBeenCalledWith("scroll", expect.any(Function), {
      capture: true,
    });
    const frozen = rig.h.current.selectedIds;
    act(() => {
      clock.flush();
      vi.advanceTimersByTime(1000);
    });
    expect(rig.h.current.selectedIds).toEqual(frozen);
    expect(rig.h.current.selectedIds).toEqual([]);
  });
});
