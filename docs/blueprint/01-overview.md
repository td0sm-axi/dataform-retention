# Retention Data Model — Blueprint (Overview)

- **Status:** draft blueprint for sign-off — **design only, no model code** (build is the next iteration)
- **Date:** 2026-06-08
- **Evidence layer:** probes [[probes/01-braze-currents-inventory]] … [[probes/08-canvas-journey]];
  research notes [[research/final/01-data-landscape]], [[research/final/02-lifecycle-model]],
  [[research/final/03-engagement-and-activation]]; legacy analysis
  [[refactor/01-lifecycle-status-daily]], [[refactor/02-dormancy-reactivation-events]],
  [[refactor/03-braze-channel-engagement]]; decisions in [[retro/00-decision-log]].

> **How to read this.** Part A is a business-readable narrative + diagrams for the retention team to
> sign off the definitions and processes. Part B is the technical appendix for the next-iteration
> builder (grains, joins, source tables, edge cases). Every claim traces to a recorded probe.

---

# Part A — Business narrative

## A1. What this model is for
Turn our trading, deposit, and Braze-messaging data into one coherent model that answers: **who is in
what lifecycle stage, are our messages driving them to trade or deposit, and where are we losing them?**
— and feeds a Power BI dashboard from a clean, documented dataset.

## A2. The client lifecycle (the spine)
Every client moves through a lifecycle measured by **days since last trade**. The boundaries below are
validated against real data ([[probes/06-churn-boundary]]): 95% of clients who come back do so within
90 days, so 90 days is a defensible "churned" line.

```mermaid
stateDiagram-v2
  [*] --> NTC: first trade
  NTC --> Active: trades within 7d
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
    at_risk_funded flag = TRUE
    if still depositing despite no trade
  end note
```

| Stage | Plain meaning | Rule |
|---|---|---|
| **NTC** | brand-new trader | within 7 days of first trade |
| **Active** | trading now | last trade ≤ 7 days |
| **Dormant_7 / _14 / _30** | cooling off (early warning) | 8-14 / 15-30 / 31-90 days since last trade |
| **Churned** | lost (terminal) | 90+ days, no trade |
| **Reactivated** | came back | traded again after dormant/churned; we keep how deep they were |
| **at-risk funded** *(flag)* | 90d+ no trade **but still depositing** | win-back candidate, not cold-churned |

## A3. Are our messages working? — two activation funnels
For every message (campaign **or** canvas) we follow the funnel **delivered → opened → read → action**,
and measure **two actions side by side**: did the client **trade**, and did the client **deposit**,
within the **D0-D1** window (the day of the action signal or the next day — because trade/deposit data
is daily). Email opens are split into **human vs machine** opens (Apple Mail inflates opens).

```mermaid
flowchart TB
  S[Sent] --> D[Delivered]
  D --> O[Opened / Impressed]
  O --> R[Read: human open / click]
  R --> A{Action in D0-D1?}
  A -->|trade| T[Traded]
  A -->|deposit| DEP[Deposited]
  A -->|none| X[No action]
  classDef act fill:#e8f5e9,stroke:#2e7d32;
  class T,DEP act;
```

## A4. Canvas journeys — where do people drop off?
Canvases are multi-step journeys. We rebuild each client's path through the steps and see where they
exit, so the team can find the leaky step.

```mermaid
flowchart LR
  E([Entry]) --> S1[Audience / Language split]
  S1 --> S2{Push enabled?}
  S2 -->|yes| S3[Send notification]
  S2 -->|no| XO1[Exit: not eligible]
  S3 --> S4{Opened?}
  S4 -->|yes| C([Conversion])
  S4 -->|no| XO2[Exit: no engagement]
```

## A5. The headline rates
- **Churn rate (period p)** = clients who became *Churned* during *p* ÷ clients *Active* at the start
  of *p*.
- **Reactivation rate (period p)** = clients who reactivated during *p* ÷ clients dormant-or-churned at
  the start of *p*.
- Default period = **month**; cohort key = **client (`user_id`)**. Both numbers reported over time and
  by cohort.

---

# Part B — Technical appendix (for the builder)

## B1. Confirmed sources, grains, keys
([[research/final/01-data-landscape]], probes 01-05)

