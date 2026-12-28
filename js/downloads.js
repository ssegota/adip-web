/* =====================================================================
 *  Preuzimanja - popis datoteka (/api/downloads), sličice, pretraga,
 *  pregled i admin upload/uređivanje/brisanje.
 *
 *  Sličice:
 *   - slike (jpg/png/...) prikazuju same sebe,
 *   - PDF sa spremljenom sličicom (thumbnailPath, pdftoppm pri uploadu) koristi nju,
 *   - PDF bez sličice: prva stranica se iscrta u pregledniku pomoću pdf.js
 *     (lijeno, tek kad je kartica blizu ekrana). pdf.js dohvaća samo potrebne
 *     dijelove datoteke HTTP Range zahtjevima, a gotova sličica se pamti
 *     u localStorage pa se drugi put ne crta ponovno,
 *   - sve ostalo (ili greška) dobiva ikonu tipa datoteke.
 *  Ovisi o: main.js (getCurrentLang, isLoggedIn, shareButton), ikone.js (adipIkona).
 * ===================================================================== */

document.addEventListener('DOMContentLoaded', () => {
    loadDownloads();
    initDownloadsAdmin();
    setupPreviewModal();
});

const downloadsTranslations = {
    hr: {
        download: 'Preuzmi',
        downloadFile: 'Preuzmi datoteku',
        deleteConfirm: 'Jeste li sigurni da želite obrisati ovu datoteku?',
        deleteLabel: 'Obriši',
        uploadSuccess: 'Datoteka uspješno učitana!',
        uploadError: 'Greška pri učitavanju.',
        deleteSuccess: 'Datoteka obrisana.',
        deleteError: 'Greška pri brisanju.',
        noFiles: 'Trenutno nema datoteka za preuzimanje.',
        noMatch: 'Nijedna datoteka ne odgovara pretrazi.',
        preview: 'Pregled',
        zoomIn: 'Povećaj', zoomOut: 'Smanji', openTab: 'Otvori u novoj kartici', close: 'Zatvori', page: 'Stranica',
        count: n => n + (n % 10 === 1 && n % 100 !== 11 ? ' datoteka' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? ' datoteke' : ' datoteka'))
    },
    en: {
        download: 'Download',
        downloadFile: 'Download file',
        deleteConfirm: 'Are you sure you want to delete this file?',
        deleteLabel: 'Delete',
        uploadSuccess: 'File uploaded successfully!',
        uploadError: 'Error uploading file.',
        deleteSuccess: 'File deleted.',
        deleteError: 'Error deleting file.',
        noFiles: 'No files available for download.',
        noMatch: 'No files match your search.',
        preview: 'Preview',
        zoomIn: 'Zoom in', zoomOut: 'Zoom out', openTab: 'Open in new tab', close: 'Close', page: 'Page',
        count: n => n === 1 ? '1 file' : n + ' files'
    },
    it: {
        download: 'Scarica',
        downloadFile: 'Scarica il file',
        deleteConfirm: 'Sei sicuro di voler eliminare questo file?',
        deleteLabel: 'Elimina',
        uploadSuccess: 'File caricato con successo!',
        uploadError: 'Errore durante il caricamento.',
        deleteSuccess: 'File eliminato.',
        deleteError: 'Errore durante l\'eliminazione.',
        noFiles: 'Nessun file disponibile per il download.',
        noMatch: 'Nessun file corrisponde alla ricerca.',
        preview: 'Anteprima',
        zoomIn: 'Ingrandisci', zoomOut: 'Riduci', openTab: 'Apri in una nuova scheda', close: 'Chiudi', page: 'Pagina',
        count: n => n === 1 ? '1 file' : n + ' file'
    }
};

function dlLang() {
    return (typeof getCurrentLang === 'function') ? getCurrentLang() : 'hr';
}

/* Naslov/opis na jeziku stranice (title_en, description_it ...), inače hrvatski */
function dlText(file, field) {
    const lang = dlLang();
    if (lang !== 'hr') {
        const v = file && file[field + '_' + lang];
        if (v && String(v).trim()) return String(v);
    }
    return (file && file[field]) ? String(file[field]) : '';
}

function dt(key) {
    const tr = downloadsTranslations[dlLang()] || downloadsTranslations.hr;
    return tr[key] || downloadsTranslations.hr[key] || key;
}

function dlIkona(ime, klasa) {
    return (typeof window.adipIkona === 'function') ? window.adipIkona(ime, klasa) : '';
}

/* Pretraga bez obzira na velika slova i dijakritike (č ć š ž đ). */
function dlNorm(s) {
    return (s || '').toString().toLowerCase()
        .replace(/đ/g, 'd')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/\s+/g, ' ').trim();
}

