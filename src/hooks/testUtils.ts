// 测试公共桩：hook 挂载、几何矩形与手动帧时钟。
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 构造视口坐标矩形，jsdom 无布局，测试夹具统一经此提供几何。 */
export function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return new DOMRect(left, top, width, height);
}

interface Mounted {
  root: Root;
  container: HTMLDivElement;
  rerender: () => void;
}

const mounted: Mounted[] = [];

/**
 * 挂载一个只跑 hook 的宿主组件，返回最新一次渲染的返回值。
 * render 用于需要 DOM 引用的 hook（overlay、svg、tip）。
 */
export function mountHook<T>(useHook: () => T, render?: (api: T) => ReactNode) {
  let current!: T;
  function Harness() {
    const api = useHook();
    current = api;
    return render ? createElement(Fragment, null, render(api)) : null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const draw = () => act(() => root.render(createElement(Harness)));
  draw();
  const entry: Mounted = { root, container, rerender: draw };
  mounted.push(entry);
  return {
    container,
    get current() {
      return current;
    },
    /** 重新渲染宿主组件；宿主闭包读取的可变选项在调用前更新。 */
    rerender() {
      draw();
    },
    unmount() {
      const i = mounted.indexOf(entry);
      if (i >= 0) mounted.splice(i, 1);
      act(() => root.unmount());
      container.remove();
    },
  };
}

/** 在 afterEach 中卸掉全部宿主组件，卸载期清理断言在调用前完成。 */
export function unmountAllHooks() {
  while (mounted.length) {
    const entry = mounted.pop()!;
    act(() => entry.root.unmount());
    entry.container.remove();
  }
}

/** 只假定时器与 performance，帧回调由 installFrameClock 手动推进。 */
export function installFakeTimers() {
  vi.useFakeTimers({
    now: 0,
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"],
  });
}

export interface FrameClock {
  readonly scheduled: number;
  readonly cancelledIds: number[];
  pending(): number;
  /** 执行当前排队的一帧回调（本次新排的回调留到下一帧）。 */
  flushOne(): number;
  /** 最多连跑 maxFrames 帧，适合会自我续帧的动画。 */
  flush(maxFrames?: number): number;
}

/** 手动 requestAnimationFrame 队列：逐帧执行，能数出合帧次数与取消目标。 */
export function installFrameClock(): FrameClock {
  let nextId = 1;
  let scheduled = 0;
  const cancelledIds: number[] = [];
  const queue = new Map<number, FrameRequestCallback>();
  const raf = vi.fn((cb: FrameRequestCallback) => {
    const id = nextId++;
    queue.set(id, cb);
    scheduled++;
    return id;
  });
  const cancel = vi.fn((id: number) => {
    cancelledIds.push(id);
    queue.delete(id);
  });
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const flushOne = () => {
    const ids = [...queue.keys()];
    let ran = 0;
    for (const id of ids) {
      const cb = queue.get(id);
      if (!cb) continue;
      queue.delete(id);
      cb(performance.now());
      ran++;
    }
    return ran;
  };
  return {
    get scheduled() {
      return scheduled;
    },
    cancelledIds,
    pending: () => queue.size,
    flushOne,
    flush(maxFrames = 100) {
      let ran = 0;
      for (let i = 0; i < maxFrames && queue.size > 0; i++) ran += flushOne();
      return ran;
    },
  };
}

/** 给元素装一个可变的几何查询；同一元素多次调用会替换前一次的实现。 */
export function rectOf(el: Element, read: DOMRect | (() => DOMRect)) {
  const fn = typeof read === "function" ? read : () => read;
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    writable: true,
    value: () => fn(),
  });
}

/** 给 jsdom 没有布局的只读尺寸属性装可写值。 */
export function sizeOf(el: Element, dims: { scrollHeight?: number; clientHeight?: number; clientWidth?: number; scrollTop?: number; scrollLeft?: number; offsetWidth?: number; offsetHeight?: number }) {
  const state = { ...dims };
  for (const key of Object.keys(dims) as Array<keyof typeof dims>) {
    if (key === "scrollTop" || key === "scrollLeft") {
      Object.defineProperty(el, key, {
        configurable: true,
        get: () => state[key],
        set: (v: number) => {
          state[key] = v;
        },
      });
    } else {
      Object.defineProperty(el, key, { configurable: true, get: () => state[key] });
    }
  }
  return state;
}
