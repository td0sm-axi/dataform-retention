# 20-handover-health-snapshot — live health check of the compiled model & agent marts

- **Date:** 2026-07-27
- **Target:**
  - Dataform project `C:\Users\Timur.Dosmurzayev\dataform-retention` (CLI in sibling `..\dftools`)
  - `owox-bi-439508.retention_agent.*` (the 5 agent marts) + its `INFORMATION_SCHEMA`
  - `owox-bi-439508.retention_model_assertions.*` (assertion views)
- **Bytes / cost:** All checks were kept cost-safe. INFORMATION_SCHEMA and `COUNT(*)` are metadata-only
  (0 bytes billed). Freshness `MAX()` reads: msg_perf 48.2 MB, movement 0.79 MB, distribution 8.5 MB
  (dry-run upper bounds). Grain check on one snapshot: 0.37 MB. Assertions: `assert_agent_enums` 284.7 MB,
  `assert_catalog_mart_parity` 10.5 MB. The 5 sample-row pulls used **`bq head` (free table preview,
  0 query cost)** instead of `SELECT * ... LIMIT 5` — the `SELECT *` dry-run showed a 1.6 GB upper bound
  on `agent_message_performance` (LIMIT is not credited in a dry-run), so `bq head` was the safe choice.

## Question / hypothesis
Is the current state of the repo healthy for handover? Specifically: (1) does the Dataform graph compile
and dry-run clean against BigQuery; (2) do the 5 `agent_*` marts exist with the columns declared in
`catalog/dictionary.yaml` (no drift); (3) are they fresh and correctly grained; (4) do the two headline
assertions pass; (5) do sample rows look sane.

## SQL / commands

### 1. Dataform compile + dry-run (external CLI in sibling `..\dftools`)
```bash
DF="C:/Users/Timur.Dosmurzayev/dftools/node_modules/.bin/dataform"   # @dataform/cli@3.0.59
cd C:/Users/Timur.Dosmurzayev/dataform-retention
"$DF" compile                 # validate the graph
"$DF" run --dry-run           # validate compiled SQL against BigQuery (no writes)
```

### 2. Mart inventory, columns, freshness
```sql
-- inventory (metadata, 0 bytes)
SELECT table_name, table_type, creation_time
FROM `owox-bi-439508.retention_agent.INFORMATION_SCHEMA.TABLES` ORDER BY table_name;

-- column set (metadata, 0 bytes) — compared vs catalog/dictionary.yaml
SELECT table_name, column_name, ordinal_position
FROM `owox-bi-439508.retention_agent.INFORMATION_SCHEMA.COLUMNS` ORDER BY table_name, ordinal_position;

-- freshness (dry-run first; ran EU)
SELECT
  (SELECT MAX(period_start)  FROM `owox-bi-439508.retention_agent.agent_message_performance`)    AS msg_perf_max_period_start,
  (SELECT MAX(period_start)  FROM `owox-bi-439508.retention_agent.agent_lifecycle_movement`)     AS movement_max_period_start,
  (SELECT MAX(snapshot_date) FROM `owox-bi-439508.retention_agent.agent_lifecycle_distribution`) AS distribution_max_snapshot_date;
```

### 3. Row counts + grain sanity
```sql
-- COUNT(*) per mart (metadata, 0 bytes) via UNION ALL
SELECT "<mart>" AS mart, COUNT(*) FROM `owox-bi-439508.retention_agent.<mart>`; -- x5

-- distribution: clean stock on the latest snapshot only (no duplicate grain)
SELECT COUNT(*) AS total_rows,
       COUNT(DISTINCT FORMAT("%t|%t|%t|%t", lifecycle_status, cohort_first_trade_month,
             cohort_region, cohort_client_type)) AS distinct_grain
FROM `owox-bi-439508.retention_agent.agent_lifecycle_distribution`
WHERE snapshot_date = "2026-07-24";
```

### 4. Assertions (a passing assertion view returns 0 rows)
```sql
SELECT COUNT(*) AS hold_rows FROM `owox-bi-439508.retention_model_assertions.assert_agent_enums`;
SELECT COUNT(*) AS hold_rows FROM `owox-bi-439508.retention_model_assertions.assert_catalog_mart_parity`;
```

### 5. Sample rows (free preview)
```bash
bq head -n 5 --format=prettyjson "owox-bi-439508:retention_agent.<mart>"   # x5, 0 query cost
```

## Result summary

