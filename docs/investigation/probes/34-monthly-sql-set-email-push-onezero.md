# 34-monthly-sql-set-email-push-onezero — do the parameterised monthly SQL files reproduce probe 31?

- **Date:** 2026-11-10
- **Target:** `owox-bi-439508.braze_currents_data.{email_*,push_notification_*,campaign_conversion_*}`
- **Files:** `sql/reports/monthly/email_monthly.sql`, `push_monthly.sql`, `onezero_autochartist_monthly.sql`
- **Bytes / cost:** email 1.13 GB, push 25 MB, OneZero 1.23 GB (all dry-run checked, run with `--maximum_bytes_billed=3000000000`)

## Question / hypothesis
Probe 31 reconciled the Sep 2026 report from ad-hoc SQL on UTC days. Do the committed, parameterised
files (`month_start`, month M and M-1, **Europe/London** days, shard window running 5 days past month end)
give the same numbers, and does the company timezone close the ~0.5% email gap?

## SQL
See the three files under `sql/reports/monthly/`. Each declares `month_start`, derives M-1 and the
`_TABLE_SUFFIX` window, and returns one row per month with counts and rates (report denominators from probe 31).

## Result summary (Sep 2026, M) with Aug 2026 (M-1) alongside

### Email
| Metric | Report | Probe 31 (UTC) | This probe (London) | Aug (M-1) |
|---|---:|---:|---:|---:|
| Sends | 3,269,385 | 3,254,151 | 3,254,241 | 2,747,504 |
| Delivered | 3,235,815 | 3,220,852 | 3,220,946 | 2,722,123 |
| Bounced | 1,561 | 1,551 | 1,551 | 766 |
| Unique opens | 1,248,701 | 1,223,756 | 1,223,659 | 1,072,143 |
| Other opens | 987,907 | 983,160 | 983,087 | 844,900 |
| Unique clicks | 18,689 | 18,499 | 18,499 | 15,918 |
| Unsubscribes | 21,847 | 12,845 | 12,837 | 11,032 |

### Push
| Metric | Report | This probe | Aug (M-1) |
|---|---:|---:|---:|
| Sends | 1,605,655 | 1,434,097 | 1,514,846 |
| Bounced | 8,030 | 4,380 | 4,438 |
| Direct opens | 17,267 | 15,625 | 14,134 |

### OneZero × Autochartist (Sep)
Sends 99,126, delivered 98,688, unique opens 27,023, unique clicks 150. Conversions: Trading Activity Recorded 646,
Makes Any Purchase 220, User Reactivated 117, FirstDepositSucceeded 4 (Aug: 733 / 213 / 144 / 17).
`Makes Any Purchase` has no `custom_event_name`; it comes from `conversion_behavior.type`, so the file
uses `COALESCE(custom_event_name, type)`.

## Conclusion
- The files reproduce probe 31 (differences ≤ 0.01%), and conversions match the report within 0–2 events.
- **The London day boundary does not explain the email gap.** The ~0.5% shortfall in sends (and ~2% in
  unique opens) is unchanged versus UTC, so timezone is not the cause. Remaining candidates: events still
  landing after the shard window, or dashboard counting differences. The 5-day window already covers late shards.
- Unsubscribes (−41%) and push sends (−10.7%) are unchanged and still open (draft 08 open items).
- Aug (M-1) columns come for free, which gives the month-over-month deltas the report needs.

## Follow-ups
- Campaign scorecard SQL (`campaign_scorecard_monthly.sql`) is the next file in the set.
- Test `subscription_*_state_change` for the unsubscribe gap.
- Check workspace/app scope for the push send gap.
