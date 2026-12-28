/* Synchronisation entre appareils : deux navigateurs isolés (deux « téléphones ») s'appairent par codes et fusionnent leurs données.
   WebRTC réel entre les deux pages ; la caméra est simulée par un flux vidéo (canvas) qui affiche le QR de l'autre appareil. */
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
  browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });   // adresses réelles (pas de noms .local) : deux pages d'une même machine
});
test.after(async () => { await browser.close(); server.close(); });

const idle = p => p.evaluate(() => window.gnsIdle());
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
async function account(p, name, bal) {
  await p.click('#tabs a[data-tab="accounts"]');
  await p.selectOption('#akind', 'cash'); await p.selectOption('#acur', 'USD');
  await p.fill('#aname', name); await p.fill('#abal', String(bal)); await p.click('#af button'); await idle(p);
}
const addTx = (p, id, amount, note) => p.evaluate(async ([id, amount, note]) => {
  const t = { id, type: 'exp', amount, date: '2026-03-05', acc: st.cfg.accounts[0].id, cat: 'food', note };
  st.tx.push(t); await store.put(t); render();
}, [id, amount, note]);
const delTx = (p, id) => p.evaluate(async id => { st.tx = st.tx.filter(t => t.id !== id); await store.del(id); render(); }, id);
const state = async p => { await idle(p); return p.evaluate(async () => { const d = await store.read(); return { tx: d.tx.map(t => t.id).sort(), acc: d.cfg.accounts.map(a => a.name).sort() }; }); };
const settings = p => p.click('#tabs a[data-tab="settings"]');

/* Appairage complet : A affiche son code, B le saisit (ou le scanne), B affiche sa réponse, A la saisit ; puis les deux confirment. */
async function pair(A, B, { camera = false } = {}) {
  await settings(A); await settings(B);
  await A.click('#syncStart');
  await A.waitForFunction(() => document.getElementById('syncMine').value.startsWith('GNS1.'), null, { timeout: 15000 });
  const offer = await A.inputValue('#syncMine');
  await B.click('#syncJoin');
  if (camera) {
    const png = await A.evaluate(() => document.getElementById('syncQr').toDataURL('image/png'));
    await B.evaluate(async png => {   // « caméra » : un flux vidéo qui montre le QR affiché par l'autre appareil
      const img = new Image(); img.src = png; await img.decode();
      const cv = document.createElement('canvas'); cv.width = 480; cv.height = 480;
      const g = cv.getContext('2d'); const draw = () => { g.fillStyle = '#888'; g.fillRect(0, 0, 480, 480); g.drawImage(img, 20, 20, 440, 440); requestAnimationFrame(draw); }; draw();
      navigator.mediaDevices.getUserMedia = async () => cv.captureStream(15);
    }, png);
    await B.click('#syncScan');
  } else await B.fill('#syncTheirs', offer);
  if (!camera) await B.click('#syncUse');
  await B.waitForFunction(() => document.getElementById('syncMine').value.startsWith('GNS1.'), null, { timeout: 15000 });
  assert.equal(await B.locator('#syncVideo').isHidden(), true, 'caméra éteinte après lecture');
  await A.fill('#syncTheirs', await B.inputValue('#syncMine')); await A.click('#syncUse');
  for (const p of [A, B]) {
    try { await p.waitForFunction(() => !document.getElementById('syncGo').hidden, null, { timeout: 30000 }); }
    catch (e) { throw new Error('pas de connexion : étape « ' + await p.textContent('#syncStep') + ' » erreur « ' + await p.textContent('#syncErr') + ' » js ' + p.errors.join('|')); }
  }
  const [ta, tb] = [await A.textContent('#syncStep'), await B.textContent('#syncStep')];
  assert.match(ta, /Code de contrôle : \d{4}/); assert.equal(ta, tb, 'même code de contrôle des deux côtés');
  await A.click('#syncGo'); await B.click('#syncGo');
  for (const p of [A, B]) await p.waitForFunction(() => /^Terminé avec/.test(document.getElementById('syncInfo').textContent), null, { timeout: 30000 });
}

test('synchronisation : première fois (union), puis suppression et ajout propagés, caméra simulée, annulation possible', async () => {
  const A = await open(), B = await open();
  await account(A, 'Caisse A', 50); await addTx(A, 'x1', 12, 'pain'); await addTx(A, 'x2', 3, 'eau');
  await account(B, 'Caisse B', 20); await addTx(B, 'y1', 7, 'taxi');
  await pair(A, B);
  const both = { tx: ['x1', 'x2', 'y1'], acc: ['Caisse A', 'Caisse B'] };
  assert.deepEqual(await state(A), both); assert.deepEqual(await state(B), both);
  assert.match(await A.textContent('#syncInfo'), /3|ajoutée/);

  // A supprime x1 et ajoute x3 ; B ajoute y2 : second échange (avec la « caméra »)
  await delTx(A, 'x1'); await addTx(A, 'x3', 4, 'riz'); await addTx(B, 'y2', 9, 'bus');
  await pair(A, B, { camera: true });
  const after = { tx: ['x2', 'x3', 'y1', 'y2'], acc: ['Caisse A', 'Caisse B'] };
  assert.deepEqual(await state(A), after); assert.deepEqual(await state(B), after);

  // le bouton d'annulation de la synchronisation est proposé et remet l'état d'avant
  assert.match(await B.textContent('#undo'), /Annuler la synchronisation/);
  await B.click('#undo'); await idle(B);
  assert.deepEqual((await state(B)).tx, ['x1', 'x2', 'y1', 'y2'], 'B retrouve exactement son état d\'avant le second échange');
  assert.deepEqual(A.errors, []); assert.deepEqual(B.errors, []);
});

test('synchronisation : un mauvais code est signalé, ne lance rien, et on peut annuler', async () => {
  const A = await open();
  await settings(A);
  await A.click('#syncStart');
  await A.waitForFunction(() => document.getElementById('syncMine').value.startsWith('GNS1.'), null, { timeout: 15000 });
  await A.fill('#syncTheirs', 'bonjour'); await A.click('#syncUse');
  assert.match(await A.textContent('#syncErr'), /Code non reconnu/);
  await A.fill('#syncTheirs', await A.inputValue('#syncMine')); await A.click('#syncUse');   // son propre code d'offre : pas le bon à cette étape
  assert.match(await A.textContent('#syncErr'), /pas le code attendu/);
  await A.click('#syncCancel');
  assert.equal(await A.locator('#syncBox').isHidden(), true);
  assert.equal(await A.locator('#syncStart').isVisible(), true);
  assert.deepEqual(A.errors, []);
});
