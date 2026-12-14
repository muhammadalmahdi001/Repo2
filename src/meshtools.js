// GEO-003: mesh toolkit for 4-node and 10-node tetrahedral meshes.
// Units: mm and N. Density is in tonne/mm^3, so mass is in tonnes and gravity in mm/s^2.
import { EDGES, toQuadratic } from './quadratic.js';
import { orient as orientQuadratic } from './orient.js';

// ---------------------------------------------------------------- vectors
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a) => Math.hypot(a[0], a[1], a[2]);
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export function unit(a) {
  const length = norm(a);
  if (!length) throw new Error('cannot normalise a zero vector');
  return scale(a, 1 / length);
}

// ---------------------------------------------------------------- validation
export function validateMesh({ nodes, tets }) {
  if (!Array.isArray(nodes) || !nodes.length) throw new Error('mesh has no nodes');
  if (!Array.isArray(tets) || !tets.length) throw new Error('mesh has no elements');
  nodes.forEach((p, i) => {
    if (p.length !== 3 || !p.every(Number.isFinite)) throw new Error(`bad node ${i}`);
  });
  const order = tets[0].length;
  if (order !== 4 && order !== 10) throw new Error('elements must have 4 or 10 nodes');
  tets.forEach((tet, i) => {
    if (tet.length !== order) throw new Error(`element ${i} has a different order`);
    if (new Set(tet).size !== order) throw new Error(`element ${i} repeats a node`);
    for (const n of tet)
      if (!Number.isInteger(n) || n < 0 || n >= nodes.length)
        throw new Error(`element ${i} refers to a missing node`);
  });
  return order;
}

// ---------------------------------------------------------------- volume and orientation
export function signedVolume(nodes, tet) {
  const [a, b, c] = [1, 2, 3].map((i) => sub(nodes[tet[i]], nodes[tet[0]]));
  return dot(a, cross(b, c)) / 6;
}

// Returns a copy in which every element has positive volume.
export function orientMesh(mesh) {
  if (validateMesh(mesh) === 10) return orientQuadratic(mesh);
  const { nodes, tets } = mesh;
  return {
    nodes,
    tets: tets.map((t) => (signedVolume(nodes, t) > 0 ? t : [t[1], t[0], t[2], t[3]])),
  };
}

// ---------------------------------------------------------------- boundary surface
// Faces of a positively oriented tet, wound so that the normal points outwards.
const FACES = [
  [0, 2, 1],
  [0, 1, 3],
  [1, 2, 3],
  [0, 3, 2],
];

function midside(tet, a, b) {
  const e = EDGES.findIndex(([i, j]) => (i === a && j === b) || (i === b && j === a));
  return tet[4 + e];
}

// Faces used by exactly one element. mids holds the midside nodes of 10-node faces.
export function boundaryFaces(mesh) {
  const { nodes, tets } = orientMesh(mesh);
  const seen = new Map();
  tets.forEach((tet, element) => {
    for (const [a, b, c] of FACES) {
      const corners = [tet[a], tet[b], tet[c]];
      const key = [...corners].sort((x, y) => x - y).join('-');
      if (seen.has(key)) {
        seen.delete(key);
        continue;
      }
      const mids =
        tet.length === 10 ? [midside(tet, a, b), midside(tet, b, c), midside(tet, c, a)] : [];
      seen.set(key, { corners, mids, element });
    }
  });
  return [...seen.values()].map((face) => {
    const [p, q, r] = face.corners.map((i) => nodes[i]);
    const areaVector = scale(cross(sub(q, p), sub(r, p)), 0.5);
    const area = norm(areaVector);
    return { ...face, area, normal: unit(areaVector) };
  });
}

export const surfaceArea = (faces) => faces.reduce((sum, f) => sum + f.area, 0);

// ---------------------------------------------------------------- selection
export function boundingBox(nodes) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of nodes)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[k]);
      max[k] = Math.max(max[k], p[k]);
    }
  return { min, max, size: sub(max, min) };
}

export function nodesOnPlane(nodes, point, normal, tolerance = 1e-6) {
  const n = unit(normal);
  return nodes.flatMap((p, i) => (Math.abs(dot(sub(p, point), n)) <= tolerance ? [i] : []));
}

