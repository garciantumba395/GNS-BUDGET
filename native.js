/* Pont natif Android (Capacitor). Inerte dans un navigateur : ne fait rien tant que window.Capacitor n'existe pas.
   Dans l'APK :
   - masque la sauvegarde Google Drive (Google bloque la connexion OAuth dans une WebView) ;
   - remplace le téléchargement « <a download> + blob » (inopérant en WebView) par : écriture dans le cache de
     l'application (@capacitor/filesystem) puis feuille de partage Android (@capacitor/share) ;
   - masque le bouton « Rapport (PDF) » (window.print() n'existe pas en WebView) ;
   - désactive le service worker (les fichiers sont déjà embarqués dans l'APK, une mise à jour de l'APK les remplace). */
(function (root) {
  'use strict';

  function isNative(w) {
    try { return !!(w && w.Capacitor && typeof w.Capacitor.isNativePlatform === 'function' && w.Capacitor.isNativePlatform()); }
    catch (e) { return false; }
  }

  function safeName(n) {
    const s = String(n || 'gns-budget.txt').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 120);
    return s || 'gns-budget.txt';
  }

  function blobToBase64(blob) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onerror = () => rej(r.error || new Error('lecture'));
      r.onload = () => { const s = String(r.result); res(s.slice(s.indexOf(',') + 1)); };
      r.readAsDataURL(blob);
    });
  }

  /* Écrit le fichier dans le cache puis ouvre la feuille de partage. */
  async function shareBlob(w, blob, name) {
    const P = w.Capacitor.Plugins || {};
    if (!P.Filesystem || !P.Share) throw new Error('plugins natifs absents');
    const file = safeName(name);
    const written = await P.Filesystem.writeFile({ path: file, data: await blobToBase64(blob), directory: 'CACHE' });
    await P.Share.share({ title: file, dialogTitle: file, files: [written.uri] });
  }

  function install(w) {
    if (!isNative(w)) return false;
    const d = w.document;

    // 1. Drive : config.js est chargé avant ce fichier ; sans identifiant client, la section reste masquée.
    if (w.GNS_CONFIG) w.GNS_CONFIG.googleClientId = '';
    const drive = d.getElementById('drive');
    if (drive) drive.hidden = true;

    // 2. PDF : window.print() ne fait rien en WebView.
    const css = d.createElement('style');
    css.textContent = '#expPdf,#expPdfOps,#expPdfSum{display:none!important}';
    d.head.appendChild(css);

    // 3. Téléchargements : on retient les blobs créés, puis on intercepte le clic sur <a download>.
    const blobs = new Map();
    const create = w.URL.createObjectURL.bind(w.URL);
    const revoke = w.URL.revokeObjectURL.bind(w.URL);
    w.URL.createObjectURL = function (b) { const u = create(b); if (b instanceof w.Blob) blobs.set(u, b); return u; };
    w.URL.revokeObjectURL = function (u) { setTimeout(() => blobs.delete(u), 5000); return revoke(u); };
    const origClick = w.HTMLAnchorElement.prototype.click;
    w.HTMLAnchorElement.prototype.click = function () {
      const href = this.href || '', name = this.getAttribute('download');
      if (name !== null && blobs.has(href)) {
        const blob = blobs.get(href);
        shareBlob(w, blob, name || this.download).catch(err => {
          // Annulation de la feuille de partage : pas une erreur. Sinon, on le dit à l'utilisateur.
          if (!/cancel/i.test(String(err && (err.message || err)))) {
            const s = d.getElementById('bstatus') || d.getElementById('expStatus');
            if (s) s.textContent = 'Export impossible : ' + (err && err.message || err);
          }
        });
        return;
      }
      return origClick.apply(this, arguments);
    };

    // 4. Service worker : inutile (et source de cache périmé) dans l'APK. On retire aussi un éventuel ancien.
    if (w.navigator && w.navigator.serviceWorker) {
      try {
        w.navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister())).catch(() => {});
        Object.defineProperty(w.navigator.serviceWorker, 'register', { value: () => Promise.resolve(undefined), configurable: true });
      } catch (e) { /* ignoré */ }
    }
    return true;
  }

  const api = { isNative, safeName, install };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && root.document) install(root);
})(typeof window !== 'undefined' ? window : null);
