// Interactive controller for the Living Tree (#tree-modal) visual network navigator.
import {
  baseViewBoxDims,
  buildTreeGraph,
  leafT,
  renderTreeInspectorHtml,
  renderTreeSvg,
  viewBoxFor,
  type TreeGraphModel,
  type TreePeerInput,
  type TreeScope,
  type TreeSelection,
  type TreeViewMode,
} from "./treeGraph.ts";
import { buildGrowthSeries, chartPoint, dayAtX, readGrowth, renderTreeChartsHtml, type GrowthKey, type GrowthMode, type GrowthSeries } from "./treeCharts.ts";
import { escapeHtml } from "./html.ts";
import { simStep, type SimNode, type SimRect } from "./treeSim.ts";
import type { Life } from "./livingPosts.ts";
import type { Community, Post } from "./types.ts";
import { onUiLang, t, uiLocale } from "./i18n.ts";

export interface TreePageDeps {
  getPosts: () => Post[];
  getCommunities: () => Community[];
  getPeers: () => TreePeerInput[];
  lifeOf: (post: Post) => Life | null;
  livingParts: (post: Post) => { strip: string; button: string } | null;
  onWater: (btn: HTMLElement) => Promise<void>;
  getMyPubkey: () => string;
  getMyName: () => string;
  getDisplayName: (pk: string) => string;
  refreshNetwork?: () => Promise<void>;
  onOpenPost: (postId: string, author: string) => void;
  onOpenProfile: (pubkey: string) => void;
  onOpenCommunity: (commId: string) => void;
  onOpenMilestones: () => void;
}

let deps: TreePageDeps | null = null;
let mode: TreeViewMode = "full";
let scope: TreeScope = "all";
let communityFilter = "";
let searchQuery = "";
let focusAuthor: string | null = null;
let selection: TreeSelection = null;
let timeProgress = 1;
let zoom = 1;
let panX = 0;
let panY = 0;
let growthRaf: number | null = null;
let lastModel: TreeGraphModel | null = null;
let initialized = false;

type TreeTab = "tree" | "charts";
let tab: TreeTab = "tree";
let chartMode: GrowthMode = "totals";
let chartSeries: GrowthSeries | null = null;
let chartWidth = 0;
let chartDay = -1; // the day the headings and the slider show

// ---- Physics: buds spring to their spot on the tree and push each other away, like a force graph (treeSim.ts) ----
const BLOOM_SHIFT = 0.72;
let simRepulsion = 1;
let simNodes: SimNode[] = [];
let simRects: SimRect[] = [];
/** per post: the elements to move, by index in lastModel.posts */
let simEls: Element[][] = [];
const simByKey = new Map<string, SimNode>(); // kept across redraws, so a selection or a sync does not snap them back
let simRaf: number | null = null;
let simDragging = false;
const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function applySim() {
  const posts = lastModel?.posts;
  if (!posts) return;
  simNodes.forEach((n, i) => {
    const p = posts[i];
    const dx = n.x - p.x;
    const dy = n.y - p.y;
    for (const el of simEls[i] ?? []) {
      if (el.classList.contains("tree-post-branch"))
        el.setAttribute("d", `M${p.startX} ${p.startY} Q${(p.ctrlX + dx / 2).toFixed(1)} ${(p.ctrlY + dy / 2).toFixed(1)} ${n.x.toFixed(1)} ${n.y.toFixed(1)}`);
      else if (el.classList.contains("tree-bloom"))
        el.setAttribute("transform", `translate(${(n.x + p.radius * BLOOM_SHIFT).toFixed(1)} ${(n.y - p.radius * BLOOM_SHIFT).toFixed(1)})`);
      else if (el.classList.contains("tree-post-node")) el.setAttribute("transform", `translate(${dx.toFixed(1)} ${dy.toFixed(1)})`);
      else {
        // a reply leaf: the branch point at t moves by t times the bud's shift (see spreadPostEnds)
        const ci = Number((el as HTMLElement).dataset.leafIndex);
        const l = p.leaves[ci];
        if (!l) continue;
        const t = leafT(ci, p.leaves.length);
        el.setAttribute("transform", `translate(${(l.branchX + dx * t).toFixed(1)} ${(l.branchY + dy * t).toFixed(1)}) rotate(${((l.angle * 180) / Math.PI).toFixed(1)})`);
      }
    }
  });
}

