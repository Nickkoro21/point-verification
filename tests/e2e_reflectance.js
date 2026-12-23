// Point Verification: index views from reflectance (js/views.js, js/stac.js and the pages that use them). AGPL-3.0-or-later
// Usage: node tests/e2e_reflectance.js [mock|live|all]      (default mock; needs puppeteer-core, Edge or Chrome, and a Python with GDAL)
//   mock  no network: every request that is not a local file is answered by the test or refused.
//         0. the formula of an index, on numbers worked by hand
//         1. a Landsat image as the provider stores it (whole numbers, scale and offset in the GeoTIFF): every pixel of every
//            index against an independent calculation (tests/reflectance_gdal_check.py --make: numpy, the stored integers
//            and the formula of the provider), the stretch, the image that is drawn, the heading, a negative reflectance,
//            the pixel without a value, NoData, the checks, the project file and the record, what an AI interpreter gets
//         2. Sentinel-2 with and without the offset
//         3. whole numbers without scale and offset: "(file values)", the quiet control of the Bands step, a project file
//         4. a drone image in reflectance (floating point): its index image byte for byte as 0.4.8 drew it
//         5. a project file of 0.4.8 opened the new way: the index stretch again, one line in the checks
//         6. Sentinel-2 of Planetary Computer: the product metadata of the scene, its fallback, the GeoTIFF copy
//         7. Resolve disagreements (compare.html): the second look gets the grid and the values the interpreter got
//   live  the real Planetary Computer: the product metadata of two scenes read by the page from file:// and from an
//         https page, and one small scene read both from Planetary Computer and from Earth Search (the same pixels, so
//         the same index must come out of two different sources of scale and offset).
// It writes tests/_shots/reflectance/page.json and page_*.bin for tests/reflectance_gdal_check.py (the same checks from
// GDAL's side). Downloads go to tests/_shots/reflectance/dl.
// PV_DRONE: a drone image in reflectance (floating point) for part 4; without it the Sentinel-2 demo image is used.
// PV_PROFILE: a folder for the browser profile (default: a temporary one of puppeteer). PV_PARTS=1,4: only these parts.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const MODE = (process.argv[2] || 'mock').toLowerCase();
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/reflectance', DL = DIR + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const DRONE = process.env.PV_DRONE && fs.existsSync(process.env.PV_DRONE) ? process.env.PV_DRONE : '';
const PARTS = process.env.PV_PARTS ? process.env.PV_PARTS.split(',').map(Number) : null, part = (n) => !PARTS || PARTS.includes(n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };
const ND = -9999, NV = 9999;
const INDEX = ['ndvi', 'ndre', 'gndvi', 'ndwi', 'nbr'];

/* ---------------- the mock of Planetary Computer (part 6) ---------------- */
const PC = 'https://planetarycomputer.microsoft.com/api/stac/v1', BLOB = 'https://sentinel2l2a01.blob.core.windows.net/sentinel2-l2/mock/';
const PCB = ['B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B8A', 'B11', 'B12'];
const poly = (w, s, e, nn) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, nn], [w, nn], [w, s]]] });
/* an item as the catalogue gives it: no raster:bands, no scale, no offset; only the processing baseline and the files */
function pcItem(id, day, baseline, folder) {
  const assets = { 'product-metadata': { href: BLOB + folder + '/MTD_MSIL2A.xml', type: 'application/xml', roles: ['metadata'] } };
  for (const b of PCB) assets[b] = { href: BLOB + folder + '/' + b + '.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized', gsd: 10, 'proj:transform': [10, 0, 399960, 0, -10, 4400040] };
  return { type: 'Feature', stac_version: '1.0.0', id, collection: 'sentinel-2-l2a', bbox: [25.8, 38.7, 27.2, 39.8], geometry: poly(25.8, 38.7, 27.2, 39.8),
    properties: { datetime: day + 'T09:05:51.025000Z', platform: 'Sentinel-2A', 'eo:cloud_cover': 3, 'proj:epsg': 32635, 's2:processing_baseline': baseline, 's2:product_uri': id.replace(/_R\d+_/, '_N' + baseline.replace('.', '') + '_R050_') + '.SAFE' }, assets, links: [] };
}
/* folder: which files (with the offset in the integers or without), and what the product metadata says */
const PCI = {
  A: pcItem('S2A_MSIL2A_20251010T090551_R050_T35SMD_20251010T124811', '2025-10-10', '05.11', 'A'),     // offset list of -1000
  B: pcItem('S2B_MSIL2A_20210719T090559_R050_T35SMD_20210719T194122', '2021-07-19', '03.00', 'B'),     // no offset list
  C: pcItem('S2A_MSIL2A_20251005T090551_R050_T35SMD_20251005T124811', '2025-10-05', '05.11', 'C'),     // the metadata cannot be read: the baseline decides
  D: pcItem('S2A_MSIL2A_20220110T090551_R050_T35SMD_20220301T124811', '2022-01-10', '04.00', 'D'),     // unreadable, baseline 04.00 before 25 January 2022: not known
  E: pcItem('S2B_MSIL2A_20190317T090559_R050_T35SMD_20221212T121726', '2019-03-17', '05.00', 'A')      // an older scene processed again: the metadata has the offset
};
const mtd = (baseline, offsets) => '<?xml version="1.0" encoding="UTF-8"?>\n<n1:Level-2A_User_Product><n1:General_Info><Product_Info><PROCESSING_BASELINE>' + baseline + '</PROCESSING_BASELINE></Product_Info>' +
  '<Product_Image_Characteristics><Special_Values><SPECIAL_VALUE_TEXT>NODATA</SPECIAL_VALUE_TEXT><SPECIAL_VALUE_INDEX>0</SPECIAL_VALUE_INDEX></Special_Values>' +
  '<Special_Values><SPECIAL_VALUE_TEXT>SATURATED</SPECIAL_VALUE_TEXT><SPECIAL_VALUE_INDEX>65535</SPECIAL_VALUE_INDEX></Special_Values>' +
  '<QUANTIFICATION_VALUES_LIST><BOA_QUANTIFICATION_VALUE unit="none">10000</BOA_QUANTIFICATION_VALUE><AOT_QUANTIFICATION_VALUE unit="none">1000.0</AOT_QUANTIFICATION_VALUE></QUANTIFICATION_VALUES_LIST>' +
  (offsets ? '<BOA_ADD_OFFSET_VALUES_LIST>' + Array.from({ length: 13 }, (_, i) => '<BOA_ADD_OFFSET band_id="' + i + '">-1000</BOA_ADD_OFFSET>').join('') + '</BOA_ADD_OFFSET_VALUES_LIST>' : '') +
  '<Spectral_Information_List>' + ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B8A', 'B9', 'B10', 'B11', 'B12'].map((b, i) => '<Spectral_Information bandId="' + i + '" physicalBand="' + b + '"></Spectral_Information>').join('') +
  '</Spectral_Information_List></Product_Image_Characteristics></n1:General_Info></n1:Level-2A_User_Product>\n';
const mock = { log: [], files: new Map(), mtdFail: false, itemFail: false, tokens: 0 };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
async function handleMock(req) {
  const url = req.url(), meth = req.method(), u = url.split('?')[0];
  if (/^(file|data|blob):/.test(url)) return req.continue();
  mock.log.push(meth + ' ' + u);
  if (meth === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  const json = (o, status) => req.respond({ status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify(o) });
  if (u === PC + '/search') return json({ type: 'FeatureCollection', features: [PCI.A, PCI.B, PCI.C], links: [] });
  const it = /\/collections\/sentinel-2-l2a\/items\/([^/]+)$/.exec(u);
  if (it) { const f = Object.values(PCI).find((x) => x.id === decodeURIComponent(it[1])); return mock.itemFail || !f ? json({ code: 'NotFound' }, 404) : json(f); }
  if (url.startsWith('https://planetarycomputer.microsoft.com/api/sas/v1/token/')) { mock.tokens++; return json({ token: 'st=mock&se=later&sig=t' + mock.tokens, 'msft:expiry': new Date(Date.now() + 45 * 60000).toISOString() }); }
  if (u.startsWith(BLOB)) {
    if (!/sig=/.test(url)) return req.respond({ status: 409, headers: CORS, body: 'PublicAccessNotPermitted' });
    const m = /\/mock\/([A-E])\/([A-Za-z0-9_]+)\.(tif|xml)$/.exec(u); if (!m) return req.respond({ status: 404, headers: CORS, body: '' });
    if (m[3] === 'xml') {
      if (mock.mtdFail || m[1] === 'C' || m[1] === 'D') return req.respond({ status: 404, headers: CORS, body: 'BlobNotFound' });
      return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'application/octet-stream' }, CORS), body: mtd(m[1] === 'B' ? '03.00' : '05.11', m[1] !== 'B') });
    }
    const file = DIR + '/' + (m[1] === 'B' ? 'pc_no_offset' : 'pc_offset') + '/' + m[2] + '.tif';
    if (!mock.files.has(file)) mock.files.set(file, fs.readFileSync(file));
    const f = mock.files.get(file), rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || '');
    if (!rg) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes' }, CORS), body: f });
    const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : f.length - 1, f.length - 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }, CORS), body: f.subarray(a, b + 1) });
  }
  return req.abort('blockedbyclient');                      // basemap tiles and anything else: nothing leaves the test
}

/* ---------------- what runs inside the page ---------------- */
/* the index of every pixel of the raster in use, as the page computes it for a point: base64 of a Float64Array */
const DUMP = async (k, NDc, NVc) => {
  const S = PV.state, R = S.R, V = PV.views.byKey(k), d = await R.img.readRasters({ interleave: false }), N = R.W * R.H, out = new Float64Array(N), isND = (x) => PV.raster.isND(R, x), vals = new Array(R.nb);
  for (let i = 0; i < N; i++) { for (let b = 0; b < R.nb; b++) vals[b] = d[b][i]; const r = PV.views.indexAt(V, vals, S.roles, isND, R); out[i] = r === null ? NDc : r !== r ? NVc : r; }
  const u = new Uint8Array(out.buffer); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
};
/* the image of an index view over the whole raster (its top left square), drawn by PV.views.render with the stretch in use,
   against the colours that follow from the expected values (base64 of a Float64Array, null: only the checksum) */
const IMAGE = async (k, b64, NDc, NVc) => {
  const S = PV.state, R = S.R, V = PV.views.byKey(k), full = await R.img.readRasters({ interleave: false }), m = Math.min(R.W, R.H);
  const d = R.W === R.H ? full : Array.from(full, (a) => { const o = new a.constructor(m * m); for (let r = 0; r < m; r++) o.set(a.subarray(r * R.W, r * R.W + m), r * m); return o; });
  const cv = document.createElement('canvas'), info = PV.views.render(cv, { n: m, data: d }, V, S.roles, S.stretch, (x) => PV.raster.isND(R, x), R);
  const px = cv.getContext('2d').getImageData(0, 0, m, m).data, sha = await PV.sha256(px.buffer.slice(0));
  if (!b64) return { sha, noValue: info.noValue, n: m * m };
  const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const ex = new Float64Array(u.buffer), st = S.stretch.view[k], t = new Uint8ClampedArray(3);
  let bad = 0, nv = 0, nd = 0;
  for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) {
    const v = ex[r * R.W + c], i = r * m + c;
    if (v === NDc) { t[0] = t[1] = t[2] = (c + r) & 1 ? 150 : 120; nd++; } else if (v === NVc) { t[0] = t[1] = t[2] = 0; nv++; } else { const col = PV.rampAt(V.ramp, (v - st[0]) / (st[1] - st[0])); t[0] = col[0]; t[1] = col[1]; t[2] = col[2]; }
    if (px[4 * i] !== t[0] || px[4 * i + 1] !== t[1] || px[4 * i + 2] !== t[2] || px[4 * i + 3] !== 255) bad++;
  }
  return { sha, noValue: info.noValue, n: m * m, bad, nv, nd };
};
/* an index view as version 0.4.8 computed and drew it (js/views.js of 4132571): from the values in the file, no rule for
   negative values, the index stretch from the same sample. Returns whether today's stretch and image equal it exactly. */
