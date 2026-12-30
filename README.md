# Cortex

A comprehensive web platform for building and delivering modular assessments. Admins create assessments using an intuitive drag-and-drop interface with multiple block types. End users receive unique links to complete assessments, and admins can review submissions, grade responses, and export data. The platform includes API endpoints compatible with n8n for automated AI evaluation.

## ✨ Features

### Assessment Builder
- **Drag-and-Drop Interface**: Intuitive block-based assessment creation
- **AI-Powered Assessment Generation**: 
  - Generate complete assessments using AI (OpenAI, Google Gemini, or OpenRouter)
  - Configure by job role, description, skills, and difficulty level
  - Select block types to include in generated assessments
  - AI ensures option length consistency to prevent length-based guessing
- **Block Types**: 
  - Multiple choice (single correct answer) with option randomization
  - Multi-select (multiple correct answers) with option randomization
  - Free text responses
  - Coding block (ACE editor with syntax highlighting)
  - LaTeX block (mathematical notation with KaTeX)
  - Audio response recording
  - Video response recording (configurable resolution: 480p, 720p, 1080p)
  - Media stimulus (image/video/audio)
- **Block Configuration**: Title, instructions, required toggle, time limits, scoring, copy/paste prevention, option randomization, video resolution override
- **Preview Mode**: Full-screen preview with progress tracking
- **Versioning**: Draft and published states for assessments
- **Assessment Settings**: Per-assessment configuration for proctoring, full-screen mode, and single-screen requirement
- **Assessment Management**: Clone assessments to duplicate with all blocks, move assessments between projects

### Assessment Delivery
- **Public URLs**: Unique links for each published assessment
- **Media Recording**: Built-in audio and video recording with WebRTC
  - Configurable video resolution (480p, 720p, 1080p) with global and per-block settings
  - Automatic audio extraction and transcription for video/audio responses
- **Progress Tracking**: Visual progress indicators
- **Autosave**: Automatic saving of responses
- **Time Limits**: Per-block time limits with automatic progression and expiration enforcement
- **Submission Experience**: Interactive Arkanoid game during assessment submission with levels and points
- **Anti-Cheating Features**:
  - Copy/paste prevention (configurable per block)
  - Video proctoring with eye and face tracking (MediaPipe)
  - Full-screen mode enforcement
  - Single-screen requirement (prevents multiple monitors)
  - Browser compatibility check (Chrome-based/Edge only)
  - Tab/window switching detection
  - Integrity violation logging with screenshots
  - System information capture (browser, OS, device, RAM, screen resolution, IP)
  - **Liveness Verification**: 
    - Webcam-based liveness detection with MediaPipe FaceMesh
    - Landmark-based motion checks and depth-from-motion analysis
    - Random 3-step prompts (look up, smile, move closer/farther, etc.)
    - Face embedding extraction for identity verification during assessment
    - Configurable attempts and pass threshold per assessment
  - **Identity Verification**:
    - Screenshot capture during liveness countdown (640p max resolution)
    - Screenshot capture 1 minute after first block starts (primary comparison)
    - Screenshot capture 2 minutes after first block starts (fallback comparison)
    - Photo ID capture and OCR using vision LLMs (Google Gemini Vision or OpenAI Vision)
    - Automatic face comparison between countdown and 1-minute screenshots (with fallback to 2-minute)
    - Multi-language Photo ID name extraction with transliteration support
    - Name matching with permutation handling (handles different name orders, middle names)
    - Violation flagging for identity mismatches
    - All screenshots displayed in review section with comparison results

### Admin Dashboard
- **Project Management**: Hierarchical organization (Campaigns → Projects → Assessments)
- **Assessment Management**: Clone and move assessments between projects/campaigns
- **Submission Review**: Review and grade user submissions with integrity violation tracking
- **Auto-Grading**: Automatic scoring for multiple-choice and multi-select questions
- **AI Grading**: 
  - AI-powered grading for free-text, coding, and LaTeX blocks
  - Automatic transcription of audio and video responses using OpenAI Whisper
  - AI review of transcribed audio/video responses with critical, fair, and factual assessment
  - Automatic AI grading on submission (configurable per assessment)
  - Custom review instructions for LLMs with focus on quality, relevance, technical accuracy, and clarity