// Putanje datoteka su relativne na korijen; /en/ i /it/ trebaju '../'
function dlBasePath() {
    const p = window.location.pathname;
    return (p.includes('/en/') || p.includes('/it/')) ? '../' : '';
}

const DL_IMAGE_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg'];

function dlTip(ext) {
    if (ext === 'pdf') return { tip: 'pdf', ikona: 'file-text' };
    if (DL_IMAGE_EXT.includes(ext)) return { tip: 'slika', ikona: 'file-image' };
    if (['doc', 'docx', 'odt', 'rtf', 'txt', 'md'].includes(ext)) return { tip: 'tekst', ikona: 'file-text' };
    if (['xls', 'xlsx', 'ods', 'csv'].includes(ext)) return { tip: 'tablica', ikona: 'file-spreadsheet' };
    if (['ppt', 'pptx', 'odp', 'key'].includes(ext)) return { tip: 'prez', ikona: 'presentation' };
    if (['zip', 'rar', '7z', 'gz', 'tar'].includes(ext)) return { tip: 'arhiva', ikona: 'file-archive' };
    if (['mp3', 'wav', 'ogg', 'flac', 'm4a'].includes(ext)) return { tip: 'zvuk', ikona: 'file-audio' };
    if (['mp4', 'mov', 'webm', 'mkv', 'avi'].includes(ext)) return { tip: 'video', ikona: 'file-video' };
    return { tip: 'ostalo', ikona: 'file' };
}

/* "0.29 MB" -> "290 KB", "10.02 MB" -> "10 MB" / "10,0 MB" prema jeziku */
function dlVelicina(str) {
    const m = /([\d.]+)\s*MB/i.exec(str || '');
    if (!m) return str || '';
    const mb = parseFloat(m[1]);
    const loc = { hr: 'hr-HR', en: 'en-GB', it: 'it-IT' }[dlLang()] || 'hr-HR';
    if (mb < 1) return Math.max(1, Math.round(mb * 1024)).toLocaleString(loc) + ' KB';
    return mb.toLocaleString(loc, { maximumFractionDigits: mb < 10 ? 1 : 0 }) + ' MB';
}

function dlDatum(file) {
    if (dlLang() === 'hr' || !file.uploadDateIso) return file.dateAdded || '';
    const d = new Date(file.uploadDateIso);
    if (isNaN(d)) return file.dateAdded || '';
    return d.toLocaleDateString(dlLang() === 'it' ? 'it-IT' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/* =====================================================================
 *  pdf.js - sličica prve stranice
 * ===================================================================== */

const PDFJS_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/';   // 4.x je neke gradijente crtao roza (hotpink)
const DL_THUMB_W = 480;            // px širine iscrtane stranice (≈2x kartica)
const DL_CACHE_PREFIX = 'adip-dl-thumb-v2:';   // v2: sličice iz pdf.js 6 (stare roza ostaju zanemarene)
let pdfjsPromise = null;

function ucitajPdfJs() {
    if (!pdfjsPromise) {
        // import() kroz Function da stari preglednici ne padnu već pri parsiranju datoteke
        const uvezi = new Function('u', 'return import(u)');
        pdfjsPromise = uvezi(PDFJS_BASE + 'build/pdf.min.mjs').then(lib => {
            lib.GlobalWorkerOptions.workerSrc = PDFJS_BASE + 'build/pdf.worker.min.mjs';
            return lib;
        });
        pdfjsPromise.catch(() => { pdfjsPromise = null; });
    }
    return pdfjsPromise;
}

async function iscrtajPdfSlicicu(url) {
    const lib = await ucitajPdfJs();
    const task = lib.getDocument({
        url,
        disableAutoFetch: true,     // ne skidaj cijeli PDF u pozadini
        disableStream: true,        // samo Range zahtjevi za potrebne dijelove
        rangeChunkSize: 65536,
        isEvalSupported: false,
        cMapUrl: PDFJS_BASE + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: PDFJS_BASE + 'standard_fonts/',
        wasmUrl: PDFJS_BASE + 'wasm/'
    });
    try {
        const doc = await task.promise;
        const page = await doc.getPage(1);
        const vp1 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: DL_THUMB_W / vp1.width });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(Math.min(vp.height, DL_THUMB_W * 1.6));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        return canvas.toDataURL('image/jpeg', 0.8);
    } finally {
        task.destroy();
    }
}

function cacheGet(key) {
    try { return localStorage.getItem(DL_CACHE_PREFIX + key); } catch (e) { return null; }
}
function cacheSet(key, val) {
    try { localStorage.setItem(DL_CACHE_PREFIX + key, val); } catch (e) { /* pun ili blokiran - nije bitno */ }
}

