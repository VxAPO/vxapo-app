// @vitest-environment jsdom
// useViewAnimation 测试：视图切换时序、收窄与变形分支、双回调收尾、
// 快速连切时定时器的令牌隔离与卸载清理。
import { act, createRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block, EffectItem } from "../lib/model";
import { useSelectionStore } from "../stores/selectionStore";
import { VIEW_COLLAPSE_MS, VIEW_SLIDE_MS } from "../lib/viewMotion";
import { useViewAnimation } from "./useViewAnimation";
import { installFakeTimers, makeRect, mountHook, rectOf, sizeOf, unmountAllHooks } from "./testUtils";

interface BodyRig {
  body: HTMLDivElement;
  stackH: number;
  stageH: number;
}

/** 真实子节点配齐 hook 用 querySelector 找的舞台与栈，矩形与滚动尺寸由夹具给出。 */
function makeBody(init: { scrollHeight: number; clientHeight: number; stackH: number; stageH: number }): BodyRig {
  const body = document.createElement("div");
  const stack = document.createElement("div");
  stack.className = "view-stack";
  const stage = document.createElement("div");
  stage.className = "view-stage is-active";
  body.append(stack, stage);
  document.body.appendChild(body);
  const rig: BodyRig = { body, stackH: init.stackH, stageH: init.stageH };
  sizeOf(body, { scrollHeight: init.scrollHeight, clientHeight: init.clientHeight, scrollTop: 0 });
  rectOf(body, makeRect(0, 0, 1000, init.clientHeight));
  rectOf(stack, () => makeRect(0, 0, 1000, rig.stackH));
  rectOf(stage, () => makeRect(0, 0, 1000, rig.stageH));
  return rig;
}

function mountAnim(rig: BodyRig) {
  const bodyRef = createRef<HTMLDivElement>();
  bodyRef.current = rig.body;
  const setBlocks = vi.fn() as unknown as Dispatch<SetStateAction<Block[]>>;
  const setEffects = vi.fn() as unknown as Dispatch<SetStateAction<EffectItem[]>>;
  const h = mountHook(() =>
    useViewAnimation({
      bodyRef,
      blocks: [],
      effects: [],
      setBlocks,
      setEffects,
      channelNames: ["L"],
      markDirty: vi.fn(),
      removeBlock: vi.fn(),
      removeGroup: vi.fn(),
      patchBlock: vi.fn(),
      patchBand: vi.fn(),
      toggleEffect: vi.fn(),
      removeEffect: vi.fn(),
      patchEffectSemantic: vi.fn(),
      patchEffectParam: vi.fn(),
    }),
  );
  return h;
}

/** 推进假时钟并把回调里排的后续定时器一并纳入本次推进范围。 */
function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const store = useSelectionStore.getState();
let cancelSpy: ReturnType<typeof vi.spyOn>;
let bumpSpy: ReturnType<typeof vi.spyOn>;
const rigs: BodyRig[] = [];

function rigOf(init: Parameters<typeof makeBody>[0]) {
  const rig = makeBody(init);
  rigs.push(rig);
  return rig;
}

beforeEach(() => {
  installFakeTimers();
  cancelSpy = vi.spyOn(store, "cancelToolbarAnim");
  bumpSpy = vi.spyOn(store, "bumpSelGeomTick");
});

