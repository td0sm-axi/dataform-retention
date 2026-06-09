# 01-data-landscape — sources, grains, keys, and the identity bridge

- **Status:** final
- **Date:** 2026-06-08
- **Backed by probes:** [[probes/01-braze-currents-inventory]], [[probes/02-source-inventory]], [[probes/03-active-users-grain]], [[probes/04-deposit-source]], [[probes/05-join-coverage]]

## Purpose
Establish, against real data, what source tables exist for trading, deposits, revenue, and Braze; their
grain and keys; and how they join — the foundation every downstream definition rests on.

## Questions
- What are the source-of-truth tables and their grain/keys/coverage/freshness?
- What is the cohort key — customer or trading account?
- How reliable is the Braze ↔ CRM identity bridge?

## Findings
- **Trading backbone = `CRM_Data.active_users_v2_*`** — a **daily user-level snapshot** (one row per
  `user_id` per shard; 327K users/day), carrying `last_traded_date`, `last_traded_platform`,
  `activity`. History 2025-07-08→present, ~1-day load lag (shard suffix = load date, `date` column =
  data date). [[probes/02-source-inventory]], [[probes/03-active-users-grain]]
- **Cohort key = `user_id` (customer).** Deposits show ~1.16 trading accounts/user (max 15), so
  account is a child dimension, not the grain. [[probes/03-active-users-grain]]
- **Deposits = `payv2.deposit_succeeded`** — one row per deposit, `timestamp` full history to today,
  0 nulls, keyed `user_id` + `trading_account_id`. [[probes/04-deposit-source]]
- **Revenue/NTC** — `revenue_v2_*` (event + `properties[]`), `events_ntc_v2_*` (first-trade/NTC).
  [[probes/02-source-inventory]]
- **Attribution + geo (cohort dimension) = `user_attribution_model.mart_attribution__user`** — one row
  per `user_id` (200K users), supplying `geo_country`/`country_code` (region) and
  `attributed_source/medium/campaign` + `client_type` (acquisition). This is the canonical cohort
  dimension and supersedes the legacy `attributes_v2_*` + `country_code_region_mapping` country logic.
  [[probes/09-attribution-source]]
- **Braze = `braze_currents_data.*`** — 25 daily-sharded event families since 2025-11-13; identity via
  `external_user_id`; `time` = unix seconds. [[probes/01-braze-currents-inventory]]
- **Identity bridge is clean:** `external_user_id` (Braze) = `user_id` (CRM), **0% null**, **~89%** of
  emailed users in the trading universe; the ~11% gap = non-trading prospects (keep them — they are the
  prospect funnel). [[probes/05-join-coverage]]
- Everything in `retention_analytics`, `amplitude_sync`, `powerbi_staging_dataset` is **existing
  output** (parity targets), not a source.

## Diagram — source ERD around the `user_id` bridge
```mermaid
erDiagram
  ACTIVE_USERS_V2 ||--o{ DEPOSIT_SUCCEEDED : "user_id"
  ACTIVE_USERS_V2 ||--o{ REVENUE_V2 : "user_id"
  ACTIVE_USERS_V2 ||--o{ EVENTS_NTC_V2 : "user_id"
  ACTIVE_USERS_V2 ||--o| ATTRIBUTION_USER : "user_id"
  ACTIVE_USERS_V2 ||--o{ BRAZE_EVENTS : "user_id = external_user_id"
  DEPOSIT_SUCCEEDED ||--o{ TRADING_ACCOUNT : "trading_account_id"

  ACTIVE_USERS_V2 {
    string user_id PK
    date   date "snapshot/data date"
    date   last_traded_date
    string last_traded_platform
    bool   activity
  }
  DEPOSIT_SUCCEEDED {
    string user_id FK
    string trading_account_id
    timestamp timestamp
    float  trading_account_amount
    bool   is_customer_first_successful_deposit
  }
  REVENUE_V2 {
    string user_id FK
    timestamp event_timestamp
    array  properties "revenue"
  }
  EVENTS_NTC_V2 {
    string user_id FK
    timestamp event_timestamp
    array  properties "client_type, platform"
  }
  ATTRIBUTION_USER {
    string user_id PK
    string geo_country
    string country_code
    string attributed_source
    string attributed_campaign
    string client_type
    timestamp registration_timestamp
  }
  BRAZE_EVENTS {
    string external_user_id FK
    int    time "unix s"
    string campaign_id
    string canvas_id
  }
```

## Open issues
- `active_users_v1` (272M rows) unprobed — confirm deprecated before build.
- Deposit `_PARTITIONTIME` only covers 2026-02-01+ vs `timestamp` to 2024-12 — filter on `timestamp`.
- True match rate is a floor (89%) — measure vs the union of recent shards in the build.
</content>
