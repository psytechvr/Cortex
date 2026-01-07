import { storage } from "../storage";
import { decryptApiKey, isEncrypted } from "../utils/encryption";

export interface LLMModel {
  id: string;
  name: string;
  provider: "openai" | "googleGemini" | "openRouter";
}

/**
 * Fetch available models from OpenAI
 */
async function fetchOpenAIModels(apiKey: string): Promise<LLMModel[]> {
  // Validate API key before making the call
  if (!apiKey || apiKey.trim() === "") {
    console.error("[LLMService] OpenAI API key is empty or invalid");
    return [
      { id: "gpt-4o", name: "GPT-4o", provider: "openai" },
      { id: "gpt-4-turbo", name: "GPT-4 Turbo", provider: "openai" },
      { id: "gpt-4", name: "GPT-4", provider: "openai" },
      { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo", provider: "openai" },
    ];
  }

  try {
    console.log("[LLMService] Fetching OpenAI models from API...");
    const response = await fetch("https://api.openai.com/v1/models", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => response.statusText);
      console.error(`[LLMService] OpenAI models fetch failed with status ${response.status}:`, errorText);
      console.error(`[LLMService] Response headers:`, Object.fromEntries(response.headers.entries()));
      
      // Return default models if API call fails - only use models that actually exist
      console.warn("[LLMService] Using default OpenAI models due to API error");
      return [
        { id: "gpt-4o", name: "GPT-4o", provider: "openai" },
        { id: "gpt-4-turbo", name: "GPT-4 Turbo", provider: "openai" },
        { id: "gpt-4", name: "GPT-4", provider: "openai" },
        { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo", provider: "openai" },
      ];
    }

    let data: any;
    try {
      data = await response.json();
    } catch (parseError) {
      console.error("[LLMService] Failed to parse OpenAI API response as JSON:", parseError);
      console.warn("[LLMService] Using default OpenAI models due to parse error");
      return [
        { id: "gpt-4o", name: "GPT-4o", provider: "openai" },
        { id: "gpt-4-turbo", name: "GPT-4 Turbo", provider: "openai" },
        { id: "gpt-4", name: "GPT-4", provider: "openai" },
        { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo", provider: "openai" },
      ];
    }

    const models: LLMModel[] = [];

    // Filter for chat models from the actual API response
    if (data.data && Array.isArray(data.data)) {
      console.log(`[LLMService] OpenAI API returned ${data.data.length} total models`);
      
      const chatModels = data.data
        .filter((model: any) => {
          const id = model.id.toLowerCase();
          // Include GPT models, O1/O3/O4 models, and other chat-compatible models
          // Based on actual OpenAI API response - no hardcoded models
          return (
            id.startsWith("gpt-") ||
            id.startsWith("o1-") ||
            id.startsWith("o3-") ||
            id.startsWith("o4-") ||
            id.includes("chat") ||
            (model.owned_by && model.owned_by.includes("openai"))
          );
        })
        .map((model: any) => ({
          id: model.id,
          name: model.id.replace(/-/g, " ").replace(/\b\w/g, (l: string) => l.toUpperCase()),
          provider: "openai" as const,
        }))
        .sort((a: LLMModel, b: LLMModel) => {
          // Sort by preference: o4 > o3 > o1 > gpt-4o > gpt-4-turbo > gpt-4 > gpt-3.5-turbo
          // Only use models that actually exist
          const order: Record<string, number> = {
            "o4": 1,
            "o3": 2,
            "o1": 3,
            "gpt-4o": 4,
            "gpt-4-turbo": 5,
            "gpt-4": 6,
            "gpt-3.5-turbo": 7,
          };
          // Check if model ID starts with any of the priority prefixes
          const aPriority = Object.keys(order).find(key => a.id.toLowerCase().startsWith(key.toLowerCase()));
          const bPriority = Object.keys(order).find(key => b.id.toLowerCase().startsWith(key.toLowerCase()));
          const aOrder = aPriority ? order[aPriority] : 99;
          const bOrder = bPriority ? order[bPriority] : 99;
          if (aOrder !== bOrder) return aOrder - bOrder;
          // If same priority, sort alphabetically
          return a.id.localeCompare(b.id);
        });

      models.push(...chatModels);
      console.log(`[LLMService] Filtered to ${models.length} chat-compatible OpenAI models from API`);
    } else {
      console.warn("[LLMService] OpenAI API response missing 'data' array:", data);
    }

    // Ensure we have at least the default models (only real models)
    if (models.length === 0) {
      console.warn("[LLMService] No chat models found in API response, using defaults");
      return [
        { id: "gpt-4o", name: "GPT-4o", provider: "openai" },
        { id: "gpt-4-turbo", name: "GPT-4 Turbo", provider: "openai" },
        { id: "gpt-4", name: "GPT-4", provider: "openai" },
        { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo", provider: "openai" },
      ];
    }

    console.log(`[LLMService] Successfully fetched ${models.length} OpenAI models (vs ${models.length === 4 ? "default" : "API"} models)`);
    return models;
  } catch (error) {
    console.error("[LLMService] Error fetching OpenAI models:", error);
    if (error instanceof Error) {
      console.error("[LLMService] Error details:", error.message, error.stack);
    }
    // Return default models on error - only use models that actually exist
    console.warn("[LLMService] Using default OpenAI models due to exception");
    return [
      { id: "gpt-4o", name: "GPT-4o", provider: "openai" },
      { id: "gpt-4-turbo", name: "GPT-4 Turbo", provider: "openai" },
      { id: "gpt-4", name: "GPT-4", provider: "openai" },
      { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo", provider: "openai" },
    ];
  }
}

/**
 * Fetch available models from Google Gemini
 * Documentation: https://ai.google.dev/api/models
 */
async function fetchGeminiModels(apiKey: string): Promise<LLMModel[]> {
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => response.statusText);
      console.error("[LLMService] Gemini models fetch failed:", response.status, errorText);
      // Return default models if API call fails
      return [
        { id: "gemini-1.5-pro", name: "Gemini 1.5 Pro", provider: "googleGemini" },
        { id: "gemini-1.5-flash", name: "Gemini 1.5 Flash", provider: "googleGemini" },
        { id: "gemini-pro", name: "Gemini Pro", provider: "googleGemini" },
      ];
    }

    const data = await response.json();
    const models: LLMModel[] = [];

    // Filter for models that support generateContent
    if (data.models && Array.isArray(data.models)) {
      const chatModels = data.models
        .filter((model: any) => {
          // Only include models that support generateContent and vision capabilities
          const supportsContent = model.supportedGenerationMethods?.includes("generateContent") || 
                                 model.supportedGenerationMethods?.includes("generateMessage");
          // Check if model supports vision (has inputTokenLimit or is a vision model)
          const supportsVision = model.inputTokenLimit || 
                                 model.name?.toLowerCase().includes("vision") ||
                                 model.name?.toLowerCase().includes("gemini-1.5") ||
                                 model.name?.toLowerCase().includes("gemini-2.0");
          return supportsContent && supportsVision;
        })
        .map((model: any) => ({
          id: model.baseModelId || model.name.replace("models/", ""),
          name: model.displayName || model.name.replace("models/", "").replace(/-/g, " ").replace(/\b\w/g, (l: string) => l.toUpperCase()),
          provider: "googleGemini" as const,
        }))
        .sort((a: LLMModel, b: LLMModel) => {
          // Sort by preference: gemini-2.0 > gemini-1.5-pro > gemini-1.5-flash > gemini-pro
          const order: Record<string, number> = {
            "gemini-2.0": 1,
            "gemini-1.5-pro": 2,
            "gemini-1.5-flash": 3,
            "gemini-pro": 4,
          };
          // Check if model ID starts with any of the priority prefixes
          const aPriority = Object.keys(order).find(key => a.id.toLowerCase().startsWith(key.toLowerCase()));
          const bPriority = Object.keys(order).find(key => b.id.toLowerCase().startsWith(key.toLowerCase()));
          const aOrder = aPriority ? order[aPriority] : 99;
          const bOrder = bPriority ? order[bPriority] : 99;
          if (aOrder !== bOrder) return aOrder - bOrder;
          // If same priority, sort alphabetically
          return a.id.localeCompare(b.id);
        });

      models.push(...chatModels);
      console.log(`[LLMService] Fetched ${models.length} Gemini models from API`);
    }

    // Ensure we have at least the default models
    if (models.length === 0) {
      console.warn("[LLMService] No models found in Gemini API response, using defaults");
      return [
        { id: "gemini-1.5-pro", name: "Gemini 1.5 Pro", provider: "googleGemini" },
        { id: "gemini-1.5-flash", name: "Gemini 1.5 Flash", provider: "googleGemini" },
        { id: "gemini-pro", name: "Gemini Pro", provider: "googleGemini" },
      ];
    }

    return models;
  } catch (error) {
    console.error("[LLMService] Error fetching Gemini models:", error);
    // Return default models on error
    return [
      { id: "gemini-1.5-pro", name: "Gemini 1.5 Pro", provider: "googleGemini" },
      { id: "gemini-1.5-flash", name: "Gemini 1.5 Flash", provider: "googleGemini" },
      { id: "gemini-pro", name: "Gemini Pro", provider: "googleGemini" },
    ];
  }
}

/**
 * Fetch available models from OpenRouter
 */
async function fetchOpenRouterModels(apiKey: string): Promise<LLMModel[]> {
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": process.env.OPENROUTER_REFERER || "https://assessmentsbuilder.com",
      },
    });

    if (!response.ok) {
      console.error("[LLMService] OpenRouter models fetch failed:", response.statusText);
      // Return default models if API call fails
      return [
        { id: "openai/gpt-4o", name: "OpenAI GPT-4o", provider: "openRouter" },
        { id: "openai/gpt-4-turbo", name: "OpenAI GPT-4 Turbo", provider: "openRouter" },
        { id: "openai/gpt-4", name: "OpenAI GPT-4", provider: "openRouter" },
      ];
    }

    const data = await response.json();
    const models: LLMModel[] = [];

    if (data.data && Array.isArray(data.data)) {
      // Filter for popular models and map them
      const popularModels = data.data
        .filter((model: any) => 
          model.id.includes("gpt-4") || 
          model.id.includes("gpt-3.5") ||
          model.id.includes("claude") ||
          model.id.includes("gemini")
        )
        .slice(0, 20) // Limit to top 20
        .map((model: any) => ({
          id: model.id,
          name: model.name || model.id,
          provider: "openRouter" as const,
        }));

      models.push(...popularModels);
    }

    // Ensure we have at least default models
    if (models.length === 0) {
      return [
        { id: "openai/gpt-4o", name: "OpenAI GPT-4o", provider: "openRouter" },
        { id: "openai/gpt-4-turbo", name: "OpenAI GPT-4 Turbo", provider: "openRouter" },
        { id: "openai/gpt-4", name: "OpenAI GPT-4", provider: "openRouter" },
      ];
    }

    return models;
  } catch (error) {
    console.error("[LLMService] Error fetching OpenRouter models:", error);
    return [
      { id: "openai/gpt-4o", name: "OpenAI GPT-4o", provider: "openRouter" },
      { id: "openai/gpt-4-turbo", name: "OpenAI GPT-4 Turbo", provider: "openRouter" },
      { id: "openai/gpt-4", name: "OpenAI GPT-4", provider: "openRouter" },
    ];
  }
}

