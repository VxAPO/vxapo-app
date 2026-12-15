// @vitest-environment jsdom
// useDragSort 测试：移动阈值、悬浮层合帧与边界夹取、槽位进入消抖后的布局让位、
// 松手只提交已生效槽位、Escape 与 pointercancel 取消、卸载时清理监听与定时器。
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANIM_SETTLE_BUFFER_MS,
  ENTER_DEBOUNCE_MS,
  FLY_TOTAL_MS,
  LAYOUT_ANIM_MS,
  LAYOUT_EASE,
} from "../lib/dragSortTypes";
import { useDragSort } from "./useDragSort";
import {
  installFakeTimers,
  installFrameClock,
  makeRect,
  mountHook,
  rectOf,
  unmountAllHooks,
} from "./testUtils";

type DragApi = ReturnType<typeof useDragSort>;

const CONTENT = { left: 0, top: 0, width: 1000, height: 700 };
const CARD_W = 200;
const CARD_H = 100;
/** 两行两列网格：a/b 在首行，c/d 在次行，列距 220，行距 120。 */
const SLOTS: Record<string, { left: number; top: number }> = {
  a: { left: 10, top: 10 },
  b: { left: 230, top: 10 },
  c: { left: 10, top: 130 },
  d: { left: 230, top: 130 },
};
const SETTLE_WAIT_MS = LAYOUT_ANIM_MS + ANIM_SETTLE_BUFFER_MS;

function pointer(type: string, x: number, y: number) {
  act(() => {
    window.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0 }));
  });
}

let clock: ReturnType<typeof installFrameClock>;

beforeEach(() => {
  installFakeTimers();
  clock = installFrameClock();
});

