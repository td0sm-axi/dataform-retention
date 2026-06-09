# 04-deposit-source — deposit source of truth & D0-D1 attribution column

- **Date:** 2026-06-08
- **Target:** `owox-bi-439508.payv2.deposit_succeeded` (vs `PayV2_`, `first_deposit_succeeded`)
- **Bytes / cost:** one full small table scan of a 0.35 GB table — cheap

## Question / hypothesis
Which dataset/table is the deposit source of truth, what is its grain, and which date/timestamp column
is usable for D0-D1 activation attribution?

## SQL
```sql
SELECT MIN(DATE(timestamp)) min_ts, MAX(DATE(timestamp)) max_ts,
       MIN(DATE(_PARTITIONTIME)) min_pt, MAX(DATE(_PARTITIONTIME)) max_pt,
       COUNT(*) n, COUNT(DISTINCT user_id) users, COUNTIF(timestamp IS NULL) null_ts,
       ROUND(AVG(trading_account_amount),2) avg_acct_amt,
       COUNTIF(is_customer_first_successful_deposit) first_dep_flag_true
FROM `owox-bi-439508.payv2.deposit_succeeded`;
```

## Result summary
- **Grain:** one row per successful deposit; keys `user_id` (customer) + `trading_account_id` (account).
- **Coverage:** `timestamp` 2024-12-28 → 2026-06-08 (today); **0 null** timestamps; 1,105,310 deposits
  across 120,168 distinct users; avg `trading_account_amount` ≈ 1,343.
- **Freshness:** max `timestamp` = today → deposits are near-real-time (intraday), ahead of the
  ~1-day-lagged `active_users_v2`.
- **First deposit:** `is_customer_first_successful_deposit = TRUE` for 119,930 rows ≈ the
  `first_deposit_succeeded` table (119,931 rows) → that table is reproducible from the flag.
- **Caveat:** `_PARTITIONTIME` only spans 2026-02-01 → today even though `timestamp` reaches 2024-12;
  partition-pruning by `_PARTITIONTIME` silently drops older history.

## Conclusion
**Deposit source of truth = `payv2.deposit_succeeded`**, attribution column = **`timestamp` (TIMESTAMP)**
— full history, no nulls, intraday-fresh, supports both date-grain D0-D1 windows and precise timestamp
attribution. `PayV2_` is a smaller mirror; `first_deposit_succeeded` is a derivable subset (use the
flag). The other `payv2` events (`payout_*`, `payment_account_*`) are available for funded-status /
withdrawal signals but are out of scope for the core deposit funnel.

## Follow-ups
- Currency: `trading_account_currency_code` present → amounts may need FX normalisation if summed
  across currencies (out of scope for the funnel count; flag for the revenue/value mart).
- "At-risk funded" sub-state needs a deposit-recency window — see open questions in
  [[../../retro/00-decision-log]].
</content>
