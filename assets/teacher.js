import { $, esc, LETTERS, mountBrand, rpc, store, codeFromPath, url, qrSvg, toast, poll, renderAxes, renderBanner, optionBars, pollResultHtml, POLL_KIND, syncClock, secondsLeft, clock } from './common.js';
import { bindFloatButton, canFloat } from './float.js';
import { startTour } from './tour.js';
import { mountThemeSwitch } from './common.js';

mountBrand();
const code = codeFromPath();
// a lebegő ablak csak asztali böngészőben érhető el; telefonon a gomb rejtve marad
$('#float').hidden = !canFloat;
bindFloatButton($('#float'), () => code, $('#float-note'));
const key = `cs_teacher_${code}`;
const master = store.get('cs_master');
let token = store.get(key)?.token ?? master?.token ?? null;
let state = null;
let loop = null;
const sigs = {};

// csak akkor írjuk újra a DOM-ot, ha változott (a fókusz megmarad)
function paint(el, html) { if (sigs[el.id] !== html) { sigs[el.id] = html; el.innerHTML = html; } }

function gate(message = '') {
  loop?.stop(); loop = null;
  $('#panel').hidden = true; $('#gate').hidden = false; $('#logout').hidden = true; $('#status').hidden = true; $('#back').hidden = true;
  $('#gate-error').textContent = message;
}

$('#gate-code').textContent = code || '—';
$('#pin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#gate-error').textContent = '';
  const r = await rpc('cs_login', { p_user: code, p_secret: $('#pin').value });
  if (!r.ok || r.role !== 'teacher') { $('#gate-error').textContent = r.message || 'Hibás PIN.'; return; }
  token = r.token; store.set(key, { token });
  $('#pin').value = '';
  open();
});

$('#logout').addEventListener('click', async () => {
  if (store.get(key)) { await rpc('cs_logout', { p_token: token }); store.del(key); }
  token = null; gate();
});

function open() {
  $('#gate').hidden = true;
  $('#open-screen').href = `/screen/${code}`;
  loop?.stop();
  loop = poll(refresh, 2000);
}

async function refresh() {
  const r = await rpc('cs_teacher_state', { p_token: token, p_code: code });
  if (!r.ok) {
    if (r.error === 'auth') {
      const had = store.get(key); store.del(key);
      if (had && master?.token && token !== master.token) { token = master.token; return; }
      return gate(had ? 'A belépés lejárt, add meg újra a PIN-t.' : '');
    }
    if (r.error === 'nocode') return gate(r.message);
    $('#status').hidden = false; $('#status').className = 'chip warn'; $('#status').textContent = 'Nincs kapcsolat';
    return;
  }
  state = r; syncClock(r.now); render();
}

