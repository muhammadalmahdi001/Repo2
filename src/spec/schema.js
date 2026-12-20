// Structured engineering specification (schema "cadbook.spec/1").
// This is the contract between everything that can produce a design request (the text parser, the
// offline structured editor, an external AI's pasted answer, an AI provider) and the deterministic
// CAD builder. Internal units: mm, N, MPa, kg, degrees. Nothing here depends on the UI or on AI.
import { formatNumber } from './units.js';

export const SPEC_SCHEMA = 'cadbook.spec/1';
export const STATUS = Object.freeze({
  KNOWN: 'KNOWN',
  INFERRED: 'INFERRED',
  ASSUMED: 'ASSUMED',
  UNKNOWN: 'UNKNOWN',
});
const STATUS_ORDER = [STATUS.KNOWN, STATUS.INFERRED, STATUS.ASSUMED, STATUS.UNKNOWN];

const dim = (key, label, extra = {}) => ({
  key,
  label,
  unit: 'mm',
  required: true,
  positive: true,
  ...extra,
});

// Each part type lists the geometry fields it needs. `required: false` fields have no default and are
// simply absent when not given; required ones are reported as missing information, never invented.
export const PART_TYPES = {
  plate: {
    label: 'Flat plate',
    fields: [dim('width', 'Width'), dim('height', 'Height'), dim('thickness', 'Thickness')],
    hint: 'Width along X, height along Y, thickness along Z.',
  },
  bracket: {
    label: 'Mounting bracket (flat plate with holes)',
    fields: [
      dim('width', 'Overall width'),
      dim('height', 'Overall height'),
      dim('thickness', 'Thickness'),
    ],
    hint: 'Same geometry as a plate; the name only changes the default review checks.',
  },
  block: {
    label: 'Rectangular block',
    fields: [dim('length', 'Length'), dim('width', 'Width'), dim('height', 'Height')],
    hint: 'Length along X, width along Y, height along Z.',
  },
  shaft: {
    label: 'Solid shaft',
    fields: [dim('diameter', 'Diameter'), dim('length', 'Length')],
    hint: 'Axis along Z, base at Z = 0.',
  },
  cylinder: {
    label: 'Solid cylinder',
    fields: [dim('diameter', 'Diameter'), dim('length', 'Length')],
    hint: 'Axis along Z, base at Z = 0.',
  },
  tube: {
    label: 'Tube / cylindrical housing',
    fields: [
      dim('outer_diameter', 'Outer diameter'),
      dim('inner_diameter', 'Inner diameter'),
      dim('length', 'Length'),
    ],
    hint: 'Axis along Z, base at Z = 0.',
  },
  housing: {
    label: 'Cylindrical housing',
    fields: [
      dim('outer_diameter', 'Outer diameter'),
      dim('inner_diameter', 'Inner diameter'),
      dim('length', 'Length'),
    ],
    hint: 'Axis along Z, base at Z = 0, open at both ends unless a closed end is given.',
  },
  flange: {
    label: 'Round flange',
    fields: [
      dim('outer_diameter', 'Outer diameter'),
      dim('bore_diameter', 'Bore diameter'),
      dim('thickness', 'Thickness'),
    ],
    hint: 'Axis along Z, base at Z = 0. Bolt holes go in features.',
  },
  l_bracket: {
    label: 'L-bracket (angle)',
    fields: [
      dim('leg_a', 'Leg A (along X)'),
      dim('leg_b', 'Leg B (along Y)'),
      dim('thickness', 'Thickness'),
      dim('length', 'Length (extrusion along Z)'),
    ],
    hint: 'Profile in XY, extruded along Z. Leg A is the horizontal leg.',
  },
};
export const PART_ALIASES = {
  'mounting bracket': 'bracket',
  bracket: 'bracket',
  plate: 'plate',
  'base plate': 'plate',
  'flat bar': 'plate',
  sheet: 'plate',
  block: 'block',
  cuboid: 'block',
  box: 'block',
  shaft: 'shaft',
  axle: 'shaft',
  spindle: 'shaft',
  rod: 'shaft',
  pin: 'shaft',
  cylinder: 'cylinder',
  tube: 'tube',
  pipe: 'tube',
  sleeve: 'tube',
  housing: 'housing',
  casing: 'housing',
  flange: 'flange',
  'l bracket': 'l_bracket',
  'l-bracket': 'l_bracket',
  'angle bracket': 'l_bracket',
  'angle iron': 'l_bracket',
};

