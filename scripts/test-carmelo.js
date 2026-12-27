#!/usr/bin/env node
/* Čitanje CARMELO grafova iz HTML-a (lib/carmelo.js):  node scripts/test-carmelo.js */
'use strict';
const assert = require('assert');
const { procitaj } = require('../lib/carmelo');

const f64 = a => ({ __ndarray__: Buffer.from(new Float64Array(a).buffer).toString('base64'), dtype: 'float64', shape: [a.length] });
const sad = Date.now();
const stranica = (postaja, vremena = [sad - 2000, sad - 1000]) => [
    { max_power: f64([-114, -109.5]), durata: f64([42, 98]) },
    { noise: [-118.2, -121.02], durata: f64([42, 98]) }
].map(d => ({ date_event: f64(vremena), file: ['a', 'b'], observator: [postaja, postaja], naziv: ["l'eco \"x\""], ...d }))
    .map(data => JSON.stringify({ id: { roots: { references: [{ type: 'ColumnDataSource', attributes: { data } }] } } }))
    .map(j => `var docs_json = '${j.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}';\n`).join('');

assert.deepStrictEqual(procitaj(stranica('AAD - Rijeka (CRO)')), [[sad - 2000, -114, -118.2, 42], [sad - 1000, -109.5, -121.02, 98]]);
assert.throws(() => procitaj(stranica('Budrio BO (ITA)')), /druge postaje/);
assert.strictEqual(procitaj(stranica('AAD - Rijeka (CRO)', [NaN, sad])).length, 1);
assert.throws(() => procitaj(stranica('AAD - Rijeka (CRO)', [0, 1e300])), /ispravnih/);
assert.throws(() => procitaj(stranica('AAD - Rijeka (CRO)', Array(9000).fill(sad))), /Neispravan stupac/);
assert.throws(() => procitaj('<html></html>'), /nema grafova/);
console.log('OK');
