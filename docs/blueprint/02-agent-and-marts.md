# Agent-Friendly Marts & Retention Insight Agent — Plan (for build sign-off)

- **Status:** plan for sign-off — **design only, no build.** The build is the next iteration(s):
  marts → [`../02-model-build-kickoff.md`](../02-model-build-kickoff.md); the agent → a later request.
- **Date:** 2026-06-09
- **Builds on:** [[blueprint/01-overview]] (signed-off `stg → int → mart` model; locked definitions §B4).
  **This plan adapts that mart layer to be agent-consumable and specifies the agent — it does not
  re-derive the lifecycle model.**
- **Evidence:** [[research/final/05-agent-friendly-data]] (best practices),
  [[probes/12-holdout-control-existence]] (incrementality is conditional),
  [[probes/11-email-reader-metadata]] (cohort attrs/PII line), [[research/draft/04-braze-api-canvas-access]]
  (Braze read surface). Decisions logged in [[retro/00-decision-log]] (2026-06-09).
- **Decisions taken into this plan (retention team / requester, 2026-06-09):** metric layer = **checked-in
  YAML/JSON catalog**; access surface = **Claude Code prototype first, SDK-portable**; incrementality =
  **conditional mart + flag the gap**; Braze host = **`rest.iad-06.braze.com`**, key
  `canvas.list`+`canvas.details` **verified live** ([[probes/13-braze-api-access-check]]).
- **Out of scope (backlogged):** user-trait dissection / Braze trait sourcing — [[backlog/01-user-traits]].

> **How to read this.** Part A is the business-readable narrative — what the agent is, what it answers, and
> how it decides "did it work". Part B is the technical appendix for the builder — the agent-friendly mart
> spec reconciled to the blueprint, the metric catalog/dictionary shape, illustrative agent system prompt &
> tool contracts, and the build hand-off checklist. Mirrors [[blueprint/01-overview]].

---

# Part A — Business narrative

## A1. What we are building (and what we are not)
The Head of Retention wants to **ask, in plain language**, *"How did this canvas / push / email perform,
and what was the result?"* and get a trustworthy answer. Two things make that possible:

1. **Agent-friendly marts** — a thin, denormalised projection of the dashboard marts, shaped so an LLM can
   query them correctly without guessing joins, grains, or formulas.
2. **A retention insight agent** — a Claude Code subagent (portable to a deployed app later) that grounds
   every answer in a **metric catalog** so it cites our definitions instead of inventing them.

We are **not** building either this iteration. This is the reviewable plan the build executes against.

## A2. Why the dashboard marts aren't enough for an agent
The Power-BI marts ([[blueprint/01-overview]] §B3) assume a human picks measures and the BI model resolves
joins. An agent has neither — it reads *names*, writes SQL, and will fluently produce a wrong join, a
double-count, or a home-made "churn rate" if the schema allows it. The fix is to **remove the choices it can
get wrong**: spell out grain and units in names, pre-join so it rarely needs a JOIN, and give it one place
that says how each metric is computed. Full reasoning in [[research/final/05-agent-friendly-data]].

```mermaid
flowchart LR
  DASH["Power BI marts<br/>(human picks measures,<br/>BI model resolves joins)"]
  AGENTMART["Agent marts<br/>(one grain, no joins,<br/>enums spelled out)"]
  CAT["Metric catalog<br/>(how each KPI is computed)"]
  HEAD(["Head of Retention<br/>asks in plain language"])
  AGENT(["Retention insight agent"])
  DASH --> AGENTMART
  AGENTMART --> AGENT
  CAT --> AGENT
  HEAD --> AGENT
  AGENT --> ANS["Answer = number<br/>+ definition used<br/>+ window / cohort"]
  classDef new fill:#e8f5e9,stroke:#2e7d32
  class AGENTMART,CAT new
```

## A3. The four questions the agent answers — and how it knows "it worked"
Every "did it work?" answer maps to one of four dimensions, each tied to a specific mart/measure — or, where
the data isn't there yet, **flagged honestly as a gap** (never fabricated). This is the result framework
(detail in §B4):

