/* Chiffrement des sauvegardes par phrase secrète : PBKDF2-SHA256 + AES-GCM (Web Crypto).
   La phrase secrète n'est jamais enregistrée ; sans elle, une sauvegarde chiffrée est illisible. */
(function (root) {
  'use strict';
  const C = root.crypto;
  const ITER = 600000;
  const ITER_MIN = 100000, ITER_MAX = 2000000;   // bornes acceptées à la lecture (évite un fichier piégé très lent)
  const enc = new TextEncoder(), dec = new TextDecoder();

  /* Base64 par lots : la concaténation caractère par caractère était très lente sur une grosse sauvegarde (plusieurs Mo). */
  const b64 = u8 => {
    const parts = [];
    for (let i = 0; i < u8.length; i += 0x8000) parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)));
    return btoa(parts.join(''));
  };
  const unb64 = s => {
    const bin = atob(s), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };

  async function deriveKey(pass, salt, iter) {
    const base = await C.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
    return C.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  const isEncrypted = o => !!o && typeof o === 'object' && o.enc === 1 && typeof o.data === 'string';

  async function encrypt(text, pass, iter) {
    iter = iter || ITER;
    const salt = C.getRandomValues(new Uint8Array(16)), iv = C.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(pass, salt, iter);
    const ct = new Uint8Array(await C.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text)));
    return { app: 'gns-budget', enc: 1, kdf: 'PBKDF2-SHA256', iter, salt: b64(salt), iv: b64(iv), data: b64(ct) };
  }

  /* Lève 'invalid' si l'enveloppe est malformée, 'bad-passphrase' si la phrase est fausse ou le fichier altéré. */
  async function decrypt(env, pass) {
    if (!isEncrypted(env) || typeof env.salt !== 'string' || typeof env.iv !== 'string'
      || !Number.isInteger(env.iter) || env.iter < ITER_MIN || env.iter > ITER_MAX) throw new Error('invalid');
    try {
      const key = await deriveKey(pass, unb64(env.salt), env.iter);
      const pt = await C.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, key, unb64(env.data));
      return dec.decode(pt);
    } catch (e) { throw new Error('bad-passphrase'); }
  }

  /* Code de verrouillage : on ne garde qu'une empreinte PBKDF2 salée, jamais le code.
     Un code court reste devinable par essai systématique : ce verrou protège contre un regard ou une main indiscrète,
     pas contre quelqu'un qui peut lire les fichiers du navigateur. */
  const PIN_ITER = 200000;
  async function pinBits(pin, salt, iter) {
    const base = await C.subtle.importKey('raw', enc.encode('gns-pin:' + pin), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await C.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, 256));
  }
  async function pinRecord(pin) {
    const salt = C.getRandomValues(new Uint8Array(16));
    return { v: 1, iter: PIN_ITER, salt: b64(salt), hash: b64(await pinBits(pin, salt, PIN_ITER)) };
  }
  async function verifyPin(pin, rec) {
    if (!rec || rec.v !== 1 || typeof rec.salt !== 'string' || typeof rec.hash !== 'string' || !Number.isInteger(rec.iter) || rec.iter < 50000 || rec.iter > ITER_MAX) return false;
    try {
      const got = await pinBits(String(pin), unb64(rec.salt), rec.iter), want = unb64(rec.hash);
      if (got.length !== want.length) return false;
      let d = 0; for (let i = 0; i < got.length; i++) d |= got[i] ^ want[i];
      return d === 0;
    } catch (e) { return false; }
  }

  const api = { ITER, encrypt, decrypt, isEncrypted, pinRecord, verifyPin };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GNSCrypto = api;
})(typeof self !== 'undefined' ? self : globalThis);
