// API-002: HTTP API with job queue, versioned projects, exports and reports.
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { analyze, boxStl } from './engine.js';
import { analyzeQuadratic } from './quadratic.js';
import { calculate, listCalculators } from './calculators.js';
import { partSurface, analyzeSetup, checkSetup } from './faces.js';
import { analyzeBeam } from './beam.js';
import { extraRoutes, extraPages } from './extra-routes.js';
import { SHAPES, sectionProperties } from './sections.js';
import * as parts from './parts.js';
import { toStl, toObj, toPly, toVtk, qualityReport, massProperties } from './meshtools.js';

const page = new URL('../public/index.html', import.meta.url);
const MAX_BODY = 20000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function need(condition, message, status = 400) {
  if (!condition) throw new HttpError(status, message);
}

// ------------------------------------------------------------ job queue
// Runs a limited number of jobs at a time. Only queued jobs can be cancelled.
export class JobQueue {
  constructor({ concurrency = 1, maxQueued = 20, keep = 100 } = {}) {
    this.concurrency = concurrency;
    this.maxQueued = maxQueued;
    this.keep = keep;
    this.jobs = new Map();
    this.waiting = [];
    this.running = 0;
  }

  add(kind, work) {
    need(this.waiting.length < this.maxQueued, 'the job queue is full', 429);
    const job = {
      id: randomUUID(),
      kind,
      status: 'queued',
      created: new Date().toISOString(),
      log: ['queued'],
    };
    this.jobs.set(job.id, job);
    this.waiting.push({ job, work });
    this.next();
    return job;
  }

  get(id) {
    const job = this.jobs.get(id);
    need(job, 'job not found', 404);
    return job;
  }

  list() {
    return [...this.jobs.values()].map(({ result, ...summary }) => summary);
  }

  cancel(id) {
    const job = this.get(id);
    need(job.status === 'queued', `a ${job.status} job cannot be cancelled`, 409);
    this.waiting = this.waiting.filter((entry) => entry.job !== job);
    job.status = 'cancelled';
    job.log.push('cancelled');
    return job;
  }

  next() {
    while (this.running < this.concurrency && this.waiting.length) {
      const { job, work } = this.waiting.shift();
      this.running += 1;
      job.status = 'running';
      job.log.push('running');
      const started = Date.now();
      Promise.resolve()
        .then(work)
        .then((result) => {
          job.status = 'done';
          job.result = result;
        })
        .catch((error) => {
          job.status = 'failed';
          job.error =
            error.code === 'ENOENT' ? 'a required solver is not installed' : error.message;
        })
        .finally(() => {
          job.milliseconds = Date.now() - started;
          job.log.push(job.status);
          this.running -= 1;
          this.prune();
          this.next();
        });
    }
  }

  prune() {
    const finished = [...this.jobs.values()].filter(
      (job) => job.status !== 'queued' && job.status !== 'running',
    );
    for (const job of finished.slice(0, Math.max(0, finished.length - this.keep)))
      this.jobs.delete(job.id);
  }
}

// ------------------------------------------------------------ project store
// One JSON file per project. Every change of design adds a new revision.
export class ProjectStore {
  constructor(folder) {
    this.folder = folder;
    this.pending = Promise.resolve();
  }

  file(id) {
    need(/^[0-9a-f-]{36}$/.test(id), 'bad project id');
    return join(this.folder, `${id}.json`);
  }

  // Writes are chained so that two requests cannot overwrite each other.
  locked(work) {
    const result = this.pending.then(work);
    this.pending = result.catch(() => {});
    return result;
  }

  async save(project) {
    await mkdir(this.folder, { recursive: true });
    const target = this.file(project.id);
    await writeFile(`${target}.tmp`, JSON.stringify(project, null, 2));
    await rename(`${target}.tmp`, target);
    return project;
  }

  async load(id) {
    try {
      return JSON.parse(await readFile(this.file(id), 'utf8'));
    } catch (error) {
      need(error.code !== 'ENOENT', 'project not found', 404);
      throw error;
    }
  }

  async list() {
    await mkdir(this.folder, { recursive: true });
    const names = (await readdir(this.folder)).filter((n) => n.endsWith('.json'));
    const projects = await Promise.all(names.map((n) => this.load(n.slice(0, -5))));
    return projects.map(({ id, name, part, revisions }) => ({
      id,
      name,
      part,
      revisions: revisions.length,
    }));
  }

  create({ name, part, parameters = {} }) {
    need(typeof name === 'string' && name.trim() && name.length <= 80, 'name is required');
    const resolved = parts.resolveParameters(part, parameters);
    return this.locked(() =>
      this.save({
        id: randomUUID(),
        name: name.trim(),
        part,
        revisions: [revision(1, resolved, 'created')],
      }),
    );
  }

  revise(id, { parameters, note = 'edited' }) {
    need(parameters && typeof parameters === 'object', 'parameters are required');
    return this.locked(async () => {
      const project = await this.load(id);
      const last = project.revisions.at(-1);
      const resolved = parts.resolveParameters(project.part, {
        ...last.parameters,
        ...parameters,
      });
      project.revisions.push(revision(last.number + 1, resolved, String(note).slice(0, 200)));
      return this.save(project);
    });
  }

