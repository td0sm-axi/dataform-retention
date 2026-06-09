-- dormancy calculation 7 days. Similar logic exists for 7/14/30/90 days.
WITH today AS (
  SELECT
    user_id,
    last_traded_date,
    last_traded_platform,
    DATE_DIFF(current_date() - 1, last_traded_date, DAY) AS days_since_last_trade
  FROM `owox-bi-439508.CRM_Data.active_users_v2_*`
  WHERE DATE(ingestion_timestamp) = current_date()
    AND date = current_date() - 1
    AND last_traded_date IS NOT NULL
),

yesterday AS (
  SELECT
    user_id,
    DATE_DIFF(current_date() - 2, last_traded_date, DAY) AS prev_days
  FROM `owox-bi-439508.CRM_Data.active_users_v2_*`
  WHERE DATE(ingestion_timestamp) = current_date() - 1
    AND date = current_date() - 2
    AND last_traded_date IS NOT NULL
)

SELECT
  t.user_id,
  'User Became Dormant 7d' AS event_type,
  -- Calculate the actual 7th day timestamp
  CASE
    -- If processing Monday data (Tue upload) and user is at 8 days, their 7th day was Sunday
    WHEN EXTRACT(DAYOFWEEK FROM current_date() - 1) = 2 AND t.days_since_last_trade = 8
      THEN TIMESTAMP(DATETIME(current_date() - 2))
    -- If processing Monday data (Tue upload) and user is at 8 days, their 7th day was Saturday
    WHEN EXTRACT(DAYOFWEEK FROM current_date() - 1) = 2 AND t.days_since_last_trade = 8
      THEN TIMESTAMP(DATETIME(current_date() - 3))
    -- Standard case: 7th day is the data date
    ELSE TIMESTAMP(DATETIME(current_date() - 1))
  END AS event_timestamp,
  t.last_traded_date AS last_trade_date,
  t.days_since_last_trade AS days_inactive,
  CASE
    WHEN t.last_traded_platform = 'Swan' THEN 'ATP'
    ELSE t.last_traded_platform
  END AS last_traded_platform,
  current_date() - 1 AS _data_date,
  CURRENT_TIMESTAMP() AS _inserted_at
FROM today t
LEFT JOIN yesterday y ON t.user_id = y.user_id
WHERE (
  -- Standard case: exactly 7 days
  (t.days_since_last_trade = 7 AND (y.prev_days < 7 OR y.prev_days IS NULL))
  -- Monday data case: 8 days (7th day was Sunday)
  OR (EXTRACT(DAYOFWEEK FROM current_date() - 1) = 2
      AND t.days_since_last_trade = 8
      AND (y.prev_days < 8 OR y.prev_days IS NULL))
  -- Monday data case: 8 days (7th day was Saturday)
  OR (EXTRACT(DAYOFWEEK FROM current_date() - 1) = 2
      AND t.days_since_last_trade = 8
      AND (y.prev_days < 8 OR y.prev_days IS NULL))
);
