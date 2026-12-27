import test from 'node:test';
import assert from 'node:assert/strict';
import opencascade from 'replicad-opencascadejs';
import { initKernel, Session } from '../web/src/kernel/kernel.js';
import { parseRequest } from '../src/spec/parser.js';
import { buildFeatureModel, expectedVolume, holeCentres } from '../src/spec/build.js';
import { normaliseSpec } from '../src/spec/schema.js';
import { interpret } from '../src/spec/interpret.js';

const near = (a, b, rel = 1e-6) =>
  assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
await initKernel(opencascade);

function make(text) {
  const { spec } = parseRequest(text);
  const built = buildFeatureModel(spec);
  const s = new Session();
  const r = s.buildModel(built.model);
  const bad = r.status.filter((x) => x.state !== 'ok');
  assert.deepEqual(bad, [], 'every feature builds');
  const bounds = (id) => {
    const p = s.display(id).positions;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p[i + k]);
        hi[k] = Math.max(hi[k], p[i + k]);
      }
    return { lo, hi };
  };
  return {
    spec,
    built,
    s,
    r,
    volume: s.measure(r.bodies[0].id).volume,
    bounds: bounds(r.bodies[0].id),
  };
}

test('the bracket from the specification builds with two 12 mm holes 80 mm apart', () => {
  const m = make(
    'Create a steel mounting bracket. Overall width 120 mm, height 100 mm, thickness 10 mm. Two mounting holes of 12 mm diameter spaced 80 mm apart.',
  );
  assert.equal(m.r.bodies.length, 1);
  assert.deepEqual(
    m.built.model.features.map((f) => f.type),
    ['sketch', 'extrude', 'hole', 'linearPattern'],
  );
  near(m.volume, 120 * 100 * 10 - 2 * Math.PI * 36 * 10, 1e-9);
  near(m.volume, expectedVolume(m.spec), 1e-9);
  assert.deepEqual(m.bounds.lo.map(Math.round), [0, 0, 0]);
  assert.deepEqual(m.bounds.hi.map(Math.round), [120, 100, 10]);
  const centres = holeCentres(m.spec);
  assert.deepEqual(
    centres.map((c) => [c.x, c.y]),
    [
      [20, 50],
      [100, 50],
    ],
  );
  // Each feature points back at the specification field it came from.
  assert.equal(m.built.model.features[1].from, 'geometry.thickness');
});

test('changing a specification value changes the model by exactly that amount', () => {
  const { spec } = parseRequest('plate 100 x 50 x 10 mm');
  const s = new Session();
  const volume = (sp) =>
    s.measure(s.buildModel(buildFeatureModel(sp).model).bodies[0].id).volume;
  near(volume(spec), 50000);
  spec.geometry.thickness = 20;
  near(volume(spec), 100000);
});

test('corner fillets remove the closed-form amount of material', () => {
  const m = make('plate 100 x 60 x 10 mm with a 8 mm fillet');
  near(m.volume, 100 * 60 * 10 - 4 * (1 - Math.PI / 4) * 64 * 10, 1e-6);
  near(m.volume, expectedVolume(m.spec), 1e-6);
  assert.deepEqual(
    m.built.model.features.map((f) => f.type),
    ['sketch', 'extrude', 'fillet'],
  );
});

test('shaft, housing, flange with a bolt circle, block, L-bracket match closed-form volumes', () => {
  const shaft = make('shaft 50 mm diameter 400 mm long');
  near(shaft.volume, (Math.PI * 2500 * 400) / 4);
  const housing = make(
    'cylindrical housing outer diameter 160 mm inner diameter 120 mm length 200 mm',
  );
  near(housing.volume, (Math.PI * (160 ** 2 - 120 ** 2) * 200) / 4);
  const flange = make(
    'a round flange 200 mm outer diameter, 50 mm bore, 20 mm thick with 6 holes of 14 mm diameter on a 150 mm pitch circle diameter',
  );
  near(
    flange.volume,
    (Math.PI * (200 ** 2 - 50 ** 2) * 20) / 4 - (6 * (Math.PI * 196 * 20)) / 4,
  );
  assert.equal(flange.built.model.features.at(-1).type, 'circularPattern');
  const block = make('block 100 x 50 x 20 mm');
  near(block.volume, 100000);
  const angle = make('L-bracket legs 80 x 60 x 6 mm, 40 mm long');
  near(angle.volume, (80 * 6 + 54 * 6) * 40);
});

test('L-bracket holes go through the horizontal leg', () => {
  const m = make(
    'L-bracket legs 80 x 60 x 6 mm, 40 mm long with two 8 mm holes spaced 30 mm apart',
  );
  near(m.volume, (80 * 6 + 54 * 6) * 40 - 2 * Math.PI * 16 * 6, 1e-9);
});

test('a counterbored hole removes the stepped volume', () => {
  const spec = normaliseSpec({
    part: { type: 'plate' },
    geometry: { width: 60, height: 40, thickness: 10 },
    features: [
      {
        type: 'hole',
        diameter: 6,
        quantity: 1,
        counterbore: true,
        bore_diameter: 10,
        bore_depth: 4,
        at: [30, 20],
      },
    ],
  });
  const s = new Session();
  const r = s.buildModel(buildFeatureModel(spec).model);
  assert.equal(
    r.status.every((x) => x.state === 'ok'),
    true,
  );
  near(
    s.measure(r.bodies[0].id).volume,
    60 * 40 * 10 - Math.PI * 9 * 10 - Math.PI * (25 - 9) * 4,
    1e-9,
  );
});

test('the builder refuses an incomplete or impossible specification and says why', () => {
  assert.throws(
    () => buildFeatureModel(parseRequest('steel plate 100 mm wide 5 mm thick').spec),
    /Missing: Height/,
  );
  assert.throws(
    () =>
      buildFeatureModel(
        normaliseSpec({
          part: { type: 'housing' },
          geometry: { outer_diameter: 50, inner_diameter: 60, length: 10 },
        }),
      ),
    /not valid/,
  );
  assert.throws(
    () => buildFeatureModel(normaliseSpec({ geometry: {} })),
    /no buildable part type/,
  );
  const oversize = buildFeatureModel(
    normaliseSpec({
      part: { type: 'plate' },
      geometry: { width: 20, height: 20, thickness: 2 },
      features: [{ type: 'fillet', radius: 15 }],
    }),
  );
  assert.equal(
    oversize.unsupported.length,
    1,
    'a fillet that cannot fit is reported, not attempted',
  );
});

test('an AI-written specification builds exactly like a typed one', () => {
  const pasted = JSON.stringify({
    project: 'mounting_bracket',
    units: 'mm',
    part: { type: 'bracket' },
    material: {
      name: 'Steel',
      youngs_modulus: 200000,
      poisson_ratio: 0.3,
      yield_strength: 250,
    },
    geometry: { width: 120, height: 100, thickness: 10 },
    features: [{ type: 'hole', diameter: 12, quantity: 2, spacing: 80 }],
    loads: [{ type: 'force', value: 5000, unit: 'N', direction: 'downward' }],
    constraints: [{ type: 'fixed', location: 'mounting_holes' }],
    requirements: { minimum_factor_of_safety: 2.5 },
  });
  const r = interpret(pasted);
  assert.equal(r.kind, 'json');
  assert.deepEqual(r.missing, []);
  const s = new Session();
  const built = s.buildModel(buildFeatureModel(r.spec).model);
  near(s.measure(built.bodies[0].id).volume, 120 * 100 * 10 - 2 * Math.PI * 36 * 10, 1e-9);
});
