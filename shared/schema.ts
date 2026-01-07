/**
 * Database Schema for Assessment Builder
 * 
 * Optimized for Google Cloud SQL PostgreSQL:
 * - Includes performance indexes for frequently queried fields
 * - All data types are Cloud SQL compatible
 * - Foreign key indexes are automatically created by PostgreSQL
 * 
 * Migration Notes:
 * - Use `npm run db:generate` to create migration files
 * - Use `npm run db:push` to apply schema changes directly (development)
 * - For production, use generated migrations
 */
import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, boolean, integer, json, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// =============================================================================
// USER MANAGEMENT
// =============================================================================

// Users schema for admin authentication
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: text("email").notNull().unique(), // Email is used as username
  password: text("password"), // Nullable for OAuth users
  role: text("role").notNull().default("viewer"), // owner, admin, editor, viewer
  googleId: text("google_id").unique(), // For Google OAuth integration (deprecated)
  googleEmail: text("google_email"), // For Google OAuth integration (deprecated)
  auth0Id: text("auth0_id").unique(), // For Auth0 integration
  firstName: text("first_name"),
  lastName: text("last_name"),
  avatarUrl: text("avatar_url"), // For Google profile picture
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
  twoFactorSecret: text("two_factor_secret"),
  active: boolean("active").notNull().default(true), // Can disable users without deleting
  isSuperAdmin: boolean("is_super_admin").notNull().default(false), // Super admin flag for SaaS management
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  emailIdx: index("users_email_idx").on(table.email),
  googleIdIdx: index("users_google_id_idx").on(table.googleId),
  auth0IdIdx: index("users_auth0_id_idx").on(table.auth0Id),
  activeIdx: index("users_active_idx").on(table.active),
  superAdminIdx: index("users_super_admin_idx").on(table.isSuperAdmin),
}));

// Clients schema - for multi-tenant management
export const clients = pgTable("clients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  active: boolean("active").notNull().default(true),
  subscriptionId: varchar("subscription_id"), // FK to subscriptions (defined later to avoid circular reference)
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  activeIdx: index("clients_active_idx").on(table.active),
  subscriptionIdIdx: index("clients_subscription_id_idx").on(table.subscriptionId),
}));

// Client users - many-to-many relationship
export const clientUsers = pgTable("client_users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  clientId: varchar("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("viewer"), // owner, admin, editor, viewer
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  clientIdIdx: index("client_users_client_id_idx").on(table.clientId),
  userIdIdx: index("client_users_user_id_idx").on(table.userId),
  clientUserIdx: uniqueIndex("client_users_client_user_idx").on(table.clientId, table.userId),
}));

// User access permissions - granular access control for assessments, projects, campaigns
export const userAccessPermissions = pgTable("user_access_permissions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientId: varchar("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  resourceType: text("resource_type").notNull(), // "campaign", "project", "assessment"
  resourceId: varchar("resource_id").notNull(), // ID of the campaign, project, or assessment
  permission: text("permission").notNull().default("view"), // "view", "edit", "review"
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  userIdIdx: index("user_access_permissions_user_id_idx").on(table.userId),
  clientIdIdx: index("user_access_permissions_client_id_idx").on(table.clientId),
  resourceIdx: index("user_access_permissions_resource_idx").on(table.resourceType, table.resourceId),
  userResourceIdx: index("user_access_permissions_user_resource_idx").on(table.userId, table.resourceType, table.resourceId),
}));

// User invites - for email-based user invitations
export const userInvites = pgTable("user_invites", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: text("email").notNull(),
  clientId: varchar("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("viewer"), // owner, admin, editor, viewer
  invitedBy: varchar("invited_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(), // Unique token for invite acceptance
  expiresAt: timestamp("expires_at").notNull(), // Invite expiration (e.g., 7 days)
  acceptedAt: timestamp("accepted_at"), // When the invite was accepted
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  tokenIdx: index("user_invites_token_idx").on(table.token),
  emailIdx: index("user_invites_email_idx").on(table.email),
  clientIdIdx: index("user_invites_client_id_idx").on(table.clientId),
  expiresAtIdx: index("user_invites_expires_at_idx").on(table.expiresAt),
}));

// =============================================================================
// ASSESSMENT BUILDER SCHEMA
// =============================================================================

