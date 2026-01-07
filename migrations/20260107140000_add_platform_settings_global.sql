-- Migration: Add global platform settings table for platform-wide LLM config (API keys + model selections)
-- This is a singleton table keyed by 'global'

CREATE TABLE IF NOT EXISTS platform_settings_global (
  key TEXT PRIMARY KEY DEFAULT 'global',
  llm_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);


