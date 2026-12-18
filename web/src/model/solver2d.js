// Geometric constraint solver for 2D sketches.
//
// Unknowns are point coordinates and circle radii. Every constraint contributes one or more residuals
// that are zero when it is satisfied. The system is solved with Levenberg-Marquardt using a numerical
// Jacobian (sketches are small). Afterwards the Jacobian rank gives the remaining degrees of freedom,
// and a non-zero final residual means the constraints conflict.
//
// Sketch format:
//   entities:    { id, type: 'point', x, y } | { id, type: 'line', a, b } | { id, type: 'circle', c, r }
//                | { id, type: 'arc', c, a, b }   (counter-clockwise from a to b about centre c)
//   constraints: { id, type, ...references, value? }  (see CONSTRAINTS below)
import { rad } from './vec.js';

const TAU = Math.PI * 2;
const wrap = (a) => {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
};

// Constraint types and the fields they need. Used for validation and by the editor.
export const CONSTRAINTS = {
  coincident: ['p', 'q'],
  horizontal: [], // line, or p and q
  vertical: [],
  parallel: ['a', 'b'],
  perpendicular: ['a', 'b'],
  equal: ['a', 'b'],
  fixed: ['p', 'x', 'y'],
  pointOnLine: ['p', 'line'],
  pointOnCircle: ['p', 'circle'],
  midpoint: ['p', 'line'],
  tangent: ['a', 'b'],
  symmetric: ['p', 'q', 'line'],
  distance: ['value'], // p and q, or p and line
  hdistance: ['p', 'q', 'value'],
  vdistance: ['p', 'q', 'value'],
  length: ['line', 'value'],
  radius: ['circle', 'value'],
  diameter: ['circle', 'value'],
  angle: ['a', 'b', 'value'], // degrees, from line a to line b, counter-clockwise
};
export const DIMENSIONS = new Set(['distance', 'hdistance', 'vdistance', 'length', 'radius', 'diameter', 'angle']);

function index(sketch) {
  const byId = new Map();
  const slot = new Map();
  const x0 = [];
  for (const e of sketch.entities) {
    if (byId.has(e.id)) throw new Error(`Duplicate sketch entity ${e.id}`);
    byId.set(e.id, e);
    if (e.type === 'point') {
      slot.set(e.id, x0.length);
      x0.push(e.x, e.y);
    } else if (e.type === 'circle') {
      slot.set(e.id, x0.length);
      x0.push(e.r);
    }
  }
  return { byId, slot, x0: Float64Array.from(x0) };
}

