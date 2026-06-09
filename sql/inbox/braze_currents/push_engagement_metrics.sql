-- in-app pushes
-- Scheduled Query: Daily Push Engagement Metrics
--
-- BigQuery Scheduled Query Configuration:
--   - Schedule: Daily at 02:30 AM (to avoid conflicts with in-app query)
--   - Destination table: owox-bi-439508.braze_currents_data.push_engagement_metrics
--   - Write preference: WRITE_TRUNCATE
--   - Time partitioning: Day (on reporting_date field)
--
-- The query will automatically use DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY) as the run date

WITH push_events_union AS (
  -- Push Send
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    canvas_step_id,
    platform,
    TIMESTAMP_SECONDS(time) as time,
    'send' as event_type
  FROM `owox-bi-439508.braze_currents_data.push_notification_send_*`
  WHERE _TABLE_SUFFIX = FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY))

  UNION ALL

  -- Push Open (include today for delayed opens within attribution window)
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    canvas_step_id,
    platform,
    TIMESTAMP_SECONDS(time) as time,
    'open' as event_type
  FROM `owox-bi-439508.braze_currents_data.push_notification_open_*`
  WHERE _TABLE_SUFFIX >= FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY))
    AND _TABLE_SUFFIX <= FORMAT_DATE('%Y%m%d', CURRENT_DATE())

  UNION ALL

  -- Push Bounce
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    canvas_step_id,
    platform,
    TIMESTAMP_SECONDS(time) as time,
    'bounce' as event_type
  FROM `owox-bi-439508.braze_currents_data.push_notification_bounce_*`
  WHERE _TABLE_SUFFIX = FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY))
),

-- Reactivation events (need 4-hour lookahead window for same-day attribution)
reactivations AS (
  SELECT
    user_id,
    _data_date as reactivation_date,
    event_timestamp as reactivation_timestamp,
    days_inactive,
    trading_platform,
    dormancy_bucket
  FROM `owox-bi-439508.amplitude_sync.event_reactivated`
  WHERE _data_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY)
    AND _data_date <= CURRENT_DATE()
),

-- Revenue data with TIMESTAMP (not aggregated by date) for precise 4-hour attribution
revenue_data AS (
  SELECT
    user_id,
    event_timestamp,
    CAST((SELECT p.property_value FROM UNNEST(properties) p WHERE property_name = 'revenue') AS FLOAT64) AS revenue
  FROM `owox-bi-439508.CRM_Data.revenue_v2_2025*`
  WHERE DATE(event_timestamp) >= DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY)
    AND DATE(event_timestamp) <= CURRENT_DATE()
),

user_funnel AS (
  SELECT
    COALESCE(campaign_id, canvas_id) as message_id,
    CASE WHEN campaign_id IS NOT NULL THEN 'campaign' ELSE 'canvas' END as message_type,
    MAX(campaign_name) as campaign_name,
    MAX(canvas_name) as canvas_name,
    platform,
    user_id,
    MAX(external_user_id) as external_user_id,

    -- Core funnel events
    MAX(CASE WHEN event_type = 'send' THEN 1 ELSE 0 END) as sent,
    MAX(CASE WHEN event_type = 'open' THEN 1 ELSE 0 END) as opened,
    MAX(CASE WHEN event_type = 'bounce' THEN 1 ELSE 0 END) as bounced,

    -- Timing metrics
    MIN(CASE WHEN event_type = 'send' THEN time END) as send_time,
    MIN(CASE WHEN event_type = 'open' THEN time END) as first_open_time,

    -- Engagement depth (total events, not just first)
    COUNT(CASE WHEN event_type = 'open' THEN 1 END) as total_opens

  FROM push_events_union
  GROUP BY message_id, message_type, platform, user_id
),