  // Undo keeps history: it copies an older revision to the top.
  restore(id, number) {
    return this.locked(async () => {
      const project = await this.load(id);
      const old = findRevision(project, number);
      const next = project.revisions.at(-1).number + 1;
      project.revisions.push(revision(next, old.parameters, `restored ${old.number}`));
      return this.save(project);
    });
  }

  record(id, number, analysis) {
    return this.locked(async () => {
      const project = await this.load(id);
      findRevision(project, number).analysis = analysis;
      return this.save(project);
    });
  }

  remove(id) {
    return this.locked(async () => {
      await this.load(id);
      await rm(this.file(id));
      return { removed: id };
    });
  }
}

const revision = (number, parameters, note) => ({
  number,
  parameters,
  note,
  created: new Date().toISOString(),
});

function findRevision(project, number) {
  const found = project.revisions.find((r) => r.number === Number(number));
  need(found, 'revision not found', 404);
  return found;
}

export function compareRevisions(project, first, second) {
  const a = findRevision(project, first);
  const b = findRevision(project, second);
  const changed = Object.keys(a.parameters)
    .filter((key) => a.parameters[key] !== b.parameters[key])
    .map((key) => ({ key, from: a.parameters[key], to: b.parameters[key] }));
  const results = ['maxDisplacement', 'maxVonMises', 'exactVolume']
    .filter((key) => a.analysis && b.analysis)
    .map((key) => ({
      key,
      from: a.analysis[key],
      to: b.analysis[key],
      percent: (100 * (b.analysis[key] - a.analysis[key])) / a.analysis[key],
    }));
  return { changed, results };
}

// ------------------------------------------------------------ report
const escape = (value) => String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const table = (rows) =>
  `<table>${rows
    .map(([k, v]) => `<tr><th>${escape(k)}</th><td>${escape(v)}</td></tr>`)
    .join('')}</table>`;

export function report(project, number) {
  const r = findRevision(project, number);
  const a = r.analysis;
  const results = a
    ? table([
        ['Max displacement (mm)', a.maxDisplacement],
        ['Max von Mises (MPa)', a.maxVonMises],
        ['Nodes', a.nodes],
        ['Elements', a.elements],
        ['Mesh size (mm)', a.input.size],
        ['E (MPa), user supplied', a.input.E],
        ['Poisson ratio, user supplied', a.input.nu],
        ['Total force (N)', a.input.force.join(', ')],
      ])
    : '<p>No analysis has been run for this revision.</p>';
  return `<!doctype html><meta charset="utf-8"><title>${escape(project.name)}</title>
<style>body{font:14px sans-serif;margin:24px}th,td{border:1px solid #999;padding:4px 8px;text-align:left}table{border-collapse:collapse}</style>
<h1>${escape(project.name)}</h1>
<p>${escape(parts.PARTS[project.part].title)}, revision ${r.number}</p>
<h2>Parameters (mm)</h2>${table(Object.entries(r.parameters))}
<h2>Linear static results</h2>${results}
<h2>Limitations</h2>
<p>Linear elastic, small displacement. No mesh convergence study has been made. Peak stress near
supports and sharp corners depends on the mesh. This is not a certification.</p>\n`;
}

// ------------------------------------------------------------ exports
const EXPORTS = {
  stl: ['model/stl', toStl],
  obj: ['model/obj', toObj],
  ply: ['application/octet-stream', toPly],
  vtk: ['text/plain', toVtk],
};

async function exportPart(format, { name, parameters, size }) {
  if (format === 'step')
    return { type: 'model/step', body: await parts.exportStep(name, parameters) };
  need(Object.hasOwn(EXPORTS, format), 'unknown export format', 404);
  const [type, write] = EXPORTS[format];
  return { type, body: write(await parts.meshPart(name, parameters, size)) };
}

// ------------------------------------------------------------ routes
const raw = (type, body) => ({ raw: true, type, body });

