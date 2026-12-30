/* Budget mensuel global : calculs purs (état, alertes, budget retenu), nettoyage, synchronisation, rapport PDF et interface. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const L = require('../lib.js');
const S = require('../sync.js');

const tx = (id, date, amount, o = {}) => ({ id, type: 'exp', acc: 'a1', cat: 'Alimentation', date, amount, ...o });
const base = extra => L.sanitizeCfg({ accounts: [{ id: 'a1', name: 'Cash', kind: 'cash', cur: 'USD', balance: 1000 }], budgets: { Alimentation: 100, Transport: 50 }, ...extra });

test('sanitizeCfg : budget global valide gardé, invalide/absent/nul retiré, aucune clé ajoutée par défaut', () => {
  assert.equal(L.sanitizeCfg({}).globalBudget, undefined);
  assert.equal(base({ globalBudget: 300.456 }).globalBudget, 300.46);
  for (const bad of [0, -5, 'abc', null, NaN, Infinity, 1e15]) assert.equal(base({ globalBudget: bad }).globalBudget, undefined, String(bad));
  assert.equal(base({ globalBudget: '250' }).globalBudget, 250, 'valeur texte numérique acceptée');
});

test('budget retenu : le global s\'il existe, sinon la somme des budgets par catégorie', () => {
  assert.equal(L.monthBudget(base()), 150);
  assert.equal(L.monthBudget(base({ globalBudget: 400 })), 400);
  assert.equal(L.monthBudget(L.sanitizeCfg({})), 0);
  assert.equal(L.categoryBudgetTotal(base()), 150);
});

test('globalBudgetState : dépenses du mois toutes catégories, seuils 80 % / dépassé, solde restant', () => {
  const c = base({ globalBudget: 200 });
  const t = [tx('1', '2026-03-02', 100), tx('2', '2026-03-05', 40, { cat: 'Transport' }), tx('3', '2026-02-20', 999), { id: '4', type: 'inc', acc: 'a1', cat: 'Salaire', date: '2026-03-03', amount: 500 }];
  let g = L.globalBudgetState(c, t, '2026-03');
  assert.deepEqual([g.budget, g.spent, g.kind, g.left], [200, 140, '', 60], 'revenus et autres mois exclus');
  g = L.globalBudgetState(c, [...t, tx('5', '2026-03-09', 20)], '2026-03'); assert.deepEqual([g.spent, g.kind], [160, 'warn'], '80 % exactement');
  g = L.globalBudgetState(c, [...t, tx('5', '2026-03-09', 61)], '2026-03'); assert.deepEqual([g.spent, g.kind, g.left], [201, 'over', -1]);
  assert.equal(L.globalBudgetState(base(), t, '2026-03').kind, '', 'sans budget global : pas d\'état');
});

test('alertes : le budget global dépassé passe avant les budgets par catégorie ; rien sans budget global', () => {
  const c = base({ globalBudget: 120 });
  const t = [tx('1', '2026-03-02', 150), tx('2', '2026-03-05', 10, { cat: 'Transport' })];
  const a = L.alerts(c, t, '2026-03');
  assert.deepEqual(a.map(x => x.kind), ['gover', 'over']);
  assert.deepEqual([a[0].spent, a[0].budget], [160, 120]);
  assert.deepEqual(L.alerts(base(), t, '2026-03').map(x => x.kind), ['over']);
  assert.deepEqual(L.alerts(base({ globalBudget: 1000 }), [tx('1', '2026-03-02', 10)], '2026-03'), []);
});

test('devises : les dépenses en monnaie locale sont converties ; taux manquant signalé', () => {
  const c = L.sanitizeCfg({ accounts: [{ id: 'a2', name: 'M-Pesa', kind: 'mobile', cur: 'CDF', balance: 1e6 }], rates: { CDF: 2800 }, globalBudget: 100 });
  const g = L.globalBudgetState(c, [{ id: '1', type: 'exp', acc: 'a2', cat: 'Alimentation', date: '2026-03-02', amount: 140000 }], '2026-03');
  assert.deepEqual([g.spent, g.kind], [50, '']);
  const m = L.globalBudgetState({ ...c, rates: {} }, [{ id: '1', type: 'exp', acc: 'a2', cat: 'Alimentation', date: '2026-03-02', amount: 140000 }], '2026-03');
  assert.equal(m.missing, true);
});

test('synchronisation : budget global modifié d\'un côté repris, retrait propagé', () => {
  const b = base({ globalBudget: 200 });
  const dA = { id: 'dev-a' }, dB = { id: 'dev-b' };
  let r = S.reconcile(S.makeBase({ tx: [], cfg: b }), { tx: [], cfg: base({ globalBudget: 300 }) }, { tx: [], cfg: b }, dA, dB);
  assert.equal(r.cfg.globalBudget, 300);
  r = S.reconcile(S.makeBase({ tx: [], cfg: b }), { tx: [], cfg: base() }, { tx: [], cfg: b }, dA, dB);
  assert.equal(r.cfg.globalBudget, undefined, 'retiré sur un appareil → retiré après synchronisation');
});

test('rapport PDF : « Budget restant » suit le budget global', () => {
  const src = fs.readFileSync(path.join(__dirname, '../report.js'), 'utf8');
  assert.match(src, /L\.monthBudget\(st\.cfg\)/, 'le rapport utilise le même calcul que le tableau de bord');
  assert.doesNotMatch(src, /Object\.values\(st\.cfg\.budgets/, 'plus de somme locale des budgets par catégorie');
});

/* ---- Interface ---- */
const ROOT = path.join(__dirname, '..');
let server, base_, browser;
test.before(async () => {
  server = http.createServer((req, res) => {
    const f = path.join(ROOT, req.url.split('?')[0] === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }).end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base_ = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); server.close(); });

