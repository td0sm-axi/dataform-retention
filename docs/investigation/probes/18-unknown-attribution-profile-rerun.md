# 18 — Who are the Unknown-attribution users? (re-run 2026-07-14)

## Question

Profile users with `dim_user_cohort.has_attribution = FALSE` ("Unknown-attribution"
bucket) against fresh data. Are they genuine ghosts (no identity anywhere) or just
attribution-join drops (real, engaged users whose acquisition-source join failed)?

Re-run of the 2026-06-09 profiling. Prior run: bucket = 48,219 users, 98.8% known to
Braze, 100% traded, 83.5% deposited, region/device 0% populated, client_type 97.6%
populated.

## Tables / schema (confirmed via `bq show --schema`)

- `retention_model.dim_user_cohort` — has `has_attribution BOOLEAN`, `cohort_region`,
  `cohort_device_category`, `cohort_client_type`, `cohort_first_trade_month`, etc.
  Missing-value sentinel is the string `"Unknown"` (not NULL) for region/device/client_type.
- `retention_model.int_message_delivery` — Braze delivery grain; `external_user_id`,
  `was_read`, etc.
- `retention_model.int_user_deposit_state` — `user_id`, `first_deposit_date`, `is_funded`.

## SQL used

### Query B — whole Unknown bucket aggregate (8.58 MB)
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

### Query — client_type split within Unknown bucket (2.88 MB)
```sql
SELECT COALESCE(cohort_client_type,'NULL') AS client_type, COUNT(*) AS users
FROM `owox-bi-439508.retention_model.dim_user_cohort` WHERE has_attribution = FALSE
GROUP BY client_type ORDER BY users DESC;
```

### Query — Braze-known / has-read / deposited among Unknown bucket (414 MB)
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

### Query — contrast: has_attribution = TRUE (5.96 MB)
```sql
SELECT
  COUNT(DISTINCT cohort_region) AS distinct_regions,
  COUNT(DISTINCT cohort_device_category) AS distinct_devices,
  COUNTIF(cohort_first_trade_month IS NULL) AS never_traded,
  COUNT(*) AS attributed_users
FROM `owox-bi-439508.retention_model.dim_user_cohort` WHERE has_attribution = TRUE;
```

## Results (2026-07-14)

### Unknown bucket profile

| Dimension | Users | Share of 51,189 |
|---|---:|---:|
| Unknown-attribution users (total) | 51,189 | 100.0% |
| region populated (!= "Unknown") | 0 | 0.0% |
| device_category populated | 0 | 0.0% |
| client_type populated | 49,680 | 97.05% |
| first_trade_month populated (traded) | 51,189 | 100.0% |
| never traded | 0 | 0.0% |

### client_type split within Unknown bucket

| client_type | users | share |
|---|---:|---:|
| Direct | 25,946 | 50.69% |
| Affiliate | 12,049 | 23.54% |
| Introduced | 11,630 | 22.72% |
| Unknown | 1,509 | 2.95% |
| HybridPartner | 55 | 0.11% |

### Braze / deposit engagement within Unknown bucket

| Metric | Users | Share of 51,189 |
|---|---:|---:|
| Unknown-attribution users | 51,189 | 100.0% |
| Known to Braze (in int_message_delivery) | 50,616 | 98.88% |
| Has at least one message read | 41,260 | 80.60% |
| Has deposited (first_deposit_date not null) | 43,240 | 84.47% |

### Contrast: has_attribution = TRUE

| Metric | Value |
|---|---:|
| Attributed users (total) | 215,882 |
| distinct cohort_region | 212 |
| distinct cohort_device_category | 6 |
| never traded (first_trade_month null) | 154,011 (71.34%) |

### Bytes scanned

| Query | Bytes (dry-run) |
|---|---:|
| B — aggregate | 8,579,990 (~8.58 MB) |
| client_type split | 2,885,016 (~2.88 MB) |
| Braze + deposit join | 414,042,199 (~414 MB) |
| contrast (attributed) | 5,962,045 (~5.96 MB) |

## Finding

These are **attribution-join drops, not ghosts.** Every one of the 51,189
Unknown-attribution users has traded (100% have a first_trade_month, 0% never-traded),
98.9% are known to Braze, 80.6% have opened/read a message, and 84.5% have deposited —
this is a highly real, highly engaged population. What is missing is purely the
acquisition-attribution join: region and device are 0% populated (both fall back to the
`"Unknown"` sentinel), yet client_type still resolves for 97% of them. In other words the
attribution source that carries region/device failed to join, while the client_type
source (which comes from a different table) succeeded — so `has_attribution = FALSE` flags
"no region/device acquisition record," not "user does not exist."

The numbers are stable vs the 2026-06-09 run: bucket grew 48,219 → 51,189 (+2,970, +6.2%),
Braze-known 98.8% → 98.9%, deposited 83.5% → 84.5%, region/device still 0%, client_type
97.6% → 97.0%. By contrast, attributed users populate 212 distinct regions and 6 device
categories and are 71% never-traded — confirming the missing dimensions in the Unknown
bucket are a join failure, not an inherent property of these accounts.
