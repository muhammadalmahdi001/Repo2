// Natural frequencies and Euler buckling loads of a beam, by finite elements.
// Units: mm, N, MPa; density in kg/m3. Supports are pin (v = 0) or fixed (v = 0, slope = 0).
import { sectionProperties } from './sections.js';

const fail = (condition, message) => {
  if (condition) throw new Error(message);
};

function check({ length, E, supports }) {
  fail(!(length > 0 && E > 0), 'length and E must be positive');
  fail(!Array.isArray(supports) || !supports.length, 'add a support');
  for (const s of supports) {
    fail(!(s.x >= 0 && s.x <= length), 'a support is off the beam');
    fail(!['pin', 'fixed'].includes(s.type), 'support type must be pin or fixed');
  }
}

function meshNodes(length, supports, divisions) {
  const points = [0, length, ...supports.map((s) => s.x)];
  for (let i = 1; i < divisions; i += 1) points.push((length * i) / divisions);
  return [...new Set(points.sort((a, b) => a - b))].filter(
    (x, i, all) => i === 0 || x - all[i - 1] > length * 1e-6,
  );
}

const zeros = (n) => Array.from({ length: n }, () => new Array(n).fill(0));

// Element matrices for a cubic Hermite beam element of length h.
const stiffness = (h, EI) => {
  const k = EI / h ** 3;
  return [
    [12, 6 * h, -12, 6 * h],
    [6 * h, 4 * h * h, -6 * h, 2 * h * h],
    [-12, -6 * h, 12, -6 * h],
    [6 * h, 2 * h * h, -6 * h, 4 * h * h],
  ].map((row) => row.map((v) => v * k));
};

const mass = (h, rhoA) =>
  [
    [156, 22 * h, 54, -13 * h],
    [22 * h, 4 * h * h, 13 * h, -3 * h * h],
    [54, 13 * h, 156, -22 * h],
    [-13 * h, -3 * h * h, -22 * h, 4 * h * h],
  ].map((row) => row.map((v) => (v * rhoA * h) / 420));

// Geometric stiffness for a unit axial compression.
const geometric = (h) =>
  [
    [36, 3 * h, -36, 3 * h],
    [3 * h, 4 * h * h, -3 * h, -h * h],
    [-36, -3 * h, 36, -3 * h],
    [3 * h, -h * h, -3 * h, 4 * h * h],
  ].map((row) => row.map((v) => v / (30 * h)));

function assemble(x, element) {
  const M = zeros(2 * x.length);
  for (let e = 0; e < x.length - 1; e += 1)
    element(x[e + 1] - x[e]).forEach((row, i) =>
      row.forEach((value, j) => (M[2 * e + i][2 * e + j] += value)),
    );
  return M;
}

function restrict(A, free) {
  return free.map((i) => free.map((j) => A[i][j]));
}

function cholesky(A) {
  const n = A.length;
  const L = zeros(n);
  for (let i = 0; i < n; i += 1)
    for (let j = 0; j <= i; j += 1) {
      let sum = A[i][j];
      for (let k = 0; k < j; k += 1) sum -= L[i][k] * L[j][k];
      if (i === j) {
        fail(sum <= 0, 'the reference matrix is not positive definite');
        L[i][i] = Math.sqrt(sum);
      } else L[i][j] = sum / L[j][j];
    }
  return L;
}

// Returns L^-1 B for a lower triangular L.
function solveLower(L, B) {
  const n = L.length;
  const X = zeros(n);
  for (let c = 0; c < n; c += 1)
    for (let i = 0; i < n; i += 1) {
      let sum = B[i][c];
      for (let k = 0; k < i; k += 1) sum -= L[i][k] * X[k][c];
      X[i][c] = sum / L[i][i];
    }
  return X;
}

// Eigenvalues of a symmetric matrix by cyclic Jacobi rotations.
function jacobi(A) {
  const n = A.length;
  const norm = A.reduce((s, row) => s + row.reduce((t, v) => t + v * v, 0), 0);
  for (let sweep = 0; sweep < 60; sweep += 1) {
    let off = 0;
    for (let p = 0; p < n; p += 1) for (let q = p + 1; q < n; q += 1) off += A[p][q] ** 2;
    if (off < 1e-22 * norm) break;
    for (let p = 0; p < n; p += 1)
      for (let q = p + 1; q < n; q += 1) {
        const apq = A[p][q];
        if (Math.abs(apq) < 1e-300) continue;
        const theta = (A[q][q] - A[p][p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k += 1) {
          if (k === p || k === q) continue;
          const akp = A[k][p];
          const akq = A[k][q];
          A[k][p] = A[p][k] = c * akp - s * akq;
          A[k][q] = A[q][k] = c * akq + s * akp;
        }
        A[p][p] -= t * apq;
        A[q][q] += t * apq;
        A[p][q] = A[q][p] = 0;
      }
  }
  return A.map((row, i) => row[i]).sort((a, b) => a - b);
}

// Solves K v = lambda R v and returns the lambdas in ascending order.
function eigenvalues(K, R) {
  const L = cholesky(R);
  const reduced = solveLower(
    L,
    solveLower(L, K).map((_, i, Y) => Y.map((row) => row[i])),
  );
  const symmetric = reduced.map((row, i) => row.map((v, j) => (v + reduced[j][i]) / 2));
  return jacobi(symmetric);
}

function setup(input, divisions) {
  check(input);
  const { length, E, supports } = input;
  const I = input.I ?? sectionProperties(input.shape, input.dimensions).Ix;
  const x = meshNodes(length, supports, divisions);
  const held = new Set();
  for (const s of supports) {
    const node = x.reduce((b, v, i) => (Math.abs(v - s.x) < Math.abs(x[b] - s.x) ? i : b), 0);
    held.add(2 * node);
    if (s.type === 'fixed') held.add(2 * node + 1);
  }
  const free = [...Array(2 * x.length).keys()].filter((i) => !held.has(i));
  return {
    x,
    free,
    K: restrict(
      assemble(x, (h) => stiffness(h, E * I)),
      free,
    ),
    I,
  };
}

export function beamFrequencies(input, { modes = 4, divisions = 40 } = {}) {
  const { rho, shape, dimensions } = input;
  fail(!(rho > 0), 'rho must be positive');
  const area = input.A ?? sectionProperties(shape, dimensions).area;
  const { x, free, K, I } = setup(input, divisions);
  const M = restrict(
    assemble(x, (h) => mass(h, rho * 1e-12 * area)),
    free,
  );
  const lambdas = eigenvalues(K, M);
  const scale = lambdas.at(-1);
  fail(lambdas[0] < scale * 1e-12, 'the supports do not hold the beam');
  return {
    I,
    area,
    frequenciesHz: lambdas.slice(0, modes).map((l) => Math.sqrt(l) / (2 * Math.PI)),
  };
}

export function beamBuckling(input, { modes = 3, divisions = 40 } = {}) {
  const { x, free, K, I } = setup(input, divisions);
  const G = restrict(
    assemble(x, (h) => geometric(h)),
    free,
  );
  const lambdas = eigenvalues(K, G);
  fail(lambdas[0] < lambdas.at(-1) * 1e-12, 'the supports do not hold the beam');
  return { I, criticalLoadsN: lambdas.slice(0, modes) };
}
