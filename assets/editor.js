import { $, $$, LETTERS, esc, mountBrand, rpc, store, url, qrSvg, toast, theme, mountThemeSwitch } from './common.js';
import { PRESETS, custom } from './palette.js';
import { startTour } from './tour.js';
import { SAMPLE_QUIZZES } from './samples.js';
import { readXlsx, parseQuizRows, ImportError } from './quizimport.js';
import { bindFloatButton } from './float.js';
import { TEMPLATES, emptyPoll } from './templates.js';

mountBrand();
bindFloatButton($('#float'), () => project.code, $('#float-note'));
const session = store.get('cs_master');
if (!session?.token) location.replace('/');
const id = location.pathname.match(/\/master\/p\/([0-9a-f-]{36})/i)?.[1] ?? new URLSearchParams(location.search).get('id');
let project = null;
let quizzes = [];
let polls = [];
let pollsDirty = false;
let dirty = false;

function toLogin() { store.del('cs_master'); location.replace('/'); }
async function call(fn, args) {
  const r = await rpc(fn, { p_token: session?.token, ...args });
  if (r.error === 'auth') toLogin();
  return r;
}
const setDirty = (v) => { dirty = v; $('#dirty').hidden = !v; };
window.addEventListener('beforeunload', (e) => { if (dirty || pollsDirty) e.preventDefault(); });

function fill(p) {
  project = p; setPalette(p.palette ?? null, false);
  const f = $('#settings');
  ['title', 'group', 'warn', 'alert', 'min', 'ttl', 'hyst'].forEach((k) => { f.elements[k].value = p[k]; });
  f.elements.pin.value = '';
  f.elements.moderate.checked = p.moderate !== false;
  $('#head-title').textContent = p.title; $('#head-code').textContent = p.code; $('#head-code').hidden = false;
  document.title = `CLASSonar – ${p.title}`;
}

function connect() {
  const c = project.code;
  const links = { s: url(`/s/${c}`), t: url(`/t/${c}`), w: url(`/screen/${c}`), l: url(`/w/${c}`) };
  Object.entries(links).forEach(([k, v]) => { const a = $(`#url-${k}`); a.href = v; a.textContent = v; });
  $('#qr-s').innerHTML = qrSvg(links.s); $('#qr-t').innerHTML = qrSvg(links.t);
  $('#open-teacher').href = `/t/${c}`; $('#open-screen').href = `/screen/${c}`;
  $('#ppt-code').textContent = c;
  $('#float').disabled = !!project.archived;
  $('#embed-code').value = `<iframe src="${links.w}" width="420" height="280" style="border:0" title="CLASSonar vászon"></iframe>`;
  if (!project.archived) $('#preview').src = `/screen/${c}?preview=1`;
  else $('#previewbox').innerHTML = '<p class="chip off">Archivált alprojekt – a kód nem aktív.</p>';
  fitPreview();
}
function fitPreview() {
  const box = $('#previewbox'); const f = $('#preview');
  if (!f || !box.clientWidth) return;
  const s = Math.min(1, box.clientWidth / 420);
  f.style.transform = `scale(${s})`; f.style.transformOrigin = 'top left'; box.style.height = `${280 * s}px`;
}
window.addEventListener('resize', fitPreview);

$('#settings').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#settings-error').textContent = '';
  const d = Object.fromEntries(new FormData(e.target));
  d.moderate = e.target.elements.moderate.checked;
  const r = await call('cs_project_save', { p_id: project.id, p_data: d });
  if (!r.ok) { $('#settings-error').textContent = r.message || 'A mentés nem sikerült.'; return; }
  fill(r.project); toast('Beállítások mentve.');
});

