# 04 — Production-readiness plan: deterministic report engine + agent narrative layer

- **Date:** 2026-07-09
- **Goal:** take the retention model + its four reports from "research phase, hand-run by agents" to
  **production**: scheduled, reproducible, transcription-error-free reports where **deterministic work
  is done by tools and agents only do what agents can do** (interpretation, net-new investigation).
- **Scope of this doc:** the plan and its sequencing. No code is written here — each phase below names
  the concrete files/artifacts it will produce. Backed by the current model
  ([reading guide](03-reading-the-agent-marts.md)), the catalog ([`metrics.yaml`](../catalog/metrics.yaml),
  [`dictionary.yaml`](../catalog/dictionary.yaml)), and the existing reports under [`reports/`](reports/).

## 1. Where we are — the deterministic / agentic boundary today

Everything **below the marts is already deterministic and prod-grade**: the Dataform DAG
(`sources → stg_* → int_*/dim_* → retention_agent.*`), the locked catalog, and the CI gates
(`scripts/check_catalog_drift.mjs`, `definitions/assertions/assert_catalog_mart_parity.sqlx`,
`scripts/mirror_descriptions.mjs`).

The leak is the **last mile — mart → report.** Each report under `docs/reports/` was hand-run by an
agent that wrote SQL, ran `bq`, **transcribed numbers into markdown by hand**, re-derived catalog rate
formulas from memory, and applied window/stock-flow/empty-stub rules from memory. Steps that are
*deterministic in nature* are being executed by a *non-deterministic actor* — the source of
transcription risk, non-reproducibility, and duplicated rate math.

```mermaid
flowchart LR
  subgraph DET["Deterministic today (prod-grade)"]
    SRC["sources"]
    STG["stg_*"]
    INT["int_* / dim_*"]
    MART["retention_agent.* (5 marts)"]
    CAT["catalog (metrics + dictionary)"]
    GATE["CI gates: drift + parity"]
  end
  subgraph LEAK["The leak — deterministic work, done by an agent"]
    SQL["hand-written SQL"]
    TAB["hand-transcribed tables + rates"]
  end
  subgraph AGENTIC["Genuinely agentic"]
    NARR["headline / read / follow-ups"]
  end
  SRC --> STG --> INT --> MART
  CAT --> GATE
  MART --> SQL --> TAB --> NARR
```

**Target:** collapse the middle band into a deterministic engine; leave the agent only the narrative.

## 2. Design principle — the catalog is the compiler

Reports become **declarative specs**; a runner turns spec + catalog into SQL, executes under a cost
gate, and emits a **frozen data artifact**. The agent consumes the artifact and writes prose. It cannot
touch a number.

```mermaid
flowchart LR
  SPEC["report specs (YAML)"]
  CATM["catalog/metrics.yaml (rate formulas)"]
  RUN["report_runner (CLI): build SQL - dry_run gate - execute - tabulate"]
  ART["frozen artifact: JSON + CSV + rendered .md tables"]
  AG["agent layer: headline / read / caveats"]
  REP["final report .md"]
  PBI["Power BI / API consumers"]
  SPEC --> RUN
  CATM --> RUN
  RUN --> ART
  ART --> AG --> REP
  ART --> PBI
```

**Rules the engine enforces in code (today they live only in prose + agent discipline):**

- A metric MUST exist in `metrics.yaml`; the runner refuses unknown metrics (no inline formulas ever).
- Rate = `SAFE_DIVIDE(SUM(num), SUM(den))` computed **after** filtering — generated from the catalog, so
  the formula lives in exactly one place.
- `period_grain` is always filtered; `SUM(user_cnt)` across `snapshot_date` is blocked (stock vs flow).
- `--dry_run` first; fail if bytes exceed budget or a partition filter is missing (CLAUDE.md cost rule).
- Window = "last N **shipped** editions" (`users_sent_cnt > 0`) so mid-week empty stubs never take a slot.
- USD-only deposit-value caveat and `read_rate ≤ 1.0` note are auto-attached, not remembered.

## 3. Phased plan

Ordered by dependency and by value-per-effort. Each phase is independently shippable.

### Phase 0 — Baseline hardening (cheapest prod win; no engine needed)
Deterministic data-quality tests that today live as prose caveats in reports.
- **Freshness assertions** — new `definitions/assertions/assert_freshness.sqlx`: max `snapshot_date`
  (distribution) and max `period_start` (movement/message) are within SLA of "today".
- **Volume/anomaly assertions** — row-count and key-count per partition vs a trailing average; flags the
  "week is empty, not partial" case (Weekly Movers report §Caveats) as a *test*, not a footnote.
- **Metric golden tests** — `scripts/test_metrics.mjs`: assert known outputs of each catalog metric on a
  frozen slice, so a refactor can't silently move `read_rate`/`churn_rate`.
