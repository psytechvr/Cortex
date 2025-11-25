/**
 * Analyze facial landmarks using MediaPipe FaceMesh
 */

export interface LandmarkData {
  landmarks: Array<{ x: number; y: number; z: number }>;
  yaw: number; // Head rotation around Y-axis (left-right)
  pitch: number; // Head rotation around X-axis (up-down)
  roll: number; // Head rotation around Z-axis (tilt)
  eyeOpenness: {
    left: number;
    right: number;
  };
  mouthOpenness: number; // 0-1, mouth open ratio (height/width)
  smileIntensity: number; // 0-1, smile intensity based on mouth corner positions
}

export interface LandmarkAnalysis {
  landmarkStabilityScore: number; // 0-1, higher = more natural movement
  headMovementScore: number; // 0-1, rewards subtle natural motion
  landmarks: LandmarkData[];
  faceDetectionRate: number; // 0-1, percentage of frames where face was detected
  consecutiveFramesWithoutFace: number; // Maximum consecutive frames without face detection
}

// MediaPipe FaceMesh landmark indices for key features
const LEFT_EYE_INDICES = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
const RIGHT_EYE_INDICES = [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398];
const MOUTH_OUTER_INDICES = [61, 146, 91, 181, 84, 17, 314, 405, 320, 307, 375, 321, 308, 324, 318, 13, 82, 81, 80, 78, 95, 88, 178, 87, 14, 317, 402, 318, 324];
const LEFT_MOUTH_CORNER = 61;
const RIGHT_MOUTH_CORNER = 291;
const UPPER_LIP_CENTER = 13;
const LOWER_LIP_CENTER = 14;
const NOSE_TIP = 4;
const CHIN = 18;
const FOREHEAD = 10;

/**
 * Calculate head orientation (yaw, pitch, roll) from facial landmarks
 * Note: Landmarks are in camera coordinate space (not mirrored), but video display is mirrored
 * So we need to account for this when calculating yaw (left-right movement)
 */
function calculateHeadOrientation(landmarks: Array<{ x: number; y: number; z: number }>): {
  yaw: number;
  pitch: number;
  roll: number;
} {
  if (landmarks.length < 468) {
    return { yaw: 0, pitch: 0, roll: 0 };
  }

  // Use key facial points for orientation calculation
  const noseTip = landmarks[NOSE_TIP];
  const chin = landmarks[CHIN];
  const forehead = landmarks[FOREHEAD];
  const leftEye = landmarks[33];
  const rightEye = landmarks[263];

  // Calculate roll (tilt) from eye alignment
  const eyeVector = {
    x: rightEye.x - leftEye.x,
    y: rightEye.y - leftEye.y,
  };
  const roll = Math.atan2(eyeVector.y, eyeVector.x) * (180 / Math.PI);

  // Calculate pitch (up-down) from nose to forehead/chin
  const verticalVector = {
    x: forehead.x - chin.x,
    y: forehead.y - chin.y,
    z: forehead.z - chin.z,
  };
  const pitch = Math.atan2(verticalVector.y, Math.sqrt(verticalVector.x ** 2 + verticalVector.z ** 2)) * (180 / Math.PI);

  // Calculate yaw (left-right) from nose position relative to face center
  // IMPORTANT: Since the video display is mirrored, we need to account for this
  // In camera space: when user turns left, nose moves left (lower X) = negative yaw
  // In mirrored display: when user turns left (from their view), it appears as right
  // So we negate the yaw to match what the user sees
  const faceCenterX = (leftEye.x + rightEye.x) / 2;
  const yaw = -Math.atan2(noseTip.x - faceCenterX, Math.abs(noseTip.z)) * (180 / Math.PI);

  return { yaw, pitch, roll };
}

/**
 * Calculate eye openness ratio
 */
