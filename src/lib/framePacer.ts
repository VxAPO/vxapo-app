// 指针跟随与交互动画的帧节拍器：默认跟随原生 rAF 刷新率，可按需设置帧率上限。

/**
 * 跟随类交互目标帧率：0 表示不额外限频，跟随原生 rAF 刷新节奏。
 * 正数时按长期平均帧率限制（例如排查场景可传 120）。
 */
export const FOLLOW_MAX_FPS = 0;

/** 帧预算：maxFps > 0 时按平均帧率放行，短间隔可借前一帧余量；否则每帧放行。 */
export interface FrameBudget {
  allow(now: number): boolean;
}

/**
 * 创建帧预算。
 *
 * maxFps 为正数时令牌以该速率累积，上限 1.5 枚；高刷屏的 rAF 间隔不一定整除
 * 1000/maxFps（400Hz 为 2.5ms、144Hz 为 6.94ms），累积到 1 枚即放行，长期均值
 * 不超过 maxFps。缺省 0 表示跟随原生 rAF，不做节流。
 */
export function createFrameBudget(maxFps = FOLLOW_MAX_FPS): FrameBudget {
  if (!(maxFps > 0)) return { allow: () => true };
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
  /** 请求在下一帧执行；同一帧内重复请求合并为一次。 */
  schedule(): void;
  /** 取消尚未执行的回调。 */
  cancel(): void;
  /** 是否存在尚未执行的回调。 */
  readonly pending: boolean;
}

/**
 * 创建按原生 rAF 节拍执行的帧调度器。
 *
 * 回调在 rAF 中执行，同一帧内重复 `schedule` 合并为一次；回调内部可以再次
 * 调用 `schedule()` 形成逐帧循环。可选 `maxFps > 0` 时按帧预算节流。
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