// Campaigns - top-level folders for organizing assessments
export const campaigns = pgTable("campaigns", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  clientId: varchar("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  archived: boolean("archived").notNull().default(false),
  tags: json("tags").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  clientIdIdx: index("campaigns_client_id_idx").on(table.clientId),
  archivedIdx: index("campaigns_archived_idx").on(table.archived),
  clientArchivedIdx: index("campaigns_client_archived_idx").on(table.clientId, table.archived),
}));

// Projects - assessments grouped under campaigns
export const projects = pgTable("projects", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  clientId: varchar("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  archived: boolean("archived").notNull().default(false),
  tags: json("tags").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  campaignIdIdx: index("projects_campaign_id_idx").on(table.campaignId),
  clientIdIdx: index("projects_client_id_idx").on(table.clientId),
  archivedIdx: index("projects_archived_idx").on(table.archived),
  clientArchivedIdx: index("projects_client_archived_idx").on(table.clientId, table.archived),
}));

// Assessments - individual assessment instances with versioning
export const assessments = pgTable("assessments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  clientId: varchar("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("draft"), // draft, published, archived
  publicUrl: text("public_url").unique(), // Unique URL for public access
  version: integer("version").notNull().default(1),
  publishedAt: timestamp("published_at"),
  archived: boolean("archived").notNull().default(false),
  tags: json("tags").$type<string[]>().notNull().default([]),
  settings: json("settings").$type<{
    allowMultipleSubmissions?: boolean;
    requireEmail?: boolean;
    requireName?: boolean;
    showProgress?: boolean;
    autosaveInterval?: number; // milliseconds
    enableProctoring?: boolean; // Enable/disable video proctoring camera
    requireFullScreen?: boolean; // Require full screen mode during assessment
    requireSingleScreen?: boolean; // Require only one monitor/screen
    passMark?: number; // Pass mark percentage (0-100)
    enableAutomaticAIGrading?: boolean; // Enable/disable automatic AI grading for blocks with AI review configured
    enableLivenessCheck?: boolean; // Enable liveness verification before assessment
    livenessMaxAttempts?: number; // Maximum liveness check attempts (default: 5)
    livenessPassThreshold?: number; // Pass threshold for liveness check (0-1, default: 0.6)
  }>().notNull().default({}),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  projectIdIdx: index("assessments_project_id_idx").on(table.projectId),
  clientIdIdx: index("assessments_client_id_idx").on(table.clientId),
  publicUrlIdx: index("assessments_public_url_idx").on(table.publicUrl),
  statusIdx: index("assessments_status_idx").on(table.status),
  archivedIdx: index("assessments_archived_idx").on(table.archived),
  clientStatusIdx: index("assessments_client_status_idx").on(table.clientId, table.status),
  publishedAtIdx: index("assessments_published_at_idx").on(table.publishedAt),
}));

