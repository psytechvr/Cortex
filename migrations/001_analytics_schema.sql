-- Migration: Analytics Aggregation Schema
-- Creates tables for pre-computed analytics metrics to minimize compute costs

-- Daily metrics per client
CREATE TABLE IF NOT EXISTS client_daily_metrics (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id VARCHAR NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  metric_date DATE NOT NULL,
  credits_spent INTEGER NOT NULL DEFAULT 0,
  money_spent DECIMAL(10, 2) NOT NULL DEFAULT 0.00, -- Calculated from credits consumed
  assessments_created INTEGER NOT NULL DEFAULT 0,
  submissions_completed INTEGER NOT NULL DEFAULT 0, -- Status = 'reviewed'
  submissions_all INTEGER NOT NULL DEFAULT 0, -- All submissions regardless of status
  last_refreshed_at TIMESTAMP DEFAULT NOW(),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(client_id, metric_date)
);

-- Monthly rollup for faster historical queries
CREATE TABLE IF NOT EXISTS client_monthly_metrics (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id VARCHAR NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  metric_month DATE NOT NULL, -- First day of the month
  credits_spent INTEGER NOT NULL DEFAULT 0,
  money_spent DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  assessments_created INTEGER NOT NULL DEFAULT 0,
  submissions_completed INTEGER NOT NULL DEFAULT 0,
  submissions_reviewed INTEGER NOT NULL DEFAULT 0, -- Status = 'reviewed'
  active_users INTEGER NOT NULL DEFAULT 0, -- Distinct users who submitted assessments
  last_refreshed_at TIMESTAMP DEFAULT NOW(),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(client_id, metric_month)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS client_daily_metrics_client_date_idx ON client_daily_metrics(client_id, metric_date DESC);
CREATE INDEX IF NOT EXISTS client_daily_metrics_date_idx ON client_daily_metrics(metric_date DESC);
CREATE INDEX IF NOT EXISTS client_monthly_metrics_client_month_idx ON client_monthly_metrics(client_id, metric_month DESC);
CREATE INDEX IF NOT EXISTS client_monthly_metrics_month_idx ON client_monthly_metrics(metric_month DESC);

