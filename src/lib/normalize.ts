import type { Block, EffectItem } from "./model";
import { buildEvalFreqs, curveMax } from "./curve";

export interface NormalizeUpdate {
  id: string;
  channels?: string[];
  gain_db: number;
}

/**
 * 归一化计算（纯函数）：按声道分组求滤波器峰值，得出需要写入的 preamp 更新。
 * 实际显示的总峰值 = 当前基准电平 + 滤波器峰值；新基准电平只抵消滤波器峰值。
 */
export function planNormalize(
  blocks: Block[],
  effects: EffectItem[],
  channelNames: string[],
  channelOn: boolean,
  fs: number,
): { updates: NormalizeUpdate[]; channeled: boolean } {
  const first = channelNames[0] ?? "L";
  const groups = new Map<string, Block[]>();
  if (channelOn) {
    for (const ch of channelNames) groups.set(ch, []);
    for (const b of blocks) {
      const ch = b.channel ?? first;
      const list = groups.get(ch);
      if (list) list.push(b);
      else groups.set(ch, [b]);
    }
  } else {
    groups.set("all", blocks);
  }

  const updates: NormalizeUpdate[] = [];
  for (const [ch, chBlocks] of groups) {
    // 同一声道可有多个 preamp：基准电平是它们的增益之和（与 buildToml 全量写盘一致）。
    // 非通道模式把「无 channels」与「channels 含首声道」的 preamp 一并计入，
    // 与 filters/buildToml 的声道过滤口径统一。
    const matching = effects.filter(
      (e) =>
        e.type === "preamp" &&
        (channelOn ? e.channels?.includes(ch) : !e.channels?.length || e.channels?.includes(first)),
    );
    const currentPreamp = matching.reduce(
      (sum, e) => sum + (typeof e.params?.gain_db === "number" ? e.params.gain_db : 0),
      0,
    );
    const freqs = buildEvalFreqs(chBlocks);
    const filterPeak = curveMax(freqs, chBlocks, fs, 0);
    const totalPeak = currentPreamp + filterPeak;
    // 压在 0 附近时 `Math.round(-0.4) / 10` 会得到 **`-0`**：它会一路传到数字输入框（显示 "-0"）
    // 与文案（"-0.0 dB"）。下面 `+ 0` 把 -0 归一成 0，双保险见 lib/format 的 fmtDb1。
    if (Math.abs(totalPeak) < 0.05) continue;
    updates.push(
      channelOn
        ? { id: `preamp:${ch}`, channels: [ch], gain_db: Math.round(-filterPeak * 10) / 10 + 0 }
        : { id: matching[0]?.id ?? "preamp:all", gain_db: Math.round(-filterPeak * 10) / 10 + 0 },
    );
  }
  return { updates, channeled: channelOn };
}
