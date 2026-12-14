/**
 * app.js
 * Main orchestrator for HUMAN MESH — Computational Portrait Generator.
 */

import { loadAndAnalyzeImage } from './imageLoader.js';
import { detectFaceFeatures } from './faceDetection.js';
import { generateAdaptivePoints } from './pointGenerator.js';
import { buildDelaunayMesh } from './triangulation.js';
import { renderMeshArtwork } from './renderer.js';
import { createDefaultSettings, initControls } from './controls.js';
import { exportMeshToPng } from './export.js';

const state = {
  analysis: null,
  faceData: null,
  points: [],
  mesh: { triangles: new Uint32Array(0), uniqueEdges: [], triangleCount: 0 },
  settings: createDefaultSettings(),
  mouse: { x: 0, y: 0, active: false },
  rafId: null,
};

// DOM Elements
const dropzone = document.getElementById('uploadDropzone');
const fileInput = document.getElementById('fileInput');
const canvasStage = document.getElementById('canvasStage');
const canvasViewport = document.getElementById('canvasViewport');
const splitOriginalWrap = document.getElementById('splitOriginalWrap');
const meshCanvasWrap = document.getElementById('meshCanvasWrap');
const meshBadge = document.getElementById('meshBadge');
const originalCanvas = document.getElementById('originalCanvas');
const meshCanvas = document.getElementById('meshCanvas');
const processingOverlay = document.getElementById('processingOverlay');
const processingLabel = document.getElementById('processingLabel');
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const meshStats = document.getElementById('meshStats');
const replaceBtn = document.getElementById('replaceBtn');
const resetBtn = document.getElementById('resetBtn');
const exportBtn = document.getElementById('exportBtn');

function setStatus(text, mode = 'idle') {
  statusText.textContent = text;
  statusDot.className = 'status-dot';
  if (mode === 'ready') statusDot.classList.add('ready');
  if (mode === 'working') statusDot.classList.add('working');
}

function showProcessing(visible, label = 'Processing...') {
  processingLabel.textContent = label;
  processingOverlay.classList.toggle('hidden', !visible);
}

function updateStats() {
  const pts = state.points.length.toLocaleString();
  const tris = state.mesh.triangleCount.toLocaleString();
  meshStats.innerHTML = `<span>${pts} pts</span><span class="sep">/</span><span>${tris} tris</span>`;
}

function sizeCanvases() {
  if (!state.analysis) return;
  const { width, height, img } = state.analysis;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  meshCanvas.width = Math.round(width * dpr);
  meshCanvas.height = Math.round(height * dpr);

  originalCanvas.width = Math.round(width * dpr);
  originalCanvas.height = Math.round(height * dpr);
  const octx = originalCanvas.getContext('2d');
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  octx.drawImage(img, 0, 0, width, height);
}

function drawFrame(time = 0) {
  if (!state.analysis) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const ctx = meshCanvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  renderMeshArtwork(ctx, { ...state, time }, dpr);
}

function syncAnimationLoop() {
  const needsLoop =
    state.analysis &&
    (state.settings.animateMesh || state.settings.pulseLines || (state.settings.mouseInteract && state.mouse.active));

  if (needsLoop && !state.rafId) {
    const tick = (now) => {
      drawFrame(now);
      if (
        state.analysis &&
        (state.settings.animateMesh || state.settings.pulseLines || (state.settings.mouseInteract && state.mouse.active))
      ) {
        state.rafId = requestAnimationFrame(tick);
      } else {
        state.rafId = null;
        drawFrame(0);
      }
    };
    state.rafId = requestAnimationFrame(tick);
  } else if (!needsLoop && state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
    drawFrame(0);
  } else if (!needsLoop) {
    drawFrame(0);
  }
}

function regenerateGeometry() {
  if (!state.analysis || !state.faceData) return;
  state.points = generateAdaptivePoints(state.analysis, state.faceData, state.settings);
  state.mesh = buildDelaunayMesh(state.points, state.analysis);
  updateStats();
  syncAnimationLoop();
}

function applyViewMode(mode) {
  canvasViewport.classList.toggle('is-split', mode === 'split');
  if (mode === 'mesh') {
    splitOriginalWrap.classList.add('hidden');
    meshCanvasWrap.classList.remove('hidden');
    meshBadge.classList.add('hidden');
  } else if (mode === 'original') {
    splitOriginalWrap.classList.remove('hidden');
    meshCanvasWrap.classList.add('hidden');
  } else {
    splitOriginalWrap.classList.remove('hidden');
    meshCanvasWrap.classList.remove('hidden');
    meshBadge.classList.remove('hidden');
  }
}

