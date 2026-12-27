// The solver, heat and design pages. The hosted site and the laptop start serve the same files.
import { readFile } from 'node:fs/promises';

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
  '/helper-route.js': ['helper-route.js', js],
};
const CHARSET = '<meta charset="utf-8" />';

export async function solverPage(path) {
  if (!Object.hasOwn(PAGES, path)) return null;
  const [name, type] = PAGES[path];
  let body = await readFile(new URL(`./local/${name}`, import.meta.url), 'utf8');
  if (type === html) {
    // helper-route.js must run before the page's own scripts; every page also gets Cancel.
    body = body.replace(CHARSET, `${CHARSET}\n<script src="/helper-route.js"></script>`);
    body += '<script src="/cancel.js"></script>\n';
  }
  return { type, body };
}