mountThemeSwitch($('#head-tools'));
const TSTEPS = [
  { title: 'Oktatói panel', text: 'Óra közben ezt a nézetet használd telefonon vagy másik képernyőn. Itt látod élőben a hallgatók jelzéseit, kérdéseit és a kvízeredményeket.' },
  { sel: '#axes', title: 'Élő jelzések', text: 'Három tengelyen (tempó, terminológia, módszertan) látod, hányan jeleznek egyik vagy másik irányba. A sáv színe a küszöbátlépést mutatja.' },
  { sel: '#banner', title: 'Javaslat', text: 'Ha egy irány átlépi a küszöböt, a sáv szöveges javaslatot ad (pl. „Lassíts!”).' },
  { sel: '#float', title: 'Vetítés', text: 'A lebegő widget vagy a vászon megnyitásával a hallgatók is látják az összesített képet a vetítőn.' },
  { sel: '#questions', title: 'Hallgatói kérdések', text: 'A névtelen kérdések itt jelennek meg; moderálás esetén te engedélyezed, mi kerüljön a vászonra.' },
  { sel: '#quizzes', title: 'Kvíz indítása', text: 'A kvízkérdéseket innen indíthatod; a hallgatók telefonról válaszolnak, az eredmény élőben látszik.' },
  { sel: '#end-run', title: 'Óra lezárása', text: 'Az óra végén zárd le – ekkor kerül be az elemzésbe (Órák menü).' },
];
const ttb = document.createElement('button'); ttb.type = 'button'; ttb.className = 'btn sm'; ttb.textContent = '? Mentor'; ttb.hidden = true;
ttb.addEventListener('click', () => startTour(TSTEPS, {})); $('#head-tools').prepend(ttb);
let tourOffered = false;
function render() {
  $('#panel').hidden = false; $('#logout').hidden = false; $('#back').hidden = !state.isMaster; ttb.hidden = !state.isMaster;
  if (state.isMaster && !tourOffered) { tourOffered = true; const m = store.get('cs_master'); if (m?.role === 'editor') rpc('cs_me', { p_token: m.token }).then((me) => { if (me.ok && me.prefs?.mentor !== false && !me.prefs?.tours?.includes('teacher')) setTimeout(() => startTour(TSTEPS, { onEnd: () => rpc('cs_prefs_save', { p_token: m.token, p_prefs: { tours: [...new Set([...(me.prefs?.tours || []), 'teacher'])] } }) }), 600); }); }
  $('#title').textContent = state.title;
  const st = $('#status'); st.hidden = false;
  st.className = `chip ${state.run ? 'live' : 'off'}`;
  st.textContent = state.run ? 'Óra folyamatban' : 'Nincs futó óra';
  const md = state.modes; $('#counts').textContent = `${state.connected} csatlakozva · összesen ${state.joined}` + (md && (md.room || md.remote) ? ` · teremben ${md.room}, távol ${md.remote}${md.unset ? `, nincs jelölve ${md.unset}` : ''}` : '');
  renderAxes($('#axes'), state.axes, state.th, state.low);
  renderBanner($('#banner'), state.top, state.low, state.th);
  $('#thresholds').textContent = `Sárga ${state.warn}%, piros ${state.alert}% a csatlakozottakhoz képest, legalább ${state.th?.min ?? 3} csatlakozott hallgatótól; egy jelzés ${state.ttl} mp-ig él.`;
  $('#show-qr').checked = state.showQr;
  $('#end-run').disabled = !state.run;

  // a vásznon: moderáláskor a kivetített, enélkül a legrégebbi várakozó kérdés
  const onScreen = state.moderate ? state.questions.find((x) => x.shown)?.id : state.questions[0]?.id;
  $('#q-badge').textContent = state.questions.length;
  $('#q-mode').textContent = state.moderate ? 'Moderált: a vásznon csak az jelenik meg, amit kivetítesz.' : 'Moderálás nélkül: a legrégebbi kérdés automatikusan a vásznon látszik.';
  paint($('#questions'), (state.questions.length
    ? state.questions.map((x) => `<div class="question${x.id === onScreen ? ' first' : ''}"><div><span class="muted small">Hallgató ${esc(x.num)}${x.id === onScreen ? ' · most a vásznon' : ''}</span><p>${esc(x.body)}</p></div><div class="row end">${state.moderate ? `<button type="button" class="btn sm" data-show="${esc(x.id)}" data-on="${x.shown ? '' : '1'}">${x.shown ? 'Levétel' : 'Kivetítés'}</button>` : ''}<button type="button" class="btn sm primary" data-answer="${esc(x.id)}">Megválaszolva</button></div></div>`).join('')
    : '<p class="muted">Nincs várakozó kérdés.</p>')
    + (state.done?.length ? `<details class="done"><summary>Megválaszolt kérdések (legutóbbi ${state.done.length})</summary>${state.done.map((x) => `<p><span class="chip">megválaszolva</span> <span class="muted small">Hallgató ${esc(x.num)}:</span> ${esc(x.body)}</p>`).join('')}</details>` : ''));

  const q = state.quiz;
  const box = $('#active-quiz');
  const running = !!q && q.open && secondsLeft(q.endsAt) > 0;
  box.hidden = !q;
  if (q) {
    const graded = q.correct !== null;
    paint(box, `<header><h2>${running ? 'Futó kvíz' : 'Lezárt kvíz'}</h2><span><span class="chip">${esc(q.answered)} / ${esc(state.connected)} válasz</span> <span class="chip num" id="quiz-time"></span></span></header><p><strong>${esc(q.body)}</strong></p><div class="opts">${optionBars({ ...q, revealed: true, correct: q.correct })}</div><div class="row">${running ? '<button type="button" class="btn" data-act="close_quiz">Lezárás most</button>' : ''}${graded && !q.revealed ? `<button type="button" class="btn${running ? '' : ' primary'}" data-act="reveal">Megoldás mutatása</button>` : ''}<button type="button" class="btn${q.revealed || (!running && !graded) ? ' primary' : ''}" data-act="next">Tovább</button></div>${graded && !q.revealed ? '<p class="muted small">A helyes válasz (✓) itt látszik, a vásznon csak a megoldás mutatása után.</p>' : ''}${q.revealed && q.top?.length ? `<p>${q.top.map((t, i) => `${i + 1}. Hallgató ${esc(t.num)} – <strong>${esc(t.score)}</strong> p`).join(' · ')}</p>` : ''}`);
    tick();
  } else sigs['active-quiz'] = '';

  const pl = state.poll; const abox = $('#active-poll');
  abox.hidden = !pl;
  if (pl) {
    paint(abox, `<header><h2>${pl.open ? 'Futó kérdés' : 'Lezárt kérdés'} · ${esc(POLL_KIND[pl.kind] || '')}</h2><span class="chip">${esc(pl.result?.n ?? 0)} / ${esc(state.connected)} válasz</span></header><p><strong>${esc(pl.body)}</strong></p>${pollResultHtml(pl, { admin: true })}<div class="row">${pl.open ? '<button type="button" class="btn" data-act="close_poll">Lezárás most</button>' : ''}<button type="button" class="btn${pl.open ? '' : ' primary'}" data-act="close_poll_next">Tovább</button></div>${pl.kind === 'open' && state.moderate ? '<p class="muted small">Moderált munkamenet: a válaszok csak jóváhagyás után látszanak a vásznon.</p>' : ''}`);
  } else sigs['active-poll'] = '';
  const pollRunning = !!pl && pl.open;
  paint($('#polls'), (state.polls || []).length
    ? (pollRunning ? '<p class="muted small">Új kérdés a futó kérdés lezárása után indítható.</p>' : '') + state.polls.map((z, i) => `<div class="quizitem"><div><strong>${i + 1}. ${esc(z.body)}</strong><br><span class="muted small">${esc(POLL_KIND[z.kind])}${z.kind === 'scale' ? ` · 1–${z.config?.max || 5}` : ''}${z.kind === 'rank' ? ` · ${z.config?.items?.length || 0} elem` : ''}${z.used ? ' · már elindítva ezen az órán' : ''}</span></div><button type="button" class="btn sm" data-start-poll="${esc(z.id)}"${running || pollRunning ? ' disabled' : ''}>Indítás</button></div>`).join('')
    : '<p class="muted">Ehhez a munkamenethez még nincs ilyen kérdés. A szerkesztőben vehető fel.</p>');

  paint($('#quizzes'), state.quizzes.length
    ? (running ? '<p class="muted small">Új kérdés a futó kvíz lezárása után indítható.</p>' : '') + state.quizzes.map((z, i) => `<div class="quizitem"><div><strong>${i + 1}. ${esc(z.body)}</strong><br><span class="muted small">${z.options.length} válasz · ${z.duration / 60} perc${z.correct === null ? ' · nincs helyes válasz' : ` · helyes: ${LETTERS[z.correct]}`}${z.used ? ' · már elindítva ezen az órán' : ''}</span></div><button type="button" class="btn sm" data-start="${esc(z.id)}"${running ? ' disabled' : ''}>Indítás</button></div>`).join('')
    : '<p class="muted">Ehhez a munkamenethez még nincs kvízkérdés. A szerkesztőben vehető fel.</p>');
}

