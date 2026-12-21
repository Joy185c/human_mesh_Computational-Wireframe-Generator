/**
 * studio3d.js
 * Lazy-loaded Three.js WebGL 2.5D Mesh Studio.
 * Uses MediaPipe 3D facial landmarks (IDW depth interpolation) + anatomical
 * cranium/neck/shoulder sculpting + vertex-colored LineSegments for crisp 3D relief.
 */

import { generateAdaptivePoints } from './pointGenerator.js';
import { buildDelaunayMesh } from './triangulation.js';

let THREE = null;
let OrbitControls = null;
let GLTFExporter = null;

const S3D_STYLES = {
  copper:       { mode: 'wire',   color: '#D48C62', bg: '#080B0B' },
  golden:       { mode: 'wire',   color: '#E0B252', bg: '#090907' },
  holoblue:     { mode: 'wire',   color: '#4DA6FF', bg: '#040914' },
  silver:       { mode: 'wire',   color: '#B6C6D6', bg: '#080B0E' },
  white:        { mode: 'solid',  color: '#DEDAD2', bg: '#0A0B0C' },
  pointCloud:   { mode: 'points', color: '#E8D5B7', bg: '#080B0B' },
  solidPolygon: { mode: 'solid',  color: '#C67C4E', bg: '#080B0B' },
  hybrid:       { mode: 'hybrid', color: '#D48C62', bg: '#080B0B' },
};

let initialized = false;
let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let meshGroup = null;
let solidMesh = null;
let wireLines = null;
let pointsMesh = null;
let keyLight = null;
let fillLight = null;
let rimLight = null;
let ambientLight = null;
let rafId = null;
let currentStateRef = null;
let cachedPoints = [];
let cachedTriangles = null;
let cachedEdges = null;
let baseDepths = null;
let isOpen = false;

const s3dSettings = {
  style: 'copper',
  depth: 65,
  density: 7500,
  lineOpacity: 90,
  rotX: 0,
  rotY: 0,
  rotZ: 0,
  autoRotate: false,
  lightDir: 315,
  lightInt: 85,
  shadow: 55,
  matColor: '#D48C62',
  bgColor: '#080B0B',
};

async function loadThreeLibs() {
  if (THREE) return;
  const [threeMod, orbitMod, gltfMod] = await Promise.all([
    import('https://esm.sh/three@0.169.0'),
    import('https://esm.sh/three@0.169.0/examples/jsm/controls/OrbitControls.js'),
    import('https://esm.sh/three@0.169.0/examples/jsm/exporters/GLTFExporter.js'),
  ]);
  THREE = threeMod;
  OrbitControls = orbitMod.OrbitControls;
  GLTFExporter = gltfMod.GLTFExporter;
}

/**
 * Computes true anatomical 2.5D depth [−0.1..1.2] for each vertex using:
 * 1. Inverse-Distance Weighted (IDW) interpolation from MediaPipe 3D facial landmarks (lm.z)
 * 2. Smooth elliptical cranium / hair / neck / shoulder sculpting
 * 3. Subtle luminance micro-relief (never used as primary depth)
 */
