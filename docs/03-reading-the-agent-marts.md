# 03 — Reading the agent marts

How the five `retention_agent.*` marts are shaped and how to query them correctly.
These are the **consumer layer** (Power BI, the insight agent, ad-hoc SQL). Everything
upstream (`stg_*`, `int_*`, `dim_*` in `retention_model`) is plumbing — read from
`retention_agent` only.

- Project / location: `owox-bi-439508`, region **EU**.
- Metric formulas are the catalog's job, not yours: [`catalog/metrics.yaml`](../catalog/metrics.yaml).
- Mart logic lives in `definitions/marts/*.sqlx`.

## The whole picture

```mermaid
flowchart LR
  subgraph SRC["Sources (EU)"]
    BRZ["braze_currents_data.*"]
    CRM["CRM_Data / payv2"]
    ATTR["user_attribution_model"]
  end
  subgraph MODEL["retention_model (plumbing)"]
    STG["stg_* (8)"]
    INT["int_* / dim_* (7)"]
  end
  subgraph AGENT["retention_agent (read here)"]
    MP["agent_message_performance"]
    LD["agent_lifecycle_distribution"]
    LM["agent_lifecycle_movement"]
    CJ["agent_canvas_journey"]
    CI["agent_canvas_incrementality"]
  end
  CAT["catalog/metrics.yaml (rates)"]
  PBI["Power BI / agent / SQL"]
  SRC --> STG --> INT --> AGENT
  AGENT --> CAT --> PBI
  AGENT --> PBI
```

## Five golden rules

1. **Counts are stored; rates are computed.** Every mart holds only additive counts
   (`*_cnt`) and USD sums. A rate (read rate, churn rate, CTR, lift…) is `SUM(numerator) /
   SUM(denominator)` computed **after** you filter — see [`catalog/metrics.yaml`](../catalog/metrics.yaml).
   Never store or average a stored rate; there isn't one to average.
2. **Always filter `period_grain`.** `agent_message_performance` and `agent_lifecycle_movement`
   each emit **both** `'month'` and `'week'` rows. Querying without `WHERE period_grain = '…'`
   double-counts everything.
3. **`agent_lifecycle_distribution` is a STOCK.** It's a point-in-time headcount. Filter to a
   single `snapshot_date`. **Never `SUM(user_cnt)` across snapshot_dates** — that adds the same
   user up once per day.
4. **Use `SAFE_DIVIDE`** for every rate (denominators can be 0 in a thin cohort slice).
5. **Pre-aggregated, no PII.** Grain is cohort/period/message — there are no user-level rows or
   raw identifiers. The finest you can go is the documented grain of each mart.

## The marts

### 1. `agent_message_performance` — message reach → engagement → D0-D1 action
- **Grain:** `message_id × channel × period_grain × period_start × {8 cohort dims}`.
- **Partition:** `period_start` · **Cluster:** `message_id, channel, period_grain`.
- **`channel`** ∈ `email | push | in_app`. **`period_grain`** ∈ `month | week`.
- **Cohort dims:** `cohort_first_trade_month`, `cohort_region`, `cohort_device_category`,
  `cohort_device_os`, `cohort_client_type`, `cohort_acq_source`, `cohort_acq_medium`,
  `cohort_acq_campaign` (missing cohort → `'Unknown'`; prospects with no first trade →
  `cohort_first_trade_month` NULL).
- **Counts:** `users_sent_cnt`, `users_delivered_cnt`, `opened_human_cnt`, `opened_machine_cnt`,
  `read_cnt`, `clicked_cnt`, `unsubscribed_cnt`, `bounced_cnt`, `traded_d0d1_cnt`,
  `deposited_d0d1_cnt`, `deposited_usd_cnt`, `deposit_amount_d0d1_usd`.
- **Definitions baked in:** `read` = human open **or** click (Apple-MPP machine opens are
  diagnostic only, never read). `D0-D1` = the read day or the next day. For `push`, send is the
  delivery proxy and reads are rare; for `in_app`, an impression counts as delivered + opened.
