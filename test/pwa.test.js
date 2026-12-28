/* Robustesse hors ligne, PWA, CSP, anciens navigateurs, contraste, mobile 320 px, focus, verrou. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright')
const { autonav } = require('./autonav.js');;

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('index.html');
const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];

let server, base, browser;
const net = { delay: 0, swName: null, hits: 0 };   // latence simulée par requête ; faux « nouveau déploiement »
test.before(async () => {
  server = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    const f = path.join(ROOT, u === '/' ? 'index.html' : decodeURIComponent(u));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
    let body = fs.readFileSync(f);
    if (u === '/sw.js' && net.swName) body = Buffer.from(body.toString().replace(/gns-budget-v\d+/, net.swName));
    net.hits++;
    const etag = '"' + crypto.createHash('md5').update(body).digest('hex') + '"';
    const send = () => res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', etag, 'cache-control': 'no-cache' }).end(body);
    net.delay && u !== '/sw.js' ? setTimeout(send, net.delay) : send();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); server.close(); });

const ctxOpts = (o = {}) => ({ locale: 'fr-FR', timezoneId: 'Africa/Kinshasa', ...o });
async function skipOnboarding(p) {
  if (!(await p.locator('#onb').isVisible())) return;
  await p.fill('#oname', 'Test'); await p.fill('#obirth', '1990-01-01'); await p.click('#onbF1 button.primary'); await p.click('#onbSkip'); await p.evaluate(() => window.gnsIdle());
}
async function openApp(ctx, url = base) {
  const p = autonav(await ctx.newPage());
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  await p.goto(url);
  await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  await skipOnboarding(p);
  return p;
}
const idle = p => p.evaluate(() => window.gnsIdle());
async function addAccount(p, { kind, prov, name, bal, cur }) {
  await p.selectOption('#acur', cur); await p.selectOption('#akind', kind); await p.selectOption('#aprov', prov);
  await p.fill('#aname', name); await p.fill('#abal', String(bal)); await p.click('#af button'); await idle(p);
}
const swReady = p => p.evaluate(async () => { const r = await navigator.serviceWorker.ready; await new Promise(res => { if (navigator.serviceWorker.controller) res(); else navigator.serviceWorker.addEventListener('controllerchange', res); }); return !!r.active; });
const uiReady = p => p.waitForFunction(() => document.getElementById('tiles') && document.getElementById('tiles').children.length > 0, null, { timeout: 8000 });

/* ---------- 1. Service worker : cache d'abord ---------- */
test('hors ligne et réseau lent : l\'interface s\'affiche en moins de 2 s après une première visite', async () => {
  const ctx = await browser.newContext(ctxOpts());
  const p = await openApp(ctx); await swReady(p);
  net.delay = 3000;                                   // 3 s de latence par requête
  const p2 = autonav(await ctx.newPage()); const t0 = Date.now();
  await p2.goto(base, { waitUntil: 'commit' }); await uiReady(p2);
  const slow = Date.now() - t0;
  net.delay = 0; await ctx.setOffline(true);          // hors ligne complet
  const p3 = autonav(await ctx.newPage()); const t1 = Date.now();
  await p3.goto(base, { waitUntil: 'commit' }); await uiReady(p3);
  const off = Date.now() - t1;
  assert.ok(slow < 2000, 'réseau lent : ' + slow + ' ms');
  assert.ok(off < 2000, 'hors ligne : ' + off + ' ms');
  await ctx.setOffline(false); await ctx.close();
});

test('mise à jour : une nouvelle version du service worker affiche « Recharger », puis recharge', async () => {
  net.swName = null; net.delay = 0;
  const ctx = await browser.newContext(ctxOpts());
  const p = await openApp(ctx); await swReady(p);
  assert.equal(await p.locator('#upd').isVisible(), false);
  net.swName = 'gns-budget-v999';                     // « nouveau déploiement »
  await p.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
  await p.waitForSelector('#upd', { state: 'visible', timeout: 10000 });
  await Promise.all([p.waitForEvent('load'), p.click('#updGo')]);
  const names = await p.evaluate(() => caches.keys());
  assert.deepEqual(names, ['gns-budget-v999']);       // anciens caches nettoyés
  await ctx.close(); net.swName = null;
});

