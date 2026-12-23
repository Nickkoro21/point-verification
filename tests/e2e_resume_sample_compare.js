// Point Verification: the work of sample.html and compare.html survives a reload. AGPL-3.0-or-later
//   node tests/e2e_resume_sample_compare.js      (needs puppeteer-core and Edge or Chrome; no network, no API cost)
// Both pages keep what the user set in this browser as the user works (js/session.js). After a real reload, or in a new
// tab of the same browser profile, "Continue where you left off" brings it back with one click:
//   1  sample.html, a map file, drawn polygons, classes, design, constraints, seed and points; the file is opened again
//      by hand: another file is refused with a clear message, and the points come back identical
//   2  sample.html with files the browser remembers (file handles kept in IndexedDB): one click, no file chosen; a
//      remembered file that is gone is named, and opened by hand
//   3  sample.html with a ready land cover map: read again from its record (Planetary Computer answered by the test, as in
//      tests/e2e_landcover.js); a provider file that changed is said
//   4  compare.html, by hand: map, labels, records, sampling record, sample points, labels decided in Resolve, the
//      coordinate system set by the user, names, mapping and its confirmation, design, areas, accepted warnings; the
//      report comes back identical
//   5  compare.html with remembered files: one click
//   6  the leave warning, forgetting a saved session, and what the browser holds (no file contents, no key)
//   7  compare.html, a session saved in step 2, before the map class was read at the points: continued, step 4 has the
//      names of the sampling record and the matches of a visit without a reload; while the bar waits for files the
//      "What goes here" box is closed, so the button that opens them comes first
// The handles of part 2 and 5 are real FileSystemFileHandle objects of the private file system of the browser, which
// needs no permission prompt; the prompt of a file on the disk cannot be answered by a test. The browser runs with
// --allow-file-access-from-files, which that file system needs on file://.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/resume_sc';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MAPNAME = 'worldcover_2021_v200_lesvos_demo.tif', MAP = DEMO + '/' + MAPNAME, AOI = DEMO + '/aoi_demo.geojson';
const LABELS = ['synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'].map((f) => DEMO + '/' + f);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '   ok  ' : ' FAIL  ') + what); };
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR + '/other', { recursive: true });
/* a file with the name of the map but other contents (one pixel changed), and a labels file changed the same way */
{ const b = Buffer.from(fs.readFileSync(MAP)); b[b.length - 1] ^= 1; fs.writeFileSync(DIR + '/other/' + MAPNAME, b); }
fs.writeFileSync(DIR + '/other/synthetic_labels_interp-A.csv', fs.readFileSync(LABELS[0], 'utf8').replace(/Tree cover/, 'Cropland'));

