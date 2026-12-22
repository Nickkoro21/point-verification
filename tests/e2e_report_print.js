// Point Verification: how the accuracy report of compare.html prints. AGPL-3.0-or-later
// Usage: node tests/e2e_report_print.js      (needs puppeteer-core, pdfjs-dist 3 and Edge or Chrome; no network)
// It builds reports with the page itself (the demo data, and polygon maps with labels written here: 3 to 22 classes, 1 to 4
// interpreters, short and long class names), prints each one as the print dialog does and reads the PDF back: number of pages,
// how full they are, headings, tables and rows at the page breaks, the text of the whole report, one page orientation.
// node tests/e2e_report_print.js three own      only these parts (demo, small, three, large, names, left, many, own)
// PV_FIREFOX    Firefox prints the same files too (default: the usual place on Windows, skipped when it is not there; "no" skips it).
//               Firefox does not know every rule for page breaks, so what holds here must hold in both browsers.
// PV_REPORT_OWN a folder with the files of a real test (A/ and B/, found by the endings that the app gives them, see part 4); without it
//               part 4 is skipped. PV_REPORT_OWN_MAP is the map of A.
// PV_PRINT_OUT  where the reports and PDFs go (default tests/_shots/report_print).
const puppeteer = require('puppeteer-core');
const say = [console.log, console.warn]; console.log = console.warn = () => {};      // pdf.js says that it cannot draw in Node; only the text is read here
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
[console.log, console.warn] = say;
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = path.resolve(process.env.PV_PRINT_OUT || ROOT + '/tests/_shots/report_print').replace(/\\/g, '/');
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const FOX = process.env.PV_FIREFOX || 'C:/Program Files/Mozilla Firefox/firefox.exe';
const PT_MM = 25.4 / 72, TOP = 17, BOTTOM = 16;      // the page margins of the report, millimetres
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), lap = (m) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's  ' + m);
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
/* text without spaces, bullets and ligatures, so the words of the document and of the PDF can be compared */
const norm = (s) => String(s).normalize('NFKC').replace(/[\s\u00ad\u200b\u2022]+/g, '');

