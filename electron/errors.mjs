// 主进程结构化错误码（与 Rust 侧一致，前端 friendlyError 按码查 i18n）。
export const E_TIMEOUT = "E_TIMEOUT";
export const E_ELEVATION = "E_ELEVATION";
export const E_SCRIPT = "E_SCRIPT";
export const E_OP_FAILED = "E_OP_FAILED";
export const E_INSTALL_FAILED = "E_INSTALL_FAILED";
export const E_CLI_SPAWN = "E_CLI_SPAWN";
export const E_CLI_PARSE = "E_CLI_PARSE";
export const E_INVALID_LANG = "E_INVALID_LANG";
export const E_INSTALL_NO_RESULT = "E_INSTALL_NO_RESULT";
export const E_INVALID_ARG = "E_INVALID_ARG";

export const coded = (code, detail) => `${code}: ${detail}`;
