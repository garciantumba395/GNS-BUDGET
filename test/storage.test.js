/* Disposition IndexedDB par lots mensuels : écriture, suppression, rechargement et migration depuis l'ancienne disposition (une opération par enregistrement). */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const G = require('./perf-tools/gen.js');

const ROOT = path.join(__dirname, '..');
let server, base, browser;
test.before(async () => {
  server = http.createServer((req, res) => {
    const f = path.join(ROOT, req.url.split('?')[0] === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8' }).end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); server.close(); });

const sortIds = a => a.map(t => t.id).sort();

test('lots mensuels : ajout, suppression, déplacement, rechargement', async () => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto(base + 'lib.js'); // origine avec les scripts, sans lancer l'application
  await p.addScriptTag({ url: base + 'lib.js' }); await p.addScriptTag({ url: base + 'storage.js' });
  const { cfg, tx } = G.dataset(300, { years: 1 });
  const r = await p.evaluate(async ({ cfg, tx }) => {
    const s1 = await GNSStorage.open();
    if (s1.mode !== 'indexeddb') return { mode: s1.mode };
    await s1.load();
    await s1.replaceAll({ cfg, tx });
    const extra = { id: 'extra1', type: 'exp', amount: 3, date: '2026-12-01', acc: cfg.accounts[0].id, cat: 'food', note: '' };
    await s1.put(extra);
    await s1.put({ ...extra, amount: 4 });                       // mise à jour du même identifiant
    await s1.del(tx[0].id);                                      // suppression
    await s1.put({ ...extra, amount: 4, date: '2026-11-15' });              // déplacement de mois
    const s2 = await GNSStorage.open();                          // « rechargement »
    const d = await s2.load();
    return { mode: s1.mode, ids: d.tx.map(t => t.id), extra: d.tx.filter(t => t.id === 'extra1'), schema: d.schema };
  }, { cfg, tx });
  assert.equal(r.mode, 'indexeddb');
  const want = sortIds([...tx.slice(1), { id: 'extra1' }]);
  assert.deepEqual([...r.ids].sort(), want);
  assert.equal(r.extra.length, 1);
  assert.equal(r.extra[0].date, '2026-11-15'); assert.equal(r.extra[0].amount, 4);
  await ctx.close();
});

test('migration : l\'ancienne disposition (une opération par enregistrement) est reprise puis vidée', async () => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto(base + 'lib.js');
  await p.addScriptTag({ url: base + 'lib.js' }); await p.addScriptTag({ url: base + 'storage.js' });
  const { cfg, tx } = G.dataset(200, { years: 1 });
  const r = await p.evaluate(async ({ cfg, tx }) => {
    // Base telle que l'ancienne version l'écrivait.
    await new Promise((res, rej) => {
      const q = indexedDB.open('gns-budget', 1);
      q.onupgradeneeded = () => { q.result.createObjectStore('tx', { keyPath: 'id' }); q.result.createObjectStore('meta'); };
      q.onsuccess = () => {
        const t = q.result.transaction(['tx', 'meta'], 'readwrite');
        tx.forEach(x => t.objectStore('tx').put(x));
        t.objectStore('meta').put(cfg, 'cfg'); t.objectStore('meta').put(GNSLib.SCHEMA, 'schema');
        t.oncomplete = () => { q.result.close(); res(); }; t.onerror = () => rej(t.error);
      };
    });
    const s = await GNSStorage.open();
    const d = await s.load();
    const again = await (await GNSStorage.open()).load();
    const legacyLeft = await new Promise(res => { const q = indexedDB.open('gns-budget', 1); q.onsuccess = () => { const c = q.result.transaction('tx').objectStore('tx').count(); c.onsuccess = () => { q.result.close(); res(c.result); }; }; });
    return { n: d.tx.length, again: again.tx.length, ids: again.tx.map(t => t.id), legacyLeft, acc: d.cfg.accounts.length };
  }, { cfg, tx });
  assert.equal(r.n, 200); assert.equal(r.again, 200); assert.equal(r.legacyLeft, 0); assert.equal(r.acc, cfg.accounts.length);
  assert.deepEqual([...r.ids].sort(), sortIds(tx));
  await ctx.close();
});

test('deux onglets : suppression d\'une opération déplacée de mois par l\'autre onglet (information périmée), sans doublon ni perte', async () => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto(base + 'lib.js');
  await p.addScriptTag({ url: base + 'lib.js' }); await p.addScriptTag({ url: base + 'storage.js' });
  const { cfg, tx } = G.dataset(120, { years: 1 });
  const r = await p.evaluate(async ({ cfg, tx }) => {
    const W = () => new Promise(res => { const q = indexedDB.open('gns-budget', 1); q.onsuccess = () => { const o = []; const c = q.result.transaction('meta').objectStore('meta').openCursor(IDBKeyRange.bound('txc:', 'txc:\uffff')); c.onsuccess = () => { const u = c.result; if (!u) { q.result.close(); res(o); return; } if (u.value.some(y => y.id === tx[2].id)) o.push(u.key); u.continue(); }; }; });
    const a = await GNSStorage.open(), b = await GNSStorage.open();   // deux « onglets » sur la même base
    if (a.mode !== 'indexeddb') return { mode: a.mode };
    await a.load(); await a.replaceAll({ cfg, tx });
    await b.load();                                                   // b mémorise le mois de chaque opération
    const moved = { ...tx[0], date: '2019-01-15' };                    // a déplace l'opération vers un mois inexistant
    await a.put(moved);
    await b.del(tx[0].id);                                            // b croit encore l'ancien mois : doit retrouver le nouveau
    const afterDel = (await (await GNSStorage.open()).load()).tx.filter(t => t.id === tx[0].id).length;
    const edit = { ...tx[1], amount: 7777 };
    await a.put({ ...edit, date: '2018-03-02' });                      // a déplace tx[1]
    await b.put({ ...edit, date: '2018-03-09' });                      // b la réécrit depuis l'ancien mois connu
    await a.put({ ...tx[2], date: '2017-05-02' });                      // a déplace tx[2] vers un mois
    await b.put({ ...tx[2], date: '2016-08-09' }); const w2 = await W();                      // b la déplace ailleurs depuis l'ancien mois connu
    const d = await (await GNSStorage.open()).load();
    return { mode: a.mode, w2, afterDel, ones: d.tx.filter(t => t.id === tx[1].id), twos: d.tx.filter(t => t.id === tx[2].id), total: d.tx.length };
  }, { cfg, tx });
  assert.equal(r.mode, 'indexeddb');
  assert.equal(r.afterDel, 0, 'l\'opération supprimée ne doit pas réapparaître');
  assert.equal(r.total, 119, 'aucune perte : 120 − 1 supprimée');
  assert.equal(r.ones.length, 1, 'une seule copie de l\'opération réécrite');
  assert.equal(r.ones[0].date, '2018-03-09');
  assert.equal(r.twos.length, 1, 'une seule copie même si les deux onglets déplacent la même opération vers deux mois différents');
  assert.equal(r.twos[0].date, '2016-08-09', 'la dernière écriture l\'emporte');
  assert.deepEqual(r.w2, ['txc:2016-08'], 'avant tout rechargement, aucune copie périmée ne reste dans les lots');
  await ctx.close();
});
