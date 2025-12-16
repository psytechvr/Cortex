import * as dotenv from "dotenv";
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from "../shared/schema";

// Load environment variables from .env file
dotenv.config();

// Construct DATABASE_URL from POSTGRES_* environment variables or Google Secret Manager
async function getDatabaseUrl(): Promise<string> {
  // If DATABASE_URL is set directly, use it (backward compatibility)
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }

  // Import Secret Manager (dynamic import to avoid circular dependencies)
  const { getSecret } = await import("./services/secretManager.js");

  // Get individual PostgreSQL components from Secret Manager or environment variables
  const user = process.env.POSTGRES_USER || await getSecret("POSTGRES_USER", "").catch(() => "");
  const password = process.env.POSTGRES_PASSWORD || await getSecret("POSTGRES_PASSWORD", "").catch(() => "");
  const host = process.env.POSTGRES_HOST || await getSecret("POSTGRES_HOST", "").catch(() => "");
  const port = process.env.POSTGRES_PORT || await getSecret("POSTGRES_PORT", "5432").catch(() => "5432");
  const database = process.env.POSTGRES_DB || await getSecret("POSTGRES_DB", "").catch(() => "");

  // Validate required fields
  if (!user) {
    throw new Error(
      "POSTGRES_USER must be set in Google Secret Manager or environment variables."
    );
  }

  if (!password) {
    throw new Error(
      "POSTGRES_PASSWORD must be set in Google Secret Manager or environment variables."
    );
  }

  if (!database) {
    throw new Error(
      "POSTGRES_DB must be set in Google Secret Manager or environment variables."
    );
  }

  // Check if using Cloud SQL Unix socket (POSTGRES_CONNECTION or POSTGRES_CONNECTION_NAME provided)
  // Support both names for compatibility
  const connectionName = process.env.DB_INSTANCE_CONNECTION_NAME || process.env.POSTGRES_CONNECTION || process.env.POSTGRES_CONNECTION_NAME;
  if (connectionName) {
    // Use Unix socket format for Cloud Run (recommended when Public IP is disabled)
    return `postgresql://${user}:${password}@/${database}?host=/cloudsql/${connectionName}`;
  }

  // Otherwise, use host:port format (for VPC/internal connections)
  if (!host) {
    throw new Error(
      "POSTGRES_HOST must be set in Google Secret Manager or environment variables, or set POSTGRES_CONNECTION or POSTGRES_CONNECTION_NAME for Cloud SQL Unix socket."
    );
  }

  // Construct PostgreSQL connection string with host:port
  return `postgresql://${user}:${password}@${host}:${port}/${database}`;
}

// Database connection state
let _pool: Pool | null = null;
let _db: ReturnType<typeof drizzle> | null = null;
let _initPromise: Promise<void> | null = null;
let _initialized = false;

// Initialize database connection
export async function initializeDatabase(): Promise<void> {
  // Return existing promise if initialization is in progress
  if (_initPromise) {
    return _initPromise;
  }

  // Skip if already initialized
  if (_initialized && _db) {
    return;
  }

  _initPromise = (async () => {
    try {
      const databaseUrl = await getDatabaseUrl();
      console.log("[DB] Database URL constructed successfully");
      
      const connectionName = process.env.DB_INSTANCE_CONNECTION_NAME || process.env.POSTGRES_CONNECTION || process.env.POSTGRES_CONNECTION_NAME;
      if (connectionName) {
        console.log("[DB] Expected socket path: /cloudsql/" + connectionName);
        
        // For Unix socket connections, we need to get credentials from Secret Manager
        const { getSecret } = await import("./services/secretManager.js");
        const user = process.env.POSTGRES_USER || await getSecret("POSTGRES_USER", "").catch(() => "");
        const password = process.env.POSTGRES_PASSWORD || await getSecret("POSTGRES_PASSWORD", "").catch(() => "");
        const database = process.env.POSTGRES_DB || await getSecret("POSTGRES_DB", "").catch(() => "");
        
        if (!user || !password || !database) {
          throw new Error("Missing required database credentials for Unix socket connection");
        }
        
        const socketPath = `/cloudsql/${connectionName}`;
        
        _pool = new Pool({
          user,
          password,
          database,
          host: socketPath,
        });
        console.log("[DB] Pool configured for Unix socket connection at:", socketPath);
      } else {
        _pool = new Pool({ connectionString: databaseUrl });
      }
      
      _db = drizzle(_pool, { schema });
      _initialized = true;
      console.log("[DB] ✅ Database connection pool initialized");
    } catch (error: any) {
      console.error("[DB] ⚠️  Database connection initialization failed:", error.message);
      console.error("[DB] Server will start, but database operations will fail until connection is configured.");
      // Don't throw - allow server to start without database
    }
  })();

  return _initPromise;
}

// Get database instance (ensures initialization)
export async function getDb(): Promise<ReturnType<typeof drizzle>> {
  if (!_initialized || !_db) {
    await initializeDatabase();
  }
  if (!_db) {
    throw new Error("Database not initialized. Check database configuration.");
  }
  return _db;
}

// Get pool instance (ensures initialization)
export async function getPool(): Promise<Pool> {
  if (!_initialized || !_pool) {
    await initializeDatabase();
  }
  if (!_pool) {
    throw new Error("Database pool not initialized. Check database configuration.");
  }
  return _pool;
}

// Synchronous exports for backward compatibility
// These will be null until initializeDatabase() is called
export const pool = new Proxy({} as Pool, {
  get(_, prop) {
    if (!_pool) {
      throw new Error("Database pool not initialized. Call initializeDatabase() first.");
    }
    return (_pool as any)[prop];
  }
});

export const db = new Proxy({} as ReturnType<typeof drizzle>, {
  get(_, prop) {
    if (!_db) {
      throw new Error("Database not initialized. Call initializeDatabase() first or use getDb().");
    }
    return (_db as any)[prop];
  }
});

// Start initialization immediately (don't block module load)
initializeDatabase().catch(err => {
  console.error("[DB] Background initialization failed:", err.message);
});
