export const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

// Pure helpers shared by the viewer and the workspace.
// Ranges are sorted by start; returns the range that contains `at`, or -1.
export function rangeIndex(ranges, at) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid];
    if (at < r.start) hi = mid - 1;
    else if (at >= r.start + r.count) lo = mid + 1;
    else return mid;
  }
  return -1;
}

// Face groups are in index-buffer units (3 per triangle); edge groups are in line-vertex units.
export const faceOfTriangle = (faceRanges, triangle) => rangeIndex(faceRanges, triangle * 3);
export const edgeOfVertex = (edgeRanges, vertex) => rangeIndex(edgeRanges, vertex);

// Kernel convention: the +normal side of the plane is removed.
export function sectionPlane({ axis = 'x', offset = 0, flip = false }) {
  const base = AXES[axis];
  if (!base) throw new Error(`Unknown axis ${axis}`);
  return { origin: base.map((v) => v * offset), normal: base.map((v) => (flip ? 0 - v : v)) };
}

// three.js clips where the signed distance is negative, so the normal is negated.
export function threePlane({ origin, normal }) {
  return { normal: normal.map((v) => 0 - v), constant: normal[0] * origin[0] + normal[1] * origin[1] + normal[2] * origin[2] };
}

export function pointDistance(a, b) {
  const delta = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  return { distance: Math.hypot(...delta), delta };
}

export function unionBounds(list) {
  const out = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const b of list)
    for (let k = 0; k < 3; k++) {
      out[0][k] = Math.min(out[0][k], b[0][k]);
      out[1][k] = Math.max(out[1][k], b[1][k]);
    }
  return out[0][0] === Infinity ? null : out;
}

export function fmt(value, digits = 3) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-';
  const abs = Math.abs(value);
  if (abs < 1e-9) return '0'; // numerical noise such as 1e-16 is shown as zero
  if (abs >= 1e7 || abs < 1e-3) return value.toExponential(digits - 1);
  return Number(value.toFixed(digits)).toLocaleString('en-US', { maximumFractionDigits: digits });
}

// g/cm3 and mm3 -> grams
export const massGrams = (volumeMm3, densityGcm3) => (volumeMm3 / 1000) * densityGcm3;
