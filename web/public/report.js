const $ = (id) => document.getElementById(id);
const el = (tag, text = '', cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });

async function api(path, body) {
  const token = JSON.parse(localStorage.getItem('cadbook.session') || '{}').token;
  if (!token) throw new Error('Sign in to CADbook first, then reload this page.');
  const res = await fetch(`/api/laptop/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

async function latestDrawing() {
  for (const file of (await api('files')).files) {
    const record = await api(`files/${file}`);
    if (record.type === 'draw') return record;
  }
  return null;
}

function cover(title) {
  const page = el('div', '', 'cover');
  const line = (text, cls) => page.append(el('p', text, cls));
  line('EGERTON UNIVERSITY');
  page.append(Object.assign(el('img'), { src: '/egerton.jpg', alt: 'Egerton University crest' }));
  line('FACULTY OF ENGINEERING AND TECHNOLOGY');
  line('DEPARTMENT OF MECHANICAL AND MANUFACTURING ENGINEERING');
  line($('course').value, 'gap');
  line('ASSIGNMENT');
  line(title.toUpperCase(), 'gap');
  line(`Name: ${$('name').value.trim()}`, 'gap plain');
  line(`Registration No.: ${$('reg').value.trim()}`, 'plain');
  line(`Lecturer: ${$('lecturer').value}`, 'plain');
  line('EGERTON UNIVERSITY', 'gap');
  line(new Date().toLocaleString('en-GB', { month: 'long', year: 'numeric' }).toUpperCase());
  return page;
}

// Turns the AI's headings, bullets, tables and paragraphs into elements. Text is never read as HTML.
function body(text) {
  const out = el('div', '', 'page');
  let block = null;
  for (const line of text.split('\n').map((l) => l.trim().replaceAll('**', ''))) {
    if (line.startsWith('|')) {
      if (/^[|\s:-]+$/.test(line)) continue;
      if (block?.tagName !== 'TABLE') out.append((block = el('table')));
      const row = block.insertRow();
      line.replace(/^\||\|$/g, '').split('|').forEach((cell) => (row.insertCell().textContent = cell.trim()));
    } else if (line.startsWith('- ')) {
      if (block?.tagName !== 'UL') out.append((block = el('ul')));
      block.append(el('li', line.slice(2)));
    } else {
      block = null;
      const [, marks, heading] = /^(#+)\s*(.*)$/.exec(line) ?? [];
      if (line) out.append(marks ? el(marks.length > 2 ? 'h3' : 'h2', heading) : el('p', line));
    }
  }
  return out;
}

$('make').onclick = async () => {
  if (!$('name').value.trim() || !$('reg').value.trim()) return ($('msg').textContent = 'Enter the name and registration number.');
  $('make').disabled = true;
  $('print').disabled = true;
  $('msg').textContent = 'Writing the report. Keep this page open.';
  try {
    const drawing = await latestDrawing();
    const title = drawing?.result.title || 'Engineering design';
    const reply = await api('report', { title, script: drawing?.script, brief: $('brief').value });
    const main = body(reply.text);
    const contents = el('div', '', 'page');
    contents.append(el('h2', 'Table of contents'), ...[...main.querySelectorAll('h2')].map((h) => el('p', h.textContent)));
    $('report').replaceChildren(cover(title), contents, main);
    if (drawing) {
      const sheet = el('div', '', 'sheet');
      const image = el('img');
      image.src = URL.createObjectURL(new Blob([drawing.result.svg], { type: 'image/svg+xml' }));
      sheet.append(el('h2', 'Appendix A: Drawing sheet'), image);
      $('report').append(sheet);
    }
    $('print').disabled = false;
    $('msg').textContent = `${reply.cut ? 'The report was cut short. ' : ''}Check every dimension and calculation before you use it.${drawing && !drawing.script ? ' This older drawing has no saved program: draw it again for an accurate report.' : ''}`;
  } catch (error) {
    $('msg').textContent = error.message;
  }
  $('make').disabled = false;
};
$('print').onclick = () => window.print();
