// Kernel session for AutoDraw: runs CAD programs, keeps the resulting parts, and produces the data for
// drawing sheets (projected views, features, per-part properties). Extends the shared Session without
// changing it. Environment-neutral, so it runs in the AutoDraw worker and in Node tests.
import * as R from 'replicad';
import { Session } from './kernel.js';
import { runScript } from './script.js';

const AXES = ['x', 'y', 'z'];
// replicad names its cameras from the object's point of view: its 'bottom' camera is the standard top
// view (looking down, +Y up the page) and its 'left' camera is the standard right-side view (looking
// from +X, +Y to the right). Checked against an asymmetric part in test/autokernel.test.js.
const VIEWS = { front: 'front', top: 'bottom', right: 'left' };
const lineLength = (pl) =>
  pl.reduce(
    (sum, p, i) => (i ? sum + Math.hypot(p[0] - pl[i - 1][0], p[1] - pl[i - 1][1]) : 0),
    0,
  );
const MAX_POLYLINES = 14000;
const round = (v, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

function samplePolyline(edge) {
  const type = edge.geomType;
  const pt = (v) => [v.x, v.y];
  if (type === 'LINE') return [pt(edge.startPoint), pt(edge.endPoint)];
  const n = type === 'CIRCLE' ? 48 : 40;
  const points = [];
  for (let i = 0; i <= n; i++) points.push(pt(edge.pointAt(i / n)));
  return points;
}

export class AutoSession extends Session {
  constructor() {
    super();
    this.meta = new Map();
    this.design = null;
  }

  reset() {
    for (const id of [...this.bodies.keys()]) this.dispose(id);
    this.meta.clear();
    this.design = null;
  }

  // Runs a CAD program and replaces the current design with its result.
  runScript(code) {
    const result = runScript(R, code);
    this.reset();
    const parts = result.parts.map((part) => {
      const summary = this.add({ kind: 'brep', name: part.name, shape: part.shape });
      this.meta.set(summary.id, {
        qty: part.qty,
        material: part.material,
        hidden: part.hidden,
      });
      const volume = R.measureShapeVolumeProperties(part.shape).volume;
      const bounds = part.shape.boundingBox.bounds;
      return {
        ...summary,
        qty: part.qty,
        material: part.material,
        hidden: part.hidden,
        volume: round(volume, 3),
        bounds,
      };
    });
    const lo = [0, 1, 2].map((i) => Math.min(...parts.map((p) => p.bounds[0][i])));
    const hi = [0, 1, 2].map((i) => Math.max(...parts.map((p) => p.bounds[1][i])));
    this.design = { title: result.title, material: result.material, notes: result.notes };
    return {
      ...this.design,
      parts,
      bounds: [lo, hi],
      volume: round(
        parts.reduce((s, p) => s + p.volume * 1, 0),
        3,
      ),
    };
  }

  // Projected view of all parts as 2D polylines in model units, with the view's horizontal axis to the
  // right and its vertical axis up. front: (x, z); top: (x, y); right: (y, z).
  views(ids) {
    const shapes = (ids ?? [...this.bodies.keys()]).map((id) => this.get(id).shape);
    if (!shapes.length) throw new Error('There is nothing to draw yet');
    const whole =
      shapes.length === 1 ? shapes[0] : R.makeCompound(shapes.map((s) => s.clone())); // makeCompound consumes what it is given
    const [lo, hi] = whole.boundingBox.bounds;
    const tiny = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 1e-6; // degenerate edges
    const out = {};
    for (const [name, plane] of Object.entries(VIEWS)) {
      const { visible, hidden } = R.makeProjectedEdges(whole, R.lookFromPlane(plane));
      const lines = (edges) =>
        edges
          .map((e) => {
            try {
              const pl = samplePolyline(e);
              return lineLength(pl) < tiny ? null : pl;
            } catch {
              return null;
            }
          })
          .filter((p) => p && p.length > 1);
      let v = lines(visible);
      let h = lines(hidden);
      let trimmed = false;
      if (v.length + h.length > MAX_POLYLINES) {
        h = h.slice(0, Math.max(0, MAX_POLYLINES - v.length));
        v = v.slice(0, MAX_POLYLINES);
        trimmed = true;
      }
      out[name] = { visible: v, hidden: h, trimmed };
    }
    return out;
  }

  // Full cylindrical faces, as holes (concave) or bosses/shafts (convex), with their size and position.
  features(ids) {
    const found = [];
    for (const id of ids ?? [...this.bodies.keys()]) {
      const body = this.get(id);
      const bb = body.shape.boundingBox.bounds;
      const planar = [];
      this.faces(body).forEach((face, i) => {
        if (face.geomType !== 'PLANE') return;
        try {
          const info = this.describeFace(face, i);
          if (info.normal) planar.push(info);
        } catch {
          /* skip faces that cannot be described */
        }
      });
      this.faces(body).forEach((face, i) => {
        if (found.length > 600 || face.geomType !== 'CYLINDRE') return;
        let info;
        try {
          info = this.describeFace(face, i);
        } catch {
          return;
        }
        if (!info.radius || !info.axis) return;
        const k = info.axis.map(Math.abs).indexOf(Math.max(...info.axis.map(Math.abs)));
        if (Math.abs(info.axis[k]) < 0.999) return; // only features along X, Y or Z
        const fb = face.boundingBox.bounds;
        const length = fb[1][k] - fb[0][k];
        if (!(length > 1e-6) || info.area / (2 * Math.PI * info.radius * length) < 0.9) return; // partial: a fillet or arc
        let kind = 'boss';
        try {
          const p = face.pointOnSurface(0.5, 0.5);
          const n = face.normalAt(p);
          const radial = [p.x - info.center[0], p.y - info.center[1], p.z - info.center[2]];
          radial[k] = 0;
          if (n.x * radial[0] + n.y * radial[1] + n.z * radial[2] < 0) kind = 'hole';
        } catch {
          /* keep boss */
        }
        // A blind hole ends in a flat bottom: a planar face across the axis whose area is that of the bore.
        const bore = Math.PI * info.radius ** 2;
        const bottom =
          kind === 'hole' &&
          planar.some((pf) => {
            if (
              Math.abs(Math.abs(pf.normal[k]) - 1) > 1e-6 ||
              Math.abs(pf.area - bore) > 0.04 * bore
            )
              return false;
            const along = pf.center[k];
            const onEnd =
              Math.abs(along - fb[0][k]) < 1e-3 + length * 1e-3 ||
              Math.abs(along - fb[1][k]) < 1e-3 + length * 1e-3;
            return (
              onEnd &&
              [0, 1, 2].every(
                (j) =>
                  j === k ||
                  Math.abs(pf.center[j] - info.center[j]) < 0.05 * info.radius + 1e-3,
              )
            );
          });
        found.push({
          kind,
          diameter: round(info.radius * 2),
          axis: AXES[k],
          at: info.center.map((v) => round(v, 3)),
          length: round(length),
          through: kind === 'hole' ? !bottom : false,
          part: body.name,
        });
      });
    }
    return found;
  }

  // Everything the drawing sheet needs, in one call.
  sheetData(ids) {
    const parts = (ids ?? [...this.bodies.keys()]).map((id) => ({
      id,
      ...this.meta.get(id),
      name: this.get(id).name,
      volume: round(R.measureShapeVolumeProperties(this.get(id).shape).volume, 3),
      bounds: this.get(id).shape.boundingBox.bounds,
    }));
    const lo = [0, 1, 2].map((i) => Math.min(...parts.map((p) => p.bounds[0][i])));
    const hi = [0, 1, 2].map((i) => Math.max(...parts.map((p) => p.bounds[1][i])));
    return {
      ...this.design,
      bounds: [lo, hi],
      parts,
      views: this.views(ids),
      features: this.features(ids),
    };
  }
}
