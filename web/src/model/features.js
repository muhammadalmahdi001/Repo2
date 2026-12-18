// Feature catalogue: what each feature needs. The editor builds its forms from this, and
// validateFeature() checks a feature before it is sent to the kernel. Pure, no OpenCASCADE.
import { newSketch } from './sketch.js';

const MODE = { key: 'mode', label: 'Combine', type: 'select', options: [['join', 'Add to solid'], ['cut', 'Cut from solid'], ['new', 'New body'], ['intersect', 'Keep common part']], default: 'join' };

export const FEATURE_TYPES = {
  sketch: { label: 'Sketch', group: 'sketch', params: [{ key: 'plane', label: 'Plane', type: 'plane', default: 'XY' }, { key: 'offset', label: 'Offset (mm)', type: 'number', default: 0 }] },
  primitive: {
    label: 'Box / cylinder / sphere',
    group: 'base',
    params: [
      { key: 'kind', label: 'Shape', type: 'select', options: [['box', 'Box'], ['cylinder', 'Cylinder'], ['sphere', 'Sphere']], default: 'box' },
      { key: 'length', label: 'Length (mm)', type: 'number', default: 50, positive: true, showIf: { kind: 'box' } },
      { key: 'width', label: 'Width (mm)', type: 'number', default: 30, positive: true, showIf: { kind: 'box' } },
      { key: 'height', label: 'Height (mm)', type: 'number', default: 20, positive: true, showIf: { kind: ['box', 'cylinder'] } },
      { key: 'radius', label: 'Radius (mm)', type: 'number', default: 10, positive: true, showIf: { kind: ['cylinder', 'sphere'] } },
      { key: 'position', label: 'Base centre (x, y, z)', type: 'vector', default: [0, 0, 0] },
      { ...MODE, default: 'new' },
    ],
  },
  extrude: {
    label: 'Extrude',
    group: 'sketch',
    params: [
      { key: 'sketch', label: 'Sketch', type: 'sketch' },
      { key: 'distance', label: 'Distance (mm)', type: 'number', default: 10, positive: true },
      { key: 'symmetric', label: 'Both sides (midplane)', type: 'bool', default: false },
      { key: 'reverse', label: 'Reverse direction', type: 'bool', default: false },
      { key: 'through', label: 'Through all', type: 'bool', default: false },
      MODE,
    ],
  },
  revolve: {
    label: 'Revolve',
    group: 'sketch',
    params: [
      { key: 'sketch', label: 'Sketch', type: 'sketch' },
      { key: 'axis', label: 'Axis', type: 'axis', default: 'Y' },
      { key: 'angle', label: 'Angle (deg)', type: 'number', default: 360, positive: true },
      MODE,
    ],
  },
  sweep: {
    label: 'Sweep',
    group: 'sketch',
    params: [{ key: 'profile', label: 'Profile sketch', type: 'sketch' }, { key: 'path', label: 'Path sketch', type: 'sketch' }, MODE],
  },
  loft: {
    label: 'Loft',
    group: 'sketch',
    params: [{ key: 'sketches', label: 'Profiles, in order', type: 'sketches' }, { key: 'ruled', label: 'Straight sections (ruled)', type: 'bool', default: false }, MODE],
  },
  hole: {
    label: 'Hole',
    group: 'dress',
    params: [
      { key: 'face', label: 'Face', type: 'face' },
      { key: 'style', label: 'Style', type: 'select', options: [['simple', 'Simple'], ['counterbore', 'Counterbore'], ['countersink', 'Countersink']], default: 'simple' },
      { key: 'diameter', label: 'Diameter (mm)', type: 'number', default: 6, positive: true },
      { key: 'through', label: 'Through all', type: 'bool', default: true },
      { key: 'depth', label: 'Depth (mm)', type: 'number', default: 10, positive: true, showIf: { through: false } },
      { key: 'boreDiameter', label: 'Counterbore diameter', type: 'number', default: 10, positive: true, showIf: { style: 'counterbore' } },
      { key: 'boreDepth', label: 'Counterbore depth', type: 'number', default: 3, positive: true, showIf: { style: 'counterbore' } },
      { key: 'sinkDiameter', label: 'Countersink diameter', type: 'number', default: 12, positive: true, showIf: { style: 'countersink' } },
      { key: 'sinkAngle', label: 'Countersink angle (deg)', type: 'number', default: 90, positive: true, showIf: { style: 'countersink' } },
      { key: 'u', label: 'Position u (mm)', type: 'number', default: 0 },
      { key: 'v', label: 'Position v (mm)', type: 'number', default: 0 },
    ],
  },
  fillet: { label: 'Fillet', group: 'dress', params: [{ key: 'edges', label: 'Edges', type: 'edges' }, { key: 'radius', label: 'Radius (mm)', type: 'number', default: 2, positive: true }] },
  chamfer: { label: 'Chamfer', group: 'dress', params: [{ key: 'edges', label: 'Edges', type: 'edges' }, { key: 'distance', label: 'Distance (mm)', type: 'number', default: 2, positive: true }] },
  shell: { label: 'Shell', group: 'dress', params: [{ key: 'faces', label: 'Faces to open', type: 'faces' }, { key: 'thickness', label: 'Wall thickness (mm)', type: 'number', default: 2, positive: true }] },
  linearPattern: {
    label: 'Linear pattern',
    group: 'pattern',
    params: [
      { key: 'source', label: 'Repeat feature', type: 'feature' },
      { key: 'count', label: 'Copies (including original)', type: 'number', default: 3, integer: true, min: 2 },
      { key: 'spacing', label: 'Spacing (mm)', type: 'number', default: 20, positive: true },
      { key: 'direction', label: 'Direction (x, y, z)', type: 'vector', default: [1, 0, 0] },
    ],
  },
  circularPattern: {
    label: 'Circular pattern',
    group: 'pattern',
    params: [
      { key: 'source', label: 'Repeat feature', type: 'feature' },
      { key: 'count', label: 'Copies (including original)', type: 'number', default: 6, integer: true, min: 2 },
      { key: 'angle', label: 'Total angle (deg)', type: 'number', default: 360, positive: true },
      { key: 'axis', label: 'Axis', type: 'axisline', default: { origin: [0, 0, 0], direction: [0, 0, 1] } },
    ],
  },
  mirror: {
    label: 'Mirror',
    group: 'pattern',
    params: [
      { key: 'source', label: 'Mirror', type: 'feature', allowBody: true, default: 'body' },
      { key: 'plane', label: 'Mirror plane', type: 'select', options: [['YZ', 'YZ (left/right)'], ['XZ', 'XZ (front/back)'], ['XY', 'XY (top/bottom)']], default: 'YZ' },
      { key: 'offset', label: 'Plane offset (mm)', type: 'number', default: 0 },
    ],
  },
  boolean: {
    label: 'Boolean',
    group: 'pattern',
    params: [
      { key: 'a', label: 'Body A (kept)', type: 'body' },
      { key: 'b', label: 'Body B (used up)', type: 'body' },
      { key: 'op', label: 'Operation', type: 'select', options: [['union', 'Union'], ['cut', 'A minus B'], ['intersect', 'Common part']], default: 'union' },
    ],
  },
};

