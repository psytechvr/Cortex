# Analytics Migrations Guide

This guide explains how to run the analytics database migrations to enable the Analytics dashboards feature.

## Prerequisites

- Access to your Cloud SQL database
- `psql` command-line tool installed, OR access to Google Cloud Shell

## Migration Files

The analytics feature requires 5 migration files to be run in order:

1. `migrations/001_analytics_schema.sql` - Creates aggregation tables
2. `migrations/002_analytics_views.sql` - Creates SQL views for dashboards
3. `migrations/003_analytics_refresh.sql` - Creates refresh functions
4. `migrations/004_export_functions.sql` - Creates export functions
5. `migrations/005_analytics_indexes.sql` - Creates performance indexes

## Option 1: Using Google Cloud Shell (Recommended)

1. **Open Google Cloud Shell:**
   - Go to [Google Cloud Console](https://console.cloud.google.com)
   - Click the Cloud Shell icon (terminal icon) in the top right

2. **Clone your repository:**
   ```bash
   git clone https://github.com/psytechvr/Cortex.git
   cd Cortex
   ```

3. **Set up database connection:**
   ```bash
   # Get your Cloud SQL connection name
   # Format: PROJECT_ID:REGION:INSTANCE_NAME
   export DB_INSTANCE_CONNECTION_NAME="your-project:us-west1:your-instance"
   
   # Or use direct connection with IP
   export DATABASE_URL="postgresql://USER:PASSWORD@IP:5432/DATABASE"
   ```

4. **Run the migration script:**
   ```bash
   chmod +x scripts/run-analytics-migrations.sh
   ./scripts/run-analytics-migrations.sh
   ```

   Or run migrations individually:
   ```bash
   psql "$DATABASE_URL" -f migrations/001_analytics_schema.sql
   psql "$DATABASE_URL" -f migrations/002_analytics_views.sql
   psql "$DATABASE_URL" -f migrations/003_analytics_refresh.sql
   psql "$DATABASE_URL" -f migrations/004_export_functions.sql
   psql "$DATABASE_URL" -f migrations/005_analytics_indexes.sql
   ```

## Option 2: Using Cloud SQL Proxy (Local Machine)

1. **Install Cloud SQL Proxy:**
   ```bash
   # macOS
   brew install cloud-sql-proxy
   
   # Or download from: https://cloud.google.com/sql/docs/postgres/sql-proxy
   ```

2. **Start Cloud SQL Proxy:**
   ```bash
   cloud-sql-proxy INSTANCE_CONNECTION_NAME
   ```

3. **In another terminal, run migrations:**
   ```bash
   export DATABASE_URL="postgresql://USER:PASSWORD@127.0.0.1:5432/DATABASE"
   ./scripts/run-analytics-migrations.sh
   ```

## Option 3: Direct Connection (If Public IP Enabled)

If your Cloud SQL instance has a public IP:

```bash
export DATABASE_URL="postgresql://USER:PASSWORD@PUBLIC_IP:5432/DATABASE"
./scripts/run-analytics-migrations.sh
```

## Option 4: Using Docker (Local Development)

If running locally with Docker:

```bash
docker exec -i assessment-builder-db psql -U assessment_user -d assessment_builder < migrations/001_analytics_schema.sql
docker exec -i assessment-builder-db psql -U assessment_user -d assessment_builder < migrations/002_analytics_views.sql
docker exec -i assessment-builder-db psql -U assessment_user -d assessment_builder < migrations/003_analytics_refresh.sql
docker exec -i assessment-builder-db psql -U assessment_user -d assessment_builder < migrations/004_export_functions.sql
docker exec -i assessment-builder-db psql -U assessment_user -d assessment_builder < migrations/005_analytics_indexes.sql
```

## Verifying Migrations

After running migrations, verify the views exist:

```sql
-- Check if views were created
SELECT table_name 
FROM information_schema.views 
WHERE table_schema = 'public' 
AND table_name LIKE '%analytics%' OR table_name LIKE '%super_admin%' OR table_name LIKE '%client_usage%';

-- Check if tables were created
SELECT table_name 
FROM information_schema.tables 
WHERE table_schema = 'public' 
AND (table_name = 'client_daily_metrics' OR table_name = 'client_monthly_metrics');

-- Test a view
SELECT * FROM super_admin_client_summary LIMIT 5;
```

## Troubleshooting

### Error: "relation does not exist"
- Make sure you ran all 5 migrations in order
- Check that the `clients` table exists (it should from previous migrations)

### Error: "permission denied"
- Ensure your database user has CREATE privileges
- You may need to run as a superuser or grant permissions:
  ```sql
  GRANT CREATE ON SCHEMA public TO your_user;
  ```

### Error: "column does not exist"
- Some views reference tables that might not exist yet (like `subscriptions`, `subscription_plans`)
- The views use LEFT JOINs, so they should work even if these tables don't exist
- If you get this error, check that the referenced tables exist or modify the view to handle missing tables

### Views return empty results
- This is normal if you don't have data yet
- The views will populate as you use the system and refresh analytics
- You can manually trigger a refresh using the Analytics dashboard

## Next Steps

After running migrations:

1. **Refresh Analytics Data:**
   - Open the Analytics dashboard in the UI
   - It will automatically check if data needs refreshing
   - Or manually trigger refresh via the API: `POST /api/admin/analytics/refresh`

2. **Verify Everything Works:**
   - As a super-admin, check `/api/super-admin/analytics/clients`
   - As a regular user (editor/admin/owner), check `/api/admin/analytics/summary`

## Support

If you encounter issues:
1. Check Cloud SQL logs in Google Cloud Console
2. Verify database connection string is correct
3. Ensure all prerequisite tables exist (`clients`, `assessments`, `assessment_submissions`, etc.)
4. Check that your database user has necessary permissions

