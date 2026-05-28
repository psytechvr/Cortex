import type { PlatformSettings } from "@shared/schema";

type LlmConfig = PlatformSettings["llmConfig"];

export function hasStoredApiKey(apiKey?: string | null): boolean {
  return typeof apiKey === "string" && apiKey.trim().length > 0;
}

export function isProviderConfigured(
  provider?: { enabled?: boolean; apiKey?: string } | null
): boolean {
  return hasStoredApiKey(provider?.apiKey);
}

/** UI / API: provider is on if it has a stored key or the enabled flag is set */
export function effectiveProviderEnabled(
  provider?: { enabled?: boolean; apiKey?: string } | null
): boolean {
  if (!provider) return false;
  return isProviderConfigured(provider) || !!provider.enabled;
}

/** Persist enabled=true for any provider that already has an API key */
export function withProvidersEnabledFromKeys(
  llmConfig: LlmConfig | null | undefined
): LlmConfig {
  if (!llmConfig) return {};

  return {
    ...llmConfig,
    openai: llmConfig.openai
      ? {
          ...llmConfig.openai,
          enabled: isProviderConfigured(llmConfig.openai) || !!llmConfig.openai.enabled,
        }
      : llmConfig.openai,
    googleGemini: llmConfig.googleGemini
      ? {
          ...llmConfig.googleGemini,
          enabled:
            isProviderConfigured(llmConfig.googleGemini) || !!llmConfig.googleGemini.enabled,
        }
      : llmConfig.googleGemini,
    openRouter: llmConfig.openRouter
      ? {
          ...llmConfig.openRouter,
          enabled:
            isProviderConfigured(llmConfig.openRouter) || !!llmConfig.openRouter.enabled,
        }
      : llmConfig.openRouter,
  };
}

export function llmConfigNeedsEnabledSync(llmConfig: LlmConfig | null | undefined): boolean {
  if (!llmConfig) return false;
  return (
    (isProviderConfigured(llmConfig.openai) && !llmConfig.openai?.enabled) ||
    (isProviderConfigured(llmConfig.googleGemini) && !llmConfig.googleGemini?.enabled) ||
    (isProviderConfigured(llmConfig.openRouter) && !llmConfig.openRouter?.enabled)
  );
}

/** Strip secrets from llmConfig for API responses */
export function toSafeLlmConfig(llmConfig: LlmConfig | null | undefined) {
  const config = llmConfig && typeof llmConfig === "object" ? llmConfig : {};
  const openaiHasKey = hasStoredApiKey(config.openai?.apiKey);
  const geminiHasKey = hasStoredApiKey(config.googleGemini?.apiKey);
  const openRouterHasKey = hasStoredApiKey(config.openRouter?.apiKey);

  return {
    openai: {
      enabled: effectiveProviderEnabled(config.openai),
      model: config.openai?.model || "gpt-4",
      hasApiKey: openaiHasKey,
    },
    googleGemini: {
      enabled: effectiveProviderEnabled(config.googleGemini),
      model: config.googleGemini?.model || "gemini-pro",
      hasApiKey: geminiHasKey,
    },
    openRouter: {
      enabled: effectiveProviderEnabled(config.openRouter),
      defaultModel: config.openRouter?.defaultModel || "openai/gpt-4",
      hasApiKey: openRouterHasKey,
    },
    visionModel: config.visionModel || "",
    aiBuilderModel: config.aiBuilderModel || "",
  };
}

export function mergeApiKeyField(
  incomingKey: string | undefined,
  existingKey: string | undefined
): string | undefined {
  if (incomingKey === undefined) return existingKey;
  if (incomingKey === null || incomingKey.trim() === "") return existingKey;
  return incomingKey;
}

/** True when the platform AI Builder model should use native Gemini for audio/video processing */
export function modelPrefersGeminiMediaProcessing(model: string | undefined | null): boolean {
  return !!model && model.toLowerCase().includes("gemini");
}

/** Normalize model id for Google Generative Language API (e.g. google/gemini-2.0-flash → gemini-2.0-flash) */
export function normalizeGeminiModelId(model: string): string {
  let name = model.trim();
  if (name.includes("/")) {
    const segment = name.split("/").pop() || name;
    if (segment.toLowerCase().includes("gemini")) {
      name = segment;
    }
  }
  return name.replace(/^models\//, "");
}

export function getProviderFromModel(model: string): "openai" | "googleGemini" | "openRouter" {
  if (!model) {
    throw new Error("Model string is required");
  }

  if (model.toLowerCase().includes("gemini")) {
    return "googleGemini";
  }

  if (model.includes("/") && !model.startsWith("openai/")) {
    return "openRouter";
  }

  if (model.startsWith("openai/") || model.toLowerCase().includes("gpt")) {
    return "openai";
  }

  return "openai";
}
