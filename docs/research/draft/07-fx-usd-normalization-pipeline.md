# 07-fx-usd-normalization-pipeline — EOD FX feed → USD-normalized deposits

- **Status:** draft
- **Date:** 2026-07-28
- **Evidence:** [[../../investigation/probes/21-eod-fx-rates-bucket]] (bucket layout, schema, coverage),
  [[../../investigation/probes/22-fx-rate-scientific-notation]] (small-currency numeric typing),
  [[../../investigation/probes/04-deposit-source]] (deposit source of truth)
- **Touches:** `definitions/sources/fx_rates_ext.sqlx` (new), `definitions/staging/stg_fx_rate_usd.sqlx`
  (new), `definitions/intermediate/dim_fx_rate_daily.sqlx` (new), `definitions/staging/stg_deposits.sqlx`
  (edit), `definitions/intermediate/int_user_deposit_state.sqlx` (caveat drop only)

## Problem

`stg_deposits` keeps deposit amounts in native currency and only fills `amount_usd` where the account
currency is already USD — a stopgap taken on 2026-06-09 because no FX source existed:

```sql
IF(trading_account_currency_code = 'USD', trading_account_amount, NULL) AS amount_usd
```

Consequence: every USD aggregate downstream (`int_user_deposit_state.lifetime_deposit_amount_usd`, any
value-based mart) silently omits **~26% of deposit rows** (all non-USD currencies). A daily EOD FX feed
now lands in `gs://axi_owox/eod_fx_rates/`, so real normalization is possible — but the feed is
**intermittent and lagging**, so the pipeline must degrade gracefully rather than produce gaps.

## What lands in the bucket ([[../../investigation/probes/21-eod-fx-rates-bucket|probe 21]])

- Spark NDJSON exports, one **folder per run**: `eod_fx_rates_usd_partitioned_YYYYMMDD.json/` with
  `part-*.json` data files plus `_SUCCESS` / `_committed_*` / `_started_*` markers (`_SUCCESS` is
  written **last**, so it is a reliable "export complete" signal). `YYYYMMDD` = export run date.
- Row: `{rate_date, from_currency_code, to_currency_code(=USD), base_rate, rate_timestamp}`.
  `base_rate` = **value of 1 unit of `from_currency_code` in USD** → `amount_usd = amount_native * base_rate`.
- Load pattern: first export = **full-history backfill**; later exports = **small deltas** (~2-day
  content lag) that can **overlap** and can **leave gaps**. `USD` never appears (inject rate = 1.0).
- Coverage: all 12 deposit currencies since 2025-07-08 (`USD, EUR, CAD, SGD, JPY, GBP, CHF, USC, HKD,
  AUD, PLN, NZD`) are in the feed **except USD** itself. USD is ~74% of deposit rows (819,971 of
  ~1.29M), so the other ~26% is exactly what the current USD-only stopgap drops.

## Initial review notes

Raw observations from the three exports present at review time (2026-07-28), from
[[../../investigation/probes/21-eod-fx-rates-bucket|probe 21]] — the basis for the delta-vs-historical
and cadence decisions above. Reproduce with `gcloud storage cat ".../part-*"` (note: `gsutil` is broken
here on Python 3.14 — use `gcloud storage`).

| Export folder (`..._YYYYMMDD.json/`) | Rows | `rate_date` range | ≈ days × 76 ccy | Type |
|---|---|---|---|---|
| `20260716` | 41,466 | 2025-01-01 → 2026-07-15 | ~545 days | **Historical backfill** (full) |
| `20260722` | 380 | … → 2026-07-20 | ~5 days | **Delta** |
| `20260728` | 152 | … → 2026-07-26 | ~2 days | **Delta** |

- **Delta vs historical:** the **first** export is a one-off **full history load**; **every subsequent
  export is an incremental delta** carrying only the most recent few days. So the steady state is
  delta. The pipeline must therefore treat the feed as append-of-deltas over a historical base — which
  is why the FX layers re-read the whole prefix and dedup, rather than trusting any single file to be
  complete.
