/* Radovi (radovi.html, hr/en/it): vremenska crta, pretraga i popis po godinama.
 * Osobe u filtru dolaze iz /api/radovi-osobe: popis članova koji uređuje administrator,
 * nikad automatski iz autora radova.
 * Ovisi o main.js (tr, t, escapeHtml, isLoggedIn, dataBasePath, getCurrentLang).
 */
let allRadovi = [];
let radOsobe = [];
let radOsoba = '';   // odabrano ime ili ''

const RAD_AUTORA = 6; // toliko autora se vidi prije gumba »i još N«

const radTekst = {
    radova: n => tr({
        hr: n + (n % 10 === 1 && n % 100 !== 11 ? ' rad' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? ' rada' : ' radova'),
        en: n + (n === 1 ? ' paper' : ' papers'),
        it: n + (n === 1 ? ' pubblicazione' : ' pubblicazioni')
    }),
    od: (n, uk) => tr({ hr: `Prikazano ${n} od ${uk}`, en: `Showing ${n} of ${uk}`, it: `${n} di ${uk}` }),
    jos: n => tr({ hr: `i još ${n}`, en: `and ${n} more`, it: `e altri ${n}` }),
    manje: () => tr({ hr: 'prikaži manje', en: 'show fewer', it: 'mostra meno' }),
    prazno: () => tr({ hr: 'Nijedan rad ne odgovara odabiru. Poništite filtre ili promijenite pretragu.', en: 'No papers match. Reset the filters or change the search.', it: 'Nessuna pubblicazione corrisponde. Azzera i filtri o cambia la ricerca.' }),
    novaKartica: () => tr({ hr: 'otvara se u novoj kartici', en: 'opens in a new tab', it: 'si apre in una nuova scheda' }),
    obrisi: s => tr({ hr: 'Obriši rad: ', en: 'Delete paper: ', it: 'Elimina pubblicazione: ' }) + s,
    ukloni: s => tr({ hr: 'Ukloni iz filtra: ', en: 'Remove from filter: ', it: 'Rimuovi dal filtro: ' }) + s,
    ukloniPitanje: s => tr({ hr: `Ukloniti osobu ${s} iz filtra? Radovi ostaju.`, en: `Remove ${s} from the filter? Papers are kept.`, it: `Rimuovere ${s} dal filtro? Le pubblicazioni restano.` }),
    dodano: (s, n) => tr({ hr: `Dodano: ${s} (${radTekst.radova(n)}).`, en: `Added: ${s} (${radTekst.radova(n)}).`, it: `Aggiunto: ${s} (${radTekst.radova(n)}).` })
        + (n ? '' : ' ' + tr({ hr: 'Provjerite je li ime napisano kao u radovima.', en: 'Check that the name is written as in the papers.', it: 'Controllare che il nome sia scritto come nelle pubblicazioni.' })),
    vecPostoji: () => tr({ hr: 'Ta je osoba već na popisu.', en: 'That person is already listed.', it: 'Questa persona è già nell\'elenco.' }),
    prijava: () => tr({ hr: 'Prijava je istekla. Prijavite se ponovno.', en: 'Your session has expired. Log in again.', it: 'La sessione è scaduta. Accedere di nuovo.' })
};

// Bez dijakritike i velikih slova: »Andreic« nalazi »Andreić«
const radFold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();

// Autori su odvojeni s »;« (tada zarez dijeli prezime i ime) ili samo zarezima
function radAutori(rad) {
    const s = String(rad.authors || '').replace(/\s*search by orcid/gi, '');
    return s.split(s.includes(';') ? ';' : ',').map(a => a.trim().replace(/^and\s+/i, '').replace(/,?\s*(\.\.\.|…)$/, '')).filter(Boolean);
}

const radImaOsobu = (rad, ime) => radAutori(rad).some(a => radFold(a) === radFold(ime));