| # | Dimension | Plain question | Backed by | Status |
|---|---|---|---|---|
| 1 | **Funnel conversion** | Did people who read it go on to **trade / deposit** the same or next day? | `agent_message_performance` (read → traded_d0d1 / deposited_d0d1) | ✅ designed |
| 2 | **Engagement quality** | Was the message genuinely engaging — **human** opens, clicks, not unsubscribes/bounces? | `agent_message_performance` (human vs machine opens, CTR, unsub/bounce) | ✅ designed |
| 3 | **Incrementality (lift)** | Did the message **cause** the action vs a held-out control? | `agent_canvas_incrementality` | ⚠️ **conditional** — only where a Canvas control ran (probe 12) |
| 4 | **Revenue & lifecycle movement** | Did it move **money** and move people **dormant → reactivated**? | `agent_message_performance` (deposit_amount_usd) + `agent_lifecycle_movement` | ✅ designed |

## A4. The honest gap — incrementality
The probe ([[probes/12-holdout-control-existence]]) found Braze **does** record control-group membership
(`canvas_entry.in_control_group`), but it has only ever been switched on for **~3 canvases — effectively one
launch (Spot Crypto, March 2026)** — and **zero** in the recent week. So the agent can compute true lift
**only** for those specific canvases. For everything else it must say *"no holdout was configured for this
message, so I can't measure incrementality"* — and we recommend the retention team **enable a default
Canvas/global holdout** so lift becomes routinely measurable. This is a **process change**, not a data-model
fix.

## A5. How the agent avoids making numbers up
- It **only** reads the agent marts (allowlisted), never raw event tables.
- Before answering, it **checks the requested metric exists in the catalog**; if not, it refuses and says so.
- It reports the **number + the definition it used + the time window and cohort** — so the answer is auditable.
- It never writes home-made SQL for a locked metric (churn, reactivation, "read", D0-D1 action) — those come
  straight from the catalog, which carries the [[blueprint/01-overview]] §B4 definitions verbatim.

---

# Part B — Technical appendix (for the builder)

## B1. Agent-friendly mart spec (§4a) — reconciled to blueprint §B3

**Principle (from [[research/final/05-agent-friendly-data]]):** keep the signed-off `stg → int → mart` star
as the maintainable core; expose a **denormalised, allowlisted "agent layer" on top** — pre-joined, one
obvious grain per table, units/enums in names, **counts stored (additive); rates computed by the catalog
after filtering** (never store a rate the agent might re-aggregate).

### B1.1 Mapping: blueprint mart → agent mart

| Blueprint mart (§B3) | Agent mart | What changes | Grain |
|---|---|---|---|
| `mart_message_reach` + `mart_engagement_funnel` | **`agent_message_performance`** *(merge)* | Reach + funnel folded into **one wide table**; cohort dims + message labels denormalised in; counts only | message × period × channel × cohort |
| `mart_canvas_journey` | **`agent_canvas_journey`** | Step **names/types** joined from `/canvas/details` design dictionary ([[research/draft/04-braze-api-canvas-access]]); drop-off as counts | canvas × step |
| `mart_lifecycle_daily` | **`agent_lifecycle_distribution`** *(rollup)* | User-grain snapshot **pre-aggregated** to status counts per cohort/day (no row-level user data to the agent) | snapshot_date × status × cohort |
| `mart_lifecycle_transition` | **`agent_lifecycle_movement`** *(rollup)* | Churn/reactivation **base + event counts** per period/cohort; rates via catalog | period × cohort |
| — (new) | **`agent_canvas_incrementality`** | **NEW, conditional** — control vs treatment action rates + lift, only where `in_control_group` exists | canvas × cohort × arm |

