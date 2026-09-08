# 03 — Who are the "Unknown" attribution users? (refresh)

- **Date:** 2026-09-08
- **Updates:** [`../2026-07-14/03-unknown-attribution-users.md`](../2026-07-14/03-unknown-attribution-users.md) (2026-07-14). Same method, fresh counts.
- **Source:** `dim_user_cohort` × `int_message_delivery` × `int_user_deposit_state` — all `owox-bi-439508.retention_model.*`, user-grain, EU
- **Cost:** aggregate 9.68 MB · client_type 3.26 MB · Braze+deposit join 515 MB · contrast 6.72 MB — each `--dry_run`-validated first.
- **Backed by:** [[probes/25-unknown-attribution-profile-rerun-2026-09]]. Follow-up to the `Unknown/Unknown` bucket in [report 02](02-dormant-reactivation-after-email.md) (~50% of users have no acquisition attribution, probe 11).

## Question
Take the users with no acquisition attribution (`dim_user_cohort.has_attribution = FALSE`) and profile them.
Are they genuine ghosts, or did the attribution pipeline just drop known users?

## A) Whole Unknown bucket (n = 55,501)
| Signal | Users | Share |
|---|---:|---:|
| Known to Braze (in `int_message_delivery`) | 54,929 | 98.97% |
| Has a message read | 45,524 | 82.03% |
| Have traded (`first_trade_month` populated) | 55,501 | 100.0% |
| Have deposited | 47,559 | 85.69% |
| `cohort_region` populated (≠ Unknown) | 0 | 0.0% |
| `cohort_device_category` populated | 0 | 0.0% |
| `cohort_client_type` populated | 53,603 | 96.58% |
| Never traded | 0 | 0.0% |

Client_type split within the bucket:

| client_type | users | share |
|---|---:|---:|
| Direct | 28,710 | 51.73% |
| Introduced | 12,388 | 22.32% |
| Affiliate | 12,368 | 22.28% |
| Unknown | 1,898 | 3.42% |
| HybridPartner | 137 | 0.25% |

## B) Contrast — attributed users (`has_attribution = TRUE`, n = 245,957)
| Metric | Value |
|---|---:|
| Distinct `cohort_region` | 215 |
| Distinct `cohort_device_category` | 8 |
| Never traded | 174,584 (71.0%) |

The attributed population spreads across **215 regions and 8 device categories** and is **71% never-traded**
(prospects). The Unknown bucket is its mirror image: **1 region, 1 device, 0% never-traded** — every one is
a real trader.

## Read-out
Unchanged conclusion, on a larger base again: the Unknown users are **not genuine ghosts — they are known,
active traders that the attribution/profile join silently dropped.** All 55,501 have traded, 85.7% have
deposited real money, 99.0% are in Braze and 82.0% have read a message — engagement is *up* slightly on
every dimension vs July, not down. The "Unknown" label is purely an *acquisition-source* gap: when
attribution is missing, `region` and `device_category` **also** collapse to `Unknown` for 100% of the
bucket (vs 215 regions / 8 devices among attributed users), strongly implying all three fields come from
the **same upstream join that failed for this slice** — while `client_type` survives for 97%.

## What changed vs the 2026-07-14 report
- **Bucket grew ~8.4%:** 51,189 → **55,501** users (+4,312) over ~8 weeks — a similar per-week pace to the
  prior +6.2% over ~5 weeks. The gap is not closing; this is now the third consecutive refresh showing growth.
- **Engagement strengthened, not weakened:** Braze-known 98.9% → 99.0%, has-read 80.6% → 82.0%, deposited
  84.5% → 85.7%.
- **Attributed population also grew:** 215,882 → **245,957** (+13.9%), still ~71% never-traded.
- **New: distinct device categories among attributed users grew 6 → 8** — at least one new
  `cohort_device_category` value entered the dictionary since July (not yet identified — see follow-ups).
  Doesn't change the Unknown-bucket read (still 0% device-populated there).
- **Structure is identical** — same asymmetric join-failure signature (region/device drop to 0%,
  client_type survives at ~97%) confirming a persistent upstream defect, not a transient.

## What a Braze user-export *would* add (if authorized)
Unchanged from the original report — see [`../2026-07-14/03-unknown-attribution-users.md`](../2026-07-14/03-unknown-attribution-users.md)'s §"What a Braze user-export would add" for the full rationale (`/users/export/ids`, permission not verified, PII handled in-session only). Not repeated/re-verified this run.

## Follow-ups — folding into the model logic
- **Fix is upstream, not in the marts:** repair the join feeding `cohort_acq_source` / `cohort_region` /
  `cohort_device_category` in `stg_user_attribution` → `dim_user_cohort` (these ~55.5K traders exist but
  aren't matching on `user_id`). Investigate the key mismatch / coverage of `mart_attribution__user` (probe 09).
- **Interim:** treat `Unknown` acquisition as "attribution-not-joined," not "no data" — these users are
  fully addressable via lifecycle/deposit/messaging facts; don't exclude them from win-back targeting.
- **New:** identify the new `cohort_device_category` value(s) that took the attributed-population device
  count from 6 → 8 since 2026-07-14.
- **Track the bucket size over time** — it has now grown for three straight refreshes (48,219 → 51,189 →
  55,501); a standing count would quantify the join-defect bleed rate and prove out any upstream fix.
- **Optional API validation:** once `users.export.ids` is granted, sample-export ~50 ids in-session to
  confirm Braze holds country/source, quantifying the backfill opportunity (no PII to repo).
