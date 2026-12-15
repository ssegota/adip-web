#!/usr/bin/env node
/* Test poveznica »Podijeli« (js/main.js): svaka slika iz data/*.json mora dobiti
 * poveznicu na postojeću stranicu galerije u kojoj je stvarno prikazana.
 *   node scripts/test-podijeli.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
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
    });
});
assert.strictEqual(at('http://localhost:3000/').shareUrl('/downloads.html', 'datoteka', 5), 'http://localhost:3000/downloads.html?datoteka=5');
console.log(`OK: ${list.length} slika × 3 jezika`);
