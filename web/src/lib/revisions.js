// Project snapshots with content-addressed blobs. Pure functions, no browser APIs except Web Crypto.
export async function sha256Hex(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const newId = () => globalThis.crypto.randomUUID();

export function newProject(name, now = Date.now()) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) throw new Error('A project needs a name');
  return { id: newId(), name: trimmed.slice(0, 80), created: now, updated: now, head: null };
}

export function makeRevision(projectId, state, message, parentId = null, now = Date.now()) {
  return {
    id: newId(),
    projectId,
    parentId,
    ts: now,
    message: String(message || 'Saved').slice(0, 200),
    state: JSON.parse(JSON.stringify(state)),
  };
}

// Newest first, following parent links from the head.
export function revisionLog(revisions, headId) {
  const byId = new Map(revisions.map((r) => [r.id, r]));
  const out = [];
  const seen = new Set();
  for (let r = byId.get(headId); r && !seen.has(r.id); r = byId.get(r.parentId)) {
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

export function diffStates(a, b) {
  const index = (s) => new Map((s?.bodies ?? []).map((body) => [body.id, body]));
  const before = index(a);
  const after = index(b);
  const sig = (v) => JSON.stringify(v);
  const added = [...after.keys()].filter((id) => !before.has(id));
  const removed = [...before.keys()].filter((id) => !after.has(id));
  const changed = [...after.keys()].filter((id) => before.has(id) && sig(before.get(id)) !== sig(after.get(id)));
  return { added, removed, changed };
}

export function blobHashesOf(state) {
  const hashes = new Set();
  for (const body of state?.bodies ?? []) if (body.source?.hash) hashes.add(body.source.hash);
  return hashes;
}

export function unreferencedBlobs(allHashes, revisions) {
  const used = new Set();
  for (const r of revisions) for (const h of blobHashesOf(r.state)) used.add(h);
  return [...allHashes].filter((h) => !used.has(h));
}