function renderQuizzes() {
  $('#quiz-count').textContent = `${quizzes.length} kérdés`;
  $('#quizzes').innerHTML = quizzes.length ? quizzes.map((q, i) => `<fieldset class="quiz stack" data-i="${i}" style="gap:8px"><legend class="chip">${i + 1}. kérdés</legend>
    <textarea data-f="body" maxlength="300" aria-label="${i + 1}. kérdés szövege" placeholder="Kérdés szövege">${esc(q.body)}</textarea>
    ${q.options.map((o, j) => `<div class="answer"><label class="check" title="Helyes válasz"><input type="radio" name="c${i}" data-f="correct" value="${j}"${q.correct === j ? ' checked' : ''}><strong>${LETTERS[j]}</strong><span class="sr">helyes válasz</span></label><input data-f="option" data-j="${j}" maxlength="120" value="${esc(o)}" aria-label="${LETTERS[j]} válasz"><button type="button" class="btn sm" data-a="del-option" data-j="${j}" aria-label="${LETTERS[j]} válasz törlése"${q.options.length <= 2 ? ' disabled' : ''}>✕</button></div>`).join('')}
    <div class="row"><button type="button" class="btn sm" data-a="add-option"${q.options.length >= 5 ? ' disabled' : ''}>+ Válasz</button>
      <label class="check"><input type="radio" name="c${i}" data-f="correct" value=""${q.correct === null ? ' checked' : ''}> nincs helyes válasz</label>
      <span style="flex:1"></span>
      <label class="check">Időablak <select data-f="duration">${[60, 120, 180].map((s) => `<option value="${s}"${q.duration === s ? ' selected' : ''}>${s / 60} perc</option>`).join('')}</select></label>
      <button type="button" class="btn sm" data-a="up" aria-label="Feljebb"${i === 0 ? ' disabled' : ''}>↑</button><button type="button" class="btn sm" data-a="down" aria-label="Lejjebb"${i === quizzes.length - 1 ? ' disabled' : ''}>↓</button><button type="button" class="btn sm danger" data-a="del">Törlés</button></div></fieldset>`).join('')
    : '<p class="muted">Még nincs kérdés. A radiógombbal jelöld a helyes választ; pontozni csak helyes válasszal ellátott kérdést lehet.</p>';
}

$('#quizzes').addEventListener('input', (e) => {
  const box = e.target.closest('[data-i]'); const f = e.target.dataset.f;
  if (!box || !f) return;
  const q = quizzes[box.dataset.i];
  if (f === 'body') q.body = e.target.value;
  else if (f === 'option') q.options[e.target.dataset.j] = e.target.value;
  else if (f === 'correct') q.correct = e.target.value === '' ? null : Number(e.target.value);
  else if (f === 'duration') q.duration = Number(e.target.value);
  setDirty(true);
});
$('#quizzes').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-a]');
  if (!b) return;
  const i = Number(b.closest('[data-i]').dataset.i); const q = quizzes[i]; const a = b.dataset.a;
  if (a === 'add-option') q.options.push('');
  else if (a === 'del-option') {
    const j = Number(b.dataset.j); q.options.splice(j, 1);
    if (q.correct === j) q.correct = null; else if (q.correct > j) q.correct -= 1;
  } else if (a === 'del') { if (q.body && !window.confirm('Törlöd ezt a kérdést? (A mentésig visszavonható az oldal újratöltésével.)')) return; quizzes.splice(i, 1); }
  else { const k = a === 'up' ? i - 1 : i + 1; [quizzes[i], quizzes[k]] = [quizzes[k], quizzes[i]]; }
  setDirty(true); renderQuizzes();
});
$('#add-quiz').addEventListener('click', () => {
  quizzes.push({ id: null, body: '', options: ['', ''], correct: 0, duration: 60 });
  setDirty(true); renderQuizzes();
  $('#quizzes').lastElementChild.querySelector('textarea').focus();
});
$('#add-samples').addEventListener('click', () => {
  const have = new Set(quizzes.map((q) => q.body.trim()));
  const add = SAMPLE_QUIZZES.filter((q) => !have.has(q.body));
  if (!add.length) { toast('A mintakérdések már szerepelnek a listában.'); return; }
  quizzes.push(...add.map((q) => ({ ...q, id: null, options: [...q.options] })));
  setDirty(true); renderQuizzes(); toast(`${add.length} mintakérdés hozzáadva – még menteni kell.`);
});
function importReport(summary, errors = []) {
  const box = $('#import-result');
  box.innerHTML = `<strong>${esc(summary)}</strong>${errors.length ? `<ul>${errors.map((x) => `<li>${x.row}. sor: ${esc(x.message)}</li>`).join('')}</ul>` : ''}`;
  box.hidden = false;
}
$('#import-xlsx').addEventListener('click', () => $('#file-xlsx').click());
$('#file-xlsx').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = ''; // ugyanaz a fájl javítás után újra kiválasztható
  if (!file) return;
  const button = $('#import-xlsx'); button.disabled = true; $('#quiz-error').textContent = '';
  try {
    const rows = await readXlsx(await file.arrayBuffer());
    // a még üres, kézzel felvett kérdés ne foglaljon helyet és ne akadályozza a mentést
    const kept = quizzes.filter((q) => q.body.trim() || q.options.some((o) => o.trim()));
    const { quizzes: added, errors, duplicates } = parseQuizRows(rows, kept);
    if (added.length) { quizzes = [...kept, ...added]; setDirty(true); renderQuizzes(); }
    const parts = [added.length ? `${added.length} kérdés beolvasva – még menteni kell.` : 'Nem került új kérdés a listába.'];
    if (duplicates) parts.push(`${duplicates} már szereplő kérdés kihagyva.`);
    if (errors.length) parts.push(`${errors.length} hibás sor kihagyva:`);
    if (!added.length && !errors.length && !duplicates) parts.push('A munkalapon nincs kitöltött kérdéssor.');
    importReport(parts.join(' '), errors);
  } catch (err) {
    if (!(err instanceof ImportError)) console.warn(err);
    importReport(err instanceof ImportError ? err.message : 'A fájl sérült vagy nem Excel (.xlsx) fájl.');
  } finally { button.disabled = false; }
});

