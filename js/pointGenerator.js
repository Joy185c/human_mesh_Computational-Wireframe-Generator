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
  const hairWeight = (params.hairDetail ?? 75) / 100;
  const clothingWeight = (params.clothingDetail ?? 65) / 100;
  const bgWeight = (params.bgDetail ?? 20) / 100;
  const edgeWeight = params.edgeSensitivity / 100;
  const isLightPaper = params.renderMode === 'lightPaper';

  // Estimate portrait bounds for hair, neck, shoulders & clothing regions
  const box = faceBox || {
    minX: width * 0.28,
    maxX: width * 0.72,
    minY: height * 0.18,
    maxY: height * 0.58,
    cx: width * 0.5,
    cy: height * 0.38,
  };
  const faceW = Math.max(40, box.maxX - box.minX);
  const faceH = Math.max(40, box.maxY - box.minY);

  // Smooth region classification + continuous blending weights (prevents boundary ring/halo)
  function getRegionInfo(x, y, faceVal) {
    const dx = Math.abs(x - box.cx);
    // Smooth torso/shoulders cone widening below the chin
    const belowChin = Math.max(0, (y - box.maxY) / Math.max(1, height - box.maxY));
    const torsoHalfW = faceW * (0.72 + belowChin * 1.85);

    let region = 'background';
    let blendScale = 0.015 + bgWeight * 0.45;

    if (faceVal > 0.42) {
      region = 'face';
      // Smoothly transition from inner face to outer boundary
      blendScale = 0.28 + faceWeight * (0.55 + faceVal * 0.45);
    } else if (y >= box.minY - faceH * 0.72 && y <= box.maxY + faceH * 0.28 && dx <= faceW * 1.2) {
      region = 'hair';
      blendScale = 0.18 + hairWeight * 0.78;
    } else if (y > box.maxY - faceH * 0.05 && dx <= torsoHalfW) {
      region = 'clothing';
      blendScale = 0.14 + clothingWeight * 0.78;
    }

    // Blend faceVal smoothly so there's no hard jump at faceVal = 0.42
    if (faceVal > 0.05 && region !== 'face') {
      const fBlend = Math.min(1, faceVal / 0.42);
      const faceScale = 0.28 + faceWeight * 0.7;
      blendScale = blendScale * (1 - fBlend) + faceScale * fBlend;
    }

    return { region, regionScale: blendScale };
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
      const { region, regionScale } = getRegionInfo(x, y, face);

      const isBg = region === 'background';
      let imp;
      if (isLightPaper) {
        const darkness = 1 - lum;
        const darkCurve = Math.pow(darkness, 1.32);
        const darkTerm = darkCurve * (isBg ? 0.35 : 0.78);
        const edgeTerm = edge * edgeWeight * (0.35 + darkness * 0.55) * (isBg ? 0.35 : 1.0);
        const faceTerm = face * faceWeight * (0.22 + darkness * 0.75) * 0.75;
        imp = Math.min(1, (0.012 + darkTerm + edgeTerm + faceTerm) * regionScale);
      } else {
        const lumCurve = Math.pow(lum, 1.38);
        const lumTerm = lumCurve * (isBg ? 0.28 : 0.8);
        const edgeTerm = edge * edgeWeight * (0.22 + lum * 0.68) * (isBg ? 0.32 : 1.0);
        const faceTerm = face * faceWeight * Math.pow(lum, 1.05) * 0.75;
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
    const { region } = getRegionInfo(ix, iy, faceVal);
    // Estimate 3D depth z [0..1] from facial/subject prominence + luminance
    const regionDepth = region === 'face' ? 0.45 : region === 'hair' || region === 'clothing' ? 0.25 : 0.0;
    const z = Math.min(1, Math.max(0, regionDepth + faceVal * 0.25 + lumVal * 0.35));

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
