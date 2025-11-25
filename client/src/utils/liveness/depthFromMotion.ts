/**
 * Analyze depth from motion using parallax estimation
 * Detects 3D face vs 2D photo/screen replay
 */

import type { LandmarkData } from "./analyzeLandmarks";

export interface DepthAnalysis {
  depthVarianceScore: number; // 0-1, higher = consistent 3D parallax
}

// Landmark cluster indices for key facial features
const LEFT_EYE_CLUSTER = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
const RIGHT_EYE_CLUSTER = [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398];
const NOSE_CLUSTER = [4, 5, 6, 19, 20, 94, 125, 141, 235, 236, 3, 51, 48, 115, 131, 134, 102, 49, 220, 305, 281, 363, 360];
const MOUTH_CLUSTER = [61, 146, 91, 181, 84, 17, 314, 405, 320, 307, 375, 321, 308, 324, 318, 13, 82, 81, 80, 78, 95, 88, 178, 87, 14, 317, 402, 318, 324];

/**
 * Calculate centroid of a landmark cluster
 */
function getClusterCentroid(
  landmarks: Array<{ x: number; y: number; z: number }>,
  clusterIndices: number[]
): { x: number; y: number; z: number } | null {
  if (landmarks.length < 468) {
    return null;
  }

  const clusterPoints = clusterIndices
    .map((idx) => landmarks[idx])
    .filter((p) => p !== undefined);

  if (clusterPoints.length === 0) {
    return null;
  }

  const centroid = {
    x: clusterPoints.reduce((sum, p) => sum + p.x, 0) / clusterPoints.length,
    y: clusterPoints.reduce((sum, p) => sum + p.y, 0) / clusterPoints.length,
    z: clusterPoints.reduce((sum, p) => sum + p.z, 0) / clusterPoints.length,
  };

  return centroid;
}

/**
 * Calculate distance between two 3D points
 */
function distance3D(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number }
): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Calculate relative scaling between clusters
 * As user moves, different clusters scale differently if in 3D
 */
function calculateRelativeScaling(
  prevCentroids: Record<string, { x: number; y: number; z: number }>,
  currCentroids: Record<string, { x: number; y: number; z: number }>,
  referenceCluster: string
): number {
  const refPrev = prevCentroids[referenceCluster];
  const refCurr = currCentroids[referenceCluster];

  if (!refPrev || !refCurr) {
    return 0;
  }

  // Calculate reference cluster scale change
  const refDistance = distance3D(refPrev, { x: 0, y: 0, z: 0 });
  const refNewDistance = distance3D(refCurr, { x: 0, y: 0, z: 0 });
  const refScale = refDistance > 0 ? refNewDistance / refDistance : 1;

  // Calculate scaling differences for other clusters
  const scaleDifferences: number[] = [];

  for (const [cluster, prevCentroid] of Object.entries(prevCentroids)) {
    if (cluster === referenceCluster) continue;

    const currCentroid = currCentroids[cluster];
    if (!currCentroid) continue;

    const prevDist = distance3D(prevCentroid, { x: 0, y: 0, z: 0 });
    const currDist = distance3D(currCentroid, { x: 0, y: 0, z: 0 });
    const clusterScale = prevDist > 0 ? currDist / prevDist : 1;

    // Difference from reference scale indicates 3D depth
    const scaleDiff = Math.abs(clusterScale - refScale);
    scaleDifferences.push(scaleDiff);
  }

  // Average scale difference (higher = more 3D parallax)
  return scaleDifferences.length > 0
    ? scaleDifferences.reduce((a, b) => a + b, 0) / scaleDifferences.length
    : 0;
}

/**
 * Analyze depth variance from motion
 * Real 3D faces show differential motion between clusters
 * 2D photos/screens show mostly planar motion
 */
export async function analyzeDepthFromMotion(landmarkData: LandmarkData[]): Promise<DepthAnalysis> {
  if (landmarkData.length < 2) {
    return { depthVarianceScore: 0 };
  }

  const scaleVariances: number[] = [];

  // Process frame pairs
  for (let i = 1; i < landmarkData.length; i++) {
    const prev = landmarkData[i - 1];
    const curr = landmarkData[i];

    // Get centroids for each cluster
    const prevCentroids: Record<string, { x: number; y: number; z: number } | null> = {
      leftEye: getClusterCentroid(prev.landmarks, LEFT_EYE_CLUSTER),
      rightEye: getClusterCentroid(prev.landmarks, RIGHT_EYE_CLUSTER),
      nose: getClusterCentroid(prev.landmarks, NOSE_CLUSTER),
      mouth: getClusterCentroid(prev.landmarks, MOUTH_CLUSTER),
    };

    const currCentroids: Record<string, { x: number; y: number; z: number } | null> = {
      leftEye: getClusterCentroid(curr.landmarks, LEFT_EYE_CLUSTER),
      rightEye: getClusterCentroid(curr.landmarks, RIGHT_EYE_CLUSTER),
      nose: getClusterCentroid(curr.landmarks, NOSE_CLUSTER),
      mouth: getClusterCentroid(curr.landmarks, MOUTH_CLUSTER),
    }

    // Filter out null centroids
    const validPrevCentroids: Record<string, { x: number; y: number; z: number }> = {};
    const validCurrCentroids: Record<string, { x: number; y: number; z: number }> = {};

    for (const [key, centroid] of Object.entries(prevCentroids)) {
      if (centroid && currCentroids[key]) {
        validPrevCentroids[key] = centroid;
        validCurrCentroids[key] = currCentroids[key]!;
      }
    }

    if (Object.keys(validPrevCentroids).length >= 2) {
      // Use nose as reference cluster
      const scaleVariance = calculateRelativeScaling(
        validPrevCentroids,
        validCurrCentroids,
        "nose"
      );
      scaleVariances.push(scaleVariance);
    }
  }

  // Calculate average variance
  const avgVariance =
    scaleVariances.length > 0
      ? scaleVariances.reduce((a, b) => a + b, 0) / scaleVariances.length
      : 0;

  // Score: 0 (planar/2D) to 1 (consistent 3D parallax)
  // Higher variance = more 3D depth detected
  // Stricter normalization to catch 2D images
  // Typical values: 0.01-0.1 for real faces, <0.001 for 2D images
  let depthVarianceScore = Math.min(1, Math.max(0, avgVariance * 50)); // Increased multiplier
  
  // Don't give minimum boost - 2D images should score very low
  // Real 3D faces should have avgVariance > 0.01 for reasonable score
  if (avgVariance < 0.001) {
    // Extremely low variance = definitely 2D image
    depthVarianceScore = Math.min(0.1, depthVarianceScore);
  } else if (avgVariance < 0.005) {
    // Very low variance = likely 2D image
    depthVarianceScore = Math.min(0.2, depthVarianceScore);
  } else if (avgVariance < 0.01) {
    // Low variance = possibly 2D or poor lighting
    depthVarianceScore = Math.min(0.3, depthVarianceScore);
  }

  console.log("[DepthFromMotion] avgVariance:", avgVariance, "score:", depthVarianceScore);

  return { depthVarianceScore };
}

