# Decision & Retro Log — Retention Data Model Blueprint

> Running log for the research + blueprint iteration (kickoff: [`../00-research-kickoff.md`](../00-research-kickoff.md)).
> Dated entries of **findings**, **decisions** (+ alternatives + why), **unclear moments**, and **open
> questions**. A later retro session uses this to reconstruct *how* the blueprint was reached and where
> it is soft. Newest entries at the bottom of each section.

---

## Findings (each links its backing probe)

- **2026-06-08** — `braze_currents_data` is a daily-sharded Currents export, 25 event families, history
  from 2025-11-13. Identity bridge `external_user_id` (Braze) = `user_id` (CRM). See
  [[probes/01-braze-currents-inventory]].
- **2026-06-08** — Trading source of truth is `CRM_Data.active_users_v2_*`: **one row per `user_id`
  per daily shard** (327,147 rows = 327,147 distinct users in shard `20260606`), carrying
  `last_traded_date`, `last_traded_platform`, `activity`. `user_id` = **customer** (not account). See
  [[probes/02-source-inventory]], [[probes/03-active-users-grain]].
- **2026-06-08** — Deposit source of truth is `payv2.deposit_succeeded`: one row per successful
  deposit, keyed by `user_id` + `trading_account_id`, `timestamp` TIMESTAMP (full history to today, 0
  nulls), `trading_account_amount`. `payv2` is a superset of `PayV2_`. See [[probes/04-deposit-source]].
- **2026-06-08** — Customer vs account grain confirmed: deposits average **1.16 trading accounts per
  user** (max 15). Cohort key = `user_id`; account is a child dimension. See [[probes/03-active-users-grain]].
- **2026-06-08** — Braze↔CRM join: **0% null** `external_user_id`, **~89%** of emailed users match the
  CRM trading universe; the ~11% gap = non-trading contacts (prospects/leads). See [[probes/05-join-coverage]].
- **2026-06-08** — Churn boundary: reactivations collapse after 90 days (~5% of all reactivations
  occur at gap >90d); a large standing population sits at 91-365 days. The **90-day cutoff is
  supported.** See [[probes/06-churn-boundary]].
- **2026-06-08** — Messaging is **canvas-dominated** (email 78% canvas, push 59% canvas); both ids null
  together ≈ 0. `COALESCE(campaign_id, canvas_id)` rollup is sound. See [[probes/07-campaign-canvas-split]].
- **2026-06-08** — `canvas_step_progression` carries `canvas_step_id/name`, `next_step_id`,
  `progression_type`, `is_canvas_entry`, `exit_reason`, `canvas_entry_id` → journeys/drop-off are
  reconstructable as a step graph. See [[probes/08-canvas-journey]].

## Decisions (what / alternatives / why)

- **2026-06-08 — Cohort key = `user_id` (customer-level).** Alternatives: trading-account grain.
  Chosen because `active_users_v2` and Braze identity are both user-level; account stays a dimension on
  the deposit/trade facts. *Why:* retention is a person behaviour, and Braze can only be joined at the
  person level.
- **2026-06-08 — Deposit source = `payv2.deposit_succeeded` (not `PayV2_`, not `first_deposit_*`).**
  `payv2` is the superset; `first_deposit_succeeded` is reproducible from the
  `is_customer_first_successful_deposit` flag. *Why:* one source, no duplication.
- **2026-06-08 — Keep the 90-day churn cutoff as a tunable constant, default 90.** Evidence (reactivation
  decay) supports it; leaving it tunable lets the build iteration A/B it.
- **2026-06-08 (retention team sign-off) — four definitions locked:**
  - **"Read" = human open + click** (exclude `machine_open` / Apple MPP). *Why:* MPP machine-opens
    inflate email opens; human open is the honest engagement signal.
  - **`at_risk_funded` = Churned + deposit within last 30 days.** *Why:* tight window = genuinely
    still-funded win-back targets, not stale balances.
  - **Cohort = first-trade month × region × acquisition**, with region + acquisition from
    `user_attribution_model.mart_attribution__user` ([[probes/09-attribution-source]]). *Why:* that
    table is the canonical per-user attribution + geo dimension; supersedes legacy `attributes_v2` geo.
  - **No parity constraint — clean rebuild.** *Why:* the new model is the source of truth; legacy
    `retention_analytics` output has known defects (no terminal Churned, invented-trade COALESCE) we
    intend to fix, so reconciling to it would lock in the bugs.

## Unclear moments / to double-check

