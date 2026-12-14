// FEA-004: 10-node tetrahedron. Units: mm, N, MPa.
import { boxMesh, elasticity, solvePCG } from './engine.js';

// Midside node order after the 4 corners.
export const EDGES = [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]];
const FACES = [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]];
const A = 0.5854101966249685;
const B4 = 0.1381966011250105;
const GAUSS = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? A : B4)));

const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export function toQuadratic({ nodes, tets }) {
  const all = [...nodes];
  const seen = new Map();
  const middle = (i, j) => {
    const key = i < j ? `${i}-${j}` : `${j}-${i}`;
    if (!seen.has(key)) {
      seen.set(key, all.length);
      all.push(nodes[i].map((v, k) => (v + nodes[j][k]) / 2));
    }
    return seen.get(key);
  };
  return { nodes: all, tets: tets.map((t) => [...t, ...EDGES.map(([i, j]) => middle(t[i], t[j]))]) };
}

// Strain-displacement matrices at the 4 Gauss points (straight-edged elements).
function gaussB(p) {
  const [a, b, c] = [1, 2, 3].map((i) => sub(p[i], p[0]));
  const det = a.reduce((s, v, i) => s + v * cross(b, c)[i], 0);
  const g = [cross(b, c), cross(c, a), cross(a, b)].map((r) => r.map((v) => v / det));
  g.unshift([0, 1, 2].map((i) => -(g[0][i] + g[1][i] + g[2][i])));
  const matrices = GAUSS.map((L) => {
    const grads = [
      ...g.map((v, i) => v.map((x) => (4 * L[i] - 1) * x)),
      ...EDGES.map(([i, j]) => g[i].map((x, k) => 4 * (L[j] * x + L[i] * g[j][k]))),
    ];
    const B = Array.from({ length: 6 }, () => Array(30).fill(0));
    grads.forEach(([x, y, z], n) => {
      const q = 3 * n;
      B[0][q] = x;
      B[1][q + 1] = y;
      B[2][q + 2] = z;
      B[3][q] = y;
      B[3][q + 1] = x;
      B[4][q + 1] = z;
      B[4][q + 2] = y;
      B[5][q] = z;
      B[5][q + 2] = x;
    });
    return B;
  });
  return { matrices, volume: Math.abs(det) / 6 };
}

const multiply = (D, B) =>
  D.map((row) => B[0].map((_, j) => row.reduce((s, v, k) => s + v * B[k][j], 0)));

function vonMises([x, y, z, xy, yz, zx]) {
  const normal = ((x - y) ** 2 + (y - z) ** 2 + (z - x) ** 2) / 2;
  return Math.sqrt(normal + 3 * (xy ** 2 + yz ** 2 + zx ** 2));
}

// Fixes face x=0 and applies the force as uniform traction on face x=length.
// A 10-node mesh (for example from Gmsh) may be passed in place of the box mesher.
export function analyzeQuadratic(input, mesh) {
  const { length, width, height, E, nu, force } = input;
  for (const v of [length, width, height, E])
    if (!(Number.isFinite(v) && v > 0)) throw new Error('dimensions and E must be positive');
  if (!(nu >= 0 && nu < 0.5)) throw new Error('nu must be in [0, 0.5)');
  if (!(force?.length === 3 && force.every(Number.isFinite))) throw new Error('bad force');
  const d = input.divisions ?? [10, 2, 2];
  if (!d.every((v) => Number.isInteger(v) && v > 0) || d[0] * d[1] * d[2] > 500)
    throw new Error('divisions must be positive integers with at most 500 cells');
  const { nodes, tets } = mesh ?? toQuadratic(boxMesh(input, d));
  if (tets.length > 3000) throw new Error('mesh too large');
  const size = nodes.length * 3;
  const rows = Array.from({ length: size }, () => new Map());
  const D = elasticity(E, nu);
  const f = new Float64Array(size);
  const atEnd = (i) => Math.abs(nodes[i][0] - length) < 1e-6;

  const elements = tets.map((tet) => {
    const dofs = tet.flatMap((i) => [3 * i, 3 * i + 1, 3 * i + 2]);
    const { matrices, volume } = gaussB(tet.slice(0, 4).map((i) => nodes[i]));
    const stress = matrices.map((B) => multiply(D, B));
    const K = dofs.map(() => new Float64Array(30));
    matrices.forEach((B, p) => {
      for (let i = 0; i < 30; i++)
        for (let k = 0; k < 6; k++) {
          if (!B[k][i]) continue;
          for (let j = 0; j < 30; j++) K[i][j] += (volume / 4) * B[k][i] * stress[p][k][j];
        }
    });
    dofs.forEach((r, a) =>
      dofs.forEach((c, b) => rows[r].set(c, (rows[r].get(c) ?? 0) + K[a][b]))
    );
    // Uniform traction: each midside node of a loaded face takes one third of its area.
    for (const face of FACES) {
      if (!face.every((i) => atEnd(tet[i]))) continue;
      const [p, q, r] = face.map((i) => nodes[tet[i]]);
      const area = Math.hypot(...cross(sub(q, p), sub(r, p))) / 2;
      EDGES.forEach(([i, j], e) => {
        if (face.includes(i) && face.includes(j))
          force.forEach((v, k) => (f[3 * tet[4 + e] + k] += (v * area) / (3 * width * height)));
      });
    }
    return { dofs, stress };
  });

  const fixed = nodes.flatMap(([x]) => Array(3).fill(Math.abs(x) < 1e-6));
  const { u, iterations, residual } = solvePCG(rows, f, fixed);
  let maxVonMises = 0;
  for (const { dofs, stress } of elements)
    for (const S of stress) {
      const s = S.map((r) => r.reduce((sum, v, j) => sum + v * u[dofs[j]], 0));
      maxVonMises = Math.max(maxVonMises, vonMises(s));
    }
  const displacements = nodes.map((_, i) => [u[3 * i], u[3 * i + 1], u[3 * i + 2]]);
  return {
    nodes,
    displacements,
    maxDisplacement: Math.max(...displacements.map((v) => Math.hypot(...v))),
    maxVonMises,
    elements: tets.length,
    iterations,
    residual,
  };
}
