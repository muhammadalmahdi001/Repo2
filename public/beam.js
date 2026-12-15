const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
let shapes = {};
let result = null;

function element(tag, attributes = {}, text = '') {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.textContent = text;
  return node;
}

function field(name, value) {
  const label = document.createElement('label');
  const input = Object.assign(document.createElement('input'), {
    type: 'number',
    step: 'any',
    name,
    value,
  });
  label.append(name, input);
  return label;
}

function row(container, type, values) {
  const div = document.createElement('div');
  div.dataset.type = type;
  const remove = Object.assign(document.createElement('button'), { textContent: 'Remove' });
  remove.addEventListener('click', () => div.remove());
  const title = document.createElement('strong');
  title.textContent = type;
  const kind = document.createElement('select');
  kind.setAttribute('aria-label', 'Support type');
  kind.append(new Option('pin', 'pin'), new Option('fixed', 'fixed'));
  div.append(
    container === 'supports' ? kind : title,
    ...Object.entries(values).map(([k, v]) => field(k, v)),
    remove,
  );
  $(container).append(div);
}

const numbers = (node) =>
  Object.fromEntries([...node.querySelectorAll('input')].map((i) => [i.name, Number(i.value)]));
const rows = (id) =>
  [...$(id).children].map((r) => ({
    type: r.querySelector('select')?.value ?? r.dataset.type,
    ...numbers(r),
  }));

function showDimensions() {
  $('dimensions').replaceChildren(
    ...Object.entries(shapes[$('shape').value].defaults).map(([k, v]) => field(k, v)),
  );
}

function plot(title, key, unit) {
  const width = 640;
  const height = 180;
  const peak = Math.max(...result.diagram.map((p) => Math.abs(p[key])), 1e-12);
  const px = (x) => 20 + (x / result.length) * (width - 40);
  const py = (v) => height / 2 - (v / peak) * (height / 2 - 28);
  const svg = element('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img' });
  svg.append(element('title', {}, title));
  const points = result.diagram.map((p) => `${px(p.x)},${py(p[key])}`).join(' ');
  svg.append(
    element('polygon', {
      points: `${px(0)},${py(0)} ${points} ${px(result.length)},${py(0)}`,
      fill: '#3b82f633',
      stroke: '#3b82f6',
    }),
    element('line', {
      x1: px(0),
      x2: px(result.length),
      y1: py(0),
      y2: py(0),
      stroke: 'currentColor',
    }),
    element('text', { x: 20, y: 16 }, `${title}: peak ${peak.toPrecision(4)} ${unit}`),
  );
  for (const r of result.reactions)
    svg.append(element('path', { d: `M${px(r.x)} ${py(0)}l-7 12h14z`, fill: 'currentColor' }));
  return svg;
}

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

async function solve() {
  result = null;
  $('csv').disabled = true;
  $('plots').replaceChildren();
  $('summary').textContent = '';
  result = await api('beam', {
    length: Number($('length').value),
    E: Number($('E').value),
    shape: $('shape').value,
    dimensions: numbers($('dimensions')),
    supports: rows('supports').map(({ type, x }) => ({ type, x })),
    loads: rows('loads'),
  });
  $('plots').append(
    plot('Shear', 'shear', 'N'),
    plot('Bending moment', 'moment', 'N·mm'),
    plot('Deflection', 'deflection', 'mm'),
  );
  $('summary').textContent = result.reactions
    .map((r) => `x=${r.x}: force ${r.force.toFixed(2)} N, moment ${r.moment.toFixed(1)} N·mm`)
    .join('\n');
  $('csv').disabled = false;
  $('status').textContent = 'Solved';
}

function download() {
  const lines = result.diagram.map((p) => [p.x, p.shear, p.moment, p.deflection].join(','));
  const blob = new Blob([['x,shear,moment,deflection', ...lines].join('\n')], {
    type: 'text/csv',
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'beam.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const run = (action) => () =>
  action().catch((error) => ($('status').textContent = error.message));
$('addSupport').addEventListener('click', () => row('supports', 'pin', { x: 0 }));
$('addPoint').addEventListener('click', () => row('loads', 'point', { x: 500, F: 1000 }));
$('addUdl').addEventListener('click', () => row('loads', 'udl', { from: 0, to: 1000, w: 2 }));
$('addMoment').addEventListener('click', () => row('loads', 'moment', { x: 500, M: 100000 }));
$('shape').addEventListener('change', showDimensions);
$('solve').addEventListener('click', run(solve));
$('csv').addEventListener('click', download);

run(async () => {
  shapes = await api('sections');
  $('shape').replaceChildren(...Object.keys(shapes).map((s) => new Option(s, s)));
  showDimensions();
  row('supports', 'pin', { x: 0 });
  row('supports', 'pin', { x: 1000 });
  row('loads', 'point', { x: 500, F: 1000 });
})();
