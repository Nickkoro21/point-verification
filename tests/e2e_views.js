// Point Verification: the columns of the labelling screen, chosen by the interpreter (js/columns.js), the closer zoom levels
// and the Esri World Imagery column (js/refimagery.js). AGPL-3.0-or-later
// Usage: node tests/e2e_views.js [mock|live|all]      (default mock; needs puppeteer-core, Edge or Chrome, and a Python with GDAL)
//   mock  no network: the tiles and the dates of Esri are answered by the test
//         1. a project as it comes: every interpreter has × and "+", nothing about it in the project file, nothing asked of Esri
//         2. columns: ×, "+", the arrow, up to six, one image stays, the keyboard, Reset, the choice stays for the next points and for
//            the next visit, what is kept with the labels, both layouts, the Esri column closed and added again, a double click on ×
//         3. the project file (an interpreter, a file of before), the setup kept in the browser, a labels file read again
//         4. the reference column: the right ground at the right scale, the dates, the zoom up to ×128, no closer imagery, no
//            connection, the record
//         5. the AI interpreter gets the views of the project and no reference column; the assistant knows the columns on screen
//         6. compare.html reads the longer labels file, and the report names both
//   live  the real service: the imagery and its date at a point of the demo, from a page on file:// and from an https page
// PV_PROFILE: a folder for the browser profile. PV_PARTS=1,4: only these parts (2 makes the files 3 and 6 read).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const MODE = (process.argv[2] || 'mock').toLowerCase();
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/views', DL = DIR + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const PARTS = process.env.PV_PARTS ? process.env.PV_PARTS.split(',').map(Number) : null, part = (k) => !PARTS || PARTS.includes(k);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };

/* ---------------- the mock of the imagery ----------------
   Dark tiles with three marks per demo point, placed from longitude and latitude computed by GDAL, never by the page: red at
   the point, green 100 m east of it on the grid of the image, blue 100 m south of it. */
const SVC = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer';
const mock = { log: [], marks: [], only: '', tiles: 'normal', dates: 'normal', deepest: 19, max: 19, delay: 0 };
const CRC = (() => { const t = new Int32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c; } return t; })();
function png(w, h, rgb) {
  const crc = (b) => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4, 'latin1'); d.copy(o, 8); o.writeUInt32BE(crc(o.subarray(4, 8 + d.length)), 8 + d.length); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc(h * (1 + 3 * w)); for (let y = 0; y < h; y++) rgb.copy(raw, y * (1 + 3 * w) + 1, y * 3 * w, (y + 1) * 3 * w);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const merc = (lon, lat) => { const s = Math.sin(lat * Math.PI / 180); return [lon / 360 + 0.5, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; };
function tilePng(z, y, x) {
  if (z > mock.deepest) return png(256, 256, Buffer.alloc(256 * 256 * 3, 204));      // what Esri sends where it has no imagery at this depth
  const b = Buffer.alloc(256 * 256 * 3, 40), S = 256 * 2 ** z;
  for (const m of mock.marks) if (!mock.only || m.id === mock.only) for (const [k, c] of [['p', 0], ['e', 1], ['s', 2]]) {
    const q = merc(m[k][0], m[k][1]), px = q[0] * S - x * 256, py = q[1] * S - y * 256, r = 3;
    if (px < -r || py < -r || px > 256 + r || py > 256 + r) continue;
    for (let j = Math.max(0, Math.floor(py - r)); j <= Math.min(255, py + r); j++) for (let i = Math.max(0, Math.floor(px - r)); i <= Math.min(255, px + r); i++) if ((i + 0.5 - px) ** 2 + (j + 0.5 - py) ** 2 <= r * r) { b[(j * 256 + i) * 3 + c] = 255; }
  }
  return png(256, 256, b);
}
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
async function handle(req) {
  const url = req.url(), u = url.split('?')[0];
  if (/^(file|data|blob):/.test(url)) return req.continue();
  mock.log.push(u);
  const json = (o) => req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify(o) });
  const t = /\/World_Imagery\/MapServer\/tile\/(\d+)\/(\d+)\/(\d+)$/.exec(u);
  if (t) {
    if (mock.tiles === 'fail') return req.abort('failed');
    if (mock.delay) await sleep(mock.delay);
    return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/png' }, CORS), body: tilePng(+t[1], +t[2], +t[3]) });
  }
  if (u === SVC + '/4/query') {
    if (mock.dates === 'fail') return req.abort('failed');
    if (mock.dates === 'moved') return json({ error: { code: 400, message: 'Invalid layer' } });
    return json({ features: [{ attributes: { SRC_DATE: 20240506, SRC_RES: 0.5, NICE_NAME: 'Vivid', NICE_DESC: 'Vantor', MinMapLevel: 12, MaxMapLevel: mock.max, DrawOrder: 80, ReleaseName: 'R04' } }, { attributes: { SRC_DATE: null, SRC_RES: 15, NICE_NAME: 'TerraColor NextGen', NICE_DESC: 'Earthstar Geographics', MinMapLevel: 0, MaxMapLevel: 11, DrawOrder: 70, ReleaseName: null } }] });
  }
  if (u === SVC + '/identify') {
    if (mock.dates === 'fail') return req.abort('failed');
    return json({ results: [{ layerId: 0, layerName: 'World Imagery', attributes: { 'DATE (YYYYMMDD)': '19990101' } }, { layerId: 7, layerName: 'Citations', attributes: { 'DATE (YYYYMMDD)': '20230102', 'RESOLUTION (M)': '0.3', FROM_CACHE_LEVEL: '0', TO_CACHE_LEVEL: '19', SOURCE: 'Vantor', DRAW_ORDER: '80' } }] });
  }
  return req.abort('blockedbyclient');
}

