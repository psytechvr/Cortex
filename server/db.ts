import * as dotenv from "dotenv";
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from "../shared/schema";

// Load environment variables from .env file
dotenv.config();

// Construct DATABASE_URL from POSTGRES_* environment variables (from Doppler)
function getDatabaseUrl(): string {
  // If DATABASE_URL is set directly, use it (backward compatibility)
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }

  // Get individual PostgreSQL components from environment (Doppler)
  const user = process.env.POSTGRES_USER;
  const password = process.env.POSTGRES_PASSWORD;
  const host = process.env.POSTGRES_HOST;
  const port = process.env.POSTGRES_PORT || '5432';
  const database = process.env.POSTGRES_DB;

  // Validate required fields
  if (!user) {
    throw new Error(
      "POSTGRES_USER must be set in Doppler environment variables."
    );
  }

  if (!password) {
    throw new Error(
      "POSTGRES_PASSWORD must be set in Doppler environment variables."
    );
  }

  if (!database) {
    throw new Error(
      "POSTGRES_DB must be set in Doppler environment variables."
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
      "POSTGRES_HOST must be set in Doppler environment variables, or set POSTGRES_CONNECTION or POSTGRES_CONNECTION_NAME for Cloud SQL Unix socket."
    );
  }

  // Construct PostgreSQL connection string with host:port
  return `postgresql://${user}:${password}@${host}:${port}/${database}`;
}

// Initialize database connection with error handling
// This allows the server to start even if database connection fails
let databaseUrl: string | null = null;
let _pool: Pool | null = null;
let _db: ReturnType<typeof drizzle> | null = null;

try {
  databaseUrl = getDatabaseUrl();
  console.log("[DB] Database URL constructed successfully");
  
  const connectionName = process.env.DB_INSTANCE_CONNECTION_NAME || process.env.POSTGRES_CONNECTION || process.env.POSTGRES_CONNECTION_NAME;
  if (connectionName) {
    console.log("[DB] Expected socket path: /cloudsql/" + connectionName);
    
    // For Unix socket connections, configure Pool explicitly
    // This ensures the pg library uses the Unix socket instead of trying TCP/IP
    const user = process.env.POSTGRES_USER!;
    const password = process.env.POSTGRES_PASSWORD!;
    const database = process.env.POSTGRES_DB!;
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
  console.log("[DB] Database connection pool initialized");
} catch (error: any) {
  console.error("[DB] ⚠️  Database connection initialization failed:", error.message);
  console.error("[DB] Server will start, but database operations will fail until connection is configured.");
  // Don't throw - allow server to start without database
}

// Export pool and db - will be null if initialization failed
// This allows the server to start, but database operations will fail
export const pool = _pool!;
export const db = _db!;

