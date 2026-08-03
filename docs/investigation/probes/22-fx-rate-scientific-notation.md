# 22-fx-rate-scientific-notation — small-currency base_rate in scientific notation

- **Date:** 2026-07-28
- **Target:** `gs://axi_owox/eod_fx_rates/` `base_rate` field + BigQuery cast/precision behavior
- **Bytes / cost:** GCS read of the tiny backfill file + one literal-only BQ query (no table scan).

## Question / hypothesis
Some `base_rate` values for small-unit currencies serialize in **scientific notation** (e.g. `6.483E-5`).
Does this break ingestion or lose precision, and what is the correct target type / fix?

## SQL / commands
```bash
# which rows use E/e notation, by currency
gcloud storage cat "gs://axi_owox/eod_fx_rates/eod_fx_rates_usd_partitioned_20260716.json/part-*" \
  | grep -iE '"base_rate":[^,]*[eE]'
```
```sql
-- does BigQuery parse sci-notation, and does NUMERIC(38,9) hold tiny rates?
SELECT
  CAST("6.483E-5" AS FLOAT64)                      AS f64_from_sci,        -- 6.483E-5
  SAFE_CAST("6.483E-5" AS NUMERIC)                 AS numeric_from_sci,    -- 0.00006483
  SAFE_CAST("3.791541071868661e-05" AS FLOAT64)    AS vnd_f64,            -- 3.79...E-5 (full)
  SAFE_CAST("3.791541071868661e-05" AS NUMERIC)    AS vnd_numeric_scale9, -- 0.000037915 (TRUNCATED)
  SAFE_CAST("3.791541071868661e-05" AS BIGNUMERIC) AS vnd_bignumeric,     -- full precision
  ROUND(5000000 * SAFE_CAST("3.791541071868661e-05" AS FLOAT64), 2)  AS vnd_5m_usd_f64,     -- 189.58
  ROUND(5000000 * SAFE_CAST("3.791541071868661e-05" AS NUMERIC), 2)  AS vnd_5m_usd_numeric9; -- 189.58
```

## Result summary
- **Scope:** 6,689 of 41,466 backfill rows (~16%) use E-notation, all small-unit currencies —
  `COP, IDR, KRW, UGX, KHR, GNF, RWF, ARS, VND, MMK, TZS, LAK, NGN, CLP`. Smallest observed rate:
  **VND `3.79e-05`** (1 VND ≈ 0.0000379 USD). **None of these are current deposit currencies**, but the
  feed carries them and future deposits could use them.
- **Sci-notation is NOT a load problem:** BigQuery's JSON parser reads `6.483E-5` losslessly into a
  `FLOAT64` column; `SAFE_CAST(... AS NUMERIC)` / `BIGNUMERIC` from the sci-notation **string** also
  succeed. JSON numbers with exponents are valid JSON — no special handling needed for a FLOAT64 column.
- **The real trap is `NUMERIC(38,9)` truncation:** VND `3.791541071868661e-5` stored as `NUMERIC`
  becomes `0.000037915` — scale-9 keeps only 9 decimal places (~5 significant figures for a sub-1e-4
  rate). `FLOAT64` and `BIGNUMERIC` retain full precision. At normal deposit magnitudes the
  **cent-rounded** USD is unaffected (5M VND → 189.58 both ways), but for very small rates × very large
  native amounts the relative error in the stored rate compounds.

## Conclusion
Store and compute `base_rate` in **`FLOAT64`** end-to-end (external table → `stg_fx_rate_usd` →
`dim_fx_rate_daily`). Scientific notation then needs **no fix** — it parses natively. The fix is
**defensive typing, not parsing**:
1. Declare `base_rate FLOAT64` (never `NUMERIC` — scale-9 truncates tiny rates); use `SAFE_CAST(... AS FLOAT64)`.
2. Keep the `base_rate > 0` guard so a value that fails to parse becomes NULL (→ forward-filled), never a silent 0.
3. Compute `amount_usd = amount_native * base_rate` in FLOAT64 and **round only the final USD product**
   (≥ cent scale); never round/quantize the rate. If a fixed-precision money type is ever required for
   the rate, use `BIGNUMERIC`, not `NUMERIC`.

## Follow-ups
- Add an assertion that no positive native amount produces a NULL/0 `amount_usd` (catches a rate that
  underflowed or failed to parse) — folds into the coverage assertion in
  [[../../research/draft/07-fx-usd-normalization-pipeline]].
