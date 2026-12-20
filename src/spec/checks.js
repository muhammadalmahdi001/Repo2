// Deterministic engineering screening checks. The AI may choose WHICH check applies; the arithmetic
// is here (and in src/calculators.js) and never comes from a language model.
//
// These are closed-form idealisations, not a certified design check. Each result lists its
// assumptions and when it stops being valid. A verdict is "meets the screening requirement" or
// "below it" - never "safe". Finite-element results, when they exist, are compared against these
// numbers with compareWithFea().
import { calculate } from '../calculators.js';
import { STATUS, directionVector } from './schema.js';
import { holeCentres, expectedVolume } from './build.js';

const PI = Math.PI;
const round = (n, d = 4) => (Number.isFinite(n) ? Number(n.toPrecision(d)) : n);
const G_OF = (E, nu) => E / (2 * (1 + (nu ?? 0.3)));
const VM_SHEAR = 1 / Math.sqrt(3); // von Mises: yield in pure shear = 0.577 x tensile yield

export function massOf(spec) {
  const volume = expectedVolume(spec);
  const density = spec.material?.density;
  if (volume === null || !Number.isFinite(volume) || !(density > 0)) return null;
  return { volumeMm3: volume, massKg: volume * 1e-9 * density };
}

const makeCheck = (id, title, base) => ({
  id,
  title,
  valid: true,
  assumptions: [],
  warnings: [],
  inputs: {},
  results: {},
  factorOfSafety: null,
  governing: null,
  ...base,
});

function netSection(spec, load, yieldMPa) {
  const g = spec.geometry;
  const holes = holeCentres(spec).filter((h) => Number.isFinite(h.diameter));
  // The critical row is the row of holes with the largest total diameter across the width.
  const rows = new Map();
  for (const h of holes)
    rows.set(
      Math.round(h.y * 100) / 100,
      (rows.get(Math.round(h.y * 100) / 100) ?? 0) + h.diameter,
    );
  const worst = Math.max(0, ...rows.values());
  const netWidth = g.width - worst;
  const c = makeCheck('net-section', 'Plate net section under in-plane load', {
    inputs: {
      forceN: load.value,
      widthMm: g.width,
      thicknessMm: g.thickness,
      holeDiameterSumMm: worst,
    },
    assumptions: [
      'The load is carried in the plane of the plate through the section across the critical hole row',
      'Uniform stress over the net section (no bending, no bearing)',
      'Static load, ductile material, room temperature',
    ],
  });
  if (!(netWidth > 0))
    return {
      ...c,
      valid: false,
      warnings: ['The holes take up the full width: there is no net section'],
    };
  const area = netWidth * g.thickness;
  const nominal = load.value / area;
  const d = worst
    ? worst /
      Math.max(1, holes.filter((h) => Math.abs(h.y - [...rows.keys()][0]) < 1e-6).length)
    : 0;
  const ratio = d / g.width;
  // Peterson: Kt for a central hole in a finite-width plate, referred to the net section stress.
  const kt = worst
    ? Math.max(1, 3 - 3.14 * ratio + 3.667 * ratio ** 2 - 1.527 * ratio ** 3)
    : 1;
  const peak = nominal * kt;
  c.results = {
    netAreaMm2: round(area),
    nominalStressMPa: round(nominal),
    stressConcentrationKt: round(kt),
    peakStressMPa: round(peak),
    shearVonMisesEquivalentMPa: round(Math.sqrt(3) * nominal),
  };
  c.assumptions.push(
    worst
      ? 'Kt is the Peterson value for ONE central hole; several holes in a row, or holes near an edge, raise it'
      : 'No holes in the critical section: Kt = 1',
  );
  // Peak local stress may exceed yield without failure in a ductile part, so FoS is on the nominal
  // stress; the peak is reported for the fatigue and brittle-material reader.
  c.factorOfSafety = yieldMPa ? round(yieldMPa / nominal) : null;
  c.governing = 'nominal net-section stress against yield';
  if (yieldMPa && yieldMPa / peak < 1)
    c.warnings.push(
      'The peak stress at the holes exceeds yield: expect local yielding; check fatigue and brittle materials separately',
    );
  return c;
}

