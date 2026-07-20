# BrainLift Explorer

Interactive viewer for finished **BrainLifts** — explore each run's DOK knowledge tree
(facts → insights → Spiky POVs → the answer), the Purpose & breakdown, the Spiky POVs
menu, and the expert panel.

**Live site:** _enabled after the first deploy_ — `https://fzhu22.github.io/<repo>/`

The site is a static build in [`webui/`](webui/), deployed to GitHub Pages by
[`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) on every push
to `main`. (The old "watch a run build live" server mode has been removed from the hosted
site.)

## Add / update a BrainLift

1. Add or edit a run under `brainlifts/<slug>/` (kept local — not published).
2. Publish with one command:

   ```powershell
   powershell -ExecutionPolicy Bypass -File webui\publish.ps1
   ```

   (or manually: `python webui/build_data.py` → `git add -A` → `git commit` → `git push`)
3. GitHub Actions redeploys the site in ~1–2 minutes.

Only the static site (`webui/`) is committed to this repo. The `brainlifts/` source,
internal docs (`prd/`, `pilots/`, …), `.cursor/`, and secrets (`.env`) stay local and are
never pushed.
