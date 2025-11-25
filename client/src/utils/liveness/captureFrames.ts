/**
 * Capture video frames from webcam at 720p resolution
 */

export interface VideoFrame {
  imageData: ImageData;
  timestamp: number;
}

/**
 * Capture video frames from webcam stream
 * @param duration Duration in milliseconds (default: 4000 for 4 seconds)
 * @param fps Target frames per second (default: 30)
 * @returns Array of VideoFrame objects
 */
export async function captureVideoFrames(
  duration: number = 4000,
  fps: number = 30
): Promise<VideoFrame[]> {
  const frames: VideoFrame[] = [];
  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  if (!ctx) {
    throw new Error("Could not get canvas context");
  }

  // Set canvas to 720p
  canvas.width = 1280;
  canvas.height = 720;

  return new Promise((resolve, reject) => {
    const stream = navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: fps },
      },
      audio: false,
    });

    stream
      .then((mediaStream) => {
        video.srcObject = mediaStream;
        video.play();

        video.onloadedmetadata = () => {
          const frameInterval = 1000 / fps; // milliseconds between frames
          const totalFrames = Math.ceil((duration / 1000) * fps);
          let frameCount = 0;
          const startTime = Date.now();

          const captureFrame = () => {
            if (frameCount >= totalFrames) {
              // Stop capturing
              mediaStream.getTracks().forEach((track) => track.stop());
              video.srcObject = null;
              resolve(frames);
              return;
            }

            // Draw video frame to canvas
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

            // Get image data
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const timestamp = Date.now() - startTime;

            frames.push({
              imageData,
              timestamp,
            });

            frameCount++;
            setTimeout(captureFrame, frameInterval);
          };

          // Start capturing after a short delay to ensure video is ready
          setTimeout(captureFrame, 100);
        };

        video.onerror = (error) => {
          mediaStream.getTracks().forEach((track) => track.stop());
          reject(new Error(`Video error: ${error}`));
        };
      })
      .catch((error) => {
        reject(new Error(`Failed to access camera: ${error.message}`));
      });
  });
}

/**
 * Alternative: Capture using MediaRecorder API and extract frames
 * This method records video and extracts frames from the recording
 */
export async function captureFramesFromRecording(
  duration: number = 4000
): Promise<VideoFrame[]> {
  const frames: VideoFrame[] = [];
  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  if (!ctx) {
    throw new Error("Could not get canvas context");
  }

  canvas.width = 1280;
  canvas.height = 720;

  return new Promise((resolve, reject) => {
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
        const mediaRecorder = new MediaRecorder(stream, {
          mimeType: "video/webm;codecs=vp9",
        });

        const chunks: Blob[] = [];

        mediaRecorder.ondataavailable = (event) => {
          if (event.data.size > 0) {
            chunks.push(event.data);
          }
        };

        mediaRecorder.onstop = () => {
          const blob = new Blob(chunks, { type: "video/webm" });
          const url = URL.createObjectURL(blob);
          video.src = url;

          video.onloadedmetadata = () => {
            // Extract frames from recorded video
            const fps = 30;
            const frameInterval = 1000 / fps;
            const totalFrames = Math.ceil((duration / 1000) * fps);
            let frameCount = 0;

            const extractFrame = () => {
              if (frameCount >= totalFrames) {
                stream.getTracks().forEach((track) => track.stop());
                URL.revokeObjectURL(url);
                resolve(frames);
                return;
              }

              const currentTime = (frameCount * frameInterval) / 1000;
              video.currentTime = currentTime;

              video.onseeked = () => {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                frames.push({
                  imageData,
                  timestamp: currentTime * 1000,
                });

                frameCount++;
                if (frameCount < totalFrames) {
                  extractFrame();
                } else {
                  stream.getTracks().forEach((track) => track.stop());
                  URL.revokeObjectURL(url);
                  resolve(frames);
                }
              };
            };

            extractFrame();
          };
        };

        // Start recording
        mediaRecorder.start();
        setTimeout(() => {
          mediaRecorder.stop();
        }, duration);
      })
      .catch((error) => {
        reject(new Error(`Failed to access camera: ${error.message}`));
      });
  });
}

