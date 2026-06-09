# Retention Model Build — Dataform Kickoff (agent-friendly marts)

> Self-contained prompt. Paste this into a fresh Claude Code session.
> **This iteration BUILDS the model in Dataform** — `stg → int → mart` — per the signed-off blueprint
> [`blueprint/01-overview.md`](blueprint/01-overview.md), shaped to the **agent-friendly mart spec** from
> the planning iteration [`01-agent-mart-kickoff.md`](01-agent-mart-kickoff.md). This is the **build**;
> research and design are already done. Follows the conventions in [`../CLAUDE.md`](../CLAUDE.md).

---

## 0. Scope guardrail (read first)

- **Deliverable = a working Dataform project.** Real `stg → int → mart` SQL, `workflow_settings.yaml`,
  declarations, assertions — materializing the marts in §B3 of the blueprint, shaped per the
  agent-friendly spec. It must compile and run.
- **Build the design, don't redesign it.** The lifecycle model, definitions, grains, and mart→question
  mapping are **locked** in [`blueprint/01-overview.md`](blueprint/01-overview.md) (§B1–B5). Do not
  re-derive them. If you find a blueprint claim contradicted by the data, **stop and flag it** (raise
  via AskUserQuestion + the retro log) rather than silently diverging.
- **Consume the agent-friendly plan.** The mart shape, naming, the metric/definition layer, the
  data-dictionary mechanism, and the query guardrails are specified in the signed-off plan
  [`blueprint/02-agent-and-marts.md`](blueprint/02-agent-and-marts.md) (output of
  [`01-agent-mart-kickoff.md`](01-agent-mart-kickoff.md)). **Build to that plan's §B1 (agent mart spec),
  §B4 (build checklist), and §B5 (open items).** Where this kickoff and the plan differ, the **plan
  wins** — it is the more specific, later artifact.
- **Out of scope (backlogged):** user-trait dissection / Braze trait sourcing
  ([`backlog/01-user-traits.md`](backlog/01-user-traits.md)) and the retention **agent build itself**
  (a later iteration). This prompt builds the **data** the agent will read.
- **Probe before you assert.** Any *new* data claim still needs a recorded probe under
  `docs/investigation/probes/`. But prefer the existing probes — don't re-run what's already answered.

---

## 1. Objective & what "done" looks like

Build the clean, normalized, **agent-readable** retention data model that feeds both Power BI and the
(future) retention agent. Done means:

- A Dataform project that **compiles and runs end-to-end**, materializing the **agent marts** in plan
  §B1.1 — note these are a **reshaped** projection of the blueprint §B3 marts, not a 1:1 rename:
  - `agent_message_performance` — **merges** blueprint `mart_message_reach` + `mart_engagement_funnel`
    (one wide table: reach + funnel + action, message × period × channel × cohort).
  - `agent_canvas_journey` — from `mart_canvas_journey`, with step names from the Braze design dictionary.
  - `agent_lifecycle_distribution` — `mart_lifecycle_daily` **pre-aggregated** to status counts per
    cohort/day (no row-level user data exposed to the agent).
  - `agent_lifecycle_movement` — `mart_lifecycle_transition` **rolled up** to period × cohort base+event
    counts.
  - `agent_canvas_incrementality` — **new, conditional** (see §5.3).
- Each layer does its blueprinted job: **stg** (cleaned, typed, shard-pinned, no business logic) →
  **int** (conformed business entities) → **mart** (Power-BI- and agent-facing facts).
- **Locked definitions hold** (blueprint §B4): lifecycle thresholds, "read" = human open + click,
  cohort = first-trade month × region × acquisition, D0-D1 action window,
  `message_id = COALESCE(campaign_id, canvas_id)`, **clean rebuild — no legacy parity**.
- The marts are **agent-friendly** (per plan §B1): self-describing names, **additive counts stored — not
  rates** (rates are computed by the metric catalog after filtering, so the agent can't sum a rate; plan
  §B1.2), a metric/definition layer as the single source of KPI truth, a machine-readable data
  dictionary, **no raw PII in agent-readable tables**, and the BigQuery query guardrails.
- **Assertions pass** (uniqueness on declared grain, not-null keys, accepted ranges) and the build is
  **incremental + cost-safe** (partitioned, clustered, shard-pinned).

---

## 2. Environment & cost discipline (read before any query)

- BigQuery project `owox-bi-439508`; `bq` CLI authenticated. Confirm the Dataform execution
  context/target dataset before running.