export const FEATURE_KINDS = {
  hole: { label: 'Hole', needs: ['diameter'] },
  fillet: { label: 'Fillet', needs: ['radius'] },
  chamfer: { label: 'Chamfer', needs: ['distance'] },
  counterbore: {
    label: 'Counterbore hole',
    needs: ['diameter', 'bore_diameter', 'bore_depth'],
  },
  bolt_circle: {
    label: 'Bolt circle',
    needs: ['diameter', 'quantity', 'pitch_circle_diameter'],
  },
  keyway: { label: 'Keyway', needs: ['width', 'depth', 'length'] },
};

export const LOAD_KINDS = {
  force: 'N',
  torque: 'N·mm',
  pressure: 'MPa',
  moment: 'N·mm',
  temperature_change: '°C',
  gravity: 'm/s2',
  rotation: 'rpm',
};
export const CONSTRAINT_KINDS = ['fixed', 'pinned', 'roller', 'symmetry', 'frictionless'];
export const DIRECTIONS = {
  down: [0, -1, 0],
  downward: [0, -1, 0],
  downwards: [0, -1, 0],
  up: [0, 1, 0],
  upward: [0, 1, 0],
  upwards: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  forward: [0, 0, 1],
  backward: [0, 0, -1],
  axial: [0, 0, 1],
  '+x': [1, 0, 0],
  '-x': [-1, 0, 0],
  '+y': [0, 1, 0],
  '-y': [0, -1, 0],
  '+z': [0, 0, 1],
  '-z': [0, 0, -1],
};

export function emptySpec(project = 'untitled') {
  return {
    schema: SPEC_SCHEMA,
    project,
    units: 'mm',
    part: { type: null },
    material: null,
    geometry: {},
    features: [],
    loads: [],
    constraints: [],
    requirements: {},
    analysis: [],
    drawing: {},
    notes: [],
    provenance: {},
  };
}

export const isUnknownToken = (v) =>
  typeof v === 'string' && /^\s*(unknown|n\/a|tbd|\?+)\s*$/i.test(v);

// Dot-path helpers: "geometry.width", "features[0].diameter".
const parts = (path) => path.replace(/\[(\d+)\]/g, '.$1').split('.');
export function getPath(obj, path) {
  return parts(path).reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
}
export function setPath(obj, path, value) {
  const keys = parts(path);
  let o = obj;
  keys.slice(0, -1).forEach((k, i) => {
    if (o[k] === undefined || o[k] === null) o[k] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    o = o[k];
  });
  o[keys.at(-1)] = value;
  return obj;
}

export function mark(spec, path, status, source, evidence) {
  if (!STATUS_ORDER.includes(status)) throw new Error(`Unknown status ${status}`);
  spec.provenance[path] = {
    status,
    source: source ?? 'user',
    ...(evidence ? { evidence } : {}),
  };
  return spec;
}

// Sets a value and records where it came from in one step, so the two cannot drift apart.
export function put(spec, path, value, status, source, evidence) {
  setPath(spec, path, value);
  return mark(spec, path, status, source, evidence);
}