- **Status Management**: Clear status labels (AI Graded, Auto-Graded, To Review, Reviewed)
- **Media Playback**: Playback audio and video responses
- **System Information**: View detailed system info for each submission (browser, OS, device, RAM, screen resolution, IP)
- **Submission Management**: Delete individual submissions with confirmation
- **Violations Tracking**: View integrity violations count and details in submissions table
- **Export**: Export submission data (CSV/JSON)
- **User Management**: 
  - User creation and management
  - Role-based access control (Owner, Admin, Editor, Viewer)
  - Email invite system
  - Granular permissions (assessment/project/campaign level)
- **Assessment Operations**:
  - **Clone Assessment**: Create a duplicate of any assessment with all blocks and settings. Select destination campaign/project and optionally rename.
  - **Move Assessment**: Relocate an assessment to a different project. All blocks and settings are preserved.
- **Platform Settings**: 
  - **Sidebar Navigation**: Organized sections (API Keys, Models, Access, Media, User Management, System Prompts)
  - LLM API key management (OpenAI, Google Gemini, OpenRouter)
  - Vision model selection for liveness/identity verification
  - **AI Model for Assessment Builder**: Select AI provider and model for generating assessments
  - **Video Recording Resolution**: Global default resolution (480p, 720p, 1080p) for all video blocks
  - **System Prompts**: Configurable AI prompts for:
    - Assessment Generation Prompt
    - Media Response Review Prompt
    - AI Review System Message
    - Video Analysis Prompt
    - Assessment Generation System Message
  - Secure encryption for API keys
  - **Domain Whitelisting**: Restrict login to authorized email domains
  - **User Management**: Integrated user and invite management within Platform Settings

### API & Integration
- **RESTful API**: Complete API for all platform features
- **n8n Compatibility**: Endpoints designed for workflow automation
- **Webhooks**: Event-driven webhook system with retry logic
- **API Keys**: Secure API key management with permissions
- **Authentication**: JWT-based authentication with role-based access control

## 🛠 Tech Stack

- **Frontend**: React 18 + Vite + TypeScript
- **Backend**: Node.js + Express + TypeScript
- **Database**: PostgreSQL (Docker or hosted)
- **ORM**: Drizzle ORM
- **Storage**: Local storage (base64) with Google Cloud Storage (GCS) support ready
- **UI Components**: Radix UI + Tailwind CSS
- **Drag & Drop**: @dnd-kit
- **State Management**: TanStack Query
- **Routing**: Wouter
- **Forms**: React Hook Form + Zod validation
- **Code Editor**: ACE Editor (for coding blocks)
- **Math Rendering**: KaTeX (for LaTeX blocks)
- **Proctoring**: MediaPipe Face Mesh + Three.js
- **Encryption**: Node.js crypto (AES-256-GCM)

## 🚀 Getting Started

### Prerequisites

   - Node.js 18+ installed
- Docker Desktop installed and running (for local database)
- npm or yarn package manager

### Installation

1. **Clone the repository:**
```bash
git clone <repository-url>
cd AssessmentBuilder
```

2. **Install dependencies:**
```bash
npm install
```

3. **Set up environment variables:**
```bash
cp env.example .env
```
The default `.env` is configured for Docker. Edit if using a different database.

4. **Start PostgreSQL database with Docker:**
```bash
npm run db:up
```
This starts a PostgreSQL container on port 5433.

5. **Run database migrations:**
```bash
npm run db:push
```
This creates all required tables in your database.

6. **Start development server:**
```bash
npm run dev
```

The application will be available at your configured Cloud Run URL or production domain.

### Database Management Commands

- `npm run db:up` - Start the database container
- `npm run db:down` - Stop the database container
- `npm run db:logs` - View database logs
- `npm run db:reset` - Reset database (removes all data)
- `npm run db:studio` - Open Drizzle Studio (database GUI)
- `npm run db:clear` - Clear all data (keeps tables)
- `npm run db:generate` - Generate migration files from schema changes
- `npm run db:push` - Push schema changes directly to database (development)

### Using a Different Database

To use Neon, Supabase, or another PostgreSQL provider:

1. Update `DATABASE_URL` in your `.env` file
2. Skip the `npm run db:up` step
3. Run `npm run db:push` to create tables

## 📁 Project Structure

```
AssessmentBuilder/
├── client/                    # Frontend React application
│   ├── src/
│   │   ├── components/
│   │   │   ├── admin/         # Admin dashboard components
│   │   │   │   ├── ProjectManager.tsx
│   │   │   │   ├── AssessmentSettingsModal.tsx
│   │   │   │   ├── PlatformSettingsModal.tsx
│   │   │   │   ├── UserManagementModal.tsx
│   │   │   │   └── CloneMoveAssessmentModal.tsx
│   │   │   ├── assessment/    # Assessment taking components
│   │   │   │   ├── AssessmentTaker.tsx
│   │   │   │   └── ProctoringCamera.tsx
│   │   │   └── utils/         # Utility functions
│   │   │       └── systemInfo.ts  # System information detection
│   │   │   ├── builder/       # Assessment builder components
│   │   │   │   ├── AssessmentBuilder.tsx
│   │   │   │   ├── CodingBlock.tsx
│   │   │   │   ├── LaTeXBlock.tsx
│   │   │   │   └── ...
│   │   │   ├── review/        # Review dashboard components
│   │   │   │   ├── ReviewerView.tsx
│   │   │   │   └── SubmissionsTable.tsx
│   │   │   └── ui/            # Reusable UI components
│   │   ├── pages/             # Page components
│   │   ├── lib/               # Utilities and config
│   │   └── App.tsx            # Main app component
│   └── index.html
├── server/                     # Backend Express API
│   ├── middleware/            # Auth, security middleware
│   │   ├── auth.ts            # JWT authentication
│   │   ├── apiKeyAuth.ts      # API key authentication
│   │   └── security.ts        # CORS, Helmet, rate limiting
│   ├── services/              # Business logic services
│   │   ├── webhookService.ts  # Webhook triggering and retry
│   │   └── storage.ts         # Storage service abstraction (Local/GCS)
│   ├── utils/                 # Utility functions
│   │   └── encryption.ts      # API key encryption
│   ├── db.ts                  # Database connection
│   ├── storage.ts             # Data access layer
│   ├── routes.ts              # API routes
│   ├── vite.ts                # Vite integration
│   └── index.ts               # Server entry point
├── shared/                     # Shared types and schemas
│   └── schema.ts              # Database schema definitions
├── scripts/                    # Utility scripts
├── docker-compose.yml          # Docker configuration
├── drizzle.config.ts           # Drizzle ORM config
├── vite.config.ts              # Vite configuration
├── tailwind.config.ts          # Tailwind CSS config
└── package.json
```

## 📊 Development Phases

### ✅ Phase 1: Foundations - COMPLETED
- ✅ Database schema (campaigns, projects, assessments, blocks, submissions, API keys)
- ✅ Server infrastructure (Express API, database connection, storage layer)
- ✅ Authentication & security middleware
- ✅ Docker setup for PostgreSQL
- ✅ Basic API routes
- ✅ Client infrastructure (React + Vite + TypeScript)

### ✅ Phase 2: Assessment Builder UI - COMPLETED
- ✅ Drag-and-drop interface with @dnd-kit
- ✅ Block sidebar with all block types
- ✅ Builder canvas with reordering
- ✅ Block configuration modal and form
- ✅ Visual block preview cards
- ✅ Preview mode with progress tracking
- ✅ Audio and video recording components
- ✅ API integration for persistence
- ✅ Publish/unpublish functionality

### ✅ Phase 3: Assessment Delivery Frontend - COMPLETED
- ✅ User-facing assessment completion page
- ✅ Media recording components (WebRTC)
- ✅ File upload handling
- ✅ Autosave functionality
- ✅ Progress tracking

### ✅ Phase 4: Admin Review Dashboard - COMPLETED
- ✅ Enhanced submission review interface
- ✅ Media playback components
- ✅ Scoring interface
- ✅ Internal notes
- ✅ Export functionality (CSV/JSON)
- ✅ Integrity violations review section
- ✅ Screenshot gallery for proctoring violations

