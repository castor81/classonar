import { $, $$, AXES, LETTERS, esc, nf, pctText, dateTime, clock, mountBrand, rpc, store, toast, optionBars, theme, mountThemeSwitch } from './common.js';
import { startTour } from './tour.js';
import { areaChart, lineChart, dataTable, downloadCsv, hideTip } from './charts.js';
import { sampleAnalytics, sampleRun } from './sample.js';

mountBrand();
const session = store.get('cs_master');
if (!session?.token) location.replace('/');

let TABS = ['attekintes', 'alprojektek', 'orak', 'uzenetek', 'szerkesztok'];
let role = session?.role === 'editor' ? 'editor' : 'master';
let me = null; let editors = []; let lastCred = null;
const isEditor = () => role === 'editor';
let tab = 'attekintes';
let days = 30; let projectFilter = ''; let sample = false;
let projects = []; let data = null; let loaded = false;
let prev = null; let metric = 'participants'; let seq = 0;
let sort = { key: 'participants', dir: -1 };
let openRun = null;
const today = () => new Date().toISOString().slice(0, 10);

function toLogin() { store.del('cs_master'); location.replace('/'); }
async function call(fn, args = {}) {
  const r = await rpc(fn, { p_token: session?.token, ...args });
  if (r.error === 'auth') toLogin();
  else if (!r.ok) toast(r.message || 'A művelet nem sikerült.', true);
  return r;
}

$('#hello').textContent = session?.name || session?.user ? `Üdv, ${session.name || session.user}!` : 'Üdv!';
$('#avatar').textContent = (session?.name || session?.user || 'M').slice(0, 1).toUpperCase();
$('#today').textContent = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'full' }).format(new Date());
$('#logout').addEventListener('click', async () => { await rpc('cs_logout', { p_token: session.token }); toLogin(); });


// ───────── szerepkör, téma, jelszócsere ─────────
const savePrefs = (p) => (isEditor() ? rpc('cs_prefs_save', { p_token: session.token, p_prefs: p }) : null);
mountThemeSwitch($('#nav-bottom'), { nav: true, onChange: (t) => { savePrefs({ theme: t }); document.dispatchEvent(new Event('cs-redraw')); } });
$('#nav-bottom').prepend($('#theme-switch'));

function applyRole() {
  TABS = isEditor() ? ['attekintes', 'alprojektek', 'orak', 'uzenetek'] : ['attekintes', 'alprojektek', 'orak', 'uzenetek', 'szerkesztok'];
  $$('[data-master-only]').forEach((el) => { el.hidden = isEditor(); });
  $('#today').textContent = `${isEditor() ? 'Szerkesztői felület · ' : ''}${new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'full' }).format(new Date())}`;
}
applyRole();

function needPasswordChange() {
  return new Promise((resolve) => {
    const dlg = $('#pw-dialog'); dlg.addEventListener('cancel', (e) => e.preventDefault());
    $('#pw-logout').onclick = async () => { await rpc('cs_logout', { p_token: session.token }); toLogin(); };
    $('#pw-form').onsubmit = async (e) => {
      e.preventDefault(); const f = new FormData(e.target); const err = $('#pw-error');
      if (f.get('new') !== f.get('new2')) { err.textContent = 'A két új jelszó nem egyezik.'; return; }
      const r = await rpc('cs_password_change', { p_token: session.token, p_old: f.get('old'), p_new: f.get('new') });
      if (r.error === 'auth') return toLogin();
      if (!r.ok) { err.textContent = r.message; return; }
      e.target.reset(); dlg.close(); toast('Jelszó módosítva.'); resolve();
    };
    dlg.showModal();
  });
}

async function identify() {
  const r = await rpc('cs_me', { p_token: session.token });
  if (r.error === 'auth' || !r.ok) { if (r.error === 'net') return false; toLogin(); return false; }
  me = r; role = r.role; applyRole();
  if (isEditor()) {
    store.set('cs_master', { ...session, role: 'editor', user: r.user, name: r.name });
    $('#hello').textContent = `Üdv, ${r.name}!`; $('#avatar').textContent = r.name.slice(0, 1).toUpperCase();
    if (r.prefs?.theme && store.get('cs_theme') === null) { document.documentElement.dataset.theme = r.prefs.theme; store.set('cs_theme', r.prefs.theme); $('#theme-switch').setAttribute('aria-checked', String(theme() === 'light')); }
    if (r.mustChange) await needPasswordChange();
  }
  return true;
}

