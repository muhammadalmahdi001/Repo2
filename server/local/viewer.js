// Small canvas viewer: rotates the surface, paints far triangles first, colours by stress.
const Viewer = (() => {
  const canvas = document.getElementById('view');
  const ctx = canvas.getContext('2d');
  const slider = document.getElementById('scale');
  let mesh = null;
  let yaw = 0.6;
  let pitch = 0.4;
  let last = null;

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!mesh) return;
    const { points, disp, stress, triangles } = mesh;
    const low = [0, 1, 2].map((i) => points.reduce((m, p) => Math.min(m, p[i]), Infinity));
    const high = [0, 1, 2].map((i) => points.reduce((m, p) => Math.max(m, p[i]), -Infinity));
    const span = Math.hypot(...high.map((v, i) => v - low[i]));
    const biggest = disp.reduce((m, u) => Math.max(m, Math.hypot(...u)), 0) || 1;
    const grow = ((slider.value / 100) * 0.5 * span) / biggest;
    const top = stress.reduce((m, s) => Math.max(m, s), 0) || 1;
    const zoom = (0.8 * canvas.height) / span;
    const screen = points.map((p, k) => {
      const [x, y, z] = p.map((v, i) => v + disp[k][i] * grow - (low[i] + high[i]) / 2);
      const a = x * Math.cos(yaw) - y * Math.sin(yaw);
      const b = x * Math.sin(yaw) + y * Math.cos(yaw);
      const up = z * Math.cos(pitch) - b * Math.sin(pitch);
      const depth = b * Math.cos(pitch) + z * Math.sin(pitch);
      return [canvas.width / 2 + a * zoom, canvas.height / 2 - up * zoom, depth];
    });
    const depthOf = (t) => screen[t[0]][2] + screen[t[1]][2] + screen[t[2]][2];
    for (const t of [...triangles].sort((m, n) => depthOf(n) - depthOf(m))) {
      const level = (stress[t[0]] + stress[t[1]] + stress[t[2]]) / 3 / top;
      ctx.fillStyle = ctx.strokeStyle = `hsl(${240 * (1 - level)}, 85%, 50%)`;
      ctx.beginPath();
      t.forEach((n, i) => ctx[i ? 'lineTo' : 'moveTo'](screen[n][0], screen[n][1]));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  canvas.onpointerdown = (e) => {
    last = [e.clientX, e.clientY];
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointerup = () => (last = null);
  canvas.onpointermove = (e) => {
    if (!last) return;
    yaw += (e.clientX - last[0]) * 0.01;
    pitch += (e.clientY - last[1]) * 0.01;
    last = [e.clientX, e.clientY];
    draw();
  };
  slider.oninput = draw;

  return {
    show(surface) {
      mesh = surface;
      draw();
    },
  };
})();
