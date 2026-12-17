// Small 2D and 3D vector helpers on plain arrays. Pure functions.
export const add = (a, b) => a.map((v, i) => v + b[i]);
export const sub = (a, b) => a.map((v, i) => v - b[i]);
export const mul = (a, s) => a.map((v) => v * s);
export const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
export const len = (a) => Math.hypot(...a);
export const dist = (a, b) => len(sub(a, b));
export const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
export const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const cross2 = (a, b) => a[0] * b[1] - a[1] * b[0];
export function unit(a) {
  const l = len(a);
  if (!(l > 1e-12)) throw new Error('Cannot normalise a zero-length vector');
  return a.map((v) => v / l);
}
export const rad = (deg) => (deg * Math.PI) / 180;
export const deg = (r) => (r * 180) / Math.PI;
