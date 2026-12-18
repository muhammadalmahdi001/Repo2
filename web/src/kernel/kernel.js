// CAD kernel session: OpenCASCADE (through replicad) running as WebAssembly.
// This file is environment-neutral so it runs in a Web Worker in the browser and in Node tests.
import * as R from 'replicad';
import { parseStl, meshProperties, mergeMeshes, writeStlAscii, writeStlBinary } from '../lib/meshio.js';
import { evaluateModel } from '../model/evaluate.js';

export const MESH_QUALITY = { tolerance: 0.05, angularTolerance: 0.1 };

export async function initKernel(factory, options = {}) {
  const oc = await factory(options);
  R.setOC(oc);
  return oc;
}

const vec = (v) => (Array.isArray(v) ? [v[0], v[1], v[2]] : [v.x, v.y, v.z]);
const positive = (name, value) => {
  if (!(Number.isFinite(value) && value > 0)) throw new Error(`${name} must be a positive number`);
  return value;
};

function withGc(fn) {
  const pile = [];
  const keep = (obj) => (pile.push(obj), obj);
  try {
    return fn(keep);
  } finally {
    for (const obj of pile) {
      try {
        obj.delete();
      } catch {
        /* already released */
      }
    }
  }
}

export function angleBetween(a, b) {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const mag = Math.hypot(...a) * Math.hypot(...b);
  return (Math.acos(Math.max(-1, Math.min(1, dot / mag))) * 180) / Math.PI;
}

export class Session {
  constructor() {
    this.bodies = new Map();
    this.counter = 0;
  }

  get(id) {
    const body = this.bodies.get(id);
    if (!body) throw new Error(`Unknown body ${id}`);
    return body;
  }

  solid(id) {
    const body = this.get(id);
    if (body.kind !== 'brep') throw new Error('This needs a solid body (STEP or modelled), not an STL mesh');
    return body;
  }

  faces(body) {
    return (body.faceCache ??= body.shape.faces);
  }

  edges(body) {
    return (body.edgeCache ??= body.shape.edges);
  }

  add(body) {
    const id = `b${++this.counter}`;
    this.bodies.set(id, body);
    return this.summary(id);
  }

  summary(id) {
    const body = this.get(id);
    if (body.kind === 'mesh')
      return { id, name: body.name, kind: 'mesh', triangles: body.indices.length / 3, vertices: body.positions.length / 3 };
    return { id, name: body.name, kind: 'brep', faces: this.faces(body).length, edges: this.edges(body).length };
  }

  list() {
    return [...this.bodies.keys()].map((id) => this.summary(id));
  }

  primitive(kind, params = {}, name) {
    let shape;
    if (kind === 'box') shape = R.makeBaseBox(positive('length', params.length), positive('width', params.width), positive('height', params.height));
    else if (kind === 'cylinder') shape = R.makeCylinder(positive('radius', params.radius), positive('height', params.height));
    else if (kind === 'sphere') shape = R.makeSphere(positive('radius', params.radius));
    else throw new Error(`Unknown primitive ${kind}`);
    return this.add({ kind: 'brep', name: name ?? kind, shape });
  }

  async importStep(buffer, name = 'STEP part') {
    let shape;
    try {
      shape = await R.importSTEP(new Blob([buffer]));
      if (!shape.faces.length) throw new Error('the file contains no solid geometry');
    } catch (error) {
      throw new Error(`Could not read this STEP file: ${error.message}`);
    }
    return this.add({ kind: 'brep', name, shape });
  }

  importStl(buffer, name = 'STL mesh') {
    const { positions, indices } = parseStl(buffer);
    return this.add({ kind: 'mesh', name, positions, indices });
  }

  // Builds a real B-rep from an STL (slow for big meshes, and only as good as the triangles).
  async stlToSolid(buffer, name = 'STL solid') {
    const shape = await R.importSTL(new Blob([buffer]));
    return this.add({ kind: 'brep', name, shape });
  }

