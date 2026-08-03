# 02 — Dormant customers reactivated after an email (D0–D1) (refresh)

- **Date:** 2026-07-14
- **Updates:** [`../02-dormant-reactivation-after-email.md`](../02-dormant-reactivation-after-email.md) (2026-06-09). Same locked definitions and SQL; window extended.
- **Source:** `int_lifecycle_daily` × `int_message_delivery`; acquisition cut enriched with `dim_user_cohort` — all `owox-bi-439508.retention_model.*`, user-grain, EU
- **Window:** reactivating-trade date **2026-01-01 → 2026-07-13** (was → 2026-06-08). 2026-07 is a partial month.
- **Cost:** ~1.19 GB per base query, ~1.20 GB for the acquisition cut — each `--dry_run`-validated first.
- **Backed by:** [[probes/17-dormant-reactivation-email-d0d1]]. See [reading guide](../../03-reading-the-agent-marts.md), [Weekly Movers refresh](01-weekly-movers-4-week-performance.md).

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
**12,547 distinct customers** had a previously-dormant reactivation that co-occurred with a read email in
the D0–D1 window, across **16,643 reactivation events** — **19.77% of all 84,178 reactivation events** and
**30.87% of all 40,646 reactivated users**. Roughly **1 in 5 comeback trades** had the user read an email
on the trade day or the day before. The ratios are stable vs the June refresh (19.6% / 29.5%).

### Monthly — total vs email-attributed (D0–D1)
| Month (comeback trade) | Total events | Email-attributed | % |
|---|---:|---:|---:|
| 2026-01 | 10,386 | 1,794 | 17.3% |
| 2026-02 | 9,777 | 2,600 | 26.6% |
| 2026-03 | 14,509 | 3,315 | 22.8% |
| 2026-04 | 14,270 | 2,488 | 17.4% |
| 2026-05 | 13,338 | 2,215 | 16.6% |
| 2026-06 | 15,601 | 2,917 | 18.7% |
| 2026-07 (partial) | 6,297 | 1,314 | 20.9% |
| **Total** | **84,178** | **16,643** | **19.8%** |

June is now complete (15,601 events, the highest full month in the window — 18.7% email-attributed) and
July is running at 20.9% on a partial month. The Jan–May figures are unchanged from the prior run (same
window, same data), confirming the model is stable and reproducible.

### By dormancy depth before the comeback
| Depth | Gap | Total | Email-attributed | % |
|---|---|---:|---:|---:|
| Reactivated_Dormant7 | 8–14d | 37,339 | 6,788 | 18.2% |
| Reactivated_Dormant14 | 15–30d | 25,123 | 4,697 | 18.7% |
| Reactivated_Dormant30 | 31–90d | 16,132 | 3,403 | 21.1% |
| Reactivated_Dormant90 | >90d | 5,584 | 1,755 | **31.4%** |

The depth signal holds: **deepest-dormant comebacks (>90d) are the most email-associated** (31.4% vs ~18%
shallow). Long-gone users appear to need a nudge to return — the clearest case for standing win-back email.

### Sensitivity — window width
Widening attribution from D0–D1 to a 7-day pre-window roughly doubles the count:
**16,643 (19.8%) → 32,281 (38.4%)**. The metric is highly window-sensitive, so D0–D1 stays the conservative anchor.

## By acquisition source × medium
Top 15 by email-attributed events. `%` = email-attributed ÷ total reactivations for that channel.

| Source | Medium | Total reacts | Email-attr (D0–D1) | Rate % |
|---|---|---:|---:|---:|
| **Unknown** | **Unknown** | 42,769 | 8,765 | 20.5 |
| partner | partner | 16,880 | 3,136 | 18.6 |
| affiliates | affiliates | 11,898 | 2,170 | 18.2 |
| google | organic | 5,320 | 1,114 | 20.9 |
| google | cpc | 4,067 | 810 | 19.9 |
| vimarkets | vimarkets | 1,129 | 169 | 15.0 |
| facebook | paid_social | 510 | 113 | 22.2 |
| bing | organic | 434 | 94 | 21.7 |
| ktasmc.com | referral | 152 | 44 | 29.0 |
| braze_email | email | 142 | 39 | 27.5 |
| facebook | paid-social | 59 | 18 | 30.5 |
| yahoo | organic | 77 | 17 | 22.1 |
| kaspertradingacademie.com | referral | 86 | 14 | 16.3 |
| bing | cpc | 72 | 13 | 18.1 |
| chatgpt.com | Unknown | 33 | 13 | 39.4 |

- **Intent/email-acquired channels over-index:** `google/organic` (20.9%), `bing/organic` (21.7%),
  `facebook/paid_social` (22.2%), `braze_email/email` (27.5%) sit above the 19.8% baseline — search-intent
  and email-acquired users are more responsive to a follow-up email before reactivating.
- **Affiliate/partner under-index:** `partner` (18.6%) and `affiliates` (18.2%, ~29K events combined)
  reactivate but less often off an email; `vimarkets` (own brand) lowest at 15.0%.
- The `Unknown/Unknown` bucket (42,769 = 51% of all reactivations) over-indexes slightly at 20.5% — the
  ~50% attribution gap (probe 11), not a real channel. See [report 03](03-unknown-attribution-users.md).
- **Data-quality flag:** `facebook` appears under both `paid_social` and `paid-social` — an upstream
  label-normalisation gap worth fixing so the channel isn't split across two rows.

## Caveats
- **Association, not causation — no holdout/control exists** ([[probes/12-holdout-control-existence]],
  [[recommendations/01-enable-braze-holdouts]]). A read email in the D0–D1 window before a comeback trade is
  temporal co-occurrence, not proof of cause.
- **Email floor 2026-01-01** — reactivations before that can't be email-attributed (Braze shards floored
  earlier); the window is restricted to match coverage.
- **2026-07 is partial** (window ends 2026-07-13; today 2026-07-14).
- `was_read` = human open or click; Apple-MPP machine opens excluded.
- **~50% attribution coverage** (probe 11): the `Unknown/Unknown` acquisition row (42,769) is the largest
  bucket — kept visible, not dropped.

## Follow-ups — folding into the model logic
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
