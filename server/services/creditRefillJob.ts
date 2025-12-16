import { storage } from "../storage";
import { refillMonthlyCredits } from "./creditService";

/**
 * Monthly credit refill job
 * Should be run via cron or Cloud Scheduler on a monthly schedule
 * Refills credits for all active subscriptions based on their plan
 */
export async function runMonthlyCreditRefill(): Promise<{
  processed: number;
  successful: number;
  failed: number;
  errors: Array<{ clientId: string; error: string }>;
}> {
  console.log("[CreditRefill] Starting monthly credit refill job...");
  
  const results = {
    processed: 0,
    successful: 0,
    failed: 0,
    errors: [] as Array<{ clientId: string; error: string }>,
  };

  try {
    // Get all active subscriptions
    const activeSubscriptions = await storage.getActiveSubscriptions();
    console.log(`[CreditRefill] Found ${activeSubscriptions.length} active subscriptions`);

    for (const subscription of activeSubscriptions) {
      results.processed++;
      
      try {
        // Check if it's time to refill (current date >= next refill date)
        const clientCredits = await storage.getClientCredits(subscription.clientId);
        const now = new Date();
        
        if (clientCredits?.nextRefillAt && new Date(clientCredits.nextRefillAt) > now) {
          console.log(`[CreditRefill] Skipping client ${subscription.clientId} - next refill at ${clientCredits.nextRefillAt}`);
          continue;
        }

        // Refill credits
        await refillMonthlyCredits(subscription.clientId);
        results.successful++;
        console.log(`[CreditRefill] ✅ Refilled credits for client ${subscription.clientId}`);
      } catch (error: any) {
        results.failed++;
        const errorMsg = error?.message || "Unknown error";
        results.errors.push({
          clientId: subscription.clientId,
          error: errorMsg,
        });
        console.error(`[CreditRefill] ❌ Failed to refill credits for client ${subscription.clientId}:`, errorMsg);
      }
    }

    console.log(`[CreditRefill] Job completed: ${results.successful} successful, ${results.failed} failed`);
    return results;
  } catch (error: any) {
    console.error("[CreditRefill] Fatal error in credit refill job:", error);
    throw error;
  }
}

/**
 * Manual trigger for credit refill (for testing or one-off runs)
 */
export async function triggerCreditRefill(clientId?: string): Promise<void> {
  if (clientId) {
    // Refill for specific client
    await refillMonthlyCredits(clientId);
    console.log(`[CreditRefill] Manually refilled credits for client ${clientId}`);
  } else {
    // Refill for all active subscriptions
    await runMonthlyCreditRefill();
  }
}

