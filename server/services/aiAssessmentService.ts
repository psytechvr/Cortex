import { storage } from "../storage";
import { decryptApiKey, isEncrypted } from "../utils/encryption";
import { isProviderConfigured } from "../utils/llmConfigHelpers";
import { getBlockTypeSchemaDocumentation } from "./blockTypeSchemas";
import type { Block, InsertBlock } from "@shared/schema";

interface GenerateAssessmentParams {
  clientId: string;
  projectId: string;
  name: string;
  jobRole: string;
  jobDescription: string;
  skills: string[];
  level: "junior" | "semi-senior" | "senior" | "pro";
  intendedUse: "recruiting";
  blockTypes: Block["type"][];
  aiBuilderModel: string;
}

interface GeneratedBlock {
  type: Block["type"];
  title?: string;
  instructions: string;
  required?: boolean;
  timeLimitSeconds?: number;
  config: any;
}

interface AIResponse {
  blocks: GeneratedBlock[];
}

/**
 * Determine AI provider from model ID
 */
function getProviderFromModel(model: string): "openai" | "googleGemini" | "openRouter" {
  if (model.includes("/") && !model.startsWith("openai/")) {
    return "openRouter";
  } else if (model.startsWith("openai/") || (model.includes("gpt") && !model.includes("/"))) {
    return "openai";
  } else if (model.includes("gemini")) {
    return "googleGemini";
  }
  // Default to OpenAI if unclear
  return "openai";
}

/**
 * Generate review prompt for video/audio response blocks
 */
function generateReviewPromptForMediaResponse(level: "junior" | "semi-senior" | "senior" | "pro"): string {
  const levelExpectations = {
    junior: "entry-level understanding and basic technical knowledge",
    "semi-senior": "some experience and intermediate technical knowledge",
    senior: "experienced professional with strong technical knowledge",
    pro: "expert-level understanding and advanced technical expertise",
  };

  return `Evaluate this ${level} level candidate's response based on the following criteria. Your role is to assess candidates critically, fairly, and factually. Avoid sycophantic language, default agreement, or excessive praise. Focus on accuracy, clarity, and objective performance evaluation.

1. **Overall Response Quality**: Does the candidate's response effectively address the key components of the question? Assess whether all important aspects are covered and the response is complete. Be critical of incomplete or superficial responses.

2. **Relevance**: Is the candidate's response relevant to the question asked? Ensure the candidate is not answering unrelated topics or going off on tangents. The response should directly address what was asked. Flag any irrelevant content.

3. **Technical Accuracy**: Does the response demonstrate technical knowledge appropriate to the ${level} level? For ${level} candidates, expect ${levelExpectations[level]}. Verify that technical concepts, terminology, and explanations are correct and at the appropriate depth. Identify and note any technical errors or misconceptions.

4. **Clarity**: Is the response clear and well-structured? Assess the candidate's ability to communicate ideas coherently, use appropriate language, and organize their thoughts logically. Be critical of unclear, disorganized, or poorly articulated responses.

5. **Understanding of Subject Matter**: Does the response show genuine understanding of the subject matter or role appropriate to the ${level} level? Look for evidence of comprehension beyond surface-level knowledge, including practical application, problem-solving approach, or strategic thinking where relevant. Distinguish between memorized answers and genuine understanding.

**Review Guidelines:**
- Be critical and objective in your assessment
- Avoid defaulting to agreement or praise
- Focus on factual accuracy and performance
- Identify weaknesses and areas for improvement
- Provide fair but honest feedback
- Do not use sycophantic or overly positive language unless genuinely warranted

Provide a comprehensive review that addresses each of these criteria and assign a score accordingly.`;
}

/**
 * Generate prompt for AI assessment generation
 */