async function handleImageFile(file) {
  if (!file) return;
  try {
    setStatus('Analyzing image...', 'working');
    showProcessing(true, 'Analyzing luminance & edges...');

    const analysis = await loadAndAnalyzeImage(file);
    state.analysis = analysis;

    showProcessing(true, 'Detecting facial landmarks...');
    const faceData = await detectFaceFeatures(analysis.analysisCanvas, analysis.width, analysis.height);
    state.faceData = faceData;

    showProcessing(true, 'Computing Delaunay triangulation...');
    // Yield a frame so UI updates cleanly
    await new Promise((r) => requestAnimationFrame(r));

    sizeCanvases();
    regenerateGeometry();

    dropzone.classList.add('hidden');
    canvasViewport.classList.remove('hidden');
    applyViewMode(state.settings.viewMode);

    replaceBtn.disabled = false;
    resetBtn.disabled = false;
    exportBtn.disabled = false;

    setStatus(
      faceData.detected ? 'Face landmarks detected' : 'Edge & luminance mesh ready',
      'ready'
    );
  } catch (err) {
    console.error(err);
    setStatus(err.message || 'Image load failed', 'idle');
    alert(err.message || 'Could not process image.');
  } finally {
    showProcessing(false);
  }
}

// Initialize controls
const controlsApi = initControls(state.settings, {
  onGeometryChange: () => {
    regenerateGeometry();
  },
  onStyleChange: () => {
    syncAnimationLoop();
  },
  onViewModeChange: (mode) => {
    applyViewMode(mode);
  },
  onExport: (scale) => {
    exportMeshToPng(state, scale);
  },
  onReplaceClick: () => {
    fileInput.value = '';
    fileInput.click();
  },
  onReset: () => {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    state.analysis = null;
    state.faceData = null;
    state.points = [];
    state.mesh = { triangles: new Uint32Array(0), uniqueEdges: [], triangleCount: 0 };
    Object.assign(state.settings, createDefaultSettings());
    controlsApi.syncUI();

    fileInput.value = '';
    canvasViewport.classList.add('hidden');
    dropzone.classList.remove('hidden');
    replaceBtn.disabled = true;
    resetBtn.disabled = true;
    exportBtn.disabled = true;
    updateStats();
    setStatus('Ready for portrait', 'idle');
  },
});

// File upload & drag-and-drop listeners
dropzone.addEventListener('click', () => {
  fileInput.value = '';
  fileInput.click();
});

dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.value = '';
    fileInput.click();
  }
});

fileInput.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) handleImageFile(file);
});

['dragenter', 'dragover'].forEach((evt) => {
  canvasStage.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    canvasStage.classList.add('drag-over');
  });
});

['dragleave', 'drop'].forEach((evt) => {
  canvasStage.addEventListener(evt, (e) => {
    e.preventDefault();
    e.stopPropagation();
    canvasStage.classList.remove('drag-over');
  });
});

canvasStage.addEventListener('drop', (e) => {
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) handleImageFile(file);
});

// Interactive mouse tracking on mesh canvas
meshCanvas.addEventListener('mousemove', (e) => {
  if (!state.analysis || !state.settings.mouseInteract) return;
  const rect = meshCanvas.getBoundingClientRect();
  const scaleX = state.analysis.width / rect.width;
  const scaleY = state.analysis.height / rect.height;
  state.mouse.x = (e.clientX - rect.left) * scaleX;
  state.mouse.y = (e.clientY - rect.top) * scaleY;
  state.mouse.active = true;
  syncAnimationLoop();
});

meshCanvas.addEventListener('mouseleave', () => {
  state.mouse.active = false;
  syncAnimationLoop();
});

// Optional ?image= URL parameter for quick testing / demo loading
const params = new URLSearchParams(window.location.search);
const autoImage = params.get('image');
if (autoImage) {
  fetch(autoImage)
    .then((res) => res.blob())
    .then((blob) => {
      const file = new File([blob], autoImage, { type: blob.type || 'image/png' });
      handleImageFile(file);
    })
    .catch((err) => console.warn('Could not autoload image:', err));
}
