# 02 — Sources and final data

**The two ends of the pipeline.** This doc describes *where the data comes from* (Part A — the
declared sources) and *the final data we produce* (Part B — the five `retention_agent` consumer
marts, plus the Power BI recipe). Everything between the two ends — the `stg_*`, `int_*`, `dim_*`
plumbing in `retention_model` — is covered in
[03 — transformation layers](03-transformation-layers.md). For the big-picture flow see
[01 — architecture and dataflow](01-architecture-and-dataflow.md); for operations see
[04 — operations runbook](04-operations-runbook.md); open questions and defects live in
[05 — review and open items](05-review-and-open-items.md).

If you only read one existing doc alongside this one, read
[03 — reading the agent marts](../03-reading-the-agent-marts.md): it is the query-first consumer
guide and this handover intentionally does **not** duplicate its five golden rules — it links to
them and adds the column-by-column and source-by-source detail an engineer/analyst inheriting the
project needs. Source-level background lives in
[research/final/01 — data landscape](../research/final/01-data-landscape.md); the KPI formulas are
the single source of truth in [`catalog/metrics.yaml`](../../catalog/metrics.yaml) and the column
contract in [`catalog/dictionary.yaml`](../../catalog/dictionary.yaml).

All live counts and dates below come from the health-snapshot probe
[probes/20 — handover health snapshot](../investigation/probes/20-handover-health-snapshot.md),
cited throughout as "as of the 2026-07-27 build." Do not read any other number into this doc.

- **BigQuery project:** `owox-bi-439508` · **location:** EU (every dataset and every query).
- **Declared in:** [`definitions/sources/declarations.js`](../../definitions/sources/declarations.js).

---

# Part A — Sources (where data comes from)

Dataform declares two *kinds* of source. **Non-sharded** tables are declared and consumed with
`ref()` in staging. **Date-sharded families** are declared by base name for lineage/documentation
only — they are physically hundreds of daily tables (`<family>_YYYYMMDD`) read through a wildcard on
`_TABLE_SUFFIX` (see `includes/src.js`), and BigQuery wildcards are **not** `ref()`-able, which is
why the two kinds are split. Every source lives in project `owox-bi-439508`.

## Source ERD (how they join on `user_id` / `external_user_id`)

```mermaid
erDiagram
  ACTIVE_USERS_V2 ||--o{ DEPOSIT_SUCCEEDED : "user_id"
  ACTIVE_USERS_V2 ||--o{ REVENUE_V2 : "user_id"
  ACTIVE_USERS_V2 ||--o{ EVENTS_NTC_V2 : "user_id"
  ACTIVE_USERS_V2 ||--o| ATTRIBUTION_USER : "user_id"
  ACTIVE_USERS_V2 ||--o{ BRAZE_EVENTS : "external_user_id = user_id"
  BRAZE_EVENTS ||--o{ CANVAS_ENTRY : "canvas_id"
  BRAZE_EVENTS ||--o{ CANVAS_STEP_PROGRESSION : "canvas_id"
  CANVAS_STEP_PROGRESSION }o--o| CANVAS_DICTIONARY_RAW : "canvas_id + step_id"

  ACTIVE_USERS_V2 {
    string user_id PK
    date date_col "data date"
    date last_traded_date
    string last_traded_platform "Swan to ATP rename"
    bool activity
  }
  DEPOSIT_SUCCEEDED {
    string user_id FK
    string trading_account_id
    timestamp deposit_ts "use timestamp not PARTITIONTIME"
    float trading_account_amount "USD-only value"
    bool is_customer_first_successful_deposit
  }
  REVENUE_V2 {
    string user_id FK
    array properties "revenue in array"
  }
  EVENTS_NTC_V2 {
    string user_id FK
    array properties "client_type, platform"
  }
  ATTRIBUTION_USER {
    string user_id PK
    string geo_country
    string attributed_source
    string client_type
    timestamp registration_timestamp
  }
  BRAZE_EVENTS {
    string external_user_id FK
    int time "unix seconds"
    string campaign_id
    string canvas_id
  }
  CANVAS_ENTRY {
    string canvas_id
    string external_user_id
    bool in_control_group "holdout signal"
  }
  CANVAS_STEP_PROGRESSION {
    string canvas_id
    string canvas_step_id
    string external_user_id
  }
  CANVAS_DICTIONARY_RAW {
    string canvas_id
    string step_id
    string step_type "design-time"
  }
```

