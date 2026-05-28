import { storage } from "../storage";
import { decryptApiKey, isEncrypted } from "../utils/encryption";
import { isProviderConfigured } from "../utils/llmConfigHelpers";

/**
 * Extract audio from video file using ffmpeg
 * Note: Requires ffmpeg to be installed on the system
 */
async function extractAudioFromVideo(videoBuffer: Buffer, mimeType: string): Promise<Buffer> {
  // For now, we'll use a simple approach: if the video format supports direct audio extraction
  // In production, you'd use fluent-ffmpeg or similar library
  // For webm files, we can often extract audio directly
  // For mp4 and other formats, we'd need ffmpeg
  
  // Check if we can use the video file directly (some formats like webm with opus audio can be transcribed directly)
  // For now, return the video buffer and let OpenAI Whisper handle it
  // OpenAI Whisper can handle video files and will extract audio automatically
  
  // TODO: If needed, implement proper audio extraction using fluent-ffmpeg:
  // const ffmpeg = require('fluent-ffmpeg');
  // return new Promise((resolve, reject) => {
  //   ffmpeg()
  //     .input(videoBuffer)
  //     .audioCodec('pcm_s16le')
  //     .format('wav')
  //     .on('end', () => resolve(audioBuffer))
  //     .on('error', reject)
  //     .pipe();
  // });
  
  // For now, return video buffer - OpenAI Whisper can handle video files
  return videoBuffer;
}

/**
 * Transcribe audio using OpenAI Whisper API
 * @param audioBuffer - Audio file buffer
 * @param mimeType - MIME type of the audio/video file
 * @param apiKey - OpenAI API key
 * @returns Transcribed text
 */
export async function transcribeAudio(
  audioBuffer: Buffer,
  mimeType: string,
  apiKey: string
): Promise<string> {
  // Determine file format from MIME type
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

  // Create multipart form data manually for Node.js
  const boundary = `----WebKitFormBoundary${Math.random().toString(36).substring(2)}`;
  const formDataParts: Buffer[] = [];

  // Add file field
  formDataParts.push(Buffer.from(`--${boundary}\r\n`));
  formDataParts.push(Buffer.from(`Content-Disposition: form-data; name="file"; filename="audio.${fileExtension}"\r\n`));
  formDataParts.push(Buffer.from(`Content-Type: ${mimeType}\r\n\r\n`));
  formDataParts.push(audioBuffer);
  formDataParts.push(Buffer.from(`\r\n`));

  // Add model field
  formDataParts.push(Buffer.from(`--${boundary}\r\n`));
  formDataParts.push(Buffer.from(`Content-Disposition: form-data; name="model"\r\n\r\n`));
  formDataParts.push(Buffer.from(`whisper-1\r\n`));

  // Add language field (optional, default to English)
  formDataParts.push(Buffer.from(`--${boundary}\r\n`));
  formDataParts.push(Buffer.from(`Content-Disposition: form-data; name="language"\r\n\r\n`));
  formDataParts.push(Buffer.from(`en\r\n`));

  // Close boundary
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

/**
 * Transcribe video by extracting audio first, then transcribing
 * @param videoBuffer - Video file buffer
 * @param mimeType - MIME type of the video file
 * @param apiKey - OpenAI API key
 * @returns Transcribed text
 */
export async function transcribeVideo(
  videoBuffer: Buffer,
  mimeType: string,
  apiKey: string
): Promise<string> {
  // OpenAI Whisper can handle video files directly and will extract audio automatically
  // So we can use the same transcription function
  return transcribeAudio(videoBuffer, mimeType, apiKey);
}

/**
 * Transcribe a block response (audio or video)
 * @param clientId - Client ID to get OpenAI API key from platform settings
 * @param mediaBuffer - Media file buffer (audio or video)
 * @param mimeType - MIME type of the media file
 * @returns Transcribed text
 */
export async function transcribeBlockResponse(
  clientId: string,
  mediaBuffer: Buffer,
  mimeType: string
): Promise<string> {
  // Get OpenAI API key from platform settings
  const platformSettings = await storage.getGlobalPlatformSettings();
  const openaiConfig = platformSettings?.llmConfig?.openai;
  if (!isProviderConfigured(openaiConfig)) {
    throw new Error("OpenAI is not configured or API key is missing. Whisper API requires OpenAI API key.");
  }

  const storedKey = openaiConfig!.apiKey!;
  let apiKey = isEncrypted(storedKey) ? decryptApiKey(storedKey) : storedKey;

  // Clean the API key: remove any whitespace, line breaks, or control characters
  // This fixes issues where decrypted keys might have unexpected characters
  apiKey = apiKey.trim().replace(/[\r\n\u2028\u2029\u0085]/g, '');

  // Determine if it's video or audio
  const isVideo = mimeType.includes("video");
  
  if (isVideo) {
    return transcribeVideo(mediaBuffer, mimeType, apiKey);
  } else {
    return transcribeAudio(mediaBuffer, mimeType, apiKey);
  }
}

