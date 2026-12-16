// 染色画布的层绘制：取景上界、像素回贴、脏区对齐与层跳过判定。
import { clearDirtyUnion, clipToolbar, dirtyForEls, isToolbar, visibleRectOf } from "./primitives";
import type { LightSet } from "./primitives";
import { ST } from "./state";
import { renderToPanelBuffer, targetVisibility } from "./renderBuffer";
import { scrollContainerOf } from "./renderGuard";

/**
 * 染色画布的取景上界。
 *
 * 内容区外侧是一圈窗口底色留边，由 CSS 绘制。染色画布是 screen 混合层，
 * 压到这圈留边上会把它提亮；画布右缘按视口宽取值时，拖拽改宽会让它在这条
 * 留边上逐帧进出。止于内容区边缘，留边就始终是纯底色。
 */
export function tintBound(): { right: number; bottom: number } {
  const content = document.querySelector<HTMLElement>(".content");
  const rect = content?.getBoundingClientRect();
  return {
    right: Math.min(window.innerWidth, rect ? rect.right : window.innerWidth),
    bottom: Math.min(window.innerHeight, rect ? rect.bottom : window.innerHeight),
  };
}

export function paintLayerPair(
  c: HTMLCanvasElement | null,
  k: CanvasRenderingContext2D | null,
  sc: HTMLCanvasElement | null,
  sk: CanvasRenderingContext2D | null,
  els: HTMLElement[],
  cards: LightSet | (() => LightSet),
  kind: "base" | "tool",
): void {
  if (!c || !k || !sc || !sk) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  // 画布只覆盖本次真正会绘制的范围（目标矩形 ± PAD，已含外扩光晕）。
  // 绘制坐标仍是视口坐标，像素与整窗画布完全一致；但 mix-blend-mode 的混合层
  // 面积从整窗缩到面板范围，动画期间的重合成开销大幅下降（实测帧间隔 20-70ms → 10-20ms）。
  let next = dirtyForEls(els);
  // 64px 网格对齐（向外取整）：纯平移期脏区尺寸保持稳定、原点按格步进，
  // 配合下方「同尺寸不重分配」，滚动期混合层零纹理分配。
  if (next) {
    const gx = Math.floor(next.x / 64) * 64;
    const gy = Math.floor(next.y / 64) * 64;
    next = {
      x: gx,
      y: gy,
      w: Math.ceil((next.x + next.w) / 64) * 64 - gx,
      h: Math.ceil((next.y + next.h) / 64) * 64 - gy,
    };
  }
  // ── 先推进各面板的复用/全量重画决策 ──
  // 配色时效的时钟在 renderToPanelBuffer 里（复用窗口到期才重算采样），
  // 必须先跑，否则滚动中的采样变化永远不会落到缓冲上（颜色冻结）。
  const rendered = els.map((el) => ({
    el,
    buf: renderToPanelBuffer(el, cards, kind),
  }));
  // ── 内容未变跳过（尖峰归因修复 + 假移动追加）──
  // 本层本 paint 没有全量重画（全复用）+ 无淡入淡出 ⇒ 层画布像素与上帧
  // 完全相同，clear+重贴只是把没变化的纹理再向 GPU 重传一遍（外加混合层
  // 重复上传）。若同时要求脏区相等，纯平移期脏区每帧都变，会导致带
  // 工具栏滚动时工具层每帧“重定位+清+重贴+混合层重传”（实测 p95
  // 8→16）。追加 chased 条件：画布已登记滚动基准时，位置由守卫 translate
  //（假移动补偿）负责，连重定位都可跳过，滚动期混合层纹理零更新。
  const prevDirtyNow = kind === "base" ? ST.prevBaseDirty : ST.prevToolDirty;
  const dirtyEqual =
    !!prevDirtyNow &&
    !!next &&
    prevDirtyNow.x === next.x &&
    prevDirtyNow.y === next.y &&
    prevDirtyNow.w === next.w &&
    prevDirtyNow.h === next.h;
  const chased = ST.paintedScroll.has(c) && ST.paintedScroll.has(sc);
  // 至少有一个可绘 buffer 才能跳过：工具栏滚出可视阈值时 buf 为 null，
  // 若仍走跳过，尾帧会冻结在旧位置（translate 被后续记录清零却没重贴）；
  // 不可绘时落到重定位+清屏路径，顺带清掉残影。
  const anyDrawable = rendered.some(({ buf }) => !!buf);
  // 调试：本层可绘状态（跳过/清屏路径归因）
  (globalThis as { __vxDrawable?: unknown }).__vxDrawable = {
    kind,
    anyDrawable,
    n: els.length,
    skipped:
      els.length > 0 &&
      anyDrawable &&
      ST.lastFullRender[kind] < ST.lastPaintAt &&
      (dirtyEqual || chased),
  };
  if (
    els.length > 0 &&
    anyDrawable &&
    ST.lastFullRender[kind] < ST.lastPaintAt &&
    !els.some((el) => targetVisibility(el) < 0.999) &&
    (dirtyEqual || chased)
  ) {
    ST.stats.layerSkips += 1;
    return;
  }
  const bound = tintBound();
  const vw = bound.right;
  const vh = bound.bottom;
  const ox = next ? Math.max(0, Math.floor(next.x)) : 0;
  const oy = next ? Math.max(0, Math.floor(next.y)) : 0;
  const ow = next
    ? Math.max(1, Math.min(vw, Math.ceil(next.x + next.w)) - ox)
    : 1;
  const oh = next
    ? Math.max(1, Math.min(vh, Math.ceil(next.y + next.h)) - oy)
    : 1;
  const bw = Math.max(1, Math.round(ow * dpr));
  const bh = Math.max(1, Math.round(oh * dpr));
  const prevOrigin = kind === "base" ? ST.prevBaseOrigin : ST.prevToolOrigin;
  // 仅尺寸变化才重分配后备存储：**同尺寸的 c.width 赋值同样会销毁+重建
  // 纹理**，原点平移（滚动）若被当成 geomChanged 每帧触发，混合层纹理
  // 每帧 churn + 重传，带工具栏滚动实测 p50 2.5→5 / p95 8→19ms。
  // 原点变化只重定位 + 清脏区并集 + 重贴（零纹理分配）。
  const realloc = c.width !== bw || c.height !== bh || !prevOrigin;
  c.style.left = `${ox}px`;
  c.style.top = `${oy}px`;
  c.style.width = `${ow}px`;
  c.style.height = `${oh}px`;
  sc.style.left = `${ox}px`;
  sc.style.top = `${oy}px`;
  sc.style.width = `${ow}px`;
  sc.style.height = `${oh}px`;
  if (realloc) {
    // 重新分配后备存储即等于整块清空，首帧/尺寸变化不会有残留旧像素
    c.width = bw;
    c.height = bh;
    sc.width = bw;
    sc.height = bh;
  }
  k.setTransform(dpr, 0, 0, dpr, -ox * dpr, -oy * dpr);
  sk.setTransform(dpr, 0, 0, dpr, -ox * dpr, -oy * dpr);
  const prev = kind === "base" ? ST.prevBaseDirty : ST.prevToolDirty;
  if (!realloc) {
    // clearRect 与 drawImage 共用同一 CTM（已含 -原点 平移），这里必须传视口坐标：
    // 再减一次原点会把清屏区域整体挪走，旧像素清不掉、画面层层叠加。
    clearDirtyUnion(k, prev, next);
    clearDirtyUnion(sk, prev, next);
  }
  if (kind === "base") {
    ST.prevBaseDirty = next;
    ST.prevBaseOrigin = { x: ox, y: oy };
  } else {
    ST.prevToolDirty = next;
    ST.prevToolOrigin = { x: ox, y: oy };
  }
  if (!els.length) return;
  let blitted = false;
  rendered.forEach(({ el, buf }) => {
    if (buf) {
      // 须用元素属性判断裁剪分支：裸 `toolbar` 在 TS 里解析成 legacy 的
      // window.toolbar（恒为真），会让裁剪分支对所有元素执行。
      const toolbar = isToolbar(el);
      const r = el.getBoundingClientRect();
      const clipped = visibleRectOf(el, 32);
      const pl = Math.max(0, r.left - 32);
      const pt = Math.max(0, r.top - 32);
      const prr = Math.min(vw, r.right + 32);
      const pb = Math.min(vh, r.bottom + 32);
      const vis =
        clipped.w >= 0.5 && clipped.h >= 0.5
          ? clipped
          : {
              left: pl,
              top: pt,
              w: Math.max(0, prr - pl),
              h: Math.max(0, pb - pt),
            };
      if (toolbar) {
        const body = document.querySelector<HTMLElement>(".device-body");
        if (body) {
          const br = body.getBoundingClientRect();
          const l = Math.max(vis.left, br.left);
          const t = Math.max(vis.top, br.top);
          const rr = Math.min(vis.left + vis.w, br.right);
          const bb = Math.min(vis.top + vis.h, br.bottom);
          vis.left = l;
          vis.top = t;
          vis.w = Math.max(0, rr - l);
          vis.h = Math.max(0, bb - t);
        }
        if (vis.w < 0.5 || vis.h < 0.5) return;
      }
      // 目标正在淡入/淡出时按可见度缩放：画布像素要跟着 DOM 一起淡
      const fade = targetVisibility(el);
      if (fade <= 0.01) return;
      if (toolbar) {
        k.save();
        clipToolbar(k, vis);
      }
      k.globalAlpha = fade;
      k.drawImage(buf.c, buf.x, buf.y, buf.w, buf.h);
      k.globalAlpha = 1;
      if (toolbar) k.restore();
      if (toolbar) {
        sk.save();
        clipToolbar(sk, vis);
      }
      sk.globalAlpha = fade;
      sk.drawImage(buf.sc, buf.x, buf.y, buf.w, buf.h);
      sk.globalAlpha = 1;
      if (toolbar) sk.restore();
      blitted = true;
      if (toolbar) {
        // 领先帧探针锚点：本次 blit 时工具栏位置与画布原点（视口坐标），
        // 画布描边的显示位置 = canvas.style.top + translate + (top - originY)
        ST.toolAnchor = { originX: ox, originY: oy, left: r.left, top: r.top };
      }
    }
  });
  // 只有真实重贴过才折算基准：本层可能走到几何路径但无可绘内容（工具栏
  // 被容器裁空等）。此时若记录新基准并清 translate，画布会冻结在旧位置
  // 而守卫按新基准算出零位移（尾帧「停住不跟」）。未重贴时保持
  // translate 与旧基准，守卫继续按旧锚补偿。
  if (blitted) {
    ST.stats.layerBlits += 1;
    const sc0 = scrollContainerOf();
    const base = sc0 ? { left: sc0.scrollLeft, top: sc0.scrollTop } : null;
    for (const cv of [c, sc]) {
      cv.style.removeProperty("translate");
      if (base) ST.paintedScroll.set(cv, base);
      else ST.paintedScroll.delete(cv);
    }
  }
}
