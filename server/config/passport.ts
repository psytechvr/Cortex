import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { storage } from "../storage";
import type { InsertUser } from "../../shared/schema";

// Google OAuth credentials - loaded from environment or Secret Manager
let googleClientId = process.env.GOOGLE_CLIENT_ID || "";
let googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || "";

// Check if running in production (Cloud Run)
function isProduction(): boolean {
  return process.env.NODE_ENV === "production" || 
         Boolean(process.env.K_SERVICE) || // Cloud Run sets this
         Boolean(process.env.GOOGLE_CLOUD_PROJECT); // GCP environment indicator
}

// Validate callback URL is production-safe
function validateCallbackURL(url: string): void {
  if (isProduction()) {
    // In production, must be HTTPS and not localhost
    if (url.includes("localhost") || url.includes("127.0.0.1")) {
      throw new Error(
        `INVALID CALLBACK URL FOR PRODUCTION: ${url}. ` +
        `Production requires HTTPS URL (e.g., https://your-service.run.app/api/auth/google/callback). ` +
        `Set GOOGLE_CALLBACK_URL environment variable in Cloud Run.`
      );
    }
    if (!url.startsWith("https://")) {
      throw new Error(
        `INVALID CALLBACK URL FOR PRODUCTION: ${url}. ` +
        `Production requires HTTPS. Set GOOGLE_CALLBACK_URL to an HTTPS URL in Cloud Run.`
      );
    }
  }
}

// Get callback URL LAZILY - reads from environment each time it's called
// This ensures we get the correct value even if env vars are set after module load
function getCallbackURLFromEnv(): string {
  const isProd = isProduction();
  
  // Log environment detection for debugging
  console.log("[Passport] Environment check:", {
    NODE_ENV: process.env.NODE_ENV,
    K_SERVICE: process.env.K_SERVICE || "NOT_SET",
    GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT || "NOT_SET",
    isProduction: isProd,
  });
  
  // REQUIRED: GOOGLE_CALLBACK_URL or APP_BASE_URL must be set
  let callbackURL: string;
  
  console.log("[Passport] Reading env vars:", {
    GOOGLE_CALLBACK_URL: process.env.GOOGLE_CALLBACK_URL ? `SET (${process.env.GOOGLE_CALLBACK_URL.substring(0, 50)}...)` : "NOT_SET",
    APP_BASE_URL: process.env.APP_BASE_URL ? `SET (${process.env.APP_BASE_URL})` : "NOT_SET",
  });
  
  if (process.env.GOOGLE_CALLBACK_URL) {
    callbackURL = process.env.GOOGLE_CALLBACK_URL.trim();
    console.log("[Passport] Using GOOGLE_CALLBACK_URL:", callbackURL);
  } else if (process.env.APP_BASE_URL) {
    callbackURL = `${process.env.APP_BASE_URL.trim()}/api/auth/google/callback`;
    console.log("[Passport] Constructed from APP_BASE_URL:", callbackURL);
  } else {
    // No fallback - fail loudly if not configured
    const errorMsg = `GOOGLE_CALLBACK_URL or APP_BASE_URL must be set. NODE_ENV=${process.env.NODE_ENV}, K_SERVICE=${process.env.K_SERVICE || 'NOT_SET'}`;
    console.error("[Passport] ❌ FATAL:", errorMsg);
    throw new Error(errorMsg);
  }
  
  // CRITICAL: NEVER allow localhost, even in development if we're in Cloud Run
  if (callbackURL.includes("localhost") || callbackURL.includes("127.0.0.1")) {
    const errorMsg = `FATAL: Callback URL contains localhost: ${callbackURL}. This is NEVER allowed in any environment.`;
    console.error("[Passport] ❌❌❌", errorMsg);
    throw new Error(errorMsg);
  }
  
  // Validate the URL is production-safe
  validateCallbackURL(callbackURL);
  
  return callbackURL;
}

