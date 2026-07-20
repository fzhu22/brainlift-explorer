/* =========================================================================
   BrainLift Explorer — app.js
   Renders the DOK knowledge tree and the surrounding context for each run.
   ========================================================================= */
(() => {
  "use strict";

  const SVGNS = "http://www.w3.org/2000/svg";
  const BUNDLE = window.__BRAINLIFTS__ || null;

  // ---- tiny DOM helpers ---------------------------------------------------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function el(tag, attrs = {}, children = []) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k === "html") n.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined) n.setAttribute(k, v);
    }
    for (const c of [].concat(children)) {
      if (c == null) continue;
      n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return n;
  }
  function svg(tag, attrs = {}) {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
    return n;
  }
  const esc = (s) => (s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---- layout constants ---------------------------------------------------
  const ROW_Y = { source: 620, cluster: 620, insight: 400, spov: 190, apex: 46 };
  // main-axis positions for horizontal orientation (tiers as columns, left -> right)
  const MAIN_H = { source: 150, cluster: 150, insight: 620, spov: 1080, apex: 1560 };
  const TIER_META = [
    { key: "apex", name: "The question", dok: "Answer", color: "52,211,153" },
    { key: "spov", name: "Spiky POVs", dok: "DOK 4", color: "246,183,60" },
    { key: "insight", name: "Insights", dok: "DOK 3", color: "167,139,250" },
    { key: "source", name: "Sources & facts", dok: "DOK 1·2", color: "56,189,248" },
  ];
  const NODE = {
    source: { w: 158, h: 50, step: 176, tier: 1, cls: "src" },
    cluster: { w: 182, h: 56, step: 200, tier: 1, cls: "cluster" },
    insight: { w: 190, h: 60, step: 214, tier: 2, cls: "insight" },
    spov: { w: 214, h: 66, step: 238, tier: 3, cls: "spov" },
    apex: { w: 540, h: 70, step: 0, tier: 4, cls: "apex" },
  };
  const NARRATION = {
    1: { cls: "d1", step: "DOK 1 · 2", make: (r) => `<strong>Research &amp; verify — ${r.stats.sources} sources.</strong> Cross-family researchers gather raw, verifiable facts from the ground up; a citation checker resolves every fact to a primary source, and they're organized into the DOK 2 Knowledge Tree.` },
    2: { cls: "d3", step: "DOK 3", make: (r) => `<strong>Synthesize — ${r.stats.insights} insights.</strong> Facts from <em>different</em> sources are connected into cross-domain insights (the "aha"). Each line runs down to the sources the insight rests on.` },
    3: { cls: "d4", step: "DOK 4", make: (r) => `<strong>Generate — ${r.stats.spovs} Spiky POVs.</strong> Insights are overlapped — at least two, from different areas of the map — into candidate spiky stances, each proposing a concrete, buildable move.` },
    4: { cls: "apex", step: "The answer", make: (r) => `<strong>A depth-gated menu.</strong> Every surviving SPOV passed the 3-test protocol (cold spikiness → adversarial crux → primary-source check) and feeds the core question — worth a human's scarce test, not proven true.` },
  };

  // ---- state --------------------------------------------------------------
  let RUN = null;
  let POS = new Map();     // id -> {id,type,x,y,w,h,tier,data}
  let EDGES = [];          // {from,to,el,tier}
  let ADJ = { up: new Map(), down: new Map() }; // id -> [ids]
  let selectedId = null;
  let buildStep = 4;
  let playTimer = null;
  const view = { x: 0, y: 0, k: 1 };

  // ---- live mode state ----------------------------------------------------
  let MODE = "static";       // "live" (served by serve.py) | "static" (embedded bundle)
  let MANIFEST = [];
  let LABELS = {};           // slug -> base picker label
  let currentSlug = null;
  let activeSlug = null;
  let FOLLOW = true;         // auto-jump to a run that is currently building
  let POLL = null;
  const lastSig = {};        // slug -> last-seen signature
  let knownSlugs = new Set();
  let prevNodeIds = new Set();
  let prevEdgeKeys = new Set();

  // ---- view animation / focus state ---------------------------------------
  let viewTween = null;      // requestAnimationFrame id for an in-flight view tween
  let focusMode = false;     // true while zoomed into a selected node's hierarchy line
  let collapsedCats = new Set(); // DOK 2 categories collapsed into a single cluster node
  let ORIENT = "v";              // 'v' tiers as rows (default) | 'h' tiers as columns
  let BASE = null;              // the full computed layout (POS = this, or a focus column)
  let DISPLAY_EDGES = [];       // edges to render (collapse-remapped)
  const heldKeys = new Set();   // WASD / arrow keys currently held (for smooth panning)
  let moveRAF = null, moveFast = false;
  const moveVel = { x: 0, y: 0 };

  // =========================================================================
  //  BOOT
  // =========================================================================
  async function boot() {
    wireTabs();
    wireBuildControls();
    wireCanvas();
    wireLiveControls();
    wireMinimap();
    wire3d();
    $("#drawerClose").addEventListener("click", closeDrawer);
    window.addEventListener("resize", () => { if ($('[data-panel="tree"]').classList.contains("is-active")) fitView(); });

    MODE = await detectMode();
    if (MODE === "none") {
      $("#dataBadge").textContent = "no data — run: python webui/serve.py (or build_data.py)";
      $("#drawerBody").innerHTML =
        `<div class="drawer-empty"><div class="drawer-empty-mark">!</div>
         <p>No BrainLift data found. Start the live server with<br><code>python webui/serve.py</code><br>or build the static bundle with<br><code>python webui/build_data.py</code>, then reload.</p></div>`;
      openDrawer();
      return;
    }

    MANIFEST = await getManifest();
    if (!MANIFEST.length) {
      $("#dataBadge").textContent = "no runs yet — start a /brainlift in Cursor";
      return;
    }
    buildRunPicker();
    updateModeUI();

    const params = new URLSearchParams(location.search);
    if (params.has("follow")) { FOLLOW = params.get("follow") !== "0"; syncFollowUI(); }
    const have = new Set(MANIFEST.map((m) => m.slug));
    let initial = params.get("run") && have.has(params.get("run")) ? params.get("run") : null;
    // only auto-open a run that is actively building; otherwise show a rich finished run
    if (!initial && MODE === "live") {
      const st = await fetchStatus();
      const a = st && st.activeSlug;
      if (a && have.has(a) && st.runs[a] && st.runs[a].status === "running") initial = a;
    }
    if (!initial) {
      const prefer = ["mcat-anki-learning-science-features", "autonomous-multi-agent-brainlift"];
      initial = prefer.find((s) => have.has(s));
    }
    if (!initial) {
      const rich = MANIFEST.find((m) => m.status !== "partial" && (!m.stats || m.stats.spovs > 0));
      initial = (rich && rich.slug) || MANIFEST[0].slug;
    }
    await loadRun(initial);
    if (params.get("orient") === "h") toggleOrient();
    if (params.get("tab")) activateTab(params.get("tab"));
    if (params.get("node") && POS.get(params.get("node"))) requestAnimationFrame(() => selectNode(params.get("node")));
    if (params.get("build")) requestAnimationFrame(playBuild);
    if (params.get("view3d")) requestAnimationFrame(toggle3d);
    if (params.get("hl") && params.get("view3d")) requestAnimationFrame(() => { setLayer3d(+params.get("hl")); cam3d.auto = false; syncSpin3d(); });
    if (params.get("max")) requestAnimationFrame(toggleMax);

    if (MODE === "live") { startPolling(); $("#dataBadge").textContent = `LIVE · ${MANIFEST.length} runs · webui/serve.py`; }
    else $("#dataBadge").textContent = `${MANIFEST.length} runs · static bundle`;
  }

  // ---- data access (live API or embedded bundle) --------------------------
  async function detectMode() {
    // Static build (e.g. GitHub Pages): never contact a server; render the
    // pre-built bundle only. The live-run mode has been removed.
    if (BUNDLE && BUNDLE.manifest && BUNDLE.manifest.length) return "static";
    return "none";
  }
  async function getManifest() {
    if (MODE === "live") {
      try { const r = await fetch("/api/manifest", { cache: "no-store" }); return (await r.json()).manifest || []; }
      catch (e) { return []; }
    }
    return (BUNDLE && BUNDLE.manifest) || [];
  }
  async function getRun(slug) {
    if (MODE === "live") {
      try { const r = await fetch("/api/run?slug=" + encodeURIComponent(slug), { cache: "no-store" }); return r.ok ? await r.json() : null; }
      catch (e) { return null; }
    }
    return (BUNDLE && BUNDLE.runs && BUNDLE.runs[slug]) || null;
  }
  async function fetchStatus() {
    try { const r = await fetch("/api/status", { cache: "no-store" }); return await r.json(); }
    catch (e) { return null; }
  }

  // ---- run picker ---------------------------------------------------------
  function buildRunPicker() {
    const sel = $("#runSelect");
    sel.innerHTML = "";
    LABELS = {};
    const bySlug = {}; MANIFEST.forEach((m) => (bySlug[m.slug] = m));
    const kids = {}; const roots = [];
    MANIFEST.forEach((m) => {
      if (m.parentSlug && bySlug[m.parentSlug]) (kids[m.parentSlug] = kids[m.parentSlug] || []).push(m);
      else roots.push(m);
    });
    const emit = (m, depth) => {
      const cap = Math.max(28, 56 - depth * 4);
      const title = (m.title && m.title.length > cap) ? m.title.slice(0, cap - 2) + "…" : (m.title || m.slug);
      const indent = depth ? "\u2007\u2007".repeat(depth - 1) + "\u2517 " : "";
      const label = indent + title + (m.stats ? `  ·  ${m.stats.spovs} SPOVs` : "");
      LABELS[m.slug] = label;
      sel.appendChild(el("option", { value: m.slug }, statusMark(m.status) + label));
      (kids[m.slug] || []).forEach((c) => emit(c, depth + 1));
    };
    roots.forEach((m) => emit(m, 0));
    sel.onchange = () => { FOLLOW = false; syncFollowUI(); loadRun(sel.value); };
  }
  function statusMark(status) {
    return status === "running" ? "● " : status === "partial" ? "◦ " : "";
  }

  async function loadRun(slug) {
    const run = await getRun(slug);
    if (!run) return;
    currentSlug = slug;
    RUN = run;
    selectedId = null;
    prevNodeIds = new Set(); prevEdgeKeys = new Set();
    if ($("#runSelect").value !== slug) $("#runSelect").value = slug;
    defaultCollapse();
    renderStats();
    renderPipeline();
    renderTreeHeader();
    computeLayout();
    renderGraph();
    if (MODE === "live") revealLive(false); else setBuildStep(4, false);
    fitView();
    renderOverview();
    renderSpovs();
    renderExperts();
    updateLiveBadge();
    updateCollapseBtn();
    closeDrawer();
  }

  // ---- live polling + incremental update ----------------------------------
  function startPolling() {
    if (POLL) clearInterval(POLL);
    POLL = setInterval(pollStatus, 2000);
  }
  async function pollStatus() {
    const st = await fetchStatus();
    if (!st) return;
    activeSlug = st.activeSlug;
    const runs = st.runs || {};
    const slugs = Object.keys(runs);
    if (slugs.some((s) => !knownSlugs.has(s))) {
      MANIFEST = await getManifest();
      buildRunPicker();
      if (currentSlug) $("#runSelect").value = currentSlug;
    }
    knownSlugs = new Set(slugs);
    updatePickerStatuses(runs);

    // auto-follow a run that is actively building
    if (FOLLOW && activeSlug && runs[activeSlug] && runs[activeSlug].status === "running" && activeSlug !== currentSlug) {
      lastSig[activeSlug] = runs[activeSlug].sig;
      await loadRun(activeSlug);
      return;
    }
    // the run we are viewing changed on disk -> incremental update
    const cur = runs[currentSlug];
    if (cur && lastSig[currentSlug] !== cur.sig) {
      lastSig[currentSlug] = cur.sig;
      const run = await getRun(currentSlug);
      if (run) liveUpdate(run);
    }
  }

  function updatePickerStatuses(runs) {
    const sel = $("#runSelect");
    Array.from(sel.options).forEach((opt) => {
      const s = runs[opt.value];
      opt.textContent = statusMark(s && s.status) + (LABELS[opt.value] || opt.value);
    });
    if (currentSlug) sel.value = currentSlug;
  }

  // incremental re-render: keep the user's view, animate only newly-arrived nodes
  function liveUpdate(run) {
    const keepSel = selectedId;
    RUN = run;
    renderStats();
    renderPipeline();
    renderTreeHeader();
    computeLayout();
    renderGraph();
    revealLive(true);
    renderOverview();
    renderSpovs();
    renderExperts();
    updateLiveBadge();
    if (keepSel && BASE && BASE.get(keepSel)) {
      selectNode(keepSel);   // rebuild the focused column on the fresh data
    } else {
      selectedId = null;
    }
  }

  // reveal every node/edge that currently has data; pop only the new ones
  function revealLive(animateNew) {
    buildStep = 4;
    $$(".node").forEach((n) => n.classList.remove("hidden"));
    for (const e of EDGES) { e.el.style.opacity = ""; e.el.classList.add("shown"); e.el.classList.remove("rev"); }
    if (animateNew) {
      $$(".node").forEach((n) => {
        if (!prevNodeIds.has(n.dataset.id)) { n.classList.remove("enter"); void n.offsetWidth; n.classList.add("enter"); }
      });
      for (const e of EDGES) {
        const key = e.from + ">" + e.to;
        if (!prevEdgeKeys.has(key)) {
          e.el.classList.remove("shown"); e.el.classList.add("rev");
          e.el.getBoundingClientRect();
          requestAnimationFrame(() => e.el.classList.add("shown"));
        }
      }
    }
    prevNodeIds = new Set([...POS.keys()].filter((k) => k !== "_width"));
    prevEdgeKeys = new Set(EDGES.map((e) => e.from + ">" + e.to));
    liveNarration();
  }

  function liveNarration() {
    const ns = $("#narrStep"), nt = $("#narrText");
    const status = RUN.status;
    if (status === "running") {
      ns.className = "narr-step d3"; ns.textContent = "LIVE · " + (RUN.currentStep || "Working");
      nt.innerHTML = RUN.note ? esc(RUN.note) : "Building the next Depth-of-Knowledge level…";
    } else if (status === "complete") {
      const nn = NARRATION[4];
      ns.className = "narr-step " + nn.cls; ns.textContent = nn.step;
      nt.innerHTML = nn.make(RUN) + ` <span style="color:var(--text-mute)">Click any node to inspect it.</span>`;
    } else {
      ns.className = "narr-step"; ns.textContent = "Snapshot";
      nt.innerHTML = "In-progress run. Waiting for the next stage…";
    }
  }

  // ---- live UI controls ---------------------------------------------------
  function wireLiveControls() {
    const cb = $("#followLive");
    if (cb) cb.addEventListener("change", () => {
      FOLLOW = cb.checked;
      if (FOLLOW && activeSlug && activeSlug !== currentSlug) loadRun(activeSlug);
    });
  }
  function syncFollowUI() { const cb = $("#followLive"); if (cb) cb.checked = FOLLOW; }
  function updateModeUI() {
    const c = $("#liveCluster");
    if (c) c.style.display = MODE === "live" ? "flex" : "none";
    syncFollowUI();
  }
  function updateLiveBadge() {
    const b = $("#liveBadge");
    if (!b) return;
    if (MODE !== "live") { b.style.display = "none"; return; }
    b.style.display = "inline-flex";
    const running = RUN && RUN.status === "running";
    b.classList.toggle("pulsing", running);
    b.textContent = running ? "LIVE" : (RUN && RUN.status === "complete" ? "DONE" : "IDLE");
  }

  function renderStats() {
    const s = RUN.stats;
    $("#runStats").innerHTML = "";
    const stats = [
      ["Sources", s.sources], ["Facts", s.facts], ["Insights", s.insights],
      ["SPOVs", s.spovs], ["Experts", s.experts],
    ];
    for (const [k, v] of stats)
      $("#runStats").appendChild(el("span", { class: "stat", html: `<b>${v}</b> ${k}` }));
  }

  // =========================================================================
  //  PIPELINE (left rail)
  // =========================================================================
  function renderPipeline() {
    const ol = $("#pipeline");
    ol.innerHTML = "";
    RUN.pipeline.forEach((p, i) => {
      const chips = p.agents.map((a) => el("span", { class: "agent-chip" }, a));
      const body = el("div", { class: "pstep-body" }, [
        el("div", { class: "pstep-body-inner" }, [
          el("div", { class: "pstep-desc" }, p.desc),
          el("div", { class: "pstep-agents" }, chips),
        ]),
      ]);
      const head = el("div", { class: "pstep-head" }, [
        el("span", { class: "pstep-name" }, p.step),
        el("span", { class: "pstep-dok" }, p.dok),
      ]);
      const status = p.status || (p.present ? "done" : "");
      const li = el("li", { class: "pstep " + status + (p.present ? " present" : "") }, [
        el("span", { class: "pstep-num" }, String(i + 1)), head,
      ]);
      if (status === "running" && RUN.note) li.appendChild(el("div", { class: "pstep-note" }, RUN.note));
      li.appendChild(body);
      head.addEventListener("click", () => li.classList.toggle("open"));
      ol.appendChild(li);
    });
  }

  // =========================================================================
  //  TABS
  // =========================================================================
  function wireTabs() {
    $$(".tab").forEach((t) => t.addEventListener("click", () => activateTab(t.dataset.tab)));
  }
  function activateTab(name) {
    $$(".tab").forEach((x) => x.classList.toggle("is-active", x.dataset.tab === name));
    $$(".tabpanel").forEach((p) => p.classList.toggle("is-active", p.dataset.panel === name));
    if (name === "tree") requestAnimationFrame(fitView);
  }

  // =========================================================================
  //  LAYOUT  (tiered, barycenter-ordered)
  // =========================================================================
  function centerX(total, n, step, i) {
    const start = (total - n * step) / 2 + step / 2;
    return start + i * step;
  }

  // derive the rendered graph from RUN.graph, folding collapsed categories into
  // single "cluster" nodes (edges are re-pointed to the cluster and de-duped)
  function displayGraph() {
    const g = RUN.graph;
    if (!collapsedCats.size) return g;
    const srcToClu = {}; const clusters = {};
    for (const n of g.nodes) {
      if (n.type !== "source" || !collapsedCats.has(n.category)) continue;
      const ci = String(n.id).split("-")[1];
      const cid = "clu-" + ci;
      srcToClu[n.id] = cid;
      const c = clusters[cid] || (clusters[cid] = { id: cid, type: "cluster", tier: 1, category: n.category, sourceIds: [], factCount: 0 });
      c.sourceIds.push(n.id); c.factCount += (n.factCount || 0);
    }
    for (const id in clusters) clusters[id].label = clusters[id].category + " (" + clusters[id].sourceIds.length + ")";
    const nodes = []; const seen = new Set();
    for (const n of g.nodes) {
      const cid = srcToClu[n.id];
      if (cid) { if (!seen.has(cid)) { seen.add(cid); nodes.push(clusters[cid]); } }
      else nodes.push(n);
    }
    const edges = []; const ek = new Set();
    for (const e of g.edges) {
      const from = srcToClu[e.from] || e.from, to = srcToClu[e.to] || e.to;
      const key = from + ">" + to;
      if (from !== to && !ek.has(key)) { ek.add(key); edges.push({ from, to }); }
    }
    return { nodes, edges };
  }

  function categoriesOf() {
    return [...new Set((RUN.dok2 || []).map((c) => c.name))];
  }
  function defaultCollapse() {
    const cats = categoriesOf();
    const nSrc = (RUN.dok2 || []).reduce((a, c) => a + c.sources.length, 0);
    collapsedCats = (cats.length >= 2 && nSrc > 12) ? new Set(cats) : new Set();
  }
  function rerenderTree() {
    const sel = selectedId;
    computeLayout(); renderGraph();
    if (MODE === "live") revealLive(false); else setBuildStep(4, false);
    fitView();
    if (sel && POS.get(sel)) selectNode(sel); else clearHighlight();
    updateCollapseBtn();
  }
  function expandCategory(cat) { collapsedCats.delete(cat); rerenderTree(); }
  function toggleOrient() {
    ORIENT = ORIENT === "v" ? "h" : "v";
    document.querySelector(".layout").classList.toggle("orient-h", ORIENT === "h");
    const b = $("#btnOrient");
    if (b) b.textContent = ORIENT === "h" ? "Rows view" : "Columns view";
    rerenderTree();
  }
  function toggleCollapseAll() {
    if (collapsedCats.size) collapsedCats = new Set();
    else collapsedCats = new Set(categoriesOf());
    rerenderTree();
  }
  function updateCollapseBtn() {
    const b = $("#btnCollapse"); if (!b) return;
    const cats = categoriesOf();
    b.style.display = cats.length >= 2 ? "" : "none";
    b.textContent = collapsedCats.size ? "Expand sources" : "Collapse sources";
  }

  function computeLayout() {
    POS = new Map();
    const g = displayGraph();
    const horiz = ORIENT === "h";
    const byType = (t) => g.nodes.filter((n) => n.type === t);
    const sources = g.nodes.filter((n) => n.type === "source" || n.type === "cluster");
    const insights = byType("insight").sort((a, b) => (a.num || 0) - (b.num || 0));
    const spovs = byType("spov").sort((a, b) => (a.num || 0) - (b.num || 0));
    const apex = g.nodes.find((n) => n.type === "apex");

    const MAIN = horiz ? MAIN_H : ROW_Y;                       // tier-axis coordinate
    const crossStep = (type) => (horiz ? NODE[type].h + 28 : NODE[type].step);  // spread spacing
    const srcType = sources[0] ? sources[0].type : "source";
    const totalCross = Math.max(
      sources.length * crossStep(srcType),
      insights.length * crossStep("insight"),
      spovs.length * crossStep("spov"),
      horiz ? 320 : NODE.apex.w + 120, 640
    );
    const atCross = (n, step, i) => (totalCross - n * step) / 2 + step / 2 + i * step;
    const put = (node, type, cross) => {
      const cfg = NODE[type];
      POS.set(node.id, {
        id: node.id, type, tier: cfg.tier, w: cfg.w, h: cfg.h, data: node,
        x: horiz ? MAIN[type] : cross,
        y: horiz ? cross : MAIN[type],
      });
    };

    sources.forEach((n, i) => put(n, n.type, atCross(sources.length, crossStep(n.type), i)));

    const upFrom = new Map();
    const downFrom = new Map();
    for (const e of g.edges) {
      (upFrom.get(e.to) || upFrom.set(e.to, []).get(e.to)).push(e.from);
      (downFrom.get(e.from) || downFrom.set(e.from, []).get(e.from)).push(e.to);
    }
    const meanCross = (ids) => {
      const v = (ids || []).map((id) => POS.get(id)).filter(Boolean).map((p) => (horiz ? p.y : p.x));
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    };
    const ordered = (list) => list
      .map((n, idx) => ({ n, key: meanCross(upFrom.get(n.id)) ?? (idx + 0.5) / (list.length || 1) * totalCross }))
      .sort((a, b) => a.key - b.key);
    ordered(insights).forEach((o, i) => put(o.n, "insight", atCross(insights.length, crossStep("insight"), i)));
    ordered(spovs).forEach((o, i) => put(o.n, "spov", atCross(spovs.length, crossStep("spov"), i)));
    if (apex) put(apex, "apex", totalCross / 2);

    ADJ.up = upFrom; ADJ.down = downFrom;

    // generic content bounding box (drives fit / clamp / minimap for either orientation)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [, p] of POS) {
      minX = Math.min(minX, p.x - p.w / 2); maxX = Math.max(maxX, p.x + p.w / 2);
      minY = Math.min(minY, p.y - p.h / 2); maxY = Math.max(maxY, p.y + p.h / 2);
    }
    const pad = 60;
    POS._bbox = { minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad };
    POS._width = POS._bbox.maxX - POS._bbox.minX;
    BASE = POS;
    DISPLAY_EDGES = g.edges;
  }

  // On focus, re-lay the selected node's lineage into a straight, centered column:
  // each tier's kept nodes stacked around a center axis, so single-node tiers form
  // a straight vertical line and every source gets a short, visible connector.
  function buildFocusColumn(keepIds) {
    const horiz = ORIENT === "h";
    const map = new Map();
    const tiers = { 1: [], 2: [], 3: [], 4: [] };
    keepIds.forEach((id) => { const b = BASE.get(id); if (b) tiers[b.tier].push(b); });
    const CX = 1000;
    const tierMain = horiz ? MAIN_H : ROW_Y;
    for (const t of [1, 2, 3, 4]) {
      const nodes = tiers[t].slice().sort((a, b) => (horiz ? a.y - b.y : a.x - b.x));
      const n = nodes.length;
      nodes.forEach((b, i) => {
        const span = (horiz ? b.h + 18 : b.w + 44);
        const cross = CX + (i - (n - 1) / 2) * span;
        map.set(b.id, Object.assign({}, b, { x: horiz ? tierMain[b.type] : cross, y: horiz ? cross : tierMain[b.type] }));
      });
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [, p] of map) {
      minX = Math.min(minX, p.x - p.w / 2); maxX = Math.max(maxX, p.x + p.w / 2);
      minY = Math.min(minY, p.y - p.h / 2); maxY = Math.max(maxY, p.y + p.h / 2);
    }
    const pad = 50;
    map._bbox = { minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad };
    map._width = map._bbox.maxX - map._bbox.minX;
    return map;
  }
  function fitFocusView() {
    const holder = $("#canvasHolder");
    const cw = holder.clientWidth, ch = holder.clientHeight;
    const bb = POS._bbox;
    if (!cw || !ch || !bb) return;
    if (cw < 200 || ch < 200) { setTimeout(fitFocusView, 80); return; }
    const bw = bb.maxX - bb.minX, bh = bb.maxY - bb.minY;
    const k = clamp(Math.min((cw - 80) / bw, (ch - 50) / bh), 0.3, 1.7);
    const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2;
    animateView({ k, x: cw / 2 - cx * k, y: ch / 2 - cy * k });
  }

  // =========================================================================
  //  GRAPH RENDER
  // =========================================================================
  const BANDS = [
    { cls: "t-apex", dok: "Answer", name: "The question", desc: "the menu of stances", rowY: ROW_Y.apex, y0: ROW_Y.apex - 78, y1: (ROW_Y.apex + ROW_Y.spov) / 2, color: "52,211,153" },
    { cls: "t-d4", dok: "DOK 4", name: "Spiky POVs", desc: "prescriptive stances", rowY: ROW_Y.spov, y0: (ROW_Y.apex + ROW_Y.spov) / 2, y1: (ROW_Y.spov + ROW_Y.insight) / 2, color: "246,183,60" },
    { cls: "t-d3", dok: "DOK 3", name: "Insights", desc: "cross-domain links", rowY: ROW_Y.insight, y0: (ROW_Y.spov + ROW_Y.insight) / 2, y1: (ROW_Y.insight + ROW_Y.source) / 2, color: "167,139,250" },
    { cls: "t-d1", dok: "DOK 1 · 2", name: "Sources & facts", desc: "verified evidence", rowY: ROW_Y.source, y0: (ROW_Y.insight + ROW_Y.source) / 2, y1: ROW_Y.source + 78, color: "56,189,248" },
  ];

  function renderGraph() {
    renderBands();
    renderTierRail();
    const gEdges = $("#edges");
    const gNodes = $("#nodes");
    gEdges.innerHTML = "";
    gNodes.innerHTML = "";
    EDGES = [];

    for (const e of DISPLAY_EDGES) {
      const a = POS.get(e.from), b = POS.get(e.to);
      if (!a || !b) continue;
      const path = svg("path", { class: "edge", d: edgePath(a, b) });
      const toType = b.type === "insight" ? "to-i" : b.type === "spov" ? "to-s" : b.type === "apex" ? "to-apex" : "";
      path.dataset.from = e.from; path.dataset.to = e.to; path.dataset.tier = b.tier;
      path.dataset.toType = toType;
      gEdges.appendChild(path);
      EDGES.push({ from: e.from, to: e.to, el: path, tier: b.tier });
    }

    for (const [, p] of POS) if (p.id !== "_width") gNodes.appendChild(makeNode(p));
    renderMinimap();
  }

  function edgePath(a, b) {
    if (ORIENT === "h") {
      // a = lower tier (left), b = upper tier (right)
      const x1 = a.x + a.w / 2, y1 = a.y;
      const x2 = b.x - b.w / 2, y2 = b.y;
      const mx = (x1 + x2) / 2;
      return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
    }
    // a = lower tier (larger y), b = upper tier (smaller y)
    const x1 = a.x, y1 = a.y - a.h / 2;
    const x2 = b.x, y2 = b.y + b.h / 2;
    const my = (y1 + y2) / 2;
    return `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
  }

  function makeNode(p) {
    const cfg = NODE[p.type];
    const g = svg("g", {
      class: `node node-${cfg.cls}`,
      transform: `translate(${p.x - p.w / 2} ${p.y - p.h / 2})`,
    });
    g.dataset.id = p.id;
    const box = svg("g", { class: "node-box" });
    box.appendChild(svg("rect", { class: "box-rect", x: 0, y: 0, width: p.w, height: p.h, rx: 12 }));

    if (p.type === "source") {
      addLines(box, wrap(p.data.label, 26, 2), p.w / 2, p.h, "middle", 11, "#dbe6fb");
    } else if (p.type === "cluster") {
      const t = svg("text", txt(10, 16, 9.5, "#7fd4ff", "start")); t.textContent = p.data.sourceIds.length + " sources ▸ expand";
      box.appendChild(t);
      addLines(box, wrap(p.data.category, 26, 2), 10, p.h + 8, "start", 11.5, "#dbe6fb", 28);
    } else if (p.type === "insight") {
      box.appendChild(svg("text", Object.assign(txt(10, 15, 10, "#a78bfa", "start"), {}))).textContent = `Insight ${p.data.num}`;
      addLines(box, wrap(p.data.label, 30, 2), 10, p.h + 8, "start", 11.5, "#e7edf7", 24);
    } else if (p.type === "spov") {
      const t = svg("text", txt(10, 15, 10, "#f6b73c", "start")); t.textContent = `SPOV ${p.data.num}`;
      box.appendChild(t);
      const tier = p.data.spovTier || "Candidate";
      const tt = svg("text", txt(p.w - 10, 15, 9, tierColor(tier), "end")); tt.textContent = tier.toUpperCase();
      box.appendChild(tt);
      addLines(box, wrap(p.data.label, 32, 2), 10, p.h + 10, "start", 11.5, "#f4ead2", 26);
    } else if (p.type === "apex") {
      const t = svg("text", txt(p.w / 2, 16, 10, "#7ff0c4", "middle")); t.textContent = "CORE QUESTION";
      box.appendChild(t);
      addLines(box, wrap(p.data.label, 74, 2), p.w / 2, p.h + 12, "middle", 12.5, "#eafff6", 30);
    }
    g.appendChild(box);
    g.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (dragMoved) return;
      if (p.type === "cluster") expandCategory(p.data.category);
      else selectNode(p.id);
    });
    g.addEventListener("mouseenter", (ev) => { showTip(ev, p); previewLineage(p.id); });
    g.addEventListener("mousemove", moveTip);
    g.addEventListener("mouseleave", () => { hideTip(); clearPreview(); });
    return g;
  }

  function txt(x, y, size, fill, anchor) {
    return { x, y, "font-size": size, fill, "text-anchor": anchor, "font-family": "JetBrains Mono, monospace", "font-weight": 600 };
  }
  function addLines(parent, lines, x, boxH, anchor, size, fill, topPad) {
    const lh = size + 4;
    const total = lines.length * lh;
    let y0 = topPad != null ? topPad : (boxH - total) / 2 + size;
    lines.forEach((ln, i) => {
      const t = svg("text", { x, y: y0 + i * lh, "font-size": size, fill, "text-anchor": anchor, "font-weight": 500 });
      t.textContent = ln;
      parent.appendChild(t);
    });
  }
  function wrap(str, maxChars, maxLines) {
    str = (str || "").trim();
    const words = str.split(/\s+/);
    const lines = [];
    let cur = "";
    for (const w of words) {
      if ((cur + " " + w).trim().length > maxChars) {
        if (cur) lines.push(cur);
        cur = w;
        if (lines.length === maxLines - 1) break;
      } else cur = (cur + " " + w).trim();
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    // if truncated, add ellipsis
    const used = lines.join(" ").length;
    if (used < str.length) lines[lines.length - 1] = lines[lines.length - 1].replace(/[,;:]?$/, "") + "…";
    return lines.length ? lines : [str.slice(0, maxChars)];
  }
  function tierColor(t) {
    return { Validated: "#34d399", Strong: "#6ea8fe", Weak: "#94a3b8", Promising: "#c084fc", Candidate: "#7c8db5" }[t] || "#7c8db5";
  }

  function renderBands() {
    const g = $("#bands");
    g.innerHTML = "";
    const bb = POS._bbox;
    if (!bb) return;
    const horiz = ORIENT === "h";
    const MAIN = horiz ? MAIN_H : ROW_Y;
    const sorted = TIER_META.map((t) => ({ ...t, m: MAIN[t.key] })).sort((a, b) => a.m - b.m);
    for (let i = 0; i < sorted.length; i++) {
      const m = sorted[i].m;
      const lo = i > 0 ? (sorted[i - 1].m + m) / 2 : m - 100;
      const hi = i < sorted.length - 1 ? (m + sorted[i + 1].m) / 2 : m + 100;
      const fill = `rgba(${sorted[i].color},0.045)`;
      if (horiz) {
        g.appendChild(svg("rect", { x: lo, y: bb.minY - 40, width: hi - lo, height: (bb.maxY - bb.minY) + 80, fill }));
        if (i < sorted.length - 1) g.appendChild(svg("line", { x1: hi, y1: bb.minY - 40, x2: hi, y2: bb.maxY + 40, stroke: "rgba(255,255,255,0.05)", "stroke-dasharray": "6 8" }));
        const t1 = svg("text", { x: m, y: bb.minY - 24, "text-anchor": "middle", "font-size": 13, "font-weight": 800, fill: `rgb(${sorted[i].color})` }); t1.textContent = sorted[i].dok;
        const t2 = svg("text", { x: m, y: bb.minY - 8, "text-anchor": "middle", "font-size": 11, "font-weight": 600, fill: "#9fb0cc" }); t2.textContent = sorted[i].name;
        g.appendChild(t1); g.appendChild(t2);
      } else {
        g.appendChild(svg("rect", { x: bb.minX - 40, y: lo, width: (bb.maxX - bb.minX) + 80, height: hi - lo, fill }));
        if (i < sorted.length - 1) g.appendChild(svg("line", { x1: bb.minX - 40, y1: hi, x2: bb.maxX + 40, y2: hi, stroke: "rgba(255,255,255,0.05)", "stroke-dasharray": "6 8" }));
      }
    }
  }

  function renderTierRail() {
    const rail = $("#tierRail");
    rail.innerHTML = "";
    for (const b of BANDS) {
      const lab = el("div", { class: "tier-flabel " + b.cls }, [
        el("div", { class: "tier-dok" }, b.dok),
        el("div", { class: "tier-name" }, b.name),
        el("div", { class: "tier-desc" }, b.desc),
      ]);
      lab.dataset.rowy = b.rowY;
      rail.appendChild(lab);
    }
    updateTierLabels();
  }

  function updateTierLabels() {
    if (ORIENT === "h") return;   // horizontal uses in-SVG column headers instead
    const rail = $("#tierRail");
    if (!rail) return;
    const h = rail.clientHeight;
    $$(".tier-flabel", rail).forEach((lab) => {
      const rowY = +lab.dataset.rowy;
      const screenY = rowY * view.k + view.y;
      lab.style.top = screenY + "px";
      lab.style.opacity = screenY < 8 || screenY > h - 8 ? "0.12" : "1";
    });
  }

  // =========================================================================
  //  BUILD PLAYBACK
  // =========================================================================
  function wireBuildControls() {
    $("#btnReplay").addEventListener("click", playBuild);
    $("#btnStep").addEventListener("click", () => { stopPlay(); setBuildStep(buildStep >= 4 ? 1 : buildStep + 1, true); });
    $("#btnShowAll").addEventListener("click", () => { stopPlay(); setBuildStep(4, false); });
    $("#btnCollapse").addEventListener("click", toggleCollapseAll);
    $("#btnOrient").addEventListener("click", toggleOrient);
    $("#zoomIn").addEventListener("click", () => zoomBy(1.22));
    $("#zoomOut").addEventListener("click", () => zoomBy(1 / 1.22));
    $("#zoomFit").addEventListener("click", () => fitView(true));
    $("#btnMax").addEventListener("click", toggleMax);
    $("#btn3d").addEventListener("click", toggle3d);
    const dlWrap = $("#dlWrap"), dlBtn = $("#btnDownload"), dlMenu = $("#dlMenu");
    if (dlBtn && dlMenu) {
      const closeMenu = () => { dlMenu.hidden = true; dlBtn.setAttribute("aria-expanded", "false"); };
      dlBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const open = dlMenu.hidden;
        dlMenu.hidden = !open;
        dlBtn.setAttribute("aria-expanded", open ? "true" : "false");
      });
      dlMenu.addEventListener("click", (ev) => {
        const b = ev.target.closest("button[data-fmt]");
        if (!b) return;
        closeMenu();
        downloadRun(b.dataset.fmt);
      });
      document.addEventListener("click", (ev) => { if (dlWrap && !dlWrap.contains(ev.target)) closeMenu(); });
      document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeMenu(); });
    }
  }
  function toggleMax() {
    const on = document.body.classList.toggle("tree-max");
    $("#btnMax").classList.toggle("on", on);
    requestAnimationFrame(() => { if (VIEW3D) fit3d(); else if (focusMode && selectedId) fitFocusView(); else fitView(); });
  }

  function playBuild() {
    stopPlay();
    fitView();
    setBuildStep(0, false);
    const speed = +$("#speed").value;
    let s = 0;
    const tick = () => {
      s += 1;
      setBuildStep(s, true);
      if (s >= 4) { stopPlay(); return; }
      playTimer = setTimeout(tick, speed);
    };
    playTimer = setTimeout(tick, 550);
  }
  function stopPlay() { if (playTimer) { clearTimeout(playTimer); playTimer = null; } }

  function setBuildStep(step, animate) {
    buildStep = step;
    // nodes
    for (const [, p] of POS) {
      if (p.id === "_width") continue;
      const node = $(`.node[data-id="${cssid(p.id)}"]`);
      if (!node) continue;
      const visible = step >= p.tier;
      const was = !node.classList.contains("hidden");
      node.classList.toggle("hidden", !visible);
      if (animate && visible && !was) {
        node.classList.remove("enter"); void node.offsetWidth; node.classList.add("enter");
      }
    }
    // edges — only the tier just revealed animates its draw-in
    for (const e of EDGES) {
      const show = step >= e.tier;
      if (!show) { e.el.classList.remove("shown", "rev"); e.el.style.opacity = "0"; continue; }
      e.el.style.opacity = "";
      if (animate && e.tier === step) {
        e.el.classList.remove("shown"); e.el.classList.add("rev");
        e.el.getBoundingClientRect(); // force reflow so the transition runs
        requestAnimationFrame(() => e.el.classList.add("shown"));
      } else {
        e.el.classList.remove("rev"); e.el.classList.add("shown");
      }
    }
    // narration
    const n = NARRATION[step];
    const ns = $("#narrStep"), nt = $("#narrText");
    if (step === 0) {
      ns.className = "narr-step"; ns.textContent = "Ready";
      nt.innerHTML = "Building… facts first.";
    } else if (n) {
      ns.className = "narr-step " + n.cls; ns.textContent = n.step;
      nt.innerHTML = n.make(RUN);
    }
    if (step >= 4 && !playTimer) {
      // keep the DOK4 summary but hint interactivity
      const nn = NARRATION[4];
      ns.className = "narr-step " + nn.cls; ns.textContent = nn.step;
      nt.innerHTML = nn.make(RUN) + ` <span style="color:var(--text-mute)">Click any node to inspect it.</span>`;
    }
    if (selectedId) applyHighlight(selectedId);
  }
  const cssid = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s);

  // =========================================================================
  //  SELECTION + HIGHLIGHT
  // =========================================================================
  function selectNode(id) {
    if (!BASE) return;
    const base = BASE.get(id);
    if (!base) return;
    selectedId = id;
    focusMode = true;
    clearPreview();
    renderDrawer(id);
    openDrawer();

    if (base.type === "apex") {
      // apex = the whole answer: show the full tree, don't collapse to a column
      POS = BASE;
      renderGraph();
      $$(".node").forEach((n) => n.classList.toggle("sel", n.dataset.id === id));
      fitView(true);
      return;
    }
    // straighten this node's lineage into a centered vertical column
    const keep = connectedSet(id);
    POS = buildFocusColumn(keep);
    renderGraph();
    $$(".node").forEach((n) => n.classList.toggle("sel", n.dataset.id === id));
    for (const e of EDGES) { e.el.classList.add("shown", "hl"); e.el.style.opacity = ""; if (e.el.dataset.toType) e.el.classList.add(e.el.dataset.toType); }
    fitFocusView();
    setTimeout(() => { if (selectedId === id) fitFocusView(); }, 320);
  }

  function reachable(id, map) {
    const seen = new Set();
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      for (const nx of (map.get(cur) || [])) if (!seen.has(nx)) { seen.add(nx); stack.push(nx); }
    }
    return seen;
  }

  function applyHighlight(id) {
    const p = POS.get(id);
    if (!p) return;
    let keep;
    if (p.type === "apex") keep = new Set(POS.keys());
    else {
      keep = new Set([id]);
      for (const x of reachable(id, ADJ.up)) keep.add(x);
      for (const x of reachable(id, ADJ.down)) keep.add(x);
    }
    $$(".node").forEach((n) => {
      if (n.classList.contains("hidden")) return;
      n.classList.toggle("dim", !keep.has(n.dataset.id));
    });
    for (const e of EDGES) {
      const on = keep.has(e.from) && keep.has(e.to);
      e.el.classList.toggle("hl", on);
      e.el.classList.toggle("dim", !on);
      e.el.classList.remove("to-i", "to-s", "to-apex");
      if (on && e.el.dataset.toType) e.el.classList.add(e.el.dataset.toType);
    }
  }
  function clearHighlight() {
    const wasFocused = focusMode;
    selectedId = null;
    focusMode = false;
    $("#viewport").classList.remove("focused");
    if (wasFocused && BASE) {
      // restore the full tree layout and animate back out
      POS = BASE;
      renderGraph();
      if (MODE === "live") revealLive(false); else setBuildStep(4, false);
      fitView(true);
    }
  }

  // ---- hover lineage preview (light; only when nothing is selected) --------
  function previewLineage(id) {
    if (focusMode || selectedId) return;
    if (!POS.get(id)) return;
    const keep = connectedSet(id);
    const vp = $("#viewport");
    vp.classList.add("previewing");
    $$(".node").forEach((n) => n.classList.toggle("lit", keep.has(n.dataset.id)));
    for (const e of EDGES) e.el.classList.toggle("litedge", keep.has(e.from) && keep.has(e.to));
  }
  function clearPreview() {
    const vp = $("#viewport");
    if (vp) vp.classList.remove("previewing");
    $$(".node").forEach((n) => n.classList.remove("lit"));
    for (const e of EDGES) e.el.classList.remove("litedge");
  }

  // =========================================================================
  //  DRAWER DETAIL
  // =========================================================================
  function openDrawer() { $(".layout").classList.add("drawer-open"); }
  function closeDrawer() {
    $(".layout").classList.remove("drawer-open");
    if (VIEW3D) { sel3d = null; render3d(); return; }
    clearHighlight();
  }

  function renderDrawer(id) {
    const p = POS.get(id);
    const body = $("#drawerBody");
    body.innerHTML = "";
    if (!p) return;
    if (p.type === "source") body.appendChild(drawerSource(id));
    else if (p.type === "insight") body.appendChild(drawerInsight(id));
    else if (p.type === "spov") body.appendChild(drawerSpov(id));
    else if (p.type === "apex") body.appendChild(drawerApex());
    body.scrollTop = 0;
  }

  function sourceRecord(id) {
    for (const cat of RUN.dok2) for (const s of cat.sources) if (s.id === id) return { s, cat };
    return null;
  }
  function insightRecord(id) { return RUN.insights.find((i) => i.id === id); }
  function spovRecord(id) { return RUN.spovs.find((s) => s.id === id); }

  function section(title, contentNode) {
    return el("div", { class: "d-section" }, [el("h4", {}, title), contentNode]);
  }
  function chip(id, label, cls) {
    return el("button", { class: "d-chip " + cls, onclick: () => selectNode(id) },
      [el("span", { class: "cn" }, label.badge), label.text]);
  }

  function drawerSource(id) {
    const rec = sourceRecord(id);
    const { s, cat } = rec;
    const frag = el("div");
    frag.appendChild(el("div", { class: "d-kicker" }, [
      el("span", { class: "d-pill pill-d1" }, "DOK 1 · 2 — Source"),
    ]));
    frag.appendChild(el("div", { class: "d-title" }, s.name));
    frag.appendChild(el("div", { class: "d-sub" }, cat.name + (s.subcategory ? " · " + s.subcategory : "")));

    if (s.facts && s.facts.length) {
      const ul = el("ul", { class: "fact-list" });
      s.facts.forEach((f) => ul.appendChild(el("li", {}, f)));
      frag.appendChild(section(`DOK 1 — Raw facts (${s.facts.length})`, ul));
    }
    if (s.summary) frag.appendChild(section("DOK 2 — Summary (in our words)", el("p", {}, s.summary)));
    if (s.links && s.links.length) {
      const box = el("div", { class: "d-links" });
      s.links.forEach((l) => box.appendChild(el("a", { href: l, target: "_blank", rel: "noopener" }, l)));
      frag.appendChild(section("Sources", box));
    }
    const feeds = (ADJ.down.get(id) || []).map(insightRecord).filter(Boolean);
    if (feeds.length) {
      const box = el("div", { class: "d-chips" });
      feeds.forEach((i) => box.appendChild(chip(i.id, { badge: "I" + i.num, text: i.title }, "c-i")));
      frag.appendChild(section("Feeds these insights ↑", box));
    }
    return frag;
  }

  function drawerInsight(id) {
    const i = insightRecord(id);
    const frag = el("div");
    frag.appendChild(el("div", { class: "d-kicker" }, [
      el("span", { class: "d-pill pill-d3" }, "DOK 3 — Insight " + i.num),
      ...(i.tags || []).map((t) => el("span", { class: "tierbadge tier-Candidate" }, t)),
    ]));
    frag.appendChild(el("div", { class: "d-title" }, i.title));
    frag.appendChild(section("The connection", el("p", {}, i.text)));
    if (i.restsOn) frag.appendChild(section("Rests on", el("p", {}, i.restsOn)));

    const src = (ADJ.up.get(id) || []).map(sourceRecord).filter(Boolean);
    if (src.length) {
      const box = el("div", { class: "d-chips" });
      src.forEach((r) => box.appendChild(chip(r.s.id, { badge: "◆", text: r.s.name }, "c-src")));
      frag.appendChild(section(`Built from these sources ↓ (${src.length})`, box));
    }
    const sp = (ADJ.down.get(id) || []).map(spovRecord).filter(Boolean);
    if (sp.length) {
      const box = el("div", { class: "d-chips" });
      sp.forEach((s) => box.appendChild(chip(s.id, { badge: "S" + s.num, text: s.assertion }, "c-s")));
      frag.appendChild(section("Overlapped into these Spiky POVs ↑", box));
    }
    return frag;
  }

  function drawerSpov(id) {
    const s = spovRecord(id);
    const frag = el("div");
    frag.appendChild(el("div", { class: "d-kicker" }, [
      el("span", { class: "d-pill pill-d4" }, "DOK 4 — Spiky POV " + s.num),
      el("span", { class: "tierbadge tier-" + s.tier }, s.tier),
    ]));
    frag.appendChild(el("div", { class: "d-title" }, s.assertion));
    if (s.featureGroup) frag.appendChild(el("div", { class: "d-sub" }, "Feature group: " + s.featureGroup));

    const add = (title, val) => { if (val) frag.appendChild(section(title, el("p", {}, val))); };
    add("Spiky relative to", s.spikyRelativeTo);
    add("The non-obvious angle", s.nonObviousAngle);
    add("Feature to build", s.feature);
    add("Status quo → proposed change", s.statusQuo);
    add(s.whyItWins ? "Why the change wins" : "Elaboration", s.whyItWins || s.elaboration);
    add("Audience fit", s.audienceFit);
    add("Prediction / Disconfirmer", s.prediction);
    add("How to resolve it", s.howToResolve);

    if (s.testing && (s.testing.test1 || s.testing.test2 || s.testing.test3)) {
      const box = el("div", { class: "d-tests" });
      [["Test 1 · spikiness", s.testing.test1], ["Test 2 · crux + depth", s.testing.test2], ["Test 3 · verification", s.testing.test3]]
        .forEach(([l, v]) => { if (v) box.appendChild(el("div", { class: "d-test" }, [el("span", { class: "tlabel" }, l), el("span", { class: "tval " + verdictClass(v) }, v)])); });
      frag.appendChild(section("SPOV Testing Protocol", box));
    } else if (s.validation) {
      frag.appendChild(section("Validation", el("p", {}, s.validation)));
    }

    const ins = (ADJ.up.get(id) || []).map(insightRecord).filter(Boolean);
    if (ins.length) {
      const box = el("div", { class: "d-chips" });
      ins.forEach((i) => box.appendChild(chip(i.id, { badge: "I" + i.num, text: i.title }, "c-i")));
      frag.appendChild(section(`Overlaps these insights ↓ (${ins.length})`, box));
    }
    return frag;
  }

  function drawerApex() {
    const frag = el("div");
    frag.appendChild(el("div", { class: "d-kicker" }, [el("span", { class: "d-pill pill-apex" }, "The core question")]));
    frag.appendChild(el("div", { class: "d-title" }, RUN.coreQuestion || RUN.title));
    if (RUN.purpose && RUN.purpose.northStar) frag.appendChild(section("Purpose (North Star)", el("p", {}, RUN.purpose.northStar)));
    const box = el("div", { class: "d-chips" });
    RUN.spovs.forEach((s) => box.appendChild(chip(s.id, { badge: "S" + s.num, text: s.assertion }, "c-s")));
    frag.appendChild(section(`Answered by ${RUN.spovs.length} Spiky POVs ↓`, box));
    return frag;
  }

  function verdictClass(v) {
    v = (v || "").toUpperCase();
    if (/FAIL|REFUT/.test(v)) return "verdict-fail";
    if (/WEAK|PARTLY|CONTEST|PENDING|SPLIT|BORDER/.test(v)) return "verdict-weak";
    if (/PASS|HOLD|ESTABLISH|DISPUTE|CONFIRM/.test(v)) return "verdict-pass";
    return "";
  }

  // =========================================================================
  //  CANVAS: pan / zoom / fit / tooltip
  // =========================================================================
  let dragMoved = false;
  function wireCanvas() {
    const svgEl = $("#graph");
    let down = false, sx = 0, sy = 0, ox = 0, oy = 0;
    svgEl.addEventListener("mousedown", (e) => {
      cancelViewTween();
      down = true; dragMoved = false; sx = e.clientX; sy = e.clientY; ox = view.x; oy = view.y;
      svgEl.classList.add("grabbing");
    });
    // Esc / Backspace: deselect the focused node (2D or 3D), then exit fullscreen
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" && e.key !== "Backspace") return;
      const tag = (e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || e.target.isContentEditable) return;
      if (selectedId || sel3d) { e.preventDefault(); closeDrawer(); }
      else if (document.body.classList.contains("tree-max")) { e.preventDefault(); toggleMax(); }
    });
    svgEl.addEventListener("dblclick", (e) => { if (!e.target.closest(".node")) toggleMax(); });
    // WASD / arrow keys smoothly pan the camera around the tree (2D + 3D)
    const KEYDIR = {
      arrowleft: "l", a: "l", arrowright: "r", d: "r", arrowup: "u", w: "u", arrowdown: "dn", s: "dn",
      ",": "zout", ".": "zin", "<": "zout", ">": "zin",   // , / . zoom out / in (with Shift too)
      z: "zin", x: "zout",                                 // z / x zoom in / out
    };
    window.addEventListener("keydown", (e) => {
      if (!$('[data-panel="tree"]').classList.contains("is-active")) return;
      const tag = (e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || e.target.isContentEditable) return;
      if (e.key === " " || e.code === "Space") {   // space: recenter + show the whole tree
        e.preventDefault();
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        if (selectedId || sel3d) closeDrawer();
        fitAll();
        return;
      }
      if (VIEW3D && "1234".includes(e.key)) {      // 1-4: highlight a DOK layer in 3D
        e.preventDefault(); setLayer3d(+e.key); return;
      }
      const dir = KEYDIR[e.key.toLowerCase()];
      if (!dir) return;
      e.preventDefault();
      moveFast = e.shiftKey;
      if (VIEW3D) cam3d.auto = false;
      if (!heldKeys.has(dir)) { heldKeys.add(dir); if (!moveRAF) moveRAF = requestAnimationFrame(moveLoop); }
    });
    window.addEventListener("keyup", (e) => { const d = KEYDIR[e.key.toLowerCase()]; if (d) heldKeys.delete(d); });
    window.addEventListener("blur", () => heldKeys.clear());
    window.addEventListener("mousemove", (e) => {
      if (!down) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) + Math.abs(dy) > 4) dragMoved = true;
      view.x = ox + dx; view.y = oy + dy; clampView(); applyView();
    });
    window.addEventListener("mouseup", () => { down = false; svgEl.classList.remove("grabbing"); });
    svgEl.addEventListener("click", (e) => {
      if (!(e.target === svgEl || e.target.id === "viewport" || e.target.id === "edges")) return;
      if (dragMoved) return;
      if (selectedId) closeDrawer();       // first click: drop the focused branch
      else toggleMax();                    // click empty space -> fullscreen the tree
    });
    svgEl.addEventListener("wheel", (e) => {
      e.preventDefault();
      const rect = svgEl.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      // scale zoom to the actual scroll amount (gentle) + normalize line/page modes
      let d = e.deltaY;
      if (e.deltaMode === 1) d *= 16;         // lines -> px
      else if (e.deltaMode === 2) d *= 100;   // pages -> px
      d = clamp(d, -120, 120);
      const factor = Math.exp(-d * 0.0017);   // higher coefficient = more sensitive
      cancelViewTween();
      zoomAt(mx, my, factor);
    }, { passive: false });
  }

  function applyView() {
    $("#viewport").setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.k})`);
    updateTierLabels();
    updateMinimapViewport();
  }

  // ---- minimap ------------------------------------------------------------
  let MM = null;
  function renderMinimap() {
    const svgEl = $("#mmSvg");
    const box = $("#minimap");
    if (!svgEl || !box || !POS._bbox) return;
    const MW = box.clientWidth || 220, MH = box.clientHeight || 128;
    const bb = POS._bbox;
    const bw = bb.maxX - bb.minX, bh = bb.maxY - bb.minY;
    const k = Math.min(MW / bw, MH / bh) * 0.92;
    MM = { k, padX: (MW - bw * k) / 2, padY: (MH - bh * k) / 2, minX: bb.minX, minY: bb.minY, MW, MH };
    svgEl.setAttribute("viewBox", `0 0 ${MW} ${MH}`);
    const colr = { source: "#38bdf8", cluster: "#38bdf8", insight: "#a78bfa", spov: "#f6b73c", apex: "#34d399" };
    let html = "";
    for (const [, p] of POS) {
      const x = MM.padX + (p.x - bb.minX) * k, y = MM.padY + (p.y - bb.minY) * k;
      const w = Math.max(2.2, p.w * k), h = Math.max(2.2, p.h * k);
      html += `<rect x="${(x - w / 2).toFixed(1)}" y="${(y - h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="1" fill="${colr[p.type] || "#7c8db5"}" opacity="0.85"/>`;
    }
    html += `<rect id="mmViewport" class="mm-viewport" x="0" y="0" width="0" height="0" rx="2"/>`;
    svgEl.innerHTML = html;
    updateMinimapViewport();
  }
  function updateMinimapViewport() {
    if (!MM) return;
    const r = $("#mmViewport");
    if (!r) return;
    const holder = $("#canvasHolder");
    const cw = holder.clientWidth, ch = holder.clientHeight;
    const x0 = (0 - view.x) / view.k, x1 = (cw - view.x) / view.k;
    const y0 = (0 - view.y) / view.k, y1 = (ch - view.y) / view.k;
    r.setAttribute("x", (MM.padX + (x0 - MM.minX) * MM.k).toFixed(1));
    r.setAttribute("y", (MM.padY + (y0 - MM.minY) * MM.k).toFixed(1));
    r.setAttribute("width", Math.max(4, (x1 - x0) * MM.k).toFixed(1));
    r.setAttribute("height", Math.max(4, (y1 - y0) * MM.k).toFixed(1));
  }
  function wireMinimap() {
    const box = $("#minimap");
    if (!box) return;
    let dragging = false;
    const jump = (ev) => {
      if (!MM) return;
      cancelViewTween();
      const rect = box.getBoundingClientRect();
      const cx = (ev.clientX - rect.left - MM.padX) / MM.k + MM.minX;
      const cy = (ev.clientY - rect.top - MM.padY) / MM.k + MM.minY;
      const holder = $("#canvasHolder");
      view.x = holder.clientWidth / 2 - cx * view.k;
      view.y = holder.clientHeight / 2 - cy * view.k;
      clampView(); applyView();
    };
    box.addEventListener("mousedown", (e) => { e.stopPropagation(); dragging = true; jump(e); });
    window.addEventListener("mousemove", (e) => { if (dragging) jump(e); });
    window.addEventListener("mouseup", () => { dragging = false; });
    box.addEventListener("click", (e) => e.stopPropagation());
  }
  // smallest useful zoom: the scale at which the whole graph fits the viewport
  // (with a little slack). Prevents zooming out into a tiny square of empty space.
  function getMinK() {
    const holder = $("#canvasHolder");
    const cw = holder.clientWidth || 900, ch = holder.clientHeight || 600;
    const bb = POS._bbox || { minX: 0, maxX: 960, minY: 0, maxY: 700 };
    const fitAll = Math.min((cw - 40) / (bb.maxX - bb.minX), (ch - 40) / (bb.maxY - bb.minY));
    return clamp(fitAll * 0.9, 0.05, 1.0);
  }
  function zoomAt(mx, my, factor) {
    const k2 = clamp(view.k * factor, getMinK(), 3.6);
    const r = k2 / view.k;
    view.x = mx - (mx - view.x) * r;
    view.y = my - (my - view.y) * r;
    view.k = k2; clampView(); applyView();
  }

  // keep the graph on-screen: center a dimension when the content is smaller than
  // the canvas, otherwise stop panning once an edge reaches the margin
  function clampView() {
    const holder = $("#canvasHolder");
    const cw = holder.clientWidth || 900, ch = holder.clientHeight || 600;
    const bb = POS._bbox;
    if (!bb) return;
    const w = (bb.maxX - bb.minX) * view.k, h = (bb.maxY - bb.minY) * view.k;
    // "border" you can pan into around the tree (larger vertically so you can move
    // the camera up/down even when the tree already fits the height).
    const overX = cw * 0.32, overY = ch * 0.55;
    if (w <= cw) {
      const c = (cw - w) / 2 - bb.minX * view.k;      // centered rest position
      view.x = clamp(view.x, c - overX, c + overX);
    } else {
      view.x = clamp(view.x, cw - overX - bb.maxX * view.k, overX - bb.minX * view.k);
    }
    if (h <= ch) {
      const c = (ch - h) / 2 - bb.minY * view.k;
      view.y = clamp(view.y, c - overY, c + overY);
    } else {
      view.y = clamp(view.y, ch - overY - bb.maxY * view.k, overY - bb.minY * view.k);
    }
  }
  function zoomBy(factor) {
    const holder = $("#canvasHolder");
    zoomAt(holder.clientWidth / 2, holder.clientHeight / 2, factor);
  }
  function fitTarget() {
    const holder = $("#canvasHolder");
    const cw = holder.clientWidth, ch = holder.clientHeight;
    const bb = POS._bbox;
    if (!cw || !ch || !bb) return null;
    const bw = bb.maxX - bb.minX, bh = bb.maxY - bb.minY;
    if (ORIENT === "h") {
      // fit width (columns readable), pan vertically
      const k = clamp((cw - 24) / bw, 0.34, 1.2);
      return { k, x: 16 - bb.minX * k, y: (ch - bh * k) / 2 - bb.minY * k };
    }
    // vertical: fill the viewport height so nodes are large; the tree overflows
    // horizontally and you pan (drag / WASD / minimap) to explore. Scroll out to
    // getMinK to see the whole tree at once.
    const k = clamp((ch - 20) / bh, 0.34, 1.9);
    return { k, x: (cw - bw * k) / 2 - bb.minX * k, y: (ch - bh * k) / 2 - bb.minY * k };
  }
  function fitView(animate) {
    const t = fitTarget();
    if (!t) return;
    if (animate) { animateView(t); return; }
    view.k = t.k; view.x = t.x; view.y = t.y;
    clampView(); applyView();
  }

  // Space bar: recenter and frame the ENTIRE tree (whole-tree overview), unlike the
  // zoomed-in default fit. In 3D it resets the orbit and frames the whole cone.
  function fitAll() {
    if (VIEW3D) { cam3d.yaw = 0.6; cam3d.pitch = -0.52; cam3d.auto = true; fit3d(); return; }
    const holder = $("#canvasHolder");
    const cw = holder.clientWidth, ch = holder.clientHeight;
    const bb = POS._bbox;
    if (!cw || !ch || !bb) return;
    const bw = bb.maxX - bb.minX, bh = bb.maxY - bb.minY;
    const k = clamp(Math.min((cw - 40) / bw, (ch - 40) / bh), 0.05, 1.6);
    animateView({ k, x: (cw - bw * k) / 2 - bb.minX * k, y: (ch - bh * k) / 2 - bb.minY * k });
  }

  // easeInOutCubic tween of view.{x,y,k}
  function animateView(target, dur = 520) {
    if (viewTween) cancelAnimationFrame(viewTween);
    const from = { x: view.x, y: view.y, k: view.k };
    const t0 = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = ease(p);
      view.x = from.x + (target.x - from.x) * e;
      view.y = from.y + (target.y - from.y) * e;
      view.k = from.k + (target.k - from.k) * e;
      applyView();
      viewTween = p < 1 ? requestAnimationFrame(step) : null;
    };
    viewTween = requestAnimationFrame(step);
  }

  // continuous, eased camera panning while WASD/arrow keys are held (with a little
  // inertia on release) so movement feels smooth instead of a series of jumps.
  function moveLoop() {
    let tx = 0, ty = 0;
    if (heldKeys.has("l")) tx += 1;
    if (heldKeys.has("r")) tx -= 1;
    if (heldKeys.has("u")) ty += 1;
    if (heldKeys.has("dn")) ty -= 1;
    if (tx && ty) { const inv = 1 / Math.SQRT2; tx *= inv; ty *= inv; }
    const speed = moveFast ? 26 : 13;
    moveVel.x += (tx * speed - moveVel.x) * 0.18;
    moveVel.y += (ty * speed - moveVel.y) * 0.18;
    const zf = moveFast ? 1.05 : 1.028;                       // per-frame zoom step for , / .
    const zoomIn = heldKeys.has("zin"), zoomOut = heldKeys.has("zout");
    if (VIEW3D) {
      cam3d.panX += moveVel.x; cam3d.panY += moveVel.y;
      if (zoomIn) cam3d.dist = clamp(cam3d.dist / zf, 350, 9000);
      else if (zoomOut) cam3d.dist = clamp(cam3d.dist * zf, 350, 9000);
      render3d();
    } else {
      cancelViewTween();
      view.x += moveVel.x; view.y += moveVel.y;
      if (zoomIn) zoomBy(zf);                                 // zoomBy centers + clamps + applies
      else if (zoomOut) zoomBy(1 / zf);
      else { clampView(); applyView(); }
    }
    if (heldKeys.size || Math.abs(moveVel.x) > 0.15 || Math.abs(moveVel.y) > 0.15) {
      moveRAF = requestAnimationFrame(moveLoop);
    } else { moveRAF = null; moveVel.x = 0; moveVel.y = 0; }
  }
  function cancelViewTween() { if (viewTween) { cancelAnimationFrame(viewTween); viewTween = null; } }

  function connectedSet(id) {
    const p = POS.get(id);
    if (!p || p.type === "apex") { const s = new Set(POS.keys()); s.delete("_width"); return s; }
    const keep = new Set([id]);
    reachable(id, ADJ.up).forEach((x) => keep.add(x));
    reachable(id, ADJ.down).forEach((x) => keep.add(x));
    return keep;
  }

  // zoom to frame a selected node's hierarchy line (its connected sub-graph)
  function focusNode(id) {
    const p = POS.get(id);
    if (!p) return;
    const keep = connectedSet(id);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    keep.forEach((k) => {
      const q = POS.get(k); if (!q) return;
      minX = Math.min(minX, q.x - q.w / 2); maxX = Math.max(maxX, q.x + q.w / 2);
      minY = Math.min(minY, q.y - q.h / 2); maxY = Math.max(maxY, q.y + q.h / 2);
    });
    if (!isFinite(minX)) return;
    const holder = $("#canvasHolder");
    const cw = holder.clientWidth, ch = holder.clientHeight;
    if (cw < 200 || ch < 200) { setTimeout(() => { if (selectedId === id) focusNode(id); }, 80); return; }
    const pad = 70;
    const bw = (maxX - minX) + pad * 2, bh = (maxY - minY) + pad * 2;
    // never zoom out below the normal full-tree fit; zoom IN for narrow lineages
    const ft = fitTarget();
    const kmin = Math.max(ft ? ft.k : 0.34, 0.3);
    const k = clamp(Math.min(cw / bw, ch / bh), kmin, 2.2);
    // center the CLICKED node dead-center in the viewport (not the lineage bbox)
    animateView({ k, x: cw / 2 - p.x * k, y: ch / 2 - p.y * k });
  }

  // tooltip
  let tipEl = null;
  function tip() { if (!tipEl) { tipEl = el("div", { class: "svg-tip" }); $("#canvasHolder").appendChild(tipEl); } return tipEl; }
  function showTip(ev, p) {
    const t = tip();
    let html = "";
    if (p.type === "source") html = `<b>${esc(p.data.label)}</b><br>${p.data.factCount} facts · ${esc(p.data.category || "")}`;
    else if (p.type === "cluster") html = `<b>${esc(p.data.category)}</b><br>${p.data.sourceIds.length} sources · click to expand`;
    else if (p.type === "insight") html = `<b>Insight ${p.data.num}</b><br>${esc(p.data.label)}`;
    else if (p.type === "spov") html = `<b>SPOV ${p.data.num} · ${p.data.spovTier}</b><br>${esc(p.data.label)}`;
    else html = `<b>Core question</b><br>${esc(p.data.label)}`;
    t.innerHTML = html; t.classList.add("show"); moveTip(ev);
  }
  function moveTip(ev) {
    if (!tipEl) return;
    const rect = $("#canvasHolder").getBoundingClientRect();
    tipEl.style.left = (ev.clientX - rect.left) + "px";
    tipEl.style.top = (ev.clientY - rect.top - 12) + "px";
  }
  function hideTip() { if (tipEl) tipEl.classList.remove("show"); }

  // =========================================================================
  //  3D VIEW (dependency-free canvas projection + orbit)
  // =========================================================================
  let VIEW3D = false;
  let sel3d = null;
  let hl3dTier = null;              // highlighted DOK tier in 3D (1 sources .. 4 question), or null
  const spovHidden = new Set();     // SPOV tiers hidden by the tier filter (e.g. "Weak")
  let tween3dRAF = null;            // camera fly-to animation handle
  const cam3d = { yaw: 0.6, pitch: -0.52, dist: 1550, focal: 950, panX: 0, panY: 0, auto: true };
  let nodes3d = [], raf3d = null, drag3d = false;
  const COL3D = { source: "#38bdf8", cluster: "#38bdf8", insight: "#a78bfa", spov: "#f6b73c", apex: "#34d399" };

  function build3d() {
    nodes3d = [];
    if (!BASE) return;
    // A cone/tornado: each tier is a horizontal ring, widest at the bottom (sources),
    // narrowing to the single Core-question node at the top. Tiers are far apart on Y
    // so inter-tier links are never hidden behind the ring below them.
    // tier 1 = sources (bottom) ... 4 = apex (top)
    const tierY = { 4: 980, 3: 340, 2: -260, 1: -860 };
    const minR = { 1: 300, 2: 220, 3: 140, 4: 0 };
    const byTier = { 1: [], 2: [], 3: [], 4: [] };
    for (const [, p] of BASE) (byTier[p.tier] || (byTier[p.tier] = [])).push(p);
    const push3d = (p, x, y, z) => nodes3d.push({
      id: p.id, type: p.type, tier: p.tier, data: p.data, color: COL3D[p.type] || "#7c8db5", x, y, z,
      label: p.type === "apex" ? "Core question" : p.type === "insight" ? "Insight " + p.data.num
        : p.type === "spov" ? "SPOV " + p.data.num : (p.data.label || ""),
    });
    for (const t of [1, 2, 3, 4]) {
      const arr = (byTier[t] || []).slice().sort((a, b) => a.x - b.x); // keep barycenter order around the ring
      const n = arr.length;
      if (t === 4 || n <= 1) { arr.forEach((p) => push3d(p, 0, tierY[t], 0)); continue; }
      const spacing = t === 1 ? 150 : 168;
      const R = Math.max(minR[t], (n * spacing) / (2 * Math.PI));  // circumference fits the nodes
      arr.forEach((p, i) => {
        const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
        push3d(p, Math.cos(ang) * R, tierY[t], Math.sin(ang) * R);
      });
    }
  }
  function rot3dAt(p, yaw, pitch) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const x = p.x * cy - p.z * sy, z1 = p.x * sy + p.z * cy;
    const cx = Math.cos(pitch), sx = Math.sin(pitch);
    return { x, y: p.y * cx - z1 * sx, z: p.y * sx + z1 * cx };
  }
  function rot3d(p) { return rot3dAt(p, cam3d.yaw, cam3d.pitch); }
  function project3d(p, cw, ch) {
    const r = rot3d(p);
    const s = cam3d.focal / Math.max(1, cam3d.dist - r.z);
    return { sx: cw / 2 + r.x * s + cam3d.panX, sy: ch / 2 - r.y * s + cam3d.panY, s, depth: r.z };
  }
  function mix3d(hex, f) {   // f > 1 lightens, f < 1 darkens (for sphere shading)
    const n = parseInt(hex.slice(1), 16);
    const r = Math.min(255, ((n >> 16) & 255) * f), g = Math.min(255, ((n >> 8) & 255) * f), b = Math.min(255, (n & 255) * f);
    return `rgb(${r | 0},${g | 0},${b | 0})`;
  }
  // Keep the cone on screen: bound cam3d.pan so it can't drift infinitely away.
  // Projects the nodes WITHOUT pan to get their screen bounds, then clamps the pan
  // to a bounded overscroll margin (same idea as the 2D clampView).
  function clamp3d(cw, ch) {
    if (!nodes3d.length) return;
    let minSx = Infinity, maxSx = -Infinity, minSy = Infinity, maxSy = -Infinity;
    for (const n of nodes3d) {
      const r = rot3d(n);
      const s = cam3d.focal / Math.max(1, cam3d.dist - r.z);
      const sx = cw / 2 + r.x * s, sy = ch / 2 - r.y * s;   // no pan
      if (sx < minSx) minSx = sx; if (sx > maxSx) maxSx = sx;
      if (sy < minSy) minSy = sy; if (sy > maxSy) maxSy = sy;
    }
    const overX = cw * 0.4, overY = ch * 0.4, cwC = maxSx - minSx, chC = maxSy - minSy;
    if (cwC <= cw) { const c = (cw - cwC) / 2 - minSx; cam3d.panX = clamp(cam3d.panX, c - overX, c + overX); }
    else cam3d.panX = clamp(cam3d.panX, cw - overX - maxSx, overX - minSx);
    if (chC <= ch) { const c = (ch - chC) / 2 - minSy; cam3d.panY = clamp(cam3d.panY, c - overY, c + overY); }
    else cam3d.panY = clamp(cam3d.panY, ch - overY - maxSy, overY - minSy);
  }
  function render3d() {
    const cv = $("#canvas3d"); if (!cv) return;
    const holder = $("#canvasHolder");
    const cw = holder.clientWidth, ch = holder.clientHeight;
    if (!cw || !ch) return;
    clamp3d(cw, ch);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(cw * dpr)) cv.width = Math.round(cw * dpr);
    if (cv.height !== Math.round(ch * dpr)) cv.height = Math.round(ch * dpr);
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    // what to spotlight: a selected node's lineage takes precedence; otherwise a
    // highlighted DOK layer (keep = that tier's nodes, edges that touch it stay lit).
    let keep = null, layerMode = false;
    if (sel3d) keep = connectedSet(sel3d);
    else if (hl3dTier) { keep = new Set(nodes3d.filter((n) => n.tier === hl3dTier).map((n) => n.id)); layerMode = true; }
    const hiddenIds = new Set(nodes3d.filter((n) => n.type === "spov" && spovHidden.has(n.data.spovTier)).map((n) => n.id));
    const P = new Map();
    nodes3d.forEach((n) => P.set(n.id, project3d(n, cw, ch)));
    const flow = -(performance.now() * 0.045);   // animated dash offset -> path-trace "current"
    // edges back-to-front
    DISPLAY_EDGES.map((e) => ({ e, d: ((P.get(e.from) || {}).depth || 0) + ((P.get(e.to) || {}).depth || 0) }))
      .sort((a, b) => a.d - b.d)
      .forEach(({ e }) => {
        const a = P.get(e.from), b = P.get(e.to); if (!a || !b) return;
        if (hiddenIds.has(e.from) || hiddenIds.has(e.to)) return;   // filtered-out SPOV edges
        const on = !keep || (layerMode ? (keep.has(e.from) || keep.has(e.to)) : (keep.has(e.from) && keep.has(e.to)));
        const trace = sel3d && on && !layerMode;   // flowing current along the selected lineage
        if (trace) { ctx.setLineDash([5, 7]); ctx.lineDashOffset = flow; ctx.strokeStyle = "rgba(190,215,255,0.95)"; ctx.lineWidth = 2.2; }
        else { ctx.setLineDash([]); ctx.strokeStyle = on ? "rgba(165,195,245,0.62)" : "rgba(120,140,180,0.06)"; ctx.lineWidth = on ? 1.6 : 1; }
        ctx.beginPath(); ctx.moveTo(a.sx, a.sy);
        ctx.bezierCurveTo((a.sx + b.sx) / 2, a.sy, (a.sx + b.sx) / 2, b.sy, b.sx, b.sy); ctx.stroke();
      });
    ctx.setLineDash([]);
    // nodes back-to-front, drawn as shaded spheres
    nodes3d.slice().sort((n1, n2) => P.get(n1.id).depth - P.get(n2.id).depth).forEach((n) => {
      const pr = P.get(n.id);
      const on = (!keep || keep.has(n.id)) && !hiddenIds.has(n.id);
      const baseR = n.type === "apex" ? 44 : n.type === "spov" ? 28 : n.type === "insight" ? 24 : 19;
      const R = Math.max(4, baseR * pr.s);
      ctx.globalAlpha = on ? 1 : 0.12;
      const g = ctx.createRadialGradient(pr.sx - R * 0.36, pr.sy - R * 0.4, R * 0.12, pr.sx, pr.sy, R);
      g.addColorStop(0, mix3d(n.color, 1.55));
      g.addColorStop(0.55, n.color);
      g.addColorStop(1, mix3d(n.color, 0.42));
      ctx.beginPath(); ctx.arc(pr.sx, pr.sy, R, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
      if (n.id === sel3d) { ctx.lineWidth = 3; ctx.strokeStyle = "#fff"; ctx.stroke(); }
      // glossy highlight for a 3D sphere feel
      ctx.globalAlpha = on ? 0.55 : 0.06;
      ctx.beginPath(); ctx.arc(pr.sx - R * 0.32, pr.sy - R * 0.36, R * 0.26, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.fill();
      ctx.globalAlpha = 1;
      // label below the sphere (sources only when close, to reduce clutter)
      if (on && R > 7 && (n.type !== "source" || pr.s > 0.62 || n.id === sel3d)) {
        ctx.fillStyle = "#dce6ff"; ctx.textAlign = "center"; ctx.textBaseline = "top";
        ctx.font = `${Math.max(9, Math.min(13, 11 * pr.s))}px Inter, sans-serif`;
        const lab = n.label.length > 20 ? n.label.slice(0, 18) + "\u2026" : n.label;
        ctx.fillText(lab, pr.sx, pr.sy + R + 3);
      }
    });
  }
  function loop3d() {
    if (!VIEW3D) { raf3d = null; return; }
    if ((cam3d.auto && !drag3d) || sel3d) {   // rotate, or flow the path-trace while a node is selected
      if (cam3d.auto && !drag3d) cam3d.yaw += 0.0015;
      render3d();
      raf3d = requestAnimationFrame(loop3d);
    } else {
      raf3d = null;                            // idle: stop looping; interactions render on demand
    }
  }
  // Fly-to: smoothly rotate the cone so the clicked node faces front-center and zoom in.
  function tween3d(target, dur = 520) {
    if (tween3dRAF) cancelAnimationFrame(tween3dRAF);
    if (cam3d.auto) { cam3d.auto = false; syncSpin3d(); }   // don't fight the fly-to with auto-rotate
    const from = { yaw: cam3d.yaw, pitch: cam3d.pitch, dist: cam3d.dist, panX: cam3d.panX, panY: cam3d.panY };
    const keys = Object.keys(target);
    const t0 = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur), e = ease(p);
      keys.forEach((k) => { cam3d[k] = from[k] + (target[k] - from[k]) * e; });
      render3d();
      tween3dRAF = p < 1 ? requestAnimationFrame(step) : null;
    };
    tween3dRAF = requestAnimationFrame(step);
  }
  function flyTo3d(id) {
    const n = nodes3d.find((x) => x.id === id); if (!n) return;
    let yawT = Math.atan2(n.x, n.z);                 // rotate node to front (its rotated x -> 0)
    let d = (yawT - cam3d.yaw) % (2 * Math.PI);      // shortest angular path
    if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
    yawT = cam3d.yaw + d;
    const distT = clamp(cam3d.dist * 0.72, 550, 9000);
    const rt = rot3dAt(n, yawT, cam3d.pitch);
    const sT = cam3d.focal / Math.max(1, distT - rt.z);
    tween3d({ yaw: yawT, dist: distT, panX: 0, panY: rt.y * sT }, 520);   // center it vertically too
  }
  function fit3d() {
    cam3d.panX = 0; cam3d.panY = 0;
    const holder = $("#canvasHolder");
    const cw = holder.clientWidth || 1200, ch = holder.clientHeight || 700;
    let W = 300;
    nodes3d.forEach((n) => { W = Math.max(W, Math.hypot(n.x, n.z) + 150, Math.abs(n.y) + 90); });
    cam3d.dist = clamp(cam3d.focal * W / (Math.min(cw, ch) * 0.46) + 240, 700, 8000);
    render3d();
  }
  function toggle3d() {
    VIEW3D = !VIEW3D;
    $("#btn3d").classList.toggle("on", VIEW3D);
    $("#canvasHolder").classList.toggle("threed", VIEW3D);
    $(".tree-wrap").classList.toggle("threed", VIEW3D);
    $("#canvasHint") && ($("#canvasHint").textContent = VIEW3D ? "drag to orbit \u00b7 scroll/,. zoom \u00b7 WASD pan \u00b7 1-4 highlight layer \u00b7 hover a node \u00b7 space reset" : "scroll or ,\u00a0. to zoom \u00b7 drag or WASD/arrows to move \u00b7 space to reset \u00b7 click a node");
    if (VIEW3D) {
      selectedId = null; focusMode = false; hl3dTier = null;
      $(".layout").classList.remove("drawer-open");
      POS = BASE; cam3d.auto = true; build3d(); fit3d(); loop3d();
      updateLayerChips(); syncSpin3d(); spovHidden.clear(); buildTierFilter();
    } else {
      if (raf3d) cancelAnimationFrame(raf3d); raf3d = null; sel3d = null; hl3dTier = null;
      hideTip();
      $(".layout").classList.remove("drawer-open");
      POS = BASE; renderGraph();
      if (MODE === "live") revealLive(false); else setBuildStep(4, false);
      fitView();
    }
  }
  function updateLayerChips() {
    $$("#legend3d .lg-chip[data-tier]").forEach((c) => c.classList.toggle("on", +c.dataset.tier === hl3dTier));
  }
  // build the "Filter SPOV tiers" chips from the tiers actually present in this run
  function buildTierFilter() {
    const box = $("#tierFilter"); if (!box) return;
    box.innerHTML = "";
    const order = { Validated: 0, Strong: 1, Weak: 2, Promising: 3, Candidate: 4 };
    const tiers = [...new Set(nodes3d.filter((n) => n.type === "spov").map((n) => n.data.spovTier).filter(Boolean))]
      .sort((a, b) => (order[a] ?? 9) - (order[b] ?? 9));
    if (tiers.length < 2) return;   // nothing worth filtering
    box.appendChild(el("div", { class: "lg-title" }, "Filter SPOV tiers"));
    tiers.forEach((t) => {
      const chip = el("button", { class: "lg-chip tf-chip on", title: "Show / hide " + t + " SPOVs" }, t);
      chip.addEventListener("click", () => {
        if (spovHidden.has(t)) spovHidden.delete(t); else spovHidden.add(t);
        chip.classList.toggle("on", !spovHidden.has(t));
        render3d();
      });
      box.appendChild(chip);
    });
  }
  function setLayer3d(t) {
    hl3dTier = (hl3dTier === t) ? null : t;
    if (hl3dTier) { sel3d = null; closeDrawerSoft3d(); }   // layer highlight and node focus are exclusive
    updateLayerChips();
    render3d();
  }
  function closeDrawerSoft3d() { $(".layout").classList.remove("drawer-open"); }
  function syncSpin3d() {
    const b = $("#lgSpin"); if (!b) return;
    b.classList.toggle("on", cam3d.auto);
    b.innerHTML = cam3d.auto ? "\u23F8 Rotating" : "\u25B6 Paused";
  }
  function toggleSpin3d() { cam3d.auto = !cam3d.auto; syncSpin3d(); if (cam3d.auto && !raf3d) loop3d(); }

  function wire3d() {
    const cv = $("#canvas3d"); if (!cv) return;
    let down = false, sx = 0, sy = 0, moved = false;
    cv.addEventListener("mousedown", (e) => { down = true; drag3d = true; moved = false; sx = e.clientX; sy = e.clientY; cv.classList.add("grabbing"); });
    window.addEventListener("mousemove", (e) => {
      if (!down) return;
      const dx = e.clientX - sx, dy = e.clientY - sy; sx = e.clientX; sy = e.clientY;
      if (Math.abs(dx) + Math.abs(dy) > 3) { moved = true; if (cam3d.auto) { cam3d.auto = false; syncSpin3d(); } }
      if (e.shiftKey) { cam3d.panX += dx; cam3d.panY += dy; }
      else { cam3d.yaw += dx * 0.007; cam3d.pitch = clamp(cam3d.pitch + dy * 0.007, -1.45, 1.45); }
      render3d();
    });
    window.addEventListener("mouseup", () => { down = false; drag3d = false; cv.classList.remove("grabbing"); });
    cv.addEventListener("wheel", (e) => {
      e.preventDefault();
      let d = e.deltaY; if (e.deltaMode === 1) d *= 16; else if (e.deltaMode === 2) d *= 100;
      d = clamp(d, -140, 140);
      cam3d.dist = clamp(cam3d.dist * Math.exp(d * 0.0017), 350, 9000);
      render3d();
    }, { passive: false });
    cv.addEventListener("click", (e) => {
      if (moved) return;
      const holder = $("#canvasHolder"), rect = holder.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const cw = holder.clientWidth, ch = holder.clientHeight;
      let best = null, bestD = 1e9;
      nodes3d.forEach((n) => { const pr = project3d(n, cw, ch); const d = Math.hypot(pr.sx - mx, pr.sy - my); if (d < bestD) { bestD = d; best = { n, pr }; } });
      if (best && bestD < Math.max(26, 55 * best.pr.s)) {
        if (best.n.type === "cluster") { toggle3d(); expandCategory(best.n.data.category); return; }
        sel3d = best.n.id; hl3dTier = null; updateLayerChips(); renderDrawer(best.n.id); openDrawer();
        flyTo3d(best.n.id);          // fly-to: camera eases to center & frame the node
        if (!raf3d) loop3d();        // keep the path-trace flowing while selected
      } else if (sel3d) { sel3d = null; render3d(); }   // first empty click: drop selection
      else if (hl3dTier) { setLayer3d(hl3dTier); }      // then empty click: drop layer highlight
      else toggleMax();                                 // then empty click -> fullscreen
    });
    // hover tooltip (nodes3d carry .type/.data, so showTip works directly)
    cv.addEventListener("mousemove", (e) => {
      if (down) { hideTip(); return; }
      const holder = $("#canvasHolder"), rect = holder.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const cw = holder.clientWidth, ch = holder.clientHeight;
      let best = null, bestD = 1e9;
      nodes3d.forEach((n) => { const pr = project3d(n, cw, ch); const d = Math.hypot(pr.sx - mx, pr.sy - my); if (d < bestD) { bestD = d; best = { n, pr }; } });
      if (best && bestD < Math.max(22, 50 * best.pr.s)) { showTip(e, best.n); cv.style.cursor = "pointer"; }
      else { hideTip(); cv.style.cursor = ""; }
    });
    cv.addEventListener("mouseleave", hideTip);
    // legend: click a tier to highlight that layer; toggle auto-rotation
    $$("#legend3d .lg-chip[data-tier]").forEach((chip) =>
      chip.addEventListener("click", () => setLayer3d(+chip.dataset.tier)));
    const spin = $("#lgSpin");
    if (spin) spin.addEventListener("click", toggleSpin3d);
  }

  // =========================================================================
  //  TREE HEADER
  // =========================================================================
  function renderTreeHeader() {
    $("#treeQuestion").textContent = RUN.coreQuestion || RUN.title;
    const rel = $("#treeRel");
    if (!rel) return;
    rel.innerHTML = "";
    if (RUN.parent && RUN.parent.slug) {
      rel.appendChild(el("button", { class: "rel-chip parent", title: "Open the parent BrainLift", onclick: () => loadRun(RUN.parent.slug) },
        [el("span", { class: "rc-ico" }, "\u25C2"), "Part of: " + RUN.parent.title]));
    }
    const kids = RUN.children || [];
    if (kids.length) {
      const running = kids.filter((c) => c.status === "running").length;
      const chip = el("button", { class: "rel-chip children" + (running ? " live" : ""), title: "See the child BrainLifts", onclick: () => gotoChildren() },
        [el("span", { class: "rc-ico" }, "\u2921"),
         `${kids.length} child BrainLift${kids.length > 1 ? "s" : ""}` + (running ? ` \u00b7 ${running} running` : "")]);
      rel.appendChild(chip);
    }
  }
  function gotoChildren() {
    activateTab("overview");
    requestAnimationFrame(() => { const p = $("#childPanel"); if (p) p.scrollIntoView({ behavior: "smooth", block: "start" }); });
  }

  // =========================================================================
  //  OVERVIEW TAB
  // =========================================================================
  function renderOverview() {
    const ov = $("#overview");
    ov.innerHTML = "";
    const P = RUN.purpose || {};

    const hero = el("div", { class: "ov-hero" });
    if (RUN.parent && RUN.parent.slug) {
      hero.appendChild(el("button", { class: "ov-parent", onclick: () => loadRun(RUN.parent.slug) },
        [el("span", { class: "rc-ico" }, "\u25C2"), "Part of a larger BrainLift: ", el("b", {}, RUN.parent.title)]));
    }
    if (RUN.headline) hero.appendChild(el("div", { class: "ov-headline" }, RUN.headline));
    if (P.northStar) hero.appendChild(el("div", { class: "ov-purpose" }, P.northStar));
    ov.appendChild(hero);

    // child brainlifts (big, contested sub-topics resolved first and fed back in)
    const kids = RUN.children || [];
    if (kids.length) {
      const panel = el("div", { class: "ov-card full child-panel", id: "childPanel", style: "margin-bottom:20px" }, [
        el("h3", {}, `Child BrainLifts (${kids.length}) - sub-topics resolved as their own runs, fed back in as pre-gated input`),
      ]);
      const list = el("div", { class: "child-list" });
      kids.forEach((c) => list.appendChild(childCard(c)));
      panel.appendChild(list);
      ov.appendChild(panel);
    }

    const grid = el("div", { class: "ov-grid" });
    // core question + target user
    const qCard = el("div", { class: "ov-card" }, [el("h3", {}, "The question being answered")]);
    qCard.appendChild(el("p", { class: "ov-purpose", style: "font-weight:600;color:var(--text)" }, RUN.coreQuestion || RUN.title));
    if (RUN.targetUser) qCard.appendChild(el("p", { class: "ov-purpose", style: "margin-top:10px" },
      [el("b", { style: "color:var(--text-mute);font-size:11px;text-transform:uppercase;letter-spacing:.06em" }, "Built for "), RUN.targetUser]));
    grid.appendChild(qCard);

    // scope
    const scopeCard = el("div", { class: "ov-card" }, [el("h3", {}, "Scope")]);
    if ((P.inScope || []).length) {
      scopeCard.appendChild(el("div", { style: "font-size:11px;color:var(--apex);font-weight:700;margin-bottom:6px" }, "IN SCOPE"));
      const ul = el("ul", { class: "ov-list" }); P.inScope.forEach((x) => ul.appendChild(el("li", {}, x))); scopeCard.appendChild(ul);
    }
    if ((P.outOfScope || []).length) {
      scopeCard.appendChild(el("div", { style: "font-size:11px;color:#7d8bab;font-weight:700;margin:12px 0 6px" }, "OUT OF SCOPE"));
      const ul = el("ul", { class: "ov-list out" }); P.outOfScope.forEach((x) => ul.appendChild(el("li", {}, x))); scopeCard.appendChild(ul);
    }
    if (!(P.inScope || []).length && !(P.outOfScope || []).length) scopeCard.appendChild(el("p", { class: "ov-empty" }, "No scope recorded for this run."));
    grid.appendChild(scopeCard);
    ov.appendChild(grid);

    // obvious baseline
    if ((RUN.obviousBaseline || []).length) {
      const bCard = el("div", { class: "ov-card full", style: "margin-bottom:20px" }, [
        el("h3", {}, "The obvious baseline (what a shallow pass would conclude — every SPOV must beat this)")]);
      const ul = el("ul", { class: "ov-list" }); RUN.obviousBaseline.forEach((x) => ul.appendChild(el("li", {}, x))); bCard.appendChild(ul);
      ov.appendChild(bCard);
    }

    // first-principles map
    const mapWrap = el("div");
    mapWrap.appendChild(el("div", { class: "map-title" }, [
      el("h2", {}, "How the AI broke the problem down"),
      el("span", {}, "the first-principles map — every component and the disciplines it rests on, seeding all research"),
    ]));
    if ((RUN.map || []).length) {
      const mg = el("div", { class: "map-grid" });
      RUN.map.forEach((m, i) => {
        mg.appendChild(el("div", { class: "map-card" }, [
          el("div", { class: "mc-num" }, "0" + (i + 1)),
          el("div", { class: "mc-name" }, m.component),
          m.detail ? el("div", { class: "mc-detail" }, m.detail) : null,
        ]));
      });
      mapWrap.appendChild(mg);
    } else {
      mapWrap.appendChild(el("p", { class: "ov-empty" }, "No explicit first-principles map was recorded for this run (older runs pre-date it)."));
    }
    ov.appendChild(mapWrap);
  }

  function childStatusPill(c) {
    const s = c.status || (c.exists ? "complete" : "planned");
    const label = s === "running" ? "LIVE" : s === "complete" ? "DONE"
      : s === "partial" ? "IN PROGRESS" : "PLANNED";
    return el("span", { class: "cc-pill st-" + s }, label);
  }
  function childCard(c) {
    const clickable = !!c.exists;
    const attrs = { class: "child-card" + (clickable ? " clickable" : "") };
    if (clickable) attrs.onclick = () => loadRun(c.slug);
    const card = el(clickable ? "button" : "div", attrs, [
      el("div", { class: "cc-head" }, [el("span", { class: "cc-title" }, c.title || c.slug), childStatusPill(c)]),
    ]);
    if (c.question) card.appendChild(el("div", { class: "cc-q" }, c.question));
    if (c.gate && !c.exists) card.appendChild(el("div", { class: "cc-gate" }, c.gate));
    card.appendChild(el("div", { class: "cc-open" }, clickable ? "Open \u2192" : "not yet spawned"));
    return card;
  }

  // =========================================================================
  //  SPOV TAB
  // =========================================================================
  function renderSpovs() {
    const list = $("#spovList");
    list.innerHTML = "";
    if (!RUN.spovs.length) { list.appendChild(el("p", { class: "empty-note" }, "No Spiky POVs parsed for this run.")); return; }

    // group by featureGroup if present, else by tier
    const groups = new Map();
    const useFeatures = RUN.spovs.some((s) => s.featureGroup);
    for (const s of RUN.spovs) {
      const key = useFeatures ? (s.featureGroup || "Other stances") : (s.tier + " tier");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    for (const [key, arr] of groups) {
      list.appendChild(el("div", { class: "feature-head" }, key));
      arr.forEach((s) => list.appendChild(spovCard(s)));
    }
  }

  function spovCard(s) {
    const card = el("div", { class: "spov-card" });
    card.appendChild(el("div", { class: "spov-card-head" }, [
      el("span", { class: "spov-num" }, "SPOV " + s.num),
      el("span", { class: "tierbadge tier-" + s.tier }, s.tier),
    ]));
    card.appendChild(el("div", { class: "spov-assert" }, s.assertion));
    const field = (l, v) => v ? el("div", { class: "spov-field" }, [el("div", { class: "fl" }, l), el("div", { class: "fv" }, v)]) : null;
    [["Spiky relative to", s.spikyRelativeTo], ["The non-obvious angle", s.nonObviousAngle],
     ["Feature to build", s.feature], ["Why the change wins", s.whyItWins || s.elaboration],
     ["Prediction / Disconfirmer", s.prediction], ["How to resolve it", s.howToResolve]]
      .forEach(([l, v]) => { const f = field(l, v); if (f) card.appendChild(f); });

    const meta = el("div", { class: "spov-meta" });
    const T = s.testing || {};
    if (T.test1) meta.appendChild(el("span", { class: "mm" }, [el("b", {}, "Test 1 "), T.test1]));
    if (T.test2) meta.appendChild(el("span", { class: "mm" }, [el("b", {}, "Test 2 "), T.test2]));
    if (T.test3) meta.appendChild(el("span", { class: "mm" }, [el("b", {}, "Test 3 "), T.test3]));
    meta.appendChild(el("span", { class: "mm", style: "cursor:pointer;color:var(--accent)", onclick: () => { switchToTree(); selectNode(s.id); } }, "→ see in tree"));
    card.appendChild(meta);
    return card;
  }
  function switchToTree() {
    $$(".tab").forEach((x) => x.classList.toggle("is-active", x.dataset.tab === "tree"));
    $$(".tabpanel").forEach((p) => p.classList.toggle("is-active", p.dataset.panel === "tree"));
    requestAnimationFrame(fitView);
  }

  // =========================================================================
  //  EXPERTS TAB
  // =========================================================================
  function renderExperts() {
    const grid = $("#expertGrid");
    grid.innerHTML = "";
    if (!RUN.experts.length) { grid.appendChild(el("p", { class: "empty-note" }, "No experts parsed for this run.")); return; }
    for (const e of RUN.experts) {
      const card = el("div", { class: "expert-card" }, [el("div", { class: "expert-name" }, e.name)]);
      if (e.who) card.appendChild(el("div", { class: "expert-field" }, [el("b", {}, "Who"), e.who]));
      if (e.focus) card.appendChild(el("div", { class: "expert-field" }, [el("b", {}, "Focus"), e.focus]));
      if (e.whyFollow) card.appendChild(el("div", { class: "expert-field" }, [el("b", {}, "Why follow"), e.whyFollow]));
      if (e.where) card.appendChild(el("a", { href: e.where, target: "_blank", rel: "noopener" }, e.where));
      grid.appendChild(card);
    }
  }

  // =========================================================================
  //  DOWNLOAD AS PDF  (renders the BrainLift *document* — not the tree viz —
  //  into a hidden iframe and opens the browser's native print → Save as PDF)
  // =========================================================================
  function downloadPdf() {
    if (!RUN) { return; }
    const R = RUN, e = esc;
    const asArr = (v) => Array.isArray(v) ? v : (v ? [v] : []);
    const list = (arr) => asArr(arr).length ? `<ul>${asArr(arr).map((x) => `<li>${e(x)}</li>`).join("")}</ul>` : "";
    const field = (l, v) => v ? `<p class="f"><span class="fl">${e(l)}:</span> ${e(v)}</p>` : "";
    const links = (arr) => asArr(arr).length ? asArr(arr).map((u) => `<a href="${e(u)}">${e(u)}</a>`).join(" &middot; ") : "";

    const spovs = (R.spovs || []).map((s) => {
      const T = s.testing || {};
      const verdict = [T.test1 && `Test 1 — ${T.test1}`, T.test2 && `Test 2 — ${T.test2}`, T.test3 && `Test 3 — ${T.test3}`].filter(Boolean).join(" \u00b7 ");
      return `<div class="block">
        <h3><span class="tier">${e(s.tier || "Candidate")}</span> Spiky POV ${e(String(s.num))}: ${e(s.assertion)}</h3>
        ${field("Spiky relative to", s.spikyRelativeTo)}
        ${field("The non-obvious angle", s.nonObviousAngle)}
        ${field("Feature", s.feature)}
        ${field("Why the change wins", s.whyItWins || s.elaboration)}
        ${field("Status quo \u2192 proposed change", s.statusQuo)}
        ${field("Audience fit", s.audienceFit)}
        ${field("Prediction / Disconfirmer", s.prediction)}
        ${field("How to resolve it", s.howToResolve)}
        ${verdict ? `<p class="f muted"><span class="fl">Testing verdict:</span> ${e(verdict)}</p>` : ""}
      </div>`;
    }).join("");

    const experts = (R.experts || []).map((x) => `<div class="block">
        <h3>${e(x.name)}</h3>
        ${field("Who", x.who)}${field("Focus", x.focus)}${field("Why follow", x.whyFollow)}
        ${x.where ? `<p class="f"><span class="fl">Where:</span> <a href="${e(x.where)}">${e(x.where)}</a></p>` : ""}
      </div>`).join("");

    const insights = (R.insights || []).map((i) => `<div class="block">
        <h3>Insight ${e(String(i.num))}${i.title ? ": " + e(i.title) : ""}</h3>
        ${i.text ? `<p>${e(i.text)}</p>` : ""}
        ${i.restsOn ? `<p class="f muted"><span class="fl">Rests on:</span> ${e(i.restsOn)}</p>` : ""}
      </div>`).join("");

    const tree = (R.dok2 || []).map((cat) => `
        <h3 class="cat">${e(cat.name)}</h3>
        ${(cat.sources || []).map((src) => `<div class="block src">
            <p class="srcname">${e(src.name)}</p>
            ${list(src.facts)}
            ${src.summary ? `<p class="f"><span class="fl">Summary:</span> ${e(src.summary)}</p>` : ""}
            ${asArr(src.links).length ? `<p class="f"><span class="fl">Link:</span> ${links(src.links)}</p>` : ""}
          </div>`).join("")}
      `).join("");

    const P = R.purpose || {};
    const css = `@page{margin:16mm;}
      *{box-sizing:border-box;}
      body{font:12px/1.55 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#111;margin:0;}
      h1{font-size:22px;margin:0 0 6px;line-height:1.25;}
      .headline{font-size:14px;font-style:italic;color:#333;margin:0 0 8px;}
      .owners{font-size:10px;color:#666;margin:0 0 6px;}
      h2{font-size:15px;margin:22px 0 8px;padding-bottom:4px;border-bottom:1.5px solid #222;}
      h3{font-size:12.5px;margin:12px 0 4px;line-height:1.35;}
      h3.cat{font-size:13px;margin:16px 0 4px;color:#333;border-bottom:1px dotted #bbb;padding-bottom:2px;}
      p{margin:3px 0;} .f{margin:2px 0;} .fl{font-weight:700;} .muted{color:#555;}
      ul{margin:4px 0 6px 20px;padding:0;} li{margin:1px 0;}
      a{color:#0b57d0;word-break:break-word;}
      .tier{display:inline-block;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;border:1px solid #888;border-radius:3px;padding:0 5px;margin-right:6px;vertical-align:middle;}
      .block{break-inside:avoid;page-break-inside:avoid;margin:0 0 10px;}
      .src{margin-left:4px;padding-left:8px;border-left:2px solid #e2e2e2;}
      .srcname{font-weight:700;margin:2px 0;}
      .foot{margin-top:24px;padding-top:8px;border-top:1px solid #ccc;font-size:9px;color:#888;}`;
    const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${e(R.title || "BrainLift")}</title><style>${css}</style></head><body>
      <h1>${e(R.title || "BrainLift")}</h1>
      ${R.headline ? `<p class="headline">${e(R.headline)}</p>` : ""}
      ${R.owners ? `<p class="owners">${e(R.owners)}</p>` : ""}
      <h2>Purpose</h2>
      ${P.northStar ? `<p>${e(P.northStar)}</p>` : ""}
      ${R.coreQuestion ? `<p class="f"><span class="fl">Core question:</span> ${e(R.coreQuestion)}</p>` : ""}
      ${R.targetUser ? `<p class="f"><span class="fl">Built for:</span> ${e(R.targetUser)}</p>` : ""}
      ${asArr(P.inScope).length ? `<p class="fl">In scope</p>${list(P.inScope)}` : ""}
      ${asArr(P.outOfScope).length ? `<p class="fl">Out of scope</p>${list(P.outOfScope)}` : ""}
      ${spovs ? `<h2>DOK 4 &mdash; Spiky Points of View</h2>${spovs}` : ""}
      ${experts ? `<h2>Experts</h2>${experts}` : ""}
      ${insights ? `<h2>DOK 3 &mdash; Insights</h2>${insights}` : ""}
      ${tree ? `<h2>DOK 2 &mdash; Knowledge Tree</h2>${tree}` : ""}
      <p class="foot">Generated from the BrainLift Explorer &middot; ${e(R.slug || "")} &middot; ${e(new Date().toLocaleString())}</p>
    </body></html>`;

    const old = document.getElementById("pdfFrame");
    if (old) old.remove();
    const frame = el("iframe", { id: "pdfFrame", "aria-hidden": "true", tabindex: "-1",
      style: "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;" });
    document.body.appendChild(frame);
    const d = frame.contentWindow.document;
    d.open(); d.write(doc); d.close();
    frame.contentWindow.onafterprint = () => setTimeout(() => frame.remove(), 400);
    setTimeout(() => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (err) { /* noop */ } }, 350);
  }

  // ---- shared document model + Markdown / DOCX exporters ------------------
  // One intermediate representation (a list of typed blocks) rendered to
  // Markdown and DOCX, so all export formats stay in sync with the doc.
  function blIR(R) {
    const P = R.purpose || {};
    const arr = (v) => Array.isArray(v) ? v : (v ? [v] : []);
    const S = [];
    S.push({ t: "title", text: R.title || "BrainLift" });
    if (R.headline) S.push({ t: "headline", text: R.headline });
    if (R.owners) S.push({ t: "small", text: R.owners });
    S.push({ t: "h2", text: "Purpose" });
    if (P.northStar) S.push({ t: "p", text: P.northStar });
    if (R.coreQuestion) S.push({ t: "kv", label: "Core question", text: R.coreQuestion });
    if (R.targetUser) S.push({ t: "kv", label: "Built for", text: R.targetUser });
    if (arr(P.inScope).length) { S.push({ t: "label", text: "In scope" }); S.push({ t: "bullets", items: arr(P.inScope) }); }
    if (arr(P.outOfScope).length) { S.push({ t: "label", text: "Out of scope" }); S.push({ t: "bullets", items: arr(P.outOfScope) }); }

    const spv = R.spovs || [];
    if (spv.length) {
      S.push({ t: "h2", text: "DOK 4 \u2014 Spiky Points of View" });
      spv.forEach((s) => {
        S.push({ t: "h3", text: `Spiky POV ${s.num} (${s.tier || "Candidate"}): ${s.assertion || ""}` });
        const kv = (l, v, small) => { if (v) S.push({ t: "kv", label: l, text: v, small: !!small }); };
        kv("Spiky relative to", s.spikyRelativeTo);
        kv("The non-obvious angle", s.nonObviousAngle);
        kv("Feature", s.feature);
        kv("Why the change wins", s.whyItWins || s.elaboration);
        kv("Status quo \u2192 proposed change", s.statusQuo);
        kv("Audience fit", s.audienceFit);
        kv("Prediction / Disconfirmer", s.prediction);
        kv("How to resolve it", s.howToResolve);
        const T = s.testing || {};
        const verdict = [T.test1 && `Test 1 \u2014 ${T.test1}`, T.test2 && `Test 2 \u2014 ${T.test2}`, T.test3 && `Test 3 \u2014 ${T.test3}`].filter(Boolean).join(" \u00b7 ");
        kv("Testing verdict", verdict, true);
      });
    }
    const ex = R.experts || [];
    if (ex.length) {
      S.push({ t: "h2", text: "Experts" });
      ex.forEach((x) => {
        S.push({ t: "h3", text: x.name || "" });
        if (x.who) S.push({ t: "kv", label: "Who", text: x.who });
        if (x.focus) S.push({ t: "kv", label: "Focus", text: x.focus });
        if (x.whyFollow) S.push({ t: "kv", label: "Why follow", text: x.whyFollow });
        if (x.where) S.push({ t: "kvlinks", label: "Where", links: [x.where] });
      });
    }
    const ins = R.insights || [];
    if (ins.length) {
      S.push({ t: "h2", text: "DOK 3 \u2014 Insights" });
      ins.forEach((i) => {
        S.push({ t: "h3", text: `Insight ${i.num}${i.title ? ": " + i.title : ""}` });
        if (i.text) S.push({ t: "p", text: i.text });
        if (i.restsOn) S.push({ t: "kv", label: "Rests on", text: i.restsOn, small: true });
      });
    }
    const d2 = R.dok2 || [];
    if (d2.length) {
      S.push({ t: "h2", text: "DOK 2 \u2014 Knowledge Tree" });
      d2.forEach((cat) => {
        S.push({ t: "h3", text: cat.name || "Category" });
        (cat.sources || []).forEach((src) => {
          S.push({ t: "label", text: src.name || "Source" });
          if (arr(src.facts).length) S.push({ t: "bullets", items: arr(src.facts) });
          if (src.summary) S.push({ t: "kv", label: "Summary", text: src.summary });
          if (arr(src.links).length) S.push({ t: "kvlinks", label: "Link", links: arr(src.links) });
        });
      });
    }
    S.push({ t: "foot", text: `Generated from the BrainLift Explorer \u00b7 ${R.slug || ""} \u00b7 ${new Date().toLocaleString()}` });
    return S;
  }

  function irToMarkdown(S) {
    const out = [];
    for (const b of S) {
      if (b.t === "title") out.push(`# ${b.text}`, "");
      else if (b.t === "headline") out.push(`> ${b.text}`, "");
      else if (b.t === "small") out.push(`_${b.text}_`, "");
      else if (b.t === "h2") out.push("", `## ${b.text}`, "");
      else if (b.t === "h3") out.push(`### ${b.text}`, "");
      else if (b.t === "p") out.push(b.text, "");
      else if (b.t === "kv") out.push(`**${b.label}:** ${b.text}`, "");
      else if (b.t === "label") out.push(`**${b.text}**`, "");
      else if (b.t === "bullets") { (b.items || []).forEach((it) => out.push(`- ${it}`)); out.push(""); }
      else if (b.t === "kvlinks") out.push(`**${b.label}:** ${(b.links || []).join(" \u00b7 ")}`, "");
      else if (b.t === "foot") out.push("", "---", `_${b.text}_`, "");
    }
    return out.join("\n");
  }

  // minimal ZIP (store, no compression) + CRC32 -> a real .docx (OOXML), no deps
  function blCrc32(bytes) {
    let t = blCrc32._t;
    if (!t) { t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; } blCrc32._t = t; }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function blZipStore(files) {
    const u16 = (n) => [n & 0xFF, (n >>> 8) & 0xFF];
    const u32 = (n) => [n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF];
    const chunks = [], central = []; let offset = 0;
    for (const f of files) {
      const crc = blCrc32(f.data), size = f.data.length, nb = f.name;
      const local = [].concat(u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(size), u32(size), u16(nb.length), u16(0));
      chunks.push(new Uint8Array(local), nb, f.data);
      const cen = [].concat(u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(size), u32(size), u16(nb.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset));
      central.push(new Uint8Array(cen), nb);
      offset += local.length + nb.length + size;
    }
    let cenLen = 0; central.forEach((c) => cenLen += c.length);
    const eocd = [].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(cenLen), u32(offset), u16(0));
    const all = chunks.concat(central, [new Uint8Array(eocd)]);
    let total = 0; all.forEach((a) => total += a.length);
    const out = new Uint8Array(total); let p = 0; all.forEach((a) => { out.set(a, p); p += a.length; });
    return out;
  }
  function buildDocxBlob(S) {
    const xe = (s) => (s == null ? "" : String(s)).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    const run = (text, o) => {
      o = o || {}; const sz = o.sz || 22; const rpr = [];
      if (o.b) rpr.push("<w:b/>"); if (o.i) rpr.push("<w:i/>");
      rpr.push(`<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`);
      if (o.color) rpr.push(`<w:color w:val="${o.color}"/>`);
      return `<w:r><w:rPr>${rpr.join("")}</w:rPr><w:t xml:space="preserve">${xe(text)}</w:t></w:r>`;
    };
    const para = (runs, o) => { o = o || {}; const before = o.before || 0, after = (o.after == null ? 80 : o.after); return `<w:p><w:pPr><w:spacing w:before="${before}" w:after="${after}"/></w:pPr>${runs}</w:p>`; };
    const paras = [];
    for (const b of S) {
      if (b.t === "title") paras.push(para(run(b.text, { b: true, sz: 44 }), { after: 120 }));
      else if (b.t === "headline") paras.push(para(run(b.text, { i: true, sz: 26, color: "444444" }), { after: 120 }));
      else if (b.t === "small") paras.push(para(run(b.text, { sz: 16, color: "888888" }), { after: 120 }));
      else if (b.t === "foot") paras.push(para(run(b.text, { sz: 16, color: "888888" }), { before: 240 }));
      else if (b.t === "h2") paras.push(para(run(b.text, { b: true, sz: 30 }), { before: 240, after: 100 }));
      else if (b.t === "h3") paras.push(para(run(b.text, { b: true, sz: 24 }), { before: 160, after: 60 }));
      else if (b.t === "p") paras.push(para(run(b.text)));
      else if (b.t === "kv") paras.push(para(run(b.label + ": ", { b: true }) + run(b.text, b.small ? { color: "555555" } : {})));
      else if (b.t === "label") paras.push(para(run(b.text, { b: true }), { before: 80 }));
      else if (b.t === "bullets") (b.items || []).forEach((it) => paras.push(para(run("\u2022  " + it), { after: 20 })));
      else if (b.t === "kvlinks") paras.push(para(run(b.label + ": ", { b: true }) + run((b.links || []).join("   "), { color: "0B57D0" })));
    }
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body></w:document>`;
    const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
    const enc = new TextEncoder();
    const files = [
      { name: enc.encode("[Content_Types].xml"), data: enc.encode(ct) },
      { name: enc.encode("_rels/.rels"), data: enc.encode(rels) },
      { name: enc.encode("word/document.xml"), data: enc.encode(documentXml) },
    ];
    return new Blob([blZipStore(files)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  }

  function blSave(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = el("a", { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
  }

  function downloadRun(fmt) {
    if (!RUN) return;
    if (fmt === "pdf") { downloadPdf(); return; }
    const base = ((RUN.slug || RUN.title || "brainlift") + "").replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "brainlift";
    const S = blIR(RUN);
    if (fmt === "md") blSave(new Blob([irToMarkdown(S)], { type: "text/markdown;charset=utf-8" }), base + ".md");
    else if (fmt === "docx") blSave(buildDocxBlob(S), base + ".docx");
  }

  // ---- go -----------------------------------------------------------------
  document.addEventListener("DOMContentLoaded", boot);
})();
