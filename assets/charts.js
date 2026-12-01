// Egyszerű, függőség nélküli SVG-diagramok: vékony jelek, halk rács, egérrel és billentyűzettel olvasható értékek.
import { esc, nf } from './common.js';

let tip;
function showTip(html, x, y) {
  if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; document.body.append(tip); }
  tip.innerHTML = html; tip.hidden = false;
  const w = tip.offsetWidth; const h = tip.offsetHeight;
  tip.style.left = `${Math.max(6, Math.min(window.innerWidth - w - 6, x + 12))}px`;
  tip.style.top = `${Math.max(6, y - h - 12)}px`;
}
export const hideTip = () => { if (tip) tip.hidden = true; };
window.addEventListener('scroll', hideTip, { passive: true });

function niceMax(v) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 4, 5, 10].map((m) => m * p).find((m) => m >= v);
}

const observers = new WeakMap();
function responsive(el, draw) {
  observers.get(el)?.disconnect();
  let width = 0;
  const ro = new ResizeObserver(() => { const w = Math.round(el.clientWidth); if (w && w !== width) { width = w; draw(w); } });
  observers.set(el, ro); ro.observe(el);
}

const frame = (w, h, m, max, unit) => [0, .25, .5, .75, 1].map((f) => {
  const y = m.t + (h - m.t - m.b) * (1 - f);
  return `<line x1="${m.l}" x2="${w - m.r}" y1="${y}" y2="${y}" class="${f ? 'grid' : 'base'}"/>${f === 0 || f === .5 || f === 1 ? `<text x="${m.l - 6}" y="${y + 4}" text-anchor="end">${nf(max * f)}${unit}</text>` : ''}`;
}).join('');

function xTicks(labels, x, h, w) {
  const step = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(w / 70))));
  return labels.map((l, i) => ((labels.length - 1 - i) % step === 0 ? `<text x="${x(i)}" y="${h - 6}" text-anchor="middle">${esc(l)}</text>` : '')).join('');
}

// Monoton köbös simítás (Fritsch–Carlson): a görbe nem lő túl a mért értékeken, nulla alá sem.
function smoothPath(pts) {
  const n = pts.length;
  if (n < 2) return n ? `M${pts[0][0]} ${pts[0][1]}` : '';
  const dx = []; const m = []; const t = [];
  for (let i = 0; i < n - 1; i += 1) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i]; }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i += 1) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i += 1) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i]; const b = t[i + 1] / m[i]; const h = Math.hypot(a, b);
    if (h > 3) { t[i] = (3 * a * m[i]) / h; t[i + 1] = (3 * b * m[i]) / h; }
  }
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < n - 1; i += 1) {
    const k = dx[i] / 3;
    d += `C${pts[i][0] + k} ${pts[i][1] + t[i] * k} ${pts[i + 1][0] - k} ${pts[i + 1][1] - t[i + 1] * k} ${pts[i + 1][0]} ${pts[i + 1][1]}`;
  }
  return d;
}

