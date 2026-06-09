# 02-source-inventory — dataset & table-family landscape

- **Date:** 2026-06-08
- **Target:** `owox-bi-439508` — `CRM_Data`, `payv2`, `PayV2_`, `amplitude_sync`,
  `retention_analytics`, `retention_test_tables`, `powerbi_staging_dataset`
- **Bytes / cost:** metadata only (`__TABLES__` / `INFORMATION_SCHEMA.COLUMNS`) — effectively free

## Question / hypothesis
Which datasets/tables are the real source-of-truth for trading, deposits, revenue, and the existing
retention output? Their grain, keys, coverage, freshness, and row magnitude.

## SQL
```sql
-- per dataset: table families, shard counts, last shard, rows, size
SELECT REGEXP_REPLACE(table_id, r"_?20[0-9]{2,6}\*?$","") AS base,
       COUNT(*) shards, MAX(REGEXP_EXTRACT(table_id, r"(20[0-9]{2,6})\*?$")) last_shard,
       SUM(row_count) n_rows, ROUND(SUM(size_bytes)/POW(1024,3),2) gb
FROM `owox-bi-439508.<dataset>.__TABLES__` GROUP BY base ORDER BY base;
-- + INFORMATION_SCHEMA.COLUMNS for representative tables
```

## Result summary

**Sources of truth (inputs):**

| Dataset.family | Grain | Key cols | Coverage | Scale |
|---|---|---|---|---|
| `CRM_Data.active_users_v2_*` | user × day (daily shard) | `user_id`, `date`, `last_traded_date`, `last_traded_platform`, `activity` | 2025-07-08 → 2026-06-06, daily | 290 shards, 50.9M rows, 1.69 GB |
| `CRM_Data.revenue_v2_*` | event | `user_id`, `event_timestamp`, `properties[]` (revenue) | 2025-07-08 → 2026-06-06 | 226 shards, 4.1M rows |
| `CRM_Data.events_ntc_v2_*` | event | `user_id`, `event_timestamp`, `properties[]` (client_type, platform) | 2025-04-07 → 2026-06-08 | 405 shards, 114K rows |
| `CRM_Data.attributes_v2_*` | user × attribute snapshot | `user_id`, `attributes[]` (country_code…) | 2025-01-06 → 2026-06-07 | 496 shards, 361K rows |
| `CRM_Data.country_code_region_mapping` | static lookup | `country_code` → `region` | static | 233 rows |
| `payv2.deposit_succeeded` | deposit event | `user_id`, `trading_account_id`, `timestamp`, amount | 2024-12-28 → today | 1.1M rows |
| `payv2.*` (payout/account events) | event | `user_id`, `trading_account_id` | — | ~6M rows total |

**Existing output / downstream (NOT inputs — reference for parity):**

| Dataset.table | Rows | Role |
|---|---|---|
| `retention_analytics.client_lifecycle_status_daily` | 25.9M | output of `lifecycle_status_daily.sql` (daily lifecycle snapshot history) |
| `retention_analytics.{email,push,in_app}_campaign_performance` | 1.58M / 10K / 2K | output of the Braze engagement SQL |
| `retention_analytics.{monthly,weekly}_cohort_analysis` | 14K / 29K | existing cohort rollups |
| `amplitude_sync.event_reactivated` | 72.7K | output of `reactivation.sql` (also a join input to engagement SQL) |
| `amplitude_sync.event_became_dormant_{7,14,30,90}d` | 7d 163K… | output of dormancy SQL |
| `amplitude_sync.user_status_properties` | 13.4M | per-user status stream |
| `powerbi_staging_dataset.{Customer_ADB, databricks-customer-data, attributed_performance_summary}` | 322K / 210K / 8K | current Power BI-facing tables |

`PayV2_` mirrors `payv2` with fewer rows and no `_view` tables → `payv2` is the superset/canonical.
`braze_dataset` and `mart` returned no tables (empty/unused).

## Conclusion
Inputs: trading = `active_users_v2_*`, deposits = `payv2.deposit_succeeded`, revenue = `revenue_v2_*`,
NTC = `events_ntc_v2_*`, geography = `attributes_v2_*` + `country_code_region_mapping`, Braze =
`braze_currents_data.*` ([[01-braze-currents-inventory]]). Everything in `retention_analytics`,
`amplitude_sync` (except as join input), and `powerbi_staging_dataset` is **existing output** — the
parity targets, not sources.

## Follow-ups
- Grain & account multiplicity → [[03-active-users-grain]].
- Deposit timestamp/amount detail → [[04-deposit-source]].
- `active_users_v1` (272M rows) left unprobed — assumed deprecated; confirm before build.
</content>
