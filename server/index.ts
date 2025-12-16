// Process error handlers - MUST be first to catch all errors
process.on('unhandledRejection', (reason: any, promise: Promise<any>) => {
  console.error('[PROCESS] Unhandled Rejection at:', promise, 'reason:', reason);
  // Don't exit - log and continue
});

process.on('uncaughtException', (error: Error) => {
  console.error('[PROCESS] Uncaught Exception:', error);
  // Log but don't exit immediately - let server try to start
  // In production, you might want to exit gracefully here
});

// Keep process alive
process.on('SIGTERM', () => {
  console.log('[PROCESS] SIGTERM received, shutting down gracefully');
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('[PROCESS] SIGINT received, shutting down gracefully');
  process.exit(0);
});

import * as dotenv from "dotenv";
import express, { type Request, Response, NextFunction } from "express";
import { createServer } from "http";
import session from "express-session";
// Don't import routes at top level - use dynamic import to avoid blocking startup
// import { registerRoutes } from "./routes";
// Don't import log from vite - inline it to avoid import failures
// import { setupVite, serveStatic, log } from "./vite";
// Passport Google OAuth is configured in routes.ts

// Inline log function to avoid import failures
function log(message: string) {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

// Load environment variables from .env file
dotenv.config();

// Log startup immediately with a unique marker to verify deployed revision
console.log("[STARTUP] Server starting... [passport-log-marker:v4]");
console.log("[STARTUP] NODE_ENV:", process.env.NODE_ENV);
console.log("[STARTUP] PORT:", process.env.PORT || "5000");
console.log("[STARTUP] OAuth Environment Variables Check:", {
  GOOGLE_CALLBACK_URL: process.env.GOOGLE_CALLBACK_URL || "❌ NOT_SET",
  APP_BASE_URL: process.env.APP_BASE_URL || "❌ NOT_SET",
  FRONTEND_URL: process.env.FRONTEND_URL || "❌ NOT_SET",
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ? "✅ SET" : "❌ NOT_SET",
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET ? "✅ SET" : "❌ NOT_SET",
  K_SERVICE: process.env.K_SERVICE || "NOT_SET",
  GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT || "NOT_SET",
});

const app = express();

// Trust proxy
app.set('trust proxy', true);

// Add minimal health check route IMMEDIATELY (before anything else)
// This ensures Cloud Run can verify the server is listening
app.get("/api/health", (_req: Request, res: Response) => {
  res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
});
console.log("[STARTUP] Health check route registered");

// Session configuration
// Note: SESSION_SECRET will be loaded from secrets cache during initialization
// For now, use environment variable with fallback (will be updated after secrets cache init)
let sessionSecret = process.env.SESSION_SECRET || "change-me-in-production";

app.use(
  session({
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: process.env.NODE_ENV === "production", // HTTPS only in production
      httpOnly: true,
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax", // Required for OAuth cross-site redirects
    },
  })
);

// Passport middleware is initialized in routes.ts

// Body parsing middleware
const limit = process.env.MAX_BODY_MB ? `${process.env.MAX_BODY_MB}mb` : '50mb';
app.use(express.json({ limit }));
app.use(express.urlencoded({ extended: false, limit }));

// Request logging
app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }
      if (logLine.length > 200) {
        logLine = logLine.slice(0, 199) + "…";
      }
      log(logLine);
    }
  });

  next();
});

// Start server listening FIRST, then initialize everything else
// This ensures Cloud Run health checks pass even if initialization fails
// Wrap in try-catch to catch any synchronous errors
console.log("[STARTUP] About to create HTTP server...");
let httpServer: ReturnType<typeof createServer>;
try {
  const port = parseInt(process.env.PORT || '5000', 10);
  console.log("[STARTUP] Creating HTTP server, port will be:", port);
  httpServer = createServer(app);
  console.log("[STARTUP] HTTP server created successfully");

  console.log("[STARTUP] Calling server.listen() on port", port, "host 0.0.0.0");
  const server = httpServer.listen(port, "0.0.0.0", () => {
    console.log(`[STARTUP] ✅✅✅ SERVER LISTENING CALLBACK FIRED ✅✅✅`);
    console.log(`[STARTUP] ✅ Server listening on port ${port} (0.0.0.0:${port})`);
    console.log(`[STARTUP] Health check available at: http://0.0.0.0:${port}/api/health`);
    // Force flush stdout
    process.stdout.write('', () => {});
  });
  
  server.on('error', (err: any) => {
    console.error("[STARTUP] ❌ Server listen error:", err);
    if (err.code === 'EADDRINUSE') {
      console.error(`[STARTUP] Port ${port} is already in use.`);
      process.exit(1);
    } else {
      console.error("[STARTUP] Unexpected listen error:", err);
      process.exit(1);
    }
  });
  
  console.log("[STARTUP] server.listen() called, waiting for callback...");
} catch (error: any) {
  console.error("[STARTUP] ❌ CRITICAL: Failed to start server:", error?.message || error);
  console.error("[STARTUP] Stack:", error?.stack);
  process.exit(1);
}

