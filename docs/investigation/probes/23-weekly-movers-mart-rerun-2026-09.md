# 23-weekly-movers-mart-rerun-2026-09 — Weekly Market Movers rollup + blast/segment split, last 4 shipped weeks

- **Date:** 2026-09-08
- **Target:** `owox-bi-439508.retention_agent.agent_message_performance`
  (filter `channel='email'`, `period_grain='week'`, `message_name LIKE '%Weekly_Market_Movers%'`)
- **Bytes / cost (dry_run, partition filter `period_start >= '2026-07-20'`):**
  shipped-weeks scan (via freshness check) negligible; Table 1 61,132,091 B (~58.3 MB); Table 2 60,151,951 B (~57.4 MB)

## Question / hypothesis
Re-run the Weekly Market Movers program report against fresh mart data (weekly grain through
`period_start = 2026-09-07`). For the last 4 shipped weeks (weeks with `SUM(users_sent_cnt) > 0`),
produce (1) a per-week program rollup and (2) a blast-vs-segment split, and check whether the
~3x segmentation lift seen in the 2026-06-09 / 2026-07-14 runs still holds.
Blast = `message_name` matches `^Weekly_Market_Movers(_Emails)?$` exactly; else segment.
Rates computed as `SAFE_DIVIDE(SUM(num), SUM(den))` AFTER filtering.

## Week selection
Shipped weeks (sends by `period_start`, partition filter `>= '2026-07-27'`):

| period_start | users_sent_cnt |
|---|---|
| 2026-09-07 | 0 |
| 2026-08-31 | 187,484 |
| 2026-08-24 | 208,618 |
| 2026-08-17 | 209,280 |
| 2026-08-10 | 208,672 |
| 2026-08-03 | 196,750 |
| 2026-07-27 | 214,657 |

- **Max period_start with sends: 2026-08-31.**
- The most-recent partition **2026-09-07 is partial (0 sends)** — not yet shipped as of 2026-09-08, excluded.
- **Last 4 shipped weeks selected: 2026-08-10, 2026-08-17, 2026-08-24, 2026-08-31.**

## SQL

Table 1 — per-week program rollup (all segments + blast + cohorts together):
```sql
SELECT
  period_start,
  SUM(users_sent_cnt) AS sent,
  SUM(users_delivered_cnt) AS delivered,
  SAFE_DIVIDE(SUM(users_delivered_cnt), SUM(users_sent_cnt)) AS delivery_pct,
  SUM(opened_human_cnt) AS opened_human,
  SUM(read_cnt) AS read_cnt,
  SAFE_DIVIDE(SUM(read_cnt), SUM(users_delivered_cnt)) AS read_pct,
  SUM(clicked_cnt) AS clicked,
  SAFE_DIVIDE(SUM(clicked_cnt), SUM(opened_human_cnt)) AS ctr,
  SUM(unsubscribed_cnt) AS unsub,
  SAFE_DIVIDE(SUM(unsubscribed_cnt), SUM(users_delivered_cnt)) AS unsub_pct,
  SUM(traded_d0d1_cnt) AS traded,
  SAFE_DIVIDE(SUM(traded_d0d1_cnt), SUM(read_cnt)) AS trade_pct,
  SUM(deposited_d0d1_cnt) AS deposited,
  SAFE_DIVIDE(SUM(deposited_d0d1_cnt), SUM(read_cnt)) AS deposit_pct,
  SUM(deposit_amount_d0d1_usd) AS deposit_amount_usd
FROM `owox-bi-439508.retention_agent.agent_message_performance`
WHERE channel='email' AND period_grain='week'
  AND message_name LIKE '%Weekly_Market_Movers%'
  AND period_start >= '2026-07-20'
  AND period_start IN ('2026-08-10','2026-08-17','2026-08-24','2026-08-31')
GROUP BY period_start
ORDER BY period_start;
```

