# 16-weekly-movers-mart-last4-weeks — Weekly Market Movers rollup + blast/segment split, last 4 shipped weeks

- **Date:** 2026-07-14
- **Target:** `owox-bi-439508.retention_agent.agent_message_performance`
  (filter `channel='email'`, `period_grain='week'`, `message_name LIKE '%Weekly_Market_Movers%'`)
- **Bytes / cost (dry_run, partition filter `period_start >= '2026-05-25'`):**
  shipped-weeks scan 83,628,531 B (~79.8 MB); Table 1 62,602,966 B (~59.7 MB); Table 2 61,618,960 B (~58.8 MB)

## Question / hypothesis
Re-run the Weekly Market Movers program report against fresh mart data (weekly grain through
`period_start = 2026-07-13`). For the last 4 shipped weeks (weeks with `SUM(users_sent_cnt) > 0`),
produce (1) a per-week program rollup and (2) a blast-vs-segment split, and quantify segmentation lift.
Blast = `message_name` matches `^Weekly_Market_Movers(_Emails)?$` exactly; else segment.
Rates computed as `SAFE_DIVIDE(SUM(num), SUM(den))` AFTER filtering.

## Week selection
Shipped weeks (sends by `period_start`, partition filter `>= '2026-05-25'`):

| period_start | users_sent_cnt |
|---|---|
| 2026-07-13 | 0 |
| 2026-07-06 | 231,279 |
| 2026-06-29 | 231,606 |
| 2026-06-22 | 229,843 |
| 2026-06-15 | 274,690 |
| 2026-06-08 | 220,432 |
| 2026-06-01 | 217,659 |
| 2026-05-25 | 233,052 |

- **Max period_start with sends: 2026-07-06.**
- The most-recent partition **2026-07-13 is partial (0 sends)** — not yet shipped as of 2026-07-14, so excluded.
- **Last 4 shipped weeks selected: 2026-06-15, 2026-06-22, 2026-06-29, 2026-07-06.**

## SQL

Shipped-weeks / week-selection query:
```sql
SELECT period_start, SUM(users_sent_cnt) AS sent
FROM `owox-bi-439508.retention_agent.agent_message_performance`
WHERE channel='email' AND period_grain='week'
  AND message_name LIKE '%Weekly_Market_Movers%'
  AND period_start >= '2026-05-25'
GROUP BY period_start
ORDER BY period_start DESC;
```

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
  AND period_start >= '2026-05-25'
  AND period_start IN ('2026-06-15','2026-06-22','2026-06-29','2026-07-06')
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
  AND period_start >= '2026-05-25'
  AND period_start IN ('2026-06-15','2026-06-22','2026-06-29','2026-07-06')
GROUP BY period_start, class
ORDER BY period_start, class;
```

## Result summary

### Table 1 — per-week program rollup

| period_start | sent | delivered | delivery% | opened_human | read | read% | clicked | ctr | unsub | unsub% | traded | trade% | deposited | deposit% | deposit_amt_usd |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-06-15 | 274,690 | 272,009 | 99.02% | 35,376 | 35,412 | 13.02% | 329 | 0.93% | 707 | 0.260% | 3,407 | 9.62% | 935 | 2.64% | 555,227.11 |
| 2026-06-22 | 229,843 | 227,695 | 99.07% | 29,390 | 29,424 | 12.92% | 232 | 0.79% | 536 | 0.235% | 2,788 | 9.48% | 816 | 2.77% | 381,317.25 |
| 2026-06-29 | 231,606 | 229,418 | 99.06% | 31,966 | 32,008 | 13.95% | 245 | 0.77% | 445 | 0.194% | 3,235 | 10.11% | 852 | 2.66% | 387,820.24 |
| 2026-07-06 | 231,279 | 229,116 | 99.06% | 31,018 | 31,071 | 13.56% | 257 | 0.83% | 259 | 0.113% | 3,037 | 9.77% | 767 | 2.47% | 476,246.13 |

### Table 2 — blast vs segment split

| period_start | class | editions | delivered | read | read% | trade% | deposit% |
|---|---|---|---|---|---|---|---|
| 2026-06-15 | blast | 8 | 173,583 | 25,842 | 14.89% | 6.21% | 1.99% |
| 2026-06-15 | segment | 11 | 98,426 | 9,570 | 9.72% | 18.84% | 4.39% |
| 2026-06-22 | blast | 11 | 172,707 | 23,584 | 13.66% | 6.23% | 2.27% |
| 2026-06-22 | segment | 10 | 54,988 | 5,840 | 10.62% | 22.59% | 4.79% |
| 2026-06-29 | blast | 11 | 174,202 | 24,304 | 13.95% | 6.21% | 2.09% |
| 2026-06-29 | segment | 10 | 55,216 | 7,704 | 13.95% | 22.39% | 4.48% |
| 2026-07-06 | blast | 10 | 173,314 | 24,617 | 14.20% | 6.22% | 1.97% |
| 2026-07-06 | segment | 8 | 55,802 | 6,454 | 11.57% | 23.35% | 4.37% |

### Finding
Segmented editions read at a lower rate than the broad blast (~10-14% vs ~14%), but convert far harder
per reader: **trade% ~19-23% vs ~6% for the blast (≈3-3.7x lift)** and **deposit% ~4.4-4.8% vs ~2%
(≈2.2x lift)**, consistent across all four weeks. The blast still carries the majority of delivered
volume (~173K vs ~55-98K segmented). Program-level D0-D1 conversion per reader (Table 1) held roughly
flat week-over-week (trade% 9.5-10.1%, deposit% 2.5-2.8%). Most recent partition 2026-07-13 is partial
(0 sends); max shipped week = 2026-07-06.
