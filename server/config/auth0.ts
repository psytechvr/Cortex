import { auth } from "express-openid-connect";

// Auth0 configuration
const auth0Domain = process.env.AUTH0_DOMAIN || "";
const auth0ClientId = process.env.AUTH0_CLIENT_ID || "";
const auth0ClientSecret = process.env.AUTH0_CLIENT_SECRET || "";
const appBaseUrl = process.env.APP_BASE_URL || process.env.FRONTEND_URL || "http://localhost:5000";
const auth0Secret = process.env.AUTH0_SECRET || process.env.SESSION_SECRET || "change-me-in-production";

// Construct issuerBaseURL from domain
const issuerBaseURL = auth0Domain ? `https://${auth0Domain}` : "";

const auth0Config = {
  authRequired: false, // We'll handle auth per-route
  auth0Logout: true,
  secret: auth0Secret,
  baseURL: appBaseUrl,
  clientID: auth0ClientId,
  issuerBaseURL: issuerBaseURL,
  clientSecret: auth0ClientSecret,
  enableParallelTransactions: false,
  routes: {
    login: "/api/auth/login",
    callback: "/api/auth/callback",
    logout: "/api/auth/logout",
  },
  async onCallback(error: any, context: any, session: any) {
    if (error) {
      console.error("[Auth0] Callback error in onCallback:", error);
      // The error will be handled by the route handler which can redirect
      // to a custom error page
      throw error;
    }
    // Return the session if no error
    return session;
  },
};

// Validate Auth0 configuration
const isAuth0Configured = auth0ClientId && auth0Domain && auth0ClientSecret;

if (!isAuth0Configured) {
  console.warn("[Auth0] Auth0 credentials not configured. Auth0 will not work.");
  console.warn("[Auth0] Required: AUTH0_CLIENT_ID, AUTH0_DOMAIN, AUTH0_CLIENT_SECRET, APP_BASE_URL, AUTH0_SECRET");
  console.warn("[Auth0] Skipping Auth0 middleware initialization for local development.");
} else {
  console.log("[Auth0] Auth0 configuration loaded:", {
    clientID: auth0ClientId ? `${auth0ClientId.substring(0, 20)}...` : "NOT SET",
    domain: auth0Domain,
    issuerBaseURL: issuerBaseURL,
    baseURL: appBaseUrl,
  });
}

export { auth, auth0Config, isAuth0Configured };

