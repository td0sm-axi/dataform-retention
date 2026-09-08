# 24-push-open-rate-by-country — push notification open rate by country, last 7 days

- **Date:** 2026-09-08
- **Target:** `owox-bi-439508.retention_model.int_message_delivery` (channel = 'push') ×
  `owox-bi-439508.retention_model.dim_user_cohort` (for `cohort_country_code`)
- **Bytes / cost:** ~33 MB per query (`--dry_run`-validated), trivial

## Question / hypothesis
Which countries have the highest push-notification open rate over the last 7 days of data
(2026-09-01 → 2026-09-07, the latest complete shard), and is a naive top-10 by open rate reliable
or dominated by low-volume noise?

## SQL
```sql
-- run with: bq query --use_legacy_sql=false --dry_run '<this>'  (check bytes first)
WITH push AS (
  SELECT external_user_id, was_sent, was_delivered, opened_human
  FROM `owox-bi-439508.retention_model.int_message_delivery`
  WHERE channel = 'push'
    AND sent_date BETWEEN '2026-09-01' AND '2026-09-07'
),
enriched AS (
  SELECT p.*, COALESCE(c.cohort_country_code, 'Unknown') AS country_code
  FROM push p
  LEFT JOIN `owox-bi-439508.retention_model.dim_user_cohort` c
    ON p.external_user_id = c.user_id
)
SELECT
  country_code,
  COUNT(*) AS messages_sent,
  COUNTIF(was_delivered) AS delivered,
  COUNTIF(opened_human) AS opened,
  SAFE_DIVIDE(COUNTIF(opened_human), COUNTIF(was_delivered)) AS open_rate
FROM enriched
GROUP BY country_code
HAVING delivered >= 500   -- also ran with >=50 and unfiltered, see Result summary
ORDER BY open_rate DESC
LIMIT 10;
```

## Result summary
- **Overall push, last 7 days:** 208,490 delivered, 2,513 opened → 1.21% baseline open rate,
  across 161 distinct `cohort_country_code` values (incl. `Unknown`).
- **`Unknown` country is 59% of delivered volume** (123,085 / 208,490 delivered, 1,363 opened) —
  `dim_user_cohort` join only resolves a country for ~41% of push recipients in this window. This
  matches the known attribution-join gap documented in
  [[docs/reports/03-unknown-attribution-users]] (probe 05/09) — not specific to push.
- **Naive top 10 (no volume floor / `HAVING delivered >= 50`)** is dominated by tiny countries
  (52–495 delivered) with open rates 3.7%–8.8% — one or two extra opens swings the rank; **not
  reliable** as "highest open rate."
- **Top 10 with `HAVING delivered >= 500`** (n=25 countries qualify) is stable and 1.1x–2.3x the
  baseline:

| country_code | delivered | opened | open_rate |
|---|---:|---:|---:|
| CH | 755 | 21 | 2.78% |
| ZA | 799 | 17 | 2.13% |
| ES | 6,508 | 118 | 1.81% |
| SA | 1,661 | 28 | 1.69% |
| CO | 1,314 | 21 | 1.60% |
| MX | 595 | 9 | 1.51% |
| IQ | 729 | 11 | 1.51% |
| DE | 2,133 | 29 | 1.36% |
| FR | 11,583 | 156 | 1.35% |
| PR | 3,899 | 52 | 1.33% |

## Conclusion
`int_message_delivery` (channel='push') joined to `dim_user_cohort.cohort_country_code` on
`user_id = external_user_id` answers the question, but **only for the ~41% of push volume with a
resolved country** — the majority (`Unknown`) can't be attributed to any country and is excluded
from the ranking, not folded into it. A country needs a **minimum delivered-volume floor**
(500 used here) to avoid the top 10 being an artifact of tiny denominators; below that floor the
ranking reorders on a handful of opens.

## Follow-ups
- The `Unknown`-country gap is the same upstream `dim_user_cohort` join issue as
  [[docs/reports/03-unknown-attribution-users]] — fixing that join would recover country for most
  of the 59% currently excluded, materially changing this ranking.
- Consider adding a `push_open_rate_by_country` mart if this becomes a recurring Power BI request,
  parameterizing the trailing window and volume floor rather than hardcoding them per ad-hoc report.
