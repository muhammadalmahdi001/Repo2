// Deterministic builder: engineering specification -> parametric feature list for the CAD kernel.
// No AI and no network. The output is the same feature model the workspace edits (sketch, extrude,
// hole, pattern, fillet ...), so every parameter stays editable. Each feature records which
// specification field it came from (`from`), so a change in the spec maps to a change in the model.
import {
  addConstraint,
  addRectangle,
  addLine,
  addPoint,
  newSketch,
} from '../../web/src/model/sketch.js';
import { PART_TYPES, missingInformation, validateSpec } from './schema.js';

class Builder {
  constructor(spec) {
    this.spec = spec;
    this.features = [];
    this.counter = 0;
    this.notes = [];
    this.unsupported = [];
  }

  add(type, name, params, from) {
    this.counter += 1;
    const f = { id: `f${this.counter}`, type, name: `${name}`, suppressed: false, params };
    if (from) f.from = from;
    this.features.push(f);
    return f;
  }
}

function rectangleSketch(w, h) {
  const sk = newSketch();
  const r = addRectangle(sk, 0, 0, w, h);
  addConstraint(sk, { type: 'fixed', p: r.points[0], x: 0, y: 0 });
  addConstraint(sk, { type: 'hdistance', p: r.points[0], q: r.points[1], value: w });
  addConstraint(sk, { type: 'vdistance', p: r.points[0], q: r.points[3], value: h });
  return sk;
}

function lProfile(a, b, t) {
  const sk = newSketch();
  const pts = [
    [0, 0],
    [a, 0],
    [a, t],
    [t, t],
    [t, b],
    [0, b],
  ].map(([x, y]) => addPoint(sk, x, y));
  pts.forEach((p, i) => addLine(sk, p, pts[(i + 1) % pts.length]));
  addConstraint(sk, { type: 'fixed', p: pts[0], x: 0, y: 0 });
  addConstraint(sk, { type: 'hdistance', p: pts[0], q: pts[1], value: a });
  addConstraint(sk, { type: 'vdistance', p: pts[0], q: pts[5], value: b });
  return sk;
}

// Where the hole centres go on a flat part, as plan positions [x, y] and the direction of a row.
function holeLayout(f, g, partType) {
  if (Array.isArray(f.positions) && f.positions.length)
    return { positions: f.positions.map((p) => [p[0], p[1]]), row: null };
  const n = f.quantity ?? 1;
  const at = f.at ?? [g.width / 2, g.height / 2];
  if (n === 1) return { positions: [[at[0], at[1]]], row: null };
  const s = f.spacing;
  const alongY = f.axis === 'y';
  const first = alongY
    ? [at[0], at[1] - ((n - 1) * s) / 2]
    : [at[0] - ((n - 1) * s) / 2, at[1]];
  return {
    positions: [first],
    row: { count: n, spacing: s, direction: alongY ? [0, 1, 0] : [1, 0, 0] },
  };
}

function holeParams(f, face, u, v) {
  const p = { face, style: 'simple', diameter: f.diameter, through: f.through !== false, u, v };
  if (f.depth !== undefined && f.through === false) p.depth = f.depth;
  if (f.counterbore || f.type === 'counterbore') {
    if (Number.isFinite(f.bore_diameter) && Number.isFinite(f.bore_depth))
      Object.assign(p, {
        style: 'counterbore',
        boreDiameter: f.bore_diameter,
        boreDepth: f.bore_depth,
      });
  }
  return p;
}

