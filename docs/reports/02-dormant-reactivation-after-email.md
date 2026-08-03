# 02 — Dormant customers reactivated after an email (D0–D1)

- **Date:** 2026-06-09
- **Source:** `int_lifecycle_daily` × `int_message_delivery`; enriched (§Acquisition / §Registration) with `dim_user_cohort` + `stg_user_attribution` — all `owox-bi-439508.retention_model.*`, user-grain, EU
- **Window:** reactivating-trade date 2026-01-01 → 2026-06-08 (email floor; today 2026-06-09, current week partial)
- **Cost:** ~0.94 GB per query (937,956,853 bytes) for the base cuts; the acquisition/registration cuts add ~0.95 GB (single scan, served three result sets) — each `--dry_run`-validated first
- **Run by:** investigation agent (general-purpose). The `retention_agent.*` marts can't answer this — they don't carry the recipient's lifecycle state — so this reads the upstream user-grain tables. See [reading guide](../03-reading-the-agent-marts.md), `includes/lifecycle.js`, [Weekly Movers report](01-weekly-movers-4-week-performance.md).

## Question
How many previously-dormant customers got **reactivated after an email** — read an email, then made their
reactivating (comeback) trade within the locked D0–D1 window — and what share of all reactivations is that?

## Definitions (locked — blueprint B4 / `includes/lifecycle.js`)
- **Reactivation event:** onset of a `Reactivated_*` status in `int_lifecycle_daily` (LAG over user×day: status
  `LIKE 'Reactivated%'` while the previous day's status is **not** `Reactivated%`). The **reactivating trade date**
  = that row's `last_traded_date`. Suffix = dormancy depth before the comeback: `7` = 8–14d gap, `14` = 15–30d,
  `30` = 31–90d, `90` = >90d (`REACTIVATION_GAP_MIN = 8`).
- **"After email" (D0–D1, locked):** credited if the user read an email (`channel='email'`, `was_read = TRUE`,
  human open **or** click) with the reactivating trade on the read day or the next day:
  `react_trade_date BETWEEN first_read_date AND DATE_ADD(first_read_date, INTERVAL 1 DAY)`.

## Steps the agent ran
1. **Dry-run each query first**, report bytes; bound scans with partition filters (`snapshot_date`, `sent_date`).
2. **Reactivation events** — LAG over `int_lifecycle_daily` to find `Reactivated_*` onsets; dedup by
   `(user_id, react_trade_date)`; keep the depth suffix.
3. **Email reads** — `int_message_delivery` filtered to `channel='email' AND was_read`, with a small `sent_date`
   lookback (`>= '2025-12-15'`) so a read just before a January trade isn't missed.
4. **Attribute** — a reactivation is "email-after" if any of the user's email reads puts the comeback trade in the
   read's D0–D1 window. Count DISTINCT users (a user can reactivate more than once) and dedup events.
5. **Denominator** — total reactivation events / distinct reactivated users in the same window → email-associated share.
6. Break down by **month of comeback trade** and by **dormancy depth**; run a **7-day pre-window** sensitivity check.

## SQL (reproducible)
```sql
-- run with: bq query --use_legacy_sql=false --dry_run '<this>'   (check bytes first)
DECLARE win_lo DATE DEFAULT '2026-01-01';   -- email floor
DECLARE win_hi DATE DEFAULT '2026-06-08';

WITH daily AS (
  SELECT
    user_id, snapshot_date, lifecycle_status, last_traded_date,
    LAG(lifecycle_status) OVER (PARTITION BY user_id ORDER BY snapshot_date) AS prev_status
  FROM `owox-bi-439508.retention_model.int_lifecycle_daily`
  WHERE snapshot_date >= win_lo            -- partition filter
),
react AS (                                  -- reactivation events, deduped by (user, comeback-trade date)
  SELECT DISTINCT
    user_id,
    last_traded_date AS react_trade_date,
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
    AND sent_date >= DATE_SUB(win_lo, INTERVAL 17 DAY)   -- small lookback (~'2025-12-15')
    AND first_read_date IS NOT NULL
),
attributed AS (
  SELECT r.user_id, r.react_trade_date, r.depth,
    LOGICAL_OR(                                            -- D0-D1: trade on read day or next day
      r.react_trade_date BETWEEN e.first_read_date AND DATE_ADD(e.first_read_date, INTERVAL 1 DAY)
    ) AS email_d0d1,
    LOGICAL_OR(                                            -- sensitivity: read within 7d up to the trade
      r.react_trade_date BETWEEN e.first_read_date AND DATE_ADD(e.first_read_date, INTERVAL 7 DAY)
    ) AS email_7d
  FROM react r
  LEFT JOIN email_reads e USING (user_id)
  GROUP BY r.user_id, r.react_trade_date, r.depth
)
SELECT
  COUNT(*)                                         AS reactivation_events,
  COUNT(DISTINCT user_id)                          AS reactivated_users,
  COUNTIF(email_d0d1)                              AS email_d0d1_events,
  COUNT(DISTINCT IF(email_d0d1, user_id, NULL))    AS email_d0d1_users,
  COUNTIF(email_7d)                                AS email_7d_events
FROM attributed;
-- group by FORMAT_DATE('%Y-%m', react_trade_date) for the monthly cut, by depth for the depth cut.
```

For the **acquisition** and **registration** cuts (§§ below), enrich each reactivation event with the
user's stable cohort attributes (both keyed on `user_id`), then group:
```sql
-- ...continues from `attributed` above
enriched AS (
  SELECT a.*,
    COALESCE(c.cohort_acq_source, 'Unknown') AS acq_source,
    COALESCE(c.cohort_acq_medium, 'Unknown') AS acq_medium,
    COALESCE(CAST(DATE_TRUNC(DATE(s.registration_timestamp), MONTH) AS STRING), 'Unknown') AS registration_month
  FROM attributed a
  LEFT JOIN `owox-bi-439508.retention_model.dim_user_cohort`     c USING (user_id)
  LEFT JOIN `owox-bi-439508.retention_model.stg_user_attribution` s USING (user_id)  -- registration_timestamp lives here, not in dim_user_cohort
)
SELECT acq_source, acq_medium,                       -- swap to registration_month for the second cut
  COUNT(*) AS reactivation_events,
  COUNTIF(email_d0d1) AS email_d0d1_events,
  SAFE_DIVIDE(COUNTIF(email_d0d1), COUNT(*)) AS email_attr_rate
FROM enriched GROUP BY acq_source, acq_medium ORDER BY email_d0d1_events DESC;
```

## Result
**10,352 distinct customers** had a previously-dormant reactivation that co-occurred with a read email in the
D0–D1 window, across **13,170 reactivation events** — **19.6% of all 67,043 reactivation events** and **29.5% of
all 35,056 reactivated users**. Roughly **1 in 5 comeback trades** had the user read an email on the trade day or
the day before.

### Monthly — total vs email-attributed (D0–D1)
| Month (comeback trade) | Total events | Email-attributed | % |
|---|---:|---:|---:|
| 2026-01 | 10,386 | 1,794 | 17.3% |
| 2026-02 | 9,777 | 2,600 | 26.6% |
| 2026-03 | 14,509 | 3,315 | 22.8% |
| 2026-04 | 14,270 | 2,488 | 17.4% |
| 2026-05 | 13,338 | 2,215 | 16.6% |
| 2026-06 (partial) | 4,763 | 758 | 15.9% |
| **Total** | **67,043** | **13,170** | **19.6%** |

### By dormancy depth before the comeback
| Depth | Gap | Total | Email-attributed | % |
|---|---|---:|---:|---:|
| Reactivated_Dormant7 | 8–14d | 29,997 | 5,463 | 18.2% |
| Reactivated_Dormant14 | 15–30d | 20,088 | 3,658 | 18.2% |
| Reactivated_Dormant30 | 31–90d | 12,739 | 2,665 | 20.9% |
| Reactivated_Dormant90 | >90d | 4,219 | 1,384 | **32.8%** |

Deepest-dormant comebacks (>90d) are the most email-associated (32.8% vs ~18% shallow) — long-gone users
appear to need a nudge to return.

### Sensitivity — window width
Widening attribution from D0–D1 to a 7-day pre-window roughly doubles the count:
**13,170 (19.6%) → 25,816 (38.5%)**. The metric is highly window-sensitive, so D0–D1 is the conservative anchor.

## By acquisition source × medium
Ordered by email-attributed events desc (top 12 + the explicit `Unknown/Unknown` bucket + remainder/total).
`email_attr rate` = email-attributed ÷ total reactivations for that channel.

| Source | Medium | Total reacts | Email-attr (D0–D1) | Rate % |
|---|---|---:|---:|---:|
| **Unknown** | **Unknown** | 34,723 | 7,103 | 20.5 |
| partner | partner | 12,806 | 2,342 | 18.3 |
| affiliates | affiliates | 9,587 | 1,751 | 18.3 |
| google | organic | 4,163 | 860 | 20.7 |
| google | cpc | 3,249 | 627 | 19.3 |
| vimarkets | vimarkets | 900 | 134 | 14.9 |
| facebook | paid_social | 393 | 83 | 21.1 |
| bing | organic | 348 | 73 | 21.0 |
| ktasmc.com | referral | 114 | 36 | 31.6 |
| braze_email | email | 112 | 31 | 27.7 |
| facebook | paid-social | 49 | 14 | 28.6 |
| kaspertradingacademie.com | referral | 76 | 13 | 17.1 |
| _All other (~70 long-tail rows)_ | | 1,523 | 103 | 6.8 |
| **TOTAL** | | **67,043** | **13,170** | **19.6** |

- **Intent/email-acquired channels over-index:** `google/organic` (20.7%), `bing/organic` (21.0%),
  `facebook/paid_social` (21.1%), `braze_email/email` (27.7%) sit above the 19.6% baseline — search-intent and
  email-acquired users are more responsive to a follow-up email before reactivating.
- **Affiliate/partner under-index:** `partner` and `affiliates` (both 18.3%, ~22K events combined) reactivate but
  less often off the back of an email; `vimarkets` (own brand) lowest at 14.9%.
- The `Unknown/Unknown` bucket (34,723 = 52% of all reactivations) over-indexes slightly at 20.5% — the
  ~50% attribution gap (probe 11), not a real channel.
- Long-tail referral domains show 0–100% rates on 1–16 events each — noise, collapsed into the remainder line.

## By registration month
Chronological (month the user registered). `Unknown` = users with no attribution / no `registration_timestamp`.

| Registration month | Total reacts | Email-attr (D0–D1) | Rate % |
|---|---:|---:|---:|
| 2025-09 | 131 | 28 | 21.4 |
| 2025-10 | 7,228 | 1,385 | 19.2 |
| 2025-11 | 5,386 | 920 | 17.1 |
| 2025-12 | 5,011 | 874 | 17.4 |
| 2026-01 | 6,631 | 1,300 | 19.6 |
| 2026-02 | 5,264 | 947 | 18.0 |
| 2026-03 | 4,772 | 889 | 18.6 |
| 2026-04 | 2,053 | 388 | 18.9 |
| 2026-05 | 623 | 113 | 18.1 |
| 2026-06 (partial) | 50 | 7 | 14.0 |
| Unknown | 29,894 | 6,319 | 21.1 |

- **No strong tenure signal:** known-registration cohorts cluster tightly in a **17–20%** band — newer vs older
  signups don't clearly differ in how often they reactivate after an email. (2025-09 is highest at 21.4% but only
  131 events; 2026-05/06 tail off on tiny, immature denominators — discount both.)
