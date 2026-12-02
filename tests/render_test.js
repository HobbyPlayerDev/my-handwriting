// Tests the browser typesetter (js/render.js) in node with a synthetic sample file.
//   python tests/make_fixture.py out/fx.json && node tests/render_test.js out/fx.json
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const root = path.join(__dirname, '..');
const R = require(path.join(root, 'js', 'render.js'));
const FONT = require(path.join(root, 'js', 'fallback-font.js'));
const C = require(path.join(root, 'js', 'charsets.js'));
const I18N = require(path.join(root, 'js', 'i18n.js'));
for (const f of fs.readdirSync(path.join(root, 'js', 'lang'))) require(path.join(root, 'js', 'lang', f));
const file = process.argv[2] || path.join(root, 'out', 'fx.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));

let fails = 0, checks = 0;
function ok(cond, msg) { checks++; if (!cond) { fails++; console.log('FAIL ' + msg); } }
const plan = (gs, ch, o) => new R.Typesetter(gs, R.makeRng(1), Object.assign({ font: FONT }, o || {})).plan(ch);
const has = (p, kind) => Array.isArray(p) && (p[0] === kind || p.slice(1).some(x => Array.isArray(x) && (has(x, kind) || x.some(y => has(y, kind)))));

const gs = new R.GlyphSet(data.glyphs, data.metrics.scale);
ok(gs.total() > 100, 'samples loaded');

// 0a. "fit to text": a short page after [[pagebreak]] stays short
{
  const r = R.buildPages('one\ntwo\nthree\nfour\n[[pagebreak]]\nfive', gs, { page: 'auto', markdown: true, seed: 1, font: FONT });
  ok(r.pages.length === 2 && r.pages[1].h < r.pages[0].h * 0.6, 'fit to text: every page as high as its own lines (' + r.pages.map(p => p.h.toFixed(1)).join(' / ') + ')');
}
// 0. kerning: a straight stem keeps only its end points (simplify) - the next letter must not slide into it
{
  const bowl = (y0, y1, w) => { const p = []; for (let i = 0; i <= 24; i++) { const a = -Math.PI / 2 + Math.PI * i / 24; p.push(Math.round(100 + w * Math.cos(a)), Math.round((y0 + y1) / 2 + (y1 - y0) / 2 * Math.sin(a))); } return p; };
  const B = { strokes: [[100, 0, 100, 1000], bowl(1000, 520, 380), bowl(520, 0, 450)] };
  const pg = R.buildPages('BB', new R.GlyphSet({ B: [B, B, B] }, 1000), { variation: 0, seed: 1, page: 'auto', size: 5 }).pages[0];
  const right = Math.max(...pg.ink.slice(0, 3).flat().map(p => p[0])), stem = Math.min(...pg.ink[3].map(p => p[0]));
  ok(stem - right > 0.6, 'kerning: no overlap with a straight stem (BB): gap ' + (stem - right).toFixed(2) + ' mm');
}
const ALL = C.BASE.map(b => b.chars).join('') + C.LANG_ORDER.map(c => C.LANG[c]).join('');

// 1. every character of every group is in the fixture and is written from the own samples
for (const ch of new Set(ALL)) ok(gs.has(ch), 'fixture has ' + ch);
const own = R.buildPages(ALL, gs, { font: FONT, seed: 1 });
ok(own.missing.length === 0 && own.font.length === 0, 'all characters from own samples: missing ' + own.missing.join('') + ' font ' + own.font.join(''));

// 2. every language's special letters work with the standard handwriting only (no samples at all)
const empty = new R.GlyphSet({}, 1000);
for (const code of C.LANG_ORDER) {
  const r = R.buildPages(C.LANG[code], empty, { font: FONT, seed: 1 });
  ok(r.missing.length === 0 && r.pages[0].ink.length >= [...C.LANG[code]].length, code + ': letters without samples: ' + r.missing.join(''));
}
const allEmpty = R.buildPages(ALL, empty, { font: FONT, seed: 1 });
ok(allEmpty.missing.length === 0, 'no samples + standard handwriting: nothing missing (' + allEmpty.missing.join('') + ')');
const noFont = R.buildPages('Hallo', empty, { font: FONT, fallbackFont: false, seed: 1 });
ok(noFont.missing.length === 4 && noFont.pages[0].marks.length === 5, 'font switched off: red boxes');

// 3. every language's sample text and help example
for (const code of Object.keys(I18N.LANGS)) {
  const text = I18N.TABLES[code]['write.sample'];
  const res = R.buildPages(text, gs, { page: 'a4', size: 5, paper: 'lined', seed: 1, font: FONT });
  ok(res.missing.length === 0 && res.font.length === 0, code + ': sample text missing ' + res.missing.join(' '));
  ok(res.pages.length === 1 && res.pages[0].ink.length > 20, code + ': ink on page');
}

// 4. order: own samples first (also composed), then the standard handwriting, then approximations
const sub = {};
for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,!?-\'"') sub[ch] = data.glyphs[ch];
const gs2 = new R.GlyphSet(sub, 1000);
ok(plan(gs2, 'é')[0] === 'accent' && !has(plan(gs2, 'é'), 'f'), 'é = own e + accent');
ok(plan(gs2, 'ł')[0] === 'slash' && !has(plan(gs2, 'ł'), 'f'), 'ł = own l + slanted stroke');
ok(plan(gs2, '½')[0] === 'frac', '½ = own digits as fraction');
ok(plan(gs2, '¿')[0] === 'flip', '¿ = own ? turned');
ok(plan(gs2, '€')[0] === 'f', '€ from the standard handwriting, not "EUR"');
ok(JSON.stringify(plan(gs2, '€', { fallbackFont: false })) === JSON.stringify(['seq', [['g', 'E'], ['g', 'U'], ['g', 'R']]]), 'without font € = EUR');
ok(plan(gs2, 'ß')[0] === 'f', 'ß from the standard handwriting, not "ss"');
ok(plan(gs2, '„')[0] === 'seq', '„ = two own commas');
ok(plan(gs2, '£')[0] === 'f', '£ from the standard handwriting');
ok(plan(new R.GlyphSet({ l: data.glyphs.l }, 1000), 'é')[0] === 'f' || has(plan(new R.GlyphSet({ l: data.glyphs.l }, 1000), 'é'), 'f'), 'é without own e uses the font');
const onlyCaps = {}; for (const ch of 'ABCQ') onlyCaps[ch] = data.glyphs[ch];
ok(plan(new R.GlyphSet(onlyCaps, 1000), 'q')[0] === 'f', 'q: font letter beats a scaled capital');
ok(plan(new R.GlyphSet(onlyCaps, 1000), 'q', { fallbackFont: false })[0] === 't', 'q without font: scaled capital');
const fb = R.buildPages('¿Qué? Łódź ½ [[3/7]] „x“ ß Ω', gs2, { seed: 2, font: FONT });
ok(fb.missing.join('') === 'Ω', 'only Ω missing (no font has it), got: ' + fb.missing.join(' '));
ok(fb.pages[0].marks.length === 1, 'one red box');
ok(fb.font.join('') === 'ß', 'font characters reported: ' + fb.font.join(''));
ok(plan(gs2, '“')[0] === 'g', '“ = own straight quote (composed from own samples first)');