The whole model hangs off one identity bridge: **Braze `external_user_id` = CRM `user_id`** (0%
null, verified in [research/final/01](../research/final/01-data-landscape.md) via probe 05). Trades,
deposits, revenue, NTC and attribution all key on `user_id`; Braze events key on `external_user_id`
and are joined in as the same person.

## A.1 Trading / deposits / revenue (CRM + payv2)

### `CRM_Data.active_users_v2_*` — the trading backbone (date-sharded)
- **What it is:** a daily user-level snapshot of the trading base — the spine of the whole model.
- **Grain:** one row per `user_id` per daily shard (~327K users/day per
  [research/final/01](../research/final/01-data-landscape.md)).
- **Keys:** `user_id`.
- **Carries:** `date` (the *data* date), `last_traded_date`, `last_traded_platform`, `activity`.
- **History:** from 2025-07-08 (`vars.tradingStartSuffix = 20250708`).
- **CAVEAT — shard suffix vs data date:** the shard suffix (`_TABLE_SUFFIX`,
  `active_users_v2_20250815`) is the **load date**; the `date` *column* is the **data date**. There
  is roughly a one-day load lag between them. Always reason about time from the `date` column, and
  pin `_TABLE_SUFFIX` for cost. Staging dedups a user×date to the latest-loaded shard with
  `QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id, date ORDER BY _TABLE_SUFFIX DESC) = 1`.
- **CAVEAT — platform rename:** `last_traded_platform` values were renamed Swan → ATP over the
  window; treat them as the same platform when trending.

### `payv2.deposit_succeeded` — successful deposits (non-sharded, `ref()`-able)
- **What it is:** one row per successful deposit.
- **Grain:** one row per deposit event.
- **Keys:** `user_id` + `trading_account_id` (~1.16 accounts/user, max 15 — account is a child
  dimension, never the cohort grain).
- **Carries:** `timestamp`, `trading_account_amount`, `is_customer_first_successful_deposit`.
- **CAVEAT — use `timestamp`, NOT `_PARTITIONTIME`:** the `_PARTITIONTIME` pseudo-column only starts
  2026-02-01, whereas `timestamp` runs the full history. Filtering on `_PARTITIONTIME` silently
  drops everything before Feb 2026. Staging (`stg_deposits`) partitions on `deposit_date` derived
  from `timestamp`.
- **CAVEAT — USD-only value:** deposits are multi-currency and **no FX source is in scope**, so the
  only *value* we carry downstream (`amount_usd`) is the USD-currency subset. Deposit *counts* cover
  all currencies; deposit *value* is USD-only. This caveat propagates all the way to the marts.

### `CRM_Data.revenue_v2_*` — revenue events (date-sharded)
- **What it is:** revenue events; the actual revenue figure lives inside a `properties[]` array that
  staging unnests.
- **Keys:** `user_id`.
- **STATUS:** staged as `stg_revenue` but **currently has no downstream consumer** — no mart reads
  it. Flagged as an open item in [05 — review and open items](05-review-and-open-items.md).

### `CRM_Data.events_ntc_v2_*` — New-To-Client / first-trade events (date-sharded)
- **What it is:** first-trade / New-To-Client events; `client_type` and `platform` live in a
  `properties[]` array.
- **Grain:** effectively one first-NTC row per `user_id` after staging.
- **Keys:** `user_id`.
- **Role:** reconciles the "first trade" date against `active_users_v2` (`first_trade_date =
  LEAST(active-users trade, NTC)`), which anchors the lifecycle cohort month.

