/* Documents PDF de GNS Budget : rapport financier, relevé des opérations, dépenses par catégorie ou par compte.
   model(kind, c) décrit le document (données pures) ; build() le met en DOM pour l'impression navigateur (window.print),
   et pdf.js le dessine en fichier PDF dans l'APK (pas d'impression en WebView). Un seul contenu, deux rendus.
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

  /* Blocs du modèle : table (cols [{label, num}], rows [[cellule]], foot), kpis, list, none, note.
     Une cellule est un texte ou { text, bar } (barre de proportion 0–1). */
  const table = (cols, rows, foot) => ({ t: 'table', cols, rows, foot: foot || [] });
  const none = text => ({ t: 'none', text });
  const section = (n, title, ...blocks) => ({ title: n + '. ' + title, blocks });

  function ctxInfo(c) {
    const { L, st } = c;
    const months = c.periodMonths(), set = new Set(months), cur = c.dcur();
    const monthOf = t => String(t.date).slice(0, 7);
    const range = months.length === 1 ? c.monthLong(months[0]) : c.T('dash.range', { from: c.monthName(months[0]), to: c.monthName(months[months.length - 1]) });
    const txs = st.tx.filter(t => set.has(monthOf(t)));
    return { L, st, months, set, cur, monthOf, range, txs };
  }

  function headInfo(c, info) {
    const made = c.now.toLocaleDateString(c.loc, { day: 'numeric', month: 'long', year: 'numeric' });
    const owner = ((info.st.cfg.profile || {}).name || '').trim();
    const meta = [[c.T('rep.period'), info.range], [c.T('rep.cur'), info.cur]];
    if (owner) meta.push([c.T('rep.owner'), owner]);
    meta.push([c.T('rep.count'), String(info.txs.length)]);
    return { made: c.T('rep.made', { date: made }), tagline: c.T('rep.tagline'), meta };
  }

  const pct = (c, p) => new Intl.NumberFormat(c.loc, { maximumFractionDigits: p >= 0.1 ? 0 : 1 }).format(p * 100) + ' %';
  const fin = n => Number.isFinite(n);

  function alertText(c, a) {
    const fmt = n => c.fmtC(n, c.dcur());
    if (a.kind === 'low') return c.T('alert.low', { name: a.name, balance: c.fmtC(a.balance, a.cur), threshold: c.fmtC(a.threshold, a.cur) });
    return c.T(a.kind === 'over' ? 'alert.over' : 'alert.warn', { cat: c.catName(a.cat), spent: fmt(a.spent), budget: fmt(a.budget), pct: String(Math.round(a.pct * 100)) });
  }

  /* Encadré « Taux de change utilisés » : une ligne par devise étrangère présente dans le document (comptes ou opérations de la période),
     avec le taux effectivement appliqué, son origine (en ligne / saisi à la main) et, si un taux vient d'Internet, la date et la source.
     Renvoie null quand tout est dans une seule devise (aucune conversion, donc rien à justifier). */
  function ratesBlocks(c, info) {
    const { L, st, cur } = info, cfg = st.cfg;
    const used = new Set((cfg.accounts || []).map(a => c.curOf(a.id)));
    for (const t of info.txs) used.add(c.curOf(t.acc));
    used.delete(cur);
    if (!used.size) return null;
    const nf = v => new Intl.NumberFormat(c.loc, { maximumFractionDigits: v >= 100 ? 0 : v >= 1 ? 2 : 4 }).format(v);
    const src = k => (cfg.rateSrc || {})[k] === 'online';
    const rows = [], online = [];
    for (const x of [...used].sort()) {
      const r = L.conv(1, x, cur, cfg.rates);
      if (!fin(r) || r <= 0) { rows.push([x + ' → ' + cur, c.T('rep.rate.none'), '—']); continue; }
      const flip = r < 1;   // on écrit toujours « 1 (monnaie forte) = N (monnaie faible) » : lisible, sans « 0,0004 »
      const pair = flip ? '1 ' + cur + ' = ' + nf(1 / r) + ' ' + x : '1 ' + x + ' = ' + nf(r) + ' ' + cur;
      const keys = [x, cur].filter(k => k !== 'USD');   // le taux de chaque devise est stocké face au dollar
      const isOnline = keys.length > 0 && keys.every(src);
      if (isOnline) online.push(1);
      rows.push([x + ' → ' + cur, pair, c.T(isOnline ? 'rep.rate.online' : 'rep.rate.manual')]);
    }
    const blocks = [table([{ label: c.T('rep.rate.conv') }, { label: c.T('rep.rate.rate') }, { label: c.T('rep.rate.origin') }], rows)];
    const m = cfg.ratesMeta;
    if (online.length && m && m.at) {
      const when = new Date(m.at).toLocaleDateString(c.loc, { day: 'numeric', month: 'long', year: 'numeric' });
      blocks.push({ t: 'note', text: c.T('rep.rate.meta', { date: when, src: m.src || '—' }) });
    }
    return blocks;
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
    if (!rows.length) return none(c.T('rep.noExp'));
    return table([{ label: c.T('rep.date') }, { label: c.T('rep.category') }, { label: c.T('rep.account') }, { label: c.T('rep.note') }, { label: c.T('rep.amount'), num: true }],
      rows.map(t => [c.dateStr(t.date), c.catName(t.cat), c.nm(t.acc), t.note || '', c.fmtC(t.amount, c.curOf(t.acc))]));
  }

  function breakdownTable(c, info, by, withBudget) {
    const b = info.L.breakdown(info.st.tx, info.st.cfg, info.months, by);
    const name = k => by === 'acc' ? c.nm(k) : c.catName(k);
    const cols = [{ label: c.T(by === 'acc' ? 'rep.account' : 'rep.category') }, { label: c.T('rep.amount') + ' (' + info.cur + ')', num: true }, { label: c.T('rep.share'), num: true }];
    if (withBudget) cols.push({ label: c.T('rep.budget'), num: true }, { label: c.T('rep.gap'), num: true });
    const rows = b.rows.map(r => {
      const row = [name(r.key), c.fmtC(r.amount, info.cur), { text: pct(c, r.pct), bar: Math.max(0, Math.min(1, r.pct)) }];
      if (withBudget) {
        const bud = +(info.st.cfg.budgets || {})[r.key] || 0;
        row.push(bud ? c.fmtC(bud, info.cur) : '—', bud ? c.fmtC(bud - r.amount, info.cur) : '—');
      }
      return row;
    });
    const foot = [[c.T('rep.totalRow'), c.fmtC(b.total, info.cur), '100 %'].concat(withBudget ? ['', ''] : [])];
    return { b, node: rows.length ? table(cols, rows, foot) : none(c.T('rep.noExp')) };
  }

  /* ---------- Rapport financier ---------- */
  function full(c, info) {
    const { L, st, cur } = info;
    const inc = L.sumConverted(info.txs.filter(t => t.type === 'inc'), st.cfg), exp = L.sumConverted(info.txs.filter(t => t.type === 'exp'), st.cfg);
    const totBud = L.monthBudget(st.cfg);   // budget global s'il existe, sinon somme des budgets par catégorie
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
    sec.push(section(n++, c.T('rep.s.summary'), { t: 'kpis', items: summary }));
    sec.push(section(n++, c.T('rep.s.accounts'), accRows.length
      ? table([{ label: c.T('rep.account') }, { label: c.T('rep.type') }, { label: c.T('rep.curr') }, { label: c.T('rep.bal'), num: true }, { label: c.T('rep.equiv', { cur }), num: true }], accRows,
        [[c.T('rep.totalRow'), '', '', '', c.fmtC(L.totalBalance(st.cfg, st.tx), cur)]])
      : none(c.T('rep.noAcc'))));
    const bd = breakdownTable(c, info, 'cat', single);
    sec.push(section(n++, c.T('rep.cat'), bd.node));

    const nm = st.period === 12 ? 12 : 6, hm = L.monthsBack(st.month, nm);
    const evo = hm.map(m => {
      const mt = st.tx.filter(t => info.monthOf(t) === m), i = L.sumConverted(mt.filter(t => t.type === 'inc'), st.cfg), e = L.sumConverted(mt.filter(t => t.type === 'exp'), st.cfg);
      return [c.monthLong(m), c.fmtC(i, cur), c.fmtC(e, cur), c.fmtC(i - e, cur)];
    });
    sec.push(section(n++, c.T('rep.s.trend'), table([{ label: c.T('rep.month') }, { label: c.T('rep.inc'), num: true }, { label: c.T('rep.exp'), num: true }, { label: c.T('rep.net'), num: true }], evo)));

    const alerts = L.alerts(st.cfg, st.tx, st.month);
    if (alerts.length) sec.push(section(n++, c.T('rep.s.alerts'), { t: 'list', items: alerts.map(a => alertText(c, a)) }));
    sec.push(section(n++, c.T('rep.s.top'), topTable(c, info, 5)));

    const dsum = L.debtSummary(st.cfg, L.localIso(c.now));
    const drows = dsum.people.flatMap(p => p.debts.filter(x => x.s.remaining > 0).map(x => [p.name, c.T('debt.' + x.d.dir), c.fmtC(x.s.remaining, x.d.cur), x.d.due ? c.dateStr(x.d.due) : c.T('rep.debt.noDue')]));
    if (drows.length) {
      sec.push(section(n++, c.T('rep.s.debts'),
        { t: 'kpis', items: [[c.T('rep.debt.owedToMe'), c.fmtC(dsum.lent, cur)], [c.T('rep.debt.iOwe'), c.fmtC(dsum.borrowed, cur)], [c.T('rep.debt.net'), c.fmtC(dsum.net, cur)]] },
        table([{ label: c.T('rep.debt.who') }, { label: c.T('rep.debt.dir') }, { label: c.T('rep.debt.rem'), num: true }, { label: c.T('rep.debt.due') }], drows)));
      if (dsum.missing.length) sec.push({ title: null, blocks: [{ t: 'note', text: c.T('rep.missing') }] });
    }
    const rb = ratesBlocks(c, info);
    if (rb) sec.push(section(n++, c.T('rep.s.rates'), ...rb));
    const missing = [inc, exp].some(v => !fin(v)) || bd.b.missing || accs.some(a => !fin(L.conv(L.balance(a, st.tx), c.curOf(a.id), cur, st.cfg.rates)));
    if (missing) sec.push({ title: null, blocks: [{ t: 'note', text: c.T('rep.missing') }] });
    return sec;
  }

  /* ---------- Relevé des opérations ---------- */
  function ops(c, info) {
    const { st } = info;
    const rows = [...info.txs].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const sec = [];
    if (!rows.length) { sec.push({ title: null, blocks: [none(c.T('rep.noTx'))] }); return sec; }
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
    const rb = ratesBlocks(c, info);
    if (rb) sec.push(section(3, c.T('rep.s.rates'), ...rb));
    if (bd.b.missing) sec.push({ title: null, blocks: [{ t: 'note', text: c.T('rep.missing') }] });
    return sec;
  }

  function titleOf(c, kind) { return c.T(KINDS[kind] || 'rep.full'); }

  function rangeOf(c) { return ctxInfo(c).range; }

  /* Le document sous forme de données (titre, méta, sections, pied de page, nom de fichier). */
  function model(kind, c) {
    if (!KINDS[kind]) kind = 'full';
    const info = ctxInfo(c);
    const title = titleOf(c, kind);
    const sections = kind === 'ops' ? ops(c, info) : kind === 'full' ? full(c, info) : spend(c, info, kind);
    const hd = headInfo(c, info);
    return { kind, title, made: hd.made, tagline: hd.tagline, meta: hd.meta, sections,
      footer: { left: 'GNS Budget · ' + title + ' · ' + info.range, page: c.T('rep.page') }, file: fileTitle(kind, c) };
  }

  /* Rendu DOM, pour l'impression par le navigateur. */
  function blockDom(b) {
    if (b.t === 'none') return h('p', { class: 'r-none', text: b.text });
    if (b.t === 'note') return h('p', { class: 'r-note', text: b.text });
    if (b.t === 'list') return h('ul', { class: 'r-list' }, b.items.map(x => h('li', { text: x })));
    if (b.t === 'kpis') return h('div', { class: 'r-kpis' }, b.items.map(([k, v]) => h('div', { class: 'r-kpi' }, h('small', { text: k }), h('b', { text: v }))));
    const cell = v => typeof v === 'object' && v ? h('span', { class: 'r-share' }, v.text, h('span', { class: 'r-bar' }, h('i', { style: 'width:' + (v.bar * 100).toFixed(1) + '%' }))) : v;
    const tr = (cells, th) => h('tr', {}, cells.map((v, i) => h(th ? 'th' : 'td', { class: b.cols[i] && b.cols[i].num ? 'n' : '', scope: th ? 'col' : null }, cell(v))));
    return h('table', { class: 'r-t' },
      h('thead', {}, tr(b.cols.map(c => c.label), true)),
      h('tbody', {}, b.rows.map(r => tr(r))),
      b.foot.length ? h('tfoot', {}, b.foot.map(r => tr(r))) : null);
  }
  function build(kind, c) {
    const m = model(kind, c);
    return h('article', { class: 'r-doc', 'data-kind': m.kind },
      h('div', { class: 'r-head' },
        h('img', { class: 'r-logo', src: 'logo-mark.png', alt: '', width: '44', height: '44' }),
        h('div', { class: 'r-brand' }, h('b', { text: 'GNS Budget' }), h('span', { text: m.tagline })),
        h('div', { class: 'r-made', text: m.made })),
      h('h1', { class: 'r-title', text: m.title }),
      h('dl', { class: 'r-meta' }, m.meta.map(([k, v]) => h('div', {}, h('dt', { text: k }), h('dd', { text: v })))),
      m.sections.map(sec => h('section', { class: 'r-sec' }, sec.title ? h('h2', { text: sec.title }) : null, sec.blocks.map(blockDom))));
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

  root.GNSReport = { model, build, fileTitle, pageCss, KINDS };
  if (typeof module === 'object' && module.exports) module.exports = root.GNSReport;
})(typeof self !== 'undefined' ? self : this);