- **Filename date ≠ rate date:** `YYYYMMDD` in the folder is the export/run date; content lags it by
  **~2 days** (28th export tops out at the 26th). Trust `rate_date`, ignore the filename.
- **Not yet daily:** only 3 exports over 12 days (16th, 22nd, 28th) — cadence is currently
  intermittent, so freshness assumptions are held soft until it is confirmed daily.
- **Observed gap:** no `rate_date` for **2026-07-21…24** in the landed data (delta on the 22nd stops
  at the 20th; next delta on the 28th starts at the 25th). Concrete proof that gaps happen → drives the
  forward-fill fallback.
- **Grain / keys:** one row per `(rate_date, from_currency_code)`; **0 duplicate keys** within the full
  backfill. Deltas *can* re-emit a key across files, hence dedup by latest `rate_timestamp`.
- **Direction:** `to_currency_code` is **always `USD`**; `base_rate` = 1 unit of `from_currency` in USD.
  `USD` itself is **absent** as a `from_currency_code` (must inject 1.0).
- **Currencies:** **76** distinct `from_currency_code` in the latest export (incl. crypto `BTC/ETH/…`,
  metals `XAU/XAG/…`, minor units `GBX/USC`). All deposit currencies are covered except USD.
- **File mechanics:** Spark output — each folder has `_SUCCESS` / `_committed_*` / `_started_*` markers
  and an occasional **0-byte `part-00000`**; real data sits in `part-*.json`. `_SUCCESS` is written
  last (usable as an "export complete" trigger signal).
- **Scientific notation for small currencies ([[../../investigation/probes/22-fx-rate-scientific-notation|probe 22]]):** ~16% of rows (6,689 / 41,466) serialize
  `base_rate` in exponent form (`6.483E-5`, smallest VND `3.79e-05`), for small-unit currencies
  `COP, IDR, KRW, UGX, KHR, GNF, RWF, ARS, VND, MMK, TZS, LAK, NGN, CLP`. This is **not** a load
  problem — BigQuery parses sci-notation losslessly into `FLOAT64`. The trap is the *target type*:
  `NUMERIC(38,9)` **truncates** a sub-`1e-4` rate (VND → `0.000037915`, ~5 sig figs). See the typing
  rule under Implementation.

## Recommended architecture

Zero-copy landing (external table) + two materialized layers built by Dataform on a schedule. The key
addition for resilience is **`dim_fx_rate_daily`**: a dense calendar × currency table that
**forward-fills** every missing day, so downstream always has a rate — that is the "use yesterday's
rate for today" fallback, materialized and auditable.

```mermaid
flowchart TD
  subgraph ORCH["Orchestration"]
    EV["Eventarc: GCS finalize on _SUCCESS"]
    SCH["Cloud Scheduler cron (daily, safety-net)"]
  end
  subgraph GCS["GCS gs://axi_owox/eod_fx_rates/"]
    FF["daily export folder /part-*.json"]
  end
  EXT["EXTERNAL TABLE fx_rates_ext<br/>uris = */part-*.json"]
  STG["stg_fx_rate_usd<br/>dedup (rate_date, ccy) by latest rate_timestamp<br/>inject USD = 1.0"]
  DIM["dim_fx_rate_daily<br/>calendar x currency, forward-filled<br/>rate_source_date, rate_age_days, is_fallback"]
  DEP["stg_deposits<br/>equi-join (deposit_date, ccy)<br/>amount_usd = amount_native * base_rate"]
  IDS["int_user_deposit_state<br/>lifetime_deposit_amount_usd (all currencies)"]
  EV --> DF["Dataform workflow invocation (tags: fx, deposits)"]
  SCH --> DF
  FF --> EXT
  DF --> STG
  EXT --> STG
  STG --> DIM
  DIM --> DEP
  DEP --> IDS
```