// Blocks - individual question/element blocks within assessments
export const blocks = pgTable("blocks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  assessmentId: varchar("assessment_id").notNull().references(() => assessments.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // multiple_choice, multi_select, audio_response, video_response, media_stimulus, free_text, coding_block, latex_block, comparison_block
  order: integer("order").notNull(), // Order within assessment
  groupId: varchar("group_id"), // Groups blocks together to show side-by-side in preview
  title: text("title"),
  instructions: text("instructions"),
  required: boolean("required").notNull().default(false),
  timeLimitSeconds: integer("time_limit_seconds"), // Optional time limit
  config: json("config").$type<{
    // For multiple choice / multi-select
    options?: Array<{ id: string; label: string; value: string; correct?: boolean }>;
    randomizeOptions?: boolean; // Randomize option order when displaying to test takers (default: true)
    // For free text
    maxLength?: number;
    minLength?: number;
    placeholder?: string; // Suggested response text (used for LLM review/grading)
    // For media stimulus - supports multiple media items (up to 4)
    mediaItems?: Array<{
      id: string;
      title?: string; // Optional title displayed above the media item
      mediaType: "video" | "image" | "audio";
      mediaUrl?: string;
      mediaS3Key?: string;
    }>;
    // Legacy single media support (deprecated, use mediaItems instead)
    mediaType?: "video" | "image" | "audio";
    mediaUrl?: string;
    mediaS3Key?: string;
    // For audio/video response
    maxDurationSeconds?: number;
    minDurationSeconds?: number;
    videoResolution?: "480p" | "720p" | "1080p"; // Override global video recording resolution for this block
    // For audio response with PDF script
    scriptPdfUrl?: string;
    scriptPdfS3Key?: string;
    // Scoring
    points?: number;
    rubric?: Array<{ level: string; description: string; points: number }>;
    // Anti-cheating
    preventCopyPaste?: boolean; // Prevent copy/paste for this block
    // For coding block
    language?: string; // Programming language mode (e.g., "javascript", "python", "java")
    theme?: string; // ACE editor theme (e.g., "monokai", "twilight", "github")
    example?: string; // Example code to show test takers
    fontSize?: number; // Font size for the editor
    showLineNumbers?: boolean; // Show line numbers
    readOnly?: boolean; // Make editor read-only
    wrap?: boolean; // Enable word wrap
    suggestedResponseCode?: string; // Code suggested response (with syntax highlighting) - for coding blocks
    // For LaTeX block
    latexExample?: string; // Example LaTeX to show test takers
    displayMode?: boolean; // Display LaTeX in display mode (centered, larger) vs inline mode
    suggestedResponseLatex?: string; // LaTeX suggested response (with rendering) - for LaTeX blocks
    // Suggested response (shared across coding and LaTeX blocks)
    suggestedResponseText?: string; // Plain text suggested response (for coding blocks, LaTeX blocks, and free text blocks)
    // AI Review configuration (for free_text, coding_block, latex_block, video_response, audio_response)
    aiReviewProvider?: "openai" | "googleGemini" | "openRouter"; // AI provider to use for review
    aiReviewModel?: string; // Specific AI model to use (e.g., "gpt-4", "gemini-pro")
    aiReviewPrompt?: string; // Custom prompt/instructions for AI review (for free_text, audio_response, video_response)
    // Video analysis configuration (for video_response blocks)
    useVideoAnalysis?: boolean; // When enabled, analyze full video (scene + audio) instead of just audio transcription
    // For comparison block - media items with questions below each
    comparisonItems?: Array<{
      id: string; // Unique ID for this media item
      title?: string; // Optional title displayed above the media item
      mediaType: "video" | "image" | "audio";
      mediaUrl?: string;
      mediaS3Key?: string;
      mediaGcsKey?: string;
      questions: Array<{
        id: string; // Unique ID for this question
        type: "multiple_choice" | "multi_select" | "free_text";
        question: string; // Question text
        // For multiple choice / multi-select
        options?: Array<{ id: string; label: string; value: string; correct?: boolean }>;
        // For free text
        placeholder?: string;
        minLength?: number;
        maxLength?: number;
        // AI Review for free text questions
        aiReviewProvider?: "openai" | "googleGemini" | "openRouter";
        aiReviewModel?: string;
        aiReviewPrompt?: string;
        suggestedResponseText?: string;
        // Scoring
        points?: number; // Points for this specific question
      }>;
    }>;
  }>().notNull().default({}),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  assessmentIdIdx: index("blocks_assessment_id_idx").on(table.assessmentId),
  orderIdx: index("blocks_order_idx").on(table.assessmentId, table.order),
  groupIdIdx: index("blocks_group_id_idx").on(table.groupId),
  typeIdx: index("blocks_type_idx").on(table.type),
}));

