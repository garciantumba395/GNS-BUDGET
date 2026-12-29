/* Rappels de dettes par notification : calcul des jours (pur), pont natif (faux plugin), interface dans l'APK simulé (faux plugin LocalNotifications). */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const L = require('../lib.js');
const native = require('../native.js');

const debt = o => ({ id: 'd1', dir: 'lent', who: 'Jean Kabila', cur: 'USD', amount: 100, date: '2026-01-10', pays: [], ...o });
const cfgOf = debts => L.sanitizeCfg({ accounts: [], rates: { CDF: 2800 }, debts });

test('debtReminders : 3 j avant, le jour, puis +1/+3/+7 ; passé ignoré ; soldées et sans échéance ignorées ; tri et plafond', () => {
  const c = cfgOf([debt({ id: 'a', due: '2026-03-10' }), debt({ id: 'b', due: '2026-03-01' }), debt({ id: 'c' }),
    debt({ id: 'd', due: '2026-03-10', pays: [{ id: 'p', date: '2026-03-02', amount: 100 }] }), debt({ id: 'e', dir: 'borrowed', due: '2026-03-12', cur: 'CDF', amount: 5000 })]);
  const r = L.debtReminders(c, '2026-03-08');
  // b (échéance 1er mars, non payée) : seul « +7 j » tombe encore aujourd'hui ; c : pas d'échéance ; d : soldée ; a : le « 3 j avant » est passé
  assert.deepEqual(r.map(x => [x.key, x.day, x.kind]), [
    ['b:7', '2026-03-08', 'late'], ['e:-3', '2026-03-09', 'soon'], ['a:0', '2026-03-10', 'due'], ['a:1', '2026-03-11', 'late'], ['e:0', '2026-03-12', 'due'],
    ['a:3', '2026-03-13', 'late'], ['e:1', '2026-03-13', 'late'], ['e:3', '2026-03-15', 'late'], ['a:7', '2026-03-17', 'late'], ['e:7', '2026-03-19', 'late']]);
  assert.equal(L.debtReminders(c, '2026-03-08', 3).length, 3, 'plafond');
  assert.deepEqual(r.find(x => x.key === 'a:1'), { key: 'a:1', day: '2026-03-11', kind: 'late', n: 1, id: 'a', who: 'Jean Kabila', dir: 'lent', cur: 'USD', due: '2026-03-10', remaining: 100 });
  assert.equal(L.debtReminders(cfgOf([]), '2026-03-08').length, 0);
});

test('native.notifId : entier positif 31 bits, stable, distinct selon la clé', () => {
  const a = native.notifId('d1:0'), b = native.notifId('d1:1');
  assert.ok(Number.isInteger(a) && a > 0 && a < 2 ** 31); assert.equal(a, native.notifId('d1:0')); assert.notEqual(a, b);
});

function fakeWin(opts = {}) {
  const calls = [];
  const LN = {
    checkPermissions: async () => ({ display: opts.perm || 'prompt' }), requestPermissions: async () => { calls.push(['request']); return { display: opts.grant === false ? 'denied' : 'granted' }; },
    getPending: async () => ({ notifications: opts.pending || [] }), cancel: async o => { calls.push(['cancel', o]); }, createChannel: async o => { calls.push(['channel', o]); }, schedule: async o => { calls.push(['schedule', o]); },
  };
  return { w: { Capacitor: { isNativePlatform: () => true, Plugins: opts.noPlugin ? {} : { LocalNotifications: LN } } }, calls };
}
test('pont natif : permission sur demande seulement, annule l\'existant, canal puis programmation', async () => {
  let { w, calls } = fakeWin();
  assert.equal(native.notifSupported(w), true);
  assert.equal(await native.notifPermission(w, false), 'prompt'); assert.deepEqual(calls, []);
  assert.equal(await native.notifPermission(w, true), 'granted'); assert.deepEqual(calls, [['request']]);
  assert.equal(await native.notifPermission(fakeWin({ perm: 'denied' }).w, true), 'denied');
  assert.equal(native.notifSupported(fakeWin({ noPlugin: true }).w), false); assert.equal(native.notifSupported({}), false);
  ({ w, calls } = fakeWin({ perm: 'granted', pending: [{ id: 7 }, { id: 8 }] }));
  const at = Date.now() + 60000;
  assert.equal(await native.notifSchedule(w, [{ key: 'd1:0', at, title: 'T', body: 'B' }], 'Canal'), 1);
  assert.deepEqual(calls.map(c => c[0]), ['cancel', 'channel', 'schedule']);
  assert.deepEqual(calls[0][1], { notifications: [{ id: 7 }, { id: 8 }] });
  const n = calls[2][1].notifications[0];
  assert.deepEqual([n.id, n.title, n.body, n.channelId, n.schedule.allowWhileIdle], [native.notifId('d1:0'), 'T', 'B', 'debts', true]); assert.equal(n.schedule.at.getTime(), at);
  ({ w, calls } = fakeWin({ pending: [{ id: 1 }] }));
  assert.equal(await native.notifCancelAll(w), 0); assert.deepEqual(calls.map(c => c[0]), ['cancel'], 'rien à programmer : on annule seulement');
});

