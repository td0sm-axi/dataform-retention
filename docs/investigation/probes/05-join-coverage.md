# 05-join-coverage — Braze external_user_id ↔ CRM user_id bridge

- **Date:** 2026-06-08
- **Target:** `braze_currents_data.email_send_*` (3 days) × `CRM_Data.active_users_v2_20260606`
- **Bytes / cost:** 3 email_send shards (one column) + one CRM shard — cheap

## Question / hypothesis
How well does `external_user_id` (Braze) join to `user_id` (CRM)? Null rate and match rate on a small
slice.

## SQL
```sql
WITH braze AS (
  SELECT external_user_id FROM `owox-bi-439508.braze_currents_data.email_send_*`
  WHERE _TABLE_SUFFIX BETWEEN "20260605" AND "20260607"),
crm AS (SELECT DISTINCT user_id FROM `owox-bi-439508.CRM_Data.active_users_v2_20260606`)
SELECT COUNT(*) braze_rows,
       COUNTIF(external_user_id IS NULL OR external_user_id="") null_ext,
       COUNT(DISTINCT external_user_id) distinct_ext,
       COUNT(DISTINCT IF(c.user_id IS NOT NULL, b.external_user_id, NULL)) matched_ext
FROM braze b LEFT JOIN crm c ON b.external_user_id = c.user_id;
```

## Result summary
- 105,382 email_send rows over 3 days; **0 null/empty** `external_user_id`.
- 59,516 distinct `external_user_id`; **53,129 matched** the CRM snapshot → **89.3% match rate**.
- The ~10.7% unmatched are users emailed by Braze but absent from the trading snapshot — i.e.
  **non-trading contacts** (prospects/leads, or churned users dropped from the current shard).

## Conclusion
The identity bridge is **clean and reliable** (0 nulls, ~89% land in the trading universe). The
unmatched tail is expected and meaningful: Braze reaches a broader audience than the traded population,
so the **prospect/activation funnel** legitimately includes contacts with no trade yet. A LEFT join
from Braze → CRM is correct; never INNER-join away the unmatched, or the prospect funnel disappears.

## Follow-ups
- Match rate should be measured against the **union of all `user_id`s across recent shards** (a user
  may be missing from one day's shard), which would push the rate above 89%. Treat 89% as a floor.
- Some unmatched ids may be true data-quality gaps (test users, deleted accounts) — quantify in the build.
</content>
