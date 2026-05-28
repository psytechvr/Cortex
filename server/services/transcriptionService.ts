import { GoogleGenAI } from "@google/genai";
import { storage } from "../storage";
import { decryptApiKey, isEncrypted } from "../utils/encryption";
import {
  isProviderConfigured,
  modelPrefersGeminiMediaProcessing,
  normalizeGeminiModelId,
} from "../utils/llmConfigHelpers";

export type TranscriptionBackend = "googleGemini" | "openai";

export interface TranscriptionResult {
  text: string;
  backend: TranscriptionBackend;
  model: string;
}

const MAX_GEMINI_INLINE_BYTES = 20 * 1024 * 1024;

function cleanApiKey(apiKey: string): string {
  return apiKey.trim().replace(/[\r\n\u2028\u2029\u0085]/g, "");
}

function resolveMediaMimeType(mimeType: string): string {
  if (mimeType.includes("webm")) {
    return mimeType.includes("video") ? "video/webm" : "audio/webm";
  }
  if (mimeType.includes("wav")) return "audio/wav";
  if (mimeType.includes("mp3") || mimeType.includes("mpeg")) return "audio/mpeg";
  if (mimeType.includes("m4a")) return "audio/mp4";
  if (mimeType.includes("quicktime") || mimeType.includes("mov")) return "video/quicktime";
  if (mimeType.includes("mp4")) return mimeType.includes("video") ? "video/mp4" : "audio/mp4";
  return mimeType.includes("video") ? "video/mp4" : "audio/webm";
}

function getGeminiApiKey(llmConfig: {
  googleGemini?: { apiKey?: string; enabled?: boolean };
}): string {
  const geminiConfig = llmConfig.googleGemini;
  if (!isProviderConfigured(geminiConfig)) {
    throw new Error("Google Gemini is not configured or API key is missing.");
  }
  const storedKey = geminiConfig!.apiKey!;
  const apiKey = isEncrypted(storedKey) ? decryptApiKey(storedKey) : storedKey;
  return cleanApiKey(apiKey);
}

function getOpenAiApiKey(llmConfig: { openai?: { apiKey?: string; enabled?: boolean } }): string {
  const openaiConfig = llmConfig.openai;
  if (!isProviderConfigured(openaiConfig)) {
    throw new Error("OpenAI is not configured or API key is missing.");
  }
  const storedKey = openaiConfig!.apiKey!;
  const apiKey = isEncrypted(storedKey) ? decryptApiKey(storedKey) : storedKey;
  return cleanApiKey(apiKey);
}

/**
 * Transcribe audio or video using Gemini multimodal generateContent.
 */
export async function transcribeWithGemini(
  mediaBuffer: Buffer,
  mimeType: string,
  apiKey: string,
  model: string
): Promise<string> {
  if (!mediaBuffer?.length) {
    throw new Error("Media buffer is empty or invalid");
  }
  if (mediaBuffer.length > MAX_GEMINI_INLINE_BYTES) {
    const sizeMb = (mediaBuffer.length / (1024 * 1024)).toFixed(2);
    throw new Error(
      `Media file is too large (${sizeMb} MB) for Gemini inline transcription (max 20 MB).`
    );
  }

  const modelName = normalizeGeminiModelId(model);
  const mediaMimeType = resolveMediaMimeType(mimeType);
  const ai = new GoogleGenAI({ apiKey: cleanApiKey(apiKey) });

  console.log(
    `[Transcription] Gemini transcribe: model=${modelName}, mime=${mediaMimeType}, bytes=${mediaBuffer.length}`
  );

  const response = await ai.models.generateContent({
    model: modelName,
    contents: [
      {
        inlineData: {
          mimeType: mediaMimeType,
          data: mediaBuffer.toString("base64"),
        },
      },
      {
        text: `Transcribe all spoken words in this recording accurately.
Return only the transcript text in the candidate's language.
Do not add labels, timestamps, speaker names, or commentary.`,
      },
    ],
  });

  const text = response.text?.trim() || "";
  if (!text) {
    throw new Error("Gemini returned an empty transcription");
  }
  return text;
}

/**
 * Transcribe audio using OpenAI Whisper API
 */
