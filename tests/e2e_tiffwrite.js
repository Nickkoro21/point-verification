// Point Verification: "Save a copy as GeoTIFF" (js/tiffwrite.js) and the copy standing for the project image. AGPL-3.0-or-later
// Usage: node tests/e2e_tiffwrite.js [mock|live|all]      (default all; needs puppeteer-core and Edge or Chrome)
//   mock  no network. (1) Synthetic rasters of every data type written and read back with js/raster.js: same pixels,
//         grid, coordinate system, NoData, band names; clear messages for what cannot be saved. (2) A mocked
//         Sentinel-2 image from Find imagery: the link under the Raster step and in the checks, the file it saves,
//         the copy opened again. (3) An interpreter on index.html opens the copy instead of loading the image again;
//         a copy with one other pixel gives "Not the project image". (4) compare.html, Resolve disagreements: the copy
//         is accepted as the project image, the wrong copy and another raster are refused with the Load button kept.
//   live  one small Sentinel-2 area on Lesvos from Earth Search (3 x 3 km, 5 bands), saved and read back.
// Every saved file and its source pixels (band-sequential .raw) go to tests/_shots/tiffwrite/, listed in manifest.json
// for the cross-check with GDAL: tests/tiffwrite_gdal_check.py.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const MODE = (process.argv[2] || 'all').toLowerCase();
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = ROOT + '/tests/_shots', DIR = OUT + '/tiffwrite';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CLS = DEMO + '/classes_demo.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* the project file as an interpreter gets it: saved in another browser, whose mark differs from this one (0.4.2) */
const asSent = (pr) => Object.assign({}, pr, { made_by: Object.assign({}, pr.made_by, { browser: 'f0f0f0f0f0f0f0f0' }) });
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
fs.mkdirSync(DIR, { recursive: true });
/* the files of an earlier run of this test (only its own kinds, only in its own folder) */
for (const f of fs.readdirSync(DIR)) if (/\.(tif|raw|json|csv|crdownload)$/.test(f)) fs.rmSync(DIR + '/' + f);
const MANIFEST = DIR + '/manifest.json';
const manifest = { cases: [] };
const saveManifest = () => fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));

/* ---------------- points (demo points, UTM 35N, crs column) ---------------- */
const demoPts = fs.readFileSync(DEMO + '/points_demo_utm.csv', 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
function writePts(name, x0, x1, y0, y1) {
  const rows = demoPts.filter((r) => +r[1] >= x0 && +r[1] <= x1 && +r[2] >= y0 && +r[2] <= y1);
  fs.writeFileSync(DIR + '/' + name, 'point_id,x,y,crs\n' + rows.map((r) => [r[0], r[1], r[2], 'EPSG:32635'].join(',')).join('\n') + '\n');
  return { file: DIR + '/' + name, n: rows.length };
}
const PTS_MOCK = writePts('points_mock.csv', 457500, 461500, 4332000, 4336500);
const PTS_LIVE = writePts('points_live.csv', 458300, 460700, 4333300, 4335700);

/* ---------------- mock band files: a tiny GeoTIFF writer (uncompressed strips), as in tests/e2e_stac.js ---------------- */
function tiff({ w, h, data, x0, y0, px, epsg, nodata }) {
  const bps = data.BYTES_PER_ELEMENT, rps = 16, ns = Math.ceil(h / rps), tags = [];
  const short = (v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeUInt16LE(x, 2 * i)); return b; };
  const long = (v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x, 4 * i)); return b; };
  const dbl = (v) => { const b = Buffer.alloc(8 * v.length); v.forEach((x, i) => b.writeDoubleLE(x, 8 * i)); return b; };
  const pix = Buffer.from(data.buffer, data.byteOffset, data.byteLength), geo = [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg];
  tags.push([256, 3, 1, short([w])], [257, 3, 1, short([h])], [258, 3, 1, short([bps * 8])], [259, 3, 1, short([1])], [262, 3, 1, short([1])],
    [273, 4, ns, null], [277, 3, 1, short([1])], [278, 3, 1, short([rps])], [279, 4, ns, long(Array.from({ length: ns }, (_, i) => Math.min(rps, h - i * rps) * w * bps))],
    [284, 3, 1, short([1])], [339, 3, 1, short([1])], [33550, 12, 3, dbl([px, px, 0])], [33922, 12, 6, dbl([0, 0, 0, x0, y0, 0])], [34735, 3, geo.length, short(geo)]);
  if (nodata != null) { const s = Buffer.from(String(nodata) + '\0', 'ascii'); tags.push([42113, 2, s.length, s]); }
  tags.sort((a, b) => a[0] - b[0]);
  const ifdSize = 2 + tags.length * 12 + 4, extras = [];
  let extra = 8 + ifdSize;
  const dataStart = (() => { let e = extra; for (const t of tags) { const len = t[0] === 273 ? 4 * ns : t[3].length; if (len > 4) e += len + (len % 2); } return e; })();
  const offs = Array.from({ length: ns }, (_, i) => dataStart + i * rps * w * bps), ifd = Buffer.alloc(ifdSize);
  ifd.writeUInt16LE(tags.length, 0);
  tags.forEach((t, i) => {
    const val = t[0] === 273 ? long(offs) : t[3], o = 2 + i * 12;
    ifd.writeUInt16LE(t[0], o); ifd.writeUInt16LE(t[1], o + 2); ifd.writeUInt32LE(t[2], o + 4);
    if (val.length <= 4) val.copy(ifd, o + 8);
    else { ifd.writeUInt32LE(extra, o + 8); extras.push(val); if (val.length % 2) extras.push(Buffer.alloc(1)); extra += val.length + (val.length % 2); }
  });
  ifd.writeUInt32LE(0, ifdSize - 4);
  return Buffer.concat([Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]), ifd].concat(extras, [pix]));
}
/* Sentinel-2-like grid around the demo window: 10 m bands value = base + col + 2 row, 20 m bands base + 2 col + 3 row,
   with a NoData (0) corner so the copy keeps NoData pixels too */
