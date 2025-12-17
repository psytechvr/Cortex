#!/bin/bash
# Script to run analytics migrations on Cloud SQL
# Usage: ./scripts/run-analytics-migrations.sh

set -e

echo "Running analytics migrations..."

# Check if DATABASE_URL is set
if [ -z "$DATABASE_URL" ]; then
  echo "Error: DATABASE_URL environment variable is not set"
  echo "Please set it to your Cloud SQL connection string"
  exit 1
fi

# Extract connection details from DATABASE_URL or use individual env vars
if [ -n "$DATABASE_URL" ]; then
  DB_URL="$DATABASE_URL"
elif [ -n "$POSTGRES_HOST" ] && [ -n "$POSTGRES_USER" ] && [ -n "$POSTGRES_PASSWORD" ] && [ -n "$POSTGRES_DB" ]; then
  DB_URL="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${POSTGRES_HOST}:${POSTGRES_PORT:-5432}/${POSTGRES_DB}"
else
  echo "Error: Database connection details not found"
  echo "Please set DATABASE_URL or POSTGRES_* environment variables"
  exit 1
fi

# Run migrations in order
echo "Running migration 001: Analytics Schema..."
psql "$DB_URL" -f migrations/001_analytics_schema.sql

echo "Running migration 002: Analytics Views..."
psql "$DB_URL" -f migrations/002_analytics_views.sql

echo "Running migration 003: Analytics Refresh Functions..."
psql "$DB_URL" -f migrations/003_analytics_refresh.sql

echo "Running migration 004: Export Functions..."
psql "$DB_URL" -f migrations/004_export_functions.sql

echo "Running migration 005: Analytics Indexes..."
psql "$DB_URL" -f migrations/005_analytics_indexes.sql

echo "✅ All analytics migrations completed successfully!"

