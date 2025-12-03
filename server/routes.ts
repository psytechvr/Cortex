import type { Express } from "express";
import { Router } from "express";
// Don't import storage at top level - it triggers db initialization
// import { storage } from "./storage";
import type { InsertClient } from "@shared/schema";
import { getStorageService } from "./services/storage";
import { authenticateToken } from "./middleware/auth";
import { authenticateApiKey, requirePermission } from "./middleware/apiKeyAuth";
import type { InsertUser } from "@shared/schema";
import { configureCORS, configureHelmet, publicRateLimit, adminRateLimit } from "./middleware/security";
import { webhookService } from "./services/webhookService";
import { encryptApiKey, isEncrypted } from "./utils/encryption";
import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { reviewBlockResponse } from "./services/aiReviewService";
import { getAvailableLLMModels } from "./services/llmModelService";
import { generateAIAssessment } from "./services/aiAssessmentService";
import { transcribeBlockResponse } from "./services/transcriptionService";
import { analyzeBlockResponseVideo } from "./services/videoAnalysisService";

export async function registerRoutes(app: Express): Promise<void> {
  console.log('[BOOT] Routes file loaded');
  
  // Lazy import storage to avoid triggering db initialization at module load time
  // Make it defensive - if DB connection fails, routes can still be registered
  let storage: any = null;
  try {
    const storageModule = await import("./storage");
    storage = storageModule.storage;
    console.log('[BOOT] Storage imported successfully');
  } catch (error: any) {
    console.error('[BOOT] Failed to import storage:', error?.message);
    console.warn('[BOOT] Routes will be registered but database operations will fail');
    // Create a mock storage object that throws errors when used
    storage = {
      getUserByAuth0Id: () => { throw new Error("Database not available"); },
      getUserByEmail: () => { throw new Error("Database not available"); },
      createUser: () => { throw new Error("Database not available"); },
      updateUser: () => { throw new Error("Database not available"); },
      getClient: () => { throw new Error("Database not available"); },
      createClient: () => { throw new Error("Database not available"); },
      addUserToClient: () => { throw new Error("Database not available"); },
      getClientUsersForUser: () => { throw new Error("Database not available"); },
      getPlatformSettings: () => { throw new Error("Database not available"); },
    };
  }
  
  // Log all registered routes for debugging
  const logRoutes = () => {
    const routes: string[] = [];
    app._router?.stack?.forEach((middleware: any) => {
      if (middleware.route) {
        const methods = Object.keys(middleware.route.methods).join(',').toUpperCase();
        routes.push(`${methods} ${middleware.route.path}`);
      }
    });
    console.log('[BOOT] Registered routes:', routes.filter(r => r.includes('/api/admin')));
  };

  // Auth0 routes - MUST be defined BEFORE security middleware
  // to avoid CORS/Helmet blocking the OAuth callback
  let isAuth0Configured: boolean = false;
  let auth0AuthorizationURL: string = "";
  let auth0TokenURL: string = "";
  let auth0UserInfoURL: string = "";
  let callbackURL: string = "";
  let auth0ClientId: string = "";
  let auth0ClientSecret: string = "";
  let serverBaseUrl: string = "";

  try {
    const auth0Config = await import("./config/auth0");
    isAuth0Configured = Boolean(auth0Config.isAuth0Configured);
    auth0AuthorizationURL = String(auth0Config.auth0AuthorizationURL || "");
    auth0TokenURL = String(auth0Config.auth0TokenURL || "");
    auth0UserInfoURL = String(auth0Config.auth0UserInfoURL || "");
    callbackURL = String(auth0Config.callbackURL || "");
    auth0ClientId = String(auth0Config.auth0ClientId || "");
    auth0ClientSecret = String(auth0Config.auth0ClientSecret || "");
    serverBaseUrl = String(auth0Config.serverBaseUrl || "");
    
    if (!isAuth0Configured) {
      console.warn("[Routes] Auth0 not configured - authentication routes will not work");
    } else {
      console.log("[Routes] Auth0 routes will be registered");
    }
  } catch (error: any) {
    console.error("[Routes] Error loading Auth0 config:", error);
    console.warn("[Routes] Auth0 routes will not be available");
  }

  // Simple Auth0 login - redirects to Auth0 authorization
  // Always register the route, even if Auth0 isn't configured (returns 503)
  app.get("/api/auth/login", (req: any, res) => {
    console.log("[Auth0] /api/auth/login route hit");
    
    if (!isAuth0Configured) {
      console.warn("[Auth0] Auth0 not configured, returning 503");
      return res.status(503).json({ error: "Auth0 is not configured" });
    }

    if (!auth0AuthorizationURL || !auth0ClientId) {
      console.error("[Auth0] Missing Auth0 configuration:", {
        hasAuth0AuthorizationURL: !!auth0AuthorizationURL,
        hasAuth0ClientId: !!auth0ClientId,
      });
      return res.status(503).json({ error: "Auth0 is not properly configured" });
    }

    // Generate state for CSRF protection
    const state = randomBytes(32).toString('hex');
    req.session.auth0State = state;
    req.session.save((err: any) => {
      if (err) {
        console.error("[Auth0] Error saving session:", err);
      }
    });

    // Build authorization URL
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: auth0ClientId,
      redirect_uri: callbackURL,
      scope: 'openid profile email',
      state: state,
    });

    const authUrl = `${auth0AuthorizationURL}?${params.toString()}`;
    console.log("[Auth0] Redirecting to Auth0:", authUrl);
    res.redirect(authUrl);
  });
  
  // Verify routes are registered
  const registeredRoutes = app._router?.stack?.filter((layer: any) => {
    if (layer.route) {
      const path = layer.route.path;
      return path === "/api/auth/login" || 
             path === "/api/auth/callback" || 
             path === "/api/auth/token" || 
             path === "/api/auth/logout";
    }
    return false;
  }) || [];
  
  console.log("[Routes] ✅ Auth0 routes registered:", {
    login: registeredRoutes.some((r: any) => r.route?.path === "/api/auth/login"),
    callback: registeredRoutes.some((r: any) => r.route?.path === "/api/auth/callback"),
    token: registeredRoutes.some((r: any) => r.route?.path === "/api/auth/token"),
    logout: registeredRoutes.some((r: any) => r.route?.path === "/api/auth/logout"),
  });

  // Simple Auth0 callback - handles OAuth callback manually
  // Always register the route, even if Auth0 isn't configured (returns 503)
  app.get("/api/auth/callback", async (req: any, res) => {
    console.log("[Auth0] /api/auth/callback route hit");
    if (!isAuth0Configured) {
      return res.status(503).json({ error: "Auth0 is not configured" });
    }

    if (!auth0TokenURL || !auth0UserInfoURL || !auth0ClientId || !auth0ClientSecret) {
      console.error("[Auth0] Missing Auth0 configuration");
      return res.status(503).json({ error: "Auth0 is not properly configured" });
    }

    const frontendUrl =
      process.env.FRONTEND_URL ||
      process.env.AUTH0_BASE_URL ||
      process.env.APP_BASE_URL ||
      "http://localhost:3000";

    try {
      // Check for errors from Auth0
      if (req.query.error) {
        console.error("[Auth0] OAuth error:", req.query.error, req.query.error_description);
        return res.redirect(
          `${frontendUrl}/login?error=auth_failed&details=${encodeURIComponent(req.query.error_description || req.query.error)}`
        );
      }

      // Validate state parameter (CSRF protection)
      const state = req.query.state;
      if (!state || state !== req.session?.auth0State) {
        console.error("[Auth0] Invalid or missing state parameter");
        return res.redirect(`${frontendUrl}/login?error=invalid_state`);
      }

      // Clear state from session
      delete req.session.auth0State;

      // Get authorization code
      const code = req.query.code;
      if (!code) {
        console.error("[Auth0] No authorization code in callback");
        return res.redirect(`${frontendUrl}/login?error=no_code`);
      }

      // Exchange code for access token
      console.log("[Auth0] Exchanging code for token");
      const tokenResponse = await fetch(auth0TokenURL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          grant_type: 'authorization_code',
          client_id: auth0ClientId,
          client_secret: auth0ClientSecret,
          code: code,
          redirect_uri: callbackURL,
        }),
      });

      if (!tokenResponse.ok) {
        const error = await tokenResponse.text();
        console.error("[Auth0] Token exchange failed:", error);
        return res.redirect(`${frontendUrl}/login?error=token_exchange_failed`);
      }

      const tokenData = await tokenResponse.json();
      const accessToken = tokenData.access_token;

      // Get user info from Auth0
      console.log("[Auth0] Fetching user info");
      const userInfoResponse = await fetch(auth0UserInfoURL, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
        },
      });

      if (!userInfoResponse.ok) {
        const error = await userInfoResponse.text();
        console.error("[Auth0] User info fetch failed:", error);
        return res.redirect(`${frontendUrl}/login?error=userinfo_failed`);
      }

      const auth0User = await userInfoResponse.json();
      console.log("[Auth0] User info received:", { email: auth0User.email, sub: auth0User.sub });

      const email = auth0User.email;
      const sub = auth0User.sub; // Auth0 user ID
      const firstName = auth0User.given_name || auth0User.name?.split(" ")[0] || "";
      const lastName = auth0User.family_name || auth0User.name?.split(" ").slice(1).join(" ") || "";
      const avatarUrl = auth0User.picture || "";

      if (!email) {
        console.error("[Auth0] No email found in Auth0 profile");
        return res.redirect(`${frontendUrl}/login?error=no_email`);
      }

      // Check if storage is available
      if (!storage) {
        console.error("[Auth0] Storage not available - database connection failed");
        return res.redirect(`${frontendUrl}/login?error=database_unavailable`);
      }

      // Find or create user
      let user;
      let userClient: any = null;
      let userClientId = "";
      
      try {
        user = await storage.getUserByAuth0Id(sub);
        if (!user) {
          user = await storage.getUserByEmail(email);
        }

        if (user) {
          await storage.updateUser(user.id, {
            auth0Id: sub,
            email,
            firstName: firstName || user.firstName,
            lastName: lastName || user.lastName,
            avatarUrl: avatarUrl || user.avatarUrl,
          });
        } else {
          const clientId = process.env.DEV_CLIENT_ID || "dev-client-id";
          let client = await storage.getClient(clientId);
          if (!client) {
            client = await storage.createClient({
              name: "Default Client",
              description: "Default client for Auth0 users",
            });
          }

          const userData: InsertUser = {
            email,
            auth0Id: sub,
            firstName,
            lastName,
            avatarUrl,
            role: "viewer",
          };
          user = await storage.createUser(userData);
          await storage.addUserToClient(client.id, user.id, "viewer");
        }

        // Get user's client
        const userClientUsers = await storage.getClientUsersForUser(user.id);
        userClient = userClientUsers.length > 0 ? userClientUsers[0] : null;
        userClientId = userClient?.clientId || "";

        // Check domain whitelist if enabled
        const settings = await storage.getPlatformSettings(userClientId);
        if (settings?.domainWhitelist?.enabled && settings.domainWhitelist.domains && settings.domainWhitelist.domains.length > 0) {
          const userEmail = user.email || "";
          const userDomain = userEmail.split("@")[1]?.toLowerCase();
          const allowedDomains = settings.domainWhitelist.domains;

          if (!userDomain || !allowedDomains.includes(userDomain)) {
            return res.redirect(`${frontendUrl}/login?error=domain_not_allowed`);
          }
        }
      } catch (dbError: any) {
        console.error("[Auth0] Database error during user lookup/creation:", dbError);
        console.error("[Auth0] Error message:", dbError?.message);
        console.error("[Auth0] Error code:", dbError?.code);
        console.error("[Auth0] Error stack:", dbError?.stack);
        
        // Provide more specific error message based on error type
        let errorParam = "database_error";
        if (dbError?.code === "ETIMEDOUT" || dbError?.message?.includes("ETIMEDOUT")) {
          errorParam = "database_timeout";
          console.error("[Auth0] Database connection timeout - check Cloud SQL connection configuration");
        } else if (dbError?.code === "ECONNREFUSED" || dbError?.message?.includes("ECONNREFUSED")) {
          errorParam = "database_connection_refused";
          console.error("[Auth0] Database connection refused - check Cloud SQL access and network configuration");
        }
        
        return res.redirect(`${frontendUrl}/login?error=${errorParam}`);
      }

      // Generate JWT token
      const clientRole = userClient?.role || user.role;
      const { generateToken } = await import("./middleware/auth");
      const token = generateToken({
        id: user.id,
        email: user.email,
        clientId: userClientId,
        role: clientRole,
      });

      // Store token in session with a one-time session token ID
      const sessionToken = randomBytes(32).toString('hex');
      (req as any).session.authToken = token;
      (req as any).session.authTokenId = sessionToken;
      (req as any).session.authTokenExpiry = Date.now() + 60000; // Expire after 1 minute
      
      (req as any).session.save((err: any) => {
        if (err) {
          console.error("[Auth0] Error saving session:", err);
          // Fallback to URL-based approach if session save fails
          const encodedToken = encodeURIComponent(token);
          return res.redirect(`${frontendUrl}/auth/callback?token=${encodedToken}`);
        }
        
        // Redirect to frontend with session token ID
        res.redirect(`${frontendUrl}/auth/callback?sessionToken=${sessionToken}`);
      });
    } catch (error: any) {
      console.error("[Routes] Error in Auth0 callback:", error);
      console.error("[Routes] Error stack:", error?.stack);
      res.redirect(`${frontendUrl}/login?error=server_error`);
    }
  });

  // Token retrieval endpoint - fetches JWT token from session using session token ID
  // This is called by the frontend after redirect from post-login handler
  app.get("/api/auth/token", async (req: any, res) => {
    console.log("[Auth0] /api/auth/token route hit");
    try {
      const sessionToken = req.query.sessionToken as string;
      
      if (!sessionToken) {
        console.error("[Auth0] Token endpoint called without sessionToken");
        return res.status(400).json({ error: "sessionToken parameter required" });
      }

      console.log("[Auth0] Token retrieval request, sessionToken:", sessionToken.substring(0, 16) + "...");
      console.log("[Auth0] Session exists:", !!req.session);
      console.log("[Auth0] Session authTokenId:", req.session?.authTokenId ? req.session.authTokenId.substring(0, 16) + "..." : "missing");
      console.log("[Auth0] Session authToken:", req.session?.authToken ? "exists" : "missing");

      // Check if session token matches
      if (!req.session?.authTokenId || req.session.authTokenId !== sessionToken) {
        console.error("[Auth0] Session token mismatch or missing");
        return res.status(404).json({ error: "Token not found or expired" });
      }

      // Check if token has expired (1 minute expiry)
      const expiry = req.session.authTokenExpiry;
      if (expiry && Date.now() > expiry) {
        console.error("[Auth0] Session token expired");
        delete req.session.authToken;
        delete req.session.authTokenId;
        delete req.session.authTokenExpiry;
        return res.status(410).json({ error: "Token expired" });
      }

      // Retrieve token from session
      const token = req.session.authToken;
      if (!token) {
        console.error("[Auth0] Token not found in session");
        return res.status(404).json({ error: "Token not found" });
      }

      console.log("[Auth0] Token retrieved successfully, length:", token.length);

      // Clear session data after retrieval (one-time use)
      delete req.session.authToken;
      delete req.session.authTokenId;
      delete req.session.authTokenExpiry;

      req.session.save((err: any) => {
        if (err) {
          console.error("[Auth0] Error saving session after token retrieval:", err);
        }
      });

      // Return token to frontend
      res.json({ token });
    } catch (error: any) {
      console.error("[Auth0] Error in token retrieval endpoint:", error);
      console.error("[Auth0] Error stack:", error?.stack);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Logout route - Auth0 middleware handles logout at /api/auth/logout
  // This is a fallback for API calls (Auth0 handles web logout automatically)
  // Simple logout - just clear session
  app.post("/api/auth/logout", (req: any, res) => {
    console.log("[Auth0] /api/auth/logout route hit");
    req.session.destroy((err: any) => {
      if (err) {
        console.error("[Auth0] Logout error:", err);
      }
      res.json({ success: true, message: "Logged out successfully" });
    });
  });

  // Development: Initialize dev client if needed
  if (process.env.NODE_ENV === "development") {
    app.post("/api/dev/clear-all", async (_req, res) => {
      try {
        console.log("[DEV] Clearing all assessment data...");
        await storage.clearAllAssessmentData();
        console.log("[DEV] All data cleared successfully");
        res.json({ success: true, message: "All campaigns, projects, and assessments cleared" });
      } catch (error: any) {
        console.error("[DEV] Error clearing data:", error);
        res.status(500).json({ error: "Failed to clear data", details: error?.message });
      }
    });

    app.post("/api/dev/init", async (_req, res) => {
      try {
        const clientId = process.env.DEV_CLIENT_ID || "dev-client-id";
        // Check if client exists
        const existingClient = await storage.getClient(clientId);
        if (!existingClient) {
          // Create dev client
          const clientData: InsertClient = {
            name: "Development Client",
            description: "Development client for testing",
            active: true,
          };
          const client = await storage.createClient(clientData);
          res.json({ success: true, message: "Dev client initialized", clientId: client.id });
        } else {
          res.json({ success: true, message: "Dev client already exists", clientId });
        }
      } catch (error: any) {
        // If client already exists (unique constraint), that's fine
        if (error?.code === "23505") {
          res.json({ success: true, message: "Dev client already exists", clientId: process.env.DEV_CLIENT_ID || "dev-client-id" });
        } else {
          console.error("Error initializing dev client:", error);
          res.status(500).json({ error: "Failed to initialize dev client", details: error?.message });
        }
      }
    });

    app.post("/api/dev/clear-all", async (_req, res) => {
      try {
        console.log("[DEV] Clearing all assessment data...");
        await storage.clearAllAssessmentData();
        console.log("[DEV] All data cleared successfully");
        
        // Recreate dev client after clearing
        const clientId = process.env.DEV_CLIENT_ID || "dev-client-id";
        try {
          const clientData: InsertClient = {
            name: "Development Client",
            description: "Development client for testing",
            active: true,
          };
          await storage.createClient(clientData);
          console.log("[DEV] Dev client recreated after clear");
        } catch (clientError: any) {
          if (clientError?.code !== "23505") {
            console.error("[DEV] Error recreating dev client:", clientError);
          }
        }
        
        res.json({ success: true, message: "All campaigns, projects, and assessments cleared. Dev client recreated." });
      } catch (error: any) {
        console.error("[DEV] Error clearing data:", error);
        res.status(500).json({ error: "Failed to clear data", details: error?.message });
      }
    });
  }

  // =============================================================================
  // PUBLIC ASSESSMENT ROUTES
  // =============================================================================

  // Get published assessment by public URL
  app.get("/api/assessment/:publicUrl", async (req, res) => {
    try {
      const assessment = await storage.getAssessmentByPublicUrl(req.params.publicUrl);
      if (!assessment) {
        return res.status(404).json({ error: "Assessment not found" });
      }
      if (assessment.status !== "published") {
        return res.status(403).json({ error: "Assessment is not published" });
      }
      const blocks = await storage.getBlocks(assessment.id);
      res.json({ ...assessment, blocks });
    } catch (error) {
      console.error("Error fetching public assessment:", error);
      res.status(500).json({ error: "Failed to fetch assessment" });
    }
  });

  // Submit liveness check (before assessment starts)
  app.post("/api/assessment/:publicUrl/liveness-check", async (req, res) => {
    try {
      const assessment = await storage.getAssessmentByPublicUrl(req.params.publicUrl);
      if (!assessment) {
        return res.status(404).json({ error: "Assessment not found" });
      }
      if (assessment.status !== "published") {
        return res.status(403).json({ error: "Assessment is not published" });
      }

      const {
        attemptNumber,
        videoDataUrl,
        landmarkStabilityScore,
        headMovementScore,
        depthVarianceScore,
        rppgConfidence,
        estimatedHeartRate,
        finalScore,
        passed,
        faceEmbedding,
      } = req.body;

      // Upload video to storage
      const { getStorageService } = await import("./services/storage");
      const storageService = getStorageService();
      
      let videoUrl: string | null = null;
      let videoStorageProvider: "local" | "gcs" = "local";

      if (videoDataUrl) {
        try {
          // Convert data URL to buffer
          const base64Data = videoDataUrl.split(",")[1] || videoDataUrl;
          const videoBuffer = Buffer.from(base64Data, "base64");
          
          // Generate filename
          const filename = `liveness-${assessment.id}-${attemptNumber}-${Date.now()}.mp4`;
          
          // Upload to storage
          const uploadResult = await storageService.uploadFile(
            videoBuffer,
            filename,
            "video/mp4",
            "liveness-checks"
          );
          
          videoUrl = uploadResult.url || uploadResult.key;
          videoStorageProvider = uploadResult.provider || "local";
        } catch (uploadError: any) {
          console.error("[Routes] Error uploading liveness video:", uploadError);
          // Fallback to storing as data URL
          videoUrl = videoDataUrl;
        }
      }

      // Create liveness check record
      const livenessCheck = await storage.createLivenessCheck({
        assessmentId: assessment.id,
        clientId: assessment.clientId,
        attemptNumber,
        videoUrl,
        videoStorageProvider,
        landmarkStabilityScore: Math.round(landmarkStabilityScore * 100),
        headMovementScore: Math.round(headMovementScore * 100),
        depthVarianceScore: Math.round(depthVarianceScore * 100),
        rppgConfidence: Math.round(rppgConfidence * 100),
        estimatedHeartRate: estimatedHeartRate ? Math.round(estimatedHeartRate) : null,
        finalScore: Math.round(finalScore * 100),
        passed,
        faceEmbedding: faceEmbedding || null,
        adminApproved: false,
      });

      res.json(livenessCheck);
    } catch (error: any) {
      console.error("[Routes] Error creating liveness check:", error);
      res.status(500).json({
        error: "Failed to create liveness check",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined,
      });
    }
  });

  // Submit assessment response
  app.post("/api/assessment/:publicUrl/submit", async (req, res) => {
    try {
      console.log("[Routes] ========== SUBMISSION START ==========");
      console.log("[Routes] Submitting assessment for publicUrl:", req.params.publicUrl);
      console.log("[Routes] Request body:", JSON.stringify(req.body, null, 2));
      
      const assessment = await storage.getAssessmentByPublicUrl(req.params.publicUrl);
      if (!assessment) {
        console.log("[Routes] Assessment not found for publicUrl:", req.params.publicUrl);
        return res.status(404).json({ error: "Assessment not found" });
      }
      if (assessment.status !== "published") {
        console.log("[Routes] Assessment not published:", assessment.id, assessment.status);
        return res.status(403).json({ error: "Assessment is not published" });
      }

      const { email, firstName, lastName, name, responses, integrityViolations, systemInfo, faceEmbedding, countdownScreenshot, oneMinuteScreenshot, twoMinuteScreenshot, photoIdScreenshot } = req.body;
      
      console.log("[Routes] Screenshot data received:", {
        hasOneMinuteScreenshot: !!oneMinuteScreenshot,
        oneMinuteScreenshotLength: oneMinuteScreenshot?.length || 0,
        oneMinuteScreenshotPreview: oneMinuteScreenshot?.substring(0, 100) || "none",
        hasTwoMinuteScreenshot: !!twoMinuteScreenshot,
        hasCountdownScreenshot: !!countdownScreenshot,
      });
      
      // Process and validate integrity violations
      const processedViolations = integrityViolations || {};
      const violationCount = 
        (processedViolations.copyAttempts || 0) +
        (processedViolations.pasteAttempts?.length || 0) +
        (processedViolations.proctoring?.lookAway?.length || 0) +
        (processedViolations.proctoring?.multipleFaces?.length || 0) +
        (processedViolations.fullScreenExits?.length || 0) +
        (processedViolations.multipleScreens?.length || 0) +
        (processedViolations.differentPerson?.length || 0);
      
      console.log("[Routes] Creating submission with:", {
        assessmentId: assessment.id,
        clientId: assessment.clientId,
        email,
        firstName,
        lastName,
        name,
        responseCount: responses?.length || 0,
        hasIntegrityViolations: !!integrityViolations,
        violationCount,
        integrityViolations: integrityViolations ? JSON.stringify(integrityViolations) : "none"
      });
      
      // Create submission with status "to_review" instead of "completed"
      let submission;
      try {
        submission = await storage.createAssessmentSubmission({
        assessmentId: assessment.id,
        clientId: assessment.clientId,
        email: email || null,
        firstName: firstName || null,
        lastName: lastName || null,
        name: name || (firstName && lastName ? `${firstName} ${lastName}` : firstName || lastName || null), // Legacy field
        status: "to_review",
        progress: 100,
        submittedAt: new Date(),
          integrityViolations: processedViolations,
          systemInfo: systemInfo || undefined,
          faceEmbedding: faceEmbedding || undefined,
          countdownScreenshot: countdownScreenshot ? countdownScreenshot : null,
          oneMinuteScreenshot: oneMinuteScreenshot ? oneMinuteScreenshot : null,
          twoMinuteScreenshot: twoMinuteScreenshot ? twoMinuteScreenshot : null,
          photoIdScreenshot: photoIdScreenshot ? photoIdScreenshot : null,
        });
      console.log("[Routes] Submission created:", submission.id, {
        hasOneMinuteScreenshot: !!submission.oneMinuteScreenshot,
        oneMinuteScreenshotLength: submission.oneMinuteScreenshot?.length || 0,
        hasTwoMinuteScreenshot: !!submission.twoMinuteScreenshot,
        hasCountdownScreenshot: !!submission.countdownScreenshot,
      });
      } catch (submissionError: any) {
        console.error("[Routes] Error creating submission:", submissionError);
        console.error("[Routes] Submission error details:", {
          message: submissionError?.message,
          code: submissionError?.code,
          constraint: submissionError?.constraint,
          detail: submissionError?.detail,
        });
        throw new Error(`Failed to create submission: ${submissionError?.message || "Unknown error"}`);
      }

      // Create responses
      let totalScore = 0;
      let maxScore = 0;
      const responseList = responses || [];
      const storageService = getStorageService();
      
      console.log("[Routes] Processing", responseList.length, "responses");
      
      for (const response of responseList) {
        if (!response.blockId) {
          console.warn("[Routes] Response missing blockId:", response);
          continue;
        }
        
        const block = await storage.getBlock(response.blockId);
        if (!block) {
          console.warn("[Routes] Block not found:", response.blockId);
          continue;
        }
        
        console.log("[Routes] Creating block response for block:", response.blockId, "type:", block.type);
        console.log("[Routes] Full response object:", JSON.stringify(response, null, 2));
        
        let responseData = response.responseData || {};
        
        // Debug: Log responseData structure for multiple-choice
        if (block.type === "multiple_choice") {
          console.log("[Routes] 🔍 Multiple-choice block DEBUG:", {
            responseData,
            selectedOptionId: responseData.selectedOptionId,
            responseObjectKeys: Object.keys(response),
            hasResponseData: !!response.responseData,
          });
        }
        
        // Calculate score for auto-graded blocks (multiple choice, multi-select, and comparison blocks)
        let calculatedScore: number | null = null;
        let calculatedMaxScore: number | null = null;
        
        // Auto-grade regular multiple-choice blocks
        // IMPORTANT: Check both responseData.selectedOptionId AND response.selectedOptionId (client might send it at top level)
        const selectedOptionId = responseData.selectedOptionId || (response as any).selectedOptionId;
        
        if (block.type === "multiple_choice" && block.config?.options && selectedOptionId) {
          console.log(`[Routes] Auto-grading multiple-choice block ${block.id}:`, {
            selectedOptionId: selectedOptionId,
            fromResponseData: responseData.selectedOptionId,
            fromResponseTopLevel: (response as any).selectedOptionId,
            availableOptions: block.config.options.map((opt: any) => ({ value: opt.value, correct: opt.correct })),
            blockPoints: block.config?.points || 1,
          });
          
          const selectedOption = block.config.options.find((opt: any) => opt.value === selectedOptionId);
          const blockPoints = block.config?.points || 1;
          
          console.log(`[Routes] Found selected option:`, selectedOption);
          
          if (selectedOption?.correct) {
            calculatedScore = blockPoints;
            calculatedMaxScore = blockPoints;
            console.log(`[Routes] ✅ Auto-graded multiple-choice block ${block.id}: CORRECT answer, score = ${calculatedScore}/${calculatedMaxScore}`);
          } else {
            calculatedScore = 0;
            calculatedMaxScore = blockPoints;
            console.log(`[Routes] ❌ Auto-graded multiple-choice block ${block.id}: INCORRECT answer, score = 0/${calculatedMaxScore}`);
          }
        } else if (block.type === "multiple_choice") {
          console.log(`[Routes] ⚠️ Cannot auto-grade multiple-choice block ${block.id}:`, {
            hasOptions: !!block.config?.options,
            hasSelectedOptionIdInResponseData: !!responseData.selectedOptionId,
            hasSelectedOptionIdInResponse: !!(response as any).selectedOptionId,
            selectedOptionIdInResponseData: responseData.selectedOptionId,
            selectedOptionIdInResponse: (response as any).selectedOptionId,
            optionsCount: block.config?.options?.length || 0,
            responseDataKeys: Object.keys(responseData),
            responseKeys: Object.keys(response),
          });
        }
        // Auto-grade regular multi-select blocks
        else if (block.type === "multi_select" && block.config?.options && responseData.selectedOptionIds) {
          const correctOptions = block.config.options.filter((opt: any) => opt.correct) || [];
          const selectedIds = responseData.selectedOptionIds;
          const correctIds = correctOptions.map((opt: any) => opt.value);
          const blockPoints = block.config?.points || 1;
          
          // Check if all correct options are selected and no incorrect options are selected
          const isCorrect = correctIds.length === selectedIds.length && 
            correctIds.every((id: string) => selectedIds.includes(id)) &&
            selectedIds.every((id: string) => correctIds.includes(id));
          
          if (isCorrect) {
            calculatedScore = blockPoints;
            calculatedMaxScore = blockPoints;
            console.log(`[Routes] Auto-graded multi-select block ${block.id}: correct answer, score = ${calculatedScore}`);
          } else {
            calculatedScore = 0;
            calculatedMaxScore = blockPoints;
            console.log(`[Routes] Auto-graded multi-select block ${block.id}: incorrect answer, score = 0`);
          }
        }
        // Calculate score for comparison blocks
        else if (block.type === "comparison_block" && block.config?.comparisonItems && responseData.comparisonResponses) {
          let blockTotalScore = 0;
          let blockMaxScore = 0;
          
          // Iterate through each comparison item and its questions
          for (const item of block.config.comparisonItems) {
            const itemResponse = (responseData.comparisonResponses || []).find(
              (r: any) => r.mediaItemId === item.id
            );
            
            if (item.questions) {
              for (const question of item.questions) {
                const questionResponse = itemResponse?.questionResponses?.find(
                  (r: any) => r.questionId === question.id
                );
                
                const questionPoints = question.points || block.config?.points || 1;
                blockMaxScore += questionPoints;
                
                // Auto-grade multiple choice and multi-select
                if (question.type === "multiple_choice" && questionResponse?.selectedOptionId) {
                  const selectedOption = question.options?.find(opt => opt.value === questionResponse.selectedOptionId);
                  if (selectedOption?.correct) {
                    blockTotalScore += questionPoints;
                  }
                } else if (question.type === "multi_select" && questionResponse?.selectedOptionIds) {
                  const correctOptions = question.options?.filter(opt => opt.correct) || [];
                  const selectedIds = questionResponse.selectedOptionIds;
                  const correctIds = correctOptions.map(opt => opt.value);
                  const isCorrect = correctIds.length === selectedIds.length && 
                    correctIds.every((id: string) => selectedIds.includes(id)) &&
                    selectedIds.every((id: string) => correctIds.includes(id));
                  if (isCorrect) {
                    blockTotalScore += questionPoints;
                  }
                }
                // Free text questions will be graded by AI if configured
              }
            }
          }
          
          calculatedScore = blockTotalScore;
          calculatedMaxScore = blockMaxScore;
          console.log(`[Routes] Auto-graded comparison block ${block.id}: score = ${calculatedScore} / ${calculatedMaxScore}`);
        }
        
        // Handle media uploads (audio/video) - upload to storage if blob is provided
        if ((block.type === "audio_response" || block.type === "video_response") && responseData.mediaDataUrl) {
          try {
            // Extract base64 data from data URL
            const base64Match = responseData.mediaDataUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (base64Match) {
              const contentType = base64Match[1];
              const base64Data = base64Match[2];
              const buffer = Buffer.from(base64Data, "base64");
              
              // Determine file extension from content type
              const extension = contentType.includes("video") ? "webm" : contentType.includes("audio") ? "wav" : "bin";
              const filename = `submission-${submission.id}-block-${block.id}.${extension}`;
              const folder = `submissions/${submission.id}`;
              
              // Upload to storage service
              const uploadResult = await storageService.uploadFile(
                buffer,
                filename,
                contentType,
                folder
              );
              
              // Update response data with storage info
              responseData = {
                ...responseData,
                mediaUrl: uploadResult.url,
                mediaStorageProvider: uploadResult.provider,
                ...(uploadResult.provider === "gcs" && { mediaGcsKey: uploadResult.key }),
                ...(uploadResult.provider === "local" && { mediaDataUrl: uploadResult.key }),
                // Remove the original mediaDataUrl if using GCS (to save space)
                ...(uploadResult.provider === "gcs" && { mediaDataUrl: undefined }),
              };
              
              console.log(`[Routes] Uploaded media to ${uploadResult.provider}:`, uploadResult.key);

              // Transcribe audio/video if AI grading is enabled for this block
              // Skip transcription for video responses when video analysis is enabled (to avoid confusion)
              const shouldTranscribe = block.config?.aiReviewProvider && 
                !(block.type === "video_response" && block.config?.useVideoAnalysis);
              
              if (shouldTranscribe) {
                try {
                  console.log(`[Routes] Transcribing ${block.type} for AI grading...`);
                  const transcription = await transcribeBlockResponse(
                    assessment.clientId,
                    buffer,
                    contentType
                  );
                  
                  if (transcription) {
                    responseData.transcription = transcription;
                    console.log(`[Routes] ✅ Transcription completed (${transcription.length} characters): "${transcription.substring(0, 100)}..."`);
                  } else {
                    console.warn(`[Routes] ⚠️ Transcription returned empty for ${block.type}`);
                  }
                } catch (transcriptionError: any) {
                  console.error(`[Routes] ❌ Failed to transcribe ${block.type}:`, transcriptionError);
                  // Don't fail the submission if transcription fails - AI grading can still work with placeholder
                  // The transcription will be null/undefined, and AI review service will handle it
                }
              } else if (block.type === "video_response" && block.config?.useVideoAnalysis) {
                console.log(`[Routes] Skipping transcription for video response - video analysis is enabled`);
              }

              // Perform video analysis if enabled (for video_response blocks only)
              if (block.type === "video_response" && block.config?.useVideoAnalysis) {
                try {
                  // Validate buffer before sending to analysis
                  if (!buffer || buffer.length === 0) {
                    throw new Error("Video buffer is empty or invalid");
                  }
                  
                  const bufferSizeMB = (buffer.length / (1024 * 1024)).toFixed(2);
                  console.log(`[Routes] 🎥 Starting video analysis for block ${block.id}...`);
                  console.log(`[Routes] Video buffer size: ${bufferSizeMB} MB (${buffer.length} bytes)`);
                  console.log(`[Routes] Content type: ${contentType}`);
                  console.log(`[Routes] AI Provider: ${block.config?.aiReviewProvider || 'not set'}`);
                  console.log(`[Routes] AI Model: ${block.config?.aiReviewModel || 'not set (will default to Gemini 2.5 Pro)'}`);
                  
                  // Verify buffer contains valid video data by checking magic bytes
                  const magicBytes = buffer.slice(0, 12);
                  const magicHex = magicBytes.toString('hex');
                  console.log(`[Routes] Video file magic bytes (first 12 bytes): ${magicHex}`);
                  
                  // Check for common video file signatures
                  const isWebM = magicBytes[0] === 0x1A && magicBytes[1] === 0x45 && magicBytes[2] === 0xDF && magicBytes[3] === 0xA3;
                  const isMP4 = magicBytes[4] === 0x66 && magicBytes[5] === 0x74 && magicBytes[6] === 0x79 && magicBytes[7] === 0x70;
                  const isValidVideo = isWebM || isMP4;
                  
                  if (!isValidVideo) {
                    console.warn(`[Routes] ⚠️ Warning: Video file signature may be invalid. Magic bytes: ${magicHex}`);
                    console.warn(`[Routes] This might indicate the buffer is corrupted or not a valid video file.`);
                  } else {
                    console.log(`[Routes] ✅ Video file signature validated (${isWebM ? 'WebM' : 'MP4'})`);
                  }
                  
                  const videoAnalysis = await analyzeBlockResponseVideo(
                    assessment.clientId,
                    block,
                    buffer,
                    contentType
                  );
                  
                  if (videoAnalysis) {
                    responseData.videoAnalysis = videoAnalysis;
                    console.log(`[Routes] ✅ Video analysis completed (${videoAnalysis.length} characters)`);
                    console.log(`[Routes] Analysis preview: "${videoAnalysis.substring(0, 150)}..."`);
                  } else {
                    console.warn(`[Routes] ⚠️ Video analysis returned empty for block ${block.id}`);
                  }
                } catch (videoAnalysisError: any) {
                  console.error(`[Routes] ❌ Failed to analyze video for block ${block.id}:`, videoAnalysisError);
                  console.error(`[Routes] Error details:`, {
                    message: videoAnalysisError?.message,
                    stack: videoAnalysisError?.stack,
                  });
                  // Don't fail the submission if video analysis fails - AI grading can still work with transcription
                  // The videoAnalysis will be null/undefined, and AI review service will handle it
                }
              }
            }
          } catch (uploadError) {
            console.error("[Routes] Failed to upload media, keeping data URL:", uploadError);
            // Keep the original mediaDataUrl if upload fails
          }
        }
        
        let blockResponse;
        try {
          // Use calculated score for comparison blocks, otherwise use provided score
          const finalScore = calculatedScore !== null ? calculatedScore : (response.score || null);
          const finalMaxScore = calculatedMaxScore !== null ? calculatedMaxScore : (block.config?.points || null);
          
          console.log(`[Routes] Creating block response for ${block.type} block ${block.id}:`, {
            calculatedScore,
            calculatedMaxScore,
            finalScore,
            finalMaxScore,
            providedScore: response.score,
            blockPoints: block.config?.points,
          });
          
          blockResponse = await storage.createBlockResponse({
          submissionId: submission.id,
          blockId: response.blockId,
            responseData,
            score: finalScore,
            maxScore: finalMaxScore,
        });
        console.log("[Routes] Block response created:", blockResponse.id, "with score:", blockResponse.score, "/", blockResponse.maxScore);
        } catch (blockResponseError: any) {
          console.error(`[Routes] Error creating block response for block ${response.blockId}:`, blockResponseError);
          console.error("[Routes] Block response error details:", {
            message: blockResponseError?.message,
            code: blockResponseError?.code,
            constraint: blockResponseError?.constraint,
            detail: blockResponseError?.detail,
          });
          throw new Error(`Failed to create block response for block ${response.blockId}: ${blockResponseError?.message || "Unknown error"}`);
        }
        
        if (blockResponse.score !== null) totalScore += blockResponse.score;
        if (blockResponse.maxScore !== null) maxScore += blockResponse.maxScore;
      }

      console.log("[Routes] Updating submission scores:", { totalScore, maxScore });

      // Update submission with scores
      await storage.updateAssessmentSubmission(submission.id, {
        totalScore,
        maxScore,
      });

      console.log("[Routes] Submission completed successfully:", submission.id);

      // Identity verification (run independently for screenshot comparison and Photo ID)
      console.log("[Routes] Starting identity verification", {
        hasCountdownScreenshot: !!countdownScreenshot,
        hasOneMinuteScreenshot: !!oneMinuteScreenshot,
        hasTwoMinuteScreenshot: !!twoMinuteScreenshot,
        hasPhotoIdScreenshot: !!photoIdScreenshot,
        hasFirstName: !!firstName,
        hasLastName: !!lastName,
      });
      
      try {
        const { compareFaceImages, extractNameFromPhotoId } = await import("./services/visionService");
        const identityVerification: any = {};
        
        // Compare screenshots for face verification
        // Priority: countdown vs 1-minute, then countdown vs 2-minute if 1-minute not available
        if (countdownScreenshot && oneMinuteScreenshot) {
          console.log("[Routes] Comparing countdown and 1-minute screenshots...");
          try {
            const comparisonResult = await compareFaceImages(
              countdownScreenshot,
              oneMinuteScreenshot,
              assessment.clientId
            );
            identityVerification.screenshotComparison = {
              ...comparisonResult,
              comparisonType: "countdown_vs_1minute"
            };
            console.log("[Routes] ✅ Screenshot comparison (countdown vs 1-minute) completed:", comparisonResult);
          } catch (comparisonError: any) {
            console.error("[Routes] ❌ Error comparing countdown vs 1-minute screenshots:", comparisonError?.message || comparisonError);
            identityVerification.screenshotComparison = {
              error: comparisonError?.message || "Failed to compare screenshots",
              comparisonType: "countdown_vs_1minute",
              timestamp: new Date().toISOString(),
            };
            // Continue with Photo ID verification even if screenshot comparison fails
          }
        } else if (countdownScreenshot && twoMinuteScreenshot) {
          // Fallback to 2-minute if 1-minute not available
          console.log("[Routes] Comparing countdown and 2-minute screenshots (1-minute not available)...");
          try {
            const comparisonResult = await compareFaceImages(
              countdownScreenshot,
              twoMinuteScreenshot,
              assessment.clientId
            );
            identityVerification.screenshotComparison = {
              ...comparisonResult,
              comparisonType: "countdown_vs_2minute"
            };
            console.log("[Routes] ✅ Screenshot comparison (countdown vs 2-minute) completed:", comparisonResult);
          } catch (comparisonError: any) {
            console.error("[Routes] ❌ Error comparing countdown vs 2-minute screenshots:", comparisonError?.message || comparisonError);
            identityVerification.screenshotComparison = {
              error: comparisonError?.message || "Failed to compare screenshots",
              comparisonType: "countdown_vs_2minute",
              timestamp: new Date().toISOString(),
            };
            // Continue with Photo ID verification even if screenshot comparison fails
          }
        } else {
          console.log("[Routes] Skipping screenshot comparison - missing screenshots:", {
            hasCountdown: !!countdownScreenshot,
            hasOneMinute: !!oneMinuteScreenshot,
            hasTwoMinute: !!twoMinuteScreenshot,
          });
        }
        
        // Extract name from Photo ID if available (runs independently)
        // ALWAYS run Photo ID verification if screenshot is present, even if name fields are missing
        if (photoIdScreenshot) {
          console.log("[Routes] Extracting name from Photo ID...", {
            hasPhotoId: true,
            hasFirstName: !!firstName,
            hasLastName: !!lastName,
          });
          try {
            const extractionResult = await extractNameFromPhotoId(photoIdScreenshot, assessment.clientId);
            const extractedNameRaw = extractionResult.extractedName.trim();
            
            console.log("[Routes] Photo ID extraction result:", {
              extractedName: extractedNameRaw,
            });
            
            // Only compare names if both firstName and lastName are provided
            let matches: boolean | null = null;
            let extractedFirstName: string | null = null;
            let extractedLastName: string | null = null;
            
            if (firstName && lastName) {
              // Normalize names for comparison (lowercase, remove extra spaces, remove punctuation)
              const normalizeName = (name: string) => {
                return name
                  .toLowerCase()
                  .trim()
                  .replace(/[.,;:]/g, "") // Remove common punctuation
                  .replace(/\s+/g, " "); // Normalize whitespace
              };
              
              const normalizedExtracted = normalizeName(extractedNameRaw);
              const normalizedEnteredFirst = normalizeName(firstName);
              const normalizedEnteredLast = normalizeName(lastName);
              const normalizedEnteredFull = `${normalizedEnteredFirst} ${normalizedEnteredLast}`;
              const normalizedEnteredReversed = `${normalizedEnteredLast} ${normalizedEnteredFirst}`;
              
              // Try to extract first and last name from Photo ID for better matching
              // Split by common separators (comma, space)
              const nameParts = extractedNameRaw
                .split(/[,;]/)
                .map(part => part.trim())
                .filter(part => part.length > 0);
              
              // If comma-separated, likely "Last, First" format
              if (nameParts.length >= 2 && extractedNameRaw.includes(",")) {
                extractedLastName = nameParts[0].trim();
                extractedFirstName = nameParts.slice(1).join(" ").trim();
              } else {
                // Try to split by spaces - assume last word is last name, rest is first/middle names
                const spaceParts = extractedNameRaw.trim().split(/\s+/);
                if (spaceParts.length >= 2) {
                  // Last word is likely last name
                  extractedLastName = spaceParts[spaceParts.length - 1];
                  extractedFirstName = spaceParts.slice(0, -1).join(" ");
                } else {
                  // Single word - can't determine, use full name
                  extractedFirstName = extractedNameRaw;
                }
              }
              
              console.log("[Routes] Parsed Photo ID name:", {
                extractedFirstName,
                extractedLastName,
                fullExtracted: extractedNameRaw,
              });
              
              // Multiple matching strategies to handle permutations:
              // 1. Direct match: "John Smith" matches "John Smith"
              // 2. Reversed match: "Smith John" matches "John Smith"
              // 3. Contains match: "John Michael Smith" contains "John Smith"
              // 4. Individual name match: Both first and last names appear (in any order)
              // 5. Partial match: At least one name matches
              
              const normalizedExtractedFirst = extractedFirstName ? normalizeName(extractedFirstName) : "";
              const normalizedExtractedLast = extractedLastName ? normalizeName(extractedLastName) : "";
              const normalizedExtractedFull = normalizedExtracted;
              const normalizedExtractedReversed = extractedLastName && extractedFirstName 
                ? `${normalizeName(extractedLastName)} ${normalizeName(extractedFirstName)}`
                : "";
              
              // Strategy 1: Direct full name match (forward or reversed)
              const directMatch = 
                normalizedExtractedFull === normalizedEnteredFull ||
                normalizedExtractedFull === normalizedEnteredReversed ||
                normalizedExtractedReversed === normalizedEnteredFull ||
                normalizedExtractedReversed === normalizedEnteredReversed;
              
              // Strategy 2: Contains match (handles middle names)
              const containsMatch =
                normalizedExtractedFull.includes(normalizedEnteredFull) ||
                normalizedExtractedFull.includes(normalizedEnteredReversed) ||
                normalizedEnteredFull.includes(normalizedExtractedFull) ||
                normalizedEnteredReversed.includes(normalizedExtractedFull);
              
              // Strategy 3: Individual name matching (both first and last appear, in any order)
              let individualMatch = false;
              if (extractedFirstName && extractedLastName) {
                const hasFirst = normalizedExtractedFirst.includes(normalizedEnteredFirst) || 
                                normalizedEnteredFirst.includes(normalizedExtractedFirst);
                const hasLast = normalizedExtractedLast.includes(normalizedEnteredLast) || 
                               normalizedEnteredLast.includes(normalizedExtractedLast);
                individualMatch = hasFirst && hasLast;
              }
              
              // Strategy 4: Word-by-word matching (handles permutations and middle names)
              const extractedWords = new Set(normalizedExtractedFull.split(/\s+/).filter(w => w.length > 1));
              const enteredWords = new Set([normalizedEnteredFirst, normalizedEnteredLast].filter(w => w.length > 0));
              const allEnteredWordsPresent = Array.from(enteredWords).every(word => 
                Array.from(extractedWords).some(extractedWord => 
                  extractedWord.includes(word) || word.includes(extractedWord)
                )
              );
              
              // Match if any strategy succeeds
              matches = directMatch || containsMatch || individualMatch || allEnteredWordsPresent;
              
              console.log("[Routes] Name comparison results:", {
                extractedName: extractedNameRaw,
                enteredName: `${firstName} ${lastName}`,
                extractedFirstName,
                extractedLastName,
                directMatch,
                containsMatch,
                individualMatch,
                allEnteredWordsPresent,
                finalMatch: matches,
              });
            } else {
              console.log("[Routes] Name fields missing, cannot compare Photo ID name");
            }
            
            identityVerification.photoIdVerification = {
              extractedName: extractionResult.extractedName,
              extractedFirstName: extractedFirstName || null,
              extractedLastName: extractedLastName || null,
              matches, // null if names not provided, boolean if they are
              model: extractionResult.model,
              timestamp: extractionResult.timestamp,
            };
            
            console.log("[Routes] ✅ Photo ID verification completed:", {
              matches: firstName && lastName ? matches : "N/A (names not provided)",
              extractedName: extractionResult.extractedName,
            });
            
            // Flag violation if name doesn't match (only if names were provided)
            if (firstName && lastName && matches === false) {
              const currentViolations = submission.integrityViolations || {};
              const updatedViolations = {
                ...currentViolations,
                photoIdMismatch: [
                  ...(currentViolations.photoIdMismatch || []),
                  {
                    timestamp: new Date().toISOString(),
                    extractedName: extractionResult.extractedName,
                    enteredName: `${firstName} ${lastName}`,
                  },
                ],
              };
              await storage.updateAssessmentSubmission(submission.id, {
                integrityViolations: updatedViolations,
              });
              console.log("[Routes] ⚠️ Photo ID mismatch violation flagged", {
                violationCount: updatedViolations.photoIdMismatch?.length || 0,
                allViolations: Object.keys(updatedViolations)
              });
            }
          } catch (photoIdError: any) {
            console.error("[Routes] ❌ Error extracting name from Photo ID:", photoIdError?.message || photoIdError);
            identityVerification.photoIdVerification = {
              error: photoIdError?.message || "Failed to extract name from Photo ID",
              timestamp: new Date().toISOString(),
            };
            // Don't fail submission if Photo ID extraction fails
          }
        } else {
          console.log("[Routes] Skipping Photo ID verification - no Photo ID screenshot");
        }
        
        // Update submission with identity verification results (if any)
        if (Object.keys(identityVerification).length > 0) {
          await storage.updateAssessmentSubmission(submission.id, {
            identityVerification,
          });
          console.log("[Routes] ✅ Identity verification results saved to submission");
        } else {
          console.log("[Routes] ⚠️ No identity verification results to save");
        }
      } catch (visionError: any) {
        console.error("[Routes] ❌ Fatal error in identity verification:", visionError?.message || visionError);
        // Don't fail submission if vision verification fails
      }

      // Automatic AI Grading (if enabled)
      if (assessment.settings?.enableAutomaticAIGrading) {
        try {
          const blockResponses = await storage.getBlockResponses(submission.id);
          const allBlocks = await storage.getBlocks(assessment.id);
          let aiGradedTotalScore = totalScore;
          let aiGradedMaxScore = maxScore;
          
          for (const blockResponse of blockResponses) {
            const block = await storage.getBlock(blockResponse.blockId);
            if (!block) continue;
            
            // Handle comparison blocks - grade each free text question individually
            if (block.type === "comparison_block" && block.config?.comparisonItems) {
              const responseData = blockResponse.responseData as any;
              const comparisonResponses = responseData?.comparisonResponses || [];
              
              for (const item of block.config.comparisonItems) {
                if (!item.questions) continue;
                
                const itemResponse = comparisonResponses.find((r: any) => r.mediaItemId === item.id);
                if (!itemResponse) continue;
                
                for (const question of item.questions) {
                  // Only grade free text questions with AI review configured
                  if (question.type === "free_text" && question.aiReviewProvider) {
                    const questionResponse = itemResponse.questionResponses?.find(
                      (r: any) => r.questionId === question.id
                    );
                    
                    if (!questionResponse?.text) continue; // Skip if no response
                    
                    const questionPoints = question.points || block.config?.points || 1;
                    
                    try {
                      // Create a temporary block structure for AI review
                      const tempBlock = {
                        ...block,
                        type: "free_text" as const,
                        config: {
                          ...block.config,
                          aiReviewProvider: question.aiReviewProvider,
                          aiReviewModel: question.aiReviewModel,
                          aiReviewPrompt: question.aiReviewPrompt,
                          suggestedResponseText: question.suggestedResponseText,
                        },
                        instructions: question.question,
                      };
                      
                      // Create a temporary block response for AI review
                      const tempBlockResponse = {
                        ...blockResponse,
                        responseData: {
                          text: questionResponse.text,
                        },
                      };
                      
                      const reviewResult = await reviewBlockResponse(assessment.clientId, {
                        block: tempBlock,
                        blockResponse: tempBlockResponse,
                        maxScore: questionPoints,
                      });
                      
                      // Update the comparison response with AI review results
                      const updatedComparisonResponses = comparisonResponses.map((r: any) => {
                        if (r.mediaItemId === item.id) {
                          return {
                            ...r,
                            questionResponses: r.questionResponses.map((qr: any) => {
                              if (qr.questionId === question.id) {
                                return {
                                  ...qr,
                                  aiReviewStatus: reviewResult.status,
                                  aiReviewFeedback: reviewResult.feedback,
                                  aiReviewScore: reviewResult.score,
                                };
                              }
                              return qr;
                            }).concat(
                              r.questionResponses.find((qr: any) => qr.questionId === question.id)
                                ? []
                                : [{
                                    questionId: question.id,
                                    text: questionResponse.text,
                                    aiReviewStatus: reviewResult.status,
                                    aiReviewFeedback: reviewResult.feedback,
                                    aiReviewScore: reviewResult.score,
                                  }]
                            ),
                          };
                        }
                        return r;
                      });
                      
                      // Update the block response with new comparison responses
                      const updatedResponseData = {
                        ...responseData,
                        comparisonResponses: updatedComparisonResponses,
                      };
                      
                      // Recalculate total score for comparison block
                      let newBlockScore = 0;
                      for (const compItem of block.config.comparisonItems) {
                        if (!compItem.questions) continue;
                        const compItemResponse = updatedComparisonResponses.find((r: any) => r.mediaItemId === compItem.id);
                        if (!compItemResponse) continue;
                        
                        for (const compQuestion of compItem.questions) {
                          const compQuestionResponse = compItemResponse.questionResponses?.find(
                            (r: any) => r.questionId === compQuestion.id
                          );
                          const compQuestionPoints = compQuestion.points || block.config?.points || 1;
                          
                          if (compQuestion.type === "multiple_choice" && compQuestionResponse?.selectedOptionId) {
                            const selectedOption = compQuestion.options?.find(opt => opt.value === compQuestionResponse.selectedOptionId);
                            if (selectedOption?.correct) {
                              newBlockScore += compQuestionPoints;
                            }
                          } else if (compQuestion.type === "multi_select" && compQuestionResponse?.selectedOptionIds) {
                            const correctOptions = compQuestion.options?.filter(opt => opt.correct) || [];
                            const selectedIds = compQuestionResponse.selectedOptionIds;
                            const correctIds = correctOptions.map(opt => opt.value);
                            const isCorrect = correctIds.length === selectedIds.length && 
                              correctIds.every((id: string) => selectedIds.includes(id)) &&
                              selectedIds.every((id: string) => correctIds.includes(id));
                            if (isCorrect) {
                              newBlockScore += compQuestionPoints;
                            }
                          } else if (compQuestion.type === "free_text" && compQuestionResponse?.aiReviewScore !== null && compQuestionResponse?.aiReviewScore !== undefined) {
                            // Use AI review score for free text
                            newBlockScore += compQuestionResponse.aiReviewScore;
                          }
                        }
                      }
                      
                      // Update score (subtract old score, add new score)
                      if (blockResponse.score !== null) {
                        aiGradedTotalScore -= blockResponse.score;
                      }
                      aiGradedTotalScore += newBlockScore;
                      
                      await storage.updateBlockResponse(blockResponse.id, {
                        responseData: updatedResponseData,
                        score: newBlockScore,
                        aiReviewStatus: "partially_correct", // Overall status for comparison blocks
                        aiReviewFeedback: `AI reviewed ${question.question}`,
                        aiReviewScore: reviewResult.score,
                      });
                      
                      console.log(`[Routes] AI review completed for comparison block question ${question.id}: ${reviewResult.status}`);
                    } catch (reviewError) {
                      // Don't fail submission if AI review fails for one question
                      console.error(`[Routes] AI review failed for comparison block question ${question.id}:`, reviewError);
                    }
                  }
                }
              }
            } else if (block.config?.aiReviewProvider) {
              // Standard AI review for other block types (free_text, coding_block, latex_block, video_response, audio_response)
              const blockMaxScore = block.config?.points || 1;
              
              // Check if block has a response that can be graded
              const responseData = blockResponse.responseData as any;
              let hasGradableResponse = false;
              
              // More lenient checks - check for any response data with content
              if (block.type === "free_text") {
                hasGradableResponse = !!(responseData?.text && responseData.text.trim().length > 0);
              } else if (block.type === "coding_block") {
                hasGradableResponse = !!(responseData?.code && responseData.code.trim().length > 0);
              } else if (block.type === "latex_block") {
                hasGradableResponse = !!(responseData?.latex && responseData.latex.trim().length > 0);
              } else if (block.type === "video_response") {
                // For video, require transcription if AI review is enabled
                hasGradableResponse = !!(responseData?.transcription && responseData.transcription.trim().length > 0);
                if (!hasGradableResponse && (responseData?.mediaUrl || responseData?.mediaDataUrl)) {
                  console.warn(`[Routes] ⚠️ Video block ${block.id} has media but no transcription - AI review may be inaccurate`);
                  // Still allow grading but log warning
                  hasGradableResponse = true;
                }
              } else if (block.type === "audio_response") {
                // For audio, require transcription if AI review is enabled
                hasGradableResponse = !!(responseData?.transcription && responseData.transcription.trim().length > 0);
                if (!hasGradableResponse && (responseData?.mediaUrl || responseData?.mediaDataUrl)) {
                  console.warn(`[Routes] ⚠️ Audio block ${block.id} has media but no transcription - AI review may be inaccurate`);
                  // Still allow grading but log warning
                  hasGradableResponse = true;
                }
              }
              
              console.log(`[Routes] Processing AI review for block ${block.id} (${block.type}):`, {
                hasAIReviewProvider: !!block.config?.aiReviewProvider,
                aiReviewProvider: block.config?.aiReviewProvider,
                aiReviewModel: block.config?.aiReviewModel,
                hasGradableResponse,
                responseDataKeys: responseData ? Object.keys(responseData) : [],
                responsePreview: block.type === "free_text" ? (responseData?.text?.substring(0, 50) || "empty") :
                                 block.type === "coding_block" ? (responseData?.code?.substring(0, 50) || "empty") :
                                 block.type === "latex_block" ? (responseData?.latex?.substring(0, 50) || "empty") :
                                 block.type === "video_response" ? (responseData?.transcription?.substring(0, 50) || "no transcription") :
                                 block.type === "audio_response" ? (responseData?.transcription?.substring(0, 50) || "no transcription") :
                                 "N/A",
              });
              
              if (!hasGradableResponse) {
                console.log(`[Routes] ⚠️ Skipping AI review for block ${block.id} (${block.type}) - no gradable response found`);
                continue;
              }
              
              try {
                const reviewResult = await reviewBlockResponse(assessment.clientId, {
                  block,
                  blockResponse,
                  maxScore: blockMaxScore,
                });
                
                // Update score (subtract old score, add new score)
                if (blockResponse.score !== null) {
                  aiGradedTotalScore -= blockResponse.score;
                }
                aiGradedTotalScore += reviewResult.score;
                
                // Preserve transcription in responseData when updating
                const currentResponseData = blockResponse.responseData as any;
                await storage.updateBlockResponse(blockResponse.id, {
                  responseData: currentResponseData, // Preserve transcription and other response data
                  aiReviewStatus: reviewResult.status,
                  aiReviewFeedback: reviewResult.feedback,
                  aiReviewScore: reviewResult.score,
                  score: reviewResult.score,
                  aiReviewOverridden: false,
                });
                
                console.log(`[Routes] ✅ AI review completed for block ${block.id} (${block.type}): ${reviewResult.status}, score: ${reviewResult.score}/${blockMaxScore}`);
              } catch (reviewError) {
                // Don't fail submission if AI review fails for one block
                console.error(`[Routes] ❌ AI review failed for block ${block.id} (${block.type}):`, reviewError);
              }
            } else {
              // Log blocks that should have AI review but don't
              if (block.type === "free_text" || block.type === "coding_block" || block.type === "latex_block" || 
                  block.type === "video_response" || block.type === "audio_response") {
                console.log(`[Routes] ⚠️ Block ${block.id} (${block.type}) has no aiReviewProvider configured - skipping AI grading`);
              }
            }
          }
          
          // Update submission with AI-graded scores
          if (aiGradedTotalScore !== totalScore) {
            await storage.updateAssessmentSubmission(submission.id, {
              totalScore: aiGradedTotalScore,
              maxScore: aiGradedMaxScore,
            });
          }
        } catch (aiGradingError) {
          // Don't fail submission if AI grading fails
          console.error("[Routes] Error in automatic AI grading:", aiGradingError);
        }
      }

      // Determine submission status based on how blocks were graded
      // Status can be: "ai_graded", "auto_graded", "to_review", or "reviewed" (manual)
      // Fetch fresh responses after AI grading to ensure we have the latest scores
      const allResponses = await storage.getBlockResponses(submission.id);
      const allBlocks = await storage.getBlocks(assessment.id);
      let allBlocksGraded = true;
      const blocksNeedingReview: string[] = [];
      let hasAIGradedBlocks = false;
      let hasAutoGradedBlocks = false;
      let hasManuallyGradedBlocks = false;
      
      console.log("[Routes] Checking if all blocks are graded:", {
        totalBlocks: allBlocks.length,
        totalResponses: allResponses.length,
        aiGradingEnabled: assessment.settings?.enableAutomaticAIGrading
      });
      
      for (const block of allBlocks) {
        // Only check blocks that have points assigned
        if (block.config?.points && block.config.points > 0) {
          const response = allResponses.find(r => r.blockId === block.id);
          const hasScore = response && response.score !== null;
          const hasAIReview = !!block.config?.aiReviewProvider;
          const isAutoGraded = block.type === "multiple_choice" || block.type === "multi_select";
          
          console.log(`[Routes] Block ${block.id} (${block.type}):`, {
            hasPoints: block.config.points,
            hasResponse: !!response,
            hasScore,
            hasAIReview,
            isAutoGraded,
            score: response?.score,
            aiReviewStatus: response?.aiReviewStatus
          });
          
          // A block is graded if:
          // 1. It has a response with a non-null score, OR
          // 2. It's auto-graded (multiple choice/multi-select) and has a response, OR
          // 3. It has AI review configured and has been successfully AI-graded (has aiReviewStatus AND score is set)
          if (!response) {
            // No response at all - might be optional or not answered
            // If it's required and has points, it should have a response
            if (block.required) {
              allBlocksGraded = false;
              blocksNeedingReview.push(block.id);
              console.log(`[Routes] Block ${block.id} is required but has no response`);
            }
          } else if (response.score !== null && response.score !== undefined) {
            // Has response with a score - block is graded
            // Determine how it was graded
            if (hasAIReview && response.aiReviewStatus && assessment.settings?.enableAutomaticAIGrading) {
              // AI-graded block
              hasAIGradedBlocks = true;
              console.log(`[Routes] Block ${block.id} was AI-graded (status: ${response.aiReviewStatus}, score: ${response.score})`);
            } else if (isAutoGraded) {
              // Auto-graded block (multiple choice/multi-select)
              hasAutoGradedBlocks = true;
              console.log(`[Routes] Block ${block.id} was auto-graded (score: ${response.score})`);
            } else {
              // Manually graded block (or AI-graded but not through automatic AI grading)
              hasManuallyGradedBlocks = true;
              console.log(`[Routes] Block ${block.id} was manually graded (score: ${response.score})`);
            }
          } else if (isAutoGraded) {
            // Auto-graded blocks should have scores - this is an issue
            allBlocksGraded = false;
            blocksNeedingReview.push(block.id);
            console.log(`[Routes] Block ${block.id} is auto-graded but has no score`);
          } else if (hasAIReview && assessment.settings?.enableAutomaticAIGrading) {
            // AI review configured and automatic AI grading is enabled
            if (response.aiReviewStatus) {
              // AI grading ran but didn't set a score - needs review
              allBlocksGraded = false;
              blocksNeedingReview.push(block.id);
              console.log(`[Routes] Block ${block.id} was AI-graded but has no score - needs review`);
            } else {
              // AI review configured but not run yet (no aiReviewStatus)
              allBlocksGraded = false;
              blocksNeedingReview.push(block.id);
              console.log(`[Routes] Block ${block.id} has AI review configured but was not AI-graded`);
            }
          } else {
            // Not auto-graded and no AI review - needs manual review
            allBlocksGraded = false;
            blocksNeedingReview.push(block.id);
            console.log(`[Routes] Block ${block.id} needs manual review`);
          }
        }
      }
      
      // Update status based on how blocks were graded
      if (allBlocksGraded) {
        // Determine the appropriate status based on grading method
        let finalStatus: string;
        if (hasAIGradedBlocks && !hasManuallyGradedBlocks) {
          // All blocks were AI-graded (may also have auto-graded blocks)
          finalStatus = "ai_graded";
          console.log("[Routes] Submission marked as ai_graded (all blocks AI-graded)");
        } else if (hasAutoGradedBlocks && !hasAIGradedBlocks && !hasManuallyGradedBlocks) {
          // All blocks were auto-graded (no AI or manual grading)
          finalStatus = "auto_graded";
          console.log("[Routes] Submission marked as auto_graded (all blocks auto-graded)");
        } else {
          // Mixed grading or manually reviewed - use "reviewed"
          finalStatus = "reviewed";
          console.log("[Routes] Submission marked as reviewed (mixed or manual grading)");
        }
        
        await storage.updateAssessmentSubmission(submission.id, {
          status: finalStatus,
        });
      } else {
        // Keep as "to_review" - will be updated when manual review is completed
        console.log("[Routes] Submission marked as to_review (needs manual review)", {
          blocksNeedingReview
        });
      }

      // Trigger webhooks for all active API keys with webhook URLs
      try {
        const apiKeys = await storage.getApiKeys(assessment.clientId);
        const activeApiKeys = apiKeys.filter(
          (key) => key.active && key.webhookUrl && !key.expiresAt || (key.expiresAt && new Date(key.expiresAt) > new Date())
        );

        for (const apiKey of activeApiKeys) {
          const blockResponses = await storage.getBlockResponses(submission.id);
          webhookService.triggerSubmissionWebhook(apiKey, submission, assessment, blockResponses).catch((error) => {
            console.error(`[Routes] Failed to trigger webhook for API key ${apiKey.id}:`, error);
          });
        }
      } catch (webhookError) {
        // Don't fail the submission if webhook fails
        console.error("[Routes] Error triggering webhooks:", webhookError);
      }

      res.json({ success: true, submissionId: submission.id });
    } catch (error: any) {
      console.error("[Routes] Error submitting assessment:", error);
      console.error("[Routes] Error details:", {
        message: error?.message,
        stack: error?.stack,
        name: error?.name,
        code: error?.code,
      });
      
      const errorDetails = process.env.NODE_ENV === "development" 
        ? {
            message: error?.message,
            name: error?.name,
            code: error?.code,
            stack: error?.stack,
          }
        : { message: error?.message };
      
      res.status(500).json({ 
        error: "Failed to submit assessment",
        details: errorDetails
      });
    }
  });

  // =============================================================================
  // ADMIN ROUTES (Protected)
  // =============================================================================

  // Create admin router
  const adminRouter = Router();
  adminRouter.use(authenticateToken as any as (req: any, res: any, next: any) => void);
  
  // Debug middleware to log all admin routes
  adminRouter.use((req: any, res: any, next: any) => {
    console.log(`[Routes] Admin route: ${req.method} ${req.path}`);
    next();
  });

  // Campaign routes - DELETE must come before GET to ensure proper matching
  adminRouter.delete("/campaigns/:id", async (req: any, res) => {
    console.log(`[Routes] DELETE /api/admin/campaigns/:id matched, id=${req.params.id}`);
    try {
      const campaignId = req.params.id;
      const clientId = req.user.clientId;
      console.log(`[Routes] Deleting campaign: id=${campaignId}, clientId=${clientId}`);
      await storage.deleteCampaign(campaignId, clientId);
      console.log(`[Routes] Campaign deleted successfully`);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[Routes] Error deleting campaign:", error);
      console.error("[Routes] Error details:", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
        constraint: error?.constraint,
      });
      res.status(500).json({ 
        error: "Failed to delete campaign",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.get("/campaigns", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const campaigns = await storage.getCampaigns(clientId);
      res.json(campaigns);
    } catch (error) {
      console.error("Error fetching campaigns:", error);
      res.status(500).json({ error: "Failed to fetch campaigns" });
    }
  });

  adminRouter.post("/campaigns", async (req: any, res) => {
    try {
      const clientId = req.user?.clientId;
      if (!clientId) {
        return res.status(400).json({ error: "Client ID is required" });
      }
      
      console.log(`[Routes] Creating campaign for clientId: ${clientId}`);
      console.log(`[Routes] Request body:`, req.body);
      
      // ALWAYS ensure client exists (for development)
      try {
        const client = await storage.getClient(clientId);
        if (!client) {
          console.log(`[DEV] Creating dev client: ${clientId}`);
          try {
            const clientData: InsertClient = {
              name: "Development Client",
              description: "Development client for testing",
              active: true,
            };
            await storage.createClient(clientData);
            console.log(`[DEV] Dev client created successfully`);
          } catch (createError: any) {
            // If it's a duplicate key error, that's fine - client was created between check and create
            if (createError?.code === "23505") {
              console.log(`[DEV] Dev client already exists (race condition)`);
            } else {
              throw createError;
            }
          }
        } else {
          console.log(`[DEV] Dev client already exists`);
        }
      } catch (clientError: any) {
        console.error("[Routes] Error ensuring dev client exists:", clientError);
        // Don't throw - try to continue anyway, might work if client exists
        if (clientError?.code !== "23505") {
          console.error("[Routes] Client check failed, but continuing...");
        }
      }
      
      const campaign = await storage.createCampaign({
        name: req.body.name || "Untitled Campaign",
        description: req.body.description || null,
        clientId: clientId,
        archived: false,
        tags: [],
      });
      
      console.log(`[Routes] Campaign created successfully:`, campaign.id);
      res.json(campaign);
    } catch (error: any) {
      // Filter out WebSocket errors
      if (error?.code === "ECONNREFUSED" && error?.message?.includes("WebSocket")) {
        console.error("[Routes] WebSocket error (ignoring):", error.message);
        return res.status(500).json({ error: "Database connection error. Please check server logs." });
      }
      
      console.error("[Routes] Error creating campaign:", error);
      console.error("[Routes] Error type:", error?.constructor?.name);
      console.error("[Routes] Error details:", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
        constraint: error?.constraint,
        name: error?.name,
        stack: error?.stack?.split("\n").slice(0, 5).join("\n"),
      });
      
      res.status(500).json({ 
        error: "Failed to create campaign",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Project routes - DELETE must come before GET to ensure proper matching
  adminRouter.delete("/projects/:id", async (req: any, res) => {
    console.log(`[Routes] DELETE /api/admin/projects/:id matched, id=${req.params.id}`);
    try {
      const projectId = req.params.id;
      const clientId = req.user.clientId;
      console.log(`[Routes] Deleting project: id=${projectId}, clientId=${clientId}`);
      await storage.deleteProject(projectId, clientId);
      console.log(`[Routes] Project deleted successfully`);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[Routes] Error deleting project:", error);
      console.error("[Routes] Error details:", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
        constraint: error?.constraint,
      });
      res.status(500).json({ 
        error: "Failed to delete project",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.get("/projects", async (req: any, res) => {
    try {
      const { campaignId } = req.query;
      if (!campaignId) {
        return res.status(400).json({ error: "campaignId is required" });
      }
      const projects = await storage.getProjects(campaignId, req.user.clientId);
      res.json(projects);
    } catch (error) {
      console.error("Error fetching projects:", error);
      res.status(500).json({ error: "Failed to fetch projects" });
    }
  });

  adminRouter.post("/projects", async (req: any, res) => {
    try {
      const project = await storage.createProject({
        ...req.body,
        clientId: req.user.clientId,
      });
      res.json(project);
    } catch (error) {
      console.error("Error creating project:", error);
      res.status(500).json({ error: "Failed to create project" });
    }
  });

  // Assessment routes - DELETE must come before GET to ensure proper matching
  adminRouter.delete("/assessments/:id", async (req: any, res) => {
    console.log(`[Routes] DELETE /api/admin/assessments/:id matched, id=${req.params.id}`);
    try {
      const assessmentId = req.params.id;
      const clientId = req.user.clientId;
      console.log(`[Routes] Deleting assessment: id=${assessmentId}, clientId=${clientId}`);
      await storage.deleteAssessment(assessmentId, clientId);
      console.log(`[Routes] Assessment deleted successfully`);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[Routes] Error deleting assessment:", error);
      console.error("[Routes] Error details:", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
        constraint: error?.constraint,
      });
      res.status(500).json({ 
        error: "Failed to delete assessment",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Get all assessments for a client (for permissions management)
  adminRouter.get("/assessments/all", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const assessments = await storage.getAllAssessments(clientId);
      res.json(assessments);
    } catch (error: any) {
      console.error("[Routes] Error fetching all assessments:", error);
      res.status(500).json({ 
        error: "Failed to fetch assessments",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.get("/assessments", async (req: any, res) => {
    try {
      const { projectId } = req.query;
      if (!projectId) {
        return res.status(400).json({ error: "projectId is required" });
      }
      const assessments = await storage.getAssessments(projectId, req.user.clientId);
      res.json(assessments);
    } catch (error) {
      console.error("Error fetching assessments:", error);
      res.status(500).json({ error: "Failed to fetch assessments" });
    }
  });

  // Generate AI assessment - MUST come before /assessments/:id routes
  adminRouter.post("/assessments/generate", async (req: any, res) => {
    try {
      const { projectId, name, jobRole, jobDescription, skills, level, intendedUse, blockTypes } = req.body;
      const clientId = req.user.clientId;
      
      // Validation
      if (!projectId) {
        return res.status(400).json({ error: "projectId is required" });
      }
      if (!name || !jobRole || !jobDescription) {
        return res.status(400).json({ error: "name, jobRole, and jobDescription are required" });
      }
      if (!skills || !Array.isArray(skills) || skills.length === 0) {
        return res.status(400).json({ error: "At least one skill is required" });
      }
      if (!blockTypes || !Array.isArray(blockTypes) || blockTypes.length === 0) {
        return res.status(400).json({ error: "At least one block type is required" });
      }
      if (!["junior", "semi-senior", "senior", "pro"].includes(level)) {
        return res.status(400).json({ error: "Invalid level. Must be: junior, semi-senior, senior, or pro" });
      }
      if (intendedUse !== "recruiting") {
        return res.status(400).json({ error: "Only 'recruiting' intended use is currently supported" });
      }

      // Get AI builder model from platform settings
      const platformSettings = await storage.getPlatformSettings(clientId);
      const aiBuilderModel = platformSettings?.llmConfig?.aiBuilderModel;
      
      if (!aiBuilderModel) {
        return res.status(400).json({ 
          error: "AI Builder model not configured. Please configure it in Platform Settings." 
        });
      }

      console.log(`[Routes] Generating AI assessment: name=${name}, projectId=${projectId}, clientId=${clientId}, model=${aiBuilderModel}`);
      console.log(`[Routes] Generation params:`, {
        jobRole,
        skills,
        level,
        intendedUse,
        blockTypes,
      });

      // Generate assessment using AI
      const result = await generateAIAssessment({
        clientId,
        projectId,
        name,
        jobRole,
        jobDescription,
        skills,
        level,
        intendedUse,
        blockTypes,
        aiBuilderModel,
      });

      // Get the created assessment
      const assessment = await storage.getAssessment(result.assessmentId, clientId);
      if (!assessment) {
        throw new Error("Failed to retrieve created assessment");
      }

      console.log(`[Routes] AI assessment created successfully:`, {
        assessmentId: result.assessmentId,
        blocksCreated: result.blocksCreated,
      });
      
      res.json({
        assessment,
        blocksCreated: result.blocksCreated,
        message: `Assessment generated successfully with ${result.blocksCreated} blocks.`,
      });
    } catch (error: any) {
      console.error("[Routes] Error generating AI assessment:", error);
      console.error("[Routes] Error details:", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
      });
      res.status(500).json({ 
        error: "Failed to generate assessment",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.post("/assessments", async (req: any, res) => {
    try {
      const { name, description, projectId } = req.body;
      const clientId = req.user.clientId;
      
      if (!projectId) {
        return res.status(400).json({ error: "projectId is required" });
      }
      
      console.log(`[Routes] Creating assessment: name=${name}, projectId=${projectId}, clientId=${clientId}`);
      
      const assessment = await storage.createAssessment({
        name: name || "Untitled Assessment",
        description: description || null,
        projectId: projectId,
        clientId: clientId,
        status: "draft",
        archived: false,
        tags: [],
        settings: {},
      });
      
      console.log(`[Routes] Assessment created successfully:`, assessment.id);
      res.json(assessment);
    } catch (error: any) {
      console.error("[Routes] Error creating assessment:", error);
      console.error("[Routes] Error details:", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
      });
      res.status(500).json({ 
        error: "Failed to create assessment",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Publish assessment (generates public URL) - MUST come before /assessments/:id route
  // Using a more specific route pattern to ensure it matches
  adminRouter.post("/assessments/:id/publish", async (req: any, res, next) => {
    console.log(`[Routes] POST /assessments/:id/publish route matched!`);
    console.log(`[Routes] Request params:`, req.params);
    console.log(`[Routes] Request path:`, req.path);
    console.log(`[Routes] Request originalUrl:`, req.originalUrl);
    console.log(`[Routes] Request body:`, req.body);
    try {
      const assessmentId = req.params.id;
      const clientId = req.user?.clientId;
      
      if (!clientId) {
        console.error("[Routes] No clientId in request user");
        return res.status(401).json({ error: "Unauthorized" });
      }
      
      console.log(`[Routes] Publishing assessment: id=${assessmentId}, clientId=${clientId}`);
      
      const assessment = await storage.publishAssessment(assessmentId, clientId);
      console.log(`[Routes] Assessment published successfully:`, assessment.id, assessment.publicUrl);
      
      res.json(assessment);
    } catch (error: any) {
      console.error("[Routes] Error publishing assessment:", error);
      console.error("[Routes] Error details:", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
        stack: error?.stack,
      });
      res.status(500).json({ 
        error: "Failed to publish assessment",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Unpublish assessment (removes public access) - MUST come before /assessments/:id route
  adminRouter.post("/assessments/:id/unpublish", async (req: any, res, next) => {
    console.log(`[Routes] POST /assessments/:id/unpublish route matched!`);
    console.log(`[Routes] Request params:`, req.params);
    console.log(`[Routes] Request path:`, req.path);
    console.log(`[Routes] Request originalUrl:`, req.originalUrl);
    console.log(`[Routes] Request body:`, req.body);
    try {
      const assessmentId = req.params.id;
      const clientId = req.user?.clientId;
      
      if (!clientId) {
        console.error("[Routes] No clientId in request user");
        return res.status(401).json({ error: "Unauthorized" });
      }
      
      console.log(`[Routes] Unpublishing assessment: id=${assessmentId}, clientId=${clientId}`);
      
      const assessment = await storage.unpublishAssessment(assessmentId, clientId);
      console.log(`[Routes] Assessment unpublished successfully:`, assessment.id);
      
      res.json(assessment);
    } catch (error: any) {
      console.error("[Routes] Error unpublishing assessment:", error);
      console.error("[Routes] Error details:", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
        stack: error?.stack,
      });
      res.status(500).json({ 
        error: "Failed to unpublish assessment",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Update assessment settings - MUST be before /assessments/:id route
  // Using a more specific path pattern to ensure it matches before the general route
  adminRouter.put("/assessments/:id/settings", async (req: any, res, next) => {
    console.log("[Routes] Settings endpoint hit:", req.method, req.path, req.params.id, req.body);
    try {
      const assessmentId = req.params.id;
      const clientId = req.user.clientId;
      const { settings } = req.body;

      if (!settings || typeof settings !== "object") {
        return res.status(400).json({ error: "Settings object is required" });
      }

      // Get current assessment to merge settings
      const currentAssessment = await storage.getAssessment(assessmentId, clientId);
      if (!currentAssessment) {
        return res.status(404).json({ error: "Assessment not found" });
      }

      // Merge new settings with existing settings
      const updatedSettings = {
        ...currentAssessment.settings,
        ...settings,
      };

      const assessment = await storage.updateAssessment(assessmentId, clientId, {
        settings: updatedSettings,
      });

      res.json(assessment);
    } catch (error: any) {
      console.error("[Routes] Error updating assessment settings:", error);
      res.status(500).json({ 
        error: "Failed to update assessment settings",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Clone assessment - MUST come before /assessments/:id route
  adminRouter.post("/assessments/:id/clone", async (req: any, res) => {
    try {
      const assessmentId = req.params.id;
      const clientId = req.user.clientId;
      const { targetProjectId, newName } = req.body;

      if (!targetProjectId) {
        return res.status(400).json({ error: "targetProjectId is required" });
      }

      // Verify target project belongs to the same client
      const targetProject = await storage.getProject(targetProjectId, clientId);
      if (!targetProject) {
        return res.status(404).json({ error: "Target project not found" });
      }

      const clonedAssessment = await storage.cloneAssessment(assessmentId, clientId, targetProjectId, newName);
      res.json(clonedAssessment);
    } catch (error: any) {
      console.error("[Routes] Error cloning assessment:", error);
      res.status(500).json({
        error: "Failed to clone assessment",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Move assessment to different project - MUST come before /assessments/:id route
  adminRouter.post("/assessments/:id/move", async (req: any, res) => {
    try {
      const assessmentId = req.params.id;
      const clientId = req.user.clientId;
      const { targetProjectId } = req.body;

      if (!targetProjectId) {
        return res.status(400).json({ error: "targetProjectId is required" });
      }

      // Verify target project belongs to the same client
      const targetProject = await storage.getProject(targetProjectId, clientId);
      if (!targetProject) {
        return res.status(404).json({ error: "Target project not found" });
      }

      const movedAssessment = await storage.moveAssessment(assessmentId, clientId, targetProjectId);
      res.json(movedAssessment);
    } catch (error: any) {
      console.error("[Routes] Error moving assessment:", error);
      res.status(500).json({
        error: "Failed to move assessment",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Get single assessment with blocks
  adminRouter.get("/assessments/:id", async (req: any, res) => {
    try {
      const assessmentId = req.params.id;
      const clientId = req.user.clientId;
      
      const assessment = await storage.getAssessment(assessmentId, clientId);
      if (!assessment) {
        return res.status(404).json({ error: "Assessment not found" });
      }
      
      const blocks = await storage.getBlocks(assessmentId);
      res.json({ ...assessment, blocks });
    } catch (error: any) {
      console.error("[Routes] Error fetching assessment:", error);
      res.status(500).json({ 
        error: "Failed to fetch assessment",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Update assessment metadata
  adminRouter.put("/assessments/:id", async (req: any, res) => {
    try {
      const assessmentId = req.params.id;
      const clientId = req.user.clientId;
      const { name, description, status, archived, tags, settings } = req.body;
      
      const assessment = await storage.updateAssessment(assessmentId, clientId, {
        name,
        description,
        status,
        archived,
        tags,
        settings,
      });
      
      res.json(assessment);
    } catch (error: any) {
      console.error("[Routes] Error updating assessment:", error);
      res.status(500).json({ 
        error: "Failed to update assessment",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Block routes
  adminRouter.get("/assessments/:assessmentId/blocks", async (req: any, res) => {
    try {
      const assessmentId = req.params.assessmentId;
      const blocks = await storage.getBlocks(assessmentId);
      res.json(blocks);
    } catch (error: any) {
      console.error("[Routes] Error fetching blocks:", error);
      res.status(500).json({ 
        error: "Failed to fetch blocks",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.post("/assessments/:assessmentId/blocks", async (req: any, res) => {
    try {
      const assessmentId = req.params.assessmentId;
      const { type, order, title, instructions, required, timeLimitSeconds, config, groupId } = req.body;
      
      const block = await storage.createBlock({
        assessmentId,
        type,
        order: order ?? undefined,
        title: title || "",
        instructions: instructions || "",
        required: required ?? false,
        timeLimitSeconds: timeLimitSeconds ?? undefined,
        config: config || {},
        groupId: groupId ?? undefined,
      });
      
      res.json(block);
    } catch (error: any) {
      console.error("[Routes] Error creating block:", error);
      res.status(500).json({ 
        error: "Failed to create block",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.put("/blocks/:id", async (req: any, res) => {
    try {
      const blockId = req.params.id;
      const { title, instructions, required, timeLimitSeconds, config, order, groupId } = req.body;
      
      const block = await storage.updateBlock(blockId, {
        title,
        instructions,
        required,
        timeLimitSeconds,
        config,
        order,
        groupId,
      });
      
      res.json(block);
    } catch (error: any) {
      console.error("[Routes] Error updating block:", error);
      res.status(500).json({ 
        error: "Failed to update block",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.delete("/blocks/:id", async (req: any, res) => {
    try {
      const blockId = req.params.id;
      await storage.deleteBlock(blockId);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[Routes] Error deleting block:", error);
      res.status(500).json({ 
        error: "Failed to delete block",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Bulk update block order
  adminRouter.put("/assessments/:assessmentId/blocks/order", async (req: any, res) => {
    try {
      const assessmentId = req.params.assessmentId;
      const { blockIds } = req.body; // Array of block IDs in new order
      
      if (!Array.isArray(blockIds)) {
        return res.status(400).json({ error: "blockIds must be an array" });
      }
      
      await storage.updateBlockOrder(blockIds);
      const blocks = await storage.getBlocks(assessmentId);
      res.json(blocks);
    } catch (error: any) {
      console.error("[Routes] Error updating block order:", error);
      res.status(500).json({ 
        error: "Failed to update block order",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Submission routes
  adminRouter.get("/assessments/:assessmentId/submissions", async (req: any, res) => {
    try {
      const assessmentId = req.params.assessmentId;
      const clientId = req.user.clientId;
      const submissions = await storage.getSubmissions(assessmentId, clientId);
      res.json(submissions);
    } catch (error: any) {
      console.error("[Routes] Error fetching submissions:", error);
      res.status(500).json({ 
        error: "Failed to fetch submissions",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Get all submissions with assessment/project/campaign info
  adminRouter.get("/submissions", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      console.log(`[Routes] Fetching all submissions for clientId: ${clientId}`);
      const submissions = await storage.getAllSubmissions(clientId);
      console.log(`[Routes] Returning ${submissions.length} submissions`);
      if (submissions.length > 0) {
        console.log(`[Routes] Sample submission structure:`, {
          hasAssessment: !!submissions[0].assessment,
          hasProject: !!submissions[0].assessment?.project,
          hasCampaign: !!submissions[0].assessment?.project?.campaign,
          assessmentName: submissions[0].assessment?.name,
          projectName: submissions[0].assessment?.project?.name,
          campaignName: submissions[0].assessment?.project?.campaign?.name,
        });
      }
      res.json(submissions);
    } catch (error: any) {
      console.error("[Routes] Error fetching all submissions:", error);
      console.error("[Routes] Error details:", {
        message: error?.message,
        stack: error?.stack,
      });
      res.status(500).json({ 
        error: "Failed to fetch submissions",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Get system info for a submission (API endpoint for external platforms)
  adminRouter.get("/submissions/:id/system-info", async (req: any, res) => {
    try {
      const submissionId = req.params.id;
      const clientId = req.user.clientId;
      const submission = await storage.getSubmission(submissionId, clientId);
      if (!submission) {
        return res.status(404).json({ error: "Submission not found" });
      }

      return res.json({
        submissionId: submission.id,
        systemInfo: submission.systemInfo || null,
      });
    } catch (error: any) {
      console.error("[Routes] Error fetching system info:", error);
      res.status(500).json({ 
        error: "Failed to fetch system info",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Get liveness checks for a submission
  adminRouter.get("/submissions/:id/liveness-checks", async (req: any, res) => {
    try {
      const submissionId = req.params.id;
      const clientId = req.user.clientId;
      const submission = await storage.getSubmission(submissionId, clientId);
      if (!submission) {
        return res.status(404).json({ error: "Submission not found" });
      }
      const checks = await storage.getLivenessChecksBySubmission(submissionId);
      res.json(checks);
    } catch (error: any) {
      console.error("[Routes] Error fetching liveness checks:", error);
      res.status(500).json({
        error: "Failed to fetch liveness checks",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined,
      });
    }
  });

  // Approve a failed liveness check
  adminRouter.post("/liveness-checks/:id/approve", async (req: any, res) => {
    try {
      const checkId = req.params.id;
      const { approved } = req.body;
      const check = await storage.getLivenessCheck(checkId);
      if (!check) {
        return res.status(404).json({ error: "Liveness check not found" });
      }
      // Verify client access
      const assessment = await storage.getAssessment(check.assessmentId, req.user.clientId);
      if (!assessment) {
        return res.status(403).json({ error: "Access denied" });
      }
      const updated = await storage.updateLivenessCheckApproval(checkId, approved === true);
      res.json(updated);
    } catch (error: any) {
      console.error("[Routes] Error approving liveness check:", error);
      res.status(500).json({
        error: "Failed to approve liveness check",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined,
      });
    }
  });

  adminRouter.get("/submissions/:id", async (req: any, res) => {
    try {
      const submissionId = req.params.id;
      const clientId = req.user?.clientId;
      
      console.log("[Routes] Fetching submission:", { 
        submissionId, 
        clientId, 
        hasUser: !!req.user,
        user: req.user,
        nodeEnv: process.env.NODE_ENV
      });
      
      if (!clientId) {
        console.error("[Routes] No clientId found in request", { user: req.user });
        return res.status(401).json({ error: "Unauthorized - no client ID" });
      }
      
      const submission = await storage.getSubmission(submissionId, clientId);
      if (!submission) {
        console.log("[Routes] Submission not found:", { submissionId, clientId });
        // Try without clientId check in development to see if it's a clientId mismatch
        if (process.env.NODE_ENV === "development") {
          console.log("[Routes] Development mode: trying to fetch without clientId filter");
          // This won't work with current storage method, but let's log what we have
        }
        return res.status(404).json({ error: "Submission not found" });
      }
      
      console.log("[Routes] Submission found, fetching responses");
      let responses: any[] = [];
      try {
        responses = await storage.getBlockResponses(submissionId);
        console.log("[Routes] Fetched", responses.length, "block responses");
      } catch (responseError: any) {
        console.error("[Routes] Error fetching block responses:", responseError);
        // Continue without responses rather than failing completely
        responses = [];
      }
      
      // Debug: Log integrity violations
      console.log("[Routes] Submission integrityViolations:", submission.integrityViolations);
      console.log("[Routes] Submission integrityViolations type:", typeof submission.integrityViolations);
      
      // Safely serialize the response, handling any JSON fields
      try {
        const responseData = {
          ...submission,
          responses,
        };
        res.json(responseData);
      } catch (jsonError: any) {
        console.error("[Routes] Error serializing response:", jsonError);
        // Try to return a minimal response
        res.json({
          id: submission.id,
          assessmentId: submission.assessmentId,
          email: submission.email,
          name: submission.name,
          status: submission.status,
          responses: [],
          error: "Error serializing submission data",
        });
      }
    } catch (error: any) {
      console.error("[Routes] Error fetching submission:", error);
      console.error("[Routes] Error stack:", error?.stack);
      console.error("[Routes] Error name:", error?.name);
      console.error("[Routes] Error code:", error?.code);
      
      const errorDetails = process.env.NODE_ENV === "development" 
        ? {
            message: error?.message,
            name: error?.name,
            code: error?.code,
            stack: error?.stack,
          }
        : { message: error?.message };
      
      res.status(500).json({ 
        error: "Failed to fetch submission",
        details: errorDetails
      });
    }
  });

  adminRouter.put("/submissions/:id", async (req: any, res) => {
    try {
      const submissionId = req.params.id;
      const clientId = req.user.clientId;
      const { reviewerNotes, totalScore, status } = req.body;
      
      const submission = await storage.updateAssessmentSubmission(submissionId, {
        reviewerNotes,
        totalScore,
        status,
      });
      res.json(submission);
    } catch (error: any) {
      console.error("[Routes] Error updating submission:", error);
      res.status(500).json({ 
        error: "Failed to update submission",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.put("/block-responses/:id", async (req: any, res) => {
    try {
      const responseId = req.params.id;
      const { score, reviewerFeedback, aiReviewOverridden } = req.body;
      
      const response = await storage.updateBlockResponse(responseId, {
        score,
        reviewerFeedback,
        aiReviewOverridden: aiReviewOverridden !== undefined ? aiReviewOverridden : undefined,
      });
      res.json(response);
    } catch (error: any) {
      console.error("[Routes] Error updating block response:", error);
      res.status(500).json({ 
        error: "Failed to update block response",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.delete("/submissions/:id", async (req: any, res) => {
    try {
      const submissionId = req.params.id;
      const clientId = req.user?.clientId;
      
      console.log("[Routes] Deleting submission:", { submissionId, clientId, hasUser: !!req.user });
      
      if (!clientId) {
        console.error("[Routes] No clientId found in request", { user: req.user });
        return res.status(401).json({ error: "Unauthorized - no client ID" });
      }
      
      // Get all block responses to delete associated files from storage
      let blockResponses: any[] = [];
      try {
        blockResponses = await storage.getBlockResponses(submissionId);
        console.log(`[Routes] Found ${blockResponses.length} block responses to clean up`);
      } catch (responseError: any) {
        console.error("[Routes] Error fetching block responses for cleanup:", responseError);
        // Continue with deletion even if we can't fetch responses
      }
      
      // Delete files from storage if using GCS
      try {
        const storageService = getStorageService();
        for (const blockResponse of blockResponses) {
          const responseData = blockResponse.responseData as any;
          if (responseData?.mediaGcsKey && responseData?.mediaStorageProvider === "gcs") {
            try {
              await storageService.deleteFile(responseData.mediaGcsKey);
              console.log(`[Routes] Deleted GCS file: ${responseData.mediaGcsKey}`);
            } catch (deleteError) {
              console.error(`[Routes] Failed to delete GCS file ${responseData.mediaGcsKey}:`, deleteError);
              // Continue even if file deletion fails
            }
          }
          if (responseData?.fileGcsKey && responseData?.fileStorageProvider === "gcs") {
            try {
              await storageService.deleteFile(responseData.fileGcsKey);
              console.log(`[Routes] Deleted GCS file: ${responseData.fileGcsKey}`);
            } catch (deleteError) {
              console.error(`[Routes] Failed to delete GCS file ${responseData.fileGcsKey}:`, deleteError);
              // Continue even if file deletion fails
            }
          }
        }
      } catch (storageError: any) {
        console.error("[Routes] Error accessing storage service:", storageError);
        // Continue with database deletion even if storage cleanup fails
      }
      
      await storage.deleteAssessmentSubmission(submissionId, clientId);
      console.log("[Routes] Successfully deleted submission:", submissionId);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[Routes] Error deleting submission:", error);
      console.error("[Routes] Error stack:", error?.stack);
      console.error("[Routes] Error name:", error?.name);
      console.error("[Routes] Error code:", error?.code);
      
      const errorDetails = process.env.NODE_ENV === "development" 
        ? {
            message: error?.message,
            name: error?.name,
            code: error?.code,
            stack: error?.stack,
          }
        : { message: error?.message };
      
      res.status(500).json({ 
        error: "Failed to delete submission",
        details: errorDetails
      });
    }
  });

  // AI Review endpoint
  adminRouter.post("/submissions/:submissionId/blocks/:blockId/review", async (req: any, res) => {
    try {
      const { submissionId, blockId } = req.params;
      const clientId = req.user?.clientId;
      
      console.log("[Routes] Manual AI review requested:", { submissionId, blockId, clientId });
      
      if (!clientId) {
        console.error("[Routes] No clientId found in request", { user: req.user });
        return res.status(401).json({ error: "Unauthorized - no client ID" });
      }
      
      // Get submission and verify ownership
      const submission = await storage.getSubmission(submissionId, clientId);
      if (!submission) {
        console.log("[Routes] Submission not found:", { submissionId, clientId });
        return res.status(404).json({ error: "Submission not found" });
      }
      
      // Get block response
      const blockResponses = await storage.getBlockResponses(submissionId);
      const blockResponse = blockResponses.find(br => br.blockId === blockId);
      if (!blockResponse) {
        console.log("[Routes] Block response not found:", { submissionId, blockId });
        return res.status(404).json({ error: "Block response not found" });
      }
      
      // Get block
      const block = await storage.getBlock(blockId);
      if (!block) {
        console.log("[Routes] Block not found:", { blockId });
        return res.status(404).json({ error: "Block not found" });
      }
      
      // Check if block has AI review configured
      if (!block.config?.aiReviewProvider) {
        console.log("[Routes] AI review not configured for block:", { blockId, config: block.config });
        return res.status(400).json({ error: "AI review not configured for this block" });
      }
      
      // Get max score from block config
      const maxScore = block.config?.points || 1;
      
      // Check if video analysis is needed but missing
      const responseData = blockResponse.responseData as any;
      if (
        block.type === "video_response" &&
        block.config?.useVideoAnalysis &&
        (!responseData.videoAnalysis || responseData.videoAnalysis.trim().length === 0)
      ) {
        console.log("[Routes] Video analysis is enabled but missing. Generating on-the-fly...");
        
        try {
          // Retrieve video file from storage
          let videoBuffer: Buffer | null = null;
          let contentType = "video/webm"; // Default
          
          if (responseData.mediaDataUrl) {
            // Local storage - extract from base64 data URL
            const base64Match = responseData.mediaDataUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (base64Match) {
              contentType = base64Match[1];
              const base64Data = base64Match[2];
              videoBuffer = Buffer.from(base64Data, "base64");
              console.log(`[Routes] Retrieved video from local storage (${(videoBuffer.length / (1024 * 1024)).toFixed(2)} MB)`);
            }
          } else {
            // For GCS or any URL-based storage, fetch from the media URL
            const videoUrl = responseData.mediaUrl || 
              (responseData.mediaGcsKey ? getStorageService().getPublicUrl(responseData.mediaGcsKey) : null);
            
            if (videoUrl) {
              const fetchResponse = await fetch(videoUrl);
              if (fetchResponse.ok) {
                videoBuffer = Buffer.from(await fetchResponse.arrayBuffer());
                contentType = fetchResponse.headers.get("content-type") || 
                  (responseData.mediaType === "video" ? "video/webm" : "video/mp4");
                console.log(`[Routes] Retrieved video from URL (${(videoBuffer.length / (1024 * 1024)).toFixed(2)} MB)`);
              } else {
                console.warn(`[Routes] Failed to fetch video from URL: ${fetchResponse.status} ${fetchResponse.statusText}`);
              }
            }
          }
          
          if (videoBuffer && videoBuffer.length > 0) {
            // Generate video analysis
            const videoAnalysis = await analyzeBlockResponseVideo(
              clientId,
              block,
              videoBuffer,
              contentType
            );
            
            if (videoAnalysis) {
              // Update responseData with video analysis
              responseData.videoAnalysis = videoAnalysis;
              
              // Save updated responseData back to database
              await storage.updateBlockResponse(blockResponse.id, {
                responseData: responseData,
              });
              
              console.log(`[Routes] ✅ Generated and saved video analysis (${videoAnalysis.length} characters)`);
              
              // Update blockResponse object for review
              blockResponse.responseData = responseData;
            }
          } else {
            console.warn("[Routes] ⚠️ Could not retrieve video file for analysis");
          }
        } catch (videoAnalysisError: any) {
          console.error("[Routes] ❌ Failed to generate video analysis on-the-fly:", videoAnalysisError);
          // Continue with review even if video analysis fails - it will use transcription if available
        }
      }
      
      console.log("[Routes] Calling AI review service:", {
        provider: block.config.aiReviewProvider,
        model: block.config.aiReviewModel,
        maxScore,
        hasVideoAnalysis: !!(blockResponse.responseData as any)?.videoAnalysis,
        hasTranscription: !!(blockResponse.responseData as any)?.transcription,
      });
      
      // Call AI review service
      let reviewResult;
      try {
        reviewResult = await reviewBlockResponse(clientId, {
          block,
          blockResponse,
          maxScore,
        });
      } catch (reviewError: any) {
        console.error("[Routes] Error in reviewBlockResponse:", reviewError);
        console.error("[Routes] Review error details:", {
          message: reviewError?.message,
          stack: reviewError?.stack,
          name: reviewError?.name,
          toString: reviewError?.toString(),
        });
        throw reviewError; // Re-throw to be caught by outer catch
      }
      
      console.log("[Routes] AI review completed:", {
        status: reviewResult.status,
        score: reviewResult.score,
        hasFeedback: !!reviewResult.feedback
      });
      
      // Update block response with AI review results
      await storage.updateBlockResponse(blockResponse.id, {
        aiReviewStatus: reviewResult.status,
        aiReviewFeedback: reviewResult.feedback,
        aiReviewScore: reviewResult.score,
        score: reviewResult.score, // Set initial score (can be overridden manually)
        aiReviewOverridden: false,
      });
      
      res.json({
        success: true,
        review: reviewResult,
      });
    } catch (error: any) {
      console.error("[Routes] Error reviewing block with AI:", error);
      console.error("[Routes] Error details:", {
        message: error?.message,
        stack: error?.stack,
        name: error?.name,
        code: error?.code,
        toString: error?.toString(),
      });
      
      // Ensure full error message is included
      const errorMessage = error?.message || error?.toString() || "Unknown error";
      const errorStack = error?.stack || "No stack trace available";
      
      res.status(500).json({ 
        error: "Failed to review block with AI",
        details: process.env.NODE_ENV === "development" ? {
          message: errorMessage,
          stack: errorStack,
          name: error?.name,
          code: error?.code,
        } : { message: errorMessage }
      });
    }
  });

  // File upload endpoint (for media files, PDFs, etc.)
  adminRouter.post("/upload", async (req: any, res) => {
    try {
      // This endpoint expects base64 encoded file in JSON body
      // Full multipart support can be added later with multer
      const { file, filename, contentType, folder } = req.body;
      
      if (!file || !filename || !contentType) {
        return res.status(400).json({ error: "file, filename, and contentType are required" });
      }

      // Decode base64 file
      let buffer: Buffer;
      if (typeof file === "string") {
        // Check if it's a data URL or plain base64
        const base64Match = file.match(/^data:([^;]+);base64,(.+)$/);
        if (base64Match) {
          buffer = Buffer.from(base64Match[2], "base64");
        } else {
          // Assume plain base64
          buffer = Buffer.from(file, "base64");
        }
      } else {
        return res.status(400).json({ error: "File must be base64 encoded string" });
      }

      const storageService = getStorageService();
      const uploadResult = await storageService.uploadFile(
        buffer,
        filename,
        contentType,
        folder
      );

      res.json({
        url: uploadResult.url,
        key: uploadResult.key,
        provider: uploadResult.provider,
      });
    } catch (error: any) {
      console.error("[Routes] Error uploading file:", error);
      res.status(500).json({ 
        error: "Failed to upload file",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Platform Settings routes
  adminRouter.get("/platform-settings", async (req: any, res) => {
    try {
      // Add explicit check for req.user
      if (!req.user || !req.user.clientId) {
        console.error("[Routes] GET /platform-settings: Missing req.user or clientId", {
          hasUser: !!req.user,
          hasClientId: !!req.user?.clientId,
        });
        return res.status(401).json({ error: "Authentication required" });
      }
      
      const clientId = req.user.clientId;
      console.log("[Routes] GET /platform-settings: Fetching settings for clientId:", clientId);
      const settings = await storage.getPlatformSettings(clientId);
      console.log("[Routes] GET /platform-settings: Settings fetched:", {
        hasSettings: !!settings,
        hasLlmConfig: !!settings?.llmConfig,
        llmConfigType: typeof settings?.llmConfig,
      });
      
      if (!settings) {
        console.log("[Routes] GET /platform-settings: No settings found, creating defaults");
        // Create default settings with explicit structure to avoid undefined values
        let defaultSettings;
        try {
          defaultSettings = await storage.upsertPlatformSettings(clientId, {
            llmConfig: {
              openai: { enabled: false, model: "gpt-4" },
              googleGemini: { enabled: false, model: "gemini-pro" },
              openRouter: { enabled: false, defaultModel: "openai/gpt-4" },
              visionModel: "",
              aiBuilderModel: "",
            },
            domainWhitelist: { enabled: false, domains: [] },
          });
          console.log("[Routes] GET /platform-settings: Default settings created:", {
            hasLlmConfig: !!defaultSettings?.llmConfig,
            llmConfigType: typeof defaultSettings?.llmConfig,
          });
        } catch (upsertError: any) {
          console.error("[Routes] GET /platform-settings: Error creating default settings:", upsertError);
          throw upsertError;
        }
        
        // Return safe version (without API keys)
        const { llmConfig, ...rest } = defaultSettings;
        const safeLlmConfig = (llmConfig && typeof llmConfig === 'object') ? {
          openai: {
            enabled: llmConfig.openai?.enabled || false,
            model: llmConfig.openai?.model || "gpt-4",
          },
          googleGemini: {
            enabled: llmConfig.googleGemini?.enabled || false,
            model: llmConfig.googleGemini?.model || "gemini-pro",
          },
          openRouter: {
            enabled: llmConfig.openRouter?.enabled || false,
            defaultModel: llmConfig.openRouter?.defaultModel || "openai/gpt-4",
          },
          visionModel: llmConfig.visionModel || "",
          aiBuilderModel: llmConfig.aiBuilderModel || "",
        } : {
          openai: { enabled: false, model: "gpt-4" },
          googleGemini: { enabled: false, model: "gemini-pro" },
          openRouter: { enabled: false, defaultModel: "openai/gpt-4" },
          visionModel: "",
          aiBuilderModel: "",
        };
        
        try {
          // Explicitly construct response to avoid Date serialization issues
          const response = {
            id: defaultSettings.id,
            clientId: defaultSettings.clientId,
            branding: defaultSettings.branding || {},
            domain: defaultSettings.domain || null,
            emailTemplates: defaultSettings.emailTemplates || {},
            storageProvider: defaultSettings.storageProvider || "s3",
            storageConfig: defaultSettings.storageConfig || {},
            llmConfig: safeLlmConfig,
            domainWhitelist: defaultSettings.domainWhitelist || { enabled: false, domains: [] },
            videoRecordingResolution: defaultSettings.videoRecordingResolution || "480p",
            systemPrompts: defaultSettings.systemPrompts || {},
            createdAt: defaultSettings.createdAt ? new Date(defaultSettings.createdAt).toISOString() : null,
            updatedAt: defaultSettings.updatedAt ? new Date(defaultSettings.updatedAt).toISOString() : null,
          };
          console.log("[Routes] GET /platform-settings: Returning default settings response");
          return res.json(response);
        } catch (jsonError: any) {
          console.error("[Routes] GET /platform-settings: Error serializing default settings response:", jsonError);
          throw jsonError;
        }
      }
      
      // Don't return API keys in response (security)
      console.log("[Routes] GET /platform-settings: Processing existing settings");
      const { llmConfig, ...rest } = settings;
      const safeLlmConfig = (llmConfig && typeof llmConfig === 'object') ? {
        openai: {
          enabled: llmConfig.openai?.enabled || false,
          model: llmConfig.openai?.model || "gpt-4",
        },
        googleGemini: {
          enabled: llmConfig.googleGemini?.enabled || false,
          model: llmConfig.googleGemini?.model || "gemini-pro",
        },
        openRouter: {
          enabled: llmConfig.openRouter?.enabled || false,
          defaultModel: llmConfig.openRouter?.defaultModel || "openai/gpt-4",
        },
        visionModel: llmConfig.visionModel || "",
        aiBuilderModel: llmConfig.aiBuilderModel || "",
      } : {
        openai: { enabled: false, model: "gpt-4" },
        googleGemini: { enabled: false, model: "gemini-pro" },
        openRouter: { enabled: false, defaultModel: "openai/gpt-4" },
        visionModel: "",
        aiBuilderModel: "",
      };
      
        try {
          // Explicitly construct response to avoid Date serialization issues
          const response = { 
            id: settings.id,
            clientId: settings.clientId,
            branding: settings.branding || {},
            domain: settings.domain || null,
            emailTemplates: settings.emailTemplates || {},
            storageProvider: settings.storageProvider || "s3",
            storageConfig: settings.storageConfig || {},
            llmConfig: safeLlmConfig,
            domainWhitelist: settings.domainWhitelist || { enabled: false, domains: [] },
            videoRecordingResolution: settings.videoRecordingResolution || "480p",
            systemPrompts: settings.systemPrompts || {},
            createdAt: settings.createdAt ? new Date(settings.createdAt).toISOString() : null,
            updatedAt: settings.updatedAt ? new Date(settings.updatedAt).toISOString() : null,
          };
        console.log("[Routes] GET /platform-settings: Returning existing settings response");
        res.json(response);
      } catch (jsonError: any) {
        console.error("[Routes] GET /platform-settings: Error serializing existing settings response:", jsonError);
        throw jsonError;
      }
    } catch (error: any) {
      console.error("[Routes] Error fetching platform settings:", error);
      console.error("[Routes] Error message:", error?.message);
      console.error("[Routes] Error stack:", error?.stack);
      console.error("[Routes] Error name:", error?.name);
      res.status(500).json({ 
        error: "Failed to fetch platform settings",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.put("/platform-settings", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const { llmConfig, domainWhitelist, videoRecordingResolution, systemPrompts, ...otherSettings } = req.body;
      
      // Get current settings to preserve existing encrypted keys
      const currentSettings = await storage.getPlatformSettings(clientId);
      const currentLlmConfig = currentSettings?.llmConfig || {};
      
      // Encrypt API keys before storing (only if new keys are provided)
      const encryptedLlmConfig = llmConfig ? {
        openai: llmConfig.openai ? {
          enabled: llmConfig.openai.enabled ?? currentLlmConfig.openai?.enabled ?? false,
          model: llmConfig.openai.model || currentLlmConfig.openai?.model || "gpt-4",
          // Only encrypt if a new key is provided and it's not already encrypted
          apiKey: llmConfig.openai.apiKey 
            ? (isEncrypted(llmConfig.openai.apiKey) 
                ? llmConfig.openai.apiKey 
                : encryptApiKey(llmConfig.openai.apiKey))
            : currentLlmConfig.openai?.apiKey,
        } : currentLlmConfig.openai,
        googleGemini: llmConfig.googleGemini ? {
          enabled: llmConfig.googleGemini.enabled ?? currentLlmConfig.googleGemini?.enabled ?? false,
          model: llmConfig.googleGemini.model || currentLlmConfig.googleGemini?.model || "gemini-pro",
          apiKey: llmConfig.googleGemini.apiKey 
            ? (isEncrypted(llmConfig.googleGemini.apiKey) 
                ? llmConfig.googleGemini.apiKey 
                : encryptApiKey(llmConfig.googleGemini.apiKey))
            : currentLlmConfig.googleGemini?.apiKey,
        } : currentLlmConfig.googleGemini,
        openRouter: llmConfig.openRouter ? {
          enabled: llmConfig.openRouter.enabled ?? currentLlmConfig.openRouter?.enabled ?? false,
          defaultModel: llmConfig.openRouter.defaultModel || currentLlmConfig.openRouter?.defaultModel || "openai/gpt-4",
          apiKey: llmConfig.openRouter.apiKey 
            ? (isEncrypted(llmConfig.openRouter.apiKey) 
                ? llmConfig.openRouter.apiKey 
                : encryptApiKey(llmConfig.openRouter.apiKey))
            : currentLlmConfig.openRouter?.apiKey,
        } : currentLlmConfig.openRouter,
        // Save vision model if provided
        visionModel: llmConfig.visionModel !== undefined 
          ? llmConfig.visionModel 
          : currentLlmConfig.visionModel,
        // Save AI builder model if provided
        aiBuilderModel: llmConfig.aiBuilderModel !== undefined 
          ? llmConfig.aiBuilderModel 
          : currentLlmConfig.aiBuilderModel,
      } : currentLlmConfig;
      
      const settings = await storage.upsertPlatformSettings(clientId, {
        ...otherSettings,
        llmConfig: encryptedLlmConfig,
        domainWhitelist: domainWhitelist || { enabled: false, domains: [] },
        videoRecordingResolution: videoRecordingResolution || "480p",
        systemPrompts: systemPrompts !== undefined ? systemPrompts : currentSettings?.systemPrompts || {},
      });
      
      // Return safe version (without API keys)
      const { llmConfig: returnedLlmConfig, ...rest } = settings;
      const safeLlmConfig = returnedLlmConfig ? {
        openai: {
          enabled: returnedLlmConfig.openai?.enabled || false,
          model: returnedLlmConfig.openai?.model || "gpt-4",
        },
        googleGemini: {
          enabled: returnedLlmConfig.googleGemini?.enabled || false,
          model: returnedLlmConfig.googleGemini?.model || "gemini-pro",
        },
        openRouter: {
          enabled: returnedLlmConfig.openRouter?.enabled || false,
          defaultModel: returnedLlmConfig.openRouter?.defaultModel || "openai/gpt-4",
        },
        visionModel: returnedLlmConfig.visionModel || "",
        aiBuilderModel: returnedLlmConfig.aiBuilderModel || "",
      } : {
        openai: { enabled: false, model: "gpt-4" },
        googleGemini: { enabled: false, model: "gemini-pro" },
        openRouter: { enabled: false, defaultModel: "openai/gpt-4" },
        visionModel: "",
        aiBuilderModel: "",
      };
      
      res.json({ 
        ...rest, 
        llmConfig: safeLlmConfig,
        domainWhitelist: settings.domainWhitelist || { enabled: false, domains: [] },
        videoRecordingResolution: settings.videoRecordingResolution || "480p",
        systemPrompts: settings.systemPrompts || {},
      });
    } catch (error: any) {
      console.error("[Routes] Error updating platform settings:", error);
      res.status(500).json({ 
        error: "Failed to update platform settings",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Get available LLM models
  adminRouter.get("/llm-models", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const models = await getAvailableLLMModels(clientId);
      res.json(models);
    } catch (error: any) {
      console.error("[Routes] Error fetching LLM models:", error);
      res.status(500).json({ 
        error: "Failed to fetch LLM models",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // User Management routes
  adminRouter.get("/users", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const users = await storage.getUsersForClient(clientId);
      // Don't return passwords
      const safeUsers = users.map(({ password, ...user }) => user);
      res.json(safeUsers);
    } catch (error: any) {
      console.error("[Routes] Error fetching users:", error);
      res.status(500).json({ 
        error: "Failed to fetch users",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Get current user info
  adminRouter.get("/users/me", async (req: any, res) => {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ error: "Not authenticated" });
      }
      
      // In development, if user is the mock dev-user, return it directly
      const isDevelopment = process.env.NODE_ENV === "development" || process.env.NODE_ENV === undefined;
      if (isDevelopment && user.id === "dev-user") {
        return res.json({
          id: user.id,
          email: user.email,
          clientId: user.clientId,
          role: user.role || "owner", // Ensure role is set
          clientRole: user.role || "owner",
        });
      }
      
      // Get user details from database
      const userDetails = await storage.getUser(user.id);
      if (!userDetails) {
        // In development, if user doesn't exist, return the mock user
        if (isDevelopment) {
          return res.json({
            id: user.id,
            email: user.email,
            clientId: user.clientId,
            role: user.role || "owner",
            clientRole: user.role || "owner",
          });
        }
        return res.status(404).json({ error: "User not found" });
      }
      
      // Get client role from storage
      const usersForClient = await storage.getUsersForClient(user.clientId);
      const clientUser = usersForClient.find(u => u.id === user.id);
      
      res.json({
        id: userDetails.id,
        email: userDetails.email,
        clientId: user.clientId,
        role: userDetails.role,
        clientRole: clientUser?.clientRole || userDetails.role,
        firstName: userDetails.firstName,
        lastName: userDetails.lastName,
      });
    } catch (error: any) {
      console.error("[Routes] Error fetching current user:", error);
      res.status(500).json({ 
        error: "Failed to fetch user",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.post("/users", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const { email, role, firstName, lastName, password } = req.body;

      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }

      // Hash password if provided
      const hashedPassword = password ? await bcrypt.hash(password, 10) : null;

      const user = await storage.createUser({
        email,
        password: hashedPassword || undefined,
        role: role || "viewer",
        firstName,
        lastName,
        active: true,
      });

      // Add user to client
      await storage.addUserToClient(clientId, user.id, role || "viewer");

      // Don't return password
      const { password: _, ...safeUser } = user;
      res.json(safeUser);
    } catch (error: any) {
      console.error("[Routes] Error creating user:", error);
      res.status(500).json({ 
        error: "Failed to create user",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.put("/users/:id", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const userId = req.params.id;
      const { role, firstName, lastName, active, password } = req.body;

      const updateData: any = {};
      if (firstName !== undefined) updateData.firstName = firstName;
      if (lastName !== undefined) updateData.lastName = lastName;
      if (active !== undefined) updateData.active = active;
      if (password) {
        updateData.password = await bcrypt.hash(password, 10);
      }

      const user = await storage.updateUser(userId, updateData);

      // Update client role if provided
      if (role) {
        await storage.updateClientUserRole(clientId, userId, role);
      }

      const { password: _, ...safeUser } = user;
      res.json(safeUser);
    } catch (error: any) {
      console.error("[Routes] Error updating user:", error);
      res.status(500).json({ 
        error: "Failed to update user",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.delete("/users/:id", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const userId = req.params.id;

      // Remove from client first
      await storage.removeUserFromClient(clientId, userId);
      
      // Then delete user (or just deactivate)
      await storage.updateUser(userId, { active: false });

      res.json({ success: true });
    } catch (error: any) {
      console.error("[Routes] Error deleting user:", error);
      res.status(500).json({ 
        error: "Failed to delete user",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // User Invites
  adminRouter.get("/user-invites", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const invites = await storage.getUserInvites(clientId);
      res.json(invites);
    } catch (error: any) {
      console.error("[Routes] Error fetching invites:", error);
      res.status(500).json({ 
        error: "Failed to fetch invites",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.post("/user-invites", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const userId = req.user.userId;
      const { email, role } = req.body;

      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }

      // Generate unique token
      const token = randomBytes(32).toString("hex");
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7); // 7 days expiration

      const invite = await storage.createUserInvite({
        email,
        clientId,
        role: role || "viewer",
        invitedBy: userId,
        token,
        expiresAt,
      });

      // TODO: Send email invite (implement email service)
      console.log(`[User Invite] Invite created for ${email}. Token: ${token}`);
      console.log(`[User Invite] Invite URL: ${process.env.FRONTEND_URL || "http://localhost:5173"}/accept-invite/${token}`);

      res.json(invite);
    } catch (error: any) {
      console.error("[Routes] Error creating invite:", error);
      res.status(500).json({ 
        error: "Failed to create invite",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.delete("/user-invites/:id", async (req: any, res) => {
    try {
      const inviteId = req.params.id;
      await storage.deleteUserInvite(inviteId);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[Routes] Error deleting invite:", error);
      res.status(500).json({ 
        error: "Failed to delete invite",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // User Access Permissions
  adminRouter.get("/users/:id/permissions", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const userId = req.params.id;
      const permissions = await storage.getUserAccessPermissions(userId, clientId);
      res.json(permissions);
    } catch (error: any) {
      console.error("[Routes] Error fetching permissions:", error);
      res.status(500).json({ 
        error: "Failed to fetch permissions",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.post("/users/:id/permissions", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const userId = req.params.id;
      const { resourceType, resourceId, permission } = req.body;

      if (!resourceType || !resourceId || !permission) {
        return res.status(400).json({ error: "resourceType, resourceId, and permission are required" });
      }

      // Delete existing permission for this resource
      await storage.deleteUserAccessPermissionsByResource(userId, resourceType, resourceId);

      // Create new permission
      const newPermission = await storage.createUserAccessPermission({
        userId,
        clientId,
        resourceType,
        resourceId,
        permission,
      });

      res.json(newPermission);
    } catch (error: any) {
      console.error("[Routes] Error creating permission:", error);
      res.status(500).json({ 
        error: "Failed to create permission",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.delete("/users/:id/permissions/:permissionId", async (req: any, res) => {
    try {
      const permissionId = req.params.permissionId;
      await storage.deleteUserAccessPermission(permissionId);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[Routes] Error deleting permission:", error);
      res.status(500).json({ 
        error: "Failed to delete permission",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Mount admin router
  app.use("/api/admin", adminRouter);
  
  // Debug: Log all registered admin routes
  console.log("[Routes] Registered admin routes:");
  adminRouter.stack.forEach((middleware: any) => {
    if (middleware.route) {
      const methods = Object.keys(middleware.route.methods).join(',').toUpperCase();
      console.log(`[Routes]   ${methods} ${middleware.route.path}`);
    }
  });

  // =============================================================================
  // API KEY MANAGEMENT ROUTES (Admin)
  // =============================================================================

  adminRouter.get("/api-keys", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const keys = await storage.getApiKeys(clientId);
      // Don't return plain keys - they're only shown once on creation
      const sanitizedKeys = keys.map((key) => ({
        ...key,
        keyHash: undefined, // Don't expose hash
      }));
      res.json(sanitizedKeys);
    } catch (error: any) {
      console.error("[Routes] Error fetching API keys:", error);
      res.status(500).json({ 
        error: "Failed to fetch API keys",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.post("/api-keys", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const { name, permissions, webhookUrl, expiresAt } = req.body;

      const { apiKey, plainKey } = await storage.createApiKey({
        clientId,
        name: name || "Untitled API Key",
        permissions: Array.isArray(permissions) ? permissions : [],
        webhookUrl: webhookUrl || null,
        active: true,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
      });

      // Return API key with plain key (only shown once)
      res.json({
        ...apiKey,
        keyHash: undefined, // Don't expose hash
        plainKey, // Only returned on creation
      });
    } catch (error: any) {
      console.error("[Routes] Error creating API key:", error);
      res.status(500).json({ 
        error: "Failed to create API key",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.get("/api-keys/:id", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const apiKey = await storage.getApiKey(req.params.id, clientId);
      if (!apiKey) {
        return res.status(404).json({ error: "API key not found" });
      }
      res.json({
        ...apiKey,
        keyHash: undefined, // Don't expose hash
      });
    } catch (error: any) {
      console.error("[Routes] Error fetching API key:", error);
      res.status(500).json({ 
        error: "Failed to fetch API key",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.put("/api-keys/:id", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const { name, permissions, webhookUrl, active, expiresAt } = req.body;

      const apiKey = await storage.updateApiKey(req.params.id, clientId, {
        name,
        permissions,
        webhookUrl,
        active,
        expiresAt: expiresAt ? new Date(expiresAt) : undefined,
      });

      res.json({
        ...apiKey,
        keyHash: undefined, // Don't expose hash
      });
    } catch (error: any) {
      console.error("[Routes] Error updating API key:", error);
      res.status(500).json({ 
        error: "Failed to update API key",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.delete("/api-keys/:id", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      await storage.deleteApiKey(req.params.id, clientId);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[Routes] Error deleting API key:", error);
      res.status(500).json({ 
        error: "Failed to delete API key",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  adminRouter.get("/api-keys/:id/webhooks", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const apiKey = await storage.getApiKey(req.params.id, clientId);
      if (!apiKey) {
        return res.status(404).json({ error: "API key not found" });
      }

      const events = await storage.getWebhookEvents(req.params.id, 100);
      res.json(events);
    } catch (error: any) {
      console.error("[Routes] Error fetching webhook events:", error);
      res.status(500).json({ 
        error: "Failed to fetch webhook events",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // =============================================================================
  // N8N-COMPATIBLE API ROUTES (API Key Auth)
  // =============================================================================

  const apiRouter = Router();
  apiRouter.use(authenticateApiKey);

  // Get assessments
  apiRouter.get("/assessments", requirePermission("read:assessments"), async (req: any, res) => {
    try {
      const apiKey = req.apiKey;
      const assessments = await storage.getAllAssessments(apiKey.clientId);
      // Transform to n8n-compatible format
      res.json({
        data: assessments.map((a) => ({
          id: a.id,
          name: a.name,
          description: a.description,
          publicUrl: a.publicUrl,
          status: a.status,
          projectId: a.projectId,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
        })),
      });
    } catch (error: any) {
      console.error("[API] Error fetching assessments:", error);
      res.status(500).json({ error: "Failed to fetch assessments" });
    }
  });

  // Get submissions
  apiRouter.get("/submissions", requirePermission("read:submissions"), async (req: any, res) => {
    try {
      const apiKey = req.apiKey;
      const { assessmentId, status, limit = 100 } = req.query;
      
      let submissions = await storage.getAllSubmissions(apiKey.clientId);
      
      if (assessmentId) {
        submissions = submissions.filter((s) => s.assessmentId === assessmentId);
      }
      
      if (status) {
        submissions = submissions.filter((s) => s.status === status);
      }

      submissions = submissions.slice(0, parseInt(limit as string, 10));

      res.json({
        data: submissions.map((s) => ({
          id: s.id,
          assessmentId: s.assessmentId,
          email: s.email,
          firstName: s.firstName,
          lastName: s.lastName,
          status: s.status,
          progress: s.progress,
          totalScore: s.totalScore,
          maxScore: s.maxScore,
          submittedAt: s.submittedAt,
          createdAt: s.createdAt,
        })),
      });
    } catch (error: any) {
      console.error("[API] Error fetching submissions:", error);
      res.status(500).json({ error: "Failed to fetch submissions" });
    }
  });

  // Get system info for a submission (API endpoint for external platforms)
  apiRouter.get("/submissions/:id/system-info", requirePermission("read:submissions"), async (req: any, res) => {
    try {
      const apiKey = req.apiKey;
      const submission = await storage.getSubmission(req.params.id, apiKey.clientId);
      if (!submission) {
        return res.status(404).json({ error: "Submission not found" });
      }

      return res.json({
        data: {
          submissionId: submission.id,
          systemInfo: submission.systemInfo || null,
        },
      });
    } catch (error: any) {
      console.error("[API] Error fetching system info:", error);
      res.status(500).json({ error: "Failed to fetch system info" });
    }
  });

  // Get single submission with responses
  apiRouter.get("/submissions/:id", requirePermission("read:submissions"), async (req: any, res) => {
    try {
      const apiKey = req.apiKey;
      const submission = await storage.getSubmission(req.params.id, apiKey.clientId);
      if (!submission) {
        return res.status(404).json({ error: "Submission not found" });
      }

      const responses = await storage.getBlockResponses(submission.id);
      const assessment = await storage.getAssessment(submission.assessmentId, apiKey.clientId);

      res.json({
        data: {
          ...submission,
          assessment,
          responses,
        },
      });
    } catch (error: any) {
      console.error("[API] Error fetching submission:", error);
      res.status(500).json({ error: "Failed to fetch submission" });
    }
  });

  // Update submission score (for AI grading)
  apiRouter.put("/submissions/:id/score", requirePermission("write:scores"), async (req: any, res) => {
    try {
      const apiKey = req.apiKey;
      const { totalScore, responses } = req.body;

      const submission = await storage.getSubmission(req.params.id, apiKey.clientId);
      if (!submission) {
        return res.status(404).json({ error: "Submission not found" });
      }

      // Update submission total score
      if (totalScore !== undefined) {
        await storage.updateAssessmentSubmission(submission.id, {
          totalScore,
          status: "reviewed",
        });
      }

      // Update individual block response scores
      if (Array.isArray(responses)) {
        for (const response of responses) {
          if (response.id && response.score !== undefined) {
            await storage.updateBlockResponse(response.id, {
              score: response.score,
              autoGraded: true,
            });
          }
        }
      }

      const updatedSubmission = await storage.getSubmission(req.params.id, apiKey.clientId);
      const updatedResponses = await storage.getBlockResponses(submission.id);

      res.json({
        data: {
          ...updatedSubmission,
          responses: updatedResponses,
        },
      });
    } catch (error: any) {
      console.error("[API] Error updating submission score:", error);
      res.status(500).json({ error: "Failed to update submission score" });
    }
  });

  // Health check for API
  apiRouter.get("/health", async (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  // Mount API router
  app.use("/api/v1", apiRouter);

  console.log("[Routes] Registered n8n-compatible API routes at /api/v1");
}

