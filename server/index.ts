import * as dotenv from "dotenv";
import express, { type Request, Response, NextFunction } from "express";
import { createServer } from "http";
import session from "express-session";
// Don't import routes at top level - use dynamic import to avoid blocking startup
// import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
// Auth0 is configured in routes.ts

// Load environment variables from .env file
dotenv.config();

// Log startup immediately
console.log("[STARTUP] Server starting...");
console.log("[STARTUP] NODE_ENV:", process.env.NODE_ENV);
console.log("[STARTUP] PORT:", process.env.PORT || "5000");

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
app.use(
  session({
    secret: process.env.SESSION_SECRET || "change-me-in-production",
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: process.env.NODE_ENV === "production", // HTTPS only in production
      httpOnly: true,
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    },
  })
);

// Auth0 middleware is initialized in routes.ts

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
let httpServer: ReturnType<typeof createServer>;
try {
  const port = parseInt(process.env.PORT || '5000', 10);
  httpServer = createServer(app);

  console.log("[STARTUP] Starting HTTP server on port", port);
  httpServer.listen(port, "0.0.0.0", () => {
    console.log(`[STARTUP] ✅ Server listening on port ${port} (0.0.0.0:${port})`);
    console.log(`[STARTUP] Health check available at: http://0.0.0.0:${port}/api/health`);
    // Flush stdout to ensure logs are visible
    if (process.stdout.isTTY) {
      process.stdout.write('');
    }
  }).on('error', (err: any) => {
    console.error("[STARTUP] ❌ Failed to start server:", err);
    if (err.code === 'EADDRINUSE') {
      console.error(`[STARTUP] Port ${port} is already in use.`);
      process.exit(1);
    } else {
      console.error("[STARTUP] Unexpected error:", err);
      process.exit(1);
    }
  });
} catch (error: any) {
  console.error("[STARTUP] ❌ CRITICAL: Failed to start server:", error?.message || error);
  console.error("[STARTUP] Stack:", error?.stack);
  process.exit(1);
}

// Initialize everything else asynchronously after server is listening
(async () => {
  try {
    console.log("[STARTUP] Initializing services...");
    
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
      console.error("[STARTUP] ⚠️  Route registration error:", error?.message || error);
      console.error("[STARTUP] Stack:", error?.stack);
      // Continue anyway - server can still start and serve basic endpoints
      // Some routes may not work, but health checks should still work
    }

    // Setup Vite in development, serve static in production
    if (app.get("env") === "development") {
      console.log("[STARTUP] 🔧 Setting up Vite dev server...");
      try {
        await setupVite(app, httpServer);
        console.log("[STARTUP] ✅ Vite dev server ready");
      } catch (error: any) {
        console.warn("[STARTUP] ⚠️  Vite setup warning:", error?.message || error);
      }
    } else {
      try {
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