-- Enrich user funnel with post-send metrics using PRECISE timestamp-based attribution
user_funnel_enriched AS (
  SELECT
    uf.*,

    -- ===== ATTRIBUTION BASED ON SEND (All users who were sent the push) =====
    -- Reactivation attribution (timestamp-based for precise 4-hour window)
    MAX(CASE
      WHEN uf.send_time IS NOT NULL
        AND r.reactivation_timestamp > uf.send_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.send_time, INTERVAL 4 HOUR)
      THEN 1
      ELSE 0
    END) as reactivated_after_send,

    MIN(CASE
      WHEN uf.send_time IS NOT NULL
        AND r.reactivation_timestamp > uf.send_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.send_time, INTERVAL 4 HOUR)
      THEN r.reactivation_date
    END) as first_reactivation_date_after_send,

    -- Revenue attribution (timestamp-based for precise 4-hour window)
    SUM(CASE
      WHEN uf.send_time IS NOT NULL
        AND rv.event_timestamp > uf.send_time
        AND rv.event_timestamp <= TIMESTAMP_ADD(uf.send_time, INTERVAL 4 HOUR)
      THEN rv.revenue
      ELSE 0
    END) as revenue_after_send,

    -- ===== ATTRIBUTION BASED ON OPEN =====
    -- Reactivation attribution (timestamp-based for precise 4-hour window)
    MAX(CASE
      WHEN uf.first_open_time IS NOT NULL
        AND r.reactivation_timestamp > uf.first_open_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.first_open_time, INTERVAL 4 HOUR)
      THEN 1
      ELSE 0
    END) as reactivated_after_open,

    MIN(CASE
      WHEN uf.first_open_time IS NOT NULL
        AND r.reactivation_timestamp > uf.first_open_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.first_open_time, INTERVAL 4 HOUR)
      THEN r.reactivation_date
    END) as first_reactivation_date_after_open,

    -- Revenue attribution (timestamp-based for precise 4-hour window)
    SUM(CASE
      WHEN uf.first_open_time IS NOT NULL
        AND rv.event_timestamp > uf.first_open_time
        AND rv.event_timestamp <= TIMESTAMP_ADD(uf.first_open_time, INTERVAL 4 HOUR)
      THEN rv.revenue
      ELSE 0
    END) as revenue_after_open

  FROM user_funnel uf
  LEFT JOIN reactivations r ON uf.external_user_id = r.user_id
  LEFT JOIN revenue_data rv ON uf.external_user_id = rv.user_id
  WHERE uf.external_user_id IS NOT NULL
  GROUP BY
    uf.message_id, uf.message_type, uf.campaign_name, uf.canvas_name, uf.platform,
    uf.user_id, uf.external_user_id,
    uf.sent, uf.opened, uf.bounced,
    uf.send_time, uf.first_open_time,
    uf.total_opens
)

