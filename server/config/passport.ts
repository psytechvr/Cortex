import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { storage } from "../storage";
import { InsertUser } from "../shared/schema";

// Google OAuth configuration - loaded from environment or Secret Manager
// Note: In Cloud Run, secrets mounted via --set-secrets are available as environment variables
let googleClientId = process.env.GOOGLE_CLIENT_ID || "";
let googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
const callbackURL = process.env.GOOGLE_CALLBACK_URL || 
  `${process.env.APP_BASE_URL || "http://localhost:5000"}/api/auth/google/callback`;

// Function to initialize Google OAuth credentials (can be called asynchronously)
export async function initializeGoogleOAuth(): Promise<void> {
  // If already configured, skip
  if (googleClientId && googleClientSecret) {
    return;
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
    } catch (error: any) {
      console.warn("[Passport] Failed to load Google OAuth secrets from Secret Manager:", error.message);
      // Fall back to environment variables
      googleClientId = process.env.GOOGLE_CLIENT_ID || "";
      googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
    }
  }
}

// Validate Google OAuth configuration
const isGoogleConfigured = googleClientId && googleClientSecret;

if (!isGoogleConfigured) {
  console.warn("[Passport] Google OAuth credentials not configured. Google OAuth will not work.");
  console.warn("[Passport] Required: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET");
} else {
  console.log("[Passport] Google OAuth configuration loaded:", {
    clientID: googleClientId ? `${googleClientId.substring(0, 20)}...` : "NOT SET",
    callbackURL,
  });
}

// Function to configure Google OAuth Strategy (called after credentials are loaded)
export function configureGoogleStrategy(): void {
  if (!googleClientId || !googleClientSecret) {
    console.warn("[Passport] Cannot configure Google Strategy - credentials not loaded");
    return;
  }

  // Only configure if not already configured
  if (passport._strategies.google) {
    return;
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

export { isGoogleConfigured, callbackURL };