// Egy adatsoros területdiagram: sima vonal, átmenetes kitöltés, függőleges segédvonalak, szálkereszt.
export function areaChart(el, { labels, values, name, color = 'var(--chart)', height = 260 }) {
  responsive(el, (w) => {
    const m = { l: 40, r: 18, t: 12, b: 24 };
    const max = niceMax(Math.max(0, ...values));
    const n = labels.length;
    const x = (i) => (n > 1 ? m.l + ((w - m.l - m.r) * i) / (n - 1) : (w + m.l - m.r) / 2);
    const y = (v) => m.t + (height - m.t - m.b) * (1 - v / max);
    const pts = values.map((v, i) => [x(i), y(v)]);
    const line = smoothPath(pts);
    const gid = `g-${el.id}`;
    const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(w / 70))));
    const vgrid = labels.map((_, i) => ((n - 1 - i) % step === 0 ? `<line class="vgrid" x1="${x(i)}" x2="${x(i)}" y1="${m.t}" y2="${height - m.b}"/>` : '')).join('');
    el.innerHTML = `<svg viewBox="0 0 ${w} ${height}" width="${w}" height="${height}" tabindex="0" role="group" aria-label="${esc(name)} naponta. Nyíl billentyűkkel léptethető.">
      <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style="stop-color:${color};stop-opacity:.55"/><stop offset="1" style="stop-color:${color};stop-opacity:.04"/></linearGradient></defs>
      ${frame(w, height, m, max, '')}${vgrid}
      ${n > 1 ? `<path d="${line}L${x(n - 1)} ${y(0)}L${x(0)} ${y(0)}Z" fill="url(#${gid})"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : n ? `<circle cx="${x(0)}" cy="${y(values[0])}" r="4" fill="${color}"/>` : ''}
      ${xTicks(labels, x, height, w)}<g class="cross"></g><rect class="hit" x="${m.l - 6}" y="0" width="${w - m.l - m.r + 12}" height="${height}"/></svg>`;
    crosshair(el.firstChild, { n, x, w, m, height, mark: (i) => `<circle cx="${x(i)}" cy="${y(values[i])}" r="5" fill="${color}" stroke="var(--surface)" stroke-width="2"/>`, html: (i) => `<strong class="num">${nf(values[i])}</strong> ${esc(name)}<br><span>${esc(labels[i])}</span>` });
  });
}

function crosshair(svg, { n, x, w, m, height, mark, html }) {
  const cross = svg.querySelector('.cross'); let cur = n - 1;
  const at = (i, cx, cy) => {
    cur = Math.max(0, Math.min(n - 1, i));
    cross.innerHTML = `<line x1="${x(cur)}" x2="${x(cur)}" y1="${m.t}" y2="${height - m.b}" class="base"/>${mark(cur)}`;
    const b = svg.getBoundingClientRect();
    showTip(html(cur), cx ?? b.x + x(cur), cy ?? b.y + 50);
  };
  const off = () => { cross.innerHTML = ''; hideTip(); };
  svg.addEventListener('pointermove', (e) => { const b = svg.getBoundingClientRect(); at(n > 1 ? Math.round(((e.clientX - b.x - m.l) / (w - m.l - m.r)) * (n - 1)) : 0, e.clientX, e.clientY); });
  svg.addEventListener('pointerleave', off); svg.addEventListener('blur', off);
  svg.addEventListener('focus', () => at(cur));
  svg.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); at(cur + (e.key === 'ArrowLeft' ? -1 : 1)); } });
}

export function lineChart(el, { labels, series, max: fixedMax, unit = '', height = 170 }) {
  responsive(el, (w) => {
    const m = { l: 40, r: 14, t: 10, b: 24 };
    const max = fixedMax ?? niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
    const n = labels.length;
    const x = (i) => (n > 1 ? m.l + ((w - m.l - m.r) * i) / (n - 1) : (w + m.l - m.r) / 2);
    const y = (v) => m.t + (height - m.t - m.b) * (1 - Math.min(v, max) / max);
    const lines = series.map((s) => `<polyline points="${s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${n === 1 ? `<circle cx="${x(0)}" cy="${y(s.values[0])}" r="4" fill="${s.color}"/>` : ''}`).join('');
    el.innerHTML = `<svg viewBox="0 0 ${w} ${height}" width="${w}" height="${height}" tabindex="0" role="group" aria-label="${esc(series.map((s) => s.name).join(', '))} időbeli alakulása. Nyíl billentyűkkel léptethető.">${frame(w, height, m, max, unit)}${lines}${xTicks(labels, x, height, w)}<g class="cross"></g><rect class="hit" x="${m.l - 6}" y="0" width="${w - m.l - m.r + 12}" height="${height}"/></svg>`;
    crosshair(el.firstChild, { n, x, w, m, height,
      mark: (i) => series.map((q) => `<circle cx="${x(i)}" cy="${y(q.values[i])}" r="4.5" fill="${q.color}" stroke="var(--surface)" stroke-width="2"/>`).join(''),
      html: (i) => `<span>${esc(labels[i])}</span><br>${series.map((q) => `<i style="background:${q.color}"></i>${esc(q.name)}: <strong class="num">${nf(q.values[i])}${unit}</strong>`).join('<br>')}` });
  });
}

export const dataTable = (head, rows) => `<details class="datatable"><summary>Adattáblázat</summary><div class="scroll"><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;

export function downloadCsv(filename, head, rows) {
  // a képletként értelmezhető cellakezdést semlegesítjük
  const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  const blob = new Blob(['﻿' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
