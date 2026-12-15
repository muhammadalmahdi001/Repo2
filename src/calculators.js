// Closed-form checks in consistent units: mm, N, MPa; density in kg/m3.
const { PI, sqrt, min } = Math;
const SIGNED = new Set(['dT', 'sx', 'sy', 'txy']);

const beam = (L, b, h, E) => ({ L: ['mm', L], b: ['mm', b], h: ['mm', h], E: ['MPa', E] });
const rectI = (b, h) => (b * h ** 3) / 12;
const rectZ = (b, h) => (b * h ** 2) / 6;
const fail = (condition, message) => {
  if (condition) throw new Error(message);
};

export const CALCULATORS = {
  cantilever: {
    title: 'Cantilever with end load',
    inputs: { F: ['N', 100], ...beam(200, 20, 10, 210000) },
    run: ({ F, L, b, h, E }) => ({
      deflectionMm: (F * L ** 3) / (3 * E * rectI(b, h)),
      maxStressMPa: (F * L) / rectZ(b, h),
    }),
  },
  simplySupported: {
    title: 'Simply supported beam, central load',
    inputs: { F: ['N', 1000], ...beam(500, 30, 20, 210000) },
    run: ({ F, L, b, h, E }) => ({
      deflectionMm: (F * L ** 3) / (48 * E * rectI(b, h)),
      maxStressMPa: (F * L) / (4 * rectZ(b, h)),
    }),
  },
  uniformLoad: {
    title: 'Simply supported beam, uniform load',
    inputs: { w: ['N/mm', 2], ...beam(500, 30, 20, 210000) },
    run: ({ w, L, b, h, E }) => ({
      deflectionMm: (5 * w * L ** 4) / (384 * E * rectI(b, h)),
      maxStressMPa: (w * L ** 2) / (8 * rectZ(b, h)),
    }),
  },
  fixedFixed: {
    title: 'Fixed-fixed beam, central load',
    inputs: { F: ['N', 1000], ...beam(500, 30, 20, 210000) },
    run: ({ F, L, b, h, E }) => ({
      deflectionMm: (F * L ** 3) / (192 * E * rectI(b, h)),
      maxStressMPa: (F * L) / (8 * rectZ(b, h)),
    }),
  },
  axialBar: {
    title: 'Axial bar',
    inputs: { F: ['N', 5000], L: ['mm', 300], A: ['mm2', 100], E: ['MPa', 210000] },
    run: ({ F, L, A, E }) => ({ stressMPa: F / A, extensionMm: (F * L) / (A * E) }),
  },
  torsion: {
    title: 'Solid shaft torsion',
    inputs: { T: ['N·mm', 100000], L: ['mm', 500], d: ['mm', 25], G: ['MPa', 80000] },
    run: ({ T, L, d, G }) => {
      const J = (PI * d ** 4) / 32;
      return { shearStressMPa: (T * d) / (2 * J), twistDeg: ((T * L) / (G * J)) * (180 / PI) };
    },
  },
  eulerColumn: {
    title: 'Euler buckling, rectangular column',
    inputs: { ...beam(1000, 30, 20, 210000), K: ['-', 1] },
    run: ({ L, b, h, E, K }) => {
      const I = min(rectI(b, h), rectI(h, b));
      return {
        criticalLoadN: (PI ** 2 * E * I) / (K * L) ** 2,
        slenderness: (K * L) / sqrt(I / (b * h)),
      };
    },
  },
  thinCylinder: {
    title: 'Thin-walled pressure cylinder',
    inputs: { p: ['MPa', 2], r: ['mm', 200], t: ['mm', 5] },
    run: ({ p, r, t }) => {
      fail(r / t < 10, 'r/t is below 10: use the thick cylinder');
      return { hoopStressMPa: (p * r) / t, axialStressMPa: (p * r) / (2 * t) };
    },
  },
  thickCylinder: {
    title: 'Thick cylinder, internal pressure (Lamé)',
    inputs: { p: ['MPa', 20], ri: ['mm', 50], ro: ['mm', 80] },
    run: ({ p, ri, ro }) => {
      fail(ro <= ri, 'ro must exceed ri');
      const k = p / (ro ** 2 - ri ** 2);
      return {
        innerHoopMPa: k * (ri ** 2 + ro ** 2),
        outerHoopMPa: 2 * k * ri ** 2,
        innerRadialMPa: -p,
      };
    },
  },
  thermal: {
    title: 'Thermal expansion and restrained stress',
    inputs: { L: ['mm', 1000], alpha: ['1/K', 12e-6], dT: ['K', 50], E: ['MPa', 210000] },
    run: ({ L, alpha, dT, E }) => ({
      freeExpansionMm: alpha * L * dT,
      restrainedStressMPa: -E * alpha * dT,
    }),
  },
  spring: {
    title: 'Helical compression spring',
    inputs: { F: ['N', 100], d: ['mm', 3], D: ['mm', 24], n: ['coils', 8], G: ['MPa', 79000] },
    run: ({ F, d, D, n, G }) => {
      const C = D / d;
      fail(C <= 1, 'D must exceed d');
      const wahl = (4 * C - 1) / (4 * C - 4) + 0.615 / C;
      const rate = (G * d ** 4) / (8 * D ** 3 * n);
      return {
        rateNPerMm: rate,
        deflectionMm: F / rate,
        shearStressMPa: (wahl * 8 * F * D) / (PI * d ** 3),
      };
    },
  },
  beamFrequency: {
    title: 'Cantilever first natural frequency',
    inputs: { ...beam(200, 20, 5, 210000), rho: ['kg/m3', 7850] },
    run: ({ L, b, h, E, rho }) => ({
      frequencyHz:
        (1.875104 ** 2 / (2 * PI)) * sqrt((E * rectI(b, h)) / (rho * 1e-12 * b * h * L ** 4)),
    }),
  },
  boltPreload: {
    title: 'Bolt preload from torque',
    inputs: { torque: ['N·m', 25], d: ['mm', 8], K: ['-', 0.2] },
    run: ({ torque, d, K }) => ({ preloadN: (torque * 1000) / (K * d) }),
  },
  rotatingRing: {
    title: 'Thin rotating ring',
    inputs: { r: ['mm', 150], rpm: ['rev/min', 3000], rho: ['kg/m3', 7850] },
    run: ({ r, rpm, rho }) => {
      const speed = (rpm * 2 * PI * r) / 60000;
      return { rimSpeedMPerS: speed, hoopStressMPa: (rho * speed ** 2) / 1e6 };
    },
  },
  planeStress: {
    title: 'Principal and von Mises stress',
    inputs: { sx: ['MPa', 80], sy: ['MPa', 20], txy: ['MPa', 40] },
    run: ({ sx, sy, txy }) => {
      const mean = (sx + sy) / 2;
      const radius = Math.hypot((sx - sy) / 2, txy);
      return {
        principal1MPa: mean + radius,
        principal2MPa: mean - radius,
        maxInPlaneShearMPa: radius,
        vonMisesMPa: sqrt(sx ** 2 - sx * sy + sy ** 2 + 3 * txy ** 2),
      };
    },
  },
};

export const listCalculators = () =>
  Object.entries(CALCULATORS).map(([id, { title, inputs }]) => ({ id, title, inputs }));

export function calculate(id, values = {}) {
  fail(!Object.hasOwn(CALCULATORS, id), `unknown calculator: ${id}`);
  const { inputs, run } = CALCULATORS[id];
  const unknown = Object.keys(values).find((key) => !Object.hasOwn(inputs, key));
  fail(unknown, `unknown input: ${unknown}`);
  const resolved = {};
  for (const [key, [, fallback]] of Object.entries(inputs)) {
    const value = values[key] ?? fallback;
    fail(!Number.isFinite(value), `${key} must be a number`);
    fail(!SIGNED.has(key) && value <= 0, `${key} must be positive`);
    resolved[key] = value;
  }
  const results = run(resolved);
  fail(!Object.values(results).every(Number.isFinite), 'result is out of range');
  return { id, inputs: resolved, results };
}
