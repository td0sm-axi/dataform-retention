# 03 — Who are the "Unknown" attribution users? (and what an API fetch would add)

- **Date:** 2026-06-09
- **Source:** `dim_user_cohort` × `int_message_delivery` × `int_activation_action` × `int_lifecycle_daily` × `int_user_trade_state` — all `owox-bi-439508.retention_model.*`, user-grain, EU
- **Cost:** ~1.28 GB total (A 0.64 GB, B 0.61 GB, checks ~0.03 GB), each `--dry_run`-validated first
- **Run by:** investigation agent (general-purpose), **BigQuery only — no external API called** (see §Why no API)
- **Context:** follow-up to the `Unknown/Unknown` bucket in [report 02](02-dormant-reactivation-after-email.md) (~50% of users have no acquisition attribution, probe 11).

## Question
Take a random sample of **Unknown-attribution** users (`dim_user_cohort.has_attribution = FALSE`) and find out who
they are. Are they genuine ghosts, or did the attribution pipeline just drop known users? What would an external
API (Braze) add?

## Why no API fetch (asked, but blocked)
The original request was to "fetch about them from an API." Not done, deliberately:
- **Verified Braze key is canvas-only** — probe 13 confirmed `canvas.list` / `canvas.details` only. User profiles
  need `/users/export/ids` (perm `users.export.ids`), **never verified** for our key; the Braze MCP is non-PII with
  no user-export tool.
- **Credential not in session** — probe 13 keeps the REST key with the requester, never in the repo.
- **Only user-level tool available is `MT5_MCP`** — a *live trading* API (`place_order`/`close_position`); off-limits
  for sampling real customers.
- **PII line** — a user-export returns email / raw identifiers / custom attributes the model deliberately excludes
  (`stg_user_attribution` / `dim_user_cohort` carry no raw PII). Writing that into the repo crosses that line.

So we answered the underlying question — *"are these users genuinely unknown?"* — from warehouse data instead.

## Steps the agent ran
1. Sample 15 random `has_attribution = FALSE` users (`ORDER BY RAND() LIMIT 15`), then join fact tables filtered to
   just those 15 ids (+ partition-bounded dates; latest snapshot for lifecycle) to keep scans cheap.
2. Profile each: first-trade month, region/device/client_type, current lifecycle, Braze message count + any read,
   trade-days, deposits, deposit USD, last traded date.
3. Aggregate the **whole** Unknown bucket: share known to Braze, share traded, share deposited, share with surviving
   region / device / client_type / first-trade-month — to separate "real ghosts" from "dropped by the join."
4. Dry-run every query; BigQuery only; `user_id` the sole identifier; no PII surfaced.

## A) 15 random Unknown users
| user_id | first_trade_mo | region | device | client_type | lifecycle | #braze | read? | trade-days | #dep | dep USD | last_traded |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 0004WRRNSEQH6 | 2025-09 | Unknown | Unknown | Unknown | Churned | 102 | yes | 83 | 1 | 0.00 | 2026-01-27 |
| 000CXNC8BPR16 | 2025-11 | Unknown | Unknown | Affiliate | Dormant_14 | 103 | yes | 34 | 2 | 1008.62 | 2026-05-20 |
| 0089Y22F0XXH6 | 2025-08 | Unknown | Unknown | Direct | Churned | 3 | no | 1 | 1 | 0.00 | 2025-08-11 |
| 008DZ5RX1SZ16 | 2025-08 | Unknown | Unknown | Affiliate | Churned | 9 | no | 11 | 1 | 0.00 | 2025-08-29 |
| 00G66SBEN5NH6 | 2025-08 | Unknown | Unknown | Direct | Dormant_14 | 27 | yes | 86 | 17 | 0.00 | 2026-05-19 |
| 00RFRM6JZ7AH8 | 2026-05 | Unknown | Unknown | Direct | Reactivated_Dormant14 | 28 | yes | 9 | 1 | 13.61 | 2026-06-08 |
| 01082TX3DDJ18 | 2026-02 | Unknown | Unknown | Introduced | Churned | 19 | no | 1 | 1 | 37.96 | 2026-02-09 |
| 010F688C8E6H6 | 2025-08 | Unknown | Unknown | Introduced | Churned | 4 | no | 42 | 14 | 0.00 | 2026-02-18 |
| 018F0121AKPH4 | 2025-05 | Unknown | Unknown | Affiliate | Churned | 3 | no | 5 | 0 | 0.00 | 2025-07-23 |
| 01G4G93JBJTH4 | 2025-10 | Unknown | Unknown | Direct | Churned | 68 | yes | 11 | 2 | 921.00 | 2025-11-04 |
| 0201Y2788C516 | 2025-06 | Unknown | Unknown | Direct | Active | 103 | yes | 219 | 2 | 525.00 | 2026-06-08 |
| 028BPBYVMN6H8 | 2026-02 | Unknown | Unknown | Affiliate | Dormant_30 | 272 | yes | 33 | 3 | 855.40 | 2026-04-21 |
| 0382AA6YBED18 | 2026-03 | Unknown | Unknown | Direct | Dormant_14 | 40 | yes | 2 | 3 | 225.00 | 2026-05-21 |
| 038F3STRR23H6 | 2025-09 | Unknown | Unknown | Introduced | Churned | 68 | yes | 16 | 1 | 1010.83 | 2025-10-29 |
| 03GEYTBVXZN14 | 2025-06 | Unknown | Unknown | Affiliate | Churned | 5 | no | 22 | 0 | 0.00 | 2025-08-12 |

