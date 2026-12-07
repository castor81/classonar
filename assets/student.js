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
let sent = null;        // itt elküldött kvízválasz (a következő ping még késhet)
let missed = null;      // kvíz, amelyre a szerver már nem fogad választ
let loops = [];
let pollSig = '';
let modeSet = false;
let pollSent = null;    // itt elküldött kérdés azonosítója
let rankDraft = null;   // {id, order:[..]}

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
  signals = [{}, {}, {}]; me = null; quizSig = ''; sent = null; missed = null; pollSig = ''; pollSent = null; rankDraft = null; modeSet = false;
  answerMode(false);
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
  if (r.mode && !modeSet) { modeSet = true; setModeUi(r.mode); } else if (!modeSet) { const saved = store.get(`cs_mode_${code}`); if (saved) { modeSet = true; setModeUi(saved); rpc('cs_set_mode', { p_code: code, p_device: device, p_run: run, p_mode: saved }); } }
  $('#who').textContent = `Hallgató ${r.num}`; $('#who').hidden = false;
  const now = Date.now();
  signals = [0, 1, 2].map((i) => (r.signals[i] ? { value: r.signals[i].value, until: now + r.signals[i].left * 1000 } : signals[i].value === 0 && signals[i].until > now ? signals[i] : {}));
  renderSignals(); renderQuiz(); renderPoll();
}

async function refresh() {
  const r = await getState(code);
  if (!r.ok) { if (r.error === 'nocode') closed(); return; }
  const revealedNow = r.quiz?.revealed && !(state?.quiz?.id === r.quiz.id && state.quiz.revealed);
  state = r; syncClock(r.now);
  if (revealedNow) loops[0]?.now(); // a pontszám azonnal frissüljön
  ttl = r.ttl; $('#title').textContent = r.title;
  renderQuiz(); renderPoll();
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

// válaszadó mód: a többi vezérlő eltűnik, amíg a hallgató nem választ, vagy le nem jár az idő
function answerMode(on) {
  if (document.body.classList.contains('answering') === on) return;
  if (on) document.activeElement?.blur(); // a nyitott billentyűzet ne takarja a válaszokat
  document.body.classList.toggle('answering', on);
  window.scrollTo(0, 0);
  if (on) navigator.vibrate?.([40, 60, 40]);
}

function renderQuiz() {
  const box = $('#quiz'); const q = state?.quiz;
  if (!q || $('#main').hidden) { box.hidden = true; quizSig = ''; answerMode(false); return; }
  const mine = me?.answer?.launch === q.id ? me.answer : sent?.launch === q.id ? sent : null;
  const open = q.open && secondsLeft(q.endsAt) > 0 && missed !== q.id;
  const sig = JSON.stringify([q.id, open, q.revealed, mine?.choice, mine?.score, me?.total]);
  if (sig !== quizSig) {
    quizSig = sig;
    let body = '';
    if (mine) {
      body = `<p><strong>A válaszod: ${LETTERS[mine.choice]}.</strong> ${esc(q.options[mine.choice])}</p>`;
    } else if (open) {
      // rövid késleltetés, hogy egy éppen folyamatban lévő koppintás ne számítson válasznak
      body = `<div class="answers">${q.options.map((o, i) => `<button type="button" class="ans a${i}" data-c="${i}" disabled><b>${LETTERS[i]}</b><span>${esc(o)}</span></button>`).join('')}</div>`;
      setTimeout(() => $$('#quiz button[data-c]').forEach((b) => { b.disabled = false; }), 400);
    } else if (!q.revealed) body = '<p class="muted">Lejárt az idő.</p>';
    if (q.revealed) {
      body += `<p class="banner${mine && mine.choice === q.correct ? '' : ' l1'}">${mine && mine.choice === q.correct ? `Helyes! +${mine.score ?? '…'} pont` : `Helyes válasz: ${LETTERS[q.correct]}.`}</p><p class="muted">Összpontszámod: <strong class="num">${me?.total ?? 0}</strong></p>`;
    } else if (mine) body += '<p class="muted">Válasz elküldve – várjuk az eredményt.</p>';
    box.innerHTML = `<div class="row" style="justify-content:space-between"><span class="chip">Kvíz</span><span class="chip num" data-time></span></div><h2>${esc(q.body)}</h2>${body}`;
    box.hidden = false;
  }
  answerMode(open && !mine && me !== null); // újratöltéskor előbb megvárjuk, hogy válaszolt-e már
  box.querySelector('[data-time]').textContent = open ? clock(secondsLeft(q.endsAt)) : 'Lezárva';
}

$('#quiz').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-c]');
  if (!b) return;
  const launch = state.quiz.id; const choice = Number(b.dataset.c);
  $$('#quiz button[data-c]').forEach((x) => { x.disabled = true; });
  const r = await rpc('cs_quiz_answer', { p_code: code, p_device: device, p_run: run, p_launch: launch, p_choice: choice });
  if (r.error === 'closed') return closed();
  if (!r.ok) {
    toast(r.message, true);
    // lezárt vagy már megválaszolt kvíz: vissza a normál nézetbe; hálózati hibánál újra lehet próbálni
    if (r.error === 'late' || r.error === 'dup') { missed = launch; loops[0]?.now(); }
    quizSig = ''; renderQuiz(); return;
  }
  sent = { launch, choice };
  navigator.vibrate?.(15);
  renderQuiz();
  toast('Válasz elküldve.');
});

