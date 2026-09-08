# 27-dormant-reactivation-email-d0d1-rerun-2026-09 — Dormant customers reactivated after an email (D0-D1)

- **Date:** 2026-09-08
- **Target:** `owox-bi-439508.retention_model.int_lifecycle_daily`, `owox-bi-439508.retention_model.int_message_delivery`, `owox-bi-439508.retention_model.dim_user_cohort`
- **Bytes / cost:** headline query 1,577,782,514 bytes (~1.58 GB), dry-run-confirmed before running. Monthly / depth /
  acquisition cuts share the same base CTEs (same magnitude, not separately dry-run — same cost profile as the headline).
- **Window:** `win_lo = '2026-01-01'`, `win_hi = '2026-09-07'` (previous run ended `win_hi = '2026-07-13'`; extended here). 2026-09 is a partial month (through the 7th).

## Question / hypothesis
Re-run the dormant-reactivation-after-email report against fresh data: how many reactivation events/users
fall in the window, what share are email-attributed (D0-D1), and does the pattern by month / dormancy depth /
acquisition source still hold?

## SQL
Same locked SQL as [16-weekly-movers-mart-last4-weeks](16-weekly-movers-mart-last4-weeks.md)'s sibling
probe [17-dormant-reactivation-email-d0d1](17-dormant-reactivation-email-d0d1.md) — only `win_lo`/`win_hi`
literals changed (`2026-01-01` → `2026-09-07`); CTEs (`daily`, `react`, `email_reads`, `attributed`,
`enriched`) and all four final SELECTs (headline, monthly, depth, acquisition) are unchanged.

## Result summary

### Headline (window 2026-01-01 to 2026-09-07)
| Metric | Value |
|---|---|
| Reactivation events | 111,436 |
| Reactivated users (distinct) | 48,135 |
| Email D0-D1 events | 20,834 (18.70% of events) |
| Email D0-D1 users (distinct) | 15,002 (31.17% of reactivated users) |
| Email 7d events (sensitivity) | 40,794 (36.61% of events) |

### Monthly (2026-09 is a partial month, through the 7th)
| Month | Total events | Email D0-D1 events | Email % |
|---|---|---|---|
| 2026-01 | 10,386 | 1,794 | 17.27% |
| 2026-02 | 9,777 | 2,601 | 26.60% |
| 2026-03 | 14,509 | 3,315 | 22.85% |
| 2026-04 | 14,270 | 2,488 | 17.44% |
| 2026-05 | 13,338 | 2,215 | 16.61% |
| 2026-06 | 15,601 | 2,918 | 18.70% |
| 2026-07 | 15,188 | 2,732 | 17.99% |
| 2026-08 | 14,758 | 2,161 | 14.64% |
| 2026-09 (partial) | 3,609 | 610 | 16.90% |

Jan–Jun figures are byte-for-byte unchanged from the 2026-07-14 run (same window, same data — model
reproducible). July is now a complete month (15,188 events, 17.99%). August is a full month and the
**lowest email-attribution share in the series (14.64%)**.

### By dormancy depth
| Depth | Band | Total | Email D0-D1 events | Email % |
|---|---|---|---|---|
| 7 | 8-14 days | 48,502 | 8,262 | 17.03% |
| 14 | 15-30 days | 32,617 | 5,832 | 17.88% |
| 30 | 31-90 days | 21,929 | 4,375 | 19.95% |
| 90 | >90 days | 8,388 | 2,365 | 28.20% |

### By acquisition source × medium (top 15 by email events)
| Acq source | Acq medium | Total | Email D0-D1 events | Email % |
|---|---|---|---|---|
| Unknown | Unknown | 55,824 | 10,874 | 19.48% |
| partner | partner | 23,438 | 4,141 | 17.67% |
| affiliates | affiliates | 15,303 | 2,627 | 17.17% |
| google | organic | 7,080 | 1,381 | 19.51% |
| google | cpc | 5,447 | 1,008 | 18.51% |
| vimarkets | vimarkets | 1,520 | 218 | 14.34% |
| facebook | paid_social | 681 | 142 | 20.85% |
| bing | organic | 588 | 116 | 19.73% |
| ktasmc.com | referral | 200 | 53 | 26.50% |
| braze_email | email | 179 | 45 | 25.14% |
| facebook | paid-social | 81 | 23 | 28.40% |
| yahoo | organic | 100 | 22 | 22.00% |
| bing | cpc | 100 | 21 | 21.00% |
| chatgpt.com | Unknown | 47 | 16 | 34.04% |
| kaspertradingacademie.com | referral | 108 | 15 | 13.89% |

## Conclusion
Over 2026-01-01 to 2026-09-07 there were 111,436 dormant-reactivation events across 48,135 distinct users
— up from 84,178 events / 40,646 users at the 2026-07-14 cut (+32% events over ~8 more weeks of data, as
expected from a widened window). 18.70% of events (20,834) are email D0-D1 attributed, a touch softer than
the 19.77% seen on 2026-07-14 but in the same band the metric has held all year. The dormancy-depth signal
holds: >90d comebacks are still the most email-associated (28.20% vs ~17–20% shallower), though the premium
has narrowed slightly from 31.4%/~18% in July. Acquisition-cut shape is unchanged — `Unknown/Unknown`
remains the largest bucket (55,824 = 50.1% of all events, essentially unchanged in share vs 50.8% in July)
and email-attribution % across source/medium stays in the same 14–34% band as prior runs. 2026-09 is
partial (through the 7th).

## Follow-ups
- Same as [17-dormant-reactivation-email-d0d1](17-dormant-reactivation-email-d0d1.md) — no holdout exists
  ([[../../recommendations/01-enable-braze-holdouts]]), acquisition-join gap persists (see probe 25 /
  report 03 rerun), `paid_social`/`paid-social` label split still unfixed.
- **August's email-attribution share (14.64%) is the lowest month in the whole 2026-01→09 series** — worth
  watching next refresh to see if it is a one-month dip or the start of a trend.
