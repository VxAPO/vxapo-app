import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Block } from "../lib/model";
import { channelLabel } from "../lib/channels";
import { t } from "../lib/i18n/core";
import { useLang } from "../lib/i18n";
import { useGlassRing } from "../hooks/useGlassRing";
import { useEdgeTintLayer } from "../hooks/useEdgeTintLayer";
import CurvePlot from "./CurvePlot";
import VxSelect from "./VxSelect";

interface CurvePanelProps {
  /**
   * 要画的块：**已经**是目标声道的那一份（App 从曲线快照里给出，见 App 里 liveCurve 的注释）。
   * 这里保持按声道不过滤：快照按设计滞后一档，拿它跟当前声道现算比对，会在切声道的那一档把曲线滤空。
   */
  blocks: Block[];
  /** 与 blocks 同档的评估频点（同一份快照里算好的）；缺省由绘制侧按 blocks 自行生成 */
  evalFreqs?: number[];
  fs: number;
  yTop: number;
  yBottom?: number;
  preampGainDb?: number;
  curveChannel: string;
  onCurveChannelChange: (v: string) => void;
  channelOn: boolean;
  channelNames: string[];
}

/**
 * `curveW`（→ `<svg viewBox>` 的宽度）的**唯一来源**：`.curve-wrap` 的**内容盒**宽度 + 20。
 *
 * 必须和 ResizeObserver 报的 `contentRect.width` 同一个盒模型。`getBoundingClientRect().width`
 * **含 padding**（`.curve-wrap` 左右各 18px），RO 用 content box，两者差 36px 会导致
 * 每次重挂载先按 border box 渲染一帧、RO 报回后所有 x 坐标整体重缩放，
 * 表现为坐标轴**细微水平抖动**。
 *
 * 右侧的 +28 与 `<svg>` 的 CSS 宽度取自同一个值（见 CurvePlot 的 width），横向缩放恒为 1：
 * 宽度更新滞后一帧时画面整体宽一档，内容不会被拉伸成错位的一帧。
 */
const widthFor = (contentW: number) => Math.max(1, Math.floor(contentW + 28));

function CurvePanel({
  blocks,
  evalFreqs,
  fs,
  yTop,
  yBottom,
  preampGainDb = 0,
  curveChannel,
  onCurveChannelChange,
  channelOn,
  channelNames,
}: CurvePanelProps) {
  useLang();
  const [curveW, setCurveW] = useState(() => {
    try {
      return Math.max(1, Math.floor((window.innerWidth || 800) - 320));
    } catch {
      return 1;
    }
  });
  const curveRef = useRef<HTMLDivElement | null>(null);
  const fxRef = useRef<HTMLDivElement | null>(null);
  // 画什么由 App 决定：传进来的 `blocks` 已经是曲线快照里目标声道的那一份（通道模式=选中声道，
  // 关闭选择器=首声道）。这里跳过 channelOn/curveChannel 的二次过滤：快照滞后一档，
  // 与当前声道现算比对会在切声道那一档把整条曲线滤空。
  // 选项列表**始终**是各声道（曲线目标始终是单个声道）
  const channelOptions = useMemo(
    () => channelNames.map((c) => ({ value: c, label: channelLabel(c) })),
    [channelNames],
  );

  // 首帧就要把宽度量准：上面那个初值只是拿窗口宽度兜底的估算，若让它先按估算渲染、再等
  // ResizeObserver 修正，SVG 的 viewBox 会横向跳一下（设备页每次重挂载都跳一次）。
  // layout effect 里 setState 会在绘制前同步重渲，这一跳就看不见了。
  // 但「量准」的前提是**和 RO 量同一个盒模型**：这里必须换算成内容盒（见 widthFor 的注释）。
  useLayoutEffect(() => {
    const el = curveRef.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const w =
      el.getBoundingClientRect().width -
      parseFloat(cs.paddingLeft) -
      parseFloat(cs.paddingRight);
    if (w > 0) setCurveW(widthFor(w));
  }, []);

  useEffect(() => {
    const el = curveRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (!w || w <= 0) return;
      // 回调在布局之后、绘制之前执行，这里同步写 state 让 viewBox 与容器同帧更新。
      // 转到下一帧再写会让这一帧用旧 viewBox 拉伸新宽度，刻度与曲线整体错位一次。
      const next = widthFor(w);
      setCurveW((prev) => (prev === next ? prev : next));
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, []);

  useGlassRing(fxRef);
  useEdgeTintLayer(fxRef);

  return (
    <div className="fx fx-curve" ref={fxRef}>
      <div className="curve-wrap" ref={curveRef}>
        <div className="curve-head">
          <span className="t">{t("freqResponse")}</span>
          <VxSelect
            value={curveChannel}
            options={channelOptions}
            onValueChange={onCurveChannelChange}
            ariaLabel={t("channels")}
            // 关闭选择器时锁定在首声道（左）：换声道的入口在声道胶囊那侧，这里置灰，
            // 否则它看着能选、选完又被 handleCurveChannelChange 忽略，是个"点了没反应"的死控件
            disabled={!channelOn}
          />
        </div>
        <CurvePlot
          blocks={blocks}
          evalFreqs={evalFreqs}
          fs={fs}
          curveW={curveW}
          yTop={yTop}
          yBottom={yBottom}
          preampGainDb={preampGainDb}
        />
      </div>
    </div>
  );
}

export default memo(CurvePanel);
