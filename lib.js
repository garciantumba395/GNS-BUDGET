/* Logique pure de GNS Budget : calculs, validation, migrations de données.
   Aucun accès au DOM ni au stockage, pour pouvoir être testée avec Node. */
(function (root) {
  'use strict';

  /* Version du format des données enregistrées.
     À chaque changement de format : incrémenter SCHEMA et ajouter la migration
     correspondante dans MIGRATIONS (clé = version de départ). */
  const SCHEMA = 2;
  const CURRENCIES = ['USD', 'CDF'];
  const KINDS = ['Banque', 'Mobile money', 'Espèces'];
  const TYPES = ['inc', 'exp', 'trf'];
  const DEFAULT_RATE = 2800;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  const defaultCfg = () => ({ cur: 'USD', rate: DEFAULT_RATE, budgets: {}, accounts: [] });
  const isCur = c => CURRENCIES.includes(c);
  const displayCur = cfg => (cfg && cfg.cur === 'CDF' ? 'CDF' : 'USD');
  const rateOf = cfg => (cfg && +cfg.rate > 0 ? +cfg.rate : DEFAULT_RATE);
  const round2 = n => Math.round(n * 100) / 100;

  /* Conversion USD <-> CDF ; rate = nombre de CDF pour 1 USD. */
  function conv(n, from, to, rate) {
    if (from === to) return n;
    const r = +rate > 0 ? +rate : DEFAULT_RATE;
    return from === 'USD' ? n * r : n / r;
  }

  function curOfAccount(cfg, id) {
    const a = ((cfg && cfg.accounts) || []).find(x => x.id === id);
    return a && isCur(a.cur) ? a.cur : displayCur(cfg);
  }

  /* Variation d'un compte due aux opérations, dans la devise du compte. */
  function flow(acc, txs) {
    let n = 0;
    for (const t of txs) {
      if (t.acc === acc.id) n += t.type === 'inc' ? t.amount : -t.amount;
      if (t.type === 'trf' && t.to === acc.id) n += t.amountTo != null ? t.amountTo : t.amount;
    }
    return n;
  }

  const balance = (acc, txs) => round2((+acc.balance || 0) + flow(acc, txs));

  /* Somme de montants d'opérations, convertie dans la devise d'affichage. */
  function sumConverted(txs, cfg) {
    const to = displayCur(cfg);
    return txs.reduce((s, t) => s + conv(t.amount, curOfAccount(cfg, t.acc), to, cfg.rate), 0);
  }

  function totalBalance(cfg, txs) {
    const to = displayCur(cfg);
    return (cfg.accounts || []).reduce((n, a) => n + conv(balance(a, txs), isCur(a.cur) ? a.cur : to, to, cfg.rate), 0);
  }

  function shiftMonth(m, d) {
    const [y, mo] = m.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1 + d, 1)).toISOString().slice(0, 7);
  }

  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* ---------- Validation ---------- */

  function sanitizeTx(t) {
    if (!t || typeof t !== 'object') return null;
    if (!TYPES.includes(t.type) || typeof t.id !== 'string' || !t.id) return null;
    const amount = +t.amount;
    if (!Number.isFinite(amount) || amount < 0) return null;
    if (typeof t.date !== 'string' || !DATE_RE.test(t.date)) return null;
    const o = {
      id: t.id, type: t.type, amount, date: t.date,
      acc: String(t.acc || ''),
      cat: String(t.cat || 'Autres').slice(0, 40),
      note: String(t.note || '').slice(0, 80),
    };
    if (t.type === 'trf') {
      if (t.to) o.to = String(t.to);
      if (t.amountTo != null && Number.isFinite(+t.amountTo)) o.amountTo = +t.amountTo;
    }
    return o;
  }

  function sanitizeTxList(list) {
    const seen = new Set();
    const out = [];
    for (const t of Array.isArray(list) ? list : []) {
      const s = sanitizeTx(t);
      if (s && !seen.has(s.id)) { seen.add(s.id); out.push(s); }
    }
    return out;
  }

  function sanitizeCfg(c) {
    c = c && typeof c === 'object' ? c : {};
    const cur = c.cur === 'CDF' ? 'CDF' : 'USD';
    const rate = Number.isFinite(+c.rate) && +c.rate > 0 ? +c.rate : DEFAULT_RATE;
    const budgets = {};
    for (const [k, v] of Object.entries(c.budgets && typeof c.budgets === 'object' ? c.budgets : {})) {
      if (Number.isFinite(+v) && +v >= 0) budgets[String(k).slice(0, 40)] = +v;
    }
    const seen = new Set();
    const accounts = [];
    for (const a of Array.isArray(c.accounts) ? c.accounts : []) {
      if (!a || typeof a.id !== 'string' || !a.id || seen.has(a.id)) continue;
      seen.add(a.id);
      accounts.push({
        id: a.id,
        kind: KINDS.includes(a.kind) ? a.kind : 'Espèces',
        provider: String(a.provider || '').slice(0, 40),
        name: String(a.name || a.provider || 'Compte').slice(0, 40),
        balance: Number.isFinite(+a.balance) ? +a.balance : 0,
        // Comptes créés avant la gestion des devises : ils gardent la devise d'affichage de l'époque.
        cur: isCur(a.cur) ? a.cur : cur,
      });
    }
    return { cur, rate, budgets, accounts };
  }

  /* ---------- Migrations ---------- */

  const MIGRATIONS = {
    // 1 -> 2 : première version versionnée ; nettoyage des données et devise figée sur chaque compte.
    1: d => ({ schema: 2, cfg: sanitizeCfg(d.cfg), tx: sanitizeTxList(d.tx) }),
  };

  /* Met n'importe quelles données (ancienne version ou sauvegarde) au format courant. */
  function migrate(data) {
    let d = data && typeof data === 'object' ? data : {};
    let v = Number.isInteger(d.schema) ? d.schema : 1;
    if (v > SCHEMA) throw new Error('schema-too-new');
    while (v < SCHEMA) {
      d = MIGRATIONS[v](d);
      v = d.schema;
    }
    return { schema: SCHEMA, cfg: sanitizeCfg(d.cfg), tx: sanitizeTxList(d.tx) };
  }

  /* ---------- Sauvegarde ---------- */

  function makeBackup(cfg, tx, now) {
    return { app: 'gns-budget', schema: SCHEMA, exported: (now || new Date()).toISOString(), cfg, tx };
  }

  /* Lit un fichier de sauvegarde (ancien ou récent) ; lève une erreur s'il est invalide. */
  function parseBackup(text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new Error('invalid'); }
    if (!d || typeof d !== 'object' || !Array.isArray(d.tx) || !d.cfg || typeof d.cfg !== 'object') throw new Error('invalid');
    return migrate(d);
  }

  const api = {
    SCHEMA, CURRENCIES, KINDS, DEFAULT_RATE,
    defaultCfg, displayCur, rateOf, conv, curOfAccount, flow, balance, sumConverted, totalBalance,
    shiftMonth, newId, sanitizeTx, sanitizeTxList, sanitizeCfg, migrate, makeBackup, parseBackup,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GNSLib = api;
})(typeof self !== 'undefined' ? self : globalThis);
