import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { storage } from "../storage";
import type { InsertUser } from "@shared/schema";

// Configure Passport to use Google OAuth
const googleClientId = process.env.GOOGLE_CLIENT_ID || "";
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
const googleCallbackURL = process.env.GOOGLE_CALLBACK_URL || "http://localhost:5000/api/auth/google/callback";

console.log("[Passport] Google OAuth configuration:", {
  clientId: googleClientId ? `${googleClientId.substring(0, 20)}...` : "NOT SET",
  callbackURL: googleCallbackURL,
});

if (!googleClientId || !googleClientSecret) {
  console.warn("[Passport] Google OAuth credentials not configured. OAuth will not work.");
}

passport.use(
  new GoogleStrategy(
    {
      clientID: googleClientId,
      clientSecret: googleClientSecret,
      callbackURL: googleCallbackURL,
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        const googleId = profile.id;
        const googleEmail = profile.emails?.[0]?.value || "";
        const firstName = profile.name?.givenName || "";
        const lastName = profile.name?.familyName || "";
        const avatarUrl = profile.photos?.[0]?.value || "";

        if (!googleEmail) {
          return done(new Error("No email found in Google profile"), undefined);
        }

        // Find existing user by Google ID or email (across all clients)
        let user = await storage.getUserByGoogleId(googleId);
        
        if (!user) {
          // Try to find by email (search across all clients, not just dev client)
          user = await storage.getUserByEmail(googleEmail);
        }

        if (user) {
          // Update existing user with Google info
          await storage.updateUser(user.id, {
            googleId,
            googleEmail,
            firstName: firstName || user.firstName,
            lastName: lastName || user.lastName,
            avatarUrl: avatarUrl || user.avatarUrl,
          });
        } else {
          // Create new user
          // For now, assign to the dev client (in production, you might want to handle this differently)
          const clientId = process.env.DEV_CLIENT_ID || "dev-client-id";
          
          // Check if client exists, create if not
          let client = await storage.getClient(clientId);
          if (!client) {
            client = await storage.createClient({
              name: "Default Client",
              description: "Default client for Google OAuth users",
            });
          }

          const userData: InsertUser = {
            email: googleEmail,
            googleId,
            googleEmail,
            firstName,
            lastName,
            avatarUrl,
            role: "viewer", // Default role, can be upgraded by admin
          };
          user = await storage.createUser(userData);

          // Add user to client
          await storage.addUserToClient(client.id, user.id, "viewer");
        }

        return done(null, user);
      } catch (error: any) {
        console.error("[Passport] Error in Google OAuth strategy:", error);
        return done(error, undefined);
      }
    }
  )
);

// Serialize user for session
passport.serializeUser((user: any, done) => {
  done(null, user.id);
});

// Deserialize user from session
passport.deserializeUser(async (id: string, done) => {
  try {
    const user = await storage.getUser(id);
    if (!user) {
      return done(new Error("User not found"), null);
    }
    done(null, user);
  } catch (error) {
    done(error, null);
  }
});

export default passport;

