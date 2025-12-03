// Simple Auth0 OAuth configuration - no middleware, just direct HTTP calls
const auth0Domain = process.env.AUTH0_DOMAIN || "";
const auth0ClientId = process.env.AUTH0_CLIENT_ID || "";
const auth0ClientSecret = process.env.AUTH0_CLIENT_SECRET || "";
const serverBaseUrl = process.env.AUTH0_BASE_URL || process.env.APP_BASE_URL || "https://cortex.invsta.systems";

// Construct Auth0 URLs
const auth0AuthorizationURL = auth0Domain ? `https://${auth0Domain}/authorize` : "";
const auth0TokenURL = auth0Domain ? `https://${auth0Domain}/oauth/token` : "";
const auth0UserInfoURL = auth0Domain ? `https://${auth0Domain}/userinfo` : "";
const callbackURL = `${serverBaseUrl}/api/auth/callback`;

// Validate Auth0 configuration
const isAuth0Configured = auth0ClientId && auth0Domain && auth0ClientSecret;

if (!isAuth0Configured) {
  console.warn("[Auth0] Auth0 credentials not configured. Auth0 will not work.");
  console.warn("[Auth0] Required: AUTH0_CLIENT_ID, AUTH0_DOMAIN, AUTH0_CLIENT_SECRET, AUTH0_BASE_URL");
} else {
  console.log("[Auth0] Auth0 configuration loaded:", {
    clientID: auth0ClientId ? `${auth0ClientId.substring(0, 20)}...` : "NOT SET",
    domain: auth0Domain,
    callbackURL,
  });
}

export { 
  isAuth0Configured,
  auth0Domain,
  auth0ClientId,
  auth0ClientSecret,
  auth0AuthorizationURL,
  auth0TokenURL,
  auth0UserInfoURL,
  callbackURL,
  serverBaseUrl,
};

