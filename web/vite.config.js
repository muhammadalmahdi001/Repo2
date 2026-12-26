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

export default defineConfig({
  root: here('.'),
  plugins: [react(), logo()],
  // Solver modules from the original CADbook code are pure JavaScript and are reused in the browser.
  resolve: { alias: { '@solvers/drawing.js': here('../src/machining.js'), '@solvers': here('../src') } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 6000, assetsInlineLimit: 0 },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['replicad-opencascadejs'] },
  server: { fs: { allow: [here('..')] } },
});
