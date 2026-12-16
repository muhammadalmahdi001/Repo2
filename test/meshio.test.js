import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStl, weld, meshProperties, writeStlAscii, writeStlBinary, mergeMeshes } from '../web/src/lib/meshio.js';

// Unit cube, 12 triangles, counter-clockwise seen from outside.
const cube = () => {
  const positions = Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]);
  const indices = Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]);
  return { positions, indices };
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);

test('mesh properties of a unit cube', () => {
  const p = meshProperties(cube());
  near(p.volume, 1);
  near(p.area, 6);
  p.centerOfMass.forEach((c) => near(c, 0.5));
  assert.equal(p.closed, true);
  assert.equal(p.outwardNormals, true);
  assert.equal(p.triangles, 12);
});

test('an open mesh is reported as not closed', () => {
  const { positions, indices } = cube();
  assert.equal(meshProperties({ positions, indices: indices.slice(0, 33) }).closed, false);
});

test('binary STL round trip keeps every triangle', () => {
  const bytes = writeStlBinary(cube());
  assert.equal(bytes.length, 84 + 50 * 12);
  const back = parseStl(bytes);
  assert.equal(back.indices.length, 36);
  assert.equal(back.positions.length, 24);
  near(meshProperties(back).volume, 1);
});

test('ASCII STL round trip and scientific notation', () => {
  const text = new TextDecoder().decode(writeStlAscii(cube()));
  assert.match(text, /^solid cadbook/);
  near(meshProperties(parseStl(new TextEncoder().encode(text))).volume, 1);
  const tiny = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1e2 0 0\nvertex 0 1.5E+1 0\nendloop\nendfacet\nendsolid t\n';
  const p = parseStl(new TextEncoder().encode(tiny));
  assert.equal(p.positions[3], 100);
  assert.equal(p.positions[7], 15);
});

test('weld merges shared corners and drops degenerate triangles', () => {
  const loose = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 5, 5, 5, 5, 5, 5, 6, 5, 5]);
  const w = weld(loose);
  assert.equal(w.indices.length, 6);
  assert.equal(w.positions.length / 3, 4);
  assert.throws(() => weld(Float32Array.from([0, 0, 0, 0, 0, 0, 1, 1, 1])), /degenerate/);
});

test('garbage and non-finite input are rejected', () => {
  assert.throws(() => parseStl(new Uint8Array(5)), /too small/);
  assert.throws(() => parseStl(new TextEncoder().encode('hello world this is not an stl file')), /no complete triangles/);
  const bad = writeStlBinary(cube());
  new DataView(bad.buffer).setFloat32(84 + 12, NaN, true);
  assert.throws(() => parseStl(bad), /invalid numbers/);
});

test('mergeMeshes offsets indices', () => {
  const a = cube();
  const merged = mergeMeshes([a, a]);
  assert.equal(merged.positions.length, 48);
  assert.equal(merged.indices[36], 8);
  assert.equal(meshProperties(merged).triangles, 24);
});
