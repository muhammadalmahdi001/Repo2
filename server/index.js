// CADbook host: serves the built web app and handles login. It never runs CAD or solvers;
// those run in each visitor's browser (see web/src/compute).
import { loadEnv } from './env.js';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Auth, HttpError, Limiter } from './auth.js';
import { Assistant, DEFAULT_MODELS } from './ai.js';
import { runProgram } from './live.js';
import { solverPage } from './solverpages.js';
import { laptopJobs } from './laptopjobs.js';
import { EngineeringService } from './engineering.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "worker-src 'self' blob:",
  // 8765 is the optional solver helper on the visitor's own laptop.
  "connect-src 'self' http://127.0.0.1:8765",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join('; ');

// OpenCASCADE's JavaScript glue (Emscripten/embind) builds functions with new Function(). Only the
// worker scripts get 'unsafe-eval'; the page itself keeps the strict policy above.
export const WORKER_FILE = /\.worker-[\w-]+\.js$/;
export const CSP_WORKER = CSP.replace("'wasm-unsafe-eval'", "'wasm-unsafe-eval' 'unsafe-eval'");

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'content-security-policy': CSP,
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY, ...headers });
  res.end(body);
}

const sendJson = (res, status, value) =>
  send(res, status, JSON.stringify(value), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });

async function readJson(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Request is too large');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Body must be valid JSON');
  }
}

