import { storage } from "../storage";
import { decryptApiKey, isEncrypted } from "../utils/encryption";
import { isProviderConfigured } from "../utils/llmConfigHelpers";
import type { Block, BlockResponse } from "@shared/schema";

export interface AIReviewResult {
  status: "correct" | "incorrect" | "partially_correct";
  feedback: string;
  score: number; // Suggested score (will be calculated based on status and maxScore)
}

interface AIReviewRequest {
  block: Block;
  blockResponse: BlockResponse;
  maxScore: number;
}

/**
 * Generate prompt for AI review based on block type
 */
function generateReviewPrompt(request: AIReviewRequest): string {
  const { block, blockResponse, maxScore } = request;
  const responseData = blockResponse.responseData as any;
  
  let userResponse = "";
  let blockTypeDescription = "";
  
  // Extract user response based on block type
  if (block.type === "free_text") {
    userResponse = responseData.text || "";
    blockTypeDescription = "free text response";
  } else if (block.type === "coding_block") {
    userResponse = responseData.code || "";
    blockTypeDescription = "coding exercise";
  } else if (block.type === "latex_block") {
    userResponse = responseData.latex || "";
    blockTypeDescription = "mathematical calculation or equation";
  } else if (block.type === "video_response") {
    // For video responses, the video analysis IS the candidate's response content
    // It describes what the candidate showed and said in their video
    if (responseData.videoAnalysis && responseData.videoAnalysis.trim().length > 0) {
      // Extract the actual scene description from video analysis
      let analysisContent = responseData.videoAnalysis;
      
      // Remove validation/confirmation sections that are just metadata
      // Remove lines that start with validation questions or error messages
      analysisContent = analysisContent
        .replace(/^.*?(?:Can you see|Can you hear|ERROR|CRITICAL).*?$/gim, '')
        .replace(/^.*?(?:validation|Validation|VALIDATION).*?$/gim, '')
        .trim();
      
      // Remove introductory phrases
      analysisContent = analysisContent
        .replace(/^Of course[.,]?\s*/i, '')
        .replace(/^here is[.,]?\s*/i, '')
        .replace(/^Here is[.,]?\s*/i, '')
        .replace(/^a comprehensive analysis[.,]?\s*/i, '')
        .trim();
      
      // Remove structured section headers if present (for backwards compatibility)
      analysisContent = analysisContent
        .replace(/(?:1\.\s*)?VISUAL ELEMENTS[:\-]?\s*/i, '')
        .replace(/(?:2\.\s*)?AUDIO CONTENT[:\-]?\s*/i, '')
        .replace(/(?:3\.\s*)?OVERALL ASSESSMENT[:\-]?\s*/i, '')
        .replace(/ANTI-HALLUCINATION RULES.*?(?=\d\.|VISUAL|AUDIO|$)/is, '')
        .trim();
      
      // Remove bullet points and list formatting, convert to narrative
      analysisContent = analysisContent
        .replace(/^[-*•]\s+/gm, '') // Remove bullet points
        .replace(/^\d+\.\s+/gm, '') // Remove numbered lists
        .replace(/\n{3,}/g, '\n\n') // Normalize multiple newlines
        .trim();
      
      // The entire cleaned content is the scene description
      userResponse = analysisContent;
      
      console.log(`[AIReviewService] Using video analysis as candidate scene description (${userResponse.length} chars extracted from ${responseData.videoAnalysis.length} chars)`);
      console.log(`[AIReviewService] Video analysis enabled - NOT including transcription to avoid confusion`);
    } else if (responseData.transcription && responseData.transcription.trim().length > 0) {
      // Fallback to transcription if video analysis not available
      userResponse = responseData.transcription;
      console.log(`[AIReviewService] Using transcription as candidate response (${responseData.transcription.length} chars) - video analysis not available`);
    } else if (responseData.mediaUrl || responseData.mediaDataUrl) {
      // Media exists but no analysis/transcription
      userResponse = "[Video response submitted but analysis and transcription are missing. The video file is available but cannot be reviewed by AI without analysis or transcription. Please ensure video analysis or transcription is enabled and working.]";
      console.warn(`[AIReviewService] Video response has media but no analysis/transcription. Media URL: ${responseData.mediaUrl ? 'present' : 'missing'}, Data URL: ${responseData.mediaDataUrl ? 'present' : 'missing'}`);
    } else {
      // No media and no analysis/transcription
      userResponse = "[No video response was provided for review. To receive an assessment, please ensure the video is uploaded and accessible.]";
      console.warn(`[AIReviewService] Video response has no media and no analysis/transcription`);
    }
    blockTypeDescription = "video response";
  } else if (block.type === "audio_response") {
    // Use transcription if available, otherwise check for media URL
    if (responseData.transcription && responseData.transcription.trim().length > 0) {
      userResponse = responseData.transcription;
      console.log(`[AIReviewService] Using transcription for audio response (${responseData.transcription.length} chars)`);
    } else if (responseData.mediaUrl || responseData.mediaDataUrl) {
      // Media exists but no transcription
      userResponse = "[Audio response submitted but transcription is missing. The audio file is available but cannot be reviewed by AI without transcription. Please ensure transcription is enabled and working.]";
      console.warn(`[AIReviewService] Audio response has media but no transcription. Media URL: ${responseData.mediaUrl ? 'present' : 'missing'}, Data URL: ${responseData.mediaDataUrl ? 'present' : 'missing'}`);
    } else {
      // No media and no transcription
      userResponse = "[No audio response was provided for review. To receive an assessment, please ensure the audio is uploaded and accessible.]";
      console.warn(`[AIReviewService] Audio response has no media and no transcription`);
    }
    blockTypeDescription = "audio response";
  }
  
  // Build context
  let context = `You are reviewing a ${blockTypeDescription} for an assessment.\n\n`;
  
  if (block.title) {
    context += `Block Name: ${block.title}\n`;
  }
  
  if (block.instructions) {
    context += `Instructions: ${block.instructions}\n`;
  }
  
  // Add example if provided
  if (block.type === "coding_block" && block.config?.example) {
    context += `\nExample Code:\n${block.config.example}\n`;
  } else if (block.type === "latex_block" && block.config?.latexExample) {
    context += `\nExample LaTeX:\n${block.config.latexExample}\n`;
  }
  
  // Add suggested response if provided
  if (block.config?.suggestedResponseText) {
    context += `\nSuggested Response (Plain Text):\n${block.config.suggestedResponseText}\n`;
  }
  if (block.type === "coding_block" && block.config?.suggestedResponseCode) {
    context += `\nSuggested Response (Code):\n${block.config.suggestedResponseCode}\n`;
  }
  if (block.type === "latex_block" && block.config?.suggestedResponseLatex) {
    context += `\nSuggested Response (LaTeX):\n${block.config.suggestedResponseLatex}\n`;
  }
  
  context += `\nMaximum Points: ${maxScore}\n`;
  context += `\nUser Response:\n${userResponse}\n`;
  
  // Add custom review instructions if provided (for free_text, audio_response, video_response)
  if (block.config?.aiReviewPrompt) {
    context += `\n\nCustom Review Instructions:\n${block.config.aiReviewPrompt}\n`;
  }
  
  // Add review instructions with special handling for video responses
  if (block.type === "video_response") {
    const responseData = blockResponse.responseData as any;
    const hasVideoAnalysis = responseData.videoAnalysis && responseData.videoAnalysis.trim().length > 0;
    
    if (hasVideoAnalysis) {
      context += `\n\nCRITICAL INSTRUCTIONS FOR VIDEO RESPONSE REVIEW:

The "User Response" above IS the candidate's actual scene description/content extracted from their video. This is what the candidate showed and described in their video response.

Your feedback should EVALUATE the candidate's scene description itself. For example:
- If the instructions asked for a scene description, evaluate: "The scene description accurately captures [specific details] and demonstrates [quality aspects]"
- Assess the quality, completeness, and accuracy of the candidate's description
- Evaluate how well it meets the block instructions

DO NOT:
- Comment on the video analysis tool or extraction process
- Say "The response provides a detailed description" - instead say "The scene description is detailed and includes..."
- Evaluate the video analysis as if it were separate from the candidate's work
- Mention contradictions between video analysis and transcription (transcription is not included when video analysis is used)

The candidate's work IS the content in "User Response" - provide feedback on that content directly.`;
    } else {
      // If only transcription is available (video analysis not enabled)
      context += `\n\nFor video responses, the "User Response" above contains the candidate's transcribed speech from their video. Evaluate this content against the block instructions.`;
    }
  }
  
  context += `\nPlease review the user's response and provide:
1. Status: "correct", "incorrect", or "partially_correct"
2. Feedback: A brief explanation of your assessment. If reviewing a video response, explicitly note any contradictions between video analysis and transcription.
3. Score: The points to award (0 for incorrect, ${maxScore} for correct, ${Math.floor(maxScore / 2)} for partially correct)

Respond in JSON format:
{
  "status": "correct" | "incorrect" | "partially_correct",
  "feedback": "Your feedback here",
  "score": number
}`;
  
  return context;
}

