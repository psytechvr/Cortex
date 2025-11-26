import { useState, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { X, Save, ChevronDown, ChevronRight, CheckCircle, XCircle, Sparkles, RefreshCw } from "lucide-react";
import { AssessmentSubmission, BlockResponse, Block } from "@shared/schema";
// @ts-ignore - katex types
import * as katex from "katex";
import "katex/dist/katex.min.css";

interface ReviewerViewProps {
  submission: AssessmentSubmission;
  assessmentId: string;
  onClose: () => void;
}

// Helper component to render LaTeX
function LaTeXRenderer({ latex, displayMode }: { latex: string; displayMode: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    if (!ref.current || !latex) {
      if (ref.current) {
        ref.current.innerHTML = '<span class="text-gray-400 italic">No LaTeX</span>';
      }
      return;
    }
    
    try {
      // Clean up LaTeX input - remove display mode delimiters if present
      let cleanedInput = latex.trim();
      
      // Remove \[ and \] delimiters
      cleanedInput = cleanedInput.replace(/^\\\[/, '').replace(/\\\]$/, '');
      // Remove $$ delimiters
      cleanedInput = cleanedInput.replace(/^\$\$/, '').replace(/\$\$$/, '');
      cleanedInput = cleanedInput.trim();
      
      // Determine display mode from delimiters if not explicitly set
      let actualDisplayMode = displayMode;
      if (latex.includes('\\[') || latex.includes('$$')) {
        actualDisplayMode = true;
      } else if (latex.includes('\\(') || (latex.includes('$') && !latex.startsWith('$$'))) {
        actualDisplayMode = false;
      }
      
      katex.render(cleanedInput, ref.current, {
        throwOnError: false,
        displayMode: actualDisplayMode,
        errorColor: "#cc0000",
      });
    } catch (error: any) {
      if (ref.current) {
        ref.current.innerHTML = `<span class="text-red-600 text-sm">Error: ${error.message || "Invalid LaTeX"}</span>`;
      }
    }
  }, [latex, displayMode]);
  
  return <div ref={ref} className={displayMode ? "text-center" : ""} />;
}

