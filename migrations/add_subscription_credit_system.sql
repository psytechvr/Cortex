-- Migration: Add Subscription and Credit System
-- Run this on your Cloud SQL database

-- Add is_super_admin to users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS users_super_admin_idx ON users(is_super_admin);

-- Add subscription_id to clients table
ALTER TABLE clients ADD COLUMN IF NOT EXISTS subscription_id VARCHAR;
CREATE INDEX IF NOT EXISTS clients_subscription_id_idx ON clients(subscription_id);

-- Create subscription_plans table
CREATE TABLE IF NOT EXISTS subscription_plans (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  monthly_credits INTEGER NOT NULL,
  price_monthly INTEGER,
  price_yearly INTEGER,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS subscription_plans_name_idx ON subscription_plans(name);
CREATE INDEX IF NOT EXISTS subscription_plans_active_idx ON subscription_plans(active);

-- Create subscriptions table
CREATE TABLE IF NOT EXISTS subscriptions (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id VARCHAR NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
  plan_id VARCHAR NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'active',
  billing_cycle TEXT NOT NULL DEFAULT 'monthly',
  current_period_start TIMESTAMP NOT NULL,
  current_period_end TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS subscriptions_client_id_idx ON subscriptions(client_id);
CREATE INDEX IF NOT EXISTS subscriptions_plan_id_idx ON subscriptions(plan_id);
CREATE INDEX IF NOT EXISTS subscriptions_status_idx ON subscriptions(status);

-- Create client_credits table
CREATE TABLE IF NOT EXISTS client_credits (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id VARCHAR NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0,
  last_refill_at TIMESTAMP,
  next_refill_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS client_credits_client_id_idx ON client_credits(client_id);

-- Create credit_transactions table
CREATE TABLE IF NOT EXISTS credit_transactions (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id VARCHAR NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reference_type TEXT,
  reference_id VARCHAR,
  description TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS credit_transactions_client_id_idx ON credit_transactions(client_id);
CREATE INDEX IF NOT EXISTS credit_transactions_type_idx ON credit_transactions(type);
CREATE INDEX IF NOT EXISTS credit_transactions_created_at_idx ON credit_transactions(created_at);
CREATE INDEX IF NOT EXISTS credit_transactions_client_created_idx ON credit_transactions(client_id, created_at);

-- Create block_credit_costs table
CREATE TABLE IF NOT EXISTS block_credit_costs (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  block_type TEXT NOT NULL UNIQUE,
  credit_cost INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS block_credit_costs_block_type_idx ON block_credit_costs(block_type);

-- Create proctoring_credit_costs table
CREATE TABLE IF NOT EXISTS proctoring_credit_costs (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  feature TEXT NOT NULL UNIQUE,
  credit_cost INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS proctoring_credit_costs_feature_idx ON proctoring_credit_costs(feature);

-- Insert default subscription plans
INSERT INTO subscription_plans (name, monthly_credits, active) VALUES
  ('Starter', 100, true),
  ('Basic', 500, true),
  ('Pro', 2000, true),
  ('Enterprise', 10000, true)
ON CONFLICT (name) DO NOTHING;

-- Insert default block credit costs
INSERT INTO block_credit_costs (block_type, credit_cost) VALUES
  ('multiple_choice', 1),
  ('multi_select', 1),
  ('free_text', 2),
  ('audio_response', 3),
  ('video_response', 5),
  ('media_stimulus', 2),
  ('coding_block', 3),
  ('latex_block', 2),
  ('comparison_block', 4)
ON CONFLICT (block_type) DO NOTHING;

-- Insert default proctoring credit costs
INSERT INTO proctoring_credit_costs (feature, credit_cost) VALUES
  ('video_proctoring', 2),
  ('liveness_check', 1)
ON CONFLICT (feature) DO NOTHING;