function runSim() {
  if (simRaf !== null || !simNodes.length) return;
  const tick = () => {
    simRaf = null;
    if (!isTreeOpen() || tab !== "tree" || growthRaf !== null) return;
    const energy = simStep(simNodes, simRects, simRepulsion);
    applySim();
    if (energy > 0.002 || simDragging) simRaf = requestAnimationFrame(tick);
  };
  simRaf = requestAnimationFrame(tick);
}

/** After a redraw: hook the new SVG to the physics. New buds start at their bough and spring out. */
function attachSim(model: TreeGraphModel) {
  const svg = getTreeSvgEl();
  if (!svg || growthRaf !== null || mode === "roots") {
    simNodes = [];
    return;
  }
  const still = reducedMotion();
  simNodes = model.posts.map((p) => {
    const key = `${p.author}:${p.id}`;
    const old = simByKey.get(key);
    const n: SimNode = old
      ? { ...old, ax: p.x, ay: p.y, r: p.radius, pinned: false }
      : { x: still ? p.x : p.startX, y: still ? p.y : p.startY, vx: 0, vy: 0, ax: p.x, ay: p.y, r: p.radius, pinned: false };
    simByKey.set(key, n);
    return n;
  });
  simRects = model.boughs.map((b) => ({ x: b.x, y: b.y - 1, w: 84, h: 20 }));
  simEls = model.posts.map(() => []);
  const leafCount = new Map<number, number>();
  svg.querySelectorAll<SVGElement>("[data-sim]").forEach((el) => {
    const i = Number(el.dataset.sim);
    if (el.classList.contains("tree-comment-leaf")) {
      const ci = leafCount.get(i) ?? 0; // leaves are drawn in their branch's order
      leafCount.set(i, ci + 1);
      el.dataset.leafIndex = String(ci);
    }
    simEls[i]?.push(el);
  });
  if (still) {
    // no animation: settle at once
    for (let k = 0; k < 300 && simStep(simNodes, simRects, simRepulsion) > 0.002; k++);
    applySim();
    return;
  }
  applySim();
  runSim();
}

function svgPoint(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; y: number } | null {
  const m = svg.getScreenCTM();
  if (!m) return null;
  const pt = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
  return { x: pt.x, y: pt.y };
}

const treeModal = () => document.getElementById("tree-modal") as HTMLElement | null;
const isTreeOpen = () => {
  const el = treeModal();
  return !!el && el.style.display !== "none" && el.style.display !== "";
};

function stopGrowthAnimation() {
  if (growthRaf !== null) {
    cancelAnimationFrame(growthRaf);
    growthRaf = null;
  }
  const playBtn = document.getElementById("tree-play-growth-btn");
  if (playBtn) {
    playBtn.textContent = t("▶ Watch Grow");
    playBtn.setAttribute("aria-pressed", "false");
  }
}

function updateTimeControls(model: TreeGraphModel) {
  const slider = document.getElementById("tree-time-slider") as HTMLInputElement | null;
  const label = document.getElementById("tree-time-label");
  if (slider) {
    slider.max = "100"; // before the value: Charts sets one step per day
    slider.removeAttribute("aria-valuetext");
    const val = String(Math.round(timeProgress * 100));
    if (slider.value !== val) slider.value = val;
  }
  if (label) {
    if (timeProgress >= 0.995) {
      label.textContent = t("Now · 100%");
    } else {
      const d = new Date(model.cutoffTs);
      const dateStr = Number.isFinite(d.getTime())
        ? d.toLocaleDateString(uiLocale(), { month: "short", day: "numeric" })
        : "";
      label.textContent = `${dateStr ? `${dateStr} · ` : ""}${Math.round(timeProgress * 100)}%`;
    }
  }
}

