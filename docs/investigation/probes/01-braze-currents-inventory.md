# 01-braze-currents-inventory — braze_currents_data dataset inventory

- **Date:** 2026-06-08
- **Target:** `owox-bi-439508.braze_currents_data.*`
- **Bytes / cost:** metadata only (`__TABLES__` / `INFORMATION_SCHEMA.COLUMNS`) — effectively free

## Question / hypothesis
What tables does `braze_currents_data` contain, how often is it updated, and what is the schema
shape we can build the retention model on?

## SQL
```sql
-- Q1: table families, shard counts, date range, size
SELECT
  REGEXP_REPLACE(table_id, r"_?20[0-9]{6}$", "") AS table_base,
  COUNT(*) AS shard_count,
  MIN(REGEXP_EXTRACT(table_id, r"(20[0-9]{6})$")) AS first_shard,
  MAX(REGEXP_EXTRACT(table_id, r"(20[0-9]{6})$")) AS last_shard,
  SUM(row_count) AS total_rows,
  ROUND(SUM(size_bytes)/POW(1024,3), 2) AS total_gb
FROM `owox-bi-439508.braze_currents_data.__TABLES__`
GROUP BY table_base
ORDER BY table_base;

-- Q2: column schemas for representative tables (one shard each; schema is stable across shards)
SELECT
  REGEXP_REPLACE(table_name, r"_?20[0-9]{6}$", "") AS table_base,
  column_name, data_type
FROM `owox-bi-439508.braze_currents_data.INFORMATION_SCHEMA.COLUMNS`
WHERE table_name IN (
  "email_send_20260607", "push_notification_send_20260607",
  "in_app_message_impression_20260607", "canvas_entry_20260607",
  "canvas_step_progression_20260607", "campaign_conversion_20260607",
  "subscription_global_state_change_20260607", "uninstall_20260607"
)
ORDER BY table_base, ordinal_position;
```

## Result summary

**Structure:** 25 event-table families, all date-sharded as `<base>_YYYYMMDD`.
**History:** `20251113` → `20260607` (started 13 Nov 2025, ~207 daily shards).
**Freshness:** latest shard `20260607` = yesterday on ~every table → **daily** load (one shard per
UTC day). No intraday/hourly sharding.

| Family | Tables (base names) | Scale | Used by inbox? |
|---|---|---|---|
| Email (9) | `email_send`, `email_delivery`, `email_open`, `email_click`, `email_bounce`, `email_soft_bounce`, `email_deferral`, `email_mark_as_spam`, `email_unsubscribe` | send 16.5M, delivery 16.5M, open 10.2M | yes (`email_engagement_metrics.sql`) |
| Push (3) | `push_notification_send`, `push_notification_open`, `push_notification_bounce` | send 10.8M | yes (`push_engagement_metrics.sql`) |
| In-app (2) | `in_app_message_impression`, `in_app_message_click` | impression 213K | yes (`in_app_message_engagement.sql`) |
| Content card (1) | `content_card_send` | 1.0M | **no** |
| Canvas (6) | `canvas_entry`, `canvas_step_progression`, `canvas_conversion`, `canvas_exit_matched_audience`, `canvas_exit_performed_event`, `canvas_experiment_step_conversion` | step_progression 36.6M (13.2 GB, biggest); entry 22.8M | **no** |
| Campaign (1) | `campaign_conversion` | 519K | **no** |
| Subscription (2) | `subscription_global_state_change`, `subscription_group_state_change` | 3.0M / 2.2M | **no** |
| Uninstall (1) | `uninstall` | 69.9K | **no** |

**Schema patterns (stable across tables):**
- Identity: `id`, `user_id` (Braze internal), **`external_user_id` (= CRM user id, bridge to trading)**, often `device_id`.
- Time: `time` is **INT64 unix seconds** → `TIMESTAMP_SECONDS(time)`.
- Message context: `campaign_id/name`, `canvas_id/name`, `canvas_variation_*`, `canvas_step_*`, `send_id`, `message_variation_*`, `app_group_id`.
- Channel extras: push/in-app add `platform`, `ad_id`, `device_model`, `os_version`; subscription adds `subscription_status`, `channel`, `state_change_source`; `email_open` carries `machine_open` (Apple MPP).

## Conclusion
`braze_currents_data` is a daily-sharded Braze Currents export (since 2025-11-13). The model joins
to trading data via `external_user_id`. The existing inbox SQL covers email/push/in-app engagement
only; canvas, campaign_conversion, subscription state, content_card_send, and uninstall are present
but unused.

## Follow-ups
- Three untapped **churn/retention signals**: `uninstall`, `subscription_*_state_change`
  (unsubscribes/opt-outs), email `bounce`/`soft_bounce` deliverability decay.
- `canvas_step_progression` (36.6M rows) = journey funnel data; heaviest table → always pin
  `_TABLE_SUFFIX`. See [[02-...]] when we probe canvas journeys.
- **Cost rule:** these are wildcard `_*` tables — every query must filter `_TABLE_SUFFIX` or it
  scans all 207 shards.
- Verify `external_user_id` join coverage against `CRM_Data` (null rate, match rate) — next probe.
