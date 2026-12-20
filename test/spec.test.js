import test from 'node:test';
import assert from 'node:assert/strict';
import { convert, parseQuantity, toMm, toNewton } from '../src/spec/units.js';
import { MaterialDatabase, defaultMaterials, validateMaterial } from '../src/spec/materials.js';
import {
  STATUS,
  assumptionsPanel,
  directionVector,
  missingInformation,
  normaliseSpec,
  specKey,
  validateSpec,
} from '../src/spec/schema.js';
import { parseRequest } from '../src/spec/parser.js';
import { formatStructured, parseStructured } from '../src/spec/textspec.js';
import { interpret } from '../src/spec/interpret.js';
import { DesignHistory } from '../src/spec/versions.js';
import { compareWithFea, evaluateDesign, reviewChecklist } from '../src/spec/checks.js';

const near = (a, b, rel = 1e-3) =>
  assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const BRACKET =
  'Create a steel mounting bracket. Overall width 120 mm, height 100 mm, thickness 10 mm. Two mounting holes of 12 mm diameter spaced 80 mm apart. Apply a 5 kN downward load at the top mounting surface. Material is structural steel. Minimum factor of safety 2.5.';

test('units convert to millimetres, newtons and newton-millimetres', () => {
  assert.equal(toMm(2, 'inch'), 50.8);
  assert.equal(toMm(1.5, 'm'), 1500);
  assert.equal(toNewton(5, 'kN'), 5000);
  near(convert(200, 'Nm', 'moment'), 200000);
  near(convert(1, 'kNm', 'moment'), 1e6);
  assert.equal(parseQuantity('12 mm').internal, 12);
  assert.equal(parseQuantity('3 Newtons').internal, 3);
  assert.equal(parseQuantity('abc'), null);
  assert.throws(() => convert(1, 'kg', 'length'), /not a length unit/);
});

test('material lookup prefers a named grade to a family word and records the source', () => {
  assert.equal(defaultMaterials.find('4140 steel').id, 'steel-4140');
  assert.equal(defaultMaterials.find('stainless steel 304').id, 'stainless-304');
  assert.equal(defaultMaterials.find('use steel').id, 'steel-s235');
  assert.equal(defaultMaterials.find('aluminium 6061').id, 'al-6061-t6');
  assert.equal(defaultMaterials.find('unobtainium'), null);
  for (const m of defaultMaterials.list())
    assert.ok(m.source.length > 10, `${m.id} has a source`);
});

test('custom materials need the mechanical properties and a source; built-ins cannot be replaced', () => {
  const db = new MaterialDatabase();
  assert.ok(validateMaterial({ name: 'x' }).length >= 4);
  assert.throws(
    () =>
      db.add({
        name: 'Bad',
        density: 1,
        youngs_modulus: 1,
        poisson_ratio: 0.7,
        yield_strength: 1,
        source: 's',
      }),
    /poisson/,
  );
  const added = db.add({
    name: 'My alloy',
    density: 4000,
    youngs_modulus: 100000,
    poisson_ratio: 0.3,
    yield_strength: 400,
    source: 'supplier sheet 12',
  });
  assert.equal(added.custom, true);
  assert.equal(db.find('my alloy').id, 'my-alloy');
  assert.throws(() => db.remove('steel-s235'), /Built-in/);
  assert.equal(db.remove('my-alloy'), true);
  assert.throws(
    () =>
      db.add({
        id: 'steel-s235',
        name: 'S',
        density: 1,
        youngs_modulus: 1,
        poisson_ratio: 0.3,
        yield_strength: 1,
        source: 's',
      }),
    /built-in/,
  );
});

test('the bracket request from the specification is read completely, with provenance', () => {
  const { spec } = parseRequest(BRACKET);
  assert.equal(spec.part.type, 'bracket');
  assert.deepEqual(spec.geometry, { width: 120, height: 100, thickness: 10 });
  assert.deepEqual(spec.features[0], {
    type: 'hole',
    through: true,
    quantity: 2,
    diameter: 12,
    spacing: 80,
    at: [60, 50],
  });
  assert.equal(spec.loads[0].value, 5000);
  assert.equal(spec.loads[0].direction, 'downward');
  assert.equal(spec.loads[0].location, 'top_surface');
  assert.equal(spec.requirements.minimum_factor_of_safety, 2.5);
  assert.equal(spec.material.id, 'steel-s235');
  assert.equal(spec.provenance['geometry.width'].status, STATUS.KNOWN);
  assert.equal(
    spec.provenance.material.status,
    STATUS.ASSUMED,
    '"structural steel" names no grade',
  );
  assert.equal(spec.provenance['features[0].at'].status, STATUS.ASSUMED);
  assert.equal(spec.provenance['constraints[0]'].status, STATUS.ASSUMED);
  assert.deepEqual(missingInformation(spec), []);
  assert.ok(validateSpec(spec).ok);
});