/**
 * Call OpenAI API for review
 */
async function reviewWithOpenAI(
  prompt: string,
  apiKey: string,
  model: string,
  systemPrompt?: string
): Promise<AIReviewResult> {
  // Some models (like gpt-5, gpt-5.1, o1, o1-preview, o1-mini) don't support custom temperature values, only default (1)
  // Check if model supports custom temperature
  const modelLower = (model || "").toLowerCase();
  // Models that don't support custom temperature: gpt-5, gpt-5.1, o1, o1-preview, o1-mini, etc.
  const modelsWithoutCustomTemp = ["gpt-5", "o1"];
  const supportsCustomTemperature = !modelsWithoutCustomTemp.some(m => modelLower.includes(m));
  
  console.log(`[AIReviewService] Model: ${model}, Lower: ${modelLower}, Supports custom temp: ${supportsCustomTemperature}`);
  
  const requestBody: any = {
    model: model || "gpt-4",
    messages: [
      {
        role: "system",
        content: systemPrompt || "You are an expert assessment reviewer. Review responses accurately and provide constructive feedback.",
      },
      {
        role: "user",
        content: prompt,
      },
    ],
    response_format: { type: "json_object" },
  };
  
  // Only include temperature if the model supports it
  // Models like gpt-5, gpt-5.1, o1, o1-preview, o1-mini only support default temperature (1)
  if (supportsCustomTemperature) {
    requestBody.temperature = 0.3;
    console.log(`[AIReviewService] Adding temperature 0.3 for model ${model}`);
  } else {
    console.log(`[AIReviewService] Skipping temperature for model ${model} (only supports default temperature)`);
  }
  
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: "Unknown error" }));
    throw new Error(`OpenAI API error: ${error.error?.message || response.statusText}`);
  }

  const data = await response.json();
  const content = data.choices[0]?.message?.content;
  
  if (!content) {
    throw new Error("No response from OpenAI");
  }

  try {
    const result = JSON.parse(content);
    return {
      status: result.status || "incorrect",
      feedback: result.feedback || "No feedback provided",
      score: result.score || 0,
    };
  } catch (e) {
    throw new Error(`Failed to parse OpenAI response: ${e}`);
  }
}

