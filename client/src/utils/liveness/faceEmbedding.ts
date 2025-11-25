/**
 * Extract face embedding from facial landmarks
 * Creates a normalized feature vector for face comparison
 */

import type { LandmarkData } from "./analyzeLandmarks";

/**
 * Extract a face embedding vector from landmarks
 * Uses key facial features to create a normalized feature vector
 */
export function extractFaceEmbedding(landmarkData: LandmarkData[]): number[] {
  if (landmarkData.length === 0) {
    return [];
  }

  // Use the first frame's landmarks as the reference
  const landmarks = landmarkData[0].landmarks;
  
  if (landmarks.length < 468) {
    return [];
  }

  // Key facial feature points for embedding
  const keyPoints = [
    10, 33, 61, 84, 151, 199, 291, 324, 362, 4, 13, 14, 17, 18, 19, 20, 27, 28, 29, 30, 31, 35, 36, 39, 40, 41, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 126, 142, 156, 157, 158, 159, 160, 161, 162, 163, 172, 173, 174, 175, 176, 177, 178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 188, 189, 190, 191, 192, 193, 194, 195, 196, 197, 198, 199, 200, 201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 211, 212, 213, 214, 215, 216, 217, 218, 219, 220, 221, 222, 223, 224, 225, 226, 227, 228, 229, 230, 231, 232, 233, 234, 235, 236, 237, 238, 239, 240, 241, 242, 243, 244, 245, 246, 247, 248, 249, 250, 251, 252, 253, 254, 255, 256, 257, 258, 259, 260, 261, 262, 263, 264, 265, 266, 267, 268, 269, 270, 271, 272, 273, 274, 275, 276, 277, 278, 279, 280, 281, 282, 283, 284, 285, 286, 287, 288, 289, 290, 291, 292, 293, 294, 295, 296, 297, 298, 299, 300, 301, 302, 303, 304, 305, 306, 307, 308, 309, 310, 311, 312, 313, 314, 315, 316, 317, 318, 319, 320, 321, 322, 323, 324, 325, 326, 327, 328, 329, 330, 331, 332, 333, 334, 335, 336, 337, 338, 339, 340, 341, 342, 343, 344, 345, 346, 347, 348, 349, 350, 351, 352, 353, 354, 355, 356, 357, 358, 359, 360, 361, 362, 363, 364, 365, 366, 367, 368, 369, 370, 371, 372, 373, 374, 375, 376, 377, 378, 379, 380, 381, 382, 383, 384, 385, 386, 387, 388, 389, 390, 391, 392, 393, 394, 395, 396, 397, 398, 399, 400, 401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 411, 412, 413, 414, 415, 416, 417, 418, 419, 420, 421, 422, 423, 424, 425, 426, 427, 428, 429, 430, 431, 432, 433, 434, 435, 436, 437, 438, 439, 440, 441, 442, 443, 444, 445, 446, 447, 448, 449, 450, 451, 452, 453, 454, 455, 456, 457, 458, 459, 460, 461, 462, 463, 464, 465, 466, 467
  ];

  // Extract coordinates for key points
  const embedding: number[] = [];
  
  for (const idx of keyPoints) {
    if (landmarks[idx]) {
      embedding.push(landmarks[idx].x);
      embedding.push(landmarks[idx].y);
      embedding.push(landmarks[idx].z);
    }
  }

  // Normalize the embedding
  const magnitude = Math.sqrt(embedding.reduce((sum, val) => sum + val * val, 0));
  if (magnitude > 0) {
    return embedding.map((val) => val / magnitude);
  }

  return embedding;
}

/**
 * Calculate cosine similarity between two face embeddings
 * Returns a value between -1 and 1, where 1 means identical
 */
export function compareFaceEmbeddings(embedding1: number[], embedding2: number[]): number {
  if (embedding1.length !== embedding2.length || embedding1.length === 0) {
    return 0;
  }

  // Calculate dot product
  let dotProduct = 0;
  for (let i = 0; i < embedding1.length; i++) {
    dotProduct += embedding1[i] * embedding2[i];
  }

  // Cosine similarity (embeddings are already normalized)
  return dotProduct;
}

/**
 * Check if two faces match based on embedding similarity
 * @param threshold Similarity threshold (default: 0.85)
 */
export function facesMatch(embedding1: number[], embedding2: number[], threshold: number = 0.85): boolean {
  const similarity = compareFaceEmbeddings(embedding1, embedding2);
  return similarity >= threshold;
}