$('#save-quizzes').addEventListener('click', async (e) => {
  $('#quiz-error').textContent = '';
  e.target.disabled = true;
  const r = await call('cs_quizzes_save', { p_id: project.id, p_quizzes: quizzes });
  e.target.disabled = false;
  if (!r.ok) { $('#quiz-error').textContent = r.message || 'A mentés nem sikerült.'; return; }
  quizzes = r.quizzes; setDirty(false); renderQuizzes(); $('#import-result').hidden = true; toast('Kérdések mentve.');
});

// ───────── szófelhő / skála / nyílt kérdés / rangsorolás ─────────
const KIND = { cloud: 'Szófelhő', scale: 'Skála', open: 'Nyílt kérdés', rank: 'Rangsorolás' };
const setPollsDirty = (v) => { pollsDirty = v; $('#poll-dirty').hidden = !v; };
function renderPolls() {
  $('#poll-count').textContent = `${polls.length} kérdés`;
  $('#polls').innerHTML = polls.length ? polls.map((q, i) => `<fieldset class="quiz stack" data-i="${i}" style="gap:8px"><legend class="chip">${i + 1}. · ${KIND[q.kind]}</legend>
    <textarea data-f="body" maxlength="200" aria-label="${i + 1}. kérdés szövege" placeholder="Kérdés szövege">${esc(q.body)}</textarea>
    ${q.kind === 'scale' ? `<div class="row"><label class="check">Fokozatok <select data-f="max"><option value="5"${q.config.max === 5 ? ' selected' : ''}>5</option><option value="7"${q.config.max === 7 ? ' selected' : ''}>7</option></select></label><input data-f="low" maxlength="30" value="${esc(q.config.low)}" placeholder="Alsó végpont (pl. Nem)" aria-label="Alsó végpont címkéje"><input data-f="high" maxlength="30" value="${esc(q.config.high)}" placeholder="Felső végpont (pl. Igen)" aria-label="Felső végpont címkéje"></div>` : ''}
    ${q.kind === 'rank' ? q.config.items.map((o, j) => `<div class="answer"><strong>${j + 1}.</strong><input data-f="item" data-j="${j}" maxlength="60" value="${esc(o)}" aria-label="${j + 1}. elem"><button type="button" class="btn sm" data-a="del-item" data-j="${j}" aria-label="${j + 1}. elem törlése"${q.config.items.length <= 2 ? ' disabled' : ''}>✕</button></div>`).join('') + `<div class="row"><button type="button" class="btn sm" data-a="add-item"${q.config.items.length >= 6 ? ' disabled' : ''}>+ Elem</button></div>` : ''}
    ${q.kind === 'cloud' ? '<p class="muted small">A hallgatók legfeljebb 3 szót írhatnak (egyenként 24 karakterig).</p>' : ''}
    ${q.kind === 'open' ? '<p class="muted small">Moderált munkamenetben a válaszok csak jóváhagyás után látszanak a vásznon.</p>' : ''}
    <div class="row"><span style="flex:1"></span><button type="button" class="btn sm" data-a="up" aria-label="Feljebb"${i === 0 ? ' disabled' : ''}>↑</button><button type="button" class="btn sm" data-a="down" aria-label="Lejjebb"${i === polls.length - 1 ? ' disabled' : ''}>↓</button><button type="button" class="btn sm danger" data-a="del">Törlés</button></div></fieldset>`).join('')
    : '<p class="muted">Még nincs ilyen kérdés. Adj hozzá egyet, vagy válassz kész sablont.</p>';
}
$('#polls').addEventListener('input', (e) => {
  const box = e.target.closest('[data-i]'); const f = e.target.dataset.f;
  if (!box || !f) return;
  const q = polls[box.dataset.i];
  if (f === 'body') q.body = e.target.value;
  else if (f === 'item') q.config.items[e.target.dataset.j] = e.target.value;
  else if (f === 'max') q.config.max = Number(e.target.value);
  else if (f === 'low' || f === 'high') q.config[f] = e.target.value;
  setPollsDirty(true);
});
$('#polls').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-a]');
  if (!b) return;
  const i = Number(b.closest('[data-i]').dataset.i); const q = polls[i]; const a = b.dataset.a;
  if (a === 'add-item') q.config.items.push('');
  else if (a === 'del-item') q.config.items.splice(Number(b.dataset.j), 1);
  else if (a === 'del') { if (q.body && !window.confirm('Törlöd ezt a kérdést? (A mentésig visszavonható az oldal újratöltésével.)')) return; polls.splice(i, 1); }
  else { const k = a === 'up' ? i - 1 : i + 1; [polls[i], polls[k]] = [polls[k], polls[i]]; }
  setPollsDirty(true); renderPolls();
});
$$('[data-addpoll]').forEach((b) => b.addEventListener('click', () => {
  polls.push(emptyPoll(b.dataset.addpoll)); setPollsDirty(true); renderPolls();
  $('#polls').lastElementChild.querySelector('textarea').focus();
}));
$('#tpl').innerHTML += TEMPLATES.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
$('#tpl').addEventListener('change', () => { $('#tpl-about').textContent = TEMPLATES.find((t) => t.id === $('#tpl').value)?.about ?? ''; });
$('#tpl-add').addEventListener('click', () => {
  const t = TEMPLATES.find((x) => x.id === $('#tpl').value);
  if (!t) { toast('Válassz sablont.', true); return; }
  if (polls.length + t.polls.length > 50) { $('#poll-error').textContent = 'Legfeljebb 50 kérdés menthető.'; return; }
  polls.push(...t.polls.map((q) => ({ id: null, kind: q.kind, body: q.body, config: JSON.parse(JSON.stringify(q.config)) })));
  $('#poll-error').textContent = ''; setPollsDirty(true); renderPolls(); toast(`${t.polls.length} kérdés hozzáadva – még menteni kell.`);
});
$('#save-polls').addEventListener('click', async (e) => {
  $('#poll-error').textContent = ''; e.target.disabled = true;
  const r = await call('cs_polls_save', { p_id: project.id, p_polls: polls });
  e.target.disabled = false;
  if (!r.ok) { $('#poll-error').textContent = r.message || 'A mentés nem sikerült.'; return; }
  polls = r.polls || []; setPollsDirty(false); renderPolls(); toast('Kérdések mentve.');
});

