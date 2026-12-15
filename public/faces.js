const $ = (id) => document.getElementById(id);
const canvas = $('view');
const context = canvas.getContext('2d');
const camera = { yaw: 0.7, pitch: 0.5 };
const marks = new Map();
let model = null;
let selected = null;
let drawn = [];
let drag = null;

async function api(path, body) {
  const response = await fetch(`/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const say = (text) => ($('status').textContent = text);

function frame(nodes) {
  const low = [0, 1, 2].map((a) => nodes.reduce((m, n) => Math.min(m, n[a]), Infinity));
  const high = [0, 1, 2].map((a) => nodes.reduce((m, n) => Math.max(m, n[a]), -Infinity));
  const centre = low.map((v, a) => (v + high[a]) / 2);
  const radius = Math.hypot(...high.map((v, a) => v - low[a])) / 2;
  return { centre, radius };
}

// Rotates about z (yaw), then tilts about the screen x axis (pitch).
function project([x, y, z]) {
  const [cx, cy, cz] = model.centre;
  const dx = x - cx;
  const dy = y - cy;
  const dz = z - cz;
  const u = dx * Math.cos(camera.yaw) - dy * Math.sin(camera.yaw);
  const v = dx * Math.sin(camera.yaw) + dy * Math.cos(camera.yaw);
  const up = dz * Math.cos(camera.pitch) - v * Math.sin(camera.pitch);
  const depth = v * Math.cos(camera.pitch) + dz * Math.sin(camera.pitch);
  const scale = (0.45 * canvas.height) / model.radius;
  return [canvas.width / 2 + u * scale, canvas.height / 2 - up * scale, depth];
}

function colour(group, shade) {
  if (group === selected) return `hsl(45 95% ${shade}%)`;
  const mark = marks.get(group);
  if (!mark) return `hsl(215 15% ${shade}%)`;
  return `hsl(${mark.fixed ? 140 : 0} 65% ${shade}%)`;
}

function draw() {
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!model) return;
  const points = model.nodes.map(project);
  drawn = model.triangles
    .map(([a, b, c, group]) => ({ p: [points[a], points[b], points[c]], group }))
    .sort((s, t) => s.p[0][2] + s.p[1][2] + s.p[2][2] - t.p[0][2] - t.p[1][2] - t.p[2][2]);
  for (const { p, group } of drawn) {
    const [a, b, c] = p;
    const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]));
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - a[0], c[1] - a[1]);
    context.beginPath();
    context.moveTo(a[0], a[1]);
    context.lineTo(b[0], b[1]);
    context.lineTo(c[0], c[1]);
    context.closePath();
    context.fillStyle = colour(group, 35 + 35 * (length ? area / length : 0));
    context.strokeStyle = context.fillStyle;
    context.fill();
    context.stroke();
  }
}

function inside([x, y], [a, b, c]) {
  const side = (p, q) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
  const s = [side(a, b), side(b, c), side(c, a)];
  return s.every((v) => v >= 0) || s.every((v) => v <= 0);
}

function position(event) {
  const box = canvas.getBoundingClientRect();
  return [
    ((event.clientX - box.left) * canvas.width) / box.width,
    ((event.clientY - box.top) * canvas.height) / box.height,
  ];
}

function describe(mark) {
  if (mark.fixed) return 'supported';
  return mark.force ? `force ${mark.force.join(', ')} N` : `pressure ${mark.pressure} MPa`;
}

function showMarks() {
  $('list').replaceChildren(
    ...[...marks].map(([group, mark]) => {
      const item = document.createElement('li');
      item.textContent = `Face ${group}: ${describe(mark)}`;
      return item;
    }),
  );
  draw();
}

function mark(value) {
  if (selected === null) return say('Tap a face first');
  if (value) marks.set(selected, value);
  else marks.delete(selected);
  selected = null;
  $('result').textContent = '';
  showMarks();
}

const partRequest = () => ({ name: $('part').value, size: Number($('size').value) });

async function showPart() {
  say('Meshing…');
  const request = partRequest();
  const surface = await api('surface', request);
  model = { ...surface, ...frame(surface.nodes), request };
  marks.clear();
  selected = null;
  $('result').textContent = '';
  showMarks();
  say(`${surface.areas.length} faces`);
}

async function solve() {
  if (!model) throw new Error('Show a part first');
  const entries = [...marks];
  const body = {
    ...model.request,
    E: Number($('E').value),
    nu: Number($('nu').value),
    fixed: entries.filter(([, m]) => m.fixed).map(([group]) => group),
    loads: entries.filter(([, m]) => !m.fixed).map(([group, m]) => ({ group, ...m })),
  };
  let job = await api('setup/jobs', body);
  while (job.status === 'queued' || job.status === 'running') {
    say(`Job ${job.status}…`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    job = await api(`jobs/${job.id}`);
  }
  if (job.status !== 'done') throw new Error(job.error ?? job.status);
  $('result').textContent = JSON.stringify(job.result, null, 2);
  say('Solved');
}

canvas.addEventListener('pointerdown', (event) => {
  canvas.setPointerCapture(event.pointerId);
  drag = { at: position(event), moved: 0 };
});
canvas.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const at = position(event);
  const dx = at[0] - drag.at[0];
  const dy = at[1] - drag.at[1];
  drag = { at, moved: drag.moved + Math.abs(dx) + Math.abs(dy) };
  camera.yaw += dx * 0.01;
  camera.pitch = Math.max(-1.5, Math.min(1.5, camera.pitch + dy * 0.01));
  draw();
});
canvas.addEventListener('pointerup', (event) => {
  if (drag && drag.moved < 10) {
    const at = position(event);
    const hit = drawn.findLast((triangle) => inside(at, triangle.p));
    selected = hit ? hit.group : null;
    if (hit) say(`Face ${hit.group}, ${model.areas[hit.group].toFixed(1)} mm²`);
    draw();
  }
  drag = null;
});
canvas.addEventListener('pointercancel', () => (drag = null));

const run = (action) => () => action().catch((error) => say(error.message));
$('mesh').addEventListener('click', run(showPart));
$('solve').addEventListener('click', run(solve));
$('fix').addEventListener('click', () => mark({ fixed: true }));
$('force').addEventListener('click', () =>
  mark({ force: ['fx', 'fy', 'fz'].map((id) => Number($(id).value)) }),
);
$('press').addEventListener('click', () => mark({ pressure: Number($('pressure').value) }));
$('clear').addEventListener('click', () => mark(null));

run(async () => {
  const parts = await api('parts');
  $('part').replaceChildren(...parts.map((p) => new Option(p.title, p.name)));
})();