function computeAnatomicalDepths(points, analysis, faceData) {
  const { width, height } = analysis;
  const landmarks3d = faceData?.landmarks3d || null;
  const box = faceData?.faceBox || {
    minX: width * 0.28,
    maxX: width * 0.72,
    minY: height * 0.18,
    maxY: height * 0.6,
    cx: width * 0.5,
    cy: height * 0.39,
  };
  const faceW = Math.max(40, box.maxX - box.minX);
  const faceH = Math.max(40, box.maxY - box.minY);
  const rx = faceW * 0.72;
  const ry = faceH * 0.78;

  // Normalize MediaPipe z so nose tip is ~1.0 and ears/back of jaw are ~0.15
  let minZ = Infinity;
  let maxZ = -Infinity;
  let sampledLms = null;
  if (landmarks3d && landmarks3d.length > 0) {
    sampledLms = [];
    for (let i = 0; i < landmarks3d.length; i += 2) {
      const lm = landmarks3d[i];
      if (lm.z < minZ) minZ = lm.z;
      if (lm.z > maxZ) maxZ = lm.z;
      sampledLms.push(lm);
    }
  }
  const zSpan = Math.max(0.01, maxZ - minZ);
  const idwRadiusSq = Math.pow(faceW * 0.28, 2);

  const depths = new Float32Array(points.length);

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const dx = (p.x - box.cx) / rx;
    const dy = (p.y - box.cy) / ry;
    const r2 = dx * dx + dy * dy;

    // Base head dome
    const headDome = r2 < 1.35 ? Math.max(0, Math.cos((Math.sqrt(r2) / 1.16) * (Math.PI * 0.5))) : 0;

    // 1. Landmark IDW depth inside/near face
    let landmarkZ = headDome * 0.55;
    let landmarkBlend = 0;

    if (sampledLms && r2 < 1.25) {
      let wSum = 0;
      let zSum = 0;
      for (let k = 0; k < sampledLms.length; k++) {
        const lm = sampledLms[k];
        const ldx = p.x - lm.x;
        const ldy = p.y - lm.y;
        const dSq = ldx * ldx + ldy * ldy;
        if (dSq > idwRadiusSq) continue;
        const w = 1 / (dSq + 18);
        // MediaPipe z is negative toward camera
        const normZ = (maxZ - lm.z) / zSpan;
        wSum += w;
        zSum += w * normZ;
      }
      if (wSum > 0) {
        landmarkZ = zSum / wSum;
        landmarkBlend = Math.max(0, Math.min(1, 1 - Math.max(0, r2 - 0.65) / 0.6));
      }
    }

    // 2. Anatomical Hair, Neck, Shoulders & Clothing
    let regionZ = 0;
    if (p.region === 'hair') {
      regionZ = headDome * 0.42 + 0.12;
    } else if (p.region === 'clothing') {
      const belowChin = Math.max(0, (p.y - box.maxY) / Math.max(1, height - box.maxY));
      const torsoDx = Math.abs(p.x - box.cx) / (faceW * (0.8 + belowChin * 1.7));
      const chestCurve = torsoDx < 1 ? Math.cos(torsoDx * Math.PI * 0.5) : 0;
      // Neck slightly recessed right under chin, shoulders/chest rising smoothly
      const neckDip = belowChin < 0.18 ? 0.65 : 1.0;
      regionZ = chestCurve * 0.38 * neckDip;
    } else if (p.region === 'background') {
      regionZ = -0.06;
    }

    const faceSculpt = headDome * 0.35 + landmarkZ * 0.72;
    const baseZ = landmarkBlend * faceSculpt + (1 - landmarkBlend) * Math.max(headDome * 0.45, regionZ);

    // Subtle micro-relief from luminance (never dominates depth)
    const micro = (p.lum - 0.4) * 0.08 * (p.region === 'background' ? 0.1 : 1.0);
    depths[i] = Math.max(-0.08, Math.min(1.25, baseZ + micro));
  }

  return depths;
}

