const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib.js');

const R = { CDF: 2800 };
const cfg = (over = {}) => ({ cur: 'USD', rates: R, budgets: {}, accounts: [], country: '', lang: '', ...over });
const acc = (id, cur, balance = 0) => ({ id, kind: 'bank', provider: 'X', name: id, balance, cur });
const tx = (o) => ({ id: Math.random().toString(36).slice(2), date: '2026-12-01', cat: 'other', note: '', acc: '', ...o });

test('conv : même devise, USD vers CDF, CDF vers USD', () => {
  assert.equal(L.conv(10, 'USD', 'USD', R), 10);
  assert.equal(L.conv(2, 'USD', 'CDF', R), 5600);
  assert.equal(L.conv(5600, 'CDF', 'USD', R), 2);
});

test('conv : taux manquant ou invalide donne NaN (jamais un taux inventé), sauf montant nul', () => {
  assert.ok(Number.isNaN(L.conv(1, 'USD', 'CDF', {})));
  assert.ok(Number.isNaN(L.conv(1, 'USD', 'CDF', { CDF: -5 })));
  assert.equal(L.conv(0, 'USD', 'CDF', {}), 0);
});

test('conv : le franc CFA se déduit de l\'euro (parité fixe) et inversement', () => {
  assert.ok(Math.abs(L.conv(1, 'EUR', 'XAF', { EUR: 0.9 }) - 655.957) < 1e-9);
  assert.ok(Math.abs(L.conv(655.957, 'XAF', 'EUR', { XAF: 600 }) - 1) < 1e-9);
  assert.ok(Math.abs(L.conv(100, 'USD', 'XAF', { EUR: 0.9 }) - 100 * 0.9 * 655.957) < 1e-6);
});

test('missingRates : liste les devises sans taux parmi celles des comptes', () => {
  const c = cfg({ rates: {}, accounts: [acc('a', 'USD'), acc('b', 'CDF')] });
  assert.deepEqual(L.missingRates(c), ['CDF']);
  assert.deepEqual(L.missingRates(cfg({ accounts: [acc('b', 'CDF')] })), []);
  assert.deepEqual(L.missingRates(cfg({ rates: {}, accounts: [acc('a', 'USD')] })), []);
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
  assert.equal(d.cfg.accounts[0].kind, 'bank');
  assert.deepEqual(d.cfg.rates, { CDF: 2800 });
  assert.equal(d.schema, L.SCHEMA);
  assert.equal(d.cfg.accounts[0].cur, 'CDF');
});

test('migrate v1 : ancienne devise EUR retombe sur USD, valeurs manquantes complétées', () => {
  const d = L.migrate({ cfg: { cur: 'EUR', accounts: [{ id: 'a' }] }, tx: [] });
  assert.equal(d.cfg.cur, 'USD');
  assert.deepEqual(d.cfg.rates, {});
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
  assert.equal(d.tx[0].cat, 'salary');
});

