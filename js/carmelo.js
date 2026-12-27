/* =====================================================================
 *  ADIP — CARMELO: radio odjeci meteora (antena na Pulskoj Zvjezdarnici)
 *
 *  Kartica se ubacuje sama u #main-services-grid. Podaci dolaze s
 *  /api/carmelo (lib/carmelo.js) i učitavaju se tek kad se kartica otvori.
 *  Ovisi o: main.js (getCurrentLang), Chart.js.
 * ===================================================================== */
(function () {
  'use strict';

  const LANG = (typeof getCurrentLang === 'function') ? getCurrentLang() : 'hr';
  const LOCALE = { hr: 'hr-HR', en: 'en-GB', it: 'it-IT' }[LANG] || 'hr-HR';
  const IZVOR = 'http://www.astrofiliabologna.it/elenco_carmelo';

  const T = {
    hr: {
      naslov: 'CARMELO – radio meteori', opis: 'Meteori koje hvata antena na Zvjezdarnici',
      antena: 'Antena je postavljena na Pulskoj Zvjezdarnici, uz podršku Astronomskog društva „Istra” Pula.',
      mreza: 'U mreži CARMELO postaja se vodi pod nazivom „AAD - Rijeka (CRO)”.',
      ucitavam: 'Učitavam podatke…', greska: 'Podaci trenutno nisu dostupni.',
      snaga: 'Primljena snaga (dBm)', sum: 'Razina šuma (dBm)', vrijeme: 'Datum i vrijeme (UTC)',
      trajanje: 'trajanje', velicina: 'Svaki trokut je jedan radio odjek meteora; veći trokut znači dulji odjek.',
      osvjezeno: 'Podaci se osvježavaju jednom dnevno. Zadnje osvježavanje:',
      izvor: 'Izvor: CARMELO, Astrofili a Bologna', upute: '(na stranici odaberite „AAD - Rijeka (CRO)”)'
    },
    en: {
      naslov: 'CARMELO – radio meteors', opis: 'Meteors picked up by the antenna at the Observatory',
      antena: 'The antenna is hosted at the Pula Observatory, with the support of the Astronomical Society "Istra" Pula.',
      mreza: 'In the CARMELO network the station is listed as "AAD - Rijeka (CRO)".',
      ucitavam: 'Loading data…', greska: 'Data is currently unavailable.',
      snaga: 'Received power (dBm)', sum: 'Noise level (dBm)', vrijeme: 'Date and time (UTC)',
      trajanje: 'duration', velicina: 'Each triangle is one radio meteor echo; a larger triangle means a longer echo.',
      osvjezeno: 'Data is refreshed once a day. Last refresh:',
      izvor: 'Source: CARMELO, Astrofili a Bologna', upute: '(select "AAD - Rijeka (CRO)" on the page)'
    },
    it: {
      naslov: 'CARMELO – radiometeore', opis: 'Meteore captate dall\'antenna dell\'Osservatorio',
      antena: 'L\'antenna è ospitata presso l\'Osservatorio di Pola, con il supporto della Società Astronomica "Istra" Pola.',
      mreza: 'Nella rete CARMELO la stazione è indicata come "AAD - Rijeka (CRO)".',
      ucitavam: 'Caricamento dati…', greska: 'Dati al momento non disponibili.',
      snaga: 'Potenza ricevuta (dBm)', sum: 'Livello di rumore (dBm)', vrijeme: 'Data e ora (UTC)',
      trajanje: 'durata', velicina: 'Ogni triangolo è un\'eco radio di una meteora; un triangolo più grande indica un\'eco più lunga.',
      osvjezeno: 'I dati vengono aggiornati una volta al giorno. Ultimo aggiornamento:',
      izvor: 'Fonte: CARMELO, Astrofili a Bologna', upute: '(selezionare "AAD - Rijeka (CRO)" nella pagina)'
    }
  }[LANG];

  const DAN = 24 * 3600 * 1000;
  const datum = (ms, opcije) => new Date(ms).toLocaleString(LOCALE, { timeZone: 'UTC', ...opcije });
  let grafovi = [];

  function graf(canvas, tocke, naslovY) {
    const vremena = tocke.map(t => t.x);
    return new Chart(canvas, {
      type: 'scatter',
      data: {
        datasets: [{
          data: tocke, pointStyle: 'triangle', backgroundColor: '#00d4ff', borderColor: '#00d4ff',
          pointRadius: tocke.map(t => t.r), pointHoverRadius: tocke.map(t => t.r + 2)
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            displayColors: false,
            callbacks: {
              label: c => [
                datum(c.raw.x, { dateStyle: 'short', timeStyle: 'medium' }) + ' UTC',
                c.raw.y.toFixed(2) + ' dBm',
                T.trajanje + ': ' + Math.round(c.raw.t) + ' ms'
              ]
            }
          }
        },
        scales: {
          x: {
            type: 'linear', min: Math.min(...vremena) - DAN / 12, max: Math.max(...vremena) + DAN / 12,
            title: { display: true, text: T.vrijeme, color: '#aaa' },
            // Oznake u ponoć po UTC-u
            afterBuildTicks: os => {
              os.ticks = [];
              for (let t = Math.ceil(os.min / DAN) * DAN; t <= os.max; t += DAN) os.ticks.push({ value: t });
            },
            ticks: { color: '#aaa', callback: v => datum(v, { day: 'numeric', month: 'numeric' }) },
            grid: { color: 'rgba(255,255,255,0.1)' }
          },
          y: {
            grace: '10%', title: { display: true, text: naslovY, color: '#aaa' },
            ticks: { color: '#aaa' }, grid: { color: 'rgba(255,255,255,0.1)' }
          }
        }
      }
    });
  }

  async function otvori() {
    const modal = document.getElementById('service-modal');
    const tijelo = document.getElementById('modal-body');
    if (!modal || !tijelo) return;
    grafovi.forEach(g => g.destroy());
    grafovi = [];

    document.getElementById('modal-title').textContent = T.naslov;
    tijelo.innerHTML = `
      <div id="carmelo-prikaz" style="padding: 1rem; max-width: 1100px; margin: 0 auto;">
        <p style="margin: 0 0 0.25rem; font-weight: 600;">${T.antena}</p>
        <p style="margin: 0 0 1rem; color: var(--text-secondary); font-size: 0.9rem;">${T.mreza} ${T.velicina}</p>
        <div id="carmelo-grafovi"><p role="status" style="color: var(--text-secondary);">${T.ucitavam}</p></div>
        <p style="margin: 1rem 0 0; color: var(--text-secondary); font-size: 0.85rem;">
          <span id="carmelo-datum"></span>
          <a href="${IZVOR}" target="_blank" rel="noopener" style="color: var(--accent-primary);">${T.izvor}</a> ${T.upute}
        </p>
      </div>`;
    modal.classList.add('active');
    const mjesto = document.getElementById('carmelo-grafovi');

    try {
      const res = await fetch('/api/carmelo');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const { dohvaceno, dogadaji } = await res.json();
      if (!mjesto.isConnected) return; // prozor je u međuvremenu zatvoren
      if (!dogadaji.length) throw new Error('nema događaja');

      mjesto.innerHTML = [T.snaga, T.sum].map(n => `
        <h4 style="margin: 0.5rem 0;">${n}</h4>
        <div style="position: relative; height: 320px; margin-bottom: 1rem;">
          <canvas role="img" aria-label="${n}"></canvas></div>`).join('');
      const [c1, c2] = mjesto.querySelectorAll('canvas');
      // Veličina kao u izvorniku: polumjer = ln(trajanje u ms)
      grafovi.push(graf(c1, dogadaji.map(([x, y, , t]) => ({ x, y, t, r: Math.max(2, Math.log(t)) })), 'dBm'));
      grafovi.push(graf(c2, dogadaji.filter(d => d[2] !== null).map(([x, , y, t]) => ({ x, y, t, r: 3 })), 'dBm'));
      document.getElementById('carmelo-datum').textContent = T.osvjezeno + ' ' +
        new Date(dohvaceno).toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Zagreb' }) + '. ';
    } catch (e) {
      console.warn('[ADIP carmelo]', e);
      if (mjesto.isConnected) mjesto.innerHTML = `<p role="status">${T.greska}</p>`;
    }
  }

  const grid = document.getElementById('main-services-grid');
  if (!grid) return;
  const card = document.createElement('div');
  card.className = 'service-card glass-card';
  card.id = 'carmelo-card';
  card.style.cursor = 'pointer';
  card.innerHTML = `<h3 class="service-title">${T.naslov}</h3><p>${T.opis}</p>`;
  card.addEventListener('click', otvori);
  grid.appendChild(card);
})();