// Jedno po jedno crtanje da se ne opterećuje preglednik i server
let dlRed = Promise.resolve();
function uRed(fn) {
    const p = dlRed.then(fn, fn);
    dlRed = p.catch(() => {});
    return p;
}

function postaviSliku(thumb, src, onFail) {
    const img = new Image();
    img.className = 'dl-thumb-img';
    img.alt = '';
    img.decoding = 'async';
    img.onload = () => {
        img.classList.add('is-loaded');
        thumb.classList.remove('is-loading');
    };
    img.onerror = () => { img.remove(); if (onFail) onFail(); else thumb.classList.remove('is-loading'); };
    img.src = src;
    thumb.insertBefore(img, thumb.firstChild);
}

function ucitajPdfSlicicu(thumb, file, url) {
    const kljuc = file.filePath + '|' + (file.fileSize || '');
    const spremljeno = cacheGet(kljuc);
    if (spremljeno) { postaviSliku(thumb, spremljeno); spremiNaServer(file, spremljeno); return; }

    thumb.classList.add('is-loading');
    uRed(() => iscrtajPdfSlicicu(url))
        .then(src => {
            postaviSliku(thumb, src);
            spremiNaServer(file, src).then(ok => { if (!ok) cacheSet(kljuc, src); });
        })
        .catch(err => {
            console.warn('[ADIP preuzimanja] Sličica nije iscrtana:', file.fileName, err && err.message);
            thumb.classList.remove('is-loading');
        });
}

/* Urednikov preglednik odmah nakon uploada pošalje iscrtanu sličicu serveru, da je
 * posjetitelji dobiju gotovu (bez skidanja PDF-a). Server traži prijavu. */
async function spremiNaServer(file, dataUrl) {
    if (file.thumbnailPath || !file.id || !isLoggedIn()) return false;
    try {
        const blob = await (await fetch(dataUrl)).blob();
        const fd = new FormData();
        fd.append('thumbnail', blob, 'thumb.jpg');
        const r = await fetch('/api/downloads/' + encodeURIComponent(file.id) + '/thumbnail', { method: 'POST', body: fd });
        if (!r.ok) return r.status === 409;   // 409 = netko ju je već spremio
        const j = await r.json();
        if (j && j.thumbnailPath) file.thumbnailPath = j.thumbnailPath;
        return true;
    } catch (e) {
        return false;
    }
}

let dlObserver = null;
function lijenoUcitaj(thumb, fn) {
    if (!('IntersectionObserver' in window)) { fn(); return; }
    if (!dlObserver) {
        dlObserver = new IntersectionObserver(entries => {
            entries.forEach(e => {
                if (!e.isIntersecting) return;
                dlObserver.unobserve(e.target);
                const f = e.target._dlLoad;
                delete e.target._dlLoad;
                if (f) f();
            });
        }, { rootMargin: '300px 0px' });
    }
    thumb._dlLoad = fn;
    dlObserver.observe(thumb);
}

/* =====================================================================
 *  Popis i pretraga
 * ===================================================================== */

let allDownloads = [];
let dlUredi = null;   // datoteka koja se uređuje; null = obrazac dodaje novu
let dlSearchBound = false;
let dlShared = new URLSearchParams(location.search).get('datoteka'); // id iz poveznice »Podijeli«

function dlShareButton(className, file) {
    return shareButton(className, () => shareUrl(location.pathname, 'datoteka', file.id), dlText(file, 'title'));
}

async function loadDownloads() {
    try {
        const response = await fetch('/api/downloads');
        if (!response.ok) throw new Error('HTTP ' + response.status);
        allDownloads = await response.json();
        allDownloads.forEach(f => {
            f._trazi = dlNorm([f.title, dlText(f, 'title'), f.fileName, f.description, dlText(f, 'description'), f.fileType].join(' '));
        });
        filtriraj();

        const shared = allDownloads.find(f => String(f.id) === dlShared);
        dlShared = null;
        if (shared) openPreview(shared);

        const searchInput = document.getElementById('downloads-search');
        if (searchInput && !dlSearchBound) {
            dlSearchBound = true;
            searchInput.addEventListener('input', filtriraj);
            searchInput.addEventListener('keydown', e => {
                if (e.key === 'Escape' && searchInput.value) { searchInput.value = ''; filtriraj(); }
            });
        }
    } catch (err) {
        console.error('Error loading downloads:', err);
    }
}

