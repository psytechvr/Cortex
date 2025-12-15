# Google Cloud Deployment Guide

This guide will walk you through deploying **Cortex** to Google Cloud Platform (GCP) step by step. **You don't need a custom domain to get started** - we'll use Google Cloud's default domain (format: `https://your-service-xxxxx.run.app`) which works perfectly fine for production use.

> **Note:** All necessary files (`Dockerfile`, `.dockerignore`, `cloudbuild.yaml`) have been created in your project root. You're ready to deploy!

## 📋 Prerequisites

Before starting, you'll need:
1. A Google Cloud account (sign up at https://cloud.google.com)
2. A credit card (Google Cloud offers $300 free credits for new accounts)
3. Your GitHub repository URL
4. Basic familiarity with command line

## 🎯 Deployment Architecture

We'll deploy using:
- **Cloud Run**: For the application (serverless, auto-scaling)
- **Cloud SQL**: For PostgreSQL database (managed database)
- **Cloud Storage**: For media files (optional, can use local storage initially)
- **Secret Manager**: For sensitive keys (encryption keys, API keys)
- **Cloud Build**: For automated builds from GitHub

## 📝 Step-by-Step Deployment

### Step 1: Create a Google Cloud Project

1. Go to [Google Cloud Console](https://console.cloud.google.com)
2. Click the project dropdown at the top
3. Click "New Project"
4. Enter project name: `cortex` (or your preferred name)
5. Click "Create"
6. Wait for the project to be created, then select it

### Step 2: Enable Required APIs

1. In the Cloud Console, go to "APIs & Services" > "Library"
2. Search for and enable these APIs (click each, then click "Enable"):
   - **Cloud Run API**
   - **Cloud SQL Admin API**
   - **Cloud Storage API**
   - **Secret Manager API**
   - **Cloud Build API**
   - **Cloud Resource Manager API**

### Step 3: Set Up Cloud SQL (PostgreSQL Database)

1. Go to "SQL" in the Cloud Console
2. Click "Create Instance"
3. Choose **PostgreSQL**
4. Set instance ID: `cortex-db`
5. Set password: **Generate a strong password** (save it securely!)
6. Choose region: Select a region close to you (e.g., `us-central1`)
7. Choose machine type: `db-f1-micro` (free tier) or `db-g1-small` (recommended for production)
8. Click "Create Instance"
9. Wait 5-10 minutes for the instance to be created

**Configure Database Access:**
1. Once created, click on your instance
2. Go to "Connections" tab
3. Click "Add Network"
4. Add `0.0.0.0/0` (allows connections from anywhere - we'll restrict this later)
5. Click "Done"

**Create Database:**
1. Go to "Databases" tab
2. Click "Create Database"
3. Name: `cortex` (or `cortex_db`)
4. Click "Create"

**Apply Database Schema:**
After creating the database, you'll need to apply the schema with performance indexes. See `GOOGLE_CLOUD_SQL_MIGRATION.md` for detailed instructions on:
- Applying the optimized schema with 50+ performance indexes
- Migration options (Drizzle migrations, direct push, or manual SQL)
- Performance considerations for Cloud SQL

### Step 4: Set Up Secret Manager

1. Go to "Secret Manager" in Cloud Console
2. Click "Create Secret"
3. Secret name: `encryption-key`
4. Secret value: Generate a 32+ character random string (you can use: `openssl rand -base64 32` in terminal)
5. Click "Create Secret"

**Create Additional Secrets (Required for production):**
- `JWT_SECRET` - For JWT token signing (required)
- `SESSION_SECRET` - For session management (required)
- `ENCRYPTION_KEY` - For API key encryption (required, already created above as `encryption-key` - rename to `ENCRYPTION_KEY` or update code)
- `POSTGRES_USER` - Database username (if not using DATABASE_URL)
- `POSTGRES_PASSWORD` - Database password (if not using DATABASE_URL)
- `POSTGRES_HOST` - Database host (if not using Cloud SQL Unix socket)
- `POSTGRES_DB` - Database name (if not using DATABASE_URL)
- `GOOGLE_CLIENT_ID` - If using Google OAuth
- `GOOGLE_CLIENT_SECRET` - If using Google OAuth

**Note:** The application automatically uses Google Secret Manager in production (when running on GCP). 
Secrets are loaded from Secret Manager with fallback to environment variables for local development.

### Step 5: Set Up Cloud Storage (Optional - for media files)

1. Go to "Cloud Storage" in Cloud Console
2. Click "Create Bucket"
3. Bucket name: `cortex-media-[your-project-id]` (must be globally unique)
4. Choose location type: `Region`
5. Select region: Same as your Cloud SQL instance
6. Click "Create"

### Step 6: Prepare Your Code for Deployment

**Create a Dockerfile:**

Create a file named `Dockerfile` in your project root:

```dockerfile
# Build stage
FROM node:18-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY client/package*.json ./client/

# Install dependencies
RUN npm ci

# Copy source code
COPY . .

# Build the application
RUN npm run build

# Production stage
FROM node:18-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY client/package*.json ./client/

# Install production dependencies only
RUN npm ci --only=production

# Copy built files from builder
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/client/dist ./client/dist

# Expose port
EXPOSE 8080

# Set environment to production
ENV NODE_ENV=production

# Start the server
CMD ["node", "dist/server/index.js"]
```

**Create `.dockerignore`:**

```
node_modules
.git
.env
.env.local
dist
client/dist
*.log
.DS_Store
```

**Create `cloudbuild.yaml` for Cloud Build:**

```yaml
steps:
  # Build the container image
  - name: 'gcr.io/cloud-builders/docker'
    args: ['build', '-t', 'gcr.io/$PROJECT_ID/cortex:$COMMIT_SHA', '.']
  
  # Push the container image
  - name: 'gcr.io/cloud-builders/docker'
    args: ['push', 'gcr.io/$PROJECT_ID/cortex:$COMMIT_SHA']
  
  # Deploy to Cloud Run
  - name: 'gcr.io/cloud-builders/gcloud'
    args:
      - 'run'
      - 'deploy'
      - 'cortex'
      - '--image'
      - 'gcr.io/$PROJECT_ID/cortex:$COMMIT_SHA'
      - '--region'
      - 'us-central1'
      - '--platform'
      - 'managed'
      - '--allow-unauthenticated'

images:
  - 'gcr.io/$PROJECT_ID/cortex:$COMMIT_SHA'
```

### Step 7: Get Database Connection Details

1. Go to your Cloud SQL instance
2. Click on the instance name
3. Note the **Connection name** (format: `project-id:region:instance-id`)
4. Note the **Public IP address** (or Private IP if using VPC)

### Step 8: Configure Environment Variables

You'll need to set these environment variables in Cloud Run. We'll do this during deployment.

**Required Variables:**
- `DATABASE_URL` - PostgreSQL connection string
- `ENCRYPTION_KEY` - From Secret Manager
- `JWT_SECRET` - Generate a random string
- `NODE_ENV=production`
- `PORT=8080`

**Optional Variables:**
- `STORAGE_PROVIDER=gcs` - If using Cloud Storage
- `GCS_BUCKET_NAME` - Your bucket name
- `GCS_PROJECT_ID` - Your project ID
- `CORS_ORIGIN` - Your Cloud Run URL (we'll get this after deployment)
- `FRONTEND_URL` - Your Cloud Run URL

### Step 9: Build and Push Docker Image

**Option A: Using Cloud Build (Recommended)**

1. Go to "Cloud Build" > "Triggers"
2. Click "Create Trigger"
3. Name: `cortex-deploy`
4. Source: Connect your GitHub repository
5. Branch: `main` (or your main branch)
6. Configuration: Cloud Build configuration file
7. Location: `cloudbuild.yaml`
8. Click "Create"
9. Push a commit to trigger the build, or click "Run" to test

**Option B: Manual Build**

```bash
# Install Google Cloud SDK if you haven't
# https://cloud.google.com/sdk/docs/install

# Authenticate
gcloud auth login

# Set your project
gcloud config set project YOUR_PROJECT_ID

# Build and push
gcloud builds submit --tag gcr.io/YOUR_PROJECT_ID/assessment-builder

# Deploy to Cloud Run
gcloud run deploy cortex \
  --image gcr.io/YOUR_PROJECT_ID/cortex \
  --platform managed \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,PORT=8080" \
  --set-secrets "ENCRYPTION_KEY=encryption-key:latest" \
  --add-cloudsql-instances YOUR_CONNECTION_NAME
```

### Step 10: Deploy to Cloud Run

1. Go to "Cloud Run" in Cloud Console
2. Click "Create Service"
3. Service name: `cortex`
4. Region: Same as your Cloud SQL instance
5. Container image: Select the image you built
6. Click "Next"

**Configure Service:**
1. **Container** tab:
   - Port: `8080`
   - Environment variables: Add all required variables
   - Secrets: Add `ENCRYPTION_KEY` from Secret Manager

2. **Connections** tab:
   - Cloud SQL connections: Select your database instance

3. **Security** tab:
   - Allow unauthenticated invocations: **Yes** (for now)

4. Click "Create"

### Step 11: Set Up Database Connection

**Get Connection String:**

Your `DATABASE_URL` should be:
```
postgresql://postgres:YOUR_PASSWORD@/assessmentbuilder?host=/cloudsql/YOUR_CONNECTION_NAME
```

Or using public IP:
```
postgresql://postgres:YOUR_PASSWORD@PUBLIC_IP:5432/assessmentbuilder
```

**Update Cloud Run Service:**
1. Go to Cloud Run > Your service
2. Click "Edit & Deploy New Revision"
3. Go to "Variables & Secrets"
4. Add `DATABASE_URL` with your connection string
5. Click "Deploy"

### Step 12: Run Database Migrations

**Important:** The schema includes 50+ performance indexes optimized for Cloud SQL. **See `GOOGLE_CLOUD_SQL_MIGRATION.md` for complete migration instructions and all available options.**

**Option A: Using Cloud Shell**

1. Go to Cloud Console > Cloud Shell (icon in top right)
2. Clone your repository:
   ```bash
   git clone YOUR_GITHUB_REPO_URL
   cd AssessmentBuilder
   ```
3. Install dependencies:
   ```bash
   npm install
   ```
4. Set DATABASE_URL:
   ```bash
   export DATABASE_URL="postgresql://postgres:PASSWORD@PUBLIC_IP:5432/assessmentbuilder"
   ```
5. Apply schema with performance indexes:
   ```bash
   npm run db:push
   ```

**Option B: Using Cloud Run Job (Recommended for Production)**

1. Create a Cloud Run Job for migrations
2. Use the same container image
3. Set command: `npm run db:push`
4. Run the job

**For Production:** Consider using Drizzle migrations (see `GOOGLE_CLOUD_SQL_MIGRATION.md` Option 1) for better control and rollback capabilities.

### Step 13: Access Your Application

1. Go to Cloud Run > Your service
2. Copy the **Service URL** (format: `https://cortex-xxxxx.run.app`)
3. Open it in your browser
4. Your application should be live!

### Step 14: Configure CORS and Frontend URL

1. Go to Cloud Run > Your service > Edit
2. Add environment variable:
   - `CORS_ORIGIN`: Your Cloud Run URL
   - `FRONTEND_URL`: Your Cloud Run URL
3. Click "Deploy"

### Step 15: Set Up Continuous Deployment (Optional)

If you created a Cloud Build trigger, every push to your main branch will automatically:
1. Build a new Docker image
2. Deploy to Cloud Run

## 🔒 Security Best Practices

### 1. Restrict Database Access
- Remove `0.0.0.0/0` from authorized networks
- Use Cloud SQL Proxy or Private IP only
- Add only Cloud Run's IP ranges

### 2. Use Secret Manager
- Store all sensitive values in Secret Manager
- Reference secrets in Cloud Run environment variables

### 3. Enable Authentication (Optional)
- Set Cloud Run to require authentication
- Use Identity-Aware Proxy (IAP) for admin access

### 4. Set Up Custom Domain (Later)
- Go to Cloud Run > Your service > Manage Custom Domains
- Add your domain
- Update DNS records as instructed

## 📊 Monitoring and Logging

1. **Cloud Logging**: View logs in "Logs Explorer"
2. **Cloud Monitoring**: Set up alerts in "Monitoring"
3. **Error Reporting**: Enable in "Error Reporting"

## 💰 Cost Estimation

**Free Tier (First 3 months):**
- Cloud Run: 2 million requests/month free
- Cloud SQL: `db-f1-micro` instance free
- Cloud Storage: 5GB free
- Secret Manager: 6 secrets free

**After Free Tier (Estimated Monthly):**
- Cloud Run: ~$10-30 (depending on traffic)
- Cloud SQL: ~$7-25 (depending on instance size)
- Cloud Storage: ~$0.02/GB
- Total: ~$20-60/month for moderate usage

## 🐛 Troubleshooting

### Database Connection Issues
- Check Cloud SQL instance is running
- Verify connection name is correct
- Check authorized networks
- Verify password is correct

### Application Not Starting
- Check Cloud Run logs
- Verify environment variables are set
- Check container logs in Cloud Logging

### Build Failures
- Check Cloud Build logs
- Verify Dockerfile is correct
- Check package.json dependencies

## 📚 Next Steps

1. **Set up custom domain** (when ready)
2. **Configure SSL certificate** (automatic with Cloud Run)
3. **Set up monitoring alerts**
4. **Configure backup strategy** for Cloud SQL
5. **Set up staging environment**

## 🆘 Getting Help

- Google Cloud Documentation: https://cloud.google.com/docs
- Cloud Run Docs: https://cloud.google.com/run/docs
- Cloud SQL Docs: https://cloud.google.com/sql/docs

---

**Note:** This guide assumes you're deploying from scratch. If you need help with any specific step, refer to the Google Cloud documentation or reach out for assistance.

