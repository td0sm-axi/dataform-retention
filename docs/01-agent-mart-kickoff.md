# Agent-Ready Marts & Retention Insight Agent — Research & Planning Kickoff

> Self-contained prompt. Paste this into a fresh Claude Code session.
> **This iteration produces RESEARCH + a PLAN only — NO build.** No Dataform project, no
> `workflow_settings.yaml`, no production mart SQL, no deployed agent. The goal is to (1) investigate
> best practices and (2) specify, on paper, an **agent-friendly mart layer** plus a **retention insight
> agent** that the next request will build *against this plan*. Follows the conventions in
> [`../CLAUDE.md`](../CLAUDE.md). Illustrative SQL/prompt snippets inside the plan are fine; building
> the model and shipping the agent are **the next iteration**.

---

## 0. Scope guardrail (read first)

- **Deliverable = documentation + a plan.** A best-practices write-up and a concrete, reviewable
  **plan** for two things: the *agent-friendly* mart output, and the retention insight agent. Markdown,
  diagrams, and illustrative snippets only.
- **Out of scope (backlogged):** user-trait dissection and Braze trait sourcing
  (`dim_user_traits` / `/users/export`) are **deferred** — see
  [`backlog/01-user-traits.md`](backlog/01-user-traits.md). Do not design or plan them this iteration.
- **Do NOT build.** No Dataform models, no pipeline, no deployed/registered agent that runs against
  production. Writing an *example* agent system prompt or an *example* mart SQL shape **inside the
  plan** to illustrate the design is encouraged; standing up the real thing is the **separate build
  request** that consumes this plan ([`02-model-build-kickoff.md`](02-model-build-kickoff.md) for the
  marts; the agent build is a later iteration).
- **Build on what exists — don't restart.** A signed-off model blueprint already exists
  ([`blueprint/01-overview.md`](blueprint/01-overview.md)) with a `stg → int → mart` design and locked
  definitions. This iteration **adapts/extends** that mart layer to be *agent-consumable*; it does not
  re-derive the lifecycle model.
