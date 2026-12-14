import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { analyze, boxStl } from './engine.js';
import { analyzeQuadratic } from './quadratic.js';

const page = new URL('../public/index.html', import.meta.url);
const send = (res, status, type, body) => {
  res.writeHead(status, { 'content-type': type });
  res.end(body);
};
const routes = {
  '/api/analyze': (input) => ['application/json', JSON.stringify(analyze(input))],
  '/api/analyze/quadratic': (input) => [
    'application/json',
    JSON.stringify(analyzeQuadratic(input)),
  ],
  '/api/export/stl': (input) => ['model/stl', boxStl(input)],
};

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 10000) throw new Error('request too large');
  }
  return JSON.parse(body);
}

createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/')
      return send(res, 200, 'text/html; charset=utf-8', await readFile(page));
    const route = req.method === 'POST' && Object.hasOwn(routes, req.url) && routes[req.url];
    if (!route) return send(res, 404, 'text/plain', 'Not found');
    send(res, 200, ...route(await readJson(req)));
  } catch (error) {
    send(res, 400, 'application/json', JSON.stringify({ error: error.message }));
  }
}).listen(process.env.PORT ?? 3000);
