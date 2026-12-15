// CAD-002: parametric parts built with the Gmsh OpenCASCADE kernel, meshed and solved.
// Units: mm, N, MPa. Meshing needs `gmsh`; solving needs `ccx`.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parseMsh } from './gmsh.js';
import { orient } from './orient.js';
import { parseDat } from './calculix.js';
import { boundaryFaces, tractionLoads, massProperties, boundingBox } from './meshtools.js';

const run = promisify(execFile);
const EPS = 1e-6;
const near = (a, b) => Math.abs(a - b) < 1e-4;
const circle = (r) => Math.PI * r * r;

function need(condition, message) {
  if (!condition) throw new Error(message);
}

// ------------------------------------------------------------ script helpers
const box = (id, x, y, z, dx, dy, dz) =>
  `Box(${id}) = {${x}, ${y}, ${z}, ${dx}, ${dy}, ${dz}};`;

const cylinder = (id, [x, y, z], [dx, dy, dz], r) =>
  `Cylinder(${id}) = {${x}, ${y}, ${z}, ${dx}, ${dy}, ${dz}, ${r}};`;

const volumes = (ids) => `Volume{${ids.join(', ')}}; Delete;`;

const subtract = (result, from, tools) =>
  `BooleanDifference(${result}) = { ${volumes(from)} }{ ${volumes(tools)} };`;

const unite = (result, first, others) =>
  `BooleanUnion(${result}) = { ${volumes(first)} }{ ${volumes(others)} };`;