test('parseBackup : aller-retour avec makeBackup', () => {
  const c = L.sanitizeCfg({ cur: 'CDF', rates: { CDF: 2750 }, budgets: { housing: 100 }, accounts: [acc('a', 'USD', 5), acc('b', 'CDF', 9)] });
  const t = [{ id: 't', type: 'trf', amount: 1, date: '2026-12-24', acc: 'a', to: 'b', amountTo: 2750, cat: 'transfer', note: '' }];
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

test('breakdown : dépenses par catégorie, converties, triées, avec parts', () => {
  const c = cfg({ accounts: [acc('u', 'USD'), acc('c', 'CDF')] });
  const txs = [
    tx({ type: 'exp', amount: 30, acc: 'u', cat: 'food' }),
    tx({ type: 'exp', amount: 5600, acc: 'c', cat: 'food' }),        // 2 $
    tx({ type: 'exp', amount: 8, acc: 'u', cat: 'transport' }),
    tx({ type: 'inc', amount: 999, acc: 'u', cat: 'salary' }),       // ignoré
    tx({ type: 'exp', amount: 50, acc: 'u', cat: 'food', date: '2026-10-01' }), // hors période
  ];
  const b = L.breakdown(txs, c, ['2026-12'], 'cat');
  assert.deepEqual(b.rows.map(r => [r.key, r.amount]), [['food', 32], ['transport', 8]]);
  assert.equal(b.total, 40);
  assert.equal(b.rows[0].pct, 0.8);
  const byAcc = L.breakdown(txs, c, ['2026-12'], 'acc');
  assert.deepEqual(byAcc.rows.map(r => [r.key, r.amount]), [['u', 38], ['c', 2]]);
});

test('breakdown : une dépense sans taux de change est comptée à part, pas inventée', () => {
  const c = cfg({ rates: {}, accounts: [acc('c', 'CDF')] });
  const b = L.breakdown([tx({ type: 'exp', amount: 100, acc: 'c', cat: 'food' })], c, ['2026-12'], 'cat');
  assert.equal(b.missing, 1);
  assert.equal(b.total, 0);
});

test('monthsBack : n mois jusqu\'au mois donné, passage d\'année', () => {
  assert.deepEqual(L.monthsBack('2027-02', 4), ['2026-11', '2026-12', '2027-01', '2027-02']);
  assert.deepEqual(L.monthsBack('2026-12', 1), ['2026-12']);
});

test('toCsv : échappe les guillemets et neutralise les formules', () => {
  assert.equal(L.csvCell('a,b'), '"a,b"');
  assert.equal(L.csvCell('dit "oui"'), '"dit ""oui"""');
  assert.equal(L.csvCell('=1+1'), "'=1+1");
  assert.equal(L.csvCell('@cmd'), "'@cmd");
  assert.equal(L.csvCell(-5), '-5');
  assert.equal(L.toCsv([['a', 1], ['b', 'x\ny']]), 'a,1\r\nb,"x\ny"');
});

test('profil et première utilisation : valeurs par défaut, validation de la date de naissance', () => {
  const d = L.defaultCfg();
  assert.deepEqual(d.profile, { name: '', birth: '' });
  assert.equal(d.onboarded, false);
  const c = L.sanitizeCfg({ profile: { name: '  Marie   Ngoy  ', birth: '1990-05-17' }, onboarded: true });
  assert.deepEqual(c.profile, { name: 'Marie Ngoy', birth: '1990-05-17' });
  assert.equal(c.onboarded, true);
  assert.equal(L.sanitizeCfg({ profile: { birth: '2999-01-01' } }).profile.birth, '');
  assert.equal(L.sanitizeCfg({ profile: { birth: '1800-01-01' } }).profile.birth, '');
  assert.equal(L.sanitizeCfg({ profile: { birth: 'hier' } }).profile.birth, '');
  assert.equal(L.sanitizeCfg({ onboarded: 'oui' }).onboarded, false);
  assert.equal(L.sanitizeCfg({ profile: { name: 'x'.repeat(200) } }).profile.name.length, 60);
});

test('migration : les anciens utilisateurs (avec données) ne repassent pas par l\'assistant', () => {
  assert.equal(L.migrate({ cfg: { accounts: [{ id: 'a', balance: 1 }] }, tx: [] }).cfg.onboarded, true);
  assert.equal(L.migrate({ cfg: {}, tx: [{ id: 't', type: 'exp', amount: 1, date: '2026-12-01' }] }).cfg.onboarded, true);
  assert.equal(L.migrate({}).cfg.onboarded, false);
});

test('catégories personnelles : normalisées, sans doublon, sans collision avec les catégories prédéfinies', () => {
  const c = L.sanitizeCfg({ customCats: ['  Coiffure ', 'coiffure', 'food', 'Transfer', '', 'Tontine  du  quartier', 5] });
  assert.deepEqual(c.customCats, ['Coiffure', 'Tontine du quartier', '5']);
  assert.equal(L.normCat('x'.repeat(100)).length, 40);
});

test('autre source de revenus : type de compte valide, cumuls par devise et par type', () => {
  const c = L.sanitizeCfg({ cur: 'USD', rates: { CDF: 2800 }, accounts: [
    { id: 'a', kind: 'bank', name: 'R', balance: 100, cur: 'USD' },
    { id: 'b', kind: 'mobile', name: 'M', balance: 280000, cur: 'CDF' },
    { id: 'c', kind: 'cash', name: 'E', balance: 50, cur: 'USD' },
    { id: 'd', kind: 'other', name: 'Loyers', balance: 28000, cur: 'CDF' },
  ] });
  assert.equal(c.accounts[3].kind, 'other');
  assert.deepEqual(L.currencyTotals(c, []), { USD: 150, CDF: 308000 });
  const k = L.balanceByKind(c, []);
  assert.deepEqual(k.rows.map(r => [r.kind, r.amount]), [['bank', 100], ['mobile', 100], ['cash', 50], ['other', 10]]);
  assert.equal(k.total, 260);
  assert.equal(L.totalBalance(c, []), 260);
  assert.equal(L.balanceByKind({ ...c, rates: {} }, []).missing, 2);
});
