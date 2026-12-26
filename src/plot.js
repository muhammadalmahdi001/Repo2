// Turns the text commands printed by a user's program into an SVG sheet (Y axis points up).
const COLOR = /^(#[0-9a-f]{3,8}|[a-z]+)$/i;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function plotToSvg(output) {
  const items = [];
  let ink = '#1a140b';
  let box = [Infinity, Infinity, -Infinity, -Infinity];
  const see = (x, y) => {
    box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  };
  for (const line of String(output).split('\n').slice(0, 200_000)) {
    const [word = '', ...rest] = line.trim().split(/[\s,]+/);
    const cmd = word.toUpperCase();
    if (cmd === 'COLOR' && COLOR.test(rest[0] ?? '')) ink = rest[0];
    const n = rest.map(Number);
    const has = (k) => n.length >= k && n.slice(0, k).every(Number.isFinite);
    const s = `stroke="${ink}"`;
    if (cmd === 'LINE' && has(4)) {
      see(n[0], n[1]);
      see(n[2], n[3]);
      items.push(`<line ${s} x1="${n[0]}" y1="${-n[1]}" x2="${n[2]}" y2="${-n[3]}"/>`);
    } else if (cmd === 'CIRCLE' && has(3) && n[2] > 0) {
      see(n[0] - n[2], n[1] - n[2]);
      see(n[0] + n[2], n[1] + n[2]);
      items.push(`<circle ${s} cx="${n[0]}" cy="${-n[1]}" r="${n[2]}"/>`);
    } else if (cmd === 'RECT' && has(4)) {
      const [x, y, w, h] = n;
      see(x, y);
      see(x + w, y + h);
      items.push(
        `<polygon ${s} points="${x},${-y} ${x + w},${-y} ${x + w},${-y - h} ${x},${-y - h}"/>`,
      );
    } else if ((cmd === 'ARC' && has(5)) || (cmd === 'POLY' && has(4))) {
      let pts = [];
      if (cmd === 'ARC')
        for (let i = 0; i <= 48; i++) {
          const a = ((n[3] + ((n[4] - n[3]) * i) / 48) * Math.PI) / 180;
          pts.push([n[0] + n[2] * Math.cos(a), n[1] + n[2] * Math.sin(a)]);
        }
      else
        for (let i = 0; i + 1 < n.length && Number.isFinite(n[i + 1]); i += 2)
          pts.push([n[i], n[i + 1]]);
      pts.forEach(([x, y]) => see(x, y));
      items.push(`<polyline ${s} points="${pts.map(([x, y]) => `${x},${-y}`).join(' ')}"/>`);
    } else if (cmd === 'DOT' && has(2)) {
      see(n[0], n[1]);
      items.push(
        `<circle class="dot" fill="${ink}" ${s} cx="${n[0]}" cy="${-n[1]}" r="0.01"/>`,
      );
    } else if (cmd === 'TEXT' && has(2)) {
      see(n[0], n[1]);
      items.push(
        `<text fill="${ink}" stroke="none" x="${n[0]}" y="${-n[1]}">${esc(rest.slice(2).join(' '))}</text>`,
      );
    }
  }
  if (!items.length)
    throw new Error(
      'The program printed no drawing commands (LINE, CIRCLE, ARC, RECT, POLY, DOT, TEXT)',
    );
  const size = Math.max(box[2] - box[0], box[3] - box[1]) || 100;
  const pad = size * 0.05;
  const w = box[2] - box[0] + 2 * pad;
  const h = box[3] - box[1] + 2 * pad;
  const view = `${box[0] - pad} ${-box[3] - pad} ${w} ${h}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}" width="${w}" height="${h}" font-size="${size / 40}" font-family="sans-serif"><rect x="${box[0] - pad}" y="${-box[3] - pad}" width="${w}" height="${h}" fill="#f2ead6"/><g fill="none" stroke-width="${size / 500}" stroke-linecap="round">${items.join('')}</g></svg>`;
}
