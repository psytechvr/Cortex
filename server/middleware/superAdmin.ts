import type { Request, Response, NextFunction } from "express";
import { storage } from "../storage";

/**
 * Middleware to require super admin access
 * Checks if the authenticated user has is_super_admin flag set to true
 */
export async function requireSuperAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Get user from request (set by authenticateToken middleware)
    const user = (req as any).user;
    if (!user) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    // Check if user is super admin
    const isSuperAdmin = await storage.isSuperAdmin(user.id);
    if (!isSuperAdmin) {
      res.status(403).json({ error: "Super admin access required" });
      return;
    }

    next();
  } catch (error: any) {
    console.error("[SuperAdmin] Error checking super admin status:", error);
    res.status(500).json({ error: "Failed to verify super admin access", details: error.message });
  }
}

