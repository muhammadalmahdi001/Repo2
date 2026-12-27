const $ = (id) => document.getElementById(id);
for (const id of ['fix', 'load']) {
  for (const face of ['x-min', 'x-max', 'y-min', 'y-max', 'z-min', 'z-max']) $(id).add(new Option(face));
}
$('load').value = 'x-max';

$('run').onclick = async () => {
  const file = $('file').files[0];
  if (!file) return ($('out').textContent = 'Choose a STEP file first.');
  $('run').disabled = true;
  $('out').textContent = 'Solving...';
  try {
    const reply = await fetch('/api/solver/static', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        step: await file.text(),
        size: $('size').value,
        fix: $('fix').value,
        load: $('load').value,
        force: [$('fx').value, $('fy').value, $('fz').value],
        e: $('e').value,
        nu: $('nu').value,
      }),
    });
    const r = await reply.json();
    $('out').textContent = r.error
      ? r.error
      : `Max displacement: ${r.maxDisplacement.toPrecision(4)} mm\nMax von Mises: ${r.maxVonMises.toPrecision(4)} MPa\nNodes: ${r.nodes}, elements: ${r.elements}`;
  } catch (error) {
    $('out').textContent = error.message;
  }
  $('run').disabled = false;
};