- **⚠ Email floor (build decision 2026-06-09):** email rows start at **`period_start >=
  2026-01-01`** (tunable `vars.emailStartDate`). Emails *delivered* before the Braze shard floor
  (`20251113`) but *opened* after it produced `read > delivered`; the floor drops that Nov–Dec
  transient. `push`/`in_app` keep their full window from 2025-07. A small structural residual of
  email opens with no delivery event (Apple-MPP/proxy opens, forwards, ~1% of email reads) remains
  by design — cap `read_rate` at 1.0 downstream if a chart needs it.

```sql
-- Read rate for email, EU, monthly (rate computed after filtering)
SELECT period_start,
       SAFE_DIVIDE(SUM(read_cnt), SUM(users_delivered_cnt)) AS read_rate
FROM `owox-bi-439508.retention_agent.agent_message_performance`
WHERE period_grain = 'month' AND channel = 'email' AND cohort_region = 'France'
GROUP BY period_start ORDER BY period_start;
```

### 2. `agent_lifecycle_distribution` — who is in which status, per day (STOCK)
- **Grain:** `snapshot_date × lifecycle_status × {cohort_first_trade_month, cohort_region,
  cohort_client_type}`.
- **Partition:** `snapshot_date` · **Cluster:** `lifecycle_status, cohort_region`.
- **`lifecycle_status`** ∈ `NTC, Active, Dormant_7, Dormant_14, Dormant_30, Churned,
  Reactivated_Dormant7/14/30/90`.
- **Counts:** `user_cnt`, `at_risk_funded_cnt` (Churned **and** a successful deposit in the last
  30 days → win-back targets).
- **Rule:** one `snapshot_date` per query. Range: `2025-07-08 → present`.

```sql
-- Status headcount on a single day
SELECT lifecycle_status, SUM(user_cnt) AS users
FROM `owox-bi-439508.retention_agent.agent_lifecycle_distribution`
WHERE snapshot_date = '2026-05-31'
GROUP BY lifecycle_status ORDER BY users DESC;
```

### 3. `agent_lifecycle_movement` — churn / reactivation EVENTS + their bases (FLOW)
- **Grain:** `period_grain × period_start × {cohort_first_trade_month, cohort_region,
  cohort_client_type}`.
- **Partition:** `period_start` · **Cluster:** `period_grain, cohort_region`.
- **Counts:** `churned_in_period_cnt`, `reactivated_in_period_cnt` (events anywhere in the
  period) and the bases they're measured against on the period's first day:
  `active_at_start_cnt`, `dormant_or_churned_at_start_cnt`.
- `churn_rate = churned_in_period_cnt / active_at_start_cnt`;
  `reactivation_rate = reactivated_in_period_cnt / dormant_or_churned_at_start_cnt`.
- **Rule:** filter `period_grain`.

```sql
SELECT SAFE_DIVIDE(SUM(churned_in_period_cnt), SUM(active_at_start_cnt)) AS churn_rate
FROM `owox-bi-439508.retention_agent.agent_lifecycle_movement`
WHERE period_grain = 'month' AND period_start = '2026-05-01' AND cohort_region = 'France';
```

### 4. `agent_canvas_journey` — Braze canvas step drop-off (all-time)
- **Grain:** `canvas_id × canvas_step_id` (one row per step).
- **Cluster:** `canvas_id`.
- **Columns:** `canvas_name`, `runtime_step_name`, `design_step_name`, `step_type`,
  `step_channels`, `avg_step_seq` (ordering hint), `canvas_users_total`, `users_reached_cnt`,
  `exited_here_cnt`. Counts are **distinct users** (canvas_entry_id is not a per-user key).
- `step_reach_share = users_reached_cnt / canvas_users_total`;
  `step_dropoff_share = exited_here_cnt / canvas_users_total`.

```sql
SELECT design_step_name, avg_step_seq,
       SAFE_DIVIDE(exited_here_cnt, canvas_users_total) AS dropoff_share
FROM `owox-bi-439508.retention_agent.agent_canvas_journey`
WHERE canvas_id = '<id>' ORDER BY dropoff_share DESC;
```

