import { storage } from "../storage";
import { decryptApiKey, isEncrypted } from "../utils/encryption";
import { isProviderConfigured } from "../utils/llmConfigHelpers";
import { GoogleGenAI } from "@google/genai";
import { Block } from "@shared/schema";

/**
 * Analyze video using Google Gemini Vision API
 * Gemini supports video input directly via inlineData with video mimeType
 */
async function analyzeVideoWithGemini(
  videoBuffer: Buffer,
  mimeType: string,
  model: string,
  apiKey: string,
  blockInstructions: string,
  customReviewInstructions: string,
  platformSettings?: any
): Promise<string> {
  // Validate video buffer
  if (!videoBuffer || videoBuffer.length === 0) {
    throw new Error("Video buffer is empty or invalid");
  }

  // Log video buffer info for debugging
  const videoSizeMB = (videoBuffer.length / (1024 * 1024)).toFixed(2);
  console.log(`[VideoAnalysis] Video buffer size: ${videoSizeMB} MB (${videoBuffer.length} bytes)`);
  console.log(`[VideoAnalysis] MIME type: ${mimeType}`);
  console.log(`[VideoAnalysis] Model: ${model}`);

  // Check video size limits (Gemini has limits on inline data - typically 20MB)
  const MAX_INLINE_SIZE = 20 * 1024 * 1024; // 20MB
  if (videoBuffer.length > MAX_INLINE_SIZE) {
    throw new Error(
      `Video file is too large (${videoSizeMB} MB). Maximum size for inline video is 20MB. Consider using File API for larger videos.`
    );
  }

  // Extract model name (handle formats like "models/gemini-2.5-pro" or just "gemini-2.5-pro")
  let modelName = model;
  if (model.includes("/")) {
    modelName = model.split("/").pop() || model;
  }
  // Remove "models/" prefix if present
  modelName = modelName.replace(/^models\//, "");

  // Verify model supports video (Gemini 1.5 Pro, 2.0 Pro, 2.5 Pro support video)
  const videoSupportedModels = ["gemini-1.5-pro", "gemini-1.5-flash", "gemini-2.0-pro", "gemini-2.5-pro"];
  const modelLower = modelName.toLowerCase();
  const supportsVideo = videoSupportedModels.some((m) => modelLower.includes(m));
  
  if (!supportsVideo) {
    console.warn(
      `[VideoAnalysis] Warning: Model ${modelName} may not support video input. Supported models: ${videoSupportedModels.join(", ")}`
    );
  }

  // Convert video buffer to base64
  const videoBase64 = videoBuffer.toString("base64");
  const base64SizeMB = (videoBase64.length / (1024 * 1024)).toFixed(2);
  console.log(`[VideoAnalysis] Base64 encoded size: ${base64SizeMB} MB (${videoBase64.length} characters)`);

  // Verify base64 encoding
  if (!videoBase64 || videoBase64.length === 0) {
    throw new Error("Failed to encode video buffer to base64");
  }

  // Sample first 100 chars of base64 to verify it's valid
  const base64Sample = videoBase64.substring(0, 100);
  console.log(`[VideoAnalysis] Base64 sample (first 100 chars): ${base64Sample}...`);

  try {
    const ai = new GoogleGenAI({ apiKey });

    // Determine video mime type - Gemini supports: video/mp4, video/webm, video/quicktime
    let videoMimeType = "video/mp4";
    if (mimeType.includes("webm")) {
      videoMimeType = "video/webm";
    } else if (mimeType.includes("mov") || mimeType.includes("quicktime")) {
      videoMimeType = "video/quicktime";
    } else if (mimeType.includes("mp4")) {
      videoMimeType = "video/mp4";
    } else {
      // Default to mp4, but log warning
      console.warn(`[VideoAnalysis] Unknown video MIME type: ${mimeType}, defaulting to video/mp4`);
    }

    console.log(`[VideoAnalysis] Using MIME type: ${videoMimeType} for Gemini API`);

    // Build contents array with video data
    const contents = [
      {
        inlineData: {
          mimeType: videoMimeType,
          data: videoBase64,
        },
      },
      {
        text: (() => {
          // Get stored prompt or use default
          const storedPrompt = platformSettings?.systemPrompts?.videoAnalysis;
          if (storedPrompt) {
            return storedPrompt
              .replace(/{blockInstructions}/g, blockInstructions || "")
              .replace(/{customReviewInstructions}/g, customReviewInstructions || "");
          }
          
          // Default prompt
          return `You are analyzing a video response from a candidate. Your task is to provide an objective, factual description of what you can see and hear in the video.

CRITICAL: Before describing the scene, confirm you can process the video:
- Can you see the video? (Briefly describe the first frame you see)
- Can you hear audio? (If yes, note that audio is present; if no, state "no audio")

If you cannot see or hear the video, state "ERROR: Cannot process video" and stop.

ANTI-HALLUCINATION RULES:
- Describe ONLY what you can actually see and hear
- Do NOT invent or infer content that is not visible/audible
- Be objective and factual - no interpretations or assessments
- If something is unclear, state that explicitly

${blockInstructions ? `\nTASK INSTRUCTIONS (What the candidate was asked to do):\n${blockInstructions}\n` : ''}

${customReviewInstructions ? `\nCUSTOM REVIEW INSTRUCTIONS:\n${customReviewInstructions}\n` : ''}

Provide a simple, objective scene description in plain language that addresses the task instructions above. Describe:
- Who or what is visible (person, objects, setting)
- The environment/background
- Any visible actions or movements
- What is said (if audio is audible)

Format: Write as a straightforward narrative description, like "A middle-aged man with glasses is in front of a computer. There is a large window behind him. [Continue describing what you see...]"

Do NOT include:
- Analysis or evaluation
- Structured sections or numbered lists
- Assessment of quality or performance
- Validation confirmations (just describe the scene)

Keep it simple and objective - just describe what's in the video.`;
        })(),
      },
    ];

    console.log(`[VideoAnalysis] Sending video to Gemini API (model: ${modelName}, MIME: ${videoMimeType})`);
    console.log(`[VideoAnalysis] Request payload size: ${JSON.stringify(contents).length} characters`);

    const response = await ai.models.generateContent({
      model: modelName,
      contents: contents,
    });

    const analysis = response.text || "";
    
    if (!analysis || analysis.trim().length === 0) {
      throw new Error("Gemini API returned empty analysis");
    }

    console.log(`[VideoAnalysis] ✅ Received analysis from Gemini (${analysis.length} characters)`);
    console.log(`[VideoAnalysis] Analysis preview: ${analysis.substring(0, 200)}...`);

    return analysis;
  } catch (error: any) {
    console.error(`[VideoAnalysis] ❌ Gemini API error:`, error);
    console.error(`[VideoAnalysis] Error details:`, {
      message: error?.message,
      stack: error?.stack,
      response: error?.response,
    });
    
    // Provide more specific error messages
    if (error?.message?.includes("size") || error?.message?.includes("too large")) {
      throw new Error(
        `Video file is too large for inline processing. Size: ${videoSizeMB} MB. Consider compressing the video or using a different approach.`
      );
    }
    if (error?.message?.includes("format") || error?.message?.includes("mime")) {
      throw new Error(
        `Video format not supported. MIME type: ${mimeType}. Gemini supports: video/mp4, video/webm, video/quicktime`
      );
    }
    if (error?.message?.includes("model") || error?.message?.includes("not support")) {
      throw new Error(
        `Model ${modelName} does not support video input. Please use a model that supports video (e.g., gemini-1.5-pro, gemini-2.0-pro, gemini-2.5-pro)`
      );
    }
    
    throw new Error(`Gemini video analysis error: ${error?.message || error}`);
  }
}

/**
 * Analyze video using OpenAI Vision API
 * Note: OpenAI Vision API may require frame extraction or specific handling
 * For now, we'll implement a basic structure that can be enhanced later
 */
async function analyzeVideoWithOpenAI(
  videoBuffer: Buffer,
  mimeType: string,
  model: string,
  apiKey: string,
  blockInstructions: string,
  customReviewInstructions: string
): Promise<string> {
  // OpenAI Vision API typically works with images, not videos directly
  // For video analysis, we would need to extract frames and analyze them
  // For now, return a message indicating that full video analysis requires frame extraction
  // This can be enhanced later with frame extraction logic
  
  // TODO: Implement frame extraction and multi-frame analysis for OpenAI
  // For now, we'll indicate that video analysis is not fully supported for OpenAI
  throw new Error(
    "OpenAI video analysis requires frame extraction. Currently, only Gemini supports direct video analysis. Please use Gemini for video analysis."
  );
}

/**
 * Analyze a video block response using the configured AI model
 * @param clientId - Client ID to get API keys from platform settings
 * @param block - The video response block configuration
 * @param videoBuffer - Video file buffer
 * @param mimeType - MIME type of the video file
 * @returns Video analysis text
 */
/**
 * Extract provider from model string
 * Examples: "openai/gpt-4" -> "openRouter", "gpt-4" -> "openai", "gemini-pro" -> "googleGemini"
 */
function getProviderFromModel(model: string): "openai" | "googleGemini" | "openRouter" {
  if (!model) {
    throw new Error("Model string is required");
  }
  
  // OpenRouter models contain "/" but not "openai/" prefix (e.g., "anthropic/claude-3")
  if (model.includes("/") && !model.startsWith("openai/")) {
    return "openRouter";
  }
  
  // OpenAI models start with "openai/" or contain "gpt"
  if (model.startsWith("openai/") || model.toLowerCase().includes("gpt")) {
    return "openai";
  }
  
  // Gemini models contain "gemini"
  if (model.toLowerCase().includes("gemini")) {
    return "googleGemini";
  }
  
  // Default to OpenAI for unknown models
  return "openai";
}

export async function analyzeBlockResponseVideo(
  clientId: string,
  block: Block,
  videoBuffer: Buffer,
  mimeType: string
): Promise<string> {
  // Check if video analysis is enabled
  if (!block.config?.useVideoAnalysis) {
    throw new Error("Video analysis is not enabled for this block");
  }

  // Get platform settings to retrieve API keys and Vision Model
  const platformSettings = await storage.getGlobalPlatformSettings();
  if (!platformSettings?.llmConfig) {
    throw new Error("Platform settings not found");
  }

  // Use Vision Model from platform settings
  const visionModel = platformSettings.llmConfig.visionModel;
  if (!visionModel) {
    throw new Error("Vision Model is not configured in Platform Settings");
  }

  // Extract provider from vision model
  const provider = getProviderFromModel(visionModel);
  const actualModel = visionModel;

  // Get and decrypt API key
  let apiKey: string;

  if (provider === "openai") {
    const openaiConfig = platformSettings.llmConfig.openai;
    if (!isProviderConfigured(openaiConfig)) {
      throw new Error("OpenAI is not configured or API key is missing");
    }
    const storedKey = openaiConfig!.apiKey!;
    apiKey = isEncrypted(storedKey) ? decryptApiKey(storedKey) : storedKey;
    
    // Clean the API key: remove any whitespace, line breaks, or control characters
    // This fixes issues where decrypted keys might have unexpected characters
    apiKey = apiKey.trim().replace(/[\r\n\u2028\u2029\u0085]/g, '');
  } else if (provider === "googleGemini") {
    const geminiConfig = platformSettings.llmConfig.googleGemini;
    if (!isProviderConfigured(geminiConfig)) {
      throw new Error("Google Gemini is not configured or API key is missing");
    }
    const storedKey = geminiConfig!.apiKey!;
    apiKey = isEncrypted(storedKey) ? decryptApiKey(storedKey) : storedKey;
    
    // Clean the API key: remove any whitespace, line breaks, or control characters
    // This fixes issues where decrypted keys might have unexpected characters
    apiKey = apiKey.trim().replace(/[\r\n\u2028\u2029\u0085]/g, '');
  } else {
    throw new Error(
      `Video analysis is not supported for provider: ${provider}. Please use Google Gemini or OpenAI.`
    );
  }

  // Get block instructions (what the candidate was asked to do)
  const blockInstructions = block.instructions || "";
  
  // Get custom review instructions from block config or use default
  const customReviewInstructions =
    block.config?.aiReviewPrompt ||
    "Analyze the candidate's video response critically, fairly, and factually. Focus on accuracy, clarity, and objective performance. Identify strengths and areas for improvement.";

  // Call appropriate API
  if (provider === "googleGemini") {
    return await analyzeVideoWithGemini(
      videoBuffer,
      mimeType,
      actualModel,
      apiKey,
      blockInstructions,
      customReviewInstructions,
      platformSettings
    );
  } else if (provider === "openai") {
    return await analyzeVideoWithOpenAI(
      videoBuffer,
      mimeType,
      actualModel,
      apiKey,
      blockInstructions,
      customReviewInstructions
    );
  } else {
    throw new Error(`Unsupported provider for video analysis: ${provider}`);
  }
}

