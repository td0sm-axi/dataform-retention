# 02-lifecycle-model — lifecycle states, churn boundary, and churn-rate definition

- **Status:** final
- **Date:** 2026-06-08
- **Backed by probes:** [[probes/03-active-users-grain]], [[probes/06-churn-boundary]]
- **Refactor context:** [[refactor/01-lifecycle-status-daily]], [[refactor/02-dormancy-reactivation-events]]

## Purpose
Lock the lifecycle definitions (active/dormant/churned/reactivated/NTC), validate the churn boundary
against real data, and state the churn- and reactivation-rate formulas.

## Questions
- Are the proposed lifecycle thresholds defensible against the data?
- Where is the churn boundary?
- How do we define churn rate and reactivation rate, and at what grain?

## Findings
- The lifecycle is driven by **days since last trade**, computed on the daily `active_users_v2`
  snapshot (one row/user/day). [[probes/03-active-users-grain]]
- **Validated definitions** (cohort key `user_id`, daily grain):
  - **NTC** — within 7 days of first trade (`first_trade = LEAST(first active-users trade, NTC event)`).
  - **Active** — last trade ≤ 7 days.
  - **Dormant ladder** — `Dormant_7` (8-14), `Dormant_14` (15-30), `Dormant_30` (31-90).
  - **Churned (terminal)** — ≥ 90 days no trade. **Supported by the data:** 95% of realised
    reactivations occur within 90 days; returns collapse beyond it. [[probes/06-churn-boundary]]
  - **Reactivated** — traded again after dormant/churned; carry dormancy depth at reactivation.
  - **At-risk funded (flag, not a state)** — ≥90d no trade **but** a recent deposit
    (`payv2.deposit_succeeded`) → still-funded, win-back candidate, distinct from cold churn.
- The legacy script never emits a terminal "Churned" (everything ≥90d is `Dormant_90`) and ignores
  deposits → the refactor adds the terminal state + funded flag. [[refactor/01-lifecycle-status-daily]]
- **Churn-rate formula** (cohort key `user_id`, period grain = month, tunable):
  `churn_rate(p) = churned_during_p / active_at_start_of_p`, where *churned during p* = users whose
  state crossed into `Churned` in period *p*. **Reactivation rate**:
  `reactivation_rate(p) = reactivated_during_p / (dormant_or_churned_at_start_of_p)`.

## Diagram — lifecycle state machine
```mermaid
stateDiagram-v2
  [*] --> NTC: first trade
  NTC --> Active: trade within 7d of joining
  NTC --> Dormant_7: no trade 8-14d
  Active --> Dormant_7: no trade 8-14d
  Dormant_7 --> Dormant_14: 15-30d
  Dormant_14 --> Dormant_30: 31-90d
  Dormant_30 --> Churned: 90d+ no trade
  Dormant_7 --> Reactivated: trades again
  Dormant_14 --> Reactivated: trades again
  Dormant_30 --> Reactivated: trades again
  Churned --> Reactivated: trades again (carry depth)
  Reactivated --> Active: keeps trading (<=7d)
  Reactivated --> Dormant_7: lapses again (8-14d)
  Churned --> [*]
  note right of Churned
    Flag at_risk_funded = TRUE
    if recent deposit despite no trade
  end note
```

## Decisions locked (retention team, 2026-06-08)
- **`at_risk_funded` = Churned + a deposit within the last 30 days.** [[probes/04-deposit-source]]
- **Cohort = first-trade month × region × acquisition**, with region + acquisition sourced from
  `user_attribution_model.mart_attribution__user` (`geo_country`/`country_code`, `attributed_*`,
  `client_type`). [[probes/09-attribution-source]]
- **No parity constraint — clean rebuild.** The new model is the source of truth; intentional fixes
  (terminal `Churned`, removing the invented-trade `COALESCE(...,1)`) are expected to diverge from
  `retention_analytics.client_lifecycle_status_daily`. [[refactor/01-lifecycle-status-daily]]

## Open issues
- Whether `mart_attribution__user.reporting_date` implies re-attribution over time (snapshot vs SCD) —
  confirm in build. [[probes/09-attribution-source]]
- Period grain for churn rate defaults to **month**; confirm if weekly is also needed for Power BI.
</content>
