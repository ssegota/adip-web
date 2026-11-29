# ADIP Senzori — poslužiteljski API (verzija 3: slike)

Express modul za Android aplikaciju **ADIP Senzori**. Ugrađuje se u stranicu
`adip-web` (https://adip.hr) jednim redom.

Od verzije aplikacije 1.7 **mjerenja ostaju na mobitelu**. Aplikacija svakih sat
vremena (ako je slanje uključeno) šalje samo **jednu JPG sliku** s grafovima
senzora za zadnji sat, otprilike rezolucije ekrana mobitela (~150–400 kB).
Server čuva **zadnjih 20 slika** (svi uređaji zajedno), a stranica
https://adip.hr/senzori/ prikazuje najnoviju i omogućuje listanje ostalih.
Nema podataka, CSV-a ni prikaza uživo.

Zašto: verzija 1.4 je s opozvanim tokenom svake 2–3 s ponavljala odbijeni paket
mjerenja (~400 kB) i u studenom 2026. potrošila mjesečni limit prometa hostinga.

## Ugradnja

1. Kopiraj ovu mapu `server/` u adip-web kao `senzori/server/`:
   ```
   adip-web/senzori/server/senzori-api.js
   adip-web/senzori/server/test-senzori.js   (nije nužno)
   ```
2. U `server.js`, **iznad** reda `app.listen(...)` (uz red za tečaj) dodaj:
   ```js
   require('./senzori/server/senzori-api')(app);
   ```
3. Deploy kao i obično. Nema novih ovisnosti (samo `express`, već je tu).

Opcije (drugi argument): `{ lozinkaHash, dataDir, maxSlika, slikaLimit, express }`.

### Podaci

- `data/senzori/slike/<id>.jpg` — slike; id je UTC vrijeme primitka + nasumični sufiks (`20261129_140512_a1b2c3`)
- `data/senzori/slike.json` — metapodaci slika, najnovija prva (zapisuje se atomarno: tmp + rename)
- `data/senzori/tokeni.json` — tokeni aplikacije (samo sha256 hash tokena, nikad sam token)

Kad stigne nova slika, popis se skraćuje na 20, a sve ostale datoteke u
`data/senzori/slike/` se brišu. `deploy/sftp-deploy.sh` isključuje `data/`, pa
slike i tokeni **preživljavaju svaki deploy**. Mape se stvaraju same; Passenger
korisnik mora imati pravo pisanja u `data/`. Stari `index.json` i `*.csv` iz
verzije 2 modul više ne čita (mogu se obrisati).

`server.js` poslužuje cijeli direktorij kao statiku, pa modul na početak Express
lanca stavlja blokadu za `/data/senzori/*` (404). `slike.json` (s `deviceId`) i
`tokeni.json` nisu javno dostupni, a slike se poslužuju samo preko API-ja.

### Ukinute rute (410)

`/batch`, `/upload` i `/sesije…` odgovaraju `410 Gone` s porukom da treba
nadograditi aplikaciju. Taj middleware je na samom početku lanca, pa se tijelo
zahtjeva **ne parsira** (ni globalni `bodyParser.json()`, koji bi za veliki paket
vratio 413). Aplikacija 1.6 na 410 trajno prestaje slati. Verzije 1.4 i 1.5 ne
razlikuju greške i nastavljaju slati, pa ih treba nadograditi ili zaustaviti na
mobitelu; server ne može spriječiti da tijelo zahtjeva stigne (i potroši promet).

## Autentikacija

| Što | Kako |
|---|---|
| čitanje (`/status`, `/slike`, `/slike/:id.jpg`) | **javno**, bez prijave; odgovori ne sadrže `deviceId` ni `tokenId` |
| slanje slike (`/slika`), provjera tokena (`/token`) | `Authorization: Bearer <token>` |
| upravljanje tokenima (`/tokeni`) | lozinka (`lozinka` u tijelu ili `X-Senzori-Lozinka`) |
| brisanje slike | token **ili** `X-Senzori-Lozinka` |

Bez ispravnog tokena/lozinke: `401 {"ok":false,"error":"..."}`. Kod slanja slike
token se provjerava **prije** čitanja tijela.

### Lozinka

Lozinka za izradu tokena **nije u repozitoriju** (repozitorij je javan) — u
`senzori-api.js` je samo njezin scrypt hash (`LOZINKA_HASH`, oblik
`scrypt$<sol hex>$<hash hex>`), a provjera ide s `crypto.timingSafeEqual`.
Najviše 10 pogrešnih pokušaja po IP adresi u 15 minuta, zatim `429`
(iza Apache proxyja IP je zadnji unos `X-Forwarded-For`).

**Promjena lozinke** — izračunaj novi hash:
```
node -e "const c=require('crypto'),s=c.randomBytes(16);console.log('scrypt\$'+s.toString('hex')+'\$'+c.scryptSync(process.argv[1],s,32).toString('hex'))" 'NOVA-LOZINKA'
```
i zatim **ili** zamijeni `LOZINKA_HASH` u `senzori-api.js` (commit + deploy),
**ili** postavi varijablu okoline `SENZORI_LOZINKA_HASH` (cPanel → Setup Node.js
App → Environment variables) pa restartaj aplikaciju. Redoslijed prednosti:
opcija `lozinkaHash` → `SENZORI_LOZINKA_HASH` → `LOZINKA_HASH`. Postojeći tokeni
ostaju valjani.

### Tokeni

Token je 32 nasumična bajta (64 hex znaka) i prikazuje se **samo jednom**, pri
izradi. U `tokeni.json` se sprema `{id, naziv, hash: sha256(token), created, lastUsed}`;
`lastUsed` se osvježava najviše jednom u minuti. Naziv tokena prikazuje se uz
sliku kao naziv uređaja; id tokena bilježi se u `slike.json` (`tokenId`, nije javan).
Tokene se izrađuje i opoziva na stranici https://adip.hr/senzori/ (odjeljak
»Administracija«) ili izravno preko API-ja (dolje). U aplikaciji:
Postavke → Web servis → URL `https://adip.hr`, Token, »Šalji sliku na adip.hr«.

