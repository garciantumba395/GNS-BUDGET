/* Stockage local de GNS Budget : IndexedDB, avec repli sur localStorage puis sur la mémoire.
   Les trois variantes offrent la même interface asynchrone :
   load(), put(tx), del(id), saveCfg(cfg), replaceAll({cfg, tx}), getMeta(k), setMeta(k, v). */
(function (root) {
  'use strict';
  const L = root.GNSLib;
  const DB_NAME = 'gns-budget';

  const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const txDone = t => new Promise((res, rej) => {
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('abort'));
  });

  /* Données de la version précédente (avant IndexedDB), conservées telles quelles dans localStorage. */
  function legacy() {
    try {
      const tx = JSON.parse(localStorage.getItem('bud-tx'));
      const cfg = JSON.parse(localStorage.getItem('bud-cfg'));
      return tx || cfg ? { schema: 1, cfg: cfg || {}, tx: Array.isArray(tx) ? tx : [] } : null;
    } catch (e) { return null; }
  }

  async function openIDB() {
    if (!root.indexedDB) throw new Error('no-idb');
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('tx', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('blocked'));
    });
    const getMeta = k => reqP(db.transaction('meta').objectStore('meta').get(k));

    async function writeAll(d) {
      const t = db.transaction(['tx', 'meta'], 'readwrite');
      const txs = t.objectStore('tx'), meta = t.objectStore('meta');
      txs.clear();
      d.tx.forEach(x => txs.put(x));
      meta.put(d.cfg, 'cfg');
      meta.put(d.schema, 'schema');
      await txDone(t);
    }

    return {
      mode: 'indexeddb',
      async load() {
        const schema = await getMeta('schema');
        if (schema == null) {
          // Première ouverture : reprise des données de l'ancienne version, une seule fois.
          const d = L.migrate(legacy() || {});
          await writeAll(d);
          return d;
        }
        const stored = { schema, cfg: await getMeta('cfg'), tx: await reqP(db.transaction('tx').objectStore('tx').getAll()) };
        const d = L.migrate(stored); // lève 'schema-too-new' si les données viennent d'une version plus récente
        if (schema < L.SCHEMA) await writeAll(d);
        return d;
      },
      async put(t) { const x = db.transaction('tx', 'readwrite'); x.objectStore('tx').put(t); await txDone(x); },
      async del(id) { const x = db.transaction('tx', 'readwrite'); x.objectStore('tx').delete(id); await txDone(x); },
      async saveCfg(cfg) { const x = db.transaction('meta', 'readwrite'); x.objectStore('meta').put(cfg, 'cfg'); await txDone(x); },
      replaceAll: d => writeAll({ schema: L.SCHEMA, cfg: d.cfg, tx: d.tx }),
      getMeta,
      async setMeta(k, v) { const x = db.transaction('meta', 'readwrite'); x.objectStore('meta').put(v, k); await txDone(x); },
    };
  }

  /* Repli : tout dans une clé localStorage (ou en mémoire si le navigateur le bloque). */
  function openLS(forceMemory) {
    const KEY = 'gns-data';
    let ok = !forceMemory;
    if (ok) try { localStorage.setItem('gns-test', '1'); localStorage.removeItem('gns-test'); } catch (e) { ok = false; }
    let data = { schema: L.SCHEMA, cfg: L.defaultCfg(), tx: [], meta: {} };
    const flush = () => { if (ok) localStorage.setItem(KEY, JSON.stringify(data)); };
    return {
      mode: ok ? 'localstorage' : 'memory',
      async load() {
        let raw = null;
        if (ok) { try { raw = JSON.parse(localStorage.getItem(KEY)); } catch (e) { raw = null; } }
        const d = L.migrate(raw || legacy() || {});
        data = { ...d, meta: (raw && raw.meta) || {} };
        flush();
        return d;
      },
      async put(t) { const i = data.tx.findIndex(x => x.id === t.id); if (i < 0) data.tx.push(t); else data.tx[i] = t; flush(); },
      async del(id) { data.tx = data.tx.filter(x => x.id !== id); flush(); },
      async saveCfg(cfg) { data.cfg = cfg; flush(); },
      async replaceAll(d) { data = { schema: L.SCHEMA, cfg: d.cfg, tx: d.tx, meta: data.meta }; flush(); },
      async getMeta(k) { return data.meta[k]; },
      async setMeta(k, v) { data.meta[k] = v; flush(); },
    };
  }

  async function open() {
    try { return await openIDB(); } catch (e) { return openLS(); }
  }

  /* Demande au navigateur de ne pas effacer les données en cas de manque d'espace. */
  async function persistence() {
    try {
      if (!navigator.storage || !navigator.storage.persist) return 'unsupported';
      return (await navigator.storage.persisted()) || (await navigator.storage.persist());
    } catch (e) { return false; }
  }

  root.GNSStorage = { open, persistence, memory: () => openLS(true) };
})(typeof self !== 'undefined' ? self : globalThis);
