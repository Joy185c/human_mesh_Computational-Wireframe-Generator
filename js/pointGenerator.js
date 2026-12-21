/**
 * pointGenerator.js
 * Generates an adaptive, non-clumping point cloud weighted by luminance,
 * Sobel edge magnitude, and optional MediaPipe facial landmarks.
 * Uses spatial-grid minimum-distance enforcement for a clean Poisson-like mesh.
 */

function createRng(seed = 1337) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates adaptive points for Delaunay triangulation.
 * @param {Object} analysis - { width, height, luminance, edges, imageData }
 * @param {Object} faceData - { detected, anchors, faceMask }
 * @param {Object} params - { pointDensity, faceDetail, edgeSensitivity }
 * @returns {Array<{x:number, y:number, lum:number, edge:number, face:number}>}
 */
export function generateAdaptivePoints(analysis, faceData, params) {
  const { width, height, luminance, edges } = analysis;
  const { detected, anchors, faceMask, faceBox } = faceData;
  const targetCount = params.pointDensity;
  const faceWeight = (params.faceDetail / 100) * (detected ? 1.0 : 0.7);
  const hairWeight = (params.hairDetail ?? 70) / 100;
  const clothingWeight = (params.clothingDetail ?? 55) / 100;
  const bgWeight = (params.bgDetail ?? 35) / 100;
  const edgeWeight = params.edgeSensitivity / 100;
  const isLightPaper = params.renderMode === 'lightPaper';

  // Estimate portrait bounds for hair & clothing regions (fallback to center portrait if no faceBox)
  const box = faceBox || {
    minX: width * 0.28,
    maxX: width * 0.72,
    minY: height * 0.18,
    maxY: height * 0.62,
    cx: width * 0.5,
    cy: height * 0.4,
  };
  const faceW = Math.max(40, box.maxX - box.minX);
  const faceH = Math.max(40, box.maxY - box.minY);

  // Helper to classify pixel into portrait region: 'face' | 'hair' | 'clothing' | 'background'
  function classifyRegion(x, y, faceVal) {
    if (faceVal > 0.36) return 'face';
    const dx = Math.abs(x - box.cx);
    // Hair / head crown / hijab halo around and above face
    if (y >= box.minY - faceH * 0.55 && y <= box.maxY + faceH * 0.2 && dx <= faceW * 0.95) {
      return 'hair';
    }
    // Neck, shoulders & clothing below chin
    if (y > box.maxY + faceH * 0.05 && dx <= faceW * 1.65) {
      return 'clothing';
    }
    return 'background';
  }

  // Build combined importance map [0..1] and cumulative distribution (CDF)
  const totalPixels = width * height;
  const importance = new Float32Array(totalPixels);
  const cdf = new Float64Array(totalPixels);
  let totalImp = 0;

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const i = rowOff + x;
      const lum = luminance[i];
      const edge = edges[i];
      const face = detected ? faceMask[i] : 0;
      const region = classifyRegion(x, y, face);

      const regionScale =
        region === 'face'
          ? 0.25 + faceWeight * 0.95
          : region === 'hair'
          ? 0.15 + hairWeight * 0.85
          : region === 'clothing'
          ? 0.1 + clothingWeight * 0.85
          : 0.04 + bgWeight * 0.75;

      let imp;
      if (isLightPaper) {
        const lpFocus = detected ? 0.16 + 0.84 * Math.min(1, face * 1.45) : 1.0;
        const darkness = 1 - lum;
        const darkCurve = Math.pow(darkness, 1.32);
        const darkTerm = darkCurve * 0.8 * lpFocus;
        const edgeTerm = edge * edgeWeight * (0.38 + darkness * 0.52) * (0.3 + 0.7 * lpFocus);
        const faceTerm = face * faceWeight * (0.25 + darkness * 0.75) * 0.9;
        imp = Math.min(1, (0.014 + darkTerm + edgeTerm + faceTerm) * regionScale);
      } else {
        const subjectFocus = detected ? 0.1 + 0.9 * Math.min(1, face * 1.5) : 1.0;
        const lumCurve = Math.pow(lum, 1.45);
        const lumTerm = lumCurve * 0.82 * subjectFocus;
        const edgeTerm = edge * edgeWeight * (0.2 + lum * 0.65) * (0.25 + 0.75 * subjectFocus);
        const faceTerm = face * faceWeight * Math.pow(lum, 1.1) * 0.85;
        imp = Math.min(1, (0.008 + lumTerm + edgeTerm + faceTerm) * regionScale);
      }

      importance[i] = imp;
      totalImp += imp;
      cdf[i] = totalImp;
    }
  }

  // Spatial hash grid to keep triangles clean, sculptural, and non-clumping
  const area = width * height;
  const avgAreaPerPoint = area / Math.max(400, targetCount);
  const baseRadius = Math.sqrt(avgAreaPerPoint) * 0.62;
  const minRadiusFloor = isLightPaper ? Math.max(1.25, baseRadius * 0.19) : Math.max(2.1, baseRadius * 0.28);
  const maxRadiusCeil = isLightPaper ? Math.max(15, baseRadius * 2.5) : Math.max(14, baseRadius * 2.5);

  const cellSize = Math.max(2, minRadiusFloor);
  const gridW = Math.ceil(width / cellSize);
  const gridH = Math.ceil(height / cellSize);
  const grid = new Array(gridW * gridH);

  const points = [];
  const rng = createRng(42071);

  function canPlace(x, y, r) {
    const gx = Math.floor(x / cellSize);
    const gy = Math.floor(y / cellSize);
    const span = Math.ceil(r / cellSize);
    const rSq = r * r;

    const x0 = Math.max(0, gx - span);
    const x1 = Math.min(gridW - 1, gx + span);
    const y0 = Math.max(0, gy - span);
    const y1 = Math.min(gridH - 1, gy + span);

    for (let cy = y0; cy <= y1; cy++) {
      const rowOffset = cy * gridW;
      for (let cx = x0; cx <= x1; cx++) {
        const bucket = grid[rowOffset + cx];
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const p = bucket[k];
          const dx = p.x - x;
          const dy = p.y - y;
          if (dx * dx + dy * dy < rSq) return false;
        }
      }
    }
    return true;
  }

  function addPoint(x, y, force = false) {
    const ix = Math.max(0, Math.min(width - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(height - 1, Math.round(y)));
    const idx = iy * width + ix;
    const imp = importance[idx];

    // Higher importance -> smaller minimum spacing -> denser triangles
    const localRadius = minRadiusFloor + (1 - imp) * (maxRadiusCeil - minRadiusFloor);

    if (!force && !canPlace(x, y, localRadius)) {
      return false;
    }

    const faceVal = detected ? faceMask[idx] : 0;
    const lumVal = luminance[idx];
    const region = classifyRegion(ix, iy, faceVal);
    // Estimate 3D depth z [0..1] from facial prominence + luminance
    const z = Math.min(1, Math.max(0, faceVal * 0.55 + lumVal * 0.45));

    const pt = {
      x,
      y,
      z,
      lum: lumVal,
      edge: edges[idx],
      face: faceVal,
      region,
      imp,
    };

    const gx = Math.min(gridW - 1, Math.max(0, Math.floor(x / cellSize)));
    const gy = Math.min(gridH - 1, Math.max(0, Math.floor(y / cellSize)));
    const gIdx = gy * gridW + gx;
    if (!grid[gIdx]) grid[gIdx] = [];
    grid[gIdx].push(pt);
    points.push(pt);
    return true;
  }

  // 1. Frame boundary anchor points for clean outer triangulation
  const borderStepsX = 10;
  const borderStepsY = 12;
  for (let i = 0; i <= borderStepsX; i++) {
    const bx = (i / borderStepsX) * (width - 1);
    addPoint(bx, 1, true);
    addPoint(bx, height - 2, true);
  }
  for (let j = 1; j < borderStepsY; j++) {
    const by = (j / borderStepsY) * (height - 1);
    addPoint(1, by, true);
    addPoint(width - 2, by, true);
  }

  // 2. Insert facial landmark anchors when face is detected & faceDetail > 10
  if (detected && params.faceDetail > 10 && anchors.length > 0) {
    const keepRatio = isLightPaper ? 1.0 : Math.min(1, params.faceDetail / 75);
    for (let i = 0; i < anchors.length; i++) {
      if (rng() <= keepRatio) {
        const a = anchors[i];
        addPoint(a.x, a.y, false);
        if (isLightPaper && a.weight >= 1.0) {
          addPoint(a.x + (rng() - 0.5) * 2.2, a.y + (rng() - 0.5) * 2.2, false);
        }
      }
    }
  }

  // 3. CDF importance sampling with spatial minimum-distance enforcement
  function samplePixelByCdf() {
    const target = rng() * totalImp;
    let lo = 0;
    let hi = totalPixels - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cdf[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  const maxAttempts = targetCount * 8;
  let attempts = 0;

  while (points.length < targetCount && attempts < maxAttempts) {
    attempts++;
    const pIdx = samplePixelByCdf();
    const py = Math.floor(pIdx / width);
    const px = pIdx - py * width;
    // Sub-pixel jitter to avoid grid artifacts
    const x = Math.min(width - 1, Math.max(0, px + (rng() - 0.5)));
    const y = Math.min(height - 1, Math.max(0, py + (rng() - 0.5)));
    addPoint(x, y, false);
  }

  return points;
}
