// Point Verification: "Add elevation" for a satellite image of Find imagery (js/elevation.js). AGPL-3.0-or-later
// Usage: node tests/e2e_elevation.js [mock|live|all]      (default mock; needs puppeteer-core, Edge or Chrome, and a Python with GDAL)
//   mock  no network: the catalogues and the files are answered by the test, with files made by
//         tests/elevation_gdal_check.py --make (a scene on the corner of four 1 degree cells)
//         1. Copernicus DEM: the action of step 1, the bands, roles, views and checks, what stays as it was
//         2. the project file: the same image for an interpreter
//         3. GEM-15: surface, bare ground and height above ground, a cell missing, voids; the record and the info buttons
//         4. the GeoTIFF copy, a provider that changed a file, Remove, the messages (outside the coverage, no answer, Cancel)
//         5. a 30 m image reads the overview of a 15 m source
//   live  the real catalogues: a small scene, both sources, from a page on file://, and one file again from an https page
// It writes tests/_shots/elevation/page_mock.json (or page_live.json) and the bands for tests/elevation_gdal_check.py.
// PV_PROFILE: a folder for the browser profile.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const MODE = (process.argv[2] || 'mock').toLowerCase();
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DIR = ROOT + '/tests/_shots/elevation', SRC = DIR + '/src', DL = DIR + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };

/* ---------------- the mock ---------------- */
const ESF = 'https://e84-mock.s3.us-west-2.amazonaws.com/A/', LSF = 'https://landsateuwest.blob.core.windows.net/landsat-c2/mock/', CPF = 'https://elevationeuwest.blob.core.windows.net/copernicus-dem/mock/';
const GEM = 'https://storage.googleapis.com/climate-and-sustainability/gem-15_v1.1.0/';
const poly = (w, s, e, nn) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, nn], [w, nn], [w, s]]] });
const FULL = poly(26.5, 38.5, 27.5, 39.5);
const item = (id, collection, geometry, properties, assets) => ({ type: 'Feature', stac_version: '1.0.0', id, collection, geometry, bbox: [26.5, 38.5, 27.5, 39.5], properties, assets, links: [] });
const S2 = item('S2A_MOCK_20260712_L2A', 'sentinel-2-c1-l2a', FULL, { datetime: '2026-07-12T09:09:46.785Z', platform: 'sentinel-2a', 'eo:cloud_cover': 1, 'proj:epsg': 32635 }, Object.fromEntries(
  ['blue', 'green', 'red', 'rededge1', 'rededge2', 'rededge3', 'nir', 'nir08', 'swir16', 'swir22'].map((a) => [a, { href: ESF + a + '.tif', 'raster:bands': [{ nodata: 0, data_type: 'uint16', spatial_resolution: 10, scale: 0.0001, offset: -0.1 }], 'proj:transform': [10, 0, 493380, 0, -10, 4323420] }])));
const LS = item('LC09_MOCK_20260710', 'landsat-c2-l2', FULL, { datetime: '2026-07-10T08:52:38Z', platform: 'landsat-9', 'eo:cloud_cover': 1, 'proj:epsg': 32635, 'proj:transform': [30, 0, 493380, 0, -30, 4323420] }, Object.fromEntries(
  ['blue', 'green', 'red', 'nir08', 'swir16', 'swir22', 'lwir11'].map((a) => [a, { href: LSF + a + '.TIF', 'raster:bands': [{ nodata: 0, data_type: 'uint16', spatial_resolution: 30, scale: 0.0000275, offset: -0.2 }] }])));