## API

U primjerima: `H='Authorization: Bearer <token>'`, `L='X-Senzori-Lozinka: <lozinka>'`, `U=https://adip.hr/api/senzori`.

### GET /status (javno)
```
curl $U/status
→ {"ok":true,"service":"adip-senzori","version":3,"slike":true,"maxSlika":20,"time":"2026-11-29T10:00:00.000Z"}
```

### POST /tokeni — novi token (lozinka)
```
curl -X POST -H 'Content-Type: application/json' $U/tokeni -d '{"lozinka":"...","naziv":"Pixel 8 — opservatorij"}'
→ {"ok":true,"token":"<64 hex>","id":"1a2b3c4d","naziv":"Pixel 8 — opservatorij","created":"2026-11-11T10:00:00.000Z"}
```
Pogrešna lozinka → `401 {"ok":false,"error":"Pogrešna lozinka"}`; previše pokušaja → `429`.

### GET /tokeni — popis tokena (lozinka u zaglavlju)
```
curl -H "$L" $U/tokeni
→ {"ok":true,"tokeni":[{"id":"1a2b3c4d","naziv":"...","created":"...","lastUsed":"..."|null}]}
```

### DELETE /tokeni/:id — opoziv (lozinka u zaglavlju)
```
curl -X DELETE -H "$L" $U/tokeni/1a2b3c4d
→ {"ok":true}        (nepostojeći → 404)
```

### GET /token — provjera tokena (za aplikaciju)
```
curl -H "$H" $U/token
→ {"ok":true,"id":"1a2b3c4d","naziv":"...","created":"..."}     (nevaljan → 401)
```
Aplikacija ovo zove prije svakog slanja slike, pa opozvan token ili srušen
server ne troše promet cijelom slikom.

### POST /slika — nova slika (token)
```
curl -X POST -H "$H" -H 'Content-Type: image/jpeg' --data-binary @zadnji-sat.jpg \
  "$U/slika?od=1795291200000&do=1795294800000&sampleRateHz=50&deviceModel=Pixel%208&appVersion=1.7&deviceId=3f2a9c1b"
→ {"ok":true,"id":"20261129_140512_a1b2c3","url":"/api/senzori/slike/20261129_140512_a1b2c3.jpg","broj":20}
```
- tijelo je sam JPEG (ne multipart), najviše 2 MB (inače `413`)
- `Content-Type` mora biti `image/jpeg` (inače `415`); JPEG mora počinjati s `FFD8`,
  završavati s `FFD9` i imati čitljive dimenzije (inače `400`)
- `od`/`do` su unix ms razdoblja na slici; ostala polja su opisna i nisu obavezna

### GET /slike — popis, najnovija prva (javno)
```
curl $U/slike
→ {"ok":true,"maxSlika":20,"slike":[{"id":"20261129_140512_a1b2c3","url":"/api/senzori/slike/20261129_140512_a1b2c3.jpg",
   "od":"2026-11-29T13:00:00.000Z","do":"2026-11-29T14:00:00.000Z","primljeno":"2026-11-29T14:05:12.000Z",
   "uredaj":"Pixel 8 — opservatorij","deviceModel":"Google Pixel 8","appVersion":"1.7","sampleRateHz":50,
   "bytes":243118,"sirina":2400,"visina":1080}]}
```
`Cache-Control: no-cache`. `uredaj` je naziv tokena kojim je slika poslana.

### GET /slike/:id.jpg — slika (javno)
```
curl -o slika.jpg $U/slike/20261129_140512_a1b2c3.jpg
```
Slika se nikad ne mijenja (svako slanje dobiva novi id), pa ide s
`Cache-Control: public, max-age=31536000, immutable`. Nepostojeća → 404.

### DELETE /slike/:id — token ili lozinka
```
curl -X DELETE -H "$L" $U/slike/20261129_140512_a1b2c3      # ili -H "$H"
→ {"ok":true}
```

## Test

```
node senzori/server/test-senzori.js
```
Pokreće Express na slučajnom portu (express/body-parser iz `node_modules` ove
stranice, ili `ADIP_WEB=/put`), s privremenom mapom podataka (u mapi koja
počinje točkom), vlastitom testnom lozinkom i `maxSlika: 3`, i prolazi sve rute:
tokeni, provjera tokena prije tijela, odbijanje ne-JPEG-a / prevelike slike /
krivog tipa, čuvanje zadnjih N slika (i na disku), javni popis bez `deviceId`,
trajno keširanje slike, blokada statike, 410 za ukinute rute i brisanje.
