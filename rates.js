/* Taux de change en ligne (facultatif). Interroge, dans l'ordre, des services publics gratuits, sans clé ni compte :
   rien de personnel n'est envoyé (requête GET sans cookie, sans en-tête de référence) ; seule l'adresse IP est visible du service.
   Ce sont des taux indicatifs du marché, qui peuvent différer de ceux d'une banque ou d'un opérateur mobile money.
   fetchRates(fetchFn) → { rates: { EUR, CDF }, date, src, at } ; lève une erreur si tous les services échouent. */
(function (root) {
  'use strict';

  const OK = { EUR: [0.2, 5], CDF: [100, 100000] };   // garde-fou : une valeur hors de ces bornes est une erreur du service, pas un taux
  const pos = x => Number.isFinite(+x) && +x > 0;

  const SOURCES = [
    { host: 'open.er-api.com', url: 'https://open.er-api.com/v6/latest/USD',
      parse: j => j && j.result === 'success' && j.rates ? { rates: j.rates, date: j.time_last_update_utc ? new Date(j.time_last_update_utc).toISOString().slice(0, 10) : '' } : null },
    { host: 'currency-api.pages.dev', url: 'https://latest.currency-api.pages.dev/v1/currencies/usd.json',
      parse: j => j && j.usd ? { rates: { EUR: j.usd.eur, CDF: j.usd.cdf }, date: j.date } : null },
    { host: 'cdn.jsdelivr.net', url: 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
      parse: j => j && j.usd ? { rates: { EUR: j.usd.eur, CDF: j.usd.cdf }, date: j.date } : null },
  ];

  /* Valide et normalise : au moins un taux, tous dans les bornes ; sinon null. */
  function clean(p) {
    if (!p || !p.rates) return null;
    const rates = {};
    for (const k of Object.keys(OK)) {
      const v = p.rates[k];
      if (v == null) continue;
      if (!pos(v) || +v < OK[k][0] || +v > OK[k][1]) return null;
      rates[k] = +v;
    }
    if (!Object.keys(rates).length) return null;
    return { rates, date: /^\d{4}-\d{2}-\d{2}$/.test(String(p.date)) ? String(p.date) : '' };
  }

  async function one(src, fetchFn, timeoutMs) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      const r = await fetchFn(src.url, { method: 'GET', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined });
      if (!r || !r.ok) throw new Error('http ' + (r && r.status));
      const got = clean(src.parse(await r.json()));
      if (!got) throw new Error('réponse inattendue');
      return got;
    } finally { if (timer) clearTimeout(timer); }
  }

  async function fetchRates(fetchFn, opts) {
    fetchFn = fetchFn || (typeof fetch === 'function' ? fetch.bind(root) : null);
    if (!fetchFn) throw new Error('offline');
    const timeoutMs = (opts && opts.timeoutMs) || 8000;
    let last = null;
    for (const s of SOURCES) {
      try { const g = await one(s, fetchFn, timeoutMs); return { ...g, src: s.host, at: new Date().toISOString() }; }
      catch (e) { last = e; }
    }
    const err = new Error('unavailable'); err.cause = last; throw err;
  }

  root.GNSRates = { fetchRates, SOURCES, clean };
  if (typeof module === 'object' && module.exports) module.exports = root.GNSRates;
})(typeof self !== 'undefined' ? self : this);
