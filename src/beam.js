// Euler-Bernoulli beam on any supports. Units: mm, N, MPa. Loads are positive downwards,
// deflection and reactions positive upwards, moments anticlockwise, sagging moment positive.
import { sectionProperties } from './sections.js';

const fail = (condition, message) => {
  if (condition) throw new Error(message);
};

function gauss(A, b) {
  const n = b.length;
  const scale = Math.max(...A.map((row, i) => Math.abs(row[i])));
  for (let k = 0; k < n; k += 1) {
    fail(Math.abs(A[k][k]) < scale * 1e-11, 'the supports do not hold the beam');
    for (let i = k + 1; i < n; i += 1) {
      const factor = A[i][k] / A[k][k];
      if (!factor) continue;
      for (let j = k; j < n; j += 1) A[i][j] -= factor * A[k][j];
      b[i] -= factor * b[k];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i -= 1) {
    let sum = b[i];
    for (let j = i + 1; j < n; j += 1) sum -= A[i][j] * x[j];
    x[i] = sum / A[i][i];
  }
  return x;
}

function validate({ length, E, supports, loads }) {
  fail(!(length > 0 && Number.isFinite(length)), 'length must be positive');
  fail(!(E > 0 && Number.isFinite(E)), 'E must be positive');
  fail(!Array.isArray(supports) || !supports.length, 'add a support');
  fail(!Array.isArray(loads) || !loads.length, 'add a load');
  fail(supports.length > 20 || loads.length > 50, 'too many supports or loads');
  const onBeam = (x) => Number.isFinite(x) && x >= 0 && x <= length;
  for (const s of supports) {
    fail(!onBeam(s.x), 'a support is off the beam');
    fail(!['pin', 'fixed'].includes(s.type), 'support type must be pin or fixed');
  }
  fail(new Set(supports.map((s) => s.x)).size !== supports.length, 'two supports coincide');
  for (const load of loads) {
    if (load.type === 'udl') {
      fail(!onBeam(load.from) || !onBeam(load.to) || load.to <= load.from, 'bad load span');
      fail(!Number.isFinite(load.w), 'w must be a number');
    } else {
      fail(!['point', 'moment'].includes(load.type), 'unknown load type');
      fail(!onBeam(load.x), 'a load is off the beam');
      fail(!Number.isFinite(load.type === 'point' ? load.F : load.M), 'load needs a value');
    }
  }
}

function meshBeam({ length, supports, loads }, divisions = 80) {
  const points = [0, length, ...supports.map((s) => s.x)];
  for (const l of loads) points.push(...(l.type === 'udl' ? [l.from, l.to] : [l.x]));
  for (let i = 1; i < divisions; i += 1) points.push((length * i) / divisions);
  const sorted = points.sort((a, b) => a - b);
  // Positions that nearly coincide would give ill-conditioned elements.
  const exact = new Set(points);
  return sorted.filter((x, i) => i === 0 || x - sorted[i - 1] > length * 1e-6 || !exact.has(x));
}

export function analyzeBeam(input) {
  validate(input);
  const { length, E, supports, loads } = input;
  const I = input.I ?? sectionProperties(input.shape, input.dimensions).Ix;
  fail(!(I > 0 && Number.isFinite(I)), 'I must be positive');
  const x = meshBeam(input);
  const node = (at) =>
    x.reduce((best, v, i) => (Math.abs(v - at) < Math.abs(x[best] - at) ? i : best), 0);
  const size = 2 * x.length;
  const K = Array.from({ length: size }, () => new Array(size).fill(0));
  const f = new Array(size).fill(0);
  for (let e = 0; e < x.length - 1; e += 1) {
    const h = x[e + 1] - x[e];
    const k = (E * I) / h ** 3;
    const matrix = [
      [12, 6 * h, -12, 6 * h],
      [6 * h, 4 * h * h, -6 * h, 2 * h * h],
      [-12, -6 * h, 12, -6 * h],
      [6 * h, 2 * h * h, -6 * h, 4 * h * h],
    ];
    matrix.forEach((row, i) =>
      row.forEach((value, j) => (K[2 * e + i][2 * e + j] += k * value)),
    );
    const middle = (x[e] + x[e + 1]) / 2;
    for (const load of loads) {
      if (load.type !== 'udl' || middle < load.from || middle > load.to) continue;
      const q = -load.w;
      [(q * h) / 2, (q * h * h) / 12, (q * h) / 2, (-q * h * h) / 12].forEach(
        (value, i) => (f[2 * e + i] += value),
      );
    }
  }
  for (const load of loads) {
    if (load.type === 'point') f[2 * node(load.x)] -= load.F;
    if (load.type === 'moment') f[2 * node(load.x) + 1] += load.M;
  }
  const held = new Set();
  for (const s of supports) {
    held.add(2 * node(s.x));
    if (s.type === 'fixed') held.add(2 * node(s.x) + 1);
  }
  const free = [...f.keys()].filter((i) => !held.has(i));
  const solved = gauss(
    free.map((i) => free.map((j) => K[i][j])),
    free.map((i) => f[i]),
  );
  const d = new Array(size).fill(0);
  free.forEach((dof, i) => (d[dof] = solved[i]));
  const residual = (dof) => K[dof].reduce((sum, value, j) => sum + value * d[j], -f[dof]);
  const reactions = supports.map((s) => ({
    x: s.x,
    type: s.type,
    force: residual(2 * node(s.x)),
    moment: s.type === 'fixed' ? residual(2 * node(s.x) + 1) : 0,
  }));
  const diagram = stations(x, reactions, loads).map((point) => ({
    ...point,
    deflection: d[2 * node(point.x)],
  }));
  const peak = (key) =>
    diagram.reduce((best, p) => (Math.abs(p[key]) > Math.abs(best[key]) ? p : best));
  return {
    I,
    length,
    reactions,
    diagram,
    maxShear: peak('shear').shear,
    maxMoment: peak('moment').moment,
    maxDeflection: peak('deflection').deflection,
  };
}

// Shear and moment follow from statics, sampled on both sides of every station.
function stations(x, reactions, loads) {
  const forces = [
    ...reactions.map((r) => ({ x: r.x, F: r.force, M: r.moment })),
    ...loads
      .filter((l) => l.type !== 'udl')
      .map((l) => ({ x: l.x, F: l.type === 'point' ? -l.F : 0, M: l.M ?? 0 })),
  ];
  const at = (position, inclusive) => {
    let shear = 0;
    let moment = 0;
    for (const item of forces) {
      if (item.x > position || (!inclusive && item.x === position)) continue;
      shear += item.F;
      moment += item.F * (position - item.x) - item.M;
    }
    for (const load of loads) {
      if (load.type !== 'udl') continue;
      const span = Math.max(0, Math.min(position, load.to) - load.from);
      shear -= load.w * span;
      moment -= load.w * span * (position - load.from - span / 2);
    }
    return { x: position, shear, moment };
  };
  const end = x.at(-1);
  return x.flatMap((position) => {
    const sides = [];
    if (position > 0) sides.push(at(position, false));
    if (position < end) sides.push(at(position, true));
    return sides;
  });
}