- `active_users_v2` shard `20260606` carries `date = 2026-06-05` → the shard suffix is the **load date**,
  the `date` column is the **data date** (load lag of ~1 day). The build must standardise on `date`,
  not the suffix. (Legacy SQL mixes `_TABLE_SUFFIX`, `ingestion_timestamp`, and `date` — see refactor notes.)
- `active_users_v1` (272M rows) vs `v2` (50.9M) — v2 assumed canonical (used by all legacy SQL); v1 not
  probed. Double-check v1 is truly deprecated before the build.
- Deposit `_PARTITIONTIME` only goes back to 2026-02-01 though `timestamp` history reaches 2024-12-28 —
  partition-pruning by `_PARTITIONTIME` silently drops older history. Filter on `timestamp` for full history.
- `events_ntc_v2` property names not exhaustively enumerated (legacy SQL uses `client_type`, `platform`).

## Open questions (see kickoff §9; status tracked here)

- ✅ **RESOLVED 2026-06-08** — **"at-risk funded"** = deposit within last 30 days.
- ✅ **RESOLVED 2026-06-08** — **"Read"** = human open + click (machine opens excluded).
- ✅ **RESOLVED 2026-06-08** — **Cohort** = first-trade month × region × acquisition, from
  `mart_attribution__user`.
- ✅ **RESOLVED 2026-06-08** — **Parity** = none, clean rebuild.
- ⬜ **Power BI** — refresh cadence, snapshot vs incremental, history depth. **Still open.**
- ⬜ **Attribution mutability** — does `mart_attribution__user.reporting_date` mean re-attribution
  (snapshot vs SCD-2)? **Confirm in build.** [[probes/09-attribution-source]]
- ⬜ **Churn signals beyond inactivity** — fold `uninstall`, `subscription_*_state_change`, email
  `bounce`/`soft_bounce` into a deliverability/churn-risk signal? **Still open.**
- ⬜ **Churn-rate period** — monthly locked; is weekly also needed for Power BI? **Confirm.**

- **2026-06-08 — Reactivated is an explicit transient state, not a direct edge back to Active.**
  Lifecycle flow is now `active → dormant → reactivated → active / dormant`: a dormant/churned user
  who trades again enters **Reactivated** (carrying dormancy depth), then resolves to **Active** if
  they keep trading (≤7d) or relapses to **Dormant_7** if they go quiet again. *Why:* matches the
  legacy `Reactivated_Dormant{depth}` 7-day window status and lets us measure reactivation *durability*
  (did they stick?). Diagrams updated in blueprint A2 and [[research/final/02-lifecycle-model]].

## Session summary (2026-06-08)

Research + blueprint iteration complete (docs only, no model code). Deliverables:
- **8 probe notes** (`investigation/probes/01-08`) — Braze inventory, source inventory, trading grain,
  deposit source, join coverage, churn boundary, campaign/canvas split, canvas journey.
- **3 refactor notes** (`investigation/refactor/01-03`) — lifecycle state machine, dormancy/reactivation
  events, Braze channel engagement (verbatim SQL preserved in `sql/inbox/`).
- **3 research notes** (`research/final/01-03`) — data landscape, lifecycle model, engagement &
  activation. **Promoted to `final/` (2026-06-08).**
- **1 blueprint** (`blueprint/01-overview.md`) — business narrative + technical appendix, all 6
  required diagrams, mart→business-question mapping.

**Next iteration (build):** implement stg → int → mart in Dataform per blueprint §B2, after the §B6
open questions are signed off. Bytes spent this session: metadata + a handful of single-shard / small
slices only (cost discipline held).

---

# Iteration 2 — Agent-friendly marts & retention insight agent (kickoff: [`../01-agent-mart-kickoff.md`](../01-agent-mart-kickoff.md))

> Research + **plan only** — no build. Adapts the signed-off blueprint marts to be agent-consumable and
> specifies the retention insight agent.

## Findings (2026-06-09)

- **2026-06-09 — Holdout/control data EXISTS but is not standing practice.** `canvas_entry.in_control_group`
  (BOOL, 0% null) is the real holdout signal at user×canvas-entry grain. Full history (23.0M entries):
  **161,128 control entries across only 3 canvases — all one launch** (`..._Spot_Crypto_Launch`, entered
  2026-03-05); **0** in the recent week. `canvas_experiment_step_conversion` also carries a named **"Control"**
  split (449 rows, 2 canvases, Feb–Mar 2026). **No** campaign/message-level control variation found;
  `campaign_conversion` has no `in_control_group` column at all. See [[probes/12-holdout-control-existence]].
