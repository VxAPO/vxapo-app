// VxAPO App：config.toml 序列化
import type { Block, EffectItem } from "../model";
import { clampBandParam } from "../blocks";
import { defaultEffectParams, isWritableEffectKey, toDriverParam } from "../effects";
import { clampCrossover, clampToSpec, num, str } from "./spec";

export interface ChannelCtx {
  /** 通道模式是否开启 */
  mode: boolean;
  /** 第一声道短名 */
  first: string;
  /** 当前激活声道短名（新增块归属） */
  active: string;
}

export function buildToml(
  blocks: Block[],
  enabled = true,
  effects: EffectItem[] = [],
  channel?: ChannelCtx,
): string {
  // `version` / `[meta]` 不属效果器参数，写死；peq 的 crossover_hz 按块解析值带回。
  const out: string[] = ["version = 1", `enabled = ${enabled}`, "", "[meta]", 'app = "vxapo"', "schema = 1", ""];
  const writeBlocks = channel?.mode
    ? blocks
    : blocks.filter((b) => !b.channel || b.channel === channel?.first);
  for (const b of writeBlocks) {
    out.push("[[effects]]", 'type = "peq"');
    if (b.group) out.push(`group = ${str(b.group)}`);
    if (b.name) out.push(`name = ${str(b.name)}`);
    out.push(`enabled = ${b.enabled}`, `crossover_hz = ${num(clampCrossover(b.crossover_hz))}`);
    if (channel?.mode) out.push(`channels = ${str([b.channel ?? channel.first])}`);
    for (const band of b.bands) {
      out.push("", "[[effects.bands]]");
      if (band.kind && band.kind !== "peaking") out.push(`type = ${str(band.kind)}`);
      // band 三键写盘收口（clampBandParam 与 driver finite_range 同口径）
      out.push(
        `fc = ${num(clampBandParam("fc", band.fc))}`,
        `gain_db = ${num(clampBandParam("gain_db", band.gain_db))}`,
        `q = ${num(clampBandParam("q", band.q))}`,
      );
    }
    out.push("");
  }
  for (const e of effects) {
    out.push("[[effects]]", `type = ${str(e.type)}`, `enabled = ${e.enabled}`);
    if (e.channels?.length) out.push(`channels = ${JSON.stringify(e.channels)}`);
    const merged = { ...defaultEffectParams(e.type), ...(e.params ?? {}) };
    for (const [k, v] of Object.entries(merged)) {
      // driver check_keys 对未知键拒收整份配置：只写 spec 与兼容别名内的键。
      if (!isWritableEffectKey(e.type, k)) continue;
      // 数值统一先经写盘换算（compressor.ratio：内部 0..1 斜率 → driver x:1），
      // 再按 driver 参数表范围夹取（clampToSpec）。
      out.push(typeof v === "number" ? `${k} = ${num(clampToSpec(e.type, k, toDriverParam(e.type, k, v)))}` : `${k} = ${str(String(v))}`);
    }
    out.push("");
  }
  return out.join("\n");
}

export function pushBlock(blocks: Block[], b: Block) {
  if (!b.bands.length) return;
  if (b.bands.length === 1) {
    blocks.push(b);
    return;
  }
  for (const band of b.bands) {
    blocks.push({
      group: b.group,
      name: b.name,
      channel: b.channel,
      enabled: b.enabled,
      bands: [band],
      ...(b.crossover_hz !== undefined ? { crossover_hz: b.crossover_hz } : {}),
    });
  }
}