SELECT
  DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY) as reporting_date,
  message_type,
  campaign_name,
  canvas_name,
  REGEXP_REPLACE(COALESCE(canvas_name, ''), r'^\d+_', '') AS cleaned_canvas_name,
  platform,

  -- ===== CORE FUNNEL METRICS (User-Level) =====
  COUNT(DISTINCT user_id) as users_sent,
  SUM(CASE WHEN bounced = 0 THEN 1 ELSE 0 END) as users_delivered,
  SUM(opened) as users_opened,
  SUM(bounced) as users_bounced,

  -- ===== POST-SEND CONVERSION METRICS (All sent users) =====
  SUM(reactivated_after_send) as users_reactivated_after_send,
  SUM(CASE WHEN reactivated_after_send = 1 THEN 1 ELSE 0 END) as users_with_trading_activity_after_send,
  SUM(revenue_after_send) as total_revenue_after_send,

  -- ===== POST-OPEN CONVERSION METRICS (Only users who opened) =====
  SUM(CASE WHEN opened = 1 THEN reactivated_after_open ELSE 0 END) as users_reactivated_after_open,
  SUM(CASE WHEN opened = 1 AND reactivated_after_open = 1 THEN 1 ELSE 0 END) as users_with_trading_activity_after_open,
  SUM(CASE WHEN opened = 1 THEN revenue_after_open ELSE 0 END) as total_revenue_after_open,

  -- ===== CONVERSION RATES =====
  SAFE_DIVIDE(
    SUM(CASE WHEN bounced = 0 THEN 1 ELSE 0 END),
    COUNT(DISTINCT user_id)
  ) as delivery_rate,

  SAFE_DIVIDE(
    SUM(opened),
    SUM(CASE WHEN bounced = 0 THEN 1 ELSE 0 END)
  ) as open_rate,

  SAFE_DIVIDE(
    SUM(opened),
    COUNT(DISTINCT user_id)
  ) as open_to_send_rate,

  SAFE_DIVIDE(SUM(bounced), COUNT(DISTINCT user_id)) as bounce_rate,

  -- ===== POST-SEND CONVERSION RATES (From all sent users) =====
  SAFE_DIVIDE(
    SUM(reactivated_after_send),
    COUNT(DISTINCT user_id)
  ) as reactivation_rate_from_send,
  SAFE_DIVIDE(
    SUM(revenue_after_send),
    COUNT(DISTINCT user_id)
  ) as avg_revenue_per_sent_user,

  -- ===== POST-OPEN CONVERSION RATES (From opened users only) =====
  SAFE_DIVIDE(
    SUM(CASE WHEN opened = 1 THEN reactivated_after_open ELSE 0 END),
    SUM(opened)
  ) as reactivation_rate_from_open,
  SAFE_DIVIDE(
    SUM(CASE WHEN opened = 1 THEN revenue_after_open ELSE 0 END),
    SUM(opened)
  ) as avg_revenue_per_opener,

  -- ===== ENGAGEMENT DEPTH =====
  SUM(total_opens) as total_open_events,
  SAFE_DIVIDE(SUM(total_opens), SUM(opened)) as avg_opens_per_opener,

  -- ===== TIMING METRICS =====
  AVG(CASE
    WHEN send_time IS NOT NULL
      AND first_open_time IS NOT NULL
      AND first_open_time >= send_time
    THEN TIMESTAMP_DIFF(first_open_time, send_time, MINUTE)
  END) as avg_minutes_to_open,

  -- ===== TIME-TO-OPEN DISTRIBUTION =====
  COUNTIF(
    first_open_time IS NOT NULL
    AND send_time IS NOT NULL
    AND TIMESTAMP_DIFF(first_open_time, send_time, MINUTE) <= 5
  ) as opens_within_5min,
  COUNTIF(
    first_open_time IS NOT NULL
    AND send_time IS NOT NULL
    AND TIMESTAMP_DIFF(first_open_time, send_time, MINUTE) <= 60
  ) as opens_within_1hour,
  COUNTIF(
    first_open_time IS NOT NULL
    AND send_time IS NOT NULL
    AND TIMESTAMP_DIFF(first_open_time, send_time, MINUTE) <= 1440
  ) as opens_within_24hours,

  -- ===== TIME-TO-CONVERSION DISTRIBUTION (4-hour window) =====
  COUNTIF(
    send_time IS NOT NULL
    AND first_reactivation_date_after_send IS NOT NULL
    AND TIMESTAMP_DIFF(
      TIMESTAMP(first_reactivation_date_after_send),
      send_time,
      MINUTE
    ) <= 15
  ) as reactivations_within_15min,
  COUNTIF(
    send_time IS NOT NULL
    AND first_reactivation_date_after_send IS NOT NULL
    AND TIMESTAMP_DIFF(
      TIMESTAMP(first_reactivation_date_after_send),
      send_time,
      MINUTE
    ) <= 60
  ) as reactivations_within_1hour,
  COUNTIF(
    send_time IS NOT NULL
    AND first_reactivation_date_after_send IS NOT NULL
    AND TIMESTAMP_DIFF(
      TIMESTAMP(first_reactivation_date_after_send),
      send_time,
      MINUTE
    ) <= 240
  ) as reactivations_within_4hours,

  -- ===== ENGAGEMENT QUALITY METRICS =====
  COUNTIF(total_opens > 1) as users_with_multiple_opens,

  -- ===== DATA QUALITY METRICS =====
  SUM(CASE
    WHEN send_time IS NOT NULL
      AND first_open_time IS NOT NULL
    THEN 1 ELSE 0
  END) as users_with_complete_timing_data,

  -- Timing anomalies (for monitoring)
  SUM(CASE
    WHEN first_open_time IS NOT NULL
      AND send_time IS NOT NULL
      AND first_open_time < send_time
    THEN 1 ELSE 0
  END) as opens_before_send_count

FROM user_funnel_enriched
WHERE sent = 1
GROUP BY message_type, campaign_name, canvas_name, cleaned_canvas_name, platform;