const OLD = async (k) => {
  const S = PV.state, R = S.R, roles = S.roles, V = PV.views.byKey(k), isND = (x) => PV.raster.isND(R, x), nd = (a, b) => (a - b) / (a + b);
  const smp = (await PV.raster.sampleImage(R)).samples, ia = roles.indexOf(V.req[0]), ib = roles.indexOf(V.req[1]), vals = [];
  for (let i = 0; i < smp[0].length; i++) { const a = smp[ia][i], b = smp[ib][i]; if (isND(a) || isND(b)) continue; const r = nd(a, b); if (r >= -1 && r <= 1) vals.push(r); }
  let [p, q] = PV.percentiles(vals, [S.lo, S.hi]); p = Math.max(-1, p); q = Math.min(1, q);
  const vs = [p, q === p ? p + 1e-6 : q], m = Math.min(R.W, R.H), full = await R.img.readRasters({ interleave: false });
  const d = R.W === R.H ? full : Array.from(full, (a) => { const o = new a.constructor(m * m); for (let r = 0; r < m; r++) o.set(a.subarray(r * R.W, r * R.W + m), r * m); return o; });
  const old = new Uint8ClampedArray(m * m * 4);
  let checker = 0;
  for (let i = 0; i < m * m; i++) {
    let r = 0, g = 0, b = 0, bad = false, val;
    const x = d[ia][i], y = d[ib][i];
    if (isND(x) || isND(y)) bad = true; else val = nd(x, y);
    if (!bad && !Number.isFinite(val)) bad = true;
    if (!bad) { const c = PV.rampAt(V.ramp, (val - vs[0]) / (vs[1] - vs[0])); r = c[0]; g = c[1]; b = c[2]; }
    if (bad) { const kk = ((i % m) + Math.floor(i / m)) & 1 ? 150 : 120; r = g = b = kk; checker++; }
    old[4 * i] = r; old[4 * i + 1] = g; old[4 * i + 2] = b; old[4 * i + 3] = 255;
  }
  const now = PV.views.stretch(smp, roles, S.lo, S.hi, isND, R).view[k], cv = document.createElement('canvas');
  const info = PV.views.render(cv, { n: m, data: d }, V, roles, { band: S.stretch.band, view: { [k]: now } }, isND, R), px = cv.getContext('2d').getImageData(0, 0, m, m).data;
  let diff = 0; for (let i = 0; i < old.length; i++) if (old[i] !== px[i]) diff++;
  let neg = 0; for (let i = 0; i < m * m; i++) if (d[ia][i] < 0 || d[ib][i] < 0) neg++;
  return { stretchSame: now[0] === vs[0] && now[1] === vs[1], stretch: now, bytes: old.length, diff, noValue: info.noValue, checker, negative: neg, pixels: m * m };
};

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  console.log('making the test images (tests/reflectance_gdal_check.py --make)');
  execFileSync(PY, ['-I', '-W', 'ignore', ROOT + '/tests/reflectance_gdal_check.py', '--make'].concat(DRONE ? ['--drone', DRONE] : []), { stdio: 'inherit' });
  const EXP = JSON.parse(fs.readFileSync(DIR + '/expected.json', 'utf8'));
  const PAGE = { images: {}, copies: [] };
  const opts = { executablePath: EDGE, headless: 'new', args: [], defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600000, timeout: 180000 };
  if (process.env.PV_PROFILE) { opts.userDataDir = path.join(process.env.PV_PROFILE, 'reflectance_' + Date.now()); fs.mkdirSync(opts.userDataDir, { recursive: true }); }
  const browser = await puppeteer.launch(opts);
  /* the download folder of the whole browser, set before any page opens and again after a page closes */
  const bs = await browser.target().createCDPSession();
  const dlFolder = () => bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
  await dlFolder();
  const errs = [];
  async function open(file, o) {
    o = o || {};
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    if (o.vp) await p.setViewport(o.vp);
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));
    await p.setRequestInterception(true);
    p.on('request', (r) => (o.handler || handleMock)(r).catch((e) => console.log('mock error', e.message)));
    await p.goto(o.url || 'file:///' + ROOT + '/' + file, { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    await p.reload({ timeout: 120000 });                    // the basemap choice "none" is read at start
    await sleep(300);
    return p;
  }
  const close = async (p) => { await p.close(); await dlFolder(); };
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 120000, polling: 100 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(350); };
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png' });
  const ledger = (p) => E(p, () => [...document.querySelectorAll('#checkList .ck')].map((c) => c.className.replace('ck ', '') + ': ' + c.querySelector('b').textContent + ' | ' + ((c.querySelector('.d') || {}).textContent || '')));
  const line = (L, re) => L.find((x) => re.test(x)) || '';
  /* a file the browser has just written may be unreadable for a moment (security software touches it): read it from here first */
  async function downloaded(re, ms) {
    for (let t = 0; t < (ms || 60000); t += 250) {
      const f = fs.readdirSync(DL).find((x) => re.test(x) && !/\.crdownload$/.test(x));
      if (f) { await sleep(400); try { fs.readFileSync(DL + '/' + f); return f; } catch (e) { /* once more */ } }
      await sleep(250);
    }
    return null;
  }
  const f64 = (file) => { const b = fs.readFileSync(file); return new Float64Array(b.buffer, b.byteOffset, b.byteLength / 8); };
  /* every pixel of every index of the raster open in the page against the expected file; writes page_<stem>_<k>.bin */
  async function everyPixel(p, stem, expStem, ks, what) {
    for (const k of ks) {
      const b64 = await E(p, DUMP, k, ND, NV), buf = Buffer.from(b64, 'base64');
      fs.writeFileSync(DIR + '/page_' + stem + '_' + k + '.bin', buf);
      const got = new Float64Array(buf.buffer, buf.byteOffset, buf.byteLength / 8), want = f64(DIR + '/expected_' + expStem + '_' + k + '.bin');
      let diff = 0, mask = 0, nd = 0, nv = 0;
      for (let i = 0; i < want.length; i++) {
        if (want[i] === ND) nd++; if (want[i] === NV) nv++;
        if (want[i] === ND || want[i] === NV || got[i] === ND || got[i] === NV) { if (want[i] !== got[i]) mask++; } else diff = Math.max(diff, Math.abs(want[i] - got[i]));
      }
      check(got.length === want.length && !mask && diff < 1e-9, what + ' ' + k.toUpperCase() + ': ' + want.length + ' pixels equal the independent calculation (largest difference ' + diff.toExponential(1) + '; ' + nd + ' NoData, ' + nv + ' without a value)');
    }
  }
  const b64of = (file) => fs.readFileSync(file).toString('base64');
  async function coordinator(o) {
    const p = await open('index.html', o);
    await p.click('#pathCoord'); await sleep(300);
    return p;
  }
  async function useRaster(p, file) { await (await p.$('#rfile')).uploadFile(file); await W(p, 'PV.state.R && PV.state.R.name === ' + JSON.stringify(path.basename(file))); await sleep(200); }
  /* onRaster false: no raster is open yet, so the points cannot be checked on it */
  async function usePoints(p, file, onRaster) {
    await step(p, 2); await (await p.$('#pfile')).uploadFile(file); await W(p, 'PV.state.built && PV.state.P.name === ' + JSON.stringify(path.basename(file)) + ' && PV.state.crsConfirmed'); await sleep(300);
    if (onRaster !== false) { await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await sleep(200); }
  }
  async function useViews(p, views) {
    await step(p, 4);
    if (!(await E(p, 'PV.state.classes.length'))) { await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(400); }
    await E(p, (v) => { document.querySelectorAll('[data-v]').forEach((c) => { if (c.checked !== v.includes(c.dataset.v) && !c.disabled) c.click(); }); }, views); await sleep(300);
  }
  async function start(p, id) {
    await step(p, 5); await W(p, 'PV.state.stretchState === "done" && !!PV.state.stretch'); await sleep(300);
    for (let k = 0; k < 3 && await E(p, 'PV.state.interp') !== id; k++) { await p.$eval('#iid', (e) => { e.value = ''; }); await p.type('#iid', id); await sleep(250); }
    await W(p, '!document.getElementById("startBtn").disabled', 60000).catch(async (e) => { console.log('         not ready: ' + JSON.stringify(await E(p, () => [...document.querySelectorAll('#checkList .ck.fail, #checkList .ck.pend')].map((c) => c.innerText.replace(/\s+/g, ' '))))); throw e; });
    await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .chip:not(.ref) .ld")', 60000); await sleep(500);
  }
  /* show one point of the labelling screen by its id */
  async function show(p, id) {
    await E(p, (i) => { const S = PV.state; S.I = S.order.indexOf(i); PV._test.showPoint(); }, id);
    await W(p, 'document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .chip:not(.ref) .ld")', 60000); await sleep(350);
  }
  const heading = (p, k) => E(p, (k) => { const el = document.querySelector('[data-val="' + k + '"]'); return el ? { text: el.innerText.replace(/\s+/g, ' ').trim(), title: el.title || '', note: ((el.closest('.mlab').querySelector('.noval') || {}).innerText || '').trim() } : null; }, k);
  const atPoint = (p) => E(p, () => document.getElementById('vals').innerText.replace(/\s+/g, ' '));

  /* two image grids of the AI ({sha, b64}): the same checksum, or the same picture. The browser draws the thin lines of the
     crosshair with one grey level of difference in a few pixels now and then (2 of 80 grids drawn one after the other from
     the same numbers in one page), so a different checksum alone says nothing: the pixels decide */
  async function sameGrid(p, a, b, name) {
    if (a.sha === b.sha) return { same: true, text: a.sha.slice(0, 8) };
    const d = await E(p, async (x, y) => {
      const px = async (s) => { const im = new Image(); im.src = 'data:image/png;base64,' + s; await im.decode(); const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height; const c = cv.getContext('2d'); c.drawImage(im, 0, 0); return c.getImageData(0, 0, im.width, im.height); };
      const p = await px(x), q = await px(y); let n = 0, m = 0;
      if (p.width !== q.width || p.height !== q.height) return { n: -1, m: 255 };
      for (let i = 0; i < p.data.length; i++) { const v = Math.abs(p.data[i] - q.data[i]); if (v) { n++; m = Math.max(m, v); } }
      return { n, m };
    }, a.b64, b.b64);
    const same = d.n >= 0 && d.n <= 60 && d.m <= 1;
    if (!same) { fs.writeFileSync(DIR + '/7_grid_' + name + '_interpreter.png', Buffer.from(a.b64, 'base64')); fs.writeFileSync(DIR + '/7_grid_' + name + '_judge.png', Buffer.from(b.b64, 'base64')); }
    return { same, text: a.sha.slice(0, 8) + ' and ' + b.sha.slice(0, 8) + ' (' + d.n + ' values differ, by ' + d.m + ' of 255 at most)' };
  }

  /* points of the tests: the marked pixels of the Landsat image (tests/reflectance_gdal_check.py) and some demo points */
  const L9 = EXP.images['l9_packed.tif'], S2 = EXP.images['s2_offset.tif'];
  const demo = fs.readFileSync(DEMO + '/points_demo_utm.csv', 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
  const mark = (name) => { const [c, r] = EXP.marks[name]; return ['M_' + name, (L9.origin[0] + (c + 0.5) * L9.pixel).toFixed(1), (L9.origin[1] - (r + 0.5) * L9.pixel).toFixed(1)]; };
  const PTS = DIR + '/points_reflectance.csv';
  fs.writeFileSync(PTS, 'point_id,x,y,crs\n' + Object.keys(EXP.marks).map(mark).concat(demo.slice(0, 14).map((r) => [r[0], r[1], r[2]])).map((r) => r.concat(['EPSG:32635']).join(',')).join('\n') + '\n');
  const PTS3 = DIR + '/points_plain.csv';                   // the same points under another name (part 3 saves its own project file)
  fs.writeFileSync(PTS3, fs.readFileSync(PTS));
  const PTS2 = DIR + '/points_s2.csv';                      // inside the Sentinel-2 window of 3 x 3 km
  fs.writeFileSync(PTS2, 'point_id,x,y,crs\n' + Array.from({ length: 12 }, (_, i) => ['S' + (i + 1), (S2.origin[0] + 405 + (i % 4) * 700).toFixed(1), (S2.origin[1] - 405 - Math.floor(i / 4) * 900).toFixed(1), 'EPSG:32635'].join(',')).join('\n') + '\n');
  let PROJECT = null, RECORD = null, LABELS = null, shaPacked = '', GRIDS = null;

  if (MODE === 'mock' || MODE === 'all') {
    /* ---------- 0. the formula ---------- */
    console.log('0. the formula of an index');
    let p = await coordinator();
    const f0 = await E(p, () => {
      const V = PV.views, nd = V.byKey('ndvi'), R = { nb: 2, nodata: 0, isFloat: false, source: { bands: [{ scale: 2.75e-5, offset: -0.2 }, { scale: 2.75e-5, offset: -0.2 }] } }, roles = ['NIR', 'Red'], isND = (x) => x === 0;
      const at = (a, b, r) => V.indexAt(nd, [a, b], roles, isND, r), txt = (a, b, r) => V.valueText(nd, [a, b], roles, isND, r);
      return { usgs: at(20545, 10655, R), raw: at(20545, 10655, null), neg: at(8000, 7000, R), neg2: at(7000, 8000, R), none: Number.isNaN(at(7000, 7100, R)), nodata: at(0, 9000, R) === null, t: [txt(20545, 10655, R), txt(7000, 7100, R), txt(0, 9000, R), txt(8000, 7000, R)], w: [[8000, 7000], [7000, 8000], [7000, 7100]].map(([a, b]) => V.valueText(V.byKey('ndwi'), [b, a], ['NIR', 'Green'], isND, R)),
        how: V.indexHow(nd, roles, R), how0: V.indexHow(nd, roles, { nb: 2, isFloat: false }), howF: V.indexHow(nd, roles, { nb: 2, isFloat: true }), key: V.valuesKey(R, roles), key0: V.valuesKey({ nb: 2, isFloat: true }, roles), text: V.howText(nd, roles, R).text, black: V.NO_VALUE };
    });
    check(Math.abs(f0.usgs - 0.594) < 5e-4 && Math.abs(f0.raw - 0.317) < 5e-4, 'Landsat DN 20545 and 10655 with scale 0.0000275 and offset -0.2: NDVI ' + f0.usgs.toFixed(4) + ' (from the integers it was ' + f0.raw.toFixed(4) + ')');
    check((f0.neg == null || f0.neg !== f0.neg) && (f0.neg2 == null || f0.neg2 !== f0.neg2) && f0.none && f0.nodata && JSON.stringify(f0.t) === '["0.594","below zero, no value","NoData","below zero, no value"]', 'NDVI has no value where red, NIR or both are below 0, and says so; DN 0 is NoData: ' + JSON.stringify(f0.t));
    check(JSON.stringify(f0.w) === '["1.00","-1.00","no value"]', 'NDWI is as it was: a negative reflectance counts as 0 (NIR below 0 gives 1, Green below 0 gives -1), and both below 0 give no value: ' + JSON.stringify(f0.w));
    check(f0.how.how === 'reflectance' && !f0.how.packed && f0.how0.how === 'file' && f0.how0.packed && f0.howF.how === 'file' && !f0.howF.packed && f0.key === '0:0.0000275,-0.2;1:0.0000275,-0.2' && f0.key0 === '' && JSON.stringify(f0.black) === '[0,0,0]',
      'the index is from reflectance where the bands have scale and offset, else from the values in the file ("packed" for whole numbers); the key of the stretch names the numbers: ' + f0.key);
    check(f0.text === 'scale 0.0000275, offset -0.2, from the STAC item', 'in words: "' + f0.text + '"');
    /* the lines of the checks where the views are not all made the same way */
    const f1 = await E(p, () => {
      const V = PV.views, sc = { scale: 1e-4, offset: -0.1 }, one = { nb: 3, isFloat: false, source: { bands: [sc, sc, { scale: null, offset: null }] } }, roles = ['NIR', 'Red', 'Green'];
      const drone = { nb: 4, isFloat: true, base: { isFloat: true }, composite: { base: { bands: 2 }, satellite: { bands: [sc, sc] } } }, r2 = ['NIR', 'Red', 'Green', 'SWIR2'];
      return { one: V.indexLines(one, roles, ['rgb', 'ndvi', 'ndwi']).map((l) => l.t + ' | ' + l.d + ' | ' + l.packed), drone: V.indexLines(drone, r2, ['ndvi', 'ndwi', 'nbr']).map((l) => l.t + ' | ' + l.d), rec: V.record(drone, r2, ['rgb', 'ndvi', 'nbr']).views, none: V.indexLines(one, roles, ['rgb']).length };
    });
    check(JSON.stringify(f1.one) === JSON.stringify(['NDVI: from reflectance | Scale 0.0001, offset -0.1, from the STAC item. | false', 'NDWI: bands on two scales | Only one of its bands states a scale and offset. Prefer a colour view. | true']) && JSON.stringify(f1.drone) === '["Indices: from the values in the file | "]' && f1.rec.ndvi === 'values in the file' && f1.rec.nbr === 'reflectance and values in the file' && f1.none === 0,
      'an image where only some bands state their scale names the index that mixes them: ' + f1.one.join('; ') + '; in an image with satellite bands added that index has its own warning (js/composite.js), and without index views there is no line');
    await close(p);

    /* ---------- 1. Landsat, whole numbers with scale and offset in the GeoTIFF ---------- */
    if (part(1)) {
      console.log('1. a Landsat image as the provider stores it (scale and offset in the GeoTIFF)');
      p = await coordinator();
      await useRaster(p, DIR + '/l9_packed.tif');
      const sc = await E(p, () => ({ sc: PV.views.bandScales(PV.state.R), roles: PV.state.roles, typable: PV.views.typable(PV.state.R, PV.state.roles), dtype: PV.state.R.dtype, nodata: PV.state.R.nodata }));
      check(sc.dtype === 'UInt16' && sc.nodata === 0 && sc.sc.slice(0, 6).every((x) => x && x.scale === 2.75e-5 && x.offset === -0.2 && x.source === 'the GeoTIFF metadata') && sc.sc[6].scale === 0.00341802 && sc.sc[6].offset === 149 && !sc.typable,
        'UInt16, NoData 0: scale 0.0000275 and offset -0.2 for the six reflective bands, 0.00341802 and 149 for the thermal band, read from the GeoTIFF; roles ' + sc.roles.join(', '));
      await step(p, 1); await sleep(200);
      check(!(await p.$('#idxVal')), 'the Bands step shows no control for scale and offset: the file states them');
      await usePoints(p, PTS);
      await useViews(p, ['rgb', 'ndvi', 'ndwi', 'nbr', 'thermal']);
      await step(p, 5); await W(p, 'PV.state.stretchState === "done" && !!PV.state.stretch'); await sleep(300);
      const st = await E(p, () => ({ view: PV.state.stretch.view, how: PV.state.stretch.how, key: PV.state.stretchKey }));
      const wantSt = L9.stretch, okSt = Object.keys(wantSt).every((k) => Math.abs(st.view[k][0] - wantSt[k][0]) < 1e-9 && Math.abs(st.view[k][1] - wantSt[k][1]) < 1e-9);
      check(okSt, 'the stretch of each index is the 2nd and 98th percentile of the reflectance index of the overview, as numpy computes it: NDVI ' + st.view.ndvi.map((x) => x.toFixed(4)).join(' to ') + ', NBR ' + st.view.nbr.map((x) => x.toFixed(4)).join(' to ') + ' (' + st.how + ')');
      const raw = L9.stretch_of_stored_integers.ndvi;
      console.log('         (from the stored integers, as 0.4.8 did, NDVI was ' + raw.map((x) => x.toFixed(4)).join(' to ') + ')');
      PAGE.images['l9_packed.tif'] = { stretch: st.view };
      let ck = await ledger(p);
      const li = line(ck, /Indices/);
      check(li === 'pass: Indices: from reflectance | Scale 0.0000275, offset -0.2, from the GeoTIFF metadata.', 'the checks: "' + li + '"');
      await everyPixel(p, 'l9_packed', 'l9_packed', ['ndvi', 'gndvi', 'ndwi', 'nbr'], 'Landsat');
      for (const k of ['ndvi', 'ndwi']) {
        const im = await E(p, IMAGE, k, b64of(DIR + '/expected_l9_packed_' + k + '.bin'), ND, NV);
        check(im.bad === 0 && im.noValue === im.nv && im.nv === L9.counts[k].novalue && im.nd === L9.counts[k].nodata, 'the ' + k.toUpperCase() + ' image of the whole raster: every one of ' + im.n + ' pixels has the colour of its expected value; ' + im.nv + ' without a value are black, ' + im.nd + ' NoData are the grey checker');
        if (k === 'ndvi') shaPacked = im.sha;
      }
      /* labelling: the heading, the line "At the point", the legend */
      await start(p, 'refl-01');
      await show(p, 'M_usgs');
      let h = await heading(p, 'ndvi'), at = await atPoint(p);
      check(h.text === '0.594' && h.title === 'From reflectance: scale 0.0000275, offset -0.2, from the GeoTIFF metadata.' && /NIR 0\.365/.test(at) && /Red 0\.093/.test(at) && !/stored values|file values/.test(h.text),
        'the pixel of DN 20545 and 10655: the heading of NDVI reads "' + h.text + '" with no remark (tooltip: "' + h.title + '"); ' + at);
      const th = await heading(p, 'thermal');
      check(/^\d{3}\.\d$/.test(th.text) && +th.text > 270 && +th.text < 330 && !th.title, 'the thermal view reads kelvin as before (' + th.text + '), not touched by any of this');
      await show(p, 'M_novalue');
      h = await heading(p, 'ndvi');
      const cen = await E(p, () => { const cv = document.querySelector('#rows canvas[data-v="ndvi"][data-j="0"]'), d = cv.getContext('2d').getImageData(Math.floor(cv.width / 2), Math.floor(cv.height / 2), 1, 1).data; return [d[0], d[1], d[2]]; });
      check(h.text === 'below zero, no value' && h.title === 'Black: a band is below 0 (very dark water or shadow), so the index has no value. It is not NoData.' && h.note === 'no value' && JSON.stringify(cen) === '[0,0,0]', 'red and NIR both below 0: the heading reads "' + h.text + '", the pixel is black, and the legend beside the range names the black: "' + h.note + '"');
      await shot(p, '1_no_value_1366');
      await p.setViewport({ width: 1920, height: 1080 }); await sleep(600); await show(p, 'M_novalue'); await shot(p, '1_no_value_1920');
      await p.setViewport({ width: 1366, height: 768 }); await sleep(600);
      await show(p, 'M_plus1'); h = await heading(p, 'ndvi'); at = await atPoint(p);
      const hp = h.text;
      await show(p, 'M_minus1'); h = await heading(p, 'ndvi'); const hb = await heading(p, 'nbr');
      check(hp === 'below zero, no value' && h.text === 'below zero, no value' && hb.text === '-1.00' && /Red -0\.00[0-9]/.test(at), 'red below 0: NDVI reads "' + hp + '", NIR below 0: the same, while NBR reads ' + hb.text + ' as before; the line "At the point" keeps the real reflectance (' + (/Red -0\.\d+/.exec(at) || [''])[0] + ')');
      await show(p, 'M_nodata_one_band'); h = await heading(p, 'ndvi');
      const ord = await E(p, 'PV.state.order.slice()');
      check(h.text === 'NoData' && !ord.includes('M_nodata'), 'DN 0 in NIR alone: NDVI reads NoData (decided on the stored value); the point where every band is 0 is left out as before');
      await show(p, 'D003'); h = await heading(p, 'ndvi');
      const thn = await heading(p, 'thermal');
      check(/^-?\d\.\d{3}$|^-?1\.00$/.test(h.text) && !thn.note, 'an ordinary point: NDVI ' + h.text + '; a view that is not an index never gets the legend of the black pixels');
      await shot(p, '1_point_1366');
      const hm = await E(p, () => (document.querySelector('#rows [data-help="view.ndvi"]') || { dataset: {} }).dataset.helpMore || ''), hw = await E(p, () => (document.querySelector('#rows [data-help="view.ndwi"]') || { dataset: {} }).dataset.helpMore || ''), below = await E(p, () => PV.help.BELOW_ZERO);
      check(hm === 'Black: a band is below 0 (very dark water or shadow), so the index has no value. It is not NoData.' && hw === below && /below 0, which counts as 0 here/.test(hw), 'the info button of NDVI adds the sentence of the legend: "' + hm + '"; that of NDWI says what a value below 0 does there');
      await p.click('#rows [data-help="view.ndvi"]'); await sleep(300); await shot(p, '1_help_1366'); await p.keyboard.press('Escape'); await sleep(150);
      /* what an AI interpreter gets: the same values, names and index image */
      const ai = await E(p, async () => {
        const v = PV._ai.view(), S = PV.state, q = S.byId.get('M_usgs'), T = PV.aiInterp._test, g = await PV.aiGrid.build({ R: v.R, q, views: v.views, mags: v.mags, chipPx: v.chipPx, roles: v.roles, stretch: v.stretch, isND: v.isND, units: v.units, size: 'standard' });
        const q2 = S.byId.get('M_novalue'), body = T.requestBody({ model: 'm', system: 's', protocol: 'p', effort: 'high', schema: {} }, '', PV.aiGrid.valuesText(v.roles, q.vals, v.isND, v.R), 100, PV.aiGrid.indexText(v.views, v.roles, q.vals, v.isND, v.R));
        return { sys: T.systemText(v), prot: T.protocolText(v), vals: PV.aiGrid.valuesText(v.roles, q.vals, v.isND, v.R), idx: PV.aiGrid.indexText(v.views, v.roles, q.vals, v.isND, v.R), idx2: PV.aiGrid.indexText(v.views, v.roles, q2.vals, v.isND, v.R),
          text: body.messages[0].content[0].text, sha: await PV.aiGrid.sha256b64(g.b64), b64: g.b64, w: g.w, hh: g.h };
      });
      check(!/raw band values/.test(ai.sys) && /Values at the point are the band values of the pixel under the crosshair, as the protocol describes them: reflectance where the image states its scale and offset, else the values stored in the file\./.test(ai.sys), 'the system prompt no longer says "raw band values"');
      check(/Values at the point: reflectance, the stored values with the scale and offset of the image applied; the thermal band is a temperature in the unit of the provider\./.test(ai.prot) && /Index views: made from reflectance\. Black in NDVI means no value: too dark to compute \(a band below 0: very dark water or shadow\)\. It is not NoData, and it is no reason by itself for a class or for Unclear\. In NDWI and NBR a negative value counts as 0, so very dark water or shadow can read 1 or -1; black there means no value \(both bands 0 or less\), not NoData\./.test(ai.prot),
        'the protocol says what the values are and what a black pixel in an index view is');
      const rng = (/NDVI: [^\n]*stretch ([^\n]*)\./.exec(ai.prot) || [])[1], rngT = (/Thermal: [^\n]*stretch ([^\n]*)\./.exec(ai.prot) || [])[1];
      check(rng === st.view.ndvi.map((x) => (Math.abs(x) >= 1 ? x.toFixed(2) : x.toFixed(3))).join(' to ') && /^\d{3}\.\d to \d{3}\.\d$/.test(rngT || ''), 'the protocol gives the ranges a person reads under the ramps: NDVI ' + rng + ', thermal ' + rngT + ' (kelvin)');
      check(/NIR 0\.36499/.test(ai.vals) && /Red 0\.0930/.test(ai.vals) && /Thermal \d{3}\.\d/.test(ai.vals) && !/20545|10655/.test(ai.vals) && ai.idx === 'NDVI 0.594, NDWI ' + ai.idx.split('NDWI ')[1] && /^NDVI below zero, no value; NDWI no value; NBR no value$/.test(ai.idx2),
        'the values of the request are reflectance and kelvin, not the stored integers: ' + ai.vals + '; index views: ' + ai.idx + '; where they have no value: ' + ai.idx2);
      check(ai.text === 'Values at the point: ' + ai.vals + '.\nIndex views at the point: ' + ai.idx + '.\nLabel the ground under the crosshair.', 'the text of a request: values, index views, the question');
      GRIDS = { M_usgs: ai };
      /* a few labels, the record and the project file */
      await show(p, 'M_usgs'); await p.keyboard.press('1'); await p.keyboard.press('h'); await p.keyboard.press('Enter'); await sleep(250);
      await show(p, 'D003'); await p.keyboard.press('3'); await p.keyboard.press('m'); await p.keyboard.press('Enter'); await sleep(250);
      await show(p, 'M_plus1'); await p.keyboard.press('2'); await p.keyboard.press('l'); await p.keyboard.press('Enter'); await sleep(250);
      LABELS = await E(p, 'PV._test.labelsCsv()'); RECORD = JSON.parse(await E(p, 'PV._test.recordJson()')); PROJECT = RECORD.project;
      GRIDS.q = await E(p, () => { const o = {}; for (const id of ['M_usgs', 'D003', 'M_plus1']) { const q = PV.state.byId.get(id); o[id] = { col: q.col, row: q.row }; } return o; });
      for (const id of ['D003', 'M_plus1']) GRIDS[id] = await E(p, async (id) => { const v = PV._ai.view(), q = PV.state.byId.get(id), g = await PV.aiGrid.build({ R: v.R, q, views: v.views, mags: v.mags, chipPx: v.chipPx, roles: v.roles, stretch: v.stretch, isND: v.isND, units: v.units, size: 'standard' }); return { sha: await PV.aiGrid.sha256b64(g.b64), b64: g.b64, vals: PV.aiGrid.valuesText(v.roles, q.vals, v.isND, v.R), idx: PV.aiGrid.indexText(v.views, v.roles, q.vals, v.isND, v.R) }; }, id);
      const iv = PROJECT.index_values;
      check(!!iv && iv.key === '1:0.0000275,-0.2;2:0.0000275,-0.2;3:0.0000275,-0.2;5:0.0000275,-0.2', 'the record says how the index values were made; the key of the stretch names the bands of the index views (Green, Red, NIR, SWIR2): "' + (iv && iv.key) + '"');
      const red = iv.bands.find((b) => b.role === 'Red'), tb = iv.bands.find((b) => b.role === 'Thermal');
      check(iv.summary === 'from reflectance (scale 0.0000275, offset -0.2, from the GeoTIFF metadata)' && red.scale === 2.75e-5 && red.offset === -0.2 && red.source === 'the GeoTIFF metadata' && red.band === 3 && tb.scale === 0.00341802 && iv.nodata === 0 && /in NDVI, NDRE and GNDVI a pixel with a negative reflectance in either band has no value; in NDWI and NBR a negative reflectance counts as 0/.test(iv.negative_reflectance) && !iv.water && /before scale and offset/.test(iv.nodata_rule) && iv.views.ndvi === 'reflectance' && !iv.typed && !iv.earlier,
        'with the numbers per band and their source, NoData, the rule for negative values and the formula: "' + iv.summary + '"');
      check(PROJECT.stretch.index && Math.abs(PROJECT.stretch.index.ndvi[0] - st.view.ndvi[0]) < 1e-12 && JSON.stringify(PROJECT.stretch.view) === '{}' && Array.isArray(PROJECT.stretch.band),
        'the index stretch is kept under "index" and "view" is left empty, so a copy of the app from before this version cannot draw the new numbers with the old formula');
      fs.writeFileSync(DIR + '/refl_labels_A.csv', LABELS); fs.writeFileSync(DIR + '/refl_record_A.json', JSON.stringify(RECORD, null, 2));
      /* the project file as the Session step saves it */
      await E(p, 'PV.go("setup")'); await sleep(400); await step(p, 5); await sleep(300);
      await p.click('#psave'); const pf = await downloaded(/^points_reflectance_project\.json$/);
      const PF = pf ? JSON.parse(fs.readFileSync(DL + '/' + pf, 'utf8')) : null;
      check(!!PF && PF.index_values && PF.index_values.summary === iv.summary && PF.stretch.index && !Object.keys(PF.stretch.view).length, 'Save project file writes the same block: ' + pf);
      if (PF) fs.writeFileSync(DIR + '/project_new.json', JSON.stringify(Object.assign({}, PF, { made_by: Object.assign({}, PF.made_by, { browser: 'f0f0f0f0f0f0f0f0' }) }), null, 2));   // as an interpreter gets it
      await close(p);
    }

    /* ---------- 2. Sentinel-2 with and without the offset ---------- */
    if (part(2)) {
      console.log('2. Sentinel-2 as the provider stores it, with and without the offset');
      for (const [file, stem, words] of [['s2_offset.tif', 's2_offset', 'Scale 0.0001, offset -0.1, from the GeoTIFF metadata.'], ['s2_no_offset.tif', 's2_no_offset', 'Scale 0.0001, offset 0, from the GeoTIFF metadata.']]) {
        p = await coordinator();
        await useRaster(p, DIR + '/' + file);
        await useViews(p, ['rgb', 'ndvi', 'ndre', 'gndvi', 'ndwi', 'nbr']);
        await E(p, 'PV._test.computeStretch()'); await W(p, 'PV.state.stretchState === "done" && !!PV.state.stretch'); await sleep(200);
        const s2 = await E(p, () => ({ view: PV.state.stretch.view, ck: PV._ai.blockers().length, line: [...document.querySelectorAll('#checkList .ck')].map((c) => c.className.replace('ck ', '') + ': ' + c.querySelector('b').textContent + ' | ' + ((c.querySelector('.d') || {}).textContent || '')).find((x) => /Indices/.test(x)) }));
        const want = EXP.images[file].stretch;
        check(s2.line === 'pass: Indices: from reflectance | ' + words && INDEX.every((k) => Math.abs(s2.view[k][0] - want[k][0]) < 1e-9 && Math.abs(s2.view[k][1] - want[k][1]) < 1e-9), file + ': "' + s2.line + '"; the five stretches as numpy computes them (NDVI ' + s2.view.ndvi.map((x) => x.toFixed(4)).join(' to ') + ')');
        PAGE.images[file] = { stretch: s2.view };
        await everyPixel(p, stem, stem, INDEX, file);
        const im = await E(p, IMAGE, 'ndvi', b64of(DIR + '/expected_' + stem + '_ndvi.bin'), ND, NV);
        check(im.bad === 0 && im.nv === EXP.images[file].counts.ndvi.novalue && im.nd === EXP.images[file].counts.ndvi.nodata, file + ': the NDVI image has the colour of the expected value at every one of ' + im.n + ' pixels (' + im.nv + ' black, ' + im.nd + ' NoData)');
        await close(p);
      }
    }

    /* ---------- 3. whole numbers without scale and offset ---------- */
    if (part(3)) {
      console.log('3. whole numbers without scale and offset: the values in the file, and the two numbers the coordinator may type');
      p = await coordinator();
      await useRaster(p, DIR + '/l9_plain.tif');
      await step(p, 1); await sleep(300);
      const q0 = await E(p, () => ({ box: (document.getElementById('idxVal') || {}).innerText || '', inputs: document.querySelectorAll('#idxVal input').length, help: !!document.querySelector('#idxVal [data-help="bands.values"]'), pri: document.querySelectorAll('#stepBody .btn.pri').length }));
      check(/^This file states no scale and offset: index views use its values as they are\.\s*Type them/.test(q0.box) && q0.inputs === 0 && q0.help, 'the Bands step: one quiet line, no fields yet: "' + q0.box.replace(/\s+/g, ' ').replace(/ i$/, '') + '", with an info button');
      await E(p, () => document.getElementById('idxVal').scrollIntoView({ block: 'center' })); await sleep(200);
      await shot(p, '3_bands_quiet_1366');
      await usePoints(p, PTS3);
      await useViews(p, ['rgb', 'ndvi', 'ndwi', 'nbr', 'thermal']);
      await step(p, 5); await W(p, 'PV.state.stretchState === "done" && !!PV.state.stretch'); await sleep(300);
      let ck = await ledger(p), li = line(ck, /Indices/);
      check(li === 'warn: Indices: from the values in the file | The image states no scale and offset. If they are reflectance packed as whole numbers (a satellite product), type its scale and offset in step 2.', 'the checks, in yellow: "' + li + '"');
      const stRaw = await E(p, 'PV.state.stretch.view.ndvi'), raw = L9.stretch_of_stored_integers.ndvi;
      check(Math.abs(stRaw[0] - raw[0]) < 1e-9 && Math.abs(stRaw[1] - raw[1]) < 1e-9, 'the NDVI stretch is that of the stored integers: ' + stRaw.map((x) => x.toFixed(4)).join(' to '));
      /* aerial photos of Find imagery (8 bit, no reflectance to be had): nothing is missing, so a tick */
      const photo = await E(p, () => { const R = PV.state.R, was = R.source, src = PV.stac.source('naip'); R.source = { kind: 'stac', api: src.api, collection: src.collection, bands: R.names.map(() => ({ scale: null })) }; document.querySelector('[data-step="5"]').click(); const l = [...document.querySelectorAll('#checkList .ck')].map((c) => c.className.replace('ck ', '') + ': ' + c.innerText.replace(/\s+/g, ' ')).filter((x) => /Indices/.test(x)); if (was === undefined) delete R.source; else R.source = was; document.querySelector('[data-step="5"]').click(); return l; });
      check(photo.length === 1 && /^pass: .*Indices: from the values in the file Aerial photos hold brightness, not reflectance\.$/.test(photo[0]), 'aerial photos: a tick, because no scale is missing: "' + photo.join(' ; ') + '"');
      await start(p, 'refl-02');
      await show(p, 'M_usgs');
      let h = await heading(p, 'ndvi');
      check(h.text === '0.317 (file values)' && /^Made from the values in the file/.test(h.title), 'the heading says so in two words: "' + h.text + '" (tooltip: "' + h.title + '")');
      await show(p, 'M_novalue');
      const nv3 = await E(p, () => ({ notes: document.querySelectorAll('#rows .noval').length, text: document.querySelector('[data-val="ndvi"]').innerText.replace(/\s+/g, ' ').trim() }));
      check(nv3.notes === 0 && /^0\.\d{3} \(file values\)$/.test(nv3.text), 'from the values in the file there is no negative reflectance: no black pixel and no line about it, also where the scaled image has them (' + nv3.text + ')');
      await show(p, 'M_usgs');
      await shot(p, '3_file_values_1366');
      const hb = await E(p, () => (document.querySelector('#rows [data-help="view.ndvi"]') || { dataset: {} }).dataset.helpMore || '');
      check(hb === 'In this image the index is made from the values in the file, which states no scale and offset, so these thresholds may not fit.', 'the info button of NDVI adds: "' + hb + '"');
      /* back to the Bands step: type the two numbers */
      await E(p, 'PV.go("setup")'); await sleep(400); await step(p, 1); await sleep(300);
      await p.click('#idxSet'); await sleep(300);
      check((await E(p, 'document.querySelectorAll("#idxVal input").length')) === 2 && (await E(p, 'document.activeElement && document.activeElement.id')) === 'idxScale', '"Type them" opens two fields, the first has the focus');
      await p.type('#idxScale', 'abc'); await p.keyboard.press('Tab'); await sleep(250);
      check(/^Type two numbers/.test(await E(p, 'document.getElementById("idxErr").textContent')) && (await E(p, 'PV.state.typed')) === null, 'a text that is not a number is refused with one short line');
      await p.$eval('#idxScale', (e) => { e.value = ''; }); await p.type('#idxScale', '0,0000275'); await p.keyboard.press('Tab'); await sleep(300);
      const foc = await E(p, 'document.activeElement && document.activeElement.id');
      await p.keyboard.type('-0.2'); await p.keyboard.press('Tab'); await sleep(400);
      check(foc === 'idxOffset' && !(await E(p, 'document.getElementById("idxErr").textContent')), 'Tab goes from the scale to the offset, and the message is gone');
      const ty = await E(p, () => ({ typed: PV.state.typed, sc: PV.views.bandScales(PV.state.R), clear: !!document.getElementById('idxClear'), val: [document.getElementById('idxScale').value, document.getElementById('idxOffset').value] }));
      check(ty.typed && ty.typed.scale === 2.75e-5 && ty.typed.offset === -0.2 && ty.sc.slice(0, 6).every((x) => x && x.source === 'typed by the coordinator' && x.scale === 2.75e-5) && ty.sc[6] === null && ty.clear,
        'typed 0,0000275 and -0.2 (a decimal comma is read): the six reflective bands take them, the thermal band keeps its own values; "Use the values in the file" takes them back');
      await shot(p, '3_bands_typed_1366');
      await p.setViewport({ width: 1920, height: 1080 }); await sleep(500); await shot(p, '3_bands_typed_1920'); await p.setViewport({ width: 1366, height: 768 }); await sleep(400);
      await step(p, 5); await W(p, 'PV.state.stretchState === "done" && PV.state.stretch && PV.state.stretchKey.endsWith("0.0000275,-0.2")', 60000); await sleep(300);
      ck = await ledger(p); li = line(ck, /Indices/);
      const st3 = await E(p, 'PV.state.stretch.view');
      check(li === 'pass: Indices: from reflectance | Scale 0.0000275, offset -0.2, typed by the coordinator.' && Object.keys(L9.stretch).every((k) => Math.abs(st3[k][0] - L9.stretch[k][0]) < 1e-9 && Math.abs(st3[k][1] - L9.stretch[k][1]) < 1e-9),
        'the stretch is computed again from reflectance, and the checks say: "' + li + '"');
      PAGE.images['l9_plain.tif'] = { stretch: st3 };
      await everyPixel(p, 'l9_plain', 'l9_plain', ['ndvi', 'gndvi', 'ndwi', 'nbr'], 'with the typed numbers,');
      const im3 = await E(p, IMAGE, 'ndvi', null);
      check(!shaPacked || im3.sha === shaPacked, 'the NDVI image is the one of the file that states the same numbers itself' + (shaPacked ? ' (same checksum of its pixels)' : ' (part 1 was not run)'));
      /* the project file carries them; an interpreter gets them without typing */
      await p.click('#psave'); const pf = await downloaded(/^points_plain_project\.json$/);
      const PF = pf ? JSON.parse(fs.readFileSync(DL + '/' + pf, 'utf8')) : null;
      check(!!PF && PF.index_values.typed && PF.index_values.typed.scale === 2.75e-5 && PF.index_values.typed.offset === -0.2 && PF.index_values.summary === 'from reflectance (scale 0.0000275, offset -0.2, typed by the coordinator)' && PF.index_values.bands.find((b) => b.role === 'Thermal').source === 'none: the value in the file',
        'the project file keeps the typed numbers: "' + (PF && PF.index_values.summary) + '"');
      /* the offset typed as the metadata of a product writes it, as a stored number: no pixel has an index value, and the checks say why */
      const typeOffset = async (v) => { await step(p, 1); await sleep(200); await p.$eval('#idxOffset', (e) => { e.value = ''; }); await p.type('#idxOffset', v); await p.keyboard.press('Tab'); await step(p, 5); await W(p, 'PV.state.stretchState === "done" && PV.state.stretch && PV.state.stretchKey.endsWith(",' + v + '")', 60000); await sleep(300); };
      await typeOffset('-1000'); ck = await ledger(p); const wrongLi = ck.filter((x) => /Indices|Indi[a-z]+:|no pixel/.test(x)); await shot(p, '3_offset_1000_1366');
      check(wrongLi.length === 1 && wrongLi[0] === 'warn: Indices: no pixel has a value | With this scale and offset both bands are 0 or less everywhere. The offset is in reflectance, for example -0.1, not -1000. Change it in step 2.', 'an offset of -1000: one yellow line instead of the tick: "' + wrongLi.join(' ; ') + '"');
      await typeOffset('-0.2'); li = line(await ledger(p), /Indices/);
      check(/^pass: Indices: from reflectance/.test(li) && !(await E(p, 'PV.state.stretch.no_index_value')) && Math.abs((await E(p, 'PV.state.stretch.view.ndvi'))[0] - L9.stretch.ndvi[0]) < 1e-9, 'with -0.2 again the tick and the stretch are back');
      /* a reload in the middle of the setup: the typed numbers come back with it */
      await step(p, 1); await sleep(700);
      await p.reload({ timeout: 120000 }); await W(p, '!!document.querySelector("#setupCard [data-setup-go]")', 30000);
      await p.click('#setupCard [data-setup-go]'); await W(p, 'document.querySelector("#s-setup.on")'); await sleep(400);
      if (!(await p.$('#rfile'))) await step(p, 0);
      await useRaster(p, DIR + '/l9_plain.tif'); await sleep(300);
      const back = await E(p, () => ({ typed: PV.state.typed, sc: PV.views.bandScales(PV.state.R)[2], up: PV.state.idxUp, st: PV.state.stretch && PV.state.stretch.view.ndvi }));
      check(back.typed && back.typed.scale === 2.75e-5 && back.typed.offset === -0.2 && back.sc && back.sc.source === 'typed by the coordinator' && !back.up && back.st && Math.abs(back.st[0] - L9.stretch.ndvi[0]) < 1e-9,
        'after a reload "Continue setup" and the same file bring the typed numbers back, with the stretch made from them');
      await close(p);
      if (PF) {
        /* the coordinator opens his own project file again, takes a wrong file first, then the right one */
        p = await open('index.html');
        await (await p.$('#projFile')).uploadFile(DL + '/' + pf); await W(p, 'document.getElementById("s-setup").classList.contains("on")'); await sleep(300);
        await useRaster(p, DIR + '/s2_offset.tif'); if (!(await p.$('#rfile'))) await step(p, 0);
        const wrong = await E(p, () => ({ role: PV.state.role, typed: PV.state.typed }));
        await useRaster(p, DIR + '/l9_plain.tif'); await sleep(300);
        const own = await E(p, () => ({ typed: PV.state.typed, up: PV.state.idxUp, st: PV.state.stretch && PV.state.stretch.view.ndvi, sc: PV.views.bandScales(PV.state.R)[2] }));
        check(wrong.role === 'coord' && wrong.typed === null && own.typed && own.typed.offset === -0.2 && own.sc && !own.up && own.st && Math.abs(own.st[0] - L9.stretch.ndvi[0]) < 1e-9,
          'the coordinator opens the project file again: numbers typed for one file never go to another (a wrong file first), and they are back with the right one');
        await close(p);
        fs.writeFileSync(DIR + '/project_typed.json', JSON.stringify(Object.assign({}, PF, { made_by: Object.assign({}, PF.made_by, { browser: 'f0f0f0f0f0f0f0f0' }) }), null, 2));
        p = await open('index.html');
        await (await p.$('#projFile')).uploadFile(DIR + '/project_typed.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")'); await sleep(300);
        await useRaster(p, DIR + '/l9_plain.tif');
        const it = await E(p, () => ({ role: PV.state.role, typed: PV.state.typed, up: PV.state.idxUp, sc: PV.views.bandScales(PV.state.R)[2], st: PV.state.stretch && PV.state.stretch.view.ndvi, box: !!document.getElementById('idxVal') }));
        ck = await ledger(p);
        check(it.role === 'interp' && it.typed && it.typed.scale === 2.75e-5 && it.sc && it.sc.source === 'typed by the coordinator' && !it.up && Math.abs(it.st[0] - L9.stretch.ndvi[0]) < 1e-9 && /^pass: Indices: from reflectance \| Scale 0\.0000275, offset -0\.2, typed by the coordinator\.$/.test(line(ck, /Indices/)) && !line(ck, /now come from|differ from the project/),
          'an interpreter who opens that project file and the same image gets the same numbers and the stretch of the project, with nothing to type and no remark');
        await close(p);
      }
    }

    /* ---------- 4. a drone image in reflectance: nothing changes ---------- */
    if (part(4)) {
      const file = EXP.drone ? DIR + '/' + EXP.drone : DEMO + '/sentinel2_l2a_lesvos_demo.tif';
      console.log('4. an image in reflectance, floating point, no scale and offset (' + (EXP.drone ? 'a window of 600 x 600 pixels of the drone image of PV_DRONE' : 'PV_DRONE is not set: the Sentinel-2 demo image') + ')');
      p = await coordinator();
      await useRaster(p, file);
      await step(p, 1); await sleep(200);
      const d0 = await E(p, () => ({ sc: PV.views.bandScales(PV.state.R).filter(Boolean).length, roles: PV.state.roles, dtype: PV.state.R.dtype, box: !!document.getElementById('idxVal'), key: PV.views.valuesKey(PV.state.R, PV.state.roles) }));
      check(d0.dtype === 'Float32' && d0.sc === 0 && !d0.box && d0.key === '', 'Float32, no scale and offset: every band is read as it is, and the Bands step offers nothing to type; roles ' + d0.roles.join(', '));
      const ks = INDEX.filter((k) => ({ ndvi: ['NIR', 'Red'], ndre: ['NIR', 'RedEdge'], gndvi: ['NIR', 'Green'], ndwi: ['Green', 'NIR'], nbr: ['NIR', 'SWIR2'] }[k].every((r) => d0.roles.includes(r))));
      await useViews(p, ['rgb'].concat(ks));
      await E(p, 'PV._test.computeStretch()'); await W(p, 'PV.state.stretchState === "done" && !!PV.state.stretch'); await sleep(200);
      const ck = await ledger(p), li = line(ck, /Indices/);
      check(li === 'pass: Indices: from the values in the file | ', 'the checks, as a tick: "' + li.replace(/ \| $/, '') + '"');
      /* the empty border of an image that declares no NoData: zeros in every band stay the grey checker and read NoData, as in
         0.4.8; a pixel with 0 in the two bands of the index alone has no value (black) */
      const eb = await E(p, () => {
        const S = PV.state, V = PV.views.byKey('ndvi'), nb = S.roles.length, at = (r) => S.roles.indexOf(r), no = () => false, R0 = { nb, isFloat: true };
        const px = [Array(nb).fill(0), Array(nb).fill(0.2), Array(nb).fill(0.2), Array(nb).fill(0.2)]; for (const r of ['Red', 'NIR']) px[1][at(r)] = 0;
        const draw = (R, roles, v) => { const n = roles.length, chip = { n: 2, data: Array.from({ length: n }, (_, b) => Float32Array.from(v, (x) => x[b])) }, cv = document.createElement('canvas'), d = PV.views.render(cv, chip, V, roles, S.stretch, no, R), q = cv.getContext('2d').getImageData(0, 0, 2, 2).data; return { none: d.noValue, c: [q[0], q[4]], t: [0, 1].map((i) => PV.views.valueText(V, v[i], roles, no, R)) }; };
        /* the same image with satellite bands added: only the bands of the image itself tell whether it is empty there */
        const c = { nb: nb + 1, isFloat: true, composite: { base: { bands: nb }, satellite: { bands: [{ scale: null }] } }, base: R0 };
        return [draw(R0, S.roles, px), draw(c, S.roles.concat('SWIR1'), px.map((x) => x.concat(0.3)))];
      });
      check(eb.every((x) => x.none === 1 && x.c.join() === '120,0' && x.t.join() === 'NoData,no value'), 'zeros in every band (an empty border without declared NoData) stay the grey checker and read NoData as in 0.4.8; 0 in Red and NIR alone is black, "no value"; the same with satellite bands added: ' + JSON.stringify(eb));
      for (const k of ks) {
        const o = await E(p, OLD, k);
        check(o.stretchSame && o.diff === 0, k.toUpperCase() + ': the stretch (' + o.stretch.map((x) => x.toFixed(4)).join(' to ') + ') and all ' + o.bytes + ' bytes of the image of ' + o.pixels + ' pixels are those of version 0.4.8 (' + o.negative + ' pixels with a negative band, ' + o.noValue + ' without a value, ' + o.checker + ' NoData)');
      }
      await close(p);
    }

    /* ---------- 5. a project file of 0.4.8 ---------- */
    if (part(5) && PROJECT) {
      console.log('5. a project file of 0.4.8 (index stretch from the stored integers) opened now');
      const raw = L9.stretch_of_stored_integers.ndvi;
      const old = (seed) => { const o = JSON.parse(JSON.stringify(PROJECT)); delete o.index_values; o.version = '0.4.8'; o.seed = seed; o.stretch = { band: o.stretch.band, view: { ndvi: raw, ndwi: [-0.25, 0.01], nbr: [-0.02, 0.23] }, lo: o.stretch.lo, hi: o.stretch.hi, how: 'from overview 1/2 (134 × 134 px), 17,855 pixels' }; o.for_role = 'interpreter'; o.made_by = { role: 'coordinator', browser: 'f0f0f0f0f0f0f0f0' }; return o; };
      for (const [name, seed, labels] of [['project_048_other_seed.json', PROJECT.seed + 1, false], ['project_048.json', PROJECT.seed, true]]) {
        fs.writeFileSync(DIR + '/' + name, JSON.stringify(old(seed), null, 2));
        p = await open('index.html');
        await (await p.$('#projFile')).uploadFile(DIR + '/' + name); await W(p, 'document.getElementById("s-setup").classList.contains("on")'); await sleep(300);
        await useRaster(p, DIR + '/l9_packed.tif');
        await W(p, 'PV.state.stretchState === "done" && !!PV.state.stretch', 60000); await sleep(500);
        const u = await E(p, () => ({ up: PV.state.idxUp && { kind: PV.state.idxUp.kind, from: PV.state.idxUp.from, labels: PV.state.idxUp.labels }, view: PV.state.stretch.view, band: PV.state.stretch.band, how: PV.state.stretch.how, role: PV.state.role }));
        const ck = await ledger(p), li = line(ck, /now come from reflectance/);
        check(u.role === 'interp' && u.up && u.up.kind === 'earlier' && u.up.from === '0.4.8' && Math.abs(u.view.ndvi[0] - L9.stretch.ndvi[0]) < 1e-9 && Math.abs(u.view.ndvi[1] - L9.stretch.ndvi[1]) < 1e-9 && JSON.stringify(u.band) === JSON.stringify(PROJECT.stretch.band),
          name + ': the index stretch is computed again from reflectance (NDVI ' + raw.map((x) => x.toFixed(3)).join(' to ') + ' becomes ' + u.view.ndvi.map((x) => x.toFixed(3)).join(' to ') + '), the band stretch stays the project\'s');
        check(li === (labels ? 'warn' : 'pass') + ': Index views now come from reflectance | Saved by version 0.4.8, which made them from the stored values. Their stretch was computed again.' + (labels ? ' Labels made before saw the earlier colours.' : ''),
          (labels ? 'labels of this project exist in this browser, so the line is yellow' : 'no labels yet: one quiet line') + ': "' + li + '"');
        check(/^pass: Indices: from reflectance/.test(line(ck, /^\w+: Indices/)) && !line(ck, /Stretch not computed yet/), 'and the index views are made as for a new project; the stretch is ready, nothing waits');
        if (labels) {
          await E(p, () => [...document.querySelectorAll('#checkList .ck')].find((c) => /now come from/.test(c.innerText)).scrollIntoView({ block: 'center' })); await sleep(200);
          await shot(p, '5_old_project_1366');
          await usePoints(p, PTS); await step(p, 5); await sleep(300);
          for (let k = 0; k < 3 && await E(p, 'PV.state.interp') !== 'refl-01'; k++) { await p.$eval('#iid', (e) => { e.value = ''; }); await p.type('#iid', 'refl-01'); await sleep(250); }
          await W(p, '!document.getElementById("startBtn").disabled', 60000);
          await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .chip:not(.ref) .ld")', 60000); await sleep(500);
          await show(p, 'M_usgs');
          const h = await heading(p, 'ndvi'), nl = await E(p, 'Object.keys(PV.state.labels).length'), rec = JSON.parse(await E(p, 'PV._test.recordJson()'));
          check(h.text === '0.594' && nl === 3 && rec.project.index_values.earlier && rec.project.index_values.earlier.version === '0.4.8' && rec.project.index_values.earlier.labels_before === true && rec.project.stretch.index,
            'labelling goes on with the ' + nl + ' labels made before; NDVI reads ' + h.text + '; the record says that the project came from 0.4.8 and that labels existed');
        }
        await close(p);
      }
      /* the same project file with an image in floating point: nothing to compute again */
      p = await coordinator();
      await useRaster(p, DEMO + '/landsat9_c2l2_lesvos_demo.tif');
      const fl = await E(p, () => ({ key: PV.views.valuesKey(PV.state.R, PV.state.roles), up: PV.state.idxUp }));
      check(fl.key === '' && !fl.up, 'an image in floating point has no scale to speak of: a project of 0.4.8 on it keeps its stretch (the key of the stretch has no numbers)');
      await close(p);
    }

    /* ---------- 6. Sentinel-2 of Planetary Computer (mocked) ---------- */
    if (part(6)) {
      console.log('6. Sentinel-2 of Planetary Computer: scale and offset from the product metadata of the scene (catalogue and files answered by the test)');
      p = await coordinator();
      const unit = await E(p, async (I) => {
        const src = PV.stac.source('s2pc'), sel = src.bands.filter((b) => ['Red', 'NIR', 'SWIR2'].includes(b.name)), out = {};
        for (const k of Object.keys(I)) { const v = await PV.stac.bandValues(src, I[k], sel); out[k] = { b: v.bands[0], n: v.bands.length, same: v.bands.every((x) => x.scale === v.bands[0].scale && x.offset === v.bands[0].offset && x.source === v.bands[0].source), info: v.info }; }
        /* other sources: raster:bands of the item; the mark of Earth Search for values that already have the offset removed */
        const ls = PV.stac.source('landsat'), lf = { properties: {}, assets: { red: { 'raster:bands': [{ scale: 2.75e-5, offset: -0.2, nodata: 0 }] }, lwir11: { 'raster:bands': [{ scale: 0.00341802, offset: 149, nodata: 0 }] } } };
        out.landsat = (await PV.stac.bandValues(ls, lf, [{ asset: 'red' }, { asset: 'lwir11' }])).bands;
        const es = PV.stac.source('s2'), ef = (flag) => ({ properties: flag ? { 'earthsearch:boa_offset_applied': true } : {}, assets: { red: { 'raster:bands': [{ scale: 0.0001, offset: -0.1, nodata: 0 }] } } });
        out.es = (await PV.stac.bandValues(es, ef(false), [{ asset: 'red' }])).bands[0]; out.esOld = await PV.stac.bandValues(es, ef(true), [{ asset: 'red' }]);
        return out;
      }, PCI);
      check(unit.A.b.scale === 0.0001 && unit.A.b.offset === -0.1 && unit.A.b.nodata === 0 && unit.A.b.source === 'product metadata' && unit.A.same && unit.A.info.offset_list === true && unit.A.info.processing_baseline === '05.11' && /MTD_MSIL2A\.xml$/.test(unit.A.info.metadata_file) && !/sig=/.test(unit.A.info.metadata_file),
        'baseline 05.11: BOA_ADD_OFFSET -1000 and quantification 10000 read from MTD_MSIL2A.xml give scale 0.0001, offset -0.1, NoData 0 (the address is kept without its token)');
      check(unit.B.b.scale === 0.0001 && unit.B.b.offset === 0 && unit.B.b.source === 'product metadata' && unit.B.info.offset_list === false && unit.B.info.processing_baseline === '03.00', 'baseline 03.00: no offset list in the metadata, so offset 0');
      check(unit.E.b.offset === -0.1 && unit.E.b.source === 'product metadata', 'a scene of 2019 processed again with baseline 05.00: the metadata has the offset, so -0.1 (the date of the scene alone would have said 0)');
      check(unit.C.b.scale === 0.0001 && unit.C.b.offset === -0.1 && unit.C.b.nodata === 0 && unit.C.b.source === 'processing baseline' && unit.C.info.fallback === true, 'the metadata cannot be read, baseline 05.11: the fallback gives -0.1 and says that it is a fallback');
      check(unit.D.b.scale === null && unit.D.b.source === null && unit.D.b.nodata === 0 && /baseline 04\.00 before 25 January 2022/.test(unit.D.info.note), 'the metadata cannot be read, baseline 04.00, January 2022: not known, the page does not guess ("' + unit.D.info.note + '")');
      check(unit.landsat[0].scale === 2.75e-5 && unit.landsat[0].offset === -0.2 && unit.landsat[0].source === 'STAC item' && unit.landsat[1].scale === 0.00341802 && unit.landsat[1].offset === 149 && unit.es.offset === -0.1 && unit.es.source === 'STAC item',
        'Landsat and Sentinel-2 of Earth Search: the numbers of raster:bands, as before');
      check(unit.esOld.bands[0].scale === 0.0001 && unit.esOld.bands[0].offset === 0 && /already removed the offset/.test(unit.esOld.info.note), 'an item of Earth Search marked boa_offset_applied: the offset is not applied a second time');
      /* through the panel: scene A */
      await usePoints(p, PTS2, false); await step(p, 0);
      await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacPanel")'); await sleep(300);
      await p.select('#stacSrc', 's2pc'); await sleep(200);
      await E(p, () => { const f = document.getElementById('stacFrom'), t = document.getElementById('stacTo'); f.value = '2021-01-01'; f.dispatchEvent(new Event('change', { bubbles: true })); t.value = '2025-12-31'; t.dispatchEvent(new Event('change', { bubbles: true })); });
      await p.select('#stacCloud', '100'); await sleep(100);
      const useScene = async (idStart) => {
        await p.click('#stacFind'); await W(p, '!PV.stacState.busy'); await sleep(200);
        await p.click('.scard[title^="' + idStart + '"]'); await sleep(250);
        await p.click('#stacUse'); await W(p, '!PV.stacState.busy && PV.state.R && PV.state.R.virtual', 300000); await sleep(400);
      };
      mock.log = [];
      await useScene('S2A_MSIL2A_20251010');
      const a = await E(p, () => { const R = PV.state.R, s = R.source; return { nodata: R.nodata, W: R.W, H: R.H, origin: R.origin, bands: s.bands.map((b) => [b.name, b.scale, b.offset, b.nodata, b.scale_source]), pb: s.processing_baseline, values: s.values, roles: PV.state.roles, json: JSON.stringify(s) }; });
      check(a.bands.length === 10 && a.bands.every((b) => b[1] === 0.0001 && b[2] === -0.1 && b[3] === 0 && b[4] === 'product metadata') && a.pb === '05.11' && a.values.values_from === 'product metadata' && a.nodata === 0 && !/sig=|st=mock/.test(a.json),
        '"Use this image" on the scene of 10 Oct 2025: the source record holds scale 0.0001, offset -0.1, NoData 0 and "product metadata" for each of the 10 bands, and the baseline 05.11; the raster has NoData 0 although its files declare none; no token is kept');
      check(mock.log.filter((x) => /MTD_MSIL2A\.xml$/.test(x)).length === 1 && mock.log.some((x) => /^GET .*\/A\/MTD_MSIL2A\.xml$/.test(x)) && mock.tokens >= 1, 'one more request per scene: its metadata file, read once, with the token of the band files');
      await useViews(p, ['rgb', 'ndvi', 'nbr']);
      await E(p, 'PV._test.computeStretch()'); await W(p, 'PV.state.stretchState === "done" && !!PV.state.stretch'); await sleep(300);
      let ck = await ledger(p), li = line(ck, /Indices/);
      check(li === 'pass: Indices: from reflectance | Scale 0.0001, offset -0.1, from the product metadata.', 'the checks: "' + li + '"');
      /* the scene against the expected values of the same pixels (the grid of the scene inside the window of the files) */
      const cmp = async (stem) => {
        const b64 = await E(p, DUMP, 'ndvi', ND, NV), buf = Buffer.from(b64, 'base64'), got = new Float64Array(buf.buffer, buf.byteOffset, buf.byteLength / 8), want = f64(DIR + '/expected_' + stem + '_ndvi.bin');
        const g = await E(p, () => ({ W: PV.state.R.W, H: PV.state.R.H, o: PV.state.R.origin })), dc = Math.round((g.o[0] - S2.origin[0]) / 10), dr = Math.round((S2.origin[1] - g.o[1]) / 10);
        let diff = 0, mask = 0, cnt = 0;
        for (let r = 0; r < g.H; r++) for (let c = 0; c < g.W; c++) {
          const w = want[(r + dr) * S2.width + (c + dc)], v = got[r * g.W + c]; cnt++;
          if (w === ND || w === NV || v === ND || v === NV) { if (w !== v) mask++; } else diff = Math.max(diff, Math.abs(w - v));
        }
        return { diff, mask, cnt, buf, g };
      };
      let c6 = await cmp('s2_offset');
      check(c6.cnt === 90000 && !c6.mask && c6.diff < 1e-9, 'NDVI of the ' + c6.cnt + ' pixels of the scene equals (DN - 1000) / 10000 computed by numpy from its files (largest difference ' + c6.diff.toExponential(1) + '); DN 0 is NoData');
      const live = await E(p, IMAGE, 'ndvi', null), liveSt = await E(p, 'PV.state.stretch');
      /* its project file, for the old project below */
      await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5); await sleep(300);
      await p.click('#psave'); const pcf = await downloaded(/^points_s2_.*project\.json$/), pcPr = pcf ? JSON.parse(fs.readFileSync(DL + '/' + pcf, 'utf8')) : null;
      check(!!pcPr && pcPr.index_values.summary === 'from reflectance (scale 0.0001, offset -0.1, from the product metadata); the provider\'s water mask could not be read' && pcPr.raster.source.water_mask.sha256 === null && pcPr.raster.source.item === PCI.A.id && pcPr.raster.source.processing_baseline === '05.11' && pcPr.raster.source.bands.every((b) => b.scale_source === 'product metadata' && b.nodata === 0) && !/sig=|st=mock/.test(JSON.stringify(pcPr)),
        'its project file names the item, the processing baseline, and scale, offset, NoData and their source per band, and holds no token: "' + (pcPr && pcPr.index_values.summary) + '"');
      fs.writeFileSync(DIR + '/page_copy_ndvi.bin', c6.buf);
      /* the GeoTIFF copy of the scene gives the same index image */
      await E(p, 'PV.tiffwrite._UI.last = null'); await step(p, 0); await sleep(300);
      await p.click('#stepBody .stac-save [data-pv-savecopy]'); await W(p, '!PV.tiffwrite._UI.busy && (PV.tiffwrite._UI.last || PV.tiffwrite._UI.err)', 300000);
      const cp = await downloaded(/^sentinel-2-l2a_2025-10-10_.*\.tif$/);
      check(!!cp, '"Save a copy as GeoTIFF" saved ' + cp);
      await close(p);
      if (cp) {
        fs.writeFileSync(DIR + '/' + cp, fs.readFileSync(DL + '/' + cp));   // not copyFileSync: a file copied by Windows has a size of 0 for the browser until something has opened it
        PAGE.copies.push({ file: cp, scale: 0.0001, offset: -0.1, add_offset: -1000, nodata: 0, ndvi: 'page_copy_ndvi.bin' });
        p = await coordinator();
        await useRaster(p, DIR + '/' + cp);
        await E(p, (st) => { PV.state.stretch = st; }, liveSt);
        const c2 = await E(p, () => ({ sc: PV.views.bandScales(PV.state.R), virtual: !!PV.state.R.virtual, nodata: PV.state.R.nodata, roles: PV.state.roles }));
        const im = await E(p, IMAGE, 'ndvi', null);
        check(!c2.virtual && c2.nodata === 0 && c2.sc.every((x) => x && x.scale === 0.0001 && x.offset === -0.1 && x.source === 'the GeoTIFF metadata') && im.sha === live.sha && im.n === live.n,
          'the copy opened on its own states scale 0.0001 and offset -0.1 in its GeoTIFF metadata, and its NDVI image is the one of the live scene, pixel for pixel (same checksum of ' + im.n + ' pixels)');
        await close(p);
      }
      /* a project of 0.4.8 on this scene: its record has no scale and offset (that version found none). An interpreter loads
         the image from the record: the numbers are read now, the index stretch is made again, one line says so */
      if (pcPr) {
        const o = JSON.parse(JSON.stringify(pcPr)); delete o.index_values; o.version = '0.4.8'; o.made_by.browser = 'f0f0f0f0f0f0f0f0';
        delete o.raster.source.values; delete o.raster.source.processing_baseline; o.raster.source.bands.forEach((b) => { b.scale = null; b.offset = null; b.nodata = null; delete b.scale_source; });
        o.stretch = { band: o.stretch.band, view: Object.assign({}, o.stretch.index, { ndvi: [-0.01, 0.43], nbr: [-0.05, 0.31] }), lo: 2, hi: 98, how: o.stretch.how };
        fs.writeFileSync(DIR + '/project_pc_048.json', JSON.stringify(o, null, 2));
        for (const net of [true, false]) {                  // the catalogue answers, then it does not
          p = await open('index.html');
          await (await p.$('#projFile')).uploadFile(DIR + '/project_pc_048.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")'); await sleep(300);
          mock.itemFail = !net;
          await p.click('#stacLoadGo'); await W(p, 'PV.state.R && PV.state.stretchState === "done" && !!PV.state.stretch', 120000); await sleep(400);
          mock.itemFail = false;
          const u = await E(p, () => ({ role: PV.state.role, sc: PV.views.bandScales(PV.state.R)[0], v: PV.state.stretch.view.ndvi, sha: PV.state.R.contentSha, up: PV.state.idxUp && PV.state.idxUp.kind, src: PV.state.R.source.bands[0] }));
          ck = await ledger(p);
          const im = await E(p, IMAGE, 'ndvi', null);
          if (net) check(u.role === 'interp' && u.sha === pcPr.raster.content_sha256 && u.up === 'earlier' && u.sc && u.sc.offset === -0.1 && u.src.scale_source === 'product metadata' && u.src.nodata === null && /^pass: Indices: from reflectance \| Scale 0\.0001, offset -0\.1, from the product metadata\.$/.test(line(ck, /Indices/)) && /^pass: Index views now come from reflectance/.test(line(ck, /now come from/)) && Math.abs(u.v[0] - liveSt.view.ndvi[0]) < 0.02 && im.n === live.n,
            'a project of 0.4.8 on this scene (no scale in its record): the same pixels, the numbers read now from the product metadata, and "' + line(ck, /now come from/) + '"');
          else check(u.role === 'interp' && !u.sc && !u.up && u.v[0] === -0.01 && /^warn: Indices: from the values in the file/.test(line(ck, /Indices/)), 'the same project when the catalogue does not give the numbers: the image opens, its index views stay as 0.4.8 made them, and the checks say "' + line(ck, /Indices/) + '"');
          await close(p);
        }
      }
      /* scene B (no offset) and scene C (the fallback) through the panel */
      p = await coordinator();
      await usePoints(p, PTS2, false); await step(p, 0);
      await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacPanel")'); await sleep(300);
      await p.select('#stacSrc', 's2pc'); await sleep(200);
      await E(p, () => { const f = document.getElementById('stacFrom'), t = document.getElementById('stacTo'); f.value = '2021-01-01'; f.dispatchEvent(new Event('change', { bubbles: true })); t.value = '2025-12-31'; t.dispatchEvent(new Event('change', { bubbles: true })); });
      await p.select('#stacCloud', '100'); await sleep(100);
      const useScene2 = async (idStart) => {
        if (await p.$('#stacOpen') && !(await p.$('#stacPanel'))) { await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacPanel")'); await sleep(300); }
        await p.click('#stacFind'); await W(p, '!PV.stacState.busy'); await sleep(200);
        await p.click('.scard[title^="' + idStart + '"]'); await sleep(250);
        await p.click('#stacUse'); await W(p, '!PV.stacState.busy && PV.state.R && PV.state.R.virtual && PV.state.R.source.item.startsWith("' + idStart + '")', 300000); await sleep(400);
      };
      await useScene2('S2B_MSIL2A_20210719');
      await useViews(p, ['rgb', 'ndvi', 'nbr']);
      await E(p, 'PV._test.computeStretch()'); await W(p, 'PV.state.stretchState === "done" && !!PV.state.stretch'); await sleep(300);
      ck = await ledger(p); li = line(ck, /Indices/);
      c6 = await cmp('s2_no_offset');
      check(li === 'pass: Indices: from reflectance | Scale 0.0001, offset 0, from the product metadata.' && !c6.mask && c6.diff < 1e-9, 'the scene of 2021 (baseline 03.00): "' + li + '", and NDVI of its ' + c6.cnt + ' pixels equals DN / 10000 from numpy');
      await step(p, 0); await sleep(200);
      await useScene2('S2A_MSIL2A_20251005');
      await step(p, 4); await sleep(300);
      await E(p, 'PV._test.computeStretch()'); await W(p, 'PV.state.stretchState === "done" && !!PV.state.stretch'); await sleep(300);
      ck = await ledger(p); li = line(ck, /Indices/);
      c6 = await cmp('s2_offset');
      check(li === 'warn: Indices: from reflectance | Scale 0.0001, offset -0.1, from the processing baseline. A fallback: the product metadata of the scene could not be read.' && !c6.mask && c6.diff < 1e-9,
        'the scene whose metadata cannot be read: in yellow, "' + li + '"');
      await E(p, () => [...document.querySelectorAll('#checkList .ck')].find((c) => /Indices/.test(c.innerText)).scrollIntoView({ block: 'center' })); await sleep(200);
      await shot(p, '6_fallback_1366');
      /* a source record of before this version (no scale in it): the numbers are read when the project is opened */
      const up = await E(p, async (id) => {
        const s = PV.state.R.source, old = JSON.parse(JSON.stringify(s)); delete old.values; delete old.processing_baseline; old.item = id; old.bands.forEach((b) => { b.scale = null; b.offset = null; b.nodata = null; delete b.scale_source; });
        const a = await PV.stac.completeValues(old), same = await PV.stac.completeValues(a);
        return { a: a.bands.map((b) => [b.scale, b.offset, b.nodata, b.scale_source]), pb: a.processing_baseline, read: a.values && a.values.read, copy: a !== old, oldUntouched: old.bands[0].scale === null, again: same === a };
      }, PCI.A.id);
      check(up.copy && up.oldUntouched && up.again && up.a.every((b) => b[0] === 0.0001 && b[1] === -0.1 && b[2] === null && b[3] === 'product metadata') && up.pb === '05.11' && /when the project was opened/.test(up.read),
        'a source record of an earlier version without these numbers: read from the item and its metadata when the image is loaded, into a copy of the record; its NoData stays as the project has it');
      mock.itemFail = true;
      const up2 = await E(p, async (id) => { const s = PV.state.R.source, old = JSON.parse(JSON.stringify(s)); delete old.values; old.item = id; old.bands.forEach((b) => { b.scale = null; b.offset = null; delete b.scale_source; }); const a = await PV.stac.completeValues(old); return { same: a === old }; }, PCI.A.id);
      mock.itemFail = false;
      check(up2.same, 'when the catalogue does not answer, the record stays as it is: the bands are read as stored, and the checks say "from the values in the file"');
      await close(p);
    }

    /* ---------- 7. the AI second look sees what the interpreter saw ---------- */
    if (part(7) && RECORD && GRIDS) {
      console.log('7. Resolve disagreements: the second look gets the grid and the values of the interpreter');
      /* a second interpreter who disagrees on the three labelled points */
      const rows = LABELS.trim().split(/\r?\n/), head = rows[0].split(','), iL = head.indexOf('label'), iI = head.indexOf('interpreter_id'), names = PROJECT.classes.map((c) => c.name);
      const B = [rows[0]].concat(rows.slice(1).map((l) => { const c = l.split(','); c[iI] = 'refl-B'; if (c[iL]) c[iL] = names[(names.indexOf(c[iL]) + 2) % names.length]; return c.join(','); })).join('\r\n') + '\r\n';
      fs.writeFileSync(DIR + '/refl_labels_B.csv', B);
      fs.writeFileSync(DIR + '/refl_record_B.json', JSON.stringify(Object.assign({}, RECORD, { interpreter_id: 'refl-B' }), null, 2));
      const c = await open('compare.html');
      await (await c.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(c, 'PV.cmpState.map || PV.cmpState.mapErr');
      await step(c, 1);
      await (await c.$('#lfile')).uploadFile(DIR + '/refl_labels_A.csv', DIR + '/refl_record_A.json', DIR + '/refl_labels_B.csv', DIR + '/refl_record_B.json');
      await W(c, 'PV.cmpState.labels.length === 2 && PV.cmpState.records.length === 2', 30000); await sleep(400);
      await c.click('[data-resolve]'); await W(c, 'document.querySelector("#s-resolve.on")', 10000); await sleep(300);
      await (await c.$('#rsFiles')).uploadFile(DIR + '/l9_packed.tif');
      await W(c, 'document.querySelectorAll(".rscard img").length >= 3', 120000); await sleep(400);
      const j = await E(c, async () => { { const T = PV.aiJudge._test; for (const q of T.split().dis) await T.image(q); } const J = PV.aiJudge._test.J, o = {}; for (const id of Object.keys(J.imgs)) { const m = J.imgs[id]; o[id] = { sha: m.b64 ? await PV.aiGrid.sha256b64(m.b64) : '', b64: m.b64, vals: m.vals, idx: m.idx }; } return { o, from: (document.querySelector('.rsfrom') || {}).innerText, err: (document.querySelector('#rsBody .err') || {}).innerText || '', prot: PV.aiJudge._test.params().protocol, sys: PV.aiJudge._test.params().system }; });
      const ids = ['M_usgs', 'D003', 'M_plus1'];
      const g = {};
      for (const id of ids) g[id] = j.o[id] && j.o[id].b64 ? await sameGrid(c, GRIDS[id], j.o[id], id) : { same: false, text: 'none' };
      check(!j.err && ids.every((id) => g[id].same), 'the image grid of each of the three points is the one the interpreter got: ' + ids.map((id) => id + ' ' + g[id].text).join(', '));
      check(ids.every((id) => j.o[id] && j.o[id].vals === GRIDS[id].vals && j.o[id].idx === GRIDS[id].idx), 'so are the values at the point and the index values: ' + (j.o.M_usgs ? j.o.M_usgs.idx : ''));
      check(j.prot === GRIDS.M_usgs.prot && j.sys === GRIDS.M_usgs.sys && /^Views, zoom levels and stretch from the record of refl-(01|B)\.$/.test((j.from || '').trim()), 'and the prompt and the protocol; no remark under the raster for a record of this version ("' + (j.from || '').trim() + '")');
      await shot(c, '7_resolve_1366');
      await close(c);
      /* a record of 0.4.8 (index stretch from the stored integers): stretched again here, and one line says so */
      const oldRec = (r) => { const o = JSON.parse(JSON.stringify(r)); delete o.project.index_values; o.project.version = '0.4.8'; o.version = '0.4.8'; o.project.stretch = { band: o.project.stretch.band, view: { ndvi: L9.stretch_of_stored_integers.ndvi, ndwi: [-0.25, 0.01], nbr: [-0.02, 0.23] }, lo: 2, hi: 98, how: 'x' }; return o; };
      fs.writeFileSync(DIR + '/refl_record_A_048.json', JSON.stringify(oldRec(RECORD), null, 2));
      fs.writeFileSync(DIR + '/refl_record_B_048.json', JSON.stringify(Object.assign(oldRec(RECORD), { interpreter_id: 'refl-B' }), null, 2));
      const c2 = await open('compare.html');
      await (await c2.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(c2, 'PV.cmpState.map || PV.cmpState.mapErr');
      await step(c2, 1);
      await (await c2.$('#lfile')).uploadFile(DIR + '/refl_labels_A.csv', DIR + '/refl_record_A_048.json', DIR + '/refl_labels_B.csv', DIR + '/refl_record_B_048.json');
      await W(c2, 'PV.cmpState.labels.length === 2 && PV.cmpState.records.length === 2', 30000); await sleep(400);
      await c2.click('[data-resolve]'); await W(c2, 'document.querySelector("#s-resolve.on")', 10000); await sleep(300);
      await (await c2.$('#rsFiles')).uploadFile(DIR + '/l9_packed.tif');
      await W(c2, 'document.querySelectorAll(".rscard img").length >= 3', 120000); await sleep(400);
      const j2 = await E(c2, async () => { { const T = PV.aiJudge._test; for (const q of T.split().dis) await T.image(q); } const J = PV.aiJudge._test.J, m = J.imgs.M_usgs; return { sha: await PV.aiGrid.sha256b64(m.b64), b64: m.b64, from: (document.querySelector('.rsfrom') || {}).innerText.trim(), st: J.st.stretch.view.ndvi }; }), g2 = await sameGrid(c2, GRIDS.M_usgs, j2, 'M_usgs_048');
      check(g2.same && Math.abs(j2.st[0] - L9.stretch.ndvi[0]) < 1e-9 && /Index views are drawn from reflectance here; version 0\.4\.8, which wrote the record, drew them from the stored values, so its interpreters saw other colours in them\.$/.test(j2.from),
        'a record of 0.4.8: the index views are stretched again from reflectance, and one line says that its interpreters saw other colours: "' + j2.from + '"');
      await close(c2);
    }
    fs.writeFileSync(DIR + '/page.json', JSON.stringify(PAGE, null, 1));
  }

  /* ======================= LIVE ======================= */
  if (MODE === 'live' || MODE === 'all') {
    console.log('LIVE (the real Planetary Computer and Earth Search)');
    const allow = /^https:\/\/(planetarycomputer\.microsoft\.com\/api\/|[a-z0-9]+\.blob\.core\.windows\.net\/|earth-search\.aws\.element84\.com\/|e84-earth-search-sentinel-data\.s3\.us-west-2\.amazonaws\.com\/)/;
    const liveHandler = async (req) => { const u = req.url(); if (/^(file|data|blob):/.test(u) || allow.test(u)) return req.continue(); return req.abort('blockedbyclient'); };
    /* the same page served from an https address (as on GitHub Pages): the files of this folder answered by the test */
    const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', json: 'application/json', woff2: 'font/woff2' };
    const httpsHandler = async (req) => {
      const u = req.url();
      if (u.startsWith('https://pv.test/')) { const f = ROOT + '/' + decodeURIComponent(u.slice(16).split(/[?#]/)[0] || 'index.html'); return fs.existsSync(f) ? req.respond({ status: 200, headers: { 'Content-Type': TYPES[f.split('.').pop()] || 'application/octet-stream' }, body: fs.readFileSync(f) }) : req.respond({ status: 404, body: '' }); }
      return allow.test(u) ? req.continue() : req.abort('blockedbyclient');
    };
    const IDS = ['S2C_MSIL2A_20260708T090551_R050_T35SKC_20260708T124811', 'S2B_MSIL2A_20210719T090559_R050_T35SKC_20210719T194122'];
    const readLive = (ids) => Promise.all(ids.map(async (id) => {
      const src = PV.stac.source('s2pc'), f = await (await fetch(src.api + '/collections/' + src.collection + '/items/' + id)).json();
      const v = await PV.stac.bandValues(src, f, src.bands.filter((b) => ['Red', 'NIR'].includes(b.name)));
      return { id, origin: location.origin, raster: !!(f.assets.B04 && f.assets.B04['raster:bands']), pb: f.properties['s2:processing_baseline'], b: v.bands[0], same: v.bands[1].scale === v.bands[0].scale && v.bands[1].offset === v.bands[0].offset, info: v.info };
    }));
    for (const [what, o] of [['a page opened from the disk (file://)', { handler: liveHandler }], ['a page served over https', { handler: httpsHandler, url: 'https://pv.test/index.html' }]]) {
      const p = await open('index.html', o);
      let r = null, err = '';
      try { r = await E(p, readLive, IDS); } catch (e) { err = String(e.message || e).slice(0, 200); }
      const org = await E(p, 'location.origin');
      check(!!r && r[0].b.source === 'product metadata' && r[0].b.scale === 0.0001 && r[0].b.offset === -0.1 && r[0].b.nodata === 0 && r[0].same && !r[0].raster && r[1].b.source === 'product metadata' && r[1].b.offset === 0 && r[1].info.offset_list === false,
        what + ' (origin ' + org + ') reads MTD_MSIL2A.xml of both scenes: ' + (r ? r.map((x) => 'baseline ' + x.pb + ' gives scale ' + x.b.scale + ', offset ' + x.b.offset + ' (' + x.b.source + ')').join('; ') + '; the items state no raster:bands' : 'failed: ' + err));
      await close(p);
    }
    /* one small scene, from Planetary Computer (product metadata) and from Earth Search (raster:bands): the same index */
    const p = await open('index.html', { handler: liveHandler });
    let two = null, err2 = '';
    try {
      two = await E(p, async () => {
        const area = [26.395, 39.005, 26.425, 39.03], sel = (src) => src.bands.filter((b) => ['Red', 'NIR'].includes(b.name));
        const one = async (id, o) => {
          const src = PV.stac.source(id), res = await PV.stac.search(src, area, o), it = PV.stac.dedupe(res.items).filter((x) => x.cover >= 0.99)[0];
          if (!it) return null;
          const blk = await PV.vraster.plan(src, it, sel(src), area, {}), R = await PV.vraster.build(blk, {});
          return { src, it, blk, R };
        };
        const a = await one('s2pc', { from: '2025-10-08', to: '2025-10-12', maxCloud: 100 });
        if (!a) return { why: 'no scene of Planetary Computer for the dates' };
        const day = a.it.date, b = await one('s2', { from: day, to: day, maxCloud: 100 });
        if (!b) return { why: 'no scene of Earth Search on ' + day };
        const V = PV.views.byKey('ndvi'), roles = ['Red', 'NIR'];
        const ndvi = async (R) => { const d = await R.img.readRasters({ interleave: false }), out = new Float64Array(R.W * R.H), isND = (x) => PV.raster.isND(R, x); for (let i = 0; i < out.length; i++) { const r = PV.views.indexAt(V, [d[0][i], d[1][i]], roles, isND, R); out[i] = r === null ? -9 : r !== r ? 9 : r; } return out; };
        const na = await ndvi(a.R), nb = await ndvi(b.R);
        let diff = 0, n = 0, valid = 0; const same = a.R.W === b.R.W && a.R.H === b.R.H && a.R.origin[0] === b.R.origin[0] && a.R.origin[1] === b.R.origin[1];
        if (same) for (let i = 0; i < na.length; i++) { n++; if (Math.abs(na[i]) <= 1 && Math.abs(nb[i]) <= 1) valid++; diff = Math.max(diff, Math.abs(na[i] - nb[i])); }
        const sorted = Array.from(na).filter((x) => Math.abs(x) <= 1).sort((x, y) => x - y);
        return { day, pc: { item: a.it.id, sha: a.R.contentSha, bands: a.blk.bands.map((x) => [x.scale, x.offset, x.nodata, x.scale_source]), pb: a.blk.processing_baseline, nodata: a.R.nodata, W: a.R.W, H: a.R.H },
          es: { item: b.it.id, sha: b.R.contentSha, bands: b.blk.bands.map((x) => [x.scale, x.offset, x.nodata, x.scale_source]), nodata: b.R.nodata }, same, diff, n, valid, median: sorted[Math.floor(sorted.length / 2)] };
      });
    } catch (e) { err2 = String(e.message || e).slice(0, 300); }
    if (!two || two.why) check(false, 'the same scene from both catalogues: ' + (two ? two.why : err2));
    else {
      check(two.pc.bands.every((b) => b[0] === 0.0001 && b[1] === -0.1 && b[2] === 0 && b[3] === 'product metadata') && two.es.bands.every((b) => b[0] === 0.0001 && b[1] === -0.1 && b[3] === 'STAC item') && two.pc.nodata === 0,
        'the scene of ' + two.day + ' over 2.6 x 2.8 km: Planetary Computer ' + two.pc.item + ' (baseline ' + two.pc.pb + ') takes scale and offset from the product metadata, Earth Search ' + two.es.item + ' from raster:bands; both say 0.0001 and -0.1');
      check(two.same && two.pc.sha === two.es.sha && two.diff === 0 && two.valid > 0.5 * two.n, 'the two catalogues serve the same integers (same checksum of the pixels), and NDVI of all ' + two.n + ' pixels (' + two.pc.W + ' x ' + two.pc.H + ') is identical from both; median ' + (two.median == null ? 'n/a' : two.median.toFixed(3)));
    }
    await close(p);
  }

  await browser.close();
  if (errs.length) { console.log('\nPAGE ERRORS:'); errs.forEach((e) => console.log('  ' + e)); fails += errs.length; }
  console.log('\n' + (fails ? 'FAILED: ' + fails + ' of ' + n + ' checks' : 'ALL ' + n + ' CHECKS PASSED'));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
