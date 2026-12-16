const $ = (id) => document.getElementById(id);
let shapes = {};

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

function showDimensions() {
  $('dimensions').replaceChildren(
    ...Object.entries(shapes[$('shape').value].defaults).map(([name, value]) => {
      const label = document.createElement('label');
      const input = Object.assign(document.createElement('input'), {
        type: 'number',
        step: 'any',
        name,
        value,
      });
      label.append(name, input);
      return label;
    }),
  );
}

function fill(id, values) {
  const body = $(id).querySelector('tbody');
  body.replaceChildren();
  values.forEach((value, i) => {
    const row = body.insertRow();
    row.insertCell().textContent = i + 1;
    row.insertCell().textContent = Number(value.toPrecision(5));
  });
  $(id).hidden = false;
}

async function solve() {
  $('frequencies').hidden = true;
  $('buckling').hidden = true;
  const length = Number($('length').value);
  const supports = [{ type: $('left').value, x: 0 }];
  if ($('right').value !== 'free') supports.push({ type: $('right').value, x: length });
  const body = {
    length,
    E: Number($('E').value),
    rho: Number($('rho').value),
    shape: $('shape').value,
    dimensions: Object.fromEntries(
      [...$('dimensions').querySelectorAll('input')].map((i) => [i.name, Number(i.value)]),
    ),
    supports,
  };
  fill('frequencies', (await api('beam/modal', body)).frequenciesHz);
  $('status').textContent = 'Frequencies calculated.';
  try {
    fill('buckling', (await api('beam/buckling', body)).criticalLoadsN);
  } catch (error) {
    $('status').textContent = `Frequencies calculated. Buckling: ${error.message}`;
  }
}

$('shape').addEventListener('change', showDimensions);
$('solve').addEventListener('click', () =>
  solve().catch((error) => ($('status').textContent = error.message)),
);

try {
  shapes = await api('sections');
  $('shape').replaceChildren(...Object.keys(shapes).map((s) => new Option(s, s)));
  showDimensions();
} catch (error) {
  $('status').textContent = error.message;
}
