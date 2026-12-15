const $ = (id) => document.getElementById(id);
let calculators = [];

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

function showFields() {
  const { inputs } = calculators.find((c) => c.id === $('kind').value);
  $('results').replaceChildren();
  $('status').textContent = '';
  $('fields').replaceChildren(
    ...Object.entries(inputs).map(([name, [unit, value]]) => {
      const label = document.createElement('label');
      const input = Object.assign(document.createElement('input'), {
        type: 'number',
        step: 'any',
        required: true,
        name,
        value,
      });
      label.append(`${name} (${unit})`, input);
      return label;
    }),
  );
}

function showResults(results) {
  $('results').replaceChildren();
  for (const [name, value] of Object.entries(results)) {
    const row = $('results').insertRow();
    row.insertCell().textContent = name;
    row.insertCell().textContent = Number(value.toPrecision(5));
  }
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const values = Object.fromEntries(
    [...$('fields').querySelectorAll('input')].map((i) => [i.name, Number(i.value)]),
  );
  try {
    showResults((await api(`calculators/${$('kind').value}`, values)).results);
    $('status').textContent = '';
  } catch (error) {
    $('results').replaceChildren();
    $('status').textContent = error.message;
  }
});
$('kind').addEventListener('change', showFields);

try {
  calculators = await api('calculators');
  $('kind').replaceChildren(...calculators.map((c) => new Option(c.title, c.id)));
  showFields();
} catch (error) {
  $('status').textContent = error.message;
}
