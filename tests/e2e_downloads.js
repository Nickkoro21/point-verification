// Point Verification: the download buttons of all three pages. AGPL-3.0-or-later
//   node tests/e2e_downloads.js      (needs puppeteer-core and Edge or Chrome; no network, no API cost)
// Every download button gives a visible sign (a toast "Saved: <file>" and a check mark on the button) and does not save
// the same file twice within a few seconds ("Already saved"). Each export group has one "Download all" that saves
// exactly its files, one after the other: step 6 of sample.html (4), step 6 of compare.html (3, or 2 with one
// interpreter), the export screen of index.html (2), the AI card (3, with the trace) and Resolve disagreements (2).
// While the warnings of a report are not accepted the buttons and the file names say draft. The print buttons give
// the printed document the title that names the PDF like the other files, and put the old title back. Step 2 of
// compare.html: a message about a file belongs to the selection that caused it.
// Downloads go to tests/_shots/downloads/<group>, never to the Downloads folder of the user. The Anthropic API is
// answered by the test (a made-up key, as in tests/e2e_ai.js); every other request that is not a local file is refused.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/downloads';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MAP = DEMO + '/worldcover_2021_v200_lesvos_demo.tif', STEM = 'worldcover_2021_v200_lesvos_demo';
const LABELS = ['synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'].map((f) => DEMO + '/' + f);
const KEY = 'sk-ant-test-good-0123456789abcdef';             // made up; the mock below accepts it, nothing leaves the test
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SEVERAL = ' If the browser asks, allow it.';           // added to the toast of the first Download all of a page
const TO = ' to your downloads folder.';                     // the toast of several files is one short line, without their names
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '   ok  ' : ' FAIL  ') + what); };
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });

/* ---- files of the test ---- */
const FIX = DIR + '/_fixtures';
fs.mkdirSync(FIX, { recursive: true });
const demoPts = fs.readFileSync(DEMO + '/points_demo_utm.csv', 'utf8').trim().split(/\r?\n/);
fs.writeFileSync(FIX + '/six_points.csv', 'point_id,x,y,crs\n' + demoPts.slice(1, 7).map((l, k) => { const c = l.split(','); return ['P00' + (k + 1), c[1], c[2], 'EPSG:32635'].join(','); }).join('\n') + '\n');
fs.writeFileSync(FIX + '/demo_project.json', JSON.stringify({ kind: 'point-verification-project', app: 'Point Verification', version: '0.4.4', raster: { name: 'x.tif' }, points: { name: 'x.csv' } }));
fs.writeFileSync(FIX + '/notes.json', JSON.stringify({ hello: 'this is not a file of Point Verification' }));
fs.writeFileSync(FIX + '/demo_sample_interpreters.csv', 'point_id,x,y,crs,backup,group,order\nP001,26.5,39.1,EPSG:4326,0,GKQW,\n');
fs.writeFileSync(FIX + '/demo_sample.csv', 'point_id,x,y,crs,stratum_code,stratum_name,backup,group,order\nP001,26.5,39.1,EPSG:4326,10,Tree cover,0,GKQW,1\n');

