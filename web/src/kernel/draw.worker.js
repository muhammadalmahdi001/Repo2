// Runs a pasted JavaScript drawing program off the main thread and collects its commands.
self.onmessage = ({ data }) => {
  const out = [];
  const cmd =
    (name) =>
    (...a) => {
      if (out.length < 200_000) out.push(`${name} ${a.flat().join(' ')}`);
    };
  const names = ['line', 'circle', 'arc', 'rect', 'poly', 'dot', 'text', 'color'];
  const api = names.map((n) => cmd(n.toUpperCase()));
  const console = { log: (...a) => out.length < 200_000 && out.push(a.join(' ')) };
  try {
    new Function(...names, 'console', data)(...api, console);
    self.postMessage({ output: out.join('\n') });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
