# 21-eod-fx-rates-bucket — EOD FX rates GCS feed → USD normalization source

- **Date:** 2026-07-28
- **Target:** `gs://axi_owox/eod_fx_rates/` (GCS, NDJSON) + `owox-bi-439508.payv2.deposit_succeeded`
- **Bytes / cost:** GCS objects tiny (~22 KB/delta, ~4 MB full-history file). Deposit currency scan cheap.

## Question / hypothesis
What is landing in `gs://axi_owox/eod_fx_rates/`, at what grain/cadence, and can it be used to
normalize multi-currency deposits to USD daily? Does it cover all currencies present in deposits?

## SQL / commands
```bash
# List the prefix (gsutil is broken here on Python 3.14 — use `gcloud storage`)
gcloud storage ls -r gs://axi_owox/eod_fx_rates/

# Peek a part file + measure each export
gcloud storage cat "gs://axi_owox/eod_fx_rates/eod_fx_rates_usd_partitioned_20260716.json/part-*"
```
```sql
-- deposit currency coverage (matches stg_deposits filter)
SELECT trading_account_currency_code AS ccy, COUNT(*) AS deposits,
       ROUND(SUM(trading_account_amount),0) AS native_sum
FROM `owox-bi-439508.payv2.deposit_succeeded`
WHERE timestamp IS NOT NULL AND DATE(timestamp) >= "2025-07-08" AND user_id IS NOT NULL
GROUP BY ccy ORDER BY deposits DESC;
```

## Result summary
- **Layout:** each export is a Spark/Databricks NDJSON dump written as a *folder*
  `eod_fx_rates_usd_partitioned_YYYYMMDD.json/` containing `part-*.json` data files plus
  `_SUCCESS` / `_committed_*` / `_started_*` markers (and occasional 0-byte `part-00000`).
  The `YYYYMMDD` in the folder name is the **export run date**, not the rate date.
- **Row schema (NDJSON):**
  `{"rate_date":"2025-01-01","from_currency_code":"GBX","to_currency_code":"USD","base_rate":0.0125182,"rate_timestamp":"2025-01-01T21:58:59.997Z"}`
  - `base_rate` = value of **1 unit of `from_currency_code` in USD** (multiply native amount by it).
  - `to_currency_code` is **always `USD`**. `USD` itself never appears as `from_currency_code`
    (implicit rate = 1.0 — must be injected).
- **Cadence / load pattern (3 exports observed 16th/22nd/28th — not yet strictly daily):**
  - `20260716` = **full-history backfill**: 41,466 rows, `rate_date` 2025-01-01 → 2026-07-15,
    **0 duplicate `(rate_date, from_currency)` keys**.
  - `20260722` = **delta**: 380 rows, max `rate_date` 2026-07-20 (~5 days × 76 ccy).
  - `20260728` = **delta**: 152 rows, max `rate_date` 2026-07-26 (~2 days × 76 ccy).
  - Content lags the run date by ~2 days. Deltas can **overlap** and can **leave gaps**
    (current landed data has no rows for 2026-07-21…24).
- **Currency coverage:** feed carries **76** `from_currency_code`s. All deposit currencies since
  2025-07-08 are covered **except USD**:
  deposits use `USD, EUR, CAD, SGD, JPY, GBP, CHF, USC, HKD, AUD, PLN, NZD`; every non-USD one
  (incl. `USC`) exists in the feed. USD is 819,971 / ~1.29M deposits (~74% of rows).

## Conclusion
The feed is a usable, near-complete EOD FX source for **native → USD** deposit normalization.
Recommended ingestion (full design: [[../../research/draft/07-fx-usd-normalization-pipeline]]): a
**BigQuery external table** over
`gs://axi_owox/eod_fx_rates/*/part-*.json` (NDJSON, excludes marker files, auto-picks new daily
folders, zero copy — data is tiny) → a Dataform `stg_fx_rate_usd` that **dedups**
`(rate_date, from_currency_code)` by latest `rate_timestamp` and **unions in USD = 1.0** → deposits
join **as-of** (latest `rate_date <= deposit_date`) to survive weekend/holiday and delta gaps.
This replaces the current `IF(currency='USD', amount, NULL)` hack in `stg_deposits`, which drops
~26% of deposit value from USD aggregates.

## Follow-ups
- Confirm minor-unit currencies (`USC` US-cent, `GBX` pence) are quoted as the minor unit in
  `base_rate` (USC ≈ 0.01, GBX ≈ 0.0125) so no manual /100 is needed — spot-check looks correct.
- Add a **freshness assertion** (max `rate_date` within N days of `CURRENT_DATE`) once the feed is
  confirmed truly daily; today it is intermittent.
- Add a **coverage assertion** (no non-null native amount produces a NULL `amount_usd`).
- Once wired, drop the "USD deposits only" caveat in `int_user_deposit_state` and `stg_deposits`.
