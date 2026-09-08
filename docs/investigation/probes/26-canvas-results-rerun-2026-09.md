# 26-canvas-results-rerun-2026-09 — re-run of "Canvas results: journey drop-off & holdout lift"

- **Date:** 2026-09-08 (previous run 2026-07-14, see [19-canvas-results-rerun-2026-07](19-canvas-results-rerun-2026-07.md))
- **Target:** `owox-bi-439508.retention_agent.agent_canvas_journey`, `owox-bi-439508.retention_agent.agent_canvas_incrementality`
- **Bytes / cost:** mart reads only, all tiny. Dry-run upper bounds: finding-check 44,448 B; new-canvas count
  93,936 B; holdout-canvas count 189,430 B; Markets_Reopen_V2 / NonDepositors journey pulls 255,957 B each;
  holdout lift 487,772 B; top-10 canvases 202,387 B.

## Question / hypothesis
Re-run the canvas report against fresh marts. (1) Does the finding still hold — exits never recorded,
only routing step types? (2) Journey reach shape for `Markets_Reopen_V2` and `NonDepositors_Journey_Event_CPv2`.
(3) Holdout lift per canvas. (4) Have any NEW canvases or NEW holdouts appeared since 2026-07-14?

## SQL
Identical to [19-canvas-results-rerun-2026-07](19-canvas-results-rerun-2026-07.md) — same 5 queries,
no literal changes (these marts carry no date filter; they always reflect the latest build).

## Result summary

### 1) Finding holds — exits still never recorded

| step_type | step_rows | total_exits |
|---|---:|---:|
| audience_paths | 1,110 | 0 |
| decision_split | 253 | 0 |
| action_paths | 193 | 0 |
| (null) | 907 | 0 |
| experiment_paths | 9 | 0 |

`exited_here_cnt` is **0 for every step type**. (vs 2026-07-14: audience_paths 1,106 → 1,110, action_paths
193 → 193, NULL 350 → 907 — total step_rows 1,911 → 2,472.) **Confirmed**, and the NULL step-type bucket
has nearly tripled since July, keeping pace with the overall canvas-count growth.

### 2) Markets_Reopen_V2 (b4397456…) — 176,411 entrants, unchanged

Identical figures to every prior run (100.0% Region → 73.1%/11.8%/11.2% language split → Push-subscription
fan-out) — a completed launch, byte-for-byte the same as 2026-06-10 and 2026-07-14.

### 3) NonDepositors_Journey_Event_CPv2 (71f9b2bd…) — 119,524 entrants (was 102,520 in July, 93,236 in June)

| runtime_step_name | design_step_name | step_type | avg_step_seq | users_reached | reach_pct |
|---|---|---|---:|---:|---:|
| 4 Hours Delay | | (null) | 1.4 | 61,647 | 51.6 |
| 30 Mins. Delay | 30 Mins. Delay | action_paths | 1.4 | 51,097 | 42.8 |
| Language Split 1 | Language Split 1 | audience_paths | 1.6 | 93,406 | 78.1 |
| Opened 1st Email? 1 | Opened 1st Email? 1 | audience_paths | 3.0 | 93,118 | 77.9 |
| 2 Days Delay | 2 Days Delay | action_paths | 4.6 | 93,366 | 78.1 |
| AS Account Created? | AS Account Created? | audience_paths | 4.9 | 84,099 | 70.4 |
| Language Split 2 | Language Split 2 | audience_paths | 5.3 | 38,524 | 32.2 |
| Language Split 3 | Language Split 3 | audience_paths | 6.7 | 82,761 | 69.2 |
| Opened AS Email? | Opened AS Email? | audience_paths | 6.9 | 38,515 | 32.2 |
| Opened Copytrading Email? 1 | Opened Copytrading Email? 1 | audience_paths | 8.2 | 82,761 | 69.2 |
| 2 Days Delay 1 | 2 Days Delay 1 | action_paths | 8.2 | 38,548 | 32.3 |
| Language Split 5 | Language Split 5 | audience_paths | 9.5 | 113,416 | 94.9 |

**Read:** the core gate story is unchanged — reach halves to ~32% once the journey gates on the *second*
(account-setup) email open (`Opened AS Email?` / `2 Days Delay 1`), same as June/July. **New at the top:**
a "4 Hours Delay" (NULL step-type) and "30 Mins. Delay" (action_paths) step now surface at reach 51.6% /
42.8% — these weren't in the prior top-12 (design changed, or these are newly-traversed steps not yet in
the design dictionary — consistent with the NULL-bucket growth in the finding above).

### 4) Holdout lift — still only the March-2026 Spot Crypto Launch

| Canvas | arm | users | trade rate | deposit rate | trade lift | deposit lift |
|---|---|---:|---:|---:|---:|---:|
| V2_Spot_Crypto_Launch | control | 120,354 | 8.76% | 2.82% | — | — |
| | treatment | 51,568 | 8.64% | 2.65% | **−0.12 pp** | **−0.17 pp** |
| ATP_old_Spot_Crypto_Launch_v2 | control | 20,379 | 0.95% | 0.18% | — | — |
| | treatment | 8,724 | 1.09% | 0.23% | **+0.14 pp** | **+0.05 pp** |
| Copy of …ATP_old…_v2 | control | 20,394 | 0.89% | 0.18% | — | — |
| | treatment | 8,708 | 1.24% | 0.22% | **+0.35 pp** | **+0.04 pp** |

Numbers are **identical** to the 2026-06-10 and 2026-07-14 runs — the treatment/control comparison has not
refreshed in 6 months.

### 5) New canvases / new holdouts since 2026-07-14
- Journey mart: **722 distinct canvases, 2,472 step rows** (was 538 canvases / 1,911 rows) — continued growth.
- Incrementality mart: **still exactly 3 holdout canvases**, same March-2026 Spot Crypto family. **No new holdout.**
- Top 10 canvases by entrants are still all `Weekly_Market_Movers` / `_Emails` variants (255,240–257,911 —
  essentially the same range as July's ~255–258K).

## Conclusion
- Finding **still holds**: exits never recorded; journey mart remains a branching-reach tree, not an exit funnel.
- **No NEW holdout appeared** in the ~2 months since the last refresh (still 0 new holdouts in the ~6 months
  since March 2026). The standing-holdout gap remains the top process recommendation
  ([[../../recommendations/01-enable-braze-holdouts]]).
- Journey mart continues to grow (538 → 722 canvases), with the NULL step-type bucket growing fastest
  (350 → 907 rows) — the design dictionary is falling further behind the live canvas population (probe 14).
- `NonDepositors_Journey_Event_CPv2` grew again (102,520 → 119,524 entrants) and picked up two new
  high-reach steps at the top of its funnel; core email-gate drop-off shape (halving at the second email
  open) is unchanged.
