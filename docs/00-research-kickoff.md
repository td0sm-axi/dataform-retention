# Research Kickoff — Retention Data Model

> One-off kickoff prompt. Paste this into a fresh Claude Code session (or read it first) to start
> the retention data model research. It is meant to be self-contained.

## Objective
Organize our BigQuery data on **trading activity**, **deposits**, and **Braze Currents** into a
coherent **retention data model** that (a) lets us extract retention insights and (b) produces a
clean, documented dataset that feeds a **Power BI** dashboard.

## What "done" looks like for this research phase
- A documented, validated map of the relevant source tables and how they join.
- Agreed definitions: customer/account grain, "active", retention/churn windows, deposit & trading
  recency, and the cohort key.
- A proposed target model (staging → core → mart) and the Power BI-facing dataset shape.
- Every claim backed by a recorded SQL probe; every legacy query slated for refactor analyzed.

## Environment
- Project `owox-bi-439508`; `bq` CLI is authenticated. Run probes with `bq query --use_legacy_sql=false`.
- Start from these datasets and confirm the real source-of-truth tables:
  - Trading/deposits: `payv2`, `PayV2_`, `CRM_Data`, `mart`
  - Braze: `braze_currents_data`, `braze_dataset`
  - Existing retention/output: `retention_analytics`, `retention_test_tables`, `powerbi_staging_dataset`

## How to work (conventions)
- **Probes**: before asserting anything about the data, run a probe and record it under
  `docs/investigation/probes/NN-slug.md` using the probe template (question → SQL → result → finding).
  Keep probes cheap: prefer `--dry_run` to check bytes, `LIMIT`, partition filters, and
  `INFORMATION_SCHEMA` over full scans.
- **Existing SQL to refactor**: when the user pastes legacy SQL, save it verbatim under
  `docs/investigation/refactor/NN-slug.md` with: source, what it does, problems, refactor proposal, risks.
- **Research notes**: synthesize findings under `docs/research/draft/NN-slug.md`. Each note must
  include at least one **renderable mermaid** diagram (lineage / ERD / pipeline flow / cohort logic).
  Link to the probe notes that back it. Promote reviewed notes to `docs/research/final/`.
- **Naming**: `NN-slug.md`, next free number across the folder; existing numbers are permanent.

Templates live in `docs/templates/` — `research-note.md`, `probe-note.md`, `refactor-note.md`.

## First steps
1. Inventory source tables with `INFORMATION_SCHEMA` (row counts, partitioning, date ranges, key columns)
   for trading, deposits, and Braze — record as probe notes.
2. Establish the customer/account grain and how deposits, trading, and Braze keys relate.
3. Draft an initial source→target lineage research note with a mermaid diagram and open questions.
