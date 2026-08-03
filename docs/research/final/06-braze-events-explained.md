# 06 — Braze events explained (how they work, connect, and get used)

- **Status:** final (reference explainer)
- **Date:** 2026-06-10
- **Backed by probes:** [[probes/01-braze-currents-inventory]], [[probes/07-campaign-canvas-split]], [[probes/08-canvas-journey]], [[probes/11-email-reader-metadata]], [[probes/12-holdout-control-existence]], [[probes/13-braze-api-access-check]], [[probes/14-braze-canvas-dictionary-harvest]]

> A holistic, end-to-end explanation of how Braze messaging data flows through this retention
> model: from the raw Currents export in BigQuery, through the staging/intermediate layers, into
> the agent marts that answer "did the message work?". Grounded in probes 01, 07, 08, 11–14 and the
> engagement research note ([[research/final/03-engagement-and-activation]]).

---

## 1. What Braze is, and what "Braze events" are here

**Braze** is the marketing/engagement platform the retention team uses to send customers messages
across three channels — **email**, **push notifications**, and **in-app messages** — and to run
multi-step automated journeys called **Canvases**.

Every time Braze *does* something to a customer (sends an email, the customer opens it, clicks a
link, enters a Canvas, advances a step, unsubscribes…), Braze emits an **event**. **Braze Currents**
is Braze's streaming export that lands those events in our warehouse as BigQuery tables. So a "Braze
event" in this project is **one row describing one thing that happened to one customer for one
message** — e.g. *"user `12345` opened email for canvas `c-987` at 14:02 UTC."*

Key facts about the raw feed (probe 01):

| Property | Value |
|---|---|
| Source dataset | `owox-bi-439508.braze_currents_data` |
| Shape | **25 event-table families**, each **date-sharded** as `<base>_YYYYMMDD` |
| History | first shard `20251113` (13 Nov 2025) → one new shard per **UTC day** |
| Freshness | **daily** (no intraday/hourly sharding) |
| Time format | `time` is **INT64 unix seconds** → cast with `TIMESTAMP_SECONDS(time)` |
| Identity bridge | **`external_user_id` = the CRM user id** — the join key to trading/deposit data |

Because the families are wildcard `_*` tables, **every read must pin `_TABLE_SUFFIX`** or it scans
all ~200+ shards (CLAUDE.md cost rule). The heaviest family, `canvas_step_progression`, is ~13 GB.

---

## 2. The event families (and which ones we use)

Currents gives 25 families; the model deliberately uses a focused subset. There are **two distinct
kinds** of Braze data, and they answer different questions:

```mermaid
flowchart TB
  subgraph FLAT["Flat messaging events (one row per event)"]
    direction TB
    EM["email_*: send, delivery, open, click, bounce, unsubscribe"]
    PU["push_notification_*: send, open, bounce"]
    IA["in_app_message_*: impression, click"]
  end
  subgraph JOURNEY["Canvas journey events (a step graph)"]
    direction TB
    CE["canvas_entry: one row per user entering a Canvas (carries in_control_group)"]
    CS["canvas_step_progression: one row per step a user advances through"]
  end
  subgraph DESIGN["Design-time blueprint (from Braze REST API, not Currents)"]
    DICT["canvas step dictionary: step id to name / type / channels / routing"]
  end
  FLAT -->|"answers: reach + engagement + did they act?"| Q1["Message performance"]
  JOURNEY -->|"answers: where did users drop off in the journey?"| Q2["Canvas journey + holdout lift"]
  DESIGN -.->|"labels the runtime steps"| Q2
```

**Flat messaging events** — what happened to a single message (sent → delivered → opened → clicked).
**Canvas journey events** — how a user walked through a multi-step automated journey.
The **design-time dictionary** is *not* in Currents; it is pulled from the Braze REST API
(`/canvas/details`) to label what each step *is* (probes 13–14).

Families present but **intentionally unused today**: `content_card_send`, `campaign_conversion`,
`subscription_*_state_change`, `uninstall`, `canvas_conversion`, soft-bounce/deferral variants.
Probe 01 flags `uninstall` and `subscription_*` as untapped churn signals for later.

### The message rollup key (probe 07)

A message is either a **campaign** or a **Canvas**, and the two ids are near-mutually-exclusive.
Messaging is **canvas-dominated** (email 78% canvas, push 59% canvas). So the model defines one
locked rollup key:

```
message_id   = COALESCE(campaign_id, canvas_id)
message_type = IF(campaign_id IS NOT NULL, 'campaign', 'canvas')
```

