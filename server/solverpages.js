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

// Appended after each page's own styles: a dark app layout with a controls panel and a large view.
const THEME = `<style>
  body { background: #121110; color: #eee8da; max-width: 1200px; padding: 1rem; }
  h1 { font-size: 1.4rem; border-bottom: 1px solid #38342c; padding-bottom: 0.6rem; }
  nav a, a { color: #e3b866; margin-right: 1rem; }
  main { align-items: flex-start; }
  form, main > section { background: #1c1a17; border: 1px solid #38342c; border-radius: 12px; padding: 1rem; }
  form { max-width: 340px; }
  label { font-size: 0.9rem; color: #bdb6a6; }
  input, select, textarea { background: #121110; color: #eee8da; border: 1px solid #454035; border-radius: 8px; }
  button { background: #e3b866; color: #17130b; border: 0; border-radius: 8px; padding: 0.55rem 1rem; margin: 0.25rem 0.25rem 0 0; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: 0.45; cursor: default; }
  canvas { background: #f6f3ea; border: 0; border-radius: 10px; }
  pre { background: #121110; border-radius: 8px; padding: 0.6rem; }
  pre:empty { display: none; }
  table { border-collapse: collapse; } td, th { border: 1px solid #38342c; padding: 0.35rem 0.6rem; }
</style>
<nav><a href="/">CADbook</a><a href="/solver">Stress</a><a href="/thermal">Heat</a><a href="/design">Design</a><a href="/#/laptop/solver">AI solver</a></nav>
`;

export async function solverPage(path) {
  if (!Object.hasOwn(PAGES, path)) return null;
  const [name, type] = PAGES[path];
  let body = await readFile(new URL(`./local/${name}`, import.meta.url), 'utf8');
  if (type === html) {
    // helper-route.js must run before the page's own scripts; every page also gets Cancel.
    body = body.replace(CHARSET, `${CHARSET}\n<script src="/helper-route.js"></script>`);
    body += THEME;
    body += '<script src="/cancel.js"></script>\n';
  }
  return { type, body };
}
