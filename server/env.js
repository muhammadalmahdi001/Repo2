// Reads KEY=value lines from a .env file in the project folder (ignored by git) into process.env.
// Values already set in the environment, for example on Render, win.
import { readFileSync } from 'node:fs';

try {
  const text = readFileSync(new URL('../.env', import.meta.url), 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined)
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch {
  /* no .env file: use the environment only */
}
