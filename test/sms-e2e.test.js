/* Import de SMS d'opérateurs dans le navigateur. SMS fictifs (même structure que les vrais). */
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
async function open() {
  const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Africa/Kinshasa' });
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
async function account(p, { kind, prov, name, bal, cur }) {
  await p.click('#tabs a[data-tab="accounts"]');
  await p.selectOption('#akind', kind); await p.selectOption('#aprov', prov); await p.selectOption('#acur', cur);
  await p.fill('#aname', name); await p.fill('#abal', String(bal)); await p.click('#af button'); await idle(p);
}
async function paste(p, text) {
  await p.click('#tabs a[data-tab="ops"]');
  if (!(await p.locator('#smsText').isVisible())) await p.click('#smsBox summary');
  await p.fill('#smsText', text); await p.click('#smsGo');
}

const ORANGE = `Vous avez recu 19.5 USD de 0890000000  Test Nom . Nouveau solde: 19.787 USD . Ref: PP261215.1724.A00001

Votre transfert est effectue. Montant: 11.68 USD. Beneficiaire: lusa, 0840000000. Montant total debite: 11.796 USD. Nouveau solde: 7.991 USD.  Ref: PP261216.1702.D00002

Le retrait de 7 USD est effectue par le 0890000001 TEST. Frais:  0.63 USD. Nouveau solde: 0.361 USD. Ref: CO261216.2129.A00003`;

test('import SMS : 3 SMS Orange Money → compte reconnu, frais séparés, solde cohérent, pas de double import', async () => {
  const p = await open();
  await account(p, { kind: 'mobile', prov: 'Orange Money', name: 'Orange USD', bal: 0.29, cur: 'USD' });
  await paste(p, ORANGE);
  assert.equal(await p.locator('#smsList li').count(), 3);
  assert.match(await p.innerText('#smsRes'), /3 opération\(s\) reconnue\(s\)/);
  for (let i = 0; i < 3; i++) {
    assert.equal(await p.isChecked('#smsOn' + i), true);
    assert.equal(await p.locator(`#smsAcc${i} option:checked`).textContent(), 'Orange USD');
  }
  assert.equal(await p.locator('#list li.tx').count(), 0, 'rien n’est enregistré avant la confirmation');
  assert.match(await p.innerText('#smsImport'), /\(3\)/);
  await p.click('#smsImport'); await idle(p);
  assert.match(await p.innerText('#smsRes'), /5 opération\(s\) enregistrée\(s\)/);   // 3 opérations + 2 lignes de frais
  assert.match(await p.innerText('#smsRes'), /correspond au dernier SMS/);
  await p.click('#tabs a[data-tab="accounts"]');
  assert.match(flat(await p.innerText('#accs')), /0,36/);
  // 2e import du même texte : tout est « déjà enregistré », rien à cocher
  await paste(p, ORANGE);
  assert.equal(await p.locator('#smsList li').count(), 3);
  for (let i = 0; i < 3; i++) assert.equal(await p.isChecked('#smsOn' + i), false);
  assert.match(await p.innerText('#smsList'), /Déjà enregistrée/);
  assert.equal(await p.isDisabled('#smsImport'), true);
  assert.deepEqual(p.errors, []);
});

test('import SMS : paiement refusé = aucune opération ; message inconnu = ancienne aide à la saisie', async () => {
  const p = await open();
  await account(p, { kind: 'mobile', prov: 'M-Pesa', name: 'M-Pesa USD', bal: 100, cur: 'USD' });
  await paste(p, 'Balance insuffisante pour votre paiement par carte M-Pesa VISA.\nDetails :SERVICE*EXEMPLE VILLE\nMontant:20,00 USD');
  assert.match(await p.innerText('#smsRes'), /paiement refusé/);
  assert.equal(await p.locator('#smsList li').count(), 0);
  assert.equal(await p.inputValue('#amount'), '', 'le formulaire n’est pas prérempli avec 20 $');
  await paste(p, 'You have received USD 25.50 from John Doe');
  assert.equal(await p.inputValue('#amount'), '25.5');
});

test('import SMS : M-Pesa « + frais » à vérifier, crédit Equity annoncé deux fois, devise sans compte', async () => {
  const p = await open();
  await account(p, { kind: 'mobile', prov: 'M-Pesa', name: 'M-Pesa USD', bal: 0.55, cur: 'USD' });
  await account(p, { kind: 'bank', prov: 'Equity BCDC', name: 'Equity USD', bal: 0, cur: 'USD' });
  await paste(p, `Vous avez recu 10,00 USD + 0,90 USD de frais de retrait de 243800000000 - TEST NOM le 07-12-2026 a 13:43:59
Reference: DL000BBBBBB
Solde disponible: 11,45 USD.

You have received 2700.00 USD from MARIE TEST DUPONT 7**********1111 to your Equity account 5**********2222. Ref. U00AA11BB22CC on 18 Dec 2026 at 15:32 WAT

Le 17-12-2026 a 13:32, votre compte 5111XXX2222 est credite de 2700.00 USD Ussd/ Marie test dupont. Solde 2.694,81 USD.

TID:CO261222.1125.B00005. Vous avez retire 10000.0000 CDF chez Agent 990000001. Cout: 900.0000. Votre nouveau solde: 1535.0003 CDF.`);
  assert.equal(await p.locator('#smsList li').count(), 4);
  assert.match(await p.innerText('#smsList li >> nth=0'), /À vérifier.*10,00.*0,90/s);
  assert.equal(await p.isChecked('#smsOn0'), true);
  assert.equal(await p.locator('#smsAcc0 option:checked').textContent(), 'M-Pesa USD');
  assert.equal(await p.locator('#smsAcc1 option:checked').textContent(), 'Equity USD');
  assert.equal(await p.isChecked('#smsOn1'), true);
  assert.equal(await p.isChecked('#smsOn2'), false, 'le doublon est décoché');
  assert.match(await p.innerText('#smsList li >> nth=2'), /probablement un doublon/);
  assert.equal(await p.isDisabled('#smsOn3'), true, 'aucun compte en CDF');
  assert.match(await p.innerText('#smsList li >> nth=3'), /Aucun compte en CDF/);
  assert.match(await p.innerText('#smsImport'), /\(2\)/);
  await p.click('#smsImport'); await idle(p);
  assert.match(await p.innerText('#smsRes'), /2 opération\(s\) enregistrée\(s\)/);
  assert.deepEqual(p.errors, []);
});

test('import SMS : partage depuis Messages (APK) → écran de vérification, rien d’enregistré', async () => {
  const p = await open();
  await account(p, { kind: 'mobile', prov: 'Airtel Money', name: 'Airtel USD', bal: 0.69, cur: 'USD' });
  await p.click('#tabs a[data-tab="home"]');
  await p.evaluate(() => {
    let once = 'Trans ID: XX261222.1514.T00004: Vous avez recu USD 50.0000 de 990000000 AIRTELMONEY-EXEMPLE. Nouveau solde est: 50.6860 USD.';
    window.GNSShare = { takeShared() { const t = once; once = ''; return t; } };
    window.dispatchEvent(new Event('gns-share'));
  });
  await p.waitForSelector('#smsList li');
  assert.equal(await p.locator('#v-ops').isVisible(), true);
  assert.equal(await p.locator('#smsList li').count(), 1);
  assert.equal(await p.locator('#list li.tx').count(), 0);
  await p.evaluate(() => window.dispatchEvent(new Event('gns-share')));      // 2e événement : le texte a été consommé, rien ne change
  assert.equal(await p.locator('#smsList li').count(), 1);
  await p.click('#smsImport'); await idle(p);
  assert.match(await p.innerText('#smsRes'), /1 opération\(s\) enregistrée\(s\).*correspond/s);
});

test('import SMS : textes en anglais', async () => {
  const ctx = await browser.newContext({ locale: 'en-GB', timezoneId: 'Africa/Kinshasa' });
  const p = await ctx.newPage();
  await p.route(/fonts\.(googleapis|gstatic)\.com|open\.er-api\.com|currency-api\.pages\.dev|cdn\.jsdelivr\.net/, r => r.abort());
  await p.goto(base);
  await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  if (await p.locator('#onb').isVisible()) { await p.fill('#oname', 'Test'); await p.fill('#obirth', '1990-01-01'); await p.click('#onbF1 button.primary'); await p.click('#onbSkip'); await idle(p); }
  await p.click('#tabs a[data-tab="ops"]'); await p.click('#smsBox summary');
  assert.equal(await p.innerText('#smsBox summary'), 'Import mobile money SMS');
  await p.fill('#smsText', 'Balance insuffisante pour votre paiement par carte M-Pesa VISA. Montant:20,00 USD'); await p.click('#smsGo');
  assert.match(await p.innerText('#smsRes'), /refused payment/);
});

test('import SMS : écart entre le solde de l’application et celui du SMS = signalé, rien n’est modifié', async () => {
  const p = await open();
  await account(p, { kind: 'mobile', prov: 'Airtel Money', name: 'Airtel USD', bal: 5, cur: 'USD' });
  await paste(p, 'Trans ID: XX261222.1514.T00004: Vous avez recu USD 50.0000 de 990000000 AIRTELMONEY-EXEMPLE. Nouveau solde est: 50.6860 USD.');
  await p.click('#smsImport'); await idle(p);
  const msg = await p.innerText('#smsRes');
  assert.match(msg, /Solde de « Airtel USD »/);
  assert.match(msg, /55,00.*50,69/s);
  await p.click('#tabs a[data-tab="accounts"]');
  assert.match(flat(await p.innerText('#accs')), /55,00/, 'le solde de l’application n’est pas « corrigé » de force');
});
