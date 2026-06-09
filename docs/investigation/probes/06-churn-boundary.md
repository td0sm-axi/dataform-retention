# 06-churn-boundary — validating the 90-day churn cutoff

- **Date:** 2026-06-08
- **Target:** `CRM_Data.active_users_v2_20260606` (standing recency) + `amplitude_sync.event_reactivated`
  (realised inter-trade gaps)
- **Bytes / cost:** one daily shard + a 0.01 GB table — cheap

## Question / hypothesis
Is 90 days the right churn boundary? Confirm against (a) the standing distribution of days-since-last-
trade and (b) the distribution of inter-trade gaps that actually ended in a return (reactivation).

## SQL
```sql
-- (a) standing recency ladder: see [[03-active-users-grain]]
-- (b) realised gaps that ended in reactivation
SELECT CASE WHEN days_inactive<=13 THEN "7-13" WHEN days_inactive<=29 THEN "14-29"
            WHEN days_inactive<=89 THEN "30-89" WHEN days_inactive<=180 THEN "90-180"
            ELSE "180+" END gap_bucket,
       COUNT(*) reactivations, ROUND(AVG(days_inactive),1) avg_days
FROM `owox-bi-439508.amplitude_sync.event_reactivated`
GROUP BY gap_bucket ORDER BY MIN(days_inactive);
```

## Result summary

**Realised reactivation gaps (who came back, after how long):**

| Gap before return | Reactivations | Avg days | Share |
|---|---|---|---|
| 7-13 | 34,451 | 9.4 | 47% |
| 14-29 | 21,802 | 19.8 | 30% |
| 30-89 | 12,790 | 49.6 | 18% |
| 90-180 | 2,968 | 122.1 | 4% |
| 180+ | 728 | 234.5 | 1% |

→ **95% of all returns happen within 90 days**; beyond 90 days return probability collapses.

**Standing recency** ([[03-active-users-grain]]): ~45K users sit at 91-365 days and ~2.3K at 365+ —
a large, slowly-returning tail consistent with "churned".

## Conclusion
The **90-day cutoff is supported**: the realised return curve has its practical floor at ~90 days
(only 5% of reactivations occur later), matching the CFD norm that an "active client" trades within a
quarter. Keep it as a **tunable constant (default 90)** so the build iteration can A/B it. The
dormant ladder (8-14 / 15-30 / 31-90) maps cleanly onto the steep part of the decay curve.

## Follow-ups
- `event_reactivated.days_inactive` is the cleanest inter-trade-gap signal available (already
  materialised, tiny). A full per-user gap series from raw trade history is a heavier follow-up if a
  precise survival curve is needed.
- The 91-365 standing tail (≈45K) is the population most worth "at-risk funded" / win-back analysis.
</content>
