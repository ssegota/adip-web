#!/usr/bin/env node
/* SEO zaglavlje i sitemap: `node scripts/seo-head.js` (ponovo pokrenuti kad se doda stranica).
   U <head> svake javne stranice upisuje blok <!-- SEO -->…<!-- /SEO -->: canonical, hreflang
   (hr/en/it), Open Graph za pretpregled linka (WhatsApp, Facebook) i opis ako ga nema.
   Zatim iz istih stranica slaže sitemap.xml. Blok se svaki put zamijeni, pa je ponovno
   pokretanje sigurno. */
'use strict';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SITE = 'https://adip.hr';
const IMAGE = SITE + '/background.jpg';
const LANGS = ['hr', 'en', 'it'];
const LOCALE = { hr: 'hr_HR', en: 'en_GB', it: 'it_IT' };
const SKIP = /^(sites|node|games|admin|user|senzori|galerija-slika|data|node_modules)\/|(^|\/)(user|404)\.html$/;

// Opisi stranica koje ga nisu imale (ključ = putanja bez /en/ ili /it/)
const DESC = {
    'downloads.html': {
        hr: 'Preuzimanja Astronomskog društva "Istra" Pula: plime i oseke, efemeride, publikacije i drugi materijali u PDF-u.',
        en: 'Downloads from the Astronomical Society "Istra" Pula: tide tables, ephemerides, publications and other PDF materials.',
        it: 'Download della Società astronomica "Istra" Pola: tabelle delle maree, effemeridi, pubblicazioni e altri materiali in PDF.'
    },
    'radovi.html': {
        hr: 'Znanstveni i stručni radovi članova Astronomskog društva "Istra" Pula i Pulske zvjezdarnice.',
        en: 'Scientific and professional papers by members of the Astronomical Society "Istra" Pula and the Pula Observatory.',
        it: 'Articoli scientifici e professionali dei membri della Società astronomica "Istra" Pola e dell\'Osservatorio di Pola.'
    },
    'servisi.html': {
        hr: 'Korisni astronomski servisi Pulske zvjezdarnice: Sunce, Mjesec, sateliti, plima i objekti vidljivi s Monte Zara.',
        en: 'Useful astronomy services of the Pula Observatory: Sun, Moon, satellites, tides and objects visible from Monte Zaro.',
        it: 'Servizi astronomici dell\'Osservatorio di Pola: Sole, Luna, satelliti, maree e oggetti visibili da Monte Zaro.'
    },
    'servisi/visible.html': {
        hr: 'Popis nebeskih objekata vidljivih noćas s Pulske zvjezdarnice.',
        en: 'List of celestial objects visible tonight from the Pula Observatory.',
        it: 'Elenco degli oggetti celesti visibili stanotte dall\'Osservatorio di Pola.'
    },
    'servisi/moon/index.html': { hr: 'Interaktivna karta Mjeseca.', en: 'Interactive map of the Moon.', it: 'Mappa interattiva della Luna.' },
    'pravila-privatnosti.html': {
        hr: 'Pravila privatnosti web stranice Astronomskog društva "Istra" Pula: koje podatke stranica koristi i zašto.',
        en: 'Privacy policy of the Astronomical Society "Istra" Pula website: what data the site uses and why.',
        it: 'Informativa sulla privacy del sito della Società astronomica "Istra" Pola: quali dati usa il sito e perché.'
    },
    'uvjeti-koristenja.html': {
        hr: 'Uvjeti korištenja web stranice i sadržaja Astronomskog društva "Istra" Pula.',
        en: 'Terms of use of the Astronomical Society "Istra" Pula website and its content.',
        it: 'Condizioni d\'uso del sito e dei contenuti della Società astronomica "Istra" Pola.'
    },
    'povijest-zvjezdarnice/mornaricka-knjiznica.html': {
        hr: 'Mornarička knjižnica u Puli i njezina veza s Hidrografskim zavodom i zvjezdarnicom na Monte Zaru.',
        en: 'The Naval Library in Pula and its link with the Hydrographic Office and the observatory on Monte Zaro.',
        it: 'La Biblioteca della Marina di Pola e il suo legame con l\'Ufficio idrografico e l\'osservatorio di Monte Zaro.'
    },
    'povijest-zvjezdarnice/povijesne-licnosti.html': {
        hr: 'Povijesne ličnosti povezane s Pulskom zvjezdarnicom i Hidrografskim zavodom.',
        en: 'Historical figures connected with the Pula Observatory and the Hydrographic Office.',
        it: 'Personaggi storici legati all\'Osservatorio di Pola e all\'Ufficio idrografico.'
    },
    'povijest-zvjezdarnice/povijesne-licnosti/barun-ivo-benko-von-boinik.html': {
        hr: 'Barun Ivo Benko von Boinik i njegova veza s pulskom zvjezdarnicom.',
        en: 'Baron Ivo Benko von Boinik and his connection with the Pula observatory.',
        it: 'Il barone Ivo Benko von Boinik e il suo legame con l\'osservatorio di Pola.'
    },
    'povijest-zvjezdarnice/povijesne-licnosti/johann-palisa.html': {
        hr: 'Johann Palisa, astronom koji je s pulske zvjezdarnice otkrivao asteroide.',
        en: 'Johann Palisa, the astronomer who discovered asteroids from the Pula observatory.',
        it: 'Johann Palisa, l\'astronomo che scoprì asteroidi dall\'osservatorio di Pola.'
    },
    'povijest-zvjezdarnice/povijesne-licnosti/viceadmiral-wilhelm-von-tegetthoff.html': {
        hr: 'Viceadmiral Wilhelm von Tegetthoff i njegova veza s Pulom i zvjezdarnicom.',
        en: 'Vice Admiral Wilhelm von Tegetthoff and his connection with Pula and the observatory.',
        it: 'Il viceammiraglio Wilhelm von Tegetthoff e il suo legame con Pola e l\'osservatorio.'
    },
    'povijest-zvjezdarnice/stari-instrumenti.html': {
        hr: 'Stari astronomski i hidrografski instrumenti Pulske zvjezdarnice.',
        en: 'Historical astronomical and hydrographic instruments of the Pula Observatory.',
        it: 'Strumenti astronomici e idrografici storici dell\'Osservatorio di Pola.'
    },
    'povijest-zvjezdarnice/zvjezdarnica-nekada.html': {
        hr: 'Kako je izgledala zvjezdarnica na Monte Zaru u vrijeme austro-ugarskog Hidrografskog zavoda.',
        en: 'What the Monte Zaro observatory looked like in the time of the Austro-Hungarian Hydrographic Office.',
        it: 'Com\'era l\'osservatorio di Monte Zaro ai tempi dell\'Ufficio idrografico austro-ungarico.'
    }
};

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const split = f => { const m = /^(en|it)\/(.*)$/.exec(f); return m ? [m[1], m[2]] : ['hr', f]; };
const url = f => SITE + '/' + f.replace(/(^|\/)index\.html$/, '$1');