function build3DGeometries(points, triangles, edges, analysis, faceData) {
  const { width, height } = analysis;
  const scale = 2.6 / Math.max(width, height);
  const hw = width * 0.5;
  const hh = height * 0.5;

  baseDepths = computeAnatomicalDepths(points, analysis, faceData);

  const pos = new Float32Array(points.length * 3);
  const vColors = new Float32Array(points.length * 3);
  const depthScale = (s3dSettings.depth / 100) * 0.62;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    pos[i * 3] = (p.x - hw) * scale;
    pos[i * 3 + 1] = -(p.y - hh) * scale;
    pos[i * 3 + 2] = baseDepths[i] * depthScale;

    // Clamped tonal shading so facial features (eyes, brows, lips) stay distinct
    const bgDim = p.region === 'background' ? 0.38 : 1.0;
    const shade = (0.14 + Math.pow(Math.min(0.92, p.lum), 1.15) * 0.82) * bgDim;
    vColors[i * 3] = shade;
    vColors[i * 3 + 1] = shade * 0.96;
    vColors[i * 3 + 2] = shade * 0.9;
  }

  // Solid / Points BufferGeometry
  const polyGeom = new THREE.BufferGeometry();
  polyGeom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  polyGeom.setAttribute('color', new THREE.BufferAttribute(vColors, 3));

  const maxEdgePx = Math.hypot(width, height) * 0.26;
  const validIdx = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t], b = triangles[t + 1], c = triangles[t + 2];
    // Prune distant background triangles so 3D sculpture stands cleanly
    if (points[a].region === 'background' && points[b].region === 'background' && points[c].region === 'background') {
      if (t % 2 === 0) continue;
    }
    const d1 = Math.hypot(points[b].x - points[a].x, points[b].y - points[a].y);
    const d2 = Math.hypot(points[c].x - points[b].x, points[c].y - points[b].y);
    const d3 = Math.hypot(points[a].x - points[c].x, points[a].y - points[c].y);
    if (d1 < maxEdgePx && d2 < maxEdgePx && d3 < maxEdgePx) {
      validIdx.push(a, b, c);
    }
  }
  polyGeom.setIndex(validIdx);
  polyGeom.computeVertexNormals();

  // Wireframe LineSegments geometry with per-vertex shading (keeps features visible at all angles!)
  const lineIdx = [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (e.len > maxEdgePx) continue;
    if (e.region === 'background' && i % 2 === 0) continue;
    lineIdx.push(e.a, e.b);
  }
  const lineGeom = new THREE.BufferGeometry();
  lineGeom.setAttribute('position', polyGeom.getAttribute('position'));
  lineGeom.setAttribute('color', polyGeom.getAttribute('color'));
  lineGeom.setIndex(lineIdx);

  return { polyGeom, lineGeom };
}

function updateDepthOnly() {
  if (!solidMesh || !baseDepths) return;
  const depthScale = (s3dSettings.depth / 100) * 0.62;
  const posAttr = solidMesh.geometry.getAttribute('position');
  for (let i = 0; i < baseDepths.length; i++) {
    posAttr.setZ(i, baseDepths[i] * depthScale);
  }
  posAttr.needsUpdate = true;
  solidMesh.geometry.computeVertexNormals();
}

function rebuild3DMeshes(forcePointsRegen = false) {
  if (!THREE || !currentStateRef?.analysis) return;

  if (forcePointsRegen || !cachedPoints.length) {
    if (s3dSettings.density === currentStateRef.settings.pointDensity && currentStateRef.points.length && !forcePointsRegen) {
      cachedPoints = currentStateRef.points;
      cachedTriangles = currentStateRef.mesh.triangles;
      cachedEdges = currentStateRef.mesh.uniqueEdges;
    } else {
      const tempSettings = { ...currentStateRef.settings, pointDensity: s3dSettings.density, bgDetail: 12 };
      cachedPoints = generateAdaptivePoints(currentStateRef.analysis, currentStateRef.faceData, tempSettings);
      const res = buildDelaunayMesh(cachedPoints, currentStateRef.analysis);
      cachedTriangles = res.triangles;
      cachedEdges = res.uniqueEdges;
    }
  }

  if (meshGroup) {
    while (meshGroup.children.length) {
      const child = meshGroup.children[0];
      meshGroup.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }
  }

  const { polyGeom, lineGeom } = build3DGeometries(
    cachedPoints,
    cachedTriangles,
    cachedEdges,
    currentStateRef.analysis,
    currentStateRef.faceData
  );

  const solidMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(s3dSettings.matColor),
    vertexColors: true,
    roughness: 0.76,
    metalness: 0.14,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  solidMesh = new THREE.Mesh(polyGeom, solidMat);

  const lineMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(s3dSettings.matColor),
    vertexColors: true,
    transparent: true,
    opacity: s3dSettings.lineOpacity / 100,
  });
  wireLines = new THREE.LineSegments(lineGeom, lineMat);

  const ptsMat = new THREE.PointsMaterial({
    color: new THREE.Color(s3dSettings.matColor),
    size: 0.018,
    vertexColors: true,
    transparent: true,
    opacity: s3dSettings.lineOpacity / 100,
  });
  pointsMesh = new THREE.Points(polyGeom, ptsMat);

  meshGroup.add(solidMesh, wireLines, pointsMesh);
  apply3DStyleVisibility();
}