afterEach(() => {
  unmountAllHooks();
  document.body.innerHTML = "";
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mountDrag(over: Partial<Parameters<typeof useDragSort>[0]> = {}) {
  const content = document.createElement("div");
  content.className = "content";
  document.body.appendChild(content);
  const stage = document.createElement("div");
  stage.className = "view-stage is-active";
  content.appendChild(stage);
  const cards: Record<string, HTMLDivElement> = {};
  for (const key of Object.keys(SLOTS)) {
    const el = document.createElement("div");
    el.dataset.dndId = key;
    el.dataset.dndGroup = "bands";
    el.innerHTML = `<span class="label">${key}</span>`;
    const slot = SLOTS[key];
    rectOf(el, makeRect(slot.left, slot.top, CARD_W, CARD_H));
    stage.appendChild(el);
    cards[key] = el;
  }
  rectOf(content, makeRect(CONTENT.left, CONTENT.top, CONTENT.width, CONTENT.height));
  rectOf(stage, makeRect(CONTENT.left, CONTENT.top, CONTENT.width, CONTENT.height));

  const markDirty = vi.fn();
  const commitOrder = vi.fn();
  const overlayContent = vi.fn((key: string, num: number): ReactNode => (
    <span data-testid="overlay-content">{`${key}:${num}`}</span>
  ));
  const h = mountHook(
    () => useDragSort({ group: "bands", markDirty, commitOrder, overlayContent, ...over }),
    (api: DragApi) => <div ref={api.overlayRef} data-testid="overlay" />,
  );
  const overlay = h.container.querySelector<HTMLDivElement>("[data-testid='overlay']")!;
  rectOf(overlay, makeRect(SLOTS.a.left, SLOTS.a.top, CARD_W, CARD_H));
  return { h, cards, overlay, markDirty, commitOrder, overlayContent };
}

/** 把指针移到槽位中心并推进一帧，使命中按最新卡片中心结算。 */
function moveToSlot(slot: (typeof SLOTS)[string], flush = true) {
  pointer("pointermove", slot.left + CARD_W / 2, slot.top + CARD_H / 2);
  if (flush) act(() => clock.flushOne());
}

describe("useDragSort 初始状态与移动阈值", () => {
  it("初始无拖拽状态；位移小于 4px 的按下与抬起不提交顺序、不标记脏", () => {
    const { h, cards, overlay, markDirty, commitOrder } = mountDrag();
    expect(h.current.activeKey).toBeNull();
    expect(h.current.dragSize).toBeNull();
    expect(h.current.overlayNum).toBe(0);
    expect(h.current.fly).toBeNull();

    const removeSpy = vi.spyOn(window, "removeEventListener");
    act(() => h.current.startDrag("a", 110, 60));
    pointer("pointermove", 112, 61);
    expect(clock.scheduled).toBe(0);
    expect(h.current.activeKey).toBeNull();
    expect(overlay.style.transform).toBe("");

    pointer("pointerup", 112, 61);
    expect(commitOrder).not.toHaveBeenCalled();
    expect(markDirty).not.toHaveBeenCalled();
    expect(h.current.activeKey).toBeNull();
    expect(h.current.dragSize).toBeNull();
    expect(cards.a.style.transform).toBe("none");
    expect(h.current.overlayNum).toBe(0);
    expect(removeSpy).toHaveBeenCalledWith("pointermove", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("pointerup", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("pointercancel", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("scroll", expect.any(Function), true);

    // 抬起后监听器全部解绑：后续移动与松开时选中态与提交记录保持为空。
    pointer("pointermove", 345, 62);
    pointer("pointerup", 345, 62);
    act(() => clock.flush());
    act(() => vi.advanceTimersByTime(2000));
    expect(commitOrder).not.toHaveBeenCalled();
    expect(h.current.activeKey).toBeNull();
  });
});

describe("useDragSort 进入拖拽与悬浮层", () => {
  it("越过 4px 进入拖拽：记录拖拽卡片与尺寸，悬浮层按增量取整并在同帧只结算最后一次移动", () => {
    const { h, overlay, overlayContent } = mountDrag();
    act(() => h.current.startDrag("a", 110, 60));
    pointer("pointermove", 345, 62);
    expect(h.current.activeKey).toBe("a");
    expect(h.current.dragSize).toEqual({ width: CARD_W, height: CARD_H });
    expect(h.current.overlayNum).toBe(1);
    // 原卡片位置 (10,10) 加位移增量 (235,2)：悬浮层立即跟随。
    expect(overlay.style.transform).toBe("translate(245px, 12px)");
    expect(clock.scheduled).toBe(1);

    // 同一帧内再次移动：沿用未决帧，只采用最后坐标。
    pointer("pointermove", 1000, 300);
    expect(clock.scheduled).toBe(1);
    expect(overlay.style.transform).toBe("translate(245px, 12px)");
    act(() => clock.flushOne());
    // 原卡片 (10,10) 加增量 (890,240) 得 (900,250)，横向夹进内容区右侧内缩 8px 后为 792。
    expect(overlay.style.transform).toBe("translate(792px, 250px)");
    expect(overlayContent).not.toHaveBeenCalled();
  });

  it("拖出内容区边界：悬浮层夹在内容区内缩范围内，向上越界停在顶边", () => {
    const { h, overlay } = mountDrag();
    act(() => h.current.startDrag("a", 110, 60));
    pointer("pointermove", 3000, -1000);
    act(() => clock.flushOne());
    expect(overlay.style.transform).toBe("translate(792px, 8px)");
    expect(h.current.activeKey).toBe("a");
  });
});

describe("useDragSort 槽位消抖与落地提交", () => {
  it("进入 b 槽位消抖 500ms 后才应用让位布局，松手等布局动画走完再提交顺序", () => {
    const { h, cards, overlay, markDirty, commitOrder, overlayContent } = mountDrag();
    act(() => h.current.startDrag("a", 110, 60));
    moveToSlot(SLOTS.b);
    const trans = `transform ${LAYOUT_ANIM_MS}ms ${LAYOUT_EASE}`;

    act(() => vi.advanceTimersByTime(ENTER_DEBOUNCE_MS - 1));
    expect(cards.b.style.transition).toBe("");
    expect(cards.b.style.transform).toBe("none");
    expect(h.current.overlayNum).toBe(1);

    act(() => vi.advanceTimersByTime(1));
    expect(cards.b.style.transition).toBe(trans);
    expect(cards.b.style.transform).toBe("translate(-220px, 0px)");
    expect(cards.a.style.transition).toBe(trans);
    expect(cards.a.style.transform).toBe("translate(220px, 0px)");
    expect(cards.c.style.transform).toBe("none");
    expect(cards.d.style.transform).toBe("none");
    expect(h.current.overlayNum).toBe(2);

    // 重排提交后卡片落到目标槽位：jsdom 没有布局，由提交回调更新卡片的几何。
    commitOrder.mockImplementationOnce((_key: string, target: number) => {
      const slot = SLOTS[Object.keys(SLOTS)[target]];
      rectOf(cards.a, makeRect(slot.left, slot.top, CARD_W, CARD_H));
    });

    // 松手时布局动画还差 400ms 与 80ms 缓冲，落地前不提交。
    pointer("pointerup", 340, 60);
    act(() => vi.advanceTimersByTime(SETTLE_WAIT_MS - 1));
    expect(commitOrder).not.toHaveBeenCalled();
    expect(markDirty).not.toHaveBeenCalled();
    expect(h.current.activeKey).toBe("a");

    act(() => vi.advanceTimersByTime(1));
    expect(markDirty).toHaveBeenCalledTimes(1);
    expect(commitOrder).toHaveBeenCalledTimes(1);
    expect(commitOrder).toHaveBeenCalledWith("a", 1);
    expect(overlayContent).toHaveBeenCalledWith("a", 2);
    const fly = h.current.fly!;
    expect(fly).not.toBeNull();
    expect(fly.key).toBe("a");
    expect(h.current.activeKey).toBeNull();
    expect(h.current.dragSize).toBeNull();
    // 飞行副本期间原卡片隐藏内容；副本挂载在滚动内容坐标系，内容区左上角与滚动宿主同原点。
    expect(cards.a.getAttribute("data-fly-hidden")).toBe("1");
    expect(fly.from).toEqual({ left: 10, top: 10, width: CARD_W, height: CARD_H });
    expect(fly.to).toEqual({ left: 230, top: 10, width: CARD_W, height: CARD_H });
    // 悬浮层停在最后的指针位置：抓取增量 (220,0) 加到原卡片 (10,10) 得 (230,10)。
    expect(overlay.style.transform).toBe("translate(230px, 10px)");

    act(() => vi.advanceTimersByTime(FLY_TOTAL_MS - 1));
    expect(h.current.fly).not.toBeNull();
    expect(cards.a.getAttribute("data-fly-hidden")).toBe("1");
    act(() => vi.advanceTimersByTime(1));
    expect(h.current.fly).toBeNull();
    expect(cards.a.hasAttribute("data-fly-hidden")).toBe(false);
    // 提交落在布局动画结束之后，整个落地过程只提交一次。
    expect(commitOrder).toHaveBeenCalledTimes(1);
    expect(markDirty).toHaveBeenCalledTimes(1);
  });

  it("消抖期间移到 d 后立刻松手：提交已生效的 b 槽位，未生效的 d 槽位不提交", () => {
    const { h, cards, markDirty, commitOrder } = mountDrag();
    act(() => h.current.startDrag("a", 110, 60));
    moveToSlot(SLOTS.b);
    act(() => vi.advanceTimersByTime(ENTER_DEBOUNCE_MS));
    expect(h.current.overlayNum).toBe(2);

    // 移到 d 只排了新的消抖定时器，尚未应用布局。
    moveToSlot(SLOTS.d);
    act(() => vi.advanceTimersByTime(ENTER_DEBOUNCE_MS - 1));
    expect(cards.d.style.transition).toBe("");
    expect(cards.d.style.transform).toBe("none");
    expect(h.current.overlayNum).toBe(2);

    pointer("pointerup", SLOTS.d.left + CARD_W / 2, SLOTS.d.top + CARD_H / 2);
    act(() => vi.advanceTimersByTime(SETTLE_WAIT_MS));
    expect(markDirty).toHaveBeenCalledTimes(1);
    expect(commitOrder).toHaveBeenCalledTimes(1);
    expect(commitOrder).toHaveBeenCalledWith("a", 1);
    // 松手后待生效的 d 槽位定时器已清掉：d 保持原位样式，后续时间推进没有新的布局。
    expect(cards.d.style.transform).toBe("none");
    act(() => vi.advanceTimersByTime(2000));
    expect(commitOrder).toHaveBeenCalledTimes(1);
  });
});

describe("useDragSort 取消与卸载清理", () => {
  it("拖拽中按 Escape：还原卡片样式并复位状态，不提交顺序", () => {
    const { h, cards, markDirty, commitOrder } = mountDrag();
    act(() => h.current.startDrag("a", 110, 60));
    moveToSlot(SLOTS.b);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(h.current.activeKey).toBeNull();
    expect(h.current.dragSize).toBeNull();
    expect(h.current.fly).toBeNull();
    expect(cards.a.style.transform).toBe("none");
    expect(cards.a.style.transition).toBe("");
    expect(markDirty).not.toHaveBeenCalled();
    expect(commitOrder).not.toHaveBeenCalled();
    // 取消后待生效的消抖定时器与后续事件都失效。
    pointer("pointermove", 340, 190);
    pointer("pointerup", 340, 190);
    act(() => vi.advanceTimersByTime(2000));
    act(() => clock.flush());
    expect(commitOrder).not.toHaveBeenCalled();
    expect(cards.b.style.transform).toBe("none");
  });

  it("拖拽中收到 pointercancel：还原卡片并移除监听，随后时间推进无提交", () => {
    const { h, cards, markDirty, commitOrder } = mountDrag();
    const removeSpy = vi.spyOn(window, "removeEventListener");
    act(() => h.current.startDrag("a", 110, 60));
    moveToSlot(SLOTS.b);
    pointer("pointercancel", 340, 60);
    expect(h.current.activeKey).toBeNull();
    expect(h.current.dragSize).toBeNull();
    expect(cards.a.style.transform).toBe("none");
    expect(removeSpy).toHaveBeenCalledWith("pointermove", expect.any(Function));
    act(() => vi.advanceTimersByTime(3000));
    act(() => clock.flush());
    expect(markDirty).not.toHaveBeenCalled();
    expect(commitOrder).not.toHaveBeenCalled();
  });

  it("拖拽已进入且挂着未决帧与消抖定时器时卸载：移除全部监听并取消帧与定时器", () => {
    const { h, cards, markDirty, commitOrder } = mountDrag();
    act(() => h.current.startDrag("a", 110, 60));
    moveToSlot(SLOTS.b);
    // 再移一次，留下待结算的 rAF 与待生效的槽位消抖定时器。
    pointer("pointermove", 340, 140);
    expect(clock.pending()).toBe(1);
    expect(vi.getTimerCount()).toBeGreaterThanOrEqual(1);
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const clearSpy = vi.spyOn(window, "clearTimeout");
    const cancelledBefore = clock.cancelledIds.length;

    h.unmount();
    expect(removeSpy).toHaveBeenCalledWith("pointermove", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("pointerup", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("pointercancel", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("scroll", expect.any(Function), true);
    expect(removeSpy).toHaveBeenCalledWith("keydown", expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith("blur", expect.any(Function));
    expect(clock.cancelledIds.length).toBeGreaterThan(cancelledBefore);
    expect(clock.pending()).toBe(0);
    expect(clearSpy).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    // 卸载即还原卡片内联样式。
    expect(cards.a.style.transform).toBe("none");
    expect(cards.a.style.transition).toBe("");

    act(() => {
      vi.advanceTimersByTime(3000);
      clock.flush();
    });
    expect(markDirty).not.toHaveBeenCalled();
    expect(commitOrder).not.toHaveBeenCalled();
    expect(cards.b.style.transform).toBe("none");
  });
});