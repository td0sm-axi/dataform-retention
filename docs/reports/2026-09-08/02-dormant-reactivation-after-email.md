# 02 — Dormant customers reactivated after an email (D0–D1) (refresh)

- **Date:** 2026-09-08
- **Updates:** [`../2026-07-14/02-dormant-reactivation-after-email.md`](../2026-07-14/02-dormant-reactivation-after-email.md) (2026-07-14). Same locked definitions and SQL; window extended.
- **Source:** `int_lifecycle_daily` × `int_message_delivery`; acquisition cut enriched with `dim_user_cohort` — all `owox-bi-439508.retention_model.*`, user-grain, EU
- **Window:** reactivating-trade date **2026-01-01 → 2026-09-07** (was → 2026-07-13). 2026-09 is a partial month.
- **Cost:** headline ~1.58 GB, dry-run-validated first; monthly/depth/acquisition cuts share the same base CTEs (same order of magnitude).
- **Backed by:** [[probes/27-dormant-reactivation-email-d0d1-rerun-2026-09]]. See [reading guide](../../03-reading-the-agent-marts.md), [Weekly Movers refresh](01-weekly-movers-4-week-performance.md).

## Question
How many previously-dormant customers got **reactivated after an email** — read an email, then made their
reactivating (comeback) trade within the locked D0–D1 window — and what share of all reactivations is that?

## Definitions (locked — blueprint B4 / `includes/lifecycle.js`)
- **Reactivation event:** onset of a `Reactivated_*` status in `int_lifecycle_daily` (LAG over user×day:
  status `LIKE 'Reactivated%'` while the previous day's status is **not** `Reactivated%`). The
  **reactivating trade date** = that row's `last_traded_date`. Suffix = dormancy depth before the comeback:
  `7` = 8–14d gap, `14` = 15–30d, `30` = 31–90d, `90` = >90d.
- **"After email" (D0–D1, locked):** credited if the user read an email (`channel='email'`, `was_read`,
  human open **or** click) with the reactivating trade on the read day or the next day.

## Result
**15,002 distinct customers** had a previously-dormant reactivation that co-occurred with a read email in
the D0–D1 window, across **20,834 reactivation events** — **18.70% of all 111,436 reactivation events** and
**31.17% of all 48,135 reactivated users**. Both ratios remain in the same band the metric has held all
year (19.77% / 30.87% on 2026-07-14).

### Monthly — total vs email-attributed (D0–D1)
| Month (comeback trade) | Total events | Email-attributed | % |
|---|---:|---:|---:|
| 2026-01 | 10,386 | 1,794 | 17.3% |
| 2026-02 | 9,777 | 2,601 | 26.6% |
| 2026-03 | 14,509 | 3,315 | 22.8% |
| 2026-04 | 14,270 | 2,488 | 17.4% |
| 2026-05 | 13,338 | 2,215 | 16.6% |
| 2026-06 | 15,601 | 2,918 | 18.7% |
| 2026-07 | 15,188 | 2,732 | 18.0% |
| 2026-08 | 14,758 | 2,161 | 14.6% |
| 2026-09 (partial) | 3,609 | 610 | 16.9% |
| **Total** | **111,436** | **20,834** | **18.7%** |

Jan–Jun figures are unchanged from the prior run (byte-for-byte identical). July is now complete (15,188
events, 18.0%). **August is the lowest full month in the whole series at 14.6% email-attributed** — worth
watching whether this is a one-off dip or the start of a downward trend, alongside the segmentation drop in
[report 01](01-weekly-movers-4-week-performance.md).

### By dormancy depth before the comeback
| Depth | Gap | Total | Email-attributed | % |
|---|---|---:|---:|---:|
| Reactivated_Dormant7 | 8–14d | 48,502 | 8,262 | 17.0% |
| Reactivated_Dormant14 | 15–30d | 32,617 | 5,832 | 17.9% |
| Reactivated_Dormant30 | 31–90d | 21,929 | 4,375 | 20.0% |
| Reactivated_Dormant90 | >90d | 8,388 | 2,365 | **28.2%** |

The depth signal holds: **deepest-dormant comebacks (>90d) are still the most email-associated** (28.2% vs
~17–20% shallower), though the premium has narrowed slightly from July (31.4% vs ~18%).

## By acquisition source × medium
Top 15 by email-attributed events. `%` = email-attributed ÷ total reactivations for that channel.

| Source | Medium | Total reacts | Email-attr (D0–D1) | Rate % |
|---|---|---:|---:|---:|
| **Unknown** | **Unknown** | 55,824 | 10,874 | 19.5 |
| partner | partner | 23,438 | 4,141 | 17.7 |
| affiliates | affiliates | 15,303 | 2,627 | 17.2 |
| google | organic | 7,080 | 1,381 | 19.5 |
| google | cpc | 5,447 | 1,008 | 18.5 |
| vimarkets | vimarkets | 1,520 | 218 | 14.3 |
| facebook | paid_social | 681 | 142 | 20.9 |
| bing | organic | 588 | 116 | 19.7 |
| ktasmc.com | referral | 200 | 53 | 26.5 |
| braze_email | email | 179 | 45 | 25.1 |
| facebook | paid-social | 81 | 23 | 28.4 |
| yahoo | organic | 100 | 22 | 22.0 |
| bing | cpc | 100 | 21 | 21.0 |
| chatgpt.com | Unknown | 47 | 16 | 34.0 |
| kaspertradingacademie.com | referral | 108 | 15 | 13.9 |

- Shape is unchanged from July: intent/email-acquired channels over-index (`facebook/paid_social` 20.9%,
  `braze_email/email` 25.1%), affiliate/partner under-index (17.2–17.7%), `vimarkets` lowest at 14.3%.
- The `Unknown/Unknown` bucket (55,824 = **50.1%** of all reactivations, essentially flat vs 50.8% in July)
  over-indexes slightly at 19.5% — the ~50% attribution gap (see [report 03](03-unknown-attribution-users.md)),
  not a real channel.
- **Data-quality flag persists:** `facebook` still splits across `paid_social` and `paid-social` — the
  upstream label-normalisation gap flagged in every prior run is still unfixed.

## Caveats
- **Association, not causation — no holdout/control exists** ([[probes/12-holdout-control-existence]],
  [[recommendations/01-enable-braze-holdouts]]). A read email in the D0–D1 window before a comeback trade is
  temporal co-occurrence, not proof of cause.
- **Email floor 2026-01-01** — reactivations before that can't be email-attributed (Braze shards floored
  earlier); the window is restricted to match coverage.