// Accepts the JSON an external AI (or a person) wrote. Unknown tokens become provenance UNKNOWN, field
// aliases from the specification document ("youngs_modulus", "thickness") are kept as written.
export function normaliseSpec(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('The specification must be a JSON object');
  const spec = { ...emptySpec(String(raw.project ?? 'untitled')), ...structuredClone(raw) };
  spec.schema = SPEC_SCHEMA;
  spec.units = spec.units ?? 'mm';
  spec.provenance = { ...(raw.provenance ?? {}) };
  spec.features = Array.isArray(spec.features) ? spec.features : [];
  spec.loads = Array.isArray(spec.loads) ? spec.loads : [];
  spec.constraints = Array.isArray(spec.constraints) ? spec.constraints : [];
  spec.notes = Array.isArray(spec.notes) ? spec.notes : spec.notes ? [String(spec.notes)] : [];
  spec.analysis = Array.isArray(spec.analysis)
    ? spec.analysis
    : spec.analysis
      ? [spec.analysis]
      : [];
  if (typeof spec.part === 'string') spec.part = { type: spec.part };
  spec.part = spec.part ?? { type: null };
  if (spec.part.type) spec.part.type = canonicalPartType(spec.part.type) ?? spec.part.type;

  const scrub = (node, path) => {
    if (Array.isArray(node)) return node.forEach((v, i) => visit(node, i, `${path}[${i}]`));
    if (node && typeof node === 'object')
      for (const k of Object.keys(node))
        if (path !== 'provenance') visit(node, k, path ? `${path}.${k}` : k);
  };
  const visit = (holder, key, path) => {
    const v = holder[key];
    if (isUnknownToken(v)) {
      delete holder[key];
      spec.provenance[path] = { status: STATUS.UNKNOWN, source: 'import' };
    } else {
      if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) holder[key] = Number(v);
      scrub(holder[key], path);
    }
  };
  scrub(spec, '');
  // Anything provided without a record counts as KNOWN: it was written down by the author.
  const record = (obj, prefix) => {
    for (const [k, v] of Object.entries(obj ?? {})) {
      if (v === undefined) continue;
      const p = `${prefix}.${k}`;
      if (!spec.provenance[p]) spec.provenance[p] = { status: STATUS.KNOWN, source: 'import' };
    }
  };
  record(spec.geometry, 'geometry');
  spec.features.forEach((f, i) => record(f, `features[${i}]`));
  spec.loads.forEach((f, i) => record(f, `loads[${i}]`));
  return spec;
}

export function canonicalPartType(text) {
  const k = String(text).toLowerCase().replace(/[_]+/g, ' ').trim();
  if (Object.hasOwn(PART_TYPES, k.replace(/ /g, '_'))) return k.replace(/ /g, '_');
  return PART_ALIASES[k] ?? null;
}

const dimensionFields = (spec) => PART_TYPES[spec.part?.type]?.fields ?? [];

// What the specification still lacks. Each entry says what is needed and why, so the editor can ask
// the user instead of guessing. Required geometry only; optional loads and materials are warnings.
export function missingInformation(spec) {
  const out = [];
  const type = spec.part?.type;
  if (!type) {
    out.push({
      path: 'part.type',
      label: 'Part type',
      reason: `Say what the part is (${Object.keys(PART_TYPES).join(', ')})`,
      severity: 'blocking',
    });
    return out;
  }
  if (!PART_TYPES[type]) {
    out.push({
      path: 'part.type',
      label: 'Part type',
      reason: `"${type}" is not a part type this version can build`,
      severity: 'blocking',
    });
    return out;
  }
  for (const f of dimensionFields(spec)) {
    const v = spec.geometry?.[f.key];
    if (!(Number.isFinite(v) && v > 0))
      out.push({
        path: `geometry.${f.key}`,
        label: f.label,
        reason: `${f.label} (${f.unit}) was not given`,
        severity: 'blocking',
      });
  }
  spec.features.forEach((feat, i) => {
    const needs = FEATURE_KINDS[feat.type]?.needs ?? [];
    for (const n of needs)
      if (!(Number.isFinite(feat[n]) && feat[n] > 0))
        out.push({
          path: `features[${i}].${n}`,
          label: `${FEATURE_KINDS[feat.type].label} ${n.replace(/_/g, ' ')}`,
          reason: `The ${feat.type} needs ${n.replace(/_/g, ' ')}`,
          severity: 'blocking',
        });
    if (feat.type === 'hole') {
      const placed =
        Boolean(feat.positions || feat.pattern) ||
        (feat.quantity ?? 1) === 1 ||
        feat.spacing !== undefined;
      if (!placed)
        out.push({
          path: `features[${i}].spacing`,
          label: 'Hole positions',
          reason: `${feat.quantity} holes were requested but not where they go: give a spacing, explicit positions or a bolt circle`,
          severity: 'blocking',
        });
    }
  });
  if (!spec.material)
    out.push({
      path: 'material',
      label: 'Material',
      reason: 'No material was given; analysis cannot run without one',
      severity: 'analysis',
    });
  if (
    spec.analysis.length ||
    spec.loads.length ||
    spec.requirements?.minimum_factor_of_safety
  ) {
    if (!spec.loads.length)
      out.push({
        path: 'loads',
        label: 'Loads',
        reason: 'An analysis was requested but no load was given',
        severity: 'analysis',
      });
    if (!spec.constraints.length)
      out.push({
        path: 'constraints',
        label: 'Supports',
        reason: 'No supports were given, so the part is not restrained',
        severity: 'analysis',
      });
  }
  for (const [path, rec] of Object.entries(spec.provenance ?? {}))
    if (rec.status === STATUS.UNKNOWN && !out.some((m) => m.path === path))
      out.push({
        path,
        label: path,
        reason: 'Marked UNKNOWN in the source text',
        severity: path.startsWith('geometry') ? 'blocking' : 'info',
      });
  return out;
}

