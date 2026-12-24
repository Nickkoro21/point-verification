// Point Verification: satellite bands added to the user's own image (js/composite.js), on index.html and compare.html. AGPL-3.0-or-later
// Usage: node tests/e2e_composite.js [mock|live|all]      (default mock; needs puppeteer-core and Edge or Chrome)
//   mock  no network: the catalogue and the satellite files are answered by the test (request interception). The user's
//         images are two small GeoTIFFs written by tests/composite_gdal_check.py --make-bases (GDAL of ArcGIS Pro) into
//         local/owntest_2026-12-16/composite/ (PV_COMPOSITE_DIR). The satellite pixels follow quadratic formulas, so
//         nearest, bilinear and cubic have exact expected values; cubic convolution with a = -0.5 gives a quadratic exactly.
//         It writes tests/_shots/composite/gdal_input.json for tests/composite_gdal_check.py (a cross-check with GDAL Warp).
//   live  your own drone image (PV_DRONE, a GeoTIFF; the live part is skipped without it) with its points
//         (PV_DRONE_POINTS) and Sentinel-2 bands from Earth Search over its footprint: chips with a short-wave view,
//         and the time per point before and after.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const MODE = (process.argv[2] || 'mock').toLowerCase();
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), OUT = ROOT + '/tests/_shots', DIR = OUT + '/composite';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const BASES = (process.env.PV_COMPOSITE_DIR || ROOT + '/local/owntest_2026-12-16/composite').replace(/\\/g, '/');
const BASE35 = BASES + '/base_utm35.tif', BASE34 = BASES + '/base_utm34.tif';
const CLS = ROOT + '/demo/classes_demo.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* the project file as an interpreter gets it: saved in another browser, whose mark differs from this one (0.4.2) */
const asSent = (pr) => Object.assign({}, pr, { made_by: Object.assign({}, pr.made_by, { browser: 'f0f0f0f0f0f0f0f0' }) });
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
fs.mkdirSync(DIR, { recursive: true });

/* ---------------- a tiny GeoTIFF writer (uncompressed, strips of 16 rows, one band; as in tests/e2e_stac.js) ---------------- */
function tiff({ w, h, data, x0, y0, px, epsg, nodata }) {
  const bps = data.BYTES_PER_ELEMENT, fmt = data instanceof Float32Array ? 3 : data instanceof Int16Array ? 2 : 1;
  const rps = 16, ns = Math.ceil(h / rps), tags = [];
  const short = (v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeUInt16LE(x, 2 * i)); return b; };
  const long = (v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x, 4 * i)); return b; };
  const dbl = (v) => { const b = Buffer.alloc(8 * v.length); v.forEach((x, i) => b.writeDoubleLE(x, 8 * i)); return b; };
  const pixBytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const geo = [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg];
  tags.push([256, 3, 1, short([w])], [257, 3, 1, short([h])], [258, 3, 1, short([bps * 8])], [259, 3, 1, short([1])], [262, 3, 1, short([1])],
    [273, 4, ns, null], [277, 3, 1, short([1])], [278, 3, 1, short([rps])], [279, 4, ns, long(Array.from({ length: ns }, (_, i) => Math.min(rps, h - i * rps) * w * bps))],
    [284, 3, 1, short([1])], [339, 3, 1, short([fmt])], [33550, 12, 3, dbl([px, px, 0])], [33922, 12, 6, dbl([0, 0, 0, x0, y0, 0])], [34735, 3, geo.length, short(geo)]);
  if (nodata != null) { const s = Buffer.from(String(nodata) + '\0', 'ascii'); tags.push([42113, 2, s.length, s]); }
  tags.sort((a, b) => a[0] - b[0]);
  const ifdSize = 2 + tags.length * 12 + 4;
  let extra = 8 + ifdSize;
  const extras = [];
  const dataStart = (() => { let e = extra; for (const t of tags) { const len = t[0] === 273 ? 4 * ns : t[3].length; if (len > 4) e += len + (len % 2); } return e; })();
  const offs = Array.from({ length: ns }, (_, i) => dataStart + i * rps * w * bps);
  const ifd = Buffer.alloc(ifdSize);
  ifd.writeUInt16LE(tags.length, 0);
  tags.forEach((t, i) => {
    const val = t[0] === 273 ? long(offs) : t[3], o = 2 + i * 12;
    ifd.writeUInt16LE(t[0], o); ifd.writeUInt16LE(t[1], o + 2); ifd.writeUInt32LE(t[2], o + 4);
    if (val.length <= 4) val.copy(ifd, o + 8);
    else { ifd.writeUInt32LE(extra, o + 8); extras.push(val); if (val.length % 2) extras.push(Buffer.alloc(1)); extra += val.length + (val.length % 2); }
  });
  ifd.writeUInt32LE(0, ifdSize - 4);
  return Buffer.concat([Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]), ifd].concat(extras, [pixBytes]));
}

/* ---------------- mock Sentinel-2 files ----------------
   10 m: a 100 x 100 file from (459960, 4335040), value 1000 + 100 k + 2c + 3r + (c - 20)^2 + (r - 15)^2
   20 m: a 12 x 50 file from the same corner (its east edge, x = 460200, cuts the user's image), value
         2000 + 100 k + 5c + 7r + 2 (c - 6)^2 + 3 (r - 8)^2, NoData (0) at columns 4 and 5 of row 9. k: the band. */
const S2B = [['blue', 10], ['green', 10], ['red', 10], ['nir', 10], ['rededge1', 20], ['rededge2', 20], ['rededge3', 20], ['nir08', 20], ['swir16', 20], ['swir22', 20]];
const G10 = { x0: 459960, y0: 4335040, w: 100, h: 100, px: 10 }, G20 = { x0: 459960, y0: 4335040, w: 12, h: 50, px: 20 };
const ND20 = new Set(['4,9', '5,9']);
const f10 = (k, c, r) => 1000 + 100 * k + 2 * c + 3 * r + (c - 20) ** 2 + (r - 15) ** 2;
const f20 = (k, c, r) => 2000 + 100 * k + 5 * c + 7 * r + 2 * (c - 6) ** 2 + 3 * (r - 8) ** 2;
const mock = { changed: false, failBand: '', log: [], files: new Map() };
function s2file(asset) {
  const k = S2B.findIndex((b) => b[0] === asset), G = S2B[k][1] === 10 ? G10 : G20, d = new Uint16Array(G.w * G.h);
  for (let r = 0; r < G.h; r++) for (let c = 0; c < G.w; c++) d[r * G.w + c] = G === G10 ? f10(k, c, r) : ND20.has(c + ',' + r) ? 0 : f20(k, c, r);
  if (mock.changed && asset === 'swir16') d[6 * G.w + 8] += 1;          // one pixel: "the provider changed the file"
  return tiff({ w: G.w, h: G.h, data: d, x0: G.x0, y0: G.y0, px: G.px, epsg: 32635, nodata: 0 });
}
const ES_FILES = 'https://e84-mock.s3.us-west-2.amazonaws.com/';
const poly = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
function s2item(id, day, platform, cloud, folder) {
  const assets = { thumbnail: { href: ES_FILES + folder + '/thumb.jpg', type: 'image/jpeg' } };
  for (const [a, px] of S2B) assets[a] = { href: ES_FILES + folder + '/' + a + '.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized', 'raster:bands': [{ nodata: 0, data_type: 'uint16', spatial_resolution: px, scale: 0.0001, offset: -0.1 }], 'proj:transform': [px, 0, 399960, 0, -px, 4400040] };
  return { type: 'Feature', stac_version: '1.0.0', id, collection: 'sentinel-2-c1-l2a', bbox: [25.8, 38.7, 27.2, 39.8], geometry: poly(25.8, 38.7, 27.2, 39.8),
    properties: { datetime: day + 'T09:09:46.785Z', platform, 'eo:cloud_cover': cloud, 'proj:epsg': 32635 }, assets, links: [] };
}
const ITEMS = [s2item('S2A_T35SMD_20251010T090719_L2A', '2025-10-10', 'sentinel-2a', 5.2, 'A')];
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPhfDwAEhgHBSyeZ6QAAAABJRU5ErkJggg==', 'base64');
async function handle(req) {
  const url = req.url(), meth = req.method();
  if (/^(file|data|blob):/.test(url) || url.startsWith('http://localhost')) return req.continue();
  mock.log.push(meth + ' ' + url.split('?')[0]);
  if (meth === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  if (url.startsWith('https://earth-search.aws.element84.com/v1/search')) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify({ type: 'FeatureCollection', features: ITEMS, links: [] }) });
  if (/thumb\.jpg$/.test(url)) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/png' }, CORS), body: PNG1 });
  const m = /\/([A-Z0-9]+)\/([a-z0-9]+)\.tif$/.exec(url.split('?')[0]);
  if (url.startsWith(ES_FILES) && m) {
    if (mock.failBand && m[2] === mock.failBand) return req.abort('failed');
    const key = m[2] + (mock.changed ? '|x' : '');
    if (!mock.files.has(key)) mock.files.set(key, s2file(m[2]));
    const f = mock.files.get(key), rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || '');
    if (!rg) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes' }, CORS), body: f });
    const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : f.length - 1, f.length - 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }, CORS), body: f.subarray(a, b + 1) });
  }
  return req.abort('blockedbyclient');                      // basemap tiles and anything else: nothing leaves the test
}