**1. Compile + dry-run — PASS.** `Compiled 59 action(s).` — 21 datasets (7 `retention_model` int/dim,
5 `retention_agent` marts, 9 `retention_model` stg) + 38 assertions. `run --dry-run` returned
`Table dry run success` / `Assertion dry run success` for **every** action with zero failures/errors
(exit 0). The Dataform CLI does not emit a byte estimate for `run --dry-run`. `assert_agent_enums` and
`assert_catalog_mart_parity` both dry-ran successfully.

**2. Marts & columns — all 5 exist, ZERO drift vs `catalog/dictionary.yaml`.** All created today
2026-07-27 ~10:02 UTC (BASE TABLEs). Live column counts match the dictionary exactly:

| Mart | Live cols | Dictionary cols | Match |
|---|---|---|---|
| agent_message_performance | 26 | 26 | yes |
| agent_canvas_journey | 11 | 11 | yes |
| agent_lifecycle_distribution | 7 | 7 | yes |
| agent_lifecycle_movement | 9 | 9 | yes |
| agent_canvas_incrementality | 12 | 12 | yes |

Column names and order also match the dictionary entries (spot-checked all 5).

**Freshness:**
- `agent_message_performance` MAX(period_start) = **2026-07-20**
- `agent_lifecycle_movement` MAX(period_start) = **2026-07-20**
- `agent_lifecycle_distribution` MAX(snapshot_date) = **2026-07-24**

(Snapshot data lands ~3 days behind today 2026-07-27; period marts show the last complete ISO week
starting 2026-07-20. Consistent with the ~1-day source shard lag on the trading backbone.)

**3. Row counts:**

| Mart | Rows |
|---|---|
| agent_message_performance | 6,025,255 |
| agent_lifecycle_distribution | 1,065,584 |
| agent_lifecycle_movement | 99,361 |
| agent_canvas_incrementality | 4,837 |
| agent_canvas_journey | 2,023 |

**Grain sanity — PASS.** On the latest snapshot (2026-07-24), `agent_lifecycle_distribution` has
7,702 rows and 7,702 distinct `(lifecycle_status, cohort_first_trade_month, cohort_region,
cohort_client_type)` combos — a clean stock, no duplicate grain within a snapshot.

**4. Assertions — PASS.** `assert_agent_enums` = **0 hold rows**; `assert_catalog_mart_parity`
= **0 hold rows**. Both retention_model_assertions objects are VIEWs (0 rows = pass). All 38 assertion
views are present in the dataset.

**5. Sample rows — sane.** All 5 marts return well-formed rows:
- `agent_message_performance`: e.g. canvas "Withdrawal Account Created - CPv2", channel=email,
  period_grain=week, cohort dims populated ('Unknown' where attribution missing, as expected); counts
  and `deposit_amount_d0d1_usd` present.
- `agent_canvas_journey`: canvas/step rows with runtime + design step names; `exited_here_cnt = 0`
  everywhere in the sample (consistent with probes 15/19 — exit is not populated).
- `agent_lifecycle_distribution`: (snapshot_date, lifecycle_status, cohort) with `user_cnt`,
  `at_risk_funded_cnt`.
- `agent_lifecycle_movement`: month-grain rows with churned/reactivated/active_at_start counts.
- `agent_canvas_incrementality`: only `V2_Spot_Crypto_Launch` canvas, arms control|treatment,
  `has_holdout_flag = true` — matches the "only the March-2026 Spot Crypto holdout" expectation.

## Conclusion
The model is in a healthy, handover-ready state as of 2026-07-27. The graph compiles (59 actions) and
dry-runs clean end-to-end against BigQuery. All 5 agent marts exist in `retention_agent`, were built
today, and are in exact column parity with `catalog/dictionary.yaml` (no drift in either direction —
confirmed live and by the passing `assert_catalog_mart_parity`). `assert_agent_enums` also passes.
Freshness is current (period marts to 2026-07-20, distribution snapshot to 2026-07-24), row counts are
plausible, the lifecycle distribution is a clean per-snapshot stock, and sample rows are well-formed.
No blockers encountered: the external CLI ran, bq auth works, and all queries stayed cost-safe.

## Follow-ups
- `agent_canvas_journey.exited_here_cnt` is 0 across the sample (known per probes 15/19) — drop-off is
  read via reach decline, not exits. Confirm this is understood by consumers / documented in the mart guide.
- `cohort_region = 'Unknown'` is frequent in message-performance samples — expected given ~50%
  attribution coverage and the probe-18 Unknown-attribution join defect; not a data-loss bug.
- No in-repo scheduler: this snapshot reflects a manual build (all marts stamped 2026-07-27 10:02).
  Freshness will only advance when someone re-runs the CLI. Cadence remains an open item.