All 15 have a real first-trade month, real trade activity, and a Braze footprint; `region`/`device` uniformly
`Unknown`; `client_type` mostly populated.

## B) Whole Unknown bucket (n = 48,219)
| Signal | Users | Share |
|---|---:|---:|
| Known to Braze (in int_message_delivery) | 47,627 | 98.8% |
| Have traded | 48,219 | 100.0% |
| Have deposited (deposit_cnt > 0) | 40,256 | 83.5% |
| `cohort_region` non-Unknown | 0 | 0.0% |
| `cohort_device_category` non-Unknown | 0 | 0.0% |
| `cohort_client_type` non-Unknown | 47,051 | 97.6% |
| `cohort_first_trade_month` populated | 48,219 | 100.0% |
| `cohort_first_trade_month` NULL (never-traded) | 0 | 0.0% |

Client_type split: Direct 24,215 / Affiliate 11,786 / Introduced 11,034 / Unknown 1,168 / HybridPartner 16.
Contrast (attributed users, 200,796): **212 regions, 6 device categories**, and 144,421 never traded — the Unknown
bucket has exactly **1 region, 1 device, 0 never-traded**.

## Read-out
The Unknown users are **not genuine ghosts — they are known, active traders the attribution/profile join silently
dropped.** All 48,219 have traded, 83.5% have deposited real money, 98.8% are in Braze. The "Unknown" label is purely
an *acquisition-source* gap: when attribution is missing, `region` and `device_category` also collapse to `Unknown`
for 100% of the bucket (vs 212 regions / 6 devices among attributed users) — strongly implying all three fields come
from the **same upstream join that failed for this slice**. Yet `client_type` survives for 97.6% and full
trading/deposit/Braze history is intact, so we already hold rich behavioral signal and can segment/target them today.

## What a Braze user-export *would* add (if authorized)
For the **98.8% Braze knows**, `/users/export/ids` would likely return the exact fields the warehouse is missing —
country, device/platform, language, custom attributes, and possibly the original signup/UTM source — i.e. it could
**confirm and backfill** the dropped attribution. The ~1.2% not in Braze (and any genuinely source-less users) would
remain unknown. This needs (a) the `users.export.ids` permission verified, (b) the REST key supplied in-session, and
(c) PII handled in-session only, never written to the repo.

## Follow-ups — folding into the model logic
- **Fix is upstream, not in the marts:** repair the join feeding `cohort_acq_source` / `cohort_region` /
  `cohort_device_category` in `stg_user_attribution` → `dim_user_cohort` (these ~48K traders exist in
  `mart_attribution__user` but aren't matching on `user_id`). Investigate the key mismatch / coverage of
  `mart_attribution__user` (probe 09).
- **Interim:** treat `Unknown` acquisition as "attribution-not-joined," not "no data" — these users are fully
  addressable via lifecycle/deposit/messaging facts; don't exclude them from win-back targeting.
- **Optional API validation:** once `users.export.ids` is granted, sample-export ~50 of these ids in-session to
  confirm Braze holds country/source, quantifying the backfill opportunity (no PII to repo).
