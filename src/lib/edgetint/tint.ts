// 边缘染色的采样与绘制入口：光源采集、描边带、面板采样与 canvas2d 栅格分段实现。
export { curvePointSources, cardColor, stateForRing, stateForInner } from "./tintSources";
export { strokeHighQualityBand, strokeGlowBand } from "./tintStrokes";
export { samplePanel } from "./tintSample";
export type { PanelSample } from "./tintSample";
export { rasterPanel2d, drawPanel } from "./tintRaster";
