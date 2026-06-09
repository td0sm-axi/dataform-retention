# 03-active-users-grain — trading grain, cohort key, recency distribution

- **Date:** 2026-06-08
- **Target:** `owox-bi-439508.CRM_Data.active_users_v2_20260606`, `owox-bi-439508.payv2.deposit_succeeded`
- **Bytes / cost:** one daily shard (~6 MB) + one partition slice — cheap

## Question / hypothesis
Is `user_id` one client or one trading account? What is the cohort key? What is the standing
distribution of days-since-last-trade (input to the lifecycle ladder)?

## SQL
```sql
-- grain: rows vs distinct user_id in one shard, date span, activity, nulls
SELECT COUNT(*) rows_, COUNT(DISTINCT user_id) users, MIN(date) min_date, MAX(date) max_date,
       COUNTIF(activity) activity_true, COUNTIF(last_traded_date IS NULL) null_last_traded
FROM `owox-bi-439508.CRM_Data.active_users_v2_20260606`;

-- account multiplicity per user (deposits carry trading_account_id)
SELECT AVG(accts) avg_accts, MAX(accts) max_accts FROM (
  SELECT user_id, COUNT(DISTINCT trading_account_id) accts
  FROM `owox-bi-439508.payv2.deposit_succeeded`
  WHERE _PARTITIONTIME >= TIMESTAMP("2026-05-01") GROUP BY user_id);

-- recency ladder
SELECT bucket, COUNT(*) users FROM (
  SELECT DATE_DIFF(date, last_traded_date, DAY) d
  FROM `owox-bi-439508.CRM_Data.active_users_v2_20260606` WHERE last_traded_date IS NOT NULL) ...
```

## Result summary

**Grain:** shard `20260606` → **327,147 rows = 327,147 distinct `user_id`** → exactly one row per
`user_id` per daily shard. Shard `date` = `2026-06-05` (the suffix is the **load date**; the `date`
column is the **data date**, ~1-day lag). `activity = TRUE` for 16,243; `last_traded_date IS NULL` for
224,109 (never-traded contacts are present in the snapshot).

**Account multiplicity:** deposits average **1.16 trading accounts per user** (max 15) → `user_id` is
the **customer**; `trading_account_id` is a child account dimension.

**Recency ladder (traded users in the snapshot):**

| Bucket (days since last trade) | Users |
|---|---|
| 0-7 (active) | 25,242 |
| 8-14 (dormant_7) | 3,961 |
| 15-30 (dormant_14) | 7,662 |
| 31-90 (dormant_30) | 20,802 |
| 91-180 | 22,319 |
| 181-365 | 20,765 |
| 365+ | 2,287 |

## Conclusion
The cohort key is **`user_id` (customer)**. `active_users_v2_*` is a clean **daily user-level snapshot
fact** with `last_traded_date` → the natural backbone for the lifecycle ladder. Standardise on the
`date` column, not the shard suffix. A large population (≈45K) sits beyond 90 days — the churned tail
(see [[06-churn-boundary]]).

## Follow-ups
- Account-level facts (deposits, future trade-value) hang off `user_id` + `trading_account_id`.
- Never-traded contacts in the snapshot must be excluded from the lifecycle ladder (filter
  `last_traded_date IS NOT NULL`), but are still reachable by Braze (prospect funnel).
</content>