function shaftChecks(spec, material) {
  const g = spec.geometry;
  const D = g.diameter ?? g.outer_diameter;
  const d = g.inner_diameter ?? g.bore_diameter ?? 0;
  const L = g.length;
  const out = [];
  const E = material.youngs_modulus;
  const G = material.youngs_modulus ? G_OF(E, material.poisson_ratio) : null;
  const J = (PI * (D ** 4 - d ** 4)) / 32;
  const I = (PI * (D ** 4 - d ** 4)) / 64;
  const A = (PI * (D ** 2 - d ** 2)) / 4;
  const torque = spec.loads.find((l) => l.type === 'torque');
  const force = spec.loads.find((l) => l.type === 'force');
  const axial =
    force &&
    ['axial', 'forward', 'backward', '+z', '-z'].includes(
      String(force.direction).toLowerCase(),
    );
  let tau = 0;
  let sigma = 0;
  if (torque) {
    tau = (torque.value * D) / (2 * J);
    const c = makeCheck('torsion', 'Shaft torsion', {
      inputs: { torqueNmm: torque.value, outerDiameterMm: D, innerDiameterMm: d, lengthMm: L },
      assumptions: [
        'Circular section, uniform torque along the length',
        'Stress concentrations at keyways, steps and shoulders are NOT included',
        'Static torque only (no fatigue)',
      ],
    });
    if (d === 0 && G) {
      const r = calculate('torsion', { T: torque.value, L, d: D, G });
      c.results = {
        shearStressMPa: round(r.results.shearStressMPa),
        twistDeg: round(r.results.twistDeg),
      };
    } else
      c.results = {
        shearStressMPa: round(tau),
        twistDeg: G ? round(((torque.value * L) / (G * J)) * (180 / PI)) : null,
      };
    c.factorOfSafety = material.yield_strength
      ? round((VM_SHEAR * material.yield_strength) / tau)
      : null;
    c.governing = 'shear stress against 0.577 x yield (von Mises)';
    out.push(c);
  }
  if (force) {
    const q = makeCheck(
      axial ? 'axial' : 'bending',
      axial ? 'Axial load' : 'Cantilever bending (fixed at the base, load at the free end)',
      { inputs: { forceN: force.value, lengthMm: L } },
    );
    if (axial) {
      sigma = force.value / A;
      q.results = { axialStressMPa: round(sigma) };
      q.assumptions = ['Uniform axial stress, no buckling (check slenderness separately)'];
      const slender = (1 * L) / Math.sqrt(I / A);
      if (slender > 60)
        q.warnings.push(`Slenderness ${round(slender, 3)} is above 60: check Euler buckling`);
    } else {
      const M = force.value * L;
      sigma = (M * (D / 2)) / I;
      q.results = {
        bendingMomentNmm: round(M),
        bendingStressMPa: round(sigma),
        tipDeflectionMm: E ? round((force.value * L ** 3) / (3 * E * I)) : null,
      };
      q.assumptions = [
        'Cantilever: fixed at Z = 0, transverse load at the free end',
        'Euler-Bernoulli beam: valid when length is more than about 8 diameters',
        'Shear and stress concentrations ignored',
      ];
      if (L < 8 * D)
        q.warnings.push(
          'The shaft is short for beam theory: the bending stress is an estimate only',
        );
    }
    q.factorOfSafety = material.yield_strength ? round(material.yield_strength / sigma) : null;
    q.governing = 'normal stress against yield';
    out.push(q);
  }
  if (torque && force) {
    const vm = Math.sqrt(sigma ** 2 + 3 * tau ** 2);
    out.push(
      makeCheck('combined', 'Combined bending/axial and torsion (von Mises)', {
        inputs: { normalStressMPa: round(sigma), shearStressMPa: round(tau) },
        results: { vonMisesMPa: round(vm) },
        factorOfSafety: material.yield_strength ? round(material.yield_strength / vm) : null,
        governing: 'von Mises stress against yield',
        assumptions: ['Both stresses act at the same outer-fibre point (conservative)'],
      }),
    );
  }
  return out;
}

function pressureCheck(spec, load, material) {
  const g = spec.geometry;
  const ro = g.outer_diameter / 2;
  const ri = g.inner_diameter / 2;
  const t = ro - ri;
  const c = makeCheck('pressure', 'Cylinder under internal pressure', {
    inputs: { pressureMPa: load.value, innerRadiusMm: ri, outerRadiusMm: ro },
  });
  const thick = ri / t < 10;
  if (thick) {
    const r = calculate('thickCylinder', { p: load.value, ri, ro });
    c.results = {
      innerHoopMPa: round(r.results.innerHoopMPa),
      outerHoopMPa: round(r.results.outerHoopMPa),
      innerRadialMPa: round(r.results.innerRadialMPa),
    };
    const hoop = r.results.innerHoopMPa;
    const vm = Math.sqrt(hoop ** 2 + hoop * load.value + load.value ** 2); // hoop and radial (-p), axial ~0 for open ends
    c.results.vonMisesAtBoreMPa = round(vm);
    c.factorOfSafety = material.yield_strength ? round(material.yield_strength / vm) : null;
    c.assumptions = [
      'Lamé thick-wall solution (open ends, so axial stress is taken as zero)',
      'Elastic behaviour; no end closures, holes or thermal stress',
    ];
  } else {
    const r = calculate('thinCylinder', { p: load.value, r: (ri + ro) / 2, t });
    c.results = {
      hoopStressMPa: round(r.results.hoopStressMPa),
      axialStressMPa: round(r.results.axialStressMPa),
    };
    c.factorOfSafety = material.yield_strength
      ? round(material.yield_strength / r.results.hoopStressMPa)
      : null;
    c.assumptions = [
      'Thin-wall membrane stress (r/t >= 10)',
      'Closed ends, no discontinuity stresses',
    ];
  }
  c.governing = 'maximum stress against yield';
  return c;
}

