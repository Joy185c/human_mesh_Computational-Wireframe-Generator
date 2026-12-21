/**
 * app.js
 * Main orchestrator for HUMAN MESH — Mesh Studio.
 */

import { loadAndAnalyzeImage } from './imageLoader.js';
import { detectFaceFeatures } from './faceDetection.js';
import { generateAdaptivePoints } from './pointGenerator.js';
import { buildDelaunayMesh } from './triangulation.js';
import { renderMeshArtwork } from './renderer.js';
import { createDefaultSettings, initControls } from './controls.js';
import { exportMeshToPng } from './export.js';
import { exportDissolveVideo } from './videoExport.js';
import { initLiveCounter, recordSuccessfulGeneration } from './counter.js';
import './theme.js';

const state = {
  analysis: null,
  faceData: null,
  points: [],
  mesh: { triangles: new Uint32Array(0), uniqueEdges: [], triangleCount: 0 },
  settings: createDefaultSettings(),
  mouse: { x: 0, y: 0, active: false },
  rafId: null,
  animStartTime: 0,
  zoom: 1,
  panX: 0,
  panY: 0,
  snapshotDataUrl: null,
};

// DOM Elements
const studioMain = document.getElementById('studioMain');
const dropzone = document.getElementById('uploadDropzone');
const fileInput = document.getElementById('fileInput');
const canvasStage = document.getElementById('canvasStage');
const canvasViewport = document.getElementById('canvasViewport');
const splitOriginalWrap = document.getElementById('splitOriginalWrap');
const splitLeftBadge = document.getElementById('splitLeftBadge');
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
const open3dStudioBtn = document.getElementById('open3dStudioBtn');
const playAnimBtn = document.getElementById('playAnimBtn');
const saveSnapshotBtn = document.getElementById('saveSnapshotBtn');
const snapshotViewBtn = document.getElementById('snapshotViewBtn');
const zoomReadout = document.getElementById('zoomReadout');
const fullscreenBtn = document.getElementById('fullscreenBtn');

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

function applyZoomPan() {
  canvasViewport.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  canvasViewport.classList.toggle('is-zoomed', state.zoom > 1.02);
  if (zoomReadout) zoomReadout.textContent = `${Math.round(state.zoom * 100)}%`;
}

function drawLeftComparisonCanvas() {
  if (!state.analysis) return;
  const { width, height, img } = state.analysis;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  originalCanvas.width = Math.round(width * dpr);
  originalCanvas.height = Math.round(height * dpr);
  const octx = originalCanvas.getContext('2d');
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (state.settings.viewMode === 'snapshot' && state.snapshotDataUrl) {
    const snapImg = new Image();
    snapImg.onload = () => {
      octx.clearRect(0, 0, width, height);
      octx.drawImage(snapImg, 0, 0, width, height);
    };
    snapImg.src = state.snapshotDataUrl;
    if (splitLeftBadge) splitLeftBadge.textContent = 'Before (Snapshot)';
  } else {
    octx.drawImage(img, 0, 0, width, height);
    if (splitLeftBadge) splitLeftBadge.textContent = 'Original';
  }
}

function sizeCanvases() {
  if (!state.analysis) return;
  const { width, height } = state.analysis;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  meshCanvas.width = Math.round(width * dpr);
  meshCanvas.height = Math.round(height * dpr);
  drawLeftComparisonCanvas();
}

function drawFrame(time = 0) {
  if (!state.analysis) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const ctx = meshCanvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  renderMeshArtwork(ctx, { ...state, time }, dpr);
}

