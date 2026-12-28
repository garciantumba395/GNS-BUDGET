/* Lecture des SMS d'opérateurs (Equity BCDC, M-Pesa, Orange Money, Airtel Money), sur l'appareil, sans réseau.
   Principe : chaque opérateur a des formats précis ; un SMS qui n'y correspond pas est « non reconnu » (jamais deviné).
   Les paiements refusés et les messages d'information ne donnent aucune opération.
   parseBatch(texte) → { items, skipped, unknown } ; chaque item est une opération PROPOSÉE : l'utilisateur la vérifie
   avant tout enregistrement (rien n'est écrit ici). */
(function (root) {
  'use strict';

  const MAX_TEXT = 20000, MAX_MSG = 200;
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const CUR = { USD: 'USD', CDF: 'CDF', FC: 'CDF', XAF: 'XAF', EUR: 'EUR' };
  const round = (n, d) => { const k = 10 ** (d == null ? 4 : d); return Math.round(n * k) / k; };
  const p2 = n => String(n).padStart(2, '0');

  /* Nombre selon l'opérateur : 'dot' (1,234.50), 'comma' (1.234,50) ou 'auto' (le dernier séparateur est la virgule décimale). */
  function num(s, mode) {
    s = String(s == null ? '' : s).replace(/\s/g, '');
    if (!/^\d[\d.,]*$/.test(s)) return NaN;
    if (mode === 'comma') s = s.replace(/\./g, '').replace(',', '.');
    else if (mode === 'dot') s = s.replace(/,/g, '');
    else s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    const v = parseFloat(s);
    return Number.isFinite(v) ? v : NaN;
  }

  function iso(y, m, d) {
    y = +y; m = +m; d = +d;
    if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return '';
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? y + '-' + p2(m) + '-' + p2(d) : '';
  }
  /* Les références Orange et Airtel commencent par aammjj.hhmm (PP261215.1724.A09730 = 15/12/2026 à 17:24). */
  function refDate(ref) {
    const m = /^[A-Z]{2}(\d{2})(\d{2})(\d{2})\.(\d{2})(\d{2})\./.exec(String(ref || ''));
    return m ? iso(2000 + +m[1], m[2], m[3]) : '';
  }

  /* Texte de comparaison : accents retirés (même longueur), espaces réduits. */
  const refTime = ref => { const m = /^[A-Z]{2}\d{6}\.(\d{2})(\d{2})\./.exec(String(ref || '')); return m && +m[1] < 24 && +m[2] < 60 ? m[1] + ':' + m[2] : ''; };

  const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const norm = s => fold(String(s).replace(/[\u00a0\u202f]/g, ' ')).replace(/\s+/g, ' ').trim();

  const cleanWho = s => String(s || '').replace(/^\S*\/\s*/, '').replace(/\s*\d{7,}\s*/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
  const cleanRef = s => String(s || '').replace(/[.:,;]+$/, '').toUpperCase().slice(0, 30);
  const curOf = c => CUR[String(c || '').toUpperCase()] || '';

  const D = '([\\d.,]+)', C = '([A-Z]{2,3})';
  const P = [];   // chaque entrée : { provider, re, build(m) → item | null }

  /* ---- Equity BCDC ---- */
  P.push({
    provider: 'Equity BCDC',
    re: new RegExp('^You have received ' + D + ' ' + C + ' from (.+?) \\S*\\*\\S* to your Equity account \\S+\\. Ref\\.? (\\S+) on (\\d{1,2}) ([A-Za-z]{3}) (\\d{4})(?: at (\\d{1,2}:\\d{2}))?', 'i'),
    build: m => ({ type: 'inc', kind: 'credit', amount: num(m[1], 'dot'), cur: curOf(m[2]), who: cleanWho(m[3]), ref: cleanRef(m[4]),
      date: iso(m[7], MONTHS[m[6].slice(0, 3).toLowerCase()], m[5]), time: m[8] || '' }),
  });
  P.push({
    provider: 'Equity BCDC',
    re: new RegExp('^Le (\\d{2})-(\\d{2})-(\\d{4}) a (\\d{2}:\\d{2}), votre compte \\S+ est (credite|debite) de ' + D + ' ' + C + ' (.*?)\\. Solde ' + D + ' ' + C, 'i'),
    build: m => {
      const date = iso(m[3], m[2], m[1]), debit = /^debite/i.test(m[5]);
      const amount = num(m[6], 'dot');
      return { type: debit ? 'exp' : 'inc', kind: debit ? 'debit' : 'credit', amount, cur: curOf(m[7]), who: cleanWho(m[8]),
        balance: num(m[9], 'auto'), date, time: m[4],
        ref: 'EQ' + date.replace(/-/g, '') + 'T' + m[4].replace(':', '') + 'A' + Math.round(amount),   // pas de référence dans ce SMS : étiquette stable pour éviter un double import
        review: debit ? 'unseen' : '' };
    },
  });

  /* ---- M-Pesa (virgule décimale) ---- */
  P.push({
    provider: 'M-Pesa',
    re: new RegExp('^Vous avez recu ' + D + ' ' + C + '(?: \\+ ' + D + ' [A-Z]{2,3} de frais de retrait)? de (\\S+) - (.+?) le (\\d{2})-(\\d{2})-(\\d{4}) a (\\d{2}:\\d{2})(?::\\d{2})? Reference ?: ?(\\S+) Solde disponible ?: ?' + D + ' ' + C, 'i'),
    build: m => ({ type: 'inc', kind: 'credit', amount: num(m[1], 'comma'), cur: curOf(m[2]), who: cleanWho(m[5]), ref: cleanRef(m[10]),
      date: iso(m[8], m[7], m[6]), time: m[9], balance: num(m[11], 'comma'),
      review: m[3] ? 'mpesaFee' : '', extra: m[3] ? num(m[3], 'comma') : 0 }),
  });
  P.push({
    provider: 'M-Pesa',
    re: new RegExp('^Le retrait aupres de (\\S+) - (.+?) du (\\d{2})-(\\d{2})-(\\d{4}) a (\\d{2}:\\d{2})(?::\\d{2})? a reussi\\. Montant ?: ?' + D + ' ' + C + ' Frais ?: ?' + D + ' [A-Z]{2,3} Reference ?: ?(\\S+) Solde disponible ?: ?' + D + ' ' + C, 'i'),
    build: m => ({ type: 'exp', kind: 'withdraw', amount: num(m[7], 'comma'), cur: curOf(m[8]), fee: num(m[9], 'comma'), who: cleanWho(m[2]), ref: cleanRef(m[10]),
      date: iso(m[5], m[4], m[3]), time: m[6], balance: num(m[11], 'comma') }),
  });

  /* ---- Orange Money (point décimal, jusqu'à 3 décimales) ---- */
  P.push({
    provider: 'Orange Money',
    re: new RegExp('^Vous avez recu ' + D + ' ' + C + ' de (\\S+) ?(.*?) ?\\. Nouveau solde ?: ?' + D + ' ' + C + ' ?\\. Ref ?: ?(\\S+)', 'i'),
    build: m => ({ type: 'inc', kind: 'credit', amount: num(m[1], 'dot'), cur: curOf(m[2]), who: cleanWho(m[4]), ref: cleanRef(m[7]), balance: num(m[5], 'dot') }),
  });
  P.push({
    provider: 'Orange Money',
    re: new RegExp('^Votre transfert est effectue\\. Montant ?: ?' + D + ' ' + C + '\\. Beneficiaire ?: ?(.*?),? ?\\d* ?\\. Montant total debite ?: ?' + D + ' [A-Z]{2,3}\\. Nouveau solde ?: ?' + D + ' ' + C + '\\. Ref ?: ?(\\S+)', 'i'),
    build: m => {
      const amount = num(m[1], 'dot'), total = num(m[4], 'dot');
      return { type: 'exp', kind: 'transfer', amount, cur: curOf(m[2]), fee: total > amount ? round(total - amount, 4) : 0, who: cleanWho(m[3]),
        balance: num(m[5], 'dot'), ref: cleanRef(m[7]) };
    },
  });
  P.push({
    provider: 'Orange Money',
    re: new RegExp('^Le retrait de ' + D + ' ' + C + ' est effectue par le (\\d+) ?(.*?)\\. Frais ?: ?' + D + ' [A-Z]{2,3}\\. Nouveau solde ?: ?' + D + ' ' + C + '\\. Ref ?: ?(\\S+)', 'i'),
    build: m => ({ type: 'exp', kind: 'withdraw', amount: num(m[1], 'dot'), cur: curOf(m[2]), fee: num(m[5], 'dot'), who: cleanWho(m[4]),
      balance: num(m[6], 'dot'), ref: cleanRef(m[8]) }),
  });

  /* ---- Airtel Money (point décimal, 4 décimales ; devise AVANT le montant à la réception) ---- */
  P.push({
    provider: 'Airtel Money',
    re: new RegExp('^(?:Trans ID|TID) ?: ?(\\S+?)[:.]? Vous avez recu ' + C + ' ' + D + ' de (\\S+) (.+?)\\. Nouveau solde est ?: ?' + D + ' ' + C, 'i'),
    build: m => ({ type: 'inc', kind: 'credit', amount: num(m[3], 'dot'), cur: curOf(m[2]), who: cleanWho(m[5]), ref: cleanRef(m[1]), balance: num(m[6], 'dot') }),
  });
  P.push({
    provider: 'Airtel Money',
    re: new RegExp('^(?:Trans ID|TID) ?: ?(\\S+?)[:.]? Vous avez retire ' + D + ' ' + C + ' chez (.*?)\\. Cout ?: ?' + D + '\\. Votre nouveau solde ?: ?' + D + ' ' + C, 'i'),
    build: m => ({ type: 'exp', kind: 'withdraw', amount: num(m[2], 'dot'), cur: curOf(m[3]), fee: num(m[5], 'dot'), who: cleanWho(m[4]), ref: cleanRef(m[1]),
      balance: num(m[6], 'dot') }),
  });

  /* Messages sans opération : paiement refusé, information, promotion. */
  const SKIP = [
    ['failed', /balance insuffisante|solde insuffisant|insufficient|a echoue|echec|n'?a pas (?:pu )?(?:abouti|ete effectue)/i],
    ['info', /frais annuels|offre valable|faites votre|go valide|promo|bonus|code (?:de verification|secret|pin)|otp/i],
  ];

  function parseOne(raw) {
    const text = norm(raw);
    if (!text) return null;
    for (const p of P) {
      const m = p.re.exec(text);
      if (!m) continue;
      const it = p.build(m);
      if (!it || !(it.amount > 0) || !it.cur) return { skip: 'unknown' };
      it.provider = p.provider;
      it.fee = it.fee > 0 ? round(it.fee, 4) : 0;
      it.amount = round(it.amount, 4);
      if (!(it.balance >= 0)) it.balance = null;
      it.date = it.date || refDate(it.ref) || '';
      it.time = it.time || (it.date === refDate(it.ref) ? refTime(it.ref) : '');
      it.review = it.review || (it.date ? '' : 'noDate');
      return { item: it };
    }
    for (const [why, re] of SKIP) if (re.test(text)) return { skip: why };
    return { skip: 'unknown' };
  }

  /* Découpe : lignes vides, horodatages de l'application Messages, ou ligne qui commence comme un SMS d'opérateur. */
  const STARTS = /^(?:Vous avez |Votre transfert|Le retrait |Le \d{2}-\d{2}-\d{4} a |You have received|Trans ID|TID ?:|Balance insuffisante|Cher Client)/i;
  const STAMP = /^\s*(?:\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?,?\s+)?\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AP]M)?\s*$/i;
  function split(text) {
    const out = [];
    for (const block of String(text == null ? '' : text).slice(0, MAX_TEXT).split(/\n\s*\n/)) {
      let cur = [];
      const flush = () => { const s = cur.join('\n').trim(); if (s) out.push(s); cur = []; };
      for (const line of block.split('\n')) {
        if (STAMP.test(line)) { flush(); continue; }
        if (cur.length && STARTS.test(norm(line))) flush();
        cur.push(line);
      }
      flush();
    }
    return out.slice(0, MAX_MSG);
  }

  /* Doublons : même référence, ou même crédit Equity annoncé deux fois (anglais + français, un jour d'écart au plus). */
  function markDuplicates(items) {
    const seen = new Map();
    items.forEach(it => {
      const k = it.provider + '|' + it.ref;
      if (seen.has(k)) { it.dup = 'same'; return; }
      seen.set(k, it);
    });
    const eq = items.filter(i => i.provider === 'Equity BCDC' && i.kind === 'credit' && !i.dup);
    for (let a = 0; a < eq.length; a++) for (let b = a + 1; b < eq.length; b++) {
      const x = eq[a], y = eq[b];
      if (x.dup || y.dup || x.amount !== y.amount || x.cur !== y.cur || x.who.toLowerCase() !== y.who.toLowerCase()) continue;
      if (x.date && y.date && Math.abs(Date.parse(x.date) - Date.parse(y.date)) <= 864e5) y.dup = 'twin';
    }
    return items;
  }

  function parseBatch(text) {
    const items = [], skipped = [];
    let unknown = 0;
    for (const raw of split(text)) {
      const r = parseOne(raw);
      if (!r) continue;
      if (r.item) items.push(r.item);
      else if (r.skip === 'unknown') unknown++;
      else skipped.push(r.skip);
    }
    markDuplicates(items);
    return { items, skipped, unknown };
  }

  /* Clés des opérations déjà enregistrées : « réf. XXX » dans la note (la note des frais commence par « frais · »). */
  const KEY_RE = /(frais · )?réf\. (\S+)/;
  function existingKeys(txs) {
    const s = new Set();
    for (const t of txs || []) { const m = KEY_RE.exec(String((t && t.note) || '')); if (m) s.add((m[1] ? 'F:' : 'R:') + m[2].toUpperCase()); }
    return s;
  }
  const keyOf = it => 'R:' + it.ref;

  const LABEL = { credit: '', withdraw: 'Retrait', transfer: 'Transfert', debit: '' };
  /* Notes (80 caractères au plus ; la référence d'abord pour qu'elle ne soit jamais coupée). */
  const noteOf = it => ('réf. ' + it.ref + (LABEL[it.kind] || it.who ? ' · ' + [LABEL[it.kind], it.who].filter(Boolean).join(' ') : '')).slice(0, 80);
  const feeNoteOf = it => ('frais · réf. ' + it.ref).slice(0, 80);

  const api = { parseBatch, parseOne, split, num, refDate, existingKeys, keyOf, noteOf, feeNoteOf, markDuplicates };
  root.GNSSms = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