- **`--dry_run` first** on any exploratory query; report bytes. Braze Currents tables are date-sharded
  — **always pin `_TABLE_SUFFIX`** (esp. `canvas_step_progression`, ~13 GB — see blueprint §B5).
- Make marts **incremental** with partition + cluster keys; pin date ranges; never `SELECT *` on
  wide/sharded sources. Validate on a small date window before a full backfill.
- Be frugal with tokens and bytes; summarize, don't dump rows.

---

## 3. What's already decided (don't re-discover — build to it)

- **Sources, grains, keys** — blueprint §B1 (backed by probes 01–05): `CRM_Data.active_users_v2_*`
  (trading, user×day), `payv2.deposit_succeeded` (deposits), `CRM_Data.revenue_v2_*` (revenue),
  `CRM_Data.events_ntc_v2_*` (first trade), `user_attribution_model.mart_attribution__user`
  (cohort dim), `braze_currents_data.*` (messaging), `canvas_step_progression_*` (journey).
- **Identity bridge** — `external_user_id` (Braze) = `user_id` (CRM); **LEFT-join**, keep the
  ~11% unmatched prospect tail. **Cohort key = `user_id`**.
- **Target architecture** — blueprint §B2 lineage (`stg_*` → `int_*` → `mart_*`) and §B2 layer roles
  (e.g. `int_user_trade_state` windows trade recency once; `int_message_delivery` is one row per
  user×message with funnel flags; `dim_user_cohort` is one row per user).