function apply3DStyleVisibility() {
  if (!solidMesh || !wireLines || !pointsMesh) return;
  const spec = S3D_STYLES[s3dSettings.style] || S3D_STYLES.copper;
  const mode = spec.mode;

  solidMesh.visible = mode === 'solid' || mode === 'hybrid';
  wireLines.visible = mode === 'wire' || mode === 'hybrid';
  pointsMesh.visible = mode === 'points';

  const col = new THREE.Color(s3dSettings.matColor);
  solidMesh.material.color.copy(col);
  wireLines.material.color.copy(col);
  wireLines.material.opacity = s3dSettings.lineOpacity / 100;
  pointsMesh.material.color.copy(col);
  pointsMesh.material.opacity = s3dSettings.lineOpacity / 100;

  if (scene) scene.background = new THREE.Color(s3dSettings.bgColor);
}

function apply3DTransformAndLight() {
  if (meshGroup) {
    meshGroup.rotation.set(
      (s3dSettings.rotX * Math.PI) / 180,
      (s3dSettings.rotY * Math.PI) / 180,
      (s3dSettings.rotZ * Math.PI) / 180
    );
  }
  if (keyLight && ambientLight) {
    const rad = (s3dSettings.lightDir * Math.PI) / 180;
    keyLight.position.set(Math.cos(rad) * 3.2, -Math.sin(rad) * 3.2, 3.0);
    keyLight.intensity = (s3dSettings.lightInt / 100) * 1.85;
    ambientLight.intensity = 0.25 + (1 - s3dSettings.shadow / 100) * 0.75;
  }
  if (controls) {
    controls.autoRotate = s3dSettings.autoRotate;
    controls.autoRotateSpeed = 1.6;
  }
}

