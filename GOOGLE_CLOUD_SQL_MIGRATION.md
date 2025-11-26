# Google Cloud SQL Migration Guide

This guide will help you migrate your database schema to Google Cloud SQL with optimized indexes for production performance.

## Overview

The schema has been updated with performance indexes optimized for Google Cloud SQL PostgreSQL. These indexes improve query performance for:

- User lookups by email, Google ID, and active status
- Client-based queries with archived filters
- Assessment submissions by status, client, and assessment
- Block responses by submission and block
- Webhook events by status and creation date
- And many more frequently queried fields

## Schema Changes

### New Indexes Added

The following indexes have been added to improve query performance:

#### Users Table
- `users_email_idx` - Email lookups
- `users_google_id_idx` - Google OAuth lookups
- `users_active_idx` - Active user filtering

#### Clients Table
- `clients_active_idx` - Active client filtering

#### Client Users Table
- `client_users_client_id_idx` - Client-based queries
- `client_users_user_id_idx` - User-based queries
- `client_users_client_user_idx` - Unique constraint on client-user pairs

#### User Access Permissions Table
- `user_access_permissions_user_id_idx` - User permission lookups
- `user_access_permissions_client_id_idx` - Client permission lookups
- `user_access_permissions_resource_idx` - Resource-based queries
- `user_access_permissions_user_resource_idx` - Combined user-resource queries

#### User Invites Table
- `user_invites_token_idx` - Token-based invite lookups
- `user_invites_email_idx` - Email-based invite lookups
- `user_invites_client_id_idx` - Client-based invite queries
- `user_invites_expires_at_idx` - Expiration date filtering

#### Campaigns Table
- `campaigns_client_id_idx` - Client-based campaign queries
- `campaigns_archived_idx` - Archived campaign filtering
- `campaigns_client_archived_idx` - Combined client-archived queries

#### Projects Table
- `projects_campaign_id_idx` - Campaign-based project queries
- `projects_client_id_idx` - Client-based project queries
- `projects_archived_idx` - Archived project filtering
- `projects_client_archived_idx` - Combined client-archived queries

#### Assessments Table
- `assessments_project_id_idx` - Project-based assessment queries
- `assessments_client_id_idx` - Client-based assessment queries
- `assessments_public_url_idx` - Public URL lookups
- `assessments_status_idx` - Status filtering
- `assessments_archived_idx` - Archived assessment filtering
- `assessments_client_status_idx` - Combined client-status queries
- `assessments_published_at_idx` - Publication date queries

#### Blocks Table
- `blocks_assessment_id_idx` - Assessment-based block queries
- `blocks_order_idx` - Order-based block queries (composite)
- `blocks_group_id_idx` - Group-based block queries
- `blocks_type_idx` - Block type filtering

#### Assessment Submissions Table
- `assessment_submissions_assessment_id_idx` - Assessment-based submission queries
- `assessment_submissions_client_id_idx` - Client-based submission queries
- `assessment_submissions_email_idx` - Email-based submission lookups
- `assessment_submissions_status_idx` - Status filtering
- `assessment_submissions_submitted_at_idx` - Submission date queries
- `assessment_submissions_created_at_idx` - Creation date queries
- `assessment_submissions_assessment_status_idx` - Combined assessment-status queries
- `assessment_submissions_client_status_idx` - Combined client-status queries

#### Liveness Checks Table
- `liveness_checks_submission_id_idx` - Submission-based liveness queries
- `liveness_checks_assessment_id_idx` - Assessment-based liveness queries
- `liveness_checks_client_id_idx` - Client-based liveness queries
- `liveness_checks_passed_idx` - Pass/fail filtering
- `liveness_checks_admin_approved_idx` - Admin approval filtering
- `liveness_checks_created_at_idx` - Creation date queries

#### Block Responses Table
- `block_responses_submission_id_idx` - Submission-based response queries
- `block_responses_block_id_idx` - Block-based response queries
- `block_responses_submission_block_idx` - Unique constraint on submission-block pairs
- `block_responses_ai_review_status_idx` - AI review status filtering
- `block_responses_auto_graded_idx` - Auto-graded filtering

#### API Keys Table
- `api_keys_client_id_idx` - Client-based API key queries
- `api_keys_key_hash_idx` - Key hash lookups
- `api_keys_active_idx` - Active key filtering

#### Webhook Events Table
- `webhook_events_api_key_id_idx` - API key-based webhook queries
- `webhook_events_event_type_idx` - Event type filtering
- `webhook_events_status_idx` - Status filtering
- `webhook_events_created_at_idx` - Creation date queries
- `webhook_events_status_created_idx` - Combined status-created queries

#### Platform Settings Table
- `platform_settings_client_id_idx` - Client-based settings queries (already unique, but index helps with joins)

## Migration Steps

### Option 1: Using Drizzle Migrations (Recommended for Production)

1. **Generate Migration Files**
   ```bash
   npm run db:generate
   ```
   This will create migration files in the `migrations/` directory.

