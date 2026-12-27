const $ = (id) => document.getElementById(id);
const COLOURS = { support: '#2563eb', load: '#dc2626', torque: '#f59e0b' };
const roles = new Map(); // face number -> { role, directions }
let part = null;
let step = '';
let answer = null;

const say = (text) => ($('out').textContent = text);
const number = (id) => Number($(id).value || 0);
const facesWith = (role) => [...roles].filter(([, r]) => r.role === role).map(([face]) => face);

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

function chosen() {
  const held = [...roles]
    .filter(([, r]) => r.role === 'support')
    .map(([face, r]) => `face ${face} holds ${r.directions.toUpperCase()}`);
  return [
    held.length ? held.join(', ') : 'No supports yet',
    `Loaded faces: ${facesWith('load').join(', ') || 'none'}`,
    `Torque faces: ${facesWith('torque').join(', ') || 'none'}`,
  ].join('\n');
}

function showPart() {
  if (!part) return;
  Viewer.show(part, {
    paint: (face) => COLOURS[roles.get(face)?.role] ?? '#b8b8b8',
    pick: (face) => {
      const role = $('role').value;
      const directions = ['x', 'y', 'z'].filter((a) => $(`h${a}`).checked).join('');
      if (roles.get(face)?.role === role) roles.delete(face);
      else if (role === 'support' && !directions) return say('Tick at least one direction.');
      else roles.set(face, { role, directions });
      say(chosen());
      Viewer.draw();
    },
  });
}

function probePoints() {
  return $('probes')
    .value.split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const point = line.split(/[\s,]+/).map(Number);
      if (point.length !== 3 || point.some(Number.isNaN))
        throw new Error(`Bad probe point: ${line}`);
      return point;
    });
}

function job() {
  const supports = [...roles]
    .filter(([, r]) => r.role === 'support')
    .map(([face, r]) => ({ faces: [face], directions: r.directions }));
  const spec = {
    material: $('material').value,
    size: number('size'),
    supports,
    load: facesWith('load'),
    force: [number('fx'), number('fy'), number('fz')],
    pressure: number('pressure'),
    gravity: $('gravity').checked,
    probes: probePoints(),
  };
  if (number('torque')) {
    spec.torque = {
      faces: facesWith('torque'),
      axis: $('axis').value,
      value: number('torque'),
    };
  }
  if ($('tired').checked)
    spec.fatigue = { ratio: number('ratio'), surface: $('surface').value };
  return spec;
}

const show = (value, digits = 4) =>
  value === null || value === undefined ? '-' : Number(value).toPrecision(digits);
const vector = (v) => v.map((x) => show(x)).join(', ');

function summary(r) {
  const lines = [
    `${r.material}, ${r.nodes} nodes, ${r.elements} elements`,
    `Max displacement: ${show(r.maxDisplacement)} mm`,
    `Max von Mises: ${show(r.maxVonMises)} MPa (inside elements: ${show(r.maxVonMisesSampled)})`,
    `Max Tresca: ${show(r.maxTresca)} MPa`,
    `Principal stresses: ${show(r.minPrincipal)} to ${show(r.maxPrincipal)} MPa`,
    `Safety factor, von Mises: ${show(r.safetyVonMises, 3)}, Tresca: ${show(r.safetyTresca, 3)}`,
    `Applied force (N): ${vector(r.applied)}`,
    `Reaction (N): ${vector(r.reaction)}`,
    `Imbalance: ${show(100 * r.imbalance, 2)}%`,
  ];
  if (r.fatigue) {
    const f = r.fatigue;
    lines.push(
      `Fatigue, R = ${f.ratio}: Goodman ${show(f.goodman, 3)}, Soderberg ${show(f.soderberg, 3)}, Gerber ${show(f.gerber, 3)}`,
      f.cycles === null
        ? 'No life limit found (screening only)'
        : `Estimated life: ${show(f.cycles, 3)} cycles`,
    );
  }
  for (const p of r.probes ?? []) {
    lines.push(
      `Probe ${vector(p.point)}: ${show(p.vonMises)} MPa, moved ${vector(p.displacement)} mm`,
    );
  }
  return lines.join('\n');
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
  part = answer = null;
  $('download').disabled = true;
  Viewer.show(null);
  const file = $('file').files[0];
  if (!file) return;
  say('Reading faces...');
  try {
    step = await file.text();
    part = await call({ type: 'faces', step });
    $('size').value = part.size;
    showPart();
    say('Click faces to set supports and loads. Drag to rotate.');
  } catch (error) {
    say(error.message);
  }
};

$('faces').onclick = showPart;
$('clear').onclick = () => {
  roles.clear();
  say(chosen());
  showPart();
};

$('form').onsubmit = async (event) => {
  event.preventDefault();
  if (!part) return say('Choose a STEP file first.');
  $('run').disabled = true;
  $('download').disabled = true;
  try {
    const spec = job();
    say('Solving...');
    const result = await call({ type: 'strength', step, spec });
    say(summary(result));
    Viewer.show(result.surface);
    const { surface, ...numbers } = result;
    answer = { job: spec, result: numbers };
    $('download').disabled = false;
  } catch (error) {
    say(error.message);
  }
  $('run').disabled = false;
};

$('download').onclick = () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(answer, null, 2)], { type: 'application/json' }),
  );
  link.download = 'strength-result.json';
  link.click();
  URL.revokeObjectURL(link.href);
};
