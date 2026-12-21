/**
 * renderer.js
 * High-performance HTML5 Canvas Mesh Studio renderer supporting:
 * - Dark Cinematic & Light Paper modes
 * - 6 premium presets + live custom colors & glow
 * - 4 rendering styles (Wireframe, Point Cloud, Solid Polygon, Hybrid Mesh)
 * - 3D depth perspective, directional/mouse lighting, contrast, shadow & highlight control
 * - Per-region visibility (Face, Hair, Clothing, Background)
 * - Optional animations (Subtle Depth, Mesh Reveal, Progressive Draw, Pulse)
 */

import { getDissolveThreshold, renderDissolveParticles } from './dissolveEngine.js';

export const COLOR_THEMES = {
  copper: {
    name: 'Copper Noir',
    renderMode: 'dark',
    bg: '#080D0D',
    high: [244, 234, 218],
    mid: [198, 124, 78],
    low: [112, 62, 42],
    hexHigh: '#F4EADA',
    hexMid: '#C67C4E',
    hexLow: '#703E2A',
    dot: [250, 244, 234],
    pulse: [255, 240, 210],
  },
  paper: {
    name: 'Paper Geometry',
    renderMode: 'lightPaper',
    bg: '#FAFAF8',
    high: [182, 185, 188],
    mid: [68, 72, 76],
    low: [12, 13, 14],
    hexHigh: '#B6B9BC',
    hexMid: '#44484C',
    hexLow: '#0C0D0E',
    dot: [18, 20, 22],
    pulse: [168, 95, 54],
  },
  golden: {
    name: 'Golden Mesh',
    renderMode: 'dark',
    bg: '#090907',
    high: [252, 242, 210],
    mid: [216, 168, 74],
    low: [116, 82, 30],
    hexHigh: '#FCF2D2',
    hexMid: '#D8A84A',
    hexLow: '#74521E',
    dot: [255, 246, 218],
    pulse: [255, 224, 130],
  },
  silver: {
    name: 'Platinum Silver',
    renderMode: 'dark',
    bg: '#080B0E',
    high: [240, 246, 252],
    mid: [148, 168, 188],
    low: [68, 84, 102],
    hexHigh: '#F0F6FC',
    hexMid: '#94A8BC',
    hexLow: '#445466',
    dot: [248, 252, 255],
    pulse: [190, 225, 255],
  },
  holoblue: {
    name: 'Holographic Blue',
    renderMode: 'dark',
    bg: '#050A12',
    high: [142, 246, 255],
    mid: [43, 109, 255],
    low: [22, 44, 94],
    hexHigh: '#8EF6FF',
    hexMid: '#2B6DFF',
    hexLow: '#162C5E',
    dot: [190, 250, 255],
    pulse: [142, 246, 255],
  },
  matrix: {
    name: 'Matrix Green',
    renderMode: 'dark',
    bg: '#040A06',
    high: [155, 255, 176],
    mid: [20, 168, 75],
    low: [10, 61, 28],
    hexHigh: '#9BFFB0',
    hexMid: '#14A84B',
    hexLow: '#0A3D1C',
    dot: [185, 255, 200],
    pulse: [155, 255, 176],
  },
};

export const LIGHT_PAPER_THEME = COLOR_THEMES.paper;

function hexToRgb(hex) {
  if (!hex || hex[0] !== '#' || (hex.length !== 7 && hex.length !== 4)) return [198, 124, 78];
  if (hex.length === 4) {
    return [
      parseInt(hex[1] + hex[1], 16),
      parseInt(hex[2] + hex[2], 16),
      parseInt(hex[3] + hex[3], 16),
    ];
  }
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function lerpColor(c1, c2, t) {
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * t),
    Math.round(c1[1] + (c2[1] - c1[1]) * t),
    Math.round(c1[2] + (c2[2] - c1[2]) * t),
  ];
}

function getRampColor(lowRgb, midRgb, highRgb, tone) {
  if (tone >= 0.55) {
    const t = Math.min(1, (tone - 0.55) / 0.45);
    return lerpColor(midRgb, highRgb, t);
  }
  const t = Math.max(0, tone / 0.55);
  return lerpColor(lowRgb, midRgb, t);
}

