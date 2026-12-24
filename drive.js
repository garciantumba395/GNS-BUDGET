/* Client minimal de l'API Google Drive, limité au dossier caché de l'application (scope drive.appdata).
   L'application n'a accès qu'à ses propres fichiers, jamais au reste du Drive de l'utilisateur. */
(function (root) {
  'use strict';
  const NAME = 'gns-budget-sauvegarde.json';
  const API = 'https://www.googleapis.com';

  /* fetchFn : fonction compatible fetch ; getToken : renvoie le jeton d'accès ou lève 'unauthorized'. */
  function create({ fetchFn, getToken }) {
    async function req(url, opts) {
      const o = opts || {};
      const r = await fetchFn(url, { ...o, headers: { ...(o.headers || {}), Authorization: 'Bearer ' + getToken() } });
      if (r.status === 401) throw new Error('unauthorized');
      if (!r.ok) throw new Error('drive-' + r.status);
      return r;
    }

    async function find() {
      const q = encodeURIComponent("name='" + NAME + "' and trashed=false");
      const r = await req(API + '/drive/v3/files?spaces=appDataFolder&q=' + q
        + '&fields=' + encodeURIComponent('files(id,modifiedTime)') + '&orderBy=modifiedTime%20desc&pageSize=1');
      const j = await r.json();
      return (j.files && j.files[0]) || null;
    }

    async function upload(text) {
      const f = await find();
      if (f) {
        await req(API + '/upload/drive/v3/files/' + f.id + '?uploadType=media',
          { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: text });
        return f.id;
      }
      const b = 'gns' + Math.random().toString(36).slice(2);
      const body = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'
        + JSON.stringify({ name: NAME, parents: ['appDataFolder'] })
        + '\r\n--' + b + '\r\nContent-Type: application/json\r\n\r\n' + text + '\r\n--' + b + '--';
      const r = await req(API + '/upload/drive/v3/files?uploadType=multipart&fields=id',
        { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
      return (await r.json()).id;
    }

    async function download() {
      const f = await find();
      if (!f) return null;
      const r = await req(API + '/drive/v3/files/' + f.id + '?alt=media');
      return { text: await r.text(), modifiedTime: f.modifiedTime };
    }

    return { find, upload, download };
  }

  const api = { NAME, create };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GNSDrive = api;
})(typeof self !== 'undefined' ? self : globalThis);
