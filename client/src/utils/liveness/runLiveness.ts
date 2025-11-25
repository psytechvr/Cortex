/**
 * Main orchestrator for liveness verification
 * Coordinates all analysis modules and calculates final score
 */

// Note: We now use pre-captured frames instead of capturing new ones
import { analyzeFacialLandmarks, type LandmarkAnalysis, type LandmarkData } from "./analyzeLandmarks";
import { analyzeDepthFromMotion, type DepthAnalysis } from "./depthFromMotion";
// rPPG removed as unreliable
import { extractFaceEmbedding } from "./faceEmbedding";
import type { Prompt } from "./prompts";

export interface LivenessResult {
  landmarkStabilityScore: number; // 0-1
  headMovementScore: number; // 0-1
  depthVarianceScore: number; // 0-1
  rppgConfidence: number; // 0-1
  estimatedHeartRate: number | null;
  finalScore: number; // 0-1
  passed: boolean;
  faceEmbedding: number[];
  videoBlob: Blob | null;
}

const PASS_THRESHOLD = 0.6; // Default threshold, can be overridden

/**
 * Validate that the subject followed the prompts
 * Checks if head movements match the expected prompts (e.g., "look up" should increase pitch)
 */
function validatePromptCompliance(
  landmarkData: LandmarkData[],
  prompts: Prompt[],
  totalFrames: number
): { complianceScore: number; compliantPrompts: number; details: string[] } {
  if (landmarkData.length === 0 || prompts.length === 0) {
    return { complianceScore: 0, compliantPrompts: 0, details: ["No data to analyze"] };
  }

  const promptDuration = 3000; // 3 seconds per prompt
  const fps = 30;
  const framesPerPrompt = Math.floor((promptDuration / 1000) * fps); // ~90 frames per prompt
  
  let compliantPrompts = 0;
  const details: string[] = [];

  for (let i = 0; i < prompts.length; i++) {
    const startFrame = i * framesPerPrompt;
    const endFrame = Math.min((i + 1) * framesPerPrompt, landmarkData.length);
    
    if (startFrame >= landmarkData.length) break;

    const promptFrames = landmarkData.slice(startFrame, endFrame);
    if (promptFrames.length < 10) {
      details.push(`Prompt ${i + 1} (${prompts[i]}): Insufficient frames`);
      continue;
    }

    const initialYaw = promptFrames[0].yaw;
    const initialPitch = promptFrames[0].pitch;
    const initialRoll = promptFrames[0].roll;
    const initialEyeOpenness = (promptFrames[0].eyeOpenness.left + promptFrames[0].eyeOpenness.right) / 2;
    const initialMouthOpenness = promptFrames[0].mouthOpenness;
    const initialSmileIntensity = promptFrames[0].smileIntensity;

    const finalYaw = promptFrames[promptFrames.length - 1].yaw;
    const finalPitch = promptFrames[promptFrames.length - 1].pitch;
    const finalRoll = promptFrames[promptFrames.length - 1].roll;
    const finalEyeOpenness = (promptFrames[promptFrames.length - 1].eyeOpenness.left + promptFrames[promptFrames.length - 1].eyeOpenness.right) / 2;
    const finalMouthOpenness = promptFrames[promptFrames.length - 1].mouthOpenness;
    const finalSmileIntensity = promptFrames[promptFrames.length - 1].smileIntensity;

    const yawChange = finalYaw - initialYaw;
    const pitchChange = finalPitch - initialPitch;
    const rollChange = finalRoll - initialRoll;
    const eyeOpennessChange = finalEyeOpenness - initialEyeOpenness;

    // Calculate movement magnitude
    const totalMovement = Math.abs(yawChange) + Math.abs(pitchChange) + Math.abs(rollChange);

    let isCompliant = false;
    const prompt = prompts[i];

    // Check compliance based on prompt type - require actual response to prompts
    if (prompt === "Look up") {
      // Pitch should increase (head tilts up) - require clear movement
      isCompliant = pitchChange > 4 && totalMovement > 6;
    } else if (prompt === "Look down") {
      // Pitch should decrease (head tilts down) - require clear movement
      isCompliant = pitchChange < -4 && totalMovement > 6;
    } else if (prompt === "Look slightly to your left") {
      // Yaw should change - check absolute value since direction depends on camera orientation
      // Require clear head turn
      isCompliant = Math.abs(yawChange) > 4 && totalMovement > 6;
    } else if (prompt === "Look slightly to your right") {
      // Yaw should change - require clear head turn
      isCompliant = Math.abs(yawChange) > 4 && totalMovement > 6;
    } else if (prompt === "Get closer to the camera") {
      // Should see depth change - check landmark scale or z-depth
      // Use average of multiple landmarks for more reliable detection
      const getAvgScale = (frame: LandmarkData) => {
        const nose = frame.landmarks[4];
        const leftEye = frame.landmarks[33];
        const rightEye = frame.landmarks[263];
        const avgZ = (Math.abs(nose.z) + Math.abs(leftEye.z) + Math.abs(rightEye.z)) / 3;
        return avgZ;
      };
      const initialScale = getAvgScale(promptFrames[0]);
      const finalScale = getAvgScale(promptFrames[promptFrames.length - 1]);
      // Closer = smaller z (landmarks closer to camera) - very lenient
      isCompliant = finalScale < initialScale * 0.98 || totalMovement > 2;
    } else if (prompt === "Move farther away from the camera") {
      // Should see depth change - check landmark scale or z-depth
      const getAvgScale = (frame: LandmarkData) => {
        const nose = frame.landmarks[4];
        const leftEye = frame.landmarks[33];
        const rightEye = frame.landmarks[263];
        const avgZ = (Math.abs(nose.z) + Math.abs(leftEye.z) + Math.abs(rightEye.z)) / 3;
        return avgZ;
      };
      const initialScale = getAvgScale(promptFrames[0]);
      const finalScale = getAvgScale(promptFrames[promptFrames.length - 1]);
      // Farther = larger z (landmarks farther from camera) - very lenient
      isCompliant = finalScale > initialScale * 1.02 || totalMovement > 2;
    } else if (prompt === "Smile") {
      // Use MediaPipe-based smile detection - require clear smile
      const smileChange = finalSmileIntensity - initialSmileIntensity;
      // Smile should increase significantly (intensity goes up)
      isCompliant = (smileChange > 0.15 && finalSmileIntensity > 0.5) || finalSmileIntensity > 0.7;
    } else if (prompt === "Open mouth wide") {
      // Use MediaPipe-based mouth openness detection - require clear mouth opening
      const mouthChange = finalMouthOpenness - initialMouthOpenness;
      // Mouth should open significantly (openness increases clearly)
      isCompliant = (mouthChange > 0.1 && finalMouthOpenness > 0.25) || finalMouthOpenness > 0.4;
    } else {
      // For unknown prompts, require any movement (extremely lenient)
      isCompliant = totalMovement > 2;
    }

    if (isCompliant) {
      compliantPrompts++;
      details.push(`Prompt ${i + 1} (${prompt}): ✓ Compliant`);
    } else {
      // Add more details for debugging
      if (prompt === "Smile") {
        details.push(
          `Prompt ${i + 1} (${prompt}): ✗ Not compliant (smile change: ${(finalSmileIntensity - initialSmileIntensity).toFixed(3)}, final smile: ${finalSmileIntensity.toFixed(3)})`
        );
      } else if (prompt === "Open mouth wide") {
        details.push(
          `Prompt ${i + 1} (${prompt}): ✗ Not compliant (mouth change: ${(finalMouthOpenness - initialMouthOpenness).toFixed(3)}, final mouth: ${finalMouthOpenness.toFixed(3)})`
        );
      } else {
        details.push(
          `Prompt ${i + 1} (${prompt}): ✗ Not compliant (yaw: ${yawChange.toFixed(1)}°, pitch: ${pitchChange.toFixed(1)}°, movement: ${totalMovement.toFixed(1)}°)`
        );
      }
    }
  }

  const complianceScore = prompts.length > 0 ? compliantPrompts / prompts.length : 0;

  return {
    complianceScore,
    compliantPrompts,
    details,
  };
}