`canvas_name` / `campaign_name` carry a date prefix (e.g. `20260607_Q2_Earnings`) which is stripped
for display with `REGEXP_REPLACE(name, r'^[0-9]+_', '')`.

---

## 3. How the events get connected — the layered pipeline

The model is a standard Dataform **staging → intermediate → mart** flow. Braze data enters at
staging, is conformed in intermediate, and is published in the agent marts.

```mermaid
flowchart LR
  subgraph SRC["Source — braze_currents_data (daily shards)"]
    R1["email_* / push_* / in_app_*"]
    R2["canvas_entry_*"]
    R3["canvas_step_progression_*"]
    R4["Braze REST API /canvas/details"]
  end

  subgraph STG["Staging (retention_model)"]
    S1["stg_braze_events: long event stream, 11 channel arms unioned"]
    S2["stg_canvas_entry: one row per user-entry (holdout flag)"]
    S3["stg_canvas_steps: one row per step event"]
    S4["stg_braze_canvas_dictionary: cleaned design-time steps"]
  end

  subgraph INT["Intermediate (retention_model)"]
    I1["int_message_delivery: per user x message x channel funnel"]
    I2["int_canvas_journey: per user x canvas x step traversal"]
    I3["int_activation_action: trade / deposit actions per user x day"]
  end

  subgraph MART["Agent marts (retention_agent)"]
    M1["agent_message_performance"]
    M2["agent_canvas_journey"]
    M3["agent_canvas_incrementality"]
  end

  R1 --> S1
  R2 --> S2
  R3 --> S3
  R4 --> S4
  S1 --> I1
  S2 --> I2
  S3 --> I2
  S4 --> I2
  I1 --> M1
  I3 --> M1
  I2 --> M2
  S2 --> M3
  I3 --> M3
```

### 3.1 Staging — normalise, don't interpret

**`stg_braze_events`** (incremental) is the heart of the flat side. It **unions 11 channel-specific
arms** (one per email/push/in-app event type) into a single long stream — *one row per event* — and
does only mechanical normalisation:

- casts `time` (unix seconds) → `event_ts` / `event_date`,
- derives the rollup key `message_id = COALESCE(campaign_id, canvas_id)`,
- normalises Apple-MPP `machine_open` to a clean BOOL (`is_machine_open`),
- pins `_TABLE_SUFFIX` (recent shards on incremental runs, family floor on full refresh).

It carries **no business logic** — the funnel and the "read" interpretation happen downstream. The
canvas staging models (`stg_canvas_entry`, `stg_canvas_steps`) do the same for the journey side, and
`stg_braze_canvas_dictionary` cleans the API-harvested design blueprint.

### 3.2 Intermediate — collapse events into meaning

- **`int_message_delivery`** collapses the long event stream to **one row per
  `external_user_id × message_id × channel`**, turning many events into per-recipient funnel flags
  (`was_sent`, `was_delivered`, `opened_human`, `clicked`, `was_read`, `bounced`, …) plus first-event
  timestamps. This is where the **locked "read" definition** lives (see §4).
- **`int_canvas_journey`** reconstructs the journey to **one row per `canvas_id × user × step`**:
  step sequence, steps-passed, and where/why the user exited — labelled by the design dictionary.
- **`int_activation_action`** is the non-Braze side: trade-days (from `active_users_v2`) and deposits
  (from `payv2.deposit_succeeded`) in long format, so a message read can be matched to an action.

### 3.3 Marts — the agent-facing answers

The three `retention_agent` marts are **additive counts only** (rates are computed *after* filtering
by `catalog/metrics.yaml`, never stored). They are covered in §5.

---

## 4. The locked "read" definition (the most important rule)

The single most consequential piece of business logic is **what counts as the customer actually
reading a message**. It is locked by the retention team (research note 03, blueprint B4) and lives in
`int_message_delivery`:

```mermaid
flowchart TB
  S["Sent"] --> D["Delivered"]
  D --> O["Opened / Impressed"]
  O --> R["READ"]
  R --> A{"Action in D0-D1 window?"}
  A -->|"trade"| T["Traded (active_users_v2)"]
  A -->|"deposit"| DEP["Deposited (payv2.deposit_succeeded)"]
  A -->|"none"| X["No action"]
  MO["Machine open (Apple MPP)"] -.->|"diagnostic only, NEVER read"| O
  classDef act fill:#e8f5e9,stroke:#2e7d32
  classDef warn fill:#fff3e0,stroke:#e65100
  class T,DEP act
  class MO warn
```