| Entity | Source of truth | Grain | Key(s) | Date col | Notes |
|---|---|---|---|---|---|
| Trading activity | `CRM_Data.active_users_v2_*` | user × day (daily shard) | `user_id` | `date` (data date; suffix = load date) | `last_traded_date`, `last_traded_platform`, `activity`; ~1-day lag |
| Deposits | `payv2.deposit_succeeded` | deposit event | `user_id` + `trading_account_id` | `timestamp` | full history, 0 nulls, intraday; `is_customer_first_successful_deposit` flag |
| Revenue | `CRM_Data.revenue_v2_*` | event | `user_id` | `event_timestamp` | revenue in `properties[]` |
| NTC / first trade | `CRM_Data.events_ntc_v2_*` | event | `user_id` | `event_timestamp` | `client_type`, `platform` in `properties[]` |
| **Attribution + geo (cohort dim)** | `user_attribution_model.mart_attribution__user` | **one row per user** | `user_id` | `reporting_date` | `geo_country`/`country_code` (region), `attributed_source/medium/campaign` + `client_type` (acquisition); 200K users; supersedes `attributes_v2` geo |
| Messaging | `braze_currents_data.*` (25 families) | event, daily shard | `external_user_id` (= `user_id`) | `time` (unix s) | `COALESCE(campaign_id,canvas_id)`; `machine_open` on email |
| Canvas journey | `braze_currents_data.canvas_step_progression_*` | step event | `external_user_id`, `canvas_entry_id`, `canvas_step_id` | `time` | step graph via `next_step_id`, `exit_reason`; heaviest table (13 GB) |

**Identity bridge:** `external_user_id` (Braze) = `user_id` (CRM); 0% null, ~89% match (floor) —
LEFT-join, keep unmatched prospects. **Cohort key = `user_id`** (customer); `trading_account_id` is a
child dimension (≈1.16 accts/user).

**Parity targets (existing output, not sources):** `retention_analytics.client_lifecycle_status_daily`,
`{email,push,in_app}_campaign_performance`, `amplitude_sync.event_*`, `powerbi_staging_dataset.*`.

## B2. Proposed target architecture (conceptual — not a column spec)

```mermaid
flowchart LR
  subgraph SRC[Sources]
    AU[active_users_v2]
    DEP[payv2.deposit_succeeded]
    REV[revenue_v2]
    NTC[events_ntc_v2]
    ATTR[mart_attribution__user]
    BRZ[braze_currents_data.*]
    CSP[canvas_step_progression]
  end
  subgraph STG[stg - cleaned, typed, shard-pinned]
    s_au[stg_active_users]
    s_dep[stg_deposits]
    s_rev[stg_revenue]
    s_ntc[stg_ntc]
    s_attr[stg_user_attribution]
    s_brz[stg_braze_events]
    s_csp[stg_canvas_steps]
  end
  subgraph INT[int - conformed business logic]
    i_trade[int_user_trade_state]
    i_dep[int_user_deposit_state]
    i_cohort[dim_user_cohort]
    i_msg[int_message_delivery]
    i_act[int_activation_action]
    i_jrny[int_canvas_journey]
  end
  subgraph MART[mart - Power BI facing]
    m_life[mart_lifecycle_daily]
    m_trans[mart_lifecycle_transition]
    m_funnel[mart_engagement_funnel]
    m_canvas[mart_canvas_journey]
    m_reach[mart_message_reach]
  end
  PBI[(Power BI)]

  AU-->s_au; DEP-->s_dep; REV-->s_rev; NTC-->s_ntc; ATTR-->s_attr; BRZ-->s_brz; CSP-->s_csp
  s_au-->i_trade; s_ntc-->i_trade; s_dep-->i_dep
  s_attr-->i_cohort; i_trade-->i_cohort
  s_brz-->i_msg; s_au-->i_act; s_dep-->i_act; s_csp-->i_jrny
  i_trade-->m_life; i_dep-->m_life; i_cohort-->m_life
  m_life-->m_trans
  i_msg-->m_funnel; i_act-->m_funnel; i_cohort-->m_funnel
  i_msg-->m_reach
  i_jrny-->m_canvas
  m_life-->PBI; m_trans-->PBI; m_funnel-->PBI; m_canvas-->PBI; m_reach-->PBI
```

**Layer roles & main entities:**
- **stg** — one cleaned, typed, shard-pinned model per source (rename, cast `time`/`timestamp`,
  normalise `machine_open`, derive `message_id`). No business logic. Fixes the legacy full-scans
  ([[refactor/03-braze-channel-engagement]]).
