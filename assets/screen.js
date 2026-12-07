import { applyPalette } from './palette.js';
import { $, esc, mountBrand, getState, codeFromPath, url, qrSvg, poll, renderAxes, renderBanner, optionBars, pollResultHtml, POLL_KIND, syncClock, secondsLeft, clock } from './common.js';

const light = new URLSearchParams(location.search).get('theme') === 'light';
document.body.className = light ? 'light' : 'dark';
mountBrand(light ? 'light' : 'dark');

const params = new URLSearchParams(location.search);
// bemutató mód: az állapot a /demo oldaltól érkezik, szerverhívás nincs
const demo = params.has('demo') && window.parent !== window;
const code = codeFromPath();
const stage = $('#stage');
const fit = () => {
  const s = Math.min(window.innerWidth / 420, window.innerHeight / 280);
  stage.style.transform = `translate(-50%, -50%) scale(${s})`;
};
window.addEventListener('resize', fit); fit();

// kikapcsoló gomb a jobb felső sarokban; bemutató módban és a szerkesztő előnézetében nincs
if (!demo && !params.has('preview')) {
  const off = $('#off');
  const on = $('#on');
  const hide = (v) => { stage.hidden = v; on.hidden = !v; document.documentElement.classList.toggle('is-off', v); (v ? on : off).focus(); };
  off.hidden = false;
  off.addEventListener('click', () => {
    const framed = window.parent !== window;
    if (framed && params.has('float')) { window.parent.close(); return; } // lebegő ablak
    if (!framed) { window.close(); setTimeout(() => hide(true), 250); return; } // külön lap vagy ablak; ha nem zárható, elrejti
    hide(true); // diára vagy weboldalba ágyazva
  });
  on.addEventListener('click', () => hide(false));
}

const view = (id) => ['msg', 'qr', 'signals', 'question', 'quiz', 'poll'].forEach((v) => { $(`#v-${v}`).hidden = v !== id; });
let state = null;
let failures = 0;

if (demo) {
  $('#top-code').textContent = 'DEMÓ';
  $('#qr').innerHTML = qrSvg(url('/demo'));
  $('#qr-url').textContent = `${location.host}/demo`;
  $('#qr-code').textContent = 'DEMÓ';
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.parent || e.data?.type !== 'cs-demo') return;
    state = e.data.state; syncClock(state.now); render();
  });
  setInterval(tickQuiz, 500);
} else if (/^[A-Z2-9]{6}$/.test(code)) {
  $('#top-code').textContent = code;
  const link = url(`/s/${code}`);
  $('#qr').innerHTML = qrSvg(link);
  $('#qr-url').textContent = `${location.host}/s`;
  $('#qr-code').textContent = code;
  poll(refresh, 2000);
  setInterval(tickQuiz, 500);
} else $('#msg').textContent = 'Hiányzó vagy hibás munkamenet-kód.';

async function refresh() {
  const r = await getState(code);
  if (!r.ok) {
    // rövid hálózati hiba esetén a legutóbbi kép marad
    if (r.error === 'nocode' || ++failures > 4) { state = null; $('#msg').textContent = r.message; view('msg'); }
    return;
  }
  failures = 0; state = r; syncClock(r.now); render();
}

// Prioritás: kvíz → hallgatói kérdés → jelzések (üres teremnél vagy kérésre a QR-kód).
let palKey = ''; let touched = false; let palHtml = '';
function paint(p) {
  const k = JSON.stringify(p ?? null); if (k === palKey) return; palKey = k;
  applyPalette(p); mountBrand(p ? (p.light ? 'light' : 'dark') : (light ? 'light' : 'dark'));
}
// a szerkesztő előnézete: a még nem mentett palettát is megmutatja
if (params.has('preview')) {
  window.addEventListener('message', (e) => { if (e.origin === location.origin && e.source === window.parent && e.data?.type === 'cs-palette') { touched = true; paint(e.data.palette); } });
}
function render() {
  if (!touched) paint(state.palette);
  $('#count').textContent = `${state.connected} fő`;
  if (state.quiz) {
    const q = state.quiz;
    $('#quiz-body').textContent = q.body;
    $('#quiz-opts').innerHTML = optionBars(q);
    $('#quiz-answered').textContent = `${q.answered} válasz`;
    const podium = $('#podium');
    podium.hidden = !q.revealed || !q.top?.length;
    if (!podium.hidden) podium.innerHTML = q.top.map((t, i) => `<div>${['🥇', '🥈', '🥉'][i]} Hallgató ${esc(t.num)}<b class="num">${esc(t.score)} p</b></div>`).join('');
    tickQuiz();
    view('quiz');
  } else if (state.poll) {
    const p = state.poll;
    $('#poll-kind').textContent = POLL_KIND[p.kind] || 'Kérdés';
    $('#poll-n').textContent = `${p.result?.n ?? 0} válasz${p.open ? '' : ' · lezárva'}`;
    $('#poll-body').textContent = p.body;
    const h = pollResultHtml(p); if (h !== palHtml) { palHtml = h; $('#poll-res').innerHTML = h; }
    view('poll');
  } else if (state.question) {
    $('#q-who').textContent = `Hallgató ${state.question.num} kérdezi`;
    $('#q-body').textContent = state.question.body;
    $('#q-body').classList.toggle('long', state.question.body.length > 100);
    $('#q-more').textContent = state.question.more > 0 ? `+${state.question.more} további` : '';
    view('question');
  } else if (state.showQr || !state.connected) {
    view('qr');
  } else {
    renderAxes($('#axes'), state.axes, state.th, state.low);
    renderBanner($('#banner'), state.top, state.low, state.th);
    view('signals');
  }
}

function tickQuiz() {
  const q = state?.quiz;
  if (!q) return;
  const left = secondsLeft(q.endsAt);
  $('#quiz-time').textContent = q.revealed ? 'Megoldás' : q.open && left > 0 ? clock(left) : 'Lejárt az idő';
}
