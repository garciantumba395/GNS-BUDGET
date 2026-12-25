const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../catalog.js');

const VALID_CUR = ['USD', 'EUR', 'CDF', 'XAF'];

test('catalogue : intégrité (pas de doublon, noms 1–40 caractères, devises valides)', () => {
  assert.deepEqual(Object.keys(C.COUNTRIES).sort(), ['CD', 'CG', 'CM', 'GA']);
  for (const [code, c] of Object.entries(C.COUNTRIES)) {
    for (const key of ['banks', 'mobile']) {
      const list = c[key];
      assert.ok(list.length > 0, `${code}.${key} vide`);
      assert.equal(new Set(list.map(x => x.toLowerCase())).size, list.length, `doublon dans ${code}.${key}`);
      for (const n of list) {
        assert.equal(typeof n, 'string');
        assert.ok(n.trim() === n && n.length >= 1 && n.length <= 40, `nom invalide « ${n} » (${code}.${key})`);
      }
    }
    assert.ok(c.cur.length > 0 && new Set(c.cur).size === c.cur.length);
    for (const cur of c.cur) assert.ok(VALID_CUR.includes(cur), `devise ${cur} invalide (${code})`);
    assert.ok(c.fr && c.en && c.tz.length > 0);
  }
});

test('catalogue : devises ayant cours (CDF/USD en RDC ; XAF seul en zone CEMAC)', () => {
  assert.deepEqual(C.COUNTRIES.CD.cur, ['CDF', 'USD']);
  for (const k of ['CG', 'CM', 'GA']) assert.deepEqual(C.COUNTRIES[k].cur, ['XAF']);
});

test('catalogue : fuseaux horaires uniques et pays retrouvé', () => {
  const all = Object.values(C.COUNTRIES).flatMap(c => c.tz);
  assert.equal(new Set(all).size, all.length);
  assert.equal(C.countryFromTimezone('Africa/Douala'), 'CM');
  assert.equal(C.countryFromTimezone('Africa/Libreville'), 'GA');
  assert.equal(C.countryFromTimezone('Europe/Paris'), '');
});

test('catalogue : noms disparus ou erronés absents', () => {
  const names = ['CD', 'CG', 'CM', 'GA'].flatMap(k => [...C.COUNTRIES[k].banks, ...C.COUNTRIES[k].mobile]);
  for (const bad of ['Société Générale Cameroun', 'Africell Money', 'Express Union Mobile', 'Orange Money Gabon'])
    assert.ok(!names.includes(bad), bad);
});

test('providers() et currencies() : API inchangée', () => {
  assert.ok(C.providers('CM', 'mobile').includes('MTN MoMo'));
  assert.ok(!C.providers('CM', 'mobile').includes('M-Pesa'));
  assert.ok(C.providers('', 'bank').includes('Rawbank'));
  assert.deepEqual(C.providers('CM', 'x'), []);
  assert.deepEqual(C.currencies('CM', ['USD', 'EUR', 'XAF']), ['XAF', 'USD', 'EUR']);
});
