-- Migration: Export Functions
-- Functions for exporting assessment results with pagination, filtering, and sorting

-- Drop existing functions if they exist (to allow recreation)
DROP FUNCTION IF EXISTS get_export_count(VARCHAR, DATE, DATE, VARCHAR, TEXT);
DROP FUNCTION IF EXISTS export_client_assessment_results(VARCHAR, DATE, DATE, VARCHAR, TEXT, INTEGER, INTEGER, TEXT, TEXT);

-- Function to export assessment results with filters
CREATE OR REPLACE FUNCTION export_client_assessment_results(
  p_client_id VARCHAR,
  p_date_from DATE DEFAULT NULL,
  p_date_to DATE DEFAULT NULL,
  p_assessment_id VARCHAR DEFAULT NULL,
  p_status TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 100,
  p_offset INTEGER DEFAULT 0,
  p_order_by TEXT DEFAULT 'created_at',
  p_order_dir TEXT DEFAULT 'DESC'
)
RETURNS TABLE(
  submission_id VARCHAR,
  assessment_id VARCHAR,
  assessment_name TEXT,
  email TEXT,
  first_name TEXT,
  last_name TEXT,
  status TEXT,
  progress INTEGER,
  total_score INTEGER,
  max_score INTEGER,
  result TEXT,
  submitted_at TIMESTAMP,
  created_at TIMESTAMP
) AS $$
DECLARE
  v_order_clause TEXT;
BEGIN
  -- Validate order_by column to prevent SQL injection
  IF p_order_by NOT IN ('created_at', 'submitted_at', 'total_score', 'status', 'email') THEN
    p_order_by := 'created_at';
  END IF;

  -- Validate order_dir
  IF p_order_dir NOT IN ('ASC', 'DESC') THEN
    p_order_dir := 'DESC';
  END IF;

  -- Build order clause
  v_order_clause := p_order_by || ' ' || p_order_dir;

  -- Return paginated, filtered results
  RETURN QUERY
  EXECUTE format('
    SELECT 
      asub.id AS submission_id,
      asub.assessment_id,
      a.name AS assessment_name,
      asub.email,
      asub.first_name,
      asub.last_name,
      asub.status,
      asub.progress,
      asub.total_score,
      asub.max_score,
      asub.result,
      asub.submitted_at,
      asub.created_at
    FROM assessment_submissions asub
    JOIN assessments a ON a.id = asub.assessment_id
    WHERE asub.client_id = $1
      AND ($2::DATE IS NULL OR DATE(asub.created_at) >= $2)
      AND ($3::DATE IS NULL OR DATE(asub.created_at) <= $3)
      AND ($4::VARCHAR IS NULL OR asub.assessment_id = $4)
      AND ($5::TEXT IS NULL OR asub.status = $5)
    ORDER BY %s
    LIMIT $6 OFFSET $7
  ', v_order_clause)
  USING p_client_id, p_date_from, p_date_to, p_assessment_id, p_status, p_limit, p_offset;
END;
$$ LANGUAGE plpgsql;

-- Function to get total count for export pagination
CREATE OR REPLACE FUNCTION get_export_count(
  p_client_id VARCHAR,
  p_date_from DATE DEFAULT NULL,
  p_date_to DATE DEFAULT NULL,
  p_assessment_id VARCHAR DEFAULT NULL,
  p_status TEXT DEFAULT NULL
)
RETURNS INTEGER AS $$
DECLARE
  v_count INTEGER;
BEGIN
  SELECT COUNT(*)
  INTO v_count
  FROM assessment_submissions asub
  WHERE asub.client_id = p_client_id
    AND (p_date_from IS NULL OR DATE(asub.created_at) >= p_date_from)
    AND (p_date_to IS NULL OR DATE(asub.created_at) <= p_date_to)
    AND (p_assessment_id IS NULL OR asub.assessment_id = p_assessment_id)
    AND (p_status IS NULL OR asub.status = p_status);

  RETURN v_count;
END;
$$ LANGUAGE plpgsql;

