// CLASSonar – indítóoldal a PowerPoint-hivatkozáshoz (/w/KÓD).
// A lebegő ablakot a böngésző csak kattintásra vagy billentyűleütésre engedi megnyitni.
import { $, mountBrand, getState, codeFromPath } from './common.js';
import { bindFloatButton } from './float.js';

mountBrand();
const code = codeFromPath();
const button = $('#float');
$('#code').textContent = code || '—';
bindFloatButton(button, () => code, $('#float-note'), 'A widget fut. Vissza a vetítéshez: Alt+Tab, majd kattints egyszer a diára. Ezt a lapot hagyd nyitva.');

if (/^[A-Z2-9]{6}$/.test(code)) {
  button.disabled = false;
  button.focus();
  getState(code).then((r) => {
    if (!r.ok && r.error === 'nocode') { button.disabled = true; $('#error').textContent = r.message; }
  });
} else $('#error').textContent = 'Hiányzó vagy hibás munkamenet-kód.';
