/* Encadré « Taux de change utilisés » des rapports PDF : contenu du modèle (sans navigateur). */
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib.js');
const R = require('../report.js');
const I = require('../i18n.js');

function ctx(cfg, tx, display, lang) {
  const st = { cfg: { ...L.defaultCfg(), ...cfg, cur: display }, tx, period: 1, month: '2026-03' };
  const accs = st.cfg.accounts;
  const T = (k, p) => { let s = (I.DICT[lang || 'fr'] || {})[k] || k; for (const [a, b] of Object.entries(p || {})) s = s.replace('{' + a + '}', b); return s; };
  return { L, st, T, loc: lang === 'en' ? 'en-US' : 'fr-FR', now: new Date('2026-03-31T10:00:00Z'), dcur: () => display,
    fmtC: (n, cur) => n.toFixed(2) + ' ' + cur, catName: x => x, nm: id => (accs.find(a => a.id === id) || {}).name || id, curOf: id => (accs.find(a => a.id === id) || {}).cur || display,
    monthLong: m => m, monthName: m => m, dateStr: d => d, periodMonths: () => ['2026-03'] };
}
const acc = (id, cur) => ({ id, kind: 'cash', provider: '', name: id, balance: 100, cur });
const tx = (id, a, amount) => ({ id, type: 'exp', amount, date: '2026-03-05', acc: a, cat: 'food', note: '' });
const rateSection = m => m.sections.find(s => s.title && /Taux de change utilisés|Exchange rates used/.test(s.title));

test('taux saisi à la main : 1 USD = 2 350 CDF, origine « saisi à la main »', () => {
  const m = R.model('full', ctx({ accounts: [acc('u', 'USD'), acc('c', 'CDF')], rates: { CDF: 2350 } }, [tx('t1', 'c', 5000)], 'USD'));
  const s = rateSection(m);
  assert.ok(s, 'section présente');
  const t = s.blocks[0];
  assert.equal(t.rows.length, 1);
  assert.deepEqual(t.rows[0].map(x => x.replace(/[\s\u00a0\u202f]/g, '')), ['CDF→USD', '1USD=2350CDF', 'saisiàlamain']);
  assert.equal(s.blocks.length, 1, 'pas de note de date : aucun taux en ligne');
});

test('taux en ligne : origine, date et source affichées', () => {
  const cfg = { accounts: [acc('u', 'USD'), acc('c', 'CDF')], rates: { CDF: 2300 }, rateSrc: { CDF: 'online' }, ratesMeta: { at: '2026-03-30T08:00:00.000Z', date: '2026-03-30', src: 'open.er-api.com' } };
  const s = rateSection(R.model('full', ctx(cfg, [tx('t1', 'c', 5000)], 'USD')));
  assert.equal(s.blocks[0].rows[0][2], 'en ligne');
  assert.match(s.blocks[1].text, /30 mars 2026.*open\.er-api\.com/);
  const en = rateSection(R.model('full', ctx(cfg, [tx('t1', 'c', 5000)], 'USD', 'en')));
  assert.match(en.blocks[1].text, /March 30, 2026.*open\.er-api\.com/); assert.equal(en.blocks[0].rows[0][2], 'online');
});

test('devise d\'affichage CDF : le taux reste lisible (1 USD = 2 350 CDF, pas 0,0004)', () => {
  const m = R.model('acc', ctx({ accounts: [acc('u', 'USD'), acc('c', 'CDF')], rates: { CDF: 2350 } }, [tx('t1', 'u', 10)], 'CDF'));
  const s = rateSection(m);
  assert.ok(s, 'présent aussi dans le rapport par compte');
  assert.match(s.blocks[0].rows[0][1].replace(/[\s\u00a0\u202f]/g, ''), /^1USD=2350CDF$/);
});

test('taux manquant signalé ; une seule devise : aucun encadré ; relevé des opérations : aucun encadré', () => {
  const miss = rateSection(R.model('full', ctx({ accounts: [acc('u', 'USD'), acc('c', 'CDF')], rates: {} }, [tx('t1', 'c', 5)], 'USD')));
  assert.equal(miss.blocks[0].rows[0][1], 'taux manquant');
  assert.equal(rateSection(R.model('full', ctx({ accounts: [acc('u', 'USD')] }, [tx('t1', 'u', 5)], 'USD'))), undefined);
  assert.equal(rateSection(R.model('ops', ctx({ accounts: [acc('u', 'USD'), acc('c', 'CDF')], rates: { CDF: 2350 } }, [tx('t1', 'c', 5)], 'USD'))), undefined);
});

test('EUR et CDF face au dollar : conversion croisée lisible', () => {
  const s = rateSection(R.model('full', ctx({ accounts: [acc('e', 'EUR'), acc('c', 'CDF')], rates: { EUR: 0.9, CDF: 2700 } }, [tx('t1', 'c', 5)], 'EUR')));
  const rows = s.blocks[0].rows.map(r => r[1].replace(/[\s\u00a0\u202f]/g, ''));
  assert.deepEqual(rows, ['1EUR=3000CDF']);
});
