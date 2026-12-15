// @vitest-environment jsdom
// 语言切换的订阅式重渲染：不靠整树重挂载（滚动位置与组件实例保留）。
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { useLang } from "./i18n";
import { setLang, t } from "./i18n/core";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  setLang("zh");
});

function Label() {
  useLang();
  return <span>{t("settings")}</span>;
}

describe("useLang 订阅语言切换", () => {
  it("setLang 后组件重渲染出当前语言文案", () => {
    setLang("zh");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<Label />));
    expect(container.textContent).toBe("设置");
    act(() => setLang("en"));
    expect(container.textContent).toBe("Settings");
  });
});