export function newFeature(type, id, name, overrides = {}) {
  const def = FEATURE_TYPES[type];
  if (!def) throw new Error(`Unknown feature type ${type}`);
  const params = {};
  for (const p of def.params) if (p.default !== undefined) params[p.key] = JSON.parse(JSON.stringify(p.default));
  if (type === 'sketch') params.sketch = newSketch();
  return { id, type, name: name ?? def.label, suppressed: false, params: { ...params, ...overrides } };
}

export const paramVisible = (p, params) => {
  if (!p.showIf) return true;
  return Object.entries(p.showIf).every(([k, v]) => (Array.isArray(v) ? v.includes(params[k]) : params[k] === v));
};

export const visible = paramVisible;

// Returns a list of problems (strings) found without building anything.
export function validateFeature(f, model) {
  const def = FEATURE_TYPES[f.type];
  if (!def) return [`Unknown feature type ${f.type}`];
  const problems = [];
  const index = model.features.findIndex((x) => x.id === f.id);
  const earlier = model.features.slice(0, index < 0 ? model.features.length : index);
  for (const p of def.params) {
    if (!paramVisible(p, f.params)) continue;
    const v = f.params[p.key];
    if (p.type === 'number') {
      if (!Number.isFinite(v)) problems.push(`${p.label}: enter a number`);
      else if (p.positive && !(v > 0)) problems.push(`${p.label}: must be greater than zero`);
      else if (p.integer && !Number.isInteger(v)) problems.push(`${p.label}: must be a whole number`);
      else if (p.min !== undefined && v < p.min) problems.push(`${p.label}: must be at least ${p.min}`);
    } else if (p.type === 'sketch') {
      if (!earlier.some((x) => x.id === v && x.type === 'sketch')) problems.push(`${p.label}: choose an earlier sketch`);
    } else if (p.type === 'sketches') {
      if (!Array.isArray(v) || v.length < 2) problems.push(`${p.label}: choose at least two sketches`);
      else if (v.some((id) => !earlier.some((x) => x.id === id && x.type === 'sketch'))) problems.push(`${p.label}: a chosen sketch is missing or later in the tree`);
    } else if (p.type === 'feature') {
      if (!(p.allowBody && (v === 'body' || v === undefined)) && !earlier.some((x) => x.id === v)) problems.push(`${p.label}: choose an earlier feature`);
    } else if (p.type === 'edges' || p.type === 'faces') {
      if (!Array.isArray(v) || !v.length) problems.push(`${p.label}: pick at least one in the 3D view`);
    } else if (p.type === 'face') {
      if (!v?.point || !v?.normal) problems.push(`${p.label}: pick a face in the 3D view`);
    } else if (p.type === 'vector') {
      if (!Array.isArray(v) || v.length !== 3 || v.some((n) => !Number.isFinite(n))) problems.push(`${p.label}: enter three numbers`);
    }
  }
  return problems;
}