// Initialize everything else asynchronously after server is listening
(async () => {
  try {
    console.log("[STARTUP] Initializing services...");
    
    // Initialize secrets cache first (loads from Secret Manager or environment variables)
    try {
      const { initializeSecretsCache, getCachedSecret } = await import("./services/secretsCache.js");
      await initializeSecretsCache();
      // Update session secret from cache
      sessionSecret = getCachedSecret("SESSION_SECRET", "change-me-in-production");
      console.log("[STARTUP] ✅ Secrets cache initialized");
    } catch (error: any) {
      console.warn("[STARTUP] ⚠️  Secrets cache initialization warning:", error?.message || error);
      // Continue - will use environment variables as fallback
    }
    
    // Initialize database connection BEFORE routes/storage
    try {
      const { initializeDatabase } = await import("./db");
      await initializeDatabase();
      console.log("[STARTUP] ✅ Database initialized");
    } catch (error: any) {
      console.error("[STARTUP] ⚠️  Database initialization warning:", error?.message || error);
      // Continue - database might not be required for all endpoints
    }
    
    // Initialize storage service (will use local or GCS based on env vars)
    try {
      const { getStorageService } = await import("./services/storage");
      getStorageService(); // Initialize singleton
      console.log("[STARTUP] ✅ Storage service initialized");
    } catch (error: any) {
      console.warn("[STARTUP] ⚠️  Storage service initialization warning:", error?.message || error);
      // Continue even if storage service fails (will use local fallback)
    }
    
    // Register API routes (dynamic import to avoid blocking startup)
    try {
      const { registerRoutes } = await import("./routes");
      await registerRoutes(app);
      console.log("[STARTUP] ✅ Routes registered successfully");
    } catch (error: any) {
      // Check if this is an OAuth configuration error - these are CRITICAL
      const isOAuthError = error?.message?.includes("GOOGLE_CALLBACK_URL") || 
                          error?.message?.includes("Callback URL");
      
      if (isOAuthError) {
        console.error("[STARTUP] ❌❌❌ CRITICAL: OAuth configuration failed:", error?.message || error);
        console.error("[STARTUP] Stack:", error?.stack);
        console.error("[STARTUP] Server cannot start with broken OAuth configuration. Exiting...");
        process.exit(1); // Fail fast - OAuth misconfiguration is critical
      }
      
      console.error("[STARTUP] ⚠️  Route registration error:", error?.message || error);
      console.error("[STARTUP] Stack:", error?.stack);
      // Continue anyway for non-OAuth errors - server can still start and serve basic endpoints
      // Some routes may not work, but health checks should still work
    }

    // Setup Vite in development, serve static in production
    if (app.get("env") === "development") {
      console.log("[STARTUP] 🔧 Setting up Vite dev server...");
      try {
        const { setupVite } = await import("./vite");
        await setupVite(app, httpServer);
        console.log("[STARTUP] ✅ Vite dev server ready");
      } catch (error: any) {
        console.warn("[STARTUP] ⚠️  Vite setup warning:", error?.message || error);
      }
    } else {
      try {
        const { serveStatic } = await import("./vite");
        serveStatic(app);
        console.log("[STARTUP] ✅ Static files configured");
      } catch (error: any) {
        console.warn("[STARTUP] ⚠️  Static file setup warning:", error?.message || error);
      }
    }

    // Error handler must be last
    app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
      const status = err.status || err.statusCode || 500;
      const message = err.message || "Internal Server Error";
      res.status(status).json({ message });
      console.error("[ERROR]", err);
    });

    console.log("[STARTUP] ✅ Server initialization complete");
  } catch (error: any) {
    console.error("[STARTUP] ❌ Initialization error:", error?.message || error);
    console.error("[STARTUP] Stack:", error?.stack);
    // Don't exit - server is already listening and can serve health checks
  }
})();