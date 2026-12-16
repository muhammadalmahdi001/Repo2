import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import opencascade from 'replicad-opencascadejs';
import { initKernel, Session, angleBetween } from '../web/src/kernel/kernel.js';
import { parseStl, meshProperties } from '../web/src/lib/meshio.js';

before(async () => {
  await initKernel(opencascade);
});

const near = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const meshVolume = (d) => meshProperties({ positions: d.positions, indices: d.indices });

test('box: volume, area, bounds and centre of mass are exact', () => {
  const s = new Session();
  const { id } = s.primitive('box', { length: 100, width: 50, height: 20 });
  const m = s.measure(id);
  near(m.volume, 100000);
  near(m.area, 16000);
  assert.deepEqual(m.bounds, [[-50, -25, 0], [50, 25, 20]]);
  near(m.centerOfMass[2], 10);
  near(s.measure(id, 7.85e-6).mass, 0.785);
  assert.equal(m.faces, 6);
  assert.equal(m.edges, 12);
});

test('cylinder and sphere match closed-form volume and area', () => {
  const s = new Session();
  const c = s.measure(s.primitive('cylinder', { radius: 5, height: 20 }).id);
  near(c.volume, Math.PI * 25 * 20, 1e-9);
  near(c.area, 2 * Math.PI * 5 * (5 + 20), 1e-9);
  const sp = s.measure(s.primitive('sphere', { radius: 10 }).id);
  near(sp.volume, (4 / 3) * Math.PI * 1000, 1e-9);
  near(sp.area, 4 * Math.PI * 100, 1e-9);
});

test('bad dimensions and unknown bodies are rejected', () => {
  const s = new Session();
  assert.throws(() => s.primitive('box', { length: -1, width: 1, height: 1 }), /positive/);
  assert.throws(() => s.primitive('box', { length: 1, width: NaN, height: 1 }), /positive/);
  assert.throws(() => s.primitive('cone', {}), /Unknown primitive/);
  assert.throws(() => s.measure('nope'), /Unknown body/);
});

test('display mesh: face groups cover the surface and normals point outward', () => {
  const s = new Session();
  const { id } = s.primitive('cylinder', { radius: 5, height: 20 });
  const d = s.display(id);
  assert.equal(d.faceRanges.length, d.faces.length);
  const p = meshVolume(d);
  // Tessellated surface area and volume converge to the exact values from below.
  assert.ok(Math.abs(p.area - 2 * Math.PI * 5 * 25) / (2 * Math.PI * 5 * 25) < 5e-3);
  assert.ok(Math.abs(p.volume - Math.PI * 25 * 20) / (Math.PI * 25 * 20) < 5e-3);
  assert.equal(p.outwardNormals, true);
  d.faceRanges.forEach((g, i) => {
    let area = 0;
    for (let t = g.start; t < g.start + g.count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((j) => d.positions[3 * d.indices[t + k] + j]));
      const u = b.map((v, j) => v - a[j]);
      const w = c.map((v, j) => v - a[j]);
      area += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    }
    assert.ok(Math.abs(area - d.faces[i].area) / d.faces[i].area < 5e-3, `face ${i}`);
  });
  assert.ok(d.edgePositions.length > 0);
  assert.equal(d.edgeRanges.length, d.edges.length);
});

test('face and edge descriptions: planes, cylinder radius, circle radius', () => {
  const s = new Session();
  const { id } = s.primitive('cylinder', { radius: 5, height: 20 });
  const d = s.display(id);
  const cyl = d.faces.find((f) => f.type === 'CYLINDRE');
  near(cyl.radius, 5);
  assert.ok(Math.abs(Math.abs(cyl.axis[2]) - 1) < 1e-9);
  const top = d.faces.find((f) => f.type === 'PLANE' && Math.abs(f.center[2] - 20) < 1e-9);
  assert.deepEqual(top.normal.map((v) => Math.round(v)), [0, 0, 1]);
  near(top.area, Math.PI * 25);
  const circle = d.edges.find((e) => e.type === 'CIRCLE');
  near(circle.radius, 5);
  near(circle.length, 2 * Math.PI * 5);
  near(s.faceInfo(id, cyl.index).radius, 5);
  assert.throws(() => s.faceInfo(id, 99), /no face/);
});

