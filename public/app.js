const $ = (id) => document.getElementById(id);
const BOX = { length: 100, width: 10, height: 10 };
const LOAD = { E: 200000, nu: 0.3, Fx: 0, Fy: 0, Fz: -100, meshSize: 4 };
let parts = [];
let geometry = null;
let result = null;
const messages = [];

async function api(url, body) {
  const res = await fetch(url, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
function action(id, work) {
  $(id).onclick = async () => {
    $(id).disabled = true;
    $('status').textContent = 'Working...';
    try {
      await work();
      $('status').textContent ||= '';
    } catch (error) {
      $('status').textContent = error.message;
      if (id.startsWith('pdf')) alert(error.message);
    }
    $(id).disabled = false;
  };
}

const defaults = () => parts.find((p) => p.name === $('part').value)?.defaults ?? BOX;
function fields() {
  $('fields').innerHTML = Object.entries({ ...defaults(), ...LOAD })
    .map(([k, v]) => `<label>${k}<input id="f_${k}" type="number" step="any" value="${v}"></label>`)
    .join('');
  geometry = result = null;
}
function input() {
  const value = (k) => Number($(`f_${k}`).value);
  return {
    name: $('part').value,
    parameters: Object.fromEntries(Object.keys(defaults()).map((k) => [k, value(k)])),
    size: value('meshSize'),
    E: value('E'),
    nu: value('nu'),
    force: [value('Fx'), value('Fy'), value('Fz')],
  };
}

// Sharp edges of a tetrahedral mesh: surface edges whose two faces differ by more than 30 degrees.
function featureEdges({ nodes, tets }) {
  const faces = new Map();
  for (const t of tets)
    for (const [a, b, c, d] of [[0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 3, 1], [1, 2, 3, 0]]) {
      const ids = [t[a], t[b], t[c]];
      const key = [...ids].sort((x, y) => x - y).join();
      if (faces.has(key)) faces.delete(key);
      else faces.set(key, ids);
    }
  const edges = new Map();
  for (const [i, j, k] of faces.values()) {
    const u = nodes[j].map((v, n) => v - nodes[i][n]);
    const w = nodes[k].map((v, n) => v - nodes[i][n]);
    const normal = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const size = Math.hypot(...normal);
    for (const [p, q] of [[i, j], [j, k], [k, i]]) {
      const key = p < q ? `${p},${q}` : `${q},${p}`;
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push(normal.map((v) => v / size));
    }
  }
  return [...edges]
    .filter(([, n]) => n.length === 2 && Math.abs(n[0].reduce((s, v, i) => s + v * n[1][i], 0)) < 0.866)
    .map(([key]) => key.split(',').map((i) => nodes[i]));
}

function boxEdges({ length, width, height }) {
  const c = [...Array(8).keys()].map((i) => [i & 1 ? length : 0, i & 2 ? width : 0, i & 4 ? height : 0]);
  return c.flatMap((a, i) => [1, 2, 4].filter((bit) => !(i & bit)).map((bit) => [a, c[i + bit]]));
}

async function geometryNow() {
  const q = input();
  geometry ??= q.name === 'box' ? boxEdges(q.parameters) : featureEdges(await api('/api/mesh', q));
  return geometry;
}

const VIEWS = [
  ['Front', (p) => [p[0], p[2]]],
  ['Side', (p) => [p[1], p[2]]],
  ['Top', (p) => [p[0], p[1]]],
  ['Isometric', ([x, y, z]) => [(x - y) * 0.866, z + (x + y) / 2]],
];
// Lays out four views in a w by h area and reports lines and text to the caller.
function layout(edges, w, h, line, text) {
  VIEWS.forEach(([name, project], n) => {
    const flat = edges.map((e) => e.map(project));
    const points = flat.flat();
    const [x0, x1, y0, y1] = [0, 1].flatMap((i) => {
      const v = points.map((p) => p[i]);
      return [Math.min(...v), Math.max(...v)];
    });
    const scale = Math.min((w * 0.4) / (x1 - x0), (h * 0.36) / (y1 - y0));
    const cx = (w / 2) * (n % 2) + w / 4;
    const cy = (h / 2) * Math.floor(n / 2) + h / 4;
    const at = ([x, y]) => [cx + (x - (x0 + x1) / 2) * scale, cy - (y - (y0 + y1) / 2) * scale];
    for (const [a, b] of flat) line(...at(a), ...at(b));
    const dims = name === 'Isometric' ? '' : `  ${+(x1 - x0).toFixed(2)} x ${+(y1 - y0).toFixed(2)} mm`;
    text(name + dims, cx - w * 0.2, cy + h * 0.22);
  });
}

async function render() {
  const edges = await geometryNow();
  const ctx = $('view').getContext('2d');
  ctx.clearRect(0, 0, 1000, 650);
  ctx.font = '16px system-ui';
  ctx.beginPath();
  layout(edges, 1000, 650, (a, b, c, d) => (ctx.moveTo(a, b), ctx.lineTo(c, d)), (t, x, y) => ctx.fillText(t, x, y));
  ctx.stroke();
  $('status').textContent = 'Drawing ready. All sharp edges are shown, including hidden ones.';
}

async function solve() {
  const q = input();
  await render();
  if (q.name === 'box') result = await api('/api/analyze', { ...q.parameters, E: q.E, nu: q.nu, force: q.force });
  else {
    let job = await api('/api/jobs', q);
    while (['queued', 'running'].includes(job.status)) {
      await new Promise((done) => setTimeout(done, 1000));
      job = await api(`/api/jobs/${job.id}`);
    }
    if (job.status !== 'done') throw new Error(job.error ?? job.status);
    result = job.result;
  }
  result = { input: q, maxDisplacementMm: result.maxDisplacement, maxVonMisesMPa: result.maxVonMises, elements: result.elements };
  $('status').textContent = `Max displacement ${result.maxDisplacementMm.toPrecision(4)} mm, max von Mises ${result.maxVonMisesMPa.toPrecision(4)} MPa`;
}

const logo = new Image();
logo.src = '/logo.svg';
function pdf(title, orientation = 'portrait') {
  if (!window.jspdf) throw new Error('The PDF library did not load. Check your connection.');
  const doc = new window.jspdf.jsPDF({ orientation });
  const canvas = Object.assign(document.createElement('canvas'), { width: 735, height: 238 });
  canvas.getContext('2d').drawImage(logo, 0, 0, 735, 238);
  doc.addImage(canvas.toDataURL(), 'PNG', 12, 8, 56, 18);
  doc.setFontSize(14).text(title, 75, 17);
  doc.setFontSize(9).text(new Date().toLocaleString(), 75, 23);
  doc.line(12, 29, doc.internal.pageSize.getWidth() - 12, 29);
  return doc;
}
function write(doc, text, y = 37) {
  doc.setFontSize(10);
  for (const row of doc.splitTextToSize(text.replace(/[^\n\x20-\xff]/g, '?'), 180)) {
    if (y > 282) {
      doc.addPage();
      y = 15;
    }
    doc.text(row, 14, y);
    y += 5;
  }
  return y;
}
function drawingPage(doc, edges) {
  layout(edges, 273, 170, (a, b, c, d) => doc.line(a + 12, b + 32, c + 12, d + 32), (t, x, y) => doc.text(t, x + 12, y + 32));
}
async function drawingPdf() {
  const edges = await geometryNow();
  const doc = pdf(`Drawing: ${$('part').selectedOptions[0].text}`, 'landscape');
  drawingPage(doc, edges);
  doc.save('cadbook-drawing.pdf');
}
async function reportPdf() {
  if (!result) throw new Error('Run a simulation first.');
  const doc = pdf('Simulation report');
  const q = result.input;
  const rows = [
    `Part: ${$('part').selectedOptions[0].text}`,
    ...Object.entries(q.parameters).map(([k, v]) => `${k}: ${v} mm`),
    `E: ${q.E} MPa (user supplied)`,
    `Poisson ratio: ${q.nu} (user supplied)`,
    `Force: ${q.force.join(', ')} N`,
    ...(q.name === 'box' ? [] : [`Mesh size: ${q.size} mm`]),
    '',
    `Max displacement: ${result.maxDisplacementMm} mm`,
    `Max von Mises stress: ${result.maxVonMisesMPa} MPa`,
    `Elements: ${result.elements}`,
    '',
    'Linear elastic, small displacement. No mesh convergence study has been made. Peak stress near supports and sharp corners depends on the mesh. This is not a certification.',
  ];
  write(doc, rows.join('\n'));
  doc.addPage('a4', 'landscape');
  drawingPage(doc, geometry);
  doc.save('cadbook-report.pdf');
}

function toolPdf() {
  const page = $('frame').contentDocument;
  const values = [...page.querySelectorAll('input,select')].map((el) => `${el.labels?.[0]?.innerText || el.id}: ${el.value}`);
  const doc = pdf(`Report: ${$('tool').selectedOptions[0].text}`);
  write(doc, `INPUTS\n${values.join('\n')}\n\nPAGE AND RESULTS\n${page.body.innerText}`);
  for (const canvas of page.querySelectorAll('canvas')) {
    doc.addPage();
    doc.addImage(canvas.toDataURL(), 'PNG', 12, 15, 186, (186 * canvas.height) / canvas.width);
  }
  doc.save('cadbook-tool-report.pdf');
}

function say(who, text) {
  const el = document.createElement('div');
  el.textContent = `${who}: ${text}`;
  $('chat').append(el);
  el.scrollIntoView({ block: 'nearest' });
}
async function send() {
  const content = $('ask').value.trim();
  if (!content) return;
  if (!$('key').value) return say('CADbook', 'Enter your API key first.');
  messages.push({ role: 'user', content });
  say('You', content);
  $('ask').value = '';
  const tool = $('frame').contentDocument?.body?.innerText ?? '';
  try {
    const { reply } = await api('/api/chat', {
      provider: $('provider').value,
      model: $('model').value,
      key: $('key').value,
      context: `Design result: ${JSON.stringify(result)}\nOpen tool page: ${tool}`.slice(0, 3000),
      messages: messages.slice(-5).map((m) => ({ ...m, content: m.content.slice(0, 2000) })),
    });
    messages.push({ role: 'assistant', content: reply });
    say('AI', reply);
  } catch (error) {
    messages.pop();
    $('ask').value = content;
    say('Error', error.message);
  }
}

function provider() {
  const name = $('provider').value;
  $('model').value = name === 'gemini' ? 'gemini-flash-latest' : 'deepseek-flash';
  $('key').value = localStorage.getItem(`key-${name}`) ?? '';
}
$('provider').onchange = provider;
$('key').onchange = () => localStorage.setItem(`key-${$('provider').value}`, $('key').value);
$('part').onchange = fields;
$('fields').onchange = () => (geometry = result = null);
$('tool').onchange = () => ($('frame').src = $('tool').value);
$('frame').onload = () => {
  const style = 'body{font-family:system-ui;background:#fff;color:#000}button,input,select{font:inherit;border:1.5px solid #000;border-radius:4px;background:#fff;color:#000;padding:6px 10px}canvas,svg{max-width:100%}h1{border-bottom:3px solid #000}a{color:#000}';
  $('frame').contentDocument.head.insertAdjacentHTML('beforeend', `<style>${style}</style>`);
};
for (const button of document.querySelectorAll('[data-tab]'))
  button.onclick = () => {
    for (const other of document.querySelectorAll('[data-tab]')) {
      other.classList.toggle('on', other === button);
      $(other.dataset.tab).hidden = other !== button;
    }
    if (button.dataset.tab === 'tools' && !$('frame').src) $('tool').onchange();
  };
action('draw', render);
action('solve', solve);
action('pdfDraw', drawingPdf);
action('pdfReport', reportPdf);
action('pdfTool', toolPdf);
action('pdfChat', () => {
  const doc = pdf('Assistant conversation');
  write(doc, messages.map((m) => `${m.role}: ${m.content}`).join('\n\n'));
  doc.save('cadbook-chat.pdf');
});
action('send', send);
action('stl', async () => {
  const q = input();
  const [url, body] = q.name === 'box' ? ['/api/export/stl', q.parameters] : ['/api/export/stl', q];
  const res = await fetch(q.name === 'box' ? url : '/api/export/stl', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json()).error);
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await res.blob()), download: 'cadbook.stl' });
  link.click();
});

provider();
fields();
api('/api/parts').then((list) => {
  parts = list;
  for (const p of list) $('part').add(new Option(p.title, p.name));
});
