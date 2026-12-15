// VxAPO App — 配置状态机。
//
// 需要 React 生命周期的触发（切设备后加载、300ms 去抖保存、2s 轮询、可见性暂停）
// 由 hook 驱动本 store。输入（selectedGuid / channelCtx / deviceGuids）
// 由 hook 每次渲染后按值推入。
import { create } from "zustand";
import type { ConfigInputs, ConfigStore } from "./configStoreTypes";
import { DEFAULT_CHANNEL_CTX } from "./configStorePure";
import { createConfigIo } from "./configStoreIo";
import { createConfigEdits } from "./configStoreEdits";

export type { ConfigInputs, ConfigStore } from "./configStoreTypes";
export { DEFAULT_CHANNEL_CTX } from "./configStorePure";

export const useConfigStore = create<ConfigStore>((set, get) => ({
  blocks: [],
  effects: [],
  tuningMap: {},
  loaded: false,
  loadedGuid: null,
  displayGuid: null,
  configChannelMode: false,
  pollPaused: false,
  reloadNonce: 0,

  inputs: {
    selectedGuid: null,
    channelCtx: DEFAULT_CHANNEL_CTX,
    deviceGuids: [],
  } satisfies ConfigInputs,
  errorSink: null,
  notifySink: null,

  dirtyRef: { current: false },
  tailRef: { current: "" },
  initReq: { current: new Set<string>() },
  aclRepairRef: { current: new Set<string>() },
  configRevisionRef: { current: null },
  saveTimer: { id: undefined },
  saveSeq: { current: 0 },
  loadSeq: 0,

  ...createConfigIo(set, get),
  ...createConfigEdits(set, get),
}));
