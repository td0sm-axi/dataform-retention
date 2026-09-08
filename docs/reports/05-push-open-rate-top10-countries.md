# 05 — Top 10 countries by push notification open rate (last 7 days)

- **Date:** 2026-09-08
- **Window:** 2026-09-01 → 2026-09-07 (last 7 complete days of data; latest shard is 2026-09-07)
- **Source:** `owox-bi-439508.retention_model.int_message_delivery` (channel = 'push') ×
  `owox-bi-439508.retention_model.dim_user_cohort` (`cohort_country_code`), both EU dataset region.
- **Backed by:** [[docs/investigation/probes/24-push-open-rate-by-country]]

## Question
Which 10 countries had the highest push-notification open rate in the last week?

## Method
- Open rate = `opened_human / was_delivered` (locked definitions from blueprint B4: for push,
  the `open` event *is* the read; `send` is the delivery proxy since push has no explicit
  delivery event).
- Country comes from `dim_user_cohort.cohort_country_code`, joined on `user_id = external_user_id`
  (identity bridge validated in probe 05, ~89%+ match rate on the trading population generally).
- A **500-delivered minimum volume floor** is applied per country. Without it, the top 10 is just
  whichever tiny country (dozens of sends) got lucky with 2–3 extra opens — see probe 24 for the
  unfiltered version and why it was rejected.

## Result — top 10

| Rank | Country | Delivered | Opened | Open rate |
|---:|---|---:|---:|---:|
| 1 | CH (Switzerland) | 755 | 21 | 2.78% |
| 2 | ZA (South Africa) | 799 | 17 | 2.13% |
| 3 | ES (Spain) | 6,508 | 118 | 1.81% |
| 4 | SA (Saudi Arabia) | 1,661 | 28 | 1.69% |
| 5 | CO (Colombia) | 1,314 | 21 | 1.60% |
| 6 | MX (Mexico) | 595 | 9 | 1.51% |
| 7 | IQ (Iraq) | 729 | 11 | 1.51% |
| 8 | DE (Germany) | 2,133 | 29 | 1.36% |
| 9 | FR (France) | 11,583 | 156 | 1.35% |
| 10 | PR (Puerto Rico) | 3,899 | 52 | 1.33% |

Baseline for context: overall push open rate across all countries in the window was **1.21%**
(2,513 opened / 208,490 delivered). Every country above beats that baseline by 1.1x–2.3x.

## Caveats

- **59% of push volume has no resolved country** (123,085 of 208,490 delivered land in `Unknown`,
  with a 1.11% open rate of their own — in line with baseline). This is the known
  `dim_user_cohort` attribution-join gap documented in
  [report 03](03-unknown-attribution-users.md); it isn't push-specific. If that join were fixed,
  volume (and possibly ranking) would shift, since `Unknown` is larger than every ranked country.
- Ranking is sensitive to the volume floor. Dropping it below 500 pulls in countries like PL, VN,
  VE with rates up to 8.8%, but on denominators of 50–270 delivered — one or two opens swings
  their rank. Treat this top 10 as "highest reliable open rate," not "highest open rate overall."
- One week of data; no trend/seasonality adjustment (e.g. weekday campaign mix could differ by
  country).

## Diagram

```mermaid
flowchart LR
  push_raw["braze_currents_data.push_notification_send / _open"] --> stg["stg_braze_events"]
  stg --> int["int_message_delivery (channel = push)"]
  cohort["dim_user_cohort.cohort_country_code"] -->|"user_id = external_user_id"| joined["country-enriched push events"]
  int --> joined
  joined --> agg["GROUP BY country_code, HAVING delivered >= 500"]
  agg --> report["This report: top 10 by open_rate"]
```

## Follow-ups
- If this becomes a recurring Power BI need, promote it to a proper mart (parameterized trailing
  window + volume floor) instead of an ad-hoc query — see probe 24 follow-ups.
- Prioritize the `dim_user_cohort` attribution-join fix (probe 09 / report 03) — it's the single
  biggest lever on this report's coverage and accuracy.
