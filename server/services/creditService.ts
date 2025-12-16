import { storage } from "../storage";
import type { Assessment, Block } from "../../shared/schema";

/**
 * Calculate total credit cost for an assessment submission
 * @param assessment - The assessment being submitted
 * @param blocks - Array of blocks in the assessment
 * @returns Total credit cost
 */
export async function calculateSubmissionCost(
  assessment: Assessment,
  blocks: Block[]
): Promise<number> {
  let totalCost = 0;

  // Get platform settings to get default video resolution
  const platformSettings = await storage.getPlatformSettings(assessment.clientId);

  // Get block credit costs
  const blockCosts = await storage.getBlockCreditCosts();
  const blockCostMap = new Map(blockCosts.map(cost => [cost.blockType, cost.creditCost]));

  // Sum block costs and add video resolution costs
  for (const block of blocks) {
    const blockCost = blockCostMap.get(block.type) || 1; // Default to 1 credit if not configured
    totalCost += blockCost;

    // Add video resolution credit costs for video_response blocks
    if (block.type === "video_response") {
      // Get resolution from block config (override) or platform settings (global default)
      const resolution = (block.config?.videoResolution as "480p" | "720p" | "1080p" | undefined) 
        || (platformSettings?.videoRecordingResolution as "480p" | "720p" | "1080p" | undefined)
        || "480p";
      
      // Add credits based on resolution
      if (resolution === "720p") {
        totalCost += 1; // +1 credit for 720p
      } else if (resolution === "1080p") {
        totalCost += 2; // +2 credits for 1080p
      }
      // 480p adds 0 credits (no extra cost)
    }
  }

  // Add proctoring costs if enabled
  const proctoringCosts = await storage.getProctoringCreditCosts();
  const proctoringCostMap = new Map(proctoringCosts.map(cost => [cost.feature, cost.creditCost]));

  if (assessment.settings?.enableProctoring) {
    const videoProctoringCost = proctoringCostMap.get("video_proctoring") || 2; // Default 2 credits
    totalCost += videoProctoringCost;
  }

  if (assessment.settings?.enableLivenessCheck) {
    const livenessCost = proctoringCostMap.get("liveness_check") || 1; // Default 1 credit
    totalCost += livenessCost;
  }

  return totalCost;
}

/**
 * Check if client has sufficient credits
 * @param clientId - Client ID
 * @param requiredAmount - Required credit amount
 * @returns Object with hasEnough (boolean) and currentBalance (number)
 */
export async function checkCreditBalance(
  clientId: string,
  requiredAmount: number
): Promise<{ hasEnough: boolean; currentBalance: number }> {
  const clientCredits = await storage.getClientCredits(clientId);
  const currentBalance = clientCredits?.balance || 0;
  return {
    hasEnough: currentBalance >= requiredAmount,
    currentBalance,
  };
}

/**
 * Deduct credits from client account
 * @param clientId - Client ID
 * @param amount - Amount to deduct (positive number)
 * @param referenceType - Type of reference ("assessment_submission", "manual", etc.)
 * @param referenceId - ID of related entity (e.g., submission ID)
 * @param description - Optional description
 * @returns Updated credit balance
 */
export async function deductCredits(
  clientId: string,
  amount: number,
  referenceType: string,
  referenceId?: string,
  description?: string
): Promise<number> {
  const clientCredits = await storage.getClientCredits(clientId);
  if (!clientCredits) {
    throw new Error(`Client credits not found for client ${clientId}`);
  }

  const newBalance = clientCredits.balance - amount;
  if (newBalance < 0) {
    throw new Error(`Insufficient credits. Current balance: ${clientCredits.balance}, Required: ${amount}`);
  }

  // Update balance
  await storage.updateClientCreditsBalance(clientId, newBalance);

  // Create transaction record
  await storage.createCreditTransaction({
    clientId,
    type: "deduction",
    amount: -amount, // Negative for deduction
    balanceAfter: newBalance,
    referenceType,
    referenceId,
    description: description || `Deducted ${amount} credits for ${referenceType}`,
  });

  return newBalance;
}

/**
 * Add credits to client account (for purchases or adjustments)
 * @param clientId - Client ID
 * @param amount - Amount to add (positive number)
 * @param type - Transaction type ("purchase" or "adjustment")
 * @param referenceType - Type of reference ("purchase", "manual", etc.)
 * @param referenceId - ID of related entity
 * @param description - Optional description
 * @returns Updated credit balance
 */
export async function addCredits(
  clientId: string,
  amount: number,
  type: "purchase" | "adjustment",
  referenceType: string,
  referenceId?: string,
  description?: string
): Promise<number> {
  let clientCredits = await storage.getClientCredits(clientId);
  
  // Create credits record if it doesn't exist
  if (!clientCredits) {
    clientCredits = await storage.createClientCredits({
      clientId,
      balance: 0,
    });
  }

  const newBalance = clientCredits.balance + amount;

  // Update balance
  await storage.updateClientCreditsBalance(clientId, newBalance);

  // Create transaction record
  await storage.createCreditTransaction({
    clientId,
    type,
    amount, // Positive for addition
    balanceAfter: newBalance,
    referenceType,
    referenceId,
    description: description || `Added ${amount} credits via ${type}`,
  });

  return newBalance;
}

/**
 * Refill monthly credits based on subscription plan
 * @param clientId - Client ID
 * @returns Updated credit balance
 */
export async function refillMonthlyCredits(clientId: string): Promise<number> {
  const subscription = await storage.getSubscriptionByClientId(clientId);
  if (!subscription || subscription.status !== "active") {
    throw new Error(`No active subscription found for client ${clientId}`);
  }

  const plan = await storage.getSubscriptionPlan(subscription.planId);
  if (!plan) {
    throw new Error(`Subscription plan not found: ${subscription.planId}`);
  }

  const creditsToAdd = plan.monthlyCredits;
  const now = new Date();
  const nextRefill = new Date(now);
  nextRefill.setMonth(nextRefill.getMonth() + 1);

  // Add credits
  const newBalance = await addCredits(
    clientId,
    creditsToAdd,
    "purchase", // Using "purchase" type for refills
    "subscription",
    subscription.id,
    `Monthly credit refill: ${creditsToAdd} credits from ${plan.name} plan`
  );

  // Update next refill date
  let clientCredits = await storage.getClientCredits(clientId);
  if (clientCredits) {
    await storage.updateClientCredits(clientId, {
      lastRefillAt: now,
      nextRefillAt: nextRefill,
    });
  }

  return newBalance;
}

/**
 * Purchase credits (for manual purchases)
 * @param clientId - Client ID
 * @param amount - Amount of credits to purchase
 * @param description - Optional description
 * @returns Updated credit balance
 */
export async function purchaseCredits(
  clientId: string,
  amount: number,
  description?: string
): Promise<number> {
  return await addCredits(
    clientId,
    amount,
    "purchase",
    "purchase",
    undefined,
    description || `Purchased ${amount} credits`
  );
}