/* ---- the mock of the Anthropic API: every point gets the first class ---- */
const CORS_H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-expose-headers': '*' };
const CLASS0 = JSON.parse(fs.readFileSync(DEMO + '/classes_demo.json', 'utf8')).classes[0].name;
const net = [];
let calls = 0;
function handle(req) {
  const u = req.url();
  if (/^(file|data|blob|about):/.test(u)) return req.continue();
  if (!u.startsWith('https://api.anthropic.com')) { net.push(u); return req.abort('blockedbyclient'); }
  if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS_H, body: '' });
  const json = (o) => req.respond({ status: 200, headers: Object.assign({}, CORS_H, { 'content-type': 'application/json', 'request-id': 'req_test_' + (++calls) }), body: JSON.stringify(o) });
  if (!(req.headers().authorization || req.headers()['x-api-key'] || '').includes(KEY)) return req.respond({ status: 401, headers: CORS_H, body: '{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}' });
  if (/\/v1\/models/.test(u)) return json({ data: ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5'].map((id) => ({ id, type: 'model' })), has_more: false });
  if (/count_tokens/.test(u)) return json({ input_tokens: 1904 });
  return json({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [{ type: 'text', text: JSON.stringify({ label: CLASS0, confidence: 'high', reason: 'Test answer from the mock.' }) }], stop_reason: 'end_turn', stop_details: null,
    usage: { input_tokens: 2512, output_tokens: 70, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens_details: { thinking_tokens: 0 } } });
}

/* the clock of the page for its toasts, check marks and the guard of a few seconds: it stands still while the test waits for
   files on the disk (a busy disk can take longer than those seconds), and goes on afterwards from where it stopped */
const CLOCK = () => {
  const now = Date.now.bind(Date), st = window.setTimeout.bind(window), ct = window.clearTimeout.bind(window), q = new Map();
  let lost = 0, held = 0, id = 1e9;
  const page = () => (held || now()) - lost;
  Date.now = page;
  window.setTimeout = (f, ms, ...a) => { if (typeof f !== 'function' || !(ms >= 2000)) return st(f, ms, ...a); q.set(++id, { due: page() + ms, f: () => f(...a) }); return id; };
  window.clearTimeout = (i) => { if (!q.delete(i)) ct(i); };
  window.setInterval(() => { const t = page(); Array.from(q).forEach(([i, x]) => { if (x.due <= t && q.delete(i)) x.f(); }); }, 50);
  window.__clock = (on) => { if (on && !held) held = now(); else if (!on && held) { lost += now() - held; held = 0; } };
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 }, protocolTimeout: 600000, timeout: 180000 });
  const errs = [];
  async function openPage(file) {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));       // "Leave site?" when a page with open files is closed or reloaded
    await p.evaluateOnNewDocument(CLOCK);
    await p.evaluateOnNewDocument(() => { try { sessionStorage.setItem('pv1:aipanel', 'lab'); } catch (e) { /* none */ } });   // the part of the panel with the AI interpreter is open
    await p.setRequestInterception(true);
    p.on('request', (r) => { try { handle(r); } catch (e) { console.log('mock error', e.message); } });
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    return p;
  }
  /* the folder the browser saves to: one per group, set again for every page that downloads */
  async function into(p, name) {
    const d = DIR + '/' + name;
    fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true });
    const cdp = await p.createCDPSession();
    /* every download the browser starts is counted: the folder alone cannot show a second copy, because with a set
       download folder this browser writes over a file of the same name */
    curPage = p; began[d] = []; cur = d;                                 // the event reaches every session that asked for it: counted once, for the folder set last
    cdp.on('Browser.downloadWillBegin', (e) => { if (!seen.has(e.guid)) { seen.add(e.guid); began[cur].push(e.suggestedFilename); } });
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: d.replace(/\//g, '\\'), eventsEnabled: true });
    return d;
  }
  const began = {}, seen = new Set(); let cur = '', curPage = null;
  const started = (d, names) => same(began[d] || [], names);   // exactly these downloads were started, each once
  const ls = (d) => fs.readdirSync(d).filter((f) => !/\.crdownload$|\.tmp$/i.test(f)).sort();
  async function files(d, count, ms) {
    await curPage.evaluate(() => window.__clock(true));     // the disk may be slow: the toast and the guard of the page wait with the test
    for (let i = 0; i < (ms || 60000) / 100 && ls(d).length < count; i++) await sleep(100);
    await sleep(700);                                       // a moment more: a file too many would show now
    await curPage.evaluate(() => window.__clock(false));
    return ls(d);
  }
  const same = (a, b) => JSON.stringify(a.slice().sort()) === JSON.stringify(b.slice().sort());
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 120000, polling: 100 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(300); };
  const toast = (p) => E(p, 'document.getElementById("toast").classList.contains("on") ? document.getElementById("toast").textContent : ""');
  const mark = (p, sel) => E(p, (s) => { const b = document.querySelector(s); return !!b && b.classList.contains('dl-ok') && /\u2713/.test(getComputedStyle(b, '::before').content); }, sel);
  const pri = (p, root) => E(p, (r) => [...(r ? document.querySelector(r) : document).querySelectorAll('.btn.pri')].filter((b) => b.getClientRects().length && !b.disabled).map((b) => b.textContent.trim()), root || '');
  const setVal = async (p, sel, v) => { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v)); await sleep(200); };
  /* the print button of a preview frame: the title the printed document has when print() is called, and after the print window closed */
  async function printTitle(p, frame, button) {
    return E(p, async (f, b) => {
      const w = document.getElementById(f).contentWindow, before = w.document.title;
      let during = null; w.print = () => { during = w.document.title; };
      document.getElementById(b).click();
      const kept = w.document.title;
      w.dispatchEvent(new Event('afterprint'));
      return { before, during, kept, after: w.document.title, page: document.title };
    }, frame, button);
  }

  /* ======================= 1. sample.html ======================= */
  console.log('1. sample.html: step 6 and the polygons');
  let p = await openPage('sample.html');
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, 'PV.smpState.areaState === "done"');
  /* two polygons drawn on the map, saved with "Save the polygons" */
  await step(p, 1); await p.click('#adOpen'); await W(p, '!!PV._smp.drawTool()'); await sleep(300);
  await E(p, () => { const b = PV.smpState.map.R.bbox, D = PV.smpState.drawn, x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2, d = (b[2] - b[0]) / 8;
    [[[x - d, y - d], [x + d, y - d], [x + d, y + d], [x - d, y + d]]].forEach((r) => { const ring = PV.aoidraw.normalise(r); D.polys.push({ name: 'Centre', note: '', ring, area: PV.aoidraw.ringArea(ring) }); });
    PV._smp.drawTool().setPolys(D.polys); D.dirty = true; return PV._smp.applyDrawn(); });
  await W(p, '!!PV.smpState.aoi && PV.smpState.areaState === "done" && !!document.getElementById("adSave")'); await sleep(300);
  let d = await into(p, 'sample_polygons');
  await p.click('#adSave');
  let got = await files(d, 2);
  let t1 = await toast(p);
  check(same(got, [STEM + '_aoi.geojson', STEM + '_aoi.gpkg']) && t1 === 'Saved: ' + STEM + '_aoi.geojson and ' + STEM + '_aoi.gpkg. Either opens here again with Choose the polygons.' && await mark(p, '#adSave'),
    'Save the polygons: two files, the toast names both, a check mark on the button (' + got.join(', ') + ')');
  await p.click('#adSave'); await sleep(1200);
  check(same(ls(d), got) && started(d, got) && await toast(p) === 'Already saved: these 2 files', 'a second click within a few seconds starts no download: "' + (await toast(p)) + '"');

  await step(p, 3); await setVal(p, '#ntot', 40);
  await step(p, 5); await setVal(p, '#seed', 4321);
  await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || !!document.getElementById("sfew")', 180000);
  if (await p.$('#sfew')) { await p.click('#sfew'); }
  await W(p, 'PV._smp.exportReady()', 180000); await sleep(500);
  const o = await E(p, '({ int: PV.smpState.out.intName, csv: PV.smpState.out.csvName, gj: PV.smpState.out.gjName, json: PV.smpState.out.jsonName })');
  const four = [o.int, o.csv, o.gj, o.json];
  check(same(four, [STEM + '_sample_interpreters.csv', STEM + '_sample.csv', STEM + '_sample.geojson', STEM + '_sampling.json']), 'step 6 has four files: ' + four.join(', '));
  check(same(await pri(p), ['Download all (4 files)']) && await E(p, '["dint", "dcsv", "dgj", "djson", "dprint", "draw"].every((id) => { const b = document.getElementById(id); return !!b && !b.classList.contains("pri"); })'),
    'one primary button, "Download all (4 files)"; the single files, the plan and Draw again are plain');
  await E(p, 'document.getElementById("dall").scrollIntoView({ block: "center" })'); await sleep(200);
  await p.screenshot({ path: DIR + '/1_sample_step6.png' });
  d = await into(p, 'sample_single');
  await p.click('#dint');
  got = await files(d, 1);
  check(same(got, [o.int]) && await toast(p) === 'Saved: ' + o.int && await mark(p, '#dint'), 'a single file: saved, toast "' + (await toast(p)) + '", a check mark on the button');
  await p.screenshot({ path: DIR + '/1_sample_saved.png' });
  await sleep(2500); await p.click('#dint'); await sleep(1200);          // the second click of a user who saw no sign: 2.5 s later
  check(same(ls(d), [o.int]) && started(d, [o.int]) && await toast(p) === 'Already saved: ' + o.int, 'the same button again after 2.5 s: one download started, one file in the folder, toast "' + (await toast(p)) + '"');
  await p.click('#dall');
  got = await files(d, 4);
  t1 = await toast(p);
  check(same(got, four) && started(d, four) && t1 === 'Saved 3 files' + TO + ' One was already saved.' + SEVERAL && await mark(p, '#dall'),
    'Download all right after: the three other files, no second download of the first (' + began[d].length + ' downloads; toast "' + t1 + '")');
  check(t1.length < 100 && await E(p, '(() => { const t = document.getElementById("toast").getBoundingClientRect(), b = document.getElementById("dall").getBoundingClientRect(); return t.height < 60 && (t.bottom < b.top || t.top > b.bottom || t.right < b.left || t.left > b.right); })()'),
    'the toast is one short line (' + t1.length + ' characters) and does not cover the button');
  await sleep(5200);                                                      // past the few seconds of the guard
  d = await into(p, 'sample_all');
  await p.click('#dall');
  got = await files(d, 4);
  t1 = await toast(p);
  check(same(got, four) && started(d, four) && t1 === 'Saved 4 files' + TO, 'Download all saves exactly the four files of the step (the hint about several files is said once): ' + got.join(', ') + '; toast "' + t1 + '"');
  const sizes = await E(p, '({ int: new Blob([PV.smpState.out.intCsv]).size, json: new Blob([PV.smpState.out.json]).size })');
  check(fs.statSync(d + '/' + o.int).size === sizes.int && fs.statSync(d + '/' + o.json).size === sizes.json && JSON.parse(fs.readFileSync(d + '/' + o.json, 'utf8')).kind === 'point-verification-sampling', 'the files hold what the page made (sizes equal, the record reads as a sampling record)');
  check(await E(p, '!document.getElementById("dint").classList.contains("dl-ok")'), 'the check mark of a button goes after a few seconds');
  let pt = await printTitle(p, 'pframe', 'dprint');
  check(pt.during === STEM + '_sampling_plan' && pt.before === 'Sampling plan: ' + STEM + '.tif' && pt.after === pt.before && pt.page === 'Point Verification: design a sample',
    'Print the sampling plan: the printed document is titled "' + pt.during + '" (the PDF gets that name); after printing the title is "' + pt.after + '" again');
  await p.close();

  /* ======================= 2. compare.html ======================= */
  console.log('2. compare.html: step 6, draft and final');
  p = await openPage('compare.html');
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, 'PV._cmp.S.map || PV._cmp.S.mapErr'); await sleep(300);
  await step(p, 1);
  await (await p.$('#lfile')).uploadFile(...LABELS); await W(p, 'PV._cmp.S.labels.length === 2'); await sleep(500);
  await step(p, 2); await W(p, 'PV._cmp.S.sample.state === "done"');
  await step(p, 3); await p.click('#confirmMap'); await sleep(300);
  await step(p, 4); await p.click('#dstrat'); await W(p, '!!PV._cmp.S.areas', 60000); await sleep(300);
  await step(p, 5); await W(p, 'PV.cmpState.html', 120000); await sleep(600);
  const rstem = await E(p, 'PV.cmpState.model.meta.stem');
  const btns = () => E(p, '[...document.querySelectorAll("#stepBody .rbar button")].map((b) => b.id + ": " + b.textContent + (b.getAttribute("aria-label") ? " [" + b.getAttribute("aria-label") + "]" : ""))');
  let b = await btns();
  check(await E(p, 'PV._cmp.isDraft()') && same(b, ['rall: Download all (4 draft files)', 'rprint: Print or save the draft as PDF', 'rhtml: Draft report (HTML) [Download the draft report (HTML)]', 'rmd: Draft report (Markdown) [Download the draft report (Markdown)]', 'rcsv: Draft tables (CSV) [Download the draft tables (CSV)]', 'rdis: Draft disagreements (CSV) [Download the draft disagreements (CSV)]']) && (await pri(p)).length === 0,
    'warnings not accepted: every button says draft, and none is the primary button: ' + b.map((x) => x.replace(/^\w+: /, '').replace(/ \[.*$/, '')).join(' | '));
  await E(p, 'document.getElementById("rall").scrollIntoView({ block: "center" })'); await sleep(200);
  await p.screenshot({ path: DIR + '/2_compare_draft.png' });
  d = await into(p, 'compare_draft');
  await p.click('#rall');
  got = await files(d, 4);
  const draft3 = [rstem + '_ACCURACY_REPORT_DRAFT.html', rstem + '_TABLES_DRAFT.csv', rstem + '_DISAGREEMENTS_DRAFT.csv', rstem + '_ACCURACY_REPORT_DRAFT.md'];
  check(same(got, draft3) && started(d, draft3) && await toast(p) === 'Saved 4 draft files' + TO + SEVERAL && /class="wm"/.test(fs.readFileSync(d + '/' + draft3[0], 'utf8')), 'Download all saves the four draft files, named _DRAFT: ' + got.join(', '));
  pt = await printTitle(p, 'rframe', 'rprint');
  check(pt.during === rstem + '_ACCURACY_REPORT_DRAFT' && /Accuracy report, /.test(pt.before) && pt.after === pt.before, 'printing the draft: the document is titled "' + pt.during + '", then "' + pt.after + '" again');
  await p.click('#rall'); await sleep(300);                 // a toast about the draft files is up ("Already saved") when the warnings are accepted
  const upBefore = await toast(p);
  await p.click('#wack');
  const upAfter = await toast(p);
  check(upBefore !== '' && upAfter === '', 'accepting the warnings takes a toast about the draft files away ("' + upBefore + '" before, nothing after)');
  await W(p, 'PV.cmpState.html && !PV._cmp.isDraft()'); await sleep(600);
  b = await btns();
  check(same(b, ['rall: Download all (4 files)', 'rprint: Print or save as PDF', 'rhtml: Report (HTML) [Download the report (HTML)]', 'rmd: Report (Markdown) [Download the report (Markdown)]', 'rcsv: Tables (CSV) [Download the tables (CSV)]', 'rdis: Disagreements (CSV) [Download the disagreements (CSV)]']) && same(await pri(p), ['Download all (4 files)']),
    'warnings accepted: the normal names, and "Download all (4 files)" is the one primary button');
  await E(p, 'document.getElementById("rall").scrollIntoView({ block: "center" })'); await sleep(200);
  await p.screenshot({ path: DIR + '/2_compare_final.png' });
  d = await into(p, 'compare_final');
  await p.click('#rall');
  got = await files(d, 4);
  const final3 = [rstem + '_ACCURACY_REPORT.html', rstem + '_TABLES.csv', rstem + '_DISAGREEMENTS.csv', rstem + '_ACCURACY_REPORT.md'];
  check(same(got, final3) && /^meta,,report,draft,no\r?$/m.test(fs.readFileSync(d + '/' + final3[1], 'utf8')) && /^meta,,report,draft,yes\r?$/m.test(fs.readFileSync(DIR + '/compare_draft/' + draft3[1], 'utf8')) && /^SYNTHETIC_worldcover_2021_v200_lesvos_demo_\d{4}-\d\d-\d\d$/.test(rstem),
    'Download all saves the four final files, and the tables say which report is the draft: ' + got.join(', '));
  /* the report as Markdown: the same words and numbers as the HTML, and none of its pictures, fonts or marks */
  const mdF = fs.readFileSync(d + '/' + final3[3], 'utf8'), mdD = fs.readFileSync(DIR + '/compare_draft/' + draft3[3], 'utf8'), htF = fs.readFileSync(d + '/' + final3[0], 'utf8');
  const want = await E(p, (h) => { const x = new DOMParser().parseFromString(h, 'text/html'), t = (e) => e.textContent.replace(/[\s\u00a0]+/g, ' ').trim();
    return { heads: [...x.querySelectorAll('h1,h2,h3')].map(t), tables: [...x.querySelectorAll('table')].filter((e) => e.tHead).map((e) => e.tBodies[0].rows.length), cells: [...x.querySelectorAll('table td')].map(t), h2: x.querySelectorAll('h2').length, oa: [...x.querySelectorAll('.verdict p')].map(t) }; }, htF);
  const flatMd = mdF.replace(/\\([\\`*<|])/g, '$1').replace(/\*\*/g, ''), mdHeads = (flatMd.match(/^#{1,3} .+$/gm) || []).map((x) => x.replace(/^#+ /, '')), mdTables = (flatMd.match(/^\|( --- \|)+\n(\|.*\n?)*/gm) || []).map((x) => x.trim().split('\n').length - 1);
  const lostCells = want.cells.filter((c) => c && !flatMd.includes(c));
  check(same(mdHeads, want.heads) && mdTables.join() === want.tables.join() && !lostCells.length && want.oa.every((x) => flatMd.includes(x)),
    'the Markdown report has every heading (' + mdHeads.length + '), every table with every row (' + mdTables.join(', ') + ') and every cell of the HTML report' + (lostCells.length ? '; missing: ' + lostCells.slice(0, 5).join(' / ') : ''));
  check(!/data:[a-z]+\/|base64|<\/?[a-z]|undefined|\[object/i.test(mdF) && mdF.length < htF.length / 4 && (mdF.match(/^\*Synthetic labels, for testing\./gm) || []).length === want.h2, 'it holds no picture, font or HTML (' + mdF.length + ' characters, the HTML ' + htF.length + '), and says under each main heading that the labels are synthetic');
  check(/Draft: warnings of the checks|Incomplete: the labelling/.test(mdD) && !/Draft: warnings of the checks/.test(mdF), 'the draft says that it is one, the final report does not');
  await p.click('#rhtml'); await sleep(1200);
  check(same(ls(d), final3) && started(d, final3) && await toast(p) === 'Already saved: ' + final3[0], 'a single button right after Download all starts no second download: "' + (await toast(p)) + '"');
  pt = await printTitle(p, 'rframe', 'rprint');
  check(pt.during === rstem + '_ACCURACY_REPORT' && pt.after === pt.before && pt.page === 'Point Verification: compare a map with reference labels', 'Print or save as PDF: the document is titled "' + pt.during + '" (same stem as the files), then "' + pt.after + '" again');

  /* Resolve disagreements: Download all saves the decided labels and the decisions */
  console.log('3. compare.html: Resolve disagreements');
  await step(p, 1); await sleep(300);
  await p.click('[data-resolve]'); await W(p, 'document.querySelector("#s-resolve.on") && document.querySelectorAll(".rscard").length > 0'); await sleep(300);
  await p.type('#rsAdj', 'adj-01'); await sleep(150);
  await p.click('.rscard [data-dec]'); await sleep(300);
  const rsb = await E(p, '[...document.querySelectorAll("#rsBody .foot button")].map((x) => x.textContent)');
  check(same(rsb, ['Use the decided labels in this comparison', 'Download all (2 files)', 'Download decided labels', 'Download decisions']) && same(await pri(p, '#s-resolve'), ['Use the decided labels in this comparison']),
    'Resolve: Download all (2 files) next to the single files; the primary button stays "Use the decided labels in this comparison"');
  d = await into(p, 'resolve');
  await p.click('#rsDlA');
  got = await files(d, 2);
  t1 = await toast(p);
  check(got.length === 2 && got.some((f) => /_decided-adj-01_labels\.csv$/.test(f)) && got.some((f) => /_decided-adj-01_decisions\.json$/.test(f)) && t1 === 'Saved 2 files' + TO && began[d].length === 2 && await mark(p, '#rsDlA'),
    'Download all saves the decided labels and the decisions: ' + got.join(', ') + ' (toast "' + t1.slice(0, 40) + '…", check mark ' + (await mark(p, '#rsDlA')) + ')');
  await p.click('#rsDlD'); await sleep(1200);
  check(ls(d).length === 2 && began[d].length === 2 && /^Already saved: .*_decisions\.json$/.test(await toast(p)), 'the decisions button right after: no second download ("' + (await toast(p)) + '")');
  await p.click('#rsBack'); await sleep(300);

  /* one interpreter: three files */
  await p.click('[data-rm="1"]'); await sleep(400);
  await step(p, 2); await W(p, 'PV._cmp.S.sample.state === "done"'); await step(p, 3); await sleep(200);
  if (await E(p, '!PV._cmp.S.mappingConfirmed')) { await p.click('#confirmMap'); await sleep(200); }
  await step(p, 5); await W(p, 'PV.cmpState.html', 120000); await sleep(600);
  const one = await E(p, '({ all: document.getElementById("rall").textContent, dis: !!document.getElementById("rdis"), files: Object.values(PV._cmp.reportFiles()).map((f) => f.name) })');
  d = await into(p, 'compare_one');
  await p.click('#rall');
  got = await files(d, 3);
  check(/^Download all \(3 (draft )?files\)$/.test(one.all) && !one.dis && same(got, one.files) && got.length === 3, 'one interpreter: "' + one.all + '" saves the report (HTML and Markdown) and the tables, no disagreements file: ' + got.join(', '));
  await p.close();

  /* ======================= 4. compare.html, step 2: a message belongs to its selection ======================= */
  console.log('4. compare.html step 2: messages of a selection');
  p = await openPage('compare.html');
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, 'PV._cmp.S.map'); await sleep(300);
  await step(p, 1);
  const s2 = () => E(p, '({ err: (document.getElementById("lerr") || {}).textContent || "", extra: (document.getElementById("lextra") || {}).textContent || "", state: PV.cmpState.labelsErr, n: PV.cmpState.labels.length, ck: PV._cmp.checks().filter((c) => /not used|not readable/.test(c.t)).map((c) => c.st + " " + c.t) })');
  const pick = async (...f) => { await (await p.$('#lfile')).uploadFile(...f); await sleep(900); };
  await pick(LABELS[0], LABELS[2], FIX + '/demo_project.json');
  let r = await s2();
  check(r.n === 1 && !r.err && r.extra === 'Left out, not needed here: demo_project.json (a project file of the labelling page).' && !r.ck.length,
    'a project file inside the selection is no error: a quiet line "' + r.extra + '", no warning in the checks (it used to go into the report)');
  await p.screenshot({ path: DIR + '/4_compare_left_out.png' });
  await pick(FIX + '/notes.json');
  r = await s2();
  check(/^The file you chose was not used\. notes\.json: not a project record/.test(r.err) && same(r.ck, ['warn A file was not used']), 'a file that is not of the app: "' + r.err.slice(0, 70) + '…", and a warning in the checks');
  await pick(LABELS[1], LABELS[3]);
  r = await s2();
  check(r.n === 2 && !r.err && !r.extra && !r.ck.length, 'the next selection, without that file: the message is gone, also from the checks');
  await pick(LABELS[1], FIX + '/notes.json', FIX + '/demo_sample_interpreters.csv');
  r = await s2();
  check(/^2 of the 3 files you chose were not used\. notes\.json: .* demo_sample_interpreters\.csv: this is the points file for interpreters, which leaves out the map class\. Add the full points file of the sample here/.test(r.err), 'the message says how many files of the selection were left out: "' + r.err.slice(0, 44) + '…"');
  await p.screenshot({ path: DIR + '/4_compare_not_used.png' });
  await p.click('[data-rm="0"]'); await sleep(400);
  r = await s2();
  check(r.n === 1 && !r.err && !r.ck.length, 'Remove changes the list: the message of the earlier selection is gone (it used to stay, and to go into the report)');
  await pick(FIX + '/demo_sample.csv', FIX + '/demo_sample_interpreters.csv');
  r = await s2();
  check(!r.err && /demo_sample_interpreters\.csv \(the points file for interpreters; the full points file is open\)/.test(r.extra), 'the points file for interpreters next to the full points file: left out quietly ("' + r.extra + '")');
  /* two selections that overlap: the first is slow and wrong, the second quick and right. The second one is what the page shows. */
  const race = await E(p, async (good) => {
    const slow = new File(['{"hello": 1}'], 'slow_notes.json'), ab = slow.arrayBuffer.bind(slow);
    slow.arrayBuffer = () => new Promise((res) => setTimeout(() => res(ab()), 900));
    const a = PV._cmp.addLabelFiles([slow]), b = PV._cmp.addLabelFiles([new File([good], 'again_interp-A.csv')]);
    await Promise.all([a, b]);
    return { err: PV.cmpState.labelsErr, sel: PV.cmpState.labelsSel };
  }, fs.readFileSync(LABELS[0], 'utf8'));
  check(!race.err && race.sel && race.sel.n === 1 && race.sel.bad === 0, 'two selections at once are read one after the other: the page shows the result of the later one (no message of the slow, wrong file)');
  await p.close();

  /* ======================= 5. index.html: project file and export ======================= */
  console.log('5. index.html: Save project file and the export screen');
  p = await openPage('index.html');
  await p.click('#pathCoord'); await sleep(300);
  await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_wgs84.geojson'); await W(p, 'PV.state.built');
  await step(p, 3); await W(p, 'PV.state.check.state === "done"');
  await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(300);
  await step(p, 5); await p.type('#iid', 'dl-01'); await W(p, 'PV.state.stretchState === "done"');
  await W(p, '!document.getElementById("startBtn").disabled', 30000);
  d = await into(p, 'index_project');
  await p.click('#psave');
  got = await files(d, 1);
  check(same(got, ['points_demo_wgs84_project.json']) && await toast(p) === 'Saved: points_demo_wgs84_project.json' && await mark(p, '#psave'), 'Save project file: saved, toast "' + (await toast(p)) + '", a check mark');
  const made1 = JSON.parse(fs.readFileSync(d + '/' + got[0], 'utf8')).created;
  await sleep(600); await p.click('#psave'); await sleep(1200);
  const last = await E(p, 'JSON.parse(localStorage.getItem("pv1:lastProject")).created');
  check(same(ls(d), got) && started(d, got) && await toast(p) === 'Already saved: points_demo_wgs84_project.json' && last === made1, 'a second click saves no second copy, and the browser still remembers the project of the file that was saved');
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && PV.state.order.length'); await sleep(1500);
  await p.keyboard.press('2'); await p.keyboard.press('h'); await p.keyboard.press('Enter'); await sleep(600);
  await E(p, 'document.querySelector("#s-label .rail [data-go=done]").click()'); await sleep(300);
  /* since 0.4.6 the single files are small, in a row "Single files:" under Download all, as on the other pages; Finish beside Back to labelling */
  const xb = await E(p, '[...document.querySelectorAll("#s-done button")].map((x) => (x.getAttribute("aria-label") || x.textContent))');
  check(same(xb, ['Download all (2 files)', 'Download labels (CSV)', 'Download project record (JSON)', 'Back to labelling', 'Finish: go to the start page.']) && same(await pri(p, '#s-done'), ['Download all (2 files)']), 'export screen: "Download all (2 files)" is the primary button, the single files stay');
  await p.screenshot({ path: DIR + '/5_index_export.png' });
  d = await into(p, 'index_export');
  await p.click('#dlall');
  got = await files(d, 2);
  const two = ['points_demo_wgs84_dl-01_labels.csv', 'points_demo_wgs84_dl-01_record.json'];
  check(same(got, two) && await toast(p) === 'Saved 2 files' + TO + SEVERAL && await mark(p, '#dlall'), 'Download all saves the labels and the record: ' + got.join(', '));
  await p.click('#dljson'); await sleep(300); await p.click('#dlcsv'); await sleep(1200);
  check(same(ls(d), two) && started(d, two) && /^Already saved: /.test(await toast(p)), 'the single buttons right after: no second downloads ("' + (await toast(p)) + '")');
  await p.close();

  /* ======================= 6. index.html: the AI card ======================= */
  console.log('6. index.html: the card of a finished AI run (mocked API)');
  p = await openPage('index.html');
  await p.click('#pathCoord'); await sleep(300);
  await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(FIX + '/six_points.csv'); await W(p, 'PV.state.built');
  await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(300);
  await step(p, 5); await sleep(300);
  await p.click('#aiBtn'); await sleep(300);
  await p.type('#aiKey', KEY); await p.click('#aiConnect'); await W(p, 'PV.ai.connected()', 20000);
  await W(p, '/Describe the classes|Label with AI/.test(document.getElementById("aiBody").innerText)', 60000);
  if (await p.$('#aiGuideSkip')) { await p.click('#aiGuideSkip'); }
  await W(p, '!!document.getElementById("aiStart")', 30000);
  await W(p, 'PV.aiInterp.state().prefixCounted', 20000).catch(() => {});
  await p.click('#aiStart');
  await W(p, 'PV.aiInterp.counts().allDone === PV.aiInterp.counts().all && PV.aiInterp.state().phase !== "running" && !!document.getElementById("aiDlAll")', 120000); await sleep(400);
  const ab = await E(p, '[...document.querySelectorAll("#aiBody .aicard .airow button")].map((x) => x.id + ": " + x.textContent)');
  const single = await E(p, '(() => { const r = document.querySelector("#aiBody .aicard .aione"), bs = [...r.querySelectorAll("button")]; return { text: r.innerText.replace(/\\s+/g, " ").trim(), aria: bs.map((x) => x.getAttribute("aria-label")), oneLine: new Set(bs.map((x) => Math.round(x.getBoundingClientRect().top))).size === 1 }; })()');
  check(same(ab, ['aiDlAll: Download all (3 files)', 'aiDlLabels: Labels', 'aiDlRecord: Record', 'aiDlTrace: Trace']) && same(await pri(p, '#aiBody .aicard'), ['Download all (3 files)']) && single.text === 'Single files: Labels Record Trace' && same(single.aria, ['Download labels', 'Download record', 'Download trace']) && single.oneLine,
    'the card of a finished run: Download all (3 files), and under it one line "' + single.text + '" (the trace next to labels and record)');
  await p.screenshot({ path: DIR + '/6_ai_card.png' });
  d = await into(p, 'ai_card');
  await p.click('#aiDlAll');
  got = await files(d, 3);
  const base = await E(p, 'PV.aiInterp.files().then((f) => f.base)'), three = [base + '_labels.csv', base + '_record.json', base + '_trace.jsonl'];
  check(same(got, three) && started(d, three) && await toast(p) === 'Saved 3 files' + TO + SEVERAL && await mark(p, '#aiDlAll'), 'Download all saves labels, record and trace: ' + got.join(', '));
  check(got.every((f) => !fs.readFileSync(d + '/' + f, 'utf8').includes(KEY)) && fs.readFileSync(d + '/' + three[2], 'utf8').trim().split('\n').length >= 6, 'the trace holds the requests of the run, and no file holds the key');
  await p.click('#aiDlTrace'); await sleep(300); await p.click('#aiTrace'); await sleep(1200);
  check(same(ls(d), three) && started(d, three) && await toast(p) === 'Already saved: ' + three[2], 'the trace buttons right after (card and foot of the panel): no second download');
  await p.close();

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  check(net.every((u) => /arcgisonline|openstreetmap|tile/.test(u)), 'no request leaves the computer except background map tiles, which the test refuses (' + net.length + ' refused)' + (net.find((u) => !/arcgisonline|openstreetmap|tile/.test(u)) ? ': ' + net.find((u) => !/arcgisonline|openstreetmap|tile/.test(u)) : ''));
  const home = (process.env.USERPROFILE || '').replace(/\\/g, '/') + '/Downloads';
  const stray = fs.existsSync(home) ? fs.readdirSync(home).filter((f) => { try { return Date.now() - fs.statSync(home + '/' + f).mtimeMs < 20 * 60000 && /worldcover_2021_v200_lesvos_demo|points_demo_wgs84|six_points/.test(f); } catch (e) { return false; } }) : [];
  check(!stray.length, 'nothing was saved to the Downloads folder of the user' + (stray.length ? ': ' + stray.join(', ') : ''));
  await browser.close();
  console.log(fails ? fails + ' of ' + n + ' FAILED' : 'ALL PASSED (' + n + ' checks)');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
