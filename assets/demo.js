// Bemutató: minden a böngészőben fut, virtuális hallgatókkal; adatbázist nem érint.
import { $, $$, AXES, LETTERS, esc, clock, mountBrand, toast, renderAxes, renderBanner, optionBars } from './common.js';
import { SAMPLE_QUIZZES } from './samples.js';

mountBrand();
const TH = { warn: 30, alert: 50, min: 3, hyst: 10 };
// a célarányok sorrendje: tempó −/+, terminológia −/+, módszertan −/+
const SCENARIOS = [
  { name: 'Mind jó', share: [.03, .05, .02, .04, .04, .02] },
  { name: 'Tempó: 35% túl gyors', share: [.02, .35, .02, .05, .04, .02] },
  { name: 'Tempó: 55% túl gyors', share: [.02, .55, .02, .08, .04, .03] },
  { name: 'Terminológia: 40% bonyolult', share: [.03, .08, .02, .40, .05, .04] },
  { name: 'Módszer: 60% unalmas', share: [.05, .04, .03, .03, .60, .02] },
];
let students = 20;
let scenario = 0;
const share = [...SCENARIOS[0].share];
const mine = [0, 0, 0];
const levels = [0, 0, 0, 0, 0, 0];
let showQr = false;
let quiz = null;
let questions = [{ id: 1, num: 7, body: 'Elmondaná még egyszer egy példán keresztül?', shown: false }];
let nextId = 2;
let state = null;

const now = () => Date.now() / 1000;

// ugyanaz a küszöblogika, mint a szerveren (minimumlétszám, hiszterézis)
function compute() {
  const connected = students + (mine.some((v) => v !== 0) ? 1 : 0);
  const low = connected < TH.min;
  let top = null; let topPct = 0;
  const axes = [0, 1, 2].map((a) => {
    const out = { level: 0, dir: 0 }; let best = 0;
    [-1, 1].forEach((d, k) => {
      const i = a * 2 + k;
      const count = Math.min(connected, Math.round(students * share[i]) + (mine[a] === d ? 1 : 0));
      const pct = connected ? Math.round((count * 1000) / connected) / 10 : 0;
      const raw = low ? 0 : pct >= TH.alert ? 2 : pct >= TH.warn ? 1 : 0;
      let level = raw;
      if (levels[i] > raw && count > 0 && !low) {
        if (levels[i] === 2 && pct >= TH.alert - TH.hyst) level = 2;
        else if (pct >= TH.warn - TH.hyst) level = Math.max(raw, 1);
      }
      levels[i] = level;
      out[d < 0 ? 'neg' : 'pos'] = count; out[d < 0 ? 'negPct' : 'posPct'] = pct;
      if (level > out.level || (level === out.level && pct > best)) { out.level = level; out.dir = d; best = pct; }
    });
    if (out.level && (!top || out.level > top.level || (out.level === top.level && best > topPct))) { top = { axis: a, dir: out.dir, level: out.level }; topPct = best; }
    return out;
  });
  return { connected, low, axes, top };
}

function quizState(connected) {
  if (!quiz) return null;
  const open = !quiz.revealed && now() < quiz.endsAt;
  // a virtuális hallgatók kb. 15 másodperc alatt válaszolnak
  if (open) {
    const goal = Math.min(connected, Math.floor(connected * Math.min(.92, (now() - quiz.started) / 15)));
    while (quiz.votes.length < goal) {
      const right = quiz.correct !== null && Math.random() < .55;
      let c = Math.floor(Math.random() * quiz.options.length);
      if (right) c = quiz.correct;
      else if (quiz.correct !== null) while (c === quiz.correct) c = Math.floor(Math.random() * quiz.options.length);
      const speed = Math.min(1, (now() - quiz.started) / quiz.duration);
      quiz.votes.push({ c, num: quiz.votes.length + 1, score: c === quiz.correct ? Math.round(1000 * (1 - .5 * speed)) : 0 });
    }
  }
  const counts = quiz.options.map((_, i) => quiz.votes.filter((v) => v.c === i).length);
  const top = quiz.revealed ? quiz.votes.filter((v) => v.score).sort((a, b) => b.score - a.score || a.num - b.num).slice(0, 3) : null;
  return { id: quiz.id, body: quiz.body, options: quiz.options, duration: quiz.duration, endsAt: quiz.endsAt, open, revealed: quiz.revealed, counts, answered: quiz.votes.length, correct: quiz.revealed ? quiz.correct : null, top };
}

function tick() {
  const target = SCENARIOS[scenario].share;
  share.forEach((v, i) => { share[i] = v + (target[i] - v) * .35; });
  const c = compute();
  const q = quizState(c.connected);
  const shown = questions.find((x) => x.shown);
  state = { ok: true, now: now(), ...c, th: TH, showQr, quiz: q, question: shown ? { num: shown.num, body: shown.body, more: 0 } : null };
  $('#screen').contentWindow?.postMessage({ type: 'cs-demo', state }, location.origin);
  renderPanel(c, q);
}

