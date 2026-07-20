# BrainLift Explorer (web UI)

An interactive visualization of the `/brainlift` pipeline. It shows a BrainLift's
**DOK knowledge tree being built bottom-up** — raw facts (DOK 1) → summaries
(DOK 2) → cross-domain insights (DOK 3) → Spiky POVs (DOK 4) → the answer — and
lets you click any node to see the evidence, reasoning, and validation behind it.

## Hosted as a static site (GitHub Pages)

The published site is fully static: it reads the pre-built bundle in `data/` and contacts
no server. The "watch a run build **live**" mode has been removed from the hosted site
(the local server tooling below still works for local development). Deployment is
automatic — pushing to `main` runs `.github/workflows/deploy-pages.yml`, which publishes
this `webui/` folder to GitHub Pages.

### Publish a new BrainLift (simple)

From the repo root, run `powershell -ExecutionPolicy Bypass -File webui\publish.ps1`, or:

```bash
python webui/build_data.py                                  # regenerate data/ from brainlifts/
git add -A && git commit -m "add <slug>" && git push        # Actions redeploys the site
```

> The sections below on running a local server / live runs are for **local development only**
> and are not part of the hosted static site.

It also surfaces the "thinking" around the tree:

- **Purpose & breakdown tab** — the Purpose / North Star, the core question, the
  target user, in/out scope, and the **first-principles map** (how the AI broke
  the problem down and the questions it asked).
- **The pipeline rail** (left) — the multi-agent stages and gates, i.e. how the
  panel thinks: research → citation gate → synthesize → critique → generate →
  the 3-test SPOV protocol → assemble.
- **Spiky POVs tab** — the depth-gated menu of stances with their testing verdicts.
- **Experts tab** — the curated expert panel.
- **How it works page** (`process.html`, linked from the top bar) — an interactive
  diagram of the whole multi-agent pipeline: every stage and gate, each agent with
  its model family, and the 3-test SPOV validation protocol. Click any stage or
  agent for detail.

### Navigating the tree
- **Click a node to focus it** — the view smoothly zooms into that node's hierarchy
  line (its sources -> insight -> SPOV -> the question) and hides everything else.
  Press **Esc** or **Backspace** (or click the background / close the drawer) to
  deselect and zoom back out; works in both the 2D and 3D views.
- **Fullscreen the tree** — click any empty space in the canvas (or the **⤢** button,
  or double-click the canvas) to expand the tree to the whole window for easier
  maneuvering; click empty space again or press **Esc** to exit.
- **3D view** — the **3D** button turns the tree into an orbitable cone (the question
  at the top narrowing down through SPOVs and insights to the widest source ring).
  Drag to orbit, scroll to zoom, shift-drag/WASD to pan, and click a node for detail.
  - **Highlight a layer**: click a tier in the legend (top-left) or press **1**–**4**
    (1 Sources, 2 Insights, 3 Spiky POVs, 4 Question) to spotlight one DOK level and
    dim the rest; click it again (or empty space) to clear.
  - **Click a node to fly to it**: the camera eases in to center the node and a dashed
    "current" traces its full chain (sources -> insight -> SPOV -> question).
  - **Filter SPOV tiers**: toggle Validated / Strong / Weak / Promising in the legend
    to focus on the strongest stances (dims the rest).
  - **Hover any sphere** to see its full title/label in a tooltip.
  - **Pause/resume** the auto-rotation with the button in the legend.
- **Move the camera** — use **WASD** or the **arrow keys** to pan around the tree
  (hold **Shift** to move faster); works in both the 2D and 3D views.
- **Zoom** with the scroll wheel / trackpad two-finger scroll, or the keyboard:
  **`.`**/**`z`** zoom in, **`,`**/**`x`** zoom out (hold to zoom continuously,
  Shift for faster).
- **Space** recenters and frames the whole tree (a full overview); in 3D it also
  resets the orbit.
- **Hover a node** to preview its lineage without committing (a light spotlight).
- **Minimap** (top-left) — a whole-tree overview; click or drag it to navigate.
- **Collapse sources** — folds the DOK 1/2 tier into one node per DOK 2 category
  (click a cluster to expand just it); toggles for wide, multi-category runs.
