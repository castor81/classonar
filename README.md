# CLASSonar

Valós idejű, névtelen órai visszajelző rendszer (tempó, terminológia, módszertan), hallgatói kérdésekkel és kvízzel.
**Verzió: v0.2 (2026-12-01)**

## Nézetek

| Útvonal | Kinek | Mit tud |
|---|---|---|
| `/` | master, oktató | gránátos belépőoldal (felhasználónév + jelszó, vagy munkamenet-kód + PIN) |
| `/master` | master | dashboard: áttekintő analitika, alprojektek, órák részletes elemzése, CSV |
| `/master/p/<azonosító>` | master | alprojekt-szerkesztő: beállítások, kvízkérdések, QR-kódok, vászon-előnézet |
| `/t/<KÓD>` | oktató | élő jelzések, kérdések, kvízvezérlés, óra lezárása |
| `/s/<KÓD>` | hallgató | mobilnézet, név és PIN nélkül |
| `/screen/<KÓD>` | vetítés | 420×280-as widget (`?theme=light` világos változat); csak ez ágyazható be |

## Felépítés

- Statikus HTML/CSS/JS (nincs build lépés), két Vercel-függvény: `api/rpc.js` (engedélylistás továbbítás) és `api/state.js` (2 mp-es CDN-gyorsítótár).
- Supabase Postgres: minden tábla `cs_` előtagú, RLS bekapcsolva, szabály nélkül; hozzáférés csak `SECURITY DEFINER` függvényeken át. Belső segédfüggvények a `cs_private` sémában.
- A küszöböket, a hiszterézist és a pontozást a szerver számolja.

## Telepítés

1. Adatbázis: `supabase/migrations/001_cs_init.sql` futtatása.
2. Vercel környezeti változók: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`. A kulcs nem kerül a repóba és a böngészőbe.
3. Master fiók létrehozása vagy jelszócsere – a Supabase SQL Editorban, saját jelszóval (legalább 10 karakter):

   ```sql
   select cs_private.set_admin('felhasznalonev', 'ide-a-sajat-hosszu-jelszavad');
   ```

   A jelszót ne mentsd fájlba és ne tedd a repóba. Jelszócserekor a futó master belépések megszűnnek.

## Szabályok

- Küszöb: alapból sárga 30%, piros 50% a csatlakozott (20 mp-en belül jelentkező) hallgatókhoz képest, és legalább 3 azonos irányú jelzés; 10 százalékpont hiszterézis; egy jelzés 120 mp-ig él.
- Vászon-prioritás: kvíz → hallgatói kérdés → jelzések; üres teremnél vagy oktatói kérésre QR-kód.
- Kvíz: 2–5 válasz, 1–3 perc; helyes válasz: 1000 × (1 − 0,5 × eltelt idő / időablak) pont.
- Óra: az első csatlakozással vagy kvízindítással kezdődik; az oktató zárja le, vagy 3 óra tétlenség után a következő hozzáféréskor zárul.

## Adatvédelem és biztonság

- Lezáráskor a résztvevők, jelzések, egyéni válaszok és kérdésszövegek törlődnek; megmarad az összesítés, a percenkénti idősor, a személyhez nem köthető eseménynapló és a kvízeredmény.
- Eszközazonosítóból csak hash tárolódik. A visszaélés-korlátozáshoz az IP-cím rövidített hash-e legfeljebb kb. 24 óráig tárolódik (a törlés a következő belépési kísérletkor fut le).
- A master jelszó és az oktatói PIN bcrypt-hash; belépési kísérlet-korlát; a munkamenet-jegy 12 óráig érvényes.
- A rövid PIN korlátozott védelem: használj 6 számjegyet.

## Ismert korlátok / következő lépések

- 300 fős terhelésteszt még nem történt. Az adatbázis (KM-dev) más alkalmazásokkal közös.
- Nincs saját PowerPoint-bővítménycsomag, kérdésmoderálás (előszűrés) és virtuálishallgató-szimuláció.
- Teljes WCAG 2.2 AA ellenőrzés még nem készült.

## Változásnapló

- **v0.2 (2026-12-01):** első szerveroldali változat: adatbázis, valódi telefonos csatlakozás, master dashboard analitikával, szerkesztő, B logó, gránátos belépőoldal.

## Külső elemek

qrcode-generator (MIT, Kazuhiko Arase), Bricolage Grotesque és Space Grotesk (SIL OFL), three.js (MIT, a belépőoldalba fordítva).
