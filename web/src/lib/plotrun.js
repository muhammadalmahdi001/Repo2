import { loadSession } from './api.js';

export const LANGUAGES = {
  javascript: ['JavaScript', 'line(0, 0, 100, 0);\ncircle(50, 40, 20);'],
  python: ['Python', 'print("LINE 0 0 100 0")\nprint("CIRCLE 50 40 20")'],
  cpp: [
    'C++',
    '#include <iostream>\nint main() {\n  std::cout << "LINE 0 0 100 0\\nCIRCLE 50 40 20\\n";\n}',
  ],
  c: [
    'C',
    '#include <stdio.h>\nint main(void) {\n  puts("LINE 0 0 100 0\\nCIRCLE 50 40 20");\n}',
  ],
  rust: ['Rust', 'fn main() {\n    println!("LINE 0 0 100 0\\nCIRCLE 50 40 20");\n}'],
};

export async function runDrawing(language, code) {
  if (language !== 'javascript') {
    const res = await fetch('/api/run', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${loadSession()?.token}`,
      },
      body: JSON.stringify({ language, code }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `Server answered ${res.status}`);
    return data.output;
  }
  const worker = new Worker(new URL('../kernel/draw.worker.js', import.meta.url), {
    type: 'module',
  });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('The program ran longer than 10 seconds')),
        10000,
      );
      worker.onmessage = ({ data }) =>
        data.error ? reject(new Error(data.error)) : resolve(data.output);
      worker.onerror = (e) => reject(new Error(e.message));
      worker.postMessage(code);
    });
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
