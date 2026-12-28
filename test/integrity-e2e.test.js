/* Intégrité des données, navigateur réel : deux onglets, échec d'écriture, lignes écartées, récurrences à confirmer. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright')
const { autonav } = require('./autonav.js');;

const ROOT = process.env.GNS_ROOT || path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
let server, base, browser;

test.before(async () => {
  server = http.createServer((req, res) => {
    const f = path.join(ROOT, req.url.split('?')[0] === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); server.close(); });

const ctxOpts = { locale: 'fr-FR', timezoneId: 'Africa/Kinshasa' };
const idle = p => p.evaluate(() => window.gnsIdle());
async function open(ctx, init) {
  const page = autonav(await ctx.newPage());
  await page.route(/fonts\.(googleapis|gstatic)\.com|open\.er-api\.com|currency-api\.pages\.dev|cdn\.jsdelivr\.net/, r => r.abort());
  if (init) await page.addInitScript(init);
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  if (await page.locator('#onb').isVisible()) {
    await page.fill('#oname', 'Test'); await page.fill('#obirth', '1990-01-01'); await page.click('#onbF1 button.primary'); await page.click('#onbSkip'); await idle(page);
  }
  return page;
}
async function addAccount(p, name) {
  await p.selectOption('#acur', 'USD'); await p.selectOption('#akind', 'cash');
  await p.fill('#aname', name); await p.fill('#abal', '100'); await p.click('#af button'); await idle(p);
}
async function addExp(p, amount) {
  await p.fill('#amount', String(amount)); await p.click('#f button.primary'); await idle(p);
}
const noBC = () => { delete window.BroadcastChannel; };   // onglet « périmé » : ne reçoit aucune notification

test('2 onglets : les ajouts d\'un onglet apparaissent dans l\'autre, et renommer une catégorie ne perd rien (onglet à jour)', async () => {
  const ctx = await browser.newContext(ctxOpts);
  const A = await open(ctx); await addAccount(A, 'Cash');
  await A.selectOption('#cat', '__new'); await A.fill('#newCat', 'Zoo'); await A.fill('#amount', '1'); await A.click('#f button.primary'); await idle(A);
  const B = await open(ctx);
  for (const n of [10, 20, 30]) await addExp(A, n);
  await B.waitForFunction(() => st.tx.length === 4, null, { timeout: 5000 });
  await B.click('#catList button:has-text("Renommer")'); await B.fill('#catEditInp', 'Zoo2'); await B.click('#catSave'); await idle(B);
  const C = await open(ctx);
  assert.equal(await C.evaluate(() => st.tx.length), 4);
  assert.equal(await A.evaluate(() => st.cfg.customCats.join()), 'Zoo2');
  await ctx.close();
});

test('2 onglets : un onglet PÉRIMÉ qui renomme une catégorie n\'efface pas les opérations de l\'autre (perte de données critique)', async () => {
  const ctx = await browser.newContext(ctxOpts);
  const A = await open(ctx); await addAccount(A, 'Cash');
  await A.selectOption('#cat', '__new'); await A.fill('#newCat', 'Zoo'); await A.fill('#amount', '1'); await A.click('#f button.primary'); await idle(A);
  const B = await open(ctx, noBC);
  for (const n of [10, 20, 30]) await addExp(A, n);
  assert.equal(await B.evaluate(() => st.tx.length), 1);   // B est bien périmé
  await B.click('#catList button:has-text("Renommer")'); await B.fill('#catEditInp', 'Zoo2'); await B.click('#catSave'); await idle(B);
  const C = await open(ctx);
  assert.equal(await C.evaluate(() => st.tx.length), 4);
  await ctx.close();
});

test('2 onglets : mise à jour de cfg perdue (onglet périmé qui change un autre réglage)', async () => {
  const ctx = await browser.newContext(ctxOpts);
  const A = await open(ctx); await addAccount(A, 'Cash');
  const B = await open(ctx, noBC);
  await A.selectOption('#cur', 'CDF'); await idle(A);
  assert.equal(await B.evaluate(() => st.cfg.cur), 'USD');   // B est périmé
  await B.fill('#pname', 'Grace'); await B.locator('#pname').blur(); await idle(B);
  const C = await open(ctx);
  assert.equal(await C.evaluate(() => st.cfg.cur), 'CDF');
  assert.equal(await C.evaluate(() => st.cfg.profile.name), 'Grace');
  assert.equal(await C.evaluate(() => st.cfg.accounts.length), 1);
  await ctx.close();
});

test('échec d\'écriture (quota) : l\'opération n\'est pas affichée comme enregistrée, alerte visible près du formulaire', async () => {
  const ctx = await browser.newContext(ctxOpts);
  const p = await open(ctx); await addAccount(p, 'Cash');
  await p.evaluate(() => { IDBObjectStore.prototype.put = function () { throw new DOMException('quota', 'QuotaExceededError'); }; });
  await p.fill('#amount', '42'); await p.click('#f button.primary'); await idle(p);
  const alert = p.locator('#f + [role=alert]');
  await alert.waitFor({ state: 'visible' });
  assert.match(await alert.innerText(), /annulée/);
  assert.equal(await p.evaluate(() => st.tx.length), 0);
  assert.equal(await p.locator('#list li:not(.empty)').count(), 0);
  await ctx.close();
});

test('migration : les lignes écartées sont signalées (bandeau fermable), téléchargeables, et l\'ancien jeu est conservé', async () => {
  const ctx = await browser.newContext(ctxOpts);
  const seed = () => { if (!localStorage.getItem('bud-cfg')) {
    localStorage.setItem('bud-cfg', JSON.stringify({ cur: 'USD', budgets: {}, accounts: [{ id: 'a1', kind: 'Banque', provider: 'X', name: 'X', balance: 10 }] }));
    localStorage.setItem('bud-tx', JSON.stringify([
      { id: 't1', type: 'exp', amount: 5, date: '2026-12-01', acc: 'a1', cat: 'Logement', note: '' },
      { id: 't2', type: 'exp', amount: '12,50', date: '2026-12-02', acc: 'a1', cat: 'Logement', note: '' },
      { id: 't3', type: 'exp', amount: 3, date: '2025-1-5', acc: 'a1', cat: 'Logement', note: '' }]));
  } };
  const p = await open(ctx, `(${seed})()`);
  const n = p.locator('#droppedNotice');
  await n.waitFor({ state: 'visible' });
  assert.match(await n.innerText(), /2 ligne/);
  const [dl] = await Promise.all([p.waitForEvent('download'), n.locator('button').first().click()]);
  const rows = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  assert.deepEqual(rows.map(r => r.id), ['t2', 't3']);
  const kept = await p.evaluate(() => store.getMeta('legacyBackup'));
  assert.equal(kept.tx.length, 3);
  await n.locator('button').nth(1).click(); await idle(p);
  assert.equal(await p.locator('#droppedNotice').count(), 0);
  await p.reload(); await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  assert.equal(await p.locator('#droppedNotice').count(), 0);
  await ctx.close();
});

test('récurrence ancienne : rien n\'est créé sans confirmation, puis création des N opérations après accord', async () => {
  const ctx = await browser.newContext(ctxOpts);
  const p = await open(ctx); await addAccount(p, 'Cash');
  await p.fill('#ramt', '10'); await p.selectOption('#rfreq', 'monthly'); await p.fill('#rstart', '2002-01-05');
  await p.click('#recF button[type=submit], #recF button.primary'); await idle(p);
  assert.equal(await p.evaluate(() => st.tx.length), 0);
  const n = p.locator('[data-recpend]');
  await n.waitFor({ state: 'visible' });
  const count = await p.evaluate(() => L.dueTransactions(st.cfg, st.tx, todayIso()).pending[0].count);
  assert.ok(count > 290);
  assert.match(await n.innerText(), new RegExp(String(count)));
  await n.locator('button').first().click(); await idle(p);
  assert.equal(await p.evaluate(() => st.tx.length), count);
  assert.equal(await p.locator('[data-recpend]').count(), 0);
  await p.reload(); await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  assert.equal(await p.evaluate(() => st.tx.length), count);   // ni doublon ni nouvelle demande
  await ctx.close();
});