## A.2 Attribution / cohort dimension

### `user_attribution_model.mart_attribution__user` — cohort dimension (non-sharded, `ref()`-able)
- **What it is:** the canonical cohort/geo/acquisition dimension; supersedes the legacy
  `attributes_v2_*` + `country_code_region_mapping` logic.
- **Grain:** one row per `user_id` (~200K users).
- **Keys:** `user_id`.
- **Carries:** region (`geo_country` / `country_code`), device category/OS, `client_type`, resolved
  `attributed_source` / `attributed_medium` / `attributed_campaign`, `registration_timestamp`.
- **CAVEAT — ~50% coverage:** attribution matches only about half of the active-user base. It is
  **LEFT**-joined so the prospect tail is kept; every missing dimension collapses to the literal
  string `'Unknown'` (and `cohort_first_trade_month` is NULL for never-traded prospects). This is
  why `'Unknown'` is a first-class, expected value in every cohort column downstream. Note the
  related **join defect** (probe 18): ~51K users who *did* trade also land in `'Unknown'` region
  because the attribution source failed to join — see
  [05 — review and open items](05-review-and-open-items.md).

## A.3 Braze Currents (messaging runtime) + design dictionary

### `braze_currents_data.*` — Braze Currents event families (date-sharded)
- **What it is:** the runtime messaging event stream exported by Braze Currents. Declared families
  (see `declarations.js`): `email_send`, `email_delivery`, `email_open`, `email_click`,
  `email_bounce`, `email_unsubscribe`, `push_notification_send`, `push_notification_open`,
  `push_notification_bounce`, `in_app_message_impression`, `in_app_message_click`, `canvas_entry`,
  `canvas_step_progression` (the model reads ~25 sharded families in total).
- **Grain:** one row per messaging event.
- **Keys / identity:** `external_user_id` = CRM `user_id`. `message_id = COALESCE(campaign_id,
  canvas_id)`; `message_type = 'campaign'` if `campaign_id` present else `'canvas'` (locked rule).
- **History:** from 2025-11-13 (`vars.brazeStartSuffix = 20251113`).
- **CAVEAT — `time` is unix seconds:** the event `time` column is an INT64 unix-**seconds** epoch;
  always wrap it as `TIMESTAMP_SECONDS(time)`. It is not a native TIMESTAMP.
- **CAVEAT — machine opens:** email opens include Apple-MPP **machine opens** (`is_machine_open`).
  Per the locked "read" rule these are **diagnostic only and never counted as read** (see Part B).
  Bot clicks are similarly flagged (`is_suspected_bot_click`).
- **CAVEAT — always pin the shard:** `canvas_step_progression` is the heaviest family (~13 GB).
  Never scan it without a `_TABLE_SUFFIX` floor.
- **Braze events explained:** deep dive in
  [research/final/06 — braze events explained](../research/final/06-braze-events-explained.md).

### `retention_model.braze_canvas_dictionary_raw` — design-time canvas dictionary (non-sharded)
- **What it is:** the *design-time* map of canvases and their steps (step names, types, channels).
  It is **NOT** from Currents — it is harvested from the Braze REST API (`/canvas/list` +
  `/canvas/details`) by `scripts/harvest_braze_canvas_dictionary.mjs` and bq-loaded.
- **Grain:** one row per `canvas_id` × `step_id` (~1,028 canvases → ~10,965 step rows).
- **Keys:** `canvas_id` + `step_id`.
- **Role:** supplies human `design_step_name` / `step_type` / `step_channels` that the runtime
  Currents events don't carry cleanly. Re-run the harvest script to refresh it (see
  [04 — operations runbook](04-operations-runbook.md)).

---

# Part B — Final data (the five `retention_agent` marts)

