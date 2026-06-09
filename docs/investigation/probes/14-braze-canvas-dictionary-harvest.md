# 14-braze-canvas-dictionary-harvest — design-time canvas step dictionary from /canvas/details

- **Date:** 2026-06-09
- **Target:** Braze REST API `https://rest.iad-06.braze.com` (`/canvas/list`, `/canvas/details`) →
  loaded to `owox-bi-439508.retention_model.braze_canvas_dictionary_raw`
- **Bytes / cost:** ~1,128 read-only API calls (1 list-pagination sweep + 1 details call per canvas);
  no BigQuery scan (the load is a write). Well under the 250k/hr canvas-details limit.
- **Secret handling:** key read from git-ignored `.env` (`BRAZE_API_KEY`), never printed or committed
  ([[probes/13-braze-api-access-check]]).

## Question / hypothesis
The runtime journey (`canvas_step_progression`, [[probes/08-canvas-journey]]) has step ids + names but
no design-time **type / routing**. Probe 13 confirmed `/canvas/details` returns `steps[]` + `next_paths`.
Harvest the full design-time **step dictionary** (step id → name / type / channels / next steps) to label
the journey mart, and record what it yields.

## Calls
```bash
# scripts/harvest_braze_canvas_dictionary.mjs (paginates /canvas/list 100/page, then /canvas/details each)
node scripts/harvest_braze_canvas_dictionary.mjs
bq load --location=EU --replace --source_format=NEWLINE_DELIMITED_JSON \
  owox-bi-439508:retention_model.braze_canvas_dictionary_raw scripts/out/canvas_dictionary.ndjson \
  canvas_id:STRING,canvas_name:STRING,canvas_step_id:STRING,canvas_step_name:STRING,step_type:STRING,channels:STRING,next_step_ids:STRING,next_paths_json:STRING
```

## Result summary
- **1,028 canvases** returned by `/canvas/list` (11 pages); **0 detail errors**.
- **10,965 step rows** (10,963 with a non-null `canvas_step_id`); one row per canvas × step.
- **`step_type` distribution:** `message` 6,741 · `audience_paths` 1,936 · `delay` 1,044 ·
  `decision_split` 759 · `action_paths` 375 · `full` 67 · `experiment_paths` 36 · `user_update` 4 ·
  `context` 1 · null 2. So most steps are message sends; the rest are routing/logic nodes.
- Each step carries `channels` (e.g. `ios_push,android_push`) and `next_step_ids` (routing graph),
  enabling design-time labelling + next-path validation of the runtime journey.

## Conclusion
The design-time dictionary is **harvestable and rich** — `step_type` + `channels` + routing for ~11K
steps across 1,028 canvases. It is loaded to `braze_canvas_dictionary_raw`, cleaned by
`stg_braze_canvas_dictionary`, and LEFT-joined in `int_canvas_journey` to label runtime steps with their
design name/type (the join is LEFT so journeys for un-harvested canvases still resolve, just without
design labels). Refresh by re-running the harvest script + `bq load`.

## Follow-ups
- The dictionary is a point-in-time snapshot of *current* canvas designs; steps deleted from a canvas
  after a user traversed it won't have a design label (runtime name still present). Acceptable.
- If analytics endpoints are later needed, verify `canvas.data_series` / `canvas.data_summary` the same
  way ([[probes/13-braze-api-access-check]] follow-up).
