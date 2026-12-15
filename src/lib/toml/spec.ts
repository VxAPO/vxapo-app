// VxAPO App：config.toml 生成与解析的规格工具
import { EFFECT_PARAM_SPECS } from "../effects.generated";

export function num(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return Number(n.toFixed(4)).toString();
}

/**
 * 写盘收口：数值参数按 driver 参数表范围夹取，非有限值回该参数默认。
 * driver `finite_range` 对单值越界是**拒收整份配置**（降级 passthrough、EQ 整体失效），
 * 所以输入框失焦收口之外，这里再兜一层，覆盖输入中途去抖保存、语义写回、
 * 归一化写 preamp（`-filterPeak` 可超出 +48）与手改文件回写等所有落盘路径。
 * 未知键原样带出（去留由 driver 侧 `check_keys` 决定）。
 */
export function clampToSpec(type: string, key: string, v: number): number {
  const spec = EFFECT_PARAM_SPECS.find((e) => e.effect === type)?.params.find((p) => p.key === key);
  if (!spec) return v;
  if (!Number.isFinite(v)) return spec.default;
  return Math.min(spec.max, Math.max(spec.min, v));
}

/** peq 块分频点：与 driver finite_range(20..20000) 同口径，缺省 200。 */
export const DEFAULT_CROSSOVER_HZ = 200;
export function clampCrossover(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return DEFAULT_CROSSOVER_HZ;
  return Math.min(20000, Math.max(20, v));
}

export function str(s: unknown): string {
  return JSON.stringify(s);
}

/** 参数是否落在 driver 参数表声明的范围内（仅告警，不改写用户值）。 */
export function warnOutOfRange(type: string, key: string, v: number): void {
  const spec = EFFECT_PARAM_SPECS.find((e) => e.effect === type)?.params.find((p) => p.key === key);
  if (!spec) return;
  if (v < spec.min || v > spec.max) {
    console.warn(`[toml] ${type}.${key} = ${v} 超出 driver 范围 [${spec.min}, ${spec.max}]`);
  }
}