### ✅ Phase 5: API Integration & Webhooks - COMPLETED
- ✅ Complete API routes for all entities
- ✅ Webhook trigger implementation
- ✅ n8n-compatible endpoints (`/api/v1/*`)
- ✅ API key authentication middleware
- ✅ Webhook retry logic with exponential backoff
- ✅ Permission-based API access control

### ✅ Phase 6: Advanced Features - COMPLETED
- ✅ Anti-cheating system (copy/paste prevention)
- ✅ Video proctoring with eye and face tracking
- ✅ Full-screen mode enforcement
- ✅ Single-screen requirement (multiple monitor detection)
- ✅ Browser compatibility validation (Chrome-based/Edge only)
- ✅ Integrity violation tracking and logging
- ✅ Screenshot capture on violations (max 6 per assessment, 640p)
- ✅ Coding block with ACE editor
- ✅ LaTeX block with KaTeX rendering
- ✅ Time limit enforcement with expiration blocking
- ✅ Platform settings with LLM API key storage
- ✅ User management system with roles and invites
- ✅ Granular permissions system
- ✅ System information capture and display
- ✅ Individual submission deletion
- ✅ Assessment cloning (duplicate with all blocks)
- ✅ Assessment moving (relocate between projects)
- ✅ Google Cloud Storage abstraction layer (ready for GCS integration)

### ✅ Phase 7: Liveness & Identity Verification - COMPLETED
- ✅ Liveness verification module with MediaPipe FaceMesh
- ✅ Landmark-based motion checks and depth-from-motion analysis
- ✅ Face embedding extraction and storage
- ✅ Random 3-step prompt system for liveness verification
- ✅ Configurable liveness settings per assessment (enable, max attempts: default 5, threshold)
- ✅ Screenshot capture during liveness countdown (640p max, with retry logic)
- ✅ Screenshot capture 1 minute after first block starts (primary for comparison)
- ✅ Screenshot capture 2 minutes after first block starts (fallback for comparison)
- ✅ Photo ID capture screen with camera integration
- ✅ Vision LLM integration (Google Gemini Vision or OpenAI Vision) for face comparison
- ✅ Vision LLM integration for Photo ID OCR and name extraction
- ✅ Multi-language Photo ID support with transliteration
- ✅ Name matching with permutation handling (handles different name orders, middle names)
- ✅ Automatic identity verification on assessment submission
- ✅ Face comparison certainty percentage calculation (0-100)
- ✅ Photo ID name matching with violation flagging
- ✅ Platform settings UI for vision model selection
- ✅ Vision-capable model filtering in LLM service
- ✅ Screenshot display in review section with comparison results

### ✅ Phase 8: Auto-Grading & Enhanced Review - COMPLETED
- ✅ Automatic scoring for multiple-choice questions
- ✅ Automatic scoring for multi-select questions
- ✅ AI-powered grading for free-text, coding, and LaTeX blocks
- ✅ Status labels: AI Graded, Auto-Graded, To Review, Reviewed
- ✅ Score display in review interface with AI suggestions
- ✅ Violations count column in submissions table
- ✅ Domain whitelisting for login access control
- ✅ Enhanced screenshot capture reliability with retry logic

### ✅ Phase 9: AI Assessment Builder & Enhanced Features - COMPLETED
- ✅ AI-powered assessment generation using OpenAI, Google Gemini, or OpenRouter
- ✅ Job role, description, skills, and level-based assessment creation
- ✅ Block type selection for AI-generated assessments
- ✅ Option length consistency in AI-generated multiple choice/multi-select (prevents length-based guessing)
- ✅ Video recording resolution settings (480p, 720p, 1080p) with global and per-block configuration
- ✅ Option randomization for multiple choice and multi-select blocks (default: enabled)
- ✅ Audio/video transcription using OpenAI Whisper API
- ✅ Automatic AI grading on submission for free-text, coding, LaTeX, audio, and video blocks
- ✅ Custom review instructions for LLMs with critical assessment focus
- ✅ Interactive Arkanoid game during assessment submission (levels, points, increasing difficulty)
- ✅ AI Model selection in Platform Settings for assessment generation
- ✅ **System Prompts Configuration**: Configurable AI prompts in Platform Settings with edit mode
  - Assessment Generation Prompt (with placeholder support)
  - Media Response Review Prompt
  - AI Review System Message
  - Video Analysis Prompt
  - Assessment Generation System Message
  - All prompts use stored values with fallback to defaults

