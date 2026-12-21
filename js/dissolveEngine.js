/**
 * dissolveEngine.js
 * High-performance Digital Dissolve particle & shatter engine.
 * Reuses existing portrait points, triangles, and edges with zero geometry regeneration.
 */

export const DISSOLVE_PRESETS = {
  cyberBlue: {
    name: 'Cyber Blue',
    bg: '#030812',
    mesh: '#2E8BFF',
    highlight: '#8EF6FF',
    shadow: '#0E2B5C',
    particle: '#5CE1FF',
    glow: 75,
  },
  goldenDust: {
    name: 'Golden Dust',
    bg: '#0A0804',
    mesh: '#D8A84A',
    highlight: '#FFF0B8',
    shadow: '#5E4214',
    particle: '#FFE18C',
    glow: 65,
  },
  matrixGreen: {
    name: 'Matrix Green',
    bg: '#030A05',
    mesh: '#14A84B',
    highlight: '#9BFFB0',
    shadow: '#0A3D1C',
    particle: '#6BFF95',
    glow: 70,
  },
  silverShatter: {
    name: 'Silver Shatter',
    bg: '#07090C',
    mesh: '#98AABF',
    highlight: '#F0F6FC',
    shadow: '#3A4859',
    particle: '#E6F2FF',
    glow: 45,
  },
  crimsonEnergy: {
    name: 'Crimson Energy',
    bg: '#0C0406',
    mesh: '#D93848',
    highlight: '#FFB3BA',
    shadow: '#59141C',
    particle: '#FF7A85',
    glow: 75,
  },
  monoDigital: {
    name: 'Monochrome Digital',
    bg: '#060606',
    mesh: '#B8BCBF',
    highlight: '#FFFFFF',
    shadow: '#3C4042',
    particle: '#FFFFFF',
    glow: 40,
  },
};

