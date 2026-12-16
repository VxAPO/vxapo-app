import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Block, ViewMode } from "../lib/model";
import { channelLabel } from "../lib/channels";
import { snapPx } from "../lib/snap";
import { t } from "../lib/i18n/core";
import {
  collectMarquee,
  contentPoint,
  measureSelectionGeom,
  TOOLBAR_TARGET_SETTLE_MS,
  toolbarTargetFor,
  toolbarTargetFromGeom,
  type SelectionGeom,
} from "../lib/marqueeGeometry";
import { createFramePacer } from "../lib/framePacer";

interface UseMarqueeSelectionOptions {
  bodyRef: React.RefObject<HTMLDivElement | null>;
  /** 事件期读取（框选启动门槛），由视图 hook 逐渲染更新。 */
  viewAnimatingRef: React.MutableRefObject<boolean>;
  viewRef: React.MutableRefObject<ViewMode>;
  blocks: Block[];
  setBlocks: React.Dispatch<React.SetStateAction<Block[]>>;
  markDirty: () => void;
  channelOn: boolean;
  channelBandCounts: Record<string, number>;
  notify: (msg: string) => void;
  setActiveChannel: (ch: string) => void;
  /** 视图动画期间工具栏隐藏标志（视图 hook 持有）。 */
  toolbarHidden: boolean;
}

/**
 * 飞行时长随**距离**缩放（与视图收窄"260ms + 2ms/px、上限 800ms"同思路）：
 * 固定 480ms 的问题是：远距离在 480ms 内冲完（加速太快、刹车太猛），
 * 近距离也用掉 480ms（离近了停得太慢）。
 * 缓动为 easeOut、指数 2.6（先快后慢、收尾柔）。
 */
const TOOLBAR_FLIGHT_MIN_MS = 300;
const TOOLBAR_FLIGHT_BASE_MS = 300;
const TOOLBAR_FLIGHT_PER_PX = 0.5;
const TOOLBAR_FLIGHT_MAX_MS = 560;
const TOOLBAR_FLIGHT_EASE_POW = 2.6;

