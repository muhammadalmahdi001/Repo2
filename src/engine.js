// CADbook engine. Units: mm, N, MPa.

// ---------- GEO-001: structured tetrahedral box mesh ----------
export function boxMesh({ length, width, height }, [nx, ny, nz]) {
  const id = (i, j, k) => i * (ny + 1) * (nz + 1) + j * (nz + 1) + k;
  const nodes = [];
  for (let i = 0; i <= nx; i++)
    for (let j = 0; j <= ny; j++)
      for (let k = 0; k <= nz; k++)
        nodes.push([(length * i) / nx, (width * j) / ny, (height * k) / nz]);
  const paths = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const tets = [];
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++)
      for (let k = 0; k < nz; k++)
        for (const path of paths) {
          const c = [i, j, k];
          const tet = [id(...c)];
          for (const axis of path) {
            c[axis] += 1;
            tet.push(id(...c));
          }
          // Odd axis orders give inside-out tets, so swap two corners.
          const [a, b] = path;
          if ((b - a + 3) % 3 !== 1) [tet[0], tet[1]] = [tet[1], tet[0]];
          tets.push(tet);
        }
  return { nodes, tets };
}

// ---------- FEA-001: linear tetrahedron ----------
const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export function elasticity(E, nu) {
  const l = (E * nu) / ((1 + nu) * (1 - 2 * nu));
  const m = E / (2 * (1 + nu));
  const D = Array.from({ length: 6 }, () => Array(6).fill(0));
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) D[i][j] = l + (i === j ? 2 * m : 0);
    D[i + 3][i + 3] = m;
  }
  return D;
}

