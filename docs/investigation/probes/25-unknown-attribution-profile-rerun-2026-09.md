# 25 — Who are the "Unknown" attribution users? (re-run 2026-09-08)

## Question
Profile users with `dim_user_cohort.has_attribution = FALSE` ("Unknown-attribution" bucket) against
fresh data. Are they genuine ghosts (no identity anywhere) or just attribution-join drops (real, engaged
users whose acquisition-source join failed)?

Re-run of the 2026-07-14 profiling. Prior run: bucket = 51,189 users, 98.9% known to Braze, 100% traded,
84.5% deposited, region/device 0% populated, client_type 97.0% populated.

## Tables / schema
Same as [18-unknown-attribution-profile-rerun](18-unknown-attribution-profile-rerun.md):
`retention_model.dim_user_cohort`, `retention_model.int_message_delivery`,
`retention_model.int_user_deposit_state`.

## SQL used

### Query B — whole Unknown bucket aggregate (9.68 MB dry-run)
```sql
SELECT
  COUNTIF(has_attribution = FALSE) AS unknown_users,
  COUNTIF(has_attribution = FALSE AND cohort_region     != 'Unknown') AS region_known,
  COUNTIF(has_attribution = FALSE AND cohort_device_category != 'Unknown') AS device_known,
  COUNTIF(has_attribution = FALSE AND cohort_client_type != 'Unknown') AS client_type_known,
  COUNTIF(has_attribution = FALSE AND cohort_first_trade_month IS NOT NULL) AS first_trade_populated,
  COUNTIF(has_attribution = FALSE AND cohort_first_trade_month IS NULL) AS never_traded
FROM `owox-bi-439508.retention_model.dim_user_cohort`;
```

### Query — client_type split within Unknown bucket (3.26 MB dry-run)
```sql
SELECT COALESCE(cohort_client_type,'NULL') AS client_type, COUNT(*) AS users
FROM `owox-bi-439508.retention_model.dim_user_cohort` WHERE has_attribution = FALSE
GROUP BY client_type ORDER BY users DESC;
```

### Query — Braze-known / has-read / deposited among Unknown bucket (515 MB dry-run)
```sql
WITH unk AS (
  SELECT user_id FROM `owox-bi-439508.retention_model.dim_user_cohort` WHERE has_attribution = FALSE
),
braze AS (
  SELECT external_user_id AS user_id, LOGICAL_OR(was_read) AS has_read
  FROM `owox-bi-439508.retention_model.int_message_delivery`
  GROUP BY external_user_id
),
dep AS (
  SELECT user_id, first_deposit_date FROM `owox-bi-439508.retention_model.int_user_deposit_state`
)
SELECT
  COUNT(*) AS unknown_users,
  COUNTIF(b.user_id IS NOT NULL) AS known_to_braze,
  COUNTIF(b.has_read) AS has_read,
  COUNTIF(d.first_deposit_date IS NOT NULL) AS deposited
FROM unk u
LEFT JOIN braze b USING (user_id)
LEFT JOIN dep d USING (user_id);
```

### Query — contrast: has_attribution = TRUE (6.72 MB dry-run)
```sql
SELECT
  COUNT(DISTINCT cohort_region) AS distinct_regions,
  COUNT(DISTINCT cohort_device_category) AS distinct_devices,
  COUNTIF(cohort_first_trade_month IS NULL) AS never_traded,
  COUNT(*) AS attributed_users
FROM `owox-bi-439508.retention_model.dim_user_cohort` WHERE has_attribution = TRUE;
```

## Results (2026-09-08)

### Unknown bucket profile
| Dimension | Users | Share of 55,501 |
|---|---:|---:|
| Unknown-attribution users (total) | 55,501 | 100.0% |
| region populated (!= "Unknown") | 0 | 0.0% |
| device_category populated | 0 | 0.0% |
| client_type populated | 53,603 | 96.58% |
| first_trade_month populated (traded) | 55,501 | 100.0% |
| never traded | 0 | 0.0% |

### client_type split within Unknown bucket
| client_type | users | share |
|---|---:|---:|
| Direct | 28,710 | 51.73% |
| Introduced | 12,388 | 22.32% |
| Affiliate | 12,368 | 22.28% |
| Unknown | 1,898 | 3.42% |
| HybridPartner | 137 | 0.25% |

### Braze / deposit engagement within Unknown bucket
| Metric | Users | Share of 55,501 |
|---|---:|---:|
| Unknown-attribution users | 55,501 | 100.0% |
| Known to Braze (in int_message_delivery) | 54,929 | 98.97% |
| Has at least one message read | 45,524 | 82.03% |
| Has deposited (first_deposit_date not null) | 47,559 | 85.69% |

### Contrast: has_attribution = TRUE
| Metric | Value |
|---|---:|
| Attributed users (total) | 245,957 |
| distinct cohort_region | 215 |
| distinct cohort_device_category | 8 |
| never traded (first_trade_month null) | 174,584 (70.98%) |

## Finding
Unchanged conclusion from every prior run: these are **attribution-join drops, not ghosts**. All 55,501
Unknown-attribution users have traded, 98.97% are in Braze, 82.03% have read a message, and 85.69% have
deposited. Region and device are still 0% populated (100% fall back to the `"Unknown"` sentinel) while
client_type still resolves for 96.58% — the same asymmetric join-failure signature as every prior run.

Numbers vs the 2026-07-14 run: bucket grew **51,189 → 55,501 (+4,312, +8.4% over ~8 weeks)** — a slightly
faster absolute pace than the +6.2% seen over the prior ~5-week gap, though per-week the growth rate is
similar (~1.05%/week now vs ~1.2%/week then); the gap is not closing. Braze-known 98.9% → 99.0% (stable),
has-read 80.6% → 82.0% (up), deposited 84.5% → 85.7% (up) — engagement continues to strengthen, not
weaken, within this bucket. client_type populated 97.0% → 96.6% (stable).

Attributed population also grew (215,882 → 245,957, +13.9%), still dominated by never-traded prospects
(70.98%, essentially flat vs 71.3%). **Distinct device categories in the attributed population grew from
6 → 8** — a new device-category value (or two) entered the dictionary since July; worth a follow-up to
identify what it is, though it doesn't change the Unknown-bucket conclusion (device is still 0% populated
there regardless of how many categories exist upstream).

## Follow-ups
- Same as [18-unknown-attribution-profile-rerun](18-unknown-attribution-profile-rerun.md): fix the
  upstream join feeding `cohort_acq_source` / `cohort_region` / `cohort_device_category` in
  `stg_user_attribution` → `dim_user_cohort`.
- **New:** identify the new `cohort_device_category` value(s) that took the attributed-population count
  from 6 → 8 distinct devices since 2026-07-14.
- Track the bucket size over time — it has now grown for three consecutive refreshes (48,219 → 51,189 →
  55,501); a standing count would quantify the join-defect bleed rate.