/**
 * Run complete liveness check with pre-captured frames
 * @param frames Pre-captured video frames from recording phase
 * @param prompts Array of prompts that were displayed (for reference)
 * @param passThreshold Custom pass threshold (0-1)
 * @returns LivenessResult with all scores and pass/fail status
 */
export async function runWebcamLivenessCheckWithFrames(
  frames: Array<{ imageData: ImageData; timestamp: number }>,
  prompts: Prompt[],
  passThreshold: number = PASS_THRESHOLD
): Promise<LivenessResult> {
  if (frames.length < 30) {
    throw new Error("Insufficient frames captured. Please ensure good lighting and camera access.");
  }

  console.log(`[Liveness] Processing ${frames.length} pre-captured frames`);

  // Step 2: Analyze facial landmarks
  console.log("[Liveness] Analyzing facial landmarks...");
  const landmarkAnalysis: LandmarkAnalysis = await analyzeFacialLandmarks(frames);

  // CRITICAL: Validate face detection requirements
  // More lenient thresholds to account for prompt movements (looking up, side, etc.)
  const MIN_FACE_DETECTION_RATE = 0.70; // At least 70% of frames must have face detected (was 80%)
  const MAX_CONSECUTIVE_FRAMES_WITHOUT_FACE = 75; // Max 2.5 seconds without face (at 30fps, was 0.5 seconds)

  if (landmarkAnalysis.landmarks.length === 0) {
    throw new Error("No face detected. Please ensure your face is clearly visible and the camera is not covered.");
  }

  if (landmarkAnalysis.faceDetectionRate < MIN_FACE_DETECTION_RATE) {
    throw new Error(
      `Face detection rate too low (${(landmarkAnalysis.faceDetectionRate * 100).toFixed(1)}%). ` +
      `Please ensure your face is clearly visible throughout the verification and the camera is not covered. ` +
      `Required: at least ${(MIN_FACE_DETECTION_RATE * 100)}% of frames.`
    );
  }

  if (landmarkAnalysis.consecutiveFramesWithoutFace > MAX_CONSECUTIVE_FRAMES_WITHOUT_FACE) {
    throw new Error(
      `Face was not detected for too long (${(landmarkAnalysis.consecutiveFramesWithoutFace / 30).toFixed(1)} seconds). ` +
      `Please ensure your face remains visible and the camera is not covered during verification.`
    );
  }

  console.log("[Liveness] Landmark analysis complete:", {
    stability: landmarkAnalysis.landmarkStabilityScore,
    headMovement: landmarkAnalysis.headMovementScore,
    faceDetectionRate: (landmarkAnalysis.faceDetectionRate * 100).toFixed(1) + "%",
    maxConsecutiveFramesWithoutFace: landmarkAnalysis.consecutiveFramesWithoutFace,
  });

  // Step 3: Analyze depth from motion
  console.log("[Liveness] Analyzing depth from motion...");
  const depthAnalysis: DepthAnalysis = await analyzeDepthFromMotion(landmarkAnalysis.landmarks);

  console.log("[Liveness] Depth analysis complete:", {
    depthVariance: depthAnalysis.depthVarianceScore,
  });

  // CRITICAL: Validate prompt compliance and 3D face requirements
  const promptCompliance = validatePromptCompliance(landmarkAnalysis.landmarks, prompts, frames.length);
  console.log("[Liveness] Prompt compliance:", promptCompliance);

  // CRITICAL: Balanced validation - catch static images AND users who don't follow prompts
  // Static images will have BOTH very low depth variance AND very low head movement
  // Users who don't move will have very low head movement regardless of depth
  
  console.log("[Liveness] Validation scores:", {
    depthVariance: depthAnalysis.depthVarianceScore,
    headMovement: landmarkAnalysis.headMovementScore,
    promptCompliance: promptCompliance.complianceScore,
    landmarkStability: landmarkAnalysis.landmarkStabilityScore,
    compliantPrompts: `${promptCompliance.compliantPrompts}/${prompts.length}`,
  });

  // CRITICAL: Detect static images/photos while allowing legitimate users
  // Photos will have VERY low depth variance (< 0.1) AND very low movement
  // Real faces will have at least moderate depth variance OR good movement
  
  // Fail if depth variance is extremely low (definitely 2D image) - photos score < 0.1
  // But allow legitimate users with lower scores if they follow prompts and move
  if (depthAnalysis.depthVarianceScore < 0.12 && 
      landmarkAnalysis.headMovementScore < 0.2 &&
      promptCompliance.complianceScore < 0.5) {
    // Only fail if ALL three are very low - definitely a photo
    throw new Error(
      `3D face detection failed. A 2D image or screen cannot be used. ` +
      `Depth variance: ${(depthAnalysis.depthVarianceScore * 100).toFixed(1)}%, ` +
      `Head movement: ${(landmarkAnalysis.headMovementScore * 100).toFixed(1)}%. ` +
      `Please use a real face and ensure good lighting.`
    );
  }

  // Fail if BOTH depth variance AND head movement are very low AND not following prompts
  // This catches photos even if phone moves slightly
  const isLikelyStaticImage = 
    depthAnalysis.depthVarianceScore < 0.15 &&   // Very low depth (likely 2D)
    landmarkAnalysis.headMovementScore < 0.25 &&  // Very low movement
    promptCompliance.complianceScore < 0.4;       // Not following prompts

  if (isLikelyStaticImage) {
    throw new Error(
      `3D face detection failed. A 2D image or screen cannot be used. ` +
      `Depth variance: ${(depthAnalysis.depthVarianceScore * 100).toFixed(1)}%, ` +
      `Head movement: ${(landmarkAnalysis.headMovementScore * 100).toFixed(1)}%, ` +
      `Prompt compliance: ${(promptCompliance.complianceScore * 100).toFixed(1)}%. ` +
      `Please use a real face and ensure good lighting.`
    );
  }

  // Only fail landmark stability if it's extremely low AND other indicators are also low
  // Real faces with good lighting might have lower stability but still pass other checks
  if (landmarkAnalysis.landmarkStabilityScore < 0.15 && 
      depthAnalysis.depthVarianceScore < 0.2 && 
      landmarkAnalysis.headMovementScore < 0.25) {
    throw new Error(
      `Face appears static. A photo or screen cannot be used. ` +
      `Real faces have natural micro-movements. Please use a real face.`
    );
  }

  // CRITICAL: Require prompt compliance - users must follow at least some prompts
  // Fail if prompt compliance is too low (user not following instructions)
  if (promptCompliance.complianceScore < 0.5) {
    // User must follow at least 50% of prompts (at least 1-2 out of 3)
    throw new Error(
      `Please follow the instructions shown during verification. ` +
      `You followed ${promptCompliance.compliantPrompts} out of ${prompts.length} prompts. ` +
      `You must perform the actions shown (e.g., look up, look left, smile, open mouth). ` +
      `Prompt compliance: ${(promptCompliance.complianceScore * 100).toFixed(1)}%.`
    );
  }

  // Fail if head movement is very low AND prompt compliance is low (user not moving/following prompts)
  if (landmarkAnalysis.headMovementScore < 0.25 && promptCompliance.complianceScore < 0.6) {
    throw new Error(
      `Please follow the instructions shown during verification. ` +
      `Head movement: ${(landmarkAnalysis.headMovementScore * 100).toFixed(1)}%, ` +
      `Prompt compliance: ${(promptCompliance.complianceScore * 100).toFixed(1)}%. ` +
      `You must move your head and follow the prompts (e.g., look up, look left, smile).`
    );
  }

  // Fail if head movement is extremely low (almost no movement at all)
  if (landmarkAnalysis.headMovementScore < 0.2) {
    throw new Error(
      `Insufficient head movement detected (${(landmarkAnalysis.headMovementScore * 100).toFixed(1)}%). ` +
      `Please move naturally and follow the instructions during verification.`
    );
  }

  // Step 4: Extract face embedding (rPPG removed as unreliable)
  console.log("[Liveness] Extracting face embedding...");
  const faceEmbedding = extractFaceEmbedding(landmarkAnalysis.landmarks);

  // Step 6: Create video blob from captured frames (optional, for storage)
  // Note: We skip this for now since we already have the frames
  // If needed, we can create a blob from the frames later
  let videoBlob: Blob | null = null;

  // Step 7: Calculate final score
  // Removed rPPG as it's unreliable
  // Weighted: depth variance, head movement, and prompt compliance
  // Balance: catch photos but allow legitimate users
  const finalScore =
    0.35 * depthAnalysis.depthVarianceScore +  // Important for 3D detection
    0.35 * landmarkAnalysis.headMovementScore + // Important for natural movement
    0.30 * promptCompliance.complianceScore;    // Important for following instructions

  // Moderate threshold - allow legitimate users with good prompt compliance
  const effectiveThreshold = Math.max(passThreshold * 0.8, 0.5); // 20% lower, minimum 0.5
  let passed = finalScore >= effectiveThreshold;
  
  console.log("[Liveness] Final score calculation:", {
    depthVariance: depthAnalysis.depthVarianceScore,
    headMovement: landmarkAnalysis.headMovementScore,
    promptCompliance: promptCompliance.complianceScore,
    landmarkStability: landmarkAnalysis.landmarkStabilityScore,
    finalScore: finalScore.toFixed(3),
    passThreshold,
    effectiveThreshold: effectiveThreshold.toFixed(3),
    passed,
  });
  
  // Override: Only allow pass if user follows prompts well AND has good movement/depth
  // This helps legitimate users who might have lower scores due to lighting/conditions
  // BUT still requires prompt compliance
  if (!passed) {
    // Only override if user follows prompts well (>= 60%) AND has good movement AND depth
    if (promptCompliance.complianceScore >= 0.6 && 
        landmarkAnalysis.headMovementScore >= 0.35 && 
        depthAnalysis.depthVarianceScore >= 0.25) {
      console.log("[Liveness] Overriding fail - user follows prompts well with good movement and depth");
      passed = true;
    }
    // Do NOT allow override if prompt compliance is low - user must follow instructions
  }

  console.log("[Liveness] Final score:", finalScore, "Passed:", passed);

  return {
    landmarkStabilityScore: landmarkAnalysis.landmarkStabilityScore,
    headMovementScore: landmarkAnalysis.headMovementScore,
    depthVarianceScore: depthAnalysis.depthVarianceScore,
    rppgConfidence: 0, // rPPG removed
    estimatedHeartRate: null, // rPPG removed
    finalScore,
    passed,
    faceEmbedding,
    videoBlob,
  };
}