$('#purge-runs').addEventListener('click', async (e) => {
  if (!window.confirm('Törlöd ennek az alprojektnek az összes lezárt óráját és összesítését? Ez nem vonható vissza. A futó óra megmarad.')) return;
  e.target.disabled = true;
  const r = await call('cs_project_action', { p_id: project.id, p_action: 'purge_runs' });
  e.target.disabled = false;
  if (!r.ok) { toast(r.message || 'A törlés nem sikerült.', true); return; }
  toast(`${r.deleted} óra törölve.`);
});

$$('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
  const text = $(`#${b.dataset.copy}`).textContent;
  try { await navigator.clipboard.writeText(text); toast('A vágólapra másolva.'); } catch { toast(text); }
}));
$('#copy-embed').addEventListener('click', async () => {
  const area = $('#embed-code');
  try { await navigator.clipboard.writeText(area.value); toast('A vágólapra másolva.'); } catch { area.select(); toast('Jelöld ki és másold: Ctrl+C.'); }
});
$$('[data-png]').forEach((b) => b.addEventListener('click', () => {
  const svg = $(`#${b.dataset.png} svg`);
  const copy = svg.cloneNode(true); copy.setAttribute('width', '1024'); copy.setAttribute('height', '1024');
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 1024;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1024, 1024); g.drawImage(img, 0, 0, 1024, 1024);
    const a = document.createElement('a'); a.href = c.toDataURL('image/png');
    a.download = `classonar_${project.code}_${b.dataset.png === 'qr-s' ? 'hallgato' : 'oktato'}.png`; a.click();
  };
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
}));

