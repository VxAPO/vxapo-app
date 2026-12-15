// 频响图与设备卡片用的派生数据：目标声道可见块、基准电平、曲线快照与量程。
import { useMemo } from "react";
import type { Block, Device, EffectItem } from "../lib/model";
import { visibleBlocksFor } from "../lib/filters";
import { axisRange, buildEvalFreqs, curveRange } from "../lib/curve";
import { useThrottledCompute } from "./useThrottledCompute";

interface UseAppDerivedOptions {
  blocks: Block[];
  effects: EffectItem[];
  selected: Device | null | undefined;
  channelOn: boolean;
  firstChannel: string;
  effActiveChannel: string;
  channelNames: string[];
  channelBandCounts: Record<string, number>;
}

export function useAppDerived({
  blocks,
  effects,
  selected,
  channelOn,
  firstChannel,
  effActiveChannel,
  channelNames,
  channelBandCounts,
}: UseAppDerivedOptions) {
  // 峰值增益、量程与曲线都跟随**同一个目标声道**：通道模式取当前选中声道，关闭选择器时回退首声道（左）。
  // 判据与两个视图、与 buildToml 的落盘口径同源（lib/filters.visibleBlockFor）。
  // 非通道模式**不是**「算整条链」：各声道的块各自带 channel、驱动侧分开作用，
  // 叠出来的那条响应在真实链路里并不存在。
  const visibleBlocks = useMemo(
    () => visibleBlocksFor(blocks, channelOn, firstChannel, effActiveChannel),
    [blocks, channelOn, firstChannel, effActiveChannel],
  );
  const preampGainDb = useMemo(() => {
    const target = channelOn ? effActiveChannel : "all";
    const p = effects.find(
      (e) =>
        e.type === "preamp" &&
        e.enabled &&
        (e.channels?.length ? e.channels.includes(target) : target === "all"),
    );
    return typeof p?.params?.gain_db === "number" ? p.params.gain_db : 0;
  }, [effects, channelOn, effActiveChannel]);
  // 通道过滤后的效果器列表已由两个视图各自订阅计算。
  const fs = selected?.sample_rate ?? 48000;
  /**
   * 频响图的一**份数据快照**：评估频点与峰值/谷值一次算完，量程（`yTop/yBottom`）与曲线路径
   * **必须取自同一份**。`useThrottledCompute` 让渲染侧滞后一档，绘制侧若按当前 blocks 现算
   * 评估点，两者档位就不一致：路径已是新目标、量程还是旧值，曲线会按错量程补间一档，
   * 观感是过渡帧坐标轴波动。曲线**宽度**仍每次现算（保证与网格/viewBox 一致）。
   */
  const liveCurve = useMemo(() => {
    const freqs = buildEvalFreqs(visibleBlocks);
    const range = curveRange(freqs, visibleBlocks, fs, preampGainDb);
    // 基准电平（preamp）也**收进快照**：它是曲线路径的纵向偏移，量程同样按它算。
    // 只快照 blocks/freqs 而 preamp 用实时值，切设备那一档会画出
    // 「旧设备的链 + 新设备的基准电平」这条并不存在的曲线。
    return {
      blocks: visibleBlocks,
      freqs,
      preamp: preampGainDb,
      peak: range.max,
      trough: range.min,
    };
  }, [visibleBlocks, fs, preampGainDb]);
  // 曲线计算较重（31 段 × 数百评估点），按固定间隔节流；首帧 deferred 还是 null，直接用现算的这份
  const deferredCurve = useThrottledCompute(() => liveCurve, [visibleBlocks, fs, preampGainDb]);
  const curveSnap = deferredCurve ?? liveCurve;
  const peakGain = curveSnap.peak;
  // 纵轴量程：峰值/谷值取整到 2dB 档，并对齐到刻度步长（否则网格首末两条压不住绘图区上下沿，
  // 表现为"虚线没贴住纵轴顶端、刻度数字整体偏移"，见 lib/curve.axisRange）
  const { top: yTop, bottom: yBottom } = useMemo(
    () => axisRange(curveSnap.peak, curveSnap.trough),
    [curveSnap],
  );
  const channelCounts = useMemo(
    () => channelNames.map((c) => channelBandCounts[c] ?? 0),
    [channelNames, channelBandCounts],
  );

  return { fs, curveSnap, peakGain, yTop, yBottom, channelCounts };
}
