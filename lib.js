/* Logique pure de GNS Budget : calculs, validation, migrations de données.
   Aucun accès au DOM ni au stockage, pour pouvoir être testée avec Node. */
(function (root) {
  'use strict';

  /* Version du format des données enregistrées.
     À chaque changement de format : incrémenter SCHEMA et ajouter la migration
     correspondante dans MIGRATIONS (clé = version de départ). */
  const SCHEMA = 3;
  const CURRENCIES = ['USD', 'EUR', 'CDF', 'XAF'];
  const KINDS = ['bank', 'mobile', 'cash', 'other'];
  const TYPES = ['inc', 'exp', 'trf'];
  const LANGS = ['fr', 'en'];
  const EXP_CATS = ['housing', 'food', 'transport', 'health', 'leisure', 'subscriptions', 'education', 'other'];
  const INC_CATS = ['salary', 'activity', 'otherIncome'];
  const XAF_PER_EUR = 655.957;   // parité fixe du franc CFA (CEMAC) avec l'euro
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  const defaultCfg = () => ({ cur: 'USD', rates: {}, budgets: {}, accounts: [], country: '', lang: '', profile: { name: '', birth: '' }, onboarded: false, customCats: [] });
  const isCur = c => CURRENCIES.includes(c);
  const displayCur = cfg => (cfg && isCur(cfg.cur) ? cfg.cur : 'USD');
  const round2 = n => Math.round(n * 100) / 100;
  const pos = x => Number.isFinite(+x) && +x > 0;

  /* Nombre d'unités de la devise pour 1 USD ; NaN si le taux n'est pas connu.
     Le franc CFA se déduit de l'euro (et inversement) grâce à la parité fixe. */
  function unitsPerUsd(cur, rates) {
    if (cur === 'USD') return 1;
    const r = rates || {};
    if (pos(r[cur])) return +r[cur];
    if (cur === 'XAF' && pos(r.EUR)) return +r.EUR * XAF_PER_EUR;
    if (cur === 'EUR' && pos(r.XAF)) return +r.XAF / XAF_PER_EUR;
    return NaN;
  }

  /* Conversion entre deux devises via le dollar. NaN si un taux manque (sauf pour un montant nul). */
  function conv(n, from, to, rates) {
    if (from === to || n === 0) return n;
    return (n / unitsPerUsd(from, rates)) * unitsPerUsd(to, rates);
  }

  /* Devises (autres que celle d'affichage) pour lesquelles un taux manque, parmi celles des comptes. */
  function missingRates(cfg) {
    const to = displayCur(cfg), out = new Set();
    for (const a of cfg.accounts || []) {
      if (a.cur !== to && Number.isNaN(unitsPerUsd(a.cur, cfg.rates))) out.add(a.cur);
    }
    if (out.size && Number.isNaN(unitsPerUsd(to, cfg.rates))) out.add(to);
    return [...out];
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

  /* Somme de montants d'opérations, convertie dans la devise d'affichage (NaN si un taux manque). */
  function sumConverted(txs, cfg) {
    const to = displayCur(cfg);
    return txs.reduce((s, t) => s + conv(t.amount, curOfAccount(cfg, t.acc), to, cfg.rates), 0);
  }

  function totalBalance(cfg, txs) {
    const to = displayCur(cfg);
    return (cfg.accounts || []).reduce((n, a) => n + conv(balance(a, txs), isCur(a.cur) ? a.cur : to, to, cfg.rates), 0);
  }

  /* Soldes cumulés dans la devise propre à chaque compte (aucun taux de change nécessaire). */
  function currencyTotals(cfg, txs) {
    const out = {};
    for (const a of cfg.accounts || []) out[a.cur] = round2((out[a.cur] || 0) + balance(a, txs));
    return out;
  }

  /* Soldes cumulés par type de compte (banque, mobile money, espèces, autre source), dans la devise d'affichage. */
  function balanceByKind(cfg, txs) {
    const to = displayCur(cfg), sums = new Map();
    let missing = 0;
    for (const a of cfg.accounts || []) {
      const v = conv(balance(a, txs), isCur(a.cur) ? a.cur : to, to, cfg.rates);
      if (!Number.isFinite(v)) { missing++; continue; }
      sums.set(a.kind, (sums.get(a.kind) || 0) + v);
    }
    const total = [...sums.values()].reduce((x, y) => x + y, 0);
    const rows = KINDS.filter(k => sums.has(k)).map(k => ({ kind: k, amount: round2(sums.get(k)), pct: total > 0 ? sums.get(k) / total : 0 }));
    return { rows, total: round2(total), missing };
  }

  function shiftMonth(m, d) {
    const [y, mo] = m.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1 + d, 1)).toISOString().slice(0, 7);
  }

  /* ---------- Analyse des dépenses (tableau de bord et exports) ---------- */

  /* Les n mois qui se terminent à `end` (AAAA-MM), du plus ancien au plus récent. */
  const monthsBack = (end, n) => Array.from({ length: n }, (_, i) => shiftMonth(end, i - n + 1));

  /* Dépenses des mois donnés, regroupées par catégorie (by 'cat') ou par compte (by 'acc'),
     converties dans la devise d'affichage. Les dépenses sans taux de change sont comptées à part (missing). */
  function breakdown(txs, cfg, months, by) {
    const set = new Set(months), to = displayCur(cfg), sums = new Map();
    let missing = 0;
    for (const t of txs) {
      if (t.type !== 'exp' || !set.has(t.date.slice(0, 7))) continue;
      const v = conv(t.amount, curOfAccount(cfg, t.acc), to, cfg.rates);
      if (!Number.isFinite(v)) { missing++; continue; }
      const k = by === 'acc' ? t.acc : t.cat;
      sums.set(k, (sums.get(k) || 0) + v);
    }
    const total = [...sums.values()].reduce((a, b) => a + b, 0);
    const rows = [...sums].map(([key, a]) => ({ key, amount: round2(a), pct: total ? a / total : 0 }))
      .sort((a, b) => b.amount - a.amount || String(a.key).localeCompare(String(b.key)));
    return { rows, total: round2(total), missing };
  }

  /* Cellule CSV : guillemets doublés, et neutralisation des textes que Excel/Sheets exécuteraient comme formule. */
  function csvCell(v) {
    let s = v == null ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const toCsv = rows => rows.map(r => r.map(csvCell).join(',')).join('\r\n');

  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* ---------- Validation (format courant) ---------- */

  function sanitizeTx(t) {
    if (!t || typeof t !== 'object') return null;
    if (!TYPES.includes(t.type) || typeof t.id !== 'string' || !t.id) return null;
    const amount = +t.amount;
    if (!Number.isFinite(amount) || amount < 0) return null;
    if (typeof t.date !== 'string' || !DATE_RE.test(t.date)) return null;
    const o = {
      id: t.id, type: t.type, amount, date: t.date,
      acc: String(t.acc || ''),
      cat: String(t.cat || 'other').slice(0, 40),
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

  /* Nom de catégorie saisi par l'utilisateur : espaces normalisés, 40 caractères au plus. */
  const normCat = n => String(n == null ? '' : n).replace(/\s+/g, ' ').trim().slice(0, 40);

  function sanitizeCfg(c) {
    c = c && typeof c === 'object' ? c : {};
    const cur = isCur(c.cur) ? c.cur : 'USD';
    const rates = {};
    for (const k of CURRENCIES) if (k !== 'USD' && c.rates && pos(c.rates[k])) rates[k] = +c.rates[k];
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
        kind: KINDS.includes(a.kind) ? a.kind : 'cash',
        provider: String(a.provider || '').slice(0, 40),
        name: String(a.name || a.provider || '').slice(0, 40),
        balance: Number.isFinite(+a.balance) ? +a.balance : 0,
        cur: isCur(a.cur) ? a.cur : cur,
      });
    }
    const p = c.profile && typeof c.profile === 'object' ? c.profile : {};
    const today = new Date().toISOString().slice(0, 10);
    const birth = typeof p.birth === 'string' && DATE_RE.test(p.birth) && p.birth >= '1900-01-01' && p.birth <= today ? p.birth : '';
    const custom = [];
    for (const n of Array.isArray(c.customCats) ? c.customCats : []) {
      const name = normCat(n);
      if (name && ![...EXP_CATS, ...INC_CATS, 'transfer'].includes(name.toLowerCase()) && !custom.some(x => x.toLowerCase() === name.toLowerCase())) custom.push(name);
      if (custom.length >= 60) break;
    }
    return {
      cur, rates, budgets, accounts,
      country: typeof c.country === 'string' && /^[A-Z]{2}$/.test(c.country) ? c.country : '',
      lang: LANGS.includes(c.lang) ? c.lang : '',
      profile: { name: String(p.name || '').replace(/\s+/g, ' ').trim().slice(0, 60), birth },
      onboarded: c.onboarded === true,
      customCats: custom,
    };
  }

  /* ---------- Migrations ----------
     Chaque migration ne connaît que son format de départ et d'arrivée ; la validation
     du format courant est appliquée une seule fois à la fin, par migrate(). */

  const KIND_V2 = { 'Banque': 'bank', 'Mobile money': 'mobile', 'Espèces': 'cash' };
  const CAT_V2 = {
    'Logement': 'housing', 'Alimentation': 'food', 'Transport': 'transport', 'Santé': 'health', 'Loisirs': 'leisure',
    'Abonnements': 'subscriptions', 'Éducation': 'education', 'Autres': 'other',
    'Salaire': 'salary', 'Activité': 'activity', 'Autres revenus': 'otherIncome', 'Virement': 'transfer',
  };
  const obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});

  const MIGRATIONS = {
    // 1 -> 2 : première version versionnée ; devise figée sur chaque compte (USD ou CDF seulement).
    1: d => {
      const cfg = obj(d.cfg), cur = cfg.cur === 'CDF' ? 'CDF' : 'USD';
      const accounts = (Array.isArray(cfg.accounts) ? cfg.accounts : []).map(a => ({ ...obj(a), cur: obj(a).cur === 'CDF' || obj(a).cur === 'USD' ? a.cur : cur }));
      return { schema: 2, cfg: { ...cfg, cur, accounts }, tx: Array.isArray(d.tx) ? d.tx : [] };
    },
    // 2 -> 3 : types de comptes et catégories en identifiants (traduisibles), taux par devise, pays et langue.
    2: d => {
      const cfg = obj(d.cfg);
      const rates = {};
      const usesCdf = cfg.cur === 'CDF' || (Array.isArray(cfg.accounts) && cfg.accounts.some(a => obj(a).cur === 'CDF'));
      if (pos(cfg.rate)) rates.CDF = +cfg.rate;
      else if (usesCdf) rates.CDF = 2800;   // taux par défaut des versions précédentes (hypothèse, modifiable)
      const budgets = {};
      for (const [k, v] of Object.entries(obj(cfg.budgets))) budgets[CAT_V2[k] || k] = v;
      const accounts = (Array.isArray(cfg.accounts) ? cfg.accounts : []).map(a => ({ ...obj(a), kind: KIND_V2[obj(a).kind] || obj(a).kind }));
      const tx = (Array.isArray(d.tx) ? d.tx : []).map(t => ({ ...obj(t), cat: CAT_V2[obj(t).cat] || obj(t).cat }));
      const { rate, ...rest } = cfg;
      // Les personnes qui utilisaient déjà l'application ne repassent pas par l'assistant de première utilisation.
      const used = accounts.length > 0 || tx.length > 0;
      return { schema: 3, cfg: { ...rest, rates, budgets, accounts, country: '', lang: '', onboarded: used }, tx };
    },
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
    SCHEMA, CURRENCIES, KINDS, LANGS, EXP_CATS, INC_CATS, XAF_PER_EUR,
    defaultCfg, displayCur, unitsPerUsd, conv, missingRates, curOfAccount, flow, balance, sumConverted, totalBalance,
    currencyTotals, balanceByKind, normCat, shiftMonth, monthsBack, breakdown, csvCell, toCsv, newId, sanitizeTx, sanitizeTxList, sanitizeCfg, migrate, makeBackup, parseBackup,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GNSLib = api;
})(typeof self !== 'undefined' ? self : globalThis);
