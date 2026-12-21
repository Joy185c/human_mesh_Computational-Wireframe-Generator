/**
 * controls.js
 * Binds all Mesh Studio controls:
 * - Wireframe Mode (Dark Cinematic | Light Paper) with 3D card-flip
 * - 6 Premium Presets + Local Custom Presets
 * - Geometry & Portrait Region sliders + visibility toggles
 * - Depth, Lighting, Color & Glow controls
 * - 4 Rendering Styles (Wireframe, Point Cloud, Solid Polygon, Hybrid)
 * - Undo / Redo history stack + Keyboard shortcuts
 * - Animation, Snapshot, Zoom/Pan, Fullscreen & Export triggers
 */

import { COLOR_THEMES } from './renderer.js';
import { DISSOLVE_PRESETS } from './dissolveEngine.js';

const CUSTOM_PRESETS_KEY = 'humanMeshCustomPresets';

export function createDefaultSettings() {
  return {
    renderMode: 'dark',
    theme: 'copper',
    renderStyle: 'wireframe',
    // Geometry
    pointDensity: 7500,
    triangleSize: 85,
    lineThickness: 0.75,
    meshOpacity: 95,
    vertexSize: 0.6,
    edgeSensitivity: 75,
    // Portrait regions
    faceDetail: 85,
    hairDetail: 75,
    clothingDetail: 65,
    bgDetail: 20,
    showFace: true,
    showHair: true,
    showClothing: true,
    showBackground: true,
    // Depth & Lighting
    depthIntensity: 55,
    lightDirection: 315,
    lightIntensity: 60,
    shadowStrength: 50,
    highlightStrength: 65,
    contrast: 55,
    perspective: 25,
    // Color & Glow
    bgColor: '#080D0D',
    meshColor: '#C67C4E',
    highlightColor: '#F4EADA',
    shadowColor: '#703E2A',
    glowIntensity: 0,
    // View & Animation
    showOriginalUnderlay: false,
    showMesh: true,
    mouseInteract: true,
    mouseLight: false,
    pulseLines: false,
    animPlaying: false,
    animType: 'depth',
    animSpeed: 1,
    viewMode: 'mesh',
    // Mesh Dissolve
    dissolveEnabled: false,
    dissolvePreset: 'cyberBlue',
    dissolveMode: 'squares',
    dissolveDirection: 'right-to-left',
    dissolveAmount: 38,
    dissolveParticleSize: 2.4,
    dissolveParticleDensity: 75,
    dissolveScatter: 65,
    dissolveRotation: 60,
    dissolveTurbulence: 50,
    dissolveGlow: 75,
    dissolveDepth: 55,
    dissolveSpeed: 1.0,
    dissolveColor: '#5CE1FF',
    dissolvePlaying: false,
    dissolveReverse: false,
    dissolveLoop: true,
  };
}

const GEOMETRY_KEYS = new Set([
  'renderMode',
  'pointDensity',
  'edgeSensitivity',
  'faceDetail',
  'hairDetail',
  'clothingDetail',
  'bgDetail',
]);