These five `agent_*` tables in dataset **`retention_agent`** are the *entire* consumer contract.
Power BI, the insight agent, and ad-hoc analysts read **only** here — never from `retention_model`.
The column set of all five matches [`catalog/dictionary.yaml`](../../catalog/dictionary.yaml) exactly
(**zero drift**, and both the enum and catalog-parity assertions pass) as of the 2026-07-27 build
(probe 20).

**Two ideas govern every mart:**
1. **Counts are stored; rates are computed.** Marts hold only additive `*_cnt` counts and USD sums.
   Every rate is `SAFE_DIVIDE(SUM(numerator), SUM(denominator))` computed *after* filtering, defined
   once in [`catalog/metrics.yaml`](../../catalog/metrics.yaml). There is no stored rate to average.
2. **Two double-count traps.** (a) `agent_message_performance` and `agent_lifecycle_movement` each
   emit **both** `month` and `week` rows — **always** `WHERE period_grain = '…'` or you double every
   number. (b) `agent_lifecycle_distribution` is a **STOCK** — filter to one `snapshot_date` and
   **never** `SUM(user_cnt)` across dates (that counts the same user once per day).

The full golden-rules list and per-mart query patterns are in
[03 — reading the agent marts](../03-reading-the-agent-marts.md); below is the column-level contract,
one worked query per mart paired with the catalog formula it implements, and the honesty caveats.

## Mart grain and STOCK/FLOW map

```mermaid
flowchart TB
  subgraph AGENT["retention_agent (consumer marts)"]
    MP["agent_message_performance<br/>FLOW per period<br/>26 cols · grain: message x channel x period x cohort"]
    LD["agent_lifecycle_distribution<br/>STOCK per snapshot_date<br/>7 cols · grain: snapshot x status x cohort"]
    LM["agent_lifecycle_movement<br/>FLOW per period<br/>9 cols · grain: period x cohort"]
    CJ["agent_canvas_journey<br/>ALL-TIME per step<br/>11 cols · grain: canvas x step"]
    CI["agent_canvas_incrementality<br/>ALL-TIME, holdout-only<br/>12 cols · grain: canvas x cohort x arm"]
  end
  PBI["Power BI / insight agent / ad-hoc SQL"]
  CAT["catalog/metrics.yaml (rate formulas)"]
  MP -->|"filter period_grain"| PBI
  LM -->|"filter period_grain"| PBI
  LD -->|"filter one snapshot_date"| PBI
  CJ --> PBI
  CI -->|"has_holdout_flag only"| PBI
  CAT -.->|"SUM(num)/SUM(den)"| PBI
```

---

## B.1 `agent_message_performance` — reach → engagement → D0-D1 action
- **Grain:** `message_id × channel × period_grain × period_start × 8 cohort dims`.
- **Type:** **FLOW** — periodic counts anchored on the message send/read date.
- **Physical:** partition `period_start`; cluster `message_id, channel, period_grain`.
- **Live (2026-07-27 build, probe 20):** **26 columns · 6,025,255 rows · MAX(period_start) =
  2026-07-20.**

**Columns (26):**

