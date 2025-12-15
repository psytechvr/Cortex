# Cortex - Google Cloud Setup Walkthrough

Let's set up Cortex on Google Cloud together, step by step! 🚀

## Step 1: Create Google Cloud Account & Project

**What we're doing:** Setting up your Google Cloud account and creating a project.

1. **Go to Google Cloud Console:**
   - Visit: https://console.cloud.google.com
   - Sign in with your Google account (or create one)

2. **Create a New Project:**
   - Click the project dropdown at the top (it might say "Select a project" or show a project name)
   - Click "New Project"
   - **Project Name:** `cortex` (or `cortex-platform`)
   - **Organization:** Leave as default (or select if you have one)
   - Click "Create"
   - Wait 10-30 seconds for the project to be created

3. **Select Your Project:**
   - Click the project dropdown again
   - Select the project you just created

**✅ Checkpoint:** You should now see your project name in the top bar.

---

## Step 2: Enable Required APIs

**What we're doing:** Enabling the Google Cloud services we need.

1. **Go to APIs & Services:**
   - In the left sidebar, click "APIs & Services" > "Library"
   - Or search for "APIs & Services" in the top search bar

2. **Enable Each API** (click each one, then click "Enable"):
   
   **a) Cloud Run API**
   - Search: `Cloud Run API`
   - Click on it
   - Click "Enable"
   - Wait for it to enable
   
   **b) Cloud SQL Admin API**
   - Search: `Cloud SQL Admin API`
   - Click "Enable"
   
   **c) Cloud Storage API**
   - Search: `Cloud Storage API`
   - Click "Enable"
   
   **d) Secret Manager API**
   - Search: `Secret Manager API`
   - Click "Enable"
   
   **e) Cloud Build API**
   - Search: `Cloud Build API`
   - Click "Enable"
   
   **f) Cloud Resource Manager API**
   - Search: `Cloud Resource Manager API`
   - Click "Enable"

**✅ Checkpoint:** All 6 APIs should be enabled. You can verify by going to "APIs & Services" > "Enabled APIs".

---

## Step 3: Set Up Cloud SQL (PostgreSQL Database)

**What we're doing:** Creating a managed PostgreSQL database for Cortex.

1. **Go to Cloud SQL:**
   - In the left sidebar, click "SQL" (under "Databases")
   - Or search for "Cloud SQL" in the top search bar

2. **Create Instance:**
   - Click "Create Instance"
   - Click "Choose PostgreSQL"

3. **Configure Instance:**
   - **Instance ID:** `cortex-db`
   - **Password:** Click "Generate" to create a strong password
     - **⚠️ IMPORTANT:** Copy this password and save it securely! You'll need it later.
     - Or create your own strong password (at least 12 characters)
   - **Database Version:** Leave as default (PostgreSQL 15 or 16)
   - **Region:** Choose closest to you (e.g., `us-central1`, `us-east1`, `europe-west1`)
     - **Note:** Remember this region - we'll use it for other services too

4. **Configure Machine:**
   - **Machine Type:** 
     - For testing: `db-f1-micro` (free tier, but limited)
     - For production: `db-g1-small` (recommended, ~$7/month)
   - Click "Create Instance"
   - **Wait 5-10 minutes** for the instance to be created

5. **Configure Database Access:**
   - Once created, click on your instance name (`cortex-db`)
   - Go to "Connections" tab
   - Under "Authorized networks," click "Add Network"
   - **Network:** `0.0.0.0/0` (allows connections from anywhere)
     - **Note:** We'll restrict this later for security
   - **Name:** `all-networks` (or any name)
   - Click "Done"

6. **Create Database:**
   - Go to "Databases" tab
   - Click "Create Database"
   - **Database name:** `cortex` (or `cortex_db`)
   - Click "Create"

