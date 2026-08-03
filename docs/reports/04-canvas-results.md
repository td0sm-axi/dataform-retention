# 04 — Canvas results: journey drop-off & holdout lift (with worked examples)

- **Date:** 2026-06-10
- **Source:** `owox-bi-439508.retention_agent.agent_canvas_journey` and `agent_canvas_incrementality`
  (the two canvas marts), stitched from `int_canvas_journey` ← `stg_canvas_entry` + `stg_canvas_steps`
  + `stg_braze_canvas_dictionary`, and `int_activation_action`. All EU, user-grain.
- **Cost:** mart reads only (the marts are small materialised tables) — each query a few MB.
- **Backed by:** [[probes/08-canvas-journey]], [[probes/12-holdout-control-existence]],
  [[probes/13-braze-api-access-check]], [[probes/14-braze-canvas-dictionary-harvest]],
  reference explainer [[research/final/06-braze-events-explained]].

## Question

A **Canvas** is a multi-step automated Braze journey (entry → audience/decision splits → message sends →
delays → exits). "What is the result for a canvas?" has **two distinct answers**, and they come from two
different marts:

1. **Journey drop-off** — of everyone who entered, what share *reached* each step, and where does the
   population thin out? → `agent_canvas_journey`.
2. **Holdout lift (incrementality)** — for canvases that ran a control group, did the messaged
   (treatment) users trade/deposit *more* than the held-out (control) users in the D0–D1 window? →
   `agent_canvas_incrementality` (conditional — most canvases have no holdout).

This report explains how each is stitched together and shows real numbers for both.

## How a canvas result is stitched

Two runtime event families (what actually happened to users) are joined to one design-time blueprint
(what each step *is*), then to trade/deposit action:

```mermaid
flowchart TB
  subgraph RUNTIME["Braze Currents — runtime (what happened)"]
    CE["canvas_entry: one row per user entering a canvas (+ in_control_group)"]
    CSP["canvas_step_progression: one row per routing/decision step a user passed"]
  end
  subgraph DESIGN["Braze REST API — design (what a step is)"]
    DICT["canvas step dictionary: step id to name / type / channels / routing"]
  end
  CE --> SE["stg_canvas_entry"]
  CSP --> SS["stg_canvas_steps"]
  DICT --> SD["stg_braze_canvas_dictionary"]
  SS --> IJ["int_canvas_journey: one row per user x canvas x step reached"]
  SE -->|"holdout flag per user x canvas"| IJ
  SD -->|"LEFT join: label step name / type"| IJ
  IJ --> MJ["agent_canvas_journey: users_reached / exited per step"]
  SE -->|"control vs treatment arm"| MI["agent_canvas_incrementality"]
  ACT["int_activation_action: D0-D1 trade / deposit per user x day"] --> MI
```

**Stitching, step by step:**

1. **`canvas_entry`** gives the entry population per canvas and carries `in_control_group` — the only
   holdout signal Braze exports (probe 12). Validated in build: `canvas_entry_id` is **not** a per-user
   key (one id is shared by up to ~93K users), so the journey is keyed **per user**, not per entry-instance.
2. **`canvas_step_progression`** records the steps a user advanced through. **It only logs
   routing/decision nodes** (`audience_paths`, `decision_split`, `action_paths`, `experiment_paths`) —
   *not* the message-send steps themselves — and in this export **`exit_reason` is never populated**
   (see Finding below).
3. **`int_canvas_journey`** collapses progressions to **one row per `canvas_id × user × step`**, computes
   `step_seq` and `steps_passed`, attaches the design label (LEFT join to the dictionary, so un-harvested
   steps still resolve), and carries the per-user holdout flag.
4. **`agent_canvas_journey`** aggregates to **one row per `canvas_id × step`** with `users_reached_cnt`,
   `exited_here_cnt`, and `canvas_users_total`. **Reach % = users_reached_cnt / canvas_users_total** is
   the drop-off curve.
5. **`agent_canvas_incrementality`** takes the holdout canvases only, splits entrants into
   `control` (held out) vs `treatment` (messaged), LEFT-joins each user's D0–D1 trade/deposit from
   `int_activation_action`, and emits additive counts per `canvas × cohort × arm`. **Lift is computed by
   the catalog, never stored:** `trade_lift = trade_rate[treatment] − trade_rate[control]`.

