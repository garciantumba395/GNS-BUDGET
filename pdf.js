/* Générateur PDF de GNS Budget, sans dépendance : dessine le document décrit par GNSReport.model() en fichier PDF.
   Sert dans l'APK, où window.print() n'existe pas. Polices standard du PDF (Helvetica, jeu WinAnsi : accents français inclus),
   mise en page A4, tableaux qui se coupent d'une page à l'autre avec leur en-tête répété, pied « Page X / Y ».
   render(model, { logo: { jpeg: Uint8Array, w, h } }) → Uint8Array. Aucune donnée ne sort de l'appareil. */
(function (root) {
  'use strict';

  const PW = 595.28, PH = 841.89, M = 40, FOOT = 34;
  const GREEN = [0.059, 0.42, 0.31], INK = [0.07, 0.07, 0.07], GREY = [0.33, 0.35, 0.38], LINE = [0.835, 0.847, 0.863], ZEBRA = [0.969, 0.973, 0.976], PANEL = [0.953, 0.957, 0.965];

  /* Largeurs Helvetica / Helvetica-Bold (AFM) pour les codes 32 à 126, en 1/1000 d'em. */
  const REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];

  /* Texte → codes WinAnsi (une chaîne dont chaque caractère est un octet). Les espaces insécables et fines des formats
     de nombres deviennent des espaces ; ce qui n'existe pas dans la police devient « ? » ou un équivalent simple. */
  const WIN = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
  function enc(str) {
    let out = '';
    for (const ch of String(str == null ? '' : str).normalize('NFC')) {
      const cp = ch.codePointAt(0);
      if (cp === 0x202f || cp === 0xa0 || cp === 0x2009 || cp === 0x2007 || cp === 0x2002 || cp === 0x2003) out += ' ';
      else if (cp === 0x2212 || cp === 0x2010 || cp === 0x2011) out += '-';
      else if (cp === 0x2192) out += '->';
      else if (cp === 0x2190) out += '<-';
      else if (cp === 0x200e || cp === 0x200f || cp === 0xfeff || cp === 0x200b) continue;
      else if (cp < 32 || cp === 127) out += ' ';
      else if (cp < 128 || (cp >= 0xa0 && cp <= 0xff)) out += String.fromCharCode(cp);
      else if (WIN[ch]) out += String.fromCharCode(WIN[ch]);
      else out += '?';
    }
    return out;
  }
  const base = c => { const d = String.fromCharCode(c).normalize('NFD')[0]; const k = d.charCodeAt(0); return k >= 32 && k <= 126 ? k : 63; };
  function charW(code, bold) {
    if (code >= 32 && code <= 126) return (bold ? BOLD : REG)[code - 32];
    if (code === 0x95) return 350;
    if (code === 0x96) return 556;
    if (code === 0x97) return 1000;
    if (code === 0x80) return 556;
    if (code === 0xab || code === 0xbb) return 556;
    if (code === 0xb7) return 278;
    if (code === 0x9c) return bold ? 944 : 944;
    if (code >= 0xc0) { if (code === 0xc6 || code === 0xe6) return 1000; if (code === 0xdf) return 611; return (bold ? BOLD : REG)[base(code) - 32]; }
    return 556;
  }
  const width = (s, size, bold) => { let w = 0; for (let i = 0; i < s.length; i++) w += charW(s.charCodeAt(i), bold); return w * size / 1000; };

  /* Coupe un texte (déjà encodé) en lignes de largeur max ; un mot trop long est coupé au caractère. */
  function wrap(s, size, bold, max) {
    const lines = [];
    for (const para of s.split('\n')) {
      let cur = '';
      for (const word of para.split(' ')) {
        const tryS = cur ? cur + ' ' + word : word;
        if (width(tryS, size, bold) <= max) { cur = tryS; continue; }
        if (cur) { lines.push(cur); cur = ''; }
        let w = word;
        while (width(w, size, bold) > max && w.length > 1) {
          let n = w.length - 1;
          while (n > 1 && width(w.slice(0, n), size, bold) > max) n--;
          lines.push(w.slice(0, n)); w = w.slice(n);
        }
        cur = w;
      }
      lines.push(cur);
    }
    return lines;
  }

  const num = n => (Math.round(n * 100) / 100).toString();
  const rgb = c => c.map(v => v.toFixed(3)).join(' ');
  const esc = s => s.replace(/[\\()]/g, m => '\\' + m);

  function render(model, opts) {
    opts = opts || {};
    const logo = opts.logo && opts.logo.jpeg && opts.logo.jpeg.length ? opts.logo : null;
    const pages = [];
    let ops, y;
    const newPage = () => { ops = []; pages.push(ops); y = PH - M; };
    const fill = c => ops.push(rgb(c) + ' rg');
    const stroke = c => ops.push(rgb(c) + ' RG');
    const rect = (x, yb, w, h, c) => { fill(c); ops.push(`${num(x)} ${num(yb)} ${num(w)} ${num(h)} re f`); };
    const hline = (x1, x2, yy, c, lw) => { stroke(c); ops.push(`${lw} w ${num(x1)} ${num(yy)} m ${num(x2)} ${num(yy)} l S`); };
    function text(s, x, yb, size, bold, c, align, w) {
      if (!s) return;
      const tw = width(s, size, bold);
      const xx = align === 'r' ? x + w - tw : align === 'c' ? x + (w - tw) / 2 : x;
      fill(c);
      ops.push(`BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${num(xx)} ${num(yb)} Td (${esc(s)}) Tj ET`);
    }
    const CW = PW - 2 * M, bottom = M + FOOT;
    const ensure = h => { if (y - h < bottom) newPage(); };

    newPage();
    // En-tête : logo, marque, date d'établissement, filet vert
    const lh = 40;
    if (logo) ops.push(`q ${lh} 0 0 ${lh} ${M} ${num(y - lh)} cm /Im1 Do Q`);
    const tx = M + (logo ? lh + 10 : 0);
    text(enc('GNS Budget'), tx, y - 17, 18, true, INK);
    text(enc(model.tagline), tx, y - 31, 9, false, GREY);
    text(enc(model.made), M, y - 17, 9, false, GREY, 'r', CW);
    y -= lh + 8;
    hline(M, PW - M, y, GREEN, 2);
    y -= 26;
    // Titre et bloc de métadonnées
    text(enc(model.title), M, y, 20, true, INK);
    y -= 14;
    const meta = model.meta, cols = Math.min(4, meta.length), cw = CW / cols;
    const vls = meta.map(([, v]) => wrap(enc(v), 10, true, cw - 14).slice(0, 2));
    const rowH = r => 30 + (Math.max(0, ...vls.slice(r * cols, r * cols + cols).map(l => l.length - 1)) * 12);
    const metaRows = Math.ceil(meta.length / cols);
    let mh = 12; for (let r = 0; r < metaRows; r++) mh += rowH(r);
    rect(M, y - mh, CW, mh, PANEL);
    let ry = y - 18;
    for (let r = 0; r < metaRows; r++) {
      meta.slice(r * cols, r * cols + cols).forEach(([k], j) => {
        const cx = M + 10 + j * cw;
        text(enc(String(k).toLocaleUpperCase()), cx, ry, 7, false, GREY);
        vls[r * cols + j].forEach((l, q) => text(l, cx, ry - 12 - q * 12, 10, true, INK));
      });
      ry -= rowH(r);
    }
    y -= mh + 22;

    for (const sec of model.sections) {
      if (sec.title) { ensure(70); text(enc(sec.title), M, y - 11, 13, true, INK); y -= 17; hline(M, PW - M, y, LINE, 0.75); y -= 10; }
      for (const b of sec.blocks) {
        if (b.t === 'none' || b.t === 'note') {
          const ls = wrap(enc(b.text), 9.5, false, CW);
          ensure(ls.length * 13 + 8);
          ls.forEach(l => { text(l, M, y - 10, 9.5, false, GREY); y -= 13; });
          y -= 8;
        } else if (b.t === 'list') {
          for (const it of b.items) {
            const ls = wrap(enc(it), 10, false, CW - 14);
            ensure(ls.length * 14 + 2);
            text('-', M + 2, y - 10, 10, true, GREEN);
            ls.forEach(l => { text(l, M + 14, y - 10, 10, false, INK); y -= 14; });
            y -= 2;
          }
          y -= 8;
        } else if (b.t === 'kpis') {
          const n = b.items.length, per = Math.min(3, n), gap = 8, kw = (CW - gap * (per - 1)) / per, kh = 46;
          for (let i = 0; i < n; i += per) {
            ensure(kh + gap);
            b.items.slice(i, i + per).forEach(([k, v], j) => {
              const kx = M + j * (kw + gap);
              stroke(LINE); ops.push(`0.75 w ${num(kx)} ${num(y - kh)} ${num(kw)} ${num(kh)} re S`);
              text(wrap(enc(k), 8.5, false, kw - 16)[0], kx + 8, y - 15, 8.5, false, GREY);
              let sz = 14; const vs = enc(v); while (sz > 8 && width(vs, sz, true) > kw - 16) sz -= 0.5;
              text(vs, kx + 8, y - 34, sz, true, INK);
            });
            y -= kh + gap;
          }
          y -= 10;
        } else if (b.t === 'table') drawTable(b);
      }
    }

    function drawTable(b) {
      const PADX = 6, PADY = 4.5, SZ = 9, BAR = 44;
      const cell = v => typeof v === 'object' && v ? v : { text: v };
      const all = [b.cols.map(c => ({ text: c.label })), ...b.rows.map(r => r.map(cell)), ...b.foot.map(r => r.map(cell))];
      const n = b.cols.length;
      const nat = b.cols.map((c, i) => {
        let w = 0;
        all.forEach((r, ri) => { const x = r[i]; if (!x) return; w = Math.max(w, width(enc(x.text), SZ, ri === 0 || ri > b.rows.length) + (x.bar != null ? BAR + 8 : 0)); });
        return w + 2 * PADX;
      });
      // Largeur minimale d'une colonne de texte : son plus long mot (pas de coupure au milieu d'une date ou d'un nom court).
      const minW = b.cols.map((c, i) => {
        if (c.num) return nat[i];
        let w = 0;
        all.forEach((r, ri) => { const x = r[i]; if (!x) return; for (const word of enc(x.text).split(/[ \n]/)) w = Math.max(w, width(word, SZ, ri === 0 || ri > b.rows.length)); });
        return Math.min(nat[i], w + 2 * PADX + 1);
      });
      const widths = nat.slice();
      const total = nat.reduce((a, c) => a + c, 0);
      if (total <= CW) {
        const wt = b.cols.map(c => c.num ? 0.35 : 1), sw = wt.reduce((s, v) => s + v, 0);
        b.cols.forEach((c, i) => { widths[i] = nat[i] + (CW - total) * wt[i] / sw; });
      } else {
        const sumMin = minW.reduce((s, v) => s + v, 0);
        if (sumMin >= CW) { const k = CW / sumMin; b.cols.forEach((c, i) => { widths[i] = minW[i] * k; }); }
        else {
          const grow = nat.map((v, i) => v - minW[i]), sg = grow.reduce((s, v) => s + v, 0) || 1, room = CW - sumMin;
          b.cols.forEach((c, i) => { widths[i] = minW[i] + room * grow[i] / sg; });
        }
      }
      const xs = []; let acc = M; widths.forEach(w => { xs.push(acc); acc += w; });

      const layout = (r, bold) => {
        const lines = r.map((x, i) => { const c = x || { text: '' }; return wrap(enc(c.text), SZ, bold, widths[i] - 2 * PADX - (c.bar != null ? BAR + 6 : 0)); });
        return { lines, h: Math.max(...lines.map(l => l.length)) * (SZ + 3) + 2 * PADY };
      };
      const drawRow = (r, lay, bold, o) => {
        const top = y;
        if (o.bg) rect(M, top - lay.h, CW, lay.h, o.bg);
        r.forEach((x, i) => {
          const c = x || { text: '' }, num = b.cols[i].num, inner = widths[i] - 2 * PADX;
          lay.lines[i].forEach((l, k) => {
            const ty = top - PADY - SZ + 1 - k * (SZ + 3);
            const barW = c.bar != null ? BAR + 6 : 0;
            if (num) text(l, xs[i] + PADX, ty, SZ, bold, o.color, 'r', inner - barW); else text(l, xs[i] + PADX, ty, SZ, bold, o.color);
          });
          if (c.bar != null) {
            const bx = xs[i] + widths[i] - PADX - BAR, by = top - PADY - SZ + 1;
            rect(bx, by - 0.5, BAR, 5, [0.89, 0.9, 0.91]); rect(bx, by - 0.5, Math.max(1, BAR * c.bar), 5, GREEN);
          }
        });
        y -= lay.h;
        if (o.line) hline(M, PW - M, y, o.line, o.lw || 0.5);
      };
      const head = layout(all[0], true);
      const headRow = () => drawRow(all[0], head, true, { bg: GREEN, color: [1, 1, 1] });
      const bodyRows = b.rows.map(r => ({ r: r.map(cell), lay: null }));
      bodyRows.forEach(o => { o.lay = layout(o.r, false); });
      ensure(head.h + (bodyRows[0] ? bodyRows[0].lay.h : 0) + 6);
      headRow();
      bodyRows.forEach((o, i) => {
        if (y - o.lay.h < bottom) { newPage(); headRow(); }
        drawRow(o.r, o.lay, false, { bg: i % 2 ? ZEBRA : null, color: INK, line: LINE });
      });
      b.foot.forEach(r => {
        const rr = r.map(cell), lay = layout(rr, true);
        if (y - lay.h < bottom) { newPage(); headRow(); }
        hline(M, PW - M, y, INK, 1.2);
        drawRow(rr, lay, true, { color: INK });
      });
      y -= 18;
    }

    // Pieds de page : titre du document à gauche, « Page X / Y » à droite
    const total = pages.length;
    pages.forEach((p, i) => {
      ops = p;
      hline(M, PW - M, M + 14, LINE, 0.5);
      text(wrap(enc(model.footer.left), 8, false, CW - 90)[0], M, M, 8, false, GREY);
      text(enc(model.footer.page + ' ' + (i + 1) + ' / ' + total), M, M, 8, false, GREY, 'r', CW);
    });
    return assemble(pages.map(p => p.join('\n')), model, logo);
  }

  /* Assemblage du fichier : objets, table des références, trailer. */
  function assemble(streams, model, logo) {
    const parts = [], offs = [];
    let len = 0;
    const push = d => { const u = typeof d === 'string' ? Uint8Array.from(d, ch => ch.charCodeAt(0) & 255) : d; parts.push(u); len += u.length; };
    const obj = (n, body) => { offs[n] = len; push(n + ' 0 obj\n'); push(body); push('\nendobj\n'); };
    const np = streams.length, imgId = logo ? 5 : 0, first = logo ? 6 : 5;
    push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Count ' + np + ' /Kids [' + streams.map((_, i) => (first + 2 * i) + ' 0 R').join(' ') + '] >>');
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    if (logo) {
      offs[5] = len; push('5 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + logo.w + ' /Height ' + logo.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + logo.jpeg.length + ' >>\nstream\n');
      push(logo.jpeg); push('\nendstream\nendobj\n');
    }
    const res = '<< /Font << /F1 3 0 R /F2 4 0 R >>' + (logo ? ' /XObject << /Im1 5 0 R >>' : '') + ' >>';
    streams.forEach((s, i) => {
      const pid = first + 2 * i, cid = pid + 1;
      obj(pid, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + num(PW) + ' ' + num(PH) + '] /Resources ' + res + ' /Contents ' + cid + ' 0 R >>');
      obj(cid, '<< /Length ' + s.length + ' >>\nstream\n' + s + '\nendstream');
    });
    const infoId = first + 2 * np;
    const d = new Date(), p2 = v => String(v).padStart(2, '0');
    obj(infoId, '<< /Title (' + esc(enc(model.title + ' - GNS Budget')) + ') /Producer (GNS Budget) /Creator (GNS Budget) /CreationDate (D:' + d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes()) + p2(d.getUTCSeconds()) + 'Z) >>');
    const xref = len, count = infoId + 1;
    let x = 'xref\n0 ' + count + '\n0000000000 65535 f \n';
    for (let i = 1; i < count; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
    push(x + 'trailer\n<< /Size ' + count + ' /Root 1 0 R /Info ' + infoId + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    const out = new Uint8Array(len); let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  root.GNSPdf = { render, enc, width };
  if (typeof module === 'object' && module.exports) module.exports = root.GNSPdf;
})(typeof self !== 'undefined' ? self : this);