## 🔧 Available Scripts

- `npm run dev` - Start development server
- `npm run build` - Build for production
- `npm run start` - Start production server
- `npm run check` - Type check without emitting
- `npm run kill-port` - Kill process on port 5000
- `npm run set-port` - Update port configuration

## 🔐 Environment Variables

Key environment variables (see `env.example` for full list):

- `DATABASE_URL` - PostgreSQL connection string
- `PORT` - Server port (default: 5000)
- `JWT_SECRET` - Secret for JWT tokens (automatically loaded from Google Secret Manager in production)
- `ENCRYPTION_KEY` - Encryption key for API keys (32+ characters, automatically loaded from Google Secret Manager in production)
- `SESSION_SECRET` - Secret for session management (automatically loaded from Google Secret Manager in production)
- `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_HOST`, `POSTGRES_DB` - Database credentials (automatically loaded from Google Secret Manager in production if not using DATABASE_URL)
- `STORAGE_PROVIDER` - Storage provider: "local" (default) or "gcs"
- `GCS_BUCKET_NAME` - Google Cloud Storage bucket name (required if STORAGE_PROVIDER=gcs)
- `GCS_PROJECT_ID` - Google Cloud project ID (required if STORAGE_PROVIDER=gcs)
- `GCS_KEY_FILENAME` - Path to GCS service account key file (optional)
- `GCS_CREDENTIALS` - JSON string of GCS credentials (optional, alternative to key file)
- `CORS_ORIGIN` - CORS allowed origins
- `FRONTEND_URL` - Frontend URL for invite links (optional)

## 📝 Database Schema

The platform uses a multi-tenant architecture with the following main entities:

- **users** - Admin user accounts with roles (owner, admin, editor, viewer)
- **clients** - Multi-tenant client management
- **client_users** - Many-to-many relationship between clients and users
- **user_invites** - Email-based user invitations
- **user_access_permissions** - Granular permissions for assessments/projects/campaigns
- **campaigns** - Top-level folders for organizing assessments
- **projects** - Assessments grouped under campaigns
- **assessments** - Individual assessment instances with versioning and settings
  - Supports cloning (creates new assessment with all blocks) and moving (changes project)
- **blocks** - Question/element blocks within assessments
  - Types: multiple_choice, multi_select, free_text, coding_block, latex_block, audio_response, video_response, media_stimulus
- **assessment_submissions** - User submissions with integrity violations tracking, system information, and pass/fail results (calculated from passMark setting in Assessment Settings)
- **block_responses** - Individual responses to blocks (supports GCS storage keys)
- **api_keys** - API keys for external integrations with permissions
- **webhook_events** - Log of webhook triggers with retry tracking
- **platform_settings** - Platform-wide settings including LLM API keys, video recording resolution, and system prompts
- **liveness_checks** - Liveness verification attempts with scores and face embeddings

### Database Performance Optimization

The schema includes **50+ performance indexes** optimized for Google Cloud SQL PostgreSQL, covering:
- Foreign key relationships
- Status and archived filters
- Date-based queries (created_at, submitted_at, published_at)
- Composite queries (client + status, assessment + status)
- Email and token lookups
- AI review status and auto-grading filters