/* ---- inputs written here: a polygon map of squares, a stratified sample, labels with errors, project records ---- */
const rng = (s) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
function inputs(name, classes, interps, perClass, unclear) {
  const dir = OUT + '/in_' + name, r = rng(7), n = classes.length, side = 0.002, feats = [], pts = [], files = [];
  fs.mkdirSync(dir, { recursive: true });
  for (let j = 0; j < 6; j++) for (let i = 0; i < 9; i++) { const k = (i + 4 * j) % n, x = 22 + i * side, y = 37 + j * side; feats.push({ type: 'Feature', properties: { landcover: classes[k] }, geometry: { type: 'Polygon', coordinates: [[[x, y], [x + side, y], [x + side, y + side], [x, y + side], [x, y]]] } }); }
  fs.writeFileSync(dir + '/map.geojson', JSON.stringify({ type: 'FeatureCollection', features: feats }));
  classes.forEach((c, k) => { const own = feats.filter((f) => f.properties.landcover === c); for (let q = 0; q < perClass; q++) { const b = own[q % own.length].geometry.coordinates[0][0]; pts.push({ id: 'P' + String(pts.length + 1).padStart(3, '0'), k, x: (b[0] + side * (0.1 + 0.8 * r())).toFixed(6), y: (b[1] + side * (0.1 + 0.8 * r())).toFixed(6) }); } });
  interps.forEach((who, w) => {
    const rows = pts.map((p, o) => { const e = r(), lab = e < unclear ? 'Unclear' : e < 0.3 + 0.05 * w ? classes[Math.floor(r() * n)] : classes[p.k]; return [p.id, lab, ['low', 'medium', 'high'][Math.floor(r() * 3)], '2026-12-20T16:06:57.145Z', who, o + 1, '', p.x, p.y, 'EPSG:4326'].join(','); });
    fs.writeFileSync(dir + '/' + who + '_labels.csv', 'point_id,label,confidence,timestamp_utc,interpreter_id,order,note,x,y,crs\r\n' + rows.join('\r\n') + '\r\n');
    fs.writeFileSync(dir + '/' + who + '_record.json', JSON.stringify({ kind: 'point-verification-record', app: 'Point Verification', version: '0.4.5', exported: '2026-12-20T16:13:23.916Z', interpreter_id: who, seed: 4711, points: { total: pts.length, labelled_set: pts.length, outside_raster: [], on_nodata: [], without_coordinates: [] },
      project: { kind: 'point-verification-project', raster: { name: 'image_of_the_test.tif' }, points: { name: 'points.csv', format: 'CSV', sha256: 'ab'.repeat(32), crs: { code: '4326', def: '+proj=longlat +datum=WGS84 +no_defs', name: 'WGS 84 (geographic)', source: 'from the crs column of the file', units: 'degree' } },
        views: ['rgb', 'cir', 'ndvi'], mags: [4, 1, 0.25], lo: 2, hi: 98, classes: classes.map((c, i) => ({ name: c, key: String(i + 1) })), unclear: true } }));
    files.push(dir + '/' + who + '_labels.csv', dir + '/' + who + '_record.json');
  });
  return { map: dir + '/map.geojson', field: 'landcover', files, n: interps.length };
}
const LONG = ['Broadleaved deciduous forest', 'Needleleaved evergreen forest', 'Sclerophyllous shrubland', 'Permanent herbaceous wetland', 'Irrigated arable land', 'Olive groves and orchards', 'Discontinuous urban fabric', 'Transport infrastructure', 'Bare rock and sparse vegetation', 'Inland water bodies', 'Shadow or unclassified'];
const JOINED = ['Broad_leaved_deciduous_forest', 'Coniferous_evergreen_forest_closed', 'Transitional_woodland_shrub', 'Sclerophyllous_vegetation_dense', 'Permanently_irrigated_land', 'Olive_groves_traditional', 'Discontinuous_urban_fabric_low_density', 'Industrial_or_commercial_units', 'Sparsely_vegetated_areas', 'Water_bodies'];
const SEVEN = ['Tree cover', 'Shrubland', 'Grassland', 'Cropland', 'Built-up', 'Bare or sparse', 'Water'];

/* ---- the PDF as text: every page with its body (what lies between the margins), in the order it was drawn; the slanted word of a
   watermark does not count ---- */
