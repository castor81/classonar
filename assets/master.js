import { $, $$, AXES, LETTERS, esc, nf, pctText, dateTime, clock, mountBrand, rpc, store, toast, optionBars } from './common.js';
import { areaChart, lineChart, dataTable, downloadCsv, hideTip } from './charts.js';
import { sampleAnalytics, sampleRun } from './sample.js';

mountBrand();
const session = store.get('cs_master');
if (!session?.token) location.replace('/');

const TABS = ['attekintes', 'alprojektek', 'orak'];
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

$('#hello').textContent = session?.user ? `Üdv, ${session.user}!` : 'Üdv!';
$('#avatar').textContent = (session?.user ?? 'M').slice(0, 1);
$('#today').textContent = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'full' }).format(new Date());
$('#logout').addEventListener('click', async () => { await rpc('cs_logout', { p_token: session.token }); toLogin(); });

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
    <h3>${esc(p.title)}</h3><p class="muted small">Kód: <span class="code">${esc(p.code)}</span> · utolsó óra: ${esc(dateTime(p.lastRun))}</p>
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
  TABS.forEach((t) => { $(`#tab-${t}`).hidden = !loaded || t !== tab; });
  $$('[data-tab]').forEach((a) => { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('#filters').hidden = !loaded || tab === 'alprojektek';
  $('#sample-note').hidden = !sample || tab === 'alprojektek';
}
window.addEventListener('hashchange', showTab);
const markDays = () => $$('[data-days]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days)));
$$('[data-days]').forEach((b) => b.addEventListener('click', () => { days = Number(b.dataset.days); markDays(); loadAnalytics(); }));
$('#f-project').addEventListener('change', (e) => { projectFilter = e.target.value; loadAnalytics(); });
$('#f-sample').addEventListener('change', async (e) => { sample = e.target.checked; $('#f-project').disabled = sample; await loadAnalytics(); showTab(); });
$('#refresh').addEventListener('click', async () => { await loadProjects(); if (await loadAnalytics()) toast('Frissítve.'); });

markDays(); showTab();
async function init() {
  const results = await Promise.all([loadProjects(), loadAnalytics()]);
  if (!results.every(Boolean)) {
    $('#loading').innerHTML = 'Az adatok nem tölthetők be. <button class="btn sm" id="retry" type="button">Újra</button>';
    $('#retry').addEventListener('click', init);
    return;
  }
  loaded = true; $('#loading').hidden = true; showTab();
}
if (session?.token) init();
setInterval(() => { if (loaded && tab === 'alprojektek' && !document.hidden) loadProjects(); }, 15000);
