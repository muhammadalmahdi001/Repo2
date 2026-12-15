const $ = (id) => document.getElementById(id);
const state = { parts: [], project: null, armed: false };

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error((await response.json()).error);
  return response.headers.get('content-type').startsWith('application/json')
    ? response.json()
    : response.blob();
}

function numberField(box, key, value) {
  const label = document.createElement('label');
  const input = Object.assign(document.createElement('input'), {
    type: 'number',
    step: 'any',
    name: key,
    value,
  });
  label.append(key, input);
  box.append(label);
}

const read = (id) =>
  Object.fromEntries(
    [...$(id).querySelectorAll('input')].map((i) => [i.name, Number(i.value)]),
  );
const option = (value, text) => new Option(text, value);
const currentPart = () => state.parts.find((p) => p.name === $('part').value);
const currentRevision = () =>
  state.project?.revisions.find((r) => r.number === Number($('revision').value));

function showParameters(values = currentPart().defaults) {
  $('params').replaceChildren();
  for (const [key, value] of Object.entries(values)) numberField($('params'), key, value);
}

async function listProjects(selected) {
  const projects = await api('projects');
  $('project').replaceChildren(
    option('', 'Choose…'),
    ...projects.map((p) => option(p.id, `${p.name} (${p.part})`)),
  );
  $('project').value = selected ?? '';
  await openProject();
}

async function openProject() {
  const id = $('project').value;
  state.project = id ? await api(`projects/${id}`) : null;
  const revisions = state.project?.revisions ?? [];
  $('revision').replaceChildren(
    ...revisions.map((r) => option(r.number, `${r.number}: ${r.note}`)),
  );
  if (!state.project) return;
  $('revision').value = revisions.at(-1).number;
  $('part').value = state.project.part;
  showRevision();
}

function showRevision() {
  const revision = currentRevision();
  showParameters(revision.parameters);
  $('result').textContent = revision.analysis
    ? JSON.stringify(revision.analysis, null, 2)
    : 'Not analysed yet.';
}

function selected() {
  if (!state.project) throw new Error('Choose a project first');
  return `projects/${state.project.id}`;
}

async function create() {
  const body = { name: $('name').value, part: $('part').value, parameters: read('params') };
  const project = await api('projects', { method: 'POST', body });
  await listProjects(project.id);
}

async function revise() {
  const path = selected();
  await api(`${path}/revisions`, { method: 'POST', body: { parameters: read('params') } });
  await listProjects(state.project.id);
}

async function restore() {
  await api(`${selected()}/revisions/${currentRevision().number}/restore`, { method: 'POST' });
  await listProjects(state.project.id);
}

async function remove() {
  const path = selected();
  if (!state.armed) {
    state.armed = true;
    throw new Error('Press Delete again to confirm');
  }
  await api(path, { method: 'DELETE' });
  await listProjects();
}

async function analyze() {
  const { size, E, nu, Fx, Fy, Fz } = read('loads');
  const number = currentRevision()?.number;
  const path = `${selected()}/revisions/${number}/analyze`;
  const body = { size, E, nu, force: [Fx, Fy, Fz] };
  let job = await api(path, { method: 'POST', body });
  while (job.status === 'queued' || job.status === 'running') {
    $('status').textContent = `Job ${job.status}…`;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    job = await api(`jobs/${job.id}`);
  }
  if (job.status !== 'done') throw new Error(job.error ?? job.status);
  await listProjects(state.project.id);
  $('revision').value = number;
  showRevision();
}

function open(blob, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function report() {
  const number = currentRevision()?.number;
  open(await api(`${selected()}/revisions/${number}/report`), `report-${number}.html`);
}

async function exportPart(format) {
  const body = { name: $('part').value, parameters: read('params'), size: read('loads').size };
  open(await api(`export/${format}`, { method: 'POST', body }), `${body.name}.${format}`);
}

function handle(action) {
  return async (event) => {
    $('status').textContent = 'Working…';
    if (event.target.id !== 'remove') state.armed = false;
    try {
      await action(event);
      $('status').textContent = 'Ready';
    } catch (error) {
      $('status').textContent = error.message;
    }
  };
}

for (const [key, value] of Object.entries({
  size: 4,
  E: 210000,
  nu: 0.3,
  Fx: 0,
  Fy: 0,
  Fz: -100,
}))
  numberField($('loads'), key, value);
for (const [id, action] of Object.entries({ create, revise, restore, remove, analyze, report }))
  $(id).addEventListener('click', handle(action));
for (const button of document.querySelectorAll('[data-export]'))
  button.addEventListener(
    'click',
    handle(() => exportPart(button.dataset.export)),
  );
$('part').addEventListener(
  'change',
  handle(() => showParameters()),
);
$('project').addEventListener('change', handle(openProject));
$('revision').addEventListener('change', handle(showRevision));

await handle(async () => {
  state.parts = await api('parts');
  $('part').replaceChildren(...state.parts.map((p) => option(p.name, p.title)));
  showParameters();
  await listProjects();
})({ target: {} });
