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

export function columnChart(el, { labels, values, name, color = 'var(--violet)', height = 190 }) {
  responsive(el, (w) => {
    const m = { l: 38, r: 14, t: 10, b: 24 };
    const max = niceMax(Math.max(0, ...values));
    const slot = (w - m.l - m.r) / Math.max(1, values.length);
    const bw = Math.max(1.5, Math.min(24, slot - 2));
    const x = (i) => m.l + slot * i + slot / 2;
    const y = (v) => m.t + (height - m.t - m.b) * (1 - v / max);
    const base = y(0);
    const bars = values.map((v, i) => {
      if (!v) return '';
      const top = y(v); const left = x(i) - bw / 2; const r = Math.min(4, bw / 2, base - top);
      return `<path d="M${left} ${base}V${top + r}Q${left} ${top} ${left + r} ${top}H${left + bw - r}Q${left + bw} ${top} ${left + bw} ${top + r}V${base}Z" fill="${color}"/>`;
    }).join('');
    const hits = values.map((v, i) => `<rect class="hit" tabindex="0" x="${m.l + slot * i}" y="${m.t}" width="${slot}" height="${height - m.t - m.b}" data-i="${i}" aria-label="${esc(labels[i])}: ${v} ${esc(name)}"/>`).join('');
    el.innerHTML = `<svg viewBox="0 0 ${w} ${height}" width="${w}" height="${height}" role="group" aria-label="${esc(name)}">${frame(w, height, m, max, '')}${bars}${xTicks(labels, x, height, w)}${hits}</svg>`;
    const svg = el.firstChild;
    const on = (e) => { const i = e.target.dataset?.i; if (i === undefined) return hideTip(); const b = e.target.getBoundingClientRect(); showTip(`<strong class="num">${nf(values[i])}</strong> ${esc(name)}<br><span>${esc(labels[i])}</span>`, e.clientX ?? b.x + b.width / 2, e.clientY ?? b.y + 20); };
    svg.addEventListener('pointermove', on); svg.addEventListener('focusin', on);
    svg.addEventListener('pointerleave', hideTip); svg.addEventListener('focusout', hideTip);
  });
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
    const svg = el.firstChild; const cross = svg.querySelector('.cross'); let cur = n - 1;
    const at = (i, cx, cy) => {
      cur = Math.max(0, Math.min(n - 1, i));
      cross.innerHTML = `<line x1="${x(cur)}" x2="${x(cur)}" y1="${m.t}" y2="${height - m.b}" class="base"/>${series.map((s) => `<circle cx="${x(cur)}" cy="${y(s.values[cur])}" r="4.5" fill="${s.color}" stroke="var(--surface)" stroke-width="2"/>`).join('')}`;
      const b = svg.getBoundingClientRect();
      showTip(`<span>${esc(labels[cur])}</span><br>${series.map((s) => `<i style="background:${s.color}"></i>${esc(s.name)}: <strong class="num">${nf(s.values[cur])}${unit}</strong>`).join('<br>')}`, cx ?? b.x + x(cur), cy ?? b.y + 50);
    };
    const off = () => { cross.innerHTML = ''; hideTip(); };
    svg.addEventListener('pointermove', (e) => { const b = svg.getBoundingClientRect(); at(Math.round(((e.clientX - b.x - m.l) / (w - m.l - m.r)) * (n - 1)), e.clientX, e.clientY); });
    svg.addEventListener('pointerleave', off); svg.addEventListener('blur', off);
    svg.addEventListener('focus', () => at(cur));
    svg.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); at(cur + (e.key === 'ArrowLeft' ? -1 : 1)); } });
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
