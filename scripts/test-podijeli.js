#!/usr/bin/env node
/* Test poveznica »Podijeli«: svaka slika iz data/*.json mora dobiti poveznicu na
 * postojeću stranicu galerije u kojoj je stvarno prikazana (js/main.js), a pretpregled
 * te poveznice njezinu sliku (lib/share-preview.js).
 *   node scripts/test-podijeli.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const sharePreview = require('../lib/share-preview');

const ROOT = path.join(__dirname, '..');
// HTML koji server vrati za poveznicu; null = obična stranica
const preview = href => {
    const url = new URL(href);
    let html = null;
    const res = { set: () => res, type: () => res, send: h => { html = h; } };
    sharePreview({ method: 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams) }, res, () => { });
    return html;
};
const stem = p => path.parse(p).name;
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const section = read('js/main.js').split('// ==================== Podijeli ====================')[1].split('// ==================== Lightbox Gallery')[0];
const at = href => {
    const ctx = vm.createContext({ URL, URLSearchParams, location: new URL(href) });
    vm.runInContext(section, ctx);
    return ctx;
};

const gallery = JSON.parse(read('data/galerija.json'));
const list = Object.values(gallery.astrofotografija).flat().map(i => [i.src, 'astrofotografija.html']);
['povijest', 'posjete', 'ostalo'].forEach(k => gallery[k].forEach(i => list.push([i.src, `galerija-${k}.html`])));
JSON.parse(read('data/aktivnosti.json')).forEach(a => (a.images || []).forEach(src => list.push([src, 'galerija-aktivnosti.html'])));

['', 'en/', 'it/'].forEach(lang => {
    const from = at(`http://www.adip.hr/${lang}index.html?slika=staro#x`);
    list.forEach(([src, page]) => {
        const url = from.imageShareUrl(src);
        assert(url.startsWith(`https://www.adip.hr/${lang}${page}?slika=`), url);
        assert(fs.existsSync(path.join(ROOT, lang, page)), page);
        const opened = at(url);
        assert.strictEqual(opened.takeSharedImage(['galerija/druga.jpg', src]), 1, url);
        assert.strictEqual(opened.takeSharedImage([src]), -1, 'otvara se samo jednom');
        const image = /property="og:image" content="https:\/\/adip\.hr\/([^"]+)"/.exec(preview(url));
        assert(image, 'bez slike: ' + url);
        const file = decodeURIComponent(image[1].replace(/&amp;/g, '&'));
        assert.strictEqual(stem(file), stem(src));
        assert(fs.statSync(path.join(ROOT, file)).size <= 600 * 1024, file);
    });
});
assert.strictEqual(at('http://localhost:3000/').shareUrl('/downloads.html', 'datoteka', 5), 'http://localhost:3000/downloads.html?datoteka=5');
JSON.parse(read('data/downloads.json')).forEach(f => {
    const html = preview(`https://adip.hr/en/downloads.html?datoteka=${f.id}`);
    assert(/property="og:image"/.test(html) && /property="og:title" content="[^"]/.test(html), f.title);
});
['astrofotografija.html?slika=../server.js', 'astrofotografija.html?slika="><script>', 'downloads.html?datoteka=1', 'astrofotografija.html', 'index.html?slika=x']
    .forEach(p => assert.strictEqual(preview('https://adip.hr/' + p), null, p));
console.log(`OK: ${list.length} slika × 3 jezika`);
