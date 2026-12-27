// Canvas viewer: rotate by dragging, click to pick a face, colour by face role or by stress.
const Viewer = (() => {
  const canvas = document.getElementById('view');
  const ctx = canvas.getContext('2d');
  const slider = document.getElementById('scale');
  let mesh = null;
  let drawn = [];
  let paint = () => '#bbb';
  let pick = () => {};
  let yaw = 0.6;
  let pitch = 0.4;
  let start = null;
  let last = null;

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawn = [];
    if (!mesh) return;
    const { points, disp, stress, triangles, faceOf } = mesh;
    const low = [0, 1, 2].map((i) => points.reduce((m, p) => Math.min(m, p[i]), Infinity));
    const high = [0, 1, 2].map((i) => points.reduce((m, p) => Math.max(m, p[i]), -Infinity));
    const span = Math.hypot(...high.map((v, i) => v - low[i]));
    const biggest = disp?.reduce((m, u) => Math.max(m, Math.hypot(...u)), 0) || 1;
    const grow = disp ? ((slider.value / 100) * 0.5 * span) / biggest : 0;
    const top = stress?.reduce((m, s) => Math.max(m, s), 0) || 1;
    const zoom = (0.8 * canvas.height) / span;
    const screen = points.map((p, k) => {
      const [x, y, z] = p.map((v, i) => v + (disp ? disp[k][i] * grow : 0) - (low[i] + high[i]) / 2);
      const a = x * Math.cos(yaw) - y * Math.sin(yaw);
      const b = x * Math.sin(yaw) + y * Math.cos(yaw);
      const up = z * Math.cos(pitch) - b * Math.sin(pitch);
      const depth = b * Math.cos(pitch) + z * Math.sin(pitch);
      return [canvas.width / 2 + a * zoom, canvas.height / 2 - up * zoom, depth];
    });
    const depthOf = (t) => t.reduce((sum, n) => sum + screen[n][2], 0);
    const order = triangles.map((t, i) => i).sort((m, n) => depthOf(triangles[n]) - depthOf(triangles[m]));
    for (const i of order) {
      const t = triangles[i];
      const level = stress ? (stress[t[0]] + stress[t[1]] + stress[t[2]]) / 3 / top : 0;
      const colour = stress ? `hsl(${240 * (1 - level)}, 85%, 50%)` : paint(faceOf[i]);
      const path = new Path2D();
      t.forEach((n, k) => path[k ? 'lineTo' : 'moveTo'](screen[n][0], screen[n][1]));
      path.closePath();
      ctx.fillStyle = ctx.strokeStyle = colour;
      ctx.fill(path);
      ctx.stroke(path);
      if (faceOf) drawn.push([path, faceOf[i]]);
    }
  }

  canvas.onpointerdown = (e) => {
    start = last = [e.clientX, e.clientY];
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!last) return;
    yaw += (e.clientX - last[0]) * 0.01;
    pitch += (e.clientY - last[1]) * 0.01;
    last = [e.clientX, e.clientY];
    draw();
  };
  canvas.onpointerup = (e) => {
    const still = start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 5;
    last = null;
    if (!still) return;
    const box = canvas.getBoundingClientRect();
    const x = ((e.clientX - box.left) * canvas.width) / box.width;
    const y = ((e.clientY - box.top) * canvas.height) / box.height;
    // Last painted is nearest, so search backwards.
    const hit = drawn.findLast(([path]) => ctx.isPointInPath(path, x, y));
    if (hit) pick(hit[1]);
  };
  slider.oninput = draw;

  return {
    show(next, options = {}) {
      mesh = next;
      paint = options.paint ?? paint;
      pick = options.pick ?? (() => {});
      draw();
    },
    draw,
  };
})();
