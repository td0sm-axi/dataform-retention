# 19-canvas-results-rerun-2026-07 — re-run of "Canvas results: journey drop-off & holdout lift"

- **Date:** 2026-07-14 (previous run 2026-06-10, see [15-canvas-journey-runtime-shape](15-canvas-journey-runtime-shape.md))
- **Target:** `owox-bi-439508.retention_agent.agent_canvas_journey`, `owox-bi-439508.retention_agent.agent_canvas_incrementality`
- **Bytes / cost:** mart reads only, tiny. Dry-run upper bounds: Q1 39,896 B; Q2 208,462 B; Q4 469,995 B; Q3/Q5 comparable (sub-MB each).

## Question / hypothesis

Re-run the canvas report against fresh marts. (1) Does the finding still hold — exits never recorded,
only routing step types? (2) Journey reach shape for `Markets_Reopen_V2` and `NonDepositors_Journey_Event_CPv2`.
(3) Holdout lift per canvas. (4) Have any NEW canvases or NEW holdouts appeared since 2026-06-10?

## SQL

```sql
-- 1) Finding check: exits never recorded, only routing step types
SELECT step_type, COUNT(*) AS step_rows, SUM(exited_here_cnt) AS total_exits
FROM `owox-bi-439508.retention_agent.agent_canvas_journey`
GROUP BY step_type ORDER BY total_exits DESC;

-- 2) & 3) Journey drop-off for a given canvas
SELECT runtime_step_name, design_step_name, step_type, avg_step_seq,
  users_reached_cnt, exited_here_cnt, canvas_users_total,
  ROUND(100*users_reached_cnt/canvas_users_total,1) AS reach_pct
FROM `owox-bi-439508.retention_agent.agent_canvas_journey`
WHERE canvas_id = 'b4397456-8e71-4dab-aecd-c9fccdc3ea71'   -- Markets_Reopen_V2
ORDER BY avg_step_seq, users_reached_cnt DESC LIMIT 12;
-- (same shape for 71f9b2bd-6ce9-4a87-b2ab-4c94eb68a138 NonDepositors_Journey_Event_CPv2)

-- 4) Holdout lift — control vs treatment per canvas
SELECT canvas_id, ANY_VALUE(canvas_name) AS canvas_name, arm,
  SUM(users_cnt) AS users, SUM(traded_d0d1_cnt) AS traded, SUM(deposited_d0d1_cnt) AS deposited,
  ROUND(100*SUM(traded_d0d1_cnt)/SUM(users_cnt),2) AS trade_rate_pct,
  ROUND(100*SUM(deposited_d0d1_cnt)/SUM(users_cnt),2) AS deposit_rate_pct
FROM `owox-bi-439508.retention_agent.agent_canvas_incrementality`
GROUP BY canvas_id, arm ORDER BY canvas_id, arm;

-- 5) New canvases / new holdouts since last run
SELECT COUNT(DISTINCT canvas_id) AS canvases, COUNT(*) AS step_rows FROM `owox-bi-439508.retention_agent.agent_canvas_journey`;
SELECT COUNT(DISTINCT canvas_id) AS holdout_canvases FROM `owox-bi-439508.retention_agent.agent_canvas_incrementality`;
SELECT canvas_id, ANY_VALUE(canvas_name) AS name, MAX(canvas_users_total) AS users_total
FROM `owox-bi-439508.retention_agent.agent_canvas_journey`
GROUP BY canvas_id ORDER BY users_total DESC LIMIT 10;
```

## Result summary

### 1) Finding holds — exits still never recorded

| step_type | step_rows | total_exits |
|---|---:|---:|
| (null) | 350 | 0 |
| action_paths | 193 | 0 |
| audience_paths | 1,106 | 0 |
| decision_split | 253 | 0 |
| experiment_paths | 9 | 0 |

`exited_here_cnt` is **0 for every step type** — exit-based drop-off remains unobservable. Only routing/logic
step types appear (plus a NULL bucket); no `message`/`delay`/`full` runtime steps. **Confirmed.**
(vs 2026-06-10: audience_paths 1,094 → 1,106, action_paths 192 → 193, NULL 34 → 350; total step_rows 1,582 → 1,911.)

### 2) Markets_Reopen_V2 (b4397456…) — 176,411 entrants (top 12 by seq/reach)

| runtime_step_name | design_step_name | step_type | avg_step_seq | users_reached | exited | reach_pct |
|---|---|---|---:|---:|---:|---:|
| Region | Region | audience_paths | 1.0 | 176,411 | 0 | 100.0 |
| Language Split Global | Language Split Global | audience_paths | 2.0 | 129,044 | 0 | 73.1 |
| Language Split ME | Language Split ME | audience_paths | 2.0 | 20,795 | 0 | 11.8 |
| Language Split SEA | Language Split SEA | audience_paths | 2.0 | 19,728 | 0 | 11.2 |
| Subscribed to Push | Subscribed to Push | audience_paths | 2.0 | 4,641 | 0 | 2.6 |
| Subscribed to Push | Subscribed to Push | audience_paths | 3.0 | 35,392 | 0 | 20.1 |
| Subscribed to Push | Subscribed to Push | audience_paths | 3.0 | 29,653 | 0 | 16.8 |
| Subscribed to Push | Subscribed to Push | audience_paths | 3.0 | 16,370 | 0 | 9.3 |
| Subscribed to Push | Subscribed to Push | audience_paths | 3.0 | 15,297 | 0 | 8.7 |
| Subscribed to Push | Subscribed to Push | audience_paths | 3.0 | 11,340 | 0 | 6.4 |
| Subscribed to Push | Subscribed to Push | audience_paths | 3.0 | 8,163 | 0 | 4.6 |
| Subscribed to Push | Subscribed to Push | audience_paths | 3.0 | 5,037 | 0 | 2.9 |