function handleResize() {
  const viewport = document.getElementById('s3dViewport');
  if (!renderer || !camera || !viewport) return;
  const w = viewport.clientWidth || 640;
  const h = viewport.clientHeight || 480;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

function startRenderLoop() {
  if (rafId) return;
  const loop = () => {
    if (!isOpen) {
      rafId = null;
      return;
    }
    controls.update();
    renderer.render(scene, camera);
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);
}

function bind3DControls() {
  const styleBtns = document.querySelectorAll('#s3dStyleGrid .style-btn');
  const matPicker = document.getElementById('s3dMatColor');
  const matHex = document.getElementById('s3dMatColorHex');
  const bgPicker = document.getElementById('s3dBgColor');
  const bgHex = document.getElementById('s3dBgColorHex');

  styleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.s3dstyle;
      const spec = S3D_STYLES[key];
      if (!spec) return;
      s3dSettings.style = key;
      s3dSettings.matColor = spec.color;
      s3dSettings.bgColor = spec.bg;
      styleBtns.forEach((b) => b.classList.toggle('active', b === btn));
      if (matPicker) matPicker.value = spec.color;
      if (matHex) matHex.textContent = spec.color.toUpperCase();
      if (bgPicker) bgPicker.value = spec.bg;
      if (bgHex) bgHex.textContent = spec.bg.toUpperCase();
      apply3DStyleVisibility();
    });
  });

  function bindSlider(id, valId, key, fmt, onChange) {
    const el = document.getElementById(id);
    const out = document.getElementById(valId);
    if (!el || !out) return;
    el.addEventListener('input', () => {
      s3dSettings[key] = parseFloat(el.value);
      out.textContent = fmt(s3dSettings[key]);
      onChange();
    });
  }

  bindSlider('s3dDepth', 's3dDepthVal', 'depth', (v) => `${Math.round(v)}%`, updateDepthOnly);
  let densTimer = null;
  bindSlider('s3dDensity', 's3dDensityVal', 'density', (v) => `${Math.round(v)}`, () => {
    clearTimeout(densTimer);
    densTimer = setTimeout(() => rebuild3DMeshes(true), 80);
  });
  bindSlider('s3dLineOpacity', 's3dLineOpacityVal', 'lineOpacity', (v) => `${Math.round(v)}%`, apply3DStyleVisibility);
  bindSlider('s3dRotX', 's3dRotXVal', 'rotX', (v) => `${Math.round(v)}°`, apply3DTransformAndLight);
  bindSlider('s3dRotY', 's3dRotYVal', 'rotY', (v) => `${Math.round(v)}°`, apply3DTransformAndLight);
  bindSlider('s3dRotZ', 's3dRotZVal', 'rotZ', (v) => `${Math.round(v)}°`, apply3DTransformAndLight);
  bindSlider('s3dLightDir', 's3dLightDirVal', 'lightDir', (v) => `${Math.round(v)}°`, apply3DTransformAndLight);
  bindSlider('s3dLightInt', 's3dLightIntVal', 'lightInt', (v) => `${Math.round(v)}%`, apply3DTransformAndLight);
  bindSlider('s3dShadow', 's3dShadowVal', 'shadow', (v) => `${Math.round(v)}%`, apply3DTransformAndLight);

  document.getElementById('s3dAutoRotate')?.addEventListener('change', (e) => {
    s3dSettings.autoRotate = e.target.checked;
    apply3DTransformAndLight();
  });

  if (matPicker && matHex) {
    matPicker.addEventListener('input', () => {
      s3dSettings.matColor = matPicker.value;
      matHex.textContent = matPicker.value.toUpperCase();
      apply3DStyleVisibility();
    });
  }

  if (bgPicker && bgHex) {
    bgPicker.addEventListener('input', () => {
      s3dSettings.bgColor = bgPicker.value;
      bgHex.textContent = bgPicker.value.toUpperCase();
      apply3DStyleVisibility();
    });
  }

  document.getElementById('s3dResetViewBtn')?.addEventListener('click', () => {
    if (camera && controls) {
      camera.position.set(0, 0, 3.1);
      controls.target.set(0, 0, 0);
      controls.update();
    }
    s3dSettings.rotX = 0;
    s3dSettings.rotY = 0;
    s3dSettings.rotZ = 0;
    ['s3dRotX', 's3dRotY', 's3dRotZ'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = 0;
    });
    ['s3dRotXVal', 's3dRotYVal', 's3dRotZVal'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = '0°';
    });
    apply3DTransformAndLight();
  });

  document.getElementById('s3dFullscreenBtn')?.addEventListener('click', () => {
    const ov = document.getElementById('studio3dOverlay');
    if (!ov) return;
    if (!document.fullscreenElement) ov.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  });

  document.getElementById('close3dStudioBtn')?.addEventListener('click', close3dStudio);

  document.getElementById('s3dExportPngBtn')?.addEventListener('click', () => export3DPng(false));
  document.getElementById('s3dExportTransBtn')?.addEventListener('click', () => export3DPng(true));
  document.getElementById('s3dExportVideoBtn')?.addEventListener('click', export3DRotationVideo);
  document.getElementById('s3dExportGlbBtn')?.addEventListener('click', export3DGlb);

  window.addEventListener('resize', handleResize);
}

