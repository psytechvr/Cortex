import { useState, useEffect, useRef, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CheckCircle, AlertCircle } from "lucide-react";
import { Block, Assessment } from "@shared/schema";
import AudioRecorder, { type AudioRecording } from "../builder/AudioRecorder";
import VideoRecorder from "../builder/VideoRecorder";
import CodingBlock from "../builder/CodingBlock";
import LaTeXBlock from "../builder/LaTeXBlock";
import * as katex from "katex";
import "katex/dist/katex.min.css";
import { collectSystemInfo } from "../../utils/systemInfo";
import ProctoringCamera from "./ProctoringCamera";
import LivenessCheck from "./LivenessCheck";
import type { LivenessResult } from "../../utils/liveness/runLiveness";
import ArkanoidGameModal from "./ArkanoidGameModal";

// Helper component for displaying LaTeX example preview
function LaTeXExamplePreview({ latex, displayMode }: { latex: string; displayMode: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    if (!ref.current || !latex) {
      if (ref.current) {
        ref.current.innerHTML = '<div class="text-gray-400 italic">No example</div>';
      }
      return;
    }
    
    try {
      // Clean up LaTeX input - remove display mode delimiters if present
      let cleanedInput = latex.trim();
      
      // Check if this is full document LaTeX (not supported by KaTeX)
      const isFullDocument = /\\documentclass|\\begin\{document\}|\\newcommand\{[^}]+\}/.test(cleanedInput);
      
      if (isFullDocument) {
        // Try to extract math content from document LaTeX
        // Extract content between \begin{document} and \end{document}
        const documentMatch = cleanedInput.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/);
        if (documentMatch) {
          cleanedInput = documentMatch[1].trim();
        }
        
        // Remove command definitions (KaTeX doesn't support \newcommand)
        cleanedInput = cleanedInput.replace(/\\newcommand\{[^}]+\}\{[^}]*\}/g, '');
        
        // If still contains unsupported commands, show a helpful message
        if (/\\documentclass|\\begin\{document\}|\\newcommand/.test(cleanedInput)) {
          if (ref.current) {
            ref.current.innerHTML = `
              <div class="text-amber-600 text-sm p-2 bg-amber-50 border border-amber-200 rounded">
                <p class="font-medium mb-1">Note: Full LaTeX document syntax is not supported.</p>
                <p class="text-xs">KaTeX only supports math mode LaTeX. Use math expressions like: $x^2 + y^2 = r^2$</p>
              </div>
            `;
          }
          return;
        }
      }
      
      // Remove \[ and \] delimiters
      cleanedInput = cleanedInput.replace(/^\\\[/, '').replace(/\\\]$/, '');
      // Remove $$ delimiters
      cleanedInput = cleanedInput.replace(/^\$\$/, '').replace(/\$\$$/, '');
      cleanedInput = cleanedInput.trim();
      
      if (!cleanedInput) {
        if (ref.current) {
          ref.current.innerHTML = '<div class="text-gray-400 italic">No renderable content</div>';
        }
        return;
      }
      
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
        ref.current.innerHTML = `
          <div class="text-red-600 text-sm p-2 bg-red-50 border border-red-200 rounded">
            <p class="font-medium mb-1">LaTeX Rendering Error</p>
            <p class="text-xs">${error.message || "Invalid LaTeX syntax. KaTeX only supports math mode LaTeX."}</p>
          </div>
        `;
      }
    }
  }, [latex, displayMode]);
  
  return <div ref={ref} className={displayMode ? "text-center" : ""} />;
}

interface AssessmentTakerProps {
  publicUrl: string;
}

