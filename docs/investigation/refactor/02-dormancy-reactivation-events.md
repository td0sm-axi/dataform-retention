# 02-dormancy-reactivation-events — transition-detection event streams

- **Date:** 2026-06-08
- **Source:** scheduled queries → `amplitude_sync.event_became_dormant_*` and
  `amplitude_sync.event_reactivated`. **Verbatim SQL preserved in-repo:**
  [`sql/inbox/trading/dormancy_7d.sql`](../../../sql/inbox/trading/dormancy_7d.sql),
  [`sql/inbox/trading/reactivation.sql`](../../../sql/inbox/trading/reactivation.sql)
- **Backed by probes:** [[probes/03-active-users-grain]], [[probes/06-churn-boundary]]

## What they do
Both detect a **transition** by comparing two consecutive daily snapshots of `active_users_v2_*`
(today's shard `ingestion_timestamp = CURRENT_DATE()` vs yesterday's), keyed by `user_id`:
- **`dormancy_7d.sql`** — emits `User Became Dormant 7d` when `days_since_last_trade` crosses 7 (with
  bespoke Monday/weekend offset logic for the `=8` case). Sibling scripts exist for 14/30/90.
- **`reactivation.sql`** — emits `User Reactivated` when a user traded yesterday (`days_since_last_trade
  = 0`) and was previously dormant (`prev_days_since_last_trade >= 7`); buckets prior dormancy into
  `7-13 / 14-29 / 30-89 / 90+`.

## Problems
- **Snapshot-diff coupling to load timing.** Logic depends on `DATE(ingestion_timestamp) =
  CURRENT_DATE()` and `= CURRENT_DATE()-1`. A missed/late load (no shard for a day) **silently drops
  every transition** for that day — no backfill path. The Monday/weekend special-casing in
  `dormancy_7d.sql` is a symptom (two branches are even identical — copy-paste bug at lines 30-34 vs
  52-58: both fire on `days_since_last_trade = 8`).
- **Threshold drift.** Dormancy fires at exactly 7; reactivation requires prior gap ≥7; the lifecycle
  script uses ≥8 for reactivation. Three subtly different boundaries → inconsistent populations.
- **Four near-identical dormancy scripts** (7/14/30/90) duplicate the whole body — should be one
  parameterised model emitting a `dormancy_level` column.
- **No terminal churn event** — there is a `90d` dormancy event but it is treated like the others, not
  as a terminal/churn signal.

## Proposed refactor (conceptual — build iteration)
- Derive transitions from the **`mart_lifecycle_daily`** state column itself: a transition = today's
  state ≠ yesterday's state, computed with `LAG` over the daily fact (one model, all levels at once),
  instead of re-diffing raw snapshots in four+ scripts.
- Emit a single **`fact_lifecycle_transition`** (user_id, from_state, to_state, transition_date,
  dormancy_level, prior_gap_days) → reactivation and every dormancy level fall out as filtered views.
- Make it **backfill-safe**: key off the `date` column window, not "today's load exists".

## Risks
- `amplitude_sync.event_reactivated` is a **join input** to the Braze engagement SQL
  ([[refactor/03-braze-channel-engagement]]) — its schema/grain must be preserved (or that consumer
  migrated in lockstep).
- Fixing the Monday copy-paste branch and unifying thresholds will change daily event counts; parity-
  check against the historical `event_became_dormant_*` / `event_reactivated` series.
</content>