function buildSystem(sketch, extra = []) {
  const { byId, slot, x0 } = index(sketch);
  const need = (id, type, owner) => {
    const e = byId.get(id);
    if (!e) throw new Error(`${owner}: unknown entity ${id}`);
    if (type && !type.includes(e.type)) throw new Error(`${owner}: ${id} is a ${e.type}, expected ${type.join(' or ')}`);
    return e;
  };
  const pt = (x, id) => [x[slot.get(id)], x[slot.get(id) + 1]];
  const lineEnds = (x, id) => {
    const l = byId.get(id);
    return [pt(x, l.a), pt(x, l.b)];
  };
  const dir = (x, id) => {
    const [a, b] = lineEnds(x, id);
    return [b[0] - a[0], b[1] - a[1]];
  };
  const radiusOf = (x, id) => {
    const e = byId.get(id);
    if (e.type === 'circle') return x[slot.get(id)];
    const c = pt(x, e.c);
    const a = pt(x, e.a);
    return Math.hypot(a[0] - c[0], a[1] - c[1]);
  };
  const centreOf = (x, id) => pt(x, byId.get(id).c);
  const norm = (v) => Math.max(Math.hypot(v[0], v[1]), 1e-12);
  const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  const dotp = (a, b) => a[0] * b[0] + a[1] * b[1];

  const rows = []; // { label, type, fn(x) -> number[] }
  let currentType = 'internal';
  const push = (label, fn) => rows.push({ label, type: currentType, fn });

  // Arcs keep both end points on the same circle.
  for (const e of sketch.entities) {
    if (e.type === 'arc') {
      need(e.c, ['point'], e.id);
      need(e.a, ['point'], e.id);
      need(e.b, ['point'], e.id);
      push(`arc:${e.id}`, (x) => {
        const c = pt(x, e.c);
        const a = pt(x, e.a);
        const b = pt(x, e.b);
        return [Math.hypot(a[0] - c[0], a[1] - c[1]) - Math.hypot(b[0] - c[0], b[1] - c[1])];
      });
    }
    if (e.type === 'line') {
      need(e.a, ['point'], e.id);
      need(e.b, ['point'], e.id);
    }
    if (e.type === 'circle') need(e.c, ['point'], e.id);
  }

  for (const c of [...sketch.constraints, ...extra]) {
    const who = `Constraint ${c.id ?? c.type}`;
    const label = c.id ?? c.type;
    if (!(c.type in CONSTRAINTS)) throw new Error(`${who}: unknown type ${c.type}`);
    currentType = c.type;
    switch (c.type) {
      case 'coincident':
        need(c.p, ['point'], who);
        need(c.q, ['point'], who);
        push(label, (x) => [pt(x, c.p)[0] - pt(x, c.q)[0], pt(x, c.p)[1] - pt(x, c.q)[1]]);
        break;
      case 'horizontal':
      case 'vertical': {
        const k = c.type === 'horizontal' ? 1 : 0;
        if (c.line) {
          need(c.line, ['line'], who);
          push(label, (x) => {
            const [a, b] = lineEnds(x, c.line);
            return [a[k] - b[k]];
          });
        } else {
          need(c.p, ['point'], who);
          need(c.q, ['point'], who);
          push(label, (x) => [pt(x, c.p)[k] - pt(x, c.q)[k]]);
        }
        break;
      }
      case 'parallel':
      case 'perpendicular':
        need(c.a, ['line'], who);
        need(c.b, ['line'], who);
        push(label, (x) => {
          const u = dir(x, c.a);
          const v = dir(x, c.b);
          const d = norm(u) * norm(v);
          return [(c.type === 'parallel' ? cross(u, v) : dotp(u, v)) / d];
        });
        break;
      case 'equal': {
        const a = need(c.a, ['line', 'circle', 'arc'], who);
        const b = need(c.b, ['line', 'circle', 'arc'], who);
        if ((a.type === 'line') !== (b.type === 'line')) throw new Error(`${who}: cannot equate a line with a circle`);
        push(label, (x) => (a.type === 'line' ? [norm(dir(x, c.a)) - norm(dir(x, c.b))] : [radiusOf(x, c.a) - radiusOf(x, c.b)]));
        break;
      }
      case 'fixed':
        need(c.p, ['point'], who);
        push(label, (x) => [pt(x, c.p)[0] - c.x, pt(x, c.p)[1] - c.y]);
        break;
      case 'pointOnLine':
        need(c.p, ['point'], who);
        need(c.line, ['line'], who);
        push(label, (x) => {
          const [a, b] = lineEnds(x, c.line);
          const d = [b[0] - a[0], b[1] - a[1]];
          const p = pt(x, c.p);
          return [cross(d, [p[0] - a[0], p[1] - a[1]]) / norm(d)];
        });
        break;
      case 'pointOnCircle':
        need(c.p, ['point'], who);
        need(c.circle, ['circle', 'arc'], who);
        push(label, (x) => {
          const p = pt(x, c.p);
          const m = centreOf(x, c.circle);
          return [Math.hypot(p[0] - m[0], p[1] - m[1]) - radiusOf(x, c.circle)];
        });
        break;
      case 'midpoint':
        need(c.p, ['point'], who);
        need(c.line, ['line'], who);
        push(label, (x) => {
          const [a, b] = lineEnds(x, c.line);
          const p = pt(x, c.p);
          return [p[0] - (a[0] + b[0]) / 2, p[1] - (a[1] + b[1]) / 2];
        });
        break;
      case 'symmetric':
        need(c.p, ['point'], who);
        need(c.q, ['point'], who);
        need(c.line, ['line'], who);
        push(label, (x) => {
          const [a, b] = lineEnds(x, c.line);
          const d = [b[0] - a[0], b[1] - a[1]];
          const p = pt(x, c.p);
          const q = pt(x, c.q);
          const mid = [(p[0] + q[0]) / 2 - a[0], (p[1] + q[1]) / 2 - a[1]];
          return [cross(d, mid) / norm(d), dotp(d, [q[0] - p[0], q[1] - p[1]]) / norm(d)];
        });
        break;
      case 'tangent': {
        const a = need(c.a, ['line', 'circle', 'arc'], who);
        const b = need(c.b, ['line', 'circle', 'arc'], who);
        if (a.type === 'line' && b.type === 'line') throw new Error(`${who}: two lines cannot be tangent; use parallel`);
        if (a.type === 'line' || b.type === 'line') {
          const [l, o] = a.type === 'line' ? [c.a, c.b] : [c.b, c.a];
          push(label, (x) => {
            const [p, q] = lineEnds(x, l);
            const d = [q[0] - p[0], q[1] - p[1]];
            const m = centreOf(x, o);
            return [Math.abs(cross(d, [m[0] - p[0], m[1] - p[1]])) / norm(d) - radiusOf(x, o)];
          });
        } else {
          // Decide once, from the starting geometry, whether the circles touch outside or inside.
          const d0 = Math.hypot(...centreOf(x0Cache(), c.a).map((v, i) => v - centreOf(x0Cache(), c.b)[i]));
          const r1 = radiusOf(x0Cache(), c.a);
          const r2 = radiusOf(x0Cache(), c.b);
          const external = Math.abs(d0 - (r1 + r2)) <= Math.abs(d0 - Math.abs(r1 - r2));
          push(label, (x) => {
            const m1 = centreOf(x, c.a);
            const m2 = centreOf(x, c.b);
            const d = Math.hypot(m1[0] - m2[0], m1[1] - m2[1]);
            return [d - (external ? radiusOf(x, c.a) + radiusOf(x, c.b) : Math.abs(radiusOf(x, c.a) - radiusOf(x, c.b)))];
          });
        }
        break;
      }
      case 'distance':
        positive(c, who);
        if (c.line) {
          need(c.p, ['point'], who);
          need(c.line, ['line'], who);
          push(label, (x) => {
            const [a, b] = lineEnds(x, c.line);
            const d = [b[0] - a[0], b[1] - a[1]];
            const p = pt(x, c.p);
            return [Math.abs(cross(d, [p[0] - a[0], p[1] - a[1]])) / norm(d) - c.value];
          });
        } else {
          need(c.p, ['point'], who);
          need(c.q, ['point'], who);
          push(label, (x) => [Math.hypot(pt(x, c.p)[0] - pt(x, c.q)[0], pt(x, c.p)[1] - pt(x, c.q)[1]) - c.value]);
        }
        break;
      case 'hdistance':
      case 'vdistance': {
        const k = c.type === 'hdistance' ? 0 : 1;
        need(c.p, ['point'], who);
        need(c.q, ['point'], who);
        finite(c, who);
        push(label, (x) => [pt(x, c.q)[k] - pt(x, c.p)[k] - c.value]);
        break;
      }
      case 'length':
        positive(c, who);
        need(c.line, ['line'], who);
        push(label, (x) => [norm(dir(x, c.line)) - c.value]);
        break;
      case 'radius':
      case 'diameter': {
        positive(c, who);
        need(c.circle, ['circle', 'arc'], who);
        const k = c.type === 'diameter' ? 2 : 1;
        push(label, (x) => [k * radiusOf(x, c.circle) - c.value]);
        break;
      }
      case 'angle':
        finite(c, who);
        need(c.a, ['line'], who);
        need(c.b, ['line'], who);
        push(label, (x) => {
          const u = dir(x, c.a);
          const v = dir(x, c.b);
          return [wrap(Math.atan2(cross(u, v), dotp(u, v)) - rad(c.value))];
        });
        break;
      default:
        break;
    }
  }

  function x0Cache() {
    return x0;
  }
  // Circles must keep a positive radius.
  for (const e of sketch.entities)
    if (e.type === 'circle') push(`radius>0:${e.id}`, (x) => [Math.min(x[slot.get(e.id)], 0) * 10]);

  currentType = 'internal';
  const labels = [];
  const types = [];
  for (const r of rows) {
    const n = r.fn(x0).length;
    for (let i = 0; i < n; i++) {
      labels.push(r.label);
      types.push(r.type);
    }
  }
  const fn = (x) => {
    const out = new Float64Array(labels.length);
    let k = 0;
    for (const r of rows) for (const v of r.fn(x)) out[k++] = v;
    return out;
  };
  return { fn, labels, types, x0, slot, byId, n: x0.length, m: labels.length };
}

