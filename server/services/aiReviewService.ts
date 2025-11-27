import { storage } from "../storage";
import { decryptApiKey, isEncrypted } from "../utils/encryption";
import type { Block, BlockResponse } from "@shared/schema";

interface AIReviewResult {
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
    // Use transcription if available, otherwise check for media URL
    if (responseData.transcription && responseData.transcription.trim().length > 0) {
      userResponse = responseData.transcription;
      console.log(`[AIReviewService] Using transcription for video response (${responseData.transcription.length} chars)`);
    } else if (responseData.mediaUrl || responseData.mediaDataUrl) {
      // Media exists but no transcription - this shouldn't happen if transcription ran during submission
      userResponse = "[Video response submitted but transcription is missing. The video file is available but cannot be reviewed by AI without transcription. Please ensure transcription is enabled and working.]";
      console.warn(`[AIReviewService] Video response has media but no transcription. Media URL: ${responseData.mediaUrl ? 'present' : 'missing'}, Data URL: ${responseData.mediaDataUrl ? 'present' : 'missing'}`);
    } else {
      // No media and no transcription
      userResponse = "[No video response was provided for review. To receive an assessment, please ensure the video is uploaded and accessible.]";
      console.warn(`[AIReviewService] Video response has no media and no transcription`);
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
  
  // Add review instructions
  context += `\nPlease review the user's response and provide:
1. Status: "correct", "incorrect", or "partially_correct"
2. Feedback: A brief explanation of your assessment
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
  model: string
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
        content: "You are an expert assessment reviewer. Review responses accurately and provide constructive feedback.",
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
  model: string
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
              text: "You are an expert assessment reviewer. Review responses accurately and provide constructive feedback. Always respond with valid JSON containing 'status' (correct, incorrect, or partially_correct), 'feedback' (a detailed explanation), and 'score' (a number).",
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
  model: string
): Promise<AIReviewResult> {
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": process.env.FRONTEND_URL || "http://localhost:5000",
      "X-Title": "Alchemist",
    },
    body: JSON.stringify({
      model: model || "openai/gpt-4",
      messages: [
        {
          role: "system",
          content: "You are an expert assessment reviewer. Review responses accurately and provide constructive feedback.",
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
 * Review a block response using AI
 */
export async function reviewBlockResponse(
  clientId: string,
  request: AIReviewRequest
): Promise<AIReviewResult> {
  const { block } = request;
  
  // Get AI provider and model from block config
  const provider = block.config?.aiReviewProvider;
  const model = block.config?.aiReviewModel;
  
  if (!provider) {
    throw new Error("No AI provider configured for this block");
  }
  
  // Get platform settings to retrieve API keys
  const platformSettings = await storage.getPlatformSettings(clientId);
  if (!platformSettings?.llmConfig) {
    throw new Error("Platform settings not found");
  }
  
  // Get and decrypt API key
  let apiKey: string;
  let actualModel = model;
  
  if (provider === "openai") {
    const openaiConfig = platformSettings.llmConfig.openai;
    if (!openaiConfig?.enabled || !openaiConfig.apiKey) {
      throw new Error("OpenAI is not configured or API key is missing");
    }
    apiKey = isEncrypted(openaiConfig.apiKey) 
      ? decryptApiKey(openaiConfig.apiKey) 
      : openaiConfig.apiKey;
    actualModel = model || openaiConfig.model || "gpt-4";
  } else if (provider === "googleGemini") {
    const geminiConfig = platformSettings.llmConfig.googleGemini;
    if (!geminiConfig?.enabled || !geminiConfig.apiKey) {
      throw new Error("Google Gemini is not configured or API key is missing");
    }
    apiKey = isEncrypted(geminiConfig.apiKey) 
      ? decryptApiKey(geminiConfig.apiKey) 
      : geminiConfig.apiKey;
    actualModel = model || geminiConfig.model || "gemini-pro";
  } else if (provider === "openRouter") {
    const openRouterConfig = platformSettings.llmConfig.openRouter;
    if (!openRouterConfig?.enabled || !openRouterConfig.apiKey) {
      throw new Error("OpenRouter is not configured or API key is missing");
    }
    apiKey = isEncrypted(openRouterConfig.apiKey) 
      ? decryptApiKey(openRouterConfig.apiKey) 
      : openRouterConfig.apiKey;
    actualModel = model || openRouterConfig.defaultModel || "openai/gpt-4";
  } else {
    throw new Error(`Unsupported AI provider: ${provider}`);
  }
  
  // Generate prompt
  const prompt = generateReviewPrompt(request);
  
  // Call appropriate API
  let result: AIReviewResult;
  if (provider === "openai") {
    result = await reviewWithOpenAI(prompt, apiKey, actualModel);
  } else if (provider === "googleGemini") {
    result = await reviewWithGemini(prompt, apiKey, actualModel);
  } else if (provider === "openRouter") {
    result = await reviewWithOpenRouter(prompt, apiKey, actualModel);
  } else {
    throw new Error(`Unsupported provider: ${provider}`);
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


