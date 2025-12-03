import { auth } from "express-openid-connect";

// Auth0 configuration
const auth0Domain = process.env.AUTH0_DOMAIN || "";
const auth0ClientId = process.env.AUTH0_CLIENT_ID || "";
const auth0ClientSecret = process.env.AUTH0_CLIENT_SECRET || "";
// baseURL should be the SERVER URL (where Auth0 redirects back to), not the frontend URL
// This is the URL of the Express server, not the React app
const serverBaseUrl = process.env.AUTH0_BASE_URL || process.env.APP_BASE_URL || "http://localhost:5000";
const auth0Secret = process.env.AUTH0_SECRET || process.env.SESSION_SECRET || "change-me-in-production";

// Construct issuerBaseURL from domain
const issuerBaseURL = auth0Domain ? `https://${auth0Domain}` : "";

const auth0PostLoginPath = "/api/auth/post-login";

const auth0Config = {
  authRequired: false, // We'll handle auth per-route
  auth0Logout: true,
  secret: auth0Secret,
  baseURL: serverBaseUrl, // This must be the server URL where Auth0 redirects back to
  clientID: auth0ClientId,
  issuerBaseURL: issuerBaseURL,
  clientSecret: auth0ClientSecret,
  routes: {
    login: "/api/auth/login",
    callback: "/api/auth/callback", // Auth0 handles OAuth callback then we redirect to post-login handler
    logout: "/api/auth/logout",
  },
  afterCallback: async (req: any, _res: any, session: any) => {
    // Ensure we redirect to our custom post-login handler after Auth0 completes its callback
    if (!req.openidState) {
      req.openidState = {};
    }
    req.openidState.returnTo = auth0PostLoginPath;
    return session;
  },
};

// Validate Auth0 configuration
const isAuth0Configured = auth0ClientId && auth0Domain && auth0ClientSecret;

if (!isAuth0Configured) {
  console.warn("[Auth0] Auth0 credentials not configured. Auth0 will not work.");
  console.warn("[Auth0] Required: AUTH0_CLIENT_ID, AUTH0_DOMAIN, AUTH0_CLIENT_SECRET, AUTH0_BASE_URL, AUTH0_SECRET");
  console.warn("[Auth0] Skipping Auth0 middleware initialization for local development.");
} else {
  console.log("[Auth0] Auth0 configuration loaded:", {
    clientID: auth0ClientId ? `${auth0ClientId.substring(0, 20)}...` : "NOT SET",
    domain: auth0Domain,
    issuerBaseURL: issuerBaseURL,
    baseURL: serverBaseUrl,
    callbackURL: `${serverBaseUrl}/api/auth/callback`,
  });
}

export { auth, auth0Config, isAuth0Configured, auth0PostLoginPath };

