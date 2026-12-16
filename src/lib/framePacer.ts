// 指针跟随与交互动画的帧节拍器：把提交频率封顶在 120fps。
// 原生 rAF 在高刷屏上按刷新率触发，交互提交按 120fps 合并，控制主线程工作量。

/** 跟随类交互（悬停采样、框选、工具栏跟随）的目标帧率上限。 */
export const FOLLOW_MAX_FPS = 120;

/** 两次跟随帧之间的最小间隔（毫秒）。 */
export const FOLLOW_MIN_MS = 1000 / FOLLOW_MAX_FPS;

/** 帧预算：按平均帧率放行，短间隔可借前一帧的余量，长期均值不超过 maxFps。 */
export interface FrameBudget {
  allow(now: number): boolean;
}

/**
 * 创建帧预算。
 *
 * 令牌以 `maxFps` 的速率累积，上限 1.5 枚。高刷屏的 rAF 间隔不一定整除 1000/120
 * （400Hz 为 2.5ms、144Hz 为 6.94ms），累积到 1 枚即放行，长期间隔按 120fps 均值摊平。
 */
export function createFrameBudget(maxFps = FOLLOW_MAX_FPS): FrameBudget {
  const minMs = 1000 / maxFps;
  let tokens = 0;
  let last: number | null = null;
  return {
    allow(now: number) {
      if (last === null) {
        last = now;
        tokens = 0;
        return true;
      }
      tokens = Math.min(1.5, tokens + (now - last) / minMs);
      last = now;
      if (tokens < 1 - 1e-6) return false;
      tokens = Math.max(0, tokens - 1);
      return true;
    },
  };
}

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
 * 回调在 rAF 中执行，帧预算不足时保留待执行状态并续一帧；
 * 回调内部可以再次调用 `schedule()` 形成逐帧循环。
 */
export function createFramePacer(
  run: () => void,
  maxFps = FOLLOW_MAX_FPS,
): FramePacer {
  let raf = 0;
  let pending = false;
  const budget = createFrameBudget(maxFps);

  const tick = (ts?: number) => {
    raf = 0;
    if (!pending) return;
    const now = typeof ts === "number" ? ts : performance.now();
    if (!budget.allow(now)) {
      raf = requestAnimationFrame(tick);
      return;
    }
    pending = false;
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
