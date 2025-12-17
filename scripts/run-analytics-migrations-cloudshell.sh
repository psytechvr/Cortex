#!/bin/bash
# Analytics Migrations Script for Google Cloud Shell
# This script downloads migration files and runs them on Cloud SQL

set -e

echo "🚀 Starting analytics migrations on Cloud SQL..."
echo ""

# Create temporary directory for migrations
TEMP_DIR=$(mktemp -d)
cd "$TEMP_DIR"
echo "📁 Working directory: $TEMP_DIR"
echo ""

# Download migration files from GitHub
echo "📥 Downloading migration files..."
curl -s -O https://raw.githubusercontent.com/psytechvr/Cortex/main/migrations/001_analytics_schema.sql
curl -s -O https://raw.githubusercontent.com/psytechvr/Cortex/main/migrations/002_analytics_views.sql
curl -s -O https://raw.githubusercontent.com/psytechvr/Cortex/main/migrations/003_analytics_refresh.sql
curl -s -O https://raw.githubusercontent.com/psytechvr/Cortex/main/migrations/004_export_functions.sql
curl -s -O https://raw.githubusercontent.com/psytechvr/Cortex/main/migrations/005_analytics_indexes.sql

echo "✅ Migration files downloaded"
echo ""

# Get database credentials from Secret Manager
echo "🔐 Retrieving database credentials from Secret Manager..."
POSTGRES_USER=$(gcloud secrets versions access latest --secret="POSTGRES_USER" 2>/dev/null || echo "")
POSTGRES_PASSWORD=$(gcloud secrets versions access latest --secret="POSTGRES_PASSWORD" 2>/dev/null || echo "")
POSTGRES_DB=$(gcloud secrets versions access latest --secret="POSTGRES_DB" 2>/dev/null || echo "")
DB_INSTANCE_CONNECTION_NAME=$(gcloud secrets versions access latest --secret="DB_INSTANCE_CONNECTION_NAME" 2>/dev/null || echo "")

# If secrets not found, try alternative names
if [ -z "$POSTGRES_USER" ]; then
  POSTGRES_USER=$(gcloud secrets versions access latest --secret="postgres_user" 2>/dev/null || echo "")
fi
if [ -z "$POSTGRES_PASSWORD" ]; then
  POSTGRES_PASSWORD=$(gcloud secrets versions access latest --secret="postgres_password" 2>/dev/null || echo "")
fi
if [ -z "$POSTGRES_DB" ]; then
  POSTGRES_DB=$(gcloud secrets versions access latest --secret="postgres_db" 2>/dev/null || echo "")
fi
if [ -z "$DB_INSTANCE_CONNECTION_NAME" ]; then
  DB_INSTANCE_CONNECTION_NAME=$(gcloud secrets versions access latest --secret="db_instance_connection_name" 2>/dev/null || echo "")
fi

# Check if we have required credentials
if [ -z "$POSTGRES_USER" ] || [ -z "$POSTGRES_PASSWORD" ] || [ -z "$POSTGRES_DB" ]; then
  echo "❌ Error: Could not retrieve database credentials from Secret Manager"
  echo ""
  echo "Please set them manually:"
  echo "  export POSTGRES_USER='your_user'"
  echo "  export POSTGRES_PASSWORD='your_password'"
  echo "  export POSTGRES_DB='your_database'"
  echo "  export DB_INSTANCE_CONNECTION_NAME='project:region:instance' (optional, for Unix socket)"
  echo ""
  echo "Or provide them when prompted."
  echo ""
  read -p "Enter POSTGRES_USER: " POSTGRES_USER
  read -sp "Enter POSTGRES_PASSWORD: " POSTGRES_PASSWORD
  echo ""
  read -p "Enter POSTGRES_DB: " POSTGRES_DB
  read -p "Enter DB_INSTANCE_CONNECTION_NAME (or press Enter to use IP): " DB_INSTANCE_CONNECTION_NAME
fi

# Construct database URL
if [ -n "$DB_INSTANCE_CONNECTION_NAME" ]; then
  # Use Unix socket (Cloud SQL Proxy)
  echo "🔌 Using Unix socket connection: /cloudsql/$DB_INSTANCE_CONNECTION_NAME"
  DATABASE_URL="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@/${POSTGRES_DB}?host=/cloudsql/${DB_INSTANCE_CONNECTION_NAME}"
  
  # Check if Cloud SQL Proxy is needed
  if [ ! -S "/cloudsql/$DB_INSTANCE_CONNECTION_NAME" ]; then
    echo "⚠️  Unix socket not found. Starting Cloud SQL Proxy..."
    echo "   (This will run in the background)"
    
    # Download Cloud SQL Proxy if not present
    if [ ! -f cloud-sql-proxy ]; then
      echo "📥 Downloading Cloud SQL Proxy..."
      curl -o cloud-sql-proxy https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.8.0/cloud-sql-proxy.linux.amd64
      chmod +x cloud-sql-proxy
    fi
    
    # Start proxy in background
    ./cloud-sql-proxy "$DB_INSTANCE_CONNECTION_NAME" &
    PROXY_PID=$!
    sleep 3
    
    # Update connection string to use local socket
    DATABASE_URL="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:5432/${POSTGRES_DB}"
  fi
else
  # Use public IP (need to get from Cloud SQL)
  echo "🌐 Using public IP connection"
  read -p "Enter Cloud SQL instance IP address: " POSTGRES_HOST
  DATABASE_URL="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${POSTGRES_HOST}:5432/${POSTGRES_DB}"
fi

# Install psql if not available
if ! command -v psql &> /dev/null; then
  echo "📦 Installing PostgreSQL client..."
  sudo apt-get update -qq
  sudo apt-get install -y -qq postgresql-client
fi

echo ""
echo "🔗 Connecting to database..."
echo ""

# Run migrations in order
MIGRATIONS=(
  "001_analytics_schema.sql"
  "002_analytics_views.sql"
  "003_analytics_refresh.sql"
  "004_export_functions.sql"
  "005_analytics_indexes.sql"
)

for migration in "${MIGRATIONS[@]}"; do
  echo "📄 Running $migration..."
  if psql "$DATABASE_URL" -f "$migration" -q; then
    echo "✅ $migration completed successfully"
  else
    echo "❌ Error running $migration"
    exit 1
  fi
  echo ""
done

# Verify migrations
echo "🔍 Verifying migrations..."
psql "$DATABASE_URL" -c "
SELECT 'Views:' as type, COUNT(*) as count 
FROM information_schema.views 
WHERE table_schema = 'public' 
AND (table_name LIKE '%analytics%' OR table_name LIKE '%super_admin%' OR table_name LIKE '%client_usage%')
UNION ALL
SELECT 'Tables:', COUNT(*) 
FROM information_schema.tables 
WHERE table_schema = 'public' 
AND (table_name = 'client_daily_metrics' OR table_name = 'client_monthly_metrics');
" -t

# Cleanup
if [ -n "$PROXY_PID" ]; then
  echo ""
  echo "🛑 Stopping Cloud SQL Proxy..."
  kill $PROXY_PID 2>/dev/null || true
fi

cd - > /dev/null
rm -rf "$TEMP_DIR"

echo ""
echo "🎉 All analytics migrations completed successfully!"
echo ""
echo "✅ Analytics dashboard should now work in your application!"

