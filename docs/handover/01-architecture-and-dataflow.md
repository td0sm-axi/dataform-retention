# Handover 01 — Architecture & data flow (the big picture)

> **Read this first.** This is the map of the whole retention data model: where the data comes
> from, how it flows through the Dataform layers, what lands in which BigQuery dataset, and who
> reads what. Once you have this mental model, the sibling docs drill into the details:
> [00 — index & orientation](00-index.md),
> [02 — sources & final data](02-sources-and-final-data.md),
> [03 — transformation layers](03-transformation-layers.md),
> [04 — operations runbook](04-operations-runbook.md),
> and [05 — review & open items](05-review-and-open-items.md).
> The consumer/query guide is [../03-reading-the-agent-marts.md](../03-reading-the-agent-marts.md)
> and the productionisation roadmap is [../04-production-readiness-plan.md](../04-production-readiness-plan.md).
>
> Background reading that this doc deliberately does **not** duplicate:
> [data landscape](../research/final/01-data-landscape.md),
> [blueprint overview](../blueprint/01-overview.md),
> [agent & marts spec](../blueprint/02-agent-and-marts.md),
> and the metric contract in [../../catalog/metrics.yaml](../../catalog/metrics.yaml).

This document cites **structural** facts only (grains, columns, business rules). Any live figure
(row counts, freshness dates) lives in the [health snapshot](05-review-and-open-items.md) and its
probe [`../investigation/probes/20-handover-health-snapshot.md`](../investigation/probes/20-handover-health-snapshot.md) — do not
treat any number quoted here as a live count.

---

## 1. What this project is

