# 05 — Review checklist & open items

- **Audience:** the new owner (data engineer + analyst/BI developer) taking over the retention model.
- **Purpose:** what you should **review and verify** on day one, and everything that is **still open** —
  known defects, tech debt, and doc hygiene — as an actionable, prioritized checklist.
- **How to read the priorities:** **P0** = fix/verify before you trust a cohort-cut number or ship a
  report; **P1** = fix soon, it distorts analysis or blocks automation; **P2** = hygiene / nice-to-have.
- **Companion docs:** the [production-readiness plan](../04-production-readiness-plan.md) owns the *path*
  to scheduled, deterministic reporting (do not restate it — it is summarized in §6 below). The
  [operations runbook](04-operations-runbook.md) tells you how to run and refresh the model.

This doc sits in the handover set: [index](00-index.md) ·
[architecture](01-architecture-and-dataflow.md) · [sources & final data](02-sources-and-final-data.md) ·
[transformation layers](03-transformation-layers.md) · [operations runbook](04-operations-runbook.md) ·
**review & open items (this doc)**.

---

## 1. Current health snapshot (as of the 2026-07-27 build)

All figures below are live results from the handover health probe —
[`probes/20-handover-health-snapshot.md`](../investigation/probes/20-handover-health-snapshot.md). Re-run
that probe's queries yourself (see §5) to confirm nothing has drifted since.

- [x] **Dataform compiles clean.** `Compiled 59 action(s)` — 21 datasets (9 `stg_*`, 7 `int_*`/`dim_*`,
  5 `agent_*` marts) + 38 assertions. `dataform run --dry-run` returned success for **every** action,
  zero errors (exit 0).
- [x] **All 5 consumer marts present and fresh** in `owox-bi-439508.retention_agent` (all built today,
  2026-07-27 ~10:02 UTC):

  | Mart | Rows | Freshness |
  |---|---|---|
  | `agent_message_performance` | 6,025,255 | `period_start` ≤ **2026-07-20** |
  | `agent_lifecycle_distribution` | 1,065,584 | `snapshot_date` ≤ **2026-07-24** |
  | `agent_lifecycle_movement` | 99,361 | `period_start` ≤ 2026-07-20 |
  | `agent_canvas_incrementality` | 4,837 | all-time |
  | `agent_canvas_journey` | 2,023 | all-time |

- [x] **Zero column drift** vs `catalog/dictionary.yaml` — every mart's live column count and order match
  the dictionary exactly. Both headline assertions pass: `assert_agent_enums` = **0 hold rows**,
  `assert_catalog_mart_parity` = **0 hold rows** (an assertion view returns 0 rows when it passes).
- [x] **Grain is clean.** On the latest snapshot (2026-07-24) `agent_lifecycle_distribution` has 7,702
  rows and 7,702 distinct `(lifecycle_status, cohort_first_trade_month, cohort_region,
  cohort_client_type)` combos — a true point-in-time stock, no duplicate grain.
- [x] **No blockers.** External CLI runs, `bq` auth works, all checks stayed cost-safe.

> **Important caveat — freshness is manual.** These marts were built **by hand** today. There is no
> in-repo scheduler (see P1 item below), so **freshness only advances when someone re-runs the CLI**. If
> you open this weeks later, the numbers above will be stale until you refresh. A stale mart is not a
> defect here — it is the absence of automation.

---

## 2. Known defects / data-quality (P0 / P1)

These are real and understood — most are *upstream* or *process* issues, not bugs in this repo's SQL.
Treat them as honesty caveats when reading any cohort-sliced or "did the message work?" number.

- [ ] **P0 — Unknown-attribution upstream join defect.** ~**51,189** real traders (100% have traded,
  98.9% present in Braze) collapse to `region = 'Unknown'` / `device = 'Unknown'` because the attribution
  source (`stg_user_attribution → dim_user_cohort`) fails to join — even though `client_type` from a
  *different* source joins fine. These are **not** ghosts or data loss; it is a join defect. Overall
  attribution coverage is only ~50%, so **every cohort cut by region/device is biased**. Verify and scope
  before trusting segment splits.
  → [probe 18](../investigation/probes/18-unknown-attribution-profile-rerun.md) ·
  [report 03](../reports/2026-07-14/03-unknown-attribution-users.md) · fix tracked as prod-readiness
  [Phase 5](../04-production-readiness-plan.md).
- [ ] **P0 — No standing Braze holdout → causal lift is not measurable.** The only holdout ever run is the
  **March-2026 Spot Crypto launch** (3 canvases). Consequently `agent_canvas_incrementality` is
  near-empty **by design** (4,837 rows, only `V2_Spot_Crypto_Launch`, `has_holdout_flag = true`). Every
  "X% traded after this message" number elsewhere is **attributed, not incremental** — the single biggest
  credibility gap for a production dashboard. This is a *process* change with external lead time; start
  the ask early.
  → [recommendation: enable Braze holdouts](../recommendations/01-enable-braze-holdouts.md).
- [ ] **P1 — `agent_canvas_journey.exited_here_cnt` is always 0.** The Braze `exit_reason` field is never
  populated at runtime, so exits cannot be counted. **Drop-off is reach decline across a branching
  canvas tree, NOT funnel abandonment** — do not read it as "users quit here." Make sure consumers and
  the Power BI model understand this.
  → [probe 15](../investigation/probes/15-canvas-journey-runtime-shape.md) ·
  [probe 19](../investigation/probes/19-canvas-results-rerun-2026-07.md).

---

## 3. Model hygiene / tech debt (P1 / P2)