function positive(c, who) {
  if (!(Number.isFinite(c.value) && c.value > 0)) throw new Error(`${who}: the dimension must be a positive number`);
}
function finite(c, who) {
  if (!Number.isFinite(c.value)) throw new Error(`${who}: the value must be a number`);
}

function jacobian(fn, x, m) {
  const n = x.length;
  const J = new Float64Array(m * n);
  const probe = Float64Array.from(x);
  for (let j = 0; j < n; j++) {
    const h = 1e-6 * (1 + Math.abs(x[j]));
    probe[j] = x[j] + h;
    const up = fn(probe);
    probe[j] = x[j] - h;
    const down = fn(probe);
    probe[j] = x[j];
    for (let i = 0; i < m; i++) J[i * n + j] = (up[i] - down[i]) / (2 * h);
  }
  return J;
}

const norm2 = (v) => Math.sqrt(v.reduce((s, a) => s + a * a, 0));

// Solves (A) d = b for symmetric positive definite A by Cholesky; returns null when A is not SPD.
function cholesky(A, b, n) {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = A[i * n + j];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (s <= 1e-300) return null;
        L[i * n + i] = Math.sqrt(s);
      } else L[i * n + j] = s / L[j * n + j];
    }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k];
    y[i] = s / L[i * n + i];
  }
  const out = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * out[k];
    out[i] = s / L[i * n + i];
  }
  return out;
}