test('the same request in other wording gives the same part', () => {
  const { spec } = parseRequest(
    'Design a mounting bracket 120 mm wide, 100 mm high and 10 mm thick. Add two 12 mm mounting holes spaced 80 mm apart. Use steel. It must withstand 5 kN with a minimum factor of safety of 2.5.',
  );
  assert.deepEqual(spec.geometry, { width: 120, height: 100, thickness: 10 });
  assert.equal(spec.features[0].diameter, 12);
  assert.equal(spec.features[0].spacing, 80);
  assert.equal(spec.loads[0].value, 5000);
  assert.equal(spec.requirements.minimum_factor_of_safety, 2.5);
});

test('shaft, housing, flange, block, L-bracket requests', () => {
  let s = parseRequest('Make the shaft 50 mm diameter and 400 mm long').spec;
  assert.deepEqual([s.part.type, s.geometry], ['shaft', { diameter: 50, length: 400 }]);
  s = parseRequest('shaft 50 mm diameter 400 mm long in 4140 steel with torque 200 Nm').spec;
  assert.deepEqual(s.geometry, { diameter: 50, length: 400 });
  assert.equal(s.loads[0].type, 'torque');
  assert.equal(s.loads[0].value, 200000);
  assert.equal(s.provenance.material.status, STATUS.KNOWN);
  s = parseRequest(
    'Create a cylindrical housing with outer diameter 160 mm, inner diameter 120 mm, length 200 mm',
  ).spec;
  assert.deepEqual(s.geometry, { outer_diameter: 160, inner_diameter: 120, length: 200 });
  s = parseRequest(
    'a round flange 200 mm outer diameter, 50 mm bore, 20 mm thick with 6 holes of 14 mm diameter on a 150 mm pitch circle diameter',
  ).spec;
  assert.deepEqual(s.geometry, { outer_diameter: 200, bore_diameter: 50, thickness: 20 });
  assert.deepEqual(
    [
      s.features[0].type,
      s.features[0].quantity,
      s.features[0].diameter,
      s.features[0].pitch_circle_diameter,
    ],
    ['bolt_circle', 6, 14, 150],
  );
  s = parseRequest('steel block 100 x 50 x 20 mm').spec;
  assert.deepEqual(s.geometry, { length: 100, width: 50, height: 20 });
  assert.equal(s.provenance['geometry.length'].status, STATUS.INFERRED);
  s = parseRequest('L-bracket legs 80 x 60 x 6 mm, 40 mm long').spec;
  assert.equal(s.part.type, 'l_bracket');
});

test('a hollow shaft is a tube, inches convert, thread sizes use ISO 273 clearance', () => {
  assert.equal(
    parseRequest('hollow shaft outer diameter 40 mm inner diameter 30 mm 300 mm long').spec.part
      .type,
    'tube',
  );
  assert.equal(
    parseRequest('plate 4 inch wide, 2 inch high, 0.25 inch thick').spec.geometry.width,
    101.6,
  );
  const s = parseRequest('plate 200 x 100 x 8 mm with 4 holes M8 and a 5 mm fillet').spec;
  assert.equal(s.features[0].diameter, 9);
  assert.equal(s.provenance['features[0].diameter'].status, STATUS.ASSUMED);
  assert.equal(s.features[1].radius, 5);
  assert.ok(
    missingInformation(s).some((m) => m.label === 'Hole positions'),
    'four holes with no layout are reported, not guessed',
  );
});

test('missing information is reported and never invented', () => {
  const { spec } = parseRequest('Make a steel plate 100 mm wide and 5 mm thick');
  const missing = missingInformation(spec).filter((m) => m.severity === 'blocking');
  assert.deepEqual(
    missing.map((m) => m.path),
    ['geometry.height'],
  );
  assert.equal(spec.geometry.height, undefined);
  assert.throws(() => parseRequest('   '), /Write a request/);
  assert.equal(parseRequest('something round').spec.part.type, null);
});

test('values with no unit are read as millimetres and flagged as assumed', () => {
  const { spec } = parseRequest('plate, width 120, height 80 and thickness 6');
  assert.deepEqual(spec.geometry, { width: 120, height: 80, thickness: 6 });
  assert.equal(spec.provenance['geometry.width'].status, STATUS.ASSUMED);
});

