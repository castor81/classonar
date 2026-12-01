// Kvízkérdések beolvasása Excel (.xlsx) fájlból, a böngészőben, külső könyvtár nélkül.
// A fájl nem hagyja el az eszközt; a kérdések csak a „Kérdések mentése” gombbal kerülnek a szerverre.

const MAX_FILE = 5 * 1024 * 1024;
const MAX_PART = 20 * 1024 * 1024;
const MAX_ROWS = 2000;
const LETTERS = ['A', 'B', 'C', 'D', 'E'];

export class ImportError extends Error {}
const bad = (msg) => { throw new ImportError(msg); };
const DAMAGED = 'A fájl sérült vagy nem Excel (.xlsx) fájl.';

/* ───── ZIP ───── */
async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') bad('Ez a böngésző nem tudja kicsomagolni a fájlt. Frissítsd, vagy használj másik böngészőt.');
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_PART) { reader.cancel(); bad('A munkafüzet túl nagy.'); }
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

function openZip(buf) {
  const v = new DataView(buf); const n = buf.byteLength;
  let end = -1;
  for (let i = n - 22; i >= Math.max(0, n - 22 - 65535); i -= 1) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) bad(DAMAGED);
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const dec = new TextDecoder(); const files = new Map();
  for (let i = 0; i < count; i += 1) {
    if (v.getUint32(p, true) !== 0x02014b50) bad(DAMAGED);
    const method = v.getUint16(p + 10, true); const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true); const extra = v.getUint16(p + 30, true); const comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    files.set(dec.decode(new Uint8Array(buf, p + 46, nameLen)), { method, size, local });
    p += 46 + nameLen + extra + comment;
  }
  return async (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.local + 30 + v.getUint16(f.local + 26, true) + v.getUint16(f.local + 28, true);
    const data = new Uint8Array(buf, start, f.size);
    if (f.method !== 0 && f.method !== 8) bad(DAMAGED);
    return dec.decode(f.method === 8 ? await inflate(data) : data);
  };
}