function generateAssessmentPrompt(params: GenerateAssessmentParams): string {
  const { jobRole, jobDescription, skills, level, intendedUse, blockTypes } = params;
  
  const levelDescriptions = {
    junior: "Easy - suitable for entry-level candidates",
    "semi-senior": "Medium - suitable for candidates with some experience",
    senior: "Hard - suitable for experienced candidates",
    pro: "Expert - suitable for senior/lead candidates",
  };

  const pointsGuidelines = {
    junior: "1-2 points per block",
    "semi-senior": "2-3 points per block",
    senior: "3-5 points per block",
    pro: "5-10 points per block",
  };

  const blockTypeNames = blockTypes.map(type => {
    const names: Record<Block["type"], string> = {
      multiple_choice: "Multiple Choice",
      multi_select: "Multi-Select",
      free_text: "Free Text",
      coding_block: "Coding Block",
      latex_block: "LaTeX Block",
      audio_response: "Audio Response",
      video_response: "Video Response",
      media_stimulus: "Media Block",
      comparison_block: "Comparison Block",
    };
    return names[type];
  }).join(", ");

  const prompt = `You are an expert assessment creator. Create a comprehensive assessment for evaluating candidates.

## Job Information
- **Role**: ${jobRole}
- **Level**: ${level} (${levelDescriptions[level]})
- **Skills to Evaluate**: ${skills.join(", ")}
- **Job Description**:
${jobDescription}

## Assessment Purpose
${intendedUse === "recruiting" 
  ? `Create an assessment for ${jobRole} to evaluate candidates of ${level} level, focusing on ${skills.join(", ")}.`
  : `Create an assessment that contains instructional materials and knowledge checks for ${jobRole} to enhance ${skills.join(", ")} for employees with ${level} experience.`
}

## Block Types to Use
You must create blocks using ONLY these types: ${blockTypeNames}

## Block Type Schema Documentation
${getBlockTypeSchemaDocumentation()}

## Instructions
1. Create 5-10 blocks that comprehensively assess the required skills
2. Mix different block types appropriately (use the available types: ${blockTypeNames})
3. Assign points based on difficulty: ${pointsGuidelines[level]}
4. Set reasonable time limits (30-300 seconds) based on block complexity
5. For multiple choice/multi-select: Create 3-5 options with clear correct/incorrect answers
   - **CRITICAL**: Ensure ALL options (both correct and incorrect) have similar lengths (within 20% of each other)
   - Incorrect answers should be plausible and well-written, not obviously wrong
   - Avoid making the correct answer noticeably longer or shorter than incorrect options
   - This prevents candidates from easily identifying the correct answer by length alone
6. For coding blocks: Specify the programming language (e.g., "javascript", "python", "java", "typescript")
7. For free text: Include suggested response text in \`config.placeholder\` for grading (this is NOT shown to users)
8. For media/comparison blocks: Structure placeholders but note that actual media files won't be generated
9. Make questions progressively more challenging
10. Ensure questions are relevant to the job role and skills
11. **For video_response and audio_response blocks**: ALWAYS include \`config.aiReviewPrompt\` with custom review instructions that:
    - Instruct the AI to avoid sycophantic language and default agreement or praise
    - Emphasize critical, fair, and factual assessment
    - Focus on accuracy, clarity, and objective performance
    - Include criteria for: Overall response quality, Relevance, Technical Accuracy, Clarity, and Understanding appropriate to the ${level} level
    - Direct the AI to identify weaknesses and areas for improvement
    - Ensure fair but honest feedback without excessive praise

## Response Format
Respond with a valid JSON object in this exact format:
{
  "blocks": [
    {
      "type": "multiple_choice",
      "title": "Optional block title",
      "instructions": "The question or prompt for the candidate",
      "required": true,
      "timeLimitSeconds": 60,
      "config": {
        "points": 2,
        "options": [
          {
            "id": "opt1",
            "label": "Option 1 text",
            "value": "opt1",
            "correct": true
          },
          {
            "id": "opt2",
            "label": "Option 2 text",
            "value": "opt2",
            "correct": false
          }
        ]
      }
    }
  ]
}

Important:
- All blocks must have \`instructions\` (the question/prompt)
- Points should follow: ${pointsGuidelines[level]}
- For multiple_choice: exactly ONE option must have \`correct: true\`
- For multi_select: one or MORE options can have \`correct: true\`
- **For multiple_choice and multi_select**: ALL option labels must have similar lengths (within 20% of each other) to prevent length-based guessing
- For coding_block: include \`config.language\` and optionally \`config.example\`
- For free_text: include \`config.placeholder\` (suggested response for grading, not shown to users)
- For video_response and audio_response: ALWAYS include \`config.aiReviewPrompt\` with detailed review criteria
- Return ONLY valid JSON, no markdown formatting or code blocks`;

  return prompt;
}