test('cache : ni réponse partielle, ni réponse d\'une autre origine, ni page HTML à la place d\'un script', () => {
  const sw = read('sw.js');
  assert.match(sw, /const CACHE = 'gns-budget-v\d+'/);
  assert.match(sw, /r\.type !== 'basic'/); assert.match(sw, /status !== 200/); assert.match(sw, /headers\.has\('range'\)/); assert.match(sw, /redirected/);
  assert.doesNotMatch(sw, /fetch\(e\.request\)\.then\(r => \{\s*const copy/);   // plus de « réseau d'abord »
});

/* ---------- 2. Manifeste ---------- */
test('manifeste : id, scope, langue, catégories, icône maskable, couleurs alignées sur les balises meta', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.ok(m.id && m.scope && m.lang && m.categories.length);
  const mask = m.icons.find(i => i.purpose === 'maskable');
  assert.ok(mask && mask.sizes === '512x512' && fs.existsSync(path.join(ROOT, mask.src)));
  const light = html.match(/<meta name="theme-color" content="(#[0-9a-f]{6})" media="\(prefers-color-scheme: light\)">/)[1];
  assert.equal(m.theme_color, light); assert.equal(m.background_color, light);
  assert.ok(read('sw.js').includes(mask.src));
});

/* ---------- 3. CSP ---------- */
test('CSP stricte présente et aucune violation sur un parcours complet (Google et Drive simulés)', async () => {
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  for (const d of ["default-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) assert.ok(csp.includes(d), d);
  const ctx = await browser.newContext(ctxOpts());
  let drive = null;
  await ctx.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: "window.GNS_CONFIG={googleClientId:'test-client',autoDelayMs:200};" }));
  await ctx.route('https://accounts.google.com/gsi/client', r => r.fulfill({ contentType: 'text/javascript', body: `window.google={accounts:{oauth2:{initTokenClient:o=>({requestAccessToken:()=>setTimeout(()=>o.callback({access_token:'tok-1',expires_in:3600}),10)}),revoke:(t,cb)=>{if(cb)cb()}}}};` }));
  await ctx.route('https://www.googleapis.com/**', async route => {
    const req = route.request(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.url().includes('upload')) { drive = req.postData(); return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: '{"id":"f1"}' }); }
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: '{"files":[]}' });
  });
  const viol = [];
  await ctx.exposeBinding('__viol', (_s, v) => viol.push(v));
  await ctx.addInitScript(() => document.addEventListener('securitypolicyviolation', e => window.__viol(e.violatedDirective + ' ' + e.blockedURI)));
  const p = autonav(await ctx.newPage()); p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  p.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) viol.push(m.text()); });
  await p.goto(base); await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  await skipOnboarding(p);
  await addAccount(p, { kind: 'bank', prov: 'Rawbank', name: 'Rawbank USD', bal: 500, cur: 'USD' });
  await p.fill('#amount', '12'); await p.click('#f button.primary'); await idle(p);
  await p.fill('#b-food', '50'); await p.locator('#b-food').blur(); await idle(p);
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#bak')]); assert.ok(d.suggestedFilename());
  const [d2] = await Promise.all([p.waitForEvent('download'), p.click('#expDetail')]); assert.ok(d2.suggestedFilename());
  await p.click('#dsave'); await p.waitForFunction(() => /envoyée sur Google Drive/.test(document.getElementById('bstatus').textContent));
  assert.ok(drive && drive.includes('Rawbank'));
  assert.deepEqual(viol, []); assert.deepEqual(p.errors, []);
  await ctx.close();
});

