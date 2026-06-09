-- email campaigns
WITH email_events_union AS (
  -- Email Send
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    TIMESTAMP_SECONDS(time) as time,
    'send' as event_type,
    CAST(NULL AS BOOL) as machine_open
  FROM `owox-bi-439508.braze_currents_data.email_send_*`
  WHERE DATE(TIMESTAMP_SECONDS(time)) >= '2025-11-13'
    AND DATE(TIMESTAMP_SECONDS(time)) < CURRENT_DATE()

  UNION ALL

  -- Email Delivery
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    TIMESTAMP_SECONDS(time) as time,
    'delivery' as event_type,
    CAST(NULL AS BOOL) as machine_open
  FROM `owox-bi-439508.braze_currents_data.email_delivery_*`
  WHERE DATE(TIMESTAMP_SECONDS(time)) >= '2025-11-13'
    AND DATE(TIMESTAMP_SECONDS(time)) < CURRENT_DATE()

  UNION ALL

  -- Email Open (with machine_open flag - cast to BOOL to handle string/bool inconsistency)
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    TIMESTAMP_SECONDS(time) as time,
    'open' as event_type,
    CASE
      WHEN CAST(machine_open AS STRING) = 'true' THEN TRUE
      WHEN CAST(machine_open AS STRING) = 'false' THEN FALSE
      ELSE NULL
    END as machine_open
  FROM `owox-bi-439508.braze_currents_data.email_open_*`
  WHERE DATE(TIMESTAMP_SECONDS(time)) >= '2025-11-13'
    AND DATE(TIMESTAMP_SECONDS(time)) <= CURRENT_DATE()

  UNION ALL

  -- Email Click
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    TIMESTAMP_SECONDS(time) as time,
    'click' as event_type,
    CAST(NULL AS BOOL) as machine_open
  FROM `owox-bi-439508.braze_currents_data.email_click_*`
  WHERE DATE(TIMESTAMP_SECONDS(time)) >= '2025-11-13'
    AND DATE(TIMESTAMP_SECONDS(time)) <= CURRENT_DATE()

  UNION ALL

  -- Email Bounce (Hard Bounce)
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    TIMESTAMP_SECONDS(time) as time,
    'bounce' as event_type,
    CAST(NULL AS BOOL) as machine_open
  FROM `owox-bi-439508.braze_currents_data.email_bounce_*`
  WHERE DATE(TIMESTAMP_SECONDS(time)) >= '2025-11-13'
    AND DATE(TIMESTAMP_SECONDS(time)) < CURRENT_DATE()

  UNION ALL

  -- Email Soft Bounce
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    TIMESTAMP_SECONDS(time) as time,
    'soft_bounce' as event_type,
    CAST(NULL AS BOOL) as machine_open
  FROM `owox-bi-439508.braze_currents_data.email_soft_bounce_*`
  WHERE DATE(TIMESTAMP_SECONDS(time)) >= '2025-11-13'
    AND DATE(TIMESTAMP_SECONDS(time)) < CURRENT_DATE()

  UNION ALL

  -- Email Deferral
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    TIMESTAMP_SECONDS(time) as time,
    'deferral' as event_type,
    CAST(NULL AS BOOL) as machine_open
  FROM `owox-bi-439508.braze_currents_data.email_deferral_*`
  WHERE DATE(TIMESTAMP_SECONDS(time)) >= '2025-11-13'
    AND DATE(TIMESTAMP_SECONDS(time)) < CURRENT_DATE()

  UNION ALL

  -- Email Mark As Spam
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    TIMESTAMP_SECONDS(time) as time,
    'spam' as event_type,
    CAST(NULL AS BOOL) as machine_open
  FROM `owox-bi-439508.braze_currents_data.email_mark_as_spam_*`
  WHERE DATE(TIMESTAMP_SECONDS(time)) >= '2025-11-13'
    AND DATE(TIMESTAMP_SECONDS(time)) <= CURRENT_DATE()

  UNION ALL

  -- Email Unsubscribe
  SELECT
    user_id,
    external_user_id,
    campaign_id,
    canvas_id,
    campaign_name,
    canvas_name,
    TIMESTAMP_SECONDS(time) as time,
    'unsubscribe' as event_type,
    CAST(NULL AS BOOL) as machine_open
  FROM `owox-bi-439508.braze_currents_data.email_unsubscribe_*`
  WHERE DATE(TIMESTAMP_SECONDS(time)) >= '2025-11-13'
    AND DATE(TIMESTAMP_SECONDS(time)) <= CURRENT_DATE()
),

