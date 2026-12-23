// Point Verification: water in the vegetation indices (js/water.js, js/views.js). AGPL-3.0-or-later
// Usage: node tests/e2e_water.js [mock|live|all]          (default mock; needs puppeteer-core, Edge or Chrome, and
//                                                          the Python of ArcGIS Pro for the test scenes, PV_PYTHON)
//   mock  no network: the catalogue and the files are answered by the test. The scenes are made by
//         tests/water_gdal_check.py --make. It writes tests/_shots/water/page.json and the index of every pixel for
//         tests/water_gdal_check.py, which computes the same with numpy from the files of the catalogue.
//   live  the two demo scenes (Landsat 9 of 16 September 2025, Sentinel-2A of 20 September 2025) over the demo area, from
//         Planetary Computer and Earth Search; then tests/water_gdal_check.py --live compares them with the quality files
//         as GDAL reads them, and with ESA WorldCover.
// PV_PARTS=1,3 runs only these parts of the mock (1 first: the others use its files).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const MODE = (process.argv[2] || 'mock').toLowerCase();
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/water', DL = DIR + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const PARTS = process.env.PV_PARTS ? process.env.PV_PARTS.split(',').map(Number) : null, part = (n) => !PARTS || PARTS.includes(n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };
const ND = -9999, NV = 9999;

/* ---------------- the mock of the catalogue ---------------- */
const PC = 'https://planetarycomputer.microsoft.com/api/stac/v1', BL = 'https://landsateuwest.blob.core.windows.net/landsat-c2/mock/', BS = 'https://sentinel2l2a01.blob.core.windows.net/sentinel2-l2/mock/';
const poly = { type: 'Polygon', coordinates: [[[25.8, 38.7], [27.2, 38.7], [27.2, 39.8], [25.8, 39.8], [25.8, 38.7]]] };
const item = (id, collection, day, props, assets) => ({ type: 'Feature', stac_version: '1.0.0', id, collection, bbox: [25.8, 38.7, 27.2, 39.8], geometry: poly, properties: Object.assign({ datetime: day + 'T08:52:35.000000Z', 'eo:cloud_cover': 1, 'proj:epsg': 32635 }, props), assets, links: [] });
const tif = (href, px, o) => Object.assign({ href, type: 'image/tiff; application=geotiff; profile=cloud-optimized', gsd: px }, o);
const LS = item('LC09_L2SP_181033_20250916_02_T1', 'landsat-c2-l2', '2025-09-16', { platform: 'landsat-9' }, Object.fromEntries(['blue', 'green', 'red', 'nir08', 'swir16', 'swir22'].map((a) => [a, tif(BL + a + '.tif', 30, { 'raster:bands': [{ data_type: 'uint16', nodata: 0, scale: 2.75e-5, offset: -0.2 }] })])
  .concat([['lwir11', tif(BL + 'lwir11.tif', 30, {})], ['qa_pixel', tif(BL + 'qa_pixel.tif', 30, { 'raster:bands': [{ data_type: 'uint16', nodata: 1 }] })]])));
const S2 = item('S2A_MSIL2A_20250920T090601_R050_T35SMD_20250920T124811', 'sentinel-2-l2a', '2025-09-20', { platform: 'Sentinel-2A', 's2:processing_baseline': '05.11' },
  Object.fromEntries(['B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B8A', 'B11', 'B12'].map((a) => [a, tif(BS + a + '.tif', 10, {})]).concat([['SCL', tif(BS + 'SCL.tif', 20, {})]])));
const mock = { log: [], files: new Map(), noMask: false, changed: false, offline: false };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
async function handleMock(req) {
  const url = req.url(), meth = req.method(), u = url.split('?')[0];
  if (/^(file|data|blob):/.test(url)) return req.continue();
  mock.log.push(meth + ' ' + u);
  if (mock.offline) return req.abort('internetdisconnected');
  if (meth === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  const json = (o) => req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify(o) });
  if (u === PC + '/search') return json({ type: 'FeatureCollection', features: [/landsat/.test(req.postData() || '') ? LS : S2], links: [] });
  if (/\/api\/sas\/v1\/token\//.test(u)) return json({ token: 'st=mock&se=later&sig=t1', 'msft:expiry': new Date(Date.now() + 45 * 60000).toISOString() });
  const m = u.startsWith(BL) ? ['landsat', u.slice(BL.length)] : u.startsWith(BS) ? ['s2', u.slice(BS.length)] : null;
  if (m) {
    const qa = /^(qa_pixel|SCL)\.tif$/.test(m[1]), file = DIR + '/' + m[0] + '/' + (qa && mock.changed ? m[1].replace('.tif', '_changed.tif') : m[1]);
    if ((qa && mock.noMask) || !fs.existsSync(file)) return req.respond({ status: 404, headers: CORS, body: 'BlobNotFound' });
    if (!mock.files.has(file)) mock.files.set(file, fs.readFileSync(file));
    const f = mock.files.get(file), rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || '');
    if (!rg) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes' }, CORS), body: f });
    const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : f.length - 1, f.length - 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }, CORS), body: f.subarray(a, b + 1) });
  }
  return req.abort('blockedbyclient');                      // basemap tiles and anything else: nothing leaves the test
}

/* ---------------- what runs inside the page ---------------- */
/* the index of every pixel as the page gives it for a point (band values and mask read as readPixel reads them), and
   whether the image drawn from the same pixels is black exactly where it has no value. roles: other roles than the page's */
const DUMP = async (k, NDc, NVc, rolesIn) => {
  const S = PV.state, R = S.R, roles = rolesIn || S.roles, V = PV.views.byKey(k), d = await R.img.readRasters({ interleave: false }), w = R.water ? await R.water.read(-1, {}) : null, N = R.W * R.H, out = new Float64Array(N), isND = (x) => PV.raster.isND(R, x), vals = new Array(R.nb);
  for (let i = 0; i < N; i++) { for (let b = 0; b < R.nb; b++) vals[b] = d[b][i]; vals.water = w ? w.map((a) => a[i]) : undefined; const r = PV.views.indexAt(V, vals, roles, isND, R); out[i] = r === null ? NDc : r !== r ? NVc : r; }
  const m = Math.min(R.W, R.H), crop = (a) => { const o = new a.constructor(m * m); for (let r = 0; r < m; r++) o.set(a.subarray(r * R.W, r * R.W + m), r * m); return o; };
  const cv = document.createElement('canvas'), st = S.stretch && S.stretch.view[k] ? S.stretch : { band: [], view: { [k]: [-1, 1] } };
  const info = PV.views.render(cv, { n: m, data: Array.from(d, crop), water: w && w.map(crop) }, V, roles, st, isND, R), px = cv.getContext('2d').getImageData(0, 0, m, m).data;
  let bad = 0, black = 0;
  for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) { const q = 4 * (r * m + c), v = out[r * R.W + c], b0 = px[q] === 0 && px[q + 1] === 0 && px[q + 2] === 0, grey = px[q] === ((r + c) & 1 ? 150 : 120) && px[q] === px[q + 1] && px[q] === px[q + 2]; if (b0) black++; if ((v === NVc) !== b0 || (v === NDc && !grey)) bad++; }
  const u = new Uint8Array(out.buffer); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return { b64: btoa(s), bad, black, noValue: info.noValue, sha: await PV.sha256(px.buffer.slice(0)) };
};
/* the mask must be picked at the pixels the image is picked at, also where a chip leaves pixels out or runs over the border:
   a mask made of the last bit of band 0, read beside band 0 in windows of several sizes. Gives the pixels that differ */
