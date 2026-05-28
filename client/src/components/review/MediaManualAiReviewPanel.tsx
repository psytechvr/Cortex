import { useState, useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Sparkles, RefreshCw, Clock, AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import type { Block, BlockResponse } from "@shared/schema";

export type MediaReviewUiStatus = "idle" | "pending" | "processing" | "success" | "failed";

type PipelineStepStatus = "pending" | "running" | "success" | "failed" | "skipped";

interface PipelineStep {
  id: string;
  label: string;
  status: PipelineStepStatus;
  durationMs?: number;
  message?: string;
  error?: string;
}

interface StoredManualAiReviewMeta {
  lastRunAt: string;
  jobStatus: "pending" | "processing" | "success" | "failed";
  totalDurationMs: number;
  steps: PipelineStep[];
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

interface PipelineResponse {
  success?: boolean;
  error?: string;
  review?: {
    status: string;
    score: number;
    feedback?: string;
  };
  pipeline?: {
    jobStatus: string;
    startedAt: string;
    completedAt: string;
    totalDurationMs: number;
    steps: PipelineStep[];
    models?: StoredManualAiReviewMeta["models"];
    error?: string;
    review?: {
      status: string;
      score: number;
      feedback?: string;
    };
  };
}

interface MediaManualAiReviewPanelProps {
  submissionId: string;
  assessmentId: string;
  block: Block;
  response: BlockResponse;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function formatDuration(ms?: number): string {
  if (ms === undefined || ms === null) return "—";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function statusBadge(status: MediaReviewUiStatus) {
  const styles: Record<MediaReviewUiStatus, string> = {
    idle: "bg-gray-100 text-gray-700",
    pending: "bg-slate-100 text-slate-700",
    processing: "bg-blue-100 text-blue-800",
    success: "bg-green-100 text-green-800",
    failed: "bg-red-100 text-red-800",
  };
  const labels: Record<MediaReviewUiStatus, string> = {
    idle: "Ready",
    pending: "Pending",
    processing: "Processing",
    success: "Success",
    failed: "Failed",
  };
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded ${styles[status]}`}>
      {status === "processing" && <Loader2 className="w-3 h-3 animate-spin" />}
      {status === "success" && <CheckCircle2 className="w-3 h-3" />}
      {status === "failed" && <AlertCircle className="w-3 h-3" />}
      {labels[status]}
    </span>
  );
}

function stepIcon(status: PipelineStepStatus) {
  if (status === "running") return <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />;
  if (status === "success") return <CheckCircle2 className="w-3.5 h-3.5 text-green-600 shrink-0" />;
  if (status === "failed") return <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />;
  if (status === "skipped") return <span className="w-3.5 h-3.5 text-gray-400 shrink-0">—</span>;
  return <span className="w-3.5 h-3.5 rounded-full border border-gray-300 shrink-0" />;
}

export default function MediaManualAiReviewPanel({
  submissionId,
  assessmentId,
  block,
  response,
}: MediaManualAiReviewPanelProps) {
  const queryClient = useQueryClient();
  const responseData = response.responseData as Record<string, unknown> | undefined;
  const storedMeta = responseData?.manualAiReview as StoredManualAiReviewMeta | undefined;

  const [uiStatus, setUiStatus] = useState<MediaReviewUiStatus>("idle");
  const [liveSteps, setLiveSteps] = useState<PipelineStep[] | null>(null);
  const [liveMeta, setLiveMeta] = useState<{
    startedAt?: string;
    completedAt?: string;
    totalDurationMs?: number;
    models?: StoredManualAiReviewMeta["models"];
    error?: string;
  } | null>(null);

  const displayMeta = useMemo(() => {
    if (liveMeta || liveSteps) {
      return {
        lastRunAt: liveMeta?.completedAt || liveMeta?.startedAt,
        jobStatus: uiStatus === "idle" ? storedMeta?.jobStatus : uiStatus,
        totalDurationMs: liveMeta?.totalDurationMs ?? storedMeta?.totalDurationMs,
        steps: liveSteps ?? storedMeta?.steps ?? [],
        models: liveMeta?.models ?? storedMeta?.models,
        error: liveMeta?.error ?? storedMeta?.error,
        review: storedMeta?.review,
      };
    }
    return storedMeta;
  }, [liveMeta, liveSteps, storedMeta, uiStatus]);

  const isProcessing = uiStatus === "pending" || uiStatus === "processing";

  const defaultSteps: PipelineStep[] = [
    { id: "validate", label: "Validate configuration", status: "pending" },
    { id: "fetch_media", label: "Load media file", status: "pending" },
    { id: "transcription", label: "Transcribe media", status: "pending" },
    { id: "video_analysis", label: "Video analysis (optional)", status: "pending" },
    { id: "ai_evaluation", label: "AI evaluation", status: "pending" },
    { id: "persist", label: "Save results", status: "pending" },
  ];

  const stepsToShow = displayMeta?.steps?.length ? displayMeta.steps : defaultSteps;

  const runReview = useMutation({
    mutationFn: async () => {
      const token = localStorage.getItem("token");
      const res = await fetch(
        `/api/admin/submissions/${submissionId}/blocks/${response.blockId}/review`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const data: PipelineResponse = await res.json().catch(() => ({}));

      if (res.status === 409) {
        const err: any = new Error(data.error || "Review already in progress");
        err.code = "REVIEW_IN_PROGRESS";
        throw err;
      }

      if (!res.ok) {
        if (data.pipeline) {
          return { failed: true as const, pipeline: data.pipeline, error: data.error };
        }
        throw new Error(data.error || "Manual AI review failed");
      }

      return { failed: false as const, ...data };
    },
    onMutate: () => {
      setUiStatus("pending");
      setLiveSteps(
        defaultSteps.map((s, i) => ({
          ...s,
          status: i === 0 ? "running" : "pending",
        }))
      );
      setLiveMeta({ startedAt: new Date().toISOString() });
      setTimeout(() => setUiStatus("processing"), 100);
    },
    onSuccess: (data) => {
      if ("failed" in data && data.failed && data.pipeline) {
        setUiStatus("failed");
        setLiveSteps(data.pipeline.steps);
        setLiveMeta({
          startedAt: data.pipeline.startedAt,
          completedAt: data.pipeline.completedAt,
          totalDurationMs: data.pipeline.totalDurationMs,
          models: data.pipeline.models,
          error: data.pipeline.error || data.error,
        });
      } else if (data.pipeline) {
        setUiStatus(data.pipeline.jobStatus === "success" ? "success" : "failed");
        setLiveSteps(data.pipeline.steps);
        setLiveMeta({
          startedAt: data.pipeline.startedAt,
          completedAt: data.pipeline.completedAt,
          totalDurationMs: data.pipeline.totalDurationMs,
          models: data.pipeline.models,
          error: data.pipeline.error,
        });
      } else {
        setUiStatus("success");
      }
      queryClient.invalidateQueries({ queryKey: ["submission", submissionId] });
      queryClient.invalidateQueries({ queryKey: ["submissions", assessmentId] });
    },
    onError: (error: Error) => {
      setUiStatus("failed");
      setLiveMeta((prev) => ({
        ...prev,
        completedAt: new Date().toISOString(),
        error: error.message,
      }));
      if (error.message.includes("already in progress")) {
        setLiveSteps((steps) =>
          steps?.map((s) =>
            s.status === "running" ? { ...s, status: "failed", error: error.message } : s
          ) ?? null
        );
      }
    },
  });

  const effectiveStatus: MediaReviewUiStatus =
    uiStatus !== "idle" ? uiStatus : storedMeta?.jobStatus === "success"
      ? "success"
      : storedMeta?.jobStatus === "failed"
        ? "failed"
        : "idle";

  const lastRunAt = displayMeta?.lastRunAt || liveMeta?.completedAt || liveMeta?.startedAt;
  const hasTranscription =
    typeof responseData?.transcription === "string" &&
    (responseData.transcription as string).trim().length > 0;
  const hasVideoAnalysis =
    typeof responseData?.videoAnalysis === "string" &&
    (responseData.videoAnalysis as string).trim().length > 0;

  return (
    <div className="mt-4 border border-indigo-200 rounded-lg bg-indigo-50/50 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-indigo-600" />
          <h4 className="text-sm font-semibold text-gray-900">Manual AI Review</h4>
          {statusBadge(effectiveStatus)}
        </div>
        <button
          type="button"
          onClick={() => runReview.mutate()}
          disabled={isProcessing}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isProcessing ? "animate-spin" : ""}`} />
          {isProcessing ? "Processing…" : "Run manual AI review"}
        </button>
      </div>

      <div className="flex flex-wrap gap-4 text-xs text-gray-600">
        <span className="inline-flex items-center gap-1">
          <Clock className="w-3.5 h-3.5" />
          Last run: {formatTimestamp(lastRunAt)}
        </span>
        {(displayMeta?.totalDurationMs !== undefined || liveMeta?.totalDurationMs !== undefined) && (
          <span>Duration: {formatDuration(displayMeta?.totalDurationMs ?? liveMeta?.totalDurationMs)}</span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
        <div className="bg-white rounded border border-gray-200 px-3 py-2">
          <span className="font-medium text-gray-700">Transcription: </span>
          <span className={hasTranscription ? "text-green-700" : "text-amber-700"}>
            {hasTranscription ? "Present" : "Missing"}
          </span>
        </div>
        <div className="bg-white rounded border border-gray-200 px-3 py-2">
          <span className="font-medium text-gray-700">Video analysis: </span>
          <span className={hasVideoAnalysis ? "text-green-700" : "text-gray-500"}>
            {hasVideoAnalysis ? "Present" : block.config?.useVideoAnalysis ? "Missing" : "N/A"}
          </span>
        </div>
        {displayMeta?.models?.resolvedModel && (
          <div className="bg-white rounded border border-gray-200 px-3 py-2 sm:col-span-2">
            <span className="font-medium text-gray-700">Grade model: </span>
            <span className="text-gray-800 font-mono">{displayMeta.models.resolvedModel}</span>
          </div>
        )}
        {displayMeta?.models?.transcriptionBackend && (
          <div className="bg-white rounded border border-gray-200 px-3 py-2 sm:col-span-2">
            <span className="font-medium text-gray-700">Transcription: </span>
            <span className="text-gray-800 font-mono">
              {displayMeta.models.transcriptionBackend}
              {displayMeta.models.transcriptionModel
                ? ` (${displayMeta.models.transcriptionModel})`
                : ""}
            </span>
          </div>
        )}
      </div>

      {(displayMeta?.error || liveMeta?.error) && (
        <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-md px-3 py-2">
          {displayMeta?.error || liveMeta?.error}
        </div>
      )}

      {response.aiReviewStatus && (
        <div className="text-xs bg-white border border-gray-200 rounded-md px-3 py-2 space-y-1">
          <p>
            <span className="font-medium">Grade: </span>
            {response.aiReviewStatus}
            {response.aiReviewScore != null && (
              <span className="text-gray-600">
                {" "}
                ({response.aiReviewScore} / {block.config?.points ?? 1})
              </span>
            )}
          </p>
          {response.aiReviewFeedback && (
            <p className="text-gray-700 whitespace-pre-wrap">{response.aiReviewFeedback}</p>
          )}
        </div>
      )}

      <div>
        <p className="text-xs font-medium text-gray-700 mb-2">Pipeline steps</p>
        <ul className="space-y-1.5">
          {stepsToShow.map((s) => (
            <li
              key={s.id}
              className="flex items-start gap-2 text-xs bg-white border border-gray-200 rounded px-2 py-1.5"
            >
              {stepIcon(s.status)}
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-medium text-gray-800">{s.label}</span>
                  {s.durationMs !== undefined && (
                    <span className="text-gray-500">{formatDuration(s.durationMs)}</span>
                  )}
                </div>
                {s.message && <p className="text-gray-600 mt-0.5">{s.message}</p>}
                {s.error && <p className="text-red-600 mt-0.5">{s.error}</p>}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