test('pasted JSON from another AI: UNKNOWN becomes missing information, strings become numbers', () => {
  const json =
    '```json\n{"project":"housing","part":{"type":"housing"},"geometry":{"outer_diameter":"160","inner_diameter":"UNKNOWN","length":200},"material":{"name":"Steel"},"notes":"Thread M8 at left end"}\n```';
  const r = interpret(`Here is the result:\n${json}`);
  assert.equal(r.kind, 'json');
  assert.equal(r.spec.geometry.outer_diameter, 160);
  assert.equal(r.spec.geometry.inner_diameter, undefined);
  assert.equal(r.spec.provenance['geometry.inner_diameter'].status, STATUS.UNKNOWN);
  assert.ok(r.missing.some((m) => m.path === 'geometry.inner_diameter'));
  assert.deepEqual(r.spec.notes, ['Thread M8 at left end']);
  assert.equal(r.spec.material.id, 'steel-s235', 'a material given only by name is looked up');
  assert.ok(r.panel.UNKNOWN.length >= 1);
  assert.throws(() => normaliseSpec([1]), /JSON object/);
});

test('validation rejects impossible geometry and unknown types', () => {
  const bad = normaliseSpec({
    part: { type: 'housing' },
    geometry: { outer_diameter: 50, inner_diameter: 60, length: 10 },
  });
  assert.ok(validateSpec(bad).errors.some((e) => e.path === 'geometry.inner_diameter'));
  const hole = normaliseSpec({
    part: { type: 'plate' },
    geometry: { width: 20, height: 20, thickness: 2 },
    features: [{ type: 'hole', diameter: -3, quantity: 1.5 }, { type: 'drill' }],
    loads: [{ type: 'force', value: -4 }],
    requirements: { minimum_factor_of_safety: 0.5 },
  });
  const paths = validateSpec(hole).errors.map((e) => e.path);
  for (const p of [
    'features[0].diameter',
    'features[0].quantity',
    'features[1].type',
    'loads[0].value',
    'requirements.minimum_factor_of_safety',
  ])
    assert.ok(paths.includes(p), p);
  assert.deepEqual(directionVector('downward'), [0, -1, 0]);
  assert.equal(directionVector('sideways'), null);
});

test('structured editor text parses and round-trips', () => {
  const text =
    'PART\nType: Shaft\n\nDIMENSIONS\nLength: 500 mm\nDiameter: 40 mm\n\nMATERIAL\nAISI 4140\n\nLOADS\nTorque: 200 Nm\n\nCONSTRAINTS\nFixed: base\n\nANALYSIS\nStatic + torsional stress\nFactor of safety: 2';
  const { spec, issues } = parseStructured(text);
  assert.deepEqual(issues, []);
  assert.deepEqual(spec.geometry, { length: 500, diameter: 40 });
  assert.equal(spec.loads[0].value, 200000);
  assert.equal(spec.requirements.minimum_factor_of_safety, 2);
  const again = parseStructured(formatStructured(spec)).spec;
  assert.deepEqual(again.geometry, spec.geometry);
  assert.deepEqual(
    again.loads.map((l) => [l.type, l.value]),
    [['torque', 200000]],
  );
  const bad = parseStructured('PART\nType: spaceship\nDIMENSIONS\nLength: ten\n');
  assert.equal(bad.issues.length, 2);
  assert.equal(interpret(text).kind, 'structured');
});

test('structured features: holes, fillets and bolt circles', () => {
  const { spec, issues } = parseStructured(
    'PART\nType: bracket\nDIMENSIONS\nwidth: 120\nheight: 100\nthickness: 10\nFEATURES\nHole: diameter 12 mm, quantity 2, spacing 80 mm\nFillet: 5 mm\n',
  );
  assert.deepEqual(issues, []);
  assert.deepEqual(
    spec.features.map((f) => f.type),
    ['hole', 'fillet'],
  );
  assert.equal(spec.features[1].radius, 5);
  assert.equal(spec.provenance['geometry.width'].status, STATUS.ASSUMED);
});

test('assumptions panel groups every value by KNOWN, INFERRED, ASSUMED, UNKNOWN', () => {
  const { spec } = parseRequest(BRACKET);
  const panel = assumptionsPanel(spec);
  assert.ok(panel.KNOWN.some((i) => i.text.startsWith('geometry thickness = 10')));
  assert.ok(panel.ASSUMED.some((i) => /material/.test(i.text)));
  assert.ok(panel.ASSUMED.some((i) => /constraints/.test(i.text)));
});

