/* CARMELO: radio odjeci meteora s antene na Pulskoj Zvjezdarnici.
 *
 * Izvor (astrofiliabologna.it) nema API, HTTPS ni adresu za pojedinu postaju: graf se
 * dobiva tek slanjem obrasca. Zato ga dohvaća server, najviše jednom dnevno, a
 * rezultat čuva u tmp/carmelo.json da ga ni restart aplikacije ne dohvaća ponovno.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const IZVOR = 'http://www.astrofiliabologna.it/elenco_carmelo';
const POSTAJA = 'AAD - Rijeka (CRO)';
const DATOTEKA = path.join(__dirname, '..', 'tmp', 'carmelo.json');
const DAN = 24 * 3600 * 1000;
const PONOVI = 3600 * 1000; // nakon neuspjelog dohvata
const MAX_BAJTOVA = 5e6;    // stranica inače ima oko 70 kB
const MAX_DOGADAJA = 5000;  // inače ih je oko 200

// Izvor ide nezaštićenim HTTP-om: prolaze samo brojevi u smislenim granicama.
const izmedu = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const ispravan = ([v, p, n, t]) => izmedu(v, Date.now() - 30 * DAN, Date.now() + DAN) &&
    izmedu(p, -250, 50) && (n === null || izmedu(n, -250, 50)) && izmedu(t, 0, 3600000);

/** Bokeh stupac (običan niz ili base64 float64, little-endian) s točno n vrijednosti. */
function stupac(v, n) {
    let niz = v;
    if (!Array.isArray(v)) {
        if (!v || v.dtype !== 'float64' || typeof v.__ndarray__ !== 'string' ||
            v.__ndarray__.length !== Math.ceil(n * 8 / 3) * 4) throw new Error('Neispravan stupac');
        const b = Buffer.from(v.__ndarray__, 'base64');
        niz = Array.from({ length: b.length / 8 }, (_, i) => b.readDoubleLE(i * 8));
    }
    if (niz.length !== n) throw new Error('Neispravan stupac');
    return niz;
}

/** Broj redaka izvora; granica vrijedi i za sve stupce jer stupac() traži istu duljinu. */
function brojRedaka(izvor) {
    if (!Array.isArray(izvor.file) || izvor.file.length > MAX_DOGADAJA) throw new Error('Neispravan popis događaja');
    return izvor.file.length;
}

/** HTML s grafovima -> [[vrijeme ms UTC, snaga dBm, šum dBm, trajanje ms], ...] */
function procitaj(html) {
    const izvori = [...html.matchAll(/docs_json = '(.*?)';\r?\n/g)]
        .map(m => JSON.parse(m[1].replace(/\\(['\\])/g, '$1')))
        .flatMap(d => Object.values(d))
        .flatMap(d => d.roots.references)
        .filter(r => r.type === 'ColumnDataSource')
        .map(r => r.attributes.data);
    const snaga = izvori.find(d => d.max_power);
    const sum = izvori.find(d => d.noise);
    if (!snaga || !sum) throw new Error('Na stranici nema grafova');
    const n = brojRedaka(snaga), nSum = brojRedaka(sum);
    if (stupac(snaga.observator, n).some(o => o !== POSTAJA)) throw new Error('Podaci druge postaje');

    const sumovi = stupac(sum.noise, nSum);
    const sumPoDatoteci = new Map(sum.file.map((f, i) => [f, sumovi[i]]));
    const p = stupac(snaga.max_power, n), t = stupac(snaga.durata, n);
    const dogadaji = stupac(snaga.date_event, n).map((v, i) => {
        const s = sumPoDatoteci.get(snaga.file[i]);
        return [v, p[i], s === undefined ? null : s, t[i]];
    }).filter(ispravan);
    if (!dogadaji.length) throw new Error('Nema ispravnih događaja');
    return dogadaji;
}

/** Tekst odgovora, uz prekid čim prijeđe MAX_BAJTOVA. */
async function tekst(odgovor) {
    if (!odgovor.ok) throw new Error('HTTP ' + odgovor.status);
    const dijelovi = [];
    let ukupno = 0;
    for await (const dio of odgovor.body) {
        ukupno += dio.length;
        if (ukupno > MAX_BAJTOVA) throw new Error('Prevelik odgovor');
        dijelovi.push(dio);
    }
    return Buffer.concat(dijelovi).toString('utf8');
}

async function dohvati() {
    const signal = AbortSignal.timeout(20000);
    const obrazac = await fetch(IZVOR, { signal });
    const token = (await tekst(obrazac)).match(/name="csrf_token" value="([^"]+)"/);
    if (!token) throw new Error('Obrazac nije dostupan');
    const odgovor = await fetch(IZVOR, {
        method: 'POST',
        signal,
        headers: { Cookie: obrazac.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') },
        body: new URLSearchParams({ csrf_token: token[1], star: POSTAJA, btn: 'Grafica osservazioni' })
    });
    return { dohvaceno: Date.now(), dogadaji: procitaj(await tekst(odgovor)) };
}

module.exports = function (app) {
    let podaci = null, uTijeku = null, iduciPokusaj = 0;
    try { podaci = JSON.parse(fs.readFileSync(DATOTEKA, 'utf8')); } catch (e) { /* još nije dohvaćeno */ }

    function osvjezi() {
        iduciPokusaj = Date.now() + PONOVI;
        return dohvati().then(novo => {
            podaci = novo;
            fs.mkdirSync(path.dirname(DATOTEKA), { recursive: true });
            fs.writeFileSync(DATOTEKA, JSON.stringify(novo));
        }).catch(e => console.error('CARMELO:', e.message));
    }

    app.get('/api/carmelo', async (req, res) => {
        const zastarjelo = () => !podaci || Date.now() - podaci.dohvaceno > DAN;
        if (zastarjelo() && !uTijeku && Date.now() >= iduciPokusaj) {
            uTijeku = osvjezi().finally(() => { uTijeku = null; });
        }
        if (uTijeku) await uTijeku;
        // Kad izvor ne radi, ostaju zadnji poznati podaci (stranica prikazuje datum dohvata).
        if (!podaci) return res.status(503).json({ success: false });
        res.set('Cache-Control', 'public, max-age=3600').json(podaci);
    });
};
module.exports.procitaj = procitaj;