function export3DPng(transparent = false) {
  if (!renderer || !scene || !camera) return;
  const prevBg = scene.background;
  if (transparent) {
    scene.background = null;
    renderer.setClearAlpha(0);
  }
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  if (transparent) {
    scene.background = prevBg;
    renderer.setClearAlpha(1);
    renderer.render(scene, camera);
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = transparent ? 'human-mesh-3d-transparent.png' : 'human-mesh-3d.png';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

async function export3DRotationVideo() {
  if (!renderer || !meshGroup || typeof MediaRecorder === 'undefined') {
    alert('Video recording is not supported in this browser.');
    return;
  }
  const btn = document.getElementById('s3dExportVideoBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Recording 4s...';
  }
  try {
    const stream = renderer.domElement.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'human-mesh-3d-rotation.webm';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        resolve();
      };
    });

    const startY = meshGroup.rotation.y;
    recorder.start();
    const frames = 120;
    for (let f = 0; f <= frames; f++) {
      meshGroup.rotation.y = startY + Math.sin((f / frames) * Math.PI * 2) * 0.55;
      renderer.render(scene, camera);
      await new Promise((r) => setTimeout(r, 33));
    }
    meshGroup.rotation.y = startY;
    recorder.stop();
    await done;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Export Rotation Video';
    }
  }
}

function export3DGlb() {
  if (!GLTFExporter || !meshGroup) return;
  const exporter = new GLTFExporter();
  exporter.parse(
    meshGroup,
    (result) => {
      const blob = new Blob([result], { type: 'model/gltf-binary' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'human-mesh-3d.glb';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    },
    (err) => {
      console.error('GLB export failed:', err);
      alert('Could not export GLB model.');
    },
    { binary: true }
  );
}

export async function open3dStudio(state) {
  if (!state?.analysis || !state?.points?.length) return;
  currentStateRef = state;

  const overlay = document.getElementById('studio3dOverlay');
  const viewport = document.getElementById('s3dViewport');
  const fallback = document.getElementById('s3dFallback');
  const statusEl = document.getElementById('studio3dStatus');

  overlay.classList.remove('hidden');
  isOpen = true;

  if (statusEl) statusEl.textContent = 'Loading WebGL 3D engine...';

  try {
    await loadThreeLibs();

    if (!initialized) {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      viewport.appendChild(renderer.domElement);

      scene = new THREE.Scene();
      scene.background = new THREE.Color(s3dSettings.bgColor);

      camera = new THREE.PerspectiveCamera(40, (viewport.clientWidth || 640) / (viewport.clientHeight || 480), 0.1, 100);
      camera.position.set(0, 0, 3.1);

      controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.06;

      // 3-point studio lighting so facial features never wash out or disappear
      ambientLight = new THREE.AmbientLight(0xffffff, 0.55);
      keyLight = new THREE.DirectionalLight(0xfff4e6, 1.5);
      keyLight.position.set(2.4, 2.2, 3.0);
      fillLight = new THREE.DirectionalLight(0xc8dcff, 0.45);
      fillLight.position.set(-2.5, 0.5, 2.0);
      rimLight = new THREE.DirectionalLight(0xffd2a6, 0.55);
      rimLight.position.set(0, 2.5, -2.5);
      scene.add(ambientLight, keyLight, fillLight, rimLight);

      meshGroup = new THREE.Group();
      scene.add(meshGroup);

      bind3DControls();
      initialized = true;
    }

    s3dSettings.density = Math.min(20000, state.settings.pointDensity || 7500);
    const densEl = document.getElementById('s3dDensity');
    const densVal = document.getElementById('s3dDensityVal');
    if (densEl) densEl.value = s3dSettings.density;
    if (densVal) densVal.textContent = `${s3dSettings.density}`;

    cachedPoints = state.points;
    cachedTriangles = state.mesh.triangles;
    cachedEdges = state.mesh.uniqueEdges;

    handleResize();
    rebuild3DMeshes(false);
    apply3DTransformAndLight();
    startRenderLoop();

    if (fallback) fallback.classList.add('hidden');
    if (statusEl) statusEl.textContent = 'WebGL 2.5D Ready';
  } catch (err) {
    console.error('3D Studio init failed:', err);
    if (fallback) fallback.classList.remove('hidden');
    if (statusEl) statusEl.textContent = 'WebGL unavailable';
  }
}

export function close3dStudio() {
  isOpen = false;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  document.getElementById('studio3dOverlay')?.classList.add('hidden');
}
