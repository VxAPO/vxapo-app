import type { PeqBandKind } from "./model";

/** RBJ 双二阶幅度响应（dB），与 driver biquad 计算对齐（app 曲线预览用）。 */

export function peakingDb(freq: number, fc: number, gainDb: number, q: number, fs: number): number {
  const f = Math.max(10, Math.min(fs * 0.49, freq));
  const center = Math.max(10, Math.min(fs * 0.49, fc));
  const qq = Math.max(0.1, Math.min(20, q));
  const a = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * center) / fs;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  const alpha = sw / (2 * qq);
  const b0 = 1 + alpha * a;
  const b1 = -2 * cw;
  const b2 = 1 - alpha * a;
  const a0 = 1 + alpha / a;
  const a1 = -2 * cw;
  const a2 = 1 - alpha / a;
  const w = (2 * Math.PI * f) / fs;
  const c = Math.cos(w);
  const s = Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = Math.sin(2 * w);
  const num = Math.hypot(b0 + b1 * c + b2 * c2, b1 * s + b2 * s2);
  const den = Math.hypot(a0 + a1 * c + a2 * c2, a1 * s + a2 * s2);
  return 20 * Math.log10(num / den);
}

type BandLike = { fc: number; gain_db: number; q: number; kind?: PeqBandKind };
export interface BlockLike {
  enabled: boolean;
  bands: readonly BandLike[];
}

// 复用槽位：系数 [b0,b1,b2,a0,a1,a2]，频率三角 [c,s,c2,s2]。
const COEFFS = new Float64Array(6);
const TRIG_A = new Float64Array(4);
const TRIG_B = new Float64Array(4);

function fillTrig(freq: number, fs: number, out: Float64Array): void {
  const f = Math.max(10, Math.min(fs * 0.49, freq));
  const w = (2 * Math.PI * f) / fs;
  out[0] = Math.cos(w);
  out[1] = Math.sin(w);
  out[2] = Math.cos(2 * w);
  out[3] = Math.sin(2 * w);
}

function fillBandCoeffs(band: BandLike, fs: number, out: Float64Array): void {
  const center = Math.max(10, Math.min(fs * 0.49, band.fc));
  const qq = Math.max(0.1, Math.min(20, band.q));
  const w0 = (2 * Math.PI * center) / fs;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  const alpha = sw / (2 * qq);
  let b0: number;
  let b1: number;
  let b2: number;
  let a0: number;
  let a1: number;
  let a2: number;
  switch (band.kind ?? "peaking") {
    case "low_shelf": {
      const A = Math.pow(10, band.gain_db / 40);
      const sqrtA = Math.sqrt(A);
      b0 = A * ((A + 1) - (A - 1) * cw + 2 * sqrtA * alpha);
      b1 = 2 * A * ((A - 1) - (A + 1) * cw);
      b2 = A * ((A + 1) - (A - 1) * cw - 2 * sqrtA * alpha);
      a0 = (A + 1) + (A - 1) * cw + 2 * sqrtA * alpha;
      a1 = -2 * ((A - 1) + (A + 1) * cw);
      a2 = (A + 1) + (A - 1) * cw - 2 * sqrtA * alpha;
      break;
    }
    case "high_shelf": {
      const A = Math.pow(10, band.gain_db / 40);
      const sqrtA = Math.sqrt(A);
      b0 = A * ((A + 1) + (A - 1) * cw + 2 * sqrtA * alpha);
      b1 = -2 * A * ((A - 1) + (A + 1) * cw);
      b2 = A * ((A + 1) + (A - 1) * cw - 2 * sqrtA * alpha);
      a0 = (A + 1) - (A - 1) * cw + 2 * sqrtA * alpha;
      a1 = 2 * ((A - 1) - (A + 1) * cw);
      a2 = (A + 1) - (A - 1) * cw - 2 * sqrtA * alpha;
      break;
    }
    case "low_pass": {
      const lin = Math.pow(10, band.gain_db / 20);
      b0 = ((1 - cw) / 2) * lin;
      b1 = (1 - cw) * lin;
      b2 = ((1 - cw) / 2) * lin;
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
      break;
    }
    case "high_pass": {
      const lin = Math.pow(10, band.gain_db / 20);
      b0 = ((1 + cw) / 2) * lin;
      b1 = -(1 + cw) * lin;
      b2 = ((1 + cw) / 2) * lin;
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
      break;
    }
    case "peaking":
    default: {
      const a = Math.pow(10, band.gain_db / 40);
      b0 = 1 + alpha * a;
      b1 = -2 * cw;
      b2 = 1 - alpha * a;
      a0 = 1 + alpha / a;
      a1 = -2 * cw;
      a2 = 1 - alpha / a;
      break;
    }
  }
  out[0] = b0;
  out[1] = b1;
  out[2] = b2;
  out[3] = a0;
  out[4] = a1;
  out[5] = a2;
}