async function readPdf(file) {
  const d = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise, out = [];
  for (let i = 1; i <= d.numPages; i++) {
    const p = await d.getPage(i), v = p.getViewport({ scale: 1 }), t = await p.getTextContent();
    const body = t.items.filter((q) => q.str.trim() && (Math.abs(q.transform[0]) < 0.01 || Math.abs(q.transform[1]) < 0.01)).map((q) => ({ s: q.str, x: q.transform[4], y: q.transform[5] })).filter((q) => q.y * PT_MM > BOTTOM - 1 && (v.height - q.y) * PT_MM > TOP - 1);
    const low = body.length ? Math.min.apply(null, body.map((q) => q.y)) : v.height;
    out.push({ w: Math.round(v.width), h: Math.round(v.height), text: norm(body.map((q) => q.s).join('')), lastLine: norm(body.filter((q) => q.y < low + 2).map((q) => q.s).join('')),
      full: Math.round(100 * (v.height * PT_MM - TOP - low * PT_MM) / (v.height * PT_MM - TOP - BOTTOM)) });
  }
  return out;
}
/* what the document holds, read from the report itself */
const readDoc = (pg) => pg.evaluate(() => {
  const T = (e) => e.textContent, all = (q, r) => Array.from((r || document).querySelectorAll(q)), pr = (e) => !e.closest('.runhead,.runfoot,.band');
  return {
    heads: all('h2,h3').map(T), figure: document.getElementById('sec-figure') ? all('#sec-figure h2,#sec-figure .fp-t,#sec-figure .fp-c,#sec-figure .caption,#sec-figure .srcline').map(T) : [],
    words: all('h1,h2,h3,p,li,.tile,.verdict p,.facts div,.fkey span').filter(pr).map(T), credits: T(document.getElementById('sec-credits').querySelector('p')),
    blocks: all('.keep').filter((b) => !b.matches('table')).map((b) => all('h2,h3,p,li,th > span,tbody tr', b).map(T)),     // the parts of every box that must stay whole
    tables: all('table').map((t) => ({ head: t.tHead ? T(t.tHead) : '', rows: all('tr:not(.flow)', t.tBodies[0]).map(T), flow: all('tr.flow .ids', t).map((c) => T(c).split(', ')), whole: !!t.closest('.keep') || t.classList.contains('keep'), two: t.classList.contains('two') })),
    interps: all('.tile .lab').filter((e) => T(e).startsWith('Overall accuracy')).length, wide: all('section.wide').length, classes: new Set(all('.cm td.rowh').map(T)).size - 1, up: all('.cm.up').length
  };
});
/* the colour in front of the headings of every interpreter section: on paper the colour of that interpreter, nothing on screen or in other sections */
async function headColours(pg) {
  const read = () => pg.evaluate(() => {
    const own = Array.from(document.querySelectorAll('section[id^="sec-interp-"]')), dot = (h) => { const c = getComputedStyle(h, '::before'); return c.content === 'none' || c.content === 'normal' ? '' : c.backgroundColor; };
    return { own: own.map((s) => ({ ink: getComputedStyle(s.querySelector('.panel')).borderLeftColor, dots: Array.from(s.querySelectorAll('h2,h3')).map(dot) })), rest: Array.from(document.querySelectorAll('h2,h3')).filter((h) => !own.includes(h.closest('section'))).map(dot) };
  });
  const screen = await read(); await pg.emulateMediaType('print'); const paper = await read(); await pg.emulateMediaType(null);
  return { n: paper.own.length, heads: paper.own.reduce((a, o) => a + o.dots.length, 0), ok: paper.own.every((o) => o.dots.length > 0 && o.dots.every((d) => d === o.ink)) && new Set(paper.own.map((o) => o.ink)).size === paper.own.length && paper.rest.every((d) => !d) && screen.own.every((o) => o.dots.every((d) => !d)) };
}
/* a matrix breaks no class name inside a word (neither above the columns nor in front of the rows; after "-" and "_" it may), and no figure
   leaves its cell; read with the print rules on */
