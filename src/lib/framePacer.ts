// 指针跟随与交互动画的帧节拍器：把提交频率封顶在 120fps。
// 原生 rAF 在高刷屏上按刷新率触发，交互提交按 120fps 合并，控制主线程工作量。

/** 跟随类交互（悬停采样、框选、工具栏跟随）的目标帧率上限。 */
export const FOLLOW_MAX_FPS = 120;

/** 两次跟随帧之间的最小间隔（毫秒）。 */
export const FOLLOW_MIN_MS = 1000 / FOLLOW_MAX_FPS;

export interface FramePacer {
  /** 请求在下一个允许帧执行；允许帧到来前重复请求合并为一次。 */
  schedule(): void;
  /** 取消尚未执行的回调。 */
  cancel(): void;
  /** 是否存在尚未执行的回调。 */
  readonly pending: boolean;
}

/**
 * 创建按最小间隔节流的帧调度器。
 *
 * 回调在 rAF 中执行，距上次执行不足 `minIntervalMs` 时保留待执行状态并续一帧；
 * 回调内部可以再次调用 `schedule()` 形成逐帧循环。
 */
export function createFramePacer(
  run: () => void,
  minIntervalMs = FOLLOW_MIN_MS,
): FramePacer {
  let raf = 0;
  let last: number | null = null;
  let pending = false;

  const tick = (ts?: number) => {
    raf = 0;
    if (!pending) return;
    const now = typeof ts === "number" ? ts : performance.now();
    if (last !== null && now - last < minIntervalMs - 0.01) {
      raf = requestAnimationFrame(tick);
      return;
    }
    pending = false;
    last = now;
    run();
  };

  return {
    schedule() {
      pending = true;
      if (!raf) raf = requestAnimationFrame(tick);
    },
    cancel() {
      pending = false;
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    get pending() {
      return pending;
    },
  };
}