const F10 = { x0: 453960, y0: 4340040, w: 1400, h: 1400 }, F20 = { x0: 453960, y0: 4340040, w: 700, h: 700 };
const S2B = [['blue', 10, 1000], ['green', 10, 1100], ['red', 10, 1200], ['nir', 10, 1300], ['rededge1', 20, 2000], ['rededge2', 20, 2100], ['rededge3', 20, 2200], ['nir08', 20, 2300], ['swir16', 20, 2400], ['swir22', 20, 2500]];
const files = new Map();
function s2file(asset) {
  if (files.has(asset)) return files.get(asset);
  const [, px, base] = S2B.find((b) => b[0] === asset), G = px === 10 ? F10 : F20, d = new Uint16Array(G.w * G.h);
  for (let r = 0; r < G.h; r++) for (let c = 0; c < G.w; c++) d[r * G.w + c] = (px === 10 ? base + c + 2 * r : base + 2 * c + 3 * r) % 65536;
  const k = px === 10 ? 1 : 0.5;                                // NoData in a block near the middle of the demo window
  for (let r = Math.round(560 * k); r < Math.round(620 * k); r++) for (let c = Math.round(560 * k); c < Math.round(640 * k); c++) d[r * G.w + c] = 0;
  const b = tiff({ w: G.w, h: G.h, data: d, x0: G.x0, y0: G.y0, px, epsg: 32635, nodata: 0 });
  files.set(asset, b);
  return b;
}
const ES_FILES = 'https://e84-mock.s3.us-west-2.amazonaws.com/';
const ITEM = (() => {
  const assets = { thumbnail: { href: ES_FILES + 'A/thumb.jpg', type: 'image/jpeg' } };
  for (const [a, px] of S2B) assets[a] = { href: ES_FILES + 'A/' + a + '.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized', 'raster:bands': [{ nodata: 0, data_type: 'uint16', spatial_resolution: px, scale: 0.0001, offset: -0.1 }], 'proj:epsg': 32635 };
  return { type: 'Feature', stac_version: '1.0.0', id: 'S2A_T35SMD_20251010T090719_L2A', collection: 'sentinel-2-c1-l2a', bbox: [25.8, 38.7, 27.2, 39.8],
    geometry: { type: 'Polygon', coordinates: [[[25.8, 38.7], [27.2, 38.7], [27.2, 39.8], [25.8, 39.8], [25.8, 38.7]]] },
    properties: { datetime: '2025-10-10T09:09:46.785Z', platform: 'sentinel-2a', 'eo:cloud_cover': 5.2, 'proj:epsg': 32635 }, assets, links: [] };
})();
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPhfDwAEhgHBSyeZ6QAAAABJRU5ErkJggg==', 'base64');
async function handle(req) {
  const url = req.url(), meth = req.method();
  if (/^(file|data|blob):/.test(url)) return req.continue();
  if (meth === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  if (url.startsWith('https://earth-search.aws.element84.com/v1/search')) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify({ type: 'FeatureCollection', features: [ITEM], links: [] }) });
  if (/thumb\.jpg$/.test(url)) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/png' }, CORS), body: PNG1 });
  const m = url.startsWith(ES_FILES) && /\/A\/([a-z0-9]+)\.tif$/.exec(url.split('?')[0]);
  if (m) {
    const f = s2file(m[1]), rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || '');
    if (!rg) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes' }, CORS), body: f });
    const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : f.length - 1, f.length - 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }, CORS), body: f.subarray(a, b + 1) });
  }
  return req.abort('blockedbyclient');                      // basemap tiles and anything else: nothing leaves the test
}

/* ---------------- in the page: helpers ---------------- */
const PAGE_HELPERS = `(() => {
  window.__T = {
    keep(name, blob) { (window.__B = window.__B || {})[name] = blob; },
    async chunk(name, a, b) { const u = new Uint8Array(await window.__B[name].slice(a, b).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); },
    /* the source pixels of a raster, band after band, as written to disk for GDAL */
    async raw(R) { const parts = []; for (let b = 0; b < R.nb; b++) { const a = (await R.img.readRasters({ samples: [b], interleave: false }))[0]; parts.push(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); } return new Blob(parts); },
    /* read a saved file back with js/raster.js and compare it with the raster in memory */
    async compare(R, file) {
      const C = await PV.raster.open(file), fd = C.img.fileDirectory;
      const sha = await PV.tiffwrite.contentSha(C);
      const same = (a, b) => (a === b) || (a !== a && b !== b);
      return { W: C.W === R.W && C.H === R.H, nb: C.nb === R.nb, dtype: C.dtype + '/' + R.dtype, nodata: same(C.nodata, R.nodata) ? 'same' : C.nodata + ' vs ' + R.nodata,
        origin: C.origin[0] === R.origin[0] && C.origin[1] === R.origin[1], res: C.res[0] === R.px && C.res[1] === -(R.py || R.px),
        crs: C.crs && String(C.crs.code), names: JSON.stringify(C.names) === JSON.stringify(R.names), cnames: C.names, fp: C.fingerprint === R.fingerprint,
        sha: sha === R.contentSha, ovr: C.ovr.length + '/' + (R.ovr || []).length, comp: C.compression, tiled: C.tiled && C.tileW === 256 && C.tileH === 256,
        pred: fd.Predictor || 1, planar: fd.PlanarConfiguration, meta: C.img.getGDALMetadata(0), dmeta: C.img.getGDALMetadata() };
    }
  };
})()`;

