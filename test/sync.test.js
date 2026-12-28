/* Synchronisation entre appareils : fusion à trois voies, codes d'appairage et trames. Aucun réseau. */
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../sync.js');

const tx = (id, o) => ({ id, type: 'exp', amount: 10, date: '2026-03-05', acc: 'a1', cat: 'food', note: '', ...(o || {}) });
const cfg = o => ({ cur: 'USD', rates: {}, budgets: {}, accounts: [{ id: 'a1', kind: 'cash', provider: '', name: 'Espèces', balance: 100, cur: 'USD' }], country: 'CD', lang: 'fr',
  profile: { name: 'Test', birth: '' }, onboarded: true, customCats: [], recurring: [], csvSep: ';', ...(o || {}) });
const dA = { id: 'dev-a' }, dB = { id: 'dev-b' };
const ids = r => r.tx.map(t => t.id).sort();

/* Les deux appareils calculent la fusion de leur côté : le résultat doit être le même. */
function both(base, A, B) {
  const ra = S.reconcile(base, A, B, dA, dB), rb = S.reconcile(base, B, A, dB, dA);
  assert.deepEqual(ids(ra), ids(rb), 'mêmes opérations des deux côtés');
  assert.deepEqual(ra.tx.slice().sort((x, y) => x.id < y.id ? -1 : 1), rb.tx.slice().sort((x, y) => x.id < y.id ? -1 : 1));
  assert.deepEqual(JSON.parse(JSON.stringify(ra.cfg)), JSON.parse(JSON.stringify(rb.cfg)), 'même configuration des deux côtés');
  return ra;
}
const baseOf = (c, list) => ({ tx: S.hashMap(list), cfg: JSON.parse(JSON.stringify(c)) });

test('première synchronisation : union des opérations et des comptes, sans rien perdre', () => {
  const A = { cfg: cfg(), tx: [tx('t1'), tx('t2')] };
  const B = { cfg: cfg({ accounts: [{ id: 'b9', kind: 'mobile', provider: 'M-Pesa', name: 'M-Pesa', balance: 5, cur: 'CDF' }] }), tx: [tx('t2'), tx('t3', { acc: 'b9' })] };
  const r = both(null, A, B);
  assert.deepEqual(ids(r), ['t1', 't2', 't3']);
  assert.deepEqual(r.cfg.accounts.map(a => a.id).sort(), ['a1', 'b9']);
});

test('première synchronisation : l\'appareil le plus rempli gagne les conflits (un appareil neuf n\'écrase rien)', () => {
  const A = { cfg: cfg({ lang: 'fr', profile: { name: 'Amina', birth: '' } }), tx: [tx('t1'), tx('t2')] };
  const neuf = { cfg: cfg({ lang: 'en', onboarded: false, accounts: [], profile: { name: '', birth: '' } }), tx: [] };
  const r = both(null, A, neuf);
  assert.equal(r.cfg.profile.name, 'Amina'); assert.equal(r.cfg.lang, 'fr'); assert.equal(r.cfg.onboarded, true);
  assert.equal(r.tx.length, 2);
});

test('suppression : une opération supprimée d\'un côté depuis la dernière synchronisation l\'est aussi de l\'autre', () => {
  const t = [tx('t1'), tx('t2'), tx('t3')], base = baseOf(cfg(), t);
  const A = { cfg: cfg(), tx: [tx('t1'), tx('t3')] };   // t2 supprimée sur A
  const B = { cfg: cfg(), tx: [...t, tx('t4')] };      // t4 ajoutée sur B
  assert.deepEqual(ids(both(base, A, B)), ['t1', 't3', 't4']);
});

test('suppression d\'un côté + modification de l\'autre : la modification est conservée (aucune perte silencieuse)', () => {
  const t = [tx('t1'), tx('t2')], base = baseOf(cfg(), t);
  const A = { cfg: cfg(), tx: [tx('t1')] };
  const B = { cfg: cfg(), tx: [tx('t1'), tx('t2', { cat: 'transport' })] };
  const r = both(base, A, B);
  assert.deepEqual(ids(r), ['t1', 't2']);
  assert.equal(r.tx.find(x => x.id === 't2').cat, 'transport');
});