-- Reactivation events
reactivations AS (
  SELECT
    user_id,
    _data_date as reactivation_date,
    event_timestamp as reactivation_timestamp,
    days_inactive,
    trading_platform,
    dormancy_bucket
  FROM `owox-bi-439508.amplitude_sync.event_reactivated`
  WHERE _data_date >= '2025-11-13'
),

-- Revenue data aggregated by user and date
revenue_data AS (
  SELECT
    user_id,
    DATE(event_timestamp) as revenue_date,
    SUM(CAST((SELECT p.property_value FROM UNNEST(properties) p WHERE property_name = 'revenue') AS FLOAT64)) AS daily_revenue
  FROM `owox-bi-439508.CRM_Data.revenue_v2_2025*`
  WHERE DATE(event_timestamp) >= '2025-11-13'
  GROUP BY user_id, revenue_date
),

-- Trading activity data (active users by date)
trading_activity AS (
  SELECT
    user_id,
    date as activity_date
  FROM `owox-bi-439508.CRM_Data.active_users_v2_2025*`
  WHERE activity = TRUE
    AND date >= '2025-11-13'
),

user_funnel AS (
  SELECT
    COALESCE(campaign_id, canvas_id) as message_id,
    CASE WHEN campaign_id IS NOT NULL THEN 'campaign' ELSE 'canvas' END as message_type,
    MAX(campaign_name) as campaign_name,
    MAX(canvas_name) as canvas_name,
    user_id,
    MAX(external_user_id) as external_user_id,

    -- Core funnel events
    MAX(CASE WHEN event_type = 'send' THEN 1 ELSE 0 END) as sent,
    MAX(CASE WHEN event_type = 'delivery' THEN 1 ELSE 0 END) as delivered,

    -- Total opens (any type)
    MAX(CASE WHEN event_type = 'open' THEN 1 ELSE 0 END) as opened,

    -- Human opens only (machine_open IS NULL or FALSE)
    MAX(CASE
      WHEN event_type = 'open' AND COALESCE(machine_open, FALSE) = FALSE
      THEN 1 ELSE 0
    END) as human_opened,

    -- Machine opens only (machine_open IS TRUE)
    MAX(CASE
      WHEN event_type = 'open' AND machine_open = TRUE
      THEN 1 ELSE 0
    END) as machine_opened,

    MAX(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) as clicked,

    -- Failure/negative events
    MAX(CASE WHEN event_type = 'bounce' THEN 1 ELSE 0 END) as hard_bounced,
    MAX(CASE WHEN event_type = 'soft_bounce' THEN 1 ELSE 0 END) as soft_bounced,
    MAX(CASE WHEN event_type = 'deferral' THEN 1 ELSE 0 END) as deferred,
    MAX(CASE WHEN event_type = 'spam' THEN 1 ELSE 0 END) as marked_spam,
    MAX(CASE WHEN event_type = 'unsubscribe' THEN 1 ELSE 0 END) as unsubscribed,

    -- Timing metrics
    MIN(CASE WHEN event_type = 'send' THEN time END) as send_time,
    MIN(CASE WHEN event_type = 'delivery' THEN time END) as delivery_time,

    -- First open (any type) - for backward compatibility and total open attribution
    MIN(CASE WHEN event_type = 'open' THEN time END) as first_open_time,

    -- First HUMAN open - most accurate for engagement timing
    MIN(CASE
      WHEN event_type = 'open' AND COALESCE(machine_open, FALSE) = FALSE
      THEN time
    END) as first_human_open_time,

    -- First machine open - for analysis
    MIN(CASE
      WHEN event_type = 'open' AND machine_open = TRUE
      THEN time
    END) as first_machine_open_time,

    MIN(CASE WHEN event_type = 'click' THEN time END) as first_click_time,

    -- Engagement depth (total events, not just first)
    COUNT(CASE WHEN event_type = 'open' THEN 1 END) as total_opens,
    COUNT(CASE WHEN event_type = 'open' AND COALESCE(machine_open, FALSE) = FALSE THEN 1 END) as total_human_opens,
    COUNT(CASE WHEN event_type = 'open' AND machine_open = TRUE THEN 1 END) as total_machine_opens,
    COUNT(CASE WHEN event_type = 'click' THEN 1 END) as total_clicks

  FROM email_events_union
  GROUP BY message_id, message_type, user_id
),