/* ---- Interface dans l'APK simulé ---- */
const ROOT = path.join(__dirname, '..');
let server, base, browser;
test.before(async () => {
  server = http.createServer((req, res) => {
    const f = path.join(ROOT, req.url.split('?')[0] === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }).end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); server.close(); });

const iso = off => { const d = new Date(); d.setDate(d.getDate() + off); return L.localIso(d); };
const FAKE = perm => `
  window.__ln = [];
  window.__perm = sessionStorage.getItem('perm') || ${JSON.stringify(perm)};   // l'autorisation survit à un rechargement, comme sur un vrai téléphone
  window.Capacitor = { isNativePlatform: () => true, Plugins: { LocalNotifications: {
    checkPermissions: async () => ({ display: window.__perm }),
    requestPermissions: async () => { window.__ln.push(['request']); window.__perm = window.__grant === false ? 'denied' : 'granted'; sessionStorage.setItem('perm', window.__perm); return { display: window.__perm }; },
    getPending: async () => ({ notifications: [{ id: 1 }] }), cancel: async o => { window.__ln.push(['cancel']); }, createChannel: async o => { window.__ln.push(['channel', o]); },
    schedule: async o => { window.__ln.push(['schedule', JSON.parse(JSON.stringify(o))]); } },
    Filesystem: {}, Share: {} } };`;
async function open(fake) {
  const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  await p.route(/fonts\.(googleapis|gstatic)\.com|accounts\.google\.com|open\.er-api\.com|currency-api\.pages\.dev|cdn\.jsdelivr\.net/, r => r.abort());
  if (fake) await p.addInitScript(fake);
  await p.goto(base);
  await p.waitForFunction(() => document.getElementById('local').textContent.length > 0);
  if (await p.locator('#onb').isVisible()) { await p.fill('#oname', 'Test'); await p.fill('#obirth', '1990-01-01'); await p.click('#onbF1 button.primary'); await p.click('#onbSkip'); await p.evaluate(() => window.gnsIdle()); }
  return p;
}
const idle = p => p.evaluate(() => window.gnsIdle());
const calls = p => p.evaluate(() => window.__ln);

test('navigateur (sans plugin) : seule la phrase d\'explication, aucun réglage de notification', async () => {
  const p = await open(null);
  await p.click('#tabs a[data-tab="accounts"]');
  assert.equal(await p.isVisible('#remWeb'), true); assert.equal(await p.isVisible('#remNative'), false);
  assert.match(await p.textContent('#remWeb'), /application Android/);
  assert.deepEqual(p.errors, []);
});

