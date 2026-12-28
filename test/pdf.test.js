/* Générateur PDF (pdf.js) : structure du fichier, accents, pagination, pied de page, tolérance aux valeurs inattendues. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../pdf.js');

const model = (rows, extra = {}) => ({
  title: 'Relevé des opérations', tagline: 'Suivi de budget personnel', made: 'Établi le 28 décembre 2026',
  meta: [['Période', 'décembre 2026'], ['Devise', 'USD'], ['Titulaire', 'Jean'], ['Opérations', String(rows.length)]],
  footer: { left: 'GNS Budget · Relevé · décembre 2026', page: 'Page' },
  sections: [{ title: '1. Liste', blocks: [{ t: 'table', cols: [{ label: 'Date' }, { label: 'Note' }, { label: 'Montant', num: true }], rows, foot: [['Total', '', '1 234,50 $US']] }] }, ...(extra.sections || [])],
});
const latin = u8 => Buffer.from(u8).toString('latin1');

test('pdf : fichier bien formé (en-tête, table des références exacte, fin de fichier, métadonnées)', () => {
  const u8 = P.render(model([['01/12/2026', 'Marché', '-5,00 $US']]));
  const s = latin(u8);
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.match(s, /%%EOF\s*$/);
  const startx = +s.match(/startxref\n(\d+)\n%%EOF/)[1];
  assert.ok(s.slice(startx).startsWith('xref'), 'startxref pointe sur la table');
  const n = +s.match(/xref\n0 (\d+)\n/)[1];
  const offs = [...s.slice(startx).matchAll(/(\d{10}) 00000 n /g)].map(m => +m[1]);
  assert.equal(offs.length, n - 1);
  offs.forEach((o, i) => assert.ok(s.slice(o).startsWith((i + 1) + ' 0 obj'), 'objet ' + (i + 1) + ' à son décalage'));
  assert.match(s, /\/Title \(Relev\xe9 des op\xe9rations - GNS Budget\)/);
  assert.match(s, /\/Count 1 /);
});

test('pdf : accents, espaces fines des nombres, flèches, caractères inconnus', () => {
  assert.equal(P.enc('é à ç œ € « »'), 'é à ç \x9c \x80 « »');
  assert.equal(P.enc('1\u202f234,50\u00a0$US'), '1 234,50 $US');
  assert.equal(P.enc('A \u2192 B \u2212 C'), 'A -> B - C');
  assert.equal(P.enc('日本'), '??');
  assert.equal(P.enc('a(b)\\c').length, 6);
  assert.ok(P.width('Total', 10, true) > P.width('Total', 10, false));
  assert.ok(Math.abs(P.width('Hello', 10, false) - (722 + 556 + 222 + 222 + 556) * 10 / 1000) < 1e-9);
});

test('pdf : parenthèses et barres obliques dans le texte ne cassent pas le fichier', () => {
  const u8 = P.render(model([['01/12/2026', 'a (b) \\ c ) (', '1']]));
  const s = latin(u8);
  assert.ok(s.includes('a \\(b\\) \\\\ c \\) \\('));
});

test('pdf : beaucoup de lignes → plusieurs pages, en-tête de tableau répété, pied « Page X / Y » exact', () => {
  const rows = Array.from({ length: 200 }, (_, i) => ['01/12/2026', 'Opération numéro ' + i + ' avec un libellé assez long pour passer à la ligne dans une cellule étroite du tableau', '-' + i + ',00 $US']);
  const u8 = P.render(model(rows));
  const s = latin(u8);
  const pages = +s.match(/\/Count (\d+)/)[1];
  assert.ok(pages >= 5, 'pages : ' + pages);
  for (let i = 1; i <= pages; i++) assert.ok(s.includes('(Page ' + i + ' / ' + pages + ')'), 'pied page ' + i);
  assert.equal((s.match(/\(Date\) Tj/g) || []).length, pages, 'en-tête du tableau répété sur chaque page');
  assert.equal((s.match(/\(Total\) Tj/g) || []).length, 1);
});

test('pdf : modèle vide, valeurs inattendues (null, nombre, très long mot) sans exception', () => {
  assert.doesNotThrow(() => P.render(model([])));
  const odd = [[null, 42, 'x'.repeat(400)], [undefined, '', '\u0000\u202f']];
  const u8 = P.render(model(odd));
  assert.ok(latin(u8).startsWith('%PDF'));
  const kp = P.render(model([], { sections: [{ title: 'Alertes', blocks: [{ t: 'kpis', items: [['Revenus', '1 800,00 $US'], ['Dépenses', '9'.repeat(40)]] }, { t: 'list', items: ['Budget presque atteint : 90 %'] }, { t: 'note', text: 'Un taux manque' }, { t: 'none', text: 'Aucune dépense' }] }, { title: null, blocks: [{ t: 'note', text: 'fin' }] }] }));
  assert.ok(latin(kp).includes('(Alertes) Tj'));
});

test('pdf : logo JPEG incorporé tel quel', () => {
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
  const u8 = P.render(model([['a', 'b', 'c']]), { logo: { jpeg, w: 96, h: 96 } });
  const s = latin(u8);
  assert.match(s, /\/Subtype \/Image \/Width 96 \/Height 96 .*\/Filter \/DCTDecode \/Length 10 >>\nstream\n\xff\xd8\xff\xe0\x01\x02\x03\x04\xff\xd9\nendstream/);
  assert.ok(s.includes('/Im1 Do'));
  const startx = +s.match(/startxref\n(\d+)/)[1];
  [...s.slice(startx).matchAll(/(\d{10}) 00000 n /g)].forEach((m, i) => assert.ok(s.slice(+m[1]).startsWith((i + 1) + ' 0 obj')));
});

test('pdf : lisible par un lecteur PDF réel (poppler) quand il est installé', t => {
  try { execFileSync('pdfinfo', ['-v'], { stdio: 'ignore' }); } catch (e) { t.skip('poppler absent'); return; }
  const rows = Array.from({ length: 90 }, (_, i) => ['0' + (1 + i % 9) + '/12/2026', 'Déjeuner équipe « très » long ' + i, '-' + i + ',00 $US']);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gns-pdf-')), 'r.pdf');
  fs.writeFileSync(f, P.render(model(rows)));
  const info = execFileSync('pdfinfo', [f]).toString();
  assert.match(info, /Pages:\s+[2-9]/);
  assert.match(info, /Title:\s+Relevé des opérations - GNS Budget/);
  assert.match(info, /Page size:\s+595/);
  const txt = execFileSync('pdftotext', ['-layout', f, '-']).toString();
  assert.ok(txt.includes('Relevé des opérations') && txt.includes('Déjeuner équipe « très » long 0'));
  assert.match(txt, /Page 1 \/ \d+/);
  assert.match(txt, /Total\s+1 234,50 \$US/);
});