/* ---------- 4. Anciens navigateurs ---------- */
test('feuille de style : chaque color-mix est précédé d\'une ligne de secours opaque de la même propriété', () => {
  let n = 0;
  for (const rule of style.match(/[^{}]+\{[^{}]*\}/g)) {
    const decls = rule.slice(rule.indexOf('{') + 1, -1).split(';').map(x => x.trim()).filter(Boolean);
    decls.forEach((d, i) => {
      if (!d.includes('color-mix(')) return; n++;
      const prop = d.split(':')[0].trim();
      const prev = decls.slice(0, i).filter(x => x.split(':')[0].trim() === prop && !x.includes('color-mix('));
      assert.ok(prev.length, 'pas de secours avant : ' + d);
      assert.ok(!/transparent|rgba/.test(prev[prev.length - 1].split(':').slice(1).join(':')) || /outline/.test(prop), 'secours non opaque : ' + prev[prev.length - 1]);
    });
  }
  assert.ok(n >= 5);
});

test('verrou : rien de lisible ni de focalisable derrière, même sans « inert » (aria-hidden + visibility)', async () => {
  const ctx = await browser.newContext(ctxOpts()); const p = await openApp(ctx);
  p.on('dialog', d => d.accept());
  await addAccount(p, { kind: 'bank', prov: 'Rawbank', name: 'Rawbank USD', bal: 100, cur: 'USD' });
  await p.fill('#pin2', '1111'); await p.fill('#pin3', '1111'); await p.click('#pinF button.primary');
  await p.waitForFunction(() => /Code enregistré/.test(document.getElementById('secState').textContent));
  await p.reload(); await p.waitForSelector('#lock:not([hidden])');
  const r = await p.evaluate(() => { const w = document.querySelector('.wrap'); return { aria: w.getAttribute('aria-hidden'), vis: getComputedStyle(w).visibility, bg: getComputedStyle(document.getElementById('lock')).backgroundColor }; });
  assert.equal(r.aria, 'true'); assert.equal(r.vis, 'hidden');
  await p.fill('#lpin', '1111'); await p.click('#lockF button.primary'); await p.waitForSelector('#lock', { state: 'hidden' });
  assert.equal(await p.evaluate(() => document.querySelector('.wrap').getAttribute('aria-hidden')), null);
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.wrap')).visibility), 'visible');
  await ctx.close();
});

/* ---------- 5. Contraste ---------- */
function vars(block) { const o = {}; for (const m of block.matchAll(/--([\w-]+):\s*([^;]+?)\s*(?=;|$)/g)) o[m[1]] = m[2]; return o; }
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = ([r, g, b]) => { const f = c => (c /= 255) <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
const over = (fg, a, bg) => bg.map((v, i) => fg[i] * a + v * (1 - a));
test('contraste WCAG AA (≥ 4,5:1) des paires de couleurs principales, clair et sombre', () => {
  const light = vars(style.match(/:root\{([\s\S]*?)\}/)[1]);
  const dark = { ...light, ...vars(style.match(/prefers-color-scheme:dark\)\{:root\{([\s\S]*?)\}\}/)[1]) };
  for (const [name, v] of [['clair', light], ['sombre', dark]]) {
    const c = k => hex(v[k]), card = c('card'), bg = c('bg');
    const fillCard = over([118, 118, 128], name === 'clair' ? .12 : .24, card);
    const pairs = [['ink/bg', c('ink'), bg], ['ink/card', c('ink'), card], ['muted/bg', c('muted'), bg], ['muted/card', c('muted'), card],
      ['accent-ink/accent', c('accent-ink'), c('accent')], ['accent/card (bouton discret)', c('accent'), card], ['accent/bg', c('accent'), bg], ['accent/fill', c('accent'), fillCard],
      ['good/card', c('good'), card], ['good/bg', c('good'), bg], ['warn/card', c('warn'), card], ['bad/card', c('bad'), card], ['bad/bg', c('bad'), bg]];
    for (const [n, f, b] of pairs) assert.ok(ratio(f, b) >= 4.5, `${name} ${n} = ${ratio(f, b).toFixed(2)}`);
  }
});