// terem / távoli jelölés
function setModeUi(m) { $$('#mode button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === m))); }
$('#mode').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-m]'); if (!b) return;
  setModeUi(b.dataset.m); modeSet = true; store.set(`cs_mode_${code}`, b.dataset.m);
  const r = await rpc('cs_set_mode', { p_code: code, p_device: device, p_run: run, p_mode: b.dataset.m });
  if (r.error === 'closed') return closed();
  if (!r.ok) toast(r.message, true);
});
// nagyobb betűméret (az eszközön megjegyzett beállítás)
const big = store.get('cs_bigtext') === true;
document.documentElement.classList.toggle('big', big); $('#bigtext').setAttribute('aria-pressed', String(big));
$('#bigtext').addEventListener('click', () => { const on = !document.documentElement.classList.contains('big'); document.documentElement.classList.toggle('big', on); $('#bigtext').setAttribute('aria-pressed', String(on)); store.set('cs_bigtext', on); });

// ───────── új kérdéstípusok: szófelhő, skála, nyílt szöveg, rangsorolás ─────────
const POLL_NAME = { cloud: 'Szófelhő', scale: 'Skála', open: 'Nyílt kérdés', rank: 'Rangsorolás' };
function renderPoll() {
  const box = $('#poll'); const p = state?.poll;
  if (!p || $('#main').hidden) { box.hidden = true; pollSig = ''; return; }
  const answered = me?.pollAnswer?.launch === p.id || pollSent === p.id;
  const sig = JSON.stringify([p.id, p.open, answered]);
  if (sig === pollSig) return;
  pollSig = sig;
  let body = '';
  if (answered) body = '<p class="banner">Köszönjük, a válaszod megérkezett.</p>' + (p.open ? '<p class="muted">Várjuk a többieket – az eredményt az oktató mutatja meg.</p>' : '');
  else if (!p.open) body = '<p class="muted">Ez a kérdés lezárult.</p>';
  else if (p.kind === 'cloud') {
    body = `<p class="muted small">Legfeljebb 3 szó, egyenként legfeljebb 24 karakter.</p><form class="stack" data-f="cloud"><div class="words">${[0, 1, 2].map((i) => `<input type="text" maxlength="24" autocomplete="off" aria-label="${i + 1}. szó" placeholder="${i + 1}. szó">`).join('')}</div><button class="btn primary big" type="submit">Küldés</button></form>`;
  } else if (p.kind === 'scale') {
    const n = p.config?.max || 5;
    body = `<div class="scale" style="--n:${n}">${Array.from({ length: n }, (_, i) => `<button type="button" data-v="${i + 1}" aria-label="${i + 1}">${i + 1}</button>`).join('')}</div><div class="ends muted small"><span>${esc(p.config?.low || '')}</span><span>${esc(p.config?.high || '')}</span></div>`;
  } else if (p.kind === 'open') {
    body = `<form class="stack" data-f="open"><textarea maxlength="250" placeholder="Írd le röviden – névtelenül jut el az oktatóhoz." aria-label="Válaszod"></textarea><span class="muted small num" data-c>0 / 250</span><button class="btn primary big" type="submit">Küldés</button></form>`;
  } else if (p.kind === 'rank') {
    const items = p.config?.items || [];
    if (rankDraft?.id !== p.id) rankDraft = { id: p.id, order: items.map((_, i) => i) };
    body = `<p class="muted small">Told sorba a legfontosabbtól a legkevésbé fontosig.</p><ol class="rank">${rankDraft.order.map((ix, pos) => `<li><b>${pos + 1}.</b><span>${esc(items[ix])}</span><button type="button" class="btn" data-mv="-1" data-pos="${pos}" aria-label="Feljebb" ${pos === 0 ? 'disabled' : ''}>▲</button><button type="button" class="btn" data-mv="1" data-pos="${pos}" aria-label="Lejjebb" ${pos === items.length - 1 ? 'disabled' : ''}>▼</button></li>`).join('')}</ol><button class="btn primary big" type="button" data-send-rank>Küldés</button>`;
  }
  box.innerHTML = `<div class="row" style="justify-content:space-between"><span class="chip">${POLL_NAME[p.kind] || 'Kérdés'}</span></div><h2>${esc(p.body)}</h2>${body}`;
  box.hidden = false;
}

