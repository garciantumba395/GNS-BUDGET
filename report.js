/* Documents PDF de GNS Budget : rapport financier, relevé des opérations, dépenses par catégorie ou par compte.
   build(kind, c) construit le document (DOM) ; la page l'imprime seul (window.print), l'utilisateur choisit « Enregistrer au format PDF ».
   Rien n'est envoyé nulle part : le document est composé sur l'appareil à partir des données locales.
   Contexte c : { L, st, T, fmtC, loc, catName, nm, curOf, monthLong, monthName, dateStr, periodMonths, dcur, now }. */
(function (root) {
  'use strict';

  const KINDS = { full: 'rep.full', ops: 'rep.ops', cat: 'rep.cat', acc: 'rep.acc' };

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) e.append(k);
    return e;
  }

  /* Tableau : cols [{label, num}], rows [[cellule…]] (une cellule est un texte ou un nœud), foot : lignes de total. */
  function table(cols, rows, foot, caption) {
    const tr = (cells, th) => h('tr', {}, cells.map((v, i) => h(th ? 'th' : 'td', { class: cols[i] && cols[i].num ? 'n' : '', scope: th ? 'col' : null }, v)));
    return h('table', { class: 'r-t' },
      caption ? h('caption', { class: 'r-cap', text: caption }) : null,
      h('thead', {}, tr(cols.map(c => c.label), true)),
      h('tbody', {}, rows.map(r => tr(r))),
      foot && foot.length ? h('tfoot', {}, foot.map(r => tr(r))) : null);
  }

  const section = (n, title, ...body) => h('section', { class: 'r-sec' }, h('h2', { text: n + '. ' + title }), ...body);

  function ctxInfo(c) {
    const { L, st } = c;
    const months = c.periodMonths(), set = new Set(months), cur = c.dcur();
    const monthOf = t => String(t.date).slice(0, 7);
    const range = months.length === 1 ? c.monthLong(months[0]) : c.T('dash.range', { from: c.monthName(months[0]), to: c.monthName(months[months.length - 1]) });
    const txs = st.tx.filter(t => set.has(monthOf(t)));
    return { L, st, months, set, cur, monthOf, range, txs };
  }

  function head(c, info, title) {
    const made = c.now.toLocaleDateString(c.loc, { day: 'numeric', month: 'long', year: 'numeric' });
    const owner = ((info.st.cfg.profile || {}).name || '').trim();
    const meta = [[c.T('rep.period'), info.range], [c.T('rep.cur'), info.cur]];
    if (owner) meta.push([c.T('rep.owner'), owner]);
    meta.push([c.T('rep.count'), String(info.txs.length)]);
    return [
      h('div', { class: 'r-head' },
        h('img', { class: 'r-logo', src: 'logo-mark.png', alt: '', width: '44', height: '44' }),
        h('div', { class: 'r-brand' }, h('b', { text: 'GNS Budget' }), h('span', { text: c.T('rep.tagline') })),
        h('div', { class: 'r-made', text: c.T('rep.made', { date: made }) })),
      h('h1', { class: 'r-title', text: title }),
      h('dl', { class: 'r-meta' }, meta.map(([k, v]) => h('div', {}, h('dt', { text: k }), h('dd', { text: v })))),
    ];
  }

  const pct = (c, p) => new Intl.NumberFormat(c.loc, { maximumFractionDigits: p >= 0.1 ? 0 : 1 }).format(p * 100) + ' %';
  const fin = n => Number.isFinite(n);

  function alertText(c, a) {
    const fmt = n => c.fmtC(n, c.dcur());
    if (a.kind === 'low') return c.T('alert.low', { name: a.name, balance: c.fmtC(a.balance, a.cur), threshold: c.fmtC(a.threshold, a.cur) });
    return c.T(a.kind === 'over' ? 'alert.over' : 'alert.warn', { cat: c.catName(a.cat), spent: fmt(a.spent), budget: fmt(a.budget), pct: String(Math.round(a.pct * 100)) });
  }

  function opAmount(c, t) {
    const cur = c.curOf(t.acc), sign = t.type === 'inc' ? '+' : t.type === 'exp' ? '−' : '';
    let s = sign + c.fmtC(t.amount, cur);
    if (t.type === 'trf' && t.amountTo != null && c.curOf(t.to) !== cur) s += ' → ' + c.fmtC(t.amountTo, c.curOf(t.to));
    return s;
  }

  function topExpenses(c, info, n) {
    const { L, st } = info;
    return info.txs.filter(t => t.type === 'exp')
      .map(t => ({ t, v: L.conv(t.amount, c.curOf(t.acc), info.cur, st.cfg.rates) }))
      .sort((a, b) => (fin(b.v) ? b.v : -Infinity) - (fin(a.v) ? a.v : -Infinity) || a.t.id.localeCompare(b.t.id))
      .slice(0, n).map(x => x.t);
  }
  function topTable(c, info, n) {
    const rows = topExpenses(c, info, n);
    if (!rows.length) return h('p', { class: 'r-none', text: c.T('rep.noExp') });
    return table([{ label: c.T('rep.date') }, { label: c.T('rep.category') }, { label: c.T('rep.account') }, { label: c.T('rep.note') }, { label: c.T('rep.amount'), num: true }],
      rows.map(t => [c.dateStr(t.date), c.catName(t.cat), c.nm(t.acc), t.note || '', c.fmtC(t.amount, c.curOf(t.acc))]));
  }

  function breakdownTable(c, info, by, withBudget) {
    const b = info.L.breakdown(info.st.tx, info.st.cfg, info.months, by);
    const name = k => by === 'acc' ? c.nm(k) : c.catName(k);
    const cols = [{ label: c.T(by === 'acc' ? 'rep.account' : 'rep.category') }, { label: c.T('rep.amount') + ' (' + info.cur + ')', num: true }, { label: c.T('rep.share'), num: true }];
    if (withBudget) cols.push({ label: c.T('rep.budget'), num: true }, { label: c.T('rep.gap'), num: true });
    const rows = b.rows.map(r => {
      const bar = h('span', { class: 'r-bar' }, h('i', { style: 'width:' + Math.max(0, Math.min(100, r.pct * 100)).toFixed(1) + '%' }));
      const row = [name(r.key), c.fmtC(r.amount, info.cur), h('span', { class: 'r-share' }, pct(c, r.pct), bar)];
      if (withBudget) {
        const bud = +(info.st.cfg.budgets || {})[r.key] || 0;
        row.push(bud ? c.fmtC(bud, info.cur) : '—', bud ? c.fmtC(bud - r.amount, info.cur) : '—');
      }
      return row;
    });
    const foot = [[c.T('rep.totalRow'), c.fmtC(b.total, info.cur), '100 %'].concat(withBudget ? ['', ''] : [])];
    return { b, node: rows.length ? table(cols, rows, foot) : h('p', { class: 'r-none', text: c.T('rep.noExp') }) };
  }

  /* ---------- Rapport financier ---------- */
  function full(c, info) {
    const { L, st, cur } = info;
    const inc = L.sumConverted(info.txs.filter(t => t.type === 'inc'), st.cfg), exp = L.sumConverted(info.txs.filter(t => t.type === 'exp'), st.cfg);
    const totBud = Object.values(st.cfg.budgets || {}).reduce((s, v) => s + (+v || 0), 0);
    const single = info.months.length === 1;
    const summary = [[c.T('rep.inc'), c.fmtC(inc, cur)], [c.T('rep.exp'), c.fmtC(exp, cur)], [c.T('rep.net'), c.fmtC(inc - exp, cur)]];
    if (single && totBud) summary.push([c.T('tile.budgetLeft'), c.fmtC(totBud - exp, cur)]);
    summary.push([c.T('tile.total'), c.fmtC(L.totalBalance(st.cfg, st.tx), cur)]);

    const accs = st.cfg.accounts || [];
    const accRows = accs.map(a => {
      const bal = L.balance(a, st.tx), ac = c.curOf(a.id);
      return [a.name, c.T('kind.' + a.kind), ac, c.fmtC(bal, ac), c.fmtC(L.conv(bal, ac, cur, st.cfg.rates), cur)];
    });
    const sec = [];
    let n = 1;
    sec.push(section(n++, c.T('rep.s.summary'), h('div', { class: 'r-kpis' }, summary.map(([k, v]) => h('div', { class: 'r-kpi' }, h('small', { text: k }), h('b', { text: v }))))));
    sec.push(section(n++, c.T('rep.s.accounts'), accRows.length
      ? table([{ label: c.T('rep.account') }, { label: c.T('rep.type') }, { label: c.T('rep.curr') }, { label: c.T('rep.bal'), num: true }, { label: c.T('rep.equiv', { cur }), num: true }], accRows,
        [[c.T('rep.totalRow'), '', '', '', c.fmtC(L.totalBalance(st.cfg, st.tx), cur)]])
      : h('p', { class: 'r-none', text: c.T('rep.noAcc') })));
    const bd = breakdownTable(c, info, 'cat', single);
    sec.push(section(n++, c.T('rep.cat'), bd.node));

    const nm = st.period === 12 ? 12 : 6, hm = L.monthsBack(st.month, nm);
    const evo = hm.map(m => {
      const mt = st.tx.filter(t => info.monthOf(t) === m), i = L.sumConverted(mt.filter(t => t.type === 'inc'), st.cfg), e = L.sumConverted(mt.filter(t => t.type === 'exp'), st.cfg);
      return [c.monthLong(m), c.fmtC(i, cur), c.fmtC(e, cur), c.fmtC(i - e, cur)];
    });
    sec.push(section(n++, c.T('rep.s.trend'), table([{ label: c.T('rep.month') }, { label: c.T('rep.inc'), num: true }, { label: c.T('rep.exp'), num: true }, { label: c.T('rep.net'), num: true }], evo)));

    const alerts = L.alerts(st.cfg, st.tx, st.month);
    if (alerts.length) sec.push(section(n++, c.T('rep.s.alerts'), h('ul', { class: 'r-list' }, alerts.map(a => h('li', { text: alertText(c, a) })))));
    sec.push(section(n++, c.T('rep.s.top'), topTable(c, info, 5)));

    const missing = [inc, exp].some(v => !fin(v)) || bd.b.missing || accs.some(a => !fin(L.conv(L.balance(a, st.tx), c.curOf(a.id), cur, st.cfg.rates)));
    if (missing) sec.push(h('p', { class: 'r-note', text: c.T('rep.missing') }));
    return sec;
  }

  /* ---------- Relevé des opérations ---------- */
  function ops(c, info) {
    const { st } = info;
    const rows = [...info.txs].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const sec = [];
    if (!rows.length) { sec.push(h('p', { class: 'r-none', text: c.T('rep.noTx') })); return sec; }
    const label = { inc: c.T('tx.inc'), exp: c.T('tx.exp'), trf: c.T('tx.trf') };
    sec.push(section(1, c.T('rep.s.list'), table(
      [{ label: c.T('rep.date') }, { label: c.T('rep.kind') }, { label: c.T('rep.account') }, { label: c.T('rep.category') }, { label: c.T('rep.note') }, { label: c.T('rep.amount'), num: true }],
      rows.map(t => [c.dateStr(t.date), label[t.type] || t.type, t.type === 'trf' ? c.nm(t.acc) + ' → ' + c.nm(t.to) : c.nm(t.acc), t.type === 'trf' ? '—' : c.catName(t.cat), t.note || '', opAmount(c, t)]))));
    const byCur = new Map();
    for (const t of rows) {
      if (t.type === 'trf') continue;
      const cu = c.curOf(t.acc), o = byCur.get(cu) || { inc: 0, exp: 0 };
      o[t.type] += t.amount; byCur.set(cu, o);
    }
    if (byCur.size) sec.push(section(2, c.T('rep.s.totals'), table(
      [{ label: c.T('rep.curr') }, { label: c.T('rep.inc'), num: true }, { label: c.T('rep.exp'), num: true }, { label: c.T('rep.net'), num: true }],
      [...byCur].map(([cu, o]) => [cu, c.fmtC(o.inc, cu), c.fmtC(o.exp, cu), c.fmtC(o.inc - o.exp, cu)]))));
    return sec;
  }

  /* ---------- Dépenses par catégorie ou par compte ---------- */
  function spend(c, info, by) {
    const bd = breakdownTable(c, info, by, false);
    const sec = [section(1, c.T(by === 'acc' ? 'rep.acc' : 'rep.cat'), bd.node), section(2, c.T('rep.s.top'), topTable(c, info, 10))];
    if (bd.b.missing) sec.push(h('p', { class: 'r-note', text: c.T('rep.missing') }));
    return sec;
  }

  function titleOf(c, kind) { return c.T(KINDS[kind] || 'rep.full'); }

  function build(kind, c) {
    if (!KINDS[kind]) kind = 'full';
    const info = ctxInfo(c);
    const title = titleOf(c, kind);
    const body = kind === 'ops' ? ops(c, info) : kind === 'full' ? full(c, info) : spend(c, info, kind);
    return h('article', { class: 'r-doc', 'data-kind': kind }, head(c, info, title), body);
  }

  /* Nom de fichier proposé par le navigateur pour le PDF (il reprend le titre de la page). */
  function fileTitle(kind, c) {
    const info = ctxInfo(c);
    const slug = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const m = info.months;
    return 'GNS-Budget-' + slug(titleOf(c, kind)) + '-' + (m.length > 1 ? m[0] + '_' + m[m.length - 1] : m[0]);
  }

  /* Règles @page : pied de page avec le titre du document et la numérotation « Page X / Y ». */
  function pageCss(kind, c) {
    const info = ctxInfo(c);
    const q = s => '"' + String(s).replace(/[\\"]/g, ' ').replace(/[\r\n]+/g, ' ') + '"';
    const left = 'GNS Budget · ' + titleOf(c, kind) + ' · ' + info.range;
    const page = c.T('rep.page');
    return '@page{size:A4;margin:16mm 14mm 20mm;'
      + '@bottom-left{content:' + q(left) + ';font:8.5pt/1 sans-serif;color:#555}'
      + '@bottom-right{content:' + q(page + ' ') + ' counter(page) ' + q(' / ') + ' counter(pages);font:8.5pt/1 sans-serif;color:#555}}';
  }

  root.GNSReport = { build, fileTitle, pageCss, KINDS };
  if (typeof module === 'object' && module.exports) module.exports = root.GNSReport;
})(typeof self !== 'undefined' ? self : this);
