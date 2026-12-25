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

    /* Disposition des opérations : par MOIS, un enregistrement « txc:AAAA-MM » (tableau d'opérations) dans le magasin « meta ».
       Mesuré : écrire 50 000 enregistrements un à un coûte ~4 s sur un téléphone modeste, contre ~0,1 s pour une soixantaine de lots
       (la lecture passe de ~2 s à ~0,2 s). Pas de changement de version IndexedDB : un autre onglet resté sur l'ancienne version
       ne bloque donc pas l'ouverture. L'ancien magasin « tx » (une opération par enregistrement) n'est lu qu'une fois,
       pour migrer, puis vidé. */
    const CH = 'txc:', CH_RANGE = IDBKeyRange.bound(CH, CH + '\uffff');
    const monthKey = t => CH + String(t.date).slice(0, 7);
    const monthOfId = new Map();   // id d'opération -> clé de lot, pour retrouver le lot lors d'une suppression

    async function writeAll(d) {
      const t = db.transaction(['tx', 'meta'], 'readwrite');
      const meta = t.objectStore('meta');
      meta.delete(CH_RANGE);
      const groups = new Map();
      monthOfId.clear();
      for (const x of d.tx) {
        const k = monthKey(x);
        let g = groups.get(k);
        if (!g) groups.set(k, g = []);
        g.push(x); monthOfId.set(x.id, k);
      }
      for (const [k, g] of groups) meta.put(g, k);
      meta.put(d.cfg, 'cfg');
      meta.put(d.schema, 'schema');
      meta.put(1, 'chunked');
      t.objectStore('tx').clear();   // ancienne disposition, désormais inutile
      await txDone(t);
    }

    /* Lecture-modification-écriture d'un lot, dans une seule transaction. */
    function editChunk(key, fn) {
      return new Promise((res, rej) => {
        const x = db.transaction('meta', 'readwrite'), m = x.objectStore('meta');
        const r = m.get(key);
        r.onsuccess = () => {
          const arr = fn(Array.isArray(r.result) ? r.result : []);
          if (arr.length) m.put(arr, key); else m.delete(key);
        };
        x.oncomplete = () => res();
        x.onerror = () => rej(x.error);
        x.onabort = () => rej(x.error || new Error('abort'));
      });
    }

    async function readChunks() {
      const lots = await reqP(db.transaction('meta').objectStore('meta').getAll(CH_RANGE));
      const out = [];
      for (const lot of lots) if (Array.isArray(lot)) for (const x of lot) out.push(x);
      return out;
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
        const chunked = (await getMeta('chunked')) === 1;
        const stored = { schema, cfg: await getMeta('cfg'), tx: chunked ? await readChunks() : await reqP(db.transaction('tx').objectStore('tx').getAll()) };
        const d = L.migrate(stored); // lève 'schema-too-new' si les données viennent d'une version plus récente
        if (schema < L.SCHEMA || !chunked) await writeAll(d);   // met aussi à niveau la disposition des opérations
        else { monthOfId.clear(); for (const x of d.tx) monthOfId.set(x.id, monthKey(x)); }
        return d;
      },
      async put(t) {
        const k = monthKey(t), prev = monthOfId.get(t.id);
        if (prev && prev !== k) await editChunk(prev, a => a.filter(x => x.id !== t.id));
        await editChunk(k, a => { const i = a.findIndex(x => x.id === t.id); if (i < 0) a.push(t); else a[i] = t; return a; });
        monthOfId.set(t.id, k);
      },
      async del(id) {
        let k = monthOfId.get(id);
        if (k === undefined) {   // lot inconnu (ne devrait pas arriver) : recherche dans tous les lots
          const keys = await reqP(db.transaction('meta').objectStore('meta').getAllKeys(CH_RANGE));
          for (const key of keys) await editChunk(key, a => a.filter(x => x.id !== id));
        } else await editChunk(k, a => a.filter(x => x.id !== id));
        monthOfId.delete(id);
      },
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
