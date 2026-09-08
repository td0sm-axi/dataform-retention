# 04 — Canvas results: journey drop-off & holdout lift (refresh)

- **Date:** 2026-09-08
- **Updates:** [`../2026-07-14/04-canvas-results.md`](../2026-07-14/04-canvas-results.md) (2026-07-14). Same two marts, same method; re-run to catch new canvases/holdouts.
- **Source:** `owox-bi-439508.retention_agent.agent_canvas_journey` and `agent_canvas_incrementality`. All EU, user-grain, mart reads only (sub-MB each).
- **Backed by:** [[probes/26-canvas-results-rerun-2026-09]], plus [[probes/08-canvas-journey]], [[probes/12-holdout-control-existence]], [[probes/15-canvas-journey-runtime-shape]], [[research/final/06-braze-events-explained]].

## Question
A **Canvas** is a multi-step automated Braze journey. "What is the result for a canvas?" has two answers
from two marts: **(1) journey drop-off** — of everyone who entered, what share *reached* each step
(`agent_canvas_journey`); and **(2) holdout lift** — for canvases that ran a control group, did messaged
users trade/deposit *more* than held-out users in D0–D1 (`agent_canvas_incrementality`, conditional).

## What changed vs the 2026-07-14 report
- **The journey mart grew again:** now **722 distinct canvases / 2,472 step rows** (was 538 canvases /
  1,911 rows) — new canvases keep flowing in, with growth concentrated in the NULL step-type bucket
  (350 → 907 rows, nearly tripled) — the design dictionary is falling further behind the live population.
- **No new holdout appeared.** `agent_canvas_incrementality` **still contains exactly the 3 March-2026
  Spot Crypto Launch canvases**, byte-for-byte identical to every prior run — the treatment/control
  comparison has not refreshed in 6 months. Making lift routinely measurable remains a *process* change,
  not a data one ([[recommendations/01-enable-braze-holdouts]]).
- **The Finding still holds:** across every step type, **`exited_here_cnt` is 0** — the journey is a
  branching audience tree read by *reach decline*, never an exit funnel.
- **`NonDepositors_Journey_Event_CPv2` grew again** from 102,520 to **119,524 entrants**; two new
  high-reach steps ("4 Hours Delay", "30 Mins. Delay") now appear at the top of its funnel, but the core
  email-gate drop-off shape is unchanged.
- The **top 10 canvases by entrants are still all `Weekly_Market_Movers` variants** (~255–258K each,
  essentially the same range as July) — the blast program still dwarfs the journey canvases in raw reach.

## Result A — journey drop-off (example: `Markets_Reopen_V2`)
Canvas `b4397456-8e71-4dab-aecd-c9fccdc3ea71`, **176,411 users entered** (unchanged since June — a
completed launch). Reach % is of the entry population; read it as "of all entrants, X% were routed down
this branch":

| seq | step (runtime name) | step_type | users reached | reach % |
|---:|---|---|---:|---:|
| 1.0 | **Region** (entry split) | audience_paths | 176,411 | **100.0%** |
| 2.0 | Language Split Global | audience_paths | 129,044 | 73.1% |
| 2.0 | Language Split ME | audience_paths | 20,795 | 11.8% |
| 2.0 | Language Split SEA | audience_paths | 19,728 | 11.2% |
| 3.0 | Subscribed to Push? (top branch) | audience_paths | 35,392 | 20.1% |
| 3.0 | Subscribed to Push? (next branches) | audience_paths | 29,653 / 16,370 / 15,297 … | 16.8% / 9.3% / 8.7% … |

**Read:** unchanged from every prior run — all 176K entrants hit the `Region` split; ~96% are then sorted
into a language branch (Global 73%, Middle-East 12%, SEA 11%); each language branch fans out again on
`Subscribed to Push?`. The population thins by *fan-out across many parallel branches*, not by sequential
abandonment.

### A second shape — decision gates (`NonDepositors_Journey_Event_CPv2`)
Canvas `71f9b2bd-6ce9-4a87-b2ab-4c94eb68a138`, now **119,524 users** (was 102,520). Behavioural decision
gates — a nurture journey branching on whether the user **opened an email** or **created an account**:

| step (runtime name) | step_type | reach % |
|---|---|---:|
| 4 Hours Delay | (null) | 51.6% |
| 30 Mins. Delay | action_paths | 42.8% |
| Language Split 1 | audience_paths | 78.1% |
| Opened 1st Email? 1 | audience_paths | 77.9% |
| 2 Days Delay | action_paths | 78.1% |
| AS Account Created? | audience_paths | 70.4% |
| Language Split 3 | audience_paths | 69.2% |
| Opened AS Email? | audience_paths | 32.2% |
| Opened Copytrading Email? 1 | audience_paths | 69.2% |
| 2 Days Delay 1 | action_paths | 32.3% |
| Language Split 5 | audience_paths | 94.9% |