A [Dataform](https://cloud.google.com/dataform) project that turns raw BigQuery data on **trading
activity, deposits, and Braze messaging (Currents)** into a small, documented, agent-and-BI-friendly
data model. Everything runs in Google BigQuery, project **`owox-bi-439508`**, location **`EU`**,
compiled with **Dataform Core 3.0.59** (see [`../../workflow_settings.yaml`](../../workflow_settings.yaml)).

The pipeline is the classic three-tier dbt/Dataform shape — **staging → intermediate → marts** —
plus a source-declaration layer above it and an assertion layer hanging off it. The end consumers are
a **Power BI dashboard** and an **insight agent**, both of which read one, and only one, dataset.

For how to actually run it (CLI setup, credentials, compile/run commands), see
[handover 04 — operations runbook](04-operations-runbook.md); it is not repeated here.

---

## 2. The three output datasets — who reads each

Dataform writes into three BigQuery datasets in `owox-bi-439508`. This split is the single most
important governance fact in the project, so internalise it first:

| Dataset | Contents | Who may read it |
|---|---|---|
| **`retention_model`** | **Plumbing.** Every `stg_*`, `int_*`, and `dim_*` model. This is the model's internals: cleaned sources, conformed business entities, the row-level lifecycle state machine. | The model itself (downstream Dataform models), and engineers debugging. **Not** for Power BI or the agent. |
| **`retention_agent`** | **The 5 consumer marts** (`agent_*`). Wide, additive, documented, no raw PII. | **Power BI and the insight agent read ONLY this dataset.** This is the published contract. |
| **`retention_model_assertions`** | **Assertion outputs** — the tables Dataform materialises when a data-quality check fails. | CI / whoever is triaging a failed run. Not a consumer surface. |

These are set in `workflow_settings.yaml` as `defaultDataset: retention_model` and
`defaultAssertionDataset: retention_model_assertions`; the marts override `schema: "retention_agent"`
in their own `config` blocks (you can see this at the top of every file under `definitions/marts/`).

**Why the hard wall between `retention_model` and `retention_agent`?** The intermediate layer is
*row-grained* — `int_lifecycle_daily`, for example, is one row per user per day and contains
`user_id` (PII-adjacent, and hundreds of millions of rows). Exposing that to an LLM or a dashboard is
both a privacy risk and a performance footgun. The marts are pre-aggregated to safe grains (cohort
dimensions, period buckets, message/canvas IDs — no `user_id`), documented in a catalog, and enum-
checked. So the rule for the successor is simple: **if Power BI or the agent needs a new field,
it has to surface through `retention_agent`, not by reaching into `retention_model`.**

---

## 3. End-to-end lineage

This is the centrepiece of the document: the full path from raw sources to marts. Rather than one
dense graph, it is split into four readable views — an **overview** (3.1), the two detailed
pipelines that run in parallel (**trading & lifecycle**, 3.2; **Braze messaging & canvas**, 3.3), and
the shared **publish & governance** layer where both pipelines converge (3.4). Edges are labelled with
what each hop does or joins on.

The two pipelines are not fully independent: the trading side builds two entities —
**`dim_user_cohort`** (the shared cohort dimension) and **`int_activation_action`** (the D0-D1
trade/deposit action source) — that the Braze marts also consume. Those two hand-offs are drawn as
cross-reference nodes in each pipeline so you can follow them across the split.

### 3.1 Overview — two domains into one published contract

```mermaid
flowchart LR
  subgraph SRC["Raw sources (BigQuery)"]
    TSRC["Trading: CRM_Data.* + payv2.deposit_succeeded + attribution"]
    BSRC["Braze: braze_currents_data.* + canvas dictionary"]
  end

  subgraph RM["retention_model (plumbing)"]
    TP["Trading & lifecycle pipeline (see 3.2)"]
    BP["Braze messaging & canvas pipeline (see 3.3)"]
  end

  RA["retention_agent (5 consumer marts)"]
  ASRT["Assertions (retention_model_assertions)"]
  CONS["Power BI + Insight agent"]

  TSRC -->|"stage, conform"| TP
  BSRC -->|"stage, conform"| BP
  TP -->|"cohort + activation shared with 3.3"| BP
  TP -->|"lifecycle marts"| RA
  BP -->|"message + canvas marts"| RA
  RA -->|"enum + parity gates"| ASRT
  RA -->|"read only"| CONS
```

### 3.2 Trading & lifecycle pipeline

Sources in `CRM_Data` and `payv2`, plus the attribution mart, flow through staging into the conformed
user-state entities and the daily lifecycle state machine, ending in the two lifecycle marts. The
`dim_user_cohort` and `int_activation_action` nodes also feed the Braze marts (picked up in 3.3).

```mermaid
flowchart TB
  subgraph SRC["Sources - declared in definitions/sources/declarations.js"]
    AU["CRM_Data.active_users_v2_* (sharded)"]
    REV["CRM_Data.revenue_v2_* (sharded)"]
    NTC["CRM_Data.events_ntc_v2_* (sharded)"]
    DEP["payv2.deposit_succeeded (ref-able)"]
    ATTR["user_attribution_model.mart_attribution__user (ref-able)"]
  end

  subgraph STG["Staging - dataset retention_model"]
    s_au["stg_active_users"]
    s_rev["stg_revenue (no downstream consumer)"]
    s_ntc["stg_ntc"]
    s_dep["stg_deposits"]
    s_attr["stg_user_attribution"]
  end

  subgraph INT["Intermediate + dim - dataset retention_model"]
    i_trade["int_user_trade_state"]
    i_dep["int_user_deposit_state"]
    i_cohort["dim_user_cohort"]
    i_act["int_activation_action"]
    i_life["int_lifecycle_daily"]
  end

  subgraph MART["Lifecycle marts - dataset retention_agent"]
    m_dist["agent_lifecycle_distribution (stock)"]
    m_move["agent_lifecycle_movement (flow)"]
  end

  XOUT["Shared with Braze marts (3.3): dim_user_cohort + int_activation_action"]

  AU -->|"wildcard _TABLE_SUFFIX, dedup by load"| s_au
  REV -->|"wildcard _TABLE_SUFFIX"| s_rev
  NTC -->|"wildcard, first-NTC per user"| s_ntc
  DEP -->|"ref(), USD amounts"| s_dep
  ATTR -->|"ref(), latest reporting_date"| s_attr

  s_au -->|"trade history"| i_trade
  s_ntc -->|"first-trade reconcile"| i_trade
  s_dep -->|"funded flag"| i_dep
  s_attr -->|"region, acquisition"| i_cohort
  i_trade -->|"first-trade month"| i_cohort
  s_au -->|"trade actions"| i_act
  s_dep -->|"deposit actions"| i_act
  s_au -->|"daily snapshots"| i_life
  i_trade -->|"recency, depth"| i_life
  s_dep -->|"at_risk_funded"| i_life

  i_life -->|"stock snapshot"| m_dist
  i_cohort -->|"cohort dims"| m_dist
  i_life -->|"LAG flow"| m_move
  i_cohort -->|"cohort dims"| m_move

  i_cohort -->|"cohort dims"| XOUT
  i_act -->|"D0-D1 actions"| XOUT
```

### 3.3 Braze messaging & canvas pipeline

The Braze Currents families and the harvested canvas dictionary flow through staging into the
per-user message funnel and the user-grained canvas journey, ending in three marts. Two of those marts
(`agent_message_performance`, `agent_canvas_incrementality`) also join the cohort dimension and the
D0-D1 action source built in 3.2 — shown here as the two dashed cross-reference inputs.

```mermaid
flowchart TB
  subgraph SRC["Sources - declared in definitions/sources/declarations.js"]
    BRZ["braze_currents_data.* (11 channel families, sharded)"]
    CENT["braze_currents_data.canvas_entry_* (sharded)"]
    CSP["braze_currents_data.canvas_step_progression_* (sharded, ~13 GB)"]
    DICT["retention_model.braze_canvas_dictionary_raw (ref-able)"]
  end

  subgraph STG["Staging - dataset retention_model"]
    s_brz["stg_braze_events"]
    s_cent["stg_canvas_entry"]
    s_csp["stg_canvas_steps"]
    s_dict["stg_braze_canvas_dictionary"]
  end

  subgraph INT["Intermediate - dataset retention_model"]
    i_msg["int_message_delivery"]
    i_jrny["int_canvas_journey"]
  end

  subgraph MART["Message + canvas marts - dataset retention_agent"]
    m_msg["agent_message_performance"]
    m_canvas["agent_canvas_journey"]
    m_incr["agent_canvas_incrementality"]
  end

  XC["dim_user_cohort (from 3.2)"]
  XA["int_activation_action (from 3.2)"]

  BRZ -->|"wildcard, 11 families UNION"| s_brz
  CENT -->|"wildcard, holdout flag"| s_cent
  CSP -->|"wildcard, pin suffix"| s_csp
  DICT -->|"ref(), design dictionary"| s_dict

  s_brz -->|"funnel per user x message"| i_msg
  s_csp -->|"step path"| i_jrny
  s_cent -->|"entry, holdout"| i_jrny
  s_dict -->|"step labels"| i_jrny

  i_msg -->|"funnel flags"| m_msg
  XC -.->|"cohort dims"| m_msg
  XA -.->|"D0-D1 action"| m_msg
  i_jrny -->|"step reach"| m_canvas
  s_cent -->|"control vs treatment"| m_incr
  XA -.->|"D0-D1 lift"| m_incr
  XC -.->|"cohort dims"| m_incr
```

### 3.4 Publish & governance — marts, assertions, consumers

Both pipelines converge on the five marts in `retention_agent`. The assertion layer reads the finished
marts and fails the run on a contract violation; nothing flows *out* of assertions. Power BI and the
insight agent read the marts and nothing else.

```mermaid
flowchart LR
  subgraph MART["Consumer marts - dataset retention_agent"]
    m_msg["agent_message_performance"]
    m_dist["agent_lifecycle_distribution"]
    m_move["agent_lifecycle_movement"]
    m_canvas["agent_canvas_journey"]
    m_incr["agent_canvas_incrementality"]
  end

  subgraph ASRT["Assertions - dataset retention_model_assertions"]
    a_enum["assert_agent_enums"]
    a_parity["assert_catalog_mart_parity"]
  end

  PBI["Power BI dashboard"]
  AGENT["Insight agent"]

  m_msg -->|"enum, parity checks"| a_enum
  m_dist --> a_enum
  m_move --> a_enum
  m_canvas --> a_enum
  m_incr --> a_enum
  m_msg --> a_parity
  m_dist --> a_parity
  m_move --> a_parity
  m_canvas --> a_parity
  m_incr --> a_parity

  m_msg -->|"read only"| PBI
  m_dist --> PBI
  m_move --> PBI
  m_canvas --> PBI
  m_incr --> PBI
  m_msg -->|"read only"| AGENT
  m_dist --> AGENT
  m_move --> AGENT
  m_canvas --> AGENT
  m_incr --> AGENT
```

A few things to read off these diagrams:

- **Sources split two ways.** The three `(ref-able)` tables (`deposit_succeeded`,
  `mart_attribution__user`, `braze_canvas_dictionary_raw`) are ordinary tables consumed with
  Dataform's `ref()`. Everything marked `(sharded)` is a **date-sharded family** — a set of daily
  tables like `active_users_v2_20250708`, `..._20250709`, … — which Dataform cannot `ref()`, so
  staging reads them through a `_*` wildcard instead (section 5). The `declarations.js` file exists
  to document *both* kinds so the lineage graph is complete even though wildcards are not real nodes
  in Dataform's DAG.
- **`stg_revenue` is a dead end** (3.2). It is built (from `revenue_v2_*`) but nothing downstream
  reads it yet. That is a known open item — see [handover 05](05-review-and-open-items.md).
- **`dim_user_cohort` fans out to four of the five marts** — the two lifecycle marts in 3.2 and the
  message/incrementality marts in 3.3 (the `XC`/cross-reference hand-off). It is the shared cohort
  dimension, joined in on `user_id`. That single join is where "Unknown" dimensions come from
  (section 6).
- **`int_activation_action` is the other shared entity** (the `XA` hand-off): built on the trading
  side from trades and deposits, it supplies the D0-D1 action counts to both `agent_message_performance`
  and `agent_canvas_incrementality`.
- **Assertions do not transform data** (3.4). They read the finished marts and fail the run if a
  contract is violated. Nothing flows *out* of them into a consumer.

The blueprint's [conceptual target architecture](../blueprint/01-overview.md) (Part B2) shows an
earlier naming (`mart_lifecycle_daily`, `mart_engagement_funnel`, …); the built model renamed those to
the `agent_*` marts above and split lifecycle into a **stock** mart and a **flow** mart. Where the
blueprint and the code disagree, the code (these diagrams) wins.

---

## 4. The layers, in one paragraph each

The mechanics of each model live in [handover 03](03-transformation-layers.md); this is just enough
to make the diagram legible.

- **Sources (`definitions/sources/declarations.js`).** Pure documentation + governance: `declare()`
  calls that register every input so lineage and the source-freshness story are explicit. No SQL.
- **Staging (`definitions/staging/`, dataset `retention_model`).** One cleaned, typed, shard-pinned
  model per source. Rename columns, cast types (`time` INT64 → `TIMESTAMP_SECONDS`), normalise the
  legacy `Swan → ATP` platform alias, derive `message_id = COALESCE(campaign_id, canvas_id)`, dedup
  shard overlaps. **No business logic.** Example: `stg_active_users` reads the `active_users_v2_*`
  wildcard, keeps one row per `(user_id, date)` via
  `QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id, date ORDER BY _TABLE_SUFFIX DESC) = 1` (latest
  load wins).
- **Intermediate + dim (`definitions/intermediate/`, dataset `retention_model`).** Conformed business
  entities. `int_user_trade_state` / `int_user_deposit_state` collapse activity to one row per user;
  `dim_user_cohort` is the shared cohort dimension; `int_message_delivery` builds the per-user-per-
  message funnel and locks the "read" definition; `int_activation_action` is the D0-D1 action source;
  `int_canvas_journey` rebuilds user-grained canvas paths; `int_lifecycle_daily` is the row-level
  daily lifecycle state machine. All row- or user-grained — **not consumer-readable.**
- **Marts (`definitions/marts/`, dataset `retention_agent`).** Five wide, additive, pre-aggregated
  facts — the published contract (section 7).
- **Assertions (`definitions/assertions/`, dataset `retention_model_assertions`).** `assert_agent_enums`
  (value/range checks) and `assert_catalog_mart_parity` (catalog-vs-live-schema CI gate), plus inline
  `uniqueKey`/`nonNull` assertions declared in the `config` block of every stg/int/mart model.

---

## 5. Incremental, partition & clustering strategy

This is where the cost-safety and performance design lives. Three mechanisms work together.

### 5.1 Reading sharded sources via `_TABLE_SUFFIX`

The heavy sources (`CRM_Data.*_v2_*`, `braze_currents_data.*`) are **date-sharded**: one physical
table per day, suffixed `YYYYMMDD`. Staging reads a whole family with a wildcard and filters on the
pseudo-column `_TABLE_SUFFIX` so BigQuery only scans the shards you need. The
`includes/src.js` helper `wildcard(dataset, family)` builds the backticked
`` `owox-bi-439508.CRM_Data.active_users_v2_*` `` FQN. **Always pin a suffix floor** — the heaviest
family, `canvas_step_progression_*` (~13 GB), will scan the whole thing if you forget.

The suffix floors are `vars` in `workflow_settings.yaml` so a full backfill and a quick validation run
can share one code path:

- `tradingStartSuffix: "20250708"` — earliest `active_users_v2_*` shard.
- `brazeStartSuffix: "20251113"` — earliest `braze_currents_data.*` shard.
- `startDate: "2025-07-08"` — the ISO lower bound applied to the *data date* column (not the suffix).

### 5.2 Incremental models: pin ~10 days vs full-refresh floor

Models declared `type: "incremental"` (e.g. `stg_active_users`, `stg_deposits`, `stg_braze_events`,
`stg_canvas_steps`, `int_lifecycle_daily`, `agent_lifecycle_distribution`) use Dataform's `incremental()`
switch to scan a small trailing window on a normal run and the full history only on a
`--full-refresh`. The pattern in `stg_active_users` is the canonical one:

```sql
WHERE _TABLE_SUFFIX >= ${when(incremental(),
        `FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL 10 DAY))`,  -- incremental: last ~10 days
        `'${dataform.projectConfig.vars.tradingStartSuffix}'`)}             -- full refresh: source floor
  AND date >= DATE('${dataform.projectConfig.vars.startDate}')
  ${when(incremental(), `AND date > (SELECT MAX(date) FROM ${self()})`)}
```