/* ---------------- reference values, computed here from the definitions (not from the page's code) ---------------- */
/* u, v: continuous pixel coordinates in the satellite file (0 at the corner of its first pixel) */
function refValue(G, fn, k, u, v, method) {
  const val = (c, r) => (c < 0 || r < 0 || c >= G.w || r >= G.h || (G === G20 && ND20.has(c + ',' + r)) ? NaN : fn(k, c, r));
  if (!(u >= 0 && v >= 0) || Math.floor(u) >= G.w || Math.floor(v) >= G.h || Number.isNaN(val(Math.floor(u), Math.floor(v)))) return NaN;
  if (method === 'nearest') return val(Math.floor(u), Math.floor(v));
  const bil = () => {
    const c = Math.floor(u - 0.5), r = Math.floor(v - 0.5), a = u - 0.5 - c, b = v - 0.5 - r;
    let s = 0, w = 0;
    for (const [cc, rr, wt] of [[c, r, (1 - a) * (1 - b)], [c + 1, r, a * (1 - b)], [c, r + 1, (1 - a) * b], [c + 1, r + 1, a * b]]) { const x = val(cc, rr); if (!Number.isNaN(x)) { s += x * wt; w += wt; } }
    return w > 0 ? s / w : NaN;
  };
  if (method === 'bilinear') return bil();
  const keys = (t) => { t = Math.abs(t); return t <= 1 ? 1.5 * t ** 3 - 2.5 * t ** 2 + 1 : t < 2 ? -0.5 * t ** 3 + 2.5 * t ** 2 - 4 * t + 2 : 0; };
  const c = Math.floor(u - 0.5), r = Math.floor(v - 0.5);
  let s = 0;
  for (let j = -1; j <= 2; j++) for (let i = -1; i <= 2; i++) { const x = val(c + i, r + j); if (Number.isNaN(x)) return bil(); s += keys(c + i - (u - 0.5)) * keys(r + j - (v - 0.5)) * x; }
  return s;
}
const same = (a, b, tol) => (Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) <= (tol == null ? 1e-3 : tol);
const num = (x) => (x == null ? NaN : x);
const show = (x) => (Number.isNaN(x) ? 'NaN' : +x.toFixed(4));

