// Point Verification: "find free satellite imagery" in step 1 of index.html (js/stac.js, js/vraster.js, js/stacpanel.js). AGPL-3.0-or-later
// Usage: node tests/e2e_stac.js [mock|live|all]      (default all; needs puppeteer-core and Edge or Chrome)
//   mock  no network: the catalogues and the image files are answered by the test (request interception), with small
//         GeoTIFFs written here whose pixel values follow known formulas, so the resampling can be checked exactly.
//   live  the real public endpoints, used sparingly: a 3 x 3 km box in the demo window on Lesvos, Sentinel-2 from Earth
//         Search (5 bands), Landsat from Planetary Computer (4 bands, signed), and one band from http://localhost.
//         It also writes tests/_shots/stac/live_*.json for tests/stac_gdal_check.py (a cross-check with GDAL).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const http = require('http');

const MODE = (process.argv[2] || 'all').toLowerCase();
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = ROOT + '/tests/_shots', DIR = OUT + '/stac';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CLS = DEMO + '/classes_demo.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* the project file as an interpreter gets it: saved in another browser, whose mark differs from this one (0.4.2) */
const asSent = (pr) => Object.assign({}, pr, { made_by: Object.assign({}, pr.made_by, { browser: 'f0f0f0f0f0f0f0f0' }) });
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
fs.mkdirSync(DIR, { recursive: true });

/* ---------------- points: demo points near the middle of the demo window (UTM 35N, crs column) ---------------- */
const demoPts = fs.readFileSync(DEMO + '/points_demo_utm.csv', 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
function writePts(name, x0, x1, y0, y1) {
  const rows = demoPts.filter((r) => +r[1] >= x0 && +r[1] <= x1 && +r[2] >= y0 && +r[2] <= y1);
  fs.writeFileSync(DIR + '/' + name, 'point_id,x,y,crs\n' + rows.map((r) => [r[0], r[1], r[2], 'EPSG:32635'].join(',')).join('\n') + '\n');
  return { file: DIR + '/' + name, n: rows.length };
}
const PTS_MOCK = writePts('points_stac_mock.csv', 457500, 461500, 4332000, 4336500);
const PTS_LIVE = writePts('points_stac_live.csv', 458300, 460700, 4333300, 4335700);

/* ---------------- a tiny GeoTIFF writer (uncompressed, strips of 16 rows, one band, or nb bands pixel by pixel) ----------------
   The writer of the vendored geotiff.js writes 8-bit data only. */
function tiff({ w, h, data, x0, y0, px, epsg, nodata, compression, nb }) {
  nb = nb || 1;
  const bps = data.BYTES_PER_ELEMENT * nb, fmt = data instanceof Float32Array ? 3 : data instanceof Int16Array ? 2 : 1;
  const rps = 16, ns = Math.ceil(h / rps);
  const tags = [];   // [tag, type, count, valueBuffer]
  const short = (v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeUInt16LE(x, 2 * i)); return b; };
  const long = (v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x, 4 * i)); return b; };
  const dbl = (v) => { const b = Buffer.alloc(8 * v.length); v.forEach((x, i) => b.writeDoubleLE(x, 8 * i)); return b; };
  const pixBytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const geo = [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg];
  tags.push([256, 3, 1, short([w])], [257, 3, 1, short([h])], [258, 3, nb, short(Array(nb).fill(data.BYTES_PER_ELEMENT * 8))], [259, 3, 1, short([compression || 1])], [262, 3, 1, short([1])],
    [273, 4, ns, null], [277, 3, 1, short([nb])], [278, 3, 1, short([rps])], [279, 4, ns, long(Array.from({ length: ns }, (_, i) => Math.min(rps, h - i * rps) * w * bps))],
    [284, 3, 1, short([1])], [339, 3, nb, short(Array(nb).fill(fmt))], [33550, 12, 3, dbl([px, px, 0])], [33922, 12, 6, dbl([0, 0, 0, x0, y0, 0])], [34735, 3, geo.length, short(geo)]);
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
  const head = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  return Buffer.concat([head, ifd].concat(extras, [pixBytes]));
}

/* ---------------- mock catalogue and files ---------------- */
/* Sentinel-2-like grid (origin 399960, 4400040 as on tile 35SMD), a window of 14 x 14 km around the demo window.
   10 m bands: value = base + col + 2 row. 20 m bands: value = base + 2 col + 3 row (native pixel indices). */
const F10 = { x0: 453960, y0: 4340040, w: 1400, h: 1400 }, F20 = { x0: 453960, y0: 4340040, w: 700, h: 700 };
const S2B = [['blue', 10, 1000], ['green', 10, 1100], ['red', 10, 1200], ['nir', 10, 1300], ['rededge1', 20, 2000], ['rededge2', 20, 2100], ['rededge3', 20, 2200], ['nir08', 20, 2300], ['swir16', 20, 2400], ['swir22', 20, 2500]];
const val10 = (base, c, r) => base + c + 2 * r, val20 = (base, c, r) => base + 2 * c + 3 * r;
function s2file(asset, changed) {
  const [, px, base] = S2B.find((b) => b[0] === asset), G = px === 10 ? F10 : F20, d = new Uint16Array(G.w * G.h);
  for (let r = 0; r < G.h; r++) for (let c = 0; c < G.w; c++) d[r * G.w + c] = px === 10 ? val10(base, c, r) : val20(base, c, r);
  if (changed) d[700 * G.w + 700] += 1;                     // one pixel in the middle: "the provider changed the file"
  return tiff({ w: G.w, h: G.h, data: d, x0: G.x0, y0: G.y0, px, epsg: 32635, nodata: 0 });
}
/* Landsat-like 30 m grid: value = 5000 + col + row */
const FL = { x0: 454185, y0: 4339815, w: 500, h: 500 };
function lsfile(i) { const d = new Uint16Array(FL.w * FL.h); for (let r = 0; r < FL.h; r++) for (let c = 0; c < FL.w; c++) d[r * FL.w + c] = 5000 + 100 * i + c + r; return tiff({ w: FL.w, h: FL.h, data: d, x0: FL.x0, y0: FL.y0, px: 30, epsg: 32635, nodata: 0 }); }
/* NAIP-like: four bands in one file, pixel by pixel, 3 m, 8 bits: value = 10 + 50 band + (col + 2 row) mod 50. 13 MB, twice what the reader keeps */
const FN = { x0: 456900, y0: 4337100, w: 1800, h: 1800 }, valN = (b, c, r) => 10 + 50 * b + ((c + 2 * r) % 50);
function naipfile() { const d = new Uint8Array(FN.w * FN.h * 4); let i = 0; for (let r = 0; r < FN.h; r++) for (let c = 0; c < FN.w; c++) for (let b = 0; b < 4; b++) d[i++] = valN(b, c, r); return tiff({ w: FN.w, h: FN.h, data: d, x0: FN.x0, y0: FN.y0, px: 3, epsg: 32635, nb: 4 }); }

/* 65 KB with its directory behind the pixels, in the last kilobyte of the file and of the first 64 KB: the reader asks for more than there is */
function tailfile() {
  const t = tiff({ w: 160, h: 203, data: new Uint16Array(160 * 203).fill(700), x0: 460000, y0: 4330000, px: 10, epsg: 32635 }), at = t.readUInt32LE(4), n = t.readUInt16LE(at), out = Buffer.concat([t, t.subarray(at, at + 2 + n * 12 + 4)]);
  out.writeUInt32LE(t.length, 4); return out;
}

const poly = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
const ES_FILES = 'https://e84-mock.s3.us-west-2.amazonaws.com/';
function s2item(id, day, platform, cloud, geom, folder) {
  const assets = { thumbnail: { href: ES_FILES + folder + '/thumb.jpg', type: 'image/jpeg' } };
  for (const [a, px] of S2B) assets[a] = { href: ES_FILES + folder + '/' + a + '.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized', 'raster:bands': [{ nodata: 0, data_type: 'uint16', spatial_resolution: px, scale: 0.0001, offset: -0.1 }], 'proj:transform': [px, 0, 399960, 0, -px, 4400040] };
  return { type: 'Feature', stac_version: '1.0.0', id, collection: 'sentinel-2-c1-l2a', bbox: [25.8, 38.7, 27.2, 39.8], geometry: geom,
    properties: { datetime: day + 'T09:09:46.785Z', platform, 'eo:cloud_cover': cloud, 'proj:epsg': 32635 }, assets, links: [] };
}
const FULL = poly(25.8, 38.7, 27.2, 39.8), WEST = poly(25.8, 38.7, 26.53, 39.8);
const ITEMS = [
  s2item('S2A_T35SMD_20251010T090719_L2A', '2025-10-10', 'sentinel-2a', 5.2, FULL, 'A'),
  s2item('S2A_T35SLD_20251010T090719_L2A', '2025-10-10', 'sentinel-2a', 3.0, WEST, 'A2'),        // same day, other tile: dropped
  s2item('S2B_T35SMD_20251005T090719_L2A', '2025-10-05', 'sentinel-2b', 1.0, WEST, 'B'),         // covers part of the area
  s2item('S2C_T35SMD_20250930T090719_L2A', '2025-09-30', 'sentinel-2c', 40.0, FULL, 'C')         // too cloudy: the server "ignores" the filter
];
const LS_ASSETS = ['blue', 'green', 'red', 'nir08', 'swir16', 'swir22', 'lwir11'];
const LS_ITEM = { type: 'Feature', stac_version: '1.0.0', id: 'LC09_L2SP_181033_20251002_02_T1', collection: 'landsat-c2-l2', geometry: FULL, bbox: [25.8, 38.7, 27.2, 39.8],
  properties: { datetime: '2025-10-02T08:52:38Z', platform: 'landsat-9', 'eo:cloud_cover': 2.5, 'proj:epsg': 32635, 'proj:transform': [30, 0, 352185, 0, -30, 4423815] },
  assets: Object.assign({ rendered_preview: { href: 'https://planetarycomputer.microsoft.com/api/data/v1/item/preview.png?collection=landsat-c2-l2&item=LC09', type: 'image/png' } },
    ...LS_ASSETS.map((a) => ({ [a]: { href: 'https://landsateuwest.blob.core.windows.net/landsat-c2/mock/LC09_' + a + '.TIF', type: 'image/tiff; application=geotiff', 'raster:bands': [{ scale: 2.75e-5, offset: -0.2, nodata: 0, data_type: 'uint16', spatial_resolution: 30 }] } }))), links: [] };