- **Deliverable:** these run in CI alongside the existing drift/parity gates.

### Phase 1 — The report engine (the core "tool")
- **Spec schema + specs** — `docs/reports/specs/NN-*.yaml`, one per standing report (start with Weekly
  Movers, mirroring `reports/01-*`). Declares mart, filters, window, group_by, catalog metrics, splits.
- **`scripts/report_runner.mjs`** — reuses the `bq`-over-stdin pattern from `check_catalog_drift.mjs`:
  reads spec + catalog → generates SQL → dry-run cost gate → executes → writes a **frozen artifact**
  (`artifacts/reports/NN-<date>.json` + `.csv` + pre-rendered markdown tables).
- **Guardrails** from §2 baked into the runner.
- **Deliverable:** `node scripts/report_runner.mjs 01` reproduces the Weekly Movers tables byte-stably,
  with zero hand-transcription.

### Phase 2 — Agent narrative layer
- The agent consumes the **frozen artifact only** and writes Headline / Read / caveat interpretation /
  Follow-ups. Existing report structure already maps: Tables + Reproduce + numbers = deterministic;
  Headline + Read + Follow-ups = agentic.
- **Deliverable:** a documented convention (and a prompt/skill) that regenerates a report's prose from an
  artifact without ever editing numbers.

### Phase 3 — Scheduling & ops
- Dataform scheduled release/workflow for the model refresh.
- Cron the report runner (via the `schedule` skill or a cron) so the four standing reports refresh
  without an agent; artifacts are dated and retained (audit + diff-over-time).
- **Deliverable:** hands-off weekly/daily refresh; a stale artifact is itself an alert.

### Phase 4 — Power BI semantic layer
- Today PBI rebuilds measures by hand (reading guide §Connecting). Generate a measure library / semantic
  model from `metrics.yaml` so PBI and the reports share one formula source.
- **Deliverable:** `scripts/gen_pbi_measures.mjs` → importable measure definitions; PBI stops re-deriving.

### Phase 5 — Data-quality & process fixes (unblock credibility)
- **Fix the Unknown-attribution upstream join** ([report 03](reports/03-unknown-attribution-users.md)):
  ~48K real traders collapse to `Unknown` region/device, biasing every cohort cut. Deterministic,
  high-value.
- **Enable a standing Braze holdout** ([recommendation 01](recommendations/01-enable-braze-holdouts.md)):
  without it every "action after message" number is *attributed, not incremental* — the single biggest
  credibility gap for a prod dashboard. This is a process change, tracked here so it isn't forgotten.

## 4. The clean split (what each side owns)

| Deterministic (tools) | Agentic (only what agents can do) |
|---|---|
| SQL generation from catalog, dry-run cost gate, execution | Interpreting *why* (e.g. segmentation converts ~3×) |
| Rate math, rounding, table rendering | Writing the Headline / Read narrative |
| Window / stock-vs-flow / USD guardrails | Deciding which net-new metrics/marts are worth adding |
| Freshness / volume / parity / golden assertions | Ad-hoc investigative probes (the genuine unknowns) |
| Scheduled refresh of the standing reports | Explaining anomalies the tests flag |

## 5. Sequencing

```mermaid
flowchart TB
  P0["Phase 0: baseline hardening"]
  P1["Phase 1: report engine"]
  P2["Phase 2: agent narrative layer"]
  P3["Phase 3: scheduling and ops"]
  P4["Phase 4: Power BI semantic layer"]
  P5["Phase 5: data-quality and holdout"]
  P0 --> P1 --> P2 --> P3
  P1 --> P4
  P0 --> P5
```

- **P0 and P5 can start immediately** (no dependency on the engine).
- **P1 is the backbone**; P2, P3, P4 all hang off it.
- P5's holdout item is a *process* change with external lead time — start the ask early.

## 6. Open questions (decide before/along the way)

- **Report artifact store** — commit dated artifacts to the repo, or a GCS bucket / BigQuery table? (Repo
  = simple diffing; bucket = no repo bloat.)
- **Runner language** — stay in Node (`.mjs`, consistent with existing `scripts/`) or Python? Node keeps
  one toolchain and reuses the `bq`-over-stdin pattern.
- **Spec expressiveness** — how much of the blast-vs-segment / cohort-split logic is declarative in YAML
  vs a small amount of per-report code? Prefer declarative; allow an escape hatch.
- **Holdout ownership** — who owns turning on the standing Braze holdout, and on which sends?

## 7. Definition of done (prod)

- The four standing reports regenerate from `node scripts/report_runner.mjs <n>` with no hand-transcribed
  numbers, under the cost gate, on a schedule.
- Freshness/volume/golden assertions run in CI and on refresh; a failure blocks/flag the report.
- Every number traces to a catalog metric; every rate formula exists in exactly one place.
- The agent's only writeable surface is narrative — it cannot alter a figure.
</content>
</invoke>
