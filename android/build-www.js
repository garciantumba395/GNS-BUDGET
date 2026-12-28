#!/usr/bin/env node
// Copie UNIQUEMENT les fichiers web de la racine du dépôt dans android/www (dossier web embarqué par Capacitor).
const fs = require('fs'), path = require('path');
const FILES = ['index.html', 'lib.js', 'catalog.js', 'i18n.js', 'rates.js', 'sms.js', 'qr.js', 'sync.js', 'jsqr.min.js', 'report.js', 'pdf.js', 'storage.js', 'crypto.js', 'drive.js', 'config.js', 'native.js',
  'confidentialite.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'logo-mark.png'];
function build(root, out) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const f of FILES) fs.copyFileSync(path.join(root, f), path.join(out, f));
  return FILES.slice();
}
if (require.main === module) {
  const root = path.resolve(__dirname, '..'), out = path.join(__dirname, 'www');
  console.log('www :', build(root, out).length, 'fichiers copiés vers', out);
}
module.exports = { build, FILES };
