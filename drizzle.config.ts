import { defineConfig } from "drizzle-kit";
import * as dotenv from "dotenv";

// Load environment variables from .env file
dotenv.config();

// Construct DATABASE_URL from POSTGRES_* environment variables or Google Secret Manager
// Note: For migrations, environment variables are typically used (local/dev environments)
// In production, ensure environment variables are set or use DATABASE_URL directly
function getDatabaseUrl(): string {
  // If DATABASE_URL is set directly, use it (backward compatibility)
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }

  // Get individual PostgreSQL components from environment variables
  // In production, these should be set via Cloud Run environment variables
  // which can be populated from Google Secret Manager using --set-secrets flag
  const user = process.env.POSTGRES_USER;
  const password = process.env.POSTGRES_PASSWORD;
  const host = process.env.POSTGRES_HOST;
  const port = process.env.POSTGRES_PORT || '5432';
  const database = process.env.POSTGRES_DB;

  // Validate required fields
  if (!user) {
    throw new Error(
      "POSTGRES_USER must be set in environment variables or Google Secret Manager. " +
      "For migrations, set it in your .env file or export it as an environment variable."
    );
  }

  if (!password) {
    throw new Error(
      "POSTGRES_PASSWORD must be set in environment variables or Google Secret Manager. " +
      "For migrations, set it in your .env file or export it as an environment variable."
    );
  }

  if (!database) {
    throw new Error(
      "POSTGRES_DB must be set in environment variables or Google Secret Manager. " +
      "For migrations, set it in your .env file or export it as an environment variable."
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
      "POSTGRES_HOST must be set in environment variables or Google Secret Manager, " +
      "or set POSTGRES_CONNECTION or POSTGRES_CONNECTION_NAME for Cloud SQL Unix socket. " +
      "For migrations, set it in your .env file or export it as an environment variable."
    );
  }

  // Construct PostgreSQL connection string with host:port
  return `postgresql://${user}:${password}@${host}:${port}/${database}`;
}

const databaseUrl = getDatabaseUrl();

const connectionName = process.env.DB_INSTANCE_CONNECTION_NAME || process.env.POSTGRES_CONNECTION || process.env.POSTGRES_CONNECTION_NAME;
if (connectionName) {
  console.log("[Drizzle] Using Cloud SQL Unix socket");
  console.log("[Drizzle] Connection name:", connectionName);
  console.log("[Drizzle] Expected socket path: /cloudsql/" + connectionName);
} else {
  console.log("[Drizzle] Using TCP/IP connection");
}

export default defineConfig({
  out: "./migrations",
  schema: "./shared/schema.ts",
  dialect: "postgresql",
  dbCredentials: {
    url: databaseUrl,
  },
});

