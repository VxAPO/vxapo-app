// VxAPO App：config.toml 解析
import type { Band, Block, EffectItem } from "../model";
import { parse as parseToml } from "smol-toml";
import { KNOWN_EFFECT_TYPES, fromDriverParam, isWritableEffectKey } from "../effects";
import { pushBlock } from "./serialize";
import { warnOutOfRange } from "./spec";

export interface ConfigParse {
  blocks: Block[];
  effects: EffectItem[];
  /** 通道选择器模式：存在单声道块/效果器即为开启（立体声块 channels=["L","R"] 不算）。 */
  channelMode: boolean;
  /** 顶层总开关：false = 整链 passthrough */
  enabled: boolean;
  /** 首个未知非 peq 效果器块起、到文件末尾的原始文本（保存时原样拼回，避免破坏第三方效果器） */
  tail: string;
  /** 解析时丢弃了 driver 不认的参数键（如 release_ms）：文件需重写一次才能被 driver 接受。 */
  droppedRemovedKeys: boolean;
}
/** TOML 表（smol-toml 解析结果的形态）。 */
type TomlTable = Record<string, unknown>;

/** 通道选择器：数组 → 字符串数组（非数组返回 undefined）。 */
function readChannels(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.map((c) => String(c));
}

/** 单个 `[[effects.bands]]` 表 → Band（缺省 fc=0 / gain_db=0 / q=1）。 */
function toBand(t: TomlTable): Band {
  const kinds: Band["kind"][] = ["peaking", "low_shelf", "high_shelf", "low_pass", "high_pass"];
  const kind =
    typeof t.type === "string" && kinds.includes(t.type as Band["kind"])
      ? (t.type as Band["kind"])
      : undefined;
  const known = new Set(["fc", "gain_db", "q", "type"]);
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(t)) {
    if (!known.has(k)) extra[k] = v;
  }
  return {
    fc: typeof t.fc === "number" ? t.fc : 0,
    gain_db: typeof t.gain_db === "number" ? t.gain_db : 0,
    q: typeof t.q === "number" ? t.q : 1,
    ...(kind ? { kind } : {}),
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

/** 第 n 个 `[[effects]]` 块起、到文件末尾的原文（保存时原样拼回，避免破坏第三方效果器）。 */
function tailFromNthEffectsBlock(text: string, n: number): string {
  const lines = text.split(/\r?\n/);
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    // 块头允许行尾注释（`[[effects]] # note`），其余行不算块头。
    if (!/^\s*\[\[effects\]\]\s*(?:#.*)?$/.test(lines[i])) continue;
    if (seen === n) return "\n" + lines.slice(i).join("\n");
    seen++;
  }
  return "";
}

/**
 * 解析 config.toml（smol-toml）→ UI 模型。
 *
 * 与手写行解析器的差异：畸形 TOML 不会被静默吞掉半张表，解析失败时放弃解析并把
 * 原文放进 `tail`（保存时原样写回，不破坏用户文件），错误打到控制台。
 */
function parseDocument(text: string): ConfigParse {
  let doc: TomlTable;
  try {
    doc = parseToml(text) as TomlTable;
  } catch (e) {
    console.error("[toml] 解析失败：已放弃解析并按原样保留（保存时写回原文）", e);
    return {
      blocks: [],
      effects: [],
      channelMode: false,
      enabled: true,
      tail: text ? "\n" + text : "",
      droppedRemovedKeys: false,
    };
  }
  const tables = Array.isArray(doc.effects) ? (doc.effects as TomlTable[]) : [];
  const blocks: Block[] = [];
  const effects: EffectItem[] = [];
  // 通道选择器模式：任意块/效果器带“单声道 channels”即视为开启；
  // 多元素（如 ["L","R"]）是立体声共用一个块，不属通道模式。
  let channelMode = false;
  let tail = "";
  let droppedRemovedKeys = false;

  for (let i = 0; i < tables.length; i++) {
    const t = tables[i];
    const type = typeof t.type === "string" ? t.type : "";
    const channels = readChannels(t.channels);
    if (channels?.length === 1) channelMode = true;

    if (type === "peq") {
      const bands = Array.isArray(t.bands) ? (t.bands as TomlTable[]).map(toBand) : [];
      const crossover =
        typeof t.crossover_hz === "number" ? t.crossover_hz : undefined;
      const block: Block = {
        enabled: t.enabled !== false,
        bands,
        ...(typeof t.group === "string" ? { group: t.group } : {}),
        ...(typeof t.name === "string" ? { name: t.name } : {}),
        ...(channels?.length ? { channel: channels[0] } : {}),
        ...(crossover !== undefined ? { crossover_hz: crossover } : {}),
      };
      // band 表里的未知键（如 bw）driver 不认：丢弃并标记，让文件重写一次。
      if (bands.some((b) => b.extra)) droppedRemovedKeys = true;
      // 多 band 的 peq 块按 band 拆成多个块（与手写解析器一致）。
      pushBlock(blocks, block);
      continue;
    }
    if (KNOWN_EFFECT_TYPES.includes(type)) {
      const params: Record<string, number | string> = {};
      for (const [k, v] of Object.entries(t)) {
        if (k === "type" || k === "enabled" || k === "channels" || k === "bands") continue;
        // driver check_keys 不认的键（如 release_ms）：不进模型，
        // 落盘时丢弃以便文件被 driver 接受，并置脏触发一次自愈重写。
        if (!isWritableEffectKey(type, k)) {
          droppedRemovedKeys = true;
          continue;
        }
        if (typeof v === "number") {
          warnOutOfRange(type, k, v);
          // 读盘一次性换算（compressor.ratio：driver x:1 → 内部 0..1 斜率）。
          params[k] = fromDriverParam(type, k, v);
        } else if (typeof v === "string") {
          params[k] = v;
        }
      }
      effects.push({
        type,
        enabled: t.enabled !== false,
        ...(channels?.length ? { channels } : {}),
        ...(Object.keys(params).length ? { params } : {}),
      });
      continue;
    }
    // 未知非 peq 效果器：自该块起原文保留（不解析、保存时原样写回）。
    tail = tailFromNthEffectsBlock(text, i);
    break;
  }

  return {
    blocks,
    effects,
    channelMode,
    enabled: typeof doc.enabled === "boolean" ? doc.enabled : true,
    tail,
    droppedRemovedKeys,
  };
}

export function parseConfig(text: string): {
  blocks: Block[];
  effects: EffectItem[];
  channelMode: boolean;
} {
  const { blocks, effects, channelMode } = parseDocument(text);
  return { blocks, effects, channelMode };
}

export function parseConfigWithTail(text: string): ConfigParse {
  return parseDocument(text);
}

export function countBands(blocks: Block[]): number {
  return blocks.reduce((acc, b) => acc + b.bands.length, 0);
}

export function cloneBand(b: Band): Band {
  return { fc: b.fc, gain_db: b.gain_db, q: b.q, ...(b.kind ? { kind: b.kind } : {}) };
}
