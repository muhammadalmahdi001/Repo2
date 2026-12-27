// Laptop-only start: the normal CADbook app plus /solver, which uses python/server.py.
// Android and Render keep using server/index.js and are unchanged.
import { readFile } from 'node:fs/promises';
import { createApp } from './index.js';

const PORT = Number(process.env.PORT ?? 3000);
const SOLVER = process.env.SOLVER_URL ?? 'http://127.0.0.1:8765';
const PAGES = {
  '/solver': ['solver.html', 'text/html; charset=utf-8'],
  '/solver.js': ['solver.js', 'text/javascript; charset=utf-8'],
};

const { server } = await createApp();
const [app] = server.listeners('request');
server.removeAllListeners('request');

server.on('request', async (req, res) => {
  const page = PAGES[req.url];
  if (!page && req.url !== '/api/solver/static') return app(req, res);
  const send = (status, type, body) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };
  const fail = (status, error) => send(status, 'application/json', JSON.stringify({ error }));
  try {
    // Refuse other host names, so a web site cannot reach the solver through DNS tricks.
    if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return fail(403, 'Forbidden');
    if (page) return send(200, page[1], await readFile(new URL(`./local/${page[0]}`, import.meta.url)));
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return fail(404, 'Not found');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const reply = await fetch(`${SOLVER}/static`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: Buffer.concat(chunks),
    });
    send(reply.status, 'application/json', await reply.text());
  } catch {
    fail(502, 'Python solver is not running');
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Solver page: http://127.0.0.1:${PORT}/solver`));