// ───────── mentor ─────────
const MASTER_STEPS = () => [
  { title: 'Üdv a CLASSonarban!', text: 'Röviden végigvezetünk a felületen. A „Következő” gombbal vagy a jobbra nyíllal lépkedhetsz, a „Kihagyás”-sal (vagy Esc) bármikor kiléphetsz. A bal oldali „Mentor” gombbal később újra elindítható.' },
  { sel: '.side .nav', title: 'Menü', text: isEditor() ? 'Itt váltasz az Áttekintés (összesítések), az Alprojektek (a te óráid, kvízeid) és az Órák (megtartott órák elemzése) között. Csak a saját alprojektjeid adatai látszanak.' : 'Itt váltasz az Áttekintés, az Alprojektek, az Órák és a Szerkesztői jogok között.' },
  { sel: '#kpis', title: 'Áttekintés – mutatók', text: 'A kiválasztott időszak résztvevői és jelzései, az előző azonos időszakhoz mért változással.', before: () => { location.hash = 'attekintes'; } },
  { sel: '#filters', title: 'Szűrők', text: 'Időszak és alprojekt szerint szűrhetsz. A „Mintaadatok” kapcsoló kitalált adatokat mutat, hogy lásd, hogyan néz ki egy kitöltött elemzés.' },
  { sel: '.side-projects .plus', title: 'Új alprojekt', text: 'A „+” gombbal hozhatsz létre új alprojektet (egy tantárgy, kurzus vagy előadás). Megadsz egy nevet és egy 4–6 számjegyű oktatói PIN-t.' },
  { sel: '[data-tab="alprojektek"]', title: 'Alprojektek', text: 'Itt kezeled a projektjeidet: megnyitás szerkesztésre, oktatói panel, vászon, másolat, archiválás és törlés.', before: () => { location.hash = 'alprojektek'; } },
  { sel: '#projects', title: 'Alprojekt-kártyák', text: 'A „Szerkesztő” gombbal kvízkérdéseket, küszöbértékeket és a vászon színpalettáját állíthatod. Az archivált projekt visszaállítható, a végleges törlés nem.' },
  { sel: '[data-tab="orak"]', title: 'Órák', text: 'A megtartott órák idősora, jelzései, kérdései és kvízeredményei – CSV-ben is letölthetők.', before: () => { location.hash = 'orak'; } },
  { sel: '[data-tab="uzenetek"]', title: 'Üzenetek', text: isEditor() ? 'Itt írhatsz a rendszergazdának. Csak szöveges üzenet küldhető; a válasz ide érkezik, az olvasatlanokat a menüpont jelvénye mutatja.' : 'A szerkesztők üzenetei itt érkeznek, és innen válaszolhatsz nekik. Új üzenetről e-mailben is értesítést kapsz (az üzenet szövege nélkül).', before: () => { location.hash = 'uzenetek'; } },
  { sel: '#theme-switch', title: 'Sötét / világos téma', text: 'A felület megjelenése átkapcsolható; a választásodat megjegyezzük.', before: () => setMore(true) },
];
async function runTour(manual) {
  const prevHash = location.hash;
  startTour(MASTER_STEPS(), { onEnd: async (why) => {
    location.hash = prevHash || 'attekintes';
    if (isEditor() && why !== 'empty') { const tours = [...new Set([...(me?.prefs?.tours || []), 'master'])]; me.prefs = { ...me.prefs, tours }; await savePrefs({ tours }); }
    if (manual) toast('A mentor bármikor újraindítható a „Mentor” gombbal.');
  } });
}
$('#tour-btn').addEventListener('click', () => runTour(true));
// mobilon / fekvő telefonon a másodlagos gombok (Mentor, Bemutató, Téma, Kilépés) a „Több” panelben vannak
const side = $('.side'); const moreBtn = $('#more-btn');
const setMore = (on) => { side.classList.toggle('more-open', on); moreBtn.setAttribute('aria-expanded', String(on)); };
moreBtn.addEventListener('click', (e) => { e.stopPropagation(); setMore(!side.classList.contains('more-open')); });
document.addEventListener('click', (e) => { if (side.classList.contains('more-open') && !e.target.closest('#nav-bottom')) setMore(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMore(false); });
$('#nav-bottom').addEventListener('click', (e) => { if (e.target.closest('a, button') && !e.target.closest('#theme-switch')) setMore(false); });

function maybeAutoTour() {
  const done = isEditor() ? me?.prefs?.tours?.includes('master') : store.get('cs_tour_master') === true;
  const on = isEditor() ? me?.prefs?.mentor !== false : false;
  if (on && !done) setTimeout(() => runTour(false), 500);
}

// ───────── szerkesztői jogok (csak master) ─────────
const STATUS = { active: ['live', 'Aktív'], scheduled: ['warn', 'Még nem kezdődött'], expired: ['alert', 'Lejárt'], disabled: ['off', 'Letiltva'] };
const dOnly = (iso) => (iso ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'medium' }).format(new Date(iso)) : '–');
const ymd = (iso) => (iso ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Budapest' }).format(new Date(iso)) : '');
const endOfDay = (d) => (d ? new Date(`${d}T23:59:59`).toISOString() : null);
const startOfDay = (d) => (d ? new Date(`${d}T00:00:00`).toISOString() : null);

async function loadEditors() {
  const r = await call('cs_editors_list'); if (!r.ok) return false;
  editors = r.editors; renderEditors(); loadAudit(); return true;
}
const AUDIT = { login: 'Belépés', project_create: 'Alprojekt létrehozva', project_save: 'Alprojekt mentve', project_duplicate: 'Alprojekt másolva', project_archive: 'Alprojekt archiválva', project_restore: 'Alprojekt visszaállítva', project_delete: 'Alprojekt törölve', quizzes_save: 'Kvízkérdések mentve', polls_save: 'Kérdések mentve', purge_runs: 'Órák összesítései törölve', retention: 'Megőrzési törlés', editor_create: 'Szerkesztő létrehozva', editor_save: 'Szerkesztő módosítva', editor_reset: 'Jelszó visszaállítva', editor_extend: 'Hozzáférés hosszabbítva', editor_unlimit: 'Hozzáférés korlátlan', editor_disable: 'Szerkesztő letiltva', editor_enable: 'Szerkesztő engedélyezve', editor_logout: 'Szerkesztő kiléptetve', editor_delete: 'Szerkesztő törölve', chat_send: 'Üzenet küldve', chat_clear: 'Üzenetváltás törölve' };
async function loadAudit() {
  const r = await call('cs_audit_list', { p_limit: 200 }); if (!r.ok) return;
  $('#audit-rows').innerHTML = r.items.length ? r.items.map((x) => `<tr><td>${esc(dateTime(x.at))}</td><td>${esc(x.role === 'master' ? 'master' : x.role === 'editor' ? 'szerkesztő' : x.role)}</td><td>${esc(x.actor || '–')}</td><td>${esc(AUDIT[x.action] || x.action)}</td><td>${esc(x.detail || '')}</td></tr>`).join('') : '<tr><td colspan="5" class="muted">Még nincs bejegyzés.</td></tr>';
}
$('#ret-run').addEventListener('click', async (e) => {
  const days = Number($('#ret-days').value);
  if (!window.confirm(`Törlöd az összes ${days} napnál régebben lezárt órát és összesítését? Ez nem vonható vissza.`)) return;
  e.target.disabled = true;
  const r = await call('cs_retention_run', { p_days: days });
  e.target.disabled = false;
  if (!r.ok) { toast(r.message || 'A törlés nem sikerült.', true); return; }
  toast(`${r.deleted} óra törölve.`); loadAudit();
});
function renderEditors() {
  const f = $('#e-filter').value; const list = editors.filter((e) => !f || e.status === f);
  $('#editors').innerHTML = list.length ? list.map((e) => { const [cls, label] = STATUS[e.status];
    const left = e.validUntil ? Math.ceil((new Date(e.validUntil) - Date.now()) / 864e5) : null;
    return `<article class="card editor-card${e.status === 'disabled' || e.status === 'expired' ? ' off' : ''}" data-id="${esc(e.id)}">
    <div><h3>${esc(e.name)}</h3><div class="muted small">${esc(e.email)} · <span class="code">${esc(e.username)}</span></div>${e.note ? `<div class="muted small">${esc(e.note)}</div>` : ''}</div>
    <div class="meta"><span><b>Érvényes:</b> ${esc(dOnly(e.validFrom))} – ${e.validUntil ? esc(dOnly(e.validUntil)) : 'korlátlan'}${left !== null && left >= 0 && left <= 14 ? ` <span class="chip warn">${left} nap</span>` : ''}</span>
      <span><b>Alprojekt:</b> ${e.activeProjects} aktív / ${e.projects} (max ${e.maxProjects})</span><span><b>Órák:</b> ${e.runs}</span><span><b>Utolsó belépés:</b> ${e.lastLogin ? esc(dateTime(e.lastLogin)) : 'még nem lépett be'}</span>
      <span><b>E-mail:</b> ${e.mailStatus === 'sent' ? `elküldve (${esc(dateTime(e.mailedAt))})` : e.mailStatus === 'failed' ? 'sikertelen' : 'nem ment ki'}</span></div>
    <div class="row" style="justify-content:flex-end"><span class="chip ${cls}">${label}</span>${e.mustChange ? '<span class="chip warn" title="Még nem cserélt jelszót">jelszócsere vár</span>' : ''}</div>
    <div class="actions"><button class="btn sm" data-ed="edit">Szerkesztés</button><button class="btn sm" data-ed="extend">+30 nap</button><button class="btn sm" data-ed="extend90">+90 nap</button><button class="btn sm" data-ed="unlimit">Korlátlan</button>
      <button class="btn sm" data-ed="reset">Új jelszó</button><button class="btn sm" data-ed="resetmail">Új jelszó + e-mail</button><button class="btn sm" data-ed="logout">Kijelentkeztetés</button>
      <button class="btn sm" data-ed="${e.disabled ? 'enable' : 'disable'}">${e.disabled ? 'Engedélyezés' : 'Letiltás'}</button><button class="btn sm danger" data-ed="delete">Törlés</button></div></article>`; }).join('')
    : `<p class="card empty">${editors.length ? 'Nincs a szűrésnek megfelelő szerkesztő.' : 'Még nincs szerkesztő. Hozd létre az elsőt az „+ Új szerkesztő” gombbal.'}</p>`;
}
$('#e-filter').addEventListener('input', renderEditors);

function showCreds(ed, password, title) {
  lastCred = { id: ed.id, password, kind: title === 'reset' ? 'reset' : 'new' };
  $('#cred-title').textContent = title === 'reset' ? 'Új jelszó' : 'Belépési adatok';
  const url = `${location.origin}/`;
  $('#cred-box').innerHTML = `<dt>Név</dt><dd>${esc(ed.name)}</dd><dt>Belépés</dt><dd>${esc(url)}</dd><dt>Felhasználónév</dt><dd>${esc(ed.username)}</dd><dt>Jelszó</dt><dd>${esc(password)}</dd><dt>Érvényes</dt><dd>${esc(dOnly(ed.validFrom))} – ${ed.validUntil ? esc(dOnly(ed.validUntil)) : 'korlátlan'}</dd>`;
  $('#cred-mail').textContent = '';
  $('#cred-dialog').showModal();
}
async function sendMail(id, password, kind) {
  $('#cred-mail').textContent = 'E-mail küldése…';
  let out;
  try { out = await (await fetch('/api/mail', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: session.token, id, password, kind }), signal: AbortSignal.timeout(15000) })).json(); } catch { out = { ok: false, message: 'Nincs kapcsolat a szerverrel.' }; }
  $('#cred-mail').textContent = out.ok ? 'Az e-mail elment a megadott címre.' : out.message || 'Az e-mail nem ment el.';
  $('#cred-mail').className = `small ${out.ok ? '' : 'error'}`;
  await loadEditors(); return out.ok;
}
$('#cred-mailbtn').addEventListener('click', () => lastCred && sendMail(lastCred.id, lastCred.password, lastCred.kind));
$('#cred-copy').addEventListener('click', async () => {
  const t = [...$('#cred-box').children].reduce((a, el, i, arr) => (el.tagName === 'DT' ? `${a}${el.textContent}: ${arr[i + 1].textContent}\n` : a), '');
  try { await navigator.clipboard.writeText(t); toast('Vágólapra másolva.'); } catch { toast('A másolás nem sikerült – jelöld ki kézzel.', true); }
});
$('#cred-dialog [data-close]').addEventListener('click', () => { $('#cred-dialog').close(); lastCred = null; $('#cred-box').innerHTML = ''; });

