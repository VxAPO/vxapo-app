// 假移动补偿守卫：滚动平移 translate、工具栏锚点位移补偿与每帧守卫循环。
import { isToolbar } from "./primitives";
import { ST } from "./state";

// ── 假移动补偿（用户方案）─────────────────────────────────────────
// 滚动时工具栏/面板与卡片的相对位置不变，离屏缓冲像素本来就是对的；
// 唯一变化是绝对位置，属纯平移（假移动），跳过重画。守卫每帧
// 把「当前滚动位置 − 画布已绘时的滚动位置」作为 translate 写到混合层
// 画布上：与 DOM 同帧合成，零重画、零延迟；真实光源变化照旧走重画，
// 重画完成时折算归零。
export function scrollContainerOf(): HTMLElement | null {
  for (const el of ST.targets) {
    let p: HTMLElement | null = el.parentElement;
    while (p) {
      if (
        p.scrollHeight > p.clientHeight + 8 &&
        /auto|scroll/.test(getComputedStyle(p).overflowY)
      ) {
        return p;
      }
      p = p.parentElement;
    }
  }
  return null;
}

// translate 写入约定：必须 setProperty/removeProperty（驼峰访问器静默失效），
// 值必须是长度对（"0px -40px"，函数语法被拒）。
function applyTranslate(cv: HTMLCanvasElement | null, t: string): void {
  if (!cv) return;
  if (cv.style.getPropertyValue("translate") !== t) {
    if (t) cv.style.setProperty("translate", t);
    else cv.style.removeProperty("translate");
  }
}

// 基础层滚动平移：onScroll 同步调用（scroll 事件同帧生效，消掉「rAF
// 下一帧才补」的差一帧残留跳帧感）+ guardTick 每帧兜底。
export function applyScrollTranslate(): void {
  const sc = scrollContainerOf();
  if (!sc) return;
  for (const cv of [ST.canvas, ST.shadeCanvas]) {
    if (!cv) continue;
    const base = ST.paintedScroll.get(cv);
    if (!base) continue;
    const dx = sc.scrollLeft - base.left;
    const dy = sc.scrollTop - base.top;
    const t =
      Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 ? `${-dx}px ${-dy}px` : "";
    applyTranslate(cv, t);
  }
}

export function guardTick(): void {
  ST.guardRaf = 0;
  if (!ST.running) return;
  // ── 工具层：锚点位移补偿（真源）──
  // 位移 = 当前工具栏视口位置 − 上次已绘锚点。滚动、框选飞行 transform、
  // 任何来源的位移都逐帧覆盖。跳过重贴的帧里画布靠这个逐帧贴着本体走，
  // 飞行时本体与画布同步。
  const anchor = ST.toolAnchor;
  let tbRaw: DOMRect | null = null;
  if (anchor) {
    for (const el of ST.targets) {
      if (isToolbar(el)) {
        tbRaw = el.getBoundingClientRect();
        break;
      }
    }
  }
  if (anchor && tbRaw) {
    const dx = tbRaw.left - anchor.left;
    const dy = tbRaw.top - anchor.top;
    const t =
      Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 ? `${dx}px ${dy}px` : "";
    if (t) ST.toolMovedAt = performance.now();
    applyTranslate(ST.toolCanvas, t);
    applyTranslate(ST.toolShadeCanvas, t);
    (globalThis as { __vxGuard?: unknown }).__vxGuard = {
      dx, dy, t, mode: "anchor",
    };
  }
  // ── 基础层：滚动增量补偿（面板不飞，滚动是唯一位移来源）──
  applyScrollTranslate();
  const sc = scrollContainerOf();
  if (sc) {
    (globalThis as { __vxGuard?: unknown }).__vxGuard = {
      scroll: sc.scrollTop,
      mode: "scroll",
    };
  }
  ST.guardRaf = requestAnimationFrame(guardTick);
}
