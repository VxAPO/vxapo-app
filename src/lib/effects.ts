// 效果器定义、参数规格与语义强度的统一导出入口。
export type { EffectDef } from "./effects/defs";
export { EFFECT_DEFS, KNOWN_EFFECT_TYPES, effectDef } from "./effects/defs";
export type { EffectParamDef } from "./effects/params";
export {
  UI_PARAM_RANGES,
  defaultEffectParams,
  effectParams,
  effectsEqual,
  fromDriverParam,
  isWritableEffectKey,
  toDriverParam,
} from "./effects/params";
export { applySemanticStrength, semanticStrength } from "./effects/semantic";