let editing = null;
function openEditorDialog(ed) {
  editing = ed; const f = $('#editor-form'); f.reset(); $('#ed-error').textContent = '';
  $('#ed-title').textContent = ed ? 'Szerkesztő adatai' : 'Új szerkesztő';
  $('#ed-submit').textContent = ed ? 'Mentés' : 'Létrehozás';
  $('#ed-creds').hidden = !!ed; $('#ed-mail-row').hidden = !!ed;
  f.elements.validFrom.value = ymd(ed?.validFrom || new Date().toISOString());
  f.elements.validUntil.value = ed ? ymd(ed.validUntil) : ymd(new Date(Date.now() + 180 * 864e5).toISOString());
  if (ed) { f.elements.name.value = ed.name; f.elements.email.value = ed.email; f.elements.maxProjects.value = ed.maxProjects; f.elements.note.value = ed.note || ''; }
  $('#editor-dialog').showModal();
}
$('#e-new').addEventListener('click', () => openEditorDialog(null));
$('#editor-dialog [data-close]').addEventListener('click', () => $('#editor-dialog').close());
$('#ed-presets').addEventListener('click', (e) => {
  const d = e.target.closest('[data-span]')?.dataset.span; if (d === undefined) return; const f = $('#editor-form').elements;
  f.validUntil.value = Number(d) ? ymd(new Date(Date.now() + Number(d) * 864e5).toISOString()) : '';
});
$('#editor-form').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = new FormData(e.target); const err = $('#ed-error'); err.textContent = '';
  const from = f.get('validFrom'); const until = f.get('validUntil');
  if (from && until && until < from) { err.textContent = 'A hozzáférés vége nem lehet a kezdete előtt.'; return; }
  const data = { name: f.get('name'), email: f.get('email'), maxProjects: Number(f.get('maxProjects')) || 20, note: f.get('note') || '', validFrom: startOfDay(from), validUntil: endOfDay(until) };
  if (!editing) { if (f.get('username')) data.username = f.get('username'); if (f.get('password')) data.password = f.get('password'); }
  const r = await rpc('cs_editor_save', { p_token: session.token, p_id: editing?.id ?? null, p_data: data });
  if (r.error === 'auth') return toLogin();
  if (!r.ok) { err.textContent = r.message; return; }
  $('#editor-dialog').close(); await loadEditors();
  if (!editing) { showCreds(r.editor, r.password, 'new'); if (f.get('mail')) await sendMail(r.editor.id, r.password, 'new'); } else toast('Mentve.');
});
$('#editors').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-ed]'); if (!b) return;
  const ed = editors.find((x) => x.id === b.closest('[data-id]').dataset.id); const a = b.dataset.ed;
  if (a === 'edit') return openEditorDialog(ed);
  if (a === 'delete' && !window.confirm(`Törlöd „${ed.name}” fiókját? A projektjei megmaradnak, de gazdátlanná válnak (te kezelheted őket). Ez nem vonható vissza.`)) return;
  if (a === 'disable' && !window.confirm(`Letiltod „${ed.name}” hozzáférését? Azonnal kijelentkezik.`)) return;
  b.disabled = true;
  const act = { extend90: 'extend', resetmail: 'reset' }[a] || a;
  const arg = a === 'extend' ? { days: 30 } : a === 'extend90' ? { days: 90 } : {};
  const r = await call('cs_editor_action', { p_id: ed.id, p_action: act, p_arg: arg });
  b.disabled = false; if (!r.ok) return;
  if (act === 'reset') { showCreds(r.editor, r.password, 'reset'); if (a === 'resetmail') await sendMail(ed.id, r.password, 'reset'); }
  else toast({ extend: 'Hozzáférés meghosszabbítva.', unlimit: 'Korlátlan hozzáférés.', disable: 'Letiltva.', enable: 'Engedélyezve.', logout: 'Kijelentkeztetve.', delete: 'Törölve.' }[act] || 'Kész.');
  await loadEditors(); if (act === 'delete') await loadProjects();
});

