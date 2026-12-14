/**
 * controls.js
 * Binds all UI controls, presets, view-mode switches, and export triggers
 * to the central application state.
 */

import { COLOR_THEMES } from './renderer.js';

export function createDefaultSettings() {
  return {
    theme: 'copper',
    bgColor: '#080D0D',
    pointDensity: 11000,
    triangleSize: 85,
    faceDetail: 85,
    edgeSensitivity: 75,
    lineThickness: 0.75,
    meshOpacity: 95,
    showOriginalUnderlay: false,
    showMesh: true,
    animateMesh: false,
    mouseInteract: true,
    pulseLines: false,
    viewMode: 'mesh', // 'mesh' | 'split' | 'original'
  };
}

export function initControls(settings, callbacks) {
  const {
    onGeometryChange,
    onStyleChange,
    onViewModeChange,
    onExport,
    onReset,
    onReplaceClick,
  } = callbacks;

  let geomTimer = null;
  function scheduleGeometry() {
    clearTimeout(geomTimer);
    geomTimer = setTimeout(() => onGeometryChange(), 55);
  }

  // Helper to bind range slider + label readout
  function bindRange(id, valId, key, formatter, isGeometry = false) {
    const input = document.getElementById(id);
    const readout = document.getElementById(valId);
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
      }
    });
  }

  bindRange('pointDensity', 'pointDensityVal', 'pointDensity', (v) => `${Math.round(v)}`, true);
  bindRange('triangleSize', 'triangleSizeVal', 'triangleSize', (v) => `${Math.round(v)}%`, false);
  bindRange('faceDetail', 'faceDetailVal', 'faceDetail', (v) => `${Math.round(v)}%`, true);
  bindRange('edgeSensitivity', 'edgeSensitivityVal', 'edgeSensitivity', (v) => `${Math.round(v)}%`, true);
  bindRange('lineThickness', 'lineThicknessVal', 'lineThickness', (v) => `${v.toFixed(1)} px`, false);
  bindRange('meshOpacity', 'meshOpacityVal', 'meshOpacity', (v) => `${Math.round(v)}%`, false);

  // Color presets
  const presetBtns = document.querySelectorAll('#presetGrid .preset-btn');
  const bgPicker = document.getElementById('bgColorPicker');
  const bgHex = document.getElementById('bgColorHex');

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.preset;
      if (!COLOR_THEMES[preset]) return;

      presetBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');

      settings.theme = preset;
      settings.bgColor = COLOR_THEMES[preset].bg;
      bgPicker.value = settings.bgColor;
      bgHex.textContent = settings.bgColor.toUpperCase();
      onStyleChange();
    });
  });

  // Background color picker
  bgPicker.addEventListener('input', () => {
    settings.bgColor = bgPicker.value;
    bgHex.textContent = bgPicker.value.toUpperCase();
    onStyleChange();
  });

  // Checkboxes
  function bindCheck(id, key) {
    const el = document.getElementById(id);
    el.checked = settings[key];
    el.addEventListener('change', () => {
      settings[key] = el.checked;
      onStyleChange();
    });
  }

  bindCheck('showOriginalUnderlay', 'showOriginalUnderlay');
  bindCheck('showMeshToggle', 'showMesh');
  bindCheck('animateMesh', 'animateMesh');
  bindCheck('mouseInteract', 'mouseInteract');
  bindCheck('pulseLines', 'pulseLines');

  // View mode segmented control
  const segBtns = document.querySelectorAll('.segmented-control .seg-btn');
  segBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      segBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      settings.viewMode = btn.dataset.view;
      onViewModeChange(settings.viewMode);
    });
  });

  // Export button
  document.getElementById('exportBtn').addEventListener('click', () => {
    const scale = parseInt(document.getElementById('exportScale').value, 10) || 2;
    onExport(scale);
  });

  // Header Reset & Replace buttons
  document.getElementById('resetBtn').addEventListener('click', onReset);
  document.getElementById('replaceBtn').addEventListener('click', onReplaceClick);

  // Sync UI back to defaults on reset
  return {
    syncUI() {
      document.getElementById('pointDensity').value = settings.pointDensity;
      document.getElementById('pointDensityVal').textContent = `${settings.pointDensity}`;
      document.getElementById('triangleSize').value = settings.triangleSize;
      document.getElementById('triangleSizeVal').textContent = `${settings.triangleSize}%`;
      document.getElementById('faceDetail').value = settings.faceDetail;
      document.getElementById('faceDetailVal').textContent = `${settings.faceDetail}%`;
      document.getElementById('edgeSensitivity').value = settings.edgeSensitivity;
      document.getElementById('edgeSensitivityVal').textContent = `${settings.edgeSensitivity}%`;
      document.getElementById('lineThickness').value = settings.lineThickness;
      document.getElementById('lineThicknessVal').textContent = `${settings.lineThickness.toFixed(1)} px`;
      document.getElementById('meshOpacity').value = settings.meshOpacity;
      document.getElementById('meshOpacityVal').textContent = `${settings.meshOpacity}%`;

      bgPicker.value = settings.bgColor;
      bgHex.textContent = settings.bgColor.toUpperCase();

      presetBtns.forEach((b) => {
        b.classList.toggle('active', b.dataset.preset === settings.theme);
      });

      document.getElementById('showOriginalUnderlay').checked = settings.showOriginalUnderlay;
      document.getElementById('showMeshToggle').checked = settings.showMesh;
      document.getElementById('animateMesh').checked = settings.animateMesh;
      document.getElementById('mouseInteract').checked = settings.mouseInteract;
      document.getElementById('pulseLines').checked = settings.pulseLines;

      segBtns.forEach((b) => {
        b.classList.toggle('active', b.dataset.view === settings.viewMode);
      });
    },
  };
}