(async () => {
  if (MODE === 'mock' || MODE === 'all') {
    if (!fs.existsSync(BASE35) || !fs.existsSync(BASE34)) execFileSync(PY, ['-I', ROOT + '/tests/composite_gdal_check.py', '--make-bases', BASES], { stdio: 'inherit' });
    check(fs.existsSync(BASE35) && fs.existsSync(BASE34), 'the two own images: ' + BASES);
  }
  /* no --allow-file-access-from-files (see tests/e2e_stac.js): with it a file:// page sends "Origin: file://" */
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: [], defaultViewport: { width: 1440, height: 1000 }, protocolTimeout: 900000, timeout: 180000 });   // a loaded machine starts the browser slowly
  const errs = [];
  async function openPage(file, mocked) {
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errs.push('console: ' + m.text()); });
    if (mocked) { await p.setRequestInterception(true); p.on('request', (r) => handle(r).catch((e) => console.log('mock error', e.message))); }
    await p.goto('file:///' + ROOT + '/' + (file || 'index.html'));
    if (mocked) { await p.evaluate(() => localStorage.setItem('pv1:basemap', 'none')); await p.reload(); }
    return p;
  }
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 150 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(200); };
  const msg = (p) => E(p, '(document.getElementById("stacMsg") || {}).textContent || ""');
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png', fullPage: true });
  const checksText = (p) => E(p, '[...document.querySelectorAll(".ck")].map((e) => e.className.replace("ck ", "") + ": " + e.querySelector(".t").innerText.replace(/\\s+/g, " ")).join(" | ")');
  async function coordinator(raster, pts, mocked) {
    const p = await openPage(null, mocked);
    await p.click('#pathCoord'); await sleep(150);
    await (await p.$('#rfile')).uploadFile(raster); await W(p, '!!PV.state.R', 600000);
    if (pts) { await step(p, 2); await (await p.$('#pfile')).uploadFile(pts); await W(p, 'PV.state.built && PV.state.crsConfirmed'); await step(p, 0); }
    return p;
  }
  async function findScene(p, item) {
    await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacPanel")'); await sleep(200);
    await E(p, () => { const U = PV.stacState; U.from = '2025-07-01'; U.to = '2025-10-15'; U.maxCloud = 20; PV.stacpanel._paint(); });
    await p.click('#stacFind'); await W(p, '!PV.stacState.busy', 180000); await sleep(150);
    const sel = item ? '.scard[title="' + item + '"]' : '.scard';
    if (!(await p.$(sel))) return false;
    await p.click(sel); await sleep(200);
    return true;
  }
  async function addBands(p) { await p.click('#stacAdd'); await W(p, '!PV.stacState.busy', 600000); await sleep(300); }
  async function labelSetup(p, iid) {
    await step(p, 3); await W(p, 'PV.state.check.state === "done"', 600000);
    await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(200);
    await step(p, 5); await W(p, 'PV.state.stretchState === "done"', 600000); await p.type('#iid', iid);   // type once the step stopped redrawing
  }

  /* ======================= MOCK ======================= */
  if (MODE === 'mock' || MODE === 'all') {
    console.log('MOCK (no network; catalogue and satellite files answered by the test)');
    const PTS = DIR + '/points_utm35.csv';
    const ptsRows = [['P1', 460010.0, 4334990.0], ['P2', 460100, 4334900], ['P3', 460150, 4334800], ['P4', 460250, 4334950], ['P5', 460060, 4334850], ['P6', 460280, 4334760], ['P7', 460200.5, 4334870], ['P8', 460050, 4334760]];
    fs.writeFileSync(PTS, 'point_id,x,y,crs\n' + ptsRows.map((r) => r.join(',') + ',EPSG:32635').join('\n') + '\n');

    /* 1. kernels on synthetic arrays */
    let p = await openPage(null, true);
    const unit = await E(p, () => {
      const S = PV.composite._sampler, n = 8, a = new Float32Array(n * n);
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) a[r * n + c] = 10 + c * c + 2 * r * r + c * r;      // a quadratic
      const b = { data: a, w: n, h: n, nd: null };
      const q = (x, y) => 10 + x * x + 2 * y * y + x * y;                                                          // value at continuous centre coordinates
      const cub = S(b, 'cubic', 4, 4)(3.7, 4.2), bil = S(b, 'bilinear', 4, 4)(3.7, 4.2), nea = S(b, 'nearest', 4, 4)(3.7, 4.2);
      const nd = Float32Array.from(a); nd[4 * n + 4] = -1;
      const bn = { data: nd, w: n, h: n, nd: -1 };
      const onNd = S(bn, 'cubic', 4, 4)(4.5, 4.5), nextNd = S(bn, 'cubic', 4, 4)(3.8, 3.8), nextBil = S(bn, 'bilinear', 4, 4)(3.8, 3.8);
      const edge = S(b, 'cubic', 4, 4)(0.7, 3.5), edgeBil = S(b, 'bilinear', 4, 4)(0.7, 3.5), out = S(b, 'bilinear', 4, 4)(8.2, 1);
      const flat = new Float32Array(n * n).fill(7), down = S({ data: flat, w: n, h: n, nd: null }, 'cubic', 0.25, 0.25)(4, 4);
      const z = (x) => (Number.isNaN(x) ? 'NaN' : x);
      return { cub, exact: q(3.2, 3.7), bil, nea, nearExp: a[4 * n + 3], onNd: z(onNd), nextNd, nextBil, edge, edgeBil, out: z(out), down };
    });
    unit.onNd = num(unit.onNd === 'NaN' ? NaN : unit.onNd); unit.out = unit.out === 'NaN' ? NaN : unit.out;
    check(same(unit.cub, unit.exact, 1e-4), 'cubic convolution (a = -0.5) gives a quadratic exactly: ' + show(unit.cub) + ' = ' + show(unit.exact));
    check(unit.nea === unit.nearExp && !same(unit.bil, unit.exact, 1e-3), 'nearest takes the pixel the centre falls in (' + unit.nea + '); bilinear differs from the quadratic (' + show(unit.bil) + ')');
    check(Number.isNaN(unit.onNd) && same(unit.nextNd, unit.nextBil, 1e-9) && Number.isFinite(unit.nextNd), 'centre on NoData gives NoData; a cubic kernel that touches NoData falls back to bilinear of the valid pixels (' + show(unit.nextNd) + ')');
    check(same(unit.edge, unit.edgeBil, 1e-9) && Number.isNaN(unit.out), 'at the edge cubic falls back to bilinear; outside the pixels read: NoData');
    check(same(unit.down, 7, 1e-9), 'a coarser target (scaled kernel) keeps a flat value: ' + show(unit.down));
    await p.close();

    /* 2. the coordinator: own image (UTM 35N), points, Find imagery around the image */
    p = await coordinator(BASE35, PTS, true);
    const base0 = await E(p, '({fp: PV.state.R.fingerprint, nb: PV.state.R.nb, roles: PV.state.roles})');
    await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    const chk0 = await E(p, '({inside: PV.state.check.inside.map((q) => q.id), nodata: PV.state.check.nodata})');
    await step(p, 0);
    await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacPanel")'); await sleep(200);
    const st1 = await E(p, '({mode: PV.stacState.areaMode, radio: !!document.querySelector("input[name=stacArea][value=image]:checked"), txt: document.getElementById("stacAreaTxt").textContent})');
    check(st1.mode === 'image' && st1.radio && /^Your area: 0\.\d+ × 0\.\d+ km, 0\.\d+ km²\./.test(st1.txt), 'with an image open the area is "Around my image": ' + st1.txt);
    await E(p, () => { const U = PV.stacState; U.from = '2025-07-01'; U.to = '2025-10-15'; PV.stacpanel._paint(); });
    await p.click('#stacFind'); await W(p, '!PV.stacState.busy'); await sleep(150);
    await p.click('.scard'); await sleep(200);
    const st3 = await E(p, () => ({
      ticked: [...document.querySelectorAll('[data-b]')].filter((c) => c.checked).map((c) => c.parentElement.textContent.trim()),
      pri: [...document.querySelectorAll('#stacPanel .btn.pri')].map((b) => b.id), use: !!document.getElementById('stacUse') && !document.getElementById('stacUse').classList.contains('pri'),
      opts: !!document.getElementById('stacOpts') && !document.getElementById('stacOpts').open, radios: [...document.querySelectorAll('input[name=cmpRs]')].map((r) => r.value + (r.checked ? '*' : '')),
      def: (document.querySelector('input[name=cmpRs][value=bilinear]').parentElement.textContent || '').trim(), est: document.getElementById('stacEst').textContent, sentences: [...document.querySelectorAll('#stacOpts .stac-more-b > .muted')].map((e) => e.textContent) }));
    check(JSON.stringify(st3.ticked) === '["Blue","Red edge 1","SWIR 1","SWIR 2"]', 'stage 3 ticks one band for each role the image lacks (not NIR narrow: the image has NIR): ' + st3.ticked.join(', '));
    /* the rest of this part adds three more, so the band numbers below stay those of a 10-band image */
    await E(p, () => { for (const n of ['Red edge 2', 'Red edge 3', 'NIR narrow']) { const c = [...document.querySelectorAll('[data-b]')].find((x) => x.parentElement.textContent.trim() === n); c.checked = true; c.dispatchEvent(new Event('change')); } });
    check(st3.pri.length === 1 && st3.pri[0] === 'stacAdd' && st3.use, 'one main button "Add these bands to my image", "Use this image" plain beside it');
    check(st3.opts && JSON.stringify(st3.radios) === '["nearest","bilinear*","cubic"]' && st3.def === 'Bilinear (default)' && st3.sentences.length === 3 && st3.sentences.every((s) => s.split('. ').length === 1),
      'More options (closed): nearest, bilinear (default: satellite pixels much larger), cubic, one sentence each' + (st3.opts ? '' : ' [open]') + ' ' + JSON.stringify([st3.radios, st3.def, st3.sentences]));
    check(/^About (less than 1 MB|\d+ MB) to download\. Fitted to your 600 × 500 pixels of 50 cm by bilinear\.$/.test(st3.est), 'the size line: "' + st3.est + '"');
    await E(p, () => { document.getElementById('stacOpts').open = true; });
    await shot(p, 'mock_stage3');
    mock.log = [];
    await addBands(p);
    const R = await E(p, () => { const R = PV.state.R; return R && R.composite ? { name: R.name, nb: R.nb, names: R.names, roles: PV.state.roles, views: PV.state.views, fp: R.fingerprint, sha: R.satSha, where: document.getElementById('rdrop').innerText, toast: document.getElementById('toast').textContent, panel: !!document.getElementById('stacPanel'), handles: PV.state.handles.raster } : { msg: (document.getElementById('stacMsg') || {}).textContent }; });
    check(!!R.nb && R.nb === 10 && JSON.stringify(R.names) === '["Red","Green","NIR","S2 Blue","S2 RedEdge1","S2 RedEdge2","S2 RedEdge3","S2 NIR narrow","S2 SWIR1","S2 SWIR2"]', 'the image now has 10 bands, the satellite ones named with a prefix: ' + (R.names || R.msg));
    check(R.roles && JSON.stringify(R.roles) === '["Red","Green","NIR","Blue","RedEdge","Other","Other","Other","SWIR1","SWIR2"]', 'own roles kept, satellite roles only where the image has none: ' + JSON.stringify(R.roles));
    check(R.views && R.views.includes('swir') && R.views.length <= 5 && !R.views.includes('ndre'), 'views include the short-wave false colour, and no index that mixes the two sources (NDRE): ' + JSON.stringify(R.views));
    check(R.fp && R.fp.startsWith('600|500|10|Float32|') && R.fp.endsWith('|+bilinear:' + R.sha.slice(0, 16)) && !R.panel, 'fingerprint with method and satellite checksum; the panel closes: ' + R.fp);
    check(/MB, read from disk, not uploaded\. Plus 7 Sentinel-2 bands held in this tab; the project file loads them again/.test(R.where || '') && R.toast === 'Bands added. Save the project file so interpreters get the same bands.', 'step 1 names both sources; toast');
    check(mock.log.filter((l) => /\.tif$/.test(l)).length >= 7, 'the satellite files were read (' + mock.log.filter((l) => /\.tif$/.test(l)).length + ' requests)');
    let ck = await checksText(p);
    check(/pass: 7 satellite bands added Sentinel-2A, 10 Oct 2025, from Earth Search: Blue, Red edge 1, Red edge 2, Red edge 3, NIR narrow, SWIR 1, SWIR 2\. Fitted to your pixels by bilinear/.test(ck), 'checks: the satellite bands and the method');
    check(!/mixes your bands/.test(ck), 'checks: no warning about mixed sources with the default views');
    /* the values the AI interpreter and the AI second look read at a point: satellite bands with their scale and offset */
    const vt = await E(p, async () => { const R = PV.state.R, d = await R.img.readRasters({ window: [300, 100, 301, 101] }), v = Array.from(d, (a) => a[0]); return { text: PV.aiGrid ? PV.aiGrid.valuesText(PV.state.roles, v, (x) => PV.raster.isND(R, x), R) : null, swir: v[8], nir: v[2] }; });
    check(vt.text && vt.text.includes('SWIR1 ' + String(+(vt.swir * 0.0001 - 0.1).toPrecision(5))) && vt.text.includes('NIR ' + String(+vt.nir.toPrecision(5))), 'AI values at a point: satellite DN scaled to reflectance (scale 0.0001, offset -0.1), own bands as stored: ' + vt.text);
    /* 0.4.2: a drone image (five default views) with SWIR 1 and 2 added keeps its five views and gets the short-wave view as a sixth */
    const dv = await E(p, () => { const base = ['Red', 'Green', 'Blue', 'RedEdge', 'NIR', 'nDSM', 'Thermal'], all = base.concat(['SWIR1', 'SWIR2']); return { alone: PV.views.defaults(base), comp: PV.composite.viewsFor(base, all, 7), max: PV.views.MAX, lay: PV.aiGrid.layout(6, 3, 'standard') }; });
    check(JSON.stringify(dv.alone) === '["rgb","cir","thermal","ndsm","ndvi"]' && JSON.stringify(dv.comp) === '["rgb","cir","swir","thermal","ndsm","ndvi"]' && dv.max === 6,
      'views of a drone image with Sentinel-2 SWIR added: ' + dv.comp.join(', ') + ' (the short-wave view is a sixth view; NDVI stays)');
    check(dv.lay.chip === 320 && Math.max(dv.lay.w, dv.lay.h) <= 2576 && dv.lay.tokens <= 4784, 'six views in the image grid of the AI keep chips of 320 px: ' + dv.lay.w + ' x ' + dv.lay.h + ' px, ' + dv.lay.tokens + ' tokens');

    /* 3. exact values for the three methods at chosen pixels (same system) */
    const PIX = [[300, 100, 'interior'], [100, 290, 'centre on a satellite NoData pixel'], [163, 290, 'next to satellite NoData'], [378, 100, 'next to the east edge of the 20 m file'],
      [420, 100, 'beyond the east edge'], [10, 10, 'own image NoData'], [255, 333, 'interior 2']];
    const got = await E(p, async (pix) => {
      const R = PV.state.R, out = {};
      for (const m of ['nearest', 'bilinear', 'cubic']) {
        const Rm = await PV.composite.build(R.base, PV.state.rasterCrs, R.composite.satellite, m);
        out[m] = [];
        for (const [i, j] of pix) { const d = await Rm.img.readRasters({ window: [i, j, i + 1, j + 1] }); out[m].push([d[3][0], d[8][0], d[0][0]].map((x) => (Number.isNaN(x) ? null : x))); }
      }
      return out;
    }, PIX);
    const pos = (i, j, G) => [(460003.3 + (i + 0.5) * 0.5 - G.x0) / G.px, (G.y0 - (4334996.7 - (j + 0.5) * 0.5)) / G.px];
    for (const m of ['nearest', 'bilinear', 'cubic']) {
      const bad = [];
      PIX.forEach(([i, j, what], n) => {
        const base = got[m][n][2];
        const eB = base == null || base === -9999 ? NaN : refValue(G10, f10, 0, ...pos(i, j, G10), m), eS = base == null || base === -9999 ? NaN : refValue(G20, f20, 8, ...pos(i, j, G20), m);
        const aB = num(got[m][n][0]), aS = num(got[m][n][1]);
        if (!same(aB, eB) || !same(aS, eS)) bad.push(what + ' ' + show(aB) + '/' + show(eB) + ' ' + show(aS) + '/' + show(eS));
      });
      check(!bad.length, m + ': Blue (10 m) and SWIR1 (20 m) equal the expected values at 7 pixels (interior, NoData centre, next to NoData, file edge, beyond it, own NoData)' + (bad.length ? ': ' + bad.join('; ') : ''));
    }
    const [u1, v1] = pos(300, 100, G10), [u2, v2] = pos(300, 100, G20);
    check(same(num(got.cubic[0][0]), f10(0, u1 - 0.5, v1 - 0.5)) && same(num(got.cubic[0][1]), f20(8, u2 - 0.5, v2 - 0.5)), 'cubic in the interior is the quadratic itself at the pixel centre: ' + show(num(got.cubic[0][0])) + ', ' + show(num(got.cubic[0][1])));
    check(got.nearest[1][1] === null && got.bilinear[1][1] === null && got.cubic[1][1] === null && got.cubic[4][1] === null && got.bilinear[5].slice(0, 2).every((x) => x === null), 'NoData where the centre is on satellite NoData, beyond the file, and where the own image is NoData');
    check(got.cubic[2][1] === got.bilinear[2][1] && got.cubic[3][1] === got.bilinear[3][1], 'cubic falls back to bilinear next to NoData and at the file edge');

    /* 4. points, map preview, project file and record */
    await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    const chk1 = await E(p, '({inside: PV.state.check.inside.map((q) => q.id), nodata: PV.state.check.nodata})');
    check(JSON.stringify(chk1) === JSON.stringify(chk0), 'the same points on valid pixels as with the image alone: ' + chk1.inside.length + ' inside, NoData ' + JSON.stringify(chk1.nodata));
    await W(p, 'PV.state.map && PV.state.map.status().overlay === "ready"', 60000).catch(() => {});
    const ov = await E(p, '({o: PV.state.map && PV.state.map.status().overlay, how: PV.state.map && PV.state.map.status().overlayHow})');
    check(ov.o === 'ready', 'step 4: the preview on the map reads the composite: ' + ov.how);
    await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(200);
    const tickNdre = (on) => E(p, (v) => { const c = document.querySelector('[data-v="ndre"]'); if (c && c.checked !== v) { c.checked = v; c.dispatchEvent(new Event('change')); } return !!c; }, on);
    const hasNdre = await tickNdre(true); await sleep(200);
    ck = await checksText(p);
    check(hasNdre && /warn: NDRE mixes your bands and satellite bands An index needs its bands on one scale\. The satellite bands are reflectance here \(scale 0\.0001, offset -0\.1\); it is right only if your bands are reflectance too\. Prefer a colour view\./.test(ck), 'checks: an index view the user adds that mixes the two sources is flagged');
    await tickNdre(false); await sleep(200);
    await step(p, 5); await W(p, 'PV.state.stretchState === "done"'); await p.type('#iid', 'coord-01');
    /* 0.4.2: the protocol of the AI says where the satellite bands come from, from the project record */
    const pt = await E(p, () => { const v = PV._ai.view(), base = Object.assign({}, v, { R: PV.state.R.base, roles: v.roles.slice(0, 3) }); return { comp: PV.aiInterp._test.protocolText(v), alone: PV.aiInterp._test.protocolText(base) }; });
    const satLine = (pt.comp.split('\n').find((l) => /^Satellite bands/.test(l)) || '');
    check(satLine === 'Satellite bands added to the image: Sentinel-2A, scene of 10 Oct 2025 (Blue at 10 m; RedEdge, S2 RedEdge2, S2 RedEdge3, S2 NIR narrow, SWIR1 and SWIR2 at 20 m), resampled onto the image pixels by bilinear interpolation. One satellite pixel spans 20 image pixels or more, so these bands show only broad patterns.',
      'AI protocol: the satellite bands, their source, scene date, native pixels and resampling: "' + satLine + '"');
    /* 0.5.0: what the values are, one line for every kind of image, and how the index views are made */
    const valLine = (pt.comp.split('\n').find((l) => /^Values at the point/.test(l)) || '');
    check(valLine === 'Values at the point: Blue, RedEdge, S2 RedEdge2, S2 RedEdge3, S2 NIR narrow, SWIR1 and SWIR2 with the scale and offset of the image applied (reflectance); Red, Green and NIR as stored in the image file.' && /\nValues at the point: the values stored in the image file\.\n/.test(pt.alone),
      'AI protocol: which bands are reflectance and which are as stored: "' + valLine + '"');
    check(!/Satellite bands/.test(pt.alone), 'the protocol of the image alone has no such line');
    /* 0.4.2: the AI interpreter id says the image had satellite bands; labels of a run made before (id without the tag) move to it */
    const ids = await E(p, async () => {
      const T = PV.aiInterp._test, base = 'ai-' + PV.ai.settings.model.replace(/^claude-/, ''), swir = { composite: { bands: [{ name: 'Red', from: 'image' }, { name: 'S2 SWIR1', from: 'Sentinel-2' }], satellite: { bands: [{ name: 'SWIR1' }, { name: 'SWIR2' }] } } };
      const ctx0 = await PV._ai.session(base);
      localStorage.setItem(ctx0.storeKey, JSON.stringify({ P2: { label: 'Tree', confidence: 'high', note: '', ts: '2026-12-01T10:00:00.000Z', order: 1 } }));
      localStorage.setItem(ctx0.storeKey + ':ai', JSON.stringify({ requests: 1, cost_usd: 0.0123 }));
      await PV.aiInterp.prepare();
      const st = PV.aiInterp.state(), c = T.ctx(), out = { base, tag: T.imageTag(PV.state.R), swir: T.imageTag(swir), none: T.imageTag(PV.state.R.base), id: st.id, label: c.labels.P2 && c.labels.P2.label, cost: st.cost, old: localStorage.getItem(ctx0.storeKey), key: c.storeKey };
      [c.storeKey, c.storeKey + ':ai', c.storeKey + ':repl', c.storeKey + ':zoom'].forEach((k) => localStorage.removeItem(k));
      return out;
    });
    check(ids.tag === 's2-7bands' && ids.swir === 's2swir' && ids.none === '' && ids.id === ids.base + '-s2-7bands', 'AI interpreter id with what it saw: ' + ids.id + ' (SWIR 1 and 2 alone: ' + ids.base + '-' + ids.swir + '; the image alone: no tag)');
    check(ids.label === 'Tree' && ids.cost === 0.0123 && ids.old === null && ids.key.endsWith(':' + ids.base + '-s2-7bands'), 'labels and costs of an AI run made before 0.4.2 (id without the tag) move to the new id in this browser');
    ck = await checksText(p);
    check(!/mixes your bands/.test(ck), 'without the index view the warning goes');
    await E(p, 'window.__dl = []; PV.download = (name, text) => window.__dl.push({name, text})');
    await p.click('#psave'); await sleep(200);
    const proj = JSON.parse(await E(p, 'window.__dl[0].text'));
    const c = proj.raster.composite;
    fs.writeFileSync(DIR + '/project_mock.json', JSON.stringify(asSent(proj), null, 2));
    check(proj.for_role === 'interpreter' && proj.made_by && proj.made_by.role === 'coordinator' && /^[0-9a-f]{16}$/.test(proj.made_by.browser), 'the project file says it is for interpreters and was made by a coordinator in this browser (a random mark: ' + (proj.made_by && proj.made_by.browser) + ')');
    check(!!c && c.kind === 'composite' && c.base.fingerprint === base0.fp && c.base.name === 'base_utm35.tif' && c.resampling === 'bilinear' && /^[0-9a-f]{64}$/.test(c.satellite_sha256) && !proj.raster.source,
      'project file: raster.composite with the fingerprint of the own image, the method and the satellite checksum (no raster.source)');
    check(c && c.target_grid.width === 600 && c.target_grid.height === 500 && c.target_grid.pixel[0] === 0.5 && c.target_grid.crs.code === '32635' && c.bands.length === 10 && c.bands[8].name === 'S2 SWIR1' && c.bands[8].native_pixel === 20 && c.bands[0].from === 'image',
      'the target grid and the band list');
    check(c && c.satellite.bands.every((b) => /^https:\/\/e84-mock\./.test(b.href) && !b.href.includes('?') && b.window.length === 4 && b.file_origin[0] === 459960) && c.satellite.credit === 'Contains modified Copernicus Sentinel data 2025' && c.satellite.bands[5].scale === 0.0001,
      'the satellite source: plain addresses, windows of the files, scale and offset, credit');
    await p.click('#startBtn'); await W(p, 'document.getElementById("s-label").classList.contains("on") && !document.querySelector("#rows .ld") && document.querySelectorAll("#rows canvas").length', 60000).catch(() => {});
    // The chips can redraw once more right after the first draw, so wait for the settled state again instead of sampling it once.
    check(await W(p, 'document.getElementById("s-label").classList.contains("on") && !document.querySelector("#rows .ld") && document.querySelectorAll("#rows canvas").length', 30000).then(() => true, () => false), 'labelling starts and the chips draw');
    /* 0.4.2: "At the point" shows the satellite bands as reflectance, as the AI gets them */
    const atp = await E(p, async () => {
      const S = PV.state, b = S.roles.indexOf('SWIR1'), i = S.order.findIndex((id) => Number.isFinite(S.byId.get(id).vals[b]));
      S.I = i; await PV._test.showPoint();
      const q = S.byId.get(S.order[i]);
      return { line: document.getElementById('vals').innerText.replace(/\s+/g, ' '), want: 'SWIR1 ' + PV.fmt(q.vals[b] * 0.0001 - 0.1), raw: 'SWIR1 ' + PV.fmt(q.vals[b]), nir: 'NIR ' + PV.fmt(q.vals[S.roles.indexOf('NIR')]), ai: PV.aiGrid.valuesText(S.roles, q.vals, (x) => PV.raster.isND(S.R, x), S.R) };
    });
    check(atp.line.includes(atp.want) && !atp.line.includes(atp.raw) && atp.line.includes(atp.nir), '"At the point" shows the satellite bands as reflectance, own bands as stored: "' + atp.line + '" (the AI gets: ' + atp.ai + ')');
    await sleep(500); await shot(p, 'mock_labelling');
    const rec = JSON.parse(await E(p, 'PV._test.recordJson()'));
    check(rec.project.raster.composite && rec.project.raster.composite.satellite_sha256 === c.satellite_sha256 && rec.project.raster.fingerprint === proj.raster.fingerprint, 'the record keeps raster.composite');
    /* the report line */
    const rep = await E(p, () => PV.report ? PV.report.imageryText(JSON.parse(window.__dl[0].text).raster) : null);
    let repLine = rep;
    if (repLine == null) { const q = await openPage('compare.html', true); repLine = await E(q, (r) => PV.report.imageryText(r), proj.raster); await q.close(); }
    check(/^base_utm35\.tif with 7 bands of Sentinel-2 L2A Collection 1, item S2A_T35SMD_20251010T090719_L2A, 10 Oct 2025, Earth Search \(Element 84\) added: Blue, Red edge 1, Red edge 2, Red edge 3, NIR narrow, SWIR 1, SWIR 2 \(10 m and 20 m pixels\), resampled by bilinear onto the 50 cm pixels of the image; satellite checksum [0-9a-f]{12}$/.test(repLine || ''), 'report "Imagery the interpreter saw": ' + repLine);
    /* continuing the saved project from the start page: open the own image, then Load the bands */
    await E(p, 'PV.go("start")'); await sleep(300);
    await p.click('[data-resume]'); await W(p, 'document.getElementById("s-setup").classList.contains("on")'); await sleep(200);
    check(await E(p, '!!document.getElementById("cmpLoad") && !document.getElementById("cmpLoadGo") && /First open your copy of base_utm35\\.tif below\\./.test(document.getElementById("stepBody").innerText)'), 'continuing: step 1 says to open the own image first');
    await (await p.$('#rfile')).uploadFile(BASE35); await W(p, '!!document.getElementById("cmpLoadGo")');
    /* the coordinator adds other bands (another method) to the right image: the card still offers Load the bands */
    await E(p, async (sat) => { const S = PV.state, R2 = await PV.composite.build(S.R, S.rasterCrs, sat, 'nearest'); await PV.stacState.ctx.open(R2); }, proj.raster.composite.satellite);
    await W(p, 'PV.state.R && PV.state.R.composite', 60000); await sleep(200);
    const other = await E(p, '({go: !!document.getElementById("cmpLoadGo"), msg: (document.getElementById("cmpLoadMsg") || {}).textContent || "", pri: [...document.querySelectorAll("#stepBody .btn.pri")].map((b) => b.innerText)})');
    check(other.go && !other.msg && other.pri.length === 1 && other.pri[0] === 'Load the bands', 'continuing with other bands on the right image: Load the bands, no "This is not" (' + JSON.stringify(other) + ')');
    await p.click('#cmpLoadGo'); await W(p, 'PV.state.R && PV.state.R.composite && PV.state.R.fingerprint === ' + JSON.stringify(proj.raster.fingerprint), 120000);
    await (await p.$('#pfile')).uploadFile(PTS).catch(async () => { await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); });
    await W(p, 'PV.state.step === 5', 30000).catch(() => {});
    check(await E(p, 'PV.state.step === 5 && PV.state.R.fingerprint === ' + JSON.stringify(proj.raster.fingerprint)), 'continuing: the bands load again and it goes on to Session');

    /* 5. a different system: the own image in UTM 34N (mesh, error check), checked against an exact transform per pixel */
    const q = await coordinator(BASE34, null, true);
    await findScene(q); await addBands(q);
    const c34 = await E(q, async () => {
      const R = PV.state.R; if (!R || !R.composite) return { msg: (document.getElementById('stacMsg') || {}).textContent };
      const s35 = PV.crs.fromEpsg(32635), tr = PV.crs.transformer(PV.state.rasterCrs, s35), out = { W: R.W, H: R.H, method: R.composite.resampling, mesh: null };
      /* the mesh against the exact transform over a chip-sized window */
      const X = new Float64Array(160).map((_, i) => R.origin[0] + (100 + i + 0.5) * R.res[0]), Y = new Float64Array(160).map((_, j) => R.origin[1] + (60 + j + 0.5) * R.res[1]);
      const m = R._mesh(X, Y); let err = 0;
      for (let j = 0; j < 160; j += 7) for (let i = 0; i < 160; i += 7) { const e = tr(X[i], Y[j]); err = Math.max(err, Math.abs(e[0] - m.XS[j * 160 + i]), Math.abs(e[1] - m.YS[j * 160 + i])); }
      out.mesh = { step: m.step || 1, exact: !!m.exact, err };
      const nb = R.base.nb, sw = nb + R.composite.satellite.bands.findIndex((b) => b.name === 'SWIR1');      // Blue is the first satellite band
      const d = await R.img.readRasters({ samples: [nb, sw, 0] });
      out.vals = { blue: Array.from(d[0], (x) => (Number.isNaN(x) ? null : x)), swir: Array.from(d[1], (x) => (Number.isNaN(x) ? null : x)), base: Array.from(d[2].slice(0, 1)) };
      out.centres = []; for (let j = 0; j < R.H; j += 13) for (let i = 0; i < R.W; i += 11) { const e = tr(R.origin[0] + (i + 0.5) * R.res[0], R.origin[1] + (j + 0.5) * R.res[1]); out.centres.push([i, j, e[0], e[1]]); }
      return out;
    });
    if (c34.vals) {
      check(c34.method === 'bilinear' && c34.mesh.err < 1e-6 && !c34.mesh.exact, 'other system: proj4 on a mesh every ' + c34.mesh.step + ' pixels, largest error against the exact transform ' + c34.mesh.err.toExponential(1) + ' m');
      let bad = 0, n = 0, worst = 0;
      for (const [i, j, X, Y] of c34.centres) {
        const k = j * c34.W + i, eB = refValue(G10, f10, 0, (X - G10.x0) / 10, (G10.y0 - Y) / 10, 'bilinear'), eS = refValue(G20, f20, 8, (X - G20.x0) / 20, (G20.y0 - Y) / 20, 'bilinear');
        const aB = num(c34.vals.blue[k]), aS = num(c34.vals.swir[k]); n++;
        if (!same(aB, eB, 2e-3) || !same(aS, eS, 2e-3)) bad++;
        if (Number.isFinite(aB) && Number.isFinite(eB)) worst = Math.max(worst, Math.abs(aB - eB));
      }
      check(bad === 0, 'other system: ' + n + ' pixels equal the reference with an exact transform per pixel (largest difference ' + worst.toExponential(1) + ' DN)' + (bad ? ', ' + bad + ' differ' : ''));
    } else check(false, 'other system: the bands were not added: ' + c34.msg);
    await shot(q, 'mock_utm34_step1');

    /* 6. the data for tests/composite_gdal_check.py: the satellite windows and the page's values on both grids, for each method */
    const dump = await E(p, async (b34) => {
      const b64 = (a) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
      const R = PV.state.R, cases = [];
      const one = async (name, Rc, crs) => {
        const c = { name, grid: { crs: crs.code, origin: Rc.origin, res: Rc.res, W: Rc.W, H: Rc.H }, sat: Rc._sat.map((s) => ({ name: s.name, w: s.w, h: s.h, origin: [s.ox + s.c0 * s.rx, s.oy + s.r0 * s.ry], res: [s.rx, s.ry], nodata: s.nd, crs: 32635, dtype: s.data.constructor.name, data: b64(s.data) })), methods: {} };
        const base = await Rc.img.readRasters({ samples: Array.from({ length: Rc.base.nb }, (_, i) => i) });
        const mask = new Uint8Array(Rc.W * Rc.H); for (let k = 0; k < mask.length; k++) mask[k] = PV.raster.pixelIsNoData(Rc.base, base.map((a) => a[k])) ? 1 : 0;
        c.mask = b64(mask);
        for (const m of ['nearest', 'bilinear', 'cubic']) {
          const Rm = await PV.composite.build(Rc.base, crs, Rc.composite.satellite, m), d = await Rm.img.readRasters({ samples: [Rc.base.nb, Rc.base.nb + 5] });
          c.methods[m] = d.map(b64);
        }
        c.bands = [Rc.composite.satellite.bands[0].name, Rc.composite.satellite.bands[5].name];
        return c;
      };
      cases.push(await one('utm35', R, PV.state.rasterCrs));
      /* coarser targets on a stand-in for an own image: 25 m pixels (10 m band: scaled kernel; 20 m band: the 2 x 2 and
         4 x 4 formulas, as GDAL above half a source pixel per pixel) and 50 m pixels (both scaled), over the same place */
      const px = { bands: R._sat, sha: R.satSha };
      for (const [name, p0, W, H] of [['coarse25', 25, 8, 10], ['coarse50', 50, 5, 6]]) {
        const ox = 459985, oy = 4335015, fake = { nb: 1, names: ['x'], W, H, origin: [ox, oy], res: [p0, -p0], px: p0, py: p0, bbox: [ox, oy - H * p0, ox + W * p0, oy], dtype: 'Float32', nodata: null, isFloat: true, fill: NaN, ovr: [], name: name + '.tif', fingerprint: name, tiled: true, tileW: 256, tileH: 256,
          img: { getWidth: () => W, getHeight: () => H, readRasters: async (o) => { const ow = (o && o.width) || ((o && o.window) ? o.window[2] - o.window[0] : W), oh = (o && o.height) || ((o && o.window) ? o.window[3] - o.window[1] : H); return [new Float32Array(ow * oh).fill(1)]; } } };
        const cc = { name, grid: { crs: '32635', origin: [ox, oy], res: [p0, -p0], W, H }, sat: cases[0].sat, mask: b64(new Uint8Array(W * H)), methods: {}, bands: cases[0].bands };
        for (const m of ['nearest', 'bilinear', 'cubic']) { const Rm = PV.composite.make(fake, PV.state.rasterCrs, R.composite.satellite, m, px), d = await Rm.img.readRasters({ samples: [1, 6] }); cc.methods[m] = d.map(b64); }
        cases.push(cc);
      }
      return cases;
    });
    const dump34 = await E(q, async () => {
      const b64 = (a) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
      const Rc = PV.state.R, crs = PV.state.rasterCrs;
      const c = { name: 'utm34', grid: { crs: crs.code, origin: Rc.origin, res: Rc.res, W: Rc.W, H: Rc.H }, sat: Rc._sat.map((s) => ({ name: s.name, w: s.w, h: s.h, origin: [s.ox + s.c0 * s.rx, s.oy + s.r0 * s.ry], res: [s.rx, s.ry], nodata: s.nd, crs: 32635, dtype: s.data.constructor.name, data: b64(s.data) })), methods: {}, mask: b64(new Uint8Array(Rc.W * Rc.H)) };
      const k = Rc.composite.satellite.bands.findIndex((b) => b.name === 'SWIR1');
      for (const m of ['nearest', 'bilinear', 'cubic']) { const Rm = await PV.composite.build(Rc.base, crs, Rc.composite.satellite, m), d = await Rm.img.readRasters({ samples: [Rc.base.nb, Rc.base.nb + k] }); c.methods[m] = d.map(b64); }
      c.bands = [Rc.composite.satellite.bands[0].name, Rc.composite.satellite.bands[k].name];
      return c;
    });
    fs.writeFileSync(DIR + '/gdal_input.json', JSON.stringify({ cases: dump.concat([dump34]) }));
    check(dump.length === 3 && dump34.methods.cubic.length === 2, 'wrote ' + DIR + '/gdal_input.json for tests/composite_gdal_check.py (4 grids x 3 methods x 2 bands)');
    await q.close(); await p.close();

    /* 7. an interpreter: the project, then the own image, then Load the bands */
    p = await openPage(null, true);
    await (await p.$('#projFile')).uploadFile(DIR + '/project_mock.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")'); await sleep(200);
    const card0 = await E(p, '({card: (document.getElementById("cmpLoad") || {}).innerText, go: !!document.getElementById("cmpLoadGo"), body: document.getElementById("stepBody").innerText, pri: document.querySelectorAll("#stepBody .btn.pri").length, entry: !!document.getElementById("stacOpen")})');
    check(/This project adds satellite bands to your image/.test(card0.card || '') && /Sentinel-2A, 10 Oct 2025: Blue, Red edge 1, Red edge 2, Red edge 3, NIR narrow, SWIR 1, SWIR 2, by bilinear, from Earth Search \(Element 84\)\./.test(card0.card || '') && !card0.go && /First open your copy of base_utm35\.tif below\./.test(card0.body) && card0.pri === 0 && !card0.entry,
      'interpreter: one card, says to open the own image first; no main button yet, no search');
    await shot(p, 'mock_interp_card');
    await (await p.$('#rfile')).uploadFile(BASE34); await W(p, '!!PV.state.R'); await sleep(200);
    check(/This is not base_utm35\.tif of the project: its size, bands or position differ\. Open base_utm35\.tif\./.test(await E(p, '(document.getElementById("cmpLoadMsg") || {}).textContent || ""')), 'another image: the card says which file to open');
    await (await p.$('#rfile')).uploadFile(BASE35); await W(p, '!!document.getElementById("cmpLoadGo")'); await sleep(200);
    ck = await checksText(p);
    check(/pend: Load the satellite bands Press Load the bands in step 1\./.test(ck) && !/Not the project raster/.test(ck) && (await E(p, 'document.querySelectorAll("#stepBody .btn.pri").length')) === 1, 'the own image open: Load the bands is the one main button; the checks say to press it (no "Not the project raster")');
    check(await E(p, '!PV.state.idxUp && PV.state.stretchState !== "running"') && !/Index views/.test(ck), 'the own image alone starts no new stretch and no remark on the index views: it waits for its satellite bands');
    await p.click('#cmpLoadGo'); await W(p, '(PV.state.R && PV.state.R.composite) || document.getElementById("cmpLoadMsg")', 120000);
    const I = await E(p, '({fp: PV.state.R.fingerprint, sha: PV.state.R.satSha, roles: PV.state.roles, card: !!document.getElementById("cmpLoad"), toast: document.getElementById("toast").textContent})');
    check(I.fp === proj.raster.fingerprint && I.sha === c.satellite_sha256 && JSON.stringify(I.roles) === JSON.stringify(proj.roles) && !I.card, 'interpreter: the same fingerprint, satellite checksum and roles; the card goes');
    await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built'); await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    await step(p, 5); await p.type('#iid', 'interp-01'); await sleep(300);
    check(await E(p, '!document.getElementById("startBtn").disabled'), 'interpreter: Start labelling opens');
    check(await E(p, '!PV.state.idxUp && Math.abs(PV.state.stretch.view.ndvi[0] - ' + proj.stretch.index.ndvi[0] + ') < 1e-12'), 'interpreter: the index stretch of the project, with nothing to compute again');
    await p.close();
    /* a project of 0.4.8 with satellite bands: its index views are stretched again; the line about it shows only when an index view in use changed */
    for (const [views, said] of [[['rgb', 'cir', 'ndvi'], false], [['rgb', 'ndvi', 'nbr'], true]]) {
      const old = JSON.parse(JSON.stringify(asSent(proj))); delete old.index_values; old.version = '0.4.8'; old.views = views;
      old.stretch = { band: old.stretch.band, view: Object.assign({}, old.stretch.index, { nbr: [-0.999, -0.998] }), lo: old.lo, hi: old.hi, how: old.stretch.how };
      fs.writeFileSync(DIR + '/project_mock_048.json', JSON.stringify(old, null, 2));
      p = await openPage(null, true);
      await (await p.$('#projFile')).uploadFile(DIR + '/project_mock_048.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
      await (await p.$('#rfile')).uploadFile(BASE35); await W(p, '!!document.getElementById("cmpLoadGo")'); await sleep(200);
      const before = await checksText(p);
      await p.click('#cmpLoadGo'); await W(p, 'PV.state.R && PV.state.R.composite && PV.state.stretchState === "done" && !!PV.state.stretch', 120000); await sleep(300);
      ck = await checksText(p);
      const o = await E(p, () => ({ v: PV.state.stretch.view, up: PV.state.idxUp && PV.state.idxUp.kind, val: (() => { const S = PV.state; return PV.views.indexHow(PV.views.byKey('ndvi'), S.roles, S.R).how + ' ' + PV.views.indexHow(PV.views.byKey('nbr'), S.roles, S.R).how; })() }));
      check(o.up === 'earlier' && o.val === 'file mixed' && Math.abs(o.v.ndvi[0] - proj.stretch.index.ndvi[0]) < 1e-12 && Math.abs(o.v.nbr[0] - proj.stretch.index.nbr[0]) < 1e-12 && !/Index views now/.test(before) && /Index views now come from reflectance/.test(ck) === said,
        'a project of 0.4.8 with the views ' + views.join(', ') + ': the index stretch is that of today (NDVI of the own bands as it was, NBR new), and ' + (said ? 'one line says so' : 'no line, because no index view in use changed'));
      await p.close();
    }
    /* the provider changed one pixel */
    mock.changed = true;
    p = await openPage(null, true);
    await (await p.$('#projFile')).uploadFile(DIR + '/project_mock.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
    await (await p.$('#rfile')).uploadFile(BASE35); await W(p, '!!document.getElementById("cmpLoadGo")');
    await p.click('#cmpLoadGo'); await W(p, '!!document.getElementById("cmpLoadMsg")', 120000);
    const mm = await E(p, '({m: document.getElementById("cmpLoadMsg").textContent, comp: !!PV.state.R.composite, go: !!document.getElementById("cmpLoadGo"), pri: document.querySelectorAll("#stepBody .btn.pri").length})');
    ck = await checksText(p);
    check(mm.m === 'The satellite bands differ from the ones the project was set up with (the provider changed the files). Ask the coordinator.' && !mm.comp && /fail: Not the project satellite bands/.test(ck), 'one changed satellite pixel: "' + mm.m + '", and a failed check');
    check(!mm.go && mm.pri === 0, 'then Load the bands goes away (pressing it would fail the same way); no primary button');
    await shot(p, 'mock_interp_changed');
    await p.close();
    mock.changed = false;
    /* a band that cannot be read */
    mock.failBand = 'swir16';
    p = await openPage(null, true);
    await (await p.$('#projFile')).uploadFile(DIR + '/project_mock.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
    await (await p.$('#rfile')).uploadFile(BASE35); await W(p, '!!document.getElementById("cmpLoadGo")');
    await p.click('#cmpLoadGo'); await W(p, '!!document.getElementById("cmpLoadMsg")', 120000);
    const lf = await E(p, 'document.getElementById("cmpLoadMsg").textContent');
    check(lf === 'Satellite band SWIR 1 could not be read. Press Load the bands again.' && (await E(p, '!!document.getElementById("cmpLoadGo")')), 'load failure, one short message and the button to try again: "' + lf + '"');
    await p.close();
    mock.failBand = '';

    /* 8. Resolve disagreements (compare.html): the project file and the own image give the composite again */
    p = await openPage('compare.html', true);
    const rs = await E(p, () => { try { PV.aiJudge.open(); return !!document.getElementById('rsFiles'); } catch (e) { return 'error ' + e.message; } });
    if (rs === true) {
      await (await p.$('#rsFiles')).uploadFile(DIR + '/project_mock.json', BASE35);
      await W(p, '(PV.aiJudge._test.J.R && PV.aiJudge._test.J.R.composite) || PV.aiJudge._test.J.fileErr', 120000).catch(() => {});
      const J = await E(p, '({fp: PV.aiJudge._test.J.R && PV.aiJudge._test.J.R.fingerprint, err: PV.aiJudge._test.J.fileErr})');
      check(J.fp === proj.raster.fingerprint && !J.err, 'Resolve disagreements: the own image with the project file gives the same composite' + (J.err ? ': ' + J.err : ''));
    } else check(false, 'Resolve disagreements could not be opened: ' + rs);
    await p.close();
    /* the raster first, the project records later in step 2 (the order the page itself suggests): the check runs then */
    const DEMO = ROOT + '/demo', RS = DIR + '/resolve', csvs = [], recs = [];
    fs.mkdirSync(RS, { recursive: true });
    for (const k of ['A', 'B']) {
      const r = JSON.parse(fs.readFileSync(DEMO + '/synthetic_record_interp-' + k + '.json', 'utf8'));
      for (const key of ['raster', 'roles', 'views', 'mags', 'chipPx', 'stretch', 'lo', 'hi']) r.project[key] = proj[key];
      fs.writeFileSync(RS + '/synthetic_record_interp-' + k + '.json', JSON.stringify(r)); fs.writeFileSync(RS + '/synthetic_labels_interp-' + k + '.csv', fs.readFileSync(DEMO + '/synthetic_labels_interp-' + k + '.csv'));
      csvs.push(RS + '/synthetic_labels_interp-' + k + '.csv'); recs.push(RS + '/synthetic_record_interp-' + k + '.json');
    }
    async function rasterFirst(raster) {
      const q = await openPage('compare.html', true), JS = 'PV.aiJudge._test.J';
      await (await q.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(q, 'PV.cmpState.map || PV.cmpState.mapErr');
      await q.click('[data-step="1"]'); await sleep(200);
      await (await q.$('#lfile')).uploadFile(...csvs); await sleep(1500);
      await W(q, '!!document.querySelector("[data-resolve]")', 30000);
      await q.click('[data-resolve]'); await W(q, 'document.querySelector("#s-resolve.on")', 5000); await sleep(200);
      await (await q.$('#rsFiles')).uploadFile(raster); await W(q, '!!' + JS + '.R && !' + JS + '.loading', 60000);
      const warn = await E(q, '(document.querySelector("#rsBody .note.warn") || {}).textContent || ""');
      await q.click('#rsBack'); await sleep(300);
      await q.click('[data-step="1"]'); await sleep(200);
      await (await q.$('#lfile')).uploadFile(...recs); await sleep(1500);
      await W(q, '!!document.querySelector("[data-resolve]")', 30000);
      await q.click('[data-resolve]'); await W(q, 'document.querySelector("#s-resolve.on")', 5000);
      await W(q, '!' + JS + '.verifying && !' + JS + '.loading && ((' + JS + '.R && ' + JS + '.okR === ' + JS + '.R) || !!' + JS + '.fileErr)', 120000).catch(() => {});
      await sleep(300);
      const r = await E(q, '({fp: ' + JS + '.R && ' + JS + '.R.fingerprint, comp: !!(' + JS + '.R && ' + JS + '.R.composite), err: ' + JS + '.fileErr, shown: (document.querySelector("#rsBody .err") || {}).textContent || ""})');
      r.warn = warn; await q.close(); return r;
    }
    const o1 = await rasterFirst(BASE35);
    check(/^Add a project record in step 2, or drop the project file here, to draw the points\.$/.test(o1.warn) && o1.comp && o1.fp === proj.raster.fingerprint && !o1.err,
      'Resolve, the own image before the records: once the records are in, the satellite bands are added (the same composite)' + (o1.err ? ': ' + o1.err : ''));
    const o2 = await rasterFirst(BASE34);
    check(o2.shown === 'This is not the raster of the project. Open base_utm35.tif.' && !o2.comp, 'Resolve, another image before the records: refused once the records are in: "' + o2.shown + '"');
  }

  /* ======================= LIVE ======================= */
  if ((MODE === 'live' || MODE === 'all') && !process.env.PV_DRONE) console.log('LIVE skipped: set PV_DRONE to your own drone image (a GeoTIFF), and PV_DRONE_POINTS to its points.');
  else if (MODE === 'live' || MODE === 'all') {
    const DRONE = process.env.PV_DRONE.replace(/\\/g, '/');
    const DPTS = (process.env.PV_DRONE_POINTS || ROOT + '/local/owntest_2026-12-15/map_7band_ovr_sample_interpreters.csv').replace(/\\/g, '/');
    const LOUT = (process.env.PV_LIVE_OUT || ROOT + '/local/owntest_2026-12-16/composite/live').replace(/\\/g, '/');
    fs.mkdirSync(LOUT, { recursive: true });
    console.log('LIVE (Earth Search; the drone image ' + DRONE + ')');
    const t0 = Date.now();
    const p = await coordinator(DRONE, DPTS, false);
    await step(p, 3); await W(p, 'PV.state.check.state === "done"', 600000);
    const before = await E(p, '({inside: PV.state.check.inside.length, nodata: PV.state.check.nodata.length})');
    await step(p, 0);
    /* time per point, the image alone: the three chips of every point on valid pixels, nothing cached */
    const timeChips = (pg) => E(pg, async () => {
      const R = PV.state.R, mags = PV.state.mags, pts = PV.state.check.inside, ms = [];
      for (const q of pts) { const t = performance.now(); await Promise.all(mags.map((m) => PV.raster.readChip(R, q.col, q.row, m, 160))); ms.push(performance.now() - t); }
      ms.sort((a, b) => a - b);
      return { n: ms.length, mean: ms.reduce((a, b) => a + b, 0) / ms.length, median: ms[Math.floor(ms.length / 2)], max: ms[ms.length - 1] };
    });
    const tBase = await timeChips(p);
    console.log('   the image alone: ' + tBase.n + ' points, mean ' + tBase.mean.toFixed(0) + ' ms, median ' + tBase.median.toFixed(0) + ' ms, max ' + tBase.max.toFixed(0) + ' ms per point (3 chips)');
    const found = await findScene(p, 'S2A_T35SMD_20251010T090719_L2A');
    const scene = await E(p, '(PV.stacState.item || {}).id || ""');
    check(found || !!scene, 'Sentinel-2 over the footprint: ' + (scene || (await msg(p))));
    const st = await E(p, () => ({ ticked: [...document.querySelectorAll('[data-b]')].filter((c) => c.checked).map((c) => c.parentElement.textContent.trim()), est: (document.getElementById('stacEst') || {}).textContent, mode: PV.stacState.areaMode }));
    console.log('   area ' + st.mode + ', ticked: ' + st.ticked.join(', ') + '; ' + st.est);
    await E(p, () => { document.getElementById('stacOpts').open = true; });
    await shot(p, 'live_stage3');
    let t1 = Date.now(); await addBands(p);
    const R = await E(p, '(() => { const R = PV.state.R; return R && R.composite ? {name: R.name, nb: R.nb, names: R.names, roles: PV.state.roles, views: PV.state.views, windows: R.composite.satellite.bands.map((b) => b.name + " " + (b.window[2] - b.window[0]) + "x" + (b.window[3] - b.window[1])), sha: R.satSha} : {msg: (document.getElementById("stacMsg") || {}).textContent}; })()');
    check(!!R.nb, 'the drone image takes the Sentinel-2 bands in ' + ((Date.now() - t1) / 1000).toFixed(1) + ' s: ' + (R.name || R.msg) + (R.windows ? ' (' + R.windows.join(', ') + ')' : ''));
    if (R.nb) {
      console.log('   roles ' + R.roles.join(', ') + '; views ' + R.views.join(', '));
      await step(p, 3); await W(p, 'PV.state.check.state === "done"', 600000);
      const after = await E(p, '({inside: PV.state.check.inside.length, nodata: PV.state.check.nodata.length})');
      check(after.inside === before.inside && after.nodata === before.nodata, 'the same ' + after.inside + ' points on valid pixels (' + after.nodata + ' on NoData) as with the image alone');
      await W(p, 'PV.state.map && PV.state.map.status().overlay === "ready"', 120000).catch(() => {});
      await sleep(800); await shot(p, 'live_step4');
      const tComp = await timeChips(p);
      console.log('   with the satellite bands: ' + tComp.n + ' points, mean ' + tComp.mean.toFixed(0) + ' ms, median ' + tComp.median.toFixed(0) + ' ms, max ' + tComp.max.toFixed(0) + ' ms per point (3 chips)');
      const tBase2 = await E(p, async () => {
        const R = PV.state.R.base, mags = PV.state.mags, ms = [];
        for (const q of PV.state.check.inside) { const t = performance.now(); await Promise.all(mags.map((m) => PV.raster.readChip(R, q.col, q.row, m, 160))); ms.push(performance.now() - t); }
        ms.sort((a, b) => a - b); return { mean: ms.reduce((a, b) => a + b, 0) / ms.length, median: ms[Math.floor(ms.length / 2)] };
      });
      console.log('   the image alone again (warm disk cache): mean ' + tBase2.mean.toFixed(0) + ' ms, median ' + tBase2.median.toFixed(0) + ' ms per point');
      /* the check: both read point by point in turns (which one first changes every point), so a busy computer or a cold
         disk slows both alike; timed one after the other, a load in between could fail it (review of 0.4.3) */
      const tPair = await E(p, async () => {
        const R = PV.state.R, B = R.base, mags = PV.state.mags, a = [], b = [];
        const one = async (X) => { const t = performance.now(); await Promise.all(mags.map((m) => PV.raster.readChip(X, q.col, q.row, m, 160))); return performance.now() - t; };
        let q = null, k = 0;
        for (q of PV.state.check.inside) { if (k++ % 2) { b.push(await one(R)); a.push(await one(B)); } else { a.push(await one(B)); b.push(await one(R)); } }
        const med = (v) => v.slice().sort((x, y) => x - y)[Math.floor(v.length / 2)];
        return { alone: med(a), bands: med(b) };
      });
      console.log('   in turns, point by point: median ' + tPair.alone.toFixed(0) + ' ms alone, ' + tPair.bands.toFixed(0) + ' ms with the bands');
      check(tPair.bands <= tPair.alone * 1.5 + 30, 'time per point, read in turns: ' + tPair.bands.toFixed(0) + ' ms with the bands against ' + tPair.alone.toFixed(0) + ' ms alone (median; one after the other: ' + tComp.median.toFixed(0) + ' against ' + Math.min(tBase.median, tBase2.median).toFixed(0) + '-' + Math.max(tBase.median, tBase2.median).toFixed(0) + ' ms)');
      fs.writeFileSync(LOUT + '/timing.json', JSON.stringify({ points: tComp.n, image_alone_cold: tBase, image_alone_warm: tBase2, with_satellite_bands: tComp, in_turns: tPair, scene, windows: R.windows }, null, 2));
      /* chips with the short-wave view */
      await step(p, 4); await (await p.$('#cfile')).uploadFile(ROOT + '/local/classes_lesvos7.json'); await sleep(200);
      await E(p, () => { PV.state.viewsTouched = true; PV.state.views = ['rgb', 'cir', 'swir'].filter((k) => PV.views.available(PV.state.roles).some((v) => v.k === k)); });
      await step(p, 5); await W(p, 'PV.state.stretchState === "done"', 600000); await p.type('#iid', 'coord-live');
      await E(p, 'window.__dl = []; PV.download = (name, text) => window.__dl.push({name, text})');
      await p.click('#psave'); await sleep(300);
      const proj = await E(p, 'window.__dl[0] && window.__dl[0].text');
      if (proj) fs.writeFileSync(LOUT + '/project_live.json', proj);
      await p.click('#startBtn'); await W(p, 'document.getElementById("s-label").classList.contains("on")', 60000);
      for (let k = 0; k < 4; k++) {
        await W(p, '!document.querySelector("#rows .ld") && document.querySelectorAll("#rows canvas").length', 120000).catch(() => {});
        await sleep(600); await p.screenshot({ path: LOUT + '/live_chips_' + (k + 1) + '.png' });
        await p.screenshot({ path: DIR + '/live_chips_' + (k + 1) + '.png' });
        await E(p, () => { const S = PV.state; S.I = (S.I + 1) % S.order.length; PV._test.showPoint(); });
      }
      check(await E(p, 'document.querySelectorAll("#rows canvas[data-v=swir]").length >= 3'), 'chips with the short-wave false colour view (SWIR2 from Sentinel-2, NIR and Red from the drone): ' + LOUT + '/live_chips_*.png');
    }
    await p.close();
    console.log('   live part took ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  }

  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
