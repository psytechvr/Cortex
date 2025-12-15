import { getSecret } from "./secretManager";

/**
 * Secrets Cache
 * 
 * Caches secrets loaded from Secret Manager or environment variables.
 * Secrets are loaded asynchronously at server startup.
 */

interface SecretsCache {
  JWT_SECRET: string | null;
  ENCRYPTION_KEY: string | null;
  SESSION_SECRET: string | null;
  POSTGRES_USER: string | null;
  POSTGRES_PASSWORD: string | null;
  POSTGRES_HOST: string | null;
  POSTGRES_PORT: string | null;
  POSTGRES_DB: string | null;
}

const cache: SecretsCache = {
  JWT_SECRET: null,
  ENCRYPTION_KEY: null,
  SESSION_SECRET: null,
  POSTGRES_USER: null,
  POSTGRES_PASSWORD: null,
  POSTGRES_HOST: null,
  POSTGRES_PORT: null,
  POSTGRES_DB: null,
};

let initialized = false;
let initializationPromise: Promise<void> | null = null;

/**
 * Initialize secrets cache by loading from Secret Manager or environment variables
 */
export async function initializeSecretsCache(): Promise<void> {
  if (initialized) {
    return;
  }

  if (initializationPromise) {
    return initializationPromise;
  }

  initializationPromise = (async () => {
    try {
      console.log("[SecretsCache] Initializing secrets cache...");

      // Load secrets with fallback to environment variables
      const secretsToLoad = [
        "JWT_SECRET",
        "ENCRYPTION_KEY",
        "SESSION_SECRET",
        "POSTGRES_USER",
        "POSTGRES_PASSWORD",
        "POSTGRES_HOST",
        "POSTGRES_PORT",
        "POSTGRES_DB",
      ] as const;

      for (const secretName of secretsToLoad) {
        try {
          // Try Secret Manager first, fall back to environment variable
          const value = process.env[secretName] || await getSecret(secretName, "").catch(() => "");
          if (value) {
            cache[secretName] = value;
          } else {
            // Use default for some secrets if not found
            if (secretName === "JWT_SECRET" || secretName === "SESSION_SECRET") {
              cache[secretName] = "change-me-in-production";
              console.warn(`[SecretsCache] ${secretName} not found, using default (insecure for production)`);
            }
          }
        } catch (error: any) {
          console.warn(`[SecretsCache] Failed to load ${secretName}:`, error.message);
          // Fall back to environment variable or default
          cache[secretName] = process.env[secretName] || 
            (secretName === "JWT_SECRET" || secretName === "SESSION_SECRET" 
              ? "change-me-in-production" 
              : null);
        }
      }

      initialized = true;
      console.log("[SecretsCache] Secrets cache initialized");
    } catch (error: any) {
      console.error("[SecretsCache] Error initializing secrets cache:", error);
      // Still mark as initialized to prevent infinite loops
      initialized = true;
    }
  })();

  return initializationPromise;
}

/**
 * Get a secret from cache (synchronous after initialization)
 */
export function getCachedSecret(secretName: keyof SecretsCache, defaultValue?: string): string {
  const value = cache[secretName];
  if (value) {
    return value;
  }
  
  // Fallback to environment variable
  const envValue = process.env[secretName];
  if (envValue) {
    return envValue;
  }

  if (defaultValue !== undefined) {
    return defaultValue;
  }

  throw new Error(
    `Secret "${secretName}" not found in cache or environment variables. ` +
    `Ensure secrets are initialized by calling initializeSecretsCache() at startup.`
  );
}

/**
 * Check if secrets cache is initialized
 */
export function isInitialized(): boolean {
  return initialized;
}

