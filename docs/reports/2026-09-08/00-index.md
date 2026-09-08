# Reports refresh — 2026-09-08

Refreshed cut of the four [`docs/reports/`](../) reports, re-run against the live model (marts fresh
through **2026-09-07**). Same locked definitions, catalog metrics, and SQL as the originals and the
2026-07-14 refresh — only the windows advanced. Each report links its originating probe under
[`docs/investigation/probes/`](../../investigation/probes/).

| # | Report | Window | Probe | Headline change vs prior run |
|---|---|---|---|---|
| 01 | [Weekly Market Movers — 4-week email performance](01-weekly-movers-4-week-performance.md) | last 4 shipped weeks, 2026-08-10 → 08-31 | [23](../../investigation/probes/23-weekly-movers-mart-rerun-2026-09.md) | **Segmentation lift has collapsed**: 3–3.7× trade / 2.2× deposit lift (stable since June) is now 0.95–1.26× / 1.01–1.75×; one week segment trade% is below blast. Not yet diagnosed. |
| 02 | [Dormant reactivation after an email (D0–D1)](02-dormant-reactivation-after-email.md) | 2026-01-01 → 09-07 | [27](../../investigation/probes/27-dormant-reactivation-email-d0d1-rerun-2026-09.md) | 18.7% of 111,436 reactivations are email-attributed (stable band). August is the lowest full month yet (14.6%) — watch alongside report 01. |
| 03 | [Who are the "Unknown" attribution users?](03-unknown-attribution-users.md) | current snapshot | [25](../../investigation/probes/25-unknown-attribution-profile-rerun-2026-09.md) | Bucket grew 51,189 → **55,501** (+8.4% vs July). Still attribution-join drops, not ghosts (99.0% in Braze); engagement up on every dimension. |
| 04 | [Canvas results — drop-off & holdout lift](04-canvas-results.md) | all-time / March-2026 holdouts | [26](../../investigation/probes/26-canvas-results-rerun-2026-09.md) | 722 canvases now (was 538). **No new holdout** — incrementality still just the 3 March Spot Crypto canvases, unchanged for 6 months. |

## Cross-cutting themes
- **New this refresh — the segmentation conversion lever weakened sharply.** Since June, reports 01's
  headline finding has been "segmentation is the whole story" (3–3.7× trade lift). That lift has now
  compressed to near-parity (0.95–1.26×), with segment *delivered volume* also shrinking ~40–60%. No cause
  was probed — this is the single most important thing to investigate before the next refresh, and it may
  connect to report 02's softest-yet August email-attribution rate (14.6%).
- **No holdouts = no causal lift, anywhere.** Reports 01, 02, and 04 all still carry the "attributed, not
  incremental" caveat. The single historical holdout (March Spot Crypto) still shows ~no lift, unchanged
  for 6 months. Standing holdouts remain the top process recommendation
  ([[recommendations/01-enable-braze-holdouts]]).
- **The ~50% attribution gap is an upstream join defect, not missing data** (report 03) — and it keeps
  growing (three consecutive refreshes: 48,219 → 51,189 → 55,501). Fixing the
  `stg_user_attribution → dim_user_cohort` join would sharpen every cohort cut, including reports 01 and 02.

## Open items carried from the last refresh
- Uncommitted local change (not covered by this refresh's live data): `definitions/marts/agent_message_performance.sqlx`
  and `workflow_settings.yaml` add an `emailStartDate` floor (default 2026-01-01) to drop a Braze
  shard-floor truncation transient from the email funnel. All windows in this refresh already start at or
  after 2026-01-01, so it does not affect these numbers either way; flagging so it isn't lost before the
  next handover health check ([[probes/20-handover-health-snapshot]]).
