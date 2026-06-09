# 10-weekly-movers — Weekly Market Movers email program: cadence, funnel, conversion

- **Date:** 2026-06-08
- **Target:** `braze_currents_data.email_*` (canvas `%weekly_market_movers%`) × `CRM_Data.active_users_v2_*`
  × `payv2.deposit_succeeded`, window 2026-03-30 → 2026-06-08
- **Bytes / cost:** name scan 0.25 GB; funnel 0.61 GB; conversion 0.77 GB (all `_TABLE_SUFFIX`-pinned)

## Question / hypothesis
How does the "Weekly Movers" email program work (cadence, audience, structure), and how does it perform
through the funnel and into D0-D1 trade/deposit conversion?

## SQL
```sql
-- discovery: distinct canvas names matching weekly/movers (see also the wider weekly programs)
-- funnel: UNION email_send/delivery/open/click/unsubscribe filtered to canvas LIKE "%weekly_market_movers%",
--         pivot per user×canvas, aggregate per weekly canvas
-- conversion: senders LEFT JOIN active_users_v2 (activity=TRUE) and deposit_succeeded within [send, send+1]
```
(Full queries run inline this session; see funnel/conversion result tables below.)

## Result summary

**Structure & cadence.** Each week the program ships as its **own date-prefixed canvas**
(`YYYYMMDD_Weekly_Market_Movers[_Emails]`), ~180K recipients, ~weekly. Naming drifts
(`_Weekly_Market_Movers` ↔ `_Weekly_Market_Movers_Emails`). From **2026-05-27** the program began
**segmenting**: `_Non_Crypto`, `_Combination`, `_Active_Non_Openers`, and dormancy buckets
`_Non_Crypto_{7,14,30,90}_days_Dormant`, `_7_Days_Dormant_Emails`. Sibling weekly programs exist
(`V2_Weekly_Newsletter` + locales `_ES/_SEA/_PT/_AR`; `Weekly_Latam_ES_Webinar*` campaigns to churned
clients) — adjacent, not the same program.

**Funnel (per-user, deduped):** delivery ~**99.1%**; **human-open ~14-19%** of delivered (excludes Apple
MPP machine opens); **click ~1% of human opens** (≈0.15% of delivered); unsubscribes falling over time
(878 → 221/week). Dormant segments open lower (12-15%).

**D0-D1 conversion (recipient → traded / deposited within send day or next day):**

| Week (canvas) | Recipients | Trade rate | Deposit rate |
|---|---|---|---|
| Main blast (typical) | ~180K | **4.4-5.6%** | **1.4-2.0%** |
| 2026-05-27 `Non_Crypto` | 39,496 | **21.0%** | 5.5% |
| 2026-06-04 dormancy-segmented set | 37,426 | **15.7%** | 4.3% |
| 2026-05-28 `Combination` | 12,502 | 7.2% | 2.9% |

## Conclusion
"Weekly Movers" is a **broad weekly newsletter blast** (~180K, low CTR) that the team has **started
splitting into targeted segments**, and the segments convert **3-4× better** on trade/deposit. The big
reporting need is to (a) **roll the dated canvases up into one program** and (b) compare **blast vs
segment** performance over time, on a consistent D0-D1 window.

**Caveat (important):** these are **attributed, not incremental** rates — there is **no holdout/control**,
so the high segment rates partly reflect that those segments (e.g. active non-crypto traders) were
already more likely to trade. Reporting must label this as correlation and recommend a control group.

## Follow-ups
- Program-rollup key: strip `^\d{8}_` and map name variants to a canonical program + segment label.
- A holdout/control cell per weekly send would convert these into incrementality metrics.
- `canvas_step_progression` for these canvases would show per-step drop-off ([[08-canvas-journey]]).
</content>