- **int** — conformed business entities:
  - `int_user_trade_state` — per user: first/last trade, recency, rolling 7/30d trade days, inter-trade
    gaps (windowed once). Replaces the 6× repeated scans in [[refactor/01-lifecycle-status-daily]].
  - `int_user_deposit_state` — last deposit date, **funded flag = deposit within last 30 days** (the
    at-risk-funded input).
  - `dim_user_cohort` — one row per user: **first-trade month** (from `int_user_trade_state`) ×
    **region** (`geo_country`/`country_code`) × **acquisition** (`attributed_source/medium/campaign`,
    `client_type`) from `mart_attribution__user`; missing attribution → `Unknown`.
  - `int_message_delivery` — one row per `user × message`: funnel flags + first-event timestamps;
    **"read" = human open (exclude `machine_open`) or click**.
  - `int_activation_action` — user-level **trade** and **deposit** action events (for D0-D1 attribution).
  - `int_canvas_journey` — per `canvas_entry_id` step path, steps-passed, exit step.
- **mart** — Power-BI-facing facts (see mapping below).

## B3. Mart → business-question mapping (§8)

| Business question (§8) | Mart | Grain | Key measures |
|---|---|---|---|
| **Reach** (email/push/in-app by period/cohort/campaign/canvas) | `mart_message_reach` | message × period × channel × cohort | users_sent, users_delivered |
| **Activation funnel** (delivered→opened→read→action; trade & deposit; D0-D1) | `mart_engagement_funnel` | message × period × channel | delivered, opened (human/machine), read, traded_d0d1, deposited_d0d1, step conversion/drop-off |
| **Per-canvas performance** | `mart_engagement_funnel` (filter canvas) | canvas × period | funnel + conversion per canvas |
| **Canvas journey & drop-off** | `mart_canvas_journey` | canvas × step | entries, steps_passed, drop_off_by_step, exit_reason |
| **Churn rate & reactivation rate over time/cohort** | `mart_lifecycle_transition` | user × transition_date | churned_in_period, reactivated_in_period, rates vs base |
| **Lifecycle distribution over time** | `mart_lifecycle_daily` | user × snapshot_date | current_status, at_risk_funded flag → counts/shares per status |

## B4. Definitions locked by this blueprint
- **Cohort key:** `user_id` (customer). **Lifecycle grain:** daily snapshot. **Activation window:**
  D0-D1 (date), engagement steps at Braze timestamp precision.
- **Cohort dimensions** (retention team, 2026-06-08): **first-trade month × region × acquisition**;
  region + acquisition from `user_attribution_model.mart_attribution__user`.
- **Lifecycle thresholds:** NTC ≤7d of first trade; Active ≤7d; Dormant_7 8-14; Dormant_14 15-30;
  Dormant_30 31-90; **Churned ≥90 (tunable)**; Reactivated = trade after dormant/churned (carry depth);
  **at_risk_funded** = Churned + **deposit within last 30 days**.
- **"Read":** human open (exclude `machine_open` / Apple MPP) **or** click; machine opens kept only as
  a diagnostic.
- **Message rollup:** `message_id = COALESCE(campaign_id, canvas_id)`, `message_type` accordingly.
- **Churn rate:** `churned_in_p / active_at_start_p`; **Reactivation rate:**
  `reactivated_in_p / dormant_or_churned_at_start_p`; default period = month.
- **Parity:** **none — clean rebuild.** The new model is the source of truth; it is *not* constrained
  to reconcile to legacy `retention_analytics` output.

## B5. Edge cases & cost rules for the build
- Pin `_TABLE_SUFFIX` on every Braze query (esp. `canvas_step_progression`, 13 GB); incrementalise.
- Standardise on `active_users_v2.date` (data date), not the shard suffix (load date).
- Filter deposits on `timestamp` (not `_PARTITIONTIME`, which starts 2026-02-01).
- Exclude never-traded contacts (`last_traded_date IS NULL`) from the lifecycle ladder, but keep them
  for the prospect/reach funnel.
- Don't INNER-join Braze→CRM (drops the ~11% prospect tail).
- Avoid the legacy `COALESCE(...,1)` invented-trade pattern.

## B6. Sign-off status
**Resolved (retention team, 2026-06-08):**
- ✅ `at_risk_funded` = deposit within last **30 days**.
- ✅ **"Read"** = human open + click (machine opens excluded).
- ✅ **Cohort** = first-trade month × region × acquisition, sourced from `mart_attribution__user`.
- ✅ **Parity** = none — **clean rebuild**.

**Still open (do not block the build start, but confirm in build):**
1. Power BI refresh cadence / snapshot vs incremental / history depth.
2. Whether `mart_attribution__user.reporting_date` implies re-attribution (snapshot vs SCD-2).
3. Whether `uninstall` / `subscription_*_state_change` / email `bounce` should feed a
   churn/deliverability risk signal.
4. Whether churn rate is needed weekly in addition to monthly.