| column | meaning | unit |
|---|---|---|
| `message_id` | rollup key = `COALESCE(campaign_id, canvas_id)` (locked) | id |
| `message_type` | `'campaign'` or `'canvas'` | enum |
| `message_name` | human label, Braze date prefix stripped | text |
| `channel` | `email` \| `push` \| `in_app` | enum |
| `period_grain` | `month` \| `week` — **must be filtered** | enum |
| `period_start` | first day of the period (month start / ISO Monday), anchored on send date | date |
| `cohort_first_trade_month` | month of user's first trade; NULL for never-traded prospects | date |
| `cohort_region` | region (`geo_country`) or `'Unknown'` | text |
| `cohort_device_category` | Phone / Desktop / Tablet / … or `'Unknown'` | text |
| `cohort_device_os` | device OS or `'Unknown'` | text |
| `cohort_client_type` | client type or `'Unknown'` | text |
| `cohort_acq_source` | attributed acquisition source or `'Unknown'` | text |
| `cohort_acq_medium` | attributed acquisition medium or `'Unknown'` | text |
| `cohort_acq_campaign` | attributed acquisition campaign or `'Unknown'` | text |
| `users_sent_cnt` | distinct users sent the message (reach) | users |
| `users_delivered_cnt` | distinct users delivered to | users |
| `opened_human_cnt` | distinct human openers (excl. Apple-MPP machine opens) | users |
| `opened_machine_cnt` | diagnostic: machine (MPP) openers; never counted as read | users |
| `read_cnt` | distinct users who READ = human open OR click (locked) | users |
| `clicked_cnt` | distinct users who clicked | users |
| `unsubscribed_cnt` | distinct users who unsubscribed | users |
| `bounced_cnt` | distinct users whose message bounced | users |
| `traded_d0d1_cnt` | distinct readers who traded within D0-D1 of reading | users |
| `deposited_d0d1_cnt` | distinct readers who deposited (any currency) within D0-D1 | users |
| `deposited_usd_cnt` | of those, distinct readers with a USD deposit in D0-D1 | users |
| `deposit_amount_d0d1_usd` | sum of USD-currency deposit value in D0-D1 (USD only, no FX) | usd |

**Baked-in definitions.** `read` = human open OR click, machine opens excluded (locked). `D0-D1` =
the read day or the next day (trade/deposit data is daily). Per-channel `delivered`: email = the
explicit delivery event; push = send (proxy — Braze has no push delivery event); in_app = an
impression. `opened_human`: email = open excl. machine, push = open, in_app = impression.

**Double-count trap.** Emits both `month` and `week` rows — always filter `period_grain`.

**Worked query — email read rate, France, monthly** (implements catalog `read_rate =
SAFE_DIVIDE(SUM(read_cnt), SUM(users_delivered_cnt))`):

```sql
SELECT period_start,
       SAFE_DIVIDE(SUM(read_cnt), SUM(users_delivered_cnt)) AS read_rate
FROM `owox-bi-439508.retention_agent.agent_message_performance`
WHERE period_grain = 'month'
  AND channel = 'email'
  AND cohort_region = 'France'
GROUP BY period_start
ORDER BY period_start;
```

Other metrics off this mart (all `SUM(num)/SUM(den)`): `ctr = clicked_cnt/opened_human_cnt`,
`delivery_rate = users_delivered_cnt/users_sent_cnt`, `bounce_rate = bounced_cnt/users_sent_cnt`,
`unsub_rate = unsubscribed_cnt/users_delivered_cnt`, `machine_open_share =
opened_machine_cnt/(opened_human_cnt+opened_machine_cnt)`, `trade_rate_d0d1 =
traded_d0d1_cnt/read_cnt`, `deposit_rate_d0d1 = deposited_d0d1_cnt/read_cnt`,
`deposit_value_d0d1_usd = SUM(deposit_amount_d0d1_usd)`.

**Honesty caveats.**
- **Email floor (`vars.emailStartDate = 2026-01-01`):** email rows are floored at `period_start >=
  2026-01-01`. Emails delivered before the Braze shard floor (`brazeStartSuffix = 20251113`) but
  opened after it surfaced as `read > delivered`; the floor drops that Nov–Dec transient. `push` and
  `in_app` keep the full window from `startDate` (2025-07-08). A ~1% structural residual of email
  reads with no delivery event (MPP/proxy opens, forwards) remains by design — **cap `read_rate` at
  1.0 downstream** if a chart needs it.
- **USD-only value:** `deposit_amount_d0d1_usd` and `deposited_usd_cnt` are USD deposits only;
  `deposited_d0d1_cnt` counts all currencies.

## B.2 `agent_lifecycle_distribution` — who is in which status, per day (STOCK)
- **Grain:** `snapshot_date × lifecycle_status × {cohort_first_trade_month, cohort_region,
  cohort_client_type}`.
