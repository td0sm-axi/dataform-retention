-- push_targets_monthly.sql — Braze canvases/campaigns that sent push in month M and M-1, with Currents
-- counts per id x platform. Two uses in the retention-monthly-report skills:
--   1. the id list the Braze MCP pull iterates over (02-braze-push-monthly), and
--   2. the per-id cross-check of the Braze MCP numbers against Currents.
-- Days use Europe/London; the shard window runs 5 days past month end (late shards), like sql/reports/monthly/*.
DECLARE month_start DATE DEFAULT DATE '2026-10-01';
DECLARE prev_start  DATE DEFAULT DATE_SUB(month_start, INTERVAL 1 MONTH);
DECLARE month_end   DATE DEFAULT DATE_SUB(DATE_ADD(month_start, INTERVAL 1 MONTH), INTERVAL 1 DAY);
DECLARE sfx_from STRING DEFAULT FORMAT_DATE('%Y%m%d', prev_start);
DECLARE sfx_to   STRING DEFAULT FORMAT_DATE('%Y%m%d', DATE_ADD(month_end, INTERVAL 5 DAY));

WITH ev AS (
  SELECT 'send' AS e, canvas_id, canvas_name, campaign_id, campaign_name, LOWER(platform) AS platform, time
  FROM `owox-bi-439508.braze_currents_data.push_notification_send_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
  UNION ALL SELECT 'bounce', canvas_id, canvas_name, campaign_id, campaign_name, LOWER(platform), time
  FROM `owox-bi-439508.braze_currents_data.push_notification_bounce_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
  UNION ALL SELECT 'open', canvas_id, canvas_name, campaign_id, campaign_name, LOWER(platform), time
  FROM `owox-bi-439508.braze_currents_data.push_notification_open_*` WHERE _TABLE_SUFFIX BETWEEN sfx_from AND sfx_to
),
d AS (
  SELECT *, DATE_TRUNC(DATE(TIMESTAMP_SECONDS(time), 'Europe/London'), MONTH) AS mth,
    IF(canvas_id IS NOT NULL, 'canvas', 'campaign') AS kind,
    COALESCE(canvas_id, campaign_id)                AS msg_id
  FROM ev
)
SELECT
  mth AS month_start, kind, msg_id AS id,
  ANY_VALUE(COALESCE(canvas_name, campaign_name)) AS name,
  platform,
  COUNTIF(e = 'send')   AS sends,
  COUNTIF(e = 'bounce') AS bounces,
  COUNTIF(e = 'open')   AS direct_opens
FROM d
WHERE mth IN (month_start, prev_start)
GROUP BY mth, kind, msg_id, platform
ORDER BY mth DESC, sends DESC;
