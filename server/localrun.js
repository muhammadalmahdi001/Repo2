// Runs the visitor's own drawing program on this computer and reports what it prints, line by line, as
// it prints it. That is what lets the browser draw while the program is still running.
// Windows, macOS and Linux: finds Python (py -3, python, python3), a C or C++ compiler and Rust.
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { HttpError } from './auth.js';

const probe = promisify(execFile);
const WINDOWS = process.platform === 'win32';

export const SUPPORTED = {
  python: { label: 'Python', file: 'main.py' },
  c: { label: 'C', file: 'main.c' },
  cpp: { label: 'C++', file: 'main.cpp' },
  rust: { label: 'Rust', file: 'main.rs' },
};

export const CANDIDATES = {
  python: WINDOWS ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']],
  c: [['gcc'], ['clang'], ['cc']],
  cpp: [['g++'], ['clang++'], ['c++']],
  rust: [['rustc']],
};

let cache = null;

// { python: { command, args, version }, ... } for what is installed. Cached, because looking is slow.
export async function detectTools({ refresh = false, candidates = CANDIDATES } = {}) {
  if (cache && !refresh && candidates === CANDIDATES) return cache;
  const found = {};
  await Promise.all(
    Object.entries(candidates).map(async ([language, options]) => {
      for (const [command, ...args] of options) {
        try {
          const { stdout, stderr } = await probe(command, [...args, '--version'], {
            timeout: 5000,
            windowsHide: true,
          });
          const text = `${stdout}${stderr}`;
          // The Microsoft Store stub named python.exe prints a hint, not a version.
          if (language === 'python' && !/Python 3/.test(text)) continue;
          found[language] = { command, args, version: text.split(/\r?\n/)[0].trim() };
          return;
        } catch {
          /* not installed under this name: try the next one */
        }
      }
    }),
  );
  if (candidates === CANDIDATES) cache = found;
  return found;
}

// Stops the program and everything it started.
export function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  if (WINDOWS) {
    spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

function execute(command, args, { cwd, onLine, onError, signal, seconds, maxLines = 200_000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      detached: !WINDOWS,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
    });
    let timedOut = false;
    let aborted = false;
    let truncated = false;
    let lines = 0;
    const stop = () => {
      aborted = true;
      killTree(child);
    };
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, seconds * 1000);
    const listen = (stream, sink) =>
      createInterface({ input: stream, crlfDelay: Infinity }).on('line', (line) => {
        if (truncated) return;
        if (++lines > maxLines) {
          truncated = true;
          sink?.('... output limit reached, program stopped');
          killTree(child);
          return;
        }
        sink?.(line.slice(0, 4000));
      });
    listen(child.stdout, onLine);
    listen(child.stderr, onError);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, killedBy) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve({ code, signal: killedBy, timedOut, aborted, truncated });
    });
  });
}

const COMPILE = {
  c: (source, exe) => [source, '-O1', '-o', exe, '-lm'],
  cpp: (source, exe) => [source, '-O1', '-std=c++17', '-o', exe],
  rust: (source, exe) => [source, '-O', '-o', exe],
};

// Runs the program. Program failures are not exceptions: their messages come through onError and the
// result says how it ended. Exceptions are for a missing language or a bad request.
export async function runLocal({ language, code, onLine, onError, onStage, signal, seconds = 30, tools }) {
  const spec = SUPPORTED[language];
  if (!spec) throw new HttpError(400, 'Unsupported language');
  if (typeof code !== 'string' || !code.trim() || code.length > 200_000)
    throw new HttpError(400, 'Paste a program of up to 200,000 characters');
  const tool = (tools ?? (await detectTools()))[language];
  if (!tool)
    throw new HttpError(
      501,
      `${spec.label} is not installed on this computer. Install it and restart CADbook.`,
    );
  const folder = await mkdtemp(join(tmpdir(), 'cadbook-run-'));
  const began = Date.now();
  const finish = (outcome) => ({ ...outcome, seconds: (Date.now() - began) / 1000 });
  try {
    const source = join(folder, spec.file);
    await writeFile(source, code);
    if (language === 'python') {
      onStage?.('Running');
      return finish({
        phase: 'run',
        ...(await execute(tool.command, [...tool.args, '-u', source], {
          cwd: folder,
          onLine,
          onError,
          signal,
          seconds,
        })),
      });
    }
    const exe = join(folder, WINDOWS ? 'main.exe' : 'main');
    onStage?.('Compiling');
    const built = await execute(tool.command, [...tool.args, ...COMPILE[language](source, exe)], {
      cwd: folder,
      onLine: onError, // compiler messages are all diagnostics
      onError,
      signal,
      seconds: 60,
    });
    if (built.code !== 0 || built.aborted) return finish({ phase: 'compile', ...built });
    onStage?.('Running');
    return finish({
      phase: 'run',
      ...(await execute(exe, [], { cwd: folder, onLine, onError, signal, seconds })),
    });
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
  }
}
