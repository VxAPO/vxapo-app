// VxAPO App：config.toml 生成与解析的导出入口
// 只负责自身生成的结构；外部 TOML 的非 peq 未知效果器保留为 tail。
export type { ChannelCtx } from "./toml/serialize";
export { buildToml } from "./toml/serialize";
export type { ConfigParse } from "./toml/parse";
export { parseConfig, parseConfigWithTail, countBands, cloneBand } from "./toml/parse";
