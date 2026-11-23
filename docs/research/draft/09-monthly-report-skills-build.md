# 09-monthly-report-skills-build — Retention Monthly Report as Claude skills: findings and progress

- **Status:** draft
- **Date:** 2026-11-23 (work started 2026-11-16)
- **Backed by probes:** [[probes/34-monthly-sql-set-email-push-onezero]], [[probes/35-push-currents-vs-braze-snowflake-share-2026-09]],
  [[probes/36-monthly-report-skill-dry-run-2026-10]], [[probes/37-braze-mcp-push-pull-2026-10]]
- **Builds on:** [[research/draft/08-monthly-report-automation]] (feasibility and design)
- **Deliverables:** `retention-skills/` (skills 02 and 03, tools, config), October 2026 dry run in `retention-skills/output/2026-10/`

## Purpose
Review the Retention Monthly Report app (`monthly reporting/index.html` and its generated reports) and build Claude
skills that produce the same report from BigQuery and MCP data, so the numbers come from queries and APIs and only
the narrative and a few official figures come from people.

## Decisions (report owner)
| Date | Question | Decision |
|---|---|---|
| 2026-11-16 | Push source | **Braze MCP** (Currents lacks influenced opens and runs low on sends); Currents only as cross-check / fallback with explicit OK |
| 2026-11-16 | Figures not in BigQuery (OneZero revenue, attrition AC/NTC/RA/AT) | **Entered manually each month**, with identity checks |
| 2026-11-16 | Output | **HTML rendered by the app's own `render.js`** (headless in Node), identical design, importable into the app's Past Reports |
| 2026-11-16 | Comparisons / summary | **Month-over-month on Email, Push and OneZero** (not only Attrition, unlike the app's rules); **Claude writes the summary from `facts.json` only**, every number machine-checked |
| 2026-11-16 | September AC | **54,779** (the October report printed 54,799) |
| 2026-11-16 | Monday platform `ATP BRAZE` | Reported as **V2** (standing setting in `config/report-settings.json`) |
| 2026-11-23 | Braze access | Workspace **ATP Prod**, **read-only**: only `get_workspaces`, `get_canvas_data_summary`, `get_campaign_dataseries` |

## What was built
| Item | Path | Purpose |
|---|---|---|
| Skill 01 (existing) | `retention-skills/01-monday-email-blast-report.md` | Operational section from the Monday MCP; now also writes `output/<M>/operational.json` |
| Skill 02 | `retention-skills/02-braze-push-monthly.md` | Push section from the Braze MCP, cross-checked with Currents |
| Skill 03 | `retention-skills/03-retention-monthly-report.md` | Orchestrator: whole report, QA, summary rules |
| Skill pointers | `~/.claude/skills/{braze-push-monthly,retention-monthly-report}/SKILL.md` | Make the skills invocable from any session |
| BigQuery runner | `retention-skills/tools/bq.mjs` | `--month` substitution, dry run, byte ceiling, stdin (no BOM / quoting issues on Windows) |
| BigQuery collector | `retention-skills/tools/collect-bq.mjs` | Email, OneZero, Currents push, push id list for M and M−1 → `bq.json` |
| Push id list SQL | `retention-skills/sql/push_targets_monthly.sql` | Canvases/campaigns that sent push, with Currents counts per id × platform |
| Push tool | `retention-skills/tools/push.mjs` | `plan` (exact Braze calls) · `extract` (responses read from session transcripts) · `aggregate` (sums, coverage, cross-checks) · `currents` (fallback) |
| Report builder | `retention-skills/tools/build-report.mjs` | Builds the app record, runs the app's `Analysis.recompute` and `Render.buildReportHTML`, adds MoM deltas and a Sources note, writes `facts.json`, QA (`qa.md`), HTML |
| Settings | `retention-skills/config/report-settings.json` | Braze workspace id + read-only rule; operational display map (`ATP BRAZE` → `V2`, …) |
| Inputs template | `retention-skills/templates/inputs.example.json` | Manual figures: report details, revenue, attrition, priorities, initiatives |
| Probes | `docs/investigation/probes/36-…`, `37-…` | October dry run vs hand-built report; Braze MCP push pull |

## Diagram
```mermaid
flowchart LR
  CUR["BigQuery: Braze Currents"] -->|"collect-bq.mjs"| BQJ["bq.json (M and M-1)"]
  MON["Monday MCP: Email Blasts board"] -->|"skill 01"| OPJ["operational.json"]
  BQJ -->|"push id list"| PLAN["push.mjs plan"]
  PLAN -->|"read-only calls by agents"| BRZ["Braze MCP: ATP Prod"]
  BRZ -->|"session transcripts"| EXT["push.mjs extract and aggregate"]
  BQJ -->|"per-id cross-check"| EXT
  EXT --> PUJ["push.json"]
  USR["Report owner: attrition, revenue, priorities"] --> INJ["inputs.json"]
  SET["config/report-settings.json"] --> BLD["build-report.mjs"]
  BQJ --> BLD
  OPJ --> BLD
  PUJ --> BLD
  INJ --> BLD
  BLD -->|"facts.json"| SUM["Claude writes summary.md"]
  SUM --> BLD
  BLD -->|"app render.js and QA"| OUT["report HTML and qa.md"]
```

## Findings

### 1. Review of the hand-built October 2026 report (probe 36)
1. **September AC is wrong in the attrition table:** shown 54,799; `AC(n-1)+NTC+RA−AT` = 53,594 + 8,093 + 5,908 − 12,816 =
   **54,779**, which is also October's AC(n-1). Confirmed by the owner. The September rate (12.89%) is right.
2. **The app's attrition cross-check formula is wrong:** `AT / (AC(n-1)+NTC+RA)` gives 20.86% for October vs the
   official 15.75%. `(AT − RA) / AC(n-1)` reproduces both months (15.75%, 12.89%); the skill uses it.
3. **Operational:** Monday gives 53 items (one Events item with no category); the report shows 52 and reports
   `V2` (20) + `ATP BRAZE` (19) as V2 = 39. Now a standing display rule.
4. **Charts (app renderer, not changed):** the category doughnut repeats its 5 colours (Accounts = Campaigns colour);
   the attrition chart always colours the previous month green and the current month red, regardless of target.
5. **The October summary compares OneZero with September**, which the app's own rules forbid — now an agreed feature.
6. Email in October: sends − delivered − bounced = 72,393 (1.92%) have neither a delivery nor a bounce event;
   delivery rate 97.99% (September 98.98%), below the app's 98% "healthy" threshold.

### 2. BigQuery (Currents) vs the hand-built report, October 2026 (probe 36)
| Metric | Hand-built | Currents | Diff |
|---|---:|---:|---:|
| Email sends | 3,781,112 | 3,765,419 | −0.4% |
| Email unique opens | 1,459,925 | 1,402,193 | −4.0% |
| Email unsubscribes | 21,499 | 17,153 | −20.2% |
| OneZero sends | 106,396 | 105,393 | −0.9% |
| OneZero Trading Activity Recorded | 1,114 | 1,364 | +22.4% |
| Push sends | 1,999,867 | 1,917,065 | −4.1% |

Closed months drift slightly between runs (September email sends −370 between 2026-11-10 and 2026-11-16), so each
run keeps its own `bq.json`.

### 3. Braze MCP behaviour (probe 37)
- `get_canvas_data_summary` rejects ranges of 14 days or more → **3 calls per canvas per month**.
- It is **day-granular with both ends inclusive**: windows that share a boundary date count it twice. The first pull
  (1–12, 12–22, 22 Oct–1 Nov) gave exactly 2.00× Currents for one-day canvases; re-tested and fixed with
  non-overlapping date windows (1–11, 12–21, 22–31) bounded by noon timestamps.
- Days are in the **workspace time zone, ≥ UTC+10 (≈ Australia/Sydney)**: a push sent 30 Sep 19:00 UTC counts on
  1 Oct; one sent 31 Oct 14:00 UTC counts on 1 Nov. Push months therefore follow Braze, email/OneZero follow London.
- Push stats sit in `step_stats.<step>.messages.<platform>_push[]` (`sent`, `opens` = direct, `influenced_opens`,
  `bounces`; `null` = 0). Campaigns: daily `data[]` with `direct_opens`, `total_opens`.
- Every MCP response is stored verbatim in the Claude Code session/subagent transcripts (large ones in
  `tool-results/` files, sometimes flagged as errors purely for size). `push.mjs extract` reads them there, so
  **no number is ever copied by a model**, and coverage is checked call by call.

### 4. Push totals from Braze (probe 37)
| Metric | Braze Oct | Braze Sep | Currents Oct | Hand-built Oct |
|---|---:|---:|---:|---:|
| Sends | 2,043,123 | 1,572,293 | 1,917,065 | 1,999,867 |
| Bounced | 5,462 | 7,853 | 4,397 | 5,268 |
| Direct opens | 20,021 | 16,895 | 18,577 | 19,635 |
| Influenced opens | 142,184 | 129,184 | n/a | 120,926 |
| Total open rate | 7.96% | 9.34% | n/a | 7.05% |

- Braze vs Currents sends: Oct +6.6%, Sep +9.7% (probe 35 saw +8.9%); one-off sends match exactly, always-on
  canvases run ≈ +10% (Android scope gap).
- Versus the hand-built report: sends +2.2%, direct opens +2.0%, **influenced opens +17.6% (unexplained)**.

### 5. Engineering findings
- `bq` on Windows: PowerShell pipes add a BOM and multi-line arguments are truncated → the runner sends SQL on stdin
  from Node. Scripts return `[[stmt rows], …]`; the runner takes the last statement.
- JSON edited with Windows tools can carry a BOM → every reader strips it.
- The report app's renderer runs headlessly in a Node `vm` (it only needs `window.CHART_JS_SOURCE`), so the skill
  output is design-identical to the app without copying its code.
- Summary check works: invented figures (`2.1M`, `7.4%`) and a stale one (`1.92M` after push changed) were rejected.

## Progress / status
| Area | Status |
|---|---|
| Report review | Done (findings §1) |
| Skill 03 orchestrator + build tool | Done; October dry run **PASS** (28 PASS, 2 WARN, 0 FAIL, 8 INFO) |
| Email, OneZero (BigQuery) | Done; M and M−1 from `sql/reports/monthly/*` |
| Operational (Monday) | Done via skill 01; display map applied |
| Push (Braze MCP) | Done for Oct + Sep 2026; 401/401 and 368/368 calls answered, 0 errors |
| Manual inputs (attrition, revenue, priorities) | October values copied from the hand-built report, Sep AC corrected |
| Executive summary | Written from `facts.json`, traceability check PASS |
| Output | `retention-skills/output/2026-10/retention-monthly-report-2026-10.html` |

The 2 WARNs are the month-end push canvases Braze counts in the next month (workspace time zone).

**Effort for the push pull:** ~1,000 read-only Braze calls by ~35 subagents (first pull 401 calls discarded for
double-counted boundary days; final 599 calls, 170 provably empty calls skipped). Steady state: ~400 calls/month,
one month at a time (the previous month's `push.json` is reused).

## How to run a month
1. `node retention-skills/tools/collect-bq.mjs --month YYYY-MM`
2. Skill 01 → `operational.json`
3. Skill 02: `push.mjs plan` → one agent per batch → `push.mjs extract` → `push.mjs aggregate`
4. Fill `inputs.json` (attrition both months, OneZero revenue, priorities)
5. `build-report.mjs` → write `summary.md` from `facts.json` → `build-report.mjs` again until PASS

Or ask: `Build the retention monthly report for November 2026.`

## Open issues
- Influenced opens +17.6% vs the hand-built report: compare one canvas's step-level influenced opens with the source
  used for the hand-built report.
- Confirm the ATP Prod company time zone in Braze (inferred ≥ UTC+10).
- Email unsubscribes −20% (Oct) / −41% (Sep) vs the dashboard: test `subscription_*_state_change` events.
- Email sends with neither delivery nor bounce (1.92% in Oct): identify the missing event type.
- OneZero trading-activity conversions +22% vs the dashboard (conversion time vs send time).
- App issues not fixed: attrition cross-check formula, chart colours (§1).
- Nothing committed yet; `retention-skills/output/` is local working data.