2. **Review Migration Files**
   Check the generated migration files to ensure they only add indexes (no data changes).

3. **Apply Migrations to Cloud SQL**
   ```bash
   # Set your Cloud SQL connection string
   export DATABASE_URL="postgresql://user:password@/cloud-sql-instance-ip:5432/database?sslmode=require"
   
   # Apply migrations
   npm run db:push
   ```
   Or use Drizzle's migration runner if you have one set up.

### Option 2: Direct Schema Push (Development/Testing)

If you're in development or testing, you can push the schema directly:

```bash
# Set your Cloud SQL connection string
export DATABASE_URL="postgresql://user:password@/cloud-sql-instance-ip:5432/database?sslmode=require"

# Push schema changes
npm run db:push
```

**Warning**: This will apply all schema changes directly. Use with caution in production.

### Option 3: Manual SQL Migration

If you prefer to apply indexes manually, you can run the following SQL commands on your Cloud SQL instance:

```sql
-- Users indexes
CREATE INDEX IF NOT EXISTS users_email_idx ON users(email);
CREATE INDEX IF NOT EXISTS users_google_id_idx ON users(google_id);
CREATE INDEX IF NOT EXISTS users_active_idx ON users(active);

-- Clients indexes
CREATE INDEX IF NOT EXISTS clients_active_idx ON clients(active);

-- Client Users indexes
CREATE INDEX IF NOT EXISTS client_users_client_id_idx ON client_users(client_id);
CREATE INDEX IF NOT EXISTS client_users_user_id_idx ON client_users(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS client_users_client_user_idx ON client_users(client_id, user_id);

-- User Access Permissions indexes
CREATE INDEX IF NOT EXISTS user_access_permissions_user_id_idx ON user_access_permissions(user_id);
CREATE INDEX IF NOT EXISTS user_access_permissions_client_id_idx ON user_access_permissions(client_id);
CREATE INDEX IF NOT EXISTS user_access_permissions_resource_idx ON user_access_permissions(resource_type, resource_id);
CREATE INDEX IF NOT EXISTS user_access_permissions_user_resource_idx ON user_access_permissions(user_id, resource_type, resource_id);

-- User Invites indexes
CREATE INDEX IF NOT EXISTS user_invites_token_idx ON user_invites(token);
CREATE INDEX IF NOT EXISTS user_invites_email_idx ON user_invites(email);
CREATE INDEX IF NOT EXISTS user_invites_client_id_idx ON user_invites(client_id);
CREATE INDEX IF NOT EXISTS user_invites_expires_at_idx ON user_invites(expires_at);

-- Campaigns indexes
CREATE INDEX IF NOT EXISTS campaigns_client_id_idx ON campaigns(client_id);
CREATE INDEX IF NOT EXISTS campaigns_archived_idx ON campaigns(archived);
CREATE INDEX IF NOT EXISTS campaigns_client_archived_idx ON campaigns(client_id, archived);

-- Projects indexes
CREATE INDEX IF NOT EXISTS projects_campaign_id_idx ON projects(campaign_id);
CREATE INDEX IF NOT EXISTS projects_client_id_idx ON projects(client_id);
CREATE INDEX IF NOT EXISTS projects_archived_idx ON projects(archived);
CREATE INDEX IF NOT EXISTS projects_client_archived_idx ON projects(client_id, archived);

-- Assessments indexes
CREATE INDEX IF NOT EXISTS assessments_project_id_idx ON assessments(project_id);
CREATE INDEX IF NOT EXISTS assessments_client_id_idx ON assessments(client_id);
CREATE INDEX IF NOT EXISTS assessments_public_url_idx ON assessments(public_url);
CREATE INDEX IF NOT EXISTS assessments_status_idx ON assessments(status);
CREATE INDEX IF NOT EXISTS assessments_archived_idx ON assessments(archived);
CREATE INDEX IF NOT EXISTS assessments_client_status_idx ON assessments(client_id, status);
CREATE INDEX IF NOT EXISTS assessments_published_at_idx ON assessments(published_at);

-- Blocks indexes
CREATE INDEX IF NOT EXISTS blocks_assessment_id_idx ON blocks(assessment_id);
CREATE INDEX IF NOT EXISTS blocks_order_idx ON blocks(assessment_id, "order");
CREATE INDEX IF NOT EXISTS blocks_group_id_idx ON blocks(group_id);
CREATE INDEX IF NOT EXISTS blocks_type_idx ON blocks(type);

-- Assessment Submissions indexes
CREATE INDEX IF NOT EXISTS assessment_submissions_assessment_id_idx ON assessment_submissions(assessment_id);
CREATE INDEX IF NOT EXISTS assessment_submissions_client_id_idx ON assessment_submissions(client_id);
CREATE INDEX IF NOT EXISTS assessment_submissions_email_idx ON assessment_submissions(email);
CREATE INDEX IF NOT EXISTS assessment_submissions_status_idx ON assessment_submissions(status);
CREATE INDEX IF NOT EXISTS assessment_submissions_submitted_at_idx ON assessment_submissions(submitted_at);
CREATE INDEX IF NOT EXISTS assessment_submissions_created_at_idx ON assessment_submissions(created_at);
CREATE INDEX IF NOT EXISTS assessment_submissions_assessment_status_idx ON assessment_submissions(assessment_id, status);
CREATE INDEX IF NOT EXISTS assessment_submissions_client_status_idx ON assessment_submissions(client_id, status);

-- Liveness Checks indexes
CREATE INDEX IF NOT EXISTS liveness_checks_submission_id_idx ON liveness_checks(submission_id);
CREATE INDEX IF NOT EXISTS liveness_checks_assessment_id_idx ON liveness_checks(assessment_id);
CREATE INDEX IF NOT EXISTS liveness_checks_client_id_idx ON liveness_checks(client_id);
CREATE INDEX IF NOT EXISTS liveness_checks_passed_idx ON liveness_checks(passed);
CREATE INDEX IF NOT EXISTS liveness_checks_admin_approved_idx ON liveness_checks(admin_approved);
CREATE INDEX IF NOT EXISTS liveness_checks_created_at_idx ON liveness_checks(created_at);

-- Block Responses indexes
CREATE INDEX IF NOT EXISTS block_responses_submission_id_idx ON block_responses(submission_id);
CREATE INDEX IF NOT EXISTS block_responses_block_id_idx ON block_responses(block_id);
CREATE UNIQUE INDEX IF NOT EXISTS block_responses_submission_block_idx ON block_responses(submission_id, block_id);
CREATE INDEX IF NOT EXISTS block_responses_ai_review_status_idx ON block_responses(ai_review_status);
CREATE INDEX IF NOT EXISTS block_responses_auto_graded_idx ON block_responses(auto_graded);

-- API Keys indexes
CREATE INDEX IF NOT EXISTS api_keys_client_id_idx ON api_keys(client_id);
CREATE INDEX IF NOT EXISTS api_keys_key_hash_idx ON api_keys(key_hash);
CREATE INDEX IF NOT EXISTS api_keys_active_idx ON api_keys(active);

-- Webhook Events indexes
CREATE INDEX IF NOT EXISTS webhook_events_api_key_id_idx ON webhook_events(api_key_id);
CREATE INDEX IF NOT EXISTS webhook_events_event_type_idx ON webhook_events(event_type);
CREATE INDEX IF NOT EXISTS webhook_events_status_idx ON webhook_events(status);
CREATE INDEX IF NOT EXISTS webhook_events_created_at_idx ON webhook_events(created_at);
CREATE INDEX IF NOT EXISTS webhook_events_status_created_idx ON webhook_events(status, created_at);

-- Platform Settings indexes
CREATE INDEX IF NOT EXISTS platform_settings_client_id_idx ON platform_settings(client_id);
```

