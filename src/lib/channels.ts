const CHANNEL_LABELS: Record<string, string> = {
  L: "ch.L",
  R: "ch.R",
  C: "ch.C",
  LFE: "ch.LFE",
  BL: "ch.BL",
  BR: "ch.BR",
  SL: "ch.SL",
  SR: "ch.SR",
};

import { t } from "./i18n/core";

/**
 * 声道短名表，与 driver 声道命名口径一致：
 * 标准通道数 1/2/4/6/8 按标准布局位序命名（L/R/C/LFE/BL/BR/SL/SR）；
 * 其余正数通道数没有标准掩码，driver 兜底生成位置名 CH1..CHn，这里同样按位置命名，
 * 避免写出 driver 不认的声道名导致整份配置被拒。
 * 通道数缺失或非正数时按立体声回退。
 */
export function channelNamesFor(channelCount: number | null | undefined): string[] {
  switch (channelCount) {
    case 1:
      return ["L"];
    case 2:
      return ["L", "R"];
    case 4:
      return ["L", "R", "BL", "BR"];
    case 6:
      return ["L", "R", "C", "LFE", "BL", "BR"];
    case 8:
      return ["L", "R", "C", "LFE", "BL", "BR", "SL", "SR"];
    default:
      if (typeof channelCount === "number" && Number.isInteger(channelCount) && channelCount > 0) {
        return Array.from({ length: channelCount }, (_, i) => `CH${i + 1}`);
      }
      return ["L", "R"];
  }
}

export function channelLabel(id: string): string {
  return t(CHANNEL_LABELS[id] ?? id);
}
