/* ADIP Senzori — stranica /senzori/
   Najnovija slika senzora (aplikacija šalje jednu na sat), listanje zadnjih 20 slika
   i upravljanje tokenima. Stranica se sama ne osvježava i ne učitava mjerenja:
   dohvaća samo kratki popis slika i sliku koja se prikazuje.
   API: /api/senzori (vidi senzori/server/README.md). */
(function () {
  'use strict';

  var API = '/api/senzori';
  var KLJUC_LOZINKE = 'senzori_lozinka';   // samo sessionStorage (kartica)

  var $ = function (id) { return document.getElementById(id); };
  var slike = [];                 // najnovija prva
  var maxSlika = 20;
  var odabrana = -1;              // indeks u slike
  var admin = false;              // lozinka potvrđena na serveru

  /* ── pomoćne ── */

  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }

  function datum(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '—';
    return d.toLocaleString('hr-HR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function dohvati(url, opcije) {
    return fetch(url, Object.assign({ cache: 'no-store' }, opcije || {})).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) {
          var e = new Error((j && j.error) || ('HTTP ' + r.status));
          e.status = r.status;
          throw e;
        }
        return j;
      });
    });
  }

  function lozinka() {
    try { return sessionStorage.getItem(KLJUC_LOZINKE) || ''; } catch (e) { return ''; }
  }

  /* Administracija: lozinka se sprema (sessionStorage) tek kad je server potvrdi
     (GET /tokeni → 200). Kontrole za brisanje i tokene postoje samo u prijavljenom stanju;
     server ih ionako odbija bez lozinke (401). */
  function postaviAdmin(prijavljen, l) {
    if (prijavljen) {
      try { sessionStorage.setItem(KLJUC_LOZINKE, l); } catch (e) { }
    } else if (l !== false) {                         // false = samo sučelje, spremljeno ostaje
      try { sessionStorage.removeItem(KLJUC_LOZINKE); } catch (e) { }
    }
    admin = !!prijavljen;
    $('sz-admin-traka').classList.toggle('hidden', !admin);
    $('sz-prijava-link').classList.toggle('hidden', admin);
    $('sz-forma-prijava').classList.toggle('hidden', admin);
    $('sz-admin-blok').classList.toggle('hidden', !admin);
    $('sz-obrisi').classList.toggle('hidden', !admin || odabrana < 0);
    if (!admin) {
      $('sz-tokeni-tijelo').innerHTML = '';
      $('sz-tablica-tokena').classList.add('hidden');
      $('sz-token-vrijednost').textContent = '';
      $('sz-novi-token').classList.add('hidden');
    }
  }

  function prijava(ev) {
    ev.preventDefault();
    var l = $('sz-lozinka').value;
    if (!l) return;
    poruka('Provjeravam lozinku…');
    dohvati(API + '/tokeni', { headers: { 'X-Senzori-Lozinka': l } }).then(function (j) {
      $('sz-lozinka').value = '';
      postaviAdmin(true, l);
      poruka('Prijavljeni ste (administracija).', 'uspjeh');
      crtajTokene(j.tokeni || []);
    }).catch(function (e) {
      postaviAdmin(false);
      poruka(e.status === 401 ? 'Pogrešna lozinka — niste prijavljeni.' : 'Prijava nije uspjela (' + e.message + ').', 'greska');
    });
  }

  function odjava() {
    postaviAdmin(false);
    $('sz-lozinka').value = '';
    poruka('Odjavljeni ste.');
  }

  /* 401 na administratorskom pozivu → lozinka više ne vrijedi */
  function greskaAdmin(e) {
    if (e.status === 401) { postaviAdmin(false); poruka('Lozinka više ne vrijedi — prijavite se ponovno.', 'greska'); return true; }
    return false;
  }

  function poruka(tekst, vrsta) {
    var p = $('sz-poruka');
    p.textContent = tekst || '';
    p.className = 'sz-poruka' + (vrsta ? ' ' + vrsta : '');
  }

  function dan(d) { return d.toLocaleDateString('hr-HR', { day: 'numeric', month: 'numeric', year: 'numeric' }); }
  function sat(d) { return d.toLocaleTimeString('hr-HR', { hour: '2-digit', minute: '2-digit' }); }

  /* Razdoblje slike, npr. »29. 11. 2026. 13:00 – 14:00«; bez od/do vrijeme primitka. */
  function naslov(s) {
    var a = new Date(s.od), b = new Date(s.do);
    if (!s.od || !s.do || isNaN(a) || isNaN(b)) return datum(s.primljeno);
    return dan(a) + ' ' + sat(a) + ' – ' + (dan(a) === dan(b) ? '' : dan(b) + ' ') + sat(b);
  }

  function velicina(b) {
    return b ? Math.max(1, Math.round(b / 1024)) + ' kB' : '';
  }

  /* ── slike ── */

  function ucitaj() {
    return dohvati(API + '/slike').then(function (j) {
      slike = Array.isArray(j.slike) ? j.slike : [];
      if (j.maxSlika) maxSlika = j.maxSlika;
      crtajPopis();
    }).catch(function (e) {
      slike = [];
      var p = $('sz-popis');
      p.innerHTML = '';
      p.appendChild(el('p', 'sz-prazno', 'Popis slika nije dostupan (' + e.message + ').'));
    });
  }

  function crtajPopis() {
    var p = $('sz-popis');
    p.innerHTML = '';
    $('sz-broj').textContent = slike.length ? slike.length + ' / ' + maxSlika : '';
    if (!slike.length) { p.appendChild(el('p', 'sz-prazno', 'Još nema slika.')); return; }
    slike.forEach(function (s, i) {
      var b = el('button', 'sz-stavka' + (i === odabrana ? ' aktivna' : ''));
      b.type = 'button';
      b.appendChild(el('div', 'sz-stavka__datum', naslov(s)));
      b.appendChild(el('div', 'sz-stavka__info', [s.uredaj || s.deviceModel, velicina(s.bytes)].filter(Boolean).join(' · ')));
      b.addEventListener('click', function () { odaberi(i); });
      p.appendChild(b);
    });
  }

  function prazno(tekst) {
    odabrana = -1;
    $('sz-sadrzaj').classList.add('hidden');
    $('sz-odaberi').classList.remove('hidden');
    $('sz-odaberi').textContent = tekst || 'Još nema slika. Aplikacija šalje jednu sliku na sat kad je u njoj uključeno slanje.';
    $('sz-obrisi').classList.add('hidden');
  }

  function odaberi(i) {
    if (i < 0 || i >= slike.length) return;
    odabrana = i;
    var s = slike[i];
    $('sz-odaberi').classList.add('hidden');
    $('sz-sadrzaj').classList.remove('hidden');
    $('sz-naslov').textContent = naslov(s);
    $('sz-meta').textContent = [
      s.uredaj, s.deviceModel, s.sampleRateHz ? s.sampleRateHz + ' Hz' : '',
      'primljeno ' + datum(s.primljeno), velicina(s.bytes)
    ].filter(Boolean).join(' · ');
    var img = $('sz-slika');
    if (s.sirina && s.visina) { img.width = s.sirina; img.height = s.visina; }
    else { img.removeAttribute('width'); img.removeAttribute('height'); }
    img.alt = 'Grafovi senzora, ' + naslov(s);
    img.src = s.url;
    $('sz-slika-link').href = s.url;
    $('sz-novija').disabled = i === 0;
    $('sz-starija').disabled = i === slike.length - 1;
    $('sz-obrisi').classList.toggle('hidden', !admin);
    Array.prototype.forEach.call($('sz-popis').querySelectorAll('.sz-stavka'), function (b, k) {
      b.classList.toggle('aktivna', k === i);
    });
    // najnovija bez parametra (poveznica uvijek pokazuje trenutnu), starije ?slika=<id>
    try { history.replaceState(null, '', i === 0 ? location.pathname : '?slika=' + encodeURIComponent(s.id)); } catch (e) { }
  }

  function obrisiSliku() {
    var l = lozinka();
    var s = slike[odabrana];
    if (!s || !admin || !l) return;
    if (!confirm('Trajno obrisati sliku »' + naslov(s) + '«?')) return;
    var i = odabrana;
    dohvati(API + '/slike/' + encodeURIComponent(s.id), { method: 'DELETE', headers: { 'X-Senzori-Lozinka': l } })
      .then(function () {
        odabrana = -1;
        return ucitaj().then(function () {
          if (slike.length) odaberi(Math.min(i, slike.length - 1)); else prazno();
        });
      })
      .catch(function (e) {
        greskaAdmin(e);
        alert('Brisanje nije uspjelo: ' + e.message);
      });
  }

  /* ── tokeni (samo prijavljeni) ── */

  function kreirajToken(ev) {
    ev.preventDefault();
    var l = lozinka();
    if (!admin || !l) return;
    poruka('Izrađujem token…');
    dohvati(API + '/tokeni', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lozinka: l, naziv: $('sz-naziv').value.trim() })
    }).then(function (j) {
      $('sz-token-vrijednost').textContent = j.token;
      $('sz-novi-token').classList.remove('hidden');
      $('sz-naziv').value = '';
      poruka('Token »' + j.naziv + '« je izrađen (id ' + j.id + ').', 'uspjeh');
      popisTokena();
    }).catch(function (e) {
      if (!greskaAdmin(e)) poruka(e.message, 'greska');
    });
  }

  function popisTokena() {
    var l = lozinka();
    if (!admin || !l) return;
    dohvati(API + '/tokeni', { headers: { 'X-Senzori-Lozinka': l } }).then(function (j) {
      crtajTokene(j.tokeni || []);
    }).catch(function (e) {
      if (!greskaAdmin(e)) poruka(e.message, 'greska');
    });
  }

  function crtajTokene(tokeni) {
    if (!admin) return;
    var tb = $('sz-tokeni-tijelo');
    tb.innerHTML = '';
    if (!tokeni.length) {
      var r0 = el('tr'); var td0 = el('td', null, 'Nema tokena.'); td0.colSpan = 5; r0.appendChild(td0); tb.appendChild(r0);
    }
    tokeni.forEach(function (t) {
      var r = el('tr');
      r.appendChild(el('td', null, t.naziv));
      r.appendChild(el('td', null, t.id));
      r.appendChild(el('td', null, datum(t.created)));
      r.appendChild(el('td', null, t.lastUsed ? datum(t.lastUsed) : '—'));
      var td = el('td');
      var b = el('button', 'btn btn--danger btn--xs', 'Opozovi');
      b.type = 'button';
      b.addEventListener('click', function () { opozovi(t); });
      td.appendChild(b);
      r.appendChild(td);
      tb.appendChild(r);
    });
    $('sz-tablica-tokena').classList.remove('hidden');
  }

  function opozovi(t) {
    if (!admin) return;
    if (!confirm('Opozvati token »' + t.naziv + '« (' + t.id + ')? Aplikacija s tim tokenom više neće moći slati slike.')) return;
    dohvati(API + '/tokeni/' + encodeURIComponent(t.id), { method: 'DELETE', headers: { 'X-Senzori-Lozinka': lozinka() } })
      .then(function () { poruka('Token »' + t.naziv + '« je opozvan.', 'uspjeh'); popisTokena(); })
      .catch(function (e) { if (!greskaAdmin(e)) poruka(e.message, 'greska'); });
  }

  function kopiraj() {
    var t = $('sz-token-vrijednost').textContent;
    var gotovo = function () { $('sz-kopiraj').textContent = 'Kopirano ✓'; setTimeout(function () { $('sz-kopiraj').textContent = 'Kopiraj'; }, 2000); };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(t).then(gotovo, function () { odaberiTekst(); });
    } else {
      odaberiTekst();
      try { if (document.execCommand('copy')) gotovo(); } catch (e) { }
    }
  }

  function odaberiTekst() {
    var r = document.createRange();
    r.selectNodeContents($('sz-token-vrijednost'));
    var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  }

  /* ── start ── */

  document.addEventListener('DOMContentLoaded', function () {
    // spremljena lozinka (ista kartica) vrijedi tek kad je server ponovno potvrdi
    postaviAdmin(false, false);
    var spremljena = lozinka();
    if (spremljena) {
      dohvati(API + '/tokeni', { headers: { 'X-Senzori-Lozinka': spremljena } })
        .then(function (j) { postaviAdmin(true, spremljena); crtajTokene(j.tokeni || []); })
        .catch(function (e) { if (e.status === 401) postaviAdmin(false); });
    }
    $('sz-novija').addEventListener('click', function () { odaberi(odabrana - 1); });
    $('sz-starija').addEventListener('click', function () { odaberi(odabrana + 1); });
    $('sz-obrisi').addEventListener('click', obrisiSliku);
    $('sz-forma-token').addEventListener('submit', kreirajToken);
    $('sz-popis-tokena').addEventListener('click', popisTokena);
    $('sz-kopiraj').addEventListener('click', kopiraj);
    $('sz-forma-prijava').addEventListener('submit', prijava);
    $('sz-odjava').addEventListener('click', odjava);
    $('sz-odjava-2').addEventListener('click', odjava);
    $('sz-prijava-link').addEventListener('click', function () {
      $('sz-tokeni').open = true;
      $('sz-tokeni').scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(function () { $('sz-lozinka').focus(); }, 300);
    });

    ucitaj().then(function () {
      if (!slike.length) { prazno($('sz-popis').querySelector('.sz-prazno').textContent === 'Još nema slika.' ? null : 'Slike trenutno nisu dostupne.'); return; }
      // ?slika=<id> otvara tu sliku; inače najnovija
      var trazena = new URLSearchParams(location.search).get('slika');
      var i = slike.findIndex(function (s) { return s.id === trazena; });
      odaberi(i >= 0 ? i : 0);
    });
  });
})();