### 5. `agent_canvas_incrementality` — control-vs-treatment D0-D1 lift (CONDITIONAL)
- **Grain:** `canvas_id × {cohort_first_trade_month, cohort_region, cohort_client_type} × arm`.
- **Cluster:** `canvas_id, arm`. **`arm`** ∈ `control | treatment`.
- **Only canvases that ran a Braze holdout get rows** (`has_holdout_flag = TRUE`). Today that's
  effectively just the March-2026 Spot Crypto launch. For any other message, lift is **not
  measurable** — answer "no holdout configured," never fabricate a lift.
- **Counts:** `users_cnt`, `traded_d0d1_cnt`, `deposited_d0d1_cnt`, `deposited_usd_cnt`,
  `deposit_amount_usd`.
- `trade_lift_d0d1 = trade_rate[treatment] − trade_rate[control]`.

```sql
SELECT
  SAFE_DIVIDE(SUM(IF(arm='treatment', traded_d0d1_cnt, 0)), SUM(IF(arm='treatment', users_cnt, 0)))
  - SAFE_DIVIDE(SUM(IF(arm='control', traded_d0d1_cnt, 0)), SUM(IF(arm='control', users_cnt, 0)))
    AS trade_lift_d0d1
FROM `owox-bi-439508.retention_agent.agent_canvas_incrementality`
WHERE canvas_id = '<spot_crypto_canvas_id>';
```

## Catalog metrics (don't reinvent these)

| metric | formula | mart |
|---|---|---|
| `read_rate` | `read_cnt / users_delivered_cnt` | message_performance |
| `ctr` | `clicked_cnt / opened_human_cnt` | message_performance |
| `delivery_rate` | `users_delivered_cnt / users_sent_cnt` | message_performance |
| `bounce_rate` | `bounced_cnt / users_sent_cnt` | message_performance |
| `unsub_rate` | `unsubscribed_cnt / users_delivered_cnt` | message_performance |
| `machine_open_share` | `opened_machine_cnt / (opened_human_cnt + opened_machine_cnt)` | message_performance |
| `trade_rate_d0d1` | `traded_d0d1_cnt / read_cnt` | message_performance |
| `deposit_rate_d0d1` | `deposited_d0d1_cnt / read_cnt` | message_performance |
| `deposit_value_d0d1_usd` | `SUM(deposit_amount_d0d1_usd)` (USD deposits only) | message_performance |
| `churn_rate` | `churned_in_period_cnt / active_at_start_cnt` | lifecycle_movement |
| `reactivation_rate` | `reactivated_in_period_cnt / dormant_or_churned_at_start_cnt` | lifecycle_movement |
| `lifecycle_status_count` | `SUM(user_cnt)` (one snapshot_date) | lifecycle_distribution |
| `at_risk_funded_share` | `at_risk_funded_cnt / user_cnt` (status = Churned) | lifecycle_distribution |
| `step_reach_share` / `step_dropoff_share` | `users_reached_cnt` / `exited_here_cnt` ÷ `canvas_users_total` | canvas_journey |
| `trade_lift_d0d1` / `deposit_lift_d0d1` | treatment-rate − control-rate | canvas_incrementality |

**Currency caveat:** `deposit_amount_*_usd` covers **USD-currency deposits only** (multi-currency,
no FX in scope). `deposited_d0d1_cnt` counts deposits in *all* currencies; `deposited_usd_cnt`
counts the USD ones.

## Connecting from Power BI / clients

- **Connector:** BigQuery, project `owox-bi-439508`, dataset `retention_agent`, location **EU**.
- Import each `agent_*` table as its own table. Build measures with the catalog formulas
  (`SUM(num) / SUM(den)`), not by importing a precomputed rate.
- Add a slicer on `period_grain` (default to one value) and, for distribution, on `snapshot_date`
  — these are the two traps that double-count.
- Tables are partitioned/clustered as noted above; always filter `period_start` / `snapshot_date`
  to keep scans (and BI refresh cost) bounded.
