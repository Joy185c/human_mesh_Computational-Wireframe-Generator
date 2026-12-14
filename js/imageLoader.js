/**
 * imageLoader.js
 * Handles local image upload, drag-and-drop, validation, downsampling,
 * and extraction of luminance + Sobel edge maps for point generation.
 */

const VALID_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ANALYSIS_MAX_DIM = 1280;

/**
 * Validates and loads an image File into an HTMLImageElement,
 * then builds an analysis-sized ImageData buffer and feature maps.
 * @param {File} file
 * @returns {Promise<Object>}
 */
export async function loadAndAnalyzeImage(file) {
  if (!file || !VALID_TYPES.has(file.type.toLowerCase())) {
    throw new Error('Unsupported file format. Please upload a JPG, JPEG, PNG, or WEBP image.');
  }

  const dataUrl = await readFileAsDataURL(file);
  const img = await loadImageElement(dataUrl);

  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;
  if (!origW || !origH) {
    throw new Error('Could not read image dimensions.');
  }

  // Compute analysis dimensions preserving aspect ratio (upscale small images for deep mesh detail)
  const scale = Math.min(2.6, ANALYSIS_MAX_DIM / Math.max(origW, origH));
  const width = Math.max(64, Math.round(origW * scale));
  const height = Math.max(64, Math.round(origH * scale));

  const offscreen = document.createElement('canvas');
  offscreen.width = width;
  offscreen.height = height;
  const ctx = offscreen.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, width, height);

  const imageData = ctx.getImageData(0, 0, width, height);
  const { luminance, edges } = computeImageMaps(imageData.data, width, height);

  return {
    img,
    origWidth: origW,
    origHeight: origH,
    width,
    height,
    imageData,
    luminance,
    edges,
    analysisCanvas: offscreen,
  };
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Invalid or corrupted image file.'));
    img.src = src;
  });
}

/**
 * Computes normalized [0..1] luminance and Sobel edge magnitude maps.
 * @param {Uint8ClampedArray} rgba
 * @param {number} w
 * @param {number} h
 */
function computeImageMaps(rgba, w, h) {
  const count = w * h;
  const luminance = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    // Perceptual luma (Rec. 709)
    const lum = (0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2]) / 255;
    luminance[i] = lum;
  }

  // Sobel 3x3 edge detection on luminance
  const edges = new Float32Array(count);
  let maxEdge = 0.0001;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const tl = luminance[row - w + x - 1];
      const tc = luminance[row - w + x];
      const tr = luminance[row - w + x + 1];
      const ml = luminance[row + x - 1];
      const mr = luminance[row + x + 1];
      const bl = luminance[row + w + x - 1];
      const bc = luminance[row + w + x];
      const br = luminance[row + w + x + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.sqrt(gx * gx + gy * gy);
      edges[row + x] = mag;
      if (mag > maxEdge) maxEdge = mag;
    }
  }

  // Normalize edges with slight gamma boost for crisp contours
  for (let i = 0; i < count; i++) {
    edges[i] = Math.min(1, Math.pow(edges[i] / maxEdge, 0.75));
  }

  return { luminance, edges };
}