const sigs = {};
function paint(el, html) { if (sigs[el.id] !== html) { sigs[el.id] = html; el.innerHTML = html; } }

function renderPanel(c, q) {
  renderAxes($('#axes'), c.axes, TH, c.low);
  renderBanner($('#banner'), c.top, c.low, TH);
  $('#counts').textContent = `${c.connected} csatlakozva`;
  paint($('#questions'), questions.length ? questions.map((x) => `<div class="question${x.shown ? ' first' : ''}"><div><span class="muted small">Hallgató ${x.num}${x.shown ? ' · most a vásznon' : ''}</span><p>${esc(x.body)}</p></div><div class="row end"><button type="button" class="btn sm" data-show="${x.id}">${x.shown ? 'Levétel' : 'Kivetítés'}</button><button type="button" class="btn sm primary" data-done="${x.id}">Megválaszolva</button></div></div>`).join('') : '<p class="muted">Nincs várakozó kérdés.</p>');
  const box = $('#active-quiz');
  box.hidden = !q;
  if (q) {
    const graded = quiz.correct !== null;
    paint(box, `<p><strong>${esc(q.body)}</strong> <span class="chip">${q.answered} válasz</span> <span class="chip num" id="quiz-time"></span></p><div class="opts">${optionBars({ ...q, revealed: true, correct: quiz.correct })}</div><div class="row">${q.open ? '<button type="button" class="btn" data-act="close">Lezárás most</button>' : ''}${graded && !q.revealed ? '<button type="button" class="btn" data-act="reveal">Megoldás mutatása</button>' : ''}<button type="button" class="btn primary" data-act="next">Tovább</button></div>`);
    $('#quiz-time').textContent = q.revealed ? 'Megoldás látható' : q.open ? clock(q.endsAt - now()) : 'Lejárt';
  } else sigs['active-quiz'] = '';
  $$('[data-start]').forEach((b) => { b.disabled = !!q?.open; });
}

$('#students').addEventListener('input', (e) => { students = Number(e.target.value); $('#students-n').textContent = students; tick(); });
$('#scenarios').innerHTML = SCENARIOS.map((s, i) => `<button type="button" class="btn sm" data-sc="${i}" aria-pressed="${i === 0}">${esc(s.name)}</button>`).join('');
$('#mine').innerHTML = AXES.map((a, i) => `<div class="seg" role="group" aria-label="${esc(a.name)}"><button type="button" data-m="${i}" data-v="-1" aria-pressed="false">${esc(a.neg)}</button><button type="button" data-m="${i}" data-v="0" aria-pressed="true">Jó</button><button type="button" data-m="${i}" data-v="1" aria-pressed="false">${esc(a.pos)}</button></div>`).join('');
$('#quizzes').innerHTML = SAMPLE_QUIZZES.map((z, i) => `<div class="quizitem"><div><strong>${i + 1}. ${esc(z.body)}</strong><br><span class="muted small">${z.duration / 60} perc${z.correct === null ? ' · szavazás, nincs helyes válasz' : ` · helyes: ${LETTERS[z.correct]}`}</span></div><button type="button" class="btn sm" data-start="${i}">Indítás</button></div>`).join('');

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.sc !== undefined) { scenario = Number(d.sc); $$('[data-sc]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }
  else if (d.m !== undefined) { mine[d.m] = Number(d.v); $$(`[data-m="${d.m}"]`).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }
  else if (d.start !== undefined) { const z = SAMPLE_QUIZZES[d.start]; quiz = { ...z, id: `demo-${now()}`, started: now(), endsAt: now() + z.duration, revealed: false, votes: [] }; }
  else if (d.act === 'close' && quiz) quiz.endsAt = now();
  else if (d.act === 'reveal' && quiz) { quiz.endsAt = Math.min(quiz.endsAt, now()); quiz.revealed = true; }
  else if (d.act === 'next') quiz = null;
  else if (d.show) questions = questions.map((x) => ({ ...x, shown: String(x.id) === d.show ? !x.shown : false }));
  else if (d.done) questions = questions.filter((x) => String(x.id) !== d.done);
  else return;
  tick();
});
$('#show-qr').addEventListener('change', (e) => { showQr = e.target.checked; tick(); });
$('#q-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const body = $('#q').value.trim();
  if (!body) return;
  questions.push({ id: nextId, num: 1 + Math.floor(Math.random() * Math.max(1, students)), body, shown: false });
  nextId += 1; $('#q').value = '';
  toast('A kérdés az oktatói sorba került; a vásznon csak kivetítés után látszik.');
});
$('#theme').addEventListener('change', (e) => { $('#screen').src = `/screen/DEMO22?demo=1${e.target.checked ? '&theme=light' : ''}`; });

const fit = () => {
  const box = $('#screenbox'); const s = box.clientWidth / 420;
  $('#screen').style.transform = `scale(${s})`; box.style.height = `${280 * s}px`;
};
window.addEventListener('resize', fit); fit();
$('#screen').addEventListener('load', tick);
tick();
setInterval(tick, 700);
