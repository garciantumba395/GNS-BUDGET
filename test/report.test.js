/* Documents PDF : rapport financier, relevé des opérations, dépenses par catégorie / compte.
   On vérifie le contenu composé (titre, logo, sections, totaux), la mise en page imprimée et le nettoyage après impression. */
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

async function open(locale) {
  const ctx = await browser.newContext({ locale, timezoneId: 'Africa/Kinshasa' });
  const p = await ctx.newPage();
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com|open\.er-api\.com|currency-api\.pages\.dev|cdn\.jsdelivr\.net/, r => r.abort());
  await p.addInitScript(() => { window.__prints = []; window.print = () => { window.__prints.push({ rep: document.body.classList.contains('rep'), title: document.title, html: document.getElementById('report').innerHTML, css: (document.getElementById('repPage') || {}).textContent || '' }); }; });
  await p.goto(base);
  await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  if (await p.locator('#onb').isVisible()) {
    await p.fill('#oname', 'Jean'); await p.fill('#obirth', '1990-01-01'); await p.click('#onbF1 button.primary'); await p.click('#onbSkip');
    await p.evaluate(() => window.gnsIdle());
  }
  return { ctx, p };
}

async function seed(p) {
  await p.click('#tabs a[data-tab="accounts"]');
  await p.selectOption('#acur', 'USD'); await p.selectOption('#akind', 'bank'); await p.selectOption('#aprov', 'Rawbank');
  await p.fill('#aname', 'Rawbank USD'); await p.fill('#abal', '1000'); await p.click('#af button');
  await p.evaluate(() => window.gnsIdle());
  await p.click('#tabs a[data-tab="ops"]');
  for (const [amount, cat, note] of [['45', 'food', 'Marché'], ['300', 'housing', '']]) {
    await p.click('#tExp'); await p.fill('#amount', amount); await p.selectOption('#cat', cat); await p.fill('#note', note);
    await p.click('#f button.primary'); await p.evaluate(() => window.gnsIdle());
  }
}
const print = async (p, kind) => { await p.evaluate(k => window.gnsPrintReport(k), kind); return p.evaluate(() => window.__prints.at(-1)); };
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ');

test('PDF : rapport financier — logo, titre, métadonnées, sections numérotées et pied de page', async () => {
  const { ctx, p } = await open('fr-FR'); await seed(p);
  const r = await print(p, 'full');
  assert.equal(r.rep, true, 'le mode impression du document est actif pendant window.print');
  assert.match(r.html, /<img[^>]+class="r-logo"[^>]+src="logo-mark\.png"/, 'logo de l’application en tête');
  assert.match(r.html, /<h1[^>]*>Rapport financier<\/h1>/);
  const t = text(r.html);
  for (const s of ['GNS Budget', 'Période', "Devise d'affichage", 'Titulaire', 'Jean', '1. Synthèse de la période', '2. Comptes et soldes', '3. Dépenses par catégorie', '4. Évolution mensuelle', 'Plus grosses dépenses', 'Rawbank USD', 'Établi le']) assert.ok(t.includes(s), 'manque : ' + s);
  assert.match(r.title, /^GNS-Budget-Rapport-financier-\d{4}-\d{2}$/, 'nom de fichier proposé pour le PDF');
  assert.match(r.css, /@page\{size:A4/); assert.match(r.css, /counter\(page\)/);
  assert.ok(r.css.includes('Rapport financier'), 'le pied de page rappelle le titre du document');
  assert.deepEqual(p.errors, []);
  await ctx.close();
});

test('PDF : chaque document porte son propre titre', async () => {
  const { ctx, p } = await open('fr-FR'); await seed(p);
  const expect = { full: 'Rapport financier', ops: 'Relevé des opérations', cat: 'Dépenses par catégorie', acc: 'Dépenses par compte' };
  for (const [k, title] of Object.entries(expect)) {
    const r = await print(p, k);
    assert.match(r.html, new RegExp('<h1[^>]*>' + title + '</h1>'), k);
    assert.ok(r.html.includes('data-kind="' + k + '"'));
    await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  }
  const ops = text((await print(p, 'ops')).html);
  assert.ok(ops.includes('1. Liste des opérations') && ops.includes('Marché') && ops.includes('2. Totaux par devise'));
  await ctx.close();
});

test('PDF : les montants du document sont ceux de l’écran (dépenses 345, part du loyer 87 %)', async () => {
  const { ctx, p } = await open('fr-FR'); await seed(p);
  const t = text((await print(p, 'cat')).html);
  assert.match(t, /345,00/); assert.match(t, /87 %/); assert.match(t, /Total/);
  await ctx.close();
});

test('PDF : après l’impression, la page redevient normale (rien ne reste dans le DOM)', async () => {
  const { ctx, p } = await open('fr-FR'); await seed(p);
  const title = await p.title();
  await print(p, 'full');
  await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  assert.equal(await p.evaluate(() => document.body.classList.contains('rep')), false);
  assert.equal(await p.evaluate(() => document.getElementById('report').children.length), 0);
  assert.equal(await p.evaluate(() => !!document.getElementById('repPage')), false);
  assert.equal(await p.title(), title);
  await ctx.close();
});

test('PDF : un vrai PDF A4 est produit, document seul (sans menu ni formulaires), logo chargé', async () => {
  const { ctx, p } = await open('fr-FR'); await seed(p);
  await p.evaluate(() => { window.print = () => {}; });   // on génère le PDF nous-mêmes, document encore monté
  await p.evaluate(k => gnsPrintReport(k), 'full');
  await p.emulateMedia({ media: 'print' });
  const seen = await p.evaluate(() => ({
    tabs: getComputedStyle(document.getElementById('tabs')).display,
    wrap: getComputedStyle(document.querySelector('.wrap')).display,
    report: getComputedStyle(document.getElementById('report')).display,
    logo: (() => { const i = document.querySelector('.r-logo'); return i.complete && i.naturalWidth > 0; })(),
  }));
  assert.deepEqual(seen, { tabs: 'none', wrap: 'none', report: 'block', logo: true });
  const pdf = await p.pdf({ preferCSSPageSize: true, printBackground: true });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 5000);
  await ctx.close();
});

test('PDF : document en anglais, libellés traduits', async () => {
  const { ctx, p } = await open('en-GB');
  await p.evaluate(() => { document.querySelector('#tabs a[data-tab="settings"]').click(); });
  await p.selectOption('#lang', 'en').catch(() => {});
  await p.evaluate(() => window.gnsIdle());
  const r = await print(p, 'full');
  assert.match(r.html, /<h1[^>]*>Financial report<\/h1>/);
  const t = text(r.html);
  for (const s of ['Summary of the period', 'Accounts and balances', 'Display currency', 'Prepared on']) assert.ok(t.includes(s), 'missing: ' + s);
  assert.match(r.title, /^GNS-Budget-Financial-report-/);
  await ctx.close();
});

test('PDF : trois boutons de rapport, le libellé du 3e suit « par catégorie / par compte »', async () => {
  const { ctx, p } = await open('fr-FR');
  await p.click('#tabs a[data-tab="home"]');
  assert.deepEqual(await p.evaluate(() => ['expPdf', 'expPdfOps', 'expPdfSum'].map(i => document.getElementById(i).textContent)), ['Rapport financier (PDF)', 'Relevé des opérations (PDF)', 'Dépenses par catégorie (PDF)']);
  await p.click('#bySeg button[data-by="acc"]');
  assert.equal(await p.textContent('#expPdfSum'), 'Dépenses par compte (PDF)');
  await ctx.close();
});