## Performance Considerations

### Index Maintenance

- **Index Size**: These indexes will increase your database storage requirements. Monitor your Cloud SQL storage usage.
- **Write Performance**: Indexes slightly slow down INSERT/UPDATE operations but significantly speed up SELECT queries.
- **Query Performance**: Most queries should see 10-100x performance improvements, especially for:
  - Listing submissions by status
  - Filtering assessments by client and status
  - Looking up users by email or Google ID
  - Finding blocks within an assessment

### Cloud SQL Specific Optimizations

1. **Connection Pooling**: Use Cloud SQL Proxy or PgBouncer for connection pooling to reduce connection overhead.

2. **Read Replicas**: Consider using Cloud SQL read replicas for read-heavy workloads (submission reviews, reporting).

3. **Instance Sizing**: Monitor your Cloud SQL instance performance after migration. You may be able to downsize if queries are faster, or may need to upsize if write operations slow down.

4. **Maintenance Windows**: Schedule index creation during low-traffic periods if possible.

## Verification

After applying the indexes, verify they were created:

```sql
-- List all indexes
SELECT 
    schemaname,
    tablename,
    indexname,
    indexdef
FROM pg_indexes
WHERE schemaname = 'public'
ORDER BY tablename, indexname;
```

Or check a specific table:

```sql
-- Check indexes on assessment_submissions
SELECT indexname, indexdef
FROM pg_indexes
WHERE tablename = 'assessment_submissions';
```

## Rollback

If you need to rollback the indexes (not recommended unless there are issues):

```sql
-- Example: Drop a specific index
DROP INDEX IF EXISTS users_email_idx;
```

**Note**: Dropping indexes will not affect your data, only query performance.

## Next Steps

1. Apply the migration using one of the methods above
2. Monitor query performance in your application
3. Check Cloud SQL metrics for CPU, memory, and storage usage
4. Consider adding additional indexes based on your specific query patterns

## Support

If you encounter any issues during migration:

1. Check Cloud SQL logs for errors
2. Verify your connection string format
3. Ensure your Cloud SQL user has CREATE INDEX permissions
4. Review the generated migration files for any issues

For more information on Google Cloud SQL, see the [official documentation](https://cloud.google.com/sql/docs/postgres).

