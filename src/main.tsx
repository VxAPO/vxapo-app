import React, { useEffect } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { I18nProvider } from "./lib/i18n";
import { readLang } from "./lib/api";
import { installDragDropGuard } from "./lib/dragDropGuard";
import { setLang } from "./lib/i18n/core";

/** React 首次 commit 后通知 HTML 启动覆盖层：与动画结束一起收尾。 */
function StartupReadyNotifier() {
  useEffect(() => {
    window.dispatchEvent(new Event("vx-startup-ready"));
  }, []);
  return null;
}

// 启动：从 lang.txt（安装器写入的默认语言）读取并应用。
async function bootstrap() {
  try {
    const lang = await readLang();
    if (lang === "zh" || lang === "en") {
      setLang(lang);
    }
  } catch {
    console.warn("读取默认语言失败，使用内置默认");
  }
  const rootEl = document.getElementById("root");
  if (!rootEl) throw new Error("未找到 root 节点");
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <I18nProvider>
        <StartupReadyNotifier />
        <App />
      </I18nProvider>
    </React.StrictMode>,
  );
}

void bootstrap();

installDragDropGuard();