function addCornerEdgeFeatures(b, g, height) {
  const corners = [
    [0, 0],
    [g.width, 0],
    [g.width, g.height],
    [0, g.height],
  ];
  const edges = corners.map(([x, y]) => ({ point: [x, y, height / 2], type: 'LINE' }));
  b.spec.features.forEach((f, i) => {
    if (f.type !== 'fillet' && f.type !== 'chamfer') return;
    if (f.target === 'all_edges')
      b.notes.push(
        `${f.type} ${i + 1}: "all edges" is not supported yet; the four plan corners were used`,
      );
    const limit = Math.min(g.width, g.height) / 2;
    const size = f.type === 'fillet' ? f.radius : f.distance;
    if (!(size < limit)) {
      b.unsupported.push({
        path: `features[${i}]`,
        reason: `${f.type} of ${size} mm does not fit a ${g.width} x ${g.height} mm part`,
      });
      return;
    }
    if (f.type === 'fillet')
      b.add('fillet', 'Corner fillet', { edges, radius: f.radius }, `features[${i}].radius`);
    else
      b.add(
        'chamfer',
        'Corner chamfer',
        { edges, distance: f.distance },
        `features[${i}].distance`,
      );
  });
}

function planarHoles(b, g, topFace, mapPoint, label = 'Hole') {
  b.spec.features.forEach((f, i) => {
    if (f.type !== 'hole' && f.type !== 'counterbore') return;
    if (!Number.isFinite(f.diameter))
      return b.unsupported.push({ path: `features[${i}]`, reason: 'hole has no diameter' });
    const { positions, row } = holeLayout(f, g);
    positions.forEach((p, k) => {
      const [u, v] = mapPoint(p);
      const hole = b.add(
        'hole',
        positions.length > 1 ? `${label} ${i + 1}.${k + 1}` : `${label} ${i + 1}`,
        holeParams(f, topFace, u, v),
        `features[${i}].diameter`,
      );
      if (row && k === 0)
        b.add(
          'linearPattern',
          `${label} row ${i + 1}`,
          { source: hole.id, count: row.count, spacing: row.spacing, direction: row.direction },
          `features[${i}].spacing`,
        );
    });
  });
}