So an incremental run reads only the **last ~10 shards** (the ~1-day load lag plus a safety margin for
late-arriving corrections) and appends rows newer than what is already materialised; a full refresh
falls back to the **`*StartSuffix` floor var** and rebuilds from the beginning. Tune the window or the
floors at run time with `--vars=...`.

### 5.3 Partition & cluster columns per layer

Every materialised model sets `bigquery.partitionBy` (and usually `clusterBy`) so consumer queries
prune to a date range and cluster on the key they filter/join on:

| Layer / model | `partitionBy` | `clusterBy` |
|---|---|---|
| `stg_active_users` | `date` | `user_id` |
| `stg_deposits` | `deposit_date` | — |
| `int_activation_action` | `action_date` | — |
| `int_message_delivery` | `sent_date` | — |
| `int_canvas_journey` | `journey_date` | — |
| `int_lifecycle_daily` | `snapshot_date` | `user_id` |
| `agent_message_performance` | `period_start` | `message_id, channel, period_grain` |
| `agent_lifecycle_distribution` | `snapshot_date` | (cohort dims) |
| `agent_lifecycle_movement` | `period_start` | — |
| `agent_canvas_journey` | — | `canvas_id` |
| `agent_canvas_incrementality` | — | `canvas_id, arm` |

The rule of thumb: staging/int partition on the **event/data date**, marts partition on the
**reporting period** (`period_start` or `snapshot_date`) and cluster on the primary lookup key a BI
filter would hit first (message, canvas, or the period grain).