function calculateEyeOpenness(
  landmarks: Array<{ x: number; y: number; z: number }>,
  eyeIndices: number[]
): number {
  if (landmarks.length < 468 || eyeIndices.length === 0) {
    return 0;
  }

  // Get eye landmark points
  const eyePoints = eyeIndices.map((idx) => landmarks[idx]);
  
  // Calculate eye height (vertical distance between top and bottom points)
  const topY = Math.min(...eyePoints.map((p) => p.y));
  const bottomY = Math.max(...eyePoints.map((p) => p.y));
  const eyeHeight = Math.abs(topY - bottomY);

  // Calculate eye width (horizontal distance)
  const leftX = Math.min(...eyePoints.map((p) => p.x));
  const rightX = Math.max(...eyePoints.map((p) => p.x));
  const eyeWidth = Math.abs(rightX - leftX);

  // Openness ratio (height/width)
  return eyeWidth > 0 ? eyeHeight / eyeWidth : 0;
}

/**
 * Calculate mouth openness ratio using MediaPipe landmarks
 */
function calculateMouthOpenness(
  landmarks: Array<{ x: number; y: number; z: number }>
): number {
  if (landmarks.length < 468) {
    return 0;
  }

  // Get mouth landmark points
  const mouthPoints = MOUTH_OUTER_INDICES.map((idx) => landmarks[idx]).filter(p => p !== undefined);
  
  if (mouthPoints.length === 0) {
    return 0;
  }

  // Calculate mouth height (vertical distance)
  const topY = Math.min(...mouthPoints.map((p) => p.y));
  const bottomY = Math.max(...mouthPoints.map((p) => p.y));
  const mouthHeight = Math.abs(topY - bottomY);

  // Calculate mouth width (horizontal distance)
  const leftX = Math.min(...mouthPoints.map((p) => p.x));
  const rightX = Math.max(...mouthPoints.map((p) => p.x));
  const mouthWidth = Math.abs(rightX - leftX);

  // Openness ratio (height/width) - higher = more open
  return mouthWidth > 0 ? mouthHeight / mouthWidth : 0;
}

/**
 * Calculate smile intensity using MediaPipe landmarks
 * Uses mouth corner positions relative to mouth center
 */
function calculateSmileIntensity(
  landmarks: Array<{ x: number; y: number; z: number }>
): number {
  if (landmarks.length < 468) {
    return 0;
  }

  const leftCorner = landmarks[LEFT_MOUTH_CORNER];
  const rightCorner = landmarks[RIGHT_MOUTH_CORNER];
  const upperLip = landmarks[UPPER_LIP_CENTER];
  const lowerLip = landmarks[LOWER_LIP_CENTER];

  if (!leftCorner || !rightCorner || !upperLip || !lowerLip) {
    return 0;
  }

  // Calculate mouth center Y position
  const mouthCenterY = (upperLip.y + lowerLip.y) / 2;
  
  // Calculate corner positions
  const leftCornerY = leftCorner.y;
  const rightCornerY = rightCorner.y;
  const avgCornerY = (leftCornerY + rightCornerY) / 2;
  
  // In a smile, corners are pulled up relative to center
  // Calculate how much corners are above center (smile indicator)
  const cornerOffset = mouthCenterY - avgCornerY;
  
  // Calculate mouth width (smile also widens mouth)
  const mouthWidth = Math.sqrt(
    Math.pow(rightCorner.x - leftCorner.x, 2) +
    Math.pow(rightCorner.y - leftCorner.y, 2)
  );
  
  // Normalize to 0-1 range (smile intensity)
  // Positive offset = corners above center = smile
  // Combine corner position and mouth width for better detection
  const positionScore = Math.min(1, Math.max(0, (cornerOffset * 20) + 0.3));
  const widthScore = Math.min(1, Math.max(0, (mouthWidth - 0.05) * 10));
  
  // Average of position and width scores
  const smileIntensity = (positionScore + widthScore) / 2;
  
  return Math.min(1, Math.max(0, smileIntensity));
}

