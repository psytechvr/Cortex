/**
 * Generate random 3-step verification prompts for liveness check
 */

const ALL_PROMPTS = [
  "Get closer to the camera",
  "Move farther away from the camera",
  "Look slightly to your left",
  "Look slightly to your right",
  "Open mouth wide",
  "Smile",
  "Look up",
  "Look down",
] as const;

export type Prompt = typeof ALL_PROMPTS[number];

/**
 * Generate a random set of 3 unique prompts
 */
export function generateRandomPrompts(): Prompt[] {
  const shuffled = [...ALL_PROMPTS].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, 3) as Prompt[];
}

/**
 * Get prompt duration in milliseconds
 * Each prompt should be displayed long enough for users to understand and perform the action
 */
export function getPromptDuration(): number {
  return 3000; // 3 seconds per prompt - gives users time to understand and perform the action
}

/**
 * Get total recording duration based on number of prompts
 */
export function getTotalDuration(promptCount: number = 3): number {
  return promptCount * getPromptDuration() + 500; // Add 500ms buffer
}

