const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib.js');

const cfg = (over = {}) => ({ cur: 'USD', rate: 2800, budgets: {}, accounts: [], ...over });
const acc = (id, cur, balance = 0) => ({ id, kind: 'Banque', provider: 'X', name: id, balance, cur });
const tx = (o) => ({ id: Math.random().toString(36).slice(2), date: '2026-12-01', cat: 'Autres', note: '', acc: '', ...o });

test('conv : même devise, USD vers CDF, CDF vers USD', () => {
  assert.equal(L.conv(10, 'USD', 'USD', 2800), 10);
  assert.equal(L.conv(2, 'USD', 'CDF', 2800), 5600);
  assert.equal(L.conv(5600, 'CDF', 'USD', 2800), 2);
});

test('conv : un taux invalide retombe sur le taux par défaut', () => {
  assert.equal(L.conv(1, 'USD', 'CDF', 0), L.DEFAULT_RATE);
  assert.equal(L.conv(1, 'USD', 'CDF', -5), L.DEFAULT_RATE);
  assert.equal(L.conv(1, 'USD', 'CDF', undefined), L.DEFAULT_RATE);
});

test('solde : revenus, dépenses et virements dans la devise du compte', () => {
  const a = acc('a', 'USD', 500), b = acc('b', 'USD', 0);
  const txs = [
    tx({ type: 'exp', amount: 40, acc: 'a' }),
    tx({ type: 'inc', amount: 100, acc: 'a' }),
    tx({ type: 'trf', amount: 60, acc: 'a', to: 'b' }),
  ];
  assert.equal(L.balance(a, txs), 500 - 40 + 100 - 60);
  assert.equal(L.balance(b, txs), 60);
});

test('solde : virement entre devises crédite le montant reçu (amountTo)', () => {
  const usd = acc('usd', 'USD', 500), cdf = acc('cdf', 'CDF', 280000);
  const txs = [tx({ type: 'trf', amount: 100, acc: 'usd', to: 'cdf', amountTo: 275000 })];
  assert.equal(L.balance(usd, txs), 400);
  assert.equal(L.balance(cdf, txs), 555000);
});

test('solde : virement sans amountTo crédite le même montant', () => {
  const a = acc('a', 'USD', 10), b = acc('b', 'USD', 0);
  const txs = [tx({ type: 'trf', amount: 3, acc: 'a', to: 'b' })];
  assert.equal(L.balance(b, txs), 3);
});

test('solde : pas d\'erreur d\'arrondi flottant', () => {
  const a = acc('a', 'USD', 0.1);
  assert.equal(L.balance(a, [tx({ type: 'inc', amount: 0.2, acc: 'a' })]), 0.3);
});

test('totaux : convertis dans la devise d\'affichage', () => {
  const c = cfg({ accounts: [acc('u', 'USD', 400), acc('c', 'CDF', 554400)] });
  assert.equal(L.totalBalance(c, []), 598);
  const c2 = { ...c, cur: 'CDF' };
  assert.equal(L.totalBalance(c2, []), 400 * 2800 + 554400);
});

test('totaux : dépenses d\'un compte CDF converties en USD', () => {
  const c = cfg({ accounts: [acc('c', 'CDF', 0)] });
  assert.equal(L.sumConverted([tx({ type: 'exp', amount: 5600, acc: 'c' })], c), 2);
});

test('curOfAccount : compte inconnu = devise d\'affichage', () => {
  assert.equal(L.curOfAccount(cfg({ cur: 'CDF' }), 'zzz'), 'CDF');
  assert.equal(L.curOfAccount(cfg({ accounts: [acc('c', 'CDF')] }), 'c'), 'CDF');
});

