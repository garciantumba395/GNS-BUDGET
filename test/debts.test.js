/* Dettes et prêts : calculs purs (intérêts, remboursements partiels, échéances, fiches par personne, nettoyage des données). */
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib.js');
const S = require('../sync.js');

const debt = o => ({ id: 'd1', dir: 'lent', who: 'Jean Kabila', cur: 'USD', amount: 100, date: '2026-01-10', pays: [], ...o });
const cfgOf = (debts, extra) => L.sanitizeCfg({ accounts: [], rates: { CDF: 2800 }, debts, ...extra });

test('sanitizeDebts : champs normalisés, lignes invalides écartées, rien d\'ajouté sans dette', () => {
  assert.equal(L.sanitizeCfg({}).debts, undefined, 'pas de clé debts si aucune dette (formats et sauvegardes inchangés)');
  const c = cfgOf([debt({ who: '  Jean   Kabila ', rate: 10, period: 'month', due: '2026-03-10', note: ' ok ', pays: [{ id: 'p1', date: '2026-02-01', amount: 20 }, { id: 'p1', date: '2026-02-02', amount: 5 }, { id: 'p2', date: 'x', amount: 5 }, { id: 'p3', date: '2026-02-02', amount: -3 }] }),
    debt({ id: 'd1' }), debt({ id: 'x2', dir: 'autre' }), debt({ id: 'x3', amount: 0 }), debt({ id: 'x4', who: '  ' }), debt({ id: 'x5', cur: 'GBP', date: 'nope', rate: 5, period: 'jamais' })]);
  assert.deepEqual(c.debts.map(d => d.id), ['d1', 'x5'], 'doublon, sens inconnu, montant nul, nom vide écartés');
  assert.equal(c.debts[0].who, 'Jean Kabila'); assert.equal(c.debts[0].note, 'ok'); assert.equal(c.debts[0].pays.length, 1, 'remboursement en double / invalide / négatif écartés');
  assert.equal(c.debts[1].cur, 'USD'); assert.match(c.debts[1].date, /^\d{4}-\d{2}-\d{2}$/); assert.equal(c.debts[1].rate, undefined, 'intérêt sans période valide : ignoré');
});

test('intérêt : une fois, par mois (mois révolus), par an ; arrêt le jour du solde', () => {
  const once = debt({ rate: 10, period: 'once' }), month = debt({ rate: 10, period: 'month' }), year = debt({ rate: 12, period: 'year' });
  assert.equal(L.debtInterest(once, '2026-01-10'), 10); assert.equal(L.debtInterest(once, '2027-01-10'), 10);
  assert.equal(L.debtInterest(month, '2026-02-09'), 0, 'pas encore un mois révolu'); assert.equal(L.debtInterest(month, '2026-02-10'), 10); assert.equal(L.debtInterest(month, '2026-03-20'), 20);
  assert.equal(L.debtInterest(year, '2026-07-10'), 6, '6 mois à 12 %/an = 6 %');
  assert.equal(L.debtInterest(debt(), '2030-01-01'), 0, 'sans taux : aucun intérêt');
  // soldée le 10 février (100 + 10 d'intérêt) : l'intérêt ne court plus ensuite
  const settled = debt({ rate: 10, period: 'month', pays: [{ id: 'p', date: '2026-02-10', amount: 110 }] });
  const s = L.debtState(settled, '2026-12-01');
  assert.deepEqual([s.status, s.remaining, s.interest, s.settledOn], ['paid', 0, 10, '2026-02-10']);
});

test('remboursements partiels : reste dû, statut, échéance', () => {
  const d = debt({ due: '2026-03-10', rate: 10, period: 'month', pays: [{ id: 'p1', date: '2026-02-10', amount: 50 }] });
  let s = L.debtState(d, '2026-03-05');
  assert.deepEqual([s.total, s.paid, s.remaining, s.status, s.days], [110, 50, 60, 'soon', 5]);
  s = L.debtState(d, '2026-03-20'); assert.deepEqual([s.status, s.days, s.remaining], ['overdue', -10, 70], 'en retard, intérêt compris');
  assert.equal(L.debtState(debt({ due: '2026-06-01' }), '2026-03-05').status, 'open');
  assert.equal(L.debtState(debt({ due: '2026-03-12' }), '2026-03-12').status, 'soon', 'échéance aujourd\'hui');
  assert.equal(L.debtState(debt({ pays: [{ id: 'p', date: '2026-01-20', amount: 100 }], due: '2026-01-15' }), '2026-03-01').status, 'paid', 'soldée : plus jamais « en retard »');
});