> **Finding (new, 2026-06-10) — drop-off is read from *reach decline*, not exit events.** Across the
> entire `agent_canvas_journey` mart, **every `exited_here_cnt` is 0** and **no `message`/`delay` step
> types appear** — `canvas_step_progression` emits progression rows only for routing/logic nodes, and
> `exit_reason` is empty throughout this Currents export. So a canvas is **not** a linear funnel with
> observable exits; it is a **branching audience tree**, and "drop-off" means *the share of the entry
> population that never reaches a given branch* (because they were routed elsewhere or the journey ended),
> measured by falling reach %. This is recorded as [[probes/15-canvas-journey-runtime-shape]].

## Result A — journey drop-off (example: `Markets_Reopen_V2`)

Canvas `b4397456-8e71-4dab-aecd-c9fccdc3ea71`, **176,411 users entered**. Reach % is of the entry
population. The journey is a branching tree — read it as "of all entrants, X% were routed down this branch":

| seq | step (runtime name) | step_type | users reached | reach % |
|---:|---|---|---:|---:|
| 1.0 | **Region** (entry split) | audience_paths | 176,411 | **100.0%** |
| 2.0 | Language Split Global | audience_paths | 129,044 | 73.1% |
| 2.0 | Language Split ME | audience_paths | 20,795 | 11.8% |
| 2.0 | Language Split SEA | audience_paths | 19,728 | 11.2% |
| 3.0 | Subscribed to Push? (top branch) | audience_paths | 35,392 | 20.1% |
| 3.0 | Subscribed to Push? (next branches) | audience_paths | 29,653 / 16,370 / 15,297 … | 16.8% / 9.3% / 8.7% … |

**Read:** all 176K entrants hit the `Region` split; ~96% are then sorted into a language branch (Global
73%, Middle-East 12%, SEA 11%); each language branch fans out again on `Subscribed to Push?`. The
population thins by *fan-out across many parallel branches*, not by sequential abandonment.

### A second shape — decision gates (`NonDepositors_Journey_Event_CPv2`)

Canvas `71f9b2bd-6ce9-4a87-b2ab-4c94eb68a138`, 93,236 users. Same mart, but the step names are
behavioural decision gates — a nurture journey that branches on whether the user **opened an email** or
**created an account**:

| step (runtime name) | step_type | reach % |
|---|---|---:|
| Language Split 1 | audience_paths | 76.1% |
| Opened 1st Email? 1 | audience_paths | 76.0% |
| 2 Days Delay | action_paths | 76.3% |
| AS Account Created? | audience_paths | 69.0% |
| Opened AS Email? | audience_paths | 32.2% |
| 2 Days Delay 1 | action_paths | 32.2% |

**Read:** ~76% flow through the first email-open gate and delay; reach falls to 69% at the
account-created check, then **halves to ~32%** once the journey gates on opening the *second* (account-setup)
email — the clearest "drop-off" point in this canvas is the **`Opened AS Email?`** gate.

## Result B — holdout lift (example: March-2026 Spot Crypto Launch)

This is the **only** time holdouts were configured (probe 12): the March-2026 Spot Crypto Launch, run as
three canvas variants. `control` = held out (not messaged), `treatment` = received the canvas messages.
Rates are D0–D1 (trade/deposit on entry day or the next). **Lift = treatment − control (pp).**

| Canvas | arm | users | trade rate | deposit rate | **trade lift** | **deposit lift** |
|---|---|---:|---:|---:|---:|---:|
| **V2_Spot_Crypto_Launch** | control | 120,354 | 8.76% | 2.82% | — | — |
| | treatment | 51,568 | 8.64% | 2.65% | **−0.12 pp** | **−0.17 pp** |
| **ATP_old_Spot_Crypto_Launch_v2** | control | 20,379 | 0.95% | 0.18% | — | — |
| | treatment | 8,724 | 1.09% | 0.23% | **+0.14 pp** | **+0.05 pp** |
| **Copy of …ATP_old…_v2** | control | 20,394 | 0.89% | 0.18% | — | — |
| | treatment | 8,708 | 1.24% | 0.22% | **+0.35 pp** | **+0.04 pp** |