const idle = p => p.evaluate(() => window.gnsIdle());
const flat = s => s.replace(/[\s\u00a0\u202f]/g, '');

test('interface : saisie du budget global, barre, notes, alerte du tableau de bord, tuile « Budget restant », persistance, retrait', async () => {
  const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com|open\.er-api\.com|currency-api\.pages\.dev|cdn\.jsdelivr\.net/, r => r.abort());
  await p.goto(base_);
  await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  if (await p.locator('#onb').isVisible()) { await p.fill('#oname', 'Test'); await p.fill('#obirth', '1990-01-01'); await p.click('#onbF1 button.primary'); await p.click('#onbSkip'); await idle(p); }
  // un compte et deux dépenses dans le mois affiché (date du jour)
  await p.evaluate(async () => {
    const today = L.localIso(new Date());
    st.cfg = { ...st.cfg, accounts: [{ id: 'a1', name: 'Cash', kind: 'cash', cur: 'USD', balance: 1000 }], budgets: { Alimentation: 100, Transport: 50 } };
    await store.saveCfg(st.cfg);
    for (const t of [{ id: 'x1', type: 'exp', acc: 'a1', cat: 'Alimentation', date: today, amount: 90 }, { id: 'x2', type: 'exp', acc: 'a1', cat: 'Transport', date: today, amount: 30 }]) { st.tx.push(t); await store.put(t); }
    render();
  });
  await p.click('#tabs a[data-tab="budgets"]');
  assert.match(await p.textContent('#gbLeft'), /Aucun budget global défini/);
  assert.match(flat(await p.textContent('#gbNote')), /Sansbudgetglobal.*150/, 'note : la somme par catégorie est utilisée');
  // budget global de 130 $ : 120 dépensés = 92 % → alerte « presque atteint »
  await p.fill('#gbInput', '130'); await p.dispatchEvent('#gbInput', 'change'); await idle(p);
  assert.match(flat(await p.textContent('#gbSpent')), /120,00\$US\/$/);
  assert.match(flat(await p.textContent('#gbLeft')), /Reste10,00\$US/);
  assert.match(flat(await p.textContent('#gbNote')), /totalisent150,00\$US.*20,00\$USdeplus/, 'catégories > global : le dit');
  await p.click('#tabs a[data-tab="home"]');
  assert.ok((await p.locator('#alerts .alert').allTextContents()).some(x => /Budget mensuel global presque atteint/.test(x)));
  const tile = (await p.locator('#tiles .tile').allTextContents()).map(flat).find(x => /Budgetrestant/.test(x));
  assert.match(tile, /10,00\$US/, 'budget restant = global − dépenses');
  // dépassement
  await p.click('#tabs a[data-tab="budgets"]'); await p.fill('#gbInput', '100'); await p.dispatchEvent('#gbInput', 'change'); await idle(p);
  assert.match(await p.textContent('#gbLeft'), /Dépassé de 20,00/);
  assert.ok((await p.getAttribute('#gbFill', 'class')).includes('bad'));
  await p.click('#tabs a[data-tab="home"]');
  const al = await p.locator('#alerts .alert').all();
  assert.match(flat(await al[0].textContent()), /Budgetmensuelglobaldépassé:120,00\$USsur100,00\$US/);
  assert.ok((await al[0].getAttribute('class')).includes('over'), 'même style rouge que les dépassements');
  // persistance
  await p.reload(); await p.waitForFunction(() => document.getElementById('local').textContent.length > 0); await idle(p);
  await p.click('#tabs a[data-tab="budgets"]');
  assert.equal(await p.inputValue('#gbInput'), '100');
  // retrait : champ vidé
  await p.fill('#gbInput', ''); await p.dispatchEvent('#gbInput', 'change'); await idle(p);
  assert.equal(await p.evaluate(() => st.cfg.globalBudget), undefined);
  assert.match(await p.textContent('#gbLeft'), /Aucun budget global défini/);
  await p.click('#tabs a[data-tab="home"]');
  assert.ok(!(await p.locator('#alerts .alert').allTextContents()).some(x => /global/.test(x)));
  assert.deepEqual(p.errors, []);
});
