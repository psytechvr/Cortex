-- Migration: Analytics Refresh Functions
-- PL/pgSQL functions to refresh analytics aggregation tables

-- Drop existing functions if they exist (to allow recreation)
DROP FUNCTION IF EXISTS refresh_all_analytics();
DROP FUNCTION IF EXISTS refresh_client_analytics(VARCHAR);
DROP FUNCTION IF EXISTS check_analytics_staleness(VARCHAR);
DROP FUNCTION IF EXISTS refresh_monthly_rollup(VARCHAR, DATE);
DROP FUNCTION IF EXISTS refresh_daily_metrics(VARCHAR, DATE);

-- Function to refresh daily metrics for a specific client and date
CREATE OR REPLACE FUNCTION refresh_daily_metrics(
  p_client_id VARCHAR,
  p_date DATE
)
RETURNS VOID AS $$
DECLARE
  v_credits_spent INTEGER := 0;
  v_money_spent DECIMAL(10, 2) := 0.00;
  v_assessments_created INTEGER := 0;
  v_submissions_completed INTEGER := 0;
  v_submissions_all INTEGER := 0;
BEGIN
  -- Calculate credits spent (deductions only, absolute value)
  SELECT COALESCE(SUM(ABS(amount)), 0)
  INTO v_credits_spent
  FROM credit_transactions
  WHERE client_id = p_client_id
    AND type = 'deduction'
    AND DATE(created_at) = p_date;

  -- Money spent = credits spent (1 credit = 1 unit of money)
  v_money_spent := v_credits_spent;

  -- Count assessments created on this date
  SELECT COUNT(*)
  INTO v_assessments_created
  FROM assessments
  WHERE client_id = p_client_id
    AND DATE(created_at) = p_date;

  -- Count submissions completed (status = 'reviewed')
  SELECT COUNT(*)
  INTO v_submissions_completed
  FROM assessment_submissions
  WHERE client_id = p_client_id
    AND status = 'reviewed'
    AND DATE(created_at) = p_date;

  -- Count all submissions
  SELECT COUNT(*)
  INTO v_submissions_all
  FROM assessment_submissions
  WHERE client_id = p_client_id
    AND DATE(created_at) = p_date;

  -- Insert or update daily metrics
  INSERT INTO client_daily_metrics (
    client_id,
    metric_date,
    credits_spent,
    money_spent,
    assessments_created,
    submissions_completed,
    submissions_all,
    last_refreshed_at,
    updated_at
  )
  VALUES (
    p_client_id,
    p_date,
    v_credits_spent,
    v_money_spent,
    v_assessments_created,
    v_submissions_completed,
    v_submissions_all,
    NOW(),
    NOW()
  )
  ON CONFLICT (client_id, metric_date)
  DO UPDATE SET
    credits_spent = EXCLUDED.credits_spent,
    money_spent = EXCLUDED.money_spent,
    assessments_created = EXCLUDED.assessments_created,
    submissions_completed = EXCLUDED.submissions_completed,
    submissions_all = EXCLUDED.submissions_all,
    last_refreshed_at = NOW(),
    updated_at = NOW();
END;
$$ LANGUAGE plpgsql;

-- Function to refresh monthly rollup for a specific client and month
CREATE OR REPLACE FUNCTION refresh_monthly_rollup(
  p_client_id VARCHAR,
  p_month DATE -- First day of the month
)
RETURNS VOID AS $$
DECLARE
  v_credits_spent INTEGER := 0;
  v_money_spent DECIMAL(10, 2) := 0.00;
  v_assessments_created INTEGER := 0;
  v_submissions_completed INTEGER := 0;
  v_submissions_reviewed INTEGER := 0;
  v_active_users INTEGER := 0;
