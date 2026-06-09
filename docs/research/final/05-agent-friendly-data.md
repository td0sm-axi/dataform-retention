# 05-agent-friendly-data — what makes an analytics mart easy & safe for an LLM agent

- **Status:** final
- **Date:** 2026-06-09
- **Backed by probes:** [[probes/01-braze-currents-inventory]], [[probes/11-email-reader-metadata]],
  [[probes/12-holdout-control-existence]]
- **Related:** [[blueprint/01-overview]] (the marts this adapts), [[research/final/03-engagement-and-activation]]
- **Feeds:** the plan [[blueprint/02-agent-and-marts]] §B1

## Purpose
The blueprinted marts ([[blueprint/01-overview]] §B3) were shaped for a **Power BI** dashboard, where a
human picks measures and a semantic model resolves joins. An **LLM agent** has neither: it sees table and
column *names*, writes SQL itself, and will confidently invent a plausible-but-wrong join or formula if the
schema lets it. This note researches what makes analytics data **easy and safe for an agent to query**, and
states the principles the plan applies to adapt the marts. It is best-practice research, not a new data
claim — the few data-shape claims it leans on trace to existing probes.

## Questions
- What properties of a table/column make an agent query it *correctly* (right grain, right join, right metric)?
- One-big-table (denormalised) vs star schema — which is safer for an agent, and at what cost?
- Where should the **metric definitions** and the **data dictionary** live so the agent grounds on them?
- What guardrails stop an agent from runaway scans, ambiguous joins, or leaking PII?

## Findings

### F1. The agent's failure modes are different from a human's
A dashboard user fails *visibly* (a chart looks wrong). An agent fails *silently and fluently*: it picks the
wrong date column, double-counts a one-to-many join, sums a rate, or re-derives "churn" with a formula that
isn't ours. The whole design goal is **to remove the choices an agent can get wrong** — every ambiguity left
in the schema is a hallucination waiting to happen. Three levers do most of the work: (1) **naming that
encodes meaning**, (2) **shape that removes joins**, (3) **a definition layer the agent cites instead of
re-deriving**.

### F2. Naming & semantics — the column name *is* the documentation
- **One obvious grain per table, stated in the table description** and ideally in the table name
  (`mart_engagement_funnel_by_message_period` reads its own grain). The agent must never have to guess "is
  this one row per user or per user-day?".
- **Units and semantics in the suffix**: `_usd`, `_rate` (0–1), `_pct` (0–100), `_d0d1`, `_cnt`, `_ts`
  (timestamp), `_date`. A column called `deposit` is a trap; `deposit_amount_usd` and `deposited_d0d1_flag`
  are not. Pick one convention and never mix (`_rate` is always a fraction).
- **Enums spelled out, not coded.** `lifecycle_status = 'Dormant_30'`, never `4`. The agent reasons over the
  string; a code forces it to find and join a lookup it may get wrong.
- **No collisions / no ambiguous dates.** Exactly one canonical date column per fact, named for what it means
  (`activity_date`, not a bare `date` alongside a shard suffix — exactly the load-date/data-date trap called
  out in [[blueprint/01-overview]] B5). Booleans end in `_flag` and are real `BOOL`.
- **Stable, self-describing keys**: `user_id`, `message_id`, `canvas_id` — the same name everywhere it
  appears, so the agent's join is mechanical.

### F3. Shape — wide "one big table" for the agent, star schema underneath
The literature (Kimball star schema vs OBT/"one big table" analytics marts) trades off **maintainability**
(star: no duplication, conformed dimensions) against **query simplicity** (OBT: no joins, no join mistakes).
For an LLM the calculus shifts hard toward **OBT**: every join is a place to mis-key or fan-out, and the
agent pays the cost on *every* question.

- **Recommendation: keep the star/`int` layer as the maintainable core, and expose pre-joined, denormalised
  "agent marts" on top** — cohort dims, channel, and message labels folded in so the common question is a
  single-table `SELECT … WHERE … GROUP BY`. The agent should rarely need to write a JOIN.
- Where a join is unavoidable (e.g. agent marts → metric catalog), make it **one documented key** and
  pre-aggregate so the grain can't fan out.
- This does **not** loosen the blueprint: the `stg → int → mart` spine stays; the agent marts are a thin,
  denormalised projection of the existing `mart_*` facts (mapping in the plan §B1.1).

### F4. A metric / definition layer — one source of truth the agent *cites*
The single highest-leverage anti-hallucination control: the agent must **read how a KPI is computed**, not
re-invent it. We evaluated four hosts:

| Option | Agent reads it how | Pros | Cons |
|---|---|---|---|
| **Checked-in YAML/JSON catalog** ✅ chosen | loaded into context / a file tool | git-reviewable, cheap, **ports to the SDK app verbatim**, decoupled from BQ | must stay in sync with the marts (CI check) |
| BigQuery catalog table | `SELECT` at runtime | lives next to data, shared with BI | another query per turn; schema drift |
| Dataform assertions/declarations | not readable at runtime | enforced at build | invisible to the agent when answering |
| BigQuery semantic view | query the view | agent literally cannot mis-aggregate | most build effort, least flexible |

