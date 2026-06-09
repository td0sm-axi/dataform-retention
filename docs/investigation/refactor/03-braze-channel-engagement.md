# 03-braze-channel-engagement — per-channel engagement funnels (email / push / in-app)

- **Date:** 2026-06-08
- **Source:** scheduled queries → `retention_analytics.{email,push,in_app}_campaign_performance`.
  **Verbatim SQL preserved in-repo:**
  [`sql/inbox/braze_currents/email_engagement_metrics.sql`](../../../sql/inbox/braze_currents/email_engagement_metrics.sql),
  [`push_engagement_metrics.sql`](../../../sql/inbox/braze_currents/push_engagement_metrics.sql),
  [`in_app_message_engagement.sql`](../../../sql/inbox/braze_currents/in_app_message_engagement.sql)
- **Backed by probes:** [[probes/01-braze-currents-inventory]], [[probes/05-join-coverage]], [[probes/07-campaign-canvas-split]]

## What they do
Each script: UNION the channel's event tables into one stream → pivot to one row per
`message_id × user` (`message_id = COALESCE(campaign_id, canvas_id)`) with funnel flags
(sent/delivered/opened/clicked/…) and first-event timestamps → enrich with **conversion attribution**
by joining `amplitude_sync.event_reactivated`, `CRM_Data.revenue_v2_2025*`, and `active_users_v2`
trading activity within a window → aggregate to `reporting_date × message × (platform)`.
- **Email** adds `machine_open` (Apple MPP) handling → total / human / machine opens.
- Attribution windows differ by channel: **email = 2 days, push = 4 hours, in-app = same-day.**

## Problems
- **Inconsistent attribution windows** (2d / 4h / same-day) across channels → funnels are not
  comparable; the kickoff wants a single **D0-D1** action window for the activation KPI.
- **Action = reactivation/revenue only.** None of the three measures the kickoff's **two parallel
  actions (trade *and* deposit)**; deposits (`payv2.deposit_succeeded`) are never joined. "Trade" is
  proxied indirectly via `event_reactivated` (returns only) + `active_users_v2` activity, not a clean
  first-trade/any-trade action.
- **Massive metric sprawl & duplication.** The email script computes ~3 parallel attribution families
  (send / any-open / human-open) × (reactivation / revenue / trading) → hundreds of columns, much of
  it copy-pasted per channel. Hard to maintain; logic drifts between channels.
- **Cost / scans.** The email script reads `*_*` event tables with a **`DATE(TIMESTAMP_SECONDS(time))`
  filter, not `_TABLE_SUFFIX`** → scans all 207 shards every run (the probe-note cost rule is
  violated). Push/in-app correctly pin `_TABLE_SUFFIX` but only process **one day** → no backfill.
- **Mixed grain in output.** Email aggregates by `reporting_date = DATE(send_time)` while push/in-app
  use `reporting_date = CURRENT_DATE()-1` → email and push "reporting_date" mean different things.
- **`canvas_step_id` carried in push/in-app but unused** — journey data thrown away (see
  [[probes/08-canvas-journey]]).

## Proposed refactor (conceptual — build iteration)
- **stg_braze_events** — one normalised per-channel event stream (`user_id`, `external_user_id`,
  `message_id`, `message_type`, `channel`, `event_type`, `event_ts`, `machine_open`, canvas step keys),
  incremental on `_TABLE_SUFFIX`.
- **int_message_delivery** — one row per `user × message`, funnel flags + first-event timestamps
  (the shared pivot, written once, reused by all channels).
- **int_activation_action** — user-level **trade** action (first/any trade from `active_users_v2`) and
  **deposit** action (from `payv2.deposit_succeeded`), each with an event timestamp.
- **mart_engagement_funnel** — join delivery → action on a **single, consistent D0-D1 window**, output
  the two parallel funnels (action=trade, action=deposit) at `message × period` grain. Keep human-open
  vs machine-open as a flag, not a tripled metric set.
- Pull canvas journey into its own **mart_canvas_journey** from `canvas_step_progression`.

## Risks
- `retention_analytics.{email,push,in_app}_campaign_performance` feed existing dashboards; column
  rationalisation will break those reports → map old→new columns and parity-check headline rates
  (delivery/open/click) per `reporting_date`.
- Standardising the attribution window will **change conversion numbers** (esp. push 4h→D1, email
  2d→D1) — expected; flag to stakeholders and show before/after.
- Depends on `amplitude_sync.event_reactivated` grain (see [[refactor/02-dormancy-reactivation-events]]).
</content>