- **Columns / Rows view** — switch between tiers as rows (top-down) and tiers as
  columns (left-to-right), so long fact lists scroll vertically instead of running
  off-screen. Deep-link params: `?orient=h`, `?node=<id>`, `?run=<slug>`, `?follow=0`,
  `?view3d=1`, `?max=1`.

## Watch a run build live (recommended)

**The `/brainlift` skill launches this automatically.** At Setup it runs
`python webui/launch.py`, which starts the server in the background (if it isn't
already up) and opens your browser - so you normally don't need to start anything.

To start it yourself, or keep one running:

- Any OS: `python webui/launch.py` (idempotent, non-blocking) or
  `python webui/serve.py` (foreground; prints http://localhost:8000).
- Windows: double-click `webui\start.bat`, or run
  `powershell -ExecutionPolicy Bypass -File webui\start.ps1` (optional `-Port 8080`).

Then run a BrainLift in Cursor and watch the tree assemble in real time.

Then, in Cursor, run `/brainlift <topic>` (or `/brainlift-guided`, `/brainlift-alpha`).
The page auto-detects the active run, shows a pulsing **LIVE** badge, and grows
the DOK tree tier-by-tier as each stage lands:

- The **pipeline rail** highlights the current stage and shows a one-line note
  of what the panel is doing right now (fed by the skill's progress hook).
- Sources/insights/candidate SPOVs pop in as `01/02/03` are written; when the
  final `brainlift.md` lands, the tree upgrades to the full, tiered version and
  the badge flips to **DONE**.
- Untick **Follow live** to pin the view to a specific run instead of jumping to
  the newest one.

`serve.py` is dependency-free (Python stdlib) and also serves the static files.
How it works: the `/brainlift` skill calls `webui/progress.py` at each step to
write `brainlifts/<slug>/_progress.json`; the server parses each run's artifacts
on demand (partial runs included) and the page polls `/api/status` every ~2s.

**Health monitoring.** After each step the skill also runs
`webui/healthcheck.py`, which verifies the step's artifact exists and is
substantive, flags a stalled run (no progress update for a while) or thin output,
and writes `brainlifts/<slug>/_health.json` (folding a compact summary into
`_progress.json`). The server attaches it to `/api/status` and `/api/run` so an
unhealthy run is visible. Run `python webui/healthcheck.py --preflight` to sanity-
check the environment before a run.

## Run it without a server (finished runs only)

Everything also works from a pre-built static bundle, with no server:

### Option A — just open the file
Double-click `webui/index.html` (it loads `data/data.js` via a script tag, which
works from `file://`). This shows finished runs from the last `build_data.py`.

### Option B — plain static server
```bash
python -m http.server 8000 --directory webui   # no live updates
```

## Regenerate the data

The UI is driven by `webui/data/data.js` (+ per-run JSON), produced from the
markdown artifacts in `brainlifts/`:

```bash
python webui/build_data.py
```

Re-run this whenever you add or edit a BrainLift. It parses every folder under
`brainlifts/` that has a final `brainlift.md`, extracts the DOK 1-4 content,
first-principles map, experts and pipeline, links insights → sources and
SPOVs → insights, and writes:

- `data/<slug>.json` — one file per run
- `data/manifest.json` — the run index
- `data/data.js` — the bundle the UI loads (`window.__BRAINLIFTS__`)

## How the tree is wired

- **DOK 1 · 2 (sources):** each node is a source from the Knowledge Tree; its
  raw facts and in-our-words summary live in the detail drawer.
- **DOK 3 (insights):** linked down to the sources they cite (`Rests on …`).
- **DOK 4 (Spiky POVs):** linked down to the insights they overlap, and up to
  the core question they help answer. Tier (Validated / Strong / Weak /
  Promising) and the Test 1/2/3 verdicts come straight from the run.

Cross-links are extracted from the documents themselves; for very condensed or
older runs some links are best-effort, but the tier structure is always exact.
