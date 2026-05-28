import type { Express } from "express";
import { Router } from "express";
// Don't import storage at top level - it triggers db initialization
// import { storage } from "./storage";
import type { InsertClient, PlatformSettings } from "@shared/schema";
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
import passport from "passport";

export async function registerRoutes(app: Express): Promise<void> {
  console.log('[BOOT] Routes file loaded');
  
  // Lazy import storage to avoid triggering db initialization at module load time
  const { storage } = await import("./storage");
  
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

  // Google OAuth routes - MUST be defined BEFORE security middleware
  // to avoid CORS/Helmet blocking the OAuth callback
  let isGoogleConfigured: boolean = false;
  let callbackURL: string = "";

  try {
    // Initialize Passport
    app.use(passport.initialize());
    app.use(passport.session());
    
    // Import and configure Passport Google strategy
    const passportConfig = await import("./config/passport");
    
    // Initialize Google OAuth credentials (loads from Secret Manager if needed)
    await passportConfig.initializeGoogleOAuth();
    
    // Configure the strategy - this reads callbackURL fresh from environment
    passportConfig.configureGoogleStrategy();
    
    isGoogleConfigured = passportConfig.getIsGoogleConfigured();
    callbackURL = String(passportConfig.getCallbackURL() || "");
    
    console.log("[Routes] Google OAuth configuration:", {
      isConfigured: isGoogleConfigured,
      callbackURL: callbackURL,
      hasClientId: !!process.env.GOOGLE_CLIENT_ID,
      hasClientSecret: !!process.env.GOOGLE_CLIENT_SECRET,
    });
    
    if (!isGoogleConfigured) {
      console.warn("[Routes] Google OAuth not configured - authentication routes will not work");
      console.warn("[Routes] Check that GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set in environment variables or Secret Manager");
  } else {
      console.log("[Routes] Google OAuth routes will be registered");
    }
  } catch (error: any) {
    console.error("[Routes] ❌❌❌ FATAL ERROR loading Passport config:", error);
    console.error("[Routes] Error message:", error?.message);
    console.error("[Routes] Error stack:", error?.stack);
    // DO NOT silently continue - this is a critical error
    // The server should fail to start if OAuth is misconfigured
    throw error; // Re-throw to prevent server from starting with broken OAuth
  }

  // Debug endpoint to check OAuth configuration
  app.get("/api/auth/debug", (req: any, res) => {
    const passportAny = passport as any;
    const debugStrategy = passportAny._strategies?.google;
    
    res.json({
      isConfigured: isGoogleConfigured,
      callbackURL: callbackURL,
      env: {
        GOOGLE_CALLBACK_URL: process.env.GOOGLE_CALLBACK_URL || "NOT_SET",
        APP_BASE_URL: process.env.APP_BASE_URL || "NOT_SET",
        FRONTEND_URL: process.env.FRONTEND_URL || "NOT_SET",
        GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ? "SET" : "NOT_SET",
        GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET ? "SET" : "NOT_SET",
      },
      strategyExists: !!debugStrategy,
    });
  });

  // Google OAuth login - redirects to Google authorization
  // Always register the route, even if Google OAuth isn't configured (returns 503)
  app.get("/api/auth/login", async (req: any, res) => {
    // IMPORTANT: We DO NOT use passport to initiate the OAuth redirect.
    // Here we build the Google authorize URL ourselves with an explicit redirect_uri.

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecretConfigured = Boolean(process.env.GOOGLE_CLIENT_SECRET);
    if (!clientId || !clientSecretConfigured) {
      console.warn("[Google OAuth] Google OAuth not configured, returning 503");
      return res.status(503).json({ error: "Google OAuth is not configured" });
    }

    // CRITICAL: Read callback URL directly from environment variables
    // DO NOT use passport's getCallbackURL() as it may have cached values
    // ABSOLUTE ZERO TOLERANCE FOR LOCALHOST - FAIL IMMEDIATELY IF DETECTED
    let callbackURL: string;
    
    // Log ALL environment variables for debugging
    console.log("[Google OAuth] ========== ENVIRONMENT VARIABLE CHECK ==========");
    console.log("[Google OAuth] Raw GOOGLE_CALLBACK_URL:", JSON.stringify(process.env.GOOGLE_CALLBACK_URL));
    console.log("[Google OAuth] Raw APP_BASE_URL:", JSON.stringify(process.env.APP_BASE_URL));
    console.log("[Google OAuth] Raw FRONTEND_URL:", JSON.stringify(process.env.FRONTEND_URL));
    console.log("[Google OAuth] K_SERVICE:", process.env.K_SERVICE || "NOT_SET");
    console.log("[Google OAuth] NODE_ENV:", process.env.NODE_ENV || "NOT_SET");
    
    if (process.env.GOOGLE_CALLBACK_URL) {
      callbackURL = process.env.GOOGLE_CALLBACK_URL.trim();
      console.log("[Google OAuth] Using GOOGLE_CALLBACK_URL from env:", callbackURL);
    } else if (process.env.APP_BASE_URL) {
      callbackURL = `${process.env.APP_BASE_URL.trim()}/oauth2/callback`;
      console.log("[Google OAuth] Constructed from APP_BASE_URL:", callbackURL);
    } else {
      const errorMsg = "GOOGLE_CALLBACK_URL or APP_BASE_URL must be set in Cloud Run environment variables";
      console.error("[Google OAuth] ❌❌❌ FATAL:", errorMsg);
      return res.status(500).json({ error: "OAuth misconfiguration", details: errorMsg });
    }

    // ABSOLUTE ZERO TOLERANCE: Reject localhost IMMEDIATELY
    const lowerCallbackURL = callbackURL.toLowerCase();
    if (lowerCallbackURL.includes("localhost") || 
        lowerCallbackURL.includes("127.0.0.1") || 
        lowerCallbackURL.includes("0.0.0.0") ||
        callbackURL.includes("localhost") || 
        callbackURL.includes("127.0.0.1")) {
      const errorMsg = `ABSOLUTELY FORBIDDEN: Callback URL contains localhost: ${callbackURL}. This will NEVER work in production.`;
      console.error("[Google OAuth] ❌❌❌❌❌ FATAL ERROR:", errorMsg);
      console.error("[Google OAuth] Environment variables at time of error:", {
        GOOGLE_CALLBACK_URL: process.env.GOOGLE_CALLBACK_URL || "NOT_SET",
        APP_BASE_URL: process.env.APP_BASE_URL || "NOT_SET",
        FRONTEND_URL: process.env.FRONTEND_URL || "NOT_SET",
        K_SERVICE: process.env.K_SERVICE || "NOT_SET",
        NODE_ENV: process.env.NODE_ENV || "NOT_SET",
      });
      // DO NOT redirect - return error immediately
      return res.status(500).json({ 
        error: "OAuth misconfiguration - localhost detected", 
        details: errorMsg,
        detectedURL: callbackURL
      });
    }

    // CRITICAL: Must be HTTPS
    if (!callbackURL.startsWith("https://")) {
      const errorMsg = `FATAL: Callback URL must use HTTPS: ${callbackURL}`;
      console.error("[Google OAuth] ❌❌❌", errorMsg);
      return res.status(500).json({ error: "OAuth misconfiguration", details: errorMsg });
    }

    const state = randomBytes(16).toString("hex");
    (req as any).session.googleOAuthState = state;
    (req as any).session.save(() => {});

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackURL,
      response_type: "code",
      scope: "openid email profile",
      state,
      // Make refresh tokens possible for some accounts
      access_type: "offline",
      prompt: "consent",
    });

    const authorizeUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    console.log("[Google OAuth] ========== REDIRECTING TO GOOGLE ==========");
    console.log("[Google OAuth] Explicit redirect_uri being sent:", callbackURL);
    console.log("[Google OAuth] Full authorize URL:", authorizeUrl);
    console.log("[Google OAuth] Environment check:", {
      GOOGLE_CALLBACK_URL: process.env.GOOGLE_CALLBACK_URL || "NOT_SET",
      APP_BASE_URL: process.env.APP_BASE_URL || "NOT_SET",
      K_SERVICE: process.env.K_SERVICE || "NOT_SET",
    });
    return res.redirect(authorizeUrl);
  });
  
  // Verify routes are registered
  const registeredRoutes = app._router?.stack?.filter((layer: any) => {
    if (layer.route) {
      const path = layer.route.path;
      return path === "/api/auth/login" || 
             path === "/oauth2/callback" || 
             path === "/api/auth/token" || 
             path === "/api/auth/logout";
    }
    return false;
  }) || [];
  
  console.log("[Routes] ✅ Google OAuth routes registered:", {
    login: registeredRoutes.some((r: any) => r.route?.path === "/api/auth/login"),
    callback: registeredRoutes.some((r: any) => r.route?.path === "/oauth2/callback"),
    token: registeredRoutes.some((r: any) => r.route?.path === "/api/auth/token"),
    logout: registeredRoutes.some((r: any) => r.route?.path === "/api/auth/logout"),
  });

  // Google OAuth callback - handles OAuth callback
  // Always register the route, even if Google OAuth isn't configured (returns 503)
  app.get("/oauth2/callback", async (req: any, res, next) => {
    console.log("[Google OAuth] /oauth2/callback route hit");
    
    if (!isGoogleConfigured) {
      return res.status(503).json({ error: "Google OAuth is not configured" });
    }

    // CRITICAL: Fail if not configured
    const frontendUrl = process.env.FRONTEND_URL || process.env.APP_BASE_URL;
    if (!frontendUrl) {
      console.error("[Google OAuth] ❌❌❌ FATAL: FRONTEND_URL or APP_BASE_URL not set for redirect after OAuth callback");
      return res.status(500).json({ 
        error: "Server misconfiguration: Frontend URL not set",
        details: "FRONTEND_URL or APP_BASE_URL must be set in Cloud Run environment variables"
      });
    }

    try {
      // Check for errors from Google
      if (req.query.error) {
        console.error("[Google OAuth] OAuth error:", req.query.error, req.query.error_description);
        return res.redirect(
          `${frontendUrl}/login?error=auth_failed&details=${encodeURIComponent(req.query.error_description || req.query.error)}`
        );
      }

      const state = String(req.query.state || "");
      const expectedState = String((req as any).session?.googleOAuthState || "");
      if (!state || !expectedState || state !== expectedState) {
        console.error("[Google OAuth] State mismatch", { statePresent: !!state, expectedStatePresent: !!expectedState });
        return res.redirect(`${frontendUrl}/login?error=auth_failed&details=${encodeURIComponent("Invalid OAuth state")}`);
      }

      const code = String(req.query.code || "");
      if (!code) {
        return res.redirect(`${frontendUrl}/login?error=auth_failed&details=${encodeURIComponent("Missing code")}`);
      }

      const clientId = process.env.GOOGLE_CLIENT_ID || "";
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
      const passportConfig = await import("./config/passport");
      const callbackURL = passportConfig.getCallbackURL();

      // Exchange code for tokens
      const tokenParams = new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: callbackURL,
        grant_type: "authorization_code",
      });

      const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: tokenParams.toString(),
      });

      if (!tokenResp.ok) {
        const text = await tokenResp.text().catch(() => "");
        console.error("[Google OAuth] Token exchange failed", tokenResp.status, text);
        return res.redirect(`${frontendUrl}/login?error=auth_failed&details=${encodeURIComponent("Token exchange failed")}`);
      }

      const tokenJson: any = await tokenResp.json();
      const accessToken = String(tokenJson.access_token || "");
      if (!accessToken) {
        console.error("[Google OAuth] Missing access_token in token response");
        return res.redirect(`${frontendUrl}/login?error=auth_failed&details=${encodeURIComponent("Missing access token")}`);
      }

      // Fetch userinfo
      const userInfoResp = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!userInfoResp.ok) {
        const text = await userInfoResp.text().catch(() => "");
        console.error("[Google OAuth] Userinfo fetch failed", userInfoResp.status, text);
        return res.redirect(`${frontendUrl}/login?error=auth_failed&details=${encodeURIComponent("Userinfo fetch failed")}`);
      }

      const profile: any = await userInfoResp.json();
      const email = String(profile.email || "");
      const googleId = String(profile.sub || profile.id || "");
      const firstName = String(profile.given_name || "");
      const lastName = String(profile.family_name || "");
      const avatarUrl = String(profile.picture || "");

      if (!email || !googleId) {
        console.error("[Google OAuth] Missing email/googleId from userinfo", { hasEmail: !!email, hasGoogleId: !!googleId });
        return res.redirect(`${frontendUrl}/login?error=auth_failed&details=${encodeURIComponent("Missing profile info")}`);
      }

      // Find user - do NOT create automatically
      let user = await storage.getUserByGoogleId(googleId);
      if (!user) user = await storage.getUserByEmail(email);

      // Reject login if user doesn't exist
      if (!user) {
        console.log(`[Google OAuth] Login rejected: User not found for email ${email}`);
        return res.redirect(
          `${frontendUrl}/login?error=user_not_registered&details=${encodeURIComponent("Your account is not registered. Please contact your administrator to be added to the platform.")}`
        );
      }

      // Update user's Google info if needed
      // This is critical for users who were created before googleId was set
      try {
        await storage.updateUser(user.id, {
          googleId,
          email,
          firstName: firstName || user.firstName,
          lastName: lastName || user.lastName,
          avatarUrl: avatarUrl || user.avatarUrl,
        });
        console.log(`[Google OAuth] Updated user ${user.id} (${email}) with googleId: ${googleId}`);
      } catch (updateError: any) {
        console.error(`[Google OAuth] Error updating user ${user.id} with googleId:`, updateError);
        // Continue with login even if update fails (user might still be able to log in)
      }

      // Get user's client associations
      const userClientUsers = await storage.getClientUsersForUser(user.id);
      
      // Check if user is super admin
      const isSuperAdmin = await storage.isSuperAdmin(user.id);
      
      // Reject login if user is not associated with any client
      if (userClientUsers.length === 0) {
        console.log(`[Google OAuth] Login rejected: User ${user.id} (${email}) is not associated with any client`);
        return res.redirect(
          `${frontendUrl}/login?error=user_not_registered&details=${encodeURIComponent("Your account is not registered with any client. Please contact your administrator to be added to a client.")}`
        );
      }

      // If user has multiple clients, check if they have a preferred client stored
      if (userClientUsers.length > 1) {
        // If super admin, skip client selection and use first client
        if (isSuperAdmin) {
          console.log(`[Google OAuth] Super admin user ${user.id} (${email}) has ${userClientUsers.length} clients, using first client and skipping selection`);
          const userClient = userClientUsers[0];
          const userClientId = userClient.clientId;
          const clientRole = userClient.role;
          
          const { generateToken } = await import("./middleware/auth");
          const jwt = generateToken({
            id: user.id,
            email: user.email,
            clientId: userClientId,
            role: clientRole,
          });

          const sessionToken = randomBytes(32).toString("hex");
          (req as any).session.authToken = jwt;
          (req as any).session.authTokenId = sessionToken;
          (req as any).session.authTokenExpiry = Date.now() + 60000;

          (req as any).session.save((err: any) => {
            if (err) {
              console.error("[Google OAuth] Error saving session:", err);
              const encodedToken = encodeURIComponent(jwt);
              return res.redirect(`${frontendUrl}/auth/callback?token=${encodedToken}`);
            }
            return res.redirect(`${frontendUrl}/auth/callback?sessionToken=${sessionToken}`);
          });
          return;
        }
        
        // Not super admin - check for preferred client
        const preferredClientId = (req as any).session?.preferredClientId;
        
        // Check if preferred client is valid
        if (preferredClientId) {
          const preferredClient = userClientUsers.find(cu => cu.clientId === preferredClientId);
          if (preferredClient) {
            // Use preferred client
            const userClient = preferredClient;
            const userClientId = userClient.clientId;
            
            // Domain whitelist check
            const settings = await storage.getPlatformSettings(userClientId);
            if (
              settings?.domainWhitelist?.enabled &&
              settings.domainWhitelist.domains &&
              settings.domainWhitelist.domains.length > 0
            ) {
              const userDomain = email.split("@")[1]?.toLowerCase();
              const allowedDomains = settings.domainWhitelist.domains;
              if (!userDomain || !allowedDomains.includes(userDomain)) {
                // Domain not allowed, redirect to selection
                (req as any).session.pendingUser = {
                  id: user.id,
                  email: user.email,
                  firstName: user.firstName,
                  lastName: user.lastName,
                };
                (req as any).session.save(() => {
                  return res.redirect(`${frontendUrl}/select-client`);
                });
                return;
              }
            }
            
            const clientRole = userClient.role;
            const { generateToken } = await import("./middleware/auth");
            const jwt = generateToken({
              id: user.id,
              email: user.email,
              clientId: userClientId,
              role: clientRole,
            });

            const sessionToken = randomBytes(32).toString("hex");
            (req as any).session.authToken = jwt;
            (req as any).session.authTokenId = sessionToken;
            (req as any).session.authTokenExpiry = Date.now() + 60000;

            (req as any).session.save((err: any) => {
              if (err) {
                console.error("[Google OAuth] Error saving session:", err);
                const encodedToken = encodeURIComponent(jwt);
                return res.redirect(`${frontendUrl}/auth/callback?token=${encodedToken}`);
              }
              return res.redirect(`${frontendUrl}/auth/callback?sessionToken=${sessionToken}`);
            });
            return;
          }
        }
        
        // No valid preferred client, redirect to selection
        console.log(`[Google OAuth] User ${user.id} (${email}) has ${userClientUsers.length} clients, redirecting to selection`);
        // Store user info in session for client selection
        (req as any).session.pendingUser = {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
        };
        (req as any).session.save(() => {
          return res.redirect(`${frontendUrl}/select-client`);
        });
        return;
      }

      // Single client - proceed with normal login
      const userClient = userClientUsers[0];
      const userClientId = userClient.clientId;

      // Domain whitelist check
      const settings = await storage.getPlatformSettings(userClientId);
      if (
        settings?.domainWhitelist?.enabled &&
        settings.domainWhitelist.domains &&
        settings.domainWhitelist.domains.length > 0
      ) {
        const userDomain = email.split("@")[1]?.toLowerCase();
        const allowedDomains = settings.domainWhitelist.domains;
        if (!userDomain || !allowedDomains.includes(userDomain)) {
          return res.redirect(`${frontendUrl}/login?error=domain_not_allowed`);
        }
      }

      const clientRole = userClient?.role || (user as any).role;
      const { generateToken } = await import("./middleware/auth");
      const jwt = generateToken({
        id: user.id,
        email: user.email,
        clientId: userClientId,
        role: clientRole,
      });

      const sessionToken = randomBytes(32).toString("hex");
      (req as any).session.authToken = jwt;
      (req as any).session.authTokenId = sessionToken;
      (req as any).session.authTokenExpiry = Date.now() + 60000;

      (req as any).session.save((err: any) => {
        if (err) {
          console.error("[Google OAuth] Error saving session:", err);
          const encodedToken = encodeURIComponent(jwt);
          return res.redirect(`${frontendUrl}/auth/callback?token=${encodedToken}`);
        }
        return res.redirect(`${frontendUrl}/auth/callback?sessionToken=${sessionToken}`);
      });
    } catch (error: any) {
      console.error("[Routes] Error in Google OAuth callback:", error);
      console.error("[Routes] Error stack:", error?.stack);
      res.redirect(`${frontendUrl}/login?error=server_error`);
    }
  });

  // Get user's available clients (for client selection page)
  app.get("/api/auth/clients", async (req: any, res) => {
    try {
      const pendingUser = (req as any).session?.pendingUser;
      if (!pendingUser) {
        return res.status(401).json({ error: "No pending user session" });
      }

      const userClientUsers = await storage.getClientUsersForUser(pendingUser.id);
      
      // Security: Filter out dev-client for non-super-admin users
      const isSuperAdmin = await storage.isSuperAdmin(pendingUser.id);
      const devClientId = process.env.DEV_CLIENT_ID || "dev-client-id";
      const filteredClientUsers = isSuperAdmin 
        ? userClientUsers 
        : userClientUsers.filter(cu => cu.clientId !== devClientId);
      
      // Fetch client details for each client
      const clientsWithDetails = await Promise.all(
        filteredClientUsers.map(async (cu) => {
          const client = await storage.getClient(cu.clientId);
          return {
            id: cu.clientId,
            name: client?.name || "Unknown Client",
            role: cu.role,
          };
        })
      );

      res.json({ clients: clientsWithDetails });
    } catch (error: any) {
      console.error("[Routes] Error fetching user clients:", error);
      res.status(500).json({ error: "Failed to fetch clients", details: error.message });
    }
  });

  // Switch client - generates new JWT with selected client
  // Supports both pending users (from selection page) and authenticated users (from UI switcher)
  app.post("/api/auth/switch-client", async (req: any, res, next) => {
    try {
      const pendingUser = (req as any).session?.pendingUser;
      
      // If no pending user, try to authenticate
      if (!pendingUser) {
        const { authenticateToken } = await import("./middleware/auth");
        return authenticateToken(req, res, async () => {
          const authenticatedUser = (req as any).user;
          if (!authenticatedUser) {
            return res.status(401).json({ error: "Not authenticated" });
          }
          
          const { clientId } = req.body;
          if (!clientId) {
            return res.status(400).json({ error: "clientId is required" });
          }

          // Verify user belongs to this client
          const userClientUsers = await storage.getClientUsersForUser(authenticatedUser.id);
          const selectedClient = userClientUsers.find(cu => cu.clientId === clientId);
          
          if (!selectedClient) {
            return res.status(403).json({ error: "User does not belong to this client" });
          }

          // Get user details for domain whitelist check
          const userDetails = await storage.getUser(authenticatedUser.id);
          if (userDetails) {
            const settings = await storage.getPlatformSettings(clientId);
            if (
              settings?.domainWhitelist?.enabled &&
              settings.domainWhitelist.domains &&
              settings.domainWhitelist.domains.length > 0
            ) {
              const userDomain = userDetails.email.split("@")[1]?.toLowerCase();
              const allowedDomains = settings.domainWhitelist.domains;
              if (!userDomain || !allowedDomains.includes(userDomain)) {
                return res.status(403).json({ error: "Your email domain is not authorized for this client" });
              }
            }
          }

          // Generate new JWT with selected client
          const { generateToken } = await import("./middleware/auth");
          const jwt = generateToken({
            id: authenticatedUser.id,
            email: authenticatedUser.email,
            clientId: clientId,
            role: selectedClient.role,
          });

          res.json({ 
            token: jwt,
            clientId: clientId,
            role: selectedClient.role,
          });
        });
      }
      
      // Handle pending user (from selection page)
      const userId = pendingUser.id;
      const userEmail = pendingUser.email;

      const { clientId } = req.body;
      if (!clientId) {
        return res.status(400).json({ error: "clientId is required" });
      }

      // Verify user belongs to this client
      const userClientUsers = await storage.getClientUsersForUser(userId);
      const selectedClient = userClientUsers.find(cu => cu.clientId === clientId);
      
      if (!selectedClient) {
        return res.status(403).json({ error: "User does not belong to this client" });
      }

      // Get client details for domain whitelist check
      const settings = await storage.getPlatformSettings(clientId);
      if (
        settings?.domainWhitelist?.enabled &&
        settings.domainWhitelist.domains &&
        settings.domainWhitelist.domains.length > 0
      ) {
        const userDomain = userEmail.split("@")[1]?.toLowerCase();
        const allowedDomains = settings.domainWhitelist.domains;
        if (!userDomain || !allowedDomains.includes(userDomain)) {
          return res.status(403).json({ error: "Your email domain is not authorized for this client" });
        }
      }

      // Generate JWT with selected client
      const { generateToken } = await import("./middleware/auth");
      const jwt = generateToken({
        id: userId,
        email: userEmail,
        clientId: clientId,
        role: selectedClient.role,
      });

      // If pending user, clear from session and create session token
      if (pendingUser) {
        delete (req as any).session.pendingUser;
        const sessionToken = randomBytes(32).toString("hex");
        (req as any).session.authToken = jwt;
        (req as any).session.authTokenId = sessionToken;
        (req as any).session.authTokenExpiry = Date.now() + 60000;

        (req as any).session.save((err: any) => {
          if (err) {
            console.error("[Routes] Error saving session:", err);
            return res.status(500).json({ error: "Failed to save session" });
          }
          res.json({ token: jwt, sessionToken });
        });
      } else {
        // Authenticated user - just return new token
        res.json({ 
          token: jwt,
          clientId: clientId,
          role: selectedClient.role,
        });
      }
    } catch (error: any) {
      console.error("[Routes] Error switching client:", error);
      res.status(500).json({ error: "Failed to switch client", details: error.message });
    }
  });

  // Token retrieval endpoint - fetches JWT token from session using session token ID
  // This is called by the frontend after redirect from post-login handler
  app.get("/api/auth/token", async (req: any, res) => {
    console.log("[Google OAuth] /api/auth/token route hit");
    try {
      const sessionToken = req.query.sessionToken as string;
      
      if (!sessionToken) {
        console.error("[Google OAuth] Token endpoint called without sessionToken");
        return res.status(400).json({ error: "sessionToken parameter required" });
      }

      console.log("[Google OAuth] Token retrieval request, sessionToken:", sessionToken.substring(0, 16) + "...");
      console.log("[Google OAuth] Session exists:", !!req.session);
      console.log("[Google OAuth] Session authTokenId:", req.session?.authTokenId ? req.session.authTokenId.substring(0, 16) + "..." : "missing");
      console.log("[Google OAuth] Session authToken:", req.session?.authToken ? "exists" : "missing");

      // Check if session token matches
      if (!req.session?.authTokenId || req.session.authTokenId !== sessionToken) {
        console.error("[Google OAuth] Session token mismatch or missing");
        return res.status(404).json({ error: "Token not found or expired" });
      }

      // Check if token has expired (1 minute expiry)
      const expiry = req.session.authTokenExpiry;
      if (expiry && Date.now() > expiry) {
        console.error("[Google OAuth] Session token expired");
        delete req.session.authToken;
        delete req.session.authTokenId;
        delete req.session.authTokenExpiry;
        return res.status(410).json({ error: "Token expired" });
      }

      // Retrieve token from session
      const token = req.session.authToken;
      if (!token) {
        console.error("[Google OAuth] Token not found in session");
        return res.status(404).json({ error: "Token not found" });
      }

      console.log("[Google OAuth] Token retrieved successfully, length:", token.length);

      // Clear session data after retrieval (one-time use)
      delete req.session.authToken;
      delete req.session.authTokenId;
      delete req.session.authTokenExpiry;

      req.session.save((err: any) => {
        if (err) {
          console.error("[Google OAuth] Error saving session after token retrieval:", err);
        }
      });

      // Return token to frontend
      res.json({ token });
    } catch (error: any) {
      console.error("[Google OAuth] Error in token retrieval endpoint:", error);
      console.error("[Google OAuth] Error stack:", error?.stack);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Logout route - Simple logout - just clear session
  app.post("/api/auth/logout", (req: any, res) => {
    console.log("[Google OAuth] /api/auth/logout route hit");
    req.session.destroy((err: any) => {
      if (err) {
        console.error("[Google OAuth] Logout error:", err);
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

      // Check credit balance before allowing submission
      const blocks = await storage.getBlocks(assessment.id);
      const { calculateSubmissionCost, checkCreditBalance, deductCredits } = await import("./services/creditService.js");
      
      const requiredCredits = await calculateSubmissionCost(assessment, blocks);
      const { hasEnough, currentBalance } = await checkCreditBalance(assessment.clientId, requiredCredits);
      
      if (!hasEnough) {
        console.log("[Routes] Insufficient credits:", {
          required: requiredCredits,
          current: currentBalance,
          clientId: assessment.clientId,
        });
        return res.status(402).json({
          error: "Insufficient credits",
          message: `This assessment requires ${requiredCredits} credits, but you only have ${currentBalance} credits remaining.`,
          required: requiredCredits,
          current: currentBalance,
        });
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

              // Transcribe audio/video for AI-reviewable block types
              // Skip transcription for video responses when video analysis is enabled (to avoid confusion)
              const isAIReviewableBlockType =
                block.type === "free_text" ||
                block.type === "coding_block" ||
                block.type === "latex_block" ||
                block.type === "video_response" ||
                block.type === "audio_response";
              const shouldTranscribe = isAIReviewableBlockType &&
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
            } else if (
              block.type === "free_text" ||
              block.type === "coding_block" ||
              block.type === "latex_block" ||
              block.type === "video_response" ||
              block.type === "audio_response"
            ) {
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

      // Deduct credits after successful submission
      try {
        await deductCredits(
          assessment.clientId,
          requiredCredits,
          "assessment_submission",
          submission.id,
          `Assessment submission: ${assessment.name}`
        );
        console.log("[Routes] Credits deducted:", {
          clientId: assessment.clientId,
          amount: requiredCredits,
          submissionId: submission.id,
        });
      } catch (creditError: any) {
        // Log error but don't fail submission - credits were already checked
        console.error("[Routes] Error deducting credits (submission already created):", creditError);
        // Note: In production, you might want to handle this differently (e.g., queue for retry)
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

      res.json({ success: true, submissionId: submission.id, creditsDeducted: requiredCredits });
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

  // Get assessments list with metadata (for dashboard)
  adminRouter.get("/assessments/list", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      if (!clientId) {
        return res.status(400).json({ error: "Client ID is required" });
      }
      const assessments = await storage.getAssessmentsWithMetadata(clientId);
      res.json(assessments);
    } catch (error: any) {
      console.error("[Routes] Error fetching assessments list:", error);
      console.error("[Routes] Error stack:", error?.stack);
      res.status(500).json({ 
        error: "Failed to fetch assessments list",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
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
      const globalSettings = await storage.getGlobalPlatformSettings();
      const aiBuilderModel = globalSettings?.llmConfig?.aiBuilderModel;
      
      if (!aiBuilderModel) {
        return res.status(400).json({ 
          error: "AI Builder model not configured. Please contact your administrator to configure it in Platform Settings." 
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
        // Avoid returning large inline base64 payloads that can exceed response limits
        // and cause HTTP 500/empty-body errors in production.
        const sanitizedResponses = responses.map((response: any) => {
          const responseData = response?.responseData;
          if (!responseData || typeof responseData !== "object") {
            return response;
          }

          const safeResponseData = { ...(responseData as Record<string, any>) };
          delete safeResponseData.mediaDataUrl;
          delete safeResponseData.fileDataUrl;

          return {
            ...response,
            responseData: safeResponseData,
          };
        });

        const responseData = {
          ...submission,
          responses: sanitizedResponses,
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
      // Global LLM config (API keys + model selections) is stored in platform_settings_global
      let globalSettings = await storage.getGlobalPlatformSettings();
      if (!globalSettings) {
        globalSettings = await storage.upsertGlobalPlatformSettings({
          llmConfig: {
            openai: { enabled: false, model: "gpt-4" },
            googleGemini: { enabled: false, model: "gemini-pro" },
            openRouter: { enabled: false, defaultModel: "openai/gpt-4" },
            visionModel: "",
            aiBuilderModel: "",
          },
        });
      }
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
            // NOTE: llmConfig is global (platform_settings_global), not client-scoped.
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
        const { llmConfig: _ignoredClientLlmConfig, ...rest } = defaultSettings;
        const safeLlmConfig = (globalSettings?.llmConfig && typeof globalSettings.llmConfig === 'object') ? {
          openai: {
            enabled: globalSettings.llmConfig.openai?.enabled || false,
            model: globalSettings.llmConfig.openai?.model || "gpt-4",
            hasApiKey: !!(globalSettings.llmConfig.openai?.apiKey && globalSettings.llmConfig.openai.apiKey.length > 0),
          },
          googleGemini: {
            enabled: globalSettings.llmConfig.googleGemini?.enabled || false,
            model: globalSettings.llmConfig.googleGemini?.model || "gemini-pro",
            hasApiKey: !!(globalSettings.llmConfig.googleGemini?.apiKey && globalSettings.llmConfig.googleGemini.apiKey.length > 0),
          },
          openRouter: {
            enabled: globalSettings.llmConfig.openRouter?.enabled || false,
            defaultModel: globalSettings.llmConfig.openRouter?.defaultModel || "openai/gpt-4",
            hasApiKey: !!(globalSettings.llmConfig.openRouter?.apiKey && globalSettings.llmConfig.openRouter.apiKey.length > 0),
          },
          visionModel: globalSettings.llmConfig.visionModel || "",
          aiBuilderModel: globalSettings.llmConfig.aiBuilderModel || "",
        } : {
          openai: { enabled: false, model: "gpt-4", hasApiKey: false },
          googleGemini: { enabled: false, model: "gemini-pro", hasApiKey: false },
          openRouter: { enabled: false, defaultModel: "openai/gpt-4", hasApiKey: false },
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
      const { llmConfig: _ignoredClientLlmConfig, ...rest } = settings;
      const safeLlmConfig = (globalSettings?.llmConfig && typeof globalSettings.llmConfig === 'object') ? {
        openai: {
          enabled: globalSettings.llmConfig.openai?.enabled || false,
          model: globalSettings.llmConfig.openai?.model || "gpt-4",
          hasApiKey: !!(globalSettings.llmConfig.openai?.apiKey && globalSettings.llmConfig.openai.apiKey.length > 0),
        },
        googleGemini: {
          enabled: globalSettings.llmConfig.googleGemini?.enabled || false,
          model: globalSettings.llmConfig.googleGemini?.model || "gemini-pro",
          hasApiKey: !!(globalSettings.llmConfig.googleGemini?.apiKey && globalSettings.llmConfig.googleGemini.apiKey.length > 0),
        },
        openRouter: {
          enabled: globalSettings.llmConfig.openRouter?.enabled || false,
          defaultModel: globalSettings.llmConfig.openRouter?.defaultModel || "openai/gpt-4",
          hasApiKey: !!(globalSettings.llmConfig.openRouter?.apiKey && globalSettings.llmConfig.openRouter.apiKey.length > 0),
        },
        visionModel: globalSettings.llmConfig.visionModel || "",
        aiBuilderModel: globalSettings.llmConfig.aiBuilderModel || "",
      } : {
        openai: { enabled: false, model: "gpt-4", hasApiKey: false },
        googleGemini: { enabled: false, model: "gemini-pro", hasApiKey: false },
        openRouter: { enabled: false, defaultModel: "openai/gpt-4", hasApiKey: false },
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

  // Helper function to check if llmConfig contains meaningful changes
  function hasLlmConfigChanges(llmConfig: any): boolean {
    if (!llmConfig) return false;
    // Check if any provider has actual changes (API keys, enabled flags, or model selections)
    return !!(llmConfig.openai?.apiKey || llmConfig.openai?.enabled !== undefined ||
             llmConfig.googleGemini?.apiKey || llmConfig.googleGemini?.enabled !== undefined ||
             llmConfig.openRouter?.apiKey || llmConfig.openRouter?.enabled !== undefined ||
             llmConfig.visionModel || llmConfig.aiBuilderModel);
  }

  adminRouter.put("/platform-settings", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const userId = req.user.id;
      const { llmConfig, domainWhitelist, videoRecordingResolution, language, systemPrompts, ...otherSettings } = req.body;
      
      // Backend validation: Only super admins can modify llmConfig (if it contains meaningful changes)
      if (hasLlmConfigChanges(llmConfig)) {
        const isSuperAdmin = await storage.isSuperAdmin(userId);
        if (!isSuperAdmin) {
          return res.status(403).json({ 
            error: "Only super admins can configure API keys and AI models" 
          });
        }
      }
      
      // Backend validation: Only super admins can modify videoRecordingResolution
      if (videoRecordingResolution !== undefined) {
        const isSuperAdmin = await storage.isSuperAdmin(userId);
        if (!isSuperAdmin) {
          return res.status(403).json({ 
            error: "Only super admins can configure video recording resolution" 
          });
        }
      }
      
      // Get current settings to preserve existing encrypted keys
      const currentSettings = await storage.getPlatformSettings(clientId);
      const currentGlobalSettings = await storage.getGlobalPlatformSettings();
      const currentLlmConfig = currentGlobalSettings?.llmConfig || {};
      const normalizeIncomingApiKey = (key: unknown): string | undefined => {
        if (typeof key !== "string") return undefined;
        const trimmed = key.trim();
        return trimmed.length > 0 ? trimmed : undefined;
      };
      const nextOpenAiApiKey = normalizeIncomingApiKey(llmConfig?.openai?.apiKey);
      const nextGeminiApiKey = normalizeIncomingApiKey(llmConfig?.googleGemini?.apiKey);
      const nextOpenRouterApiKey = normalizeIncomingApiKey(llmConfig?.openRouter?.apiKey);
      
      // Encrypt API keys before storing (only if new keys are provided)
      const encryptedLlmConfig = llmConfig ? {
        openai: llmConfig.openai ? {
          enabled: nextOpenAiApiKey
            ? true
            : (llmConfig.openai.enabled ?? currentLlmConfig.openai?.enabled ?? false),
          model: llmConfig.openai.model || currentLlmConfig.openai?.model || "gpt-4",
          // Only encrypt if a new key is provided and it's not already encrypted
          apiKey: nextOpenAiApiKey
            ? (isEncrypted(nextOpenAiApiKey)
                ? (console.log("[Routes] OpenAI API key already encrypted, preserving"), nextOpenAiApiKey)
                : (console.log("[Routes] Encrypting new OpenAI API key, length:", nextOpenAiApiKey.length), encryptApiKey(nextOpenAiApiKey)))
            : (console.log("[Routes] No new OpenAI API key provided, preserving existing:", currentLlmConfig.openai?.apiKey ? "exists" : "missing"), currentLlmConfig.openai?.apiKey),
        } : currentLlmConfig.openai,
        googleGemini: llmConfig.googleGemini ? {
          enabled: nextGeminiApiKey
            ? true
            : (llmConfig.googleGemini.enabled ?? currentLlmConfig.googleGemini?.enabled ?? false),
          model: llmConfig.googleGemini.model || currentLlmConfig.googleGemini?.model || "gemini-pro",
          apiKey: nextGeminiApiKey
            ? (isEncrypted(nextGeminiApiKey)
                ? nextGeminiApiKey
                : encryptApiKey(nextGeminiApiKey))
            : currentLlmConfig.googleGemini?.apiKey,
        } : currentLlmConfig.googleGemini,
        openRouter: llmConfig.openRouter ? {
          enabled: nextOpenRouterApiKey
            ? true
            : (llmConfig.openRouter.enabled ?? currentLlmConfig.openRouter?.enabled ?? false),
          defaultModel: llmConfig.openRouter.defaultModel || currentLlmConfig.openRouter?.defaultModel || "openai/gpt-4",
          apiKey: nextOpenRouterApiKey
            ? (isEncrypted(nextOpenRouterApiKey)
                ? nextOpenRouterApiKey
                : encryptApiKey(nextOpenRouterApiKey))
            : currentLlmConfig.openRouter?.apiKey,
        } : currentLlmConfig.openRouter,
        visionModel:
          typeof llmConfig.visionModel === "string" && llmConfig.visionModel.trim().length > 0
            ? llmConfig.visionModel.trim()
            : currentLlmConfig.visionModel,
        aiBuilderModel:
          typeof llmConfig.aiBuilderModel === "string" && llmConfig.aiBuilderModel.trim().length > 0
            ? llmConfig.aiBuilderModel.trim()
            : currentLlmConfig.aiBuilderModel,
      } : currentLlmConfig;
      
      // Build settings object, only include language if it's provided
      // Note: We don't include language by default to avoid errors if the column doesn't exist in production yet
      const settingsToSave: any = {
        ...otherSettings,
        domainWhitelist: domainWhitelist || { enabled: false, domains: [] },
        systemPrompts: systemPrompts !== undefined ? systemPrompts : currentSettings?.systemPrompts || {},
      };
      
      // Only include videoRecordingResolution if provided and user is super admin
      // (already validated above, but we only save it if it was provided)
      if (videoRecordingResolution !== undefined) {
        settingsToSave.videoRecordingResolution = videoRecordingResolution;
      } else {
        // Preserve existing value if not provided
        settingsToSave.videoRecordingResolution = currentSettings?.videoRecordingResolution || "480p";
      }
      
      // Only include language if it's explicitly provided in the request
      // This prevents errors if the language column doesn't exist in the database yet
      if (language !== undefined && language !== null) {
        settingsToSave.language = language;
      }
      
      // Save client-scoped settings (no llmConfig here; that's global)
      const settings = await storage.upsertPlatformSettings(clientId, settingsToSave);
      
      // Save global llmConfig if provided (super admin only)
      if (llmConfig) {
        await storage.upsertGlobalPlatformSettings({
          llmConfig: encryptedLlmConfig,
        });
      }
      
      // Return safe version (without API keys) - llmConfig comes from global settings
      const globalSettings = await storage.getGlobalPlatformSettings();
      const returnedLlmConfig = globalSettings?.llmConfig || {};

      // Return safe version (without API keys)
      const { llmConfig: _ignoredClientLlmConfig, ...rest } = settings;
      const safeLlmConfig = returnedLlmConfig ? {
        openai: {
          enabled: returnedLlmConfig.openai?.enabled || false,
          model: returnedLlmConfig.openai?.model || "gpt-4",
          hasApiKey: !!(returnedLlmConfig.openai?.apiKey && returnedLlmConfig.openai.apiKey.length > 0),
        },
        googleGemini: {
          enabled: returnedLlmConfig.googleGemini?.enabled || false,
          model: returnedLlmConfig.googleGemini?.model || "gemini-pro",
          hasApiKey: !!(returnedLlmConfig.googleGemini?.apiKey && returnedLlmConfig.googleGemini.apiKey.length > 0),
        },
        openRouter: {
          enabled: returnedLlmConfig.openRouter?.enabled || false,
          defaultModel: returnedLlmConfig.openRouter?.defaultModel || "openai/gpt-4",
          hasApiKey: !!(returnedLlmConfig.openRouter?.apiKey && returnedLlmConfig.openRouter.apiKey.length > 0),
        },
        visionModel: returnedLlmConfig.visionModel || "",
        aiBuilderModel: returnedLlmConfig.aiBuilderModel || "",
      } : {
        openai: { enabled: false, model: "gpt-4", hasApiKey: false },
        googleGemini: { enabled: false, model: "gemini-pro", hasApiKey: false },
        openRouter: { enabled: false, defaultModel: "openai/gpt-4", hasApiKey: false },
        visionModel: "",
        aiBuilderModel: "",
      };
      
      res.json({ 
        ...rest, 
        llmConfig: safeLlmConfig,
        domainWhitelist: settings.domainWhitelist || { enabled: false, domains: [] },
        videoRecordingResolution: settings.videoRecordingResolution || "480p",
        language: settings.language || "en", // Add language field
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
      
      // Get all clients the user belongs to
      const userClients = await storage.getClientUsersForUser(user.id);
      
      // Fetch client details for each client
      const clientsWithDetails = await Promise.all(
        userClients.map(async (cu) => {
          const client = await storage.getClient(cu.clientId);
          return {
            id: cu.clientId,
            name: client?.name || "Unknown Client",
            role: cu.role,
          };
        })
      );
      
      // If JWT token's clientId doesn't match any of the user's clients, use the first one
      // This handles the case where a user was added to a new client but hasn't logged out/in yet
      let effectiveClientId = user.clientId;
      let effectiveClientRole = user.role;
      
      if (userClients.length > 0) {
        const matchingClient = userClients.find(cu => cu.clientId === user.clientId);
        if (matchingClient) {
          effectiveClientRole = matchingClient.role;
        } else {
          // JWT token has a clientId that user no longer belongs to, use first client
          effectiveClientId = userClients[0].clientId;
          effectiveClientRole = userClients[0].role;
        }
      }
      
      const isSuperAdmin = await storage.isSuperAdmin(userDetails.id);
      
      res.json({
        id: userDetails.id,
        email: userDetails.email,
        clientId: effectiveClientId,
        role: userDetails.role,
        clientRole: effectiveClientRole,
        firstName: userDetails.firstName,
        lastName: userDetails.lastName,
        isSuperAdmin,
        availableClients: clientsWithDetails.length > 1 ? clientsWithDetails : undefined, // Only include if multiple clients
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
      const userRole = req.user.role;
      
      // Only admin and owner can add users
      if (userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ 
          error: "Only users with Admin or Owner permissions can add users to the client account" 
        });
      }
      
      const { email, role, firstName, lastName, password } = req.body;

      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }

      // Security: Prevent creating super-admin users when adding to a client
      // Super admins are platform-level users and should not be tied to specific clients
      // They should be created through a separate platform-level user management interface
      if (role === "super-admin") {
        return res.status(400).json({ 
          error: "Cannot create super-admin users when adding to a client. Super admins are platform-level users and should be created through the platform user management interface, not by adding them to specific clients." 
        });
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
        isSuperAdmin: false, // Never set isSuperAdmin when creating client users
      });

      // Add user to client with the specified role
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
      const userRole = req.user.role;
      const userId = req.params.id;
      
      // Only admin and owner can update users
      if (userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ 
          error: "Only users with Admin or Owner permissions can update users" 
        });
      }
      
      const { role, firstName, lastName, active, password } = req.body;

      // Security: Prevent setting "super-admin" as a client role
      // Super admins are platform-level users and should not be tied to specific clients
      if (role === "super-admin") {
        return res.status(400).json({ 
          error: "Cannot assign super-admin role to client users. Super admins are platform-level users and should be managed through the platform user management interface, not by updating their client role." 
        });
      }

      // Security: Only super admins can remove super admin status
      if (role) {
        const existingUser = await storage.getUser(userId);
        if (existingUser?.isSuperAdmin) {
          const currentUserIsSuperAdmin = await storage.isSuperAdmin(req.user.id);
          if (!currentUserIsSuperAdmin) {
            return res.status(403).json({ error: "Only super admins can remove super admin status" });
          }
          // If removing super admin status, unset the flag
          // Note: This should rarely happen, but we allow it for super admins
          const updateData: any = { isSuperAdmin: false };
          await storage.updateUser(userId, updateData);
        }
      }

      const updateData: any = {};
      if (firstName !== undefined) updateData.firstName = firstName;
      if (lastName !== undefined) updateData.lastName = lastName;
      if (active !== undefined) updateData.active = active;
      if (password) {
        updateData.password = await bcrypt.hash(password, 10);
      }

      const user = await storage.updateUser(userId, updateData);

      // Update client role if provided (but not super-admin, which is already rejected above)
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
      const userRole = req.user.role;
      const userId = req.params.id;
      
      // Only admin and owner can remove users
      if (userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ 
          error: "Only users with Admin or Owner permissions can remove users from the client account" 
        });
      }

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
      const userRole = req.user.role;
      const userId = req.user.userId;
      
      // Only admin and owner can send invites
      if (userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ 
          error: "Only users with Admin or Owner permissions can send user invites" 
        });
      }
      
      const { email, role } = req.body;

      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }

      // Security: Only super admins can create invites with "super-admin" role
      if (role === "super-admin") {
        const currentUserIsSuperAdmin = await storage.isSuperAdmin(req.user.id);
        if (!currentUserIsSuperAdmin) {
          return res.status(403).json({ error: "Only super admins can create super admin invites" });
        }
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
      const inviteBaseUrl = process.env.FRONTEND_URL || process.env.APP_BASE_URL;
      if (!inviteBaseUrl) {
        console.error("[User Invite] ❌ FRONTEND_URL or APP_BASE_URL not set - cannot generate invite URL");
        throw new Error("FRONTEND_URL or APP_BASE_URL must be set to generate invite URLs");
      }
      console.log(`[User Invite] Invite URL: ${inviteBaseUrl}/accept-invite/${token}`);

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
      const userRole = req.user.role;
      
      // Only admin and owner can cancel invites
      if (userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ 
          error: "Only users with Admin or Owner permissions can cancel user invites" 
        });
      }
      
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

  // Client Credits (for regular clients to view their balance)
  adminRouter.get("/credits", async (req: any, res) => {
    try {
      const clientId = req.user.clientId;
      const credits = await storage.getClientCredits(clientId);
      const transactions = await storage.getCreditTransactions(clientId, 10); // Last 10 transactions
      res.json({
        credits: credits || { balance: 0, lastRefillAt: null, nextRefillAt: null },
        recentTransactions: transactions,
      });
    } catch (error: any) {
      console.error("[Routes] Error fetching client credits:", error);
      res.status(500).json({ 
        error: "Failed to fetch credits",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // Credit costs (read-only for regular users to calculate assessment costs)
  adminRouter.get("/credit-costs", async (req: any, res) => {
    try {
      const blockCosts = await storage.getBlockCreditCosts();
      const proctoringCosts = await storage.getProctoringCreditCosts();
      res.json({ blocks: blockCosts, proctoring: proctoringCosts });
    } catch (error: any) {
      console.error("[Routes] Error fetching credit costs:", error);
      res.status(500).json({ 
        error: "Failed to fetch credit costs",
        details: process.env.NODE_ENV === "development" ? error?.message : undefined
      });
    }
  });

  // =============================================================================
  // ANALYTICS ROUTES (Client-Level)
  // =============================================================================

  // Client usage summary (current month)
  adminRouter.get("/analytics/summary", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      const clientId = req.user.clientId;
      const userRole = req.user.role || "viewer";

      // Check access: editor, admin, or owner only
      if (userRole !== "editor" && userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ error: "Access denied. Editor, admin, or owner role required." });
      }

      const result = await db.execute(sql`
        SELECT * FROM client_usage_summary WHERE client_id = ${clientId}
      `);

      res.json(result.rows[0] || null);
    } catch (error: any) {
      console.error("[Routes] Error fetching analytics summary:", error);
      res.status(500).json({ 
        error: "Failed to fetch analytics summary",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
      });
    }
  });

  // Client usage trends (last 30 days)
  adminRouter.get("/analytics/trends", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      const clientId = req.user.clientId;
      const userRole = req.user.role || "viewer";

      // Check access: editor, admin, or owner only
      if (userRole !== "editor" && userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ error: "Access denied. Editor, admin, or owner role required." });
      }

      const result = await db.execute(sql`
        SELECT * FROM client_usage_trends
        WHERE client_id = ${clientId}
        ORDER BY metric_date DESC
      `);

      res.json(result.rows);
    } catch (error: any) {
      console.error("[Routes] Error fetching analytics trends:", error);
      res.status(500).json({ 
        error: "Failed to fetch analytics trends",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
      });
    }
  });

  // Client assessment performance
  adminRouter.get("/analytics/assessments", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      const clientId = req.user.clientId;
      const userRole = req.user.role || "viewer";

      // Check access: editor, admin, or owner only
      if (userRole !== "editor" && userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ error: "Access denied. Editor, admin, or owner role required." });
      }

      const result = await db.execute(sql`
        SELECT * FROM client_assessment_performance
        WHERE client_id = ${clientId}
        ORDER BY submission_count DESC
      `);

      res.json(result.rows);
    } catch (error: any) {
      console.error("[Routes] Error fetching assessment performance:", error);
      res.status(500).json({ 
        error: "Failed to fetch assessment performance",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
      });
    }
  });

  // Export assessment results
  adminRouter.get("/analytics/export", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      const clientId = req.user.clientId;
      const userRole = req.user.role || "viewer";

      // Check access: editor, admin, or owner only
      if (userRole !== "editor" && userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ error: "Access denied. Editor, admin, or owner role required." });
      }

      const dateFrom = req.query.dateFrom || null;
      const dateTo = req.query.dateTo || null;
      const assessmentId = req.query.assessmentId || null;
      const status = req.query.status || null;
      const limit = parseInt(req.query.limit as string) || 100;
      const offset = parseInt(req.query.offset as string) || 0;
      const orderBy = req.query.orderBy || "created_at";
      const orderDir = req.query.orderDir || "DESC";

      const result = await db.execute(sql`
        SELECT * FROM export_client_assessment_results(
          ${clientId},
          ${dateFrom}::DATE,
          ${dateTo}::DATE,
          ${assessmentId},
          ${status},
          ${limit}::INTEGER,
          ${offset}::INTEGER,
          ${orderBy}::TEXT,
          ${orderDir}::TEXT
        )
      `);

      // Get total count for pagination
      const countResult = await db.execute(sql`
        SELECT get_export_count(
          ${clientId},
          ${dateFrom}::DATE,
          ${dateTo}::DATE,
          ${assessmentId},
          ${status}
        ) AS total_count
      `);

      res.json({
        data: result.rows,
        total: parseInt(String(countResult.rows[0]?.total_count || "0"), 10),
        limit,
        offset
      });
    } catch (error: any) {
      console.error("[Routes] Error exporting assessment results:", error);
      res.status(500).json({ 
        error: "Failed to export assessment results",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
      });
    }
  });

  // Check if analytics need refresh
  adminRouter.get("/analytics/check-refresh", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      const clientId = req.user.clientId;
      const userRole = req.user.role || "viewer";

      // Check access: editor, admin, or owner only
      if (userRole !== "editor" && userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ error: "Access denied. Editor, admin, or owner role required." });
      }

      const result = await db.execute(sql`
        SELECT * FROM check_analytics_staleness(${clientId})
      `);

      res.json(result.rows[0] || { needs_refresh: true, last_refresh: null });
    } catch (error: any) {
      console.error("[Routes] Error checking analytics refresh:", error);
      res.status(500).json({ 
        error: "Failed to check analytics refresh",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
      });
    }
  });

  // Trigger analytics refresh (async, non-blocking)
  adminRouter.post("/analytics/refresh", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      const clientId = req.user.clientId;
      const userRole = req.user.role || "viewer";

      // Check access: editor, admin, or owner only
      if (userRole !== "editor" && userRole !== "admin" && userRole !== "owner") {
        return res.status(403).json({ error: "Access denied. Editor, admin, or owner role required." });
      }

      // Trigger refresh asynchronously (don't wait for completion)
      db.execute(sql`SELECT refresh_client_analytics(${clientId})`).catch((err) => {
        console.error("[Routes] Error refreshing analytics (async):", err);
      });

      res.json({ message: "Analytics refresh started", clientId });
    } catch (error: any) {
      console.error("[Routes] Error triggering analytics refresh:", error);
      res.status(500).json({ 
        error: "Failed to trigger analytics refresh",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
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

  // =============================================================================
  // SUPER ADMIN ROUTES (Protected - Super Admin Only)
  // =============================================================================

  // Import super admin middleware
  const { requireSuperAdmin } = await import("./middleware/superAdmin.js");

  const superAdminRouter = Router();
  superAdminRouter.use(authenticateToken as any as (req: any, res: any, next: any) => void);
  superAdminRouter.use(requireSuperAdmin as any as (req: any, res: any, next: any) => void);

  // Clients management
  superAdminRouter.get("/clients", async (req: any, res) => {
    try {
      const allClients = await storage.getAllClients();
      // Enrich with subscription and credit info
      const clientsWithDetails = await Promise.all(
        allClients.map(async (client) => {
          const subscription = client.subscriptionId
            ? await storage.getSubscriptionByClientId(client.id)
            : null;
          const plan = subscription
            ? await storage.getSubscriptionPlan(subscription.planId)
            : null;
          const credits = await storage.getClientCredits(client.id);
          return {
            ...client,
            subscription: subscription ? { ...subscription, plan } : null,
            credits: credits || { balance: 0, lastRefillAt: null, nextRefillAt: null },
          };
        })
      );
      res.json(clientsWithDetails);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching clients:", error);
      res.status(500).json({ error: "Failed to fetch clients", details: error.message });
    }
  });

  superAdminRouter.post("/clients", async (req: any, res) => {
    try {
      const { name, description } = req.body;
      const client = await storage.createClient({
        name,
        description: description || null,
        active: true,
      });
      
      // Copy LLM config from a super admin's client to the new client
      try {
        // Find a super admin user and get their client's LLM config
        const allClients = await storage.getAllClients();
        let llmConfigToCopy: PlatformSettings['llmConfig'] | null = null;
        
        // Look for a client that has LLM config configured
        for (const existingClient of allClients) {
          if (existingClient.id === client.id) continue; // Skip the newly created client
          
          const settings = await storage.getPlatformSettings(existingClient.id);
          if (settings?.llmConfig) {
            // Check if this client has any API keys or models configured
            const hasConfig = 
              settings.llmConfig.openai?.apiKey ||
              settings.llmConfig.googleGemini?.apiKey ||
              settings.llmConfig.openRouter?.apiKey ||
              settings.llmConfig.visionModel ||
              settings.llmConfig.aiBuilderModel;
            
            if (hasConfig) {
              llmConfigToCopy = settings.llmConfig;
              console.log(`[SuperAdmin] Found LLM config in client ${existingClient.id}, copying to new client ${client.id}`);
              break;
            }
          }
        }
        
        // If we found LLM config, copy it to the new client
        if (llmConfigToCopy) {
          await storage.upsertPlatformSettings(client.id, {
            llmConfig: llmConfigToCopy,
          });
          console.log(`[SuperAdmin] Successfully copied LLM config to new client ${client.id}`);
        } else {
          console.log(`[SuperAdmin] No LLM config found to copy to new client ${client.id}`);
        }
      } catch (copyError: any) {
        // Log error but don't fail the client creation
        console.error("[SuperAdmin] Error copying LLM config to new client:", copyError);
      }
      
      res.json(client);
    } catch (error: any) {
      console.error("[SuperAdmin] Error creating client:", error);
      res.status(500).json({ error: "Failed to create client", details: error.message });
    }
  });

  superAdminRouter.put("/clients/:id", async (req: any, res) => {
    try {
      const { name, description, active } = req.body;
      const client = await storage.getClient(req.params.id);
      if (!client) {
        return res.status(404).json({ error: "Client not found" });
      }
      const updated = await storage.updateClient(req.params.id, {
        name,
        description,
        active,
      });
      res.json(updated);
    } catch (error: any) {
      console.error("[SuperAdmin] Error updating client:", error);
      res.status(500).json({ error: "Failed to update client", details: error.message });
    }
  });

  superAdminRouter.delete("/clients/:id", async (req: any, res) => {
    try {
      const client = await storage.getClient(req.params.id);
      if (!client) {
        return res.status(404).json({ error: "Client not found" });
      }
      
      await storage.deleteClient(req.params.id);
      
      console.log(`[SuperAdmin] Deleted client ${req.params.id} (${client.name})`);
      
      res.json({
        success: true,
        message: `Client "${client.name}" has been deleted successfully`,
        deletedClient: {
          id: client.id,
          name: client.name,
        },
      });
    } catch (error: any) {
      console.error("[SuperAdmin] Error deleting client:", error);
      res.status(500).json({ error: "Failed to delete client", details: error.message });
    }
  });

  // Client users management
  superAdminRouter.get("/clients/:id/users", async (req: any, res) => {
    try {
      const clientUsers = await storage.getClientUsers(req.params.id);
      res.json(clientUsers);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching client users:", error);
      res.status(500).json({ error: "Failed to fetch client users", details: error.message });
    }
  });

  // Diagnostic endpoint to check user status
  superAdminRouter.get("/users/diagnose", async (req: any, res) => {
    try {
      const email = req.query.email as string;
      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }

      const user = await storage.getUserByEmail(email);
      const userClients = user ? await storage.getClientUsersForUser(user.id) : [];
      
      // Get detailed user info including all fields
      let detailedUser = null;
      if (user) {
        detailedUser = {
          id: user.id,
          email: user.email,
          role: user.role,
          active: user.active,
          isSuperAdmin: user.isSuperAdmin,
          googleId: user.googleId,
          firstName: user.firstName,
          lastName: user.lastName,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        };
      }
      
      res.json({
        email,
        userExists: !!user,
        user: detailedUser,
        clientAssociations: userClients,
        canLogin: user && userClients.length > 0,
        issues: [
          !user && "User record does not exist in users table",
          user && userClients.length === 0 && "User exists but has no client associations",
          user && !user.active && "User account is inactive",
        ].filter(Boolean),
      });
    } catch (error: any) {
      console.error("[SuperAdmin] Error diagnosing user:", error);
      res.status(500).json({ error: "Failed to diagnose user", details: error.message });
    }
  });

  // Compare multiple users endpoint
  superAdminRouter.get("/users/compare", async (req: any, res) => {
    try {
      const emailsParam = req.query.emails as string;
      if (!emailsParam) {
        return res.status(400).json({ error: "emails parameter required (comma-separated)" });
      }

      const emails = emailsParam.split(",").map((e: string) => e.trim());
      const results = [];

      for (const email of emails) {
        const user = await storage.getUserByEmail(email);
        const userClients = user ? await storage.getClientUsersForUser(user.id) : [];
        
        results.push({
          email,
          userExists: !!user,
          user: user ? {
            id: user.id,
            email: user.email,
            role: user.role,
            active: user.active,
            isSuperAdmin: user.isSuperAdmin,
            googleId: user.googleId,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
          } : null,
          clientAssociations: userClients,
          canLogin: user && userClients.length > 0,
        });
      }

      res.json({ users: results });
    } catch (error: any) {
      console.error("[SuperAdmin] Error comparing users:", error);
      res.status(500).json({ error: "Failed to compare users", details: error.message });
    }
  });

  // Set googleId for a user (manual backfill)
  superAdminRouter.post("/users/:userId/google-id", async (req: any, res) => {
    try {
      const { userId } = req.params;
      const { googleId } = req.body;

      if (!googleId) {
        return res.status(400).json({ error: "googleId is required" });
      }

      const user = await storage.getUser(userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      // Update user with googleId
      await storage.updateUser(userId, { googleId });

      const updatedUser = await storage.getUser(userId);
      res.json({
        success: true,
        message: "Google ID updated successfully",
        user: {
          id: updatedUser!.id,
          email: updatedUser!.email,
          googleId: updatedUser!.googleId,
        },
      });
    } catch (error: any) {
      console.error("[SuperAdmin] Error setting googleId:", error);
      res.status(500).json({ error: "Failed to set googleId", details: error.message });
    }
  });

  // Get users without googleId
  superAdminRouter.get("/users/without-google-id", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      
      const result = await db.execute(sql`
        SELECT 
          u.id,
          u.email,
          u.role,
          u.active,
          u.created_at,
          COUNT(cu.id) as client_associations
        FROM users u
        LEFT JOIN client_users cu ON u.id = cu.user_id
        WHERE u.google_id IS NULL
        GROUP BY u.id, u.email, u.role, u.active, u.created_at
        ORDER BY u.created_at DESC
      `);

      const users = result.rows.map((row: any) => ({
        id: row.id,
        email: row.email,
        role: row.role,
        active: row.active,
        createdAt: row.created_at,
        clientAssociations: parseInt(row.client_associations) || 0,
      }));

      res.json({ users, count: users.length });
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching users without googleId:", error);
      res.status(500).json({ error: "Failed to fetch users", details: error.message });
    }
  });

  // Delete user completely (removes from all clients and deletes user record)
  superAdminRouter.delete("/users/by-email", async (req: any, res) => {
    try {
      const email = req.query.email as string;
      if (!email) {
        return res.status(400).json({ error: "Email parameter is required" });
      }

      const user = await storage.getUserByEmail(email);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      // Get all client associations before deleting
      const clientAssociations = await storage.getClientUsersForUser(user.id);
      const associationsInfo = clientAssociations.map(cu => ({
        clientId: cu.clientId,
        role: cu.role,
      }));

      // Remove from all clients
      for (const association of clientAssociations) {
        await storage.removeUserFromClient(association.clientId, user.id);
      }

      // Delete the user record
      await storage.deleteUser(user.id);

      console.log(`[SuperAdmin] Deleted user ${user.id} (${email}) and removed from ${clientAssociations.length} client(s)`);

      res.json({
        success: true,
        message: `User ${email} has been completely deleted`,
        deletedUser: {
          id: user.id,
          email: user.email,
        },
        removedFromClients: associationsInfo,
        note: "User can now be re-added to clients through the normal flow",
      });
    } catch (error: any) {
      console.error("[SuperAdmin] Error deleting user:", error);
      res.status(500).json({ error: "Failed to delete user", details: error.message });
    }
  });

  // Find user by email (for super admin to check if user exists globally)
  superAdminRouter.get("/users/by-email", async (req: any, res) => {
    try {
      const email = req.query.email as string;
      if (!email) {
        return res.status(400).json({ error: "Email parameter is required" });
      }

      const user = await storage.getUserByEmail(email);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      // Don't return password
      const { password: _, ...safeUser } = user;
      res.json(safeUser);
    } catch (error: any) {
      console.error("[SuperAdmin] Error finding user by email:", error);
      res.status(500).json({ error: "Failed to find user", details: error.message });
    }
  });

  // Delete user completely (removes from all clients and deletes user record)
  superAdminRouter.delete("/users/by-email", async (req: any, res) => {
    try {
      const email = req.query.email as string;
      if (!email) {
        return res.status(400).json({ error: "Email parameter is required" });
      }

      const user = await storage.getUserByEmail(email);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      // Get all client associations before deleting
      const clientAssociations = await storage.getClientUsersForUser(user.id);
      const associationsInfo = clientAssociations.map(cu => ({
        clientId: cu.clientId,
        role: cu.role,
      }));

      // Remove from all clients
      for (const association of clientAssociations) {
        await storage.removeUserFromClient(association.clientId, user.id);
      }

      // Delete the user record
      await storage.deleteUser(user.id);

      console.log(`[SuperAdmin] Deleted user ${user.id} (${email}) and removed from ${clientAssociations.length} client(s)`);

      res.json({
        success: true,
        message: `User ${email} has been completely deleted`,
        deletedUser: {
          id: user.id,
          email: user.email,
        },
        removedFromClients: associationsInfo,
        note: "User can now be re-added to clients through the normal flow",
      });
    } catch (error: any) {
      console.error("[SuperAdmin] Error deleting user:", error);
      res.status(500).json({ error: "Failed to delete user", details: error.message });
    }
  });

  // Get campaigns for a client (super admin)
  superAdminRouter.get("/clients/:id/campaigns", async (req: any, res) => {
    try {
      const campaigns = await storage.getCampaigns(req.params.id);
      res.json(campaigns);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching client campaigns:", error);
      res.status(500).json({ error: "Failed to fetch campaigns", details: error.message });
    }
  });

  // Get projects for a campaign (super admin)
  superAdminRouter.get("/clients/:clientId/campaigns/:campaignId/projects", async (req: any, res) => {
    try {
      const projects = await storage.getProjects(req.params.campaignId, req.params.clientId);
      res.json(projects);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching projects:", error);
      res.status(500).json({ error: "Failed to fetch projects", details: error.message });
    }
  });

  // Get assessments for a project (super admin)
  superAdminRouter.get("/clients/:clientId/projects/:projectId/assessments", async (req: any, res) => {
    try {
      const assessments = await storage.getAssessments(req.params.projectId, req.params.clientId);
      res.json(assessments);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching assessments:", error);
      res.status(500).json({ error: "Failed to fetch assessments", details: error.message });
    }
  });

  superAdminRouter.post("/clients/:id/users", async (req: any, res) => {
    try {
      const { userId, role } = req.body;
      
      // Security: Prevent assigning "super-admin" role when adding users to clients
      // Super admins are platform-level users and should not be tied to specific clients
      if (role === "super-admin") {
        return res.status(400).json({ 
          error: "Cannot assign super-admin role to client users. Super admins are platform-level users and should be created through the user management interface, not by adding them to specific clients." 
        });
      }
      
      // Check if user is already in the client
      const existingClientUsers = await storage.getClientUsers(req.params.id);
      const existingUser = existingClientUsers.find((cu: any) => cu.userId === userId);
      
      if (existingUser) {
        // User already exists, just update the role if different
        // Security: Prevent setting super-admin role for client users
        if (existingUser.role !== role) {
          if (role === "super-admin") {
            return res.status(400).json({ 
              error: "Cannot assign super-admin role to client users. Super admins are platform-level users." 
            });
          }
          await storage.updateClientUserRole(req.params.id, userId, role || "viewer");
        }
        const clientUsers = await storage.getClientUsers(req.params.id);
        return res.json(clientUsers);
      }
      
      // Security: If user is already a super admin, warn but allow adding them to client with regular role
      const existingUserRecord = await storage.getUser(userId);
      if (existingUserRecord?.isSuperAdmin) {
        console.log(`[SuperAdmin] Warning: Adding super admin user ${userId} to client ${req.params.id} with role ${role || "viewer"}. Super admins have platform-wide access regardless of client association.`);
      }
      
      // Security fix: If user is not a super admin and only has dev-client access,
      // remove dev-client access before adding them to the specific client.
      // This ensures regular users only have access to clients they were explicitly added to.
      const isSuperAdmin = await storage.isSuperAdmin(userId);
      if (!isSuperAdmin) {
        const userClientAssociations = await storage.getClientUsersForUser(userId);
        const devClientId = process.env.DEV_CLIENT_ID || "dev-client-id";
        
        // If user only has dev-client access, remove it
        if (userClientAssociations.length === 1 && userClientAssociations[0].clientId === devClientId) {
          console.log(`[SuperAdmin] Removing dev-client access for user ${userId} before adding to client ${req.params.id}`);
          await storage.removeUserFromClient(devClientId, userId);
        }
      }
      
      // Add new user to client
      await storage.addUserToClient(req.params.id, userId, role || "viewer");
      const clientUsers = await storage.getClientUsers(req.params.id);
      res.json(clientUsers);
    } catch (error: any) {
      console.error("[SuperAdmin] Error adding user to client:", error);
      
      // Check if it's a duplicate key error (user already exists)
      if (error.code === "23505" || error.message?.includes("duplicate") || error.message?.includes("unique")) {
        // User already exists, just return the current list
        try {
          const clientUsers = await storage.getClientUsers(req.params.id);
          return res.json(clientUsers);
        } catch (fetchError: any) {
          res.status(500).json({ error: "Failed to add user to client", details: error.message });
        }
      } else {
        res.status(500).json({ error: "Failed to add user to client", details: error.message });
      }
    }
  });

  superAdminRouter.put("/clients/:id/users/:userId", async (req: any, res) => {
    try {
      const { role } = req.body;
      await storage.updateClientUserRole(req.params.id, req.params.userId, role);
      const clientUsers = await storage.getClientUsers(req.params.id);
      res.json(clientUsers);
    } catch (error: any) {
      console.error("[SuperAdmin] Error updating client user role:", error);
      res.status(500).json({ error: "Failed to update client user role", details: error.message });
    }
  });

  superAdminRouter.delete("/clients/:id/users/:userId", async (req: any, res) => {
    try {
      await storage.removeUserFromClient(req.params.id, req.params.userId);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[SuperAdmin] Error removing user from client:", error);
      res.status(500).json({ error: "Failed to remove user from client", details: error.message });
    }
  });

  // Subscription plans management
  superAdminRouter.get("/plans", async (req: any, res) => {
    try {
      const plans = await storage.getSubscriptionPlans();
      res.json(plans);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching subscription plans:", error);
      res.status(500).json({ error: "Failed to fetch subscription plans", details: error.message });
    }
  });

  superAdminRouter.post("/plans", async (req: any, res) => {
    try {
      const { name, monthlyCredits, priceMonthly, priceYearly, active } = req.body;
      const plan = await storage.createSubscriptionPlan({
        name,
        monthlyCredits,
        priceMonthly: priceMonthly || null,
        priceYearly: priceYearly || null,
        active: active !== undefined ? active : true,
      });
      res.json(plan);
    } catch (error: any) {
      console.error("[SuperAdmin] Error creating subscription plan:", error);
      res.status(500).json({ error: "Failed to create subscription plan", details: error.message });
    }
  });

  superAdminRouter.put("/plans/:id", async (req: any, res) => {
    try {
      const { name, monthlyCredits, priceMonthly, priceYearly, active } = req.body;
      const plan = await storage.updateSubscriptionPlan(req.params.id, {
        name,
        monthlyCredits,
        priceMonthly,
        priceYearly,
        active,
      });
      res.json(plan);
    } catch (error: any) {
      console.error("[SuperAdmin] Error updating subscription plan:", error);
      res.status(500).json({ error: "Failed to update subscription plan", details: error.message });
    }
  });

  superAdminRouter.delete("/plans/:id", async (req: any, res) => {
    try {
      await storage.deleteSubscriptionPlan(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      console.error("[SuperAdmin] Error deleting subscription plan:", error);
      res.status(500).json({ error: "Failed to delete subscription plan", details: error.message });
    }
  });

  // Client subscription management
  superAdminRouter.post("/clients/:id/subscription", async (req: any, res) => {
    try {
      const { planId, billingCycle } = req.body;
      const client = await storage.getClient(req.params.id);
      if (!client) {
        return res.status(404).json({ error: "Client not found" });
      }

      // Check if subscription exists
      let subscription = await storage.getSubscriptionByClientId(req.params.id);
      const now = new Date();
      const periodEnd = new Date(now);
      periodEnd.setMonth(periodEnd.getMonth() + (billingCycle === "yearly" ? 12 : 1));

      if (subscription) {
        // Update existing subscription
        subscription = await storage.updateSubscription(subscription.id, {
          planId,
          billingCycle: billingCycle || "monthly",
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          status: "active",
        });
      } else {
        // Create new subscription
        subscription = await storage.createSubscription({
          clientId: req.params.id,
          planId,
          billingCycle: billingCycle || "monthly",
          status: "active",
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        });
        // Update client with subscription ID
        await storage.updateClient(req.params.id, { subscriptionId: subscription.id });
      }

      // Initialize or update client credits
      let clientCredits = await storage.getClientCredits(req.params.id);
      if (!clientCredits) {
        const plan = await storage.getSubscriptionPlan(planId);
        clientCredits = await storage.createClientCredits({
          clientId: req.params.id,
          balance: plan?.monthlyCredits || 0,
          nextRefillAt: periodEnd,
        });
      }

      res.json({ subscription, credits: clientCredits });
    } catch (error: any) {
      console.error("[SuperAdmin] Error managing client subscription:", error);
      res.status(500).json({ error: "Failed to manage subscription", details: error.message });
    }
  });

  // Client credits management
  superAdminRouter.get("/clients/:id/credits", async (req: any, res) => {
    try {
      let credits = await storage.getClientCredits(req.params.id);
      
      // If credits don't exist but client has a subscription, initialize them
      if (!credits) {
        const subscription = await storage.getSubscriptionByClientId(req.params.id);
        if (subscription && subscription.status === "active") {
          const plan = await storage.getSubscriptionPlan(subscription.planId);
          if (plan) {
            credits = await storage.createClientCredits({
              clientId: req.params.id,
              balance: plan.monthlyCredits,
              nextRefillAt: subscription.currentPeriodEnd,
            });
          }
        }
      }
      
      const transactions = await storage.getCreditTransactions(req.params.id, 100);
      res.json({
        credits: credits || { balance: 0, lastRefillAt: null, nextRefillAt: null },
        transactions,
      });
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching client credits:", error);
      res.status(500).json({ error: "Failed to fetch client credits", details: error.message });
    }
  });

  superAdminRouter.post("/clients/:id/credits/adjust", async (req: any, res) => {
    try {
      const { amount, description } = req.body;
      const { addCredits } = await import("./services/creditService.js");
      const newBalance = await addCredits(
        req.params.id,
        amount,
        "adjustment",
        "manual",
        undefined,
        description || `Manual credit adjustment: ${amount > 0 ? "+" : ""}${amount} credits`
      );
      res.json({ balance: newBalance });
    } catch (error: any) {
      console.error("[SuperAdmin] Error adjusting client credits:", error);
      res.status(500).json({ error: "Failed to adjust credits", details: error.message });
    }
  });

  // Credit cost configuration
  superAdminRouter.get("/credit-costs", async (req: any, res) => {
    try {
      const blockCosts = await storage.getBlockCreditCosts();
      const proctoringCosts = await storage.getProctoringCreditCosts();
      res.json({ blocks: blockCosts, proctoring: proctoringCosts });
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching credit costs:", error);
      res.status(500).json({ error: "Failed to fetch credit costs", details: error.message });
    }
  });

  superAdminRouter.put("/credit-costs/blocks", async (req: any, res) => {
    try {
      const { costs } = req.body; // Array of { blockType, creditCost }
      const updated = await Promise.all(
        costs.map((cost: { blockType: string; creditCost: number }) =>
          storage.upsertBlockCreditCost(cost.blockType, cost.creditCost)
        )
      );
      res.json(updated);
    } catch (error: any) {
      console.error("[SuperAdmin] Error updating block credit costs:", error);
      res.status(500).json({ error: "Failed to update block credit costs", details: error.message });
    }
  });

  superAdminRouter.put("/credit-costs/proctoring", async (req: any, res) => {
    try {
      const { costs } = req.body; // Array of { feature, creditCost }
      const updated = await Promise.all(
        costs.map((cost: { feature: string; creditCost: number }) =>
          storage.upsertProctoringCreditCost(cost.feature, cost.creditCost)
        )
      );
      res.json(updated);
    } catch (error: any) {
      console.error("[SuperAdmin] Error updating proctoring credit costs:", error);
      res.status(500).json({ error: "Failed to update proctoring credit costs", details: error.message });
    }
  });

  // =============================================================================
  // SUPER ADMIN ANALYTICS ROUTES (Cross-Tenant Analytics)
  // =============================================================================

  // Super admin: Client summary (all clients)
  superAdminRouter.get("/analytics/clients", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      
      // Check if view exists
      const viewCheck = await db.execute(sql`
        SELECT EXISTS (
          SELECT 1 FROM information_schema.views 
          WHERE table_schema = 'public' 
          AND table_name = 'super_admin_client_summary'
        ) as view_exists
      `);
      
      if (!viewCheck.rows[0]?.view_exists) {
        return res.status(503).json({ 
          error: "Analytics views not initialized",
          message: "Please run the analytics migrations (001-005) to create the required views and tables.",
          details: "The super_admin_client_summary view does not exist. Run migrations/001_analytics_schema.sql through migrations/005_analytics_indexes.sql"
        });
      }
      
      const result = await db.execute(sql`SELECT * FROM super_admin_client_summary ORDER BY total_credits_spent DESC`);
      res.json(result.rows);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching client analytics:", error);
      
      // Check if it's a "relation does not exist" error
      if (error?.message?.includes("does not exist") || error?.code === "42P01") {
        return res.status(503).json({ 
          error: "Analytics views not initialized",
          message: "Please run the analytics migrations (001-005) to create the required views and tables.",
          details: error?.message || String(error)
        });
      }
      
      res.status(500).json({ 
        error: "Failed to fetch client analytics",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
      });
    }
  });

  // Super admin: Time series (last 90 days)
  superAdminRouter.get("/analytics/time-series", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      const clientId = req.query.clientId || null;

      let result;
      if (clientId) {
        result = await db.execute(sql`
          SELECT * FROM super_admin_time_series
          WHERE client_id = ${clientId}
          ORDER BY metric_date DESC
        `);
      } else {
        result = await db.execute(sql`
          SELECT * FROM super_admin_time_series
          ORDER BY client_id, metric_date DESC
        `);
      }

      res.json(result.rows);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching time series:", error);
      res.status(500).json({ 
        error: "Failed to fetch time series",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
      });
    }
  });

  // Super admin: Top clients by credits
  superAdminRouter.get("/analytics/top-clients/credits", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      const limit = parseInt(req.query.limit as string) || 50;

      const result = await db.execute(sql`
        SELECT * FROM super_admin_top_clients_credits
        LIMIT ${limit}::INTEGER
      `);

      res.json(result.rows);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching top clients:", error);
      res.status(500).json({ 
        error: "Failed to fetch top clients",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
      });
    }
  });

  // Super admin: Top clients by revenue
  superAdminRouter.get("/analytics/top-clients/revenue", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      const limit = parseInt(req.query.limit as string) || 50;

      const result = await db.execute(sql`
        SELECT * FROM super_admin_top_clients_revenue
        LIMIT ${limit}::INTEGER
      `);

      res.json(result.rows);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching top clients by revenue:", error);
      res.status(500).json({ 
        error: "Failed to fetch top clients by revenue",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
      });
    }
  });

  // Super admin: Top clients by submissions
  superAdminRouter.get("/analytics/top-clients/submissions", async (req: any, res) => {
    try {
      const { db } = await import("./db.js");
      const { sql } = await import("drizzle-orm");
      const limit = parseInt(req.query.limit as string) || 50;

      const result = await db.execute(sql`
        SELECT * FROM super_admin_top_clients_submissions
        LIMIT ${limit}::INTEGER
      `);

      res.json(result.rows);
    } catch (error: any) {
      console.error("[SuperAdmin] Error fetching top clients by submissions:", error);
      res.status(500).json({ 
        error: "Failed to fetch top clients by submissions",
        details: error?.message || String(error),
        code: error?.code,
        stack: process.env.NODE_ENV === "development" ? error?.stack : undefined
      });
    }
  });

  app.use("/api/super-admin", superAdminRouter);
  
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

