import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ANIM_SETTLE_BUFFER_MS,
  ENTER_DEBOUNCE_MS,
  FLY_ANIM_MS,
  FLY_HANDOVER_MS,
  FLY_HOLD_MS,
  FLY_MOVE_MS,
  FLY_MOVE_RATIO,
  FLY_TAIL_MS,
  FLY_TOTAL_MS,
  LAYOUT_ANIM_MS,
  LAYOUT_ANIM_OUTSIDE_MS,
  LAYOUT_EASE,
} from "./dragSortTypes";
import { EASE_OUT_SOFT } from "./motionEase";
import { COLLAPSE_EASE } from "./viewMotion";
import { Z_TOOL_SHADE } from "./edgetint/geometry";

/**
 * 拖拽时序契约的机械断言：这些关系散落在注释里，靠人记迟早漂移，
 * 用测试钉住（改时长/曲线时先看这里为什么这么定）。
 */
describe("拖拽时序契约", () => {
  it("进入槽位的消抖必须长于布局动画 + 落地缓冲", () => {
    expect(ENTER_DEBOUNCE_MS).toBeGreaterThan(LAYOUT_ANIM_MS + ANIM_SETTLE_BUFFER_MS);
  });

  it("槽位外补位比槽位内避让更快", () => {
    expect(LAYOUT_ANIM_OUTSIDE_MS).toBeLessThan(LAYOUT_ANIM_MS);
  });

  it("落地总时长 = 动画 + 无阴影停顿 + 缓冲", () => {
    expect(FLY_TOTAL_MS).toBe(FLY_ANIM_MS + FLY_HOLD_MS + FLY_TAIL_MS);
  });

  it("位置段按比例截在总动画之内，交接在其之后、动画之内", () => {
    expect(FLY_MOVE_MS).toBe(Math.round(FLY_ANIM_MS * FLY_MOVE_RATIO));
    expect(FLY_MOVE_MS).toBeLessThan(FLY_ANIM_MS);
    expect(FLY_HANDOVER_MS).toBeGreaterThan(FLY_MOVE_MS);
    expect(FLY_HANDOVER_MS).toBeLessThanOrEqual(FLY_ANIM_MS);
  });

  it("拖拽避让曲线与视图收窄曲线同源", () => {
    expect(LAYOUT_EASE).toBe(EASE_OUT_SOFT);
    expect(COLLAPSE_EASE).toBe(EASE_OUT_SOFT);
  });

  it("落地灰条动画不超过飞行时长（副本卸载前必须跑完）", () => {
    const css = readFileSync(
      fileURLToPath(new URL("../styles/curve.css", import.meta.url)),
      "utf8",
    );
    const m = /drag-bar-land\s+([\d.]+)s/.exec(css);
    expect(m).not.toBeNull();
    const cssMs = Number(m![1]) * 1000;
    expect(cssMs).toBeLessThanOrEqual(FLY_ANIM_MS);
    expect(cssMs).toBeLessThanOrEqual(FLY_TOTAL_MS);
  });

  it("拖拽悬浮层的层级：压过标签带，仍低于浮层提示", () => {
    const read = (p: string) =>
      readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");

    // 飞行副本要压过染色 canvas，否则会被当成背景染色蒙住
    const flyZ = Number(/\.drag-fly\.fly-anim\s*\{[^}]*?z-index:\s*(\d+)/.exec(read("../styles/curve.css"))?.[1]);
    expect(flyZ).toBeGreaterThan(Z_TOOL_SHADE);

    // 抓取悬浮层挂在 `.content` 上：该容器一旦自建层叠上下文，z-index 就只在内部比较，
    // 整块被标签带压住，卡片拖到标签带那一片就看不见。
    const contentBlock = /\.content\s*\{[^}]*\}/.exec(read("../styles/cards.css"))?.[0] ?? "";
    expect(contentBlock).not.toMatch(/transform:/);
    expect(contentBlock).not.toMatch(/filter:/);
    expect(contentBlock).not.toMatch(/isolation:/);
    expect(contentBlock).not.toMatch(/clip-path:/);

    // 悬浮层要盖过标签带（否则拖到那里就被遮住），又要低于 Toast 与浮层菜单。
    const overlayZ = Number(/\.drag-fly\.overlay-fixed\s*\{[^}]*?z-index:\s*(\d+)/.exec(read("../styles/curve.css"))?.[1]);
    const tabZ = Number(/\.tab-bar\s*\{[^}]*?z-index:\s*(\d+)/.exec(read("../styles/tabs.css"))?.[1]);
    const toastZ = Number(/z-index:\s*(\d+)/.exec(read("../styles/toast.css"))?.[1]);
    expect(overlayZ).toBeGreaterThan(tabZ);
    expect(overlayZ).toBeLessThan(toastZ);

    // 跟手锁定依赖 fixed 的包含块是视口：滚动容器一旦有 transform，包含块跟着内容跑，
    // 现象就是「滚动多少、卡片偏多少」。
    const scrollBlock = /\.tuning-scroll\s*\{[^}]*\}/.exec(read("../styles/device.css"))?.[0] ?? "";
    expect(scrollBlock).not.toMatch(/transform:/);
  });
});
