/**
 * triangulation.js
 * Computes Delaunay triangulation via Delaunator and extracts deduplicated
 * geometric edges with sampled luminance/length metadata for crisp rendering.
 */

/**
 * Triangulates points and builds unique edge list with image-sampled shading.
 * @param {Array} points
 * @param {Object} analysis - { width, height, luminance, edges }
 * @returns {{ triangles: Uint32Array, uniqueEdges: Array, triangleCount: number }}
 */
export function buildDelaunayMesh(points, analysis) {
  if (!window.Delaunator) {
    throw new Error('Delaunator library failed to load.');
  }
  if (!points || points.length < 3) {
    return { triangles: new Uint32Array(0), uniqueEdges: [], triangleCount: 0 };
  }

  const coords = new Float64Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    coords[i * 2] = points[i].x;
    coords[i * 2 + 1] = points[i].y;
  }

  const delaunay = new window.Delaunator(coords);
  const triangles = delaunay.triangles;
  const triangleCount = triangles.length / 3;

  const { width, height, luminance } = analysis;
  const n = points.length;
  const seen = new Set();
  const uniqueEdges = [];

  function addEdge(i1, i2) {
    const a = i1 < i2 ? i1 : i2;
    const b = i1 < i2 ? i2 : i1;
    const key = a * n + b;
    if (seen.has(key)) return;
    seen.add(key);

    const p1 = points[a];
    const p2 = points[b];
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.sqrt(dx * dx + dy * dy);

    // Sample midpoint luminance so edges crossing dark sockets/shadows stay subtle
    const mx = Math.max(0, Math.min(width - 1, Math.round((p1.x + p2.x) * 0.5)));
    const my = Math.max(0, Math.min(height - 1, Math.round((p1.y + p2.y) * 0.5)));
    const midLum = luminance[my * width + mx];
    const lum = (p1.lum + p2.lum + midLum * 2) * 0.25;
    const face = Math.max(p1.face, p2.face);
    const z = (p1.z + p2.z) * 0.5;
    const region = p1.region === p2.region ? p1.region : (p1.region === 'face' || p2.region === 'face' ? 'face' : p1.region);
    // Approximate surface normal direction along edge for directional lighting
    const nx = len > 0.01 ? (p2.x - p1.x) / len : 0;
    const ny = len > 0.01 ? (p2.y - p1.y) / len : 0;

    uniqueEdges.push({ a, b, len, lum, face, z, region, nx, ny });
  }

  for (let t = 0; t < triangles.length; t += 3) {
    const i0 = triangles[t];
    const i1 = triangles[t + 1];
    const i2 = triangles[t + 2];
    addEdge(i0, i1);
    addEdge(i1, i2);
    addEdge(i2, i0);
  }

  return { triangles, uniqueEdges, triangleCount };
}
