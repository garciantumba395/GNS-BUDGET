/* Logique pure de GNS Budget : calculs, validation, migrations de données.
   Aucun accès au DOM ni au stockage, pour pouvoir être testée avec Node. */
(function (root) {
  'use strict';

  /* Version du format des données enregistrées.
     À chaque changement de format : incrémenter SCHEMA et ajouter la migration
     correspondante dans MIGRATIONS (clé = version de départ). */
  const SCHEMA = 4;
  const CURRENCIES = ['USD', 'EUR', 'CDF', 'XAF'];
  const KINDS = ['bank', 'mobile', 'cash', 'other'];
  const TYPES = ['inc', 'exp', 'trf'];
  const LANGS = ['fr', 'en'];
  const EXP_CATS = ['housing', 'food', 'transport', 'health', 'leisure', 'subscriptions', 'education', 'other'];
  const INC_CATS = ['salary', 'activity', 'otherIncome'];
  const XAF_PER_EUR = 655.957;   // parité fixe du franc CFA (CEMAC) avec l'euro
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const MAX_AMOUNT = 1e12;   // plafond d'un montant : au-delà, la ligne est rejetée (valeurs absurdes ou corrompues)
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  const defaultCfg = () => ({ cur: 'USD', rates: {}, budgets: {}, accounts: [], country: '', lang: '', profile: { name: '', birth: '' }, onboarded: false, customCats: [], recurring: [], csvSep: ',' });
  const isCur = c => CURRENCIES.includes(c);
  const displayCur = cfg => (cfg && isCur(cfg.cur) ? cfg.cur : 'USD');
  const round2 = n => Math.round(n * 100) / 100;
  /* Montant en centimes entiers : toute comparaison de sommes passe par là (0,1 + 0,2 n'est pas 0,3 en flottant). */
  const cents = n => Math.round(n * 100);
  /* Date LOCALE AAAA-MM-JJ (jour de l'utilisateur) : toISOString() donnerait le jour UTC, faux entre 00:00 et 02:00 en Afrique centrale. */
  const localIso = d => { const x = d instanceof Date ? d : new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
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

  /* Taux obtenus en ligne (f = { rates: { EUR, CDF }, date, src, at }) appliqués à la configuration.
     - Un taux saisi à la main n'est jamais remplacé en mode automatique ; le bouton « Actualiser » (force) le remplace.
     - Le franc CFA (XAF) suit l'euro (parité fixe) : un taux XAF obtenu en ligne est retiré, un taux XAF saisi à la main est gardé en automatique.
     Renvoie { cfg, changed: [{cur, from, to}], kept: [cur] } sans modifier cfg. */
  const ONLINE_CURS = ['EUR', 'CDF'];
  function applyOnlineRates(cfg, f, opts) {
    const force = !!(opts && opts.force);
    const rates = { ...(cfg.rates || {}) }, src = { ...(cfg.rateSrc || {}) }, changed = [], kept = [];
    for (const cur of ONLINE_CURS) {
      const v = f && f.rates && f.rates[cur];
      if (!pos(v)) continue;
      const has = pos(rates[cur]);
      if (!force && has && src[cur] !== 'online') { kept.push(cur); continue; }
      const to = Math.round(+v * 10000) / 10000;
      if (!has || +rates[cur] !== to) changed.push({ cur, from: has ? +rates[cur] : null, to });
      rates[cur] = to; src[cur] = 'online';
    }
    if (pos(rates.EUR) && pos(rates.XAF) && (force || src.XAF === 'online')) { delete rates.XAF; }
    delete src.XAF;
    const meta = { at: f.at || new Date().toISOString(), date: f.date || '', src: f.src || '' };
    const out = { ...cfg, rates, ratesMeta: meta };
    if (Object.keys(src).length) out.rateSrc = src; else delete out.rateSrc;
    return { cfg: out, changed, kept };
  }

  /* Faut-il actualiser les taux tout seul ? (option active, un taux manque ou les taux en ligne ont plus de 12 h) */
  function ratesStale(cfg, needed, nowMs) {
    if (cfg.rateAuto === false) return false;
    const need = (needed || []).filter(c => c !== 'USD' && ONLINE_CURS.includes(c === 'XAF' ? 'EUR' : c));
    if (!need.length) return false;
    const missing = need.some(c => Number.isNaN(unitsPerUsd(c, cfg.rates)));
    const online = need.some(c => (cfg.rateSrc || {})[c === 'XAF' ? 'EUR' : c] === 'online');
    if (!missing && !online) return false;          // tout est saisi à la main : rien à faire en automatique
    const at = cfg.ratesMeta && Date.parse(cfg.ratesMeta.at);
    return missing || !Number.isFinite(at) || nowMs - at > 12 * 3600 * 1000;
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

  /* ---------- Index des opérations (performance) ----------
     Avec des dizaines de milliers d'opérations, recalculer soldes et totaux par un parcours complet à chaque affichage
     est trop lent sur un téléphone modeste. L'index regroupe les opérations par mois (dans l'ordre d'origine) et
     garde, par mois, des sommes par (type, compte, catégorie), ainsi que la variation de chaque compte.
     Il est mémorisé par tableau et complété seulement des nouvelles opérations quand on ne fait qu'ajouter à la fin
     (st.tx.push) ; un tableau remplacé (suppression, restauration) est réindexé une fois.
     Contrat : on ne modifie pas une opération déjà présente dans le tableau (l'application ne fait qu'ajouter, supprimer, remplacer). */
  const INDEX = new WeakMap();

  function indexAdd(ix, t) {
    const f = ix.flows;
    f.set(t.acc, (f.get(t.acc) || 0) + (t.type === 'inc' ? t.amount : -t.amount));
    if (t.type === 'trf' && t.to !== undefined) f.set(t.to, (f.get(t.to) || 0) + (t.amountTo != null ? t.amountTo : t.amount));
    const m = t.date.slice(0, 7);
    let mo = ix.months.get(m);
    if (!mo) { mo = { txs: [], groups: new Map() }; ix.months.set(m, mo); }
    mo.txs.push(t);
    if (t.type === 'inc' || t.type === 'exp') {
      const k = t.type + '\u0000' + t.acc + '\u0000' + t.cat;
      let g = mo.groups.get(k);
      if (!g) { g = { type: t.type, acc: t.acc, cat: t.cat, sum: 0, n: 0 }; mo.groups.set(k, g); }
      g.sum += t.amount; g.n++;
    }
  }

  function txIndex(txs) {
    let ix = INDEX.get(txs);
    if (ix && (ix.n > txs.length || (ix.n > 0 && txs[ix.n - 1] !== ix.last))) ix = null;   // tableau modifié autrement qu'en fin : on repart de zéro
    if (!ix) { ix = { n: 0, last: null, flows: new Map(), months: new Map() }; INDEX.set(txs, ix); }
    for (let i = ix.n; i < txs.length; i++) indexAdd(ix, txs[i]);
    ix.n = txs.length; ix.last = txs.length ? txs[txs.length - 1] : null;
    return ix;
  }

  /* Opérations d'un mois (AAAA-MM), dans l'ordre du tableau. Ne pas modifier le tableau rendu. */
  const monthTx = (txs, month) => { const mo = txIndex(txs).months.get(month); return mo ? mo.txs : []; };

  /* Total des revenus ('inc') ou dépenses ('exp') d'un mois, converti dans la devise d'affichage (NaN si un taux manque).
     `cat` (facultatif) restreint à une catégorie. */
  function monthTotal(txs, cfg, month, type, cat) {
    const mo = txIndex(txs).months.get(month), to = displayCur(cfg);
    let s = 0;
    if (mo) for (const g of mo.groups.values()) {
      if (g.type !== type || (cat !== undefined && g.cat !== cat)) continue;
      s += conv(g.sum, curOfAccount(cfg, g.acc), to, cfg.rates);
    }
    return s;
  }

  /* Les `n` plus grosses dépenses des mois donnés (converties), filtrées par `keep(t)` ; les montants sans taux sont ignorés. */
  function topExpenses(txs, cfg, months, n, keep) {
    const ix = txIndex(txs), to = displayCur(cfg), out = [];
    for (const m of new Set(months)) {
      const mo = ix.months.get(m);
      if (!mo) continue;
      for (const t of mo.txs) {
        if (t.type !== 'exp' || (keep && !keep(t))) continue;
        const v = conv(t.amount, curOfAccount(cfg, t.acc), to, cfg.rates);
        if (!Number.isFinite(v)) continue;
        if (out.length === n && v <= out[n - 1].v) continue;
        let i = out.length; while (i > 0 && out[i - 1].v < v) i--;
        out.splice(i, 0, { t, v }); if (out.length > n) out.pop();
      }
    }
    return out;
  }

  /* Variation d'un compte due aux opérations, dans la devise du compte. */
  function flow(acc, txs) { return txIndex(txs).flows.get(acc.id) || 0; }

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

  /* Répartit des montants en centimes entiers dont la somme est exactement celle du total arrondi
     (méthode du plus fort reste) : les lignes affichées s'additionnent au total affiché. */
  function apportion(values) {
    const raw = values.map(v => v * 100), base = raw.map(Math.floor);
    let rest = Math.round(raw.reduce((a, b) => a + b, 0)) - base.reduce((a, b) => a + b, 0);
    const order = raw.map((v, i) => [v - base[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let k = 0; k < order.length && rest > 0; k++, rest--) base[order[k][1]]++;
    return base.map(c => c / 100);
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
    const kinds = KINDS.filter(k => sums.has(k)), amts = total > 0 ? apportion(kinds.map(k => sums.get(k))) : kinds.map(k => round2(sums.get(k)));
    const rows = kinds.map((k, i) => ({ kind: k, amount: amts[i], pct: total > 0 ? sums.get(k) / total : 0 }));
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
    const ix = txIndex(txs), to = displayCur(cfg), sums = new Map();
    let missing = 0;
    for (const m of new Set(months)) {
      const mo = ix.months.get(m);
      if (!mo) continue;
      for (const g of mo.groups.values()) {
        if (g.type !== 'exp') continue;
        const v = conv(g.sum, curOfAccount(cfg, g.acc), to, cfg.rates);
        if (!Number.isFinite(v)) { missing += g.n; continue; }
        const k = by === 'acc' ? g.acc : g.cat;
        sums.set(k, (sums.get(k) || 0) + v);
      }
    }
    const total = [...sums.values()].reduce((a, b) => a + b, 0);
    const ents = [...sums], amts = total > 0 ? apportion(ents.map(e => e[1])) : ents.map(e => round2(e[1]));
    const rows = ents.map(([key, a], i) => ({ key, amount: amts[i], pct: total ? a / total : 0 }))
      .sort((a, b) => b.amount - a.amount || String(a.key).localeCompare(String(b.key)));
    return { rows, total: round2(total), missing };
  }

  /* Cellule CSV : guillemets doublés, et neutralisation des textes que Excel/Sheets exécuteraient comme formule. */
  /* `sep` : « , » (défaut) ou « ; » (Excel en français). Avec « ; », les nombres prennent la virgule décimale. */
  function csvCell(v, sep) {
    sep = sep === ';' ? ';' : ',';
    let s = v == null ? '' : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (typeof v === 'number' && sep === ';') s = s.replace('.', ',');
    return s.includes(sep) || /["\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  const csvSep = s => (s === ';' ? ';' : ',');
  const toCsv = (rows, sep) => rows.map(r => r.map(v => csvCell(v, sep)).join(csvSep(sep))).join('\r\n');

  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* ---------- Validation (format courant) ---------- */

  function sanitizeTx(t) {
    if (!t || typeof t !== 'object') return null;
    if (!TYPES.includes(t.type) || typeof t.id !== 'string' || !t.id) return null;
    const amount = +t.amount;
    if (!Number.isFinite(amount) || amount < 0 || amount > MAX_AMOUNT) return null;
    if (!isDate(t.date)) return null;   // date calendaire réelle (2026-02-31 refusée)
    const o = {
      id: t.id, type: t.type, amount, date: t.date,
      acc: String(t.acc || ''),
      cat: String(t.cat || 'other').slice(0, 40),
      note: String(t.note || '').slice(0, 80),
    };
    if (t.type === 'trf') {
      if (t.to) o.to = String(t.to);
      if (t.amountTo != null && Number.isFinite(+t.amountTo)) {
        if (+t.amountTo < 0 || +t.amountTo > MAX_AMOUNT) return null;
        o.amountTo = +t.amountTo;
      }
    }
    return o;
  }

  /* `rejected` (tableau facultatif) reçoit les lignes brutes écartées : invalides ou en double. */
  function sanitizeTxList(list, rejected) {
    const seen = new Set();
    const out = [];
    for (const t of Array.isArray(list) ? list : []) {
      const s = sanitizeTx(t);
      if (s && !seen.has(s.id)) { seen.add(s.id); out.push(s); }
      else if (rejected) rejected.push(t);
    }
    return out;
  }

  /* Nom de catégorie saisi par l'utilisateur : espaces normalisés, 40 caractères au plus. */
  const normCat = n => String(n == null ? '' : n).replace(/\s+/g, ' ').trim().slice(0, 40);

  /* ---------- Gestion des catégories de dépenses personnalisées ----------
     Fonctions pures : elles ne modifient jamais leurs arguments et renvoient de nouvelles données
     (ou lèvent une Error dont le message est un code : cat-empty, cat-reserved, cat-duplicate, cat-unknown).
     L'appelant enregistre cfg + opérations en une seule écriture (replaceAll). */

  const RESERVED_CATS = () => [...EXP_CATS, ...INC_CATS, 'transfer'];
  const catErr = code => new Error(code);

  /* Valide un nouveau nom : renvoie le nom normalisé ou lève une erreur.
     `except` = nom actuel de la catégorie renommée (changer seulement la casse reste permis).
     `extraReserved` = noms affichés des catégories prédéfinies dans la langue courante. */
  function checkCatName(cfg, raw, except, extraReserved) {
    const name = normCat(raw), low = name.toLowerCase();
    if (!name) throw catErr('cat-empty');
    if (RESERVED_CATS().includes(low) || (extraReserved || []).some(x => String(x).toLowerCase() === low)) throw catErr('cat-reserved');
    const exLow = except == null ? null : String(except).toLowerCase();
    if ((cfg.customCats || []).some(c => c.toLowerCase() === low && c.toLowerCase() !== exLow)) throw catErr('cat-duplicate');
    return name;
  }

  const hasCustom = (cfg, name) => (cfg.customCats || []).includes(name);

  /* Usage d'une catégorie : opérations, règles récurrentes, budget. */
  function catUsage(cfg, txs, name) {
    return {
      tx: (txs || []).filter(t => t.cat === name).length,
      recurring: ((cfg && cfg.recurring) || []).filter(r => r.cat === name).length,
      budget: Object.prototype.hasOwnProperty.call((cfg && cfg.budgets) || {}, name),
    };
  }

  /* Renomme une catégorie personnalisée partout : liste, budget, opérations, récurrences. */
  function renameCustomCat(cfg, txs, from, to, extraReserved) {
    if (!hasCustom(cfg, from)) throw catErr('cat-unknown');
    const name = checkCatName(cfg, to, from, extraReserved);
    const budgets = { ...(cfg.budgets || {}) };
    if (name !== from) {
      if (Object.prototype.hasOwnProperty.call(budgets, from)) { budgets[name] = budgets[from]; delete budgets[from]; }
      else delete budgets[name];   // budget orphelin d'une ancienne catégorie de même nom
    }
    const ren = x => (x.cat === from ? { ...x, cat: name } : x);
    return {
      name,
      cfg: { ...cfg, customCats: cfg.customCats.map(c => (c === from ? name : c)), budgets, recurring: (cfg.recurring || []).map(ren) },
      txs: (txs || []).map(ren),
    };
  }

  /* Supprime une catégorie personnalisée : opérations et récurrences passent dans « other », le budget disparaît. */
  function deleteCustomCat(cfg, txs, name) {
    if (!hasCustom(cfg, name)) throw catErr('cat-unknown');
    const use = catUsage(cfg, txs, name);
    const budgets = { ...(cfg.budgets || {}) };
    delete budgets[name];
    const mv = x => (x.cat === name ? { ...x, cat: 'other' } : x);
    return {
      moved: use.tx, movedRecurring: use.recurring,
      cfg: { ...cfg, customCats: cfg.customCats.filter(c => c !== name), budgets, recurring: (cfg.recurring || []).map(mv) },
      txs: (txs || []).map(mv),
    };
  }

  /* ---------- Opérations récurrentes ---------- */

  const FREQS = ['monthly', 'weekly'];
  const isDate = d => { if (typeof d !== 'string' || !DATE_RE.test(d)) return false; const t = new Date(d + 'T12:00:00Z'); return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d; };

  function sanitizeRecurring(list) {
    const seen = new Set(), out = [];
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
      if (r.type !== 'inc' && r.type !== 'exp') continue;
      const amount = +r.amount;
      if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT || !FREQS.includes(r.freq) || !isDate(r.start)) continue;
      seen.add(r.id);
      out.push({
        id: r.id, type: r.type, amount, freq: r.freq, start: r.start,
        end: isDate(r.end) ? r.end : '', lastRun: isDate(r.lastRun) ? r.lastRun : '',
        acc: String(r.acc || ''), cat: String(r.cat || 'other').slice(0, 40), note: String(r.note || '').slice(0, 80),
      });
      if (out.length >= 100) break;
    }
    return out;
  }

  const pad2 = n => String(n).padStart(2, '0');
  function addDays(iso, d) {
    const [y, m, dd] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, dd + d)).toISOString().slice(0, 10);
  }
  /* k-ième échéance d'une règle : toutes les semaines, ou tous les mois (le 31 devient le dernier jour des mois courts). */
  function occDate(rule, k) {
    if (rule.freq === 'weekly') return addDays(rule.start, 7 * k);
    const [y, m, d] = rule.start.split('-').map(Number);
    const t = y * 12 + (m - 1) + k, yy = Math.floor(t / 12), mm = t % 12;
    const dim = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
    return yy + '-' + pad2(mm + 1) + '-' + pad2(Math.min(d, dim));
  }
  const dayNum = iso => { const [y, m, d] = iso.split('-').map(Number); return Math.floor(Date.UTC(y, m - 1, d) / 864e5); };
  /* Indice de la première échéance strictement après `after`, calculé directement (sans reboucler depuis 0). */
  function firstIndexAfter(rule, after) {
    if (!after) return 0;
    let k;
    if (rule.freq === 'weekly') k = Math.floor((dayNum(after) - dayNum(rule.start)) / 7);
    else {
      const [sy, sm] = rule.start.split('-').map(Number), [ay, am] = after.split('-').map(Number);
      k = (ay * 12 + am) - (sy * 12 + sm);
    }
    k = Math.max(0, k - 1);
    while (occDate(rule, k) <= after) k++;
    return k;
  }
  /* Échéances dans ]after, upTo], bornées par la date de fin de la règle. Aucun plafond caché :
     `limit` (Infinity possible) est la seule limite ; un garde-fou de 1 million d'itérations évite toute boucle sans fin. */
  function occurrencesBetween(rule, after, upTo, limit) {
    const out = [];
    const k0 = firstIndexAfter(rule, after);
    for (let k = k0; out.length < limit && k - k0 < 1e6; k++) {
      const d = occDate(rule, k);
      if (d > upTo || (rule.end && d > rule.end)) break;
      out.push(d);
    }
    return out;
  }

  /* Au-delà de ce nombre d'échéances manquées pour une règle, rien n'est créé sans confirmation de l'utilisateur. */
  const AUTO_MAX = 24;

  /* Opérations à créer pour les échéances passées (rattrapage si l'application n'a pas été ouverte).
     Identifiants déterministes : jamais de doublon, même après une restauration.
     Une règle qui a plus de AUTO_MAX échéances manquées n'est PAS traitée : elle est renvoyée dans `pending`
     ({id, rule, count, first, last}) tant que son id n'est pas dans opts.confirm ; confirmée, toutes ses échéances sont créées. */
  function dueTransactions(cfg, txs, today, opts) {
    const confirm = new Set((opts && opts.confirm) || []);
    const have = new Set(txs.map(t => t.id)), accIds = new Set((cfg.accounts || []).map(a => a.id));
    const add = [], pending = [];
    const recurring = (cfg.recurring || []).map(r => {
      if (!accIds.has(r.acc)) return r;
      const ds = occurrencesBetween(r, r.lastRun, today, Infinity);
      if (!ds.length) return r;
      if (ds.length > AUTO_MAX && !confirm.has(r.id)) { pending.push({ id: r.id, rule: r, count: ds.length, first: ds[0], last: ds[ds.length - 1] }); return r; }
      for (const d of ds) {
        const id = 'r-' + r.id + '-' + d;
        if (!have.has(id)) add.push({ id, type: r.type, amount: r.amount, date: d, acc: r.acc, cat: r.cat, note: r.note });
      }
      return { ...r, lastRun: ds[ds.length - 1] };
    });
    return { tx: add, recurring, pending, changed: add.length > 0 || recurring.some((r, i) => r !== cfg.recurring[i]) };
  }

  /* Ignore les échéances passées d'une règle (rien n'est créé) : lastRun avance à la dernière échéance échue. */
  function skipDue(cfg, ruleId, today) {
    return { ...cfg, recurring: (cfg.recurring || []).map(r => {
      if (r.id !== ruleId) return r;
      const ds = occurrencesBetween(r, r.lastRun, today, Infinity);
      return ds.length ? { ...r, lastRun: ds[ds.length - 1] } : r;
    }) };
  }

  /* Prochaines échéances (dans les `days` jours à venir), de la plus proche à la plus lointaine. */
  function upcoming(cfg, today, days) {
    const accIds = new Set((cfg.accounts || []).map(a => a.id)), end = addDays(today, days), out = [];
    for (const r of cfg.recurring || []) {
      if (!accIds.has(r.acc)) continue;
      for (const date of occurrencesBetween(r, today, end, 10)) out.push({ rule: r, date });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.rule.id.localeCompare(b.rule.id));
  }

  /* ---------- Alertes : budgets presque atteints ou dépassés, soldes bas ---------- */

  /* État d'un budget, comparé en centimes entiers : 'over' (dépassé), 'warn' (80 % atteints) ou ''. */
  function budgetState(spent, budget) {
    const s = cents(spent), b = cents(budget);
    if (!(b > 0) || !Number.isFinite(s)) return { kind: '', pct: 0 };
    return { kind: s > b ? 'over' : s * 10 >= b * 8 ? 'warn' : '', pct: s / b };
  }
  /* Budget mensuel global : plafond unique des dépenses du mois, dans la devise d'affichage, indépendant des budgets par catégorie. */
  const globalBudget = cfg => (cfg && +cfg.globalBudget > 0 ? round2(+cfg.globalBudget) : 0);
  const categoryBudgetTotal = cfg => round2(Object.values((cfg && cfg.budgets) || {}).reduce((t, v) => t + (+v > 0 ? +v : 0), 0));
  /* Budget retenu pour « Budget restant » : le global s'il existe, sinon la somme des budgets par catégorie (0 = aucun). */
  const monthBudget = cfg => globalBudget(cfg) || categoryBudgetTotal(cfg);
  function globalBudgetState(cfg, txs, month) {
    const budget = globalBudget(cfg), spent = monthTotal(txs, cfg, month, 'exp');
    const st = budgetState(Number.isFinite(spent) ? spent : 0, budget);
    return { budget, spent: Number.isFinite(spent) ? round2(spent) : 0, kind: st.kind, pct: st.pct, left: round2(budget - (Number.isFinite(spent) ? spent : 0)), catTotal: categoryBudgetTotal(cfg), missing: !Number.isFinite(spent) };
  }
  function alerts(cfg, txs, month) {
    const out = [], to = displayCur(cfg);
    for (const [cat, b] of Object.entries(cfg.budgets || {})) {
      if (!(+b > 0)) continue;
      const spent = monthTotal(txs, cfg, month, 'exp', cat);
      if (!Number.isFinite(spent) || spent <= 0) continue;
      const st = budgetState(spent, b);
      if (st.kind) out.push({ kind: st.kind, cat, spent: round2(spent), budget: +b, pct: st.pct });
    }
    if (globalBudget(cfg)) {
      const g = globalBudgetState(cfg, txs, month);
      if (g.kind) out.push({ kind: g.kind === 'over' ? 'gover' : 'gwarn', spent: g.spent, budget: g.budget, pct: g.pct });
    }
    for (const a of cfg.accounts || []) {
      if (!(a.alertBelow > 0)) continue;
      const bal = balance(a, txs);
      if (bal < a.alertBelow) out.push({ kind: 'low', acc: a.id, name: a.name, cur: a.cur, balance: bal, threshold: a.alertBelow });
    }
    const rank = { gover: 0, over: 1, low: 2, gwarn: 3, warn: 4 };
    return out.sort((x, y) => rank[x.kind] - rank[y.kind] || (y.pct || 0) - (x.pct || 0));
  }

  /* ---------- Import d'un SMS de mobile money (aide à la saisie, jamais d'enregistrement automatique) ----------
     Lecture tolérante et heuristique, en français et en anglais : montant avec devise, sens (reçu / envoyé), date, référence.
     Les opérateurs changent leurs messages : le résultat doit toujours être relu par l'utilisateur. */
  const SMS_CUR = { '$': 'USD', USD: 'USD', US$: 'USD', CDF: 'CDF', FC: 'CDF', XAF: 'XAF', FCFA: 'XAF', CFA: 'XAF', EUR: 'EUR', '€': 'EUR' };
  const SMS_IN = /(re[çc]u|received|receive|cr[eé]dit|d[eé]p[oô]t|d[eé]pos|cash\s?in)/i;
  const SMS_OUT = /(envoy|\bsent\b|\bsend\b|transf[eé]r|\bpaid\b|pay[eé]|paiement|payment|retrait|withdraw|achat|purchase|d[eé]bit|airtime|recharge)/i;
  /* Montants à ignorer : solde, frais, commission, « disponible », « new balance »… juste avant le chiffre. */
  const SMS_SKIP = /(solde|balance|frais|fees?|commission|\bbal\b|disponible|available|\bavail\b)(?:\s+(?:is|est|are|of|now|de|du|actuel|current))*\W{0,12}$/i;
  const SMS_ANY = new RegExp(SMS_IN.source + '|' + SMS_OUT.source, 'gi');
  /* Phrase (entre deux points suivis d'une majuscule, ou retours à la ligne) qui contient la position donnée. */
  function smsSentence(raw, pos) {
    let from = 0, to = raw.length;
    const re = /[.!?]\s+(?=[A-ZÀ-Ý])|\n+/g;
    let m;
    while ((m = re.exec(raw))) {
      const end = m.index + m[0].length;
      if (end <= pos) from = end; else { to = m.index + 1; break; }
    }
    return [from, to];
  }
  /* Sens de l'opération : mots-clés de la phrase du montant ; « reçu / crédité / dépôt » l'emportent sur
     « paiement / transfert » dans la même phrase ; sinon le mot-clé le plus proche du montant dans tout le message. */
  function smsDirection(raw, aStart, aEnd) {
    const [from, to] = smsSentence(raw, aStart), sent = raw.slice(from, to);
    const hasIn = SMS_IN.test(sent), hasOut = SMS_OUT.test(sent);
    if (hasIn) return 'inc';
    if (hasOut) return 'exp';
    let best = null;
    for (const m of raw.matchAll(SMS_ANY)) {
      const d = m.index >= aEnd ? m.index - aEnd : aStart - (m.index + m[0].length);
      if (!best || d < best.d) best = { d, inc: SMS_IN.test(m[0]) };
    }
    return best ? (best.inc ? 'inc' : 'exp') : null;
  }
  function parseSms(text) {
    const raw = String(text == null ? '' : text).replace(/[\u00a0\u202f]/g, ' ').slice(0, 1000);
    const num = '(\\d{1,3}(?:[ .,]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
    const cur = '(US\\$|USD|CDF|XAF|FCFA|CFA|FC|EUR|\\$|€)';
    const re = new RegExp('(?:' + cur + '\\s*' + num + '|' + num + '\\s*' + cur + ')(?![\\w])', 'gi');
    let amount = null, curr = null, idx = -1, end = -1, m;
    while ((m = re.exec(raw))) {
      if (SMS_SKIP.test(raw.slice(Math.max(0, m.index - 30), m.index))) continue;
      const c = (m[1] || m[4]).toUpperCase(), n = m[2] || m[3];
      let v = n;
      if (/[.,]\d{1,2}$/.test(v) && !/^\d{1,3}([.,]\d{3})+$/.test(v)) { v = v.replace(/[ .,](?=\d{3}\b)/g, '').replace(',', '.'); }
      else v = v.replace(/[ .,]/g, '');
      const x = parseFloat(v);
      if (Number.isFinite(x) && x > 0 && SMS_CUR[c]) { amount = x; curr = SMS_CUR[c]; idx = m.index; end = m.index + m[0].length; break; }
    }
    if (amount == null) return { ok: false };
    const type = smsDirection(raw, idx, end);
    let date = '';
    const dm = raw.match(/(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4}|\d{2})\b/);
    if (dm) {
      const y = dm[3].length === 2 ? '20' + dm[3] : dm[3], iso = y + '-' + pad2(+dm[2]) + '-' + pad2(+dm[1]);
      if (isDate(iso) && +dm[2] >= 1 && +dm[2] <= 12 && iso <= localIso(new Date(Date.now() + 864e5))) date = iso;
    }
    const ref = raw.match(/(?:\bref(?:erence|[ée]rence)?|\bid\b|\btxn\b|\btrans(?:action)?\.?)\s*[:#]?\s*([A-Z0-9]{6,20})/i);
    const who = raw.match(/(?:^|[\s(])(?:à|a|to|vers|from|de)\s+([A-Z][A-Za-zÀ-ÿ'-]+(?:\s+[A-Z][A-Za-zÀ-ÿ'-]+){0,2})/);
    const note = [who && who[1], ref && 'réf. ' + ref[1].toUpperCase()].filter(Boolean).join(' · ').slice(0, 80);
    return { ok: true, type, amount, cur: curr, date, note };
  }

  function sanitizeCfg(c) {
    c = c && typeof c === 'object' ? c : {};
    const cur = isCur(c.cur) ? c.cur : 'USD';
    const rates = {};
    for (const k of CURRENCIES) if (k !== 'USD' && c.rates && pos(c.rates[k])) rates[k] = +c.rates[k];
    const budgets = {};
    for (const [k, v] of Object.entries(c.budgets && typeof c.budgets === 'object' ? c.budgets : {})) {
      if (Number.isFinite(+v) && +v >= 0) Object.defineProperty(budgets, String(k).slice(0, 40), { value: +v, enumerable: true, writable: true, configurable: true });
    }
    const seen = new Set();
    const accounts = [];
    for (const a of Array.isArray(c.accounts) ? c.accounts : []) {
      if (!a || typeof a.id !== 'string' || !a.id || seen.has(a.id)) continue;
      seen.add(a.id);
      const acc = {
        id: a.id,
        kind: KINDS.includes(a.kind) ? a.kind : 'cash',
        provider: String(a.provider || '').slice(0, 40),
        name: String(a.name || a.provider || '').slice(0, 40),
        balance: Number.isFinite(+a.balance) ? +a.balance : 0,
        cur: isCur(a.cur) ? a.cur : cur,
      };
      if (a.alertBelow != null && a.alertBelow !== '' && Number.isFinite(+a.alertBelow) && +a.alertBelow > 0) acc.alertBelow = +a.alertBelow;   // alerte « solde bas »
      accounts.push(acc);
    }
    const p = c.profile && typeof c.profile === 'object' ? c.profile : {};
    const today = localIso(new Date());
    const birth = typeof p.birth === 'string' && DATE_RE.test(p.birth) && p.birth >= '1900-01-01' && p.birth <= today ? p.birth : '';
    const custom = [];
    for (const n of Array.isArray(c.customCats) ? c.customCats : []) {
      const name = normCat(n);
      if (name && ![...EXP_CATS, ...INC_CATS, 'transfer'].includes(name.toLowerCase()) && !custom.some(x => x.toLowerCase() === name.toLowerCase())) custom.push(name);
      if (custom.length >= 60) break;
    }
    const debts = sanitizeDebts(c.debts);
    const globalBudget = Number.isFinite(+c.globalBudget) && +c.globalBudget > 0 && +c.globalBudget <= 1e12 ? round2(+c.globalBudget) : 0;
    const rateSrc = {};
    for (const k of Object.keys(rates)) if (c.rateSrc && c.rateSrc[k] === 'online') rateSrc[k] = 'online';
    const m = c.ratesMeta && typeof c.ratesMeta === 'object' ? c.ratesMeta : null;
    const ratesMeta = m && typeof m.at === 'string' && !Number.isNaN(Date.parse(m.at)) && Object.keys(rates).some(k => rateSrc[k])
      ? { at: new Date(m.at).toISOString(), date: DATE_RE.test(String(m.date)) ? String(m.date) : '', src: String(m.src || '').replace(/[^a-z0-9.-]/gi, '').slice(0, 60) } : null;
    return {
      ...(Object.keys(rateSrc).length ? { rateSrc } : {}),
      ...(ratesMeta ? { ratesMeta } : {}),
      ...(c.rateAuto === false ? { rateAuto: false } : {}),
      cur, rates, budgets, accounts,
      country: typeof c.country === 'string' && /^[A-Z]{2}$/.test(c.country) ? c.country : '',
      lang: LANGS.includes(c.lang) ? c.lang : '',
      profile: { name: String(p.name || '').replace(/\s+/g, ' ').trim().slice(0, 60), birth },
      onboarded: c.onboarded === true,
      customCats: custom,
      recurring: sanitizeRecurring(c.recurring),
      csvSep: csvSep(c.csvSep),
      ...(debts.length ? { debts } : {}),
      ...(globalBudget ? { globalBudget } : {}),
    };
  }


  /* ---------- Dettes et prêts (registre à part : ne touche ni les comptes ni les soldes) ----------
     dir : 'lent' = j'ai prêté (on me doit) · 'borrowed' = j'ai emprunté (je dois). Chaque dette a sa devise, une échéance facultative,
     des remboursements partiels (pays) et un intérêt simple facultatif : rate % une fois (« once »), par mois ou par an, sur le capital initial.
     L'intérêt s'arrête de courir le jour où la dette est soldée. */
  const DEBT_DIRS = ['lent', 'borrowed'], INTEREST_PERIODS = ['once', 'month', 'year'];
  const daysBetween = (a, b) => Math.round(dayNum(b) - dayNum(a));
  function monthsBetween(a, b) {
    const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number);
    return Math.max(0, (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0));
  }
  const personKey = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

  function sanitizeDebts(list) {
    const out = [], seen = new Set();
    for (const d of Array.isArray(list) ? list : []) {
      if (!d || typeof d.id !== 'string' || !d.id || seen.has(d.id)) continue;
      const who = String(d.who || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!who || !DEBT_DIRS.includes(d.dir) || !pos(d.amount)) continue;
      seen.add(d.id);
      const x = { id: d.id, dir: d.dir, who, cur: isCur(d.cur) ? d.cur : 'USD', amount: Math.round(+d.amount * 10000) / 10000,
        date: typeof d.date === 'string' && DATE_RE.test(d.date) ? d.date : localIso(new Date()) };
      if (typeof d.due === 'string' && DATE_RE.test(d.due)) x.due = d.due;
      if (pos(d.rate) && +d.rate <= 1000 && INTEREST_PERIODS.includes(d.period)) { x.rate = +d.rate; x.period = d.period; }
      const note = String(d.note || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (note) x.note = note;
      const pays = [], pid = new Set();
      for (const p of Array.isArray(d.pays) ? d.pays : []) {
        if (!p || typeof p.id !== 'string' || !p.id || pid.has(p.id) || !pos(p.amount) || typeof p.date !== 'string' || !DATE_RE.test(p.date)) continue;
        pid.add(p.id);
        const q = { id: p.id, date: p.date, amount: Math.round(+p.amount * 10000) / 10000 };
        const pn = String(p.note || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (pn) q.note = pn;
        pays.push(q);
        if (pays.length >= 500) break;
      }
      x.pays = pays;
      out.push(x);
      if (out.length >= 2000) break;
    }
    return out;
  }
  function debtInterest(d, asOf) {
    if (!(d.rate > 0)) return 0;
    const end = asOf < d.date ? d.date : asOf;
    const n = d.period === 'once' ? 1 : d.period === 'month' ? monthsBetween(d.date, end) : monthsBetween(d.date, end) / 12;
    return round2(d.amount * d.rate / 100 * n);
  }
  const debtPaid = d => round2((d.pays || []).reduce((s, p) => s + p.amount, 0));
  /* Jour où la dette a été soldée (capital + intérêt couverts par les remboursements), ou null. */
  function debtSettledOn(d) {
    let paid = 0;
    for (const p of [...(d.pays || [])].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
      paid += p.amount;
      if (paid + 0.005 >= d.amount + debtInterest(d, p.date)) return p.date;
    }
    return null;
  }
  function debtState(d, today) {
    const settled = debtSettledOn(d), asOf = settled || today;
    const interest = debtInterest(d, asOf), paid = debtPaid(d), total = round2(d.amount + interest);
    const remaining = settled ? 0 : Math.max(0, round2(total - paid));
    let status = 'open', days = null;
    if (d.due) days = daysBetween(today, d.due);
    if (remaining <= 0) status = 'paid';
    else if (days !== null && days < 0) status = 'overdue';
    else if (days !== null && days <= 7) status = 'soon';
    return { interest, paid, total, remaining, status, days, settledOn: settled };
  }
  /* Synthèse par personne (une « fiche » = même nom, sans tenir compte des majuscules ni des accents) et totaux dans la devise d'affichage. */
  function debtSummary(cfg, today) {
    const to = displayCur(cfg), people = new Map(), missing = new Set();
    let lent = 0, borrowed = 0;
    for (const d of cfg.debts || []) {
      const s = debtState(d, today), k = personKey(d.who);
      let pr = people.get(k);
      if (!pr) people.set(k, pr = { key: k, name: d.who, debts: [], lent: 0, borrowed: 0, net: 0, byCur: {}, open: 0 });
      pr.debts.push({ d, s });
      if (s.remaining <= 0) continue;
      pr.open++;
      const bc = pr.byCur[d.cur] || (pr.byCur[d.cur] = { lent: 0, borrowed: 0 });
      bc[d.dir] = round2(bc[d.dir] + s.remaining);
      const v = conv(s.remaining, d.cur, to, cfg.rates);
      if (!Number.isFinite(v)) { missing.add(d.cur); continue; }
      pr[d.dir] += v;
      if (d.dir === 'lent') lent += v; else borrowed += v;
    }
    const list = [...people.values()].map(p => ({ ...p, lent: round2(p.lent), borrowed: round2(p.borrowed), net: round2(p.lent - p.borrowed) }));
    for (const p of list) p.debts.sort((a, b) => (a.s.remaining > 0 ? 0 : 1) - (b.s.remaining > 0 ? 0 : 1) || b.d.date.localeCompare(a.d.date));
    list.sort((a, b) => (b.open > 0) - (a.open > 0) || Math.abs(b.net) - Math.abs(a.net) || a.name.localeCompare(b.name));
    return { cur: to, lent: round2(lent), borrowed: round2(borrowed), net: round2(lent - borrowed), people: list, missing: [...missing] };
  }

  /* Rappels de dettes (notifications locales de l'APK) : jours où prévenir pour chaque dette non soldée ayant une échéance :
     3 jours avant, le jour même, puis 1, 3 et 7 jours après si elle n'est toujours pas soldée. Seuls les jours à venir (aujourd'hui compris) sont retenus ;
     l'heure et la liste sont recalculées à chaque ouverture de l'application. Fonction pure : le texte et l'heure sont décidés par l'appelant. */
  const REMIND_OFFSETS = [-3, 0, 1, 3, 7];
  function debtReminders(cfg, today, max = 60) {
    const out = [];
    for (const d of cfg.debts || []) {
      if (!d.due) continue;
      const s = debtState(d, today);
      if (s.status === 'paid') continue;
      for (const off of REMIND_OFFSETS) {
        const day = addDays(d.due, off);
        if (day < today) continue;
        out.push({ key: d.id + ':' + off, day, kind: off < 0 ? 'soon' : off === 0 ? 'due' : 'late', n: Math.max(0, off), id: d.id, who: d.who, dir: d.dir, cur: d.cur, due: d.due, remaining: s.remaining });
      }
    }
    return out.sort((a, b) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key)).slice(0, max);
  }

  /* Rappels : dettes en retard ou à échéance dans les 7 jours (hors dettes soldées). En retard d'abord, puis les plus proches. */
  function debtAlerts(cfg, today) {
    const out = [];
    for (const d of cfg.debts || []) {
      const s = debtState(d, today);
      if (s.status === 'overdue' || s.status === 'soon') out.push({ kind: s.status === 'overdue' ? 'debtLate' : 'debtSoon', id: d.id, who: d.who, dir: d.dir, cur: d.cur, remaining: s.remaining, due: d.due, days: s.days });
    }
    return out.sort((a, b) => a.days - b.days);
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
  const catV2 = k => (typeof k === 'string' && hasOwn(CAT_V2, k) ? CAT_V2[k] : k);   // « constructor » ou « __proto__ » restent des noms ordinaires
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
      for (const [k, v] of Object.entries(obj(cfg.budgets))) Object.defineProperty(budgets, catV2(k), { value: v, enumerable: true, writable: true, configurable: true });
      const accounts = (Array.isArray(cfg.accounts) ? cfg.accounts : []).map(a => ({ ...obj(a), kind: hasOwn(KIND_V2, obj(a).kind) ? KIND_V2[obj(a).kind] : obj(a).kind }));
      const tx = (Array.isArray(d.tx) ? d.tx : []).map(t => ({ ...obj(t), cat: catV2(obj(t).cat) }));
      const { rate, ...rest } = cfg;
      // Les personnes qui utilisaient déjà l'application ne repassent pas par l'assistant de première utilisation.
      const used = accounts.length > 0 || tx.length > 0;
      return { schema: 3, cfg: { ...rest, rates, budgets, accounts, country: '', lang: '', onboarded: used }, tx };
    },
  };

  // 3 -> 4 : opérations récurrentes (liste vide au départ) et seuil d'alerte facultatif par compte.
  MIGRATIONS[3] = d => ({ schema: 4, cfg: { ...obj(d.cfg), recurring: [] }, tx: Array.isArray(d.tx) ? d.tx : [] });

  /* Met n'importe quelles données (ancienne version ou sauvegarde) au format courant. */
  function migrate(data) {
    let d = data && typeof data === 'object' ? data : {};
    if (d.schema !== undefined && !(Number.isInteger(d.schema) && d.schema >= 1 && d.schema <= SCHEMA)) {
      throw new Error(Number.isInteger(d.schema) && d.schema > SCHEMA ? 'schema-too-new' : 'invalid');   // schéma : entier de 1 à SCHEMA, sinon refus
    }
    let v = d.schema === undefined ? 1 : d.schema;
    while (v < SCHEMA) {
      d = MIGRATIONS[v](d);
      v = d.schema;
    }
    const dropped = [];
    const out = { schema: SCHEMA, cfg: sanitizeCfg(d.cfg), tx: sanitizeTxList(d.tx, dropped) };
    // Lignes écartées (invalides ou en double) : non énumérable, pour ne pas changer la forme des données enregistrées.
    Object.defineProperty(out, 'dropped', { value: dropped, enumerable: false });
    return out;
  }

  /* Fusion de la configuration entre onglets : pour chaque clé, ma valeur si je l'ai modifiée depuis `base`
     (la configuration que j'avais lue), sinon la valeur actuellement enregistrée (`stored`, écrite par un autre onglet). */
  function mergeCfg(base, stored, mine) {
    base = base || {}; stored = stored || {}; mine = mine || {};
    const out = {};
    for (const k of new Set([...Object.keys(mine), ...Object.keys(stored), ...Object.keys(base)])) {
      const changed = JSON.stringify(mine[k]) !== JSON.stringify(base[k]);
      const v = changed ? mine[k] : stored[k];
      if (v !== undefined) Object.defineProperty(out, k, { value: v, enumerable: true, writable: true, configurable: true });
    }
    return out;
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
    SCHEMA, CURRENCIES, ONLINE_CURS, applyOnlineRates, ratesStale, KINDS, LANGS, EXP_CATS, INC_CATS, XAF_PER_EUR,
    monthTx, monthTotal, topExpenses,
    defaultCfg, displayCur, unitsPerUsd, conv, missingRates, curOfAccount, flow, balance, sumConverted, totalBalance,
    sanitizeDebts, debtInterest, debtPaid, debtSettledOn, debtState, debtSummary, debtAlerts, debtReminders, globalBudget, categoryBudgetTotal, monthBudget, globalBudgetState, daysBetween, DEBT_DIRS, INTEREST_PERIODS,
    currencyTotals, balanceByKind, normCat, checkCatName, catUsage, renameCustomCat, deleteCustomCat, FREQS, sanitizeRecurring, occurrencesBetween, dueTransactions, skipDue, AUTO_MAX, MAX_AMOUNT, mergeCfg, isDate, upcoming, alerts, parseSms, shiftMonth, monthsBack, breakdown, csvCell, csvSep, localIso, cents, round2, budgetState, apportion, toCsv, newId, sanitizeTx, sanitizeTxList, sanitizeCfg, migrate, makeBackup, parseBackup,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GNSLib = api;
})(typeof self !== 'undefined' ? self : globalThis);
