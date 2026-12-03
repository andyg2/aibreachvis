# AI Breach Vis

Visualizer + data pipeline for reported cases of AI agents acting beyond their limits.
Base records: AI Overreach Tracker (Benjamin Strick, CC BY 4.0). We add derived and assessed fields.
Repo: github.com/andyg2/aibreachvis (public). Site: GitHub Pages from the `gh-pages` branch.

## Rules for this project

- `data/` and `public/data/` are never committed (gitignored). Markdown is globally gitignored too.
- Commit and push to `main` freely; it is a two-party project (the user and the assistant).
- Scraping always runs on this machine. Sites that refuse automated visits (HTTP 403 bot walls) are
  NOT worked around: the page is saved by hand to `data/manual/<key>.html` and the fetch re-run.
- `.gitignore` is caught by the global ignore: use `git add -f .gitignore` if it changes.
- Git Bash heredocs mangle backslashes and apostrophes here. Write files with the Write tool, not `cat <<EOF`.
- The published site and CSV must stay plain-English and carry the upstream attribution.

## Layout

- `schema/fields.json` - field registry (single source of truth; the app builds its menus from it).
  origin: upstream | derived | assessed. Bump `version` when it changes.
- `schema/scoring.json` - default danger-score weights (mirrored in `pipeline/lib/scoring.mjs` and `src/lib/score.ts`).
- `pipeline/` - sync-upstream, fetch, extract, dedupe, packets, merge-assessments, compile, ingest.
- `data/upstream/` upstream export; `data/local/` our own cases + inbox; `data/overlay/assessments.json`
  assessed fields; `data/overlay/parts/*.json` assessment batches; `data/raw`, `data/text` scrapes;
  `data/work/` packets, dedupe report, format feedback, screenshots.
- `src/` - Vite + React + ECharts (+ echarts-gl, 3d-force-graph) app. `scripts/shots.mjs` screenshots every page.

## Routine: refresh everything

    npm run data:sync      # pull upstream, list added/changed cases
    npm run data:fetch     # download sources (cached 30 days; --force to redo)
    npm run data:extract && npm run data:dedupe && npm run data:packets
    # assess new/changed cases (see below), then:
    node pipeline/merge-assessments.mjs
    npm run deploy         # compile + type-check + build + publish

## Routine: daily run (finding new reports)

    npm run data:daily     # upstream sync + discovery across the watchlist + compile

- `pipeline/watchlist.json` lists every place checked (lab pages, evaluators, trackers, arXiv feeds,
  Hacker News search, security press). `pipeline/discover.mjs` reads each one (HTTP, curl fallback,
  then a real browser), keeps a per-source "seen" list in `data/local/discover-state.json`, and
  queues new items that mention both an AI system and an incident into `data/local/inbox.json`.