/** 框选（marquee）、选中态、复制/删除与选中工具栏几何。 */
export function useMarqueeSelection({
  bodyRef,
  viewAnimatingRef,
  viewRef,
  blocks,
  setBlocks,
  markDirty,
  channelOn,
  channelBandCounts,
  notify,
  setActiveChannel,
  toolbarHidden,
}: UseMarqueeSelectionOptions) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [copyOpen, setCopyOpen] = useState(false);
  const [marquee, setMarquee] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const [selGeom, setSelGeom] = useState<SelectionGeom | null>(null);
  // 几何就绪门闩：视图切换后置 false，必须等几何按当前视图重测完成才允许
  // 浮窗出现，避免浮窗带着旧/兜底几何先挂载、再飞过去（淡入时机随机）。
  const [selGeomReady, setSelGeomReady] = useState(true);
  const selGeomViewRef = useRef<string | null>(null);
  if (selGeomViewRef.current !== viewRef.current) {
    selGeomViewRef.current = viewRef.current;
    setSelGeomReady(false);
  }
  const [selGeomTick, setSelGeomTick] = useState(0);
  const marqueeStartRef = useRef<{ x: number; y: number } | null>(null);
  const marqueeBoxRef = useRef<HTMLDivElement | null>(null);
  const marqueeFrameRef = useRef<() => void>(() => {});
  const marqueePacer = useMemo(
    () => createFramePacer(() => marqueeFrameRef.current()),
    [],
  );
  const applyMarqueeBox = useCallback(
    (m: { x1: number; y1: number; x2: number; y2: number }) => {
      const el = marqueeBoxRef.current;
      if (!el) return;
      el.style.left = `${snapPx(Math.min(m.x1, m.x2))}px`;
      el.style.top = `${snapPx(Math.min(m.y1, m.y2))}px`;
      el.style.width = `${snapPx(Math.abs(m.x2 - m.x1))}px`;
      el.style.height = `${snapPx(Math.abs(m.y2 - m.y1))}px`;
    },
    [],
  );
  /** 最后一次 pointermove 的视口坐标：框选中滚动时指针没动、pointermove
   * 不触发，滚动回调要用它换算新的内容坐标 */
  const lastClientRef = useRef({ x: 0, y: 0 });
  /** 最新一版帧合并入口（每渲染刷新，供滚动回调调用） */
  const armMarqueeRef = useRef<() => void>(() => {});
  // 拖动前是否已有工具栏：有则再次框选时工具栏保持显示
  const hadToolbarRef = useRef(false);
  const pendingMarqueeRef = useRef<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const lastLiveCommitRef = useRef(0);
  const toolbarElRef = useRef<HTMLDivElement | null>(null);
  const [toolbarH, setToolbarH] = useState(64);
  const [toolbarW, setToolbarW] = useState(280);
  const toolbarAnimRef = useRef<{
    start: { x: number; y: number };
    to: { x: number; y: number };
    t0: number;
    /** 当前位置（跨帧积分，不每帧重启，避免"按距离比例"的指数逼近） */
    pos: { x: number; y: number };
    /** 当前速度（px/s），方向反转时不归零：减速→反向加速 */
    v: { x: number; y: number };
  } | null>(null);
  /** 最新目标与当前显示位置 / 速度：事件期直接写 ref，不经过 React 提交节流 */
  const toolbarTargetRef = useRef<{ x: number; y: number } | null>(null);
  const toolbarPosRef = useRef<{ x: number; y: number } | null>(null);
  const toolbarVelRef = useRef({ x: 0, y: 0 });
  const toolbarLastTsRef = useRef(0);
  const toolbarBoundElRef = useRef<HTMLDivElement | null>(null);
  /** 拖动期的"停留防抖"目标（见 TOOLBAR_TARGET_SETTLE_MS） */
  const liveTargetRef = useRef<{ x: number; y: number } | null>(null);
  const liveTargetTimerRef = useRef(0);
  const flightStepRef = useRef<() => void>(() => {});
  const flightPacer = useMemo(
    () => createFramePacer(() => flightStepRef.current()),
    [],
  );

  /**
   * 启动一段飞行：从"当前实际位置"沿二次贝塞尔飞到最新目标，easeOutQuart、400ms。
   *
   * 拖动期目标是逐帧写入的（提帧数那部分），所以这里每次都会取消上一段、
   * 以当前位置重新起算。小位移时控制点几乎贴着起点，路径就是直线；
   * 大跳（例如抬手后目标切换）才看得见弧线。
   */
  const startToolbarFlight = useCallback(() => {
    const node0 = toolbarElRef.current;
    const target0 = toolbarTargetRef.current;
    if (!node0 || !target0) return;
    flightPacer.cancel();
    // 位置真源：跟随循环自己维护的 ref（transform 由循环独占，与 style.left/top 无关）
    const start = toolbarPosRef.current
      ? { ...toolbarPosRef.current }
      : { x: target0.x, y: target0.y };
    /**
     * 一律**直线**插值（等价于控制点放在起终点中点）。
     *
     * 给水平位移加控制点偏移会让水平移动走弧线、路径更长，垂直移动走直线，
     * 平移节奏不一致；斜向移动还按"哪个轴位移大"二选一，
     * 又多出第三种节奏。直线插值下任何方向都吃同一条缓动、同样的路径长度规律。
     */
    // 时长随距离缩放（近处快收，远处也别赶）
    const flightMs = Math.min(
      TOOLBAR_FLIGHT_MAX_MS,
      Math.max(
        TOOLBAR_FLIGHT_MIN_MS,
        TOOLBAR_FLIGHT_BASE_MS +
          Math.hypot(target0.x - start.x, target0.y - start.y) * TOOLBAR_FLIGHT_PER_PX,
      ),
    );
    const t0 = performance.now();
    const step = () => {
      const node = toolbarElRef.current;
      const anim = toolbarAnimRef.current;
      if (!node || !anim) {
        toolbarAnimRef.current = null;
        toolbarLastTsRef.current = 0;
        return;
      }
      // 原有缓动（easeOut，指数 2.6，480ms）：从本段起点插值到最新目标。
      // 目标由 100ms 停留防抖离散化，段内不会再变；变了下一次 targets 更新会重新起一段。
      const raw = toolbarTargetRef.current ?? anim.to;
      const p = Math.min(1, (performance.now() - t0) / flightMs);
      const k = 1 - Math.pow(1 - p, TOOLBAR_FLIGHT_EASE_POW);
      const nx = anim.start.x + (raw.x - anim.start.x) * k;
      const ny = anim.start.y + (raw.y - anim.start.y) * k;
      anim.pos.x = nx;
      anim.pos.y = ny;
      anim.v.x = 0;
      anim.v.y = 0;
      node.style.transform = `translate3d(${snapPx(nx)}px, ${snapPx(ny)}px, 0)`;
      const posMoving = Math.hypot(raw.x - nx, raw.y - ny) > 0.35;
      if (p < 1 || posMoving) {
        flightPacer.schedule();
      } else {
        toolbarAnimRef.current = null;
        toolbarLastTsRef.current = 0;
        toolbarVelRef.current = { x: 0, y: 0 };
        anim.v.x = 0;
        anim.v.y = 0;
        node.style.transform = `translate3d(${snapPx(raw.x)}px, ${snapPx(raw.y)}px, 0)`;
      }
    };
    // 位置/速度是跨帧、跨"目标更新"持久的（存在 ref 上）：拖动期每来一次 pointermove
    // 都会走 setToolbarTargetNow，若把速度状态挂在 anim 上，每次都会被打回初值，
    // 表现为"每帧减速到 0 再重新加速"的顿挫。
    toolbarPosRef.current = { x: start.x, y: start.y };
    toolbarAnimRef.current = {
      start,
      to: target0,
      t0,
      pos: toolbarPosRef.current,
      v: toolbarVelRef.current,
    };
    flightStepRef.current = step;
    flightPacer.schedule();
  }, [flightPacer]);

  /**
   * 事件期/React 期通用的目标更新入口。
   *
   * 一次指针事件里卡片是**逐个**进入选区的（命中顺序取决于几何与遍历顺序），
   * 而"每次选区变化就推一次目标"会让工具栏先看到"半张矩形"的目标、再看到完整目标，
   * 于是每次触发工具栏的动画起点/路径都不一样。
   * 所以这里只记录**最新**目标，真正写进跟随循环的那一步合并到下一帧执行：
   * 每一帧工具栏只看到该帧**最终**的选区包围盒，跟"卡片入框顺序"解耦。
   */
  const pendingTargetRef = useRef<{ x: number; y: number } | null>(null);
  const toolbarTargetRunRef = useRef<(t: { x: number; y: number }) => void>(
    () => {},
  );
  const targetPacer = useMemo(
    () =>
      createFramePacer(() => {
        const next = pendingTargetRef.current;
        if (next) toolbarTargetRunRef.current(next);
      }),
    [],
  );
  const setToolbarTargetNow = useCallback(
    (t: { x: number; y: number }) => {
      pendingTargetRef.current = t;
      targetPacer.schedule();
    },
    [targetPacer],
  );

  /** 把（已合并到本帧的）目标交给跟随：首次落位 / 重挂载起步 / 启动跟随循环 */
  const applyToolbarTarget = useCallback(
    (t: { x: number; y: number }) => {
      const node = toolbarElRef.current;
      if (!node) return;
      if (toolbarBoundElRef.current !== node) {
        // 元素重挂载（乱晃时选中集清空又填上，工具栏经 AnimatePresence 卸载/重挂）：
        // 从**上次的位置**起步飞过去，直接就位会让单帧位移冲到
        // 100px 量级（实测 6200px/s，远超速度上限），看起来就是"瞬移"。
        toolbarBoundElRef.current = node;
        const prev = toolbarPosRef.current;
        if (!prev) {
          toolbarPosRef.current = { x: snapPx(t.x), y: snapPx(t.y) };
          toolbarVelRef.current = { x: 0, y: 0 };
          node.style.transform = `translate3d(${snapPx(t.x)}px, ${snapPx(t.y)}px, 0)`;
          return;
        }
        node.style.transform = `translate3d(${snapPx(prev.x)}px, ${snapPx(prev.y)}px, 0)`;
        toolbarAnimRef.current = null;
        startToolbarFlight();
        return;
      }
      if (!toolbarPosRef.current) {
        toolbarPosRef.current = { x: snapPx(t.x), y: snapPx(t.y) };
        toolbarVelRef.current = { x: 0, y: 0 };
        node.style.transform = `translate3d(${snapPx(t.x)}px, ${snapPx(t.y)}px, 0)`;
        return;
      }
      // 目标变了 → 从当前位置重新起一段缓入缓出（目标已被 100ms 防抖离散化，
      // 段率 ≥100ms，所以不会再出现"每帧重启"那种顿挫）
      startToolbarFlight();
    },
    [startToolbarFlight],
  );
  toolbarTargetRunRef.current = (next) => {
    // 帧内合并：同一帧里的多次推只保留最后一个（选区提交/松手收尾都走这里）
    toolbarTargetRef.current = next;
    applyToolbarTarget(next);
  };

  // 框选过期清理：blocks 变化后移除已不存在的 id
  useEffect(() => {
    setSelectedIds((prev) => prev.filter((id) => blocks.some((b) => b.id === id)));
  }, [blocks]);

  useEffect(
    () => () => {
      marqueePacer.cancel();
      targetPacer.cancel();
      flightPacer.cancel();
    },
    [marqueePacer, targetPacer, flightPacer],
  );

  const onBodyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (viewAnimatingRef.current) return; // 视图切换动画期间不启动框选，避免命中到移动中的卡片
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.closest("[data-dnd-id], button, input, select, .bottom-row, .gs-root, [role='slider']")) return;
    const body = bodyRef.current;
    if (!body) return;
    // Portal（下拉选项等）不在滚动容器的 DOM 树内，从这里开始框选/捕获指针
    // 否则会把下拉选项的 pointerup 吸走，导致选项点不中
    if (!body.contains(t)) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* 捕获失败继续走元素事件 */
    }
    // marquee/toolbar 是 .tuning-scroll 的绝对定位子元素，会随内容滚动，
    // 因此坐标必须换算到滚动内容坐标系（可视坐标 + scrollTop/Left）。
    const { x, y } = contentPoint(body, e.clientX, e.clientY);
    marqueePacer.cancel();
    pendingMarqueeRef.current = null;
    marqueeStartRef.current = { x, y };
    hadToolbarRef.current = selectedIds.length > 0;
    setMarquee({ x1: x, y1: y, x2: x, y2: y });
  };

  const onBodyPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    lastClientRef.current = { x: e.clientX, y: e.clientY };
    const s = marqueeStartRef.current;
    const body = bodyRef.current;
    if (!s || !body) return;
    const { x, y } = contentPoint(body, e.clientX, e.clientY);
    pendingMarqueeRef.current = { x1: s.x, y1: s.y, x2: x, y2: y };
    armMarqueeFrame();
  };

  /** 帧合并的框选更新：pointermove 与「框选中滚动」共用同一条路径，跟随原生 rAF 提交 */
  marqueeFrameRef.current = () => {
    const m = pendingMarqueeRef.current;
    if (!m) return;
    applyMarqueeBox(m);
    // 实时框选：拖动过程中同步高亮被框住的卡片
    const body = bodyRef.current;
    if (!body) return;
    const now = performance.now();
    const hit = collectMarquee(m, body, viewRef.current, undefined, true);
    const next = hit.ids;
    // 实时高亮由 collectMarquee 直接改 DOM class；React 状态低频提交，松手再最终同步一次。
    if (now - lastLiveCommitRef.current > 90) {
      lastLiveCommitRef.current = now;
      /**
       * 拖动过程中**不允许**把选中集合提交成空：渲染条件里有
       * `selectedIds.length > 0`，一旦提交空集，工具栏会被 AnimatePresence
       * 卸载、下一帧再挂回来，观感是工具栏在拖动中忽隐忽现，
       * 而且重挂后会走"首次出现直接就位"，出现单帧几十像素的硬跳。
       * 抬手时才用最终结果收尾（那时允许清空，点空白=取消选择）。
       */
      if (next.length) setSelectedIds(next);
    }
    /**
     * 工具栏目标 = **对被框选卡片集合做 100ms 停留防抖**：
     * 目标一变就重置定时器，只有"框住的卡 100ms 没变"才采纳一次。
     * 这样拖动期不会去追"半张矩形"的中间态（那是入框次序造成的，
     * 每次都不一样），停住/稳定下来之后才飞一次，动画可复现。
     */
    if (hadToolbarRef.current && toolbarElRef.current && hit.box) {
      liveTargetRef.current = toolbarTargetFor(
        hit.box.minX,
        hit.box.maxX,
        hit.box.minY,
        hit.box.maxY,
        body.clientWidth,
        body.scrollHeight,
        toolbarW,
        toolbarH,
      );
      window.clearTimeout(liveTargetTimerRef.current);
      liveTargetTimerRef.current = window.setTimeout(() => {
        if (liveTargetRef.current) setToolbarTargetNow(liveTargetRef.current);
      }, TOOLBAR_TARGET_SETTLE_MS);
    }
  };
  const armMarqueeFrame = () => {
    marqueePacer.schedule();
  };
  armMarqueeRef.current = armMarqueeFrame;

  // 框选中滚动跟手：指针没动时 pointermove 不触发，框选矩形会停在旧的
  // 内容坐标上（滚动把内容抽走、矩形却不跟着走）。滚动回调里用最后的
  // client 坐标 + 当前 scroll 偏移重算，走同一条帧合并路径。
  // 用 window 捕获监听（scroll 不冒泡但捕获可达）：滚动容器在设备切换时
  // 会重挂载，直接绑 bodyRef 会挂在被卸载的旧节点上失效。
  useEffect(() => {
    const onScroll = (e: Event) => {
      const body = bodyRef.current;
      if (!body || e.target !== body) return;
      const s = marqueeStartRef.current;
      if (!s) return;
      const c = lastClientRef.current;
      const p = contentPoint(body, c.x, c.y);
      pendingMarqueeRef.current = {
        x1: s.x,
        y1: s.y,
        x2: p.x,
        y2: p.y,
      };
      armMarqueeRef.current();
    };
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () =>
      window.removeEventListener("scroll", onScroll, {
        capture: true,
      } as EventListenerOptions);
  }, []);

  const onBodyPointerUp = () => {
    marqueePacer.cancel();
    const s = marqueeStartRef.current;
    const body = bodyRef.current;
    // pendingMarqueeRef 在 pointermove 里同步写入最新坐标且只在抬手时清空，
    // 避免 rAF 提交 setMarquee 的窗口期里读到零尺寸旧值，把拖拽误判成点空白清空选择。
    const m = pendingMarqueeRef.current ?? marquee;
    pendingMarqueeRef.current = null;
    marqueeStartRef.current = null;
    lastLiveCommitRef.current = 0;
    // 收尾：清掉拖动期的停留防抖（下面会用最终命中集合直接写目标）
    window.clearTimeout(liveTargetTimerRef.current);
    liveTargetTimerRef.current = 0;
    setMarquee(null);
    if (!s || !body || !m) return;
    // 实时框选期间已同步；抬手用最终矩形收尾（点空白时 helper 返回空 = 清空选择）
    const hit = collectMarquee(m, body, viewRef.current, undefined, true);
    setSelectedIds(hit.ids);
    /**
     * 抬手时**必须**用最终命中集合再写一次目标。
     *
     * 否则最后一次写入可能仍是拖动途中某一帧的旧包围盒（例如少算一张卡），
     * 而拖动期的实时目标不会再次刷新，观感就是"松手后工具栏离卡片更近/更远"，
     * 且稳定复现（往下框一行再往上框时最明显）。
     */
    /**
     * 只有"拖动前工具栏已经存在"时才在这里补写目标。
     *
     * 去掉门槛（无条件写 + 强制重测几何）会让"先下后上"从 10px 变成 6px，
     * 说明这两条写入路径在同一帧里会互相覆盖，叠加无效。
     * 反向路径（先上后下）的 6px 是另一处成因，尚未定论。
     */
    if (hadToolbarRef.current && hit.box) {
      setToolbarTargetNow(
        toolbarTargetFor(
          hit.box.minX,
          hit.box.maxX,
          hit.box.minY,
          hit.box.maxY,
          body.clientWidth,
          body.scrollHeight,
          toolbarW,
          toolbarH,
        ),
      );
    }
  };

  const deleteSelectedCards = useCallback(() => {
    const ids = selectedIds;
    if (!ids.length) return;
    markDirty();
    setBlocks((prev) => prev.filter((b) => !ids.includes(b.id ?? "")));
    setSelectedIds([]);
  }, [selectedIds, markDirty]);

  const copySelectedToChannel = useCallback(
    (ch: string) => {
      const ids = selectedIds;
      if (!ids.length || !channelOn) return;
      const count = ids.length;
      if ((channelBandCounts[ch] ?? 0) + count > 31) {
        notify(t("notify.copyLimit", { count }));
        return;
      }
      markDirty();
      setBlocks((prev) => [
        ...prev,
        ...prev
          .filter((b) => ids.includes(b.id ?? ""))
          .map((b) => ({
            ...b,
            id: crypto.randomUUID(),
            group: undefined,
            channel: ch,
          })),
      ]);
      setSelectedIds([]);
      setActiveChannel(ch);
      setCopyOpen(false);
      notify(t("notify.copied", { count, ch: channelLabel(ch) }));
    },
    [selectedIds, channelOn, channelBandCounts, markDirty, notify, setActiveChannel],
  );

  useEffect(() => {
    if (!copyOpen) return;
    const close = (e: PointerEvent) => {
      const t = e.target;
      // 菜单是 portal 到 body 的（见 SelectionToolbar），不在 `.sel-copy` 子树里：
      // 漏了 `.sel-copy-menu` 这一条，点在菜单项上会先被判成"点外面"而卸载菜单，
      // 后面的 click 就没元素可派，复制直接失效。
      if (t instanceof Element && (t.closest(".sel-copy") || t.closest(".sel-copy-menu")))
        return;
      setCopyOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [copyOpen]);

  /**
   * 工具栏尺寸实测（宽度/高度都参与"内缩 8px"的夹取）。
   *
   * 盯的是**元素本身**，所以没有 deps、每轮渲染只做一次 ref 比较。避免拿
   * `selectedIds.length > 0` 之类当 deps：工具栏要等 `selGeom` 算出来才挂载，而 `selGeom`
   * 是**被动** effect 的产物，比 layout effect 晚一轮；按布尔量做 deps 的话，effect 会在
   * 元素还不存在的那个 commit 跑一次、`el` 为 null 直接 return，之后再也不会重跑，尺寸就
   * 永远停在兜底值（280×64）。通道选择器会把工具栏拉宽到远超兜底值，首次框选的右边界便按
   * 280 去算，工具栏直接顶出 8px 内缩线；等取消一次时退场动画期间元素还挂着，effect 才补上
   * ResizeObserver，所以第二次才正常。"只有首次出界"由此而来。
   */
  const toolbarRoRef = useRef<ResizeObserver | null>(null);
  const toolbarRoElRef = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const el = toolbarElRef.current;
    if (toolbarRoElRef.current === el) return; // 已经盯着它（含两者同为 null 的未挂载态）
    toolbarRoRef.current?.disconnect();
    toolbarRoRef.current = null;
    toolbarRoElRef.current = el;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      const w = entries[0]?.contentRect.width;
      if (h && h > 0) setToolbarH((prev) => (prev === h ? prev : h));
      if (w && w > 0) setToolbarW((prev) => (prev === w ? prev : w));
    });
    ro.observe(el);
    toolbarRoRef.current = ro;
    // 元素刚出现：ResizeObserver 的首帧回调要等下一次布局，这里**同步**量一次，
    // 让首次落位就用真实尺寸。否则会先拿兜底尺寸算目标、落位后再飞回来，就是"出界然后再收回"。
    const r = el.getBoundingClientRect();
    if (r.width > 0) setToolbarW((prev) => (prev === r.width ? prev : r.width));
    if (r.height > 0) setToolbarH((prev) => (prev === r.height ? prev : r.height));
  });

  // 选中工具栏几何：按选中卡片包围盒宽度取水平中心，下边距按网格行高动态计算
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || selectedIds.length === 0) {
      setSelGeom(null);
      setSelGeomReady(true);
      return;
    }
    setSelGeom(measureSelectionGeom(body, selectedIds, viewRef.current));
    setSelGeomReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds, blocks, selGeomTick]);

  // 工具栏目标位置（选中范围变化后用于飞行）
  const toolbarTarget = useMemo(
    () => (selGeom ? toolbarTargetFromGeom(selGeom, toolbarW, toolbarH) : null),
    [selGeom, toolbarH, toolbarW],
  );

  /**
   * 目标位置来自 React 的那条通路：选中集合/尺寸变化时更新目标。
   *
   * 位移由一条连续的弹簧跟随驱动。每换目标重启一段 400ms 缓出飞行会让工具栏在
   * 框选拖动中反复加速/停顿（观感既卡又生硬）。
   * 目标可以随时被覆盖（拖动期甚至逐帧覆盖，见 onBodyPointerMove）。
   */
  useLayoutEffect(() => {
    /**
     * 框选进行中：目标只由"逐帧实时命中包围盒"那一路写。
     *
     * React 这一路的 selGeom 是按提交后的 selectedIds 算的，而拖动期提交被节流
     * 到 90ms，因此它写下的往往是**上一段落点**；两路交替写会把工具栏来回拽，
     * 观感就是"把经过的每个落点都执行一遍"而不是追踪当前落点。
     */
    if (marqueeStartRef.current) return;
    if (!toolbarTarget) {
      flightPacer.cancel();
      toolbarAnimRef.current = null;
      toolbarTargetRef.current = null;
      toolbarPosRef.current = null;
      toolbarLastTsRef.current = 0;
      return;
    }
    setToolbarTargetNow(toolbarTarget);
    // toolbarHidden 变化时也要让目标重新生效（隐藏期间元素可能被卸载重挂）
  }, [toolbarTarget, toolbarHidden, setToolbarTargetNow]);

  useEffect(
    () => () => {
      flightPacer.cancel();
      toolbarAnimRef.current = null;
    },
    [flightPacer],
  );

  // 稳定引用：App 的同步 effect 以这两个回调为依赖，每次渲染新引用会反复执行。
  const cancelToolbarAnim = useCallback(() => {
    flightPacer.cancel();
    toolbarAnimRef.current = null;
    toolbarLastTsRef.current = 0;
  }, [flightPacer]);
  const bumpSelGeomTick = useCallback(() => setSelGeomTick((v) => v + 1), []);

  return {
    selectedIds,
    setSelectedIds,
    copyOpen,
    setCopyOpen,
    marquee,
    marqueeBoxRef,
    marqueeToolbarSuppressed: !!marquee && !hadToolbarRef.current,
    selGeom,
    selGeomReady,
    selGeomTick,
    onBodyPointerDown,
    onBodyPointerMove,
    onBodyPointerUp,
    deleteSelectedCards,
    copySelectedToChannel,
    toolbarElRef,
    toolbarH,
    toolbarW,
    toolbarTarget,
    cancelToolbarAnim,
    bumpSelGeomTick,
  };
}
