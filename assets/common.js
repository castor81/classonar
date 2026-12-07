// CLASSonar – közös modul
export const VERSION = 'v0.11.1 · 2026-12-07';

export const AXES = [
  { name: 'Tempó', neg: 'Túl lassú', pos: 'Túl gyors', negAct: 'Gyorsíts!', posAct: 'Lassíts!' },
  { name: 'Terminológia', neg: 'Túl egyszerű', pos: 'Túl bonyolult', negAct: 'Szakszerűbben!', posAct: 'Egyszerűbben!' },
  { name: 'Módszertan', neg: 'Unalmas', pos: 'Túl nehéz', negAct: 'Váltsunk: élénkíts!', posAct: 'Váltsunk: könnyíts!' },
];

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const nf = (n) => new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 1 }).format(n);
export const pctText = (a, b) => (b > 0 ? `${Math.round((a * 100) / b)}%` : '–');
export const dateTime = (iso) => (iso ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)) : '–');
export const clock = (s) => { const t = Math.max(0, Math.ceil(s)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

export function logo(variant = 'dark') {
  const [a, b, c] = variant === 'dark' ? ['#E4DFCA', '#D9A22E', '#8FA9CF'] : ['#645D45', '#B5850F', '#6C87AC'];
  return `<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false"><rect x="8" y="38" width="22" height="46" rx="11" fill="${a}"/><rect x="39" y="12" width="22" height="72" rx="11" fill="${b}"/><rect x="70" y="28" width="22" height="56" rx="11" fill="${c}"/><circle cx="19" cy="20" r="9" fill="${a}"/><circle cx="81" cy="10" r="8" fill="${c}"/></svg>`;
}
export const wordmark = () => '<span class="wordmark">CLAS<b>S</b><i>onar</i></span>';

export function mountBrand(variant = 'dark') {
  $$('[data-brand]').forEach((el) => { el.innerHTML = `${logo(variant)}${wordmark()}`; el.setAttribute('aria-label', 'CLASSonar'); });
  $$('[data-version]').forEach((el) => { el.textContent = `CLASSonar ${VERSION} · `; const a = document.createElement('a'); a.href = '/adatvedelem'; a.textContent = 'Adatkezelési tájékoztató'; el.append(a); });
}

const NET_ERROR = { ok: false, error: 'net', message: 'Nincs kapcsolat a szerverrel.' };
async function jsonFetch(url, init) {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
    return (await r.json()) ?? NET_ERROR;
  } catch { return NET_ERROR; }
}
export const rpc = (fn, args) => jsonFetch('/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fn, args }) });
export const getState = (code) => jsonFetch(`/api/state?code=${encodeURIComponent(code)}`);

// Böngészőtároló – privát módban vagy tiltott tárolónál memóriában marad.
const mem = new Map();
export const store = {
  get(k) { try { const v = localStorage.getItem(k); return v === null ? mem.get(k) ?? null : JSON.parse(v); } catch { return mem.get(k) ?? null; } },
  set(k, v) { mem.set(k, v); try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* nincs tároló */ } },
  del(k) { mem.delete(k); try { localStorage.removeItem(k); } catch { /* nincs tároló */ } },
};

export function deviceId() {
  let id = store.get('cs_device');
  if (!id) {
    id = [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, '0')).join('');
    store.set('cs_device', id);
  }
  return id;
}

// ───────── téma (sötét / világos) ─────────
export const theme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
export function setTheme(t) {
  document.documentElement.dataset.theme = t === 'light' ? 'light' : 'dark';
  store.set('cs_theme', theme());
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme() === 'light' ? '#e4dfca' : '#262A3D');
  document.dispatchEvent(new CustomEvent('cs-theme', { detail: theme() }));
}
const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/></svg>';
// kapcsoló a megadott helyre; `nav` = oldalsáv-stílus (ikon + felirat), egyébként csúszka
export function mountThemeSwitch(host, { nav = false, onChange } = {}) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'switch'; b.setAttribute('role', 'switch'); b.id = b.id || 'theme-switch';
  b.innerHTML = nav ? `${SUN}<span>Világos téma</span>` : '<span class="knob"></span><span>Világos téma</span>';
  const sync = () => { b.setAttribute('aria-checked', String(theme() === 'light')); b.title = 'Sötét / világos téma'; };
  b.addEventListener('click', () => { setTheme(theme() === 'light' ? 'dark' : 'light'); sync(); onChange?.(theme()); });
  sync(); host.append(b); return b;
}
export const codeFromPath = () => {
  const m = location.pathname.match(/\/(?:s|t|w|screen)\/([A-Za-z0-9]{6})\/?$/);
  return (m ? m[1] : new URLSearchParams(location.search).get('code') || '').toUpperCase();
};
export const url = (path) => `${location.origin}${path}`;