export function tetMatrices(p, D) {
  const [a, b, c] = [1, 2, 3].map((i) => sub(p[i], p[0]));
  const det = dot(a, cross(b, c));
  const g = [cross(b, c), cross(c, a), cross(a, b)].map((r) => r.map((v) => v / det));
  g.unshift([0, 1, 2].map((i) => -(g[0][i] + g[1][i] + g[2][i])));
  const B = Array.from({ length: 6 }, () => Array(12).fill(0));
  g.forEach(([x, y, z], n) => {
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
  const DB = D.map((row) => B[0].map((_, j) => row.reduce((s, v, k) => s + v * B[k][j], 0)));
  const V = Math.abs(det) / 6;
  const K = B[0].map((_, i) => B[0].map((_, j) => V * B.reduce((s, r, k) => s + r[i] * DB[k][j], 0)));
  return { K, DB };
}

// ---------- FEA-002: Jacobi preconditioned conjugate gradient ----------
export function solvePCG(rows, f, fixed, { tol = 1e-8, maxIter = 20000 } = {}) {
  const n = f.length;
  const mul = (x) => {
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue;
      for (const [j, v] of rows[i]) if (!fixed[j]) y[i] += v * x[j];
    }
    return y;
  };
  const precondition = (r) => r.map((v, i) => (fixed[i] ? 0 : v / rows[i].get(i)));
  const u = new Float64Array(n);
  const r = Float64Array.from(f, (v, i) => (fixed[i] ? 0 : v));
  const norm = Math.sqrt(dot(r, r)) || 1;
  let z = precondition(r);
  const p = Float64Array.from(z);
  let rz = dot(r, z);
  for (let iterations = 1; iterations <= maxIter; iterations++) {
    const q = mul(p);
    const alpha = rz / dot(p, q);
    for (let i = 0; i < n; i++) {
      u[i] += alpha * p[i];
      r[i] -= alpha * q[i];
    }
    const residual = Math.sqrt(dot(r, r)) / norm;
    if (residual < tol) return { u, iterations, residual };
    z = precondition(r);
    const next = dot(r, z);
    for (let i = 0; i < n; i++) p[i] = z[i] + (next / rz) * p[i];
    rz = next;
  }
  throw new Error('Solver did not converge');
}

// ---------- FEA-003: linear static analysis ----------
function validate({ length, width, height, E, nu, force }, d) {
  for (const [key, v] of Object.entries({ length, width, height, E }))
    if (!(Number.isFinite(v) && v > 0)) throw new Error(`${key} must be positive`);
  if (!(Number.isFinite(nu) && nu >= 0 && nu < 0.5)) throw new Error('nu must be in [0, 0.5)');
  if (!(Array.isArray(force) && force.length === 3 && force.every(Number.isFinite)))
    throw new Error('force must be three numbers');
  if (!(d.length === 3 && d.every((v) => Number.isInteger(v) && v > 0 && v <= 60)))
    throw new Error('divisions must be integers from 1 to 60');
  if (d[0] * d[1] * d[2] > 4000) throw new Error('mesh too large');
}

// Face x=0 is fixed; the force is shared equally by the nodes on face x=length.
export function analyze(input) {
  const { length, E, nu, force } = input;
  const d = input.divisions ?? [20, 4, 4];
  validate(input, d);
  const { nodes, tets } = boxMesh(input, d);
  const n = nodes.length * 3;
  const rows = Array.from({ length: n }, () => new Map());
  const D = elasticity(E, nu);
  const elements = tets.map((tet) => {
    const { K, DB } = tetMatrices(tet.map((i) => nodes[i]), D);
    const dofs = tet.flatMap((i) => [3 * i, 3 * i + 1, 3 * i + 2]);
    dofs.forEach((r, a) =>
      dofs.forEach((c, b) => rows[r].set(c, (rows[r].get(c) ?? 0) + K[a][b]))
    );
    return { dofs, DB };
  });
  const fixed = nodes.flatMap(([x]) => Array(3).fill(x === 0));
  const loaded = nodes.flatMap(([x], i) => (Math.abs(x - length) < 1e-9 ? [i] : []));
  const f = new Float64Array(n);
  for (const i of loaded) force.forEach((v, k) => (f[3 * i + k] = v / loaded.length));
  const { u, iterations, residual } = solvePCG(rows, f, fixed);

  const vonMises = elements.map(({ dofs, DB }) => {
    const [x, y, z, xy, yz, zx] = DB.map((r) => r.reduce((s, v, j) => s + v * u[dofs[j]], 0));
    const normal = ((x - y) ** 2 + (y - z) ** 2 + (z - x) ** 2) / 2;
    return Math.sqrt(normal + 3 * (xy ** 2 + yz ** 2 + zx ** 2));
  });
  const displacements = nodes.map((_, i) => [u[3 * i], u[3 * i + 1], u[3 * i + 2]]);
  return {
    nodes,
    displacements,
    maxDisplacement: Math.max(...displacements.map((v) => Math.hypot(...v))),
    maxVonMises: Math.max(...vonMises),
    elements: tets.length,
    iterations,
    residual,
  };
}

// ---------- GEO-002: ASCII STL export of the box surface (mm) ----------
export function boxStl({ length, width, height }) {
  for (const v of [length, width, height])
    if (!(Number.isFinite(v) && v > 0)) throw new Error('dimensions must be positive');
  const c = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [
    i & 1 ? length : 0,
    i & 2 ? width : 0,
    i & 4 ? height : 0,
  ]);
  // Corners listed counter-clockwise seen from outside.
  const faces = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const facets = faces.flatMap(([p, q, r, s]) =>
    [[p, q, r], [p, r, s]].map((tri) => {
      const [a, b, d] = tri.map((i) => c[i]);
      const normal = cross(sub(b, a), sub(d, a));
      const size = Math.hypot(...normal);
      const points = [a, b, d].map((v) => `vertex ${v.join(' ')}`).join('\n');
      return `facet normal ${normal.map((v) => v / size).join(' ')}\nouter loop\n${points}\nendloop\nendfacet`;
    })
  );
  return `solid cadbook\n${facets.join('\n')}\nendsolid cadbook\n`;
}
