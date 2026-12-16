// Machine element checks. Units: mm, N, MPa, degrees; rotational speed in rev/min.
const { PI, cos } = Math;
const ZERO_OK = new Set(['bore', 'Fe', 'Fi', 'sigma_m']);
const fail = (condition, message) => {
  if (condition) throw new Error(message);
};
const whole = (value, name) => fail(!Number.isInteger(value), `${name} must be a whole number`);

export const MACHINE = {
  spurGear: {
    title: 'Spur gear pair geometry',
    inputs: {
      m: ['mm', 2],
      z1: ['teeth', 20],
      z2: ['teeth', 50],
      alpha: ['deg', 20],
      rpm: ['rev/min', 1500],
    },
    run({ m, z1, z2, alpha, rpm }) {
      whole(z1, 'z1');
      whole(z2, 'z2');
      fail(Math.min(z1, z2) < 8 || alpha >= 45, 'z must be at least 8 and alpha below 45');
      return {
        pitchDiameter1Mm: m * z1,
        pitchDiameter2Mm: m * z2,
        baseDiameter1Mm: m * z1 * cos((alpha * PI) / 180),
        centreDistanceMm: (m * (z1 + z2)) / 2,
        circularPitchMm: PI * m,
        ratio: z2 / z1,
        outputRpm: (rpm * z1) / z2,
        wholeDepthMm: 2.25 * m,
      };
    },
  },
  bearingLife: {
    title: 'Rolling bearing basic life (L10)',
    inputs: {
      C: ['N', 25000],
      P: ['N', 5000],
      p: ['3 ball, 3.333 roller', 3],
      rpm: ['rev/min', 1500],
    },
    run({ C, P, p, rpm }) {
      const millionRevs = (C / P) ** p;
      return { l10MillionRevs: millionRevs, l10Hours: (millionRevs * 1e6) / (60 * rpm) };
    },
  },
  pressFit: {
    title: 'Press fit, same material for shaft and hub',
    inputs: {
      d: ['mm', 50],
      bore: ['mm, 0 if solid', 0],
      D: ['mm hub outside', 100],
      delta: ['mm on diameter', 0.05],
      E: ['MPa', 210000],
      mu: ['-', 0.15],
      L: ['mm', 60],
    },
    run({ d, bore, D, delta, E, mu, L }) {
      fail(bore >= d || D <= d, 'need bore < d < D');
      const [a, b, c] = [bore / 2, d / 2, D / 2];
      const pressure =
        (((E * delta) / 2 / b) * (b * b - a * a) * (c * c - b * b)) /
        (2 * b * b * (c * c - a * a));
      return { pressureMPa: pressure, torqueCapacityNmm: (mu * pressure * PI * d * d * L) / 2 };
    },
  },
  boltJoint: {
    title: 'Preloaded bolted joint under external load',
    inputs: {
      Fe: ['N external', 10000],
      Fi: ['N preload', 20000],
      kb: ['N/mm bolt', 1e6],
      km: ['N/mm members', 3e6],
      At: ['mm2', 84.3],
      Sp: ['MPa proof', 600],
    },
    run({ Fe, Fi, kb, km, At, Sp }) {
      const C = kb / (kb + km);
      const bolt = Fi + C * Fe;
      return {
        loadFraction: C,
        boltForceN: bolt,
        boltStressMPa: bolt / At,
        proofFactor: (Sp * At) / bolt,
        jointForceN: (1 - C) * Fe - Fi,
        separationLoadN: Fi / (1 - C),
      };
    },
  },
  shaftFatigue: {
    title: 'Modified Goodman safety factor',
    inputs: {
      Sut: ['MPa', 600],
      Se: ['MPa corrected endurance', 200],
      sigma_a: ['MPa', 80],
      sigma_m: ['MPa', 100],
    },
    run({ Sut, Se, sigma_a, sigma_m }) {
      return { safetyFactor: 1 / (sigma_a / Se + sigma_m / Sut) };
    },
  },
  key: {
    title: 'Parallel key',
    inputs: {
      T: ['N·mm', 100000],
      d: ['mm shaft', 25],
      b: ['mm width', 8],
      h: ['mm height', 7],
      L: ['mm', 30],
    },
    run({ T, d, b, h, L }) {
      const force = (2 * T) / d;
      return {
        forceN: force,
        shearStressMPa: force / (b * L),
        bearingStressMPa: (2 * force) / (h * L),
      };
    },
  },
};

export const listMachine = () =>
  Object.entries(MACHINE).map(([id, { title, inputs }]) => ({ id, title, inputs }));

export function machine(id, values = {}) {
  fail(!Object.hasOwn(MACHINE, id), `unknown calculator: ${id}`);
  const { inputs, run } = MACHINE[id];
  const unknown = Object.keys(values).find((key) => !Object.hasOwn(inputs, key));
  fail(unknown, `unknown input: ${unknown}`);
  const resolved = {};
  for (const [key, [, fallback]] of Object.entries(inputs)) {
    const value = values[key] ?? fallback;
    fail(!Number.isFinite(value), `${key} must be a number`);
    fail(
      ZERO_OK.has(key) ? value < 0 : value <= 0,
      `${key} must be ${ZERO_OK.has(key) ? 'zero or more' : 'positive'}`,
    );
    resolved[key] = value;
  }
  const results = run(resolved);
  fail(!Object.values(results).every(Number.isFinite), 'result is out of range');
  return { id, inputs: resolved, results };
}
