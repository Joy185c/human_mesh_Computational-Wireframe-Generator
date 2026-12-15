/**
 * renderer.js
 * High-performance HTML5 Canvas wireframe renderer with bucketed edge drawing,
 * 5 color themes, highlight vertex nodes, underlay support, and 60fps animation.
 */

export const COLOR_THEMES = {
  copper: {
    name: 'Copper Wireframe',
    bg: '#080D0D',
    high: [244, 234, 218],   // Warm white / champagne
    mid: [198, 124, 78],     // Muted copper / bronze
    low: [112, 62, 42],      // Deep bronze
    dot: [250, 244, 234],
    pulse: [255, 240, 210],
  },
  golden: {
    name: 'Golden Mesh',
    bg: '#090907',
    high: [252, 242, 210],
    mid: [216, 168, 74],
    low: [116, 82, 30],
    dot: [255, 246, 218],
    pulse: [255, 224, 130],
  },
  silver: {
    name: 'Silver Neural Mesh',
    bg: '#080B0E',
    high: [240, 246, 252],
    mid: [148, 168, 188],
    low: [68, 84, 102],
    dot: [248, 252, 255],
    pulse: [190, 225, 255],
  },
  white: {
    name: 'White Particle Mesh',
    bg: '#070707',
    high: [252, 252, 252],
    mid: [172, 176, 180],
    low: [78, 82, 86],
    dot: [255, 255, 255],
    pulse: [255, 255, 255],
  },
  cyberpunk: {
    name: 'Cyberpunk Mesh',
    bg: '#07060D',
    high: [120, 248, 255],
    mid: [218, 72, 168],
    low: [76, 48, 142],
    dot: [210, 255, 255],
    pulse: [0, 255, 240],
  },
};

export const LIGHT_PAPER_THEME = {
  name: 'Light Paper',
  bg: '#FAFAF8',
  high: [12, 13, 14],      // Deep black ink for darkest shadows / hair / eyes
  mid: [68, 72, 76],       // Charcoal midtones
  low: [182, 185, 188],    // Faint silver-grey for bright highlights
  dot: [18, 20, 22],
  pulse: [168, 95, 54],
};

function lerpColor(c1, c2, t) {
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * t),
    Math.round(c1[1] + (c2[1] - c1[1]) * t),
    Math.round(c1[2] + (c2[2] - c1[2]) * t),
  ];
}

function getThemeColor(theme, lum) {
  if (lum >= 0.55) {
    const t = Math.min(1, (lum - 0.55) / 0.45);
    return lerpColor(theme.mid, theme.high, t);
  }
  const t = Math.max(0, lum / 0.55);
  return lerpColor(theme.low, theme.mid, t);
}

/**
 * Renders the computational portrait mesh onto a target 2D canvas context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Object} state - { analysis, points, mesh, settings, time, mouse }
 * @param {number} scale - Render scale factor (1 for viewport, 2-3 for export)
 */
