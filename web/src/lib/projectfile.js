// The .cadbook project file: a header (project, revisions, blob table) followed by raw blob bytes.
// Layout: 8-byte magic | u32 header length | header JSON | blob bytes.
import { sha256Hex } from './revisions.js';

const MAGIC = new TextEncoder().encode('CADBOOK1');

export async function packProject({ project, revisions, blobs }) {
  const table = [];
  let offset = 0;
  for (const blob of blobs) {
    table.push({ hash: blob.hash, size: blob.data.byteLength, offset });
    offset += blob.data.byteLength;
  }
  const header = new TextEncoder().encode(JSON.stringify({ format: 1, project, revisions, blobs: table }));
  const out = new Uint8Array(MAGIC.length + 4 + header.length + offset);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(MAGIC.length, header.length, true);
  out.set(header, MAGIC.length + 4);
  let at = MAGIC.length + 4 + header.length;
  for (const blob of blobs) {
    out.set(new Uint8Array(blob.data), at);
    at += blob.data.byteLength;
  }
  return out;
}

export async function unpackProject(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < MAGIC.length + 4 || !MAGIC.every((b, i) => bytes[i] === b)) throw new Error('This is not a CADbook project file');
  const headerLength = new DataView(bytes.buffer, bytes.byteOffset).getUint32(MAGIC.length, true);
  const start = MAGIC.length + 4;
  if (start + headerLength > bytes.length) throw new Error('The project file is truncated');
  let header;
  try {
    header = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + headerLength)));
  } catch {
    throw new Error('The project file header is damaged');
  }
  if (header.format !== 1) throw new Error(`Unsupported project file format ${header.format}`);
  const base = start + headerLength;
  const blobs = [];
  for (const entry of header.blobs) {
    if (base + entry.offset + entry.size > bytes.length) throw new Error('The project file is truncated');
    const data = bytes.slice(base + entry.offset, base + entry.offset + entry.size);
    if ((await sha256Hex(data)) !== entry.hash) throw new Error('A part inside the project file is corrupted');
    blobs.push({ hash: entry.hash, data: data.buffer });
  }
  return { project: header.project, revisions: header.revisions, blobs };
}
