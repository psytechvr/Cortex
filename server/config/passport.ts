import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { storage } from "../storage";
import { InsertUser } from "../shared/schema";

// Google OAuth configuration - loaded from environment or Secret Manager
// Note: In Cloud Run, secrets mounted via --set-secrets are available as environment variables
let googleClientId = process.env.GOOGLE_CLIENT_ID || "";
let googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
// Callback URL - can be updated dynamically
let callbackURL = process.env.GOOGLE_CALLBACK_URL || 
  `${process.env.APP_BASE_URL || "http://localhost:5000"}/api/auth/google/callback`;

// Track the callbackURL we used when configuring the strategy
let configuredCallbackURL: string | null = null;

// #region agent log
console.log("[DEBUG] Module load: callbackURL initialized", {
  callbackURL,
  GOOGLE_CALLBACK_URL: process.env.GOOGLE_CALLBACK_URL || 'NOT_SET',
  APP_BASE_URL: process.env.APP_BASE_URL || 'NOT_SET',
  hypothesisId: 'B'
});
fetch('http://127.0.0.1:7242/ingest/9afa031d-5536-40d9-b4f1-c4c6d0dd3f5b',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'passport.ts:12',message:'Module load: callbackURL initialized',data:{callbackURL,GOOGLE_CALLBACK_URL:process.env.GOOGLE_CALLBACK_URL||'NOT_SET',APP_BASE_URL:process.env.APP_BASE_URL||'NOT_SET'},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'B'})}).catch(()=>{});
// #endregion

// Function to update callback URL (in case environment variables are loaded later)
export function updateCallbackURL(): void {
  // #region agent log
  console.log("[DEBUG] updateCallbackURL: entry", {
    currentCallbackURL: callbackURL,
    GOOGLE_CALLBACK_URL: process.env.GOOGLE_CALLBACK_URL || 'NOT_SET',
    APP_BASE_URL: process.env.APP_BASE_URL || 'NOT_SET',
    hypothesisId: 'C'
  });
  fetch('http://127.0.0.1:7242/ingest/9afa031d-5536-40d9-b4f1-c4c6d0dd3f5b',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'passport.ts:15',message:'updateCallbackURL: entry',data:{currentCallbackURL:callbackURL,GOOGLE_CALLBACK_URL:process.env.GOOGLE_CALLBACK_URL||'NOT_SET',APP_BASE_URL:process.env.APP_BASE_URL||'NOT_SET'},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'C'})}).catch(()=>{});
  // #endregion
  const newCallbackURL = process.env.GOOGLE_CALLBACK_URL || 
    `${process.env.APP_BASE_URL || "http://localhost:5000"}/api/auth/google/callback`;
  // #region agent log
  console.log("[DEBUG] updateCallbackURL: computed newCallbackURL", {
    newCallbackURL,
    willUpdate: newCallbackURL !== callbackURL,
    hypothesisId: 'C'
  });
  fetch('http://127.0.0.1:7242/ingest/9afa031d-5536-40d9-b4f1-c4c6d0dd3f5b',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'passport.ts:18',message:'updateCallbackURL: computed newCallbackURL',data:{newCallbackURL,willUpdate:newCallbackURL!==callbackURL},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'C'})}).catch(()=>{});
  // #endregion
  if (newCallbackURL !== callbackURL) {
    console.log("[Passport] Callback URL updated:", callbackURL, "->", newCallbackURL);
    callbackURL = newCallbackURL;
    // #region agent log
    console.log("[DEBUG] updateCallbackURL: callbackURL updated", {
      newCallbackURL: callbackURL,
      hypothesisId: 'C'
    });
    fetch('http://127.0.0.1:7242/ingest/9afa031d-5536-40d9-b4f1-c4c6d0dd3f5b',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'passport.ts:21',message:'updateCallbackURL: callbackURL updated',data:{newCallbackURL:callbackURL},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'C'})}).catch(()=>{});
    // #endregion
    
    // If strategy is already configured, reconfigure it with the new callback URL
    if (passport._strategies.google && googleClientId && googleClientSecret) {
      console.log("[Passport] Reconfiguring strategy with new callback URL");
      configureGoogleStrategy();
    }
  }
}

// Function to initialize Google OAuth credentials (can be called asynchronously)
export async function initializeGoogleOAuth(): Promise<void> {
  // If already configured, skip
  if (googleClientId && googleClientSecret) {
    return;
  }

  // Log current state
  console.log("[Passport] Initializing Google OAuth credentials...");
  console.log("[Passport] GOOGLE_CLIENT_ID from env:", process.env.GOOGLE_CLIENT_ID ? "SET" : "NOT SET");
  console.log("[Passport] GOOGLE_CLIENT_SECRET from env:", process.env.GOOGLE_CLIENT_SECRET ? "SET" : "NOT SET");
  console.log("[Passport] GOOGLE_CALLBACK_URL from env:", process.env.GOOGLE_CALLBACK_URL || "NOT SET");
  console.log("[Passport] APP_BASE_URL from env:", process.env.APP_BASE_URL || "NOT SET");
  console.log("[Passport] Current callbackURL:", callbackURL);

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
    } catch (error: any) {
      console.warn("[Passport] Failed to load Google OAuth secrets from Secret Manager:", error.message);
      // Fall back to environment variables
      googleClientId = process.env.GOOGLE_CLIENT_ID || "";
      googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
    }
  }
}

// Function to check if Google OAuth is configured (checks current state)
export function getIsGoogleConfigured(): boolean {
  return Boolean(googleClientId && googleClientSecret);
}

// Function to configure Google OAuth Strategy (called after credentials are loaded)
export function configureGoogleStrategy(): void {
  if (!googleClientId || !googleClientSecret) {
    console.warn("[Passport] Cannot configure Google Strategy - credentials not loaded");
    return;
  }

  // Check if strategy exists and if callbackURL has changed
  if (passport._strategies.google && configuredCallbackURL === callbackURL) {
    console.log("[Passport] Google Strategy already configured with correct callbackURL, skipping");
    return;
  }
  
  if (passport._strategies.google && configuredCallbackURL !== callbackURL) {
    console.log("[Passport] Callback URL changed, reconfiguring strategy:", configuredCallbackURL, "->", callbackURL);
    // Remove old strategy
    delete passport._strategies.google;
  }

  console.log("[Passport] Configuring Google OAuth strategy...");
  console.log("[Passport] Callback URL being used:", callbackURL);
  // #region agent log
  console.log("[DEBUG] configureGoogleStrategy: creating strategy with callbackURL", {
    callbackURL,
    hasStrategy: !!passport._strategies.google,
    configuredCallbackURL,
    hypothesisId: 'D'
  });
  fetch('http://127.0.0.1:7242/ingest/9afa031d-5536-40d9-b4f1-c4c6d0dd3f5b',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'passport.ts:82',message:'configureGoogleStrategy: creating strategy with callbackURL',data:{callbackURL,hasStrategy:!!passport._strategies.google,configuredCallbackURL},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'D'})}).catch(()=>{});
  // #endregion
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
  // Track the callbackURL we used for this configuration
  configuredCallbackURL = callbackURL;
  console.log("[Passport] Google OAuth strategy configured successfully with callbackURL:", callbackURL);
}

// Configure immediately if credentials are available at module load
if (googleClientId && googleClientSecret) {
  configureGoogleStrategy();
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

// Export callbackURL as a getter to get current value
export function getCallbackURL(): string {
  return callbackURL;
}