export function facesOnPlane(mesh, faces, point, normal, tolerance = 1e-6) {
  const on = new Set(nodesOnPlane(mesh.nodes, point, normal, tolerance));
  return faces.filter((f) => f.corners.every((i) => on.has(i)));
}

export function facesByDirection(faces, direction, maxAngleDegrees = 5) {
  const d = unit(direction);
  const limit = Math.cos((maxAngleDegrees * Math.PI) / 180);
  return faces.filter((f) => dot(f.normal, d) >= limit);
}

// ---------------------------------------------------------------- loads
// Uniform load on flat faces. Corner nodes of a 6-node triangle carry none of it.
function spread(loads, face, force) {
  const targets = face.mids.length ? face.mids : face.corners;
  for (const node of targets) {
    const current = loads.get(node) ?? [0, 0, 0];
    loads.set(node, add(current, scale(force, 1 / 3)));
  }
}

// Total force distributed over the selected faces in proportion to area.
export function tractionLoads(faces, totalForce) {
  const area = surfaceArea(faces);
  if (!(area > 0)) throw new Error('no loaded area');
  const loads = new Map();
  for (const face of faces) spread(loads, face, scale(totalForce, face.area / area));
  return loads;
}

// Positive pressure (MPa) pushes into the body.
export function pressureLoads(faces, pressure) {
  if (!Number.isFinite(pressure)) throw new Error('pressure must be a number');
  const loads = new Map();
  for (const face of faces) spread(loads, face, scale(face.normal, -pressure * face.area));
  return loads;
}

// Self weight. Uses consistent nodal weights for straight-edged elements.
export function gravityLoads(mesh, density, acceleration = [0, 0, -9810]) {
  if (!(density > 0)) throw new Error('density must be positive');
  const loads = new Map();
  for (const tet of mesh.tets) {
    const weight = scale(acceleration, density * Math.abs(signedVolume(mesh.nodes, tet)));
    tet.forEach((node, local) => {
      const share = tet.length === 4 ? 1 / 4 : local < 4 ? -1 / 20 : 1 / 5;
      const current = loads.get(node) ?? [0, 0, 0];
      loads.set(node, add(current, scale(weight, share)));
    });
  }
  return loads;
}

export function resultant(loads) {
  return [...loads.values()].reduce(add, [0, 0, 0]);
}

// ---------------------------------------------------------------- mass properties
export function massProperties(mesh, density) {
  if (!(density > 0)) throw new Error('density must be positive');
  validateMesh(mesh);
  let volume = 0;
  const first = [0, 0, 0];
  const second = [0, 1, 2].map(() => [0, 0, 0]);
  for (const tet of mesh.tets) {
    const v = Math.abs(signedVolume(mesh.nodes, tet));
    const points = tet.slice(0, 4).map((i) => mesh.nodes[i]);
    const total = points.reduce(add);
    volume += v;
    for (let i = 0; i < 3; i++) {
      first[i] += (v * total[i]) / 4;
      for (let j = 0; j < 3; j++) {
        const own = points.reduce((s, p) => s + p[i] * p[j], 0);
        second[i][j] += (v / 20) * (own + total[i] * total[j]);
      }
    }
  }
  const centroid = scale(first, 1 / volume);
  const central = second.map((row, i) =>
    row.map((value, j) => value - volume * centroid[i] * centroid[j])
  );
  const trace = central[0][0] + central[1][1] + central[2][2];
  const inertia = central.map((row, i) =>
    row.map((value, j) => density * ((i === j ? trace : 0) - value))
  );
  return { volume, mass: density * volume, centroid, inertia };
}

