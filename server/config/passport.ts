import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { storage } from "../storage";
import { InsertUser } from "../shared/schema";

// Google OAuth configuration
const googleClientId = process.env.GOOGLE_CLIENT_ID || "";
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
const callbackURL = process.env.GOOGLE_CALLBACK_URL || 
  `${process.env.APP_BASE_URL || "http://localhost:5000"}/api/auth/google/callback`;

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

// Configure Google OAuth Strategy
if (isGoogleConfigured) {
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

