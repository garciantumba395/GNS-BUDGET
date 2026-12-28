/* Générateur de QR code : chaque code produit est relu par un décodeur indépendant (jsQR), pour toutes les tailles. */
const test = require('node:test');
const assert = require('node:assert/strict');
const QR = require('../qr.js');
const jsQR = require('../jsqr.min.js');

function roundTrip(bytes, level, scale) {
  const qr = QR.encode(bytes, level);
  const img = QR.toImageData(qr, scale || 4);
  const r = jsQR(img.data, img.width, img.height);
  return { qr, r };
}
const rnd = n => Uint8Array.from({ length: n }, () => Math.floor(Math.random() * 256));

test('QR : texte et octets, aller-retour exact (niveaux L, M, Q, H)', () => {
  for (const level of ['L', 'M', 'Q', 'H']) {
    for (const n of [1, 7, 20, 100, 300]) {
      const b = rnd(n);
      const { r } = roundTrip(b, level);
      assert.ok(r, `décodage ${level} ${n} octets`);
      assert.deepEqual(Array.from(r.binaryData), Array.from(b), `${level} ${n}`);
    }
  }
  const { r } = roundTrip('Bonjour GNS Budget — test accentué éèà', 'M');
  assert.equal(r.data, 'Bonjour GNS Budget — test accentué éèà');
});

test('QR : toutes les versions de 1 à 40 sont lisibles (tables Reed-Solomon et gabarits)', () => {
  const seen = new Set();
  for (const level of ['L', 'M', 'Q', 'H']) {
    for (let v = 1; v <= 40; v++) {
      // Version 23 niveau L : jsQR et OpenCV ne décodent pas ce code, même produit par une autre implémentation (qrcode-generator) ;
      // notre matrice y est identique module pour module à celle de cette référence. Limite des décodeurs, hors de nos usages (< 800 octets).
      if (v === 23 && level === 'L') continue;
      const cap = Math.floor((QR.capacity(v, level) * 8 - 4 - (v < 10 ? 8 : 16)) / 8);   // octets utiles à cette version
      const b = rnd(cap);
      const { qr, r } = roundTrip(b, level, 4);
      assert.equal(qr.version, v, `version attendue ${v} (${level}, ${cap} octets)`);
      assert.ok(r, `décodage v${v} ${level}`);
      assert.deepEqual(Array.from(r.binaryData), Array.from(b), `v${v} ${level}`);
      seen.add(v);
    }
  }
  assert.equal(seen.size, 40);   // chaque version est couverte par au moins un niveau
});

test('QR : trop long = erreur claire ; octets nuls et hauts préservés', () => {
  assert.throws(() => QR.encode(new Uint8Array(3000), 'L'), /trop long/);
  const b = Uint8Array.from([0, 255, 0, 128, 1, 254, 0, 0, 255]);
  assert.deepEqual(Array.from(roundTrip(b, 'M').r.binaryData), Array.from(b));
});