-- Enrich user funnel with post-send and post-open metrics
user_funnel_enriched AS (
  SELECT
    uf.*,

    -- ===== ATTRIBUTION BASED ON SEND (All users who were sent the email) =====
    MAX(CASE
      WHEN uf.send_time IS NOT NULL
        AND r.reactivation_timestamp > uf.send_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.send_time, INTERVAL 2 DAY)
      THEN 1
      ELSE 0
    END) as reactivated_after_send,

    MIN(CASE
      WHEN uf.send_time IS NOT NULL
        AND r.reactivation_timestamp > uf.send_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.send_time, INTERVAL 2 DAY)
      THEN r.reactivation_date
    END) as first_reactivation_date_after_send,

    SUM(CASE
      WHEN uf.send_time IS NOT NULL
        AND rv.revenue_date >= DATE(uf.send_time)
        AND rv.revenue_date <= DATE(TIMESTAMP_ADD(uf.send_time, INTERVAL 2 DAY))
      THEN rv.daily_revenue
      ELSE 0
    END) as revenue_after_send,

    -- Count distinct days with trading activity after send
    COUNT(DISTINCT CASE
      WHEN uf.send_time IS NOT NULL
        AND ta.activity_date >= DATE(uf.send_time)
        AND ta.activity_date <= DATE(TIMESTAMP_ADD(uf.send_time, INTERVAL 2 DAY))
      THEN ta.activity_date
    END) as active_days_after_send,

    -- Binary flag: did user have any trading activity after send
    MAX(CASE
      WHEN uf.send_time IS NOT NULL
        AND ta.activity_date >= DATE(uf.send_time)
        AND ta.activity_date <= DATE(TIMESTAMP_ADD(uf.send_time, INTERVAL 2 DAY))
      THEN 1
      ELSE 0
    END) as had_trading_activity_after_send,

    -- ===== ATTRIBUTION BASED ON ANY OPEN (Total Opens) =====
    MAX(CASE
      WHEN uf.first_open_time IS NOT NULL
        AND r.reactivation_timestamp > uf.first_open_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.first_open_time, INTERVAL 2 DAY)
      THEN 1
      ELSE 0
    END) as reactivated_after_any_open,

    MIN(CASE
      WHEN uf.first_open_time IS NOT NULL
        AND r.reactivation_timestamp > uf.first_open_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.first_open_time, INTERVAL 2 DAY)
      THEN r.reactivation_date
    END) as first_reactivation_date_after_any_open,

    SUM(CASE
      WHEN uf.first_open_time IS NOT NULL
        AND rv.revenue_date >= DATE(uf.first_open_time)
        AND rv.revenue_date <= DATE(TIMESTAMP_ADD(uf.first_open_time, INTERVAL 2 DAY))
      THEN rv.daily_revenue
      ELSE 0
    END) as revenue_after_any_open,

    -- Count distinct days with trading activity after any open
    COUNT(DISTINCT CASE
      WHEN uf.first_open_time IS NOT NULL
        AND ta.activity_date >= DATE(uf.first_open_time)
        AND ta.activity_date <= DATE(TIMESTAMP_ADD(uf.first_open_time, INTERVAL 2 DAY))
      THEN ta.activity_date
    END) as active_days_after_any_open,

    -- Binary flag: did user have any trading activity after any open
    MAX(CASE
      WHEN uf.first_open_time IS NOT NULL
        AND ta.activity_date >= DATE(uf.first_open_time)
        AND ta.activity_date <= DATE(TIMESTAMP_ADD(uf.first_open_time, INTERVAL 2 DAY))
      THEN 1
      ELSE 0
    END) as had_trading_activity_after_any_open,

    -- ===== ATTRIBUTION BASED ON HUMAN OPEN ONLY =====
    MAX(CASE
      WHEN uf.first_human_open_time IS NOT NULL
        AND r.reactivation_timestamp > uf.first_human_open_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.first_human_open_time, INTERVAL 2 DAY)
      THEN 1
      ELSE 0
    END) as reactivated_after_human_open,

    MIN(CASE
      WHEN uf.first_human_open_time IS NOT NULL
        AND r.reactivation_timestamp > uf.first_human_open_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.first_human_open_time, INTERVAL 2 DAY)
      THEN r.reactivation_date
    END) as first_reactivation_date_after_human_open,

    -- Days inactive at reactivation (based on human open)
    MIN(CASE
      WHEN uf.first_human_open_time IS NOT NULL
        AND r.reactivation_timestamp > uf.first_human_open_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.first_human_open_time, INTERVAL 2 DAY)
      THEN r.days_inactive
    END) as days_inactive_at_reactivation,

    -- Trading platform used (based on human open)
    MAX(CASE
      WHEN uf.first_human_open_time IS NOT NULL
        AND r.reactivation_timestamp > uf.first_human_open_time
        AND r.reactivation_timestamp <= TIMESTAMP_ADD(uf.first_human_open_time, INTERVAL 2 DAY)
      THEN r.trading_platform
    END) as reactivation_trading_platform,

    SUM(CASE
      WHEN uf.first_human_open_time IS NOT NULL
        AND rv.revenue_date >= DATE(uf.first_human_open_time)
        AND rv.revenue_date <= DATE(TIMESTAMP_ADD(uf.first_human_open_time, INTERVAL 2 DAY))
      THEN rv.daily_revenue
      ELSE 0
    END) as revenue_after_human_open,

    -- Count distinct days with trading activity after human open
    COUNT(DISTINCT CASE
      WHEN uf.first_human_open_time IS NOT NULL
        AND ta.activity_date >= DATE(uf.first_human_open_time)
        AND ta.activity_date <= DATE(TIMESTAMP_ADD(uf.first_human_open_time, INTERVAL 2 DAY))
      THEN ta.activity_date
    END) as active_days_after_human_open,

    -- Binary flag: did user have any trading activity after human open
    MAX(CASE
      WHEN uf.first_human_open_time IS NOT NULL
        AND ta.activity_date >= DATE(uf.first_human_open_time)
        AND ta.activity_date <= DATE(TIMESTAMP_ADD(uf.first_human_open_time, INTERVAL 2 DAY))
      THEN 1
      ELSE 0
    END) as had_trading_activity_after_human_open

  FROM user_funnel uf
  LEFT JOIN reactivations r ON uf.external_user_id = r.user_id
  LEFT JOIN revenue_data rv ON uf.external_user_id = rv.user_id
  LEFT JOIN trading_activity ta ON uf.external_user_id = ta.user_id
  WHERE uf.external_user_id IS NOT NULL
  GROUP BY
    uf.message_id, uf.message_type, uf.campaign_name, uf.canvas_name, uf.user_id, uf.external_user_id,
    uf.sent, uf.delivered, uf.opened, uf.human_opened, uf.machine_opened, uf.clicked,
    uf.hard_bounced, uf.soft_bounced, uf.deferred, uf.marked_spam, uf.unsubscribed,
    uf.send_time, uf.delivery_time, uf.first_open_time, uf.first_human_open_time,
    uf.first_machine_open_time, uf.first_click_time,
    uf.total_opens, uf.total_human_opens, uf.total_machine_opens, uf.total_clicks
)

