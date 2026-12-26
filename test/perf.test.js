/* Non-régression de performance : seuils LARGES (≈ 10 à 50 fois la durée mesurée), pour ne pas être fragiles en CI.
   Ils n'attrapent que les régressions grossières (retour à un recalcul par parcours complet à chaque affichage).
   Les mesures d'interface (téléphone simulé) sont dans docs/PERFORMANCE.md et test/perf-tools/bench.js, hors CI. */
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib.js');
const G = require('./perf-tools/gen.js');

const N = 50000;
const { cfg, tx } = G.dataset(N);
const clock = f => { const t = process.hrtime.bigint(); const r = f(); return { r, ms: Number(process.hrtime.bigint() - t) / 1e6 }; };

// Référence naïve (parcours complets), pour vérifier que l'index donne les mêmes résultats.
const naiveFlow = (acc, txs) => { let n = 0; for (const t of txs) { if (t.acc === acc.id) n += t.type === 'inc' ? t.amount : -t.amount; if (t.type === 'trf' && t.to === acc.id) n += t.amountTo != null ? t.amountTo : t.amount; } return n; };
const naiveMonth = (txs, m) => txs.filter(t => t.date.slice(0, 7) === m);

test('50 000 opérations : soldes, totaux et répartition en moins de 500 ms', () => {
  const months = L.monthsBack('2026-12', 12);
  const { ms } = clock(() => {
    L.totalBalance(cfg, tx); L.currencyTotals(cfg, tx); L.balanceByKind(cfg, tx);
    L.breakdown(tx, cfg, months, 'cat'); L.breakdown(tx, cfg, months, 'acc');
    L.alerts(cfg, tx, '2026-12');
    for (const m of months) { L.monthTotal(tx, cfg, m, 'inc'); L.monthTotal(tx, cfg, m, 'exp'); }
    L.topExpenses(tx, cfg, months, 5);
  });
  assert.ok(ms < 500, `trop lent : ${ms.toFixed(0)} ms`);
});

test('affichages répétés sur les mêmes données : l\'index est réutilisé (200 passes < 500 ms)', () => {
  L.totalBalance(cfg, tx);   // construit l'index
  const { ms } = clock(() => { for (let i = 0; i < 200; i++) { L.totalBalance(cfg, tx); L.balanceByKind(cfg, tx); L.monthTotal(tx, cfg, '2026-12', 'exp'); } });
  assert.ok(ms < 500, `trop lent : ${ms.toFixed(0)} ms`);
});

test('ajouter une opération à la fin met l\'index à jour sans tout recalculer', () => {
  const list = tx.slice();
  L.totalBalance(cfg, list);
  const { ms } = clock(() => { for (let i = 0; i < 500; i++) { list.push({ id: 'n' + i, type: 'exp', amount: 1, date: '2026-12-21', acc: 'a1', cat: 'food', note: '' }); L.totalBalance(cfg, list); } });
  assert.ok(ms < 500, `trop lent : ${ms.toFixed(0)} ms`);
  assert.equal(L.flow(cfg.accounts[0], list), naiveFlow(cfg.accounts[0], list));
});

test('l\'index donne les mêmes résultats qu\'un parcours complet', () => {
  for (const a of cfg.accounts) assert.ok(Math.abs(L.flow(a, tx) - naiveFlow(a, tx)) < 1e-6, a.id);
  for (const m of ['2022-03', '2025-07', '2026-12', '1999-01']) {
    assert.deepEqual(L.monthTx(tx, m), naiveMonth(tx, m));
    for (const type of ['inc', 'exp']) {
      const want = L.sumConverted(naiveMonth(tx, m).filter(t => t.type === type), cfg);
      assert.ok(Math.abs(L.monthTotal(tx, cfg, m, type) - want) < 1e-6 * Math.max(1, Math.abs(want)), m + type);
    }
  }
  // répartition par catégorie
  const months = L.monthsBack('2026-12', 12), set = new Set(months), want = new Map();
  for (const t of tx) if (t.type === 'exp' && set.has(t.date.slice(0, 7))) want.set(t.cat, (want.get(t.cat) || 0) + L.conv(t.amount, L.curOfAccount(cfg, t.acc), 'USD', cfg.rates));
  const got = L.breakdown(tx, cfg, months, 'cat');
  assert.equal(got.rows.length, want.size);
  for (const r of got.rows) assert.ok(Math.abs(r.amount - want.get(r.key)) < 0.02, r.key);
  // plus grosses dépenses
  const top = L.topExpenses(tx, cfg, months, 5);
  const ref = tx.filter(t => t.type === 'exp' && set.has(t.date.slice(0, 7))).map(t => L.conv(t.amount, L.curOfAccount(cfg, t.acc), 'USD', cfg.rates)).sort((a, b) => b - a).slice(0, 5);
  assert.deepEqual(top.map(x => x.v), ref);
});

test('un tableau remplacé ou raccourci est réindexé correctement', () => {
  const list = tx.slice(0, 1000);
  const before = L.flow(cfg.accounts[0], list);
  const shorter = list.slice(0, 500);
  assert.ok(Math.abs(L.flow(cfg.accounts[0], shorter) - naiveFlow(cfg.accounts[0], shorter)) < 1e-6);
  list.pop(); list.push({ id: 'z', type: 'inc', amount: 5, date: '2026-01-01', acc: cfg.accounts[0].id, cat: 'salary', note: '' });   // même longueur, autre dernier élément
  assert.ok(Math.abs(L.flow(cfg.accounts[0], list) - naiveFlow(cfg.accounts[0], list)) < 1e-6);
  assert.notEqual(before, undefined);
});

test('50 000 opérations : sauvegarde, lecture et validation en moins de 3 s', () => {
  const { ms } = clock(() => L.parseBackup(JSON.stringify(L.makeBackup(cfg, tx, new Date(0)))));
  assert.ok(ms < 3000, `trop lent : ${ms.toFixed(0)} ms`);
});

test('chiffrement d\'une grosse sauvegarde : le base64 par lots reste rapide et fidèle', async () => {
  const C = require('../crypto.js');
  const text = JSON.stringify(L.makeBackup(cfg, tx.slice(0, 20000), new Date(0)));
  const { r: p, ms } = clock(() => C.encrypt(text, 'phrase secrète', 100000));
  const env = await p;
  assert.equal(await C.decrypt(env, 'phrase secrète'), text);
  assert.ok(ms < 3000);
});