// Assessment submissions - user submissions for assessments
export const assessmentSubmissions = pgTable("assessment_submissions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  assessmentId: varchar("assessment_id").notNull().references(() => assessments.id, { onDelete: "cascade" }),
  clientId: varchar("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  email: text("email"),
  firstName: text("first_name"),
  lastName: text("last_name"),
  name: text("name"), // Legacy field, kept for backward compatibility
  status: text("status").notNull().default("in_progress"), // in_progress, to_review, reviewed, abandoned
  progress: integer("progress").notNull().default(0), // Percentage 0-100
  submittedAt: timestamp("submitted_at"),
  reviewerNotes: text("reviewer_notes"), // Internal notes from admin reviewers
  totalScore: integer("total_score"), // Calculated total score
  maxScore: integer("max_score"), // Maximum possible score
  result: text("result"), // "PASS" | "FAIL" | null - calculated based on passMark from assessment settings
  integrityViolations: json("integrity_violations").$type<{
    copyAttempts?: number; // Count of copy attempts
    pasteAttempts?: Array<{
      blockId: string;
      timestamp: string;
      attemptedContent: string; // What they tried to paste
    }>;
    proctoring?: {
      lookAway?: Array<{ timestamp: string; screenshot?: string }>; // Look away violations with optional screenshot
      multipleFaces?: Array<{ timestamp: string; screenshot?: string }>; // Multiple faces detected with optional screenshot
    };
    fullScreenExits?: Array<{ timestamp: string; reason: string }>; // Full screen exit violations: "exit", "visibility", "blur"
    multipleScreens?: Array<{ timestamp: string }>; // Multiple screen/monitor violations
    differentPerson?: Array<{ timestamp: string; screenshot?: string }>; // Different person detected than who passed liveness check
    photoIdMismatch?: Array<{ timestamp: string; extractedName: string; enteredName: string }>; // Photo ID name mismatch violations
  }>().notNull().default({}),
  systemInfo: json("system_info").$type<{
    browser?: string; // Browser type (Chrome, Firefox, Safari, etc.)
    browserVersion?: string; // Browser version
    os?: string; // Operating system (Windows, macOS, Linux, iOS, Android)
    device?: string; // Device type (desktop, tablet, mobile)
    model?: string; // Device model (MacBook Air, iPhone 13, etc.)
    vendor?: string; // Vendor (Apple, Dell, Samsung, etc.)
    memory?: number; // RAM in GB
    screenResolution?: string; // Screen resolution (e.g., "1920x1080")
    ipAddress?: string; // IP address
  }>(),
  faceEmbedding: json("face_embedding").$type<number[]>(), // Face embedding from liveness check for comparison during assessment
  countdownScreenshot: text("countdown_screenshot"), // Base64 data URL (local) or GCS path (production)
  oneMinuteScreenshot: text("one_minute_screenshot"), // Base64 data URL (local) or GCS path (production)
  twoMinuteScreenshot: text("two_minute_screenshot"), // Base64 data URL (local) or GCS path (production)
  photoIdScreenshot: text("photo_id_screenshot"), // Base64 data URL (local) or GCS path (production)
  identityVerification: json("identity_verification").$type<{
    screenshotComparison?: {
      certainty: number; // 0-100 percentage
      model: string; // Vision model used
      timestamp: string; // ISO timestamp
      comparisonType?: string; // "countdown_vs_1minute" or "countdown_vs_2minute"
      error?: string; // Error message if comparison failed
    };
    photoIdVerification?: {
      extractedName: string; // Full name extracted from Photo ID
      extractedFirstName?: string | null; // Parsed first name (if successfully parsed)
      extractedLastName?: string | null; // Parsed last name (if successfully parsed)
      matches: boolean | null; // Whether name matches entered name (null if names not provided)
      model: string; // Vision model used
      timestamp: string; // ISO timestamp
    };
  }>(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  assessmentIdIdx: index("assessment_submissions_assessment_id_idx").on(table.assessmentId),
  clientIdIdx: index("assessment_submissions_client_id_idx").on(table.clientId),
  emailIdx: index("assessment_submissions_email_idx").on(table.email),
  statusIdx: index("assessment_submissions_status_idx").on(table.status),
  submittedAtIdx: index("assessment_submissions_submitted_at_idx").on(table.submittedAt),
  createdAtIdx: index("assessment_submissions_created_at_idx").on(table.createdAt),
  assessmentStatusIdx: index("assessment_submissions_assessment_status_idx").on(table.assessmentId, table.status),
  clientStatusIdx: index("assessment_submissions_client_status_idx").on(table.clientId, table.status),
}));

// Liveness checks - verification attempts before assessment
export const livenessChecks = pgTable("liveness_checks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  submissionId: varchar("submission_id").references(() => assessmentSubmissions.id, { onDelete: "cascade" }), // Nullable for attempts before submission created
  assessmentId: varchar("assessment_id").notNull().references(() => assessments.id, { onDelete: "cascade" }),
  clientId: varchar("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  attemptNumber: integer("attempt_number").notNull(),
  videoUrl: text("video_url"), // GCS path or base64 data URL
  videoStorageProvider: text("video_storage_provider").notNull().default("local"), // "local" | "gcs"
  landmarkStabilityScore: integer("landmark_stability_score"), // 0-100
  headMovementScore: integer("head_movement_score"), // 0-100
  depthVarianceScore: integer("depth_variance_score"), // 0-100
  rppgConfidence: integer("rppg_confidence"), // 0-100
  estimatedHeartRate: integer("estimated_heart_rate"), // Optional heart rate
  finalScore: integer("final_score").notNull(), // 0-100
  passed: boolean("passed").notNull(),
  faceEmbedding: json("face_embedding").$type<number[]>(), // Face embedding for comparison
  adminApproved: boolean("admin_approved").notNull().default(false), // For failed attempts requiring approval
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  submissionIdIdx: index("liveness_checks_submission_id_idx").on(table.submissionId),
  assessmentIdIdx: index("liveness_checks_assessment_id_idx").on(table.assessmentId),
  clientIdIdx: index("liveness_checks_client_id_idx").on(table.clientId),
  passedIdx: index("liveness_checks_passed_idx").on(table.passed),
  adminApprovedIdx: index("liveness_checks_admin_approved_idx").on(table.adminApproved),
  createdAtIdx: index("liveness_checks_created_at_idx").on(table.createdAt),
}));

