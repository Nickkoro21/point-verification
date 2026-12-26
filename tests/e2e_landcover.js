// Point Verification: "or use a ready land cover map" on sample.html, and the map built again on compare.html. AGPL-3.0-or-later
// Usage: node tests/e2e_landcover.js [mock|live|all]      (default all; needs puppeteer-core and Edge or Chrome)
//   mock  no network: Planetary Computer (search, token, files) is answered by the test, with small GeoTIFFs written
//         here whose classes follow known formulas: two ESA WorldCover-like tiles in EPSG:4326 that meet at 39° N (one
//         with a NoData corner), and two Esri land cover-like tiles in UTM 34N and 35N that meet at 24° E. Every pixel
//         of a map the page builds is compared with the formula (the pixel checksum of the expected array), also where
//         a tile of zone 34 is fitted onto the grid of zone 35 (nearest, exact transform with proj4), and the engine
//         alone from EPSG:4326 to UTM. Then the class table, the messages, the sample, the record, the GeoTIFF copy
//         (checked by tests/sampling_check.py), and compare.html: the map built again from the record, a changed file,
//         the copy, another map, and the report. Since 0.4.1 also: the 180° meridian and a copy of the world, size
//         messages by the way the area is given, a failed tile request tried again, no Change of the system of a
//         ready map, a map file opened while a ready map is built (sample.html and compare.html), the amber note and
//         the one primary button after a mismatch, and the class table of an Esri copy (Clouds stays left out).
//   live  the real Planetary Computer, sparingly: about 5 x 5 km on Lesvos across 39° N (two WorldCover 2021 tiles), a
//         stratified sample, tests/sampling_check.py with the map built again by GDAL, compare.html, and the points of
//         the sample on index.html with a Sentinel-2 image from Find imagery. Outputs go to PV_LC_OUT
//         (default local/owntest_2026-12-17/landcover/live).
// The browser is launched without --allow-file-access-from-files (see tests/e2e_stac.js).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const MODE = (process.argv[2] || 'all').toLowerCase();
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DIR = ROOT + '/tests/_shots/landcover';
const LIVE = (process.env.PV_LC_OUT || ROOT + '/local/owntest_2026-12-17/landcover/live').replace(/\\/g, '/');
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const proj4 = require(ROOT + '/vendor/proj4-2.23.0.min.js');
const SEED = 20261217;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
fs.mkdirSync(DIR, { recursive: true });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const contentSha = (u8) => sha(Buffer.from('pv-content-1|' + sha(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength))));

/* ---------------- a tiny GeoTIFF writer: one band of 8-bit codes, uncompressed, strips of 16 rows ---------------- */
function tiff8({ w, h, data, x0, y0, px, epsg, nodata }) {
  const geographic = epsg === 4326, rps = 16, ns = Math.ceil(h / rps), tags = [];
  const short = (v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeUInt16LE(x, 2 * i)); return b; };
  const long = (v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x, 4 * i)); return b; };
  const dbl = (v) => { const b = Buffer.alloc(8 * v.length); v.forEach((x, i) => b.writeDoubleLE(x, 8 * i)); return b; };
  const geo = [1, 1, 0, 3, 1024, 0, 1, geographic ? 2 : 1, 1025, 0, 1, 1, geographic ? 2048 : 3072, 0, 1, epsg];
  tags.push([256, 3, 1, short([w])], [257, 3, 1, short([h])], [258, 3, 1, short([8])], [259, 3, 1, short([1])], [262, 3, 1, short([1])],
    [273, 4, ns, null], [277, 3, 1, short([1])], [278, 3, 1, short([rps])], [279, 4, ns, long(Array.from({ length: ns }, (_, i) => Math.min(rps, h - i * rps) * w))],
    [284, 3, 1, short([1])], [339, 3, 1, short([1])], [33550, 12, 3, dbl([px, px, 0])], [33922, 12, 6, dbl([0, 0, 0, x0, y0, 0])], [34735, 3, geo.length, short(geo)]);
  if (nodata != null) { const s = Buffer.from(String(nodata) + '\0', 'ascii'); tags.push([42113, 2, s.length, s]); }
  tags.sort((a, b) => a[0] - b[0]);
  const ifdSize = 2 + tags.length * 12 + 4;
  let extra = 8 + ifdSize;
  const extras = [];
  const dataStart = (() => { let e = extra; for (const t of tags) { const len = t[0] === 273 ? 4 * ns : t[3].length; if (len > 4) e += len + (len % 2); } return e; })();
  const offs = Array.from({ length: ns }, (_, i) => dataStart + i * rps * w);
  const ifd = Buffer.alloc(ifdSize);
  ifd.writeUInt16LE(tags.length, 0);
  tags.forEach((t, i) => {
    const val = t[0] === 273 ? long(offs) : t[3], o = 2 + i * 12;
    ifd.writeUInt16LE(t[0], o); ifd.writeUInt16LE(t[1], o + 2); ifd.writeUInt32LE(t[2], o + 4);
    if (val.length <= 4) val.copy(ifd, o + 8);
    else { ifd.writeUInt32LE(extra, o + 8); extras.push(val); if (val.length % 2) extras.push(Buffer.alloc(1)); extra += val.length + (val.length % 2); }
  });
  ifd.writeUInt32LE(0, ifdSize - 4);
  return Buffer.concat([Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]), ifd].concat(extras, [Buffer.from(data.buffer, data.byteOffset, data.byteLength)]));
}

/* ---------------- the synthetic maps ----------------
   WorldCover-like: one global grid of 1/12000 degree with its origin at 26.30 E, 39.10 N; gc, gr = column, row there.
   Tile N covers 39.10 to 39.00 N, tile S 39.00 to 38.90 N, both 26.30 to 26.45 E. NoData west of 26.3417 E south of 38.975 N. */
const PXD = 1 / 12000, WC6 = [10, 20, 30, 40, 50, 80];
const WC_SRC = '(gc, gr) => (gr >= 1500 && gc < 500 ? 0 : [10, 20, 30, 40, 50, 80][(Math.floor(gc / 40) + 3 * Math.floor(gr / 30)) % 6])';   // also sent to the page
const wcClass = new Function('return ' + WC_SRC)();
const WC_TILES = { N: { x0: 26.30, y0: 39.10, gr0: 0 }, S: { x0: 26.30, y0: 39.00, gr0: 1200 } };
function wcFile(k, changed) {
  const T = WC_TILES[k], w = 1800, h = 1200, d = new Uint8Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) d[r * w + c] = wcClass(c, T.gr0 + r);
  if (changed && k === 'S') d[100 * w + 600] = d[100 * w + 600] === 10 ? 20 : 10;     // gc 600, gr 1300: "the provider changed the file"
  return tiff8({ w, h, data: d, x0: T.x0, y0: T.y0, px: PXD, epsg: 4326, nodata: 0 });
}
/* A large WorldCover-like tile (0.7.0): 9,600 x 5,000 pixels from 10.0 E, 45.0 N, on the same global grid: blocks of
   400 x 250 pixels of one class. For a ready map above 40 million pixels, which is counted whole all the same */
const BIG = { x0: 10.0, y0: 45.0, w: 9600, h: 5000 };
const bigClass = (c, r) => WC6[(Math.floor(c / 400) + 3 * Math.floor(r / 250)) % 6];
function bigFile() {
  const d = new Uint8Array(BIG.w * BIG.h);
  for (let r = 0; r < BIG.h; r++) for (let c = 0; c < BIG.w; c += 400) d.fill(bigClass(c, r), r * BIG.w + c, r * BIG.w + Math.min(BIG.w, c + 400));
  return tiff8({ w: BIG.w, h: BIG.h, data: d, x0: BIG.x0, y0: BIG.y0, px: PXD, epsg: 4326, nodata: 0 });
}
/* Esri land cover-like: tile 35 (UTM 35N, from x 238380, about 24.0 E) and tile 34 (UTM 34N, up to about 24.01 E) */
const IO8 = [1, 2, 4, 5, 7, 8, 11, 10];
const IO_T = { 35: { x0: 238380, y0: 4272000, w: 1000, h: 1200 }, 34: { x0: 757000, y0: 4272000, w: 550, h: 1200 } };
const io35 = (c, r) => (c < 3 ? 0 : IO8[(Math.floor(c / 25) + 2 * Math.floor(r / 20)) % 8]);      // three NoData columns on the west edge
const io34 = (c, r) => IO8[(Math.floor(c / 30) + Math.floor(r / 15) + 3) % 8];
function ioFile(z) {
  const T = IO_T[z], d = new Uint8Array(T.w * T.h), f = z === 35 ? io35 : io34;
  for (let r = 0; r < T.h; r++) for (let c = 0; c < T.w; c++) d[r * T.w + c] = f(c, r);
  return tiff8({ w: T.w, h: T.h, data: d, x0: T.x0, y0: T.y0, px: 10, epsg: z === 35 ? 32635 : 32634, nodata: 0 });
}
const UTM = (z) => '+proj=utm +zone=' + z + ' +datum=WGS84 +units=m +no_defs', LL = '+proj=longlat +datum=WGS84 +no_defs';