function buildRoutes({ queue, store }) {
  const routes = [];
  const route = (method, pattern, handler) =>
    routes.push({ method, parts: pattern.split('/'), handler });

  route('GET', '/', async () => raw('text/html; charset=utf-8', await readFile(page)));
  for (const [path, file, type] of [
    ['/studio', 'studio.html', 'text/html'],
    ['/studio.js', 'studio.js', 'text/javascript'],
    ['/beam', 'beam.html', 'text/html'],
    ['/beam.js', 'beam.js', 'text/javascript'],
    ['/faces', 'faces.html', 'text/html'],
    ['/faces.js', 'faces.js', 'text/javascript'],
    ['/calculators', 'calculators.html', 'text/html'],
    ['/calculators.js', 'calculators.js', 'text/javascript'],
    ...extraPages,
  ])
    route('GET', path, async () =>
      raw(`${type}; charset=utf-8`, await readFile(new URL(file, page))),
    );
  route('GET', '/api/calculators', () => listCalculators());
  route('POST', '/api/calculators/:id', ({ params, body }) => calculate(params.id, body));
  route('POST', '/api/surface', ({ body }) => partSurface(body));
  route('POST', '/api/setup/jobs', ({ body }) => {
    checkSetup(body);
    return queue.add('setup-analysis', () => analyzeSetup(body));
  });
  route('GET', '/api/sections', () => SHAPES);
  route('POST', '/api/sections/:shape', ({ params, body }) =>
    sectionProperties(params.shape, body),
  );
  route('POST', '/api/beam', ({ body }) => analyzeBeam(body));
  route('GET', '/api/parts', () => parts.listParts());
  route('POST', '/api/analyze', ({ body }) => analyze(body));
  route('POST', '/api/analyze/quadratic', ({ body }) => analyzeQuadratic(body));
  route('POST', '/api/export/stl', ({ body }) => raw('model/stl', boxStl(body)));

  route('POST', '/api/mesh', async ({ body }) => {
    const mesh = await parts.meshPart(body.name, body.parameters, body.size);
    return {
      ...mesh,
      quality: qualityReport(mesh),
      volume: massProperties(mesh, 1).volume,
    };
  });
  route('POST', '/api/export/:format', async ({ params, body }) => {
    const { type, body: content } = await exportPart(params.format, body);
    return raw(type, content);
  });

  route('POST', '/api/jobs', ({ body }) =>
    queue.add('analysis', () => parts.analyzePart(body)),
  );
  route('GET', '/api/jobs', () => queue.list());
  route('GET', '/api/jobs/:id', ({ params }) => queue.get(params.id));
  route('DELETE', '/api/jobs/:id', ({ params }) => queue.cancel(params.id));

  route('GET', '/api/projects', () => store.list());
  route('POST', '/api/projects', ({ body }) => store.create(body));
  route('GET', '/api/projects/:id', ({ params }) => store.load(params.id));
  route('DELETE', '/api/projects/:id', ({ params }) => store.remove(params.id));
  route('POST', '/api/projects/:id/revisions', ({ params, body }) =>
    store.revise(params.id, body),
  );
  route('POST', '/api/projects/:id/revisions/:number/restore', ({ params }) =>
    store.restore(params.id, params.number),
  );
  route('POST', '/api/projects/:id/revisions/:number/analyze', async ({ params, body }) => {
    const project = await store.load(params.id);
    const target = findRevision(project, params.number);
    const input = {
      size: body.size ?? 4,
      E: body.E,
      nu: body.nu,
      force: body.force,
    };
    return queue.add('project-analysis', async () => {
      const result = await parts.analyzePart({
        ...input,
        name: project.part,
        parameters: target.parameters,
      });
      await store.record(project.id, target.number, { ...result, input });
      return result;
    });
  });
  route('GET', '/api/projects/:id/compare/:first/:second', async ({ params }) =>
    compareRevisions(await store.load(params.id), params.first, params.second),
  );
  route('GET', '/api/projects/:id/revisions/:number/report', async ({ params }) =>
    raw('text/html; charset=utf-8', report(await store.load(params.id), params.number)),
  );
  for (const [method, path, handler] of extraRoutes) route(method, path, handler);
  return routes;
}

function match(routes, method, path) {
  const segments = path.split('/');
  for (const route of routes) {
    if (route.method !== method || route.parts.length !== segments.length) continue;
    const params = {};
    const found = route.parts.every((part, i) => {
      if (!part.startsWith(':')) return part === segments[i];
      params[part.slice(1)] = segments[i];
      return segments[i] !== '';
    });
    if (found) return { handler: route.handler, params };
  }
  return null;
}

async function readJson(req) {
  // Requiring JSON stops other web sites from posting to a local server without a preflight.
  need(req.headers['content-type']?.startsWith('application/json'), 'send JSON', 415);
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    need(text.length <= MAX_BODY, 'request too large', 413);
  }
  try {
    const body = JSON.parse(text);
    need(body && typeof body === 'object', 'body must be a JSON object');
    return body;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'invalid JSON');
  }
}

export function createApp({ dataFolder = 'data', queueOptions } = {}) {
  const queue = new JobQueue(queueOptions);
  const store = new ProjectStore(dataFolder);
  const routes = buildRoutes({ queue, store });
  return createServer(async (req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff' });
      res.end(body);
    };
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      const found = match(routes, req.method, path);
      need(found, 'not found', 404);
      const body =
        req.method === 'POST' && !path.endsWith('/restore') ? await readJson(req) : {};
      const result = await found.handler({ params: found.params, body });
      if (result?.raw) return send(200, result.type, result.body);
      send(200, 'application/json', JSON.stringify(result));
    } catch (error) {
      const missing = error.code === 'ENOENT';
      const status = error.status ?? (missing ? 503 : 400);
      const message = missing ? 'a required solver is not installed' : error.message;
      send(status, 'application/json', JSON.stringify({ error: message }));
    }
  });
}