7. **Get Connection Details:**
   - Go to "Overview" tab
   - **Note down:**
     - **Connection name:** (format: `project-id:region:instance-id`)
     - **Public IP address:** (you'll see this in the instance details)

**✅ Checkpoint:** You should have:
- Database instance created
- Database created
- Connection name noted
- Public IP address noted
- Database password saved securely

---

## Step 4: Set Up Secret Manager

**What we're doing:** Creating secure storage for sensitive keys.

1. **Go to Secret Manager:**
   - In the left sidebar, click "Secret Manager" (under "Security")
   - Or search for "Secret Manager"

2. **Create Encryption Key Secret:**
   - Click "Create Secret"
   - **Name:** `encryption-key`
   - **Secret value:** 
     - Open a terminal on your computer
     - Run: `openssl rand -base64 32`
     - Copy the output (it's a long random string)
     - Paste it into the "Secret value" field
   - Click "Create Secret"

3. **Create JWT Secret (Required):**
   - Click "Create Secret" again
   - **Name:** `JWT_SECRET` (must match exactly)
   - **Secret value:** Run `openssl rand -base64 32` again, copy the output
   - Click "Create Secret"

4. **Create Session Secret (Required):**
   - Click "Create Secret" again
   - **Name:** `SESSION_SECRET` (must match exactly)
   - **Secret value:** Run `openssl rand -base64 32` again, copy the output
   - Click "Create Secret"

5. **Create Database Secrets (if not using DATABASE_URL):**
   - If you're using individual POSTGRES_* environment variables instead of DATABASE_URL:
   - Create secrets: `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_HOST`, `POSTGRES_DB`
   - Use the values from your Cloud SQL instance

**Note:** The application automatically detects GCP environment and uses Secret Manager.
In local development, it falls back to environment variables from your `.env` file.

**✅ Checkpoint:** You should have at least `ENCRYPTION_KEY`, `JWT_SECRET`, and `SESSION_SECRET` secrets created.

---

## Step 5: Set Up Cloud Storage (Optional - for Media Files)

**What we're doing:** Creating a bucket for storing media files (videos, images, audio).

**Note:** You can skip this if you want to use local storage initially. You can add this later.

1. **Go to Cloud Storage:**
   - In the left sidebar, click "Cloud Storage" > "Buckets"
   - Or search for "Cloud Storage"

2. **Create Bucket:**
   - Click "Create Bucket"
   - **Name:** `cortex-media-[your-project-id]`
     - Replace `[your-project-id]` with your actual project ID
     - Example: `cortex-media-cortex-123456`
     - **Note:** Bucket names must be globally unique
   - **Location type:** `Region`
   - **Region:** Same as your Cloud SQL instance
   - Click "Create"

**✅ Checkpoint:** Bucket created (or skipped if using local storage).

---

## Step 6: Connect GitHub Repository to Cloud Build

**What we're doing:** Setting up automatic builds and deployments from your GitHub repo.

1. **Go to Cloud Build:**
   - In the left sidebar, click "Cloud Build" > "Triggers"
   - Or search for "Cloud Build"

2. **Connect Repository:**
   - Click "Connect Repository"
   - Select "GitHub (Cloud Build GitHub App)"
   - Click "Continue"
   - Authenticate with GitHub if prompted
   - Select your repository: `AssessmentsBuilder` (or your repo name)
   - Click "Connect"

3. **Create Build Trigger:**
   - Click "Create Trigger"
   - **Name:** `cortex-deploy`
   - **Event:** Push to a branch
   - **Branch:** `^main$` (or your main branch name)
   - **Configuration:** Cloud Build configuration file
   - **Location:** `cloudbuild.yaml`
   - Click "Create"

**✅ Checkpoint:** Cloud Build trigger created. Every push to main will trigger a build.

---

## Step 7: First Build & Deploy

**What we're doing:** Building and deploying Cortex for the first time.

### Option A: Automatic (via GitHub Push)

1. **Push your code to GitHub:**
   ```bash
   git add .
   git commit -m "Ready for Google Cloud deployment"
   git push origin main
   ```

2. **Monitor the Build:**
   - Go to "Cloud Build" > "History"
   - You should see a build starting
   - Click on it to watch the progress
   - Wait 5-10 minutes for the build to complete

### Option B: Manual (via Cloud Console)

1. **Go to Cloud Build:**
   - Click "Cloud Build" > "Triggers"
   - Find your trigger
   - Click "Run" (the play button)

2. **Wait for Build:**
   - Monitor the build in "History"
   - Wait for it to complete

**✅ Checkpoint:** Build should complete successfully. If it fails, check the logs.

---

## Step 8: Configure Cloud Run Service

**What we're doing:** Setting up the Cloud Run service with environment variables and database connection.

1. **Go to Cloud Run:**
   - In the left sidebar, click "Cloud Run"
   - You should see your service `cortex` (or it might be deploying)

2. **Edit Service:**
   - Click on your service name
   - Click "Edit & Deploy New Revision"

3. **Set Environment Variables:**
   - Scroll to "Variables & Secrets"
   - Click "Add Variable" for each:
     
     **Required Variables:**
     - `NODE_ENV` = `production`
     - `PORT` = `8080`
     - `DATABASE_URL` = `postgresql://postgres:YOUR_PASSWORD@PUBLIC_IP:5432/cortex`
       - Replace `YOUR_PASSWORD` with your database password
       - Replace `PUBLIC_IP` with your database public IP
       - Replace `cortex` with your database name
     - `CORS_ORIGIN` = `https://cortex-xxxxx.run.app` (we'll get this URL after first deploy)
     - `FRONTEND_URL` = `https://cortex-xxxxx.run.app` (same as above)

   **Add Secrets:**
   - Click "Add Secret"
   - **Name:** `ENCRYPTION_KEY`
   - **Value:** Select `encryption-key` from dropdown
   - **Version:** `latest`
   - Click "Add"

4. **Connect to Cloud SQL:**
   - Scroll to "Connections"
   - Under "Cloud SQL connections," click "Add Connection"
   - Select your database instance: `cortex-db`
   - Click "Done"

5. **Deploy:**
   - Scroll to bottom
   - Click "Deploy"
   - Wait 2-3 minutes for deployment

**✅ Checkpoint:** Service should be deployed. Note the Service URL.

---

## Step 9: Update Environment Variables with Actual URL

**What we're doing:** Updating CORS and Frontend URL with the actual Cloud Run URL.

1. **Get Your Service URL:**
   - In Cloud Run, click on your service
   - Copy the **Service URL** (format: `https://cortex-xxxxx.run.app`)

2. **Update Environment Variables:**
   - Click "Edit & Deploy New Revision"
   - Update:
     - `CORS_ORIGIN` = Your actual Service URL
     - `FRONTEND_URL` = Your actual Service URL
   - Click "Deploy"

**✅ Checkpoint:** Environment variables updated with actual URL.

---

## Step 10: Run Database Migrations

**What we're doing:** Creating all the database tables.

### Option A: Using Cloud Shell (Easiest)

1. **Open Cloud Shell:**
   - Click the Cloud Shell icon (terminal icon) in the top right
   - Wait for it to open

2. **Clone Your Repository:**
   ```bash
   git clone https://github.com/YOUR_USERNAME/AssessmentsBuilder.git
   cd AssessmentsBuilder
   ```

3. **Install Dependencies:**
   ```bash
   npm install
   ```

4. **Set Database URL:**
   ```bash
   export DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@PUBLIC_IP:5432/cortex"
   ```
   (Replace YOUR_PASSWORD and PUBLIC_IP)

5. **Run Migrations:**
   ```bash
   npm run db:push
   ```

**✅ Checkpoint:** Database tables should be created. Check for any errors.

---

## Step 11: Test Your Deployment

**What we're doing:** Verifying everything works.

1. **Open Your Service URL:**
   - Go to Cloud Run
   - Click on your service
   - Click the Service URL
   - It should open in a new tab

2. **Test the Application:**
   - You should see the Cortex login page
   - Try signing in (if Google OAuth is configured)
   - Or test in development mode

**✅ Checkpoint:** Application should be accessible and working!

---

## 🎉 Congratulations!

Your Cortex platform is now deployed on Google Cloud!

**Your Service URL:** `https://cortex-xxxxx.run.app`

---

## Next Steps (Optional)

- [ ] Set up custom domain (when ready)
- [ ] Configure monitoring alerts
- [ ] Set up database backups
- [ ] Restrict database access (remove 0.0.0.0/0)
- [ ] Configure Cloud Storage for media files
- [ ] Set up staging environment

---

## 🆘 Need Help?

If you encounter any issues:
1. Check Cloud Run logs: Cloud Run > Your Service > Logs
2. Check Cloud Build logs: Cloud Build > History
3. Check database connection: Cloud SQL > Your Instance > Logs

Let me know when you're ready to start, and we'll go through each step together! 🚀

