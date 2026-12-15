import type { Block, PeqBandKind } from "./model";

export const PERCEPTUAL_RANGES: [number, number, string][] = [
  [20, 40, "极低频下潜感"],
  [40, 80, "低频冲击感"],
  [80, 160, "中低频温暖感"],
  [160, 300, "中低频浑浊感"],
  [300, 500, "中频鼻音感"],
  [500, 800, "中频坚实感"],
  [800, 1300, "中频临场感"],
  [1300, 2600, "中高频咬字感"],
  [2600, 3600, "高频齿音感"],
  [3600, 5100, "高频穿透感"],
  [5100, 8000, "极高频锐利感"],
  [8000, 12000, "极高频空气感"],
  [12000, 16000, "极高频光泽感"],
  [16000, 20000, "极高频延伸感"],
];

/** 感知标签全集：与 PERCEPTUAL_RANGES 同源（i18n 反查表按它并入，避免手抄第二份）。
 *  ≥20k 归入最高档，故末尾那档在这里一并出现，供反查与“默认映射”成对使用。 */
export const PERCEPTUAL_LABELS: string[] = PERCEPTUAL_RANGES.map(([, , label]) => label);

export function perceptualLabel(fc: number): string {
  for (const [lo, hi, label] of PERCEPTUAL_RANGES) {
    if (fc >= lo && fc < hi) return label;
  }
  return fc >= 20000 ? "极高频延伸感" : "—";
}

export function semanticName(block: Block): string {
  const n = block.name?.trim() ?? "";
  const isDefault = !n || n === "未命名" || /立体声\s*EQ/i.test(n);
  if (isDefault) {
    return block.bands[0] ? perceptualLabel(block.bands[0].fc) : n || "未命名";
  }
  return n;
}

/**
 * 语义视图的「默认映射」：只按首段中心频率取感知标签，不看自定义名。
 * 保存自定义预设时用它预填每段语义描述（＝语义视图按默认映射会显示的名字）。
 * 无有效频段 / 频率落在区间外（`perceptualLabel` 的占位符）时返回空串，让输入框留空。
 */
export function perceptualName(block: Block): string {
  const label = block.bands[0] ? perceptualLabel(block.bands[0].fc) : "—";
  return label === "—" ? "" : label;
}

/** 预设感知配色：按频段平均频率映射（与 24 色调色盘同源） */
export function presetAccent(bands: { fc: number }[]): string {
  const fcs = bands.map((b) => b.fc).filter((v) => Number.isFinite(v));
  if (!fcs.length) return "#519741";
  const avg = fcs.reduce((a, b) => a + b, 0) / fcs.length;
  if (avg < 160) return "#d76a00";
  if (avg < 500) return "#e05d40";
  if (avg < 2000) return "#519741";
  if (avg < 8000) return "#00a3a5";
  return "#8078e5";
}

