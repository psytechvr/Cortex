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
  
  // REQUIRED: GOOGLE_CALLBACK_URL or APP_BASE_URL must be set
  let callbackURL: string;
  
  if (process.env.GOOGLE_CALLBACK_URL) {
    callbackURL = process.env.GOOGLE_CALLBACK_URL;
  } else if (process.env.APP_BASE_URL) {
    callbackURL = `${process.env.APP_BASE_URL}/api/auth/google/callback`;
  } else {
    // No fallback - fail loudly if not configured
    const envHint = isProd 
      ? "Set GOOGLE_CALLBACK_URL in Cloud Run environment variables"
      : "Set GOOGLE_CALLBACK_URL or APP_BASE_URL in your .env file";
    throw new Error(`GOOGLE_CALLBACK_URL or APP_BASE_URL must be set in environment variables. ${envHint}`);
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
  console.log("[Passport] Initializing Google OAuth credentials...");
  console.log("[Passport] Environment:", isProd ? "PRODUCTION (Cloud Run)" : "DEVELOPMENT");
  console.log("[Passport] GOOGLE_CLIENT_ID from env:", googleClientId ? "SET" : "NOT SET");
  console.log("[Passport] GOOGLE_CLIENT_SECRET from env:", googleClientSecret ? "SET" : "NOT SET");
  console.log("[Passport] GOOGLE_CALLBACK_URL from env:", process.env.GOOGLE_CALLBACK_URL || "NOT SET");
  console.log("[Passport] APP_BASE_URL from env:", process.env.APP_BASE_URL || "NOT SET");
  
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
  const callbackURL = getCallbackURLFromEnv();
  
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
  
  if (isProd && !callbackURL.startsWith("https://")) {
    console.error("[Passport] ❌ CRITICAL: Production callback URL must use HTTPS!");
    throw new Error(`Invalid callback URL for production: ${callbackURL}. Must be HTTPS.`);
  }
  
  if (isProd && (callbackURL.includes("localhost") || callbackURL.includes("127.0.0.1"))) {
    console.error("[Passport] ❌ CRITICAL: Production callback URL cannot be localhost!");
    throw new Error(`Invalid callback URL for production: ${callbackURL}. Cannot use localhost in production.`);
  }
  
  passport.use(
    new GoogleStrategy(
      {
        clientID: googleClientId,
        clientSecret: googleClientSecret,
        callbackURL: callbackURL,
      },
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