/* ---------- 6. 320 px ---------- */
test('320 px : aucun débordement horizontal (tableau de bord, comptes, liste, réglages, assistant)', async () => {
  const ctx = await browser.newContext(ctxOpts({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true }));
  const p = autonav(await ctx.newPage()); await p.goto(base); await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  const over = async what => { const [sw, cw] = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]); assert.ok(sw <= cw, `${what} : scrollWidth ${sw} > ${cw}`); };
  await over('assistant');
  await p.fill('#oname', 'Test'); await p.fill('#obirth', '1990-01-01'); await p.click('#onbF1 button.primary'); await over('assistant, étape 2');
  await p.click('#onbSkip'); await idle(p);
  await addAccount(p, { kind: 'mobile', prov: 'M-Pesa', name: 'M-Pesa CDF avec un nom assez long', bal: 1280000, cur: 'CDF' });
  for (let i = 0; i < 3; i++) { await p.fill('#amount', '123456'); await p.fill('#note', 'Une note un peu longue pour tester'); await p.click('#f button.primary'); await idle(p); }
  await p.click('#perSeg button[data-p="12"]'); await over('tableau de bord 12 mois');
  await p.click('#perSeg button[data-p="1"]');
  for (const id of ['dash', 'acard', 'list', 'settings', 'budgets']) { await p.locator('#' + id).scrollIntoViewIfNeeded().catch(() => {}); await over(id); }
  await over('page entière');
  await ctx.close();
});

/* ---------- 7. Focus ---------- */
test('le focus survit au rendu : saisie d\'un budget puis Tab → champ suivant ; idem solde et seuil', async () => {
  const ctx = await browser.newContext(ctxOpts()); const p = await openApp(ctx);
  await addAccount(p, { kind: 'bank', prov: 'Rawbank', name: 'Rawbank USD', bal: 500, cur: 'USD' });
  const first = await p.evaluate(() => document.querySelector('#budgets input').id);
  const second = await p.evaluate(() => document.querySelectorAll('#budgets input')[1].id);
  await p.fill('#' + first, '80'); await p.keyboard.press('Tab');
  assert.equal(await p.evaluate(() => document.activeElement.id), second);
  assert.equal(await p.inputValue('#' + first), '80');
  await p.fill('#' + second, '40'); await p.keyboard.press('Enter');   // Entrée valide aussi : le champ garde le focus
  assert.equal(await p.evaluate(() => document.activeElement.id), second);
  const sb = await p.evaluate(() => document.querySelector('[id^="sb-"]').id);
  await p.fill('#' + sb, '450'); await p.keyboard.press('Tab');
  assert.match(await p.evaluate(() => document.activeElement.id), /^ab-/);
  await p.keyboard.press('Tab'); await p.keyboard.press('Tab');       // le focus continue de circuler
  assert.notEqual(await p.evaluate(() => document.activeElement.tagName), 'BODY');
  assert.match(await p.innerText('#accs'), /450,00/);
  await ctx.close();
});

/* ---------- 8. Graphique, structure ---------- */
test('graphique en groupe nommé, un seul <h1> visible, <main> présent, libellés de mois lisibles', async () => {
  const ctx = await browser.newContext(ctxOpts({ viewport: { width: 320, height: 640 } })); const p = await openApp(ctx);
  assert.equal(await p.getAttribute('#hist', 'role'), 'group');
  assert.ok(await p.getAttribute('#hist', 'aria-label'));
  assert.equal(await p.locator('main').count(), 1);
  assert.equal(await p.locator('h1:visible').count(), 1);
  const fs1 = await p.evaluate(() => { const t = document.querySelector('#hist text'); return t ? parseFloat(getComputedStyle(t).fontSize) * document.getElementById('hist').getBoundingClientRect().width / 400 : 0; });
  assert.ok(fs1 >= 9, 'police des mois à 320 px : ' + fs1);
  await ctx.close();
});

