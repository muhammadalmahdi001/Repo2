import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

// The logo lives in /public at the repository root; serve it in dev and copy it into the build.
const logo = () => ({
  name: 'cadbook-logo',
  configureServer(server) {
    server.middlewares.use('/logo.svg', (_req, res) => {
      res.setHeader('content-type', 'image/svg+xml');
      res.end(readFileSync(here('../public/logo.svg')));
    });
  },
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'logo.svg', source: readFileSync(here('../public/logo.svg')) });
  },
});

// The report builder is a plain page, so it loads pdf.js from the site to show FreeCAD drawing sheets.
const reportPdf = () => ({
  name: 'cadbook-report-pdf',
  generateBundle() {
    for (const fileName of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
      this.emitFile({ type: 'asset', fileName, source: readFileSync(here(`../node_modules/pdfjs-dist/build/${fileName}`)) });
    }
  },
});

// Adds the PDF and Report buttons beside AutoDraw's SVG export.
const sheetButtons = () => ({
  name: 'cadbook-sheet-buttons',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/pages/AutoDraw.jsx')) return null;
    const anchor = '<button className="small" onClick={exportSvg}';
    if (!code.includes(anchor)) this.error('AutoDraw export button not found');
    const add = [['cadbookPdf', 'PDF'], ['cadbookReport', 'Report']].map(([fn, label]) =>
      `<button className="small" onClick={() => globalThis.${fn}?.()} disabled={!svg}>${label}</button>`).join('');
    return code.replace(anchor, () => add + anchor);
  },
});

export default defineConfig({
  root: here('.'),
  plugins: [sheetButtons(), react(), logo(), reportPdf()],
  // Solver modules from the original CADbook code are pure JavaScript and are reused in the browser.
  resolve: { alias: { '@solvers/drawing.js': here('../src/final.js'), '@solvers': here('../src') } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 6000, assetsInlineLimit: 0 },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['replicad-opencascadejs'] },
  server: { fs: { allow: [here('..')] } },
});