async function sendPoll(val) {
  const p = state?.poll; if (!p) return;
  const btns = $$('#poll button'); btns.forEach((b) => { b.disabled = true; });
  const r = await rpc('cs_poll_answer', { p_code: code, p_device: device, p_run: run, p_launch: p.id, p_val: val });
  if (r.error === 'closed') return closed();
  if (!r.ok) {
    toast(r.message, true);
    if (r.error === 'late' || r.error === 'dup') pollSent = r.error === 'dup' ? p.id : pollSent;
    pollSig = ''; renderPoll(); loops[0]?.now(); return;
  }
  pollSent = p.id; navigator.vibrate?.(15);
  pollSig = ''; renderPoll(); toast('Válasz elküldve.');
}

$('#poll').addEventListener('click', (e) => {
  const sc = e.target.closest('.scale button[data-v]');
  if (sc) return sendPoll(Number(sc.dataset.v));
  const mv = e.target.closest('button[data-mv]');
  if (mv && rankDraft) {
    const pos = Number(mv.dataset.pos); const to = pos + Number(mv.dataset.mv); const o = rankDraft.order;
    if (to < 0 || to >= o.length) return;
    [o[pos], o[to]] = [o[to], o[pos]];
    pollSig = ''; renderPoll(); return;
  }
  if (e.target.closest('[data-send-rank]') && rankDraft) sendPoll(rankDraft.order);
});
$('#poll').addEventListener('input', (e) => {
  const t = e.target.closest('textarea'); const c = $('#poll [data-c]');
  if (t && c) c.textContent = `${t.value.length} / 250`;
});
$('#poll').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target.dataset.f;
  if (f === 'cloud') {
    const w = $$('#poll input').map((i) => i.value.trim()).filter(Boolean);
    if (!w.length) { toast('Írj be legalább egy szót.', true); return; }
    sendPoll(w);
  } else if (f === 'open') {
    const t = $('#poll textarea').value.trim();
    if (!t) { toast('Írd be a válaszod.', true); return; }
    sendPoll(t);
  }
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
  renderSignals(); renderQuiz(); renderPoll();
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