function evalCoeffs(coeffs: Float64Array, trig: Float64Array): number {
  const c = trig[0];
  const s = trig[1];
  const c2 = trig[2];
  const s2 = trig[3];
  const b0 = coeffs[0];
  const b1 = coeffs[1];
  const b2 = coeffs[2];
  const a0 = coeffs[3];
  const a1 = coeffs[4];
  const a2 = coeffs[5];
  const num = Math.hypot(b0 + b1 * c + b2 * c2, b1 * s + b2 * s2);
  const den = Math.hypot(a0 + a1 * c + a2 * c2, a1 * s + a2 * s2);
  return 20 * Math.log10(num / den);
}

/** 按 band.kind 计算幅度响应（缺省 peaking），与 driver RBJ biquad 对齐。 */
export function bandDb(freq: number, band: BandLike, fs: number): number {
  fillBandCoeffs(band, fs, COEFFS);
  fillTrig(freq, fs, TRIG_A);
  return evalCoeffs(COEFFS, TRIG_A);
}

/**
 * 一批效果链在单个频率上的总响应 dB（含基准增益）。
 * 频率三角只算一次并供所有 band 共用，累加顺序与逐 band 调用一致。
 */
export function sumBandsDb(
  freq: number,
  blocks: readonly BlockLike[],
  fs: number,
  base = 0,
): number {
  fillTrig(freq, fs, TRIG_A);
  let sum = base;
  for (let bi = 0; bi < blocks.length; bi++) {
    const block = blocks[bi];
    if (!block.enabled) continue;
    const bands = block.bands;
    for (let i = 0; i < bands.length; i++) {
      fillBandCoeffs(bands[i], fs, COEFFS);
      sum += evalCoeffs(COEFFS, TRIG_A);
    }
  }
  return sum;
}

/**
 * 两个频率在同一效果链上的总响应 dB：每个 band 的系数只准备一次，
 * 分别叠加到两个频率（各自频率三角同样只算一次），结果写入 out。
 */
export function sumBandsDbPair(
  freqA: number,
  freqB: number,
  blocks: readonly BlockLike[],
  fs: number,
  base: number,
  out: { a: number; b: number },
): void {
  fillTrig(freqA, fs, TRIG_A);
  fillTrig(freqB, fs, TRIG_B);
  let a = base;
  let b = base;
  for (let bi = 0; bi < blocks.length; bi++) {
    const block = blocks[bi];
    if (!block.enabled) continue;
    const bands = block.bands;
    for (let i = 0; i < bands.length; i++) {
      fillBandCoeffs(bands[i], fs, COEFFS);
      a += evalCoeffs(COEFFS, TRIG_A);
      b += evalCoeffs(COEFFS, TRIG_B);
    }
  }
  out.a = a;
  out.b = b;
}

/**
 * band 响应缓存：按 band 对象身份 + 采样率分层，value = f→dB 稀疏表。
 * blocks 每次编辑都会产生新对象，旧对象由 WeakMap 自动回收：
 * 既保留「编辑单个 band 只重算它自己」的收益，也不会因为键数量超限而整体清空、
 * 让未改动的 30 段一起重算。曲线路径 / 峰值谷值 / 悬停共用同一份缓存。
 */
const bandResponseCache = new WeakMap<object, Map<number, Map<number, number>>>();

export function bandDbCached(
  freq: number,
  band: BandLike,
  fs: number,
): number {
  let byFs = bandResponseCache.get(band);
  if (!byFs) {
    byFs = new Map();
    bandResponseCache.set(band, byFs);
  }
  let m = byFs.get(fs);
  if (!m) {
    m = new Map();
    byFs.set(fs, m);
  }
  let v = m.get(freq);
  if (v === undefined) {
    v = bandDb(freq, band, fs);
    m.set(freq, v);
  }
  return v;
}