---

## 6. The identity bridge

The whole model hinges on one join key. Braze Currents identifies a person by **`external_user_id`**;
CRM/trading data identifies the same person by **`user_id`**. The project treats them as equal:

> **`external_user_id` (Braze) = `user_id` (CRM).**

This bridge is always a **LEFT join** from the trading/CRM side, deliberately, so the **prospect tail**
(people Braze messaged who have not traded — or people who traded but were not matched) is never
dropped. Two coverage facts frame every engagement number in the model:

- **~89% Braze → CRM match (a floor).** About one in ten Braze events cannot be tied to a trader.
  Because the join is LEFT, these still count in reach/engagement; they simply carry no cohort dims.
- **~50% attribution coverage.** Only about half of users match a row in
  `user_attribution_model.mart_attribution__user`, the source of region and acquisition. When a user
  does not match, `dim_user_cohort` (and the marts joining it) fill the cohort columns with the literal
  string **`'Unknown'`** (see the `COALESCE(..., 'Unknown')` in `agent_message_performance.sqlx`).

So when a Power BI slice shows a large **`Unknown` region / device** bucket, that is *by design* — it
is the un-attributed half of the user base, not missing data. **Important caveat:** part of that
`Unknown` bucket is a genuine upstream **join defect** — a block of real, actively-trading users
collapse to `Unknown` region/device because the attribution *source* failed to join (their
`client_type`, sourced elsewhere, still resolves). See probe 18 and
[handover 05](05-review-and-open-items.md) for the honest accounting. Treat `Unknown` as "attribution
not resolved," not "prospect."

