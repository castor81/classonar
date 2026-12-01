// PowerPoint tartalom-bővítmény: a kiválasztott munkamenet vászna; a kód a bemutatófájlban tárolódik.
import { $, mountBrand, store } from './common.js';

mountBrand();
const KEY = 'cs_ppt';
// bemutatófájlban (Office-on belül) a dokumentum beállításai, sima böngészőben a helyi tároló
let settings = null;
const read = () => (settings ? settings.get(KEY) : store.get(KEY));
function write(value) {
  if (!settings) { store.set(KEY, value); return; }
  settings.set(KEY, value);
  settings.saveAsync((r) => { if (r.status !== 'succeeded') console.warn('A beállítás nem menthető', r.error?.message); });
}

function show(v) {
  $('#setup').hidden = true;
  $('#frame').src = `/screen/${v.code}${v.light ? '?theme=light' : ''}`;
  $('#frame').hidden = false; $('#change').hidden = false;
}
function setup() {
  const v = read();
  $('#code').value = v?.code ?? ''; $('#light').checked = !!v?.light;
  $('#frame').hidden = true; $('#frame').removeAttribute('src'); $('#change').hidden = true; $('#setup').hidden = false;
}

$('#setup').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = $('#code').value.trim().toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) { $('#error').textContent = 'A kód 6 karakter.'; return; }
  $('#error').textContent = '';
  const v = { code, light: $('#light').checked };
  write(v); show(v);
});
$('#change').addEventListener('click', setup);

let started = false;
function start() {
  if (started) return;
  started = true;
  settings = window.Office?.context?.document?.settings ?? null;
  const v = read();
  if (v?.code) show(v); else setup();
}
// ha az Office-könyvtár nem érhető el, 4 másodperc után Office nélkül indulunk
if (window.Office?.onReady) { window.Office.onReady(start); setTimeout(start, 4000); } else start();