Per-channel rules baked into the funnel flags:

| Step | email | push | in-app |
|---|---|---|---|
| **Delivered** | explicit `delivery` event | `send` is the proxy (no delivery event) | `impression` = delivered |
| **Opened (human)** | `open` **excluding** `machine_open` (Apple MPP) | `open` | `impression` |
| **Read** | human open **OR** click | open | impression |

- **`read` = human open OR click.** Apple-MPP **machine opens are kept as a diagnostic
  (`opened_machine`) but are never counted as read** — otherwise inflated proxy opens would fake
  engagement (probe 11).
- **Action window = D0–D1** (date-grained): a trade or deposit on the read date or the next day. Trade
  and deposit are measured as **two parallel funnels** on the same window.

---

## 5. How the Braze data gets used — the three agent marts

```mermaid
flowchart LR
  subgraph USE["Consumption"]
    AG["Retention agent / analyst"]
    PBI["Power BI dashboard"]
  end
  M1["agent_message_performance: reach + engagement + D0-D1 action, by message x period x channel x cohort"]
  M2["agent_canvas_journey: users reaching / exiting each canvas step (drop-off)"]
  M3["agent_canvas_incrementality: control vs treatment lift (holdout canvases only)"]
  CAT["catalog/metrics.yaml: read_rate, ctr, trade_rate_d0d1, lift, ... computed AFTER filtering"]
  M1 --> CAT
  M2 --> CAT
  M3 --> CAT
  CAT --> AG
  CAT --> PBI
```

### 5.1 `agent_message_performance` — did the message drive action?

The flagship flat mart. Grain: **`message_id × period × channel × cohort`**, emitted at **both monthly
and weekly** grain (always filter `period_grain`, never sum across grains). It joins each recipient's
funnel (`int_message_delivery`) to their D0–D1 trade/deposit action (`int_activation_action`) and to
their cohort attributes (`dim_user_cohort`: region, device, acquisition source, first-trade month).

It stores **additive counts** (`users_sent_cnt`, `read_cnt`, `clicked_cnt`, `traded_d0d1_cnt`,
`deposited_d0d1_cnt`, `deposit_amount_d0d1_usd`, …). Rates like `read_rate` and `ctr` are computed by
`catalog/metrics.yaml` *after* the agent filters, so they stay correct under any slice.

> **Email floor caveat:** emails delivered before the Braze shard floor (`20251113`) but opened after
> it surface as `read > delivered`. Email rows are floored at `vars.emailStartDate` (default
> `2026-01-01`) to drop that truncation transient; push/in-app keep the full window.

### 5.2 `agent_canvas_journey` — where do users drop off?

One row per **`canvas_id × canvas_step_id`** (all-time), with `users_reached_cnt` and
`exited_here_cnt` against `canvas_users_total`, labelled with the design dictionary's step
name/type/channels. Drop-off and reach shares are computed by the catalog.

> **Grain caveat (validated 2026-06-09):** `canvas_entry_id` is **not** a per-user traversal key (one
> id is shared by up to ~93K users), contradicting the original probe-08 assumption. So the journey is
> keyed **per user** — a user's re-entries into a canvas collapse into one traversal.

### 5.3 `agent_canvas_incrementality` — causal lift (conditional)

This mart only exists *because* Currents carries the **one real holdout signal**:
**`canvas_entry.in_control_group`** (probe 12). It measures control-vs-treatment D0–D1 trade/deposit
rate delta, but **only for canvases that actually ran a holdout**.

> **Critical constraint (probe 12):** holdouts are **not standing practice** — `in_control_group` has
> only ever been switched on for a handful of canvases (effectively the **March-2026 Spot Crypto
> Launch**), and zero in the recent week. So for any other message the agent **must answer "no holdout
> configured — lift not measurable" and never fabricate lift.** Closing this gap is a *process* change
> (recommendation 01: enable Canvas holdouts by default), not a modelling one.

---

## 6. The identity bridge — connecting Braze to trading

Braze events only become *retention* insight once joined to what the customer did. The whole join
hinges on one column.

```mermaid
flowchart LR
  BR["Braze event: external_user_id"]
  CRM["CRM / trading user_id"]
  BR -->|"external_user_id = user_id"| CRM
  CRM --> ACT["int_activation_action: trade-days + deposits"]
  CRM --> COH["dim_user_cohort: region, device, acquisition, first-trade month"]
  ATT["mart_attribution__user"] --> COH
  ACT --> PERF["agent_message_performance"]
  COH --> PERF
```

