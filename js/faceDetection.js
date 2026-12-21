/**
 * faceDetection.js
 * Optional MediaPipe Face Landmarker integration for automatic facial
 * landmark detection (eyes, nose, lips, jawline, forehead) with graceful
 * fallback to image-based edge & luminance analysis.
 */

let landmarkerInstance = null;
let landmarkerInitPromise = null;

// Key facial region landmark indices (MediaPipe 468/478-point topology)
const HIGH_DETAIL_INDICES = [
  // Left eye & eyebrow
  33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246,
  70, 63, 105, 66, 107, 55, 65, 52, 53, 46,
  // Right eye & eyebrow
  362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398,
  300, 293, 334, 296, 336, 285, 295, 282, 283, 276,
  // Nose bridge & tip
  168, 6, 197, 195, 5, 4, 1, 19, 94, 2, 98, 327, 129, 358, 49, 279,
  // Lips outer & inner
  61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185,
  78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191,
  // Jawline & face oval
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377,
  152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

async function getFaceLandmarker() {
  if (landmarkerInstance) return landmarkerInstance;
  if (landmarkerInitPromise) return landmarkerInitPromise;

  landmarkerInitPromise = (async () => {
    try {
      const vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs');
      const { FaceLandmarker, FilesetResolver } = vision;
      const filesetResolver = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
      );
      landmarkerInstance = await FaceLandmarker.createFromOptions(filesetResolver, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
          delegate: 'GPU',
        },
        runningMode: 'IMAGE',
        numFaces: 2,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: false,
      });
      return landmarkerInstance;
    } catch (err) {
      console.warn('MediaPipe FaceLandmarker unavailable, using edge/luminance fallback:', err);
      return null;
    }
  })();

  return landmarkerInitPromise;
}

/**
 * Detects facial landmarks on the analysis canvas and builds a facial importance map
 * plus a normalized face bounding box for region segmentation (face, hair, clothing, background).
 * @param {HTMLCanvasElement} canvas
 * @param {number} width
 * @param {number} height
 * @returns {Promise<{detected: boolean, anchors: Array, faceMask: Float32Array, faceBox: Object|null}>}
 */
export async function detectFaceFeatures(canvas, width, height) {
  const faceMask = new Float32Array(width * height);
  const anchors = [];

  const landmarker = await getFaceLandmarker();
  if (!landmarker) {
    return { detected: false, anchors, faceMask, faceBox: null, landmarks3d: null };
  }

  try {
    const result = landmarker.detect(canvas);
    if (!result || !result.faceLandmarks || result.faceLandmarks.length === 0) {
      return { detected: false, anchors, faceMask, faceBox: null, landmarks3d: null };
    }

    // Build an offscreen mask canvas to paint soft facial importance regions
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = width;
    maskCanvas.height = height;
    const mctx = maskCanvas.getContext('2d');
    mctx.fillStyle = '#000000';
    mctx.fillRect(0, 0, width, height);

    const highSet = new Set(HIGH_DETAIL_INDICES);
    let primaryBox = null;
    let primaryLandmarks = null;

    for (const landmarks of result.faceLandmarks) {
      if (!primaryLandmarks) {
        primaryLandmarks = landmarks.map((lm) => ({
          x: lm.x * width,
          y: lm.y * height,
          z: lm.z || 0,
        }));
      }
      // Compute bounding box of face for proportional brush radius
      let minX = width, maxX = 0, minY = height, maxY = 0;
      for (const lm of landmarks) {
        const px = lm.x * width;
        const py = lm.y * height;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      if (!primaryBox) {
        primaryBox = { minX, maxX, minY, maxY, cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5 };
      }
      const faceSpan = Math.max(40, Math.hypot(maxX - minX, maxY - minY));

      // Paint soft elliptical face oval (avoids circular halo artifacts)
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const rx = Math.max(20, (maxX - minX) * 0.62);
      const ry = Math.max(24, (maxY - minY) * 0.62);

      mctx.save();
      mctx.translate(cx, cy);
      mctx.scale(1, ry / rx);
      const grad = mctx.createRadialGradient(0, 0, rx * 0.15, 0, 0, rx);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
      grad.addColorStop(0.55, 'rgba(180, 180, 180, 0.5)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      mctx.fillStyle = grad;
      mctx.beginPath();
      mctx.arc(0, 0, rx, 0, Math.PI * 2);
      mctx.fill();
      mctx.restore();

      // Paint concentrated feature importance around eyes, nose, lips (not boundary)
      const featureRadius = Math.max(5, faceSpan * 0.038);
      for (let i = 0; i < landmarks.length; i++) {
        const lm = landmarks[i];
        const px = lm.x * width;
        const py = lm.y * height;
        if (px < 0 || px >= width || py < 0 || py >= height) continue;

        const isKey = highSet.has(i);
        if (isKey) {
          anchors.push({ x: px, y: py, weight: 1.0 });
          const fg = mctx.createRadialGradient(px, py, 0, px, py, featureRadius);
          fg.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
          fg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          mctx.fillStyle = fg;
          mctx.beginPath();
          mctx.arc(px, py, featureRadius, 0, Math.PI * 2);
          mctx.fill();
        } else if (i % 2 === 0) {
          anchors.push({ x: px, y: py, weight: 0.7 });
        }
      }
    }

    const maskData = mctx.getImageData(0, 0, width, height).data;
    for (let i = 0; i < width * height; i++) {
      faceMask[i] = maskData[i * 4] / 255;
    }

    return { detected: true, anchors, faceMask, faceBox: primaryBox, landmarks3d: primaryLandmarks };
  } catch (err) {
    console.warn('Face detection error, falling back to image analysis:', err);
    return { detected: false, anchors: [], faceMask, faceBox: null, landmarks3d: null };
  }
}