// ------------------------------------------------------------ parts
// Every part is fixed on one region and loaded on another.
export const PARTS = {
  plate: {
    title: 'Plate with holes',
    defaults: { length: 100, width: 40, thickness: 5, holeRadius: 5, holes: 2 },
    check(p) {
      need(Number.isInteger(p.holes) && p.holes >= 1 && p.holes <= 8, 'holes must be 1 to 8');
      need(2 * p.holeRadius < p.width, 'hole is wider than the plate');
      need(p.length / (p.holes + 1) > 2 * p.holeRadius, 'holes overlap');
    },
    script(p) {
      const ids = Array.from({ length: p.holes }, (_, i) => i + 2);
      return [
        box(1, 0, 0, 0, p.length, p.width, p.thickness),
        ...ids.map((id, i) => {
          const x = (p.length * (i + 1)) / (p.holes + 1);
          return cylinder(id, [x, p.width / 2, -1], [0, 0, p.thickness + 2], p.holeRadius);
        }),
        subtract(100, [1], ids),
      ];
    },
    volume: (p) => p.thickness * (p.length * p.width - p.holes * circle(p.holeRadius)),
    fixed: ([x]) => near(x, 0),
    loaded: ([x], p) => near(x, p.length),
  },

  lbracket: {
    title: 'L bracket with mounting holes',
    defaults: { length: 60, width: 40, height: 50, thickness: 6, holeRadius: 4 },
    check(p) {
      need(p.thickness < Math.min(p.length, p.height), 'thickness is too large');
      need(4 * p.holeRadius < p.width, 'holes do not fit across the width');
      need(p.length - p.thickness > 3 * p.holeRadius, 'holes do not fit on the base');
    },
    script(p) {
      const x = (p.length + p.thickness) / 2;
      return [
        box(1, 0, 0, 0, p.length, p.width, p.thickness),
        box(2, 0, 0, 0, p.thickness, p.width, p.height),
        unite(3, [1], [2]),
        cylinder(4, [x, p.width / 4, -1], [0, 0, p.thickness + 2], p.holeRadius),
        cylinder(5, [x, (3 * p.width) / 4, -1], [0, 0, p.thickness + 2], p.holeRadius),
        subtract(100, [3], [4, 5]),
      ];
    },
    volume: (p) =>
      p.thickness * p.width * (p.length + p.height - p.thickness) -
      2 * circle(p.holeRadius) * p.thickness,
    fixed: ([x]) => near(x, 0),
    loaded: ([x], p) => near(x, p.length),
  },

  tube: {
    title: 'Round tube',
    defaults: { length: 100, outerRadius: 10, innerRadius: 7 },
    check(p) {
      need(p.innerRadius < p.outerRadius, 'inner radius must be below outer radius');
    },
    script: (p) => [
      cylinder(1, [0, 0, 0], [p.length, 0, 0], p.outerRadius),
      cylinder(2, [0, 0, 0], [p.length, 0, 0], p.innerRadius),
      subtract(100, [1], [2]),
    ],
    volume: (p) => (circle(p.outerRadius) - circle(p.innerRadius)) * p.length,
    fixed: ([x]) => near(x, 0),
    loaded: ([x], p) => near(x, p.length),
  },

  shaft: {
    title: 'Stepped shaft',
    defaults: { firstLength: 60, firstRadius: 12, secondLength: 40, secondRadius: 8 },
    check(p) {
      need(p.secondRadius < p.firstRadius, 'second step must be smaller than the first');
    },
    script: (p) => [
      cylinder(1, [0, 0, 0], [p.firstLength, 0, 0], p.firstRadius),
      cylinder(2, [p.firstLength, 0, 0], [p.secondLength, 0, 0], p.secondRadius),
      unite(100, [1], [2]),
    ],
    volume: (p) =>
      circle(p.firstRadius) * p.firstLength + circle(p.secondRadius) * p.secondLength,
    fixed: ([x]) => near(x, 0),
    loaded: ([x], p) => near(x, p.firstLength + p.secondLength),
  },

  flange: {
    title: 'Bolted flange',
    defaults: {
      outerRadius: 40,
      boreRadius: 15,
      thickness: 8,
      boltCircle: 28,
      boltRadius: 4,
      bolts: 6,
    },
    check(p) {
      need(Number.isInteger(p.bolts) && p.bolts >= 3 && p.bolts <= 12, 'bolts must be 3 to 12');
      need(p.boltCircle - p.boltRadius > p.boreRadius, 'bolt holes cut the bore');
      need(p.boltCircle + p.boltRadius < p.outerRadius, 'bolt holes cut the rim');
      need(
        2 * p.boltCircle * Math.sin(Math.PI / p.bolts) > 2 * p.boltRadius,
        'bolt holes overlap',
      );
    },
    script(p) {
      const axis = [0, 0, p.thickness + 2];
      const ids = Array.from({ length: p.bolts }, (_, i) => i + 3);
      return [
        cylinder(1, [0, 0, 0], [0, 0, p.thickness], p.outerRadius),
        cylinder(2, [0, 0, -1], axis, p.boreRadius),
        ...ids.map((id, i) => {
          const t = (2 * Math.PI * i) / p.bolts;
          const at = [p.boltCircle * Math.cos(t), p.boltCircle * Math.sin(t), -1];
          return cylinder(id, at, axis, p.boltRadius);
        }),
        subtract(100, [1], [2, ...ids]),
      ];
    },
    volume: (p) =>
      p.thickness *
      (circle(p.outerRadius) - circle(p.boreRadius) - p.bolts * circle(p.boltRadius)),
    // Held at the bolt holes, loaded on the top face.
    fixed([x, y], p) {
      for (let i = 0; i < p.bolts; i++) {
        const t = (2 * Math.PI * i) / p.bolts;
        const d = Math.hypot(x - p.boltCircle * Math.cos(t), y - p.boltCircle * Math.sin(t));
        if (Math.abs(d - p.boltRadius) < 1e-3) return true;
      }
      return false;
    },
    loaded: ([, , z], p) => near(z, p.thickness),
  },

  channel: {
    title: 'U channel',
    defaults: { length: 120, width: 40, height: 25, thickness: 4 },
    check(p) {
      need(2 * p.thickness < p.width && p.thickness < p.height, 'thickness is too large');
    },
    script(p) {
      const t = p.thickness;
      return [
        box(1, 0, 0, 0, p.length, p.width, p.height),
        box(2, -1, t, t, p.length + 2, p.width - 2 * t, p.height),
        subtract(100, [1], [2]),
      ];
    },
    volume: (p) =>
      p.length * (p.width * p.height - (p.width - 2 * p.thickness) * (p.height - p.thickness)),
    fixed: ([x]) => near(x, 0),
    loaded: ([x], p) => near(x, p.length),
  },

  housing: {
    title: 'Open gearbox housing with two bearing bores',
    defaults: { length: 100, width: 70, height: 60, wall: 6, boreRadius: 12 },
    check(p) {
      need(2 * p.wall < Math.min(p.length, p.width), 'wall is too thick');
      need(p.boreRadius < p.width / 2 - p.wall, 'bore is too wide');
      need(p.boreRadius < p.height / 2 - p.wall, 'bore is too tall');
    },
    script(p) {
      const t = p.wall;
      return [
        box(1, 0, 0, 0, p.length, p.width, p.height),
        box(2, t, t, t, p.length - 2 * t, p.width - 2 * t, p.height),
        subtract(3, [1], [2]),
        cylinder(4, [-1, p.width / 2, p.height / 2], [p.length + 2, 0, 0], p.boreRadius),
        subtract(100, [3], [4]),
      ];
    },
    volume: (p) =>
      p.length * p.width * p.height -
      (p.length - 2 * p.wall) * (p.width - 2 * p.wall) * (p.height - p.wall) -
      2 * circle(p.boreRadius) * p.wall,
    // Bolted down on the floor, loaded on the rim.
    fixed: ([, , z]) => near(z, 0),
    loaded: ([, , z], p) => near(z, p.height),
  },
};

