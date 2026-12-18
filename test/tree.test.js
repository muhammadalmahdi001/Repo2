import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyModel, addFeature, updateFeature, removeFeature, moveFeature, dependents, History } from '../web/src/model/tree.js';
import { FEATURE_TYPES, newFeature, validateFeature } from '../web/src/model/features.js';
import { newSketch, addRectangle } from '../web/src/model/sketch.js';

const base = () => {
  let m = emptyModel();
  let r = addFeature(m, 'sketch');
  m = r.model;
  const s = r.id;
  r = addFeature(m, 'extrude', { sketch: s, distance: 5 });
  return { model: r.model, sketch: s, extrude: r.id };
};

test('adding features gives unique ids, names and defaults', () => {
  const { model, sketch, extrude } = base();
  assert.deepEqual(model.features.map((f) => f.id), [sketch, extrude]);
  assert.notEqual(sketch, extrude);
  assert.equal(model.features[1].params.mode, 'join');
  assert.equal(model.features[0].params.plane, 'XY');
  assert.ok(Array.isArray(model.features[0].params.sketch.entities));
  assert.throws(() => addFeature(model, 'teleport'), /Unknown feature type/);
  const inserted = addFeature(model, 'primitive', { kind: 'box' }, 0);
  assert.equal(inserted.model.features[0].type, 'primitive');
});

test('updating is immutable and merges params', () => {
  const { model, extrude } = base();
  const next = updateFeature(model, extrude, { name: 'Boss', params: { distance: 9 } });
  assert.equal(next.features[1].params.distance, 9);
  assert.equal(next.features[1].params.mode, 'join');
  assert.equal(next.features[1].name, 'Boss');
  assert.equal(model.features[1].params.distance, 5);
  assert.throws(() => updateFeature(model, 'zzz', {}), /No feature/);
});

test('dependencies block deletion and bad moves', () => {
  const { model, sketch, extrude } = base();
  assert.deepEqual(dependents(model, sketch), [extrude]);
  assert.throws(() => removeFeature(model, sketch), /depend/);
  const without = removeFeature(model, extrude);
  assert.equal(without.features.length, 1);
  assert.equal(removeFeature(without, sketch).features.length, 0);
  assert.throws(() => moveFeature(model, extrude, 0), /Cannot move/);
  const two = addFeature(model, 'primitive', {}).model;
  const moved = moveFeature(two, two.features.at(-1).id, 0);
  assert.equal(moved.features[0].type, 'primitive');
});

test('validation reports problems without building anything', () => {
  const { model, extrude } = base();
  assert.deepEqual(validateFeature(model.features[1], model), []);
  const bad = updateFeature(model, extrude, { params: { sketch: 'nope', distance: -1 } });
  const problems = validateFeature(bad.features[1], bad);
  assert.equal(problems.length, 2);
  assert.match(problems[0] + problems[1], /greater than zero/);
  const fillet = newFeature('fillet', 'x', 'Fillet');
  assert.match(validateFeature(fillet, model).join(' '), /pick at least one/);
  const hole = newFeature('hole', 'h', 'Hole');
  assert.match(validateFeature(hole, model).join(' '), /pick a face/);
  const pattern = newFeature('linearPattern', 'p', 'P', { source: 'nope', count: 1.5 });
  assert.equal(validateFeature(pattern, model).length, 2);
  const loft = newFeature('loft', 'l', 'L', { sketches: ['a'] });
  assert.match(validateFeature(loft, model).join(' '), /at least two/);
  // fields hidden by showIf are not validated: a through hole needs no depth
  const through = newFeature('hole', 'h2', 'H', { face: { point: [0, 0, 0], normal: [0, 0, 1] }, through: true, depth: -4 });
  assert.deepEqual(validateFeature(through, model), []);
});

test('every catalogue entry builds a default feature', () => {
  for (const type of Object.keys(FEATURE_TYPES)) {
    const f = newFeature(type, 'x', 'X');
    assert.equal(f.type, type);
    assert.ok(f.params);
  }
});

test('undo and redo walk back and forward through edits', () => {
  const h = new History({ features: [] });
  assert.equal(h.canUndo, false);
  h.commit({ features: [{ id: 'a' }] }, 'add a');
  h.commit({ features: [{ id: 'a' }, { id: 'b' }] }, 'add b');
  assert.equal(h.present.features.length, 2);
  assert.equal(h.undo().features.length, 1);
  assert.equal(h.undo().features.length, 0);
  assert.equal(h.undo(), null);
  assert.equal(h.redo().features.length, 1);
  assert.equal(h.redo().features.length, 2);
  assert.equal(h.redo(), null);
  h.undo();
  h.commit({ features: [{ id: 'c' }] }, 'branch');
  assert.equal(h.canRedo, false, 'a new edit clears redo');
});

test('identical commits are ignored and typing into one field is one undo step', () => {
  const h = new History({ v: 0 });
  assert.equal(h.commit({ v: 0 }), false);
  h.commit({ v: 1 }, 'edit', 'field:a');
  h.commit({ v: 12 }, 'edit', 'field:a');
  h.commit({ v: 125 }, 'edit', 'field:a');
  assert.equal(h.past.length, 1);
  assert.equal(h.undo().v, 0);
  h.redo();
  h.commit({ v: 7 }, 'edit', 'field:b');
  assert.equal(h.past.length, 2);
});

test('history is bounded and snapshots are not shared with callers', () => {
  const h = new History({ n: 0 }, 5);
  for (let i = 1; i <= 20; i++) h.commit({ n: i }, `step ${i}`);
  assert.equal(h.past.length, 5);
  const m = { n: 99 };
  h.commit(m, 'x');
  m.n = -1;
  assert.equal(h.present.n, 99);
  h.reset({ n: 3 });
  assert.equal(h.canUndo, false);
  assert.equal(h.present.n, 3);
});

test('sketch parameters survive history snapshots', () => {
  const s = newSketch();
  addRectangle(s, 0, 0, 10, 5);
  const h = new History({ features: [] });
  h.commit(addFeature({ features: [] }, 'sketch', { sketch: s }).model, 'sketch');
  const back = h.undo();
  assert.equal(back.features.length, 0);
  const again = h.redo();
  assert.equal(again.features[0].params.sketch.entities.length, 8);
});
