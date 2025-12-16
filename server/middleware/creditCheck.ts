import type { Request, Response, NextFunction } from "express";
import { storage } from "../storage";
import { calculateSubmissionCost, checkCreditBalance } from "../services/creditService";

/**
 * Middleware to check if client has sufficient credits before allowing submission
 * Should be used before the submission route handler
 */
export async function requireSufficientCredits(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { publicUrl } = req.params;
    
    // Get assessment
    const assessment = await storage.getAssessmentByPublicUrl(publicUrl);
    if (!assessment) {
      res.status(404).json({ error: "Assessment not found" });
      return;
    }

    // Get blocks for the assessment
    const blocks = await storage.getBlocks(assessment.id);

    // Calculate credit cost
    const requiredCredits = await calculateSubmissionCost(assessment, blocks);

    // Check balance
    const { hasEnough, currentBalance } = await checkCreditBalance(
      assessment.clientId,
      requiredCredits
    );

    if (!hasEnough) {
      res.status(402).json({
        error: "Insufficient credits",
        message: `This assessment requires ${requiredCredits} credits, but you only have ${currentBalance} credits remaining.`,
        required: requiredCredits,
        current: currentBalance,
      });
      return;
    }

    // Attach credit info to request for use in route handler
    (req as any).creditCost = requiredCredits;
    (req as any).assessment = assessment;
    
    next();
  } catch (error: any) {
    console.error("[CreditCheck] Error checking credits:", error);
    res.status(500).json({ error: "Failed to check credit balance", details: error.message });
  }
}