// Function to initialize Google OAuth credentials (can be called asynchronously)
export async function initializeGoogleOAuth(): Promise<void> {
  // Refresh credentials from environment
  googleClientId = process.env.GOOGLE_CLIENT_ID || "";
  googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
  
  const isProd = isProduction();
  console.log("[Passport] ========== INITIALIZING GOOGLE OAUTH ==========");
  console.log("[Passport] Environment:", isProd ? "PRODUCTION (Cloud Run)" : "DEVELOPMENT");
  console.log("[Passport] Environment indicators:", {
    NODE_ENV: process.env.NODE_ENV || "NOT_SET",
    K_SERVICE: process.env.K_SERVICE || "NOT_SET",
    GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT || "NOT_SET",
  });
  console.log("[Passport] GOOGLE_CLIENT_ID from env:", googleClientId ? `SET (${googleClientId.substring(0, 20)}...)` : "NOT SET");
  console.log("[Passport] GOOGLE_CLIENT_SECRET from env:", googleClientSecret ? "SET" : "NOT SET");
  console.log("[Passport] GOOGLE_CALLBACK_URL from env:", process.env.GOOGLE_CALLBACK_URL ? `SET: ${process.env.GOOGLE_CALLBACK_URL}` : "NOT_SET");
  console.log("[Passport] APP_BASE_URL from env:", process.env.APP_BASE_URL ? `SET: ${process.env.APP_BASE_URL}` : "NOT_SET");
  console.log("[Passport] FRONTEND_URL from env:", process.env.FRONTEND_URL ? `SET: ${process.env.FRONTEND_URL}` : "NOT_SET");
  
  // Log ALL environment variables that start with GOOGLE, APP, or FRONTEND
  const relevantEnvVars = Object.keys(process.env)
    .filter(key => key.includes("GOOGLE") || key.includes("APP") || key.includes("FRONTEND") || key.includes("CALLBACK"))
    .reduce((obj: any, key) => {
      obj[key] = process.env[key];
      return obj;
    }, {});
  console.log("[Passport] All relevant environment variables:", relevantEnvVars);
  
  try {
    const callbackURL = getCallbackURLFromEnv();
    console.log("[Passport] Computed callbackURL:", callbackURL);
    if (isProd) {
      console.log("[Passport] ✅ Production callback URL validated (HTTPS, not localhost)");
    }
  } catch (error: any) {
    console.error("[Passport] ❌ Callback URL validation failed:", error.message);
    throw error; // Re-throw to prevent misconfiguration
  }

  // Try to load from Secret Manager if not in environment
  if (!googleClientId || !googleClientSecret) {
    try {
      const { getSecret } = await import("../services/secretManager");
      if (!googleClientId) {
        googleClientId = await getSecret("GOOGLE_CLIENT_ID", "").catch(() => 
          process.env.GOOGLE_CLIENT_ID || ""
        );
      }
      if (!googleClientSecret) {
        googleClientSecret = await getSecret("GOOGLE_CLIENT_SECRET", "").catch(() => 
          process.env.GOOGLE_CLIENT_SECRET || ""
        );
      }
      console.log("[Passport] After Secret Manager - GOOGLE_CLIENT_ID:", googleClientId ? "SET" : "NOT SET");
      console.log("[Passport] After Secret Manager - GOOGLE_CLIENT_SECRET:", googleClientSecret ? "SET" : "NOT SET");
    } catch (error: any) {
      console.warn("[Passport] Failed to load Google OAuth secrets from Secret Manager:", error.message);
      googleClientId = process.env.GOOGLE_CLIENT_ID || "";
      googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
    }
  }
}

// Function to check if Google OAuth is configured
export function getIsGoogleConfigured(): boolean {
  return Boolean(googleClientId && googleClientSecret);
}

