const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../crypto.js');

const ITER = 100000;   // minimum accepté à la lecture, assez rapide pour les tests

test('chiffrement : aller-retour', async () => {
  const env = await C.encrypt('{"a":1,"é":"ç"}', 'phrase secrète', ITER);
  assert.ok(C.isEncrypted(env));
  assert.equal(await C.decrypt(env, 'phrase secrète'), '{"a":1,"é":"ç"}');
});

test('chiffrement : le texte clair n\'apparaît pas dans l\'enveloppe', async () => {
  const env = await C.encrypt('Rawbank 12345', 'x', ITER);
  assert.ok(!JSON.stringify(env).includes('Rawbank'));
});

test('chiffrement : deux chiffrements du même texte diffèrent (sel et IV aléatoires)', async () => {
  const a = await C.encrypt('t', 'p', ITER), b = await C.encrypt('t', 'p', ITER);
  assert.notEqual(a.data, b.data);
  assert.notEqual(a.salt, b.salt);
});

test('déchiffrement : mauvaise phrase secrète', async () => {
  const env = await C.encrypt('secret', 'bonne', ITER);
  await assert.rejects(C.decrypt(env, 'mauvaise'), /bad-passphrase/);
});

test('déchiffrement : fichier altéré', async () => {
  const env = await C.encrypt('secret', 'p', ITER);
  const bytes = Buffer.from(env.data, 'base64'); bytes[0] ^= 1;
  await assert.rejects(C.decrypt({ ...env, data: bytes.toString('base64') }, 'p'), /bad-passphrase/);
});

test('déchiffrement : enveloppe malformée ou nombre d\'itérations hors bornes', async () => {
  const env = await C.encrypt('t', 'p', ITER);
  await assert.rejects(C.decrypt({ ...env, iter: 1 }, 'p'), /invalid/);
  await assert.rejects(C.decrypt({ ...env, iter: 1e9 }, 'p'), /invalid/);
  await assert.rejects(C.decrypt({ enc: 1, data: 'x' }, 'p'), /invalid/);
  await assert.rejects(C.decrypt(null, 'p'), /invalid/);
});

test('isEncrypted : distingue une sauvegarde en clair', () => {
  assert.equal(C.isEncrypted({ schema: 2, cfg: {}, tx: [] }), false);
  assert.equal(C.isEncrypted(null), false);
});

test('code de verrouillage : empreinte salée, bon code accepté, mauvais code refusé', async () => {
  const a = await C.pinRecord('1234'), b = await C.pinRecord('1234');
  assert.equal(JSON.stringify(a).includes('1234'), false);
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.hash, b.hash);
  assert.equal(await C.verifyPin('1234', a), true);
  assert.equal(await C.verifyPin('1235', a), false);
  assert.equal(await C.verifyPin('', a), false);
});

test('code de verrouillage : enregistrement altéré ou invalide refusé', async () => {
  const a = await C.pinRecord('4321');
  assert.equal(await C.verifyPin('4321', { ...a, hash: a.hash.slice(2) + 'AA' }), false);
  assert.equal(await C.verifyPin('4321', { ...a, iter: 10 }), false);
  assert.equal(await C.verifyPin('4321', { ...a, iter: 99999999 }), false);
  assert.equal(await C.verifyPin('4321', null), false);
  assert.equal(await C.verifyPin('4321', { v: 1 }), false);
});
