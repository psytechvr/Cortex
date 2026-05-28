import type { Block, BlockResponse } from "@shared/schema";
import { storage } from "../storage";
import { reviewBlockResponse, type AIReviewResult } from "./aiReviewService";
import {
  fetchMediaBufferFromResponse,
  isPlatformAiGradableBlockType,
} from "./mediaResponsePreparation";
import { transcribeBlockResponse } from "./transcriptionService";
import { modelPrefersGeminiMediaProcessing } from "../utils/llmConfigHelpers";
import { analyzeBlockResponseVideo } from "./videoAnalysisService";

export type MediaReviewJobStatus = "pending" | "processing" | "success" | "failed";

export type PipelineStepStatus = "pending" | "running" | "success" | "failed" | "skipped";

export interface MediaAiReviewPipelineStep {
  id: string;
  label: string;
  status: PipelineStepStatus;
  durationMs?: number;
  message?: string;
  error?: string;
}

export interface StoredManualAiReviewMeta {
  lastRunAt: string;
  jobStatus: MediaReviewJobStatus;
  totalDurationMs: number;
  steps: MediaAiReviewPipelineStep[];
  models?: {
    aiBuilderModel?: string;
    visionModel?: string;
    resolvedModel?: string;
    useVideoAnalysis?: boolean;
    transcriptionBackend?: string;
    transcriptionModel?: string;
  };
  review?: {
    status: string;
    score: number;
    feedback?: string;
  };
  error?: string;
}

export interface ManualMediaAiReviewResult {
  jobStatus: MediaReviewJobStatus;
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  steps: MediaAiReviewPipelineStep[];
  models?: StoredManualAiReviewMeta["models"];
  review?: AIReviewResult;
  error?: string;
  blockResponse?: BlockResponse;
}

const activeJobs = new Map<string, Promise<ManualMediaAiReviewResult>>();

function jobKey(submissionId: string, blockId: string): string {
  return `${submissionId}:${blockId}`;
}

export function isMediaAiReviewInProgress(submissionId: string, blockId: string): boolean {
  return activeJobs.has(jobKey(submissionId, blockId));
}

function step(
  id: string,
  label: string,
  status: PipelineStepStatus,
  extra?: Partial<MediaAiReviewPipelineStep>
): MediaAiReviewPipelineStep {
  return { id, label, status, ...extra };
}

async function runStep<T>(
  steps: MediaAiReviewPipelineStep[],
  id: string,
  label: string,
  fn: () => Promise<T>
): Promise<T> {
  const idx = steps.findIndex((s) => s.id === id);
  if (idx >= 0) {
    steps[idx] = step(id, label, "running");
  } else {
    steps.push(step(id, label, "running"));
  }

  const started = Date.now();
  try {
    const result = await fn();
    const durationMs = Date.now() - started;
    const i = steps.findIndex((s) => s.id === id);
    steps[i] = step(id, label, "success", { durationMs, message: "Completed" });
    return result;
  } catch (err: any) {
    const durationMs = Date.now() - started;
    const message = err?.message || String(err);
    const i = steps.findIndex((s) => s.id === id);
    steps[i] = step(id, label, "failed", { durationMs, error: message, message });
    throw err;
  }
}

function skipStep(
  steps: MediaAiReviewPipelineStep[],
  id: string,
  label: string,
  reason: string
): void {
  steps.push(step(id, label, "skipped", { message: reason }));
}

export async function runManualMediaAiReviewPipeline(params: {
  clientId: string;
  submissionId: string;
  block: Block;
  blockResponse: BlockResponse;
}): Promise<ManualMediaAiReviewResult> {
  const { clientId, submissionId, block, blockResponse } = params;
  const key = jobKey(submissionId, block.id);

  if (activeJobs.has(key)) {
    const err: any = new Error("An AI review is already in progress for this response.");
    err.code = "REVIEW_IN_PROGRESS";
    err.statusCode = 409;
    throw err;
  }

  const pipelinePromise = executePipeline(clientId, block, blockResponse);
  activeJobs.set(key, pipelinePromise);

  try {
    return await pipelinePromise;
  } finally {
    activeJobs.delete(key);
  }
}