// 5. standard handwriting is fitted to the writer: size and slant
// (the fixture is made of horizontal hatch lines, so the slant test uses single straight strokes)
const slanted = {};
for (const ch of 'lIi1t') slanted[ch] = [0, 1, 2].map(i => ({ id: ch + i, strokes: [[100, 0, 100 + 200 + i * 10, 1000 + i * 50]] }));
const gs3 = new R.GlyphSet(slanted, 1000);
ok(Math.abs(gs3.slant - 0.2) < 0.05, 'slant measured: ' + gs3.slant.toFixed(3));
const big = {}; for (const ch of 'HEIXO') big[ch] = data.glyphs[ch].map(s => ({ id: s.id, strokes: s.strokes.map(st => st.map(v => Math.round(v * 1.3))) }));
ok(Math.abs(new R.GlyphSet(big, 1000).cap - 1.3) < 0.08, 'cap height measured');

// 6. Markdown blocks and page breaks
const md = '# Title\n\n- one\n  - nested\n1. first\n> quote\n---\nText **bold** and `code`\n[[pagebreak]]\nPage two';
const mres = R.buildPages(md, gs, { markdown: true, seed: 3, font: FONT });
ok(mres.pages.length === 2, 'page break makes 2 pages: ' + mres.pages.length);
ok(R.parseBlock('# Title', true).scale > 1.4 && R.parseBlock('# Title', true).underline, 'heading 1: bigger + underlined');
ok(R.parseBlock('## Sub', true).scale > 1.2 && !R.parseBlock('## Sub', true).underline, 'heading 2');
ok(R.parseBlock('- x', true).bullet === '-' && R.parseBlock('  - x', true).indent > R.parseBlock('- x', true).indent, 'lists + nesting');
ok(R.parseBlock('12. x', true).bullet === '12.', 'numbered list');
ok(R.parseBlock('---', true).rule && R.parseBlock('[[pagebreak]]', false).pagebreak, 'rule + page break');
ok(R.parseBlock('a **b** `c`', true).text === 'a b c', 'emphasis markers removed');
ok(R.parseBlock('# not a heading', false).text === '# not a heading', 'without Markdown nothing changes');
const plain = R.buildPages('# x', gs, { seed: 3 }), mdx = R.buildPages('# x', gs, { seed: 3, markdown: true });
ok(plain.pages[0].ink.length > mdx.pages[0].ink.length - 1, 'without Markdown "#" is written');

