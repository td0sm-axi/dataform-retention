# 00 — Handover index (start here)

Welcome, and thanks for picking this up. This is the front door to the handover package for the
**retention data model**. If you read nothing else first, read this page — it should orient you in
about five minutes and point you at the right deep-dive for whatever you need to do next.

---

## What is this project?

A **BigQuery + [Dataform](https://cloud.google.com/dataform)** data model for a trading/forex
business. It takes raw operational data — **trading activity** (CRM), **deposits** (payv2),
per-user **attribution**, and **Braze Currents** messaging events — and turns it into five small,
documented, additive **"agent marts"** (all `agent_*`, all **counts-only** — no rates, no
`user_id`) in the BigQuery dataset **`retention_agent`**. Those five marts are the whole
deliverable: a **Power BI dashboard** and an **insight agent** read that one dataset and nothing
else. Everything runs in Google BigQuery, project **`owox-bi-439508`**, location **`EU`**, compiled
with Dataform Core 3.0.59.

## Who this handover is for

You'll wear (at least) two hats, and the docs are written for both:

- **Data engineer** — you run and refresh the Dataform pipeline (compile, run, backfill,
  troubleshoot, keep the catalog and assertions green). Your home docs are **04** (runbook) and
  **03**/**01** (how the models transform data).
- **Analyst / BI developer** — you query the five marts and build/maintain the Power BI dashboard
  (and understand what the insight agent is answering). Your home docs are **02** (sources + final
  marts + query examples + Power BI) and **03** (the business rules behind each column).

You do **not** need prior context on this business — the docs assume you know SQL/BigQuery generally
but nothing about *this* project.

---

## Read in this order

Work down the list. Each doc stands alone, but this is the fastest path from zero to productive.

| # | Doc | What it gives you |
|---|-----|-------------------|
| **00** | **[00-index.md](00-index.md)** (this page) | Orientation: what the project is, who it's for, the reading path, and a high-level system map. |
| **01** | **[01-architecture-and-dataflow.md](01-architecture-and-dataflow.md)** | The big picture: the three output datasets and the governance wall between them, the full end-to-end lineage diagram, and the core design principles (counts stored / rates computed, the identity bridge, cost-safety). |
| **02** | **[02-sources-and-final-data.md](02-sources-and-final-data.md)** | The inputs and the outputs: every source (sharded vs ref-able), then each of the five final marts with grains, columns, query examples, and how Power BI connects. |
| **03** | **[03-transformation-layers.md](03-transformation-layers.md)** | The middle: how every `stg_`/`int_`/`dim_`/`agent_` model transforms its inputs, plus the locked business rules (read definition, lifecycle ladder, D0–D1 action window, cohort logic). |
| **04** | **[04-operations-runbook.md](04-operations-runbook.md)** | How to actually run it: prerequisites/auth, compile & run commands, incremental vs full-refresh, backfills, the catalog/CI scripts, and troubleshooting. |
| **05** | **[05-review-and-open-items.md](05-review-and-open-items.md)** | Current health snapshot, a prioritized review checklist, and the honest list of open defects and gaps (e.g. the Unknown-attribution join defect, no standing Braze holdout, no in-repo scheduler). |

---

## The system at a glance

High-level flow only — the detailed, edge-labelled lineage lives in
[01-architecture-and-dataflow.md](01-architecture-and-dataflow.md).

```mermaid
flowchart LR
  subgraph SRC["Sources - raw BigQuery"]
    CRM["CRM_Data (trading, NTC, revenue)"]
    PAY["payv2 (deposits)"]
    ATTR["Attribution mart (per user)"]
    BRZ["Braze Currents (messaging events)"]
    DICT["Braze REST canvas dictionary"]
  end

  subgraph DF["Dataform - project owox-bi-439508 (EU)"]
    STG["Staging (stg_*)"]
    INT["Intermediate + dim (int_*, dim_*)"]
    MART["Marts (agent_*)"]
    STG --> INT
    INT --> MART
  end

  subgraph OUT["retention_agent - 5 consumer marts"]
    M1["agent_message_performance"]
    M2["agent_lifecycle_distribution"]
    M3["agent_lifecycle_movement"]
    M4["agent_canvas_journey"]
    M5["agent_canvas_incrementality"]
  end

  PBI["Power BI dashboard"]
  AGENT["Insight agent"]

  CRM --> STG
  PAY --> STG
  ATTR --> STG
  BRZ --> STG
  DICT --> STG

  MART --> M1
  MART --> M2
  MART --> M3
  MART --> M4
  MART --> M5

  M1 --> PBI
  M2 --> PBI
  M3 --> PBI
  M4 --> PBI
  M5 --> PBI
  M1 --> AGENT
  M2 --> AGENT
  M3 --> AGENT
  M4 --> AGENT
  M5 --> AGENT
```

Staging and intermediate write to the internal `retention_model` dataset; only the marts land in
`retention_agent`, and only `retention_agent` is read by Power BI and the agent. Assertions (not
shown here) hang off the marts into `retention_model_assertions` — see 01 for the full picture.

---

## Repo map at a glance

```
dataform-retention/
├── definitions/            # the Dataform models (the pipeline itself)
│   ├── sources/            #   declarations.js — declares every input (sharded + ref-able)
│   ├── staging/            #   stg_*  → dataset retention_model  (clean/typed, one per source)
│   ├── intermediate/       #   int_*, dim_*  → retention_model   (business entities, lifecycle)
│   ├── marts/              #   agent_*  → retention_agent        (the 5 consumer marts)
│   └── assertions/         #   assert_*  → retention_model_assertions (data-quality gates)
├── includes/               # JS helpers: src.js (wildcards), lifecycle.js (locked thresholds),
│                           #   catalog_columns.js (auto-generated from the dictionary)
├── catalog/                # single source of truth: metrics.yaml (rate formulas),
│                           #   dictionary.yaml (per-column agent data dictionary)
├── scripts/                # Node (no deps): harvest_braze_canvas_dictionary, gen_catalog_include,
│                           #   check_catalog_drift, mirror_descriptions
├── docs/
│   ├── blueprint/          # conceptual target architecture & agent/marts spec
│   ├── research/final/     # promoted research notes (data landscape, lifecycle, engagement, …)
│   ├── investigation/
│   │   ├── probes/         # recorded SQL probes (question → SQL → result → finding), 01..20
│   │   └── refactor/       # legacy SQL saved verbatim + refactor analysis
│   ├── reports/            # standing reports + dated refreshes
│   ├── recommendations/    # e.g. 01-enable-braze-holdouts.md
│   ├── retro/              # 00-decision-log.md
│   └── handover/           # ← you are here (00..05)
├── workflow_settings.yaml  # Dataform project config + tunable vars (dates, suffix floors, churnDays)
├── README.md               # canonical run instructions (CLI setup, compile/run)
└── CLAUDE.md               # repo conventions (file naming, research workflow, mermaid rules)
```

---

## Key existing docs (links)

Paths are relative to this file (`docs/handover/`). These are the pre-handover artifacts the package
is built on — go to the source rather than trusting a summary when it matters.

| Topic | Link |
|-------|------|
| Project kickoff / brief | [../00-research-kickoff.md](../00-research-kickoff.md) |
| Blueprint — overview | [../blueprint/01-overview.md](../blueprint/01-overview.md) |
| Blueprint — agent & marts spec | [../blueprint/02-agent-and-marts.md](../blueprint/02-agent-and-marts.md) |
| Research — data landscape | [../research/final/01-data-landscape.md](../research/final/01-data-landscape.md) |
| Research — lifecycle model | [../research/final/02-lifecycle-model.md](../research/final/02-lifecycle-model.md) |
| Research — engagement & activation | [../research/final/03-engagement-and-activation.md](../research/final/03-engagement-and-activation.md) |
| Research — agent-friendly data | [../research/final/05-agent-friendly-data.md](../research/final/05-agent-friendly-data.md) |
| Research — Braze events explained | [../research/final/06-braze-events-explained.md](../research/final/06-braze-events-explained.md) |
| Consumer/query guide | [../03-reading-the-agent-marts.md](../03-reading-the-agent-marts.md) |
| Production-readiness roadmap | [../04-production-readiness-plan.md](../04-production-readiness-plan.md) |
| Refactor — lifecycle status daily | [../investigation/refactor/01-lifecycle-status-daily.md](../investigation/refactor/01-lifecycle-status-daily.md) |
| Refactor — dormancy/reactivation events | [../investigation/refactor/02-dormancy-reactivation-events.md](../investigation/refactor/02-dormancy-reactivation-events.md) |
| Refactor — Braze channel engagement | [../investigation/refactor/03-braze-channel-engagement.md](../investigation/refactor/03-braze-channel-engagement.md) |
| Reports (standing + dated refreshes) | [../reports/](../reports/) |
| Recommendation — enable Braze holdouts | [../recommendations/01-enable-braze-holdouts.md](../recommendations/01-enable-braze-holdouts.md) |
| Decision log | [../retro/00-decision-log.md](../retro/00-decision-log.md) |
| Catalog — metric formulas | [../../catalog/metrics.yaml](../../catalog/metrics.yaml) |
| Catalog — column dictionary | [../../catalog/dictionary.yaml](../../catalog/dictionary.yaml) |
| Repo README (run instructions) | [../../README.md](../../README.md) |
| Repo conventions | [../../CLAUDE.md](../../CLAUDE.md) |

---

## Current status

As of the 2026-07-27 build, the pipeline compiles, all 5 marts are populated and fresh, and both
assertions pass — see [05-review-and-open-items.md](05-review-and-open-items.md) for the health
snapshot.
