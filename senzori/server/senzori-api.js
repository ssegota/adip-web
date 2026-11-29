/* =========================================================
   ADIP Senzori — poslužiteljski dio (verzija 3: slike)
   Astronomsko društvo "Istra" Pula

   Aplikacija "ADIP Senzori" (od verzije 1.7) sva mjerenja čuva na mobitelu, a na
   server svakih sat vremena šalje samo jednu JPG sliku s grafovima senzora za
   zadnji sat (ako je slanje uključeno u postavkama). Server čuva zadnjih 20 slika,
   a stranica /senzori/ prikazuje najnoviju i omogućuje listanje ostalih.
   Mjerenja (CSV) server više ne prima ni ne poslužuje: podaci ostaju na mobitelu.

   Javno (bez prijave):
     GET    /api/senzori/status            → provjera rada
     GET    /api/senzori/slike             → popis slika, najnovija prva
     GET    /api/senzori/slike/:id.jpg     → slika (ne mijenja se, dugo se kešira)
   (javni odgovori ne sadrže deviceId ni tokenId)

   Token aplikacije (Authorization: Bearer <token>):
     GET    /api/senzori/token             → provjera tokena
     POST   /api/senzori/slika             → nova slika; tijelo je JPEG
                                             (Content-Type: image/jpeg, do 2 MB),
                                             query: od, do (unix ms), sampleRateHz,
                                             deviceModel, appVersion, deviceId
     Token se provjerava PRIJE čitanja tijela.

   Lozinka (u tijelu ili zaglavlju X-Senzori-Lozinka):
     POST   /api/senzori/tokeni            → novi token {lozinka, naziv}
     GET    /api/senzori/tokeni            → popis tokena
     DELETE /api/senzori/tokeni/:id        → opoziv tokena

   Token ILI lozinka:
     DELETE /api/senzori/slike/:id         → brisanje slike

   Ukinuto (410 Gone, tijelo se ne čita): /batch, /upload i /sesije…
   Tim su rutama verzije aplikacije do 1.6 slale mjerenja. Verzija 1.6 na 410
   prestaje slati; starije verzije treba nadograditi ili zaustaviti.

   Lozinka NIJE u repozitoriju — samo njezin scrypt hash (LOZINKA_HASH),
   vidi README.md za promjenu.

   Podaci: data/senzori/slike/<id>.jpg, slike.json, tokeni.json.
   Deploy isključuje data/, pa slike i tokeni preživljavaju svaki deploy.

   ── UGRADNJA ────────────────────────────────────────────
   U server.js, IZNAD reda `app.listen(...)`, dodaj jedan red:

       require('./senzori/server/senzori-api')(app);

   Modul koristi samo ugrađene Node module (fs, path, crypto) i express,
   koji je već ovisnost stranice.
   ========================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/* Id slike: UTC vrijeme primitka + nasumični sufiks, npr. 20261129_140512_a1b2c3. */
const ID_SLIKE = /^[0-9]{8}_[0-9]{6}_[0-9a-f]{6}$/;
const MAX_SLIKA = 20;                     // server pamti zadnjih 20 slika (svi uređaji zajedno)
const MAX_BAJTOVA = 2 * 1024 * 1024;      // najveća slika

/* scrypt hash lozinke za upravljanje tokenima: 'scrypt$<sol hex>$<hash hex>'.
   Lozinka sama nije u repozitoriju. Promjena: vidi README.md. */
const LOZINKA_HASH = 'scrypt$928caa206ee1df8fe74e8b799b0baae4$a909f04aef87a3e72d4460cc8ca957db1fed4380ae50cb544cd39d63a0ebc00f';

const MAX_PROMASAJA = 10;                 // pogrešnih lozinki po IP-u…
const PROZOR_PROMASAJA = 15 * 60 * 1000;  // …u 15 minuta, zatim 429
const LAST_USED_RAZMAK = 60 * 1000;       // lastUsed se zapisuje najviše jednom u minuti