afterEach(() => {
  unmountAllHooks();
  for (const rig of rigs.splice(0)) rig.body.remove();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LOCKED_OLD = { scrollHeight: 1000, clientHeight: 600, stackH: 900, stageH: 500 };

describe("useViewAnimation 视图切换", () => {
  it("切到当前视图：状态与定时器保持不变，不启动动画", () => {
    const rig = rigOf(LOCKED_OLD);
    const h = mountAnim(rig);
    expect(h.current.view).toBe("preset");
    expect(h.current.hiddenStage).toBe("advanced");
    const timersBefore = vi.getTimerCount();
    act(() => h.current.switchView("preset"));
    expect(h.current.view).toBe("preset");
    expect(h.current.viewAnimating).toBe(false);
    expect(h.current.toolbarHidden).toBe(false);
    expect(h.current.viewTransitionH).toBeNull();
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(timersBefore);
  });

  it("切到高级视图：旧内容可滚动时锁高并收窄，320ms 启动收窄，1200ms 兜底收尾", () => {
    const rig = rigOf(LOCKED_OLD);
    const h = mountAnim(rig);
    act(() => h.current.switchView("advanced"));
    expect(h.current.view).toBe("advanced");
    expect(h.current.segDir).toBe("right");
    expect(h.current.hiddenStage).toBeNull();
    expect(h.current.viewAnimating).toBe(true);
    expect(h.current.toolbarHidden).toBe(true);
    expect(h.current.viewTransitionH).toBe(900);
    expect(h.current.viewCollapsing).toBe(false);
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    advance(VIEW_SLIDE_MS - 1);
    expect(h.current.viewCollapsing).toBe(false);
    expect(h.current.viewTransitionH).toBe(900);
    advance(1);
    // 旧高 900 收到新自然高度 500：差值 400px，收窄时长取上限 800ms。
    expect(h.current.viewCollapsing).toBe(true);
    expect(h.current.viewTransitionH).toBe(500);
    expect(h.current.viewCollapseMs).toBe(VIEW_COLLAPSE_MS);
    expect(h.current.viewAnimating).toBe(true);

    advance(800);
    expect(h.current.viewCollapsing).toBe(false);
    expect(h.current.viewTransitionH).toBeNull();
    expect(h.current.viewAnimating).toBe(true);

    advance(80);
    expect(h.current.viewAnimating).toBe(false);
    expect(bumpSpy).toHaveBeenCalledTimes(1);
    expect(h.current.toolbarHidden).toBe(true);
    advance(1);
    expect(h.current.toolbarHidden).toBe(false);
  });

  it("进场与退场回调都到达即收尾，工具栏在随后的零延时定时器恢复显示", () => {
    const rig = rigOf(LOCKED_OLD);
    const h = mountAnim(rig);
    act(() => h.current.switchView("advanced"));
    act(() => h.current.handleStageAnimationComplete("advanced"));
    // 只有进场完成，退场未完成，动画仍在进行。
    expect(h.current.viewAnimating).toBe(true);
    expect(bumpSpy).not.toHaveBeenCalled();

    act(() => h.current.handleStageAnimationComplete("preset"));
    expect(h.current.viewAnimating).toBe(false);
    expect(bumpSpy).toHaveBeenCalledTimes(1);
    expect(h.current.hiddenStage).toBe("preset");
    expect(h.current.toolbarHidden).toBe(true);
    advance(1);
    expect(h.current.toolbarHidden).toBe(false);

    // 兜底 1200ms 定时器已被清掉，迟到的时间推进不会重复收尾。
    advance(2000);
    expect(h.current.viewAnimating).toBe(false);
    expect(bumpSpy).toHaveBeenCalledTimes(1);
  });

  it("快速连切：首段定时器在第二段启动时清掉，不提前关闭第二段动画", () => {
    const rig = rigOf(LOCKED_OLD);
    const h = mountAnim(rig);
    act(() => h.current.switchView("advanced"));
    advance(100);
    act(() => h.current.switchView("preset"));
    expect(h.current.view).toBe("preset");
    expect(h.current.segDir).toBe("left");
    expect(h.current.viewAnimating).toBe(true);

    // 距首段启动 400ms（超过首段 320ms），距第二段启动只有 300ms。
    advance(300);
    expect(h.current.viewAnimating).toBe(true);
    expect(h.current.viewCollapsing).toBe(false);
    advance(20);
    // 第二段在自身 320ms 处启动收窄。
    expect(h.current.viewCollapsing).toBe(true);

    // 距首段启动 1200ms（首段兜底到期），距第二段启动 1100ms。
    advance(780);
    expect(h.current.viewAnimating).toBe(true);
    expect(h.current.viewCollapsing).toBe(true);
    advance(100);
    // 第二段在自身 1200ms 处兜底收尾。
    expect(h.current.viewAnimating).toBe(false);
    expect(bumpSpy).toHaveBeenCalledTimes(1);
  });
});

describe("useViewAnimation 高度收窄与滚动条变形", () => {
  it("旧内容不可滚动：跳过锁高与收窄，平移结束后兜底收尾", () => {
    const rig = rigOf({ scrollHeight: 600, clientHeight: 600, stackH: 400, stageH: 300 });
    const h = mountAnim(rig);
    act(() => h.current.switchView("advanced"));
    expect(h.current.viewTransitionH).toBeNull();
    expect(h.current.viewCollapsing).toBe(false);
    advance(VIEW_SLIDE_MS);
    expect(h.current.viewCollapsing).toBe(false);
    expect(h.current.viewTransitionH).toBeNull();
    expect(h.current.viewCollapseMs).toBe(VIEW_COLLAPSE_MS);
    advance(1200 - VIEW_SLIDE_MS);
    expect(h.current.viewAnimating).toBe(false);
  });

  it("高度差小于 4px：启动收窄时直接对齐，不进入收窄态", () => {
    const rig = rigOf({ scrollHeight: 1000, clientHeight: 600, stackH: 500, stageH: 498 });
    const h = mountAnim(rig);
    act(() => h.current.switchView("advanced"));
    expect(h.current.viewTransitionH).toBe(500);
    advance(VIEW_SLIDE_MS);
    expect(h.current.viewCollapsing).toBe(false);
    expect(h.current.viewTransitionH).toBeNull();
    expect(h.current.viewCollapseMs).toBe(VIEW_COLLAPSE_MS);
    expect(h.current.viewAnimating).toBe(true);
  });

  it("新视图变高：下发滚动条变形指令，时长按高度差缩放并在到期后撤回", () => {
    const rig = rigOf({ scrollHeight: 1000, clientHeight: 600, stackH: 700, stageH: 900 });
    const h = mountAnim(rig);
    act(() => h.current.switchView("advanced"));
    // 增长 200px：按 2ms/px 得 400ms 变形。
    expect(h.current.viewMorph).not.toBeNull();
    expect(h.current.viewMorph!.ms).toBe(400);
    advance(320);
    // 变高方向在收窄分支直接对齐。
    expect(h.current.viewCollapsing).toBe(false);
    expect(h.current.viewTransitionH).toBeNull();
    advance(400 + 250 - 320 - 1);
    expect(h.current.viewMorph).not.toBeNull();
    advance(1);
    expect(h.current.viewMorph).toBeNull();
  });

  it("新视图没有变高：不派发滚动条变形指令", () => {
    const rig = rigOf({ scrollHeight: 1000, clientHeight: 600, stackH: 700, stageH: 695 });
    const h = mountAnim(rig);
    act(() => h.current.switchView("advanced"));
    expect(h.current.viewMorph).toBeNull();
  });
});

describe("useViewAnimation 卸载清理", () => {
  it("动画与首屏预热期间卸载：全部定时器清空，时间推进后视图状态保持冻结", () => {
    const rig = rigOf(LOCKED_OLD);
    const h = mountAnim(rig);
    act(() => h.current.switchView("advanced"));
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    const clearSpy = vi.spyOn(window, "clearTimeout");
    const snapshot = { view: h.current.view, animating: h.current.viewAnimating, hidden: h.current.toolbarHidden };
    h.unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(clearSpy).toHaveBeenCalled();
    advance(5000);
    expect(h.current.view).toBe(snapshot.view);
    expect(h.current.viewAnimating).toBe(snapshot.animating);
    expect(h.current.toolbarHidden).toBe(snapshot.hidden);
    expect(bumpSpy).not.toHaveBeenCalled();
  });
});
