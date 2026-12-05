// 导出文件名：config-<设备名>.toml。设备名清洗后为空，或落在 Windows 保留名内，回退到 GUID。

const ILLEGAL = /[<>:"/\\|?*\u0000-\u001F]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_STEM = 80;

export function safeFileStem(name: string): string {
  const cleaned = name
    .replace(ILLEGAL, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  if (cleaned === "" || RESERVED.test(cleaned)) return "";
  return cleaned.slice(0, MAX_STEM).trim();
}

export function exportFileName(deviceName: string, guid: string): string {
  const stem = safeFileStem(deviceName);
  return stem === "" ? `config-${guid}.toml` : `config-${stem}.toml`;
}
