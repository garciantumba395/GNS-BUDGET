/* Stockage local de GNS Budget : IndexedDB, avec repli sur localStorage puis sur la mémoire.
   Les trois variantes offrent la même interface asynchrone :
   load(), read(), put(tx), del(id), saveCfg(cfg), replaceAll({cfg, tx}), transform(fn), getMeta(k), setMeta(k, v), onChange(cb).
   Plusieurs onglets partagent les mêmes données : les écritures unitaires (put, del) ne touchent qu'une ligne,
   saveCfg fusionne clé par clé avec ce qu'un autre onglet a écrit, transform lit, modifie et écrit dans UNE transaction,
   et chaque écriture prévient les autres onglets (BroadcastChannel, ou événement `storage` à défaut) qui relisent via read(). */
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

  const clone = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

  /* Synchronisation entre onglets : BroadcastChannel, avec repli sur l'événement `storage` de localStorage. */
  function makeSync(enabled) {
    const subs = new Set();
    let bc = null;
    const fire = () => subs.forEach(f => { try { f(); } catch (e) { /* un abonné défaillant ne bloque pas les autres */ } });
    if (enabled) {
      try {
        if (typeof BroadcastChannel !== 'undefined') { bc = new BroadcastChannel('gns-budget-sync'); bc.onmessage = fire; if (bc.unref) bc.unref(); }
      } catch (e) { bc = null; }
      if (!bc && typeof root.addEventListener === 'function') root.addEventListener('storage', e => { if (e.key === 'gns-sync') fire(); });
    }
    return {
      onChange(cb) { subs.add(cb); return () => subs.delete(cb); },
      notify() {
        if (!enabled) return;
        if (bc) { try { bc.postMessage(1); } catch (e) { /* canal fermé */ } return; }
        try { localStorage.setItem('gns-sync', Date.now() + ':' + Math.random()); } catch (e) { /* stockage bloqué */ }
      },
    };
  }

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
    const sync = makeSync(true);
    let base = null;   // dernière configuration lue ou écrite par cet onglet, pour fusionner (saveCfg)

    /* Disposition des opérations : par MOIS, un enregistrement « txc:AAAA-MM » (tableau d'opérations) dans le magasin « meta ».
       Mesuré : écrire 50 000 enregistrements un à un coûte ~4 s sur un téléphone modeste, contre ~0,1 s pour une soixantaine de lots
       (lecture : ~2 s contre ~0,2 s). Pas de changement de version IndexedDB. L'ancien magasin « tx » (une opération par
       enregistrement) n'est lu qu'une fois, pour migrer, puis vidé. */
    const CH = 'txc:', CH_RANGE = IDBKeyRange.bound(CH, CH + '\uffff');
    const monthKey = t => CH + String(t.date).slice(0, 7);
    const monthOfId = new Map();   // id d'opération -> clé de lot : retrouve le lot d'une opération sans tout lire
    const indexIds = list => { monthOfId.clear(); for (const x of list) monthOfId.set(x.id, monthKey(x)); };
    const flatten = lots => { const out = []; for (const lot of lots) if (Array.isArray(lot)) for (const x of lot) out.push(x); return out; };
    const putChunks = (meta, list) => {
      meta.delete(CH_RANGE);
      const groups = new Map();
      for (const x of list) { const k = monthKey(x); let g = groups.get(k); if (!g) groups.set(k, g = []); g.push(x); }
      for (const [k, g] of groups) meta.put(g, k);
    };

    function putAll(t, d, extra) {
      const meta = t.objectStore('meta');
      putChunks(meta, d.tx);
      meta.put(d.cfg, 'cfg');
      meta.put(d.schema, 'schema');
      meta.put(1, 'chunked');
      for (const [k, v] of Object.entries(extra || {})) meta.put(v, k);
      t.objectStore('tx').clear();   // ancienne disposition, désormais inutile
    }
    async function writeAll(d, extra) {
      const t = db.transaction(['tx', 'meta'], 'readwrite');
      putAll(t, d, extra);
      await txDone(t);
      base = clone(d.cfg);
      indexIds(d.tx);
    }
    async function readRaw() {
      const schema = await getMeta('schema');
      if (schema == null) return null;
      const chunked = (await getMeta('chunked')) === 1;
      const tx = chunked ? flatten(await reqP(db.transaction('meta').objectStore('meta').getAll(CH_RANGE))) : await reqP(db.transaction('tx').objectStore('tx').getAll());
      return { schema, cfg: await getMeta('cfg'), tx, chunked };
    }

    return {
      mode: 'indexeddb',
      async load() {
        const stored = await readRaw();
        // Première ouverture : reprise des données de l'ancienne version, une seule fois.
        const raw = stored || legacy() || {};
        const d = L.migrate(raw); // lève 'schema-too-new' si les données viennent d'une version plus récente
        let extra = {};
        if (d.dropped.length) {
          // Lignes écartées : l'ancien jeu brut est conservé avant toute écriture, et les lignes sont gardées pour téléchargement.
          const prev = await getMeta('dropped');
          extra = { legacyBackup: { at: new Date().toISOString(), schema: raw.schema === undefined ? 1 : raw.schema, cfg: raw.cfg, tx: raw.tx }, dropped: [...(Array.isArray(prev) ? prev : []), ...d.dropped] };
        }
        if (!stored || stored.schema < L.SCHEMA || !stored.chunked || d.dropped.length) await writeAll(d, extra);   // met aussi à niveau la disposition
        else { base = clone(d.cfg); indexIds(d.tx); }
        return d;
      },
      /* Lecture seule (aucune écriture) : état actuel du stockage, pour se resynchroniser avec les autres onglets. */
      async read() {
        const stored = await readRaw();
        const d = L.migrate(stored || { cfg: base || {}, tx: [] });
        base = clone(d.cfg);
        indexIds(d.tx);
        return d;
      },
      /* Une opération = lecture-modification-écriture d'un ou deux lots (un seul si le mois ne change pas), dans UNE transaction. */
      async put(t) {
        const k = monthKey(t), hint = monthOfId.get(t.id);
        const x = db.transaction('meta', 'readwrite'), m = x.objectStore('meta');
        const upsert = () => {
          const r = m.get(k);
          r.onsuccess = () => {
            const a = Array.isArray(r.result) ? r.result.slice() : [];
            const i = a.findIndex(y => y.id === t.id);
            if (i < 0) a.push(t); else a[i] = t;
            m.put(a, k);
          };
        };
        const purgeOthers = () => {   // information périmée (un autre onglet a déplacé l'opération) : on retire toute autre copie
          const r = m.openCursor(CH_RANGE);
          r.onsuccess = () => {
            const c = r.result; if (!c) return;
            if (c.key !== k && Array.isArray(c.value) && c.value.some(y => y.id === t.id)) {
              const b = c.value.filter(y => y.id !== t.id);
              if (b.length) c.update(b); else c.delete();
            }
            c.continue();
          };
        };
        if (hint) {
          const r = m.get(hint);
          r.onsuccess = () => {
            const here = Array.isArray(r.result) && r.result.some(y => y.id === t.id);
            if (here && hint !== k) {   // l'opération change de mois : on la retire de l'ancien lot
              const a = r.result.filter(y => y.id !== t.id);
              if (a.length) m.put(a, hint); else m.delete(hint);
            } else if (!here) purgeOthers();
            upsert();
          };
        } else upsert();
        await txDone(x);
        monthOfId.set(t.id, k);
        sync.notify();
      },
      async del(id) {
        const hint = monthOfId.get(id);
        const x = db.transaction('meta', 'readwrite'), m = x.objectStore('meta');
        const drop = (a, key) => { const b = a.filter(y => y.id !== id); if (b.length) m.put(b, key); else m.delete(key); };
        const scan = () => {   // lot inconnu ou périmé (autre onglet) : recherche dans tous les lots
          const r = m.openCursor(CH_RANGE);
          r.onsuccess = () => { const c = r.result; if (!c) return; if (Array.isArray(c.value) && c.value.some(y => y.id === id)) drop(c.value, c.key); c.continue(); };
        };
        if (hint) {
          const r = m.get(hint);
          r.onsuccess = () => { if (Array.isArray(r.result) && r.result.some(y => y.id === id)) drop(r.result, hint); else scan(); };
        } else scan();
        await txDone(x);
        monthOfId.delete(id);
        sync.notify();
      },
      /* Fusionne avec la configuration enregistrée (clé par clé) dans une seule transaction ; renvoie le résultat. */
      async saveCfg(cfg) {
        const x = db.transaction('meta', 'readwrite'), m = x.objectStore('meta');
        const stored = await reqP(m.get('cfg'));
        const merged = stored == null || base == null ? cfg : L.mergeCfg(base, stored, cfg);
        m.put(merged, 'cfg');
        await txDone(x);
        base = clone(merged);
        sync.notify();
        return merged;
      },
      async replaceAll(d) { await writeAll({ schema: L.SCHEMA, cfg: d.cfg, tx: d.tx }); sync.notify(); },
      /* Lit les données actuelles, applique fn({cfg, tx}) -> {cfg, tx} (synchrone) et écrit, le tout dans UNE transaction :
         aucune écriture d'un autre onglet ne peut s'intercaler, rien n'est écrasé par un état périmé. */
      async transform(fn) {
        const t = db.transaction(['tx', 'meta'], 'readwrite');
        try {
          const meta = t.objectStore('meta');
          const [cfg, chunked] = await Promise.all([reqP(meta.get('cfg')), reqP(meta.get('chunked'))]);
          const tx = chunked === 1 ? flatten(await reqP(meta.getAll(CH_RANGE))) : await reqP(t.objectStore('tx').getAll());
          const cur = L.migrate({ schema: L.SCHEMA, cfg, tx });
          const out = fn({ cfg: cur.cfg, tx: cur.tx });
          putAll(t, { schema: L.SCHEMA, cfg: out.cfg, tx: out.tx });
          await txDone(t);
          base = clone(out.cfg);
          indexIds(out.tx);
          sync.notify();
          return out;
        } catch (e) { try { t.abort(); } catch (e2) { /* déjà terminée */ } throw e; }
      },
      onChange: sync.onChange,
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
    let base = null;
    const sync = makeSync(ok);
    const flush = () => { if (ok) localStorage.setItem(KEY, JSON.stringify(data)); };
    /* Relit le stockage avant chaque écriture : un autre onglet a pu le modifier depuis notre dernière lecture. */
    const pull = () => {
      if (!ok) return;
      let raw = null;
      try { raw = JSON.parse(localStorage.getItem(KEY)); } catch (e) { raw = null; }
      if (raw && typeof raw === 'object' && Array.isArray(raw.tx)) data = { schema: raw.schema, cfg: raw.cfg, tx: raw.tx, meta: raw.meta || {} };
    };
    const done = () => { flush(); sync.notify(); };
    return {
      mode: ok ? 'localstorage' : 'memory',
      async load() {
        let raw = null;
        if (ok) { try { raw = JSON.parse(localStorage.getItem(KEY)); } catch (e) { raw = null; } }
        const src = raw || legacy() || {};
        const d = L.migrate(src);
        const meta = (raw && raw.meta) || {};
        if (d.dropped.length) {
          meta.legacyBackup = { at: new Date().toISOString(), schema: src.schema === undefined ? 1 : src.schema, cfg: src.cfg, tx: src.tx };
          meta.dropped = [...(Array.isArray(meta.dropped) ? meta.dropped : []), ...d.dropped];
        }
        data = { ...d, meta };
        base = clone(d.cfg);
        flush();
        return d;
      },
      async read() { pull(); const d = L.migrate({ schema: L.SCHEMA, cfg: data.cfg, tx: data.tx }); base = clone(d.cfg); return d; },
      async put(t) { pull(); const i = data.tx.findIndex(x => x.id === t.id); if (i < 0) data.tx.push(t); else data.tx[i] = t; done(); },
      async del(id) { pull(); data.tx = data.tx.filter(x => x.id !== id); done(); },
      async saveCfg(cfg) {
        pull();
        const merged = base == null || data.cfg == null ? cfg : L.mergeCfg(base, data.cfg, cfg);
        data.cfg = clone(merged); base = clone(merged); done();
        return merged;
      },
      async replaceAll(d) { pull(); data = { schema: L.SCHEMA, cfg: d.cfg, tx: d.tx, meta: data.meta }; base = clone(d.cfg); done(); },
      async transform(fn) {
        pull();
        const cur = L.migrate({ schema: L.SCHEMA, cfg: data.cfg, tx: data.tx });
        const out = fn({ cfg: cur.cfg, tx: cur.tx });
        data = { schema: L.SCHEMA, cfg: out.cfg, tx: out.tx, meta: data.meta }; base = clone(out.cfg); done();
        return out;
      },
      onChange: sync.onChange,
      async getMeta(k) { pull(); return data.meta[k]; },
      async setMeta(k, v) { pull(); data.meta[k] = v; done(); },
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
