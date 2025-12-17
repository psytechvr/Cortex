-- Migration: Analytics Views
-- Creates views for easy querying of aggregated analytics data

-- =============================================================================
-- SUPER ADMIN VIEWS (Cross-Tenant Analytics)
-- =============================================================================

-- Super Admin: Client Summary View
CREATE OR REPLACE VIEW super_admin_client_summary AS
SELECT 
  c.id AS client_id,
  c.name AS client_name,
  c.active AS client_active,
  c.created_at AS client_created_at,
  COALESCE(SUM(dm.credits_spent), 0) AS total_credits_spent,
  COALESCE(SUM(dm.money_spent), 0.00) AS total_money_spent,
  COUNT(DISTINCT a.id) AS total_assessments_created,
  COUNT(DISTINCT asub.id) FILTER (WHERE asub.status = 'reviewed') AS total_submissions_completed,
  COUNT(DISTINCT asub.id) AS total_submissions_all,
  COALESCE(cc.balance, 0) AS current_credit_balance,
  s.status AS subscription_status,
  sp.name AS subscription_plan_name,
  MAX(asub.created_at) AS last_submission_date
FROM clients c
LEFT JOIN client_daily_metrics dm ON dm.client_id = c.id
LEFT JOIN assessments a ON a.client_id = c.id
LEFT JOIN assessment_submissions asub ON asub.client_id = c.id
LEFT JOIN client_credits cc ON cc.client_id = c.id
LEFT JOIN subscriptions s ON s.client_id = c.id
LEFT JOIN subscription_plans sp ON sp.id = s.plan_id
GROUP BY c.id, c.name, c.active, c.created_at, cc.balance, s.status, sp.name;

-- Super Admin: Time Series View (Last 90 Days)
CREATE OR REPLACE VIEW super_admin_time_series AS
SELECT 
  c.id AS client_id,
  c.name AS client_name,
  ddm.metric_date,
  ddm.credits_spent,
  ddm.money_spent,
  ddm.submissions_completed,
  ddm.assessments_created
FROM clients c
LEFT JOIN client_daily_metrics ddm ON ddm.client_id = c.id
WHERE ddm.metric_date >= CURRENT_DATE - INTERVAL '90 days'
ORDER BY c.id, ddm.metric_date DESC;

-- Super Admin: Top Clients by Credits Spent
CREATE OR REPLACE VIEW super_admin_top_clients_credits AS
SELECT 
  client_id,
  client_name,
  total_credits_spent,
  total_money_spent,
  current_credit_balance,
  subscription_status
FROM super_admin_client_summary
ORDER BY total_credits_spent DESC
LIMIT 50;

-- Super Admin: Top Clients by Revenue
CREATE OR REPLACE VIEW super_admin_top_clients_revenue AS
SELECT 
  client_id,
  client_name,
  total_money_spent,
  total_credits_spent,
  subscription_status,
  subscription_plan_name
FROM super_admin_client_summary
ORDER BY total_money_spent DESC
LIMIT 50;

-- Super Admin: Top Clients by Submissions
CREATE OR REPLACE VIEW super_admin_top_clients_submissions AS
SELECT 
  client_id,
  client_name,
  total_submissions_completed,
  total_submissions_all,
  total_assessments_created,
  subscription_status
FROM super_admin_client_summary
ORDER BY total_submissions_completed DESC
LIMIT 50;

-- =============================================================================
-- CLIENT-LEVEL VIEWS (Tenant-Scoped Analytics)
-- =============================================================================

-- Client: Usage Summary View (Current Month)
CREATE OR REPLACE VIEW client_usage_summary AS
SELECT 
  c.id AS client_id,
  c.name AS client_name,
  COALESCE(cc.balance, 0) AS current_credit_balance,
  COALESCE(SUM(dm.credits_spent) FILTER (
    WHERE dm.metric_date >= date_trunc('month', CURRENT_DATE)
  ), 0) AS credits_spent_this_month,
  COALESCE(SUM(dm.money_spent) FILTER (
    WHERE dm.metric_date >= date_trunc('month', CURRENT_DATE)
  ), 0.00) AS money_spent_this_month,
  COUNT(DISTINCT a.id) FILTER (
    WHERE a.created_at >= date_trunc('month', CURRENT_DATE)
  ) AS assessments_created_this_month,
  COUNT(DISTINCT asub.id) FILTER (
    WHERE asub.status = 'reviewed' 
      AND asub.created_at >= date_trunc('month', CURRENT_DATE)
  ) AS submissions_completed_this_month,
  COUNT(DISTINCT asub.id) FILTER (
    WHERE asub.created_at >= date_trunc('month', CURRENT_DATE)
  ) AS submissions_all_this_month,
  CASE 
    WHEN COUNT(DISTINCT asub.id) FILTER (WHERE asub.created_at >= date_trunc('month', CURRENT_DATE)) > 0
    THEN ROUND(
      100.0 * COUNT(DISTINCT asub.id) FILTER (
        WHERE asub.status = 'reviewed' 
          AND asub.created_at >= date_trunc('month', CURRENT_DATE)
      ) / COUNT(DISTINCT asub.id) FILTER (
        WHERE asub.created_at >= date_trunc('month', CURRENT_DATE)
      ),
      2
    )
    ELSE 0
  END AS completion_rate_percent
FROM clients c
LEFT JOIN client_credits cc ON cc.client_id = c.id
LEFT JOIN client_daily_metrics dm ON dm.client_id = c.id
LEFT JOIN assessments a ON a.client_id = c.id
LEFT JOIN assessment_submissions asub ON asub.client_id = c.id
GROUP BY c.id, c.name, cc.balance;

-- Client: Usage Trends View (Last 30 Days)
CREATE OR REPLACE VIEW client_usage_trends AS
SELECT 
  client_id,
  metric_date,
  credits_spent,
  money_spent,
  submissions_completed,
  assessments_created
FROM client_daily_metrics
WHERE metric_date >= CURRENT_DATE - INTERVAL '30 days'
ORDER BY metric_date DESC;

-- Client: Assessment Performance View
CREATE OR REPLACE VIEW client_assessment_performance AS
SELECT 
  a.id AS assessment_id,
  a.name AS assessment_name,
  a.client_id,
  a.status AS assessment_status,
  a.published_at,
  COUNT(DISTINCT asub.id) AS submission_count,
  COUNT(DISTINCT asub.id) FILTER (WHERE asub.status = 'reviewed') AS completed_count,
  COUNT(DISTINCT asub.id) FILTER (WHERE asub.status = 'in_progress') AS in_progress_count,
  COUNT(DISTINCT asub.id) FILTER (WHERE asub.status = 'abandoned') AS abandoned_count,
  ROUND(AVG(asub.total_score) FILTER (WHERE asub.total_score IS NOT NULL), 2) AS avg_score,
  ROUND(AVG(asub.max_score) FILTER (WHERE asub.max_score IS NOT NULL), 2) AS avg_max_score,
  CASE 
    WHEN COUNT(DISTINCT asub.id) > 0
    THEN ROUND(
      100.0 * COUNT(DISTINCT asub.id) FILTER (WHERE asub.status = 'reviewed') 
      / COUNT(DISTINCT asub.id),
      2
    )
    ELSE 0
  END AS completion_rate_percent,
  MAX(asub.created_at) AS last_submission_date
FROM assessments a
LEFT JOIN assessment_submissions asub ON asub.assessment_id = a.id
GROUP BY a.id, a.name, a.client_id, a.status, a.published_at;

