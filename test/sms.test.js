/* Lecture des SMS d'opérateurs. Les messages sont FICTIFS (noms, numéros et références inventés) mais reproduisent
   exactement la structure des vrais SMS Equity BCDC, M-Pesa, Orange Money et Airtel Money. */
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../sms.js');

const one = t => { const r = S.parseBatch(t); assert.equal(r.items.length, 1, t); return r.items[0]; };

test('Equity BCDC : crédit en anglais (date écrite en lettres, pas de solde)', () => {
  const it = one('You have received 2700.00 USD from MARIE TEST DUPONT 7**********1111 to your Equity account 5**********2222. Ref. U00AA11BB22CC on 18 Dec 2026 at 15:32 WAT');
  assert.deepEqual([it.provider, it.type, it.amount, it.cur, it.date, it.ref, it.who, it.balance], ['Equity BCDC', 'inc', 2700, 'USD', '2026-12-18', 'U00AA11BB22CC', 'MARIE TEST DUPONT', null]);
});

test('Equity BCDC : crédit en français, solde « 2.694,81 » = 2694,81', () => {
  const it = one('Le 17-12-2026 a 13:32, votre compte 5111XXX2222 est credite de 2700.00 USD Ussd/ Marie test dupont. Solde 2.694,81 USD. Si besoin, appelez le 0990000000');
  assert.deepEqual([it.type, it.amount, it.date, it.balance, it.who], ['inc', 2700, '2026-12-17', 2694.81, 'Marie test dupont']);
  assert.match(it.ref, /^EQ20261217T1332A2700$/);
});

test('Equity BCDC : le même crédit annoncé en anglais puis en français est signalé comme doublon', () => {
  const r = S.parseBatch(`You have received 2700.00 USD from MARIE TEST DUPONT 7**********1111 to your Equity account 5**********2222. Ref. U00AA11BB22CC on 18 Dec 2026 at 15:32 WAT

Le 17-12-2026 a 13:32, votre compte 5111XXX2222 est credite de 2700.00 USD Ussd/ Marie test dupont. Solde 2.694,81 USD.`);
  assert.deepEqual(r.items.map(i => i.dup || ''), ['', 'twin']);
  const far = S.parseBatch(`You have received 2700.00 USD from MARIE TEST DUPONT 7**********1111 to your Equity account 5**********2222. Ref. U00AA11BB22CC on 18 Dec 2026 at 15:32 WAT
Le 02-12-2026 a 13:32, votre compte 5111XXX2222 est credite de 2700.00 USD Ussd/ Marie test dupont. Solde 2.694,81 USD.`);
  assert.deepEqual(far.items.map(i => i.dup || ''), ['', ''], 'dates éloignées : deux crédits distincts');
});

test('M-Pesa : retrait avec frais, virgule décimale', () => {
  const it = one('Le retrait  aupres de 5140000 - DUPONT TEST JEAN du 07-12-2026 a 14:00:37 a reussi.\nMontant:10,00 USD\nFrais:0,90 USD\nReference :DL000AAAAAA.\nSolde disponible:0,55 USD.');
  assert.deepEqual([it.provider, it.type, it.kind, it.amount, it.fee, it.balance, it.date, it.ref], ['M-Pesa', 'exp', 'withdraw', 10, 0.9, 0.55, '2026-12-07', 'DL000AAAAAA']);
});

test('M-Pesa : réception « + frais » = montant écrit, à faire vérifier', () => {
  const it = one('Vous avez recu 10,00 USD + 0,90 USD de frais de retrait de 243800000000 - TEST NOM le 07-12-2026 a 13:43:59\nReference: DL000BBBBBB\nSolde disponible: 11,45 USD.');
  assert.deepEqual([it.type, it.amount, it.cur, it.balance, it.review, it.date], ['inc', 10, 'USD', 11.45, 'mpesaFee', '2026-12-07']);
  const plain = one('Vous avez recu 5,50 USD de 243800000000 - TEST NOM le 07-12-2026 a 13:43:59 Reference: DL000CCCCCC Solde disponible: 20,00 USD.');
  assert.deepEqual([plain.amount, plain.review], [5.5, '']);
});

test('M-Pesa : paiement par carte refusé = aucune opération (et pas une dépense de 20 $)', () => {
  const r = S.parseBatch('Balance insuffisante pour votre paiement par carte M-Pesa VISA.\nDetails :SERVICE*EXEMPLE VILLE\nMontant:20,00 USD');
  assert.deepEqual([r.items.length, r.skipped, r.unknown], [0, ['failed'], 0]);
});

test('Orange Money : réception (19.787 = 19,787 $, pas 19 787), transfert avec frais déduits du total, retrait', () => {
  const a = one('Vous avez recu 19.5 USD de 0890000000  Test Nom . Nouveau solde: 19.787 USD . Ref: PP261215.1724.A00001');
  assert.deepEqual([a.type, a.amount, a.balance, a.date, a.ref, a.who], ['inc', 19.5, 19.787, '2026-12-15', 'PP261215.1724.A00001', 'Test Nom']);
  const t = one('Votre transfert est effectue. Montant: 11.68 USD. Beneficiaire: lusa, 0840000000. Montant total debite: 11.796 USD. Nouveau solde: 7.991 USD.  Ref: PP261216.1702.D00002');
  assert.deepEqual([t.type, t.kind, t.amount, t.fee, t.balance, t.date, t.who], ['exp', 'transfer', 11.68, 0.116, 7.991, '2026-12-16', 'lusa']);
  const w = one('Le retrait de 7 USD est effectue par le 0890000001 TEST.   Frais:  0.63 USD. Nouveau solde: 0.361 USD. Ref: CO261216.2129.A00003');
  assert.deepEqual([w.type, w.amount, w.fee, w.balance, w.date], ['exp', 7, 0.63, 0.361, '2026-12-16']);
});