- [ ] **P1 — No in-repo scheduler.** There is no Cloud Scheduler / Airflow / Dataform release+workflow
  config committed. Refresh cadence is an **open question** — today it is entirely manual (see §1
  caveat). Deciding and wiring a cadence is the backbone of prod-readiness
  [Phase 3](../04-production-readiness-plan.md).
- [ ] **P1 — Email floor drops a transient; ~1% residual remains.** `agent_message_performance` email rows
  start at `period_start >= 2026-01-01` (`vars.emailStartDate`) to drop a Nov–Dec `read > delivered`
  transient. A ~**1% structural read > delivered residual** still remains, so **cap `read_rate` at 1.0
  downstream** (in Power BI / the report layer). Verify the cap is applied wherever `read_rate` is shown.
- [ ] **P2 — `stg_revenue` is an orphan.** It is built but **never `ref()`-ed** by any downstream model.
  Decide: wire it into a mart, or remove it to stop paying for an unused incremental build.
- [ ] **P2 — `int_user_deposit_state` is also an orphan.** Also never `ref()`-ed; `int_lifecycle_daily`
  recomputes its own funded check directly from `stg_deposits`. Same decision: wire it in or remove it.

---

## 4. Doc hygiene (P2)

- [ ] **P2 — `research/final` skips number 04.** There are **two competing, unpromoted** draft notes:
  `research/draft/04-braze-api-canvas-access.md` and `research/draft/04-weekly-movers-reporting.md`.
  Decide which (if either) is authoritative, then promote it to `research/final/04-*.md` or drop it.
- [ ] **P2 — Stray duplicate probe.** `docs/research/draft/probes/10-weekly-movers.md` duplicates the
  canonical `docs/investigation/probes/10-weekly-movers.md`. Remove the stray copy.
- [ ] **P2 — Untracked new docs.** `docs/03-reading-the-agent-marts.md` and
  `docs/04-production-readiness-plan.md` are new/untracked in git — commit them so the successor inherits
  the reading guide and the roadmap.
- [ ] **P2 — Two report generations, no top-level index.** A top-level June cut (`docs/reports/0[1-4]-*.md`)
  and a `docs/reports/2026-07-14/` refresh (which *does* have its own
  [index](../reports/2026-07-14/00-index.md)) coexist with **no top-level index linking the two
  generations**. Add one so a reader knows which run is current.

---

## 5. Recommended first-week review plan

Work top-to-bottom; each step gates the next. This confirms the handover is intact before you change
anything.

- [ ] **1. Verify a fresh compile + dry-run.** From the repo root, run the external CLI
  (`dataform compile` then `dataform run --dry-run`) per the
  [operations runbook](04-operations-runbook.md). Expect `Compiled 59 action(s)` and all-success dry-run.
- [ ] **2. Re-run the health-snapshot queries.** Replay the SQL in
  [probe 20](../investigation/probes/20-handover-health-snapshot.md) (mart inventory, column set,
  freshness `MAX()`, row counts, grain check, both assertion views). Use `bq head` for sample rows — a
  `SELECT * ... LIMIT 5` dry-runs at ~1.6 GB because LIMIT is not credited in a dry-run. Confirm 0 drift
  and both assertions at 0 hold rows.
- [ ] **3. Read the model from the top.** Blueprint ([overview](../blueprint/01-overview.md),
  [agent & marts](../blueprint/02-agent-and-marts.md)) → research/final
  ([data landscape](../research/final/01-data-landscape.md),
  [lifecycle](../research/final/02-lifecycle-model.md),
  [engagement & activation](../research/final/03-engagement-and-activation.md),
  [agent-friendly data](../research/final/05-agent-friendly-data.md),
  [Braze events](../research/final/06-braze-events-explained.md)) → the consumer
  [reading guide](../03-reading-the-agent-marts.md).
- [ ] **4. Confirm Power BI still connects** to `retention_agent` and that its measures apply the
  `read_rate ≤ 1.0` cap and always filter `period_grain` (mixing week + month double-counts).
- [ ] **5. Read the [production-readiness plan](../04-production-readiness-plan.md)** end to end so you
  understand the deterministic/agentic split and the phase sequencing.
- [ ] **6. Triage the P0 defects** (§2) — decide owners and timelines for the attribution join fix and the
  standing-holdout ask.

```mermaid
flowchart TB
  A["Step 1: verify compile + dry-run"]
  B["Step 2: re-run health-snapshot queries"]
  C["Step 3: read blueprint + research/final"]
  D["Step 4: confirm Power BI connects"]
  E["Step 5: read prod-readiness plan"]
  F["Step 6: triage P0 defects"]
  G["P0: attribution join + standing holdout"]
  H["P1: scheduler + read_rate cap"]
  I["P2: orphans + doc hygiene"]
  A --> B
  B --> C
  C --> D
  D --> E
  E --> F
  F --> G
  F --> H
  F --> I
```

---

## 6. Pointer — the road to production (do not restate)

The full roadmap lives in the [production-readiness plan](../04-production-readiness-plan.md). In brief:

- **Everything below the marts is already deterministic and prod-grade** (the Dataform DAG, the locked
  catalog, the drift/parity CI gates). The leak is the **last mile — mart → report**, done today by an
  agent hand-transcribing numbers.
- **Phase 0** hardens with freshness / volume / golden-metric assertions; **Phase 1** is the report engine
  (specs + a `report_runner` that compiles catalog metrics into SQL under a cost gate and emits a frozen
  artifact); **Phases 2–4** add the agent narrative layer, scheduling, and a Power BI semantic layer.
- **Phase 5** owns the two P0 data-quality items in §2 — the Unknown-attribution join fix and the standing
  Braze holdout — the credibility unblockers.
- **Phases 0 and 5 can start immediately**; Phase 1 is the backbone the rest hangs off.
