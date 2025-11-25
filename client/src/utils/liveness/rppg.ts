/**
 * Remote Photoplethysmography (rPPG) for heart rate detection
 * Extracts heart rate signal from facial video using cheek region RGB analysis
 */

import type { LandmarkData } from "./analyzeLandmarks";

export interface RPPGAnalysis {
  rppgConfidence: number; // 0-1, confidence in detected heart rate signal
  estimatedHeartRate: number | null; // Beats per minute
}

// Cheek region landmark indices (approximate)
const LEFT_CHEEK_INDICES = [116, 117, 118, 119, 120, 121, 126, 142, 36, 205, 206, 207, 213, 192, 147, 187, 207, 216, 212, 202];
const RIGHT_CHEEK_INDICES = [345, 346, 347, 348, 349, 350, 352, 376, 266, 425, 426, 427, 435, 416, 376, 411, 427, 436, 432, 422];

/**
 * Extract mean RGB values from cheek region
 */
function extractCheekRGB(
  imageData: ImageData,
  landmarks: Array<{ x: number; y: number; z: number }>,
  cheekIndices: number[]
): { r: number; g: number; b: number } | null {
  if (landmarks.length < 468) {
    return null;
  }

  // Get cheek region bounding box
  const cheekPoints = cheekIndices
    .map((idx) => landmarks[idx])
    .filter((p) => p !== undefined);

  if (cheekPoints.length === 0) {
    return null;
  }

  const minX = Math.min(...cheekPoints.map((p) => p.x));
  const maxX = Math.max(...cheekPoints.map((p) => p.x));
  const minY = Math.min(...cheekPoints.map((p) => p.y));
  const maxY = Math.max(...cheekPoints.map((p) => p.y));

  // Convert normalized coordinates to pixel coordinates
  const x1 = Math.floor(minX * imageData.width);
  const x2 = Math.floor(maxX * imageData.width);
  const y1 = Math.floor(minY * imageData.height);
  const y2 = Math.floor(maxY * imageData.height);

  // Clamp to image bounds
  const startX = Math.max(0, x1);
  const endX = Math.min(imageData.width, x2);
  const startY = Math.max(0, y1);
  const endY = Math.min(imageData.height, y2);

  // Sample pixels in cheek region
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let pixelCount = 0;

  for (let y = startY; y < endY; y += 2) {
    // Sample every 2nd pixel for performance
    for (let x = startX; x < endX; x += 2) {
      const idx = (y * imageData.width + x) * 4;
      rSum += imageData.data[idx];
      gSum += imageData.data[idx + 1];
      bSum += imageData.data[idx + 2];
      pixelCount++;
    }
  }

  if (pixelCount === 0) {
    return null;
  }

  return {
    r: rSum / pixelCount,
    g: gSum / pixelCount,
    b: bSum / pixelCount,
  };
}

/**
 * Apply band-pass filter (0.7-4.0 Hz) to signal
 * This filters out noise and focuses on heart rate range (42-240 BPM)
 */
function bandPassFilter(signal: number[], sampleRate: number, lowFreq: number = 0.7, highFreq: number = 4.0): number[] {
  // Simple IIR band-pass filter implementation
  // Using a simplified Butterworth filter approximation
  
  const nyquist = sampleRate / 2;
  const lowNorm = lowFreq / nyquist;
  const highNorm = highFreq / nyquist;

  // Simple moving average filter as approximation
  // For production, use a proper IIR filter library
  const filtered: number[] = [];
  const windowSize = Math.floor(sampleRate / (lowFreq + highFreq) * 2);

  for (let i = 0; i < signal.length; i++) {
    const start = Math.max(0, i - Math.floor(windowSize / 2));
    const end = Math.min(signal.length, i + Math.floor(windowSize / 2));
    const window = signal.slice(start, end);
    const avg = window.reduce((a, b) => a + b, 0) / window.length;
    filtered.push(avg);
  }

  return filtered;
}

/**
 * Calculate FFT for frequency analysis
 * Simplified FFT implementation
 */
function fft(signal: number[]): { magnitude: number[]; frequencies: number[] } {
  const N = signal.length;
  const magnitudes: number[] = [];
  const frequencies: number[] = [];

  // Zero-pad to power of 2 for efficient FFT
  const paddedLength = Math.pow(2, Math.ceil(Math.log2(N)));
  const padded = [...signal];
  while (padded.length < paddedLength) {
    padded.push(0);
  }

  // Simplified DFT (for production, use optimized FFT)
  for (let k = 0; k < paddedLength / 2; k++) {
    let real = 0;
    let imag = 0;

    for (let n = 0; n < paddedLength; n++) {
      const angle = (-2 * Math.PI * k * n) / paddedLength;
      real += padded[n] * Math.cos(angle);
      imag += padded[n] * Math.sin(angle);
    }

    const magnitude = Math.sqrt(real * real + imag * imag);
    magnitudes.push(magnitude);
    frequencies.push((k * 30) / paddedLength); // Assuming 30fps
  }

  return { magnitude: magnitudes, frequencies };
}

/**
 * Detect periodicity using autocorrelation
 */