const cop = (id, lon, lat) => item(id, 'cop-dem-glo-30', poly(lon, lat, lon + 1, lat + 1), { datetime: '2021-04-22T00:00:00Z', 'proj:epsg': 4326 }, { data: { href: CPF + id + '.tif', type: 'image/tiff; application=geotiff' } });
const gemItem = (g) => {
  const F = (k, bands) => ({ href: GEM + 'p30_p20/' + g.name + '/' + k + '/zall/mosaic.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized', 'proj:epsg': g.epsg, 'raster:bands': bands.map((b) => ({ name: b, data_type: 'float32', nodata: 'nan', spatial_resolution: 15, unit: 'm' })) });
  return item('gem-15_' + g.name, 'gem-15', poly(g.lon, g.lat, g.lon + 1, g.lat + 1), { datetime: '2025-01-01T00:00:00Z', 'gem:cell_id': g.name, 'proj:epsg': g.epsg }, { dsm: F('dsm', ['dsm', 'dsm_percentile_5', 'dsm_percentile_50', 'dsm_percentile_95', 'dsm_std']), dtm: F('dtm', ['dtm']) });
};
const mock = { log: [], files: new Map(), gem: 'normal', cop: 'normal', delay: 0, changed: false, man: null };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
function fileOf(u) {
  let m;
  if (u.startsWith(ESF) && (m = /\/(\w+)\.tif$/.exec(u))) return 's2_' + m[1] + '.tif';
  if (u.startsWith(LSF) && (m = /\/(\w+)\.TIF$/.exec(u))) return 'ls_' + m[1] + '.tif';
  if (u.startsWith(CPF)) return path.basename(u);
  if ((m = /p30_p20\/(w\d+s\d+)\/(dsm|dtm)\/zall\/mosaic\.tif$/.exec(u))) return 'gem_' + m[1] + '_' + m[2] + '.tif';
  return '';
}
const bytesOf = (f) => { if (!mock.files.has(f)) mock.files.set(f, fs.readFileSync(SRC + '/' + f)); return mock.files.get(f); };
async function handle(req) {
  const url = req.url(), meth = req.method(), u = url.split('?')[0];
  if (/^(file|data|blob):/.test(url)) return req.continue();
  if (meth === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  mock.log.push(meth + ' ' + u);
  const json = (o, status) => req.respond({ status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify(o) });
  if (/\/search$/.test(u)) {
    const c = JSON.parse(req.postData() || '{}').collections[0];
    if (c === 'cop-dem-glo-30' && mock.cop === 'fail') return req.abort('failed');
    return json({ type: 'FeatureCollection', features: c === 'sentinel-2-c1-l2a' ? [S2] : c === 'landsat-c2-l2' ? [LS] : c === 'cop-dem-glo-30' && mock.cop !== 'none' ? mock.man.cop.map((t) => cop(t.id, t.lon, t.lat)) : [], links: [] });
  }
  if (/\/api\/sas\/v1\/token\//.test(u)) return json({ token: 'st=mock&se=later&sig=x', 'msft:expiry': new Date(Date.now() + 45 * 60000).toISOString() });
  if (u.startsWith(GEM + 'stac/')) {
    if (mock.gem === 'fail') return req.abort('failed');
    const g = mock.gem === 'none' ? null : mock.man.gem.find((x) => u.endsWith('/p30_p20/' + x.name + '/' + x.name + '.json'));
    if (g) return json(gemItem(g));
    if (u.endsWith('/p30_p20/catalog.json') && mock.gem !== 'none') return json({ type: 'Catalog', id: 'gem-15_p30_p20', links: mock.man.gem.map((x) => ({ rel: 'item', href: './' + x.name + '/' + x.name + '.json', title: x.name })) });
    return req.respond({ status: 404, headers: CORS, body: 'NoSuchKey' });
  }
  const f = fileOf(u);
  if (f && fs.existsSync(SRC + '/' + f)) {
    if (/blob\.core/.test(u) && !/sig=/.test(url)) return req.respond({ status: 409, headers: CORS, body: '' });
    if (mock.delay) await sleep(mock.delay);
    let b = bytesOf(f);
    if (mock.changed && f === 'gem_w26s39_dtm.tif') b = bytesOf('gem_w26s38_dtm.tif');
    const rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || ''), H = Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length' }, CORS);
    if (!rg) return req.respond({ status: 200, headers: H, body: b });
    const a = +rg[1], z = Math.min(rg[2] ? +rg[2] : b.length - 1, b.length - 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Range': 'bytes ' + a + '-' + z + '/' + b.length }, H), body: b.subarray(a, z + 1) });
  }
  if (/\.(tif|TIF)$/.test(u)) return req.respond({ status: 404, headers: CORS, body: '' });
  return req.abort('blockedbyclient');                      // basemap tiles and anything else: nothing leaves the test
}

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  const opts = { executablePath: EDGE, headless: 'new', args: [], defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600000, timeout: 180000 };
  if (process.env.PV_PROFILE) { opts.userDataDir = path.join(process.env.PV_PROFILE, 'elevation_' + Date.now()); fs.mkdirSync(opts.userDataDir, { recursive: true }); }
  if (MODE !== 'live') { execFileSync(PY, ['-I', '-W', 'ignore', ROOT + '/tests/elevation_gdal_check.py', '--make'], { stdio: 'inherit' }); mock.man = JSON.parse(fs.readFileSync(DIR + '/manifest.json', 'utf8')); }
  const browser = await puppeteer.launch(opts);
  /* the download folder of the whole browser, set before any page opens and again after a page closes */
  const bs = await browser.target().createCDPSession();
  const dlFolder = () => bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
  await dlFolder();
  const errs = [];
  async function open(mocked) {
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push('console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));
    if (mocked) { await p.setRequestInterception(true); p.on('request', (r) => handle(r).catch((e) => console.log('mock error', e.message))); }
    await p.goto('file:///' + ROOT + '/index.html', { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    await p.reload({ timeout: 120000 });                    // the basemap choice "none" is read at start
    return p;
  }
  const close = async (p) => { await p.close({ runBeforeUnload: false }); await dlFolder(); };
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 100 });
  const E = (p, f, ...a) => p.evaluate(f, ...a);
  const step = async (p, i) => { await E(p, (k) => document.querySelector('[data-step="' + k + '"]').click(), i); await sleep(150); };
  const checks = (p) => E(p, () => [...document.querySelectorAll('#checkList .ck')].map((c) => c.className.replace('ck ', '') + ' ' + c.innerText.replace(/\s+/g, ' ').replace(/^. /, '')));
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png' });
  /* a coordinator with points and a scene of Find imagery: true colour and NIR */
  async function scene(mocked, pts, src, dates) {
    const p = await open(mocked);
    await p.click('#pathCoord'); await step(p, 2);
    await (await p.$('#pfile')).uploadFile(pts); await W(p, '!!PV.state.built'); await step(p, 0);
    await E(p, (s, d) => { PV.stacState.src = s; PV.stacState.from = d[0]; PV.stacState.to = d[1]; }, src, dates);
    await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacFind")'); await p.click('#stacFind'); await W(p, '!PV.stacState.busy && PV.stacState.stage === 2');
    await p.click('.scard'); await W(p, '!!document.getElementById("stacTc")'); await p.click('#stacTc');
    await E(p, () => { const U = PV.stacState, i = PV.stac.source(U.src).bands.findIndex((b) => b.name === 'NIR'); document.querySelector('[data-b="' + i + '"]').click(); });
    await p.click('#stacUse'); await W(p, '!PV.stacState.busy && !!PV.state.R', 300000); await sleep(200);
    return p;
  }
  async function addElevation(p, id, t) {
    if (!(await p.$('#elvPanel'))) await p.click('#elvOpen');
    await W(p, '!!document.getElementById("elvPanel")');
    await p.click('input[name=elvSrc][value=' + id + ']'); await p.click('#elvGo'); await W(p, '!PV.elevation._U.busy', t || 300000); await sleep(200);
    return E(p, () => PV.elevation._U.msg);
  }
  const state = (p) => E(p, () => { const S = PV.state, R = S.R; return { names: R.names, roles: S.roles, views: S.views, dtype: R.dtype, nodata: String(R.nodata), sha: R.contentSha, fp: R.fingerprint, name: R.name, el: R.source.elevation || null, source: R.source, W: R.W, H: R.H }; });
  /* every band of the raster as 32 bit floating point, into a file for GDAL */
  async function dump(p, file) {
    const nb = await E(p, 'PV.state.R.nb'), fd = fs.openSync(DIR + '/' + file, 'w');
    for (let b = 0; b < nb; b++) fs.writeSync(fd, Buffer.from(await E(p, async (k) => { const d = await PV.state.R.img.readRasters({ samples: [k], interleave: false }), a = Float32Array.from(d[0]), u = new Uint8Array(a.buffer); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }, b), 'base64'));
    fs.closeSync(fd);
  }
  /* a checksum of the first four bands with NoData as 0, the same before and after elevation is added */
  const mainSum = (p) => E(p, async () => { const d = await PV.state.R.img.readRasters({ samples: [0, 1, 2, 3], interleave: false }), out = []; for (const a of d) out.push(await PV.sha256(Uint16Array.from(a, (v) => (v === v ? v : 0)).buffer)); return out.join(); });
  const PTS = DIR + '/points.csv', D26 = ['2026-06-01', '2026-10-15'];

  if (MODE === 'mock' || MODE === 'all') {
    const out = { cases: [] };
    console.log('1. Copernicus DEM');
    let p = await scene(true, PTS, 's2', D26);
    await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 0);
    const pin = () => E(p, () => ({ inside: PV.state.check.inside.map((q) => q.id), nodata: PV.state.check.nodata.slice().sort() }));
    const A = await state(p), in0 = await pin(), main0 = await mainSum(p);
    check(A.dtype === 'UInt16' && A.names.join() === 'Blue,Green,Red,NIR' && !A.el, 'the image before: ' + A.name + ', ' + A.W + ' x ' + A.H + ', ' + A.dtype);
    check(await E(p, () => { const l = document.getElementById('elvOpen'); return !!l && l.textContent === 'add elevation to this image' && document.querySelectorAll('#s-setup .btn.pri').length === 1; }), 'step 1 offers it in one quiet line, "or add elevation to this image", and Continue stays the only blue button');
    await p.click('#elvOpen'); await sleep(100);
    const panel = await E(p, () => ({ t: document.getElementById('elvPanel').innerText.replace(/\s+/g, ' '), pri: [...document.querySelectorAll('#s-setup .btn.pri')].map((b) => b.textContent), src: [...document.querySelectorAll('input[name=elvSrc]')].map((r) => r.value + (r.checked ? '*' : '')) }));
    check(panel.pri.join() === 'Add elevation' && panel.src.join() === 'cop30*,gem15', 'the panel: two sources, Copernicus first, one blue button');
    check(/Height of the surface, with trees and buildings\./.test(panel.t) && /GEM-15, 15 m, experimental/.test(panel.t) && /It has gaps, and tall buildings and dense forest are less reliable\./.test(panel.t) && !/above ground/.test(panel.t.split('GEM-15')[0]), 'it says what each one is: "' + panel.t.slice(0, 340) + '"');
    await shot(p, '1_panel'); await p.click('#elvClose'); await sleep(100);
    mock.log.length = 0;
    const m1 = await addElevation(p, 'cop30'), B = await state(p), c1 = await checks(p);
    const gone1 = A.views.filter((k) => !B.views.includes(k)), toast1 = await E(p, 'document.getElementById("toast").textContent');
    check(gone1.join() === 'gndvi' && /^Elevation added\. .* It takes the place of GNDVI among the views\.$/.test(toast1), 'the message names the view that made room: "' + toast1 + '"');
    const L1 = mock.log.slice(), files1 = new Set(L1.filter((l) => /\.tif$/.test(l)).map((l) => path.basename(l)));
    check(m1 === '' && B.names.join() === 'Blue,Green,Red,NIR,DSM' && B.roles.join() === 'Blue,Green,Red,NIR,DEM' && B.dtype === 'Float32' && B.nodata === 'NaN', 'one band more, DSM with the role DEM: ' + B.name + ', ' + B.dtype + ', NoData ' + B.nodata + (m1 ? ' ' + m1 : ''));
    check(B.views.includes('dem') && !(await E(p, () => PV.views.available(PV.state.roles).some((v) => v.k === 'ndsm'))), 'an elevation view is ticked, and no height above ground is offered from a surface model alone: ' + B.views.join(', '));
    check(L1.filter((l) => /\/search$/.test(l)).length === 1 && files1.size === 4 && !L1.some((l) => /e84-mock/.test(l)), 'one search, four files, and the image itself is not downloaded again (' + L1.length + ' requests)');
    check(c1.some((t) => t === 'pass Elevation from Copernicus DEM A surface model, 30 m: trees and buildings are part of the height.'), 'the checks name it as a surface model');
    check(c1.some((t) => /^pass Indices: from reflectance/.test(t)), 'the index views still come from reflectance');
    check(!(await p.$('#carried')), 'the page does not take it for another image: nothing is asked about the points');
    check(B.el.items.length === 4 && B.el.image.dtype === 'UInt16' && B.el.image.nodata === 0 && B.el.image_sha256 === A.sha && /EGM2008/.test(B.el.height) && B.el.resampling === 'bilinear' && !!B.el.licence, 'the source record keeps the files, the method, the height reference, the licence and the checksum of the image alone');
    await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    const in1 = await pin();
    check(in0.inside.join() === in1.inside.join() && in0.nodata.join() === in1.nodata.join() && in0.nodata.length > 0, 'the points on valid pixels are the same: ' + in1.inside.length + ', on NoData ' + in1.nodata.length + ' (a height there does not make a pixel of the image valid)');
    check((await mainSum(p)) === main0, 'every pixel of the image is the one that was there');
    const sea = await E(p, async () => { const d = (await PV.state.R.img.readRasters({ samples: [4], interleave: false }))[0]; let z = 0; for (const v of d) if (v === 0) z++; return z; });
    check(sea > 100, 'a height of exactly 0 m stays a height, not NoData: ' + sea + ' pixels');
    await dump(p, 'page_cop.bin'); out.cases.push({ name: 'Copernicus DEM on 10 m', file: 'page_cop.bin', source: B.source });

    console.log('2. the project file');
    await E(p, () => { PV.state.classes = [{ name: 'Tree', key: '1' }, { name: 'Other land', key: '2' }]; return PV._test.computeStretch(); });
    await W(p, 'PV.state.stretchState === "done"');
    const pr0 = await E(p, () => JSON.stringify(PV._test.projectObject()));
    const q = await open(true);
    await E(q, (t) => { PV._test.applyProject(JSON.parse(t)); PV.go('setup'); }, pr0); await sleep(200);
    const card = await E(q, () => document.getElementById('stacLoad').innerText.replace(/\s+/g, ' '));
    check(/4 bands, elevation \(Copernicus DEM\)/.test(card), 'the card of an interpreter names it: "' + card.slice(0, 150) + '"');
    await q.click('#stacLoadGo'); await W(q, '!!PV.state.R', 300000); await sleep(300);
    const C = await state(q), c2 = await checks(q);
    check(C.sha === B.sha && C.fp === B.fp && !c2.some((t) => /^fail Not the project/.test(t)) && !(await q.$('#elvOpen')), 'Load it: the same image with the same heights, and an interpreter is not offered another elevation');
    await close(q);
    /* the last digit of a fitted height may differ in another browser: the pixels as read decide */
    const same = await E(p, async (t) => { const b = JSON.parse(t).raster.source; b.elevation.content_sha256 = 'f'.repeat(64); const R = await PV.vraster.build(b, {}); return R.contentSha; }, pr0);
    check(same === 'f'.repeat(64), 'the same source pixels are the same image, whatever the last digit of a fitted height is');

    console.log('3. GEM-15');
    mock.log.length = 0;
    await step(p, 0);
    const m3 = await addElevation(p, 'gem15'), G = await state(p), c3 = await checks(p), L3 = mock.log.slice();
    check(m3 === '' && G.names.join() === 'Blue,Green,Red,NIR,DSM,DTM,nDSM' && G.roles.join() === 'Blue,Green,Red,NIR,DEM,Other,nDSM' && G.views.includes('ndsm') && G.views.includes('dem'), 'it takes the place of the first one: surface, bare ground and their difference; views ' + G.views.join(', ') + (m3 ? ' ' + m3 : ''));
    const js = L3.filter((l) => /stac\//.test(l)).map((l) => l.replace(/^.*gem-15\//, ''));
    check(js.length === 5 && js.filter((l) => /catalog/.test(l)).length === 1 && !L3.some((l) => /collection\.json|e84-mock/.test(l)), 'the static catalogue is asked for the four cells by name, and once for the list where a cell is missing: ' + js.join(', '));
    check(G.el.items.map((i) => i.crs).sort().join() === 'EPSG:32635,EPSG:32635,EPSG:32636' && G.el.experimental === true && G.el.version === '1.1' && G.el.licence === 'CC BY 4.0' && /Google/.test(G.el.credit), 'three files in two UTM zones; the record says experimental, version 1.1, by Google, CC BY 4.0');
    const line = c3.find((t) => /Elevation from GEM-15/.test(t)) || '';
    check(/^warn Elevation from GEM-15 Experimental, 15 m: surface \(DSM\), bare ground \(DTM\) and their difference, the height above ground \(nDSM\)\. \d\d % of the image has a height\.$/.test(line) && G.el.with_height < 0.9, 'the checks say so, with the share that has a height: "' + line + '"');
    const help = await E(p, () => ({ dem: PV.elevation.helpLine(PV.state.R, 'dem'), ndsm: PV.elevation.helpLine(PV.state.R, 'ndsm') }));
    check(/bare ground give the band DTM the role DEM/.test(help.dem) && /Buildings above about 50 m and dense forest/.test(help.ndsm), 'the info buttons of the two views get one more line: "' + help.ndsm + '"');
    await dump(p, 'page_gem.bin'); const gemCase = { name: 'GEM-15 on 10 m', file: 'page_gem.bin', source: G.source }; out.cases.push(gemCase);
    await step(p, 4); await E(p, () => { document.querySelector('[data-help="view.ndsm"]').click(); }); await sleep(150); await shot(p, '3_views');
    check(await E(p, () => /Here: DSM minus DTM of GEM-15/.test(document.getElementById('pvHelp').innerText)), 'and step 5 shows it'); await p.keyboard.press('Escape');
    await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5); await W(p, 'PV.state.stretchState === "done"');
    await p.type('#iid', 'elev-01'); await W(p, '!document.getElementById("startBtn").disabled'); await p.click('#startBtn');
    await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .chip:not(.ref) .ld")'); await sleep(300);
    const at = await E(p, () => { const S = PV.state, v = S.byId.get(S.order[S.I]).vals; return { line: document.getElementById('vals').innerText.replace(/\s+/g, ' '), ai: PV.aiGrid.valuesText(S.roles, v, (x) => PV.raster.isND(S.R, x), S.R) }; });
    check(/DSM \S+ ?DTM \S+ ?nDSM \S+/.test(at.line) && /, DSM \S+, DTM \S+, nDSM \S+$/.test(at.ai), 'at the point: "' + at.line.slice(-60) + '"; the AI interpreter reads "' + at.ai.slice(-50) + '"');
    await shot(p, '3_labelling');
    const rec = await E(p, () => { const o = JSON.parse(PV._test.recordJson()); return { el: o.project.raster.source.elevation, ex: PV.elevation.text(o.project.raster.source.elevation) }; });
    const proto = await E(p, () => PV.aiInterp.prompt.protocolText(PV._ai.view()));
    check(/Heights: from GEM-15, 15 m pixels, a surface model \(DSM\) and a bare-earth terrain model \(DTM\), of another date than the image\. A grey checker in a height view alone is a gap/.test(proto), 'the AI protocol says what the heights are, and that a gap in them is not a reason for Unclear');
    check(!!rec.el.credit && !!rec.el.about && /^GEM-15: .*version 1\.1 \(experimental\)/.test(rec.ex), 'the record names it: ' + rec.ex.slice(0, 150));
    await E(p, () => PV.go('setup')); await step(p, 0);

    console.log('4. the copy, a changed file, Remove, the messages');
    const cp = await E(p, async () => { const r = await PV.tiffwrite.write(PV.state.R, {}); const u = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return { b: btoa(s), name: r.name, checked: r.checked }; });
    fs.writeFileSync(DIR + '/copy_gem.tif', Buffer.from(cp.b, 'base64')); fs.readFileSync(DIR + '/copy_gem.tif'); await sleep(500);
    gemCase.copy = 'copy_gem.tif';
    check(cp.checked && /_plus_gem-15/.test(cp.name), 'a GeoTIFF copy, read back and equal: ' + cp.name);
    const pr2 = await E(p, () => JSON.stringify(PV._test.projectObject()));
    const q2 = await open(true);
    await E(q2, (t) => { PV._test.applyProject(JSON.parse(t)); PV.go('setup'); }, pr2); await sleep(200);
    await (await q2.$('#rfile')).uploadFile(DIR + '/copy_gem.tif'); await W(q2, '!!PV.state.R || !!PV.state.rasterErr'); await sleep(400);
    const c4 = await checks(q2);
    check(c4.some((t) => /^pass Copy of the project image/.test(t)) && !c4.some((t) => /^fail Not the project/.test(t)), 'the copy stands for the image of the project');
    await close(q2);
    mock.changed = true;
    const ch = await E(p, async (t) => { try { await PV.vraster.build(JSON.parse(t).raster.source, {}); return 'built'; } catch (e) { return e.userMsg || e.message; } }, pr2);
    mock.changed = false;
    check(/^The elevation data differ from the ones the project was set up with/.test(ch), 'a file the provider changed: "' + ch + '"');
    await p.click('#elvOpen'); await sleep(100); await p.click('#elvOff'); await W(p, '!PV.elevation._U.busy'); await sleep(200);
    const D = await state(p);
    check(D.sha === A.sha && D.dtype === 'UInt16' && D.nodata === '0' && D.fp === A.fp && !D.el && D.roles.join() === A.roles.join() && !D.views.includes('dem'), 'Remove elevation: the image of before, pixel for pixel (' + D.dtype + ', NoData ' + D.nodata + ')');
    mock.gem = 'none';
    const e1 = await addElevation(p, 'gem15'), still = await state(p);
    check(e1 === 'GEM-15 has no heights here. It leaves out water, snow, Russia, China, Mongolia, Greenland and Antarctica.' && still.sha === A.sha, 'outside the coverage: "' + e1 + '", and the image stays as it was');
    await shot(p, '4_none');
    mock.gem = 'fail'; const e2 = await addElevation(p, 'gem15');
    check(e2 === 'The elevation catalogue did not answer. Try again in a minute.', 'no answer: "' + e2 + '"');
    mock.gem = 'normal'; mock.cop = 'none'; const e3 = await addElevation(p, 'cop30');
    check(/^The Copernicus DEM has no heights here/.test(e3), 'open sea: "' + e3 + '"');
    mock.cop = 'normal'; mock.delay = 700; await p.click('input[name=elvSrc][value=gem15]'); await p.click('#elvGo'); await sleep(900); await p.click('#elvCancel'); await W(p, '!PV.elevation._U.busy', 30000); const e4 = await E(p, () => PV.elevation._U.msg); mock.delay = 0;
    check(e4 === 'Stopped. Nothing was changed.' && (await state(p)).sha === A.sha, 'Cancel: "' + e4 + '"');
    const m5 = await addElevation(p, 'cop30'); await E(p, () => PV._test.saveSetup());
    const kept = await E(p, () => { const l = PV.session.list('setup')[0]; return !!(l && l.data.pr.raster.source.elevation); });
    check(m5 === '' && kept, 'an unfinished setup keeps it too');
    await close(p);
    /* the coordinator opens his own project file to change it: the elevation can be taken away, or changed, once the files are back */
    const q3 = await open(true);
    await E(q3, (t) => { const pr = JSON.parse(t); PV._test.resumeProject({ key: 'pv1:file', file: true, own: true, role: 'coord', interp: '', points: pr.points.name, raster: pr.raster.name, n: 0, total: 0, project: pr }); }, pr2); await sleep(200);
    await q3.click('#stacLoadGo'); await W(q3, '!!PV.state.R', 300000); await sleep(300);
    const early = !!(await q3.$('#elvOpen'));
    await step(q3, 2); await (await q3.$('#pfile')).uploadFile(PTS); await W(q3, '!!PV.state.built && !!PV.state.resume && PV.state.resume.ready'); await step(q3, 0);
    const late = await E(q3, () => (document.querySelector('#elvPanel, #elvOpen') || { parentElement: { innerText: '' } }).parentElement.innerText.replace(/\s+/g, ' '));
    await q3.click('#elvOpen'); await sleep(100); await q3.click('#elvOff'); await W(q3, '!PV.elevation._U.busy'); await sleep(300);
    const Q = await state(q3), qs = await E(q3, () => ({ card: !!document.getElementById('stacLoad'), pri: [...document.querySelectorAll('#s-setup .btn.pri')].map((b) => b.textContent.trim()), cls: PV.state.classes.length, role: PV.state.role, warn: [...document.querySelectorAll('#checkList .ck')].some((c) => /saved project/i.test(c.innerText)) }));
    check(!early && /elevation: GEM-15 ?change/.test(late) && Q.sha === A.sha && !Q.el && Q.roles.join() === A.roles.join() && qs.cls === 2 && qs.role === 'coord' && !qs.card && !qs.warn && qs.pri.length === 1, 'his own project file, opened to be changed: once its files are back "' + late + '", Remove elevation gives the image of before, and the classes stay (' + JSON.stringify(qs) + ')');
    await close(q3);

    console.log('5. a 30 m image');
    p = await scene(true, PTS, 'landsat', D26);
    const m6 = await addElevation(p, 'gem15'), T = await state(p);
    check(m6 === '' && T.el && T.el.items.every((i) => i.files.dsm.overview === 2 && i.files.dsm.pixel[0] === 30), 'a 30 m grid reads the 1/2 overview of the 15 m files (' + T.name + ')' + (m6 ? ' ' + m6 : ''));
    await dump(p, 'page_ls.bin'); out.cases.push({ name: 'GEM-15 on 30 m', file: 'page_ls.bin', source: T.source });
    check(await E(p, () => { const c = PV.elevation._gemCell, t = (a, b) => c(a, b).group + '/' + c(a, b).name; return t(2, 48) === 'p40_p0/w2s48' && t(-71, -1) === 'm10_m80/wm71sm1' && t(-10, 4) === 'p0_m10/wm10s4'; }), 'the names of the cells as the real catalogue writes them, also south and west of 0');
    await close(p);
    fs.writeFileSync(DIR + '/page_mock.json', JSON.stringify(out));
  }

  if (MODE === 'live' || MODE === 'all') {
    console.log('LIVE');
    fs.writeFileSync(DIR + '/points_live.csv', 'pid,lat,lon\nA1,48.60,2.40\nA2,48.63,2.45\nA3,48.62,2.42\n');
    const p = await scene(false, DIR + '/points_live.csv', 's2', ['2026-06-01', '2026-10-15']), out = { cases: [] };
    for (const [id, nm] of [['cop30', 'Copernicus DEM, live'], ['gem15', 'GEM-15, live']]) {
      const t0 = Date.now(), m = await addElevation(p, id, 400000), X = await state(p);
      check(m === '' && X.el && X.el.id === id && X.el.with_height > 0.5, nm + ' from a page on file://: ' + X.name + ', ' + Math.round(100 * ((X.el || {}).with_height || 0)) + ' % with a height, ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s' + (m ? ' ' + m : ''));
      await dump(p, 'live_' + id + '.bin'); out.cases.push({ name: nm, file: 'live_' + id + '.bin', source: X.source });
    }
    await close(p);
    /* the same from an https origin: the page is served by the test at an https address, everything else is the real network */
    const h = await browser.newPage(); await h.setRequestInterception(true);
    h.on('request', (r) => { if (r.url().startsWith('https://pv-test.example/')) r.respond({ status: 200, contentType: 'text/html', body: '<!doctype html><title>t</title>' }); else r.continue(); });
    await h.goto('https://pv-test.example/');
    const hr = await E(h, async (U) => { const a = await fetch(U + 'stac/gem-15/p40_p0/w2s48/w2s48.json'), j = await a.json(), b = await fetch(j.assets.dtm.href, { headers: { Range: 'bytes=0-15' } }); return { a: a.status, b: b.status, n: (await b.arrayBuffer()).byteLength, cr: b.headers.get('content-range') }; }, GEM).catch((e) => ({ err: e.message }));
    check(hr.a === 200 && hr.b === 206 && hr.n === 16, 'the catalogue and a range of a file read from an https page: ' + JSON.stringify(hr));
    await h.close();
    fs.writeFileSync(DIR + '/page_live.json', JSON.stringify(out));
  }
  check(!errs.length, 'no error in the pages' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log(fails ? '\n' + fails + ' of ' + n + ' checks FAILED' : '\nall ' + n + ' checks passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('test error', e); process.exit(2); });
