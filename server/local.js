// Laptop-only start: the normal CADbook app plus /solver, /thermal, /design and /strength, which use
// python/server.py. Android and Render keep using server/index.js and are unchanged.
import { readFile } from 'node:fs/promises';
import { createApp } from './index.js';

const PORT = Number(process.env.PORT ?? 3000);
const SOLVER = process.env.SOLVER_URL ?? 'http://127.0.0.1:8765';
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
const API = {
  'GET /api/solver/materials': '/materials',
  'POST /api/solver/analyze': '/analyze',
};

const { server } = await createApp();
const [app] = server.listeners('request');
server.removeAllListeners('request');

server.on('request', async (req, res) => {
  const page = PAGES[req.url];
  const target = API[`${req.method} ${req.url}`];
  // The web app asks this first. Only this laptop start answers it, so Android and Render get a 404
  // and the app stays in its browser-only mode.
  const probe = req.method === 'GET' && req.url === '/api/local';
  if (!page && !target && !probe) return app(req, res);
  const send = (status, type, body) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };
  const fail = (status, error) => send(status, 'application/json', JSON.stringify({ error }));
  try {
    // Refuse other host names, so a web site cannot reach the solver through DNS tricks.
    if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host))
      return fail(403, 'Forbidden');
    if (probe) {
      const solver = await fetch(`${SOLVER}/materials`).then(
        (reply) => reply.ok,
        () => false
      );
      return send(200, 'application/json', JSON.stringify({ laptop: true, solver }));
    }
    if (page) {
      const file = await readFile(new URL(`./local/${page[0]}`, import.meta.url));
      // Every solver page gets the Cancel button.
      const extra = page[1] === html ? '<script src="/cancel.js"></script>\n' : '';
      return send(200, page[1], Buffer.concat([file, Buffer.from(extra)]));
    }
    let body;
    if (req.method === 'POST') {
      if (req.headers['content-type'] !== 'application/json') return fail(415, 'Send JSON');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      body = Buffer.concat(chunks);
    }
    const reply = await fetch(SOLVER + target, {
      method: req.method,
      headers: { 'content-type': 'application/json' },
      body,
    });
    send(reply.status, 'application/json', await reply.text());
  } catch {
    fail(502, 'Python solver is not running');
  }
});

server.listen(PORT, '127.0.0.1', () =>
  console.log(`Solver pages: http://127.0.0.1:${PORT}/solver, /thermal, /design and /strength`),
);
