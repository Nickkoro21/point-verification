// Point Verification: end-to-end test of compare.html against an independent Python recomputation. AGPL-3.0-or-later
// Usage: node tests/e2e_compare.js      (needs puppeteer-core, Edge or Chrome, and a Python with numpy and GDAL)
// It runs the page on the demo data (raster map, then polygon map), downloads the tables CSV with the page's own
// button, lets tests/metrics_check.py recompute everything from the same files, and compares value by value.
// It also checks the step guidance, the logo, the map figure, the draft watermark and a sampling record written here.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = ROOT + '/tests/_shots';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const TOL = 1e-9;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), lap = (m) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's  ' + m);
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };

const LABELS = ['synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'].map((f) => DEMO + '/' + f);
const CLASSES = JSON.parse(fs.readFileSync(DEMO + '/classes_demo.json', 'utf8')).classes.map((c) => c.name);

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const m = new Map();
  for (const r of rows.slice(1)) if (r.length >= 5) m.set(r.slice(0, 4).join('|'), r[4]);
  return m;
}
/* every value the Python script wrote must be in the page's CSV and equal within the tolerance */
function compare(name, jsCsv, pyCsv) {
  const J = parseCsv(fs.readFileSync(jsCsv, 'utf8')), P = parseCsv(fs.readFileSync(pyCsv, 'utf8'));
  let n = 0, worst = 0, worstKey = '', bad = [];
  for (const [k, pv] of P) {
    n++;
    if (!J.has(k)) { bad.push(k + ': missing in the page CSV'); continue; }
    const jv = J.get(k);
    if (pv === '' || jv === '') { if (pv !== jv) bad.push(k + ': page "' + jv + '" python "' + pv + '"'); continue; }
    const a = Number(jv), b = Number(pv);
    if (Number.isNaN(a) || Number.isNaN(b)) { if (jv !== pv) bad.push(k + ': page "' + jv + '" python "' + pv + '"'); continue; }
    const d = Math.abs(a - b) / Math.max(1, Math.abs(b));
    if (d > worst) { worst = d; worstKey = k; }
    if (d > TOL) bad.push(k + ': page ' + jv + ' python ' + pv);
  }
  check(n > 100 && !bad.length, name + ': ' + n + ' values compared with metrics_check.py, largest difference ' + worst.toExponential(2) + (worstKey ? ' (' + worstKey + ')' : '') + ', tolerance ' + TOL);
  bad.slice(0, 12).forEach((b) => console.log('         ' + b));
}
const python = (args) => execFileSync(PY, ['-I', '-W', 'ignore', ROOT + '/tests/metrics_check.py'].concat(args), { encoding: 'utf8' });

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1500, height: 1000 } });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = [];
  async function openPage() {
    const page = await browser.newPage();
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    const cdp = await page.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT.replace(/\//g, '\\') });
    await page.goto('file:///' + ROOT + '/compare.html');
    return page;
  }
  const W = (page, expr) => page.waitForFunction(expr, { timeout: 120000, polling: 100 });
  const step = async (page, i) => { await page.click('[data-step="' + i + '"]'); await sleep(200); };
  const S = (page, expr) => page.evaluate(expr);
  const openChecks = (page) => S(page, 'PV._cmp.checks().filter(c=>c.st==="fail"||c.st==="pend").map(c=>c.g+": "+c.t).join(" | ")');
  /* click the page's own download button and wait for the file */
  async function download(page, button, suffix) {
    /* since 0.4.5 the files of a report whose warnings are not accepted are named _DRAFT */
    const stem = await S(page, 'PV.cmpState.model.meta.stem'), draft = await S(page, 'PV.cmpState.model.meta.draft'), file = OUT + '/' + stem + (draft ? suffix.replace(/(\.\w+)$/, '_DRAFT$1') : suffix);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    await page.click(button);
    for (let i = 0; i < 100 && !fs.existsSync(file); i++) await sleep(100);
    check(fs.existsSync(file), 'download ' + path.basename(file));
    return file;
  }

  /* the map figure of the report inside a document (the preview frame or the standalone file): panels, picture, points.
     The picture is decoded and the pixel under every point is compared with the colour of the class the page read there. */
  const figureFacts = (pg, inFrame) => pg.evaluate(async (inFrame) => {
    const d = inFrame ? document.getElementById('rframe').contentDocument : document, w = d.defaultView;
    const sec = d.getElementById('sec-figure'); if (!sec) return null;
    const secs = Array.from(d.querySelectorAll('section'));
    const panels = Array.from(sec.querySelectorAll('.fpanel'));
    const bg = (el) => (el ? w.getComputedStyle(el).backgroundImage : '');
    const uri = (bg(sec.querySelector('.fp-img')).match(/^url\("(data:image\/png;base64,[^"]+)"\)$/) || [])[1] || '';
    const out = {
      index: secs.indexOf(sec), wide: sec.classList.contains('wide'), keys: panels.map((p) => p.dataset.panel),
      circles: panels.map((p) => p.querySelectorAll('svg circle').length),
      fills: panels.map((p) => { const c = {}; p.querySelectorAll('svg circle').forEach((x) => { const f = x.getAttribute('fill'), k = f === '#fff' ? 'ring ' + x.getAttribute('stroke') : f; c[k] = (c[k] || 0) + 1; }); return c; }),
      pictures: panels.map((p) => /^url\("data:image\/png;base64,/.test(bg(p.querySelector('.fp-img')))), faded: panels.map((p) => p.querySelector('.fp-m').classList.contains('faded')),
      legend: sec.querySelectorAll('.fclasses .fkey span i').length, scale: (sec.querySelector('.fscale .num') || {}).textContent || '', barWidth: sec.querySelector('.fscale .bar') ? sec.querySelector('.fscale .bar').getBoundingClientRect().width : 0,
      panelWidth: panels[0] ? panels[0].querySelector('.fp-m').getBoundingClientRect().width : 0, north: !!sec.querySelector('.fnorth svg'), text: sec.innerText, uriLength: uri.length, px: null, match: null
    };
    if (uri && inFrame) {
      const im = new Image(); im.src = uri; await im.decode();
      const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight;
      const ctx = cv.getContext('2d'); ctx.drawImage(im, 0, 0);
      out.px = [im.naturalWidth, im.naturalHeight];
      const S = PV.cmpState, b = S.map.kind === 'raster' ? S.map.R.bbox : S.map.bbox, pal = S.map.palette || {};
      const rgb = (c) => { let m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(c); if (m) return [+m[1], +m[2], +m[3]]; m = /^#(..)(..)(..)$/.exec(c); return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)]; };
      let same = 0, all = 0;
      for (const p of S.sample.pts) {
        if (p.status !== 'ok') continue;
        const colour = pal[p.code] || (PV.mapclass.WORLDCOVER[p.code] || [])[1]; if (!colour) continue;
        const x = Math.min(cv.width - 1, Math.floor((p.mx - b[0]) / (b[2] - b[0]) * cv.width)), y = Math.min(cv.height - 1, Math.floor((b[3] - p.my) / (b[3] - b[1]) * cv.height));
        const q = ctx.getImageData(x, y, 1, 1).data, want = rgb(colour);
        all++; if (Math.abs(q[0] - want[0]) + Math.abs(q[1] - want[1]) + Math.abs(q[2] - want[2]) <= 6 && q[3] === 255) same++;
      }
      out.match = [same, all];
    }
    return out;
  }, inFrame);
  const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

  /* ---------- 0. the estimator against the published example of Olofsson et al. (2014) ---------- */
  const selfJson = OUT + '/olofsson_selftest.json';
  const selfOut = python(['--selftest', '--json', selfJson]);
  console.log(selfOut.split('\n').filter((l) => /published figures|Not reproduced/.test(l)).join('\n'));
  let page = await openPage();
  const ex = await page.evaluate(() => {
    const C = ['Deforestation', 'Forest gain', 'Stable forest', 'Stable non-forest'], M = [[66, 0, 5, 4], [0, 55, 8, 12], [1, 0, 153, 11], [2, 1, 9, 313]], Wt = [200000, 150000, 3200000, 6450000];
    const u = [], w = {}; M.forEach((r, i) => r.forEach((n, j) => { for (let k = 0; k < n; k++) u.push({ stratum: C[i], map: C[i], ref: C[j] }); })); C.forEach((c, i) => (w[c] = Wt[i]));
    const e = PV.accuracy.estimate(u, w, C);
    return { O: e.overall.est, seO: e.overall.se, U: e.perClass.map((c) => c.ua.est), seU: e.perClass.map((c) => c.ua.se), P: e.perClass.map((c) => c.pa.est), seP: e.perClass.map((c) => c.pa.se), A: e.perClass.map((c) => c.refShare.est), seA: e.perClass.map((c) => c.refShare.se), p: e.prop };
  });
  const py = JSON.parse(fs.readFileSync(selfJson, 'utf8'));
  let worst = 0;
  const flat = (o) => [o.O, o.seO].concat(o.U, o.seU, o.P, o.seP, o.A, o.seA, [].concat.apply([], o.p));
  flat(ex).forEach((v, i) => { worst = Math.max(worst, Math.abs(v - flat(py)[i])); });
  check(worst < 1e-12, 'Olofsson et al. (2014) example: page estimator equals the Python formulas of the paper, largest difference ' + worst.toExponential(2));
  const r2 = (v) => Math.round(v * 100) / 100, z = 1.959963984540054, ha = 0.09 * 1e7;
  check(r2(ex.O) === 0.95 && r2(z * ex.seO) === 0.02, 'published overall accuracy 0.95 ± 0.02: page gives ' + ex.O.toFixed(4) + ' ± ' + (z * ex.seO).toFixed(4));
  check(JSON.stringify(ex.U.map(r2)) === '[0.88,0.73,0.93,0.96]' && JSON.stringify(ex.seU.map((s) => r2(z * s))) === '[0.07,0.1,0.04,0.02]', 'published user\'s accuracies 0.88 ± 0.07, 0.73 ± 0.10, 0.93 ± 0.04, 0.96 ± 0.02');
  check(JSON.stringify(ex.P.map(r2)) === '[0.75,0.85,0.93,0.96]', 'published producer\'s accuracies 0.75, 0.85, 0.93, 0.96');
  check(JSON.stringify(ex.A.map((a) => Math.round(a * ha))) === '[21158,11686,285770,581386]', 'published areas 21,158, 11,686, 285,770 and 581,386 ha');
  const moe = ex.seA.map((s) => Math.round(z * s * ha));
  check(Math.abs(moe[0] - 6158) <= 1 && Math.abs(moe[1] - 3756) <= 1 && Math.abs(moe[2] - 15510) <= 1 && Math.abs(moe[3] - 16282) <= 1, 'published area margins 6158, 3756, 15,510 and 16,282 ha: page gives ' + moe.join(', '));
  console.log('  note   producer\'s accuracy intervals: page ± ' + ex.seP.map((s) => (z * s).toFixed(3)).join(', ') + '; the paper prints ± 0.21, 0.23, 0.03, 0.01 (the second and fourth are not reproduced by equation 7, see tests/README.md)');

  /* ---------- 1a. step guidance (js/guide.js) on every step of the page ---------- */
  const guide = [];
  for (let i = 0; i < 6; i++) {
    await step(page, i);
    guide.push(await page.evaluate(() => {
      const bx = document.querySelector('#stepBody .gbox'), cur = document.querySelector('#stepList button.cur');
      const dd = (label) => { const dt = Array.from(bx.querySelectorAll('dt')).find((x) => x.textContent === label); return dt ? dt.nextElementSibling.innerText : ''; };
      return { tag: cur.querySelector('.gtag') ? cur.querySelector('.gtag').textContent : '', boxTag: bx ? bx.querySelector('.gbox-h .gtag').textContent : '', page: bx ? bx.dataset.guidePage : '', purpose: bx ? bx.querySelector('.gbox-p').textContent : '',
        accepts: bx ? dd('Accepted files') : '', needs: bx ? dd('The file needs') : '', demo: bx ? Array.from(bx.querySelectorAll('dd.gtry a')).map((a) => a.getAttribute('href')) : [], skip: !!document.querySelector('[data-guide-skip]') };
    }));
  }
  check(guide.map((g) => g.tag).join(',') === 'Required,Required,Check,Required,Required,Check' && guide.every((g) => g.tag === g.boxTag && g.page === 'compare' && g.purpose.length > 20), 'every step carries one status tag, in the step list and in its "What goes here" box: ' + guide.map((g) => g.tag).join(', '));
  check(/\.tif/.test(guide[0].accepts) && /\.gpkg/.test(guide[0].accepts) && /\.zip/.test(guide[0].accepts) && /_labels\.csv/.test(guide[1].accepts) && /optional[^;]*_record\.json/.test(guide[1].accepts) && /optional[^;]*_sampling\.json/.test(guide[1].accepts) && /point_id, label, x and y/.test(guide[1].needs), 'steps 1 and 2 name the accepted formats, what is required and what is optional');
  const demoLinks = guide[0].demo.concat(guide[1].demo);
  check(demoLinks.length === 6 && demoLinks.every((h) => fs.existsSync(ROOT + '/' + decodeURI(h))), '"Try it with" names ' + demoLinks.length + ' demo files and all exist in demo/');
  check(guide.every((g) => !g.skip), 'no step of this page is optional, so no "Skip this step" button is offered');
  check(await page.evaluate(() => { const o = document.querySelector('#stepLegend .gtag.opt'), c = getComputedStyle(o); return document.querySelectorAll('#stepLegend .gtag').length === 3 && parseFloat(c.paddingTop) < 3 && parseFloat(c.paddingLeft) < 10 && o.getBoundingClientRect().height < 26; }), 'the legend under the step list explains the three tags and keeps the tag style');
  check(await page.evaluate(() => { PV.guide.setSkipped('compare', 2, true, 'Map class at the points'); const hit = PV._cmp.checks().some((c) => c.g === 'Skipped' && /Map class at the points skipped/.test(c.t)); PV.guide.clearSkipped('compare'); return hit && !PV._cmp.checks().some((c) => c.g === 'Skipped'); }), 'a skipped step would show in the checks ledger (the skip path of the guide is wired)');
  await step(page, 0);
  await page.screenshot({ path: OUT + '/compare_0_guide.png' });

  /* ---------- 1. raster map (EPSG:4326) with points in UTM, stratified ---------- */
  await (await page.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif');
  await W(page, 'PV.cmpState.map || PV.cmpState.mapErr');
  lap('raster map: ' + await S(page, 'PV.cmpState.mapErr || (PV.cmpState.map.R.W+"x"+PV.cmpState.map.R.H+" crs="+PV.crs.label(PV.cmpState.mapCrs)+" palette="+PV.cmpState.map.hasPalette)'));
  check(await S(page, 'PV.cmpState.mapCrs.code==="4326" && PV.cmpState.map.hasPalette'), 'map read as EPSG:4326 with its colour table');
  await page.screenshot({ path: OUT + '/compare_1_map.png' });
  await step(page, 1);
  await (await page.$('#lfile')).uploadFile(...LABELS);
  await W(page, 'PV.cmpState.labels.length===2 && PV.cmpState.records.length===2'); await sleep(200);
  check(await S(page, 'PV.cmpState.pointsCrs.code==="32635" && PV.cmpState.refClasses.length===7'), 'labels of 2 interpreters, points in EPSG:32635 from the record, 7 classes');
  /* 0.4.6 (#47): the table of interpreters shows the part of the file names that differs, the full name in a tooltip */
  const recs = await S(page, 'JSON.stringify([...document.querySelectorAll("#stepBody td.rec")].map((td) => td.innerText.trim() + "|" + td.title))');
  check(recs === JSON.stringify(['✓ added|synthetic_record_interp-A.json', '✓ added|synthetic_record_interp-B.json']), 'the project record beside each labels file is a tick with its name in a tooltip: ' + recs);
  const fnames = await S(page, 'JSON.stringify([...document.querySelectorAll("#stepBody td.fn")].map((td) => td.textContent + "|" + td.title))');
  check(fnames === JSON.stringify(['…_interp-A.csv|synthetic_labels_interp-A.csv', '…_interp-B.csv|synthetic_labels_interp-B.csv']), 'the file names in the table of interpreters show the part that differs, with the full name in a tooltip: ' + fnames);
  await page.screenshot({ path: OUT + '/compare_2_labels.png' });
  await step(page, 2); await W(page, 'PV.cmpState.sample.state==="done"||PV.cmpState.sample.state==="error"'); await sleep(200);
  lap('map class at points: ' + await S(page, 'JSON.stringify(PV.cmpState.sample.pts.reduce((a,p)=>{a[p.status]=(a[p.status]||0)+1;return a},{}))'));
  await page.screenshot({ path: OUT + '/compare_3_points.png' });
  await step(page, 3);
  check(await S(page, 'PV.cmpState.mapHow["80"]==="suggested" && PV.cmpState.mapping["80"]==="Water" && PV.cmpState.mapHow["10"]==="preset" && PV._cmp.checks().some((c) => c.t === "Code names assumed from the ESA WorldCover preset" && c.st === "warn")'), 'mapping suggested: 10 Tree cover through the preset name (flagged, with a ledger warning), 80 Permanent water bodies to Water by suggestion');
  check(/Confirm the class mapping/.test(await openChecks(page)), 'report locked until the mapping is confirmed');
  await page.screenshot({ path: OUT + '/compare_4_mapping.png', fullPage: true });
  await page.click('#confirmMap'); await sleep(150);
  await step(page, 4); await page.click('#dstrat');
  await W(page, 'PV.cmpState.areasState==="done"||PV.cmpState.areasState==="error"'); await sleep(200);
  await page.screenshot({ path: OUT + '/compare_5_design.png', fullPage: true });
  await step(page, 5); await W(page, 'PV.cmpState.html'); await sleep(800);
  check((await openChecks(page)) === '', 'no open checks before the report');
  check(await S(page, 'document.getElementById("rframe").contentDocument.querySelectorAll("section").length >= 8 && typeof document.getElementById("rframe").contentWindow.print === "function"'), 'preview frame holds the report and can be printed from the page');
  await page.screenshot({ path: OUT + '/compare_6_report.png' });

  /* draft watermark: there while the warnings of the ledger are not accepted. interp-B of the demo left one point without a
     label, so the report is also marked Incomplete, and that mark stays after the warnings are accepted (finding 22) */
  const d0 = await page.evaluate(() => ({ warn: PV._cmp.checks().filter((c) => c.st === 'warn').length, draft: PV._cmp.isDraft(), meta: PV.cmpState.model.meta.draft, mark: PV.cmpState.model.meta.mark, inc: PV.cmpState.model.meta.incomplete.map((u) => u.id + ':' + u.labelled + '/' + u.total).join(), wm: document.getElementById('rframe').contentDocument.querySelectorAll('.wm').length, box: !!document.getElementById('wack') && !document.getElementById('wack').checked,
    bg: /svg/.test(getComputedStyle(document.getElementById('rframe').contentDocument.querySelector('section')).backgroundImage), notes: /not yet accepted by the user/.test(document.getElementById('rframe').contentDocument.getElementById('sec-notes').innerText),
    ledger: PV._cmp.checks().some((c) => c.st === 'warn' && c.t === 'interp-B: labelling not finished, 1 of 60 points without a label' && /marked "Incomplete" until every point has a label/.test(c.d)) }));
  check(d0.warn > 0 && d0.draft && d0.meta && d0.mark === 'Incomplete' && d0.inc === 'interp-B:59/60' && d0.wm === 1 && d0.box && d0.bg && d0.notes && d0.ledger, 'with ' + d0.warn + ' warnings not yet accepted the report is a draft, and interp-B left a point without a label, so the watermark reads "Incomplete"; the ledger says how to finish (' + JSON.stringify(d0) + ')');
  const draftFile = OUT + '/compare_report_draft.html';
  fs.writeFileSync(draftFile, await S(page, 'PV.cmpState.html'));
  const dp = await browser.newPage();
  await dp.goto('file:///' + draftFile); await dp.emulateMediaType('print');
  check(await dp.evaluate(() => { const c = getComputedStyle(document.querySelector('.wm')); return c.position === 'fixed' && c.display === 'block' && /^url\("data:image\/svg\+xml,/.test(c.backgroundImage) && /Incomplete/.test(decodeURIComponent(c.backgroundImage)); }), 'on paper the word "Incomplete" is a fixed layer behind the content, so it repeats on every page');
  await dp.pdf({ path: OUT + '/compare_report_draft.pdf', preferCSSPageSize: true, printBackground: true });
  await dp.close();
  await page.click('#wack'); await W(page, 'PV.cmpState.html && !PV._cmp.isDraft()'); await sleep(600);
  const d1 = await page.evaluate(() => ({ meta: PV.cmpState.model.meta.draft, mark: PV.cmpState.model.meta.mark, wm: document.getElementById('rframe').contentDocument.querySelectorAll('.wm').length, html: /class="wm"/.test(PV.cmpState.html), notes: /read and accepted by the user/.test(document.getElementById('rframe').contentDocument.getElementById('sec-notes').innerText), band: /Synthetic labels/.test(document.getElementById('rframe').contentDocument.body.innerText),
    note: (document.getElementById('incnote') || {}).innerText || '', row: document.getElementById('wrow').innerText, state: (document.getElementById('rframe').contentDocument.querySelector('#sec-summary .state') || {}).innerText || '' }));
  check(!d1.meta && d1.mark === 'Incomplete' && d1.wm === 1 && d1.html && d1.notes && d1.band && /^Labelling not finished\. interp-B labelled 59 of 60 points\. Every page is marked "Incomplete" until each point has a label\. To finish, label the rest/.test(d1.note) && /The "Incomplete" mark stays until the labelling is finished/.test(d1.row) && /^Incomplete\. interp-B labelled 59 of 60 points\. The figures will change when the labelling is finished\.$/.test(d1.state),
    '22: after the user accepts the warnings the report is no longer a draft (the Notes say so, the synthetic band stays), but it stays marked "Incomplete" on every page; page 1 and the page say why and how to finish (' + JSON.stringify(Object.assign({}, d1, { row: undefined })) + ')');
  await page.screenshot({ path: OUT + '/compare_6_report_accepted.png' });

  /* logo and mark of the research group, carried inside the report as data */
  const assetUri = (name) => 'data:image/png;base64,' + fs.readFileSync(ROOT + '/assets/' + name).toString('base64');
  check(await page.evaluate((logo, icon) => PV.brand.logo === logo && PV.brand.icon === icon, assetUri('rsgis_logo.png'), assetUri('rsgis_icon.png')), 'js/brand.js holds assets/rsgis_logo.png and assets/rsgis_icon.png byte for byte');
  const brand = await page.evaluate(async () => {
    const d = document.getElementById('rframe').contentDocument, w = d.defaultView, first = d.getElementById('sec-summary'), img = first.querySelector('.brand img.logo');
    if (img) await img.decode();
    const secs = Array.from(d.querySelectorAll('section')), css = d.querySelector('style').textContent;
    return { logo: !!img && img.src === PV.brand.logo && img.naturalWidth === 663, left: img ? img.getBoundingClientRect().left - first.getBoundingClientRect().left : -1, top: img ? img.getBoundingClientRect().top - first.getBoundingClientRect().top : -1,
      name: first.querySelector('.brand .bt').innerText.replace(/\s+/g, ' '), firstHasNoRunhead: !first.querySelector('.runhead'),
      heads: secs.slice(1).filter((s) => { const i = s.querySelector('.runhead .rhi'); return i && w.getComputedStyle(i).backgroundImage === 'url("' + PV.brand.icon + '")'; }).length, later: secs.length - 1,
      printHead: css.includes('@top-left{content:"Accuracy assessment report";') && css.includes('background:url(' + PV.brand.icon + ') no-repeat left center/9pt 9pt'), firstPage: css.includes('@page:first{@top-left{content:none;background:none}'),
      credit: css.includes('@bottom-left{content:"Point Verification ' + PV.VERSION + ', Remote Sensing \\26  GIS research group, University of the Aegean"'), screenCredit: secs.every((s) => (s.querySelector('.runfoot') || {}).innerText && s.querySelector('.runfoot').innerText.includes('Point Verification ' + PV.VERSION + ', Remote Sensing & GIS research group, University of the Aegean')) };
  });
  check(brand.logo && brand.left < 80 && brand.top < 140 && brand.name === 'Point Verification version ' + await S(page, 'PV.VERSION') && brand.firstHasNoRunhead, 'page 1 opens with the RSGIS logo at the top left and the tool name and version beside it (' + JSON.stringify({ left: Math.round(brand.left), top: Math.round(brand.top), name: brand.name }) + ')');
  check(brand.heads === brand.later && brand.later >= 8 && brand.printHead && brand.firstPage, 'the small mark opens the running head of the ' + brand.later + ' later sheets, on screen and in the page margin on paper');
  check(brand.credit && brand.screenCredit, 'the foot of every page carries the credit line of the tool and the research group');

  /* the map figure */
  const fig = await figureFacts(page, true);
  console.log('         figure: ' + JSON.stringify(Object.assign({}, fig, { text: undefined })));
  check(fig && fig.index === 1 && !fig.wide, 'the map figure is the second section, on a portrait sheet like the rest of the report');
  check(fig.keys.join(',') === 'map,interp-0,interp-1' && fig.pictures.every(Boolean) && fig.faded.join(',') === 'false,true,true', 'one panel for the map and one per interpreter, each with the picture of the map (faded behind the agreement points)');
  check(fig.circles.join(',') === '60,60,60' && fig.fills[0]['#192a3d'] === 60, 'all 60 reference points are drawn in every panel');
  const agree = await page.evaluate(() => PV.cmpState.model.interpreters.map((I) => ({ agree: I.units.filter((u) => u.map === u.ref).length, differ: I.units.filter((u) => u.map !== u.ref).length, none: I.total - I.units.length })));
  check(agree.every((a, i) => (fig.fills[i + 1]['#2872fa'] || 0) === a.agree && (fig.fills[i + 1]['ring #b45309'] || 0) === a.differ && (fig.fills[i + 1]['#8a98a8'] || 0) === a.none), 'points drawn as blue dots, amber rings and grey dots as the confusion matrices count them: ' + JSON.stringify(agree));
  check(fig.px && Math.max(fig.px[0], fig.px[1]) <= 1200 && fig.px[0] === 1118 && fig.px[1] === 871, 'the picture is a PNG inside the report, ' + (fig.px || []).join(' × ') + ' px (' + Math.round(fig.uriLength / 1024) + ' kB as text)');
  check(fig.match && fig.match[1] === 60 && fig.match[0] === 60, 'the pixel of the picture under each point has the colour of the class the page read there: ' + (fig.match || []).join(' of '));
  check(fig.legend >= 5 && /^\d+(\.\d+)? (km|m)$/.test(fig.scale) && fig.barWidth > 10 && fig.barWidth <= 0.3 * fig.panelWidth + 1 && fig.north && /EPSG:4326/.test(fig.text) && /Figure 1\./.test(fig.text) && /colour table/.test(fig.text) && /no web map tiles/.test(fig.text), 'shared legend with ' + fig.legend + ' class colours, scale bar (' + fig.scale + '), north arrow, coordinate system and a caption that names the source');
  /* the scale bar against the size of the map, computed here from the file extent */
  const geo = await page.evaluate(() => { const b = PV.cmpState.map.R.bbox; return { w: b[2] - b[0], lat: (b[1] + b[3]) / 2 }; });
  const widthM = geo.w * Math.cos(geo.lat * Math.PI / 180) * Math.PI / 180 * 6371007.181, barM = parseFloat(fig.scale) * (/km$/.test(fig.scale) ? 1000 : 1);
  check(Math.abs(fig.barWidth / fig.panelWidth - barM / widthM) < 0.01, 'scale bar: ' + fig.scale + ' is ' + (100 * barM / widthM).toFixed(1) + ' % of the ' + (widthM / 1000).toFixed(2) + ' km wide map, and the bar is ' + (100 * fig.barWidth / fig.panelWidth).toFixed(1) + ' % of a panel');
  check(await page.evaluate(() => { const d = document.getElementById('rframe').contentDocument; return /Map and reference points|map figure/i.test(d.getElementById('sec-methods').innerText) && d.getElementById('sec-figure').querySelectorAll('.fstrip .fkey i.dot').length === 4; }), 'the methods page lists the rules of the figure, and the strip explains the four point symbols');

  let csvFile = await download(page, '#rcsv', '_TABLES.csv');
  const htmlFile = await download(page, '#rhtml', '_ACCURACY_REPORT.html');
  const disFile = await download(page, '#rdis', '_DISAGREEMENTS.csv');
  check(path.basename(csvFile).startsWith('SYNTHETIC_'), 'synthetic labels put the prefix on the file names: ' + path.basename(csvFile));
  check(fs.readFileSync(disFile, 'utf8').split('\n').length > 5, 'disagreements CSV lists point ids');
  const cfg1 = OUT + '/check_raster.json', py1 = OUT + '/check_raster_strat.csv', py1s = OUT + '/check_raster_srs.csv';
  fs.writeFileSync(cfg1, JSON.stringify({ classes: CLASSES, mapping: { 10: 'Tree cover', 20: 'Shrubland', 30: 'Grassland', 40: 'Cropland', 50: 'Built-up', 60: 'Bare or sparse', 80: 'Water' } }));
  const args1 = ['--map', DEMO + '/worldcover_2021_v200_lesvos_demo.tif', '--labels', LABELS[0], LABELS[1], '--config', cfg1];
  python(args1.concat(['--design', 'strat', '--out', py1]));
  fs.copyFileSync(csvFile, OUT + '/page_raster_strat.csv');
  compare('raster map, stratified', OUT + '/page_raster_strat.csv', py1);

  /* the printable document: A4, running head and page numbers from the page's own CSS */
  const rp = await browser.newPage();
  const asked = [];
  rp.on('request', (r) => asked.push(r.url()));
  await rp.goto('file:///' + htmlFile);
  await rp.pdf({ path: OUT + '/compare_report_raster.pdf', preferCSSPageSize: true, printBackground: true });
  const secs = await rp.$$('section');
  for (let i = 0; i < secs.length; i++) await secs[i].screenshot({ path: OUT + '/compare_report_' + (i + 1) + '.png' });
  const text = await rp.evaluate('document.body.innerText');
  check(secs.length >= 8 && /10\.1016\/j\.rse\.2014\.02\.015/.test(text) && /ESA WorldCover project/.test(text) && /Synthetic labels/.test(text), 'standalone report: ' + secs.length + ' sections, references, data credit and the synthetic band');
  const sfig = await figureFacts(rp, false);
  const simg = await rp.evaluate(() => ({ imgs: document.querySelectorAll('img').length, data: document.querySelectorAll('img[src^="data:image/png;base64,"]').length, links: document.querySelectorAll('link,script,iframe,object,embed').length, urls: (document.documentElement.outerHTML.match(/(?:src|href)\s*=\s*["']?https?:|url\(\s*["']?https?:/gi) || []).length }));
  check(sfig && sfig.keys.length === 3 && sfig.pictures.every(Boolean) && sfig.circles.join(',') === '60,60,60' && sfig.uriLength === fig.uriLength, 'the standalone HTML holds the map figure: 3 panels, the same picture, all points');
  check(simg.imgs === 1 && simg.data === 1 && simg.links === 0 && simg.urls === 0 && asked.filter((u) => !/^(file|data):/.test(u)).length === 0 && asked.filter((u) => /^file:/.test(u)).length === 1, 'the standalone HTML is one file: images are data URIs, nothing is fetched (' + asked.filter((u) => !/^data:/.test(u)).length + ' request, the file itself)');
  const boxes1 = (fs.readFileSync(OUT + '/compare_report_raster.pdf', 'latin1').match(/\/MediaBox\s*\[[^\]]+\]/g) || []).map((m) => m.replace(/\s+/g, ' ').replace(/(\d+)\.\d+/g, '$1'));
  check(boxes1.length > 3 && boxes1.every((b) => /594 841/.test(b)), 'every page of the PDF of the report is portrait, the page of the figure too (' + boxes1.length + ' pages, ' + Array.from(new Set(boxes1)).join(' and ') + ')');
  check(fs.statSync(OUT + '/compare_report_raster.pdf').size > 20000, 'PDF written from the standalone report (' + Math.round(fs.statSync(OUT + '/compare_report_raster.pdf').size / 1024) + ' kB)');
  await rp.close();
  /* matrices of 17 classes and more go on landscape pages: the same report forced wide must print both page sizes */
  const wideFile = OUT + '/compare_report_wide.html';
  fs.writeFileSync(wideFile, await page.evaluate(() => PV.report.html(Object.assign({}, PV.cmpState.model, { wide: true }))));
  const wp = await browser.newPage();
  await wp.goto('file:///' + wideFile);
  await wp.pdf({ path: OUT + '/compare_report_wide.pdf', preferCSSPageSize: true, printBackground: true });
  await wp.close();
  const boxes = new Set((fs.readFileSync(OUT + '/compare_report_wide.pdf', 'latin1').match(/\/MediaBox\s*\[[^\]]+\]/g) || []).map((m) => m.replace(/\s+/g, ' ').replace(/(\d+)\.\d+/g, '$1')));
  check(boxes.size === 2, 'named landscape page: the PDF has ' + boxes.size + ' page sizes (' + Array.from(boxes).join(' and ') + ')');

  /* same inputs, simple random design */
  await step(page, 4); await page.click('#dsrs'); await sleep(150);
  await step(page, 5); await W(page, 'PV.cmpState.html'); await sleep(500);
  csvFile = await download(page, '#rcsv', '_TABLES.csv');
  python(args1.concat(['--design', 'srs', '--out', py1s]));
  fs.copyFileSync(csvFile, OUT + '/page_raster_srs.csv');
  compare('raster map, simple random', OUT + '/page_raster_srs.csv', py1s);

  /* ---------- 1b. a sampling record written here by hand (shared format with sample.html) ---------- */
  const SAMP = OUT + '/sampling'; fs.mkdirSync(SAMP, { recursive: true });
  const st = await page.evaluate(() => ({ sha: PV.cmpState.map.sha256, size: PV.cmpState.map.size, areas: PV.cmpState.areas.byCode, names: PV.cmpState.codeNames, pts: PV.cmpState.sample.pts.map((p) => ({ id: p.id, x: p.x, y: p.y, code: p.code })), version: PV.VERSION }));
  const codes = Object.keys(st.areas).sort((a, b) => a - b), totA = codes.reduce((a, c) => a + st.areas[c], 0);
  const nIn = {}; st.pts.forEach((p) => { nIn[p.code] = (nIn[p.code] || 0) + 1; });
  const spare = [['B001', 455500, 4331000, '10'], ['B002', 456000, 4331500, '10'], ['B003', 457000, 4332000, '30'], ['B004', 458000, 4333000, '80'], ['B005', 459000, 4334000, '80']];
  const ptsCsv = (rows) => 'point_id,x,y,crs,stratum_code,stratum_name,backup,order\r\n' + rows.map((r, i) => [r[0], r[1], r[2], 'EPSG:32635', r[3], '"' + (st.names[r[3]] || '') + '"', r[4], i + 1].join(',')).join('\r\n') + '\r\n';
  const mainRows = st.pts.map((p) => [p.id, p.x, p.y, p.code, 0]), spareRows = spare.map((r) => r.concat([1]));
  const csvGood = ptsCsv(mainRows.concat(spareRows));
  fs.writeFileSync(SAMP + '/handmade_points.csv', csvGood);
  const record = (over) => Object.assign({
    kind: 'point-verification-sampling', version: 1, app: 'Point Verification', app_version: st.version, created_utc: '2026-12-01T10:00:00.000Z', seed: 4242,
    map: { name: 'worldcover_2021_v200_lesvos_demo.tif', size: st.size, sha256: st.sha, type: 'raster', crs: { epsg: 4326, text: null, source: 'from the file' }, class_field: null, pixel_size: [0.0000833, 0.0000833] },
    aoi: null,
    design: { type: 'stratified-random', allocation: 'equal', n_total: 60, target_se_oa: 0.03, min_distance_m: 50, edge_buffer_m: 10, backups_per_class: 2 },
    area_source: 'pixel count at full resolution',
    strata: codes.map((c) => ({ code: +c, name: st.names[c] || '', area_m2: st.areas[c], share: st.areas[c] / totA, expected_ua: 0.8, n_planned: nIn[c] || 0, n_drawn: nIn[c] || 0, n_backup: spare.filter((r) => r[3] === c).length })),
    points_file: { name: 'handmade_points.csv', sha256: sha256(csvGood), rows: mainRows.length + spareRows.length },
    /* the interpreters labelled the demo points file: it stands for the points file for interpreters of this sample */
    points_interpreters: { name: 'points_demo_utm.csv', sha256: sha256(fs.readFileSync(DEMO + '/points_demo_utm.csv')), rows: 61 },
    notes: ['Written by tests/e2e_compare.js, not by the sampling page.', 'Class 90 is too small for the smallest distance, so it got no points.']
  }, over || {});
  fs.writeFileSync(SAMP + '/handmade_sampling.json', JSON.stringify(record(), null, 1));
  await step(page, 1);
  await (await page.$('#lfile')).uploadFile(SAMP + '/handmade_sampling.json', SAMP + '/handmade_points.csv');
  await W(page, 'PV.cmpState.sampling && PV.cmpState.samplingPts'); await sleep(300);
  const ledger = (pg) => pg.evaluate(() => PV._cmp.checks().filter((c) => c.g === 'Sampling record' || c.g === 'Sampling design').map((c) => c.st + ': ' + c.t + ' | ' + c.d));
  let led = await ledger(page);
  console.log(led.map((l) => '         ' + l).join('\n'));
  check(await S(page, 'PV.cmpState.design==="strat" && PV.cmpState.designFrom==="record" && PV.cmpState.areaSource==="record" && !!document.getElementById("sampTable")'), 'the sampling record is read in step 2 and sets the design to stratified random with the class areas of the record');
  check(led.some((l) => /^pass: Design: stratified random, equal allocation \| handmade_sampling\.json, seed 4242, 60 points planned/.test(l)) && led.some((l) => /^pass: Made from this map/.test(l)), 'ledger: design and seed of the record, and its map SHA-256 equals the map opened here');
  check(led.some((l) => /^pass: Every interpreter labelled a points file of this sample \| Same SHA-256 as in the sampling record\. interp-A: points_demo_utm\.csv, the points file for interpreters \(points_interpreters\); interp-B: points_demo_utm\.csv, the points file for interpreters \(points_interpreters\)\./.test(l)),
    'SHA-256: the points file each interpreter labelled (project.points.sha256) is the points file for interpreters of the sampling record, and the ledger says which file each one used');
  check(led.some((l) => /^pass: Sample points file opened here matches the record \| handmade_points\.csv has the SHA-256 of the full points file \(points_file\) in the sampling record\./.test(l)) && led.some((l) => /^pass: Sample and labels hold the same points \| Point ids in both: 60; spare points not labelled, which is expected: 5\./.test(l)), 'ledger: 60 point ids match, the 5 spare points nobody labelled are stated and are fine');
  check(led.some((l) => /^pass: Class areas: sampling record \| From the sampling record/.test(l)) && !led.some((l) => /^(warn|fail)/.test(l) && !/without labelled points/.test(l)), 'ledger: class areas come from the sampling record, nothing to warn about');
  await page.screenshot({ path: OUT + '/compare_s2_labels.png', fullPage: true });
  await step(page, 4); await sleep(200);
  check(await page.evaluate(() => { const b = document.querySelector('#stepList [data-step="4"]'); return b.querySelector('.gtag').textContent === 'Check' && /from sampling record/.test(b.innerText) && document.getElementById('dstrat').checked && document.getElementById('arec').checked && document.querySelectorAll('#recAreas tbody tr').length === 8 && /Source: sampling record/.test(document.getElementById('stepBody').innerText); }), 'step 5 is now a "Check" step: stratified is selected, the areas table shows the 8 strata of the record with the source "sampling record"');
  await page.screenshot({ path: OUT + '/compare_s5_design.png', fullPage: true });
  await page.click('#acomp'); await sleep(300);
  check(await S(page, 'PV.cmpState.areaSource==="computed" && PV._cmp.checks().some((c) => c.t === "Class areas: full resolution")'), 'the user can still change the source: "Measure on the map" replaces the areas of the record');
  await page.click('#arec'); await sleep(300);
  await step(page, 5); await W(page, 'PV.cmpState.html'); await sleep(600);
  check((await openChecks(page)) === '', 'no open checks before the report (sampling record)');
  csvFile = await download(page, '#rcsv', '_TABLES.csv');
  fs.copyFileSync(csvFile, OUT + '/page_raster_record.csv');
  compare('raster map, design and class areas from the sampling record', OUT + '/page_raster_record.csv', py1);
  const metaRows = fs.readFileSync(OUT + '/page_raster_record.csv', 'utf8');
  check(/meta,,sampling_record,file,handmade_sampling\.json/.test(metaRows) && /meta,,sampling_record,seed,4242/.test(metaRows) && /meta,,sampling_record,areas_used,yes/.test(metaRows), 'the tables CSV names the sampling record, its seed and that its areas were used');
  const prov = await page.evaluate(() => { const d = document.getElementById('rframe').contentDocument; return { prov: d.getElementById('sec-provenance').innerText, methods: d.getElementById('sec-methods').innerText, mapping: d.getElementById('sec-mapping').innerText }; });
  check(/Sampling record\s+handmade_sampling\.json/.test(prov.prov) && /Sample points file\s+handmade_points\.csv/.test(prov.prov) && /Seed of the random draw\s+4242/.test(prov.prov) && /stratified random, equal allocation/.test(prov.prov) && /the same file as the map of this report/.test(prov.prov) && /in both: 60; sample points without a label: 0; labelled points not in the sample: 0; spare points not labelled, which is expected: 5/.test(prov.prov), 'report, Data and provenance: the sampling record with seed, design, allocation, map check and point id counts');
  check(/Points file checked\s+Sample points file: handmade_points\.csv, 65 points: same SHA-256 as the full points file \(points_file\) in the record\.\s*Points file each interpreter labelled: interp-A, points_demo_utm\.csv: the points file for interpreters \(points_interpreters\); interp-B, points_demo_utm\.csv: the points file for interpreters \(points_interpreters\)\./.test(prov.prov), 'report, "Points file checked": the sample points file and the file each interpreter labelled, both matching the record');
  check(/Class 90 is too small for the smallest distance/.test(prov.prov) && /Planned\s+Drawn\s+Spare/.test(prov.prov) && /pixel count at full resolution/.test(prov.prov), 'report: the strata table (planned, drawn, spare), the area source and the notes of the record');
  check(/taken from the sampling record: stratified random/.test(prov.methods) && /Class areas taken from the sampling record handmade_sampling\.json/.test(prov.mapping), 'report: methods and class mapping say that design and areas come from the sampling record');
  fs.writeFileSync(OUT + '/compare_report_sampling.html', await S(page, 'PV.cmpState.html'));
  const sp = await browser.newPage();
  await sp.goto('file:///' + OUT + '/compare_report_sampling.html');
  await (await sp.$('#sec-provenance')).screenshot({ path: OUT + '/compare_s_report_provenance.png' });
  await sp.close();

  /* a record of another map, systematic, with a points file that was edited */
  const csvBad = ptsCsv(mainRows.slice(1).concat([['X999', 455100, 4330300, '10', 0]], spareRows));
  fs.writeFileSync(SAMP + '/edited_points.csv', csvBad);
  fs.writeFileSync(SAMP + '/systematic_sampling.json', JSON.stringify(record({ design: { type: 'systematic', allocation: null, n_total: 60, target_se_oa: null, min_distance_m: 900, edge_buffer_m: 0, backups_per_class: 0 }, map: Object.assign({}, record().map, { name: 'another_map.tif', sha256: 'ab'.repeat(32) }) }), null, 1));
  await step(page, 1);
  await (await page.$('#lfile')).uploadFile(SAMP + '/systematic_sampling.json', SAMP + '/edited_points.csv');
  await W(page, 'PV.cmpState.sampling && PV.cmpState.sampling.name==="systematic_sampling.json" && PV.cmpState.samplingPts.name==="edited_points.csv"'); await sleep(300);
  led = await ledger(page);
  console.log(led.map((l) => '         ' + l).join('\n'));
  check(await S(page, 'PV.cmpState.design==="srs" && PV.cmpState.designFrom==="record"') && led.some((l) => /^warn: Systematic sample, counted as simple random/.test(l)) && led.some((l) => /^pass: Systematic, counted as simple random/.test(l)), 'a systematic record sets the simple random estimators and says so in the ledger');
  check(led.some((l) => /^warn: The sampling record was made from another map file \| The record names another_map\.tif/.test(l)), 'a record made from another map file (different SHA-256) raises a warning');
  check(led.some((l) => /^warn: Sample points file opened here differs from the record \| edited_points\.csv: its SHA-256 is not the one of the full points file \(points_file\) in the sampling record\./.test(l)) && led.some((l) => /^warn: Sample and labels do not hold the same points \| Point ids in both: 59; sample points without a label: 1 \(X999\); labelled points that are not in the sample: 1 \(.+\); spare points not labelled, which is expected: 5\./.test(l) && l.includes('not in the sample: 1 (' + mainRows[0][0] + ')')), 'an edited points file: SHA-256 differs, 59 ids match, 1 missing and 1 extra are named');
  await step(page, 5); await W(page, 'PV.cmpState.html'); await sleep(600);
  csvFile = await download(page, '#rcsv', '_TABLES.csv');
  fs.copyFileSync(csvFile, OUT + '/page_raster_systematic.csv');
  compare('raster map, systematic record counted as simple random', OUT + '/page_raster_systematic.csv', py1s);
  const sys = await page.evaluate(() => { const d = document.getElementById('rframe').contentDocument; return { summary: d.getElementById('sec-summary').innerText, methods: d.getElementById('sec-methods').innerText, prov: d.getElementById('sec-provenance').innerText, draft: PV.cmpState.model.meta.draft }; });
  check(/Systematic, counted as simple random/.test(sys.summary) && /systematic grid/.test(sys.methods) && /simple random estimators were used/.test(sys.methods) && /not the map of this report: the SHA-256 differs/.test(sys.prov) && sys.draft, 'report of the systematic record: the design is named, the methods explain the estimators, the map mismatch is printed, and the new warnings make it a draft again');
  /* project records whose points file is none of the points files of the sampling record: SHA-256 altered here */
  for (const [i, f] of [[2, 'altered_record_interp-A.json'], [3, 'altered_record_interp-B.json']]) {
    const r = JSON.parse(fs.readFileSync(LABELS[i], 'utf8')); r.project.points.name = 'other_points.csv'; r.project.points.sha256 = 'ef'.repeat(32);
    fs.writeFileSync(SAMP + '/' + f, JSON.stringify(r, null, 1));
  }
  await step(page, 1);
  await (await page.$('#lfile')).uploadFile(SAMP + '/altered_record_interp-A.json', SAMP + '/altered_record_interp-B.json');
  await W(page, 'PV.cmpState.records.length===2 && PV.cmpState.records.every((r) => /^altered_/.test(r.name))'); await sleep(300);
  led = await ledger(page);
  check(led.some((l) => /^warn: 2 interpreters labelled a points file that the sampling record does not name \| The record names the full points file \(points_file\), the points file for interpreters \(points_interpreters\)\. interp-A: other_points\.csv \(SHA-256 efefefefefef…\), which is none of them; interp-B: other_points\.csv \(SHA-256 efefefefefef…\), which is none of them\./.test(l)),
    'SHA-256: project records whose points file is none of the points files of the sampling record raise a warning that names the file of each interpreter');
  await step(page, 2); await W(page, 'PV.cmpState.sample.state==="done"');
  await step(page, 3); if (await page.$('#confirmMap')) { await page.click('#confirmMap'); await sleep(150); }
  const altOpen = await openChecks(page); if (altOpen) console.log('         open checks: ' + altOpen);
  await step(page, 5); await W(page, 'PV.cmpState.html'); await sleep(600);
  const alt = await page.evaluate(() => { const d = document.getElementById('rframe').contentDocument; return { prov: d.getElementById('sec-provenance').innerText, all: d.body.innerText }; });
  check(/Points file each interpreter labelled: interp-A, other_points\.csv: none of the points files in the record \(SHA-256 efefefefefef…\); interp-B, other_points\.csv: none of the points files in the record/.test(alt.prov) && /The points file labelled by interp-A, interp-B is none of the points files named in the sampling record/.test(alt.all),
    'report: "Points file checked" and a provenance note name the interpreters whose points file is not in the sampling record');
  await page.click('[data-step="1"]'); await sleep(200); await page.click('[data-rmsamp="record"]'); await sleep(200);
  check(await S(page, '!PV.cmpState.sampling && PV.cmpState.designFrom==="user" && PV._cmp.checks().some((c) => c.t === "Points file of a sample without its record")'), 'removing the record leaves the design to the user and flags the points file that is left');
  await page.close();

  /* ---------- 1c. labels of 0.2.1 with spare points that replaced unclear points ---------- */
  {
    /* a CSV reader and writer for the synthetic labels (the note holds a comma) */
    const rowsOf = (text) => { const out = []; let row = [], cur = '', q = false; for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n') { row.push(cur); out.push(row); row = []; cur = ''; } else if (c !== '\r') cur += c; } if (cur || row.length) { row.push(cur); out.push(row); } return out; };
    const toCsv = (rows) => rows.map((r) => r.map((v) => (/[",]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v)).join(',')).join('\r\n') + '\r\n';
    const code = new Map(st.pts.map((p) => [p.id, String(p.code)]));
    const [hA, ...rA] = rowsOf(fs.readFileSync(LABELS[0], 'utf8')), [hB, ...rB] = rowsOf(fs.readFileSync(LABELS[1], 'utf8'));
    const ok = (r) => r[1] && r[1] !== 'Unclear';
    const X10 = rA.find((r) => code.get(r[0]) === '10' && ok(r))[0], Y80 = rA.find((r) => code.get(r[0]) === '80' && ok(r))[0], Z30 = rB.find((r) => code.get(r[0]) === '30' && ok(r))[0];
    const others = (c) => st.pts.filter((p) => String(p.code) === c && ![X10, Y80, Z30].includes(p.id));
    const sp = [['B001', others('10')[0]], ['B002', others('10')[1]], ['B003', others('30')[0]], ['B004', others('80')[0]], ['B005', others('80')[1]]];
    check(sp.every((s) => s[1]), '1c: spare points placed on demo points of classes 10, 10, 30, 80 and 80');
    const spRows = sp.map(([id, p]) => [id, p.x, p.y, String(p.code), 1]);
    const csvR = ptsCsv(st.pts.map((p) => [p.id, p.x, p.y, p.code, 0]).concat(spRows));
    fs.writeFileSync(SAMP + '/repl_points.csv', csvR);
    fs.writeFileSync(SAMP + '/repl_sampling.json', JSON.stringify(record({ points_file: { name: 'repl_points.csv', sha256: sha256(csvR), rows: st.pts.length + spRows.length },
      design: { type: 'stratified-random', allocation: 'equal', n_total: 60, target_se_oa: 0.03, min_distance_m: 50, edge_buffer_m: 10, backups_per_class: null, spare_rule: { mode: 'percent', percent: 10, min_per_class: 1, number: null }, n_spare_planned: 5 } }), null, 1));
    const spare = (id, lab, rep, used) => { const p = sp.find((s) => s[0] === id)[1]; return [id, lab, 'high', '2026-12-15T09:00:00.000Z', '', '', 'synthetic, for testing', p.x, p.y, 'EPSG:32635', '', rep, used]; };
    /* interp-A: X10 and Y80 labelled Unclear and replaced by B001 and B004; B005 was given back (used = 0); D016 stays Unclear */
    const A2 = [hA.concat(['replaces', 'used'])].concat(rA.map((r) => ([X10, Y80].includes(r[0]) ? [r[0], 'Unclear', 'low'].concat(r.slice(3)) : r).concat(['', 1])),
      [spare('B001', 'Tree cover', X10, 1), spare('B004', 'Water', Y80, 1), spare('B005', 'Water', '', 0)].map((r) => { r[4] = 'interp-A'; return r; }));
    /* interp-B: Z30 (class 30) replaced by B005, a spare point of class 80 drawn after B004: both rules broken */
    const B2 = [hB.concat(['replaces', 'used'])].concat(rB.map((r) => (r[0] === Z30 ? [r[0], 'Unclear', 'low'].concat(r.slice(3)) : r).concat(['', 1])), [spare('B005', 'Water', Z30, 1)].map((r) => { r[4] = 'interp-B'; return r; }));
    fs.writeFileSync(SAMP + '/repl_labels_interp-A.csv', toCsv(A2)); fs.writeFileSync(SAMP + '/repl_labels_interp-B.csv', toCsv(B2));
    page = await openPage();
    await (await page.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(page, 'PV.cmpState.map');
    await step(page, 1);
    await (await page.$('#lfile')).uploadFile(SAMP + '/repl_labels_interp-A.csv', LABELS[2], SAMP + '/repl_sampling.json', SAMP + '/repl_points.csv');
    await W(page, 'PV.cmpState.labels.length===1 && PV.cmpState.records.length===1 && PV.cmpState.sampling && PV.cmpState.samplingPts'); await sleep(200);
    const rd = await S(page, '({rows:PV.cmpState.labels[0].rows.size, notUsed:PV.cmpState.labels[0].notUsed.size, pts:PV.cmpState.pts.length})');
    check(rd.rows === 62 && rd.notUsed === 1 && rd.pts === 62, '1c: interp-A has 62 points in use (60 + B001 + B004); B005, given back (used = 0), is kept apart and counts nowhere');
    await step(page, 2); await W(page, 'PV.cmpState.sample.state==="done"');
    await step(page, 3); await page.click('#confirmMap'); await sleep(150);
    led = await ledger(page);
    check(led.some((l) => /^pass: 2 spare points replaced unclear points, each from the same stratum, in the order drawn \| interp-A 2\./.test(l)) && led.some((l) => /spare points used to replace unclear points: 2\./.test(l)),
      '1c: ledger: the 2 replacements are of the same stratum and in the order drawn (B005, given back, counts as used for the order)');
    const ll = await S(page, 'PV._cmp.checks().filter(c=>c.g==="Labels").map(c=>c.st+": "+c.t+" | "+c.d)');
    check(ll.some((l) => /^pass: interp-A: 2 unclear points replaced by spare points \| Only points labelled Unclear are replaced\..* 1 spare point was given back/.test(l)), '1c: ledger: interp-A replaced 2 unclear points, one spare point given back');
    await step(page, 5); await W(page, 'PV.cmpState.html'); await sleep(600);
    check((await openChecks(page)) === '', '1c: no open checks before the report');
    /* every point of interp-A has a label: page 1 says "Draft" until the warnings are accepted, then the report carries no mark */
    const dc0 = await page.evaluate(() => ({ mark: PV.cmpState.model.meta.mark, state: (document.getElementById('rframe').contentDocument.querySelector('#sec-summary .state') || {}).innerText || '' }));
    await page.click('#wack'); await W(page, 'PV.cmpState.html && !PV._cmp.isDraft()'); await sleep(600);
    const dc = await page.evaluate(() => { const d = document.getElementById('rframe').contentDocument; return { mark: PV.cmpState.model.meta.mark, inc: PV.cmpState.model.meta.incomplete.length, wm: d.querySelectorAll('.wm').length, bg: getComputedStyle(d.querySelector('section')).backgroundImage, html: /class="wm"/.test(PV.cmpState.html), note: !!document.getElementById('incnote'), state: !!d.querySelector('.state'), title: d.title }; });
    check(dc0.mark === 'Draft' && /^Draft\. \d+ warnings? of the checks ha(s|ve) not been accepted; see "Notes"\.$/.test(dc0.state) && dc.mark === '' && dc.inc === 0 && dc.wm === 0 && dc.bg === 'none' && !dc.html && !dc.note && !dc.state && /^SYNTHETIC Accuracy report/.test(dc.title),
      '22: with every point labelled, page 1 says "' + dc0.state + '" until the warnings are accepted; then no watermark, no box, no "Incomplete" (' + JSON.stringify(dc) + ')');
    const rt = await page.evaluate(() => { const d = document.getElementById('rframe').contentDocument, sec = d.getElementById('sec-interp-0'); const h = Array.from(sec.querySelectorAll('h3')).find((x) => /Unclear points and spare points/.test(x.textContent)); const t = h ? h.parentElement.querySelector('table') : null;
      return { found: !!h, text: h ? h.parentElement.innerText : '', rows: t ? Array.from(t.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children).map((td) => td.textContent.trim()).join('|')) : [] }; });
    const unc = code.get('D016');
    const want = Array.from(new Set(['10', '30', '80', unc])).sort((a, b) => a - b).map((c) => [c, c === '10' || c === '80' ? 1 : 0, c === unc ? 1 : 0, c === '10' || c === '30' || c === '80' ? 1 : 0]);
    const got = rt.rows.slice(0, -1).map((r) => r.split('|')).map((r) => [r[0].split(' ')[0], +r[1], +r[2], +r[3]]);
    check(rt.found && JSON.stringify(got) === JSON.stringify(want) && /^Total\|2\|1\|3$/.test(rt.rows[rt.rows.length - 1]) && /Only points labelled Unclear .* were replaced/.test(rt.text) && /more accurate than it is/.test(rt.text),
      '1c: report, per class: points replaced, Unclear without a spare point, spare points left (' + rt.rows.join(' ; ') + '), and why only Unclear points are replaced');
    csvFile = await download(page, '#rcsv', '_TABLES.csv');
    const tc = fs.readFileSync(csvFile, 'utf8');
    check(/spare_points,interp-A,10,replaced,1/.test(tc) && /spare_points,interp-A,80,spares_left,1/.test(tc) && new RegExp('spare_points,interp-A,' + unc + ',unclear_without_spare,1').test(tc), '1c: the tables CSV carries the same counts (table spare_points)');
    const cfgR = OUT + '/check_repl.json', pyR = OUT + '/check_repl_strat.csv';
    fs.writeFileSync(cfgR, fs.readFileSync(cfg1));
    python(['--map', DEMO + '/worldcover_2021_v200_lesvos_demo.tif', '--labels', SAMP + '/repl_labels_interp-A.csv', '--config', cfgR, '--design', 'strat', '--out', pyR]);
    fs.copyFileSync(csvFile, OUT + '/page_repl.csv');
    compare('1c: labels with replacements, stratified (B001 and B004 count, B005 and the replaced points do not)', OUT + '/page_repl.csv', pyR);
    /* a second interpreter whose replacement breaks both rules */
    await step(page, 1);
    await (await page.$('#lfile')).uploadFile(SAMP + '/repl_labels_interp-B.csv', LABELS[3]); await W(page, 'PV.cmpState.labels.length===2 && PV.cmpState.records.length===2'); await sleep(200);
    await step(page, 2); await W(page, 'PV.cmpState.sample.state==="done"');
    await step(page, 3); await page.click('#confirmMap'); await sleep(150);
    led = await ledger(page);
    const bad = led.find((l) => /^warn: A replacement does not follow the rule/.test(l)) || '';
    check(new RegExp('another stratum: interp-B: B005 \\(stratum 80\\) replaced ' + Z30 + ' \\(stratum 30\\)').test(bad) && /not in the order drawn: interp-B: B005 was used while B004, drawn before it, was not/.test(bad), '1c: a spare point of another stratum, used out of the order drawn, is flagged: ' + bad.replace(/^warn: /, ''));
    const lab2 = await S(page, 'PV._cmp.checks().filter(c=>c.g==="Labels").map(c=>c.st+": "+c.t)');
    check(lab2.some((l) => /^pass: Same point ids for every interpreter/.test(l)), '1c: the spare points each interpreter used do not count as different point sets');
    await step(page, 5); await W(page, 'PV.cmpState.html'); await sleep(600);
    const ag = await S(page, '({common:PV.cmpState.model.agreement[0].common, n:PV.cmpState.model.agreement[0].stat.n})');
    check(ag.common === 60, '1c: agreement uses the points both interpreters evaluated: ' + ag.common + ' shared points, ' + ag.n + ' with two class labels');
    await page.close();
    /* interp-C, without a project record: B002 replaced X10 while B001, drawn before it, was not used. Without the record
       the page cannot tell whether B001 lay outside the raster, which the labelling page skips, so this is not flagged.
       interp-A's project record now names the full points file: the labelling was not blind. */
    const C2 = [hA.concat(['replaces', 'used'])].concat(rA.map((r) => (r[0] === X10 ? [r[0], 'Unclear', 'low'].concat(r.slice(3)) : r).concat(['', 1])).concat([spare('B002', 'Tree cover', X10, 1)]).map((r) => { r = r.slice(); r[4] = 'interp-C'; return r; }));
    fs.writeFileSync(SAMP + '/repl_labels_interp-C.csv', toCsv(C2));
    const recFull = JSON.parse(fs.readFileSync(LABELS[2], 'utf8')); recFull.project.points.sha256 = sha256(csvR);
    fs.writeFileSync(SAMP + '/repl_record_full_interp-A.json', JSON.stringify(recFull));
    page = await openPage();
    await (await page.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(page, 'PV.cmpState.map');
    await step(page, 1);
    await (await page.$('#lfile')).uploadFile(SAMP + '/repl_labels_interp-A.csv', SAMP + '/repl_record_full_interp-A.json', SAMP + '/repl_labels_interp-C.csv', SAMP + '/repl_sampling.json', SAMP + '/repl_points.csv');
    await W(page, 'PV.cmpState.labels.length===2 && PV.cmpState.records.length===1 && PV.cmpState.sampling && PV.cmpState.samplingPts'); await sleep(200);
    await step(page, 2); await W(page, 'PV.cmpState.sample.state==="done"');
    await step(page, 3); await page.click('#confirmMap'); await sleep(150);
    led = await ledger(page);
    check(!led.some((l) => /^warn: A replacement does not follow the rule/.test(l)) && led.some((l) => /^pass: 3 spare points replaced unclear points, each from the same stratum \| interp-A 2, interp-C 1\. The order drawn was not checked for interp-C: without the project record/.test(l)),
      '1c: an interpreter without a project record is not flagged for a gap in the order drawn; the ledger says the order was not checked for it');
    check(led.some((l) => /^warn: 1 interpreter labelled a full points file, which names the map class of every point \| interp-A: the full points file \(points_file\)\. The labelling was not blind to the map\./.test(l)),
      '1c: an interpreter whose project names the full points file is warned about: labelling was not blind');
    await step(page, 5); await W(page, 'PV.cmpState.html'); await sleep(300);
    const lc = await S(page, 'PV.cmpState.model.interpreters.filter((I) => I.repl).map((I) => I.id + ":" + I.repl.total.left)');
    check(lc.join() === 'interp-A:3,interp-C:null', '1c: spare points left are counted only with the project record, which lists the spare points that could not be used (' + lc.join(', ') + ')');
    await page.close();
  }

  /* ---------- 2. polygon map (GeoPackage, EPSG:32635): one merge, one exclusion, stratified ---------- */
  page = await openPage();
  await (await page.$('#mfile')).uploadFile(DEMO + '/worldcover_demo.gpkg');
  await W(page, 'PV.cmpState.map || PV.cmpState.mapErr');
  lap('polygon map: ' + await S(page, 'PV.cmpState.mapErr || (PV.cmpState.map.feats.length+" polygons, field "+PV.cmpState.map.classField+", crs="+PV.crs.label(PV.cmpState.mapCrs))'));
  check(await S(page, 'PV.cmpState.map.classField==="class_code" && PV.cmpState.mapCrs.code==="32635"'), 'GeoPackage polygons, class field class_code, EPSG:32635');
  await step(page, 1);
  await (await page.$('#lfile')).uploadFile(...LABELS);
  await W(page, 'PV.cmpState.labels.length===2 && PV.cmpState.records.length===2'); await sleep(200);
  await step(page, 2); await W(page, 'PV.cmpState.sample.state==="done"||PV.cmpState.sample.state==="error"'); await sleep(200);
  lap('polygon under points: ' + await S(page, 'JSON.stringify(PV.cmpState.sample.pts.reduce((a,p)=>{a[p.status]=(a[p.status]||0)+1;return a},{}))'));
  await step(page, 3);
  await page.select('[data-map="20"]', 'Tree cover'); await sleep(150);      // merge Shrubland into Tree cover
  await page.select('[data-map="50"]', '@exclude'); await sleep(150);        // leave Built-up out
  await page.screenshot({ path: OUT + '/compare_v4_mapping.png', fullPage: true });
  await page.click('#confirmMap'); await sleep(150);
  await step(page, 4); await page.click('#dstrat');
  await W(page, 'PV.cmpState.areasState==="done"||PV.cmpState.areasState==="error"'); await sleep(200);
  await page.screenshot({ path: OUT + '/compare_v5_design.png', fullPage: true });
  await step(page, 5); await W(page, 'PV.cmpState.html'); await sleep(800);
  check((await openChecks(page)) === '', 'no open checks before the report (polygon map)');
  await page.screenshot({ path: OUT + '/compare_v6_report.png' });
  const vfig = await figureFacts(page, true);
  check(vfig && vfig.keys.length === 3 && vfig.pictures.every(Boolean) && Math.max(vfig.px[0], vfig.px[1]) === 1200 && /its 3736 polygons/.test(vfig.text) && /ESA WorldCover legend/.test(vfig.text) && /EPSG:32635/.test(vfig.text) && / (km|m)$/.test(vfig.scale), 'polygon map: the figure is drawn from the polygons with the class colours (' + (vfig.px || []).join(' × ') + ' px, scale bar ' + vfig.scale + ')');
  check(vfig.match && vfig.match[1] === 60 && vfig.match[0] >= 56, 'polygon map: the picture has the colour of the class under ' + (vfig.match || []).join(' of ') + ' points (edges are smoothed, so a point on a boundary may differ)');
  fs.writeFileSync(OUT + '/compare_report_vector.html', await S(page, 'PV.cmpState.html'));
  const vp = await browser.newPage();
  await vp.goto('file:///' + OUT + '/compare_report_vector.html');
  await (await vp.$('#sec-figure')).screenshot({ path: OUT + '/compare_v_report_figure.png' });
  await vp.close();
  csvFile = await download(page, '#rcsv', '_TABLES.csv');
  const cfg2 = OUT + '/check_vector.json', py2 = OUT + '/check_vector_strat.csv';
  fs.writeFileSync(cfg2, JSON.stringify({ classes: CLASSES, layer: 'worldcover', field: 'class_code', mapping: { 10: 'Tree cover', 20: 'Tree cover', 30: 'Grassland', 40: 'Cropland', 50: null, 60: 'Bare or sparse', 80: 'Water' } }));
  python(['--map', DEMO + '/worldcover_demo.gpkg', '--labels', LABELS[0], LABELS[1], '--config', cfg2, '--design', 'strat', '--out', py2]);
  fs.copyFileSync(csvFile, OUT + '/page_vector_strat.csv');
  compare('polygon map, stratified, merged and excluded classes', OUT + '/page_vector_strat.csv', py2);

  await page.close();

  /* ---------- 3. hostile and odd inputs, written here so the test needs no extra files ---------- */
  const ODD = OUT + '/odd'; fs.mkdirSync(ODD + '/a', { recursive: true }); fs.mkdirSync(ODD + '/b', { recursive: true });
  const sq = (x0, name) => ({ type: 'Feature', properties: { landcover: name }, geometry: { type: 'Polygon', coordinates: [[[x0, 39], [x0 + 0.01, 39], [x0 + 0.01, 39.01], [x0, 39.01], [x0, 39]]] } });
  fs.writeFileSync(ODD + '/greek.geojson', JSON.stringify({ type: 'FeatureCollection', features: [sq(26.5, 'Δάσος'), sq(26.51, 'Νερό'), sq(26.52, 'Αστικό')] }));
  const EVIL = 'x</style><img src=x onerror=parent.__pwn=1>';
  const HEAD = 'point_id,label,confidence,timestamp_utc,interpreter_id,order,note,x,y,crs\r\n';
  const csvOf = (who, labs) => HEAD + labs.map((l, i) => ['G' + (i + 1), l, 'high', '', '"' + who.replace(/"/g, '""') + '"', i + 1, '', (26.505 + 0.01 * (i % 3)).toFixed(3), '39.005', 'EPSG:4326'].join(',')).join('\r\n') + '\r\n';
  /* names in another case and without accents must still match; different names must not */
  fs.writeFileSync(ODD + '/a/labels.csv', csvOf('interp-A', ['ΔΑΣΟΣ', 'νερο', 'Αστικό', 'ΔΑΣΟΣ', 'νερο', 'Αστικό']));
  fs.writeFileSync(ODD + '/b/labels.csv', csvOf(EVIL, ['ΔΑΣΟΣ', 'νερο', 'Αστικό', 'νερο', 'νερο', 'ΔΑΣΟΣ']));
  fs.writeFileSync(ODD + '/norecordclasses_record.json', JSON.stringify({ kind: 'point-verification-record', interpreter_id: 'interp-A', project: { points: { crs: null } } }));
  page = await openPage();
  await (await page.$('#mfile')).uploadFile(ODD + '/greek.geojson');
  await W(page, 'PV.cmpState.map || PV.cmpState.mapErr');
  if (!(await S(page, 'PV.cmpState.map.classField'))) { await page.select('#mfield', 'landcover'); await sleep(200); }
  await step(page, 1);
  await (await page.$('#lfile')).uploadFile(ODD + '/a/labels.csv'); await W(page, 'PV.cmpState.labels.length===1');
  await (await page.$('#lfile')).uploadFile(ODD + '/b/labels.csv'); await sleep(600);
  check(await S(page, 'PV.cmpState.labels.length===2 && PV._cmp.checks().some((c) => c.t === "Two labels files have the same file name")'), 'two labels files with the same file name and different interpreter ids are both kept, with a note');
  await (await page.$('#lfile')).uploadFile(ODD + '/norecordclasses_record.json'); await sleep(600);
  check(await S(page, 'PV.cmpState.records.length===0 && /no class list/.test(PV.cmpState.labelsErr) && PV.cmpState.pointsCrs && PV.cmpState.pointsCrs.code==="4326" && PV.cmpState.pts.length===6'), 'a record without a class list is refused with a message and the labels stay readable');
  await step(page, 2); await W(page, 'PV.cmpState.sample.state==="done"||PV.cmpState.sample.state==="error"'); await sleep(200);
  await step(page, 3);
  const gm = await S(page, 'JSON.stringify([PV.cmpState.mapping, PV.cmpState.mapHow])');
  check(await S(page, '["Δάσος","Νερό","Αστικό"].every((k, i) => PV.cmpState.mapping[k] === ["ΔΑΣΟΣ","νερο","Αστικό"][i] && PV.cmpState.mapHow[k] === "name")'), 'Greek class names: each map class matched to its own reference class only, across case and accents: ' + gm);
  await page.screenshot({ path: OUT + '/compare_odd_mapping.png', fullPage: true });
  await page.click('#confirmMap'); await sleep(150);
  await step(page, 4); await page.click('#dsrs'); await sleep(150);
  await step(page, 5); await W(page, 'PV.cmpState.html'); await sleep(800);
  const inj = await page.evaluate(() => { const d = document.getElementById('rframe').contentDocument; return { pwn: window.__pwn, img: d.querySelectorAll('img:not(.logo), img:not([src^="data:image/png;base64,"]), [onerror]').length, panels: d.querySelectorAll('#sec-figure .fpanel').length, styles: d.querySelectorAll('style').length, raw: /<\/style><img/i.test(PV.cmpState.html), secs: d.querySelectorAll('section').length, head: /@top-right\{content:"[^"<>]*"/.test(PV.cmpState.html) }; });
  check(inj.pwn === undefined && inj.img === 0 && inj.panels === 3 && !inj.raw && inj.secs >= 7 && inj.head, 'an interpreter id holding </style> and a script stays text: nothing runs, the report keeps its ' + inj.secs + ' sections (' + JSON.stringify(inj) + ')');
  await page.screenshot({ path: OUT + '/compare_odd_report.png' });

  /* ---------- 4. the map figure stays on one sheet, whatever stands around the panels (tests/e2e_report_print.js reads it in the PDF) ---------- */
  const FIT = OUT + '/fit'; fs.mkdirSync(FIT, { recursive: true });
  /* a tall cut of the demo map without its colour table: the panels reach the height limit, and points fall outside (a longer caption and a notes pointer) */
  execFileSync(PY, ['-I', '-W', 'ignore', '-c', [
    'import sys', 'from osgeo import gdal', 'src = gdal.Open(sys.argv[1])', 'gt = list(src.GetGeoTransform())', 'x0, w, h = 300, 420, 810',
    'a = src.GetRasterBand(1).ReadAsArray(x0, 0, w, h)', 'dst = gdal.GetDriverByName("GTiff").Create(sys.argv[2], w, h, 1, gdal.GDT_Byte, ["COMPRESS=DEFLATE"])',
    'gt[0] += x0 * gt[1]', 'dst.SetGeoTransform(gt)', 'dst.SetProjection(src.GetProjection())', 'dst.GetRasterBand(1).WriteArray(a)', 'dst.GetRasterBand(1).SetNoDataValue(0)', 'dst = None'
  ].join('\n'), DEMO + '/worldcover_2021_v200_lesvos_demo.tif', FIT + '/tall_classmap.tif']);
  const figurePage = async (pg, tag) => {
    const f = FIT + '/' + tag + '.html';
    fs.writeFileSync(f, await S(pg, 'PV.cmpState.html'));
    const q = await browser.newPage();
    await q.goto('file:///' + f);
    await q.pdf({ path: FIT + '/' + tag + '.pdf', preferCSSPageSize: true, printBackground: true });
    await (await q.$('#sec-figure')).screenshot({ path: OUT + '/compare_fit_' + tag + '.png' });
    await q.emulateMediaType('print'); await q.evaluate(() => { document.body.style.width = '182mm'; });      // as wide as the printed page
    const m = await q.evaluate(() => { const r = PV_M(document); return r; function PV_M(d) { const sec = d.getElementById('sec-figure'), k = Array.from(sec.children).filter((e) => !/^(band|runhead|runfoot)$/.test(e.className)); return { total: (k[k.length - 1].getBoundingClientRect().bottom - k[0].getBoundingClientRect().top) * 25.4 / 96, panel: sec.querySelector('.fp-m').getBoundingClientRect().height * 25.4 / 96, panels: sec.querySelectorAll('.fpanel').length, pointer: !!sec.querySelector('.pointer') }; } });
    await q.close();
    const boxes = (fs.readFileSync(FIT + '/' + tag + '.pdf', 'latin1').match(/\/MediaBox\s*\[[^\]]+\]/g) || []).map((b) => b.replace(/\s+/g, ' ').replace(/(\d+)\.\d+/g, '$1'));
    return Object.assign(m, { wide: boxes.filter((b) => /841 594/.test(b)).length, pages: boxes.length });
  };
  const fitRun = async (map, labels, tag, prep) => {
    const pg = await openPage();
    await (await pg.$('#mfile')).uploadFile(map); await W(pg, 'PV.cmpState.map || PV.cmpState.mapErr');
    await step(pg, 1); await (await pg.$('#lfile')).uploadFile(...labels); await W(pg, 'PV.cmpState.labels.length===' + labels.filter((f) => /\.csv$/.test(f)).length + ' && PV.cmpState.pointsCrs'); await sleep(200);
    await step(pg, 2); await W(pg, 'PV.cmpState.sample.state==="done"||PV.cmpState.sample.state==="error"'); await sleep(200);
    await step(pg, 3); if (await pg.$('#wcpreset')) { await pg.click('#wcpreset'); await sleep(150); }
    await pg.click('#confirmMap'); await sleep(150);
    await step(pg, 4); await pg.click('#dsrs'); await sleep(150);
    if (prep) await prep(pg);
    await step(pg, 5); await W(pg, 'PV.cmpState.html'); await sleep(500);
    const r = await figurePage(pg, tag);
    check(r.wide === 0 && r.total <= 264.05, 'figure page, ' + tag + ': ' + r.panels + ' panels ' + r.panel.toFixed(1) + ' mm high, the section is ' + r.total.toFixed(1) + ' of the 264 mm of a page, and no page is landscape (' + r.pages + ' pages in all' + (r.pointer ? ', with a notes pointer' : '') + ')');
    return pg;
  };
  const ONE = [DEMO + '/synthetic_labels_interp-A.csv', DEMO + '/synthetic_record_interp-A.json'];
  let fp = await fitRun(FIT + '/tall_classmap.tif', ONE, 'tall_1_interpreter');
  const leg = await fp.evaluate(() => { const d = document.getElementById('rframe').contentDocument; return { names: Array.from(d.querySelectorAll('#sec-figure .fclasses .fkey span')).map((x) => x.textContent.trim()), withPoints: PV.cmpState.sample.pts.filter((p) => p.status === 'ok').map((p) => String(p.code)).filter((c, i, a) => a.indexOf(c) === i).length, caption: d.querySelector('#sec-figure .caption').textContent }; });
  check(leg.names.length > leg.withPoints && leg.names.every((t) => /^\d+ \D/.test(t)) && /in the colours of the ESA WorldCover legend\./.test(leg.caption), 'with the WorldCover names in use every class of the picture gets its name and legend colour, also the ' + (leg.names.length - leg.withPoints) + ' without points (' + leg.names.length + ' classes)');

  /* the points file of a sample as GeoJSON leaves the class read at the points and the confirmed mapping alone */
  const fst = await fp.evaluate(() => ({ pts: PV.cmpState.sample.pts.filter((p) => p.status === 'ok').map((p) => ({ id: p.id, code: String(p.code) })) }));
  const fcodes = Array.from(new Set(fst.pts.map((p) => p.code))).sort((a, b) => a - b);
  fs.writeFileSync(FIT + '/sample_points.geojson', JSON.stringify({ type: 'FeatureCollection', features: fst.pts.map((p, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [26.5, 39.1] }, properties: { point_id: p.id, stratum_code: +p.code, stratum_name: '', backup: 0, order: i + 1 } })) }));
  const rec = (over) => JSON.stringify(Object.assign({ kind: 'point-verification-sampling', version: 1, app: 'Point Verification', app_version: '0', created_utc: '2026-12-01T10:00:00.000Z', seed: 7,
    map: { name: 'tall_classmap.tif', size: 1, sha256: 'cd'.repeat(32), type: 'raster', crs: { epsg: null, text: null, source: '' }, class_field: null, pixel_size: null }, aoi: null,
    design: { type: 'stratified-random', allocation: 'equal', n_total: fst.pts.length, target_se_oa: null, min_distance_m: 0, edge_buffer_m: 0, backups_per_class: 0 },
    area_source: 'made up by the test', strata: [null].concat(fcodes.map((c) => ({ code: +c, name: '', area_m2: 1e6 * (1 + +c), share: null, expected_ua: null, n_planned: 1, n_drawn: 1, n_backup: 0 })), ['x', 7]),
    points_file: { name: 'sample_points.geojson', sha256: '', rows: fst.pts.length }, notes: [] }, over || {}));
  fs.writeFileSync(FIT + '/nullstrata_sampling.json', rec());
  fs.writeFileSync(FIT + '/cluster_sampling.json', rec({ design: { type: 'cluster', allocation: null, n_total: 5 } }));
  await step(fp, 1);
  await (await fp.$('#lfile')).uploadFile(FIT + '/sample_points.geojson'); await W(fp, 'PV.cmpState.samplingPts'); await sleep(300);
  check(await S(fp, 'PV.cmpState.sample.state==="done" && PV.cmpState.mappingConfirmed===true && PV.cmpState.samplingPts.format==="GeoJSON"'), 'a GeoJSON points file of a sample keeps the class read at the points and the confirmed mapping');
  /* a record with broken entries in its strata list still gives a report */
  await (await fp.$('#lfile')).uploadFile(FIT + '/nullstrata_sampling.json'); await W(fp, 'PV.cmpState.sampling'); await sleep(300);
  await step(fp, 5); await W(fp, 'PV.cmpState.html || /could not be built/.test((document.getElementById("rwait")||{}).textContent||"")'); await sleep(400);
  const ns = await fp.evaluate(() => { const d = document.getElementById('rframe') && document.getElementById('rframe').contentDocument; return { html: !!PV.cmpState.html, rows: d ? d.querySelectorAll('#sec-provenance table.strata tbody tr, #sec-provenance table').length : 0, strata: PV.cmpState.model ? PV.cmpState.model.sampling.strata.length : -1, from: PV.cmpState.designFrom + '/' + PV.cmpState.areaSource }; });
  check(ns.html && ns.strata === fcodes.length && ns.from === 'record/record', 'a sampling record with empty and broken strata entries builds the report from its ' + ns.strata + ' good strata');
  const fr = await figurePage(fp, 'tall_1_interpreter_record');
  check(fr.wide === 0 && fr.total <= 264.05, 'figure page with a sampling record: ' + fr.total.toFixed(1) + ' of 264 mm');
  /* a record with a design this page does not know replaces it: the old design is not kept under the record's name */
  await step(fp, 1);
  await (await fp.$('#lfile')).uploadFile(FIT + '/cluster_sampling.json'); await W(fp, 'PV.cmpState.sampling && PV.cmpState.sampling.name==="cluster_sampling.json"'); await sleep(300);
  const cl = await fp.evaluate(() => ({ st: [PV.cmpState.design, PV.cmpState.designFrom, PV.cmpState.areaSource].join('/'), led: PV._cmp.checks().filter((c) => c.g === 'Sampling record' || c.g === 'Sampling design').map((c) => c.st + ': ' + c.t + ' | ' + c.d), tag: document.querySelector('#stepList [data-step="4"]').innerText }));
  check(cl.st === '//computed' && cl.led.some((l) => /not known to this page/.test(l)) && !cl.led.some((l) => /Set from the sampling record/.test(l)) && /Required/.test(cl.tag) && !/from sampling record/.test(cl.tag), 'a record with an unknown design hands the design and the areas back to the user (' + cl.st + ')');
  await fp.close();
  fp = await fitRun(FIT + '/tall_classmap.tif', LABELS, 'tall_2_interpreters'); await fp.close();
  fp = await fitRun(DEMO + '/worldcover_demo.gpkg', ONE, 'polygons_1_interpreter'); await fp.close();
  fp = await fitRun(DEMO + '/worldcover_2021_v200_lesvos_demo.tif', ONE, 'raster_1_interpreter'); await fp.close();
  /* 0.4.2: every interpreter has a panel in the figure (the AI pilot of 17/12 compared 5 and the figure showed 3), in rows when
     one row would make the panels too small; checked with 5 and 8 interpreters on the demo map and on the tall cut */
  const MANY = FIT + '/many'; fs.mkdirSync(MANY, { recursive: true });
  const manyFiles = (n) => {
    const out = [];
    for (let k = 0; k < n; k++) {
      const id = 'interp-' + String.fromCharCode(65 + k), src = k % 2 ? 'B' : 'A';
      const lines = fs.readFileSync(DEMO + '/synthetic_labels_interp-' + src + '.csv', 'utf8').trim().split(/\r?\n/), ci = lines[0].split(',').indexOf('interpreter_id');
      fs.writeFileSync(MANY + '/' + id + '_labels.csv', [lines[0]].concat(lines.slice(1).map((l) => { const c = l.split(','); c[ci] = id; return c.join(','); })).join('\n') + '\n');
      const rec = JSON.parse(fs.readFileSync(DEMO + '/synthetic_record_interp-' + src + '.json', 'utf8')); rec.interpreter_id = id;
      fs.writeFileSync(MANY + '/' + id + '_record.json', JSON.stringify(rec));
      out.push(MANY + '/' + id + '_labels.csv', MANY + '/' + id + '_record.json');
    }
    return out;
  };
  /* the rows that give clearly larger panels on a portrait sheet: two rows for 6 panels of the square demo map, three for 9, and two
     rows of tall panels for the tall cut */
  for (const [map, n, tag, rows] of [[DEMO + '/worldcover_2021_v200_lesvos_demo.tif', 5, 'raster_5_interpreters', 2], [DEMO + '/worldcover_2021_v200_lesvos_demo.tif', 8, 'raster_8_interpreters', 3], [FIT + '/tall_classmap.tif', 8, 'tall_8_interpreters', 2]]) {
    fp = await fitRun(map, manyFiles(n), tag);
    const ff = await figureFacts(fp, true);
    const lay = await fp.evaluate(() => {
      const d = document.getElementById('rframe').contentDocument, ps = Array.from(d.querySelectorAll('#sec-figure .fpanel')), mm = (v) => v * 25.4 / 96;
      return { rows: new Set(ps.map((x) => Math.round(x.getBoundingClientRect().top))).size, w: ps.map((x) => mm(x.querySelector('.fp-m').getBoundingClientRect().width)), h: mm(ps[0].querySelector('.fp-m').getBoundingClientRect().height),
        letters: ps.map((x) => (x.querySelector('.fp-t').textContent.match(/^\((\w+)\)/) || [])[1]).join(''), inks: new Set(ps.slice(1).map((x) => x.querySelector('.fp-t').style.borderTopColor)).size, notes: d.body.innerText };
    });
    check(ff.keys.length === n + 1 && ff.keys.slice(1).every((k, i) => k === 'interp-' + i) && ff.circles.every((x) => x === ff.circles[0]) && !/The figure shows the first/.test(lay.notes),
      'figure with ' + n + ' interpreters: ' + ff.keys.length + ' panels, all points in each, no note that only some are shown (' + tag + ')');
    check(lay.rows === rows && lay.w.every((x) => Math.abs(x - lay.w[0]) < 0.2) && Math.min(lay.w[0], lay.h) >= 25 && lay.letters === 'abcdefghi'.slice(0, n + 1) && lay.inks === n,
      'in ' + lay.rows + ' rows of panels ' + lay.w[0].toFixed(1) + ' x ' + lay.h.toFixed(1) + ' mm, letters (' + lay.letters + '), a colour of its own for each interpreter');
    await fp.close();
  }

  /* ---------- 5. findings 19 to 22 on the real data of the test of 15/12: a map of 7 classes at 4.5 cm, a stratified sample of
     50 points with 8 spare points, one interpreter who labelled 11 points (2 Unclear, each replaced by a spare point). The files are
     local and not in the repository (PV_OWNTEST names their folder); without them this part is skipped. What it writes goes to
     PV_OWNTEST_OUT (default tests/_shots/owntest). ---------- */
  {
    const OWN = path.resolve(process.env.PV_OWNTEST || ROOT + '/local/owntest_2026-12-15').replace(/\\/g, '/'), OWNOUT = path.resolve(process.env.PV_OWNTEST_OUT || OUT + '/owntest').replace(/\\/g, '/');
    const ST = OWN + '/map_7band_ovr_sample', NAMES = ['Tree', 'Building', 'Road', 'Vehicle', 'Grass', 'Bare Soil', 'Shadow-Noise'], CODES = ['1', '2', '3', '4', '5', '6', '7'];
    if (!fs.existsSync(OWN + '/map_7band_ovr.tif')) console.log('  skip   5: the files of the test of 15/12 are not in ' + OWN);
    else {
      fs.mkdirSync(OWNOUT, { recursive: true });
      const pg = await openPage();
      await (await pg.$('#mfile')).uploadFile(OWN + '/map_7band_ovr.tif'); await W(pg, 'PV.cmpState.map || PV.cmpState.mapErr');
      await step(pg, 1);
      await (await pg.$('#lfile')).uploadFile(ST + '_interpreters_interp-01_labels.csv', ST + '_interpreters_interp-01_record.json', OWN + '/map_7band_ovr_sampling.json', ST + '.csv');
      await W(pg, 'PV.cmpState.labels.length===1 && PV.cmpState.records.length===1 && !!PV.cmpState.sampling && !!PV.cmpState.samplingPts'); await sleep(200);
      await step(pg, 2); await W(pg, 'PV.cmpState.sample.state==="done"||PV.cmpState.sample.state==="error"'); await sleep(300);
      /* 19: the names of the map codes come from the strata of the sampling record, in step 3 and in step 4, marked as such */
      const s3 = await pg.evaluate(() => { const t = Array.from(document.querySelectorAll('#stepBody table.kv')).pop(); return { head: t.querySelector('thead').innerText, rows: Array.from(t.querySelectorAll('tbody tr td:first-child')).map((td) => td.innerText.trim()) }; });
      check(/names from the sampling record/.test(s3.head) && s3.rows.join('|') === CODES.map((c, i) => c + ' ' + NAMES[i]).join('|'), '19: step 3 names the map codes from the strata of the sampling record, marked "names from the sampling record": ' + s3.rows.join(', '));
      await pg.screenshot({ path: OUT + '/compare_owntest_3_points.png' });
      await step(pg, 3);
      const s4 = await pg.evaluate((CODES) => { const S = PV.cmpState; return { rows: CODES.map((c) => [S.codeNames[c], S.nameSrc[c], S.mapHow[c], S.mapping[c], document.querySelector('[data-nm="' + c + '"]').value].join('/')),
        line: Array.from(document.querySelectorAll('#stepBody span.muted')).map((e) => e.innerText).find((t) => /^Names of the map classes/.test(t)) || '', tags: Array.from(document.querySelectorAll('#stepBody .maptab .src')).filter((e) => e.innerText === 'from the sampling record').length,
        open: PV._cmp.checks().filter((c) => c.st === 'fail' || c.st === 'pend').map((c) => c.t), confirmed: S.mappingConfirmed }; }, CODES);
      check(s4.rows.every((r, i) => r === [NAMES[i], 'record', 'record', NAMES[i], NAMES[i]].join('/')) && s4.line === 'Names of the map classes: from the sampling record map_7band_ovr_sampling.json. Check them and edit any that is wrong.' && s4.tags === 7,
        '19: step 4 takes the 7 names from the sampling record, matches each to the reference class of the same name and marks every row "from the sampling record" (' + s4.rows.join(', ') + ')');
      check(!s4.confirmed && s4.open.includes('Confirm the class mapping'), '19: the user is still asked to confirm the mapping before the report opens');
      await pg.screenshot({ path: OUT + '/compare_owntest_4_mapping.png', fullPage: true });
      /* 20: a choice made by hand and cleared again is no choice: typing the name matches the row again */
      await pg.select('[data-map="3"]', 'Tree'); await sleep(150);
      const m1 = await S(pg, 'PV.cmpState.mapping["3"] + "/" + PV.cmpState.mapHow["3"]');
      await pg.select('[data-map="3"]', ''); await sleep(150);
      const m2 = await S(pg, 'PV.cmpState.mapping["3"] + "/" + PV.cmpState.mapHow["3"]');
      await pg.$eval('[data-nm="3"]', (el) => { el.focus(); el.select(); }); await pg.keyboard.press('Backspace'); await pg.keyboard.press('Tab'); await sleep(250);
      const m3 = await S(pg, 'PV.cmpState.mapping["3"] + "/" + PV.cmpState.mapHow["3"] + "/" + (PV.cmpState.codeNames["3"] || "")');
      await pg.click('[data-nm="3"]'); await pg.keyboard.type('Road'); await pg.keyboard.press('Tab'); await sleep(250);
      const m4 = await S(pg, 'PV.cmpState.mapping["3"] + "/" + PV.cmpState.mapHow["3"] + "/" + PV.cmpState.nameSrc["3"] + "/" + document.querySelector(\'[data-map="3"]\').value');
      check(m1 === 'Tree/user' && m2 === '/' && m3 === '//' && m4 === 'Road/name/user/Road', '20: map class 3 chosen by hand (' + m1 + '), cleared (' + m2 + '), its name cleared (' + m3 + ') and typed again: matched again (' + m4 + ')');
      await pg.click('#confirmMap'); await sleep(150);
      await step(pg, 4); await sleep(200);
      const s5 = await pg.evaluate(() => ({ st: PV.cmpState.design + '/' + PV.cmpState.designFrom + '/' + PV.cmpState.areaSource, led: PV._cmp.checks().map((c) => c.st + ': ' + c.t + ' | ' + c.d) }));
      check(s5.st === 'strat/record/record', '21: design and class areas come from the sampling record (' + s5.st + ')');
      check(s5.led.some((l) => /^warn: 3 map classes with 1 labelled point \| 2 Building, 3 Road, 5 Grass\. A confidence interval needs at least 2 points in every map class/.test(l)) && s5.led.some((l) => /^warn: 2 map classes without labelled points \| 1 Tree \(15\.76 % of the map\), 7 Shadow-Noise \(5\.74 % of the map\)\. The estimates describe the rest of the map/.test(l)) && s5.led.some((l) => /^warn: interp-01: labelling not finished, 41 of 52 points without a label \| The report is marked "Incomplete"/.test(l)),
        '21/22: the checks count the points interp-01 can use: 3 map classes with 1 labelled point, 2 without labelled points with their share of the map, and the labelling is not finished');
      await step(pg, 5); await W(pg, 'PV.cmpState.html'); await sleep(800);
      const rep = () => pg.evaluate(() => { const d = document.getElementById('rframe').contentDocument, M = PV.cmpState.model; return { summary: d.getElementById('sec-summary').innerText, interp: d.getElementById('sec-interp-0').innerText, mapping: d.getElementById('sec-mapping').innerText, notes: d.getElementById('sec-notes').innerText, body: d.body.innerText, title: d.title,
        wm: d.querySelectorAll('.wm').length, bg: decodeURIComponent(getComputedStyle(d.querySelector('section')).backgroundImage), mark: M.meta.mark, draft: M.meta.draft, inc: JSON.stringify(M.meta.incomplete),
        note: (document.getElementById('incnote') || {}).innerText || '', row: (document.getElementById('wrow') || {}).innerText || '',
        tables: Array.from(d.querySelectorAll('#sec-interp-0 table')).map((t) => ({ head: t.querySelector('thead') ? t.querySelector('thead').innerText : '', rows: Array.from(t.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children).map((td) => td.innerText.trim().replace(/\s+/g, ' ')).join(' | ')) })) }; });
      let R = await rep();
      console.log('         page 1: ' + R.summary.replace(/\s*\n\s*/g, ' / ').slice(0, 1400));
      check(/Against interp-01, the overall accuracy of the map is 84\.4 % \(95 % confidence interval not estimable\), from 9 of 52 points\./.test(R.summary), '21: page 1 gives the overall accuracy 84.4 % with "95 % confidence interval not estimable", from 9 of 52 points');
      check(R.summary.includes('Covers 78.5 % of the map: map classes Tree and Shadow-Noise have no labelled points.') && R.summary.includes('Confidence interval not estimable: map classes Building, Road and Grass have only 1 labelled point, and every map class needs at least 2.'), '21: next to it, one short line each: the share of the map the estimate covers with the classes that have no points, and why there is no interval');
      check(/95 % CI not estimable · 9 points used · 78\.5 % of the map/.test(R.summary) && !/84\.4 to 84\.4/.test(R.body), '21: the tile says the same, and "84.4 to 84.4" is printed nowhere');
      check(/Incomplete\. interp-01 labelled 11 of 52 points\. The figures will change when the labelling is finished\./.test(R.summary) && R.mark === 'Incomplete' && R.draft && R.wm === 1 && /Incomplete/.test(R.bg) && /^INCOMPLETE Accuracy report, map_7band_ovr\.tif/.test(R.title) && R.inc === '[{"id":"interp-01","total":52,"labelled":11,"left":41}]',
        '22: 11 of 52 points labelled: page 1 says "Incomplete" and why, every sheet carries the word, the document title starts with INCOMPLETE');
      check(/^Labelling not finished\. interp-01 labelled 11 of 52 points\. Every page is marked "Incomplete" until each point has a label\. To finish, label the rest on the labelling page, export the labels and open the new labels file in step 2\./.test(R.note), '22: the page says that the labelling is not finished and how to finish it');
      const tab = (re) => (R.tables.find((t) => re.test(t.head)) || { rows: [] }).rows.map((r) => r.split(' | '));
      const acc = tab(/User's accuracy/), cls = (n) => acc.find((r) => r[0] === n) || [];
      check(/\(not estimable\)$/.test(cls('Building')[3]) && /\(not estimable\)$/.test(cls('Road')[3]) && /\(not estimable\)$/.test(cls('Grass')[3]) && /\(\d+\.\d to \d+\.\d\)$/.test(cls('Vehicle')[3]) && /\(\d+\.\d to \d+\.\d\)$/.test(cls('Bare Soil')[3]) && cls('Tree')[3] === 'n/a' && acc.length === 7 && acc.every((r) => (r[4] === 'n/a' || /\(not estimable\)$/.test(r[4])) && (r[5] === 'n/a' || /\(not estimable\)$/.test(r[5]))) && R.interp.includes('"Not estimable": map classes Building, Road and Grass have only 1 labelled point, and every map class needs at least 2.'),
        '21: per class: the user\'s accuracy of Building, Road and Grass (1 point each) is "not estimable", Vehicle (2 points) and Bare Soil (4) keep their interval; producer\'s accuracy and F1 draw on every map class and are "not estimable" or n/a; one line says why');
      const area = tab(/Estimated share/);
      check(area.length === 7 && area.every((r) => /\(not estimable\)$/.test(r[2]) && r[4] === 'not estimable') && R.interp.includes('Covers 78.5 % of the map: map classes Tree and Shadow-Noise have no labelled points. The area estimates leave that part of the map out.') && /Overall accuracy 84\.4 % \(95 % CI not estimable\)/.test(R.interp), '21: area per class: the estimates stay, every interval is "not estimable", and the part of the map left out is named');
      check(R.mapping.split('same name, the code named in the sampling record, confirmed by the user').length - 1 === 6 && R.notes.includes('Names of the map codes: from the sampling record map_7band_ovr_sampling.json, partly edited by you.'), '19: the report says which names came from the sampling record (6 codes; code 3 was typed again by hand)');
      await pg.screenshot({ path: OUT + '/compare_owntest_6_report.png' });
      await pg.click('#wack'); await W(pg, 'PV.cmpState.html && !PV._cmp.isDraft()'); await sleep(600);
      R = await rep();
      check(!R.draft && R.mark === 'Incomplete' && R.wm === 1 && /Incomplete/.test(R.bg) && /^Labelling not finished/.test(R.note) && /The "Incomplete" mark stays until the labelling is finished/.test(R.row), '22: accepting the warnings does not remove the "Incomplete" mark');
      const csvO = await download(pg, '#rcsv', '_TABLES.csv');
      fs.copyFileSync(csvO, OWNOUT + '/page_owntest_strat.csv');
      const tc = fs.readFileSync(csvO, 'utf8');
      check(/meta,,report,incomplete,yes/.test(tc) && /meta,,report,draft,no/.test(tc) && /overall,interp-01,overall,oa,0\.8439/.test(tc) && /overall,interp-01,overall,oa_se,\r\n/.test(tc) && /overall,interp-01,overall,oa_lo,\r\n/.test(tc) && /overall,interp-01,overall,oa_ci,not estimable/.test(tc) && /overall,interp-01,overall,map_share_used,0\.7849/.test(tc),
        '21/22: the tables CSV says incomplete, gives OA 0.8439 with blank standard error and interval and "not estimable", and the map share used, 0.7849');
      const cfgO = OWNOUT + '/check_owntest.json', pyO = OWNOUT + '/check_owntest_strat.csv';
      fs.writeFileSync(cfgO, JSON.stringify({ classes: ['Tree', 'Building', 'Vehicle', 'Grass', 'Bare Soil', 'Shadow-Noise', 'Road'], mapping: Object.fromEntries(CODES.map((c, i) => [c, NAMES[i]])) }));
      python(['--map', OWN + '/map_7band_ovr.tif', '--labels', ST + '_interpreters_interp-01_labels.csv', '--config', cfgO, '--design', 'strat', '--areas', OWN + '/map_7band_ovr_sampling.json', '--out', pyO]);
      compare('21: the data of 15/12, stratified, class areas of the sampling record (blank intervals and "not estimable" rows included)', OWNOUT + '/page_owntest_strat.csv', pyO);
      fs.writeFileSync(OWNOUT + '/owntest_report.html', await S(pg, 'PV.cmpState.html'));
      const op = await browser.newPage();
      await op.goto('file:///' + OWNOUT + '/owntest_report.html');
      await op.pdf({ path: OWNOUT + '/owntest_report.pdf', preferCSSPageSize: true, printBackground: true });
      await (await op.$('#sec-summary')).screenshot({ path: OUT + '/compare_owntest_report_1.png' });
      await (await op.$('#sec-interp-0')).screenshot({ path: OUT + '/compare_owntest_report_interp.png' });
      await op.close();
      /* 19: a sampling record made from another map file does not name the codes by itself; the button of step 4 does */
      const other = JSON.parse(fs.readFileSync(OWN + '/map_7band_ovr_sampling.json', 'utf8')); other.map.sha256 = 'ab'.repeat(32);
      fs.writeFileSync(OWNOUT + '/othermap_sampling.json', JSON.stringify(other));
      await step(pg, 1);
      await (await pg.$('#lfile')).uploadFile(OWNOUT + '/othermap_sampling.json'); await W(pg, 'PV.cmpState.sampling && PV.cmpState.sampling.name==="othermap_sampling.json"'); await sleep(300);
      await step(pg, 3);
      const nm = (CODES) => ({ src: CODES.map((c) => PV.cmpState.nameSrc[c] || '-').join(','), map: CODES.map((c) => PV.cmpState.mapping[c] || '-').join(','), how: CODES.map((c) => PV.cmpState.mapHow[c] || '-').join(','), btn: !!document.getElementById('recnames'), confirmed: PV.cmpState.mappingConfirmed });
      const b0 = await pg.evaluate(nm, CODES);
      await pg.click('#recnames'); await sleep(250);
      const b1 = await pg.evaluate(nm, CODES);
      check(b0.src === '-,-,user,-,-,-,-' && b0.map === '-,-,Road,-,-,-,-' && b0.btn && !b0.confirmed && b1.src === CODES.map(() => 'record').join(',') && b1.map === NAMES.join(',') && b1.how === CODES.map(() => 'record').join(',') && !b1.btn && !b1.confirmed,
        '19: a sampling record of another map file names no code by itself (' + b0.src + '); "Use the names of the sampling record" names all 7 and matches them, to be confirmed again');
      await pg.close();
    }
  }

  /* ---------- 6. labels decided from those of the interpreters are not one more interpreter; labels of another project with the same id ---------- */
  {
    const pg = await openPage(), DO = OUT + '/compare_decided'; fs.mkdirSync(DO, { recursive: true });
    const ck = () => S(pg, 'PV._cmp.checks().filter((c) => c.g === "Labels").map((c) => c.st + " " + c.t + " | " + c.d).join("\\n")');
    await (await pg.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(pg, 'PV.cmpState.map');
    await step(pg, 1); await (await pg.$('#lfile')).uploadFile(...LABELS);
    await W(pg, 'PV.cmpState.labels.length===2 && PV.cmpState.records.length===2'); await sleep(200);
    /* labels of another project (its points carry other ids) whose interpreter has the same id, opened after the right ones */
    const own = fs.readFileSync(LABELS[0], 'utf8').split(/\r?\n/).filter(Boolean);
    fs.writeFileSync(DO + '/other_labels_interp-A.csv', own.concat(own.slice(1, 11).map((l) => l.replace(/^D/, 'Y'))).map((l) => l.replace(/^D/, 'Z')).join('\r\n') + '\r\n');
    const recsOf = () => S(pg, 'PV.cmpState.labels.map((L) => L.name + ">" + (L.record ? L.record.name : "-")).join(" ")');
    await (await pg.$('#lfile')).uploadFile(DO + '/other_labels_interp-A.csv'); await W(pg, 'PV.cmpState.labels.length===3'); await sleep(200);
    const r1 = await recsOf(), c1 = await ck();
    check(r1.includes('synthetic_labels_interp-A.csv>synthetic_record_interp-A.json') && r1.includes('other_labels_interp-A.csv>-'), 'a record stays with the labels of its own project: ' + r1);
    check(/fail Interpreter ids not distinct \| interp-A appears in two files\. Remove one of the two/.test(c1), 'the message says to remove one of the two files');
    /* the other way round: the wrong file first in the list, the right one after it */
    await S(pg, '(() => { const L = PV.cmpState.labels; L.unshift(L.pop()); })()');
    await (await pg.$('#lfile')).uploadFile(LABELS[2]); await sleep(500);
    const r2 = await recsOf();
    check(r2.includes('synthetic_labels_interp-A.csv>synthetic_record_interp-A.json') && r2.includes('other_labels_interp-A.csv>-'), 'in any order of the files: ' + r2);
    await step(pg, 0); await step(pg, 1);
    const k = await S(pg, 'PV.cmpState.labels.findIndex((L) => L.name === "other_labels_interp-A.csv")');
    await pg.click('[data-rm="' + k + '"]'); await W(pg, 'PV.cmpState.labels.length===2'); await sleep(200);
    const r3 = await recsOf();
    check(/interp-A\.csv>synthetic_record_interp-A\.json/.test(r3) && /interp-B\.csv>synthetic_record_interp-B\.json/.test(r3) && await S(pg, 'PV.cmpState.records.length===2'), 'removing the wrong file leaves the record of the right one: ' + r3);
    /* Resolve disagreements, all but one point, and the decided labels used here */
    const line = await S(pg, '(document.querySelector(".adjline")||{}).innerText||""');
    await pg.click('[data-resolve]'); await sleep(300); await pg.type('#rsAdj', 'judge-1'); await sleep(150);
    const nd = await S(pg, '(() => { const c = [...document.querySelectorAll(".rscard")]; c.slice(1).forEach((x) => x.querySelector("[data-dec]").click()); return c.length; })()'); await sleep(300);
    /* the pictures: as wide as the window allows, a crosshair of a light and a dark line, and the row of Esri where the project has it (no network: its drawing is replaced here) */
    await S(pg, '(() => { window.__esri = 0; PV.refImagery.draw = async (o) => { window.__esri++; o.canvas.width = o.canvas.height = o.side; const c = o.canvas.getContext("2d"); c.fillStyle = "#123456"; c.fillRect(0, 0, o.side, o.side); return { ok: true, z: 17, date: "2023-05-04" }; }; })()');
    /* the project file of the image, as the labelling page saves it, with the Esri column, which the synthetic records do not have */
    const ix = await browser.newPage(); await ix.goto('file:///' + ROOT + '/index.html'); await S(ix, 'window.__p = ""; PV.download = (n, t) => { window.__p = t; }');
    await ix.click('#pathCoord'); await (await ix.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(ix, 'PV.state.R && !PV.state.reading');
    await step(ix, 2); await (await ix.$('#pfile')).uploadFile(DEMO + '/points_demo_utm.csv'); await W(ix, 'PV.state.built'); await ix.click('#pconf'); await step(ix, 3); await W(ix, 'PV.state.check.state === "done"');
    await step(ix, 4); await (await ix.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(200); await step(ix, 5); await W(ix, 'PV.state.stretchState === "done"'); await ix.click('#psave'); await W(ix, 'window.__p');
    fs.writeFileSync(DO + '/project.json', JSON.stringify(Object.assign(JSON.parse(await S(ix, 'window.__p')), { esri_imagery: true }))); await ix.close();
    await (await pg.$('#rsFiles')).uploadFile(DO + '/project.json', DEMO + '/sentinel2_l2a_lesvos_demo.tif');
    await W(pg, 'document.querySelectorAll(".rscard .rsimg img").length === ' + nd); await W(pg, 'Object.values(PV.aiJudge._test.J.pics).filter((x) => x.esri).length === ' + nd + ' && !PV.aiJudge._test.J.imgBusy'); await sleep(300);
    const pic = await pg.evaluate(async () => {
      const im = document.querySelector('.rsimg img'), J = PV.aiJudge._test.J, pr = J.project; await im.decode();
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
      const chip = (c.width - 170) / pr.mags.length - 4, d = x.getImageData(170 + 2, 40 + (chip + 4) * pr.views.length + 2, 1, 1).data;
      const y0 = Math.round(40 + chip / 2), row = x.getImageData(170 + Math.round(chip * 0.36), y0 - 8, Math.round(chip * 0.05), 16).data; let w = 0, b = 0;
      for (let i = 0; i < row.length; i += 4) { if (row[i] > 250 && row[i + 1] > 250 && row[i + 2] > 250) w++; if (row[i] < 5 && row[i + 1] < 5 && row[i + 2] < 5) b++; }
      return { shown: Math.round(im.getBoundingClientRect().width), esri: Array.from(d).slice(0, 3).join(), calls: window.__esri, mags: pr.mags.length, w, b, note: document.querySelector('.rsfrom').innerText, asked: Object.keys(J.imgs).length };
    });
    check(pic.shown > 600 && pic.w > 0 && pic.b > 0, 'the picture of a point is ' + pic.shown + ' px wide in a window of 1500 px, with a white line in a black one as crosshair');
    check(pic.esri === '18,52,86' && pic.calls === nd * pic.mags && /sends the place of each point to Esri/.test(pic.note) && pic.asked === 0, 'the project has the Esri column: its imagery is the last row, and the page says what goes to Esri; the picture for the AI is not touched');
    for (const [w, h] of [[1366, 768], [1920, 1080]]) { await pg.setViewport({ width: w, height: h }); await S(pg, 'document.querySelector(".rscard").scrollIntoView()'); await sleep(200); await pg.screenshot({ path: OUT + '/compare_resolve_' + w + '.png' }); }
    await pg.setViewport({ width: 1500, height: 1000 });
    await pg.click('#rsUse'); await W(pg, 'PV.cmpState.labels.length === 3 && !document.querySelector("#s-resolve.on")'); await sleep(400);
    const c2 = await ck();
    check(/pass 2 interpreters: interp-A, interp-B \|[^\n]*decided-judge-1/.test(c2) && !/3 interpreters/.test(c2), 'the checks count 2 interpreters and name the decided set beside them: ' + (c2.match(/2 interpreters[^\n]*/) || [''])[0]);
    check(/pass 2 of 2 project records/.test(c2) && /not needed/.test(await S(pg, 'document.querySelector("#stepBody").innerText')), 'no project record is asked for the decided labels, which never have one');
    check(/warn decided-judge-1: 2 of 60 points not decided yet \|[^\n]*"Resolve disagreements"[^\n]*1 point has no label from any interpreter/.test(c2) || /warn decided-judge-1: 1 of 60 points not decided yet \|[^\n]*"Resolve disagreements"/.test(c2), 'its missing point says how to go on: ' + (c2.match(/decided-judge-1: [^\n]*/) || [''])[0]);
    check(!/without a confidence/.test(c2) && !/decided-judge-1: labelling not finished/.test(c2), 'no confidence level and no more labelling is asked for the decided labels');
    await pg.screenshot({ path: OUT + '/compare_decided_step2.png' });
    await step(pg, 2); await W(pg, 'PV.cmpState.sample.state==="done"'); await step(pg, 3); await pg.click('#confirmMap'); await sleep(150); await step(pg, 4); await pg.click('#dstrat'); await W(pg, 'PV.cmpState.areasState==="done"'); await sleep(200);
    await step(pg, 5); await W(pg, 'PV.cmpState.html'); await sleep(800);
    const rp = await S(pg, '(() => { const d = document.getElementById("rframe").contentDocument, t = (q) => (d.querySelector(q) || { innerText: "" }).innerText.replace(/\\s+/g, " "); return { one: t("#sec-summary"), agr: [...d.querySelectorAll("#sec-agreement > :not(.runhead)")].map((e) => e.innerText).join(" ").replace(/\\s+/g, " "), prov: t("#sec-provenance"), met: t("#sec-methods"), n: PV.cmpState.model.agreement.length, ids: PV.cmpState.model.interpreters.map((x) => x.id + ":" + !!x.est).join(" "), dis: PV.cmpState.model.agreement[0].disagree.length, mis: PV.cmpState.model.agreement[0].missing.length }; })()');
    check(rp.n === 1 && !/decided-judge-1/.test(rp.agr.replace(/decided by[^.]*\./, '')), 'the agreement section compares the two interpreters only: ' + rp.n + ' pair');
    check(/2 interpreters ?interp-A, interp-B; decided: decided-judge-1/i.test(rp.one) && /decided-judge-1 was decided from the interpreters' labels, so it is not blind/.test(rp.one), 'page 1 counts 2 interpreters and says that the decided set is not blind');
    check(/decided-judge-1:true/.test(rp.ids) && /Against decided-judge-1, the overall accuracy/.test(rp.one), 'the accuracy against the decided labels stays');
    check(!/later blind adjudication/.test(rp.agr + rp.met) && /see "Adjudication"/.test(rp.agr), 'the list of disagreements no longer waits for a later adjudication');
    check(!/Project record, decided-judge-1/.test(rp.prov) && !/not given, so the seed/.test(rp.prov), 'no missing record is reported for the decided set');
    check(line.includes('Interpreters disagree on ' + rp.dis + ' point') && nd >= rp.dis && (nd === rp.dis || line.includes('; ' + (nd - rp.dis) + ' more ')), 'step 2 counts the disagreements as the report does (' + rp.dis + ' of ' + nd + '): ' + line);
    await pg.screenshot({ path: OUT + '/compare_decided_report.png' });
    fs.writeFileSync(DO + '/report.html', await S(pg, 'PV.cmpState.html'));
    await pg.close();
  }

  /* a multiband image given as the classified map is refused */
  {
    const pg = await openPage();
    await (await pg.$('#mfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(pg, 'PV.cmpState.map');
    const im = await pg.evaluate(() => PV._cmp.checks().filter((c) => c.st === 'fail').map((c) => c.t + ' | ' + c.d).join(' || '));
    check(/This looks like an image, not a classified map \| 7 bands of decimal values/.test(im), 'an image given as the map: ' + im);
    await pg.close();
  }
  check(errs.length === 0, 'no console errors' + (errs.length ? ': ' + errs.join(' || ') : ''));
  await browser.close();
  console.log(failures ? '\n' + failures + ' CHECK(S) FAILED' : '\nALL CHECKS PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
