# 07-campaign-canvas-split — campaign vs canvas id population

- **Date:** 2026-06-08
- **Target:** `braze_currents_data.email_send_*`, `push_notification_send_*` (3 days)
- **Bytes / cost:** 6 shards, 3 columns — cheap

## Question / hypothesis
How often is `campaign_id` vs `canvas_id` populated/null on send events? How should message rollups group?

## SQL
```sql
SELECT src, COUNT(*) n,
       COUNTIF(campaign_id IS NOT NULL) has_campaign,
       COUNTIF(canvas_id IS NOT NULL) has_canvas,
       COUNTIF(campaign_id IS NULL AND canvas_id IS NULL) has_neither
FROM (
  SELECT "email" src, campaign_id, canvas_id FROM `…email_send_*` WHERE _TABLE_SUFFIX BETWEEN "20260605" AND "20260607"
  UNION ALL
  SELECT "push" src, campaign_id, canvas_id FROM `…push_notification_send_*` WHERE _TABLE_SUFFIX BETWEEN "20260605" AND "20260607")
GROUP BY src;
```

## Result summary

| Channel | Sends | has_campaign | has_canvas | neither |
|---|---|---|---|---|
| email | 105,382 | 22,765 (22%) | 82,611 (78%) | 6 (~0%) |
| push | 87,269 | 35,751 (41%) | 51,518 (59%) | 0 |

## Conclusion
Messaging is **canvas-dominated** (email 78% canvas, push 59% canvas). The two ids are effectively
mutually exclusive and almost never both null. The rollup key is
**`message_id = COALESCE(campaign_id, canvas_id)`** with `message_type = IF(campaign_id IS NOT NULL,
'campaign','canvas')` — exactly what the legacy SQL does. Canvas-level performance and journey analysis
are first-class, not edge cases.

## Follow-ups
- `canvas_name` is human-prefixed (e.g. `20260607_Q2_Earnings`); strip the `^\d+_` prefix for display
  (legacy already does via `REGEXP_REPLACE`).
- A single canvas spans multiple steps/variations → canvas rollup must aggregate steps; journey detail
  lives in [[08-canvas-journey]].
</content>
