# 03 — Transformation layers: how data is transformed

This is the middle of the handover package: **how raw BigQuery data becomes the five agent marts**.
Read it after the sources/ingestion doc and before the mart-consumption guide
([`../03-reading-the-agent-marts.md`](../03-reading-the-agent-marts.md)).

The model is a straight Dataform DAG in four layers, each in its own BigQuery dataset:

| Layer | Folder | Output dataset | Who reads it |
|-------|--------|----------------|--------------|
| Staging (`stg_*`) | `definitions/staging/` | `retention_model` | internal only |
| Intermediate + dim (`int_*`, `dim_*`) | `definitions/intermediate/` | `retention_model` | internal only |
| Agent marts (`agent_*`) | `definitions/marts/` | `retention_agent` | **Power BI + insight agent** |
| Assertions | `definitions/assertions/` | `retention_model_assertions` | CI / data-quality |

The golden rule: **Power BI and the insight agent read ONLY `retention_agent`.** Everything in
`retention_model` (all `stg_*`, `int_*`, `dim_*`) is plumbing — user-grained, potentially
identifying, and not covered by the metric catalog. The marts are pre-aggregated counts with no
row-level user data.

Design principles baked into every model, worth internalising before you touch the SQL:

- **Counts are stored; rates are computed after filtering.** Marts hold only additive integer counts
  and USD sums. Every rate (read_rate, churn_rate, trade_lift, …) is a `SAFE_DIVIDE` defined once in
  [`../../catalog/metrics.yaml`](../../catalog/metrics.yaml) and applied *after* the consumer filters.
  Never store a rate; never sum a rate.