Branching audience tree: Region 100% → language branches (Global 73.1% / ME 11.8% / SEA 11.2%) → fan-out on Subscribed-to-Push.

### 3) NonDepositors_Journey_Event_CPv2 (71f9b2bd…) — 102,520 entrants (top 12)

| runtime_step_name | design_step_name | step_type | avg_step_seq | users_reached | exited | reach_pct |
|---|---|---|---:|---:|---:|---:|
| 4 Hours Delay | | (null) | 1.4 | 61,647 | 0 | 60.1 |
| 30 Mins. Delay | 30 Mins. Delay | action_paths | 1.4 | 34,384 | 0 | 33.5 |
| Language Split 1 | Language Split 1 | audience_paths | 1.6 | 78,892 | 0 | 77.0 |
| Opened 1st Email? 1 | Opened 1st Email? 1 | audience_paths | 3.0 | 78,722 | 0 | 76.8 |
| 2 Days Delay | 2 Days Delay | action_paths | 4.6 | 79,069 | 0 | 77.1 |
| AS Account Created? | AS Account Created? | audience_paths | 4.9 | 71,368 | 0 | 69.6 |
| Language Split 2 | Language Split 2 | audience_paths | 5.3 | 33,087 | 0 | 32.3 |
| Language Split 3 | Language Split 3 | audience_paths | 6.7 | 70,356 | 0 | 68.6 |
| Opened AS Email? | Opened AS Email? | audience_paths | 6.9 | 33,119 | 0 | 32.3 |
| Opened Copytrading Email? 1 | Opened Copytrading Email? 1 | audience_paths | 8.2 | 70,376 | 0 | 68.6 |
| 2 Days Delay 1 | 2 Days Delay 1 | action_paths | 8.2 | 33,221 | 0 | 32.4 |
| Language Split 5 | Language Split 5 | audience_paths | 9.4 | 97,281 | 0 | 94.9 |

### 4) Holdout lift — control vs treatment

| canvas_id | canvas_name | arm | users | traded | deposited | trade_rate_% | deposit_rate_% |
|---|---|---|---:|---:|---:|---:|---:|
| 0157dcf1… | V2_Spot_Crypto_Launch | control | 120,354 | 10,549 | 3,391 | 8.76 | 2.82 |
| 0157dcf1… | V2_Spot_Crypto_Launch | treatment | 51,568 | 4,458 | 1,369 | 8.64 | 2.65 |
| dcc55658… | ATP_old_Spot_Crypto_Launch_v2 | control | 20,379 | 194 | 36 | 0.95 | 0.18 |
| dcc55658… | ATP_old_Spot_Crypto_Launch_v2 | treatment | 8,724 | 95 | 20 | 1.09 | 0.23 |
| f20b57fe… | Copy of 20260303_ATP_old_Spot_Crypto_Launch_v2 | control | 20,394 | 181 | 37 | 0.89 | 0.18 |
| f20b57fe… | Copy of 20260303_ATP_old_Spot_Crypto_Launch_v2 | treatment | 8,708 | 108 | 19 | 1.24 | 0.22 |

**Lift (treatment − control):**

| canvas_name | trade_lift_pp | deposit_lift_pp |
|---|---:|---:|
| V2_Spot_Crypto_Launch | −0.12 | −0.17 |
| ATP_old_Spot_Crypto_Launch_v2 | +0.14 | +0.05 |
| Copy of 20260303_ATP_old_Spot_Crypto_Launch_v2 | +0.35 | +0.04 |

### 5) New canvases / holdouts since 2026-06-10

- Journey mart: **538 distinct canvases, 1,911 step rows** (was ~1,582 rows on 2026-06-10 — the mart grew,
  mostly in the NULL step-type bucket).
- Incrementality mart: **still exactly 3 holdout canvases** — the same March-2026 Spot Crypto Launch family
  (`V2_Spot_Crypto_Launch`, `ATP_old_Spot_Crypto_Launch_v2`, `Copy of 20260303_ATP_old_…`). Incrementality
  numbers are unchanged from the previous run (same users/traded/deposited/lift). **No NEW holdout canvas.**
- Top 10 canvases by users_total are all `Weekly_Market_Movers` / `_Emails` variants (~255K–258K each).

## Conclusion

- Finding **still holds**: exits never recorded (`exited_here_cnt` = 0 everywhere); journey mart is
  descriptive reach across a branching audience tree, not an exit funnel.
- **No NEW holdout appeared.** Incrementality is still just the 3 March-2026 Spot Crypto canvases, with
  identical figures — the treatment vs control comparison has not refreshed since the previous run. Headline
  `V2_Spot_Crypto_Launch` shows no positive lift (trade −0.12 pp, deposit −0.17 pp); the two small `ATP_old`
  variants show slight positive trade lift (+0.14 / +0.35 pp) on very low base rates (~1%).
- Journey mart itself has grown (538 canvases, 1,911 rows) since 2026-06-10, so new canvases are flowing in;
  the standing-holdout gap flagged in probe 15 remains.
