import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { getCachedSecret } from "../services/secretsCache.js";

// Get JWT secret from cache (initialized at server startup)
function getJWTSecret(): string {
  return getCachedSecret("JWT_SECRET", "change-me-in-production");
}

// Log environment on module load
console.log("[AUTH] NODE_ENV:", process.env.NODE_ENV);
console.log("[AUTH] DEV_CLIENT_ID:", process.env.DEV_CLIENT_ID || "dev-client-id (default)");

export interface AuthUser {
  id: string;
  email: string;
  clientId: string;
  role: string;
}

export function generateToken(payload: AuthUser): string {
  return jwt.sign(payload, getJWTSecret(), { expiresIn: "7d" });
}

export async function authenticateToken(req: Request & { user?: AuthUser }, res: Response, next: NextFunction) {
  // In development, always allow bypassing auth with a dev clientId
  const isDevelopment = process.env.NODE_ENV === "development" || process.env.NODE_ENV === undefined;
  
  if (isDevelopment) {
    // Always use mock user in development, regardless of token
    req.user = {
      id: "dev-user",
      email: "dev@example.com",
      clientId: process.env.DEV_CLIENT_ID || "dev-client-id",
      role: "owner",
    };
    return next();
  }

  // Production: require valid token
  const authHeader = req.headers["authorization"];
  console.log("[AUTH] Authorization header:", authHeader ? `${authHeader.substring(0, 20)}...` : "missing");
  
  const token = authHeader && authHeader.split(" ")[1];
  const jwtSecret = getJWTSecret();
  console.log("[AUTH] Token extracted:", token ? `${token.substring(0, 20)}...` : "missing");
  console.log("[AUTH] JWT_SECRET configured:", jwtSecret !== "change-me-in-production" ? "YES" : "NO (using default)");

  if (!token) {
    console.error("[AUTH] No token provided in Authorization header");
    return res.status(401).json({ error: "Authentication required" });
  }

  try {
    const decoded = jwt.verify(token, jwtSecret) as AuthUser;
    console.log("[AUTH] Token verified successfully, user:", decoded.email);
    
    // Verify that the user actually belongs to the clientId in the token
    // If not, use the first client they belong to (handles case where user was added to new client)
    const { storage } = await import("../storage.js");
    const userClients = await storage.getClientUsersForUser(decoded.id);
    
    if (userClients.length > 0) {
      const matchingClient = userClients.find(cu => cu.clientId === decoded.clientId);
      if (matchingClient) {
        // User belongs to the clientId in the token, use it
        req.user = {
          ...decoded,
          clientId: decoded.clientId,
          role: matchingClient.role,
        };
      } else {
        // User doesn't belong to the clientId in the token, use first client
        req.user = {
          ...decoded,
          clientId: userClients[0].clientId,
          role: userClients[0].role,
        };
        console.log(`[AUTH] User ${decoded.email} doesn't belong to clientId ${decoded.clientId} in token, using ${userClients[0].clientId} instead`);
      }
    } else {
      // User has no clients, use the token's clientId (might be invalid, but let the route handle it)
      req.user = decoded;
    }
    
    next();
  } catch (error: any) {
    console.error("[AUTH] Token verification failed:", error.message);
    console.error("[AUTH] Error details:", error.name);
    return res.status(403).json({ error: "Invalid or expired token", details: error.message });
  }
}

