import { storage } from "../storage";
import { decryptApiKey, isEncrypted } from "../utils/encryption";
import { GoogleGenAI } from "@google/genai";

/**
 * Compare two images using a vision LLM to determine if they show the same person
 */
export async function compareFaceImages(
  image1Base64: string,
  image2Base64: string,
  clientId: string
): Promise<{ certainty: number; model: string; timestamp: string }> {
  const platformSettings = await storage.getGlobalPlatformSettings();
  const llmConfig = platformSettings?.llmConfig || {};
  const visionModel = llmConfig.visionModel;

  if (!visionModel) {
    throw new Error("No vision model configured in platform settings");
  }

  // Determine provider from model name
  let provider: "googleGemini" | "openai" = "googleGemini";
  let apiKey: string | undefined;
  
  if (visionModel.startsWith("gpt-") || visionModel.startsWith("o1-") || visionModel.startsWith("o3-") || visionModel.startsWith("o4-")) {
    provider = "openai";
    if (llmConfig.openai?.apiKey) {
      apiKey = isEncrypted(llmConfig.openai.apiKey)
        ? decryptApiKey(llmConfig.openai.apiKey)
        : llmConfig.openai.apiKey;
    }
  } else {
    // Assume Gemini
    if (llmConfig.googleGemini?.apiKey) {
      apiKey = isEncrypted(llmConfig.googleGemini.apiKey)
        ? decryptApiKey(llmConfig.googleGemini.apiKey)
        : llmConfig.googleGemini.apiKey;
    }
  }

  if (!apiKey) {
    throw new Error(`No API key configured for ${provider}`);
  }

  // Clean the API key: remove any whitespace, line breaks, or control characters
  // This fixes issues where decrypted keys might have unexpected characters
  apiKey = apiKey.trim().replace(/[\r\n\u2028\u2029\u0085]/g, '');

  // Remove data URL prefix if present
  const cleanImage1 = image1Base64.replace(/^data:image\/[a-z]+;base64,/, "");
  const cleanImage2 = image2Base64.replace(/^data:image\/[a-z]+;base64,/, "");

  if (provider === "googleGemini") {
    return await compareWithGemini(cleanImage1, cleanImage2, visionModel, apiKey);
  } else {
    return await compareWithOpenAI(cleanImage1, cleanImage2, visionModel, apiKey);
  }
}

/**
 * Compare images using Google Gemini Vision
 */
