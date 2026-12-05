// 窗口级拖放兜底：导入对话框自己处理 drop，其余区域一律阻止浏览器默认动作。
// Chromium 的默认动作是导航到被拖入的 file://，会让应用界面变成文件内容。
const DROP_ZONE = "[data-drop-target]";

function isInsideDropZone(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(DROP_ZONE) !== null;
}

export function installDragDropGuard(): () => void {
  const onDragOver = (e: DragEvent) => {
    // drop 区自己 preventDefault 并读文件；这里只挡其余区域
    if (isInsideDropZone(e.target)) return;
    // 光标形状由 dropEffect 决定，只 preventDefault 仍显示“可复制”
    if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
    e.preventDefault();
  };
  const onDrop = (e: DragEvent) => {
    if (!isInsideDropZone(e.target)) e.preventDefault();
  };
  window.addEventListener("dragover", onDragOver);
  window.addEventListener("drop", onDrop);
  return () => {
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("drop", onDrop);
  };
}
