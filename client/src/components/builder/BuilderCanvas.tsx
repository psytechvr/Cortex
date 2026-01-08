import { useState, useMemo, useEffect } from "react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useMutation, useQueryClient, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Eye, DollarSign, X } from "lucide-react";
import DraggableBlock from "./DraggableBlock";
import PreviewMode from "./PreviewMode";
import ShareLinkModal from "./ShareLinkModal";
import ReviewPage from "../review/ReviewPage";
import ConfirmModal from "../common/ConfirmModal";
import AlertModal from "../common/AlertModal";
import { Block, Assessment, PlatformSettings } from "@shared/schema";

interface BuilderCanvasProps {
  blocks: Block[];
  onBlockClick?: (block: Block) => void;
  onReorderBlocks?: (blocks: Block[]) => void;
  onDeleteBlock?: (blockId: string) => void;
  assessmentName?: string;
  assessment?: Assessment | null;
  canEdit?: boolean;
  initialView?: "builder" | "review";
  onClose?: () => void;
}

export default function BuilderCanvas({ blocks, onBlockClick, onReorderBlocks, onDeleteBlock, assessmentName, assessment, canEdit = true, initialView = "builder", onClose }: BuilderCanvasProps) {
  const { t } = useTranslation();
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showReview, setShowReview] = useState(initialView === "review");
  const [showUnpublishConfirm, setShowUnpublishConfirm] = useState(false);
  const [alert, setAlert] = useState<{ message: string; variant?: "success" | "error" | "warning" | "info" } | null>(null);
  const [localAssessmentStatus, setLocalAssessmentStatus] = useState<"draft" | "published" | undefined>(
    assessment?.status === "draft" || assessment?.status === "published" ? assessment.status : undefined
  );
  const queryClient = useQueryClient();
  const token = localStorage.getItem("token");

  // Update local status when assessment prop changes
  useEffect(() => {
    if (assessment?.status === "draft" || assessment?.status === "published") {
      setLocalAssessmentStatus(assessment.status);
    } else {
      setLocalAssessmentStatus(undefined);
    }
  }, [assessment?.status]);

  // Auto-show review when initialView is "review" and assessment is loaded
  useEffect(() => {
    if (initialView === "review" && assessment?.id) {
      setShowReview(true);
    }
  }, [initialView, assessment?.id]);

  // Fetch credit costs
  const { data: creditCosts } = useQuery<{ blocks: Array<{ blockType: string; creditCost: number }>; proctoring: Array<{ feature: string; creditCost: number }> }>({
    queryKey: ["credit-costs"],
    queryFn: async () => {
      const res = await fetch("/api/admin/credit-costs", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return { blocks: [], proctoring: [] };
      return res.json();
    },
  });

  // Fetch platform settings to get default video recording resolution
  const { data: platformSettings } = useQuery<PlatformSettings>({
    queryKey: ["platform-settings"],
    queryFn: async () => {
      const res = await fetch("/api/admin/platform-settings", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return null;
      return res.json();
    },
  });

  // Calculate assessment cost
  const assessmentCost = useMemo(() => {
    if (!creditCosts || !assessment) return { credits: 0, dollarValue: null };

    let totalCredits = 0;

    // Calculate block costs
    const blockCostMap = new Map(creditCosts.blocks.map(cost => [cost.blockType, cost.creditCost]));
    for (const block of blocks) {
      const blockCost = blockCostMap.get(block.type) || 1;
      totalCredits += blockCost;

      // Add video resolution costs for video_response blocks
      if (block.type === "video_response") {
        // Get resolution from block config (override) or platform settings (global default)
        const resolution = (block.config?.videoResolution as "480p" | "720p" | "1080p" | undefined) 
          || (platformSettings?.videoRecordingResolution as "480p" | "720p" | "1080p" | undefined)
          || "480p";
        
        // Add credits based on resolution
        if (resolution === "720p") {
          totalCredits += 1; // +1 credit for 720p
        } else if (resolution === "1080p") {
          totalCredits += 2; // +2 credits for 1080p
        }
        // 480p adds 0 credits (no extra cost)
      }

      // Add video analysis cost if enabled
      if (block.config?.useVideoAnalysis) {
        totalCredits += 1; // +1 credit for video analysis
      }
    }

    // Add proctoring costs
    const proctoringCostMap = new Map(creditCosts.proctoring.map(cost => [cost.feature, cost.creditCost]));
    if (assessment.settings?.enableProctoring) {
      totalCredits += proctoringCostMap.get("video_proctoring") || 2;
    }
    if (assessment.settings?.enableLivenessCheck) {
      totalCredits += proctoringCostMap.get("liveness_check") || 1;
    }

    // For dollar value, we'll use a default estimate (e.g., $0.10 per credit)
    // This could be made configurable or fetched from subscription plan
    const dollarValue = totalCredits * 0.10; // $0.10 per credit as default estimate

    return { credits: totalCredits, dollarValue };
  }, [blocks, assessment, creditCosts, platformSettings]);
  
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const publishAssessment = useMutation({
    mutationFn: async () => {
      if (!assessment?.id) throw new Error("No assessment selected");
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      console.log(`[BuilderCanvas] Publishing assessment: ${assessment.id}`);
      const res = await fetch(`/api/admin/assessments/${assessment.id}/publish`, {
        method: "POST",
        headers,
      });
      console.log(`[BuilderCanvas] Publish response status: ${res.status}`);
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: `Failed to publish assessment: ${res.status} ${res.statusText}` }));
        console.error("[BuilderCanvas] Publish error:", errorData);
        throw new Error(errorData.error || errorData.details || `Failed to publish assessment: ${res.status}`);
      }
      const result = await res.json();
      console.log("[BuilderCanvas] Publish successful:", result);
      return result;
    },
    onSuccess: (publishedAssessment) => {
      console.log("[BuilderCanvas] Publish success callback:", publishedAssessment);
      // Update local status immediately
      setLocalAssessmentStatus("published");
      // Update the assessment in the cache to reflect published status
      if (assessment?.id) {
        queryClient.setQueryData(["assessment", assessment.id], (old: Assessment | undefined) => {
          if (old) {
            return { ...old, status: "published" as const, publicUrl: publishedAssessment.publicUrl || null };
          }
          return old;
        });
      }
      queryClient.invalidateQueries({ queryKey: ["assessments"] });
      queryClient.invalidateQueries({ queryKey: ["assessment", assessment?.id] });
      if (publishedAssessment.publicUrl) {
        setShowShareModal(true);
      } else {
        setAlert({ message: "Assessment published but no public URL was generated. Please try again.", variant: "warning" });
      }
    },
    onError: (error) => {
      console.error("[BuilderCanvas] Publish mutation error:", error);
      setAlert({ message: `Failed to publish assessment: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  const unpublishAssessment = useMutation({
    mutationFn: async () => {
      if (!assessment?.id) throw new Error("No assessment selected");
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      console.log(`[BuilderCanvas] Unpublishing assessment: ${assessment.id}`);
      const res = await fetch(`/api/admin/assessments/${assessment.id}/unpublish`, {
        method: "POST",
        headers,
      });
      console.log(`[BuilderCanvas] Unpublish response status: ${res.status}`);
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: `Failed to unpublish assessment: ${res.status} ${res.statusText}` }));
        console.error("[BuilderCanvas] Unpublish error:", errorData);
        throw new Error(errorData.error || errorData.details || `Failed to unpublish assessment: ${res.status}`);
      }
      const result = await res.json();
      console.log("[BuilderCanvas] Unpublish successful:", result);
      return result;
    },
    onSuccess: () => {
      console.log("[BuilderCanvas] Unpublish success callback");
      // Update local status immediately
      setLocalAssessmentStatus("draft");
      // Update the assessment in the cache to reflect unpublished status
      if (assessment?.id) {
        queryClient.setQueryData(["assessment", assessment.id], (old: Assessment | undefined) => {
          if (old) {
            return { ...old, status: "draft" as const, publicUrl: null };
          }
          return old;
        });
      }
      queryClient.invalidateQueries({ queryKey: ["assessments"] });
      queryClient.invalidateQueries({ queryKey: ["assessment", assessment?.id] });
      setAlert({ message: "Assessment has been unpublished. The public link is no longer available.", variant: "success" });
    },
    onError: (error) => {
      console.error("[BuilderCanvas] Unpublish mutation error:", error);
      setAlert({ message: `Failed to unpublish assessment: ${error instanceof Error ? error.message : "Unknown error"}`, variant: "error" });
    },
  });

  const handlePublish = () => {
    if (assessment?.status === "published" && assessment.publicUrl) {
      setShowShareModal(true);
    } else {
      publishAssessment.mutate();
    }
  };

  const handleUnpublish = () => {
    setShowUnpublishConfirm(true);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      const oldIndex = blocks.findIndex((block) => block.id === active.id);
      const newIndex = blocks.findIndex((block) => block.id === over.id);

      const newBlocks = arrayMove(blocks, oldIndex, newIndex);
      // Update order property
      const reorderedBlocks = newBlocks.map((block, index) => ({
        ...block,
        order: index,
      }));
      onReorderBlocks?.(reorderedBlocks);
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="flex items-center justify-between">
          {/* Assessment name in center */}
          <div className="flex-1 text-center">
            <h1 className="text-2xl font-bold text-gray-900">
              {assessmentName || assessment?.name || t("assessmentBuilder.untitledAssessment")}
            </h1>
            <div className="flex items-center justify-center gap-4 mt-1">
              <p className="text-sm text-gray-600">
                {blocks.length} {blocks.length === 1 ? t("assessmentBuilder.block") : t("assessmentBuilder.blocks")}
              </p>
              {assessmentCost.credits > 0 && (
                <div className="flex items-center gap-2 px-3 py-1 bg-blue-50 border border-blue-200 rounded-lg">
                  <DollarSign className="w-4 h-4 text-blue-600" />
                  <span className="text-sm font-medium text-blue-900">
                    {assessmentCost.credits} {assessmentCost.credits !== 1 ? t("assessmentBuilder.credits") : t("assessmentBuilder.credit")}
                    {assessmentCost.dollarValue !== null && (
                      <span className="text-blue-600 ml-1">
                        (≈ ${assessmentCost.dollarValue.toFixed(2)})
                      </span>
                    )}
                  </span>
                </div>
              )}
            </div>
          </div>
          {/* Action buttons on the right */}
          <div className="flex gap-2">
            <button 
              onClick={() => setShowReview(true)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 flex items-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" />
              {t("assessmentBuilder.review")}
            </button>
            <button 
              onClick={() => setIsPreviewMode(true)}
              disabled={blocks.length === 0}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg ${
                blocks.length === 0
                  ? "bg-gray-100 text-gray-400 cursor-not-allowed"
                  : "text-gray-700 bg-white border border-gray-300 hover:bg-gray-50"
              }`}
            >
              {t("assessmentBuilder.preview")}
            </button>
            {canEdit && (localAssessmentStatus === "published" || assessment?.status === "published") && (
              <>
                <button 
                  onClick={handlePublish}
                  disabled={blocks.length === 0}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg ${
                    blocks.length === 0
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed"
                      : "text-white bg-green-600 hover:bg-green-700"
                  }`}
                >
                  Share Link
                </button>
                <button 
                  onClick={handleUnpublish}
                  disabled={unpublishAssessment.isPending}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg ${
                    unpublishAssessment.isPending
                      ? "bg-gray-100 text-gray-400 cursor-not-allowed"
                      : "text-white bg-red-600 hover:bg-red-700"
                  }`}
                >
                  {unpublishAssessment.isPending ? "Unpublishing..." : "Unpublish"}
                </button>
              </>
            )}
            {canEdit && localAssessmentStatus !== "published" && assessment?.status !== "published" && (
              <button 
                onClick={handlePublish}
                disabled={blocks.length === 0 || publishAssessment.isPending}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg ${
                  blocks.length === 0 || publishAssessment.isPending
                    ? "bg-gray-100 text-gray-400 cursor-not-allowed"
                    : "text-white bg-blue-600 hover:bg-blue-700"
                }`}
              >
                {publishAssessment.isPending ? "Publishing..." : t("assessmentBuilder.publish")}
              </button>
            )}
            {onClose && (
              <button
                onClick={onClose}
                className="px-3 py-1.5 text-xs font-medium rounded-lg text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 transition-colors flex items-center gap-1.5"
                title="Close builder"
              >
                <X className="w-4 h-4" />
                Close
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Canvas */}
      <div className="flex-1 overflow-y-auto p-6">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={blocks.map(b => b.id || "")} strategy={verticalListSortingStrategy}>
            <div className="max-w-4xl mx-auto space-y-4">
              {blocks.length === 0 ? (
                <div className="text-center py-12">
                  <div className="text-gray-400 text-6xl mb-4">📝</div>
                  <h3 className="text-lg font-medium text-gray-900 mb-2">No blocks yet</h3>
                  <p className="text-gray-600 mb-4">
                    Add blocks from the sidebar to start building your assessment
                  </p>
                </div>
              ) : (
                blocks.map((block) => (
                  <DraggableBlock
                    key={block.id || `block-${block.order}`}
                    block={block}
                    onClick={onBlockClick ? () => onBlockClick(block) : () => {}}
                    onDelete={onDeleteBlock && block.id ? () => onDeleteBlock(block.id!) : undefined}
                    canEdit={canEdit}
                  />
                ))
              )}
            </div>
          </SortableContext>
        </DndContext>
      </div>

      {/* Preview Mode */}
      {isPreviewMode && (
        <PreviewMode
          blocks={blocks}
          assessmentName={assessmentName}
          onClose={() => setIsPreviewMode(false)}
        />
      )}

      {/* Share Link Modal */}
      {showShareModal && assessment?.publicUrl && (
        <ShareLinkModal
          publicUrl={assessment.publicUrl}
          assessmentName={assessmentName || assessment.name}
          onClose={() => setShowShareModal(false)}
        />
      )}

      {/* Review Page Overlay */}
      {showReview && assessment?.id && (
        <div className="fixed inset-0 bg-white z-50 overflow-y-auto">
          <div className="p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-semibold text-gray-900">{t("review.title")}</h2>
              <button
                onClick={() => setShowReview(false)}
                className="px-4 py-2 text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
              >
                {t("builder.backToBuilder")}
              </button>
            </div>
            <ReviewPage assessmentId={assessment?.id} />
          </div>
        </div>
      )}
      
      {/* Unpublish Confirmation Modal */}
      <ConfirmModal
        isOpen={showUnpublishConfirm}
        onClose={() => setShowUnpublishConfirm(false)}
        onConfirm={() => {
          setShowUnpublishConfirm(false);
          unpublishAssessment.mutate();
        }}
        title="Unpublish Assessment"
        message="Are you sure you want to unpublish this assessment? The public link will no longer be available."
        confirmText="Unpublish"
        confirmVariant="danger"
        isLoading={unpublishAssessment.isPending}
      />
      
      {/* Alert Modal */}
      {alert && (
        <AlertModal
          isOpen={!!alert}
          onClose={() => setAlert(null)}
          message={alert.message}
          variant={alert.variant || "info"}
        />
      )}
    </div>
  );
}