Four decisions that carry the design:

1. **URI pattern `.../*/part-*.json`** — matches data files in any dated folder, excludes the
   `_SUCCESS` / `_committed` / `_started` markers and the 0-byte `part-00000`.
2. **Dedup by latest `rate_timestamp`** in `stg_fx_rate_usd` — overlapping deltas and corrections
   become idempotent; newest quote for a `(rate_date, currency)` wins.
3. **Dense forward-filled `dim_fx_rate_daily`** — every calendar day gets a rate per currency; missing
   days carry the last known rate forward. `rate_age_days` / `is_fallback` expose when a fallback is in
   play so BI and assertions can react.
4. **Full-rebuild (`type: table`) of the FX layers** — trivially cheap at this data size and makes
   backfills/restatements self-correcting: re-reading all of GCS + dedup + rebuild always converges to
   the current truth. No incremental state to get wrong.

## Scheduling & orchestration

The files already land in GCS, so "upload on a schedule" means **scheduling the Dataform run** that
materializes the FX layers and re-normalizes deposits. Two complementary triggers:

- **Primary — event-driven (responsive, no clock race).** An **Eventarc** trigger on Cloud Storage
  `google.cloud.storage.object.v1.finalized`, filtered to objects matching `eod_fx_rates/**/_SUCCESS`
  in bucket `axi_owox`, invokes a Cloud Run/Function that calls the Dataform API
  `workflowInvocations.create` against a pinned **release configuration**, running only the
  `fx` + `deposits` tags (with transitive deps). Firing on `_SUCCESS` guarantees the export is
  complete before we read it.
- **Safety-net — scheduled (catch-up).** A native **Dataform workflow configuration** (or Cloud
  Scheduler → Workflows → Dataform API) with a daily cron **after the expected landing time**
  (e.g. `0 6 * * *` project TZ). This run executes **whether or not** a new file arrived — which is
  exactly what triggers the forward-fill fallback for a missing day, and what picks up a late file the
  event trigger somehow missed.

Both paths invoke the **same** release config with the same tag selection, so they are idempotent and
interchangeable. Run identity as a dedicated service account with `roles/bigquery.dataEditor` on
`retention_model` + `roles/storage.objectViewer` on `axi_owox`.

## Resilience — unhappy flows & fallback

| # | Failure mode | Detection | Handling |
|---|---|---|---|
| 1 | **No file for a day** (feed skipped / weekend / holiday) | scheduled run finds no new `rate_date` | `dim_fx_rate_daily` **forward-fills** last known rate; `is_fallback = TRUE`, `rate_age_days > 0`. Deposits still normalize. |
| 2 | **File lands late** (after the cron run) | Eventarc fires on `_SUCCESS`; else next daily run | Full rebuild re-reads all GCS → picks it up; fallback rows for those days are **replaced** by the real rate. |
| 3 | **Gap in the middle** (e.g. 21–24 Jul missing, 25+ present) | continuity assertion (`rate_age_days` spike) | Forward-fill bridges the gap from day 20; when 21–24 later backfill, rebuild corrects historical `amount_usd`. |
| 4 | **Overlapping / re-emitted deltas** | dedup key `(rate_date, ccy)` | `ROW_NUMBER() … ORDER BY rate_timestamp DESC` keeps the newest quote. |
| 5 | **Partial file** (only some currencies) | per-currency count assertion (warn) | Missing currencies forward-fill independently (fill is partitioned by currency). |
| 6 | **Backfill / historical restatement** of old rates | dedup by timestamp | Full rebuild absorbs restated values; downstream deposits recompute automatically. |
| 7 | **`base_rate` NULL / 0 / negative** | filtered in `stg_fx_rate_usd` (`base_rate > 0`) | Treated as *missing* → forward-fill supplies a valid prior rate. |
| 8 | **New currency appears** in feed | none needed (currency is data, schema is fixed) | Auto-included; deposits in it normalize from first quote. |
| 9 | **Deposit currency never in feed** | coverage assertion (`amount_native` not null but `amount_usd` null) | Assertion **fails loudly**; row kept with NULL `amount_usd` so it is visible, not silently zeroed. |
| 10 | **Feed stale for a long time** | freshness assertion escalates (warn → error past N days) | Forward-fill keeps the pipeline serving; the escalating assertion forces a human look rather than a silent drift. |
| 11 | **Empty / 0-byte `part-*`** | NDJSON reader ignores | No effect. |