BEGIN
  -- Aggregate from daily metrics for the month
  SELECT 
    COALESCE(SUM(credits_spent), 0),
    COALESCE(SUM(money_spent), 0.00),
    COALESCE(SUM(assessments_created), 0),
    COALESCE(SUM(submissions_completed), 0)
  INTO 
    v_credits_spent,
    v_money_spent,
    v_assessments_created,
    v_submissions_completed
  FROM client_daily_metrics
  WHERE client_id = p_client_id
    AND metric_date >= p_month
    AND metric_date < p_month + INTERVAL '1 month';

  -- Count submissions reviewed (status = 'reviewed')
  SELECT COUNT(*)
  INTO v_submissions_reviewed
  FROM assessment_submissions
  WHERE client_id = p_client_id
    AND status = 'reviewed'
    AND DATE(created_at) >= p_month
    AND DATE(created_at) < p_month + INTERVAL '1 month';

  -- Count distinct active users (users who submitted assessments)
  SELECT COUNT(DISTINCT email)
  INTO v_active_users
  FROM assessment_submissions
  WHERE client_id = p_client_id
    AND email IS NOT NULL
    AND DATE(created_at) >= p_month
    AND DATE(created_at) < p_month + INTERVAL '1 month';

  -- Insert or update monthly metrics
  INSERT INTO client_monthly_metrics (
    client_id,
    metric_month,
    credits_spent,
    money_spent,
    assessments_created,
    submissions_completed,
    submissions_reviewed,
    active_users,
    last_refreshed_at,
    updated_at
  )
  VALUES (
    p_client_id,
    p_month,
    v_credits_spent,
    v_money_spent,
    v_assessments_created,
    v_submissions_completed,
    v_submissions_reviewed,
    v_active_users,
    NOW(),
    NOW()
  )
  ON CONFLICT (client_id, metric_month)
  DO UPDATE SET
    credits_spent = EXCLUDED.credits_spent,
    money_spent = EXCLUDED.money_spent,
    assessments_created = EXCLUDED.assessments_created,
    submissions_completed = EXCLUDED.submissions_completed,
    submissions_reviewed = EXCLUDED.submissions_reviewed,
    active_users = EXCLUDED.active_users,
    last_refreshed_at = NOW(),
    updated_at = NOW();
END;
$$ LANGUAGE plpgsql;

-- Function to check analytics staleness for a client
CREATE OR REPLACE FUNCTION check_analytics_staleness(
  p_client_id VARCHAR
)
RETURNS TABLE(
  needs_refresh BOOLEAN,
  last_refresh TIMESTAMP
) AS $$
DECLARE
  v_today_metrics RECORD;
  v_last_refresh TIMESTAMP;
BEGIN
  -- Check if today's metrics exist and are fresh (< 1 hour old)
  SELECT last_refreshed_at
  INTO v_today_metrics
  FROM client_daily_metrics
  WHERE client_id = p_client_id
    AND metric_date = CURRENT_DATE;

  -- If no metrics for today, or last refresh > 1 hour ago, needs refresh
  IF v_today_metrics.last_refreshed_at IS NULL THEN
    RETURN QUERY SELECT TRUE, NULL::TIMESTAMP;
  ELSIF v_today_metrics.last_refreshed_at < NOW() - INTERVAL '1 hour' THEN
    RETURN QUERY SELECT TRUE, v_today_metrics.last_refreshed_at;
  ELSE
    RETURN QUERY SELECT FALSE, v_today_metrics.last_refreshed_at;
  END IF;
END;
$$ LANGUAGE plpgsql;

-- Function to refresh all analytics for a client (last 30 days + current month)
CREATE OR REPLACE FUNCTION refresh_client_analytics(
  p_client_id VARCHAR
)
RETURNS VOID AS $$
DECLARE
  v_date DATE;
  v_month_start DATE;
BEGIN
  -- Refresh daily metrics for last 30 days
  FOR v_date IN 
    SELECT generate_series(
      CURRENT_DATE - INTERVAL '30 days',
      CURRENT_DATE,
      '1 day'::INTERVAL
    )::DATE
  LOOP
    PERFORM refresh_daily_metrics(p_client_id, v_date);
  END LOOP;

  -- Refresh monthly rollup for current month
  v_month_start := date_trunc('month', CURRENT_DATE)::DATE;
  PERFORM refresh_monthly_rollup(p_client_id, v_month_start);
END;
$$ LANGUAGE plpgsql;

-- Function to refresh all clients' analytics
CREATE OR REPLACE FUNCTION refresh_all_analytics()
RETURNS VOID AS $$
DECLARE
  v_client RECORD;
BEGIN
  FOR v_client IN SELECT id FROM clients WHERE active = true
  LOOP
    PERFORM refresh_client_analytics(v_client.id);
  END LOOP;
END;
$$ LANGUAGE plpgsql;