/**
 * Call Google Gemini API for review
 * Documentation: https://ai.google.dev/api/models
 */
async function reviewWithGemini(
  prompt: string,
  apiKey: string,
  model: string,
  systemPrompt?: string
): Promise<AIReviewResult> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model || "gemini-pro"}:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: prompt,
              },
            ],
          },
        ],
        systemInstruction: {
          parts: [
            {
              text: systemPrompt || "You are an expert assessment reviewer. Review responses accurately and provide constructive feedback. Always respond with valid JSON containing 'status' (correct, incorrect, or partially_correct), 'feedback' (a detailed explanation), and 'score' (a number).",
            },
          ],
        },
        generationConfig: {
          temperature: 0.3,
          responseMimeType: "application/json",
        },
      }),
    }
  );

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: "Unknown error" }));
    throw new Error(`Gemini API error: ${error.error?.message || response.statusText}`);
  }

  const data = await response.json();
  const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
  
  if (!content) {
    throw new Error("No response from Gemini");
  }

  try {
    const result = JSON.parse(content);
    return {
      status: result.status || "incorrect",
      feedback: result.feedback || "No feedback provided",
      score: result.score || 0,
    };
  } catch (e) {
    throw new Error(`Failed to parse Gemini response: ${e}`);
  }
}

/**
 * Call OpenRouter API for review
 */