/* ---------------- the mocked catalogue ---------------- */
const BLOB = 'https://ai4edataeuwest.blob.core.windows.net/';
const WC_DESC = { 10: 'Tree cover', 20: 'Shrubland', 30: 'Grassland', 40: 'Cropland', 50: 'Built-up area', 60: 'Bare / sparse vegetation', 70: 'Snow and ice', 80: 'Permanent water bodies', 90: 'Herbaceous wetland', 95: 'Mangroves', 100: 'Moss and lichen' };
const wcItem = (k, year) => {
  const T = WC_TILES[k], v = year === 2021 ? 'v200' : 'v100', id = 'ESA_WorldCover_10m_' + year + '_' + v + '_MOCK' + k;
  return { type: 'Feature', stac_version: '1.0.0', id, collection: 'esa-worldcover', bbox: [T.x0, T.y0 - 0.1, T.x0 + 0.15, T.y0],
    geometry: { type: 'Polygon', coordinates: [[[T.x0, T.y0 - 0.1], [T.x0 + 0.15, T.y0 - 0.1], [T.x0 + 0.15, T.y0], [T.x0, T.y0], [T.x0, T.y0 - 0.1]]] },
    properties: { datetime: null, start_datetime: year + '-01-01T00:00:00.000000Z', end_datetime: year + '-12-31T23:59:59.000000Z', 'proj:epsg': 4326, 'esa_worldcover:product_version': year === 2021 ? '2.0.0' : '1.0.0' },
    assets: { map: { href: BLOB + 'esa-worldcover/' + v + '/' + year + '/map/' + id + '_Map.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized', 'proj:shape': [1200, 1800], 'proj:transform': [PXD, 0, T.x0, 0, -PXD, T.y0],
      'raster:bands': [{ nodata: 0, data_type: 'uint8', spatial_resolution: 10 }],
      'classification:classes': Object.keys(WC_DESC).map((c) => ({ value: +c, description: WC_DESC[c], 'color-hint': c === '50' ? 'FA0001' : { 10: '006400', 20: 'FFBB22', 30: 'FFFF4C', 40: 'F096FF', 60: 'B4B4B4', 70: 'F0F0F0', 80: '0064C8', 90: '0096A0', 95: '00CF75', 100: 'FAE6A0' }[c] })) } }, links: [] };
};
const bigItem = () => { const it = JSON.parse(JSON.stringify(wcItem('N', 2021))); it.id = 'ESA_WorldCover_10m_2021_v200_MOCKBIG'; it.bbox = [BIG.x0, BIG.y0 - BIG.h * PXD, BIG.x0 + BIG.w * PXD, BIG.y0];
  it.geometry = { type: 'Polygon', coordinates: [[[it.bbox[0], it.bbox[1]], [it.bbox[2], it.bbox[1]], [it.bbox[2], it.bbox[3]], [it.bbox[0], it.bbox[3]], [it.bbox[0], it.bbox[1]]]] };
  it.assets.map.href = BLOB + 'esa-worldcover/v200/2021/map/' + it.id + '_Map.tif'; it.assets.map['proj:shape'] = [BIG.h, BIG.w]; it.assets.map['proj:transform'] = [PXD, 0, BIG.x0, 0, -PXD, BIG.y0]; return it; };
const IO_SUM = { 0: 'No Data', 1: 'Water', 2: 'Trees', 4: 'Flooded vegetation', 5: 'Crops', 7: 'Built area', 8: 'Bare ground', 9: 'Snow/ice', 10: 'Clouds', 11: 'Rangeland' };
const ioItem = (z, year) => {
  const T = IO_T[z];
  return { type: 'Feature', stac_version: '1.0.0', id: z + 'S-' + year, collection: 'io-lulc-annual-v02', bbox: [z === 35 ? 23.68 : 17.68, 31.96, z === 35 ? 30.32 : 24.32, 40.04],
    geometry: { type: 'Polygon', coordinates: [[[23.9, 38.4], [24.1, 38.4], [24.1, 38.6], [23.9, 38.6], [23.9, 38.4]]] },
    properties: { datetime: null, start_datetime: year + '-01-01T00:00:00.000000Z', end_datetime: (year + 1) + '-01-01T00:00:00.000000Z', 'proj:epsg': z === 35 ? 32635 : 32634,
      'proj:transform': [10, 0, T.x0, 0, -10, T.y0], 'proj:shape': [T.h, T.w] },
    assets: { data: { href: BLOB + 'io-lulc/io-annual-lulc-v02/' + z + 'S_' + year + '0101-' + (year + 1) + '0101.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized',
      'raster:bands': [{ nodata: 0, spatial_resolution: 10 }], 'file:values': Object.keys(IO_SUM).map((c) => ({ values: [+c], summary: IO_SUM[c] })) } }, links: [] };
};
const mock = { search: 'normal', changed: false, delay: 0, failOnce: 0, log: [], files: new Map(), tokens: 0 };
function fileFor(url) {
  const u = url.split('?')[0];
  let key = null, make = null;
  const w = /esa-worldcover\/v200\/2021\/map\/ESA_WorldCover_10m_2021_v200_MOCK([NS])_Map\.tif$/.exec(u);
  if (w) { key = 'wc' + w[1] + (mock.changed ? 'x' : ''); make = () => wcFile(w[1], mock.changed); }
  if (/ESA_WorldCover_10m_2021_v200_MOCKBIG_Map\.tif$/.test(u)) { key = 'wcBIG'; make = bigFile; }
  const i = /io-lulc\/io-annual-lulc-v02\/(3[45])S_20230101-20240101\.tif$/.exec(u);
  if (i) { key = 'io' + i[1]; make = () => ioFile(+i[1]); }
  if (!key) return null;
  if (!mock.files.has(key)) mock.files.set(key, make());
  return mock.files.get(key);
}
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
async function handle(req) {
  const url = req.url(), meth = req.method();
  if (/^(file|data|blob):/.test(url) || url.startsWith('http://localhost')) return req.continue();
  if (meth === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  mock.log.push(meth + ' ' + url.split('?')[0]);
  const json = (o, status) => req.respond({ status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify(o) });
  if (url.startsWith('https://planetarycomputer.microsoft.com/api/stac/v1/search')) {
    if (mock.search === '503') return json({ code: 'Unavailable' }, 503);
    if (mock.search === '429') return json({ code: 'TooManyRequests' }, 429);
    const body = JSON.parse(req.postData() || '{}'), coll = (body.collections || [])[0];
    mock.lastSearch = body;
    if (mock.search === 'empty') return json({ type: 'FeatureCollection', features: [], links: [] });
    const feats = coll === 'esa-worldcover' && mock.search === 'big' ? [bigItem()] : coll === 'esa-worldcover' ? [wcItem('N', 2021), wcItem('S', 2021), wcItem('N', 2020), wcItem('S', 2020)] : coll === 'io-lulc-annual-v02' ? [ioItem(35, 2022), ioItem(34, 2023), ioItem(35, 2023)] : [];
    return json({ type: 'FeatureCollection', features: feats, links: [] });
  }
  if (url.startsWith('https://planetarycomputer.microsoft.com/api/sas/v1/token/')) { mock.tokens++; return json({ token: 'st=mock&se=later&sig=t' + mock.tokens, 'msft:expiry': new Date(Date.now() + 45 * 60000).toISOString() }); }
  if (/blob\.core\.windows\.net/.test(url)) {
    if (!/sig=/.test(url)) return req.respond({ status: 409, headers: CORS, body: 'PublicAccessNotPermitted' });
    if (mock.failOnce > 0) { mock.failOnce--; return req.respond({ status: 503, headers: CORS, body: 'busy' }); }   // one transient failure: the page tries again
    const f = fileFor(url);
    if (!f) return req.respond({ status: 404, headers: CORS, body: 'no such mock file' });
    if (mock.delay) await sleep(mock.delay);
    const rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || '');
    if (!rg) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes' }, CORS), body: f });
    const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : f.length - 1, f.length - 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }, CORS), body: f.subarray(a, b + 1) });
  }
  return req.abort('blockedbyclient');                      // basemap tiles and anything else: nothing leaves the test
}

/* the classes the page should build for a WorldCover-like target grid (from the formula), and for the 35N grid of the
   Esri-like tiles (tile 35 first; where it has NoData, tile 34 by nearest through proj4) */
