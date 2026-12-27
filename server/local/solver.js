const $ = (id) => document.getElementById(id);
for (const id of ['fix', 'load']) {
  for (const face of ['x-min', 'x-max', 'y-min', 'y-max', 'z-min', 'z-max']) $(id).add(new Option(face));
}
$('load').value = 'x-max';

fetch('/api/solver/materials')
  .then((r) => r.json())
  .then((list) => {
    if (list.error) throw new Error(list.error);
    for (const [key, m] of Object.entries(list)) $('material').add(new Option(m.name, key));
  })
  .catch((error) => ($('out').textContent = `${error.message}. Start it, then reload this page.`));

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

$('form').onsubmit = async (event) => {
  event.preventDefault();
  $('run').disabled = true;
  $('out').textContent = 'Solving...';
  Viewer.show(null);
  try {
    const reply = await fetch('/api/solver/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        step: await $('file').files[0].text(),
        type: $('type').value,
        material: $('material').value,
        size: $('size').value,
        fix: $('fix').value,
        load: $('load').value,
        force: [$('fx').value, $('fy').value, $('fz').value],
      }),
    });
    const r = await reply.json();
    $('out').textContent = r.error ?? report(r);
    if (r.surface) Viewer.show(r.surface);
  } catch (error) {
    $('out').textContent = error.message;
  }
  $('run').disabled = false;
};
