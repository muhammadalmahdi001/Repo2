// FEA-005: CalculiX adapter. Requires the `ccx` command (set CCX_BIN to override).
// Units: mm, N, MPa. Face x=0 is fixed, uniform traction acts on face x=length.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { EDGES } from './quadratic.js';

const run = promisify(execFile);
const FACES = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 2, 3],
  [1, 2, 3],
];

// Consistent nodal loads: each midside node of a loaded face takes one third of its area.
function endLoads({ nodes, tets }, { length, width, height, force }) {
  const loads = new Map();
  for (const tet of tets)
    for (const face of FACES) {
      if (!face.every((i) => Math.abs(nodes[tet[i]][0] - length) < 1e-6)) continue;
      const [p, q, r] = face.map((i) => nodes[tet[i]]);
      const u = q.map((v, k) => v - p[k]);
      const v = r.map((x, k) => x - p[k]);
      const area =
        Math.hypot(
          u[1] * v[2] - u[2] * v[1],
          u[2] * v[0] - u[0] * v[2],
          u[0] * v[1] - u[1] * v[0],
        ) / 2;
      EDGES.forEach(([i, j], e) => {
        if (!face.includes(i) || !face.includes(j)) return;
        const node = tet[4 + e];
        const total = loads.get(node) ?? [0, 0, 0];
        loads.set(
          node,
          total.map((t, k) => t + (force[k] * area) / (3 * width * height)),
        );
      });
    }
  return loads;
}

export function toInp(mesh, input) {
  const { nodes, tets } = mesh;
  const fixed = nodes.flatMap(([x], i) => (Math.abs(x) < 1e-6 ? [i + 1] : []));
  const loads = [...endLoads(mesh, input)].flatMap(([node, f]) =>
    f.flatMap((value, k) => (value ? [`${node + 1}, ${k + 1}, ${value.toPrecision(12)}`] : [])),
  );
  return [
    '*NODE, NSET=NALL',
    ...nodes.map((p, i) => `${i + 1}, ${p.map((v) => v.toPrecision(12)).join(', ')}`),
    '*ELEMENT, TYPE=C3D10, ELSET=EALL',
    ...tets.map((t, i) => `${i + 1}, ${t.map((n) => n + 1).join(', ')}`),
    '*NSET, NSET=FIXED',
    ...fixed.map(String),
    '*MATERIAL, NAME=USER',
    '*ELASTIC',
    `${input.E}, ${input.nu}`,
    '*SOLID SECTION, ELSET=EALL, MATERIAL=USER',
    '*BOUNDARY',
    'FIXED, 1, 3',
    '*STEP',
    '*STATIC',
    '*CLOAD',
    ...loads,
    '*NODE PRINT, NSET=NALL',
    'U',
    '*EL PRINT, ELSET=EALL',
    'S',
    '*END STEP',
    '',
  ].join('\n');
}

// Reads displacements and integration point stresses from a CalculiX .dat file.
export function parseDat(text) {
  let block = '';
  let maxDisplacement = 0;
  let maxVonMises = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.includes('displacements')) block = 'u';
    else if (line.includes('stresses')) block = 's';
    const v = line.trim().split(/\s+/).map(Number);
    if (!v.every(Number.isFinite)) continue;
    if (block === 'u' && v.length === 4)
      maxDisplacement = Math.max(maxDisplacement, Math.hypot(v[1], v[2], v[3]));
    if (block === 's' && v.length === 8) {
      const [, , x, y, z, xy, xz, yz] = v;
      const normal = ((x - y) ** 2 + (y - z) ** 2 + (z - x) ** 2) / 2;
      const value = Math.sqrt(normal + 3 * (xy ** 2 + xz ** 2 + yz ** 2));
      maxVonMises = Math.max(maxVonMises, value);
    }
  }
  if (!maxDisplacement) throw new Error('no displacements in CalculiX output');
  return { maxDisplacement, maxVonMises };
}

export async function solveCalculix(mesh, input, binary = process.env.CCX_BIN ?? 'ccx') {
  const folder = await mkdtemp(join(tmpdir(), 'cadbook-'));
  try {
    await writeFile(join(folder, 'job.inp'), toInp(mesh, input));
    await run(binary, ['-i', 'job'], { cwd: folder, timeout: 120000, maxBuffer: 1 << 24 });
    return parseDat(await readFile(join(folder, 'job.dat'), 'utf8'));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
