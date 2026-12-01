import { $, $$, AXES, LETTERS, esc, clock, mountBrand, rpc, getState, store, deviceId, codeFromPath, toast, poll, syncClock, secondsLeft } from './common.js';

mountBrand();
const code = codeFromPath();
const device = deviceId();
const key = `cs_run_${code}`;
let run = store.get(key);
let ttl = 120;
let me = null;          // legutóbbi személyes válasz a szervertől
let state = null;       // nyilvános állapot
let signals = [{}, {}, {}]; // {value, until}
let cooldownUntil = 0;
let quizSig = '';
let loops = [];

const show = (id) => ['join', 'closed', 'main'].forEach((s) => { $(`#${s}`).hidden = s !== id; });

$('#join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const c = $('#join-code').value.trim().toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(c)) { $('#join-error').textContent = 'A kód 6 karakter.'; return; }
  location.assign(`/s/${c}`);
});
$('#rejoin').addEventListener('click', () => join());

function closed() {
  loops.forEach((l) => l.stop()); loops = [];
  signals = [{}, {}, {}]; me = null; quizSig = '';
  $('#who').hidden = true;
  show('closed');
}

async function join() {
  const r = await rpc('cs_join', { p_code: code, p_device: device });
  if (!r.ok) {
    if (r.error === 'net' || r.error === 'server') { toast(r.message, true); setTimeout(join, 3000); return; }
    $('#join-error').textContent = r.message;
    show('join');
    return;
  }
  run = r.run; ttl = r.ttl; store.set(key, run);
  start(r);
}

function start({ num, title }) {
  if (num) { $('#who').textContent = `Hallgató ${num}`; $('#who').hidden = false; }
  if (title) $('#title').textContent = title;
  $('#ttl-text').textContent = ttl;
  show('main');
  renderSignals();
  loops.forEach((l) => l.stop());
  loops = [poll(ping, 6000), poll(refresh, 3000)];
}

async function ping() {
  const r = await rpc('cs_ping', { p_code: code, p_device: device, p_run: run });
  $('#offline').hidden = r.error !== 'net' && r.error !== 'server';
  if (r.error === 'closed') return closed();
  if (!r.ok) return;
  me = r;
  $('#who').textContent = `Hallgató ${r.num}`; $('#who').hidden = false;
  const now = Date.now();
  signals = [0, 1, 2].map((i) => (r.signals[i] ? { value: r.signals[i].value, until: now + r.signals[i].left * 1000 } : signals[i].value === 0 && signals[i].until > now ? signals[i] : {}));
  renderSignals(); renderQuiz();
}

async function refresh() {
  const r = await getState(code);
  if (!r.ok) { if (r.error === 'nocode') closed(); return; }
  const revealedNow = r.quiz?.revealed && !(state?.quiz?.id === r.quiz.id && state.quiz.revealed);
  state = r; syncClock(r.now);
  if (revealedNow) loops[0]?.now(); // a pontszám azonnal frissüljön
  ttl = r.ttl; $('#title').textContent = r.title;
  renderQuiz();
}

function renderSignals() {
  const box = $('#signals');
  if (!box.childElementCount) {
    box.innerHTML = AXES.map((a, i) => `<div class="sig"><div class="sig-head"><h3 id="ax${i}">${esc(a.name)}</h3><span class="muted small num" data-left></span></div><div class="seg" role="group" aria-labelledby="ax${i}"><button type="button" data-a="${i}" data-v="-1">${esc(a.neg)}</button><button type="button" data-a="${i}" data-v="0">Jó</button><button type="button" data-a="${i}" data-v="1">${esc(a.pos)}</button></div><div class="ttl" aria-hidden="true"><i></i></div></div>`).join('');
    box.addEventListener('click', onSignal);
  }
  const now = Date.now();
  [...box.children].forEach((row, i) => {
    const s = signals[i]; const left = s.until ? (s.until - now) / 1000 : 0;
    const active = left > 0;
    $$('button', row).forEach((b) => b.setAttribute('aria-pressed', String(active && Number(b.dataset.v) === s.value)));
    row.querySelector('[data-left]').textContent = active && s.value !== 0 ? `még ${Math.ceil(left)} mp` : '';
    row.querySelector('.ttl i').style.width = active && s.value !== 0 ? `${Math.min(100, (left * 100) / ttl)}%` : '0';
  });
}

async function onSignal(e) {
  const b = e.target.closest('button[data-a]');
  if (!b) return;
  const axis = Number(b.dataset.a); const value = Number(b.dataset.v);
  const before = signals[axis];
  signals[axis] = { value, until: Date.now() + ttl * 1000 };
  renderSignals();
  const r = await rpc('cs_signal', { p_code: code, p_device: device, p_run: run, p_axis: axis, p_value: value });
  if (r.error === 'closed') return closed();
  if (!r.ok) { signals[axis] = before; renderSignals(); toast(r.message, true); return; }
  navigator.vibrate?.(15);
}

