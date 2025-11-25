# Alchemist - Google Cloud Deployment Checklist

Use this checklist to track your deployment progress.

## Pre-Deployment Setup

- [ ] Created Google Cloud account
- [ ] Created new GCP project
- [ ] Enabled required APIs:
  - [ ] Cloud Run API
  - [ ] Cloud SQL Admin API
  - [ ] Cloud Storage API (if using GCS)
  - [ ] Secret Manager API
  - [ ] Cloud Build API
  - [ ] Cloud Resource Manager API

## Database Setup

- [ ] Created Cloud SQL PostgreSQL instance
- [ ] Set strong database password (saved securely)
- [ ] Created database: `alchemist` (or `alchemist_db`)
- [ ] Configured authorized networks (or using Cloud SQL Proxy)
- [ ] Noted connection name and IP address

## Secrets Setup

- [ ] Created `encryption-key` secret in Secret Manager
- [ ] Created `jwt-secret` secret (optional but recommended)
- [ ] Created `session-secret` secret (optional but recommended)
- [ ] Created Google OAuth secrets (if using OAuth)

## Storage Setup (Optional)

- [ ] Created Cloud Storage bucket
- [ ] Noted bucket name
- [ ] Configured bucket permissions

## Code Preparation

- [ ] Dockerfile created and tested locally (optional)
- [ ] `.dockerignore` file created
- [ ] `cloudbuild.yaml` created (for CI/CD)
- [ ] Code pushed to GitHub

## Build & Deploy

- [ ] Connected GitHub repository to Cloud Build
- [ ] Created Cloud Build trigger
- [ ] Built Docker image successfully
- [ ] Deployed to Cloud Run
- [ ] Configured Cloud Run environment variables:
  - [ ] `DATABASE_URL`
  - [ ] `ENCRYPTION_KEY` (from Secret Manager)
  - [ ] `JWT_SECRET`
  - [ ] `NODE_ENV=production`
  - [ ] `PORT=8080`
  - [ ] `CORS_ORIGIN` (your Cloud Run URL)
  - [ ] `FRONTEND_URL` (your Cloud Run URL)
- [ ] Connected Cloud SQL instance to Cloud Run service

## Database Migration

- [ ] Ran database migrations (`npm run db:push`)
- [ ] Verified tables created successfully
- [ ] Tested database connection

## Testing

- [ ] Application accessible at Cloud Run URL
- [ ] Can create campaigns/projects/assessments
- [ ] Can take assessments
- [ ] Can review submissions
- [ ] Database operations working
- [ ] Media uploads working (if applicable)

## Post-Deployment

- [ ] Updated CORS_ORIGIN and FRONTEND_URL with actual URL
- [ ] Set up monitoring alerts
- [ ] Configured backup strategy for Cloud SQL
- [ ] Documented deployment process
- [ ] Shared Cloud Run URL with team

## Security Hardening (Optional)

- [ ] Restricted database access (removed 0.0.0.0/0)
- [ ] Set up Cloud SQL Proxy or Private IP
- [ ] Enabled Cloud Run authentication (if needed)
- [ ] Set up Identity-Aware Proxy (if needed)
- [ ] Configured custom domain (when ready)

## Custom Domain (Future)

- [ ] Purchased domain
- [ ] Added custom domain to Cloud Run
- [ ] Updated DNS records
- [ ] Verified SSL certificate (automatic with Cloud Run)
- [ ] Updated CORS_ORIGIN and FRONTEND_URL

---

**Quick Reference:**

- Cloud Run URL: `https://alchemist-xxxxx.run.app`
- Database Connection: `postgresql://postgres:PASSWORD@/alchemist?host=/cloudsql/CONNECTION_NAME`
- Project ID: `your-project-id`
- Region: `us-central1` (or your chosen region)