function filtriraj() {
    const input = document.getElementById('downloads-search');
    const rijeci = dlNorm(input ? input.value : '').split(' ').filter(Boolean);
    const filtered = allDownloads.filter(f => rijeci.every(r => f._trazi.includes(r)));
    renderDownloads(filtered, rijeci.length > 0);
}

function renderDownloads(files, searching) {
    const container = document.getElementById('downloads-grid');
    if (!container) return;
    container.innerHTML = '';

    const count = document.getElementById('downloads-count');
    if (count) count.textContent = allDownloads.length ? dt('count')(files.length) : '';

    if (files.length === 0) {
        const p = document.createElement('p');
        p.className = 'dl-empty';
        p.textContent = searching ? dt('noMatch') : dt('noFiles');
        container.appendChild(p);
        return;
    }

    const token = localStorage.getItem('adip_token'); // admin
    const basePath = dlBasePath();

    files.forEach(file => {
        const ext = (file.fileType || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const tip = dlTip(ext);
        const fullPath = basePath + file.filePath;

        const card = document.createElement('article');
        card.className = 'dl-card dl-tip-' + tip.tip;
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        card.setAttribute('aria-label', dt('preview') + ': ' + dlText(file, 'title'));

        // Sličica
        const thumb = document.createElement('div');
        thumb.className = 'dl-thumb';
        thumb.innerHTML = `<div class="dl-fallback">${dlIkona(tip.ikona)}<span class="dl-fallback-ext"></span></div>
            <span class="dl-type"></span>`;
        thumb.querySelector('.dl-fallback-ext').textContent = (ext || 'file').toUpperCase();
        thumb.querySelector('.dl-type').textContent = (ext || 'file').toUpperCase();
        card.appendChild(thumb);

        if (DL_IMAGE_EXT.includes(ext)) {
            lijenoUcitaj(thumb, () => postaviSliku(thumb, fullPath));
        } else if (ext === 'pdf') {
            const pdfUrl = new URL(fullPath, window.location.href).href;
            if (file.thumbnailPath) {
                lijenoUcitaj(thumb, () => postaviSliku(thumb, basePath + file.thumbnailPath,
                    () => ucitajPdfSlicicu(thumb, file, pdfUrl)));
            } else {
                lijenoUcitaj(thumb, () => ucitajPdfSlicicu(thumb, file, pdfUrl));
            }
        }

        // Tekst
        const body = document.createElement('div');
        body.className = 'dl-body';
        const h = document.createElement('h3');
        h.className = 'dl-title';
        h.textContent = dlText(file, 'title');
        h.title = file.fileName || dlText(file, 'title');
        body.appendChild(h);
        if (dlText(file, 'description')) {
            const d = document.createElement('p');
            d.className = 'dl-desc';
            d.textContent = dlText(file, 'description');
            body.appendChild(d);
        }
        const meta = document.createElement('div');
        meta.className = 'dl-meta';
        const info = document.createElement('div');
        info.className = 'dl-meta-info';
        [dlVelicina(file.fileSize), dlDatum(file)].filter(Boolean).forEach(t => {
            const s = document.createElement('span');
            s.textContent = t;
            info.appendChild(s);
        });
        const a = document.createElement('a');
        a.className = 'dl-download';
        a.href = fullPath;
        a.setAttribute('download', file.fileName || '');
        a.setAttribute('aria-label', dt('download') + ': ' + dlText(file, 'title'));
        a.title = dt('download');
        a.innerHTML = dlIkona('download');
        a.addEventListener('click', e => e.stopPropagation());
        a.addEventListener('keydown', e => e.stopPropagation());
        const share = dlShareButton('dl-download', file);
        share.addEventListener('keydown', e => e.stopPropagation());
        meta.append(info, share, a);
        body.appendChild(meta);
        card.appendChild(body);

        if (token) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'dl-delete';
            del.setAttribute('aria-label', dt('deleteLabel') + ': ' + file.title);
            del.title = dt('deleteLabel');
            del.innerHTML = dlIkona('trash');
            del.addEventListener('click', e => deleteDownload(e, file.id));
            del.addEventListener('keydown', e => e.stopPropagation());
            const uredi = document.createElement('button');
            uredi.type = 'button';
            uredi.className = 'dl-delete dl-edit';
            uredi.dataset.uredi = file.id;
            uredi.title = tr({ hr: 'Uredi', en: 'Edit', it: 'Modifica' });
            uredi.setAttribute('aria-label', uredi.title + ': ' + file.title);
            uredi.innerHTML = dlIkona('pencil');
            uredi.addEventListener('click', e => { e.stopPropagation(); otvoriUredi(file); });
            uredi.addEventListener('keydown', e => e.stopPropagation());
            card.append(uredi, del);
        }

        card.addEventListener('click', () => openPreview(file));
        card.addEventListener('keydown', e => {
            if (e.target !== card) return;
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPreview(file); }
        });

        container.appendChild(card);
    });
}

