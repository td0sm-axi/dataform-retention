# 04 — Operations runbook (how to run and operate the model)

This is the practical "how do I actually run this thing" guide for the engineer taking over the
retention data model. It assumes you know SQL and BigQuery in general but nothing about *this*
project. Read it top to bottom once, then keep the run-sequence and troubleshooting sections nearby.

Authoritative sources this runbook is derived from (link, don't re-copy):

- [`../../README.md`](../../README.md) — the canonical run instructions. If a command here ever drifts
  from the README, the README wins.
- [`../../workflow_settings.yaml`](../../workflow_settings.yaml) — the Dataform project config and the
  tunable `vars` you override at run time.
- [`../../CLAUDE.md`](../../CLAUDE.md) — repo conventions and the BigQuery cost-safety rules.
- [`../04-production-readiness-plan.md`](../04-production-readiness-plan.md) — the roadmap for making
  this a scheduled, monitored production pipeline (Phase 3 = scheduling/ops). Read this alongside the
  "Known gap: there is no scheduler" section at the end.
- Sibling handover docs live in this same `docs/handover/` folder (start at the `00-*` index). The
  consumer/query guide is [`../03-reading-the-agent-marts.md`](../03-reading-the-agent-marts.md).

> **A shell note.** The commands below are written in the POSIX form the README uses (`export`,
> `$VAR`, `../dftools/...`). They run as-is in Git Bash / WSL / macOS / Linux. On Windows PowerShell
> the *arguments* to the Dataform and Node CLIs are identical — only the variable syntax differs
> (`$env:GOOGLE_APPLICATION_CREDENTIALS = "..."` instead of `export ...`, and `$DF` becomes
> `$DF = "..\dftools\node_modules\.bin\dataform.cmd"`). The `bq` and `node` invocations are the same
> on both.

---

## 1. Prerequisites (one-time setup)

You need four things in place before the first `compile`: gcloud auth, the Dataform CLI installed in a
sibling directory, the `.df-credentials.json` pointer file, and (only for the Braze dictionary refresh)
a `.env` with a Braze API key.

### 1.1 Google Application Default Credentials (ADC)

Authentication is **not** a service-account key file checked into the repo — it is gcloud Application
Default Credentials. Log in once:

```bash
gcloud auth application-default login
```

That writes a credentials file to the standard ADC location. Point Dataform (and `bq`) at it:

```bash
# on Windows the ADC file lands under %APPDATA%\gcloud
export GOOGLE_APPLICATION_CREDENTIALS="$APPDATA/gcloud/application_default_credentials.json"
```

The identity you log in as must be able to read the source datasets (`CRM_Data`, `payv2`,
`braze_currents_data`, `user_attribution_model`) and write the three output datasets
(`retention_model`, `retention_agent`, `retention_model_assertions`) — all in project
`owox-bi-439508`, location **EU**.

### 1.2 The Dataform CLI — installed in a SIBLING directory

This is the single most surprising piece of setup, so understand *why*: Dataform Core 3.x refuses to
compile a project that contains its own `node_modules` / `package.json` (it treats the presence of a
project-local package manifest as a conflicting/legacy layout and errors out). This repo therefore has
**no** `package.json`, `dataform.json`, or `node_modules` of its own — that is deliberate, don't add
them. Instead you install the CLI *next to* the project and point it back in:

```bash
# one-time: install the pinned CLI in a sibling dir (../dftools, alongside dataform-retention)
mkdir -p ../dftools && (cd ../dftools && npm init -y && npm install @dataform/cli@3.0.59)

# a short handle you'll reuse for every command below
DF=../dftools/node_modules/.bin/dataform
```

Pin the version to **3.0.59** — the same `dataformCoreVersion` declared in
[`workflow_settings.yaml`](../../workflow_settings.yaml). A CLI whose major/minor differs from the
declared core version can compile the graph differently; keep them in lockstep.

### 1.3 `.df-credentials.json`

Dataform reads a small `.df-credentials.json` at the project root. In this project it holds **only** the
BigQuery `projectId` and `location` — it does *not* embed a key, because auth comes from ADC (§1.1). It
looks like:

```json
{ "projectId": "owox-bi-439508", "location": "EU" }
```

If this file is missing, `compile` will still work but `run` / `run --dry-run` (which talk to BigQuery)
will fail to resolve a project. Note the default project/location are also set in
`workflow_settings.yaml` (`defaultProject: owox-bi-439508`, `defaultLocation: EU`); the credentials file
is what the runtime actually connects with.

### 1.4 `.env` (only for the Braze dictionary refresh)

`scripts/harvest_braze_canvas_dictionary.mjs` reads a **git-ignored** `.env` at the project root:

```
BRAZE_REST_HOST=https://rest.iad-06.braze.com
BRAZE_API_KEY=<key with canvas.list + canvas.details scopes>
```

The key is never printed to the console. You only need this for the periodic dictionary refresh in §4.1;
none of the normal build steps require it.

---

## 2. The run sequence (exact commands)

Run these from the project root, in order. The philosophy is: **prove the graph compiles, prove the SQL
is valid against BigQuery without writing, prove it works cheaply on a short window, then backfill the
full history.** Never jump straight to a full run on a fresh change.

```bash
# 0) (only if you edited catalog/dictionary.yaml) regenerate the static catalog include FIRST — see §4.2
node scripts/gen_catalog_include.mjs

# 1) compile — validate the dependency graph and templating (no BigQuery calls)
$DF compile

# 2) dry-run — validate every compiled SQL statement against BigQuery, writing nothing
$DF run --dry-run

# 3) cost-bounded validation run over a short recent window (do this before any full run)
$DF run --vars=startDate=2026-05-26,brazeStartSuffix=20260526,tradingStartSuffix=20260526

# 4) full-history backfill (uses the source-floor defaults baked into workflow_settings.yaml)
$DF run
```

### What each step does and why the order matters

- **`compile`** parses `definitions/**`, resolves every `ref()` / `${...}` include, and builds the DAG.
  It catches templating errors, missing dependencies, and cycles. It touches BigQuery **not at all**, so
  it is free and fast — run it after every edit. If you changed the catalog dictionary, step 0 must run
  *before* compile, because `assert_catalog_mart_parity` reads the **generated** `includes/catalog_columns.js`
  at compile time (Dataform includes run in a sandbox with no filesystem access, so the dictionary is
  baked into a static JS array — see §4.2).
- **`run --dry-run`** submits each compiled statement to BigQuery in dry-run mode: BigQuery validates
  syntax, table references, and column names, and reports the bytes each query *would* scan, but writes
  no tables. This is your cheapest way to catch a bad column reference or an accidental full-table scan
  before it costs money.
- **The validation run (step 3)** is a *real* run, but scoped to a short recent window so it costs
  little. It writes real tables into `retention_model` / `retention_agent`, so afterwards you can run the
  Node CI gates (`check_catalog_drift.mjs`, and eyeball the marts). Always do this before a full run —
  it is the fastest way to confirm the whole `stg -> int -> mart -> assertions` chain runs green on live
  data. (Historically some defects only appear on the *full* window, not the short one — see the
  `active_users` dedup story in §6 — so a clean validation run is necessary but not sufficient.)
- **The full backfill (step 4)** runs with no `--vars`, so every var falls back to the
  `workflow_settings.yaml` defaults, which are the true source floors. This scans the whole history and
  is the expensive step; only run it once the previous three are green.

### The vars you override, and safe defaults

All live in [`workflow_settings.yaml`](../../workflow_settings.yaml) under `vars:` and are overridable
with `--vars=key=value,key=value` (comma-separated, no spaces):

| Var | Default (full backfill) | What it controls |
| --- | --- | --- |
| `startDate` | `2025-07-08` | Inclusive ISO lower bound for incremental/backfill reads across trading + Braze. The single biggest cost lever — raise it for a cheap validation run. |
| `brazeStartSuffix` | `20251113` | Earliest `braze_currents_data.*` shard suffix (`YYYYMMDD`). Floors the `_TABLE_SUFFIX` wildcard on Braze families so you never scan before Braze data existed. |
| `tradingStartSuffix` | `20250708` | Earliest `CRM_Data.active_users_v2_*` shard suffix. Same idea for the trading families. |
| `emailStartDate` | `2026-01-01` | Period floor for the **email channel only** in `agent_message_performance`. Drops the Nov–Dec `read > delivered` transient (see §6). Leave at the default unless you have re-validated the email funnel. |
| `churnDays` | `90` | Days-since-last-trade threshold for the `Churned` lifecycle status. Tunable; the rest of the lifecycle ladder is locked. |

**Safe default for a cheap validation run:** set `startDate` and both suffix floors to a recent date
(the README uses `2026-05-26`), as in step 3 above. That reads only the last few weeks and keeps the run
well inside a few GB. Leave `emailStartDate` and `churnDays` at their defaults unless you are
deliberately re-testing those rules.

---

## 3. Incremental vs full-refresh behaviour

Most staging and the lifecycle models are **incremental** (`type: "incremental"`); the intermediate
`dim_*` / `int_*` entity tables are plain `table`s rebuilt each run. Understanding the incremental
pattern tells you when a plain `run` is enough and when you must force a `--full-refresh`.

An incremental model appends only new data on a normal run. Two things bound what it reads, using
`stg_active_users` as the canonical example (`definitions/staging/stg_active_users.sqlx`):

1. **The shard floor pins `_TABLE_SUFFIX` to roughly the last 10 days on an incremental run.** The read
   is `WHERE _TABLE_SUFFIX >= FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL 10 DAY))` when
   incremental, versus the full `tradingStartSuffix` floor on a full refresh. The 10-day look-back exists
   because the source shard suffix is a *load date* that lags the data date by about a day, and late or
   corrected loads land in later shards — a 10-day window re-reads that correction tail cheaply instead
   of re-scanning all history.
2. **A high-watermark on the data date:** `AND date > (SELECT MAX(date) FROM ${self()})` — only rows
   newer than the max date already in the model are considered. (Braze staging models use the analogous
   `event_date > (SELECT MAX(event_date) FROM self)` watermark.)

Because a `date` can appear in more than one load shard, `stg_active_users` also carries a dedup:
`QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id, date ORDER BY _TABLE_SUFFIX DESC) = 1` — latest load
wins, so a corrected `last_traded_date` supersedes an earlier one. That QUALIFY is load-bearing; see §6.

### When to use `--full-refresh`

A normal `$DF run` **appends** to incremental tables. Force a full rebuild
(`$DF run --full-refresh`, optionally with the same `--vars`) when:

- You changed the **logic or schema** of an incremental model (added/renamed a column, changed a
  transformation, changed a dedup rule) — the incremental append would otherwise leave old rows computed
  under the old logic.
- You changed a **var that affects historical rows**, e.g. lowering `startDate`, changing `churnDays`, or
  moving `emailStartDate` — the watermark would skip the history you now want recomputed.
- You suspect the incremental state is **corrupt or has duplicate keys** and want a clean rebuild (this
  is also how you re-derive the full history after fixing a bug like the one in §6).

The plain full backfill in §2 step 4 is effectively a full-history load because the model is empty or you
intend a complete rebuild; add `--full-refresh` explicitly whenever you are *replacing* existing
incremental content rather than extending it.

---

## 4. Periodic maintenance

These are not part of every build — they are the tasks you run on a cadence or when the underlying design
changes.

### 4.1 Refreshing the Braze canvas dictionary

`agent_canvas_journey` labels each step from a **design-time** dictionary (`stg_braze_canvas_dictionary`
<- source `retention_model.braze_canvas_dictionary_raw`). That dictionary is *not* derived from Braze
Currents — it is harvested from the Braze REST API and `bq load`ed. Refresh it whenever canvases are added
or renamed in Braze (otherwise new canvases show up in the journey mart with null/stale step labels):

```bash
# 1) harvest the design dictionary from the Braze REST API (needs .env from §1.4)
node scripts/harvest_braze_canvas_dictionary.mjs
#    -> writes scripts/out/canvas_dictionary.ndjson (canvas.list + canvas.details, key never printed)

# 2) load the NDJSON into the raw source table
bq load --source_format=NEWLINE_DELIMITED_JSON --replace \
  owox-bi-439508:retention_model.braze_canvas_dictionary_raw \
  scripts/out/canvas_dictionary.ndjson

# 3) rebuild the model so stg_braze_canvas_dictionary (and agent_canvas_journey) pick it up
$DF run
```

(The exact `bq load` target dataset/table is `retention_model.braze_canvas_dictionary_raw` — the declared
source. Use `--replace` for a clean swap unless you have a reason to append.)

### 4.2 The catalog / parity CI chain

The metric catalog (`catalog/dictionary.yaml` + `catalog/metrics.yaml`) is the single source of truth for
which agent-mart columns exist and what they mean. Three Node scripts keep it in lockstep with the live
marts. Order matters:

1. **`node scripts/gen_catalog_include.mjs` — BEFORE `compile`.** Reads `catalog/dictionary.yaml` and
   regenerates `includes/catalog_columns.js`, a *static* array of documented `{table, column}` pairs.
   It has to be static because Dataform includes run in a sandbox with no `fs`, and
   `assert_catalog_mart_parity` needs the documented column list baked in at compile time. **Any edit to
   the dictionary is incomplete until you regenerate this include and recompile** — otherwise the parity
   assertion checks a stale list.
2. **`node scripts/check_catalog_drift.mjs` — AFTER a build (CI gate).** Reads the dictionary + metrics
   and compares them against `retention_agent`'s live `INFORMATION_SCHEMA.COLUMNS`. It fails (exit 1) if a
   documented column is missing from BigQuery, if a live agent-mart column is undocumented, or if a
   metric's `source_mart` / filter columns don't resolve. This is the same check the
   `assert_catalog_mart_parity` assertion enforces inside the graph — running it as a script gives you the
   same signal outside a Dataform run. Requires the marts to already be built (it queries them).
3. **`node scripts/mirror_descriptions.mjs` — AFTER a build.** Pushes the per-column `description` strings
   from `catalog/dictionary.yaml` into the actual BigQuery **column descriptions** on the `agent_*`
   tables, so anyone browsing the marts in the BigQuery console or Power BI sees the documented meaning.
   Table-level descriptions are already set by each model's `description:` — this fills in the columns.

So a change to the dictionary flows: **edit YAML -> `gen_catalog_include` -> `compile` -> run -> build ->
`check_catalog_drift` (must be green) -> `mirror_descriptions`.**

---

## 5. Assertions — what they check and how to act on a failure

Assertions in Dataform are queries that are expected to return **zero rows**; if they return rows, the
run fails and the offending rows land in the `retention_model_assertions` dataset for inspection. There
are two standalone assertion models plus inline checks on every model.

- **`assert_agent_enums`** (`definitions/assertions/assert_agent_enums.sqlx`) — enum and range checks on
  the agent marts. It fails if `channel` is not in `email|push|in_app`, if `period_grain` is not in
  `month|week` (checked on both `agent_message_performance` and `agent_lifecycle_movement`), if `arm` is
  not in `control|treatment`, if `lifecycle_status` is outside the locked ladder (`NTC`, `Active`,
  `Dormant_7/14/30`, `Churned`, `Reactivated_Dormant7/14/30/90`), or if any core count
  (`users_sent_cnt`, `users_delivered_cnt`, `read_cnt`, `traded_d0d1_cnt`) goes negative. A failure here
  almost always means a mapping/CASE bug introduced a value outside the allowed set, or an arithmetic bug
  produced a negative count. **To act:** query the failing rows in `retention_model_assertions`, read the
  `issue` label (e.g. `bad_channel`, `bad_lifecycle_status`, `negative_count`) and the `bad_value`, and
  fix the upstream model that produced it.
- **`assert_catalog_mart_parity`** (`definitions/assertions/assert_catalog_mart_parity.sqlx`) — the
  catalog<->marts parity gate. It fails with `missing_in_bq` (a column documented in the dictionary is not
  in the live marts) or `undocumented` (a live agent-mart column has no dictionary entry). **To act:**
  either the dictionary is stale (you added/removed a mart column but didn't update
  `catalog/dictionary.yaml` and regenerate the include — §4.2) or a column was renamed on one side only.
  Reconcile the two, `gen_catalog_include`, recompile.
- **Inline assertions** — every `stg_*`, `int_*`, and mart config block declares `uniqueKey` (grain
  uniqueness) and `nonNull` (key columns present). These are how the model guarantees its stated grain.
  The most important one operationally is the `uniqueKey: ["user_id", "date"]` on `stg_active_users` and
  the `(user_id, snapshot_date)` grain on `int_lifecycle_daily` — see §6.

Read the assertion output the same way every time: the failing rows *are* the diagnosis. Don't guess —
`SELECT *` the assertion table in `retention_model_assertions` and let the rows tell you what broke.

---

## 6. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| **`uniqueKey` assertion fails on `int_lifecycle_daily`** (duplicate `(user_id, snapshot_date)`) — often passes on a short validation window but fails on a full-history run | `CRM_Data.active_users_v2_*` repeats some `(user_id, data-date)` rows across load shards at the *start* of history (July 2025), sometimes with a revised `last_traded_date`, so the lifecycle model emitted two rows per key. (Fixed in commit `2a97f16`.) | The fix is already in the repo: `stg_active_users` keeps one row per `(user_id, date)` via `QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id, date ORDER BY _TABLE_SUFFIX DESC) = 1` (latest load wins), and `int_lifecycle_daily` drops boundary artifacts where `last_traded_date > date` (negative recency). If it recurs, re-verify those two clauses survived an edit, then rebuild with `--full-refresh`. Note a *clean 2-week validation run does not prove this* — it only surfaces on the full window. |
| **`agent_message_performance` email rows show `read_rate > 1` / `read_cnt > delivered_cnt`**, concentrated in Nov–Dec | Emails delivered *before* the Braze Currents floor (`20251113`) but opened *after* it produce "orphan" reads with no matching delivery event — a truncation transient at the start of Braze history. | The `emailStartDate = 2026-01-01` floor drops the Nov–Dec transient for the email channel only (push/in_app and all trading data keep the full `startDate` window). A small (~1%) structural residual of orphan opens (Apple-MPP/proxy opens, forwards) persists past the floor and is expected — **cap `read_rate` at 1.0 downstream** (in the catalog/BI layer) rather than trying to eliminate it upstream. |
| **`assert_catalog_mart_parity` fails** (`missing_in_bq` or `undocumented`) | Catalog drift: the dictionary and the live marts disagree on a column. | Reconcile `catalog/dictionary.yaml` with the marts, then **`node scripts/gen_catalog_include.mjs` and recompile** so the static include matches. If you refreshed the Braze dictionary, make sure any new documented columns exist in the marts too. Confirm green with `node scripts/check_catalog_drift.mjs`. |
| **A run scans tens of GB / cost blows up unexpectedly** | A sharded source family was read without a `_TABLE_SUFFIX` floor, so BigQuery scanned every shard. The worst offender is `braze_currents_data.canvas_step_progression_*` (~13 GB) feeding `stg_canvas_steps`. | Ensure the read goes through `src.wildcard(...)` **and** carries the `_TABLE_SUFFIX >= <floor>` predicate (incremental floor or the `brazeStartSuffix`/`tradingStartSuffix` var). Catch it *before* running with `$DF run --dry-run` and read the reported bytes. |
| **`compile` fails complaining about project layout / node_modules** | A `package.json` / `node_modules` / `dataform.json` got added to the project root — Dataform 3.x rejects that. | Remove them from the project. The CLI belongs in the sibling `../dftools` dir (§1.2), not in this repo. |
| **`run`/`--dry-run` can't authenticate or can't find a project** | ADC not logged in, `GOOGLE_APPLICATION_CREDENTIALS` not exported, or `.df-credentials.json` missing/wrong. | Re-run `gcloud auth application-default login`, export the credentials path (§1.1), and confirm `.df-credentials.json` has `projectId: owox-bi-439508`, `location: EU` (§1.3). |
| **`harvest_braze_canvas_dictionary.mjs` exits 2 "Missing BRAZE_REST_HOST / BRAZE_API_KEY"** | No `.env`, or the key lacks `canvas.list` / `canvas.details` scopes. | Create the git-ignored `.env` (§1.4) with a scoped key; the script never prints the key. |

---

## 7. Cost-safety discipline

BigQuery bills on bytes scanned, and several sources here are large date-sharded families. The rules
(from [`CLAUDE.md`](../../CLAUDE.md)) that keep runs cheap:

- **Dry-run first.** `$DF run --dry-run` before any real run, and for ad-hoc probes use
  `bq query --dry_run --use_legacy_sql=false` to see the byte estimate before spending.
- **Always pin `_TABLE_SUFFIX`** on sharded families. Every sharded read goes through
  `src.wildcard(...)` *with* a suffix floor (the incremental 10-day look-back, or the
  `brazeStartSuffix` / `tradingStartSuffix` vars). A wildcard read with no floor scans the entire
  family.
- **Mind the `canvas_step_progression` trap.** At ~13 GB it is by far the heaviest source; an unfloored
  scan of it dominates a run's cost. It feeds `stg_canvas_steps` — treat any change there with extra care
  and always dry-run it.
- **Prefer partition filters, `LIMIT`, and `INFORMATION_SCHEMA`** over full-table scans when probing.
- **Validate on a short window before a full backfill** (§2 step 3). The cheap validation run is your
  default; a full `$DF run` is a deliberate, occasional act.

---

## 8. Known gap — there is no scheduler in this repo (be honest about it)

**There is no in-repo scheduler.** This repository contains the model, the catalog, the assertions, and
the maintenance scripts — but **no Cloud Scheduler config, no Airflow DAG, and no Dataform release /
workflow-configuration file** that would run the graph automatically on a cadence. As it stands, every
build is **manual**: an engineer runs the §2 sequence from the CLI, or an *external* Dataform workflow
configuration (created in the Google Cloud Dataform UI and **not stored in this repo**) triggers it.

Consequently the **production refresh cadence is an open question** — daily? hourly? event-triggered? —
and the answer is not encoded anywhere here. Do not assume the marts are being refreshed automatically;
if Power BI is pointing at `retention_agent`, confirm how and when those tables are actually being
rebuilt.

Closing this gap (pick a scheduler, encode the cadence, add run monitoring/alerting on assertion
failures, and decide incremental-vs-full-refresh policy per cadence) is the subject of **Phase 3** of the
[`../04-production-readiness-plan.md`](../04-production-readiness-plan.md). Treat that plan as the roadmap
for turning this runbook's manual steps into a scheduled, observed pipeline.

---

## 9. The run / CI sequence at a glance

```mermaid
flowchart TD
  A["Edit models or catalog dictionary"] --> B["gen_catalog_include.mjs (if dictionary changed)"]
  B --> C["dataform compile"]
  C --> D["dataform run --dry-run (validate, no writes)"]
  D --> E["Validation run (short window, --vars startDate/suffixes)"]
  E --> F["Assertions: assert_agent_enums + assert_catalog_mart_parity"]
  F -->|"rows returned = fail"| G["Read rows in retention_model_assertions, fix upstream, recompile"]
  G --> C
  F -->|"zero rows = pass"| H["Full backfill: dataform run (source-floor defaults)"]
  H --> I["check_catalog_drift.mjs (CI gate)"]
  I --> J["mirror_descriptions.mjs (push column descriptions to BigQuery)"]
```
