const $ = (id) => document.getElementById(id);
const roles = new Map(); // face number -> 'fix' or 'load'
let part = null;
let step = '';
let last = null; // inputs and text of the latest run, for the report

const facesWith = (role) => [...roles].filter(([, r]) => r === role).map(([face]) => face);
const say = (text) => ($('out').textContent = text);
const chosen = () => `Fixed faces: ${facesWith('fix').length}, loaded faces: ${facesWith('load').length}`;

$('type').add(new Option('Linear buckling', 'buckling'));

async function call(body) {
  const reply = await fetch('/api/solver/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await reply.json();
  if (result.error) throw new Error(result.error);
  return result;
}

function showPart() {
  if (!part) return;
  Viewer.show(part, {
    paint: (face) => ({ fix: '#2563eb', load: '#dc2626' })[roles.get(face)] ?? '#b8b8b8',
    pick: (face) => {
      const role = $('role').value;
      if (roles.get(face) === role) roles.delete(face);
      else roles.set(face, role);
      say(chosen());
      Viewer.draw();
    },
  });
}

fetch('/api/solver/materials')
  .then((r) => r.json())
  .then((list) => {
    if (list.error) throw new Error(list.error);
    for (const [key, m] of Object.entries(list)) $('material').add(new Option(m.name, key));
  })
  .catch((error) => say(`${error.message}. Start it, then reload this page.`));

$('file').onchange = async () => {
  roles.clear();
  part = last = null;
  $('report').disabled = true;
  Viewer.show(null);
  if (!$('file').files[0]) return;
  say('Reading faces...');
  try {
    step = await $('file').files[0].text();
    part = await call({ type: 'faces', step });
    $('size').value = part.size;
    showPart();
    say('Click faces to fix or load them. Drag to rotate.');
  } catch (error) {
    say(error.message);
  }
};

function summary(r) {
  if (r.factors) {
    const verdict =
      r.critical === null
        ? 'No buckling under this load direction.'
        : `Critical load = ${r.critical.toPrecision(4)} x applied load${r.critical < 1 ? ' (IT BUCKLES)' : ''}`;
    const list = r.factors.map((f, i) => `Mode ${i + 1}: factor ${f.toPrecision(4)}`).join('\n');
    return `${r.material}\nNodes: ${r.nodes}, elements: ${r.elements}\n${verdict}\n${list}\nIdeal linear estimate: real parts buckle earlier.`;
  }
  const head = `${r.material}, mass ${r.massKg.toPrecision(3)} kg\nNodes: ${r.nodes}, elements: ${r.elements}\n`;
  if (r.frequencies) {
    return head + r.frequencies.map((f, i) => `Mode ${i + 1}: ${f.toFixed(1)} Hz`).join('\n');
  }
  let text =
    head +
    `Max displacement: ${r.maxDisplacement.toPrecision(4)} mm\n` +
    `Max von Mises: ${r.maxVonMises.toPrecision(4)} MPa\n` +
    `Safety factor on yield: ${r.safetyFactor?.toFixed(2) ?? '-'}`;
  if (r.check) {
    const { maxDisplacement: d = 0, maxVonMises: s = 0 } = r.check.change;
    text += `\nFiner mesh (${r.check.coarseElements} to ${r.elements} elements): displacement moved ${d.toFixed(1)}%, stress ${s.toFixed(1)}%`;
    if (Math.abs(s) > 5) text += '\nStress is still changing. Sharp inside corners may never settle.';
  }
  return text;
}

$('faces').onclick = showPart;

$('form').onsubmit = async (event) => {
  event.preventDefault();
  if (!part) return say('Choose a STEP file first.');
  const fix = facesWith('fix');
  if (!fix.length) return say('Click at least one face to fix.');
  const inputs = {
    type: $('type').value,
    material: $('material').value,
    size: $('size').value,
    fix,
    load: facesWith('load'),
    force: [$('fx').value, $('fy').value, $('fz').value],
    pressure: $('pressure').value,
    gravity: $('gravity').checked,
  };
  $('run').disabled = true;
  $('report').disabled = true;
  say('Solving...');
  try {
    const result = await call({ step, ...inputs });
    say(summary(result));
    if (result.surface) Viewer.show(result.surface);
    last = { inputs, file: $('file').files[0].name, text: summary(result) };
    $('report').disabled = false;
  } catch (error) {
    say(error.message);
  }
  $('run').disabled = false;
};

const escape = (value) => String(value).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

$('report').onclick = () => {
  const { inputs, file, text } = last;
  const rows = [
    ['Part', file],
    ['Analysis', inputs.type],
    ['Mesh size (mm)', inputs.size],
    ['Fixed face numbers', inputs.fix.join(', ')],
  ];
  if (inputs.type !== 'modal') {
    rows.push(
      ['Loaded face numbers', inputs.load.join(', ') || 'none'],
      ['Force X, Y, Z (N)', inputs.force.join(', ')],
      ['Pressure (MPa)', inputs.pressure],
      ['Self-weight', inputs.gravity ? 'on, along -Z' : 'off']
    );
  }
  const html = `<!doctype html><meta charset="utf-8"><title>Analysis report</title>
<body style="font-family:sans-serif;max-width:700px;margin:2rem auto">
<h1>Analysis report</h1><p>${new Date().toLocaleString()}</p>
<table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${escape(v)}</td></tr>`).join('')}</table>
<h2>Results</h2><pre>${escape(text)}</pre>
<img src="${$('view').toDataURL()}" style="max-width:100%">
<p>Linear elastic analysis (Gmsh mesh, CalculiX solver). Check results before relying on them.</p>`;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  link.download = `${file.replace(/\.[^.]+$/, '')}-report.html`;
  link.click();
  URL.revokeObjectURL(link.href);
};