  describeFace(face, index) {
    const type = face.geomType;
    const info = { index, type, area: R.measureArea(face), center: vec(face.center), normal: null, radius: null, axis: null };
    if (type === 'PLANE') info.normal = vec(face.normalAt());
    if (type === 'CYLINDRE') {
      try {
        const oc = R.getOC();
        withGc((keep) => {
          const cyl = keep(keep(new oc.BRepAdaptor_Surface(face.wrapped)).Cylinder());
          info.radius = cyl.Radius();
          const dir = keep(keep(cyl.Axis()).Direction());
          info.axis = [dir.X(), dir.Y(), dir.Z()];
        });
      } catch {
        /* radius stays null when the adaptor is unavailable */
      }
    }
    return info;
  }

  describeEdge(edge, index) {
    const info = { index, type: edge.geomType, length: R.measureLength(edge), radius: null, start: null, end: null, mid: null };
    try {
      info.mid = vec(edge.pointAt(0.5));
    } catch {
      /* mid stays null */
    }
    try {
      info.start = vec(edge.startPoint);
      info.end = vec(edge.endPoint);
    } catch {
      /* some curves have no end points */
    }
    if (info.type === 'CIRCLE') {
      try {
        const oc = R.getOC();
        withGc((keep) => {
          info.radius = keep(keep(new oc.BRepAdaptor_Curve(edge.wrapped)).Circle()).Radius();
        });
      } catch {
        /* radius stays null */
      }
    }
    return info;
  }

  // Everything the viewer needs to draw and pick one body.
  display(id, options = {}) {
    const body = this.get(id);
    if (body.kind === 'mesh') {
      return { id, kind: 'mesh', name: body.name, positions: body.positions, indices: body.indices, props: meshProperties(body) };
    }
    const quality = { ...MESH_QUALITY, ...options };
    const m = body.shape.mesh(quality);
    const e = body.shape.meshEdges(quality);
    return {
      id,
      kind: 'brep',
      name: body.name,
      positions: Float32Array.from(m.vertices),
      normals: Float32Array.from(m.normals),
      indices: Uint32Array.from(m.triangles),
      faceRanges: m.faceGroups.map((g) => ({ start: g.start, count: g.count })),
      edgePositions: Float32Array.from(e.lines),
      edgeRanges: e.edgeGroups.map((g) => ({ start: g.start, count: g.count })),
      faces: this.faces(body).map((f, i) => this.describeFace(f, i)),
      edges: this.edges(body).map((x, i) => this.describeEdge(x, i)),
    };
  }

  measure(id, density) {
    const body = this.get(id);
    let result;
    if (body.kind === 'mesh') {
      const p = meshProperties(body);
      result = { kind: 'mesh', volume: p.volume, area: p.area, centerOfMass: p.centerOfMass, bounds: p.bounds, closed: p.closed, triangles: p.triangles };
    } else {
      const vol = R.measureShapeVolumeProperties(body.shape);
      const bb = body.shape.boundingBox;
      result = {
        kind: 'brep',
        volume: vol.volume,
        area: R.measureShapeSurfaceProperties(body.shape).area,
        centerOfMass: vec(vol.centerOfMass),
        bounds: bb.bounds,
        faces: this.faces(body).length,
        edges: this.edges(body).length,
      };
    }
    if (density !== undefined) result.mass = result.volume * positive('density', density);
    return result;
  }

  faceInfo(id, index) {
    const body = this.solid(id);
    const face = this.faces(body)[index];
    if (!face) throw new Error(`Body ${id} has no face ${index}`);
    return this.describeFace(face, index);
  }

  edgeInfo(id, index) {
    const body = this.solid(id);
    const edge = this.edges(body)[index];
    if (!edge) throw new Error(`Body ${id} has no edge ${index}`);
    return this.describeEdge(edge, index);
  }

  entity(ref) {
    const body = this.solid(ref.body);
    const list = ref.type === 'face' ? this.faces(body) : this.edges(body);
    const shape = list[ref.index];
    if (!shape) throw new Error(`No ${ref.type} ${ref.index} on ${ref.body}`);
    return shape;
  }