- **Mart → business-question mapping** — blueprint §B3.
- **Edge cases & cost rules** — blueprint §B5 (pin shards; use `active_users_v2.date` not the shard
  suffix; filter deposits on `timestamp`; exclude never-traded from the lifecycle ladder but keep them
  for reach; don't INNER-join Braze→CRM; avoid the legacy `COALESCE(...,1)` invented-trade pattern).
- **Agent-friendly mart spec** — plan [`blueprint/02-agent-and-marts.md`](blueprint/02-agent-and-marts.md)
  §B1: agent mart shapes (§B1.1–B1.3), the **checked-in YAML metric catalog + data dictionary** (§B1.4),
  and the BigQuery query guardrails (§B1.5).
- **Cohort attributes (resolved 2026-06-09)** — carry the **descriptive `mart_attribution__user` fields
  as-is**: region (`geo_country`/`country_code`), `device_category`, `device_os`, `client_type`,
  `attributed_source`/`_medium`/`_campaign`, plus first-trade month. **Exclude** raw identifiers
  (`user_pseudo_id`, `partner_token`, `affid`, `promocode`) and pipeline/internal columns. Finer Braze
  user traits are backlogged ([`backlog/01-user-traits.md`](backlog/01-user-traits.md)).
- **Braze API access (verified)** — host `https://rest.iad-06.braze.com`; key carries `canvas.list` +
  `canvas.details` ([`investigation/probes/13-braze-api-access-check.md`](investigation/probes/13-braze-api-access-check.md)).
  Key lives in git-ignored `.env` (`BRAZE_API_KEY` / `BRAZE_REST_HOST`) — never hard-code it.

---

## 4. Build order & layer requirements

Build bottom-up; validate each layer before the next.

1. **`stg_*` — one cleaned model per source.** Rename to the agent-friendly convention, cast types
   (`TIMESTAMP_SECONDS(time)` for Braze, normalize `machine_open`, derive `message_id`), pin shards.
   **No business logic.** Fixes the legacy full-scans.
2. **`int_*` — conformed business entities** (blueprint §B2): `int_user_trade_state`,
   `int_user_deposit_state` (funded flag = deposit within last 30 days), `dim_user_cohort`,
   `int_message_delivery` ("read" = human open excl. `machine_open`, or click), `int_activation_action`
   (trade + deposit events for D0-D1), `int_canvas_journey` (step path, steps-passed, exit step).
   **Harvest the design-time step dictionary** (step id → name/type/routing) from Braze `/canvas/details`
   (host + key per §3) and join it to the runtime journey to label steps (plan §B1.1; probe 13). Page
   `/canvas/list` 100-at-a-time. Record the harvest as a probe if it lands new data.
3. **agent marts — Power-BI- and agent-facing facts**, built to **plan §B1.1–B1.3** (the merge, the two
   lifecycle rollups, and the conditional `agent_canvas_incrementality`). For incrementality, carry
   `canvas_entry.in_control_group` down by `external_user_id × canvas_id × canvas_entry_id` (plan §B1.3).
4. **Metric catalog + data dictionary** — author **checked-in `catalog/metrics.yaml` + `catalog/dictionary.yaml`**
   (plan §B1.4), copy the blueprint §B4 locked definitions in **verbatim**, **mirror** them into BigQuery
   table/column descriptions, and add a **CI assertion that every catalog metric resolves to a real mart
   column** (and vice-versa).
5. **Assertions** — grain uniqueness, not-null keys, accepted enum/range checks, row-count sanity.

---

## 5. The result framework the marts must support (all four dimensions)

The marts must emit the measures the agent needs to answer "did it work?" across **all four** (see `01`
§5):

1. **Funnel conversion (trade & deposit, D0-D1)** — `agent_message_performance`
   (read_cnt → traded_d0d1_cnt / deposited_d0d1_cnt).
2. **Engagement quality** — human vs machine opens (Apple MPP), CTR, unsubscribe/bounce — confirm the
   signals exist (probes 01, 11) and expose them as columns on `agent_message_performance`.
3. **Incrementality vs holdout/control** — **RESOLVED: control data exists but is conditional**
   (probe 12). `canvas_entry.in_control_group` is populated, but holdouts have only ever run on ~3
   canvases (the March-2026 Spot Crypto launch). Build `agent_canvas_incrementality` (control vs
   treatment lift) **for those canvases**, with a `has_holdout_flag`; for every other message the mart
   has no row and the **agent must say "no holdout configured"** — **do not fabricate incrementality**.
   The mart is the standing frame for when holdouts become routine (see
   [`recommendations/01-enable-braze-holdouts.md`](recommendations/01-enable-braze-holdouts.md)).
4. **Revenue / deposit value & lifecycle movement** — deposit amount/value
   (`agent_message_performance.deposit_amount_d0d1_usd`) and lifecycle transitions (e.g.
   dormant→reactivated) via `agent_lifecycle_movement`.

---

## 6. Confirm during the build (blueprint §B6 open items — don't block start)

Raise via AskUserQuestion + record in the retro log as you hit them:

1. Power BI **refresh cadence** / snapshot vs incremental / **history depth**.
2. Whether `mart_attribution__user.reporting_date` implies **re-attribution** (snapshot vs SCD-2).
3. Whether `uninstall` / `subscription_*_state_change` / email `bounce` should feed a
   **churn/deliverability risk** signal.
4. Whether **churn rate** is needed weekly in addition to monthly.
5. **Catalog ↔ mart CI drift check** — finalize the assertion shape (plan §B5).
6. **Small-cohort masking** — whether to suppress agent-readable cohort cells below ~20 users (plan §B4,
   non-blocking recommendation).

---

## 7. Workspace, structure & autonomy

- Build the Dataform project where it belongs (scaffold the project structure; pick sensible
  `definitions/` layout for `stg`/`int`/`mart`). `NN-slug` applies to **docs**, not to model SQL files
  — name models by the agent-friendly convention from `01`.
- Spawn subagents for fan-out (e.g. parallel `stg_*` per source), then synthesize. Agents inherit the
  cost discipline in §2.
- Keep any new docs (probes, notes) under the existing `docs/` structure with `NN-slug` naming.

---

## 8. Document everything for the retro loop

Append to [`retro/00-decision-log.md`](retro/00-decision-log.md), dated: build decisions (+ why +
alternatives), any blueprint claim the data contradicted, assumptions, anomalies, and how open items got
resolved. Leave a trail a future retro can reconstruct.

---

## 9. Working rules recap

- **BUILD this iteration** — a compiling, running Dataform `stg → int → mart`. Traits and the agent
  itself are out of scope (backlog / later iteration).
- **Build to the locked blueprint** (§B1–B5) and the **agent-friendly spec** from `01`; don't redesign,
  and **flag** (don't silently diverge from) any contradiction.
- **Probe before you assert** for any *new* data claim; reuse existing probes otherwise.
- **Incremental + cost-safe**: `--dry_run`, pin shards/partitions, cluster, test on small data.
- **Agent-friendly + PII-safe**: self-describing names, one metric-definition source, machine-readable
  dictionary, **no raw PII in agent-readable marts**.
- **Assertions must pass**; **clean rebuild — no legacy parity**.
- **Document as you go** → the retro log; **ask, don't assume** for the §6 open items.