// ---------------------------------------------------------------- element quality
// radiusRatio is 1 for a regular tetrahedron and tends to 0 for a degenerate one.
export function tetQuality(nodes, tet) {
  const p = tet.slice(0, 4).map((i) => nodes[i]);
  const [a, b, c] = [1, 2, 3].map((i) => sub(p[i], p[0]));
  const det = dot(a, cross(b, c));
  const volume = Math.abs(det) / 6;
  const edges = EDGES.map(([i, j]) => norm(sub(p[j], p[i])));
  const edgeRatio = Math.max(...edges) / Math.min(...edges);
  if (volume < 1e-12 * Math.max(...edges) ** 3)
    return { volume, edgeRatio, radiusRatio: 0, minDihedral: 0, maxDihedral: 180 };
  const sign = Math.sign(det);
  const normals = FACES.map(([i, j, k]) => cross(sub(p[j], p[i]), sub(p[k], p[i])));
  const area = normals.reduce((s, n) => s + norm(n) / 2, 0);
  const outward = normals.map((n) => unit(scale(n, sign)));
  const inRadius = (3 * volume) / area;
  const top = add(
    add(scale(cross(b, c), dot(a, a)), scale(cross(c, a), dot(b, b))),
    scale(cross(a, b), dot(c, c))
  );
  const circumRadius = norm(top) / (2 * Math.abs(det));
  const angles = [];
  for (let i = 0; i < 4; i++)
    for (let j = i + 1; j < 4; j++) {
      const cosine = Math.max(-1, Math.min(1, -dot(outward[i], outward[j])));
      angles.push((Math.acos(cosine) * 180) / Math.PI);
    }
  return {
    volume,
    edgeRatio,
    radiusRatio: (3 * inRadius) / circumRadius,
    minDihedral: Math.min(...angles),
    maxDihedral: Math.max(...angles),
  };
}

export function qualityReport(mesh, poorBelow = 0.2) {
  validateMesh(mesh);
  const histogram = Array(10).fill(0);
  const poor = [];
  let worst = 1;
  let total = 0;
  let minDihedral = 180;
  mesh.tets.forEach((tet, i) => {
    const q = tetQuality(mesh.nodes, tet);
    histogram[Math.min(9, Math.floor(q.radiusRatio * 10))] += 1;
    if (q.radiusRatio < poorBelow) poor.push(i);
    worst = Math.min(worst, q.radiusRatio);
    minDihedral = Math.min(minDihedral, q.minDihedral);
    total += q.radiusRatio;
  });
  return {
    elements: mesh.tets.length,
    worst,
    mean: total / mesh.tets.length,
    minDihedral,
    histogram,
    poor,
  };
}

// ---------------------------------------------------------------- refinement
// Splits every 4-node tetrahedron into 8.
export function refine(mesh) {
  if (validateMesh(mesh) !== 4) throw new Error('refine needs a 4-node mesh');
  const { nodes, tets } = toQuadratic(mesh);
  // Local numbers: 4=m01 5=m12 6=m02 7=m03 8=m13 9=m23.
  const children = [
    [0, 4, 6, 7],
    [4, 1, 5, 8],
    [6, 5, 2, 9],
    [7, 8, 9, 3],
    [6, 8, 4, 5],
    [6, 8, 5, 9],
    [6, 8, 9, 7],
    [6, 8, 7, 4],
  ];
  return orientMesh({
    nodes,
    tets: tets.flatMap((t) => children.map((child) => child.map((i) => t[i]))),
  });
}

// ---------------------------------------------------------------- connectivity
export function nodeAdjacency({ nodes, tets }) {
  const adjacency = nodes.map(() => new Set());
  for (const tet of tets)
    for (const a of tet) for (const b of tet) if (a !== b) adjacency[a].add(b);
  return adjacency;
}

// Separate bodies (and unused nodes) give more than one component.
export function connectedComponents(mesh) {
  const adjacency = nodeAdjacency(mesh);
  const label = Array(mesh.nodes.length).fill(-1);
  let count = 0;
  for (let start = 0; start < label.length; start++) {
    if (label[start] >= 0) continue;
    const stack = [start];
    label[start] = count;
    while (stack.length)
      for (const next of adjacency[stack.pop()])
        if (label[next] < 0) {
          label[next] = count;
          stack.push(next);
        }
    count += 1;
  }
  return { count, label };
}

// ---------------------------------------------------------------- export
const triangles = (faces) =>
  faces.flatMap(({ corners: [a, b, c], mids: [ab, bc, ca] }) =>
    ab === undefined
      ? [[a, b, c]]
      : [
          [a, ab, ca],
          [ab, b, bc],
          [ca, bc, c],
          [ab, bc, ca],
        ]
  );

