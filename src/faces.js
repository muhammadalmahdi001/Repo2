import { meshPart, inputDeck, solveDeck } from './parts.js';
import { boundaryFaces, tractionLoads, pressureLoads, dot } from './meshtools.js';

const fail = (condition, message) => {
  if (condition) throw new Error(message);
};

// Joins neighbouring triangles whose normals differ by less than maxAngle degrees,
// so a flat face or a smooth curved face becomes one selectable group.
export function groupFaces(faces, maxAngle = 30) {
  const limit = Math.cos((maxAngle * Math.PI) / 180);
  const edges = new Map();
  const edgeKeys = faces.map(({ corners }) =>
    corners.map((a, i) => {
      const b = corners[(i + 1) % 3];
      return a < b ? `${a}-${b}` : `${b}-${a}`;
    }),
  );
  edgeKeys.forEach((keys, face) => {
    for (const key of keys) {
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push(face);
    }
  });
  const group = new Array(faces.length).fill(-1);
  let count = 0;
  for (let seed = 0; seed < faces.length; seed += 1) {
    if (group[seed] >= 0) continue;
    group[seed] = count;
    const stack = [seed];
    while (stack.length) {
      const face = stack.pop();
      for (const key of edgeKeys[face])
        for (const next of edges.get(key)) {
          if (group[next] >= 0 || dot(faces[face].normal, faces[next].normal) < limit) continue;
          group[next] = count;
          stack.push(next);
        }
    }
    count += 1;
  }
  return { group, count };
}

export async function partSurface({ name, parameters, size }) {
  const mesh = await meshPart(name, parameters, size);
  const faces = boundaryFaces(mesh);
  const { group, count } = groupFaces(faces);
  const areas = new Array(count).fill(0);
  faces.forEach((face, i) => (areas[group[i]] += face.area));
  return {
    nodes: mesh.nodes,
    triangles: faces.map((face, i) => [...face.corners, group[i]]),
    areas,
  };
}

export function checkSetup({ E, nu, fixed, loads }) {
  fail(!(Number.isFinite(E) && E > 0), 'E must be positive');
  fail(!(Number.isFinite(nu) && nu >= 0 && nu < 0.5), 'nu must be in [0, 0.5)');
  fail(!Array.isArray(fixed) || !fixed.length, 'select at least one supported face');
  fail(!Array.isArray(loads) || !loads.length, 'add at least one load');
  for (const load of loads) {
    const force =
      Array.isArray(load?.force) &&
      load.force.length === 3 &&
      load.force.every(Number.isFinite);
    fail(!force && !Number.isFinite(load?.pressure), 'each load needs a force or a pressure');
    fail(fixed.includes(load.group), 'a face cannot be both supported and loaded');
  }
}

export function setupConditions(mesh, { fixed, loads }) {
  const faces = boundaryFaces(mesh);
  const { group, count } = groupFaces(faces);
  const pick = (id) => {
    fail(!Number.isInteger(id) || id < 0 || id >= count, `unknown face: ${id}`);
    return faces.filter((_, i) => group[i] === id);
  };
  const supported = new Set(
    fixed.flatMap((id) => pick(id).flatMap((f) => [...f.corners, ...f.mids])),
  );
  const total = new Map();
  for (const load of loads) {
    const selected = pick(load.group);
    const nodal = load.force
      ? tractionLoads(selected, load.force)
      : pressureLoads(selected, load.pressure);
    for (const [node, vector] of nodal) {
      const previous = total.get(node) ?? [0, 0, 0];
      total.set(
        node,
        previous.map((value, axis) => value + vector[axis]),
      );
    }
  }
  return { fixedNodes: [...supported], loads: total };
}

export async function analyzeSetup(setup) {
  checkSetup(setup);
  const { name, parameters, size, E, nu } = setup;
  const mesh = await meshPart(name, parameters, size);
  const { fixedNodes, loads } = setupConditions(mesh, setup);
  const results = await solveDeck(inputDeck(mesh, fixedNodes, loads, { E, nu }));
  return { part: name, nodes: mesh.nodes.length, elements: mesh.tets.length, ...results };
}
