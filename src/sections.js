// Cross-section properties about the centroid. Units: mm.
const { PI, sqrt, max } = Math;

// Polygonal sections are unions of non-overlapping rectangles [x, y, width, height].
export const SHAPES = {
  rectangle: { defaults: { b: 20, h: 40 }, rects: ({ b, h }) => [[0, 0, b, h]] },
  box: {
    defaults: { b: 60, h: 80, t: 4 },
    rects: ({ b, h, t }) => [
      [0, 0, b, t],
      [0, h - t, b, t],
      [0, t, t, h - 2 * t],
      [b - t, t, t, h - 2 * t],
    ],
  },
  iBeam: {
    defaults: { b: 100, h: 200, tf: 8.5, tw: 5.6 },
    rects: ({ b, h, tf, tw }) => [
      [0, 0, b, tf],
      [0, h - tf, b, tf],
      [(b - tw) / 2, tf, tw, h - 2 * tf],
    ],
  },
  channel: {
    defaults: { b: 75, h: 150, tf: 10, tw: 5.5 },
    rects: ({ b, h, tf, tw }) => [
      [0, 0, b, tf],
      [0, h - tf, b, tf],
      [0, tf, tw, h - 2 * tf],
    ],
  },
  tee: {
    defaults: { b: 100, h: 100, tf: 10, tw: 8 },
    rects: ({ b, h, tf, tw }) => [
      [0, h - tf, b, tf],
      [(b - tw) / 2, 0, tw, h - tf],
    ],
  },
  angle: {
    defaults: { b: 60, h: 90, t: 8 },
    rects: ({ b, h, t }) => [
      [0, 0, b, t],
      [0, t, t, h - t],
    ],
  },
  circle: { defaults: { d: 40 }, round: ({ d }) => [d, 0] },
  tube: { defaults: { d: 60, t: 5 }, round: ({ d, t }) => [d, d - 2 * t] },
};

function fromRects(rects) {
  const area = rects.reduce((sum, [, , w, h]) => sum + w * h, 0);
  const cx = rects.reduce((sum, [x, , w, h]) => sum + w * h * (x + w / 2), 0) / area;
  const cy = rects.reduce((sum, [, y, w, h]) => sum + w * h * (y + h / 2), 0) / area;
  let Ix = 0;
  let Iy = 0;
  let Ixy = 0;
  let fibreX = 0;
  let fibreY = 0;
  for (const [x, y, w, h] of rects) {
    const dx = x + w / 2 - cx;
    const dy = y + h / 2 - cy;
    Ix += (w * h ** 3) / 12 + w * h * dy ** 2;
    Iy += (h * w ** 3) / 12 + w * h * dx ** 2;
    Ixy += w * h * dx * dy;
    fibreX = max(fibreX, Math.abs(x - cx), Math.abs(x + w - cx));
    fibreY = max(fibreY, Math.abs(y - cy), Math.abs(y + h - cy));
  }
  return { area, cx, cy, Ix, Iy, Ixy, fibreX, fibreY };
}

function fromRound([outer, inner]) {
  const I = (PI * (outer ** 4 - inner ** 4)) / 64;
  const area = (PI * (outer ** 2 - inner ** 2)) / 4;
  const half = outer / 2;
  return { area, cx: half, cy: half, Ix: I, Iy: I, Ixy: 0, fibreX: half, fibreY: half };
}

export function sectionProperties(shape, dimensions = {}) {
  if (!Object.hasOwn(SHAPES, shape)) throw new Error(`unknown section: ${shape}`);
  const { defaults, rects, round } = SHAPES[shape];
  const d = { ...defaults, ...dimensions };
  for (const [key, value] of Object.entries(d)) {
    if (!Object.hasOwn(defaults, key)) throw new Error(`unknown dimension: ${key}`);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${key} must be positive`);
  }
  const thin =
    (d.tf && 2 * d.tf >= d.h) ||
    (d.tw && d.tw >= d.b) ||
    (shape === 'box' && 2 * d.t >= Math.min(d.b, d.h)) ||
    (shape === 'angle' && d.t >= Math.min(d.b, d.h)) ||
    (shape === 'tube' && 2 * d.t >= d.d);
  if (thin) throw new Error('wall or flange is too thick for the section');
  const p = round ? fromRound(round(d)) : fromRects(rects(d));
  return {
    shape,
    dimensions: d,
    ...p,
    Zx: p.Ix / p.fibreY,
    Zy: p.Iy / p.fibreX,
    rx: sqrt(p.Ix / p.area),
    ry: sqrt(p.Iy / p.area),
  };
}