- **2026-09 is partial** (window ends 2026-09-07; today 2026-09-08).
- `was_read` = human open or click; Apple-MPP machine opens excluded.
- **~50% attribution coverage** (probe 11 / report 03): the `Unknown/Unknown` acquisition row (55,824) is
  the largest bucket — kept visible, not dropped.

## Follow-ups — folding into the model logic
- **Watch August's dip (14.6%)** against September as it completes — is this noise, or does it correlate
  with the segmentation collapse in [report 01](01-weekly-movers-4-week-performance.md)?
- **New mart candidate:** an `agent_reactivation_attribution` mart storing, per period × cohort,
  `reactivated_in_period_cnt` split by `email_attributed_d0d1` — additive counts only, rate computed
  downstream. Lets Power BI trend "email-after reactivations" without a user-grain query.
- **Generalise the attribution window** as a tunable (`vars.reactivationAttributionDays`, default 1 = D0–D1)
  given the strong window sensitivity; report D0–D1 as headline and a wider window as context.
- **Per-program credit:** join the email read to `message_name` (Weekly Movers vs win-back canvases) to see
  *which* programs sit before reactivations.
- **Fix the `paid_social`/`paid-social` label split** upstream in `stg_user_attribution`.
- **Incrementality:** the only honest version needs a holdout per win-back send
  ([[recommendations/01-enable-braze-holdouts]]); until then keep the "attributed, not incremental" label.
