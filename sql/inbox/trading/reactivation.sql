-- reactivation data
WITH today_snapshot AS (
  SELECT
    user_id,
    last_traded_date,
    last_traded_platform,
    DATE_DIFF(CURRENT_DATE() - 1, last_traded_date, DAY) AS days_since_last_trade
  FROM `owox-bi-439508.CRM_Data.active_users_v2_*`
  WHERE DATE(ingestion_timestamp) = CURRENT_DATE()
    AND date = CURRENT_DATE() - 1
    AND last_traded_date IS NOT NULL
),
yesterday_snapshot AS (
  SELECT
    user_id,
    last_traded_date AS prev_last_traded_date,
    DATE_DIFF(CURRENT_DATE() - 2, last_traded_date, DAY) AS prev_days_since_last_trade
  FROM `owox-bi-439508.CRM_Data.active_users_v2_*`
  WHERE DATE(ingestion_timestamp) = CURRENT_DATE() - 1
    AND date = CURRENT_DATE() - 2
    AND last_traded_date IS NOT NULL
)
SELECT
  t.user_id,
  'User Reactivated' AS event_type,
  TIMESTAMP(DATETIME(t.last_traded_date, TIME(23, 59, 59))) AS event_timestamp,

  -- Event properties
  y.prev_days_since_last_trade AS days_inactive,
  y.prev_last_traded_date AS last_active_before_dormancy,
  t.last_traded_date AS reactivation_date,
  case
    when t.last_traded_platform = 'Swan' then 'ATP'
    else t.last_traded_platform
    end AS trading_platform,

  -- Dormancy bucket for analysis
  CASE
    WHEN y.prev_days_since_last_trade >= 90 THEN '90+'
    WHEN y.prev_days_since_last_trade >= 30 THEN '30-89'
    WHEN y.prev_days_since_last_trade >= 14 THEN '14-29'
    WHEN y.prev_days_since_last_trade >= 7 THEN '7-13'
    -- No <7 bucket needed anymore
  END AS dormancy_bucket,

  -- Metadata
  CURRENT_DATE() - 1 AS _data_date,
  CURRENT_TIMESTAMP() AS _inserted_at

FROM today_snapshot t
INNER JOIN yesterday_snapshot y ON t.user_id = y.user_id
WHERE t.days_since_last_trade = 0  -- Traded yesterday
  AND y.prev_days_since_last_trade >= 7;  -- ✅ CHANGED: Minimum 7 days dormant