async function reviewWithOpenRouter(
  prompt: string,
  apiKey: string,
  model: string,
  systemPrompt?: string
): Promise<AIReviewResult> {
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": process.env.FRONTEND_URL || process.env.APP_BASE_URL || "",
      "X-Title": "Cortex",
    },
    body: JSON.stringify({
      model: model || "openai/gpt-4",
      messages: [
        {
          role: "system",
          content: (systemPrompt ?? "You are an expert assessment reviewer. Review responses accurately and provide constructive feedback.") as string,
        },
        {
          role: "user",
          content: prompt,
        },
      ],
      temperature: 0.3,
    }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: "Unknown error" }));
    throw new Error(`OpenRouter API error: ${error.error?.message || response.statusText}`);
  }

  const data = await response.json();
  const content = data.choices[0]?.message?.content;
  
  if (!content) {
    throw new Error("No response from OpenRouter");
  }

  try {
    // OpenRouter might not support JSON mode, so try to extract JSON from response
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    const result = jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(content);
    return {
      status: result.status || "incorrect",
      feedback: result.feedback || "No feedback provided",
      score: result.score || 0,
    };
  } catch (e) {
    throw new Error(`Failed to parse OpenRouter response: ${e}`);
  }
}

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

/**
 * Review a block response using AI
 */