SELECT
  DATE(send_time) as reporting_date,
  message_type,
  campaign_name,
  canvas_name,
  REGEXP_REPLACE(canvas_name, r'^\d+_', '') AS cleaned_canvas_name,

  -- ===== CORE FUNNEL METRICS (User-Level) =====
  COUNT(DISTINCT user_id) as users_sent,
  SUM(delivered) as users_delivered,

  -- Total opens (any type - for comparison with historical data)
  SUM(opened) as users_opened_total,

  -- Human opens (most accurate engagement metric)
  SUM(human_opened) as users_opened_human,

  -- Machine opens (for analysis/filtering)
  SUM(machine_opened) as users_opened_machine,

  SUM(clicked) as users_clicked,

  -- ===== FAILURE METRICS =====
  SUM(hard_bounced) as users_hard_bounced,
  SUM(soft_bounced) as users_soft_bounced,
  SUM(deferred) as users_deferred,
  SUM(marked_spam) as users_marked_spam,
  SUM(unsubscribed) as users_unsubscribed,

  -- ===== POST-SEND CONVERSION METRICS (All sent users, regardless of open) =====
  SUM(reactivated_after_send) as users_reactivated_after_send,
  SUM(CASE WHEN reactivated_after_send = 1 THEN 1 ELSE 0 END) as users_with_reactivation_after_send,
  SUM(revenue_after_send) as total_revenue_after_send,
  SUM(had_trading_activity_after_send) as users_with_trading_activity_after_send,
  SUM(active_days_after_send) as total_active_days_after_send,

  -- ===== POST-OPEN CONVERSION METRICS - TOTAL OPENS (Any open type) =====
  SUM(CASE WHEN opened = 1 THEN reactivated_after_any_open ELSE 0 END) as users_reactivated_after_any_open,
  SUM(CASE WHEN opened = 1 AND reactivated_after_any_open = 1 THEN 1 ELSE 0 END) as users_with_reactivation_after_any_open,
  SUM(CASE WHEN opened = 1 THEN revenue_after_any_open ELSE 0 END) as total_revenue_after_any_open,
  SUM(CASE WHEN opened = 1 THEN had_trading_activity_after_any_open ELSE 0 END) as users_with_trading_activity_after_any_open,
  SUM(CASE WHEN opened = 1 THEN active_days_after_any_open ELSE 0 END) as total_active_days_after_any_open,

  -- ===== POST-OPEN CONVERSION METRICS - HUMAN OPENS ONLY =====
  SUM(CASE WHEN human_opened = 1 THEN reactivated_after_human_open ELSE 0 END) as users_reactivated_after_human_open,
  SUM(CASE WHEN human_opened = 1 AND reactivated_after_human_open = 1 THEN 1 ELSE 0 END) as users_with_reactivation_after_human_open,
  SUM(CASE WHEN human_opened = 1 THEN revenue_after_human_open ELSE 0 END) as total_revenue_after_human_open,
  SUM(CASE WHEN human_opened = 1 THEN had_trading_activity_after_human_open ELSE 0 END) as users_with_trading_activity_after_human_open,
  SUM(CASE WHEN human_opened = 1 THEN active_days_after_human_open ELSE 0 END) as total_active_days_after_human_open,

  -- ===== CONVERSION RATES =====
  SAFE_DIVIDE(SUM(delivered), COUNT(DISTINCT user_id)) as delivery_rate,

  -- Open rates: both total and human-only
  SAFE_DIVIDE(SUM(opened), SUM(delivered)) as open_rate_total,
  SAFE_DIVIDE(SUM(human_opened), SUM(delivered)) as open_rate_human,

  -- Click rates
  SAFE_DIVIDE(SUM(clicked), SUM(opened)) as click_through_rate_from_any_opens,
  SAFE_DIVIDE(SUM(clicked), SUM(human_opened)) as click_through_rate_from_human_opens,
  SAFE_DIVIDE(SUM(clicked), SUM(delivered)) as click_to_delivery_rate,

  -- ===== POST-SEND CONVERSION RATES (From all sent users) =====
  SAFE_DIVIDE(
    SUM(reactivated_after_send),
    COUNT(DISTINCT user_id)
  ) as reactivation_rate_from_send,
  SAFE_DIVIDE(
    SUM(revenue_after_send),
    COUNT(DISTINCT user_id)
  ) as avg_revenue_per_sent_user,
  SAFE_DIVIDE(
    SUM(had_trading_activity_after_send),
    COUNT(DISTINCT user_id)
  ) as trading_activity_rate_from_send,
  SAFE_DIVIDE(
    SUM(active_days_after_send),
    SUM(had_trading_activity_after_send)
  ) as avg_active_days_per_trader_from_send,

  -- ===== POST-OPEN CONVERSION RATES - FROM ANY OPENS =====
  SAFE_DIVIDE(
    SUM(CASE WHEN opened = 1 THEN reactivated_after_any_open ELSE 0 END),
    SUM(opened)
  ) as reactivation_rate_from_any_opens,
  SAFE_DIVIDE(
    SUM(CASE WHEN opened = 1 THEN revenue_after_any_open ELSE 0 END),
    SUM(opened)
  ) as avg_revenue_per_any_opener,
  SAFE_DIVIDE(
    SUM(CASE WHEN opened = 1 THEN had_trading_activity_after_any_open ELSE 0 END),
    SUM(opened)
  ) as trading_activity_rate_from_any_opens,
  SAFE_DIVIDE(
    SUM(CASE WHEN opened = 1 THEN active_days_after_any_open ELSE 0 END),
    SUM(CASE WHEN opened = 1 THEN had_trading_activity_after_any_open ELSE 0 END)
  ) as avg_active_days_per_trader_from_any_opens,

  -- ===== POST-OPEN CONVERSION RATES - FROM HUMAN OPENS =====
  SAFE_DIVIDE(
    SUM(CASE WHEN human_opened = 1 THEN reactivated_after_human_open ELSE 0 END),
    SUM(human_opened)
  ) as reactivation_rate_from_human_opens,
  SAFE_DIVIDE(
    SUM(CASE WHEN human_opened = 1 THEN revenue_after_human_open ELSE 0 END),
    SUM(human_opened)
  ) as avg_revenue_per_human_opener,
  SAFE_DIVIDE(
    SUM(CASE WHEN human_opened = 1 THEN had_trading_activity_after_human_open ELSE 0 END),
    SUM(human_opened)
  ) as trading_activity_rate_from_human_opens,
  SAFE_DIVIDE(
    SUM(CASE WHEN human_opened = 1 THEN active_days_after_human_open ELSE 0 END),
    SUM(CASE WHEN human_opened = 1 THEN had_trading_activity_after_human_open ELSE 0 END)
  ) as avg_active_days_per_trader_from_human_opens,

  -- ===== NEGATIVE RATES =====
  SAFE_DIVIDE(SUM(hard_bounced), COUNT(DISTINCT user_id)) as hard_bounce_rate,
  SAFE_DIVIDE(SUM(soft_bounced), COUNT(DISTINCT user_id)) as soft_bounce_rate,
  SAFE_DIVIDE(SUM(marked_spam), SUM(delivered)) as spam_complaint_rate,
  SAFE_DIVIDE(SUM(unsubscribed), SUM(delivered)) as unsubscribe_rate,

  -- ===== ENGAGEMENT DEPTH (Aggregated) =====
  SUM(total_opens) as total_open_events,
  SUM(total_human_opens) as total_human_open_events,
  SUM(total_machine_opens) as total_machine_open_events,
  SUM(total_clicks) as total_click_events,

  SAFE_DIVIDE(SUM(total_opens), SUM(opened)) as avg_opens_per_opener,
  SAFE_DIVIDE(SUM(total_human_opens), SUM(human_opened)) as avg_human_opens_per_human_opener,
  SAFE_DIVIDE(SUM(total_clicks), SUM(clicked)) as avg_clicks_per_clicker,

  -- Machine open penetration (what % of openers had machine opens)
  SAFE_DIVIDE(SUM(machine_opened), SUM(opened)) as pct_users_with_machine_opens,

  -- ===== TIMING METRICS (Using HUMAN opens, with NULL handling) =====
  AVG(CASE
    WHEN send_time IS NOT NULL
      AND delivery_time IS NOT NULL
      AND delivery_time >= send_time
    THEN TIMESTAMP_DIFF(delivery_time, send_time, SECOND)
  END) as avg_seconds_to_delivery,

  -- Time to ANY open (includes machine opens - for historical comparison)
  AVG(CASE
    WHEN delivery_time IS NOT NULL
      AND first_open_time IS NOT NULL
      AND first_open_time >= TIMESTAMP_SUB(delivery_time, INTERVAL 60 SECOND)
    THEN TIMESTAMP_DIFF(first_open_time, delivery_time, MINUTE)
  END) as avg_minutes_to_any_open,

  -- Time to HUMAN open (most accurate engagement metric)
  AVG(CASE
    WHEN delivery_time IS NOT NULL
      AND first_human_open_time IS NOT NULL
      AND first_human_open_time >= TIMESTAMP_SUB(delivery_time, INTERVAL 60 SECOND)
    THEN TIMESTAMP_DIFF(first_human_open_time, delivery_time, MINUTE)
  END) as avg_minutes_to_human_open,

  -- Time from any open to click
  AVG(CASE
    WHEN first_open_time IS NOT NULL
      AND first_click_time IS NOT NULL
      AND first_click_time >= first_open_time
    THEN TIMESTAMP_DIFF(first_click_time, first_open_time, MINUTE)
  END) as avg_minutes_any_open_to_click,

  -- Time from human open to click
  AVG(CASE
    WHEN first_human_open_time IS NOT NULL
      AND first_click_time IS NOT NULL
      AND first_click_time >= first_human_open_time
    THEN TIMESTAMP_DIFF(first_click_time, first_human_open_time, MINUTE)
  END) as avg_minutes_human_open_to_click,

  AVG(CASE
    WHEN send_time IS NOT NULL
      AND first_click_time IS NOT NULL
      AND first_click_time >= send_time
    THEN TIMESTAMP_DIFF(first_click_time, send_time, MINUTE)
  END) as avg_minutes_send_to_click,

  -- ===== DATA QUALITY METRICS =====
  SUM(CASE
    WHEN send_time IS NOT NULL
      AND delivery_time IS NOT NULL
      AND first_human_open_time IS NOT NULL
    THEN 1 ELSE 0
  END) as users_with_complete_timing_data,

  -- Timing anomalies (for monitoring) - using human opens
  SUM(CASE
    WHEN delivery_time IS NOT NULL
      AND first_human_open_time IS NOT NULL
      AND first_human_open_time < TIMESTAMP_SUB(delivery_time, INTERVAL 60 SECOND)
    THEN 1 ELSE 0
  END) as human_opens_before_delivery_count

FROM user_funnel_enriched
WHERE sent = 1
GROUP BY reporting_date, message_type, campaign_name, canvas_name, cleaned_canvas_name
-- ORDER BY reporting_date DESC, users_sent DESC
