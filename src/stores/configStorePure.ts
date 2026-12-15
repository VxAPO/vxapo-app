// configStore 的无状态工具：效果 id 归一化、数字输入聚焦判断、默认通道上下文。
import type { EffectItem } from "../lib/model";
import type { ChannelCtx } from "../lib/toml";
import { defaultEffectParams } from "../lib/effects";

export function effectId(e: EffectItem): string {
  return (
    e.id ?? `${e.type}:${e.channels?.length ? e.channels.join(",") : "all"}`
  );
}

export function normalizeEffects(list: EffectItem[]): EffectItem[] {
  return list.map((e) => ({
    ...e,
    id: effectId(e),
    params: { ...defaultEffectParams(e.type), ...(e.params ?? {}) },
  }));
}

/** 屏上是否有聚焦的数字输入框（调音卡片的数值框）。键入中间态允许越界、
 *  写盘会夹取，磁盘值因此可能暂与输入框里的半截数字不同。此时回读会把
 *  正在输入的值替换掉，失焦收口后两者一致再恢复回读。 */
export function numberInputFocused(): boolean {
  const el = typeof document !== "undefined" ? document.activeElement : null;
  return el instanceof HTMLInputElement && el.type === "number";
}

export const DEFAULT_CHANNEL_CTX: ChannelCtx = {
  mode: false,
  first: "L",
  active: "L",
};