test('fiche par personne : même nom (casse, accents, espaces) regroupé, prêts et emprunts compensés, devises converties', () => {
  const c = cfgOf([debt({ amount: 100 }), debt({ id: 'd2', dir: 'borrowed', who: 'jean  KABILA', cur: 'CDF', amount: 28000 }), debt({ id: 'd3', who: 'Éline', amount: 40 }), debt({ id: 'd4', who: 'Marie', amount: 10, pays: [{ id: 'p', date: '2026-02-01', amount: 10 }] })]);
  const s = L.debtSummary(c, '2026-03-01');
  assert.deepEqual([s.lent, s.borrowed, s.net], [140, 10, 130]);
  assert.deepEqual(s.people.map(p => p.name), ['Jean Kabila', 'Éline', 'Marie'], 'les fiches soldées passent en dernier');
  const jean = s.people[0];
  assert.deepEqual([jean.lent, jean.borrowed, jean.net, jean.open], [100, 10, 90, 2]);
  assert.deepEqual(jean.byCur, { USD: { lent: 100, borrowed: 0 }, CDF: { lent: 0, borrowed: 28000 } });
  assert.equal(L.debtSummary(cfgOf([debt({ cur: 'EUR' })], { rates: {} }), '2026-03-01').missing[0], 'EUR', 'taux manquant signalé, montant hors totaux');
});

test('rappels : en retard d\'abord, puis les plus proches ; rien pour les dettes soldées ou lointaines', () => {
  const c = cfgOf([debt({ id: 'a', due: '2026-03-04' }), debt({ id: 'b', due: '2026-03-08' }), debt({ id: 'c', due: '2026-03-02' }), debt({ id: 'd', due: '2026-04-30' }), debt({ id: 'e', due: '2026-03-01', pays: [{ id: 'p', date: '2026-03-01', amount: 100 }] }), debt({ id: 'f' })]);
  const a = L.debtAlerts(c, '2026-03-05');
  assert.deepEqual(a.map(x => [x.id, x.kind]), [['c', 'debtLate'], ['a', 'debtLate'], ['b', 'debtSoon']]);
});

test('synchronisation : dettes fusionnées par identifiant, remboursements ajoutés des deux côtés réunis, suppression propagée', () => {
  const base = { tx: {}, cfg: cfgOf([debt({ id: 'a' }), debt({ id: 'b' })]) };
  const mine = { tx: [], cfg: cfgOf([debt({ id: 'a', pays: [{ id: 'p1', date: '2026-02-01', amount: 10 }] }), debt({ id: 'c' })]) };       // b supprimée, c ajoutée, p1 payé ici
  const theirs = { tx: [], cfg: cfgOf([debt({ id: 'a', pays: [{ id: 'p2', date: '2026-02-05', amount: 20 }] }), debt({ id: 'b' })]) };   // p2 payé là-bas
  const dA = { id: 'dev-a' }, dB = { id: 'dev-b' };
  const r1 = S.reconcile(S.makeBase({ tx: [], cfg: base.cfg }), mine, theirs, dA, dB), r2 = S.reconcile(S.makeBase({ tx: [], cfg: base.cfg }), theirs, mine, dB, dA);
  const norm = r => JSON.stringify(r.cfg.debts.map(d => [d.id, d.pays.map(p => p.id).sort()]).sort());
  assert.equal(norm(r1), norm(r2), 'même résultat des deux côtés');
  assert.deepEqual(JSON.parse(norm(r1)), [['a', ['p1', 'p2']], ['c', []]], 'remboursements réunis, b supprimée, c ajoutée');
});
