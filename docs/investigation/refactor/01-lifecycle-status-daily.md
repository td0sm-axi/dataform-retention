# 01-lifecycle-status-daily — daily lifecycle state machine

- **Date:** 2026-06-08
- **Source:** scheduled query → `retention_analytics.client_lifecycle_status_daily` (25.9M rows).
  **Verbatim SQL preserved in-repo:** [`sql/inbox/trading/lifecycle_status_daily.sql`](../../../sql/inbox/trading/lifecycle_status_daily.sql)
- **Backed by probes:** [[probes/02-source-inventory]], [[probes/03-active-users-grain]], [[probes/06-churn-boundary]]

## What it does
Daily incremental build of a per-user lifecycle snapshot. CTE chain:
1. `user_country` / `user_country_region` — latest `country_code` per user from `attributes_v2_*`
   (`QUALIFY ROW_NUMBER` on `_TABLE_SUFFIX`), joined to `country_code_region_mapping`.
2. `actual_first_trade` + `ntc_events` → `reconciled_first_trades` — first trade = `LEAST(first
   active_users trade, NTC event date)`; carries `client_type`, `first_traded_platform`
   (`Swan`→`ATP`).
3. `last_trades` — max `last_traded_date` per user.
4. `validated_users` — drops rows where `last < first` or nulls (data-quality gate).
5. `trading_activity` — distinct trading days in last 7d / 30d / lifetime.
6. `ntc_window_activity`, `trade_gaps` (LAG), `reactivations`, `reactivation_counts`,
   `reactivation_window_activity` — NTC engagement and reactivation depth/recency.
7. Final `CASE` assigns `current_status` ∈ {NTC, Active, Reactivated_Dormant{7,14,30}, Dormant_7,
   Dormant_14, Dormant_30, Dormant_90, Unknown}; plus flags (`is_ntc`, `is_engaged_ntc`,
   `is_reactivated`…), `ntc_outcome`, `activity_level_30d`, `snapshot_date`.

## Problems
- **Repeated full-wildcard scans of `active_users_v2_*`.** `trading_activity`, `ntc_window_activity`,
  `trade_gaps`, `reactivation_window_activity`, `actual_first_trade`, `last_trades` each scan the whole
  table family with no `_TABLE_SUFFIX` bound → the same 50.9M rows read 6+ times per run.
- **"Daily incremental" in the header is misleading** — it recomputes lifetime aggregates from full
  history every run; there is no incremental state.
- **Two states named `Dormant_90`/`Dormant_30` but the kickoff terminal state is `Churned (90+)`** —
  the script never emits a terminal "Churned"; everything ≥90d is `Dormant_90`. No `at-risk-funded`
  concept (deposits are not joined at all).
- **`COALESCE(trades_during_ntc, 1)` and `total_lifetime_trades, 1`** silently invent a trade for
  users with none — distorts NTC-engagement and activity counts.
- **Grain coupling:** geography via `attributes_v2` latest-wins is recomputed inline; no shared
  dimension. `client_type` is glued onto the first-trade CTE.
- **Reactivation logic duplicated** here and in [`reactivation.sql`](02-dormancy-reactivation-events.md)
  with *different* definitions (gap≥8 here vs gap≥7 there) → divergent numbers.

## Proposed refactor (conceptual — build iteration)
- **stg_active_users** (incremental, partition by `date`, pin shard window) → the single daily
  user-snapshot read. **stg_ntc**, **stg_attributes** (latest country), **stg_deposits**.
- **int_user_trade_state** — one pass computing first/last trade, recency, rolling 7/30d trade days,
  inter-trade gaps (windowed once, reused).
- **int_user_deposit_state** — last deposit date, funded flag (for at-risk-funded).
- **mart_lifecycle_daily** — the state machine as a single documented `CASE`, with an explicit
  **`Churned` terminal (≥90d)** and an **`at_risk_funded` flag** layered on top. Align the dormant
  ladder and reactivation thresholds to the locked definitions (blueprint §lifecycle).
- Replace `COALESCE(...,1)` with honest `0`/`NULL` handling.

## Risks
- Power BI reads `client_lifecycle_status_daily` today; renaming `Dormant_90`→`Churned` and fixing the
  invented-trade COALESCE will **shift published counts**. Define a parity check (old vs new status
  distribution by snapshot_date) before cutover.
- Reconciling the two reactivation definitions will move reactivation counts — expected and desired,
  but must be communicated.
</content>