(async () => {
  /* no --allow-file-access-from-files (see tests/e2e_stac.js): the live part reads the Earth Search bucket */
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: [], defaultViewport: { width: 1440, height: 1000 } });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = [];
  async function openPage(url, mocked) {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errs.push('console: ' + m.text()); });
    const cdp = await p.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DIR.replace(/\//g, '\\') });
    if (mocked) { await p.setRequestInterception(true); p.on('request', (r) => handle(r).catch((e) => console.log('mock error', e.message))); }
    await p.goto(url || 'file:///' + ROOT + '/index.html');
    if (mocked) { await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); }); await p.reload(); }
    await p.evaluate(PAGE_HELPERS);
    return p;
  }
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 150 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(150); };
  const shot = (p, name) => p.screenshot({ path: OUT + '/tiffwrite_' + name + '.png', fullPage: true });
  /* wait until a download is complete on disk */
  async function waitFile(name, size, ms) {
    const f = DIR + '/' + name, t0 = Date.now();
    while (Date.now() - t0 < (ms || 60000)) {
      /* the browser still touches a finished download for a moment (its time stamp), and a File picked before that
         cannot be read: the test works on a copy */
      if (fs.existsSync(f) && fs.statSync(f).size === size) { await sleep(1000); const c = DIR + '/dl_' + name; if (size < 1e9) fs.writeFileSync(c, fs.readFileSync(f)); else fs.copyFileSync(f, c); return c; }
      await sleep(250);
    }
    return null;
  }
  /* a Blob kept in the page (__T.keep) written to disk, in chunks of 8 MB */
  async function pull(p, name) {
    const size = await E(p, (n) => (window.__B && window.__B[n] ? window.__B[n].size : -1), name);
    if (size < 0) return null;
    const fd = fs.openSync(DIR + '/' + name, 'w');
    for (let a = 0; a < size; a += 8e6) fs.writeSync(fd, Buffer.from(await E(p, (n, x, y) => __T.chunk(n, x, y), name, a, Math.min(size, a + 8e6)), 'base64'));
    fs.closeSync(fd);
    await E(p, (n) => { delete window.__B[n]; }, name);
    return DIR + '/' + name;
  }
  /* put a file of the disk into the page as a File (a hidden input) */
  async function fileIn(p, f) {
    await E(p, () => { let i = document.getElementById('__tf'); if (!i) { i = document.createElement('input'); i.type = 'file'; i.id = '__tf'; i.hidden = true; document.body.appendChild(i); } });
    await (await p.$('#__tf')).uploadFile(f);
    await W(p, '(document.getElementById("__tf").files[0] || {}).size === ' + fs.statSync(f).size, 10000);
  }
  async function coordinator(mocked, pts) {
    const p = await openPage(null, mocked);
    await E(p, PAGE_HELPERS);
    await p.click('#pathCoord');
    if (pts) { await step(p, 2); await (await p.$('#pfile')).uploadFile(pts); await W(p, 'PV.state.built && PV.state.crsConfirmed'); await step(p, 0); }
    return p;
  }
  const openPanel = async (p) => { await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacPanel")'); await sleep(200); };
  async function find(p) { await p.click('#stacFind'); await W(p, '!PV.stacState.busy'); await sleep(100); }
  async function useImage(p) { await p.click('#stacUse'); await W(p, '!PV.stacState.busy', 300000); await sleep(300); }
  /* save the raster of the page with the link, wait for the file; returns its name */
  async function saveWithLink(p, sel) {
    await E(p, 'PV.tiffwrite._UI.last = null');
    await p.click(sel);
    await W(p, '!PV.tiffwrite._UI.busy && (PV.tiffwrite._UI.last || PV.tiffwrite._UI.err)', 300000);
    const r = await E(p, '({ name: PV.tiffwrite._UI.last && PV.tiffwrite._UI.last.name, bytes: PV.tiffwrite._UI.last && PV.tiffwrite._UI.last.bytes, checked: PV.tiffwrite._UI.last && PV.tiffwrite._UI.last.checked, err: PV.tiffwrite._UI.err })');
    return r;
  }
  /* write the source pixels for GDAL and add the case to the manifest */
  async function addCase(p, name, tif, expr) {
    const info = await E(p, async (n, ex) => {
      const R = (0, eval)(ex);
      __T.keep(n + '.raw', await __T.raw(R));
      return { dtype: R.dtype, W: R.W, H: R.H, nb: R.nb, gt: [R.origin[0], R.px, 0, R.origin[1], 0, -(R.py || R.px)], epsg: +String(R.crs.code), nodata: R.nodata == null ? null : R.nodata !== R.nodata ? 'nan' : R.nodata,
        names: R.names, overviews: (R.ovr || []).length, predictor: /Float/.test(R.dtype) ? 1 : 2, scale: R.source && R.source.bands ? R.source.bands.map((b) => b.scale) : null, offset: R.source && R.source.bands ? R.source.bands.map((b) => b.offset) : null };
    }, name, expr);
    const raw = await pull(p, name + '.raw');
    check(!!raw && fs.statSync(raw).size === info.W * info.H * info.nb * ({ UInt8: 1, Int8: 1, UInt16: 2, Int16: 2, UInt32: 4, Int32: 4, Float32: 4, Float64: 8 }[info.dtype]), name + ': source pixels written for GDAL (' + (raw ? fs.statSync(raw).size : 0) + ' bytes)');
    manifest.cases.push(Object.assign({ name, tif: path.basename(tif), raw: name + '.raw' }, info));
    saveManifest();
  }

  /* ======================= MOCK ======================= */
  if (MODE === 'mock' || MODE === 'all') {
    console.log('MOCK (no network)');
    /* ---------- 1. synthetic rasters of every data type ---------- */
    let p = await openPage(null, true);
    const CASES = [
      { name: 'u16', dtype: 'UInt16', W: 600, H: 530, nb: 3, epsg: 32635, x0: 455070, y0: 4338210, px: 10, nodata: 0, ovr: true },
      { name: 'i16', dtype: 'Int16', W: 257, H: 256, nb: 2, epsg: 2100, x0: 700000.5, y0: 4350000.25, px: 0.045, nodata: -9999 },
      { name: 'u32', dtype: 'UInt32', W: 300, H: 40, nb: 1, epsg: 3035, x0: 5600000, y0: 1900000, px: 30, nodata: null },
      { name: 'i32', dtype: 'Int32', W: 100, H: 100, nb: 2, epsg: 32634, x0: 700000, y0: 4350000, px: 20, nodata: -2147483648 },
      { name: 'f32', dtype: 'Float32', W: 513, H: 300, nb: 2, epsg: 4326, x0: 26.5, y0: 39.2, px: 0.0001, nodata: 'nan' },
      { name: 'f64', dtype: 'Float64', W: 200, H: 211, nb: 1, epsg: 32635, x0: 455070, y0: 4338210, px: 5, nodata: -9999.5 },
      { name: 'u8', dtype: 'UInt8', W: 1000, H: 700, nb: 4, epsg: 32635, x0: 455070, y0: 4338210, px: 2.5, nodata: 255 },
      /* the interface of a composite (js/composite.js): the user's bands plus satellite bands, no R.source */
      { name: 'cmp', dtype: 'Float32', W: 300, H: 260, nb: 3, epsg: 2100, x0: 700000, y0: 4350000, px: 0.5, nodata: 'nan', composite: true }
    ];
    for (const c of CASES) {
      const r = await E(p, async (c) => {
        const T = { UInt8: Uint8Array, Int8: Int8Array, UInt16: Uint16Array, Int16: Int16Array, UInt32: Uint32Array, Int32: Int32Array, Float32: Float32Array, Float64: Float64Array }[c.dtype];
        const nd = c.nodata === null ? null : c.nodata === 'nan' ? NaN : c.nodata;   // NaN does not pass through evaluate()
        const val = (b, x, y) => {
          switch (c.dtype) {
            case 'UInt16': return (b * 7919 + x * 31 + y * 17 + ((x * y) % 97) * 300) % 65536;
            case 'Int16': return ((x + y) % 2 ? 32767 - b : -32768 + b) + ((x % 7 === 0) ? -(y % 100) : 0);    // jumps across the whole range: the differencing must wrap
            case 'UInt32': return ((x * 123456789 + y * 987654321 + b) % 4294967296);
            case 'Int32': return ((x * 2654435761 + y * 40503) % 4294967296) - 2147483648;
            case 'Float32': return (x === y || (x + 3 * y) % 101 === 0) ? NaN : Math.fround(Math.sin(x / 7) * 1e3 + y * 0.001 - b);
            case 'Float64': return x % 50 === 0 ? -9999.5 : Math.cos(x * y) * 1e-7 + x * 1e10 + (y === 3 ? -0 : 0);
            default: return (x * 3 + y * 5 + b * 60) % 256;
          }
        };
        const bands = Array.from({ length: c.nb }, (_, b) => { const a = new T(c.W * c.H); for (let y = 0; y < c.H; y++) for (let x = 0; x < c.W; x++) a[y * c.W + x] = val(b, x, y); return a; });
        if (nd !== null && !Number.isNaN(nd)) for (let y = 0; y < Math.min(20, c.H); y++) for (let x = 0; x < 20; x++) bands[0][y * c.W + x] = nd;   // a NoData corner
        const crs = PV.crs.fromEpsg(c.epsg);
        const names = Array.from({ length: c.nb }, (_, b) => ['Blue', 'Green', 'Red', 'NIR'][b] || 'Band ' + (b + 1));
        const ovr = [];
        if (c.ovr) {   // one overview level: nearest 2 x 2
          const w2 = Math.ceil(c.W / 2), h2 = Math.ceil(c.H / 2);
          const ob = bands.map((a) => { const o = new T(w2 * h2); for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) o[y * w2 + x] = a[2 * y * c.W + 2 * x]; return o; });
          ovr.push({ img: PV.vraster._memImg(ob, w2, h2, nd), factor: c.W / w2 });
        }
        const R = { name: 'unit ' + c.name, virtual: true, img: PV.vraster._memImg(bands, c.W, c.H, nd), ovr, W: c.W, H: c.H, nb: c.nb, names, nodata: nd, dtype: c.dtype,
          origin: [c.x0, c.y0], res: [c.px, -c.px], px: c.px, py: c.px, crs,
          source: { kind: 'stac', collection: 'unit-' + c.name, datetime: '2025-01-02T10:00:00Z', provider: 'Test', bands: names.map((n) => ({ name: n, scale: 0.0001, offset: -0.1 })) } };
        if (c.composite) {
          delete R.source;
          R.composite = { kind: 'composite', base: { name: 'drone_ortho.tif', bands: 2 }, satellite: { provider: 'Earth Search (Element 84)', collection: 'sentinel-2-c1-l2a', item: 'S2A_T35SMD_20251010T090719_L2A', datetime: '2025-10-10T09:09:46.785Z', bands: [{ name: 'NIR', scale: 0.0001, offset: -0.1 }] } };
        }
        R.fingerprint = [R.W, R.H, R.nb, R.dtype, c.x0.toFixed(4), c.y0.toFixed(4), R.px.toPrecision(8)].join('|');
        R.contentSha = await PV.tiffwrite.contentSha(R);
        window.__R = window.__R || {}; window.__R[c.name] = R;
        const t0 = performance.now(), out = await PV.tiffwrite.write(R);
        const ms = performance.now() - t0;
        const res = await __T.compare(R, new File([out.blob], out.name));
        __T.keep(out.name, out.blob);
        const m3 = c.nb > 2 ? (await (await GeoTIFF.fromBlob(out.blob)).getImage(0)).getGDALMetadata(2) : null;
        return { m3, out: { name: out.name, bytes: out.bytes, checked: out.checked, compression: out.compression, predictor: out.predictor, levels: out.levels }, res, ms, raw: c.W * c.H * c.nb * T.BYTES_PER_ELEMENT };
      }, c);
      const x = r.res;
      check(x.W && x.nb && x.dtype === c.dtype + '/' + c.dtype && x.nodata === 'same' && x.origin && x.res && x.crs === String(c.epsg) && x.names && x.fp && x.sha,
        c.name + ': read back with js/raster.js: same size, type, NoData, grid, EPSG:' + x.crs + ', band names, fingerprint and pixel checksum' + (x.nodata !== 'same' ? ' (NoData ' + x.nodata + ')' : '') + (x.names ? '' : ' names ' + JSON.stringify(x.cnames)));
      check(x.comp === 'Deflate' && x.tiled && x.planar === 1 && x.pred === (/Float/.test(c.dtype) ? 1 : 2) && r.out.checked && x.ovr === (c.ovr ? '1/1' : '0/0'),
        c.name + ': Deflate, tiles of 256, predictor ' + x.pred + ', overviews ' + x.ovr + ', checked after writing; ' + (r.out.bytes / 1e6).toFixed(2) + ' MB from ' + (r.raw / 1e6).toFixed(2) + ' MB in ' + Math.round(r.ms) + ' ms');
      if (c.composite) check(x.meta && x.meta.DESCRIPTION === 'Blue' && x.meta.SCALE === undefined && r.m3 && r.m3.SCALE === '0.0001' && x.dmeta.COLLECTION === 'sentinel-2-c1-l2a' && x.dmeta.ITEM === 'S2A_T35SMD_20251010T090719_L2A',
        c.name + ': the user\'s bands without scale, the satellite band with its scale, the scene in GDAL_METADATA');
      else check(x.meta && x.meta.DESCRIPTION === 'Blue' && x.meta.SCALE === '0.0001' && x.meta.OFFSET === '-0.1' && x.dmeta && x.dmeta.COLLECTION === 'unit-' + c.name && /^[0-9a-f]{64}$/.test(x.dmeta.PV_CONTENT_SHA256 || ''),
        c.name + ': band name, scale and offset, and the source in GDAL_METADATA');
      const f = await pull(p, r.out.name);
      check(!!f && (c.composite ? /^drone_ortho_plus_sentinel-2-c1-l2a_2025-10-10_epsg2100_700000_4350000_0\.5m_300x260\.tif$/ : /^unit-[a-z0-9]+_2025-01-02_epsg\d+_[\d.]+_[\d.]+_[\d.]+(m|deg)_\d+x\d+\.tif$/).test(r.out.name), c.name + ': saved as ' + r.out.name);
      if (f) await addCase(p, 'unit_' + c.name, f, 'window.__R["' + c.name + '"]');
    }
    /* what cannot be saved says why */
    const msgs = await E(p, async () => {
      const R = window.__R.u8, out = {};
      const tryW = async (k, o) => { try { await PV.tiffwrite.write(o); out[k] = 'no error'; } catch (e) { out[k] = e.userMsg || e.message; } };
      await tryW('crs', Object.assign({}, R, { crs: null }));
      await tryW('dtype', Object.assign({}, R, { dtype: 'CInt16' }));
      await tryW('big', Object.assign({}, R, { W: 60000, H: 60000, ovr: [] }));
      await tryW('none', null);
      out.can = [PV.tiffwrite.canSave(R), PV.tiffwrite.canSave(Object.assign({}, R, { W: 60000, H: 60000, ovr: [] })), PV.tiffwrite.canSave(Object.assign({}, R, { crs: null }))].join(',');
      await tryW('bigc', Object.assign({}, R, { W: 60000, H: 60000, ovr: [], composite: { base: { name: 'a.tif', bands: 4 }, satellite: {} } }));
      return out;
    });
    check(msgs.crs === 'This image has no EPSG code, so the copy could not be placed on the map. Set the coordinate system in step 1 first.', 'no EPSG code: "' + msgs.crs + '"');
    check(/^The page cannot save this data type \(CInt16\) as GeoTIFF\.$/.test(msgs.dtype), 'unknown data type: "' + msgs.dtype + '"');
    check(/^This image is too large to save in the browser \(14\.\d GB\)\. Draw a smaller area or choose fewer bands\.$/.test(msgs.big), 'too large, refused before reading: "' + msgs.big + '"');
    check(msgs.none === 'There is no image to save.', 'nothing to save: "' + msgs.none + '"');
    check(/^This image is too large to save in the browser \(14\.\d GB\)\. The project file loads it again instead\.$/.test(msgs.bigc), 'a composite too large: "' + msgs.bigc + '"');
    check(msgs.can === 'true,false,false', 'canSave (the pages show the link only then): ' + msgs.can);
    await p.close();

    /* ---------- 2. a Sentinel-2 image from Find imagery (mocked catalogue and files) ---------- */
    p = await coordinator(true, PTS_MOCK.file);
    await openPanel(p);
    await E(p, () => { PV.stacState.from = '2025-07-01'; PV.stacState.to = '2025-10-15'; PV.stacpanel._paint(); });
    await p.click('input[name=stacArea][value=points]'); await sleep(150);
    check(await E(p, '!document.querySelector("[data-pv-savecopy]")'), 'no "Save a copy" before an image is in use');
    await find(p);
    await p.click('.scard'); await sleep(200);
    await useImage(p);
    const R0 = await E(p, '(() => { const R = PV.state.R; return R && { name: R.name, W: R.W, H: R.H, nb: R.nb, ovr: R.ovr.length, sha: R.contentSha, fp: R.fingerprint }; })()');
    check(!!R0 && R0.nb === 10 && R0.ovr >= 2, 'the mocked image is in use: ' + (R0 ? R0.name + ', ' + R0.W + ' × ' + R0.H + ', ' + R0.ovr + ' overviews' : 'none'));
    const ui = await E(p, () => {
      const line = document.querySelector('#stepBody .stac-save'), ck = [...document.querySelectorAll('#checkList .ck')].find((c) => /Satellite image from/.test(c.innerText));
      return { line: line && line.innerText.replace(/\s+/g, ' ').trim(), lineBtn: line && line.querySelector('button[data-pv-savecopy]') && line.querySelector('button[data-pv-savecopy]').className,
        ck: ck && !!ck.querySelector('[data-pv-savecopy]'), ckText: ck && ck.innerText.replace(/\s+/g, ' '), pri: [...document.querySelectorAll('#stepBody .btn.pri')].map((b) => b.innerText) };
    });
    check(ui.line === 'Save a copy as GeoTIFF Works offline, and stays the same even if the provider changes the file.' && ui.lineBtn === 'lnk', 'under the Raster step: one plain link with its reason: "' + ui.line + '"');
    check(ui.ck, 'the checks line of the satellite image has the link too: "' + ui.ckText + '"');
    check(ui.pri.length === 1 && ui.pri[0] === 'Continue', 'still one primary button in the step (' + ui.pri.join(', ') + ')');
    await shot(p, 'step1_save_link');
    const sv = await saveWithLink(p, '#stepBody .stac-save [data-pv-savecopy]');
    const copy = sv.name && (await waitFile(sv.name, sv.bytes));
    check(!!copy && /^sentinel-2-c1-l2a_2025-10-10_epsg32635_\d+_\d+_10m_\d+x\d+\.tif$/.test(sv.name) && sv.checked && !sv.err, 'Save a copy as GeoTIFF: ' + sv.name + ', ' + ((sv.bytes || 0) / 1e6).toFixed(2) + ' MB, checked after writing' + (sv.err ? ' ERROR ' + sv.err : ''));
    check(/^Copy saved: sentinel-2-c1-l2a_.*\.tif\. It opens in step 1 like any GeoTIFF\.$/.test(await E(p, 'document.getElementById("toast").textContent')), 'the toast names the file: "' + (await E(p, 'document.getElementById("toast").textContent')) + '"');
    if (copy) {
      await fileIn(p, copy);
      const back = await E(p, async () => __T.compare(PV.state.R, document.getElementById('__tf').files[0]));
      check(back.fp && back.sha && back.nodata === 'same' && back.crs === '32635' && back.names && back.ovr === R0.ovr + '/' + R0.ovr && back.comp === 'Deflate' && back.pred === 2,
        'the saved file read back: same fingerprint, pixel checksum, NoData, EPSG:32635, band names, ' + back.ovr + ' overviews, Deflate with predictor 2');
      check(back.meta.SCALE === '0.0001' && back.meta.OFFSET === '-0.1' && back.dmeta.ITEM === 'S2A_T35SMD_20251010T090719_L2A' && back.dmeta.PV_CONTENT_SHA256 === R0.sha && /Copernicus/.test(back.dmeta.CREDIT || ''),
        'scale, offset, scene id, credit and pixel checksum in the file: ' + JSON.stringify(back.dmeta).slice(0, 160));
      await addCase(p, 'mock_s2', copy, 'PV.state.R');
    }
    /* the link in the checks list saves too */
    const sv2 = await saveWithLink(p, '#checkList [data-pv-savecopy]');
    check(sv2.name === sv.name && sv2.checked, 'the link in the checks list saves the same file');
    /* a copy with one other pixel (same grid): for the "Not the project image" checks below */
    const wrongName = await E(p, async () => {
      const R = PV.state.R, d = await R.img.readRasters({ interleave: false }), bands = Array.from(d, (a) => a.slice());
      bands[2][Math.floor(R.H / 2) * R.W + 7] += 1;
      const X = Object.assign({}, R, { img: PV.vraster._memImg(bands, R.W, R.H, R.nodata), contentSha: null });
      const out = await PV.tiffwrite.write(X, { check: false });
      __T.keep('wrong_copy.tif', out.blob);
      return 'wrong_copy.tif';
    });
    const wrong = await pull(p, wrongName);
    /* the project file */
    await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(200);
    await step(p, 5); await p.type('#iid', 'coord-01'); await W(p, 'PV.state.stretchState === "done"');
    await E(p, 'window.__dl = []; PV.download = (name, text) => window.__dl.push({name, text})');
    await p.click('#psave'); await sleep(200);
    const proj = JSON.parse(await E(p, 'window.__dl[0].text'));
    fs.writeFileSync(DIR + '/project_mock.json', JSON.stringify(asSent(proj), null, 2));
    check(proj.raster.content_sha256 === R0.sha && proj.raster.source && proj.raster.fingerprint === R0.fp, 'project file with the source and the pixel checksum');
    await p.close();

    /* ---------- 3. an interpreter on index.html opens the copy instead of loading the image again ---------- */
    p = await openPage();
    await (await p.$('#projFile')).uploadFile(DIR + '/project_mock.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
    check(await E(p, '!!document.getElementById("stacLoadGo") && /Or open a GeoTIFF copy of it below/.test(document.getElementById("stepBody").innerText)'), 'interpreter: the card offers Load it, or a GeoTIFF copy');
    await (await p.$('#rfile')).uploadFile(copy); await W(p, 'PV.state.R && PV.state.R.contentSha');
    await sleep(300);
    const I1 = await E(p, () => ({ copyOf: !!PV.state.R.copyOf, src: !!PV.state.R.source, card: !!document.getElementById('stacLoad'), checks: document.getElementById('checkList').innerText, save: !!document.querySelector('[data-pv-savecopy]'), roles: PV.state.roles, pri: [...document.querySelectorAll('#stepBody .btn.pri')].map((b) => b.innerText).join(', ') }));
    check(I1.copyOf && I1.src && !I1.card && I1.pri === 'Continue' && /Copy of the project image/.test(I1.checks) && !/Not the project/.test(I1.checks), 'interpreter: the copy is the project image (same pixels), the Load card goes away');
    check(!I1.save && JSON.stringify(I1.roles) === JSON.stringify(proj.roles), 'interpreter: band roles from the project; no "Save a copy" for a file already on disk');
    await shot(p, 'interp_copy_ok');
    await (await p.$('#rfile')).uploadFile(wrong); await W(p, 'PV.state.R && PV.state.R.name === "wrong_copy.tif" && PV.state.R.contentSha');
    await sleep(300);
    const I2 = await E(p, () => { const f = [...document.querySelectorAll('#checkList .ck.fail')].map((c) => c.innerText.replace(/\s+/g, ' ')); return { f, card: !!document.getElementById('stacLoadGo'), copyOf: !!PV.state.R.copyOf, pri: [...document.querySelectorAll('#stepBody .btn.pri')].map((b) => b.innerText) }; });
    check(!I2.copyOf && I2.f.some((t) => /^✕ Not the project image This GeoTIFF has other pixels than the image of the project\. Press Load it above, or open the right copy\.$/.test(t)) && I2.card,
      'interpreter: a copy with one other pixel gives "Not the project image" and Load it comes back: ' + JSON.stringify(I2.f));
    check(I2.pri.length === 1 && I2.pri[0] === 'Load it', 'interpreter: then Load it is the one primary button, Continue is plain (' + I2.pri.join(', ') + ')');
    await shot(p, 'interp_copy_wrong');
    await p.close();

    /* ---------- 4. compare.html, Resolve disagreements ---------- */
    const recFiles = [];
    for (const k of ['A', 'B']) {
      const r = JSON.parse(fs.readFileSync(DEMO + '/synthetic_record_interp-' + k + '.json', 'utf8'));
      for (const key of ['raster', 'roles', 'views', 'mags', 'chipPx', 'stretch', 'lo', 'hi']) r.project[key] = proj[key];
      fs.writeFileSync(DIR + '/synthetic_record_interp-' + k + '.json', JSON.stringify(r)); fs.writeFileSync(DIR + '/synthetic_labels_interp-' + k + '.csv', fs.readFileSync(DEMO + '/synthetic_labels_interp-' + k + '.csv'));
      recFiles.push(DIR + '/synthetic_labels_interp-' + k + '.csv', DIR + '/synthetic_record_interp-' + k + '.json');
    }
    p = await openPage('file:///' + ROOT + '/compare.html');
    check(await E(p, '!!PV.tiffwrite'), 'compare.html loads js/tiffwrite.js');
    await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.cmpState.map || PV.cmpState.mapErr');
    await p.click('[data-step="1"]'); await sleep(200);
    await (await p.$('#lfile')).uploadFile(...recFiles); await sleep(1500);
    await W(p, '!!document.querySelector("[data-resolve]")', 30000).catch(() => {});
    await p.click('[data-resolve]'); await W(p, 'document.querySelector("#s-resolve.on")', 5000); await sleep(300);
    const c0 = await E(p, '({ load: !!document.getElementById("rsLoadImg"), copy: (document.getElementById("rsCopy") || {}).innerText, drop: document.getElementById("rsDrop").innerText.replace(/\\s+/g, " ") })');
    check(c0.load && c0.copy === 'or open a GeoTIFF copy', 'Resolve: "Load the project image", or open a GeoTIFF copy: "' + c0.drop + '"');
    await shot(p, 'resolve_offer_copy');
    const J = (k) => E(p, 'PV.aiJudge._test.J.' + k);
    const rsErr = () => E(p, '(document.querySelector("#rsBody .err") || {}).innerText || ""');
    await (await p.$('#rsFiles')).uploadFile(wrong);
    await W(p, '!PV.aiJudge._test.J.loading && !!document.querySelector("#rsBody .err")', 60000).catch(() => {});
    const e1 = await rsErr();
    check(e1 === 'This GeoTIFF is not a copy of the project image (its pixels differ). Press Load the project image, or open the right copy.' && !(await J('R')) && (await E(p, '!!document.getElementById("rsLoadImg")')),
      'Resolve: the wrong copy is refused and Load the project image stays: "' + e1 + '"');
    await (await p.$('#rsFiles')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif');
    await W(p, '!PV.aiJudge._test.J.loading', 60000); await sleep(300);
    const e2 = await rsErr();
    check(e2 === 'This is not the raster of the project. Press Load the project image.' && (await E(p, '!!document.getElementById("rsLoadImg")')), 'Resolve: another raster is refused, and the Load button it names is there: "' + e2 + '"');
    await (await p.$('#rsFiles')).uploadFile(copy);
    await W(p, '!PV.aiJudge._test.J.loading && !!PV.aiJudge._test.J.R', 60000).catch(() => {});
    await W(p, 'document.querySelectorAll(".rscard img").length + document.querySelectorAll(".rscard .rsimg .note").length >= document.querySelectorAll(".rscard").length', 60000).catch(() => {});
    const c3 = await E(p, '({ R: !!PV.aiJudge._test.J.R, sha: PV.aiJudge._test.J.R && PV.aiJudge._test.J.R.contentSha, imgs: document.querySelectorAll(".rscard img").length, cards: document.querySelectorAll(".rscard").length, err: (document.querySelector("#rsBody .err") || {}).innerText || "", from: (document.querySelector(".rsfrom") || {}).innerText })');
    check(c3.R && c3.sha === proj.raster.content_sha256 && !c3.err && c3.imgs > 0, 'Resolve: the saved copy is accepted as the project image and the points are drawn (' + c3.imgs + ' images on ' + c3.cards + ' cards; ' + c3.from + ')');
    await sleep(800); await shot(p, 'resolve_copy_loaded');
    await p.close();
    /* the raster first, the project records later in step 2 (the order the page itself suggests): the check runs then */
    async function rasterFirst(raster) {
      const q = await openPage('file:///' + ROOT + '/compare.html'), JS = 'PV.aiJudge._test.J';
      await (await q.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(q, 'PV.cmpState.map || PV.cmpState.mapErr');
      await q.click('[data-step="1"]'); await sleep(200);
      await (await q.$('#lfile')).uploadFile(...recFiles.filter((f) => /\.csv$/.test(f))); await sleep(1500);
      await W(q, '!!document.querySelector("[data-resolve]")', 30000);
      await q.click('[data-resolve]'); await W(q, 'document.querySelector("#s-resolve.on")', 5000); await sleep(200);
      await (await q.$('#rsFiles')).uploadFile(raster); await W(q, '!!' + JS + '.R && !' + JS + '.loading', 60000);
      await q.click('#rsBack'); await sleep(300);
      await q.click('[data-step="1"]'); await sleep(200);
      await (await q.$('#lfile')).uploadFile(...recFiles.filter((f) => /\.json$/.test(f))); await sleep(1500);
      await W(q, '!!document.querySelector("[data-resolve]")', 30000);
      await q.click('[data-resolve]'); await W(q, 'document.querySelector("#s-resolve.on")', 5000);
      await W(q, '!' + JS + '.verifying && !' + JS + '.loading && ((' + JS + '.R && ' + JS + '.okR === ' + JS + '.R) || !!' + JS + '.fileErr)', 60000).catch(() => {});
      await W(q, 'document.querySelectorAll(".rscard img").length + document.querySelectorAll(".rscard .rsimg .note").length >= document.querySelectorAll(".rscard").length', 30000).catch(() => {});
      const r = await E(q, '({R: !!' + JS + '.R, sha: ' + JS + '.R && ' + JS + '.R.contentSha, err: (document.querySelector("#rsBody .err") || {}).innerText || "", load: !!document.getElementById("rsLoadImg"), imgs: document.querySelectorAll(".rscard img").length})');
      await q.close(); return r;
    }
    const o1 = await rasterFirst(wrong);
    check(o1.err === 'This GeoTIFF is not a copy of the project image (its pixels differ). Press Load the project image, or open the right copy.' && !o1.R && o1.load,
      'Resolve, the wrong copy before the records: refused once the records are in, Load the project image comes back: "' + o1.err + '"');
    const o2 = await rasterFirst(DEMO + '/sentinel2_l2a_lesvos_demo.tif');
    check(o2.err === 'This is not the raster of the project. Press Load the project image.' && o2.load, 'Resolve, another raster before the records: refused: "' + o2.err + '"');
    const o3 = await rasterFirst(copy);
    check(o3.R && o3.sha === proj.raster.content_sha256 && !o3.err && o3.imgs > 0, 'Resolve, the right copy before the records: accepted once its pixels are checked, and the points are drawn (' + o3.imgs + ' images)');
  }

  /* ======================= LIVE ======================= */
  if (MODE === 'live' || MODE === 'all') {
    console.log('LIVE (Earth Search: a 3 x 3 km box on Lesvos, 5 bands of Sentinel-2)');
    const t0 = Date.now();
    let p = await openPage();
    const BOX = await E(p, () => { const t = PV.crs.transformer(PV.crs.fromEpsg(32635), PV.crs.fromEpsg(4326)); const a = t(458000, 4333000), c = t(461000, 4336000); return [a[0], a[1], c[0], c[1]]; });
    await p.close();
    p = await coordinator(false, PTS_LIVE.file);
    await openPanel(p);
    await E(p, (b) => { PV.stacState.areaMode = 'draw'; PV.stacState.box = b; PV.stacState.from = '2025-07-01'; PV.stacState.to = '2025-10-15'; PV.stacState.maxCloud = 20; PV.stacpanel._paint(); }, BOX);
    await find(p);
    const n = await E(p, 'document.querySelectorAll(".scard").length');
    check(n >= 1, 'Sentinel-2 (Earth Search): ' + n + ' scenes');
    if (n) {
      const want = await E(p, '(document.querySelector(".scard[title=\\"S2A_T35SMD_20251010T090719_L2A\\"]") ? "S2A_T35SMD_20251010T090719_L2A" : document.querySelector(".scard").title)');
      await p.click('.scard[title="' + want + '"]'); await sleep(200);
      await p.click('#stacTc'); await sleep(100);
      await E(p, () => { for (const n of ['NIR', 'Red edge 1']) { const c = [...document.querySelectorAll('[data-b]')].find((x) => x.parentElement.textContent.trim() === n); c.checked = true; c.dispatchEvent(new Event('change')); } });
      await useImage(p);
      const R = await E(p, '(() => { const R = PV.state.R; return R && { name: R.name, W: R.W, H: R.H, nb: R.nb, sha: R.contentSha }; })()');
      check(!!R && R.nb === 5, 'the image is in use: ' + (R ? R.name + ', ' + R.W + ' × ' + R.H : await E(p, '(document.getElementById("stacMsg")||{}).textContent')));
      if (R) {
        const sv = await saveWithLink(p, '#stepBody .stac-save [data-pv-savecopy]');
        const f = sv.name && (await waitFile(sv.name, sv.bytes));
        check(!!f && sv.checked && /^sentinel-2-c1-l2a_\d{4}-\d\d-\d\d_epsg32635_\d+_\d+_10m_\d+x\d+\.tif$/.test(sv.name), 'saved: ' + sv.name + ', ' + ((sv.bytes || 0) / 1e6).toFixed(2) + ' MB' + (sv.err ? ' ERROR ' + sv.err : ''));
        if (f) {
          await fileIn(p, f);
          const back = await E(p, async () => __T.compare(PV.state.R, document.getElementById('__tf').files[0]));
          check(back.fp && back.sha && back.nodata === 'same' && back.crs === '32635' && back.names, 'read back: same fingerprint, pixel checksum, NoData, EPSG and band names (' + back.cnames.join(', ') + ')');
          await addCase(p, 'live_s2', f, 'PV.state.R');
        }
      }
    }
    await p.close();
    console.log('   live part took ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  }

  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log('manifest for GDAL: ' + MANIFEST + ' (' + manifest.cases.length + ' files)');
  console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