test('distance and angle between faces and edges', () => {
  const s = new Session();
  const { id } = s.primitive('box', { length: 100, width: 50, height: 20 });
  const d = s.display(id);
  const at = (axis, value) => d.faces.find((f) => f.type === 'PLANE' && Math.abs(f.center[axis] - value) < 1e-9).index;
  const top = { body: id, type: 'face', index: at(2, 20) };
  const bottom = { body: id, type: 'face', index: at(2, 0) };
  const side = { body: id, type: 'face', index: at(0, 50) };
  const parallel = s.relation(top, bottom);
  near(parallel.distance, 20);
  near(Math.min(parallel.angle, 180 - parallel.angle), 0);
  const square = s.relation(top, side);
  near(square.distance, 0);
  near(square.angle, 90);
  assert.equal(s.relation(top, bottom).pointA.length, 3);
  const c = new Session();
  const cyl = c.primitive('cylinder', { radius: 5, height: 20 }).id;
  const rings = c.display(cyl).edges.filter((e) => e.type === 'CIRCLE').map((e) => ({ body: cyl, type: 'edge', index: e.index }));
  near(c.relation(rings[0], rings[1]).distance, 20);
});

test('angleBetween handles parallel, perpendicular and opposite vectors', () => {
  near(angleBetween([1, 0, 0], [1, 0, 0]), 0);
  near(angleBetween([1, 0, 0], [0, 1, 0]), 90);
  near(angleBetween([1, 0, 0], [-1, 0, 0]), 180);
});

test('STEP export then import preserves the solid', async () => {
  const s = new Session();
  const { id } = s.primitive('box', { length: 30, width: 20, height: 10 }, 'plate');
  const bytes = await s.exportStep([id]);
  assert.match(new TextDecoder().decode(bytes.slice(0, 40)), /ISO-10303-21/);
  const back = await s.importStep(bytes, 'again');
  assert.equal(back.kind, 'brep');
  assert.equal(back.faces, 6);
  near(s.measure(back.id).volume, 6000, 1e-9);
  near(s.measure(back.id).area, 2 * (600 + 300 + 200), 1e-9);
  await assert.rejects(() => s.importStep(new TextEncoder().encode('not a step file')), /STEP/);
});

test('STL export is a closed, outward-facing mesh with the exact volume', () => {
  const s = new Session();
  const { id } = s.primitive('box', { length: 30, width: 20, height: 10 });
  const bin = s.exportStl([id], { binary: true });
  const parsed = parseStl(bin);
  assert.equal(bin.length, 84 + 50 * (parsed.indices.length / 3));
  const p = meshProperties(parsed);
  near(p.volume, 6000, 1e-6);
  near(p.area, 2200, 1e-6);
  assert.equal(p.closed, true);
  assert.equal(p.outwardNormals, true);
  const ascii = s.exportStl([id], { binary: false });
  assert.match(new TextDecoder().decode(ascii.slice(0, 20)), /^solid/);
  near(meshProperties(parseStl(ascii)).volume, 6000, 1e-6);
});

test('STL import makes a measurable mesh body that re-exports unchanged', () => {
  const s = new Session();
  const src = new Session();
  const stl = src.exportStl([src.primitive('box', { length: 10, width: 10, height: 10 }).id]);
  const mesh = s.importStl(stl, 'cube');
  assert.equal(mesh.kind, 'mesh');
  assert.equal(mesh.triangles, 12);
  const m = s.measure(mesh.id, 0.001);
  near(m.volume, 1000, 1e-6);
  near(m.mass, 1, 1e-6);
  assert.equal(m.closed, true);
  assert.throws(() => s.faceInfo(mesh.id, 0), /solid body/);
  assert.throws(() => s.section(mesh.id, {}), /solid body/);
  const out = s.exportStl([mesh.id]);
  near(meshProperties(parseStl(out)).volume, 1000, 1e-6);
  assert.throws(() => s.importStl(new Uint8Array(100)), /STL/);
  assert.rejects(async () => s.exportStep([mesh.id]), /STEP export needs/);
});

test('section removes the +normal side and keeps an exact remainder', () => {
  const s = new Session();
  const { id } = s.primitive('box', { length: 100, width: 50, height: 20 });
  const half = s.section(id, { origin: [0, 0, 0], normal: [1, 0, 0] });
  near(s.measure(half.id).volume, 50000, 1e-9);
  assert.ok(s.measure(half.id).bounds[1][0] <= 1e-9);
  const low = s.section(id, { origin: [0, 0, 10], normal: [0, 0, 1] });
  near(s.measure(low.id).volume, 50000, 1e-9);
  const upper = s.section(id, { origin: [0, 0, 5], normal: [0, 0, -1] });
  near(s.measure(upper.id).volume, 75000, 1e-9);
  const diagonal = s.section(id, { origin: [0, 0, 0], normal: [1, 1, 0] });
  near(s.measure(diagonal.id).volume, 50000, 1e-7);
  assert.throws(() => s.section(id, { normal: [0, 0, 0] }), /direction/);
});

test('dispose frees a body and the session reports wasm memory', () => {
  const s = new Session();
  const { id } = s.primitive('sphere', { radius: 3 });
  assert.equal(s.list().length, 1);
  assert.equal(s.dispose(id), true);
  assert.equal(s.dispose(id), false);
  assert.equal(s.list().length, 0);
  assert.ok(s.memory().wasmBytes > 1e6);
});
