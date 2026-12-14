// MSH-001: Gmsh adapter. Requires the `gmsh` command (set GMSH_BIN to override).
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export function boxGeo({ length, width, height }, size) {
  for (const v of [length, width, height, size])
    if (!(Number.isFinite(v) && v > 0)) throw new Error('dimensions and size must be positive');
  return [
    'SetFactory("OpenCASCADE");',
    `Box(1) = {0, 0, 0, ${length}, ${width}, ${height}};`,
    `Mesh.MeshSizeMin = ${size};`,
    `Mesh.MeshSizeMax = ${size};`,
    'Mesh.ElementOrder = 2;',
    'Mesh.SecondOrderLinear = 1;',
    '',
  ].join('\n');
}

// Reads an ASCII MSH 2.2 file and keeps the 10-node tetrahedra (type 11).
export function parseMsh(text) {
  const lines = text.split(/\r?\n/);
  const section = (name) => {
    const start = lines.indexOf(`$${name}`);
    if (start < 0) throw new Error(`missing $${name}`);
    const count = Number(lines[start + 1]);
    return lines.slice(start + 2, start + 2 + count).map((l) => l.trim().split(/\s+/).map(Number));
  };
  const index = new Map();
  const nodes = section('Nodes').map(([id, x, y, z], i) => {
    index.set(id, i);
    return [x, y, z];
  });
  const tets = section('Elements')
    .filter((e) => e[1] === 11)
    .map((e) => {
      const n = e.slice(3 + e[2]).map((id) => index.get(id));
      // Gmsh lists edge 2-3 before edge 1-3; CADbook uses the opposite order.
      [n[8], n[9]] = [n[9], n[8]];
      return n;
    });
  if (!tets.length) throw new Error('no 10-node tetrahedra in mesh');
  return { nodes, tets };
}

export async function gmshBoxMesh(dimensions, size, binary = process.env.GMSH_BIN ?? 'gmsh') {
  const folder = await mkdtemp(join(tmpdir(), 'cadbook-'));
  try {
    const geo = join(folder, 'box.geo');
    const msh = join(folder, 'box.msh');
    await writeFile(geo, boxGeo(dimensions, size));
    await run(binary, [geo, '-3', '-format', 'msh22', '-o', msh], { timeout: 60000 });
    return parseMsh(await readFile(msh, 'utf8'));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