export async function createApp(options = {}) {
  const env = options.env ?? process.env;
  const dist = resolve(options.dist ?? join(ROOT, 'web', 'dist'));
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  const auth = await new Auth({
    dataDir: options.dataDir ?? env.DATA_DIR ?? join(ROOT, 'data'),
    secret: env.AUTH_SECRET,
    accessCode: env.ACCESS_CODE,
    registration: env.REGISTRATION === 'closed' ? 'closed' : 'open',
    maxUsers: Number(env.MAX_USERS) || 500,
  }).init();
  const failures = new Limiter(10, 10 * 60000);
  // AutoDraw assistant. Keys stay on the server; limits protect the free quotas.
  const assistant = new Assistant({
    key: env.GEMINI_API_KEY,
    deepseek: { key: env.DEEPSEEK_API_KEY, base: env.DEEPSEEK_BASE_URL, model: env.DEEPSEEK_MODEL },
    groq: { key: env.GROQ_API_KEY, base: env.GROQ_BASE_URL, models: env.GROQ_MODELS || env.GROQ_MODEL },
    nvidia: { key: env.NVIDIA_API_KEY, base: env.NVIDIA_BASE_URL, model: env.NVIDIA_MODEL },
    models: env.GEMINI_MODELS || env.GEMINI_MODEL || DEFAULT_MODELS,
    fetcher: options.aiFetcher ?? fetch,
    perUser: { max: Number(env.AI_USER_RPM) || 6, windowMs: 60_000 },
    overall: { max: Number(env.AI_RPM) || 10, windowMs: 60_000 },
  });
  const engineering = new EngineeringService({ env, fetcher: options.aiFetcher ?? fetch });
  const ip = (req) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();

  const config = () => ({
    name: 'CADbook',
    version: pkg.version,
    registration: auth.registration,
    accessCode: Boolean(auth.accessCode),
    persistentAccounts: auth.persistent,
    stableSessions: auth.secretFromEnv,
    compute: 'client',
    ai: assistant.info(),
    engineering: engineering.info(),
  });

  const runs = new Limiter(10, 60000);
  const laptop = laptopJobs({ env, dir: join(options.dataDir ?? env.DATA_DIR ?? join(ROOT, 'data'), 'laptop'), auth, readJson, sendJson });

  async function api(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /api/health') return sendJson(res, 200, { ok: true });
    if (route === 'GET /api/config') return sendJson(res, 200, config());
    if (route === 'GET /api/auth/me') {
      const p = auth.authenticate(req);
      return sendJson(res, 200, { user: { id: p.sub, name: p.name, email: p.email, mode: p.mode } });
    }
    if (route === 'POST /api/ai/autodraw') {
      const p = auth.authenticate(req);
      const body = await readJson(req, 100_000_000);
      return sendJson(res, 200, await assistant.autodraw({ userId: p.sub, messages: body.messages, script: body.script, error: body.error, documents: body.documents, thoughts: body.thoughts }));
    }
    if (route === 'POST /api/run') {
      const p = auth.authenticate(req);
      if (runs.blocked(p.sub)) throw new HttpError(429, 'Too many runs. Wait a minute.');
      runs.hit(p.sub);
      return sendJson(res, 200, await runProgram(await readJson(req, 100_000_000)));
    }
    if (route === 'POST /api/ai/autodraw/stream') {
      const p = auth.authenticate(req);
      const b = await readJson(req, 100_000_000);
      const stop = new AbortController();
      res.on('close', () => stop.abort());
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' });
      const emit = (type, data) => res.writableEnded || res.write(`${JSON.stringify({ type, data })}\n`);
      try {
        emit('done', await assistant.autodraw({ userId: p.sub, messages: b.messages, script: b.script, error: b.error, documents: b.documents, partial: b.partial, thoughts: b.thoughts, onDelta: emit, signal: stop.signal }));
      } catch (error) {
        emit('error', error.status ? error.message : 'The request failed');
      }
      return res.end();
    }
    if (route === 'POST /api/ai/interpret') {
      const p = auth.authenticate(req);
      const body = await readJson(req, 100_000);
      return sendJson(res, 200, await engineering.interpret({ userId: p.sub, text: body.text, provider: body.provider, apiKey: body.apiKey, model: body.model }));
    }
    const login = {
      'POST /api/auth/register': (body) => auth.register(body),
      'POST /api/auth/login': (body) => auth.login(body),
      'POST /api/auth/code': (body) => auth.loginWithCode(body),
    }[route];
    if (login) {
      const key = ip(req);
      if (failures.blocked(key)) throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes.');
      try {
        const result = await login(await readJson(req));
        failures.reset(key);
        return sendJson(res, 200, result);
      } catch (error) {
        if (error.status === 401) failures.hit(key);
        throw error;
      }
    }
    throw new HttpError(404, 'Unknown API route');
  }

  async function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
    const page = await solverPage(url.pathname);
    if (page) {
      res.writeHead(200, { ...SECURITY, 'content-type': page.type, 'cache-control': 'no-cache' });
      return res.end(req.method === 'HEAD' ? undefined : page.body);
    }
    let rel;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      throw new HttpError(400, 'Bad path');
    }
    if (rel.includes('\0')) throw new HttpError(400, 'Bad path');
    let file = resolve(dist, `.${rel}`);
    if (file !== dist && !file.startsWith(dist + sep)) throw new HttpError(403, 'Forbidden');
    let info = await stat(file).catch(() => null);
    if (info?.isDirectory()) {
      file = join(file, 'index.html');
      info = await stat(file).catch(() => null);
    }
    if (!info) {
      // Unknown paths with a file extension are real 404s; everything else is the single-page app.
      if (extname(rel)) throw new HttpError(404, 'Not found');
      file = join(dist, 'index.html');
      info = await stat(file).catch(() => null);
      if (!info) throw new HttpError(503, 'The web app has not been built. Run: npm run build');
    }
    const ext = extname(file);
    const headers = {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      vary: 'accept-encoding',
    };
    let source = file;
    if (/\bbr\b/.test(req.headers['accept-encoding'] ?? '')) {
      const packed = await stat(`${file}.br`).catch(() => null);
      if (packed) {
        source = `${file}.br`;
        headers['content-encoding'] = 'br';
        info = packed;
      }
    }
    headers['content-length'] = info.size;
    if (WORKER_FILE.test(file)) headers['content-security-policy'] = CSP_WORKER;
    res.writeHead(200, { ...SECURITY, ...headers });
    if (req.method === 'HEAD') return res.end();
    createReadStream(source).pipe(res);
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/laptop/')) await laptop(req, res, url);
      else if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else await serveStatic(req, res, url);
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      sendJson(res, status, { error: status === 500 ? 'Server error' : error.message });
    }
  });
  return { server, auth, assistant, engineering };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  loadEnv();
  const port = Number(process.env.PORT ?? 3000);
  // On Render PORT is set and the app must listen on all interfaces; locally stay on loopback.
  const host = process.env.HOST ?? (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  const { server, auth } = await createApp();
  server.listen(port, host, () => {
    console.log(`CADbook on http://${host}:${port}`);
    if (!auth.secretFromEnv) console.warn('AUTH_SECRET is not set: sessions end when the server restarts');
  });
}