export function initControls(settings, callbacks) {
  const {
    onGeometryChange,
    onStyleChange,
    onViewModeChange,
    onExport,
    onReset,
    onReplaceClick,
    onSaveSnapshot,
    onZoomChange,
    onFullscreenToggle,
    onDissolvePlayToggle,
    onDissolveReplay,
    onCaptureFrame,
    onExportVideo,
  } = callbacks;

  // Undo / Redo History Stack
  const undoStack = [];
  const redoStack = [];
  const undoBtn = document.getElementById('undoBtn');
  const redoBtn = document.getElementById('redoBtn');
  let lastRecorded = JSON.stringify(settings);

  function updateHistoryButtons() {
    if (undoBtn) undoBtn.disabled = undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0;
  }

  function recordHistory() {
    const snap = JSON.stringify(settings);
    if (snap === lastRecorded) return;
    undoStack.push(lastRecorded);
    if (undoStack.length > 40) undoStack.shift();
    redoStack.length = 0;
    lastRecorded = snap;
    updateHistoryButtons();
  }

  function applySnapshotState(jsonStr) {
    const prev = JSON.parse(lastRecorded);
    const next = JSON.parse(jsonStr);
    Object.assign(settings, next);
    lastRecorded = jsonStr;
    syncUI();
    updateHistoryButtons();

    let needsGeom = false;
    for (const k of GEOMETRY_KEYS) {
      if (prev[k] !== next[k]) {
        needsGeom = true;
        break;
      }
    }
    if (needsGeom) onGeometryChange();
    else onStyleChange();
  }

  if (undoBtn) {
    undoBtn.addEventListener('click', () => {
      if (!undoStack.length) return;
      redoStack.push(lastRecorded);
      const prev = undoStack.pop();
      applySnapshotState(prev);
    });
  }

  if (redoBtn) {
    redoBtn.addEventListener('click', () => {
      if (!redoStack.length) return;
      undoStack.push(lastRecorded);
      const next = redoStack.pop();
      applySnapshotState(next);
    });
  }

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      if (undoStack.length) {
        e.preventDefault();
        undoBtn.click();
      }
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      if (redoStack.length) {
        e.preventDefault();
        redoBtn.click();
      }
    }
  });

  let geomTimer = null;
  function scheduleGeometry() {
    clearTimeout(geomTimer);
    geomTimer = setTimeout(() => {
      recordHistory();
      onGeometryChange();
    }, 55);
  }

  let styleTimer = null;
  function scheduleStyleHistory() {
    clearTimeout(styleTimer);
    styleTimer = setTimeout(() => recordHistory(), 220);
  }

  function bindRange(id, valId, key, formatter, isGeometry = false) {
    const input = document.getElementById(id);
    const readout = document.getElementById(valId);
    if (!input || !readout) return;
    input.value = settings[key];
    readout.textContent = formatter(settings[key]);

    input.addEventListener('input', () => {
      const val = parseFloat(input.value);
      settings[key] = val;
      readout.textContent = formatter(val);
      if (isGeometry) {
        scheduleGeometry();
      } else {
        onStyleChange();
        scheduleStyleHistory();
      }
    });
  }

  // Geometry & Regions
  bindRange('pointDensity', 'pointDensityVal', 'pointDensity', (v) => `${Math.round(v)}`, true);
  bindRange('triangleSize', 'triangleSizeVal', 'triangleSize', (v) => `${Math.round(v)}%`, false);
  bindRange('lineThickness', 'lineThicknessVal', 'lineThickness', (v) => `${v.toFixed(2).replace(/\.00$/, '.0')} px`, false);
  bindRange('meshOpacity', 'meshOpacityVal', 'meshOpacity', (v) => `${Math.round(v)}%`, false);
  bindRange('vertexSize', 'vertexSizeVal', 'vertexSize', (v) => `${v.toFixed(1)} px`, false);
  bindRange('edgeSensitivity', 'edgeSensitivityVal', 'edgeSensitivity', (v) => `${Math.round(v)}%`, true);

  bindRange('faceDetail', 'faceDetailVal', 'faceDetail', (v) => `${Math.round(v)}%`, true);
  bindRange('hairDetail', 'hairDetailVal', 'hairDetail', (v) => `${Math.round(v)}%`, true);
  bindRange('clothingDetail', 'clothingDetailVal', 'clothingDetail', (v) => `${Math.round(v)}%`, true);
  bindRange('bgDetail', 'bgDetailVal', 'bgDetail', (v) => `${Math.round(v)}%`, true);

  // Depth & Lighting
  bindRange('depthIntensity', 'depthIntensityVal', 'depthIntensity', (v) => `${Math.round(v)}%`, false);
  bindRange('lightDirection', 'lightDirectionVal', 'lightDirection', (v) => `${Math.round(v)}°`, false);
  bindRange('lightIntensity', 'lightIntensityVal', 'lightIntensity', (v) => `${Math.round(v)}%`, false);
  bindRange('shadowStrength', 'shadowStrengthVal', 'shadowStrength', (v) => `${Math.round(v)}%`, false);
  bindRange('highlightStrength', 'highlightStrengthVal', 'highlightStrength', (v) => `${Math.round(v)}%`, false);
  bindRange('contrast', 'contrastVal', 'contrast', (v) => `${Math.round(v)}%`, false);
  bindRange('perspective', 'perspectiveVal', 'perspective', (v) => `${Math.round(v)}%`, false);
  bindRange('glowIntensity', 'glowIntensityVal', 'glowIntensity', (v) => `${Math.round(v)}%`, false);

  // Color Pickers
  const colorBindings = [
    ['bgColorPicker', 'bgColorHex', 'bgColor'],
    ['meshColorPicker', 'meshColorHex', 'meshColor'],
    ['highlightColorPicker', 'highlightColorHex', 'highlightColor'],
    ['shadowColorPicker', 'shadowColorHex', 'shadowColor'],
  ];

  colorBindings.forEach(([pickerId, hexId, key]) => {
    const picker = document.getElementById(pickerId);
    const hex = document.getElementById(hexId);
    if (!picker || !hex) return;
    picker.value = settings[key];
    hex.textContent = settings[key].toUpperCase();
    picker.addEventListener('input', () => {
      settings[key] = picker.value;
      hex.textContent = picker.value.toUpperCase();
      onStyleChange();
      scheduleStyleHistory();
    });
  });

  // Wireframe Mode (Dark Cinematic | Light Paper) with 3D card flip
  const modeBtns = document.querySelectorAll('.mode-segmented .mode-btn');
  const presetBtns = document.querySelectorAll('#presetGrid .preset-btn');
  const styleBtns = document.querySelectorAll('#renderStyleGrid .style-btn');

  function triggerModeFlip(callback) {
    const meshWrap = document.getElementById('meshCanvasWrap');
    if (meshWrap && !meshWrap.classList.contains('hidden')) {
      meshWrap.classList.remove('is-flipping-in', 'is-flipping-out');
      void meshWrap.offsetWidth;
      meshWrap.classList.add('is-flipping-out');
      setTimeout(() => {
        callback();
        meshWrap.classList.remove('is-flipping-out');
        meshWrap.classList.add('is-flipping-in');
        setTimeout(() => meshWrap.classList.remove('is-flipping-in'), 260);
      }, 190);
    } else {
      callback();
    }
  }

  function applyThemePreset(presetKey, flip = false) {
    const t = COLOR_THEMES[presetKey];
    if (!t) return;
    const prevMode = settings.renderMode;

    settings.theme = presetKey;
    settings.renderMode = t.renderMode;
    settings.bgColor = t.bg;
    settings.meshColor = t.hexMid;
    settings.highlightColor = t.hexHigh;
    settings.shadowColor = t.hexLow;
    syncUI();
    recordHistory();

    const modeChanged = prevMode !== settings.renderMode;
    const exec = () => {
      if (modeChanged) onGeometryChange();
      else onStyleChange();
    };
    if (flip && modeChanged) triggerModeFlip(exec);
    else exec();
  }

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode;
      if (mode !== 'dark' && mode !== 'lightPaper') return;
      if (settings.renderMode === mode) return;

      modeBtns.forEach((b) => b.classList.remove('active', 'is-flipping'));
      void btn.offsetWidth;
      btn.classList.add('active', 'is-flipping');

      const targetPreset = mode === 'lightPaper' ? 'paper' : (settings.theme === 'paper' ? 'copper' : settings.theme);
      applyThemePreset(targetPreset, true);
    });
  });

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      applyThemePreset(btn.dataset.preset, true);
    });
  });

  // Rendering Style (Wireframe | Point Cloud | Solid Polygon | Hybrid)
  styleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.renderStyle = btn.dataset.style;
      styleBtns.forEach((b) => b.classList.toggle('active', b === btn));
      recordHistory();
      onStyleChange();
    });
  });

  // Custom Local Presets
  const savePresetBtn = document.getElementById('savePresetBtn');
  const customPresetsList = document.getElementById('customPresetsList');

  function loadCustomPresets() {
    try {
      return JSON.parse(localStorage.getItem(CUSTOM_PRESETS_KEY) || '[]');
    } catch {
      return [];
    }
  }

  function renderCustomPresets() {
    if (!customPresetsList) return;
    const list = loadCustomPresets();
    customPresetsList.innerHTML = '';
    customPresetsList.classList.toggle('hidden', list.length === 0);

    list.forEach((item, idx) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'custom-preset-chip';
      chip.innerHTML = `<span>${item.name}</span><span class="custom-preset-del" data-del="${idx}" title="Delete preset">×</span>`;
      chip.addEventListener('click', (e) => {
        if (e.target.dataset.del !== undefined) {
          const updated = loadCustomPresets();
          updated.splice(idx, 1);
          localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(updated));
          renderCustomPresets();
          return;
        }
        const prevMode = settings.renderMode;
        const prevDensity = settings.pointDensity;
        Object.assign(settings, item.data);
        syncUI();
        recordHistory();
        if (prevMode !== settings.renderMode || prevDensity !== settings.pointDensity) {
          onGeometryChange();
        } else {
          onStyleChange();
        }
      });
      customPresetsList.appendChild(chip);
    });
  }

  if (savePresetBtn) {
    savePresetBtn.addEventListener('click', () => {
      const list = loadCustomPresets();
      const name = `Custom ${list.length + 1}`;
      list.push({ name, data: { ...settings } });
      try {
        localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(list));
      } catch {
        // ignore quota errors
      }
      renderCustomPresets();
    });
  }
  renderCustomPresets();

  // Checkboxes
  function bindCheck(id, key) {
    const el = document.getElementById(id);
    if (!el) return;
    el.checked = settings[key];
    el.addEventListener('change', () => {
      settings[key] = el.checked;
      recordHistory();
      onStyleChange();
    });
  }

  bindCheck('showFace', 'showFace');
  bindCheck('showHair', 'showHair');
  bindCheck('showClothing', 'showClothing');
  bindCheck('showBackground', 'showBackground');
  bindCheck('showOriginalUnderlay', 'showOriginalUnderlay');
  bindCheck('showMeshToggle', 'showMesh');
  bindCheck('mouseInteract', 'mouseInteract');
  bindCheck('mouseLightToggle', 'mouseLight');
  bindCheck('pulseLines', 'pulseLines');

  // View mode segmented control
  const segBtns = document.querySelectorAll('.segmented-control .seg-btn');
  segBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      segBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      settings.viewMode = btn.dataset.view;
      onViewModeChange(settings.viewMode);
    });
  });

  // Animation Controls
  const playAnimBtn = document.getElementById('playAnimBtn');
  const animTypeSelect = document.getElementById('animTypeSelect');
  const animSpeedInput = document.getElementById('animSpeed');

  if (playAnimBtn) {
    playAnimBtn.addEventListener('click', () => {
      settings.animPlaying = !settings.animPlaying;
      playAnimBtn.textContent = settings.animPlaying ? 'Pause' : 'Play';
      onStyleChange(true);
    });
  }
  if (animTypeSelect) {
    animTypeSelect.addEventListener('change', () => {
      settings.animType = animTypeSelect.value;
      onStyleChange(true);
    });
  }
  if (animSpeedInput) {
    animSpeedInput.addEventListener('input', () => {
      settings.animSpeed = parseFloat(animSpeedInput.value) || 1;
    });
  }

  // Bottom bar buttons
  document.getElementById('saveSnapshotBtn')?.addEventListener('click', onSaveSnapshot);
  document.getElementById('zoomInBtn')?.addEventListener('click', () => onZoomChange('in'));
  document.getElementById('zoomOutBtn')?.addEventListener('click', () => onZoomChange('out'));
  document.getElementById('zoomFitBtn')?.addEventListener('click', () => onZoomChange('fit'));
  document.getElementById('fullscreenBtn')?.addEventListener('click', onFullscreenToggle);

  // Mesh Dissolve Controls & Presets
  const dissolveEnabledEl = document.getElementById('dissolveEnabled');
  const dissolveControlsWrap = document.getElementById('dissolveControlsWrap');
  const dissolveTimelineBar = document.getElementById('dissolveTimelineBar');
  const dissolvePresetBtns = document.querySelectorAll('#dissolvePresetGrid .preset-btn');
  const dissolveModeSel = document.getElementById('dissolveMode');
  const dissolveDirSel = document.getElementById('dissolveDirection');
  const dissolveColorPicker = document.getElementById('dissolveColorPicker');
  const dissolveColorHex = document.getElementById('dissolveColorHex');
  const dissolveTimeline = document.getElementById('dissolveTimeline');
  const dissolveTimelineVal = document.getElementById('dissolveTimelineVal');

  function syncDissolveVisibility() {
    if (dissolveControlsWrap) dissolveControlsWrap.classList.toggle('is-disabled', !settings.dissolveEnabled);
    if (dissolveTimelineBar) dissolveTimelineBar.classList.toggle('hidden', !settings.dissolveEnabled);
  }
  syncDissolveVisibility();

  if (dissolveEnabledEl) {
    dissolveEnabledEl.checked = settings.dissolveEnabled;
    dissolveEnabledEl.addEventListener('change', () => {
      settings.dissolveEnabled = dissolveEnabledEl.checked;
      if (!settings.dissolveEnabled) settings.dissolvePlaying = false;
      syncDissolveVisibility();
      recordHistory();
      onStyleChange();
    });
  }

  dissolvePresetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.dpreset;
      const dp = DISSOLVE_PRESETS[key];
      if (!dp) return;
      settings.dissolvePreset = key;
      settings.renderMode = 'dark';
      settings.bgColor = dp.bg;
      settings.meshColor = dp.mesh;
      settings.highlightColor = dp.highlight;
      settings.shadowColor = dp.shadow;
      settings.dissolveColor = dp.particle;
      settings.dissolveGlow = dp.glow;
      settings.glowIntensity = Math.round(dp.glow * 0.45);
      syncUI();
      recordHistory();
      onStyleChange();
    });
  });

  if (dissolveModeSel) {
    dissolveModeSel.addEventListener('change', () => {
      settings.dissolveMode = dissolveModeSel.value;
      recordHistory();
      onStyleChange();
    });
  }
  if (dissolveDirSel) {
    dissolveDirSel.addEventListener('change', () => {
      settings.dissolveDirection = dissolveDirSel.value;
      recordHistory();
      onStyleChange();
    });
  }

  if (dissolveColorPicker && dissolveColorHex) {
    dissolveColorPicker.addEventListener('input', () => {
      settings.dissolveColor = dissolveColorPicker.value;
      dissolveColorHex.textContent = dissolveColorPicker.value.toUpperCase();
      onStyleChange();
      scheduleStyleHistory();
    });
  }

  bindRange('dissolveAmount', 'dissolveAmountVal', 'dissolveAmount', (v) => `${Math.round(v)}%`, false);
  bindRange('dissolveParticleSize', 'dissolveParticleSizeVal', 'dissolveParticleSize', (v) => `${v.toFixed(1)} px`, false);
  bindRange('dissolveParticleDensity', 'dissolveParticleDensityVal', 'dissolveParticleDensity', (v) => `${Math.round(v)}%`, false);
  bindRange('dissolveScatter', 'dissolveScatterVal', 'dissolveScatter', (v) => `${Math.round(v)}%`, false);
  bindRange('dissolveRotation', 'dissolveRotationVal', 'dissolveRotation', (v) => `${Math.round(v)}%`, false);
  bindRange('dissolveTurbulence', 'dissolveTurbulenceVal', 'dissolveTurbulence', (v) => `${Math.round(v)}%`, false);
  bindRange('dissolveGlow', 'dissolveGlowVal', 'dissolveGlow', (v) => `${Math.round(v)}%`, false);
  bindRange('dissolveDepth', 'dissolveDepthVal', 'dissolveDepth', (v) => `${Math.round(v)}%`, false);
  bindRange('dissolveSpeed', 'dissolveSpeedVal', 'dissolveSpeed', (v) => `${v.toFixed(2).replace(/\.00$/, '.0')}x`, false);

  // Sync dissolveAmount <-> dissolveTimeline scrubber
  const dissolveAmountEl = document.getElementById('dissolveAmount');
  if (dissolveAmountEl && dissolveTimeline && dissolveTimelineVal) {
    dissolveAmountEl.addEventListener('input', () => {
      dissolveTimeline.value = settings.dissolveAmount;
      dissolveTimelineVal.textContent = `${Math.round(settings.dissolveAmount)}%`;
    });
    dissolveTimeline.addEventListener('input', () => {
      const v = parseFloat(dissolveTimeline.value);
      settings.dissolveAmount = v;
      dissolveAmountEl.value = v;
      document.getElementById('dissolveAmountVal').textContent = `${Math.round(v)}%`;
      dissolveTimelineVal.textContent = `${Math.round(v)}%`;
      onStyleChange();
    });
  }

  bindCheck('dissolveReverse', 'dissolveReverse');
  bindCheck('dissolveLoop', 'dissolveLoop');
  document.getElementById('dissolvePlayBtn')?.addEventListener('click', onDissolvePlayToggle);
  document.getElementById('dissolveReplayBtn')?.addEventListener('click', onDissolveReplay);
  document.getElementById('captureFrameBtn')?.addEventListener('click', onCaptureFrame);
  document.getElementById('exportVideoBtn')?.addEventListener('click', () => {
    const maxDim = parseInt(document.getElementById('videoResSelect')?.value || '1080', 10);
    const durationSec = parseInt(document.getElementById('videoDurSelect')?.value || '5', 10);
    onExportVideo({ maxDim, durationSec });
  });

  // Mobile collapsible panels
  document.querySelectorAll('.mobile-collapse-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const panel = document.getElementById(btn.dataset.target);
      if (panel) panel.classList.toggle('is-collapsed');
    });
  });

  // Export, Reset & Replace
  document.getElementById('exportBtn').addEventListener('click', () => {
    const scale = parseInt(document.getElementById('exportScale').value, 10) || 2;
    onExport(scale);
  });
  document.getElementById('resetBtn').addEventListener('click', onReset);
  document.getElementById('replaceBtn').addEventListener('click', onReplaceClick);

  function syncUI() {
    const setVal = (id, valId, v, fmt) => {
      const el = document.getElementById(id);
      const out = document.getElementById(valId);
      if (el) el.value = v;
      if (out) out.textContent = fmt(v);
    };
    setVal('pointDensity', 'pointDensityVal', settings.pointDensity, (v) => `${v}`);
    setVal('triangleSize', 'triangleSizeVal', settings.triangleSize, (v) => `${v}%`);
    setVal('lineThickness', 'lineThicknessVal', settings.lineThickness, (v) => `${v.toFixed(2).replace(/\.00$/, '.0')} px`);
    setVal('meshOpacity', 'meshOpacityVal', settings.meshOpacity, (v) => `${v}%`);
    setVal('vertexSize', 'vertexSizeVal', settings.vertexSize, (v) => `${v.toFixed(1)} px`);
    setVal('edgeSensitivity', 'edgeSensitivityVal', settings.edgeSensitivity, (v) => `${v}%`);

    setVal('faceDetail', 'faceDetailVal', settings.faceDetail, (v) => `${v}%`);
    setVal('hairDetail', 'hairDetailVal', settings.hairDetail, (v) => `${v}%`);
    setVal('clothingDetail', 'clothingDetailVal', settings.clothingDetail, (v) => `${v}%`);
    setVal('bgDetail', 'bgDetailVal', settings.bgDetail, (v) => `${v}%`);

    setVal('depthIntensity', 'depthIntensityVal', settings.depthIntensity, (v) => `${v}%`);
    setVal('lightDirection', 'lightDirectionVal', settings.lightDirection, (v) => `${v}°`);
    setVal('lightIntensity', 'lightIntensityVal', settings.lightIntensity, (v) => `${v}%`);
    setVal('shadowStrength', 'shadowStrengthVal', settings.shadowStrength, (v) => `${v}%`);
    setVal('highlightStrength', 'highlightStrengthVal', settings.highlightStrength, (v) => `${v}%`);
    setVal('contrast', 'contrastVal', settings.contrast, (v) => `${v}%`);
    setVal('perspective', 'perspectiveVal', settings.perspective, (v) => `${v}%`);
    setVal('glowIntensity', 'glowIntensityVal', settings.glowIntensity, (v) => `${v}%`);

    colorBindings.forEach(([pickerId, hexId, key]) => {
      const p = document.getElementById(pickerId);
      const h = document.getElementById(hexId);
      if (p) p.value = settings[key];
      if (h) h.textContent = settings[key].toUpperCase();
    });

    presetBtns.forEach((b) => b.classList.toggle('active', b.dataset.preset === settings.theme));
    modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === settings.renderMode));
    styleBtns.forEach((b) => b.classList.toggle('active', b.dataset.style === settings.renderStyle));
    segBtns.forEach((b) => b.classList.toggle('active', b.dataset.view === settings.viewMode));

    const checkMap = [
      ['showFace', 'showFace'],
      ['showHair', 'showHair'],
      ['showClothing', 'showClothing'],
      ['showBackground', 'showBackground'],
      ['showOriginalUnderlay', 'showOriginalUnderlay'],
      ['showMeshToggle', 'showMesh'],
      ['mouseInteract', 'mouseInteract'],
      ['mouseLightToggle', 'mouseLight'],
      ['pulseLines', 'pulseLines'],
    ];
    checkMap.forEach(([id, key]) => {
      const el = document.getElementById(id);
      if (el) el.checked = settings[key];
    });

    if (playAnimBtn) playAnimBtn.textContent = settings.animPlaying ? 'Pause' : 'Play';
    if (animTypeSelect) animTypeSelect.value = settings.animType;
    if (animSpeedInput) animSpeedInput.value = settings.animSpeed;

    // Sync Dissolve UI
    if (dissolveEnabledEl) dissolveEnabledEl.checked = settings.dissolveEnabled;
    syncDissolveVisibility();
    if (dissolveModeSel) dissolveModeSel.value = settings.dissolveMode;
    if (dissolveDirSel) dissolveDirSel.value = settings.dissolveDirection;
    if (dissolveColorPicker) dissolveColorPicker.value = settings.dissolveColor;
    if (dissolveColorHex) dissolveColorHex.textContent = settings.dissolveColor.toUpperCase();
    dissolvePresetBtns.forEach((b) => b.classList.toggle('active', b.dataset.dpreset === settings.dissolvePreset));

    setVal('dissolveAmount', 'dissolveAmountVal', settings.dissolveAmount, (v) => `${Math.round(v)}%`);
    setVal('dissolveParticleSize', 'dissolveParticleSizeVal', settings.dissolveParticleSize, (v) => `${v.toFixed(1)} px`);
    setVal('dissolveParticleDensity', 'dissolveParticleDensityVal', settings.dissolveParticleDensity, (v) => `${Math.round(v)}%`);
    setVal('dissolveScatter', 'dissolveScatterVal', settings.dissolveScatter, (v) => `${Math.round(v)}%`);
    setVal('dissolveRotation', 'dissolveRotationVal', settings.dissolveRotation, (v) => `${Math.round(v)}%`);
    setVal('dissolveTurbulence', 'dissolveTurbulenceVal', settings.dissolveTurbulence, (v) => `${Math.round(v)}%`);
    setVal('dissolveGlow', 'dissolveGlowVal', settings.dissolveGlow, (v) => `${Math.round(v)}%`);
    setVal('dissolveDepth', 'dissolveDepthVal', settings.dissolveDepth, (v) => `${Math.round(v)}%`);
    setVal('dissolveSpeed', 'dissolveSpeedVal', settings.dissolveSpeed, (v) => `${v.toFixed(2).replace(/\.00$/, '.0')}x`);

    if (dissolveTimeline) dissolveTimeline.value = settings.dissolveAmount;
    if (dissolveTimelineVal) dissolveTimelineVal.textContent = `${Math.round(settings.dissolveAmount)}%`;
    const dPlayBtn = document.getElementById('dissolvePlayBtn');
    if (dPlayBtn) dPlayBtn.textContent = settings.dissolvePlaying ? 'Pause' : 'Play';
    const dRev = document.getElementById('dissolveReverse');
    if (dRev) dRev.checked = settings.dissolveReverse;
    const dLoop = document.getElementById('dissolveLoop');
    if (dLoop) dLoop.checked = settings.dissolveLoop;
  }

  return {
    syncUI,
    resetHistory() {
      undoStack.length = 0;
      redoStack.length = 0;
      lastRecorded = JSON.stringify(settings);
      updateHistoryButtons();
    },
  };
}