// ───────── betöltés ─────────
async function loadProjects() {
  const r = await call('cs_master_overview');
  if (!r.ok) return false;
  projects = r.projects;
  const sel = $('#f-project');
  sel.innerHTML = `<option value="">Mind</option>${projects.map((p) => `<option value="${esc(p.id)}">${esc(p.title)}${p.archived ? ' (archivált)' : ''}</option>`).join('')}`;
  sel.value = projectFilter;
  const groups = [...new Set(projects.map((p) => p.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'hu'));
  const current = $('#p-group').value;
  $('#p-group').innerHTML = `<option value="">Minden csoport</option>${groups.map((g) => `<option>${esc(g)}</option>`).join('')}`;
  $('#p-group').value = groups.includes(current) ? current : '';
  $('#groups').innerHTML = groups.map((g) => `<option value="${esc(g)}">`).join('');
  renderProjects();
  return true;
}

async function loadAnalytics() {
  openRun = null; $('#run-detail').hidden = true;
  const mine = ++seq;
  // az előző, azonos hosszúságú időszak a trendekhez (a „Mind” nézetben nincs mihez viszonyítani)
  const fetchData = async (span) => (sample ? sampleAnalytics(span) : call('cs_analytics', { p_days: span, p_project: projectFilter || null }));
  const [now, both] = await Promise.all([fetchData(days), days ? fetchData(days * 2) : null]);
  if (mine !== seq || !now.ok) return false;
  data = now;
  prev = both?.ok ? both.daily.slice(0, -days) : null;
  renderOverview(); renderRuns();
  return true;
}

// ───────── áttekintés ─────────
const dayLabel = (d) => `${Number(d.slice(5, 7))}.${d.slice(8, 10)}.`;
const seconds = (s) => (s >= 90 ? `${Math.floor(s / 60)} p ${Math.round(s % 60)} mp` : `${Math.round(s)} mp`);

const METRICS = { participants: { label: 'Résztvevők', unit: 'résztvevő', good: true }, signals: { label: 'Jelzések', unit: 'jelzés' }, questions: { label: 'Kérdések', unit: 'kérdés' } };

function trend(key) {
  if (!prev) return '';
  const before = prev.reduce((s, d) => s + d[key], 0);
  if (!before) return '<span class="trend none" title="Az előző időszakban nem volt adat">nincs előzmény</span>';
  const diff = Math.round(((data.totals[key] - before) * 100) / before);
  const cls = !METRICS[key].good || diff === 0 ? '' : diff > 0 ? ' up' : ' down';
  return `<span class="trend${cls}" title="Az előző ${days} naphoz képest (akkor: ${nf(before)})">${diff > 0 ? '↗ +' : diff < 0 ? '↘ −' : '→ '}${nf(Math.abs(diff))}%</span>`;
}

function renderOverview() {
  const t = data.totals;
  const kpis = [
    ['participants', t.runs ? `átlag ${nf(t.participants / t.runs)} fő / óra` : 'nincs óra az időszakban'],
    ['signals', t.participants ? `${nf(t.signals / t.participants)} / résztvevő` : 'nincs jelzés'],
  ];
  $('#kpis').innerHTML = kpis.map(([k, sub]) => `<div class="card kpi"><div class="kpi-top"><span>${METRICS[k].label}</span>${trend(k)}</div><strong class="num">${nf(t[k])}</strong><small>${esc(sub)}</small></div>`).join('');
  const tiles = [
    ['Megtartott órák', nf(t.runs), `${t.usedProjects} alprojektben (aktív: ${t.projects})`],
    ['Küszöbátlépések', nf(t.alerts), t.runs ? `${nf(t.alerts / t.runs)} / óra` : '–'],
    ['Hallgatói kérdések', nf(t.questions), `megválaszolva: ${pctText(t.answered, t.questions)}`],
    ['Átlagos válaszidő', t.answered ? seconds(t.answerSeconds / t.answered) : '–', 'a „Megválaszolva” gombig'],
    ['Kvíz-válaszadás', pctText(t.quizAnswers, t.quizPossible), `${t.quizzes} indított kvízkérdés`],
    ['Helyes válaszok', pctText(t.quizCorrect, t.quizGraded), `${nf(t.quizGraded)} értékelhető válaszból`],
  ];
  $('#tiles').innerHTML = tiles.map(([l, v, s]) => `<div class="tile"><span>${esc(l)}</span><strong class="num">${esc(v)}</strong><small>${esc(s)}</small></div>`).join('');
  $('#insights').innerHTML = insights().map((x) => `<li>${esc(x)}</li>`).join('');
  renderTrend();

  const max = Math.max(1, ...data.axes.flatMap((a) => [a.neg, a.pos]));
  $('#c-axes').innerHTML = AXES.map((a, i) => {
    const x = data.axes[i]; const sum = x.neg + x.pos;
    return `<div class="axisrow"><h3>${esc(a.name)}</h3><div class="axisbar"><div><div class="track"><i class="neg" style="width:${(x.neg * 100) / max}%"></i></div><span>${esc(a.neg)}: <strong class="num">${nf(x.neg)}</strong> (${pctText(x.neg, sum)})</span></div><em></em><div><div class="track"><i class="pos" style="width:${(x.pos * 100) / max}%"></i></div><span>${esc(a.pos)}: <strong class="num">${nf(x.pos)}</strong> (${pctText(x.pos, sum)})</span></div></div><div class="row"><span class="chip warn">● sárga: ${nf(x.warn)}</span><span class="chip alert">⚠ piros: ${nf(x.alert)}</span></div></div>`;
  }).join('');

  renderCompare(); renderQuizzes();
}

function renderTrend() {
  if (!data) return;
  const info = METRICS[metric];
  $$('[data-metric]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.metric === metric)));
  $('#figure').innerHTML = `<strong class="num">${nf(data.totals[metric])}</strong> <span class="muted small">${info.unit} ${days ? `az utolsó ${days} napban` : 'a teljes időszakban'}</span> ${trend(metric)}`;
  areaChart($('#c-trend'), { labels: data.daily.map((d) => dayLabel(d.day)), values: data.daily.map((d) => d[metric]), name: info.unit });
  $('#t-trend').innerHTML = dataTable(['Nap', 'Órák', 'Résztvevők', 'Jelzések', 'Kérdések'], data.daily.filter((d) => d.runs).map((d) => [d.day, d.runs, d.participants, d.signals, d.questions]));
}
$$('[data-metric]').forEach((b) => b.addEventListener('click', () => { metric = b.dataset.metric; hideTip(); renderTrend(); }));

function insights() {
  const t = data.totals;
  if (!t.runs) return ['Ebben az időszakban még nem volt óra. A „Mintaadatok” kapcsolóval megnézheted, hogyan néz ki a kitöltött elemzés.'];
  const out = [];
  const dirs = data.axes.flatMap((a, i) => [{ n: a.neg, label: `${AXES[i].name} – ${AXES[i].neg}`, act: AXES[i].negAct }, { n: a.pos, label: `${AXES[i].name} – ${AXES[i].pos}`, act: AXES[i].posAct }]).sort((a, b) => b.n - a.n);
  if (t.signals) out.push(`A leggyakoribb visszajelzés: ${dirs[0].label} (a jelzések ${pctText(dirs[0].n, t.signals)}-a). Javasolt irány: „${dirs[0].act}”`);
  const per = data.projects.filter((p) => p.participants > 0).map((p) => ({ ...p, rate: p.alerts / p.runs })).sort((a, b) => b.rate - a.rate);
  if (per.length > 1 && per[0].rate > 0) out.push(`A legtöbb küszöbátlépés óránként: „${per[0].title}” (${nf(per[0].rate)}); a legkevesebb: „${per.at(-1).title}” (${nf(per.at(-1).rate)}).`);
  const weak = data.quizzes.filter((q) => q.graded >= 5).map((q) => ({ ...q, r: q.correct / q.graded })).sort((a, b) => a.r - b.r)[0];
  if (weak && weak.r < .6) out.push(`Érdemes újra elővenni: „${weak.body}” – csak ${Math.round(weak.r * 100)}% válaszolt helyesen.`);
  if (t.questions && t.answered < t.questions) out.push(`${t.questions - t.answered} hallgatói kérdés maradt megválaszolatlanul.`);
  if (t.quizPossible && t.quizAnswers / t.quizPossible < .7) out.push(`A kvízekre a jelenlévők ${pctText(t.quizAnswers, t.quizPossible)}-a válaszolt – hosszabb időablak vagy előzetes felhívás segíthet.`);
  const half = Math.floor(data.daily.length / 2);
  if (half >= 7) {
    const sum = (arr) => arr.reduce((s, d) => s + d.participants, 0);
    const a = sum(data.daily.slice(0, half)); const b = sum(data.daily.slice(-half));
    if (a > 0) out.push(`Részvétel: az időszak második felében ${nf(b)} fő, az elsőben ${nf(a)} fő (${b >= a ? '+' : '−'}${Math.round((Math.abs(b - a) * 100) / a)}%).`);
  }
  return out.length ? out : ['Még kevés az adat a következtetésekhez.'];
}

const COLS = [
  { key: 'title', label: 'Alprojekt', get: (p) => p.title },
  { key: 'runs', label: 'Órák', num: true, get: (p) => p.runs },
  { key: 'participants', label: 'Résztvevők', num: true, get: (p) => p.participants },
  { key: 'avg', label: 'Fő / óra', num: true, get: (p) => p.participants / p.runs },
  { key: 'sig', label: 'Jelzés / fő', num: true, get: (p) => (p.participants ? p.signals / p.participants : 0) },
  { key: 'al', label: 'Átlépés / óra', num: true, get: (p) => p.alerts / p.runs },
  { key: 'qs', label: 'Kérdés', num: true, get: (p) => p.questions },
  { key: 'ok', label: 'Helyes %', num: true, get: (p) => (p.graded ? (p.correct * 100) / p.graded : -1) },
];
function renderCompare() {
  const col = COLS.find((c) => c.key === sort.key);
  const rows = [...data.projects].sort((a, b) => { const x = col.get(a); const y = col.get(b); return (typeof x === 'string' ? x.localeCompare(y, 'hu') : x - y) * sort.dir; });
  $('#t-projects').innerHTML = rows.length ? `<table><thead><tr>${COLS.map((c) => `<th class="${c.num ? 'num' : ''}" aria-sort="${sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-sort="${c.key}">${c.label}${sort.key === c.key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}</tr></thead><tbody>${rows.map((p) => `<tr>${COLS.map((c) => { const v = c.get(p); if (c.key === 'title') return `<td><strong>${esc(v)}</strong><br><span class="muted small">${esc(p.group || '—')} · ${esc(p.code)}</span></td>`; return `<td class="num">${c.key === 'ok' ? (v < 0 ? '–' : `${Math.round(v)}%`) : nf(v)}</td>`; }).join('')}</tr>`).join('')}</tbody></table>` : '<p class="empty">Nincs adat az időszakra.</p>';
}
$('#t-projects').addEventListener('click', (e) => {
  const k = e.target.closest('[data-sort]')?.dataset.sort;
  if (!k) return;
  sort = { key: k, dir: sort.key === k ? -sort.dir : k === 'title' ? 1 : -1 };
  renderCompare();
});

const meter = (a, b) => (b > 0 ? `<span class="meter"><i><b style="width:${(a * 100) / b}%"></b></i><span class="num">${Math.round((a * 100) / b)}%</span></span>` : '<span class="muted">–</span>');
function renderQuizzes() {
  $('#t-quizzes').innerHTML = data.quizzes.length ? `<table><thead><tr><th>Kérdés</th><th>Alprojekt</th><th class="num">Indítás</th><th class="num">Válasz</th><th>Válaszadási arány</th><th>Helyes arány</th></tr></thead><tbody>${data.quizzes.map((q) => `<tr><td>${esc(q.body)}</td><td>${esc(q.title)}</td><td class="num">${q.launches}</td><td class="num">${q.answered}</td><td>${meter(q.answered, q.possible)}</td><td>${meter(q.correct ?? 0, q.graded ?? 0)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">Az időszakban nem indult kvíz.</p>';
}

$('#csv-projects').addEventListener('click', () => downloadCsv(`classonar_alprojektek_${today()}${sample ? '_MINTA' : ''}.csv`,
  ['Alprojekt', 'Csoport', 'Kód', 'Órák', 'Résztvevők', 'Jelzések', 'Küszöbátlépések', 'Kérdések', 'Kvízindítások', 'Értékelhető válasz', 'Helyes válasz'],
  data.projects.map((p) => [p.title, p.group, p.code, p.runs, p.participants, p.signals, p.alerts, p.questions, p.quizzes, p.graded, p.correct])));
$('#csv-quizzes').addEventListener('click', () => downloadCsv(`classonar_kvizek_${today()}${sample ? '_MINTA' : ''}.csv`,
  ['Kérdés', 'Alprojekt', 'Indítás', 'Válasz', 'Lehetséges válaszadó', 'Értékelhető válasz', 'Helyes'],
  data.quizzes.map((q) => [q.body, q.title, q.launches, q.answered, q.possible, q.graded, q.correct])));
$('#csv-runs').addEventListener('click', () => downloadCsv(`classonar_orak_${today()}${sample ? '_MINTA' : ''}.csv`,
  ['Alprojekt', 'Kezdés', 'Vége', 'Résztvevők', 'Csúcs', 'Jelzések', 'Küszöbátlépések', 'Kérdések', 'Kvízek'],
  data.runs.map((r) => [r.title, dateTime(r.started), r.ended ? dateTime(r.ended) : 'folyamatban', r.participants, r.peak, r.signals, r.alerts, r.questions, r.quizzes])));

// ───────── órák ─────────
function renderRuns() {
  $('#t-runs').innerHTML = data.runs.length ? `<table><thead><tr><th>Kezdés</th><th>Alprojekt</th><th class="num">Résztvevő</th><th class="num">Csúcs</th><th class="num">Jelzés</th><th class="num">Átlépés</th><th class="num">Kérdés</th><th class="num">Kvíz</th><th></th></tr></thead><tbody>${data.runs.map((r) => `<tr><td class="num-l">${esc(dateTime(r.started))}${r.ended ? '' : ' <span class="chip live">folyamatban</span>'}</td><td>${esc(r.title)}</td><td class="num">${r.participants}</td><td class="num">${r.peak}</td><td class="num">${r.signals}</td><td class="num">${r.alerts}</td><td class="num">${r.questions}</td><td class="num">${r.quizzes}</td><td><button type="button" class="btn sm" data-run="${esc(r.id)}">Elemzés</button></td></tr>`).join('')}</tbody></table>` : '<p class="empty">Az időszakban nem volt óra.</p>';
}
$('#t-runs').addEventListener('click', async (e) => {
  const id = e.target.closest('[data-run]')?.dataset.run;
  if (!id) return;
  const r = sample ? sampleRun(data, id) : await call('cs_run_detail', { p_run: id });
  if (r.ok) { openRun = r; renderRun(); }
});

function renderRun() {
  const r = openRun; const s = r.stats; const box = $('#run-detail');
  const time = (iso) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  const labels = r.timeline.map((x) => time(x.t));
  const sum = (k) => s.signals.reduce((a, x) => a + x[k], 0);
  box.innerHTML = `<header><div><h2>${esc(r.title)}</h2><span class="muted small">${esc(dateTime(r.started))} – ${r.ended ? esc(dateTime(r.ended)) : 'folyamatban'}</span></div><div class="row">${r.timeline.length ? '<button type="button" class="btn sm" data-csv>Idősor CSV</button>' : ''}<button type="button" class="btn sm" data-close>Bezárás</button></div></header>
    <div class="stack">
    <div class="tiles six">${[['Résztvevők', s.participants], ['Egyidejű csúcs', s.peak], ['Jelzések', sum('neg') + sum('pos')], ['Küszöbátlépések', sum('warn') + sum('alert')], ['Kérdések', `${s.answered} / ${s.questions}`], ['Átl. válaszidő', s.answered ? seconds(s.answer_seconds / s.answered) : '–']].map(([l, v]) => `<div class="tile"><span>${l}</span><strong>${esc(v)}</strong></div>`).join('')}</div>
    ${r.timeline.length ? `<div><h3>Csatlakozott hallgatók (percenkénti csúcs)</h3><div class="chart" id="r-conn"></div></div>
      <div><div class="row" style="justify-content:space-between"><h3>Jelzések aránya az időben</h3><span class="legend"><i style="background:var(--neg)"></i>negatív irány <i style="background:var(--pos)"></i>pozitív irány</span></div><div class="three">${AXES.map((a, i) => `<div><p class="small"><strong>${a.name}</strong></p><div class="chart" id="r-ax${i}"></div></div>`).join('')}</div></div>
      ${dataTable(['Idő', 'Csatlakozott', ...AXES.flatMap((a) => [a.neg, a.pos])], r.timeline.map((x, i) => [labels[i], x.connected, ...x.v]))}` : '<p class="muted">Ehhez az órához nincs idősor.</p>'}
    <div><h3>Kvízek</h3>${s.quizzes.length ? `<div class="two">${s.quizzes.map((q) => `<div class="stack" style="gap:8px"><p><strong>${esc(q.body)}</strong> <span class="muted small">${q.result.answered} válasz / ${q.result.participants} jelenlévő</span></p><div class="opts">${optionBars({ options: q.options, counts: q.result.counts, answered: q.result.answered, correct: q.correct, revealed: true })}</div></div>`).join('')}</div>` : '<p class="muted">Nem indult kvíz.</p>'}</div>
    </div>`;
  box.hidden = false;
  if (r.timeline.length) {
    lineChart($('#r-conn'), { labels, series: [{ name: 'csatlakozott', color: 'var(--chart)', values: r.timeline.map((x) => x.connected) }] });
    AXES.forEach((a, i) => {
      const share = (k) => r.timeline.map((x) => (x.connected ? Math.min(100, Math.round((x.v[k] * 100) / x.connected)) : 0));
      lineChart($(`#r-ax${i}`), { labels, max: 100, unit: '%', height: 150, series: [{ name: a.neg, color: 'var(--neg)', values: share(i * 2) }, { name: a.pos, color: 'var(--pos)', values: share(i * 2 + 1) }] });
    });
  }
  box.querySelector('[data-close]').addEventListener('click', () => { box.hidden = true; openRun = null; hideTip(); });
  box.querySelector('[data-csv]')?.addEventListener('click', () => downloadCsv(`classonar_idosor_${r.started.slice(0, 10)}${sample ? '_MINTA' : ''}.csv`,
    ['Idő', 'Csatlakozott', ...AXES.flatMap((a) => [a.neg, a.pos])], r.timeline.map((x) => [dateTime(x.t), x.connected, ...x.v])));
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ───────── alprojektek ─────────
// jobb oldali kártyaoszlop: élő órák elöl, legfeljebb négy alprojekt
function renderMini(q) {
  const active = projects.filter((p) => !p.archived);
  const list = active.filter((p) => !q || `${p.title} ${p.code} ${p.group}`.toLowerCase().includes(q)).sort((a, b) => (b.live > 0) - (a.live > 0));
  const live = active.filter((p) => p.live).length;
  $('#mini-count').textContent = `${active.length} aktív${live ? ` · ${live} élő óra` : ''}`;
  $('#mini').innerHTML = list.length ? list.slice(0, 4).map((p) => `<a class="mini${p.live ? ' live' : ''}" href="/master/p/${esc(p.id)}">
    <span class="row"><strong>${esc(p.title)}</strong>${p.live ? `<span class="chip live">● ${p.live} fő</span>` : ''}</span>
    <small>${esc(p.group || 'Nincs csoport')}</small>
    <span class="row"><span class="code">${esc(p.code)}</span><small>${p.runs} óra · ${p.participants} résztvevő</small></span></a>`).join('')
    : `<p class="muted small">${active.length ? 'Nincs a keresésnek megfelelő alprojekt.' : 'Még nincs alprojekt. A „+” gombbal hozhatod létre az elsőt.'}</p>`;
}

function renderProjects() {
  const q = $('#p-search').value.trim().toLowerCase();
  renderMini(q); const g = $('#p-group').value; const arch = $('#p-archived').checked;
  const list = projects.filter((p) => p.archived === arch && (!g || p.group === g) && (!q || `${p.title} ${p.code} ${p.group}`.toLowerCase().includes(q)));
  $('#projects').innerHTML = list.length ? list.map((p) => `<article class="card project${p.archived ? ' archived' : ''}" data-id="${esc(p.id)}">
    <div class="row" style="justify-content:space-between"><span class="chip">${esc(p.group || 'Nincs csoport')}</span>${p.archived ? '<span class="chip off">Archivált</span>' : p.live ? `<span class="chip live">● élő: ${p.live} fő</span>` : '<span class="chip off">Nem aktív</span>'}</div>
    <h3>${esc(p.title)}</h3>${!isEditor() && p.ownerName ? `<p class="muted small">Szerkesztő: ${esc(p.ownerName)}</p>` : ''}<p class="muted small">Kód: <span class="code">${esc(p.code)}</span> · utolsó óra: ${esc(dateTime(p.lastRun))}</p>
    <dl><div><dt>Órák</dt><dd>${p.runs}</dd></div><div><dt>Résztvevők</dt><dd>${p.participants}</dd></div><div><dt>Kvízkérdés</dt><dd>${p.quizCount}</dd></div><div><dt>PIN</dt><dd>${p.hasPin ? 'beállítva' : 'nincs'}</dd></div></dl>
    <div class="row actions">${p.archived
    ? `<button class="btn sm primary" data-do="restore">Visszaállítás</button><button class="btn sm" data-do="duplicate">Másolat</button><button class="btn sm" data-do="stats">Elemzés</button><button class="btn sm danger" data-do="delete">Végleges törlés</button>`
    : `<a class="btn sm primary" href="/master/p/${esc(p.id)}">Szerkesztő</a><a class="btn sm" href="/t/${esc(p.code)}" target="_blank" rel="noopener">Oktatói panel ↗</a><a class="btn sm" href="/screen/${esc(p.code)}" target="_blank" rel="noopener">Vászon ↗</a><button class="btn sm" data-do="stats">Elemzés</button><button class="btn sm" data-do="duplicate">Másolat</button><button class="btn sm" data-do="archive">Archiválás</button>`}</div></article>`).join('')
    : `<p class="card empty">${projects.length ? 'Nincs a szűrésnek megfelelő alprojekt.' : 'Még nincs alprojekt. Hozd létre az elsőt a „+ Új alprojekt” gombbal.'}</p>`;
}
['#p-search', '#p-group', '#p-archived'].forEach((s) => $(s).addEventListener('input', renderProjects));

$('#projects').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-do]');
  if (!b) return;
  const p = projects.find((x) => x.id === b.closest('[data-id]').dataset.id); const action = b.dataset.do;
  if (action === 'stats') {
    sample = false; $('#f-sample').checked = false; projectFilter = p.id; $('#f-project').value = p.id;
    location.hash = 'attekintes'; await loadAnalytics(); return;
  }
  if (action === 'archive' && !window.confirm(`Archiválod: „${p.title}”? A futó óra lezárul, a belépés a kóddal megszűnik.`)) return;
  if (action === 'delete' && !window.confirm(`VÉGLEG törlöd: „${p.title}”? A kvízkérdések és az összes óra statisztikája elvész. Ez nem vonható vissza.`)) return;
  b.disabled = true;
  const r = await call('cs_project_action', { p_id: p.id, p_action: action });
  if (r.ok) {
    toast({ duplicate: 'Másolat elkészült.', archive: 'Archiválva.', restore: 'Visszaállítva.', delete: 'Törölve.' }[action]);
    if (action === 'delete' && projectFilter === p.id) projectFilter = '';
    await loadProjects(); await loadAnalytics();
  } else b.disabled = false;
});

$$('[data-new]').forEach((b) => b.addEventListener('click', () => { $('#new-form').reset(); $('#new-error').textContent = ''; $('#new-dialog').showModal(); }));
$('#p-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') location.hash = 'alprojektek'; });
$('#new-dialog [data-close]').addEventListener('click', () => $('#new-dialog').close());
$('#new-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const r = await rpc('cs_project_save', { p_token: session.token, p_id: null, p_data: { title: f.get('title'), group: f.get('group'), pin: f.get('pin') } });
  if (r.error === 'auth') return toLogin();
  if (!r.ok) { $('#new-error').textContent = r.message; return; }
  location.assign(`/master/p/${r.project.id}`);
});

