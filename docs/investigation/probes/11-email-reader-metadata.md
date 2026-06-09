# 11-email-reader-metadata — can we get device / country / age for a customer who read an email?

- **Date:** 2026-06-09
- **Target:** `braze_currents_data.email_open_*` × `user_attribution_model.mart_attribution__user`,
  `CRM_Data.attributes_v2_*`; project-wide column search for demographics
- **Bytes / cost:** one email_open shard + metadata scans — cheap

## Question / hypothesis
For a customer who **read an email** (human email open), what metadata can we attach — **device type**,
**country**, **age group**?

## SQL
```sql
-- 1) human email openers (one day) joined to the per-user attribution dim
WITH o AS (
  SELECT DISTINCT external_user_id AS uid
  FROM `owox-bi-439508.braze_currents_data.email_open_*`
  WHERE _TABLE_SUFFIX = "20260607"
    AND NOT COALESCE(CAST(machine_open AS STRING) = "true", FALSE)
    AND external_user_id IS NOT NULL)
SELECT COUNT(*) human_openers, COUNTIF(a.user_id IS NOT NULL) matched,
       COUNTIF(a.device_category IS NOT NULL) has_device,
       COUNTIF(a.geo_country IS NOT NULL) has_country
FROM o LEFT JOIN `owox-bi-439508.user_attribution_model.mart_attribution__user` a ON a.user_id = o.uid;

-- 2) attribute_name inventory in attributes_v2 (looking for age/gender/dob)
SELECT a.attribute_name, COUNT(*) FROM `…CRM_Data.attributes_v2_20260607`, UNNEST(attributes) a GROUP BY 1;

-- 3) project-wide column-name search for birth/dob/gender/age across all datasets
SELECT table_schema, table_name, column_name FROM `…<dataset>`.INFORMATION_SCHEMA.COLUMNS
WHERE LOWER(column_name) LIKE "%birth%" OR "%gender%" OR "%dob%" OR "%age_group%" OR =="age";
```

## Result summary

**Device type — YES (via the attribution dim).** `mart_attribution__user` carries `device_category`
(**Phone 121K / Desktop 74K / Tablet 2K** / Mobile / VR; ~1.3% null) and `device_os`. Email events
themselves carry **no device** (push/in-app do, via `platform`/`device_model`, but not email).

**Country — YES.** `mart_attribution__user.geo_country` (full names: France, Italy, Thailand, Spain…)
and `country_code`. Also `CRM_Data.attributes_v2_*` exposes `country` / `country_code` (but that table's
daily shard is a tiny delta — 561 users — so country there needs a latest-wins union across shards).

**Age group — NO (not per-customer).** An **exhaustive** column search across **all ~58 datasets**
found `age` / `gender` / `age_groups` columns **only in ad-platform datasets** — `TikTok_Ads`
(`age`, `gender`, `age_groups` in *audience reports*), `DV360` (`genderDetails` targeting), `google_ads`
/ `Google_ads_data_transfer` (`ad_group_criterion_gender_type`). These are **ad-targeting audience
aggregates** (cohorts of ad viewers at campaign/ad-group grain), **not joinable to an individual
`user_id`/email reader**. No per-customer `age`/`birth`/`dob`/`gender` exists in any customer dataset
(CRM_Data, payv2, active_clients_scheduled_prod, powerbi_staging_dataset, reporting_tables, mart,
owox_internal, segment_retl, …); `attributes_v2` holds only `country`, `country_code`, `license`. So
**individual age/DOB is not in BigQuery** — it lives only in the KYC/registration system.

**Coverage for an email reader:** of 3,408 human openers on 2026-06-07, **1,705 (≈50%)** matched
`mart_attribution__user`; when matched, device + country + `client_type` are **100% populated**. Match
is ~50% because the attribution dim has 200K users and only since 2025-09-30, so older/unattributed
customers are absent.

## Conclusion
**Device type and country: yes** — join the email reader (`external_user_id`) to
`mart_attribution__user` on `user_id`; expect **~50% coverage** today (full when matched). **Age group:
no** — not present in any BigQuery dataset; would need to be sourced from the KYC/registration system or
backfilled into the attribution dim. Country can be hardened by also falling back to
`attributes_v2`/`active_users` geography when attribution is missing.

## Follow-ups
- Raise attribution match rate: union recent `mart_attribution__user` history and add an
  `attributes_v2` country fallback for unmatched readers.
- If age-group reporting is required, request a demographics feed (DOB/age band) into the model — open item.
- "Read" = human open (excludes Apple-MPP `machine_open`), per [[research/final/03-engagement-and-activation]].
</content>