/* Širina i visina iz JPEG zaglavlja (segment SOFn); null ako to nije JPEG. */
function jpegDimenzije(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xFF) return null;
    const m = buf[i + 1];
    if (m === 0xFF) { i++; continue; }                                   // popuna
    if (m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }    // markeri bez duljine
    if (m === 0xD9 || m === 0xDA) return null;                           // kraj / podaci prije SOF-a
    const duljina = buf.readUInt16BE(i + 2);
    if (duljina < 2) return null;
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      if (i + 9 > buf.length) return null;
      const visina = buf.readUInt16BE(i + 5), sirina = buf.readUInt16BE(i + 7);
      return sirina && visina ? { sirina: sirina, visina: visina } : null;
    }
    i += 2 + duljina;
  }
  return null;
}

module.exports = function registrirajSenzoriApi(app, opcije) {
  opcije = opcije || {};

  /* express iz adip-web/node_modules; test ga može proslijediti. */
  const express = opcije.express || require('express');

  const LOZINKA = opcije.lozinkaHash || process.env.SENZORI_LOZINKA_HASH || LOZINKA_HASH;
  const DATA_DIR = path.resolve(opcije.dataDir || path.join(__dirname, '..', '..', 'data', 'senzori'));
  const TOKENI_FILE = path.join(DATA_DIR, 'tokeni.json');
  const SLIKE_DIR = path.join(DATA_DIR, 'slike');
  const SLIKE_FILE = path.join(DATA_DIR, 'slike.json');
  const maxSlika = opcije.maxSlika || MAX_SLIKA;

  fs.mkdirSync(SLIKE_DIR, { recursive: true });

  /* ── pomoćne funkcije ─────────────────────────────── */

  function greska(res, kod, poruka) {
    return res.status(kod).json({ ok: false, error: poruka });
  }

  function sha256(s) {
    return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
  }

  /* Usporedba u konstantnom vremenu (oba niza iste duljine — hex hashevi). */
  function jednako(a, b) {
    const x = Buffer.from(String(a)), y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  }

  /* Klijentska IP adresa. Iza Apache proxyja ZADNJI unos X-Forwarded-For dodaje sam
     proxy (stvarna IP klijenta); prve unose klijent može lažirati pa ih ne koristimo. */
  function ipAdresa(req) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const dijelovi = xff.split(',').map(s => s.trim()).filter(Boolean);
      if (dijelovi.length) return dijelovi[dijelovi.length - 1];
    }
    return (req.socket && req.socket.remoteAddress) || '?';
  }

  function tekst(v, max) {
    return typeof v === 'string' ? v.slice(0, max || 200).replace(/[\r\n\t]/g, ' ') : '';
  }

  function zapisiAtomarno(datoteka, vrijednost) {
    const tmp = datoteka + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    fs.writeFileSync(tmp, typeof vrijednost === 'string' || Buffer.isBuffer(vrijednost) ? vrijednost : JSON.stringify(vrijednost, null, 2));
    fs.renameSync(tmp, datoteka);
  }

  /* ── lozinka + ograničenje pokušaja ───────────────── */

  const promasaji = new Map();   // ip → { n, od }

  function blokiran(ip) {
    const z = promasaji.get(ip);
    if (!z) return false;
    if (Date.now() - z.od > PROZOR_PROMASAJA) { promasaji.delete(ip); return false; }
    return z.n >= MAX_PROMASAJA;
  }

  function zabiljeziPromasaj(ip) {
    const sada = Date.now();
    const z = promasaji.get(ip);
    if (!z || sada - z.od > PROZOR_PROMASAJA) promasaji.set(ip, { n: 1, od: sada });
    else z.n++;
    if (promasaji.size > 10000) {   // zaštita memorije
      for (const [k, v] of promasaji) if (sada - v.od > PROZOR_PROMASAJA) promasaji.delete(k);
    }
  }

  function lozinkaIspravna(lozinka) {
    if (typeof lozinka !== 'string' || !lozinka || lozinka.length > 200) return false;
    const d = String(LOZINKA).split('$');
    if (d.length !== 3 || d[0] !== 'scrypt') return false;
    const ocekivano = Buffer.from(d[2], 'hex');
    if (!ocekivano.length) return false;
    const izracun = crypto.scryptSync(lozinka, Buffer.from(d[1], 'hex'), ocekivano.length);
    return crypto.timingSafeEqual(izracun, ocekivano);
  }

  /* Provjeri lozinku; pri neuspjehu pošalje 401/429 i vrati false. */
  function provjeriLozinku(req, res, lozinka) {
    const ip = ipAdresa(req);
    if (blokiran(ip)) {
      greska(res, 429, 'Previše pogrešnih pokušaja — pokušajte ponovno za 15 minuta.');
      return false;
    }
    if (!lozinkaIspravna(lozinka)) {
      zabiljeziPromasaj(ip);
      greska(res, 401, 'Pogrešna lozinka');
      return false;
    }
    return true;
  }

  function lozinkaIzZaglavlja(req) {
    const v = req.headers['x-senzori-lozinka'];
    return typeof v === 'string' ? v : '';
  }

  /* ── tokeni ───────────────────────────────────────── */

  function citajTokene() {
    try {
      const v = JSON.parse(fs.readFileSync(TOKENI_FILE, 'utf8'));
      return Array.isArray(v) ? v : [];
    } catch (e) {
      return [];
    }
  }

  function javniToken(t) {
    return { id: t.id, naziv: t.naziv, created: t.created, lastUsed: t.lastUsed || null };
  }

  /* Token iz Authorization: Bearer … → zapis iz tokeni.json ili null. */
  function nadjiToken(req) {
    const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization || '');
    if (!m) return null;
    const h = sha256(m[1]);
    let nadjen = null;
    for (const t of citajTokene()) if (typeof t.hash === 'string' && jednako(t.hash, h)) nadjen = t;
    return nadjen;
  }

  const zadnjiZapisKoristenja = new Map();   // id → ms

  function oznaciKoristenje(t) {
    const sada = Date.now();
    if (sada - (zadnjiZapisKoristenja.get(t.id) || 0) < LAST_USED_RAZMAK) return;
    zadnjiZapisKoristenja.set(t.id, sada);
    try {
      const svi = citajTokene();
      const z = svi.find(function (x) { return x.id === t.id; });
      if (!z) return;
      z.lastUsed = new Date(sada).toISOString();
      zapisiAtomarno(TOKENI_FILE, svi);
    } catch (e) {
      console.warn('[senzori] lastUsed nije zapisan:', e.message);
    }
  }

  function provjeriToken(req, res, next) {
    const t = nadjiToken(req);
    if (!t) return greska(res, 401, 'Nije dopušteno — neispravan ili nedostaje token.');
    req.senzoriToken = t;
    oznaciKoristenje(t);
    next();
  }

  /* Brisanje: valjani token ILI lozinka u X-Senzori-Lozinka. */
  function tokenIliLozinka(req, res, next) {
    const t = nadjiToken(req);
    if (t) { req.senzoriToken = t; oznaciKoristenje(t); return next(); }
    const loz = lozinkaIzZaglavlja(req);
    if (!loz) return greska(res, 401, 'Nije dopušteno — potreban je token ili lozinka.');
    if (provjeriLozinku(req, res, loz)) next();
  }

  /* ── slike ────────────────────────────────────────── */

  function citajSlike() {
    try {
      const v = JSON.parse(fs.readFileSync(SLIKE_FILE, 'utf8'));
      return Array.isArray(v) ? v : [];
    } catch (e) {
      return [];
    }
  }

  /* Putanja do slike. Id se provjerava regexom, pa putanja ne može izaći iz mape. */
  function putanjaSlike(id) {
    if (typeof id !== 'string' || !ID_SLIKE.test(id)) return null;
    return path.join(SLIKE_DIR, id + '.jpg');
  }

  /* Javni metapodaci — bez deviceId i tokenId. */
  function javnaSlika(s) {
    return {
      id: s.id,
      url: '/api/senzori/slike/' + s.id + '.jpg',
      od: s.od || null,
      do: s.do || null,
      primljeno: s.primljeno,
      uredaj: s.uredaj || '',
      deviceModel: s.deviceModel || '',
      appVersion: s.appVersion || '',
      sampleRateHz: s.sampleRateHz == null ? null : s.sampleRateHz,
      bytes: s.bytes || 0,
      sirina: s.sirina || null,
      visina: s.visina || null
    };
  }

  /* Briše sve datoteke u mapi slika koje nisu u popisu (starije od zadnjih 20, ostaci). */
  function pocistiSlike(popis) {
    const imena = new Set(popis.map(function (s) { return s.id + '.jpg'; }));
    for (const f of fs.readdirSync(SLIKE_DIR)) {
      if (!imena.has(f)) fs.rmSync(path.join(SLIKE_DIR, f), { force: true });
    }
  }

  /* unix ms → ISO; null ako vrijednost nije razumna. */
  function vrijeme(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 1e12 || n > 1e13) return null;
    return new Date(n).toISOString();
  }

  function noviId(ms) {
    const d = new Date(ms);
    const p = function (n) { return String(n).padStart(2, '0'); };
    return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + '_' +
      p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + '_' +
      crypto.randomBytes(3).toString('hex');
  }

  /* ── redoslijed u Express lancu ───────────────────────
     server.js ima globalni bodyParser.json() (100 kB) i statiku ispred modula.
     Ovi se middlewarei premještaju na sam početak lanca. */
  function naPocetak(opis) {
    try {
      const stog = app.router && app.router.stack;
      if (Array.isArray(stog) && stog.length > 1) stog.unshift(stog.pop());
    } catch (e) {
      console.warn('[senzori] ne mogu premjestiti ' + opis + ' na početak:', e.message);
    }
  }

  /* Ukinute rute starih verzija aplikacije: 410 odmah, prije bilo kakvog parsiranja
     tijela (stari /batch je slao i po 400 kB svake 2–3 s). */
  app.use(['/api/senzori/batch', '/api/senzori/upload', '/api/senzori/sesije'], function (req, res) {
    greska(res, 410, 'Server više ne prima mjerenja, samo slike (POST /api/senzori/slika). ' +
      'Nadogradite aplikaciju ADIP Senzori na verziju 1.7 ili noviju.');
  });
  naPocetak('ukinute rute');

  /* server.js poslužuje cijeli direktorij kao statiku (express.static(__dirname)),
     pa bi data/senzori/ (tokeni.json, slike.json s deviceId) bio javno dostupan.
     Blokada ide na sam početak lanca, ispred statike. Slike idu preko API-ja. */
  app.use('/data/senzori', function (req, res) { res.status(404).send('Not found'); });
  naPocetak('blokadu data/senzori');

  const jsonMali = express.json({ limit: '10kb' });
  const jpegTijelo = express.raw({ type: 'image/jpeg', limit: opcije.slikaLimit || MAX_BAJTOVA });

  /* ── rute ─────────────────────────────────────────── */

  app.get('/api/senzori/status', function (req, res) {
    res.json({ ok: true, service: 'adip-senzori', version: 3, slike: true, maxSlika: maxSlika, time: new Date().toISOString() });
  });

  /* ── upravljanje tokenima (lozinka) ── */

  app.post('/api/senzori/tokeni', jsonMali, function (req, res) {
    const b = req.body || {};
    if (!provjeriLozinku(req, res, b.lozinka)) return;
    const naziv = tekst(b.naziv, 100).trim() || 'Bez naziva';
    try {
      const svi = citajTokene();
      const token = crypto.randomBytes(32).toString('hex');
      let id;
      do { id = crypto.randomBytes(4).toString('hex'); } while (svi.some(function (t) { return t.id === id; }));
      const zapis = { id: id, naziv: naziv, hash: sha256(token), created: new Date().toISOString(), lastUsed: null };
      svi.push(zapis);
      zapisiAtomarno(TOKENI_FILE, svi);
      res.json({ ok: true, token: token, id: id, naziv: naziv, created: zapis.created });
    } catch (e) {
      console.error('[senzori] zapis tokena nije uspio:', e);
      greska(res, 500, 'Zapis tokena nije uspio (' + (e.code || e.message) + ').');
    }
  });

  app.get('/api/senzori/tokeni', function (req, res) {
    if (!provjeriLozinku(req, res, lozinkaIzZaglavlja(req))) return;
    res.json({ ok: true, tokeni: citajTokene().map(javniToken) });
  });

  app.delete('/api/senzori/tokeni/:id', function (req, res) {
    if (!provjeriLozinku(req, res, lozinkaIzZaglavlja(req))) return;
    try {
      const svi = citajTokene();
      const ostali = svi.filter(function (t) { return t.id !== req.params.id; });
      if (ostali.length === svi.length) return greska(res, 404, 'Token ne postoji.');
      zapisiAtomarno(TOKENI_FILE, ostali);
      zadnjiZapisKoristenja.delete(req.params.id);
      res.json({ ok: true });
    } catch (e) {
      greska(res, 500, 'Opoziv nije uspio (' + (e.code || e.message) + ').');
    }
  });

  /* Provjera tokena iz aplikacije (aplikacija je zove prije svakog slanja slike). */
  app.get('/api/senzori/token', provjeriToken, function (req, res) {
    const t = req.senzoriToken;
    res.json({ ok: true, id: t.id, naziv: t.naziv, created: t.created });
  });

  /* ── slike ── */

  /* Nova slika. Token se provjerava prije čitanja tijela; zatim se JPEG provjeri
     (početak, kraj, dimenzije), spremi, a popis se skrati na zadnjih maxSlika. */
  app.post('/api/senzori/slika', provjeriToken, function (req, res) {
    jpegTijelo(req, res, function (err) {
      if (err) {
        if (err.type === 'entity.too.large') return greska(res, 413, 'Slika je veća od dopuštenog (2 MB).');
        return greska(res, 400, 'Neispravno tijelo zahtjeva: ' + err.message);
      }
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || !buf.length) {
        return greska(res, 415, 'Očekuje se JPEG slika u tijelu (Content-Type: image/jpeg).');
      }
      const dim = jpegDimenzije(buf);
      if (!dim || buf[buf.length - 2] !== 0xFF || buf[buf.length - 1] !== 0xD9) {
        return greska(res, 400, 'Tijelo nije ispravna JPEG slika.');
      }
      const q = req.query || {};
      const sada = Date.now();
      const sr = Number(q.sampleRateHz);
      const zapis = {
        id: noviId(sada),
        primljeno: new Date(sada).toISOString(),
        od: vrijeme(q.od),
        do: vrijeme(q.do),
        uredaj: req.senzoriToken.naziv || '',
        tokenId: req.senzoriToken.id,
        deviceId: tekst(q.deviceId, 64),
        deviceModel: tekst(q.deviceModel, 100),
        appVersion: tekst(q.appVersion, 50),
        sampleRateHz: Number.isFinite(sr) && sr > 0 ? sr : null,
        bytes: buf.length,
        sirina: dim.sirina,
        visina: dim.visina
      };
      try {
        zapisiAtomarno(putanjaSlike(zapis.id), buf);
        const popis = [zapis].concat(citajSlike()).slice(0, maxSlika);
        zapisiAtomarno(SLIKE_FILE, popis);
        pocistiSlike(popis);
        res.json({ ok: true, id: zapis.id, url: '/api/senzori/slike/' + zapis.id + '.jpg', broj: popis.length });
      } catch (e) {
        console.error('[senzori] zapis slike nije uspio:', e);
        greska(res, 500, 'Zapis slike nije uspio (' + (e.code || e.message) + ').');
      }
    });
  });

  app.get('/api/senzori/slike', function (req, res) {
    res.set('Cache-Control', 'no-cache');
    res.json({ ok: true, maxSlika: maxSlika, slike: citajSlike().map(javnaSlika) });
  });

  /* Slika se ne mijenja (svaki upload dobiva novi id), pa se smije trajno keširati. */
  app.get('/api/senzori/slike/:datoteka', function (req, res) {
    const m = /^(.+)\.jpg$/.exec(req.params.datoteka);
    const p = m && putanjaSlike(m[1]);
    if (!p || !fs.existsSync(p)) return greska(res, 404, 'Slika ne postoji.');
    // root + samo ime datoteke: sendFile inače odbija putanje s mapom koja počinje točkom
    res.sendFile(path.basename(p), { root: SLIKE_DIR, maxAge: '365d', immutable: true, headers: { 'Content-Type': 'image/jpeg' } });
  });

  app.delete('/api/senzori/slike/:id', tokenIliLozinka, function (req, res) {
    const p = putanjaSlike(req.params.id);
    if (!p) return greska(res, 400, 'Neispravan id slike.');
    try {
      const popis = citajSlike();
      const ostale = popis.filter(function (s) { return s.id !== req.params.id; });
      if (ostale.length === popis.length && !fs.existsSync(p)) return greska(res, 404, 'Slika ne postoji.');
      zapisiAtomarno(SLIKE_FILE, ostale);
      fs.rmSync(p, { force: true });
      res.json({ ok: true });
    } catch (e) {
      greska(res, 500, 'Brisanje nije uspjelo (' + (e.code || e.message) + ').');
    }
  });

  console.log('[senzori] API (slike) registriran → ' + DATA_DIR);
};

module.exports.jpegDimenzije = jpegDimenzije;
