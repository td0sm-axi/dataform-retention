# 17-dormant-reactivation-email-d0d1 — Dormant customers reactivated after an email (D0-D1)

- **Date:** 2026-07-14
- **Target:** `owox-bi-439508.retention_model.int_lifecycle_daily`, `owox-bi-439508.retention_model.int_message_delivery`, `owox-bi-439508.retention_model.dim_user_cohort`
- **Bytes / cost:** ~1.19 GB per query (headline / monthly / depth = 1,189,313,535 bytes; acquisition cut = 1,198,365,088 bytes). Dry-run confirmed before each run.
- **Window:** `win_lo = '2026-01-01'`, `win_hi = '2026-07-13'` (previous run ended `win_hi = '2026-06-08'`; extended here). 2026-07 is a partial month.

## Question / hypothesis
How many dormant customers reactivate (first trade after a dormancy gap) in the window, and what share of those reactivation events are attributable to an email the customer read in the D0-D1 window (reactivation trade date falls on the email first-read date or the following day)? Also cut by month, dormancy depth, and acquisition source × medium, with a 7-day sensitivity check.

## SQL
```sql
-- run with: bq query --use_legacy_sql=false --dry_run '<this>' first (check bytes)
DECLARE win_lo DATE DEFAULT '2026-01-01';
DECLARE win_hi DATE DEFAULT '2026-07-13';
WITH daily AS (
  SELECT user_id, snapshot_date, lifecycle_status, last_traded_date,
    LAG(lifecycle_status) OVER (PARTITION BY user_id ORDER BY snapshot_date) AS prev_status
  FROM `owox-bi-439508.retention_model.int_lifecycle_daily`
  WHERE snapshot_date >= win_lo
),
react AS (
  SELECT DISTINCT user_id, last_traded_date AS react_trade_date,
    REGEXP_EXTRACT(lifecycle_status, r'Reactivated_Dormant(\d+)') AS depth
  FROM daily
  WHERE lifecycle_status LIKE 'Reactivated%'
    AND COALESCE(prev_status, '') NOT LIKE 'Reactivated%'
    AND last_traded_date BETWEEN win_lo AND win_hi
),
email_reads AS (
  SELECT external_user_id AS user_id, first_read_date
  FROM `owox-bi-439508.retention_model.int_message_delivery`
  WHERE channel = 'email' AND was_read
    AND sent_date >= DATE_SUB(win_lo, INTERVAL 17 DAY)
    AND first_read_date IS NOT NULL
),
attributed AS (
  SELECT r.user_id, r.react_trade_date, r.depth,
    LOGICAL_OR(r.react_trade_date BETWEEN e.first_read_date AND DATE_ADD(e.first_read_date, INTERVAL 1 DAY)) AS email_d0d1,
    LOGICAL_OR(r.react_trade_date BETWEEN e.first_read_date AND DATE_ADD(e.first_read_date, INTERVAL 7 DAY)) AS email_7d
  FROM react r LEFT JOIN email_reads e USING (user_id)
  GROUP BY r.user_id, r.react_trade_date, r.depth
)
SELECT COUNT(*) AS reactivation_events, COUNT(DISTINCT user_id) AS reactivated_users,
  COUNTIF(email_d0d1) AS email_d0d1_events, COUNT(DISTINCT IF(email_d0d1, user_id, NULL)) AS email_d0d1_users,
  COUNTIF(email_7d) AS email_7d_events
FROM attributed;
```

### Cut 1 — monthly (replace final SELECT, keep CTEs)
```sql
SELECT FORMAT_DATE('%Y-%m', react_trade_date) AS mo, COUNT(*) AS total_events,
  COUNTIF(email_d0d1) AS email_events, SAFE_DIVIDE(COUNTIF(email_d0d1),COUNT(*)) AS pct
FROM attributed GROUP BY mo ORDER BY mo;
```

### Cut 2 — by dormancy depth (depth 7=8-14d, 14=15-30d, 30=31-90d, 90=>90d)
```sql
SELECT depth, COUNT(*) AS total, COUNTIF(email_d0d1) AS email_events,
  SAFE_DIVIDE(COUNTIF(email_d0d1),COUNT(*)) AS pct
FROM attributed GROUP BY depth ORDER BY depth;
```