/* =====================================================================
 *  Admin
 * ===================================================================== */

function initDownloadsAdmin() {
    const token = localStorage.getItem('adip_token');
    const adminPanel = document.getElementById('admin-download-panel');

    if (token && adminPanel) {
        adminPanel.classList.remove('hidden');

        const uploadForm = document.getElementById('download-upload-form');
        if (uploadForm && !document.getElementById('file-title_en')) {
            const details = document.createElement('details');
            details.className = 'form-translations';
            details.innerHTML = `
                <summary>${tr({ hr: 'Prijevodi (EN / IT, neobavezno)', en: 'Translations (EN / IT, optional)', it: 'Traduzioni (EN / IT, facoltative)' })}</summary>
                <div class="form-group"><label class="form-label" for="file-title_en">Title (English)</label><input type="text" class="form-input" id="file-title_en" lang="en"></div>
                <div class="form-group"><label class="form-label" for="file-description_en">Description (English)</label><textarea class="form-input" id="file-description_en" rows="2" lang="en"></textarea></div>
                <div class="form-group"><label class="form-label" for="file-title_it">Titolo (italiano)</label><input type="text" class="form-input" id="file-title_it" lang="it"></div>
                <div class="form-group"><label class="form-label" for="file-description_it">Descrizione (italiano)</label><textarea class="form-input" id="file-description_it" rows="2" lang="it"></textarea></div>
            `;
            const submit = uploadForm.querySelector('[type="submit"]');
            if (submit) submit.parentNode.insertBefore(details, submit); else uploadForm.appendChild(details);
        }

        document.getElementById('download-upload-form').addEventListener('submit', async (e) => {
            e.preventDefault();

            const title = document.getElementById('file-title').value;
            const desc = document.getElementById('file-desc').value;
            const fileInput = document.getElementById('file-input');
            const msg = document.getElementById('upload-msg');
            const gumb = e.target.querySelector('[type="submit"]');

            if (!dlUredi && fileInput.files.length === 0) return;

            const formData = new FormData();
            formData.append('title', title);
            formData.append('description', desc);
            ['title_en', 'description_en', 'title_it', 'description_it'].forEach(key => {
                const el = document.getElementById('file-' + key);
                if (el) formData.append(key, el.value.trim());   // prazno briše prijevod
            });
            if (fileInput.files.length) formData.append('file', fileInput.files[0]);

            gumb.disabled = true;
            try {
                msg.textContent = 'Uploading...';
                const response = await fetch(dlUredi ? '/api/downloads/' + dlUredi.id : '/api/downloads/upload', {
                    method: dlUredi ? 'PUT' : 'POST',
                    body: formData
                });

                if (response.ok && dlUredi) {
                    await loadDownloads();
                    document.getElementById('dl-dijalog').close();
                } else if (response.ok) {
                    msg.textContent = dt('uploadSuccess');
                    msg.style.color = 'green';
                    e.target.reset();
                    loadDownloads();
                } else {
                    throw new Error('Upload failed');
                }
            } catch (err) {
                console.error(err);
                msg.textContent = dt('uploadError');
                msg.style.color = 'red';
            }
            gumb.disabled = false;
        });
    }
}

/* Uređivanje: isti obrazac kao za upload, premješten u dijalog i popunjen podacima datoteke. */
function dlDijalog() {
    let d = document.getElementById('dl-dijalog');
    if (d) return d;
    d = document.createElement('dialog');
    d.id = 'dl-dijalog';
    d.className = 'dl-dijalog';
    d.setAttribute('aria-labelledby', 'dl-dijalog-naslov');
    d.innerHTML = `
        <h2 id="dl-dijalog-naslov">${tr({ hr: 'Uredi datoteku', en: 'Edit file', it: 'Modifica file' })}</h2>
        <button type="button" class="btn btn--secondary">${tr({ hr: 'Odustani', en: 'Cancel', it: 'Annulla' })}</button>`;
    d.querySelector('button').addEventListener('click', () => d.close());
    d.addEventListener('close', zatvoriUredi);
    document.body.appendChild(d);
    return d;
}

