# 35-push-currents-vs-braze-snowflake-share-2026-09 — why do Currents push numbers differ from the Braze Snowflake share?

- **Date:** 2026-11-10
- **Target:** `owox-bi-439508.braze_currents_data.push_notification_{send,bounce,open}_*` (Sep 2026);
  Braze result `Push Performance by Platform.csv` (query on `USERS_MESSAGES_PUSHNOTIFICATION_*_SHARED`, 2026-09-01 to 2026-09-30)
- **Bytes / cost:** all queries ≤ 2 GB billed ceiling (largest ~9 GB scan for the all-history app inventory, run once)

## Question / hypothesis
Probe 31 found Currents push sends 10.7% and bounces 45% below the hand-built report. The Braze Snowflake
query gives its own figures. Is the gap a filter or formula difference, or a data-scope difference?

## SQL
```sql
-- Per app/platform inventory of Currents send events (duplicates, canvas/campaign split)
SELECT LOWER(platform) p, app_id, COUNT(*) n, COUNT(DISTINCT id) n_id, COUNTIF(canvas_id IS NOT NULL) in_canvas
FROM `owox-bi-439508.braze_currents_data.push_notification_send_*`
WHERE _TABLE_SUFFIX BETWEEN '20260901' AND '20261005'
  AND DATE(TIMESTAMP_SECONDS(time),'Europe/London') BETWEEN '2026-09-01' AND '2026-09-30'
GROUP BY 1,2;

-- Per platform and event, UTC full September vs UTC to 29 Sep, over send / bounce / open shards (20260830..20261005)
-- (COUNTIF on time >= 2026-09-01 and time < 2026-09-30 | 2026-10-01)

-- App groups and apps present in all push send history
SELECT app_group_id, app_id, LOWER(platform), MIN(_TABLE_SUFFIX), MAX(_TABLE_SUFFIX), COUNT(*)
FROM `owox-bi-439508.braze_currents_data.push_notification_send_*` GROUP BY 1,2,3;
```

## Result summary

| Platform | Metric | Braze share | Currents (UTC, full Sep) | Braze vs Currents |
|---|---|---:|---:|---:|
| iOS | Sends | 1,213,371 | 1,140,198 | +6.4% |
| iOS | Bounces | 3,094 | 2,874 | +7.7% |
| iOS | Direct opens | 10,120 | 9,761 | +3.7% |
| Android | Sends | 348,883 | 293,818 | +18.7% |
| Android | Bounces | 4,742 | 1,506 | +215% |
| Android | Direct opens | 6,679 | 5,875 | +13.7% |
| Total | Sends | 1,562,254 | 1,434,016 | +8.9% |
| Total | Bounces | 7,836 | 4,380 | +79% |
| Total | Influenced opens | 111,052 | not in Currents | n/a |

- Currents holds **one app group** (`faf31682-…`) with **two apps** (one iOS, one Android) for its whole
  history (shards 2025-11-13 onwards). Only `ios` and `android` platforms exist, so the share query's platform
  filter removes nothing.
- Duplicates are negligible: 1,139,922 distinct ids over 1,140,059 iOS sends, 293,761 over 293,801 Android.
- iOS bounce rate is identical in both sources (0.255% vs 0.252%): a small proportional gap.
- Android shows ~55K extra sends and ~3,200 extra bounces in Braze, a ~5.8% bounce rate on the extra volume
  against ~0.5% on the rest, so the missing Android volume is a different population (another app or token
  set) or Currents misses Android bounce events.
- The share query's `TIME < end_time` with end 2026-09-30 excludes Sep 30 if that end is midnight, so its figures
  are slightly understated. Use 2026-10-01 as the end date.
- Delivery = sends − bounces and the open-rate denominators are the same as in our SQL.

## Conclusion
Formulas, platform filter, duplicates and day boundaries do not explain the gap. It is a **scope difference
between the two sources**, concentrated in Android. Which scope (an extra app or workspace in the share, or
dropped events inside the connector) cannot be decided from BigQuery alone.

## Follow-ups
- Re-run the share query grouped by `APP_ID` and `APP_GROUP_ID`; compare with the two app_ids above.
- If extra app_ids appear: add their workspace or app group to Currents (one connector per workspace).
- If the same app_ids show higher counts: raise a Braze support ticket on Currents delivery.
- Decide the report's source for push: the Snowflake share (complete, includes influenced opens) or Currents.
