-- Add identity verification fields to assessment_submissions
ALTER TABLE assessment_submissions 
ADD COLUMN IF NOT EXISTS countdown_screenshot TEXT,
ADD COLUMN IF NOT EXISTS two_minute_screenshot TEXT,
ADD COLUMN IF NOT EXISTS photo_id_screenshot TEXT,
ADD COLUMN IF NOT EXISTS identity_verification JSONB;

-- Add vision_model to platform_settings.llm_config
-- Note: This is a JSON field, so we'll update it via application code
-- No direct SQL migration needed for JSON fields
