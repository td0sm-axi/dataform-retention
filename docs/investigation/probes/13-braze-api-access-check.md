# 13-braze-api-access-check — confirm Braze cluster host & key permissions (live read)

- **Date:** 2026-06-09
- **Target:** Braze REST API — `https://rest.iad-06.braze.com` (`/canvas/list`, `/canvas/details`)
- **Bytes / cost:** 2 read-only API calls (well under the 250k req/hr canvas-details limit). No BigQuery.
- **Secret handling:** the REST API key is held by the requester and used only in-session — **never written
  to this repo.** This note records *capability*, not the credential.

## Question / hypothesis
Before designing any live Braze tool for the agent, kickoff §3 requires confirming **(a) the cluster host**
and **(b) the permissions our key actually carries** — at minimum `canvas.list` and `canvas.details`
([[research/draft/04-braze-api-canvas-access]] open issues). Verify with one read against each, recorded here.

## Calls
```bash
# host provided by requester: https://rest.iad-06.braze.com
curl -s -H "Authorization: Bearer <KEY_HELD_OUTSIDE_REPO>" \
  "https://rest.iad-06.braze.com/canvas/list?page=0"

curl -s -H "Authorization: Bearer <KEY_HELD_OUTSIDE_REPO>" \
  "https://rest.iad-06.braze.com/canvas/details?canvas_id=<first_id_from_list>"
```

## Result summary
- **Cluster host `rest.iad-06.braze.com` — confirmed live.** Both calls returned **HTTP 200**,
  `"message":"success"`.
- **`/canvas/list` (perm `canvas.list`) — granted.** Page 0 returned **100 canvases** (the page max), each
  with `id`, `name`, `tags`, `last_edited`.
- **`/canvas/details` (perm `canvas.details`) — granted.** Returned the full config object: top-level
  `created_at`, `updated_at`, `name`, `description`, `archived`, `draft`, `enabled`,
  `has_post_launch_draft`, `schedule_type`, `first_entry`, `last_entry`, `channels`, and the nested
  **`variants[]`, `steps[]`, and `next_paths`** — i.e. the design-time **step dictionary** predicted in
  [[research/draft/04-braze-api-canvas-access]] §1.

## Conclusion
The Braze tool contract for the agent ([[blueprint/02-agent-and-marts]] §B2.2) can be **pinned to host
`https://rest.iad-06.braze.com`**, and our key carries the two permissions the agent's read surface needs
(`canvas.list`, `canvas.details`). The design-time step graph (`steps[].next_paths`) is available to label
the runtime Currents journey ([[probes/08-canvas-journey]]). No write capability was tested or needed
(write is out of scope — [[research/draft/04-braze-api-canvas-access]] §2).

## Follow-ups
- If the agent later needs analytics endpoints, verify `canvas.data_series` / `canvas.data_summary`
  permissions the same way (not tested here).
- Keep the key in a secret store / env var for the build; never commit it.
- `/canvas/list` paginates 100/page — the build's canvas-dictionary harvest must page through all.