const BUILDERS = {
  plate(b) {
    const g = b.spec.geometry;
    const sk = b.add(
      'sketch',
      'Plate profile',
      { plane: 'XY', offset: 0, sketch: rectangleSketch(g.width, g.height) },
      'geometry.width',
    );
    b.add(
      'extrude',
      'Plate extrusion',
      {
        sketch: sk.id,
        distance: g.thickness,
        symmetric: false,
        reverse: false,
        through: false,
        mode: 'new',
      },
      'geometry.thickness',
    );
    addCornerEdgeFeatures(b, g, g.thickness);
    planarHoles(
      b,
      g,
      { point: [g.width / 2, g.height / 2, g.thickness], normal: [0, 0, 1] },
      ([x, y]) => [x, y],
      'Mounting hole',
    );
  },

  l_bracket(b) {
    const g = b.spec.geometry;
    const sk = b.add(
      'sketch',
      'L profile',
      { plane: 'XY', offset: 0, sketch: lProfile(g.leg_a, g.leg_b, g.thickness) },
      'geometry.leg_a',
    );
    b.add(
      'extrude',
      'L extrusion',
      {
        sketch: sk.id,
        distance: g.length,
        symmetric: false,
        reverse: false,
        through: false,
        mode: 'new',
      },
      'geometry.length',
    );
    // Holes go through the horizontal leg from its top face (normal +Y). In that face frame v runs along -Z.
    const top = {
      point: [(g.leg_a + g.thickness) / 2, g.thickness, g.length / 2],
      normal: [0, 1, 0],
    };
    b.spec.features.forEach((f, i) => {
      if (f.type !== 'hole') return;
      if (!Number.isFinite(f.diameter))
        return b.unsupported.push({ path: `features[${i}]`, reason: 'hole has no diameter' });
      const n = f.quantity ?? 1;
      const cx = f.at?.[0] ?? g.leg_a / 2 + g.thickness / 2;
      const x0 = n > 1 ? cx - ((n - 1) * f.spacing) / 2 : cx;
      const hole = b.add(
        'hole',
        `Leg hole ${i + 1}`,
        holeParams(f, top, x0, -g.length / 2),
        `features[${i}].diameter`,
      );
      if (n > 1)
        b.add(
          'linearPattern',
          `Leg hole row ${i + 1}`,
          { source: hole.id, count: n, spacing: f.spacing, direction: [1, 0, 0] },
          `features[${i}].spacing`,
        );
    });
  },

  block(b) {
    const g = b.spec.geometry;
    b.add(
      'primitive',
      'Block',
      {
        kind: 'box',
        length: g.length,
        width: g.width,
        height: g.height,
        position: [0, 0, 0],
        mode: 'new',
      },
      'geometry.length',
    );
    b.notes.push('The block is centred on the origin in X and Y, with its base on Z = 0.');
    planarHoles(
      b,
      { width: g.length, height: g.width },
      { point: [0, 0, g.height], normal: [0, 0, 1] },
      ([x, y]) => [x - g.length / 2, y - g.width / 2],
      'Hole',
    );
  },

  shaft(b) {
    const g = b.spec.geometry;
    b.add(
      'primitive',
      b.spec.part.type === 'shaft' ? 'Shaft' : 'Cylinder',
      {
        kind: 'cylinder',
        radius: g.diameter / 2,
        height: g.length,
        position: [0, 0, 0],
        mode: 'new',
      },
      'geometry.diameter',
    );
    b.spec.features.forEach((f, i) => {
      if (f.type === 'hole')
        b.unsupported.push({
          path: `features[${i}]`,
          reason: 'cross holes in shafts are not supported yet',
        });
      if (f.type === 'keyway')
        b.unsupported.push({ path: `features[${i}]`, reason: 'keyways are not supported yet' });
    });
  },

  tube(b) {
    const g = b.spec.geometry;
    b.add(
      'primitive',
      'Outer cylinder',
      {
        kind: 'cylinder',
        radius: g.outer_diameter / 2,
        height: g.length,
        position: [0, 0, 0],
        mode: 'new',
      },
      'geometry.outer_diameter',
    );
    b.add(
      'primitive',
      'Bore',
      {
        kind: 'cylinder',
        radius: g.inner_diameter / 2,
        height: g.length + 2,
        position: [0, 0, -1],
        mode: 'cut',
      },
      'geometry.inner_diameter',
    );
    boltCircles(b, g.length, g.outer_diameter, g.inner_diameter);
  },

  flange(b) {
    const g = b.spec.geometry;
    b.add(
      'primitive',
      'Flange disc',
      {
        kind: 'cylinder',
        radius: g.outer_diameter / 2,
        height: g.thickness,
        position: [0, 0, 0],
        mode: 'new',
      },
      'geometry.outer_diameter',
    );
    b.add(
      'primitive',
      'Bore',
      {
        kind: 'cylinder',
        radius: g.bore_diameter / 2,
        height: g.thickness + 2,
        position: [0, 0, -1],
        mode: 'cut',
      },
      'geometry.bore_diameter',
    );
    boltCircles(b, g.thickness, g.outer_diameter, g.bore_diameter);
  },
};
BUILDERS.bracket = BUILDERS.plate;
BUILDERS.cylinder = BUILDERS.shaft;
BUILDERS.housing = BUILDERS.tube;

function boltCircles(b, height, outer, inner) {
  b.spec.features.forEach((f, i) => {
    if (f.type !== 'bolt_circle') return;
    const r = f.pitch_circle_diameter / 2;
    if (!(r > inner / 2 + f.diameter / 2) || !(r + f.diameter / 2 < outer / 2)) {
      return b.unsupported.push({
        path: `features[${i}]`,
        reason: `a ${f.pitch_circle_diameter} mm bolt circle of ${f.diameter} mm holes does not fit between the ${inner} mm bore and the ${outer} mm outside`,
      });
    }
    const top = { point: [r, 0, height], normal: [0, 0, 1] };
    const hole = b.add(
      'hole',
      `Bolt hole ${i + 1}`,
      holeParams(f, top, r, 0),
      `features[${i}].diameter`,
    );
    if (f.quantity > 1)
      b.add(
        'circularPattern',
        `Bolt circle ${i + 1}`,
        {
          source: hole.id,
          count: f.quantity,
          angle: 360,
          axis: { origin: [0, 0, 0], direction: [0, 0, 1] },
        },
        `features[${i}].quantity`,
      );
  });
  b.spec.features.forEach((f, i) => {
    if (
      f.type === 'hole' &&
      (b.spec.part.type === 'flange' ||
        b.spec.part.type === 'tube' ||
        b.spec.part.type === 'housing')
    )
      b.unsupported.push({
        path: `features[${i}]`,
        reason:
          'give round parts a bolt circle (quantity, diameter, pitch circle diameter), not a free hole',
      });
  });
}

