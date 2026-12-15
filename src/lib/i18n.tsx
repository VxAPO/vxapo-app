import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { getLang, subscribeLang, type Lang } from "./i18n/core";

const I18nContext = createContext<Lang>("zh");

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(getLang());
  useEffect(() => subscribeLang(() => setLangState(getLang())), []);
  return <I18nContext.Provider value={lang}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

/**
 * 订阅当前界面语言并返回它；语言切换时组件重新渲染。
 *
 * 使用 t() 的组件统一调用本 hook，切语言由各组件自身重渲染完成，
 * 滚动位置与曲线实例得以保留。
 */
export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, getLang, getLang);
}