const PICKS = async () => {
  const R = PV.state.R, keep = R.water, d = (await R.img.readRasters({ interleave: false }))[0], m = Uint8Array.from(d, (v) => v & 1); let bad = 0, n = 0;
  PV.water.attach(R, m, { of: 'image' }, R.nb);
  for (const [x, y, s, o] of [[0, 0, 200, 200], [10, 20, 200, 77], [31, 7, 129, 64], [3, 5, 250, 83], [5, 9, 40, 160], [50, 60, 180, 90]]) {
    const q = { window: [x, y, x + s, y + s], width: o, height: o, interleave: false, resampleMethod: 'nearest' }, a = (await R.img.readRasters(q))[0], w = (await R.water.read(-1, q))[0];
    for (let i = 0; i < a.length; i++) { n++; if ((a[i] & 1) !== w[i]) bad++; }
  }
  R.water = keep; return { bad, n };
};
/* the checksum of the NDVI chips at several places and zoom levels, as the labelling screen and the AI draw them. At 0.25
   and below a file and an image in memory leave out other pixels of the overview (geotiff.js rounds, js/vraster.js takes the
   middle), in every view and since before the mask, so those are not compared */
const CHIPS = async (stretch) => {
  const S = PV.state, R = S.R, V = PV.views.byKey('ndvi'), o = [];
  for (const [fx, fy] of [[0.1, 0.13], [0.5, 0.5], [0.85, 0.3], [0.25, 0.25]]) for (const m of [4, 1, 0.5]) {
    const c = await PV.raster.readChip(R, fx * R.W, fy * R.H, m, 160), cv = document.createElement('canvas');
    const i = PV.views.render(cv, c, V, S.roles, stretch || S.stretch, (x) => PV.raster.isND(R, x), R);
    o.push((await PV.sha256(cv.getContext('2d').getImageData(0, 0, c.n, c.n).data.buffer)).slice(0, 12) + ':' + i.noValue);
  }
  return o;
};
const GRID = () => { const R = PV.state.R; return { origin: [R.origin[0], R.origin[1]], pixel: R.px, width: R.W, height: R.H, crs: 'EPSG:32635' }; };

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  const opts = { executablePath: EDGE, headless: 'new', args: [], defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600000, timeout: 180000 };
  if (process.env.PV_PROFILE) { opts.userDataDir = path.join(process.env.PV_PROFILE, 'water_' + Date.now()); fs.mkdirSync(opts.userDataDir, { recursive: true }); }
  const browser = await puppeteer.launch(opts);
  const bs = await browser.target().createCDPSession();     // the download folder of the whole browser
  await bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
  const errs = [];
  async function open(file, o) {
    o = o || {};
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));
    await p.setRequestInterception(true);
    p.on('request', (r) => (o.handler || handleMock)(r).catch((e) => console.log('mock error', e.message)));
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    await p.reload({ timeout: 120000 });
    await sleep(300);
    return p;
  }
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 120000, polling: 100 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(350); };
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png' });
  const ledger = (p) => E(p, () => [...document.querySelectorAll('#checkList .ck')].map((c) => c.className.replace('ck ', '') + ': ' + c.querySelector('b').textContent + ' | ' + ((c.querySelector('.d') || {}).textContent || '')));
  const line = (L, re) => L.find((x) => re.test(x)) || '';
  const waterLine = async (p) => line(await ledger(p), /[Ww]ater (is|mask)|^\w+: Not the water/);
  async function downloaded(re) {
    for (let t = 0; t < 60000; t += 250) {
      const f = fs.readdirSync(DL).find((x) => re.test(x) && !/\.crdownload$/.test(x));
      if (f) { await sleep(400); try { fs.readFileSync(DL + '/' + f); return f; } catch (e) { /* once more */ } }
      await sleep(250);
    }
    return null;
  }
  const saveBin = (name, b64) => fs.writeFileSync(DIR + '/' + name, Buffer.from(b64, 'base64'));
  const stretchReady = (p) => W(p, 'PV.state.stretchState === "done" && !!PV.state.stretch', 60000);
  async function show(p, id) {
    await E(p, (i) => { const S = PV.state; S.I = S.order.indexOf(i); PV._test.showPoint(); }, id);
    await W(p, 'document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .chip:not(.ref) .ld")', 60000); await sleep(350);
  }
  const heading = (p, k) => E(p, (k) => { const el = document.querySelector('[data-val="' + k + '"]'), nv = el && el.closest('.mlab').querySelector('.noval'); return el ? { text: el.innerText.replace(/\s+/g, ' ').trim(), title: el.title || '', note: ((nv || {}).innerText || '').trim(), ntitle: (nv || {}).title || '', help: (el.closest('.mlab').querySelector('[data-help]') || { dataset: {} }).dataset.helpMore || '' } : null; }, k);
  async function usePoints(p, file) { await step(p, 2); await (await p.$('#pfile')).uploadFile(file); await W(p, 'PV.state.built && PV.state.crsConfirmed'); await sleep(300); }
  async function checked(p) { await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await sleep(200); }
  async function start(p, id) {
    await step(p, 5); await stretchReady(p); await sleep(200);
    for (let k = 0; k < 3 && await E(p, 'PV.state.interp') !== id; k++) { await p.$eval('#iid', (e) => { e.value = ''; }); await p.type('#iid', id); await sleep(250); }
    await W(p, '!document.getElementById("startBtn").disabled', 60000);
    await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .chip:not(.ref) .ld")', 60000); await sleep(500);
  }
  async function interpreter(file) { const p = await open('index.html'); await (await p.$('#projFile')).uploadFile(file); await W(p, 'document.getElementById("s-setup").classList.contains("on")'); await sleep(300); return p; }
  const sent = (pr) => Object.assign({}, pr, { made_by: Object.assign({}, pr.made_by, { browser: 'f0f0f0f0f0f0f0f0' }) });
  const useFile = async (p, file) => { if (!await p.$('#rfile')) await step(p, 0); await (await p.$('#rfile')).uploadFile(file); await W(p, 'PV.state.R && PV.state.R.name === ' + JSON.stringify(path.basename(file)) + ' || PV.state.rasterErr'); await sleep(400); };
  const HELP = 'Black: water by the image provider\'s mask, or a band below 0 (very dark water or shadow), so the index has no value. It is not NoData.';

  if (MODE === 'mock' || MODE === 'all') {
    console.log('making the test scenes (tests/water_gdal_check.py --make)');
    execFileSync(PY, ['-I', '-W', 'ignore', ROOT + '/tests/water_gdal_check.py', '--make'], { stdio: 'inherit' });
    fs.copyFileSync(DIR + '/s2/SCL.tif', DIR + '/s2/SCL_changed.tif');
    const SC = JSON.parse(fs.readFileSync(DIR + '/scenes.json', 'utf8')), L9 = SC.landsat, PAGE = { scenes: [], copies: [], composite: null };
    const PTS = DIR + '/points_l9.csv';
    fs.writeFileSync(PTS, 'point_id,x,y,crs\n' + Object.keys(L9.points).map((k) => ['P_' + k, L9.origin[0] + (L9.points[k][0] + 0.5) * 30, L9.origin[1] - (L9.points[k][1] + 0.5) * 30, 'EPSG:32635'].join(',')).join('\n') + '\n');
    let LIVE = null, PROJ = null, COPY = '', S2COPY = '';

    /* ---------- 1. a Landsat scene through the panel ---------- */
    console.log('1. a Landsat scene of Find imagery');
    let p = await open('index.html');
    await p.click('#pathCoord'); await sleep(300);
    const useScene = async (p) => {
      await usePoints(p, PTS); await step(p, 0);
      await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacPanel")'); await sleep(300);
      await p.select('#stacSrc', 'landsat'); await sleep(200);
      await E(p, () => { const f = document.getElementById('stacFrom'), t = document.getElementById('stacTo'); f.value = '2025-09-01'; f.dispatchEvent(new Event('change', { bubbles: true })); t.value = '2025-09-30'; t.dispatchEvent(new Event('change', { bubbles: true })); });
      await p.click('#stacFind'); await W(p, '!PV.stacState.busy'); await sleep(200);
      await p.click('.scard'); await sleep(250);
      const est = await E(p, () => ({ est: document.getElementById('stacEst').textContent, bands: document.getElementById('stacPanel').innerText }));
      await p.click('#stacUse'); await W(p, '!PV.stacState.busy && PV.state.R && PV.state.R.virtual', 300000); await sleep(400);
      return est;
    };
    mock.log = [];
    const ui = await useScene(p);
    check(!/qa|mask/i.test(ui.bands) && /^About .* to download, .* in memory\. \d+ × \d+ pixels at 30 m\.$/.test(ui.est), 'the panel offers the bands of the scene and not the quality file; the size line: "' + ui.est + '"');
    const a = await E(p, () => { const R = PV.state.R; return { nb: R.nb, names: R.names, W: R.W, H: R.H, sha: R.contentSha, fp: R.fingerprint, wm: R.source.water_mask, bands: R.source.bands.map((b) => b.name), masks: R.water && R.water.masks, of: R.water && R.water.of, views: PV.views.available(PV.state.roles).map((v) => v.k) }; });
    check(a.nb === 6 && a.bands.length === 6 && a.wm.asset === 'qa_pixel' && a.wm.bit === 7 && /^[0-9a-f]{64}$/.test(a.wm.sha256) && !/\?/.test(a.wm.href) && a.masks.length === 1 && a.masks[0].sha256 === a.wm.sha256 && a.of.every((i) => i === 0),
      'the image has its ' + a.nb + ' bands (' + a.names.join(', ') + '); the mask is beside them in the source record: ' + a.wm.asset + ' bit ' + a.wm.bit + ', checksum ' + a.wm.sha256.slice(0, 12) + ', ' + a.wm.water_pixels + ' of ' + a.wm.pixels + ' pixels');
    check(mock.log.some((x) => /qa_pixel\.tif$/.test(x)) && mock.log.filter((x) => /GET .*qa_pixel\.tif$/.test(x)).length <= 6, 'the quality file is read with ' + mock.log.filter((x) => /GET .*qa_pixel\.tif$/.test(x)).length + ' requests');
    await checked(p); await step(p, 4);
    await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(400);
    await E(p, (v) => { document.querySelectorAll('[data-v]').forEach((c) => { if (c.checked !== v.includes(c.dataset.v) && !c.disabled) c.click(); }); }, ['rgb', 'ndvi', 'gndvi', 'ndwi', 'nbr']); await sleep(300);
    await step(p, 5); await stretchReady(p); await sleep(300);
    const wl = await waterLine(p), pct = (100 * a.wm.water_pixels / a.wm.pixels).toFixed(1).replace(/\.0$/, '');
    check(wl === 'pass: Water is black in NDVI, GNDVI | By the provider\'s mask (QA_PIXEL bit 7, ' + pct + ' %) or a band below 0.', 'the checks, one line: "' + wl + '"');
    const st = await E(p, 'PV.state.stretch');
    const sceneOf = async (p, kind, name, ks, roles) => {
      const s = { name, kind, grid: await E(p, GRID), index: {}, water_pixels: await E(p, 'PV.state.R.water.masks[0].water_pixels') };
      for (const k of ks) { const d = await E(p, DUMP, k, ND, NV, roles || null); s.index[k] = name.replace(/\W+/g, '_') + '_' + k + '.bin'; saveBin(s.index[k], d.b64); check(d.bad === 0, name + ' ' + k.toUpperCase() + ': the image is black exactly where the index has no value (' + d.black + ' pixels), and NoData stays the grey checker'); }
      PAGE.scenes.push(s); return s;
    };
    const s1 = await sceneOf(p, 'landsat', 'Landsat', ['ndvi', 'gndvi', 'ndwi', 'nbr']);
    s1.stretch = st.view;
    LIVE = { ndvi: (await E(p, DUMP, 'ndvi', ND, NV, null)).sha, chips: await E(p, CHIPS, null), sha: a.sha };
    check(LIVE.chips.some((x) => +x.split(':')[1] > 0), 'chips at four places and three zoom levels, overviews included, drawn for the comparison below');
    const pk = await E(p, PICKS); check(pk.bad === 0, 'the mask is read at the pixels of the image in windows of six sizes, some leaving pixels out (' + pk.n + ' compared)');
    /* the labelling screen */
    await start(p, 'water-01');
    await show(p, 'P_lake');
    let h = await heading(p, 'ndvi'), g = await heading(p, 'gndvi'), w = await heading(p, 'ndwi');
    check(h.text === 'water, no value' && g.text === 'water, no value' && /^-?\d/.test(w.text), 'a point on the lake only the mask knows: NDVI "' + h.text + '", GNDVI "' + g.text + '", NDWI ' + w.text);
    check(h.title === HELP && h.ntitle === HELP && h.note === 'no value' && h.help === HELP + ' The mask comes with the image, not from the map you assess.', 'the tooltip of the heading, the legend beside the range ("' + h.note + '") and the info button say the same sentence; the info button adds where the mask comes from');
    await show(p, 'P_below'); h = await heading(p, 'ndvi');
    check(h.text === 'below zero, no value' && h.title === HELP, 'red below 0 and not in the mask: "' + h.text + '"');
    await show(p, 'P_land1'); const hl = await heading(p, 'ndvi');
    await show(p, 'P_sea'); h = await heading(p, 'ndvi');
    check(/^0\.\d+$/.test(hl.text) && h.text === 'water, no value', 'land reads its number (' + hl.text + '); a point of the sea that read as vegetation before: "' + h.text + '"');
    await shot(p, '1_sea_1366');
    await p.click('#rows [data-help="view.ndvi"]'); await sleep(300); await shot(p, '1_help_1366'); await p.keyboard.press('Escape'); await sleep(150);
    await p.setViewport({ width: 1920, height: 1080 }); await sleep(600); await show(p, 'P_sea'); await shot(p, '1_sea_1920'); await p.setViewport({ width: 1366, height: 768 }); await sleep(500); await show(p, 'P_sea');
    /* the AI interpreter: the same picture and the same words */
    const ai = await E(p, async () => {
      const v = PV._ai.view(), S = PV.state, T = PV.aiInterp._test, L = PV.aiGrid.layout(v.views.length, v.mags.length, 'standard'), out = { diff: 0, seen: 0, idx: {} };
      for (const id of ['P_sea', 'P_lake', 'P_below', 'P_land1']) {
        const q = S.byId.get(id); S.I = S.order.indexOf(id); PV._test.showPoint();
        for (let t = 0; t < 100 && (document.querySelector('#rows .chip:not(.ref) .ld') || !document.querySelector('#rows canvas')); t++) await new Promise((r) => setTimeout(r, 50));
        await new Promise((r) => setTimeout(r, 200));
        const gr = await PV.aiGrid.build({ R: v.R, q, views: v.views, mags: v.mags, chipPx: v.chipPx, roles: v.roles, stretch: v.stretch, isND: v.isND, units: v.units, size: 'standard' });
        const im = new Image(); im.src = 'data:image/png;base64,' + gr.b64; await im.decode();
        const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height; const c = cv.getContext('2d'); c.drawImage(im, 0, 0);
        /* every chip of the grid against the canvas of the labelling screen, away from the crosshair */
        v.views.forEach((k, i) => v.mags.forEach((m, j) => {
          const el = document.querySelector('#rows canvas[data-v="' + k + '"][data-j="' + j + '"]'), a = el.getContext('2d').getImageData(0, 0, el.width, el.height).data, b = c.getImageData(170 + j * (L.chip + 4), 40 + i * (L.chip + 4), L.chip, L.chip).data;
          for (let y = 0; y < L.chip; y += 7) for (let x = 0; x < L.chip; x += 7) {
            if (Math.abs(x / L.chip - 0.5) < 0.2 && Math.abs(y / L.chip - 0.5) < 0.2) continue;
            const fx = (x + 0.5) * el.width / L.chip, fy = (y + 0.5) * el.height / L.chip; if (Math.abs(fx % 1 - 0.5) > 0.4 || Math.abs(fy % 1 - 0.5) > 0.4) continue;
            const p0 = 4 * (Math.floor(fy) * el.width + Math.floor(fx)), p1 = 4 * (y * L.chip + x); out.seen++;
            if (a[p0] !== b[p1] || a[p0 + 1] !== b[p1 + 1] || a[p0 + 2] !== b[p1 + 2]) out.diff++;
          }
        }));
        out.idx[id] = PV.aiGrid.indexText(v.views, v.roles, q.vals, v.isND, v.R);
        out.heads = out.heads || {}; out.heads[id] = v.views.filter((k) => PV.views.byKey(k).fn).map((k) => PV.views.byKey(k).name.replace(/ \(.*\)$/, '') + ' ' + document.querySelector('[data-val="' + k + '"]').textContent).join('|');
      }
      out.prot = T.protocolText(v);
      return out;
    });
    check(ai.seen > 5000 && ai.diff === 0, 'the image grid of an AI interpreter shows the pixels of the labelling screen in every view and zoom level (' + ai.seen + ' compared at four points, ' + ai.diff + ' differ)');
    check(Object.keys(ai.idx).every((k) => ai.idx[k].split(/; |, (?=[A-Z])/).join('|') === ai.heads[k]) && /^NDVI water, no value; GNDVI water, no value; NDWI /.test(ai.idx.P_sea), 'and the words of the headings: "' + ai.idx.P_sea + '"; "' + ai.idx.P_below + '"');
    const pl = (/Index views:[^\n]*/.exec(ai.prot) || [''])[0];
    check(/ Black in NDVI and GNDVI means no value: water by the mask of the image provider, or too dark to compute \(a band below 0\)\. It is not NoData, and it is no reason by itself for a class or for Unclear\. In NDWI and NBR a negative value counts as 0/.test(pl), 'the protocol: "' + pl + '"');
    /* labels, record, project file, copy */
    for (const [id, key] of [['P_sea', '7'], ['P_land1', '1'], ['P_lake', '7']]) { await show(p, id); await p.keyboard.press(key); await p.keyboard.press('h'); await p.keyboard.press('Enter'); await sleep(250); }
    const LAB = await E(p, 'PV._test.labelsCsv()'), REC = JSON.parse(await E(p, 'PV._test.recordJson()'));
    const GR = await E(p, async () => { const v = PV._ai.view(), o = {}; for (const id of ['P_sea', 'P_land1', 'P_lake']) { const q = PV.state.byId.get(id), g = await PV.aiGrid.build({ R: v.R, q, views: v.views, mags: v.mags, chipPx: v.chipPx, roles: v.roles, stretch: v.stretch, isND: v.isND, units: v.units, size: 'standard' }); o[id] = { b64: g.b64, idx: PV.aiGrid.indexText(v.views, v.roles, q.vals, v.isND, v.R) }; } return o; });
    const iv = REC.project.index_values, m0 = iv.water && iv.water.masks[0];
    check(!!m0 && m0.of === 'image' && m0.asset === 'qa_pixel' && m0.bit === 7 && m0.sha256 === a.wm.sha256 && m0.item === LS.id && /no value where the mask of the image provider says water/.test(iv.water.rule) && /in NDVI, NDRE and GNDVI a pixel with a negative reflectance in either band has no value/.test(iv.negative_reflectance),
      'the record holds both rules, and the mask with its scene, asset, bit and checksum');
    check(iv.summary === 'from reflectance (scale 0.0000275, offset -0.2, from the STAC item); water has no value in NDVI, GNDVI, by the provider\'s mask (QA_PIXEL bit 7)', 'the text of the row "Index views" of the report: "' + iv.summary + '"');
    await E(p, 'PV.go("setup")'); await sleep(400); await step(p, 5); await sleep(300);
    await p.click('#psave'); const pf = await downloaded(/project.*\.json$/);
    PROJ = sent(JSON.parse(fs.readFileSync(DL + '/' + pf, 'utf8')));
    fs.writeFileSync(DIR + '/project.json', JSON.stringify(PROJ, null, 2));
    check(PROJ.index_values.water.masks[0].sha256 === a.wm.sha256 && PROJ.raster.source.water_mask.sha256 === a.wm.sha256 && !/sig=/.test(JSON.stringify(PROJ)), 'the project file holds the checksum of the mask, and no token');
    await step(p, 0); await sleep(300);
    await p.click('#stepBody .stac-save [data-pv-savecopy]'); await W(p, '!PV.tiffwrite._UI.busy && (PV.tiffwrite._UI.last || PV.tiffwrite._UI.err)', 300000);
    COPY = await downloaded(/^landsat-c2-l2_.*\.tif$/); fs.writeFileSync(DIR + '/' + COPY, fs.readFileSync(DL + '/' + COPY));   // not copyFileSync: a file copied by Windows has a size of 0 for the browser until something has opened it
    const plain = await E(p, async () => { const R = PV.state.R, w = R.water; R.water = null; const o = await PV.tiffwrite.write(R, {}); R.water = w; return o.bytes; }), size = fs.statSync(DIR + '/' + COPY).size;
    check(size > plain && size - plain < 0.03 * plain + 2000, 'the GeoTIFF copy (' + COPY + ') is ' + (size - plain) + ' bytes larger with the mask inside (' + plain + ' without)');
    PAGE.copies.push({ file: COPY, kind: 'landsat', bands: 6, grid: s1.grid });
    await close(p);

    /* ---------- 2. the copy on its own, and older files ---------- */
    if (part(2)) {
      console.log('2. the GeoTIFF copy');
      p = await open('index.html'); await p.click('#pathCoord'); await sleep(300);
      await useFile(p, DIR + '/' + COPY);
      await E(p, (s) => { PV.state.views = ['rgb', 'ndvi']; PV.state.stretch = s; }, st);
      const c = await E(p, () => ({ v: !!PV.state.R.virtual, nb: PV.state.R.nb, m: PV.state.R.water && PV.state.R.water.masks[0], ovr: PV.state.R.ovr.length })), d = await E(p, DUMP, 'ndvi', ND, NV, null), ch = await E(p, CHIPS, st);
      check(!c.v && c.nb === 6 && c.m && c.m.sha256 === a.wm.sha256 && d.sha === LIVE.ndvi && JSON.stringify(ch) === JSON.stringify(LIVE.chips), 'opened from disk without a project: its mask comes with it, NDVI is the image of the live scene (same checksum), and so are the ' + ch.length + ' chips at three zoom levels (' + c.ovr + ' overview)');
      if (d.sha !== LIVE.ndvi || JSON.stringify(ch) !== JSON.stringify(LIVE.chips)) console.log('         ' + JSON.stringify([c, a.wm.sha256, d.sha === LIVE.ndvi, ch, LIVE.chips]));
      const pk2 = await E(p, PICKS); check(pk2.bad === 0, 'in a file too the mask is read at the pixels of the image (' + pk2.n + ' compared)');
      await E(p, 'PV.state.stretch = null'); await step(p, 5); await stretchReady(p); await sleep(200);
      check(/^pass: Water is black in NDVI \| By the provider's mask \(QA_PIXEL bit 7/.test(await waterLine(p)), 'the checks name the mask as for the scene; the stretch is the same: ' + JSON.stringify(await E(p, 'PV.state.stretch.view.ndvi')) + (JSON.stringify(await E(p, 'PV.state.stretch.view.ndvi')) === JSON.stringify(st.view.ndvi) ? '' : ' NOT ' + JSON.stringify(st.view.ndvi)));
      check(JSON.stringify(await E(p, 'PV.state.stretch.view')) === JSON.stringify(st.view), 'every index stretch of the copy equals that of the live scene');
      await useFile(p, DEMO + '/landsat9_c2l2_lesvos_demo.tif'); await E(p, 'PV.state.views = ["rgb", "ndvi"]'); await step(p, 5); await stretchReady(p); await sleep(200);
      check((await waterLine(p)) === 'pass: No water mask in this file | Only pixels with a band below 0 are black in NDVI.', 'a satellite image saved without a mask (the demo image): "' + (await waterLine(p)) + '"');
      await close(p);
      execFileSync(PY, ['-I', '-W', 'ignore', ROOT + '/tests/water_gdal_check.py', '--strip', DIR + '/' + COPY, DIR + '/stripped.tif'], { stdio: 'inherit' });
    }

    /* ---------- 3. two interpreters of one project ---------- */
    if (part(3)) {
      console.log('3. an interpreter opens the project: the same pixels black, or a clear message');
      const state = (p) => E(p, () => ({ role: PV.state.role, w: !!(PV.state.R && PV.state.R.water), bad: PV.state.R && PV.state.R.waterBad, dis: document.getElementById('startBtn') ? document.getElementById('startBtn').disabled : null, sha: PV.state.R && PV.state.R.contentSha, card: !!document.getElementById('stacLoadGo'), toast: (document.getElementById('toast') || {}).textContent, pri: document.querySelectorAll('#stepBody .btn.pri').length }));
      const ready = async (p, what) => {
        await usePoints(p, PTS); await checked(p); await step(p, 5); await sleep(300);
        await p.$eval('#iid', (e) => { e.value = ''; }); await p.type('#iid', 'water-02'); await sleep(400);
        const s = await state(p), l = await waterLine(p); return Object.assign(s, { line: l, what });
      };
      const loadIt = async (p) => { await p.click('#stacLoadGo'); await W(p, 'PV.state.R && !document.getElementById("stacLProg")', 120000); await sleep(500); };
      p = await interpreter(DIR + '/project.json'); await loadIt(p);
      let d = await E(p, DUMP, 'ndvi', ND, NV, null), s = await ready(p);
      check(s.role === 'interp' && s.w && !s.bad && s.sha === LIVE.sha && d.sha === LIVE.ndvi && s.dis === false && /^pass: Water is black/.test(s.line), 'the scene read again from the catalogue: the same NDVI image, pixel for pixel, and Start is open');
      await close(p);
      p = await interpreter(DIR + '/project.json'); await useFile(p, DIR + '/' + COPY);
      d = await E(p, DUMP, 'ndvi', ND, NV, null); s = await ready(p);
      check(s.w && !s.bad && d.sha === LIVE.ndvi && s.dis === false, 'the GeoTIFF copy of the coordinator: the same NDVI image, and Start is open');
      await close(p);
      /* the quality file cannot be read */
      mock.noMask = true;
      p = await interpreter(DIR + '/project.json'); await loadIt(p);
      s = await state(p);
      check(s.sha === LIVE.sha && !s.w && s.bad === 'missing' && s.card && s.pri === 1 && s.toast === 'The project image is loaded, without the water mask of the project. See the checks.', 'the quality file does not answer: the image loads all the same (same checksum of its pixels), and the card "Load it" stays, the one primary button of the step; the page says "' + s.toast + '"');
      await shot(p, '3_missing_card_1366');
      s = await ready(p);
      check(s.dis === true && s.line === 'fail: The water mask of the project is missing | The project draws water black by the provider\'s mask, and it could not be read now. Press Load it in step 1 to try again.', 'Start waits, and the checks say why: "' + s.line + '"');
      await shot(p, '3_missing_1366');
      mock.noMask = false;
      await step(p, 0); await loadIt(p); await step(p, 5); await sleep(300); d = await E(p, DUMP, 'ndvi', ND, NV, null); await W(p, 'PV.state.check.state === "done" || PV.state.step !== 3', 20000);
      await checked(p); await step(p, 5); await sleep(300); s = await state(p);
      check(s.w && !s.bad && d.sha === LIVE.ndvi && s.dis === false, 'pressed again when the file answers: the mask is there, the same black pixels, Start is open');
      await close(p);
      /* the provider made its mask again */
      mock.changed = true;
      p = await interpreter(DIR + '/project.json'); await loadIt(p); s = await ready(p); mock.changed = false;
      check(s.bad === 'changed' && s.dis === true && s.line === 'fail: Not the water mask of the project | The provider\'s water mask is not the one of the project, so other pixels would be black here. Ask the coordinator for a GeoTIFF copy of the image.', 'a mask with 16 other pixels: "' + s.line + '"');
      await close(p);
      /* a copy that lost its mask in other software */
      if (fs.existsSync(DIR + '/stripped.tif')) {
        p = await interpreter(DIR + '/project.json'); await useFile(p, DIR + '/stripped.tif'); d = await E(p, DUMP, 'ndvi', ND, NV, null); s = await ready(p);
        check(s.w && !s.bad && d.sha === LIVE.ndvi && s.dis === false, 'a copy saved again by GDAL has lost its mask: the page takes it from the catalogue, checks it, and the NDVI image is the same');
        await close(p);
        p = await interpreter(DIR + '/project.json'); mock.offline = true; await useFile(p, DIR + '/stripped.tif'); s = await ready(p); mock.offline = false;
        check(s.bad === 'missing' && s.dis === true && /^fail: The water mask of the project is missing \| The project draws water black by the provider's mask, and this file does not have it\. Press Load it in step 1, or open the copy the coordinator saved\.$/.test(s.line), 'the same copy without a network: "' + s.line + '"');
        await close(p);
      }
      /* a project whose views need no mask is not held back by it */
      const nov = JSON.parse(JSON.stringify(PROJ)); nov.views = ['rgb', 'ndwi']; fs.writeFileSync(DIR + '/project_ndwi.json', JSON.stringify(nov));
      mock.noMask = true; p = await interpreter(DIR + '/project_ndwi.json'); await loadIt(p); s = await ready(p); mock.noMask = false;
      check(s.dis === false && !s.line, 'the same image with NDWI alone: no vegetation index, so a missing mask holds nothing back');
      if (s.dis || s.line) console.log('         ' + JSON.stringify([s, await ledger(p)]));
      await close(p);
      /* a project from before the mask */
      const old = JSON.parse(JSON.stringify(PROJ)); delete old.index_values.water; delete old.raster.source.water_mask; old.index_values.summary = 'from reflectance'; fs.writeFileSync(DIR + '/project_before.json', JSON.stringify(old));
      const o48 = JSON.parse(JSON.stringify(old)); o48.version = '0.4.8'; delete o48.index_values; o48.stretch.view = o48.stretch.index; delete o48.stretch.index; fs.writeFileSync(DIR + '/project_048.json', JSON.stringify(o48));
      for (const [f, what] of [['project_before.json', 'a project of 0.5.0 in the making'], ['project_048.json', 'a project of 0.4.8']]) {
        mock.log = []; p = await interpreter(DIR + '/' + f); await loadIt(p); await stretchReady(p); const e1 = await E(p, DUMP, 'ndvi', ND, NV, null); await useFile(p, DIR + '/' + COPY); await stretchReady(p); const e2 = await E(p, DUMP, 'ndvi', ND, NV, null); s = await ready(p);
        check(s.role === 'interp' && s.sha === LIVE.sha && !s.w && !s.bad && s.dis === false && e1.noValue === e2.noValue && e1.sha === e2.sha && e1.noValue < d.noValue && !mock.log.some((x) => /qa_pixel/.test(x)) && !/fail|warn/.test(s.line),
          what + ', without a mask: opens as before, asks for no quality file, and the scene and a copy that has a mask show the same: ' + e1.noValue + ' pixels below 0 black, not the ' + d.noValue + ' of the project with the mask');
        await close(p);
      }
      /* the coordinator could not read the mask: nobody uses one */
      mock.noMask = true; p = await open('index.html'); await p.click('#pathCoord'); await sleep(300); await useScene(p);
      await E(p, 'PV.state.views = ["rgb", "ndvi"]'); await checked(p); await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(300); await step(p, 5); await stretchReady(p); await sleep(300);
      const l2 = await waterLine(p), d2 = await E(p, DUMP, 'ndvi', ND, NV, null), a2 = await E(p, () => ({ sha: PV.state.R.contentSha, fp: PV.state.R.fingerprint, wm: PV.state.R.source.water_mask }));
      check(a2.sha === a.sha && a2.fp === a.fp && a2.wm.sha256 === null && l2 === 'warn: Water mask not read | Only pixels with a band below 0 are black in NDVI. Load the image again to try once more.', 'no mask when the image is chosen: the same pixels, checksum and fingerprint as with it, and one line: "' + l2 + '"');
      const before = fs.readdirSync(DL).filter((x) => !/json$/.test(x)); fs.readdirSync(DL).filter((x) => /json$/.test(x)).forEach((x) => fs.unlinkSync(DL + '/' + x));
      await p.click('#psave'); let nf = null; for (let t = 0; t < 80 && !nf; t++) { await sleep(250); nf = fs.readdirSync(DL).find((x) => !before.includes(x) && /project.*\.json$/.test(x)); }
      await sleep(400); const pr2 = sent(JSON.parse(fs.readFileSync(DL + '/' + nf, 'utf8'))); fs.writeFileSync(DIR + '/project_nomask.json', JSON.stringify(pr2)); await close(p); mock.noMask = false;
      p = await interpreter(DIR + '/project_nomask.json'); await loadIt(p); const d3 = await E(p, DUMP, 'ndvi', ND, NV, null); s = await ready(p);
      check(pr2.index_values.water.masks.length === 0 && /could not be read/.test(pr2.index_values.summary) && d3.sha === d2.sha && !s.w && s.dis === false, 'its interpreter, for whom the quality file answers, sees what the coordinator saw (' + d3.noValue + ' black pixels): the project decides');
      await close(p);
    }

    /* ---------- 4. Sentinel-2, 10 m bands with a 20 m mask ---------- */
    if (part(4)) {
      console.log('4. Sentinel-2: a 20 m class file under 10 m bands');
      p = await open('index.html'); await p.click('#pathCoord'); await sleep(300);
      const build = (p, o) => E(p, async (it, o) => {
        const src = PV.stac.source(o.src), tr = PV.crs.transformer(PV.crs.fromEpsg(32635), PV.crs.fromEpsg(4326)), a = tr(o.box[0], o.box[1]), b = tr(o.box[2], o.box[3]);
        const sel = src.bands.filter((x) => o.bands.includes(x.name)), d = PV.stac.search ? { f: it, datetime: it.properties.datetime, platform: 'Test', cloud: 1 } : null;
        const blk = await PV.vraster.plan(src, d, sel, [a[0], a[1], b[0], b[1]], { pixel: o.pixel || null }), R = await PV.vraster.build(blk, {});
        await PV._test.openRaster(R); PV.state.stretch = null; await PV._test.computeStretch();
        return { W: R.W, H: R.H, px: R.px, origin: R.origin, wm: R.source.water_mask, masks: R.water ? R.water.masks.length : 0, st: PV.state.stretch.view };
      }, S2, o);
      const o0 = SC.s2.origin;
      /* all four index bands (20 m red edge too), then 10 m bands alone from an odd 10 m corner: the mask pixels are cut in half */
      let r = await build(p, { src: 's2pc', bands: ['Green', 'Red', 'RedEdge1', 'NIR', 'SWIR2'], box: [o0[0] + 25, o0[1] - 2975, o0[0] + 2965, o0[1] - 25] });
      let s = await sceneOf(p, 's2', 'Sentinel-2', ['ndvi', 'ndre', 'gndvi', 'ndwi', 'nbr']); s.stretch = r.st;
      check(r.wm.asset === 'SCL' && r.wm.class === 6 && r.px === 10 && r.masks === 1, 'the mask of ' + r.W + ' x ' + r.H + ' pixels of 10 m: SCL class 6, ' + r.wm.water_pixels + ' water pixels');
      r = await build(p, { src: 's2pc', bands: ['Red', 'NIR'], box: [o0[0] + 213, o0[1] - 2897, o0[0] + 2897, o0[1] - 113] });
      s = await sceneOf(p, 's2', 'Sentinel-2 odd corner', ['ndvi']); s.stretch = { ndvi: r.st.ndvi };
      check(((r.origin[0] - o0[0]) / 10) % 2 === 1, 'a window that starts at pixel ' + (r.origin[0] - o0[0]) / 10 + ', in the middle of a mask pixel');
      r = await build(p, { src: 's2pc', bands: ['Red', 'NIR'], box: [o0[0] + 25, o0[1] - 2975, o0[0] + 2965, o0[1] - 25], pixel: 20 }).catch((e) => ({ err: e.message }));
      check(r.err ? false : r.px === 20 && r.masks === 1 && r.wm.water_pixels > 0, 'the same on a 20 m grid: ' + (r.err || r.wm.water_pixels + ' water pixels'));
      r = await build(p, { src: 's2pc', bands: ['Blue', 'Green', 'Red'], box: [o0[0] + 25, o0[1] - 2975, o0[0] + 2965, o0[1] - 25] });
      check(!r.wm && !r.masks, 'bands no vegetation index can be made from (Blue, Green, Red): no quality file is read');
      /* its copy, for the next part */
      await build(p, { src: 's2pc', bands: ['Green', 'Red', 'NIR'], box: [o0[0] + 25, o0[1] - 2975, o0[0] + 2965, o0[1] - 25] });
      const g4 = await E(p, GRID), b64 = await E(p, async () => { const o = await PV.tiffwrite.write(PV.state.R, {}), u = new Uint8Array(await o.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); });
      S2COPY = 's2_copy.tif'; saveBin(S2COPY, b64); PAGE.copies.push({ file: S2COPY, kind: 's2', bands: 3, grid: g4 });
      await close(p);
    }

    /* ---------- 5. bands of one scene added to a copy of another ---------- */
    if (part(5) && S2COPY) {
      console.log('5. two scenes in one image: a Sentinel-2 copy with Landsat bands added');
      p = await open('index.html'); await p.click('#pathCoord'); await sleep(300);
      await useFile(p, DIR + '/' + S2COPY);
      const c = await E(p, async (it) => {
        const S = PV.state, base = S.R, src = PV.stac.source('landsat'), b = base.bbox, tr = PV.crs.transformer(S.rasterCrs, PV.crs.fromEpsg(4326)), a0 = tr(b[0] - 100, b[1] - 100), a1 = tr(b[2] + 100, b[3] + 100);
        const sel = src.bands.filter((x) => ['Green', 'Red', 'NIR', 'SWIR2'].includes(x.name));
        const sat = await PV.composite.plan(src, { f: it, datetime: it.properties.datetime, platform: 'Landsat 9', cloud: 1 }, sel, [a0[0], a0[1], a1[0], a1[1]], base, S.rasterCrs, {}), R = await PV.composite.build(base, S.rasterCrs, sat, 'nearest', {});
        await PV._test.openRaster(R);
        return { names: R.names, masks: R.water.masks.map((m) => [m.of, m.asset]), of: R.water.of, wm: R.composite.satellite.water_mask };
      }, LS);
      check(JSON.stringify(c.masks) === '[["image","SCL"],["satellite","qa_pixel"]]' && JSON.stringify(c.of) === '[0,0,0,1,1,1,1]' && /^[0-9a-f]{64}$/.test(c.wm.sha256), 'bands ' + c.names.join(', ') + ': the first three follow the mask of the Sentinel-2 copy, the others that of the Landsat scene');
      const O = 'Other', R7 = { s2: ['Green', 'Red', 'NIR', O, O, O, O], landsat: [O, O, O, 'Green', 'Red', 'NIR', 'SWIR2'], mixed: [O, 'Red', O, O, O, 'NIR', O] }, idx = [];
      for (const [k, who, from] of [['ndvi', 's2', ['s2', 's2']], ['ndvi', 'landsat', ['landsat', 'landsat']], ['nbr', 'landsat', ['landsat', 'landsat']], ['ndvi', 'mixed', ['landsat', 's2']]]) {
        const d = await E(p, DUMP, k, ND, NV, R7[who]), f = 'composite_' + who + '_' + k + '.bin'; saveBin(f, d.b64); idx.push({ k, file: f, from });
        check(d.bad === 0, k.toUpperCase() + ' of ' + (who === 'mixed' ? 'Landsat NIR and Sentinel-2 Red (either mask)' : who === 's2' ? 'the Sentinel-2 bands' : 'the Landsat bands') + ': black exactly where it has no value (' + d.black + ' pixels)');
      }
      PAGE.composite = { grid: await E(p, GRID), index: idx };
      /* the project of this image, for an interpreter */
      await E(p, () => { PV.state.views = ['rgb', 'ndvi'].filter((k) => PV.views.available(PV.state.roles).some((v) => v.k === k)); PV.state.stretch = null; });
      const PT2 = DIR + '/points_s2.csv'; fs.writeFileSync(PT2, 'point_id,x,y,crs\n' + Array.from({ length: 6 }, (_, i) => ['S' + i, o0x(i), o0y(i), 'EPSG:32635'].join(',')).join('\n') + '\n');
      function o0x(i) { return SC.s2.origin[0] + 500 + (i % 3) * 800; } function o0y(i) { return SC.s2.origin[1] - 600 - Math.floor(i / 3) * 1300; }
      await usePoints(p, PT2); await checked(p); await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(300); await step(p, 5); await stretchReady(p); await sleep(300);
      const cl = await waterLine(p), dc = await E(p, DUMP, 'ndvi', ND, NV, null), pr = sent(await E(p, () => JSON.parse(JSON.stringify(PV._test.projectObject()))));
      check(pr.index_values.water.masks.length === 2 && /^pass: Water is black in NDVI/.test(cl), 'its project names both masks; the checks: "' + cl + '"');
      fs.writeFileSync(DIR + '/project_two.json', JSON.stringify(pr)); await close(p);
      for (const net of [true, false]) {
        p = await interpreter(DIR + '/project_two.json'); await useFile(p, DIR + '/' + S2COPY); mock.noMask = !net;
        await p.click('#cmpLoadGo'); await W(p, 'PV.state.R && PV.state.R.composite && !document.getElementById("cmpLProg")', 120000); await sleep(500); mock.noMask = false;
        const s = await E(p, () => ({ bad: PV.state.R.waterBad, n: PV.state.R.water ? PV.state.R.water.masks.length : 0, card: !!document.getElementById('cmpLoadGo') })), d = await E(p, DUMP, 'ndvi', ND, NV, null);
        const l = await waterLine(p);
        if (net) check(!s.bad && s.n === 2 && d.sha === dc.sha && !s.card, 'the interpreter loads the bands: both masks as in the project, the same NDVI image');
        else check(s.bad === 'missing' && s.card && /^fail: The water mask of the project is missing/.test(l) && /Press Load the bands in step 1 to try again\.$/.test(l), 'without the quality file of the added scene: "' + l + '", and the button stays');
        await close(p);
      }
    }

    /* ---------- 6. the second look on compare.html ---------- */
    if (part(6)) {
      console.log('6. Resolve disagreements: the second look');
      const rows = LAB.trim().split(/\r?\n/), head = rows[0].split(','), iL = head.indexOf('label'), iI = head.indexOf('interpreter_id'), nm = REC.project.classes.map((c) => c.name);
      fs.writeFileSync(DIR + '/labels_A.csv', LAB); fs.writeFileSync(DIR + '/record_A.json', JSON.stringify(REC));
      fs.writeFileSync(DIR + '/labels_B.csv', [rows[0]].concat(rows.slice(1).map((l) => { const c = l.split(','); c[iI] = 'water-B'; if (c[iL]) c[iL] = nm[(nm.indexOf(c[iL]) + 2) % nm.length]; return c.join(','); })).join('\r\n') + '\r\n');
      fs.writeFileSync(DIR + '/record_B.json', JSON.stringify(Object.assign({}, REC, { interpreter_id: 'water-B' })));
      const c = await open('compare.html');
      await (await c.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(c, 'PV.cmpState.map || PV.cmpState.mapErr');
      await step(c, 1);
      await (await c.$('#lfile')).uploadFile(DIR + '/labels_A.csv', DIR + '/record_A.json', DIR + '/labels_B.csv', DIR + '/record_B.json');
      await W(c, 'PV.cmpState.labels.length === 2 && PV.cmpState.records.length === 2', 30000); await sleep(400);
      await c.click('[data-resolve]'); await W(c, 'document.querySelector("#s-resolve.on")', 10000); await sleep(300);
      mock.noMask = true; await c.click('#rsLoadImg'); await W(c, 'document.querySelector("#rsBody .err")', 120000);
      const m = await E(c, () => ({ t: document.querySelector('#rsBody .err').innerText, btn: !!document.getElementById('rsLoadImg') })); mock.noMask = false;
      check(m.btn && m.t === 'The project draws water black by the provider\'s mask, and it could not be read now. Press Load the project image to try again.', 'without the quality file the second look does not start: "' + m.t + '"');
      await c.click('#rsLoadImg'); await W(c, 'document.querySelectorAll(".rscard img").length >= 3', 120000); await sleep(400);
      const same = await E(c, async (G) => {
        { const T = PV.aiJudge._test; for (const q of T.split().dis) await T.image(q); }
        const J = PV.aiJudge._test.J, out = {}, px = async (s) => { const im = new Image(); im.src = 'data:image/png;base64,' + s; await im.decode(); const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height; const c = cv.getContext('2d'); c.drawImage(im, 0, 0); return c.getImageData(0, 0, im.width, im.height).data; };
        for (const id of Object.keys(G)) { const a = await px(G[id].b64), b = await px(J.imgs[id].b64); let k = 0, mx = 0; for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i] - b[i]); if (v) { k++; mx = Math.max(mx, v); } } out[id] = { k, mx, len: a.length === b.length, idx: J.imgs[id].idx === G[id].idx }; }
        out.prot = PV.aiJudge._test.params().protocol; return out;
      }, GR);
      check(Object.keys(GR).every((id) => same[id].len && same[id].idx && same[id].k <= 60 && same[id].mx <= 1), 'the judge gets the picture and the words of the interpreter at the three points: ' + Object.keys(GR).map((id) => id + ' ' + same[id].k + ' values differ').join(', '));
      check(same.prot === ai.prot, 'and the same protocol');
      await c.click('#rsBack'); await sleep(400);
      await step(c, 2); await W(c, 'PV.cmpState.sample.state === "done"'); await step(c, 3); await c.click('#confirmMap'); await sleep(150); await step(c, 4); await c.click('#dsrs'); await sleep(300);
      await step(c, 5); await W(c, 'PV.cmpState.html', 60000);
      const rr = (/<t[hd][^>]*>Index views<\/t[hd]>\s*<td[^>]*>(.*?)<\/td>/.exec(await E(c, 'PV.cmpState.html')) || [])[1] || '';
      check(/water has no value in NDVI, GNDVI, by the provider(&#39;|')s mask \(QA_PIXEL bit 7\)$/.test(rr), 'the report, row "Index views": "' + rr + '"');
      await close(c);
    }
    fs.writeFileSync(DIR + '/page.json', JSON.stringify(PAGE, null, 1));
  }

  /* ======================= LIVE ======================= */
  if (MODE === 'live' || MODE === 'all') {
    console.log('LIVE: the two demo scenes over the demo area');
    const allow = /^https:\/\/(planetarycomputer\.microsoft\.com\/api\/|[a-z0-9]+\.blob\.core\.windows\.net\/|earth-search\.aws\.element84\.com\/|e84-earth-search-sentinel-data\.s3\.us-west-2\.amazonaws\.com\/)/;
    const bytes = {};
    const p = await open('index.html', { handler: async (req) => { const u = req.url(); if (/^(file|data|blob):/.test(u) || allow.test(u)) return req.continue(); return req.abort('blockedbyclient'); } });
    p.on('response', (r) => { const f = r.url().split('?')[0].split('/').pop(), l = +(r.headers()['content-length'] || 0); if (/\.tif$/i.test(f) && r.status() === 206) bytes[f] = (bytes[f] || 0) + l; });
    await p.click('#pathCoord'); await sleep(300);
    const LV = { scenes: [] };
    for (const [src, day, want] of [['landsat', '2025-09-16', 'LC09_L2SP_181033_20250916_02_T1'], ['s2', '2025-09-20', '']]) {
      let r = null, err = '';
      try {
        r = await E(p, async (id, day, want) => {
          const s = PV.stac.source(id), tr = PV.crs.transformer(PV.crs.fromEpsg(32635), PV.crs.fromEpsg(4326)), a = tr(455070, 4330200), b = tr(463080, 4338210), area = [a[0], a[1], b[0], b[1]];
          const res = await PV.stac.search(s, area, { from: day, to: day, maxCloud: 100 }), it = PV.stac.dedupe(res.items).filter((x) => (want ? x.id === want : x.cover > 0.99))[0];
          if (!it) return { why: 'not found; ' + res.items.map((x) => x.id).join(', ') };
          const sel = s.bands.filter((x) => ['Blue', 'Green', 'Red', 'NIR'].includes(x.name)), est = PV.vraster.estimate(s, it, sel, area, null);
          const blk = await PV.vraster.plan(s, it, sel, area, {}), R = await PV.vraster.build(blk, {});
          await PV._test.openRaster(R); PV.state.stretch = null; await PV._test.computeStretch();
          const d = await R.img.readRasters({ interleave: false }), w = (R.water ? await R.water.read(-1, {}) : [new Uint8Array(0)])[0], sc = PV.views.bandScales(R);
          const enc = (u) => { let t = ''; for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(t); };
          const refl = (nm) => { const b = PV.state.roles.indexOf(nm); return enc(new Uint8Array(Float64Array.from(d[b], (x) => x * sc[b].scale + sc[b].offset).buffer)); };
          return { id: it.id, wm: R.source.water_mask, mask: enc(w), Red: refl('Red'), NIR: refl('NIR'), est: { dl: est.dl, mask: est.mask }, st: PV.state.stretch.view.ndvi, n: R.W * R.H };
        }, src, day, want);
      } catch (e) { err = String(e.message || e).slice(0, 300); }
      if (!r || r.why) { check(false, src + ': ' + (err || (r && r.why))); continue; }
      const d = await E(p, DUMP, 'ndvi', ND, NV, null), files = { mask: 'live_' + src + '_mask.bin', Red: 'live_' + src + '_red.bin', NIR: 'live_' + src + '_nir.bin', ndvi: 'live_' + src + '_ndvi.bin' };
      saveBin(files.mask, r.mask); saveBin(files.Red, r.Red); saveBin(files.NIR, r.NIR); saveBin(files.ndvi, d.b64);
      LV.scenes.push({ name: r.id, grid: await E(p, GRID), mask: r.wm, files });
      const qa = Object.keys(bytes).filter((f) => /qa_pixel|scl/i.test(f)).pop(), sum = Object.values(bytes).reduce((x, y) => x + y, 0);
      check(r.wm && /^[0-9a-f]{64}$/.test(r.wm.sha256 || '') && d.bad === 0, r.id + ': water ' + (100 * r.wm.water_pixels / r.wm.pixels).toFixed(1) + ' % of ' + r.n + ' pixels by ' + r.wm.asset + ' (' + (r.wm.bit != null ? 'bit ' + r.wm.bit : 'class ' + r.wm.class) + '), NDVI black in ' + d.black + '; stretch ' + r.st.map((x) => x.toFixed(3)).join(' to '));
      console.log('         read: ' + (sum / 1e6).toFixed(2) + ' MB, of it ' + (bytes[qa] / 1e6).toFixed(3) + ' MB the quality file; the size line counted ' + (r.est.dl / 1e6).toFixed(1) + ' MB');
      for (const k of Object.keys(bytes)) delete bytes[k];
    }
    fs.writeFileSync(DIR + '/live.json', JSON.stringify(LV, null, 1));
    await close(p);
  }
  async function close(p) { await p.close(); }

  await browser.close();
  if (errs.length) { console.log('\nPAGE ERRORS:'); errs.forEach((e) => console.log('  ' + e)); fails += errs.length; }
  console.log('\n' + (fails ? 'FAILED: ' + fails + ' of ' + n + ' checks' : 'ALL ' + n + ' CHECKS PASSED'));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
