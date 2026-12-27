// Laptop start (Windows, macOS, Linux): the whole CADbook app, plus what only a laptop can do:
//   - the finite-element solver (python/server.py with Gmsh and CalculiX), with live progress
//   - running your own Python, C, C++ or Rust drawing programs, drawn live as they print
//   - the AI writing a program or reviewing a result, with its thinking and text streamed live
// Android and Render keep using server/index.js, which is unchanged. API keys come from the .env file.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { HttpError, Limiter } from './auth.js';
import { loadEnv } from './env.js';
import { buildMessages, explainStream, providersFor } from './explain.js';
import { createApp } from './index.js';
import { detectTools, runLocal, SUPPORTED } from './localrun.js';
import './kimi.js';

const html = 'text/html; charset=utf-8';
const js = 'text/javascript; charset=utf-8';
const PAGES = {
  '/solver': ['solver.html', html],
  '/solver.js': ['solver.js', js],
  '/viewer.js': ['viewer.js', js],
  '/thermal': ['thermal.html', html],
  '/thermal.js': ['thermal.js', js],
  '/design': ['design.html', html],
  '/design.js': ['design.js', js],
  '/cancel.js': ['cancel.js', js],
  '/strength': ['strength.html', html],
  '/strength.js': ['strength.js', js],
};
const API = { 'GET /api/solver/materials': '/materials', 'POST /api/solver/analyze': '/analyze' };
const NDJSON = {
  'content-type': 'application/x-ndjson',
  'cache-control': 'no-store, no-transform',
  'x-accel-buffering': 'no',
};

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Request is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, limit) {
  const raw = await readBody(req, limit);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Body must be valid JSON');
  }
}

