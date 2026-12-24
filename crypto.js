/* Chiffrement des sauvegardes par phrase secrète : PBKDF2-SHA256 + AES-GCM (Web Crypto).
   La phrase secrète n'est jamais enregistrée ; sans elle, une sauvegarde chiffrée est illisible. */
(function (root) {
  'use strict';
  const C = root.crypto;
  const ITER = 600000;
  const ITER_MIN = 100000, ITER_MAX = 2000000;   // bornes acceptées à la lecture (évite un fichier piégé très lent)
  const enc = new TextEncoder(), dec = new TextDecoder();

  const b64 = u8 => { let s = ''; u8.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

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

  const api = { ITER, encrypt, decrypt, isEncrypted };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GNSCrypto = api;
})(typeof self !== 'undefined' ? self : globalThis);
