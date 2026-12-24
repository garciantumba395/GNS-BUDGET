const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const today = new Date().toISOString().slice(0, 10);
const flat = s => s.replace(/\s/g, '');   // retire les espaces insécables de l'affichage des montants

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

async function open(ctx, init) {
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  if (init) await page.addInitScript(init);
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  page.errors = errors;
  return page;
}
const idle = p => p.evaluate(() => window.gnsIdle());
async function addAccount(p, { kind, prov, name, bal, cur }) {
  await p.selectOption('#acur', cur); await p.selectOption('#akind', kind); await p.selectOption('#aprov', prov);
  await p.fill('#aname', name); await p.fill('#abal', String(bal)); await p.click('#af button');
  await idle(p);
}
async function addTx(p, { type, acc, amount, to }) {
  await p.click({ exp: '#tExp', inc: '#tInc', trf: '#tTrf' }[type]);
  await p.selectOption('#acc', { label: acc }); if (to) await p.selectOption('#to', { label: to });
  await p.fill('#amount', String(amount)); await p.click('#f button.primary');
  await idle(p);
}
async function scenario(p) {
  await addAccount(p, { kind: 'Banque', prov: 'Rawbank', name: 'Rawbank USD', bal: 500, cur: 'USD' });
  await addAccount(p, { kind: 'Mobile money', prov: 'M-Pesa', name: 'M-Pesa CDF', bal: 280000, cur: 'CDF' });
  await addTx(p, { type: 'exp', acc: 'M-Pesa CDF', amount: 5600 });
  await addTx(p, { type: 'trf', acc: 'Rawbank USD', to: 'M-Pesa CDF', amount: 100 });
}
async function expectScenario(p) {
  const accs = flat(await p.innerText('#accs')), tiles = flat(await p.innerText('#tiles'));
  assert.match(accs, /400,00\$US/);
  assert.match(accs, /554400CDF/);
  assert.match(tiles, /Totaldemescomptes598,00\$US/);
  assert.match(tiles, /Dépenses2,00\$US/);
}

test('comptes en USD et CDF, dépense, virement entre devises', async () => {
  const ctx = await browser.newContext(); const p = await open(ctx);
  await scenario(p);
  await expectScenario(p);
  assert.deepEqual(p.errors, []);
  await ctx.close();
});

test('les données survivent à un rechargement (IndexedDB)', async () => {
  const ctx = await browser.newContext(); const p = await open(ctx);
  await scenario(p);
  await p.reload(); await p.waitForFunction(() => document.getElementById('accs').children.length === 2);
  await expectScenario(p);
  assert.match(await p.innerText('#local'), /enregistrées sur cet appareil/);
  await ctx.close();
});

test('migration unique depuis les données de la version précédente (localStorage)', async () => {
  const ctx = await browser.newContext();
  const seed = d => { if (!localStorage.getItem('bud-cfg')) {
    localStorage.setItem('bud-cfg', JSON.stringify({ cur: 'CDF', rate: 2800, budgets: {}, accounts: [{ id: 'a1', kind: 'Banque', provider: 'Rawbank', name: 'Rawbank', balance: 100000 }] }));
    localStorage.setItem('bud-tx', JSON.stringify([{ id: 't1', type: 'exp', amount: 5000, date: d, acc: 'a1', cat: 'Logement', note: '' }]));
  } };
  const p = await open(ctx, `(${seed})(${JSON.stringify(today)})`);
  assert.match(flat(await p.innerText('#accs')), /95000CDF/);
  // la devise du compte est figée : changer la devise d'affichage ne la modifie pas
  await p.selectOption('#cur', 'USD');
  assert.match(flat(await p.innerText('#accs')), /95000CDF/);
  assert.match(flat(await p.innerText('#tiles')), /Totaldemescomptes33,93\$US/);
  // une opération ajoutée après la migration ne doit pas être écrasée par les anciennes données au rechargement
  await addTx(p, { type: 'exp', acc: 'Rawbank', amount: 5000 });
  await p.reload(); await p.waitForFunction(() => document.getElementById('accs').children.length === 1);
  assert.match(flat(await p.innerText('#accs')), /90000CDF/);
  await ctx.close();
});

test('sauvegarde puis restauration dans un navigateur vierge', async () => {
  const ctx = await browser.newContext({ acceptDownloads: true }); const p = await open(ctx);
  await scenario(p);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#bak')]);
  const file = path.join(os.tmpdir(), 'gns-e2e-' + Date.now() + '.json');
  await dl.saveAs(file); await idle(p);
  await p.reload(); await p.waitForFunction(() => /Dernière sauvegarde/.test(document.getElementById('local').textContent));

  const ctx2 = await browser.newContext(); const q = await open(ctx2);
  assert.equal(await q.locator('#accs .acc').count(), 0);
  await q.setInputFiles('#rstf', file);
  await q.waitForFunction(() => /restaurée/.test(document.getElementById('status').textContent));
  await expectScenario(q);
  await q.reload(); await q.waitForFunction(() => document.getElementById('accs').children.length === 2);
  await expectScenario(q);
  await ctx.close(); await ctx2.close(); fs.unlinkSync(file);
});

test('restauration d\'une ancienne sauvegarde (format v1, comptes sans devise)', async () => {
  const ctx = await browser.newContext(); const p = await open(ctx);
  const file = path.join(os.tmpdir(), 'gns-e2e-old-' + Date.now() + '.json');
  fs.writeFileSync(file, JSON.stringify({ v: 1, exported: '2026-12-24', cfg: { cur: 'USD', rate: 2800, budgets: {}, accounts: [{ id: 'a', kind: 'Banque', provider: 'Rawbank', name: 'Rawbank', balance: 250 }] }, tx: [] }));
  await p.setInputFiles('#rstf', file);
  await p.waitForFunction(() => /restaurée/.test(document.getElementById('status').textContent));
  assert.match(flat(await p.innerText('#accs')), /250,00\$US/);
  await ctx.close(); fs.unlinkSync(file);
});

test('un fichier invalide est refusé sans toucher aux données', async () => {
  const ctx = await browser.newContext(); const p = await open(ctx);
  await scenario(p);
  const file = path.join(os.tmpdir(), 'gns-e2e-bad-' + Date.now() + '.json');
  fs.writeFileSync(file, '{"pas":"une sauvegarde"}');
  await p.setInputFiles('#rstf', file);
  await p.waitForFunction(() => /invalide/.test(document.getElementById('status').textContent));
  await expectScenario(p);
  await ctx.close(); fs.unlinkSync(file);
});

test('l\'application s\'ouvre hors ligne', async () => {
  const ctx = await browser.newContext(); const p = await open(ctx);
  await scenario(p);
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload(); await p.waitForFunction(() => navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  await p.reload(); await p.waitForFunction(() => document.getElementById('accs').children.length === 2);
  await expectScenario(p);
  await ctx.close();
});
