-- push_monthly.sql — Retention Monthly Report, Push section (draft 08, probe 31).
-- Month M and M-1, Europe/London days. No delivery event exists: delivered = sends - bounces.
-- Influenced opens are NOT in Currents and are intentionally absent (agreed Currents baseline).
DECLARE month_start DATE DEFAULT DATE '2026-09-01';
DECLARE prev_start  DATE DEFAULT DATE_SUB(month_start, INTERVAL 1 MONTH);
DECLARE month_end   DATE DEFAULT DATE_SUB(DATE_ADD(month_start, INTERVAL 1 MONTH), INTERVAL 1 DAY);
DECLARE sfx_from STRING DEFAULT FORMAT_DATE('%Y%m%d', prev_start);
DECLARE sfx_to   STRING DEFAULT FORMAT_DATE('%Y%m%d', DATE_ADD(month_end, INTERVAL 5 DAY));

WITH ev AS (
  SELECT 'send' AS e, time FROM `owox-bi-439508.braze_currents_data.push_notification_send_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
  UNION ALL SELECT 'bounce', time FROM `owox-bi-439508.braze_currents_data.push_notification_bounce_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
  UNION ALL SELECT 'open',   time FROM `owox-bi-439508.braze_currents_data.push_notification_open_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
),
agg AS (
  SELECT DATE_TRUNC(DATE(TIMESTAMP_SECONDS(time), 'Europe/London'), MONTH) AS mth,
    COUNTIF(e = 'send') AS sends, COUNTIF(e = 'bounce') AS bounced, COUNTIF(e = 'open') AS direct_opens
  FROM ev
  GROUP BY mth
  HAVING mth IN (month_start, prev_start)
)
SELECT mth AS month_start, sends, bounced, sends - bounced AS delivered, direct_opens,
  SAFE_DIVIDE(bounced, sends)                AS bounce_rate,
  SAFE_DIVIDE(direct_opens, sends - bounced) AS direct_open_rate
FROM agg
ORDER BY mth DESC;