test('Orange Money : promotion = ignorée', () => {
  const r = S.parseBatch('Faites votre premier depot sur votre compte Orange Money a partir de 500 FC ou 0.1 USD et recevez 5 Go Valide 3jrs. Offre valable jusqu au 31/12');
  assert.deepEqual([r.items.length, r.skipped], [0, ['info']]);
});

test('Airtel Money : réception (devise avant le montant) et retrait en CDF avec coût', () => {
  const a = one('Trans ID: XX261222.1514.T00004: Vous avez recu USD 50.0000 de 990000000 AIRTELMONEY-EXEMPLE. Nouveau solde est: 50.6860 USD.');
  assert.deepEqual([a.provider, a.type, a.amount, a.cur, a.balance, a.date, a.ref], ['Airtel Money', 'inc', 50, 'USD', 50.686, '2026-12-22', 'XX261222.1514.T00004']);
  const w = one('TID:CO261222.1125.B00005. Vous avez retire 10000.0000 CDF chez Agent 990000001. Cout: 900.0000. Votre nouveau solde: 1535.0003 CDF.');
  assert.deepEqual([w.type, w.amount, w.cur, w.fee, w.balance, w.date], ['exp', 10000, 'CDF', 900, 1535.0003, '2026-12-22']);
});

test('Equity : frais annuels annoncés = information, pas une opération', () => {
  const r = S.parseBatch('Cher Client,\nles frais annuels Equity BCDC Mobile (5 USD + TVA), non débités en 2025 et 2026, seront régularisés en décembre 2026.\nMerci.\nEquity BCDC');
  assert.deepEqual([r.items.length, r.skipped, r.unknown], [0, ['info'], 0]);
});

test('lot collé tel quel depuis Messages : horodatages ignorés, 3 SMS séparés même sans ligne vide', () => {
  const r = S.parseBatch(`22/12 11:25
TID:CO261222.1125.B00005. Vous avez retire 10000.0000 CDF chez Agent 990000001. Cout: 900.0000. Votre nouveau solde: 1535.0003 CDF.
Trans ID: XX261222.1514.T00004: Vous avez recu USD 50.0000 de 990000000 AIRTELMONEY-EXEMPLE. Nouveau solde est: 50.6860 USD.
Trans ID: XX261222.1514.Q00006: Vous avez recu USD 60.0000 de 990000000 AIRTELMONEY-EXEMPLE. Nouveau solde est: 110.6860 USD.
22/12 15:14`);
  assert.deepEqual(r.items.map(i => i.amount), [10000, 50, 60]);
});

test('texte inconnu ou ressemblant : non reconnu, jamais deviné', () => {
  for (const t of ['Bonjour, votre code est 123456', 'Vous avez envoye 5 USD a Marie. Solde 20 USD', 'You have sent 5 USD to Marie', '']) {
    const r = S.parseBatch(t);
    assert.equal(r.items.length, 0, t);
  }
  assert.equal(S.parseBatch('Quelque chose que personne ne connait 12 USD').unknown, 1);
});

test('nombres : séparateurs selon l’opérateur', () => {
  assert.equal(S.num('2.694,81', 'auto'), 2694.81);
  assert.equal(S.num('2,694.81', 'auto'), 2694.81);
  assert.equal(S.num('2700.00', 'auto'), 2700);
  assert.equal(S.num('19.787', 'dot'), 19.787);
  assert.equal(S.num('1.234,5', 'comma'), 1234.5);
  assert.ok(Number.isNaN(S.num('abc', 'dot')));
});

test('références : doublon dans le lot et opérations déjà enregistrées', () => {
  const sms = 'Vous avez recu 19.5 USD de 0890000000 Test . Nouveau solde: 19.787 USD . Ref: PP261215.1724.A00001';
  const r = S.parseBatch(sms + '\n\n' + sms);
  assert.deepEqual(r.items.map(i => i.dup || ''), ['', 'same']);
  const it = r.items[0];
  assert.equal(S.noteOf(it), 'réf. PP261215.1724.A00001 · Test');
  const keys = S.existingKeys([{ note: S.noteOf(it) }, { note: 'courses' }, { note: 'frais · réf. ZZ1' }]);
  assert.ok(keys.has(S.keyOf(it)));
  assert.ok(keys.has('F:ZZ1') && !keys.has('R:ZZ1'));
  assert.ok(S.noteOf({ ...it, who: 'x'.repeat(200) }).length <= 80);
});

test('limites : texte énorme ou hostile = pas de blocage', () => {
  const t0 = Date.now();
  S.parseBatch('Vous avez recu ' + '9'.repeat(50000) + ' USD');
  S.parseBatch(('Trans ID: ' + 'A'.repeat(5000) + ' ').repeat(50));
  S.parseBatch('x\n\n'.repeat(5000));
  assert.ok(Date.now() - t0 < 2000);
});
