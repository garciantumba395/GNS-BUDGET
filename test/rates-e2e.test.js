/* Taux de change en ligne, dans le navigateur : service simulé (aucun réseau réel). */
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

const API = { result: 'success', time_last_update_utc: 'Mon, 28 Dec 2026 00:02:31 +0000', rates: { EUR: 0.934731, CDF: 2304.259345, XAF: 613.11 } };
async function open({ online = true, ctx } = {}) {
  ctx = ctx || await browser.newContext({ locale: 'fr-FR', timezoneId: 'Africa/Kinshasa' });
  const p = await ctx.newPage();
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  p.hits = 0;
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await p.route(/open\.er-api\.com/, r => { p.hits++; online ? r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(API) }) : r.abort(); });
  await p.route(/currency-api\.pages\.dev|cdn\.jsdelivr\.net/, r => r.abort());
  await p.goto(base);
  await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  if (await p.locator('#onb').isVisible()) {
    await p.fill('#oname', 'Test'); await p.fill('#obirth', '1990-01-01'); await p.click('#onbF1 button.primary'); await p.click('#onbSkip');
    await p.evaluate(() => window.gnsIdle());
  }
  return p;
}
const idle = p => p.evaluate(() => window.gnsIdle());
const goto = (p, t) => p.click(`#tabs a[data-tab="${t}"]`);
async function cdfAccount(p) {
  await goto(p, 'accounts');
  await p.selectOption('#acur', 'CDF'); await p.selectOption('#akind', 'mobile'); await p.selectOption('#aprov', 'M-Pesa');
  await p.fill('#aname', 'M-Pesa CDF'); await p.fill('#abal', '280000'); await p.click('#af button'); await idle(p);
}

test('taux en ligne : un compte en CDF sans taux reçoit le taux automatiquement, marqué « en ligne »', async () => {
  const p = await open(); await cdfAccount(p);
  await goto(p, 'settings');
  await p.waitForFunction(() => document.getElementById('rate-CDF') && document.getElementById('rate-CDF').value === '2304.2593', null, { timeout: 15000 });
  assert.match(await p.innerText('#rates'), /en ligne/);
  assert.match(await p.innerText('#ratesInfo'), /open\.er-api\.com/);
  assert.match(await p.innerText('#ratesInfo'), /Taux en ligne du/);
  assert.equal(await p.isChecked('#ratesAuto'), true);
  assert.equal(await p.locator('#rateWarn').isHidden(), true, 'plus d’avertissement « taux manquant »');
  assert.deepEqual(p.errors, []);
});

test('taux en ligne : un taux saisi à la main n’est jamais remplacé par l’automatique, mais par le bouton', async () => {
  const p = await open({ online: false }); await cdfAccount(p);
  await goto(p, 'settings');
  await p.fill('#rate-CDF', '2800'); await p.locator('#rate-CDF').blur(); await idle(p);
  assert.match(await p.innerText('#rates'), /saisi à la main/);
  await p.context().unrouteAll({ behavior: 'ignoreErrors' });
  await p.route(/open\.er-api\.com/, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(API) }));
  await p.evaluate(() => window.dispatchEvent(new Event('online')));
  await p.waitForTimeout(600);
  assert.equal(await p.inputValue('#rate-CDF'), '2800', 'automatique : taux manuel conservé');
  await p.click('#ratesFetch');
  await p.waitForFunction(() => document.getElementById('rate-CDF').value === '2304.2593');
  assert.match(await p.innerText('#ratesInfo'), /Taux mis à jour/);
  assert.match(await p.innerText('#rates'), /en ligne/);
  // retaper un taux le repasse en « manuel »
  await p.fill('#rate-CDF', '2900'); await p.locator('#rate-CDF').blur(); await idle(p);
  assert.match(await p.innerText('#rates'), /saisi à la main/);
});

test('taux en ligne : hors connexion, message clair et saisie manuelle possible', async () => {
  const p = await open({ online: false }); await cdfAccount(p);
  await goto(p, 'settings');
  await p.click('#ratesFetch');
  await p.waitForFunction(() => /Taux indisponibles|Pas de connexion/.test(document.getElementById('ratesInfo').textContent));
  assert.equal(await p.inputValue('#rate-CDF'), '');
  assert.equal(await p.isDisabled('#ratesFetch'), false);
  await p.fill('#rate-CDF', '2750'); await p.locator('#rate-CDF').blur(); await idle(p);
  assert.equal(await p.locator('#rateWarn').isHidden(), true);
  assert.deepEqual(p.errors, []);
});

test('taux en ligne : option coupée = aucune requête ; la réponse du bouton reste possible', async () => {
  const p = await open(); await cdfAccount(p);
  await goto(p, 'settings');
  await p.waitForFunction(() => document.getElementById('rate-CDF').value === '2304.2593');
  await p.uncheck('#ratesAuto'); await idle(p);
  const ctx = p.context();
  const q = await open({ ctx });                       // nouvel onglet, mêmes données
  await q.waitForTimeout(2500);
  assert.equal(q.hits, 0, 'aucune requête automatique');
  await goto(q, 'settings');
  assert.equal(await q.isChecked('#ratesAuto'), false);
  await q.click('#ratesFetch');
  await q.waitForFunction(() => /déjà à jour|Taux mis à jour/.test(document.getElementById('ratesInfo').textContent));
  assert.equal(q.hits, 1);
});

test('taux en ligne : les totaux utilisent le taux obtenu', async () => {
  const p = await open(); await cdfAccount(p);
  await goto(p, 'settings');
  await p.waitForFunction(() => document.getElementById('rate-CDF').value === '2304.2593');
  await goto(p, 'home');
  assert.match((await p.innerText('#tiles')).replace(/\s/g, ''), /121[,.]5\d\$US/);   // 280 000 / 2304,2593 ≈ 121,51 $
});

test('taux en ligne : textes en anglais', async () => {
  const ctx = await browser.newContext({ locale: 'en-GB', timezoneId: 'Africa/Kinshasa' });
  const p = await open({ ctx });
  await goto(p, 'settings');
  assert.equal(await p.innerText('#ratesFetch'), 'Update online');
  assert.match(await p.innerText('#ratesInfo'), /No online rates yet/);
});