- **Probe before you assert.** Any new claim about the data (e.g. "holdout data exists", "trait X is
  available") must be backed by a recorded probe under `docs/investigation/probes/` or a cited source.

---

## 1. Objective & what "done" looks like

The Head of Retention needs an **agent** they can ask, in plain language: *"How did this canvas / push /
email perform, and what was the result?"* For that agent to answer reliably and cheaply, it must read from **clean, normalized,
low-noise data** — the existing Power-BI-facing marts were shaped for dashboards, not for an LLM.

"Done" is an evidence-backed plan that answers:

- **What makes a mart "agent-friendly"?** Researched best practices (semantic clarity, naming, grain,
  denormalization vs star schema, a metrics/definition layer, a machine-readable data dictionary,
  guardrails against ambiguous joins and runaway scans) — and **how the blueprinted marts should change**
  to meet them.
- **What is the agent, exactly?** Its purpose, the questions it must answer, its system prompt shape,
  the **tools/contracts** it uses (BigQuery marts + Braze API), how it grounds answers, and how it
  avoids hallucinated metrics — designed as a **Claude Code subagent prototype** that **ports cleanly to
  an Agent SDK app later**.
- **How does the agent judge "did it work"?** A result framework covering **all four** dimensions in
  §5, each tied to a specific mart/measure or flagged as a gap to close.
- **What's still open?** The decisions and data gaps (especially holdout/control availability) the build
  request must resolve.

---

## 2. Context — what already exists (start here, don't re-discover)

- **The model blueprint** — [`blueprint/01-overview.md`](blueprint/01-overview.md). Signed-off
  `stg → int → mart` design, locked definitions (lifecycle thresholds, "read" = human open + click,
  cohort = first-trade month × region × acquisition, D0-D1 action window, `message_id =
  COALESCE(campaign_id, canvas_id)`, clean rebuild — no legacy parity). The agent-facing marts in §B3
  (`mart_message_reach`, `mart_engagement_funnel`, `mart_canvas_journey`, `mart_lifecycle_daily`,
  `mart_lifecycle_transition`) are the **starting point** to make agent-friendly.
- **Braze API access** — [`research/draft/04-braze-api-canvas-access.md`](research/draft/04-braze-api-canvas-access.md).
  We have a REST key. Reads are solid: `/canvas/details` (design-time step dictionary), `/canvas/list`,
  `/canvas/data_series`, `/canvas/data_summary`. There is also a **read-only Braze MCP server** (Claude-
  supported). Confirm the exact endpoints, key permissions, and the API cluster host as a probe.
- **Evidence layer** — probes [`investigation/probes/01..11`](investigation/probes/) (Braze inventory,
  join coverage, canvas journey, attribution, email machine-opens, etc.) and research notes
  [`research/final/01..03`](research/final/). Reuse these; don't repeat the queries.
- **Identity bridge** — `external_user_id` (Braze) = `user_id` (CRM); LEFT-join, ~89% match floor.
- **Decision log** — [`retro/00-decision-log.md`](retro/00-decision-log.md). Append to it.

---

## 3. Environment & cost discipline (read before any query or API call)

- BigQuery project `owox-bi-439508`; `bq` CLI is authenticated. Run `bq query --use_legacy_sql=false`,
  **`--dry_run` first**, report bytes. Braze Currents tables are date-sharded — **always pin
  `_TABLE_SUFFIX`**. Prefer `INFORMATION_SCHEMA`, `LIMIT`, small date windows.
- **Braze REST API:** credentials will be provided. Before any live call, confirm the **cluster host**
  (e.g. `rest.iad-0x` / `rest.fra-0x`) and the **permissions on our key**. Respect documented rate
  limits. Treat any personal data as **PII** — never write raw PII into docs; record shapes/coverage,
  not personal values.
- Be frugal with tokens and bytes: no `SELECT *` on wide/sharded tables; summarize results, don't dump.

---

## 4. The two things to design

### 4a. The agent-friendly mart layer (best-practice research → spec)

Research what makes analytics data **easy and safe for an LLM agent to query**, then specify how the
blueprinted marts should be adapted. At minimum cover:

- **Naming & semantics** — unambiguous, self-describing column and table names; consistent units and
  suffixes (`_d0d1`, `_rate`, `_usd`); enums spelled out, not coded; one obvious grain per table stated
  in the table description.
- **Shape** — denormalized, wide "one-big-table" analytics marts vs a star schema, for agent
  consumption. Recommend what minimizes joins (and join mistakes) while staying maintainable.
- **A metrics / definition layer** — a single source of truth for *how each KPI is computed* (churn
  rate, reactivation rate, "read", funnel conversion, incrementality) that the agent reads instead of
  re-deriving SQL. Evaluate options (dbt/Dataform `metrics`/assertions, a BigQuery semantic view, a
  curated metric catalog table, or a YAML/JSON dictionary the agent loads).
- **A machine-readable data dictionary** — column descriptions, grains, allowed filters, example
  questions → example SQL, and **join keys**, so the agent can ground itself. Decide where it lives
  (BigQuery table/`INFORMATION_SCHEMA` descriptions, a checked-in catalog file, or both).
- **Guardrails for an agent querying BigQuery** — mandatory partition/shard filters, row/byte caps,
  approved-tables allowlist, no raw PII columns in agent-readable marts, pre-aggregated "safe" rollups
  vs raw event access.
- **Reconciliation with the blueprint** — map each agent-friendly change back to the §B3 marts: what
  stays, what gets renamed/denormalized, what new agent-facing view/rollup is added. Do **not** loosen
  the locked definitions in `blueprint/01-overview.md` §B4.

### 4b. The retention insight agent (prototype here, SDK-portable)

Design the agent as a **Claude Code subagent** prototype, written so the system prompt and tool
contracts **port to a Claude Agent SDK app** for non-technical stakeholders later. Specify:

- **Purpose & question catalog** — the concrete questions it must answer (campaign/canvas/push/email
  performance and *result*). Derive from §1 and §5.
- **Tools / contracts** — (1) BigQuery read over the **agent-friendly marts only** (with the §4a
  guardrails), (2) Braze REST/MCP reads for canvas config + analytics. Define each tool's input/output
  contract abstractly so it maps to either a Claude Code tool or an SDK tool.
- **System-prompt shape** — role, the metric-definition grounding (agent must cite the metric layer,
  not invent formulas), refusal/uncertainty behavior, and how it presents results (numbers + the
  definition used + the time window/cohort).
- **Grounding & anti-hallucination** — how it loads the data dictionary/metric catalog, validates that
  a requested metric exists before answering, and states assumptions.
- **Portability notes** — what differs between the Claude Code prototype and the SDK target (auth, tool
  registration, deployment surface) so the build request can carry it across.

> Capture the proposed agent system prompt and tool contracts as an **illustrative draft inside the
> plan** — not a registered/deployed agent this iteration.

---

## 5. The result framework — what "worked" means (all four dimensions required)

The agent must be able to answer "did it work?" across **all four**, each tied to a specific mart/measure
or explicitly flagged as a gap to close in the build:

1. **Funnel conversion (trade & deposit, D0-D1)** — the blueprinted activation funnels
   (`delivered → opened → read → traded/deposited` in the D0-D1 window). Largely designed
   (`mart_engagement_funnel`); confirm it's agent-readable.
2. **Engagement quality** — human vs machine opens (Apple MPP), CTR, unsubscribe/bounce rates — message
   effectiveness distinct from downstream action. Confirm the signals exist (probes 01, 11) and map them
   to a measure.
3. **Incrementality vs holdout/control** — causal lift against a control/holdout group. **This depends
   on data we have not yet confirmed exists.** Investigate first (see §6): does Braze Currents expose
   control-group / holdout membership (Canvas control paths, campaign control split, a `control_group`
   flag)? If yes, specify the lift measure; if no, document what would be required and mark it a gap —
   do not fabricate incrementality.
4. **Revenue / deposit value & lifecycle movement** — not just counts: deposit amount/revenue impact
   (`revenue_v2`, `deposit_succeeded` amount) and lifecycle transitions driven (e.g.
   dormant→reactivated, from `mart_lifecycle_transition`). Map each to a measure and grain.

---

## 6. Open questions to investigate — raise these, don't silently assume (use AskUserQuestion)

- **Holdout/control data (blocks incrementality):** does Currents or the Braze API expose control-group
  / holdout membership at the user×message grain? Probe before designing any lift metric.
- **Metric-layer technology:** Dataform assertions/declarations vs a BigQuery semantic view vs a curated
  catalog table vs a checked-in YAML/JSON dictionary — which does the team want the agent to ground on?
- **Agent access surface for the Head of Retention:** acceptable for them to use the Claude Code
  prototype, or is the SDK app the real target they'll use (changes how hard we push portability now)?
- **Braze API cluster host & key permissions** for our key (confirm before any live call).

---

## 7. Deliverables & where they live

Follow the repo's `NN-slug` convention (next free number across each folder; existing numbers permanent;
scaffold folders as needed):

