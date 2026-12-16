const $ = (id) => document.getElementById(id);

function field(name, value, label = name) {
  const l = document.createElement('label');
  const input = Object.assign(document.createElement('input'), {
    type: 'number',
    step: 'any',
    name,
    value,
  });
  l.append(label, input);
  return l;
}

const numbers = (node) =>
  Object.fromEntries([...node.querySelectorAll('input')].map((i) => [i.name, Number(i.value)]));

function showSize() {
  $('size').replaceChildren(
    ...($('geometry').value === 'plane'
      ? [field('area', 1e6, 'Area mm²')]
      : [field('radius', 50, 'Inner radius mm'), field('length', 1000, 'Length mm')]),
  );
}

function addLayer(thickness = 100, k = 1) {
  const div = document.createElement('div');
  const remove = Object.assign(document.createElement('button'), { textContent: 'Remove' });
  remove.addEventListener('click', () => div.remove());
  div.append(field('thickness', thickness, 'Thickness mm'), field('k', k, 'k W/(m·K)'), remove);
  $('layers').append(div);
}

async function solve() {
  $('result').hidden = true;
  const response = await fetch('/api/thermal/wall', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      geometry: $('geometry').value,
      ...numbers($('size')),
      ...numbers($('conditions')),
      layers: [...$('layers').children].map(numbers),
    }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  const body = $('result').querySelector('tbody');
  body.replaceChildren();
  data.resistances.forEach((r, i) => {
    const row = body.insertRow();
    row.insertCell().textContent = r.name;
    row.insertCell().textContent = Number(r.R.toPrecision(4));
    row.insertCell().textContent = Number(data.temperatures[i + 1].toFixed(2));
  });
  $('result').hidden = false;
  $('flow').textContent =
    `Heat flow ${data.heatFlowW.toPrecision(5)} W through total resistance ${data.totalResistance.toPrecision(4)} K/W.`;
  $('status').textContent = '';
}

$('conditions').append(
  field('tInner', 100, 'Inside °C'),
  field('tOuter', 20, 'Outside °C'),
  field('hInner', 25, 'h inside W/(m²·K)'),
  field('hOuter', 10, 'h outside W/(m²·K)'),
);
$('geometry').addEventListener('change', showSize);
$('add').addEventListener('click', () => addLayer());
$('solve').addEventListener('click', () =>
  solve().catch((error) => ($('status').textContent = error.message)),
);
showSize();
addLayer();
