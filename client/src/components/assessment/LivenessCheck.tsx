import { useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, CheckCircle, Loader2 } from "lucide-react";
import { runWebcamLivenessCheckWithFrames, type LivenessResult } from "../../utils/liveness/runLiveness";
import { generateRandomPrompts, getPromptDuration, type Prompt } from "../../utils/liveness/prompts";

// Declare global types for MediaPipe and Three.js
declare global {
  interface Window {
    FaceMesh: any;
    Camera: any;
    drawConnectors: any;
    FACEMESH_TESSELATION: any;
    FACEMESH_FACE_OVAL: any;
    FACEMESH_RIGHT_EYE: any;
    FACEMESH_LEFT_EYE: any;
    FACEMESH_LIPS: any;
    THREE: any;
  }
}

interface LivenessCheckProps {
  onComplete: (result: LivenessResult) => void;
  onCancel: () => void;
  maxAttempts: number;
  attemptNumber: number;
  passThreshold: number;
  publicUrl: string;
  onCountdownScreenshot?: (screenshot: string) => void; // Callback to capture countdown screenshot
}

type LivenessState = "pre-check" | "countdown" | "recording" | "processing" | "success" | "failed" | "max-attempts";

export default function LivenessCheck({
  onComplete,
  onCancel,
  maxAttempts,
  attemptNumber,
  passThreshold,
  publicUrl,
  onCountdownScreenshot,
}: LivenessCheckProps) {
  const { t } = useTranslation();
  const [state, setState] = useState<LivenessState>("pre-check");
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [currentPromptIndex, setCurrentPromptIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LivenessResult | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [uploading, setUploading] = useState(false);
  const [mediaPipeLoaded, setMediaPipeLoaded] = useState(false);
  const [countdown, setCountdown] = useState(3);
  const [cameraAuthorized, setCameraAuthorized] = useState(false);
  const [faceDetected, setFaceDetected] = useState(false);
  const [faceDetectionWarning, setFaceDetectionWarning] = useState<string | null>(null);
  const [faceMeshInitialized, setFaceMeshInitialized] = useState(false);
  const meshCanvasRef = useRef<HTMLCanvasElement>(null);
  const eyeCanvasRef = useRef<HTMLCanvasElement>(null);
  const faceMeshRef = useRef<any>(null);
  const animationFrameIdRef = useRef<number | null>(null);
  const isProcessingRef = useRef<boolean>(false);
  const faceDetectionRef = useRef<{ count: number; lastDetected: number; consecutiveMisses: number }>({
    count: 0,
    lastDetected: Date.now(),
    consecutiveMisses: 0,
  });
  const capturedFramesRef = useRef<Array<{ imageData: ImageData; timestamp: number }>>([]);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const threeSceneRef = useRef<any>(null);
  const threeCameraRef = useRef<any>(null);
  const threeRendererRef = useRef<any>(null);
  const eyePointsMeshRef = useRef<any>(null);

  // Load MediaPipe scripts
  useEffect(() => {
    const loadScript = (src: string): Promise<void> => {
      return new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) {
          resolve();
          return;
        }
        const script = document.createElement("script");
        script.src = src;
        script.crossOrigin = "anonymous";
        script.onload = () => resolve();
        script.onerror = () => reject(new Error(`Failed to load ${src}`));
        document.head.appendChild(script);
      });
    };

    const loadThreeJS = (): Promise<void> => {
      return new Promise((resolve, reject) => {
        if (window.THREE) {
          resolve();
          return;
        }
        const script = document.createElement("script");
        script.src = "https://unpkg.com/three@0.128.0/build/three.min.js";
        script.crossOrigin = "anonymous";
        script.onload = () => resolve();
        script.onerror = () => reject(new Error("Failed to load Three.js"));
        document.head.appendChild(script);
      });
    };

    Promise.all([
      loadThreeJS(),
      loadScript("https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/face_mesh.js"),
      loadScript("https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils/camera_utils.js"),
      loadScript("https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils/drawing_utils.js"),
    ])
      .then(() => {
        // Wait a bit for MediaPipe to initialize
        setTimeout(() => {
          if (window.FaceMesh) {
            setMediaPipeLoaded(true);
          } else {
            console.error("MediaPipe FaceMesh not available after loading scripts");
            setError("Failed to load face detection library. Please refresh the page.");
          }
        }, 500);
      })
      .catch((error) => {
        console.error("Failed to load MediaPipe libraries:", error);
        setError("Failed to load required libraries. Please check your internet connection and refresh the page.");
      });
  }, []);

  // Generate random prompts on mount
  useEffect(() => {
    setPrompts(generateRandomPrompts());
  }, []);

  // Check camera permission and start video preview
  useEffect(() => {
    if (state === "pre-check" || state === "countdown" || state === "recording") {
      // Check if camera permission is already granted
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
          setCameraAuthorized(true);
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            streamRef.current = stream;
            
            // Set canvas size when video metadata loads
            const handleLoadedMetadata = () => {
              if (meshCanvasRef.current && eyeCanvasRef.current && videoRef.current) {
                const videoWidth = videoRef.current.videoWidth || 1280;
                const videoHeight = videoRef.current.videoHeight || 720;
                meshCanvasRef.current.width = videoWidth;
                meshCanvasRef.current.height = videoHeight;
                // For Three.js canvas, use display size (clientWidth/Height) not video resolution
                const canvasDisplayWidth = eyeCanvasRef.current.clientWidth || 640;
                const canvasDisplayHeight = eyeCanvasRef.current.clientHeight || 360;
                eyeCanvasRef.current.width = canvasDisplayWidth;
                eyeCanvasRef.current.height = canvasDisplayHeight;
                
                // Update Three.js renderer size to match canvas display size
                if (threeRendererRef.current) {
                  threeRendererRef.current.setSize(canvasDisplayWidth, canvasDisplayHeight);
                }
                
                console.log("[LivenessCheck] Canvas sized - mesh:", videoWidth, "x", videoHeight, "eye:", canvasDisplayWidth, "x", canvasDisplayHeight);
              }
            };
            
            videoRef.current.addEventListener("loadedmetadata", handleLoadedMetadata, { once: true });
            if (videoRef.current.readyState >= 2) {
              handleLoadedMetadata();
            }
          }
        })
        .catch((err) => {
          console.error("Error accessing camera:", err);
          setCameraAuthorized(false);
          if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
            setError("Camera access denied. Please allow camera permissions to continue with verification.");
          } else {
            setError("Failed to access camera. Please ensure camera permissions are granted.");
          }
        });
    }

    return () => {
      // Only cleanup when leaving active camera states (countdown/recording)
      // Don't cleanup when transitioning between "countdown" and "recording"
      const shouldCleanup = state !== "countdown" && state !== "recording";
      
      if (shouldCleanup) {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
        }
        if (faceMeshRef.current) {
          try {
            faceMeshRef.current.close();
          } catch (e) {
            console.error("Error closing face mesh:", e);
          }
          faceMeshRef.current = null;
        }
        isProcessingRef.current = false;
        if (animationFrameIdRef.current !== null) {
          cancelAnimationFrame(animationFrameIdRef.current);
          animationFrameIdRef.current = null;
        }
      }
    };
  }, [state]);

  // Play pleasant audio cue for prompt changes
  const playPromptChangeSound = () => {
    try {
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
      const oscillator = audioContext.createOscillator();
      const gainNode = audioContext.createGain();
      
      oscillator.connect(gainNode);
      gainNode.connect(audioContext.destination);
      
      // Pleasant chime sound (two-tone)
      oscillator.frequency.setValueAtTime(523.25, audioContext.currentTime); // C5
      oscillator.frequency.setValueAtTime(659.25, audioContext.currentTime + 0.1); // E5
      oscillator.type = "sine";
      
      gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.3);
      
      oscillator.start(audioContext.currentTime);
      oscillator.stop(audioContext.currentTime + 0.3);
    } catch (error) {
      console.warn("Failed to play prompt change sound:", error);
    }
  };

  // Initialize face mesh for overlay - EXACTLY like ProctoringCamera
  const initFaceMesh = () => {
    if (!window.FaceMesh || !window.THREE || !videoRef.current || !meshCanvasRef.current || !eyeCanvasRef.current) {
      return null;
    }

    const faceMesh = new window.FaceMesh({
      locateFile: (file: string) => {
        return `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`;
      },
    });

    faceMesh.setOptions({
      maxNumFaces: 1,
      refineLandmarks: true,
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

    // Initialize Three.js for eye position indicators
    const THREE = window.THREE;
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
    camera.position.z = 5;
    const renderer = new THREE.WebGLRenderer({ canvas: eyeCanvasRef.current, alpha: true });
    
    // Set renderer size to match canvas display size (not video size)
    const canvasDisplayWidth = eyeCanvasRef.current.clientWidth || 640;
    const canvasDisplayHeight = eyeCanvasRef.current.clientHeight || 360;
    renderer.setSize(canvasDisplayWidth, canvasDisplayHeight);
    renderer.setPixelRatio(window.devicePixelRatio);

    // Create eye position indicators
    const eyeGeometry = new THREE.BufferGeometry();
    const eyePositions = new Float32Array(2 * 3);
    eyePositions[0] = -0.2; eyePositions[1] = 0; eyePositions[2] = 0;
    eyePositions[3] = 0.2; eyePositions[4] = 0; eyePositions[5] = 0;
    eyeGeometry.setAttribute("position", new THREE.BufferAttribute(eyePositions, 3));
    const eyeMaterial = new THREE.PointsMaterial({ 
      color: 0x00ffff,
      size: 4,
      sizeAttenuation: false 
    });
    const eyePointsMesh = new THREE.Points(eyeGeometry, eyeMaterial);
    scene.add(eyePointsMesh);

    // Store Three.js objects in refs
    threeSceneRef.current = scene;
    threeCameraRef.current = camera;
    threeRendererRef.current = renderer;
    eyePointsMeshRef.current = eyePointsMesh;

    // Size mesh canvas BEFORE getting context (like ProctoringCamera does)
    // This ensures the context remains valid
    const videoWidth = videoRef.current?.videoWidth || 1280;
    const videoHeight = videoRef.current?.videoHeight || 720;
    if (meshCanvasRef.current) {
      meshCanvasRef.current.width = videoWidth;
      meshCanvasRef.current.height = videoHeight;
      console.log("[LivenessCheck] Mesh canvas sized to:", videoWidth, "x", videoHeight, "before getting context");
    }

    // Get mesh context once AFTER sizing (like ProctoringCamera does)
    const meshCtx = meshCanvasRef.current.getContext("2d");
    if (!meshCtx) {
      console.error("[LivenessCheck] Failed to get mesh canvas context");
      return null;
    }

    // Define onResults function - EXACTLY like ProctoringCamera
    function onResults(results: any) {
      if (!meshCtx || !meshCanvasRef.current) return;

      // Clear canvas - exactly like ProctoringCamera
      // DO NOT resize canvas here - it invalidates the context!
      meshCtx.clearRect(0, 0, meshCanvasRef.current.width, meshCanvasRef.current.height);

      // Real-time face detection validation
      const now = Date.now();
      if (results.multiFaceLandmarks && results.multiFaceLandmarks.length > 0) {
        const landmarks = results.multiFaceLandmarks[0];
        
        // Very lenient: accept face detection if we have any landmarks at all
        if (landmarks.length >= 50) {
          setFaceDetected(true);
          faceDetectionRef.current.count++;
          faceDetectionRef.current.lastDetected = now;
          faceDetectionRef.current.consecutiveMisses = 0;
          setFaceDetectionWarning(null);
          
          // Mark as initialized on first successful detection
          if (!faceMeshInitialized) {
            setFaceMeshInitialized(true);
          }
          
          // Draw face mesh overlay - EXACTLY like ProctoringCamera
          if (meshCtx && window.drawConnectors && window.FACEMESH_FACE_OVAL && window.FACEMESH_RIGHT_EYE && window.FACEMESH_LEFT_EYE && window.FACEMESH_LIPS) {
            try {
              meshCtx.save();
              meshCtx.strokeStyle = "rgba(59, 130, 246, 0.8)";
              meshCtx.lineWidth = 1.5;
              meshCtx.globalAlpha = 0.8;
              
              window.drawConnectors(meshCtx, landmarks, window.FACEMESH_FACE_OVAL, {
                color: "rgba(59, 130, 246, 0.8)",
                lineWidth: 1.5,
              });
              
              window.drawConnectors(meshCtx, landmarks, window.FACEMESH_LEFT_EYE, {
                color: "rgba(59, 130, 246, 0.8)",
                lineWidth: 1.5,
              });
              
              window.drawConnectors(meshCtx, landmarks, window.FACEMESH_RIGHT_EYE, {
                color: "rgba(59, 130, 246, 0.8)",
                lineWidth: 1.5,
              });
              
              window.drawConnectors(meshCtx, landmarks, window.FACEMESH_LIPS, {
                color: "rgba(59, 130, 246, 0.8)",
                lineWidth: 1.5,
              });
              
              meshCtx.restore();
            } catch (e) {
              console.error("[LivenessCheck] Error drawing mesh:", e);
            }
          }

          // Update Three.js eye position indicators - exactly like ProctoringCamera
          if (eyePointsMeshRef.current && threeRendererRef.current && threeCameraRef.current && threeSceneRef.current && eyeCanvasRef.current) {
            const videoWidth = videoRef.current?.videoWidth;
            const videoHeight = videoRef.current?.videoHeight;
            const canvasWidth = eyeCanvasRef.current.width;
            const canvasHeight = eyeCanvasRef.current.height;

            if (videoWidth && videoHeight && canvasWidth && canvasHeight) {
              const videoAspect = videoWidth / videoHeight;
              const canvasAspect = canvasWidth / canvasHeight;
              let scale = 1;

              if (canvasAspect > videoAspect) {
                scale = canvasWidth / videoWidth;
              } else {
                scale = canvasHeight / videoHeight;
              }

              const drawnWidth = videoWidth * scale;
              const drawnHeight = videoHeight * scale;
              const scaleX = drawnWidth / canvasWidth;
              const scaleY = drawnHeight / canvasHeight;

              if (landmarks.length > 473) {
                const leftIris = landmarks[468];
                const rightIris = landmarks[473];
                const eyePositionsArray = eyePointsMeshRef.current.geometry.attributes.position.array;

                eyePositionsArray[0] = (leftIris.x - 0.5) * 2 * scaleX;
                eyePositionsArray[1] = -(leftIris.y - 0.5) * 2 * scaleY;
                eyePositionsArray[2] = -leftIris.z;

                eyePositionsArray[3] = (rightIris.x - 0.5) * 2 * scaleX;
                eyePositionsArray[4] = -(rightIris.y - 0.5) * 2 * scaleY;
                eyePositionsArray[5] = -rightIris.z;

                eyePointsMeshRef.current.geometry.attributes.position.needsUpdate = true;
                threeRendererRef.current.render(threeSceneRef.current, threeCameraRef.current);
              }
            }
          }
        } else {
          // Very few landmarks - only show warning after many consecutive misses
          faceDetectionRef.current.consecutiveMisses++;
          if (faceDetectionRef.current.consecutiveMisses > 50) {
            setFaceDetected(false);
            setFaceDetectionWarning("Face not fully detected. Please ensure your face is clearly visible.");
          }
        }
      } else {
        // No face detected - only show warning after many consecutive misses
        faceDetectionRef.current.consecutiveMisses++;
        if (faceDetectionRef.current.consecutiveMisses > 60) {
          setFaceDetected(false);
          setFaceDetectionWarning("Face not detected. Please ensure your face is visible and the camera is not covered.");
        }
      }
    }
    
    faceMesh.onResults(onResults);
    
    // Store the face mesh in ref BEFORE starting processing
    faceMeshRef.current = faceMesh;

    // Start processing video frames using requestAnimationFrame
    const processFrame = async () => {
      // Check if faceMeshRef is set and matches the current faceMesh instance
      if (videoRef.current && videoRef.current.readyState >= 2 && faceMeshRef.current && meshCanvasRef.current) {
        try {
          await faceMeshRef.current.send({ image: videoRef.current });
        } catch (error) {
          console.error("[LivenessCheck] Error sending frame to face mesh:", error);
        }
        // Continue processing frames as long as faceMeshRef is still set
        if (faceMeshRef.current && videoRef.current) {
          animationFrameIdRef.current = requestAnimationFrame(processFrame);
        }
      }
    };
    
    // Start processing when video is ready
    // Note: Canvas sizing is already done in initFaceMesh before getting context
    // Only start if not already processing
    if (videoRef.current && !isProcessingRef.current) {
      const startProcessing = () => {
        // Double-check guard to prevent race conditions
        if (isProcessingRef.current) {
          console.log("[LivenessCheck] Processing already active, skipping duplicate start");
          return;
        }
        
        if (meshCanvasRef.current && eyeCanvasRef.current && videoRef.current && faceMeshRef.current) {
          isProcessingRef.current = true;
          console.log("[LivenessCheck] Starting frame processing...");
          
          // For Three.js canvas, use display size (clientWidth/Height) not video resolution
          const canvasDisplayWidth = eyeCanvasRef.current.clientWidth || 640;
          const canvasDisplayHeight = eyeCanvasRef.current.clientHeight || 360;
          eyeCanvasRef.current.width = canvasDisplayWidth;
          eyeCanvasRef.current.height = canvasDisplayHeight;
          console.log("[LivenessCheck] Eye canvas sized to:", canvasDisplayWidth, "x", canvasDisplayHeight);
          
          // Update Three.js renderer size to match canvas display size
          if (threeRendererRef.current) {
            threeRendererRef.current.setSize(canvasDisplayWidth, canvasDisplayHeight);
            console.log("[LivenessCheck] Three.js renderer sized to:", canvasDisplayWidth, "x", canvasDisplayHeight);
          }
          
          // Start processing frames immediately
          processFrame();
        } else {
          console.warn("[LivenessCheck] Cannot start processing - missing refs:", {
            meshCanvas: !!meshCanvasRef.current,
            eyeCanvas: !!eyeCanvasRef.current,
            video: !!videoRef.current,
            faceMesh: !!faceMeshRef.current,
          });
        }
      };
      
      if (videoRef.current.readyState >= 2) {
        console.log("[LivenessCheck] Video ready, starting processing immediately");
        startProcessing();
      } else {
        console.log("[LivenessCheck] Waiting for video metadata...");
        videoRef.current.addEventListener("loadedmetadata", startProcessing, { once: true });
      }
    }

    return faceMesh;
  };

  // Initialize face mesh when countdown state is active and refs are available
  // Ensure video metadata is loaded (canvas sizing depends on video dimensions)
  // Once initialized, it will continue running during "recording" state
  useEffect(() => {
    if (state === "countdown" && !faceMeshRef.current) {
      // Wait for video to be ready with metadata before initializing
      const checkAndInit = () => {
        if (
          videoRef.current && 
          videoRef.current.readyState >= 2 && // HAVE_CURRENT_DATA or higher
          videoRef.current.videoWidth > 0 && // Video dimensions available
          meshCanvasRef.current && 
          eyeCanvasRef.current && 
          window.THREE && 
          window.FaceMesh
        ) {
          console.log("[LivenessCheck] Video ready with dimensions:", videoRef.current.videoWidth, "x", videoRef.current.videoHeight);
          console.log("[LivenessCheck] Initializing face mesh and Three.js during countdown...");
          const initializedMesh = initFaceMesh();
          if (!initializedMesh) {
            console.error("[LivenessCheck] Failed to initialize face mesh");
          }
          // Note: faceMeshRef.current is set inside initFaceMesh
        } else {
          console.warn("[LivenessCheck] Not ready yet, will retry:", {
            video: !!videoRef.current,
            videoReady: videoRef.current?.readyState,
            videoWidth: videoRef.current?.videoWidth,
            meshCanvas: !!meshCanvasRef.current,
            eyeCanvas: !!eyeCanvasRef.current,
            THREE: !!window.THREE,
            FaceMesh: !!window.FaceMesh,
          });
          // Retry after a short delay
          setTimeout(checkAndInit, 200);
        }
      };

      // Wait a bit for React to render the countdown screen with canvas refs
      const initTimeout = setTimeout(checkAndInit, 100);

      // Also listen for video metadata if not ready yet
      if (videoRef.current && videoRef.current.readyState < 2) {
        videoRef.current.addEventListener("loadedmetadata", checkAndInit, { once: true });
      }

      return () => {
        clearTimeout(initTimeout);
        if (videoRef.current) {
          videoRef.current.removeEventListener("loadedmetadata", checkAndInit);
        }
      };
    }
  }, [state]);

  const handleStart = async () => {
    if (!mediaPipeLoaded) {
      setError("Face detection library is still loading. Please wait a moment and try again.");
      return;
    }

    // Check if camera is authorized before starting
    if (!cameraAuthorized || !streamRef.current) {
      setError("Please allow camera access to continue. Click 'Start Verification' again after granting permission.");
      // Try to request camera again
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        });
        setCameraAuthorized(true);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          streamRef.current = stream;
        }
      } catch (err: any) {
        setError("Camera access is required. Please allow camera permissions and try again.");
        return;
      }
    }

    // Wait for video to be ready
    await new Promise((resolve) => {
      if (videoRef.current && videoRef.current.readyState >= 2) {
        resolve(undefined);
      } else if (videoRef.current) {
        videoRef.current.addEventListener("loadedmetadata", () => resolve(undefined), { once: true });
      } else {
        setTimeout(resolve, 1000);
      }
    });

    // Reset processing flag before starting
    isProcessingRef.current = false;
    
    // Reset processing flag to allow initialization
    isProcessingRef.current = false;
    
    setState("countdown");
    setError(null);
    setCurrentPromptIndex(0);

    // 3-second countdown
    for (let i = 3; i > 0; i--) {
      setCountdown(i);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    
    // Capture countdown screenshot (after countdown, before prompts start)
    // Capture from video element directly (exclude face mesh overlay)
    // Use retry logic to ensure we capture it
    const captureCountdownScreenshot = (retries = 10) => {
      if (!videoRef.current || !onCountdownScreenshot) {
        if (retries > 0) {
          console.log(`[LivenessCheck] Video ref or callback not ready, retrying countdown screenshot (${retries} retries left)`);
          setTimeout(() => captureCountdownScreenshot(retries - 1), 200);
        } else {
          console.warn("[LivenessCheck] Failed to capture countdown screenshot - video ref or callback not available");
        }
        return;
      }

      const video = videoRef.current;
      const videoWidth = video.videoWidth;
      const videoHeight = video.videoHeight;
      const readyState = video.readyState;

      if (readyState < 2 || videoWidth === 0 || videoHeight === 0) {
        if (retries > 0) {
          console.log(`[LivenessCheck] Video not ready for countdown screenshot (readyState: ${readyState}, dimensions: ${videoWidth}x${videoHeight}), retrying... (${retries} retries left)`);
          setTimeout(() => captureCountdownScreenshot(retries - 1), 200);
        } else {
          console.warn("[LivenessCheck] Failed to capture countdown screenshot - video not ready after retries");
        }
        return;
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
        
        if (ctx) {
          // Draw video frame directly (no mesh overlay)
          ctx.drawImage(video, 0, 0, width, height);
          const screenshot = captureCanvas.toDataURL("image/jpeg", 0.85);
          onCountdownScreenshot(screenshot);
          console.log("[LivenessCheck] ✅ Countdown screenshot captured successfully", {
            width,
            height,
            screenshotLength: screenshot.length
          });
        } else {
          if (retries > 0) {
            console.warn(`[LivenessCheck] Failed to get canvas context for countdown screenshot, retrying... (${retries} retries left)`);
            setTimeout(() => captureCountdownScreenshot(retries - 1), 200);
          } else {
            console.error("[LivenessCheck] Failed to capture countdown screenshot - canvas context creation failed");
          }
        }
      } catch (error) {
        console.error("[LivenessCheck] Error capturing countdown screenshot:", error);
        if (retries > 0) {
          console.log(`[LivenessCheck] Retrying countdown screenshot after error (${retries} retries left)`);
          setTimeout(() => captureCountdownScreenshot(retries - 1), 200);
        }
      }
    };

    // Start capturing countdown screenshot with retries
    // Capture BEFORE changing state to "recording" to ensure video is still available
    captureCountdownScreenshot();
    
    // Small delay to ensure screenshot capture starts before state change
    await new Promise((resolve) => setTimeout(resolve, 100));

    setState("recording");
    
    // Initialize capture canvas for frame capture
    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement("canvas");
      captureCanvasRef.current.width = 1280;
      captureCanvasRef.current.height = 720;
      captureCtxRef.current = captureCanvasRef.current.getContext("2d", { willReadFrequently: true });
    }
    
    // Clear captured frames from previous attempts
    capturedFramesRef.current = [];

    // Start capturing frames during recording
    const fps = 30;
    const frameInterval = 1000 / fps;
    const captureInterval = setInterval(() => {
      if (videoRef.current && captureCtxRef.current && captureCanvasRef.current) {
        try {
          captureCtxRef.current.drawImage(videoRef.current, 0, 0, captureCanvasRef.current.width, captureCanvasRef.current.height);
          const imageData = captureCtxRef.current.getImageData(0, 0, captureCanvasRef.current.width, captureCanvasRef.current.height);
          capturedFramesRef.current.push({
            imageData,
            timestamp: Date.now(),
          });
        } catch (error) {
          console.error("[LivenessCheck] Error capturing frame:", error);
        }
      }
    }, frameInterval);

    // Play sound for first prompt
    playPromptChangeSound();

    // Display prompts sequentially with longer duration
    const promptDuration = getPromptDuration(); // 3 seconds per prompt
    
    // Show first prompt immediately
    for (let i = 0; i < prompts.length; i++) {
      setCurrentPromptIndex(i);
      
      // Play sound when prompt changes (except for first one which already played)
      if (i > 0) {
        playPromptChangeSound();
      }
      
      // Wait for the full duration of each prompt
      await new Promise((resolve) => setTimeout(resolve, promptDuration));
    }
    
    // Stop capturing frames
    clearInterval(captureInterval);
    
    // Wait a bit more after the last prompt to ensure it's captured
    await new Promise((resolve) => setTimeout(resolve, 500));
    
    console.log(`[LivenessCheck] Captured ${capturedFramesRef.current.length} frames during recording`);

    // Stop face mesh processing
    isProcessingRef.current = false;
    if (animationFrameIdRef.current !== null) {
      cancelAnimationFrame(animationFrameIdRef.current);
      animationFrameIdRef.current = null;
    }
    if (faceMeshRef.current) {
      try {
        faceMeshRef.current.close();
      } catch (e) {
        console.error("Error closing face mesh:", e);
      }
      faceMeshRef.current = null;
    }

    // Start processing
    setState("processing");

    try {
      // Use the frames captured during recording instead of capturing new ones
      const livenessResult = await runWebcamLivenessCheckWithFrames(capturedFramesRef.current, prompts, passThreshold);
      setResult(livenessResult);

      // Convert video blob to data URL for upload
      if (livenessResult.videoBlob) {
        const reader = new FileReader();
        reader.onloadend = () => {
          setVideoUrl(reader.result as string);
        };
        reader.readAsDataURL(livenessResult.videoBlob);
      }

      if (livenessResult.passed) {
        setState("success");
        // Upload and complete after a short delay
        setTimeout(() => {
          uploadAndComplete(livenessResult);
        }, 1500);
      } else {
        if (attemptNumber >= maxAttempts) {
          setState("max-attempts");
        } else {
          setState("failed");
        }
      }
    } catch (err: any) {
      console.error("Liveness check error:", err);
      setError(err.message || "Liveness check failed. Please try again.");
      setState("pre-check");
    }
  };

  const uploadAndComplete = async (livenessResult: LivenessResult) => {
    setUploading(true);
    try {
      // Upload liveness check to server
      const response = await fetch(`/api/assessment/${publicUrl}/liveness-check`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          attemptNumber,
          videoDataUrl: videoUrl,
          landmarkStabilityScore: livenessResult.landmarkStabilityScore,
          headMovementScore: livenessResult.headMovementScore,
          depthVarianceScore: livenessResult.depthVarianceScore,
          rppgConfidence: livenessResult.rppgConfidence,
          estimatedHeartRate: livenessResult.estimatedHeartRate,
          finalScore: livenessResult.finalScore,
          passed: livenessResult.passed,
          faceEmbedding: livenessResult.faceEmbedding,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to upload liveness check");
      }

      onComplete(livenessResult);
    } catch (err: any) {
      console.error("Error uploading liveness check:", err);
      setError("Failed to upload liveness check. Please try again.");
      setUploading(false);
    }
  };

  const handleRetry = () => {
    setState("pre-check");
    setError(null);
    setResult(null);
    setCurrentPromptIndex(0);
    setPrompts(generateRandomPrompts());
    setFaceMeshInitialized(false);
    // Reset processing flag to allow re-initialization
    isProcessingRef.current = false;
    if (animationFrameIdRef.current !== null) {
      cancelAnimationFrame(animationFrameIdRef.current);
      animationFrameIdRef.current = null;
    }
    if (faceMeshRef.current) {
      try {
        faceMeshRef.current.close();
      } catch (e) {
        console.error("Error closing face mesh on retry:", e);
      }
      faceMeshRef.current = null;
    }
  };

  if (state === "pre-check") {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-xl p-8 max-w-2xl w-full">
          <div className="text-center mb-6">
            <h2 className="text-2xl font-bold text-gray-900 mb-2">{t("assessment.livenessCheck.title")}</h2>
            <p className="text-gray-600">
              {t("assessment.livenessCheck.description")}
            </p>
          </div>

          <div className="mb-6">
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-4">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium text-amber-900 mb-1">{t("assessment.livenessCheck.important")}</p>
                  <p className="text-sm text-amber-800">
                    {t("assessment.livenessCheck.wellLitHint")}
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-2 text-sm text-gray-700">
              <p className="font-medium">{t("assessment.livenessCheck.whatToExpect")}:</p>
              <ul className="list-disc list-inside space-y-1 ml-2">
                <li>{t("assessment.livenessCheck.expectation1")}</li>
                <li>{t("assessment.livenessCheck.expectation2")}</li>
                <li>{t("assessment.livenessCheck.expectation3")}</li>
                <li>{t("assessment.livenessCheck.attempt", { number: attemptNumber, max: maxAttempts })}</li>
              </ul>
            </div>
          </div>

          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
              {error}
            </div>
          )}

          <div className="flex gap-3">
            <button
              onClick={onCancel}
              className="flex-1 px-6 py-3 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 font-medium"
            >
              {t("assessment.livenessCheck.cancel")}
            </button>
            <button
              onClick={handleStart}
              disabled={!mediaPipeLoaded || !cameraAuthorized}
              className="flex-1 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium disabled:bg-gray-300 disabled:cursor-not-allowed"
            >
              {!mediaPipeLoaded ? t("common.loading") : !cameraAuthorized ? t("assessment.livenessCheck.waitingForCamera") : t("assessment.livenessCheck.startVerification")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (state === "countdown") {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-xl p-8 max-w-2xl w-full text-center">
          <div className="mb-6">
            <div className="relative bg-black rounded-lg overflow-hidden mb-4" style={{ aspectRatio: "16/9" }}>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
                style={{ transform: "scaleX(-1)" }}
              />
              {/* Face mesh overlay canvas - visible during countdown */}
              <canvas
                ref={meshCanvasRef}
                className="absolute top-0 left-0 w-full h-full pointer-events-none"
                style={{ transform: "scaleX(-1)", zIndex: 10 }}
              />
              {/* Three.js eye position indicators canvas - visible during countdown */}
              <canvas
                ref={eyeCanvasRef}
                className="absolute top-0 left-0 w-full h-full pointer-events-none"
                style={{ transform: "scaleX(-1)", zIndex: 11 }}
              />
            </div>
          </div>
          <div className="text-6xl font-bold text-blue-600 mb-4">
            {countdown}
          </div>
          <p className="text-lg text-gray-600">Get ready...</p>
          {!faceMeshInitialized && (
            <p className="text-sm text-gray-500 mt-2">Initializing face detection...</p>
          )}
        </div>
      </div>
    );
  }

  if (state === "recording") {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-xl p-8 max-w-2xl w-full">
          <div className="text-center mb-6">
            <h2 className="text-2xl font-bold text-gray-900 mb-2">Follow the Instructions</h2>
            <p className="text-gray-600">Please perform the action shown below</p>
          </div>

          {/* Prompt displayed outside video frame */}
          <div className="mb-4">
            <div className="bg-blue-600 text-white px-8 py-4 rounded-lg text-2xl font-bold text-center shadow-lg">
              {prompts[currentPromptIndex]}
            </div>
            <p className="text-center text-sm text-gray-600 mt-2">
              Prompt {currentPromptIndex + 1} of {prompts.length}
            </p>
          </div>

          {/* Video preview with mesh overlay */}
          <div className="mb-6">
            <div className="relative bg-black rounded-lg overflow-hidden" style={{ aspectRatio: "16/9" }}>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
                style={{ transform: "scaleX(-1)" }}
              />
              {/* Face mesh overlay canvas */}
              <canvas
                ref={meshCanvasRef}
                className="absolute top-0 left-0 w-full h-full pointer-events-none"
                style={{ transform: "scaleX(-1)", zIndex: 10 }}
              />
              {/* Three.js eye position indicators canvas */}
              <canvas
                ref={eyeCanvasRef}
                className="absolute top-0 left-0 w-full h-full pointer-events-none"
                style={{ transform: "scaleX(-1)", zIndex: 11 }}
              />
              {/* Face detection status overlay - only show "No Face Detected" if actually missing for a while */}
              {faceDetected ? (
                <div className="absolute top-2 left-2 right-2">
                  <div className="bg-green-500 text-white px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-2">
                    <div className="w-2 h-2 bg-white rounded-full animate-pulse"></div>
                    Face Detected
                  </div>
                </div>
              ) : faceDetectionRef.current.consecutiveMisses > 30 ? (
                <div className="absolute top-2 left-2 right-2">
                  <div className="bg-red-500 text-white px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-2">
                    <div className="w-2 h-2 bg-white rounded-full"></div>
                    No Face Detected
                  </div>
                </div>
              ) : null}
            </div>
            {faceDetectionWarning && (
              <div className="mt-2 p-2 bg-red-50 border border-red-200 rounded text-red-700 text-sm text-center">
                {faceDetectionWarning}
              </div>
            )}
          </div>

          <div className="text-center text-sm text-gray-600">
            <p>Recording in progress... Please follow the instruction above.</p>
            {!faceDetected && (
              <p className="text-red-600 font-semibold mt-1">
                ⚠️ Face must be visible throughout verification
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (state === "processing") {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-xl p-8 max-w-2xl w-full text-center">
          <Loader2 className="w-12 h-12 text-blue-600 animate-spin mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-gray-900 mb-2">{t("assessment.livenessCheck.processingVerification")}</h2>
          <p className="text-gray-600">{t("assessment.livenessCheck.analyzingVideo")}</p>
        </div>
      </div>
    );
  }

  if (state === "success") {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-xl p-8 max-w-2xl w-full text-center">
          <CheckCircle className="w-16 h-16 text-green-600 mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-gray-900 mb-2">{t("assessment.livenessCheck.verificationSuccessful")}</h2>
          <p className="text-gray-600 mb-4">{t("assessment.livenessCheck.passedLivenessCheck")}</p>
          {uploading && (
            <div className="flex items-center justify-center gap-2 text-sm text-gray-600">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{t("assessment.livenessCheck.uploadingResults")}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (state === "failed") {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-xl p-8 max-w-2xl w-full">
          <div className="text-center mb-6">
            <AlertCircle className="w-16 h-16 text-amber-600 mx-auto mb-4" />
            <h2 className="text-2xl font-bold text-gray-900 mb-2">{t("assessment.livenessCheck.verificationFailed")}</h2>
            <p className="text-gray-600 mb-4">
              {t("assessment.livenessCheck.livenessCheckDidNotPass")}
            </p>
            {result && (
              <div className="bg-gray-50 rounded-lg p-4 mb-4 text-left">
                <p className="text-sm font-medium text-gray-700 mb-2">Score Breakdown:</p>
                <div className="space-y-1 text-sm text-gray-600">
                  <p>Final Score: {(result.finalScore * 100).toFixed(1)}%</p>
                  <p>Required: {(passThreshold * 100).toFixed(1)}%</p>
                </div>
              </div>
            )}
          </div>

          <div className="flex gap-3">
            <button
              onClick={onCancel}
              className="flex-1 px-6 py-3 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 font-medium"
            >
              {t("assessment.livenessCheck.cancel")}
            </button>
            <button
              onClick={handleRetry}
              className="flex-1 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium"
            >
              {t("assessment.livenessCheck.tryAgain")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (state === "max-attempts") {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-xl p-8 max-w-2xl w-full text-center">
          <AlertCircle className="w-16 h-16 text-red-600 mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-gray-900 mb-2">{t("assessment.livenessCheck.maximumAttemptsReached")}</h2>
          <p className="text-gray-600 mb-4">
            {t("assessment.livenessCheck.maxAttemptsMessage", { max: maxAttempts })}
          </p>
          <button
            onClick={onCancel}
            className="px-6 py-3 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 font-medium"
          >
            {t("assessment.livenessCheck.goBack")}
          </button>
        </div>
      </div>
    );
  }

  return null;
}