- **2026-06-09 — Cohort attributes for an agent are coarse + ~50% covered.** Device/region available via
  `mart_attribution__user` (probe 11); no per-user age/DOB anywhere in BigQuery. Sets the PII/coarseness line
  for agent-readable marts. See [[probes/11-email-reader-metadata]].

## Decisions (what / alternatives / why) — 2026-06-09

- **Metric layer = checked-in YAML/JSON catalog** (`catalog/metrics.yaml` + `dictionary.yaml`).
  Alternatives: BigQuery catalog table, Dataform assertions, BigQuery semantic view. *Why:* git-reviewable,
  cheap, decoupled from BQ, and **ports to the future SDK app verbatim**; the build mirrors it into BQ
  column descriptions and a CI assertion keeps them in sync. Locked §B4 definitions are copied in verbatim
  and not redefinable. See [[research/final/05-agent-friendly-data]].
- **Agent layer = denormalised "one-big-table" marts on top of the existing star.** Alternative: point the
  agent at the existing dashboard marts / a star schema. *Why:* every join is a place an LLM mis-keys or
  fans out; OBT removes the choices the agent can get wrong. Core `stg → int → mart` blueprint is unchanged;
  agent marts are a thin projection. Mapping in [[blueprint/02-agent-and-marts]] §B1.1.
- **Access surface = Claude Code subagent prototype first, SDK-portable.** Alternative: build the SDK app
  now. *Why:* fastest path to a usable agent for the Head of Retention; tool contracts + catalog + system
  prompt are written to cross to an Agent SDK app later without mart changes.
- **Incrementality = conditional mart + flag the gap.** Alternatives: design-but-block, or defer to backlog.
  *Why:* the data supports lift *only* for the canvases that ran a control (probe 12), so build
  `agent_canvas_incrementality` for those and have the agent explicitly refuse lift elsewhere
  ("no holdout configured") rather than fabricate causality. Recommend retention enable a default holdout.

## Unclear moments / to double-check (2026-06-09)

- Why control (120K) > treatment (51K) on the main Spot Crypto canvas — unusual split; confirm the holdout
  design with whoever set it up before quoting lift from it.
- Coarseness line: exactly which geo/device fields may appear in an agent-readable mart (governance sign-off).

## Open questions (iteration 2; status tracked here)

- ✅ **RESOLVED 2026-06-09** — Metric layer = checked-in YAML/JSON catalog.
- ✅ **RESOLVED 2026-06-09** — Access surface = Claude Code prototype first, SDK-portable.
- ✅ **RESOLVED 2026-06-09** — Incrementality = conditional mart + flag the gap.
- ✅ **RESOLVED 2026-06-09** — **Braze cluster host & key permissions**: host
  `https://rest.iad-06.braze.com`; key carries `canvas.list` + `canvas.details`, both verified with a live
  read (HTTP 200, `success`; `/canvas/details` returns `steps[]`/`variants[]`/`next_paths`). Key held
  outside the repo. See [[probes/13-braze-api-access-check]].
- ⬜ **Catalog ↔ mart drift** — CI assertion design. **Confirm in build.**
- ✅ **RESOLVED 2026-06-09** — **Cohort-attribute / PII line**: carry the **descriptive
  `mart_attribution__user` fields as-is** (region, device_category, device_os, client_type, attributed
  source/medium/campaign) into the agent marts; exclude raw identifiers (`user_pseudo_id`, `partner_token`,
  `affid`, `promocode`) + pipeline cols. Finer/Braze user traits stay backlogged ([[backlog/01-user-traits]]).
  Recommended (non-blocking) small-cohort mask (<~20 users). *Why:* unblocks the build now; trait expansion
  is its own later piece.
- 🔁 **ACTIONED 2026-06-09** — **Holdout enablement**: retention is **not** using Braze control groups, so
  this is an **education + rollout** task, not a data task. Produced a share-ready brief
  ([[recommendations/01-enable-braze-holdouts]]) recommending a **10% pilot holdout on 1–2 recurring
  Canvases now → 5–10% standing default**. The flag flows into `agent_canvas_incrementality` with no extra
  build. **Lead-time item: data only accrues after it's switched on.** *Why a recommendation, not a
  decision we can make:* it's a business/process change owned by the retention team.

## Session summary (2026-06-09)