// 7. layout details: wrapping with hanging indent, reproducible seeds, pagination, sizes, alignment
const wrap = R.buildPages('- ' + 'word '.repeat(60), gs, { markdown: true, seed: 1 });
const lefts = []; wrap.pages[0].ink.forEach(st => lefts.push(st[0][0]));
ok(wrap.lines >= 3, 'long list item wraps: ' + wrap.lines + ' lines');
const a = R.buildPages('Hallo Welt', gs, { seed: 5 }), b = R.buildPages('Hallo Welt', gs, { seed: 5 }), c = R.buildPages('Hallo Welt', gs, { seed: 6 });
ok(JSON.stringify(a.pages) === JSON.stringify(b.pages), 'reproducible with seed');
ok(JSON.stringify(a.pages) !== JSON.stringify(c.pages), 'other seed differs');
const long = R.buildPages('Zeile\n'.repeat(80), gs, { page: 'a5', size: 6, seed: 1 });
ok(long.pages.length >= 3 && long.pages[0].w === 148, 'A5 pages: ' + long.pages.length);
ok(R.buildPages('x', gs, { page: 'letter' }).pages[0].w === 215.9, 'US Letter');
const auto = R.buildPages('Kurz', gs, { page: 'auto', width: 100, seed: 1 });
ok(auto.pages[0].w === 100 && auto.pages[0].h < 40, 'auto page small: ' + auto.pages[0].h.toFixed(1));
const autoBreak = R.buildPages('a\n[[pagebreak]]\nb', gs, { page: 'auto', width: 100, seed: 1 });
ok(autoBreak.pages.length === 2, 'page break with auto size');
const right = R.buildPages('Rechts', gs, { page: 'a4', align: 'right', seed: 1 });
const maxX = Math.max(...right.pages[0].ink.flat().map(p => p[0]));
ok(maxX > 180 && maxX < 191, 'right aligned ends near the margin: ' + maxX.toFixed(1));
ok(R.buildPages('Kariert', gs, { paper: 'grid', seed: 1 }).pages[0].rules.length > 90, 'grid lines');
ok(R.buildPages('', gs, {}).pages.length === 1, 'empty text = one empty page');

// 8. SVG
const svg = R.toSVG(a.pages[0], { color: 'red', size: 5 });
ok(svg.startsWith('<?xml') && svg.includes('#b3261e') && svg.trim().endsWith('</svg>'), 'svg');
ok(!R.toSVG(a.pages[0], { transparent: true }).includes('<rect'), 'transparent svg has no background');