(async () => {
  fs.mkdirSync(DIR, { recursive: true }); fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  /* the points of the demo and two marks beside each, in longitude and latitude, by GDAL */
  const code = 'import json,sys,csv\nfrom osgeo import osr\nosr.UseExceptions()\na=osr.SpatialReference();a.ImportFromEPSG(32635);b=osr.SpatialReference();b.ImportFromEPSG(4326)\nfor s in (a,b): s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)\nt=osr.CoordinateTransformation(a,b)\no=[]\nfor r in csv.DictReader(open(sys.argv[1])):\n x,y=float(r["x"]),float(r["y"])\n o.append({"id":r["pid"],"p":t.TransformPoint(x,y)[:2],"e":t.TransformPoint(x+100,y)[:2],"s":t.TransformPoint(x,y-100)[:2]})\nprint(json.dumps(o))';
  mock.marks = JSON.parse(execFileSync(PY, ['-I', '-W', 'ignore', '-c', code, DEMO + '/points_demo_utm.csv']).toString());
  const opts = { executablePath: EDGE, headless: 'new', args: [], defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600000, timeout: 180000 };
  if (process.env.PV_PROFILE) { opts.userDataDir = path.join(process.env.PV_PROFILE, 'views_' + Date.now()); fs.mkdirSync(opts.userDataDir, { recursive: true }); }
  const browser = await puppeteer.launch(opts);
  /* the download folder of the whole browser, set before any page opens and again after a page closes */
  const bs = await browser.target().createCDPSession();
  const dlFolder = () => bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
  await dlFolder();
  const errs = [];
  async function open(file, live) {
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));
    if (!live) { await p.setRequestInterception(true); p.on('request', (r) => handle(r).catch((e) => console.log('mock error', e.message))); }
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    await p.evaluate(() => { localStorage.clear(); localStorage.setItem('pv1:basemap', 'none'); });
    await p.reload({ timeout: 120000 });
    return p;
  }
  const close = async (p) => { await p.close({ runBeforeUnload: false }); await dlFolder(); };
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 100 });
  const E = (p, f, ...a) => p.evaluate(f, ...a);
  const step = async (p, i) => { await E(p, (k) => document.querySelector('[data-step="' + k + '"]').click(), i); await sleep(150); };
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png' });
  /* a coordinator with the Sentinel-2 demo and its points, at step 5 */
  async function coordinator(live) {
    const p = await open('index.html', live);
    await p.click('#pathCoord');
    await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, '!!PV.state.R'); await sleep(150);
    await step(p, 2); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_utm.csv'); await W(p, '!!PV.state.built'); await sleep(150);
    await E(p, () => { const c = document.getElementById('pconf'); if (c) c.click(); }); await sleep(150);
    await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await W(p, 'PV.state.classes.length > 2'); await sleep(200);
    return p;
  }
  const views = (p, l) => E(p, (w) => { document.querySelectorAll('[data-v]').forEach((c) => { if (c.checked && !w.includes(c.dataset.v)) c.click(); }); document.querySelectorAll('[data-v]').forEach((c) => { if (!c.checked && w.includes(c.dataset.v)) c.click(); }); }, l);
  const drawn = (p) => W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .chip:not(.ref) .ld")');
  const refDone = (p) => W(p, '!document.querySelector("#rows .chip.ref .ld") || [...document.querySelectorAll("#rows .chip.ref .ld")].every((l) => !/Loading/.test(l.textContent))');
  async function start(p, id) {
    await step(p, 5); await W(p, 'PV.state.stretchState === "done"'); await sleep(150);
    for (let k = 0; k < 4 && await E(p, 'PV.state.interp') !== id; k++) { await p.$eval('#iid', (e) => { e.value = ''; }); await p.type('#iid', id); await sleep(200); }
    await W(p, '!document.getElementById("startBtn").disabled'); await p.click('#startBtn'); await drawn(p); await sleep(200);
  }
  const heads = (p) => E(p, () => [...document.querySelectorAll('#rows .mlab:not(.zl) > b')].map((b) => [...b.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join('').trim()));
  const pickIn = async (p, sel, k) => { await p.select(sel, k); await sleep(100); await drawn(p); await sleep(120); };
  const shut = async (p, k) => { await p.click('[data-vx="' + k + '"]'); await sleep(100); await drawn(p); await sleep(120); };
  const cols = (p) => E(p, 'PV.state.cols.join()');
  /* the fingerprint of the image of a view at a point, as it stands on the screen */
  const shaOf = (p, k) => E(p, (v) => { const c = document.querySelector('#rows canvas[data-v="' + v + '"][data-j="0"]'); return PV.sha256(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer.slice(0)); }, k);
  const label = async (p, key, conf) => { await E(p, () => document.activeElement && document.activeElement.blur()); await p.keyboard.press(key); await p.keyboard.press(conf || 'h'); await sleep(80); await p.keyboard.press('Enter'); await sleep(250); await drawn(p); };
  const names = { rgb: 'True colour (RGB)', cir: 'False colour (NIR, Red, Green)', ndvi: 'NDVI', ndwi: 'NDWI (water)', esri: 'Esri World Imagery' };
  const csvOf = (p) => E(p, () => Papa.parse(PV._test.labelsCsv().trim(), { header: true }));
  const record = (p) => E(p, () => JSON.parse(PV._test.recordJson()));

  if (MODE === 'mock' || MODE === 'all') {
    let p;
    if (part(1)) {
      console.log('1. a project as it comes');
      p = await coordinator();
      const s5 = await E(p, () => ({ open: !!document.getElementById('vopen'), first: document.getElementById('vfirst').innerText.replace(/\s+/g, ' ').trim(), body: document.getElementById('stepBody').innerText, esri: document.getElementById('vesri').checked, keys: Object.keys(PV._test.projectObject()) }));
      check(!s5.open && !/Interpreters may/.test(s5.body) && /^Every interpreter sees these first, and can close columns and add others\./.test(s5.first) && !s5.esri && !s5.keys.includes('view_choice') && !s5.keys.includes('esri_imagery'), 'step 5 has no option for it, only a line that says it, and the project file holds nothing about it');
      await p.click('[data-help="views.open"]'); await sleep(120);
      check(await E(p, () => /what every interpreter sees first/.test(document.getElementById('pvHelp').innerText) && /× closes a column/.test(document.getElementById('pvHelp').innerText)), 'the info button explains × and +'); await p.keyboard.press('Escape');
      const zl = await E(p, () => [...document.querySelector('[data-m="0"]').options].map((o) => o.textContent).join(' '));
      check(zl === '×128 ×104 ×86 ×64 ×44 ×32 ×16 ×8 ×4 ×2 ×1 ×1/2 ×1/4 ×1/8', 'the zoom levels of step 5: ' + zl);
      mock.log.length = 0;
      await start(p, 'plain-01');
      const a = await E(p, () => ({ x: [...document.querySelectorAll('#rows .vx')].map((b) => b.getAttribute('aria-label')), t: document.querySelector('#rows .vx').title, plus: document.querySelectorAll('.addv [data-col="+"]').length, lab: document.querySelector('[data-col="+"]').getAttribute('aria-label'), opts: [...document.querySelector('[data-col="+"]').options].map((o) => o.value), ref: document.querySelectorAll('#rows .ref').length, cols: PV.state.cols.join(), views: PV.state.views.join(), corner: document.getElementById('zcorner').innerHTML }));
      check(a.cols === a.views && a.cols === 'rgb,cir,ndvi,swir,ndre' && a.x.length === 5 && a.x[2] === 'Close NDVI' && a.t === 'Close this column' && a.plus === 1 && a.lab === 'Add a view' && a.corner === '', 'the interpreter sees the views of the project first, each with a × (' + a.x.join(', ') + '), and one "+" after the last');
      check(a.opts.join() === ',gndvi,ndwi,nbr' && a.ref === 0, 'the list of "+" has every other view the bands allow, and not the Esri World Imagery, which this project does not have: ' + a.opts.join(' '));
      await label(p, '1');
      const r = await csvOf(p), rec = await record(p), l1 = await E(p, () => Object.values(PV.state.labels)[0]);
      check(r.meta.fields.join() === 'point_id,label,confidence,timestamp_utc,interpreter_id,order,note,x,y,crs,replaces,used,views_seen,attr_x,attr_y,attr_stratum' && l1.views.join() === 'rgb,cir,swir,ndvi,ndre' && rec.views_seen.points_changed === 0 && !rec.reference_imagery && !l1.esri, 'the label, the labels file (views_seen) and the record keep what was on screen: ' + r.data.find((x) => x.label).views_seen);
      check(!mock.log.some((u) => /arcgisonline/.test(u)), 'nothing is asked of Esri');
      await close(p);
    }

    if (part(2)) {
      console.log('2. views at a point');
      p = await coordinator();
      await views(p, ['rgb', 'cir', 'swir', 'ndvi']);
      await start(p, 'cols-01');
      const pid = await E(p, 'PV.state.order[PV.state.I]');
      const o = await E(p, () => ({ n: document.querySelectorAll('#rows select[data-col]').length, opts: [...document.querySelector('[data-col="3"]').options].map((x) => x.value), lab: document.querySelector('[data-col="3"]').getAttribute('aria-label') }));
      check(o.n === 5 && o.opts.join() === ',ndre,gndvi,ndwi,nbr' && o.lab === 'Show another view instead of NDVI', 'an arrow beside each of the four names and one "+"; the list of the arrow has the views the image allows that are not on screen: ' + o.opts.join(' '));
      /* a class chosen and a note typed stay while a view changes */
      /* a list opened and closed without a choice keeps the focus: its letters are no longer its own, the keys of the screen work */
      const at = () => E(p, () => ({ cols: PV.state.cols.join(), pend: PV.state.pend && PV.state.pend.l + ' ' + (PV.state.pend.c || ''), focus: document.activeElement.tagName, I: PV.state.I })), cl = await E(p, () => PV.state.classes.map((c) => c.name));
      const openClose = async () => { await p.click('[data-col="0"]'); await sleep(250); const o = await E(p, 'document.querySelector("[data-col=\\"0\\"]").matches(":open")'); await p.keyboard.press('Escape'); await sleep(200); return o; };
      const k1 = await openClose(), k2 = await at(); await p.keyboard.press('3'); await sleep(120); const k3 = await at();
      check(k1 && k2.focus === 'SELECT' && k3.pend === cl[2] + ' ' && k3.focus !== 'SELECT' && k3.cols === 'rgb,cir,swir,ndvi', 'a list opened and closed with Esc: the next class key chooses the class (' + k3.pend.trim() + ') and leaves the list');
      await openClose(); await p.keyboard.press('n'); await sleep(200); const k4 = await at(); await openClose(); await p.keyboard.press('Escape'); await sleep(80); const k5 = await at();
      check(k4.cols === 'rgb,cir,swir,ndvi' && k5.focus !== 'SELECT' && k5.cols === k4.cols, 'a letter typed then never changes the view, and a second Esc leaves the list');
      await openClose(); await p.keyboard.press('ArrowRight'); await sleep(200); await drawn(p); const k6 = await at(); await p.keyboard.press('ArrowLeft'); await sleep(200); await drawn(p);
      check(k6.I === k5.I + 1 && k6.cols === 'rgb,cir,swir,ndvi' && (await at()).I === k5.I, 'left and right go to the other points, as on the rest of the screen');
      await p.focus('[data-col="3"]'); await p.keyboard.press('Space'); await sleep(250); const k7 = await E(p, 'document.querySelector("[data-col=\\"3\\"]").matches(":open")'); await p.keyboard.press('Escape'); await sleep(150); await E(p, () => document.activeElement.blur());
      check(k7, 'the keyboard still opens a list (Tab to it, then Space)');
      await p.keyboard.press('2'); await p.type('#lnote', 'by the road'); await E(p, () => document.getElementById('lnote').blur());
      await pickIn(p, '[data-col="3"]', 'ndwi');
      const b = await E(p, () => {
        const S = PV.state, V = PV.views.byKey('ndwi'), cv = document.querySelector('#rows canvas[data-v="ndwi"][data-j="0"]'), lab = document.querySelector('#rows [data-val="ndwi"]').closest('.mlab');
        return { cols: S.cols.join(), views: S.views.join(), pend: S.pend && S.pend.l, note: document.getElementById('lnote').value, val: document.querySelector('[data-val="ndwi"]').textContent, want: PV.views.valueText(V, S.byId.get(S.order[S.I]).vals, S.roles, (x) => PV.raster.isND(S.R, x), S.R), range: lab.innerText.replace(/\s+/g, ' '), rw: PV.views.rangeText(V, S.roles, S.stretch, S.R), chg: lab.classList.contains('chg'), corner: document.getElementById('zcorner').innerText, focus: document.activeElement.tagName, w: cv.width };
      });
      check(b.cols === 'rgb,cir,swir,ndwi' && b.views === 'rgb,cir,swir,ndvi' && b.val === b.want && b.range.includes(b.rw) && b.chg, 'NDVI to NDWI: heading, value (' + b.val + ') and range are those of the new view; the views of the project stay as they are');
      check(b.pend && b.note === 'by the road' && b.focus !== 'SELECT', 'the class chosen (' + b.pend + ') and the note stay, and the keys are free again');
      const im = await E(p, async () => {
        const S = PV.state, q = S.byId.get(S.order[S.I]), chip = await PV.raster.readChip(S.R, q.col, q.row, S.zoom[0], S.chipPx), t = document.createElement('canvas');
        PV.views.render(t, chip, PV.views.byKey('ndwi'), S.roles, S.stretch, (x) => PV.raster.isND(S.R, x), S.R);
        const g = (c) => PV.sha256(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer.slice(0));
        return (await g(t)) === (await g(document.querySelector('#rows canvas[data-v="ndwi"][data-j="0"]')));
      });
      check(im, 'the image in the column is the NDWI of the point, pixel for pixel');
      check(b.corner === 'Reset views', 'the corner offers "Reset views"');
      await pickIn(p, '[data-col="+"]', 'nbr'); await pickIn(p, '[data-col="+"]', 'ndre');
      const six = await E(p, () => ({ cols: PV.state.cols.join(), plus: [document.querySelector('.vsel.add').classList.contains('full'), [...document.querySelector('[data-col="+"]').options].slice(1).every((x) => x.disabled), document.querySelector('[data-col="+"]').options[0].textContent].join(), w: document.querySelector('.matrix').scrollWidth <= document.querySelector('.matrix').clientWidth + 1, }));
      check(six.cols === 'rgb,cir,swir,ndwi,nbr,ndre' && six.plus === 'true,true,Six columns at most: close one first' && six.w, 'two more with "+": six on screen, all of them in the window; the list of "+" now says that one has to be closed first');
      await shot(p, '2_six_1366');
      /* a narrow window: six columns take all the width there is, and "+" can wait */
      await p.setViewport({ width: 1010, height: 768 }); await sleep(500); await drawn(p); await sleep(150);
      const nar = await E(p, () => ({ add: document.querySelectorAll('.addv').length, x: document.querySelectorAll('#rows .vx').length, w: document.querySelector('.matrix').scrollWidth - document.querySelector('.matrix').clientWidth })); await shot(p, '2_six_1010');
      await shut(p, 'ndre'); const nar5 = await E(p, () => [document.querySelectorAll('.addv').length, document.querySelector('.matrix').scrollWidth - document.querySelector('.matrix').clientWidth].join());
      await pickIn(p, '[data-col="+"]', 'ndre'); await p.setViewport({ width: 1366, height: 768 }); await sleep(500); await drawn(p); await sleep(150);
      check(nar.x === 6 && nar.add === 0 && nar5.startsWith('1,') && (await cols(p)) === 'rgb,cir,swir,ndwi,nbr,ndre', 'in a window 1010 px wide the "+" leaves its place to the six images (over the edge by ' + nar.w + ' px), and is there again with five (' + nar5.split(',')[1] + ' px)' + (nar.add ? ' ' + JSON.stringify(nar) : ''));
      check(!(await E(p, () => PV.columns.choose(PV.state, '4', 'rgb') || PV.columns.choose(PV.state, '+', 'gndvi') || PV.columns.choose(PV.state, '4', 'thermal') || PV.columns.choose(PV.state, '4', 'esri') || PV.columns.close(PV.state, 'esri') || PV.columns.choose(PV.state, '0', '-'))), 'a view twice, a seventh, a view without its band, the Esri column in a project without it, or no view at all: refused');
      await shut(p, 'nbr');
      check((await E(p, 'PV.state.cols.join()')) === 'rgb,cir,swir,ndwi,ndre' && (await heads(p)).length === 5, '× closes a column');
      await E(p, () => PV._test.zoomBy(0, 1)); await sleep(200);
      check((await E(p, 'document.getElementById("zcorner").innerText')) === 'Reset', 'with the zoom changed as well the corner says "Reset"');
      await label(p, '1');
      const next = await E(p, () => ({ id: PV.state.order[PV.state.I], cols: PV.state.cols.join(), corner: document.getElementById('zcorner').innerHTML }));
      check(next.id !== pid && next.cols === 'rgb,cir,swir,ndwi,ndre' && />Reset</.test(next.corner), 'the next point keeps the columns and the zoom of the interpreter');
      await p.click('#zreset'); await sleep(200); await drawn(p);
      await pickIn(p, '[data-col="0"]', 'gndvi'); await p.click('#zreset'); await sleep(200); await drawn(p);
      check((await E(p, 'PV.state.cols.join()')) === 'rgb,cir,swir,ndvi', '"Reset views" brings the views of the project back, in their order');
      const pid2 = next.id; await label(p, '3');
      const pid3 = await E(p, 'PV.state.order[PV.state.I]'); await label(p, '4');
      /* fewer columns than the project: closed before anything else is drawn at the next point, so the label holds only what was on screen */
      await shut(p, 'cir'); await shut(p, 'swir'); const pid4 = await E(p, () => { const S = PV.state; return S.order[S.I]; }); await label(p, '2');
      const pid5 = await E(p, 'PV.state.order[PV.state.I]'), few = await cols(p); await label(p, '2');
      const c = await csvOf(p), row = (id) => c.data.find((r) => r.point_id === id), rec = await record(p);
      check(c.meta.fields.indexOf('views_seen') === c.meta.fields.indexOf('used') + 1 && row(pid).views_seen === 'rgb cir swir ndvi ndre ndwi nbr' && row(pid2).views_seen === 'rgb cir swir ndvi ndre gndvi ndwi' && row(pid3).views_seen === 'rgb cir swir ndvi' && c.data.filter((r) => !r.label).every((r) => r.views_seen === ''),
        'the labels file keeps every view that was on screen at each point: ' + row(pid).views_seen + ' | ' + row(pid2).views_seen + ' | ' + row(pid3).views_seen);
      check(row(pid4).views_seen === 'rgb cir swir ndvi' && few === 'rgb,ndvi' && row(pid5).views_seen === 'rgb ndvi' && rec.views_seen.per_point[pid5].join() === 'rgb,ndvi' && rec.views_seen.points_changed === 3 && Object.keys(rec.views_seen.per_point).sort().join() === [pid, pid2, pid5].sort().join() && rec.views_seen.project.join() === 'rgb,cir,swir,ndvi' && rec.project.views.join() === 'rgb,cir,swir,ndvi' && rec.zoom.points_zoomed === 2, 'the record lists the three points where the views were not those of the project (at one of them two columns were closed: ' + row(pid5).views_seen + '), beside the zoom');
      /* one image always stays, and × works with the keyboard */
      await p.focus('[data-vx="rgb"]'); await p.keyboard.press('Enter'); await sleep(150); await drawn(p);
      const one = await E(p, () => ({ cols: PV.state.cols.join(), dis: document.querySelector('[data-vx="ndvi"]').disabled, t: document.querySelector('[data-vx="ndvi"]').title, no: PV.columns.close(PV.state, 'ndvi') }));
      check(one.cols === 'ndvi' && one.dis && one.t === 'One view of your image stays' && !one.no, '× with the keyboard (Tab to it, then Enter); the last view of the image cannot be closed');
      await shot(p, '2_one_1366');
      await p.focus('[data-col="+"]'); await pickIn(p, '[data-col="+"]', 'ndwi'); await pickIn(p, '[data-col="+"]', 'rgb');
      await p.focus('[data-vx="ndvi"]'); await p.keyboard.press('Space'); await sleep(150); await drawn(p);
      const kb = await E(p, () => ({ cols: PV.state.cols.join(), f: document.activeElement.dataset.vx || '' })); await p.keyboard.press('3'); await sleep(100);
      check(kb.cols === 'ndwi,rgb' && kb.f === 'ndwi' && (await E(p, 'PV.state.pend && PV.state.pend.l')) === cl[2], 'after × with the keyboard the focus is on the × that took its place, and the class keys still work');
      await p.keyboard.press('Escape'); await E(p, () => { document.activeElement.blur(); PV.state.pend = null; });
      /* the choice stays for the next visit, while the project keeps its views */
      const sameW = await shaOf(p, 'ndwi'), atP = await E(p, 'PV.state.order[PV.state.I]');
      await E(p, () => PV.go('setup')); await sleep(200); await start(p, 'cols-01');
      const again1 = await cols(p); await E(p, () => PV.go('setup')); await sleep(200); await step(p, 4); await views(p, ['rgb', 'cir', 'swir', 'ndvi', 'nbr']); await start(p, 'cols-01');
      const again2 = await cols(p); await E(p, () => PV.go('setup')); await sleep(200); await step(p, 4); await views(p, ['rgb', 'cir', 'swir', 'ndvi']); await start(p, 'cols-01'); await p.click('#zreset'); await sleep(200); await drawn(p);
      check(again1 === 'ndwi,rgb' && again2 === 'rgb,cir,swir,ndvi,nbr' && (await cols(p)) === 'rgb,cir,swir,ndvi' && !(await E(p, () => 'columns' in JSON.parse(localStorage.getItem('pv1:projects'))[PV.state.storeKey])), 'the columns are there again when the project is continued (' + again1 + '), until the coordinator changes its views (' + again2 + ')');
      /* a second look at a saved point: what was on screen adds up */
      await E(p, (id) => { PV.state.I = PV.state.order.indexOf(id); return PV._test.showPoint(); }, pid3); await drawn(p);
      await pickIn(p, '[data-col="1"]', 'nbr'); await label(p, '5');
      check((await csvOf(p)).data.find((r) => r.point_id === pid3).views_seen === 'rgb cir swir ndvi nbr', 'a label saved again keeps what was seen before as well');
      fs.writeFileSync(DIR + '/cols_labels.csv', await E(p, () => PV._test.labelsCsv())); fs.writeFileSync(DIR + '/cols_record.json', JSON.stringify(await record(p)));
      fs.writeFileSync(DIR + '/cols_project.json', JSON.stringify(await E(p, () => PV._test.projectObject())));
      fs.writeFileSync(DIR + '/cols_expect.json', JSON.stringify({ pid, pid2, pid3, ndwi: sameW, atP }));
      /* few views: the page puts the views in rows; × and "+" work there too */
      await E(p, () => PV.go('setup')); await sleep(200); await step(p, 4); await views(p, ['rgb', 'ndvi']); await start(p, 'cols-02');
      const lay = await E(p, () => ({ rows: !!document.querySelector('#rows .colh'), plus: document.querySelectorAll('.addv select').length }));
      await pickIn(p, '[data-col="+"]', 'cir');
      check(lay.rows && lay.plus === 1 && (await E(p, () => PV.state.cols.join() + ' ' + document.querySelectorAll('#rows canvas[data-v="cir"]').length)) === 'rgb,ndvi,cir 3', 'two views stand in rows: "+" under them adds a third row of three images');
      await shot(p, '2_rows_1366');
      await close(p);
      /* a wide window: when a column closes, the × of the next one comes under the pointer. The second click of a double click does nothing */
      p = await coordinator(); await views(p, ['ndvi', 'ndre', 'gndvi', 'ndwi', 'nbr']); await p.setViewport({ width: 1920, height: 1080 }); await start(p, 'cols-05'); await sleep(400); await drawn(p);
      const twice = async (k, ms) => { const q = await (await p.$('[data-vx="' + k + '"]')).boundingBox(), x = q.x + q.width / 2, y = q.y + q.height / 2; await p.mouse.click(x, y); await sleep(ms); const u = await E(p, (x, y) => (document.elementFromPoint(x, y).dataset || {}).vx || '', x, y); await p.mouse.click(x, y); await sleep(150); await drawn(p); const c = await cols(p); await p.click('#zreset'); await sleep(200); await drawn(p); return { u, c }; };
      const d1 = await twice('ndvi', 120), d2 = await twice('ndre', 120), d3 = await twice('ndvi', 700);
      check(d1.u === 'ndre' && d1.c === 'ndre,gndvi,ndwi,nbr' && d2.u === 'gndvi' && d2.c === 'ndvi,gndvi,ndwi,nbr' && d3.c === 'gndvi,ndwi,nbr', 'a double click on × closes one column, though the × of the next one is then under the pointer; a second click later closes that one (' + [d1.c, d2.c, d3.c].join(' | ') + ')');
      await p.click('[data-vx="ndvi"]'); await p.click('[data-vx="nbr"]'); await sleep(150); await drawn(p);
      check((await cols(p)) === 'ndre,gndvi,ndwi', 'two quick clicks on two different × close both columns');
      await p.click('#zreset'); await p.setViewport({ width: 1366, height: 768 }); await sleep(500); await drawn(p);
      /* the keyboard: a focused × does its own work also while "save this label?" is open, and a list shows itself before anything is chosen */
      await p.keyboard.press('2'); await p.keyboard.press('h'); await sleep(100); await p.focus('[data-vx="ndre"]'); await p.keyboard.press('Enter'); await sleep(200); await drawn(p);
      const q1 = await E(p, () => ({ n: Object.keys(PV.state.labels).length, cols: PV.state.cols.join(), ask: document.getElementById('lconfirm').classList.contains('on') }));
      await p.keyboard.press('h'); await sleep(100); await p.keyboard.press('Enter'); await sleep(250); await drawn(p);
      check(q1.n === 0 && q1.cols === 'ndvi,gndvi,ndwi,nbr' && q1.ask && (await E(p, 'Object.keys(PV.state.labels).length')) === 1, 'with the question to save open, Enter on a focused × closes the column and saves nothing; the confidence key and Enter then save');
      const lst = () => E(p, () => ({ cols: PV.state.cols.join(), at: document.activeElement.dataset.col || document.activeElement.dataset.vx || document.activeElement.tagName, open: document.activeElement.matches('select:open') }));
      const lists = []; for (const at of ['+', '0']) for (const key of ['ArrowDown', 'ArrowUp', 'End', 'PageDown']) { await p.focus('[data-col="' + at + '"]'); await p.keyboard.press(key); await sleep(250); const l = await lst(); lists.push(l); if (l.open) { await p.keyboard.press('Escape'); await sleep(150); } }
      check(lists.every((l) => l.cols === q1.cols) && [0, 1, 4, 5].every((i) => lists[i].open), 'up and down on a closed list open it and change nothing; End and Page down change nothing either' + (lists.every((l) => l.cols === q1.cols) ? '' : ': ' + JSON.stringify(lists)));
      await p.focus('[data-col="+"]'); await p.keyboard.press('ArrowDown'); await sleep(250); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await sleep(250); await drawn(p); const g1 = await lst();
      await p.focus('[data-col="0"]'); await p.keyboard.press('Space'); await sleep(250); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await sleep(250); await drawn(p); const g2 = await lst();
      check(g1.cols === 'ndvi,gndvi,ndwi,nbr,rgb' && g1.at === '+' && g2.cols === 'cir,gndvi,ndwi,nbr,rgb' && g2.at === '0', 'after a view is chosen with the keyboard the focus stays on that list (' + JSON.stringify([g1, g2]) + ')');
      await p.keyboard.press('3'); await sleep(120); const g3 = await E(p, () => [PV.state.pend && PV.state.pend.l, PV.state.cols.join(), document.activeElement.tagName].join('|'));
      check(g3 === cl[2] + '|cir,gndvi,ndwi,nbr,rgb|BODY', 'and the class keys work from there');
      await close(p);
      /* both choices on for the first labels, then turned off by the coordinator: what those labels were made with stays in the files */
      p = await coordinator(); await views(p, ['rgb', 'cir', 'ndvi']); await p.click('#vesri'); await start(p, 'cols-03'); await refDone(p); await sleep(150);
      const f1 = await E(p, 'PV.state.order[PV.state.I]'), e0 = await cols(p); await pickIn(p, '[data-col="2"]', 'nbr'); await refDone(p); await sleep(150); await label(p, '1'); await refDone(p); await sleep(150);
      /* the Esri column is a column like the others: closed, it asks nothing more of Esri; "+" brings it back */
      await shut(p, 'esri'); await label(p, '1'); const eN = mock.log.length, f0 = await E(p, 'PV.state.order[PV.state.I]');
      const gone = await E(p, () => ({ ref: document.querySelectorAll('#rows .ref').length, cols: PV.state.cols.join(), opt: [...document.querySelector('[data-col="+"]').options].map((o) => o.textContent) }));
      await label(p, '1'); const eM = mock.log.length;
      check(e0 === 'rgb,cir,ndvi,esri' && gone.cols === 'rgb,cir,nbr' && gone.ref === 0 && gone.opt.includes('Esri World Imagery') && gone.opt.includes('NDVI (project)') && eN === eM && (await csvOf(p)).data.find((x) => x.point_id === f0).esri_imagery_date === 'not shown', 'the Esri column closes with its × and nothing more is asked of Esri; the label says "not shown"');
      await pickIn(p, '[data-col="+"]', 'esri'); await pickIn(p, '[data-col="+"]', 'ndwi'); await refDone(p); await sleep(200);
      const bk = await E(p, () => ({ cols: PV.state.cols.join(), heads: [...document.querySelectorAll('#rows .mlab:not(.zl) > b')].map((b) => b.firstChild.textContent), drawn: document.querySelectorAll('.chip.ref svg').length }));
      check(bk.cols === 'rgb,cir,nbr,esri,ndwi' && /^Esri/.test(bk.heads[3]) && bk.heads[4] === 'NDWI (water)' && bk.drawn === 3, '"+" brings it back, and a view added after it stands last: ' + bk.heads.join(' | '));
      await shot(p, '2_esri_back_1366'); await p.click('#zreset'); await sleep(200); await drawn(p); await refDone(p);
      const f2 = await E(p, 'PV.state.order[PV.state.I]');
      await E(p, () => PV.go('setup')); await sleep(200); await step(p, 4); await p.click('#vesri'); await sleep(150); await start(p, 'cols-03');
      const lock = await E(p, () => ({ sel: document.querySelectorAll('#rows .ref').length, cols: PV.state.cols.join(), id: PV.state.order[PV.state.I], pr: Object.keys(PV._test.projectObject()) }));
      await label(p, '2');
      const oc = await csvOf(p), or = await record(p), ro = (id) => { const r = oc.data.find((x) => x.point_id === id); return r.views_seen + ' / ' + r.esri_imagery_date; };
      check(lock.sel === 0 && lock.cols === 'rgb,cir,ndvi' && lock.id === f2 && !lock.pr.includes('view_choice') && !lock.pr.includes('esri_imagery') && ro(f1) === 'rgb cir ndvi nbr / 2024-05-06' && ro(f2) === 'rgb cir ndvi / not shown', 'the Esri column turned off by the coordinator after labels were made: it is gone from the screen, and the labels file still says what was on screen: ' + ro(f1) + ' | ' + ro(f2));
      check(or.views_seen.per_point[f1].join() === 'rgb,cir,ndvi,nbr' && !or.views_seen.per_point[f2] && or.reference_imagery.points_shown === 2 && or.reference_imagery.points_not_shown.includes(f2) && or.reference_imagery.points_not_shown.includes(f0) && /no longer has this column, it was on when these labels were made/.test(or.reference_imagery.note), 'so does the record, with a note that the project no longer has the column');
      await E(p, (id) => { PV.state.I = PV.state.order.indexOf(id); return PV._test.showPoint(); }, f1); await drawn(p); await label(p, '3');
      const again = await E(p, (id) => { const d = PV.state.labels[id]; return [d.label === PV.state.classes[2].name, (d.views || []).join(' '), !!(d.esri && d.esri.shown)]; }, f1);
      check(again.join() === 'true,rgb cir ndvi nbr,true', 'and a label changed afterwards keeps it too');
      await close(p);
      /* a project that holds its views in another order than the app: the same views are no change */
      p = await coordinator(); await views(p, ['rgb', 'cir', 'ndvi']); await E(p, () => { PV.state.views = ['ndvi', 'rgb', 'cir']; }); await start(p, 'cols-04');
      const o1 = await E(p, 'PV.state.order[PV.state.I]'); await label(p, '1'); await label(p, '2'); const o3 = await E(p, 'PV.state.order[PV.state.I]'); await pickIn(p, '[data-col="1"]', 'nbr'); await label(p, '1');
      const so = (await record(p)).views_seen;
      check(o1 !== o3 && so.project.join() === 'ndvi,rgb,cir' && so.points_changed === 1 && Object.keys(so.per_point).join() === o3, 'views of the project in another order: 3 labels, one point with another view, and the record says ' + so.points_changed + ' (' + Object.keys(so.per_point).join(' ') + ')');
      await close(p);
    }

    if (part(3)) {
      console.log('3. the project file, the kept setup, a labels file read again');
      const pr = fs.readFileSync(DIR + '/cols_project.json', 'utf8'), X = JSON.parse(fs.readFileSync(DIR + '/cols_expect.json', 'utf8'));
      const asInterp = async (text, id) => {
        const q = await open('index.html');
        await E(q, (t) => { PV._test.applyProject(JSON.parse(t)); PV.go('setup'); }, text); await sleep(150);
        await (await q.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(q, '!!PV.state.R'); await step(q, 2);
        await (await q.$('#pfile')).uploadFile(DEMO + '/points_demo_utm.csv'); await W(q, '!!PV.state.built'); await step(q, 3); await W(q, 'PV.state.check.state === "done"');
        await step(q, 4); const lock = await E(q, () => ({ dis: document.querySelector('[data-v]').disabled, on: document.querySelectorAll('[data-v]:checked').length }));
        await step(q, 5); return { q, lock };
      };
      let { q, lock } = await asInterp(pr);
      check(lock.dis && lock.on === 4, 'an interpreter sees the views of the project in step 5, locked');
      await (await q.$('#limp')).uploadFile(DIR + '/cols_labels.csv', DIR + '/cols_record.json'); await W(q, 'PV.state.importLab || PV.state.importErr'); await sleep(200);
      await W(q, '!document.getElementById("startBtn").disabled'); await q.click('#startBtn'); await drawn(q);
      const back = await csvOf(q), rec = await record(q);
      check(back.data.find((r) => r.point_id === X.pid).views_seen === 'rgb cir swir ndvi ndre ndwi nbr' && rec.views_seen.points_changed === 4, 'labels read on another computer keep the views seen at each point');
      /* the same view added by two people: the same pixels */
      await E(q, (id) => { PV.state.I = PV.state.order.indexOf(id); return PV._test.showPoint(); }, X.atP); await drawn(q); const f4 = await cols(q); await pickIn(q, '[data-col="+"]', 'ndwi');
      check(f4 === 'rgb,cir,swir,ndvi' && (await shaOf(q, 'ndwi')) === X.ndwi, 'an interpreter starts with the views of the project, and NDWI added there has the very pixels it has for the coordinator (the same stretch)');
      await close(q);
      for (const [w, o] of [['of 0.4.8, without the key', { version: '0.4.8' }], ['of 0.6.0, with the views locked', { version: '0.6.0' }], ['of 0.6.0, with view_choice', { version: '0.6.0', view_choice: 'interpreter' }]]) {
        ({ q } = await asInterp(JSON.stringify(Object.assign(JSON.parse(pr), o))));
        await q.type('#iid', 'old-01'); await W(q, '!document.getElementById("startBtn").disabled'); await q.click('#startBtn'); await drawn(q); await shut(q, 'cir'); await pickIn(q, '[data-col="+"]', 'nbr');
        check((await cols(q)) === 'rgb,swir,ndvi,nbr' && !(await E(q, () => 'view_choice' in PV._test.projectObject())), 'a project file ' + w + ' opens, and the interpreter chooses the columns');
        await close(q);
      }
      /* the water mask of the project is missing, and no view of the project needs it: labelling goes on, and the vegetation indices are not offered */
      ({ q } = await asInterp(JSON.stringify(Object.assign(JSON.parse(pr), { views: ['rgb', 'cir'] }))));
      await E(q, () => { PV.state.R.waterBad = 'missing'; }); await q.type('#iid', 'dry-01'); await W(q, '!document.getElementById("startBtn").disabled'); await q.click('#startBtn'); await drawn(q);
      const dry = await E(q, () => ({ on: [...document.querySelector('[data-col="+"]').options].filter((o) => !o.disabled).map((o) => o.value).join(), off: [...document.querySelector('[data-col="+"]').options].filter((o) => o.disabled).map((o) => o.textContent), no: PV.columns.choose(PV.state, '+', 'ndvi') }));
      check(dry.on === ',swir,ndwi,nbr' && dry.off.length === 3 && dry.off[0] === 'NDVI: the water mask of the project is missing' && !dry.no, 'without the water mask of the project the list of "+" says why NDVI, NDRE and GNDVI cannot be added, and offers the others');
      await E(q, () => { PV.state.R.waterBad = 'changed'; return PV._test.showPoint(); }); await drawn(q);
      const wet = await E(q, () => [...document.querySelector('[data-col="+"]').options].filter((o) => o.disabled).map((o) => o.textContent));
      check(wet.length === 3 && wet[0] === 'NDVI: the water mask is not the one of the project', 'with another water mask than the project\'s it says that: "' + wet[0] + '"');
      await close(q);
      /* somebody else's project with the Esri column on, then a project of one's own in the same tab */
      ({ q } = await asInterp(JSON.stringify(Object.assign(JSON.parse(pr), { esri_imagery: true }))));
      const own0 = await E(q, () => [PV.state.role, PV.state.esri].join());
      await E(q, () => PV.go('start')); await sleep(150); await q.click('#pathCoord'); await sleep(150); await step(q, 4);
      check(own0 === 'interp,true' && (await E(q, () => [PV.state.role, document.getElementById('vesri').checked].join())) === 'coord,false', 'a project of one\'s own after that starts without it');
      await close(q);
      p = await coordinator(); await p.click('#vesri').catch(() => {}); await sleep(600);
      await E(p, () => PV._test.saveSetup());
      const kept = await E(p, () => { const e = PV.session.list('setup')[0], d = e && e.data.pr; return d ? [d.esri_imagery, 'view_choice' in d] : null; });
      const res = await E(p, () => { const e = PV.session.list('setup')[0]; PV.state.esri = false; const r = PV.columns.read(e.data.pr); return r.esri; });
      check(!!kept && kept.join() === 'true,false' && res === true, 'an unfinished setup keeps the Esri column');
      await close(p);
    }

    if (part(4)) {
      console.log('4. the Esri World Imagery column');
      p = await coordinator();
      await views(p, ['rgb', 'cir', 'ndvi', 'swir', 'ndre', 'ndwi']);
      await p.click('#vesri'); await sleep(150);
      check(await E(p, () => !document.getElementById('vesri').checked && !PV.state.esri && /one of the 6 places/.test(document.getElementById('toast').textContent)), 'with six views ticked the column is refused: it takes one of the six places');
      await views(p, ['rgb', 'cir', 'ndvi']); await p.click('#vesri'); await sleep(150);
      const c0 = await E(p, () => document.getElementById('checkList').innerText.replace(/\s+/g, ' '));
      check(/4 of at most 6 views/.test(c0) && /Esri World Imagery next to your image Needs the internet\. The place of each point is sent to Esri; the capture dates go into the record\./.test(c0), 'turned on: one line in the checks says what it needs and what is sent');
      await E(p, () => document.getElementById('vesri').scrollIntoView({ block: 'center' })); await shot(p, '4_step5_1366');
      /* only the marks of the first point: the marks of its neighbours would touch them at the far zoom */
      mock.only = await E(p, () => { PV.state.seed = 7; return PV.shuffle(PV._test.labelSet().map((q) => q.id), 7)[0]; });
      mock.log.length = 0;
      await start(p, 'esri-01'); await refDone(p); await sleep(200);
      const pid = await E(p, 'PV.state.order[PV.state.I]'), mk = mock.marks.find((m) => m.id === pid);
      const g = await E(p, async () => {
        const S = PV.state, out = [];
        for (const cv of document.querySelectorAll('#rows canvas[data-ref]')) {
          const j = +cv.dataset.ref, q = S.byId.get(S.order[S.I]), chip = await PV.raster.readChip(S.R, q.col, q.row, S.zoom[j], S.chipPx), n = cv.width, d = cv.getContext('2d').getImageData(0, 0, n, n).data;
          /* the centre of the pixels of one colour nearest to where the mark should be */
          const at = (c, ex, ey) => { let sx = 0, sy = 0, w = 0; for (let y = Math.max(0, Math.floor(ey - 9)); y < Math.min(n, ey + 9); y++) for (let x = Math.max(0, Math.floor(ex - 9)); x < Math.min(n, ex + 9); x++) { const i = 4 * (y * n + x), v = d[i + c] - (d[i] + d[i + 1] + d[i + 2] - d[i + c]) / 2; if (v > 40) { sx += (x + 0.5) * v; sy += (y + 0.5) * v; w += v; } } return w ? [sx / w - ex, sy / w - ey] : null; };
          const cx = chip.cx / chip.n * n, cy = chip.cy / chip.n * n, k = 100 / chip.extent * n;
          out.push({ mag: S.zoom[j], n, p: at(0, cx, cy), e: at(1, cx + k, cy), s: at(2, cx, cy + k), k, title: cv.parentElement.title });
        }
        const lab = document.querySelector('#rows .mlab.ref');
        return { out, head: lab.innerText.replace(/\s+/g, ' '), cross: document.querySelectorAll('#rows .chip.ref svg').length };
      });
      const off = (v) => (v ? Math.hypot(v[0], v[1]) : 99);
      check(!!mk && g.out.length === 3 && g.out.every((o, i) => off(o.p) < (i < 2 ? 1.5 : 2.5)) && g.cross === 3 && pid === mock.only, 'the point lies under the crosshair at every zoom level (off by ' + g.out.map((o) => off(o.p).toFixed(2)).join(', ') + ' px of ' + g.out[0].n + ')');
      check([g.out[0], g.out[1]].every((o) => off(o.e) < 1.5 && off(o.s) < 1.5), '100 m east and 100 m south on the grid of the image are where they should be: scale and direction are those of the images beside it (off by ' + [g.out[0], g.out[1]].map((o) => off(o.e).toFixed(2) + ' and ' + off(o.s).toFixed(2)).join('; ') + ' px)');
      check(/^Esri World Imagery ?i? ?×? 6 May 2024 Powered by Esri$/.test(g.head.replace(/\s+/g, ' ')), 'the heading: "' + g.head + '"');
      check(/^Captured 6 May 2024, 0\.500 m pixels, Vantor$/.test(g.out[0].title), 'each image names its own date, pixels and source: "' + g.out[0].title + '"');
      await shot(p, '4_label_1366'); await p.setViewport({ width: 1920, height: 1080 }); await sleep(500); await drawn(p); await refDone(p); await sleep(300); await shot(p, '4_label_1920'); await p.setViewport({ width: 1366, height: 768 }); await sleep(500); await drawn(p); await refDone(p);
      /* the far zoom has other imagery, without a date */
      const far = await E(p, () => ({ z: PV.refImagery.atZoom([{ date: 'a', min: 12, max: 19, order: 80 }, { date: '', min: 0, max: 11, order: 70 }], 11).date, up: PV.refImagery.atZoom([{ date: 'a', min: 12, max: 17, order: 80 }], 19).date }));
      check(far.z === '' && far.up === 'a', 'the date is that of the imagery drawn at the zoom, not of another one at the same place');
      const z0 = mock.log.filter((u) => /tile/.test(u)).length;
      await E(p, () => PV._test.zoomBy(0, 1)); await sleep(200); await drawn(p); await refDone(p); await sleep(150);
      check(mock.log.filter((u) => /tile/.test(u)).length > z0 && (await E(p, () => document.querySelector('canvas[data-ref="0"]').getAttribute('aria-label'))) === 'Esri World Imagery, ×8', 'the zoom of a level moves this column with the others');
      /* ×16 and ×32: the image shows large pixels, the Esri column real detail, over the same ground (×44 to ×128: tests/e2e_label_setup.js) */
      const near = [];
      for (const m of [16, 32, 44, 64, 86, 104, 128]) {
        await p.click('[data-zj="0"][data-zd="1"]'); await sleep(200); await drawn(p); await refDone(p); await sleep(200);
        near.push(await E(p, async () => {
          const S = PV.state, cv = document.querySelector('canvas[data-ref="0"]'), im = document.querySelector('canvas[data-v="rgb"][data-j="0"]'), q = S.byId.get(S.order[S.I]), chip = await PV.raster.readChip(S.R, q.col, q.row, S.zoom[0], S.chipPx), n = cv.width, d = cv.getContext('2d').getImageData(0, 0, n, n).data, cx = chip.cx / chip.n * n, cy = chip.cy / chip.n * n;
          let sx = 0, sy = 0, w = 0; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const v = d[4 * (y * n + x)] - 40; if (v > 60) { sx += (x + 0.5) * v; sy += (y + 0.5) * v; w += v; } }
          return { m: S.zoom[0], px: im.width, ext: chip.extent, off: w ? Math.hypot(sx / w - cx, sy / w - cy) : 99, z: S.saw.get(S.order[S.I]).esri.levels['×' + S.zoom[0]].zoom, head: document.querySelector('[data-zh="0"]').innerText.replace(/\s+/g, ' '), plusOff: document.querySelector('[data-zj="0"][data-zd="1"]').disabled, enl: document.querySelectorAll('.chip.ref .enl').length, n };
        }));
      }
      check(near[0].m === 16 && near[0].px === 10 && near[0].ext === 100 && near[1].m === 32 && near[1].px === 5 && near[1].ext === 50 && !near[0].plusOff && !near[1].plusOff && /×32/.test(near[1].head), '+ goes on to ×16 and ×32 (' + near.map((x) => x.px + ' pixels of the image, ' + x.ext + ' m across').join('; ') + ')');
      check(near.slice(2).map((x) => x.m).join() === '44,64,86,104,128' && near.slice(2).every((x) => Math.abs(x.ext - 1600 / x.m) < 1e-9 && x.plusOff === (x.m === 128)) && near.slice(2).every((x) => x.off < 4 && x.z === 19), 'and to ×44, ×64, ×86, ×104 and ×128 (' + near.slice(2).map((x) => +x.ext.toFixed(2) + ' m across, off by ' + x.off.toFixed(2) + ' px').join('; ') + '), the closest');
      check(near.slice(0, 2).every((x) => x.off < 2 && !x.enl) && near[1].z === 19, 'the point stays under the crosshair of the Esri column there (off by ' + near.slice(0, 2).map((x) => x.off.toFixed(2)).join(' and ') + ' px of ' + near[0].n + '), at the zoom level ' + near[1].z + ' of Esri');
      await shot(p, '4_x128_1366');
      check(mock.log.filter((u) => /4\/query/.test(u)).length <= 2, 'the date is asked once per point (' + mock.log.filter((u) => /4\/query/.test(u)).length + ')');
      await label(p, '1'); await refDone(p); await p.click('#zreset'); await sleep(200); await drawn(p); await refDone(p);      // the zoom stays at the next point until it is reset
      /* no answer from Esri: the label can be saved, and the record says it was not on screen */
      mock.tiles = 'fail'; mock.dates = 'fail'; await E(p, () => { PV.refImagery._metas.clear(); PV.refImagery._tiles.clear(); window.Image0 = window.Image; window.Image = function () { const o = {}; Object.defineProperty(o, 'src', { set: () => setTimeout(() => o.onerror && o.onerror(), 5) }); return o; }; }); await p.click('#lnext'); await drawn(p); await refDone(p); await sleep(200);   // a page keeps the images it has shown, whatever the network does: every tile fails here
      const no = await E(p, () => ({ id: PV.state.order[PV.state.I], t: [...document.querySelectorAll('.chip.ref')].map((c) => c.innerText.trim()), d: document.getElementById('refDate').textContent }));
      check(no.t.every((t) => t === 'Not available now') && no.d === 'not shown', 'no answer: "' + no.t[0] + '" in the column, nothing else changes');
      await shot(p, '4_none_1366');
      await label(p, '2'); await E(p, () => { window.Image = window.Image0; });
      await p.setOfflineMode(true); await p.click('#lnext'); await drawn(p); await refDone(p); await sleep(200);
      check((await E(p, () => document.querySelector('.chip.ref').innerText.trim())) === 'No connection', 'offline: "No connection"');
      await p.setOfflineMode(false);
      /* tiles without a date, and a service whose layers have other numbers */
      mock.tiles = 'normal'; await E(p, () => { PV.refImagery._metas.clear(); PV.refImagery._tiles.clear(); }); await p.click('#lnext'); await drawn(p); await refDone(p); await sleep(150);
      const nd = await E(p, () => ({ d: document.getElementById('refDate').textContent, ok: !document.querySelector('.chip.ref .ld'), id: PV.state.order[PV.state.I] }));
      check(nd.ok && nd.d === 'date not known', 'imagery without its metadata is shown, and the heading says "' + nd.d + '"'); await label(p, '3');
      mock.dates = 'moved'; await p.click('#lnext'); await drawn(p); await refDone(p); await sleep(150);
      check((await E(p, () => document.getElementById('refDate').textContent)) === '2 Jan 2023', 'when the layer of the dates has moved, the service is asked as a whole and the layer is found by its name');
      mock.dates = 'normal'; mock.deepest = 15; await E(p, () => { PV.refImagery._tiles.clear(); }); await p.click('#lnext'); await drawn(p); await refDone(p); await sleep(150);
      const gz = await E(p, () => { const S = PV.state, e = S.saw.get(S.order[S.I]).esri; const cv = document.querySelector('canvas[data-ref="0"]'), d = cv.getContext('2d').getImageData(2, 2, 1, 1).data; return { z: e.levels['×4'].zoom, grey: d[0] }; });
      check(gz.z === 15 && gz.grey < 100, 'where Esri has no imagery that deep it sends a grey tile: the zoom above it is drawn instead (level ' + gz.z + ', value ' + gz.grey + ')');
      /* no closer imagery there: the last tiles are enlarged, and the column says so, also when Esri states it itself */
      const enl = () => E(p, () => ({ on: [...document.querySelectorAll('.chip.ref')].map((c) => !!c.querySelector('.enl')), t: document.querySelector('.chip.ref').title, a: document.querySelector('canvas[data-ref="0"]').getAttribute('aria-label'), z: PV.state.saw.get(PV.state.order[PV.state.I]).esri.levels, blank: document.querySelectorAll('.chip.ref.off').length }));
      const en1 = await enl();
      check(en1.on.join() === 'true,false,false' && /Esri has no closer imagery here: its last zoom level, 15, is enlarged [\d.]+ times\.$/.test(en1.t) && /, enlarged$/.test(en1.a), 'the column says so on the image itself: "' + en1.t + '"');
      mock.deepest = 22; mock.max = 18; await E(p, () => { PV.refImagery._metas.clear(); PV.refImagery._tiles.clear(); }); mock.log.length = 0;
      for (let k = 0; k < 3; k++) await p.click('[data-zj="0"][data-zd="1"]'); await sleep(250); await drawn(p); await refDone(p); await sleep(250); const en2 = await enl();
      check(en2.on[0] && !en2.blank && en2.z['×32'].zoom === 18 && !mock.log.some((u) => /tile\/(19|2\d)\//.test(u)), 'at ×32 where Esri says that its last level is 18: that level is drawn, enlarged, and none beyond it is asked for: "' + en2.t.replace(/^.*Vantor\. /, '') + '"');
      await shot(p, '4_enlarged_1366');
      /* the service with the dates and levels does not answer: the page stops at a level of its own, and does not say that Esri has nothing closer */
      mock.dates = 'fail'; mock.deepest = 22; await E(p, () => { PV.refImagery._metas.clear(); PV.refImagery._tiles.clear(); }); await p.click('#lnext'); await sleep(150); await p.click('#zreset'); await sleep(150); mock.log.length = 0;
      for (let k = 0; k < 3; k++) await p.click('[data-zj="0"][data-zd="1"]'); await sleep(250); await drawn(p); await refDone(p); await sleep(250); const en3 = await enl();
      check(en3.on[0] && en3.z['×32'].zoom === 17 && !mock.log.some((u) => /tile\/(18|19|2\d)\//.test(u)) && !/no closer imagery/.test(en3.t) && /Esri did not say how close its imagery goes here, so its zoom level 17 is enlarged [\d.]+ times\.$/.test(en3.t), 'where Esri does not answer about its levels the image is enlarged from level 17, and the tooltip claims nothing about Esri: "' + en3.t + '"');
      mock.dates = 'normal'; mock.deepest = 19; mock.max = 19; await E(p, () => { PV.refImagery._metas.clear(); PV.refImagery._tiles.clear(); }); await p.click('#lnext'); await sleep(100); await p.click('#zreset'); await sleep(200); await drawn(p); await refDone(p); await sleep(150);      // the next point: the browser may still hold the grey tiles of this one
      check((await enl()).on.join() === 'false,false,false', 'and says nothing where the imagery is fine enough');
      { const z = (await record(p)).zoom; check(z.steps.join() === '0.125,0.25,0.5,1,2,4,8,16,32,44,64,86,104,128' && z.per_point[pid] === 8, 'the record names the levels that can be chosen (up to ×' + z.steps[z.steps.length - 1] + ') and counts the changes at a point, as before'); }
      const c = await csvOf(p), rec = await record(p), cell = (id) => c.data.find((r) => r.point_id === id).esri_imagery_date;
      check(c.meta.fields.includes('views_seen') && cell(pid) === '2024-05-06' && cell(no.id) === 'not shown' && cell(nd.id) === 'shown, date not known', 'the labels file: ' + [pid, no.id, nd.id].map((i) => cell(i)).join(' | '));
      const R = rec.reference_imagery;
      check(rec.project.esri_imagery === true && R.service === 'Esri World Imagery' && R.credit === 'Powered by Esri' && R.points_shown === 2 && R.points_not_shown.join() === no.id && R.dates.join() === '2024-05-06' && R.per_point[pid].levels['×8'].date === '2024-05-06', 'the record: on screen at ' + R.points_shown + ' points, not at ' + R.points_not_shown.length + ', capture dates ' + R.dates.join(', '));
      /* an image with fine pixels gets no such choice; the date of the project image stands in the heading when it is known */
      const us = await E(p, () => { const R0 = PV.state.R, U = PV.refImagery.usable; return [U(R0, PV.state.rasterCrs), U(Object.assign({}, R0, { px: 0.05 }), PV.state.rasterCrs), U(Object.assign({}, R0, { px: 0.0003 }), { units: 'degree', def: '+proj=longlat' }), PV.refImagery.day(PV.refImagery.imageDate({ source: { datetime: '2026-07-31T09:00:00Z' } }))]; });
      check(us.join() === 'true,false,true,31 Jul 2026', 'offered for pixels of 2 m and more (10 m yes, 5 cm no, 0.0003 degrees yes); the heading can name the date of the image: ' + us[3]);
      fs.writeFileSync(DIR + '/esri_record.json', JSON.stringify(rec));

      if (part(5)) {
        console.log('5. the AI interpreter');
        mock.log.length = 0;
        const ai = await E(p, async () => {
          PV.state.cols = ['rgb', 'cir', 'ndwi'];
          const v = PV._ai.view(), ctx = await PV._ai.session('ai-test'), id = ctx.order[0], q = PV._ai.point(ctx, id);
          const g = await PV.aiGrid.build({ R: v.R, q, views: v.views, mags: v.mags, chipPx: v.chipPx, roles: v.roles, stretch: v.stretch, isND: v.isND, units: v.units, size: 'small' });
          PV._ai.setLabel(ctx, id, { label: PV.state.classes[0].name, confidence: 'high', note: '' });
          const f = PV._ai.files(ctx), row = Papa.parse(f.csv.trim(), { header: true }).data.find((r) => r.point_id === id);
          const text = PV.aiInterp.prompt.systemText(v) + PV.aiInterp.prompt.protocolText(v);
          return { views: v.views.join(), h: g.h, want: PV.aiGrid.layout(3, 3, 'small').h, row: [row.views_seen, row.esri_imagery_date], rec: [f.record.views_seen.points_changed, f.record.views_seen.note, f.record.reference_imagery.points_shown, f.record.reference_imagery.note], text };
        });
        check(ai.views === 'rgb,cir,ndvi' && ai.h === ai.want && !mock.log.some((u) => /arcgisonline/.test(u)) && /Labelling protocol/.test(ai.text) && !/Esri|World Imagery/.test(ai.text), 'the views and the image grid of the AI interpreter are those of the project, whatever is on screen; nothing of Esri goes in');
        check(ai.row.join('|') === 'rgb cir ndvi|not given to the AI' && ai.rec[0] === 0 && /gets the views of the project/.test(ai.rec[1]) && ai.rec[2] === 0 && /does not get it/.test(ai.rec[3]), 'its labels file and record say so: ' + ai.row.join(' | '));
      }
      await close(p);
      if (part(5)) {
        /* the assistant on the labelling screen: what it is told is what is on screen */
        p = await coordinator(); await views(p, ['rgb', 'cir', 'ndvi']); await p.click('#vesri'); await start(p, 'help-01'); await refDone(p); await shut(p, 'ndvi'); await pickIn(p, '[data-col="+"]', 'ndwi');
        const as = await E(p, () => ({ d: PV.assist.state('blind').data, t: PV.assist.explain('label/points').text || JSON.stringify(PV.assist.explain('label/points')) }));
        check((as.d.views_on_screen || []).join('|') === ['rgb', 'cir', 'esri', 'ndwi'].map((k) => names[k]).join('|') && as.d.views.map((v) => v.name).join('|') === ['rgb', 'cir', 'ndvi', 'esri'].map((k) => names[k]).join('|'), 'the assistant knows the columns on screen beside the views of the project: ' + (as.d.views_on_screen || []).join(', '));
        check(/× beside the name of a view closes its column/.test(as.t) && /\+ after the last column adds another view/.test(as.t) && /six at most/.test(as.t) && /"Reset views" brings the views of the project back/.test(as.t) && !/All views of a point/.test(as.t), 'and its text for this screen names ×, + and "Reset views"');
        await close(p);
      }
    }

    if (part(6)) {
      console.log('6. compare.html');
      p = await open('compare.html');
      const X = JSON.parse(fs.readFileSync(DIR + '/cols_expect.json', 'utf8'));
      /* the synthetic labels of the demo, with the two new columns and a record of this version, as interpreter A */
      const src = Papa_parse(fs.readFileSync(DEMO + '/synthetic_labels_interp-A.csv', 'utf8')), rec = JSON.parse(fs.readFileSync(DEMO + '/synthetic_record_interp-A.json', 'utf8')), er = JSON.parse(fs.readFileSync(DIR + '/esri_record.json', 'utf8')), cr = JSON.parse(fs.readFileSync(DIR + '/cols_record.json', 'utf8'));
      const at = src.head.indexOf('attr_stratum');
      fs.writeFileSync(DIR + '/synthetic_labels_interp-A.csv', [src.head.slice(0, at).concat(['views_seen', 'esri_imagery_date'], src.head.slice(at))].concat(src.rows.map((r) => r.slice(0, at).concat(['rgb cir nbr', '2024-05-06'], r.slice(at)))).map((r) => r.map((c) => (/[",]/.test(c) ? '"' + c + '"' : c)).join(',')).join('\r\n') + '\r\n');
      Object.assign(rec, { views_seen: cr.views_seen, reference_imagery: Object.assign({}, er.reference_imagery, { points_shown: 58, dates: ['2023-08-01', '2024-05-06'] }) }); rec.project.views = ['rgb', 'cir', 'swir', 'ndvi'];
      fs.writeFileSync(DIR + '/synthetic_record_interp-A.json', JSON.stringify(rec));
      /* interpreter B: a record written before the fix, which lists the same views in another order as a change */
      const rb = JSON.parse(fs.readFileSync(DEMO + '/synthetic_record_interp-B.json', 'utf8')); rb.project.views = ['ndvi', 'rgb', 'cir'];
      rb.views_seen = { project: ['ndvi', 'rgb', 'cir'], points_changed: 3, per_point: { D001: ['rgb', 'cir', 'ndvi'], D002: ['rgb', 'cir', 'ndvi'], D003: ['rgb', 'cir', 'ndvi', 'nbr'] } };
      fs.writeFileSync(DIR + '/synthetic_record_interp-B.json', JSON.stringify(rb));
      await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV._cmp.S.map'); await step(p, 1);
      await (await p.$('#lfile')).uploadFile(DIR + '/synthetic_labels_interp-A.csv', DEMO + '/synthetic_labels_interp-B.csv', DIR + '/synthetic_record_interp-A.json', DIR + '/synthetic_record_interp-B.json');
      await W(p, 'PV._cmp.S.labels.length === 2 && PV._cmp.S.labels.every((L) => L.record)'); await sleep(400);
      const L = await E(p, () => PV._cmp.S.labels.map((x) => [x.interp, x.rows.size, x.bad.length]));
      check(L.map((x) => x.join(':')).join() === 'interp-A:60:0,interp-B:60:0' || (L[0][1] === 60 && !L[0][2]), 'a labels file with the new columns is read like any other: ' + L.map((x) => x.join(' ')).join('; '));
      await step(p, 2); await W(p, 'PV.cmpState.sample.state === "done"'); await step(p, 3); if (await p.$('#confirmMap')) await p.click('#confirmMap'); await sleep(200);
      await step(p, 4); await p.click('#dstrat'); await W(p, 'PV._cmp.S.areasState !== "running"'); await step(p, 5);
      const ok = await W(p, 'PV.cmpState.html', 60000).then(() => true, () => false);
      const html = ok ? await E(p, () => PV.cmpState.html || '') : '';
      const txt = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      check(/Views rgb, cir, swir, ndvi ?; other views on screen at 3 points ?; only some of the project's views at 1 point /.test(txt) && /Reference imagery Esri World Imagery next to the image at 58 points ?, captured 2023-08-01 to 2024-05-06\. Powered by Esri/.test(txt), 'the report names both in the record of that interpreter, and tells a point with another view from one where a column was only closed' + (html ? ': "' + (/(Views rgb.{0,190})/.exec(txt) || ['', ''])[1] + '"' : ' (no report: ' + JSON.stringify(await E(p, () => PV._cmp.blocking())) + ')'));
      check(/Views ndvi, rgb, cir ?; other views on screen at 1 point (?!; only)/.test(txt), 'a record that counted the same views in another order: the report counts again from its list, 1 point: "' + (/(Views ndvi.{0,60})/.exec(txt) || ['', ''])[1] + '"');
      check((txt.match(/Reference imagery/g) || []).length === 1, 'and says nothing about them for a record without them');
      await close(p);
    }
  }

  if (MODE === 'live' || MODE === 'all') {
    console.log('LIVE');
    const p = await coordinator(true);
    await views(p, ['rgb', 'cir', 'ndvi']); await p.click('#vesri'); await start(p, 'live-01');
    /* a point on land: the open sea has no texture to tell an image from an empty tile */
    await E(p, () => { PV.state.I = PV.state.order.indexOf('D003'); return PV._test.showPoint(); }); await drawn(p); await refDone(p); await sleep(500);
    const r = await E(p, () => ({ d: document.getElementById('refDate').textContent, e: PV.state.saw.get(PV.state.order[PV.state.I]).esri, off: document.querySelectorAll('.chip.ref.off').length, var: (() => { const c = document.querySelector('canvas[data-ref="0"]'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0, q = 0; for (let i = 0; i < d.length; i += 4) { s += d[i]; q += d[i] * d[i]; } const n = d.length / 4; return Math.sqrt(q / n - (s / n) ** 2); })() }));
    check(r.off === 0 && /^\d{1,2} \w{3} \d{4}$/.test(r.d) && r.var > 5, 'the real imagery and its capture date from a page on file://: ' + r.d + ', levels ' + Object.entries(r.e.levels).map(([k, v]) => k + ' zoom ' + v.zoom + ' ' + v.date + ' ' + v.resolution_m + ' m').join('; '));
    await shot(p, 'live_1366');
    for (let k = 0; k < 3; k++) await p.click('[data-zj="0"][data-zd="1"]'); await sleep(300); await drawn(p); await refDone(p); await sleep(500);
    const l32 = await E(p, () => ({ v: PV.state.saw.get(PV.state.order[PV.state.I]).esri.levels['×32'], off: document.querySelectorAll('.chip.ref.off').length, enl: [...document.querySelectorAll('.chip.ref')].map((c) => !!c.querySelector('.enl')), t: document.querySelector('.chip.ref').title }));
    check(l32.v && l32.v.zoom >= 17 && !l32.off && l32.enl[0] === /is enlarged/.test(l32.t), 'at ×32 (50 m across) the real imagery is there, at the zoom level ' + (l32.v && l32.v.zoom) + (l32.enl[0] ? ', enlarged: ' : ': ') + l32.t);
    await shot(p, 'live_x32_1366');
    await close(p);
    const h = await browser.newPage(); await h.setRequestInterception(true);
    h.on('request', (q) => { if (q.url().startsWith('https://pv-test.example/')) q.respond({ status: 200, contentType: 'text/html', body: '<!doctype html><title>t</title>' }); else q.continue(); });
    await h.goto('https://pv-test.example/');
    const hr = await E(h, async (S) => { const a = await fetch(S + '/4/query?geometry=2.35220%2C48.85660&geometryType=esriGeometryPoint&f=json&returnGeometry=false&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=SRC_DATE,MinMapLevel,MaxMapLevel'), j = await a.json(), t = await fetch(S + '/tile/12/1409/2074'); return { n: j.features.length, d: j.features.map((f) => f.attributes.SRC_DATE), t: t.status, ty: t.headers.get('content-type') }; }, SVC).catch((e) => ({ err: e.message }));
    check(hr.n > 0 && hr.t === 200, 'the dates and a tile read from an https page: ' + JSON.stringify(hr));
    await h.close();
  }
  check(!errs.length, 'no error in the pages' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log(fails ? '\n' + fails + ' of ' + n + ' checks FAILED' : '\nall ' + n + ' checks passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('test error', e); process.exit(2); });

/* a small CSV reader for the demo files (quotes, no line breaks inside a field) */
function Papa_parse(text) {
  const rows = text.trim().split(/\r?\n/).map((l) => { const out = []; let c = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(c); c = ''; } else c += ch; } out.push(c); return out; });
  return { head: rows[0], rows: rows.slice(1) };
}