- **Locked business rules live in one place per rule** and are referenced everywhere (see
  [Locked business rules](#locked-business-rules)). The thresholds are centralised in
  `includes/lifecycle.js`; the "read" and message-rollup definitions live in `int_message_delivery`
  and `stg_braze_events`.
- **Cost safety.** Sharded sources are read by wildcard with a pinned `_TABLE_SUFFIX` floor, and the
  heavy staging models are `incremental` so daily runs only touch recent shards.

Related handover docs live alongside this one in `docs/handover/`; deep dives are linked inline.

---

## Layer flow (lineage)

```mermaid
flowchart TD
  subgraph SRC["Sources (declared in definitions/sources)"]
    au_src["active_users_v2_*"]
    rev_src["revenue_v2_*"]
    ntc_src["events_ntc_v2_*"]
    dep_src["payv2.deposit_succeeded"]
    attr_src["mart_attribution__user"]
    braze_src["braze_currents_data.*"]
    dict_src["braze_canvas_dictionary_raw"]
  end

  subgraph STG["Staging (retention_model)"]
    stg_au["stg_active_users"]
    stg_rev["stg_revenue (ORPHAN)"]
    stg_ntc["stg_ntc"]
    stg_dep["stg_deposits"]
    stg_attr["stg_user_attribution"]
    stg_bz["stg_braze_events"]
    stg_ce["stg_canvas_entry"]
    stg_cs["stg_canvas_steps"]
    stg_dict["stg_braze_canvas_dictionary"]
  end

  subgraph INT["Intermediate + dim (retention_model)"]
    int_ts["int_user_trade_state"]
    int_ds["int_user_deposit_state (ORPHAN)"]
    dim_c["dim_user_cohort"]
    int_aa["int_activation_action"]
    int_md["int_message_delivery"]
    int_cj["int_canvas_journey"]
    int_lc["int_lifecycle_daily"]
  end

  subgraph MART["Agent marts (retention_agent)"]
    m_mp["agent_message_performance"]
    m_ld["agent_lifecycle_distribution"]
    m_lm["agent_lifecycle_movement"]
    m_cj["agent_canvas_journey"]
    m_ci["agent_canvas_incrementality"]
  end

  au_src --> stg_au
  rev_src --> stg_rev
  ntc_src --> stg_ntc
  dep_src --> stg_dep
  attr_src --> stg_attr
  braze_src --> stg_bz
  braze_src --> stg_ce
  braze_src --> stg_cs
  dict_src --> stg_dict

  stg_au --> int_ts
  stg_ntc --> int_ts
  stg_dep --> int_ds
  int_ts --> dim_c
  stg_attr --> dim_c
  stg_au --> int_aa
  stg_dep --> int_aa
  stg_bz --> int_md
  stg_cs --> int_cj
  stg_ce --> int_cj
  stg_dict --> int_cj
  stg_au --> int_lc
  int_ts --> int_lc
  stg_dep --> int_lc

  int_md --> m_mp
  int_aa --> m_mp
  dim_c --> m_mp
  int_lc --> m_ld
  dim_c --> m_ld
  int_lc --> m_lm
  dim_c --> m_lm
  int_cj --> m_cj
  stg_ce --> m_ci
  int_aa --> m_ci
  dim_c --> m_ci
```

Two nodes have **no downstream consumer** and are flagged `ORPHAN` above — see
[Known quirks](#known-quirks-and-orphans).

---

## Staging layer (`definitions/staging/`, dataset `retention_model`)

Staging is a thin, mechanical clean-up of each source: rename columns to house style, cast types,
extract values buried in `properties[]` arrays, pin the shard floor, and dedup. **No business logic**
lives here — the funnel/"read"/lifecycle interpretation all happens downstream. Sharded sources use
the wildcard helper `src.wildcard(dataset, family)` (see [includes/](#includes--shared-helpers)).

### stg_active_users
- **Reads:** `CRM_Data.active_users_v2_*` (wildcard).
- **Config:** `incremental`, `partitionBy: date`, `clusterBy: [user_id]`. Inline assertions
  `uniqueKey [user_id, date]`, `nonNull [user_id, date]`.
- **Grain:** one row per `user_id` × data-`date`.
- **Produces:** `user_id`, `date`, `last_traded_platform` (Swan→ATP normalised), `last_traded_date`,
  `is_active_day`. This is the trading backbone: `last_traded_date` is the single fact the whole
  lifecycle machine is built on.
- **Key logic:** the model standardises on the `date` (data date) column, **not** the shard suffix
  (load date, which lags ~1 day). A single data date can appear in more than one load shard, so it
  dedups to the latest load — the corrected `last_traded_date` supersedes the earlier one:
  ```sql
  QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id, date ORDER BY _TABLE_SUFFIX DESC) = 1
  ```
  On incremental runs the suffix floor is `CURRENT_DATE() - 10 days` (cheap); a full refresh uses
  `vars.tradingStartSuffix`.

### stg_deposits
- **Reads:** `ref("deposit_succeeded")` (non-sharded `payv2.deposit_succeeded`).
- **Config:** `incremental`, `partitionBy: deposit_date`, `clusterBy: [user_id]`.
  `nonNull [user_id, deposit_ts, deposit_date]`.
- **Grain:** one row per successful deposit.
- **Produces:** `deposit_id`, `user_id`, `trading_account_id`, `deposit_ts`, `deposit_date`,
  `amount_native`, `currency_code`, `amount_usd`, `is_first_deposit`.
- **Key logic:** filters on `timestamp` (full history, no nulls), **not** `_PARTITIONTIME` (which
  only starts 2026-02-01 and would silently drop history). The USD-only rule is set here — there is
  no FX source, so USD value is populated only where the account currency is literally USD:
  ```sql
  IF(trading_account_currency_code = 'USD', trading_account_amount, NULL) AS amount_usd
  ```

### stg_revenue
- **Reads:** `CRM_Data.revenue_v2_*` (wildcard).
- **Config:** `incremental`, `partitionBy: event_date`, `clusterBy: [user_id]`.
- **Grain:** one row per revenue event.
- **Produces:** `event_id`, `user_id`, `event_ts`, `event_date`, `revenue_value` (pulled from the
  first `revenue`/`value`/`amount` entry in the `properties[]` array via a correlated `UNNEST`).
- **⚠ Orphan:** built and populated but **no downstream model reads it**. See
  [Known quirks](#known-quirks-and-orphans).

### stg_ntc
- **Reads:** `CRM_Data.events_ntc_v2_*` (wildcard).
- **Config:** `table` (full refresh, small ~114K events). `uniqueKey [user_id]`,
  `nonNull [user_id, ntc_event_date]`.
- **Grain:** one row per `user_id` (first New-To-Client / first-trade event).
- **Produces:** `user_id`, `ntc_event_date` (= `MIN(DATE(event_timestamp))`), `client_type`,
  `ntc_platform` (both extracted from `properties[]`).
- **Key logic:** uses a **wider** suffix floor (`'20250101'`) than the trading floor, because NTC
  history reaches back to 2025-04 — this ensures the first-trade reconciliation downstream sees the
  earliest first-trade signal.

### stg_user_attribution
- **Reads:** `ref("mart_attribution__user")` (non-sharded, ~200K users).
- **Config:** `table`, `clusterBy: [user_id]`. `uniqueKey [user_id]`, `nonNull [user_id]`.
- **Grain:** one row per `user_id`.
- **Produces:** the agreed descriptive cohort fields only — `reporting_date`, `geo_country`,
  `country_code`, `device_category`, `device_os`, `client_type`, `attributed_source`/`_medium`/
  `_campaign`, `registration_timestamp`. Raw identifiers (user_pseudo_id, partner_token, affid,
  promocode) are deliberately **excluded** (PII decision 2026-06-09).
- **Key logic:** defensively keeps the most recent snapshot per user via
  `QUALIFY ROW_NUMBER() … ORDER BY reporting_date DESC = 1`.

### stg_braze_events
- **Reads:** `braze_currents_data.*` — **11 channel families UNION-ed** (email send/delivery/open/
  click/bounce/unsubscribe, push send/open/bounce, in-app impression/click).
- **Config:** `incremental`, `partitionBy: event_date`,
  `clusterBy: [message_id, channel, event_type]`.
- **Grain:** one row per Braze event.
- **Produces:** a long, conformed event stream: `channel`, `event_type`, `external_user_id`,
  `event_ts`/`event_date` (from `TIMESTAMP_SECONDS(time)`), `campaign_id`, `canvas_id`, and the two
  **locked** rollup columns plus MPP/bot diagnostics.
- **Key logic:** a JS `arm()` helper builds each UNION arm; channel-specific columns
  (`is_machine_open`, `is_suspected_bot_click`) are injected per arm and defaulted to
  `CAST(NULL AS BOOL)` elsewhere so every arm is union-compatible. The message rollup key is set here:
  ```sql
  COALESCE(campaign_id, canvas_id) AS message_id,
  IF(campaign_id IS NOT NULL, 'campaign', 'canvas') AS message_type
  ```
  Note the **funnel / "read" interpretation is NOT here** — this model just normalises events;
  `int_message_delivery` interprets them.

### stg_canvas_entry
- **Reads:** `braze_currents_data.canvas_entry_*` (wildcard).
- **Config:** `incremental`, `partitionBy: event_date`, `clusterBy: [canvas_id]`.
- **Grain:** one row per user × canvas-entry instance.
- **Produces:** `canvas_entry_id` (aliased from `id`; this is the instance key referenced by
  `canvas_step_progression.canvas_entry_id`), `external_user_id`, `canvas_id`, `canvas_variation_id`,
  **`in_control_group`** (the only holdout/control signal in Currents), `event_ts`/`event_date`.

### stg_canvas_steps
- **Reads:** `braze_currents_data.canvas_step_progression_*` (wildcard) — the **heaviest family
  (~13 GB)**, hence `incremental` with the suffix always pinned.
- **Config:** `incremental`, `partitionBy: event_date`, `clusterBy: [canvas_id, canvas_entry_id]`.
- **Grain:** one row per step-progression event.
- **Produces:** `step_event_id`, `external_user_id`, `canvas_id`, `canvas_entry_id`,
  `canvas_step_id`, `next_step_id`, `progression_type`, `is_canvas_entry`, `exit_reason`,
  `event_ts`/`event_date`. The journey is a **graph** (`canvas_step_id → next_step_id`), not a linear
  funnel.

### stg_braze_canvas_dictionary
- **Reads:** `ref("braze_canvas_dictionary_raw")` — the **design-time** step dictionary harvested
  from the Braze REST API (not from Currents).
- **Config:** `table`, `clusterBy: [canvas_id]`. `nonNull [canvas_id]`.
- **Grain:** one row per `canvas_id` × `canvas_step_id`.
- **Produces:** `design_step_name`, `step_type` (`message` | `decision_split` | `delay` | …),
  `channels`, and parsed routing (`next_step_ids_json`, `next_step_count`). Used to *label* the
  runtime journey. Refresh by re-running
  [`scripts/harvest_braze_canvas_dictionary.mjs`](#scripts--operational-node-tools) + `bq load`.

---

## Intermediate + dim layer (`definitions/intermediate/`, dataset `retention_model`)

This is where business logic concentrates: trade history is windowed once, the cohort dimension is
built, actions are put in long format for D0-D1 joins, the message funnel is interpreted, and the
lifecycle state machine is materialised per user-day.

### int_user_trade_state
- **Reads:** `stg_active_users`, `stg_ntc`.
- **Config:** `table`, `clusterBy: [user_id]`. `uniqueKey [user_id]`,
  `nonNull [user_id, first_trade_date]`.
- **Grain:** one row per `user_id` (only users with a trade *or* NTC signal appear).
- **Produces:** `first_trade_date`, `first_trade_month`, `last_trade_date`, `lifetime_trade_days`,
  `client_type`, `first_traded_platform`, `last_reactivation_date`, `last_reactivation_depth`,
  `lifetime_reactivation_count`.
- **Key logic:** this model exists to window trade history **once** (the legacy SQL scanned it 6×,
  see refactor 01). The reconciled first trade is the earliest of the observed first trade day and
  the NTC event — using a `2999-12-31` sentinel so `LEAST` ignores the missing side:
  ```sql
  NULLIF(LEAST(COALESCE(t.actual_first_trade_date, DATE '2999-12-31'),
               COALESCE(n.ntc_event_date,          DATE '2999-12-31')), DATE '2999-12-31') AS first_trade_date
  ```
  A `FULL OUTER JOIN` between trade aggregates and NTC keeps users who appear in only one source.
  Reactivation history is derived from inter-trade gaps: `LAG` over distinct trade days gives
  `gap_days`; a gap ≥ `REACTIVATION_GAP_MIN` (8) counts as a reactivation, and its depth label comes
  from `lifecycle.depthFromGap("gap_days")`.

### int_user_deposit_state
- **Reads:** `stg_deposits`.
- **Config:** `table`, `clusterBy: [user_id]`. `uniqueKey [user_id]`,
  `nonNull [user_id, first_deposit_date, last_deposit_date]`.
- **Grain:** one row per `user_id`.
- **Produces:** `first_deposit_date`, `last_deposit_date`, `lifetime_deposit_count`,
  `lifetime_deposit_amount_usd` (USD-only), and `is_funded`:
  ```sql
  MAX(deposit_date) >= DATE_SUB(CURRENT_DATE(), INTERVAL 30 DAY) AS is_funded
  ```
- **⚠ Orphan:** like `stg_revenue`, **nothing `ref()`s this model.** `int_lifecycle_daily` recomputes
  a *historical, per-snapshot-day* funded check directly from `stg_deposits` rather than reusing this
  current-state helper. See [Known quirks](#known-quirks-and-orphans).

### dim_user_cohort
- **Reads:** `int_user_trade_state`, `stg_user_attribution`.
- **Config:** `table`, `clusterBy: [cohort_first_trade_month, cohort_region]`.
  `uniqueKey [user_id]`, `nonNull [user_id]`.
- **Grain:** one row per `user_id`.
- **Produces:** the 8 cohort dimensions — `cohort_first_trade_month`, `cohort_region`,
  `cohort_country_code`, `cohort_device_category`, `cohort_device_os`, `cohort_client_type`,
  `cohort_acq_source`, `cohort_acq_medium`, `cohort_acq_campaign` — plus `has_attribution`.
- **Key logic:** the universe is **traders UNION attributed users** (`UNION DISTINCT`), so
  never-traded prospects still get a cohort row (with a NULL `cohort_first_trade_month`). Attribution
  and trade state are `LEFT JOIN`-ed; every descriptive field falls back to `'Unknown'` when the join
  misses. `client_type` is coalesced across both sources (`a.client_type, ts.client_type, 'Unknown'`).
  Attribution coverage is ~50% today — the pattern where a real trader collapses to `Unknown`
  region/device is a known upstream join defect (see [Known quirks](#known-quirks-and-orphans)).

### int_activation_action
- **Reads:** `stg_active_users`, `stg_deposits`.
- **Config:** `table`, `partitionBy: action_date`, `clusterBy: [user_id, action_type]`.
  `uniqueKey [user_id, action_date, action_type]`.
- **Grain:** one row per `user_id` × `action_date` × `action_type` (`trade` | `deposit`).
- **Produces:** a long-format action table feeding **D0-D1 attribution**. Trade rows come from
  distinct `last_traded_date` days; deposit rows are aggregated per user-day with
  `deposit_amount_usd` (USD-only), `deposit_cnt` (all currencies), and
  `deposit_usd_cnt = COUNTIF(currency_code = 'USD')`.
- **Key logic:** the two funnels are kept **parallel** (trade from `active_users_v2`, deposit from
  `deposit_succeeded`) so a "did they act after reading?" question can be answered per action type.

### int_message_delivery
- **Reads:** `stg_braze_events`.
- **Config:** `table`, `partitionBy: sent_date`, `clusterBy: [message_id, channel]`.
  `uniqueKey [external_user_id, message_id, channel]`.
- **Grain:** one row per `external_user_id` × `message_id` × `channel`.
- **Produces:** the per-recipient funnel — `was_sent`, `was_delivered`, `opened_human`,
  `opened_machine`, `clicked`, **`was_read`**, `unsubscribed`, `bounced`, plus first-event
  timestamps (`sent_ts`/`sent_date`, `first_read_ts`/`first_read_date`).
- **Key logic — this is where the LOCKED "read" definition lives.** The event stream is collapsed
  into boolean flags per recipient, with channel-specific delivered/open semantics:
  ```sql
  -- delivered: email = explicit delivery event; push = send (proxy); in_app = impression
  -- human open: email open EXCLUDING machine_open, OR push open, OR in_app impression
  (f_open_human OR f_click) AS f_read
  ```
  Apple-MPP machine opens (`opened_machine`) are kept **only as a diagnostic** and never count toward
  `was_read`. `LOGICAL_OR` rolls each flag up to the recipient; `MIN(IF(f_read, event_ts, NULL))`
  gives the first-read timestamp that anchors the D0-D1 window.

### int_canvas_journey
- **Reads:** `stg_canvas_steps`, `stg_canvas_entry`, `stg_braze_canvas_dictionary`.
- **Config:** `table`, `partitionBy: journey_date`, `clusterBy: [canvas_id, canvas_step_id]`.
  `uniqueKey [canvas_id, external_user_id, canvas_step_id]`.
- **Grain:** one row per `canvas_id` × `external_user_id` × `canvas_step_id` — i.e. **per user**, per
  step they reached.
- **Produces:** step labels (`runtime_step_name`, `design_step_name`, `step_type`, `step_channels`),
  `step_seq`, `steps_passed_by_user`, `exited_here`/`exit_reason`, and the `in_control_group` flag.
- **Key logic — important correction to the original probe assumption:** `canvas_entry_id` is **not**
  a per-user traversal key (one id is shared by up to ~93K users, validated 2026-06-09). So the
  journey is keyed **per user**: step events are grouped by `(canvas_id, external_user_id,
  canvas_step_id)`, re-entries collapse into one traversal, `step_seq` is a `ROW_NUMBER` over the
  user's steps ordered by first timestamp, and the design dictionary is `LEFT JOIN`-ed on
  `(canvas_id, canvas_step_id)` for labels.

### int_lifecycle_daily
- **Reads:** `stg_active_users`, `int_user_trade_state`, `stg_deposits`.
- **Config:** `incremental`, `partitionBy: snapshot_date`, `clusterBy: [user_id]`.
  `uniqueKey [user_id, snapshot_date]`, `nonNull [user_id, snapshot_date, lifecycle_status]`.
- **Grain:** one row per `user_id` × `snapshot_date`. **NOT agent-readable** (user grain).
- **Produces:** `lifecycle_status`, `days_since_last_trade`, `days_since_first_trade`,
  `at_risk_funded`, `is_funded`.
- **Key logic — the lifecycle state machine.** An `INNER JOIN` to `int_user_trade_state` excludes
  never-traded prospects from the ladder (blueprint B5). A load-boundary guard drops artefacts where
  the snapshot reports a trade dated *after* the snapshot date (`AND au.last_traded_date <= au.date`).
  `is_funded` is recomputed *per snapshot day* by joining `stg_deposits` in a rolling 30-day window
  (`deposit_date BETWEEN snapshot_date - 30d AND snapshot_date`) — this is why the current-state
  `int_user_deposit_state` is not reused. The status is a single documented `CASE` ladder (note the
  **Reactivated branch is checked before Active** so a recent trade after a ≥8-day gap is labelled
  `Reactivated_Dormant{depth}`, not plain `Active`):
  ```sql
  CASE
    WHEN days_since_first_trade <= 7 THEN 'NTC'
    WHEN days_since_last_trade <= 7 AND last_trade_gap_days >= 8
      THEN CONCAT('Reactivated_Dormant', depthFromGap(last_trade_gap_days))
    WHEN days_since_last_trade <= 7                  THEN 'Active'
    WHEN days_since_last_trade BETWEEN 8  AND 14     THEN 'Dormant_7'
    WHEN days_since_last_trade BETWEEN 15 AND 30     THEN 'Dormant_14'
    WHEN days_since_last_trade BETWEEN 31 AND 90     THEN 'Dormant_30'   -- 90 = vars.churnDays
    WHEN days_since_last_trade > 90                  THEN 'Churned'
    ELSE 'Unknown'
  END
  ```
  `at_risk_funded = (days_since_last_trade > churnDays AND is_funded)` — a Churned user who still
  deposited in the last 30 days, i.e. a win-back candidate.

Deep dives: [lifecycle model](../research/final/02-lifecycle-model.md),
[engagement & activation](../research/final/03-engagement-and-activation.md),
[Braze events explained](../research/final/06-braze-events-explained.md), and the verbatim legacy SQL
these models replace under [refactor notes](../investigation/refactor/) (
[01-lifecycle-status-daily](../investigation/refactor/01-lifecycle-status-daily.md),
[02-dormancy-reactivation-events](../investigation/refactor/02-dormancy-reactivation-events.md),
[03-braze-channel-engagement](../investigation/refactor/03-braze-channel-engagement.md)).

---

## Agent marts (`definitions/marts/`, dataset `retention_agent`)

The five consumer marts. All are **additive counts only**; rates come from the catalog. For query
recipes see [`../03-reading-the-agent-marts.md`](../03-reading-the-agent-marts.md).

### 1. agent_message_performance
- **Reads:** `int_message_delivery`, `int_activation_action`, `dim_user_cohort`.
- **Config:** `table`, `partitionBy: period_start`,
  `clusterBy: [message_id, channel, period_grain]`. `uniqueKey` = message_id × channel ×
  period_grain × period_start × all 8 cohort dims.
- **Grain:** `message_id` × `channel` × `period_grain` × `period_start` × 8 cohort dims.
- **Produces:** reach (`users_sent_cnt`, `users_delivered_cnt`), engagement (`opened_human_cnt`,
  `opened_machine_cnt`, `read_cnt`, `clicked_cnt`, `unsubscribed_cnt`, `bounced_cnt`), and D0-D1
  action (`traded_d0d1_cnt`, `deposited_d0d1_cnt`, `deposited_usd_cnt`, `deposit_amount_d0d1_usd`).
- **Key logic:**
  - The funnel is joined to actions per recipient, anchored on the read date:
    `LEFT JOIN int_activation_action … md.first_read_date IS NOT NULL AND aa.action_date BETWEEN
    first_read_date AND first_read_date + 1 day`. Only readers have a `first_read_date`, so only they
    can score a D0-D1 action.
  - The period anchor is `COALESCE(sent_date, first_read_date)` — usually the send date, falling back
    to first read when the send event is missing.
  - The same aggregation is emitted at **both `month` and `week`** grain via a `UNION ALL` of two
    `DATE_TRUNC`s. **Always filter `period_grain`** or you double-count.
  - **Email floor:** `WHERE NOT (channel = 'email' AND period_start < vars.emailStartDate)`
    (default 2026-01-01) drops the Nov–Dec Braze shard-truncation transient where opens outnumber
    deliveries; push/in_app keep the full `startDate` window. A ~1% residual remains, so cap
    `read_rate` at 1.0 downstream.
  - `message_name` has its Braze date prefix stripped (`REGEXP_REPLACE(…, r'^[0-9]+_', '')`).

### 2. agent_lifecycle_distribution
- **Reads:** `int_lifecycle_daily`, `dim_user_cohort`.
- **Config:** `incremental`, `partitionBy: snapshot_date`,
  `clusterBy: [lifecycle_status, cohort_region]`.
- **Grain:** `snapshot_date` × `lifecycle_status` × cohort (first_trade_month × region ×
  client_type — the *core* cohort; the high-cardinality acquisition/device dims are only on
  agent_message_performance).
- **Produces:** `user_cnt`, `at_risk_funded_cnt`.
- **Key logic:** this is a **STOCK** (point-in-time count). Filter to one `snapshot_date`;
  **never `SUM(user_cnt)` across snapshot dates.**

### 3. agent_lifecycle_movement
- **Reads:** `int_lifecycle_daily`, `dim_user_cohort`.
- **Config:** `table`, `partitionBy: period_start`, `clusterBy: [period_grain, cohort_region]`.
- **Grain:** `period_grain` × `period_start` × cohort (first_trade_month × region × client_type).
- **Produces:** `churned_in_period_cnt`, `reactivated_in_period_cnt`, plus the **base populations**
  the rates divide by: `active_at_start_cnt`, `dormant_or_churned_at_start_cnt`.
- **Key logic:** this is a **FLOW**. `LAG(lifecycle_status)` over each user's snapshots detects
  transitions: a churn event is `status = 'Churned' AND prev != 'Churned'`; a reactivation event is
  `status LIKE 'Reactivated%' AND prev NOT LIKE 'Reactivated%'`. Events are counted anywhere in the
  period; the base populations are the status stock on the period's **first day**
  (`WHERE snapshot_date = DATE_TRUNC(...)`). Emitted at both month and week grain — **always filter
  `period_grain`.**

### 4. agent_canvas_journey
- **Reads:** `int_canvas_journey`.
- **Config:** `table`, `clusterBy: [canvas_id]`. `uniqueKey [canvas_id, canvas_step_id]`.
- **Grain:** `canvas_id` × `canvas_step_id` (all-time).
- **Produces:** `canvas_users_total`, `users_reached_cnt` (distinct users at a step),
  `exited_here_cnt`, `avg_step_seq`, and step labels/type/channels.
- **Key logic:** counts are `COUNT(DISTINCT external_user_id)` (user-grained, per the corrected
  entry-id understanding). Drop-off is **reach decline across a branching tree, not a linear funnel**.
  Note `exited_here_cnt` is observed to be 0 everywhere in current data (probes 15/19) — Braze rarely
  emits a populated `exit_reason` — so lean on `users_reached_cnt` vs `canvas_users_total` for
  reach/drop-off analysis.

### 5. agent_canvas_incrementality
- **Reads:** `stg_canvas_entry`, `int_activation_action`, `dim_user_cohort`.
- **Config:** `table`, `clusterBy: [canvas_id, arm]`. `uniqueKey` = canvas_id × cohort × arm.
- **Grain:** `canvas_id` × cohort × `arm` (`control` | `treatment`).
- **Produces:** `users_cnt`, `traded_d0d1_cnt`, `deposited_d0d1_cnt`, `deposited_usd_cnt`,
  `deposit_amount_usd`, `has_holdout_flag`.
- **Key logic — CONDITIONAL mart.** Only canvases that ran a real Braze holdout
  (`in_control_group IS TRUE` in `stg_canvas_entry`) produce rows. `arm` is derived from
  `in_control_group`; the D0-D1 window is anchored on the earliest canvas entry date. In practice this
  is effectively only the **March-2026 Spot Crypto launch** today. For any canvas with **no row**, the
  agent must answer *"no holdout configured — lift not measurable"* and never fabricate lift. Lift
  itself (`trade_lift_d0d1` = treatment rate − control rate) is computed by the catalog.

---

## Assertions (`definitions/assertions/`, dataset `retention_model_assertions`)

Assertions return rows only on failure. Two standalone assertion models supplement the **inline**
`uniqueKey` + `nonNull` checks declared in every `stg`/`int`/`mart` config block.

### assert_agent_enums
Enum and range checks on the marts: `channel ∈ {email, push, in_app}`, `period_grain ∈ {month, week}`
(on both agent_message_performance and agent_lifecycle_movement), `arm ∈ {control, treatment}`,
`lifecycle_status` in the accepted set (including the four `Reactivated_Dormant{7,14,30,90}` labels),
and non-negative counts. Depends on all four count marts.

### assert_catalog_mart_parity
A CI parity gate: it compares `catalog_columns.pairs` (baked from `catalog/dictionary.yaml`) against
the live `retention_agent` `INFORMATION_SCHEMA.COLUMNS`. It fails if a documented column is **missing
in BigQuery** *or* if a mart column is **undocumented** — keeping the dictionary and the marts in
lock-step. Depends on all five marts.

---

## includes/ — shared helpers

- **`src.js`** — source-reference builders for the single project `owox-bi-439508`. `wildcard(dataset,
  family)` returns a backticked `` `project.dataset.family_*` `` FQN for date-sharded families;
  `table(dataset, name)` does the same for a non-sharded table. Centralised so the project id and
  backtick quoting live in one place.
- **`lifecycle.js`** — the **LOCKED** lifecycle thresholds, so no model hard-codes a day boundary:
  `NTC_DAYS=7`, `ACTIVE_MAX=7`, `DORMANT_7_MAX=14`, `DORMANT_14_MAX=30`, `DORMANT_30_MAX=90`,
  `REACTIVATION_GAP_MIN=8`, `FUNDED_WINDOW_DAYS=30`. Plus `depthFromGap(gapExpr)`, a `CASE` builder
  that maps an inter-trade gap to the depth label (`'7'`/`'14'`/`'30'`/`'90'`). `churnDays` is the one
  *tunable* boundary and comes from `workflow_settings.yaml` vars, not this file.
- **`catalog_columns.js`** — **AUTO-GENERATED** from `catalog/dictionary.yaml` by
  `scripts/gen_catalog_include.mjs`. It is a static `{ pairs: [{table, column}, …] }` array (the
  Dataform vm2 sandbox has no `fs`, so the dictionary must be baked in at build time). Do **not** edit
  by hand — edit the YAML and regenerate. It is consumed by `assert_catalog_mart_parity`.

---

## catalog/ — the metric source of truth

- **`catalog/metrics.yaml`** — ~16 KPI/rate formulas, the single source of KPI truth for the insight
  agent. Each entry has a definition, `formula` (a `SUM(num)/SUM(den)` shape applied with
  `SAFE_DIVIDE`), grain, allowed `filters`, `source_mart`, and an `example_sql`. Covers `read_rate`,
  `ctr`, `delivery_rate`, `bounce_rate`, `unsub_rate`, `machine_open_share`, `trade_rate_d0d1`,
  `deposit_rate_d0d1`, `deposit_value_d0d1_usd`, `churn_rate`, `reactivation_rate`,
  `lifecycle_status_count`, `at_risk_funded_share`, `step_reach_share`, `step_dropoff_share`,
  `trade_lift_d0d1`, `deposit_lift_d0d1`. Also carries the `locked_definitions` block copied verbatim
  from the blueprint. **Rates are computed after filtering, never stored** — and a metric must exist
  here before the agent may answer it.
- **`catalog/dictionary.yaml`** — the per-column agent data dictionary: one entry per agent-readable
  column with grain, join_keys, allowed_filters, description, and an `is_pii: false` marker. It is the
  input to both the auto-generated include and the drift/mirror scripts.

See [`../../catalog/metrics.yaml`](../../catalog/metrics.yaml) and
[`../../catalog/dictionary.yaml`](../../catalog/dictionary.yaml).

---

## scripts/ — operational Node tools

Plain Node ESM (`.mjs`), **no dependencies** (regex over the controlled YAML, `bq`/`execFileSync` for
BigQuery), so they run without an `npm install`.

- **`harvest_braze_canvas_dictionary.mjs`** — refreshes the design-time canvas step dictionary from
  the Braze REST API (`/canvas/list` + `/canvas/details`, host `rest.iad-06.braze.com`) and writes
  NDJSON for `bq load` into `braze_canvas_dictionary_raw`. Reads `BRAZE_API_KEY`/`BRAZE_REST_HOST`
  from a git-ignored `.env`; never prints the key.
- **`gen_catalog_include.mjs`** — regenerates `includes/catalog_columns.js` from
  `catalog/dictionary.yaml`. **Run before `dataform compile`** whenever the dictionary changes.
- **`check_catalog_drift.mjs`** — the CI gate: verifies every dictionary column resolves to a real
  `agent_*` mart column and vice-versa, and that each metric's `source_mart` and filter columns exist.
  Run *after* the marts are built (exit 0 = in sync, 1 = drift).
- **`mirror_descriptions.mjs`** — pushes the dictionary's column descriptions into the BigQuery column
  descriptions on the agent marts (table-level descriptions come from each model's `description`).

---

## Locked business rules

These are non-negotiable definitions; they appear identically in the SQL, `includes/lifecycle.js`, and
`catalog/metrics.yaml` `locked_definitions`. State them exactly when documenting or querying.

1. **Message rollup.** `message_id = COALESCE(campaign_id, canvas_id)`;
   `message_type = 'campaign'` if `campaign_id` is present else `'canvas'`. Set in `stg_braze_events`.
2. **"Read" = human open OR click.** Human open excludes Apple-MPP machine opens. Machine opens
   (`opened_machine`) are a **diagnostic only** and are **never** counted as read. Set in
   `int_message_delivery` (`f_read = f_open_human OR f_click`).
3. **Per-channel delivered / opened semantics.** Delivered: email = explicit delivery event; push =
   send (a proxy — push has no delivery event); in_app = impression. Opened-human: email = open
   excluding machine_open; push = open; in_app = impression.
4. **Lifecycle ladder** (days since last trade): `NTC` ≤ 7d of first trade; `Active` ≤ 7d;
   `Dormant_7` = 8–14d; `Dormant_14` = 15–30d; `Dormant_30` = 31–90d; `Churned` > 90d (tunable
   `vars.churnDays`); `Reactivated_Dormant{depth}` = traded again after a dormant/churned gap (depth
   carried from the gap length). Thresholds locked in `includes/lifecycle.js`.
5. **at_risk_funded** = `Churned` AND a successful deposit within the last 30 days — a win-back
   candidate.
6. **D0-D1 window** = the action-signal day (the message read, or canvas entry for incrementality) or
   the next day, because trade/deposit data is daily. Two parallel funnels: trade (from
   `active_users_v2`) and deposit (from `payv2.deposit_succeeded`).
7. **Cohort** = first-trade month × region × acquisition, from `mart_attribution__user`. Identity
   bridge `external_user_id = user_id`, `LEFT`-joined to keep the prospect tail. ~50% attribution
   coverage — misses fall back to `'Unknown'`.
8. **USD-only value.** `*_usd` columns cover USD-currency deposits only (deposits are multi-currency
   and there is no FX source). `*_cnt` columns count deposits in all currencies; `deposited_usd_cnt`
   isolates the USD ones.

---

## Known quirks and orphans

- **`stg_revenue` has no downstream consumer.** It is built and populated but nothing `ref()`s it.
  Either wire revenue into the model (e.g. an LTV/value dimension) or drop it to save a daily
  incremental build. (Flagged in the shared handover brief.)
- **`int_user_deposit_state` is *also* orphaned.** No model `ref()`s it — a grep of `definitions/`
  finds references to `int_user_trade_state` only. `int_lifecycle_daily` recomputes a per-snapshot-day
  funded check straight from `stg_deposits`, so this current-state helper (with `is_funded`,
  `lifetime_deposit_amount_usd`, etc.) is dead code in the DAG. Consider deleting it or repointing a
  consumer at it. *(Found while verifying this doc — not in the original brief.)*
- **Unknown-attribution join defect.** A block of real traders collapse to `Unknown` region/device
  in `dim_user_cohort` because the attribution source failed to join, even though `client_type` (from
  a different source) succeeds. These are not ghost users — see the unknown-attribution probe
  (probe 18) and reports.
- **No standing Braze holdout** beyond the March-2026 Spot Crypto launch, so causal lift is not
  measurable elsewhere (agent_canvas_incrementality is empty for other canvases). See the
  enable-holdouts recommendation.
- **`exited_here_cnt` is effectively 0** on agent_canvas_journey (Braze rarely populates
  `exit_reason`); use reach decline for drop-off analysis (probes 15/19).

---

## Lifecycle state machine

The daily state each traded user is assigned in `int_lifecycle_daily` (thresholds from
`includes/lifecycle.js`; `> 90d` uses `vars.churnDays`). `at_risk_funded` is an attribute of a Churned
user, not a separate ladder state.

```mermaid
flowchart LR
  NTC["NTC (within 7d of first trade)"]
  Active["Active (last trade <=7d)"]
  D7["Dormant_7 (8-14d)"]
  D14["Dormant_14 (15-30d)"]
  D30["Dormant_30 (31-90d)"]
  Churned["Churned (>90d, tunable churnDays)"]
  React["Reactivated_Dormant{depth} (traded after >=8d gap)"]
  Risk["at_risk_funded (Churned AND deposit in last 30d)"]

  NTC -->|"7d since first trade elapse"| Active
  Active -->|"no trade 8-14d"| D7
  D7 -->|"reaches 15-30d"| D14
  D14 -->|"reaches 31-90d"| D30
  D30 -->|"passes 90d"| Churned
  D7 -->|"trades again"| React
  D14 -->|"trades again"| React
  D30 -->|"trades again"| React
  Churned -->|"trades again"| React
  React -->|"stays within 7d"| Active
  Churned -->|"deposit in last 30d"| Risk
```

---

## See also

- [`../research/final/02-lifecycle-model.md`](../research/final/02-lifecycle-model.md) — lifecycle rationale
- [`../research/final/03-engagement-and-activation.md`](../research/final/03-engagement-and-activation.md) — funnel & D0-D1
- [`../research/final/06-braze-events-explained.md`](../research/final/06-braze-events-explained.md) — Braze event families
- [`../research/final/01-data-landscape.md`](../research/final/01-data-landscape.md) — source datasets
- [`../research/final/05-agent-friendly-data.md`](../research/final/05-agent-friendly-data.md) — agent/catalog design
- [`../blueprint/01-overview.md`](../blueprint/01-overview.md), [`../blueprint/02-agent-and-marts.md`](../blueprint/02-agent-and-marts.md) — the build blueprint (B4/B5)
- [`../investigation/refactor/`](../investigation/refactor/) — verbatim legacy SQL these models replace
- [`../03-reading-the-agent-marts.md`](../03-reading-the-agent-marts.md) — how to query the marts
- [`../04-production-readiness-plan.md`](../04-production-readiness-plan.md) — productionisation roadmap
- [`../../catalog/metrics.yaml`](../../catalog/metrics.yaml), [`../../catalog/dictionary.yaml`](../../catalog/dictionary.yaml), [`../../workflow_settings.yaml`](../../workflow_settings.yaml), [`../../CLAUDE.md`](../../CLAUDE.md)