const NAIP_ITEM = { type: 'Feature', stac_version: '1.0.0', id: 'ca_m_mock_20220520', collection: 'naip', geometry: FULL, bbox: [25.8, 38.7, 27.2, 39.8], properties: { datetime: '2022-05-20T16:00:00Z', gsd: 3, 'proj:epsg': 32635, 'proj:transform': [3, 0, FN.x0, 0, -3, FN.y0] },
  assets: { image: { href: 'https://naipeuwest.blob.core.windows.net/naip/mock/NAIP_image.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized' } }, links: [] };

const mock = { bytes: {}, search: 'normal', changed: false, delay: 0, zstd: false, failBand: '', token: 'ok', blob409: 0, blob403: false, log: [], files: new Map() };
const fileFor = (url) => {
  const u = url.split('?')[0];
  if (u.startsWith(ES_FILES)) {
    const m = /\/([A-Z0-9]+)\/([a-z0-9]+)\.tif$/.exec(u); if (!m) return null;
    const key = 's2|' + m[2] + '|' + (mock.changed ? 'x' : '') + (mock.zstd && m[2] === 'blue' ? 'z' : '');
    if (!mock.files.has(key)) {
      let b = s2file(m[2], mock.changed);
      if (mock.zstd && m[2] === 'blue') { b = Buffer.from(b); const i = b.indexOf(Buffer.from([0x03, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00])); if (i > 0) b.writeUInt16LE(50000, i + 8); }
      mock.files.set(key, b);
    }
    return mock.files.get(key);
  }
  if (/\/NAIP_image\.tif$/.test(u)) { if (!mock.files.has('naip')) mock.files.set('naip', naipfile()); return mock.files.get('naip'); }
  if (/\/tail\.tif$/.test(u)) { if (!mock.files.has('tail')) mock.files.set('tail', tailfile()); return mock.files.get('tail'); }
  const l = /\/LC09_([a-z0-9]+)\.TIF$/.exec(u);
  if (l) { const key = 'ls|' + l[1]; if (!mock.files.has(key)) mock.files.set(key, lsfile(LS_ASSETS.indexOf(l[1]))); return mock.files.get(key); }
  return null;
};
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPhfDwAEhgHBSyeZ6QAAAABJRU5ErkJggg==', 'base64');
async function handle(req) {
  const url = req.url(), meth = req.method();
  if (/^(file|data|blob):/.test(url) || url.startsWith('http://localhost')) return req.continue();
  mock.log.push(meth + ' ' + url.split('?')[0]);
  if (meth === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  const json = (o, status) => req.respond({ status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify(o) });
  if (url.startsWith('https://earth-search.aws.element84.com/v1/search')) {
    if (mock.search === 'fail') return req.abort('failed');
    if (mock.search === '429') return json({ code: 'TooManyRequests' }, 429);
    if (mock.search === '503') return json({ code: 'Unavailable' }, 503);
    const feats = mock.search === 'empty' ? [] : mock.search === 'partial' ? [ITEMS[2]] : ITEMS;
    return json({ type: 'FeatureCollection', features: feats, links: [] });
  }
  if (url.startsWith('https://planetarycomputer.microsoft.com/api/stac/v1/search')) return json({ type: 'FeatureCollection', features: [/"naip"/.test(req.postData() || '') ? NAIP_ITEM : LS_ITEM], links: [] });
  if (url.startsWith('https://planetarycomputer.microsoft.com/api/sas/v1/token/')) {
    if (mock.token === 'fail') return json({ message: 'no' }, 500);
    mock.tokenCount = (mock.tokenCount || 0) + 1;
    return json({ token: 'st=mock&se=later&sig=t' + mock.tokenCount, 'msft:expiry': new Date(Date.now() + 45 * 60000).toISOString() });
  }
  if (/thumb\.jpg$|preview\.jpg/.test(url)) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/png' }, CORS), body: PNG1 });
  const isBlob = /blob\.core\.windows\.net/.test(url);
  if (isBlob) {
    if (!/sig=/.test(url)) return req.respond({ status: 409, headers: CORS, body: 'PublicAccessNotPermitted' });
    if (mock.blob403) return req.respond({ status: 403, headers: CORS, body: 'AuthenticationFailed' });
    if (mock.blob409 > 0) { mock.blob409--; return req.respond({ status: 409, headers: CORS, body: 'expired' }); }
  }
  const f = fileFor(url);
  if (f) {
    if (mock.failBand && url.includes('/' + mock.failBand + '.')) return req.abort('failed');
    /* failData: the header of the file reads, its pixels do not (a connection lost during the read) */
    if (mock.failData && url.includes('/' + mock.failData + '.') && +((/bytes=(\d+)/.exec(req.headers().range || '') || [])[1] || 0) > 0) return req.abort('failed');
    /* lose: {after, ms}: the requests for pixels after so many are lost for so long (Infinity: from then on); refuse: they are refused until a new token was asked for (one that ran out) */
    if (+((/bytes=(\d+)/.exec(req.headers().range || '') || [])[1] || 0) > 0) {
      if (mock.refuse && !mock.tokenCount) { mock.refused = (mock.refused || 0) + 1; await sleep(150 * mock.refused); return req.respond({ status: 403, headers: CORS, body: 'AuthenticationFailed' }); }
      if (mock.lose && mock.lose.after-- <= 0) { mock.lose.t0 = mock.lose.t0 || Date.now(); if (Date.now() - mock.lose.t0 < mock.lose.ms) { mock.lose.n = (mock.lose.n || 0) + 1; await sleep((mock.lose.step || 0) * mock.lose.n); return req.abort('failed'); } }
    }
    /* nothing: a web filter on the computer answers a range of this file with no bytes, so many times (Infinity: always).
       at 'head': status 204 for any range; 'pixels': an empty 206 for the pixels only */
    if (mock.nothing && mock.nothing.n > 0 && url.includes('/' + mock.nothing.band + '.') && (mock.nothing.at === 'head' || +((/bytes=(\d+)/.exec(req.headers().range || '') || [])[1] || 0) > 0)) {
      mock.nothing.n--; if (mock.nothing.fail) return req.abort('failed');   // the browser itself fails, as with ERR_CACHE_OPERATION_NOT_SUPPORTED
      return req.respond({ status: mock.nothing.at === 'head' ? 204 : 206, headers: CORS, body: '' });
    }
    if (mock.delay) await sleep(mock.delay);
    const rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || '');
    if (!rg) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes' }, CORS), body: f });
    const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : f.length - 1, f.length - 1);
    if (a >= f.length) return req.respond({ status: 416, headers: CORS, body: '' });
    const fk = (/\/([A-Za-z0-9_]+)\.(tif|TIF)$/.exec(url.split('?')[0]) || [])[1]; mock.bytes[fk] = (mock.bytes[fk] || 0) + (b - a + 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }, CORS), body: f.subarray(a, b + 1) });
  }
  return req.abort('blockedbyclient');                      // basemap tiles and anything else: nothing leaves the test
}