/**
 * Call OpenAI API for assessment generation
 */
async function generateWithOpenAI(
  prompt: string,
  apiKey: string,
  model: string,
  systemPrompt?: string
): Promise<AIResponse> {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || "gpt-4",
      messages: [
        {
          role: "system",
          content: systemPrompt || "You are an expert assessment creator. Always respond with valid JSON only, no markdown formatting.",
        },
        {
          role: "user",
          content: prompt,
        },
      ],
      temperature: 0.7,
      response_format: { type: "json_object" },
    }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: { message: response.statusText } }));
    throw new Error(`OpenAI API error: ${error.error?.message || response.statusText}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  
  if (!content) {
    throw new Error("No response from OpenAI");
  }

  try {
    // Parse JSON response
    const result = JSON.parse(content);
    return result as AIResponse;
  } catch (e) {
    throw new Error(`Failed to parse OpenAI response: ${e}`);
  }
}

/**
 * Call Google Gemini API for assessment generation
 */
async function generateWithGemini(
  prompt: string,
  apiKey: string,
  model: string,
  systemPrompt?: string
): Promise<AIResponse> {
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
              text: systemPrompt || "You are an expert assessment creator. Always respond with valid JSON only, no markdown formatting.",
            },
          ],
        },
        generationConfig: {
          temperature: 0.7,
          responseMimeType: "application/json",
        },
      }),
    }
  );

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: { message: response.statusText } }));
    throw new Error(`Gemini API error: ${error.error?.message || response.statusText}`);
  }

  const data = await response.json();
  const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
  
  if (!content) {
    throw new Error("No response from Gemini");
  }

  try {
    const result = JSON.parse(content);
    return result as AIResponse;
  } catch (e) {
    throw new Error(`Failed to parse Gemini response: ${e}`);
  }
}

/**
 * Call OpenRouter API for assessment generation
 */
async function generateWithOpenRouter(
  prompt: string,
  apiKey: string,
  model: string,
  systemPrompt?: string
): Promise<AIResponse> {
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
          content: systemPrompt || "You are an expert assessment creator. Always respond with valid JSON only, no markdown formatting.",
        },
        {
          role: "user",
          content: prompt,
        },
      ],
      temperature: 0.7,
    }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: { message: response.statusText } }));
    throw new Error(`OpenRouter API error: ${error.error?.message || response.statusText}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  
  if (!content) {
    throw new Error("No response from OpenRouter");
  }

  try {
    // OpenRouter might not support JSON mode, so try to extract JSON from response
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    const result = jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(content);
    return result as AIResponse;
  } catch (e) {
    throw new Error(`Failed to parse OpenRouter response: ${e}`);
  }
}

/**
 * Generate an assessment using AI
 */