// Numerical rank by Gaussian elimination with full pivoting.
export function rank(J, m, n, relTol = 1e-7) {
  const A = Float64Array.from(J);
  let big = 0;
  for (const v of A) big = Math.max(big, Math.abs(v));
  if (big === 0) return 0;
  const tol = relTol * big;
  const rowDone = new Array(m).fill(false);
  const colDone = new Array(n).fill(false);
  let r = 0;
  for (;;) {
    let best = tol;
    let bi = -1;
    let bj = -1;
    for (let i = 0; i < m; i++) {
      if (rowDone[i]) continue;
      for (let j = 0; j < n; j++) {
        if (colDone[j]) continue;
        const v = Math.abs(A[i * n + j]);
        if (v > best) {
          best = v;
          bi = i;
          bj = j;
        }
      }
    }
    if (bi < 0) break;
    rowDone[bi] = colDone[bj] = true;
    r++;
    for (let i = 0; i < m; i++) {
      if (rowDone[i]) continue;
      const f = A[i * n + bj] / A[bi * n + bj];
      if (f === 0) continue;
      for (let j = 0; j < n; j++) A[i * n + j] -= f * A[bi * n + j];
    }
  }
  return r;
}

// Levenberg-Marquardt with Nielsen's damping update. F maps the unknowns to residuals.
function lm(F, start, n, m, maxIterations) {
  let x = Float64Array.from(start);
  let r = F(x);
  let err = norm2(r);
  let lambda = 1e-3;
  let nu = 2;
  let iterations = 0;
  for (; iterations < maxIterations && err > 1e-10; iterations++) {
    const J = jacobian(F, x, m);
    const A = new Float64Array(n * n);
    const g = new Float64Array(n);
    for (let i = 0; i < m; i++)
      for (let a = 0; a < n; a++) {
        const ja = J[i * n + a];
        if (ja === 0) continue;
        g[a] += ja * r[i];
        for (let b = 0; b <= a; b++) A[a * n + b] += ja * J[i * n + b];
      }
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) A[a * n + b] = A[b * n + a];
    let accepted = false;
    for (let tries = 0; tries < 40 && !accepted; tries++) {
      const M = Float64Array.from(A);
      // Plain Levenberg damping: constraint gradients are normalised to O(1), and unlike Marquardt
      // scaling this keeps directions the constraints do not control from amplifying gradient noise.
      for (let a = 0; a < n; a++) M[a * n + a] += lambda;
      const delta = cholesky(M, g.map((v) => -v), n);
      if (delta) {
        const trial = x.map((v, i) => v + delta[i]);
        const rt = F(trial);
        const et = norm2(rt);
        // Nielsen's gain ratio: actual versus predicted reduction of the squared residual.
        let predicted = 0;
        for (let a = 0; a < n; a++) predicted += delta[a] * (lambda * delta[a] - g[a]);
        const rho = predicted > 0 ? (err * err - et * et) / predicted : -1;
        if (et < err && rho > 0) {
          const improvement = err - et;
          x = trial;
          r = rt;
          err = et;
          lambda = Math.max(lambda * Math.max(1 / 3, 1 - (2 * rho - 1) ** 3), 1e-7);
          nu = 2;
          accepted = true;
          if (improvement < 1e-15) iterations = maxIterations;
        }
      }
      if (!accepted) {
        lambda *= nu;
        nu *= 2;
      }
    }
    if (!accepted) break;
  }
  return { x, err, iterations };
}

