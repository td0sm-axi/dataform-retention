-- onezero_autochartist_monthly.sql — OneZero x Autochartist section (draft 08, probe 31).
-- Family = Braze campaigns whose name starts with OneZero_Autochartist. Month M and M-1, Europe/London days.
-- Revenue is not in Currents and is excluded.
DECLARE month_start DATE DEFAULT DATE '2026-09-01';
DECLARE prev_start  DATE DEFAULT DATE_SUB(month_start, INTERVAL 1 MONTH);
DECLARE month_end   DATE DEFAULT DATE_SUB(DATE_ADD(month_start, INTERVAL 1 MONTH), INTERVAL 1 DAY);
DECLARE sfx_from STRING DEFAULT FORMAT_DATE('%Y%m%d', prev_start);
DECLARE sfx_to   STRING DEFAULT FORMAT_DATE('%Y%m%d', DATE_ADD(month_end, INTERVAL 5 DAY));

WITH ev AS (
  SELECT 'send' AS e, user_id, dispatch_id, CAST(NULL AS STRING) AS conv_event, time FROM `owox-bi-439508.braze_currents_data.email_send_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to AND STARTS_WITH(campaign_name, 'OneZero_Autochartist')
  UNION ALL SELECT 'delivery', user_id, dispatch_id, NULL, time FROM `owox-bi-439508.braze_currents_data.email_delivery_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to AND STARTS_WITH(campaign_name, 'OneZero_Autochartist')
  UNION ALL SELECT 'open',  user_id, dispatch_id, NULL, time FROM `owox-bi-439508.braze_currents_data.email_open_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to AND STARTS_WITH(campaign_name, 'OneZero_Autochartist')
  UNION ALL SELECT 'click', user_id, dispatch_id, NULL, time FROM `owox-bi-439508.braze_currents_data.email_click_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to AND STARTS_WITH(campaign_name, 'OneZero_Autochartist')
  UNION ALL SELECT 'conv',  user_id, CAST(NULL AS STRING), COALESCE(JSON_VALUE(conversion_behavior, '$.custom_event_name'), JSON_VALUE(conversion_behavior, '$.type')), time FROM `owox-bi-439508.braze_currents_data.campaign_conversion_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to AND STARTS_WITH(campaign_name, 'OneZero_Autochartist')
),
d AS (SELECT *, DATE_TRUNC(DATE(TIMESTAMP_SECONDS(time), 'Europe/London'), MONTH) AS mth FROM ev),
base AS (
  SELECT mth,
    COUNTIF(e = 'send')     AS sends,
    COUNTIF(e = 'delivery') AS delivered,
    COUNT(DISTINCT IF(e = 'open',  CONCAT(user_id, '|', IFNULL(dispatch_id, '')), NULL)) AS unique_opens,
    COUNT(DISTINCT IF(e = 'click', CONCAT(user_id, '|', IFNULL(dispatch_id, '')), NULL)) AS unique_clicks
  FROM d WHERE mth IN (month_start, prev_start) GROUP BY mth
),
conv AS (
  SELECT mth, ARRAY_AGG(STRUCT(conv_event AS event, n AS conversions) ORDER BY n DESC) AS conversions
  FROM (SELECT mth, conv_event, COUNT(*) AS n FROM d WHERE e = 'conv' AND mth IN (month_start, prev_start) GROUP BY mth, conv_event)
  GROUP BY mth
)
SELECT b.mth AS month_start, b.sends, b.delivered, b.unique_opens, b.unique_clicks,
  SAFE_DIVIDE(b.unique_opens, b.delivered)     AS unique_open_rate,
  SAFE_DIVIDE(b.unique_clicks, b.unique_opens) AS click_to_open_rate,
  c.conversions
FROM base b LEFT JOIN conv c USING (mth)
ORDER BY b.mth DESC;