Table 2 — blast vs segment split per week:
```sql
SELECT
  period_start,
  IF(REGEXP_CONTAINS(message_name, r'^Weekly_Market_Movers(_Emails)?$'), 'blast', 'segment') AS class,
  COUNT(DISTINCT message_id) AS editions,
  SUM(users_delivered_cnt) AS delivered,
  SUM(read_cnt) AS read_cnt,
  SAFE_DIVIDE(SUM(read_cnt), SUM(users_delivered_cnt)) AS read_pct,
  SAFE_DIVIDE(SUM(traded_d0d1_cnt), SUM(read_cnt)) AS trade_pct,
  SAFE_DIVIDE(SUM(deposited_d0d1_cnt), SUM(read_cnt)) AS deposit_pct
FROM `owox-bi-439508.retention_agent.agent_message_performance`
WHERE channel='email' AND period_grain='week'
  AND message_name LIKE '%Weekly_Market_Movers%'
  AND period_start >= '2026-07-20'
  AND period_start IN ('2026-08-10','2026-08-17','2026-08-24','2026-08-31')
GROUP BY period_start, class
ORDER BY period_start, class;
```

## Result summary

### Table 1 — per-week program rollup

| period_start | sent | delivered | delivery% | opened_human | read | read% | clicked | ctr | unsub | unsub% | traded | trade% | deposited | deposit% | deposit_amt_usd |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-08-10 | 208,672 | 206,901 | 99.15% | 30,289 | 30,318 | 14.65% | 227 | 0.75% | 600 | 0.290% | 1,753 | 5.78% | 641 | 2.11% | 245,593.30 |
| 2026-08-17 | 209,280 | 207,521 | 99.16% | 29,131 | 29,183 | 14.06% | 195 | 0.67% | 511 | 0.246% | 1,729 | 5.92% | 646 | 2.21% | 470,084.97 |
| 2026-08-24 | 208,618 | 206,840 | 99.15% | 29,766 | 29,812 | 14.41% | 284 | 0.95% | 399 | 0.193% | 1,665 | 5.58% | 567 | 1.90% | 517,908.44 |
| 2026-08-31 | 187,484 | 185,853 | 99.13% | 27,222 | 27,261 | 14.67% | 226 | 0.83% | 252 | 0.136% | 1,628 | 5.97% | 669 | 2.45% | 505,286.57 |

### Table 2 — blast vs segment split

| period_start | class | editions | delivered | read | read% | trade% | deposit% |
|---|---|---|---|---|---|---|---|
| 2026-08-10 | blast | 9 | 167,023 | 25,595 | 15.32% | 5.78% | 2.11% |
| 2026-08-10 | segment | 9 | 39,878 | 4,723 | 11.84% | 5.78% | 2.14% |
| 2026-08-17 | blast | 10 | 166,276 | 25,092 | 15.09% | 5.71% | 2.09% |
| 2026-08-17 | segment | 8 | 41,245 | 4,091 | 9.92% | 7.21% | 2.96% |
| 2026-08-24 | blast | 8 | 166,178 | 25,386 | 15.28% | 5.63% | 1.82% |
| 2026-08-24 | segment | 11 | 40,662 | 4,426 | 10.88% | 5.33% | 2.37% |
| 2026-08-31 | blast | 10 | 164,858 | 24,511 | 14.87% | 5.88% | 2.28% |
| 2026-08-31 | segment | 9 | 20,995 | 2,750 | 13.10% | 6.80% | 4.00% |

### Finding
**The segmentation lift seen in every prior run (June and July, ~3–3.7x trade / ~2.2x deposit) has
collapsed.** Trade% for segment editions now sits at **0.95x–1.26x** of blast (5.33%–7.21% segment vs
5.63%–5.97% blast) — one week (2026-08-24) segment trade% is actually *below* blast. Deposit% lift is
softer but far smaller than before: **1.01x–1.75x** (2.14%–4.00% segment vs 1.82%–2.28% blast). Editions
counts (8–11 per class) are unchanged from prior runs, so this is not a classification/regex change;
segment delivered volume dropped hard (~21K–41K vs ~55K–98K in June/July), consistent with a shrinking or
different segment population, not a broken split. Blast performance itself is essentially flat vs prior
runs (trade% ~5.6–5.9% now vs ~6.2% in July). No cause was probed here — this needs a follow-up
investigation (segment definitions, list composition, or a tracking change) before drawing conclusions.