test('modification d\'un seul côté : elle passe ; des deux côtés : même gagnant des deux côtés', () => {
  const t = [tx('t1'), tx('t2')], base = baseOf(cfg(), t);
  let r = both(base, { cfg: cfg(), tx: [tx('t1', { cat: 'health' }), tx('t2')] }, { cfg: cfg(), tx: t });
  assert.equal(r.tx.find(x => x.id === 't1').cat, 'health');
  r = both(base, { cfg: cfg(), tx: [tx('t1', { cat: 'health' }), tx('t2')] }, { cfg: cfg(), tx: [tx('t1', { cat: 'food2' }), tx('t2')] });
  assert.ok(['health', 'food2'].includes(r.tx.find(x => x.id === 't1').cat));
});

test('configuration : ajout de compte d\'un côté, budget de l\'autre, catégorie renommée, règle supprimée : tout est combiné', () => {
  const rule = { id: 'r1', type: 'exp', amount: 5, freq: 'monthly', start: '2026-01-01', acc: 'a1', cat: 'food', note: '' };
  const c0 = cfg({ customCats: ['Dîme'], recurring: [rule], budgets: { food: 100 } });
  const base = baseOf(c0, []);
  const A = { cfg: cfg({ customCats: ['Dîme'], recurring: [], budgets: { food: 100 }, accounts: [...c0.accounts, { id: 'a2', kind: 'bank', provider: 'Equity BCDC', name: 'Equity', balance: 1, cur: 'USD' }] }), tx: [] };
  const B = { cfg: cfg({ customCats: ['Dîme', 'École'], recurring: [rule], budgets: { food: 100, transport: 30 } }), tx: [] };
  const r = both(base, A, B);
  assert.deepEqual(r.cfg.accounts.map(a => a.id), ['a1', 'a2']);
  assert.deepEqual(r.cfg.recurring, []);
  assert.deepEqual(r.cfg.customCats.sort(), ['Dîme', 'École']);
  assert.deepEqual(r.cfg.budgets, { food: 100, transport: 30 });
});

test('trois appareils : une suppression se propage de proche en proche', () => {
  const t = [tx('t1'), tx('t2')];
  // A et B sont synchronisés (base AB), B et C sont synchronisés (base BC), puis A supprime t2.
  const baseAB = baseOf(cfg(), t), baseBC = baseOf(cfg(), t);
  const A = { cfg: cfg(), tx: [tx('t1')] }, B = { cfg: cfg(), tx: t }, C = { cfg: cfg(), tx: t };
  const ab = both(baseAB, A, B);
  assert.deepEqual(ids(ab), ['t1']);
  const bAfter = { cfg: ab.cfg, tx: ab.tx };
  const bc = both(baseBC, bAfter, C);
  assert.deepEqual(ids(bc), ['t1']);
});

test('applyAgreed : ce qui a été saisi pendant l\'échange est conservé', () => {
  const snapshot = { cfg: cfg(), tx: [tx('t1'), tx('t2')] };
  const agreed = { cfg: cfg(), tx: [tx('t1'), tx('t3')] };           // t2 supprimée ailleurs, t3 arrivée
  const fresh = { cfg: cfg(), tx: [tx('t1'), tx('t2'), tx('t9')] };  // t9 saisie pendant l'échange
  assert.deepEqual(ids(S.applyAgreed(snapshot, fresh, agreed)), ['t1', 't3', 't9']);
});

test('diffStats : compte ajouts, suppressions, modifications', () => {
  const before = { cfg: cfg(), tx: [tx('t1'), tx('t2'), tx('t3')] };
  const after = { cfg: cfg({ lang: 'en' }), tx: [tx('t1', { cat: 'health' }), tx('t3'), tx('t4')] };
  assert.deepEqual(S.diffStats(before, after), { added: 1, removed: 1, changed: 1, cfg: true });
});