Agent + marts **research + plan** iteration (docs only, no build). Deliverables:
- **1 probe** ([[probes/12-holdout-control-existence]]) — holdout/control existence. ~0.95 GB scanned.
- **1 research note** ([[research/final/05-agent-friendly-data]], **promoted to final 2026-06-09**) — agent-friendly data best
  practices, 2 mermaid diagrams.
- **1 plan** ([[blueprint/02-agent-and-marts]]) — agent-friendly mart spec reconciled to blueprint §B3,
  metric-catalog/dictionary shape, illustrative agent system prompt + tool contracts, result framework
  (4 dimensions), build hand-off checklist.

**Next:** research note promoted to `final/` on review; then the build iterations (marts →
[`../02-model-build-kickoff.md`](../02-model-build-kickoff.md); agent → later request).

- **2026-06-09 — Braze access verified & key stored.** Host `rest.iad-06.braze.com`, `canvas.list` +
  `canvas.details` confirmed live ([[probes/13-braze-api-access-check]]); key in git-ignored `.env`
  (+ `.env.example` template, `.gitignore` added).
- **2026-06-09 — Realigned the marts build kickoff to the plan.** `../02-model-build-kickoff.md` predated
  the finalized plan and was stale on specifics; updated §0/§1/§3/§4/§5/§6 to point at the **agent marts**
  (merge + 2 rollups + conditional incrementality), the **counts-not-rates** rule, the **checked-in YAML
  catalog + CI drift assertion**, the **canvas step-dictionary harvest** from `/canvas/details`, the
  resolved **cohort attributes**, and the verified **Braze access**. Build is unblocked.

---

# Iteration 3 — Model BUILD (Dataform `stg → int → mart`) (kickoff: [`../02-model-build-kickoff.md`](../02-model-build-kickoff.md))

> The build iteration. A compiling, running Dataform project materialising the agent marts to the plan.
> Project lives at the repo root (`workflow_settings.yaml`, `definitions/`, `includes/`, `catalog/`,
> `scripts/`). Output datasets (EU): `retention_model` (stg/int/dim + the row-level lifecycle), the
> allowlisted **`retention_agent`** (agent marts only), `retention_model_assertions`.

## Build decisions (what / alternatives / why) — 2026-06-09

- **Project shape: root Dataform 3.x with `workflow_settings.yaml`.** 9 `stg_*` (incremental, shard-pinned)
  → 7 `int_*`/`dim_*` → 5 `agent_*` marts + 2 standalone assertions. *Why:* matches blueprint B2 lineage;
  agent marts isolated in their own dataset so the agent allowlist = one dataset.
- **Incrementality strategy.** Heavy source scans (`stg_*` over Braze/CRM shards) are **incremental** and
  pin `_TABLE_SUFFIX` (recent shards on incremental, family floor on full refresh) — the cost lever. The
  `int`/`mart` layers read the materialised `retention_model` tables (cheap) and are mostly full-refresh
  `table`s; `int_lifecycle_daily` + `agent_lifecycle_distribution` are incremental by date. *Why:* keeps
  daily appends cheap while keeping aggregate marts simple/correct.
- **History depth / period grain (requester, 2026-06-09).** **Full-history incremental daily** (backfill
  from each source floor: Braze `20251113`, trading `20250708`); marts emit **both monthly and weekly**
  (`period_grain` column — must always be filtered; never aggregate across grains).
- **Metric layer mechanics.** Checked-in `catalog/metrics.yaml` (17 metrics, locked B4 defs verbatim) +
  `catalog/dictionary.yaml` (one entry per agent column). Mirrored into BigQuery **column** descriptions
  by `scripts/mirror_descriptions.mjs`; table descriptions set inline. **Two** CI drift gates: the Node
  `scripts/check_catalog_drift.mjs` (checks the YAML against live `INFORMATION_SCHEMA`, both directions +
  metric source_mart/filters) and the Dataform `assert_catalog_mart_parity` assertion (static include
  generated from the dictionary by `scripts/gen_catalog_include.mjs`, since Dataform's vm2 sandbox blocks
  `fs` in includes). Both pass.

## Data contradictions found & resolved (flag, don't silently diverge — kickoff §0)

- **Deposit value is multi-currency; the plan's `*_usd` column assumed USD.** `payv2.deposit_succeeded`
  is USD ~65% / EUR ~22% / CAD/SGD/JPY/GBP/CHF/AUD…, and **no FX/exchange-rate table is accessible** in
  the project. **Resolved (requester, 2026-06-09):** `deposit_amount_*_usd` sums **USD-currency deposits
  only**; `deposited_d0d1_cnt` counts deposits in **all** currencies, `deposited_usd_cnt` the USD ones.
  Caveat recorded in the catalog (`locked_definitions.value_currency_caveat`) and column descriptions.
  *Follow-up:* source an FX feed to make value fully cross-currency.