function renderQuiz() {
  const box = $('#quiz'); const q = state?.quiz;
  if (!q) { box.hidden = true; quizSig = ''; return; }
  const mine = me?.answer?.launch === q.id ? me.answer : null;
  const open = q.open && secondsLeft(q.endsAt) > 0;
  const sig = JSON.stringify([q.id, open, q.revealed, mine?.choice, mine?.score, me?.total]);
  if (sig !== quizSig) {
    const first = !quizSig.startsWith(`["${q.id}"`);
    quizSig = sig;
    let body = '';
    if (mine) {
      body = `<p><strong>A válaszod: ${LETTERS[mine.choice]}.</strong> ${esc(q.options[mine.choice])}</p>`;
    } else if (open) {
      body = `<div class="stack answers">${q.options.map((o, i) => `<button type="button" class="btn big" data-c="${i}"><strong>${LETTERS[i]}.</strong> ${esc(o)}</button>`).join('')}</div>`;
    } else if (!q.revealed) body = '<p class="muted">Lejárt az idő.</p>';
    if (q.revealed) {
      body += `<p class="banner${mine && mine.choice === q.correct ? '' : ' l1'}">${mine && mine.choice === q.correct ? `Helyes! +${mine.score ?? '…'} pont` : `Helyes válasz: ${LETTERS[q.correct]}.`}</p><p class="muted">Összpontszámod: <strong class="num">${me?.total ?? 0}</strong></p>`;
    } else if (mine) body += '<p class="muted">Válasz elküldve – várjuk az eredményt.</p>';
    box.innerHTML = `<div class="row" style="justify-content:space-between"><span class="chip">Kvíz</span><span class="chip num" data-time></span></div><h2>${esc(q.body)}</h2>${body}`;
    box.hidden = false;
    if (first) { box.scrollIntoView({ behavior: 'smooth', block: 'start' }); navigator.vibrate?.([40, 60, 40]); }
  }
  box.querySelector('[data-time]').textContent = open ? clock(secondsLeft(q.endsAt)) : 'Lezárva';
}

$('#quiz').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-c]');
  if (!b) return;
  const launch = state.quiz.id; const choice = Number(b.dataset.c);
  $$('#quiz button[data-c]').forEach((x) => { x.disabled = true; });
  const r = await rpc('cs_quiz_answer', { p_code: code, p_device: device, p_run: run, p_launch: launch, p_choice: choice });
  if (r.error === 'closed') return closed();
  if (!r.ok) { toast(r.message, true); quizSig = ''; renderQuiz(); return; }
  me = { ...(me ?? { total: 0 }), answer: { launch, choice } };
  renderQuiz();
});

$('#q').addEventListener('input', () => { $('#q-count').textContent = `${$('#q').value.length} / 200`; });
$('#q-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#q').value.trim();
  if (!text) return;
  $('#q-send').disabled = true;
  const r = await rpc('cs_question', { p_code: code, p_device: device, p_run: run, p_body: text });
  if (r.error === 'closed') return closed();
  if (!r.ok) { toast(r.message, true); $('#q-send').disabled = false; return; }
  $('#q').value = ''; $('#q-count').textContent = '0 / 200';
  cooldownUntil = Date.now() + 15000;
  toast('Kérdés elküldve.');
});

setInterval(() => {
  if ($('#main').hidden) return;
  renderSignals(); renderQuiz();
  const wait = Math.ceil((cooldownUntil - Date.now()) / 1000);
  if (cooldownUntil) {
    $('#q-send').disabled = wait > 0;
    $('#q-send').textContent = wait > 0 ? `Várj ${wait} mp` : 'Kérdés küldése';
    if (wait <= 0) cooldownUntil = 0;
  }
}, 1000);

// Indulás: kód nélkül kódbekérő; korábbi óránál először ellenőrzünk, hogy lezárás után ne nyisson újat magától.
(async () => {
  if (!/^[A-Z2-9]{6}$/.test(code)) { show('join'); return; }
  if (run) {
    const r = await rpc('cs_ping', { p_code: code, p_device: device, p_run: run });
    if (r.ok) { me = r; start({ num: r.num }); return; }
    if (r.error === 'closed') {
      const s = await getState(code);
      // ha közben új óra indult, automatikusan abba lépünk be
      if (s.ok && s.run && s.run !== run) return join();
      if (s.ok) return closed();
    }
  }
  join();
})();
