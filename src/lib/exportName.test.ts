// 导出文件名：设备名可用时以设备名命名，清洗后为空或落在保留名内回退到 GUID。
import { describe, expect, it } from "vitest";
import { exportFileName, safeFileStem } from "./exportName";

describe("safeFileStem", () => {
  it("保留正常设备名", () => {
    expect(safeFileStem("扬声器 (Realtek)")).toBe("扬声器 (Realtek)");
  });

  it("替换非法字符", () => {
    expect(safeFileStem('a/b:c*d?e"f<g>h|i\\j')).toBe("a_b_c_d_e_f_g_h_i_j");
  });

  it("去掉结尾的点与空格", () => {
    expect(safeFileStem("  Speaker.  ")).toBe("Speaker");
  });

  it("空名与纯空白返回空串", () => {
    expect(safeFileStem("")).toBe("");
    expect(safeFileStem("   ")).toBe("");
  });

  it("Windows 保留名返回空串", () => {
    expect(safeFileStem("CON")).toBe("");
    expect(safeFileStem("com1")).toBe("");
  });

  it("超长名截断到 80 字符", () => {
    expect(safeFileStem("x".repeat(200)).length).toBe(80);
  });
});

describe("exportFileName", () => {
  it("用设备名命名", () => {
    expect(exportFileName("Speakers", "{ABC}")).toBe("config-Speakers.toml");
  });

  it("设备名不可用时回退到 GUID", () => {
    expect(exportFileName("", "{ABC}")).toBe("config-{ABC}.toml");
  });
});