- Triage: `node pipeline/inbox.mjs` lists open candidates; `node pipeline/inbox.mjs set <id> <status> --note="..."`.
  Read promising ones with `npm run data:ingest -- <url>`. Judge against the upstream inclusion rules
  (an action, a boundary, AI involvement stated, a specific incident; real-world cases need an
  organisation's confirmation). Hacker News and press items are leads, not evidence.
- Never add a case or publish from a scheduled run without the user's go-ahead. Report instead.
- A daily cron (9:07 am local) is created per session with CronCreate; it dies with the session and
  expires after 30 days, so re-create it at the start of a new session if the user wants it running.
- Sources that refuse automated reading show on the local Pipeline page with the path to save a
  manual copy to (`data/manual/watch-<id>.html|xml`).

## Routine: the user adds a place to watch

They use the "Add a place to watch" box on the Pipeline page (`npm run dev`, then `#/pipeline`) or
`npm run data:watch -- <url>`. The entry lands in the watchlist with `reviewed: false`. Review it
with the user: open the page, work out the `link_pattern` (or feed), choose `filter` ("all" only for
pages that list nothing but incidents), set `min_score` if noisy, run
`npm run data:discover -- --only=<id>`, then set `reviewed: true`.
The Pipeline page and `public/data/pipeline.json` are local only; the deploy step strips the file.

## Routine: a new article or source

    npm run data:ingest -- <url>

It reports the closest existing cases and overlapping documents. Then decide, in the session:
new case (add to `data/local/cases.json`, same shape as upstream, plus reach in `data/local/reach.json`),
extra source for an existing case, or not relevant. Update its status in `data/local/inbox.json`.

## Routine: assessing cases and extending the format

Follow `pipeline/ASSESSING.md`. Write results as a part file in `data/overlay/parts/`, then run
`node pipeline/merge-assessments.mjs`. Every assessment pass also returns `format_feedback`
(collected in `data/work/format-feedback.json`): when the same gap shows up in two or more cases,
add the field or value to `schema/fields.json`, bump the version, update ASSESSING.md, and re-assess
the affected cases. `record_issues` in the same file lists places where the upstream record and the
source text disagree; these are for the user to review, not to be silently "fixed".

## Routine: AI Incident Database (AIID)

- Daily: the watchlist entry `ai-incident-database` (type `aiid`) reads the newest incidents through
  AIID's data service using `AIID_API_KEY` in `.env` (never commit or print the key). Entries that
  score as "the AI itself overstepped" (`pipeline/lib/aiid-score.mjs`) and are not already in
  `data/local/aiid-decisions.json` are queued in the inbox.
- Bulk review: download the weekly snapshot from https://incidentdatabase.ai/research/snapshots/ into
  `data/aiid/`, unpack the CSVs, then `node pipeline/aiid-shortlist.mjs`,
  `node pipeline/aiid-packets.mjs <ids>`, review per `pipeline/AIID-REVIEW.md` (subagents write
  `data/work/aiid/out/batch-N.json`), `node pipeline/aiid-merge.mjs`,
  `node pipeline/merge-assessments.mjs`, fetch, extract, compile.
- AIID is CC BY-SA 4.0. Never copy its wording: cases are written in our own words from the cited
  reports and carry `found_via` with the incident number. MIT's AI Incident Tracker is a
  classification of AIID incidents (its labels ship in the snapshot), not a separate list.
- Local cases show as "Added by this project" (field `origin`). Borderline and pending decisions in
  `aiid-decisions.json` wait for the user. Incident 1828 (Epoch) is held pending confirmation.

## Static data service for AI tools (llms.txt + api/v1)

- Generator: `pipeline/build-api.mjs` (no dependencies). Settings in `schema/api.json`: thresholds
  per depth (3 filters is "auto": the lowest threshold that keeps the service within
  `size_budget_mb`), fields left out, core fields for the slim deepest level.
- Naming: a filter key is `<field>.<value>`; a view is `api/v1/view/<key>/<key>/<key>.json` with keys
  in ASCII order, all ANDed; `view/all.json` is unfiltered. Values made of lower-case letters,
  digits, "." and "_" are used unchanged; anything else is lower-cased with runs of other characters
  turned into one "-".
- Publishing (`npm run deploy`): this machine pushes only the small site (app + corpus files) to
  `gh-pages` as one commit, then starts the GitHub Action "Publish site"
  (`.github/workflows/pages.yml`, added with `git add -f`). The Action generates the data service
  from main's code, runs `scripts/check-api.mjs` on it and deploys. Pages source is "GitHub
  Actions". Push main before deploying if the generator changed.
- Local: `npm run build` builds the site only. `npm run build:all` also generates and checks the
  data service in dist/ (about 320,000 files, several minutes on Windows). `npm run check:live`
  regenerates and compares 500 random files with the published site.
- Limits found on 3 Dec 2026: GitHub documents 1 GB per published site, but accepted and served
  1.47 million files / 3.6 GB built this way. We stay under the documented limit on purpose.
  Uploading hundreds of thousands of files through git from Windows is impractical (30+ minutes).
- Agents mostly read through fetch tools that summarise: they never see the 404 page, and they
  garble long prose lines. So: Markdown uses short table rows; `cases/compact.md` (the whole corpus
  in one small table) is the first thing the guide points to; views with one or two filters have a
  `.md` twin; a two-filter address with its keys the wrong way round holds a small pointer to the
  right one. `scripts/check-api.mjs` checks all of these.
- New case ids must describe the case (who and what, like `aws-kiro-cost-explorer-outage`), never
  something vague like `test-wallet`. Existing ids stay as they are: addresses must not change.
- Fetch tools cut pages at roughly 40,000 characters: keep anything an assistant must read whole
  below that (the check reports files above it).
- Never put backticks inside a double-quoted shell command (the shell runs them). Write text to a
  file with the Write tool and have a script read it.