function syncAnimationLoop(resetClock = false) {
  if (resetClock) state.animStartTime = performance.now();
  const needsLoop =
    state.analysis &&
    (state.settings.animPlaying ||
      (state.settings.dissolveEnabled && state.settings.dissolvePlaying) ||
      state.settings.pulseLines ||
      ((state.settings.mouseInteract || state.settings.mouseLight) && state.mouse.active));

  let lastTick = performance.now();
  if (needsLoop && !state.rafId) {
    if (!state.animStartTime) state.animStartTime = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTick) * 0.001));
      lastTick = now;

      // Advance dissolve timeline when playing
      if (state.settings.dissolveEnabled && state.settings.dissolvePlaying) {
        const dir = state.settings.dissolveReverse ? -1 : 1;
        let next = state.settings.dissolveAmount + dir * dt * 22 * (state.settings.dissolveSpeed || 1);
        if (next > 100) {
          if (state.settings.dissolveLoop) next = 0;
          else {
            next = 100;
            state.settings.dissolvePlaying = false;
            const b = document.getElementById('dissolvePlayBtn');
            if (b) b.textContent = 'Play';
          }
        } else if (next < 0) {
          if (state.settings.dissolveLoop) next = 100;
          else {
            next = 0;
            state.settings.dissolvePlaying = false;
            const b = document.getElementById('dissolvePlayBtn');
            if (b) b.textContent = 'Play';
          }
        }
        state.settings.dissolveAmount = next;
        const tl = document.getElementById('dissolveTimeline');
        const tlVal = document.getElementById('dissolveTimelineVal');
        const da = document.getElementById('dissolveAmount');
        const daVal = document.getElementById('dissolveAmountVal');
        if (tl) tl.value = next;
        if (tlVal) tlVal.textContent = `${Math.round(next)}%`;
        if (da) da.value = next;
        if (daVal) daVal.textContent = `${Math.round(next)}%`;
      }

      drawFrame(now);
      if (
        state.analysis &&
        (state.settings.animPlaying ||
          (state.settings.dissolveEnabled && state.settings.dissolvePlaying) ||
          state.settings.pulseLines ||
          ((state.settings.mouseInteract || state.settings.mouseLight) && state.mouse.active))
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
  const isDual = mode === 'split' || mode === 'snapshot';
  canvasViewport.classList.toggle('is-split', isDual);
  if (mode === 'mesh') {
    splitOriginalWrap.classList.add('hidden');
    meshCanvasWrap.classList.remove('hidden');
    meshBadge.classList.add('hidden');
  } else if (mode === 'original') {
    drawLeftComparisonCanvas();
    splitOriginalWrap.classList.remove('hidden');
    meshCanvasWrap.classList.add('hidden');
  } else {
    drawLeftComparisonCanvas();
    splitOriginalWrap.classList.remove('hidden');
    meshCanvasWrap.classList.remove('hidden');
    meshBadge.textContent = mode === 'snapshot' ? 'After (Live)' : 'Live Studio';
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
    state.snapshotDataUrl = null;
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyZoomPan();

    showProcessing(true, 'Detecting facial landmarks...');
    const faceData = await detectFaceFeatures(analysis.analysisCanvas, analysis.width, analysis.height);
    state.faceData = faceData;

    showProcessing(true, 'Computing Delaunay triangulation...');
    await new Promise((r) => requestAnimationFrame(r));

    sizeCanvases();
    regenerateGeometry();

    dropzone.classList.add('hidden');
    canvasViewport.classList.remove('hidden');
    applyViewMode(state.settings.viewMode);

    replaceBtn.disabled = false;
    resetBtn.disabled = false;
    exportBtn.disabled = false;
    if (open3dStudioBtn) open3dStudioBtn.disabled = false;
    if (playAnimBtn) playAnimBtn.disabled = false;
    if (saveSnapshotBtn) saveSnapshotBtn.disabled = false;
    if (snapshotViewBtn) snapshotViewBtn.disabled = true;

    controlsApi.resetHistory();

    setStatus(
      faceData.detected ? 'Face landmarks detected' : 'Edge & luminance mesh ready',
      'ready'
    );

    // Record only after generation succeeds (unique ID per upload prevents duplicate counting)
    if (state.points.length > 0 && state.mesh.triangleCount > 0) {
      const genId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `gen-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const activeMode = state.settings.dissolveEnabled
        ? 'dissolve'
        : state.settings.renderMode === 'lightPaper'
        ? 'lightPaper'
        : 'dark';
      recordSuccessfulGeneration(genId, activeMode);
    }
  } catch (err) {
    console.error(err);
    setStatus(err.message || 'Image load failed', 'idle');
    alert(err.message || 'Could not process image.');
  } finally {
    showProcessing(false);
  }
}

const controlsApi = initControls(state.settings, {
  onGeometryChange: () => {
    regenerateGeometry();
  },
  onStyleChange: (resetClock = false) => {
    syncAnimationLoop(resetClock);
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
  onSaveSnapshot: () => {
    if (!state.analysis) return;
    drawFrame(0);
    state.snapshotDataUrl = meshCanvas.toDataURL('image/png');
    if (snapshotViewBtn) snapshotViewBtn.disabled = false;
    setStatus('Before snapshot saved', 'ready');
  },
  onZoomChange: (action) => {
    if (action === 'in') state.zoom = Math.min(4, +(state.zoom + 0.25).toFixed(2));
    else if (action === 'out') state.zoom = Math.max(0.5, +(state.zoom - 0.25).toFixed(2));
    else {
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
    }
    applyZoomPan();
  },
  onFullscreenToggle: () => {
    const isFull = studioMain.classList.toggle('is-fullscreen');
    if (fullscreenBtn) fullscreenBtn.textContent = isFull ? 'Exit focus' : 'Fullscreen';
  },
  onDissolvePlayToggle: () => {
    state.settings.dissolvePlaying = !state.settings.dissolvePlaying;
    const b = document.getElementById('dissolvePlayBtn');
    if (b) b.textContent = state.settings.dissolvePlaying ? 'Pause' : 'Play';
    syncAnimationLoop(true);
  },
  onDissolveReplay: () => {
    state.settings.dissolveAmount = state.settings.dissolveReverse ? 100 : 0;
    state.settings.dissolvePlaying = true;
    controlsApi.syncUI();
    syncAnimationLoop(true);
  },
  onCaptureFrame: () => {
    const scale = parseInt(document.getElementById('exportScale')?.value || '2', 10) || 2;
    exportMeshToPng(state, scale);
  },
  onExportVideo: async ({ maxDim, durationSec }) => {
    if (!state.analysis) return;
    const btn = document.getElementById('exportVideoBtn');
    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Recording...';
      }
      setStatus('Exporting dissolve video...', 'working');
      await exportDissolveVideo(state, {
        maxDim,
        durationSec,
        onProgress: (p) => {
          if (btn) btn.textContent = `Recording ${Math.round(p * 100)}%`;
        },
      });
      setStatus('Video exported', 'ready');
    } catch (err) {
      console.error(err);
      setStatus(err.message || 'Video export failed', 'idle');
      alert(err.message || 'Could not export video.');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Export Video';
      }
    }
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
    state.snapshotDataUrl = null;
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyZoomPan();

    Object.assign(state.settings, createDefaultSettings());
    controlsApi.syncUI();
    controlsApi.resetHistory();

    fileInput.value = '';
    canvasViewport.classList.add('hidden');
    dropzone.classList.remove('hidden');
    studioMain.classList.remove('is-fullscreen');
    if (fullscreenBtn) fullscreenBtn.textContent = 'Fullscreen';

    replaceBtn.disabled = true;
    resetBtn.disabled = true;
    exportBtn.disabled = true;
    if (open3dStudioBtn) open3dStudioBtn.disabled = true;
    if (playAnimBtn) playAnimBtn.disabled = true;
    if (saveSnapshotBtn) saveSnapshotBtn.disabled = true;
    if (snapshotViewBtn) snapshotViewBtn.disabled = true;

    updateStats();
    setStatus('Ready for portrait', 'idle');
  },
});

// Wheel zoom & drag pan on canvas stage
canvasStage.addEventListener(
  'wheel',
  (e) => {
    if (!state.analysis) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    state.zoom = Math.max(0.5, Math.min(4, +(state.zoom + delta).toFixed(2)));
    if (state.zoom <= 1) {
      state.panX = 0;
      state.panY = 0;
    }
    applyZoomPan();
  },
  { passive: false }
);

let isPanning = false;
let panStartX = 0;
let panStartY = 0;
canvasViewport.addEventListener('mousedown', (e) => {
  if (state.zoom <= 1.02) return;
  isPanning = true;
  panStartX = e.clientX - state.panX;
  panStartY = e.clientY - state.panY;
  canvasViewport.classList.add('is-panning');
});
window.addEventListener('mousemove', (e) => {
  if (!isPanning) return;
  state.panX = e.clientX - panStartX;
  state.panY = e.clientY - panStartY;
  applyZoomPan();
});
window.addEventListener('mouseup', () => {
  if (!isPanning) return;
  isPanning = false;
  canvasViewport.classList.remove('is-panning');
});

// File upload & drag-and-drop listeners
const selectPhotoBtn = document.getElementById('selectPhotoBtn');
function openFilePicker() {
  fileInput.value = '';
  fileInput.click();
}

fileInput.addEventListener('click', () => {
  fileInput.value = '';
});

if (selectPhotoBtn) {
  // <label for="fileInput"> opens file dialog natively; stop propagation so dropzone doesn't double-open
  selectPhotoBtn.addEventListener('click', (e) => {
    e.stopPropagation();
  });
}

dropzone.addEventListener('click', (e) => {
  if (e.target === fileInput || (selectPhotoBtn && selectPhotoBtn.contains(e.target))) return;
  openFilePicker();
});

dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    openFilePicker();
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
  if (!state.analysis || (!state.settings.mouseInteract && !state.settings.mouseLight)) return;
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

// Initialize real-time global generation counter
initLiveCounter();

// Lazy-load 3D Mesh Studio ONLY when the user clicks "Open 3D Studio"
if (open3dStudioBtn) {
  open3dStudioBtn.addEventListener('click', async () => {
    if (!state.analysis || !state.points.length) return;
    const { open3dStudio } = await import('./studio3d.js');
    open3dStudio(state);
  });
}

// Optional ?image= and ?mode= URL parameters for quick testing / demo loading
const params = new URLSearchParams(window.location.search);
const autoMode = params.get('mode');
if (autoMode === 'lightPaper') {
  state.settings.renderMode = 'lightPaper';
  state.settings.theme = 'paper';
  state.settings.bgColor = '#FAFAF8';
  state.settings.meshColor = '#44484C';
  state.settings.highlightColor = '#B6B9BC';
  state.settings.shadowColor = '#0C0D0E';
  controlsApi.syncUI();
  controlsApi.resetHistory();
}
if (params.get('dissolve') === '1') {
  state.settings.dissolveEnabled = true;
  state.settings.bgColor = '#030812';
  state.settings.meshColor = '#2E8BFF';
  state.settings.highlightColor = '#8EF6FF';
  state.settings.shadowColor = '#0E2B5C';
  state.settings.dissolveColor = '#5CE1FF';
  state.settings.dissolveAmount = 42;
  controlsApi.syncUI();
  controlsApi.resetHistory();
}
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

// 3-Step Onboarding Walkthrough
(function initOnboarding() {
  const modal = document.getElementById('onboardModal');
  const stepNum = document.getElementById('onboardStepNum');
  const dots = document.querySelectorAll('#onboardModal .onboard-dot');
  const visual = document.getElementById('onboardVisual');
  const titleEl = document.getElementById('onboardTitle');
  const descEl = document.getElementById('onboardDesc');
  const skipBtn = document.getElementById('onboardSkipBtn');
  const nextBtn = document.getElementById('onboardNextBtn');
  const guideBtn = document.getElementById('guideBtn');

  if (!modal) return;

  const STEPS = [
    {
      num: '01 / 03',
      title: 'Upload your portrait',
      desc: 'Drop or select any JPG, PNG, or WEBP photograph. Facial landmarks and edge geometry are analyzed locally in your browser.',
      cta: 'Next',
      svg: `<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25">
        <rect x="3" y="3" width="18" height="18" rx="2" stroke="#C47D53" />
        <circle cx="8.5" cy="8.5" r="1.5" fill="#E8D5B7" stroke="none" />
        <path d="m21 15-5-5L5 21" stroke="#E8D5B7" />
      </svg>`,
    },
    {
      num: '02 / 03',
      title: 'Refine in Mesh Studio',
      desc: 'Adjust geometry, portrait regions, lighting, depth, rendering styles, and presets in real time with undo/redo and snapshots.',
      cta: 'Next',
      svg: `<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25">
        <polygon points="12,2 21,8 18,20 6,20 3,8" stroke="#C47D53" />
        <line x1="12" y1="2" x2="12" y2="12" stroke="#E8D5B7" />
        <line x1="3" y1="8" x2="12" y2="12" stroke="#E8D5B7" />
        <line x1="21" y1="8" x2="12" y2="12" stroke="#E8D5B7" />
        <line x1="6" y1="20" x2="12" y2="12" stroke="#C47D53" />
        <line x1="18" y1="20" x2="12" y2="12" stroke="#C47D53" />
        <circle cx="12" cy="12" r="1.5" fill="#E8D5B7" stroke="none" />
      </svg>`,
    },
    {
      num: '03 / 03',
      title: 'Compare & export high-res PNG',
      desc: 'Zoom, compare before/after snapshots, toggle motion, and export full-resolution PNG artwork up to 3x scale.',
      cta: "Let's make one",
      svg: `<svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" stroke="#C47D53" />
        <polyline points="7 10 12 15 17 10" stroke="#E8D5B7" />
        <line x1="12" y1="15" x2="12" y2="3" stroke="#E8D5B7" />
      </svg>`,
    },
  ];

  let currentStep = 0;

  function renderStep(idx) {
    const s = STEPS[idx];
    stepNum.textContent = s.num;
    titleEl.textContent = s.title;
    descEl.textContent = s.desc;
    visual.innerHTML = s.svg;
    nextBtn.textContent = s.cta;
    dots.forEach((d, i) => d.classList.toggle('active', i === idx));
  }

  function openModal() {
    currentStep = 0;
    renderStep(currentStep);
    modal.classList.remove('hidden');
  }

  function closeModal() {
    modal.classList.add('hidden');
    try {
      localStorage.setItem('humanMeshOnboarded', '1');
    } catch {
      // ignore storage errors
    }
  }

  skipBtn.addEventListener('click', closeModal);
  nextBtn.addEventListener('click', () => {
    if (currentStep < STEPS.length - 1) {
      currentStep++;
      renderStep(currentStep);
    } else {
      closeModal();
    }
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
      closeModal();
    }
  });

  if (guideBtn) {
    guideBtn.addEventListener('click', openModal);
  }

  let alreadySeen = false;
  try {
    alreadySeen = localStorage.getItem('humanMeshOnboarded') === '1';
  } catch {
    alreadySeen = false;
  }
  if (!autoImage && !alreadySeen) {
    openModal();
  }
})();