/**
 * Analyze landmark stability across frames
 * Detects natural micro-movements vs static/artificial faces
 */
function analyzeLandmarkStability(landmarkData: LandmarkData[]): number {
  if (landmarkData.length < 2) {
    return 0;
  }

  // Calculate variance in landmark positions across frames
  const variances: number[] = [];
  
  // Sample key landmarks (nose, eyes, mouth corners)
  const keyLandmarkIndices = [4, 33, 263, 61, 291]; // nose tip, left eye, right eye, mouth corners
  
  for (let i = 1; i < landmarkData.length; i++) {
    const prev = landmarkData[i - 1];
    const curr = landmarkData[i];

    let frameVariance = 0;
    for (const idx of keyLandmarkIndices) {
      if (prev.landmarks[idx] && curr.landmarks[idx]) {
        const dx = curr.landmarks[idx].x - prev.landmarks[idx].x;
        const dy = curr.landmarks[idx].y - prev.landmarks[idx].y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        frameVariance += distance;
      }
    }
    variances.push(frameVariance / keyLandmarkIndices.length);
  }

  // Calculate coefficient of variation
  const meanVariance = variances.reduce((a, b) => a + b, 0) / variances.length;
  const varianceOfVariance = variances.reduce((sum, v) => sum + Math.pow(v - meanVariance, 2), 0) / variances.length;
  const stdDev = Math.sqrt(varianceOfVariance);
  const coefficientOfVariation = meanVariance > 0 ? stdDev / meanVariance : 0;

  // Higher variation = more natural movement
  // Score: 0 (static/photo) to 1 (natural micro-movements)
  // Stricter scoring - photos will have very low variation
  // Real faces have natural micro-movements, photos don't
  const stabilityScore = Math.min(1, Math.max(0, coefficientOfVariation * 2.5));
  
  // Photos will have very low meanVariance (< 0.0005)
  // Real faces will have higher meanVariance (> 0.001)
  if (meanVariance < 0.0005) {
    // Very low variance = likely static photo
    return Math.min(0.2, stabilityScore);
  } else if (meanVariance < 0.001) {
    // Low variance = possibly photo
    return Math.min(0.4, stabilityScore);
  }
  
  // Real faces with natural movement
  return Math.max(0.3, stabilityScore);
}

/**
 * Analyze head movement patterns
 * Rewards subtle natural motion, penalizes perfectly static or overly dramatic movement
 */
function analyzeHeadMovement(landmarkData: LandmarkData[]): number {
  if (landmarkData.length < 2) {
    return 0;
  }

  const yawDeltas: number[] = [];
  const pitchDeltas: number[] = [];
  const rollDeltas: number[] = [];

  for (let i = 1; i < landmarkData.length; i++) {
    const prev = landmarkData[i - 1];
    const curr = landmarkData[i];

    yawDeltas.push(Math.abs(curr.yaw - prev.yaw));
    pitchDeltas.push(Math.abs(curr.pitch - prev.pitch));
    rollDeltas.push(Math.abs(curr.roll - prev.roll));
  }

  // Calculate average movement per frame
  const avgYawDelta = yawDeltas.reduce((a, b) => a + b, 0) / yawDeltas.length;
  const avgPitchDelta = pitchDeltas.reduce((a, b) => a + b, 0) / pitchDeltas.length;
  const avgRollDelta = rollDeltas.reduce((a, b) => a + b, 0) / rollDeltas.length;

  // Total average movement
  const avgMovement = (avgYawDelta + avgPitchDelta + avgRollDelta) / 3;

  // Score: 0 (no movement/static image) to 1 (natural movement)
  // More lenient scoring to allow legitimate users
  // Optimal range: 0.05-5 degrees per frame
  let score = 0;
  if (avgMovement < 0.05) {
    // Very static - likely a photo or screen
    score = avgMovement * 8; // Scale 0-0.4 (more lenient)
  } else if (avgMovement >= 0.05 && avgMovement <= 5) {
    // Natural range - more generous
    score = 0.4 + (avgMovement - 0.05) * 0.12; // Scale 0.4-1.0
  } else {
    // Very dramatic movement - still acceptable
    score = Math.max(0.7, 1 - (avgMovement - 5) * 0.03); // Scale 1.0 down to 0.7
  }

  console.log("[HeadMovement] avgMovement:", avgMovement, "score:", score);

  return Math.min(1, Math.max(0, score));
}