**Read:** the core drop-off shape holds — ~78% flow through the first email-open gate and delay; reach
falls to ~70% at the account-created check, then **halves to ~32%** once the journey gates on opening the
*second* (account-setup) email — the clearest "drop-off" point is still the **`Opened AS Email?`** gate,
same as June and July. **New this run:** a "4 Hours Delay" (NULL step-type) and "30 Mins. Delay"
(action_paths) step now surface near the top (51.6% / 42.8% reach) — not present in the prior top-12,
consistent with the growing NULL-bucket in the finding above (design changes not yet reflected in the
dictionary, or newly-traversed branches).

## Result B — holdout lift (only the March-2026 Spot Crypto Launch)
Still the **only** time holdouts were configured. `control` = held out, `treatment` = received the canvas.
Rates are D0–D1. **Lift = treatment − control (pp).** Numbers are identical to every prior run since June.

| Canvas | arm | users | trade rate | deposit rate | **trade lift** | **deposit lift** |
|---|---|---:|---:|---:|---:|---:|
| **V2_Spot_Crypto_Launch** | control | 120,354 | 8.76% | 2.82% | — | — |
| | treatment | 51,568 | 8.64% | 2.65% | **−0.12 pp** | **−0.17 pp** |
| **ATP_old_Spot_Crypto_Launch_v2** | control | 20,379 | 0.95% | 0.18% | — | — |
| | treatment | 8,724 | 1.09% | 0.23% | **+0.14 pp** | **+0.05 pp** |
| **Copy of …ATP_old…_v2** | control | 20,394 | 0.89% | 0.18% | — | — |
| | treatment | 8,708 | 1.24% | 0.22% | **+0.35 pp** | **+0.04 pp** |

**Read:**
- The headline **`V2_Spot_Crypto_Launch` still shows no positive lift** — messaged users traded and
  deposited *marginally less* than the held-out control (−0.12 pp / −0.17 pp). On a ~8.7% base that is
  noise: **no measurable incremental effect** on D0–D1 action.
- The two low-baseline `ATP_old` variants (~0.9% trade) still show **small positive lift** (+0.14 to
  +0.35 pp), real but tiny and on small treatment arms (~8.7K).

> **For every other canvas the correct answer is "no holdout was configured — lift is not measurable."**
> The marts enforce this: `agent_canvas_incrementality` contains rows **only** for these three canvases.
> Never infer lift from the journey mart or from raw send/open counts.

## Caveats
- **No exits / no message steps in the runtime journey** — drop-off = reach decline across a branching
  tree, not sequential funnel exits. `step_channels` largely NULL, so per-step channel attribution isn't
  available from the journey mart.
- **Incrementality is conditional and historical** — three canvases, all dated 2026-03-05; **zero holdouts
  in the ~6 months since.** Enabling standing Canvas holdouts is the only fix
  ([[recommendations/01-enable-braze-holdouts]]).
- **Association vs causation** — only the holdout canvases support a causal lift claim.
- **Design dictionary is a current-design snapshot** (probe 14) — steps deleted after traversal keep the
  runtime name but get no design `step_type`/`channels` label (the growing NULL step-type bucket, now
  907 rows / ~37% of all step rows).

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

-- B) Holdout lift: control vs treatment, canvas level (lift computed in the SELECT)
SELECT canvas_id, ANY_VALUE(canvas_name) AS canvas_name, arm,
       SUM(users_cnt) AS users, SUM(traded_d0d1_cnt) AS traded, SUM(deposited_d0d1_cnt) AS deposited,
       ROUND(100*SUM(traded_d0d1_cnt)   /SUM(users_cnt), 2) AS trade_rate_pct,
       ROUND(100*SUM(deposited_d0d1_cnt)/SUM(users_cnt), 2) AS deposit_rate_pct
FROM `owox-bi-439508.retention_agent.agent_canvas_incrementality`
GROUP BY canvas_id, arm ORDER BY canvas_id, arm;
```

## Follow-ups — folding into the model
- **Surface `steps_passed` as a per-user metric** into a lightweight `agent_canvas_depth` mart so Power BI
  can show a journey-depth distribution without the per-step branching detail.
- **Reconstruct message-send reach** by joining the canvas to `int_message_delivery` on `canvas_id` — the
  send/open funnel that `canvas_step_progression` omits lives there (channel-level).
- **Enable a standing Canvas holdout** so `agent_canvas_incrementality` stops being a one-launch artefact
  ([[recommendations/01-enable-braze-holdouts]]).
- **Chase the growing NULL step-type bucket** (907 rows, ~37% of all steps) — refresh the design dictionary
  harvest (probe 14) so newly-traversed steps get a `step_type`/`channels` label.