async function executePipeline(
  clientId: string,
  block: Block,
  blockResponse: BlockResponse
): Promise<ManualMediaAiReviewResult> {
  const startedAt = new Date().toISOString();
  const pipelineStart = Date.now();
  const transcriptionStepLabel = "Transcribe media";

  const steps: MediaAiReviewPipelineStep[] = [
    step("validate", "Validate configuration", "pending"),
    step("fetch_media", "Load media file", "pending"),
    step("transcription", transcriptionStepLabel, "pending"),
    step("video_analysis", "Video analysis (optional)", "pending"),
    step("ai_evaluation", "AI evaluation", "pending"),
    step("persist", "Save results", "pending"),
  ];

  let responseData = { ...(blockResponse.responseData as Record<string, unknown>) };
  const useVideoAnalysis =
    block.type === "video_response" && !!block.config?.useVideoAnalysis;

  let models: StoredManualAiReviewMeta["models"] = {};
  let reviewResult: AIReviewResult | undefined;
  let preparedResponse: BlockResponse = blockResponse;

  try {
    await runStep(steps, "validate", "Validate configuration", async () => {
      if (block.type !== "audio_response" && block.type !== "video_response") {
        throw new Error("Manual media AI review only applies to audio and video responses.");
      }
      if (!isPlatformAiGradableBlockType(block.type)) {
        throw new Error("This block type does not support platform AI review.");
      }

      const settings = await storage.getGlobalPlatformSettings();
      const aiBuilderModel = settings?.llmConfig?.aiBuilderModel?.trim();
      if (!aiBuilderModel) {
        throw new Error(
          "AI Model for Assessment Builder is not configured in Platform Settings."
        );
      }

      const hasMedia =
        !!(responseData.mediaDataUrl || responseData.mediaUrl || responseData.mediaGcsKey);
      if (!hasMedia) {
        throw new Error("No media file found on this response.");
      }

      const useGeminiTranscription = modelPrefersGeminiMediaProcessing(aiBuilderModel);
      models = {
        aiBuilderModel,
        visionModel: settings?.llmConfig?.visionModel || undefined,
        useVideoAnalysis,
        resolvedModel:
          block.type === "video_response" && useVideoAnalysis && settings?.llmConfig?.visionModel
            ? settings.llmConfig.visionModel
            : aiBuilderModel,
        transcriptionBackend: useGeminiTranscription ? "googleGemini" : "openai",
      };

      const transcriptionIdx = steps.findIndex((s) => s.id === "transcription");
      if (transcriptionIdx >= 0) {
        steps[transcriptionIdx] = step(
          "transcription",
          useGeminiTranscription ? "Transcribe media (Gemini)" : "Transcribe media (Whisper)",
          "pending"
        );
      }

      steps.find((s) => s.id === "validate")!.message =
        `Media present; grade with ${models.resolvedModel}; transcribe via ${models.transcriptionBackend}`;
      return settings;
    });

    const media = await runStep(steps, "fetch_media", "Load media file", async () => {
      const fetched = await fetchMediaBufferFromResponse(responseData);
      if (!fetched?.buffer?.length) {
        throw new Error("Could not load media from storage.");
      }
      const sizeMb = (fetched.buffer.length / (1024 * 1024)).toFixed(2);
      steps.find((s) => s.id === "fetch_media")!.message =
        `${sizeMb} MB, ${fetched.contentType}`;
      return fetched;
    });

    if (useVideoAnalysis) {
      await runStep(steps, "video_analysis", "Video analysis (optional)", async () => {
        const existing =
          typeof responseData.videoAnalysis === "string" &&
          responseData.videoAnalysis.trim().length > 0;
        if (existing) {
          steps.find((s) => s.id === "video_analysis")!.message =
            `Using existing analysis (${(responseData.videoAnalysis as string).length} chars)`;
          return;
        }
        const analysis = await analyzeBlockResponseVideo(
          clientId,
          block,
          media.buffer,
          media.contentType
        );
        if (!analysis?.trim()) {
          throw new Error("Video analysis returned empty content.");
        }
        responseData.videoAnalysis = analysis;
        steps.find((s) => s.id === "video_analysis")!.message =
          `Generated ${analysis.length} characters`;
      });
    } else {
      skipStep(
        steps,
        "video_analysis",
        "Video analysis (optional)",
        block.type === "audio_response"
          ? "Not applicable for audio"
          : "Video analysis disabled on block"
      );
    }

    const needsTranscription =
      block.type === "audio_response" ||
      (block.type === "video_response" && (!useVideoAnalysis || !responseData.videoAnalysis));

    if (needsTranscription) {
      const transcriptionLabel =
        models.transcriptionBackend === "googleGemini"
          ? "Transcribe media (Gemini)"
          : "Transcribe media (Whisper)";

      await runStep(steps, "transcription", transcriptionLabel, async () => {
        const existing =
          typeof responseData.transcription === "string" &&
          responseData.transcription.trim().length > 0;
        if (existing) {
          steps.find((s) => s.id === "transcription")!.message =
            `Using existing transcription (${(responseData.transcription as string).length} chars)`;
          return;
        }
        const transcriptionResult = await transcribeBlockResponse(
          clientId,
          media.buffer,
          media.contentType,
          { preferredModel: models!.aiBuilderModel }
        );
        if (!transcriptionResult.text?.trim()) {
          throw new Error("Transcription returned empty text.");
        }
        responseData.transcription = transcriptionResult.text;
        models!.transcriptionModel = transcriptionResult.model;
        models!.transcriptionBackend = transcriptionResult.backend;
        steps.find((s) => s.id === "transcription")!.message =
          `Generated ${transcriptionResult.text.length} characters via ${transcriptionResult.backend} (${transcriptionResult.model})`;
      });
    } else {
      skipStep(
        steps,
        "transcription",
        "Transcribe media",
        "Skipped — grading uses video analysis output"
      );
    }

    preparedResponse = { ...blockResponse, responseData };

    reviewResult = await runStep(steps, "ai_evaluation", "AI evaluation", async () => {
      const result = await reviewBlockResponse(clientId, {
        block,
        blockResponse: preparedResponse,
        maxScore: block.config?.points || 1,
      });
      steps.find((s) => s.id === "ai_evaluation")!.message =
        `${result.status}, score ${result.score}/${block.config?.points || 1}`;
      return result;
    });

    const updated = await runStep(steps, "persist", "Save results", async () => {
      const completedAt = new Date().toISOString();
      const totalDurationMs = Date.now() - pipelineStart;
      const meta: StoredManualAiReviewMeta = {
        lastRunAt: completedAt,
        jobStatus: "success",
        totalDurationMs,
        steps: [...steps],
        models,
        review: {
          status: reviewResult!.status,
          score: reviewResult!.score,
          feedback: reviewResult!.feedback,
        },
      };

      const saved = await storage.updateBlockResponse(blockResponse.id, {
        responseData: {
          ...responseData,
          manualAiReview: meta,
        } as BlockResponse["responseData"],
        aiReviewStatus: reviewResult!.status,
        aiReviewFeedback: reviewResult!.feedback,
        aiReviewScore: reviewResult!.score,
        score: reviewResult!.score,
        aiReviewOverridden: false,
      });

      steps.find((s) => s.id === "persist")!.message = "Saved to database";
      return saved;
    });

    const completedAt = new Date().toISOString();
    return {
      jobStatus: "success",
      startedAt,
      completedAt,
      totalDurationMs: Date.now() - pipelineStart,
      steps,
      models,
      review: reviewResult,
      blockResponse: updated,
    };
  } catch (err: any) {
    const completedAt = new Date().toISOString();
    const totalDurationMs = Date.now() - pipelineStart;
    const errorMessage = err?.message || String(err);

    const meta: StoredManualAiReviewMeta = {
      lastRunAt: completedAt,
      jobStatus: "failed",
      totalDurationMs,
      steps: [...steps],
      models,
      error: errorMessage,
      review: reviewResult
        ? {
            status: reviewResult.status,
            score: reviewResult.score,
            feedback: reviewResult.feedback,
          }
        : undefined,
    };

    try {
      await storage.updateBlockResponse(blockResponse.id, {
        responseData: {
          ...responseData,
          manualAiReview: meta,
        } as BlockResponse["responseData"],
      });
    } catch (persistErr) {
      console.error("[ManualMediaAiReview] Failed to persist failure metadata:", persistErr);
    }

    if (err?.code === "REVIEW_IN_PROGRESS") {
      throw err;
    }

    return {
      jobStatus: "failed",
      startedAt,
      completedAt,
      totalDurationMs,
      steps,
      models,
      error: errorMessage,
      review: reviewResult,
    };
  }
}