**Decision (this iteration): a checked-in YAML/JSON metric catalog** (see plan §B1.4). Each metric entry
carries: `name`, plain-language `definition`, `formula` (referencing mart columns), `grain`, `filters`,
`unit`, the **mart/column it comes from**, and `example_question → example_sql`. The locked definitions in
[[blueprint/01-overview]] §B4 ("read" = human open + click, churn rate, reactivation rate, D0-D1, cohort)
become catalog entries verbatim — **the catalog does not get to redefine them.**

### F5. A machine-readable data dictionary — so the agent grounds itself
Alongside the metric catalog, a per-column dictionary: `table`, `column`, `description`, `grain`,
`allowed_filters`, `join_keys`, `is_pii`, and **worked `example_question → example_sql` per mart**. Best
practice is **both** surfaces in sync: the canonical copy is the **checked-in catalog** (agent loads it),
**mirrored into BigQuery table/column `description`s** so anyone inspecting the dataset — or a future
`INFORMATION_SCHEMA`-reading tool — sees the same thing. One source, two render targets, kept in sync by CI.

### F6. Guardrails for an agent querying BigQuery
Probes 01 and 11 already show the hazards (sharded wildcard tables that scan 207 shards if unpinned; PII-ish
geography). The guardrail set:
- **Approved-tables allowlist** — the agent may read **only the agent marts**, never `stg`/`int`/raw Currents.
- **Mandatory partition/shard filter + byte cap** — reject any agent SQL lacking a date filter; cap
  bytes-billed (dry-run gate) and row output. Pre-aggregated marts make this natural (the heavy
  `canvas_step_progression` scan happens once in the build, not per question).
- **No raw PII in agent-readable marts** — no email address, no name. Geography/device (probe 11) are
  cohort attributes, kept as **coarse, non-identifying** columns; anything finer stays out (and user-trait
  dissection is explicitly backlogged — [[backlog/01-user-traits]]).
- **Pre-aggregated "safe" rollups over raw event access** — the agent gets funnel/lifecycle/reach
  *aggregates*, not row-level event streams it could mis-aggregate or use to re-identify.
- **Read-only credentials**; the agent never writes to BigQuery.

### F7. Grounding loop (how the principles compose at query time)
The agent should follow a fixed loop: **validate the metric exists in the catalog → resolve it to a mart +
columns via the dictionary → emit guarded SQL (allowlist + date filter + cap) → present the number *with*
the definition used and the window/cohort.** If the requested metric isn't in the catalog, it **refuses and
says so** rather than improvising SQL.

## Diagram — the agent-friendly data stack (principles → controls)
```mermaid
flowchart TB
  subgraph CORE["Maintainable core (unchanged blueprint)"]
    STG["stg - cleaned, shard-pinned"]
    INT["int - conformed business logic"]
    MART["mart_* - Power BI facts (star)"]
  end
  subgraph AGENTLAYER["Agent-friendly layer (this plan adds)"]
    OBT["Denormalised agent marts<br/>one obvious grain, no joins, enums spelled out"]
    CAT["Metric catalog (YAML/JSON)<br/>definition + formula + grain + example SQL"]
    DICT["Data dictionary (YAML + BQ descriptions)<br/>columns, join keys, is_pii, examples"]
  end
  subgraph GUARD["Guardrails at query time"]
    ALLOW["Allowlist: agent marts only"]
    CAP["Mandatory date filter + byte/row cap"]
    PII["No raw PII - coarse cohort attrs only"]
  end
  AGENT(["Retention insight agent"])
  MART --> OBT
  OBT --> AGENT
  CAT --> AGENT
  DICT --> AGENT
  AGENT --> ALLOW
  ALLOW --> CAP
  CAP --> PII
  PII --> OBT
  classDef chosen fill:#e8f5e9,stroke:#2e7d32
  classDef guard fill:#fff3e0,stroke:#e65100
  class OBT,CAT,DICT chosen
  class ALLOW,CAP,PII guard
```

## Diagram — the agent's grounding loop
```mermaid
flowchart LR
  Q["User question"] --> M{"Metric in catalog?"}
  M -->|"no"| R["Refuse: state metric is undefined"]
  M -->|"yes"| D["Resolve mart + columns via dictionary"]
  D --> S["Emit guarded SQL<br/>allowlist + date filter + byte cap"]
  S --> A["Answer = number + definition used + window/cohort"]
  classDef stop fill:#ffebee,stroke:#c62828
  class R stop
```

## Open issues
- **Catalog/marts drift** *(open — build-time)* — needs a CI assertion that every catalog metric resolves
  to a real mart column and vice-versa; specify in the build.
- **Coarseness line for cohort attributes** *(resolved 2026-06-09)* — carry the descriptive
  `mart_attribution__user` fields as-is (region, device_category, device_os, client_type, attributed
  source/medium/campaign); exclude raw identifiers; finer Braze traits backlogged
  ([[backlog/01-user-traits]]). ~50% match coverage today (probe 11). Optional small-cohort mask (<~20).
- **Incrementality is conditional** *(resolved 2026-06-09)* — the lift metric only exists where a Canvas
  control group ran ([[probes/12-holdout-control-existence]]); the catalog entry encodes "unavailable
  unless holdout configured", never an always-on formula. Enablement is a process change
  ([[recommendations/01-enable-braze-holdouts]]).