function radIzvor(rad) {
    if (rad.type === 'pdf') return 'PDF';
    try {
        const host = new URL(rad.link).hostname.replace(/^www\./, '');
        return { 'ui.adsabs.harvard.edu': 'NASA ADS', 'cbat.eps.harvard.edu': 'CBAT', 'doi.org': 'DOI' }[host] || host;
    } catch (e) { return tr({ hr: 'Poveznica', en: 'Link', it: 'Link' }); }
}

// Vlastiti PDF-ovi imaju putanju od korijena weba, pa na /en/ i /it/ trebaju ../
const radUrl = rad => /^https?:/i.test(rad.link) ? rad.link : dataBasePath() + String(rad.link).replace(/^\//, '');

async function loadRadovi() {
    const list = document.getElementById('radovi-list');
    try {
        const [radovi, osobe] = await Promise.all([
            fetch(dataBasePath() + 'data/radovi.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }),
            // Bez popisa osoba stranica i dalje radi, samo bez tog filtra
            fetch('/api/radovi-osobe').then(r => r.ok ? r.json() : []).catch(() => [])
        ]);
        allRadovi = radovi;
        radOsobe = osobe;
        crtajKontrole();
        primijeniFiltre();
    } catch (err) {
        console.error(err);
        list.innerHTML = `<p class="rad-poruka">${escapeHtml(t('errorLoading'))}</p>`;
    }
}

function crtajKontrole() {
    const po = new Map();
    allRadovi.forEach(r => po.set(r.year, (po.get(r.year) || 0) + 1));
    const godine = [...po.keys()].filter(Boolean).sort((a, b) => a - b);
    const max = Math.max(1, ...po.values());

    const izbor = document.getElementById('filter-year');
    const odabrana = izbor.value;
    while (izbor.options.length > 1) izbor.remove(1);
    [...godine].reverse().forEach(g => izbor.add(new Option(g, g)));
    izbor.value = godine.includes(+odabrana) ? odabrana : '';

    // Razdoblja: prekid gdje više od 5 godina nema radova
    const razdoblja = [];
    godine.forEach(g => {
        const r = razdoblja[razdoblja.length - 1];
        if (r && g - r[r.length - 1] <= 5) r.push(g); else razdoblja.push([g]);
    });
    document.getElementById('radovi-godine').innerHTML = razdoblja.map(r => {
        const od = r[0], doG = r[r.length - 1];
        return `<div class="rad-razdoblje" style="flex-grow:${r.length}"><div class="rad-stupci">${r.map(g => `
            <button type="button" class="rad-stupac" data-godina="${g}" aria-pressed="false" title="${g}: ${radTekst.radova(po.get(g))}" aria-label="${g}: ${radTekst.radova(po.get(g))}"><span style="height:${po.get(g) / max * 100}%"><i></i></span></button>`).join('')}</div>
            <div class="rad-raspon"><span>${od}</span>${doG !== od ? `<span>${doG}</span>` : ''}</div></div>`;
    }).join('');

    if (!radOsobe.some(o => o.name === radOsoba)) radOsoba = '';
    document.getElementById('radovi-osobe').innerHTML = radOsobe.map(o =>
        `<button type="button" class="rad-osoba" data-ime="${escapeHtml(o.name)}" aria-pressed="false">${escapeHtml(o.name)} <span>${allRadovi.filter(r => radImaOsobu(r, o.name)).length}</span></button>`).join('');

    if (!isLoggedIn()) return;
    document.getElementById('radovi-osobe-popis').innerHTML = radOsobe.map(o =>
        `<li>${escapeHtml(o.name)}<button type="button" class="btn btn--danger btn--xs" data-ukloni="${Number(o.id)}" aria-label="${escapeHtml(radTekst.ukloni(o.name))}">✕</button></li>`).join('');
    // Samo prijedlozi pri upisu, da se ime napiše isto kao u radovima
    const imena = [...new Set(allRadovi.flatMap(radAutori))].sort((a, b) => a.localeCompare(b, 'hr'));
    document.getElementById('radovi-autori').innerHTML = imena.map(i => `<option value="${escapeHtml(i)}"></option>`).join('');
}

function primijeniFiltre() {
    const upit = radFold(document.getElementById('radovi-search').value).trim();
    const godina = document.getElementById('filter-year').value;
    const bezGodine = allRadovi.filter(r =>
        (!upit || radFold(`${r.title} ${r.authors} ${r.year}`).includes(upit)) && (!radOsoba || radImaOsobu(r, radOsoba)));
    const rezultat = bezGodine.filter(r => !godina || String(r.year) === godina);
    const aktivno = !!(upit || godina || radOsoba);

    // Stupac pokazuje sve radove te godine, a ispuna one koji odgovaraju pretrazi i osobi
    document.querySelectorAll('.rad-stupac').forEach(b => {
        const g = b.dataset.godina;
        const sve = allRadovi.filter(r => String(r.year) === g).length;
        const n = bezGodine.filter(r => String(r.year) === g).length;
        b.querySelector('i').style.height = n / sve * 100 + '%';
        b.setAttribute('aria-pressed', g === godina);
        b.classList.toggle('rad-stupac--izvan', !!godina && g !== godina);
    });
    document.querySelectorAll('.rad-osoba').forEach(b => b.setAttribute('aria-pressed', b.dataset.ime === radOsoba));
    document.getElementById('radovi-count').textContent = aktivno ? radTekst.od(rezultat.length, allRadovi.length) : radTekst.radova(rezultat.length);
    document.getElementById('reset-filters').hidden = !aktivno;
    crtajPopis(rezultat);
}

function autoriHtml(rad) {
    const autori = radAutori(rad);
    const clan = a => radOsobe.some(o => radFold(o.name) === radFold(a));
    const html = a => clan(a) ? `<b>${escapeHtml(a)}</b>` : escapeHtml(a);
    if (autori.length <= RAD_AUTORA + 1) return autori.map(html).join(', ');
    // Članovi društva ostaju vidljivi i kad su na kraju dugog popisa
    const vidljivi = autori.filter((a, i) => i < RAD_AUTORA || clan(a));
    const jos = autori.length - vidljivi.length;
    if (!jos) return autori.map(html).join(', ');
    return `<span class="rad-kratko">${vidljivi.map(html).join(', ')}</span><span class="rad-svi" hidden>${autori.map(html).join(', ')}</span>
        <button type="button" class="rad-jos" aria-expanded="false" data-jos="${jos}">${radTekst.jos(jos)}</button>`;
}

function crtajPopis(radovi) {
    const list = document.getElementById('radovi-list');
    if (!radovi.length) {
        list.innerHTML = `<p class="rad-poruka">${radTekst.prazno()}</p>`;
        return;
    }
    const admin = isLoggedIn();
    const po = new Map();
    radovi.forEach(r => po.set(r.year, [...(po.get(r.year) || []), r]));
    list.innerHTML = [...po.keys()].sort((a, b) => b - a).map(g => `
        <section class="rad-godina" aria-labelledby="g-${Number(g)}">
            <h2 id="g-${Number(g)}">${escapeHtml(g)}</h2>
            <ul>${po.get(g).map(r => `
                <li class="rad" id="rad-${Number(r.id)}">
                    <div>
                        <a class="rad-naslov" href="${escapeHtml(radUrl(r))}" target="_blank" rel="noopener" title="${radTekst.novaKartica()}">${escapeHtml(r.title)}</a>
                        <p class="rad-autori">${autoriHtml(r)}</p>
                    </div>
                    <span class="rad-izvor">${escapeHtml(radIzvor(r))}</span>
                    ${admin ? `<button type="button" class="btn btn--danger btn--xs" data-obrisi="${Number(r.id)}" aria-label="${escapeHtml(radTekst.obrisi(r.title))}">✕</button>` : ''}
                </li>`).join('')}
            </ul>
        </section>`).join('');
}

async function obrisiRad(id) {
    if (!confirm(t('deleteConfirm'))) return;
    try {
        const res = await fetch(`/api/radovi/${id}`, { method: 'DELETE' });
        if (!res.ok) return alert(res.status === 401 ? radTekst.prijava() : t('serverError'));
        loadRadovi();
    } catch (err) {
        console.error(err);
        alert(t('serverError'));
    }
}

async function urediOsobe(metoda, putanja, tijelo, uspjeh) {
    const poruka = document.getElementById('radovi-osobe-poruka');
    let tekst, ok = false;
    try {
        const res = await fetch('/api/radovi-osobe' + putanja, {
            method: metoda, headers: { 'Content-Type': 'application/json' }, body: tijelo && JSON.stringify(tijelo)
        });
        ok = res.ok;
        if (ok) await loadRadovi();
        tekst = ok ? uspjeh() : res.status === 409 ? radTekst.vecPostoji() : res.status === 401 ? radTekst.prijava() : t('serverError');
    } catch (err) {
        console.error(err);
        tekst = t('serverError');
    }
    poruka.textContent = tekst;
    poruka.style.color = ok ? 'var(--success)' : 'var(--danger)';
    return ok;
}

async function dodajRad(e) {
    e.preventDefault();
    const poruka = document.getElementById('radovi-message');
    let ok = false, tekst = t('serverError');
    try {
        const res = await fetch('/api/radovi/upload', { method: 'POST', body: new FormData(e.target) });
        ok = (await res.json()).success;
        tekst = t(ok ? 'successAdd' : 'errorAdd');
    } catch (err) { console.error(err); }
    poruka.textContent = tekst;
    poruka.style.color = ok ? 'var(--success)' : 'var(--danger)';
    if (ok) {
        e.target.reset();
        loadRadovi();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const el = id => document.getElementById(id);
    if (!el('radovi-list')) return;

    if (isLoggedIn()) {
        el('radovi-admin-panel').classList.remove('hidden');
        el('sidebar-login-btn').textContent = t('logout');
    }

    el('radovi-search').addEventListener('input', primijeniFiltre);
    el('filter-year').addEventListener('change', primijeniFiltre);
    el('radovi-godine').addEventListener('click', e => {
        const b = e.target.closest('.rad-stupac');
        if (!b) return;
        el('filter-year').value = b.getAttribute('aria-pressed') === 'true' ? '' : b.dataset.godina;
        primijeniFiltre();
    });
    el('radovi-osobe').addEventListener('click', e => {
        const b = e.target.closest('.rad-osoba');
        if (!b) return;
        radOsoba = radOsoba === b.dataset.ime ? '' : b.dataset.ime;
        primijeniFiltre();
    });
    el('reset-filters').addEventListener('click', () => {
        el('radovi-search').value = '';
        el('filter-year').value = '';
        radOsoba = '';
        primijeniFiltre();
        el('radovi-search').focus();
    });
    el('radovi-list').addEventListener('click', e => {
        const brisi = e.target.closest('[data-obrisi]');
        if (brisi) return obrisiRad(brisi.dataset.obrisi);
        const jos = e.target.closest('.rad-jos');
        if (!jos) return;
        const otvori = jos.getAttribute('aria-expanded') !== 'true';
        jos.parentNode.querySelector('.rad-kratko').hidden = otvori;
        jos.parentNode.querySelector('.rad-svi').hidden = !otvori;
        jos.setAttribute('aria-expanded', otvori);
        jos.textContent = otvori ? radTekst.manje() : radTekst.jos(jos.dataset.jos);
    });

    el('radovi-upload-form').addEventListener('submit', dodajRad);
    el('radovi-osobe-form').addEventListener('submit', async e => {
        e.preventDefault();
        const ime = el('radovi-osoba-ime').value.trim();
        const ok = await urediOsobe('POST', '', { name: ime },
            () => radTekst.dodano(ime, allRadovi.filter(r => radImaOsobu(r, ime)).length));
        if (ok) e.target.reset();
    });
    el('radovi-osobe-popis').addEventListener('click', e => {
        const b = e.target.closest('[data-ukloni]');
        const osoba = b && radOsobe.find(o => o.id === Number(b.dataset.ukloni));
        if (osoba && confirm(radTekst.ukloniPitanje(osoba.name))) urediOsobe('DELETE', '/' + osoba.id, null, () => '');
    });

    loadRadovi();
});
