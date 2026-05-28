import type { Block, BlockResponse } from "@shared/schema";
import { getStorageService } from "./storage";
import { transcribeBlockResponse } from "./transcriptionService";
import { analyzeBlockResponseVideo } from "./videoAnalysisService";
import { storage } from "../storage";

export function isPlatformAiGradableBlockType(
  blockType: string
): blockType is "free_text" | "coding_block" | "latex_block" | "audio_response" | "video_response" {
  return (
    blockType === "free_text" ||
    blockType === "coding_block" ||
    blockType === "latex_block" ||
    blockType === "audio_response" ||
    blockType === "video_response"
  );
}

export async function fetchMediaBufferFromResponse(
  responseData: Record<string, unknown>
): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (responseData.mediaDataUrl && typeof responseData.mediaDataUrl === "string") {
    const base64Match = responseData.mediaDataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (base64Match) {
      return {
        contentType: base64Match[1],
        buffer: Buffer.from(base64Match[2], "base64"),
      };
    }
  }

  const storageService = getStorageService();
  const videoUrl =
    (typeof responseData.mediaUrl === "string" ? responseData.mediaUrl : null) ||
    (typeof responseData.mediaGcsKey === "string"
      ? storageService.getPublicUrl(responseData.mediaGcsKey)
      : null);

  if (!videoUrl) {
    return null;
  }

  const fetchResponse = await fetch(videoUrl);
  if (!fetchResponse.ok) {
    throw new Error(`Failed to fetch media (${fetchResponse.status} ${fetchResponse.statusText})`);
  }

  const buffer = Buffer.from(await fetchResponse.arrayBuffer());
  const contentType =
    fetchResponse.headers.get("content-type") ||
    (responseData.mediaType === "audio" ? "audio/webm" : "video/webm");

  return { buffer, contentType };
}

/**
 * Ensure audio/video responses have transcription and/or video analysis before AI review.
 * Persists updates to the block response when new data is generated.
 */
export async function ensureMediaPreparedForAIReview(
  clientId: string,
  block: Block,
  blockResponse: BlockResponse
): Promise<BlockResponse> {
  if (block.type !== "audio_response" && block.type !== "video_response") {
    return blockResponse;
  }

  const responseData = { ...(blockResponse.responseData as Record<string, unknown>) };
  let updated = false;

  const hasTranscription =
    typeof responseData.transcription === "string" && responseData.transcription.trim().length > 0;
  const hasVideoAnalysis =
    typeof responseData.videoAnalysis === "string" && responseData.videoAnalysis.trim().length > 0;
  const useVideoAnalysis = !!block.config?.useVideoAnalysis;

  const needsVideoAnalysis = block.type === "video_response" && useVideoAnalysis && !hasVideoAnalysis;

  if (hasTranscription && !needsVideoAnalysis) {
    return blockResponse;
  }

  const media = await fetchMediaBufferFromResponse(responseData);
  if (!media || media.buffer.length === 0) {
    console.warn(
      `[MediaPrep] Block ${block.id} (${block.type}): no media buffer available for transcription/analysis`
    );
    return blockResponse;
  }

  if (needsVideoAnalysis) {
    try {
      console.log(`[MediaPrep] Running video analysis for block ${block.id}...`);
      const videoAnalysis = await analyzeBlockResponseVideo(
        clientId,
        block,
        media.buffer,
        media.contentType
      );
      if (videoAnalysis?.trim()) {
        responseData.videoAnalysis = videoAnalysis;
        updated = true;
        console.log(`[MediaPrep] ✅ Video analysis saved (${videoAnalysis.length} chars)`);
      }
    } catch (error: any) {
      console.error(`[MediaPrep] ❌ Video analysis failed for block ${block.id}:`, error?.message || error);
    }
  }

  const needsTranscription =
    !hasTranscription &&
    (block.type === "audio_response" ||
      (block.type === "video_response" && (!useVideoAnalysis || !responseData.videoAnalysis)));

  if (needsTranscription) {
    try {
      console.log(`[MediaPrep] Transcribing ${block.type} block ${block.id} for AI review...`);
      const transcriptionResult = await transcribeBlockResponse(
        clientId,
        media.buffer,
        media.contentType
      );
      if (transcriptionResult.text?.trim()) {
        responseData.transcription = transcriptionResult.text;
        updated = true;
        console.log(
          `[MediaPrep] ✅ Transcription saved via ${transcriptionResult.backend} (${transcriptionResult.model}, ${transcriptionResult.text.length} chars)`
        );
      }
    } catch (error: any) {
      console.error(`[MediaPrep] ❌ Transcription failed for block ${block.id}:`, error?.message || error);
    }
  }

  if (!updated) {
    return blockResponse;
  }

  await storage.updateBlockResponse(blockResponse.id, { responseData });
  return { ...blockResponse, responseData };
}
