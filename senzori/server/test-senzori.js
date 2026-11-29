/* Dimni test za senzori-api.js (verzija 3: slike) — pokretanje (iz korijena adip-web):
     node senzori/server/test-senzori.js
   express i body-parser se uzimaju iz node_modules ove stranice (ili ADIP_WEB=/put). */
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');

const WEB = process.env.ADIP_WEB || path.join(__dirname, '..', '..');
const iz = function (ime) { return require(require.resolve(ime, { paths: [WEB] })); };
const express = iz('express');
const bodyParser = iz('body-parser');

const crypto = require('crypto');
const LOZINKA = 'test-lozinka';
const sol = crypto.randomBytes(16);
const lozinkaHash = 'scrypt$' + sol.toString('hex') + '$' + crypto.scryptSync(LOZINKA, sol, 32).toString('hex');
// korijen u mapi s točkom: sendFile mora raditi i kad putanja sadrži takvu mapu (npr. .claude/worktrees)
const korijen = fs.mkdtempSync(path.join(os.tmpdir(), '.senzori-test-'));
const dataDir = path.join(korijen, 'data', 'senzori');
const MAX = 3;   // u testu se pamte 3 slike (na serveru 20)

/* Ispravan JPEG 24 × 12 px (701 B). */
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAMABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDzX+yLn/nrZ/8AgbD/APFUf2Rc/wDPWz/8DYf/AIqqVFdl49vxOTlqfzfh/wAEu/2Rc/8APWz/APA2H/4qiqVFF49vxDlqfzfh/wAE/9k=',
  'base64');

let prolaz = 0;
function ok(uvjet, opis) { assert.ok(uvjet, opis); prolaz++; console.log('  ✓ ' + opis); }

