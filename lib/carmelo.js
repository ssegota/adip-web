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

/** Bokeh stupac: običan niz ili base64 (float64, little-endian). */
function stupac(v) {
    if (Array.isArray(v)) return v;
    if (!v || v.dtype !== 'float64') throw new Error('Nepoznat zapis stupca');
    const b = Buffer.from(v.__ndarray__, 'base64');
    return Array.from({ length: b.length / 8 }, (_, i) => b.readDoubleLE(i * 8));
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
    if (snaga.observator.some(o => o !== POSTAJA)) throw new Error('Podaci druge postaje');

    const sumPoDatoteci = new Map(sum.file.map((f, i) => [f, stupac(sum.noise)[i]]));
    const p = stupac(snaga.max_power), t = stupac(snaga.durata);
    return stupac(snaga.date_event).map((v, i) => {
        const n = sumPoDatoteci.get(snaga.file[i]);
        return [v, p[i], n === undefined ? null : n, t[i]];
    });
}

async function dohvati() {
    const signal = AbortSignal.timeout(20000);
    const obrazac = await fetch(IZVOR, { signal });
    const token = (await obrazac.text()).match(/name="csrf_token" value="([^"]+)"/);
    if (!obrazac.ok || !token) throw new Error('Obrazac nije dostupan');
    const odgovor = await fetch(IZVOR, {
        method: 'POST',
        signal,
        headers: { Cookie: obrazac.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') },
        body: new URLSearchParams({ csrf_token: token[1], star: POSTAJA, btn: 'Grafica osservazioni' })
    });
    if (!odgovor.ok) throw new Error('HTTP ' + odgovor.status);
    return { dohvaceno: Date.now(), dogadaji: procitaj(await odgovor.text()) };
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