---

## 7. Core design principle — counts stored, rates computed

This is the design decision that makes the marts both additive and trustworthy, so state it plainly:

> **Marts store additive integer counts (and additive USD sums). Rates are never stored — they are
> computed *after* filtering, from the formulas in [`../../catalog/metrics.yaml`](../../catalog/metrics.yaml).**

Concretely, `agent_message_performance` stores `read_cnt`, `users_delivered_cnt`, `clicked_cnt`,
`traded_d0d1_cnt`, `deposit_amount_d0d1_usd`, and so on — every one of which is safe to `SUM()` across
any combination of dimensions. It does **not** store `read_rate`. `read_rate` is defined once, in
`metrics.yaml`, as `SAFE_DIVIDE(SUM(read_cnt), SUM(users_delivered_cnt))`. The reason: a rate is only
correct at the grain you finally slice to. If you stored `read_rate` per row and then averaged it
across cohorts you would get a wrong (unweighted) answer; if you store the numerator and denominator
separately and divide *after* the `GROUP BY`, you always get the right weighted rate. There are ~16
such formulas (read_rate, ctr, delivery_rate, churn_rate, reactivation_rate, trade_rate_d0d1,
step_reach_share, trade_lift_d0d1, …), all `SUM(numerator) / SUM(denominator)` with `SAFE_DIVIDE`.

