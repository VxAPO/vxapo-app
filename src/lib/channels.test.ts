// channels.ts 测试：声道名表与 driver 命名口径一致。
import { describe, expect, it } from "vitest";
import { channelLabel, channelNamesFor } from "./channels";

describe("channelNamesFor", () => {
  it("标准通道数按 driver 标准布局位序命名", () => {
    expect(channelNamesFor(1)).toEqual(["L"]);
    expect(channelNamesFor(2)).toEqual(["L", "R"]);
    expect(channelNamesFor(4)).toEqual(["L", "R", "BL", "BR"]);
    expect(channelNamesFor(6)).toEqual(["L", "R", "C", "LFE", "BL", "BR"]);
    expect(channelNamesFor(8)).toEqual(["L", "R", "C", "LFE", "BL", "BR", "SL", "SR"]);
  });

  it("非标准通道数（3/5/7）与 driver 一致返回位置名 CH1..CHn", () => {
    expect(channelNamesFor(3)).toEqual(["CH1", "CH2", "CH3"]);
    expect(channelNamesFor(5)).toEqual(["CH1", "CH2", "CH3", "CH4", "CH5"]);
    expect(channelNamesFor(7)).toEqual(["CH1", "CH2", "CH3", "CH4", "CH5", "CH6", "CH7"]);
    expect(channelNamesFor(10)).toHaveLength(10);
  });

  it("缺失或非正通道数按立体声回退", () => {
    expect(channelNamesFor(null)).toEqual(["L", "R"]);
    expect(channelNamesFor(undefined)).toEqual(["L", "R"]);
    expect(channelNamesFor(0)).toEqual(["L", "R"]);
    expect(channelNamesFor(-2)).toEqual(["L", "R"]);
  });
});

describe("channelLabel", () => {
  it("标准声道翻成 i18n 文案，位置名原样显示", () => {
    expect(channelLabel("L")).toBe("左声道");
    expect(channelLabel("CH1")).toBe("CH1");
  });
});
