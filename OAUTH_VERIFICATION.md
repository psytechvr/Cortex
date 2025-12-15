# Google OAuth Configuration Verification Guide

## Quick Debug Endpoint

After deployment, visit: `https://cortex-916037870846.us-west1.run.app/api/auth/debug`

This will show you:
- The callback URL being used
- The actual redirect URI in the Passport strategy
- All environment variables
- Whether there's a mismatch

## Step-by-Step Verification

### 1. Verify Cloud Run Environment Variables

**In Google Cloud Console:**
1. Go to [Cloud Run](https://console.cloud.google.com/run/detail/us-west1/cortex?project=cortex-481317)
2. Click on the `cortex` service
3. Go to the **"Variables & Secrets"** tab
4. Verify these environment variables are set:
   - `GOOGLE_CALLBACK_URL=https://cortex-916037870846.us-west1.run.app/api/auth/google/callback`
   - `APP_BASE_URL=https://cortex-916037870846.us-west1.run.app`
   - `FRONTEND_URL=https://cortex-916037870846.us-west1.run.app`

### 2. Verify Google Cloud Console OAuth Credentials

**In Google Cloud Console:**
1. Go to [APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials?project=cortex-481317)
2. Find your OAuth 2.0 Client ID (the one stored in `google-client-id` secret)
3. Click **Edit** (pencil icon)
4. Verify these settings:

#### Authorized JavaScript origins:
```
https://cortex-916037870846.us-west1.run.app
```

#### Authorized redirect URIs:
```
https://cortex-916037870846.us-west1.run.app/api/auth/google/callback
```

**IMPORTANT:** 
- Must be **exactly** this URL (no trailing slash)
- Must use **https** (not http)
- Must match **exactly** what's in Cloud Run environment variables

### 3. Verify Secret Manager Secrets

**In Google Cloud Console:**
1. Go to [Secret Manager](https://console.cloud.google.com/security/secret-manager?project=cortex-481317)
2. Verify these secrets exist:
   - `google-client-id` - Should contain your OAuth Client ID
   - `google-client-secret` - Should contain your OAuth Client Secret
3. Verify the Cloud Run service account has access:
   - Click on each secret
   - Go to **"Permissions"** tab
   - Verify the Cloud Run service account has `Secret Manager Secret Accessor` role

### 4. Check Cloud Run Logs

After deployment, check logs for these messages:

```
[Passport] GOOGLE_CALLBACK_URL from env: https://cortex-916037870846.us-west1.run.app/api/auth/google/callback
[Passport] Configuring Google OAuth strategy...
[Passport] Callback URL being used: https://cortex-916037870846.us-west1.run.app/api/auth/google/callback
```

If you see `http://localhost:5000` instead, the environment variable isn't being set correctly.

### 5. Test the Debug Endpoint

Visit: `https://cortex-916037870846.us-west1.run.app/api/auth/debug`

Expected output:
```json
{
  "isConfigured": true,
  "callbackURL": "https://cortex-916037870846.us-west1.run.app/api/auth/google/callback",
  "actualRedirectUri": "https://cortex-916037870846.us-west1.run.app/api/auth/google/callback",
  "env": {
    "GOOGLE_CALLBACK_URL": "https://cortex-916037870846.us-west1.run.app/api/auth/google/callback",
    "APP_BASE_URL": "https://cortex-916037870846.us-west1.run.app",
    "FRONTEND_URL": "https://cortex-916037870846.us-west1.run.app",
    "GOOGLE_CLIENT_ID": "SET",
    "GOOGLE_CLIENT_SECRET": "SET"
  },
  "strategyExists": true
}
```

**If `actualRedirectUri` doesn't match `callbackURL`, there's a configuration issue.**

## Common Issues and Fixes

### Issue: `redirect_uri_mismatch` error

**Possible causes:**
1. Callback URL not registered in Google Cloud Console
2. Environment variable not set in Cloud Run
3. Trailing slash mismatch (e.g., `/callback` vs `/callback/`)
4. Protocol mismatch (http vs https)

**Fix:**
1. Check the debug endpoint to see what URL is being sent
2. Add that exact URL to Google Cloud Console → OAuth Credentials → Authorized redirect URIs
3. Ensure Cloud Run has `GOOGLE_CALLBACK_URL` environment variable set

### Issue: Environment variable shows `NOT_SET` in debug endpoint

**Fix:**
1. Go to Cloud Run service → Variables & Secrets
2. Add `GOOGLE_CALLBACK_URL` environment variable
3. Redeploy or restart the service

### Issue: `actualRedirectUri` shows `localhost:5000`

**Fix:**
1. The environment variable isn't being read correctly
2. Check Cloud Run logs to see if `GOOGLE_CALLBACK_URL` is set
3. Verify `cloudbuild.yaml` has the correct `--set-env-vars` configuration
4. Redeploy the service

## Using Google Workspace OAuth2 Developer Tools Extension

If you have the extension installed in Cursor:

1. Open the extension panel
2. Navigate to OAuth configuration
3. Verify:
   - Client ID matches what's in Secret Manager
   - Redirect URI matches: `https://cortex-916037870846.us-west1.run.app/api/auth/google/callback`
   - Authorized origins include: `https://cortex-916037870846.us-west1.run.app`

## Manual Verification Commands

If you have `gcloud` CLI installed:

```bash
# Check Cloud Run environment variables
gcloud run services describe cortex --region=us-west1 --project=cortex-481317 --format="value(spec.template.spec.containers[0].env)"

# Check OAuth credentials
gcloud auth application-default print-access-token

# View Cloud Run logs
gcloud logging read "resource.type=cloud_run_revision AND resource.labels.service_name=cortex" --limit=50 --project=cortex-481317
```

