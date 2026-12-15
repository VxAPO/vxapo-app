// 视图 overlay 内容与类名/样式的解析：拖拽悬浮层与飞行副本共用。
import { useCallback, type ReactNode } from "react";
import type { Block, EffectItem, ViewMode } from "../lib/model";
import { accentStyle, type BandPatch } from "../lib/blocks";
import BandParamCard from "../components/BandParamCard";
import EffectCard from "../components/EffectCard";
import EffectSemanticCard from "../components/EffectSemanticCard";
import SemanticUnitCard from "../components/SemanticUnitCard";

interface UseViewOverlayCardsOptions {
  blocks: Block[];
  effects: EffectItem[];
  view: ViewMode;
  selectedIds: string[];
  accentOf: (b: Block) => string;
  removeBlock: (idx: number) => void;
  removeGroup: (label: string) => void;
  patchBlock: (idx: number, patch: Partial<Block>) => void;
  patchBand: (blockIdx: number, bandIdx: number, patch: BandPatch) => void;
  toggleEffect: (id: string) => void;
  removeEffect: (id: string) => void;
  patchEffectSemantic: (id: string, strength: number) => void;
  patchEffectParam: (id: string, key: string, value: number | string) => void;
}

export function useViewOverlayCards({
  blocks,
  effects,
  view,
  selectedIds,
  accentOf,
  removeBlock,
  removeGroup,
  patchBlock,
  patchBand,
  toggleEffect,
  removeEffect,
  patchEffectSemantic,
  patchEffectParam,
}: UseViewOverlayCardsOptions) {
  const overlayContent = useCallback(
    (key: string, num: number): ReactNode => {
      const bi = blocks.findIndex((b) => b.id === key);
      const b = bi >= 0 ? blocks[bi] : undefined;
      if (!b) return null;
      if (view === "preset") {
        return (
          <SemanticUnitCard
            block={b}
            index={bi}
            groupLabel={b.group}
            dragNum={null}
            num={num}
            onRemoveBlock={removeBlock}
            onRemoveGroup={removeGroup}
            onPatchBlock={patchBlock}
            onPatchBand={patchBand}
          />
        );
      }
      return (
        <BandParamCard
          block={b}
          index={bi}
          dragNum={null}
          num={num}
          onRemoveBlock={removeBlock}
          onPatchBlock={patchBlock}
          onPatchBand={patchBand}
        />
      );
    },
    [blocks, view, removeBlock, removeGroup, patchBlock, patchBand],
  );

  const effectOverlayContent = useCallback(
    (key: string, _num: number): ReactNode => {
      const id = key.slice(2);
      const e = effects.find((x) => (x.id ?? x.type) === id);
      if (!e) return null;
      if (view === "preset") {
        return (
          <EffectSemanticCard
            effect={e}
            onToggle={toggleEffect}
            onRemove={removeEffect}
            onStrengthChange={patchEffectSemantic}
          />
        );
      }
      return (
        <EffectCard
          effect={e}
          onToggle={toggleEffect}
          onRemove={removeEffect}
          onChangeParam={patchEffectParam}
        />
      );
    },
    [effects, view, toggleEffect, removeEffect, patchEffectSemantic, patchEffectParam],
  );

  const overlayClassForKey = useCallback(
    (key: string): string => {
      const b = blocks.find((x) => x.id === key);
      if (!b) return "group-card";
      return view === "preset"
        ? `group-card standalone${b.enabled ? " enabled" : " disabled"}${b.group ? " sem-group" : ""}${selectedIds.includes(key) ? " is-selected" : ""}`
        : `band-card${b.enabled ? " enabled" : " disabled"}${b.group ? " sem-group" : ""}${selectedIds.includes(key) ? " is-selected" : ""}`;
    },
    [blocks, view, selectedIds],
  );

  // 拖拽悬浮/飞行副本携带组配色，组名+叉的 chip 使用真实组色
  const overlayStyleForKey = useCallback(
    (key: string): React.CSSProperties | undefined => {
      const b = blocks.find((x) => x.id === key);
      if (!b) return undefined;
      const style = accentStyle(accentOf(b));
      // preset 沿用原逻辑（全部带组色）；参数视图只有组卡片带组色
      // 只有组卡片带组色；无组卡不设 --card-accent，描边回退到品牌色
      return b.group ? style : undefined;
    },
    [view, blocks, accentOf],
  );

  const effectOverlayClassForKey = useCallback(
    (key: string): string => {
      const e = effects.find((x) => `e-${x.id ?? x.type}` === key);
      return `effect-card${e ? (e.enabled ? " enabled" : " disabled") : ""}`;
    },
    [effects],
  );

  return {
    overlayContent,
    effectOverlayContent,
    overlayClassForKey,
    overlayStyleForKey,
    effectOverlayClassForKey,
  };
}
