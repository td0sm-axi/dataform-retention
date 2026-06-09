# 04-braze-api-canvas-access — reading & editing Canvas config via Braze REST API / MCP

- **Status:** draft
- **Date:** 2026-06-08
- **Backed by:** Braze official docs (links in [Sources](#sources)) — API-capability research, not a BigQuery probe.
- **Related:** [[probes/07-campaign-canvas-split]], [[probes/08-canvas-journey]], [[research/draft/03-engagement-and-activation]]

## Purpose
Until now the model has only consumed **Braze Currents export** (event streams already landed in BigQuery).
This note answers a different question: can we pull a Canvas's **configuration** (how it's wired — steps,
channels, message content, schedule) and can we **edit** Canvases — via the **Braze REST API** or the
**Braze MCP server**? This matters because Currents tells us what *happened*; the Canvas config tells us
what was *intended* (the journey design), which we need to label steps, explain drop-off, and document the
program. Scope confirmed with the team: **both read and write**, and we **have a REST API key**.

## Questions
- Can we read full Canvas configuration (steps, ordering, channels, message content, schedule)?
- Can we create or structurally edit a Canvas programmatically (API or MCP)?
- What permissions / endpoints / MCP tools are involved, and where are the hard limits?

## Findings

### 1. Reading Canvas config — YES, fully supported
- **`GET /canvas/details?canvas_id={id}`** returns the whole configuration. Permission: **`canvas.details`**.
  Optional `post_launch_draft_version=true` surfaces unpublished draft edits;
  `include_has_translatable_content=true` flags localised content.
- Response covers, top-level: `name`, `description`, `created_at`/`updated_at`, `enabled`, `draft`,
  `archived`, `has_post_launch_draft`, `schedule_type`, `first_entry`/`last_entry`, `channels[]`, `tags[]`,
  `teams[]`.
- **`variants[]`**: `name`, `id`, `first_step_ids[]` (entry steps of each variant).
- **`steps[]`**: `name`, `type` (component type), `id`, `channels[]`, **`next_paths[]`** = `{name, next_step_id}`
  (the routing graph), and `next_step_ids[]` (Message steps only).
- **`messages{}`** nested in steps: keyed by `message_variation_id`, each with `channel` plus
  channel-specific content (subject/body/title/headers …).
- Companion read endpoints: **`/canvas/list`** (inventory: id, name, tags), **`/canvas/data_series`**
  (time-series analytics), **`/canvas/data_summary`** (rollup analytics).
- **Crucial cross-link:** the `next_paths` step-graph from `/canvas/details` is the *design-time* twin of
  the *runtime* `canvas_step_id → next_step_id` graph we reconstructed from Currents in
  [[probes/08-canvas-journey]]. Joining the two gives step **names + intended routing** to label the
  observed journeys and explain drop-off — `/canvas/details` is the missing "step dictionary."

### 2. Editing a Canvas — NO structural create/edit via API *or* MCP
- There is **no REST endpoint to create or restructure a Canvas** (no steps/journey/content authoring API).
  Canvases must be **built in the dashboard**; the API only references an existing `canvas_id`.
- The only "canvas + write" REST endpoints are **send/schedule of API-triggered delivery**, which do **not**
  touch configuration:
  - `POST /canvas/trigger/send` (`canvas.trigger.send`) — fire an existing Canvas to users.
  - `POST /canvas/trigger/schedule/create` (`canvas.trigger.schedule.create`) — schedule a send.
  - `POST /canvas/trigger/schedule/update` (`canvas.trigger.schedule.update`) — **scheduling only**
    (send time/timezone/audience); explicitly *not* structure or content.
  - Per-user `canvas_entry_properties` can be passed at trigger time to personalise an existing send.
- **Braze MCP server** (beta; Claude & Cursor only; non-PII, read-focused): Canvas tools are **read-only** —
  `get_canvas_list`, `get_canvas_details`, `get_canvas_data_summary`, `get_canvas_data_series`. There is
  **no canvas write tool.**
- MCP **write** is limited to: `create_content_block` / `update_content_block`,
  `create_email_template` / `update_email_template`, `create_media_library_asset` (gated by
  `call_write_function` + the matching API-key permission).

### 3. The only programmatic "edit surface" is indirect — content the Canvas *references*
A Canvas's **steps and routing are dashboard-only**, but the **content** a step renders can be edited
programmatically if the step references a reusable asset:
- **Content Blocks** — `POST /content_blocks/create`, `/content_blocks/update` (REST) or
  `create_content_block`/`update_content_block` (MCP). Any Canvas message referencing the block updates.
- **Email Templates** — `create_email_template`/`update_email_template`.
- **Media library assets** — `create_media_library_asset`.
So "editing a Canvas via API" is realistically *editing the Content Blocks / templates it pulls in*, not the
journey graph itself.

### Bottom line for this project
- **Read = solid.** Use `/canvas/details` to harvest a design-time step dictionary (step id → name, type,
  channels, routing, message content) and join it to the Currents journey in [[probes/08-canvas-journey]].
- **Write = effectively no.** No journey/step authoring via API or MCP. Programmatic change is limited to
  Content Blocks / templates / media (the content layer) and to send scheduling — never the Canvas structure.

## Diagram — read vs write surface (REST + MCP)
```mermaid
flowchart LR
  subgraph READ["READ — fully supported"]
    CD["/canvas/details (canvas.details)<br/>steps, next_paths, messages, schedule"]
    CL["/canvas/list"]
    CDS["/canvas/data_series + data_summary"]
    MCPr["MCP: get_canvas_details / _list / _data_*"]
  end
  subgraph SEND["SEND/SCHEDULE — existing canvas only"]
    TS["/canvas/trigger/send"]
    SC["/canvas/trigger/schedule/create|update<br/>(timing & audience, NOT structure)"]
  end
  subgraph EDIT["STRUCTURAL EDIT — none"]
    X["❌ no create/edit-canvas endpoint<br/>❌ no MCP canvas write"]
  end
  subgraph CONTENT["CONTENT layer — editable (indirect)"]
    CB["content_blocks/create|update"]
    ET["email_template create|update"]
    ML["media_library asset create"]
  end
  DASH[(Dashboard:<br/>build/edit canvas)] --> CD
  CD -.join step names.-> JN[[Currents journey graph<br/>probe 08]]
  CONTENT -. referenced by .-> DASH
  classDef no fill:#ffebee,stroke:#c62828;
  classDef yes fill:#e8f5e9,stroke:#2e7d32;
  class X no;
  class CD,CL,CDS,MCPr,CB,ET,ML yes;
```

## Open issues
- **API cluster/endpoint host** not yet recorded for our key (e.g. `rest.iad-01` / `rest.fra-01` …). Confirm
  the instance before any live call. Default Canvas-details rate limit is 250k req/hr.
- **Which permissions our existing key actually carries** (need at least `canvas.details`; `canvas.list` for
  inventory). To verify, run one read against `/canvas/list` once the host is known — record it as a probe.
- Whether the `post_launch_draft_version` flag matters for our active Canvases (do any have post-launch
  drafts?). Enumerate when we harvest the step dictionary.
- `progression_type` / `exit_reason` enumerations from Currents ([[probes/08-canvas-journey]]) can now be
  cross-checked against `step.type` + `next_paths` names from `/canvas/details`.

## Sources
- [GET: Export Canvas Details](https://www.braze.com/docs/api/endpoints/export/canvas/get_canvas_details)
- [GET: Export Canvas List](https://www.braze.com/docs/api/endpoints/export/canvas/get_canvases)
- [GET: Export Canvas Data Series](https://www.braze.com/docs/api/endpoints/export/canvas/get_canvas_analytics)
- [POST: Update Scheduled API-Triggered Canvases](https://www.braze.com/docs/api/endpoints/messaging/schedule_messages/post_update_scheduled_triggered_canvases)
- [POST: Send Canvas Messages (API-Triggered Delivery)](https://www.braze.com/docs/api/endpoints/messaging/send_messages/post_send_triggered_canvases)
- [Template Endpoints (Content Blocks & email templates)](https://www.braze.com/docs/api/endpoints/templates)
- [About the Braze MCP server](https://www.braze.com/docs/user_guide/brazeai/mcp_server)
- [Braze MCP server — available API functions](https://www.braze.com/docs/user_guide/brazeai/mcp_server/available_api_functions/)
- [Braze MCP server — usage](https://www.braze.com/docs/user_guide/brazeai/mcp_server/usage)
- [Create a Canvas (dashboard-only authoring)](https://www.braze.com/docs/user_guide/messaging/canvas/create_a_canvas)
