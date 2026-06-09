# 09-attribution-source — per-user attribution & cohort dimension

- **Date:** 2026-06-08
- **Target:** `owox-bi-439508.user_attribution_model.mart_attribution__user`
- **Bytes / cost:** metadata + one small aggregate over a 0.12 GB table — cheap
- **Why:** retention team confirmed cohort attribution + regional data must come from this table.

## Question / hypothesis
What is the grain, key, coverage, and content of `mart_attribution__user`, and does it supply the
cohort attributes (region + acquisition channel) the model needs?

## SQL
```sql
SELECT column_name, data_type FROM `…user_attribution_model.INFORMATION_SCHEMA.COLUMNS`
WHERE table_name = "mart_attribution__user";

SELECT COUNT(*) rows_, COUNT(DISTINCT user_id) users, COUNTIF(user_id IS NULL) null_uid,
       MIN(reporting_date) min_rd, MAX(reporting_date) max_rd
FROM `…user_attribution_model.mart_attribution__user`;
```

## Result summary
- **Grain:** **one row per `user_id`** (200,143 rows = 200,143 distinct, 0 nulls) → a current per-user
  attribution snapshot. `reporting_date` spans 2025-09-30 → 2026-06-08.
- **Geo / cohort:** `country_code`, `geo_country`, `client_type`, `device_category`, `device_os`,
  `registration_timestamp`, `is_multi_account`.
- **Attribution:** first-touch (`ft_*`), last-touch (`lt_*`), landing (`lnd_*`), and resolved
  `attributed_source` / `attributed_medium` / `attributed_campaign`, with `attribution_method`,
  `attribution_quality`, `attribution_loss_reason`, plus `affid`, `promocode`, `partner_token`.

## Conclusion
`mart_attribution__user` is the **canonical per-user attribution + geography dimension**. It supersedes
the legacy `attributes_v2_*` + `country_code_region_mapping` latest-wins country logic
([[refactor/01-lifecycle-status-daily]]) for the model's geo and supplies acquisition channel directly
via `attributed_source/medium/campaign` + `client_type`. Cohorting can therefore use **first-trade
month** (from trade history) **× region** (`geo_country`/`country_code`) **× acquisition**
(`attributed_*`).

## Follow-ups
- ~200K attributed users vs ~327K in a daily `active_users_v2` snapshot → coverage gap; LEFT-join and
  treat missing attribution as `Unknown` cohort. Quantify match rate in the build.
- Confirm whether `reporting_date` implies the row is mutable (re-attribution) — if so, the build
  should snapshot it or treat it as slowly-changing.
</content>
