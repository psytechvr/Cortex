-- Migration: Analytics Indexes
-- Additional indexes for analytics query performance

-- Indexes for credit_transactions (used in refresh functions)
CREATE INDEX IF NOT EXISTS credit_transactions_client_type_date_idx 
  ON credit_transactions(client_id, type, DATE(created_at));

-- Indexes for assessment_submissions (used in refresh functions and views)
CREATE INDEX IF NOT EXISTS assessment_submissions_client_status_date_idx 
  ON assessment_submissions(client_id, status, DATE(created_at));

CREATE INDEX IF NOT EXISTS assessment_submissions_client_date_idx 
  ON assessment_submissions(client_id, DATE(created_at));

-- Indexes for assessments (used in views)
CREATE INDEX IF NOT EXISTS assessments_client_created_idx 
  ON assessments(client_id, DATE(created_at));

-- Composite index for export function performance
CREATE INDEX IF NOT EXISTS assessment_submissions_export_idx 
  ON assessment_submissions(client_id, assessment_id, status, created_at);

