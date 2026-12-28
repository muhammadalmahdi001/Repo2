// Reads a specification the designer uploads (PDF, Word .docx, text, Markdown) into plain text, here in the
// browser. The file never goes to the server; only the extracted text is sent with the next AI request.
// Limits keep a phone alive: file size, page count and text length.
export const DOC_LIMITS = { maxBytes: 15 * 1024 * 1024, maxPages: 150, maxChars: 100_000 };
export const DOC_ACCEPT = '.pdf,.docx,.txt,.md,.markdown,.csv,.json';

const clean = (text) =>
  text
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

async function pdfText(bytes) {
  const pdfjs = await import('pdfjs-dist/build/pdf.mjs');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: false,
  }).promise;
  const pages = Math.min(doc.numPages, DOC_LIMITS.maxPages);
  let out = '';
  for (let i = 1; i <= pages && out.length < DOC_LIMITS.maxChars * 1.5; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let line = '';
    let y = null;
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const iy = item.transform?.[5];
      if (y !== null && Math.abs(iy - y) > 2) {
        out += `${line}\n`;
        line = '';
      }
      line += item.str + (item.hasEOL ? '' : ' ');
      y = iy;
    }
    out += `${line}\n\n`;
  }
  const truncated = doc.numPages > pages;
  await doc.destroy();
  return {
    text: clean(out),
    pages: doc.numPages,
    note: truncated ? `Only the first ${pages} pages were read.` : '',
  };
}

async function docxText(bytes) {
  const mammoth = await import('mammoth/mammoth.browser.js');
  const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { value } = await (mammoth.default ?? mammoth).extractRawText({ arrayBuffer });
  return { text: clean(value), note: '' };
}

// Returns { name, text, chars, note } or throws an Error with a message fit to show the user.
export async function extractText(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (file.size > DOC_LIMITS.maxBytes)
    throw new Error(`${file.name} is larger than ${DOC_LIMITS.maxBytes / 1048576} MB`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let result;
  if (ext === 'pdf') result = await pdfText(bytes);
  else if (ext === 'docx') result = await docxText(bytes);
  else if (['txt', 'md', 'markdown', 'csv', 'json'].includes(ext))
    result = { text: clean(new TextDecoder().decode(bytes)), note: '' };
  else if (ext === 'doc')
    throw new Error(
      `${file.name}: old .doc files are not supported. Save it as .docx or PDF first.`,
    );
  else throw new Error(`${file.name}: use a PDF, DOCX, TXT or MD file`);
  if (!result.text)
    throw new Error(
      `${file.name} has no readable text. If it is a scan, type the key sizes into the chat instead.`,
    );
  const note = [
    result.note,
    result.text.length > DOC_LIMITS.maxChars
      ? `Only the first ${DOC_LIMITS.maxChars.toLocaleString('en-US')} characters are used.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    name: file.name,
    text: result.text.slice(0, DOC_LIMITS.maxChars),
    chars: Math.min(result.text.length, DOC_LIMITS.maxChars),
    note,
  };
}