export async function createLocalApp(options = {}) {
  const env = options.env ?? process.env;
  const solverUrl = options.solverUrl ?? env.SOLVER_URL ?? 'http://127.0.0.1:8765';
  const runSeconds = Number(env.LOCAL_RUN_SECONDS) || 30;
  const { server, auth, assistant } = await createApp(options);
  const [app] = server.listeners('request');
  server.removeAllListeners('request');
  const runs = new Limiter(30, 60_000);
  const reviews = new Limiter(Number(env.AI_USER_RPM) || 6, 60_000);
  const getTools = options.tools ? async () => options.tools : detectTools;
  const hosts = () => {
    const port = server.address()?.port;
    return [`127.0.0.1:${port}`, `localhost:${port}`];
  };

  async function info({ quick = false } = {}) {
    const tools = await getTools();
    const languages = [
      { id: 'javascript', label: 'JavaScript', version: 'in the browser' },
      ...Object.entries(SUPPORTED)
        .filter(([id]) => tools[id])
        .map(([id, spec]) => ({ id, label: spec.label, version: tools[id].version })),
    ];
    let solver = { up: false };
    try {
      const reply = await fetch(`${solverUrl}/health`, {
        signal: AbortSignal.timeout(quick ? 700 : 2000),
      });
      if (reply.ok) solver = { up: true, ...(await reply.json()) };
    } catch {
      /* the solver is not running */
    }
    return { platform: process.platform, languages, solver, runSeconds };
  }

  async function cancelSolver() {
    try {
      const reply = await fetch(`${solverUrl}/analyze`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'cancel' }),
        signal: AbortSignal.timeout(3000),
      });
      return await reply.json();
    } catch {
      return { cancelled: 0 };
    }
  }

  const json = (res, status, value) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(value));
  };
  const ndjson = (res) => {
    res.writeHead(200, NDJSON);
    return (type, data) => res.writableEnded || res.write(`${JSON.stringify({ type, data })}\n`);
  };

  const ROUTES = {
    // The web app asks this first to learn that it is on a laptop.
    'GET /api/local': async (req, res) =>
      json(res, 200, { laptop: true, solver: (await info({ quick: true })).solver.up }),

    'GET /api/local/status': async (req, res) => json(res, 200, await info()),

    // Runs a program here and sends each printed line the moment it appears.
    'POST /api/local/run/stream': async (req, res) => {
      const user = auth.authenticate(req);
      if (runs.blocked(user.sub)) throw new HttpError(429, 'Too many runs. Wait a minute.');
      const { language, code } = await readJson(req, 1_000_000);
      if (!SUPPORTED[language]) throw new HttpError(400, 'Unsupported language');
      if (typeof code !== 'string' || !code.trim()) throw new HttpError(400, 'Paste a program first');
      runs.hit(user.sub);
      const stop = new AbortController();
      res.on('close', () => stop.abort());
      const emit = ndjson(res);
      try {
        emit(
          'done',
          await runLocal({
            language,
            code,
            tools: await getTools(),
            seconds: runSeconds,
            signal: stop.signal,
            onLine: (line) => emit('line', line),
            onError: (line) => emit('stderr', line),
            onStage: (stage) => emit('stage', stage),
          }),
        );
      } catch (error) {
        emit('error', error.status ? error.message : 'The program could not be started');
      }
      res.end();
    },

    // The solver, with its progress events passed straight through.
    'POST /api/solver/stream': async (req, res) => {
      auth.authenticate(req);
      const body = await readBody(req, 60 * 1024 * 1024);
      const stop = new AbortController();
      let finished = false;
      res.on('close', () => {
        if (finished) return;
        stop.abort();
        cancelSolver();
      });
      let upstream;
      try {
        upstream = await fetch(`${solverUrl}/analyze/stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
          signal: stop.signal,
        });
      } catch {
        throw new HttpError(502, 'The Python solver is not running. Start CADbook with start-windows.bat.');
      }
      if (!upstream.ok) {
        const text = await upstream.text();
        let message = 'The solver refused the request';
        try {
          message = JSON.parse(text).error ?? message;
        } catch {
          /* not JSON */
        }
        throw new HttpError(400, message);
      }
      res.writeHead(200, NDJSON);
      try {
        for await (const chunk of upstream.body) res.write(chunk);
      } catch {
        if (!stop.signal.aborted && !res.writableEnded)
          res.write(`${JSON.stringify({ type: 'error', data: 'The solver stopped unexpectedly' })}\n`);
      }
      finished = true;
      res.end();
    },

    'POST /api/solver/cancel': async (req, res) => {
      auth.authenticate(req);
      json(res, 200, await cancelSolver());
    },

    // The AI reviews a result or drawing, or writes a drawing program, streaming as it goes.
    'POST /api/ai/explain/stream': async (req, res) => {
      const user = auth.authenticate(req);
      const body = await readJson(req, 300_000);
      buildMessages(body); // a bad request is an ordinary error, before the stream starts
      if (!providersFor(assistant, env).length)
        throw new HttpError(503, 'The AI is not set up on this computer. Put a key in the .env file and restart.');
      if (reviews.blocked(user.sub)) throw new HttpError(429, 'Too many AI requests. Wait a minute.');
      reviews.hit(user.sub);
      const stop = new AbortController();
      res.on('close', () => stop.abort());
      const emit = ndjson(res);
      try {
        emit('done', await explainStream({ assistant, env, ...body, onDelta: emit, signal: stop.signal }));
      } catch (error) {
        emit('error', error.status ? error.message : 'The request failed');
      }
      res.end();
    },
  };

  // The app's own settings, plus what this computer can do. The page reads `local` to show its extra tools.
  async function config(req, res) {
    const local = await info({ quick: true });
    const end = res.end.bind(res);
    res.end = (body, ...rest) => {
      try {
        body = JSON.stringify({ ...JSON.parse(body), local });
      } catch {
        /* an error reply: leave it alone */
      }
      return end(body, ...rest);
    };
    return app(req, res);
  }

  server.on('request', async (req, res) => {
    const path = req.url.split('?')[0];
    const key = `${req.method} ${path}`;
    const page = req.method === 'GET' ? PAGES[path] : undefined;
    const target = API[key];
    const route = ROUTES[key];
    const wantsConfig = key === 'GET /api/config';
    if (!page && !target && !route && !wantsConfig) return app(req, res);
    try {
      // Refuse other host names and other web sites, so a page on the internet cannot reach the solver
      // or run code here through DNS tricks or a forged form.
      if (!hosts().includes(req.headers.host)) throw new HttpError(403, 'Forbidden');
      const origin = req.headers.origin;
      if (req.method === 'POST' && origin && !hosts().some((h) => origin === `http://${h}`))
        throw new HttpError(403, 'Forbidden');
      if (wantsConfig) return await config(req, res);
      if (route) return await route(req, res);
      if (page) {
        const file = await readFile(new URL(`./local/${page[0]}`, import.meta.url));
        // Every solver page gets the Cancel button.
        const extra = page[1] === html ? '<script src="/cancel.js"></script>\n' : '';
        res.writeHead(200, { 'content-type': page[1], 'cache-control': 'no-store' });
        return res.end(Buffer.concat([file, Buffer.from(extra)]));
      }
      let body;
      if (req.method === 'POST') {
        if (req.headers['content-type'] !== 'application/json') throw new HttpError(415, 'Send JSON');
        body = await readBody(req, 60 * 1024 * 1024);
      }
      let reply;
      try {
        reply = await fetch(solverUrl + target, {
          method: req.method,
          headers: { 'content-type': 'application/json' },
          body,
        });
      } catch {
        throw new HttpError(502, 'Python solver is not running');
      }
      res.writeHead(reply.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(await reply.text());
    } catch (error) {
      if (res.headersSent) return res.end();
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      json(res, status, { error: status === 500 ? 'Server error' : error.message });
    }
  });

  return { server, auth, assistant, info };
}

// A secret kept in data/ so a laptop stays signed in across restarts without setting AUTH_SECRET.
async function rememberSecret(env) {
  if (env.AUTH_SECRET) return;
  const folder = fileURLToPath(new URL('../data/', import.meta.url));
  const file = `${folder}secret.txt`;
  try {
    env.AUTH_SECRET = (await readFile(file, 'utf8')).trim();
    if (env.AUTH_SECRET) return;
  } catch {
    /* first start */
  }
  env.AUTH_SECRET = randomBytes(32).toString('hex');
  try {
    await mkdir(folder, { recursive: true });
    await writeFile(file, env.AUTH_SECRET);
  } catch {
    /* read-only folder: sessions then end at restart */
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const loaded = loadEnv();
  if (loaded.length) console.log(`Settings read from .env: ${loaded.join(', ')}`);
  await rememberSecret(process.env);
  const port = Number(process.env.PORT ?? 3000);
  const { server, info } = await createLocalApp();
  server.listen(port, '127.0.0.1', async () => {
    console.log(`CADbook on http://127.0.0.1:${port}`);
    const here = await info({ quick: true });
    console.log(`Languages: ${here.languages.map((l) => l.label).join(', ')}`);
    console.log(here.solver.up ? `Solver: running (CalculiX ${here.solver.ccx ? 'found' : 'NOT found'})` : 'Solver: not running');
  });
}