function populateCommunitySelect(communities: Community[]) {
  const sel = document.getElementById("tree-comm-select") as HTMLSelectElement | null;
  if (!sel) return;
  const sorted = [...communities].sort((a, b) => (b.members?.length ?? 0) - (a.members?.length ?? 0));
  const desired = communityFilter;
  const optionsHtml =
    `<option value="">${escapeHtml(t("All boughs & communities"))}</option>` +
    sorted.map((c) => `<option value="${escapeHtml(c.id)}">r/${escapeHtml(c.slug)}</option>`).join("");
  if (sel.innerHTML !== optionsHtml) sel.innerHTML = optionsHtml;
  sel.value = sorted.some((c) => c.id === desired) ? desired : "";
  if (sel.value !== communityFilter) communityFilter = sel.value;
}

function renderTreeView(cachedData?: { posts: Post[]; communities: Community[]; peers: TreePeerInput[] }) {
  if (!deps || tab !== "tree") return;
  const posts = cachedData?.posts ?? deps.getPosts();
  const communities = cachedData?.communities ?? deps.getCommunities();
  const peers = cachedData?.peers ?? deps.getPeers();
  populateCommunitySelect(communities);

  const model = buildTreeGraph({
    posts,
    communities,
    peers,
    myPubkey: deps.getMyPubkey(),
    myName: deps.getMyName(),
    mode,
    scope,
    communityFilter,
    searchQuery,
    focusAuthor,
    timeProgress,
    selection,
    lifeOf: deps.lifeOf,
  });
  lastModel = model;

  const pill = document.getElementById("tree-stage-pill");
  if (pill) {
    pill.textContent = t("{stage} · {users} roots · {posts} posts", { stage: model.stage.name, users: model.stats.users, posts: model.stats.posts });
  }

  const svgHost = document.getElementById("tree-svg-container");
  if (svgHost) {
    svgHost.innerHTML = renderTreeSvg(model, { mode, selection, zoom, panX, panY });
    attachSim(model);
  }

  const inspector = document.getElementById("tree-inspector");
  if (inspector) {
    inspector.innerHTML = renderTreeInspectorHtml(model, selection, posts, communities, deps.getDisplayName, deps.livingParts);
  }

  updateTimeControls(model);
}

function renderCharts() {
  if (!deps) return;
  chartSeries = buildGrowthSeries(deps.getPosts(), deps.getPeers(), Date.now(), chartMode);
  drawCharts();
}

function drawCharts() {
  const host = document.getElementById("tree-charts");
  if (!host || !chartSeries) return;
  chartWidth = host.clientWidth;
  document.getElementById("tree-charts-body")!.innerHTML = renderTreeChartsHtml(chartSeries, chartWidth);
  const days = chartSeries.days.length;
  document.getElementById("tree-growth-bar")!.hidden = !days;
  document.getElementById("tree-chart-modes")!.hidden = !days;
  if (!days) return stopGrowthAnimation();
  (document.getElementById("tree-time-slider") as HTMLInputElement).max = String(days - 1);
  chartDay = -1;
  placeCursor();
}

/** Moves the line's end, the cursor and the dot of every chart to `timeProgress`; the SVG is not rebuilt. */
function placeCursor() {
  const s = chartSeries;
  if (!s?.days.length) return;
  const pos = timeProgress * (s.days.length - 1);
  const day = Math.round(pos);
  const shownPos = growthRaf !== null && !reducedMotion() ? pos : day;
  const reading = day === chartDay ? null : readGrowth(s, day);
  chartDay = day;
  document.querySelectorAll<HTMLElement>("#tree-charts [data-chart]").forEach((chart) => {
    const key = chart.dataset.chart as GrowthKey;
    const { x, y } = chartPoint(s, key, shownPos, chartWidth);
    chart.querySelector(".tree-chart-clip")?.setAttribute("width", String(x));
    const cursor = chart.querySelector(".tree-chart-cursor");
    cursor?.setAttribute("x1", String(x));
    cursor?.setAttribute("x2", String(x));
    const dot = chart.querySelector(".tree-chart-dot");
    dot?.setAttribute("cx", String(x));
    dot?.setAttribute("cy", String(y));
    if (!reading) return;
    chart.querySelector("[data-chart-total]")!.textContent = reading.figures[key].total;
    chart.querySelector("[data-chart-added]")!.textContent = reading.figures[key].added;
  });
  if (!reading) return;
  document.getElementById("tree-time-label")!.textContent = reading.date;
  const slider = document.getElementById("tree-time-slider") as HTMLInputElement;
  slider.value = String(day);
  slider.setAttribute("aria-valuetext", reading.valueText);
}

