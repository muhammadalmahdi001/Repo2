const $ = (id) => document.getElementById(id);
const roles = new Map();
let part = null;
let step = '';

const say = (text) => ($('out').textContent = text);
const facesWith = (role) => [...roles].filter(([, r]) => r === role).map(([face]) => face);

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
  Viewer.show(part, {
    paint: (face) => ({ fix: '#2563eb', load: '#dc2626' })[roles.get(face)] ?? '#b8b8b8',
    pick: (face) => {
      const role = $('role').value;
      if (roles.get(face) === role) roles.delete(face);
      else roles.set(face, role);
      say(`Hot faces: ${facesWith('load').length}, cold faces: ${facesWith('fix').length}`);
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
  .catch((error) => say(error.message));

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
    say('Click the hot and cold faces.');
  } catch (error) {
    say(error.message);
  }
};

$('run').onclick = async () => {
  if (!part) return say('Choose a STEP file first.');
  $('run').disabled = true;
  say('Solving...');
  try {
    const r = await call({
      step,
      type: 'thermal',
      material: $('material').value,
      size: $('size').value,
      mode: $('mode').value,
      value: $('value').value,
      cold: $('cold').value,
      fix: facesWith('fix'),
      load: facesWith('load'),
    });
    say(`Coldest: ${r.minTemp.toFixed(2)} deg C\nHottest: ${r.maxTemp.toFixed(2)} deg C\nElements: ${r.elements}`);
    Viewer.show(r.surface);
  } catch (error) {
    say(error.message);
  }
  $('run').disabled = false;
};