/* ---------------- the mocked catalogue of ready land cover maps (the ESA WorldCover part of tests/e2e_landcover.js) ---------------- */
function tiff8({ w, h, data, x0, y0, px, epsg, nodata }) {
  const rps = 16, ns = Math.ceil(h / rps), tags = [];
  const short = (v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeUInt16LE(x, 2 * i)); return b; };
  const long = (v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x, 4 * i)); return b; };
  const dbl = (v) => { const b = Buffer.alloc(8 * v.length); v.forEach((x, i) => b.writeDoubleLE(x, 8 * i)); return b; };
  const geo = [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, epsg];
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
const PXD = 1 / 12000;
const wcClass = (gc, gr) => (gr >= 1500 && gc < 500 ? 0 : [10, 20, 30, 40, 50, 80][(Math.floor(gc / 40) + 3 * Math.floor(gr / 30)) % 6]);
const WC_TILES = { N: { x0: 26.30, y0: 39.10, gr0: 0 }, S: { x0: 26.30, y0: 39.00, gr0: 1200 } };
function wcFile(k, changed) {
  const T = WC_TILES[k], w = 1800, h = 1200, d = new Uint8Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) d[r * w + c] = wcClass(c, T.gr0 + r);
  if (changed && k === 'S') d[100 * w + 600] = d[100 * w + 600] === 10 ? 20 : 10;     // gc 600, gr 1300: "the provider changed the file"
  return tiff8({ w, h, data: d, x0: T.x0, y0: T.y0, px: PXD, epsg: 4326, nodata: 0 });
}
const BLOB = 'https://ai4edataeuwest.blob.core.windows.net/';
const WC_DESC = { 10: 'Tree cover', 20: 'Shrubland', 30: 'Grassland', 40: 'Cropland', 50: 'Built-up area', 60: 'Bare / sparse vegetation', 70: 'Snow and ice', 80: 'Permanent water bodies', 90: 'Herbaceous wetland', 95: 'Mangroves', 100: 'Moss and lichen' };
const WC_COL = { 10: '006400', 20: 'FFBB22', 30: 'FFFF4C', 40: 'F096FF', 50: 'FA0001', 60: 'B4B4B4', 70: 'F0F0F0', 80: '0064C8', 90: '0096A0', 95: '00CF75', 100: 'FAE6A0' };
const wcItem = (k) => {
  const T = WC_TILES[k], id = 'ESA_WorldCover_10m_2021_v200_MOCK' + k;
  return { type: 'Feature', stac_version: '1.0.0', id, collection: 'esa-worldcover', bbox: [T.x0, T.y0 - 0.1, T.x0 + 0.15, T.y0],
    geometry: { type: 'Polygon', coordinates: [[[T.x0, T.y0 - 0.1], [T.x0 + 0.15, T.y0 - 0.1], [T.x0 + 0.15, T.y0], [T.x0, T.y0], [T.x0, T.y0 - 0.1]]] },
    properties: { datetime: null, start_datetime: '2021-01-01T00:00:00.000000Z', end_datetime: '2021-12-31T23:59:59.000000Z', 'proj:epsg': 4326, 'esa_worldcover:product_version': '2.0.0' },
    assets: { map: { href: BLOB + 'esa-worldcover/v200/2021/map/' + id + '_Map.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized', 'proj:shape': [1200, 1800], 'proj:transform': [PXD, 0, T.x0, 0, -PXD, T.y0],
      'raster:bands': [{ nodata: 0, data_type: 'uint8', spatial_resolution: 10 }], 'classification:classes': Object.keys(WC_DESC).map((c) => ({ value: +c, description: WC_DESC[c], 'color-hint': WC_COL[c] })) } }, links: [] };
};
const mock = { changed: false, fail: false, log: [], files: new Map(), tokens: 0 };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const refused = [];
async function handle(req) {
  const url = req.url(), meth = req.method();
  if (/^(file|data|blob|about):/.test(url)) return req.continue();
  if (meth === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  const json = (o, status) => req.respond({ status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify(o) });
  if (url.startsWith('https://planetarycomputer.microsoft.com/api/stac/v1/search')) { mock.log.push('search'); return json({ type: 'FeatureCollection', features: [wcItem('N'), wcItem('S')], links: [] }); }
  if (url.startsWith('https://planetarycomputer.microsoft.com/api/sas/v1/token/')) { mock.tokens++; mock.log.push('token'); return json({ token: 'st=mock&se=later&sig=t' + mock.tokens, 'msft:expiry': new Date(Date.now() + 45 * 60000).toISOString() }); }
  if (/blob\.core\.windows\.net/.test(url)) {
    mock.log.push('file');
    if (mock.fail) return req.respond({ status: 503, headers: CORS, body: 'busy' });
    const m = /ESA_WorldCover_10m_2021_v200_MOCK([NS])_Map\.tif/.exec(url);
    if (!m || !/sig=/.test(url)) return req.respond({ status: 404, headers: CORS, body: 'no such mock file' });
    const key = m[1] + (mock.changed ? 'x' : '');
    if (!mock.files.has(key)) mock.files.set(key, wcFile(m[1], mock.changed));
    const f = mock.files.get(key), rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || '');
    if (!rg) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes' }, CORS), body: f });
    const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : f.length - 1, f.length - 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }, CORS), body: f.subarray(a, b + 1) });
  }
  refused.push(url);
  return req.abort('blockedbyclient');                      // background map tiles and anything else: nothing leaves the test
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 }, protocolTimeout: 600000, timeout: 180000 });
  const errs = [], dialogs = [];
  async function openPage(file) {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => { dialogs.push(d.type()); d.accept().catch(() => {}); });     // "Leave site?": the test answers Leave
    await p.setRequestInterception(true);
    p.on('request', (r) => handle(r).catch((e) => console.log('mock error', e.message)));
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    return p;
  }
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 180000, polling: 100 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(300); };
  const setVal = async (p, sel, v) => { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v)); await sleep(250); };
  const pri = (p) => E(p, '[...document.querySelectorAll(".btn.pri")].filter((b) => b.getClientRects().length && !b.disabled).map((b) => b.textContent.trim())');
  const text = (p, id) => E(p, (i) => { const e = document.getElementById(i); return e ? e.innerText.replace(/\s*\n\s*/g, ' | ') : ''; }, id);
  const toast = (p) => E(p, 'document.getElementById("toast").textContent');
  const leaves = (p) => E(p, '(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()');
  const saved = (p, page) => E(p, (pg) => { const o = JSON.parse(localStorage.getItem('pv1:sess:' + pg) || 'null'); return o ? o.list : []; }, page);
  /* a real reload: the page asks first ("Leave site?"), the test leaves */
  async function reload(p) { await sleep(700); await p.evaluate(() => (window.PV && PV.session ? PV.session.loadHandles('none', '0') : null));   // answers after every write of handles before it (a busy disk)
    const k = dialogs.length; await p.reload({ timeout: 120000 }); await sleep(400); return dialogs.slice(k); }
  /* a file of the test folder written into the private file system of the browser, with the handle the browser gives for it */
  const OPFS = async (p) => E(p, () => {
    window.__put = async (url, name) => {
      const dir = await navigator.storage.getDirectory(), b = await (await fetch(url)).blob(), h = await dir.getFileHandle(name, { create: true }), w = await h.createWritable();
      await w.write(b); await w.close(); return h;
    };
  });

  /* what the sample page holds: everything the user set, and the files of step 6 */
  const smpState = (p) => E(p, () => {
    const S = PV.smpState, D = S.draw;
    return { map: S.map && S.map.name, crs: S.mapCrs && (S.mapCrs.code || S.mapCrs.def), step: S.step,
      aoi: S.aoi && { drawn: !!S.aoi.drawn, name: S.aoi.name, n: S.aoi.nPolys }, polys: S.drawn.polys.map((q) => [q.name, q.note, JSON.stringify(q.ring)]), skipped: PV.guide.skipped('sample').length,
      classes: S.classes.map((c) => [c.code, c.name, c.colour, c.include, c.U, Math.round(c.area)]), design: JSON.stringify(S.design), cons: JSON.stringify(S.cons), seed: S.seed,
      n: D.state === 'done' ? [D.nMain, D.nSpare, D.choice] : null, csv: S.out && S.out.csv, int: S.out && S.out.intCsv, gj: S.out && S.out.geojson, json: S.out && S.out.json, plan: S.out && S.out.html };
  });
  const sameSample = (a, b) => ['map', 'crs', 'step', 'seed', 'design', 'cons', 'csv', 'int', 'gj', 'json', 'plan', 'skipped'].filter((k) => a[k] !== b[k]).concat(['aoi', 'polys', 'classes', 'n'].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])));
  async function draw(p, seed) {
    await step(p, 5); await setVal(p, '#seed', seed);
    await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || PV.smpState.draw.state === "error" || !!document.getElementById("sfew")');
    if (await p.$('#sfew')) await p.click('#sfew');
    await W(p, 'PV._smp.exportReady()'); await sleep(300);
  }

  /* ======================= 1. sample.html: a map file, opened again by hand ======================= */
  console.log('1. sample.html: a map file, drawn polygons, classes, design and points; the file is opened again by hand');
  let p = await openPage('sample.html');
  check(!(await p.$('#sess')) && !(await leaves(p)) && await E(p, 'PV._smp.leaveWhy()') === '', 'a first visit: no card, and leaving the empty page asks nothing');
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, 'PV.smpState.areaState === "done"');
  check(await leaves(p) && await E(p, 'PV._smp.leaveWhy()') === 'work', 'from the moment a map is open, leaving the page asks first (beforeunload)');
  await step(p, 1); await p.click('#adOpen'); await W(p, '!!PV._smp.drawTool()'); await sleep(300);
  await E(p, () => { const b = PV.smpState.map.R.bbox, D = PV.smpState.drawn, x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2, d = (b[2] - b[0]) / 6;
    [['North', 'the wet part', [[x - d, y], [x, y], [x, y + d], [x - d, y + d]]], ['South', '', [[x - d / 2, y - d], [x + d, y - d], [x + d, y - d / 4], [x - d / 2, y - d / 4]]]].forEach((q) => { const ring = PV.aoidraw.normalise(q[2]); D.polys.push({ name: q[0], note: q[1], ring, area: PV.aoidraw.ringArea(ring) }); });
    PV._smp.drawTool().setPolys(D.polys); D.dirty = true; return PV._smp.applyDrawn(); });
  await W(p, '!!PV.smpState.aoi && PV.smpState.areaState === "done"'); await sleep(300);
  await step(p, 2);
  await setVal(p, '[data-name="0"]', 'Forest');
  await setVal(p, '[data-col="1"]', '#123456');
  const lastIx = await E(p, 'PV.smpState.classes.length - 1');
  await p.click('[data-inc="' + lastIx + '"]'); await sleep(250);
  await step(p, 3);
  await setVal(p, '#tse', '0.03'); await setVal(p, '#ntot', '48'); await setVal(p, '#mper', '5');
  await E(p, '(() => { const e = document.querySelector("[data-u]"); e.value = "0.7"; e.dispatchEvent(new Event("change", { bubbles: true })); })()'); await sleep(250);
  await step(p, 4);
  await setVal(p, '#cmin', '20'); await setVal(p, '#cedge', '5'); await setVal(p, '#cpct', '20');
  await draw(p, 777);
  const s1 = await smpState(p);
  check(s1.n && s1.n[0] > 20 && s1.classes[0][1] === 'Forest' && s1.classes[1][2] === '#123456' && s1.classes[lastIx][3] === false && s1.polys.length === 2 && /"alloc":"compromise"/.test(s1.design) && /"nUser":48/.test(s1.design) && /"minDist":20/.test(s1.cons),
    'the work: 2 polygons with names, a class renamed, one recoloured, one left out, n = 48, compromise with at least 5, U 0.7, distance 20 m, edge 5 m, spare 20 %, seed 777: ' + s1.n[0] + ' points and ' + s1.n[1] + ' spare');
  await sleep(700);
  let L = await saved(p, 'sample');
  const raw1 = JSON.stringify(L);
  check(L.length === 1 && L[0].title === MAPNAME && L[0].step === 5 && L[0].data.map.sha256 === sha256(fs.readFileSync(MAP)) && L[0].data.draw.seed === 777 && L[0].data.draw.sha256 === sha256(Buffer.from(s1.csv, 'utf8')) && !/"x":|point_id|P0\d\d/.test(raw1),
    'the browser holds one session: the map by name and SHA-256, the settings, the seed and the checksum of the points (' + raw1.length + ' characters; no point, no file content)');
  let dl = await reload(p);
  check(dl.length === 1 && dl[0] === 'beforeunload', 'a reload asks "Leave site?" first (one beforeunload dialog)');
  let card = await text(p, 'sess');
  check(/^Continue where you left off \| worldcover_2021_v200_lesvos_demo\.tif, step 6 \| .* · \d+ points drawn \| Continue \| Saved in this browser \(1\)/.test(card) && JSON.stringify(await pri(p)) === '["Choose the map"]' && await E(p, '!PV.smpState.map && !document.getElementById("sessList").open'),
    'after the reload: one quiet card "' + card.split(' | ').slice(0, 3).join(' | ') + '", its Continue a plain button (the primary button stays Choose the map), the list closed');
  await p.screenshot({ path: DIR + '/1_sample_card.png' });
  await p.click('#sessGo'); await sleep(500);
  let bar = await text(p, 'sessBar');
  check(/^Continue the saved sample\. Open this file again; everything else is restored\. \| · \| Map \| worldcover_2021_v200_lesvos_demo\.tif \| in step 1 \| Start new instead$/.test(bar) && !(await p.$('#sess')),
    'Continue, without a remembered file: a bar names the file to open again ("' + bar.split(' | ')[0] + '"); the drawn polygons need no file');
  await p.screenshot({ path: DIR + '/1_sample_bar.png' });
  await (await p.$('#mfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, '!!document.getElementById("sessMsg")');
  let msg = await text(p, 'sessMsg');
  check(msg === 'sentinel2_l2a_lesvos_demo.tif is not the map of the saved session. Open worldcover_2021_v200_lesvos_demo.tif.' && await E(p, '!PV.smpState.map && !!PV._smp.SES.resume'), 'another file is refused, nothing opens: "' + msg + '"');
  await (await p.$('#mfile')).uploadFile(DIR + '/other/' + MAPNAME); await W(p, '/other contents/.test((document.getElementById("sessMsg") || {}).textContent || "")');
  msg = await text(p, 'sessMsg');
  check(msg === 'worldcover_2021_v200_lesvos_demo.tif is not the map of the saved session: it has the same name but other contents.' && await E(p, '!PV.smpState.map'), 'a file with the same name but one pixel changed is refused by its checksum: "' + msg + '"');
  await p.screenshot({ path: DIR + '/1_sample_refused.png' });
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, '!PV._smp.SES.resume && PV.smpState.draw.state === "done" && !!PV.smpState.out'); await sleep(400);
  let s1b = await smpState(p), diff = sameSample(s1, s1b);
  check(!diff.length, 'the right file: everything is back as it was, and the points, the record and the plan are identical byte for byte' + (diff.length ? ' | differs: ' + diff.join(', ') : ' (' + s1b.n[0] + ' points, seed ' + s1b.seed + ', step ' + (s1b.step + 1) + ')'));
  check(await toast(p) === 'Everything is restored. The points are the same as before.' && !(await p.$('#sessBar')) && !(await p.$('#sessNote')), 'toast "' + (await toast(p)) + '", the bar is gone');
  await p.screenshot({ path: DIR + '/1_sample_restored.png' });
  await step(p, 3); await setVal(p, '#tse', '0.04'); await sleep(700);
  L = await saved(p, 'sample');
  check(L.length === 1 && L[0].data.design.targetSe === 0.04 && L[0].data.draw === null && L[0].step === 3, 'the session goes on under the same entry: a change after the restore is saved (target 0.04, points not drawn any more)');
  await p.close();
  /* a later visit: a new tab of the same browser profile */
  p = await openPage('sample.html');
  card = await text(p, 'sess');
  check(/^Continue where you left off \| worldcover_2021_v200_lesvos_demo\.tif, step 4 \| .* · no points drawn yet \| Continue/.test(card), 'a new tab of the same profile offers the same session: "' + card.split(' | ').slice(1, 3).join(' | ') + '"');
  /* forget: asked once, in place */
  await E(p, 'document.getElementById("sessList").open = true'); await p.click('[data-sess-del]'); await sleep(200);
  const ask = await E(p, '(document.querySelector("#sessList .sconf") || {}).innerText || ""');
  check(/^Forget this saved session\? Your files stay as they are\./.test(ask) && (await saved(p, 'sample')).length === 1, 'Forget asks once, in place: "' + ask.split('\n')[0] + '"');
  await p.click('#sessList .sconf [data-yes]'); await sleep(300);
  check(!(await p.$('#sess')) && await E(p, 'localStorage.getItem("pv1:sess:sample") === null') && await toast(p) === 'Forgotten.', 'Forget: the card is gone and the browser holds nothing of the session');
  await p.close();

  /* ======================= 2. sample.html: files the browser remembers ======================= */
  console.log('2. sample.html: files the browser remembers (handles): one click');
  p = await openPage('sample.html'); await OPFS(p);
  await E(p, async (m, a) => { const hm = await window.__put('demo/' + m, m), ha = await window.__put('demo/' + a, a); await PV._smp.openMap(await hm.getFile(), { handle: hm }); window.__ha = ha; }, MAPNAME, 'aoi_demo.geojson');
  await W(p, 'PV.smpState.areaState === "done"');
  await E(p, async () => { await PV._smp.openAoi(await window.__ha.getFile(), { handle: window.__ha }); });
  await W(p, '!!PV.smpState.aoi && PV.smpState.areaState === "done"'); await sleep(300);
  await step(p, 3); await setVal(p, '#ntot', '40');
  await draw(p, 2024);
  const s2 = await smpState(p);
  check(s2.aoi && !s2.aoi.drawn && s2.aoi.name === 'aoi_demo.geojson' && s2.n[0] > 10, 'a map and an area of interest file, opened with handles: ' + s2.n[0] + ' points, seed 2024');
  await reload(p);
  check(/worldcover_2021_v200_lesvos_demo\.tif, step 6/.test(await text(p, 'sess')), 'after the reload the card offers the session');
  await p.click('#sessGo');
  await W(p, '!PV._smp.SES.resume && PV.smpState.draw.state === "done" && !!PV.smpState.out'); await sleep(400);
  const s2b = await smpState(p); diff = sameSample(s2, s2b);
  check(!diff.length && await E(p, '!!PV._smp.SES.handles.map && !!PV._smp.SES.handles.aoi'), 'one click on Continue: map and area file come back from their handles, no file is chosen, and the points are identical' + (diff.length ? ' | differs: ' + diff.join(', ') : ''));
  /* a remembered file that is no longer there */
  await reload(p);
  await E(p, async () => { const dir = await navigator.storage.getDirectory(); await dir.removeEntry('aoi_demo.geojson'); });
  await p.click('#sessGo'); await W(p, '!!document.getElementById("sessMsg") && PV.smpState.step === 1');
  bar = await text(p, 'sessBar');
  check(/✓ \| Map \| worldcover_2021_v200_lesvos_demo\.tif \| open \| · \| Area of interest \| aoi_demo\.geojson \| in step 2/.test(bar) && /aoi_demo\.geojson is no longer where it was\. Open it with the button of its step\./.test(bar) && /Open the remembered files/.test(bar),
    'a remembered file that is gone: the map is back, the bar names the area file and says it is no longer where it was, and the page shows step 2');
  await p.screenshot({ path: DIR + '/2_sample_gone.png' });
  await (await p.$('#afile')).uploadFile(DEMO + '/worldcover_demo.gpkg'); await W(p, '/not the area of interest/.test((document.getElementById("sessMsg") || {}).textContent || "")', 60000);
  check(await text(p, 'sessMsg') === 'worldcover_demo.gpkg is not the area of interest of the saved session. Open aoi_demo.geojson.', 'another area file is refused: "' + (await text(p, 'sessMsg')) + '"');
  await (await p.$('#afile')).uploadFile(AOI);
  await W(p, '!PV._smp.SES.resume && PV.smpState.draw.state === "done" && !!PV.smpState.out'); await sleep(400);
  diff = sameSample(s2, await smpState(p));
  check(!diff.length, 'the area file opened by hand: everything is back, the points identical' + (diff.length ? ' | differs: ' + diff.join(', ') : ''));
  await p.close();

  /* ======================= 3. sample.html: a ready land cover map ======================= */
  console.log('3. sample.html: a ready land cover map, read again from its record (mocked catalogue)');
  p = await openPage('sample.html');
  await p.reload({ timeout: 120000 });                       // the basemap choice "none" is read at start
  await p.click('#lcOpen'); await W(p, '!!document.getElementById("lcPanel") && !!PV.lcState.mv'); await sleep(250);
  await E(p, () => { PV.lcState.areaMode = 'draw'; PV.lcState.box = [26.33, 38.98, 26.37, 39.02]; PV.lcpanel._paint(); });
  await p.click('#lcGet'); await W(p, '!PV.lcState.busy && !!PV.smpState.map && PV.smpState.areaState === "done"'); await sleep(300);
  const rm = await E(p, '({ name: PV.smpState.map.name, stem: PV.smpState.map.stem, sha: PV.smpState.map.contentSha, w: PV.smpState.map.R.W, h: PV.smpState.map.R.H, tiles: PV.smpState.map.source.items.length })');
  check(rm.tiles === 2 && rm.w === 480 && rm.h === 480 && /^[0-9a-f]{64}$/.test(rm.sha), 'a ready map: ' + rm.name + ', ' + rm.w + ' × ' + rm.h + ' px from ' + rm.tiles + ' tiles');
  /* "Save a copy as GeoTIFF": a second click within a few seconds saves no second file (the downloads go to the test folder) */
  { const cdp = await p.createCDPSession(); fs.mkdirSync(DIR + '/copy', { recursive: true }); await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: (DIR + '/copy').replace(/\//g, '\\') }); }
  await p.click('[data-pv-savecopy]'); await W(p, '!PV.tiffwrite._UI.busy && !!PV.tiffwrite._UI.last', 120000);
  const cpName = await E(p, 'PV.tiffwrite._UI.last.name');
  const cpToast = await toast(p);
  await sleep(1500); await p.click('[data-pv-savecopy]'); await sleep(1500);
  const again = await toast(p);
  for (let i = 0; i < 300 && !fs.existsSync(DIR + '/copy/' + cpName); i++) await sleep(100);   // after the second click: on a busy disk the file may take longer than the 5 s in which a second click saves nothing
  check(/^Copy saved: /.test(cpToast) && again === 'Already saved: ' + cpName && JSON.stringify(fs.readdirSync(DIR + '/copy').filter((x) => !/crdownload|tmp$/i.test(x))) === JSON.stringify([cpName]),
    'Save a copy as GeoTIFF, pressed again after 1.5 s: one file, toast "' + again + '"');
  await step(p, 1); await p.click('#adOpen'); await W(p, '!!PV._smp.drawTool()'); await sleep(300);
  await E(p, () => { const D = PV.smpState.drawn, ring = PV.aoidraw.normalise([[26.335, 38.985], [26.365, 38.985], [26.365, 39.015], [26.335, 39.015]]); D.polys.push({ name: 'Study area', note: 'drawn in the test', ring, area: PV.aoidraw.ringArea(ring) });
    PV._smp.drawTool().setPolys(D.polys); D.dirty = true; return PV._smp.applyDrawn(); });
  await W(p, '!!PV.smpState.aoi && PV.smpState.areaState === "done"'); await sleep(300);
  await step(p, 2); await p.click('[data-inc="0"]'); await sleep(250);
  await step(p, 3); await setVal(p, '#ntot', '36');
  await draw(p, 4242);
  const s3 = await smpState(p), title3 = await E(p, 'PV._smp.planTitle()');
  check(s3.n[0] > 10 && title3 === rm.stem + '_sampling_plan' && /^esa-worldcover-2021_39\.00N_26\.35E_sampling_plan$/.test(title3), 'points drawn on it (' + s3.n[0] + '); the PDF of its plan is named "' + title3 + '"');
  mock.log.length = 0;
  await reload(p);
  card = await text(p, 'sess');
  check(new RegExp('^Continue where you left off \\| ' + rm.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ', step 6 \\|').test(card), 'after the reload the card names the ready map: "' + card.split(' | ')[1] + '"');
  await p.click('#sessGo');
  await W(p, '!PV._smp.SES.resume && PV.smpState.draw.state === "done" && !!PV.smpState.out'); await sleep(400);
  const s3b = await smpState(p); diff = sameSample(s3, s3b);
  check(!diff.length && mock.log.includes('file') && !mock.log.includes('search') && await E(p, 'PV.smpState.map.contentSha') === rm.sha && !(await p.$('#sessNote')),
    'one click: the map is read again from the tiles its record names (' + mock.log.filter((x) => x === 'file').length + ' requests for the files, no new search), the same pixel checksum, and the points are identical' + (diff.length ? ' | differs: ' + diff.join(', ') : ''));
  /* the catalogue cannot be reached, then the provider changed a file */
  await reload(p);
  mock.fail = true;
  await p.click('#sessGo'); await W(p, '!!document.getElementById("sessRetry")', 240000);
  bar = await text(p, 'sessBar');
  const said = (bar.match(/The map could not be read again[^|]*/) || [''])[0].trim();
  check(said === 'The map could not be read again: A tile of the map could not be read. Try again in a minute.' && /Try again/.test(bar) && await E(p, '!PV.smpState.map'), 'the catalogue does not answer: the bar says so in one piece of advice and offers Try again ("' + said + '")');
  mock.fail = false; mock.changed = true;
  await p.click('#sessRetry');
  await W(p, '!PV._smp.SES.resume && !!PV.smpState.map', 240000); await sleep(400);
  const note3 = await text(p, 'sessNote');
  check(await E(p, 'PV.smpState.map.contentSha') !== rm.sha && /^The map read now differs from the one you had: the provider changed the files\./.test(note3) && /^Restored, but not as it was\./.test(await toast(p)),
    'Try again, and one pixel of a provider file has changed: the page goes on with the new map and says "' + note3.slice(0, 78) + '…"');
  mock.changed = false;
  await p.close();

  /* ======================= 4. compare.html: by hand ======================= */
  console.log('4. compare.html: map, labels, records, sampling record, points, decided labels and every choice; files opened again by hand');
  p = await openPage('compare.html');
  check(!(await p.$('#sess')) && !(await leaves(p)), 'a first visit: no card, and leaving the empty page asks nothing');
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, 'PV._cmp.S.map'); await sleep(300);
  check(await leaves(p), 'from the moment a map is open, leaving the page asks first (beforeunload)');
  await step(p, 1);
  await (await p.$('#lfile')).uploadFile(...LABELS); await W(p, 'PV._cmp.S.labels.length === 2 && PV._cmp.S.records.length === 2 && !!document.querySelector("[data-chg=p2]")'); await sleep(500);
  /* the coordinate system of the points, set by the user */
  await p.click('[data-chg="p2"]'); await p.type('#in-p2', 'EPSG:32635'); await p.click('#ap-p2'); await sleep(400);
  await step(p, 2); await W(p, 'PV._cmp.S.sample.state === "done"');
  await step(p, 4); await p.click('#dstrat'); await W(p, '!!PV._cmp.S.areas', 60000); await sleep(300);
  /* a sampling record and its full points file for these points, written here (as tests/e2e_compare.js does) */
  const st = await E(p, '({ sha: PV.cmpState.map.sha256, size: PV.cmpState.map.size, areas: PV.cmpState.areas.byCode, names: PV.cmpState.codeNames, pts: PV.cmpState.sample.pts.map((q) => ({ id: q.id, x: q.x, y: q.y, code: q.code })), version: PV.VERSION })');
  const codes = Object.keys(st.areas).sort((a, b) => a - b), totA = codes.reduce((a, c) => a + st.areas[c], 0), nIn = {};
  st.pts.forEach((q) => { nIn[q.code] = (nIn[q.code] || 0) + 1; });
  const ptsCsv = 'point_id,x,y,crs,stratum_code,stratum_name,backup,order\r\n' + st.pts.map((q, i) => [q.id, q.x, q.y, 'EPSG:32635', q.code, '"' + (st.names[q.code] || '') + '"', 0, i + 1].join(',')).join('\r\n') + '\r\n';
  fs.writeFileSync(DIR + '/demo_sample.csv', ptsCsv);
  fs.writeFileSync(DIR + '/demo_sampling.json', JSON.stringify({ kind: 'point-verification-sampling', version: 1, app: 'Point Verification', app_version: st.version, created_utc: '2026-12-01T10:00:00.000Z', seed: 4242,
    map: { name: MAPNAME, size: st.size, sha256: st.sha, type: 'raster', crs: { epsg: 4326, text: null, source: 'from the file' }, class_field: null, pixel_size: [0.0000833, 0.0000833] }, aoi: null,
    design: { type: 'stratified-random', allocation: 'equal', n_total: st.pts.length, target_se_oa: 0.03, min_distance_m: 50, edge_buffer_m: 10, backups_per_class: 0 }, area_source: 'pixel count at full resolution',
    strata: codes.map((c) => ({ code: +c, name: st.names[c] || '', area_m2: st.areas[c], share: st.areas[c] / totA, expected_ua: 0.8, n_planned: nIn[c] || 0, n_drawn: nIn[c] || 0, n_backup: 0 })),
    points_file: { name: 'demo_sample.csv', sha256: sha256(Buffer.from(ptsCsv, 'utf8')), rows: st.pts.length }, notes: ['Written by tests/e2e_resume_sample_compare.js.'] }, null, 1));
  const SAMP = [DIR + '/demo_sampling.json', DIR + '/demo_sample.csv'];
  await step(p, 1);
  await (await p.$('#lfile')).uploadFile(...SAMP); await W(p, 'PV.cmpState.sampling && PV.cmpState.samplingPts'); await sleep(400);
  /* two disagreements decided in Resolve, and the decided labels used in the comparison: no file holds them */
  await p.click('[data-resolve]'); await W(p, 'document.querySelector("#s-resolve.on") && document.querySelectorAll(".rscard").length > 1'); await sleep(300);
  await p.type('#rsAdj', 'adj-01'); await sleep(150);
  await E(p, '[...document.querySelectorAll(".rscard")].slice(0, 2).forEach((c) => c.querySelector("[data-dec]").click())'); await sleep(300);
  await p.click('#rsUse'); await W(p, 'PV._cmp.S.labels.length === 3 && !document.querySelector("#s-resolve.on")'); await sleep(400);
  await step(p, 2); await W(p, 'PV._cmp.S.sample.state === "done"');
  /* names and mapping: one name typed, one row chosen by hand, then confirmed */
  await step(p, 3); await sleep(300);
  const c90 = await E(p, 'PV._cmp.S.mapping["90"] === "" || PV._cmp.S.mapping["90"] == null ? "90" : Object.keys(PV._cmp.S.mapping).find((c) => !PV._cmp.S.mapping[c]) || ""');
  if (c90) { await p.select('[data-map="' + c90 + '"]', '@keep'); await sleep(300); }
  await setVal(p, '[data-nm="80"]', 'Water');
  const unm = await E(p, 'Object.keys(PV._cmp.S.mapping).filter((c) => !PV._cmp.S.mapping[c])');
  for (const c of unm) { await p.select('[data-map="' + c + '"]', '@keep'); await sleep(250); }
  await p.click('#confirmMap'); await sleep(300);
  /* areas: measured on the map, not taken from the record */
  await step(p, 4); await p.click('#acomp'); await sleep(300);
  await step(p, 5); await W(p, 'PV.cmpState.html', 120000); await sleep(600);
  await p.click('#wack'); await W(p, 'PV.cmpState.html && !PV._cmp.isDraft()', 120000); await sleep(600);
  const strip = (t) => t.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z/g, 'T').replace(/\d\d:\d\d UTC/g, 'T');
  const cmpState = (pg) => E(pg, () => {
    const S = PV.cmpState, A = PV.aiJudge.reportData();
    return { map: S.map && S.map.name, step: S.step, labels: S.labels.map((x) => x.interp + ':' + x.name + ':' + x.sha256.slice(0, 8) + ':' + (x.record ? x.record.name : '-')), records: S.records.map((r) => r.name),
      sampling: S.sampling && S.sampling.name, points: S.samplingPts && S.samplingPts.name, crs: S.pointsCrs && S.pointsCrs.code + ' ' + S.pointsCrs.source, swap: S.swap,
      names: JSON.stringify(S.codeNames), nameSrc: JSON.stringify(S.nameSrc), mapping: JSON.stringify(S.mapping), how: JSON.stringify(S.mapHow), confirmed: S.mappingConfirmed,
      design: S.design + '/' + S.designFrom + '/' + S.areaSource + '/' + !!S.areas, draft: PV._cmp.isDraft(), warns: PV._cmp.checks().filter((c) => c.st === 'warn').length,
      decided: A ? A.decided + ' of ' + A.n + ' by ' + A.adjudicator + ', used ' + A.used : '', tables: PV.report.tablesCsv(S.model), html: S.html };
  });
  const c4 = await cmpState(p);
  check(c4.labels.length === 3 && /^decided-adj-01:/.test(c4.labels[2]) && c4.sampling === 'demo_sampling.json' && c4.points === 'demo_sample.csv' && /set by you/.test(c4.crs) && /"80":"Water"/.test(c4.names) && /@keep/.test(c4.mapping) && c4.confirmed &&
    c4.design === 'strat/record/computed/true' && !c4.draft && c4.warns > 0 && /^2 of \d+ by adj-01, used true$/.test(c4.decided),
    'the work: 3 interpreters (one decided in Resolve), sampling record and points, the system set by the user, a name typed, a class kept apart, mapping confirmed, areas measured, ' + c4.warns + ' warnings accepted; ' + c4.decided);
  await sleep(700);
  L = await saved(p, 'compare');
  const raw4 = JSON.stringify(L), made = L[0].data.files.filter((x) => x.text != null);
  check(L.length === 1 && L[0].title === MAPNAME && L[0].step === 5 && L[0].data.files.length === 7 && made.length === 1 && /decided-adj-01_labels\.csv$/.test(made[0].name) && !/Synthetic interpreter|synthetic":/.test(raw4.replace(made[0].text, '')),
    'the browser holds one session: 7 files by name and SHA-256, and only the text of the labels made here (' + raw4.length + ' characters)');
  dl = await reload(p);
  check(dl.length === 1 && dl[0] === 'beforeunload', 'a reload asks "Leave site?" first');
  card = await text(p, 'sess');
  check(/^Continue where you left off \| worldcover_2021_v200_lesvos_demo\.tif, step 6 \| .* · 2 interpreters \| Continue \| Saved in this browser \(1\)/.test(card) && JSON.stringify(await pri(p)) === '["Choose the map"]', 'the card: "' + card.split(' | ').slice(1, 3).join(' | ') + '", Continue a plain button');
  await p.click('#sessGo'); await sleep(500);
  bar = await text(p, 'sessBar');
  check(/^Continue the saved comparison\. Open these files again; everything else is restored\. \| · \| Map \| worldcover_2021_v200_lesvos_demo\.tif \| in step 1 \| · \| Labels \| synthetic_labels_interp-A\.csv \| in step 2/.test(bar) && /✓ \| Labels \| [^|]*decided-adj-01_labels\.csv \| made here, kept in this browser/.test(bar) && /Sampling record \| demo_sampling\.json/.test(bar) && /Sample points \| demo_sample\.csv/.test(bar) && /Project record \| synthetic_record_interp-B\.json/.test(bar),
    'Continue: the bar names the map and the 6 files to open again; the decided labels are already there (kept in the browser)');
  await p.screenshot({ path: DIR + '/4_compare_bar.png' });
  await (await p.$('#mfile')).uploadFile(DIR + '/other/' + MAPNAME); await W(p, '!!document.getElementById("sessMsg")');
  msg = await text(p, 'sessMsg');
  check(msg === 'worldcover_2021_v200_lesvos_demo.tif is not the map of the saved session: it has the same name but other contents.' && await E(p, '!PV._cmp.S.map'), 'a map with the same name and other contents is refused: "' + msg + '"');
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, '!!PV._cmp.S.map'); await sleep(300);
  await step(p, 1);
  await (await p.$('#lfile')).uploadFile(DIR + '/other/synthetic_labels_interp-A.csv', LABELS[1], LABELS[2], AOI); await W(p, '!!document.getElementById("sessMsg")'); await sleep(400);
  msg = await text(p, 'sessMsg'); bar = await text(p, 'sessBar');
  check(msg === 'synthetic_labels_interp-A.csv has the same name as a file of the saved session but other contents. aoi_demo.geojson is not a file of the saved session.' && /· \| Labels \| synthetic_labels_interp-A\.csv/.test(bar) && /✓ \| Labels \| synthetic_labels_interp-B\.csv \| open/.test(bar) && await E(p, 'PV._cmp.S.labels.length === 0'),
    'step 2: a changed labels file and a file that does not belong are refused, the right ones are ticked: "' + msg + '"');
  await p.screenshot({ path: DIR + '/4_compare_refused.png' });
  await (await p.$('#lfile')).uploadFile(LABELS[3], SAMP[1], SAMP[0], LABELS[0]);
  await W(p, '!PV._cmp.SES.resume'); await W(p, 'PV.cmpState.step === 5 && !!PV.cmpState.html', 120000); await sleep(800);
  const c4b = await cmpState(p);
  const keys = ['map', 'step', 'sampling', 'points', 'crs', 'swap', 'names', 'nameSrc', 'mapping', 'how', 'confirmed', 'design', 'draft', 'warns', 'decided'];
  diff = keys.filter((k) => c4[k] !== c4b[k]).concat(['labels', 'records'].filter((k) => JSON.stringify(c4[k]) !== JSON.stringify(c4b[k])));
  check(!diff.length, 'all files open (in another order than before): every choice is back, the interpreters in the same order, the mapping confirmed, the warnings still accepted, the decisions of Resolve there' + (diff.length ? ' | differs: ' + diff.map((k) => k + ' ' + JSON.stringify(c4[k]) + ' / ' + JSON.stringify(c4b[k])).join('; ').slice(0, 500) : ''));
  const ta = c4.tables.split(/\r?\n/), tb = c4b.tables.split(/\r?\n/), td = ta.filter((l, i) => l !== tb[i]);
  check(ta.length === tb.length && td.length === 1 && /^meta,,report,generated_utc,/.test(td[0]), 'the tables of the report are identical in all ' + ta.length + ' rows but the moment it was made' + (td.length > 1 ? ' | ' + td.slice(0, 3).join(' // ') : ''));
  check(strip(c4.html) === strip(c4b.html), 'and so is the whole report (' + c4b.html.length + ' characters, the time of the day aside)');
  check(await toast(p) === 'Everything is restored.' && !(await p.$('#sessBar')), 'toast "' + (await toast(p)) + '", the bar is gone');
  await p.screenshot({ path: DIR + '/4_compare_restored.png' });
  await p.close();

  /* ======================= 5. compare.html: files the browser remembers ======================= */
  console.log('5. compare.html: files the browser remembers (handles): one click');
  p = await openPage('compare.html'); await OPFS(p);
  check(/worldcover_2021_v200_lesvos_demo\.tif, step 6/.test(await text(p, 'sess')), 'a new tab of the same profile offers the session of part 4');
  await E(p, async (m, names) => {
    const hm = await window.__put('demo/' + m, m); await PV._cmp.openMap(await hm.getFile(), { handle: hm });
    const got = []; for (const nm of names) { const h = await window.__put('demo/' + nm, nm); got.push({ file: await h.getFile(), handle: h }); }
    await PV._cmp.addLabelFiles(got);
  }, MAPNAME, LABELS.map((f) => path.basename(f)));
  await W(p, 'PV._cmp.S.labels.length === 2 && !!PV._cmp.S.map'); await sleep(400);
  await step(p, 2); await W(p, 'PV._cmp.S.sample.state === "done"');
  await step(p, 3); await sleep(300);
  for (const c of await E(p, 'Object.keys(PV._cmp.S.mapping).filter((c) => !PV._cmp.S.mapping[c])')) { await p.select('[data-map="' + c + '"]', '@exclude'); await sleep(250); }
  await p.click('#confirmMap'); await sleep(300);
  await step(p, 4); await p.click('#dsrs'); await sleep(300);
  await step(p, 5); await W(p, 'PV.cmpState.html', 120000); await sleep(600);
  const c5 = await cmpState(p);
  await sleep(700);
  L = await saved(p, 'compare');
  check(L.length === 2 && L[0].data.files.length === 4 && L[0].data.design === 'srs' && L[1].data.files.length === 7, 'a second comparison in the same browser: two sessions are kept, the newest first');
  await reload(p);
  card = await text(p, 'sess');
  check(/Saved in this browser \(2\)/.test(card) && /· 2 interpreters \| Continue/.test(card), 'the card offers the newest, the list holds both');
  await p.click('#sessGo');
  await W(p, '!PV._cmp.SES.resume'); await W(p, 'PV.cmpState.step === 5 && !!PV.cmpState.html', 120000); await sleep(800);
  const c5b = await cmpState(p);
  diff = keys.filter((k) => c5[k] !== c5b[k]).concat(['labels', 'records'].filter((k) => JSON.stringify(c5[k]) !== JSON.stringify(c5b[k])));
  check(!diff.length && strip(c5.html) === strip(c5b.html) && c5b.draft === true && c5b.design === 'srs/user/computed/false' && await E(p, '!!PV._cmp.SES.handles.map && Object.keys(PV._cmp.SES.handles.files).length === 4'),
    'one click on Continue: the map and the 4 files come back from their handles, no file is chosen; the report is identical, still a draft (its warnings were not accepted)' + (diff.length ? ' | differs: ' + diff.join(', ') : ''));

  /* ======================= 6. forgetting, and what the browser holds ======================= */
  console.log('6. forgetting, and what the browser holds');
  const held = await E(p, () => { const all = Object.keys(localStorage).filter((k) => /^pv1:sess:/.test(k)).map((k) => localStorage.getItem(k)).join(''); return { keys: Object.keys(localStorage).filter((k) => /^pv1:sess:/.test(k)), key: /sk-ant|api[_-]?key|authorization/i.test(all), n: all.length }; });
  check(JSON.stringify(held.keys.sort()) === '["pv1:sess:compare","pv1:sess:sample"]' && !held.key, 'the sessions live under pv1:sess:compare and pv1:sess:sample in this browser (' + held.n + ' characters), and hold no API key');
  await reload(p);
  await E(p, 'document.getElementById("sessList").open = true'); await sleep(100);
  await p.click('#sessDelAll'); await sleep(200);
  check(/^Forget all 2 saved sessions of this page\? Your files stay as they are\./.test(await E(p, '(document.querySelector("#sessList .sconf") || {}).innerText || ""')), 'Forget all asks once: "Forget all 2 saved sessions of this page? Your files stay as they are."');
  await p.click('#sessList .sconf [data-no]'); await sleep(200);
  check((await saved(p, 'compare')).length === 2 && !(await p.$('#sessList .sconf')), 'Keep: nothing is forgotten');
  await p.click('#sessDelAll'); await sleep(200); await p.click('#sessList .sconf [data-yes]'); await sleep(400);
  const gone = await E(p, async () => {
    const left = await new Promise((res) => { const o = indexedDB.open('pv1-sess', 1); o.onupgradeneeded = () => o.result.createObjectStore('handles'); o.onerror = () => res(-1); o.onsuccess = () => { const q = o.result.transaction('handles', 'readonly').objectStore('handles').getAllKeys(); q.onsuccess = () => { o.result.close(); res(q.result.filter((k) => /^compare:/.test(k)).length + '/' + q.result.filter((k) => /^sample:/.test(k)).length); }; q.onerror = () => res(-1); }; });
    return { ls: localStorage.getItem('pv1:sess:compare'), card: !!document.getElementById('sess'), handles: left };
  });
  check(gone.ls === null && !gone.card && /^0\/[1-9]/.test(gone.handles) && await E(p, 'localStorage.getItem("pv1:sess:sample") !== null'), 'Forget all: the card is gone, and the browser holds neither the sessions of this page nor a handle of their files; the sessions of sample.html stay (handles ' + gone.handles + ')');
  await p.close();

  /* ======================= 7. compare.html: a session saved before the map class was read at the points ======================= */
  console.log('7. compare.html: a session saved in step 2 comes back with the names and matches the page makes by itself');
  /* a sampling record that names its strata: step 4 takes these names and matches by them */
  const rec6 = JSON.parse(fs.readFileSync(DIR + '/demo_sampling.json', 'utf8'));
  rec6.strata.forEach((t) => { t.name = 'Stratum ' + t.code; });
  fs.writeFileSync(DIR + '/named_sampling.json', JSON.stringify(rec6, null, 1));
  const six = async () => {
    const q = await openPage('compare.html');
    await (await q.$('#mfile')).uploadFile(MAP); await W(q, 'PV._cmp.S.map'); await sleep(300);
    await step(q, 1);
    await (await q.$('#lfile')).uploadFile(...LABELS, DIR + '/named_sampling.json', DIR + '/demo_sample.csv'); await W(q, 'PV._cmp.S.labels.length === 2 && !!PV.cmpState.sampling && !!PV.cmpState.samplingPts'); await sleep(600);
    return q;
  };
  const at4 = async (q) => { await step(q, 2); await W(q, 'PV._cmp.S.sample.state === "done"'); await step(q, 3); await sleep(300); return E(q, 'JSON.stringify({ names: PV.cmpState.codeNames, src: PV.cmpState.nameSrc, from: PV.cmpState.namesFrom, mapping: PV.cmpState.mapping, how: PV.cmpState.mapHow, button: !!document.getElementById("recnames") })'); };
  p = await six();
  const ref6 = await at4(p);
  check(/"Stratum \d+"/.test(ref6) && /"record"/.test(ref6), 'without a reload, step 4 takes the names of the sampling record');
  await p.close();
  p = await six();
  await reload(p);
  await p.click('#sessGo'); await sleep(500);
  const shut6 = await E(p, '({ shut: document.querySelector("#stepBody .gbox").classList.contains("shut"), kept: localStorage.getItem("pv1:guide:compare:collapsed") })');
  check(shut6.shut && shut6.kept === null, 'while the bar waits for files the "What goes here" box is drawn closed, so the button that opens them comes first; the choice of the user is not changed');
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, '!!PV._cmp.S.map'); await sleep(300);
  /* a selection that takes a project file of the labelling page along, as a selection over a folder does: left out without an error, as in step 2 */
  fs.writeFileSync(DIR + '/some_project.json', JSON.stringify({ kind: 'point-verification-project', app: 'Point Verification', version: '0.4.4', raster: { name: 'x.tif' }, points: { name: 'x.csv' } }));
  await (await p.$('#lfile')).uploadFile(LABELS[0], DIR + '/some_project.json', LABELS[2]); await sleep(1500);
  bar = await text(p, 'sessBar');
  check(!(await p.$('#sessMsg')) && (bar.match(/✓/g) || []).length === 3 && await E(p, '!!PV._cmp.SES.resume'), 'while the session comes back, a project file in a selection is left out without a red message; the two files of the selection and the map are ticked');
  await (await p.$('#lfile')).uploadFile(LABELS[1], LABELS[3], DIR + '/named_sampling.json', DIR + '/demo_sample.csv'); await W(p, '!PV._cmp.SES.resume', 90000); await sleep(600);
  check(await E(p, '!document.querySelector("#stepBody .gbox").classList.contains("shut")'), 'with everything restored the box is open again');
  const got6 = await at4(p);
  check(got6 === ref6, 'a session saved in step 2 (the map class not read yet) and continued: step 4 has the same names and matches as without a reload' + (got6 === ref6 ? '' : ' | ' + got6.slice(0, 300)));
  await p.close();

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  check(refused.every((u) => /arcgisonline|openstreetmap|tile/.test(u)), 'no request leaves the computer except background map tiles, which the test refuses (' + refused.length + ' refused)' + (refused.find((u) => !/arcgisonline|openstreetmap|tile/.test(u)) ? ': ' + refused.find((u) => !/arcgisonline|openstreetmap|tile/.test(u)) : ''));
  await browser.close();
  console.log(fails ? fails + ' of ' + n + ' FAILED' : 'ALL PASSED (' + n + ' checks)');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
