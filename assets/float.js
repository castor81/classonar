// CLASSonar – lebegő widget: mindig felül lévő kis ablak a vászonnak (Document Picture-in-Picture).
// Telepítés nélkül működik; az ablak addig él, amíg az őt megnyitó lap nyitva van.
export const canFloat = 'documentPictureInPicture' in window;

const HINT = 'Húzd a sarokba, indítsd el a diavetítést, majd kattints egyszer a diára. Ezt a lapot hagyd nyitva.';

export function bindFloatButton(button, getCode, note, hint = HINT) {
  const label = button.textContent;
  let win = null;
  const say = (text) => { note.textContent = text; note.hidden = !text; };
  const closed = () => { win = null; button.textContent = label; button.setAttribute('aria-pressed', 'false'); say(''); };

  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', async () => {
    if (win && !win.closed) { win.close(); closed(); return; }
    const src = new URL(`/screen/${getCode()}`, location.href).href;
    if (!canFloat) {
      const popup = window.open(src, 'cs_float', 'popup,width=420,height=280');
      say(popup ? 'Ez a böngésző csak külön kis ablakot tud nyitni, amely nem marad a többi felett. Mindig felül lévő ablakhoz Chrome vagy Edge kell.' : 'A böngésző letiltotta az új ablakot.');
      return;
    }
    try {
      // a megnyitásnak közvetlenül a kattintásból kell indulnia
      win = await window.documentPictureInPicture.requestWindow({ width: 420, height: 280 });
    } catch (err) {
      console.warn(err);
      say('A lebegő ablakot nem sikerült megnyitni.');
      return;
    }
    const doc = win.document;
    doc.title = 'CLASSonar';
    doc.documentElement.style.height = '100%';
    doc.body.style.cssText = 'margin:0;height:100%;overflow:hidden;background:#262a3d';
    const frame = doc.createElement('iframe');
    frame.src = `${src}?float=1`; frame.title = 'CLASSonar vászon';
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0';
    doc.body.append(frame);
    win.addEventListener('pagehide', closed, { once: true });
    button.textContent = 'Lebegő widget bezárása';
    button.setAttribute('aria-pressed', 'true');
    say(hint);
  });
}
