// A program written in stages (see STAGED in server/chain.js) has marker lines:
//   // === PART: name ===   (one per component)   and   // === END ===
// While the model is still writing, this cuts the program after the last finished part and closes it
// with a return, so the page can build and draw what exists so far.
const MARK = /^[ \t]*\/\/ === (?:PART: (.*?)|END) ===[ \t]*$/gm;

// Returns { code, count, name } (count = finished parts, name = the last one) or null.
export function stagedPrefix(program) {
  const text = String(program ?? '');
  const marks = [...text.matchAll(MARK)];
  if (marks.length < 2) return null;
  const code = text.slice(0, marks[marks.length - 1].index);
  if (!/\bconst\s+parts\s*=\s*\[\s*\]/.test(code)) return null;
  const finished = marks.slice(0, -1);
  return {
    code: `${code}\nreturn { title: 'Drawing in progress', parts };`,
    count: finished.length,
    name: (finished[finished.length - 1][1] ?? '').trim(),
  };
}