const renderTab = () => (tab === "charts" ? renderCharts() : renderTreeView());

function setTab(next: TreeTab, focus = false) {
  stopGrowthAnimation();
  tab = next;
  document.querySelectorAll<HTMLButtonElement>("[data-tree-tab]").forEach((btn) => {
    const selected = btn.dataset.treeTab === tab;
    btn.setAttribute("aria-selected", String(selected));
    btn.tabIndex = selected ? 0 : -1;
    if (selected && focus) btn.focus();
  });
  for (const id of ["tree-toolbar", "tree-workspace", "tree-repulsion", "tree-stage-pill"]) document.getElementById(id)!.hidden = tab === "charts";
  document.getElementById("tree-charts")!.hidden = tab === "tree";
  document.getElementById("tree-growth-bar")!.hidden = false;
  renderTab();
}

function getTreeSvgEl(): SVGSVGElement | null {
  const svgHost = document.getElementById("tree-svg-container");
  return svgHost?.querySelector<SVGSVGElement>("svg.radica-tree-svg") ?? null;
}

function applySvgViewBoxOnly() {
  if (!lastModel) return renderTreeView();
  const svg = getTreeSvgEl();
  if (svg) {
    svg.style.transform = "";
    svg.setAttribute("viewBox", viewBoxFor(mode, zoom, panX, panY));
  } else {
    renderTreeView();
  }
}

function setMode(nextMode: TreeViewMode) {
  mode = nextMode;
  document.querySelectorAll<HTMLButtonElement>("[data-tree-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.treeMode === mode);
  });
  zoom = 1;
  panX = 0;
  panY = 0;
  renderTreeView();
}

function setScope(nextScope: TreeScope) {
  scope = nextScope;
  document.querySelectorAll<HTMLButtonElement>("[data-tree-scope]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.treeScope === scope);
  });
  renderTreeView();
}

function startGrowthAnimation() {
  if (growthRaf !== null) {
    stopGrowthAnimation();
    if (tab === "charts") placeCursor(); // settles on a whole day
    return;
  }
  const playBtn = document.getElementById("tree-play-growth-btn");
  if (playBtn) {
    playBtn.textContent = t("⏸ Pause");
    playBtn.setAttribute("aria-pressed", "true");
  }
  if (timeProgress >= 0.99) timeProgress = tab === "charts" ? 0 : 0.02;
  if (tab === "charts") renderCharts();
  simByKey.clear();
  const startProgress = timeProgress;
  const durationMs = Math.max(1800, (1 - startProgress) * 7000);
  const startTs = performance.now();
  const isMobileLike =
    window.innerWidth <= 768 || (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches);
  const minFrameMs = isMobileLike && tab === "tree" ? 50 : 0;
  let lastRenderTs = 0;

  const cachedData = deps && tab === "tree"
    ? {
        posts: deps.getPosts(),
        communities: deps.getCommunities(),
        peers: deps.getPeers(),
      }
    : undefined;

  const step = (now: number) => {
    if (!isTreeOpen()) {
      stopGrowthAnimation();
      return;
    }
    const elapsed = now - startTs;
    const frac = Math.min(1, elapsed / durationMs);
    // Smooth easeInOut curve for natural botanical germination, growth, and gentle settling
    const eased = frac < 0.5 ? 2 * frac * frac : 1 - Math.pow(-2 * frac + 2, 2) / 2;
    timeProgress = Math.min(1, startProgress + (1 - startProgress) * eased);
    if (frac >= 1 || now - lastRenderTs >= minFrameMs) {
      lastRenderTs = now;
      if (tab === "charts") placeCursor();
      else renderTreeView(cachedData);
    }
    if (frac < 1) {
      growthRaf = requestAnimationFrame(step);
    } else {
      timeProgress = 1;
      stopGrowthAnimation();
      if (tab === "charts") placeCursor();
      else renderTreeView();
    }
  };
  growthRaf = requestAnimationFrame(step);
}

