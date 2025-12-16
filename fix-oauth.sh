#!/bin/bash

# Fix OAuth Error 400 - Redirect URI Mismatch
# This script ensures Cloud Run has the correct environment variables
# and verifies OAuth client configuration

PROJECT_ID="cortex-481317"
SERVICE_NAME="cortex"
REGION="us-west1"
CALLBACK_URL="https://cortex-916037870846.us-west1.run.app/api/auth/google/callback"
APP_BASE_URL="https://cortex-916037870846.us-west1.run.app"
FRONTEND_URL="https://cortex-916037870846.us-west1.run.app"

echo "=== Fixing OAuth Configuration ==="
echo ""

# Step 1: Update Cloud Run environment variables
echo "1. Updating Cloud Run environment variables..."
gcloud run services update $SERVICE_NAME \
  --region=$REGION \
  --project=$PROJECT_ID \
  --update-env-vars="GOOGLE_CALLBACK_URL=$CALLBACK_URL,APP_BASE_URL=$APP_BASE_URL,FRONTEND_URL=$FRONTEND_URL" \
  --quiet

if [ $? -eq 0 ]; then
  echo "✅ Cloud Run environment variables updated successfully"
else
  echo "❌ Failed to update Cloud Run environment variables"
  exit 1
fi

echo ""
echo "2. Verifying environment variables..."
gcloud run services describe $SERVICE_NAME \
  --region=$REGION \
  --project=$PROJECT_ID \
  --format="value(spec.template.spec.containers[0].env)" | grep -E "GOOGLE_CALLBACK_URL|APP_BASE_URL|FRONTEND_URL"

echo ""
echo "3. Checking OAuth Client configuration..."
echo "   Please verify in Google Cloud Console:"
echo "   https://console.cloud.google.com/apis/credentials?project=$PROJECT_ID"
echo ""
echo "   The OAuth 2.0 Client ID must have:"
echo "   - Authorized redirect URI: $CALLBACK_URL"
echo "   - Authorized JavaScript origin: $APP_BASE_URL"
echo ""

echo "4. After deployment, test the debug endpoint:"
echo "   https://cortex-916037870846.us-west1.run.app/api/auth/debug"
echo ""
echo "5. Check Cloud Run logs for OAuth configuration:"
echo "   gcloud logging read \"resource.type=cloud_run_revision AND resource.labels.service_name=$SERVICE_NAME\" --limit=50 --project=$PROJECT_ID"
echo ""

echo "=== Done ==="
echo "The service will restart automatically with the new environment variables."
echo "Wait a few seconds, then try logging in again."

