// CLASSonar – téma (sötét / világos): a lap kirajzolása előtt fut, hogy ne villanjon a háttér
(function () {
  var t = 'dark';
  try { t = localStorage.getItem('cs_theme') === '"light"' ? 'light' : 'dark'; } catch (e) { /* nincs tároló */ }
  document.documentElement.dataset.theme = t;
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', t === 'light' ? '#e4dfca' : '#262A3D');
})();