async function init() {
  if (!id) { location.replace('/master#alprojektek'); return; }
  const r = await call('cs_project_get', { p_id: id });
  if (!r.ok) { $('#loading').textContent = r.message || 'Nem tölthető be.'; return; }
  fill(r.project); quizzes = r.quizzes; renderQuizzes(); polls = r.polls || []; renderPolls();
  $('#loading').hidden = true; $('#editor').hidden = false;
  connect();
}
if (session?.token) init();

// ───────── színpaletta ─────────
let pal = null; let palDirty = false;
const presetId = (p) => (p ? (PRESETS.find((x) => x.id === p.id)?.id ?? 'egyedi') : 'alap');
function renderPresets() {
  const cur = presetId(pal);
  $('#presets').innerHTML = PRESETS.map((x) => `<button type="button" class="preset" data-p="${x.id}" aria-pressed="${cur === x.id}"><span class="sw">${x.swatch.map((c) => `<i style="background:${c}"></i>`).join('')}</span>${esc(x.name)}</button>`).join('');
}
function previewPalette() { $('#preview')?.contentWindow?.postMessage({ type: 'cs-palette', palette: pal }, location.origin); }
function setPalette(p, dirty = true) {
  pal = p; palDirty = dirty; $('#pal-dirty').hidden = !dirty; renderPresets();
  if (p) { $('#pc-bg').value = p.bg[0]; $('#pc-accent').value = p.accent; $('#pc-neg').value = p.neg; $('#pc-pos').value = p.pos; $('#pc-light').checked = !!p.light; }
  if (dirty) previewPalette();
}
$('#presets').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b) setPalette(PRESETS.find((x) => x.id === b.dataset.p).palette); });
const fromPickers = () => setPalette(custom({ bg: $('#pc-bg').value, accent: $('#pc-accent').value, neg: $('#pc-neg').value, pos: $('#pc-pos').value, light: $('#pc-light').checked }));
['#pc-bg', '#pc-accent', '#pc-neg', '#pc-pos', '#pc-light'].forEach((s) => $(s).addEventListener('input', fromPickers));
$('#preview').addEventListener('load', () => { if (palDirty) previewPalette(); });
$('#pal-reset').addEventListener('click', () => setPalette(null));
$('#pal-save').addEventListener('click', async () => {
  $('#pal-error').textContent = '';
  const r = await call('cs_project_save', { p_id: project.id, p_data: { palette: pal } });
  if (!r.ok) { $('#pal-error').textContent = r.message || 'A mentés nem sikerült.'; return; }
  project = r.project; palDirty = false; $('#pal-dirty').hidden = true; toast('Paletta mentve – a vászon a következő frissítéskor átveszi.');
});
window.addEventListener('beforeunload', (e) => { if (palDirty) e.preventDefault(); });