function hash01(i) {
  let x = (i * 374761393 + 668265263) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/**
 * Computes normalized dissolve threshold [0..1] for a point at (x, y) given direction.
 */
export function getDissolveThreshold(x, y, w, h, direction, seedIdx) {
  const nx = x / Math.max(1, w);
  const ny = y / Math.max(1, h);
  let base = 1 - nx; // default right-to-left

  if (direction === 'left-to-right') {
    base = nx;
  } else if (direction === 'top-to-bottom') {
    base = ny;
  } else if (direction === 'bottom-to-top') {
    base = 1 - ny;
  } else if (direction === 'radial-out') {
    const dist = Math.hypot(nx - 0.5, ny - 0.5) / 0.7071;
    base = Math.max(0, 1 - dist);
  }

  // Organic ragged edge noise
  const noise = (hash01(seedIdx) - 0.5) * 0.24;
  return Math.max(0.02, Math.min(0.98, base * 0.88 + 0.06 + noise));
}

function getDriftVector(direction, seedIdx) {
  const r1 = hash01(seedIdx * 3 + 1) - 0.5;
  const r2 = hash01(seedIdx * 3 + 2) - 0.5;
  if (direction === 'left-to-right') return [-1 + r1 * 0.5, r2 * 0.9];
  if (direction === 'top-to-bottom') return [r1 * 0.9, -1 + r2 * 0.5];
  if (direction === 'bottom-to-top') return [r1 * 0.9, 1 + r2 * 0.5];
  if (direction === 'radial-out') {
    const ang = hash01(seedIdx * 5 + 7) * Math.PI * 2;
    return [Math.cos(ang), Math.sin(ang)];
  }
  // right-to-left: particles sweep rightward off the portrait
  return [1 + r1 * 0.55, r2 * 0.9];
}

function hexToRgb(hex) {
  if (!hex || hex[0] !== '#') return [92, 225, 255];
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

/**
 * Renders the dissolving particle / shatter / fragment layer on top of the intact mesh.
 * Called from renderer.js when settings.dissolveEnabled is true.
 */
export function renderDissolveParticles(ctx, state, px, py) {
  const { analysis, points, mesh, settings } = state;
  const w = analysis.width;
  const h = analysis.height;

  const rawProgress = Math.max(0, Math.min(1, (settings.dissolveAmount ?? 0) / 100));
  const mode = settings.dissolveMode || 'squares';
  // Reverse Reconstruction starts scattered at 0% and converges to 100% intact
  const progress = mode === 'reverse' ? 1 - rawProgress : rawProgress;
  if (progress <= 0.005) return;

  const direction = settings.dissolveDirection || 'right-to-left';
  const pSize = settings.dissolveParticleSize ?? 2.4;
  const densityFrac = (settings.dissolveParticleDensity ?? 75) / 100;
  const scatter = (settings.dissolveScatter ?? 65) * 1.9;
  const rotAmt = ((settings.dissolveRotation ?? 60) / 100) * Math.PI * 2.5;
  const turb = (settings.dissolveTurbulence ?? 50) / 100;
  const depthAmt = (settings.dissolveDepth ?? 55) / 100;
  const glow = (settings.dissolveGlow ?? 75) / 100;
  const [pr, pg, pb] = hexToRgb(settings.dissolveColor || '#5CE1FF');

  ctx.save();
  if (glow > 0.04) {
    ctx.shadowColor = settings.dissolveColor || '#5CE1FF';
    ctx.shadowBlur = glow * 12;
  }

  // 1. Triangle Shatter mode
  if (mode === 'shatter' && mesh.triangles && mesh.triangles.length >= 3) {
    const tris = mesh.triangles;
    const step = densityFrac >= 0.85 ? 3 : densityFrac >= 0.45 ? 6 : 9;

    for (let t = 0; t < tris.length; t += step) {
      const i0 = tris[t], i1 = tris[t + 1], i2 = tris[t + 2];
      const cx = (px[i0] + px[i1] + px[i2]) / 3;
      const cy = (py[i0] + py[i1] + py[i2]) / 3;
      const thresh = getDissolveThreshold(cx, cy, w, h, direction, t);
      if (progress <= thresh) continue;

      const u = Math.min(1, (progress - thresh) / 0.38);
      const alpha = Math.pow(1 - u, 1.3);
      if (alpha < 0.03) continue;

      const [vx, vy] = getDriftVector(direction, t);
      const turbX = Math.sin(u * 5.2 + t * 0.13) * turb * 28 * u;
      const turbY = Math.cos(u * 4.7 + t * 0.19) * turb * 28 * u;
      const zScale = 1 + (points[i0].z - 0.4) * depthAmt * 0.8 * u;
      const dist = u * u * scatter * zScale;

      const tx = cx + vx * dist + turbX;
      const ty = cy + vy * dist + turbY;
      const ang = (hash01(t + 11) - 0.5) * rotAmt * u;
      const sc = Math.max(0.25, (1 - u * 0.55) * (0.75 + pSize * 0.15));

      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(ang);
      ctx.scale(sc, sc);
      ctx.beginPath();
      ctx.moveTo(px[i0] - cx, py[i0] - cy);
      ctx.lineTo(px[i1] - cx, py[i1] - cy);
      ctx.lineTo(px[i2] - cx, py[i2] - cy);
      ctx.closePath();
      ctx.strokeStyle = `rgba(${pr},${pg},${pb},${(alpha * 0.88).toFixed(3)})`;
      ctx.fillStyle = `rgba(${pr},${pg},${pb},${(alpha * 0.22).toFixed(3)})`;
      ctx.lineWidth = 0.9;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  // 2. Wireframe Fragmentation mode
  if (mode === 'fragment' && mesh.uniqueEdges.length) {
    const edges = mesh.uniqueEdges;
    const step = densityFrac >= 0.85 ? 1 : densityFrac >= 0.45 ? 2 : 3;
    ctx.lineWidth = Math.max(0.6, settings.lineThickness * 1.1);

    for (let i = 0; i < edges.length; i += step) {
      const e = edges[i];
      const mx = (px[e.a] + px[e.b]) * 0.5;
      const my = (py[e.a] + py[e.b]) * 0.5;
      const thresh = getDissolveThreshold(mx, my, w, h, direction, i);
      if (progress <= thresh) continue;

      const u = Math.min(1, (progress - thresh) / 0.36);
      const alpha = Math.pow(1 - u, 1.35);
      if (alpha < 0.03) continue;

      const [vx, vy] = getDriftVector(direction, i);
      const turbX = Math.sin(u * 4.5 + i * 0.21) * turb * 24 * u;
      const turbY = Math.cos(u * 4.1 + i * 0.17) * turb * 24 * u;
      const dist = u * u * scatter * (0.7 + e.z * depthAmt);

      const tx = mx + vx * dist + turbX;
      const ty = my + vy * dist + turbY;
      const ang = (hash01(i + 37) - 0.5) * rotAmt * u;

      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(ang);
      ctx.strokeStyle = `rgba(${pr},${pg},${pb},${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(px[e.a] - mx, py[e.a] - my);
      ctx.lineTo(px[e.b] - mx, py[e.b] - my);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  // 3. Digital Square Dissolve / Particle Dust / Reverse Reconstruction
  const isDust = mode === 'dust';
  const countPerPoint = Math.max(1, Math.round(densityFrac * 2.5));
  const n = points.length;

  for (let i = 0; i < n; i++) {
    const p = points[i];
    const thresh = getDissolveThreshold(px[i], py[i], w, h, direction, i);
    if (progress <= thresh) continue;

    const baseU = Math.min(1, (progress - thresh) / 0.38);
    if (baseU >= 0.99) continue;

    for (let k = 0; k < countPerPoint; k++) {
      const seed = i * 7 + k;
      const u = Math.min(1, baseU * (0.8 + hash01(seed + 3) * 0.4));
      const alpha = Math.pow(1 - u, 1.35);
      if (alpha < 0.04) continue;

      const [vx, vy] = getDriftVector(direction, seed);
      const turbX = Math.sin(u * 6.0 + seed * 0.27) * turb * 30 * u;
      const turbY = Math.cos(u * 5.3 + seed * 0.31) * turb * 30 * u;
      const zBoost = 0.65 + p.z * depthAmt * 0.9;
      const dist = u * u * scatter * zBoost * (0.65 + hash01(seed + 19) * 0.7);

      const x = px[i] + vx * dist + turbX;
      const y = py[i] + vy * dist + turbY;
      const sz = pSize * (0.55 + hash01(seed + 5) * 1.15) * (1 - u * 0.45);

      if (isDust) {
        ctx.fillStyle = `rgba(${pr},${pg},${pb},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0.6, sz * 0.55), 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Digital Square Dissolve (mix of solid & hollow squares)
        const ang = (hash01(seed + 9) - 0.5) * rotAmt * u;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ang);
        const side = Math.max(1.2, sz * 1.6);
        if (seed % 3 === 0) {
          ctx.strokeStyle = `rgba(${pr},${pg},${pb},${alpha.toFixed(3)})`;
          ctx.lineWidth = 0.9;
          ctx.strokeRect(-side * 0.5, -side * 0.5, side, side);
        } else {
          ctx.fillStyle = `rgba(${pr},${pg},${pb},${(alpha * 0.9).toFixed(3)})`;
          ctx.fillRect(-side * 0.5, -side * 0.5, side, side);
        }
        ctx.restore();
      }
    }
  }

  ctx.restore();
}
