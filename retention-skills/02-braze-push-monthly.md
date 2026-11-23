# braze-push-monthly

Push Notifications section of the Retention Monthly Report: monthly sends, bounces, delivered, direct, influenced
and total opens, pulled from **Braze (workspace ATP Prod) through the Braze MCP**, with BigQuery (Braze Currents)
supplying the list of canvases/campaigns to pull and an independent per-id cross-check.

**Read-only. Never modify Braze ATP Prod** (owner instruction 2026-11-23): the only Braze tools this skill may call
are `get_workspaces`, `get_canvas_data_summary` and `get_campaign_dataseries`. Never call any `create_`, `edit_`,
`update_`, `delete_`, `archive_`, `unarchive_`, `stop_`, `duplicate_`, `trigger_`, `send_`, `replace_` or
`cancel_` tool, and say so in every agent prompt.

## How to use this skill
- Standalone: `Run braze-push-monthly for October 2026.`
- Normally called by `retention-monthly-report` (03), which reads `output/<YYYY-MM>/push.json`.
- Output folder: `retention-skills/output/<YYYY-MM>/` (local, untracked).

## 1. Why the Braze MCP (decision 2026-11-16)
Currents has no influenced opens and runs ~4–9% below Braze on push sends (probes 35, 36). Braze exposes push
statistics per canvas step and per campaign, not as a workspace total, so the pull iterates over every
canvas/campaign that sent push in the month (Oct 2026: 135 ids).

## 2. Prerequisites
1. `output/<YYYY-MM>/bq.json` exists (`node retention-skills/tools/collect-bq.mjs --month <YYYY-MM>`).
2. Braze MCP connected and authenticated (`claude mcp get braze` → Connected). If only `authenticate` tools are
   visible, stop and ask the user to authenticate via `/mcp`.
3. `config/report-settings.json` → `braze.app_group_id` = ATP Prod (`601131294b91ad4c8dec0d08`, from
   `get_workspaces` on 2026-11-23). If `get_workspaces` no longer lists that id as "ATP Prod", stop and ask.

## 3. Braze tools (verified 2026-11-23)
| Need | MCP tool | Notes |
|---|---|---|
| Workspace id | `mcp__braze__get_workspaces` | `id` is the `app_group_id` for every other call |
| Canvas push stats | `mcp__braze__get_canvas_data_summary` | **Range must be < 14 days** (HTTP 400 otherwise). **Day-granular, both ends inclusive**: windows that share a boundary date count it twice (first pull, 2026-11-23: one-day canvases came out at exactly 2.00× Currents). So windows are non-overlapping date ranges (1–11, 12–21, 22–end) bounded by **noon** timestamps. `include_step_breakdown=true`. Push is in `step_stats.<step>.messages.{ios_push,android_push,…}[]` as `sent`, `opens` (= direct), `influenced_opens`, `bounces`; `null` = 0; `data: null` = nothing in range. Canvas ids from Currents (UUID API ids) resolve. |
| Day boundaries | — | Braze days are the **workspace time zone, ≥ UTC+10 (≈ Australia/Sydney)** — a push sent in the London evening of the last day lands in Braze's next month (probe 37). Push months therefore follow Braze, not London; per-id WARNs at 0.00× for month-end sends are expected. |
| Campaign push stats | `mcp__braze__get_campaign_dataseries` | Daily buckets `data[].time` (YYYY-MM-DD), `length` up to 100; the last bucket is `ending_at`'s date, so request `days+1` ending at next month's 1st and keep the month's dates. Push: `messages.*_push[]` with `sent`, `direct_opens`, `total_opens`, `bounces`. |

## 4. Plan
```
node retention-skills/tools/push.mjs plan --month <YYYY-MM> [--with-previous] [--batch 10]
```
Writes `push-plan.json`: every call with its exact arguments (canvas: 3 date windows per month, noon Europe/London
with the right BST/GMT offset; campaign: 1 call per month), in batches of 30 calls. `--with-previous` adds the
previous month when `output/<prev>/push.json` from a Braze run doesn't exist (needed once, for MoM).
`--prior <dir>` (an earlier pull's `push-plan.json` + `extracted.jsonl`) skips calls whose dates lie inside an earlier
window that returned no push stats. Expect ~400 calls per month (≈ 3 × canvases); at most 20 agents run at once.

## 5. Pull (agents only make calls; nobody copies numbers)
One `general-purpose` agent per batch, several in parallel. Prompt (fill in N):
- READ-ONLY, ATP Prod, list the forbidden tool families (header above).
- Print batch N's calls: `node -e "const p=require('./retention-skills/output/<M>/push-plan.json');const b=p.batches.find(x=>x.batch===N);for(const c of b.calls)console.log(c.tool+' '+JSON.stringify(c.args))"`
- Load the two read tools with ToolSearch; call each line with the arguments copied exactly; retry an error once.
- Do not read, sum or copy numbers; write no files. Final reply: one line, calls made and ids with errors.

The responses stay verbatim in the Claude Code session transcripts (main + subagents; large ones in
`tool-results/*.json`). `push.mjs extract` reads them from there.

## 6. Extract, aggregate, cross-check
```
node retention-skills/tools/push.mjs extract   --month <YYYY-MM>
node retention-skills/tools/push.mjs aggregate --month <YYYY-MM>
```
`extract` scans `~/.claude/projects/<repo slug>/**/*.jsonl` written since the plan, matches each Braze response to
its planned call (workspace, id and exact window must match), and writes `push-mcp/extracted.jsonl` (one line per
id × window × step × platform, plus a status line per call, each with its transcript source). `aggregate` sums per
month — influenced = canvas `influenced_opens`, or campaign `total_opens − direct_opens`; delivered = sends −
bounces; total opens = direct + influenced — and writes `push.json`:

| Check | Status when |
|---|---|
| Coverage | any planned call has no successful response → **FAIL** (re-run those calls, extract again) |
| Per-id sends vs Currents | an id with ≥ 1,000 Currents sends outside 0.8–1.3 × → WARN (scope gap or attribution) |
| Total vs Currents | INFO (probe 35 expects Braze ≈ +9% on sends) |
| Previous month | WARN when no same-source previous month (push MoM deltas omitted) |

Never edit `extracted.jsonl` or `push.json` by hand.

## 7. Fallback: Currents
Only with the user's explicit OK: `node retention-skills/tools/push.mjs currents --month <YYYY-MM>` →
`source: "currents"`, influenced/total opens null ("—"), noted in the report's Sources.

## 8. Output (`push.json`)
```json
{"month":"2026-10","source":"braze_mcp","app_group_id":"601131294b91ad4c8dec0d08","workspace":"ATP Prod",
 "current":{"sends":0,"bounced":0,"delivered":0,"directOpens":0,"influencedOpens":0,"totalOpens":0,"by_platform":{}},
 "previous":{...}|null,"previous_from":"braze_mcp (this run) | output/2026-09/push.json","checks":[...]}
```

## 9. Errors
| Symptom | Action |
|---|---|
| Only `authenticate` tools visible | Ask the user to authenticate via `/mcp`; stop |
| HTTP 400 "series range must be … less than 14" | A window is too long; fix `canvasWindows` in push.mjs, don't widen |
| Coverage FAIL | Re-run only the missing calls (same args), then extract + aggregate |
| `extract` finds 0 transcripts / answers | Check the transcript folder (`--transcripts <dir>`) |
| Response shape changed | Stop; show one raw response; update §3 and push.mjs |

## 10. Example requests
- `Run braze-push-monthly for October 2026.`
- `Run braze-push-monthly for November 2026.` (uses October's push.json for MoM)
