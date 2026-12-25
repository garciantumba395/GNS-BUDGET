/* Intégrité des données : validation, migrations, récurrences, et stockage partagé entre onglets (simulé). */
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib.js');

const acc = id => ({ id, kind: 'bank', provider: '', name: id, balance: 0, cur: 'USD' });
const rule = o => ({ id: 'r1', type: 'exp', amount: 10, freq: 'monthly', start: '2026-01-05', end: '', lastRun: '', acc: 'a', cat: 'other', note: '', ...o });
const cfgR = rules => ({ ...L.defaultCfg(), accounts: [acc('a')], recurring: rules });
const t0 = o => ({ id: 'x' + Math.random(), type: 'exp', amount: 5, date: '2026-12-01', acc: 'a', cat: 'other', note: '', ...o });

/* ---- 5 : schéma ---- */
test('migrate : un schéma qui n\'est pas un entier entre 1 et SCHEMA est refusé (invalid)', () => {
  for (const schema of ['4', 4.5, 0, -1, NaN, null, 'abc', [], {}]) {
    assert.throws(() => L.migrate({ schema, cfg: {}, tx: [] }), /invalid/, 'schema=' + JSON.stringify(schema));
  }
  assert.throws(() => L.migrate({ schema: L.SCHEMA + 1, cfg: {}, tx: [] }), /schema-too-new/);
  assert.equal(L.migrate({ schema: 1, cfg: {}, tx: [] }).schema, L.SCHEMA);
  assert.equal(L.migrate({ cfg: {}, tx: [] }).schema, L.SCHEMA);   // ancien format sans schema : toujours accepté
  assert.throws(() => L.parseBackup(JSON.stringify({ schema: '4', cfg: {}, tx: [] })), /invalid/);
});

/* ---- 6 : validation stricte ---- */
test('sanitizeTx : dates calendaires invalides, montants énormes refusés', () => {
  assert.equal(L.sanitizeTx(t0({ date: '2026-02-31' })), null);
  assert.equal(L.sanitizeTx(t0({ date: '2026-99-99' })), null);
  assert.equal(L.sanitizeTx(t0({ date: '2025-1-5' })), null);
  assert.ok(L.sanitizeTx(t0({ date: '2024-02-29' })));
  assert.equal(L.sanitizeTx(t0({ amount: 1e308 })), null);
  assert.equal(L.sanitizeTx(t0({ amount: 1e12 + 1 })), null);
  assert.ok(L.sanitizeTx(t0({ amount: 1e12 })));
  assert.equal(L.sanitizeTx(t0({ type: 'trf', to: 'b', amountTo: 1e308 })), null);
});

test('migration 2→3 : une catégorie nommée constructor / __proto__ / toString reste un nom, pas une fonction', () => {
  const d = L.migrate({ schema: 2, cfg: { cur: 'USD', budgets: { constructor: 5, Logement: 10 }, accounts: [{ id: 'a', kind: 'toString', name: 'x', balance: 0, cur: 'USD' }] },
    tx: ['constructor', '__proto__', 'hasOwnProperty', 'Alimentation'].map((cat, i) => ({ id: 't' + i, type: 'exp', amount: 1, date: '2026-12-01', acc: 'a', cat })) });
  assert.deepEqual(d.tx.map(t => t.cat), ['constructor', '__proto__', 'hasOwnProperty', 'food']);
  assert.equal(d.cfg.budgets.constructor, 5);
  assert.equal(d.cfg.budgets.housing, 10);
  assert.equal(d.cfg.accounts[0].kind, 'cash');
});

/* ---- 4 : lignes écartées ---- */
test('migrate : compte et renvoie les lignes écartées (montant « 12,50 », date 2025-1-5, montant négatif, doublon)', () => {
  const bad = [
    { id: 'b1', type: 'exp', amount: '12,50', date: '2026-12-01' },
    { id: 'b2', type: 'exp', amount: 5, date: '2025-1-5' },
    { id: 'b3', type: 'exp', amount: -3, date: '2026-12-01' },
  ];
  const good = { id: 'g1', type: 'exp', amount: 5, date: '2026-12-01' };
  const d = L.migrate({ schema: 3, cfg: {}, tx: [...bad, good, { ...good }] });
  assert.equal(d.tx.length, 1);
  assert.equal(d.dropped.length, 4);
  assert.deepEqual(d.dropped.slice(0, 3), bad);
  assert.equal(L.migrate({ cfg: {}, tx: [good] }).dropped.length, 0);
  assert.deepEqual(Object.keys(d), ['schema', 'cfg', 'tx']);   // la forme des données enregistrées ne change pas
});