function otvoriUredi(file) {
    const forma = document.getElementById('download-upload-form');
    const dijalog = dlDijalog();
    const input = document.getElementById('file-input');
    const gumb = forma.querySelector('[type="submit"]');
    const oznaka = input.parentNode.querySelector('.form-label');
    dlUredi = file;
    forma.reset();
    document.getElementById('upload-msg').textContent = '';
    document.getElementById('file-title').value = file.title || '';
    document.getElementById('file-desc').value = file.description || '';
    ['title_en', 'description_en', 'title_it', 'description_it'].forEach(k => {
        document.getElementById('file-' + k).value = file[k] || '';
    });
    forma.querySelector('.form-translations').open = true;
    input.required = false;
    oznaka.dataset.novi = oznaka.textContent;
    oznaka.textContent = tr({ hr: 'Nova datoteka (neobavezno). Sada: ', en: 'New file (optional). Current: ', it: 'Nuovo file (facoltativo). Attuale: ' }) + file.fileName;
    gumb.dataset.novi = gumb.textContent;
    gumb.textContent = tr({ hr: 'Spremi', en: 'Save', it: 'Salva' });
    dijalog.querySelector('h2').after(forma);
    dijalog.showModal();
}

// Na zatvaranje dijaloga (spremljeno, odustani ili Esc) obrazac se vraća na mjesto
function zatvoriUredi() {
    const forma = document.getElementById('download-upload-form');
    const input = document.getElementById('file-input');
    const gumb = forma.querySelector('[type="submit"]');
    const oznaka = input.parentNode.querySelector('.form-label');
    const id = dlUredi.id;
    dlUredi = null;
    forma.reset();
    forma.querySelector('.form-translations').open = false;
    document.getElementById('upload-msg').textContent = '';
    input.required = true;
    oznaka.textContent = oznaka.dataset.novi;
    gumb.textContent = gumb.dataset.novi;
    document.querySelector('#admin-download-panel h3').after(forma);
    const uredi = document.querySelector(`[data-uredi="${id}"]`);
    if (uredi) uredi.closest('.dl-card').focus({ preventScroll: true });   // sam gumb je skriven dok kartica nema fokus
}

async function deleteDownload(event, id) {
    event.stopPropagation();
    if (!confirm(dt('deleteConfirm'))) return;

    try {
        const response = await fetch(`/api/downloads/${id}`, { method: 'DELETE' });
        if (response.ok) {
            loadDownloads();
        } else {
            alert(dt('deleteError'));
        }
    } catch (err) {
        console.error(err);
        alert(dt('deleteError'));
    }
}

/* =====================================================================
 *  Pregled
 * ===================================================================== */

function setupPreviewModal() {
    const modal = document.getElementById('preview-modal');
    const closeBtn = document.getElementById('close-preview');
    if (!modal) return;

    const zatvori = () => {
        zatvoriPdfCitac();
        modal.classList.remove('active');
        document.getElementById('preview-container').innerHTML = '';
    };

    if (closeBtn) closeBtn.addEventListener('click', zatvori);
    modal.addEventListener('click', (e) => { if (e.target === modal) zatvori(); });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('active')) zatvori();
    });
}

function openPreview(file) {
    const modal = document.getElementById('preview-modal');
    const title = document.getElementById('preview-title');
    const desc = document.getElementById('preview-desc');
    const size = document.getElementById('preview-size');
    const date = document.getElementById('preview-date');
    const downloadLink = document.getElementById('download-link');
    const container = document.getElementById('preview-container');

    title.textContent = dlText(file, 'title');
    desc.textContent = dlText(file, 'description');
    size.textContent = dlVelicina(file.fileSize);
    date.textContent = dlDatum(file);

    const fullPath = dlBasePath() + file.filePath;
    downloadLink.href = fullPath;
    container.innerHTML = '';

    const ext = (file.fileType || '').toLowerCase();

    if (DL_IMAGE_EXT.includes(ext)) {
        const img = document.createElement('img');
        img.src = fullPath;
        img.className = 'preview-image';
        img.alt = file.title;
        container.appendChild(img);
    } else if (ext === 'pdf') {
        otvoriPdfCitac(container, file, fullPath);
    } else {
        const iconDiv = document.createElement('div');
        iconDiv.className = 'preview-icon';
        iconDiv.innerHTML = dlIkona(dlTip(ext).ikona);
        container.appendChild(iconDiv);
    }

    modal.querySelector('.modal').classList.toggle('preview-pdf', ext === 'pdf');
    modal.classList.add('active');
    const fokus = ext === 'pdf' ? container.querySelector('.pdf-pages') : document.getElementById('close-preview');
    if (fokus) fokus.focus();
}

/* =====================================================================
 *  PDF čitač u pregledu: stranice crta pdf.js (isti kao za sličice), pa pregled
 *  izgleda jednako u svim preglednicima i radi i na mobitelu, gdje <iframe> s PDF-om ne radi.
 * ===================================================================== */

