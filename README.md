# Retention data model — Dataform (`stg → int → agent marts`)

BigQuery model (project `owox-bi-439508`, location **EU**) turning trading, deposit, and Braze-messaging
data into a clean, documented, **agent-readable** retention model that feeds Power BI and the (future)
retention insight agent. Built per the signed-off blueprint
([`docs/blueprint/01-overview.md`](docs/blueprint/01-overview.md)) and agent-mart plan
([`docs/blueprint/02-agent-and-marts.md`](docs/blueprint/02-agent-and-marts.md)). Conventions: [`CLAUDE.md`](CLAUDE.md).

## Layout

```
workflow_settings.yaml          # Dataform 3.x config (project, EU, datasets, tunable vars)
definitions/
  sources/declarations.js       # source declarations (probes 01-09,12)
  staging/      stg_*            # cleaned, typed, shard-pinned; no business logic (9 models)
  intermediate/ int_* / dim_*    # conformed business entities + row-level lifecycle (8 models; incl. dim_message_classification)
  marts/        agent_*          # allowlisted, PII-safe, counts-not-rates agent marts (5 models)
  assertions/                    # catalog<->mart parity + enum/range checks
includes/                        # src helpers, locked lifecycle thresholds, message classification rules, generated catalog include
catalog/                         # metrics.yaml + dictionary.yaml — the single source of KPI truth
scripts/                         # Braze dictionary harvest, catalog include gen, CI drift gate, desc mirror
```

### Datasets produced
- **`retention_model`** — `stg_*`, `int_*`, `dim_user_cohort`, `int_lifecycle_daily` (row-level; NOT for the agent).
- **`retention_agent`** — the 5 agent marts ONLY (the agent's allowlist):
  `agent_message_performance`, `agent_canvas_journey`, `agent_lifecycle_distribution`,
  `agent_lifecycle_movement`, `agent_canvas_incrementality`.
- **`retention_model_assertions`** — assertion outputs.

## Run it

The CLI is kept out of the project (Dataform 3.x rejects a project `node_modules`/`package.json`).
Install it elsewhere and point it here:

```bash
# one-time: install the CLI in a sibling dir
mkdir -p ../dftools && (cd ../dftools && npm init -y && npm install @dataform/cli@3.0.59)
DF=../dftools/node_modules/.bin/dataform

# credentials: uses Application Default Credentials (gcloud). .df-credentials.json holds project+location.
export GOOGLE_APPLICATION_CREDENTIALS="$APPDATA/gcloud/application_default_credentials.json"

$DF compile                      # validate the graph
$DF run --dry-run                # validate compiled SQL against BigQuery (no writes)

# cost-bounded validation over a short window (recommended first):
$DF run --vars=startDate=2026-05-26,brazeStartSuffix=20260526,tradingStartSuffix=20260526

# full-history backfill (uses the source-floor defaults in workflow_settings.yaml):
$DF run
```

### Side scripts (Node, no deps)
```bash
node scripts/harvest_braze_canvas_dictionary.mjs   # refresh the Braze design-time step dictionary (.env key) + bq load
node scripts/gen_catalog_include.mjs               # regenerate includes/catalog_columns.js after editing the dictionary (run before compile)
node scripts/check_catalog_drift.mjs               # CI gate: catalog/dictionary <-> live agent marts in sync (run after a build)
node scripts/mirror_descriptions.mjs               # mirror dictionary descriptions into BigQuery column descriptions (run after a build)
```

## Locked rules baked in (blueprint §B4)
- `message_id = COALESCE(campaign_id, canvas_id)`; **"read" = human open (excl. Apple-MPP machine_open) or click**.
- Lifecycle: NTC ≤7d of first trade · Active ≤7d · Dormant_7/14/30 (8-14/15-30/31-90) · **Churned ≥90** (tunable `churnDays`) · Reactivated (carry depth) · `at_risk_funded` = Churned + deposit in last 30d.
- Cohort = first-trade month × region × acquisition (from `mart_attribution__user`); identity bridge `external_user_id` = `user_id`, **LEFT-join** (keep the prospect tail).
- **Counts stored, rates computed by the catalog** after filtering. **No raw PII** in `retention_agent`.
- **Deposit value (`*_usd`) is USD-currency deposits only** (multi-currency, no FX); counts cover all currencies.

See [`docs/retro/00-decision-log.md`](docs/retro/00-decision-log.md) (Iteration 3) for build decisions,
the two data contradictions found & resolved, and open items.
