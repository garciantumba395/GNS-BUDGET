/* Navigation par sections : l'utilisateur touche les onglets, une seule section est visible à la fois. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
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

const ctxOpts = (o = {}) => ({ locale: 'fr-FR', timezoneId: 'Africa/Kinshasa', ...o });
async function open(ctx, url = base) {
  const p = await ctx.newPage();
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com|open\.er-api\.com|currency-api\.pages\.dev|cdn\.jsdelivr\.net/, r => r.abort());
  await p.goto(url);
  await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  if (await p.locator('#onb').isVisible()) {
    await p.fill('#oname', 'Test'); await p.fill('#obirth', '1990-01-01'); await p.click('#onbF1 button.primary'); await p.click('#onbSkip');
    await p.evaluate(() => window.gnsIdle());
  }
  return p;
}
const visibleViews = p => p.evaluate(() => [...document.querySelectorAll('.view')].filter(v => !v.hidden).map(v => v.dataset.view));
const current = p => p.evaluate(() => [...document.querySelectorAll('#tabs a[aria-current="page"]')].map(a => a.dataset.tab));
const TABS = ['home', 'ops', 'accounts', 'debts', 'budgets', 'settings'];

test('menu : six onglets, Accueil affiché au départ, une seule section visible', async () => {
  const ctx = await browser.newContext(ctxOpts()); const p = await open(ctx);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('#tabs a')].map(a => a.dataset.tab)), TABS);
  assert.deepEqual(await visibleViews(p), ['home']);
  assert.deepEqual(await current(p), ['home']);
  assert.equal(await p.getAttribute('#tabs', 'aria-label'), 'Sections');
  assert.deepEqual(p.errors, []);
  await ctx.close();
});

test('menu : chaque onglet affiche sa section, met à jour l\'adresse et place le focus sur le titre', async () => {
  const ctx = await browser.newContext(ctxOpts()); const p = await open(ctx);
  for (const t of TABS) {
    await p.click(`#tabs a[data-tab="${t}"]`);
    assert.deepEqual(await visibleViews(p), [t], t);
    assert.deepEqual(await current(p), [t], t);
    assert.equal(new URL(p.url()).hash, '#' + t);
    await p.waitForFunction(() => document.activeElement && document.activeElement.tagName === 'H2');   // le focus passe sur le titre de la section
  }
  assert.deepEqual(p.errors, []);
  await ctx.close();
});

test('menu : le bouton Retour revient à la section précédente ; une adresse directe ou invalide est gérée', async () => {
  const ctx = await browser.newContext(ctxOpts()); const p = await open(ctx);
  await p.click('#tabs a[data-tab="accounts"]'); await p.click('#tabs a[data-tab="budgets"]');
  await p.goBack(); assert.deepEqual(await visibleViews(p), ['accounts']);
  await p.goBack(); assert.deepEqual(await visibleViews(p), ['home']);
  const q = await open(ctx, base + '#budgets'); assert.deepEqual(await visibleViews(q), ['budgets']); assert.deepEqual(await current(q), ['budgets']);
  const z = await open(ctx, base + '#nimporte'); assert.deepEqual(await visibleViews(z), ['home']);
  await ctx.close();
});

test('« Nouvelle opération » sur l\'Accueil ouvre Opérations et place le curseur sur le montant', async () => {
  const ctx = await browser.newContext(ctxOpts()); const p = await open(ctx);
  await p.click('#quickAdd');
  assert.deepEqual(await visibleViews(p), ['ops']);
  await p.waitForFunction(() => document.activeElement && document.activeElement.id === 'amount');
  await ctx.close();
});

test('parcours complet au menu : compte, opération, puis clic sur une catégorie du tableau de bord → liste filtrée', async () => {
  const ctx = await browser.newContext(ctxOpts()); const p = await open(ctx);
  await p.click('#tabs a[data-tab="accounts"]');
  await p.selectOption('#acur', 'USD'); await p.selectOption('#akind', 'bank'); await p.selectOption('#aprov', 'Rawbank');
  await p.fill('#aname', 'Rawbank USD'); await p.fill('#abal', '500'); await p.click('#af button');
  await p.evaluate(() => window.gnsIdle());
  assert.match(await p.innerText('#accs'), /Rawbank USD/);
  await p.click('#tabs a[data-tab="ops"]');
  await p.click('#tExp'); await p.fill('#amount', '25'); await p.click('#f button.primary');
  await p.evaluate(() => window.gnsIdle());
  assert.match(await p.innerText('#list'), /25/);
  await p.click('#tabs a[data-tab="home"]');
  assert.deepEqual(await visibleViews(p), ['home']);
  await p.locator('#legend button, .legend button').first().click().catch(async () => { await p.locator('#donut circle').first().click(); });
  await p.waitForFunction(() => !document.querySelector('[data-view="ops"]').hidden);
  assert.deepEqual(await visibleViews(p), ['ops']);
  assert.equal(await p.locator('#filt').isVisible(), true, 'la puce « Tout afficher » signale le filtre');
  assert.deepEqual(p.errors, []);
  await ctx.close();
});

test('téléphone (390 px) : barre d\'onglets fixe en bas, zones de 44 px, sans débordement horizontal, ne masque pas le contenu', async () => {
  const ctx = await browser.newContext(ctxOpts({ viewport: { width: 390, height: 780 } })); const p = await open(ctx);
  const m = await p.evaluate(() => {
    const t = document.getElementById('tabs').getBoundingClientRect();
    const links = [...document.querySelectorAll('#tabs a')].map(a => a.getBoundingClientRect());
    return { bottom: Math.round(t.bottom), vh: innerHeight, minH: Math.min(...links.map(r => r.height)), minW: Math.min(...links.map(r => r.width)), pos: getComputedStyle(document.getElementById('tabs')).position, over: document.documentElement.scrollWidth - innerWidth, padB: parseFloat(getComputedStyle(document.querySelector('.wrap')).paddingBottom) };
  });
  assert.equal(m.pos, 'fixed'); assert.equal(m.bottom, m.vh);
  assert.ok(m.minH >= 44, 'hauteur ' + m.minH); assert.ok(m.minW >= 44, 'largeur ' + m.minW);
  assert.ok(m.over <= 0, 'débordement ' + m.over);
  assert.ok(m.padB >= 80, 'le bas de page laisse la place de la barre : ' + m.padB);
  for (const t of TABS) { await p.click(`#tabs a[data-tab="${t}"]`); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, 'débordement dans ' + t); }
  await ctx.close();
});

test('anglais : les libellés du menu sont traduits', async () => {
  const ctx = await browser.newContext(ctxOpts({ locale: 'en-GB' })); const p = await open(ctx);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('#tabs a span')].map(s => s.textContent)), ['Home', 'Activity', 'Accounts', 'Debts', 'Budgets', 'Settings']);
  await ctx.close();
});

test('impression : toutes les sections sont imprimées, le menu non', async () => {
  const ctx = await browser.newContext(ctxOpts()); const p = await open(ctx);
  await p.emulateMedia({ media: 'print' });
  const r = await p.evaluate(() => ({ tabs: getComputedStyle(document.getElementById('tabs')).display, shown: [...document.querySelectorAll('.view')].filter(v => getComputedStyle(v).display !== 'none').length }));
  assert.equal(r.tabs, 'none'); assert.equal(r.shown, 6);
  await ctx.close();
});