**Read:**
- The headline **`V2_Spot_Crypto_Launch` shows essentially no positive lift** — the messaged group traded
  and deposited *marginally less* than the held-out control (−0.12 pp / −0.17 pp). On a base of ~8.7%,
  that delta is noise: **no measurable incremental effect** on D0–D1 action for this canvas.
- The two `ATP_old` variants (a different, much lower-baseline audience at ~0.9% trade) show **small
  positive lift** (+0.14 to +0.35 pp trade). Real but tiny, and on small treatment arms (~8.7K).
- Note the holdout was configured **control-majority** (e.g. 120K held out vs 52K messaged) — unusual,
  but it is what was set; the rates are share-based so the comparison still holds.

> **For every other canvas the correct answer is "no holdout was configured — lift is not measurable."**
> The marts enforce this: `agent_canvas_incrementality` contains rows **only** for these three canvases.
> Never infer lift from the journey mart or from raw send/open counts.

## Caveats

- **No exits / no message steps in the runtime journey** (Finding above) — drop-off = reach decline
  across a branching tree, not sequential funnel exits. `step_channels` is largely NULL for these
  canvases, so per-step channel attribution isn't available from the journey mart.
- **Incrementality is conditional and historical** — three canvases, all dated 2026-03-05; zero holdouts
  in the recent week. Making lift routinely measurable is a *process* change:
  [[recommendations/01-enable-braze-holdouts]].
- **Association vs causation** — only the holdout canvases support a causal lift claim; the journey mart
  is descriptive (who reached what), not causal.
- **Cohort coverage ~50%** (probe 11) — incrementality cohort splits carry large `Unknown` region/client
  buckets; the canvas-level totals above sum across cohorts and are unaffected.
- **Design dictionary is a current-design snapshot** (probe 14) — steps deleted after a user traversed
  them keep the runtime name but get no design `step_type`/`channels` label.

## SQL (reproducible)

```sql
-- A1) Journey drop-off for one canvas (reach % = users_reached / canvas_users_total)
SELECT runtime_step_name, design_step_name, step_type, avg_step_seq,
       users_reached_cnt, exited_here_cnt, canvas_users_total,
       ROUND(100*users_reached_cnt/canvas_users_total, 1) AS reach_pct
FROM `owox-bi-439508.retention_agent.agent_canvas_journey`
WHERE canvas_id = 'b4397456-8e71-4dab-aecd-c9fccdc3ea71'   -- Markets_Reopen_V2
ORDER BY avg_step_seq, users_reached_cnt DESC;

-- A2) Confirm exits are never recorded and only routing step-types exist (the Finding)
SELECT step_type, COUNT(*) AS step_rows, SUM(exited_here_cnt) AS total_exits
FROM `owox-bi-439508.retention_agent.agent_canvas_journey`
GROUP BY step_type ORDER BY total_exits DESC;

-- B) Holdout lift: control vs treatment, canvas level, with rates (lift computed in the SELECT)
SELECT canvas_id, ANY_VALUE(canvas_name) AS canvas_name, arm,
       SUM(users_cnt)        AS users,
       SUM(traded_d0d1_cnt)  AS traded,
       SUM(deposited_d0d1_cnt) AS deposited,
       ROUND(100*SUM(traded_d0d1_cnt)   /SUM(users_cnt), 2) AS trade_rate_pct,
       ROUND(100*SUM(deposited_d0d1_cnt)/SUM(users_cnt), 2) AS deposit_rate_pct
FROM `owox-bi-439508.retention_agent.agent_canvas_incrementality`
GROUP BY canvas_id, arm
ORDER BY canvas_id, arm;
-- trade_lift_pp = trade_rate_pct[treatment] - trade_rate_pct[control] (per canvas)
```

## Follow-ups — folding into the model

- **Surface `steps_passed` as a per-user metric** (already computed in `int_canvas_journey`) into a
  lightweight `agent_canvas_depth` mart so Power BI can show a journey-depth distribution without the
  per-step branching detail.
- **Reconstruct message-send reach by joining the canvas to `int_message_delivery`** on `canvas_id` — the
  send/open funnel that `canvas_step_progression` omits lives there (channel-level), complementing the
  routing-only journey mart.
- **Enable a standing Canvas holdout** so `agent_canvas_incrementality` stops being a one-launch artefact
  ([[recommendations/01-enable-braze-holdouts]]).
</content>