- **Probes** → `docs/investigation/probes/NN-slug.md` (holdout/control existence, Braze trait endpoint
  check, any new data claim). Use `templates/probe-note.md`.
- **Research notes** → `docs/research/draft/NN-slug.md` → promote to `final/` — agent-friendly-data best
  practices. Each needs ≥1 renderable mermaid diagram. Use `templates/research-note.md`.
- **The plan** → a consolidated document (e.g. `docs/blueprint/02-agent-and-marts.md`) holding: the
  agent-friendly mart spec (§4a), the agent design + illustrative system prompt & tool contracts (§4b),
  the result framework (§5), and the build hand-off checklist. Business-readable narrative first,
  technical appendix second — mirror `blueprint/01-overview.md`.
- **Decision/retro log** → append findings, decisions (+ why + alternatives), unclear moments, and open
  questions to `docs/retro/00-decision-log.md`, dated.

---

## 8. Working rules recap

- **NO build this iteration** — research + a plan only. Illustrative snippets OK; the Dataform build
  ([`02-model-build-kickoff.md`](02-model-build-kickoff.md)) and the deployed agent are **separate next
  requests**.
- **Build on the existing blueprint** — adapt the marts to be agent-friendly; don't re-derive the
  lifecycle model or loosen its locked definitions.
- **Probe before you assert** — every new data claim links to a recorded probe or a cited source.
- **`NN-slug` naming** for folders and files; next free number; existing numbers permanent.
- **Every research/plan note** needs ≥1 renderable mermaid diagram (follow the CLAUDE.md mermaid rules).
- **Cost & PII first** — `--dry_run`, pin shards/partitions, respect Braze rate limits, never write raw
  PII into docs.
- **Document as you go** — findings, decisions, unclear moments → the retro log.
- **Ask, don't assume** — surface the §6 gaps with AskUserQuestion as you hit them.
