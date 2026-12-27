// Reads KEY=value lines from the .env file in the repository folder into process.env. The file is
// listed in .gitignore, so API keys stay on this computer. Real environment variables win.
import { readFileSync } from 'node:fs';

export function parseEnv(text) {
  const out = {};
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.length >= 2 && value.endsWith(quote))
      value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '');
    out[match[1]] = value;
  }
  return out;
}

// Returns the names that were set from the file (never their values).
export function loadEnv(path = new URL('../.env', import.meta.url), env = process.env) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return [];
  }
  const added = [];
  for (const [name, value] of Object.entries(parseEnv(text))) {
    if (env[name] === undefined && value !== '') {
      env[name] = value;
      added.push(name);
    }
  }
  return added;
}
