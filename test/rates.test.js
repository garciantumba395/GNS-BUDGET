/* Taux de change en ligne : règles d'application (lib.js) et téléchargement (rates.js), sans réseau. */
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib.js');
const R = require('../rates.js');

const F = { rates: { EUR: 0.934731, CDF: 2304.259345 }, date: '2026-12-28', src: 'open.er-api.com', at: '2026-12-28T08:00:00.000Z' };
const NOW = Date.parse('2026-12-28T09:00:00Z');

test('automatique : remplit les taux manquants, ne touche jamais un taux saisi à la main', () => {
  const r = L.applyOnlineRates({ rates: { CDF: 2800 } }, F, {});
  assert.equal(r.cfg.rates.CDF, 2800, 'taux manuel intact');
  assert.equal(r.cfg.rates.EUR, 0.9347);
  assert.deepEqual(r.kept, ['CDF']);
  assert.deepEqual(r.cfg.rateSrc, { EUR: 'online' });
  assert.deepEqual(r.cfg.ratesMeta, { at: F.at, date: '2026-12-28', src: 'open.er-api.com' });
});

test('automatique : met à jour un taux déjà obtenu en ligne', () => {
  const first = L.applyOnlineRates({ rates: {} }, F, {}).cfg;
  const second = L.applyOnlineRates(first, { ...F, rates: { EUR: 0.95, CDF: 2400 }, at: '2026-12-29T08:00:00.000Z' }, {});
  assert.equal(second.cfg.rates.CDF, 2400);
  assert.deepEqual(second.changed.map(c => [c.cur, c.from, c.to]), [['EUR', 0.9347, 0.95], ['CDF', 2304.2593, 2400]]);
});

test('bouton (force) : remplace aussi les taux saisis et les marque « en ligne »', () => {
  const r = L.applyOnlineRates({ rates: { CDF: 2800 } }, F, { force: true });
  assert.equal(r.cfg.rates.CDF, 2304.2593);
  assert.deepEqual(r.cfg.rateSrc, { EUR: 'online', CDF: 'online' });
});

test('franc CFA : suit l’euro ; un XAF manuel est gardé en automatique, remplacé par le bouton', () => {
  const auto = L.applyOnlineRates({ rates: { XAF: 600 } }, F, {}).cfg;
  assert.equal(auto.rates.XAF, 600);
  const forced = L.applyOnlineRates({ rates: { XAF: 600 } }, F, { force: true }).cfg;
  assert.equal(forced.rates.XAF, undefined);
  assert.ok(Math.abs(L.unitsPerUsd('XAF', forced.rates) - 0.9347 * 655.957) < 1e-6);
});

test('ne modifie pas la configuration d’origine', () => {
  const cfg = { rates: { CDF: 2800 }, rateSrc: {} };
  const copy = JSON.stringify(cfg);
  L.applyOnlineRates(cfg, F, { force: true });
  assert.equal(JSON.stringify(cfg), copy);
});

test('quand actualiser tout seul : taux manquant, ou taux en ligne de plus de 12 h ; jamais si tout est saisi / option coupée', () => {
  assert.equal(L.ratesStale({ rates: {} }, ['CDF'], NOW), true, 'taux manquant');
  assert.equal(L.ratesStale({ rates: {} }, ['USD'], NOW), false, 'rien à convertir');
  const online = L.applyOnlineRates({ rates: {} }, F, {}).cfg;
  assert.equal(L.ratesStale(online, ['CDF'], NOW), false, 'récent');
  assert.equal(L.ratesStale(online, ['CDF'], NOW + 13 * 3600e3), true, 'périmé');
  assert.equal(L.ratesStale({ rates: { CDF: 2800 } }, ['CDF'], NOW + 99 * 3600e3), false, 'tout saisi à la main');
  assert.equal(L.ratesStale({ rates: {}, rateAuto: false }, ['CDF'], NOW), false, 'option coupée');
  assert.equal(L.ratesStale({ rates: {} }, ['XAF'], NOW), true, 'XAF dépend de l’euro');
});