function handleNodeSelect(nodeEl: Element) {
  const el = nodeEl as HTMLElement;
  const kind = el.dataset.nodeType;
  if (kind === "post" && el.dataset.postId && el.dataset.author) {
    selection = { type: "post", postId: el.dataset.postId, author: el.dataset.author };
    focusAuthor = null;
  } else if (kind === "comment" && el.dataset.postId && el.dataset.commentId && el.dataset.author) {
    selection = {
      type: "comment",
      postId: el.dataset.postId,
      commentId: el.dataset.commentId,
      author: el.dataset.author,
    };
    focusAuthor = null;
  } else if (kind === "root" && el.dataset.pubkey) {
    selection = { type: "root", pubkey: el.dataset.pubkey };
    focusAuthor = el.dataset.pubkey;
  } else if (kind === "bough" && el.dataset.boughId) {
    selection = { type: "bough", boughId: el.dataset.boughId };
    focusAuthor = null;
  }
  renderTreeView();
}

function handleNodeDoubleClick(nodeEl: Element) {
  if (!deps) return;
  const el = nodeEl as HTMLElement;
  const kind = el.dataset.nodeType;
  if (kind === "post" && el.dataset.postId && el.dataset.author) {
    deps.onOpenPost(el.dataset.postId, el.dataset.author);
  } else if (kind === "comment" && el.dataset.postId) {
    const post = deps.getPosts().find((p) => p.id === el.dataset.postId);
    if (post) deps.onOpenPost(post.id, post.author);
  } else if (kind === "root" && el.dataset.pubkey) {
    deps.onOpenProfile(el.dataset.pubkey);
  } else if (kind === "bough" && el.dataset.boughId && !el.dataset.boughId.startsWith("bough:")) {
    deps.onOpenCommunity(el.dataset.boughId);
  }
}

