// three.js scene for CAD bodies: shading with black edges, face/edge picking, highlights,
// measurement markers, view presets and a stencil-capped section view.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { edgeOfVertex, faceOfTriangle, threePlane } from './pick.js';

const COLOR = { brep: 0xd8d8d8, mesh: 0xcacaca, edge: 0x111111, hover: 0xa0a0a0, a: 0x000000, b: 0x666666, cap: 0x2a2a2a };

export class CadScene {
  constructor(container, { onPick, onHover } = {}) {
    this.container = container;
    this.onPick = onPick;
    this.onHover = onHover;
    this.bodies = new Map();
    this.frameListeners = new Set();
    this.dirty = true;
    this.edgesVisible = true;
    this.section = null;
    this.hoverPending = false;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0xffffff, 1);
    this.renderer.localClippingEnabled = true;
    this.dom = this.renderer.domElement;
    container.appendChild(this.dom);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1e6);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(200, -260, 180);
    this.scene.add(this.camera);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(0.4, 0.3, 1);
    this.camera.add(key);

    this.controls = new OrbitControls(this.camera, this.dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener('change', () => this.invalidate());

    this.plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
    this.world = new THREE.Group();
    this.highlights = new THREE.Group();
    this.markers = new THREE.Group();
    this.caps = new THREE.Group();
    this.scene.add(this.world, this.highlights, this.markers, this.caps);
    this.raycaster = new THREE.Raycaster();
    this.buildTriad();

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(container);
    this.resize();
    this.bind();
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      if (this.controls.update()) this.dirty = true;
      if (this.dirty) this.render();
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  invalidate() {
    this.dirty = true;
  }

  onFrame(fn) {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  resize() {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.resolution = new THREE.Vector2(w, h);
    for (const group of [this.highlights, this.markers]) group.traverse((o) => o.material?.resolution?.copy(this.resolution));
    this.invalidate();
  }

  buildTriad() {
    this.triad = new THREE.Scene();
    this.triadCamera = new THREE.OrthographicCamera(-1.6, 1.6, 1.6, -1.6, 0.1, 10);
    const make = (dir, text) => {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(...dir)]);
      this.triad.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x000000 })));
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const g = canvas.getContext('2d');
      g.fillStyle = '#000';
      g.font = 'bold 44px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, 32, 34);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthTest: false }));
      sprite.position.set(...dir.map((v) => v * 1.3));
      sprite.scale.set(0.6, 0.6, 1);
      this.triad.add(sprite);
    };
    make([1, 0, 0], 'X');
    make([0, 1, 0], 'Y');
    make([0, 0, 1], 'Z');
  }

  render() {
    this.dirty = false;
    const r = this.renderer;
    const size = r.getSize(new THREE.Vector2());
    r.autoClear = true;
    r.setScissorTest(false);
    r.setViewport(0, 0, size.x, size.y);
    r.render(this.scene, this.camera);
    const s = Math.min(96, size.x / 3, size.y / 3);
    this.triadCamera.position.copy(this.camera.position).sub(this.controls.target).setLength(5);
    this.triadCamera.up.copy(this.camera.up);
    this.triadCamera.lookAt(0, 0, 0);
    r.autoClear = false;
    r.clearDepth();
    r.setScissorTest(true);
    r.setScissor(size.x - s - 6, 6, s, s);
    r.setViewport(size.x - s - 6, 6, s, s);
    r.render(this.triad, this.triadCamera);
    r.setScissorTest(false);
    r.autoClear = true;
    for (const fn of this.frameListeners) fn(this);
  }

  worldToScreen(p) {
    const v = new THREE.Vector3(...p).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.container.clientWidth, y: ((1 - v.y) / 2) * this.container.clientHeight, visible: v.z < 1 };
  }

  // ---- bodies ----
  addBody(display, { visible = true } = {}) {
    this.removeBody(display.id);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(display.positions, 3));
    if (display.normals) geometry.setAttribute('normal', new THREE.BufferAttribute(display.normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(display.indices, 1));
    if (!display.normals) geometry.computeVertexNormals();
    const isMesh = display.kind === 'mesh';
    const material = new THREE.MeshStandardMaterial({
      color: isMesh ? COLOR.mesh : COLOR.brep,
      roughness: 0.9,
      metalness: 0,
      flatShading: isMesh,
      side: isMesh ? THREE.DoubleSide : THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.bodyId = display.id;
    const group = new THREE.Group();
    group.add(mesh);
    let edges = null;
    const edgeMaterial = new THREE.LineBasicMaterial({ color: COLOR.edge });
    if (!isMesh && display.edgePositions?.length) {
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(display.edgePositions, 3));
      edges = new THREE.LineSegments(eg, edgeMaterial);
    } else if (isMesh && display.indices.length / 3 <= 150000) {
      edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 35), edgeMaterial);
    }
    if (edges) {
      edges.userData.bodyId = display.id;
      edges.visible = this.edgesVisible;
      group.add(edges);
    }
    group.visible = visible;
    this.world.add(group);
    this.bodies.set(display.id, { display, group, mesh, edges, materials: [material, edgeMaterial] });
    this.applyClipping();
    this.rebuildCaps();
    this.invalidate();
  }

  removeBody(id) {
    const body = this.bodies.get(id);
    if (!body) return;
    this.world.remove(body.group);
    body.group.traverse((o) => o.geometry?.dispose());
    body.materials.forEach((m) => m.dispose());
    this.bodies.delete(id);
    this.rebuildCaps();
    this.invalidate();
  }

  clear() {
    for (const id of [...this.bodies.keys()]) this.removeBody(id);
  }

  setVisible(id, visible) {
    const body = this.bodies.get(id);
    if (body) body.group.visible = visible;
    this.rebuildCaps();
    this.invalidate();
  }

  setEdgesVisible(on) {
    this.edgesVisible = on;
    for (const b of this.bodies.values()) if (b.edges) b.edges.visible = on;
    this.invalidate();
  }

  // ---- section view ----
  setSection(section) {
    this.section = section;
    if (section) {
      const { normal, constant } = threePlane(section);
      this.plane.set(new THREE.Vector3(...normal), constant);
    }
    this.applyClipping();
    this.rebuildCaps();
    this.invalidate();
  }

  applyClipping() {
    const planes = this.section ? [this.plane] : [];
    for (const b of this.bodies.values())
      for (const m of b.materials) {
        m.clippingPlanes = planes;
        m.needsUpdate = true;
      }
  }

  rebuildCaps() {
    for (const child of [...this.caps.children]) {
      this.caps.remove(child);
      child.material?.dispose();
    }
    if (!this.section) return;
    const bounds = this.bounds();
    const size = bounds ? bounds.getSize(new THREE.Vector3()).length() * 2 + 10 : 1000;
    const stencil = (side, op) =>
      new THREE.MeshBasicMaterial({ side, clippingPlanes: [this.plane], depthWrite: false, depthTest: false, colorWrite: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op });
    let any = false;
    for (const b of this.bodies.values()) {
      const closed = b.display.kind === 'brep' || b.display.props?.closed;
      if (!b.group.visible || !closed) continue;
      any = true;
      const back = new THREE.Mesh(b.mesh.geometry, stencil(THREE.BackSide, THREE.IncrementWrapStencilOp));
      const front = new THREE.Mesh(b.mesh.geometry, stencil(THREE.FrontSide, THREE.DecrementWrapStencilOp));
      back.renderOrder = front.renderOrder = 1;
      this.caps.add(back, front);
    }
    if (!any) return;
    // DoubleSide: the quad faces the kept side, but the camera usually looks at it from the cut side.
    const cap = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ color: COLOR.cap, side: THREE.DoubleSide, stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc, stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp })
    );
    cap.renderOrder = 1.1;
    cap.onAfterRender = (renderer) => renderer.clearStencil();
    const origin = this.plane.coplanarPoint(new THREE.Vector3());
    cap.position.copy(origin);
    cap.lookAt(origin.clone().add(this.plane.normal));
    this.caps.add(cap);
  }

  // ---- picking ----
  clipped(point) {
    return this.section ? this.plane.distanceToPoint(point) < -1e-6 : false;
  }

  pickAt(event) {
    const rect = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const visible = [...this.bodies.values()].filter((b) => b.group.visible);
    const faceHit = this.raycaster
      .intersectObjects(visible.map((b) => b.mesh), false)
      .find((h) => !this.clipped(h.point));
    const result = { face: null, edge: null, point: null };
    if (faceHit) {
      const body = this.bodies.get(faceHit.object.userData.bodyId);
      result.point = faceHit.point.toArray();
      result.face = { body: body.display.id, kind: body.display.kind, index: body.display.faceRanges ? faceOfTriangle(body.display.faceRanges, faceHit.faceIndex) : -1, distance: faceHit.distance };
    }
    const reach = faceHit ? faceHit.distance : this.camera.position.distanceTo(this.controls.target);
    const pixel = (2 * reach * Math.tan((this.camera.fov * Math.PI) / 360)) / this.container.clientHeight;
    this.raycaster.params.Line.threshold = pixel * (event.pointerType === 'touch' ? 14 : 6);
    const edgeHit = this.raycaster
      .intersectObjects(visible.filter((b) => b.edges && this.edgesVisible && b.display.edgeRanges).map((b) => b.edges), false)
      .find((h) => !this.clipped(h.point) && (!faceHit || h.distance <= faceHit.distance + pixel * 8));
    if (edgeHit) {
      const body = this.bodies.get(edgeHit.object.userData.bodyId);
      result.edge = { body: body.display.id, index: edgeOfVertex(body.display.edgeRanges, edgeHit.index), point: edgeHit.point.toArray() };
    }
    return result;
  }

  bind() {
    let down = null;
    this.dom.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
    this.dom.addEventListener('pointerup', (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved < 6) this.onPick?.(this.pickAt(e), e);
    });
    this.dom.addEventListener('pointermove', (e) => {
      if (down || e.pointerType !== 'mouse' || !this.onHover || this.hoverPending) return;
      this.hoverPending = true;
      requestAnimationFrame(() => {
        this.hoverPending = false;
        this.onHover(this.pickAt(e));
      });
    });
    this.dom.addEventListener('pointerleave', () => this.onHover?.(null));
  }

  // ---- highlights and markers ----
  setHighlights(items) {
    this.clearGroup(this.highlights);
    for (const item of items) {
      const body = this.bodies.get(item.body);
      if (!body || body.display.kind !== 'brep') continue;
      const color = COLOR[item.slot] ?? COLOR.hover;
      const planes = this.section ? [this.plane] : [];
      if (item.type === 'face') {
        const range = body.display.faceRanges[item.index];
        if (!range) continue;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', body.mesh.geometry.getAttribute('position'));
        geometry.setIndex(new THREE.BufferAttribute(body.display.indices.subarray(range.start, range.start + range.count), 1));
        const mat = new THREE.MeshBasicMaterial({ color, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, clippingPlanes: planes });
        this.highlights.add(new THREE.Mesh(geometry, mat));
      } else if (item.type === 'edge') {
        const range = body.display.edgeRanges[item.index];
        if (!range) continue;
        const slice = body.display.edgePositions.subarray(3 * range.start, 3 * (range.start + range.count));
        const geometry = new LineSegmentsGeometry().setPositions(Array.from(slice));
        const mat = new LineMaterial({ color, linewidth: 4, resolution: this.resolution, clippingPlanes: planes });
        this.highlights.add(new LineSegments2(geometry, mat));
      }
    }
    this.invalidate();
  }

  setMarkers(points, line = null) {
    this.clearGroup(this.markers);
    if (points.length) {
      const geo = new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(...p)));
      this.markers.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x000000, size: 11, sizeAttenuation: false, depthTest: false })));
    }
    if (line) {
      const geometry = new LineSegmentsGeometry().setPositions([...line[0], ...line[1]]);
      const mat = new LineMaterial({ color: 0x000000, linewidth: 2, resolution: this.resolution, depthTest: false });
      this.markers.add(new LineSegments2(geometry, mat));
    }
    this.markers.children.forEach((c) => (c.renderOrder = 5));
    this.invalidate();
  }

  clearGroup(group) {
    for (const child of [...group.children]) {
      group.remove(child);
      if (child.geometry && !child.geometry.getAttribute('position').isBufferAttribute) child.geometry.dispose();
      child.material?.dispose();
    }
  }

  // ---- camera ----
  bounds() {
    const box = new THREE.Box3();
    for (const b of this.bodies.values()) if (b.group.visible) box.union(new THREE.Box3().setFromObject(b.group));
    return box.isEmpty() ? null : box;
  }

  setView(name) {
    const box = this.bounds();
    const center = box ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3();
    const radius = box ? Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 1e-3) : 100;
    const distance = (radius / Math.sin((this.camera.fov * Math.PI) / 360)) * 1.15;
    const dirs = { iso: [1, -1.1, 0.85], front: [0, -1, 0], back: [0, 1, 0], right: [1, 0, 0], left: [-1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1] };
    const dir = new THREE.Vector3(...(dirs[name] ?? dirs.iso)).normalize();
    this.camera.up.set(...(name === 'top' ? [0, 1, 0] : name === 'bottom' ? [0, -1, 0] : [0, 0, 1]));
    this.camera.position.copy(center).addScaledVector(dir, distance);
    this.camera.near = Math.max(distance / 1000, 0.01);
    this.camera.far = distance * 100;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.update();
    this.invalidate();
  }

  toPng() {
    this.render();
    return this.dom.toDataURL('image/png');
  }

  dispose() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.resizer.disconnect();
    this.controls.dispose();
    this.clear();
    this.renderer.dispose();
    this.dom.remove();
  }
}