- **`external_user_id` (Braze) = `user_id` (CRM).** This is the only bridge, and it is why every staging
  model filters `external_user_id IS NOT NULL`.
- **Action** comes from `int_activation_action` (trade-days from `active_users_v2`, deposits from
  `payv2.deposit_succeeded`).
- **Who the customer is** (cohort/segmentation) comes from `dim_user_cohort`, sourced from
  `mart_attribution__user`. Coverage is **~50% today** (the attribution dim only goes back to
  2025-09-30), so joins are LEFT and unmatched users fall to `Unknown` cohorts rather than being
  dropped (probe 11). **Age/DOB does not exist in BigQuery** — only in the KYC system (probe 11).

---

## 7. The design-time dictionary — labelling the journey from the Braze API

Currents tells us *which* step a user hit (`canvas_step_id`, runtime name) but not what the step *is*
(its type or routing). That blueprint lives in Braze's design system, reached via the **REST API**, not
Currents (probes 13–14):

```mermaid
flowchart LR
  API["Braze REST API: rest.iad-06.braze.com"]
  L["/canvas/list (paginated 100/page)"]
  D["/canvas/details (steps[], channels, next_paths)"]
  H["scripts/harvest_braze_canvas_dictionary.mjs"]
  RAW["braze_canvas_dictionary_raw (bq load)"]
  STG["stg_braze_canvas_dictionary"]
  JNY["int_canvas_journey (LEFT join to label steps)"]
  API --> L
  API --> D
  L --> H
  D --> H
  H --> RAW
  RAW --> STG
  STG --> JNY
```

- The harvest sweeps **1,028 canvases → ~10,965 step rows**, classifying each step as `message`
  (6,741), `audience_paths`, `delay`, `decision_split`, `action_paths`, etc.
- The join into `int_canvas_journey` is **LEFT**, so journeys for un-harvested or since-deleted steps
  still resolve (just without a design label).
- The dictionary is a **point-in-time snapshot of current designs** — refresh by re-running the harvest
  script + `bq load`. The API key is read from a git-ignored `.env` (`BRAZE_API_KEY`), never committed.

---

## 8. End-to-end recap

```mermaid
flowchart TB
  A["Braze sends a message / runs a Canvas"]
  B["Currents exports events to BigQuery (daily shards, since 2025-11-13)"]
  C["stg_* normalise events (cast time, build message_id, clean machine_open)"]
  D["int_message_delivery + int_canvas_journey collapse events into per-user funnels & journeys"]
  E["Join to trade/deposit action (D0-D1) and to cohort via external_user_id = user_id"]
  F["Agent marts publish additive counts; catalog computes rates after filtering"]
  G["Retention agent & Power BI answer: reach, read-rate, drop-off, lift"]
  A --> B --> C --> D --> E --> F --> G
```

**In one sentence:** Braze emits daily-sharded events into `braze_currents_data`; staging normalises
them, intermediate collapses them into per-user funnels and journeys (applying the locked *read* rule),
the `external_user_id = user_id` bridge attaches trade/deposit action and cohort, and the three
`retention_agent` marts publish additive counts that the catalog turns into rates for the agent and
Power BI — with two honesty guardrails: **machine opens are never "read"**, and **lift is only claimed
where a holdout was actually configured**.

---

### Source map (where to look in the repo)

| Layer | File(s) |
|---|---|
| Source declarations | `definitions/sources/declarations.js`, `includes/src.js` |
| Staging | `definitions/staging/stg_braze_events.sqlx`, `stg_canvas_entry.sqlx`, `stg_canvas_steps.sqlx`, `stg_braze_canvas_dictionary.sqlx` |
| Intermediate | `definitions/intermediate/int_message_delivery.sqlx`, `int_canvas_journey.sqlx`, `int_activation_action.sqlx` |
| Marts | `definitions/marts/agent_message_performance.sqlx`, `agent_canvas_journey.sqlx`, `agent_canvas_incrementality.sqlx` |
| Metrics / rates | `catalog/metrics.yaml`, `catalog/dictionary.yaml` |
| API harvest | `scripts/harvest_braze_canvas_dictionary.mjs` |
| Evidence | probes 01, 07, 08, 11, 12, 13, 14; research/final/03-engagement-and-activation |
</content>
</invoke>