The corollary is the project's governance backbone:

> **The catalog is the single source of truth.** `catalog/metrics.yaml` owns every rate formula and
> `catalog/dictionary.yaml` owns every mart column (grain, join keys, allowed filters, descriptions).
> `includes/catalog_columns.js` is **auto-generated** from the dictionary
> (`scripts/gen_catalog_include.mjs`), and `assert_catalog_mart_parity` fails CI if the catalog and the
> live `retention_agent` schema drift apart (a documented column that is missing, or a live column that
> is undocumented). So the catalog cannot silently fall out of date with the tables.

Two consequences the successor must respect when querying or extending the marts:

- **Always filter `period_grain`** (`month` vs `week`) in `agent_message_performance` and
  `agent_lifecycle_movement` — the mart emits both grains as separate rows, so failing to filter
  double-counts everything.
- **Never `SUM` `agent_lifecycle_distribution` across `snapshot_date`** — it is a *stock*
  (point-in-time) snapshot, not a flow; summing days multiplies the same users.

Deposit values ending in `_usd` cover **USD-currency deposits only** (there is no FX source);
`_cnt` measures cover all currencies. The email channel in `agent_message_performance` is floored at
`vars.emailStartDate` (default `2026-01-01`) to drop the Nov–Dec `read > delivered` transient caused by
the Braze shard floor. See [the agent-marts reading guide](../03-reading-the-agent-marts.md) for the full query guide.