function tick() {
  const q = state?.quiz; const el = $('#quiz-time');
  if (!q || !el) return;
  const left = secondsLeft(q.endsAt);
  // lejáratkor a gombok azonnal frissülnek
  if (left <= 0 && q.open) { q.open = false; render(); return; }
  el.textContent = q.revealed ? 'Megoldás látható' : q.open && left > 0 ? clock(left) : 'Lejárt';
}
setInterval(tick, 500);

async function act(action, arg = {}) {
  const r = await rpc('cs_teacher_action', { p_token: token, p_code: code, p_action: action, p_arg: arg });
  if (!r.ok) toast(r.message || 'Nem sikerült.', true);
  await loop?.now();
  return r.ok;
}

$('#panel').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.answer) { b.disabled = true; act('answer_question', { id: Number(b.dataset.answer) }); }
  else if (b.dataset.show) { b.disabled = true; act('show_question', { id: Number(b.dataset.show), on: b.dataset.on === '1' }); }
  else if (b.dataset.start) { b.disabled = true; sigs.quizzes = ''; act('start_quiz', { quiz: b.dataset.start }); }
  else if (b.dataset.startPoll) { b.disabled = true; sigs.polls = ''; act('start_poll', { poll: b.dataset.startPoll }); }
  else if (b.dataset.plWord) { b.disabled = true; act(b.dataset.plWord === 'hide' ? 'poll_hide_word' : 'poll_show_word', { k: b.dataset.k }); }
  else if (b.dataset.plAct) { b.disabled = true; act(b.dataset.plAct, { id: Number(b.dataset.id) }); }
  else if (b.dataset.act === 'close_poll_next') { b.disabled = true; act('next'); }
  else if (b.dataset.act) { b.disabled = true; act(b.dataset.act); }
});
$('#show-qr').addEventListener('change', (e) => act('show_qr', { on: e.target.checked }));
$('#end-run').addEventListener('click', async () => {
  if (!window.confirm('Lezárod az órát? A hallgatói jelzések, kérdések és egyéni válaszok törlődnek, az összesítés megmarad.')) return;
  if (await act('end_run')) toast('Az óra lezárva.');
});
$('#copy-link').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(url(`/s/${code}`)); toast('Link a vágólapon.'); }
  catch { toast(url(`/s/${code}`)); }
});
$('#copy-join').addEventListener('click', async () => {
  const text = `Csatlakozz a CLASSonar visszajelzéshez: ${url(`/s/${code}`)}\nKód: ${code} (névtelen, nem kell regisztráció)`;
  try { await navigator.clipboard.writeText(text); toast('Csatlakozási szöveg a vágólapon.'); }
  catch { toast(text); }
});
$('#toggle-qr').addEventListener('click', (e) => {
  const box = $('#qr-box'); box.hidden = !box.hidden;
  e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
  if (!box.hidden) $('#qr').innerHTML = qrSvg(url(`/s/${code}`));
});

if (!/^[A-Z2-9]{6}$/.test(code)) gate('Hiányzó vagy hibás munkamenet-kód.');
else if (token) open();
else gate();
