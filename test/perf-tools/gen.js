/* Générateur déterministe de jeux de données réalistes (utilisé par test/perf.test.js et par les mesures d'interface). */
(function (root) {
  function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  const CATS = ['housing', 'food', 'food', 'food', 'transport', 'transport', 'health', 'leisure', 'subscriptions', 'education', 'other', 'Coiffure', 'Cotisation église', 'Data mobile'];
  function dataset(n, opts) {
    const o = opts || {}, r = rng(o.seed || 42), end = o.end || '2026-12-20', years = o.years || 5;
    const accounts = [
      { id: 'a1', kind: 'bank', provider: 'Rawbank', name: 'Rawbank USD', balance: 1500, cur: 'USD' },
      { id: 'a2', kind: 'mobile', provider: 'M-Pesa', name: 'M-Pesa CDF', balance: 200000, cur: 'CDF' },
      { id: 'a3', kind: 'bank', provider: 'Equity', name: 'Equity EUR', balance: 300, cur: 'EUR' },
      { id: 'a4', kind: 'mobile', provider: 'Orange Money', name: 'Orange XAF', balance: 50000, cur: 'XAF' },
      { id: 'a5', kind: 'cash', provider: '', name: 'Espèces USD', balance: 80, cur: 'USD' },
      { id: 'a6', kind: 'cash', provider: '', name: 'Espèces CDF', balance: 100000, cur: 'CDF' },
    ];
    const cfg = {
      cur: 'USD', rates: { CDF: 2800, EUR: 0.92 }, budgets: { food: 300, transport: 80, leisure: 100, housing: 400 },
      accounts, country: 'CD', lang: 'fr', profile: { name: 'Test', birth: '1990-01-01' }, onboarded: true,
      customCats: ['Coiffure', 'Cotisation église', 'Data mobile'], recurring: [],
    };
    const t1 = Date.parse(end + 'T12:00:00Z'), t0 = t1 - years * 365 * 864e5, tx = [];
    for (let i = 0; i < n; i++) {
      const a = accounts[Math.floor(r() * accounts.length)], d = new Date(t0 + r() * (t1 - t0)).toISOString().slice(0, 10), k = r();
      const scale = a.cur === 'CDF' ? 2800 : a.cur === 'XAF' ? 600 : a.cur === 'EUR' ? 0.9 : 1;
      const id = 'x' + i.toString(36) + Math.floor(r() * 1e6).toString(36);
      if (k < 0.08) tx.push({ id, type: 'inc', amount: Math.round((200 + r() * 800) * scale * 100) / 100, date: d, acc: a.id, cat: r() < 0.7 ? 'salary' : 'activity', note: 'Revenu ' + i });
      else if (k < 0.12) { const b = accounts[Math.floor(r() * accounts.length)]; if (b.id === a.id) { tx.push({ id, type: 'exp', amount: 5 * scale, date: d, acc: a.id, cat: 'other', note: '' }); continue; }
        const amount = Math.round((10 + r() * 100) * scale * 100) / 100; tx.push({ id, type: 'trf', amount, date: d, acc: a.id, to: b.id, cat: 'transfer', note: 'Transfert', ...(b.cur !== a.cur ? { amountTo: Math.round(amount * 1.1 * 100) / 100 } : {}) }); }
      else tx.push({ id, type: 'exp', amount: Math.round((1 + r() * 60) * scale * 100) / 100, date: d, acc: a.id, cat: CATS[Math.floor(r() * CATS.length)], note: r() < 0.5 ? 'Achat ' + i : '' });
    }
    return { cfg, tx };
  }
  const api = { dataset, rng };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.GNSGen = api;
})(typeof self !== 'undefined' ? self : globalThis);