// 9. PDF (plain + compressed): offsets, streams
function checkPdf(buf, label) {
  const s = buf.toString('latin1');
  const sx = +s.match(/startxref\n(\d+)\n%%EOF\n$/)[1];
  ok(s.slice(sx, sx + 5) === 'xref\n', label + ' startxref');
  const lines = s.slice(sx).split('\n'), n = +lines[1].split(' ')[1];
  for (let i = 1; i < n; i++) { const off = +lines[2 + i].slice(0, 10); ok(s.slice(off).startsWith(i + ' 0 obj'), label + ' offset ' + i); }
  for (const m of s.matchAll(/<< \/Length (\d+)( \/Filter \/FlateDecode)? >>\nstream\n/g)) {
    const st = m.index + m[0].length, len = +m[1];
    ok(s.slice(st + len, st + len + 10) === '\nendstream', label + ' stream length');
    const body = m[2] ? zlib.inflateSync(buf.subarray(st, st + len)).toString('latin1') : s.slice(st, st + len);
    ok(/ RG /.test(body), label + ' stream content');
  }
}
checkPdf(Buffer.from(R.toPDF(long.pages, {}), 'latin1'), 'pdf');
// broken numbers from an edited file must not become NaN coordinates
for (const bad of [{ size: 'abc' }, { variation: 'x' }, { margin: 'q', page: 'auto', width: NaN }]) {
  const pg = R.buildPages('Hi', gs, Object.assign({ seed: 1, font: FONT }, bad)).pages[0];
  ok(pg.ink.length && pg.ink.every(s => s.every(p => isFinite(p[0]) && isFinite(p[1]))), 'no NaN with ' + JSON.stringify(bad));
}
// one long paragraph must stay linear (charsToItems once joined the whole rest for every character)
{
  const t0 = Date.now(), para = 'Lorem ipsum dolor sit amet. '.repeat(800);
  const r = R.buildPages(para, gs, { seed: 1, font: FONT });
  ok(r.pages.length > 10 && Date.now() - t0 < 15000, 'long paragraph: ' + r.pages.length + ' pages in ' + (Date.now() - t0) + ' ms');
  const multi = new R.GlyphSet(Object.assign({}, data.glyphs, { 'ab': data.glyphs.a }), data.metrics.scale);
  const items = new R.Typesetter(multi, R.makeRng(1), { font: FONT }).charsToItems('xaby');
  ok(items.some(it => it[0] === 'g' && it[1] === 'ab'), 'multi-character key still found');
}
// nothing sticks out of the page: margin 0 with slant/tremor/pen width once cut off the left of "0" and "1"
{
  // the rule keepInside keeps: 0.5 mm of air between the page edge and the ink, the ink being the stroke
  // centre plus half the widest pen of this page (pen 7.5 % of the size x the largest pressure factor)
  const half = (pg, size) => size * 0.075 * Math.max(1, ...(pg.inkW || [1])) / 2;
  const inside = (pg, size, sides) => pg.ink.every(s => s.every(p => {
    const h = half(pg, size) - 1e-6;
    return p[0] - h >= 0.5 && p[1] - h >= 0.5 && (sides === 'lt' || (p[0] + h <= pg.w - 0.5 && p[1] + h <= pg.h - 0.5));
  }));
  let moved = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const o = { page: 'auto', width: 30, margin: 0, size: 8, variation: 2, realism: true, seed, font: FONT, paper: seed % 2 ? 'lined' : 'grid' };
    const pg = R.buildPages(String(seed % 10) + '01', gs, o).pages[0];
    ok(inside(pg, 8), 'margin 0, seed ' + seed + ': ink inside the page');
    ok(pg.inkBox && pg.inkBox[0] >= 0.49 && pg.inkBox[2] <= pg.w, 'ink box seed ' + seed);
    if (pg.w > 30) moved++;
  }
  ok(moved > 0, 'margin 0: the page grew for overhanging ink (' + moved + ' of 40)');
  const a4 = R.buildPages('0'.repeat(60), gs, { page: 'a4', margin: 0, size: 8, variation: 2, realism: true, seed: 3, font: FONT }).pages[0];
  ok(a4.w === 210 && a4.h === 297 && inside(a4, 8), 'A4 with margin 0: page size kept, all ink inside');
  // a full line on a fixed page with margin 0, many seeds and wide letters: inside on every side
  let wideOk = 0;
  for (let seed = 1; seed <= 15; seed++) {
    const pgs = R.buildPages('W0mW0m '.repeat(40), gs, { page: 'a5', margin: 0, size: 8, variation: 2, realism: true, seed, font: FONT }).pages;
    if (pgs.every(p => p.w === 148 && inside(p, 8))) wideOk++;
  }
  ok(wideOk === 15, 'full lines on A5 with margin 0: inside on every side (' + wideOk + ' of 15)');
  const normal = R.buildPages('Hallo', gs, { page: 'a4', seed: 1, font: FONT }).pages[0];
  ok(normal.inkBox[0] > 15, 'normal margins: nothing moved');
}
// 12. the standard handwriting adapts to the writer (Style) and is not bent the same way everywhere
{
  const line = (x0, y0, x1, y1) => { const p = []; for (let i = 0; i <= 10; i++) p.push(Math.round(x0 + (x1 - x0) * i / 10), Math.round(y0 + (y1 - y0) * i / 10)); return p; };
  const one = (strokes, id) => [{ id: id || 'a', strokes }];
  // leaning letters (top 0.25 to the right), small x-height, short ascender, deep descender, wide n
  const lean = { l: one([line(100, 0, 300, 800)], 'l1'), H: one([line(100, 0, 350, 1000), line(600, 0, 850, 1000), line(160, 500, 760, 500)]),
                 a: one([line(100, 0, 220, 480), line(220, 480, 420, 480), line(420, 480, 300, 0)]),
                 p: one([line(100, -400, 300, 450), line(300, 450, 500, 300)]),
                 n: one([line(100, 0, 220, 480), line(220, 480, 900, 480), line(900, 480, 780, 0)]) };
  const sg = new R.GlyphSet(lean, 1000), st = new R.Style(sg, new R.FontSet(FONT));
  ok(st.slant > 0.12 && st.slant < 0.3, 'style: slant learned from a few letters (' + st.slant.toFixed(3) + ')');
  ok(Math.abs(st.xh - 0.48) < 0.03 && Math.abs(st.asc - 0.8) < 0.03 && Math.abs(st.desc + 0.4) < 0.03, 'style: x-height ' + st.xh.toFixed(2) + ', ascender ' + st.asc.toFixed(2) + ', descender ' + st.desc.toFixed(2));
  const wideSet = new R.GlyphSet({ n: lean.n, H: one([line(100, 0, 100, 1000), line(1100, 0, 1100, 1000), line(100, 500, 1100, 500)]) }, 1000);
  const wst = new R.Style(wideSet, new R.FontSet(FONT));
  ok(wst.wide > 1.25 && st.wide < 1.1, 'style: wide letters make the font wider (' + wst.wide.toFixed(2) + ', mixed ' + st.wide.toFixed(2) + ')');
  const none = new R.Style(new R.GlyphSet({}, 1000), new R.FontSet(FONT));
  ok(Math.abs(none.slant - 0.03) < 1e-9 && none.wide === 1 && none.sd === 0.05, 'style without samples: the usual values');
  // font letters fitted: x and k reach the writer's x-height and ascender
  const ts = new R.Typesetter(sg, R.makeRng(5), { font: FONT, variation: 0 });
  const bx = ts.fontBox('x'), bk = ts.fontBox('k'), bq = ts.fontBox('q');
  ok(Math.abs(bx.ymax - 0.48) < 0.06 && Math.abs(bk.ymax - 0.8) < 0.07 && Math.abs(bq.ymin + 0.4) < 0.07,
     'font letters in the writer\'s heights: x ' + bx.ymax.toFixed(2) + ', k ' + bk.ymax.toFixed(2) + ', q ' + bq.ymin.toFixed(2));
  // not one slant for all: letters lean differently, and the same letter differs a little each time
  const t2 = new R.Typesetter(new R.GlyphSet({}, 1000), R.makeRng(3), { font: FONT, variation: 1 });
  const slants = 'nmhuHNLITE'.split('').map(c => R.slantOf(t2.fontBox(c).ink));
  const sp = Math.max(...slants) - Math.min(...slants);
  ok(sp > 0.06, 'standard letters lean differently: ' + slants.map(v => v.toFixed(2)).join(' '));
  const nn = Array.from({ length: 12 }, () => R.slantOf(t2.fontBox('n').ink)), spn = Math.max(...nn) - Math.min(...nn);
  ok(spn > 0.02 && spn < sp * 1.5, 'the same letter varies a little each time (' + spn.toFixed(3) + ')');
  // habits: the same for one handwriting (every document), different for another handwriting
  const h1 = JSON.stringify(st.habit('e')), h2 = JSON.stringify(new R.Style(new R.GlyphSet(lean, 1000), new R.FontSet(FONT)).habit('e'));
  const other = Object.assign({}, lean, { a: one(lean.a[0].strokes, '0') });
  const more = Object.assign({}, lean, { A: [{ id: '00', created: 5, strokes: lean.H[0].strokes }] });
  const hOf = g => JSON.stringify(new R.Style(new R.GlyphSet(g, 1000), new R.FontSet(FONT)).habit('e'));
  ok(h1 === h2 && hOf(other) !== h1 && hOf(more) === h1, 'habits: stable per handwriting and while letters are added, different between handwritings');
  // only small letters: a capital made from the own s matches the font capitals beside it
  const lows = { s: one([line(100, 0, 400, 560)]), o: one([line(100, 0, 100, 560)]), a: one([line(100, 0, 300, 560)]) };
  const tl = new R.Typesetter(new R.GlyphSet(lows, 1000), R.makeRng(2), { font: FONT, variation: 0 });
  const bS = tl.boxFor(tl.plan('S')), bH = tl.boxFor(tl.plan('H'));
  ok(tl.plan('S')[0] === 't' && Math.abs(bS.ymax - bH.ymax) < 0.08, 'S from the own s as tall as the font H (' + bS.ymax.toFixed(2) + ' vs ' + bH.ymax.toFixed(2) + ')');
  ok(R.hash32('ab:ł') === 3068461270 && R.hash32('😀') === 3409036472, 'hash32 (same value as in Python): ' + R.hash32('ab:ł'));
  // a small letter that is only a smaller capital: the own capital beats the font
  ok(JSON.stringify(plan(new R.GlyphSet({ O: one([line(0, 0, 0, 1000)]) }, 1000), 'o')) === JSON.stringify(['t', ['g', 'O'], 0.62, 0]), 'o from the own O even with the font');
  ok(plan(new R.GlyphSet({ O: one([line(0, 0, 0, 1000)]) }, 1000), 'p')[0] === 'f', 'p still from the font');
  const lo = R.buildPages('o x', new R.GlyphSet({ X: one([line(0, 0, 500, 1000), line(500, 0, 0, 1000)]) }, 1000), { font: FONT, seed: 1 });
  ok(lo.font.join('') === 'o', 'x from the own X, o from the font: ' + lo.font.join(''));
}
// 13. the app's line width (Settings) reaches the documents: SVG/PDF/canvas pen
{
  const pg = R.buildPages('Hallo', gs, { seed: 1, font: FONT, size: 6 }).pages[0];
  const sw = o => R.toSVG(pg, Object.assign({ size: 6 }, o)).match(/stroke-width="([\d.]+)"/g).map(s => +s.split('"')[1]);
  ok(Math.abs(R.penWidth({ size: 6, line: 200 }) - 0.9) < 1e-9 && R.penWidth({ size: 6 }) === R.penWidth({ size: 6, line: 'x' }), 'line width: 200 % = double pen, broken value = normal');
  ok(Math.max(...sw({ line: 200 })) > Math.max(...sw({})) * 1.9 && Math.max(...sw({ line: 50 })) < Math.max(...sw({})) * 0.6, 'line width in the SVG');
  const pdfW = o => (R.toPDF([pg], Object.assign({ size: 6 }, o)).match(/RG ([\d.]+) w 1 J/) || [0, 0])[1];
  ok(Math.abs(pdfW({ line: 200 }) - 0.9 * 72 / 25.4) < 0.01 && Math.abs(pdfW({}) - 0.45 * 72 / 25.4) < 0.01, 'line width in the PDF (' + pdfW({}) + ' -> ' + pdfW({ line: 200 }) + ' pt)');
}
R.toPDFBlob(long.pages, { color: 'black' }).then(blob => blob.arrayBuffer()).then(ab => {
  const buf = Buffer.from(ab);
  checkPdf(buf, 'pdf-z');
  ok(buf.length < R.toPDF(long.pages, {}).length, 'compressed is smaller');
  console.log((fails ? 'FAILED ' + fails : 'OK') + ' - ' + checks + ' checks');
  process.exit(fails ? 1 : 0);
});