/* ---- 7 : récurrences ---- */
test('occurrencesBetween : hebdomadaire depuis 1970, calcul direct sans plafond caché', () => {
  const r = rule({ freq: 'weekly', start: '1970-01-01' });
  const ds = L.occurrencesBetween(r, '2017-11-23', '2018-01-10', Infinity);
  assert.deepEqual(ds, ['2017-11-30', '2017-12-07', '2017-12-14', '2017-12-21', '2017-12-28', '2018-01-04']);
  const all = L.occurrencesBetween(r, '', '2026-12-24', Infinity);
  assert.ok(all.length > 2500);   // l'ancienne boucle k<2500 s'arrêtait en 2017
  assert.equal(all[all.length - 1], '2026-12-24');
});

test('occurrencesBetween : mensuel, jour 31 et départ direct après `after`', () => {
  const r = rule({ start: '2002-01-31' });
  assert.deepEqual(L.occurrencesBetween(r, '2025-12-31', '2026-03-31', 10), ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.deepEqual(L.occurrencesBetween(r, '2026-02-28', '2026-03-31', 10), ['2026-03-31']);
});

test('upcoming : 100 règles hebdomadaires depuis 1970 restent rapides', () => {
  const rules = Array.from({ length: 100 }, (_, i) => rule({ id: 'r' + i, freq: 'weekly', start: '1970-01-01' }));
  const t = Date.now();
  const u = L.upcoming(cfgR(rules), '2026-12-24', 30);
  assert.ok(Date.now() - t < 50, 'trop lent : ' + (Date.now() - t) + ' ms');
  assert.ok(u.length >= 100);
});

test('dueTransactions : mensuel depuis 2002 => demande confirmation (pas de création silencieuse)', () => {
  const c = cfgR([rule({ start: '2002-01-05' })]);
  const r = L.dueTransactions(c, [], '2026-12-24');
  assert.equal(r.tx.length, 0);
  assert.equal(r.pending[0].count, 300);
  assert.equal(r.recurring[0].lastRun, '');   // règle inchangée tant que non confirmée
});

test('dueTransactions : 24 échéances ou moins sont rattrapées automatiquement, ids déterministes', () => {
  const c = cfgR([rule({ start: '2025-01-05' })]);   // 24 échéances jusqu'à 2026-12-05
  const r = L.dueTransactions(c, [], '2026-12-24');
  assert.equal(r.tx.length, 24);
  assert.equal(r.pending.length, 0);
  assert.equal(r.tx[0].id, 'r-r1-2025-01-05');
  const r25 = L.dueTransactions(cfgR([rule({ start: '2024-12-05' })]), [], '2026-12-24');
  assert.equal(r25.tx.length, 0);   // 25 échéances : confirmation requise
  assert.equal(r25.pending[0].count, 25);
});

test('dueTransactions : confirmé => tout est créé sans doublon ; skipDue ignore le passé sans rien créer', () => {
  const c = cfgR([rule({ start: '2002-01-05' })]);
  const ok = L.dueTransactions(c, [], '2026-12-24', { confirm: ['r1'] });
  assert.equal(ok.tx.length, 300);
  assert.equal(new Set(ok.tx.map(t => t.id)).size, 300);
  const again = L.dueTransactions({ ...c, recurring: ok.recurring }, ok.tx, '2026-12-24');
  assert.equal(again.tx.length, 0);
  const sk = L.skipDue(c, 'r1', '2026-12-24');
  assert.equal(sk.recurring[0].lastRun, '2026-12-05');
  assert.equal(L.dueTransactions(sk, [], '2026-12-24').tx.length, 0);
  assert.equal(L.dueTransactions(sk, [], '2027-01-06').tx.length, 1);
});

/* ---- 1, 2, 4 : stockage partagé (repli localStorage, deux « onglets » = deux instances sur le même localStorage) ---- */
function fakeLS() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}
function loadStorage(ls) {
  globalThis.localStorage = ls;
  globalThis.GNSLib = L;
  delete require.cache[require.resolve('../storage.js')];
  require('../storage.js');
  return globalThis.GNSStorage;
}
const seeded = () => {
  const ls = fakeLS();
  const S = loadStorage(ls);
  return { ls, S };
};
const goodTx = (id, o) => ({ id, type: 'exp', amount: 1, date: '2026-12-01', acc: 'a', cat: 'other', note: '', ...o });

