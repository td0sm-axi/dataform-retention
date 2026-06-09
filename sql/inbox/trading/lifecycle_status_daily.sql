-- lifecycle status
-- =====================================================
-- DAILY INCREMENTAL UPDATE
-- Runs daily for yesterday's data
-- =====================================================

WITH
user_country AS (
  SELECT
    user_id,
    (SELECT a.attribute_value FROM UNNEST(attributes) a WHERE attribute_name = 'country_code') AS country_code
  FROM `owox-bi-439508.CRM_Data.attributes_v2_202*`
  WHERE _TABLE_SUFFIX <= FORMAT_DATE('%Y%m%d', CURRENT_DATE() - 1)
  QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY _TABLE_SUFFIX DESC) = 1
),

user_country_region AS (
  SELECT
    uc.user_id,
    uc.country_code,
    r.region
  FROM user_country uc
  LEFT JOIN `owox-bi-439508.CRM_Data.country_code_region_mapping` r
    ON uc.country_code = r.country_code
),

-- =====================================================
-- Get ACTUAL first trade from active_users
-- =====================================================
actual_first_trade AS (
  SELECT
    user_id,
    MIN(last_traded_date) AS actual_first_trade_date,
    MIN(CASE WHEN last_traded_platform = 'Swan' THEN 'ATP' ELSE last_traded_platform END) AS actual_first_platform
  FROM `owox-bi-439508.CRM_Data.active_users_v2_*`
  WHERE last_traded_date IS NOT NULL
    AND last_traded_date <= CURRENT_DATE() - 1
    AND activity = TRUE
  GROUP BY user_id
),

-- =====================================================
-- Get NTC event data
-- =====================================================
ntc_events AS (
  SELECT
    user_id,
    MIN(DATE(event_timestamp)) AS ntc_event_date,
    (SELECT p.property_value FROM UNNEST(properties) p WHERE property_name = 'client_type' LIMIT 1) AS client_type,
    (SELECT p.property_value FROM UNNEST(properties) p WHERE property_name = 'platform' LIMIT 1) AS ntc_platform
  FROM `owox-bi-439508.CRM_Data.events_ntc_v2_202*`
  WHERE DATE(event_timestamp) <= CURRENT_DATE() - 1
  GROUP BY user_id, client_type, ntc_platform
  QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY MIN(DATE(event_timestamp)) ASC) = 1
),

-- =====================================================
-- Reconcile first trade date
-- =====================================================
reconciled_first_trades AS (
  SELECT
    COALESCE(a.user_id, n.user_id) AS user_id,
    LEAST(
      COALESCE(a.actual_first_trade_date, '2099-12-31'),
      COALESCE(n.ntc_event_date, '2099-12-31')
    ) AS first_trade_date,
    COALESCE(n.client_type, 'Unknown') AS client_type,
    COALESCE(a.actual_first_platform, n.ntc_platform) AS first_traded_platform
  FROM actual_first_trade a
  FULL OUTER JOIN ntc_events n ON a.user_id = n.user_id
),

-- =====================================================
-- Get last trade date
-- =====================================================
last_trades AS (
  SELECT
    user_id,
    MAX(last_traded_date) AS last_trade_date,
    MAX(CASE WHEN last_traded_platform = 'Swan' THEN 'ATP' ELSE last_traded_platform END) AS last_traded_platform
  FROM `owox-bi-439508.CRM_Data.active_users_v2_*`
  WHERE last_traded_date IS NOT NULL
    AND last_traded_date <= CURRENT_DATE() - 1
    AND activity = TRUE
  GROUP BY user_id
),

-- =====================================================
-- DATA QUALITY: Filter impossible cases
-- =====================================================
validated_users AS (
  SELECT
    f.user_id,
    f.first_trade_date,
    f.client_type,
    f.first_traded_platform,
    l.last_trade_date,
    l.last_traded_platform
  FROM reconciled_first_trades f
  INNER JOIN last_trades l ON f.user_id = l.user_id
  WHERE
    l.last_trade_date >= f.first_trade_date
    AND f.first_trade_date IS NOT NULL
    AND l.last_trade_date IS NOT NULL
    AND f.first_trade_date <= CURRENT_DATE() - 1
),

