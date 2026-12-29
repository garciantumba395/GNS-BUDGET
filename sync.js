/* Synchronisation entre MES appareils, de pair à pair (WebRTC), sans serveur qui garde les données.
   Deux parties :
   1. Fusion à trois voies (pure, testable) : chaque appareil garde, pour chaque appareil appairé, l'état commun du dernier échange
      (« base »). Ce qui a changé de mon côté depuis la base, ce qui a changé de l'autre : on combine. Une opération absente d'un
      côté mais présente dans la base a été SUPPRIMÉE là-bas : pas de pierre tombale ni d'horodatage à gérer. Les deux appareils
      calculent le même résultat (même règle en cas de conflit), donc ils convergent.
   2. Liaison : l'appairage échange deux codes (QR ou texte) en personne, sans serveur ; les données passent ensuite par un canal
      WebRTC chiffré de bout en bout (DTLS) dont l'empreinte vient du QR lui-même. Aucune donnée budgétaire n'entre dans les codes. */
(function (root) {
  'use strict';

  /* ---------------------------------------------------------------- Fusion */

  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

  function h32(s) {   // FNV-1a 32 bits : empreinte courte d'une opération (détecte une modification, pas un adversaire)
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(36);
  }
  const txHash = t => h32(JSON.stringify([t.type, t.amount, t.date, t.acc, t.cat, t.note == null ? '' : t.note, t.to == null ? '' : t.to, t.amountTo == null ? '' : t.amountTo]));
  const hashMap = list => { const m = {}; for (const t of list) m[t.id] = txHash(t); return m; };

  /* Fusion d'éléments à identifiant (opérations, comptes, règles récurrentes). `hash` : empreinte d'un élément. */
  function mergeById(baseHashes, A, B, aWins, hash) {
    const ma = new Map(A.map(x => [x.id, x])), mb = new Map(B.map(x => [x.id, x]));
    const out = [];
    // Ordre identique sur les deux appareils : d'abord les éléments de celui qui gagne les conflits, puis les autres.
    const first = aWins ? ma : mb, second = aWins ? mb : ma;
    const ids = [...first.keys(), ...[...second.keys()].filter(k => !first.has(k))];
    for (const id of ids) {
      const a = ma.get(id), b = mb.get(id), bh = baseHashes[id];
      if (a && b) {
        const ha = hash(a), hb = hash(b);
        if (ha === hb) out.push(a);
        else {
          const ach = bh === undefined || ha !== bh, bch = bh === undefined || hb !== bh;
          out.push(ach && !bch ? a : bch && !ach ? b : aWins ? a : b);
        }
      } else if (a) { if (bh === undefined || hash(a) !== bh) out.push(a); }   // nouvelle ici, ou modifiée ici alors que supprimée là-bas : on garde
      else if (bh === undefined || hash(b) !== bh) out.push(b);
    }
    return out;
  }

  const hashJson = x => h32(JSON.stringify(x));
  const hashesOfJson = list => { const m = {}; for (const x of list || []) if (x && x.id != null) m[x.id] = hashJson(x); return m; };

  /* Fusion à trois voies d'une valeur de configuration. */
  function merge3(base, a, b, aWins, key) {
    if (same(a, b)) return a;
    if (same(a, base)) return b;
    if (same(b, base)) return a;
    if (key === 'debts') {   // par dette ; si les deux ont changé, les remboursements des deux côtés sont réunis (par identifiant)
      const wrap = (aa, bb) => {
        const out = mergeById(hashesOfJson(Array.isArray(base) ? base : []), Array.isArray(a) ? a : [], Array.isArray(b) ? b : [], aWins, hashJson);
        const ma = new Map((Array.isArray(a) ? a : []).map(x => [x.id, x])), mb = new Map((Array.isArray(b) ? b : []).map(x => [x.id, x])), bs = new Map((Array.isArray(base) ? base : []).map(x => [x.id, x]));
        return out.map(x => {
          const xa = ma.get(x.id), xb = mb.get(x.id);
          if (!xa || !xb || same(xa, xb)) return x;
          const bp = new Set(((bs.get(x.id) || {}).pays || []).map(p => p.id)), ids = new Set();
          const pays = [];
          for (const p of [...(xa.pays || []), ...(xb.pays || [])]) {
            if (ids.has(p.id)) continue; ids.add(p.id);
            const inA = (xa.pays || []).some(q => q.id === p.id), inB = (xb.pays || []).some(q => q.id === p.id);
            if (bp.has(p.id) && !(inA && inB)) continue;   // supprimé d'un côté depuis la dernière synchronisation
            pays.push(p);
          }
          return { ...x, pays };
        });
      };
      return wrap();
    }
    if (key === 'accounts' || key === 'recurring') {
      return mergeById(hashesOfJson(Array.isArray(base) ? base : []), Array.isArray(a) ? a : [], Array.isArray(b) ? b : [], aWins, hashJson);
    }
    if (key === 'customCats' && Array.isArray(a) && Array.isArray(b)) {
      const bs = new Set(Array.isArray(base) ? base : []), as = new Set(a), bb = new Set(b);
      const keep = n => (as.has(n) || !bs.has(n)) && (bb.has(n) || !bs.has(n));   // retirée d'un côté = retirée
      const out = [];
      for (const n of [...a, ...b]) if (keep(n) && !out.includes(n)) out.push(n);
      return out;
    }
    if (isObj(a) && isObj(b)) {
      const bs = isObj(base) ? base : {}, out = {};
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const v = merge3(bs[k], a[k], b[k], aWins, k);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    return aWins ? a : b;
  }
  const mergeCfg3 = (base, a, b, aWins) => merge3(base || {}, a, b, aWins, '');

  /* Qui gagne un conflit : à la première synchronisation, l'appareil le plus « rempli » (configuré, avec le plus de données) ;
     ensuite et à égalité, l'ordre des identifiants d'appareil. Les deux appareils appliquent la même règle. */
  function weight(info) { return (info.onboarded ? 1e9 : 0) + (info.accounts || 0) * 1000 + (info.tx || 0); }
  function chooseWinner(first, mine, theirs) {
    if (first) { const wm = weight(mine), wt = weight(theirs); if (wm !== wt) return wm > wt; }
    return String(mine.id) > String(theirs.id);
  }
  const infoOf = (dev, snap) => ({ id: dev.id, onboarded: !!(snap.cfg && snap.cfg.onboarded), accounts: ((snap.cfg && snap.cfg.accounts) || []).length, tx: snap.tx.length });

  /* Calcul de l'état commun. mine/theirs = {cfg, tx}. base = {tx: {id: hash}, cfg} ou null (première synchronisation). */
  function reconcile(base, mine, theirs, myDev, theirDev) {
    const first = !base;
    const aWins = chooseWinner(first, infoOf(myDev, mine), infoOf(theirDev, theirs));
    const b = base || { tx: {}, cfg: {} };
    const tx = mergeById(b.tx, mine.tx, theirs.tx, aWins, txHash);
    const cfg = mergeCfg3(b.cfg, mine.cfg, theirs.cfg, aWins);
    return { cfg, tx, aWins, first };
  }
  const makeBase = agreed => ({ tx: hashMap(agreed.tx), cfg: JSON.parse(JSON.stringify(agreed.cfg)) });

  /* Applique l'état commun à l'état ACTUEL (qui a pu bouger pendant l'échange) : seules les différences entre l'instantané
     de départ et l'état commun sont appliquées, le reste (ce qui vient d'être saisi) est conservé. */
  function applyAgreed(snapshot, fresh, agreed) {
    const base = { tx: hashMap(snapshot.tx), cfg: snapshot.cfg };
    return { cfg: mergeCfg3(base.cfg, fresh.cfg, agreed.cfg, false), tx: mergeById(base.tx, fresh.tx, agreed.tx, false, txHash) };
  }

  function diffStats(before, after) {
    const hb = hashMap(before.tx), ha = hashMap(after.tx);
    let added = 0, removed = 0, changed = 0;
    for (const id of Object.keys(ha)) { if (hb[id] === undefined) added++; else if (hb[id] !== ha[id]) changed++; }
    for (const id of Object.keys(hb)) if (ha[id] === undefined) removed++;
    return { added, removed, changed, cfg: !same(before.cfg, after.cfg) };
  }

  /* ---------------------------------------------------------------- Codes d'appairage */

  const PREFIX = 'GNS1.';
  const b64u = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const unb64u = str => { const s = atob(str.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)); };

  function parseSdp(sdp) {
    const grab = re => { const m = re.exec(sdp); return m ? m[1] : ''; };
    const c = [];
    for (const m of sdp.matchAll(/^a=candidate:(\S+) 1 udp (\d+) (\S+) (\d+) typ (host|srflx|prflx)\b/gim)) {
      if (/^fe80/i.test(m[3])) continue;   // adresse locale de lien : inutilisable depuis un autre appareil
      c.push([m[1], +m[2], m[3], +m[4], m[5]]);
    }
    return { u: grab(/^a=ice-ufrag:(\S+)/m), p: grab(/^a=ice-pwd:(\S+)/m), f: grab(/^a=fingerprint:sha-256 (\S+)/m).replace(/:/g, '').toLowerCase(), c };
  }
  function encodeCode(role, sdp) {
    const d = parseSdp(sdp);
    if (!d.u || !d.p || d.f.length !== 64 || !d.c.length) throw new Error('sdp');
    return PREFIX + b64u(new TextEncoder().encode(JSON.stringify({ r: role, ...d })));
  }
  function decodeCode(text) {
    const s = String(text || '').replace(/\s+/g, '');
    const i = s.indexOf(PREFIX);
    if (i < 0) throw new Error('format');
    let d;
    try { d = JSON.parse(new TextDecoder().decode(unb64u(s.slice(i + PREFIX.length)))); } catch (e) { throw new Error('format'); }
    const okStr = (v, re) => typeof v === 'string' && re.test(v);
    if (!d || (d.r !== 'o' && d.r !== 'a') || !okStr(d.u, /^[\w+/]{3,64}$/) || !okStr(d.p, /^[\w+/]{16,256}$/) || !okStr(d.f, /^[0-9a-f]{64}$/) || !Array.isArray(d.c) || !d.c.length || d.c.length > 20) throw new Error('format');
    for (const c of d.c) {
      if (!Array.isArray(c) || c.length !== 5 || !okStr(String(c[0]), /^\w{1,20}$/) || !Number.isInteger(c[1]) || !okStr(c[2], /^[\w.:-]{1,80}$/) || !Number.isInteger(c[3]) || c[3] < 1 || c[3] > 65535 || !['host', 'srflx', 'prflx'].includes(c[4])) throw new Error('format');
    }
    return d;
  }
  function buildSdp(d) {
    const fp = d.f.toUpperCase().replace(/(..)(?=.)/g, '$1:');
    const L = ['v=0', 'o=- 4611731400430051336 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
      'a=ice-ufrag:' + d.u, 'a=ice-pwd:' + d.p, 'a=fingerprint:sha-256 ' + fp, 'a=setup:' + (d.r === 'o' ? 'actpass' : 'active'), 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144'];
    for (const c of d.c) L.push('a=candidate:' + c[0] + ' 1 udp ' + c[1] + ' ' + c[2] + ' ' + c[3] + ' typ ' + c[4]);
    L.push('a=end-of-candidates');
    return L.join('\r\n') + '\r\n';
  }
  /* Code de contrôle à 4 chiffres, identique sur les deux appareils (dérivé des deux empreintes) : détecte un code remplacé en route. */
  async function checkCode(fpA, fpB) {
    const s = [fpA, fpB].sort().join('|');
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
    return String(((h[0] << 16) | (h[1] << 8) | h[2]) % 10000).padStart(4, '0');
  }

  /* ---------------------------------------------------------------- Liaison WebRTC */

  const STUN = [{ urls: 'stun:stun.l.google.com:19302' }];
  const waitGather = (pc, ms) => new Promise(res => {
    if (pc.iceGatheringState === 'complete') return res();
    const done = () => { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', on); res(); };
    const on = () => { if (pc.iceGatheringState === 'complete') done(); };
    const t = setTimeout(done, ms);
    pc.addEventListener('icegatheringstatechange', on);
  });
  const mkPc = stun => new RTCPeerConnection({ iceServers: stun ? STUN : [] });

  /* Les messages de l'autre appareil peuvent arriver avant que l'interface ait fini de se préparer : on les met de côté dès l'ouverture,
     puis attach(fn) les rejoue dans l'ordre avant de passer en direct. */
  function early(dc) {
    const buf = [];
    dc.onmessage = e => buf.push(e);
    return fn => { buf.splice(0).forEach(fn); dc.onmessage = fn; };
  }
  function wrapChannel(dc, pc, remoteFp, localFp, attach) {
    return { dc, pc, remoteFp, localFp, attach, close() { try { dc.close(); } catch (e) { /* déjà fermé */ } try { pc.close(); } catch (e) { /* déjà fermé */ } } };
  }
  const fpOf = sdp => parseSdp(sdp).f;
  const opened = (dc, ms) => new Promise((res, rej) => {
    if (dc.readyState === 'open') return res();
    const t = setTimeout(() => rej(new Error('timeout')), ms);
    dc.onopen = () => { clearTimeout(t); res(); };
    dc.onerror = () => { clearTimeout(t); rej(new Error('channel')); };
  });

  /* Appareil qui commence : renvoie le code à montrer et une fonction pour finir avec le code de l'autre. */
  async function startOffer(opts) {
    const pc = mkPc(opts && opts.stun);
    const dc = pc.createDataChannel('gns', { ordered: true });
    const attach = early(dc);
    await pc.setLocalDescription(await pc.createOffer());
    await waitGather(pc, 4000);
    const code = encodeCode('o', pc.localDescription.sdp);
    const localFp = fpOf(pc.localDescription.sdp);
    return {
      code,
      async finish(answerText) {
        const d = decodeCode(answerText);
        if (d.r !== 'a') throw new Error('role');
        await pc.setRemoteDescription({ type: 'answer', sdp: buildSdp(d) });
        await opened(dc, 30000);
        return wrapChannel(dc, pc, d.f, localFp, attach);
      },
      cancel() { try { pc.close(); } catch (e) { /* déjà fermé */ } },
    };
  }
  /* Appareil qui rejoint : reçoit le code de l'autre, renvoie sa réponse et une promesse du canal ouvert. */
  async function acceptOffer(offerText, opts) {
    const d = decodeCode(offerText);
    if (d.r !== 'o') throw new Error('role');
    const pc = mkPc(opts && opts.stun);
    const chan = new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout')), 120000);
      pc.ondatachannel = e => {
        const attach = early(e.channel), ok = () => { clearTimeout(t); res({ dc: e.channel, attach }); };
        e.channel.onopen = ok; if (e.channel.readyState === 'open') ok();
      };
    });
    chan.catch(() => { /* l'appelant observe la promesse ; évite un rejet non traité si on annule */ });
    await pc.setRemoteDescription({ type: 'offer', sdp: buildSdp(d) });
    await pc.setLocalDescription(await pc.createAnswer());
    await waitGather(pc, 4000);
    const code = encodeCode('a', pc.localDescription.sdp);
    const localFp = fpOf(pc.localDescription.sdp);
    return { code, ready: chan.then(c => wrapChannel(c.dc, pc, d.f, localFp, c.attach)), cancel() { try { pc.close(); } catch (e) { /* déjà fermé */ } } };
  }

  /* ---------------------------------------------------------------- Messages (découpés en morceaux) */

  const CHUNK = 12000, MAX_TOTAL = 60 * 1024 * 1024;
  function frames(obj) {
    const s = JSON.stringify(obj), n = Math.max(1, Math.ceil(s.length / CHUNK)), out = [];
    for (let i = 0; i < n; i++) out.push(JSON.stringify({ t: 'part', i, n, d: s.slice(i * CHUNK, (i + 1) * CHUNK) }));
    return out;
  }
  /* Reçoit des trames ; renvoie l'objet complet quand le dernier morceau arrive, sinon null. Refuse tout ce qui est incohérent. */
  function assembler() {
    let parts = [], n = 0, size = 0;
    return function push(raw) {
      let m;
      try { m = JSON.parse(raw); } catch (e) { throw new Error('format'); }
      if (!m || m.t !== 'part' || !Number.isInteger(m.i) || !Number.isInteger(m.n) || typeof m.d !== 'string' || m.n < 1 || m.n > 6000) throw new Error('format');
      if (m.i === 0) { parts = []; n = m.n; size = 0; }
      if (m.n !== n || m.i !== parts.length) throw new Error('format');
      size += m.d.length;
      if (size > MAX_TOTAL) throw new Error('trop-gros');
      parts.push(m.d);
      if (parts.length < n) return null;
      const s = parts.join(''); parts = []; n = 0; size = 0;
      try { return JSON.parse(s); } catch (e) { throw new Error('format'); }
    };
  }
  async function sendObj(dc, obj) {
    for (const f of frames(obj)) {
      while (dc.bufferedAmount > 1 << 20) await new Promise(r => setTimeout(r, 20));
      dc.send(f);
    }
  }

  const api = { h32, txHash, hashMap, mergeById, merge3, mergeCfg3, chooseWinner, infoOf, reconcile, makeBase, applyAgreed, diffStats,
    parseSdp, encodeCode, decodeCode, buildSdp, checkCode, startOffer, acceptOffer, frames, assembler, sendObj };
  root.GNSSync = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
