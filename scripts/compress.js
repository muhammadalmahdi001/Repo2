// Pre-compresses built assets with Brotli so the free Render server streams small files
// (the OpenCASCADE wasm shrinks from ~22 MB to roughly 6 MB) without spending CPU per request.
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { brotliCompress, constants } from 'node:zlib';
import { promisify } from 'node:util';

const brotli = promisify(brotliCompress);
const DIST = new URL('../web/dist/', import.meta.url).pathname;
const TYPES = new Set(['.js', '.css', '.wasm', '.html', '.svg', '.json', '.map']);

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

let saved = 0;
try {
  for await (const file of walk(DIST)) {
    if (!TYPES.has(extname(file)) || (await stat(file)).size < 1024) continue;
    const data = await readFile(file);
    const packed = await brotli(data, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: data.length > 5e6 ? 9 : 11,
        [constants.BROTLI_PARAM_SIZE_HINT]: data.length,
      },
    });
    if (packed.length < data.length) {
      await writeFile(`${file}.br`, packed);
      saved += data.length - packed.length;
    }
  }
  console.log(`compress: saved ${(saved / 1e6).toFixed(1)} MB`);
} catch (error) {
  // A missing dist folder just means the web app has not been built yet.
  if (error.code !== 'ENOENT') throw error;
}