function expectWc(tg) {
  const gc0 = Math.round((tg.origin[0] - 26.30) / PXD), gr0 = Math.round((39.10 - tg.origin[1]) / PXD), a = new Uint8Array(tg.width * tg.height);
  for (let j = 0; j < tg.height; j++) for (let i = 0; i < tg.width; i++) a[j * tg.width + i] = wcClass(gc0 + i, gr0 + j);
  return { a, gc0, gr0 };
}
function expectIo(tg) {
  const t = proj4(UTM(35), UTM(34)), a = new Uint8Array(tg.width * tg.height), A = IO_T[35], B = IO_T[34];
  let from34 = 0;
  for (let j = 0; j < tg.height; j++) for (let i = 0; i < tg.width; i++) {
    const x = tg.origin[0] + (i + 0.5) * 10, y = tg.origin[1] - (j + 0.5) * 10;
    const c = Math.floor((x - A.x0) / 10), r = Math.floor((A.y0 - y) / 10);
    let v = c >= 0 && r >= 0 && c < A.w && r < A.h ? io35(c, r) : 0;
    if (!v) { const p = t.forward([x, y]), c2 = Math.floor((p[0] - B.x0) / 10), r2 = Math.floor((B.y0 - p[1]) / 10); if (c2 >= 0 && r2 >= 0 && c2 < B.w && r2 < B.h) { v = io34(c2, r2); from34++; } }
    a[j * tg.width + i] = v;
  }
  return { a, from34 };
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: [], defaultViewport: { width: 1440, height: 1000 }, protocolTimeout: 600000, timeout: 180000 });   // a loaded machine starts the browser slowly
  const errs = [];
  async function openPage(file, mocked, dl) {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    if (mocked) { await p.setRequestInterception(true); p.on('request', (r) => handle(r).catch((e) => console.log('mock error', e.message))); }
    const cdp = await p.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: (dl || DIR).replace(/\//g, '\\') });
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    await p.reload({ timeout: 120000 });                    // the basemap choice "none" is read at start
    return p;
  }
  /* closing a page resets the download folder of the browser: the page that goes on downloading sets it again */
  const rearm = async (p, dl) => { const cdp = await p.createCDPSession(); await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: (dl || DIR).replace(/\//g, '\\') }); };
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 180000, polling: 150 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(200); };
  const msg = (p) => E(p, '(document.getElementById("lcMsg") || {}).textContent || ""');
  const visPri = (p) => E(p, '[...document.querySelectorAll(".btn.pri")].filter((e) => e.offsetParent && !e.disabled).map((e) => e.textContent.trim())');
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png', fullPage: false });
  const openPanel = async (p) => { await p.click('#lcOpen'); await W(p, '!!document.getElementById("lcPanel") && !!PV.lcState.mv'); await sleep(250); };
  const getMap = async (p, t) => { await p.click('#lcGet'); await W(p, '!PV.lcState.busy', t || 180000); await sleep(150); };
  const setBox = (p, b, src) => E(p, (b, s) => { if (s) PV.lcState.src = s; PV.lcState.areaMode = 'draw'; PV.lcState.box = b; PV.lcpanel._paint(); }, b, src || null);
  const checksOf = (p, page) => E(p, (pg) => (pg === 'compare' ? PV._cmp : PV._smp).checks().map((c) => c.st + ' ' + c.g + ': ' + c.t + (c.d ? ' (' + c.d + ')' : '')), page || 'sample');
  const setVal = async (p, sel, v) => { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v)); await sleep(150); };
  async function download(p, button, dir, name) {
    const file = dir + '/' + name;
    if (fs.existsSync(file)) fs.unlinkSync(file);
    await p.click(button);
    for (let i = 0; i < 300 && !fs.existsSync(file); i++) await sleep(100);
    await sleep(200);
    return fs.existsSync(file) ? file : null;
  }
  /* draw the points (stratified, the defaults of the page with a target standard error of 0.02) and save the files */
  async function drawAndSave(p, dir, tag) {
    await step(p, 3); await setVal(p, '#tse', '0.02');
    await step(p, 5); await setVal(p, '#seed', SEED);
    const blocked = await E(p, 'PV._smp.blocking().map((c) => c.t).join(" | ")');
    check(!blocked, tag + ': nothing blocks the draw' + (blocked ? ' (' + blocked + ')' : ''));
    await p.click('#draw');
    await W(p, 'PV.smpState.draw.state === "done" || PV.smpState.draw.state === "error"', 300000);
    if (await p.$('#sfew')) { await p.click('#sfew'); }
    await W(p, 'PV._smp.exportReady()');
    const o = await E(p, '({csv: PV.smpState.out.csvName, gj: PV.smpState.out.gjName, json: PV.smpState.out.jsonName, int: PV.smpState.out.intName, n: PV.smpState.draw.nMain, ns: PV.smpState.draw.nSpare})');
    const f = { csv: await download(p, '#dcsv', dir, o.csv), gj: await download(p, '#dgj', dir, o.gj), json: await download(p, '#djson', dir, o.json), int: await download(p, '#dint', dir, o.int) };
    check(f.csv && f.gj && f.json && f.int, tag + ': ' + o.n + ' points and ' + o.ns + ' spare points drawn; downloaded ' + [o.csv, o.gj, o.json, o.int].join(', '));
    return f;
  }
  function python(tag, args, outJson) {
    let out = '', ok = true;
    try { out = execFileSync(PY, ['-I', '-W', 'ignore', ROOT + '/tests/sampling_check.py'].concat(args, ['--json', outJson]), { encoding: 'utf8', timeout: 900000 }); } catch (e) { ok = false; out = (e.stdout || '') + (e.stderr || ''); }
    const lines = out.split(/\r?\n/).filter(Boolean);
    lines.filter((l) => /FAIL|ready map|pixel checksum|target grid|map built again|class areas|map class at full|stratum is a class|nearest pair|eq\. 13/.test(l)).forEach((l) => console.log('     py' + l));
    check(ok && /ALL CHECKS PASSED/.test(out), tag + ': sampling_check.py, ' + (lines[lines.length - 1] || 'no output'));
  }

  /* ======================= MOCK ======================= */
  if (MODE === 'mock' || MODE === 'all') {
    console.log('MOCK (no network; Planetary Computer answered by the test)');
    for (const f of fs.readdirSync(DIR)) if (/\.(tif|csv|geojson|json|html)$/.test(f)) fs.unlinkSync(DIR + '/' + f);

    /* 1. the engine alone: EPSG:4326 tiles onto a UTM 35N grid by nearest, exact transform per pixel */
    let p = await openPage('sample.html', true);
    const eng = await E(p, async (src) => {
      const wcClass = new Function('return ' + src)();
      const s = { crs: PV.crs.fromEpsg(4326), x0: 26.30, y0: 39.10, px: 1 / 12000, py: 1 / 12000, w: 1800, h: 2400, data: new Uint8Array(1800 * 2400), nd: 0 };
      for (let r = 0; r < s.h; r++) for (let c = 0; c < s.w; c++) s.data[r * s.w + c] = wcClass(c, r);
      const T = { crs: PV.crs.fromEpsg(32635), x0: 441000, y0: 4318000, px: 10, py: 10, W: 400, H: 300, data: new Uint8Array(400 * 300) };
      const how = await PV.landcover._paint(T, s);
      return { how, sha: await PV.landcover.contentSha(T.data), pick: [[0, 0], [199, 150], [399, 299], [57, 233]].map(([i, j]) => T.data[j * 400 + i]) };
    }, WC_SRC);
    const eT = (() => { const t = proj4(UTM(35), LL), a = new Uint8Array(400 * 300); for (let j = 0; j < 300; j++) for (let i = 0; i < 400; i++) { const q = t.forward([441000 + (i + 0.5) * 10, 4318000 - (j + 0.5) * 10]), c = Math.floor((q[0] - 26.30) / PXD), r = Math.floor((39.10 - q[1]) / PXD); a[j * 400 + i] = c >= 0 && r >= 0 && c < 1800 && r < 2400 ? wcClass(c, r) : 0; } return a; })();
    check(eng.how === 'nearest' && eng.sha === contentSha(eT) && JSON.stringify(eng.pick) === JSON.stringify([[0, 0], [199, 150], [399, 299], [57, 233]].map(([i, j]) => eT[j * 400 + i])),
      'engine: EPSG:4326 classes onto a 400 x 300 grid of UTM 35N (10 m) by nearest: every pixel the class of the source pixel its centre falls in (checksum of the expected array), picks ' + JSON.stringify(eng.pick));

    /* 2. the entry and the panel, before anything is read */
    check(await E(p, '!document.getElementById("lcPanel") && document.getElementById("lcOpen").textContent === "use a ready land cover map" && document.getElementById("lcOpen").tagName === "BUTTON"'), 'step 1 shows one closed text link "use a ready land cover map" next to the map input');
    { const g = await E(p, '[...document.querySelectorAll("#stepBody .gbox li, #stepBody .gbox dd")].map((e) => e.textContent).find((t) => /^A ready land cover map is read/.test(t)) || ""'), mp = await E(p, 'PV.landcover.MAX_PX / 1e6');
      check(g.includes('up to ' + mp + ' million pixels (about ' + Math.sqrt(mp) * 10 + ' × ' + Math.sqrt(mp) * 10 + ' km for pixels of 10 m;'), '"What goes here" follows the limit of the page: "' + g.slice(0, 160) + '"'); }
    check(await E(p, '/free global land cover map found here \\(ESA WorldCover, Esri land cover\\)/.test(document.querySelector(".gbox").innerText)'), '"What goes here" names the ready land cover maps');
    check(JSON.stringify(await visPri(p)) === '["Choose the map"]', 'one primary button before a map is open (Continue is plain): ' + JSON.stringify(await visPri(p)));
    await openPanel(p);
    check(JSON.stringify(await visPri(p)) === '["Get the map"]', 'with the panel open, Get the map is the one primary button (Choose the map and Continue plain)');
    check(await E(p, 'document.getElementById("lcSrc").value === "wc2021" && document.querySelectorAll("#lcSrc option").length === 9 && /Getting the map sends your area to Microsoft Planetary Computer/.test(document.getElementById("lcPanel").innerText)'), 'default map ESA WorldCover 2021 (9 maps in one list), and the privacy line');
    await p.click('#lcGet'); await sleep(200);
    check((await msg(p)) === 'Draw your area on the map first, or choose This map view.', 'no area: "' + (await msg(p)) + '"');
    /* draw a box with the mouse across 39° N and over the NoData corner (about 6.6 x 4.4 km) */
    await E(p, 'PV.lcState.mv.map.setView([38.99, 26.345], 12, {animate:false})'); await sleep(200);
    await p.click('#lcDraw'); await sleep(150);
    const mb = await (await p.$('#lcMap .pvmap-map')).boundingBox();
    await p.mouse.move(mb.x + mb.width / 2 - 110, mb.y + mb.height / 2 - 75); await p.mouse.down(); await p.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2, { steps: 5 }); await p.mouse.move(mb.x + mb.width / 2 + 110, mb.y + mb.height / 2 + 75, { steps: 5 }); await p.mouse.up(); await sleep(250);
    const drawn = await E(p, '({box: PV.lcState.box, txt: document.getElementById("lcAreaTxt").textContent, again: (document.getElementById("lcDraw") || {}).textContent, drag: PV.lcState.mv.map.dragging.enabled()})');
    check(!!drawn.box && drawn.box[1] < 38.975 && drawn.box[3] > 39 && drawn.box[0] < 26.3417 && /^Your area: [\d.]+ × [\d.]+ km, [\d.]+ km²\. This map fits up to about 4,2\d0 km² here\.$/.test(drawn.txt) && drawn.again === 'Draw again' && drawn.drag, 'a box drawn with the mouse across 39° N: "' + drawn.txt + '"');
    check(mock.log.length === 0, 'nothing is asked of the catalogue before Get the map (' + mock.log.length + ' requests)');
    await shot(p, 'mock_panel');
    /* limits and errors */
    await p.click('input[name=lcArea][value=view]'); await sleep(150);
    await E(p, 'PV.lcState.mv.map.setView([39.0, 26.37], 8, {animate:false})'); await sleep(200);
    await p.click('#lcGet'); await sleep(200);
    check(/^Your area is \d+ × \d+ km, [\d,]+ km²\. The page can hold about 4,2\d0 km² of this map here\. Zoom in, or draw a smaller area\.$/.test(await msg(p)), 'This map view too large, told as an area (0.7.0): "' + (await msg(p)) + '"');
    await setBox(p, [26.36, 39.0, 26.362, 39.001]); await p.click('#lcGet'); await sleep(200);
    check((await msg(p)) === 'Your area is 0.17 × 0.11 km. Draw an area of at least 1 × 1 km: a sample needs room.', 'area too small: "' + (await msg(p)) + '"');
    check(mock.log.length === 0, 'the limits are checked before anything is asked (' + mock.log.length + ' requests)');
    for (const [mode, want] of [['empty', 'No map tiles cover your area (open sea, or outside the map). Draw another area.'], ['503', 'The catalogue did not answer. Try again in a minute.'], ['429', 'The catalogue asks to slow down. Try again in a minute.']]) {
      mock.search = mode; await setBox(p, drawn.box); await getMap(p);
      check((await msg(p)) === want && !(await E(p, '!!PV.smpState.map')), mode + ': "' + (await msg(p)) + '"');
    }
    mock.search = 'normal';
    await setBox(p, [26.301, 38.905, 26.335, 38.97]); await getMap(p);
    check((await msg(p)) === 'Your area holds only NoData (sea, or no map there). Draw another area.', 'an area of NoData only: "' + (await msg(p)) + '"');
    mock.delay = 1500; await setBox(p, drawn.box);
    await p.click('#lcGet'); await W(p, '!!document.getElementById("lcUCancel")'); await sleep(300);
    await p.click('#lcUCancel'); await W(p, '!PV.lcState.busy'); mock.delay = 0;
    check((await msg(p)) === 'Stopped. Nothing was kept.' && !(await E(p, '!!PV.smpState.map')), 'Cancel: "' + (await msg(p)) + '"');

    /* 2b. (0.4.1) the 180° meridian, a copy of the world, size messages by the way the area is given, one failed
       request tried again, the system of a ready map, and a map file opened while a ready map is still built */
    {
      const q = await openPage('sample.html', true);
      await openPanel(q);
      const n0 = mock.log.length;
      await setBox(q, [179.95, -17.0, 180.05, -16.9]); await q.click('#lcGet'); await sleep(200);
      check((await msg(q)) === 'Draw an area that does not cross the 180° meridian.' && mock.log.length === n0, 'a box across the 180° meridian (179.95 to 180.05 E): "' + (await msg(q)) + '", nothing asked');
      await E(q, 'PV.lcState.mv.map.setView([39.0, 386.36], 13, {animate:false})'); await sleep(200);
      await q.click('input[name=lcArea][value=view]'); await sleep(300);
      const vt = await E(q, 'document.getElementById("lcAreaTxt").textContent'), vw = +((/^Your area: ([\d.]+) ×/.exec(vt) || [])[1]);
      check(vw > 1 && vw < 30, 'This map view on the copy of the world east of 180° (Lesvos at longitude 386): "' + vt + '"');
      await E(q, () => { const U = PV.lcState; U.areaMode = 'file'; U.file = { name: 'big.geojson' }; U.fileBox = [25.5, 38.5, 26.6, 39.3]; PV.lcpanel._paint(); });
      await q.click('#lcGet'); await sleep(200);
      check(/^Your area is \d+ × \d+ km, [\d,]+ km²\. The page can hold about 4,2\d0 km² of this map here\. Use a smaller area file, or draw an area\.$/.test(await msg(q)), 'an area file that is too large: "' + (await msg(q)) + '"');
      /* just over the limit (64 million pixels since 0.7.0): the two areas are whole square km and never read the same */
      const dLon = 65.6 / (111.32 * Math.cos(39.1 * Math.PI / 180)), dLat = 65.6 / 110.57;
      await setBox(q, [26.0, 38.8, 26.0 + dLon, 38.8 + dLat]); await q.click('#lcGet'); await sleep(200);
      const over = /^Your area is 66 × 66 km, ([\d,]+) km²\. The page can hold about ([\d,]+) km² of this map here\. Draw a smaller area\.$/.exec(await msg(q));
      check(!!over && +over[1].replace(/,/g, '') > +over[2].replace(/,/g, '') && +over[1].replace(/,/g, '') < 1.03 * +over[2].replace(/,/g, ''), 'an area just over the limit: "' + (await msg(q)) + '"');
      /* a rectangle that is not a square: 100 x 40 km fits where 66 x 66 km does not, and the panel says the limit as an area */
      await setBox(q, [25.6, 38.9, 25.6 + 100 / (111.32 * Math.cos(39.08 * Math.PI / 180)), 38.9 + 40 / 110.57]);
      const long = await E(q, '({ txt: document.getElementById("lcAreaTxt").textContent, bad: PV.landcover.areaProblem(PV.landcover.source("wc2021"), PV.lcState.box, "draw") })');
      check(/^Your area: 100 × 40 km, [34],\d{3} km²\. This map fits up to about 4,2\d0 km² here\.$/.test(long.txt) && long.bad === null, 'a long rectangle of the same area as the limit allows passes, and the text is true for it: "' + long.txt + '"');
      /* the whole of Lesvos as it was drawn in the test of 23 December (67 x 46 km, 46 million pixels): it fits now */
      const lesvos = await E(q, '(() => { const b = [25.83, 38.96, 26.62, 39.39], s = PV.landcover.source("wc2021"); return { bad: PV.landcover.areaProblem(s, b, "draw"), px: Math.round((b[2] - b[0]) * 12000) * Math.round((b[3] - b[1]) * 12000), txt: PV.landcover.areaText(s, b), esri: PV.landcover.areaText(PV.landcover.source("io2023"), b) }; })()');
      check(lesvos.bad === null && lesvos.px > 46e6 && lesvos.px < 64e6 && /^Your area: 68 × 48 km, 3,2\d\d km²\. This map fits up to about 4,2\d0 km² here\.$/.test(lesvos.txt) && /fits up to about 6,400 km² here\.$/.test(lesvos.esri), 'the whole of Lesvos (' + (lesvos.px / 1e6).toFixed(1) + ' million pixels of ESA WorldCover) fits: "' + lesvos.txt + '"');
      check(mock.log.length === n0, 'none of these asked anything (' + (mock.log.length - n0) + ' requests)');
      mock.failOnce = 1;
      await setBox(q, [drawn.box[0] + 360, drawn.box[1], drawn.box[2] + 360, drawn.box[3]]); await getMap(q);
      await W(q, '!PV.smpState.map || PV.smpState.areaState === "done"');
      const wr = await E(q, '(() => { const M = PV.smpState.map; return M ? { a: M.source.area_lonlat, chg: !!document.querySelector("[data-chg=\\"m1\\"]"), crs: (document.querySelector("#stepBody .crsrow") || {}).textContent || "" } : null; })()');
      check(!!wr && wr.a.every((v, i) => Math.abs(v - +drawn.box[i].toFixed(6)) < 1e-6) && mock.failOnce === 0, 'a box drawn on the copy of the world east of 180° (from ' + (drawn.box[0] + 360).toFixed(3) + ' E) is read as the same place, after one tile request that failed was tried again: ' + (wr ? JSON.stringify(wr.a) : await msg(q)));
      check(!!wr && !wr.chg && /4326/.test(wr.crs) && /from the catalogue/.test(wr.crs), 'a ready map: its coordinate system is shown without Change: "' + (wr && wr.crs) + '"');
      await W(q, '/Dashed line/.test((document.querySelector("#stepBody .pvmap-keyt") || {}).textContent || "")', 60000).catch(() => {});
      const key = await E(q, '(document.querySelector("#stepBody .pvmap-keyt") || {}).textContent || ""');
      check(key === 'Dashed line: the edge of the map. NoData inside it is not drawn.', 'a ready map: the key of the map says "the edge of the map", not of a map file: "' + key + '"');
      await openPanel(q);
      mock.delay = 1500; await setBox(q, drawn.box);
      await q.click('#lcGet'); await W(q, '!!document.getElementById("lcUCancel")');
      await (await q.$('#mfile')).uploadFile(ROOT + '/demo/worldcover_2021_v200_lesvos_demo.tif');
      await W(q, 'PV.smpState.map && PV.smpState.map.name === "worldcover_2021_v200_lesvos_demo.tif" && !PV.lcState.busy');
      await sleep(5000); mock.delay = 0;
      const rc = await E(q, '({ name: PV.smpState.map && PV.smpState.map.name, msg: PV.lcState.msg, open: !!document.getElementById("lcPanel"), busy: PV.lcState.busy })');
      check(rc.name === 'worldcover_2021_v200_lesvos_demo.tif' && !rc.msg && !rc.open && !rc.busy, 'a map file opened while a ready map is built: the build stops quietly and the file stays (' + JSON.stringify(rc) + ')');
      await q.close(); await rearm(p);
    }

    /* 3. the map */
    mock.log = []; await setBox(p, drawn.box); await getMap(p);
    await W(p, 'PV.smpState.areaState === "done"');
    const M1 = await E(p, '(() => { const M = PV.smpState.map; return M && { name: M.name, stem: M.stem, W: M.R.W, H: M.R.H, crs: M.crs.code, origin: M.R.origin, sha: M.contentSha, src: M.source }; })()');
    const tiles = mock.log.filter((l) => /blob/.test(l)).map((l) => l.split('/').pop());
    check(!!M1 && M1.crs === '4326' && M1.src.items.length === 2 && M1.src.items.every((it) => /2021_v200_MOCK[NS]$/.test(it.id)) && tiles.every((t) => /2021_v200/.test(t)), 'the map opens from the two 2021 tiles only (the 2020 tiles of the search are left out): ' + (M1 ? M1.name + ', ' + M1.W + ' × ' + M1.H + ' px' : await msg(p)));
    check(M1 && /2021-01-01T00:00:00Z\/2021-12-31T23:59:59Z/.test(mock.lastSearch.datetime) && mock.lastSearch.collections[0] === 'esa-worldcover', 'the search asks for esa-worldcover in 2021');
    if (M1) {
      const tg = M1.src.target_grid, ex = expectWc(tg);
      check(Math.abs(tg.origin[0] - (26.30 + ex.gc0 * PXD)) < 1e-12 && Math.abs(tg.origin[1] - (39.10 - ex.gr0 * PXD)) < 1e-12 && tg.pixel[0] === PXD && M1.src.aligned === true && M1.src.resampling === 'nearest',
        'the window keeps the grid of the tiles (origin on a pixel edge of the global grid, pixel 1/12000°, aligned, no resampling): column ' + ex.gc0 + ', row ' + ex.gr0);
      check(M1.sha === contentSha(ex.a), 'every pixel equals the class of the formula, across the tile boundary at 39° N and with the NoData corner (checksum of the expected ' + tg.width + ' × ' + tg.height + ' array)');
      const nd = Array.from(ex.a).filter((v) => v === 0).length, b39 = 1200 - ex.gr0;
      const picks = [[0, 0], [5, b39 - 1], [5, b39], [tg.width - 1, tg.height - 1], [3, tg.height - 2]];
      const got = await E(p, async (pk) => { const R = PV.smpState.map.R, out = []; for (const [i, j] of pk) out.push((await PV.raster.readPixel(R, i, j))[0]); return out; }, picks);
      check(nd > 0 && got[4] === 0 && JSON.stringify(got) === JSON.stringify(picks.map(([i, j]) => ex.a[j * tg.width + i])), 'pixels on both sides of 39° N, at the corners and in the NoData corner read as expected: ' + JSON.stringify(got) + ' (' + nd + ' NoData pixels in the window)');
      check(ex.gc0 <= 600 && ex.gc0 + tg.width > 600 && ex.gr0 <= 1300 && ex.gr0 + tg.height > 1300, 'the window holds the pixel that the "changed file" of part 6 alters (column 600, row 1300 of the global grid)');
    }
    const cls = await E(p, 'PV.smpState.classes.map((c) => [c.code, c.name, c.colour, c.nameSrc, c.include])');
    check(JSON.stringify(cls.map((c) => c[0])) === JSON.stringify(WC6.map(String)) && cls.find((c) => c[0] === '50')[1] === 'Built-up area' && cls.find((c) => c[0] === '50')[2] === '#fa0001' && cls.every((c) => c[3] === 'source' && c[4]),
      'class table: codes ' + cls.map((c) => c[0]).join(', ') + ', names and colours from the catalogue (code 50 "' + cls.find((c) => c[0] === '50')[1] + '", ' + cls.find((c) => c[0] === '50')[2] + '), all in the sample');
    let ck = await checksOf(p);
    check(ck.some((c) => /^pass Map: ESA WorldCover 2021 from Planetary Computer/.test(c)) && ck.some((c) => /^pass Classes: Class names from ESA WorldCover 2021/.test(c)) && !ck.some((c) => /SHA-256 not computed|GeoTIFF readable/.test(c)), 'checks: the source of the map and of the class names; no "SHA-256 not computed"');
    const s1 = await E(p, '({ kv: document.querySelector("#stepBody table.kv").innerText, save: !!document.querySelector("[data-pv-savecopy]"), note: (document.querySelector(".pv-savecopy") || {}).innerText || "", panel: !!document.getElementById("lcPanel"), toast: document.getElementById("toast").textContent })');
    check(!s1.panel && /Source\tESA WorldCover 2021, [\d.]+ × [\d.]+ km, 2 tiles from Microsoft Planetary Computer, held in memory/.test(s1.kv) && /Licence\t© ESA WorldCover project 2021 \/ Contains modified Copernicus Sentinel data \(2021\) processed by ESA WorldCover consortium\. CC BY 4\.0, doi:10\.5281\/zenodo\.7254221/.test(s1.kv),
      'step 1 shows the source and the licence of the map; the panel closed');
    check(s1.save && /Works offline, and stays the same even if the provider changes the file\./.test(s1.note) && s1.toast === 'Map ready. The sampling record keeps where it came from, so Compare can load it again.', 'the plain link "Save a copy as GeoTIFF" with its reason, and the toast');
    check(JSON.stringify(await visPri(p)) === '["Continue"]', 'with a map open, Continue is the one primary button: ' + JSON.stringify(await visPri(p)));
    await shot(p, 'mock_step1_map');
    /* the GeoTIFF copy */
    await p.click('[data-pv-savecopy]');
    await W(p, '!PV.tiffwrite._UI.busy && !!PV.tiffwrite._UI.last', 120000).catch(() => {});
    const copyName = await E(p, '(PV.tiffwrite._UI.last || {}).name || ""');
    const COPY = DIR + '/' + copyName;
    for (let i = 0; i < 100 && !(copyName && fs.existsSync(COPY)); i++) await sleep(100);
    check(/^esa-worldcover_2021_epsg4326_26\.3\d{0,3}_39\.0\d{0,3}_0\.00008333deg_\d+x\d+\.tif$/.test(copyName) && fs.existsSync(COPY) && (await E(p, 'PV.tiffwrite._UI.last.checked')), 'Save a copy as GeoTIFF: ' + copyName + ', read back with the same pixel checksum');
    await step(p, 2);
    check(await E(p, '[...document.querySelectorAll("#ctab .src")].filter((e) => e.textContent === "from the map").length === 6 && !document.getElementById("preset")'), 'step 3: every name marked "from the map", no WorldCover preset button');
    const f1 = await drawAndSave(p, DIR, 'mock WorldCover');
    const rec = JSON.parse(fs.readFileSync(f1.json, 'utf8')), recTxt = fs.readFileSync(f1.json, 'utf8');
    const ms = rec.map.source || {};
    check(rec.map.sha256 === null && rec.map.content_sha256 === M1.sha && ms.kind === 'landcover' && ms.collection === 'esa-worldcover' && ms.year === 2021 && ms.items.length === 2 && ms.items.every((it) => it.href.startsWith(BLOB) && !it.href.includes('?')) &&
      !/sig=|st=mock/.test(recTxt) && ms.resampling === 'nearest' && ms.aligned === true && JSON.stringify(ms.target_grid) === JSON.stringify(M1.src.target_grid) && ms.area_polygon && ms.area_from === 'drawn' && ms.licence === 'CC BY 4.0' && /ESA WorldCover project 2021/.test(ms.credit) && ms.classes.length === 11,
      'record: map.source (collection, 2 tiles with plain addresses, no token, target grid, nearest, area, class table, licence, credit) and map.content_sha256');
    check(rec.notes.some((n) => /^The map is ESA WorldCover 2021, read from Microsoft Planetary Computer \(2 tiles\).*not resampled/.test(n)) && rec.notes.some((n) => /^Map source and licence: © ESA WorldCover project 2021/.test(n)) && !rec.notes.some((n) => /SHA-256 was not computed/.test(n)), 'record notes: where the map came from, its grid, and its licence');
    const plan = await E(p, 'PV.smpState.out.html');
    check(/Map source and licence<\/td><td>© ESA WorldCover project 2021/.test(plan) && /CC BY 4\.0/.test(plan) && plan.includes(M1.sha) && /built from 2 tiles of esa-worldcover/.test(plan), 'sampling plan: the source and licence row, and the map row with the pixel checksum');
    const csv1 = fs.readFileSync(f1.int, 'utf8').split(/\r?\n/)[1] || '';
    check(/,EPSG:4326,/.test(csv1) && /^[PB]\d+,\d+\.\d{8},\d+\.\d{8},/.test(csv1), 'the points for interpreters are in EPSG:4326 with 8 decimals: ' + csv1);
    python('mock: the GeoTIFF copy as the map', ['--map', COPY, '--csv', f1.csv, '--geojson', f1.gj, '--record', f1.json, '--interpreters', f1.int], DIR + '/mock_check.json');
    await shot(p, 'mock_step6');
    await p.close();

    /* 3b. the GeoTIFF copy opened as a map file: its colour table and its class table (GDAL metadata) name the classes */
    p = await openPage('sample.html', true);
    await (await p.$('#mfile')).uploadFile(COPY); await W(p, 'PV.smpState.areaState === "done"');
    const cp = await E(p, '({ cls: PV.smpState.classes.map((c) => [c.code, c.name, c.colour, c.nameSrc]), kv: document.querySelector("#stepBody table.kv").innerText, ck: PV._smp.checks().map((c) => c.st + " " + c.t) })');
    check(cp.cls.every((c) => c[3] === 'source') && cp.cls.find((c) => c[0] === '50')[1] === 'Built-up area' && cp.cls.find((c) => c[0] === '50')[2] === '#fa0001' && /Source and licence\t© ESA WorldCover project 2021 .*CC BY 4\.0 \(from the file\)/.test(cp.kv) && cp.ck.includes('pass Class names from the file') && !cp.ck.some((c) => /preset/.test(c)),
      'the copy opened as a map file: class names and colours from the file (code 50 "' + cp.cls.find((c) => c[0] === '50')[1] + '"), the source and licence from its metadata, no WorldCover preset');
    await p.close();

    /* 4. an area file: its box is read, and its polygons become the area of interest */
    p = await openPage('sample.html', true);
    const AREA = DIR + '/lc_area.geojson';
    fs.writeFileSync(AREA, JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[26.335, 38.98], [26.385, 38.98], [26.39, 39.02], [26.36, 39.03], [26.335, 39.02], [26.335, 38.98]]] } }] }));
    await openPanel(p); await p.click('input[name=lcArea][value=file]'); await sleep(200);
    check(JSON.stringify(await visPri(p)) === '["Get the map"]', 'Open an area file: still one primary button');
    await (await p.$('#lcFile')).uploadFile(AREA); await W(p, '!!PV.lcState.fileBox');
    check(/lc_area\.geojson\. Its polygons also become the area of interest of step 2\./.test(await E(p, 'document.getElementById("lcPanel").innerText')), 'the panel names the file and says its polygons become the area of interest');
    await getMap(p); await W(p, 'PV.smpState.areaState === "done"');
    const A = await E(p, '({ aoi: PV.smpState.aoi && PV.smpState.aoi.name, inside: !!(PV.smpState.areas && PV.smpState.areas.aoi), from: PV.smpState.map && PV.smpState.map.source.area_from, box: PV.smpState.map && PV.smpState.map.source.area_lonlat })');
    check(A.aoi === 'lc_area.geojson' && A.inside && A.from === 'file:lc_area.geojson' && JSON.stringify(A.box) === JSON.stringify([26.335, 38.98, 26.39, 39.03]), 'the map is read for the box of the polygons, which become the area of interest (class areas inside them)');
    await p.close();

    /* 4b. (0.4.4, D-01 of the scenario dry run) a ready map and two polygons drawn on the map, both partly outside it, with a
       sample size set by the user: the sampling plan prints on one A4 page, and the licence appears once */
    p = await openPage('sample.html', true);
    const DRAWN = DIR + '/lc_drawn_aoi.geojson';
    fs.writeFileSync(DRAWN, JSON.stringify({ type: 'FeatureCollection', name: 'area_of_interest', features: [
      { type: 'Feature', properties: { id: 1, name: 'West', note: 'hills', area_ha: 475.6249 }, geometry: { type: 'Polygon', coordinates: [[[26.3350868, 38.9932906], [26.3596344, 38.9979601], [26.3546562, 39.0139675], [26.3253021, 39.0122335], [26.3350868, 38.9932906]]] } },
      { type: 'Feature', properties: { id: 2, name: 'East', note: 'near the coast', area_ha: 469.1163 }, geometry: { type: 'Polygon', coordinates: [[[26.3718224, 38.9818157], [26.3963699, 38.9852851], [26.3937950, 39.0024959], [26.3656425, 39.0007617], [26.3718224, 38.9818157]]] } }] }));
    await openPanel(p); await setBox(p, [26.33, 38.975, 26.39, 39.02]); await getMap(p); await W(p, 'PV.smpState.areaState === "done"');
    await step(p, 1); await (await p.$('#afile')).uploadFile(DRAWN);
    await W(p, '!!(PV.smpState.aoi && PV.smpState.aoi.drawn) && PV.smpState.areaState === "done"', 120000).catch(() => {});
    await step(p, 3); await setVal(p, '#ntot', 40);
    await step(p, 5); await setVal(p, '#seed', 20261219); await p.click('#draw');
    await W(p, 'PV.smpState.draw.state === "done" || PV.smpState.draw.state === "error"', 300000);
    if (await p.$('#sfew')) await p.click('#sfew');
    await W(p, 'PV._smp.exportReady()', 120000).catch(() => {});
    const r4b = await E(p, '({ html: PV.smpState.out && PV.smpState.out.html, notes: PV.smpState.out ? JSON.parse(PV.smpState.out.json).notes : [], drawn: !!(PV.smpState.aoi && PV.smpState.aoi.drawn) })');
    if (r4b.html) {
      fs.writeFileSync(DIR + '/mock_plan_drawn_aoi.html', r4b.html); r4b.notes.forEach((n) => console.log('         note: ' + n));
      const pf = await browser.newPage();
      await pf.goto('file:///' + ROOT + '/sample.html'); await pf.setContent(r4b.html.replace('<head>', '<head><base href="file:///' + ROOT + '/">'), { waitUntil: 'load' });
      const pl = await pf.evaluate(() => { const sh = document.querySelector('.sheet'), mm = sh.offsetWidth / 210, k = Array.from(sh.children); return { used: (k[k.length - 1].getBoundingClientRect().bottom - sh.getBoundingClientRect().top) / mm + 14, text: document.body.innerText, notes: [...document.querySelectorAll('ul li')].map((li) => li.textContent) }; });
      const pdf = await pf.pdf({ path: DIR + '/mock_plan_drawn_aoi.pdf', format: 'A4', printBackground: true, preferCSSPageSize: true });
      const pages = (Buffer.from(pdf).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
      await pf.close();
      const lic = (pl.text.match(/© ESA WorldCover project 2021/g) || []).length;
      check(r4b.drawn && r4b.notes.some((n) => /^Points were drawn only inside the area of interest( \([^)]*\))?: 2 polygons drawn on the map, [\d,.]+ ha \(geodesic, WGS 84\)\.$/.test(n)) && r4b.notes.some((n) => /^Polygons 1 and 2 lie partly outside the map\./.test(n)) && r4b.notes.some((n) => /set by the user to 40/.test(n)),
        'a ready map with 2 drawn polygons partly outside it and n = 40: the notes say so in short sentences');
      check(lic === 1 && r4b.notes.some((n) => /^Map source and licence: /.test(n)) && !pl.notes.some((n) => /^Map source and licence: /.test(n)), 'the licence appears once in the plan (its row), and stays in the notes of the record');
      check(pages === 1 && pl.used <= 287, 'the sampling plan of this case prints on ' + pages + ' A4 page (' + pl.used.toFixed(1) + ' mm of 297 used, at most 287; 311.6 mm in the dry run of 0.4.3)');
    } else check(false, 'the sample of a ready map with drawn polygons was drawn (' + (await E(p, 'PV.smpState.draw.state + " " + (PV.smpState.draw.msg || "")')) + ')');
    await p.close();

    /* 5. Esri land cover across two UTM zones: the grid of zone 35 (the area centre), tile 34 fitted by nearest */
    p = await openPage('sample.html', true);
    await openPanel(p);
    await E(p, () => { const s = document.getElementById('lcSrc'); s.value = 'io2023'; s.dispatchEvent(new Event('change')); });
    mock.log = []; await setBox(p, [23.975, 38.48, 24.035, 38.52]); await getMap(p);
    await W(p, 'PV.smpState.areaState === "done"');
    const M2 = await E(p, '(() => { const M = PV.smpState.map; return M && { W: M.R.W, H: M.R.H, crs: M.crs.code, sha: M.contentSha, src: M.source, resampled: M.R.resampled }; })()');
    check(!!M2 && M2.crs === '32635' && M2.src.items.map((i) => i.id).join(',') === '35S-2023,34S-2023' && M2.src.aligned === false && M2.resampled, 'Esri land cover 2023: the grid of UTM zone 35 (the area centre), tile 35 first, tile 34 fitted by nearest; the 2022 tile left out: ' + (M2 ? M2.W + ' × ' + M2.H + ' px, ' + M2.src.items.map((i) => i.id).join(', ') : await msg(p)));
    if (M2) {
      const tg = M2.src.target_grid, ex = expectIo(tg);
      check(Math.abs((tg.origin[0] - IO_T[35].x0) / 10 - Math.round((tg.origin[0] - IO_T[35].x0) / 10)) < 1e-9 && tg.pixel[0] === 10, 'the target grid is the 10 m grid of tile 35: origin ' + tg.origin.join(', '));
      check(M2.sha === contentSha(ex.a) && ex.from34 > 1000, 'every pixel as expected: tile 35 where it has a class, else tile 34 at the pixel its centre falls in through proj4 (' + ex.from34 + ' pixels from zone 34, checksum of the expected array)');
    }
    const cl2 = await E(p, 'PV.smpState.classes.map((c) => [c.code, c.name, c.colour, c.include])');
    const clouds = cl2.find((c) => c[0] === '10');
    check(!!clouds && clouds[1] === 'Clouds' && clouds[3] === false && cl2.filter((c) => c[0] !== '10').every((c) => c[3]) && cl2.find((c) => c[0] === '2')[1] === 'Trees' && cl2.find((c) => c[0] === '2')[2] === '#397d49', 'class table from file:values with the colours of the files: Clouds left out by default, Trees #397d49');
    ck = await checksOf(p);
    check(ck.some((c) => /Left out because it is not land cover \(tick it in step 3 to include it\): 10 Clouds/.test(c)), 'checks: Clouds left out because it is not land cover');
    /* its GeoTIFF copy keeps Clouds left out when it is opened as a map file (0.4.1: "include" in PV_CLASSES) */
    await p.click('[data-pv-savecopy]');
    await W(p, '!PV.tiffwrite._UI.busy && !!PV.tiffwrite._UI.last', 120000).catch(() => {});
    const ioName = await E(p, '(PV.tiffwrite._UI.last || {}).name || ""'), IOCOPY = DIR + '/' + ioName;
    for (let i = 0; i < 100 && !(ioName && fs.existsSync(IOCOPY)); i++) await sleep(100);
    if (ioName && fs.existsSync(IOCOPY)) {
      const q5 = await openPage('sample.html', true);
      /* the browser touches the saved file once more, a moment after the next page sets its download folder; a page that
         opens the file in between cannot read it ("This is not a GeoTIFF", seen on 21/12/2026 also with the code of
         0.4.4): wait until the file is at rest */
      const m0 = fs.statSync(IOCOPY).mtimeMs, b0 = fs.readFileSync(IOCOPY).length;
      for (let i = 0; i < 60 && Date.now() - fs.statSync(IOCOPY).mtimeMs < 1500; i++) await sleep(100);
      console.log('         (the copy: ' + b0 + ' bytes; last written ' + Math.round(fs.statSync(IOCOPY).mtimeMs - m0) + ' ms after it was first seen)');
      await (await q5.$('#mfile')).uploadFile(IOCOPY); await W(q5, 'PV.smpState.areaState === "done"');
      const cl5 = await E(q5, 'PV.smpState.classes.map((c) => [c.code, c.include])');
      check(/^io-lulc-annual-v02_2023_epsg32635_\d+_\d+_10m_\d+x\d+\.tif$/.test(ioName) && cl5.some((c) => c[0] === '10' && c[1] === false) && cl5.filter((c) => c[0] !== '10').every((c) => c[1]),
        'the GeoTIFF copy of the Esri map (' + ioName + ') opened as a map file: Clouds still left out, every other class in the sample');
      await q5.close(); await rearm(p);
    } else check(false, 'the GeoTIFF copy of the Esri map was saved (' + ioName + ')');
    await step(p, 5); await setVal(p, '#seed', SEED); await p.click('#draw'); await W(p, 'PV._smp.exportReady() || PV.smpState.draw.state === "error"', 300000);
    const rec2 = JSON.parse(await E(p, 'PV.smpState.out.json'));
    check(rec2.notes.some((n) => /fitted onto the grid of EPSG:32635 by nearest neighbour/.test(n)) && rec2.notes.some((n) => /not land cover, left out by default/.test(n)) && rec2.map.source.aligned === false, 'record notes: the tiles of another system fitted by nearest, and Clouds left out by default');
    await p.close();

    /* 6. compare.html: the map of the sampling record built again, a changed file, the copy, another map, the report */
    const C1 = await openPage('compare.html', true);
    check(await E(C1, '/load the map of a sampling record/.test(document.getElementById("lcRecOpen").textContent)'), 'compare step 1 offers "or load the map of a sampling record"');
    await (await C1.$('#lcRecFile')).uploadFile(f1.json);
    await W(C1, '!!PV.cmpState.map && !PV.lcState.c.busy');
    const c1 = await E(C1, '({ src: !!PV.cmpState.map.source, sha: PV.cmpState.map.contentSha, rec: !!PV.cmpState.sampling, card: !!document.getElementById("lcLoad") })');
    let cc = await checksOf(C1, 'compare');
    check(c1.src && c1.sha === M1.sha && c1.rec && !c1.card && cc.some((c) => /^pass Sampling record: Made from this map \(The checksum of the pixels of the ready map in the record is the one of the map opened here, built again from the record\.\)/.test(c)),
      'the record is read and its map built again: same pixel checksum, "Made from this map", no card left');
    check(JSON.stringify(await visPri(C1)) === '["Continue"]', 'compare step 1 with the map: one primary button');
    /* labels for the report: every main point labelled with its stratum name */
    const full = fs.readFileSync(f1.csv, 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
    const LAB = DIR + '/mock_interp-A_labels.csv';
    fs.writeFileSync(LAB, 'point_id,label,confidence,x,y,crs,interpreter_id\n' + full.filter((r) => r[6] === '0').map((r, k) => [r[0], k % 9 === 0 ? 'Grassland' : r[5], 'high', r[1], r[2], r[3], 'interp-A'].join(',')).join('\n') + '\n');
    await step(C1, 1); await (await C1.$('#lfile')).uploadFile(LAB, f1.csv); await sleep(400);
    await step(C1, 2); await W(C1, 'PV.cmpState.sample.state === "done"');
    await step(C1, 3); await W(C1, '!!document.getElementById("confirmMap")'); await C1.click('#confirmMap'); await sleep(200);
    await step(C1, 5); await W(C1, '!!PV.cmpState.html || !!document.getElementById("rwait") && /could not/.test(document.getElementById("rwait").textContent)', 120000);
    const rep = await E(C1, 'PV.cmpState.html');
    const nCred = (rep.match(/© ESA WorldCover project 2021 \/ Contains modified Copernicus Sentinel data \(2021\) processed by ESA WorldCover consortium/g) || []).length;
    check(rep.includes('pixels: ') && rep.includes(M1.sha) && nCred >= 1 && !/© ESA WorldCover project \/ Contains modified Copernicus Sentinel data \(2021\) processed by ESA WorldCover consortium \(CC BY 4\.0\)/.test(rep),
      'report: the pixel checksum in the row of the classified map, and the credit of the source (not the generic WorldCover line)');
    const stem6 = await E(C1, 'PV.cmpState.model.meta.stem');
    check(stem6.startsWith(M1.stem + '_') && /^[A-Za-z0-9._-]+$/.test(stem6) && /^esa-worldcover-2021_\d+\.\d{2}N_\d+\.\d{2}E_\d{4}-\d{2}-\d{2}$/.test(stem6), 'report file names use the stem of sample.html, with no spaces or commas (D-03): ' + stem6 + '_ACCURACY_REPORT.html');
    /* (0.7.0) a ready map is counted on every pixel whatever its size: the page and the report do not say that it is
       counted on an overview above 40 million pixels */
    check(/Largest raster counted at full resolution<\/td><td class="num">40 million pixels; above that an overview is counted\. A ready land cover map, as the one of this report, is counted on every pixel whatever its size<\/td>/.test(rep), 'report, rules used: the rule of 40 million pixels is said with what holds for a ready map');
    await step(C1, 4); await C1.click('#acomp'); await sleep(300);
    const how6 = await E(C1, '(document.getElementById("areasBtn") || { parentElement: { innerText: "" } }).parentElement.innerText.replace(/\\s+/g, " ").trim()');
    check(/Counts the pixels of each class\. A ready land cover map is counted on every pixel, whatever its size\.$/.test(how6) && !/overview/.test(how6), 'compare.html, "Measure on the map" with a ready map: "' + how6 + '"');
    await C1.close();
    mock.changed = true;
    const C2 = await openPage('compare.html', true);
    await step(C2, 1); await (await C2.$('#lfile')).uploadFile(f1.json); await sleep(300); await step(C2, 0);
    check(await E(C2, '!!document.getElementById("lcLoadGo") && /This sampling record uses a ready land cover map/.test(document.getElementById("lcLoad").innerText)') && JSON.stringify(await visPri(C2)) === '["Load the map of the sampling record"]',
      'a sampling record in step 2: step 1 shows the card with one primary button, Load the map of the sampling record');
    await C2.click('#lcLoadGo'); await W(C2, '!PV.lcState.c.busy && !!PV.cmpState.map');
    const lm = await E(C2, '(document.getElementById("lcLoadMsg") || {}).textContent || ""'), lmc = await E(C2, '(document.getElementById("lcLoadMsg") || {}).className || ""');
    cc = await checksOf(C2, 'compare');
    check(lm === 'The map built now differs from the one the sample was drawn on: the provider changed the files. Continue with this map, or open the GeoTIFF copy saved with the sample below.' && lmc === 'note warn' && cc.some((c) => /^warn Sampling record: Not the map of the sampling record \(The map built now has other pixels/.test(c)),
      'one changed pixel in a tile: an amber note "' + lm + '", and a warning in the checks');
    check(!(await E(C2, '!!document.getElementById("lcLoadGo")')) && JSON.stringify(await visPri(C2)) === '["Continue"]', 'after the mismatch the card offers no second build; Continue is the one primary button: ' + JSON.stringify(await visPri(C2)));
    await shot(C2, 'mock_compare_changed');
    await C2.close();
    mock.changed = false;
    const C3 = await openPage('compare.html', true);
    await step(C3, 1); await (await C3.$('#lfile')).uploadFile(f1.json); await sleep(300); await step(C3, 0);
    mock.delay = 1500;                                          // the copy is opened while the map of the record is still being built
    await C3.click('#lcLoadGo'); await W(C3, '!!document.getElementById("lcCCancel")');
    await (await C3.$('#mfile')).uploadFile(COPY);
    await W(C3, '!!PV.cmpState.map && /^[0-9a-f]{64}$/.test(PV.cmpState.map.contentSha || "")');
    await sleep(5000); mock.delay = 0;
    const c3 = await E(C3, '({ file: !!PV.cmpState.map.file, src: !!PV.cmpState.map.source, busy: PV.lcState.c.busy, msg: PV.lcState.c.msg })');
    check(c3.file && !c3.src && !c3.busy && !c3.msg, 'compare: a map file opened while the map of the record is built stops the build quietly, and the file stays (' + JSON.stringify(c3) + ')');
    cc = await checksOf(C3, 'compare');
    check(cc.some((c) => /^pass Sampling record: Made from this map \(The checksum of the pixels of the ready map in the record is the one of the map opened here \(esa-worldcover_/.test(c)) && !(await E(C3, '!!document.getElementById("lcLoad")')),
      'the GeoTIFF copy opened instead: same pixel checksum, "Made from this map", the card goes');
    await (await C3.$('#mfile')).uploadFile(ROOT + '/demo/worldcover_2021_v200_lesvos_demo.tif');
    await W(C3, 'PV.cmpState.map && PV.cmpState.map.name === "worldcover_2021_v200_lesvos_demo.tif" && /^[0-9a-f]{64}$/.test(PV.cmpState.map.contentSha || "")');
    cc = await checksOf(C3, 'compare');
    check(cc.some((c) => /^warn Sampling record: Not the map of the sampling record \(worldcover_2021_v200_lesvos_demo\.tif has other pixels than the ready map of the record/.test(c)) && (await E(C3, '!!document.getElementById("lcLoadGo")')),
      'another map file: "Not the map of the sampling record", and the card offers to load the right one');
    await shot(C3, 'mock_compare_other');
    await C3.close();

    /* 7. the points file for interpreters opens in step 3 of index.html without a question */
    const I1 = await openPage('index.html', true);
    await I1.click('#pathCoord'); await step(I1, 2);
    await (await I1.$('#pfile')).uploadFile(f1.int); await W(I1, 'PV.state.built && PV.state.crsConfirmed', 60000).catch(() => {});
    const ip = await E(I1, '({ n: PV.state.built && PV.state.built.pts.length, crs: PV.state.pointsCrs && PV.state.pointsCrs.code, ok: PV.state.crsConfirmed })');
    check(ip.ok && ip.crs === '4326' && ip.n === full.length, 'index.html step 3: the interpreters file opens in EPSG:4326 without a question (' + ip.n + ' points)');
    await I1.close();

    /* 8. (0.7.0) a ready map above 40 million pixels: up to 64 million are read, and every pixel is counted. The whole of
       Lesvos needs 46 million pixels of ESA WorldCover, which the page refused before */
    {
      const q = await openPage('sample.html', true);
      await openPanel(q);
      mock.search = 'big'; mock.log = [];
      const box = [10.0 + 60 * PXD, 45.0 - 4900 * PXD, 10.0 + 9540 * PXD, 45.0 - 40 * PXD];      // 9,480 x 4,860 pixels of the tile
      await setBox(q, box);
      const t8 = Date.now(); await getMap(q, 600000);
      const B = await E(q, async () => {
        const S = PV.smpState, M = S.map; if (!M) return { msg: (document.getElementById('lcMsg') || {}).textContent };
        const t0 = Date.now(); while (S.areaState !== 'done' && S.areaState !== 'toolarge' && S.areaState !== 'error' && Date.now() - t0 < 120000) await new Promise((r) => setTimeout(r, 200));
        const R = M.R, g = S.grid;
        return { W: R.W, H: R.H, sha: M.contentSha, exact: R.exactMax, ovr: R.ovr.map((o) => o.img.getWidth() + 'x' + o.img.getHeight()), state: S.areaState, level: g && g.level, gw: g && g.w, gh: g && g.h, origin: R.origin,
          pixels: S.areas ? S.areas.pixels : null, approx: S.areas ? S.areas.approximate : null, note: !!document.getElementById('ovrNote'), bytes: R.bytes };
      });
      const exp8 = (() => {
        if (!B.W) return null;
        const c0 = Math.round((B.origin[0] - BIG.x0) / PXD), r0 = Math.round((BIG.y0 - B.origin[1]) / PXD), d = new Uint8Array(B.W * B.H), n = {};
        for (let r = 0; r < B.H; r++) for (let c = 0; c < B.W; c++) { const v = bigClass(c0 + c, r0 + r); d[r * B.W + c] = v; n[v] = (n[v] || 0) + 1; }
        return { sha: contentSha(d), n };
      })();
      check(!!B.W && B.W * B.H > 40e6 && B.W * B.H <= 64e6, 'a ready map of ' + (B.W ? (B.W * B.H / 1e6).toFixed(1) + ' million pixels (' + B.W + ' × ' + B.H + ') is read in ' + ((Date.now() - t8) / 1000).toFixed(0) + ' s' : 'no map: ' + B.msg));
      if (B.W) {
        check(B.sha === exp8.sha, 'every pixel of it is the one of the formula (pixel checksum ' + String(B.sha).slice(0, 12) + ')');
        check(B.state === 'done' && B.level === 'full resolution' && B.gw === B.W && B.gh === B.H && B.approx === false && !B.note, 'the classes are counted on every pixel, not on an overview, and nothing asks for overviews: ' + B.state + ', ' + B.level);
        check(!!B.pixels && Object.keys(exp8.n).every((k) => B.pixels[k] === exp8.n[k]) && Object.keys(B.pixels).length === 6, 'the pixel count of each of the 6 classes is exact: ' + JSON.stringify(B.pixels));
        check(B.exact === B.W * B.H && B.ovr.length >= 2 && +B.ovr[B.ovr.length - 1].split('x')[0] <= 1024, 'smaller levels are kept for the pictures only (' + B.ovr.join(', ') + '); a map under 40 million pixels has none, as before');
      }
      await q.close();
      mock.search = 'normal';
    }

    /* 9. (0.7.0) a reload of the page keeps the panel: open again, with the map chosen, the area drawn and the view */
    {
      const q = await openPage('sample.html', true);
      await openPanel(q); mock.log = [];
      await setBox(q, drawn.box, 'io2022'); await E(q, 'PV.lcState.mv.map.setView([38.99, 26.345], 12, {animate:false})'); await sleep(250);
      const st = () => E(q, () => { const U = PV.lcState, pn = document.getElementById('lcPanel'); return { panel: !!pn && pn.offsetParent !== null, src: (document.getElementById('lcSrc') || {}).value, box: U.box, mode: U.areaMode, txt: (document.getElementById('lcAreaTxt') || {}).textContent, rect: !!(U.layers && U.layers.box), c: U.mv ? U.mv.map.getCenter() : null, z: U.mv ? U.mv.map.getZoom() : null }; });
      const b0 = await st();
      await q.reload(); await W(q, 'document.readyState === "complete"'); await sleep(700);
      const b1 = await st();
      check(b1.panel && b1.src === 'io2022' && JSON.stringify(b1.box) === JSON.stringify(b0.box) && b1.mode === 'draw' && b1.rect && b1.txt === b0.txt && /^Your area: /.test(b1.txt), 'after a reload the panel "Ready land cover map" is open again with its map and the area that was drawn: "' + b1.txt + '"');
      check(!!b1.c && Math.abs(b1.c.lat - b0.c.lat) < 1e-3 && Math.abs(b1.c.lng - b0.c.lng) < 1e-3 && b1.z === b0.z && mock.log.length === 0, 'its map shows the same place, and the reload asked nothing of the catalogue');
      await shot(q, 'mock_after_reload');
      await q.click('#lcClose'); await sleep(200);
      await q.reload(); await W(q, 'document.readyState === "complete"'); await sleep(500);
      const closed = await E(q, '!document.getElementById("lcPanel")');
      await openPanel(q);
      const b2 = await st();
      check(closed && b2.src === 'io2022' && JSON.stringify(b2.box) === JSON.stringify(b0.box), 'a panel that was closed stays closed after a reload, and opens with the choices as they were');
      /* a new visit of the page in the same tab (a link, not a reload) is a new piece of work: the box of the last map is not there */
      await q.goto('file:///' + ROOT + '/index.html'); await sleep(300);
      await q.goto('file:///' + ROOT + '/sample.html'); await sleep(500);
      const nv = await E(q, '({ nav: performance.getEntriesByType("navigation")[0].type, stored: !!sessionStorage.getItem("pv1:panel:lc"), panel: !!document.getElementById("lcPanel"), box: PV.lcState.box, src: PV.lcState.src, mode: PV.lcState.areaMode })');
      check(nv.nav === 'navigate' && nv.stored && !nv.panel && nv.box === null && nv.src === 'wc2021' && nv.mode === 'draw', 'a new visit of the page in the same tab starts with the panel closed and nothing chosen: ' + JSON.stringify(nv));
      await q.close();
      const fresh = await openPage('sample.html', true);
      check(await E(fresh, '!document.getElementById("lcPanel") && PV.lcState.box === null && PV.lcState.src === "wc2021"'), 'another tab starts with the panel closed and empty');
      /* before an area is drawn the panel says what fits, at the latitude its map shows */
      await openPanel(fresh);
      await E(fresh, 'PV.lcState.mv.map.setView([39.2, 26.2], 9, {animate:false})'); await sleep(250);
      const hint = await E(fresh, 'document.getElementById("lcAreaTxt").textContent');
      check(/^Press Draw area, then drag on the map\. Zoom to your place first\. This map fits up to about 4,2\d0 km² at this latitude\.$/.test(hint), 'the limit is said before an area is drawn: "' + hint + '"');
      await fresh.close();
    }
  }

  /* ======================= LIVE ======================= */
  if (MODE === 'live' || MODE === 'all') {
    console.log('LIVE (Planetary Computer, Earth Search; about 5 x 5 km on Lesvos across 39° N)');
    fs.mkdirSync(LIVE, { recursive: true });
    for (const f of fs.readdirSync(LIVE)) if (/\.(tif|csv|geojson|json)$/.test(f)) fs.unlinkSync(LIVE + '/' + f);
    const BOX = [26.33, 38.975, 26.39, 39.02];
    const t0 = Date.now();
    let p = await openPage('sample.html', false, LIVE);
    await openPanel(p); await setBox(p, BOX, 'wc2021');
    let t1 = Date.now(); await getMap(p, 300000);
    await W(p, 'PV.smpState.areaState === "done" || PV.smpState.areaState === "error"', 120000).catch(() => {});
    const M = await E(p, '(() => { const M = PV.smpState.map; return M && { name: M.name, W: M.R.W, H: M.R.H, sha: M.contentSha, src: M.source, cls: PV.smpState.classes.map((c) => c.code + " " + c.name + " " + (c.area / 1e4).toFixed(1) + " ha") }; })()');
    check(!!M && M.src.items.length === 2 && M.src.items.map((i) => i.id).sort().join(',') === 'ESA_WorldCover_10m_2021_v200_N36E024,ESA_WorldCover_10m_2021_v200_N39E024' && M.src.aligned,
      'WorldCover 2021 from Planetary Computer: ' + (M ? M.name + ', ' + M.W + ' × ' + M.H + ' px from ' + M.src.items.map((i) => i.id).join(' + ') + ' in ' + ((Date.now() - t1) / 1000).toFixed(1) + ' s' : await msg(p)));
    if (M) {
      console.log('       classes: ' + M.cls.join('; '));
      await shot(p, 'live_step1');
      await p.click('[data-pv-savecopy]');
      await W(p, '!PV.tiffwrite._UI.busy && !!PV.tiffwrite._UI.last', 120000).catch(() => {});
      const copyName = await E(p, '(PV.tiffwrite._UI.last || {}).name || ""'), COPY = LIVE + '/' + copyName;
      for (let i = 0; i < 100 && !(copyName && fs.existsSync(COPY)); i++) await sleep(100);
      check(fs.existsSync(COPY), 'GeoTIFF copy saved: ' + copyName);
      const f = await drawAndSave(p, LIVE, 'live');
      await shot(p, 'live_step6');
      await p.close();
      const rec = JSON.parse(fs.readFileSync(f.json, 'utf8'));
      check(rec.map.content_sha256 === M.sha && rec.map.source.items.every((it) => !it.href.includes('?')), 'record: pixel checksum and the plain addresses of the two tiles');
      python('live: the map built again with GDAL', ['--rebuild', LIVE + '/rebuilt_map_gdal.tif', '--csv', f.csv, '--geojson', f.gj, '--record', f.json, '--interpreters', f.int], LIVE + '/check_rebuild.json');
      python('live: the GeoTIFF copy', ['--map', COPY, '--csv', f.csv, '--geojson', f.gj, '--record', f.json, '--interpreters', f.int], LIVE + '/check_copy.json');
      /* compare.html builds the same map from the record */
      const C = await openPage('compare.html', false, LIVE);
      await (await C.$('#lcRecFile')).uploadFile(f.json);
      t1 = Date.now();
      await W(C, '!!PV.cmpState.map && !PV.lcState.c.busy', 300000).catch(() => {});
      const cc = await checksOf(C, 'compare');
      check((await E(C, '(PV.cmpState.map || {}).contentSha')) === M.sha && cc.some((c) => /^pass Sampling record: Made from this map/.test(c)), 'compare.html: the map of the sampling record built again from Planetary Computer in ' + ((Date.now() - t1) / 1000).toFixed(1) + ' s, same pixel checksum');
      await C.close();
      /* index.html: the points of the sample with a Sentinel-2 image from Find imagery (UTM 35N) */
      const I = await openPage('index.html', false, LIVE);
      await I.click('#pathCoord'); await step(I, 2);
      await (await I.$('#pfile')).uploadFile(f.int); await W(I, 'PV.state.built && PV.state.crsConfirmed', 60000).catch(() => {});
      const nPts = await E(I, 'PV.state.built ? PV.state.built.pts.length : 0');
      await step(I, 0); await I.click('#stacOpen'); await W(I, '!!document.getElementById("stacPanel")'); await sleep(300);
      await E(I, () => { PV.stacState.areaMode = 'points'; PV.stacState.from = '2025-07-01'; PV.stacState.to = '2025-10-15'; PV.stacState.maxCloud = 20; PV.stacpanel._paint(); });
      await I.click('#stacFind'); await W(I, '!PV.stacState.busy', 120000);
      const nsc = await E(I, 'document.querySelectorAll(".scard").length');
      if (nsc) {
        await I.click('.scard'); await sleep(300);
        await I.click('#stacTc'); await sleep(150);
        await I.click('#stacUse'); await W(I, '!PV.stacState.busy', 300000);
        const R = await E(I, '(() => { const R = PV.state.R; return R && { name: R.name, crs: R.crs.code, W: R.W, H: R.H }; })()');
        await step(I, 3); await W(I, 'PV.state.check.state === "done"', 120000).catch(() => {});
        const pc = await E(I, '({ inside: PV.state.check.inside ? PV.state.check.inside.length : -1, out: PV.state.check.out ? PV.state.check.out.length : -1, nodata: PV.state.check.nodata ? PV.state.check.nodata.length : -1 })');
        check(!!R && R.crs === '32635' && pc.inside === nPts && pc.out === 0 && pc.nodata === 0, 'index.html: the ' + nPts + ' points of the sample (EPSG:4326) on a Sentinel-2 image from Find imagery (' + (R ? R.name + ', EPSG:' + R.crs : 'none') + '): ' + pc.inside + ' on valid pixels, ' + pc.out + ' outside, ' + pc.nodata + ' on NoData');
        await sleep(1500); await shot(I, 'live_index_step4');
      } else check(false, 'index.html: no Sentinel-2 scene found around the points (' + (await E(I, '(document.getElementById("stacMsg") || {}).textContent || ""')) + ')');
      await I.close();
    } else await p.close();
    console.log('   live part took ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  }

  const bad = errs.filter((e) => !/favicon/.test(e));
  check(!bad.length, 'no page errors' + (bad.length ? ': ' + bad.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