/* ---------- 9. Verrou ---------- */
async function setPin(p, pin) {
  await p.fill('#pin2', pin); await p.fill('#pin3', pin); await p.click('#pinF button.primary');
  await p.waitForFunction(() => /Code enregistré/.test(document.getElementById('secState').textContent));
}
test('verrou : 6 mauvais codes puis rechargement → toujours bloqué, même avec le bon code', async () => {
  const ctx = await browser.newContext(ctxOpts()); const p = await openApp(ctx);
  p.on('dialog', d => d.accept());
  await addAccount(p, { kind: 'bank', prov: 'Rawbank', name: 'Rawbank USD', bal: 100, cur: 'USD' });
  await setPin(p, '1111');
  await p.reload(); await p.waitForSelector('#lock:not([hidden])');
  for (let i = 0; i < 6; i++) { await p.fill('#lpin', '0000'); await p.click('#lockF button.primary'); await (i < 5 ? p.waitForFunction(() => document.getElementById('lpin').value === '') : p.waitForFunction(() => /Réessayez dans/.test(document.getElementById('lockErr').textContent))); }  // 6e essai : déjà bloqué, le champ n'est pas vidé
  await p.reload(); await p.waitForSelector('#lock:not([hidden])');
  assert.match(await p.innerText('#lockErr'), /Réessayez dans/);
  await p.fill('#lpin', '1111'); await p.click('#lockF button.primary');
  await p.waitForFunction(() => /Trop d'essais/.test(document.getElementById('lockErr').textContent));
  assert.equal(await p.locator('#lock').isVisible(), true);
  await ctx.close();
});

test('« Code oublié » : effacement refusé sans le mot de confirmation, accepté avec', async () => {
  const ctx = await browser.newContext(ctxOpts()); const p = await openApp(ctx);
  let dialogs = 0; p.on('dialog', d => { dialogs++; d.accept(); });
  await addAccount(p, { kind: 'bank', prov: 'Rawbank', name: 'Rawbank USD', bal: 100, cur: 'USD' });
  await setPin(p, '1111'); dialogs = 0;
  await p.reload(); await p.waitForSelector('#lock:not([hidden])');
  await p.click('#lockForgot');
  assert.equal(await p.locator('#forgotBox').isVisible(), true);
  await p.click('#forgotGo');                                          // sans mot
  assert.match(await p.innerText('#forgotErr'), /EFFACER/);
  await p.fill('#forgotWord', 'efface'); await p.click('#forgotGo');   // mot incorrect
  assert.equal(await p.locator('#lock').isVisible(), true);
  await p.click('#forgotNo'); assert.equal(await p.locator('#forgotBox').isVisible(), false);
  await p.reload(); await p.waitForSelector('#lock:not([hidden])');
  await p.click('#lockForgot'); await p.fill('#forgotWord', 'EFFACER'); await p.click('#forgotGo');
  await p.waitForSelector('#lock', { state: 'hidden' });
  assert.equal(await p.locator('#onb').isVisible(), true);
  assert.equal(dialogs, 0);
  await p.reload(); await p.waitForSelector('#onb:not([hidden])');
  assert.equal(await p.locator('#lock').isVisible(), false);
  await ctx.close();
});

/* ---------- 10. Cibles tactiles ---------- */
test('cibles tactiles : boutons et champs d\'au moins 44 px de haut', async () => {
  const ctx = await browser.newContext(ctxOpts({ viewport: { width: 390, height: 800 } })); const p = await openApp(ctx);
  await addAccount(p, { kind: 'bank', prov: 'Rawbank', name: 'Rawbank USD', bal: 500, cur: 'USD' });
  await p.fill('#amount', '12'); await p.click('#f button.primary'); await idle(p);
  const small = await p.evaluate(() => [...document.querySelectorAll('button,input:not([type=hidden]):not([hidden]),select')].filter(e => e.offsetParent && !e.closest('[hidden]'))
    .map(e => [e.id || e.textContent.trim().slice(0, 20) || e.tagName, e.getBoundingClientRect().height]).filter(([, h]) => h < 43.5));
  assert.deepEqual(small, []);
  await ctx.close();
});