### Cut 3 — by acquisition source × medium (add CTE after attributed, then group)
```sql
, enriched AS (
  SELECT a.*, COALESCE(c.cohort_acq_source,'Unknown') AS acq_source,
    COALESCE(c.cohort_acq_medium,'Unknown') AS acq_medium
  FROM attributed a LEFT JOIN `owox-bi-439508.retention_model.dim_user_cohort` c USING (user_id)
)
SELECT acq_source, acq_medium, COUNT(*) AS total, COUNTIF(email_d0d1) AS email_events,
  SAFE_DIVIDE(COUNTIF(email_d0d1),COUNT(*)) AS pct
FROM enriched GROUP BY acq_source, acq_medium ORDER BY email_events DESC LIMIT 15;
```

## Result summary

### Headline (window 2026-01-01 to 2026-07-13)
| Metric | Value |
|---|---|
| Reactivation events | 84,178 |
| Reactivated users (distinct) | 40,646 |
| Email D0-D1 events | 16,643 (19.77% of events) |
| Email D0-D1 users (distinct) | 12,547 (30.87% of reactivated users) |
| Email 7d events (sensitivity) | 32,281 (38.35% of events) |

### Monthly (2026-07 is a partial month, through the 13th)
| Month | Total events | Email D0-D1 events | Email % |
|---|---|---|---|
| 2026-01 | 10,386 | 1,794 | 17.27% |
| 2026-02 | 9,777 | 2,600 | 26.59% |
| 2026-03 | 14,509 | 3,315 | 22.85% |
| 2026-04 | 14,270 | 2,488 | 17.44% |
| 2026-05 | 13,338 | 2,215 | 16.61% |
| 2026-06 | 15,601 | 2,917 | 18.70% |
| 2026-07 (partial) | 6,297 | 1,314 | 20.87% |

### By dormancy depth
| Depth | Band | Total | Email D0-D1 events | Email % |
|---|---|---|---|---|
| 7 | 8-14 days | 37,339 | 6,788 | 18.18% |
| 14 | 15-30 days | 25,123 | 4,697 | 18.70% |
| 30 | 31-90 days | 16,132 | 3,403 | 21.09% |
| 90 | >90 days | 5,584 | 1,755 | 31.43% |

### By acquisition source × medium (top 15 by email events)
| Acq source | Acq medium | Total | Email D0-D1 events | Email % |
|---|---|---|---|---|
| Unknown | Unknown | 42,769 | 8,765 | 20.49% |
| partner | partner | 16,880 | 3,136 | 18.58% |
| affiliates | affiliates | 11,898 | 2,170 | 18.24% |
| google | organic | 5,320 | 1,114 | 20.94% |
| google | cpc | 4,067 | 810 | 19.92% |
| vimarkets | vimarkets | 1,129 | 169 | 14.97% |
| facebook | paid_social | 510 | 113 | 22.16% |
| bing | organic | 434 | 94 | 21.66% |
| ktasmc.com | referral | 152 | 44 | 28.95% |
| braze_email | email | 142 | 39 | 27.46% |
| facebook | paid-social | 59 | 18 | 30.51% |
| yahoo | organic | 77 | 17 | 22.08% |
| kaspertradingacademie.com | referral | 86 | 14 | 16.28% |
| bing | cpc | 72 | 13 | 18.06% |
| chatgpt.com | Unknown | 33 | 13 | 39.39% |

## Conclusion
Over 2026-01-01 to 2026-07-13 there were 84,178 dormant-reactivation events across 40,646 distinct
users. About 1 in 5 events (19.77%, 16,643) occurred within D0-D1 of the customer reading an email,
and 30.87% of reactivated users (12,547) had at least one email-attributed reactivation. Widening the
window to 7 days roughly doubles attributed events to 32,281 (38.35%), so email-adjacent timing is
broadly common. Email attribution rises with dormancy depth: deepest dormant (>90d) reactivations are
email-attributed 31.43% of the time vs ~18% for the shallowest (8-14d) band, suggesting email matters
more for waking up longer-dormant customers. Acquisition volume is dominated by Unknown source, then
partner and affiliates; email attribution % is fairly flat (~18-21%) across the large paid/partner
channels. Note 2026-07 is partial (through the 13th).

## Follow-ups
- Large `Unknown/Unknown` acquisition bucket (~51% of events) limits the acquisition cut; investigate cohort coverage in `dim_user_cohort`.
- The D0-D1 attribution is timing-based, not causal — a holdout/control comparison (see probe 12) would be needed to claim email *caused* reactivation.
- Duplicate-looking medium labels `paid_social` vs `paid-social` for facebook suggest an upstream normalization gap.