- **`canvas_entry_id` is NOT a per-user traversal key** (probe 08 left this "assumed; validate in build").
  Validated false: one `canvas_entry_id` is shared by up to **~93,407 distinct users** (it's a canvas-run/
  variation-level id, not the per-user entry instance). *Resolution:* keyed the journey **per user** —
  `int_canvas_journey` grain = `canvas_id × external_user_id × canvas_step_id`; `agent_canvas_journey`
  reach/drop-off denominators are **distinct users** (`canvas_users_total`), not entries. Re-entries by the
  same user are collapsed into one traversal. This invalidated the initial uniqueKey assertion (caught by
  the build) and was fixed + re-validated. *Why not block on AskUserQuestion:* probe 08 explicitly flagged
  this for the build to settle and the per-user grain is the unambiguous fix.

## Anomalies / to double-check

- **Spot Crypto holdout: control (146,840) > treatment (66,383).** Confirmed again here (probe 12 saw the
  same on the entry counts). Validated D0-D1 trade rate control **7.36%** vs treatment **6.97%** — i.e. the
  arms are wired correctly but the split is inverted vs a normal holdout. **Confirm the holdout design with
  whoever set it up before quoting lift.** `agent_canvas_incrementality` carries both arms; lift is the
  analyst's call.
- `agent_canvas_incrementality` is **empty in the May validation window** — correct: the only holdout
  (Spot Crypto) ran 2026-03-05, outside the 2-week validation window. Logic proven against March data.

## Open items (kickoff §6) — status at end of build

- ✅ **History depth / period grain** — resolved above (full history, monthly+weekly).
- ✅ **Deposit value currency** — resolved above (USD-only value + all-currency count).
- ◻︎ **Attribution mutability (`reporting_date`).** Defaulted to **latest-reporting_date snapshot per
  user** in `stg_user_attribution` (it is already one row/user; QUALIFY latest defensively). If
  re-attribution history matters, switch to SCD-2 later. *Non-blocking.*
- ◻︎ **Churn/deliverability signal (uninstall / subscription_*_state_change / bounce).** `bounced_cnt` +
  `unsubscribed_cnt` are exposed on `agent_message_performance` (bounce_rate/unsub_rate metrics). A
  dedicated uninstall/subscription churn-risk signal is **deferred** (candidate for the trait/backlog
  iteration). *Non-blocking.*
- ◻︎ **Small-cohort masking (<~20 users).** NOT applied in the marts (they also feed Power BI, which needs
  the detail); recommended to enforce at the agent/query layer (the guardrail) instead. *Non-blocking
  recommendation.*
- ✅ **Catalog ↔ mart CI drift** — implemented (Node gate + Dataform assertion), both green.

## Validation evidence (cost-bounded 2-week window, 2026-05-26→)

- **Compiles:** 59 actions (21 datasets — 9 `stg`, 7 `int`/`dim`, 5 `agent` marts — + 38 assertions).
- **Runs:** full graph materialised over the window; **all assertions pass** (the one initial failure —
  `int_canvas_journey` uniqueKey — surfaced the `canvas_entry_id` issue above and was fixed).
- **Sane output:** `agent_lifecycle_distribution` reproduces probe 03's recency ladder (Churned ≈45.9K,
  Active ≈21K, Dormant_30 ≈21.6K); email read-rates 15–30%, funnel monotonic (sent ≥ delivered ≥ read ≥
  traded). `agent_message_performance` 480K rows / 670 messages; `agent_lifecycle_movement` carries
  week+month; `agent_canvas_journey` 133 canvases labelled from the design dictionary.
- **Braze dictionary harvested:** 1,028 canvases / 10,965 steps ([[probes/14-braze-canvas-dictionary-harvest]]).
- **Full backfill not run this session** (cost discipline) — run `dataform run` with the default vars
  (source floors) to backfill all history.

## Session summary (2026-06-09, build)

Built and validated the Dataform model end-to-end: `stg → int → agent marts`, the checked-in metric
catalog + dictionary with both CI drift gates, BigQuery descriptions mirrored, and assertions passing.
Two data contradictions found and resolved (deposit currency; `canvas_entry_id` grain), one holdout-design
anomaly flagged. **Next:** full-history backfill, then the retention insight **agent** build (later
iteration) which reads only `retention_agent` + the catalog.
