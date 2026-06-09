# 08-canvas-journey — canvas_step_progression shape for journey & drop-off

- **Date:** 2026-06-08
- **Target:** `braze_currents_data.canvas_step_progression_*` (schema + 1-day sample)
- **Bytes / cost:** metadata + one shard (heaviest family — always pin `_TABLE_SUFFIX`)

## Question / hypothesis
Which columns describe the canvas journey (step id / name / order / transitions) so we can compute
steps-passed and where users drop off?

## SQL
```sql
SELECT column_name, data_type FROM `…INFORMATION_SCHEMA.COLUMNS`
WHERE table_name = "canvas_step_progression_20260607";

SELECT canvas_name, canvas_step_name, COUNT(*) n
FROM `…canvas_step_progression_*` WHERE _TABLE_SUFFIX = "20260607"
GROUP BY canvas_name, canvas_step_name ORDER BY n DESC LIMIT 15;
```

## Result summary
**Columns:** `id`, `user_id`, `external_user_id`, `device_id`, `app_group_id`, `time` (INT64 unix s),
`canvas_id`, `canvas_variation_id`, `canvas_step_id`, **`progression_type`**, **`is_canvas_entry`**
(BOOL), **`exit_reason`**, **`canvas_entry_id`**, **`next_step_id`**, `canvas_name`,
`canvas_variation_name`, `canvas_step_name`.

**No explicit numeric step order**, but the journey is a **graph**: `canvas_step_id → next_step_id`,
anchored by `is_canvas_entry` and an instance key `canvas_entry_id`; `progression_type` labels the
transition and `exit_reason` marks where/why a user leaves. Step labels come from `canvas_step_name`
(sample: `Language`, `Audience Split`, `Push Enabled EN`, `EN-Push-Opened?`, …).

## Conclusion
Journeys and drop-off **are reconstructable** without an order column: build per-user paths keyed by
`canvas_entry_id`, order events by `time`, walk `canvas_step_id → next_step_id`, and attribute drop-off
to the last step before an `exit_reason`. Step counts (steps-passed) = distinct `canvas_step_id` per
`canvas_entry_id`. This is the heaviest family (36.6M rows / 13.2 GB) → the build must materialise it
incrementally and always pin shards.

## Follow-ups
- Confirm `canvas_entry_id` uniquely keys a single user's traversal of a canvas (assumed; validate in build).
- `progression_type` / `exit_reason` value enumerations not yet listed — enumerate when building the
  journey mart.
</content>