export function initTreePage(nextDeps: TreePageDeps): void {
  deps = nextDeps;
  if (initialized) return;
  initialized = true;
  onUiLang(() => {
    const playBtn = document.getElementById("tree-play-growth-btn");
    if (playBtn) playBtn.textContent = growthRaf !== null ? t("⏸ Pause") : t("▶ Watch Grow");
    refreshTreePageIfOpen();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-tree-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.treeMode as TreeViewMode;
      if (m) setMode(m);
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-tree-scope]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const s = btn.dataset.treeScope as TreeScope;
      if (s) setScope(s);
    });
  });

  document.getElementById("tree-comm-select")?.addEventListener("change", (e) => {
    communityFilter = (e.target as HTMLSelectElement).value;
    selection = null;
    renderTreeView();
  });

  let searchTimer = 0;
  document.getElementById("tree-search-input")?.addEventListener("input", (e) => {
    searchQuery = (e.target as HTMLInputElement).value;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => renderTreeView(), 90);
  });

  document.getElementById("tree-time-slider")?.addEventListener("input", (e) => {
    stopGrowthAnimation();
    const slider = e.target as HTMLInputElement;
    timeProgress = Number(slider.value) / Number(slider.max);
    if (tab === "charts") placeCursor();
    else renderTreeView();
  });

  const tablist = document.getElementById("tree-tabs");
  tablist?.addEventListener("click", (e) => {
    const next = (e.target as HTMLElement).closest<HTMLElement>("[data-tree-tab]")?.dataset.treeTab as TreeTab | undefined;
    if (next && next !== tab) setTab(next);
  });
  tablist?.addEventListener("keydown", (e) => {
    let next: TreeTab;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") next = tab === "tree" ? "charts" : "tree"; // two tabs: both arrows wrap to the other
    else if (e.key === "Home") next = "tree";
    else if (e.key === "End") next = "charts";
    else return;
    e.preventDefault();
    if (next !== tab) setTab(next, true);
  });

  const modeButtons = document.querySelectorAll<HTMLButtonElement>("[data-chart-mode]");
  modeButtons.forEach((btn) =>
    btn.addEventListener("click", () => {
      chartMode = btn.dataset.chartMode as GrowthMode;
      modeButtons.forEach((b) => {
        b.classList.toggle("active", b === btn);
        b.setAttribute("aria-pressed", String(b === btn));
      });
      renderCharts();
    }),
  );

  const charts = document.getElementById("tree-charts");
  if (charts) {
    const moveCursorTo = (e: PointerEvent) => {
      const svg = (e.target as Element).closest(".tree-chart-svg");
      if (!svg || !chartSeries) return;
      if (e.type === "pointerdown") stopGrowthAnimation();
      else if (growthRaf !== null) return;
      timeProgress = dayAtX(chartSeries, e.clientX - svg.getBoundingClientRect().left, chartWidth) / (chartSeries.days.length - 1);
      placeCursor();
    };
    charts.addEventListener("pointerdown", moveCursorTo);
    charts.addEventListener("pointermove", moveCursorTo);
    new ResizeObserver(() => {
      // 0 while the page or the tab is hidden
      if (charts.clientWidth && charts.clientWidth !== chartWidth) drawCharts();
    }).observe(charts);
  }

  document.getElementById("tree-repulsion-slider")?.addEventListener("input", (e) => {
    simRepulsion = Number((e.target as HTMLInputElement).value);
    runSim();
  });

  document.getElementById("tree-play-growth-btn")?.addEventListener("click", () => {
    startGrowthAnimation();
  });

  document.getElementById("tree-zoom-in-btn")?.addEventListener("click", () => {
    zoom = Math.min(3.5, zoom * 1.25);
    applySvgViewBoxOnly();
  });
  document.getElementById("tree-zoom-out-btn")?.addEventListener("click", () => {
    zoom = Math.max(0.5, zoom / 1.25);
    applySvgViewBoxOnly();
  });
  document.getElementById("tree-zoom-reset-btn")?.addEventListener("click", () => {
    zoom = 1;
    panX = 0;
    panY = 0;
    applySvgViewBoxOnly();
  });

  const canvasWrap = document.getElementById("tree-canvas-wrap");
  if (canvasWrap) {
    const pointers = new Map<number, { x: number; y: number }>();
    let moved = false;
    let gestureRect: DOMRect | null = null;
    let originZoom = zoom;
    let originPanX = panX;
    let originPanY = panY;
    let panAnchorX = 0;
    let panAnchorY = 0;
    let pinchDist0 = 0;
    let pinchMid0X = 0;
    let pinchMid0Y = 0;
    let previewTx = 0;
    let previewTy = 0;
    let previewScale = 1;
    let transformRaf: number | null = null;
    let wheelRaf: number | null = null;

    const getScaleFit = (rect: DOMRect) => {
      const [, , baseW, baseH] = baseViewBoxDims(mode);
      if (rect.width <= 0 || rect.height <= 0) return 1;
      return Math.min(rect.width / baseW, rect.height / baseH);
    };

    const schedulePreviewTransform = () => {
      if (transformRaf !== null) return;
      transformRaf = requestAnimationFrame(() => {
        transformRaf = null;
        const svg = getTreeSvgEl();
        if (!svg) return;
        svg.style.transformOrigin = "center center";
        svg.style.transform = `translate3d(${previewTx.toFixed(1)}px, ${previewTy.toFixed(1)}px, 0) scale(${previewScale.toFixed(4)})`;
      });
    };

    const resetGestureBaseline = () => {
      gestureRect = canvasWrap.getBoundingClientRect();
      originZoom = zoom;
      originPanX = panX;
      originPanY = panY;
      previewTx = 0;
      previewTy = 0;
      previewScale = 1;
      const pts = [...pointers.values()];
      if (pts.length === 1) {
        panAnchorX = pts[0].x;
        panAnchorY = pts[0].y;
      } else if (pts.length >= 2) {
        const cx = gestureRect.left + gestureRect.width / 2;
        const cy = gestureRect.top + gestureRect.height / 2;
        pinchDist0 = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        pinchMid0X = (pts[0].x + pts[1].x) / 2 - cx;
        pinchMid0Y = (pts[0].y + pts[1].y) / 2 - cy;
      }
    };

    const commitGestureTransform = () => {
      if (transformRaf !== null) {
        cancelAnimationFrame(transformRaf);
        transformRaf = null;
      }
      if (gestureRect && (previewTx !== 0 || previewTy !== 0 || previewScale !== 1)) {
        const scaleFit = getScaleFit(gestureRect);
        const nextZoom = Math.max(0.5, Math.min(3.5, originZoom * previewScale));
        panX = originPanX + previewTx / (scaleFit * nextZoom);
        panY = originPanY + previewTy / (scaleFit * nextZoom);
        zoom = nextZoom;
      }
      previewTx = 0;
      previewTy = 0;
      previewScale = 1;
      applySvgViewBoxOnly();
    };

    // dragging a bud pulls it (and pushes its neighbours); on release it springs back to the tree
    let drag: { pointerId: number; node: SimNode; x0: number; y0: number } | null = null;
    canvasWrap.addEventListener("pointerdown", (e) => {
      if ((e.target as HTMLElement).closest(".tree-zoom-controls")) return;
      const bud = (e.target as Element).closest<SVGElement>(".tree-post-node[data-sim]");
      const node = bud ? simNodes[Number(bud.dataset.sim)] : undefined;
      if (node && pointers.size === 0) {
        drag = { pointerId: e.pointerId, node, x0: e.clientX, y0: e.clientY };
        moved = false;
        return;
      }
      if (pointers.size === 0) {
        moved = false;
      } else {
        commitGestureTransform();
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      canvasWrap.classList.add("is-interacting");
      resetGestureBaseline();
    });

    window.addEventListener("pointermove", (e) => {
      if (drag && drag.pointerId === e.pointerId) {
        if (!moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) <= 4) return;
        const svg = getTreeSvgEl();
        const pt = svg && svgPoint(svg, e.clientX, e.clientY);
        if (!pt) return;
        moved = true;
        simDragging = true;
        drag.node.pinned = true;
        drag.node.x = pt.x;
        drag.node.y = pt.y;
        runSim();
        return;
      }
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!gestureRect) gestureRect = canvasWrap.getBoundingClientRect();

      const pts = [...pointers.values()];
      if (pts.length === 1) {
        const dx = pts[0].x - panAnchorX;
        const dy = pts[0].y - panAnchorY;
        if (Math.hypot(dx, dy) > 5) moved = true;
        if (!moved) return;
        previewTx = dx;
        previewTy = dy;
        previewScale = 1;
        schedulePreviewTransform();
      } else if (pts.length >= 2) {
        moved = true;
        const cx = gestureRect.left + gestureRect.width / 2;
        const cy = gestureRect.top + gestureRect.height / 2;
        const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) / 2 - cx;
        const midY = (pts[0].y + pts[1].y) / 2 - cy;
        const targetZoom = Math.max(0.5, Math.min(3.5, originZoom * (dist / pinchDist0)));
        previewScale = targetZoom / originZoom;
        previewTx = midX - previewScale * pinchMid0X;
        previewTy = midY - previewScale * pinchMid0Y;
        schedulePreviewTransform();
      }
    });

    const endPointer = (e: PointerEvent) => {
      if (drag && drag.pointerId === e.pointerId) {
        drag.node.pinned = false;
        drag = null;
        simDragging = false;
        runSim();
        return;
      }
      if (!pointers.has(e.pointerId)) return;
      commitGestureTransform();
      pointers.delete(e.pointerId);
      if (pointers.size > 0) {
        resetGestureBaseline();
      } else {
        canvasWrap.classList.remove("is-interacting");
        gestureRect = null;
      }
    };

    window.addEventListener("pointerup", endPointer);
    window.addEventListener("pointercancel", endPointer);

    canvasWrap.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        zoom = Math.max(0.5, Math.min(3.5, zoom * factor));
        if (wheelRaf === null) {
          wheelRaf = requestAnimationFrame(() => {
            wheelRaf = null;
            applySvgViewBoxOnly();
          });
        }
      },
      { passive: false }
    );

    canvasWrap.addEventListener("click", (e) => {
      if (moved) {
        moved = false;
        return;
      }
      if ((e.target as HTMLElement).closest(".tree-zoom-controls")) return;
      const node = (e.target as Element).closest(".tree-node");
      if (node) {
        handleNodeSelect(node);
      } else if (selection || focusAuthor) {
        selection = null;
        focusAuthor = null;
        renderTreeView();
      }
    });

    canvasWrap.addEventListener("dblclick", (e) => {
      const node = (e.target as Element).closest(".tree-node");
      if (node) handleNodeDoubleClick(node);
    });

    canvasWrap.addEventListener("keydown", (e) => {
      const node = (e.target as Element).closest(".tree-node");
      if (node && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        handleNodeSelect(node);
      }
    });
  }

  document.getElementById("tree-inspector")?.addEventListener("click", (e) => {
    if (!deps) return;
    const person = (e.target as HTMLElement).closest<HTMLElement>(".author-clickable")?.dataset.author;
    if (person) return deps.onOpenProfile(person);
    const btn = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!btn) return;

    if (btn.classList.contains("lv-water")) {
      void deps.onWater(btn).then(refreshTreePageIfOpen);
      return;
    }
    if (btn.dataset.treeClearSelection) {
      selection = null;
      focusAuthor = null;
      renderTreeView();
      return;
    }
    if (btn.dataset.treeOpenPost && btn.dataset.treeAuthor) {
      deps.onOpenPost(btn.dataset.treeOpenPost, btn.dataset.treeAuthor);
      return;
    }
    if (btn.dataset.treeOpenProfile) {
      deps.onOpenProfile(btn.dataset.treeOpenProfile);
      return;
    }
    if (btn.dataset.treeOpenComm) {
      deps.onOpenCommunity(btn.dataset.treeOpenComm);
      return;
    }
    if (btn.dataset.treeFilterComm) {
      communityFilter = btn.dataset.treeFilterComm;
      selection = null;
      renderTreeView();
      return;
    }
    if (btn.dataset.treeFocusAuthor) {
      const pk = btn.dataset.treeFocusAuthor;
      focusAuthor = focusAuthor === pk ? null : pk;
      selection = { type: "root", pubkey: pk };
      renderTreeView();
      return;
    }
    if (btn.dataset.treeSelectPost && btn.dataset.treeAuthor) {
      selection = { type: "post", postId: btn.dataset.treeSelectPost, author: btn.dataset.treeAuthor };
      focusAuthor = null;
      renderTreeView();
      return;
    }
    if (btn.dataset.treeSelectComment && btn.dataset.treePostId && btn.dataset.treeAuthor) {
      selection = {
        type: "comment",
        postId: btn.dataset.treePostId,
        commentId: btn.dataset.treeSelectComment,
        author: btn.dataset.treeAuthor,
      };
      focusAuthor = null;
      renderTreeView();
      return;
    }
    if (btn.dataset.treeOpenMilestones) {
      deps.onOpenMilestones();
    }
  });
}

export async function openTreePage(): Promise<void> {
  const modal = treeModal();
  if (!modal) return;
  modal.style.display = "flex";
  setTab("tree");
  if (deps?.refreshNetwork) {
    try {
      await deps.refreshNetwork();
      if (isTreeOpen()) renderTab();
    } catch {}
  }
}

export function refreshTreePageIfOpen(): void {
  if (isTreeOpen()) renderTab();
}