// ------------------------------------------------------------ parameters
export function resolveParameters(name, overrides = {}) {
  need(Object.hasOwn(PARTS, name), `unknown part: ${name}`);
  const part = PARTS[name];
  for (const key of Object.keys(overrides))
    need(Object.hasOwn(part.defaults, key), `unknown parameter: ${key}`);
  const p = { ...part.defaults, ...overrides };
  for (const [key, value] of Object.entries(p))
    need(Number.isFinite(value) && value > EPS && value <= 1e5, `${key} must be positive`);
  part.check(p);
  return p;
}

export function listParts() {
  return Object.entries(PARTS).map(([name, { title, defaults }]) => ({
    name,
    title,
    defaults,
  }));
}

export function partScript(name, overrides, size = 4) {
  need(Number.isFinite(size) && size >= 0.5, 'mesh size must be at least 0.5 mm');
  const p = resolveParameters(name, overrides);
  return [
    'SetFactory("OpenCASCADE");',
    ...PARTS[name].script(p),
    `Mesh.MeshSizeMax = ${size};`,
    'Mesh.MeshSizeFromCurvature = 32;',
    'Mesh.ElementOrder = 2;',
    'Mesh.SecondOrderLinear = 1;',
    '',
  ].join('\n');
}

// ------------------------------------------------------------ Gmsh
async function inFolder(work) {
  const folder = await mkdtemp(join(tmpdir(), 'cadbook-'));
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const gmsh = (args) =>
  run(process.env.GMSH_BIN ?? 'gmsh', args, { timeout: 120000, maxBuffer: 1 << 24 });

// Drops nodes that no element uses (arc centres and the like), which would break a solver.
export function compact({ nodes, tets }) {
  const map = new Map();
  const kept = [];
  const renumbered = tets.map((t) =>
    t.map((i) => {
      if (!map.has(i)) {
        map.set(i, kept.length);
        kept.push(nodes[i]);
      }
      return map.get(i);
    }),
  );
  return { nodes: kept, tets: renumbered };
}

export function meshPart(name, overrides, size) {
  const script = partScript(name, overrides, size);
  return inFolder(async (folder) => {
    const geo = join(folder, 'part.geo');
    const msh = join(folder, 'part.msh');
    await writeFile(geo, script);
    await gmsh([geo, '-3', '-format', 'msh22', '-o', msh]);
    const mesh = orient(compact(parseMsh(await readFile(msh, 'utf8'))));
    need(mesh.tets.length <= 200000, 'mesh too large, increase the mesh size');
    return mesh;
  });
}

// Returns the text of a STEP file for the exact CAD solid.
export function exportStep(name, overrides) {
  const script = partScript(name, overrides);
  return inFolder(async (folder) => {
    const geo = join(folder, 'part.geo');
    const step = join(folder, 'part.step');
    await writeFile(geo, script);
    await gmsh([geo, '-0', '-o', step]);
    return readFile(step, 'utf8');
  });
}

// ------------------------------------------------------------ analysis
export function inputDeck(mesh, fixedNodes, loads, { E, nu }) {
  return [
    '*NODE, NSET=NALL',
    ...mesh.nodes.map((p, i) => `${i + 1}, ${p.map((v) => v.toPrecision(12)).join(', ')}`),
    '*ELEMENT, TYPE=C3D10, ELSET=EALL',
    ...mesh.tets.map((t, i) => `${i + 1}, ${t.map((n) => n + 1).join(', ')}`),
    '*NSET, NSET=FIXED',
    ...fixedNodes.map((i) => `${i + 1}`),
    '*MATERIAL, NAME=USER',
    '*ELASTIC',
    `${E}, ${nu}`,
    '*SOLID SECTION, ELSET=EALL, MATERIAL=USER',
    '*BOUNDARY',
    'FIXED, 1, 3',
    '*STEP',
    '*STATIC',
    '*CLOAD',
    ...[...loads].flatMap(([node, force]) =>
      force.flatMap((value, k) =>
        value ? [`${node + 1}, ${k + 1}, ${value.toPrecision(12)}`] : [],
      ),
    ),
    '*NODE PRINT, NSET=NALL',
    'U',
    '*EL PRINT, ELSET=EALL',
    'S',
    '*END STEP',
    '',
  ].join('\n');
}

export function solveDeck(deck) {
  return inFolder(async (folder) => {
    await writeFile(join(folder, 'job.inp'), deck);
    await run(process.env.CCX_BIN ?? 'ccx', ['-i', 'job'], {
      cwd: folder,
      timeout: 300000,
      maxBuffer: 1 << 26,
    });
    return parseDat(await readFile(join(folder, 'job.dat'), 'utf8'));
  });
}

export async function analyzePart({ name, parameters, size, E, nu, force, density }) {
  need(Number.isFinite(E) && E > 0, 'E must be positive');
  need(Number.isFinite(nu) && nu >= 0 && nu < 0.5, 'nu must be in [0, 0.5)');
  need(Array.isArray(force) && force.length === 3 && force.every(Number.isFinite), 'bad force');
  const p = resolveParameters(name, parameters);
  const part = PARTS[name];
  const mesh = await meshPart(name, parameters, size);
  const fixed = mesh.nodes.flatMap((node, i) => (part.fixed(node, p) ? [i] : []));
  const faces = boundaryFaces(mesh).filter((face) =>
    face.corners.every((i) => part.loaded(mesh.nodes[i], p)),
  );
  need(fixed.length >= 3, 'no supported region found');
  need(faces.length > 0, 'no loaded faces found');
  const deck = inputDeck(mesh, fixed, tractionLoads(faces, force), { E, nu });
  const results = await solveDeck(deck);
  return {
    part: name,
    parameters: p,
    nodes: mesh.nodes.length,
    elements: mesh.tets.length,
    size: boundingBox(mesh.nodes).size,
    exactVolume: part.volume(p),
    ...(density ? { massProperties: massProperties(mesh, density) } : {}),
    ...results,
  };
}