export function toStl(mesh) {
  const facets = triangles(boundaryFaces(mesh)).map((tri) => {
    const [a, b, c] = tri.map((i) => mesh.nodes[i]);
    const n = unit(cross(sub(b, a), sub(c, a)));
    const vertices = [a, b, c].map((p) => `vertex ${p.join(' ')}`).join('\n');
    return `facet normal ${n.join(' ')}\nouter loop\n${vertices}\nendloop\nendfacet`;
  });
  return `solid cadbook\n${facets.join('\n')}\nendsolid cadbook\n`;
}

function surfaceData(mesh) {
  const used = new Map();
  const points = [];
  const faces = triangles(boundaryFaces(mesh)).map((tri) =>
    tri.map((i) => {
      if (!used.has(i)) {
        used.set(i, points.length);
        points.push(mesh.nodes[i]);
      }
      return used.get(i);
    })
  );
  return { points, faces };
}

export function toObj(mesh) {
  const { points, faces } = surfaceData(mesh);
  const vertices = points.map((p) => `v ${p.join(' ')}`);
  const lines = faces.map((f) => `f ${f.map((i) => i + 1).join(' ')}`);
  return `${[...vertices, ...lines].join('\n')}\n`;
}

export function toPly(mesh) {
  const { points, faces } = surfaceData(mesh);
  return [
    'ply',
    'format ascii 1.0',
    `element vertex ${points.length}`,
    'property double x',
    'property double y',
    'property double z',
    `element face ${faces.length}`,
    'property list uchar int vertex_indices',
    'end_header',
    ...points.map((p) => p.join(' ')),
    ...faces.map((f) => `3 ${f.join(' ')}`),
    '',
  ].join('\n');
}

// Legacy VTK for ParaView, with optional displacement vectors per node.
export function toVtk(mesh, displacements) {
  const order = validateMesh(mesh);
  const { nodes, tets } = orientMesh(mesh);
  if (displacements && displacements.length !== nodes.length)
    throw new Error('one displacement per node is required');
  // VTK lists midside edge 2-3 last and 1-3 before it, the same order CADbook uses.
  const lines = [
    '# vtk DataFile Version 3.0',
    'CADbook mesh',
    'ASCII',
    'DATASET UNSTRUCTURED_GRID',
    `POINTS ${nodes.length} double`,
    ...nodes.map((p) => p.join(' ')),
    `CELLS ${tets.length} ${tets.length * (order + 1)}`,
    ...tets.map((t) => `${order} ${t.join(' ')}`),
    `CELL_TYPES ${tets.length}`,
    ...tets.map(() => (order === 4 ? '10' : '24')),
  ];
  if (displacements)
    lines.push(
      `POINT_DATA ${nodes.length}`,
      'VECTORS displacement double',
      ...displacements.map((u) => u.join(' '))
    );
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------- import
// Reads an ASCII STL surface and merges vertices closer than the tolerance grid.
export function parseStl(text, tolerance = 1e-6) {
  const points = [];
  const index = new Map();
  const corners = [];
  for (const match of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) {
    const p = match.slice(1, 4).map(Number);
    if (!p.every(Number.isFinite)) throw new Error('STL has a bad vertex');
    const key = p.map((v) => Math.round(v / tolerance)).join(',');
    if (!index.has(key)) {
      index.set(key, points.length);
      points.push(p);
    }
    corners.push(index.get(key));
  }
  if (!corners.length || corners.length % 3) throw new Error('not an ASCII STL surface');
  const faces = [];
  for (let i = 0; i < corners.length; i += 3) faces.push(corners.slice(i, i + 3));
  return { points, faces };
}

// A closed, consistently wound surface uses every edge once in each direction.
export function isWatertight({ faces }) {
  const edges = new Map();
  for (const [a, b, c] of faces)
    for (const [i, j] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const key = i < j ? `${i}-${j}` : `${j}-${i}`;
      const entry = edges.get(key) ?? { uses: 0, balance: 0 };
      entry.uses += 1;
      entry.balance += i < j ? 1 : -1;
      edges.set(key, entry);
    }
  return [...edges.values()].every((e) => e.uses === 2 && e.balance === 0);
}
