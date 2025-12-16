/**
 * Seed default subscription plans and credit costs
 * Run this after database migration
 */
import { storage } from "../storage";

async function seedDefaultData() {
  console.log("[Seed] Starting default data seeding...");

  try {
    // Create default subscription plans
    const plans = [
      { name: "Starter", monthlyCredits: 100 },
      { name: "Basic", monthlyCredits: 500 },
      { name: "Pro", monthlyCredits: 2000 },
      { name: "Enterprise", monthlyCredits: 10000 },
    ];

    for (const plan of plans) {
      const existing = await storage.getSubscriptionPlans();
      const found = existing.find((p) => p.name === plan.name);
      if (!found) {
        await storage.createSubscriptionPlan({
          ...plan,
          active: true,
        });
        console.log(`[Seed] Created subscription plan: ${plan.name}`);
      } else {
        console.log(`[Seed] Subscription plan already exists: ${plan.name}`);
      }
    }

    // Create default block credit costs
    const blockCosts = [
      { blockType: "multiple_choice", creditCost: 1 },
      { blockType: "multi_select", creditCost: 1 },
      { blockType: "free_text", creditCost: 2 },
      { blockType: "audio_response", creditCost: 3 },
      { blockType: "video_response", creditCost: 5 },
      { blockType: "media_stimulus", creditCost: 2 },
      { blockType: "coding_block", creditCost: 3 },
      { blockType: "latex_block", creditCost: 2 },
      { blockType: "comparison_block", creditCost: 4 },
    ];

    for (const cost of blockCosts) {
      await storage.upsertBlockCreditCost(cost.blockType, cost.creditCost);
      console.log(`[Seed] Set credit cost for ${cost.blockType}: ${cost.creditCost}`);
    }

    // Create default proctoring credit costs
    const proctoringCosts = [
      { feature: "video_proctoring", creditCost: 2 },
      { feature: "liveness_check", creditCost: 1 },
    ];

    for (const cost of proctoringCosts) {
      await storage.upsertProctoringCreditCost(cost.feature, cost.creditCost);
      console.log(`[Seed] Set credit cost for ${cost.feature}: ${cost.creditCost}`);
    }

    console.log("[Seed] ✅ Default data seeding completed!");
  } catch (error: any) {
    console.error("[Seed] ❌ Error seeding default data:", error);
    throw error;
  }
}

// Run if called directly
if (require.main === module) {
  seedDefaultData()
    .then(() => {
      console.log("[Seed] Done!");
      process.exit(0);
    })
    .catch((error) => {
      console.error("[Seed] Failed:", error);
      process.exit(1);
    });
}

export { seedDefaultData };