test('sanitizeCfg : conserve l’origine des taux, l’option et la date ; ignore les valeurs invalides', () => {
  const cfg = L.applyOnlineRates({ rates: { CDF: 2800 } }, F, {}).cfg;
  const s = L.sanitizeCfg({ ...cfg, rateAuto: false });
  assert.deepEqual(s.rateSrc, { EUR: 'online' });
  assert.equal(s.rateAuto, false);
  assert.equal(s.ratesMeta.src, 'open.er-api.com');
  const bad = L.sanitizeCfg({ rates: { CDF: 2800 }, rateSrc: { CDF: 'online', USD: 'online', ZZZ: 'online' }, ratesMeta: { at: 'pas une date', src: 'x' }, rateAuto: 'oui' });
  assert.deepEqual(bad.rateSrc, { CDF: 'online' });
  assert.equal(bad.ratesMeta, undefined);
  assert.equal(bad.rateAuto, undefined);
  const dflt = L.sanitizeCfg(L.defaultCfg());
  assert.equal('rateSrc' in dflt || 'ratesMeta' in dflt || 'rateAuto' in dflt, false, 'rien d’ajouté par défaut');
  const hostile = L.sanitizeCfg({ rates: { EUR: 1 }, rateSrc: { EUR: 'online' }, ratesMeta: { at: F.at, date: '2026-12-28', src: '<img onerror=x>.evil' } });
  assert.doesNotMatch(hostile.ratesMeta.src, /[<>= ]/);
});

const ok = j => async () => ({ ok: true, json: async () => j });
const net = map => { const calls = []; const f = async u => { calls.push(new URL(u).host); const m = map[new URL(u).host]; if (!m) throw new Error('réseau'); return m(); }; f.calls = calls; return f; };
const ER = ok({ result: 'success', time_last_update_utc: 'Mon, 28 Dec 2026 00:02:31 +0000', rates: { EUR: 0.93, CDF: 2304, XAF: 613 } });
const PAGES = ok({ date: '2026-12-28', usd: { eur: 0.936, cdf: 2320 } });

test('téléchargement : première source, puis repli ; aucune donnée personnelle dans la requête', async () => {
  let f = net({ 'open.er-api.com': ER });
  const a = await R.fetchRates(f);
  assert.deepEqual(a.rates, { EUR: 0.93, CDF: 2304 }); assert.equal(a.src, 'open.er-api.com'); assert.equal(a.date, '2026-12-28');
  f = net({ 'latest.currency-api.pages.dev': PAGES });
  const b = await R.fetchRates(f);
  assert.equal(b.src, 'currency-api.pages.dev'); assert.deepEqual(f.calls, ['open.er-api.com', 'latest.currency-api.pages.dev']);
  let init; await R.fetchRates(async (u, o) => { init = o; return ER(); });
  assert.equal(init.method, 'GET'); assert.equal(init.credentials, 'omit'); assert.equal(init.referrerPolicy, 'no-referrer'); assert.equal(init.body, undefined);
});

test('téléchargement : valeur absurde ou réponse inattendue = source ignorée ; tout échoue = erreur', async () => {
  const absurd = ok({ result: 'success', rates: { EUR: 0.93, CDF: 5 } });
  const c = await R.fetchRates(net({ 'open.er-api.com': absurd, 'cdn.jsdelivr.net': ok({ date: '2026-12-28', usd: { eur: 0.93, cdf: 2300 } }) }));
  assert.equal(c.src, 'cdn.jsdelivr.net');
  await assert.rejects(R.fetchRates(net({})), /unavailable/);
  await assert.rejects(R.fetchRates(net({ 'open.er-api.com': ok({ result: 'error' }), 'latest.currency-api.pages.dev': ok({}), 'cdn.jsdelivr.net': async () => ({ ok: false, status: 403 }) })), /unavailable/);
  assert.equal(R.clean({ rates: { EUR: -1 } }), null);
  assert.equal(R.clean({ rates: { EUR: '0.9' }, date: 'n’importe quoi' }).date, '');
});

test('téléchargement : une source qui ne répond pas est abandonnée après le délai', async () => {
  const hang = (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('abandon'))));
  const f = async (u, o) => new URL(u).host === 'open.er-api.com' ? hang(u, o) : PAGES();
  const t0 = Date.now();
  const r = await R.fetchRates(f, { timeoutMs: 60 });
  assert.equal(r.src, 'currency-api.pages.dev'); assert.ok(Date.now() - t0 < 2000);
});