export async function reviewBlockResponse(
  clientId: string,
  request: AIReviewRequest
): Promise<AIReviewResult> {
  const { block } = request;
  
  // Global platform settings to retrieve API keys/models
  const platformSettings = await storage.getGlobalPlatformSettings();
  if (!platformSettings?.llmConfig) {
    throw new Error("Global platform settings not found");
  }
  // Client platform settings for client-scoped system prompts (non-secret)
  const clientSettings = await storage.getPlatformSettings(clientId);
  
  const { aiBuilderModel, visionModel } = platformSettings.llmConfig;
  const useVideoAnalysis =
    block.type === "video_response" && !!block.config?.useVideoAnalysis;

  // Model selection uses Platform Settings (not per-block aiReviewProvider):
  // - Audio: always AI Builder model (grades transcription)
  // - Video + video analysis: Vision model when set, else AI Builder
  // - Video without video analysis: AI Builder model (grades transcription)
  // - Other types: vision model only when useVideoAnalysis is on
  let modelToUse: string | undefined;
  if (block.type === "audio_response") {
    modelToUse = aiBuilderModel;
  } else if (block.type === "video_response") {
    modelToUse =
      useVideoAnalysis && visionModel
        ? visionModel
        : aiBuilderModel || visionModel;
  } else if (useVideoAnalysis) {
    modelToUse = visionModel || aiBuilderModel;
  } else {
    modelToUse = aiBuilderModel;
  }

  if (!modelToUse?.trim()) {
    throw new Error(
      "AI Model for Assessment Builder is not configured in Platform Settings (required for audio/video grading)"
    );
  }
  
  const resolveProviderAndApiKey = (model: string): { provider: "openai" | "googleGemini" | "openRouter"; apiKey: string; actualModel: string } => {
    const provider = getProviderFromModel(model);
    const actualModel = model;

    let apiKey: string;
    if (provider === "openai") {
      const openaiConfig = platformSettings.llmConfig.openai;
      if (!isProviderConfigured(openaiConfig)) {
        throw new Error("OpenAI is not configured or API key is missing");
      }
      const openaiStoredKey = openaiConfig!.apiKey!;
      apiKey = isEncrypted(openaiStoredKey) ? decryptApiKey(openaiStoredKey) : openaiStoredKey;
    } else if (provider === "googleGemini") {
      const geminiConfig = platformSettings.llmConfig.googleGemini;
      if (!isProviderConfigured(geminiConfig)) {
        throw new Error("Google Gemini is not configured or API key is missing");
      }
      const geminiStoredKey = geminiConfig!.apiKey!;
      apiKey = isEncrypted(geminiStoredKey) ? decryptApiKey(geminiStoredKey) : geminiStoredKey;
    } else if (provider === "openRouter") {
      const openRouterConfig = platformSettings.llmConfig.openRouter;
      if (!isProviderConfigured(openRouterConfig)) {
        throw new Error("OpenRouter is not configured or API key is missing");
      }
      const openRouterStoredKey = openRouterConfig!.apiKey!;
      apiKey = isEncrypted(openRouterStoredKey)
        ? decryptApiKey(openRouterStoredKey)
        : openRouterStoredKey;
    } else {
      throw new Error(`Unsupported AI provider: ${provider}`);
    }

    apiKey = apiKey.trim().replace(/[\r\n\u2028\u2029\u0085]/g, "");
    return { provider, apiKey, actualModel };
  };

  const callProvider = async (
    provider: "openai" | "googleGemini" | "openRouter",
    apiKey: string,
    model: string,
    prompt: string,
    systemPrompt?: string
  ): Promise<AIReviewResult> => {
    if (provider === "openai") {
      return reviewWithOpenAI(prompt, apiKey, model, systemPrompt);
    }
    if (provider === "googleGemini") {
      return reviewWithGemini(prompt, apiKey, model, systemPrompt);
    }
    if (provider === "openRouter") {
      return reviewWithOpenRouter(prompt, apiKey, model, systemPrompt ?? undefined);
    }
    throw new Error(`Unsupported provider: ${provider}`);
  };

  // Generate prompt
  const prompt = generateReviewPrompt(request);

  // Get stored system prompt
  const systemPrompt = clientSettings?.systemPrompts?.aiReviewSystem;

  // Call primary model/provider, with fallback for video-analysis path
  let result: AIReviewResult;
  const primary = resolveProviderAndApiKey(modelToUse);
  try {
    result = await callProvider(primary.provider, primary.apiKey, primary.actualModel, prompt, systemPrompt);
  } catch (primaryError: any) {
    const fallbackModel = aiBuilderModel;
    const canFallback =
      block.type === "video_response" &&
      useVideoAnalysis &&
      !!fallbackModel &&
      fallbackModel !== modelToUse;

    if (!canFallback) {
      throw primaryError;
    }

    console.warn(
      `[AIReviewService] Vision-model review failed (${primaryError?.message || "unknown error"}). Falling back to AI Builder model: ${fallbackModel}`
    );

    const fallback = resolveProviderAndApiKey(fallbackModel);
    result = await callProvider(fallback.provider, fallback.apiKey, fallback.actualModel, prompt, systemPrompt);
  }
  
  // Calculate score based on status and maxScore
  const { maxScore } = request;
  if (result.status === "correct") {
    result.score = maxScore;
  } else if (result.status === "partially_correct") {
    result.score = Math.floor(maxScore / 2);
  } else {
    result.score = 0;
  }
  
  return result;
}