// Structural validation: types, ranges and physical consistency. Does not need the CAD kernel.
export function validateSpec(spec) {
  const errors = [];
  const warnings = [];
  const e = (path, message) => errors.push({ path, message });
  const w = (path, message) => warnings.push({ path, message });
  if (spec.schema !== SPEC_SCHEMA) e('schema', `Expected schema ${SPEC_SCHEMA}`);
  if (spec.units !== 'mm')
    e(
      'units',
      'Only millimetres are supported as the specification unit; convert before import',
    );
  const type = spec.part?.type;
  if (type && !PART_TYPES[type]) e('part.type', `Unknown part type "${type}"`);
  for (const f of dimensionFields(spec)) {
    const v = spec.geometry?.[f.key];
    if (v === undefined) continue;
    if (!Number.isFinite(v)) e(`geometry.${f.key}`, `${f.label} must be a number`);
    else if (v <= 0) e(`geometry.${f.key}`, `${f.label} must be greater than zero`);
    else if (v > 1e6) e(`geometry.${f.key}`, `${f.label} of ${v} mm is out of range`);
  }
  const g = spec.geometry ?? {};
  if (g.outer_diameter && g.inner_diameter && g.inner_diameter >= g.outer_diameter)
    e('geometry.inner_diameter', 'Inner diameter must be smaller than outer diameter');
  if (g.outer_diameter && g.bore_diameter && g.bore_diameter >= g.outer_diameter)
    e('geometry.bore_diameter', 'Bore must be smaller than the outer diameter');
  if (g.leg_a && g.leg_b && g.thickness && (g.thickness >= g.leg_a || g.thickness >= g.leg_b))
    e('geometry.thickness', 'Thickness must be smaller than both legs');
  if (g.width && g.height && g.thickness && g.thickness > Math.min(g.width, g.height))
    w(
      'geometry.thickness',
      'Thickness exceeds the smaller plan dimension: this is a block, not a plate',
    );
  if (type === 'shaft' && g.diameter && g.length && g.length < g.diameter)
    w(
      'geometry.length',
      'The shaft is shorter than its diameter; beam formulas will not be valid',
    );

  spec.features.forEach((feat, i) => {
    const p = `features[${i}]`;
    if (!FEATURE_KINDS[feat.type]) return e(`${p}.type`, `Unknown feature type "${feat.type}"`);
    for (const k of [
      'diameter',
      'radius',
      'distance',
      'bore_diameter',
      'bore_depth',
      'pitch_circle_diameter',
      'depth',
      'spacing',
      'width',
    ])
      if (feat[k] !== undefined && !(Number.isFinite(feat[k]) && feat[k] > 0))
        e(`${p}.${k}`, `${k.replace(/_/g, ' ')} must be a positive number`);
    if (
      feat.quantity !== undefined &&
      !(Number.isInteger(feat.quantity) && feat.quantity >= 1 && feat.quantity <= 500)
    )
      e(`${p}.quantity`, 'quantity must be a whole number from 1 to 500');
    if (feat.type === 'hole' && Number.isFinite(feat.diameter)) {
      const limit = Math.min(
        ...['width', 'height', 'thickness', 'diameter', 'outer_diameter', 'length']
          .map((k) => g[k])
          .filter(Number.isFinite),
      );
      if (feat.diameter >= limit && Number.isFinite(limit))
        w(
          `${p}.diameter`,
          `A ${feat.diameter} mm hole is as large as the smallest part dimension (${limit} mm)`,
        );
    }
    if (
      feat.type === 'fillet' &&
      Number.isFinite(feat.radius) &&
      g.thickness &&
      feat.radius > g.thickness * 5
    )
      w(
        `${p}.radius`,
        'This fillet radius is much larger than the thickness; the kernel may refuse it',
      );
  });
  spec.loads.forEach((l, i) => {
    const p = `loads[${i}]`;
    if (!Object.hasOwn(LOAD_KINDS, l.type))
      return e(`${p}.type`, `Unknown load type "${l.type}"`);
    if (!Number.isFinite(l.value)) e(`${p}.value`, 'A load needs a numeric value');
    if (l.type === 'force' && Number.isFinite(l.value) && l.value <= 0)
      e(`${p}.value`, 'Force magnitude must be positive; use direction for the sense');
    if (l.direction !== undefined && !directionVector(l.direction))
      e(`${p}.direction`, `Direction "${JSON.stringify(l.direction)}" is not understood`);
  });
  spec.constraints.forEach((c, i) => {
    if (!CONSTRAINT_KINDS.includes(c.type))
      e(`constraints[${i}].type`, `Unknown constraint type "${c.type}"`);
  });
  const fos = spec.requirements?.minimum_factor_of_safety;
  if (fos !== undefined && !(Number.isFinite(fos) && fos >= 1))
    e(
      'requirements.minimum_factor_of_safety',
      'Factor of safety must be a number of at least 1',
    );
  if (spec.material) {
    for (const k of ['youngs_modulus', 'yield_strength', 'density'])
      if (spec.material[k] !== undefined && !(spec.material[k] > 0))
        e(`material.${k}`, `${k} must be positive`);
    if (spec.material.nominal)
      w('material', 'Material values are nominal handbook numbers, not certified data');
  }
  return { errors, warnings, ok: errors.length === 0 };
}