const PDF_ZOOM = [0.5, 0.75, 1, 1.25, 1.5, 2];   // udio širine prozora; 1 = cijela širina
const PDF_IKONE = {
    minus: '<path d="M5 12h14"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    novi: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    preuzmi: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
    zatvori: '<path d="M18 6 6 18M6 6l12 12"/>'
};
const pdfIkona = k => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PDF_IKONE[k] + '</svg>';
let pdfCitac = null;   // { task, observer } otvorenog dokumenta

function zatvoriPdfCitac() {
    if (!pdfCitac) return;
    if (pdfCitac.observer) pdfCitac.observer.disconnect();
    pdfCitac.task.destroy();
    pdfCitac = null;
}

function otvoriPdfCitac(container, file, url) {
    zatvoriPdfCitac();
    const naslov = dlText(file, 'title');
    const meta = [dlVelicina(file.fileSize), dlDatum(file)].filter(Boolean).join(' · ');
    const r = document.createElement('div');
    r.className = 'pdf-reader';
    r.innerHTML =
        '<div class="pdf-bar">' +
            '<div class="pdf-bar__info"><strong class="pdf-bar__title"></strong><span class="pdf-bar__meta"></span></div>' +
            '<div class="pdf-bar__tools">' +
                '<span class="pdf-bar__page" aria-live="polite"></span>' +
                '<button type="button" class="pdf-btn" data-z="-1">' + pdfIkona('minus') + '</button>' +
                '<button type="button" class="pdf-btn" data-z="1">' + pdfIkona('plus') + '</button>' +
                '<a class="pdf-btn" target="_blank" rel="noopener">' + pdfIkona('novi') + '</a>' +
                '<a class="btn btn--primary pdf-dl" download>' + pdfIkona('preuzmi') + '<span></span></a>' +
                '<button type="button" class="pdf-btn pdf-close">' + pdfIkona('zatvori') + '</button>' +
            '</div>' +
        '</div>' +
        '<div class="pdf-pages" tabindex="0"></div>';
    r.querySelector('.pdf-bar__title').textContent = naslov;
    r.querySelector('.pdf-bar__meta').textContent = meta;
    r.querySelector('.pdf-dl span').textContent = dt('download');
    r.querySelector('.pdf-dl').href = url;
    const novi = r.querySelector('a.pdf-btn');
    novi.href = url;
    [['[data-z="-1"]', 'zoomOut'], ['[data-z="1"]', 'zoomIn'], ['a.pdf-btn', 'openTab'], ['.pdf-close', 'close']].forEach(([sel, k]) => {
        const el = r.querySelector(sel);
        el.setAttribute('aria-label', dt(k));
        el.title = dt(k);
    });
    novi.before(dlShareButton('pdf-btn', file));
    r.querySelector('.pdf-close').addEventListener('click', () => document.getElementById('close-preview').click());
    container.appendChild(r);

    const stranice = r.querySelector('.pdf-pages');
    const brojac = r.querySelector('.pdf-bar__page');
    let z = PDF_ZOOM.indexOf(1);

    ucitajPdfJs().then(lib => {
        if (!r.isConnected) return;   // zatvoreno prije nego što se pdf.js učitao
        const task = lib.getDocument({
            url,
            disableAutoFetch: true,     // stranice se dohvaćaju tek kad dođu na red
            disableStream: true,
            rangeChunkSize: 65536,
            isEvalSupported: false,
            cMapUrl: PDFJS_BASE + 'cmaps/',
            cMapPacked: true,
            standardFontDataUrl: PDFJS_BASE + 'standard_fonts/',
            wasmUrl: PDFJS_BASE + 'wasm/'
        });
        const citac = pdfCitac = { task, observer: null };
        return task.promise.then(async doc => {
            if (pdfCitac !== citac) return;   // u međuvremenu zatvoreno
            const vp1 = (await doc.getPage(1)).getViewport({ scale: 1 });
            const ukupno = doc.numPages;
            for (let n = 1; n <= ukupno; n++) {
                const el = document.createElement('div');
                el.className = 'pdf-page';
                el.dataset.n = n;
                el.style.aspectRatio = vp1.width + ' / ' + vp1.height;
                stranice.appendChild(el);
            }

            let red = Promise.resolve();          // jedna po jedna stranica
            const vidljive = new Set();
            const crtaj = el => { red = red.then(() => iscrtajPdfStranicu(doc, el, citac)).catch(() => {}); };
            citac.observer = new IntersectionObserver(entries => entries.forEach(e => {
                if (e.isIntersecting) { vidljive.add(e.target); crtaj(e.target); } else vidljive.delete(e.target);
            }), { root: stranice, rootMargin: '800px 0px' });
            stranice.querySelectorAll('.pdf-page').forEach(el => citac.observer.observe(el));

            const azurirajBrojac = () => {
                const sredina = stranice.scrollTop + stranice.clientHeight / 3;
                let n = 1;
                for (const el of stranice.children) { if (el.offsetTop <= sredina) n = +el.dataset.n; else break; }
                brojac.textContent = dt('page') + ' ' + n + ' / ' + ukupno;
            };
            stranice.addEventListener('scroll', () => requestAnimationFrame(azurirajBrojac), { passive: true });
            azurirajBrojac();

            r.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => {
                const novo = Math.max(0, Math.min(PDF_ZOOM.length - 1, z + +b.dataset.z));
                if (novo === z) return;
                const udio = stranice.scrollTop / (stranice.scrollHeight || 1);
                z = novo;
                stranice.style.setProperty('--pdf-z', PDF_ZOOM[z]);
                stranice.scrollTop = udio * stranice.scrollHeight;   // ostani na istom mjestu u dokumentu
                vidljive.forEach(crtaj);   // ostale se iscrtaju oštro kad dođu u vidno polje
            }));
        });
    }).catch(err => {
        // pdf.js nedostupan (CDN blokiran i sl.) - ugrađeni preglednik kao prije
        console.warn('[ADIP preuzimanja] PDF čitač:', err && err.message);
        stranice.innerHTML = '';
        const iframe = document.createElement('iframe');
        iframe.src = url;
        iframe.title = naslov;
        stranice.appendChild(iframe);
        r.querySelectorAll('[data-z]').forEach(b => { b.hidden = true; });
    });
}

