# CLASSonar

Valós idejű, névtelen órai visszajelző rendszer (tempó, terminológia, módszertan), hallgatói kérdésekkel és kvízzel.
**Verzió: v0.12.1 (2026-12-08)**

## Nézetek

| Útvonal | Kinek | Mit tud |
|---|---|---|
| `/` | master, oktató | gránátos belépőoldal (felhasználónév + jelszó, vagy munkamenet-kód + PIN) |
| `/master` | master | dashboard: áttekintő analitika, alprojektek, órák részletes elemzése, CSV |
| `/master/p/<azonosító>` | master | alprojekt-szerkesztő: beállítások, kvízkérdések (Excel-import is), QR-kódok, vászon-előnézet, iframe beágyazó kód |
| `/t/<KÓD>` | oktató | élő jelzések, kérdések, kvízvezérlés, óra lezárása |
| `/s/<KÓD>` | hallgató | mobilnézet, név és PIN nélkül |
| `/w/<KÓD>` | vetítés | indítóoldal a lebegő widgethez (PowerPoint-hivatkozás) |
| `/screen/<KÓD>` | vetítés | 420×280-as widget (`?theme=light` világos változat); beágyazható |
| `/demo` | bárki | bemutató virtuális hallgatókkal; a böngészőben fut, adatbázist nem érint |
| `/ppt` + `/manifest.xml` | PowerPoint | tartalom-bővítmény: a vászon a dián; a munkamenet-kód a bemutatófájlban tárolódik |

## Felépítés

- Statikus HTML/CSS/JS (nincs build lépés), két Vercel-függvény: `api/rpc.js` (engedélylistás továbbítás) és `api/state.js` (2 mp-es CDN-gyorsítótár).
- Supabase Postgres: minden tábla `cs_` előtagú, RLS bekapcsolva, szabály nélkül; hozzáférés csak `SECURITY DEFINER` függvényeken át. Belső segédfüggvények a `cs_private` sémában.
- A küszöböket, a hiszterézist és a pontozást a szerver számolja.

## Telepítés