export function qrSvg(text) {
  const q = window.qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

let toastTimer;
export function toast(message, isError = false) {
  let el = $('.toast');
  if (!el) { el = document.createElement('div'); el.setAttribute('role', 'status'); document.body.append(el); }
  el.className = `toast${isError ? ' err' : ''}`;
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

// Ismétlő lekérdezés átfedés nélkül; rejtett lapon is fut (a böngésző ritkíthatja).
export function poll(fn, ms) {
  let timer; let stopped = false;
  const tick = async () => {
    clearTimeout(timer);
    if (stopped) return;
    try { await fn(); } catch (e) { console.error(e); }
    if (!stopped) { clearTimeout(timer); timer = setTimeout(tick, ms); }
  };
  tick();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  return { now: tick, stop() { stopped = true; clearTimeout(timer); } };
}

// Jelzéssávok küszöbjelölőkkel: a struktúra egyszer épül fel, utána csak frissül (így animálható).
// th = { warn, alert, min }; low = a csatlakozottak száma a minimum alatt van.
export function renderAxes(el, axes, th, low = false) {
  const t = th ?? { warn: 30, alert: 50, min: 3 };
  const max = Math.min(100, Math.max(70, t.alert + 10));
  if (el.childElementCount !== 3) {
    const marks = (side) => `<u data-w style="${side}:0"></u><u data-a class="hi" style="${side}:0"></u>`;
    el.innerHTML = AXES.map((a) => `<div class="axis"><div class="axis-head"><span>${esc(a.neg)} <b data-n></b></span><strong>${esc(a.name)}</strong><span><b data-p></b> ${esc(a.pos)}</span></div><div class="dbar" aria-hidden="true"><div><i class="neg"></i>${marks('right')}</div><em></em><div><i class="pos"></i>${marks('left')}</div></div><span class="axis-note" data-note></span></div>`).join('');
  }
  [...el.children].forEach((row, i) => {
    const x = axes?.[i] ?? { neg: 0, pos: 0, negPct: 0, posPct: 0, level: 0, dir: 0 };
    row.className = `axis l${x.level}`;
    row.querySelector('[data-n]').textContent = `${Math.round(x.negPct)}%`;
    row.querySelector('[data-p]').textContent = `${Math.round(x.posPct)}%`;
    row.querySelector('i.neg').style.width = `${Math.min(100, (x.negPct * 100) / max)}%`;
    row.querySelector('i.pos').style.width = `${Math.min(100, (x.posPct * 100) / max)}%`;
    row.querySelectorAll('.dbar > div').forEach((half, side) => {
      const prop = side ? 'left' : 'right';
      half.querySelector('[data-w]').style[prop] = `${(t.warn * 100) / max}%`;
      half.querySelector('[data-a]').style[prop] = `${(t.alert * 100) / max}%`;
    });
    const label = x.dir < 0 ? AXES[i].neg : AXES[i].pos;
    const pct = Math.round(x.dir < 0 ? x.negPct : x.posPct);
    row.querySelector('[data-note]').textContent = low ? `kevés jelző (min. ${t.min} hallgató)`
      : x.level === 2 ? `JELZÉS: ${pct}% – ${label}` : x.level === 1 ? `Figyelem: ${pct}% – ${label}` : 'rendben';
    row.title = `${AXES[i].name}: ${AXES[i].neg} ${x.neg} fő, ${AXES[i].pos} ${x.pos} fő. Küszöbök: ${t.warn}% és ${t.alert}%.`;
  });
}

export function renderBanner(el, top, low = false, th) {
  const set = (cls, text) => { el.className = `banner${cls}`; if (el.textContent !== text) el.textContent = text; };
  if (low) return set(' low', `Gyűjtjük a jelzéseket… (legalább ${th?.min ?? 3} csatlakozott hallgató kell)`);
  if (!top) return set('', '✓ Minden rendben, folytasd!');
  const a = AXES[top.axis];
  return set(` l${top.level}`, `${top.level === 2 ? '⚠' : '●'} ${top.dir < 0 ? a.negAct : a.posAct}`);
}

export const LETTERS = ['A', 'B', 'C', 'D', 'E'];
export function optionBars(quiz) {
  const total = quiz.answered || 0;
  return quiz.options.map((o, i) => {
    const c = quiz.counts?.[i] ?? 0;
    const good = quiz.revealed && quiz.correct === i;
    return `<div class="opt${good ? ' good' : ''}"><i style="width:${total ? (c * 100) / total : 0}%"></i><span><strong>${LETTERS[i]}.</strong> ${esc(o)}${good ? ' ✓' : ''}</span><b>${c} · ${total ? Math.round((c * 100) / total) : 0}%</b></div>`;
  }).join('');
}

// Szerver–kliens órakülönbség: a gyorsítótár miatt a legnagyobb mért érték a legpontosabb.
let skew = null;
export function syncClock(serverNow) { const d = serverNow - Date.now() / 1000; if (skew === null || d > skew || skew - d > 30) skew = d; }
export const secondsLeft = (endsAt) => Math.max(0, endsAt - (Date.now() / 1000 + (skew ?? 0)));

// ───────── új kérdéstípusok eredménye (szófelhő, skála, nyílt szöveg, rangsor) ─────────
export const POLL_KIND = { cloud: 'Szófelhő', scale: 'Skála', open: 'Nyílt kérdés', rank: 'Rangsorolás' };
// admin=true: az oktatói nézet (elrejtett elemek is látszanak, kezelőgombokkal); egyébként a nyilvános kép
export function pollResultHtml(poll, { admin = false } = {}) {
  const r = poll?.result; if (!r) return '';
  const n = r.n ?? 0;
  if (poll.kind === 'cloud') {
    const ws = r.words || [];
    if (!ws.length) return '<p class="muted pl-empty">Még nincs beérkezett szó.</p>';
    const top = Math.max(...ws.filter((w) => !w.hidden).map((w) => w.n), 1);
    return `<div class="pl-cloud">${ws.map((w, i) => {
      const size = 0.8 + (1.9 * w.n) / top;
      const hue = i % 5;
      if (w.hidden) return `<button type="button" class="pl-word hid" data-pl-word="show" data-k="${esc(w.k)}" title="Visszaállítás">${esc(w.w)}</button>`;
      return admin
        ? `<button type="button" class="pl-word c${hue}" style="font-size:${size.toFixed(2)}em" data-pl-word="hide" data-k="${esc(w.k)}" title="Elrejtés (${w.n}×)">${esc(w.w)}</button>`
        : `<span class="pl-word c${hue}" style="font-size:${size.toFixed(2)}em">${esc(w.w)}</span>`;
    }).join(' ')}</div>`;
  }
  if (poll.kind === 'scale') {
    const c = r.counts || []; const mx = Math.max(...c, 1);
    return `<div class="pl-scale">${c.map((v, i) => `<div class="pl-col"><span class="num">${v}</span><i style="height:${Math.round((v * 100) / mx)}%"></i><b>${i + 1}</b></div>`).join('')}</div><p class="pl-meta">${n ? `Átlag: <strong class="num">${esc(String(r.avg).replace('.', ','))}</strong> · ${n} válasz` : 'Még nincs válasz.'}</p>`;
  }
  if (poll.kind === 'open') {
    const items = r.items || [];
    const head = admin && r.pending ? `<p class="pl-meta"><strong>${r.pending}</strong> jóváhagyásra vár <button type="button" class="btn sm" data-pl-act="poll_show_all">Mind megjelenítése</button></p>` : '';
    if (!items.length) return `${head}<p class="muted pl-empty">${n ? 'A beérkezett válaszok jóváhagyásra várnak.' : 'Még nincs válasz.'}</p>`;
    return `${head}<ul class="pl-open">${items.map((x) => `<li class="${x.hidden ? 'hid' : ''}"><span>${esc(x.t)}</span>${admin ? `<button type="button" class="btn sm" data-pl-act="${x.hidden ? 'poll_show' : 'poll_hide'}" data-id="${esc(x.id)}">${x.hidden ? 'Jóváhagyás' : 'Elrejtés'}</button>` : ''}</li>`).join('')}</ul>`;
  }
  if (poll.kind === 'rank') {
    const items = poll.config?.items || []; const avg = r.avg || [];
    if (!n) return '<p class="muted pl-empty">Még nincs válasz.</p>';
    const order = items.map((t, i) => ({ t, a: Number(avg[i]) })).sort((x, y) => x.a - y.a);
    const m = items.length;
    return `<ol class="pl-rank">${order.map((o, i) => `<li><span class="pl-pos">${i + 1}.</span><span class="pl-name">${esc(o.t)}</span><span class="pl-bar"><i style="width:${Math.round(((m + 1 - o.a) * 100) / m)}%"></i></span><span class="num pl-avg">${esc(o.a.toFixed(1).replace('.', ','))}</span></li>`).join('')}</ol><p class="pl-meta">Átlagos helyezés (1 = legfontosabb) · ${n} válasz</p>`;
  }
  return '';
}