// ───────── szűrők, fülek ─────────
function showTab() {
  const h = location.hash.slice(1);
  tab = TABS.includes(h) ? h : 'attekintes';
  hideTip();
  ['attekintes', 'alprojektek', 'orak', 'uzenetek', 'szerkesztok'].forEach((t) => { $(`#tab-${t}`).hidden = !loaded || t !== tab; });
  $$('[data-tab]').forEach((a) => { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const noFilters = tab === 'alprojektek' || tab === 'szerkesztok' || tab === 'uzenetek';
  $('#filters').hidden = !loaded || noFilters;
  $('#sample-note').hidden = !sample || noFilters;
  if (tab === 'szerkesztok' && loaded) loadEditors();
  if (tab === 'uzenetek' && loaded) openChat();
}
window.addEventListener('hashchange', showTab);
const markDays = () => $$('[data-days]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days)));
$$('[data-days]').forEach((b) => b.addEventListener('click', () => { days = Number(b.dataset.days); markDays(); loadAnalytics(); }));
$('#f-project').addEventListener('change', (e) => { projectFilter = e.target.value; loadAnalytics(); });
$('#f-sample').addEventListener('change', async (e) => { sample = e.target.checked; $('#f-project').disabled = sample; await loadAnalytics(); showTab(); });
$('#refresh').addEventListener('click', async () => { await loadProjects(); if (await loadAnalytics()) toast('Frissítve.'); });


// ───────── üzenetek: szöveges üzenetváltás a szerkesztők és a rendszergazda között ─────────
const chat = { editor: null, summary: null, sig: '', first: true, tick: 0 };
function setBadge(n) {
  const b = $('#chat-badge'); b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n || '');
  if (n) b.setAttribute('aria-label', `${n} olvasatlan üzenet`); else b.removeAttribute('aria-label');
}
async function chatSummary() {
  const r = await rpc('cs_chat_summary', { p_token: session.token });
  if (r.error === 'auth') { toLogin(); return null; }
  if (!r.ok) return null;
  chat.summary = r; setBadge(r.unread);
  if (!isEditor() && tab === 'uzenetek') renderThreads();
  return r;
}
function renderThreads() {
  const list = chat.summary?.threads || [];
  $('#chat-threads').innerHTML = `<h3>Szerkesztők</h3>${list.length ? `<ul class="threads">${list.map((x) => `<li><button type="button" data-ed="${esc(x.id)}"${x.id === chat.editor ? ' aria-current="true"' : ''}${x.disabled ? ' class="off"' : ''}><span class="tn">${esc(x.name)}${x.disabled ? ' (letiltva)' : ''}</span>${x.unread ? `<i class="badge" aria-label="${x.unread} olvasatlan">${x.unread}</i>` : ''}<small class="muted">${x.lastAt ? `${esc(dateTime(x.lastAt))} · ${esc(x.snippet)}` : 'még nincs üzenet'}</small></button></li>`).join('')}</ul>` : '<p class="muted small">Még nincs szerkesztő.</p>'}`;
}
function renderLog(msgs) {
  const log = $('#chat-log'); const nearEnd = chat.first || log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  if (!msgs.length) log.innerHTML = `<p class="empty muted">${isEditor() ? 'Még nincs üzenet. Írd meg kérdésedet a rendszergazdának.' : chat.editor ? 'Még nincs üzenet ezzel a szerkesztővel.' : 'Válassz szerkesztőt a listából.'}</p>`;
  else log.innerHTML = msgs.map((m) => { const mine = isEditor() ? !m.fromAdmin : m.fromAdmin;
    return `<div class="msg${mine ? ' mine' : ''}"><p>${esc(m.body)}</p><time datetime="${esc(m.at)}">${esc(dateTime(m.at))}${mine && m.readAt ? ' · olvasva' : ''}</time></div>`; }).join('');
  if (nearEnd) log.scrollTop = log.scrollHeight;
  chat.first = false;
}
async function loadThread() {
  const form = $('#chat-form'); const canWrite = isEditor() || !!chat.editor;
  form.hidden = !canWrite; $('#chat-clear').hidden = isEditor() || !chat.editor;
  if (!canWrite) { $('#chat-with').textContent = 'Üzenetek'; renderLog([]); return; }
  const visible = tab === 'uzenetek' && !document.hidden;
  const r = await rpc('cs_chat_list', { p_token: session.token, ...(isEditor() ? {} : { p_editor: chat.editor }), p_mark: visible });
  if (r.error === 'auth') return toLogin();
  if (!r.ok) return;
  $('#chat-with').textContent = isEditor() ? 'Üzenet a rendszergazdának' : `Beszélgetés: ${r.editor?.name || ''}`;
  const sig = `${chat.editor}|${r.messages.map((m) => `${m.id}${m.readAt ? 'r' : ''}`).join(',')}`;
  if (sig !== chat.sig) { chat.sig = sig; renderLog(r.messages); }
  if (visible) chatSummary();
}
async function openChat() {
  $('#chat-notice').textContent = isEditor()
    ? 'Csak szöveges üzenet küldhető (legfeljebb 1000 karakter). Ne írj bele bizalmas vagy minősített adatot, jelszót vagy hallgatói adatot: az üzenetek 90 napig tárolódnak, és a rendszergazda e-mailben értesítést kap az új üzenetről (az üzenet szövege nélkül).'
    : 'Csak szöveges üzenet küldhető (legfeljebb 1000 karakter). Az üzenetek 90 napig tárolódnak; az érkezésről e-mail-értesítést kapsz (az üzenet szövege nélkül). A szerkesztők nem küldhetnek bizalmas vagy minősített adatot.';
  chat.first = true; chat.sig = '';
  if (!isEditor()) {
    const r = await chatSummary(); const list = r?.threads || [];
    if (!list.some((x) => x.id === chat.editor)) chat.editor = (list.find((x) => x.unread) || list.find((x) => x.total) || {}).id || null;
    renderThreads();
  }
  await loadThread();
}
$('#chat-threads').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ed]'); if (!b) return;
  chat.editor = b.dataset.ed; chat.first = true; chat.sig = ''; renderThreads(); loadThread();
});
const chatCount = () => { $('#chat-count').textContent = `${$('#chat-text').value.length} / 1000`; };
$('#chat-text').addEventListener('input', chatCount);
$('#chat-text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#chat-form').requestSubmit(); } });
$('#chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const ta = $('#chat-text'); const body = ta.value.trim(); if (!body) return;
  if (!isEditor() && !chat.editor) { toast('Válassz szerkesztőt.', true); return; }
  const btn = $('#chat-send'); btn.disabled = true;
  const r = await call('cs_chat_send', { p_body: body, ...(isEditor() ? {} : { p_editor: chat.editor }) });
  btn.disabled = false;
  if (!r.ok) return;
  ta.value = ''; chatCount(); chat.first = true;
  if (isEditor() && r.notify) fetch('/api/chat-notify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: session.token }), keepalive: true }).catch(() => {});
  await loadThread();
  if (!isEditor()) chatSummary();
});
$('#chat-clear').addEventListener('click', async () => {
  const name = chat.summary?.threads?.find((x) => x.id === chat.editor)?.name || 'a szerkesztővel';
  if (!window.confirm(`Törlöd az összes üzenetet (${name})? Ez nem vonható vissza.`)) return;
  const r = await call('cs_chat_clear', { p_editor: chat.editor }); if (!r.ok) return;
  toast(`${r.deleted} üzenet törölve.`); chat.sig = ''; chat.first = true; await loadThread(); chatSummary();
});
setInterval(() => {
  if (!loaded || document.hidden) return;
  chat.tick += 1;
  if (tab === 'uzenetek') { loadThread(); if (!isEditor() && chat.tick % 2 === 0) chatSummary(); } else if (chat.tick % 3 === 0) chatSummary();
}, 10000);
document.addEventListener('visibilitychange', () => { if (loaded && !document.hidden) { if (tab === 'uzenetek') loadThread(); else chatSummary(); } });

markDays(); showTab();
async function init() {
  if (!(await identify())) { $('#loading').innerHTML = 'A kapcsolat nem elérhető. <button class="btn sm" id="retry" type="button">Újra</button>'; $('#retry').addEventListener('click', init); return; }
  const results = await Promise.all([loadProjects(), loadAnalytics()]);
  if (!results.every(Boolean)) {
    $('#loading').innerHTML = 'Az adatok nem tölthetők be. <button class="btn sm" id="retry" type="button">Újra</button>';
    $('#retry').addEventListener('click', init);
    return;
  }
  loaded = true; $('#loading').hidden = true; showTab(); chatSummary(); maybeAutoTour();
}
if (session?.token) init();
setInterval(() => { if (loaded && tab === 'alprojektek' && !document.hidden) loadProjects(); }, 15000);
