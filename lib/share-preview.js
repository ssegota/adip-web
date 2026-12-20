/* Pretpregled podijeljene poveznice (WhatsApp, Facebook, Viber...).
   Njihovi programi ne izvršavaju JavaScript, pa se za ?slika= i ?datoteka= (gumb
   »Podijeli«, js/main.js) naslov i slika upisuju u <head> na serveru. Vrijednost iz
   adrese samo se traži u data/*.json; nepoznata -> obična stranica. */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SITE = 'https://adip.hr';
const PAGE = /^\/(?:(en|it)\/)?(?:astrofotografija|galerija-(?:povijest|posjete|ostalo|aktivnosti)|povijest-zvjezdarnice|downloads)\.html$/;
const MAX_BYTES = 600 * 1024; // veću sliku WhatsApp ne prikaže

const readJson = name => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', name), 'utf8'));
const strip = src => String(src || '').replace(/^\/+/, '');
const encodePath = p => p.split('/').map(encodeURIComponent).join('/');
const escapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* Original, kopija za prikaz ili thumbnail - prva koja postoji i nije prevelika */
function previewFile(src) {
    const { dir, name, ext } = path.posix.parse(src);
    return [/\.(jpe?g|png|gif|webp)$/i.test(ext) && src, `${dir}/display/${name}.jpg`, `${dir}/thumbs/${name}.jpg`].find(isUsable);
}

function isUsable(file) {
    if (!file) return false;
    const stat = fs.statSync(path.join(ROOT, file), { throwIfNoEntry: false });
    return !!stat && stat.isFile() && stat.size <= MAX_BYTES;
}

function findImage(key, lang) {
    if (/^povijest-zvjezdarnice\/img\/[\w-]+\.\w+$/.test(key)) return { title: '', image: previewFile(key) };
    const { astrofotografija, ...rest } = readJson('galerija.json');
    const img = Object.values(Object.assign({}, astrofotografija, rest)).flat().find(i => strip(i.src) === key);
    if (img) {
        const d = img.description || '';
        return { title: typeof d === 'string' ? d : d[lang] || d.hr || '', image: previewFile(key) };
    }
    const activity = readJson('aktivnosti.json').find(a => (a.images || []).some(src => strip(src) === key));
    return activity && { title: activity['title_' + lang] || activity.title, image: previewFile(key) };
}

function findDownload(id, lang) {
    const file = readJson('downloads.json').find(f => String(f.id) === id);
    return file && { title: file['title_' + lang] || file.title, image: [file.thumbnailPath].find(isUsable) || previewFile(strip(file.filePath)) };
}

module.exports = function sharePreview(req, res, next) {
    const page = PAGE.exec(req.path);
    const param = page && ['slika', 'datoteka'].find(p => req.query[p] && typeof req.query[p] === 'string');
    if (!param || !/^(GET|HEAD)$/.test(req.method)) return next();
    let html;
    try {
        const value = req.query[param];
        const item = (param === 'slika' ? findImage : findDownload)(value, page[1] || 'hr');
        if (!item) return next();
        html = fs.readFileSync(path.join(ROOT, req.path), 'utf8');
        const title = item.title || (/<title>([^<]*)/.exec(html) || [])[1] || '';
        const tags = {
            'og:type': 'website',
            'og:site_name': 'Pulska zvjezdarnica',
            'og:title': title,
            'og:url': `${SITE}${req.path}?${param}=${encodePath(value)}`,
            'og:image': item.image && `${SITE}/${encodePath(item.image)}`
        };
        const meta = Object.keys(tags).filter(k => tags[k]).map(k => `<meta property="${k}" content="${escapeHtml(tags[k])}">`)
            .concat('<meta name="twitter:card" content="summary_large_image">').join('\n');
        // statične og:/twitter: oznake (scripts/seo-head.js) zamjenjuju se ovima, da ne budu dvostruke
        html = html.replace(/^[ \t]*<meta (?:property="og:|name="twitter:)[^>]*>\n/gm, '')
            .replace('</head>', () => meta + '\n</head>');
    } catch (e) {
        console.error('Pretpregled poveznice:', e.message);
        return next();
    }
    res.set('Cache-Control', 'public, max-age=0').type('html').send(html);
};