test('APK : activer demande la permission, programme les rappels à venir à l\'heure choisie, désactiver annule tout', async () => {
  const p = await open(FAKE('prompt'));
  await p.click('#tabs a[data-tab="accounts"]');
  assert.equal(await p.isVisible('#remNative'), true); assert.equal(await p.isVisible('#remWeb'), false);
  // rien n'est programmé ni annulé tant que l'utilisateur n'a pas activé la fonction
  assert.deepEqual(await calls(p), []);
  await p.fill('#dwho', 'Jean Kabila'); await p.selectOption('#ddir', 'lent'); await p.fill('#damount', '100'); await p.fill('#ddate', iso(-20)); await p.fill('#ddue', iso(2)); await p.click('#dSave'); await idle(p);
  assert.deepEqual(await calls(p), [], 'une dette ajoutée ne programme rien tant que les rappels sont désactivés');

  await p.fill('#remTime', '08:30'); await p.dispatchEvent('#remTime', 'change');
  await p.check('#remOn');
  await p.waitForFunction(() => window.__ln.some(c => c[0] === 'schedule'));
  let c = await calls(p);
  assert.equal(c[0][0], 'request', 'permission demandée au moment de l\'activation');
  assert.deepEqual(c.map(x => x[0]).filter(x => x !== 'request').slice(-3), ['cancel', 'channel', 'schedule']);
  let sch = c.filter(x => x[0] === 'schedule').pop()[1].notifications;
  assert.equal(sch.length, 4, 'échéance dans 2 jours : jour J, +1, +3 et +7 (le « 3 jours avant » est déjà passé)');
  const info = await p.evaluate(list => list.map(n => { const d = new Date(n.schedule.at); return [d.getHours(), d.getMinutes(), n.title, n.body, n.channelId]; }), sch);
  assert.deepEqual(info.map(x => [x[0], x[1], x[2]]), [[8, 30, 'Échéance aujourd\'hui'], [8, 30, 'Dette en retard'], [8, 30, 'Dette en retard'], [8, 30, 'Dette en retard']]);
  assert.match(info[0][3], /^Jean Kabila vous doit .*100.*échéance aujourd'hui\.$/); assert.match(info[1][3], /en retard de 1 j\.$/); assert.match(info[3][3], /en retard de 7 j\.$/);
  assert.equal(info[0][4], 'debts');
  assert.match(await p.textContent('#remStatus'), /Rappels programmés : 4\./);

  // une nouvelle dette reprogramme la liste complète ; payer la première dette la retire
  await p.fill('#dwho', 'Marie'); await p.selectOption('#ddir', 'borrowed'); await p.fill('#damount', '10'); await p.fill('#ddate', iso(-5)); await p.fill('#ddue', iso(10)); await p.click('#dSave'); await idle(p);
  await p.waitForFunction(() => window.__ln.filter(c => c[0] === 'schedule').length >= 2);
  sch = (await calls(p)).filter(x => x[0] === 'schedule').pop()[1].notifications;
  assert.equal(sch.length, 9, '4 pour Jean + 5 pour Marie (3 j avant, jour J, +1, +3, +7)');
  await p.locator('#dList .debt', { hasText: 'J\'ai prêté' }).getByRole('button', { name: 'Ajouter un remboursement' }).click();
  await p.click('#dpSave'); await idle(p);
  await p.waitForFunction(() => window.__ln.filter(c => c[0] === 'schedule').length >= 3);
  sch = (await calls(p)).filter(x => x[0] === 'schedule').pop()[1].notifications;
  assert.equal(sch.length, 5, 'dette soldée : ses rappels disparaissent');

  // le réglage est gardé : après rechargement, activé et reprogrammé sans nouvelle demande
  await p.reload(); await p.waitForFunction(() => document.getElementById('local').textContent.length > 0); await idle(p);
  await p.click('#tabs a[data-tab="accounts"]');
  assert.equal(await p.isChecked('#remOn'), true); assert.equal(await p.inputValue('#remTime'), '08:30');
  await p.waitForFunction(() => window.__ln.some(c => c[0] === 'schedule'));

  // désactiver : tout est annulé, rien n'est reprogrammé
  const before = (await calls(p)).length;
  await p.uncheck('#remOn');
  await p.waitForFunction(n => window.__ln.length > n, before);
  c = (await calls(p)).slice(before);
  assert.deepEqual(c.map(x => x[0]), ['cancel']);
  assert.match(await p.textContent('#remStatus'), /désactivés/);
  assert.deepEqual(p.errors, []);
});

test('APK : permission refusée → case décochée, message, rien de programmé', async () => {
  const p = await open(FAKE('prompt') + 'window.__grant = false;');
  await p.click('#tabs a[data-tab="accounts"]');
  await p.check('#remOn', { force: true }).catch(() => {});
  await p.waitForFunction(() => window.__ln.some(c => c[0] === 'request'));
  await p.waitForFunction(() => !document.getElementById('remOn').checked);
  assert.match(await p.textContent('#remStatus'), /refusées/);
  assert.equal((await calls(p)).some(x => x[0] === 'schedule'), false);
  assert.deepEqual(p.errors, []);
});

test('APK : rappels déjà passés (heure du jour écoulée) non programmés ; sans dette : « Aucun rappel »', async () => {
  const p = await open(FAKE('granted'));
  await p.click('#tabs a[data-tab="accounts"]');
  await p.check('#remOn'); await p.waitForFunction(() => window.__ln.some(c => c[0] === 'cancel'));
  assert.match(await p.textContent('#remStatus'), /Aucun rappel à programmer/);
  // échéance aujourd'hui, heure 00:00 déjà écoulée : seuls +1, +3, +7 restent
  await p.fill('#remTime', '00:00'); await p.dispatchEvent('#remTime', 'change');
  await p.fill('#dwho', 'Amina'); await p.fill('#damount', '5'); await p.fill('#ddate', iso(-3)); await p.fill('#ddue', iso(0)); await p.click('#dSave'); await idle(p);
  await p.waitForFunction(() => window.__ln.some(c => c[0] === 'schedule'));
  const sch = (await calls(p)).filter(x => x[0] === 'schedule').pop()[1].notifications;
  assert.equal(sch.length, 3);
  assert.deepEqual(p.errors, []);
});