// Block responses - individual responses to blocks within a submission
export const blockResponses = pgTable("block_responses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  submissionId: varchar("submission_id").notNull().references(() => assessmentSubmissions.id, { onDelete: "cascade" }),
  blockId: varchar("block_id").notNull().references(() => blocks.id, { onDelete: "cascade" }),
  // Response data varies by block type
  responseData: json("response_data").$type<{
    // For multiple choice
    selectedOptionId?: string;
    // For multi-select
    selectedOptionIds?: string[];
    // For audio/video response
    mediaUrl?: string;
    mediaDataUrl?: string; // Base64 data URL (for local storage)
    mediaS3Key?: string; // Legacy S3 key field
    mediaGcsKey?: string; // Google Cloud Storage key/path
    mediaStorageProvider?: "local" | "gcs"; // Storage provider used
    mediaType?: "audio" | "video";
    duration?: number; // seconds
    transcription?: string; // Transcribed text from audio/video (for AI grading)
    videoAnalysis?: string; // Full video analysis including scene content and audio (when useVideoAnalysis is enabled)
    // For file uploads
    fileUrl?: string;
    fileDataUrl?: string; // Base64 data URL (for local storage)
    fileS3Key?: string; // Legacy S3 key field
    fileGcsKey?: string; // Google Cloud Storage key/path
    fileStorageProvider?: "local" | "gcs"; // Storage provider used
    fileName?: string;
    fileType?: string;
    // Text responses
    text?: string;
    // For coding block
    code?: string; // Code written by the user
    // For LaTeX block
    latex?: string; // LaTeX code written by the user
    // For comparison block - nested responses for each media item and question
    comparisonResponses?: Array<{
      mediaItemId: string; // ID of the media item
      questionResponses: Array<{
        questionId: string; // ID of the question
        // Response depends on question type:
        selectedOptionId?: string; // For multiple choice
        selectedOptionIds?: string[]; // For multi-select
        text?: string; // For free text
        // AI Review results (for free text questions)
        aiReviewStatus?: "correct" | "incorrect" | "partially_correct";
        aiReviewFeedback?: string;
        aiReviewScore?: number;
        aiReviewOverridden?: boolean;
      }>;
    }>;
  }>().notNull(),
  score: integer("score"), // Points awarded for this response (can be manually overridden)
  maxScore: integer("max_score"), // Maximum points possible for this block
  reviewerFeedback: text("reviewer_feedback"), // Feedback from admin reviewer
  autoGraded: boolean("auto_graded").notNull().default(false), // Whether score was auto-calculated
  // AI Review results
  aiReviewStatus: text("ai_review_status"), // AI review status: "correct" | "incorrect" | "partially_correct"
  aiReviewFeedback: text("ai_review_feedback"), // AI-generated feedback
  aiReviewScore: integer("ai_review_score"), // AI-suggested score (before manual override)
  aiReviewOverridden: boolean("ai_review_overridden").notNull().default(false), // Whether score was manually overridden
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  submissionIdIdx: index("block_responses_submission_id_idx").on(table.submissionId),
  blockIdIdx: index("block_responses_block_id_idx").on(table.blockId),
  submissionBlockIdx: uniqueIndex("block_responses_submission_block_idx").on(table.submissionId, table.blockId),
  aiReviewStatusIdx: index("block_responses_ai_review_status_idx").on(table.aiReviewStatus),
  autoGradedIdx: index("block_responses_auto_graded_idx").on(table.autoGraded),
}));

// =============================================================================
// API & INTEGRATION SCHEMA
// =============================================================================

// API keys for n8n and external integrations
export const apiKeys = pgTable("api_keys", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  clientId: varchar("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  name: text("name").notNull(), // Human-readable name for the key
  keyHash: text("key_hash").notNull().unique(), // Hashed API key
  permissions: json("permissions").$type<string[]>().notNull().default([]), // e.g., ["read:assessments", "write:scores"]
  webhookUrl: text("webhook_url"), // Webhook URL for this key
  active: boolean("active").notNull().default(true),
  lastUsedAt: timestamp("last_used_at"),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  clientIdIdx: index("api_keys_client_id_idx").on(table.clientId),
  keyHashIdx: index("api_keys_key_hash_idx").on(table.keyHash),
  activeIdx: index("api_keys_active_idx").on(table.active),
}));

