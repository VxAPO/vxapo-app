import { useCallback, useEffect, useMemo, useState } from "react";
import type { Block, PresetLibraryEntry } from "../lib/model";
import { presetAccent } from "../lib/blocks";
import { loadCustomPresets, loadPresetMeta, saveStored } from "../lib/storage";
import {
  customBandNameFields,
  customPresetDefaultName,
  getLang,
  isDefaultPresetName,
  t,
} from "../lib/i18n/core";

interface UsePresetActionsOptions {
  blocks: Block[];
  selectedIds: string[];
  applyPreset: (p: PresetLibraryEntry) => string | undefined;
  notify: (msg: string) => void;
  clearSelection: () => void;
}

/** 预设库状态与动作：自定义预设保存/删除/应用、组配色映射。 */
export function usePresetActions({
  blocks,
  selectedIds,
  applyPreset,
  notify,
  clearSelection,
}: UsePresetActionsOptions) {
  const [presetMeta, setPresetMeta] = useState(loadPresetMeta);
  const [customPresets, setCustomPresets] = useState(loadCustomPresets);
  const [savePresetOpen, setSavePresetOpen] = useState(false);
  const [savePresetBlocks, setSavePresetBlocks] = useState<Block[]>([]);
  const [savePresetDefaultName, setSavePresetDefaultName] = useState(
    t("preset.name.placeholder"),
  );
  const [deletePresetTarget, setDeletePresetTarget] =
    useState<PresetLibraryEntry | null>(null);

  useEffect(() => {
    if (!saveStored("vxapo.customPresets", customPresets)) {
      notify(t("notify.storageFull"));
    }
    // notify 引用稳定（uiStore 的 set 函数），这里只随自定义预设变化保存
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customPresets]);

  useEffect(() => {
    if (!saveStored("vxapo.presetMeta", presetMeta)) {
      notify(t("notify.storageFull"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetMeta]);

  // 已使用：当前 blocks 里还存在该预设注册过组标签的卡片
  const usedPresetIds = useMemo(() => {
    const used = new Set<string>();
    for (const [label, meta] of Object.entries(presetMeta)) {
      if (blocks.some((b) => b.group === label)) used.add(meta.presetId);
    }
    return used;
  }, [blocks, presetMeta]);
  // 稳定引用：每次渲染新建数组会让 Sidebar 的 memo 失效，造成无关渲染
  const usedPresetList = useMemo(() => [...usedPresetIds], [usedPresetIds]);

  // 卡片配色：预设注册的组色优先，否则按频段感知推导
  const accentOf = useCallback(
    (b: Block): string =>
      (b.group ? presetMeta[b.group]?.accent : undefined) ?? presetAccent(b.bands),
    [presetMeta],
  );

  const openSavePreset = useCallback(() => {
    const picked = blocks.filter((b) => selectedIds.includes(b.id ?? ""));
    if (!picked.length) return;
    setSavePresetBlocks(picked);
    // 默认名与 handleSavePreset 用同一处文案源：两边都调 customPresetDefaultName，
    // 保存时按值比对即可判断「这名字是默认的还是用户改过的」。
    const def = customPresetDefaultName(customPresets.length + 1);
    setSavePresetDefaultName(getLang() === "en" ? def.en : def.zh);
    setSavePresetOpen(true);
  }, [blocks, selectedIds, customPresets]);

  const handleApplyPreset = useCallback(
    (p: PresetLibraryEntry) => {
      if (usedPresetIds.has(p.id)) {
        notify(t("notify.presetAdded"));
        return;
      }
      const label = applyPreset(p);
      if (label) {
        setPresetMeta((prev) => ({
          ...prev,
          [label]: { presetId: p.id, accent: p.color ?? presetAccent(p.bands) },
        }));
      }
    },
    [usedPresetIds, applyPreset, notify],
  );

  const handleSavePreset = useCallback(
    (
      name: string,
      desc: string,
      color: string,
      descriptions: string[],
    ) => {
      const seq = customPresets.length + 1;
      const def = customPresetDefaultName(seq);
      const nameText = name.trim();
      // 默认名（未编辑，含清空后回退的占位名）按当前序号成对入库，切语言能反查；
      // 用户自己写的原名保留，不补译名。
      const isDefaultName = isDefaultPresetName(nameText);
      const entry: PresetLibraryEntry = {
        id: `custom-${crypto.randomUUID()}`,
        group: t("custom"),
        name: isDefaultName ? def.zh : nameText,
        ...(isDefaultName ? { name_en: def.en } : {}),
        desc,
        color,
        bands: savePresetBlocks.map((b, i) => ({
          ...(b.bands[0] ?? { fc: 1000, gain_db: 0, q: 1 }),
          // 语义描述：没改过的默认映射成对入库（语言切换可反查），
          // 用户自己写的原样保留、不补译名。
          ...customBandNameFields(descriptions[i] ?? ""),
        })),
      };
      setCustomPresets((prev) => [...prev, entry]);
      setSavePresetOpen(false);
      clearSelection();
      notify(t("notify.presetSaved"));
    },
    [customPresets, savePresetBlocks, notify, clearSelection],
  );

  const confirmDeletePreset = useCallback(() => {
    if (!deletePresetTarget) return;
    setCustomPresets((prev) => prev.filter((p) => p.id !== deletePresetTarget.id));
    // 组配色映射随预设一起删：留下孤儿条目会让同组名的新卡片沿用旧配色
    setPresetMeta((prev) => {
      const next: Record<string, { presetId: string; accent: string }> = {};
      for (const [label, meta] of Object.entries(prev)) {
        if (meta.presetId !== deletePresetTarget.id) next[label] = meta;
      }
      return next;
    });
    setDeletePresetTarget(null);
    notify(t("notify.presetDeleted"));
  }, [deletePresetTarget, notify]);

  const closeDeletePreset = useCallback((open: boolean) => {
    if (!open) setDeletePresetTarget(null);
  }, []);

  return {
    presetMeta,
    customPresets,
    savePresetOpen,
    savePresetBlocks,
    savePresetDefaultName,
    deletePresetTarget,
    usedPresetIds,
    usedPresetList,
    accentOf,
    openSavePreset,
    handleApplyPreset,
    handleSavePreset,
    confirmDeletePreset,
    closeDeletePreset,
    setSavePresetOpen,
    setDeletePresetTarget,
  };
}