Design intent: **a bad or missing feed degrades to a stale-but-valid rate, never to a NULL or a broken
build.** The only hard failure is #9 (a deposit currency with no rate at all, ever) — that is a real
data-quality problem and should page someone.

## Implementation

**Numeric typing rule (small currencies — [[../../investigation/probes/22-fx-rate-scientific-notation|probe 22]]).** Carry `base_rate` as **`FLOAT64`** end-to-end;
scientific notation then needs no special handling (it parses natively). **Never** store the rate as
`NUMERIC` — its scale-9 cap truncates sub-`1e-4` rates. Guard with `base_rate > 0` so a value that
fails to parse becomes NULL (→ forward-filled), not a silent 0. Compute `amount_usd` in FLOAT64 and
**round only the final USD product** (≥ cent scale); never round the rate. Use `BIGNUMERIC`, not
`NUMERIC`, if a fixed-precision rate is ever required.

**1. `definitions/sources/fx_rates_ext.sqlx`** — external table DDL, version-controlled:

```sql
config { type: "operations", hasOutput: true, schema: "retention_model", name: "fx_rates_ext", tags: ["fx"] }
CREATE OR REPLACE EXTERNAL TABLE ${self()} (
  rate_date DATE, from_currency_code STRING, to_currency_code STRING,
  base_rate FLOAT64, rate_timestamp TIMESTAMP
)
OPTIONS (
  format = 'NEWLINE_DELIMITED_JSON',
  uris = ['gs://axi_owox/eod_fx_rates/*/part-*.json'],
  ignore_unknown_values = true
);
```

**2. `definitions/staging/stg_fx_rate_usd.sqlx`** — dedup, guard bad rates, inject USD = 1.0:

```sql
config { type: "table", schema: "retention_model", bigquery: { clusterBy: ["from_currency_code"] },
  assertions: { uniqueKey: ["rate_date","from_currency_code"], nonNull: ["rate_date","from_currency_code","base_rate"] },
  tags: ["fx"] }
WITH deduped AS (
  SELECT rate_date, from_currency_code,
    SAFE_CAST(base_rate AS FLOAT64) AS base_rate,   -- FLOAT64: sci-notation parses losslessly; no NUMERIC (probe 22)
    ROW_NUMBER() OVER (PARTITION BY rate_date, from_currency_code ORDER BY rate_timestamp DESC) AS rn
  FROM ${ref("fx_rates_ext")}
  WHERE to_currency_code = 'USD' AND rate_date IS NOT NULL
    AND SAFE_CAST(base_rate AS FLOAT64) > 0          -- drops parse failures / non-positive → forward-filled downstream
)
SELECT rate_date, from_currency_code, base_rate FROM deduped WHERE rn = 1
UNION ALL
SELECT rate_date, 'USD', CAST(1.0 AS FLOAT64) FROM (SELECT DISTINCT rate_date FROM deduped WHERE rn = 1)
```

**3. `definitions/intermediate/dim_fx_rate_daily.sqlx`** — dense calendar × currency, forward-filled
(**this is the fallback**). Spine runs to `CURRENT_DATE` so today is always covered even before today's
file lands:

