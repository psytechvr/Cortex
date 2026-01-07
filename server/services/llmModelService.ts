import { storage } from "../storage";
import { decryptApiKey, isEncrypted } from "../utils/encryption";
import OpenAI from "openai";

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
    console.log("[LLMService] Fetching OpenAI models using OpenAI SDK...");
    
    // Initialize OpenAI client
    const openai = new OpenAI({
      apiKey: apiKey,
    });

    // Use the SDK's models.list() method
    // Note: models.list() returns a ModelsPage object with a data array, not an async iterator
    const modelList = await openai.models.list();
    const models: LLMModel[] = [];

    // Check if we have data
    if (modelList.data && Array.isArray(modelList.data)) {
      console.log(`[LLMService] OpenAI API returned ${modelList.data.length} total models`);
      
      // Iterate through all models
      for (const model of modelList.data) {
        const id = model.id.toLowerCase();
        
        // Filter for chat-compatible models: GPT models, O1/O3/O4 models, and other chat models
        if (
          id.startsWith("gpt-") ||
          id.startsWith("o1-") ||
          id.startsWith("o3-") ||
          id.startsWith("o4-") ||
          id.startsWith("o5-") ||
          id.includes("chat") ||
          (model.owned_by && model.owned_by.includes("openai"))
        ) {
          models.push({
            id: model.id,
            name: model.id.replace(/-/g, " ").replace(/\b\w/g, (l: string) => l.toUpperCase()),
            provider: "openai" as const,
          });
        }
      }
    } else {
      console.warn("[LLMService] OpenAI API response missing 'data' array:", modelList);
    }

    // Sort models by preference (newer models first)
    models.sort((a: LLMModel, b: LLMModel) => {
      const order: Record<string, number> = {
        "o5": 1,
        "o4": 2,
        "o3": 3,
        "o1": 4,
        "gpt-4o": 5,
        "gpt-4-turbo": 6,
        "gpt-4": 7,
        "gpt-3.5-turbo": 8,
      };
      const aPriority = Object.keys(order).find(key => a.id.toLowerCase().startsWith(key.toLowerCase()));
      const bPriority = Object.keys(order).find(key => b.id.toLowerCase().startsWith(key.toLowerCase()));
      const aOrder = aPriority ? order[aPriority] : 99;
      const bOrder = bPriority ? order[bPriority] : 99;
      if (aOrder !== bOrder) return aOrder - bOrder;
      return a.id.localeCompare(b.id);
    });

    console.log(`[LLMService] Successfully fetched ${models.length} OpenAI models from API using SDK`);

    // Ensure we have at least the default models
    if (models.length === 0) {
      console.warn("[LLMService] No chat models found in API response, using defaults");
      return [
        { id: "gpt-4o", name: "GPT-4o", provider: "openai" },
        { id: "gpt-4-turbo", name: "GPT-4 Turbo", provider: "openai" },
        { id: "gpt-4", name: "GPT-4", provider: "openai" },
        { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo", provider: "openai" },
      ];
    }

    return models;
  } catch (error) {
    console.error("[LLMService] Error fetching OpenAI models:", error);
    if (error instanceof Error) {
      console.error("[LLMService] Error details:", error.message);
      if (error.stack) {
        console.error("[LLMService] Stack trace:", error.stack);
      }
      // Check for specific OpenAI SDK errors
      if ('status' in error) {
        console.error("[LLMService] OpenAI API status:", (error as any).status);
      }
      if ('code' in error) {
        console.error("[LLMService] OpenAI API error code:", (error as any).code);
      }
    }
    // Return default models on error
    console.warn("[LLMService] Using default OpenAI models due to exception - check logs above for details");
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
      console.log(`[LLMService] Fetching OpenAI models for client ${clientId}, API key length: ${apiKey ? apiKey.length : 0}`);
      result.openai = await fetchOpenAIModels(apiKey);
      console.log(`[LLMService] Successfully fetched ${result.openai.length} OpenAI models for client ${clientId}`);
    } catch (error) {
      console.error("[LLMService] Failed to fetch OpenAI models:", error);
      if (error instanceof Error) {
        console.error("[LLMService] Error message:", error.message);
        console.error("[LLMService] Error stack:", error.stack);
      }
      // Return defaults
      result.openai = [
        { id: "gpt-4o", name: "GPT-4o", provider: "openai" },
        { id: "gpt-4-turbo", name: "GPT-4 Turbo", provider: "openai" },
        { id: "gpt-4", name: "GPT-4", provider: "openai" },
        { id: "gpt-3.5-turbo", name: "GPT-3.5 Turbo", provider: "openai" },
      ];
    }
  } else {
    console.log(`[LLMService] OpenAI not enabled or no API key for client ${clientId}`);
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

