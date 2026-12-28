const $ = (id) => document.getElementById(id);
const SIZES = { bar: { length: 200, width: 10, height: 10 }, plate: { length: 120, width: 40, thickness: 4, hole: 10 }, bracket: { leg: 80, rise: 60, width: 30, thickness: 8 }, tube: { length: 200, outer: 30, inner: 24 } };
let token = '';
try {
  token = JSON.parse(localStorage.getItem('cadbook.session')).token;
} catch {
  $('status').textContent = 'Sign in to CADbook first, then reload this page.';
}
let step = '';
let waiting = '';
let script = null;

async function api(path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(`/api/laptop/${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
const fail = (error) => ($('out').textContent = error.message);

function dims() {
  $('dims').replaceChildren(
    ...Object.entries(SIZES[$('part').value]).map(([name, value]) => {
      const label = document.createElement('label');
      const input = Object.assign(document.createElement('input'), { name, value, type: 'number', size: 5 });
      label.append(` ${name} (mm) `, input);
      return label;
    })
  );
}

function save(name, text) {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text])), download: name });
  link.click();
}

function show(record) {
  const r = record.result;
  if (record.type === 'draw') {
    step = r.step;
    $('sheet').src = URL.createObjectURL(new Blob([r.svg], { type: 'image/svg+xml' }));
    $('sheet').hidden = false;
    $('out').textContent = `Drawn: ${r.title}`;
  } else if (record.type === 'make') {
    step = r.step;
    Viewer.show(r.preview, { paint: () => '#b8b8b8' });
    $('out').textContent = 'Part ready.';
  } else {
    if (r.surface) Viewer.show(r.surface);
    $('out').textContent = r.runs.map((x) => `${x.elements} elements: ${x.maxDisplacement.toFixed(3)} mm, ${x.maxVonMises.toFixed(1)} MPa`).join('\n');
  }
}

async function listFiles() {
  const { files } = await api('files');
  $('files').replaceChildren(
    ...files.map((name) => {
      const item = document.createElement('li');
      const open = Object.assign(document.createElement('button'), { textContent: `Open ${new Date(Number(name.split('-')[0])).toLocaleString()}` });
      const get = Object.assign(document.createElement('button'), { textContent: 'Download' });
      open.onclick = () => api(`files/${name}`).then(show).catch(fail);
      get.onclick = () =>
        api(`files/${name}`)
          .then((f) =>
            f.type === 'draw'
              ? (save('drawing.svg', f.result.svg), save('model.step', f.result.step), save('model.stl', Uint8Array.from(atob(f.result.stl), (c) => c.charCodeAt(0))))
              : f.type === 'make'
              ? save('part.step', f.result.step)
              : save('results.csv', ['elements,displacement_mm,von_mises_MPa', ...f.result.runs.map((x) => `${x.elements},${x.maxDisplacement},${x.maxVonMises}`)].join('\n'))
          )
          .catch(fail);
      item.append(open, ' ', get);
      return item;
    })
  );
}

async function poll() {
  try {
    const { online, permanent, job } = await api('status');
    $('status').textContent = `Laptop: ${online || job?.status === 'running' ? 'connected' : 'not connected'}${permanent ? '' : ' · files are temporary on this server'}`;
    if (waiting && job?.id === waiting) {
      $('out').textContent = job.status === 'queued' ? 'Waiting for your laptop…' : job.progress || job.status;
      if (job.status === 'done') {
        show(await api(`files/${waiting}.json`));
        waiting = '';
        await listFiles();
      } else if (job.status === 'failed') waiting = '';
    }
  } catch (error) {
    $('status').textContent = error.message;
  }
  setTimeout(poll, 2000);
}

const send = (request) => api('jobs', request).then(({ id }) => (waiting = id)).catch(fail);
$('part').onchange = dims;
// The AI on the server writes the program; the laptop builds it. A second request changes the same design.
$('draw').onclick = async () => {
  const content = $('ask').value.trim();
  if (!content) return;
  $('draw').disabled = true;
  $('out').textContent = 'Writing the drawing instructions…';
  try {
    const res = await fetch('/api/ai/autodraw', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content }], script }),
    });
    const reply = await res.json();
    if (!res.ok || !reply.script) throw new Error(reply.error || reply.message || 'No drawing came back.');
    script = reply.script;
    await send({ type: 'draw', script });
  } catch (error) {
    fail(error);
  }
  $('draw').disabled = false;
};
$('make').onclick = () => send({ type: 'make', part: $('part').value, dims: Object.fromEntries([...$('dims').querySelectorAll('input')].map((i) => [i.name, i.value])) });
$('file').onchange = async () => (step = (await $('file').files[0]?.text()) ?? step);
$('run').onclick = () =>
  step
    ? send({ type: 'converge', step, material: $('material').value, fix: ['x-min'], load: ['x-max'], force: [0, 0, Number($('fz').value)], pressure: 0, size: '' })
    : fail(new Error('Make a part or choose a STEP file first.'));
$('pair').onclick = () =>
  api('pair', {})
    .then(({ key, stable }) => {
      $('command').value = `powershell -NoProfile -ExecutionPolicy Bypass -Command "$env:CADBOOK_KEY='${key}'; irm https://raw.githubusercontent.com/muhammadalmahdi001/Repo2/main/install.ps1 | iex"`;
      if (!stable) fail(new Error('AUTH_SECRET is not set on the server, so this key will stop working at the next restart.'));
    })
    .catch(fail);
dims();
if (token) {
  poll();
  listFiles().catch(fail);
}
