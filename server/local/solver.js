const $ = (id) => document.getElementById(id);
const roles = new Map(); // face number -> 'fix' or 'load'
let part = null;
let step = '';

const facesWith = (role) => [...roles].filter(([, r]) => r === role).map(([face]) => face);
const say = (text) => ($('out').textContent = text);
const chosen = () => `Fixed faces: ${facesWith('fix').length}, loaded faces: ${facesWith('load').length}`;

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
  part = null;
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

function report(r) {
  const head = `${r.material}, mass ${r.massKg.toPrecision(3)} kg\nNodes: ${r.nodes}, elements: ${r.elements}\n`;
  if (r.frequencies) {
    return head + r.frequencies.map((f, i) => `Mode ${i + 1}: ${f.toFixed(1)} Hz`).join('\n');
  }
  return (
    head +
    `Max displacement: ${r.maxDisplacement.toPrecision(4)} mm\n` +
    `Max von Mises: ${r.maxVonMises.toPrecision(4)} MPa\n` +
    `Safety factor on yield: ${r.safetyFactor?.toFixed(2) ?? '-'}`
  );
}

$('faces').onclick = showPart;

$('form').onsubmit = async (event) => {
  event.preventDefault();
  if (!part) return say('Choose a STEP file first.');
  const fix = facesWith('fix');
  const load = facesWith('load');
  if (!fix.length) return say('Click at least one face to fix.');
  if ($('type').value === 'static' && !load.length) return say('Click at least one face to load.');
  $('run').disabled = true;
  say('Solving...');
  try {
    const result = await call({
      step,
      type: $('type').value,
      material: $('material').value,
      size: $('size').value,
      fix,
      load,
      force: [$('fx').value, $('fy').value, $('fz').value],
    });
    say(report(result));
    if (result.surface) Viewer.show(result.surface);
  } catch (error) {
    say(error.message);
  }
  $('run').disabled = false;
};
