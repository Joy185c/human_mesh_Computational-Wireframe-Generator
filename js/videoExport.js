/**
 * videoExport.js
 * Exports the animated Mesh Dissolve sequence as a clean artwork-only WebM video
 * using an offscreen canvas, captureStream(30), and MediaRecorder.
 */

import { renderMeshArtwork } from './renderer.js';

/**
 * Exports an animated dissolve video of the current portrait.
 * @param {Object} state
 * @param {Object} options - { durationSec: number, maxDim: number, onProgress?: (p:number)=>void }
 * @returns {Promise<void>}
 */
export async function exportDissolveVideo(state, { durationSec = 5, maxDim = 1080, onProgress } = {}) {
  if (!state.analysis) return;
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Video recording (MediaRecorder) is not supported in this browser.');
  }

  const { width, height } = state.analysis;
  const scale = Math.min(3, maxDim / Math.max(width, height));
  const outW = Math.round(width * scale);
  const outH = Math.round(height * scale);

  const offCanvas = document.createElement('canvas');
  offCanvas.width = outW;
  offCanvas.height = outH;
  const ctx = offCanvas.getContext('2d');

  const mimeTypes = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const mimeType = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m)) || '';

  const stream = offCanvas.captureStream(30);
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 6_000_000 } : undefined);
  const chunks = [];

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const finished = new Promise((resolve, reject) => {
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `human-mesh-dissolve-${outW}x${outH}-${durationSec}s.webm`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      resolve();
    };
    recorder.onerror = (err) => reject(err.error || new Error('Video recording failed.'));
  });

  const fps = 30;
  const totalFrames = Math.max(30, Math.round(durationSec * fps));
  const frameIntervalMs = 1000 / fps;
  const isReverse = state.settings.dissolveReverse;

  recorder.start();

  for (let f = 0; f <= totalFrames; f++) {
    const t = f / totalFrames;
    const dissolvePct = isReverse ? (1 - t) * 100 : t * 100;

    const frameSettings = {
      ...state.settings,
      dissolveEnabled: true,
      dissolveAmount: dissolvePct,
    };

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    renderMeshArtwork(
      ctx,
      {
        ...state,
        settings: frameSettings,
        time: f * frameIntervalMs,
        mouse: null,
        isExport: true,
      },
      scale
    );

    if (onProgress) onProgress(t);
    await new Promise((r) => setTimeout(r, frameIntervalMs));
  }

  recorder.stop();
  return finished;
}
