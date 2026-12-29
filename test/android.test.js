// Tests du pont Android (Capacitor) sans appareil : dossier web embarqué + faux window.Capacitor dans Chromium.
// NON testé ici : le comportement réel de la WebView Android (voir docs/ANDROID.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright')
const { autonav } = require('./autonav.js');;
const { build, FILES } = require('../android/build-www.js');
const native = require('../native.js');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
let www, server, base, browser;

test.before(async () => {
  www = fs.mkdtempSync(path.join(os.tmpdir(), 'gns-www-'));
  build(ROOT, www);
  server = http.createServer((req, res) => {
    const f = path.join(www, req.url.split('?')[0] === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(www) || !fs.existsSync(f)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); server.close(); fs.rmSync(www, { recursive: true, force: true }); });

/* Permissions réellement demandées par l'application elle-même (les retraits tools:node="remove" n'en sont pas). */
const perms = x => [...x.matchAll(/<uses-permission\b[^>]*?android:name="([^"]+)"[^>]*>/g)].filter(m => !/tools:node="remove"/.test(m[0])).map(m => m[1]);

const FAKE = `
  window.__calls = [];
  window.Capacitor = { isNativePlatform: () => true, Plugins: {
    Filesystem: { writeFile: async o => { window.__calls.push(['write', o]); return { uri: 'file:///cache/' + o.path }; } },
    Share: { share: async o => { window.__calls.push(['share', o]); return {}; } } } };
  window.__swReg = 0;
  if (navigator.serviceWorker) { const r = navigator.serviceWorker.register; navigator.serviceWorker.register = function () { window.__swReg++; return r.apply(this, arguments); }; }
`;
async function open(fake) {
  const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Africa/Kinshasa' });
  const p = autonav(await ctx.newPage()); const errors = []; p.errors = errors;
  p.on('pageerror', e => errors.push(e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com|accounts\.google\.com|open\.er-api\.com|currency-api\.pages\.dev|cdn\.jsdelivr\.net/, r => r.abort());
  if (fake) await p.addInitScript(FAKE);
  await p.goto(base);
  await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  if (await p.locator('#onb').isVisible()) {
    await p.fill('#oname', 'Test'); await p.fill('#obirth', '1990-01-01'); await p.click('#onbF1 button.primary'); await p.click('#onbSkip');
    await p.evaluate(() => window.gnsIdle());
  }
  return p;
}

test('build-www : copie uniquement les fichiers web prévus, tous présents', () => {
  const got = fs.readdirSync(www).sort();
  assert.deepEqual(got, FILES.slice().sort());
  for (const f of ['index.html', 'native.js', 'lib.js', 'drive.js', 'config.js']) assert.ok(got.includes(f));
  for (const bad of ['sw.js', 'package.json', 'test', 'docs', 'android']) assert.ok(!got.includes(bad));
  const html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
  for (const m of html.matchAll(/<script src="([^"]+)"/g)) if (!/^https?:/.test(m[1])) assert.ok(got.includes(m[1]), m[1] + ' manquant dans www');
  assert.match(html, /<script src="native\.js"><\/script>/);
});

test('native.js : isNative et safeName', () => {
  assert.equal(native.isNative({}), false);
  assert.equal(native.isNative({ Capacitor: { isNativePlatform: () => false } }), false);
  assert.equal(native.isNative({ Capacitor: { isNativePlatform: () => true } }), true);
  assert.equal(native.safeName('../a/b:c.csv'), '_a_b_c.csv');
  assert.equal(native.safeName(''), 'gns-budget.txt');
});

test('navigateur (sans Capacitor) : Drive et PDF restent visibles, aucun pont', async () => {
  const p = await open(false);
  assert.equal(await p.evaluate(() => document.getElementById('drive').hidden), false);
  assert.notEqual(await p.evaluate(() => getComputedStyle(document.getElementById('expPdf')).display), 'none');
  assert.equal(await p.evaluate(() => HTMLAnchorElement.prototype.click.toString().includes('[native code]')), true);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('APK simulé : Drive masqué, boutons PDF visibles, service worker non enregistré', async () => {
  const p = await open(true);
  assert.equal(await p.evaluate(() => document.getElementById('drive').hidden), true);
  assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('drive')).display), 'none');
  for (const id of ['expPdf', 'expPdfOps', 'expPdfSum']) assert.notEqual(await p.evaluate(i => getComputedStyle(document.getElementById(i)).display, id), 'none', id);
  assert.equal(await p.evaluate(() => window.__swReg), 0);
  assert.equal(await p.evaluate(() => new Promise(r => setTimeout(() => r(window.__swReg), 300))), 0);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('APK simulé : sauvegarde JSON et export CSV passent par Filesystem + Share', async () => {
  const p = await open(true);
  await p.evaluate(() => { document.getElementById('bak').click(); });
  await p.waitForFunction(() => window.__calls.length >= 2);
  let calls = await p.evaluate(() => window.__calls);
  assert.equal(calls[0][0], 'write'); assert.equal(calls[0][1].directory, 'CACHE');
  assert.match(calls[0][1].path, /^gns-budget-sauvegarde-\d{4}-\d{2}-\d{2}\.json$/);
  const json = JSON.parse(Buffer.from(calls[0][1].data, 'base64').toString('utf8'));
  assert.ok(json && typeof json === 'object');
  assert.equal(calls[1][0], 'share'); assert.deepEqual(calls[1][1].files, ['file:///cache/' + calls[0][1].path]);

  // Export CSV : on ajoute un compte et une dépense pour avoir des lignes.
  await p.selectOption('#acur', 'USD'); await p.fill('#aname', 'Caisse'); await p.fill('#abal', '100'); await p.click('#af button');
  await p.evaluate(() => window.gnsIdle());
  await p.click('#tExp'); await p.fill('#amount', '5'); await p.click('#f button.primary');
  await p.evaluate(() => window.gnsIdle());
  await p.evaluate(() => { window.__calls.length = 0; document.getElementById('expDetail').click(); });
  await p.waitForFunction(() => window.__calls.length >= 2);
  calls = await p.evaluate(() => window.__calls);
  assert.match(calls[0][1].path, /^gns-budget-depenses-.*\.csv$/);
  const csv = Buffer.from(calls[0][1].data, 'base64').toString('utf8');
  assert.ok(csv.startsWith('\ufeff'));
  assert.match(csv, /Caisse/);
  assert.equal(calls[1][0], 'share');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('APK simulé : une erreur du pont est affichée, pas avalée ; l’annulation est silencieuse', async () => {
  const p = await open(true);
  await p.evaluate(() => { Capacitor.Plugins.Share.share = async () => { throw new Error('Share canceled'); }; document.getElementById('bak').click(); });
  await p.waitForTimeout(300);
  assert.doesNotMatch(await p.innerText('#bstatus'), /Export impossible/);
  await p.evaluate(() => { Capacitor.Plugins.Filesystem.writeFile = async () => { throw new Error('disque plein'); }; document.getElementById('bak').click(); });
  await p.waitForFunction(() => /Export impossible : disque plein/.test(document.getElementById('bstatus').textContent));
  await p.context().close();
});

test('APK simulé : les rapports PDF sont dessinés puis partagés (vrai PDF, accents, logo), sans window.print', async () => {
  const p = await open(true);
  await p.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await p.selectOption('#acur', 'USD'); await p.fill('#aname', 'Caisse café'); await p.fill('#abal', '100'); await p.click('#af button');
  await p.evaluate(() => window.gnsIdle());
  await p.click('#tExp'); await p.fill('#amount', '5'); await p.fill('#note', 'Déjeuner équipe'); await p.click('#f button.primary');
  await p.evaluate(() => window.gnsIdle());
  const want = { expPdf: ['Rapport-financier', 'Rapport financier'], expPdfOps: ['Releve-des-operations', 'Relevé des opérations'], expPdfSum: ['Depenses-par-categorie', 'Dépenses par catégorie'] };
  for (const [id, [slug, title]] of Object.entries(want)) {
    await p.evaluate(() => { window.__calls.length = 0; });
    await p.evaluate(i => document.getElementById(i).click(), id);
    await p.waitForFunction(() => window.__calls.length >= 2);
    const calls = await p.evaluate(() => window.__calls);
    assert.equal(calls[0][0], 'write'); assert.equal(calls[0][1].directory, 'CACHE');
    assert.match(calls[0][1].path, new RegExp('^GNS-Budget-' + slug + '-\\d{4}-\\d{2}\\.pdf$'));
    const pdf = Buffer.from(calls[0][1].data, 'base64');
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.match(pdf.subarray(pdf.length - 8).toString('latin1'), /%%EOF\s*$/);
    const s = pdf.toString('latin1');
    assert.ok(s.includes('/DCTDecode'), 'logo incorporé');
    assert.ok(s.includes('(GNS Budget)'));
    assert.ok(s.includes(Buffer.from(title, 'latin1').toString('latin1')), title);   // accents en WinAnsi = octets latin1
    assert.ok(/\(Page 1 \/ \d+\)/.test(s), "pied de page");
    assert.equal(calls[1][0], 'share');
  }
  assert.equal(await p.evaluate(() => window.__printed), 0, 'pas d’impression dans l’APK');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('navigateur : le bouton PDF imprime toujours (pas de pdf.js)', async () => {
  const p = await open(false);
  await p.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await p.click('#expPdf');
  await p.waitForFunction(() => window.__printed === 1);
  await p.context().close();
});

test('manifeste Android : seulement INTERNET (taux, synchronisation) et CAMERA (QR, facultative), trafic non chiffré interdit, pas de sauvegarde cloud', () => {
  const x = fs.readFileSync(path.join(ROOT, 'android/android/app/src/main/AndroidManifest.xml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  assert.deepEqual(perms(x), ['android.permission.INTERNET', 'android.permission.CAMERA']);
  assert.match(x, /<uses-feature android:name="android\.hardware\.camera" android:required="false"\s*\/>/, 'l\'appli s\'installe aussi sans caméra');
  assert.match(x, /android:usesCleartextTraffic="false"/);
  assert.match(x, /android:allowBackup="false"/);
  assert.match(x, /<uses-permission android:name="android\.permission\.SCHEDULE_EXACT_ALARM" tools:node="remove"\s*\/>/, 'alarme exacte (ajoutée par le plugin de notifications) retirée : rappels approximatifs suffisants');
  const gradle = fs.readFileSync(path.join(ROOT, 'android/android/capacitor.settings.gradle'), 'utf8');
  assert.match(gradle, /capacitor-local-notifications/, 'plugin de notifications déclaré dans Gradle');
  assert.match(fs.readFileSync(path.join(ROOT, 'android/android/app/capacitor.build.gradle'), 'utf8'), /capacitor-local-notifications/);
});

test('partage de SMS (APK) : filtre ACTION_SEND text/plain, pont natif minimal, aucune permission supplémentaire', () => {
  const dir = path.join(ROOT, 'android/android/app/src/main');
  const x = fs.readFileSync(path.join(dir, 'AndroidManifest.xml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  assert.match(x, /<action android:name="android\.intent\.action\.SEND"\s*\/>[\s\S]*?<data android:mimeType="text\/plain"\s*\/>/);
  assert.deepEqual(perms(x), ['android.permission.INTERNET', 'android.permission.CAMERA'], 'pas de permission SMS');
  const j = fs.readFileSync(path.join(dir, 'java/app/gnsbudget/MainActivity.java'), 'utf8');
  assert.match(j, /addJavascriptInterface\(new ShareBridge\(\), "GNSShare"\)/);
  assert.equal((j.match(/@JavascriptInterface/g) || []).length, 1, 'une seule méthode exposée à la page');
  assert.match(j, /takeShared/);
  assert.doesNotMatch(j, /READ_SMS|content:\/\/sms/);
  assert.ok(require('../android/build-www.js').FILES.includes('sms.js'));
});
