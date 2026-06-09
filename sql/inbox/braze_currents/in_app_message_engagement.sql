-- in-app messages
WITH in_app_events_union AS (
    -- In-App Message Impression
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
      'impression' as event_type
    FROM `owox-bi-439508.braze_currents_data.in_app_message_impression_*`
    WHERE _TABLE_SUFFIX = FORMAT_DATE('%Y%m%d', DATE_SUB(current_date(), INTERVAL 1 DAY))

    UNION ALL

    -- In-App Message Click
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
      'click' as event_type
    FROM `owox-bi-439508.braze_currents_data.in_app_message_click_*`
    WHERE _TABLE_SUFFIX = FORMAT_DATE('%Y%m%d', DATE_SUB(current_date(), INTERVAL 1 DAY))
  ),

  -- Reactivation events (same-day attribution)
  reactivations AS (
    SELECT
      user_id,
      _data_date as reactivation_date,
      event_timestamp as reactivation_timestamp,
      days_inactive,
      trading_platform,
      dormancy_bucket
    FROM `owox-bi-439508.amplitude_sync.event_reactivated`
    WHERE _data_date = DATE_SUB(current_date(), INTERVAL 1 DAY)
  ),

  -- Revenue data (same-day attribution)
  revenue_data AS (
    SELECT
      user_id,
      DATE(event_timestamp) as revenue_date,
      SUM(CAST((SELECT p.property_value FROM UNNEST(properties) p WHERE property_name = 'revenue') AS FLOAT64)) AS daily_revenue
    FROM `owox-bi-439508.CRM_Data.revenue_v2_2025*`
    WHERE DATE(event_timestamp) = DATE_SUB(current_date(), INTERVAL 1 DAY)
    GROUP BY user_id, revenue_date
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
      MAX(CASE WHEN event_type = 'impression' THEN 1 ELSE 0 END) as impressed,
      MAX(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) as clicked,

      -- Timing metrics
      MIN(CASE WHEN event_type = 'impression' THEN time END) as first_impression_time,
      MIN(CASE WHEN event_type = 'click' THEN time END) as first_click_time,

      -- Engagement depth (total events, not just first)
      COUNT(CASE WHEN event_type = 'impression' THEN 1 END) as total_impressions,
      COUNT(CASE WHEN event_type = 'click' THEN 1 END) as total_clicks

    FROM in_app_events_union
    GROUP BY message_id, message_type, platform, user_id
  ),

  -- Enrich user funnel with post-impression/click metrics
  user_funnel_enriched AS (
    SELECT
      uf.*,

      -- ===== ATTRIBUTION BASED ON IMPRESSION (same-day) =====
      MAX(CASE
        WHEN uf.first_impression_time IS NOT NULL
          AND r.reactivation_date = DATE(uf.first_impression_time)
        THEN 1
        ELSE 0
      END) as reactivated_after_impression,

      MIN(CASE
        WHEN uf.first_impression_time IS NOT NULL
          AND r.reactivation_date = DATE(uf.first_impression_time)
        THEN r.reactivation_timestamp
      END) as first_reactivation_timestamp_after_impression,

      SUM(CASE
        WHEN uf.first_impression_time IS NOT NULL
          AND rv.revenue_date = DATE(uf.first_impression_time)
        THEN rv.daily_revenue
        ELSE 0
      END) as revenue_after_impression,

      -- ===== ATTRIBUTION BASED ON CLICK (same-day) =====
      MAX(CASE
        WHEN uf.first_click_time IS NOT NULL
          AND r.reactivation_date = DATE(uf.first_click_time)
        THEN 1
        ELSE 0
      END) as reactivated_after_click,

      MIN(CASE
        WHEN uf.first_click_time IS NOT NULL
          AND r.reactivation_date = DATE(uf.first_click_time)
        THEN r.reactivation_timestamp
      END) as first_reactivation_timestamp_after_click,

      SUM(CASE
        WHEN uf.first_click_time IS NOT NULL
          AND rv.revenue_date = DATE(uf.first_click_time)
        THEN rv.daily_revenue
        ELSE 0
      END) as revenue_after_click

    FROM user_funnel uf
    LEFT JOIN reactivations r ON uf.external_user_id = r.user_id
    LEFT JOIN revenue_data rv ON uf.external_user_id = rv.user_id
    WHERE uf.external_user_id IS NOT NULL
    GROUP BY
      uf.message_id, uf.message_type, uf.campaign_name, uf.canvas_name, uf.platform,
      uf.user_id, uf.external_user_id,
      uf.impressed, uf.clicked,
      uf.first_impression_time, uf.first_click_time,
      uf.total_impressions, uf.total_clicks
  )

  SELECT
    DATE_SUB(current_date(), INTERVAL 1 DAY) as reporting_date,
    message_type,
    campaign_name,
    canvas_name,
    REGEXP_REPLACE(COALESCE(canvas_name, ''), r'^\d+_', '') AS cleaned_canvas_name,
    platform,

    -- ===== CORE FUNNEL METRICS (User-Level) =====
    COUNT(DISTINCT user_id) as users_impressed,
    SUM(clicked) as users_clicked,

    -- ===== POST-IMPRESSION CONVERSION METRICS (All impressed users) =====
    SUM(reactivated_after_impression) as users_reactivated_after_impression,
    SUM(CASE WHEN reactivated_after_impression = 1 THEN 1 ELSE 0 END) as users_with_trading_activity_after_impression,
    SUM(revenue_after_impression) as total_revenue_after_impression,

    -- ===== POST-CLICK CONVERSION METRICS (Only users who clicked) =====
    SUM(CASE WHEN clicked = 1 THEN reactivated_after_click ELSE 0 END) as users_reactivated_after_click,
    SUM(CASE WHEN clicked = 1 AND reactivated_after_click = 1 THEN 1 ELSE 0 END) as users_with_trading_activity_after_click,
    SUM(CASE WHEN clicked = 1 THEN revenue_after_click ELSE 0 END) as total_revenue_after_click,

    -- ===== CONVERSION RATES =====
    SAFE_DIVIDE(SUM(clicked), COUNT(DISTINCT user_id)) as click_through_rate,

    -- ===== POST-IMPRESSION CONVERSION RATES (From all impressed users) =====
    SAFE_DIVIDE(
      SUM(reactivated_after_impression),
      COUNT(DISTINCT user_id)
    ) as reactivation_rate_from_impression,
    SAFE_DIVIDE(
      SUM(revenue_after_impression),
      COUNT(DISTINCT user_id)
    ) as avg_revenue_per_impressed_user,

    -- ===== POST-CLICK CONVERSION RATES (From clicked users only) =====
    SAFE_DIVIDE(
      SUM(CASE WHEN clicked = 1 THEN reactivated_after_click ELSE 0 END),
      SUM(clicked)
    ) as reactivation_rate_from_click,
    SAFE_DIVIDE(
      SUM(CASE WHEN clicked = 1 THEN revenue_after_click ELSE 0 END),
      SUM(clicked)
    ) as avg_revenue_per_clicker,

    -- ===== ENGAGEMENT DEPTH =====
    SUM(total_impressions) as total_impression_events,
    SUM(total_clicks) as total_click_events,
    SAFE_DIVIDE(SUM(total_impressions), COUNT(DISTINCT user_id)) as avg_impressions_per_user,
    SAFE_DIVIDE(SUM(total_clicks), SUM(clicked)) as avg_clicks_per_clicker,

    -- ===== TIMING METRICS =====
    AVG(CASE
      WHEN first_impression_time IS NOT NULL
        AND first_click_time IS NOT NULL
        AND first_click_time >= first_impression_time
      THEN TIMESTAMP_DIFF(first_click_time, first_impression_time, SECOND)
    END) as avg_seconds_to_click,

    -- ===== TIME-TO-CLICK DISTRIBUTION =====
    COUNTIF(
      first_click_time IS NOT NULL
      AND first_impression_time IS NOT NULL
      AND TIMESTAMP_DIFF(first_click_time, first_impression_time, SECOND) <= 5
    ) as clicks_within_5sec,
    COUNTIF(
      first_click_time IS NOT NULL
      AND first_impression_time IS NOT NULL
      AND TIMESTAMP_DIFF(first_click_time, first_impression_time, SECOND) <= 30
    ) as clicks_within_30sec,
    COUNTIF(
      first_click_time IS NOT NULL
      AND first_impression_time IS NOT NULL
      AND TIMESTAMP_DIFF(first_click_time, first_impression_time, SECOND) <= 60
    ) as clicks_within_1min,

    -- ===== TIME-TO-REACTIVATION DISTRIBUTION (same-day) =====
    COUNTIF(
      first_impression_time IS NOT NULL
      AND first_reactivation_timestamp_after_impression IS NOT NULL
      AND TIMESTAMP_DIFF(
        first_reactivation_timestamp_after_impression,
        first_impression_time,
        MINUTE
      ) <= 15
    ) as reactivations_within_15min,
    COUNTIF(
      first_impression_time IS NOT NULL
      AND first_reactivation_timestamp_after_impression IS NOT NULL
      AND TIMESTAMP_DIFF(
        first_reactivation_timestamp_after_impression,
        first_impression_time,
        MINUTE
      ) <= 60
    ) as reactivations_within_1hour,
    COUNTIF(
      first_impression_time IS NOT NULL
      AND first_reactivation_timestamp_after_impression IS NOT NULL
      AND TIMESTAMP_DIFF(
        first_reactivation_timestamp_after_impression,
        first_impression_time,
        MINUTE
      ) <= 240
    ) as reactivations_within_4hours,

    -- ===== ENGAGEMENT QUALITY METRICS =====
    COUNTIF(total_impressions > 1) as users_with_multiple_impressions,
    COUNTIF(clicked = 1 AND total_impressions = 1) as users_clicked_first_impression,

    -- ===== DATA QUALITY METRICS =====
    SUM(CASE
      WHEN first_impression_time IS NOT NULL
        AND first_click_time IS NOT NULL
      THEN 1 ELSE 0
    END) as users_with_complete_timing_data,

    -- Timing anomalies (for monitoring)
    SUM(CASE
      WHEN first_click_time IS NOT NULL
        AND first_impression_time IS NOT NULL
        AND first_click_time < first_impression_time
      THEN 1 ELSE 0
    END) as clicks_before_impression_count,

    -- ===== METADATA =====
    CURRENT_TIMESTAMP() as processed_at,
    'same_day_attribution' as attribution_window

  FROM user_funnel_enriched
  WHERE impressed = 1
  GROUP BY message_type, campaign_name, canvas_name, cleaned_canvas_name, platform,