/* ───── munkafüzet ───── */
const xml = (text) => {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) bad(DAMAGED);
  return doc;
};
const all = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
// egy cella vagy megosztott szöveg tartalma (a fonetikus kiegészítések nélkül)
const textOf = (node) => all(node, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('');
const colIndex = (ref) => [...ref.match(/^[A-Z]*/i)[0].toUpperCase()].reduce((s, c) => s * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** A „Kérdések” (annak híján az első) munkalap sorai: [{ n: sorszám, cells: [szöveg, …] }] */
export async function readXlsx(buffer) {
  if (buffer.byteLength > MAX_FILE) bad('A fájl túl nagy (legfeljebb 5 MB).');
  const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  if (head[0] === 0xd0 && head[1] === 0xcf) bad('Ez régi .xls vagy jelszóval védett fájl. Mentsd el „Excel-munkafüzet (.xlsx)” formátumban, jelszó nélkül.');
  if (head[0] !== 0x50 || head[1] !== 0x4b) bad(DAMAGED);
  const read = openZip(buffer);
  const book = await read('xl/workbook.xml');
  const rels = await read('xl/_rels/workbook.xml.rels');
  if (!book || !rels) bad(DAMAGED);
  const sheets = all(xml(book), 'sheet');
  const sheet = sheets.find((s) => s.getAttribute('name').trim().toLocaleLowerCase('hu') === 'kérdések') || sheets[0];
  if (!sheet) bad('A munkafüzetben nincs munkalap.');
  const rid = Array.from(sheet.attributes).find((a) => a.localName === 'id')?.value;
  const target = all(xml(rels), 'Relationship').find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target');
  if (!target) bad(DAMAGED);
  const body = await read(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  if (!body) bad(DAMAGED);
  const sst = await read('xl/sharedStrings.xml');
  const strings = sst ? all(xml(sst), 'si').map(textOf) : [];

  let n = 0;
  const rows = all(xml(body), 'row').map((row) => {
    n = Number(row.getAttribute('r')) || n + 1;
    const cells = []; let next = 0;
    all(row, 'c').forEach((c) => {
      const ref = c.getAttribute('r'); const i = ref ? colIndex(ref) : next;
      next = i + 1;
      if (i > 50) return;
      const type = c.getAttribute('t'); const v = all(c, 'v')[0]?.textContent ?? '';
      let value = v;
      if (type === 's') value = v === '' ? '' : strings[Number(v)] ?? '';
      else if (type === 'inlineStr') value = textOf(c);
      else if (type === 'b') value = v === '1' ? 'Igaz' : 'Hamis';
      else if (type === 'e') value = '';
      else if (type !== 'str' && v !== '' && Number.isFinite(Number(v))) value = String(Number(v));
      cells[i] = value.replace(/\s+/g, ' ').trim();
    });
    return { n, cells };
  });
  const filled = rows.filter((r) => r.cells.some(Boolean));
  if (filled.length > MAX_ROWS) bad('Túl sok sor van a munkalapon.');
  return filled;
}

/* ───── sorok → kvízkérdések ───── */
const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const length = (s) => [...s].length;

function findColumns(rows) {
  for (let r = 0; r < Math.min(rows.length, 10); r += 1) {
    const cols = { body: -1, options: [-1, -1, -1, -1, -1], correct: -1, duration: -1 };
    rows[r].cells.forEach((cell, i) => {
      const h = norm(cell);
      const opt = h.match(/^([a-e])( valasz)?$/) || h.match(/^valasz ([a-e])$/);
      if (h === 'kerdes' || h === 'kerdes szovege') cols.body = i;
      else if (opt) cols.options[opt[1].charCodeAt(0) - 97] = i;
      else if (h.startsWith('helyes')) cols.correct = i;
      else if (h.startsWith('ido')) cols.duration = i;
    });
    if (cols.body >= 0 && cols.options[0] >= 0 && cols.options[1] >= 0) return { cols, start: r + 1 };
  }
  return bad('Nem található a fejlécsor (Kérdés, A válasz, B válasz …). Használd a mintafájlt.');
}

function toQuiz(cells, cols) {
  const get = (i) => (i >= 0 ? cells[i] || '' : '');
  const body = get(cols.body);
  if (!body) return { error: 'hiányzik a kérdés szövege' };
  if (length(body) > 300) return { error: `a kérdés ${length(body)} karakter (legfeljebb 300)` };
  const options = cols.options.map(get);
  while (options.length && !options.at(-1)) options.pop();
  const gap = options.findIndex((o) => !o);
  if (gap >= 0) return { error: `üres a(z) ${LETTERS[gap]} válasz, pedig utána van kitöltött` };
  if (options.length < 2) return { error: 'legalább két válasz kell' };
  const long = options.findIndex((o) => length(o) > 120);
  if (long >= 0) return { error: `a(z) ${LETTERS[long]} válasz hosszabb 120 karakternél` };

  const rawCorrect = get(cols.correct).toUpperCase().replace(/[.)\s]+$/, '');
  let correct = null;
  if (rawCorrect && !['-', '–', 'NINCS'].includes(rawCorrect)) {
    correct = LETTERS.indexOf(rawCorrect);
    if (correct < 0 || correct >= options.length) return { error: `érvénytelen helyes válasz: „${get(cols.correct).slice(0, 20)}” (A–${LETTERS[options.length - 1]} vagy üres)` };
  }

  const rawTime = norm(get(cols.duration));
  const time = rawTime.match(/^(\d+)( ?(perc|p|mp|masodperc|s))?$/);
  let duration = 60;
  if (rawTime) {
    const num = time ? Number(time[1]) : NaN; const unit = time?.[3];
    const seconds = unit === 'mp' || unit === 'masodperc' || unit === 's' || (!unit && num >= 60) ? num : num * 60;
    if (![60, 120, 180].includes(seconds)) return { error: `érvénytelen időablak: „${get(cols.duration).slice(0, 20)}” (1, 2 vagy 3 perc)` };
    duration = seconds;
  }
  return { quiz: { id: null, body, options, correct, duration } };
}

const key = (body) => body.replace(/\s+/g, ' ').trim().toLocaleLowerCase('hu');

/** A munkalap soraiból: felvehető kérdések, kihagyott sorok (okkal), ismétlődések száma. */
export function parseQuizRows(rows, existing = [], limit = 100) {
  const { cols, start } = findColumns(rows);
  const seen = new Set(existing.map((q) => key(q.body)));
  const quizzes = []; const errors = []; let duplicates = 0;
  rows.slice(start).forEach(({ n, cells }) => {
    // az időablak vagy a helyes válasz egymagában nem számít kitöltött sornak
    if (![cols.body, ...cols.options].some((i) => i >= 0 && cells[i])) return;
    const { quiz, error } = toQuiz(cells, cols);
    if (error) errors.push({ row: n, message: error });
    else if (seen.has(key(quiz.body))) duplicates += 1;
    else if (existing.length + quizzes.length >= limit) errors.push({ row: n, message: `nem fér be: egy alprojektben legfeljebb ${limit} kérdés lehet` });
    else { seen.add(key(quiz.body)); quizzes.push(quiz); }
  });
  return { quizzes, errors, duplicates };
}