async function main() {
  const api = require('./senzori-api');
  const dim = api.jpegDimenzije(JPEG);
  ok(dim && dim.sirina === 24 && dim.visina === 12, 'jpegDimenzije čita 24 × 12');
  ok(api.jpegDimenzije(Buffer.from('nije slika')) === null, 'jpegDimenzije odbija ne-JPEG');

  const app = express();
  app.use(bodyParser.json());         // kao u server.js (limit 100 kB)
  app.use(express.static(korijen));   // kao u server.js: cijeli korijen je statika, ispred modula
  api(app, { dataDir: dataDir, express: express, lozinkaHash: lozinkaHash, maxSlika: MAX, slikaLimit: 50 * 1024 });
  const srv = await new Promise(function (r) { const s = app.listen(0, function () { r(s); }); });
  const B = 'http://127.0.0.1:' + srv.address().port + '/api/senzori';
  const json = function (o, h) { return { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, h || {}), body: JSON.stringify(o) }; };
  const slika = function (tijelo, h, q) {
    return fetch(B + '/slika' + (q || '?od=1795291200000&do=1795294800000&sampleRateHz=50&deviceModel=Test%20Phone&appVersion=1.7&deviceId=abcd1234'),
      { method: 'POST', headers: Object.assign({ 'Content-Type': 'image/jpeg' }, h || {}), body: tijelo });
  };
  const slikeNaDisku = function () { return fs.readdirSync(path.join(dataDir, 'slike')).sort(); };

  try {
    let r = await fetch(B + '/status'); let j = await r.json();
    ok(r.status === 200 && j.ok && j.version === 3 && j.slike === true, 'status: verzija 3, slike');

    /* ── tokeni ── */
    r = await fetch(B + '/tokeni', json({ lozinka: 'krivo', naziv: 'x' }));
    ok(r.status === 401, 'kriva lozinka → 401');
    r = await fetch(B + '/tokeni', json({ lozinka: LOZINKA, naziv: 'Opservatorij' }));
    j = await r.json();
    ok(r.status === 200 && /^[0-9a-f]{64}$/.test(j.token), 'novi token uz lozinku');
    const auth = { Authorization: 'Bearer ' + j.token };
    const tokenId = j.id;
    r = await fetch(B + '/token', { headers: auth }); j = await r.json();
    ok(j.ok && j.naziv === 'Opservatorij', 'GET /token s ispravnim tokenom');
    r = await fetch(B + '/token', { headers: { Authorization: 'Bearer krivo' } });
    ok(r.status === 401, 'GET /token s nevaljanim → 401');

    /* ── slanje slike: odbijanja ── */
    r = await slika(JPEG);
    ok(r.status === 401, 'slika bez tokena → 401');
    ok(slikeNaDisku().length === 0, '…i ništa nije spremljeno');
    r = await slika(JPEG, Object.assign({ 'Content-Type': 'application/octet-stream' }, auth));
    ok(r.status === 415, 'krivi Content-Type → 415');
    r = await slika(Buffer.from('ovo nije jpeg'), auth);
    ok(r.status === 400, 'tijelo koje nije JPEG → 400');
    r = await slika(JPEG.subarray(0, JPEG.length - 2), auth);
    ok(r.status === 400, 'odrezan JPEG (bez FFD9) → 400');
    r = await slika(Buffer.concat([JPEG.subarray(0, JPEG.length - 2), Buffer.alloc(60 * 1024), Buffer.from([0xFF, 0xD9])]), auth);
    ok(r.status === 413, 'prevelika slika → 413');
    ok(slikeNaDisku().length === 0, '…i ništa nije spremljeno');

    /* ── ispravna slika ── */
    r = await slika(JPEG, auth); j = await r.json();
    ok(r.status === 200 && j.ok && /^\d{8}_\d{6}_[0-9a-f]{6}$/.test(j.id) && j.broj === 1, 'ispravna slika spremljena');
    const prva = j.id;
    r = await fetch(B + '/slike'); j = await r.json();
    const s0 = j.slike[0];
    ok(r.headers.get('cache-control') === 'no-cache' && j.maxSlika === MAX, 'popis: no-cache, maxSlika');
    ok(j.slike.length === 1 && s0.id === prva && s0.sirina === 24 && s0.visina === 12 && s0.bytes === JPEG.length, 'popis: id, dimenzije, veličina');
    ok(s0.od === new Date(1795291200000).toISOString() && s0.do === new Date(1795294800000).toISOString() && s0.sampleRateHz === 50, 'popis: od, do, Hz');
    ok(s0.uredaj === 'Opservatorij' && s0.deviceModel === 'Test Phone' && s0.appVersion === '1.7', 'popis: naziv tokena, model, verzija');
    ok(!('deviceId' in s0) && !('tokenId' in s0), 'popis ne otkriva deviceId ni tokenId');

    r = await fetch('http://127.0.0.1:' + srv.address().port + s0.url);
    const bajtovi = Buffer.from(await r.arrayBuffer());
    ok(r.status === 200 && r.headers.get('content-type') === 'image/jpeg' && bajtovi.equals(JPEG), 'GET slike vraća iste bajtove');
    ok(/max-age=31536000/.test(r.headers.get('cache-control')) && /immutable/.test(r.headers.get('cache-control')), 'slika se trajno kešira');
    r = await fetch(B + '/slike/nepostoji.jpg'); ok(r.status === 404, 'nepostojeća slika → 404');
    r = await fetch(B + '/slike/..%2F..%2Ftokeni.json'); ok(r.status === 404, 'izlazak iz mape → 404');

    /* ── pamti se samo zadnjih MAX ── */
    const id = [prva];
    for (let i = 0; i < 4; i++) { r = await slika(JPEG, auth); j = await r.json(); id.unshift(j.id); }
    r = await fetch(B + '/slike'); j = await r.json();
    ok(j.slike.length === MAX && j.slike.map(function (s) { return s.id; }).join() === id.slice(0, MAX).join(), 'popis drži zadnjih ' + MAX + ', najnovija prva');
    ok(slikeNaDisku().join() === id.slice(0, MAX).map(function (x) { return x + '.jpg'; }).sort().join(), 'na disku su samo te ' + MAX + ' slike');

    /* ── data/senzori nije javno ── */
    const korijenUrl = 'http://127.0.0.1:' + srv.address().port;
    r = await fetch(korijenUrl + '/data/senzori/slike.json'); ok(r.status === 404, 'data/senzori/slike.json nije javan');
    r = await fetch(korijenUrl + '/data/senzori/tokeni.json'); ok(r.status === 404, 'data/senzori/tokeni.json nije javan');
    r = await fetch(korijenUrl + '/data/senzori/slike/' + id[0] + '.jpg'); ok(r.status === 404, 'slika nije dostupna kao statika');

    /* ── ukinute rute starih verzija: 410 prije parsiranja (i za tijelo > 100 kB) ── */
    const veliko = JSON.stringify({ sessionId: 's', rows: new Array(30000).fill([1, 0.1, 0.2, 9.8, null, null, null, null]) });
    ok(veliko.length > 400 * 1024, 'stari /batch paket ima > 400 kB');
    r = await fetch(B + '/batch', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, auth), body: veliko });
    j = await r.json();
    ok(r.status === 410 && /1\.7/.test(j.error), 'POST /batch → 410 (ne 413), poruka traži nadogradnju');
    r = await fetch(B + '/upload', { method: 'POST', headers: auth, body: 'x' }); ok(r.status === 410, 'POST /upload → 410');
    r = await fetch(B + '/sesije'); ok(r.status === 410, 'GET /sesije → 410');
    r = await fetch(B + '/sesije/adip_1/csv'); ok(r.status === 410, 'GET /sesije/:id/csv → 410');

    /* ── brisanje ── */
    r = await fetch(B + '/slike/' + id[0], { method: 'DELETE' }); ok(r.status === 401, 'brisanje bez autorizacije → 401');
    r = await fetch(B + '/slike/' + id[0], { method: 'DELETE', headers: { 'X-Senzori-Lozinka': 'krivo' } }); ok(r.status === 401, 'brisanje s krivom lozinkom → 401');
    r = await fetch(B + '/slike/' + id[0], { method: 'DELETE', headers: { 'X-Senzori-Lozinka': LOZINKA } }); j = await r.json();
    ok(j.ok, 'brisanje uz lozinku');
    r = await fetch(B + '/slike'); j = await r.json();
    ok(j.slike.length === MAX - 1 && j.slike[0].id === id[1], 'obrisana slika nestala s popisa');
    r = await fetch(B + '/slike/' + id[0] + '.jpg'); ok(r.status === 404, '…i s diska');

    /* ── opozvan token ── */
    r = await fetch(B + '/tokeni/' + tokenId, { method: 'DELETE', headers: { 'X-Senzori-Lozinka': LOZINKA } });
    ok((await r.json()).ok, 'opoziv tokena uz lozinku');
    r = await slika(JPEG, auth); ok(r.status === 401, 'slika s opozvanim tokenom → 401');
    r = await fetch(B + '/token', { headers: auth }); ok(r.status === 401, 'GET /token s opozvanim → 401');

    console.log('\nSve provjere prošle (' + prolaz + ').');
  } finally {
    srv.close();
    fs.rmSync(korijen, { recursive: true, force: true });
  }
}

main().catch(function (e) { console.error('\n✗ ' + (e && e.message)); process.exit(1); });