- The `Unknown` registration bucket (29,894 = 45% of total) again over-indexes at 21.1%, mirroring the
  un-attributed acquisition population.

## Caveats
- **Association, not causation — no holdout/control exists** (see [probe 12](../investigation/probes/12-holdout-control-existence.md),
  [holdout recommendation](../recommendations/01-enable-braze-holdouts.md)). A read email in the D0–D1 window before
  a comeback trade is temporal co-occurrence, not proof of cause.
- **Email floor 2026-01-01** — reactivations before that can't be email-attributed (Braze shards floored earlier
  and dropped); the window is restricted to match coverage.
- **2026-06 is partial** (window ends 2026-06-08; today 2026-06-09).
- `was_read` = human open or click; Apple-MPP machine opens excluded.
- **~50% attribution coverage (probe 11)** for the acquisition/registration cuts: the `Unknown/Unknown` acquisition
  row (34,723) and `Unknown` registration row (29,894) are the largest buckets — kept visible, not dropped, and both
  over-index the baseline slightly. `registration_timestamp` exists only for attributed users; it is **not** carried
  in `dim_user_cohort`, so the cut joins `stg_user_attribution` directly.
- Long-tail source/medium rows (1–16 events) have statistically meaningless rates and are collapsed into a remainder line.

## Follow-ups — folding into the model logic
- **New mart candidate:** an `agent_reactivation_attribution` mart (or a flag on a reactivation-event fact) storing,
  per period × cohort, `reactivated_in_period_cnt` split by `email_attributed_d0d1` — additive counts only, rate
  computed downstream. Lets Power BI trend "email-after reactivations" without a user-grain query.
- **Generalise the attribution window** as a tunable (`vars.reactivationAttributionDays`, default 1 = D0–D1) given
  the strong window sensitivity; report D0–D1 as headline and a wider window as context.
- **Per-program credit:** join the email read to `message_name` (e.g. Weekly Movers vs win-back canvases) to see
  *which* programs sit before reactivations — the natural extension of the [Weekly Movers report](01-weekly-movers-4-week-performance.md).
- **Incrementality:** the only honest version needs a holdout per reactivation/win-back send
  ([holdout recommendation](../recommendations/01-enable-braze-holdouts.md)); until then keep the "attributed, not incremental" label.
