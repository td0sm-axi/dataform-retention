# retention-skills

Claude Code skills that build the Retention Monthly Report from live data. Specs live here; each skill also has a
two-line pointer at `~/.claude/skills/<name>/SKILL.md` so it can be invoked from any session on this machine.

| # | Skill | Builds | Sources |
|---|---|---|---|
| 01 | [monday-email-blast-report](01-monday-email-blast-report.md) | Operational section (Email Blast requests) | Monday MCP |
| 02 | [braze-push-monthly](02-braze-push-monthly.md) | Push section (incl. influenced opens) | Braze MCP + BigQuery id list / cross-check |
| 03 | [retention-monthly-report](03-retention-monthly-report.md) | The whole report (calls 01 and 02) | BigQuery, Monday MCP, Braze MCP, manual inputs |

Ask: `Build the retention monthly report for November 2026.`

## Setup (once)
- **BigQuery:** `bq` CLI authenticated for `owox-bi-439508` (already the case for this repo).
- **Node ≥ 18** for `tools/*.mjs` (no npm packages).
- **Monday MCP:** claude.ai Monday connector authorised (skill 01).
- **Braze MCP:** registered today only for the `test-ertention/Braze` project and never authenticated. Run
  `claude mcp add --transport http --scope user braze https://mcp.braze.com/mcp`, then `/mcp` → braze → authenticate.
  On the first run, skill 02 records the Braze tool names in its §3 table.
- **Report app:** `../monthly reporting/` (sibling of this repo) must exist; `build-report.mjs` loads its
  `js/render.js`, `format.js`, `calculations.js`, `charts.js`, `analysis.js` and the vendored Chart.js. Override
  with `--app <dir>` or `RETENTION_REPORT_APP`.

## Layout
```
01-…md, 02-…md, 03-…md       skill specs (source of truth for each skill)
sql/push_targets_monthly.sql  push canvas/campaign ids per month (Braze MCP pull list + cross-check)
tools/bq.mjs                  run a SQL file via bq: --month substitution, dry run, byte ceiling
tools/collect-bq.mjs          all BigQuery inputs for a month → output/<M>/bq.json
tools/push.mjs                plan / aggregate (Braze MCP lines) / currents fallback → push.json
tools/build-report.mjs        facts.json, QA, render via the app's render.js, MoM deltas → HTML + qa.md
templates/inputs.example.json manual inputs (attrition, revenue, priorities, …)
config/report-settings.json   standing settings applied every month (operational display map: ATP BRAZE → V2, …)
output/<YYYY-MM>/             per-month working files and the report (local, untracked)
```
The section SQL itself stays in `../sql/reports/monthly/` (probe 34).

## Dry run: October 2026 (probe 36)
`output/2026-10/` holds a full run: push from the Braze MCP (ATP Prod, read-only, 599 calls for Oct + Sep, probe 37),
email/OneZero from BigQuery, operational from Monday, and the manual figures copied from the hand-built October
report with September's AC corrected to 54,779 (confirmed 2026-11-16). QA status **PASS**; the 2 WARNs are
month-end push canvases that Braze counts in the next month (workspace time zone). See `output/2026-10/qa.md`.
`push-mcp/v1-overlapping-windows/` keeps the discarded first pull (windows double-counted boundary days).