// Webhook events - log of webhook triggers
export const webhookEvents = pgTable("webhook_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  apiKeyId: varchar("api_key_id").references(() => apiKeys.id, { onDelete: "set null" }),
  eventType: text("event_type").notNull(), // submission.completed, block.completed, etc.
  payload: json("payload").notNull(),
  status: text("status").notNull().default("pending"), // pending, sent, failed
  responseCode: integer("response_code"),
  responseBody: text("response_body"),
  retryCount: integer("retry_count").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
  sentAt: timestamp("sent_at"),
}, (table) => ({
  apiKeyIdIdx: index("webhook_events_api_key_id_idx").on(table.apiKeyId),
  eventTypeIdx: index("webhook_events_event_type_idx").on(table.eventType),
  statusIdx: index("webhook_events_status_idx").on(table.status),
  createdAtIdx: index("webhook_events_created_at_idx").on(table.createdAt),
  statusCreatedIdx: index("webhook_events_status_created_idx").on(table.status, table.createdAt),
}));

// =============================================================================
// SUBSCRIPTION & CREDIT SYSTEM
// =============================================================================

// Subscription plans - defines available plans (Starter, Basic, Pro, Enterprise)
export const subscriptionPlans = pgTable("subscription_plans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull().unique(), // "Starter", "Basic", "Pro", "Enterprise"
  monthlyCredits: integer("monthly_credits").notNull(), // Base credits per month
  priceMonthly: integer("price_monthly"), // Monthly price in cents (nullable)
  priceYearly: integer("price_yearly"), // Yearly price in cents (nullable)
  active: boolean("active").notNull().default(true), // Whether plan is available for new subscriptions
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  nameIdx: index("subscription_plans_name_idx").on(table.name),
  activeIdx: index("subscription_plans_active_idx").on(table.active),
}));

// Subscriptions - links clients to plans
export const subscriptions = pgTable("subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  clientId: varchar("client_id").notNull().unique().references(() => clients.id, { onDelete: "cascade" }),
  planId: varchar("plan_id").notNull().references(() => subscriptionPlans.id, { onDelete: "restrict" }),
  status: text("status").notNull().default("active"), // "active", "cancelled", "suspended"
  billingCycle: text("billing_cycle").notNull().default("monthly"), // "monthly", "yearly"
  currentPeriodStart: timestamp("current_period_start").notNull(),
  currentPeriodEnd: timestamp("current_period_end").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  clientIdIdx: index("subscriptions_client_id_idx").on(table.clientId),
  planIdIdx: index("subscriptions_plan_id_idx").on(table.planId),
  statusIdx: index("subscriptions_status_idx").on(table.status),
}));

// Client credits - current credit balance per client
export const clientCredits = pgTable("client_credits", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  clientId: varchar("client_id").notNull().unique().references(() => clients.id, { onDelete: "cascade" }),
  balance: integer("balance").notNull().default(0), // Current credit balance
  lastRefillAt: timestamp("last_refill_at"), // Last monthly refill
  nextRefillAt: timestamp("next_refill_at"), // Next scheduled refill
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  clientIdIdx: index("client_credits_client_id_idx").on(table.clientId),
}));

// Credit transactions - audit trail of all credit changes
export const creditTransactions = pgTable("credit_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  clientId: varchar("client_id").notNull().references(() => clients.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // "refill", "purchase", "deduction", "adjustment"
  amount: integer("amount").notNull(), // Positive for refill/purchase, negative for deduction
  balanceAfter: integer("balance_after").notNull(), // Credit balance after transaction
  referenceType: text("reference_type"), // "subscription", "assessment_submission", "manual", "purchase"
  referenceId: varchar("reference_id"), // ID of related entity
  description: text("description"), // Human-readable description
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  clientIdIdx: index("credit_transactions_client_id_idx").on(table.clientId),
  typeIdx: index("credit_transactions_type_idx").on(table.type),
  createdAtIdx: index("credit_transactions_created_at_idx").on(table.createdAt),
  clientCreatedIdx: index("credit_transactions_client_created_idx").on(table.clientId, table.createdAt),
}));

