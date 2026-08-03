# 03 — Who are the "Unknown" attribution users? (refresh)

- **Date:** 2026-07-14
- **Updates:** [`../03-unknown-attribution-users.md`](../03-unknown-attribution-users.md) (2026-06-09). Same method, fresh counts; the 15-user PII-free sample is omitted this run (aggregate profile only).
- **Source:** `dim_user_cohort` × `int_message_delivery` × `int_user_deposit_state` — all `owox-bi-439508.retention_model.*`, user-grain, EU
- **Cost:** aggregate 8.6 MB · client_type 2.9 MB · Braze+deposit join 414 MB · contrast 6.0 MB — each `--dry_run`-validated first.
- **Backed by:** [[probes/18-unknown-attribution-profile-rerun]]. Follow-up to the `Unknown/Unknown` bucket in [report 02](02-dormant-reactivation-after-email.md) (~50% of users have no acquisition attribution, probe 11).

## Question
Take the users with no acquisition attribution (`dim_user_cohort.has_attribution = FALSE`) and profile them.
Are they genuine ghosts, or did the attribution pipeline just drop known users?

## A) Whole Unknown bucket (n = 51,189)
| Signal | Users | Share |
|---|---:|---:|
| Known to Braze (in `int_message_delivery`) | 50,616 | 98.88% |
| Has a message read | 41,260 | 80.60% |
| Have traded (`first_trade_month` populated) | 51,189 | 100.0% |
| Have deposited | 43,240 | 84.47% |
| `cohort_region` populated (≠ Unknown) | 0 | 0.0% |
| `cohort_device_category` populated | 0 | 0.0% |
| `cohort_client_type` populated | 49,680 | 97.05% |
| Never traded | 0 | 0.0% |

Client_type split within the bucket:

| client_type | users | share |
|---|---:|---:|
| Direct | 25,946 | 50.69% |
| Affiliate | 12,049 | 23.54% |
| Introduced | 11,630 | 22.72% |
| Unknown | 1,509 | 2.95% |
| HybridPartner | 55 | 0.11% |

## B) Contrast — attributed users (`has_attribution = TRUE`, n = 215,882)
| Metric | Value |
|---|---:|
| Distinct `cohort_region` | 212 |
| Distinct `cohort_device_category` | 6 |
| Never traded | 154,011 (71.3%) |

The attributed population spreads across **212 regions and 6 device categories** and is **71% never-traded**
(prospects). The Unknown bucket is its mirror image: **1 region, 1 device, 0% never-traded** — every one is
a real trader.

## Read-out
Unchanged conclusion, now on a larger base: the Unknown users are **not genuine ghosts — they are known,
active traders that the attribution/profile join silently dropped.** All 51,189 have traded, 84.5% have
deposited real money, 98.9% are in Braze and 80.6% have read a message. The "Unknown" label is purely an
*acquisition-source* gap: when attribution is missing, `region` and `device_category` **also** collapse to
`Unknown` for 100% of the bucket (vs 212 regions / 6 devices among attributed users), strongly implying all
three fields come from the **same upstream join that failed for this slice** — while `client_type` survives
for 97%. We already hold rich behavioural signal and can segment/target them today.

## What changed vs the 2026-06-09 report
- **Bucket grew ~6.2%:** 48,219 → **51,189** users — consistent with a month of new traders whose
  attribution didn't join. The gap is not closing.
- **Engagement steady:** Braze-known 98.8% → 98.9%; deposited 83.5% → 84.5%. New this run: **80.6% have a
  read** — these are not just reachable, they open.
- **Attributed population also grew:** 200,796 → 215,882, still ~212 regions / 6 devices, ~71% never-traded.
- **Structure is identical** — this is a persistent upstream join defect, not a transient.

## What a Braze user-export *would* add (if authorized)
For the 98.9% Braze knows, `/users/export/ids` (perm `users.export.ids`, never verified for our key — probe
13) would likely return the fields the warehouse is missing (country, device/platform, language, original
signup/UTM source) — i.e. **confirm and backfill** the dropped attribution. Needs (a) the permission
verified, (b) the REST key supplied in-session, (c) PII handled in-session only, never written to the repo.
Not done here — see the original report's §"Why no API fetch".

## Follow-ups — folding into the model logic
- **Fix is upstream, not in the marts:** repair the join feeding `cohort_acq_source` / `cohort_region` /
  `cohort_device_category` in `stg_user_attribution` → `dim_user_cohort` (these ~51K traders exist but
  aren't matching on `user_id`). Investigate the key mismatch / coverage of `mart_attribution__user` (probe 09).
- **Interim:** treat `Unknown` acquisition as "attribution-not-joined," not "no data" — these users are
  fully addressable via lifecycle/deposit/messaging facts; don't exclude them from win-back targeting.
- **Track the bucket size over time** — it grew 6.2% in ~5 weeks; a standing count would quantify the
  join-defect bleed rate and prove out any upstream fix.
- **Optional API validation:** once `users.export.ids` is granted, sample-export ~50 ids in-session to
  confirm Braze holds country/source, quantifying the backfill opportunity (no PII to repo).