/**
 * Process frames and extract landmarks using MediaPipe FaceMesh
 */
export async function analyzeFacialLandmarks(frames: Array<{ imageData: ImageData; timestamp: number }>): Promise<LandmarkAnalysis> {
  // Ensure MediaPipe is loaded
  if (!window.FaceMesh) {
    throw new Error("MediaPipe FaceMesh not loaded");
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

  const landmarkData: LandmarkData[] = [];
  let framesWithFace = 0;
  let framesWithoutFace = 0;
  let maxConsecutiveFramesWithoutFace = 0;
  let currentConsecutiveFramesWithoutFace = 0;

  // Process each frame
  for (const frame of frames) {
    let faceDetected = false;
    
    await new Promise<void>((resolve) => {
      faceMesh.onResults((results: any) => {
        if (results.multiFaceLandmarks && results.multiFaceLandmarks.length > 0) {
          const landmarks = results.multiFaceLandmarks[0];
          
          // Validate that we have enough landmarks (468 for full face mesh)
          if (landmarks.length >= 468) {
            const orientation = calculateHeadOrientation(landmarks);
            const leftEyeOpenness = calculateEyeOpenness(landmarks, LEFT_EYE_INDICES);
            const rightEyeOpenness = calculateEyeOpenness(landmarks, RIGHT_EYE_INDICES);
            const mouthOpenness = calculateMouthOpenness(landmarks);
            const smileIntensity = calculateSmileIntensity(landmarks);

            landmarkData.push({
              landmarks,
              ...orientation,
              eyeOpenness: {
                left: leftEyeOpenness,
                right: rightEyeOpenness,
              },
              mouthOpenness,
              smileIntensity,
            });
            
            faceDetected = true;
            framesWithFace++;
            currentConsecutiveFramesWithoutFace = 0; // Reset counter
          } else {
            // Partial face detection - treat as no face
            faceDetected = false;
          }
        } else {
          faceDetected = false;
        }
        
        if (!faceDetected) {
          framesWithoutFace++;
          currentConsecutiveFramesWithoutFace++;
          maxConsecutiveFramesWithoutFace = Math.max(maxConsecutiveFramesWithoutFace, currentConsecutiveFramesWithoutFace);
        }
        
        resolve();
      });

      // Convert ImageData to HTMLImageElement or use canvas
      const canvas = document.createElement("canvas");
      canvas.width = frame.imageData.width;
      canvas.height = frame.imageData.height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.putImageData(frame.imageData, 0, 0);
        faceMesh.send({ image: canvas });
      } else {
        resolve();
      }
    });
  }

  // Calculate face detection rate
  const totalFrames = frames.length;
  const faceDetectionRate = totalFrames > 0 ? framesWithFace / totalFrames : 0;

  console.log("[Liveness] Face detection stats:", {
    totalFrames,
    framesWithFace,
    framesWithoutFace,
    faceDetectionRate: (faceDetectionRate * 100).toFixed(1) + "%",
    maxConsecutiveFramesWithoutFace,
  });

  // Calculate scores
  const landmarkStabilityScore = analyzeLandmarkStability(landmarkData);
  const headMovementScore = analyzeHeadMovement(landmarkData);

  return {
    landmarkStabilityScore,
    headMovementScore,
    landmarks: landmarkData,
    faceDetectionRate,
    consecutiveFramesWithoutFace: maxConsecutiveFramesWithoutFace,
  };
}

