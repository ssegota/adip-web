#!/usr/bin/env node
/* Jednokratna dopuna 2026-12-27: vrste postojećih radova i novi radovi iz radovi-dopuna.json.
 *   node deploy/radovi-dopuna.js <radovi.json>
 * Smije se pokrenuti više puta: ne mijenja već upisanu vrstu i ne dodaje istu poveznicu dvaput. */
const fs = require('fs');
const file = process.argv[2];
const radovi = JSON.parse(fs.readFileSync(file, 'utf8'));
const { vrste, novi } = require('./radovi-dopuna.json');
radovi.forEach(r => { if (!r.vrsta && vrste[r.id]) r.vrsta = vrste[r.id]; });
const dodati = novi.filter(n => !radovi.some(r => r.link === n.link));
fs.writeFileSync(file, JSON.stringify([...dodati, ...radovi], null, 2));
console.log(`dodano ${dodati.length}, ukupno ${radovi.length + dodati.length}, bez vrste ${radovi.filter(r => !r.vrsta).length}`);
