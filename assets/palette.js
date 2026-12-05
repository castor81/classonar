// CLASSonar – a vászon (widget) színpalettái; a szerkesztő előnézete és a vászon is ezt használja
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (a) => `#${a.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, t) => { const x = rgb(a); const y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
const rgba = (h, a) => `rgba(${rgb(h).join(', ')}, ${a})`;

export const PRESETS = [
  { id: 'alap', name: 'Alap (MH khaki)', palette: null, swatch: ['#262a3d', '#4b4330', '#e0ac3a'] },
  { id: 'tenger', name: 'Tengerkék', palette: { light: false, bg: ['#0f2a3f', '#16405c', '#1f5a73'], blobs: ['#3aa0d8', '#2ad1c0', '#1d6fa5'], accent: '#4fd1e0', neg: '#5aa9ff', pos: '#ffb347' } },
  { id: 'erdo', name: 'Erdőzöld', palette: { light: false, bg: ['#14281c', '#1f3d28', '#34502f'], blobs: ['#7fb069', '#d6c36a', '#3f8a5a'], accent: '#b5d86a', neg: '#6fb3d9', pos: '#e0a04a' } },
  { id: 'bordo', name: 'Bordó', palette: { light: false, bg: ['#2a1118', '#40161f', '#5a2330'], blobs: ['#c4455a', '#e08a6a', '#7a2a46'], accent: '#f2a65a', neg: '#6c9bd9', pos: '#ffcf6b' } },
  { id: 'grafit', name: 'Grafit', palette: { light: false, bg: ['#17181c', '#22252b', '#2f333b'], blobs: ['#7b8190', '#a1a8b8', '#4b5160'], accent: '#8fd3ff', neg: '#7aa7ff', pos: '#ffb067' } },
  { id: 'kontraszt', name: 'Nagy kontraszt', palette: { light: false, bg: ['#000000', '#0a0a0a', '#141414'], blobs: ['#262626', '#333333', '#1a1a1a'], accent: '#ffe600', neg: '#4da3ff', pos: '#ff9b2f' } },
  { id: 'homok', name: 'Homok (világos)', palette: { light: true, bg: ['#f4f0e0', '#e8e3cc', '#d6cfb1'], blobs: ['#c9b87a', '#a6bcd8', '#d9a066'], accent: '#7a560a', neg: '#2f66b5', pos: '#b5651a' } },
  { id: 'menta', name: 'Menta (világos)', palette: { light: true, bg: ['#eef6f4', '#dcebe7', '#c7ddd8'], blobs: ['#6fb7a8', '#9cc4e4', '#e6c27a'], accent: '#1f6f62', neg: '#2f66b5', pos: '#c0642a' } },
].map((p) => (p.palette ? { ...p, palette: { id: p.id, ...p.palette }, swatch: [p.palette.bg[0], p.palette.bg[2], p.palette.accent] } : p));

// egyedi paletta néhány választott színből
export function custom({ bg, accent, neg, pos, light }) {
  const t = light ? '#ffffff' : '#000000';
  return {
    id: 'egyedi', light: !!light,
    bg: [bg, mix(bg, accent, light ? .16 : .14), mix(bg, accent, light ? .30 : .26)],
    blobs: [accent, mix(accent, neg, .55), mix(accent, t, .25)],
    accent, neg, pos,
  };
}

// a vászonra alkalmazza (null = alapértelmezett megjelenés)
export function applyPalette(p) {
  const html = document.documentElement; const body = document.body;
  const vars = ['--accent', '--accent-soft', '--neg', '--pos', '--chart', '--opt-bar', '--b1', '--b2', '--b3', '--b4', '--b5'];
  if (!p) { vars.forEach((v) => body.style.removeProperty(v)); html.style.removeProperty('background'); return; }
  body.classList.toggle('light', !!p.light); body.classList.toggle('dark', !p.light);
  html.style.setProperty('background', `${p.bg[1]} linear-gradient(150deg, ${p.bg[0]} 0%, ${p.bg[1]} 50%, ${p.bg[2]} 100%) fixed`);
  const set = (k, v) => body.style.setProperty(k, v);
  set('--accent', p.accent); set('--accent-soft', rgba(p.accent, .2)); set('--chart', p.accent); set('--neg', p.neg); set('--pos', p.pos);
  set('--opt-bar', rgba(p.accent, .34));
  const a = p.light ? .5 : .6;
  set('--b1', rgba(p.blobs[0], a)); set('--b2', rgba(p.blobs[1], a * .85)); set('--b3', rgba(p.blobs[2], a)); set('--b4', rgba(p.blobs[1], a * .6)); set('--b5', rgba(p.blobs[0], a * .8));
}
