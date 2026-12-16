// Browser-side project storage in IndexedDB: projects, revisions, content-addressed blobs and
// generated outputs (reports, exports). Everything stays on the visitor's device.
import { blobHashesOf, makeRevision, newProject, revisionLog, sha256Hex, unreferencedBlobs, newId } from './revisions.js';

const DB_NAME = 'cadbook';
const STORES = {
  projects: { keyPath: 'id' },
  revisions: { keyPath: 'id', indexes: [['projectId', 'projectId']] },
  blobs: { keyPath: 'hash' },
  outputs: { keyPath: 'id', indexes: [['projectId', 'projectId']] },
};

function open(factory = globalThis.indexedDB, name = DB_NAME) {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [store, cfg] of Object.entries(STORES)) {
        const os = db.createObjectStore(store, { keyPath: cfg.keyPath });
        for (const [idx, path] of cfg.indexes ?? []) os.createIndex(idx, path);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const wrap = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export class Store {
  constructor(db) {
    this.db = db;
  }

  static async open(factory, name) {
    return new Store(await open(factory, name));
  }

  // Opens one transaction over the named stores and exposes `done`, which settles when it commits.
  tx(stores, mode = 'readonly') {
    const names = [].concat(stores);
    const t = this.db.transaction(names, mode);
    const handle = Object.fromEntries(names.map((name) => [name, t.objectStore(name)]));
    handle.done = new Promise((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
    return handle;
  }

  async listProjects() {
    const all = await wrap(this.db.transaction('projects').objectStore('projects').getAll());
    return all.sort((a, b) => b.updated - a.updated);
  }

  async getProject(id) {
    return wrap(this.db.transaction('projects').objectStore('projects').get(id));
  }

  async createProject(name, state = { bodies: [] }) {
    const project = newProject(name);
    await this.putProject(project);
    return this.saveRevision(project.id, state, 'Project created');
  }

  async putProject(project) {
    const t = this.tx('projects', 'readwrite');
    t.projects.put(project);
    await t.done;
    return project;
  }

  async renameProject(id, name) {
    const project = await this.getProject(id);
    if (!project) throw new Error('Project not found');
    project.name = String(name).trim().slice(0, 80) || project.name;
    project.updated = Date.now();
    return this.putProject(project);
  }

  async deleteProject(id) {
    const revisions = await this.revisions(id);
    const outputs = await this.outputs(id);
    const t = this.tx(['projects', 'revisions', 'outputs'], 'readwrite');
    t.projects.delete(id);
    revisions.forEach((r) => t.revisions.delete(r.id));
    outputs.forEach((o) => t.outputs.delete(o.id));
    await t.done;
    await this.collectGarbage();
  }

  async revisions(projectId) {
    return wrap(this.db.transaction('revisions').objectStore('revisions').index('projectId').getAll(projectId));
  }

  async log(projectId) {
    const project = await this.getProject(projectId);
    return revisionLog(await this.revisions(projectId), project?.head);
  }

  async saveRevision(projectId, state, message) {
    const project = await this.getProject(projectId);
    if (!project) throw new Error('Project not found');
    const revision = makeRevision(projectId, state, message, project.head);
    project.head = revision.id;
    project.updated = revision.ts;
    const t = this.tx(['projects', 'revisions'], 'readwrite');
    t.revisions.put(revision);
    t.projects.put(project);
    await t.done;
    return { project, revision };
  }

  // Moves head back to an older revision; later revisions stay in the history.
  async restoreRevision(projectId, revisionId) {
    const revision = (await this.revisions(projectId)).find((r) => r.id === revisionId);
    if (!revision) throw new Error('Revision not found');
    return this.saveRevision(projectId, revision.state, `Restored: ${revision.message}`);
  }

  async putBlob(data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const hash = await sha256Hex(bytes);
    const existing = await wrap(this.db.transaction('blobs').objectStore('blobs').getKey(hash));
    if (existing === undefined) {
      const t = this.tx('blobs', 'readwrite');
      t.blobs.put({ hash, size: bytes.byteLength, data: bytes.slice().buffer });
      await t.done;
    }
    return hash;
  }

  async getBlob(hash) {
    const row = await wrap(this.db.transaction('blobs').objectStore('blobs').get(hash));
    if (!row) throw new Error('A stored file is missing from this browser');
    return row.data;
  }

  async collectGarbage() {
    const keys = await wrap(this.db.transaction('blobs').objectStore('blobs').getAllKeys());
    const revisions = await wrap(this.db.transaction('revisions').objectStore('revisions').getAll());
    const doomed = unreferencedBlobs(keys, revisions);
    if (!doomed.length) return 0;
    const t = this.tx('blobs', 'readwrite');
    doomed.forEach((h) => t.blobs.delete(h));
    await t.done;
    return doomed.length;
  }

  async addOutput(projectId, { kind, name, mime, data, meta = {} }) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const row = { id: newId(), projectId, kind, name, mime, ts: Date.now(), size: bytes.byteLength, meta, data: bytes.slice().buffer };
    const t = this.tx('outputs', 'readwrite');
    t.outputs.put(row);
    await t.done;
    const { data: _data, ...summary } = row;
    return summary;
  }

  async outputs(projectId) {
    const rows = await wrap(this.db.transaction('outputs').objectStore('outputs').index('projectId').getAll(projectId));
    return rows.map(({ data, ...rest }) => rest).sort((a, b) => b.ts - a.ts);
  }

  async allOutputs() {
    const rows = await wrap(this.db.transaction('outputs').objectStore('outputs').getAll());
    return rows.map(({ data, ...rest }) => rest).sort((a, b) => b.ts - a.ts);
  }

  async getOutput(id) {
    return wrap(this.db.transaction('outputs').objectStore('outputs').get(id));
  }

  async deleteOutput(id) {
    const t = this.tx('outputs', 'readwrite');
    t.outputs.delete(id);
    await t.done;
  }

  // Used by .cadbook export: every blob referenced by any revision of the project.
  async blobsFor(projectId) {
    const hashes = new Set();
    for (const r of await this.revisions(projectId)) for (const h of blobHashesOf(r.state)) hashes.add(h);
    return Promise.all([...hashes].map(async (hash) => ({ hash, data: await this.getBlob(hash) })));
  }

  async importProject({ project, revisions, blobs }) {
    const exists = await this.getProject(project.id);
    const imported = exists ? { ...project, id: newId(), name: `${project.name} (imported)` } : project;
    const idMap = new Map();
    if (exists) revisions.forEach((r) => idMap.set(r.id, newId()));
    for (const blob of blobs) await this.putBlob(blob.data);
    const t = this.tx(['projects', 'revisions'], 'readwrite');
    for (const r of revisions)
      t.revisions.put({ ...r, id: idMap.get(r.id) ?? r.id, projectId: imported.id, parentId: idMap.get(r.parentId) ?? r.parentId });
    imported.head = idMap.get(project.head) ?? project.head;
    t.projects.put(imported);
    await t.done;
    return imported;
  }
}
