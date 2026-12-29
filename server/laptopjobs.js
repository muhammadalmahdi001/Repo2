// Render as control centre: signed-in users queue jobs, their own paired laptop runs them.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeReport } from './report.js';
import { streamPlan } from './plan.js';

const TYPES = ['make', 'converge', 'draw', 'freecad', 'report'];

// Files go to a private Supabase Storage bucket when configured, else to local (temporary) disk.
function store(env, dir) {
  const { SUPABASE_URL: url, SUPABASE_KEY: key, SUPABASE_BUCKET: bucket = 'cadbook' } = env;
  if (url && key) {
    const call = async (path, options = {}) => {
      const res = await fetch(`${url}/storage/v1/object/${path}`, {
        ...options,
        headers: { authorization: `Bearer ${key}`, apikey: key, 'content-type': 'application/json', 'x-upsert': 'true' },
      });
      if (!res.ok) throw new Error(`Storage answered ${res.status}`);
      return res.json();
    };
    return {
      permanent: true,
      save: (uid, name, value) => call(`${bucket}/${uid}/${name}`, { method: 'POST', body: JSON.stringify(value) }),
      load: (uid, name) => call(`${bucket}/${uid}/${name}`),
      list: async (uid) =>
        (await call(`list/${bucket}`, { method: 'POST', body: JSON.stringify({ prefix: uid, limit: 50, sortBy: { column: 'name', order: 'desc' } }) })).map((f) => f.name),
    };
  }
  return {
    permanent: false,
    save: async (uid, name, value) => {
      await mkdir(join(dir, uid), { recursive: true });
      await writeFile(join(dir, uid, name), JSON.stringify(value));
    },
    load: async (uid, name) => JSON.parse(await readFile(join(dir, uid, name), 'utf8')),
    list: async (uid) => (await readdir(join(dir, uid)).catch(() => [])).sort().reverse().slice(0, 50),
  };
}

export function laptopJobs({ env, dir, auth, readJson, sendJson }) {
  const files = store(env, dir);
  const users = new Map();
  const state = (uid) => users.get(uid) ?? users.set(uid, { seen: 0, job: null }).get(uid);
  const sign = (uid) => createHmac('sha256', auth.secret).update(`laptop:${uid}`).digest('hex');
  const clean = (id) => String(id).replace(/[^\w-]/g, '_');

  function laptop(req) {
    const [, uid = '', mac = ''] = /^Laptop ([\w-]+)\.([0-9a-f]{64})$/.exec(req.headers.authorization ?? '') ?? [];
    return mac && timingSafeEqual(Buffer.from(mac), Buffer.from(sign(uid))) ? uid : null;
  }

  return async function handle(req, res, url) {
    const route = `${req.method} ${url.pathname.slice('/api/laptop'.length)}`;
    if (route === 'GET /next' || route === 'POST /update') {
      const uid = laptop(req);
      if (!uid) return sendJson(res, 401, { error: 'Unknown pairing key' });
      const me = state(uid);
      me.seen = Date.now();
      if (route === 'GET /next') {
        const job = me.job?.status === 'queued' ? me.job : null;
        if (job) job.status = 'running';
        return sendJson(res, 200, { job: job && { id: job.id, request: job.request } });
      }
      const body = await readJson(req, 40_000_000);
      const job = me.job;
      if (!job || job.id !== body.id) return sendJson(res, 200, { ok: false });
      if (typeof body.image === 'string' && body.image.length < 4_000_000) {
        job.image = body.image;
        job.shot = (job.shot ?? 0) + 1;
        job.shown = String(body.shown ?? '').slice(0, 80);
      }
      if (body.progress) job.progress = String(body.progress).slice(0, 300);
      if (body.error) Object.assign(job, { status: 'failed', progress: String(body.error).slice(0, 500) });
      if (body.result) {
        const record = { id: job.id, type: job.request.type, date: new Date().toISOString(), script: job.request.script ?? (job.feed && JSON.stringify({ request: job.request.ask, parts: job.feed })), result: body.result };
        try {
          await files.save(uid, `${job.id}.json`, record);
          job.status = 'done';
        } catch (error) {
          Object.assign(job, { status: 'failed', progress: `Could not save: ${error.message}` });
        }
      }
      // Parts the planner has finished since the laptop last asked.
      return sendJson(res, 200, { ok: true, more: job.feed?.slice(Number(body.have) || 0) ?? [] });
    }

    const uid = clean(auth.authenticate(req).sub);
    const me = state(uid);
    if (route === 'GET /status') {
      const { id, status, progress, shot, shown, image } = me.job ?? {};
      // The picture of the FreeCAD window is sent only when the page has not got it yet.
      const fresh = shot && Number(url.searchParams.get('shot') ?? shot) !== shot;
      return sendJson(res, 200, {
        online: Date.now() - me.seen < 15000,
        permanent: files.permanent,
        job: id ? { id, status, progress, shot, shown, image: fresh ? image : undefined } : null,
      });
    }
    if (route === 'POST /pair') return sendJson(res, 200, { key: `${uid}.${sign(uid)}`, stable: auth.secretFromEnv });
    if (route === 'POST /report') {
      if (me.writing) return sendJson(res, 429, { error: 'A report is already being written' });
      me.writing = true;
      try {
        return sendJson(res, 200, await writeReport(await readJson(req, 500_000), env));
      } catch (error) {
        return sendJson(res, 502, { error: error.message });
      } finally {
        me.writing = false;
      }
    }
    if (route === 'POST /plan') {
      const body = await readJson(req, 2_000_000);
      // One JSON object per line, sent as the AI thinks.
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      const stop = new AbortController();
      res.on('close', () => stop.abort());
      const emit = (event) => res.write(`${JSON.stringify(event)}\n`);
      try {
        await streamPlan(body, emit, env, fetch, stop.signal);
      } catch (error) {
        emit({ type: 'error', text: error.message });
      }
      return res.end();
    }
    if (route === 'POST /feed') {
      const body = await readJson(req, 2_000_000);
      const job = me.job;
      if (!job?.feed || job.id !== body.id) return sendJson(res, 409, { error: 'That drawing job is no longer running' });
      if (job.status === 'failed') return sendJson(res, 409, { error: job.progress });
      if (job.feed.length >= 100) return sendJson(res, 413, { error: 'Too many parts in one drawing' });
      job.feed.push(body.item);
      return sendJson(res, 200, { ok: true });
    }
    if (route === 'POST /jobs') {
      const request = await readJson(req, 20_000_000);
      if (!TYPES.includes(request.type)) return sendJson(res, 400, { error: 'Unknown job type' });
      if (['queued', 'running'].includes(me.job?.status)) return sendJson(res, 409, { error: 'A job is already waiting or running' });
      me.job = { id: `${Date.now()}-${randomUUID().slice(0, 8)}`, request, status: 'queued', progress: '', feed: request.live ? [] : null };
      return sendJson(res, 200, { id: me.job.id });
    }
    if (route === 'DELETE /jobs') {
      me.job = null;
      return sendJson(res, 200, { ok: true });
    }
    if (route === 'GET /files') return sendJson(res, 200, { files: (await files.list(uid)).filter((n) => n.endsWith('.json')) });
    const name = /^GET \/files\/([\w-]+\.json)$/.exec(route)?.[1];
    if (name) return sendJson(res, 200, await files.load(uid, name));
    return sendJson(res, 404, { error: 'Unknown API route' });
  };
}