async function matrixFits(pg) {
  await pg.emulateMediaType('print');
  const r = await pg.evaluate(() => {
    document.body.style.width = document.querySelector('section.wide .cm') ? '269mm' : '182mm';
    const cut = new Set(), over = [];
    document.querySelectorAll('table.cm').forEach((t) => {
      t.querySelectorAll('thead th span,tbody td.rowh').forEach((s) => { const up = s.matches('.up span'), walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT); let n;      // <wbr> splits a name into several texts
        while ((n = walk.nextNode())) { const node = n; node.data.replace(/[^\s_-]+[_-]*/g, (w, i) => { const g = document.createRange(); g.setStart(node, i); g.setEnd(node, i + w.length); const lines = new Set(Array.from(g.getClientRects()).map((q) => Math.round(up ? q.left : q.top))); if (lines.size > 1) cut.add(w); }); } });
      t.querySelectorAll('tbody td:not(.rowh)').forEach((d) => { if (d.scrollWidth > d.clientWidth + 1) over.push(d.textContent); });
    });
    document.body.style.width = '';
    return { cut: Array.from(cut), over: over.length, n: document.querySelectorAll('table.cm').length };
  });
  await pg.emulateMediaType(null);
  return r;
}
/* the page (or pages) that hold a text */
const pagesOf = (P, text) => { const t = norm(text); return P.map((p, i) => (p.text.includes(t) ? i : -1)).filter((i) => i >= 0); };
/* everything a printed report must keep to; most: the largest number of pages, sparse: how full a page must be (percent), the last one apart */
function judge(tag, P, D, most, sparse) {
  const all = P.map((p) => p.text).join(''), n = P.length;
  check(n <= most, tag + ': ' + n + ' pages (at most ' + most + '), full to ' + P.map((p) => p.full).join(', ') + ' %');
  const turned = P.map((p) => p.w > p.h), free = P.map((p, i) => ({ i, full: p.full })).filter((p) => p.i < n - 1 && turned[p.i] === turned[p.i + 1] && p.full < sparse);
  check(!free.length, tag + ': no page is less than ' + sparse + ' % full, the last one apart' + (free.length ? ' | page ' + free.map((p) => p.i + 1 + ' (' + p.full + ' %)').join(', ') : ''));
  const turn = D.classes > 16;
  check(turn ? turned.some(Boolean) && !turned[0] : !turned.some(Boolean) && !D.wide, tag + ': ' + (turn ? D.classes + ' classes, so the matrices have landscape pages' : (turned.some(Boolean) ? turned.filter(Boolean).length + ' landscape pages' : 'every page is portrait') + ', with ' + D.classes + ' classes in the matrices') + (P.every((p) => Math.abs(Math.min(p.w, p.h) - 595) < 2 && Math.abs(Math.max(p.w, p.h) - 842) < 2) ? ', A4' : ', NOT A4'));
  const heads = new Set(D.heads.concat(D.tables.map((t) => t.head).filter(Boolean)).map(norm)), alone = P.map((p, i) => [i, p.lastLine]).filter(([, l]) => heads.has(l) || Array.from(heads).some((h) => l.length > 12 && h.length > 12 && (h.endsWith(l) || l.startsWith(h))));
  check(!alone.length, tag + ': no heading and no table header is the last line of a page (' + D.heads.length + ' headings)' + (alone.length ? ' | page ' + alone.map(([i, l]) => i + 1 + ' "' + l.slice(0, 40) + '"').join(', ') : ''));
  let rows = 0; const cut = [], split = [], bare = []; let long = 0;
  D.tables.forEach((t) => {
    const at = t.rows.map((r) => pagesOf(P, r)); rows += at.length;
    at.forEach((a, i) => { if (!a.length) cut.push(t.rows[i].slice(0, 40)); });
    if (t.whole && !P.some((p, k) => at.every((a) => a.includes(k)))) split.push(t.head || t.rows[0].slice(0, 30));
    if (!t.whole && t.head) { const on = new Set(at.filter((a) => a.length === 1).map((a) => a[0])); if (on.size > 1) { long++; on.forEach((k) => { if (!P[k].text.includes(norm(t.head))) bare.push('page ' + (k + 1) + ' "' + t.head.slice(0, 30) + '"'); }); } }
  });
  check(!cut.length, tag + ': none of ' + rows + ' table rows is cut by a page break' + (cut.length ? ' | ' + cut.slice(0, 4).join(' | ') : ''));
  /* the only rows that may run over a page: hundreds of point ids left out; every id is there, and each page has the header of the table */
  D.tables.filter((t) => t.flow.length).forEach((t) => {
    const ids = [].concat(...t.flow), from = all.slice(all.indexOf(norm('Points left out, with the reason'))), lostIds = ids.filter((q) => !from.includes(norm(q))), on = new Set(), noHead = [];
    t.flow.forEach((f) => { for (let i = 0; i + 3 < f.length; i += 3) pagesOf(P, f.slice(i, i + 4).join(',')).forEach((k) => on.add(k)); });
    on.forEach((k) => { if (!P[k].text.includes(norm(t.head))) noHead.push(k + 1); });
    check(on.size && !lostIds.length && !noHead.length, tag + ': the ' + ids.length + ' ids of the points left out stand on ' + on.size + ' pages, each with the header of the table' + (lostIds.length ? ' | missing ' + lostIds.slice(0, 4).join(', ') : '') + (noHead.length ? ' | no header on page ' + noHead.join(', ') : ''));
  });
  const torn = D.blocks.filter((b) => !P.some((p) => b.every((t) => p.text.includes(norm(t)))));
  check(!split.length && !torn.length, tag + ': the ' + D.tables.filter((t) => t.whole).length + ' short tables are whole, and the ' + D.blocks.length + ' boxes (heading, table and the lines under it) too' + (split.length || torn.length ? ' | ' + split.concat(torn.map((b) => b[0].slice(0, 50))).slice(0, 4).join(' | ') : ''));
  check(!bare.length, tag + ': ' + long + ' tables run over a page break, each with its header again' + (bare.length ? ' | ' + bare.join(', ') : ''));
  const lost = D.words.filter((w) => !all.includes(norm(w)));
  check(!lost.length, tag + ': all ' + D.words.length + ' headings, paragraphs, notes and tiles of the report are in the PDF' + (lost.length ? ' | missing: ' + lost.slice(0, 3).map((w) => w.slice(0, 60)).join(' | ') : ''));
  if (D.figure.length) check(P.some((p) => D.figure.every((w) => p.text.includes(norm(w)))), tag + ': the map figure stands whole on one page, with its legend and caption');
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, protocolTimeout: 600000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1500, height: 1000 } });
  { const s = await browser.target().createCDPSession(); await s.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT.replace(/\//g, '\\') }); }
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = [], reports = [];
  /* builds a report on compare.html and keeps it as a file; the frame of the page and the download hold the same document */
  async function report(tag, inp) {
    const p = await browser.newPage(), W = (x) => p.waitForFunction(x, { timeout: 180000, polling: 100 }), step = async (i) => { await p.click('[data-step="' + i + '"]'); await sleep(250); };
    p.on('pageerror', (e) => errs.push(tag + ': ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ': ' + m.text()); });
    await p.goto('file:///' + ROOT + '/compare.html');
    await (await p.$(inp.rec ? '#lcRecFile' : '#mfile')).uploadFile(inp.rec || inp.map);
    await W('PV.cmpState.map || PV.cmpState.mapErr');
    const err = await p.evaluate('PV.cmpState.mapErr'); if (err) { await p.close(); return err; }
    if (inp.field && !(await p.evaluate('PV.cmpState.map.classField'))) { await p.select('#mfield', inp.field); await sleep(200); }
    await step(1); await (await p.$('#lfile')).uploadFile(...inp.files); await W('PV.cmpState.labels.length===' + inp.n + ' && PV.cmpState.records.length===' + inp.n); await sleep(500);
    await step(2); await W('PV.cmpState.sample.state==="done"||PV.cmpState.sample.state==="error"'); await sleep(200);
    await step(3); if (inp.keep) { await p.select('[data-map="' + inp.keep + '"]', '@keep'); await sleep(200); } await p.click('#confirmMap'); await sleep(200);
    await step(4); if (!(await p.evaluate('PV.cmpState.design'))) { await p.click('#dstrat'); await W('PV.cmpState.areasState==="done"||PV.cmpState.areasState==="error"||PV.cmpState.areaSource==="record"'); } await sleep(300);
    await step(5); await W('PV.cmpState.html');
    if (!inp.draft && (await p.$('#wack'))) { await p.click('#wack'); await W('PV.cmpState.html && !PV._cmp.isDraft()'); }
    await sleep(500);
    const r = await p.evaluate(() => ({ html: PV.cmpState.html, same: document.getElementById('rframe').srcdoc === PV.cmpState.html && PV._cmp.reportFiles().html.text === PV.cmpState.html, tight: !!PV.cmpState.model.f1Tight, room: PV.cmpState.model.figure ? PV.cmpState.model.figure.room : null }));
    check(r.same, tag + ': the frame that "Print or save as PDF" prints and the HTML file to download are the same document');
    fs.writeFileSync(OUT + '/' + tag + '.html', r.html);
    await p.close(); reports.push(tag); lap(tag + ' built'); return r;
  }
  /* prints a kept report (Edge) and judges it */
  async function print(tag, most, sparse) {
    const p = await browser.newPage(); await p.goto('file:///' + OUT + '/' + tag + '.html');
    const D = await readDoc(p), M = await matrixFits(p), H = await headColours(p);
    await p.pdf({ path: OUT + '/' + tag + '.pdf', preferCSSPageSize: true, printBackground: false, timeout: 300000 });
    const P = await readPdf(OUT + '/' + tag + '.pdf');
    judge(tag, P, D, most, sparse);
    check(!M.cut.length && !M.over, tag + ': in ' + M.n + ' matrices no class name is broken inside a word' + (D.up ? ' (the names stand upright)' : '') + ' and every figure fits its cell' + (M.cut.length || M.over ? ' | ' + M.cut.join(', ') + ' | ' + M.over + ' figures too wide' : ''));
    check(H.ok && H.n === D.interps, tag + ': on paper the ' + H.heads + ' headings of the ' + H.n + (H.n === 1 ? ' interpreter section' : ' interpreter sections') + ' carry the colour of their interpreter, no other heading does, and on screen none');
    await p.close(); D.most = most; D.sparse = sparse; return { P, D };
  }
  const done = {};
  const only = process.argv.slice(2), run = (t) => !only.length || only.includes(t);      // node tests/e2e_report_print.js three own: only these
  try {
    /* ---- 1. the demo data: two interpreters, 7 classes; the draft and the report after the warnings are accepted ---- */
    const demo = { map: DEMO + '/worldcover_2021_v200_lesvos_demo.tif', files: ['synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'].map((f) => DEMO + '/' + f), n: 2 };
    if (run('demo')) {
      await report('demo_draft', Object.assign({ draft: true }, demo)); done.demo_draft = await print('demo_draft', 10, 55);
      await report('demo', demo); done.demo = await print('demo', 10, 55);
      /* Letter paper: the sheet is scaled, the pages stay the same */
      { const p = await browser.newPage(); await p.goto('file:///' + OUT + '/demo.html'); await p.pdf({ path: OUT + '/demo_letter.pdf', format: 'Letter', preferCSSPageSize: false, timeout: 300000 }); await p.close();
        const L = await readPdf(OUT + '/demo_letter.pdf'); check(L.length === done.demo.P.length && L.every((q) => q.w === 612 && q.h === 792), 'on Letter paper: ' + L.length + ' pages of ' + L[0].w + ' x ' + L[0].h + ' pt, as many as on A4'); }
    }

    /* ---- 2. small and large reports ---- */
    if (run('small')) { await report('small', inputs('small', ['Forest', 'Water', 'Built-up'], ['interp-01'], 12, 0.03)); done.small = await print('small', 6, 55); }
    if (run('three')) {
      const three = await report('three', inputs('three', SEVEN, ['interp-01', 'interp-02', 'ai-opus-5-5-high'], 24, 0.04)); done.three = await print('three', 16, 45);
      check(done.three.D.tables.some((t) => t.two && !t.whole), 'three: long lists of points with short names are set two points to a line');
      check(three.tight && done.three.P[0].text.includes(norm('F1 score per class, with 95 % confidence interval')), 'three: the chart of the F1 scores gets closer lines and stays on page 1 with the rest of the summary');
    }
    if (run('large')) {
      await report('large', inputs('large', LONG, ['interp-01', 'interp-02-field-team', 'ai-opus-5-5-high-s2', 'ai-haiku-5-5-high-s2'], 12, 0.04)); done.large = await print('large', 30, 45);
      check(done.large.D.up > 0 && !done.large.D.tables.some((t) => t.two), 'large: 11 classes with long names: the names of the matrix columns stand upright, the lists of points keep one point to a line');
    }

    if (run('names')) { await report('names', inputs('names', JOINED, ['interp-01', 'interp-02'], 8, 0.04)); done.names = await print('names', 12, 55); }      // class names joined with underscores
    if (run('left')) {
      await report('left', inputs('left', SEVEN, ['interp-01', 'interp-02'], 100, 0.5)); done.left = await print('left', 16, 55);      // hundreds of points left out
      check(done.left.D.tables.some((t) => t.flow.length === 2), 'left: a list of hundreds of point ids may run over a page');
    }

    /* ---- 3. so many classes that the matrices need landscape pages ---- */
    if (run('many')) { await report('many', inputs('many', Array.from({ length: 22 }, (_, i) => ['Dense forest', 'Open shrubland', 'Bare rock', 'Wetland'][i % 4] + ' ' + (i + 1)), ['interp-01'], 5, 0.03)); done.many = await print('many', 11, 40); }

    /* ---- 4. real files of a joint test: A (one person and an AI, a drone map), B (four interpreters, a ready land cover map, read again from its catalogue) ---- */
    const OWN = process.env.PV_REPORT_OWN ? path.resolve(process.env.PV_REPORT_OWN).replace(/\\/g, '/') : '';
    if (!run('own')) { /* not asked for */ } else if (!OWN || !process.env.PV_REPORT_OWN_MAP) console.log('  skip   4: PV_REPORT_OWN and PV_REPORT_OWN_MAP are not set');
    else {
      const find = (d, end) => fs.readdirSync(d).filter((f) => f.endsWith(end)).sort().map((f) => d + '/' + f);      // no file name is written here: the endings are those the app gives
      const set = (d, ...dirs) => [].concat(...dirs.map((x) => find(x, '_labels.csv').concat(find(x, '_record.json'))), find(d, '_sampling.json'), find(d, '_sample.csv'));
      const count = (files) => files.filter((f) => f.endsWith('_labels.csv')).length, fa = set(OWN + '/A', OWN + '/A'), fb = set(OWN + '/B', OWN + '/B/S2', OWN + '/B/L89');
      const a = await report('own_A', { map: path.resolve(process.env.PV_REPORT_OWN_MAP || ''), files: fa, n: count(fa) });
      if (typeof a === 'string') check(false, 'own_A: the map does not open (' + a + ')'); else done.own_A = await print('own_A', 11, 60);
      const e = await report('own_B', { rec: find(OWN + '/B', '_sampling.json')[0], files: fb, n: count(fb), keep: '90' });
      if (typeof e === 'string') console.log('  skip   own_B: the land cover map could not be read again (' + e + ')'); else done.own_B = await print('own_B', 20, 60);
    }
  } finally { await browser.close(); }
  check(!errs.length, 'no error on the page' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));

  /* ---- 5. the same files printed by Firefox ---- */
  if (FOX === 'no' || !fs.existsSync(FOX)) console.log('  skip   5: no Firefox (' + FOX + ')');
  else {
    const fox = await puppeteer.launch({ browser: 'firefox', executablePath: FOX, headless: true, timeout: 180000, protocolTimeout: 600000 }), pid = fox.process().pid;
    try {
      const pg = await fox.newPage();
      for (const tag of Object.keys(done)) {
        await pg.goto('file:///' + OUT + '/' + tag + '.html', { timeout: 120000 });
        await pg.pdf({ path: OUT + '/' + tag + '_firefox.pdf', format: 'A4', preferCSSPageSize: true, printBackground: false, margin: { top: TOP + 'mm', right: '14mm', bottom: BOTTOM + 'mm', left: '14mm' }, timeout: 300000 });
        judge(tag + ', Firefox', await readPdf(OUT + '/' + tag + '_firefox.pdf'), done[tag].D, done[tag].D.most + 1, done[tag].D.sparse - 5);
      }
    } finally { await Promise.race([fox.close().catch(() => {}), sleep(15000)]); try { process.kill(pid); } catch (e) { /* closed */ } }
  }
  lap(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