export default function AssessmentTaker({ publicUrl }: AssessmentTakerProps) {
  const { t } = useTranslation();
  const [currentBlockIndex, setCurrentBlockIndex] = useState(0);
  const [responses, setResponses] = useState<Record<string, any>>({});
  const [timeRemaining, setTimeRemaining] = useState<Record<string, number>>({});
  const [expiredBlocks, setExpiredBlocks] = useState<Set<string>>(new Set()); // Track blocks that have expired
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [showStartScreen, setShowStartScreen] = useState(true);
  const [showLivenessCheck, setShowLivenessCheck] = useState(false);
  const [showConsentScreen, setShowConsentScreen] = useState(false);
  const [consentGiven, setConsentGiven] = useState(false);
  const [livenessAttempts, setLivenessAttempts] = useState(0);
  const [faceEmbedding, setFaceEmbedding] = useState<number[] | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [integrityViolations, setIntegrityViolations] = useState<{
    copyAttempts: number;
    pasteAttempts: Array<{ blockId: string; timestamp: string; attemptedContent: string }>;
  }>({
    copyAttempts: 0,
    pasteAttempts: [],
  });
  const [proctoringViolations, setProctoringViolations] = useState<{
    lookAway: Array<{ timestamp: string; screenshot?: string }>;
    multipleFaces: Array<{ timestamp: string; screenshot?: string }>;
  }>({
    lookAway: [],
    multipleFaces: [],
  });
  const [fullScreenViolations, setFullScreenViolations] = useState<Array<{ timestamp: string; reason: string }>>([]);
  const [multipleScreenViolations, setMultipleScreenViolations] = useState<Array<{ timestamp: string }>>([]);
  const [showMultipleScreenBlock, setShowMultipleScreenBlock] = useState(false);
  const [screenCount, setScreenCount] = useState<number | null>(null);
  const [isUnsupportedBrowser, setIsUnsupportedBrowser] = useState(false);
  const [showFullScreenViolationModal, setShowFullScreenViolationModal] = useState(false);
  const [violationNotification, setViolationNotification] = useState<string | null>(null);
  const [showTimeUpModal, setShowTimeUpModal] = useState(false);
  const [timeUpIsLastBlock, setTimeUpIsLastBlock] = useState(false);
  const [countdownScreenshot, setCountdownScreenshot] = useState<string | null>(null);
  const [oneMinuteScreenshot, setOneMinuteScreenshot] = useState<string | null>(null);
  const [twoMinuteScreenshot, setTwoMinuteScreenshot] = useState<string | null>(null);
  const [photoIdScreenshot, setPhotoIdScreenshot] = useState<string | null>(null);
  const [showPhotoIdCapture, setShowPhotoIdCapture] = useState(false);
  const [firstBlockStartTime, setFirstBlockStartTime] = useState<number | null>(null);
  const photoIdVideoRef = useRef<HTMLVideoElement>(null);
  const photoIdStreamRef = useRef<MediaStream | null>(null);
  const [photoIdCameraReady, setPhotoIdCameraReady] = useState(false);
  const proctoringVideoRef = useRef<HTMLVideoElement | null>(null);

  // Detect browser compatibility
  const detectBrowser = () => {
    const userAgent = navigator.userAgent.toLowerCase();
    const isChrome = /chrome/.test(userAgent) && !/edg/.test(userAgent) && !/opr/.test(userAgent);
    const isEdge = /edg/.test(userAgent);
    const isBrave = (navigator as any).brave && (navigator as any).brave.isBrave;
    const isArc = userAgent.includes('arc');
    
    return isChrome || isEdge || isBrave || isArc;
  };

  // Detect screen count
  const detectScreenCount = async (): Promise<number> => {
    try {
      // Try modern Screen Details API (Chrome/Edge)
      if ('getScreenDetails' in navigator && (navigator as any).getScreenDetails) {
        try {
          const screenDetails = await (navigator as any).getScreenDetails();
          return screenDetails.screens.length;
        } catch (e) {
          console.log("[AssessmentTaker] Screen Details API not available, using fallback");
        }
      }
      
      // Fallback: Check if screen dimensions suggest multiple monitors
      const currentWidth = window.screen.width;
      const currentHeight = window.screen.height;
      const windowWidth = window.outerWidth;
      const windowHeight = window.outerHeight;
      
      // If window extends significantly beyond primary screen, might indicate multiple monitors
      // This is a heuristic and not perfect
      if (windowWidth > currentWidth * 1.1 || windowHeight > currentHeight * 1.1) {
        return 2; // Likely multiple screens
      }
      
      // Check screen.isExtended if available (non-standard, some browsers)
      if ((window.screen as any).isExtended !== undefined) {
        return (window.screen as any).isExtended ? 2 : 1;
      }
      
      // Default: assume single screen (conservative approach)
      return 1;
    } catch (error) {
      console.error("[AssessmentTaker] Error detecting screen count:", error);
      return 1; // Default to single screen on error
    }
  };

  // Check browser compatibility on mount
  useEffect(() => {
    const isSupported = detectBrowser();
    setIsUnsupportedBrowser(!isSupported);
  }, []);

  // Fetch assessment by public URL
  const { data: assessmentData, isLoading, error } = useQuery<Assessment & { blocks: Block[] }>({
    queryKey: ["assessment", publicUrl],
    queryFn: async () => {
      const res = await fetch(`/api/assessment/${publicUrl}`);
      if (!res.ok) {
        if (res.status === 404) throw new Error("Assessment not found");
        if (res.status === 403) throw new Error("Assessment is not published");
        throw new Error("Failed to load assessment");
      }
      return res.json();
    },
  });

  // Fetch platform settings for default video resolution
  const { data: platformSettings } = useQuery<{ videoRecordingResolution?: "480p" | "720p" | "1080p" }>({
    queryKey: ["platform-settings"],
    queryFn: async () => {
      const token = localStorage.getItem("token");
      if (!token) return { videoRecordingResolution: "480p" }; // Default if not authenticated
      const res = await fetch("/api/admin/platform-settings", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return { videoRecordingResolution: "480p" }; // Default on error
      return res.json();
    },
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  // Helper function to convert blob to base64 data URL
  const blobToDataURL = (blob: Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };

  // Submit assessment mutation
  const [creditsDeducted, setCreditsDeducted] = useState<number | null>(null);

  const submitAssessment = useMutation({
    mutationFn: async () => {
      if (!assessmentData) throw new Error("Assessment not loaded");
      
      console.log("[AssessmentTaker] Preparing submission with responses:", responses);
      
      // Prepare responses for submission
      const responsePromises = assessmentData.blocks.map(async (block) => {
        const response = responses[block.id || ''];
        if (!response) {
          console.log(`[AssessmentTaker] No response for block ${block.id} (${block.type})`);
          return null;
        }

        let responseData: any = {};
        
        if (block.type === "multiple_choice") {
          responseData.selectedOptionId = response;
        } else if (block.type === "multi_select") {
          responseData.selectedOptionIds = Array.isArray(response) ? response : [];
        } else if (block.type === "audio_response" || block.type === "video_response") {
          // Convert blob to base64 data URL for JSON serialization
          if (response.blob) {
            try {
              const dataUrl = await blobToDataURL(response.blob);
              responseData.mediaDataUrl = dataUrl; // Store as base64 data URL
              responseData.mediaType = block.type === "audio_response" ? "audio" : "video";
              if (response.metadata?.durationSec) {
                responseData.duration = response.metadata.durationSec;
              }
            } catch (error) {
              console.error(`[AssessmentTaker] Failed to convert blob for block ${block.id}:`, error);
              // Fallback: try to use URL if available
              if (response.url) {
                responseData.mediaUrl = response.url;
                responseData.mediaType = block.type === "audio_response" ? "audio" : "video";
              }
            }
          } else if (response.url) {
            // Fallback to URL if blob not available
            responseData.mediaUrl = response.url;
            responseData.mediaType = block.type === "audio_response" ? "audio" : "video";
            if (response.metadata?.durationSec) {
              responseData.duration = response.metadata.durationSec;
            }
          }
        } else if (block.type === "free_text") {
          responseData.text = response;
        } else if (block.type === "coding_block") {
          responseData.code = response;
        } else if (block.type === "latex_block") {
          responseData.latex = response;
        } else if (block.type === "comparison_block") {
          // For comparison blocks, the response is already in the correct format
          responseData.comparisonResponses = (response as any)?.comparisonResponses || [];
        }

        return {
          blockId: block.id,
          responseData,
          score: null, // Will be calculated server-side for auto-graded questions
          maxScore: block.config?.points || null,
        };
      });

      const responseData = (await Promise.all(responsePromises)).filter(Boolean);
      
      console.log(`[AssessmentTaker] Submitting ${responseData.length} responses`);

      // Collect system information
      const systemInfo = await collectSystemInfo();
      console.log("[AssessmentTaker] System info collected:", systemInfo);

      // Prepare integrity violations including proctoring
      const hasViolations = integrityViolations.copyAttempts > 0 || integrityViolations.pasteAttempts.length > 0;
      const hasProctoringViolations = proctoringViolations.lookAway.length > 0 || proctoringViolations.multipleFaces.length > 0;
      
      // Include screenshots in submission
      const submissionData: any = {
        email,
        firstName,
        lastName,
        responses: responseData,
        systemInfo,
        integrityViolations: {
          ...integrityViolations,
          proctoring: proctoringViolations,
          fullScreenExits: fullScreenViolations,
          multipleScreens: multipleScreenViolations,
        },
        faceEmbedding,
        countdownScreenshot,
        oneMinuteScreenshot,
        twoMinuteScreenshot,
        photoIdScreenshot,
      };
      const hasFullScreenViolations = fullScreenViolations.length > 0;
      const hasMultipleScreenViolations = multipleScreenViolations.length > 0;
      
      const integrityViolationsData: any = {};
      if (hasViolations) {
        integrityViolationsData.copyAttempts = integrityViolations.copyAttempts;
        integrityViolationsData.pasteAttempts = integrityViolations.pasteAttempts;
      }
      if (hasProctoringViolations) {
        integrityViolationsData.proctoring = proctoringViolations;
      }
      if (hasFullScreenViolations) {
        integrityViolationsData.fullScreenExits = fullScreenViolations;
      }
      if (hasMultipleScreenViolations) {
        integrityViolationsData.multipleScreens = multipleScreenViolations;
      }

      const res = await fetch(`/api/assessment/${publicUrl}/submit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: email || null,
          firstName: firstName || null,
          lastName: lastName || null,
          name: firstName && lastName ? `${firstName} ${lastName}` : firstName || lastName || null, // Legacy field
          responses: responseData,
          integrityViolations: (hasViolations || hasProctoringViolations || hasFullScreenViolations || hasMultipleScreenViolations) ? integrityViolationsData : undefined,
          systemInfo,
          faceEmbedding: faceEmbedding || undefined,
          countdownScreenshot: countdownScreenshot || null,
          oneMinuteScreenshot: oneMinuteScreenshot || null,
          twoMinuteScreenshot: twoMinuteScreenshot || null,
          photoIdScreenshot: photoIdScreenshot || null,
        }),
      });
      
      console.log("[AssessmentTaker] Submission sent with screenshots:", {
        hasCountdown: !!countdownScreenshot,
        hasOneMinute: !!oneMinuteScreenshot,
        hasTwoMinute: !!twoMinuteScreenshot,
        hasPhotoId: !!photoIdScreenshot,
        firstName,
        lastName,
      });

      if (!res.ok) {
        let errorMessage = `Failed to submit assessment (HTTP ${res.status})`;
        try {
          const errorData = await res.json();
          console.error("[AssessmentTaker] Submission error response:", errorData);
          errorMessage = errorData.error || errorData.details?.message || errorData.message || errorMessage;
          if (errorData.details && typeof errorData.details === 'object') {
            console.error("[AssessmentTaker] Error details:", errorData.details);
          }
        } catch (parseError) {
          console.error("[AssessmentTaker] Failed to parse error response:", parseError);
          const errorText = await res.text().catch(() => "");
          if (errorText) {
            console.error("[AssessmentTaker] Raw error response:", errorText);
            errorMessage = errorText || errorMessage;
          }
        }
        throw new Error(errorMessage);
      }

      const result = await res.json();
      console.log("[AssessmentTaker] Submission successful:", result);
      return result;
    },
    onSuccess: (result) => {
      setSubmitted(true);
      if (result.creditsDeducted) {
        setCreditsDeducted(result.creditsDeducted);
        console.log(`[AssessmentTaker] ${result.creditsDeducted} credits deducted`);
      }
    },
    onError: (error) => {
      console.error("[AssessmentTaker] Submission failed:", error);
      // Check if it's a credit error (402)
      if (error instanceof Error && error.message.includes("Insufficient credits")) {
        alert(`Cannot submit assessment: ${error.message}\n\nPlease contact your administrator to add more credits.`);
      } else {
        alert(`Failed to submit assessment: ${error instanceof Error ? error.message : "Unknown error"}`);
      }
    },
  });

  const blocks = assessmentData?.blocks || [];
  const currentBlock = blocks[currentBlockIndex];

  // Group blocks by groupId for stacked display
  const getGroupedBlocks = (index: number): Block[] => {
    const block = blocks[index];
    if (!block || !block.groupId) {
      return [block];
    }
    return blocks.filter(b => b.groupId === block.groupId);
  };

  const currentBlockGroup = getGroupedBlocks(currentBlockIndex);

  // Calculate navigation
  const getNextBlockIndex = (currentIdx: number): number => {
    if (currentIdx >= blocks.length - 1) return currentIdx;
    const current = blocks[currentIdx];
    if (current.groupId) {
      const groupBlocks = blocks.filter(b => b.groupId === current.groupId);
      const lastInGroup = groupBlocks[groupBlocks.length - 1];
      const lastIndex = blocks.findIndex(b => b.id === lastInGroup.id);
      return lastIndex + 1 < blocks.length ? lastIndex + 1 : currentIdx;
    }
    return currentIdx + 1;
  };

  const getPreviousBlockIndex = (currentIdx: number): number => {
    if (currentIdx <= 0) return 0;
    const current = blocks[currentIdx];
    if (current.groupId) {
      const groupBlocks = blocks.filter(b => b.groupId === current.groupId);
      const firstInGroup = groupBlocks[0];
      const firstIndex = blocks.findIndex(b => b.id === firstInGroup.id);
      return firstIndex > 0 ? firstIndex - 1 : 0;
    }
    return currentIdx - 1;
  };

  const isFirstBlock = currentBlockIndex === 0;
  const isLastBlock = getNextBlockIndex(currentBlockIndex) === currentBlockIndex;
  
  // Check if previous block has expired
  const prevBlockIndex = !isFirstBlock ? getPreviousBlockIndex(currentBlockIndex) : -1;
  const prevBlock = prevBlockIndex >= 0 ? blocks[prevBlockIndex] : null;
  const isPreviousBlockExpired = prevBlock?.id ? expiredBlocks.has(prevBlock.id) : false;

  // Timer for blocks with time limits
  useEffect(() => {
    if (currentBlock?.timeLimitSeconds && !showStartScreen) {
      setTimeRemaining(prev => ({
        ...prev,
        [currentBlock.id || '']: currentBlock.timeLimitSeconds!
      }));

      const timer = setInterval(() => {
        setTimeRemaining(prev => {
          const remaining = (prev[currentBlock.id || ''] || currentBlock.timeLimitSeconds!) - 1;
          if (remaining <= 0) {
            clearInterval(timer);
            // Mark this block as expired
            if (currentBlock.id) {
              setExpiredBlocks(prev => new Set(prev).add(currentBlock.id!));
            }
            const nextIdx = getNextBlockIndex(currentBlockIndex);
            const isLast = nextIdx === currentBlockIndex;
            setTimeUpIsLastBlock(isLast);
            setShowTimeUpModal(true);
            return { ...prev, [currentBlock.id || '']: 0 };
          }
          return { ...prev, [currentBlock.id || '']: remaining };
        });
      }, 1000);

      return () => clearInterval(timer);
    }
  }, [currentBlockIndex, currentBlock, showStartScreen]);

  const handleNext = () => {
    if (!isLastBlock) {
      const nextIdx = getNextBlockIndex(currentBlockIndex);
      setCurrentBlockIndex(nextIdx);
    }
  };

  const handlePrevious = () => {
    if (!isFirstBlock) {
      const prevIdx = getPreviousBlockIndex(currentBlockIndex);
      const prevBlock = blocks[prevIdx];
      // Prevent going back to expired blocks
      if (prevBlock?.id && expiredBlocks.has(prevBlock.id)) {
        alert(t("assessment.cannotGoBack"));
        return;
      }
      setCurrentBlockIndex(prevIdx);
    }
  };

  const updateResponse = (blockId: string, value: any) => {
    // Prevent updating responses for expired blocks
    if (expiredBlocks.has(blockId)) {
      console.warn("Attempted to update response for expired block:", blockId);
      return;
    }
    setResponses(prev => ({ ...prev, [blockId]: value }));
  };

  // Handle copy/paste prevention
  const handleCopyPrevention = (block: Block, e: ClipboardEvent) => {
    if (block.config?.preventCopyPaste) {
      e.preventDefault();
      e.clipboardData?.setData('text/plain', '');
      
      setIntegrityViolations(prev => ({
        ...prev,
        copyAttempts: prev.copyAttempts + 1,
      }));
      
      setViolationNotification("Copying is not allowed for this question.");
      setTimeout(() => setViolationNotification(null), 3000);
    }
  };

  const handlePastePrevention = async (block: Block, e: ClipboardEvent) => {
    if (block.config?.preventCopyPaste) {
      e.preventDefault();
      
      const pastedContent = e.clipboardData?.getData('text/plain') || '';
      
      setIntegrityViolations(prev => ({
        ...prev,
        pasteAttempts: [
          ...prev.pasteAttempts,
          {
            blockId: block.id || '',
            timestamp: new Date().toISOString(),
            attemptedContent: pastedContent,
          },
        ],
      }));
      
      setViolationNotification("Pasting is not allowed for this question.");
      setTimeout(() => setViolationNotification(null), 3000);
    }
  };

  // Set up copy/paste prevention for current block
  useEffect(() => {
    if (!currentBlock || showStartScreen) return;
    
    const block = currentBlock;
    if (!block.config?.preventCopyPaste) return;

    const handleCopy = (e: ClipboardEvent) => handleCopyPrevention(block, e);
    const handlePaste = (e: ClipboardEvent) => handlePastePrevention(block, e);
    const handleCut = (e: ClipboardEvent) => {
      // Treat cut as copy
      handleCopyPrevention(block, e);
    };

    document.addEventListener('copy', handleCopy);
    document.addEventListener('paste', handlePaste);
    document.addEventListener('cut', handleCut);

    return () => {
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('paste', handlePaste);
      document.removeEventListener('cut', handleCut);
    };
  }, [currentBlock, showStartScreen]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const canProceed = () => {
    if (!currentBlock) return false;
    if (!currentBlock.required) return true;
    return responses[currentBlock.id || ''] !== undefined && responses[currentBlock.id || ''] !== null && responses[currentBlock.id || ''] !== '';
  };

  // Request full screen
  const requestFullScreen = async () => {
    try {
      const element = document.documentElement;
      if (element.requestFullscreen) {
        await element.requestFullscreen();
      } else if ((element as any).webkitRequestFullscreen) {
        await (element as any).webkitRequestFullscreen();
      } else if ((element as any).mozRequestFullScreen) {
        await (element as any).mozRequestFullScreen();
      } else if ((element as any).msRequestFullscreen) {
        await (element as any).msRequestFullscreen();
      }
    } catch (error) {
      console.error("[AssessmentTaker] Failed to request full screen:", error);
    }
  };

  // Check if full screen is active
  const isFullScreen = () => {
    return !!(
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement ||
      (document as any).mozFullScreenElement ||
      (document as any).msFullscreenElement
    );
  };

  // Handle full screen violations
  const handleFullScreenViolation = (reason: string) => {
    const violation = {
      timestamp: new Date().toISOString(),
      reason,
    };
    setFullScreenViolations(prev => [...prev, violation]);
    setShowFullScreenViolationModal(true);
  };

  // Monitor full screen and visibility changes
  useEffect(() => {
    if (!assessmentData?.settings?.requireFullScreen || showStartScreen || showConsentScreen || submitted) {
      return;
    }

    // Full screen change handler
    const handleFullScreenChange = () => {
      if (!isFullScreen()) {
        handleFullScreenViolation("exit");
      }
    };

    // Visibility change handler (alt-tab detection)
    const handleVisibilityChange = () => {
      if (document.hidden && isFullScreen()) {
        handleFullScreenViolation("visibility");
      }
    };

    // Window blur handler (switching apps)
    const handleBlur = () => {
      if (isFullScreen()) {
        handleFullScreenViolation("blur");
      }
    };

    // Add event listeners
    document.addEventListener("fullscreenchange", handleFullScreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullScreenChange);
    document.addEventListener("mozfullscreenchange", handleFullScreenChange);
    document.addEventListener("MSFullscreenChange", handleFullScreenChange);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleBlur);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullScreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullScreenChange);
      document.removeEventListener("mozfullscreenchange", handleFullScreenChange);
      document.removeEventListener("MSFullscreenChange", handleFullScreenChange);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleBlur);
    };
  }, [assessmentData?.settings?.requireFullScreen, showStartScreen, showConsentScreen, submitted]);

  // Request full screen when consent is given and assessment starts
  useEffect(() => {
    if (consentGiven && !showStartScreen && !showConsentScreen && !submitted && assessmentData?.settings?.requireFullScreen === true) {
      // Small delay to ensure UI is ready
      setTimeout(() => {
        requestFullScreen();
      }, 500);
    }
  }, [consentGiven, showStartScreen, showConsentScreen, submitted, assessmentData?.settings?.requireFullScreen]);

  // Photo ID camera setup
  useEffect(() => {
    if (showPhotoIdCapture) {
      // Start camera for Photo ID capture
      navigator.mediaDevices
        .getUserMedia({
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        })
        .then((stream) => {
          if (photoIdVideoRef.current) {
            photoIdVideoRef.current.srcObject = stream;
            photoIdStreamRef.current = stream;
            setPhotoIdCameraReady(true);
          }
        })
        .catch((err) => {
          console.error("Error accessing camera for Photo ID:", err);
        });

      return () => {
        if (photoIdStreamRef.current) {
          photoIdStreamRef.current.getTracks().forEach((track) => track.stop());
          photoIdStreamRef.current = null;
        }
        setPhotoIdCameraReady(false);
      };
    }
  }, [showPhotoIdCapture]);

  // Photo ID capture function (must be defined before conditional returns)
  const capturePhotoId = () => {
    if (!photoIdVideoRef.current) return;

    try {
      const captureCanvas = document.createElement("canvas");
      const videoWidth = photoIdVideoRef.current.videoWidth || 1280;
      const videoHeight = photoIdVideoRef.current.videoHeight || 720;

      // Calculate dimensions (max 640p - maintain aspect ratio)
      const maxWidth = 640;
      const maxHeight = 640;
      let width = videoWidth;
      let height = videoHeight;

      if (width > maxWidth || height > maxHeight) {
        const aspectRatio = width / height;
        if (width > height) {
          width = maxWidth;
          height = Math.round(maxWidth / aspectRatio);
        } else {
          height = maxHeight;
          width = Math.round(maxHeight * aspectRatio);
        }
      }

      captureCanvas.width = width;
      captureCanvas.height = height;
      const ctx = captureCanvas.getContext("2d");

      if (ctx) {
        ctx.drawImage(photoIdVideoRef.current, 0, 0, width, height);
        const screenshot = captureCanvas.toDataURL("image/jpeg", 0.85);
        setPhotoIdScreenshot(screenshot);
        setShowPhotoIdCapture(false);
        
        // Stop camera
        if (photoIdStreamRef.current) {
          photoIdStreamRef.current.getTracks().forEach((track) => track.stop());
          photoIdStreamRef.current = null;
        }
        setPhotoIdCameraReady(false);
        
        // Proceed to consent screen if proctoring is enabled, otherwise start assessment
        if (assessmentData?.settings?.enableProctoring === true) {
          setShowConsentScreen(true);
        } else {
          setConsentGiven(true);
          if (assessmentData?.settings?.requireFullScreen === true) {
            setTimeout(() => {
              requestFullScreen();
            }, 500);
          }
        }
      }
    } catch (error) {
      console.error("Error capturing Photo ID:", error);
    }
  };

  // Track first block start time and capture 1-minute and 2-minute screenshots
  useEffect(() => {
    if (consentGiven && !showStartScreen && !showConsentScreen && currentBlockIndex === 0 && !firstBlockStartTime) {
      // First block just started
      const startTime = Date.now();
      setFirstBlockStartTime(startTime);
      
      // Helper function to capture screenshot from proctoring camera
      const captureScreenshot = (label: string, setScreenshot: (s: string) => void, retries = 30) => {
        console.log(`[AssessmentTaker] Attempting ${label} screenshot capture (retries left: ${retries})`);
        
        const video = proctoringVideoRef.current;
        if (!video) {
          if (retries > 0) {
            console.log(`[AssessmentTaker] Video ref not available for ${label}, retrying... (${retries} retries left)`);
            setTimeout(() => captureScreenshot(label, setScreenshot, retries - 1), 500);
            return;
          } else {
            console.warn(`[AssessmentTaker] ❌ Failed to capture ${label} screenshot - video ref not available`);
            return;
          }
        }

        const readyState = video.readyState;
        const videoWidth = video.videoWidth;
        const videoHeight = video.videoHeight;

        if (readyState < 2) {
          if (retries > 0) {
            console.log(`[AssessmentTaker] Video not ready for ${label} (readyState: ${readyState}), retrying... (${retries} retries left)`);
            setTimeout(() => captureScreenshot(label, setScreenshot, retries - 1), 500);
            return;
          } else {
            console.warn(`[AssessmentTaker] ❌ Failed to capture ${label} screenshot - video not ready (readyState: ${readyState})`);
            return;
          }
        }

        if (videoWidth === 0 || videoHeight === 0) {
          if (retries > 0) {
            console.log(`[AssessmentTaker] Video dimensions not ready for ${label} (${videoWidth}x${videoHeight}), retrying... (${retries} retries left)`);
            setTimeout(() => captureScreenshot(label, setScreenshot, retries - 1), 500);
            return;
          } else {
            console.warn(`[AssessmentTaker] ❌ Failed to capture ${label} screenshot - invalid video dimensions (${videoWidth}x${videoHeight})`);
            return;
          }
        }

        try {
          const captureCanvas = document.createElement("canvas");
          
          // Calculate dimensions (max 640p - maintain aspect ratio)
          const maxWidth = 640;
          const maxHeight = 640;
          let width = videoWidth;
          let height = videoHeight;

          if (width > maxWidth || height > maxHeight) {
            const aspectRatio = width / height;
            if (width > height) {
              width = maxWidth;
              height = Math.round(maxWidth / aspectRatio);
            } else {
              height = maxHeight;
              width = Math.round(maxHeight * aspectRatio);
            }
          }

          captureCanvas.width = width;
          captureCanvas.height = height;
          const ctx = captureCanvas.getContext("2d");

          if (!ctx) {
            if (retries > 0) {
              console.warn(`[AssessmentTaker] Failed to get canvas context for ${label}, retrying... (${retries} retries left)`);
              setTimeout(() => captureScreenshot(label, setScreenshot, retries - 1), 500);
              return;
            } else {
              console.error(`[AssessmentTaker] ❌ Failed to capture ${label} screenshot - canvas context creation failed`);
              return;
            }
          }

          // Draw video frame directly (no mesh overlay)
          ctx.drawImage(video, 0, 0, width, height);
          const screenshot = captureCanvas.toDataURL("image/jpeg", 0.85);
          
          if (screenshot && screenshot.length > 0) {
            setScreenshot(screenshot);
            console.log(`[AssessmentTaker] ✅ ${label} screenshot captured successfully`, {
              width,
              height,
              screenshotLength: screenshot.length,
              readyState,
              videoWidth,
              videoHeight
            });
          } else {
            if (retries > 0) {
              console.warn(`[AssessmentTaker] Screenshot data empty for ${label}, retrying... (${retries} retries left)`);
              setTimeout(() => captureScreenshot(label, setScreenshot, retries - 1), 500);
            } else {
              console.error(`[AssessmentTaker] ❌ Failed to capture ${label} screenshot - empty screenshot data`);
            }
          }
        } catch (error) {
          console.error(`[AssessmentTaker] Error capturing ${label} screenshot:`, error);
          if (retries > 0) {
            console.log(`[AssessmentTaker] Retrying ${label} after error (${retries} retries left)`);
            setTimeout(() => captureScreenshot(label, setScreenshot, retries - 1), 500);
          } else {
            console.error(`[AssessmentTaker] ❌ Failed to capture ${label} screenshot after all retries`);
          }
        }
      };
      
      // Wait for video to be ready before setting timers
      let oneMinuteTimer: NodeJS.Timeout | null = null;
      let twoMinuteTimer: NodeJS.Timeout | null = null;
      const maxWaitTime = 30000; // 30 seconds max wait
      const startWaitTime = Date.now();
      
      const checkVideoAndSetTimers = () => {
        if (proctoringVideoRef.current && proctoringVideoRef.current.readyState >= 2) {
          // Video is ready, set up timers
          console.log("[AssessmentTaker] Video is ready, setting up screenshot timers");
          
          // Set timer to capture screenshot 1 minute after first block starts
          console.log("[AssessmentTaker] Setting 1-minute screenshot timer");
          oneMinuteTimer = setTimeout(() => {
            console.log("[AssessmentTaker] 1-minute timer fired. Video ref:", {
              hasRef: !!proctoringVideoRef.current,
              readyState: proctoringVideoRef.current?.readyState,
              videoWidth: proctoringVideoRef.current?.videoWidth,
              videoHeight: proctoringVideoRef.current?.videoHeight,
            });
            captureScreenshot("1-minute", setOneMinuteScreenshot);
          }, 60 * 1000); // 1 minute
          
          // Set timer to capture screenshot 2 minutes after first block starts
          console.log("[AssessmentTaker] Setting 2-minute screenshot timer");
          twoMinuteTimer = setTimeout(() => {
            console.log("[AssessmentTaker] 2-minute timer fired. Video ref:", {
              hasRef: !!proctoringVideoRef.current,
              readyState: proctoringVideoRef.current?.readyState,
              videoWidth: proctoringVideoRef.current?.videoWidth,
              videoHeight: proctoringVideoRef.current?.videoHeight,
            });
            captureScreenshot("2-minute", setTwoMinuteScreenshot);
          }, 2 * 60 * 1000); // 2 minutes
        } else if (Date.now() - startWaitTime < maxWaitTime) {
          // Video not ready yet, check again in 500ms
          setTimeout(checkVideoAndSetTimers, 500);
        } else {
          // Timeout waiting for video - set up timers anyway (they'll retry when they fire)
          console.warn("[AssessmentTaker] Timeout waiting for video to be ready, setting up timers anyway");
          
          oneMinuteTimer = setTimeout(() => {
            captureScreenshot("1-minute", setOneMinuteScreenshot);
          }, 60 * 1000);
          
          twoMinuteTimer = setTimeout(() => {
            captureScreenshot("2-minute", setTwoMinuteScreenshot);
          }, 2 * 60 * 1000);
        }
      };
      
      // Start checking for video
      checkVideoAndSetTimers();

      return () => {
        if (oneMinuteTimer) clearTimeout(oneMinuteTimer);
        if (twoMinuteTimer) clearTimeout(twoMinuteTimer);
      };
    }
  }, [consentGiven, showStartScreen, showConsentScreen, currentBlockIndex, firstBlockStartTime]);

  // Helper function to create a seeded random number generator for consistent randomization
  const seededRandom = (seed: string) => {
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      const char = seed.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32bit integer
    }
    let value = hash;
    return () => {
      value = ((value * 9301) + 49297) % 233280;
      return value / 233280;
    };
  };

  // Store randomized options per block to prevent re-shuffling on every render
  const randomizedOptionsRef = useRef<Record<string, Array<{ id: string; label: string; value: string; correct?: boolean }>>>({});

  const getRandomizedOptions = (block: Block, options: Array<{ id: string; label: string; value: string; correct?: boolean }>) => {
    const shouldRandomize = block.config?.randomizeOptions !== false;
    if (!shouldRandomize || !options.length) {
      return options;
    }
    
    // Create a stable key based on block ID and option IDs
    const optionsKey = `${block.id}-${options.map(o => o.id).join(',')}`;
    
    // Return cached randomized options if they exist
    if (randomizedOptionsRef.current[optionsKey]) {
      return randomizedOptionsRef.current[optionsKey];
    }
    
    // Generate new randomized order using seeded random based on block ID
    const random = seededRandom(block.id || '');
    const randomized = [...options].sort(() => random() - 0.5);
    
    // Cache the randomized order
    randomizedOptionsRef.current[optionsKey] = randomized;
    
    return randomized;
  };

  const renderBlockContent = (block: Block) => {
    // NOTE: suggestedResponseCode, suggestedResponseText, and suggestedResponseLatex
    // are for AI grading only and should NEVER be displayed to test takers
    return (
      <div className="space-y-4">
        {/* Multiple Choice */}
        {block.type === "multiple_choice" && (
          <div 
            className="space-y-3"
            onCopy={(e) => {
              if (block.config?.preventCopyPaste) {
                e.preventDefault();
                handleCopyPrevention(block, e.nativeEvent as ClipboardEvent);
              }
            }}
            onPaste={(e) => {
              if (block.config?.preventCopyPaste) {
                e.preventDefault();
                handlePastePrevention(block, e.nativeEvent as ClipboardEvent);
              }
            }}
            onCut={(e) => {
              if (block.config?.preventCopyPaste) {
                e.preventDefault();
                handleCopyPrevention(block, e.nativeEvent as ClipboardEvent);
              }
            }}
          >
            {(() => {
              const options = block.config?.options || [];
              const displayOptions = getRandomizedOptions(block, options);
              
              return displayOptions.map((option, index) => (
              <label
                key={index}
                className="flex items-center gap-3 p-4 border border-gray-300 rounded-lg hover:border-blue-400 hover:bg-blue-50 cursor-pointer transition-colors"
              >
                <input
                  type="radio"
                  name={`block-${block.id}`}
                  value={option.value}
                  checked={responses[block.id || ''] === option.value}
                  onChange={() => updateResponse(block.id || '', option.value)}
                  className="w-4 h-4 text-blue-600"
                />
                <span className="flex-1">{option.label}</span>
              </label>
              ));
            })()}
          </div>
        )}

        {/* Multi-Select */}
        {block.type === "multi_select" && (
          <div 
            className="space-y-3"
            onCopy={(e) => {
              if (block.config?.preventCopyPaste) {
                e.preventDefault();
                handleCopyPrevention(block, e.nativeEvent as ClipboardEvent);
              }
            }}
            onPaste={(e) => {
              if (block.config?.preventCopyPaste) {
                e.preventDefault();
                handlePastePrevention(block, e.nativeEvent as ClipboardEvent);
              }
            }}
            onCut={(e) => {
              if (block.config?.preventCopyPaste) {
                e.preventDefault();
                handleCopyPrevention(block, e.nativeEvent as ClipboardEvent);
              }
            }}
          >
            {(() => {
              // Randomize options if enabled (default: true)
              const shouldRandomize = block.config?.randomizeOptions !== false;
              const options = block.config?.options || [];
              const displayOptions = shouldRandomize 
                ? [...options].sort(() => Math.random() - 0.5)
                : options;
              
              return displayOptions.map((option, index) => (
                <label
                  key={option.id || index}
                  className="flex items-center gap-3 p-4 border border-gray-300 rounded-lg hover:border-blue-400 hover:bg-blue-50 cursor-pointer transition-colors"
                >
                  <input
                    type="checkbox"
                    checked={(responses[block.id || ''] || []).includes(option.value)}
                    onChange={(e) => {
                      const current = responses[block.id || ''] || [];
                      const updated = e.target.checked
                        ? [...current, option.value]
                        : current.filter((v: string) => v !== option.value);
                      updateResponse(block.id || '', updated);
                    }}
                    className="w-4 h-4 text-blue-600"
                  />
                <span className="flex-1">{option.label}</span>
              </label>
              ));
            })()}
          </div>
        )}

        {/* Free Text */}
        {block.type === "free_text" && (
          <textarea
            value={responses[block.id || ''] || ''}
            onChange={(e) => updateResponse(block.id || '', e.target.value)}
            onCopy={(e) => {
              if (block.config?.preventCopyPaste) {
                e.preventDefault();
                handleCopyPrevention(block, e.nativeEvent as ClipboardEvent);
              }
            }}
            onPaste={(e) => {
              if (block.config?.preventCopyPaste) {
                e.preventDefault();
                handlePastePrevention(block, e.nativeEvent as ClipboardEvent);
              }
            }}
            onCut={(e) => {
              if (block.config?.preventCopyPaste) {
                e.preventDefault();
                handleCopyPrevention(block, e.nativeEvent as ClipboardEvent);
              }
            }}
            placeholder="Enter your response..."
            rows={6}
            maxLength={block.config?.maxLength}
            minLength={block.config?.minLength}
            className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          />
        )}

        {/* Coding Block */}
        {block.type === "coding_block" && (
          <div className="space-y-4">
            {block.config?.example && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <p className="text-sm font-medium text-blue-900 mb-2">Example Code:</p>
                <pre className="text-xs text-blue-800 font-mono whitespace-pre-wrap overflow-x-auto">
                  {block.config.example}
                </pre>
              </div>
            )}
            <CodingBlock
              value={responses[block.id || ''] || ''}
              onChange={(value) => updateResponse(block.id || '', value)}
              language={block.config?.language || "javascript"}
              theme={block.config?.theme || "monokai"}
              fontSize={block.config?.fontSize || 14}
              showLineNumbers={block.config?.showLineNumbers !== false}
              readOnly={block.config?.readOnly || false}
              wrap={block.config?.wrap || false}
              height="400px"
              onCopy={block.config?.preventCopyPaste ? (e) => handleCopyPrevention(block, e) : undefined}
              onPaste={block.config?.preventCopyPaste ? (e) => handlePastePrevention(block, e) : undefined}
              onCut={block.config?.preventCopyPaste ? (e) => handleCopyPrevention(block, e) : undefined}
            />
          </div>
        )}

        {/* LaTeX Block */}
        {block.type === "latex_block" && (
          <div className="space-y-4">
            {block.config?.latexExample && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <p className="text-sm font-medium text-blue-900 mb-2">Example LaTeX:</p>
                <div className="text-sm text-blue-800 font-mono mb-2">{block.config.latexExample}</div>
                <div className="text-xs text-blue-700 italic mb-2">Preview:</div>
                <div className="p-3 bg-white rounded border border-blue-200">
                  <LaTeXExamplePreview latex={block.config.latexExample} displayMode={block.config?.displayMode || false} />
                </div>
              </div>
            )}
            <LaTeXBlock
              value={responses[block.id || ''] || ''}
              onChange={(value) => updateResponse(block.id || '', value)}
              displayMode={block.config?.displayMode || false}
              height="300px"
              onCopy={block.config?.preventCopyPaste ? (e) => handleCopyPrevention(block, e) : undefined}
              onPaste={block.config?.preventCopyPaste ? (e) => handlePastePrevention(block, e) : undefined}
              onCut={block.config?.preventCopyPaste ? (e) => handleCopyPrevention(block, e) : undefined}
            />
          </div>
        )}

        {/* Audio Response */}
        {block.type === "audio_response" && (
          <div>
            {block.config?.scriptPdfUrl && (
              <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                <p className="text-sm text-blue-800 mb-2 block">
                  📄 Script Available
                </p>
                <a
                  href={block.config.scriptPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm text-blue-600 hover:text-blue-700 underline"
                >
                  Open PDF script
                </a>
              </div>
            )}
            <AudioRecorder
              onRecordingComplete={(recording: AudioRecording) => {
                const url = URL.createObjectURL(recording.blob);
                updateResponse(block.id || '', { 
                  blob: recording.blob, 
                  url,
                  metadata: recording.metadata 
                });
              }}
              maxDurationSeconds={block.config?.maxDurationSeconds}
              minDurationSeconds={block.config?.minDurationSeconds}
            />
          </div>
        )}

        {/* Video Response */}
        {block.type === "video_response" && (
          <VideoRecorder
            key={block.id} // Force new instance for each block
            onRecordingComplete={(blob) => {
              const url = URL.createObjectURL(blob);
              updateResponse(block.id || '', { blob, url });
            }}
            maxDurationSeconds={block.config?.maxDurationSeconds}
            minDurationSeconds={block.config?.minDurationSeconds}
            resolution={(block.config?.videoResolution as "480p" | "720p" | "1080p") || platformSettings?.videoRecordingResolution || "480p"}
          />
        )}
      </div>
    );
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-600">Loading assessment...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-lg p-6 max-w-md w-full">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-gray-900 mb-2 text-center">Error</h2>
          <p className="text-gray-600 text-center">
            {error instanceof Error ? error.message : "Failed to load assessment"}
          </p>
        </div>
      </div>
    );
  }

  if (!assessmentData) {
    return null;
  }

  if (submitted) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-lg p-8 max-w-md w-full text-center">
          <CheckCircle className="w-16 h-16 text-green-500 mx-auto mb-4" />
          <h2 className="text-2xl font-semibold text-gray-900 mb-2">Thank You!</h2>
          <p className="text-gray-600 mb-4">
            {t("assessment.submissionSuccess")}
          </p>
          {creditsDeducted !== null && (
            <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
              <p className="text-sm text-blue-800">
                <strong>{creditsDeducted}</strong> credit{creditsDeducted !== 1 ? "s" : ""} deducted from your account.
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Show liveness check if enabled
  if (showLivenessCheck && assessmentData?.settings?.enableLivenessCheck === true) {
    const maxAttempts = assessmentData.settings.livenessMaxAttempts || 5;
    const passThreshold = assessmentData.settings.livenessPassThreshold || 0.6;
    
    return (
      <LivenessCheck
        onComplete={(result) => {
          setFaceEmbedding(result.faceEmbedding);
          setLivenessAttempts(0);
          setShowLivenessCheck(false);
          // Show Photo ID capture screen after liveness check
          setShowPhotoIdCapture(true);
        }}
        onCancel={() => {
          setShowLivenessCheck(false);
          setShowStartScreen(true);
        }}
        maxAttempts={maxAttempts}
        attemptNumber={livenessAttempts + 1}
        passThreshold={passThreshold}
        publicUrl={publicUrl}
        onCountdownScreenshot={(screenshot) => {
          setCountdownScreenshot(screenshot);
        }}
      />
    );
  }

  // Photo ID capture screen
  if (showPhotoIdCapture) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-xl p-8 max-w-2xl w-full">
          <div className="text-center mb-6">
            <h2 className="text-2xl font-bold text-gray-900 mb-2">Photo ID Verification</h2>
            <p className="text-gray-600">
              Please hold your Photo ID clearly in front of the camera
            </p>
          </div>

          <div className="mb-6">
            <div className="relative bg-black rounded-lg overflow-hidden mb-4" style={{ aspectRatio: "16/9" }}>
              <video
                ref={photoIdVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
                style={{ transform: "scaleX(-1)" }}
              />
              {!photoIdCameraReady && (
                <div className="absolute inset-0 flex items-center justify-center bg-gray-900 text-white">
                  <div className="text-center">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-white mx-auto mb-4"></div>
                    <p>Loading camera...</p>
                  </div>
                </div>
              )}
            </div>
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <p className="text-sm text-blue-800">
                <strong>Instructions:</strong> Make sure your Photo ID is clearly visible, well-lit, and all text is readable.
              </p>
            </div>
          </div>

          <div className="flex gap-3">
            <button
              onClick={() => {
                setShowPhotoIdCapture(false);
                setShowLivenessCheck(true);
              }}
              className="flex-1 px-6 py-3 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 font-medium"
            >
              Back
            </button>
            <button
              onClick={capturePhotoId}
              disabled={!photoIdCameraReady}
              className="flex-1 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              Capture Photo ID
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (showStartScreen) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-lg p-8 max-w-2xl w-full">
          <h1 className="text-3xl font-bold text-gray-900 mb-2">{assessmentData.name}</h1>
          {assessmentData.description && (
            <p className="text-gray-600 mb-6">{assessmentData.description}</p>
          )}
          
          <div className="space-y-4 mb-6">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t("assessment.firstName")} <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t("assessment.lastName")} <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t("assessment.emailAddress")} <span className="text-red-500">*</span>
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  required
                />
              </div>
            </div>

            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <p className="text-sm text-blue-800">
                <strong>{t("assessment.instructions")}:</strong> {t("assessment.instructionsText", { count: blocks.length, questions: blocks.length === 1 ? t("assessment.question") : t("assessment.questions") })}
              </p>
            </div>
          </div>

          <button
            onClick={async () => {
              if (!email) {
                alert(t("assessment.pleaseEnterEmail"));
                return;
              }
              if (!firstName) {
                alert(t("assessment.pleaseEnterFirstName"));
                return;
              }
              if (!lastName) {
                alert(t("assessment.pleaseEnterLastName"));
                return;
              }
              
              // Check screen count before proceeding
              if (assessmentData.settings?.requireSingleScreen === true) {
                const count = await detectScreenCount();
                if (count > 1) {
                  setShowMultipleScreenBlock(true);
                  setScreenCount(count);
                  return;
                }
              }
              
              // Show liveness check if enabled
              if (assessmentData.settings?.enableLivenessCheck === true) {
                setShowStartScreen(false);
                setShowLivenessCheck(true);
              } else if (assessmentData.settings?.enableProctoring === true) {
                // Only show consent screen if proctoring is enabled (and liveness is not)
                setShowStartScreen(false);
                setShowConsentScreen(true);
              } else {
                // Skip consent screen if proctoring is disabled
                setShowStartScreen(false);
                setConsentGiven(true); // Set to true so camera won't show
                // Request full screen if enabled
                if (assessmentData?.settings?.requireFullScreen === true) {
                  setTimeout(() => {
                    requestFullScreen();
                  }, 500);
                }
              }
            }}
            className="w-full px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium"
          >
            {t("assessment.continue")}
          </button>
        </div>
      </div>
    );
  }

  if (showConsentScreen) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-lg p-8 max-w-2xl w-full">
          <h1 className="text-3xl font-bold text-gray-900 mb-4">Proctoring Consent</h1>
          
          <div className="space-y-4 mb-6">
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <p className="text-sm text-blue-800 mb-3">
                <strong>Important:</strong> This assessment uses proctoring technology to ensure assessment integrity.
              </p>
              <div className="space-y-2 text-sm text-blue-800">
                <p>• You must use a Chrome-based browser (Chrome, Brave, Arc, Edge) to take this assessment</p>
                <p>• Your video feed will be monitored during the assessment for proctoring purposes</p>
                <p>• Your audio feed may also be monitored during the assessment</p>
                <p>• Your video and/or audio may be stored for fraud prevention purposes</p>
                {assessmentData?.settings?.requireFullScreen === true && (
                  <p>• The assessment will run in full screen mode. Exiting full screen, switching tabs, or alt-tabbing will be flagged as a violation</p>
                )}
                {assessmentData?.settings?.requireSingleScreen === true && (
                  <p>• Only one monitor/screen is allowed. Please disconnect any secondary monitors before starting</p>
                )}
                <p>• During the assessment, you must keep your attention on the screen. Looking away, having pictures behind you, or having other people visible in the camera view will be considered a violation</p>
              </div>
            </div>

            <div className="border border-gray-300 rounded-lg p-4">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentGiven}
                  onChange={(e) => setConsentGiven(e.target.checked)}
                  className="mt-1 w-5 h-5 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <div className="flex-1">
                  <p className="text-sm font-medium text-gray-900">
                    I acknowledge and authorize Invisible Technologies to record video and/or audio during this assessment for proctoring and fraud prevention purposes.
                  </p>
                  <p className="text-xs text-gray-600 mt-1">
                    By checking this box, you consent to the recording and storage of your video and/or audio feed as described above.
                  </p>
                </div>
              </label>
            </div>
          </div>

          <div className="flex gap-3">
            <button
              onClick={() => {
                setShowConsentScreen(false);
                setShowStartScreen(true);
              }}
              className="flex-1 px-6 py-3 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 font-medium"
            >
              Back
            </button>
            <button
              onClick={async () => {
                if (!consentGiven) {
                  alert("Please acknowledge and authorize the recording by checking the consent box");
                  return;
                }
                
                // Check screen count before starting
                if (assessmentData?.settings?.requireSingleScreen === true) {
                  const count = await detectScreenCount();
                  if (count > 1) {
                    setShowMultipleScreenBlock(true);
                    setScreenCount(count);
                    setShowConsentScreen(false);
                    return;
                  }
                }
                
                setShowConsentScreen(false);
                // Request full screen if enabled
                if (assessmentData?.settings?.requireFullScreen === true) {
                  // Small delay to ensure UI is ready
                  setTimeout(() => {
                    requestFullScreen();
                  }, 500);
                }
              }}
              disabled={!consentGiven}
              className="flex-1 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium disabled:bg-gray-300 disabled:cursor-not-allowed"
          >
            Start Assessment
          </button>
          </div>
        </div>
      </div>
    );
  }

  if (!currentBlock) {
    return null;
  }

  // Handle time up modal actions
  const handleTimeUpContinue = () => {
    setShowTimeUpModal(false);
    const nextIdx = getNextBlockIndex(currentBlockIndex);
    if (nextIdx !== currentBlockIndex) {
      setCurrentBlockIndex(nextIdx);
    }
  };

  const handleTimeUpSubmit = () => {
    setShowTimeUpModal(false);
    submitAssessment.mutate();
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {/* Time Up Modal */}
      {showTimeUpModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[9999]">
          <div className="bg-white rounded-lg shadow-xl p-8 max-w-md mx-4">
            <div className="text-center">
              <div className="text-6xl mb-4">⏱️</div>
              <h2 className="text-2xl font-bold text-gray-900 mb-4">Time's Up!</h2>
              {timeUpIsLastBlock ? (
                <>
                  <p className="text-gray-600 mb-6">
                    Your time for this question has expired. The assessment will now be submitted.
                  </p>
                  <button
                    onClick={handleTimeUpSubmit}
                    className="w-full px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium"
                  >
                    {t("assessment.submitAssessment")}
                  </button>
                </>
              ) : (
                <>
                  <p className="text-gray-600 mb-6">
                    {t("assessment.timeExpired")} {t("assessment.timeExpiredContinue")}
                  </p>
                  <button
                    onClick={handleTimeUpContinue}
                    className="w-full px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium"
                  >
                    {t("assessment.continueToNext")}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full Screen Violation Modal */}
      {showFullScreenViolationModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[10000]">
          <div className="bg-white rounded-lg shadow-xl p-8 max-w-md mx-4">
            <div className="text-center">
              <div className="text-6xl mb-4">⚠️</div>
              <h2 className="text-2xl font-bold text-gray-900 mb-4">Full Screen Violation</h2>
              <p className="text-gray-600 mb-6">
                Exiting full screen mode while taking this assessment is not allowed. This violation has been logged.
                Please return to full screen mode to continue.
              </p>
              <button
                onClick={async () => {
                  setShowFullScreenViolationModal(false);
                  // Try to re-enter full screen
                  await requestFullScreen();
                }}
                className="w-full px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium"
              >
                Return to Full Screen
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="max-w-4xl mx-auto">
          <h1 className="text-xl font-semibold text-gray-900">{assessmentData.name}</h1>
          <p className="text-sm text-gray-600 mt-1">
            Question {currentBlockIndex + 1} of {blocks.length}
          </p>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="bg-white border-b border-gray-200 px-6 py-2">
        <div className="max-w-4xl mx-auto">
          <div className="flex items-center gap-2">
            {blocks.map((_, index) => (
              <div
                key={index}
                className={`flex-1 h-2 rounded-full ${
                  index < currentBlockIndex
                    ? "bg-green-500"
                    : index === currentBlockIndex
                    ? "bg-blue-500"
                    : "bg-gray-200"
                }`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Violation Notification */}
      {violationNotification && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-3">
          <div className="max-w-4xl mx-auto">
            <div className="flex items-center gap-2 text-red-800">
              <AlertCircle className="w-5 h-5" />
              <span className="text-sm font-medium">{violationNotification}</span>
            </div>
          </div>
        </div>
      )}

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto">
          {/* Time Limit Warning */}
          {currentBlock.timeLimitSeconds && (
            <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-amber-800">
                  ⏱️ Time Limit: {formatTime(currentBlock.timeLimitSeconds)}
                </span>
                {timeRemaining[currentBlock.id || ''] !== undefined && (
                  <span className="text-sm font-mono font-semibold text-amber-900">
                    {formatTime(timeRemaining[currentBlock.id || ''])}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Block Content */}
          {currentBlockGroup.length > 1 ? (
            <div className="space-y-6">
              {currentBlockGroup.map((block) => (
                <div key={block.id} className="bg-white rounded-lg border border-gray-200 shadow-sm p-6">
                  {block.title && (
                    <h3 className="text-xl font-semibold text-gray-900 mb-3">{block.title}</h3>
                  )}
                  {block.instructions && (
                    <p className="text-gray-700 mb-4 text-sm whitespace-pre-wrap">{block.instructions}</p>
                  )}
                  {block.type === "media_stimulus" && block.config?.mediaItems && (
                    <div className="mb-6">
                      <div className={`grid gap-4 ${
                        block.config.mediaItems.length === 1 ? 'grid-cols-1' :
                        block.config.mediaItems.length === 2 ? 'grid-cols-2' :
                        block.config.mediaItems.length === 3 ? 'grid-cols-3' :
                        'grid-cols-4'
                      }`}>
                        {block.config.mediaItems.map((item, idx) => (
                          <div key={item.id || idx} className="space-y-2">
                            {item.title && (
                              <h4 className="text-sm font-semibold text-gray-900">{item.title}</h4>
                            )}
                            {item.mediaUrl && (
                              <>
                                {item.mediaType === "image" && (
                                  <img src={item.mediaUrl} alt={item.title || `Stimulus ${idx + 1}`} className="w-full rounded-lg border border-gray-300" />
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
                        ))}
                      </div>
                    </div>
                  )}
                  {block.type !== "comparison_block" && renderBlockContent(block)}
                </div>
              ))}
            </div>
          ) : (
            <div className="bg-white rounded-lg border border-gray-200 shadow-sm p-6">
              {currentBlock.title && (
                <h3 className="text-2xl font-semibold text-gray-900 mb-4">{currentBlock.title}</h3>
              )}
              {currentBlock.instructions && (
                <p className="text-gray-700 mb-6 whitespace-pre-wrap">{currentBlock.instructions}</p>
              )}
              {currentBlock.required && (
                <div className="mb-4">
                  <span className="inline-block px-3 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded">
                    {t("assessment.required")}
                  </span>
                </div>
              )}
              {currentBlock.type === "media_stimulus" && currentBlock.config?.mediaItems && (
                <div className="mb-6">
                  <div className={`grid gap-4 ${
                    currentBlock.config.mediaItems.length === 1 ? 'grid-cols-1' :
                    currentBlock.config.mediaItems.length === 2 ? 'grid-cols-2' :
                    currentBlock.config.mediaItems.length === 3 ? 'grid-cols-3' :
                    'grid-cols-4'
                  }`}>
                    {currentBlock.config.mediaItems.map((item, idx) => (
                      <div key={item.id || idx} className="space-y-2">
                        {item.title && (
                          <h4 className="text-sm font-semibold text-gray-900">{item.title}</h4>
                        )}
                        {item.mediaUrl && (
                          <>
                            {item.mediaType === "image" && (
                              <img src={item.mediaUrl} alt={item.title || `Stimulus ${idx + 1}`} className="w-full rounded-lg border border-gray-300" />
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
                    ))}
                  </div>
                </div>
              )}
              
              {/* Comparison Block */}
              {currentBlock.type === "comparison_block" && currentBlock.config?.comparisonItems && (
                <div className="mb-6 space-y-6">
                  <div className={`grid gap-4 ${
                    currentBlock.config.comparisonItems.length === 1 ? 'grid-cols-1' :
                    currentBlock.config.comparisonItems.length === 2 ? 'grid-cols-2' :
                    currentBlock.config.comparisonItems.length === 3 ? 'grid-cols-3' :
                    'grid-cols-4'
                  }`}>
                    {currentBlock.config.comparisonItems.map((item, itemIdx) => {
                      const itemResponse = (responses[currentBlock.id || ''] as any)?.comparisonResponses?.find(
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
                          
                          {/* Questions for this media item */}
                          {item.questions && item.questions.length > 0 && (
                            <div className="space-y-4 mt-4 pt-4 border-t border-gray-300">
                              {item.questions.map((question, qIdx) => {
                                const questionResponse = itemResponse?.questionResponses?.find(
                                  (r: any) => r.questionId === question.id
                                );
                                
                                return (
                                  <div key={question.id || qIdx} className="space-y-2">
                                    <label className="block text-sm font-medium text-gray-700">
                                      {question.question}
                                    </label>
                                    
                                    {/* Multiple Choice */}
                                    {question.type === "multiple_choice" && (
                                      <div className="space-y-2">
                                        {(() => {
                                          // For comparison blocks, use a stable randomization based on question ID
                                          const options = question.options || [];
                                          const shouldRandomize = currentBlock.config?.randomizeOptions !== false;
                                          
                                          if (!shouldRandomize || !options.length) {
                                            return options.map((option) => (
                                              <label key={option.id} className="flex items-center gap-2 p-2 border border-gray-300 rounded hover:bg-gray-50 cursor-pointer">
                                                <input
                                                  type="radio"
                                                  name={`comparison-${currentBlock.id}-${item.id}-${question.id}`}
                                                  value={option.value}
                                                  checked={questionResponse?.selectedOptionId === option.value}
                                                  onChange={(e) => {
                                                const currentResponse = responses[currentBlock.id || ''] as any || {};
                                                const comparisonResponses = currentResponse.comparisonResponses || [];
                                                const itemResponseIndex = comparisonResponses.findIndex((r: any) => r.mediaItemId === item.id);
                                                
                                                let updatedItemResponse;
                                                if (itemResponseIndex >= 0) {
                                                  const existingQuestionResponse = comparisonResponses[itemResponseIndex].questionResponses.find(
                                                    (qr: any) => qr.questionId === question.id
                                                  );
                                                  updatedItemResponse = {
                                                    ...comparisonResponses[itemResponseIndex],
                                                    questionResponses: existingQuestionResponse
                                                      ? comparisonResponses[itemResponseIndex].questionResponses.map((qr: any) =>
                                                          qr.questionId === question.id
                                                            ? { ...qr, selectedOptionId: e.target.value }
                                                            : qr
                                                        )
                                                      : [...comparisonResponses[itemResponseIndex].questionResponses, { questionId: question.id, selectedOptionId: e.target.value }]
                                                  };
                                                } else {
                                                  updatedItemResponse = {
                                                    mediaItemId: item.id,
                                                    questionResponses: [{ questionId: question.id, selectedOptionId: e.target.value }]
                                                  };
                                                }
                                                
                                                const updatedComparisonResponses = itemResponseIndex >= 0
                                                  ? comparisonResponses.map((r: any, idx: number) => idx === itemResponseIndex ? updatedItemResponse : r)
                                                  : [...comparisonResponses, updatedItemResponse];
                                                
                                                updateResponse(currentBlock.id || '', {
                                                  ...currentResponse,
                                                  comparisonResponses: updatedComparisonResponses
                                                  });
                                                }}
                                                className="w-4 h-4 text-blue-600"
                                              />
                                              <span className="text-sm text-gray-700">{option.label}</span>
                                            </label>
                                            ));
                                          }
                                          
                                          // Use question ID as seed for consistent randomization
                                          const random = seededRandom(`${currentBlock.id}-${question.id}`);
                                          const displayOptions = [...options].sort(() => random() - 0.5);
                                          
                                          return displayOptions.map((option) => (
                                            <label key={option.id} className="flex items-center gap-2 p-2 border border-gray-300 rounded hover:bg-gray-50 cursor-pointer">
                                              <input
                                                type="radio"
                                                name={`comparison-${currentBlock.id}-${item.id}-${question.id}`}
                                                value={option.value}
                                                checked={questionResponse?.selectedOptionId === option.value}
                                                onChange={(e) => {
                                                  const currentResponse = responses[currentBlock.id || ''] as any || {};
                                                  const comparisonResponses = currentResponse.comparisonResponses || [];
                                                  const itemResponseIndex = comparisonResponses.findIndex((r: any) => r.mediaItemId === item.id);
                                                  
                                                  let updatedItemResponse;
                                                  if (itemResponseIndex >= 0) {
                                                    const existingQuestionResponse = comparisonResponses[itemResponseIndex].questionResponses.find(
                                                      (qr: any) => qr.questionId === question.id
                                                    );
                                                    updatedItemResponse = {
                                                      ...comparisonResponses[itemResponseIndex],
                                                      questionResponses: existingQuestionResponse
                                                        ? comparisonResponses[itemResponseIndex].questionResponses.map((qr: any) =>
                                                            qr.questionId === question.id
                                                              ? { ...qr, selectedOptionId: e.target.value }
                                                              : qr
                                                          )
                                                        : [...comparisonResponses[itemResponseIndex].questionResponses, { questionId: question.id, selectedOptionId: e.target.value }]
                                                    };
                                                  } else {
                                                    updatedItemResponse = {
                                                      mediaItemId: item.id,
                                                      questionResponses: [{ questionId: question.id, selectedOptionId: e.target.value }]
                                                    };
                                                  }
                                                  
                                                  const updatedComparisonResponses = itemResponseIndex >= 0
                                                    ? comparisonResponses.map((r: any, idx: number) => idx === itemResponseIndex ? updatedItemResponse : r)
                                                    : [...comparisonResponses, updatedItemResponse];
                                                  
                                                  updateResponse(currentBlock.id || '', {
                                                    ...currentResponse,
                                                    comparisonResponses: updatedComparisonResponses
                                                  });
                                                }}
                                                className="w-4 h-4 text-blue-600"
                                              />
                                              <span className="text-sm text-gray-700">{option.label}</span>
                                            </label>
                                          ));
                                        })()}
                                      </div>
                                    )}
                                    
                                    {/* Multi-Select */}
                                    {question.type === "multi_select" && (
                                      <div className="space-y-2">
                                        {(() => {
                                          // For comparison blocks, use a stable randomization based on question ID
                                          const options = question.options || [];
                                          const shouldRandomize = currentBlock.config?.randomizeOptions !== false;
                                          
                                          if (!shouldRandomize || !options.length) {
                                            return options.map((option) => (
                                              <label key={option.id} className="flex items-center gap-2 p-2 border border-gray-300 rounded hover:bg-gray-50 cursor-pointer">
                                                <input
                                                  type="checkbox"
                                                  checked={questionResponse?.selectedOptionIds?.includes(option.value) || false}
                                                  onChange={(e) => {
                                                    const currentResponse = responses[currentBlock.id || ''] as any || {};
                                                    const comparisonResponses = currentResponse.comparisonResponses || [];
                                                    const itemResponseIndex = comparisonResponses.findIndex((r: any) => r.mediaItemId === item.id);
                                                    
                                                    const currentSelectedIds = questionResponse?.selectedOptionIds || [];
                                                    const updatedSelectedIds = e.target.checked
                                                      ? [...currentSelectedIds, option.value]
                                                      : currentSelectedIds.filter((id: string) => id !== option.value);
                                                    
                                                    let updatedItemResponse;
                                                    if (itemResponseIndex >= 0) {
                                                      const existingQuestionResponse = comparisonResponses[itemResponseIndex].questionResponses.find(
                                                        (qr: any) => qr.questionId === question.id
                                                      );
                                                      updatedItemResponse = {
                                                        ...comparisonResponses[itemResponseIndex],
                                                        questionResponses: existingQuestionResponse
                                                          ? comparisonResponses[itemResponseIndex].questionResponses.map((qr: any) =>
                                                              qr.questionId === question.id
                                                                ? { ...qr, selectedOptionIds: updatedSelectedIds }
                                                                : qr
                                                            )
                                                          : [...comparisonResponses[itemResponseIndex].questionResponses, { questionId: question.id, selectedOptionIds: updatedSelectedIds }]
                                                      };
                                                    } else {
                                                      updatedItemResponse = {
                                                        mediaItemId: item.id,
                                                        questionResponses: [{ questionId: question.id, selectedOptionIds: updatedSelectedIds }]
                                                      };
                                                    }
                                                    
                                                    const updatedComparisonResponses = itemResponseIndex >= 0
                                                      ? comparisonResponses.map((r: any, idx: number) => idx === itemResponseIndex ? updatedItemResponse : r)
                                                      : [...comparisonResponses, updatedItemResponse];
                                                    
                                                    updateResponse(currentBlock.id || '', {
                                                      ...currentResponse,
                                                      comparisonResponses: updatedComparisonResponses
                                                    });
                                                  }}
                                                  className="w-4 h-4 text-blue-600"
                                                />
                                                <span className="text-sm text-gray-700">{option.label}</span>
                                              </label>
                                            ));
                                          }
                                          
                                          // Use question ID as seed for consistent randomization
                                          const random = seededRandom(`${currentBlock.id}-${question.id}`);
                                          const displayOptions = [...options].sort(() => random() - 0.5);
                                          
                                          return displayOptions.map((option) => (
                                          <label key={option.id} className="flex items-center gap-2 p-2 border border-gray-300 rounded hover:bg-gray-50 cursor-pointer">
                                            <input
                                              type="checkbox"
                                              checked={questionResponse?.selectedOptionIds?.includes(option.value) || false}
                                              onChange={(e) => {
                                                const currentResponse = responses[currentBlock.id || ''] as any || {};
                                                const comparisonResponses = currentResponse.comparisonResponses || [];
                                                const itemResponseIndex = comparisonResponses.findIndex((r: any) => r.mediaItemId === item.id);
                                                
                                                const currentSelectedIds = questionResponse?.selectedOptionIds || [];
                                                const updatedSelectedIds = e.target.checked
                                                  ? [...currentSelectedIds, option.value]
                                                  : currentSelectedIds.filter((id: string) => id !== option.value);
                                                
                                                let updatedItemResponse;
                                                if (itemResponseIndex >= 0) {
                                                  const existingQuestionResponse = comparisonResponses[itemResponseIndex].questionResponses.find(
                                                    (qr: any) => qr.questionId === question.id
                                                  );
                                                  updatedItemResponse = {
                                                    ...comparisonResponses[itemResponseIndex],
                                                    questionResponses: existingQuestionResponse
                                                      ? comparisonResponses[itemResponseIndex].questionResponses.map((qr: any) =>
                                                          qr.questionId === question.id
                                                            ? { ...qr, selectedOptionIds: updatedSelectedIds }
                                                            : qr
                                                        )
                                                      : [...comparisonResponses[itemResponseIndex].questionResponses, { questionId: question.id, selectedOptionIds: updatedSelectedIds }]
                                                  };
                                                } else {
                                                  updatedItemResponse = {
                                                    mediaItemId: item.id,
                                                    questionResponses: [{ questionId: question.id, selectedOptionIds: updatedSelectedIds }]
                                                  };
                                                }
                                                
                                                const updatedComparisonResponses = itemResponseIndex >= 0
                                                  ? comparisonResponses.map((r: any, idx: number) => idx === itemResponseIndex ? updatedItemResponse : r)
                                                  : [...comparisonResponses, updatedItemResponse];
                                                
                                                updateResponse(currentBlock.id || '', {
                                                  ...currentResponse,
                                                  comparisonResponses: updatedComparisonResponses
                                                });
                                              }}
                                              className="w-4 h-4 text-blue-600"
                                            />
                                            <span className="text-sm text-gray-700">{option.label}</span>
                                          </label>
                                          ));
                                        })()}
                                      </div>
                                    )}
                                    
                                    {/* Free Text */}
                                    {question.type === "free_text" && (
                                      <textarea
                                        value={questionResponse?.text || ""}
                                        onChange={(e) => {
                                          const currentResponse = responses[currentBlock.id || ''] as any || {};
                                          const comparisonResponses = currentResponse.comparisonResponses || [];
                                          const itemResponseIndex = comparisonResponses.findIndex((r: any) => r.mediaItemId === item.id);
                                          
                                          let updatedItemResponse;
                                          if (itemResponseIndex >= 0) {
                                            const existingQuestionResponse = comparisonResponses[itemResponseIndex].questionResponses.find(
                                              (qr: any) => qr.questionId === question.id
                                            );
                                            updatedItemResponse = {
                                              ...comparisonResponses[itemResponseIndex],
                                              questionResponses: existingQuestionResponse
                                                ? comparisonResponses[itemResponseIndex].questionResponses.map((qr: any) =>
                                                    qr.questionId === question.id
                                                      ? { ...qr, text: e.target.value }
                                                      : qr
                                                  )
                                                : [...comparisonResponses[itemResponseIndex].questionResponses, { questionId: question.id, text: e.target.value }]
                                            };
                                          } else {
                                            updatedItemResponse = {
                                              mediaItemId: item.id,
                                              questionResponses: [{ questionId: question.id, text: e.target.value }]
                                            };
                                          }
                                          
                                          const updatedComparisonResponses = itemResponseIndex >= 0
                                            ? comparisonResponses.map((r: any, idx: number) => idx === itemResponseIndex ? updatedItemResponse : r)
                                            : [...comparisonResponses, updatedItemResponse];
                                          
                                          updateResponse(currentBlock.id || '', {
                                            ...currentResponse,
                                            comparisonResponses: updatedComparisonResponses
                                          });
                                        }}
                                        placeholder="Enter your response..."
                                        minLength={question.minLength}
                                        maxLength={question.maxLength}
                                        rows={4}
                                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 resize-y"
                                      />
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
                </div>
              )}
              
              {currentBlock.type !== "comparison_block" && renderBlockContent(currentBlock)}
            </div>
          )}
        </div>
      </div>

      {/* Footer Navigation */}
      <div className="bg-white border-t border-gray-200 px-6 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <button
            onClick={handlePrevious}
            disabled={isFirstBlock || isPreviousBlockExpired}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg ${
              isFirstBlock || isPreviousBlockExpired
                ? "bg-gray-100 text-gray-400 cursor-not-allowed"
                : "bg-gray-200 text-gray-700 hover:bg-gray-300"
            }`}
          >
            <ArrowLeft className="w-4 h-4" />
            {t("assessment.previous")}
          </button>

          <div className="text-sm text-gray-600">
            {currentBlockIndex + 1} / {blocks.length}
          </div>

          {isLastBlock ? (
            <button
              onClick={() => {
                // Validate required fields
                const missingRequired = blocks.filter(block => 
                  block.required && (!responses[block.id || ''] || responses[block.id || ''] === '')
                );
                if (missingRequired.length > 0) {
                  alert(`Please complete all required questions: ${missingRequired.map(b => b.title || 'Question').join(', ')}`);
                  return;
                }
                
                // Check if we have any responses at all
                const responseCount = Object.keys(responses).filter(key => {
                  const response = responses[key];
                  return response !== null && response !== undefined && response !== '';
                }).length;
                
                if (responseCount === 0) {
                  alert(t("assessment.pleaseAnswerOne"));
                  return;
                }
                
                console.log(`[AssessmentTaker] Submitting with ${responseCount} responses`);
                submitAssessment.mutate();
              }}
              disabled={submitAssessment.isPending}
              className="flex items-center gap-2 px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitAssessment.isPending ? t("assessment.submitting") : t("assessment.submitAssessment")}
            </button>
          ) : (
            <button
              onClick={handleNext}
              disabled={!canProceed()}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg ${
                canProceed()
                  ? "bg-blue-600 text-white hover:bg-blue-700"
                  : "bg-gray-100 text-gray-400 cursor-not-allowed"
              }`}
            >
              {t("assessment.next")}
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Arkanoid Game Modal - Show during submission */}
      <ArkanoidGameModal isOpen={submitAssessment.isPending} />

      {/* Proctoring Camera - Only show if enabled in assessment settings */}
      {!showStartScreen && !showConsentScreen && !submitted && currentBlock?.type !== "video_response" && 
       (() => {
         const proctoringEnabled = assessmentData?.settings?.enableProctoring === true;
         if (process.env.NODE_ENV === "development") {
           console.log("[AssessmentTaker] Proctoring check:", {
             enableProctoring: assessmentData?.settings?.enableProctoring,
             proctoringEnabled,
             settings: assessmentData?.settings
           });
         }
         return proctoringEnabled;
       })() && (
        <ProctoringCamera
          key={`camera-${consentGiven ? 'active' : 'inactive'}-${currentBlock?.id}`}
          isActive={!showStartScreen && !showConsentScreen && !submitted && currentBlock?.type !== "video_response"}
          blockId={currentBlock?.id}
          consentGiven={consentGiven}
          onVideoReady={(videoElement) => {
            console.log("[AssessmentTaker] Proctoring camera video ready callback", {
              hasElement: !!videoElement,
              readyState: videoElement?.readyState,
              videoWidth: videoElement?.videoWidth,
              videoHeight: videoElement?.videoHeight,
            });
            proctoringVideoRef.current = videoElement;
          }}
          onViolation={(type, timestamp, screenshot) => {
            if (type === "lookAway") {
              setProctoringViolations((prev) => ({
                ...prev,
                lookAway: [...prev.lookAway, { 
                  timestamp: timestamp.toISOString(),
                  ...(screenshot && { screenshot })
                }],
              }));
            } else if (type === "multipleFaces") {
              setProctoringViolations((prev) => ({
                ...prev,
                multipleFaces: [...prev.multipleFaces, { 
                  timestamp: timestamp.toISOString(),
                  ...(screenshot && { screenshot })
                }],
              }));
            }
          }}
        />
      )}
    </div>
  );
}

