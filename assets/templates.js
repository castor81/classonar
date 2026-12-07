// Magyar nyelvű kész sablonok: egy gombnyomással felvehető kérdéssorok (a mentésig szerkeszthetők).
// kind: cloud | scale | open | rank. A skála 5 vagy 7 fokú; a rangsor 2–6 elemű.
const S5 = (body, low, high) => ({ kind: 'scale', body, config: { max: 5, low, high } });
export const TEMPLATES = [
  { id: 'jegtoro', name: 'Jégtörő és előzetes tudás', about: 'Az óra elején: hangulat, előzetes ismeret, elvárások.', polls: [
    { kind: 'cloud', body: 'Egy-három szóval: mi jut eszedbe a mai témáról?', config: {} },
    S5('Mennyire ismered már a mai témát?', 'Még semmit', 'Jól ismerem'),
    { kind: 'open', body: 'Mit várnál ettől az órától? Mire szeretnél választ kapni?', config: {} },
  ] },
  { id: 'kilepokartya', name: 'Kilépőkártya (óra végi összegzés)', about: 'Az óra végén: mit vitt haza a hallgató, mi maradt homályos.', polls: [
    { kind: 'cloud', body: 'Egy-három szóval: mi volt a mai óra legfontosabb tanulsága?', config: {} },
    S5('Mennyire érthető volt a mai anyag?', 'Egyáltalán nem', 'Teljesen'),
    { kind: 'open', body: 'Mi maradt számodra homályos? Mit kérdeznél még?', config: {} },
  ] },
  { id: 'aar', name: 'Értékelő megbeszélés (AAR)', about: 'Gyakorlat vagy feladat után, az AAR logikája szerint.', polls: [
    { kind: 'open', body: 'Mit terveztünk, és mi történt valójában?', config: {} },
    { kind: 'open', body: 'Mi működött jól, és érdemes megtartani?', config: {} },
    { kind: 'open', body: 'Min kell javítanunk legközelebb, és hogyan?', config: {} },
    S5('Mennyire érezted hasznosnak a gyakorlatot?', 'Alig', 'Nagyon'),
  ] },
  { id: 'doktrina', name: 'Doktrína-átismétlés', about: 'Fogalmak és alapelvek gyors átismétlése a csoporttal.', polls: [
    { kind: 'cloud', body: 'Melyik kulcsfogalmat emelnéd ki az átvett doktrínális anyagból?', config: {} },
    { kind: 'rank', body: 'Rangsorold a hadműveleti tervezés lépéseit a szerinted helyes sorrendben!', config: { items: ['Küldetéselemzés', 'Lehetséges cselekvési változatok kidolgozása', 'Változatok összevetése', 'Parancs kiadása'] } },
    S5('Mennyire érzed magabiztosnak magad az alapfogalmakban?', 'Bizonytalan', 'Magabiztos'),
  ] },
  { id: 'dontes', name: 'Döntési szempontok rangsorolása', about: 'Csoportos véleményalkotás: mi a legfontosabb szempont.', polls: [
    { kind: 'rank', body: 'Melyik szempontot tartod a legfontosabbnak a döntésnél? Rangsorold!', config: { items: ['Idő', 'Erőforrások', 'Kockázat', 'Küldetés teljesítése'] } },
    { kind: 'open', body: 'Milyen szempontról feledkeztünk meg?', config: {} },
  ] },
  { id: 'oktato', name: 'Oktatói visszajelzés (félév/kurzus vége)', about: 'Kurzusértékelés a hallgatóktól, névtelenül.', polls: [
    S5('Mennyire volt követhető az oktató magyarázata?', 'Nehezen', 'Könnyen'),
    S5('Mennyire kaptál gyakorlatban használható tudást?', 'Keveset', 'Sokat'),
    S5('Mennyire volt jó a tempó?', 'Rossz', 'Megfelelő'),
    { kind: 'cloud', body: 'Három szóval jellemezd a kurzust!', config: {} },
    { kind: 'open', body: 'Mit változtatnál a kurzuson?', config: {} },
  ] },
  { id: 'tavoktatas', name: 'Távoktatási konzultáció', about: 'Online konzultációhoz: kapcsolat, tempó, kérdések.', polls: [
    { kind: 'cloud', body: 'Egy szóval: hogyan érkeztél a mai konzultációra?', config: {} },
    { kind: 'rank', body: 'Melyik témával foglalkozzunk először?', config: { items: ['Az önálló feladat', 'A záróvizsga', 'A tananyag nehéz részei'] } },
    { kind: 'open', body: 'Mi akadályozza most a haladásodat a tananyagban?', config: {} },
  ] },
  { id: 'rendezveny', name: 'Rendezvény- és konferenciavisszajelzés', about: 'Rendezvény végén: összkép, legjobb elem, javaslatok.', polls: [
    S5('Összességében mennyire volt hasznos a rendezvény?', 'Alig', 'Nagyon'),
    { kind: 'cloud', body: 'Mi volt a legjobb dolog a rendezvényen?', config: {} },
    { kind: 'rank', body: 'Melyik programelemet látnád legszívesebben a következő alkalommal is?', config: { items: ['Előadások', 'Műhelymunka', 'Szakmai beszélgetés', 'Bemutató'] } },
    { kind: 'open', body: 'Mit kellene másképp csinálni legközelebb?', config: {} },
  ] },
];
export const emptyPoll = (kind) => ({
  id: null, kind, body: '',
  config: kind === 'scale' ? { max: 5, low: '', high: '' } : kind === 'rank' ? { items: ['', ''] } : {},
});