// Block credit costs - configurable credit costs per block type
export const blockCreditCosts = pgTable("block_credit_costs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  blockType: text("block_type").notNull().unique(), // "multiple_choice", "video_response", etc.
  creditCost: integer("credit_cost").notNull().default(1), // Credits required for this block type
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  blockTypeIdx: index("block_credit_costs_block_type_idx").on(table.blockType),
}));

// Proctoring credit costs - configurable costs for proctoring features
export const proctoringCreditCosts = pgTable("proctoring_credit_costs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  feature: text("feature").notNull().unique(), // "video_proctoring", "liveness_check"
  creditCost: integer("credit_cost").notNull().default(1), // Credits required per assessment submission
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  featureIdx: index("proctoring_credit_costs_feature_idx").on(table.feature),
}));

// =============================================================================
// PLATFORM SETTINGS
// =============================================================================

// Global platform settings - single row for platform-wide LLM config (API keys + model selections)
export const platformSettingsGlobal = pgTable("platform_settings_global", {
  key: text("key").primaryKey().default("global"),
  llmConfig: json("llm_config").$type<{
    openai?: {
      apiKey?: string; // Encrypted
      enabled?: boolean;
      model?: string;
    };
    googleGemini?: {
      apiKey?: string; // Encrypted
      enabled?: boolean;
      model?: string;
    };
    openRouter?: {
      apiKey?: string; // Encrypted
      enabled?: boolean;
      defaultModel?: string;
    };
    visionModel?: string;
    aiBuilderModel?: string;
  }>().notNull().default({}),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Platform settings - branding, domain, email templates, LLM config
export const platformSettings = pgTable("platform_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  clientId: varchar("client_id").notNull().unique().references(() => clients.id, { onDelete: "cascade" }),
  branding: json("branding").$type<{
    logoUrl?: string;
    primaryColor?: string;
    secondaryColor?: string;
  }>().notNull().default({}),
  domain: text("domain"),
  emailTemplates: json("email_templates").$type<{
    assessmentInvite?: string;
    submissionConfirmation?: string;
  }>().notNull().default({}),
  storageProvider: text("storage_provider").notNull().default("s3"), // s3, gcs, etc.
  storageConfig: json("storage_config").$type<Record<string, any>>().notNull().default({}),
  llmConfig: json("llm_config").$type<{
    openai?: {
      apiKey?: string; // Encrypted
      enabled?: boolean;
      model?: string; // e.g., "gpt-4", "gpt-3.5-turbo"
    };
    googleGemini?: {
      apiKey?: string; // Encrypted
      enabled?: boolean;
      model?: string; // e.g., "gemini-pro"
    };
    openRouter?: {
      apiKey?: string; // Encrypted
      enabled?: boolean;
      defaultModel?: string; // e.g., "openai/gpt-4"
    };
    visionModel?: string; // Vision model for liveness/identity verification (e.g., "gemini-1.5-pro-vision")
    aiBuilderModel?: string; // AI model for assessment builder (e.g., "gpt-4o", "gemini-1.5-pro", "openai/gpt-4")
  }>().notNull().default({}),
  domainWhitelist: json("domain_whitelist").$type<{
    enabled?: boolean; // Enable/disable domain whitelisting
    domains?: string[]; // List of allowed email domains (e.g., ["example.com", "company.com"])
  }>().notNull().default({ enabled: false, domains: [] }),
  videoRecordingResolution: text("video_recording_resolution").notNull().default("480p"), // Global default video recording resolution: "480p", "720p", or "1080p"
  language: text("language").default("en"), // Default language for the UI (e.g., "en", "es", "fr", "de", "pt", "zh-CN", "ja")
  systemPrompts: json("system_prompts").$type<{
    assessmentGeneration?: string; // Main prompt for AI assessment generation
    mediaResponseReview?: string; // Review prompt template for video/audio responses (with {level} placeholder)
    aiReviewSystem?: string; // System message for AI review service
    videoAnalysis?: string; // Prompt for video analysis service
    assessmentGenerationSystem?: string; // System message for assessment generation API calls
  }>().notNull().default({}),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  clientIdIdx: index("platform_settings_client_id_idx").on(table.clientId),
}));

// =============================================================================
// INSERT SCHEMAS
// =============================================================================

export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertUserAccessPermissionSchema = createInsertSchema(userAccessPermissions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertUserInviteSchema = createInsertSchema(userInvites).omit({
  id: true,
  createdAt: true,
});

export const insertClientSchema = createInsertSchema(clients).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCampaignSchema = createInsertSchema(campaigns).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertProjectSchema = createInsertSchema(projects).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertAssessmentSchema = createInsertSchema(assessments).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  publishedAt: true,
});