export {
  accentHoverColor,
  accentDarkColor,
  accentStyle,
  presetCardStyle,
} from "./accent";
export type { CardAccentStyle, PresetCardStyle } from "./accent";
export function nextGroupName(base: string, groups: Set<string>): string {
  if (!groups.has(base)) return base;
  let n = 2;
  while (groups.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function ensureBlockIds(blocks: Block[]): Block[] {
  return blocks.map((b) => (b.id ? b : { ...b, id: crypto.randomUUID() }));
}

/**
 * 忽略 id 后比较两个块的内容是否一致（group/name/enabled/bands）。
 * first 传入第一声道：通道模式往返序列化会把「未分配」写成第一声道再读回 undefined，
 * 这两种表示在 UI 中等价，必须视为相同，否则 mergeBlockIds 会误判 shape 变化而重建全部 id。
 */
export function blocksEqualShape(a: Block, b: Block, first?: string): boolean {
  const norm = (ch?: string) => (first && ch === first ? undefined : ch);
  return (
    a.group === b.group &&
    a.name === b.name &&
    norm(a.channel) === norm(b.channel) &&
    a.enabled === b.enabled &&
    a.bands.length === b.bands.length &&
    a.bands.every((band, i) => {
      const other = b.bands[i];
      return (
        band.fc === other.fc &&
        band.gain_db === other.gain_db &&
        band.q === other.q &&
        (band.kind ?? "peaking") === (other.kind ?? "peaking")
      );
    })
  );
}

/** 热更新/外部刷新时合并 id：内容相同的块沿用旧 id，新增块才分配新 id，保证拖拽期间 key 稳定 */
export function mergeBlockIds(prev: Block[], next: Block[], first?: string): Block[] {
  const used = new Set<string>();
  return next.map((b, i) => {
    const samePos = prev[i];
    if (samePos?.id && !used.has(samePos.id) && blocksEqualShape(samePos, b, first)) {
      used.add(samePos.id);
      return { ...b, id: samePos.id };
    }
    const sameAny = prev.find((p) => p.id && !used.has(p.id) && blocksEqualShape(p, b, first));
    if (sameAny?.id) {
      used.add(sameAny.id);
      return { ...b, id: sameAny.id };
    }
    return { ...b, id: crypto.randomUUID() };
  });
}

export function buildSemanticUnits(blocks: Block[]): { key: string; blocks: Block[] }[] {
  const units: { key: string; blocks: Block[] }[] = [];
  const emitted = new Set<string>();
  blocks.forEach((b) => {
    if (!b.group) {
      units.push({ key: `s-${b.id}`, blocks: [b] });
      return;
    }
    if (emitted.has(b.group)) return;
    emitted.add(b.group);
    units.push({ key: `g-${b.group}`, blocks: blocks.filter((x) => x.group === b.group) });
  });
  return units;
}

export type BandPatch = Partial<{ fc: number; gain_db: number; q: number; kind: PeqBandKind }>;

/**
 * 滤波器三参数的量程与非有限兜底默认，与 driver `finite_range` 同口径
 * （fc 20..20000、gain −30..30、q 0.1..12）。数字输入的失焦收口与 buildToml
 * 写盘夹取共用这一份：单值越界会让 driver 拒收**整份配置**（降级 passthrough，
 * EQ 整体失效），所以越界值须拦在 UI 内。
 */
export const BAND_LIMITS = {
  fc: { min: 20, max: 20000, def: 1000 },
  gain_db: { min: -30, max: 30, def: 0 },
  q: { min: 0.1, max: 12, def: 1 },
} as const;

/** 夹到量程；NaN/非数值回该参数默认，±Infinity 夹到边界。 */
export function clampBandParam(key: keyof typeof BAND_LIMITS, v: number): number {
  const { min, max, def } = BAND_LIMITS[key];
  return typeof v === "number" && !Number.isNaN(v) ? Math.min(max, Math.max(min, v)) : def;
}

export interface BlockGroup {
  label: string;
  items: { block: Block; idx: number }[];
}

export function groupBlocks(blocks: Block[]): BlockGroup[] {
  const out: BlockGroup[] = [];
  const seen = new Map<string, BlockGroup>();
  blocks.forEach((b, idx) => {
    if (!b.group) return;
    let g = seen.get(b.group);
    if (!g) {
      g = { label: b.group, items: [] };
      seen.set(b.group, g);
      out.push(g);
    }
    g.items.push({ block: b, idx });
  });
  return out;
}

export type RenderOrderItem =
  | { kind: "group"; g: BlockGroup; ord: number }
  | { kind: "standalone"; block: Block; idx: number };

export function buildRenderOrder(blocks: Block[], groups: BlockGroup[]): RenderOrderItem[] {
  const out: RenderOrderItem[] = [];
  const emitted = new Set<string>();
  blocks.forEach((b, idx) => {
    if (!b.group) {
      out.push({ kind: "standalone", block: b, idx });
      return;
    }
    if (emitted.has(b.group)) return;
    emitted.add(b.group);
    const g = groups.find((x) => x.label === b.group);
    if (!g) return;
    out.push({ kind: "group", g, ord: idx + 1 });
  });
  return out;
}

export type SortItem =
  | { key: string; kind: "standalone"; block: Block; idx: number }
  | { key: string; kind: "group"; g: BlockGroup; ord: number };

export function buildSortItems(renderOrder: RenderOrderItem[]): SortItem[] {
  return renderOrder.map((item) =>
    item.kind === "standalone"
      ? {
          key: `s-${item.block.id ?? item.idx}`,
          kind: "standalone" as const,
          block: item.block,
          idx: item.idx,
        }
      : { key: `g-${item.g.label}`, kind: "group" as const, g: item.g, ord: item.ord },
  );
}