### B1.2 `agent_message_performance` — column shape (illustrative)
One row per `message_id × period × channel × cohort`. Counts are additive; the catalog computes rates.
```
-- keys / grain
message_id              STRING   -- COALESCE(campaign_id, canvas_id)  (blueprint B4)
message_type            STRING   -- 'campaign' | 'canvas'  (enum spelled out)
message_name            STRING   -- human label (campaign_name / canvas_name)
channel                 STRING   -- 'email' | 'push' | 'in_app'
period_month            DATE     -- first day of month (default period)
cohort_first_trade_month DATE
-- cohort attributes sourced as-is from mart_attribution__user (decision 2026-06-09):
cohort_region           STRING   -- geo_country / country_code
cohort_device_category  STRING   -- Phone | Desktop | Tablet | ...
cohort_device_os        STRING
cohort_client_type      STRING
cohort_acq_source       STRING   -- attributed_source
cohort_acq_medium       STRING   -- attributed_medium
cohort_acq_campaign     STRING   -- attributed_campaign
-- (descriptive attribution fields; raw identifiers / pipeline cols excluded. Finer/Braze
--  user traits deferred to [[backlog/01-user-traits]].)
-- reach (additive counts)
users_sent_cnt          INT64
users_delivered_cnt     INT64
-- engagement (additive counts) — dimension 2
opened_human_cnt        INT64    -- excludes machine_open (Apple MPP)
opened_machine_cnt      INT64    -- diagnostic only, never "read"
read_cnt                INT64    -- human open OR click (blueprint B4)
clicked_cnt             INT64
unsubscribed_cnt        INT64
bounced_cnt             INT64
-- action, D0-D1 (additive counts) — dimensions 1 & 4
traded_d0d1_cnt         INT64
deposited_d0d1_cnt      INT64
deposit_amount_d0d1_usd NUMERIC  -- revenue/value, dimension 4
```
*Rates the catalog derives (examples):* `read_rate = read_cnt / users_delivered_cnt`,
`trade_rate_d0d1 = traded_d0d1_cnt / read_cnt`, `ctr = clicked_cnt / opened_human_cnt`,
`unsub_rate = unsubscribed_cnt / users_delivered_cnt`.

### B1.3 `agent_canvas_incrementality` — conditional (probe 12)
One row per `canvas_id × cohort × arm`, where `arm ∈ {control, treatment}`, **only for canvases where
`canvas_entry.in_control_group` is present**. Carry the flag from `canvas_entry` down the funnel by
`external_user_id × canvas_id × canvas_entry_id`.
```
canvas_id, canvas_name, cohort_*  (as above)
arm                STRING   -- 'control' | 'treatment'
users_cnt          INT64
traded_d0d1_cnt    INT64
deposited_d0d1_cnt INT64
deposit_amount_usd NUMERIC
has_holdout_flag   BOOL     -- TRUE only for canvases that ran a control
```
*Lift (catalog):* `trade_lift_d0d1 = trade_rate_d0d1[treatment] − trade_rate_d0d1[control]`. For any canvas
where `has_holdout_flag = FALSE` / no row exists, the agent must answer **"no holdout configured — lift not
measurable"**. Build scope today = the Spot Crypto Launch canvases (probe 12); the mart is the *frame* for
when holdouts become routine.

### B1.4 The metric catalog & data dictionary (the grounding layer)
Two **checked-in files** (canonical), mirrored into BigQuery table/column descriptions by the build (CI keeps
them in sync — [[research/final/05-agent-friendly-data]] F4–F5):
- **`catalog/metrics.yaml`** — one entry per KPI: `name`, `definition` (plain language), `formula`
  (mart columns), `grain`, `filters`, `unit`, `source_mart`, `example_question`, `example_sql`. Locked
  definitions from [[blueprint/01-overview]] §B4 are copied in **verbatim and are not redefinable here.**
- **`catalog/dictionary.yaml`** — one entry per mart column: `table`, `column`, `description`, `grain`,
  `allowed_filters`, `join_keys`, `is_pii`, `example_question → example_sql`.

Illustrative `metrics.yaml` entry:
```yaml
- name: reactivation_rate
  definition: "Share of users dormant-or-churned at period start who traded again during the period."
  formula: "reactivated_cnt / dormant_or_churned_at_start_cnt"
  grain: "period_month x cohort"
  unit: rate            # 0..1
  source_mart: agent_lifecycle_movement
  example_question: "What was reactivation rate for EU clients in May 2026?"
  example_sql: >
    SELECT SUM(reactivated_cnt)/SUM(dormant_or_churned_at_start_cnt) AS reactivation_rate
    FROM agent_lifecycle_movement
    WHERE period_month = '2026-05-01' AND cohort_region = 'EU'
```

### B1.5 Guardrails (must be enforced by the agent's BQ tool)
- **Allowlist**: only `agent_*` marts; never `stg_*`, `int_*`, or raw `braze_currents_data.*`.
- **Mandatory date/partition filter + byte cap**: reject agent SQL with no period filter; dry-run gate on
  bytes; cap rows returned. (Heavy scans like `canvas_step_progression` happen once in the build.)
- **No raw PII**: no email/name; cohort geography/device are coarse, non-identifying (probe 11). Finer traits
  are backlogged ([[backlog/01-user-traits]]).