function autocorrelation(signal: number[]): number {
  const N = signal.length;
  const mean = signal.reduce((a, b) => a + b, 0) / N;
  const centered = signal.map((x) => x - mean);

  const correlations: number[] = [];
  const maxLag = Math.floor(N / 2);

  for (let lag = 0; lag < maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < N - lag; i++) {
      sum += centered[i] * centered[i + lag];
    }
    correlations.push(sum / (N - lag));
  }

  // Find peak (excluding lag 0)
  if (correlations.length < 2) {
    return 0;
  }

  const peakLag = correlations.slice(1).reduce(
    (maxIdx, val, idx) => (val > correlations[maxIdx + 1] ? idx + 1 : maxIdx),
    0
  ) + 1;

  return peakLag;
}

/**
 * Analyze rPPG signal for heart rate detection
 */
export async function analyzeRPPG(
  frames: Array<{ imageData: ImageData; timestamp: number }>,
  landmarkData: LandmarkData[]
): Promise<RPPGAnalysis> {
  if (frames.length < 30 || landmarkData.length < 30) {
    // Need at least 1 second of data at 30fps
    return { rppgConfidence: 0, estimatedHeartRate: null };
  }

  // Extract RGB signals from both cheeks
  const leftCheekRGB: Array<{ r: number; g: number; b: number }> = [];
  const rightCheekRGB: Array<{ r: number; g: number; b: number }> = [];

  for (let i = 0; i < frames.length && i < landmarkData.length; i++) {
    const leftRGB = extractCheekRGB(frames[i].imageData, landmarkData[i].landmarks, LEFT_CHEEK_INDICES);
    const rightRGB = extractCheekRGB(frames[i].imageData, landmarkData[i].landmarks, RIGHT_CHEEK_INDICES);

    if (leftRGB) leftCheekRGB.push(leftRGB);
    if (rightRGB) rightCheekRGB.push(rightRGB);
  }

  if (leftCheekRGB.length < 30 || rightCheekRGB.length < 30) {
    return { rppgConfidence: 0, estimatedHeartRate: null };
  }

  // Use green channel (most sensitive to blood volume changes)
  const leftGreenSignal = leftCheekRGB.map((rgb) => rgb.g);
  const rightGreenSignal = rightCheekRGB.map((rgb) => rgb.g);

  // Average both cheeks for better signal
  const combinedSignal = leftGreenSignal.map((g, i) => (g + rightGreenSignal[i]) / 2);

  // Calculate sample rate (assuming ~30fps)
  const timeSpan = frames[frames.length - 1].timestamp - frames[0].timestamp;
  const sampleRate = (frames.length / timeSpan) * 1000; // samples per second

  // Apply band-pass filter (0.7-4.0 Hz = 42-240 BPM)
  const filteredSignal = bandPassFilter(combinedSignal, sampleRate, 0.7, 4.0);

  // Detect periodicity using autocorrelation
  const peakLag = autocorrelation(filteredSignal);
  const periodSeconds = peakLag / sampleRate;
  const heartRate = periodSeconds > 0 ? 60 / periodSeconds : null;

  // Validate heart rate range (42-240 BPM)
  const validHeartRate = heartRate && heartRate >= 42 && heartRate <= 240 ? heartRate : null;

  // Calculate confidence based on signal strength
  // Use FFT to find dominant frequency
  const { magnitude, frequencies } = fft(filteredSignal);
  
  // Find peak frequency in heart rate range
  const hrRangeIndices = frequencies
    .map((freq, idx) => ({ freq, idx }))
    .filter(({ freq }) => freq >= 0.7 && freq <= 4.0);

  if (hrRangeIndices.length === 0) {
    return { rppgConfidence: 0, estimatedHeartRate: null };
  }

  const peakIdx = hrRangeIndices.reduce(
    (max, curr) => (magnitude[curr.idx] > magnitude[max.idx] ? curr : max),
    hrRangeIndices[0]
  );

  const peakFreq = peakIdx.freq;
  const peakMagnitude = magnitude[peakIdx.idx];
  const maxMagnitude = Math.max(...magnitude);

  // Confidence based on:
  // 1. Signal strength (peak magnitude relative to max)
  // 2. Consistency with autocorrelation result
  const magnitudeConfidence = maxMagnitude > 0 ? peakMagnitude / maxMagnitude : 0;
  
  const freqFromAutocorr = validHeartRate ? validHeartRate / 60 : null;
  const freqConsistency = freqFromAutocorr
    ? 1 - Math.abs(peakFreq - freqFromAutocorr) / peakFreq
    : 0;

  const rppgConfidence = (magnitudeConfidence * 0.7 + Math.max(0, freqConsistency) * 0.3);

  // More lenient rPPG scoring - if we detect any signal, give minimum score
  // rPPG can be unreliable in various lighting conditions
  let finalConfidence = Math.min(1, Math.max(0, rppgConfidence));
  
  // If we detected a heart rate in valid range, give at least 0.3 points
  if (validHeartRate && magnitudeConfidence > 0.1) {
    finalConfidence = Math.max(0.3, finalConfidence);
  }

  return {
    rppgConfidence: finalConfidence,
    estimatedHeartRate: validHeartRate,
  };
}