function blockCheck(spec, load, material) {
  const g = spec.geometry;
  const dir = directionVector(load.direction) ?? [0, -1, 0];
  const axis =
    Math.abs(dir[2]) > 0.9
      ? [g.length, g.width]
      : Math.abs(dir[0]) > 0.9
        ? [g.width, g.height]
        : [g.length, g.height];
  const area = axis[0] * axis[1];
  const s = load.value / area;
  return makeCheck('block-compression', 'Block under uniform axial load', {
    inputs: { forceN: load.value, areaMm2: round(area) },
    results: { stressMPa: round(s) },
    factorOfSafety: material.yield_strength ? round(material.yield_strength / s) : null,
    governing: 'axial stress against yield',
    assumptions: [
      'Load spread uniformly over the full end face',
      'Block is stocky (no buckling)',
    ],
  });
}

const NOT_ASSESSED = (reason) => ({
  checks: [],
  mass: null,
  factorOfSafety: null,
  verdict: 'NOT_ASSESSED',
  reason,
});

// Runs every check that applies. Returns the checks, the governing factor of safety and a verdict
// against requirements.minimum_factor_of_safety when one was set.
export function evaluateDesign(spec) {
  const type = spec.part?.type;
  const material = spec.material;
  const mass = massOf(spec);
  if (!material) return { ...NOT_ASSESSED('No material was given'), mass };
  if (!(material.yield_strength > 0))
    return { ...NOT_ASSESSED('The material has no yield strength'), mass };
  if (!spec.loads.length) return { ...NOT_ASSESSED('No loads were given'), mass };
  const checks = [];
  for (const load of spec.loads) {
    if (['plate', 'bracket'].includes(type) && load.type === 'force')
      checks.push(netSection(spec, load, material.yield_strength));
    else if (['tube', 'housing'].includes(type) && load.type === 'pressure')
      checks.push(pressureCheck(spec, load, material));
    else if (type === 'block' && load.type === 'force')
      checks.push(blockCheck(spec, load, material));
  }
  if (
    ['shaft', 'cylinder', 'tube', 'housing'].includes(type) &&
    spec.loads.some((l) => l.type === 'torque' || l.type === 'force')
  ) {
    const only = {
      ...spec,
      loads: spec.loads.filter((l) => l.type === 'torque' || l.type === 'force'),
    };
    checks.push(...shaftChecks(only, material));
  }
  if (!checks.length)
    return {
      ...NOT_ASSESSED(
        `No closed-form check exists yet for a ${type} with these loads; run a finite-element study`,
      ),
      mass,
    };
  const scored = checks.filter((c) => c.valid && Number.isFinite(c.factorOfSafety));
  const governing = scored.length
    ? scored.reduce((a, b) => (b.factorOfSafety < a.factorOfSafety ? b : a))
    : null;
  const required = spec.requirements?.minimum_factor_of_safety;
  let verdict = 'NOT_ASSESSED';
  if (governing)
    verdict =
      required === undefined
        ? 'NO_REQUIREMENT'
        : governing.factorOfSafety >= required
          ? 'MEETS_SCREENING_REQUIREMENT'
          : 'BELOW_REQUIREMENT';
  return {
    checks,
    mass,
    factorOfSafety: governing?.factorOfSafety ?? null,
    governingCheck: governing?.id ?? null,
    required: required ?? null,
    verdict,
    disclaimer: DISCLAIMER,
  };
}

export const DISCLAIMER =
  'Design assistance only. These are closed-form screening estimates under the stated assumptions, not a certified design check. Have a qualified engineer review the design, loads, material data and standards before any real-world use.';