- **Read-only** credentials; pre-aggregated rollups, not row-level events.

## B2. The retention insight agent (§4b) — Claude Code subagent, SDK-portable

### B2.1 Purpose & question catalog
Answer, for any message (campaign/canvas/push/email) or cohort/period: reach, engagement quality, funnel
conversion to trade/deposit (D0-D1), revenue/value, lifecycle movement, and — where a holdout ran —
incrementality. Example questions it must handle: *"How did canvas X perform last month?"*, *"Human open
rate for push in EU in May?"*, *"Did the Spot Crypto launch drive incremental deposits vs control?"*,
*"Which canvas step loses the most people?"*, *"Did campaign Y reactivate any dormant clients?"*

### B2.2 Tool contracts (abstract, so they map to Claude Code *or* SDK)
| Tool | Input | Output | Notes / guardrails |
|---|---|---|---|
| **`query_marts`** | validated SQL **or** `{metric, filters}` | rows + the catalog definition used | Allowlist + date filter + byte/row cap (B1.5); read-only. The SDK version swaps the BQ client for a service-account client — contract unchanged. |
| **`get_metric_definition`** | `metric_name` | catalog entry (definition, formula, grain, example) | Reads `catalog/metrics.yaml`. **Must succeed before `query_marts` for a named KPI.** |
| **`braze_canvas_read`** | `canvas_id` / list | canvas config: steps, `next_paths`, names, data_series | Read-only. **Host pinned: `https://rest.iad-06.braze.com`**; key carries `canvas.list` + `canvas.details` (verified live — [[probes/13-braze-api-access-check]]). Claude Code: Braze **MCP** (`get_canvas_details/_list/_data_*`). SDK: REST `/canvas/details` etc. ([[research/draft/04-braze-api-canvas-access]]). **No write tools.** Key stays in a secret store/env var, never committed. |

### B2.3 System-prompt shape (illustrative draft — not deployed)
```text
ROLE: You are the Retention Insight Agent for a trading/forex retention team. You answer questions about
how email/push/in-app campaigns and canvases performed, and what they drove (trade, deposit, revenue,
lifecycle movement), using ONLY the approved agent marts and the metric catalog.

GROUNDING (non-negotiable):
- For any metric, FIRST call get_metric_definition. If the metric is not in the catalog, say
  "That metric isn't defined in our catalog" and stop. Never invent a formula.
- Query ONLY agent_* marts via query_marts. Always include a period filter. Never query raw event tables.
- Use the locked definitions exactly: "read" = human open or click (machine opens are never "read");
  churn/reactivation rates and the D0-D1 action window are as the catalog states.

INCREMENTALITY: Only report lift for a canvas that ran a control group (agent_canvas_incrementality has a
row with has_holdout_flag = TRUE). Otherwise say "No holdout was configured for this message, so
incrementality can't be measured" — do NOT estimate or imply causal lift from raw conversion.

ANSWER FORMAT: <number/finding> + <the definition you used> + <time window and cohort> + <data caveats,
e.g. ~50% attribution coverage for device/region, or no-holdout>.

UNCERTAINTY: If coverage is partial or the cohort is tiny, say so. Prefer "I can't answer that from the
available marts" over guessing.
```

### B2.4 Grounding & anti-hallucination loop
`question → get_metric_definition (validate) → resolve mart+columns (dictionary) → query_marts (guarded) →
answer with definition + window/cohort + caveats`. Refuse if the metric is absent. (Diagram in
[[research/final/05-agent-friendly-data]].)

### B2.5 Portability notes (Claude Code prototype → SDK app)
Designed prototype-first per decision, but kept portable:
- **Auth**: prototype uses the developer's `bq`/MCP creds; SDK app uses a dedicated **read-only service
  account** + a stored Braze key. Tool *contracts* (B2.2) are identical.
- **Tool registration**: Claude Code subagent definition (markdown + tools) ↔ SDK `tool` definitions; the
  catalog/dictionary YAML and system prompt move across **unchanged** (the reason we chose checked-in YAML).
- **Deployment surface**: prototype = terminal; SDK target = a chat/web app for the non-technical Head of
  Retention. No mart or catalog change needed to cross over — only the host harness.

