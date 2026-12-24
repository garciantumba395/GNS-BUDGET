const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../drive.js');

/* Faux Drive en mémoire : enregistre les appels pour vérifier URL, méthode et en-têtes. */
function fake({ existing } = {}) {
  const calls = []; let file = existing || null;
  const fetchFn = async (url, o = {}) => {
    calls.push({ url, method: o.method || 'GET', headers: o.headers || {}, body: o.body });
    const json = (x, status = 200) => ({ ok: status < 300, status, json: async () => x, text: async () => (typeof x === 'string' ? x : JSON.stringify(x)) });
    if (o.headers.Authorization !== 'Bearer tok') return json({}, 401);
    if (url.includes('uploadType=multipart')) { file = o.body.split('\r\n\r\n')[2].split('\r\n--')[0]; return json({ id: 'f1' }); }
    if (url.includes('uploadType=media')) { file = o.body; return json({ id: 'f1' }); }
    if (url.includes('alt=media')) return json(file);
    if (url.includes('/drive/v3/files?')) return json({ files: file ? [{ id: 'f1', modifiedTime: '2026-12-24T10:00:00Z' }] : [] });
    return json({}, 404);
  };
  return { fetchFn, calls, get file() { return file; } };
}
const mk = (f, tok = 'tok') => D.create({ fetchFn: f.fetchFn, getToken: () => { if (!tok) throw new Error('unauthorized'); return tok; } });

test('première sauvegarde : création dans le dossier caché de l\'application', async () => {
  const f = fake(); await mk(f).upload('{"x":1}');
  const post = f.calls.find(c => c.method === 'POST');
  assert.match(post.url, /uploadType=multipart/);
  assert.match(post.headers['Content-Type'], /^multipart\/related; boundary=/);
  assert.match(post.body, /"parents":\["appDataFolder"\]/);
  assert.equal(f.file, '{"x":1}');
});

test('recherche limitée à appDataFolder', async () => {
  const f = fake(); await mk(f).find();
  assert.match(f.calls[0].url, /spaces=appDataFolder/);
});

test('sauvegarde suivante : mise à jour du fichier existant, sans doublon', async () => {
  const f = fake({ existing: 'ancien' }); await mk(f).upload('nouveau');
  assert.ok(!f.calls.some(c => c.method === 'POST'));
  assert.ok(f.calls.some(c => c.method === 'PATCH' && /files\/f1\?uploadType=media/.test(c.url)));
  assert.equal(f.file, 'nouveau');
});

test('téléchargement : renvoie le contenu et la date, ou null s\'il n\'y a rien', async () => {
  const r = await mk(fake({ existing: 'contenu' })).download();
  assert.equal(r.text, 'contenu'); assert.equal(r.modifiedTime, '2026-12-24T10:00:00Z');
  assert.equal(await mk(fake()).download(), null);
});

test('jeton refusé (401) ou absent : erreur unauthorized', async () => {
  await assert.rejects(mk(fake(), 'autre').find(), /unauthorized/);
  await assert.rejects(mk(fake(), null).find(), /unauthorized/);
});

test('autre erreur HTTP : drive-<code>', async () => {
  const d = D.create({ fetchFn: async () => ({ ok: false, status: 403 }), getToken: () => 't' });
  await assert.rejects(d.find(), /drive-403/);
});