async function compareWithGemini(
  image1Base64: string,
  image2Base64: string,
  model: string,
  apiKey: string
): Promise<{ certainty: number; model: string; timestamp: string }> {
  // Extract model name (handle formats like "models/gemini-1.5-pro" or just "gemini-1.5-pro")
  let modelName = model;
  if (model.includes("/")) {
    modelName = model.split("/").pop() || model;
  }
  // Remove "models/" prefix if present
  modelName = modelName.replace(/^models\//, "");
  
  try {
    const ai = new GoogleGenAI({ apiKey });
    
    const contents = [
      {
        inlineData: {
          mimeType: "image/jpeg",
          data: image1Base64,
        },
      },
      {
        inlineData: {
          mimeType: "image/jpeg",
          data: image2Base64,
        },
      },
      {
        text: "Compare the 2 screenshots and output a certainty percentage that both pictures are of the same person. Respond with ONLY a number between 0 and 100, where 100 means definitely the same person and 0 means definitely different people.",
      },
    ];

    const response = await ai.models.generateContent({
      model: modelName,
      contents: contents,
    });

    const text = response.text || "";
    
    // Extract number from response
    const match = text.match(/\d+/);
    const certainty = match ? Math.min(100, Math.max(0, parseInt(match[0], 10))) : 50;

    return {
      certainty,
      model,
      timestamp: new Date().toISOString(),
    };
  } catch (error: any) {
    throw new Error(`Gemini API error: ${error?.message || error}`);
  }
}

/**
 * Compare images using OpenAI Vision
 */
async function compareWithOpenAI(
  image1Base64: string,
  image2Base64: string,
  model: string,
  apiKey: string
): Promise<{ certainty: number; model: string; timestamp: string }> {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Compare the 2 screenshots and output a certainty percentage that both pictures are of the same person. Respond with ONLY a number between 0 and 100, where 100 means definitely the same person and 0 means definitely different people.",
            },
            {
              type: "image_url",
              image_url: {
                url: `data:image/jpeg;base64,${image1Base64}`,
              },
            },
            {
              type: "image_url",
              image_url: {
                url: `data:image/jpeg;base64,${image2Base64}`,
              },
            },
          ],
        },
      ],
      max_tokens: 10,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => response.statusText);
    throw new Error(`OpenAI API error: ${response.status} ${errorText}`);
  }

  const data = await response.json();
  const text = data.choices?.[0]?.message?.content || "";
  
  // Extract number from response
  const match = text.match(/\d+/);
  const certainty = match ? Math.min(100, Math.max(0, parseInt(match[0], 10))) : 50;

  return {
    certainty,
    model,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Extract name from Photo ID using a vision LLM
 */
export async function extractNameFromPhotoId(
  photoIdBase64: string,
  clientId: string
): Promise<{ extractedName: string; model: string; timestamp: string }> {
  const platformSettings = await storage.getGlobalPlatformSettings();
  const llmConfig = platformSettings?.llmConfig || {};
  const visionModel = llmConfig.visionModel;

  if (!visionModel) {
    throw new Error("No vision model configured in platform settings");
  }

  // Determine provider from model name
  let provider: "googleGemini" | "openai" = "googleGemini";
  let apiKey: string | undefined;
  
  if (visionModel.startsWith("gpt-") || visionModel.startsWith("o1-") || visionModel.startsWith("o3-") || visionModel.startsWith("o4-")) {
    provider = "openai";
    if (llmConfig.openai?.apiKey) {
      apiKey = isEncrypted(llmConfig.openai.apiKey)
        ? decryptApiKey(llmConfig.openai.apiKey)
        : llmConfig.openai.apiKey;
    }
  } else {
    // Assume Gemini
    if (llmConfig.googleGemini?.apiKey) {
      apiKey = isEncrypted(llmConfig.googleGemini.apiKey)
        ? decryptApiKey(llmConfig.googleGemini.apiKey)
        : llmConfig.googleGemini.apiKey;
    }
  }

  if (!apiKey) {
    throw new Error(`No API key configured for ${provider}`);
  }

  // Clean the API key: remove any whitespace, line breaks, or control characters
  // This fixes issues where decrypted keys might have unexpected characters
  apiKey = apiKey.trim().replace(/[\r\n\u2028\u2029\u0085]/g, '');

  // Remove data URL prefix if present
  const cleanImage = photoIdBase64.replace(/^data:image\/[a-z]+;base64,/, "");

  if (provider === "googleGemini") {
    return await extractNameWithGemini(cleanImage, visionModel, apiKey);
  } else {
    return await extractNameWithOpenAI(cleanImage, visionModel, apiKey);
  }
}

/**
 * Extract name from Photo ID using Google Gemini Vision (using new @google/genai SDK)
 */
async function extractNameWithGemini(
  imageBase64: string,
  model: string,
  apiKey: string
): Promise<{ extractedName: string; model: string; timestamp: string }> {
  // Extract model name (handle formats like "models/gemini-1.5-pro" or just "gemini-1.5-pro")
  let modelName = model;
  if (model.includes("/")) {
    modelName = model.split("/").pop() || model;
  }
  // Remove "models/" prefix if present
  modelName = modelName.replace(/^models\//, "");
  
  try {
    const ai = new GoogleGenAI({ apiKey });
    
    const contents = [
      {
        inlineData: {
          mimeType: "image/jpeg",
          data: imageBase64,
        },
      },
      {
        text: `Extract the full name from this Photo ID. The ID may be in any language (English, Spanish, French, Arabic, Chinese, etc.).

Important instructions:
1. Extract the complete name as it appears on the ID (this may include first name, middle name(s), and last name)
2. The name order may vary by country/culture (e.g., last name first in some countries)
3. Return the name exactly as it appears on the ID, preserving the original order
4. If the ID is in a non-Latin script (e.g., Arabic, Chinese, Japanese), transliterate it to Latin characters if possible, or return it as-is
5. Respond with ONLY the full name as a single string, no additional text or explanation

Format: Return the complete name as one string, for example: "John Michael Smith" or "Smith, John Michael" or "محمد أحمد" (transliterated if possible)`,
      },
    ];

    const response = await ai.models.generateContent({
      model: modelName,
      contents: contents,
    });

    const extractedName = response.text?.trim() || "";

    return {
      extractedName,
      model,
      timestamp: new Date().toISOString(),
    };
  } catch (error: any) {
    throw new Error(`Gemini API error: ${error?.message || error}`);
  }
}

/**
 * Extract name from Photo ID using OpenAI Vision
 */
async function extractNameWithOpenAI(
  imageBase64: string,
  model: string,
  apiKey: string
): Promise<{ extractedName: string; model: string; timestamp: string }> {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Extract the full name from this Photo ID. The ID may be in any language (English, Spanish, French, Arabic, Chinese, etc.).

Important instructions:
1. Extract the complete name as it appears on the ID (this may include first name, middle name(s), and last name)
2. The name order may vary by country/culture (e.g., last name first in some countries)
3. Return the name exactly as it appears on the ID, preserving the original order
4. If the ID is in a non-Latin script (e.g., Arabic, Chinese, Japanese), transliterate it to Latin characters if possible, or return it as-is
5. Respond with ONLY the full name as a single string, no additional text or explanation

Format: Return the complete name as one string, for example: "John Michael Smith" or "Smith, John Michael" or "محمد أحمد" (transliterated if possible)`,
            },
            {
              type: "image_url",
              image_url: {
                url: `data:image/jpeg;base64,${imageBase64}`,
              },
            },
          ],
        },
      ],
      max_tokens: 50,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => response.statusText);
    throw new Error(`OpenAI API error: ${response.status} ${errorText}`);
  }

  const data = await response.json();
  const extractedName = data.choices?.[0]?.message?.content?.trim() || "";

  return {
    extractedName,
    model,
    timestamp: new Date().toISOString(),
  };
}