(async () => {
  /* no --allow-file-access-from-files here (the other tests use it): with it a file:// page sends "Origin: file://",
     and reads from the Earth Search bucket come back empty (204). A browser as people use it sends "Origin: null",
     which works. */
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: [], defaultViewport: { width: 1440, height: 1000 } });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = [];
  async function openPage(url, mocked) {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errs.push('console: ' + m.text()); });
    if (mocked) { await p.setRequestInterception(true); p.on('request', (r) => handle(r).catch((e) => console.log('mock error', e.message))); }
    await p.goto(url || 'file:///' + ROOT + '/index.html');
    if (mocked) { await p.evaluateOnNewDocument(() => document.addEventListener('DOMContentLoaded', () => { if (window.PV && PV.raster) PV.raster.LONGER.ms = window.PV_LONGER || []; })); await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); if (PV.raster) PV.raster.LONGER.ms = []; }); }   // without the longer pauses before a lost request is asked for again (js/raster.js); part 10 of e2e_stac.js looks at them
    return p;
  }
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 150 });
  const E = (p, e) => p.evaluate(e);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(150); };
  const msg = (p) => E(p, '(document.getElementById("stacMsg") || {}).textContent || ""');
  const shot = (p, name) => p.screenshot({ path: OUT + '/stac_' + name + '.png', fullPage: true });
  async function coordinator(url, mocked, pts) {
    const p = await openPage(url, mocked);
    if (mocked) await p.reload();                          // the basemap choice "none" is read at start
    await p.evaluate(() => { PV.vraster._budget = 160e6; });   // the memory for an image as on a computer that does not report 8 GB (0.7.0), so the sizes read the same everywhere
    await p.click('#pathCoord');
    if (pts) { await step(p, 2); await (await p.$('#pfile')).uploadFile(pts); await W(p, 'PV.state.built && PV.state.crsConfirmed'); await step(p, 0); }
    return p;
  }
  const openPanel = async (p) => { await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacPanel")'); await sleep(200); };
  async function find(p) { await p.click('#stacFind'); await W(p, '!PV.stacState.busy'); await sleep(100); }
  async function useImage(p) { await p.click('#stacUse'); await W(p, '!PV.stacState.busy', 300000); await sleep(200); }

  /* ======================= MOCK ======================= */
  if (MODE === 'mock' || MODE === 'all') {
    console.log('MOCK (no network; catalogue and files answered by the test)');
    check(PTS_MOCK.n >= 5, PTS_MOCK.n + ' demo points near the middle of the demo window');

    /* 1. resampling with synthetic arrays */
    let p = await coordinator(null, true, null);
    const unit = await E(p, () => {
      const rs = PV.vraster._resampleBand, src = new Uint16Array(16).map((_, i) => 10 * Math.floor(i / 4) + (i % 4));   // 4 x 4, value 10 row + col
      const win = [0, 0, 4, 4];
      const near = rs(src, 4, 4, win, { u0: -0.25, du: 0.5, v0: -0.25, dv: 0.5 }, 8, 8, 'nearest', null, 0, Uint16Array);
      const bil = rs(src, 4, 4, win, { u0: -0.25, du: 0.5, v0: -0.25, dv: 0.5 }, 8, 8, 'bilinear', null, 0, Float32Array);
      const nd = src.slice(); nd[5] = 0;                                                                                    // NoData at row 1, col 1
      const bnd = rs(nd, 4, 4, win, { u0: -0.25, du: 0.5, v0: -0.25, dv: 0.5 }, 8, 8, 'bilinear', 0, 0, Uint16Array);
      const avg = rs(src, 4, 4, win, { k: 2, a0: 0, b0: 0 }, 2, 2, 'average', null, 0, Float32Array);
      return { near: Array.from(near.slice(0, 8)), near2: Array.from(near.slice(16, 24)), bilRow: Array.from(bil.slice(8, 16)), bnd3: [bnd[2 * 8 + 2], bnd[2 * 8 + 3], bnd[4 * 8 + 4], bnd[5 * 8 + 5]], avg: Array.from(avg) };
    });
    check(JSON.stringify(unit.near) === '[0,0,1,1,2,2,3,3]' && JSON.stringify(unit.near2) === '[10,10,11,11,12,12,13,13]', 'nearest 20 to 10 m is an exact 2 x 2 copy, no shift: ' + JSON.stringify(unit.near));
    check(JSON.stringify(unit.bilRow.slice(1, 7)) === '[2.75,3.25,3.75,4.25,4.75,5.25]', 'bilinear on a ramp gives the exact value at the centres (row 1): ' + JSON.stringify(unit.bilRow));
    check(unit.bnd3[0] === 0 && unit.bnd3[1] === 0 && unit.bnd3[2] === 0 && unit.bnd3[3] === 25, 'bilinear next to NoData gives NoData, not a mix with 0: ' + JSON.stringify(unit.bnd3));
    check(JSON.stringify(unit.avg) === '[5.5,7.5,25.5,27.5]', 'a finer band on a coarser grid takes the mean: ' + JSON.stringify(unit.avg));

    /* 2. the entry and the panel, before any search */
    check(await E(p, '!document.getElementById("stacPanel") && /find free satellite imagery/.test(document.getElementById("stacOpen").textContent)'), 'step 1 shows one closed entry "find free satellite imagery"');
    check(await E(p, '/free satellite image found here/.test(document.querySelector(".gbox").innerText)'), '"What goes here" names the free satellite image');
    await openPanel(p);
    check(await E(p, 'document.querySelectorAll("#stacPanel .btn.pri").length === 1'), 'stage 1 has one main button (Find images)');
    await p.click('#stacFind'); await sleep(200);
    check(/Draw your area on the map first, or choose Around my points/.test(await msg(p)), 'no area: "' + (await msg(p)) + '"');
    check(await E(p, 'document.querySelector("input[name=stacArea][value=points]").disabled && /Open your points in step 3 first/.test(document.getElementById("stacPanel").innerText)'), 'Around my points is off until points are open, and says why');
    /* draw a box with the mouse */
    await E(p, 'PV.stacState.mv.map.setView([39.14, 26.53], 13, {animate:false})'); await sleep(200);
    await p.click('#stacDraw'); await sleep(150);
    const mb = await (await p.$('#stacMap .pvmap-map')).boundingBox();
    await p.mouse.move(mb.x + 200, mb.y + 80); await p.mouse.down(); await p.mouse.move(mb.x + 300, mb.y + 140, { steps: 5 }); await p.mouse.move(mb.x + 420, mb.y + 220, { steps: 5 }); await p.mouse.up(); await sleep(250);
    const drawn = await E(p, '({box: PV.stacState.box, txt: document.getElementById("stacAreaTxt").textContent, again: (document.getElementById("stacDraw")||{}).textContent, drag: PV.stacState.mv.map.dragging.enabled()})');
    check(!!drawn.box && /^Your area: [\d.]+ × [\d.]+ km, [\d.]+ km²\. Sentinel-2 with 10 bands at 10 m fits up to about 800 km²\.$/.test(drawn.txt), 'a box drawn with the mouse, its size and what fits as areas (0.7.0): "' + drawn.txt + '"');
    check(drawn.again === 'Draw again' && drawn.drag, 'after drawing the map pans again and the button says Draw again');
    check(mock.log.filter((l) => !/OPTIONS/.test(l)).length === 0, 'no request to a catalogue before Find images (' + mock.log.length + ')');
    /* dates the wrong way round */
    await E(p, () => { const a = document.getElementById('stacFrom'); a.value = '2025-10-15'; a.dispatchEvent(new Event('change')); const b = document.getElementById('stacTo'); b.value = '2025-07-01'; b.dispatchEvent(new Event('change')); });
    await p.click('#stacFind'); await sleep(200);
    check((await msg(p)) === 'The end date is before the start date.', 'wrong dates: "' + (await msg(p)) + '"');
    await E(p, () => { const a = document.getElementById('stacFrom'); a.value = '2025-07-01'; a.dispatchEvent(new Event('change')); const b = document.getElementById('stacTo'); b.value = '2025-10-15'; b.dispatchEvent(new Event('change')); });
    /* an area too large */
    await p.click('input[name=stacArea][value=view]'); await sleep(150);
    await E(p, 'PV.stacState.mv.map.setView([39.1, 26.5], 8, {animate:false})'); await sleep(200);
    await p.click('#stacFind'); await sleep(200);
    check(/^Your area is [\d.]+ × [\d.]+ km, [\d,]+ km²\. With 3 bands at 20 m, the least this panel offers, the page can hold about 10,660 km²\. Draw a smaller area\.$/.test(await msg(p)), 'an area that nothing fits (0.7.0: an area that fits with fewer bands or larger pixels is searched): "' + (await msg(p)) + '"');
    /* Esc closes the panel */
    await p.focus('#stacSrc'); await p.keyboard.press('Escape'); await sleep(200);
    check(await E(p, '!document.getElementById("stacPanel")'), 'Esc closes the panel');
    await shot(p, 'mock_stage1');
    await p.close();

    /* 3. search errors */
    p = await coordinator(null, true, PTS_MOCK.file);
    await openPanel(p);
    check(await E(p, 'document.querySelector("input[name=stacArea][value=points]").checked'), 'points open and no area drawn: the panel opens on Around my points (D-04)');
    const setDates = (pg) => pg.evaluate(() => { const a = document.getElementById('stacFrom'); a.value = '2025-07-01'; a.dispatchEvent(new Event('change')); const b = document.getElementById('stacTo'); b.value = '2025-10-15'; b.dispatchEvent(new Event('change')); });
    await setDates(p);
    await p.click('input[name=stacArea][value=points]'); await sleep(150);
    check(/Your area: 1[0-2](\.\d)? × 1[0-2](\.\d)? km/.test(await E(p, 'document.getElementById("stacAreaTxt").textContent')), 'Around my points: the box of the points plus half the widest chip: "' + (await E(p, 'document.getElementById("stacAreaTxt").textContent')) + '"');
    for (const [mode, re, what] of [['empty', /^No images for this area and dates with clouds at most 20 %\. Widen the dates or allow more clouds\.$/, 'no scenes'],
      ['429', /^The catalogue asks to slow down\. Try again in a minute\.$/, '429'], ['503', /^The catalogue did not answer\. Try again in a minute, or choose Sentinel-2 from Planetary Computer under More sources\.$/, '503'],
      ['fail', /^The catalogue did not answer\./, 'blocked request (no CORS or no network)']]) {
      mock.search = mode; await find(p);
      check(re.test(await msg(p)), what + ': "' + (await msg(p)) + '"');
    }
    await p.setOfflineMode(true); mock.search = 'normal'; await find(p);
    check((await msg(p)) === 'You are offline. Finding imagery needs the internet.', 'offline: "' + (await msg(p)) + '"');
    await p.setOfflineMode(false);
    mock.search = 'partial'; await find(p);
    check(/^No image covers all of your area\. Draw a smaller area, or show the images that cover part of it\.$/.test(await msg(p)) && (await E(p, '!!document.getElementById("stacPart")')), 'only part covered: "' + (await msg(p)) + '", with "Show 1 image that covers part of your area"');
    await p.click('#stacBack1'); await sleep(150);

    /* 4. the normal search: clouds checked again, one scene per day, part cover behind a link */
    mock.search = 'normal'; mock.log = []; await find(p);
    const st2 = await E(p, '({stage: PV.stacState.stage, head: (document.querySelector(".stac-lh b")||{}).textContent, cards: [...document.querySelectorAll(".scard")].map((c) => c.title + " | " + c.innerText.replace(/\\s+/g, " ")), part: (document.getElementById("stacPart")||{}).textContent, sum: document.querySelector(".stac-sum span").textContent})');
    check(st2.stage === 2 && st2.head === '2 images. Pick one.' && st2.cards.length === 2 && /^S2A_T35SMD_20251010T090719_L2A \|/.test(st2.cards[0]) && /10 Oct 2025 clouds 5 % · covers all of your area Sentinel-2A$/.test(st2.cards[0]), 'the scene that covers the area comes first (the cloudy scene is dropped in the browser, the same day on another tile adds nothing): ' + JSON.stringify(st2.cards[0]));
    check(/^S2B_T35SMD_20251005T090719_L2A \+ S2A_T35SMD_20251010T090719_L2A \| 5 Oct 2025 clouds 1 to 5 % · covers all of your area Sentinel-2B 2 tiles: 1 of this day, 1 of 10 Oct 2025 \(\d+ % of your area\)$/.test(st2.cards[1] || ''), '0.7.0: the day that covers part of the area is offered with the rest from the nearest date, after it: ' + JSON.stringify(st2.cards[1]));
    check(st2.part === 'Show 1 image that covers part of your area', 'partial scenes behind a link: "' + st2.part + '"');
    check(/^Sentinel-2 · 1 Jul to 15 Oct 2025 · clouds ≤ 20 % · 1[0-2](\.\d)? × 1[0-2](\.\d)? km$/.test(st2.sum), 'the search folds into one line with Change: "' + st2.sum + '"');
    const body = await E(p, 'JSON.stringify(PV.stacState.res.body)');
    check(/"query":\{"eo:cloud_cover":\{"lte":20\}\}/.test(body) && /"datetime":"2025-07-01T00:00:00Z\/2025-10-15T23:59:59Z"/.test(body) && !/filter/.test(body), 'the search uses the Query extension (not CQL2) and the dates: ' + body.slice(0, 160));
    await p.click('#stacPart'); await sleep(150);
    check((await E(p, 'document.querySelectorAll(".scard").length')) === 3, 'Show ... part of your area adds the partial scene, alone');
    /* 0.4.6 (#41): "Fewest clouds" keeps the scene that covers all of the area above the partial one (1 % clouds), and the
       partial card says how many of the points it holds */
    await p.select('#stacSort', 'cloud'); await sleep(150);
    const srt = await E(p, () => [...document.querySelectorAll('.scard')].map((c) => c.title + ' | ' + c.innerText.replace(/\s+/g, ' ')));
    const ptsN = await E(p, 'PV.state.built.pts.length');
    check(srt.length === 3 && /^S2A_T35SMD_20251010T090719_L2A \|/.test(srt[0]) && /^S2B_T35SMD_20251005T090719_L2A \|/.test(srt[2]) && /clouds 1 % · covers \d+ % of your area, (\d+ of|all) \d+ points/.test(srt[2]) && !/points/.test(srt[0]),
      'Fewest clouds: the scene that covers all of the area first, the partial one (fewer clouds) last with its points: ' + JSON.stringify(srt.map((x) => x.split(' | ')[1])) + ' (' + ptsN + ' points open)');
    await p.select('#stacSort', 'new'); await sleep(150);
    await shot(p, 'mock_stage2');
    await p.click('.scard[title^="S2A_T35SMD"]'); await sleep(200);

    /* 5. bands and fetch */
    const st3 = await E(p, '({checked: [...document.querySelectorAll("[data-b]")].filter((c) => c.checked).length, est: document.getElementById("stacEst").textContent, opts: !!document.getElementById("stacOpts"), mains: document.querySelectorAll("#stacPanel .btn.pri").length})');
    check(st3.checked === 10 && st3.opts && st3.mains === 1, 'stage 3: the 10 recommended bands ticked, More options closed, one main button');
    check(/^About \d+ MB to download, \d+ MB in memory\. \d+ × \d+ pixels at 10 m\.$/.test(st3.est), 'the size line: "' + st3.est + '"');
    await p.click('#stacTc'); await sleep(100);
    check((await E(p, '[...document.querySelectorAll("[data-b]")].filter((c) => c.checked).length')) === 3, '"Only true colour" leaves 3 bands');
    await p.click('#stacRec'); await sleep(100);
    await shot(p, 'mock_stage3');
    await useImage(p);
    const R = await E(p, '(() => { const R = PV.state.R; return R && {name: R.name, virtual: R.virtual, W: R.W, H: R.H, nb: R.nb, dtype: R.dtype, nodata: R.nodata, px: R.px, origin: R.origin, ovr: R.ovr.map((o) => o.img.getWidth()), roles: PV.state.roles, crs: PV.state.rasterCrs && PV.state.rasterCrs.code, names: R.names, sha: R.contentSha, fp: R.fingerprint, src: R.source}; })()');
    check(!!R && R.virtual && R.name === 'Sentinel-2A 2025-10-10 (10 bands)' && R.nb === 10 && R.dtype === 'UInt16' && R.nodata === 0 && R.px === 10 && R.crs === '32635', 'the image opens in step 1 like a GeoTIFF: ' + (R ? R.name + ', ' + R.W + ' × ' + R.H + ', ' + R.dtype + ', EPSG:' + R.crs : 'none'));
    check(R && JSON.stringify(R.roles) === '["Blue","Green","Red","RedEdge","Other","Other","NIR","Other","SWIR1","SWIR2"]', 'band roles fill themselves in: ' + (R && JSON.stringify(R.roles)));
    check(R && R.ovr.length >= 1 && (R.origin[0] - 399960) % 20 === 0 && (4400040 - R.origin[1]) % 20 === 0, 'grid snapped to the 20 m grid of the scene, with overviews in memory: origin ' + (R && R.origin) + ', overviews ' + (R && R.ovr));
    /* exact values: 10 m copy and 20 m nearest */
    const vals = await E(p, async () => {
      const R = PV.state.R, d = await R.img.readRasters({ interleave: false });
      const pick = [[0, 0], [1, 0], [0, 1], [1, 1], [2, 3], [R.W - 1, R.H - 1], [Math.floor(R.W / 2), Math.floor(R.H / 2)]];
      return { W: R.W, o: R.origin, blue: pick.map(([i, j]) => d[0][j * R.W + i]), re1: pick.map(([i, j]) => d[3][j * R.W + i]), pick };
    });
    const c10 = (vals.o[0] - F10.x0) / 10, r10 = (F10.y0 - vals.o[1]) / 10, c20 = (vals.o[0] - F20.x0) / 20, r20 = (F20.y0 - vals.o[1]) / 20;
    const expB = vals.pick.map(([i, j]) => val10(1000, c10 + i, r10 + j)), expR = vals.pick.map(([i, j]) => val20(2000, c20 + Math.floor(i / 2), r20 + Math.floor(j / 2)));
    check(JSON.stringify(vals.blue) === JSON.stringify(expB), 'a 10 m band is copied pixel for pixel: ' + JSON.stringify(vals.blue));
    check(JSON.stringify(vals.re1) === JSON.stringify(expR), 'a 20 m band by nearest repeats each pixel 2 x 2 with no shift: ' + JSON.stringify(vals.re1));
    let ck = await E(p, '[...document.querySelectorAll(".ck")].map((e) => e.innerText.replace(/\\s+/g, " ")).join(" | ")');
    check(/Image ready/.test(ck) && /Satellite image from Earth Search Sentinel-2A, 10 Oct 2025, clouds 5 %/.test(ck) && /10 bands at 10 m Bands of 20 m keep their pixels \(nearest\)\./.test(ck), 'checks ledger: the source and the grid');
    check(await E(p, '/held in this tab; the project file loads it again/.test(document.getElementById("rdrop").innerText) && !document.getElementById("stacPanel")'), 'the panel closes and the drop area names the source');
    check(await E(p, 'document.getElementById("toast").textContent') === 'Image ready. Save the project file so other interpreters load the same image.', 'toast: Image ready');
    await shot(p, 'mock_loaded');
    /* bilinear and average, through the same build as the project file uses */
    const bv = await E(p, async () => {
      const blk = JSON.parse(JSON.stringify(PV.state.R.source));
      blk.resampling = 'bilinear'; blk.bands = blk.bands.filter((b) => b.name === 'RedEdge1');
      const Rb = await PV.vraster.build(blk), d = (await Rb.img.readRasters())[0];
      const blk2 = JSON.parse(JSON.stringify(PV.state.R.source));
      blk2.grid = Object.assign({}, blk2.grid, { pixel: 20, width: blk2.grid.width / 2, height: blk2.grid.height / 2 }); blk2.bands = blk2.bands.filter((b) => b.name === 'Blue');
      const Ra = await PV.vraster.build(blk2), a = (await Ra.img.readRasters())[0];
      const pick = [[1, 1], [2, 1], [5, 8], [100, 57]];
      return { o: Rb.origin, W: Rb.W, bil: pick.map(([i, j]) => d[j * Rb.W + i]), avgW: Ra.W, avg: pick.map(([i, j]) => a[j * Ra.W + i]), pick };
    });
    const expBil = bv.pick.map(([i, j]) => Math.round(2000 + 2 * (c20 + (i + 0.5) / 2 - 0.5) + 3 * (r20 + (j + 0.5) / 2 - 0.5)));
    const expAvg = bv.pick.map(([i, j]) => Math.round(1000 + (c10 + 2 * i + 0.5) + 2 * (r10 + 2 * j + 0.5)));
    check(JSON.stringify(bv.bil) === JSON.stringify(expBil), 'bilinear: the exact value of the ramp at each 10 m centre: ' + JSON.stringify(bv.bil) + ' expected ' + JSON.stringify(expBil));
    check(JSON.stringify(bv.avg) === JSON.stringify(expAvg), 'a 10 m band on a 20 m grid: the mean of 2 x 2: ' + JSON.stringify(bv.avg) + ' expected ' + JSON.stringify(expAvg));

    /* 6. points, map preview, stretch, project file */
    await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    await W(p, 'PV.state.map && PV.state.map.status().overlay === "ready"', 30000).catch(() => {});
    const ms = await E(p, '({inside: PV.state.check.inside.length, overlay: PV.state.map && PV.state.map.status().overlay})');
    check(ms.inside === PTS_MOCK.n && ms.overlay === 'ready', 'step 4: all ' + ms.inside + ' points on valid pixels, preview on the map: ' + ms.overlay);
    await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(200);
    /* 0.5.0: the column Esri World Imagery is on from the start for an image found here, off for a file of one's own, and a
       choice of the user stays whatever is opened afterwards */
    const col = (q) => E(q || p, () => { const e = document.getElementById('vesri'); return (e ? (e.checked ? 'on' : 'off') : 'none') + ' ' + (PV.columns.refOn(PV.state) ? 'on' : 'off') + ' ' + PV.assistPages.data.label().esri_column; });
    const other = async (own) => { await step(p, 0); if (own) { await E(p, 'window.__R = PV.state.R; window.__own = false'); await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R && PV.state.R !== window.__R && !PV.state.reading'); } else await E(p, 'PV._test.openRaster(window.__R)'); await sleep(150); await step(p, 4); };
    const box = () => E(p, 'document.getElementById("vesri").closest("label").scrollIntoView({ block: "center" })').then(() => p.click('#vesri')).then(() => sleep(150));
    const e0 = await E(p, '({ n: PV.state.views.length, pr: PV._test.projectObject().esri_imagery, line: document.getElementById("checkList").innerText.replace(/\\s+/g, " ") })');
    check(await col() === 'on on on' && e0.pr === true && e0.n === 5 && /6 of at most 6 views/.test(e0.line) && /Esri World Imagery next to your image Needs the internet\. The place of each point is sent to Esri/.test(e0.line), 'found image: Esri World Imagery is ticked from the start, inside the six places, and the checks say that the place of each point goes to Esri');
    await step(p, 0); await step(p, 4); const e1 = await col(); await other(true); const e2 = await col(), e2b = await E(p, 'PV._test.projectObject().esri_imagery'); await other(false); const e3 = await col();
    check(e1 === 'on on on' && e2 === 'off off off' && e2b === undefined && e3 === 'on on on', 'nobody chose: it stays going back and forth, is off for a file of one\'s own, on again for the found image: ' + [e1, e2, e3].join(' | '));
    await box(); const u0 = await col(); await step(p, 0); await step(p, 4); const u1 = await col(); await other(true); const u2 = await col(); await other(false); const u3 = await col();
    check([u0, u1, u2, u3].every((x) => x === 'off off off'), 'unticked by the user: it stays off, going back and forth and with other images');
    await E(p, 'PV._test.saveSetup()'); const kept = await E(p, () => { const l = PV.session.list('setup'); return l.length ? { id: l[0].id, esri: l[0].data.pr.esri_imagery, touched: l[0].data.esriTouched } : null; });
    const without = await E(p, 'JSON.stringify(PV._test.projectObject())'), q6 = await openPage(null, true); fs.writeFileSync(DIR + '/project_noesri.json', without);
    await (await q6.$('#projFile')).uploadFile(DIR + '/project_noesri.json'); await W(q6, 'document.getElementById("s-setup").classList.contains("on")'); await q6.click('#stacLoadGo'); await W(q6, 'PV.state.R || document.getElementById("stacLoadMsg")'); const g6 = await E(q6, '[!!PV.state.R, PV.state.esri, PV.columns.refOn(PV.state)].join()'); await q6.close();
    check(!!kept && kept.esri === undefined && kept.touched === true && g6 === 'true,false,false', 'a project file saved without it opens without it, and the unfinished setup remembers the choice: ' + g6);
    const back6 = await E(p, async () => { const S = PV.state, R = S.R, keep = [S.esri, S.esriTouched], out = [], pr = PV._test.projectObject(); const go = async (o) => { Object.assign(S, o); await PV._test.openRaster(R); out.push(S.esri); };
      await go(PV.columns.read(pr)); await go(PV.columns.read(Object.assign({}, pr, { esri_imagery: true }))); await go(PV.columns.read(null)); const v = S.views, t = S.viewsTouched; S.views = PV.views.VIEWS.slice(0, 6).map((x) => x.k); S.viewsTouched = true; await go(PV.columns.read(null)); S.views = v; S.viewsTouched = t; [S.esri, S.esriTouched] = keep; return out.join(); });
    check(back6 === 'false,true,true,false', 'read from a saved project it is what the project says; with nothing said it is on, but not over six views the user chose: ' + back6);
    await step(p, 4); await box(); check(await col() === 'on on on', 'and the user can tick it again');
    await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    await step(p, 5); await p.type('#iid', 'coord-01'); await W(p, 'PV.state.stretchState === "done"');
    await E(p, 'window.__dl = []; PV.download = (name, text) => window.__dl.push({name, text})');
    await p.click('#psave'); await sleep(200);
    const proj = JSON.parse(await E(p, 'window.__dl[0].text'));
    const s = proj.raster.source;
    const tag2 = await E(p, '({ name: window.__dl[0].name, tag: PV.aiInterp._test.imageTag(PV.state.R) })');
    check(tag2.name === PTS_MOCK.file.split(/[\\/]/).pop().replace(/\.[^.]+$/, '') + '_s2_project.json' && tag2.tag === 's2', 'the project file and the AI id name the sensor of the image (D-02): ' + tag2.name + ', AI id tag "' + tag2.tag + '"');
    check(s && s.kind === 'stac' && s.collection === 'sentinel-2-c1-l2a' && s.item === 'S2A_T35SMD_20251010T090719_L2A' && s.bands.length === 10 && s.bands.every((b) => b.href && !b.href.includes('?')) && s.grid.pixel === 10 && s.resampling === 'nearest' && /^[0-9a-f]{64}$/.test(proj.raster.content_sha256),
      'project file: source block with plain addresses, grid, resampling and pixel checksum');
    check(s && s.credit === 'Contains modified Copernicus Sentinel data 2025' && s.bands[3].scale === 0.0001 && s.bands[3].offset === -0.1 && s.bands[3].native_pixel === 20, 'credit, scale, offset and native pixel of every band');
    fs.writeFileSync(DIR + '/project_mock.json', JSON.stringify(asSent(proj), null, 2));
    await p.click('#startBtn'); await W(p, 'document.getElementById("s-label").classList.contains("on") && document.querySelector(".chip canvas")', 30000).catch(() => {});
    check(await E(p, 'document.getElementById("s-label").classList.contains("on")'), 'labelling starts on the image held in memory');
    await sleep(1500); await shot(p, 'mock_labelling');
    /* 0.4.6 (#38): "At the point" gives reflectance (the scale and offset of the catalogue) and the names of the bands of role Other */
    const atp = await E(p, () => { const S = PV.state, v = S.byId.get(S.order[S.I]).vals; return { line: document.getElementById('vals').innerText.replace(/\s+/g, ' '), want: S.R.names.map((nm, b) => (S.roles[b] === 'Other' ? nm : S.roles[b]) + ' ' + PV.fmt(v[b] * 0.0001 - 0.1)), roles: S.roles }; });
    check(atp.want.every((w) => atp.line.includes(w)) && ['RedEdge2 ', 'RedEdge3 ', 'NIR narrow '].every((t) => atp.line.includes(t)) && !/Band \d/.test(atp.line), '"At the point" shows reflectance and the band names RedEdge2, RedEdge3, NIR narrow (not Band 5, 6, 8): "' + atp.line + '"');
    const rec = JSON.parse(await E(p, 'PV._test.recordJson()'));
    check(rec.project.raster.source && rec.project.raster.source.loaded_utc && rec.project.raster.content_sha256 === proj.raster.content_sha256, 'the record keeps the source block, the load time and the checksum');
    /* continuing the saved project from the start page: the same Load button, then the points as usual */
    await E(p, 'PV.go("start")'); await sleep(300);
    await p.click('[data-resume]'); await W(p, 'document.getElementById("s-setup").classList.contains("on")'); await sleep(200);
    check(await E(p, '!!document.getElementById("stacLoad") && /Raster <b>Sentinel-2A 2025-10-10 \\(10 bands\\)<\\/b>/.test(document.getElementById("resumeBar").innerHTML)'), 'continuing the saved project: step 1 offers Load it for the image of the project');
    await p.click('#stacLoadGo'); await W(p, '!!PV.state.R');
    await (await p.$('#pfile')).uploadFile(PTS_MOCK.file); await W(p, 'PV.state.step === 5', 30000).catch(() => {});
    check(await E(p, 'PV.state.step === 5 && PV.state.R.contentSha === ' + JSON.stringify(proj.raster.content_sha256)), 'with the image and the points open again it goes on to Session');
    await p.close();

    /* 7. an interpreter loads the same image from the project file */
    p = await openPage(null, true); await p.reload();
    await (await p.$('#projFile')).uploadFile(DIR + '/project_mock.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
    const card = await E(p, '({card: (document.getElementById("stacLoad")||{}).innerText, entry: !!document.getElementById("stacOpen")})');
    check(/This project uses a satellite image/.test(card.card || '') && /Sentinel-2A, 10 Oct 2025, 10 bands, [\d.]+ × [\d.]+ km, from Earth Search \(Element 84\)\./.test(card.card || '') && !card.entry, 'interpreter: one card with Load it, no search: ' + JSON.stringify((card.card || '').replace(/\s+/g, ' ')));
    await shot(p, 'mock_interp_card');
    await p.click('#stacLoadGo'); await W(p, 'PV.state.R || document.getElementById("stacLoadMsg")');
    const I = await E(p, '({fp: PV.state.R && PV.state.R.fingerprint, sha: PV.state.R && PV.state.R.contentSha, fails: [...document.querySelectorAll(".ck.fail")].map((e) => e.innerText.replace(/\\s+/g, " "))})');
    check(I.fp === proj.raster.fingerprint && I.sha === proj.raster.content_sha256 && !I.fails.some((f) => /project (raster|image)/.test(f)), 'the interpreter gets the same fingerprint and the same pixel checksum');
    check(proj.esri_imagery === true && await E(p, 'PV.columns.refOn(PV.state)'), 'and the column Esri World Imagery, as the project has it');
    await p.close();
    /* the provider changed one pixel */
    mock.changed = true;
    p = await openPage(null, true); await p.reload();
    await (await p.$('#projFile')).uploadFile(DIR + '/project_mock.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
    await p.click('#stacLoadGo'); await W(p, 'PV.state.R || document.getElementById("stacLoadMsg")');
    const fl = await E(p, '[...document.querySelectorAll(".ck.fail")].map((e) => e.innerText.replace(/\\s+/g, " ")).join(" | ")');
    check(/Not the project image The image differs from the one the project was set up with \(the provider changed the file\)\. Ask the coordinator\./.test(fl), 'one changed pixel: "' + fl + '"');
    mock.changed = false;
    /* a project image that cannot be loaded */
    await p.close();
    p = await openPage(null, true); await p.reload();
    await (await p.$('#projFile')).uploadFile(DIR + '/project_mock.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
    mock.failBand = 'green'; await p.click('#stacLoadGo'); await W(p, 'PV.state.R || document.getElementById("stacLoadMsg")'); mock.failBand = '';
    const lm = await E(p, '(document.getElementById("stacLoadMsg")||{}).textContent');
    check(/^The image of this project could not be loaded: Band Green could not be read\. Try again; the bands already read are kept\. Check your connection, or ask the coordinator for a GeoTIFF copy\.$/.test(lm || ''), 'load failure: "' + lm + '"');
    await p.close();

    /* 8. errors while reading, cancel, Landsat with signing */
    p = await coordinator(null, true, PTS_MOCK.file);
    await openPanel(p); await p.click('input[name=stacArea][value=points]'); await sleep(150);
    await find(p); await p.click('.scard'); await sleep(150);
    mock.zstd = true; await useImage(p);
    check(/^This image uses a compression the page cannot read yet \(ZSTD\)\. Pick another image\.$/.test(await msg(p)) && !(await E(p, '!!PV.state.R')), 'ZSTD: "' + (await msg(p)) + '"');
    mock.zstd = false; mock.delay = 700;
    await p.click('#stacUse'); await sleep(900); await p.click('#stacUCancel'); await W(p, '!PV.stacState.busy'); await sleep(200);
    check((await msg(p)) === 'Stopped. Nothing was kept.' && !(await E(p, '!!PV.state.R')), 'Cancel: "' + (await msg(p)) + '", no raster kept');
    mock.delay = 0; mock.failBand = 'swir16'; await useImage(p);
    check(/^Band SWIR1 could not be read\. Try again; the bands already read are kept\.$/.test(await msg(p)), 'a band blocked: "' + (await msg(p)) + '"');
    mock.failBand = ''; mock.failData = 'swir16'; await useImage(p);
    check(/^Band SWIR1 could not be read\. Try again; the bands already read are kept\.$/.test(await msg(p)), 'a band lost while its pixels are read: "' + (await msg(p)) + '"');
    /* Use this image again: the bands read before are kept, so only the blocked band reads its window */
    mock.failData = ''; mock.bytes = {}; await useImage(p);
    const kb = {}; Object.keys(mock.bytes).forEach((k) => (kb[k] = Math.round(mock.bytes[k] / 1024)));
    const keptOk = S2B.map((b) => b[0]).filter((a) => a !== 'swir16').every((a) => (kb[a] || 0) <= 160);
    check(await E(p, '!!PV.state.R') && keptOk && (kb.swir16 || 0) > 300, 'try again: only the blocked band reads its window, the others only their header (KB per file: ' + JSON.stringify(kb) + ')');
    /* Landsat from Planetary Computer: a token for the storage of the file, one 409 answered with a new token */
    await openPanel(p);
    await p.select('#stacSrc', 'landsat'); await sleep(150);
    mock.log = []; mock.tokenCount = 0; mock.blob409 = 1;
    await find(p);
    check((await E(p, 'document.querySelectorAll(".scard").length')) === 1 && /preview\.jpg\?.*max_size=256/.test(await E(p, 'document.querySelector(".scard img").getAttribute("src")')), 'Landsat: the card uses the small JPEG preview (max_size=256)');
    await p.click('.scard'); await sleep(150);
    check((await E(p, '[...document.querySelectorAll("[data-b]")].filter((c) => c.checked).length')) === 6 && !(await E(p, '!!document.getElementById("stacOpts")')), 'Landsat: 6 bands ticked (thermal not), no resampling options (one pixel size)');
    await useImage(p);
    const L = await E(p, '(() => { const R = PV.state.R; return R && {name: R.name, W: R.W, px: R.px, hrefs: R.source.bands.map((b) => b.href), signing: R.source.signing}; })()');
    const tokReq = mock.log.filter((l) => /sas\/v1\/token\/landsateuwest\/landsat-c2/.test(l)).length;
    check((await E(p, 'PV.aiInterp._test.imageTag(PV.state.R)')) === 'l89', 'Landsat: the AI id and the project file name take the tag l89 (D-02)');
    check(!!L && L.name === 'Landsat 9 2025-10-02 (6 bands)' && L.px === 30 && L.signing === 'planetary-computer' && L.hrefs.every((h) => !h.includes('?')), 'Landsat opens: ' + (L && L.name) + '; the source keeps plain addresses');
    check(tokReq === 2 && mock.tokenCount === 2, 'token asked for by storage account and container, and once more after a 409 (' + tokReq + ' token requests)');
    check(await E(p, '!JSON.stringify(localStorage).includes("sig=")'), 'no token in the storage of the browser');
    /* token refused, access refused */
    await openPanel(p); await p.click('#stacBack1').catch(() => {}); await sleep(150);
    await E(p, 'PV.stac._tokens.clear()');
    mock.token = 'fail'; await find(p); await p.click('.scard'); await sleep(150); await useImage(p);
    check((await msg(p)) === 'Could not get access to the Planetary Computer files. Try again in a minute.', 'no token: "' + (await msg(p)) + '"');
    mock.token = 'ok'; mock.blob403 = true; mock.tokenCount = 0; await useImage(p);
    check((await msg(p)) === 'This image cannot be read right now (access refused). Pick another image.' && mock.tokenCount === 2, 'access refused with a new token too: "' + (await msg(p)) + '" (' + mock.tokenCount + ' token requests)');
    mock.blob403 = false;
    await shot(p, 'mock_errors');
    await p.close();

    /* 9. the network of the computer answers a range with no bytes (a web filter, status 204): asked for again, then said plainly */
    p = await coordinator(null, true, PTS_MOCK.file);
    await openPanel(p); await p.click('input[name=stacArea][value=points]'); await sleep(150);
    await find(p); await p.click('.scard'); await sleep(150);
    for (const at of ['head', 'pixels']) {
      mock.nothing = { band: 'red', n: Infinity, at }; const t9 = Date.now(); await useImage(p); const s9 = (Date.now() - t9) / 1000, m9 = await msg(p);
      check(!(await E(p, '!!PV.state.R')) && m9 === 'The network of this computer returned nothing for band Red. Try again; the bands already read are kept. Or go back and choose "Sentinel-2, 10 m, from Planetary Computer" under More sources.', 'no bytes (' + at + '), always: "' + m9 + '"');
      check(s9 >= 3 && s9 < 9, 'it gives up after ' + s9.toFixed(1) + ' s');
    }
    check(await E(p, 'PV.stac.SOURCES.some((s) => s.more && s.label === "Sentinel-2, 10 m, from Planetary Computer")'), 'the other source has this name in the list');
    await shot(p, 'mock_nothing');
    mock.nothing = { band: 'red', n: 2, at: 'pixels' }; await useImage(p);
    check(mock.nothing.n === 0 && (await E(p, '!!PV.state.R')), 'no bytes twice, then the pixels: the image opens without a message');
    await p.close();
    p = await coordinator(null, true, PTS_MOCK.file);
    await openPanel(p); await p.click('input[name=stacArea][value=points]'); await sleep(150);
    await find(p); await p.click('.scard'); await sleep(150);
    mock.nothing = { band: 'red', n: 2, at: 'head' }; await useImage(p);
    const px9 = await E(p, '(async () => { const R = PV.state.R; if (!R) return null; const d = await R.img.readRasters({ window: [10, 10, 11, 11] }), g = R.names.map((n) => n); return { red: d[g.indexOf("Red")][0], blue: d[g.indexOf("Blue")][0] }; })()');
    check(mock.nothing.n === 0 && !!px9 && px9.red - px9.blue === 200, 'status 204 twice at the first look at the file: the image opens with the right pixels (' + JSON.stringify(px9) + ')');
    await p.close();
    p = await coordinator(null, true, PTS_MOCK.file);
    await openPanel(p); await p.click('input[name=stacArea][value=points]'); await sleep(150);
    await find(p); await p.click('.scard'); await sleep(150);
    await E(p, 'window.__c9 = []; { const f0 = window.fetch; window.fetch = (u, o) => { if (/red\\./i.test(String(u)) && o && o.headers) window.__c9.push(o.cache || ""); return f0(u, o); }; }');
    mock.nothing = { band: 'red', n: 1, at: 'pixels', fail: true }; await useImage(p); const seen9 = await E(p, 'window.__c9');
    check(mock.nothing.n === 0 && (await E(p, '!!PV.state.R')) && seen9.length > 1 && seen9.every((c) => c === 'no-store'), 'the files are read past the cache of the browser, and a request that fails once is asked for again: the image opens without a message (' + ((await msg(p)) || seen9.join(', ')) + ')');
    mock.nothing = null;
    await p.close();

    /* 10. NAIP: four bands in one file (finding of 27/12/2026: every tile was fetched four times and more, one range at a time, and
       the reading failed with "Band Blue could not be read") */
    console.log('--- 10. four bands in one file, and a connection that drops');
    p = await coordinator(null, true, PTS_MOCK.file);
    await openPanel(p); await p.click('input[name=stacArea][value=points]'); await sleep(150);
    await p.select('#stacSrc', 'naip'); await sleep(150); await find(p); await p.click('.scard'); await sleep(150);
    await E(p, 'window.__said = []; { const U = PV.stacState; let v = U.prog; Object.defineProperty(U, "prog", { get: () => v, set: (x) => { v = x; if (x && window.__said[window.__said.length - 1] !== x.msg) window.__said.push(x.msg); }, configurable: true }); }');
    const again10 = async () => { await openPanel(p); if (await p.$('#stacUse')) return; await p.select('#stacSrc', 'naip'); await find(p); await p.click('.scard'); await sleep(150); };
    const size10 = fileFor('/NAIP_image.tif').length, sha256 = (b) => require('crypto').createHash('sha256').update(b).digest('hex');
    const want10 = (g) => { const c0 = Math.round((g.origin[0] - FN.x0) / 3), r0 = Math.round((FN.y0 - g.origin[1]) / 3); return sha256(Buffer.from('pv-content-1|' + [0, 1, 2, 3].map((b) => { const d = Buffer.alloc(g.width * g.height); for (let r = 0; r < g.height; r++) for (let c = 0; c < g.width; c++) d[r * g.width + c] = valN(b, c0 + c, r0 + r); return sha256(d); }).join(','))); };
    const got10 = () => E(p, 'PV.state.R && PV.state.R.source.collection === "naip" ? { sha: PV.state.R.contentSha, grid: PV.state.R.source.grid, nb: PV.state.R.nb, names: PV.state.R.names.join() } : null');
    mock.bytes = {}; await useImage(p);
    const n10 = await got10(), rows10 = n10 ? n10.grid.height / FN.h : 1, said10 = await E(p, 'window.__said');
    check(!!n10 && n10.nb === 4 && n10.sha === want10(n10.grid), 'NAIP opens: ' + (n10 ? n10.names + ', ' + n10.grid.width + ' × ' + n10.grid.height + ', every pixel of the four bands as worked out here' : await msg(p)));
    check(mock.bytes.NAIP_image < size10 * rows10 * 1.05 + 400000, 'and its bytes are fetched once, not once for every band: ' + (mock.bytes.NAIP_image / 1e6).toFixed(1) + ' MB for the ' + (size10 * rows10 / 1e6).toFixed(1) + ' MB of the file that hold the area');
    check(said10.some((m) => /^Reading bands 1 to 4 of 4/.test(m)), 'the progress line: ' + said10.filter((m) => /Reading/.test(m)).join(' | '));
    /* the connection drops for a second and a half: the page tries again by itself and says so */
    await again10(); await E(p, 'PV.raster.LONGER.ms = [400, 800, 1600]; window.__said = [];');      // in one piece: several requests at once
    mock.lose = { after: 3, ms: 1500, step: 60 }; mock.delay = 60; await useImage(p);
    mock.delay = 0; const l10 = await got10(), s10 = await E(p, 'window.__said'), m10 = await msg(p);
    check(!!l10 && l10.sha === n10.sha && !m10 && mock.lose.n > 0, 'a connection that drops for 1.5 s while the pixels are read (' + mock.lose.n + ' requests lost): the image opens without a message, with the same pixels ' + m10);
    check(s10.some((m) => /^No answer from the server\. Trying again in 1 s \(\d of 3\)$/.test(m)) && /^(Reading|Checking)/.test(s10[s10.length - 1]), 'and the progress line says that it tries again: ' + s10.filter((m) => /answer/.test(m)).slice(0, 2).join(' | '));
    { const k = s10.map((m) => +(/\((\d) of 3\)$/.exec(m) || [])[1] || 0).filter(Boolean); check(k.every((v, i) => !i || v > k[i - 1]), 'several requests wait at once, and the count goes only up: ' + k.join(', ')); }
    { const t = fileFor('/tail.tif'); check(t.length < 65536 && t.readUInt32LE(4) + 1024 > 65536 && (await E(p, 'PV.raster.open("https://naipeuwest.blob.core.windows.net/naip/mock/tail.tif?sig=x").then((R) => R.W + " x " + R.H, (e) => e.message)')) === '160 x 203', 'a file whose directory lies in its last kilobyte opens from its address'); }
    /* a token that runs out while the pixels are read */
    await again10(); mock.lose = null; mock.refuse = true; mock.tokenCount = 0; await useImage(p);
    const t10 = await got10(); check(!!t10 && t10.sha === n10.sha && mock.refused > 1 && mock.tokenCount === 1, 'a token refused for ' + mock.refused + ' requests at once while the pixels are read: one new token is asked for (' + mock.tokenCount + ') and the reading goes on ' + (await msg(p)));
    /* it stays away: the message, what is kept, and Cancel in the pause */
    await again10(); await E(p, 'PV.raster.LONGER.ms = [200]; PV.state.R = null; PV.vraster._strip = 400000'); mock.lose = { after: 4, ms: Infinity }; await useImage(p);
    const w10 = await msg(p); mock.refuse = false; check(w10 === 'Bands Red, Green, Blue and NIR could not be read. Try again; the part already read is kept.' && !(await got10()), 'it stays away: "' + w10 + '"');
    mock.lose = null; mock.bytes = {}; await useImage(p);
    const k10 = await got10(); check(!!k10 && k10.sha === n10.sha && mock.bytes.NAIP_image < size10 * rows10 * 0.9, 'pressed again: only the rest is read (' + (mock.bytes.NAIP_image / 1e6).toFixed(1) + ' MB), and the pixels are the same');
    await again10(); await E(p, 'PV.raster.LONGER.ms = [60000]; window.__said = []; PV.state.R = null'); mock.lose = { after: 2, ms: Infinity };
    await p.click('#stacUse'); await W(p, 'window.__said.some((m) => /Trying again in 60 s/.test(m))', 20000); const cut10 = Date.now(); await p.click('#stacUCancel'); await W(p, '!PV.stacState.busy', 20000);
    check((await msg(p)) === 'Stopped. Nothing was kept.' && Date.now() - cut10 < 3000, 'Cancel in the pause stops at once');
    mock.lose = null; await p.close();
  }

  /* ======================= LIVE ======================= */
  if (MODE === 'live' || MODE === 'all') {
    console.log('LIVE (Earth Search, Planetary Computer; a 3 x 3 km box in the demo window)');
    check(PTS_LIVE.n >= 3, PTS_LIVE.n + ' demo points inside the box');
    const BOX = await (async () => {      // 458000..461000 x 4333000..4336000 (UTM 35N) in longitude and latitude
      const p = await openPage(); const b = await E(p, () => { const t = PV.crs.transformer(PV.crs.fromEpsg(32635), PV.crs.fromEpsg(4326)); const a = t(458000, 4333000), c = t(461000, 4336000); return [a[0], a[1], c[0], c[1]]; }); await p.close(); return b;
    })();
    const setBox = (p) => p.evaluate((b) => { PV.stacState.areaMode = 'draw'; PV.stacState.box = b; PV.stacState.from = '2025-07-01'; PV.stacState.to = '2025-10-15'; PV.stacState.maxCloud = 20; PV.stacpanel._paint(); }, BOX);
    const t0 = Date.now();
    let p = await coordinator(null, false, PTS_LIVE.file);
    await openPanel(p); await setBox(p);
    await find(p);
    let n = await E(p, 'document.querySelectorAll(".scard").length');
    check(n >= 1, 'Sentinel-2 (Earth Search): ' + n + ' scenes cover the box, 1 Jul to 15 Oct 2025, clouds ≤ 20 % ' + ((await msg(p)) ? '(' + (await msg(p)) + ')' : ''));
    const clouds = await E(p, 'PV.stacState.res.items.map((it) => it.cloud)');
    check(clouds.every((c) => c <= 20), 'every scene shown has at most 20 % clouds: ' + clouds.map((c) => Math.round(c)).join(', '));
    await shot(p, 'live_stage2');
    const want = await E(p, '(document.querySelector(".scard[title=\\"S2A_T35SMD_20251010T090719_L2A\\"]") ? "S2A_T35SMD_20251010T090719_L2A" : document.querySelector(".scard").title)');
    await p.click('.scard[title="' + want + '"]'); await sleep(200);
    await p.click('#stacTc'); await sleep(100);
    await E(p, () => { for (const n of ['NIR', 'Red edge 1']) { const c = [...document.querySelectorAll('[data-b]')].find((x) => x.parentElement.textContent.trim() === n); c.checked = true; c.dispatchEvent(new Event('change')); } });
    const est = await E(p, 'document.getElementById("stacEst").textContent');
    let t1 = Date.now(); await useImage(p);
    const R = await E(p, '(() => { const R = PV.state.R; return R && {name: R.name, W: R.W, H: R.H, nb: R.nb, dtype: R.dtype, roles: PV.state.roles, views: PV.state.views, sha: R.contentSha, src: R.source}; })()');
    check(!!R && R.nb === 5 && R.dtype === 'UInt16' && R.W >= 300 && R.W <= 320 && R.H >= 300 && R.H <= 320, 'Sentinel-2 opens: ' + (R ? R.name + ', ' + R.W + ' × ' + R.H + ' in ' + ((Date.now() - t1) / 1000).toFixed(1) + ' s (estimate was "' + est + '")' : await msg(p)));
    check(R && JSON.stringify(R.roles) === '["Blue","Green","Red","RedEdge","NIR"]' && R.views.includes('rgb') && R.views.includes('cir'), 'roles and views from the band names: ' + (R && R.roles.join(', ')));
    if (R) {
      await step(p, 3); await W(p, 'PV.state.check.state === "done"');
      await W(p, 'PV.state.map && PV.state.map.status().overlay === "ready"', 30000).catch(() => {});
      check((await E(p, 'PV.state.map.status().overlay')) === 'ready' && (await E(p, 'PV.state.check.inside.length')) === PTS_LIVE.n, 'step 4: the preview on the map and all points on valid pixels');
      await sleep(1500); await shot(p, 'live_step4');
      await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(200);
      await step(p, 5); await p.type('#iid', 'coord-01'); await W(p, 'PV.state.stretchState === "done"');
      check(/from overview 1\/2/.test(await E(p, 'PV.state.stretch.how')), 'stretch from the overview in memory: ' + (await E(p, 'PV.state.stretch.how')));
      await E(p, 'window.__dl = []; PV.download = (name, text) => window.__dl.push({name, text})');
      await p.click('#psave'); await sleep(200);
      const proj = JSON.parse(await E(p, 'window.__dl[0].text'));
      fs.writeFileSync(DIR + '/project_live.json', JSON.stringify(asSent(proj), null, 2));
      check(proj.raster.source.bands.every((b) => /^https:\/\/e84-earth-search-sentinel-data\.s3\.us-west-2\.amazonaws\.com\//.test(b.href) && !b.href.includes('?')) && proj.raster.source.signing === null, 'project file: plain Earth Search addresses, no signing');
      /* data for the cross-check with GDAL (tests/stac_gdal_check.py): Red (10 m copy) and RedEdge1 (20 m) by nearest and by bilinear */
      const dump = await E(p, async () => {
        const R = PV.state.R, d = await R.img.readRasters({ interleave: false });
        const blk = JSON.parse(JSON.stringify(R.source)); blk.resampling = 'bilinear'; blk.bands = blk.bands.filter((b) => b.name === 'RedEdge1');
        const Rb = await PV.vraster.build(blk), bil = (await Rb.img.readRasters())[0];
        const b64 = (a) => { let s = ''; const u = new Uint8Array(a.buffer); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
        return { grid: R.source.grid, red: { href: R.source.bands[2].href, data: b64(d[2]) }, rededge1: { href: R.source.bands[3].href, nearest: b64(d[3]), bilinear: b64(bil) } };
      });
      fs.writeFileSync(DIR + '/live_gdal_input.json', JSON.stringify(dump));
      await p.close();
      /* the interpreter loads it again from the project file */
      p = await openPage();
      await (await p.$('#projFile')).uploadFile(DIR + '/project_live.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
      t1 = Date.now(); await p.click('#stacLoadGo'); await W(p, 'PV.state.R || document.getElementById("stacLoadMsg")', 300000);
      const I = await E(p, '({fp: PV.state.R && PV.state.R.fingerprint, sha: PV.state.R && PV.state.R.contentSha, msg: (document.getElementById("stacLoadMsg")||{}).textContent})');
      check(I.fp === proj.raster.fingerprint && I.sha === proj.raster.content_sha256, 'interpreter: same fingerprint and pixel checksum (' + ((Date.now() - t1) / 1000).toFixed(1) + ' s) ' + (I.msg || ''));
      await p.close();
    }
    /* Landsat from Planetary Computer (signed), 4 bands */
    p = await coordinator(null, false, null);
    await openPanel(p); await E(p, 'PV.stacState.src = "landsat"'); await setBox(p);
    await find(p);
    n = await E(p, 'document.querySelectorAll(".scard").length');
    check(n >= 1, 'Landsat (Planetary Computer): ' + n + ' scenes ' + ((await msg(p)) ? '(' + (await msg(p)) + ')' : ''));
    if (n) {
      await p.click('.scard'); await sleep(200); await p.click('#stacTc'); await sleep(100);
      await E(p, () => { const c = [...document.querySelectorAll('[data-b]')].find((x) => x.parentElement.textContent.trim() === 'NIR'); c.checked = true; c.dispatchEvent(new Event('change')); });
      t1 = Date.now(); await useImage(p);
      const L = await E(p, '(() => { const R = PV.state.R; return R && {name: R.name, W: R.W, H: R.H, nb: R.nb, hrefs: R.source.bands.map((b) => b.href)}; })()');
      check(!!L && L.nb === 4 && L.W >= 100 && L.W <= 108 && L.H >= 100 && L.H <= 108 && L.hrefs.every((h) => /blob\.core\.windows\.net/.test(h) && !h.includes('?')), 'Landsat opens with signed reads, plain addresses kept: ' + (L ? L.name + ' in ' + ((Date.now() - t1) / 1000).toFixed(1) + ' s' : await msg(p)));
      /* Landsat C2 files are PixelIsPoint: the grid must follow the corner GDAL and the catalogue give (proj:transform), not the tie point */
      const G = await E(p, '(() => { const R = PV.state.R, f = PV.stacState.item && PV.stacState.item.f, a = f && f.assets.red, t = (a && a["proj:transform"]) || (f && f.properties["proj:transform"]); return R && t ? {o: R.origin, t, flag: R.source.pixel_is_point} : null; })()');
      check(!!G && G.flag === 'as-gdal' && Math.abs(((G.o[0] - G.t[2]) / 30) - Math.round((G.o[0] - G.t[2]) / 30)) < 1e-6 && Math.abs(((G.t[5] - G.o[1]) / 30) - Math.round((G.t[5] - G.o[1]) / 30)) < 1e-6,
        'Landsat (PixelIsPoint) on the grid of the catalogue and GDAL: origin ' + (G && G.o.join(', ')) + ', proj:transform ' + (G && G.t.slice(0, 6).join(', ')));
    }
    await p.close();
    /* the same from http://localhost: one band */
    const srv = http.createServer((q, s) => {
      const f = ROOT + decodeURIComponent(q.url.split('?')[0]);
      fs.readFile(f, (e, b) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': /\.html$/.test(f) ? 'text/html' : /\.js$/.test(f) ? 'text/javascript' : /\.css$/.test(f) ? 'text/css' : 'application/octet-stream' }); s.end(b); });
    });
    await new Promise((r) => srv.listen(0, r));
    p = await coordinator('http://localhost:' + srv.address().port + '/index.html', false, null);
    await openPanel(p); await setBox(p); await find(p);
    n = await E(p, 'document.querySelectorAll(".scard").length');
    if (n) {
      await p.click('.scard'); await sleep(200);
      await E(p, () => { [...document.querySelectorAll('[data-b]')].forEach((c) => { c.checked = c.parentElement.textContent.trim() === 'Red'; c.dispatchEvent(new Event('change')); }); });
      await useImage(p);
    }
    const H = await E(p, 'PV.state.R && PV.state.R.nb');
    check(n >= 1 && H === 1, 'from http://localhost: ' + n + ' scenes found and one band read');
    await p.close(); srv.close();
    console.log('   live part took ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  }

  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