/**
 * Get available LLM models for a client based on their configured API keys
 */
export async function getAvailableLLMModels(clientId: string): Promise<{
  openai: LLMModel[];
  googleGemini: LLMModel[];
  openRouter: LLMModel[];
}> {
  const platformSettings = await storage.getPlatformSettings(clientId);
  const llmConfig = platformSettings?.llmConfig || {};

  const result = {
    openai: [] as LLMModel[],
    googleGemini: [] as LLMModel[],
    openRouter: [] as LLMModel[],
  };

  // Fetch OpenAI models if configured
  if (llmConfig.openai?.enabled && llmConfig.openai.apiKey) {
    try {
      const apiKey = isEncrypted(llmConfig.openai.apiKey)
        ? decryptApiKey(llmConfig.openai.apiKey)
        : llmConfig.openai.apiKey;
      result.openai = await fetchOpenAIModels(apiKey);
    } catch (error) {
      console.error("[LLMService] Failed to fetch OpenAI models:", error);
      // Return defaults
      result.openai = [
        { id: "gpt-4o", name: "GPT-4o", provider: "openai" },
        { id: "gpt-4-turbo", name: "GPT-4 Turbo", provider: "openai" },
        { id: "gpt-4", name: "GPT-4", provider: "openai" },
        { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo", provider: "openai" },
      ];
    }
  }

  // Fetch Gemini models if configured
  if (llmConfig.googleGemini?.enabled && llmConfig.googleGemini.apiKey) {
    try {
      const apiKey = isEncrypted(llmConfig.googleGemini.apiKey)
        ? decryptApiKey(llmConfig.googleGemini.apiKey)
        : llmConfig.googleGemini.apiKey;
      result.googleGemini = await fetchGeminiModels(apiKey);
    } catch (error) {
      console.error("[LLMService] Failed to fetch Gemini models:", error);
      // Return defaults
      result.googleGemini = [
        { id: "gemini-1.5-pro", name: "Gemini 1.5 Pro", provider: "googleGemini" },
        { id: "gemini-1.5-flash", name: "Gemini 1.5 Flash", provider: "googleGemini" },
        { id: "gemini-pro", name: "Gemini Pro", provider: "googleGemini" },
      ];
    }
  }

  // Fetch OpenRouter models if configured
  if (llmConfig.openRouter?.enabled && llmConfig.openRouter.apiKey) {
    try {
      const apiKey = isEncrypted(llmConfig.openRouter.apiKey)
        ? decryptApiKey(llmConfig.openRouter.apiKey)
        : llmConfig.openRouter.apiKey;
      result.openRouter = await fetchOpenRouterModels(apiKey);
    } catch (error) {
      console.error("[LLMService] Failed to fetch OpenRouter models:", error);
      // Return defaults
      result.openRouter = [
        { id: "openai/gpt-4o", name: "OpenAI GPT-4o", provider: "openRouter" },
        { id: "openai/gpt-4-turbo", name: "OpenAI GPT-4 Turbo", provider: "openRouter" },
        { id: "openai/gpt-4", name: "OpenAI GPT-4", provider: "openRouter" },
      ];
    }
  }

  return result;
}

