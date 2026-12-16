// Mesh-only bodies: STL parsing and writing, welding and mass properties. Pure functions.
const finite = (values) => {
  for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) return false;
  return true;
};

export function parseStl(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 20) throw new Error('This file is too small to be an STL');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declared = bytes.byteLength >= 84 ? view.getUint32(80, true) : 0;
  let positions;
  if (declared > 0 && bytes.byteLength === 84 + 50 * declared) {
    positions = new Float32Array(declared * 9);
    for (let t = 0; t < declared; t++) {
      const base = 84 + 50 * t + 12;
      for (let k = 0; k < 9; k++) positions[9 * t + k] = view.getFloat32(base + 4 * k, true);
    }
  } else {
    const text = new TextDecoder().decode(bytes);
    const numbers = [];
    const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
    let match;
    while ((match = re.exec(text))) numbers.push(+match[1], +match[2], +match[3]);
    if (!numbers.length || numbers.length % 9) throw new Error('This STL has no complete triangles');
    positions = Float32Array.from(numbers);
  }
  if (!finite(positions)) throw new Error('This STL contains invalid numbers');
  return weld(positions);
}

// Merges coincident corners and drops zero-area triangles. Input: 9 numbers per triangle.
export function weld(positions) {
  const corners = positions.length / 3;
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < corners; i++)
    for (let k = 0; k < 3; k++) {
      const v = positions[3 * i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  const extent = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-9);
  const q = Math.max(extent * 1e-6, 1e-9);
  const lookup = new Map();
  const out = [];
  const map = new Uint32Array(corners);
  for (let i = 0; i < corners; i++) {
    const x = positions[3 * i];
    const y = positions[3 * i + 1];
    const z = positions[3 * i + 2];
    const key = `${Math.round(x / q)},${Math.round(y / q)},${Math.round(z / q)}`;
    let id = lookup.get(key);
    if (id === undefined) {
      id = out.length / 3;
      lookup.set(key, id);
      out.push(x, y, z);
    }
    map[i] = id;
  }
  const remap = new Map();
  const compact = [];
  const keep = [];
  for (let t = 0; t < corners; t += 3) {
    const ids = [map[t], map[t + 1], map[t + 2]];
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue;
    for (const id of ids) {
      if (!remap.has(id)) {
        remap.set(id, compact.length / 3);
        compact.push(out[3 * id], out[3 * id + 1], out[3 * id + 2]);
      }
      keep.push(remap.get(id));
    }
  }
  if (!keep.length) throw new Error('This STL has only degenerate triangles');
  return { positions: Float32Array.from(compact), indices: Uint32Array.from(keep) };
}

export function meshProperties({ positions, indices }) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], positions[i + k]);
      max[k] = Math.max(max[k], positions[i + k]);
    }
  let area = 0;
  let volume = 0;
  const moment = [0, 0, 0];
  const edges = new Map();
  const vertexCount = positions.length / 3;
  const P = (i) => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
  for (let t = 0; t < indices.length; t += 3) {
    const ids = [indices[t], indices[t + 1], indices[t + 2]];
    const [a, b, c] = ids.map(P);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    area += Math.hypot(...n) / 2;
    const v6 = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    volume += v6 / 6;
    for (let k = 0; k < 3; k++) moment[k] += (v6 / 24) * (a[k] + b[k] + c[k]);
    for (let e = 0; e < 3; e++) {
      const p = ids[e];
      const q = ids[(e + 1) % 3];
      const key = p < q ? p * vertexCount + q : q * vertexCount + p;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let closed = true;
  for (const count of edges.values()) if (count !== 2) closed = false;
  const sign = volume < 0 ? -1 : 1;
  return {
    bounds: [min, max],
    area,
    volume: Math.abs(volume),
    centerOfMass: Math.abs(volume) > 1e-12 ? moment.map((m) => m / volume) : null,
    closed,
    outwardNormals: sign > 0,
    triangles: indices.length / 3,
    vertices: vertexCount,
  };
}

function facetNormal(positions, a, b, c) {
  const u = [0, 1, 2].map((k) => positions[3 * b + k] - positions[3 * a + k]);
  const w = [0, 1, 2].map((k) => positions[3 * c + k] - positions[3 * a + k]);
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const len = Math.hypot(...n) || 1;
  return n.map((v) => v / len);
}

export function writeStlBinary({ positions, indices }, header = 'CADbook binary STL') {
  const count = indices.length / 3;
  const out = new ArrayBuffer(84 + 50 * count);
  const view = new DataView(out);
  for (let i = 0; i < Math.min(80, header.length); i++) view.setUint8(i, header.charCodeAt(i) & 127);
  view.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    const ids = [indices[3 * t], indices[3 * t + 1], indices[3 * t + 2]];
    const base = 84 + 50 * t;
    facetNormal(positions, ...ids).forEach((v, k) => view.setFloat32(base + 4 * k, v, true));
    ids.forEach((id, c) => {
      for (let k = 0; k < 3; k++) view.setFloat32(base + 12 + 12 * c + 4 * k, positions[3 * id + k], true);
    });
  }
  return new Uint8Array(out);
}

export function writeStlAscii({ positions, indices }, name = 'cadbook') {
  const lines = [`solid ${name}`];
  for (let t = 0; t < indices.length; t += 3) {
    const ids = [indices[t], indices[t + 1], indices[t + 2]];
    lines.push(`facet normal ${facetNormal(positions, ...ids).join(' ')}`, 'outer loop');
    for (const id of ids) lines.push(`vertex ${positions[3 * id]} ${positions[3 * id + 1]} ${positions[3 * id + 2]}`);
    lines.push('endloop', 'endfacet');
  }
  lines.push(`endsolid ${name}`);
  return new TextEncoder().encode(`${lines.join('\n')}\n`);
}

// Concatenates several indexed meshes into one.
export function mergeMeshes(meshes) {
  const positions = [];
  const indices = [];
  let offset = 0;
  for (const m of meshes) {
    for (let i = 0; i < m.positions.length; i++) positions.push(m.positions[i]);
    for (let i = 0; i < m.indices.length; i++) indices.push(m.indices[i] + offset);
    offset += m.positions.length / 3;
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}
