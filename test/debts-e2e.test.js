/* Dettes et prêts dans le navigateur : saisie, fiche par personne, remboursements partiels, rappels, modification, suppression, rechargement. */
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

const idle = p => p.evaluate(() => window.gnsIdle());
const flat = s => s.replace(/[\s\u00a0\u202f]/g, '');
const iso = off => { const d = new Date(); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

async function open(ctx0) {
  const ctx = ctx0 || await browser.newContext({ locale: 'fr-FR', timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const p = await ctx.newPage();
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com|open\.er-api\.com|currency-api\.pages\.dev|cdn\.jsdelivr\.net/, r => r.abort());
  await p.goto(base);
  await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  if (await p.locator('#onb').isVisible()) {
    await p.fill('#oname', 'Test'); await p.fill('#obirth', '1990-01-01'); await p.click('#onbF1 button.primary'); await p.click('#onbSkip');
    await idle(p);
  }
  return p;
}
async function addDebt(p, o) {
  await p.fill('#dwho', o.who); await p.selectOption('#ddir', o.dir); await p.fill('#damount', String(o.amount)); await p.selectOption('#dcur', o.cur || 'USD');
  await p.fill('#ddate', o.date || iso(-30)); await p.fill('#ddue', o.due || ''); await p.fill('#drate', o.rate ? String(o.rate) : '');
  if (o.period) await p.selectOption('#dperiod', o.period);
  await p.fill('#dnote', o.note || ''); await p.click('#dSave'); await idle(p);
}
const tiles = p => p.locator('#dTiles .tile').allTextContents().then(a => a.map(flat));

test('dettes : prêt en retard, fiche par personne, remboursement partiel puis total, rappels, filtre, modification, suppression, persistance', async () => {
  const p = await open();
  await p.click('#tabs a[data-tab="debts"]');
  assert.match(await p.textContent('#dList'), /Aucune dette enregistrée/);

  // erreurs de saisie
  await p.click('#dSave'); assert.match(await p.textContent('#dErr'), /nom de la personne/);
  await p.fill('#dwho', 'Jean Kabila'); await p.click('#dSave'); assert.match(await p.textContent('#dErr'), /montant/);
  await p.fill('#damount', '100'); await p.fill('#ddate', iso(-30)); await p.fill('#ddue', iso(-40)); await p.click('#dSave'); assert.match(await p.textContent('#dErr'), /échéance/);
  await p.fill('#dwho', ''); await p.fill('#damount', ''); await p.fill('#ddue', ''); await p.click('#dCancel').catch(() => {});

  // prêt de 100 $ + intérêt unique de 10 %, échéance dépassée depuis 5 jours
  await addDebt(p, { who: 'Jean Kabila', dir: 'lent', amount: 100, due: iso(-5), rate: 10, period: 'once', note: 'loyer' });
  const t1 = await tiles(p);
  assert.match(t1[0], /110,00\$US/); assert.match(t1[1], /0,00\$US/); assert.match(t1[2], /110,00\$US/);
  assert.match(await p.textContent('#dList'), /Jean Kabila vous doit/);
  assert.equal(await p.locator('#dList .debt .tag').first().textContent(), 'en retard');
  assert.match(flat(await p.textContent('#dList .debt')), /Reste:110,00\$US\(dontintérêt10,00\$US\)/);

  // emprunt auprès de la même personne (autre casse) : une seule fiche, solde net
  await addDebt(p, { who: 'jean kabila', dir: 'borrowed', amount: 28000, cur: 'CDF', due: iso(3) });
  assert.equal(await p.locator('#dList .dperson').count(), 1, 'même personne = une seule fiche');
  assert.equal(await p.locator('#dList .debt').count(), 2);
  await p.evaluate(async () => { st.cfg.rates = { ...st.cfg.rates, CDF: 2800 }; await store.saveCfg(st.cfg); render(); });
  const t2 = await tiles(p);
  assert.match(t2[0], /110,00\$US/); assert.match(t2[1], /10,00\$US/); assert.match(t2[2], /100,00\$US/);
  assert.match(await p.textContent('#dList .dperson .net'), /Net.*en votre faveur/);

  // le tableau de bord : tuiles et rappels (retard + échéance proche)
  await p.click('#tabs a[data-tab="home"]');
  const al = await p.locator('#alerts .alert').allTextContents();
  assert.ok(al.some(x => /Jean Kabila vous doit.*5 j/.test(x)), 'rappel de retard : ' + al.join(' | '));
  assert.ok(al.some(x => /Vous devez rembourser.*jean kabila.*dans 3 j/i.test(x)), 'rappel d\'échéance proche');
  assert.ok((await p.locator('#tiles .tile').allTextContents()).some(x => /On me doit/.test(x) && /110/.test(x)));
  // toucher un rappel de dette ouvre l'onglet Dettes
  await p.locator('#alerts .alert', { hasText: 'vous doit' }).click();
  assert.equal(await p.evaluate(() => [...document.querySelectorAll('.view')].filter(v => !v.hidden).map(v => v.dataset.view).join()), 'debts');
  assert.equal(await p.evaluate(() => document.querySelector('#tabs a[aria-current=page]').dataset.tab), 'debts');
  await p.click('#tabs a[data-tab="home"]');

  // remboursement partiel puis total
  await p.click('#tabs a[data-tab="debts"]');
  const lent = p.locator('#dList .debt', { hasText: 'J\'ai prêté' });
  await lent.getByRole('button', { name: 'Ajouter un remboursement' }).click();
  await p.fill('#dpAmt', '60'); await p.click('#dpSave'); await idle(p);
  assert.match(flat(await lent.textContent()), /Reste:50,00\$US/);
  assert.match((await tiles(p))[0], /50,00\$US/);
  await lent.getByRole('button', { name: 'Ajouter un remboursement' }).click();
  assert.equal(await p.inputValue('#dpAmt'), '50', 'le montant proposé est le reste dû');
  await p.click('#dpSave'); await idle(p);
  assert.equal(await lent.locator('.tag').textContent(), 'soldée');
  assert.match(await lent.textContent(), /soldée le/);
  assert.match(await p.locator('#dList .debt').first().textContent(), /J'ai emprunté/, 'les dettes ouvertes passent avant les dettes soldées');
  await p.click('#tabs a[data-tab="home"]');
  assert.ok(!(await p.locator('#alerts .alert').allTextContents()).some(x => /vous doit/.test(x)), 'plus de rappel une fois soldée');

  // filtre
  await p.click('#tabs a[data-tab="debts"]');
  await p.click('#dSeg button[data-f="lent"]'); assert.equal(await p.locator('#dList .debt').count(), 1);
  await p.click('#dSeg button[data-f="borrowed"]'); assert.equal(await p.locator('#dList .debt').count(), 1);
  assert.match(await p.textContent('#dList .debt'), /J'ai emprunté/);
  await p.click('#dSeg button[data-f="all"]');

  // modification de l'emprunt (28 000 → 56 000 CDF)
  await p.locator('#dList .debt', { hasText: 'J\'ai emprunté' }).getByRole('button', { name: 'Modifier' }).click();
  assert.equal(await p.inputValue('#dwho'), 'jean kabila'); assert.equal(await p.inputValue('#damount'), '28000');
  await p.fill('#damount', '56000'); await p.click('#dSave'); await idle(p);
  assert.match(flat(await p.textContent('#dList')), /56000,?00?FC|56000CDF|56000/);
  assert.equal(await p.locator('#dList .debt').count(), 2, 'modifier ne duplique pas');
  assert.match((await tiles(p))[1], /20,00\$US/);

  // rapport PDF : section « Dettes et prêts » (dettes en cours seulement)
  const sec = await p.evaluate(() => GNSReport.model('full', reportCtx()).sections.find(s => /Dettes et prêts/.test(s.title || '')));
  assert.ok(sec, 'section présente'); assert.equal(sec.blocks[1].rows.length, 1);
  assert.equal(sec.blocks[1].rows[0][0], 'Jean Kabila');

  // rechargement : tout est conservé
  await p.reload(); await p.waitForFunction(() => document.getElementById('local').textContent.length > 0); await idle(p);
  await p.click('#tabs a[data-tab="debts"]');
  assert.equal(await p.locator('#dList .debt').count(), 2);
  assert.match((await tiles(p))[1], /20,00\$US/);

  // suppression avec confirmation
  p.once('dialog', d => d.dismiss());
  await p.locator('#dList .debt', { hasText: 'J\'ai emprunté' }).getByRole('button', { name: 'Supprimer' }).click();
  assert.equal(await p.locator('#dList .debt').count(), 2, 'annulé : rien supprimé');
  p.once('dialog', d => d.accept());
  await p.locator('#dList .debt', { hasText: 'J\'ai emprunté' }).getByRole('button', { name: 'Supprimer' }).click(); await idle(p);
  assert.equal(await p.locator('#dList .debt').count(), 1);
  assert.deepEqual(p.errors, []);
});

test('dettes : en anglais, et une sauvegarde puis restauration conserve les dettes', async () => {
  const ctx = await browser.newContext({ locale: 'en-US', timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const p = await open(ctx);
  await p.click('#tabs a[data-tab="debts"]');
  assert.match(await p.textContent('#dcard h2'), /Debts and loans/);
  await addDebt(p, { who: 'Amina', dir: 'lent', amount: 20, due: iso(2) });
  assert.match(await p.textContent('#dList'), /Amina owes you/);
  const back = await p.evaluate(async () => { const d = await store.read(); return JSON.stringify(L.makeBackup(d.cfg, d.tx)); });
  const parsed = await p.evaluate(t => L.parseBackup(t).cfg.debts.length, back);
  assert.equal(parsed, 1, 'la sauvegarde contient les dettes');
  assert.deepEqual(p.errors, []);
});