```sql
config { type: "table", schema: "retention_model",
  bigquery: { partitionBy: "rate_date", clusterBy: ["from_currency_code"] },
  assertions: { uniqueKey: ["rate_date","from_currency_code"], nonNull: ["rate_date","from_currency_code","base_rate"] },
  tags: ["fx"] }
WITH bounds AS (
  SELECT MIN(rate_date) AS min_date, GREATEST(MAX(rate_date), CURRENT_DATE()) AS max_date
  FROM ${ref("stg_fx_rate_usd")}
),
spine AS (
  SELECT d AS rate_date, c.from_currency_code
  FROM bounds, UNNEST(GENERATE_DATE_ARRAY(min_date, max_date)) AS d
  CROSS JOIN (SELECT DISTINCT from_currency_code FROM ${ref("stg_fx_rate_usd")}) c
),
joined AS (
  SELECT s.rate_date, s.from_currency_code, r.base_rate AS raw_rate,
    IF(r.base_rate IS NOT NULL, s.rate_date, NULL) AS observed_date
  FROM spine s
  LEFT JOIN ${ref("stg_fx_rate_usd")} r
    ON r.rate_date = s.rate_date AND r.from_currency_code = s.from_currency_code
),
filled AS (
  SELECT rate_date, from_currency_code,
    LAST_VALUE(raw_rate IGNORE NULLS)      OVER w AS base_rate,
    LAST_VALUE(observed_date IGNORE NULLS) OVER w AS rate_source_date
  FROM joined
  WINDOW w AS (PARTITION BY from_currency_code ORDER BY rate_date
              ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
)
SELECT rate_date, from_currency_code, base_rate, rate_source_date,
  DATE_DIFF(rate_date, rate_source_date, DAY) AS rate_age_days,
  rate_source_date < rate_date AS is_fallback
FROM filled
WHERE base_rate IS NOT NULL   -- drop leading days before a currency's first-ever quote
```

**4. `definitions/staging/stg_deposits.sqlx`** — replace the USD-only `IF(...)` (current lines 23–24)
with a plain equi-join on the dense dim; fallback is already baked into the dim:

```sql
-- ... existing SELECT columns ...
ROUND(d.amount_native * fx.base_rate, 2) AS amount_usd,   -- round the FINAL product only, never the rate (probe 22)
fx.base_rate         AS fx_rate_used,
fx.rate_source_date  AS fx_rate_source_date,   -- which day's rate was actually used
fx.is_fallback       AS fx_rate_is_fallback    -- TRUE when yesterday's (or older) rate was carried forward
FROM ${ref("deposit_succeeded")} d
LEFT JOIN ${ref("dim_fx_rate_daily")} fx
  ON fx.from_currency_code = d.trading_account_currency_code
 AND fx.rate_date          = DATE(d.timestamp)
-- ... existing WHERE / incremental clause ...
```

`int_user_deposit_state` needs no logic change — `SUM(amount_usd)` becomes complete; only drop the
"USD deposits only" caveat text.

**5. Assertions** (`definitions/assertions/`)

- **Coverage** (hard fail — flow #9): rows with non-null `amount_native` and NULL `amount_usd`.
- **Freshness** (escalating — flow #10): `MAX(rate_source_date)` older than N days vs `CURRENT_DATE`.
- **Currency count** (warn — flow #5): distinct currencies on the latest `rate_date` below the
  established baseline (~76).

## Open items / follow-ups

- Confirm minor-unit currencies (`USC` ≈ 0.01, `GBX` ≈ 0.0125) are quoted in the minor unit so no
  manual `/100` is needed — spot-check looks correct.
- Choose the fallback **staleness ceiling** for the freshness assertion (feed is intermittent today —
  3 exports over 12 days; hold the hard version until it is genuinely daily).
- Confirm the Dataform **release config name**, service account, and cron time; decide whether to build
  the Eventarc trigger now or start with the daily schedule only.
- Decide whether BI consumes `amount_usd` at deposit grain or also wants `dim_fx_rate_daily` exposed
  directly for its own conversions.
