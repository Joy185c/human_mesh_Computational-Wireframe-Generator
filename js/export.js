/**
 * export.js
 * High-resolution PNG export for the computational wireframe portrait.
 */

import { renderMeshArtwork } from './renderer.js';

/**
 * Renders the current mesh at the requested resolution scale and downloads as PNG.
 * @param {Object} state
 * @param {number} scale
 */
export function exportMeshToPng(state, scale = 2) {
  if (!state.analysis) return;

  const { width, height } = state.analysis;
  // Cap max output dimension to 4096px to keep browser memory safe
  const maxDim = Math.max(width, height) * scale;
  const safeScale = maxDim > 4096 ? 4096 / Math.max(width, height) : scale;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.round(width * safeScale);
  outCanvas.height = Math.round(height * safeScale);

  const ctx = outCanvas.getContext('2d');
  renderMeshArtwork(
    ctx,
    {
      ...state,
      time: 0,
      mouse: null,
      isExport: true,
    },
    safeScale
  );

  outCanvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const modeTag = state.settings.renderMode === 'lightPaper' ? 'light-paper' : state.settings.theme;
    link.download = `human-mesh-${modeTag}-${outCanvas.width}x${outCanvas.height}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
}
