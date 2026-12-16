import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../web/src/lib/store.js';
import { makeRevision, revisionLog, diffStates, blobHashesOf, unreferencedBlobs, newProject, sha256Hex } from '../web/src/lib/revisions.js';
import { packProject, unpackProject } from '../web/src/lib/projectfile.js';

let dbCounter = 0;
const freshStore = () => Store.open(globalThis.indexedDB, `test-${++dbCounter}`);
const bytes = (text) => new TextEncoder().encode(text);

test('sha256 matches a known vector', async () => {
  assert.equal(await sha256Hex(bytes('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('revision log follows parent links newest first', () => {
  const p = newProject('Bracket');
  const r1 = makeRevision(p.id, { bodies: [] }, 'one', null, 1);
  const r2 = makeRevision(p.id, { bodies: [] }, 'two', r1.id, 2);
  const r3 = makeRevision(p.id, { bodies: [] }, 'three', r2.id, 3);
  assert.deepEqual(revisionLog([r2, r3, r1], r3.id).map((r) => r.message), ['three', 'two', 'one']);
  assert.deepEqual(revisionLog([r1, r2, r3], r2.id).map((r) => r.message), ['two', 'one']);
  assert.throws(() => newProject('   '), /name/);
});

test('state diff reports added, removed and changed bodies', () => {
  const a = { bodies: [{ id: 'x', name: 'A' }, { id: 'y', name: 'B' }] };
  const b = { bodies: [{ id: 'x', name: 'A2' }, { id: 'z', name: 'C' }] };
  assert.deepEqual(diffStates(a, b), { added: ['z'], removed: ['y'], changed: ['x'] });
  assert.deepEqual(blobHashesOf({ bodies: [{ source: { hash: 'h1' } }, { source: { kind: 'box' } }] }), new Set(['h1']));
  assert.deepEqual(unreferencedBlobs(['h1', 'h2'], [{ state: { bodies: [{ source: { hash: 'h1' } }] } }]), ['h2']);
});

test('store: projects, revisions, restore and rename', async () => {
  const store = await freshStore();
  const { project } = await store.createProject('Bracket');
  await store.saveRevision(project.id, { bodies: [{ id: 'a', name: 'First' }] }, 'add first');
  await store.saveRevision(project.id, { bodies: [{ id: 'a', name: 'Second' }] }, 'rename');
  const log = await store.log(project.id);
  assert.deepEqual(log.map((r) => r.message), ['rename', 'add first', 'Project created']);
  const back = await store.restoreRevision(project.id, log[1].id);
  assert.equal(back.revision.state.bodies[0].name, 'First');
  assert.equal((await store.log(project.id))[0].message, 'Restored: add first');
  assert.equal((await store.log(project.id)).length, 4);
  await store.renameProject(project.id, '  Better name ');
  assert.equal((await store.getProject(project.id)).name, 'Better name');
  assert.equal((await store.listProjects()).length, 1);
  await assert.rejects(() => store.saveRevision('missing', {}, 'x'), /not found/);
  await assert.rejects(() => store.restoreRevision(project.id, 'missing'), /not found/);
});

test('store: identical blobs are stored once, unused blobs are collected', async () => {
  const store = await freshStore();
  const { project } = await store.createProject('Parts');
  const h1 = await store.putBlob(bytes('STEP DATA'));
  const h2 = await store.putBlob(bytes('STEP DATA'));
  const h3 = await store.putBlob(bytes('OTHER'));
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(new TextDecoder().decode(await store.getBlob(h1)), 'STEP DATA');
  await store.saveRevision(project.id, { bodies: [{ id: 'a', source: { type: 'step', hash: h1 } }] }, 'use h1');
  assert.equal(await store.collectGarbage(), 1);
  await assert.rejects(() => store.getBlob(h3), /missing/);
  assert.equal(new TextDecoder().decode(await store.getBlob(h1)), 'STEP DATA');
  await store.deleteProject(project.id);
  await assert.rejects(() => store.getBlob(h1), /missing/);
});

test('store: outputs are listed without their data and can be fetched or removed', async () => {
  const store = await freshStore();
  const { project } = await store.createProject('Out');
  const out = await store.addOutput(project.id, { kind: 'stl', name: 'part.stl', mime: 'model/stl', data: bytes('solid x') });
  assert.equal(out.size, 7);
  assert.equal('data' in out, false);
  assert.equal((await store.outputs(project.id)).length, 1);
  assert.equal((await store.allOutputs()).length, 1);
  assert.equal(new TextDecoder().decode((await store.getOutput(out.id)).data), 'solid x');
  await store.deleteOutput(out.id);
  assert.equal((await store.outputs(project.id)).length, 0);
});

test('project file: pack, unpack, import (with id clash) and corruption checks', async () => {
  const a = await freshStore();
  const { project } = await a.createProject('Shared');
  const hash = await a.putBlob(bytes('GEOMETRY'));
  await a.saveRevision(project.id, { bodies: [{ id: 'q', source: { type: 'step', hash } }] }, 'with part');
  const file = await packProject({
    project: await a.getProject(project.id),
    revisions: await a.revisions(project.id),
    blobs: await a.blobsFor(project.id),
  });
  const parsed = await unpackProject(file);
  assert.equal(parsed.project.name, 'Shared');
  assert.equal(parsed.revisions.length, 2);
  assert.equal(parsed.blobs.length, 1);

  const b = await freshStore();
  const imported = await b.importProject(parsed);
  assert.equal(imported.id, project.id);
  assert.equal((await b.log(imported.id)).length, 2);
  assert.equal(new TextDecoder().decode(await b.getBlob(hash)), 'GEOMETRY');
  const again = await b.importProject(parsed);
  assert.notEqual(again.id, imported.id);
  assert.match(again.name, /imported/);
  assert.equal((await b.log(again.id)).length, 2);
  assert.equal((await b.listProjects()).length, 2);

  await assert.rejects(() => unpackProject(bytes('nonsense that is long enough')), /not a CADbook/);
  await assert.rejects(() => unpackProject(file.slice(0, file.length - 3)), /truncated/);
  const damaged = file.slice();
  damaged[damaged.length - 1] ^= 0xff;
  await assert.rejects(() => unpackProject(damaged), /corrupted/);
});