const SDP = [
  'v=0', 'o=- 123 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
  'a=ice-ufrag:AbCd', 'a=ice-pwd:0123456789abcdefghijklmn', 'a=fingerprint:sha-256 ' + Array.from({ length: 32 }, (_, i) => (i * 7 % 256).toString(16).padStart(2, '0').toUpperCase()).join(':'),
  'a=setup:actpass', 'a=mid:0', 'a=sctp-port:5000',
  'a=candidate:1 1 udp 2122260223 192.168.1.20 54321 typ host generation 0', 'a=candidate:2 1 tcp 1518280447 192.168.1.20 9 typ host tcptype active',
  'a=candidate:3 1 udp 2122194687 fe80::1 5555 typ host', 'a=candidate:4 1 udp 1686052607 41.2.3.4 40000 typ srflx raddr 192.168.1.20 rport 54321',
].join('\r\n') + '\r\n';

test('code d\'appairage : aller-retour, uniquement UDP, sans adresse de lien local, court', () => {
  const code = S.encodeCode('o', SDP);
  assert.ok(code.startsWith('GNS1.') && code.length < 500, 'longueur ' + code.length);
  const d = S.decodeCode('  ' + code.slice(0, 20) + '\n' + code.slice(20) + '  ');   // espaces et retours tolérés (copier-coller)
  assert.equal(d.r, 'o'); assert.equal(d.u, 'AbCd'); assert.equal(d.c.length, 2);
  assert.deepEqual(d.c.map(c => c[2]), ['192.168.1.20', '41.2.3.4']);
  const sdp = S.buildSdp(d);
  assert.match(sdp, /a=setup:actpass/); assert.match(sdp, /a=fingerprint:sha-256 ([0-9A-F]{2}:){31}[0-9A-F]{2}\r\n/);
  assert.match(S.buildSdp({ ...d, r: 'a' }), /a=setup:active/);
});

test('code d\'appairage : refuse tout ce qui n\'est pas un code valide', () => {
  const code = S.encodeCode('o', SDP);
  for (const bad of ['', 'bonjour', 'GNS1.', 'GNS1.@@@', 'GNS1.' + Buffer.from('{"r":"x"}').toString('base64url'), code.slice(0, -8)]) assert.throws(() => S.decodeCode(bad), /format/);
  const mk = o => 'GNS1.' + Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(code.slice(5), 'base64url').toString()), ...o })).toString('base64url');
  assert.throws(() => S.decodeCode(mk({ f: 'zz' })), /format/);
  assert.throws(() => S.decodeCode(mk({ c: [['1', 1, 'a b\r\nm=video', 5, 'host']] })), /format/);   // pas d'injection dans le SDP reconstruit
  assert.throws(() => S.decodeCode(mk({ u: 'x\r\na=evil' })), /format/);
  assert.throws(() => S.encodeCode('o', 'v=0\r\n'), /sdp/);
});

test('trames : un gros message est découpé puis recomposé ; une trame incohérente est refusée', () => {
  const big = { t: 'snap', d: 'é'.repeat(50000), n: [1, 2, 3] };
  const fr = S.frames(big);
  assert.ok(fr.length >= 5);
  const push = S.assembler();
  let out = null;
  fr.forEach(f => { out = push(f); });
  assert.deepEqual(out, big);
  const p2 = S.assembler();
  p2(fr[0]);
  assert.throws(() => p2(fr[2]), /format/);          // morceau manquant
  assert.throws(() => S.assembler()('pas du json'), /format/);
  assert.throws(() => S.assembler()(JSON.stringify({ t: 'part', i: 0, n: 99999, d: 'x' })), /format/);
});

test('code de contrôle : identique des deux côtés, 4 chiffres', async () => {
  const a = 'aa'.repeat(32), b = 'bb'.repeat(32);
  const c1 = await S.checkCode(a, b), c2 = await S.checkCode(b, a);
  assert.equal(c1, c2); assert.match(c1, /^\d{4}$/);
  assert.notEqual(await S.checkCode(a, 'cc'.repeat(32)), c1);
});