const files = execSync('git ls-files "*.html"', { cwd: ROOT, encoding: 'utf8' }).split('\n')
    .filter(f => f && !SKIP.test(f) && fs.existsSync(path.join(ROOT, f)));
const exists = new Set(files);

for (const f of files) {
    const file = path.join(ROOT, f);
    let html = fs.readFileSync(file, 'utf8').replace(/\n?[ \t]*<!-- SEO -->[\s\S]*?<!-- \/SEO -->/, '');
    const [lang, base] = split(f);
    const title = ((/<title>([\s\S]*?)<\/title>/.exec(html) || [])[1] || '').replace(/\s+/g, ' ').trim();
    const hasDesc = /<meta\s+name="description"/.test(html);
    const desc = hasDesc
        ? (/<meta\s+name="description"\s+content="([^"]*)"/.exec(html) || [])[1]
        : (DESC[base] || {})[lang];
    const alts = LANGS.map(l => [l, l === 'hr' ? base : `${l}/${base}`]).filter(([, p]) => exists.has(p));
    const lines = [];
    if (!hasDesc && desc) lines.push(`<meta name="description" content="${esc(desc)}">`);
    lines.push(`<link rel="canonical" href="${url(f)}">`);
    if (alts.length > 1) {
        for (const [l, p] of alts) lines.push(`<link rel="alternate" hreflang="${l}" href="${url(p)}">`);
        if (alts[0][0] === 'hr') lines.push(`<link rel="alternate" hreflang="x-default" href="${url(alts[0][1])}">`);
    }
    const og = { 'og:type': 'website', 'og:site_name': 'Pulska zvjezdarnica', 'og:title': title, 'og:description': desc, 'og:url': url(f), 'og:image': IMAGE, 'og:locale': LOCALE[lang] };
    for (const [k, v] of Object.entries(og)) if (v) lines.push(`<meta property="${k}" content="${esc(v)}">`);
    lines.push('<meta name="twitter:card" content="summary_large_image">');
    const indent = (/\n([ \t]*)<\/head>/.exec(html) || [, '    '])[1] || '    ';
    const block = `${indent}<!-- SEO -->\n${lines.map(l => indent + l).join('\n')}\n${indent}<!-- /SEO -->\n`;
    html = html.replace(/([ \t]*)<\/head>/, m => block + m);
    fs.writeFileSync(file, html);
}

const today = new Date().toISOString().slice(0, 10);
const entries = files.map(f => {
    const [, base] = split(f);
    const alts = LANGS.map(l => [l, l === 'hr' ? base : `${l}/${base}`]).filter(([, p]) => exists.has(p));
    const links = alts.length > 1 ? alts.map(([l, p]) => `\n    <xhtml:link rel="alternate" hreflang="${l}" href="${url(p)}"/>`).join('') : '';
    return `  <url>\n    <loc>${url(f)}</loc>\n    <lastmod>${today}</lastmod>${links}\n  </url>`;
});
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join('\n')}\n</urlset>\n`);
console.log(`SEO blok: ${files.length} stranica, sitemap.xml: ${entries.length} adresa`);