test('stockage : un onglet périmé qui applique une opération globale (transform) ne fait pas perdre ce qu\'un autre onglet a écrit', async () => {
  const { S } = seeded();
  const A = await S.open(), B = await S.open();
  assert.equal(A.mode, 'localstorage');
  const cfg0 = { ...L.defaultCfg(), customCats: ['Zoo'], accounts: [acc('a')] };
  await A.load(); await A.replaceAll({ cfg: cfg0, tx: [] }); await B.load();
  for (const id of ['t1', 't2', 't3']) await A.put(goodTx(id, { cat: 'Zoo' }));
  // B est périmé (ne connaît pas t1..t3) et renomme la catégorie
  await B.transform(cur => { const r = L.renameCustomCat(cur.cfg, cur.tx, 'Zoo', 'Zoo2'); return { cfg: r.cfg, tx: r.txs }; });
  const fresh = await (await S.open()).load();
  assert.deepEqual(fresh.tx.map(t => t.id).sort(), ['t1', 't2', 't3']);
  assert.ok(fresh.tx.every(t => t.cat === 'Zoo2'));
});

test('stockage : put/del d\'un onglet périmé n\'écrasent pas les écritures de l\'autre onglet', async () => {
  const { S } = seeded();
  const A = await S.open(), B = await S.open();
  await A.load(); await A.replaceAll({ cfg: L.defaultCfg(), tx: [goodTx('a1')] }); await B.load();
  await A.put(goodTx('a2'));
  await B.put(goodTx('b1'));
  await B.del('a1');
  const ids = (await (await S.open()).load()).tx.map(t => t.id).sort();
  assert.deepEqual(ids, ['a2', 'b1']);
});

test('stockage : saveCfg fusionne clé par clé (mise à jour de cfg perdue entre onglets)', async () => {
  const { S } = seeded();
  const A = await S.open(), B = await S.open();
  const a = await A.load(), b = await B.load();
  a.cfg.cur = 'CDF'; await A.saveCfg(a.cfg);
  b.cfg.country = 'CD'; await B.saveCfg(b.cfg);   // B ne connaît pas la devise choisie par A
  const c = (await (await S.open()).load()).cfg;
  assert.equal(c.cur, 'CDF');
  assert.equal(c.country, 'CD');
});

test('stockage : read() et onChange() : l\'autre onglet est prévenu et relit l\'état', async () => {
  const { S } = seeded();
  const A = await S.open(), B = await S.open();
  await A.load(); await B.load();
  const got = new Promise(res => B.onChange(res));
  await A.put(goodTx('z1'));
  await Promise.race([got, new Promise((_, rej) => setTimeout(() => rej(new Error('pas de notification')), 2000))]);
  assert.deepEqual((await B.read()).tx.map(t => t.id), ['z1']);
});

test('stockage : une migration qui écarte des lignes garde l\'ancien jeu brut (legacyBackup) et les lignes écartées', async () => {
  const { ls, S } = seeded();
  const raw = { schema: 3, cfg: {}, tx: [{ id: 'ok', type: 'exp', amount: 1, date: '2026-12-01' }, { id: 'bad', type: 'exp', amount: '12,50', date: '2026-12-01' }, { id: 'bad2', type: 'exp', amount: 3, date: '2025-1-5' }] };
  ls.setItem('gns-data', JSON.stringify({ ...raw, meta: {} }));
  const A = await S.open();
  const d = await A.load();
  assert.equal(d.tx.length, 1);
  assert.equal(d.dropped.length, 2);
  const lb = await A.getMeta('legacyBackup');
  assert.equal(lb.schema, 3);
  assert.equal(lb.tx.length, 3);
  assert.deepEqual((await A.getMeta('dropped')).map(r => r.id), ['bad', 'bad2']);
});