async function iscrtajPdfStranicu(doc, el, citac) {
    const w = el.clientWidth;
    if (pdfCitac !== citac || !w || +el.dataset.w === w) return;
    el.dataset.w = w;
    const page = await doc.getPage(+el.dataset.n);
    const vp1 = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vp = page.getViewport({ scale: w * dpr / vp1.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    if (pdfCitac !== citac) return;
    el.style.aspectRatio = vp1.width + ' / ' + vp1.height;
    el.replaceChildren(canvas);
    el.classList.add('is-loaded');
    const veze = await page.getAnnotations();
    if (pdfCitac === citac && canvas.isConnected) el.append(...pdfPoveznice(doc, el, vp1, veze));
}

/* Poveznice iz PDF-a kao prozirni <a> preko iscrtane stranice (postoci, pa prate zoom).
 * a.url je pdf.js već provjerio (http, https, mailto...); neispravne adrese su samo u unsafeUrl. */
function pdfPoveznice(doc, el, vp, veze) {
    return veze.filter(v => v.subtype === 'Link' && (v.url || v.dest)).map(v => {
        const [x1, y1] = vp.convertToViewportPoint(v.rect[0], v.rect[1]);
        const [x2, y2] = vp.convertToViewportPoint(v.rect[2], v.rect[3]);
        const a = document.createElement('a');
        a.className = 'pdf-veza';
        a.style.left = Math.min(x1, x2) / vp.width * 100 + '%';
        a.style.top = Math.min(y1, y2) / vp.height * 100 + '%';
        a.style.width = Math.abs(x2 - x1) / vp.width * 100 + '%';
        a.style.height = Math.abs(y2 - y1) / vp.height * 100 + '%';
        if (v.url) {
            a.href = v.url;
            a.target = '_blank';
            a.rel = 'noopener';
            a.setAttribute('aria-label', v.url);
        } else {
            a.href = '#';
            a.setAttribute('aria-label', tr({ hr: 'Poveznica unutar dokumenta', en: 'Link within the document', it: 'Collegamento interno al documento' }));
            a.addEventListener('click', e => {
                e.preventDefault();
                idiNaOdrediste(doc, el.parentNode, v.dest).catch(err => console.warn('[ADIP preuzimanja] Poveznica u PDF-u:', err && err.message));
            });
        }
        return a;
    });
}

async function idiNaOdrediste(doc, stranice, dest) {
    const d = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!d) return;
    const n = typeof d[0] === 'number' ? d[0] : await doc.getPageIndex(d[0]);
    const cilj = stranice.children[n];
    if (!cilj) return;
    const vp = (await doc.getPage(n + 1)).getViewport({ scale: 1 });
    const y = { XYZ: d[3], FitH: d[2], FitBH: d[2], FitR: d[5] }[d[1].name];   // visina na stranici; inače vrh
    const udio = typeof y === 'number' ? Math.max(0, vp.convertToViewportPoint(0, y)[1] / vp.height) : 0;
    stranice.scrollTop = cilj.offsetTop + udio * cilj.clientHeight - 12;
    stranice.focus({ preventScroll: true });
}