-- =====================================================
-- Trading activity windows
-- =====================================================
trading_activity AS (
  SELECT
    user_id,
    COUNT(DISTINCT CASE
      WHEN date BETWEEN DATE_SUB(CURRENT_DATE() - 1, INTERVAL 7 DAY) AND CURRENT_DATE() - 1
      THEN date
    END) AS trading_days_last_7d,
    COUNT(DISTINCT CASE
      WHEN date BETWEEN DATE_SUB(CURRENT_DATE() - 1, INTERVAL 30 DAY) AND CURRENT_DATE() - 1
      THEN date
    END) AS trading_days_last_30d,
    COUNT(DISTINCT date) AS total_lifetime_trades
  FROM `owox-bi-439508.CRM_Data.active_users_v2_*`
  WHERE activity = TRUE
    AND date <= CURRENT_DATE() - 1
  GROUP BY user_id
),

-- =====================================================
-- NTC window activity
-- =====================================================
ntc_window_activity AS (
  SELECT
    a.user_id,
    COUNT(DISTINCT a.date) AS trades_during_ntc
  FROM `owox-bi-439508.CRM_Data.active_users_v2_*` a
  INNER JOIN validated_users v ON a.user_id = v.user_id
  WHERE a.activity = TRUE
    AND a.date BETWEEN v.first_trade_date AND DATE_ADD(v.first_trade_date, INTERVAL 7 DAY)
    AND a.date <= CURRENT_DATE() - 1
  GROUP BY a.user_id
),

-- =====================================================
-- Reactivation detection
-- =====================================================
trade_gaps AS (
  SELECT
    user_id,
    date AS trade_date,
    LAG(date) OVER (PARTITION BY user_id ORDER BY date) AS previous_trade_date,
    DATE_DIFF(date, LAG(date) OVER (PARTITION BY user_id ORDER BY date), DAY) AS days_since_previous_trade
  FROM `owox-bi-439508.CRM_Data.active_users_v2_*`
  WHERE activity = TRUE
    AND date <= CURRENT_DATE() - 1
),

reactivations AS (
  SELECT
    user_id,
    trade_date AS last_reactivation_date,
    days_since_previous_trade,
    CASE
      WHEN days_since_previous_trade BETWEEN 8 AND 14 THEN '7'
      WHEN days_since_previous_trade BETWEEN 15 AND 30 THEN '14'
      WHEN days_since_previous_trade BETWEEN 31 AND 90 THEN '30'
      WHEN days_since_previous_trade > 90 THEN '90'
    END AS dormancy_depth
  FROM trade_gaps
  WHERE days_since_previous_trade >= 8
  QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY trade_date DESC) = 1
),

reactivation_counts AS (
  SELECT
    user_id,
    COUNT(*) AS lifetime_reactivation_count
  FROM trade_gaps
  WHERE days_since_previous_trade >= 8
  GROUP BY user_id
),

reactivation_window_activity AS (
  SELECT
    a.user_id,
    COUNT(DISTINCT a.date) AS trades_during_reactivation
  FROM `owox-bi-439508.CRM_Data.active_users_v2_*` a
  INNER JOIN reactivations r ON a.user_id = r.user_id
  WHERE a.activity = TRUE
    AND a.date BETWEEN r.last_reactivation_date AND DATE_ADD(r.last_reactivation_date, INTERVAL 7 DAY)
    AND a.date <= CURRENT_DATE() - 1
  GROUP BY a.user_id
),