  // Minimum distance between two faces or edges, with the closest points and the angle between planar faces.
  relation(a, b) {
    const sa = this.entity(a);
    const sb = this.entity(b);
    const oc = R.getOC();
    const out = { distance: null, pointA: null, pointB: null, angle: null };
    withGc((keep) => {
      const tool = keep(new oc.BRepExtrema_DistShapeShape());
      tool.LoadS1(sa.wrapped);
      tool.LoadS2(sb.wrapped);
      tool.Perform();
      out.distance = tool.Value();
      const point = (p) => {
        const g = keep(p);
        return [g.X(), g.Y(), g.Z()];
      };
      try {
        out.pointA = point(tool.PointOnShape1(1));
        out.pointB = point(tool.PointOnShape2(1));
      } catch {
        /* closest points are optional */
      }
    });
    if (a.type === 'face' && b.type === 'face' && sa.geomType === 'PLANE' && sb.geomType === 'PLANE') {
      out.angle = angleBetween(vec(sa.normalAt()), vec(sb.normalAt()));
    }
    return out;
  }

  // Removes the half of the body on the +normal side of the plane and returns the remainder as a new body.
  section(id, { origin = [0, 0, 0], normal = [1, 0, 0] } = {}) {
    const body = this.solid(id);
    const len = Math.hypot(...normal);
    if (!(len > 1e-9)) throw new Error('The section plane needs a direction');
    const n = normal.map((v) => v / len);
    const bb = body.shape.boundingBox;
    const size = Math.max(...bb.bounds[1].map((v, i) => v - bb.bounds[0][i])) * 4 + 10;
    let cutter = R.makeBaseBox(size, size, size);
    const axis = [-n[1], n[0], 0];
    if (Math.hypot(...axis) < 1e-9) {
      if (n[2] < 0) cutter = cutter.rotate(180, [0, 0, 0], [1, 0, 0]);
    } else {
      cutter = cutter.rotate((Math.acos(Math.max(-1, Math.min(1, n[2]))) * 180) / Math.PI, [0, 0, 0], axis);
    }
    cutter = cutter.translate(origin);
    const shape = body.shape.cut(cutter);
    return this.add({ kind: 'brep', name: `${body.name} (section)`, shape });
  }

  async exportStep(ids) {
    const entries = ids
      .map((id) => this.get(id))
      .filter((b) => b.kind === 'brep')
      .map((b) => ({ shape: b.shape, name: b.name }));
    if (!entries.length) throw new Error('STEP export needs at least one solid body; STL meshes cannot be written as STEP');
    return new Uint8Array(await R.exportSTEP(entries).arrayBuffer());
  }

  exportStl(ids, { binary = true, ...quality } = {}) {
    const meshes = ids.map((id) => {
      const body = this.get(id);
      if (body.kind === 'mesh') return { positions: body.positions, indices: body.indices };
      const m = body.shape.mesh({ ...MESH_QUALITY, ...quality });
      return { positions: Float32Array.from(m.vertices), indices: Uint32Array.from(m.triangles) };
    });
    if (!meshes.length) throw new Error('Nothing to export');
    const merged = mergeMeshes(meshes);
    return binary ? writeStlBinary(merged) : writeStlAscii(merged);
  }

  // Rebuilds the parametric model: drops the bodies of the previous build and registers the new ones.
  // `upTo` stops before that feature index (used while a feature is being edited).
  buildModel(model, options = {}) {
    for (const id of this.modelIds ?? []) this.dispose(id);
    const { bodies, status } = evaluateModel(model, options);
    this.modelIds = [];
    const summaries = bodies.map((b) => {
      const summary = this.add({ kind: 'brep', name: b.name, shape: b.shape });
      this.modelIds.push(summary.id);
      return { ...summary, key: b.key };
    });
    return { bodies: summaries, status };
  }

  dispose(id) {
    const body = this.bodies.get(id);
    if (!body) return false;
    try {
      body.shape?.delete();
    } catch {
      /* already freed */
    }
    this.bodies.delete(id);
    return true;
  }

  memory() {
    try {
      return { wasmBytes: R.getOC().wasmMemory.buffer.byteLength };
    } catch {
      return { wasmBytes: null };
    }
  }
}