export const insertBlockSchema = createInsertSchema(blocks).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertAssessmentSubmissionSchema = createInsertSchema(assessmentSubmissions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertBlockResponseSchema = createInsertSchema(blockResponses).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertApiKeySchema = createInsertSchema(apiKeys).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastUsedAt: true,
});

export const insertPlatformSettingsSchema = createInsertSchema(platformSettings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertPlatformSettingsGlobalSchema = createInsertSchema(platformSettingsGlobal).omit({
  createdAt: true,
  updatedAt: true,
});

export const insertSubscriptionPlanSchema = createInsertSchema(subscriptionPlans).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertSubscriptionSchema = createInsertSchema(subscriptions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertClientCreditsSchema = createInsertSchema(clientCredits).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCreditTransactionSchema = createInsertSchema(creditTransactions).omit({
  id: true,
  createdAt: true,
});

export const insertBlockCreditCostSchema = createInsertSchema(blockCreditCosts).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertProctoringCreditCostSchema = createInsertSchema(proctoringCreditCosts).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

// =============================================================================
// EXPORT TYPES
// =============================================================================

export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type Client = typeof clients.$inferSelect;
export type InsertClient = z.infer<typeof insertClientSchema>;
export type Campaign = typeof campaigns.$inferSelect;
export type InsertCampaign = z.infer<typeof insertCampaignSchema>;
export type Project = typeof projects.$inferSelect;
export type InsertProject = z.infer<typeof insertProjectSchema>;
export type Assessment = typeof assessments.$inferSelect;
export type InsertAssessment = z.infer<typeof insertAssessmentSchema>;
export type Block = typeof blocks.$inferSelect;
export type InsertBlock = z.infer<typeof insertBlockSchema>;
export type AssessmentSubmission = typeof assessmentSubmissions.$inferSelect;
export type InsertAssessmentSubmission = z.infer<typeof insertAssessmentSubmissionSchema>;
export type BlockResponse = typeof blockResponses.$inferSelect;
export type InsertBlockResponse = z.infer<typeof insertBlockResponseSchema>;
export type ApiKey = typeof apiKeys.$inferSelect;
export type InsertApiKey = z.infer<typeof insertApiKeySchema>;
export type WebhookEvent = typeof webhookEvents.$inferSelect;
export type InsertWebhookEvent = typeof webhookEvents.$inferInsert;
export type PlatformSettingsGlobal = typeof platformSettingsGlobal.$inferSelect;
export type InsertPlatformSettingsGlobal = z.infer<typeof insertPlatformSettingsGlobalSchema>;
export type PlatformSettings = typeof platformSettings.$inferSelect;
export type InsertPlatformSettings = z.infer<typeof insertPlatformSettingsSchema>;
export type UserAccessPermission = typeof userAccessPermissions.$inferSelect;
export type InsertUserAccessPermission = typeof userAccessPermissions.$inferInsert;
export type ClientUser = typeof clientUsers.$inferSelect;
export type InsertClientUser = typeof clientUsers.$inferInsert;
export type UserInvite = typeof userInvites.$inferSelect;
export type InsertUserInvite = typeof userInvites.$inferInsert;
export type LivenessCheck = typeof livenessChecks.$inferSelect;
export type InsertLivenessCheck = typeof livenessChecks.$inferInsert;
export type SubscriptionPlan = typeof subscriptionPlans.$inferSelect;
export type InsertSubscriptionPlan = z.infer<typeof insertSubscriptionPlanSchema>;
export type Subscription = typeof subscriptions.$inferSelect;
export type InsertSubscription = z.infer<typeof insertSubscriptionSchema>;
export type ClientCredits = typeof clientCredits.$inferSelect;
export type InsertClientCredits = z.infer<typeof insertClientCreditsSchema>;
export type CreditTransaction = typeof creditTransactions.$inferSelect;
export type InsertCreditTransaction = z.infer<typeof insertCreditTransactionSchema>;
export type BlockCreditCost = typeof blockCreditCosts.$inferSelect;
export type InsertBlockCreditCost = z.infer<typeof insertBlockCreditCostSchema>;
export type ProctoringCreditCost = typeof proctoringCreditCosts.$inferSelect;
export type InsertProctoringCreditCost = z.infer<typeof insertProctoringCreditCostSchema>;