/**
 * Renders the computational portrait mesh onto a target 2D canvas context.
 */
export function renderMeshArtwork(ctx, state, scale = 1) {
  const { analysis, points, mesh, settings, time = 0, animStartTime = 0, mouse = null, isExport = false } = state;
  if (!analysis) return;

  const w = analysis.width;
  const h = analysis.height;
  const isLightPaper = settings.renderMode === 'lightPaper';
  const preset = isLightPaper ? COLOR_THEMES.paper : (COLOR_THEMES[settings.theme] || COLOR_THEMES.copper);

  // Resolve custom colors (live overrides)
  const midRgb = settings.meshColor ? hexToRgb(settings.meshColor) : preset.mid;
  const highRgb = settings.highlightColor ? hexToRgb(settings.highlightColor) : preset.high;
  const lowRgb = settings.shadowColor ? hexToRgb(settings.shadowColor) : preset.low;

  // In Light Paper mode, high tone (darkness) maps to shadow/ink color and low tone maps to highlight
  const rampLow = isLightPaper ? highRgb : lowRgb;
  const rampMid = midRgb;
  const rampHigh = isLightPaper ? lowRgb : highRgb;

  ctx.save();
  ctx.scale(scale, scale);

  // 1. Background fill
  ctx.fillStyle = settings.bgColor || preset.bg;
  ctx.fillRect(0, 0, w, h);

  // 2. Optional original image underlay
  if (settings.showOriginalUnderlay && analysis.img) {
    ctx.save();
    ctx.globalAlpha = 0.24;
    ctx.drawImage(analysis.img, 0, 0, w, h);
    ctx.restore();
  }

  if (!settings.showMesh || !points.length || !mesh.uniqueEdges.length) {
    ctx.restore();
    return;
  }

  // Region visibility map
  const regionVisible = {
    face: settings.showFace !== false,
    hair: settings.showHair !== false,
    clothing: settings.showClothing !== false,
    background: settings.showBackground !== false,
  };

  // Animation progress
  const animPlaying = !isExport && settings.animPlaying;
  const animSpeed = settings.animSpeed ?? 1;
  const animType = settings.animType || 'depth';
  const elapsed = animPlaying ? Math.max(0, (time - animStartTime) * 0.001 * animSpeed) : 0;
  const revealFrac = animPlaying && animType === 'reveal' ? (elapsed * 0.28) % 1.15 : 1.0;
  const drawFrac = animPlaying && animType === 'draw' ? Math.min(1, (elapsed * 0.35) % 1.2) : 1.0;

  // 3. Compute animated / mouse-displaced / 3D-perspective vertex positions
  const n = points.length;
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const persp = (settings.perspective ?? 25) / 100;
  const depthAmt = (settings.depthIntensity ?? 55) / 100;
  const useMouseRepel = !isExport && settings.mouseInteract && mouse && mouse.active && !settings.mouseLight;
  const mouseRadius = Math.min(w, h) * 0.18;
  const mouseRadiusSq = mouseRadius * mouseRadius;
  const cx = w * 0.5;
  const cy = h * 0.5;

  for (let i = 0; i < n; i++) {
    const p = points[i];
    let x = p.x;
    let y = p.y;

    // 3D perspective projection from center based on vertex depth z
    if (persp > 0.01) {
      const zScale = 1 + (p.z - 0.35) * persp * 0.16 * (0.5 + depthAmt * 0.5);
      x = cx + (x - cx) * zScale;
      y = cy + (y - cy) * zScale;
    }

    if (animPlaying && animType === 'depth') {
      const amp = (0.6 + (1 - p.imp) * 1.6) * (0.5 + depthAmt);
      x += Math.sin(elapsed * 1.4 + i * 0.37) * amp;
      y += Math.cos(elapsed * 1.1 + i * 0.53) * amp;
    }

    if (useMouseRepel) {
      const dx = x - mouse.x;
      const dy = y - mouse.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < mouseRadiusSq && distSq > 0.01) {
        const dist = Math.sqrt(distSq);
        const force = (1 - dist / mouseRadius) * 14;
        x += (dx / dist) * force;
        y += (dy / dist) * force;
      }
    }

    px[i] = x;
    py[i] = y;
  }

  // Lighting & contrast parameters
  const lightRad = ((settings.lightDirection ?? 315) * Math.PI) / 180;
  let lx = Math.cos(lightRad);
  let ly = Math.sin(lightRad);
  const useMouseLight = !isExport && settings.mouseLight && mouse && mouse.active;
  const lightStr = (settings.lightIntensity ?? 60) / 100;
  const shadowStr = (settings.shadowStrength ?? 50) / 100;
  const highStr = (settings.highlightStrength ?? 65) / 100;
  const contrastAmt = ((settings.contrast ?? 55) - 50) / 50; // -1..+1

  function applyLightingAndContrast(baseTone, nx, ny, z, posX, posY) {
    let t = baseTone;
    if (useMouseLight) {
      const mdx = mouse.x - posX;
      const mdy = mouse.y - posY;
      const mlen = Math.hypot(mdx, mdy) || 1;
      lx = mdx / mlen;
      ly = mdy / mlen;
    }
    const dot = nx * lx + ny * ly;
    t += dot * 0.16 * lightStr;
    t += (z - 0.45) * 0.18 * depthAmt;
    if (t > 0.55) t += (t - 0.55) * 0.35 * highStr;
    if (t < 0.45) t -= (0.45 - t) * 0.35 * shadowStr;
    t = 0.5 + (t - 0.5) * (1 + contrastAmt * 0.55);
    return Math.max(0, Math.min(1, t));
  }

  const diag = Math.hypot(w, h);
  const maxEdgeLen = (settings.triangleSize / 100) * (diag * 0.32);
  const baseOpacity = settings.meshOpacity / 100;
  const renderStyle = settings.renderStyle || 'wireframe';

  // Optional glow
  const glow = (settings.glowIntensity ?? 0) / 100;
  if (glow > 0.02) {
    ctx.shadowColor = settings.highlightColor || preset.hexHigh;
    ctx.shadowBlur = glow * 14;
  }

  // Dissolve state (when enabled, intact mesh clips smoothly at the dissolve frontier)
  const dissolveOn = !!settings.dissolveEnabled;
  const rawDissolve = dissolveOn ? Math.max(0, Math.min(1, (settings.dissolveAmount ?? 0) / 100)) : 0;
  const dissolveProgress = dissolveOn && settings.dissolveMode === 'reverse' ? 1 - rawDissolve : rawDissolve;
  const dissolveDir = settings.dissolveDirection || 'right-to-left';

  // 4. Solid Polygon / Hybrid Mesh / Light Paper subtle 3D shading
  const drawPolygons =
    renderStyle === 'solidPolygon' ||
    renderStyle === 'hybrid' ||
    (isLightPaper && renderStyle === 'wireframe');

  if (drawPolygons && mesh.triangles && mesh.triangles.length >= 3) {
    const FILL_BUCKETS = 10;
    const fillBuckets = Array.from({ length: FILL_BUCKETS }, () => []);
    const tris = mesh.triangles;
    const isSolid = renderStyle === 'solidPolygon' || renderStyle === 'hybrid';

    for (let t = 0; t < tris.length; t += 3) {
      const i0 = tris[t], i1 = tris[t + 1], i2 = tris[t + 2];
      const p0 = points[i0], p1 = points[i1], p2 = points[i2];
      if (!regionVisible[p0.region] && !regionVisible[p1.region] && !regionVisible[p2.region]) continue;

      if (dissolveProgress > 0.005) {
        const cxTri = (px[i0] + px[i1] + px[i2]) / 3;
        const cyTri = (py[i0] + py[i1] + py[i2]) / 3;
        if (dissolveProgress > getDissolveThreshold(cxTri, cyTri, w, h, dissolveDir, t)) continue;
      }

      if (revealFrac < 1.0) {
        const cyTri = (py[i0] + py[i1] + py[i2]) / 3;
        if (cyTri > h * revealFrac) continue;
      }

      const d1 = Math.hypot(px[i1] - px[i0], py[i1] - py[i0]);
      const d2 = Math.hypot(px[i2] - px[i1], py[i2] - py[i1]);
      const d3 = Math.hypot(px[i0] - px[i2], py[i0] - py[i2]);
      if (d1 > maxEdgeLen || d2 > maxEdgeLen || d3 > maxEdgeLen) continue;

      const avgLum = (p0.lum + p1.lum + p2.lum) / 3;
      const avgFace = (p0.face + p1.face + p2.face) / 3;
      const avgZ = (p0.z + p1.z + p2.z) / 3;

      if (!isSolid) {
        // Light Paper subtle 3D grayscale volume on shadowed facets
        const darkness = 1 - avgLum;
        if (darkness < 0.32 || avgFace < 0.08) continue;
        const fIdx = Math.min(FILL_BUCKETS - 1, Math.floor(((darkness - 0.32) / 0.68) * FILL_BUCKETS));
        fillBuckets[fIdx].push(i0, i1, i2);
      } else {
        const baseTone = isLightPaper ? 1 - avgLum : avgLum;
        const nx = (p1.lum - p0.lum) * 2;
        const ny = (p2.lum - p0.lum) * 2;
        const nLen = Math.hypot(nx, ny) || 1;
        const litTone = applyLightingAndContrast(baseTone, nx / nLen, ny / nLen, avgZ, (px[i0] + px[i1] + px[i2]) / 3, (py[i0] + py[i1] + py[i2]) / 3);
        const fIdx = Math.min(FILL_BUCKETS - 1, Math.floor(litTone * FILL_BUCKETS));
        fillBuckets[fIdx].push(i0, i1, i2);
      }
    }

    for (let f = 0; f < FILL_BUCKETS; f++) {
      const list = fillBuckets[f];
      if (!list.length) continue;
      if (!isSolid) {
        const shadeAlpha = baseOpacity * (0.012 + (f / FILL_BUCKETS) * 0.068);
        ctx.fillStyle = `rgba(18, 20, 22, ${shadeAlpha.toFixed(4)})`;
      } else {
        const bucketTone = (f + 0.5) / FILL_BUCKETS;
        const [r, g, bl] = getRampColor(rampLow, rampMid, rampHigh, bucketTone);
        const polyAlpha = renderStyle === 'hybrid' ? baseOpacity * 0.45 : baseOpacity * 0.92;
        ctx.fillStyle = `rgba(${r},${g},${bl},${polyAlpha.toFixed(3)})`;
      }
      ctx.beginPath();
      for (let k = 0; k < list.length; k += 3) {
        const a = list[k], b = list[k + 1], c = list[k + 2];
        ctx.moveTo(px[a], py[a]);
        ctx.lineTo(px[b], py[b]);
        ctx.lineTo(px[c], py[c]);
        ctx.closePath();
      }
      ctx.fill();
    }
  }

  // 5. Wireframe / Hybrid Edge Lines
  const edges = mesh.uniqueEdges;
  if (renderStyle === 'wireframe' || renderStyle === 'hybrid') {
    const BUCKETS = 14;
    const buckets = Array.from({ length: BUCKETS }, () => []);
    const maxEdgeCount = Math.floor(edges.length * drawFrac);

    for (let i = 0; i < maxEdgeCount; i++) {
      const e = edges[i];
      if (e.len > maxEdgeLen) continue;
      if (!regionVisible[e.region]) continue;

      if (dissolveProgress > 0.005) {
        const mx = (px[e.a] + px[e.b]) * 0.5;
        const my = (py[e.a] + py[e.b]) * 0.5;
        if (dissolveProgress > getDissolveThreshold(mx, my, w, h, dissolveDir, i)) continue;
      }

      if (revealFrac < 1.0) {
        const my = (py[e.a] + py[e.b]) * 0.5;
        if (my > h * revealFrac) continue;
      }

      let tone;
      const isBgEdge = e.region === 'background';
      if (isLightPaper) {
        const bgAtten = isBgEdge ? 0.45 : 0.72 + 0.28 * Math.min(1, e.face * 1.35);
        tone = Math.max(0, Math.min(1, (1 - e.lum) * bgAtten + e.face * 0.1));
      } else {
        const bgAtten = isBgEdge ? 0.52 : 1.0;
        tone = Math.max(0, Math.min(1, (e.lum * 0.92 + e.face * 0.08) * bgAtten));
      }
      tone = applyLightingAndContrast(tone, e.nx || 0, e.ny || 0, e.z || 0.5, (px[e.a] + px[e.b]) * 0.5, (py[e.a] + py[e.b]) * 0.5);
      const bIdx = Math.min(BUCKETS - 1, Math.floor(tone * BUCKETS));
      buckets[bIdx].push(e);
    }

    ctx.lineWidth = isLightPaper ? Math.max(0.45, settings.lineThickness * 0.88) : settings.lineThickness;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let b = 0; b < BUCKETS; b++) {
      const list = buckets[b];
      if (list.length === 0) continue;

      const bucketTone = (b + 0.5) / BUCKETS;
      const [r, g, bl] = getRampColor(rampLow, rampMid, rampHigh, bucketTone);
      const alpha = isLightPaper
        ? Math.min(1, baseOpacity * (0.24 + Math.pow(bucketTone, 1.05) * 0.72))
        : Math.min(1, baseOpacity * (0.14 + Math.pow(bucketTone, 1.2) * 0.86));

      ctx.strokeStyle = `rgba(${r},${g},${bl},${alpha.toFixed(3)})`;
      ctx.beginPath();
      for (let k = 0; k < list.length; k++) {
        const e = list[k];
        ctx.moveTo(px[e.a], py[e.a]);
        ctx.lineTo(px[e.b], py[e.b]);
      }
      ctx.stroke();
    }
  }

  // 6. Optional animated pulse lines
  if (!isExport && settings.pulseLines && (renderStyle === 'wireframe' || renderStyle === 'hybrid')) {
    const [pr, pg, pb] = preset.pulse;
    ctx.strokeStyle = `rgba(${pr},${pg},${pb},${(baseOpacity * 0.85).toFixed(3)})`;
    ctx.lineWidth = settings.lineThickness * 1.45;
    ctx.beginPath();

    const pulsePhase = time * 0.0025 * animSpeed;
    for (let i = 0; i < edges.length; i += 7) {
      const e = edges[i];
      if (e.len > maxEdgeLen || !regionVisible[e.region]) continue;
      if (!isLightPaper && e.lum < 0.35) continue;
      if (isLightPaper && e.lum > 0.65) continue;
      const wave = Math.sin(pulsePhase + i * 0.19);
      if (wave > 0.78) {
        const ax = px[e.a], ay = py[e.a];
        const bx = px[e.b], by = py[e.b];
        const seg = (wave - 0.78) / 0.22;
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax + (bx - ax) * seg, ay + (by - ay) * seg);
      }
    }
    ctx.stroke();
  }

  // 7. Vertex Nodes (Point Cloud or Wireframe/Hybrid vertices)
  const vSize = settings.vertexSize ?? 0.6;
  if (renderStyle === 'pointCloud' || vSize > 0.05) {
    const isCloud = renderStyle === 'pointCloud';
    const dotRgb = isCloud ? rampHigh : preset.dot;
    const dotAlpha = isCloud ? baseOpacity * 0.92 : baseOpacity * 0.45;
    ctx.fillStyle = `rgba(${dotRgb[0]},${dotRgb[1]},${dotRgb[2]},${dotAlpha.toFixed(3)})`;
    const baseR = isCloud ? Math.max(1.0, vSize * 1.65) : Math.max(0.4, vSize * 0.85);
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const p = points[i];
      if (!regionVisible[p.region]) continue;
      if (dissolveProgress > 0.005 && dissolveProgress > getDissolveThreshold(px[i], py[i], w, h, dissolveDir, i)) continue;
      if (revealFrac < 1.0 && py[i] > h * revealFrac) continue;
      if (!isCloud && (isLightPaper ? p.lum > 0.32 : p.lum < 0.52)) continue;
      const r = isCloud ? baseR * (0.45 + (isLightPaper ? 1 - p.lum : p.lum) * 0.95) : baseR;
      ctx.moveTo(px[i] + r, py[i]);
      ctx.arc(px[i], py[i], r, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  // 8. Digital Dissolve particle / shatter / fragment layer
  if (dissolveOn && dissolveProgress > 0.005) {
    renderDissolveParticles(ctx, state, px, py);
  }

  ctx.restore();
}