// Section 15: never trust one number. Compares a finite-element value with the closed-form one.
export function compareWithFea(analytic, fea, { tolerance = 0.1, label = 'value' } = {}) {
  if (!Number.isFinite(analytic) || !Number.isFinite(fea) || analytic === 0)
    return {
      status: 'UNAVAILABLE',
      message: `Cannot compare ${label}: a value is missing or zero`,
    };
  const diff = (fea - analytic) / analytic;
  const pct = round(Math.abs(diff) * 100, 3);
  return diff !== diff
    ? null
    : Math.abs(diff) <= tolerance
      ? {
          status: 'OK',
          differencePct: pct,
          analytic,
          fea,
          message: `FEA VALIDATION: ${label} within ${tolerance * 100}% of the closed-form value (${pct}% difference)`,
        }
      : {
          status: 'WARNING',
          differencePct: pct,
          analytic,
          fea,
          message: `VALIDATION WARNING: ${label} differs from the closed-form value by ${pct}%. Engineering review required.`,
        };
}

// Section 27: the review checklist shown with every result.
export function reviewChecklist(spec, evaluation, { meshReport = null, feaRun = false } = {}) {
  const items = [];
  const add = (id, label, status, detail) => items.push({ id, label, status, detail });
  const m = spec.material;
  add(
    'material',
    'Material properties present',
    m && m.yield_strength > 0 && m.youngs_modulus > 0 ? (m.nominal ? 'warn' : 'ok') : 'fail',
    !m
      ? 'No material'
      : m.nominal
        ? 'Nominal handbook values: check the supplier datasheet'
        : `Source: ${m.source ?? 'not recorded'}`,
  );
  add(
    'loads',
    'Loads defined',
    spec.loads.length ? 'ok' : 'fail',
    spec.loads.length ? `${spec.loads.length} load(s)` : 'No loads',
  );
  add(
    'supports',
    'Supports defined',
    spec.constraints.length
      ? spec.provenance?.['constraints[0]']?.status === STATUS.ASSUMED
        ? 'warn'
        : 'ok'
      : 'fail',
    spec.constraints.length
      ? spec.provenance?.['constraints[0]']?.status === STATUS.ASSUMED
        ? 'Supports were assumed, not given'
        : 'Supports defined'
      : 'The part is unrestrained',
  );
  const unknownGeo = Object.entries(spec.provenance ?? {}).filter(
    ([p, r]) => r.status === STATUS.UNKNOWN && p.startsWith('geometry'),
  );
  add(
    'dimensions',
    'All dimensions known',
    unknownGeo.length ? 'fail' : 'ok',
    unknownGeo.length
      ? `Unknown: ${unknownGeo.map(([p]) => p).join(', ')}`
      : 'No unknown dimensions',
  );
  const assumed = Object.values(spec.provenance ?? {}).filter(
    (r) => r.status === STATUS.ASSUMED,
  ).length;
  add(
    'assumptions',
    'Assumptions reviewed',
    assumed ? 'warn' : 'ok',
    assumed
      ? `${assumed} value(s) were assumed: confirm each in the assumptions panel`
      : 'Nothing was assumed',
  );
  add(
    'analytic',
    'Closed-form check available',
    evaluation?.checks?.length ? 'ok' : 'warn',
    evaluation?.checks?.length
      ? `${evaluation.checks.length} check(s)`
      : (evaluation?.reason ?? 'None'),
  );
  const fos = evaluation?.factorOfSafety;
  add(
    'fos',
    'Factor of safety against requirement',
    evaluation?.verdict === 'BELOW_REQUIREMENT'
      ? 'fail'
      : fos
        ? evaluation.verdict === 'MEETS_SCREENING_REQUIREMENT'
          ? 'ok'
          : 'warn'
        : 'warn',
    fos
      ? `Governing ${fos}${evaluation.required ? ` against required ${evaluation.required}` : ''}`
      : 'Not assessed',
  );
  const warns = (evaluation?.checks ?? []).flatMap((c) => c.warnings);
  add(
    'check-warnings',
    'Check warnings',
    warns.length ? 'warn' : 'ok',
    warns.length ? warns.join('; ') : 'None',
  );
  add(
    'mesh',
    'Mesh quality adequate',
    meshReport ? (meshReport.minQuality >= 0.2 ? 'ok' : 'warn') : 'todo',
    meshReport
      ? `min quality ${meshReport.minQuality}`
      : 'No finite-element mesh has been made yet',
  );
  add(
    'fea',
    'Finite-element result compared with closed form',
    feaRun ? 'ok' : 'todo',
    feaRun ? 'Compared' : 'No finite-element study has been run',
  );
  add(
    'review',
    'Reviewed by a qualified engineer',
    'todo',
    'Required before any real-world use',
  );
  return items;
}
