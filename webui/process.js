/* =========================================================================
   process.js - the "How a BrainLift is generated" page.
   Renders an interactive diagram of the multi-agent pipeline + the roster,
   models, and the SPOV Testing Protocol. Data mirrors AGENTS.md and
   .cursor/agents/*.md (names, models, roles).
   ========================================================================= */
(() => {
  "use strict";
  const SVGNS = "http://www.w3.org/2000/svg";
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => (s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function el(tag, attrs = {}, kids = []) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k === "html") n.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
      else if (v != null) n.setAttribute(k, v);
    }
    for (const c of [].concat(kids)) if (c != null) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    return n;
  }
  function svg(tag, attrs = {}) {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
    return n;
  }

  // ---- model families -----------------------------------------------------
  const FAMILIES = {
    terra: { label: "GPT-5.6 Terra", org: "OpenAI", color: "#34d399", bg: "#0f2e24",
      why: "Owns the bedrock research (foundations, evidence-for, bleeding edge), the synthesizer, and the Test-2 red-team adversary." },
    opus: { label: "Claude Opus 4.8", org: "Anthropic", color: "#f6b73c", bg: "#33270c",
      why: "The frontier/industry scout and the SPOV generator - the creative leap that overlaps insights into spiky stances." },
    grok: { label: "Grok 4.5", org: "xAI", color: "#6ea8fe", bg: "#13233f",
      why: "Neutral cartography, the market teardown, the skeptic-validator, and the default cold spikiness tester." },
    composer: { label: "Composer 2.5", org: "Cursor", color: "#c084fc", bg: "#251838",
      why: "Fast referee roles: adversary research, the citation gate, the two domain-expert personas, and the editor." },
  };
  const famChip = (fam) => `<span class="fam-chip" style="--fc:${FAMILIES[fam].color}">${FAMILIES[fam].label}</span>`;

  // ---- agents (mirror of .cursor/agents/*.md) -----------------------------
  const AGENTS = {
    "researcher-foundations": { fam: "terra", role: "Foundations / first-principles researcher",
      produces: "Canonical DOK 1 facts from the BASE disciplines the question rests on",
      detail: "Builds from the ground up. It gathers the bedrock facts from the base and adjacent disciplines the question depends on, so the rest of the panel has something solid to build upward from. Runs multi-pass Sonar searches, favoring breadth, with a current-year pass." },
    "researcher-advocate": { fam: "terra", role: "Advocate researcher (evidence FOR)",
      produces: "The strongest academic evidence supporting the claim, as DOK 1 facts",
      detail: "Hunts the best case FOR the topic's premise - strong studies, meta-analyses, and positive results - and extracts them as cited DOK 1 facts." },
    "researcher-adversary": { fam: "composer", role: "Adversary researcher (evidence AGAINST)",
      produces: "The strongest evidence against: failure modes, null and negative results",
      detail: "Deliberately hunts what would break the premise - failure modes, negative results, replications that failed - so the synthesis is not one-sided." },
    "researcher-cartographer": { fam: "grok", role: "Cartographer (neutral landscape)",
      produces: "Definitions, taxonomies, base rates, and history - the neutral terrain",
      detail: "Maps the neutral ground: what terms mean, how the field is organized, base rates, and history, so claims are calibrated against reality." },
    "researcher-frontier": { fam: "opus", role: "Frontier scout (industry / practitioner) + expert-scan",
      produces: "Current-year deployments, practitioner reports, and experts' public posts",
      detail: "Looks outside academia - real deployments, practitioner write-ups, current-year news - and, in expert-scan mode, harvests named experts' recent public positions as opinion-tagged facts." },
    "researcher-edge": { fam: "terra", role: "Bleeding-edge / emerging-signal scout",
      produces: "The newest, least-settled signal (preprints, releases, very recent posts)",
      detail: "Trades source credibility for recency: preprints, brand-new releases, and very recent expert threads - each attributed, date-stamped, and quality-tagged so the gate can weigh it." },
    "researcher-market": { fam: "grok", role: "Market / competitive-teardown researcher (conditional)",
      produces: "How each competing product works, why it works, and where it falls short",
      detail: "Spawned ONLY in product-doc mode. Tears down the named and adjacent products so the panel can aim spiky POVs at the market's improvement-vulnerable gaps." },
    "citation-checker": { fam: "composer", role: "Verification gate",
      produces: "A verified fact set; drops unsupported / miscited / hallucinated claims",
      detail: "The cheap external referee. Resolves every DOK 1 fact to a retrievable primary source and, in crux mode (Test 3), verifies a SPOV's load-bearing claim against primary sources." },
    "synthesizer": { fam: "terra", role: "Synthesizer (DOK 2 + DOK 3)",
      produces: "The DOK 2 Knowledge Tree and 4-8 cross-domain DOK 3 insights",
      detail: "Organizes verified facts into the Knowledge Tree, then forges insights that each bridge at least two distinct areas of the map. Also records the 'obvious baseline' every SPOV must beat." },
    "spov-generator": { fam: "opus", role: "SPOV generator",
      produces: "8-12 candidate DOK 4 Spiky POVs, each with a feature and disconfirmer",
      detail: "Overlaps validated insights (at least two, from different areas) into distinct, defensible candidate stances - each naming its concrete buildable feature, its cross-domain leverage, the obvious take it beats, and a non-retreatable disconfirmer." },
    "skeptic-validator": { fam: "grok", role: "Skeptic",
      produces: "Spikiness test + fact-check verdicts on insights and SPOVs",
      detail: "Runs the spikiness test and fact-checks DOK 3 and DOK 4, driving a revise-or-reject verdict, and adds the originality screen that cuts obvious or single-source claims." },
    "red-teamer": { fam: "terra", role: "Red-teamer / Test-2 adversary",
      produces: "The single falsifiable crux + retreat-resistance and reach checks",
      detail: "Tries to break the strongest insight and SPOV: steelman the opposite, find the killer counterexample. In Test 2 it extracts the one falsifiable claim the SPOV stands or falls on, then checks it cannot wriggle out of its disconfirmer (retreat-resistance) and constrains an out-of-distribution case (reach). Runs on a different family than the generator." },
    "domain-expert-cogsci": { fam: "composer", role: "Domain expert - cognitive scientist",
      produces: "Philosophy-of-knowledge tension on insights and SPOVs",
      detail: "A machine-cognition-skeptic / philosopher-of-knowledge lens that pressure-tests whether an insight is genuine explanatory creativity or just statistical surprise." },
    "domain-expert-mas": { fam: "composer", role: "Domain expert - multi-agent-systems practitioner",
      produces: "Production-practitioner tension on insights and SPOVs",
      detail: "A hands-on LLM-orchestration engineer lens that checks claims against what actually ships in production multi-agent systems." },
    "spov-spikiness-tester": { fam: "grok", role: "Test-1 cold spikiness tester (run 2-3, across families)",
      produces: "A cold agree / mainstream / disputed verdict on a bare SPOV",
      detail: "Given ONLY the SPOV and the run's frame (no brainlift, no evidence), reports whether the claim is disputed vs mainstream - or, for the market frame, whether there is a supported-but-unadopted gap. Two to three run on different families to screen out truisms wearing spiky clothing." },
    "editor": { fam: "composer", role: "Editor / arbiter + writer",
      produces: "The final depth-gated, feature-organized brainlift.md (Nessie format)",
      detail: "Separate from the debaters. Curates every candidate-valid SPOV into a tiered menu (not a single winner), writes the Purpose and Headline, and normalizes the value-rubric scores that order the menu." },
  };
  const agentTitle = (id) => id;

  // ---- pipeline stages ----------------------------------------------------
  const STAGES = [
    { key: "setup", n: "0", title: "Setup", dok: "Frame", agents: ["orchestrator"],
      desc: "State the core question in one sentence, name the target user the features must serve, and decompose the question into a first-principles map: every component plus the base and adjacent disciplines it rests on. Pick the spikiness frame (market by default) and intensity.",
      io: "In: the topic (and an optional product doc). Out: core question, target user, first-principles map, spikiness config.",
      artifact: "01-experts-and-facts.md (header)" },
    { key: "research", n: "1", title: "Research", dok: "DOK 1", parallel: true,
      agents: ["researcher-foundations", "researcher-advocate", "researcher-adversary", "researcher-cartographer", "researcher-frontier", "researcher-edge", "researcher-market"],
      desc: "Six researchers (a seventh, market, only in product-doc mode) run in parallel on different model families. Each runs multi-pass Perplexity Sonar Pro searches from its own lens - foundations, evidence-for, evidence-against, neutral landscape, industry, bleeding edge - covering foundations then adjacent then problem-specific sources. They stop on knowledge-base saturation, not a fixed count (a ~12-source floor is a minimum, never a target).",
      io: "In: the map + frame + target user. Out: pooled, attributed DOK 1 facts + candidate experts.",
      artifact: "01-experts-and-facts.md" },
    { key: "citation", n: "1b", title: "Citation gate", dok: "DOK 1", gate: true, agents: ["citation-checker"],
      desc: "Every DOK 1 fact must resolve to a real, retrievable primary source. Unsupported, miscited, or hallucinated facts are dropped to the reject log. Bleeding-edge facts are kept if the source exists and says what is claimed, carrying their quality tag.",
      io: "In: pooled facts. Out: a verified fact set. Drops: to rejected.md.",
      artifact: "01b-citations.md" },
    { key: "expert", n: "1c", title: "Expert-signal scan", dok: "DOK 1", agents: ["researcher-frontier", "researcher-edge"],
      desc: "The frontier scout (and optionally the edge scout) re-runs in expert-scan mode to harvest the most load-bearing experts' recent public posts as attributed, opinion-tagged DOK 1 facts. An expert's current public stance - especially where it conflicts with the evidence - is prime raw material for spiky POVs.",
      io: "In: the candidate experts. Out: opinion-tagged expert-signal facts (gated like any other).",
      artifact: "01c-expert-signals.md" },
    { key: "child", n: "1d", title: "Child-brainlift gate", dok: "Recursion", gate: true, agents: ["orchestrator"],
      desc: "Pool any sub-topics flagged as big (a whole sub-domain), genuinely contested, AND load-bearing (the parent's SPOVs change with its resolution). Each qualifying child runs this same pipeline to completion FIRST; its conclusions become high-authority, pre-gated inputs to the parent. Soft caps: depth 4, breadth 4, with a cycle guard.",
      io: "In: child-candidate flags from every agent. Out: completed child BrainLifts fed upward.",
      artifact: "child-brainlifts.md" },
    { key: "synth", n: "2", title: "Synthesize", dok: "DOK 2 + 3", agents: ["synthesizer"],
      desc: "Organize the verified facts into the DOK 2 Knowledge Tree, then forge 4-8 DOK 3 insights. Every insight must be a cross-domain bridge - it connects facts from at least two distinct areas of the map and names them. A single-source restatement is not an insight. Also records the 'obvious baseline' (what a shallow pass would conclude) that every SPOV must later beat.",
      io: "In: verified facts + expert signals + any child conclusions. Out: DOK 2 tree, DOK 3 insights, obvious baseline.",
      artifact: "02-summary-insights.md" },
    { key: "critique", n: "3", title: "Critique rounds", dok: "DOK 3", parallel: true,
      agents: ["skeptic-validator", "red-teamer", "domain-expert-cogsci", "domain-expert-mas"],
      desc: "Four critics on different families attack each insight in ISOLATION - none sees another's draft in the same round, so agreement among them means something. The skeptic adds an originality screen that cuts anything obvious, single-source, or indistinguishable from the baseline. Critiques are pooled back to the synthesizer to revise. Up to 2 rounds.",
      io: "In: the DOK 3 insights. Out: validated (hardened) insights. Drops: to rejected.md.",
      artifact: "02b-insights-validated.md" },
    { key: "generate", n: "4", title: "Generate SPOV candidates", dok: "DOK 4", agents: ["spov-generator"],
      desc: "Overlap the validated insights (at least two, from different areas of the map) into 8-12 distinct, defensible candidate SPOVs. Each carries: the assertion; the concrete buildable feature it implies; the cross-domain leverage (the mechanism/frame transported from another field); the obvious take it beats; the status-quo-vs-change gap; an audience-fit read; a non-retreatable disconfirmer; and a reach case.",
      io: "In: validated insights + baseline + expert signals + frame. Out: 8-12 candidate SPOVs.",
      artifact: "03-spov-candidates.md" },
    { key: "test", n: "6", title: "SPOV Testing Protocol", dok: "DOK 4 gate", gate: true,
      agents: ["spov-spikiness-tester", "red-teamer", "citation-checker"],
      desc: "The three-test gate that decides candidate-validity (worth a human's scarce test), run cheapest-first and stopping on the first fail. Test 1: cold spikiness on 2-3 different families. Test 2: an adversarial crux hunt + depth gate on a different family than the generator. Test 3: verify the crux against primary sources. Two decoys per run (one wrong, one true-but-obvious) keep the gate honest.",
      io: "In: candidate SPOVs. Out: tiered survivors (Validated / Strong / Weak / Promising). Drops: to rejected.md.",
      artifact: "04-spov-validation.md" },
    { key: "validated", n: "6b", title: "Pursue a Validated path", dok: "DOK 4", agents: ["researcher-foundations", "researcher-advocate"],
      desc: "If any SPOV is Validated - its crux HOLDS-ESTABLISHED against primary sources while Test 1 still finds it off-frame (true-but-not-yet-adopted) - re-spawn researchers for one deepening pass to substantiate it, re-gate the new facts, and lead the final menu with it. This is the jackpot.",
      io: "In: a Validated SPOV. Out: deepened, re-confirmed evidence for its crux.",
      artifact: "04-spov-validation.md (append)" },
    { key: "assemble", n: "7", title: "Assemble", dok: "DOK 1-4", agents: ["editor"],
      desc: "A separate arbiter (never a debater) groups the survivors into a small set of concrete features, leads with the strongest (and any Validated one first), writes the Purpose and a crisp Headline, and normalizes the value-rubric scores that order the menu. It assembles everything in the Nessie template.",
      io: "In: all survivors + validation records + insights + experts + the Knowledge Tree. Out: the final document.",
      artifact: "brainlift.md (+ brainlift-additional-spovs.md)" },
    { key: "output", n: "★", title: "Depth-gated menu of candidate-valid SPOVs", dok: "Output", output: true, agents: [],
      desc: "The finished BrainLift: a tiered menu of stances - Validated (crux established, still off-frame), Strong, Weak, Promising - each with the concrete feature it implies and the experiment that would settle it. Reusable context you can hand to any model, and the input to the create-actions sibling that turns it into an execution plan.",
      io: "", artifact: "brainlift.md" },
  ];

  // =========================================================================
  //  DOK LADDER + MODEL LEGEND
  // =========================================================================
  function renderDokLadder() {
    const wrap = $("#dokLadder");
    const rungs = [
      { d: "DOK 4", t: "Spiky POVs", s: "prescriptive, defensible, contrarian stances", c: "var(--dok4)" },
      { d: "DOK 3", t: "Insights", s: "novel cross-domain connections (the aha)", c: "var(--dok3)" },
      { d: "DOK 2", t: "Knowledge Tree", s: "facts organized + summarized in our words", c: "#7fb0e8" },
      { d: "DOK 1", t: "Facts", s: "raw, verifiable claims, each cited", c: "var(--dok1)" },
    ];
    rungs.forEach((r) => wrap.appendChild(el("div", { class: "rung", style: `--rc:${r.c}` }, [
      el("span", { class: "rung-dok" }, r.d),
      el("span", { class: "rung-title" }, r.t),
      el("span", { class: "rung-sub" }, r.s),
    ])));
  }
  function renderModelLegend() {
    const wrap = $("#modelLegend");
    for (const [key, f] of Object.entries(FAMILIES)) {
      const agents = Object.entries(AGENTS).filter(([, a]) => a.fam === key).map(([id]) => id);
      wrap.appendChild(el("div", { class: "model-card", style: `--fc:${f.color}` }, [
        el("div", { class: "mc-top" }, [el("span", { class: "mc-name" }, f.label), el("span", { class: "mc-org" }, f.org)]),
        el("div", { class: "mc-why" }, f.why),
        el("div", { class: "mc-agents" }, `${agents.length} roles`),
      ]));
    }
  }

  // =========================================================================
  //  INTERACTIVE PIPELINE DIAGRAM (SVG)
  // =========================================================================
  const SPINE_X = 150, SPINE_W = 210, AG_X = 470, AG_W = 300, AG_H = 40, AG_GAP = 8;
  let NODES = {};   // id -> {x,y,w,h}
  function renderFlow() {
    const svgEl = $("#flow");
    svgEl.innerHTML = "";
    NODES = {};
    const gEdges = svg("g", {}), gNodes = svg("g", {});
    let y = 30;
    const spinePts = [];

    STAGES.forEach((st) => {
      const agents = st.agents.filter((a) => a !== "orchestrator" && AGENTS[a]);
      const bandH = Math.max(64, agents.length * (AG_H + AG_GAP) + 16);
      const sy = y + bandH / 2;
      const sh = 58;
      // spine node
      NODES["stage:" + st.key] = { x: SPINE_X, y: sy - sh / 2, w: SPINE_W, h: sh };
      spinePts.push({ x: SPINE_X + SPINE_W / 2, top: sy - sh / 2, bot: sy + sh / 2, key: st.key });
      // agent chips
      agents.forEach((aid, i) => {
        const ay = y + 8 + i * (AG_H + AG_GAP);
        NODES["agent:" + st.key + ":" + aid] = { x: AG_X, y: ay, w: AG_W, h: AG_H, agent: aid };
      });
      y += bandH + 26;
    });
    const totalH = y;
    const totalW = AG_X + AG_W + 40;
    svgEl.setAttribute("viewBox", `0 0 ${totalW} ${totalH}`);
    svgEl.setAttribute("width", totalW);
    svgEl.setAttribute("height", totalH);

    // spine connectors (animated downward flow)
    for (let i = 0; i < spinePts.length - 1; i++) {
      const a = spinePts[i], b = spinePts[i + 1];
      gEdges.appendChild(svg("path", { class: "flow-edge", d: `M ${a.x} ${a.bot} C ${a.x} ${a.bot + 20}, ${b.x} ${b.top - 20}, ${b.x} ${b.top}` }));
    }
    // spine -> agent connectors
    STAGES.forEach((st) => {
      const s = NODES["stage:" + st.key];
      st.agents.filter((a) => a !== "orchestrator" && AGENTS[a]).forEach((aid) => {
        const an = NODES["agent:" + st.key + ":" + aid];
        const x1 = s.x + s.w, y1 = s.y + s.h / 2, x2 = an.x, y2 = an.y + an.h / 2;
        gEdges.appendChild(svg("path", { class: "flow-branch", "data-fam": AGENTS[aid].fam, d: `M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}` }));
      });
    });

    // stage nodes
    STAGES.forEach((st) => {
      const s = NODES["stage:" + st.key];
      const cls = "flow-stage" + (st.gate ? " gate" : "") + (st.output ? " output" : "");
      const g = svg("g", { class: cls });
      g.dataset.node = "stage:" + st.key;
      g.appendChild(svg("rect", { class: "fs-rect", x: s.x, y: s.y, width: s.w, height: s.h, rx: st.gate ? 6 : 12 }));
      const num = svg("text", { class: "fs-num", x: s.x + 16, y: s.y + s.h / 2 + 5, "text-anchor": "middle" }); num.textContent = st.n;
      g.appendChild(svg("circle", { class: "fs-numbg", cx: s.x + 16, cy: s.y + s.h / 2, r: 12 }));
      g.appendChild(num);
      const t = svg("text", { class: "fs-title", x: s.x + 36, y: s.y + 23 }); t.textContent = st.title;
      const d = svg("text", { class: "fs-dok", x: s.x + 36, y: s.y + 41 }); d.textContent = st.gate ? "GATE · " + st.dok : st.dok;
      g.appendChild(t); g.appendChild(d);
      gNodes.appendChild(g);
    });
    // agent nodes
    STAGES.forEach((st) => {
      st.agents.filter((a) => a !== "orchestrator" && AGENTS[a]).forEach((aid) => {
        const an = NODES["agent:" + st.key + ":" + aid];
        const a = AGENTS[aid];
        const g = svg("g", { class: "flow-agent", "data-fam": a.fam });
        g.dataset.node = "agent:" + st.key + ":" + aid;
        g.appendChild(svg("rect", { class: "fa-rect", x: an.x, y: an.y, width: an.w, height: an.h, rx: 9, style: `--fc:${FAMILIES[a.fam].color}` }));
        g.appendChild(svg("rect", { class: "fa-bar", x: an.x, y: an.y, width: 4, height: an.h, style: `--fc:${FAMILIES[a.fam].color}` }));
        const t = svg("text", { class: "fa-name", x: an.x + 14, y: an.y + 17 }); t.textContent = aid + (aid === "spov-spikiness-tester" ? " ×2-3" : "");
        const m = svg("text", { class: "fa-model", x: an.x + 14, y: an.y + 31, style: `fill:${FAMILIES[a.fam].color}` }); m.textContent = FAMILIES[a.fam].label + (st.key === "expert" && aid === "researcher-edge" ? " (optional)" : "") + (aid === "researcher-market" ? " · product-doc only" : "");
        g.appendChild(t); g.appendChild(m);
        gNodes.appendChild(g);
      });
    });

    svgEl.appendChild(gEdges);
    svgEl.appendChild(gNodes);

    svgEl.querySelectorAll("[data-node]").forEach((n) => {
      n.addEventListener("click", () => selectNode(n.dataset.node));
      n.addEventListener("mouseenter", () => hoverNode(n.dataset.node, true));
      n.addEventListener("mouseleave", () => hoverNode(n.dataset.node, false));
    });
  }

  function hoverNode(id, on) {
    const [kind, key] = id.split(":");
    if (kind === "stage") {
      document.querySelectorAll(`.flow-branch`).forEach((b) => b.classList.remove("lit"));
      if (on) $("#flow").querySelectorAll(`[data-node^="agent:${key}:"]`).forEach(() => {});
    }
  }

  function selectNode(id) {
    $("#flow").querySelectorAll("[data-node]").forEach((n) => n.classList.toggle("sel", n.dataset.node === id));
    const [kind, key, aid] = id.split(":");
    if (kind === "stage") showStageDetail(STAGES.find((s) => s.key === key));
    else showAgentDetail(aid, key);
  }

  function showStageDetail(st) {
    if (!st) return;
    const p = $("#procDetail");
    const agents = st.agents.map((a) => a === "orchestrator"
      ? el("span", { class: "pd-agent orch" }, [el("span", { class: "pda-name" }, "orchestrator"), el("span", { class: "pda-model" }, "you / the run driver")])
      : el("button", { class: "pd-agent", style: `--fc:${FAMILIES[AGENTS[a].fam].color}`, onclick: () => selectNode("agent:" + st.key + ":" + a) }, [
          el("span", { class: "pda-name" }, a), el("span", { class: "pda-model", style: `color:${FAMILIES[AGENTS[a].fam].color}` }, FAMILIES[AGENTS[a].fam].label)]));
    p.innerHTML = "";
    p.appendChild(el("div", {}, [
      el("div", { class: "pd-kicker" }, [
        el("span", { class: "pd-step" }, "Step " + st.n),
        el("span", { class: "pd-dok" + (st.gate ? " gate" : "") }, st.gate ? "GATE" : st.dok),
      ]),
      el("div", { class: "pd-title" }, st.title),
      el("div", { class: "pd-sec" }, [el("h4", {}, "What happens"), el("p", {}, st.desc)]),
      st.io ? el("div", { class: "pd-sec" }, [el("h4", {}, "Inputs → outputs"), el("p", {}, st.io)]) : null,
      st.agents.length ? el("div", { class: "pd-sec" }, [el("h4", {}, "Agents" + (st.parallel ? " (run in parallel, cross-family)" : "")), el("div", { class: "pd-agents" }, agents)]) : null,
      el("div", { class: "pd-sec" }, [el("h4", {}, "Artifact written"), el("code", { class: "pd-artifact" }, st.artifact)]),
    ]));
    p.scrollTop = 0;
  }

  function showAgentDetail(aid, stageKey) {
    const a = AGENTS[aid];
    if (!a) return;
    const f = FAMILIES[a.fam];
    const p = $("#procDetail");
    const stages = STAGES.filter((s) => s.agents.includes(aid)).map((s) => s.title);
    p.innerHTML = "";
    p.appendChild(el("div", {}, [
      el("div", { class: "pd-kicker" }, [el("span", { class: "fam-chip", style: `--fc:${f.color}` }, f.label + " · " + f.org)]),
      el("div", { class: "pd-title mono" }, aid),
      el("div", { class: "pd-role" }, a.role),
      el("div", { class: "pd-sec" }, [el("h4", {}, "What it does"), el("p", {}, a.detail)]),
      el("div", { class: "pd-sec" }, [el("h4", {}, "What it produces"), el("p", {}, a.produces)]),
      el("div", { class: "pd-sec" }, [el("h4", {}, "Appears in"), el("p", {}, stages.join(" · "))]),
      el("div", { class: "pd-sec" }, [el("h4", {}, "Why this family"), el("p", {}, f.why)]),
    ]));
    p.scrollTop = 0;
  }

  // =========================================================================
  //  TEST FLOW + TIERS + GUARDRAILS
  // =========================================================================
  function renderTestFlow() {
    const wrap = $("#testFlow");
    const tests = [
      { n: "Test 1", t: "Spikiness (cold, frame-aware)", who: "2-3 spov-spikiness-testers · different families",
        pass: "Off-frame confirmed (disputed, or a supported-but-unadopted market gap)", fail: "They nod along — it's a truism → drop",
        body: "Given ONLY the SPOV and the run's frame — no brainlift, no evidence — fresh models on different families report agree / mainstream / disputed. A pass proves the claim is off-frame, not that it is correct. Removing the brainlift removes the persuadability that sycophancy exploits." },
      { n: "Test 2", t: "Defensibility + depth (crux hunt)", who: "red-teamer · different family than the generator",
        pass: "A single falsifiable crux exists, resists retreat, and has reach", fail: "No load-bearing claim, or it wriggles out of its disconfirmer → drop",
        body: "A hostile-but-honest adversary (agent-to-agent, never relayed back for a thumbs-up) extracts the ONE falsifiable claim the SPOV stands or falls on, then runs the depth gate: retreat-resistance (it cannot reinterpret its disconfirmer away) and reach (it constrains an out-of-distribution case it was not built from)." },
      { n: "Test 3", t: "Verification (externalize the crux)", who: "citation-checker · vs PRIMARY sources",
        pass: "Crux HOLDS against primary sources", fail: "REFUTED → drop or revise",
        body: "The crux is checked against primary sources, not a model's summary. HOLDS-ESTABLISHED while still off-frame ⇒ Validated (the jackpot). HOLDS-PENDING ⇒ Strong. PARTLY / CONTESTED ⇒ Weak. REFUTED ⇒ dropped." },
    ];
    tests.forEach((t, i) => {
      wrap.appendChild(el("div", { class: "test-card" }, [
        el("div", { class: "tc-head" }, [el("span", { class: "tc-n" }, t.n), el("span", { class: "tc-t" }, t.t)]),
        el("div", { class: "tc-who" }, t.who),
        el("p", { class: "tc-body" }, t.body),
        el("div", { class: "tc-verdicts" }, [
          el("div", { class: "tc-pass" }, [el("b", {}, "PASS "), t.pass]),
          el("div", { class: "tc-fail" }, [el("b", {}, "FAIL "), t.fail]),
        ]),
      ]));
      if (i < tests.length - 1) wrap.appendChild(el("div", { class: "test-arrow" }, "→"));
    });
  }
  function renderTierLegend() {
    const wrap = $("#tierLegend");
    const tiers = [
      { t: "Validated", c: "var(--t-validated)", d: "Crux established vs primary sources AND still off-frame — true-but-not-yet-adopted. Lead with it." },
      { t: "Strong", c: "var(--t-strong)", d: "All three tests pass with reach; decisive resolution may still pend a dated experiment." },
      { t: "Weak", c: "var(--t-weak)", d: "Kept but flagged: Test 3 partly-supported/contested, or reach is weak. Carries its contested point." },
      { t: "Promising", c: "var(--t-promising)", d: "Passes Tests 1-2; resolution pends a dated experiment the human would run." },
    ];
    wrap.appendChild(el("div", { class: "tl-title" }, "The tier comes ONLY from the gate — never from an agent (or a user) preferring an SPOV:"));
    const row = el("div", { class: "tl-row" });
    tiers.forEach((t) => row.appendChild(el("div", { class: "tl-chip", style: `--tc:${t.c}` }, [el("b", {}, t.t), el("span", {}, t.d)])));
    wrap.appendChild(row);
  }
  function renderGuardrails() {
    const wrap = $("#guardrails");
    const items = [
      ["Heterogeneity beats volume", "Different base models on different roles avoid 'monoculture collapse' — correlated blind spots that look like consensus."],
      ["Consensus is not corroboration", "Same-family agreement fails the independence condition (~60% error correlation), so it is discounted toward a floor. The positive signal is surviving DECORRELATED disagreement."],
      ["Separate judge", "The editor that curates the menu is never one of the debaters, so it cannot rubber-stamp its own argument."],
      ["Beware sycophancy", "Agents must not fold to a user's or a peer's stated belief without evidence; the real challenge happens in agent-to-agent rounds, never relayed back for approval."],
      ["The decoy self-check", "Two deliberately-wrong-but-persuasive SPOVs are run through the gate each round; if a decoy passes, the gate is tracking rhetoric, not validity, and is tightened before the results are trusted."],
      ["User steers scope, never the gate", "A person can set the topic, frame, and emphasis, but cannot lower the citation gate, the isolation, the decorrelation, or the tier — a user wanting an SPOV is not evidence."],
    ];
    items.forEach(([h, b]) => wrap.appendChild(el("div", { class: "guard-card" }, [el("h4", {}, h), el("p", {}, b)])));
  }

  // =========================================================================
  //  ROSTER
  // =========================================================================
  function renderRoster() {
    const grid = $("#rosterGrid");
    const order = ["researcher-foundations", "researcher-advocate", "researcher-adversary", "researcher-cartographer", "researcher-frontier", "researcher-edge", "researcher-market", "citation-checker", "synthesizer", "spov-generator", "skeptic-validator", "red-teamer", "domain-expert-cogsci", "domain-expert-mas", "spov-spikiness-tester", "editor"];
    order.forEach((id) => {
      const a = AGENTS[id]; const f = FAMILIES[a.fam];
      grid.appendChild(el("div", { class: "roster-card", style: `--fc:${f.color}`, onclick: () => { const st = STAGES.find((s) => s.agents.includes(id)); openDiagramTo(st, id); } }, [
        el("div", { class: "rc-name mono" }, id),
        el("div", { class: "rc-role" }, a.role),
        el("div", { class: "rc-fam" }, f.label),
      ]));
    });
  }
  function openDiagramTo(st, id) {
    if (!st) return;
    selectNode("agent:" + st.key + ":" + id);
    $(".proc-flow-wrap").scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // ---- go -----------------------------------------------------------------
  document.addEventListener("DOMContentLoaded", () => {
    renderDokLadder();
    renderModelLegend();
    renderFlow();
    renderTestFlow();
    renderTierLegend();
    renderGuardrails();
    renderRoster();
    selectNode("stage:research");  // open something interesting by default
  });
})();
