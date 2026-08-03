# Reports refresh — 2026-07-14

Refreshed cut of the four [`docs/reports/`](../) reports, re-run against the live model (marts fresh
through **2026-07-13**). Same locked definitions, catalog metrics, and SQL as the originals — only the
windows advanced. Each report links its originating probe under [`docs/investigation/probes/`](../../investigation/probes/).

| # | Report | Window | Probe | Headline change vs prior run |
|---|---|---|---|---|
| 01 | [Weekly Market Movers — 4-week email performance](01-weekly-movers-4-week-performance.md) | last 4 shipped weeks, 2026-06-15 → 07-06 | [16](../../investigation/probes/16-weekly-movers-mart-last4-weeks.md) | Segmentation now mature & stable: ~3–3.7× trade lift vs blast, four weeks running. Unsub% trending down. |
| 02 | [Dormant reactivation after an email (D0–D1)](02-dormant-reactivation-after-email.md) | 2026-01-01 → 07-13 | [17](../../investigation/probes/17-dormant-reactivation-email-d0d1.md) | 19.8% of 84,178 reactivations are email-attributed (stable). Depth signal holds: >90d dormant = 31.4%. |
| 03 | [Who are the "Unknown" attribution users?](03-unknown-attribution-users.md) | current snapshot | [18](../../investigation/probes/18-unknown-attribution-profile-rerun.md) | Bucket grew 48,219 → 51,189 (+6.2%). Still attribution-join drops, not ghosts (98.9% in Braze). |
| 04 | [Canvas results — drop-off & holdout lift](04-canvas-results.md) | all-time / March-2026 holdouts | [19](../../investigation/probes/19-canvas-results-rerun-2026-07.md) | 538 canvases now. **No new holdout** — incrementality still just the 3 March Spot Crypto canvases. |

## Cross-cutting themes (unchanged, now reconfirmed on fresh data)
- **Segmentation is the conversion lever.** The broad blast is a flat reach vehicle (6.2% D0–D1 trade every
  week); the targeted segment layer carries the yield (19–23%).
- **No holdouts = no causal lift, anywhere.** Reports 01, 02, and 04 all carry the "attributed, not
  incremental" caveat. The single historical holdout (March Spot Crypto) shows ~no lift. Standing holdouts
  remain the top process recommendation ([[recommendations/01-enable-braze-holdouts]]).
- **The ~50% attribution gap is an upstream join defect, not missing data** (report 03) — and it is still
  growing. Fixing the `stg_user_attribution → dim_user_cohort` join would sharpen every cohort cut.