export default function ReviewerView({ submission, assessmentId, onClose }: ReviewerViewProps) {
  const [notes, setNotes] = useState(submission.reviewerNotes || "");
  const [scores, setScores] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const [aiReviewing, setAiReviewing] = useState<Record<string, boolean>>({});
  const queryClient = useQueryClient();
  
  const toggleSection = (blockId: string) => {
    setExpandedSections(prev => ({ ...prev, [blockId]: !prev[blockId] }));
  };

  // Fetch submission with responses
  const { data: submissionData, isLoading, error: submissionError } = useQuery<AssessmentSubmission & { responses: BlockResponse[] }>({
    queryKey: ["submission", submission.id],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      
      try {
      const res = await fetch(`/api/admin/submissions/${submission.id}`, { headers });
        
        if (!res.ok) {
          let errorMessage = "Failed to fetch submission";
          try {
            const errorData = await res.json();
            errorMessage = errorData.error || errorData.details || errorMessage;
            console.error("[ReviewerView] Submission fetch error:", errorData);
            
            // If it's an auth error, provide a more helpful message
            if (res.status === 401 || res.status === 403) {
              errorMessage = "Authentication required. Please log in to view submissions.";
            }
          } catch (parseError) {
            console.error("[ReviewerView] Failed to parse error response:", parseError);
            errorMessage = `HTTP ${res.status}: ${res.statusText}`;
            if (res.status === 401 || res.status === 403) {
              errorMessage = "Authentication required. Please log in to view submissions.";
            }
          }
          throw new Error(errorMessage);
        }
        
        const data = await res.json();
        console.log("[ReviewerView] Submission data fetched:", { 
          id: data.id, 
          hasResponses: !!data.responses,
          responseCount: data.responses?.length || 0,
          responses: data.responses,
          fullData: data
        });
        return data;
      } catch (fetchError: any) {
        console.error("[ReviewerView] Fetch error:", fetchError);
        throw fetchError;
      }
    },
    retry: 1,
    retryDelay: 1000,
  });

  // Fetch blocks to get question details
  const { data: blocks = [] } = useQuery<Block[]>({
    queryKey: ["blocks", assessmentId],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/admin/assessments/${assessmentId}/blocks`, { headers });
      if (!res.ok) throw new Error("Failed to fetch blocks");
      return res.json();
    },
  });

  // Use submissionData if available, otherwise fall back to the submission prop
  const displaySubmission = submissionData || submission;
  const displayResponses = (displaySubmission as any)?.responses || [];
  
  // Debug logging
  useEffect(() => {
    console.log("[ReviewerView] Display submission:", {
      hasSubmission: !!displaySubmission,
      submissionId: displaySubmission?.id,
      hasResponses: !!(displaySubmission as any)?.responses,
      responseCount: displayResponses.length,
      responses: displayResponses,
      blocksCount: blocks.length
    });
  }, [displaySubmission, displayResponses, blocks.length]);

  // Initialize scores and feedback from existing responses
  useEffect(() => {
    if (displayResponses.length > 0) {
      const initialScores: Record<string, number> = {};
      const initialFeedback: Record<string, string> = {};
      displayResponses.forEach((response: BlockResponse) => {
        // Priority: use response.score (set by auto-grading or AI grading), 
        // otherwise use aiReviewScore if available and not overridden
        // response.score is the source of truth for what's been graded
        // IMPORTANT: response.score can be 0 (for incorrect answers), so check for null/undefined specifically
        if (response.score !== null && response.score !== undefined) {
          initialScores[response.blockId] = response.score;
          console.log(`[ReviewerView] Setting initial score for block ${response.blockId}:`, response.score, "(type:", typeof response.score, ")");
        } else if (response.aiReviewScore !== null && response.aiReviewScore !== undefined && !response.aiReviewOverridden) {
          // If score is not set but AI review score exists, use it
          initialScores[response.blockId] = response.aiReviewScore;
        } else {
          console.log(`[ReviewerView] No score found for block ${response.blockId}:`, {
            score: response.score,
            aiReviewScore: response.aiReviewScore,
            aiReviewOverridden: response.aiReviewOverridden,
          });
        }
        if (response.reviewerFeedback) {
          initialFeedback[response.blockId] = response.reviewerFeedback;
        }
      });
      setScores(initialScores);
      setFeedback(initialFeedback);
    }
  }, [displayResponses]);

  // Update submission mutation
  const updateSubmission = useMutation({
    mutationFn: async () => {
      const token = localStorage.getItem("token");
      const headers: HeadersInit = {
        "Content-Type": "application/json",
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      // Calculate total score
      const totalScore = Object.values(scores).reduce((sum, score) => sum + (score || 0), 0);

      // Update submission - change status to "reviewed"
      await fetch(`/api/admin/submissions/${submission.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          reviewerNotes: notes,
          totalScore,
          status: "reviewed",
        }),
      });

      // Update each block response
      for (const [blockId, score] of Object.entries(scores)) {
        const blockResponse = displayResponses.find((r: BlockResponse) => r.blockId === blockId);
        if (!blockResponse) continue;
        
        const block = blocks.find(b => b.id === blockId);
        const isOverridden = block?.config?.aiReviewProvider && 
                            blockResponse.aiReviewScore !== null && 
                            score !== blockResponse.aiReviewScore;
        
        await fetch(`/api/admin/block-responses/${blockResponse.id}`, {
          method: "PUT",
          headers,
          body: JSON.stringify({
            score,
            reviewerFeedback: feedback[blockId] || null,
            aiReviewOverridden: isOverridden || false,
          }),
        });
      }

      return { success: true };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["submissions", assessmentId] });
      queryClient.invalidateQueries({ queryKey: ["submission", submission.id] });
      alert("Review saved successfully!");
    },
  });

  // AI Review mutation
  const runAIReview = useMutation({
    mutationFn: async (blockId: string) => {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/admin/submissions/${submission.id}/blocks/${blockId}/review`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({ error: "Failed to run AI review" }));
        throw new Error(error.error || "Failed to run AI review");
      }
      return res.json();
    },
    onSuccess: (_, blockId) => {
      queryClient.invalidateQueries({ queryKey: ["submission", submission.id] });
      queryClient.invalidateQueries({ queryKey: ["submissions", assessmentId] });
      setAiReviewing(prev => ({ ...prev, [blockId]: false }));
    },
    onError: (error, blockId) => {
      setAiReviewing(prev => ({ ...prev, [blockId]: false }));
      alert(`Failed to run AI review: ${error instanceof Error ? error.message : "Unknown error"}`);
    },
  });

  const handleRunAIReview = (blockId: string) => {
    setAiReviewing(prev => ({ ...prev, [blockId]: true }));
    runAIReview.mutate(blockId);
  };

  if (isLoading) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-white rounded-lg p-6">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-sm text-gray-600">Loading submission data...</p>
        </div>
      </div>
    );
  }

  if (submissionError) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-white rounded-lg p-6 max-w-md">
          <h3 className="text-lg font-semibold text-red-600 mb-2">Error Loading Submission</h3>
          <p className="text-sm text-gray-600 mb-4">
            {submissionError instanceof Error ? submissionError.message : "Failed to load submission data"}
          </p>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-gray-200 text-gray-800 rounded hover:bg-gray-300"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  const getBlock = (blockId: string) => blocks.find(b => b.id === blockId);
  
  const isExpanded = (blockId: string) => expandedSections[blockId] !== false; // Default to expanded

  const renderResponse = (response: BlockResponse) => {
    const block = getBlock(response.blockId);
    if (!block) {
      console.warn("[ReviewerView] Block not found for response:", {
        blockId: response.blockId,
        responseId: response.id,
        availableBlocks: blocks.map(b => ({ id: b.id, title: b.title })),
        responseData: response.responseData
      });
      return (
        <div key={response.id} className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 mb-4">
          <p className="text-sm text-yellow-800">
            <strong>Warning:</strong> Block not found for response (Block ID: {response.blockId})
          </p>
          <p className="text-xs text-yellow-600 mt-2">Response Data: {JSON.stringify(response.responseData, null, 2)}</p>
        </div>
      );
    }

    const responseData = response.responseData as any;
    const isExpandedState = isExpanded(response.blockId);
    const blockIndex = blocks.findIndex(b => b.id === block.id) + 1;

    // Check if answer is correct (for multiple choice/multi-select)
    const getCorrectAnswer = () => {
      if (block.type === "multiple_choice") {
        const correctOption = block.config?.options?.find((opt: any) => opt.correct);
        const selectedOption = block.config?.options?.find((opt: any) => opt.value === responseData.selectedOptionId);
        return {
          isCorrect: correctOption?.value === responseData.selectedOptionId,
          correctAnswer: correctOption,
          selectedAnswer: selectedOption,
        };
      } else if (block.type === "multi_select") {
        const correctOptions = block.config?.options?.filter((opt: any) => opt.correct) || [];
        const selectedIds = responseData.selectedOptionIds || [];
        const correctIds = correctOptions.map((opt: any) => opt.value);
        const isCorrect = correctIds.length === selectedIds.length && 
          correctIds.every((id: string) => selectedIds.includes(id)) &&
          selectedIds.every((id: string) => correctIds.includes(id));
        return {
          isCorrect,
          correctAnswers: correctOptions,
          selectedAnswers: block.config?.options?.filter((opt: any) => selectedIds.includes(opt.value)) || [],
        };
      }
      return null;
    };

    const correctness = getCorrectAnswer();

    return (
      <div key={response.id} className="bg-white rounded-lg border border-gray-200 mb-4">
        {/* Collapsible Header */}
        <button
          onClick={() => toggleSection(response.blockId)}
          className="w-full px-6 py-4 flex items-center justify-between hover:bg-gray-50 transition-colors"
        >
          <div className="flex items-center gap-3 flex-1 text-left">
            {isExpandedState ? (
              <ChevronDown className="w-5 h-5 text-gray-400 flex-shrink-0" />
            ) : (
              <ChevronRight className="w-5 h-5 text-gray-400 flex-shrink-0" />
            )}
            <div className="flex-1">
              <h3 className="text-lg font-semibold text-gray-900">
                {block.title || `Question ${blockIndex}`}
              </h3>
              <div className="flex items-center gap-2 mt-1">
                {correctness && (
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded-full ${
                    correctness.isCorrect 
                      ? "bg-green-100 text-green-800" 
                      : "bg-red-100 text-red-800"
                  }`}>
                    {correctness.isCorrect ? (
                      <CheckCircle className="w-3 h-3" />
                    ) : (
                      <XCircle className="w-3 h-3" />
                    )}
                    {correctness.isCorrect ? "Correct" : "Incorrect"}
                  </span>
                )}
                {block.config?.points && (
                  <span className="text-xs text-gray-500">
                    {scores[response.blockId] ?? response.score ?? 0} / {block.config.points} points
                  </span>
                )}
              </div>
            </div>
          </div>
        </button>

        {/* Collapsible Content */}
        {isExpandedState && (
          <div className="px-6 pb-6 space-y-4">
            {/* Question Details */}
            {block.instructions && (
              <div className="text-sm text-gray-600 bg-gray-50 p-3 rounded-lg">
                {block.instructions}
              </div>
            )}

            {/* Response Content */}
            <div className="space-y-3">
              {block.type === "multiple_choice" && (
                <div className="space-y-2">
                  <p className="text-sm font-medium text-gray-700">Selected Answer:</p>
                  <div className={`p-3 rounded-lg border-2 ${
                    correctness?.isCorrect 
                      ? "bg-green-50 border-green-200" 
                      : "bg-red-50 border-red-200"
                  }`}>
                    <div className="flex items-center gap-2">
                      {correctness?.isCorrect ? (
                        <CheckCircle className="w-5 h-5 text-green-600" />
                      ) : (
                        <XCircle className="w-5 h-5 text-red-600" />
                      )}
                      <span className="text-sm font-medium text-gray-900">
                        {correctness?.selectedAnswer?.label || responseData.selectedOptionId}
                      </span>
                    </div>
                  </div>
                  {correctness && !correctness.isCorrect && correctness.correctAnswer && (
                    <div className="p-3 bg-green-50 border-2 border-green-200 rounded-lg">
                      <p className="text-xs text-gray-600 mb-1">Correct Answer:</p>
                      <p className="text-sm font-medium text-green-800">
                        {correctness.correctAnswer.label}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {block.type === "multi_select" && (
                <div className="space-y-2">
                  <p className="text-sm font-medium text-gray-700">Selected Answers:</p>
                  <div className="space-y-2">
                    {correctness?.selectedAnswers?.map((opt: any) => {
                      const isCorrect = correctness?.correctAnswers?.some((c: any) => c.value === opt.value) || false;
                      return (
                        <div
                          key={opt.value}
                          className={`p-3 rounded-lg border-2 flex items-center gap-2 ${
                            isCorrect 
                              ? "bg-green-50 border-green-200" 
                              : "bg-red-50 border-red-200"
                          }`}
                        >
                          {isCorrect ? (
                            <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0" />
                          ) : (
                            <XCircle className="w-5 h-5 text-red-600 flex-shrink-0" />
                          )}
                          <span className="text-sm text-gray-900">{opt.label}</span>
                        </div>
                      );
                    })}
                  </div>
                  {correctness && correctness.correctAnswers && correctness.correctAnswers.length > 0 && (
                    <div className="mt-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                      <p className="text-xs text-gray-600 mb-2">All Correct Answers:</p>
                      <div className="space-y-1">
                        {correctness.correctAnswers.map((opt: any) => (
                          <p key={opt.value} className="text-sm text-blue-800">
                            • {opt.label}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {block.type === "free_text" && (
                <div className="p-3 bg-gray-50 rounded-lg">
                  <p className="text-sm font-medium text-gray-700 mb-2">Response:</p>
                  <p className="text-sm text-gray-700 whitespace-pre-wrap">
                    {responseData.text || "No response"}
                  </p>
                </div>
              )}

              {block.type === "coding_block" && (
                <div className="space-y-3">
                  <p className="text-sm font-medium text-gray-700">Code Response:</p>
                  <div className="bg-gray-900 rounded-lg p-4 overflow-x-auto">
                    <pre className="text-sm text-gray-100 font-mono whitespace-pre">
                      <code>{responseData.code || "No code submitted"}</code>
                    </pre>
                  </div>
                  {block.config?.example && (
                    <div className="mt-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                      <p className="text-xs font-medium text-blue-900 mb-2">Example Code (shown to test taker):</p>
                      <pre className="text-xs text-blue-800 font-mono whitespace-pre-wrap overflow-x-auto">
                        {block.config.example}
                      </pre>
                    </div>
                  )}
                </div>
              )}

              {block.type === "latex_block" && (
                <div className="space-y-3">
                  <p className="text-sm font-medium text-gray-700">LaTeX Response:</p>
                  {responseData.latex ? (
                    <>
                      <div className="p-4 bg-gray-50 border border-gray-300 rounded-lg">
                        <LaTeXRenderer latex={responseData.latex} displayMode={block.config?.displayMode || false} />
                      </div>
                      <div className="mt-2 p-3 bg-gray-100 rounded-lg">
                        <p className="text-xs font-medium text-gray-600 mb-1">Raw LaTeX Code:</p>
                        <pre className="text-xs text-gray-800 font-mono whitespace-pre-wrap break-words">
                          {responseData.latex}
                        </pre>
                      </div>
                    </>
                  ) : (
                    <p className="text-sm text-gray-500 italic">No LaTeX submitted</p>
                  )}
                  {block.config?.latexExample && (
                    <div className="mt-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                      <p className="text-xs font-medium text-blue-900 mb-2">Example LaTeX (shown to test taker):</p>
                      <div className="text-xs text-blue-800 font-mono mb-2">{block.config.latexExample}</div>
                      <div className="p-2 bg-white rounded border border-blue-200">
                        <LaTeXRenderer latex={block.config.latexExample} displayMode={block.config?.displayMode || false} />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(block.type === "audio_response" || block.type === "video_response") && (
                <div className="space-y-3">
                  <p className="text-sm font-medium text-gray-700">Recording:</p>
                  {(responseData.mediaDataUrl || responseData.mediaUrl) ? (
                    <div className="space-y-2">
                      {block.type === "audio_response" ? (
                        <audio
                          src={responseData.mediaUrl || responseData.mediaDataUrl}
                          controls
                          className="w-full"
                        />
                      ) : (
                        <video
                          src={responseData.mediaUrl || responseData.mediaDataUrl}
                          controls
                          className="w-full max-w-2xl rounded-lg"
                        />
                      )}
                      {/* Metadata */}
                      <div className="bg-gray-50 p-3 rounded-lg space-y-1">
                        {responseData.duration && (
                          <p className="text-xs text-gray-600">
                            <span className="font-medium">Duration:</span> {Math.round(responseData.duration)}s
                          </p>
                        )}
                        {responseData.metadata && (
                          <div className="text-xs text-gray-600 space-y-1">
                            {responseData.metadata.sampleRate && (
                              <p><span className="font-medium">Sample Rate:</span> {responseData.metadata.sampleRate} Hz</p>
                            )}
                            {responseData.metadata.bitDepth && (
                              <p><span className="font-medium">Bit Depth:</span> {responseData.metadata.bitDepth}-bit</p>
                            )}
                            {responseData.metadata.truePeak !== undefined && (
                              <p><span className="font-medium">True Peak:</span> {responseData.metadata.truePeak.toFixed(2)} dBFS</p>
                            )}
                            {responseData.metadata.integratedLoudness !== undefined && (
                              <p><span className="font-medium">Loudness:</span> {responseData.metadata.integratedLoudness.toFixed(2)} LUFS</p>
                            )}
                            {responseData.metadata.micName && (
                              <p><span className="font-medium">Microphone:</span> {responseData.metadata.micName}</p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-500">No recording available</p>
                  )}
                </div>
              )}

              {block.type === "comparison_block" && (
                <div className="space-y-6">
                  <p className="text-sm font-medium text-gray-700">Comparison Responses:</p>
                  {block.config?.comparisonItems && responseData.comparisonResponses ? (
                    <div className={`grid gap-4 ${
                      block.config.comparisonItems.length === 1 ? 'grid-cols-1' :
                      block.config.comparisonItems.length === 2 ? 'grid-cols-2' :
                      block.config.comparisonItems.length === 3 ? 'grid-cols-3' :
                      'grid-cols-4'
                    }`}>
                      {block.config.comparisonItems.map((item, itemIdx) => {
                        const itemResponse = (responseData.comparisonResponses || []).find(
                          (r: any) => r.mediaItemId === item.id
                        );
                        
                        return (
                          <div key={item.id || itemIdx} className="space-y-4 border border-gray-200 rounded-lg p-4 bg-gray-50">
                            {/* Media Item */}
                    <div className="space-y-2">
                              {item.title && (
                                <h4 className="text-sm font-semibold text-gray-900">{item.title}</h4>
                              )}
                              {item.mediaUrl && (
                                <>
                                  {item.mediaType === "image" && (
                                    <img src={item.mediaUrl} alt={item.title || `Item ${itemIdx + 1}`} className="w-full rounded-lg border border-gray-300" />
                                  )}
                                  {item.mediaType === "video" && (
                                    <video src={item.mediaUrl} controls className="w-full rounded-lg border border-gray-300" />
                                  )}
                                  {item.mediaType === "audio" && (
                                    <audio src={item.mediaUrl} controls className="w-full" />
                                  )}
                                </>
                              )}
                            </div>
                            
                            {/* Question Responses */}
                            {item.questions && item.questions.length > 0 && (
                              <div className="space-y-3 mt-4 pt-4 border-t border-gray-300">
                                {item.questions.map((question, qIdx) => {
                                  const questionResponse = itemResponse?.questionResponses?.find(
                                    (r: any) => r.questionId === question.id
                                  );
                                  
                                  return (
                                    <div key={question.id || qIdx} className="space-y-2">
                                      <p className="text-sm font-medium text-gray-700">{question.question}</p>
                                      
                                      {/* Multiple Choice Response */}
                                      {question.type === "multiple_choice" && (
                                        <div className="p-3 bg-white rounded-lg border border-gray-200">
                                          {questionResponse?.selectedOptionId ? (
                                            <div className="flex items-center gap-2">
                                              {(() => {
                                                const selectedOption = question.options?.find(opt => opt.value === questionResponse.selectedOptionId);
                                                const isCorrect = selectedOption?.correct;
                                                return (
                                                  <>
                                                    {isCorrect ? (
                                                      <CheckCircle className="w-4 h-4 text-green-600" />
                                                    ) : (
                                                      <XCircle className="w-4 h-4 text-red-600" />
                                                    )}
                                                    <span className={`text-sm ${isCorrect ? 'text-green-800' : 'text-red-800'}`}>
                                                      {selectedOption?.label || questionResponse.selectedOptionId}
                                                    </span>
                                                  </>
                                                );
                                              })()}
                                            </div>
                                          ) : (
                                            <p className="text-sm text-gray-500 italic">No response</p>
                                          )}
                                        </div>
                                      )}
                                      
                                      {/* Multi-Select Response */}
                                      {question.type === "multi_select" && (
                                        <div className="p-3 bg-white rounded-lg border border-gray-200 space-y-2">
                                          {questionResponse?.selectedOptionIds && questionResponse.selectedOptionIds.length > 0 ? (
                                            <div className="space-y-1">
                                              {questionResponse.selectedOptionIds.map((selectedId: string) => {
                                                const selectedOption = question.options?.find(opt => opt.value === selectedId);
                                                const isCorrect = selectedOption?.correct;
                                                return (
                                                  <div key={selectedId} className="flex items-center gap-2">
                                                    {isCorrect ? (
                                                      <CheckCircle className="w-4 h-4 text-green-600" />
                                                    ) : (
                                                      <XCircle className="w-4 h-4 text-red-600" />
                                                    )}
                                                    <span className={`text-sm ${isCorrect ? 'text-green-800' : 'text-red-800'}`}>
                                                      {selectedOption?.label || selectedId}
                                                    </span>
                                                  </div>
                                                );
                                              })}
                                            </div>
                                          ) : (
                                            <p className="text-sm text-gray-500 italic">No response</p>
                                          )}
                                        </div>
                                      )}
                                      
                                      {/* Free Text Response */}
                                      {question.type === "free_text" && (
                                        <div className="space-y-2">
                                          <div className="p-3 bg-white rounded-lg border border-gray-200">
                                            {questionResponse?.text ? (
                                              <p className="text-sm text-gray-700 whitespace-pre-wrap">{questionResponse.text}</p>
                                            ) : (
                                              <p className="text-sm text-gray-500 italic">No response</p>
                                            )}
                                          </div>
                                          
                                          {/* AI Review for this question */}
                                          {question.aiReviewProvider && questionResponse?.aiReviewStatus && (
                                            <div className="p-3 bg-blue-50 rounded-lg border border-blue-200 space-y-2">
                                              <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                  <Sparkles className="w-4 h-4 text-blue-600" />
                                                  <span className="text-xs font-medium text-gray-700">AI Review</span>
                                                </div>
                                                <span className={`inline-flex px-2 py-0.5 text-xs font-semibold rounded ${
                                                  questionResponse.aiReviewStatus === "correct"
                                                    ? "bg-green-100 text-green-800"
                                                    : questionResponse.aiReviewStatus === "partially_correct"
                                                    ? "bg-yellow-100 text-yellow-800"
                                                    : "bg-red-100 text-red-800"
                                                }`}>
                                                  {questionResponse.aiReviewStatus === "correct" ? "Correct" :
                                                   questionResponse.aiReviewStatus === "partially_correct" ? "Partially Correct" :
                                                   "Incorrect"}
                                                </span>
                                              </div>
                                              {questionResponse.aiReviewScore !== null && questionResponse.aiReviewScore !== undefined && (
                                                <p className="text-xs text-gray-600">
                                                  Suggested Score: {questionResponse.aiReviewScore} / {question.points || block.config?.points || 0} points
                        </p>
                      )}
                                              {questionResponse.aiReviewFeedback && (
                                                <div className="mt-2 p-2 bg-white rounded border border-blue-200">
                                                  <p className="text-xs font-medium text-gray-600 mb-1">Feedback:</p>
                                                  <p className="text-xs text-gray-700 whitespace-pre-wrap">{questionResponse.aiReviewFeedback}</p>
                                                </div>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-sm text-gray-500">No comparison responses submitted</p>
                  )}
                </div>
              )}
            </div>

            {/* AI Review Section */}
            {block.config?.aiReviewProvider && (
              <div className="space-y-3 border-t pt-4 bg-blue-50 p-4 rounded-lg">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-blue-600" />
                    <label className="block text-sm font-medium text-gray-700">
                      AI Review
                    </label>
                  </div>
                  <button
                    onClick={() => handleRunAIReview(response.blockId)}
                    disabled={aiReviewing[response.blockId]}
                    className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-blue-600 bg-white border border-blue-300 rounded hover:bg-blue-50 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <RefreshCw className={`w-3 h-3 ${aiReviewing[response.blockId] ? "animate-spin" : ""}`} />
                    {response.aiReviewStatus ? "Re-run AI Review" : "Run AI Review"}
                  </button>
                </div>
                
                {response.aiReviewStatus ? (
                  <>
                    {/* AI Review Status */}
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-gray-600">Status:</span>
                      <span className={`inline-flex px-2 py-0.5 text-xs font-semibold rounded ${
                        response.aiReviewStatus === "correct"
                          ? "bg-green-100 text-green-800"
                          : response.aiReviewStatus === "partially_correct"
                          ? "bg-yellow-100 text-yellow-800"
                          : "bg-red-100 text-red-800"
                      }`}>
                        {response.aiReviewStatus === "correct" ? "Correct" :
                         response.aiReviewStatus === "partially_correct" ? "Partially Correct" :
                         "Incorrect"}
                      </span>
                      {response.aiReviewScore !== null && (
                        <span className="text-xs text-gray-600">
                          (Suggested Score: {response.aiReviewScore} / {block.config.points || 0})
                        </span>
                      )}
                    </div>
                    
                    {/* AI Review Feedback */}
                    {response.aiReviewFeedback && (
                      <div>
                        <label className="block text-xs font-medium text-gray-600 mb-1">
                          AI Feedback
                        </label>
                        <textarea
                          value={response.aiReviewFeedback}
                          readOnly
                          rows={3}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm text-gray-700"
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-gray-600">AI review not yet run. Click "Run AI Review" to grade this response.</p>
                )}
              </div>
            )}

            {/* Scoring */}
            {block.config?.points && (
              <div className="space-y-2 border-t pt-4">
                <div className="flex items-center justify-between">
                <label className="block text-sm font-medium text-gray-700">
                  Score (out of {block.config.points})
                </label>
                  {block.config?.aiReviewProvider && response.aiReviewStatus && (
                    <span className="text-xs text-gray-500">
                      {response.aiReviewOverridden ? "Manually overridden" : "AI graded"}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={block.config.points}
                    value={scores[response.blockId] ?? response.score ?? (response.score === 0 ? 0 : '')}
                    onChange={(e) => {
                      const value = e.target.value;
                      let score: number;
                      if (value === '') {
                        // If empty, remove custom score entry for this block
                        setScores(prev => {
                          const { [response.blockId]: _, ...rest } = prev;
                          return rest;
                        });
                        return;
                      } else {
                        score = parseInt(value, 10);
                        if (isNaN(score)) score = 0;
                      }
                      setScores(prev => ({ ...prev, [response.blockId]: score }));
                    }}
                    className="w-32 px-3 py-2 border border-gray-300 rounded-lg"
                  />
                  {response.aiReviewScore !== null && response.aiReviewScore !== undefined && 
                    (scores[response.blockId] ?? response.score ?? 0) !== response.aiReviewScore && (
                      <span className="text-xs text-gray-500">
                        (AI suggested: {response.aiReviewScore})
                      </span>
                  )}
                </div>
              </div>
            )}

            {/* Feedback */}
            <div className="space-y-2 border-t pt-4">
              <label className="block text-sm font-medium text-gray-700">
                Reviewer Feedback
              </label>
              <textarea
                value={feedback[response.blockId] ?? response.reviewerFeedback ?? ""}
                onChange={(e) => {
                  setFeedback(prev => ({ ...prev, [response.blockId]: e.target.value }));
                }}
                rows={3}
                placeholder="Add feedback for this response..."
                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex-shrink-0">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold text-gray-900">Review Submission</h2>
              <p className="text-sm text-gray-600 mt-1">
                {(displaySubmission as any).firstName && (displaySubmission as any).lastName 
                  ? `${(displaySubmission as any).firstName} ${(displaySubmission as any).lastName}`
                  : displaySubmission.name || "Anonymous"
                } {displaySubmission.email && `• ${displaySubmission.email}`}
              </p>
            </div>
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-gray-600"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {/* Submission Info */}
          <div className="bg-gray-50 rounded-lg p-4 mb-6">
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <span className="font-medium text-gray-700">Status:</span>{" "}
                <span className={`inline-flex px-2 py-0.5 text-xs font-semibold rounded-full ${
                  submission.status === "reviewed"
                    ? "bg-purple-100 text-purple-800"
                    : submission.status === "ai_graded"
                    ? "bg-green-100 text-green-800"
                    : submission.status === "auto_graded"
                    ? "bg-blue-100 text-blue-800"
                    : submission.status === "to_review"
                    ? "bg-yellow-100 text-yellow-800"
                    : submission.status === "in_progress"
                    ? "bg-blue-100 text-blue-800"
                    : "bg-gray-100 text-gray-800"
                }`}>
                  {submission.status === "to_review" ? "To Review" : 
                   submission.status === "ai_graded" ? "AI Graded" :
                   submission.status === "auto_graded" ? "Auto-Graded" :
                   submission.status === "reviewed" ? "Reviewed" :
                   submission.status}
                </span>
              </div>
              <div>
                <span className="font-medium text-gray-700">Submitted:</span>{" "}
                <span className="text-gray-600">
                  {submission.submittedAt 
                    ? new Date(submission.submittedAt).toLocaleString()
                    : "Not submitted"}
                </span>
              </div>
              <div>
                <span className="font-medium text-gray-700">Current Score:</span>{" "}
                <span className="text-gray-600">
                  {submission.totalScore !== null && submission.maxScore !== null
                    ? `${submission.totalScore} / ${submission.maxScore}`
                    : "Not scored"}
                </span>
              </div>
              <div>
                <span className="font-medium text-gray-700">Progress:</span>{" "}
                <span className="text-gray-600">{submission.progress}%</span>
              </div>
            </div>
          </div>

          {/* Responses */}
          <div className="space-y-4">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">Responses</h3>
            {displayResponses.length === 0 ? (
              <p className="text-gray-500">No responses yet</p>
            ) : (
              displayResponses.map(renderResponse)
            )}
          </div>

          {/* Integrity Violations */}
          {(() => {
            const violations = displaySubmission.integrityViolations;
            const hasCopyAttempts = violations && (violations.copyAttempts ?? 0) > 0;
            const hasPasteAttempts = violations && violations.pasteAttempts && Array.isArray(violations.pasteAttempts) && violations.pasteAttempts.length > 0;
            const hasProctoringViolations = violations && violations.proctoring && (
              (violations.proctoring.lookAway && violations.proctoring.lookAway.length > 0) ||
              (violations.proctoring.multipleFaces && violations.proctoring.multipleFaces.length > 0)
            );
            const hasFullScreenViolations = violations && violations.fullScreenExits && violations.fullScreenExits.length > 0;
            const hasMultipleScreenViolations = violations && violations.multipleScreens && violations.multipleScreens.length > 0;
            const hasViolations = hasCopyAttempts || hasPasteAttempts || hasProctoringViolations || hasFullScreenViolations || hasMultipleScreenViolations;
            const hasViolationsData = violations !== null && violations !== undefined;
            
            // Debug: Log violations data
            console.log('[ReviewerView] Integrity violations data:', violations);
            console.log('[ReviewerView] Has violations:', hasViolations);
            console.log('[ReviewerView] Has violations data:', hasViolationsData);
            console.log('[ReviewerView] Full submission data:', displaySubmission);
            
            // Always show the section
            return (
              <div className="mt-6 border-t border-gray-200 pt-6">
                <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
                  {hasViolations ? (
                    <XCircle className="w-5 h-5 text-red-600" />
                  ) : (
                    <CheckCircle className="w-5 h-5 text-green-600" />
                  )}
                  Integrity Violations
                </h3>
                
                <div className="space-y-4">
                  {/* Copy Attempts */}
                  {hasCopyAttempts && violations && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <XCircle className="w-5 h-5 text-red-600" />
                        <span className="font-medium text-red-900">Copy Attempts</span>
                      </div>
                      <p className="text-sm text-red-800">
                        User attempted to copy content <strong>{violations.copyAttempts}</strong> time{(violations.copyAttempts ?? 0) !== 1 ? 's' : ''}.
                      </p>
                    </div>
                  )}

                  {/* Paste Attempts */}
                  {hasPasteAttempts && violations && violations.pasteAttempts && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <XCircle className="w-5 h-5 text-red-600" />
                        <span className="font-medium text-red-900">Paste Attempts</span>
                        <span className="text-sm text-red-700">
                          ({violations.pasteAttempts.length} attempt{violations.pasteAttempts.length !== 1 ? 's' : ''})
                        </span>
                      </div>
                      <div className="space-y-3">
                        {violations.pasteAttempts.map((attempt: any, index: number) => {
                          const block = getBlock(attempt.blockId);
                          return (
                            <div key={index} className="bg-white border border-red-300 rounded p-3">
                              <div className="flex items-start justify-between mb-2">
                                <div>
                                  <p className="text-xs font-medium text-gray-600">
                                    Block: {block?.title || `Block ${blocks.findIndex(b => b.id === attempt.blockId) + 1}`}
                                  </p>
                                  <p className="text-xs text-gray-500">
                                    {new Date(attempt.timestamp).toLocaleString()}
                                  </p>
                                </div>
                              </div>
                              <div className="mt-2">
                                <p className="text-xs font-medium text-gray-700 mb-1">Attempted to paste:</p>
                                <div className="bg-gray-50 border border-gray-200 rounded p-2">
                                  <p className="text-sm text-gray-900 whitespace-pre-wrap break-words">
                                    {attempt.attemptedContent || "(empty)"}
                                  </p>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Proctoring Violations */}
                  {violations && violations.proctoring && (
                    <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <XCircle className="w-5 h-5 text-amber-600" />
                        <span className="font-medium text-amber-900">Proctoring Violations</span>
                      </div>
                      {violations.proctoring.lookAway && violations.proctoring.lookAway.length > 0 && (
                        <div className="mb-3">
                          <p className="text-sm font-medium text-amber-800 mb-2">
                            Look Away Violations: {violations.proctoring.lookAway.length}
                          </p>
                          <div className="space-y-2 max-h-64 overflow-y-auto">
                            {violations.proctoring.lookAway.map((violation: any, idx: number) => (
                              <div key={idx} className="flex items-start gap-2">
                                <div className="text-xs text-amber-700 flex-shrink-0 pt-1">
                                  {new Date(violation.timestamp).toLocaleString()}
                                </div>
                                {violation.screenshot && (
                                  <img 
                                    src={violation.screenshot} 
                                    alt={`Look away violation ${idx + 1}`}
                                    className="w-20 h-20 object-cover rounded border border-amber-300 cursor-pointer hover:opacity-80 transition-opacity flex-shrink-0"
                                    onClick={() => {
                                      const newWindow = window.open();
                                      if (newWindow) {
                                        newWindow.document.write(`<img src="${violation.screenshot}" style="max-width: 100%; height: auto;" />`);
                                      }
                                    }}
                                    title="Click to view full size"
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {violations.proctoring.multipleFaces && violations.proctoring.multipleFaces.length > 0 && (
                        <div>
                          <p className="text-sm font-medium text-red-800 mb-2">
                            Multiple Faces Detected: {violations.proctoring.multipleFaces.length}
                          </p>
                          <div className="space-y-2 max-h-64 overflow-y-auto">
                            {violations.proctoring.multipleFaces.map((violation: any, idx: number) => (
                              <div key={idx} className="flex items-start gap-2">
                                <div className="text-xs text-red-700 flex-shrink-0 pt-1">
                                  {new Date(violation.timestamp).toLocaleString()}
                                </div>
                                {violation.screenshot && (
                                  <img 
                                    src={violation.screenshot} 
                                    alt={`Multiple faces violation ${idx + 1}`}
                                    className="w-20 h-20 object-cover rounded border border-red-300 cursor-pointer hover:opacity-80 transition-opacity flex-shrink-0"
                                    onClick={() => {
                                      const newWindow = window.open();
                                      if (newWindow) {
                                        newWindow.document.write(`<img src="${violation.screenshot}" style="max-width: 100%; height: auto;" />`);
                                      }
                                    }}
                                    title="Click to view full size"
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Full Screen Exit Violations */}
                  {violations.fullScreenExits && violations.fullScreenExits.length > 0 && (
                    <div className="mt-4 bg-yellow-50 border border-yellow-200 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <XCircle className="w-5 h-5 text-yellow-600" />
                        <span className="font-medium text-yellow-900">Full Screen Exit Violations</span>
                      </div>
                      <p className="text-sm font-medium text-yellow-800 mb-2">
                        Total Violations: {violations.fullScreenExits.length}
                      </p>
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {violations.fullScreenExits.map((violation: any, idx: number) => (
                          <div key={idx} className="flex items-start gap-2 p-2 bg-white rounded border border-yellow-200">
                            <div className="text-xs text-yellow-700 flex-shrink-0 pt-1">
                              {new Date(violation.timestamp).toLocaleString()}
                            </div>
                            <div className="flex-1">
                              <p className="text-xs text-yellow-800">
                                <span className="font-medium">Reason:</span> {
                                  violation.reason === "exit" ? "Exited full screen mode" :
                                  violation.reason === "visibility" ? "Tab/window lost visibility (alt-tab)" :
                                  violation.reason === "blur" ? "Window lost focus" :
                                  violation.reason
                                }
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Multiple Screen Violations */}
                  {violations.multipleScreens && violations.multipleScreens.length > 0 && (
                    <div className="mt-4 bg-orange-50 border border-orange-200 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <XCircle className="w-5 h-5 text-orange-600" />
                        <span className="font-medium text-orange-900">Multiple Screen Violations</span>
                      </div>
                      <p className="text-sm font-medium text-orange-800 mb-2">
                        Total Violations: {violations.multipleScreens.length}
                      </p>
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {violations.multipleScreens.map((violation: any, idx: number) => (
                          <div key={idx} className="flex items-start gap-2 p-2 bg-white rounded border border-orange-200">
                            <div className="text-xs text-orange-700 flex-shrink-0 pt-1">
                              {new Date(violation.timestamp).toLocaleString()}
                            </div>
                            <div className="flex-1">
                              <p className="text-xs text-orange-800">
                                Multiple screens/monitors detected during assessment
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  
                  {/* No Violations Message */}
                  {!hasViolations && hasViolationsData && (
                    <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                      <div className="flex items-center gap-2">
                        <CheckCircle className="w-5 h-5 text-green-600" />
                        <span className="text-sm font-medium text-green-900">
                          No integrity violations detected
                        </span>
                      </div>
                    </div>
                  )}
                  
                  {/* Screenshot Comparison for Identity Verification */}
                  {displaySubmission.identityVerification?.screenshotComparison && (
                    <div className="mt-4 bg-blue-50 border border-blue-200 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <CheckCircle className={`w-5 h-5 ${
                          displaySubmission.identityVerification.screenshotComparison.certainty >= 70 
                            ? 'text-green-600' 
                            : displaySubmission.identityVerification.screenshotComparison.certainty >= 50 
                            ? 'text-yellow-600' 
                            : 'text-red-600'
                        }`} />
                        <span className="font-medium text-blue-900">
                          Face Comparison {
                            displaySubmission.identityVerification.screenshotComparison.comparisonType === "countdown_vs_1minute"
                              ? "(Countdown vs 1-Minute Screenshot)"
                              : displaySubmission.identityVerification.screenshotComparison.comparisonType === "countdown_vs_2minute"
                              ? "(Countdown vs 2-Minute Screenshot)"
                              : "(Countdown vs Screenshot)"
                          }
                        </span>
                      </div>
                      <div className="space-y-2">
                        <p className="text-sm text-blue-800">
                          <strong>Certainty:</strong> {displaySubmission.identityVerification.screenshotComparison.certainty}%
                        </p>
                        <p className="text-xs text-blue-700">
                          Model: {displaySubmission.identityVerification.screenshotComparison.model} | 
                          Timestamp: {new Date(displaySubmission.identityVerification.screenshotComparison.timestamp).toLocaleString()}
                        </p>
                        {displaySubmission.identityVerification.screenshotComparison.certainty < 70 && (
                          <p className="text-xs text-red-700 font-medium">
                            ⚠️ Low certainty - possible identity mismatch detected
                          </p>
                        )}
                      </div>
                      
                      {/* Screenshot Gallery */}
                      <div className="mt-4 grid grid-cols-2 gap-4">
                        {displaySubmission.countdownScreenshot && (
                          <div>
                            <p className="text-xs font-medium text-blue-900 mb-2">Countdown Screenshot</p>
                            <img 
                              src={displaySubmission.countdownScreenshot} 
                              alt="Countdown screenshot" 
                              className="w-full rounded border border-blue-300 max-h-48 object-contain bg-gray-100"
                            />
                          </div>
                        )}
                        {displaySubmission.oneMinuteScreenshot && (
                          <div>
                            <p className="text-xs font-medium text-blue-900 mb-2">1-Minute Screenshot</p>
                            <img 
                              src={displaySubmission.oneMinuteScreenshot} 
                              alt="1-minute screenshot" 
                              className="w-full rounded border border-blue-300 max-h-48 object-contain bg-gray-100"
                            />
                          </div>
                        )}
                        {displaySubmission.twoMinuteScreenshot && (
                          <div>
                            <p className="text-xs font-medium text-blue-900 mb-2">2-Minute Screenshot</p>
                            <img 
                              src={displaySubmission.twoMinuteScreenshot} 
                              alt="2-minute screenshot" 
                              className="w-full rounded border border-blue-300 max-h-48 object-contain bg-gray-100"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                  
                  {/* No Tracking Data (Old Submissions) */}
                  {!hasViolationsData && (
                    <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-gray-600">
                          Integrity tracking was not enabled for this submission.
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Identity Verification Section */}
          {(() => {
            const identityVerification = displaySubmission.identityVerification;
            const hasScreenshots = displaySubmission.countdownScreenshot || displaySubmission.oneMinuteScreenshot || displaySubmission.twoMinuteScreenshot || displaySubmission.photoIdScreenshot;
            const hasVerificationResults = identityVerification && (
              identityVerification.screenshotComparison || 
              identityVerification.photoIdVerification
            );

            if (!hasScreenshots && !hasVerificationResults) {
              return null;
            }

            return (
              <div className="mt-6 border-t border-gray-200 pt-6">
                <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
                  Identity Verification
                </h3>

                <div className="space-y-6">
                  {/* Screenshot Comparison */}
                  {identityVerification?.screenshotComparison && (
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-3">
                        <CheckCircle className={`w-5 h-5 ${identityVerification.screenshotComparison.certainty >= 70 ? 'text-green-600' : identityVerification.screenshotComparison.certainty >= 50 ? 'text-yellow-600' : 'text-red-600'}`} />
                        <span className="font-medium text-blue-900">
                          Face Comparison {
                            identityVerification.screenshotComparison?.comparisonType === "countdown_vs_1minute"
                              ? "(Countdown vs 1-Minute Screenshot)"
                              : identityVerification.screenshotComparison?.comparisonType === "countdown_vs_2minute"
                              ? "(Countdown vs 2-Minute Screenshot)"
                              : "(Countdown vs Screenshot)"
                          }
                        </span>
                      </div>
                      <div className="space-y-2">
                        <p className="text-sm text-blue-800">
                          <strong>Certainty:</strong> {identityVerification.screenshotComparison.certainty}%
                        </p>
                        <p className="text-xs text-blue-700">
                          Model: {identityVerification.screenshotComparison.model} | 
                          Timestamp: {new Date(identityVerification.screenshotComparison.timestamp).toLocaleString()}
                        </p>
                        {identityVerification.screenshotComparison.certainty < 70 && (
                          <p className="text-xs text-red-700 font-medium">
                            ⚠️ Low certainty - possible identity mismatch detected
                          </p>
                        )}
                      </div>
                      
                      {/* Screenshot Gallery */}
                      <div className="mt-4 grid grid-cols-2 gap-4">
                        {displaySubmission.countdownScreenshot && (
                          <div>
                            <p className="text-xs font-medium text-blue-900 mb-2">Countdown Screenshot</p>
                            <img 
                              src={displaySubmission.countdownScreenshot} 
                              alt="Countdown screenshot" 
                              className="w-full rounded border border-blue-300 max-h-48 object-contain bg-gray-100"
                            />
                          </div>
                        )}
                        {displaySubmission.oneMinuteScreenshot && (
                          <div>
                            <p className="text-xs font-medium text-blue-900 mb-2">1-Minute Screenshot</p>
                            <img 
                              src={displaySubmission.oneMinuteScreenshot} 
                              alt="1-minute screenshot" 
                              className="w-full rounded border border-blue-300 max-h-48 object-contain bg-gray-100"
                            />
                          </div>
                        )}
                        {displaySubmission.twoMinuteScreenshot && (
                          <div>
                            <p className="text-xs font-medium text-blue-900 mb-2">2-Minute Screenshot</p>
                            <img 
                              src={displaySubmission.twoMinuteScreenshot} 
                              alt="2-minute screenshot" 
                              className="w-full rounded border border-blue-300 max-h-48 object-contain bg-gray-100"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Photo ID Verification */}
                  {identityVerification?.photoIdVerification && (
                    <div className={`border rounded-lg p-4 ${
                      identityVerification.photoIdVerification.matches 
                        ? 'bg-green-50 border-green-200' 
                        : 'bg-red-50 border-red-200'
                    }`}>
                      <div className="flex items-center gap-2 mb-3">
                        {identityVerification.photoIdVerification.matches ? (
                          <CheckCircle className="w-5 h-5 text-green-600" />
                        ) : (
                          <XCircle className="w-5 h-5 text-red-600" />
                        )}
                        <span className={`font-medium ${
                          identityVerification.photoIdVerification.matches 
                            ? 'text-green-900' 
                            : 'text-red-900'
                        }`}>
                          Photo ID Verification
                        </span>
                      </div>
                      <div className="space-y-2">
                        <p className={`text-sm ${
                          identityVerification.photoIdVerification.matches 
                            ? 'text-green-800' 
                            : 'text-red-800'
                        }`}>
                          <strong>Extracted Name (Full):</strong> {identityVerification.photoIdVerification.extractedName}
                        </p>
                        {(identityVerification.photoIdVerification.extractedFirstName || identityVerification.photoIdVerification.extractedLastName) && (
                          <p className={`text-sm ${
                            identityVerification.photoIdVerification.matches 
                              ? 'text-green-800' 
                              : 'text-red-800'
                          }`}>
                            <strong>Extracted (Parsed):</strong> {
                              identityVerification.photoIdVerification.extractedFirstName && identityVerification.photoIdVerification.extractedLastName
                                ? `${identityVerification.photoIdVerification.extractedFirstName} ${identityVerification.photoIdVerification.extractedLastName}`
                                : identityVerification.photoIdVerification.extractedFirstName || identityVerification.photoIdVerification.extractedLastName || 'N/A'
                            }
                          </p>
                        )}
                        <p className={`text-sm ${
                          identityVerification.photoIdVerification.matches 
                            ? 'text-green-800' 
                            : 'text-red-800'
                        }`}>
                          <strong>Entered Name:</strong> {displaySubmission.firstName} {displaySubmission.lastName}
                        </p>
                        <p className={`text-sm font-medium ${
                          identityVerification.photoIdVerification.matches 
                            ? 'text-green-800' 
                            : 'text-red-800'
                        }`}>
                          <strong>Status:</strong> {identityVerification.photoIdVerification.matches === null 
                            ? '⚠️ Not compared (names not provided)' 
                            : identityVerification.photoIdVerification.matches 
                            ? '✅ Match' 
                            : '❌ Mismatch'}
                        </p>
                        {!identityVerification.photoIdVerification.matches && (
                          <p className="text-xs text-red-700 font-medium">
                            ⚠️ Photo ID name does not match entered name - violation flagged
                          </p>
                        )}
                        <p className="text-xs text-gray-600">
                          Model: {identityVerification.photoIdVerification.model} | 
                          Timestamp: {new Date(identityVerification.photoIdVerification.timestamp).toLocaleString()}
                        </p>
                      </div>

                      {/* Photo ID Screenshot */}
                      {displaySubmission.photoIdScreenshot && (
                        <div className="mt-4">
                          <p className="text-xs font-medium text-gray-900 mb-2">Photo ID Screenshot</p>
                          <img 
                            src={displaySubmission.photoIdScreenshot} 
                            alt="Photo ID" 
                            className="w-full rounded border border-gray-300 max-h-64 object-contain bg-gray-100"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Screenshots without verification results */}
                  {hasScreenshots && !hasVerificationResults && (
                    <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
                      <p className="text-sm text-yellow-800 mb-3">
                        Screenshots captured but identity verification not yet processed.
                      </p>
                      <div className="grid grid-cols-3 gap-4">
                        {displaySubmission.countdownScreenshot && (
                          <div>
                            <p className="text-xs font-medium text-yellow-900 mb-2">Countdown</p>
                            <img 
                              src={displaySubmission.countdownScreenshot} 
                              alt="Countdown screenshot" 
                              className="w-full rounded border border-yellow-300 max-h-32 object-contain bg-gray-100"
                            />
                          </div>
                        )}
                        {displaySubmission.twoMinuteScreenshot && (
                          <div>
                            <p className="text-xs font-medium text-yellow-900 mb-2">2-Minute</p>
                            <img 
                              src={displaySubmission.twoMinuteScreenshot} 
                              alt="2-minute screenshot" 
                              className="w-full rounded border border-yellow-300 max-h-32 object-contain bg-gray-100"
                            />
                          </div>
                        )}
                        {displaySubmission.photoIdScreenshot && (
                          <div>
                            <p className="text-xs font-medium text-yellow-900 mb-2">Photo ID</p>
                            <img 
                              src={displaySubmission.photoIdScreenshot} 
                              alt="Photo ID" 
                              className="w-full rounded border border-yellow-300 max-h-32 object-contain bg-gray-100"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* System Information */}
          {displaySubmission.systemInfo && (
            <div className="mt-6">
              <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-lg p-5">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-8 h-8 bg-blue-100 rounded-lg flex items-center justify-center">
                    <span className="text-blue-600 text-lg">💻</span>
                  </div>
                  <h3 className="text-lg font-semibold text-gray-900">System Information</h3>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {displaySubmission.systemInfo.browser && (
                    <div className="bg-white rounded-lg p-3 border border-blue-100">
                      <p className="text-xs text-gray-500 mb-1">Browser</p>
                      <p className="text-sm font-medium text-gray-900">
                        {displaySubmission.systemInfo.browser}
                        {displaySubmission.systemInfo.browserVersion && ` ${displaySubmission.systemInfo.browserVersion}`}
                      </p>
                    </div>
                  )}
                  {displaySubmission.systemInfo.os && (
                    <div className="bg-white rounded-lg p-3 border border-blue-100">
                      <p className="text-xs text-gray-500 mb-1">Operating System</p>
                      <p className="text-sm font-medium text-gray-900">{displaySubmission.systemInfo.os}</p>
                    </div>
                  )}
                  {displaySubmission.systemInfo.device && (
                    <div className="bg-white rounded-lg p-3 border border-blue-100">
                      <p className="text-xs text-gray-500 mb-1">Device Type</p>
                      <p className="text-sm font-medium text-gray-900 capitalize">{displaySubmission.systemInfo.device}</p>
                    </div>
                  )}
                  {displaySubmission.systemInfo.vendor && (
                    <div className="bg-white rounded-lg p-3 border border-blue-100">
                      <p className="text-xs text-gray-500 mb-1">Vendor</p>
                      <p className="text-sm font-medium text-gray-900">{displaySubmission.systemInfo.vendor}</p>
                    </div>
                  )}
                  {displaySubmission.systemInfo.model && (
                    <div className="bg-white rounded-lg p-3 border border-blue-100">
                      <p className="text-xs text-gray-500 mb-1">Model</p>
                      <p className="text-sm font-medium text-gray-900">{displaySubmission.systemInfo.model}</p>
                    </div>
                  )}
                  {displaySubmission.systemInfo.memory && (
                    <div className="bg-white rounded-lg p-3 border border-blue-100">
                      <p className="text-xs text-gray-500 mb-1">Memory (RAM)</p>
                      <p className="text-sm font-medium text-gray-900">{displaySubmission.systemInfo.memory} GB</p>
                    </div>
                  )}
                  {displaySubmission.systemInfo.screenResolution && (
                    <div className="bg-white rounded-lg p-3 border border-blue-100">
                      <p className="text-xs text-gray-500 mb-1">Screen Resolution</p>
                      <p className="text-sm font-medium text-gray-900">{displaySubmission.systemInfo.screenResolution}</p>
                    </div>
                  )}
                  {displaySubmission.systemInfo.ipAddress && (
                    <div className="bg-white rounded-lg p-3 border border-blue-100">
                      <p className="text-xs text-gray-500 mb-1">IP Address</p>
                      <p className="text-sm font-medium text-gray-900 font-mono">{displaySubmission.systemInfo.ipAddress}</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Internal Notes */}
          <div className="mt-6">
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Internal Notes
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={4}
              placeholder="Add internal notes about this submission..."
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 flex-shrink-0 flex items-center justify-between">
          <div className="text-sm text-gray-600">
            Total Score: {Object.values(scores).reduce((sum, score) => sum + (score || 0), 0)} / {
              blocks.reduce((sum, block) => sum + (block.config?.points || 0), 0)
            }
          </div>
          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="px-4 py-2 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              onClick={() => updateSubmission.mutate()}
              disabled={updateSubmission.isPending}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
            >
              <Save className="w-4 h-4" />
              {updateSubmission.isPending ? "Saving..." : "Save Review"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