// ───────── téma és mentor ─────────
const isEditor = session?.role === 'editor';
mountThemeSwitch($('#head-tools'), { onChange: (t) => { if (isEditor) rpc('cs_prefs_save', { p_token: session.token, p_prefs: { theme: t } }); } });
const STEPS = [
  { title: 'A szerkesztő felület', text: 'Itt állítod be az alprojektet: küszöbértékeket, kvízkérdéseket, a vászon színeit és a vetítést. Minden szakasz külön menthető.' },
  { sel: '#settings', title: 'Munkamenet beállításai', text: 'Név, csoport, oktatói PIN és a jelzések küszöbei (sárga/piros arány, legkisebb létszám, érvényesség). A kérdések moderálását is itt kapcsolhatod.' },
  { sel: '#palette-card', title: 'Színpaletta', text: 'Válassz kész palettát, vagy állíts be egyedi színeket, hogy a vászon illeszkedjen a prezentációdhoz. Az előnézet azonnal mutatja, mentés után a vászon is átveszi.' },
  { sel: '#quizzes', title: 'Kvízkérdések', text: 'Írj kérdéseket 2–5 válasszal; a rádiógombbal jelölöd a helyes választ. Az időablak 1–3 perc.', before: () => { if (!quizzes.length) $('#add-samples').scrollIntoView({ block: 'center' }); } },
  { sel: '#import-xlsx', title: 'Excel-import', text: 'Sok kérdést egyszerre is betölthetsz egy .xlsx fájlból; a sablont a mellette lévő hivatkozással töltheted le.' },
  { sel: '#save-quizzes', title: 'Mentés', text: 'A kvízkérdések csak a „Mentés” gombbal kerülnek el. A „Nem mentett módosítás” jelzés figyelmeztet, ha valami még nincs elmentve.' },
  { sel: '#float', title: 'Lebegő widget', text: 'Vetítéskor ezzel nyitod meg a mindig felül maradó kis ablakot a PowerPoint fölött; nem kell hozzá bővítmény.' },
  { sel: '#previewbox', title: 'Élő előnézet', text: 'Így fog kinézni a vászon a hallgatók előtt, a választott palettával.' },
  { sel: '#open-teacher', title: 'Oktatói panel', text: 'Óra közben ezt nézd telefonon vagy másik képernyőn: élő jelzések, kérdések, kvízindítás és az óra lezárása.' },
  { sel: '#theme-switch', title: 'Sötét / világos téma', text: 'A felület megjelenése átkapcsolható; a vászon színeit a paletta határozza meg, nem ez a kapcsoló.' },
];
function runTour(manual) {
  startTour(STEPS, { onEnd: async () => {
    if (isEditor) { const me = await rpc('cs_me', { p_token: session.token }); const tours = [...new Set([...(me.prefs?.tours || []), 'project'])]; rpc('cs_prefs_save', { p_token: session.token, p_prefs: { tours } }); }
    if (manual) toast('A mentor bármikor újraindítható.');
  } });
}
const tb = document.createElement('button'); tb.type = 'button'; tb.className = 'btn sm'; tb.id = 'tour-btn'; tb.textContent = '? Mentor'; tb.addEventListener('click', () => runTour(true)); $('#head-tools').prepend(tb);
(async () => {
  if (!isEditor) return;
  const me = await rpc('cs_me', { p_token: session.token });
  if (me.ok && me.prefs?.mentor !== false && !me.prefs?.tours?.includes('project')) { await new Promise((r) => { const t = setInterval(() => { if (!$('#editor').hidden) { clearInterval(t); r(); } }, 200); }); setTimeout(() => runTour(false), 600); }
})();