test('closed-form checks match hand calculations', () => {
  const { spec } = parseRequest(BRACKET);
  const e = evaluateDesign(spec);
  const net = e.checks[0];
  near(net.results.netAreaMm2, 960);
  near(net.results.nominalStressMPa, 5000 / 960);
  near(e.factorOfSafety, 235 / (5000 / 960), 2e-3);
  assert.equal(e.verdict, 'MEETS_SCREENING_REQUIREMENT');
  near(e.mass.massKg, 120 * 100 * 10 * 1e-9 * 7850 - 2 * Math.PI * 36 * 10 * 1e-9 * 7850, 0.03);
  assert.match(e.disclaimer, /not a certified design check/);

  const shaft = evaluateDesign(
    parseRequest(
      'shaft 50 mm diameter 400 mm long in 4140 steel with torque 200 Nm and a 1 kN load',
    ).spec,
  );
  near(
    shaft.checks.find((c) => c.id === 'torsion').results.shearStressMPa,
    (16 * 200000) / (Math.PI * 50 ** 3),
  );
  near(
    shaft.checks.find((c) => c.id === 'bending').results.bendingStressMPa,
    (32 * 1000 * 400) / (Math.PI * 50 ** 3),
  );
  near(
    shaft.checks.find((c) => c.id === 'bending').results.tipDeflectionMm,
    (1000 * 400 ** 3) / (3 * 205000 * ((Math.PI * 50 ** 4) / 64)),
  );
  const vm = Math.sqrt(
    ((32 * 1000 * 400) / (Math.PI * 50 ** 3)) ** 2 +
      3 * ((16 * 200000) / (Math.PI * 50 ** 3)) ** 2,
  );
  near(shaft.checks.find((c) => c.id === 'combined').results.vonMisesMPa, vm);

  const housing = evaluateDesign(
    parseRequest(
      'housing outer diameter 160 mm inner diameter 120 mm length 200 mm aluminium 6061 with pressure 5 MPa',
    ).spec,
  );
  near(housing.checks[0].results.innerHoopMPa, (5 * (80 ** 2 + 60 ** 2)) / (80 ** 2 - 60 ** 2));
});

test('a design below its required factor of safety is reported as below, never "safe"', () => {
  const { spec } = parseRequest(
    'steel plate 20 mm wide 2 mm thick 30 mm high with 9 kN load, factor of safety 2.5',
  );
  const e = evaluateDesign(spec);
  assert.equal(e.verdict, 'BELOW_REQUIREMENT');
  const list = reviewChecklist(spec, e);
  assert.equal(list.find((i) => i.id === 'fos').status, 'fail');
  assert.equal(list.find((i) => i.id === 'review').status, 'todo');
  assert.equal(list.find((i) => i.id === 'fea').status, 'todo');
});

test('without a material or loads nothing is assessed and the reason is given', () => {
  assert.equal(
    evaluateDesign(parseRequest('plate 100 x 50 x 5 mm').spec).verdict,
    'NOT_ASSESSED',
  );
  const noLoad = evaluateDesign(parseRequest('steel plate 100 x 50 x 5 mm').spec);
  assert.match(noLoad.reason, /No loads/);
  assert.ok(noLoad.mass.massKg > 0);
});

test('FEA validation compares against the closed form (section 15)', () => {
  assert.equal(compareWithFea(120, 124, { label: 'stress' }).status, 'OK');
  assert.equal(compareWithFea(120, 124, { label: 'stress' }).differencePct, 3.33);
  const bad = compareWithFea(120, 160, { label: 'stress' });
  assert.equal(bad.status, 'WARNING');
  assert.match(bad.message, /Engineering review required/);
  assert.equal(compareWithFea(0, 5).status, 'UNAVAILABLE');
});

test('design versions are only made for real changes and can be compared', () => {
  const h = new DesignHistory();
  const { spec } = parseRequest('steel plate 100 x 50 x 10 mm with a 10 kN load');
  assert.equal(h.add(spec, { note: 'first' }).label, 'V1');
  assert.equal(h.add(spec), null);
  const thicker = structuredClone(spec);
  thicker.geometry.thickness = 12;
  assert.equal(h.add(thicker, { note: 'thicker' }).label, 'V2');
  const c = h.compare(1, 2);
  assert.deepEqual(c.changes, [{ path: 'geometry.thickness', from: 10, to: 12 }]);
  near(c.mass.changePct, 20);
  assert.equal(h.restore(1).geometry.thickness, 10);
  assert.throws(() => h.get(9), /no version/);
  assert.notEqual(specKey(spec), specKey(thicker));
});