- **Type:** **STOCK** — a point-in-time headcount.
- **Physical:** incremental, partition `snapshot_date`; cluster `lifecycle_status, cohort_region`.
- **Live (2026-07-27 build, probe 20):** **7 columns · 1,065,584 rows · MAX(snapshot_date) =
  2026-07-24** (the latest snapshot is a clean 7,702-row stock).

**Columns (7):**

| column | meaning | unit |
|---|---|---|
| `snapshot_date` | daily snapshot date (STOCK — do not sum across dates) | date |
| `lifecycle_status` | `NTC` \| `Active` \| `Dormant_7/14/30` \| `Churned` \| `Reactivated_Dormant{7,14,30,90}` | enum |
| `cohort_first_trade_month` | month of first trade | date |
| `cohort_region` | region or `'Unknown'` | text |
| `cohort_client_type` | client type or `'Unknown'` | text |
| `user_cnt` | users in this status/cohort on the snapshot date | users |
| `at_risk_funded_cnt` | of those, users that are `at_risk_funded` (Churned + deposit in last 30d) | users |

**Lifecycle ladder (days since last trade, locked in `includes/lifecycle.js`):** NTC ≤7d of first
trade; Active ≤7d; Dormant_7 = 8–14d; Dormant_14 = 15–30d; Dormant_30 = 31–90d; Churned ≥90d
(tunable `vars.churnDays = 90`); `Reactivated_Dormant{depth}` = traded again after dormancy, carrying
the depth. `at_risk_funded` = Churned **and** a successful deposit in the last 30 days (win-back).

**Double-count trap.** This is a stock — **filter to one `snapshot_date`** and never
`SUM(user_cnt)` across snapshot_dates. Note this mart carries only the *core* cohort (first-trade
month × region × client_type); the high-cardinality acquisition/device dims live only on
`agent_message_performance`.

**Worked query — status headcount on one day** (implements catalog `lifecycle_status_count =
SUM(user_cnt)`):

```sql
SELECT lifecycle_status, SUM(user_cnt) AS users
FROM `owox-bi-439508.retention_agent.agent_lifecycle_distribution`
WHERE snapshot_date = '2026-05-31'
GROUP BY lifecycle_status
ORDER BY users DESC;
```

And the win-back share (`at_risk_funded_share = SAFE_DIVIDE(SUM(at_risk_funded_cnt), SUM(user_cnt))`,
filtered to `lifecycle_status = 'Churned'` on one snapshot_date).

## B.3 `agent_lifecycle_movement` — churn / reactivation events + their bases (FLOW)
- **Grain:** `period_grain × period_start × {cohort_first_trade_month, cohort_region,
  cohort_client_type}`.
