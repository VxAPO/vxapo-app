import { memo } from "react";
import { X } from "lucide-react";
import type { EffectItem } from "../lib/model";
import { defaultEffectParams, effectDef, semanticStrength } from "../lib/effects";
import { t } from "../lib/i18n/core";
import { useLang } from "../lib/i18n";
import GainSlider from "./GainSlider";

interface EffectSemanticCardProps {
  effect: EffectItem;
  onToggle: (type: string) => void;
  onRemove: (type: string) => void;
  onStrengthChange: (type: string, strength: number) => void;
}

/** 语义视图效果器卡：只暴露感知强度，参数细调在参数视图 */
function EffectSemanticCard({
  effect,
  onToggle,
  onRemove,
  onStrengthChange,
}: EffectSemanticCardProps) {
  useLang();
  const def = effectDef(effect.type);
  const params = { ...defaultEffectParams(effect.type), ...(effect.params ?? {}) };
  const strength = semanticStrength(effect.type, params);
  const disabled = !effect.enabled;

  return (
    <>
      <div className="effect-head">
        <button
          className={`effect-dot${effect.enabled ? " on" : ""}`}
          type="button"
          aria-pressed={effect.enabled}
          aria-label={effect.enabled ? t("disable.filter") : t("enable.filter")}
          title={effect.enabled ? t("disable.filter") : t("enable.filter")}
          onClick={() => onToggle(effect.id ?? effect.type)}
        />
        <span className="effect-name" title={def ? t(def.name) : effect.type}>
          {def ? t(def.name) : effect.type}
        </span>
        {effect.type === "preamp" && effect.channels?.length ? (
          <span className="effect-channel">{effect.channels.join("/")}</span>
        ) : null}
        <button
          className="close-x"
          type="button"
          aria-label={t("aria.delete")}
          onClick={() => onRemove(effect.id ?? effect.type)}
        >
          <X size={12} strokeWidth={2.5} />
        </button>
      </div>
      {def?.desc ? <p className="effect-desc">{t(def.desc)}</p> : null}
      <div className="effect-params">
        <div className="fader-row semantic">
          <span className="sem-label">{t("weak")}</span>
          <GainSlider
            value={strength}
            min={0}
            max={1}
            step={0.01}
            disabled={disabled}
            ariaLabel={t("strength")}
            onValueChange={(v) => onStrengthChange(effect.id ?? effect.type, v)}
          />
          <span className="sem-label">{t("strong")}</span>
        </div>
      </div>
    </>
  );
}

export default memo(EffectSemanticCard);
