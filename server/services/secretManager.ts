import { SecretManagerServiceClient } from "@google-cloud/secret-manager";

/**
 * Secret Manager Service
 * 
 * Fetches secrets from Google Secret Manager in production,
 * falls back to environment variables for local development.
 * 
 * Usage:
 *   const dbPassword = await getSecret("POSTGRES_PASSWORD");
 *   const jwtSecret = await getSecret("JWT_SECRET");
 */

let secretClient: SecretManagerServiceClient | null = null;
let projectId: string | null = null;
let useSecretManager: boolean = false;

// Initialize Secret Manager client (only in production/GCP)
function initializeSecretManager(): void {
  // Only use Secret Manager if we're in a GCP environment
  // Check for GCP environment indicators
  const isGCP = 
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    process.env.K_SERVICE || // Cloud Run service
    process.env.FUNCTION_TARGET || // Cloud Functions
    process.env.GAE_SERVICE; // App Engine

  if (isGCP) {
    try {
      projectId = 
        process.env.GOOGLE_CLOUD_PROJECT ||
        process.env.GCP_PROJECT ||
        process.env.GCLOUD_PROJECT ||
        null;

      if (projectId) {
        secretClient = new SecretManagerServiceClient();
        useSecretManager = true;
        console.log("[SecretManager] Initialized for Google Cloud Secret Manager");
        console.log("[SecretManager] Project ID:", projectId);
      } else {
        console.warn("[SecretManager] GCP environment detected but no project ID found. Using environment variables.");
      }
    } catch (error: any) {
      console.warn("[SecretManager] Failed to initialize Secret Manager client:", error.message);
      console.warn("[SecretManager] Falling back to environment variables.");
      useSecretManager = false;
    }
  } else {
    console.log("[SecretManager] Local development mode - using environment variables");
    useSecretManager = false;
  }
}

// Initialize on module load
initializeSecretManager();

/**
 * Get a secret value from Google Secret Manager or environment variable
 * 
 * @param secretName - The name of the secret (e.g., "POSTGRES_PASSWORD", "JWT_SECRET")
 * @param defaultValue - Optional default value if secret is not found
 * @returns The secret value
 * @throws Error if secret is required but not found
 */
export async function getSecret(
  secretName: string,
  defaultValue?: string
): Promise<string> {
  // In local development or if Secret Manager is not available, use environment variables
  if (!useSecretManager || !secretClient || !projectId) {
    const envValue = process.env[secretName];
    if (envValue) {
      return envValue;
    }
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    throw new Error(
      `Secret "${secretName}" not found in environment variables. ` +
      `Set ${secretName} in your .env file or configure it in Google Secret Manager.`
    );
  }

  // In production, fetch from Secret Manager
  try {
    const name = `projects/${projectId}/secrets/${secretName}/versions/latest`;
    const [version] = await secretClient.accessSecretVersion({ name });
    
    if (!version.payload?.data) {
      if (defaultValue !== undefined) {
        return defaultValue;
      }
      throw new Error(`Secret "${secretName}" not found in Secret Manager`);
    }

    const secretValue = version.payload.data.toString();
    return secretValue;
  } catch (error: any) {
    // If secret doesn't exist in Secret Manager, try environment variable as fallback
    const envValue = process.env[secretName];
    if (envValue) {
      console.warn(
        `[SecretManager] Secret "${secretName}" not found in Secret Manager, using environment variable as fallback`
      );
      return envValue;
    }

    if (defaultValue !== undefined) {
      return defaultValue;
    }

    throw new Error(
      `Secret "${secretName}" not found in Secret Manager or environment variables. ` +
      `Create the secret in Google Secret Manager or set ${secretName} in environment variables.`
    );
  }
}

/**
 * Get multiple secrets at once
 * 
 * @param secretNames - Array of secret names to fetch
 * @returns Object with secret names as keys and values as values
 */
export async function getSecrets(
  secretNames: string[]
): Promise<Record<string, string>> {
  const secrets: Record<string, string> = {};
  
  await Promise.all(
    secretNames.map(async (name) => {
      try {
        secrets[name] = await getSecret(name);
      } catch (error: any) {
        console.error(`[SecretManager] Failed to get secret "${name}":`, error.message);
        throw error;
      }
    })
  );

  return secrets;
}

/**
 * Check if Secret Manager is being used (vs environment variables)
 */
export function isUsingSecretManager(): boolean {
  return useSecretManager;
}