export async function transcribeAudio(
  audioBuffer: Buffer,
  mimeType: string,
  apiKey: string
): Promise<string> {
  let fileExtension = "webm";
  if (mimeType.includes("mp4")) {
    fileExtension = "mp4";
  } else if (mimeType.includes("wav")) {
    fileExtension = "wav";
  } else if (mimeType.includes("mp3")) {
    fileExtension = "mp3";
  } else if (mimeType.includes("mpeg")) {
    fileExtension = "mpeg";
  } else if (mimeType.includes("m4a")) {
    fileExtension = "m4a";
  }

  const boundary = `----WebKitFormBoundary${Math.random().toString(36).substring(2)}`;
  const formDataParts: Buffer[] = [];

  formDataParts.push(Buffer.from(`--${boundary}\r\n`));
  formDataParts.push(
    Buffer.from(`Content-Disposition: form-data; name="file"; filename="audio.${fileExtension}"\r\n`)
  );
  formDataParts.push(Buffer.from(`Content-Type: ${mimeType}\r\n\r\n`));
  formDataParts.push(audioBuffer);
  formDataParts.push(Buffer.from(`\r\n`));

  formDataParts.push(Buffer.from(`--${boundary}\r\n`));
  formDataParts.push(Buffer.from(`Content-Disposition: form-data; name="model"\r\n\r\n`));
  formDataParts.push(Buffer.from(`whisper-1\r\n`));

  formDataParts.push(Buffer.from(`--${boundary}\r\n`));
  formDataParts.push(Buffer.from(`Content-Disposition: form-data; name="language"\r\n\r\n`));
  formDataParts.push(Buffer.from(`en\r\n`));

  formDataParts.push(Buffer.from(`--${boundary}--\r\n`));

  const formDataBuffer = Buffer.concat(formDataParts);

  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
    },
    body: formDataBuffer,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: { message: response.statusText } }));
    throw new Error(`OpenAI Whisper API error: ${error.error?.message || response.statusText}`);
  }

  const data = await response.json();
  return data.text || "";
}

export async function transcribeVideo(
  videoBuffer: Buffer,
  mimeType: string,
  apiKey: string
): Promise<string> {
  return transcribeAudio(videoBuffer, mimeType, apiKey);
}

export interface TranscribeBlockResponseOptions {
  /** When set, use this model to pick Gemini vs Whisper instead of only aiBuilderModel */
  preferredModel?: string;
}

/**
 * Transcribe a block response (audio or video) using the provider that matches platform settings.
 * Uses Gemini when the AI Builder model is a Gemini model; otherwise OpenAI Whisper when available.
 */
export async function transcribeBlockResponse(
  _clientId: string,
  mediaBuffer: Buffer,
  mimeType: string,
  options?: TranscribeBlockResponseOptions
): Promise<TranscriptionResult> {
  const platformSettings = await storage.getGlobalPlatformSettings();
  const llmConfig = platformSettings?.llmConfig;
  if (!llmConfig) {
    throw new Error("Global platform settings not found");
  }

  const aiBuilderModel = (options?.preferredModel || llmConfig.aiBuilderModel || "").trim();
  const preferGemini = modelPrefersGeminiMediaProcessing(aiBuilderModel);
  const isVideo = mimeType.includes("video");

  if (preferGemini) {
    const geminiModel = normalizeGeminiModelId(aiBuilderModel);
    const apiKey = getGeminiApiKey(llmConfig);
    const text = await transcribeWithGemini(mediaBuffer, mimeType, apiKey, geminiModel);
    return { text, backend: "googleGemini", model: geminiModel };
  }

  if (isProviderConfigured(llmConfig.openai)) {
    const apiKey = getOpenAiApiKey(llmConfig);
    const text = isVideo
      ? await transcribeVideo(mediaBuffer, mimeType, apiKey)
      : await transcribeAudio(mediaBuffer, mimeType, apiKey);
    return { text, backend: "openai", model: "whisper-1" };
  }

  if (isProviderConfigured(llmConfig.googleGemini)) {
    const fallbackModel = normalizeGeminiModelId(
      llmConfig.googleGemini?.model || "gemini-1.5-flash"
    );
    const apiKey = getGeminiApiKey(llmConfig);
    const text = await transcribeWithGemini(mediaBuffer, mimeType, apiKey, fallbackModel);
    return { text, backend: "googleGemini", model: fallbackModel };
  }

  throw new Error(
    "No transcription provider available. Configure Google Gemini or OpenAI in Platform Settings."
  );
}
