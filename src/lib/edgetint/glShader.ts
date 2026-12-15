// WebGL 栅格后端的着色器源码：条带顶点属性与片元解析衰减/软裁/剖面。
export const VS = `
attribute vec2 aPos;   // 缓冲画布设备像素坐标
attribute float aEdge; // ±1：条带左右沿符号
attribute float aSd;   // 带符号距离（含 3σ 模糊外扩），设备像素
attribute float aHalf; // 实际半宽（不含外扩），设备像素
attribute float aAlpha;
attribute vec3 aRgb;
varying float vSd;
varying float vHalf;
varying float vAlpha;
varying vec3 vRgb;
varying vec2 vPos;
// 像素 → NDC：x' = x*(2/W)-1，y' = 1-y*(2/H)（y 轴翻转）
uniform vec2 uScale;
uniform vec2 uOff;
void main() {
  vSd = aSd;
  vHalf = aHalf;
  vAlpha = aAlpha;
  vRgb = aRgb;
  vPos = aPos;
  gl_Position = vec4(aPos * uScale + uOff, 0.0, 1.0);
}`;

export const FS = `
precision mediump float;
varying float vSd;
varying float vHalf;
varying float vAlpha;
varying vec3 vRgb;
varying vec2 vPos;
uniform float uSigma;    // 高斯 σ（设备像素；canvas2d blur(r) ≈ σ=r/2）
uniform float uClipUse;  // >0.5：软裁到面板圆角矩形内部（内光/暗部用）
uniform vec4 uClipRect;  // 面板区域（缓冲画布设备像素坐标）
uniform float uClipRadius;
uniform float uProfile;  // 0=box⊗gauss 对称；1=circleMap 边峰内衰（liquid-glass 模型）
float sdRoundRect(vec2 p, vec4 r, float rad) {
  vec2 d = abs(p - r.xy) - (r.zw - vec2(rad));
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - rad;
}
// Abramowitz–Stegun 7.1.26（|误差|<1.5e-7）：box⊗gauss 需要两次 erf
float erf(float x) {
  float s = x < 0.0 ? -1.0 : 1.0;
  x = abs(x);
  float t = 1.0 / (1.0 + 0.3275911 * x);
  float y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t
    - 0.284496736) * t + 0.254829592) * t * exp(-x * x);
  return s * y;
}
void main() {
  float a;
  if (uProfile > 0.5) {
    // circleMap 边峰剖面（liquid-glass 模型，Kyant0/AndroidLiquidGlass）：
    // 锚定面板边缘（SDF 深度 0 处峰值），向面板内圈 1-√(1-u²) 长尾衰减，
    // 外侧高斯肩防溢出；到达深度 R=vHalf+3σ 收零。光量语义不变（峰值仍
    // 为 vAlpha，vHalf 调制衰减半径=「亮处扩散更远」），只重塑空间剖面。
    float depth = -sdRoundRect(vPos, uClipRect, uClipRadius);
    if (depth >= 0.0) {
      // R=4σ + 0.8 次幂提升中段：circleMap 原始衰减偏陡，改弧线后
      // 泛光整体偏弱（体感反馈）。峰值保持不变，补的是中场与触及距离。
      float R = max(vHalf + 4.0 * uSigma, 0.15);
      float u = clamp(1.0 - depth / R, 0.0, 1.0);
      float circ = 1.0 - sqrt(max(0.0, 1.0 - u * u));
      a = vAlpha * pow(circ, 0.8);
    } else {
      a = vAlpha * exp(-depth * depth / (2.0 * uSigma * uSigma + 0.0001));
    }
  } else {
    // box⊗gauss 对称剖面（canvas2d 参考同款）：宽环境光体/硬描边用
    float d = abs(vSd);
    float s2 = 1.41421356 * max(uSigma, 0.15);
    a = vAlpha * 0.5 * (erf((vHalf - d) / s2) + erf((vHalf + d) / s2));
  }
  if (uClipUse > 0.5) {
    // 软裁：模糊尾巴先存在，再由 1.5px smoothstep 淡出。
    // 硬裁会把尾巴齐根切断，在边界留下生硬的亮暗台阶。
    float cd = sdRoundRect(vPos, uClipRect, uClipRadius);
    a *= 1.0 - smoothstep(0.0, 1.5, cd);
  }
  if (a <= 0.003) discard;
  // 预乘输出：配合 blendFunc(ONE, ONE_MINUS_SRC_ALPHA) 与 premultipliedAlpha:true。
  gl_FragColor = vec4(vRgb * a, a);
}`;
