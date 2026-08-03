# 15-canvas-journey-runtime-shape — what the built canvas journey mart actually contains

- **Date:** 2026-06-10
- **Target:** `owox-bi-439508.retention_agent.agent_canvas_journey`, `agent_canvas_incrementality`
  (the built marts), reviewed while producing [reports/04-canvas-results](../../reports/04-canvas-results.md)
- **Bytes / cost:** mart reads only (small materialised tables), a few MB per query

## Question / hypothesis

Probe 08 assumed the canvas runtime journey (`canvas_step_progression`) is a funnel with observable
exits (`exit_reason`) and message-send steps, keyed per user-traversal by `canvas_entry_id`. Before
reporting canvas drop-off, confirm what the **built** journey mart actually contains.

## SQL

```sql
-- 1) Are exits ever recorded, and which step types appear?
SELECT step_type, COUNT(*) AS step_rows, SUM(exited_here_cnt) AS total_exits
FROM `owox-bi-439508.retention_agent.agent_canvas_journey`
GROUP BY step_type ORDER BY total_exits DESC;

-- 2) A representative multi-step canvas's reach curve
SELECT runtime_step_name, step_type, avg_step_seq, users_reached_cnt,
       ROUND(100*users_reached_cnt/canvas_users_total,1) AS reach_pct
FROM `owox-bi-439508.retention_agent.agent_canvas_journey`
WHERE canvas_id = 'b4397456-8e71-4dab-aecd-c9fccdc3ea71'   -- Markets_Reopen_V2
ORDER BY avg_step_seq, users_reached_cnt DESC;

-- 3) Which canvases carry a holdout (incrementality rows exist)?
SELECT canvas_id, ANY_VALUE(canvas_name) AS canvas_name, arm,
       SUM(users_cnt) users, SUM(traded_d0d1_cnt) traded, SUM(deposited_d0d1_cnt) deposited
FROM `owox-bi-439508.retention_agent.agent_canvas_incrementality`
GROUP BY canvas_id, arm ORDER BY canvas_id, arm;
```

## Result summary

- **`exited_here_cnt` is 0 for every step in the whole mart.** `exit_reason` is never populated in this
  Currents export, so exit-based drop-off is **not observable**.
- **Only routing/logic step types appear:** `audience_paths` (1,094 rows), `decision_split` (253),
  `action_paths` (192), `experiment_paths` (9), `NULL` (34). **No `message`, `delay`, or `full`** steps —
  `canvas_step_progression` does **not** emit a progression row for message-send steps (those exist in the
  design dictionary, `step_type='message'` 6,741, but never in the runtime stream).
- Therefore **drop-off = decline in `reach_pct` (users_reached / canvas_users_total)** across a *branching
  audience tree*, not sequential funnel abandonment. Example `Markets_Reopen_V2` (176,411 entrants):
  Region 100% → language branches (Global 73.1% / ME 11.8% / SEA 11.2%) → fan-out on `Subscribed to Push?`.
- **Holdout/incrementality exists for exactly 3 canvases** — all the 2026-03-05 Spot Crypto Launch family
  (confirming probe 12). Headline `V2_Spot_Crypto_Launch`: treatment 8.64% vs control 8.76% D0–D1 trade =
  **−0.12 pp (no positive lift)**; the two `ATP_old` variants show small positive lift (+0.14 / +0.35 pp).

## Conclusion

The journey mart is **descriptive reach across a branching tree**, not an exit funnel. Reports must phrase
drop-off as "share of entrants reaching this branch", never "exited here" (always 0). Message-send reach
is **not** in the journey mart — it lives in `int_message_delivery` (join on `canvas_id`). Incrementality
is a one-launch artefact (3 canvases, March 2026); every other canvas → "no holdout configured".

## Follow-ups

- Fold message-send reach into canvas reporting by joining `canvas_id` → `int_message_delivery`
  (the send/open funnel `canvas_step_progression` omits).
- Consider dropping/hiding `exited_here_cnt` from the mart (always 0) or sourcing exits from
  `canvas_conversion` / `canvas_exit_*` families (unused today, probe 01) if exit analysis is needed.
- Standing holdout would make incrementality routine: [[recommendations/01-enable-braze-holdouts]].
</content>
