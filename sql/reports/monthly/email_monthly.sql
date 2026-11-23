-- email_monthly.sql — Retention Monthly Report, Email section (draft 08, probe 31).
-- Returns one row per month: month M (= month_start) and M-1. Days use Europe/London.
-- Param: DECLARE month_start DATE (first day of the report month).
-- Shards: Currents shards can land a few days late, so the suffix window runs 5 days past month end.
DECLARE month_start DATE DEFAULT DATE '2026-09-01';
DECLARE prev_start  DATE DEFAULT DATE_SUB(month_start, INTERVAL 1 MONTH);
DECLARE month_end   DATE DEFAULT DATE_SUB(DATE_ADD(month_start, INTERVAL 1 MONTH), INTERVAL 1 DAY);
DECLARE sfx_from STRING DEFAULT FORMAT_DATE('%Y%m%d', prev_start);
DECLARE sfx_to   STRING DEFAULT FORMAT_DATE('%Y%m%d', DATE_ADD(month_end, INTERVAL 5 DAY));

WITH ev AS (
  SELECT 'send' AS e, user_id, dispatch_id, CAST(NULL AS STRING) AS machine, time FROM `owox-bi-439508.braze_currents_data.email_send_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
  UNION ALL SELECT 'delivery', user_id, dispatch_id, NULL, time FROM `owox-bi-439508.braze_currents_data.email_delivery_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
  UNION ALL SELECT 'open',     user_id, dispatch_id, machine_open, time FROM `owox-bi-439508.braze_currents_data.email_open_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
  UNION ALL SELECT 'click',    user_id, dispatch_id, NULL, time FROM `owox-bi-439508.braze_currents_data.email_click_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
  UNION ALL SELECT 'bounce',   user_id, dispatch_id, NULL, time FROM `owox-bi-439508.braze_currents_data.email_bounce_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
  UNION ALL SELECT 'unsub',    user_id, dispatch_id, NULL, time FROM `owox-bi-439508.braze_currents_data.email_unsubscribe_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
),
d AS (
  SELECT *, DATE_TRUNC(DATE(TIMESTAMP_SECONDS(time), 'Europe/London'), MONTH) AS mth
  FROM ev
),
agg AS (
  SELECT mth,
    COUNTIF(e = 'send')     AS sends,
    COUNTIF(e = 'delivery') AS delivered,
    COUNTIF(e = 'bounce')   AS bounced,
    COUNTIF(e = 'unsub')    AS unsubscribes,
    COUNT(DISTINCT IF(e = 'open',  CONCAT(user_id, '|', IFNULL(dispatch_id, '')), NULL)) AS unique_opens,
    COUNTIF(e = 'open' AND IFNULL(machine, 'false') != 'true')                             AS other_opens,
    COUNT(DISTINCT IF(e = 'click', CONCAT(user_id, '|', IFNULL(dispatch_id, '')), NULL)) AS unique_clicks
  FROM d
  WHERE mth IN (month_start, prev_start)
  GROUP BY mth
)
SELECT
  mth AS month_start, sends, delivered, bounced, unsubscribes, unique_opens, other_opens, unique_clicks,
  SAFE_DIVIDE(delivered, sends)            AS delivery_rate,
  SAFE_DIVIDE(bounced, sends)              AS bounce_rate,
  SAFE_DIVIDE(unique_opens, delivered)     AS unique_open_rate,
  SAFE_DIVIDE(other_opens, delivered)      AS other_open_rate,
  SAFE_DIVIDE(unique_clicks, delivered)    AS click_rate,
  SAFE_DIVIDE(unsubscribes, delivered)     AS unsubscribe_rate,
  SAFE_DIVIDE(unique_clicks, unique_opens) AS click_to_open_rate
FROM agg
ORDER BY mth DESC;