1. Adatbázis: a `supabase/migrations/` fájljainak futtatása sorrendben (`001_cs_init.sql` … `007_cs_v12.sql`). A v0.12 az 005–007-es migrációt igényli.
2. Vercel környezeti változók: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`. A kulcs nem kerül a repóba és a böngészőbe.
3. Master fiók létrehozása vagy jelszócsere – a Supabase SQL Editorban, saját jelszóval (legalább 10 karakter):

   ```sql
   select cs_private.set_admin('felhasznalonev', 'ide-a-sajat-hosszu-jelszavad');
   ```

   A jelszót ne mentsd fájlba és ne tedd a repóba. Jelszócserekor a futó master belépések megszűnnek.

## Szabályok

- Küszöb: alapból sárga 30%, piros 50% a csatlakozott (20 mp-en belül jelentkező) hallgatókhoz képest; 3-nál kevesebb csatlakozott hallgatónál nincs jelzés („kevés jelző”); 10 százalékpont hiszterézis; egy jelzés 120 mp-ig él.
- Kérdésmoderálás (alapból bekapcsolva): a vásznon csak az oktató által kivetített kérdés látszik.
- Vászon-prioritás: kvíz → hallgatói kérdés → jelzések; üres teremnél vagy oktatói kérésre QR-kód.
- Futó kvíznél a hallgatói felület válaszadó módra vált (csak kérdés, idő és színes válaszgombok); választás vagy az idő lejárta után visszaáll.
- Kvíz: 2–5 válasz, 1–3 perc; helyes válasz: 1000 × (1 − 0,5 × eltelt idő / időablak) pont.
- Óra: az első csatlakozással vagy kvízindítással kezdődik; az oktató zárja le, vagy 3 óra tétlenség után a következő hozzáféréskor zárul.

## Vetítés a prezentáció felett

- **Lebegő widget** (szerkesztő vagy oktatói nézet): mindig felül lévő kis ablak a Document Picture-in-Picture felülettel (asztali Chrome, Edge), telepítés nélkül. Az ablak addig él, amíg az őt megnyitó lap nyitva van.
- Más böngészőben a szerkesztő sima kis ablakot nyit, amely nem marad a többi felett.
- **Indítás PowerPointból:** a szerkesztő a `/w/<KÓD>` hivatkozást adja, ez a diára tett alakzathoz rendelhető. A megnyíló oldalon egy kattintás vagy Enter indítja a widgetet (a böngésző felhasználói művelet nélkül nem enged lebegő ablakot nyitni).
- **Kikapcsolás:** a widget jobb felső × gombja a lebegő vagy külön ablakot bezárja, beágyazva elrejti a widgetet (visszakapcsolható).
- A PowerPoint-bővítmény nem kötelező.

## Kvízkérdések Excel-importja

- Minta: `assets/classonar_kviz_minta_v0.4_2026-12-01.xlsx` (a szerkesztőből letölthető). Oszlopok: Kérdés, A–E válasz, Helyes válasz (A–E vagy üres), Időablak (1–3 perc, üresen 1).
- A fájlt a böngésző olvassa be (`assets/quizimport.js`, külső könyvtár nélkül), az nem kerül feltöltésre; csak `.xlsx`, legfeljebb 5 MB. A „Kérdések” nevű, annak híján az első munkalap számít.
- A beolvasott kérdések a lista végére kerülnek, mentés után élnek; az azonos szövegű kérdés kimarad, a hibás sort a sorszámával jelzi. Alprojektenként legfeljebb 100 kérdés.

## Adatvédelem és biztonság

- Lezáráskor a résztvevők, jelzések, egyéni válaszok és kérdésszövegek törlődnek; megmarad az összesítés, a percenkénti idősor, a személyhez nem köthető eseménynapló és a kvízeredmény.
- Eszközazonosítóból csak hash tárolódik. A visszaélés-korlátozáshoz az IP-cím rövidített hash-e legfeljebb kb. 24 óráig tárolódik (a törlés a következő belépési kísérletkor fut le).
- A master jelszó és az oktatói PIN bcrypt-hash; belépési kísérlet-korlát; a munkamenet-jegy 12 óráig érvényes.
- A rövid PIN korlátozott védelem: használj 6 számjegyet.

## Ismert korlátok / következő lépések

- 300 fős terhelésteszt még nem történt. Az adatbázis (KM-dev) más alkalmazásokkal közös.
- A PowerPoint-bővítmény manifesztje a Microsoft leírása alapján készült, de valódi PowerPointban még nincs kipróbálva; szervezeti telepítéshez M365-rendszergazda kell.
- A moderálás előszűrés a vetítés előtt; automatikus tartalomszűrés nincs.
- Teljes WCAG 2.2 AA ellenőrzés még nem készült.

## Változásnapló

- **v0.9 (2026-12-07):** a belépőoldalról lekerült a gránátos animáció (civil felhasználók is használják), a belépőlap azonnal megnyílik; a mozgó háttérben a Magyar Honvédség címere helyett az NKE (Ludovika) logó mozog (`assets/pattern-nke.png`, a belépőn és az alkalmazás oldalain is). A belépőoldal mérete ~9,7 MB-ról ~18 KB-ra csökkent.
- **v0.10 (2026-12-07):** új kérdéstípusok – szófelhő (max. 3 szó), skála (5 vagy 7 fokú), nyílt szöveg (moderált munkamenetben jóváhagyással), rangsorolás (átlagos helyezés); szerkesztő + oktatói indítás + vászon + hallgatói nézet; 8 kész magyar sablon (jégtörő, kilépőkártya, AAR, doktrína-átismétlés, döntési szempontok, oktatói visszajelzés, távoktatási konzultáció, rendezvény-visszajelzés); „Csatlakozási szöveg másolása” az oktatói panelen. Migráció: `004_cs_v10.sql`. A nyers válaszok az óra lezárásakor törlődnek, az összesítésben csak darabszámok és a szófelhő szavai maradnak.
- **v0.12.1 (2026-12-08):** mobil és fekvő telefonos navigáció javítása: az alsó sávban az öt fő menüpont egyenlő szélességben, középre igazítva fér el, a Mentor / Bemutató / Téma / Kilépés a „Több” panelben érhető el; alacsony ablakban az oldalsáv görgethető, semmi nem lóg ki.
- **v0.12 (2026-12-08):** szöveges üzenetváltás a szerkesztők és a rendszergazda között („Üzenetek” menü, olvasatlan-jelvénnyel). Csak szöveg (legfeljebb 1000 karakter), csak bejelentkezett szerkesztő és master használhatja, a hallgatók nem; 90 napos megőrzés, a master a szálat törölheti, a küldés bekerül a műveleti naplóba (a szöveg nem). Új üzenetről a rendszergazda **tartalom nélküli** értesítő e-mailt kap (az első olvasatlan üzenetről; amíg meg nem nyitja a szálat, nincs újabb levél). E-mailben válaszolni nem lehet. Migráció: `007_cs_v12.sql`. Értesítés: `api/chat-notify.js` (env: `CS_CHAT_WEBHOOK_URL`, `CS_CHAT_NOTIFY_TO`; a titok a `CS_CHAT_WEBHOOK_SECRET`, ennek hiányában a `CS_MAIL_WEBHOOK_SECRET`; nem kötelező: `CS_PUBLIC_HOST`). n8n: „CLASSonar – új üzenet értesítő (rendszergazda) v0.12” munkafolyamat.
- **v0.11.2 (2026-12-07):** az óra lezárása kifejezetten törli a hallgatói szintű adatokat (kérdések, kvíz- és visszajelzés-válaszok, jelzések, résztvevők, elrejtett szavak); a nyitva maradt órát a rendszer 45 perc inaktivitás után automatikusan lezárja (korábban 3 óra), és a nyilvános állapot (vászon, hallgatói oldal, szerkesztő előnézete) is elvégzi a lezárást, így régi hallgatói kérdés nem maradhat látható. Migráció: `006_cs_v11_2.sql`; a migráció a már régóta nyitva maradt órákat is lezárja.
- **v0.11.1 (2026-12-07):** gombjavítás világos témában – az elsődleges gombok (pl. „Létrehozás") hoverre/fókuszra nem váltanak olvashatatlan fehér-fehér színre, a mentor „Következő" gombja látható; a veszélyes gomb hovere; nagyobb kattintási célpont a témaváltón, a táblázatfejléc-rendezőkön és a lenyitható részeken. Nincs adatbázis-változás.
- **v0.11 (2026-12-07):** hibrid jelölés – a hallgató megadja, hogy teremben vagy távolról vesz részt (névtelen), az oktatói panel számolja; adatvédelmi csomag – nyilvános adatkezelési tájékoztató (`/adatvedelem`), alprojekt-szintű törlés a lezárt órák összesítéseiről, master által futtatható adatmegőrzési törlés, műveleti napló (belépések, létrehozás, mentés, archiválás, törlés; 400 nap, jelszó és hallgatói válasz nélkül); hozzáférhetőség – nagyobb betűméret gomb a hallgatói oldalon. Migráció: `005_cs_v11.sql`. Nincs benne: aszinkron mód (külön döntést igényel az adatmegőrzés miatt).
- **v0.8 (2026-12-02):** szerkesztői jogosultság (master: „Szerkesztői jogok” menü – fiók létrehozása név/e-mail alapján, generált vagy egyedi felhasználónév és jelszó, érvényességi idő, hosszabbítás, letiltás, kvóta, e-mail kiküldés n8n webhookon át; a szerkesztő csak a saját alprojektjeit és azok adatait látja, első belépéskor jelszót cserél); sötét/világos téma kapcsoló; a vászon színpalettája projektenként állítható (előre elkészített és egyedi); kapcsolható „Mentor” (vezetett bemutató a kiemelt elemmel). Migráció: `supabase/migrations/003_cs_v08.sql`. E-mail: `api/mail.js` (env: `CS_MAIL_WEBHOOK_URL`, `CS_MAIL_WEBHOOK_SECRET`).
- **v0.7 (2026-12-01):** válaszadó mód a hallgatói felületen futó kvízkérdésnél.
- **v0.6 (2026-12-01):** kikapcsoló gomb a widgeten; PowerPointból indítható hivatkozás és indítóoldal.
- **v0.5 (2026-12-01):** lebegő widget a vetítés felett, bővítmény nélkül.
- **v0.4 (2026-12-01):** kvízkérdések importja Excel-fájlból, letölthető mintával; pontosított PowerPoint-telepítési útmutató és másolható iframe beágyazó kód a szerkesztőben.
- **v0.3 (2026-12-01):** üveghatású arculat az MH színpalettával és áttűnő címeres mintával; átrendezett master dashboard (oldalsáv, trendek, területdiagram, alprojekt-kártyák); javítás: a minimumlétszám a csatlakozott hallgatókra vonatkozik; kérdésmoderálás; kvíz azonnali lezárása; küszöbjelölős mérők; mintakérdések; bemutató oldal; PowerPoint tartalom-bővítmény.
- **v0.2 (2026-12-01):** első szerveroldali változat: adatbázis, valódi telefonos csatlakozás, master dashboard analitikával, szerkesztő, B logó, gránátos belépőoldal.

## Külső elemek

qrcode-generator (MIT, Kazuhiko Arase), Montserrat és Tinos (SIL OFL), three.js (MIT, a belépőoldalba fordítva). A Times New Roman a felhasználó gépén telepített rendszerbetű, a repó nem tartalmazza.

## Arculati elemek

A háttérminta a Magyar Honvédség mintalapjáról kivágott címer. Ez hivatalos jelkép: nyilvános használata előtt a jogosultságot tisztázni kell.