// Function to configure Google OAuth Strategy
// IMPORTANT: This reads callbackURL fresh from environment each time
export function configureGoogleStrategy(): void {
  if (!googleClientId || !googleClientSecret) {
    console.warn("[Passport] Cannot configure Google Strategy - credentials not loaded");
    return;
  }

  // Get callback URL NOW - fresh from environment
  let callbackURL: string;
  try {
    callbackURL = getCallbackURLFromEnv();
  } catch (error: any) {
    console.error("[Passport] ❌❌❌ FATAL ERROR getting callback URL:", error.message);
    throw error; // DO NOT continue - this is a critical error
  }
  
  // CRITICAL: Double-check for localhost (should never happen, but be extra safe)
  if (callbackURL.includes("localhost") || callbackURL.includes("127.0.0.1")) {
    const errorMsg = `FATAL: Callback URL contains localhost: ${callbackURL}. This should have been caught earlier.`;
    console.error("[Passport] ❌❌❌", errorMsg);
    throw new Error(errorMsg);
  }
  
  // Always remove and recreate strategy to ensure fresh callbackURL
  const passportAny = passport as any;
  if (passportAny._strategies?.google) {
    console.log("[Passport] Removing existing Google Strategy to reconfigure");
    delete passportAny._strategies.google;
  }

  const isProd = isProduction();
  console.log("[Passport] Configuring Google OAuth strategy...");
  console.log("[Passport] Environment:", isProd ? "PRODUCTION" : "DEVELOPMENT");
  console.log("[Passport] Callback URL being used:", callbackURL);
  
  // Final validation before creating strategy
  if (!callbackURL.startsWith("https://")) {
    const errorMsg = `FATAL: Callback URL must use HTTPS: ${callbackURL}`;
    console.error("[Passport] ❌❌❌", errorMsg);
    throw new Error(errorMsg);
  }
  
  if (callbackURL.includes("localhost") || callbackURL.includes("127.0.0.1")) {
    const errorMsg = `FATAL: Callback URL cannot contain localhost: ${callbackURL}`;
    console.error("[Passport] ❌❌❌", errorMsg);
    throw new Error(errorMsg);
  }
  
  // FINAL CHECK - callbackURL must NEVER be localhost
  if (!callbackURL || callbackURL.trim() === "") {
    const errorMsg = "FATAL: callbackURL is empty or undefined";
    console.error("[Passport] ❌❌❌", errorMsg);
    throw new Error(errorMsg);
  }
  
  if (callbackURL.includes("localhost") || callbackURL.includes("127.0.0.1")) {
    const errorMsg = `FATAL: callbackURL contains localhost: ${callbackURL}`;
    console.error("[Passport] ❌❌❌", errorMsg);
    throw new Error(errorMsg);
  }
  
  if (!callbackURL.startsWith("https://")) {
    const errorMsg = `FATAL: callbackURL must use HTTPS: ${callbackURL}`;
    console.error("[Passport] ❌❌❌", errorMsg);
    throw new Error(errorMsg);
  }
  
  console.log("[Passport] Creating GoogleStrategy with:", {
    clientID: googleClientId ? `${googleClientId.substring(0, 20)}...` : "MISSING",
    clientSecret: googleClientSecret ? "SET" : "MISSING",
    callbackURL: callbackURL,
  });
  
  // Create strategy with EXPLICIT callbackURL - never let it default
  const strategyConfig = {
    clientID: googleClientId,
    clientSecret: googleClientSecret,
    callbackURL: callbackURL, // Explicitly set - no defaults
  };
  
  console.log("[Passport] Strategy config object:", {
    hasClientID: !!strategyConfig.clientID,
    hasClientSecret: !!strategyConfig.clientSecret,
    callbackURL: strategyConfig.callbackURL,
  });
  
  // Create the strategy with explicit absolute callbackURL
  // The library should use this callbackURL and NOT construct from request headers
  passport.use(
    new GoogleStrategy(
      strategyConfig,
      async (accessToken, refreshToken, profile, done) => {
        try {
          const email = profile.emails?.[0]?.value;
          const googleId = profile.id;
          const firstName = profile.name?.givenName || "";
          const lastName = profile.name?.familyName || "";
          const avatarUrl = profile.photos?.[0]?.value || "";

          if (!email) {
            return done(new Error("No email found in Google profile"), undefined);
          }

          // Find or create user
          let user;
          try {
            // First, try to find by Google ID
            user = await storage.getUserByGoogleId(googleId);
            
            // If not found, try by email
            if (!user) {
              user = await storage.getUserByEmail(email);
            }

            if (user) {
              // Update existing user with Google ID if not set
              await storage.updateUser(user.id, {
                googleId: googleId,
                email,
                firstName: firstName || user.firstName,
                lastName: lastName || user.lastName,
                avatarUrl: avatarUrl || user.avatarUrl,
              });
            } else {
              // Create new user
              const clientId = process.env.DEV_CLIENT_ID || "dev-client-id";
              let client = await storage.getClient(clientId);
              if (!client) {
                client = await storage.createClient({
                  name: "Default Client",
                  description: "Default client for Google OAuth users",
                });
              }

              const userData: InsertUser = {
                email,
                googleId: googleId,
                firstName,
                lastName,
                avatarUrl,
                role: "viewer",
              };
              user = await storage.createUser(userData);
              await storage.addUserToClient(client.id, user.id, "viewer");
            }

            return done(null, user);
          } catch (dbError: any) {
            console.error("[Passport] Database error during user lookup/creation:", dbError);
            return done(dbError, undefined);
          }
        } catch (error: any) {
          console.error("[Passport] Error in Google strategy:", error);
          return done(error, undefined);
        }
      }
    )
  );
  
  // Verify the strategy was created with the correct callback URL
  const createdStrategy = passportAny._strategies?.google;
  if (createdStrategy) {
    const oauth2 = createdStrategy._oauth2;
    const actualCallbackURL = oauth2?._redirectUri || "NOT_FOUND";
    console.log("[Passport] Strategy created. Verifying callback URL...");
    console.log("[Passport] Expected callbackURL:", callbackURL);
    console.log("[Passport] Actual callbackURL in strategy:", actualCallbackURL);
    
    if (actualCallbackURL !== callbackURL) {
      const errorMsg = `FATAL: Strategy callback URL mismatch! Expected: ${callbackURL}, Got: ${actualCallbackURL}`;
      console.error("[Passport] ❌❌❌", errorMsg);
      throw new Error(errorMsg);
    }
    
    if (actualCallbackURL.includes("localhost") || actualCallbackURL.includes("127.0.0.1")) {
      const errorMsg = `FATAL: Strategy has localhost callback URL: ${actualCallbackURL}`;
      console.error("[Passport] ❌❌❌", errorMsg);
      throw new Error(errorMsg);
    }
    
    console.log("[Passport] ✅ Strategy verified - callback URL matches:", callbackURL);
  } else {
    const errorMsg = "FATAL: Strategy was not created after passport.use()";
    console.error("[Passport] ❌❌❌", errorMsg);
    throw new Error(errorMsg);
  }
  
  console.log("[Passport] Google OAuth strategy configured successfully with callbackURL:", callbackURL);
}

// Serialize user for session
passport.serializeUser((user: any, done) => {
  done(null, user.id);
});

// Deserialize user from session
passport.deserializeUser(async (id: string, done) => {
  try {
    const user = await storage.getUser(id);
    done(null, user || null);
  } catch (error) {
    done(error, null);
  }
});

// Export callback URL getter
export function getCallbackURL(): string {
  return getCallbackURLFromEnv();
}

// NO auto-configuration at module load - wait for explicit call from routes