// Builds the feature model. Throws when the specification cannot be built; the message lists why.
export function buildFeatureModel(spec) {
  const type = spec.part?.type;
  if (!type || !PART_TYPES[type])
    throw new Error('The specification has no buildable part type');
  const blocking = missingInformation(spec).filter((m) => m.severity === 'blocking');
  if (blocking.length)
    throw new Error(`Cannot build yet. Missing: ${blocking.map((m) => m.label).join('; ')}`);
  const check = validateSpec(spec);
  if (!check.ok)
    throw new Error(
      `The specification is not valid: ${check.errors.map((e) => e.message).join('; ')}`,
    );
  const b = new Builder(spec);
  BUILDERS[type](b);
  return {
    model: { features: b.features, counter: b.counter },
    notes: b.notes,
    unsupported: b.unsupported,
    warnings: check.warnings,
  };
}

// Plan-view positions of every hole after patterns are expanded, for drawings and checks.
export function holeCentres(spec) {
  const g = spec.geometry;
  const out = [];
  spec.features.forEach((f, i) => {
    if (f.type === 'bolt_circle') {
      for (let k = 0; k < f.quantity; k++) {
        const a = (2 * Math.PI * k) / f.quantity;
        out.push({
          feature: i,
          x: (f.pitch_circle_diameter / 2) * Math.cos(a),
          y: (f.pitch_circle_diameter / 2) * Math.sin(a),
          diameter: f.diameter,
        });
      }
    } else if (f.type === 'hole' && ['plate', 'bracket'].includes(spec.part.type)) {
      const { positions, row } = holeLayout(f, g);
      positions.forEach(([x, y]) => {
        for (let k = 0; k < (row?.count ?? 1); k++)
          out.push({
            feature: i,
            x: x + (row ? row.direction[0] * row.spacing * k : 0),
            y: y + (row ? row.direction[1] * row.spacing * k : 0),
            diameter: f.diameter,
          });
      });
    }
  });
  return out;
}

// Closed-form volume of the part (mm3), before the kernel runs; used to cross-check the kernel result.
export function expectedVolume(spec) {
  const g = spec.geometry;
  const t = spec.part.type;
  const disc = (d, h) => (Math.PI * d * d * h) / 4;
  let v;
  if (t === 'plate' || t === 'bracket') v = g.width * g.height * g.thickness;
  else if (t === 'block') v = g.length * g.width * g.height;
  else if (t === 'shaft' || t === 'cylinder') v = disc(g.diameter, g.length);
  else if (t === 'tube' || t === 'housing')
    v = disc(g.outer_diameter, g.length) - disc(g.inner_diameter, g.length);
  else if (t === 'flange')
    v = disc(g.outer_diameter, g.thickness) - disc(g.bore_diameter, g.thickness);
  else if (t === 'l_bracket')
    v = (g.leg_a * g.thickness + (g.leg_b - g.thickness) * g.thickness) * g.length;
  else return null;
  if (t === 'plate' || t === 'bracket') {
    for (const f of spec.features) {
      if (f.target === 'all_edges') continue;
      if (f.type === 'fillet') v -= 4 * (1 - Math.PI / 4) * f.radius ** 2 * g.thickness;
      else if (f.type === 'chamfer') v -= 4 * (f.distance ** 2 / 2) * g.thickness;
    }
  }
  const height = g.thickness ?? g.height ?? g.length;
  for (const f of spec.features) {
    if (f.type === 'hole')
      v -= (f.quantity ?? 1) * disc(f.diameter, t === 'l_bracket' ? g.thickness : height);
    else if (f.type === 'bolt_circle') v -= f.quantity * disc(f.diameter, height);
  }
  return v;
}
