// VxAPO App — 亚像素对齐工具：按设备像素网格取整，
// 避免小数位定位/移动动画导致文字发虚或出现 1px 级偏移。

/** 设备像素比在每次调用时读取：窗口拖到不同缩放比的显示器后网格随之变化。 */
export function snapPx(v: number): number {
  const dpr =
    typeof window !== "undefined" && window.devicePixelRatio
      ? window.devicePixelRatio
      : 1;
  return Math.round(v * dpr) / dpr;
}
