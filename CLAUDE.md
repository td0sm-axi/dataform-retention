# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Purpose

Research phase for a **retention data model** (trading/forex). Goal: organize BigQuery data on
trading activity, deposits, and Braze Currents into a model from which insights can be extracted,
and build a dataset that feeds a **Power BI** dashboard. The entry point is
[`docs/00-research-kickoff.md`](docs/00-research-kickoff.md).

## Repository layout

```
docs/
  00-research-kickoff.md   # the kickoff prompt — start here
  research/draft|final/    # research notes (NN-slug.md), promoted draft → final
  investigation/probes/    # SQL probe records (question → SQL → result → finding)
  investigation/refactor/  # existing SQL to refactor (verbatim) + analysis
  templates/               # research-note / probe-note / refactor-note templates
```

## BigQuery

- Project `owox-bi-439508`; `bq` CLI is authenticated. Query with `bq query --use_legacy_sql=false`.
- Key datasets: `payv2` / `PayV2_` / `CRM_Data` / `mart` (trading & deposits),
  `braze_currents_data` / `braze_dataset` (Braze), `retention_analytics` /
  `retention_test_tables` / `powerbi_staging_dataset` (existing retention & output).
- **Cost safety:** before running a probe, check bytes with `--dry_run`; prefer partition filters,
  `LIMIT`, and `INFORMATION_SCHEMA` over full table scans.

## Conventions

### File naming

Docs files follow the `NN-slug.md` convention (e.g. `01-overview.md`, `02-retention-policy.md`).

- New items append the **next free number** across the folder.
- Existing files **keep their number permanently** — even after they're resolved. Never renumber existing files.

### Research workflow

- **Probe before you assert.** Any claim about the data must be backed by a recorded probe under
  `docs/investigation/probes/`.
- **Every research note needs at least one renderable mermaid diagram** (lineage, ERD, pipeline
  flow, or cohort logic).
- When the user pastes legacy SQL to refactor, save it **verbatim** under
  `docs/investigation/refactor/` before analyzing it.
- Notes start in `docs/research/draft/` and are promoted to `docs/research/final/` once reviewed.
- Use the templates in `docs/templates/` for new notes.

### Mermaid diagrams (must render — these rules prevent parse errors)

- **One statement per line.** Never chain statements with `;` on a single line. In Mermaid `;` is a
  statement *terminator*, not a separator — `classDef x ...; class A x;` on one line is a parse error.
  Put `classDef` and each `class` assignment on **their own lines** (no trailing `;` needed).
- **Always quote node and edge labels** with double quotes: `A["My label"]`, `A -->|"on edge"| B`,
  `subgraph S["Title"]`. Required whenever a label contains a space or any of `:`/`/`/`(`/`)`/`-`/`~`/
  `,`/`#`/`.`/`&`. Parentheses and `~` in an *unquoted* label are the most common breakers.
- Keep node **IDs** simple (letters/digits/underscore, no spaces); put all the human text in the
  quoted label. Don't reuse a one-letter ID that collides with another node in the same diagram.
- Prefer plain shapes (`["..."]`, `{"..."}`); avoid fancy shapes (`[[...]]`, `[(...)]`) unless needed.
- **Validate before saving:** every research/blueprint note's diagrams must be syntactically
  renderable Mermaid. If unsure, simplify rather than risk a parse error.