- **Type:** **FLOW** — events counted within a period, plus the base populations on the period's
  first day (derived with a `LAG` over each user's status timeline).
- **Physical:** partition `period_start`; cluster `period_grain, cohort_region`.
- **Live (2026-07-27 build, probe 20):** **9 columns · 99,361 rows · MAX(period_start) =
  2026-07-20.**

**Columns (9):**

| column | meaning | unit |
|---|---|---|
| `period_grain` | `month` \| `week` — **must be filtered** | enum |
| `period_start` | period start (month start / ISO Monday) | date |
| `cohort_first_trade_month` | month of first trade | date |
| `cohort_region` | region or `'Unknown'` | text |
| `cohort_client_type` | client type or `'Unknown'` | text |
| `churned_in_period_cnt` | users who became Churned during the period | users |
| `reactivated_in_period_cnt` | users who reactivated during the period | users |
| `active_at_start_cnt` | users Active on the period's first day (churn-rate base) | users |
| `dormant_or_churned_at_start_cnt` | users Dormant/Churned on the period's first day (reactivation-rate base) | users |

**Double-count trap.** Emits both `month` and `week` rows — always filter `period_grain`.

**Worked query — monthly churn rate, France** (implements catalog `churn_rate =
SAFE_DIVIDE(SUM(churned_in_period_cnt), SUM(active_at_start_cnt))`):

```sql
SELECT SAFE_DIVIDE(SUM(churned_in_period_cnt), SUM(active_at_start_cnt)) AS churn_rate
FROM `owox-bi-439508.retention_agent.agent_lifecycle_movement`
WHERE period_grain = 'month'
  AND period_start = '2026-05-01'
  AND cohort_region = 'France';
```

Reactivation is the sibling: `reactivation_rate = SAFE_DIVIDE(SUM(reactivated_in_period_cnt),
SUM(dormant_or_churned_at_start_cnt))`.

## B.4 `agent_canvas_journey` — Braze canvas step drop-off (all-time)
- **Grain:** `canvas_id × canvas_step_id` (one row per step; **all-time**, not periodic).
- **Physical:** cluster `canvas_id`.
- **Live (2026-07-27 build, probe 20):** **11 columns · 2,023 rows · all-time.**

**Columns (11):**

| column | meaning | unit |
|---|---|---|
| `canvas_id` | Braze canvas id | id |
| `canvas_name` | canvas name, date prefix stripped | text |
| `canvas_step_id` | Braze canvas step id | id |
| `runtime_step_name` | step name from runtime Currents events | text |
| `design_step_name` | step name from the design-time dictionary (probe 13) | text |
| `step_type` | design step type: `message` \| `decision_split` \| `audience_paths` \| `delay` \| `action_paths` \| … | enum |
| `step_channels` | channels the step sends on (e.g. `ios_push,android_push`) | text |
| `avg_step_seq` | average position of the step in traversal (1 = first) | seq |
| `canvas_users_total` | total distinct users who entered the canvas (reach denominator) | users |
| `users_reached_cnt` | distinct users that reached this step | users |
| `exited_here_cnt` | distinct users that exited the canvas at this step | users |

**User-grained, not entry-grained.** `canvas_entry_id` is **not** a per-user key (validated
2026-06-09; a single entry id is shared by ~93K users), so all counts are distinct **users**.
Drop-off here is *reach decline across a branching tree*, not a linear funnel — read it with
`avg_step_seq` for ordering, not as a strict sequence.

**Worked query — reach share by step** (implements catalog `step_reach_share =
SAFE_DIVIDE(users_reached_cnt, canvas_users_total)`):

```sql
SELECT design_step_name, avg_step_seq,
       SAFE_DIVIDE(users_reached_cnt, canvas_users_total) AS reach_share
FROM `owox-bi-439508.retention_agent.agent_canvas_journey`
WHERE canvas_id = '<id>'
ORDER BY avg_step_seq;
```

**Honesty caveat — `exited_here_cnt = 0` everywhere.** As of the 2026-07-27 build (probe 20), and
per probes 15/19, `exited_here_cnt` is **0 on every row**: the runtime Currents export does not emit
a reliable per-step exit signal, so `step_dropoff_share = exited_here_cnt / canvas_users_total`
currently evaluates to 0 for all steps. Use `step_reach_share` (the reach decline down the tree) as
the working drop-off proxy; do not present `exited_here_cnt` as a real leak until Braze exits are
captured. Tracked in [05 — review and open items](05-review-and-open-items.md).

## B.5 `agent_canvas_incrementality` — control vs treatment D0-D1 lift (CONDITIONAL)
- **Grain:** `canvas_id × {cohort_first_trade_month, cohort_region, cohort_client_type} × arm`.
- **Physical:** cluster `canvas_id, arm`. `arm` ∈ `control | treatment`.
- **Live (2026-07-27 build, probe 20):** **12 columns · 4,837 rows · all-time; only
  `V2_Spot_Crypto_Launch` has `has_holdout_flag = true`.**

**Columns (12):**

| column | meaning | unit |
|---|---|---|
| `canvas_id` | Braze canvas id (holdout canvases only) | id |
| `canvas_name` | canvas name, date prefix stripped | text |
| `cohort_first_trade_month` | month of first trade | date |
| `cohort_region` | region or `'Unknown'` | text |
| `cohort_client_type` | client type or `'Unknown'` | text |
| `arm` | `'control'` \| `'treatment'` (from `canvas_entry.in_control_group`) | enum |
| `users_cnt` | distinct users in the arm | users |
| `traded_d0d1_cnt` | users in the arm who traded within D0-D1 of canvas entry | users |
| `deposited_d0d1_cnt` | users in the arm who deposited (any currency) within D0-D1 | users |
| `deposited_usd_cnt` | of those, users with a USD deposit in D0-D1 | users |
| `deposit_amount_usd` | sum of USD deposit value in D0-D1 (USD only, no FX) | usd |
| `has_holdout_flag` | TRUE for every row (this mart exists only for holdout canvases) | bool |

**Honesty caveat — incrementality exists ONLY for the March-2026 Spot Crypto holdout.** A canvas
gets rows here **only** if it ran a real Braze holdout (`canvas_entry.in_control_group`). As of the
2026-07-27 build (probe 20), that is effectively just `V2_Spot_Crypto_Launch` — the only canvas with
`has_holdout_flag = true`. **If a canvas has no row here, lift is not measurable** — the agent must
answer "no holdout configured — lift not measurable" and never fabricate a lift. Note `arm` is
derived from the holdout flag, so `treatment` = messaged, `control` = held out. The recommendation to
stand up ongoing holdouts is in
[recommendations/01 — enable Braze holdouts](../recommendations/01-enable-braze-holdouts.md).

**Worked query — D0-D1 trade lift** (implements catalog `trade_lift_d0d1 = trade_rate[treatment] −
trade_rate[control]`):

```sql
SELECT
  SAFE_DIVIDE(SUM(IF(arm='treatment', traded_d0d1_cnt, 0)), SUM(IF(arm='treatment', users_cnt, 0)))
  - SAFE_DIVIDE(SUM(IF(arm='control',   traded_d0d1_cnt, 0)), SUM(IF(arm='control',   users_cnt, 0)))
    AS trade_lift_d0d1
FROM `owox-bi-439508.retention_agent.agent_canvas_incrementality`
WHERE canvas_id = '<spot_crypto_canvas_id>';
```

`deposit_lift_d0d1` is the same shape on `deposited_d0d1_cnt`.

---

## B.6 Power BI connection recipe

The consumer contract is only these five tables. To wire them into Power BI:

1. **Connector:** Get Data → **Google BigQuery**. Project **`owox-bi-439508`**, dataset
   **`retention_agent`**, billing/location **EU**.
2. **Import each `agent_*` table** as its own table (`agent_message_performance`,
   `agent_lifecycle_distribution`, `agent_lifecycle_movement`, `agent_canvas_journey`,
   `agent_canvas_incrementality`). Do not import anything from `retention_model` — that is plumbing.
3. **Build every rate as a DAX measure** using the catalog formula shape `DIVIDE(SUM([num]),
   SUM([den]))` — e.g. `Read Rate = DIVIDE(SUM([read_cnt]), SUM([users_delivered_cnt]))`. **Never
   import a stored/precomputed rate** (there isn't one) and never average a rate — always
   sum-numerator / sum-denominator after slicing. Formulas: [`catalog/metrics.yaml`](../../catalog/metrics.yaml).
4. **Add the trap-guarding slicers.** A `period_grain` slicer defaulted to a single value on
   `agent_message_performance` and `agent_lifecycle_movement`; a `snapshot_date` slicer defaulted to
   one date on `agent_lifecycle_distribution`. These are the two double-count traps.
5. **Filter partitions to bound refresh cost.** Always constrain `period_start` / `snapshot_date`
   (they are the partition keys) so BI refreshes don't full-scan.
6. **Expect `'Unknown'` cohorts** as valid values (~50% attribution coverage) and remember
   `deposit_amount_*_usd` is USD-only.

For the full query-time rulebook see
[03 — reading the agent marts](../03-reading-the-agent-marts.md#connecting-from-power-bi--clients).