-- =====================================================
-- Combine all data
-- =====================================================
user_data_combined AS (
  SELECT
    v.user_id,
    ucr.country_code,
    ucr.region,
    v.client_type,
    v.first_trade_date,
    v.last_trade_date,
    v.first_traded_platform,
    v.last_traded_platform,
    DATE_DIFF(CURRENT_DATE() - 1, v.first_trade_date, DAY) AS days_since_first_trade,
    DATE_DIFF(CURRENT_DATE() - 1, v.last_trade_date, DAY) AS days_since_last_trade,
    DATE_ADD(v.first_trade_date, INTERVAL 7 DAY) AS ntc_window_end,
    COALESCE(nw.trades_during_ntc, 1) AS trades_during_ntc,
    r.last_reactivation_date,
    CASE
      WHEN r.last_reactivation_date IS NOT NULL
      THEN DATE_ADD(r.last_reactivation_date, INTERVAL 7 DAY)
    END AS reactivation_window_end,
    COALESCE(rw.trades_during_reactivation, 0) AS trades_during_reactivation,
    r.dormancy_depth AS dormancy_depth_at_reactivation,
    COALESCE(rc.lifetime_reactivation_count, 0) AS lifetime_reactivation_count,
    COALESCE(ta.trading_days_last_7d, 0) AS trading_days_last_7d,
    COALESCE(ta.trading_days_last_30d, 0) AS trading_days_last_30d,
    COALESCE(ta.total_lifetime_trades, 1) AS total_lifetime_trades
  FROM validated_users v
  LEFT JOIN user_country_region ucr ON v.user_id = ucr.user_id
  LEFT JOIN ntc_window_activity nw ON v.user_id = nw.user_id
  LEFT JOIN reactivations r ON v.user_id = r.user_id
  LEFT JOIN reactivation_window_activity rw ON v.user_id = rw.user_id
  LEFT JOIN reactivation_counts rc ON v.user_id = rc.user_id
  LEFT JOIN trading_activity ta ON v.user_id = ta.user_id
)

-- =====================================================
-- Final SELECT
-- =====================================================
SELECT
  user_id,
  country_code,
  region,
  client_type,

  CASE
    WHEN days_since_first_trade <= 7 THEN 'NTC'
    WHEN last_reactivation_date IS NOT NULL
      AND DATE_DIFF(CURRENT_DATE() - 1, last_reactivation_date, DAY) <= 7
      THEN CONCAT('Reactivated_Dormant', dormancy_depth_at_reactivation)
    WHEN days_since_last_trade <= 7 THEN 'Active'
    WHEN days_since_last_trade BETWEEN 8 AND 14 THEN 'Dormant_7'
    WHEN days_since_last_trade BETWEEN 15 AND 30 THEN 'Dormant_14'
    WHEN days_since_last_trade BETWEEN 31 AND 90 THEN 'Dormant_30'
    WHEN days_since_last_trade > 90 THEN 'Dormant_90'
    ELSE 'Unknown'
  END AS current_status,

  CASE WHEN days_since_first_trade <= 7 THEN TRUE ELSE FALSE END AS is_ntc,
  CASE WHEN days_since_first_trade <= 7 AND trades_during_ntc >= 2 THEN TRUE ELSE FALSE END AS is_engaged_ntc,
  CASE
    WHEN last_reactivation_date IS NOT NULL
      AND DATE_DIFF(CURRENT_DATE() - 1, last_reactivation_date, DAY) <= 7
    THEN TRUE
    ELSE FALSE
  END AS is_reactivated,
  CASE
    WHEN last_reactivation_date IS NOT NULL
      AND DATE_DIFF(CURRENT_DATE() - 1, last_reactivation_date, DAY) <= 7
      AND trades_during_reactivation >= 2
    THEN TRUE
    ELSE FALSE
  END AS is_engaged_reactivation,

  first_trade_date,
  ntc_window_end,
  days_since_first_trade,
  trades_during_ntc,
  CASE
    WHEN days_since_first_trade > 7 THEN
      CASE
        WHEN DATE_DIFF(DATE_ADD(first_trade_date, INTERVAL 8 DAY), last_trade_date, DAY) <= 7
          THEN 'Graduated_to_Active'
        ELSE 'Went_Dormant'
      END
    ELSE 'Still_in_NTC'
  END AS ntc_outcome,

  last_reactivation_date,
  reactivation_window_end,
  dormancy_depth_at_reactivation,
  lifetime_reactivation_count,
  trades_during_reactivation,

  last_trade_date,
  days_since_last_trade,
  first_traded_platform,
  last_traded_platform,
  trading_days_last_7d,
  trading_days_last_30d,
  total_lifetime_trades,
  CASE
    WHEN trading_days_last_30d >= 15 THEN 'Highly_Active'
    WHEN trading_days_last_30d >= 8 THEN 'Moderately_Active'
    WHEN trading_days_last_30d >= 3 THEN 'Lightly_Active'
    ELSE 'Inactive'
  END AS activity_level_30d,

  CURRENT_DATE() - 1 AS snapshot_date,
  CURRENT_TIMESTAMP() AS _inserted_at

FROM user_data_combined;
