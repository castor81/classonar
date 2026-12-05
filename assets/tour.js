// CLASSonar – mentor (lépésről lépésre vezetett bemutató): a kiemelt elem körül a képernyő elsötétül
import { $, esc } from './common.js';

let live = null;
export const tourActive = () => !!live;

export function startTour(steps, { onEnd, startAt = 0 } = {}) {
  stopTour(false);
  const list = steps.filter((s) => !s.sel || document.querySelector(s.sel));
  if (!list.length) { onEnd?.('empty'); return; }
  const block = document.createElement('div'); block.className = 'tour-block';
  const spot = document.createElement('div'); spot.className = 'tour-spot'; spot.setAttribute('aria-hidden', 'true');
  const tip = document.createElement('div'); tip.className = 'tour-tip'; tip.setAttribute('role', 'dialog'); tip.setAttribute('aria-live', 'polite');
  document.body.append(block, spot, tip);
  let i = Math.min(Math.max(startAt, 0), list.length - 1);
  const restoreFocus = document.activeElement;

  const place = () => {
    const s = list[i]; const el = s.sel ? document.querySelector(s.sel) : null;
    const vw = innerWidth; const vh = innerHeight; const pad = 8;
    let r = { left: vw / 2 - 1, top: vh / 2 - 1, width: 2, height: 2 };
    if (el) { const b = el.getBoundingClientRect(); r = { left: b.left, top: b.top, width: b.width, height: b.height }; }
    const maxH = vh - 16; if (r.height > maxH) r.height = maxH;
    spot.style.cssText = `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px;${el ? '' : 'visibility:hidden'}`;
    const tw = tip.offsetWidth; const th = tip.offsetHeight; const gap = 16;
    let x; let y;
    if (!el) { x = (vw - tw) / 2; y = (vh - th) / 2; } else if (r.top + r.height + gap + th < vh - 8) { x = r.left; y = r.top + r.height + pad + gap; } else if (r.top - gap - th > 8) { x = r.left; y = r.top - pad - gap - th; } else if (r.left + r.width + gap + tw < vw - 8) { x = r.left + r.width + pad + gap; y = Math.max(8, r.top); } else if (r.left - gap - tw > 8) { x = r.left - pad - gap - tw; y = Math.max(8, r.top); } else { x = (vw - tw) / 2; y = vh - th - 12; }
    tip.style.left = `${Math.min(Math.max(8, x), vw - tw - 8)}px`; tip.style.top = `${Math.min(Math.max(8, y), vh - th - 8)}px`;
  };
  const show = async () => {
    const s = list[i];
    await s.before?.();
    const el = s.sel ? document.querySelector(s.sel) : null;
    el?.scrollIntoView({ block: 'center', behavior: 'instant' in document.documentElement ? 'instant' : 'auto' });
    tip.innerHTML = `<h3>${esc(s.title)}</h3><p>${esc(s.text)}</p><div class="tour-meta"><span class="tour-count">${i + 1} / ${list.length}</span><div class="tour-btns">
      <button type="button" class="skip" data-t="end">Kihagyás</button>${i ? '<button type="button" data-t="prev">Előző</button>' : ''}<button type="button" class="primary" data-t="next">${i === list.length - 1 ? 'Kész' : 'Következő'}</button></div></div>`;
    place(); tip.querySelector('[data-t="next"]').focus({ preventScroll: true });
  };
  const next = () => { if (i >= list.length - 1) end('done'); else { i += 1; show(); } };
  const prev = () => { if (i > 0) { i -= 1; show(); } };
  const end = (why) => { stopTour(false); restoreFocus?.focus?.({ preventScroll: true }); onEnd?.(why); };
  tip.addEventListener('click', (e) => { const t = e.target.closest('[data-t]')?.dataset.t; if (t === 'next') next(); else if (t === 'prev') prev(); else if (t === 'end') end('skip'); });
  const key = (e) => { if (e.key === 'Escape') end('skip'); else if (e.key === 'ArrowRight' || e.key === 'Enter' && !e.target.closest('button')) { e.preventDefault(); next(); } else if (e.key === 'ArrowLeft') prev(); else if (e.key === 'Tab') { const f = [...tip.querySelectorAll('button')]; const k = f.indexOf(document.activeElement); e.preventDefault(); (f[(k + (e.shiftKey ? -1 : 1) + f.length) % f.length] || f[0]).focus(); } };
  const re = () => place();
  document.addEventListener('keydown', key, true); addEventListener('resize', re); addEventListener('scroll', re, true);
  live = { block, spot, tip, key, re };
  show();
}

export function stopTour() {
  if (!live) return;
  document.removeEventListener('keydown', live.key, true); removeEventListener('resize', live.re); removeEventListener('scroll', live.re, true);
  live.block.remove(); live.spot.remove(); live.tip.remove(); live = null;
}

// állapot: a szerkesztő beállításai a szerveren (cs_me → prefs), a vendég/master csak helyben
export const tourButton = (host, onClick) => {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'btn sm'; b.id = 'tour-btn'; b.textContent = '? Mentor'; b.title = 'Lépésenkénti bemutató'; b.addEventListener('click', onClick); host.append(b); return b;
};
