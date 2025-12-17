-- Migration: Add language column to platform_settings
-- Run this on your Cloud SQL database

-- Add language column to platform_settings table
ALTER TABLE platform_settings 
ADD COLUMN IF NOT EXISTS language TEXT DEFAULT 'en';