export function renderMeshArtwork(ctx, state, scale = 1) {
  const { analysis, points, mesh, settings, time = 0, mouse = null } = state;
  if (!analysis) return;

  const w = analysis.width;
  const h = analysis.height;
  const isLightPaper = settings.renderMode === 'lightPaper';
  const theme = isLightPaper ? LIGHT_PAPER_THEME : (COLOR_THEMES[settings.theme] || COLOR_THEMES.copper);

  ctx.save();
  ctx.scale(scale, scale);

  // 1. Background fill
  ctx.fillStyle = settings.bgColor || theme.bg;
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

  // 3. Compute animated / mouse-displaced vertex positions
  const n = points.length;
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const animate = settings.animateMesh;
  const useMouse = settings.mouseInteract && mouse && mouse.active;
  const mouseRadius = Math.min(w, h) * 0.18;
  const mouseRadiusSq = mouseRadius * mouseRadius;

  for (let i = 0; i < n; i++) {
    const p = points[i];
    let x = p.x;
    let y = p.y;

    if (animate) {
      // Subtle organic breathing drift, smaller on high-detail facial features
      const amp = 0.7 + (1 - p.imp) * 1.8;
      x += Math.sin(time * 0.0014 + i * 0.37) * amp;
      y += Math.cos(time * 0.0011 + i * 0.53) * amp;
    }

    if (useMouse) {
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

  // 4. Max triangle edge length filter (Triangle Size slider: 20%..100%)
  const diag = Math.hypot(w, h);
  const maxEdgeLen = (settings.triangleSize / 100) * (diag * 0.32);
  const baseOpacity = settings.meshOpacity / 100;

  // 4b. Light Paper only: subtle grayscale triangle shading for 3D sculptural volume
  if (isLightPaper && mesh.triangles && mesh.triangles.length >= 3) {
    const FILL_BUCKETS = 6;
    const fillBuckets = Array.from({ length: FILL_BUCKETS }, () => []);
    const tris = mesh.triangles;

    for (let t = 0; t < tris.length; t += 3) {
      const i0 = tris[t], i1 = tris[t + 1], i2 = tris[t + 2];
      const p0 = points[i0], p1 = points[i1], p2 = points[i2];
      const avgLum = (p0.lum + p1.lum + p2.lum) / 3;
      const avgFace = (p0.face + p1.face + p2.face) / 3;
      const darkness = 1 - avgLum;
      if (darkness < 0.32 || avgFace < 0.08) continue;

      const d1 = Math.hypot(px[i1] - px[i0], py[i1] - py[i0]);
      const d2 = Math.hypot(px[i2] - px[i1], py[i2] - py[i1]);
      const d3 = Math.hypot(px[i0] - px[i2], py[i0] - py[i2]);
      if (d1 > maxEdgeLen || d2 > maxEdgeLen || d3 > maxEdgeLen) continue;

      const fIdx = Math.min(FILL_BUCKETS - 1, Math.floor(((darkness - 0.32) / 0.68) * FILL_BUCKETS));
      fillBuckets[fIdx].push(i0, i1, i2);
    }

    for (let f = 0; f < FILL_BUCKETS; f++) {
      const list = fillBuckets[f];
      if (!list.length) continue;
      const shadeAlpha = baseOpacity * (0.012 + (f / FILL_BUCKETS) * 0.068);
      ctx.fillStyle = `rgba(18, 20, 22, ${shadeAlpha.toFixed(4)})`;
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

  // 5. Bucket edges by luminance level for ultra-fast batched stroke() calls
  const BUCKETS = 14;
  const buckets = Array.from({ length: BUCKETS }, () => []);
  const edges = mesh.uniqueEdges;

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (e.len > maxEdgeLen) continue;

    // In Light Paper mode, keep hair, clothing, shoulders and background clearly visible
    // while giving dark facial shadows & contours crisp deep black ink
    let tone;
    if (isLightPaper) {
      const bgAtten = 0.62 + 0.38 * Math.min(1, e.face * 1.35);
      tone = Math.max(0, Math.min(1, (1 - e.lum) * bgAtten + e.face * 0.1));
    } else {
      tone = Math.max(0, Math.min(1, e.lum * 0.92 + e.face * 0.08));
    }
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
    const [r, g, bl] = getThemeColor(theme, bucketTone);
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

  // 6. Optional animated pulse lines along bright facial edges
  if (settings.pulseLines) {
    const [pr, pg, pb] = theme.pulse;
    ctx.strokeStyle = `rgba(${pr},${pg},${pb},${(baseOpacity * 0.85).toFixed(3)})`;
    ctx.lineWidth = settings.lineThickness * 1.45;
    ctx.beginPath();

    const pulsePhase = time * 0.0025;
    for (let i = 0; i < edges.length; i += 7) {
      const e = edges[i];
      if (e.len > maxEdgeLen) continue;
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

  // 7. Subtle highlight vertex nodes (brightest highlights in Dark, deepest ink in Light Paper)
  const [dr, dg, db] = theme.dot;
  ctx.fillStyle = `rgba(${dr},${dg},${db},${(baseOpacity * 0.38).toFixed(3)})`;
  const dotRadius = Math.max(0.45, settings.lineThickness * 0.65);
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (isLightPaper ? p.lum < 0.28 : p.lum > 0.62) {
      ctx.moveTo(px[i] + dotRadius, py[i]);
      ctx.arc(px[i], py[i], dotRadius, 0, Math.PI * 2);
    }
  }
  ctx.fill();

  ctx.restore();
}