test('shiftMonth : passage d\'année', () => {
  assert.equal(L.shiftMonth('2026-12', 1), '2027-01');
  assert.equal(L.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(L.shiftMonth('2026-12', -5), '2026-07');
});

test('sanitizeTx : refuse les opérations invalides', () => {
  const ok = { id: 'a', type: 'exp', amount: 5, date: '2026-12-01' };
  assert.ok(L.sanitizeTx(ok));
  assert.equal(L.sanitizeTx(null), null);
  assert.equal(L.sanitizeTx({ ...ok, type: 'x' }), null);
  assert.equal(L.sanitizeTx({ ...ok, amount: 'abc' }), null);
  assert.equal(L.sanitizeTx({ ...ok, amount: -1 }), null);
  assert.equal(L.sanitizeTx({ ...ok, date: '01/12/2026' }), null);
  assert.equal(L.sanitizeTx({ ...ok, id: '' }), null);
});

test('sanitizeTx : tronque les textes et ne garde que les champs connus', () => {
  const s = L.sanitizeTx({ id: 'a', type: 'exp', amount: '5', date: '2026-12-01', note: 'x'.repeat(200), evil: '<script>' });
  assert.equal(s.note.length, 80);
  assert.equal(s.amount, 5);
  assert.equal('evil' in s, false);
});

test('sanitizeTxList : supprime les doublons d\'identifiant', () => {
  const t = { id: 'a', type: 'exp', amount: 1, date: '2026-12-01' };
  assert.equal(L.sanitizeTxList([t, t, { ...t, id: 'b' }]).length, 2);
});

test('migrate v1 : les comptes sans devise gardent la devise d\'affichage de l\'époque', () => {
  const d = L.migrate({ cfg: { cur: 'CDF', accounts: [{ id: 'a', kind: 'Banque', name: 'R', balance: 100000 }] }, tx: [] });
  assert.equal(d.schema, L.SCHEMA);
  assert.equal(d.cfg.accounts[0].cur, 'CDF');
});

test('migrate v1 : ancienne devise EUR retombe sur USD, valeurs manquantes complétées', () => {
  const d = L.migrate({ cfg: { cur: 'EUR', accounts: [{ id: 'a' }] }, tx: [] });
  assert.equal(d.cfg.cur, 'USD');
  assert.equal(d.cfg.rate, L.DEFAULT_RATE);
  assert.equal(d.cfg.accounts[0].cur, 'USD');
  assert.equal(d.cfg.accounts[0].balance, 0);
});

test('migrate : données vides ou absentes donnent une configuration par défaut', () => {
  for (const x of [undefined, null, {}, 'n\'importe quoi']) {
    const d = L.migrate(x);
    assert.deepEqual(d.cfg, L.defaultCfg());
    assert.deepEqual(d.tx, []);
  }
});

test('migrate : idempotente', () => {
  const once = L.migrate({ cfg: { cur: 'CDF', accounts: [{ id: 'a', balance: 5 }] }, tx: [{ id: 't', type: 'exp', amount: 1, date: '2026-12-01' }] });
  assert.deepEqual(L.migrate(once), once);
});

test('migrate : refuse des données d\'une version plus récente', () => {
  assert.throws(() => L.migrate({ schema: L.SCHEMA + 1, cfg: {}, tx: [] }), /schema-too-new/);
});

test('parseBackup : accepte l\'ancien format (v:1, sans schema)', () => {
  const old = JSON.stringify({ v: 1, exported: '2026-12-24', cfg: { cur: 'USD', rate: 2800, budgets: {}, accounts: [{ id: 'a', kind: 'Banque', name: 'R', balance: 10 }] }, tx: [{ id: 't', type: 'inc', amount: 5, date: '2026-12-24', acc: 'a', cat: 'Salaire', note: '' }] });
  const d = L.parseBackup(old);
  assert.equal(d.tx.length, 1);
  assert.equal(d.cfg.accounts[0].cur, 'USD');
});

test('parseBackup : aller-retour avec makeBackup', () => {
  const c = L.sanitizeCfg({ cur: 'CDF', rate: 2750, budgets: { Logement: 100 }, accounts: [acc('a', 'USD', 5), acc('b', 'CDF', 9)] });
  const t = [{ id: 't', type: 'trf', amount: 1, date: '2026-12-24', acc: 'a', to: 'b', amountTo: 2750, cat: 'Virement', note: '' }];
  const d = L.parseBackup(JSON.stringify(L.makeBackup(c, t)));
  assert.deepEqual(d.cfg, c);
  assert.deepEqual(d.tx, t);
});

test('parseBackup : refuse les fichiers invalides', () => {
  for (const bad of ['', 'pas du json', '[]', '{}', '{"tx":[]}', '{"cfg":{},"tx":"x"}', 'null']) {
    assert.throws(() => L.parseBackup(bad), /invalid/, bad);
  }
});

test('parseBackup : refuse une sauvegarde plus récente que l\'application', () => {
  assert.throws(() => L.parseBackup(JSON.stringify({ schema: 99, cfg: {}, tx: [] })), /schema-too-new/);
});
