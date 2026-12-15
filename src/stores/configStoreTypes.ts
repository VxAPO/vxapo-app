// configStore 的共享类型（状态、动作、输入按值比较用的结构）。
import type {
  Block,
  EffectItem,
  PeqBandKind,
  PresetLibraryEntry,
} from "../lib/model";
import type { ChannelCtx } from "../lib/toml";
import type { BandPatch } from "../lib/blocks";

export interface ConfigInputs {
  selectedGuid: string | null;
  channelCtx: ChannelCtx;
  deviceGuids: string[];
}

export interface ConfigStore {
  blocks: Block[];
  effects: EffectItem[];
  tuningMap: Record<string, boolean>;
  loaded: boolean;
  /** `loaded` 的那份数据属于哪台设备。切设备时 `load()` 先把这里清成 null、解析完成后才写回，
      用于判断「配置是否已经属于当前设备」（切设备后有一小段 store 里还是上一台的 blocks）。 */
  loadedGuid: string | null;
  /** 屏上内容（blocks/effects）当前归属的设备：**与 blocks 同一步 set() 写入，`load()` 开始不清空**。
      设备页换页的 key 跟它走（App 的 pageGuid）：旧页带原滚动位置一直驻留到新数据就绪才硬切；
      若点标签就换页，新容器（scrollTop=0）会先渲染这段窗口里的上一台旧内容，旧页滚在半空时
      观感就是「旧页被生硬切到顶部」闪一下（与 loadedGuid 的分工：loadedGuid 表示「新数据是否到位」，
      displayGuid 表示「屏上现在该是谁的数据」）。 */
  displayGuid: string | null;
  /** 磁盘 config 编码的通道模式：存在任意带 channels 的 EQ 块或效果器即为开启。 */
  configChannelMode: boolean;
  /** 窗口不可见（最小化/遮挡）时轮询暂停。 */
  pollPaused: boolean;
  /** 强制重读计数（导入到当前设备等场景）。 */
  reloadNonce: number;

  inputs: ConfigInputs;
  errorSink: ((msg: string) => void) | null;
  notifySink: ((msg: string) => void) | null;

  // 非响应式可变引用（原 useRef 一一对应）
  dirtyRef: { current: boolean };
  tailRef: { current: string };
  initReq: { current: Set<string> };
  aclRepairRef: { current: Set<string> };
  configRevisionRef: { current: string | null };
  saveTimer: { id: number | undefined };
  /** 编辑/保存序号：markDirty 与每次写盘开始各递增一次。写盘完成时序号未再变化
   *  才清脏；轮询响应按发起时的序号比对，不一致即丢弃，避免旧文本覆盖刚保存的编辑。 */
  saveSeq: { current: number };
  /** 请求序号：切设备/重载时作废旧请求。 */
  loadSeq: number;

  setErrorSink(sink: ((msg: string) => void) | null): void;
  setNotifySink(sink: ((msg: string) => void) | null): void;
  /** 按值比较后写入输入（对象/数组每次渲染都是新引用，避免无谓更新）。 */
  setInputs(next: ConfigInputs): void;
  setPollPaused(paused: boolean): void;

  load(): Promise<void>;
  poll(): void;
  scheduleSave(): void;
  cancelSave(): void;
  /** 立即落盘当前设备的未保存编辑（同步触发写盘，去抖定时器的到期动作共用）。 */
  flushSave(): void;
  ensureIds(): void;
  initDeviceTuning(): void;
  forceReload(): void;
  markDirty(): void;
  writeConfigSafe(guid: string, content: string): Promise<void>;

  applyPreset(p: PresetLibraryEntry): string | undefined;
  addBand(kind?: PeqBandKind, channel?: string): void;
  addEffect(type: string): void;
  removeEffect(id: string): void;
  toggleEffect(id: string): void;
  patchEffectParam(id: string, key: string, value: number | string): void;
  patchEffectSemantic(id: string, strength: number): void;
  removeBlock(idx: number): void;
  removeGroup(label: string): void;
  patchBlock(idx: number, patch: Partial<Block>): void;
  patchBand(blockIdx: number, bandIdx: number, patch: BandPatch): void;
  deviceTuningOn(guid: string): boolean;
  toggleDeviceTuning(guid: string): void;
  /**
   * 开关通道选择器：全局基准电平 ↔ 每声道一个。
   *
   * `on` 传**切换前**的通道模式状态（`!on` 时把全局 preamp 拆成每声道一个）。
   */
  setChannelPreampMode(on: boolean, channelNames: string[]): void;
  /** 归一化整链增益（planNormalize → 写 preamp 效果器 + 提示）。 */
  normalizeChainGain(
    fs: number,
    channelNames: string[],
    channelOn: boolean,
  ): void;
  /** 适配层用它算 totalBands / channelBandCounts（与原 useMemo 同源）。 */
  writableBlocks(): Block[];
}