const CONVERGED = 1e-7;

export function solveSketch(sketch, { maxIterations = 400, fixPoints = null } = {}) {
  // fixPoints: { pointId: [x, y] } holds points still while the user drags something else.
  const extra = fixPoints ? Object.entries(fixPoints).map(([p, [x, y]]) => ({ id: `drag:${p}`, type: 'fixed', p, x, y })) : [];
  const sys = buildSystem(sketch, extra);
  const { fn, n, m } = sys;
  let x = Float64Array.from(sys.x0);
  let iterations = 0;
  let residual = 0;
  if (n > 0 && m > 0) {
    let best = lm(fn, x, n, m, maxIterations);
    iterations = best.iterations;
    // Continuation: when many dimensions are far from their targets the problem is too nonlinear to
    // solve in one go, so move the targets from the current values to the final values in stages.
    if (best.err > CONVERGED) {
      const r0 = fn(sys.x0);
      const shifted = sys.types.map((t) => t === 'fixed' || DIMENSIONS.has(t));
      if (shifted.some(Boolean)) {
        const stages = 12;
        let warm = Float64Array.from(sys.x0);
        let last = null;
        for (let stage = 1; stage <= stages; stage++) {
          const keep = 1 - stage / stages;
          const offset = r0.map((v, i) => (shifted[i] ? v * keep : 0));
          const staged = (z) => fn(z).map((v, i) => v - offset[i]);
          last = lm(staged, warm, n, m, 120);
          iterations += last.iterations;
          warm = last.x;
        }
        if (last && last.err < best.err) best = { x: last.x, err: last.err, iterations };
      }
    }
    x = best.x;
    residual = best.err;
  }

  const J = n && m ? jacobian(fn, x, m) : new Float64Array(0);
  const r = n && m ? rank(J, m, n) : 0;
  const ok = residual < CONVERGED;
  const dof = n - r;
  const redundant = ok ? m - r - sys.labels.filter((l) => l.startsWith('radius>0:')).length : 0;
  let conflicts = [];
  if (!ok) {
    const res = fn(x);
    const worst = [...res.keys()].sort((a, b) => Math.abs(res[b]) - Math.abs(res[a]));
    conflicts = [...new Set(worst.filter((i) => Math.abs(res[i]) > 1e-6).slice(0, 4).map((i) => sys.labels[i]))];
  }
  const solved = JSON.parse(JSON.stringify(sketch));
  for (const e of solved.entities) {
    if (e.type === 'point') {
      e.x = x[sys.slot.get(e.id)];
      e.y = x[sys.slot.get(e.id) + 1];
    } else if (e.type === 'circle') e.r = x[sys.slot.get(e.id)];
  }
  const state = !ok ? 'conflict' : dof === 0 ? 'fully-constrained' : 'under-constrained';
  return { ok, state, dof: Math.max(dof, 0), redundant: Math.max(redundant, 0), residual, iterations, conflicts, sketch: solved };
}