---

## 8. How the pieces relate — the narrative

Put together, the flow reads like this. **Raw operational data** lands in BigQuery from three worlds —
trading/NTC/revenue snapshots in `CRM_Data`, deposits in `payv2`, and messaging events in
`braze_currents_data` — plus a per-user attribution mart and a design-time Braze canvas dictionary.
**Staging** takes each of those, one model per source, and does nothing but clean it: pin the right
shards, cast the timestamps, standardise the enums, dedup the overlaps. **Intermediate** then applies
the actual business logic once, in the right place: it reconciles first-trade dates, decides who is
"funded," builds the cohort dimension, defines what "read" and "action in D0-D1" mean, rebuilds canvas
journeys, and runs the daily lifecycle state machine. Everything up to here lives in `retention_model`
and is invisible to consumers.

The **five marts** in `retention_agent` are the deliverable. Each answers one family of business
questions at a safe, additive grain: **message performance** (reach → engagement → D0-D1 action, by
message × channel × period × cohort), **lifecycle distribution** (how many users sit in each stage
today), **lifecycle movement** (who churned / reactivated over a period), **canvas journey** (step-by-
step reach through a canvas tree), and **canvas incrementality** (control-vs-treatment lift, only where
a real Braze holdout exists). They share the cohort dimension, store only counts, and expose no
`user_id`. Sitting on top, the **assertions** enforce the enum ranges and the catalog↔schema parity so
the contract cannot rot.

Finally, **Power BI and the insight agent** connect to `retention_agent` and nothing else. Power BI
builds the dashboard visuals; the agent answers ad-hoc questions. Both compute any rate they need on
the fly from `catalog/metrics.yaml` over the stored counts, filtering `period_grain` (and respecting
the stock-vs-flow rule) as they go. That closes the loop: raw data → cleaned → conformed → published
counts → computed rates in the hands of the consumer.

---

## 9. Where to go next

- **Run it / set it up:** [handover 04 — operations runbook](04-operations-runbook.md).
- **Understand each model's SQL & business rules:** [handover 03 — transformation layers](03-transformation-layers.md).
- **Query the marts (Power BI / agent):** [handover 02 — sources & final data](02-sources-and-final-data.md) and the [agent-marts reading guide](../03-reading-the-agent-marts.md).
- **Operationalise (scheduling, CI, backfills):** [production-readiness plan](../04-production-readiness-plan.md).
- **Current health & known defects:** [handover 05 — review & open items](05-review-and-open-items.md).
- **Deeper background:** [data landscape](../research/final/01-data-landscape.md),
  [blueprint overview](../blueprint/01-overview.md),
  [agent & marts spec](../blueprint/02-agent-and-marts.md),
  [metric contract](../../catalog/metrics.yaml), [column dictionary](../../catalog/dictionary.yaml).
