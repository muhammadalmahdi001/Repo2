const $ = (id) => document.getElementById(id);
const PARTS = {
  bar: { length: 200, width: 10, height: 10 },
  plate: { length: 120, width: 40, thickness: 4, hole: 10 },
  bracket: { leg: 80, rise: 60, width: 30, thickness: 8 },
  tube: { length: 200, outer: 30, inner: 24 },
};
let step = '';

const say = (text) => ($('out').textContent = text);
const words = (id) => $(id).value.trim().split(/[\s,]+/).filter(Boolean);
const dims = () =>
  Object.fromEntries([...$('dims').querySelectorAll('input')].map((i) => [i.name, i.value]));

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
  $('dims').replaceChildren(
    ...Object.entries(PARTS[$('part').value]).map(([name, value]) => {
      const label = document.createElement('label');
      const input = Object.assign(document.createElement('input'), {
        name,
        value,
        type: 'number',
        step: 'any',
      });
      label.append(`${name} (mm)`, input);
      return label;
    })
  );
  $('name').replaceChildren(...Object.keys(PARTS[$('part').value]).map((n) => new Option(n, n)));
}

async function busy(task) {
  $('run').disabled = $('make').disabled = true;
  say('Working...');
  try {
    await task();
  } catch (error) {
    say(error.message);
  }
  $('run').disabled = $('make').disabled = false;
}

function report(tool, r) {
  if (tool === 'converge') {
    const rows = r.runs.map(
      (x) =>
        `${x.size.toFixed(2)} mm, ${x.elements} elements: ` +
        `${x.maxDisplacement.toPrecision(4)} mm, ${x.maxVonMises.toPrecision(4)} MPa`
    );
    const show = (v, unit) => (v === null ? 'not settling' : `${v.toPrecision(4)} ${unit}`);
    const { maxDisplacement, maxVonMises } = r.estimate;
    return `${rows.join('\n')}\nEstimated displacement: ${show(maxDisplacement, 'mm')}\nEstimated peak stress: ${show(maxVonMises, 'MPa')}`;
  }
  if (tool === 'size') {
    const name = $('name').value;
    return (
      `Smallest ${name}: ${r[name].toFixed(2)} mm\nSafety factor: ${r.safetyFactor.toFixed(2)}\n` +
      `Displacement: ${r.maxDisplacement.toPrecision(4)} mm\nMass: ${r.massKg.toPrecision(3)} kg`
    );
  }
  return (
    `Temperature change: ${r.temperatureChange} deg C\n` +
    `Max displacement: ${r.maxDisplacement.toPrecision(4)} mm\n` +
    `Typical stress: ${r.typicalVonMises.toPrecision(4)} MPa, peak: ${r.maxVonMises.toPrecision(4)} MPa`
  );
}

$('part').append(...Object.keys(PARTS).map((n) => new Option(n, n)));
$('part').onchange = showPart;
showPart();

fetch('/api/solver/materials')
  .then((r) => r.json())
  .then((list) => {
    if (list.error) throw new Error(list.error);
    for (const [key, m] of Object.entries(list)) $('material').add(new Option(m.name, key));
  })
  .catch((error) => say(`${error.message}. Start it, then reload this page.`));

$('make').onclick = () =>
  busy(async () => {
    const made = await call({ type: 'make', part: $('part').value, dims: dims() });
    step = made.step;
    $('save').disabled = false;
    Viewer.show(made.preview, { paint: () => '#b8b8b8' });
    say('Part ready.');
  });

$('file').onchange = () =>
  busy(async () => {
    step = '';
    $('save').disabled = true;
    Viewer.show(null);
    if (!$('file').files[0]) return say('No file chosen.');
    const text = await $('file').files[0].text();
    Viewer.show(await call({ type: 'faces', step: text }), { paint: () => '#b8b8b8' });
    step = text;
    say('File loaded. Sizing still uses the part chosen above.');
  });

$('save').onclick = () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([step]));
  link.download = `${$('part').value}.step`;
  link.click();
  URL.revokeObjectURL(link.href);
};

$('form').onsubmit = (event) => {
  event.preventDefault();
  const tool = $('tool').value;
  if (tool !== 'size' && !step) return say('Make a part or load a STEP file first.');
  const value = (id) => $(id).value;
  busy(async () => {
    const result = await call({
      type: tool,
      step,
      part: value('part'),
      dims: dims(),
      fix: words('fix'),
      load: words('load'),
      force: [value('fx'), value('fy'), value('fz')],
      ...Object.fromEntries(
        ['material', 'pressure', 'size', 'name', 'low', 'high', 'safety', 'deflection', 'temperature']
          .map((id) => [id, value(id)])
      ),
    });
    if (result.surface) Viewer.show(result.surface);
    say(report(tool, result));
  });
};