export function directionVector(d) {
  if (Array.isArray(d) && d.length === 3 && d.every(Number.isFinite)) {
    const n = Math.hypot(...d);
    return n > 0 ? d.map((x) => x / n) : null;
  }
  if (typeof d === 'string') {
    const v = DIRECTIONS[d.trim().toLowerCase()];
    return v ? [...v] : null;
  }
  return null;
}

// Groups every provenance record under KNOWN / INFERRED / ASSUMED / UNKNOWN with a readable line each.
export function assumptionsPanel(spec) {
  const groups = { KNOWN: [], INFERRED: [], ASSUMED: [], UNKNOWN: [] };
  const seen = new Set();
  const add = (path, rec) => {
    seen.add(path);
    const value = getPath(spec, path);
    const text =
      value === undefined
        ? ''
        : ` = ${typeof value === 'object' ? JSON.stringify(value) : formatNumber(value)}`;
    groups[rec.status].push({
      path,
      text: `${pretty(path)}${text}`,
      source: rec.source,
      evidence: rec.evidence ?? null,
    });
  };
  for (const [path, rec] of Object.entries(spec.provenance ?? {})) add(path, rec);
  for (const m of missingInformation(spec))
    if (!seen.has(m.path))
      groups.UNKNOWN.push({
        path: m.path,
        text: `${m.label}: ${m.reason}`,
        source: 'validation',
        evidence: null,
      });
  return groups;
}

export const pretty = (path) =>
  path
    .replace(/\[(\d+)\]/g, ' $1 ')
    .replace(/\./g, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// A stable signature (keys sorted at every depth, provenance ignored) used by the version history to
// detect "the specification really changed".
const stable = (v) =>
  Array.isArray(v)
    ? v.map(stable)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, stable(v[k])]),
        )
      : v;
export const specKey = (spec) => JSON.stringify(stable({ ...spec, provenance: undefined }));