export async function generateAIAssessment(params: GenerateAssessmentParams): Promise<{ assessmentId: string; blocksCreated: number }> {
  const { clientId, projectId, name, aiBuilderModel } = params;

  // Global platform settings to retrieve API keys/models
  const globalSettings = await storage.getGlobalPlatformSettings();
  if (!globalSettings?.llmConfig) {
    throw new Error("Global platform settings not found");
  }
  // Client platform settings for client-scoped system prompts (non-secret)
  const clientSettings = await storage.getPlatformSettings(clientId);

  // Determine provider and get API key
  const provider = getProviderFromModel(aiBuilderModel);
  let apiKey: string;
  let actualModel = aiBuilderModel;

  if (provider === "openai") {
    const openaiConfig = globalSettings.llmConfig.openai;
    if (!isProviderConfigured(openaiConfig)) {
      console.error("[AIAssessmentService] OpenAI config check:", {
        enabled: openaiConfig?.enabled,
        hasApiKey: !!openaiConfig?.apiKey,
        clientId: clientId,
      });
      throw new Error("OpenAI is not configured or API key is missing");
    }
    const openaiStoredKey = openaiConfig!.apiKey!;
    console.log(`[AIAssessmentService] OpenAI config check: enabled=${openaiConfig!.enabled}, hasApiKey=true, isEncrypted=${isEncrypted(openaiStoredKey)}`);
    apiKey = isEncrypted(openaiStoredKey) 
      ? (console.log("[AIAssessmentService] Decrypting OpenAI API key..."), decryptApiKey(openaiStoredKey))
      : openaiStoredKey;
    
    // Clean the API key: remove any whitespace, line breaks, or control characters
    // This fixes issues where decrypted keys might have unexpected characters
    apiKey = apiKey.trim().replace(/[\r\n\u2028\u2029\u0085]/g, '');
    
    console.log(`[AIAssessmentService] Using OpenAI with model: ${actualModel}, API key length: ${apiKey ? apiKey.length : 0}, starts with 'sk-': ${apiKey.startsWith('sk-')}`);
    // If model is "openai/gpt-4", extract just "gpt-4"
    if (actualModel.startsWith("openai/")) {
      actualModel = actualModel.replace("openai/", "");
    }
  } else if (provider === "googleGemini") {
    const geminiConfig = globalSettings.llmConfig.googleGemini;
    if (!isProviderConfigured(geminiConfig)) {
      throw new Error("Google Gemini is not configured or API key is missing");
    }
    const geminiStoredKey = geminiConfig!.apiKey!;
    apiKey = isEncrypted(geminiStoredKey) 
      ? decryptApiKey(geminiStoredKey) 
      : geminiStoredKey;
    
    // Clean the API key: remove any whitespace, line breaks, or control characters
    apiKey = apiKey.trim().replace(/[\r\n\u2028\u2029\u0085]/g, '');
  } else if (provider === "openRouter") {
    const openRouterConfig = globalSettings.llmConfig.openRouter;
    if (!isProviderConfigured(openRouterConfig)) {
      throw new Error("OpenRouter is not configured or API key is missing");
    }
    const openRouterStoredKey = openRouterConfig!.apiKey!;
    apiKey = isEncrypted(openRouterStoredKey) 
      ? decryptApiKey(openRouterStoredKey) 
      : openRouterStoredKey;
    
    // Clean the API key: remove any whitespace, line breaks, or control characters
    apiKey = apiKey.trim().replace(/[\r\n\u2028\u2029\u0085]/g, '');
  } else {
    throw new Error(`Unsupported AI provider: ${provider}`);
  }

  // Generate prompt - use stored prompt or default
  const storedPrompt = clientSettings?.systemPrompts?.assessmentGeneration;
  const basePrompt = storedPrompt || generateAssessmentPrompt(params);
  
  // Replace placeholders in stored prompt if it's a template
  const prompt = storedPrompt 
    ? basePrompt
        .replace(/{jobRole}/g, params.jobRole)
        .replace(/{level}/g, params.level)
        .replace(/{skills}/g, params.skills.join(", "))
        .replace(/{jobDescription}/g, params.jobDescription)
        .replace(/{assessmentPurpose}/g, params.intendedUse === "recruiting" 
          ? `Create an assessment for ${params.jobRole} to evaluate candidates of ${params.level} level, focusing on ${params.skills.join(", ")}.`
          : `Create an assessment that contains instructional materials and knowledge checks for ${params.jobRole} to enhance ${params.skills.join(", ")} for employees with ${params.level} experience.`)
        .replace(/{blockTypes}/g, params.blockTypes.map(type => {
          const names: Record<Block["type"], string> = {
            multiple_choice: "Multiple Choice",
            multi_select: "Multi-Select",
            free_text: "Free Text",
            coding_block: "Coding Block",
            latex_block: "LaTeX Block",
            audio_response: "Audio Response",
            video_response: "Video Response",
            media_stimulus: "Media Block",
            comparison_block: "Comparison Block",
          };
          return names[type];
        }).join(", "))
        .replace(/{blockTypeSchema}/g, getBlockTypeSchemaDocumentation())
    : basePrompt;

  // Call appropriate API
  let aiResponse: AIResponse;
  try {
    if (provider === "openai") {
      aiResponse = await generateWithOpenAI(prompt, apiKey, actualModel);
    } else if (provider === "googleGemini") {
      aiResponse = await generateWithGemini(prompt, apiKey, actualModel);
    } else if (provider === "openRouter") {
      aiResponse = await generateWithOpenRouter(prompt, apiKey, actualModel);
    } else {
      throw new Error(`Unsupported provider: ${provider}`);
    }
  } catch (error: any) {
    console.error("[AIAssessmentService] Error calling AI API:", error);
    console.error("[AIAssessmentService] Error details:", {
      message: error?.message,
      code: error?.code,
      status: error?.status,
      provider: provider,
      model: actualModel,
      hasApiKey: !!apiKey,
      apiKeyLength: apiKey ? apiKey.length : 0,
    });
    throw new Error(`Failed to generate assessment: ${error.message || error.toString()}`);
  }

  // Validate response
  if (!aiResponse.blocks || !Array.isArray(aiResponse.blocks) || aiResponse.blocks.length === 0) {
    throw new Error("AI response did not contain valid blocks");
  }

  // Create assessment
  const assessment = await storage.createAssessment({
    name,
    description: `AI-generated assessment for ${params.jobRole} (${params.level} level)`,
    projectId,
    clientId,
    status: "draft",
    archived: false,
    tags: params.skills,
    settings: {},
  });

  // Create blocks
  let order = 0;
  const createdBlocks: Block[] = [];

  for (const blockData of aiResponse.blocks) {
    try {
      // Validate block structure
      if (!blockData.type || !blockData.instructions) {
        console.warn(`[AIAssessmentService] Skipping invalid block: missing type or instructions`, blockData);
        continue;
      }

      // Ensure block type is in the allowed list
      if (!params.blockTypes.includes(blockData.type)) {
        console.warn(`[AIAssessmentService] Skipping block with disallowed type: ${blockData.type}`);
        continue;
      }

      // Prepare config with defaults
      const config = blockData.config || {};

      // For video_response and audio_response blocks, ensure aiReviewPrompt is set
      if ((blockData.type === "video_response" || blockData.type === "audio_response") && !config.aiReviewPrompt) {
        const storedMediaPrompt = clientSettings?.systemPrompts?.mediaResponseReview;
        const mediaPrompt = storedMediaPrompt 
          ? storedMediaPrompt.replace(/{level}/g, params.level)
          : generateReviewPromptForMediaResponse(params.level);
        config.aiReviewPrompt = mediaPrompt;
        console.log(`[AIAssessmentService] Added review prompt for ${blockData.type} block`);
      }

      // For free_text, coding_block, and latex_block blocks, set default AI review provider
      if (blockData.type === "free_text" || blockData.type === "coding_block" || blockData.type === "latex_block") {
        if (!config.aiReviewProvider) {
          config.aiReviewProvider = "openai";
          config.aiReviewModel = "gpt-5.1";
          console.log(`[AIAssessmentService] Set default AI review provider (OpenAI GPT-5.1) for ${blockData.type} block`);
        }
      }

      const insertBlock: InsertBlock = {
        assessmentId: assessment.id,
        type: blockData.type,
        order: order++,
        title: blockData.title || null,
        instructions: blockData.instructions,
        required: blockData.required !== false, // Default to true
        timeLimitSeconds: blockData.timeLimitSeconds || null,
        config,
      };

      const block = await storage.createBlock(insertBlock);
      createdBlocks.push(block);
    } catch (error: any) {
      console.error(`[AIAssessmentService] Error creating block:`, error, blockData);
      // Continue with other blocks even if one fails
    }
  }

  if (createdBlocks.length === 0) {
    throw new Error("Failed to create any blocks. Please check the AI response format.");
  }

  console.log(`[AIAssessmentService] Created assessment ${assessment.id} with ${createdBlocks.length} blocks`);

  return {
    assessmentId: assessment.id,
    blocksCreated: createdBlocks.length,
  };
}