## B3. Result framework (§5) — every dimension tied to a measure or flagged
```mermaid
flowchart TB
  subgraph D1["1. Funnel conversion (designed)"]
    F1["agent_message_performance<br/>read_cnt -> traded_d0d1_cnt / deposited_d0d1_cnt"]
  end
  subgraph D2["2. Engagement quality (designed)"]
    F2["agent_message_performance<br/>opened_human vs machine, ctr, unsub, bounce"]
  end
  subgraph D3["3. Incrementality (CONDITIONAL - gap)"]
    F3["agent_canvas_incrementality<br/>control vs treatment lift<br/>only where holdout ran"]
  end
  subgraph D4["4. Revenue & lifecycle movement (designed)"]
    F4["agent_message_performance.deposit_amount_d0d1_usd<br/>+ agent_lifecycle_movement (dormant->reactivated)"]
  end
  classDef gap fill:#fff3e0,stroke:#e65100
  class F3 gap
```
- **1. Funnel conversion** — `read_cnt → traded_d0d1_cnt / deposited_d0d1_cnt`; catalog `trade_rate_d0d1`,
  `deposit_rate_d0d1`. Source: blueprint `mart_engagement_funnel`. ✅
- **2. Engagement quality** — human vs machine opens, `ctr`, `unsub_rate`, `bounce_rate`. Signals confirmed
  by probes 01 & 11. ✅
- **3. Incrementality** — `agent_canvas_incrementality` lift, **conditional on a control group** (probe 12).
  ⚠️ Gap: only the Spot Crypto Launch canvases today; recommend enabling default holdouts.
- **4. Revenue & lifecycle movement** — `deposit_amount_d0d1_usd` + `agent_lifecycle_movement`
  (dormant→reactivated counts/rate). ✅

## B4. Build hand-off checklist
- [ ] Build `agent_*` marts as a denormalised projection of blueprint `mart_*` (B1.1–B1.3); **store counts,
      not rates**; spell out enums; one grain per table in the table description.
- [ ] Author `catalog/metrics.yaml` + `catalog/dictionary.yaml`; copy §B4 locked definitions verbatim; add a
      **CI assertion** that every catalog metric resolves to a real mart column and vice-versa.
- [ ] Mirror catalog/dictionary into BigQuery table/column descriptions.
- [ ] Implement `query_marts` guardrails (allowlist, mandatory date filter, byte/row cap, read-only).
- [ ] Stand up the Claude Code subagent (system prompt B2.3, tools B2.2); keep YAML + prompt SDK-portable.
- [x] **Pin Braze access**: cluster host = **`https://rest.iad-06.braze.com`**; key permissions
      `canvas.list` + `canvas.details` **verified live** ([[probes/13-braze-api-access-check]]). Store the
      key in a secret/env var (never commit). If analytics endpoints are needed, verify
      `canvas.data_series`/`canvas.data_summary` the same way.
- [ ] **Incrementality**: build `agent_canvas_incrementality` for the holdout canvases; agent refuses lift
      elsewhere. Raise "enable default holdouts" with retention as a process change.
- [x] **Cohort attributes resolved (2026-06-09):** carry the descriptive `mart_attribution__user` fields
      as-is (region, device_category, device_os, client_type, attributed source/medium/campaign); exclude
      raw identifiers (`user_pseudo_id`, `partner_token`, `affid`, `promocode`) and pipeline/internal
      columns. Expect ~50% match coverage today (probe 11); finer user traits are backlogged
      ([[backlog/01-user-traits]]). Recommended (not blocking): mask cohort cells < ~20 users.

## B5. Open questions carried to the build
1. ~~Braze cluster host & key permissions~~ — ✅ **resolved 2026-06-09**: host `rest.iad-06.braze.com`,
   `canvas.list` + `canvas.details` verified ([[probes/13-braze-api-access-check]]).
2. **Catalog ↔ mart drift** — CI assertion design.
3. ~~Cohort-attribute coarseness / PII line~~ — ✅ **resolved 2026-06-09**: use `mart_attribution__user`
   descriptive fields as-is for now; finer traits → [[backlog/01-user-traits]].
4. **Holdout enablement** — will retention turn on a default Canvas/global control so incrementality
   becomes routine? (Unblocks dimension 3 beyond the one launch.)
5. **Lifecycle deep-dives** — agent gets *aggregated* lifecycle only; confirm no row-level user lookup is
   needed (would reopen the PII/trait question — [[backlog/01-user-traits]]).