**See `GOOGLE_CLOUD_SQL_MIGRATION.md`** for:
- Complete list of all indexes
- Migration options (Drizzle migrations, direct push, or manual SQL)
- Performance considerations
- Verification queries
- Rollback instructions

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/feature`)
3. Commit your changes (`git commit -m 'Add some feature'`)
4. Push to the branch (`git push origin feature/feature`)
5. Open a Pull Request

## 📄 License

This version is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). For uses not permitted by those terms, including commercial uses outside their exceptions, contact the project owner to discuss a separate paid license.

## 🆘 Troubleshooting

### Database won't start
- Ensure Docker Desktop is running
- Check if port 5433 is already in use: `lsof -i :5433`
- View logs: `npm run db:logs`

### Connection errors
- Wait a few seconds after starting the database
- Verify the container is healthy: `docker ps`
- Check the `.env` file has the correct `DATABASE_URL`

### Port conflicts
- Use `npm run kill-port` to free up port 5000
- Or update `PORT` in your `.env` file

### Reset everything
```bash
npm run db:reset
npm run db:push
```

## 🔒 Security Features

### API Key Encryption
- LLM API keys are encrypted at rest using AES-256-GCM
- Secrets are automatically loaded from Google Cloud Secret Manager in production (GCP environments)
- In local development, secrets are loaded from environment variables (.env file)
- Required secrets in Secret Manager: `ENCRYPTION_KEY`, `JWT_SECRET`, `SESSION_SECRET`, and database credentials if not using DATABASE_URL
- Keys are never returned in API responses

### User Authentication
- JWT-based authentication
- Google OAuth integration
- Domain whitelisting (restrict login to authorized email domains)
- Role-based access control (Owner, Admin, Editor, Viewer)
- Multi-tenant isolation via client IDs

### Proctoring & Anti-Cheating
- Video proctoring with MediaPipe Face Mesh
- Eye and face tracking with real-time violation detection
- Full-screen mode enforcement with exit detection
- Single-screen requirement (blocks multiple monitors)
- Browser compatibility check (Chrome-based/Edge only)
- Tab/window switching detection
- Copy/paste prevention (configurable per block)
- All violations logged with timestamps and screenshots (max 6 screenshots per assessment)
- System information capture (browser, OS, device, RAM, screen resolution, IP address)
- **Liveness Verification**:
  - Webcam-based liveness detection using MediaPipe FaceMesh
  - Landmark-based motion checks (detects natural micro-movements)
  - Depth-from-motion analysis (3D face detection vs. 2D photos)
  - Random 3-step prompts (look up, smile, move closer/farther, open mouth, etc.)
  - Face embedding extraction for identity verification during assessment
  - Configurable attempts and pass threshold per assessment
- **Identity Verification**:
  - Screenshot capture during liveness countdown (640p max resolution, with retry logic)
  - Screenshot capture 1 minute after first block starts (primary comparison)
  - Screenshot capture 2 minutes after first block starts (fallback comparison)
  - Photo ID capture with camera integration
  - Vision LLM integration (Google Gemini Vision or OpenAI Vision) for face comparison
  - Vision LLM integration for Photo ID OCR and name extraction
  - Multi-language Photo ID support with transliteration
  - Name matching with permutation handling (handles different name orders, middle names)
  - Automatic identity verification on assessment submission
  - Face comparison certainty percentage (0-100)
  - Photo ID name matching with violation flagging for mismatches
  - All screenshots displayed in review section with comparison results

## 🚀 Deployment

### Google Cloud Platform (Recommended)
The platform is designed for deployment on Google Cloud. **See `GOOGLE_CLOUD_DEPLOYMENT.md` for a complete step-by-step guide.**

The platform is designed for deployment on Google Cloud:

- **Cloud Run**: Containerized deployment
- **Cloud SQL**: Managed PostgreSQL with optimized indexes for production performance
  - **See `GOOGLE_CLOUD_SQL_MIGRATION.md`** for database migration guide with performance indexes
- **Secret Manager**: Secure storage for encryption keys
- **Cloud Storage**: Media file storage (abstraction layer ready, see `STORAGE_SETUP.md`)

### Environment Setup
1. Create secrets in Google Secret Manager:
   - `ENCRYPTION_KEY` - 32+ character encryption key
   - `JWT_SECRET` - JWT token signing secret
   - `SESSION_SECRET` - Session management secret
   - Database credentials (`POSTGRES_USER`, `POSTGRES_PASSWORD`, etc.) if not using DATABASE_URL
   
   The application automatically detects GCP environment and loads secrets from Secret Manager.
2. Configure `DATABASE_URL` for Cloud SQL
3. Set up Cloud Storage buckets (if using GCS storage - see `STORAGE_SETUP.md`)
4. Configure CORS origins for production domain
5. Set `STORAGE_PROVIDER=gcs` and provide GCS credentials if using Cloud Storage

### Docker Support
The platform can be containerized for deployment:
```bash
npm run build
# Use the built files in dist/ for containerization
```

