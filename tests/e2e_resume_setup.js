// Point Verification: end-to-end test of the setup of index.html kept in this browser. AGPL-3.0-or-later
//   node tests/e2e_resume_setup.js
// A reload in the middle of the setup used to lose it. The test sets up a project step by step and reloads the page for
// real at every step (the page asks "Leave site?" first): the start page offers "Unfinished setup", Continue setup puts
// every setting back, the files are opened again by hand (another raster, another points file and a file with the same
// name and one byte changed are refused, with a message that names the right file) or from the handles the browser
// remembers (one click, real handles of the private file system of the browser), a remembered file that is gone is
// named; the setup of an interpreter (project file) comes back too; Forget asks first; the leave warning is armed in
// the setup from the moment a raster or points are open, and not on the start page, a fresh setup or after Finish;
// started projects and "Saved in this browser" are as before, Delete all says it forgets the unfinished setups and
// keeps the page preferences; a second tab saves its own copy; an image of Find imagery is read again from its record
// (mocked catalogue and files, as in tests/e2e_tiffwrite.js). Needs no network. Downloads go to tests/_shots/resume_setup/dl.
// PV_PROFILE: a folder for the browser profile (default: a temporary one of puppeteer).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = path.join(__dirname, '_shots', 'resume_setup'), DL = path.join(OUT, 'dl');
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RAS = DEMO + '/sentinel2_l2a_lesvos_demo.tif', RAS2 = DEMO + '/landsat9_c2l2_lesvos_demo.tif', CLS = DEMO + '/classes_demo.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });

/* points without a coordinate system (the page asks for it), a copy with one byte changed under the same name, and the
   points of the mocked Find imagery window (UTM 35N, crs column) */
const demoPts = fs.readFileSync(DEMO + '/points_demo_utm.csv', 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
const PTS = path.join(OUT, 'setup_points.csv');
fs.writeFileSync(PTS, 'point_id,x,y\n' + demoPts.slice(0, 40).map((r) => [r[0], r[1], r[2]].join(',')).join('\n') + '\n');
fs.mkdirSync(path.join(OUT, 'changed'), { recursive: true });
const PTS_CHANGED = path.join(OUT, 'changed', 'setup_points.csv');
fs.writeFileSync(PTS_CHANGED, fs.readFileSync(PTS, 'utf8').replace(/\n(\w+),(\d)/, (m, a, d) => '\n' + a + ',' + ((+d + 1) % 10)));
const PTS_MOCK = path.join(OUT, 'points_mock.csv');
fs.writeFileSync(PTS_MOCK, 'point_id,x,y,crs\n' + demoPts.filter((r) => +r[1] >= 457500 && +r[1] <= 461500 && +r[2] >= 4332000 && +r[2] <= 4336500).map((r) => [r[0], r[1], r[2], 'EPSG:32635'].join(',')).join('\n') + '\n');

/* ---------------- the mocked catalogue: a tiny GeoTIFF writer and Earth Search answered by the test (as tests/e2e_tiffwrite.js) ---------------- */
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
const F10 = { x0: 453960, y0: 4340040, w: 1400, h: 1400 }, F20 = { x0: 453960, y0: 4340040, w: 700, h: 700 };
const S2B = [['blue', 10, 1000], ['green', 10, 1100], ['red', 10, 1200], ['nir', 10, 1300], ['rededge1', 20, 2000], ['rededge2', 20, 2100], ['rededge3', 20, 2200], ['nir08', 20, 2300], ['swir16', 20, 2400], ['swir22', 20, 2500]];
const files = new Map();
function s2file(asset) {
  if (files.has(asset)) return files.get(asset);
  const [, px, base] = S2B.find((b) => b[0] === asset), G = px === 10 ? F10 : F20, d = new Uint16Array(G.w * G.h);
  for (let r = 0; r < G.h; r++) for (let c = 0; c < G.w; c++) d[r * G.w + c] = (px === 10 ? base + c + 2 * r : base + 2 * c + 3 * r) % 65536;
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
let catalogueAsked = 0;
async function handle(req) {
  const url = req.url(), meth = req.method();
  if (/^(file|data|blob):/.test(url)) return req.continue();
  if (meth === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  if (url.startsWith('https://earth-search.aws.element84.com/v1/search')) { catalogueAsked++; return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify({ type: 'FeatureCollection', features: [ITEM], links: [] }) }); }
  if (/thumb\.jpg$/.test(url)) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/png' }, CORS), body: PNG1 });
  const m = url.startsWith(ES_FILES) && /\/A\/([a-z0-9]+)\.tif$/.exec(url.split('?')[0]);
  if (m) {
    const f = s2file(m[1]), rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || '');
    if (!rg) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes' }, CORS), body: f });
    const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : f.length - 1, f.length - 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }, CORS), body: f.subarray(a, b + 1) });
  }
  return req.abort('blockedbyclient');                      // background map tiles and anything else: nothing leaves the test
}

(async () => {
  const opts = { executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600000, timeout: 180000 };
  if (process.env.PV_PROFILE) { opts.userDataDir = path.join(process.env.PV_PROFILE, 'resume_setup_' + Date.now()); fs.mkdirSync(opts.userDataDir, { recursive: true }); }
  const browser = await puppeteer.launch(opts);
  /* the download folder of the whole browser, set before any page opens and again after a page closes */
  const bs = await browser.target().createCDPSession();
  const dlFolder = () => bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
  await dlFolder();
  const errs = [], dialogs = [];
  async function openPage(file) {
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push('console: ' + m.text()); });
    p.on('dialog', (d) => { dialogs.push(d.type()); d.accept().catch(() => {}); });
    await p.setRequestInterception(true);
    p.on('request', (r) => handle(r).catch((e) => console.log('mock error', e.message)));
    await p.goto('file:///' + ROOT + '/' + (file || 'index.html'), { timeout: 120000 });
    await p.evaluate(() => localStorage.setItem('pv1:basemap', 'none'));
    await sleep(300);
    return p;
  }
  const close = async (p) => { await p.close(); await dlFolder(); };
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 120000, polling: 120 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(300); };
  const shot = (p, name) => p.screenshot({ path: path.join(OUT, name + '.png') });
  const leaves = (p) => E(p, '(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()');
  const setups = (p) => E(p, '(JSON.parse(localStorage.getItem("pv1:sess:setup") || "null") || { list: [] }).list');
  const text = (p, id) => E(p, (i) => (document.getElementById(i) ? document.getElementById(i).innerText.replace(/\s+/g, ' ').trim() : ''), id);
  /* a real reload, after the setup was written (400 ms after the last change): the page asks first, the test leaves */
  async function reload(p) { await sleep(800); await p.evaluate(() => (window.PV && PV.session ? PV.session.loadHandles('none', '0') : null));   // answers after every write of handles before it (a busy disk)
    const k = dialogs.length; await p.reload({ timeout: 120000 }); await sleep(500); return dialogs.slice(k); }
  /* everything the setup holds, and the project file it would save (without the moment it is made) */
  const snap = (p) => E(p, () => {
    const S = PV.state;
    return { role: S.role, step: S.step, raster: S.R && S.R.name, fp: S.R && S.R.fingerprint, points: S.P && S.P.name, sha: S.P && S.P.sha256, rcrs: S.rasterCrs && (S.rasterCrs.code || S.rasterCrs.def), pcrs: S.pointsCrs && (S.pointsCrs.code || S.pointsCrs.def),
      conf: S.crsConfirmed, swap: S.swap, roles: S.roles.join(','), views: S.views.join(','), mags: S.mags.join(','), lo: S.lo, hi: S.hi, classes: JSON.stringify(S.classes), unclear: S.unclear, note: S.note, seed: S.seed, interp: S.interp,
      idField: S.P && S.P.idField, csv: S.P && JSON.stringify(S.P.csv), project: S.R && S.P && S.built ? JSON.stringify(PV._test.projectObject(), (k, v) => (k === 'created' ? undefined : v)) : '' };
  });
  /* the keys that differ; for the project file, the first paths inside it that differ */
  const deep = (x, y, at, out) => { if (out.length > 3) return out; if (x && y && typeof x === 'object' && typeof y === 'object') { new Set(Object.keys(x).concat(Object.keys(y))).forEach((k) => deep(x[k], y[k], at + '.' + k, out)); } else if (JSON.stringify(x) !== JSON.stringify(y)) out.push(at + ' ' + JSON.stringify(x).slice(0, 60) + ' / ' + JSON.stringify(y).slice(0, 60)); return out; };
  const diffOf = (a, b, keys) => (keys || Object.keys(a)).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => (k === 'project' && a[k] && b[k] ? 'project (' + deep(JSON.parse(a[k]), JSON.parse(b[k]), '', []).join('; ') + ')' : k));
  const OPFS = (p) => E(p, () => {
    window.__put = async (url, name) => {
      const dir = await navigator.storage.getDirectory(), b = await (await fetch(url)).blob(), h = await dir.getFileHandle(name, { create: true }), w = await h.createWritable();
      await w.write(b); await w.close(); return h;
    };
  });
  /* "Continue setup" on the start page, then the files the bar asks for, by hand */
  async function cont(p) { await p.click('#setupCard [data-setup-go]'); await W(p, 'document.querySelector("#s-setup.on")'); await sleep(400); }
  async function giveRaster(p, f) { await (await p.$('#rfile')).uploadFile(f); await W(p, 'PV.state.R || (document.getElementById("sessMsg") && /not the raster/.test(document.getElementById("sessMsg").textContent))'); await sleep(300); }
  async function givePoints(p, f) { await (await p.$('#pfile')).uploadFile(f); await W(p, 'PV.state.P || (document.getElementById("sessMsg") && /not the points file/.test(document.getElementById("sessMsg").textContent))'); await sleep(300); }

  /* ---------- 0. a started project, as before (the start page must keep it as it is) ---------- */
  console.log('0. a started project in this browser');
  let p = await openPage();
  check(!(await leaves(p)), 'the start page does not ask before leaving');
  await p.click('#pathCoord'); await sleep(300);
  check(!(await leaves(p)), 'a fresh setup with nothing open does not ask either');
  await (await p.$('#rfile')).uploadFile(RAS2); await W(p, 'PV.state.R');
  check(await leaves(p), 'with a raster open the setup asks before leaving');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_latlon.csv'); await W(p, 'PV.state.built');
  await step(p, 3); await W(p, 'PV.state.check.state === "done"');
  await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(300);
  await step(p, 5); await p.type('#iid', 'interp-01'); await W(p, '!document.getElementById("startBtn").disabled', 60000);
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && PV.state.order.length'); await sleep(1500);
  await p.keyboard.press('2'); await p.keyboard.press('h'); await p.keyboard.press('Enter'); await sleep(500);
  check((await setups(p)).length === 0, 'Start labelling: the setup is a project of the start page now, not an unfinished setup');
  await p.click('#brand'); await sleep(300);
  check(!(await leaves(p)), 'back on the start page: no question when leaving');
  const start0 = await E(p, () => ({ card: document.querySelector('#resume .rcard') && document.querySelector('#resume .rcard').innerText.replace(/\s+/g, ' '), saved: document.querySelector('#savedList summary') && document.querySelector('#savedList summary').innerText, setup: !!document.getElementById('setupCard') }));
  check(/points_demo_latlon\.csv on landsat9_c2l2_lesvos_demo\.tif/.test(start0.card) && /Continue as interp-01/.test(start0.card) && start0.saved === 'Saved in this browser (1)' && !start0.setup, 'the start page: the card of the started project and "Saved in this browser (1)", no unfinished setup');
  /* continuing the started project in a new tab: its bar waits for the two files with "What goes here" closed and the file button in view */
  await close(p);
  p = await openPage();
  await p.click('#resume .rcard [data-resume]'); await W(p, '!!document.getElementById("resumeBar")'); await sleep(300);
  const pb = await E(p, () => { const b = [...document.querySelectorAll('label.btn')].find((l) => /Choose file/.test(l.textContent)), r = b && b.getBoundingClientRect(); return { shut: !!document.querySelector('.gbox.shut'), bottom: r ? Math.round(r.bottom) : -1 }; });
  check(pb.shut && pb.bottom > 0 && pb.bottom <= 768, 'the bar of a started project that is continued: "What goes here" drawn closed, "Choose file" in view at 1366 x 768 (bottom ' + pb.bottom + ' px)');
  check(await leaves(p) === false, 'with nothing open yet, leaving does not ask');
  await shot(p, 'project_bar');
  await close(p);

  /* ---------- 1. reload at every step, the files opened again by hand ---------- */
  console.log('1. a reload at every step of the setup');
  p = await openPage();
  await p.click('#pathCoord'); await sleep(300);
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
  let d = await reload(p);
  check(d.join() === 'beforeunload', 'step 1, a raster open: a real reload asks "Leave site?" first (' + d.join() + ')');
  let card = await text(p, 'setupCard');
  const start1 = await E(p, () => ({ card: document.querySelector('#resume .rcard').innerText.replace(/\s+/g, ' '), saved: document.querySelector('#savedList summary').innerText, order: [...document.getElementById('resume').children].map((e) => e.id || e.className), pri: [...document.querySelectorAll('#resume .btn.pri')].map((b) => b.textContent), plain: document.querySelector('#setupCard [data-setup-go]').className }));
  check(/^Unfinished setup sentinel2_l2a_lesvos_demo\.tif, step 1 .* Continue setup Forget$/.test(card), 'after the reload the start page offers it: "' + card + '"');
  check(start1.card === start0.card && start1.saved === start0.saved && start1.order.join(',') === 'rcard,savedList,setupCard' && start1.pri.join() === 'Continue as interp-01' && start1.plain === 'btn',
    'the card of the started project and "Saved in this browser" are as before; the unfinished setup comes under them, with a plain button (' + start1.order.join(', ') + ')');
  await shot(p, 'start_page');
  await cont(p);
  const bar = await E(p, () => ({ bar: document.getElementById('sessBar') && document.getElementById('sessBar').innerText.replace(/\s+/g, ' '), shut: document.querySelector('.gbox').classList.contains('shut'), btn: (() => { const b = [...document.querySelectorAll('label.btn')].find((l) => /Choose file/.test(l.textContent)); const r = b && b.getBoundingClientRect(); return r ? Math.round(r.bottom) : -1; })(), step: PV.state.step }));
  check(/^Continue your setup\.\s*Open this file again; everything else is restored\..*Raster\s*sentinel2_l2a_lesvos_demo\.tif\s*in step 1/.test(bar.bar) && bar.step === 0, 'Continue setup: the bar names the raster to open again: "' + bar.bar + '"');
  check(bar.shut && bar.btn > 0 && bar.btn <= 768, '"What goes here" is drawn closed while the bar waits, and "Choose file" is in view at 1366 x 768 (bottom ' + bar.btn + ' px)');
  check(await leaves(p), 'while the setup comes back, leaving asks first');
  await shot(p, 'bar_raster');
  await giveRaster(p, RAS2);
  check(/^landsat9_c2l2_lesvos_demo\.tif is not the raster of the saved setup\. Open sentinel2_l2a_lesvos_demo\.tif\.$/.test(await text(p, 'sessMsg')) && await E(p, '!PV.state.R'), 'another raster is refused: "' + (await text(p, 'sessMsg')) + '"');
  await giveRaster(p, RAS);
  await W(p, '!PV.state.resume'); await sleep(300);
  check(await E(p, 'PV.state.step === 0 && PV.state.R.name === "sentinel2_l2a_lesvos_demo.tif" && !document.getElementById("sessBar")') && /Everything is restored/.test(await E(p, 'document.getElementById("toast").textContent')), 'the right raster: the setup is back at step 1, "Everything is restored."');
  /* step 2: a band role changed */
  await step(p, 1);
  await p.select('select.role[data-i="6"]', 'Other'); await sleep(300);
  let s0 = await snap(p);
  await reload(p); await cont(p); await giveRaster(p, RAS); await W(p, '!PV.state.resume'); await sleep(300);
  let s1 = await snap(p);
  check(!diffOf(s0, s1).length && s1.step === 1 && /,Other$/.test(s1.roles), 'step 2, a band role changed: after the reload everything is back (' + s1.roles + ')' + (diffOf(s0, s1).length ? ' | differs: ' + diffOf(s0, s1).join(', ') : ''));
  /* step 3: points without a coordinate system, the system confirmed by the user */
  await step(p, 2); await givePoints(p, PTS);
  check(await E(p, '!!document.getElementById("pcrs") && !PV.state.crsConfirmed'), 'step 3: the points file states no coordinate system, the page asks');
  await p.click('#pconf'); await sleep(300);
  check(await E(p, 'PV.state.crsConfirmed && PV.state.pointsCrs.code === "32635"'), 'the suggested system confirmed by the user (EPSG:32635)');
  s0 = await snap(p);
  await reload(p);
  card = await text(p, 'setupCard');
  check(/setup_points\.csv on sentinel2_l2a_lesvos_demo\.tif, step 3/.test(card), 'the card names both files and the step: "' + card + '"');
  await cont(p);
  check(/Raster\s*sentinel2_l2a_lesvos_demo\.tif\s*in step 1.*Points\s*setup_points\.csv\s*in step 3/.test(await text(p, 'sessBar')), 'the bar names the two files and their steps');
  await giveRaster(p, RAS);
  check(await E(p, 'PV.state.step === 2 && !!PV.state.resume'), 'the raster is open: the page shows step 3 for the points');
  await givePoints(p, DEMO + '/points_demo_latlon.csv');
  check(/^points_demo_latlon\.csv is not the points file of the saved setup\. Open setup_points\.csv\.$/.test(await text(p, 'sessMsg')) && await E(p, '!PV.state.P'), 'another points file is refused: "' + (await text(p, 'sessMsg')) + '"');
  await givePoints(p, PTS_CHANGED);
  check(/^setup_points\.csv is not the points file of the saved setup: it has the same name but other contents\.$/.test(await text(p, 'sessMsg')), 'a file with the same name and one byte changed is refused: "' + (await text(p, 'sessMsg')) + '"');
  await givePoints(p, PTS); await W(p, '!PV.state.resume'); await sleep(300);
  s1 = await snap(p);
  check(!diffOf(s0, s1).length && s1.step === 2 && s1.conf === true && s1.pcrs === '32635', 'the right points file: everything is back, the system confirmed (EPSG:32635)' + (diffOf(s0, s1).length ? ' | differs: ' + diffOf(s0, s1).join(', ') : ''));
  /* step 4: the points on the raster */
  await step(p, 3); await W(p, 'PV.state.check.state === "done"');
  const inside0 = await E(p, 'PV.state.check.inside.length');
  await reload(p); await cont(p); await giveRaster(p, RAS); await givePoints(p, PTS); await W(p, '!PV.state.resume && PV.state.check.state === "done"');
  check(await E(p, 'PV.state.step === 3 && PV.state.check.inside.length === ' + inside0), 'step 4: back at the step, the points checked on the raster again (' + inside0 + ' on valid pixels)');
  /* step 5: classes, Unclear, a note, zoom levels, views */
  await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(300);
  await p.click('#cadd'); await p.keyboard.type('Wetland'); await sleep(200);
  await p.click('#cunc'); await p.click('#cnote'); await sleep(200);
  await p.select('select[data-m="0"]', '8'); await sleep(300);
  await E(p, () => { const c = document.querySelector('[data-v]:not(:checked):not(:disabled)'); if (c) c.click(); }); await sleep(200);
  s0 = await snap(p);
  await reload(p); await cont(p); await giveRaster(p, RAS); await givePoints(p, PTS); await W(p, '!PV.state.resume'); await sleep(300);
  s1 = await snap(p);
  check(!diffOf(s0, s1).length && s1.step === 4 && /Wetland/.test(s1.classes) && s1.unclear === false && s1.note === false && /^8,/.test(s1.mags), 'step 5: classes (with one typed), Unclear and note off, a zoom level and the views are back' + (diffOf(s0, s1).length ? ' | differs: ' + diffOf(s0, s1).join(', ') : ''));
  /* step 6: the interpreter id and a new seed; the project file the setup would save is the same */
  await step(p, 5); await p.type('#iid', 'interp-07'); await p.click('#reseed'); await sleep(300); await W(p, 'PV.state.stretchState === "done"');
  s0 = await snap(p);
  await reload(p); await cont(p); await giveRaster(p, RAS); await givePoints(p, PTS); await W(p, '!PV.state.resume'); await sleep(500);
  s1 = await snap(p);
  check(!diffOf(s0, s1).length && s1.step === 5 && s1.interp === 'interp-07' && s1.project && s1.project === s0.project, 'step 6: the interpreter id, the seed (' + s1.seed + ') and the project file it would save are identical' + (diffOf(s0, s1).length ? ' | differs: ' + diffOf(s0, s1).join(', ') : ''));
  await shot(p, 'restored_step6');
  /* Forget */
  await p.click('#brand'); await sleep(300);
  check(!(await leaves(p)), 'the start page with the setup still open in the tab: no question');
  await p.click('#setupCard [data-setup-del]'); await sleep(200);
  check(/Forget this unfinished setup\? Your files stay as they are\./.test(await text(p, 'setupCard')), 'Forget asks first, in place');
  await p.click('#setupCard .sconf [data-no]'); await sleep(200);
  check((await setups(p)).length === 1 && !(await E(p, '!!document.querySelector("#setupCard .sconf")')), 'Keep keeps it');
  await p.click('#setupCard [data-setup-del]'); await sleep(200); await p.click('#setupCard .sconf [data-yes]'); await sleep(300);
  check((await setups(p)).length === 0 && !(await E(p, '!!document.getElementById("setupCard")')) && /Continue as interp-01/.test(await text(p, 'resume')), 'Forget: the unfinished setup is gone, the started project stays');
  await close(p);

  /* ---------- 2. the files the browser remembers ---------- */
  console.log('2. files the browser remembers (handles): one click');
  p = await openPage(); await OPFS(p);
  await p.click('#pathCoord'); await sleep(300);
  await E(p, async (r, q) => { const hr = await window.__put('demo/' + r, r), hp = await window.__put(q.url, q.name); PV.state.handles.raster = hr; await PV._test.openRaster(await hr.getFile()); PV.state.handles.points = hp; await PV._test.openPoints(await hp.getFile()); },
    'sentinel2_l2a_lesvos_demo.tif', { url: 'tests/_shots/resume_setup/setup_points.csv', name: 'setup_points.csv' });
  await W(p, 'PV.state.R && PV.state.built');
  await step(p, 2); await p.click('#pconf'); await sleep(200);
  await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(300);
  s0 = await snap(p);
  await reload(p);
  await cont(p);
  await W(p, '!PV.state.resume && PV.state.R && PV.state.P', 60000).catch(async () => console.log('  (state: ' + JSON.stringify(await E(p, '({ r: !!PV.state.R, p: !!PV.state.P, resume: PV.state.resume && { msg: PV.state.resume.msg, busy: PV.state.resume.busy, h: !!PV.state.resume.handles, hk: PV.state.resume.handles && Object.keys(PV.state.resume.handles) }, bar: (document.getElementById("sessBar") || {}).innerText })')) + ', idb ' + (await E(p, () => new Promise((res) => { const o = indexedDB.open('pv1-sess', 1); o.onupgradeneeded = () => o.result.createObjectStore('handles'); o.onerror = () => res('error ' + o.error); o.onsuccess = () => { const q = o.result.transaction('handles').objectStore('handles').getAllKeys(); q.onsuccess = () => { o.result.close(); res(q.result.join(',')); }; }; }))) + ', sessions ' + JSON.stringify((await setups(p)).map((e) => e.id)) + ')'));
  await sleep(400);
  s1 = await snap(p);
  check(!diffOf(s0, s1).length && s1.step === 4, 'one click on Continue setup: raster and points come back from their handles, no file is chosen, everything is back' + (diffOf(s0, s1).length ? ' | differs: ' + diffOf(s0, s1).join(', ') : ''));
  await E(p, async () => { const dir = await navigator.storage.getDirectory(); await dir.removeEntry('setup_points.csv'); });
  await reload(p); await cont(p);
  await W(p, '!!PV.state.R && /no longer where it was/.test((document.getElementById("sessMsg") || {}).textContent || "")', 30000).catch(() => {});
  const gone = await text(p, 'sessMsg');
  check(/^setup_points\.csv is no longer where it was\. Open it with the button of its step\.$/.test(gone) && await E(p, '!!PV.state.R && !PV.state.P && PV.state.step === 2'), 'a remembered file that is gone: the raster comes back, the bar says so for the points ("' + gone + '") and shows their step');
  await givePoints(p, PTS); await W(p, '!PV.state.resume'); await sleep(300);
  check(!diffOf(s0, await snap(p)).length, 'opened by hand, everything is back');
  /* a second tab continues the same setup: it is told, and saves its own copy */
  const p2 = await openPage();
  await cont(p2); await W(p2, '!!PV.state.R', 60000);       // the raster from its handle; the points were opened by hand
  await givePoints(p2, PTS); await W(p2, '!PV.state.resume'); await sleep(600);
  const t2 = await E(p2, 'document.getElementById("toast").textContent');
  await E(p2, () => { PV.state.interp = 'other-tab'; PV._test.saveSetup(); }); await sleep(300);
  const two = await setups(p2);
  check(/open in another tab too: this tab saves its own copy/.test(t2) && two.length === 2 && two.some((e) => e.data.interp === 'other-tab') && two.some((e) => e.data.interp !== 'other-tab'), 'a second tab with the same setup is told, and saves its own copy (' + two.map((e) => e.id + ' ' + e.data.interp + ' step ' + e.step).join('; ') + ')');
  await close(p2);
  /* "Go on without it": the raster came back, the points did not; the same setup goes on (no second copy) */
  const p3 = await openPage();
  await cont(p3); await W(p3, '!!PV.state.R && !!document.getElementById("sessStop")', 60000); await sleep(300);
  const stopText = await E(p3, 'document.getElementById("sessStop").textContent'), nBefore = (await setups(p3)).length;
  await p3.click('#sessStop'); await sleep(900);
  const gw = await E(p3, '({ bar: !!document.getElementById("sessBar"), R: !!PV.state.R, P: !!PV.state.P, classes: PV.state.classes.length, resume: !!PV.state.resume })');
  check(stopText === 'Go on without it' && !gw.bar && gw.R && !gw.P && gw.classes > 0 && !gw.resume && (await setups(p3)).length === nBefore, '"Go on without it": the bar goes, the raster and the settings stay, and the same setup is kept (no new copy: ' + nBefore + ' setups)');
  await close(p3);
  /* "Start new instead": nothing is open yet; the saved setup stays as it is */
  const p4 = await openPage();
  await E(p4, async () => { const dir = await navigator.storage.getDirectory(); await dir.removeEntry('sentinel2_l2a_lesvos_demo.tif'); });
  await cont(p4); await W(p4, '!!document.getElementById("sessStop") && !PV.state.resume.asking', 30000); await sleep(400);
  const st4 = await E(p4, 'document.getElementById("sessStop").textContent'), n4 = (await setups(p4)).length;
  await p4.click('#sessStop'); await sleep(900);
  const sn = await E(p4, '({ bar: !!document.getElementById("sessBar"), R: !!PV.state.R, classes: PV.state.classes.length, step: PV.state.step, role: PV.state.role })');
  check(st4 === 'Start new instead' && !sn.bar && !sn.R && sn.classes === 0 && sn.step === 0 && sn.role === 'coord' && (await setups(p4)).length === n4, '"Start new instead" with nothing open: a new setup from step 1, and the saved one stays as it is (' + n4 + ' setups)');
  await close(p4); await close(p);

  /* ---------- 3. an interpreter with a project file ---------- */
  console.log('3. the setup of an interpreter');
  p = await openPage();
  await p.click('#pathCoord'); await sleep(300);
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
  await step(p, 2); await givePoints(p, PTS); await p.click('#pconf'); await sleep(200);
  await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(300);
  await step(p, 5); await W(p, 'PV.state.stretchState === "done"');
  const proj = await E(p, 'JSON.stringify(Object.assign(PV._test.projectObject(), { for_role: "interpreter", made_by: { role: "coordinator", browser: "f0f0f0f0f0f0f0f0" } }))');
  fs.writeFileSync(path.join(OUT, 'interp_project.json'), proj);
  await close(p);
  p = await openPage();
  await E(p, 'localStorage.removeItem("pv1:sess:setup")');
  await (await p.$('#projFile')).uploadFile(path.join(OUT, 'interp_project.json')); await W(p, 'document.querySelector("#s-setup.on") && PV.state.role === "interp"');
  await giveRaster(p, RAS);
  await step(p, 2); await givePoints(p, PTS);
  await step(p, 5); await p.type('#iid', 'interp-02'); await sleep(300);
  s0 = await snap(p);
  await reload(p);
  card = await text(p, 'setupCard');
  check(/setup_points\.csv on sentinel2_l2a_lesvos_demo\.tif, step 6 .*interpreter interp-02/.test(card), 'the setup of an interpreter is offered: "' + card + '"');
  await cont(p);
  check(await E(p, 'PV.state.role === "interp" && !!PV.state.project && PV.state.interp === "interp-02"'), 'Continue setup: an interpreter again, with the project file and the id');
  await giveRaster(p, RAS); await givePoints(p, PTS); await W(p, '!PV.state.resume'); await sleep(400);
  s1 = await snap(p);
  check(!diffOf(s0, s1).length && s1.step === 5 && !(await E(p, '[...document.querySelectorAll(".ck.fail")].length')), 'the two files: everything is back at step 6, nothing blocks' + (diffOf(s0, s1).length ? ' | differs: ' + diffOf(s0, s1).join(', ') : ''));
  await close(p);

  /* ---------- 4. Delete all, the page preferences ---------- */
  console.log('4. Delete all on the start page');
  p = await openPage();
  await E(p, 'localStorage.setItem("pv1:layout:label", JSON.stringify({ l: 24, r: 22, lh: false, rh: true }))');
  await E(p, 'PV._test.renderStart()');
  check((await setups(p)).length === 1 && await E(p, '!!document.getElementById("setupCard")'), 'one unfinished setup on the start page');
  await p.click('#savedList summary'); await sleep(150);
  await p.click('#delAll'); await sleep(200);
  const q = await E(p, 'document.querySelector(".sall .sconf").innerText');
  check(/^Delete all 1 saved projects and their labels, and 1 unfinished setup from this browser\?/.test(q), 'Delete all says it forgets the unfinished setup too: "' + q.split('?')[0] + '?"');
  await p.click('.sall .sconf [data-yes]'); await sleep(300);
  const left = await E(p, 'Object.keys(localStorage).filter((k) => k.startsWith("pv1:")).sort().join(",")');
  check(await E(p, 'document.getElementById("resume").innerHTML === ""') && !/sess:setup/.test(left) && /pv1:layout:label/.test(left), 'Delete all: no card, no unfinished setup; the widths of the columns stay as a page preference (' + left + ')');
  await close(p);

  /* ---------- 5. an image of Find imagery, read again from its record (mocked catalogue) ---------- */
  console.log('5. an image of Find imagery comes back from its record');
  p = await openPage();
  await p.click('#pathCoord'); await sleep(300);
  await step(p, 2); await givePoints(p, PTS_MOCK); await W(p, 'PV.state.built && PV.state.crsConfirmed'); await step(p, 0);
  await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacPanel")'); await sleep(200);
  await E(p, () => { PV.stacState.from = '2025-07-01'; PV.stacState.to = '2025-10-15'; PV.stacpanel._paint(); });
  await p.click('input[name=stacArea][value=points]'); await sleep(150);
  await p.click('#stacFind'); await W(p, '!PV.stacState.busy'); await sleep(150);
  await p.click('.scard'); await sleep(200);
  await p.click('#stacUse'); await W(p, '!PV.stacState.busy && PV.state.R && PV.state.R.virtual', 300000); await sleep(300);
  await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(300);
  s0 = await snap(p);
  const sha0 = await E(p, 'PV.state.R.contentSha'), asked0 = catalogueAsked;
  await reload(p);
  card = await text(p, 'setupCard');
  check(/points_mock\.csv on .+, step 5/.test(card), 'the setup with a satellite image is offered: "' + card + '"');
  /* every text of the bar is noted as it is drawn: the mocked files can be read before the test looks */
  await E(p, () => { window.__bars = []; new MutationObserver(() => { const b = document.getElementById('sessBar'); if (b) window.__bars.push(b.innerText.replace(/\s+/g, ' ')); }).observe(document.body, { childList: true, subtree: true }); });
  await cont(p);
  const busy = await E(p, () => ({ bar: window.__bars.find((t) => /read again from /.test(t)) || (document.getElementById('sessBar') || {}).innerText || '', card: (document.getElementById('stacLoad') || {}).innerText || '' }));
  check(/Raster.*read again from /.test(busy.bar.replace(/\s+/g, ' ')), 'the bar: the image is read again from the catalogue by itself ("' + busy.bar.replace(/\s+/g, ' ') + '")');
  await W(p, 'PV.state.R && PV.state.R.virtual', 300000); await sleep(300);
  check(catalogueAsked === asked0 && await E(p, 'PV.state.R.contentSha') === sha0, 'the image is read again from its record, with the same pixel checksum, and no new search');
  await givePoints(p, PTS_MOCK); await W(p, '!PV.state.resume'); await sleep(400);
  s1 = await snap(p);
  check(!diffOf(s0, s1).length && s1.step === 4, 'with the points file: everything is back' + (diffOf(s0, s1).length ? ' | differs: ' + diffOf(s0, s1).join(', ') : ''));
  await shot(p, 'restored_stac');
  await close(p);

  /* ---------- 6. work again on a setup that was finished, started or opened from its project file ---------- */
  console.log('6. changes after Finish, after Start labelling and on an own project file are kept too');
  const names = (l) => l.map((e) => (e.data.pr ? e.data.pr.classes.map((c) => c.name).join('/') : e.data.role));
  p = await openPage();
  await E(p, () => Object.keys(localStorage).filter((k) => /^pv1:/.test(k) && k !== 'pv1:basemap').forEach((k) => localStorage.removeItem(k)));
  await p.click('#pathCoord'); await sleep(300);
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
  await step(p, 2); await givePoints(p, PTS); await p.click('#pconf'); await sleep(200);
  await step(p, 3); await W(p, 'PV.state.check.state === "done"');
  await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(300);
  await step(p, 5); await W(p, 'PV.state.stretchState === "done"'); await sleep(600);
  await p.click('#psave'); await W(p, 'PV._test.projectSaved()', 20000); await sleep(1200);
  const pf = fs.readdirSync(DL).find((f) => /_project\.json$/.test(f)), PROJ = path.join(DL, pf || 'none');
  for (let k = 0; k < 20; k++) { try { if (fs.readFileSync(PROJ, 'utf8').length > 100) break; } catch (e) { /* the browser or security software still holds it */ } await sleep(500); }
  await p.click('#fin'); await sleep(400);
  check((await setups(p)).length === 0, 'Finish with the project file saved: no unfinished setup');
  await p.click('#pathCoord'); await sleep(300); await step(p, 4); await sleep(700);
  check((await setups(p)).length === 0, 'the setup opened again in the same tab, nothing changed: still none');
  const addClass = async (nm) => {                          // the page may still draw the step again (the check of the points): clicked from inside
    await W(p, 'PV.state.check.state === "done"');
    await E(p, () => document.querySelector('[data-step="4"]').click()); await sleep(300); await E(p, () => document.getElementById('cadd').click()); await sleep(100); await p.keyboard.type(nm); await sleep(800);
  };
  await addClass('Quarry');
  check(/\/Quarry$/.test(names(await setups(p)).join()), 'a class added after Finish: the setup is kept again');
  await E(p, () => { const x = [...document.querySelectorAll('[data-cx]')].pop(); x.click(); }); await sleep(800);
  check((await setups(p)).length === 0, 'the class taken out again: the project file holds it all, nothing is kept');
  /* a started project: Back to setup */
  await step(p, 5); await p.$eval('#iid', (e) => { e.value = ''; }); await p.type('#iid', 'interp-05'); await W(p, '!document.getElementById("startBtn").disabled', 60000);
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && PV.state.order.length'); await sleep(1200);
  await E(p, () => document.querySelector('#s-label [data-go="setup"]').click()); await sleep(900);
  check((await setups(p)).length === 0, 'Back to setup from the labelling, nothing changed: no unfinished setup beside the started project');
  await addClass('Marsh');
  check(/\/Marsh$/.test(names(await setups(p)).join()), 'Back to setup and one more class: kept');
  await reload(p); await sleep(200);
  check(/setup_points\.csv on sentinel2_l2a_lesvos_demo\.tif, step 5/.test(await text(p, 'setupCard')) && /interp-05/.test(await text(p, 'resume')), 'after a reload the start page offers both: the started project and the changed setup');
  await p.click('#setupCard [data-setup-del]'); await sleep(200); await p.click('#setupCard .sconf [data-yes]'); await sleep(300);
  /* the coordinator opens his own project file to change it */
  await (await p.$('#projFile')).uploadFile(PROJ); await W(p, 'document.querySelector("#s-setup.on") && !!PV.state.resume'); await sleep(300);
  check(await E(p, 'PV.state.role === "coord"'), 'the own project file opens for its coordinator');
  await giveRaster(p, RAS); await givePoints(p, PTS); await W(p, 'PV.state.resume && PV.state.resume.ready'); await sleep(900);
  check((await setups(p)).length === 0, 'its two files open, nothing changed: nothing to keep');
  await addClass('Dune');
  s0 = await snap(p);
  d = await reload(p);
  check(d.join() === 'beforeunload' && /step 5/.test(await text(p, 'setupCard')), 'a class added to it, then a reload: the page asks first, and the start page offers the unfinished setup');
  await cont(p); await giveRaster(p, RAS); await givePoints(p, PTS); await W(p, '!PV.state.resume'); await sleep(300);
  s1 = await snap(p);
  check(!diffOf(s0, s1, ['step', 'fp', 'sha', 'roles', 'views', 'classes', 'seed', 'rcrs', 'pcrs']).length && /Dune/.test(s1.classes), 'Continue setup: the changed project is back, with the new class');
  /* a signed link: its key is never written down */
  const urls = await E(p, async () => {
    const S = PV.state, out = {}, all = () => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join(' ');
    for (const u of ['https://example.org/a/image.tif?sv=2024&sig=TESTSECRET', 'https://example.org/a/image.tif?X-Amz-Signature=TESTSECRET&X-Amz-Date=1', 'https://example.org/a/image.tif?api_key=TESTSECRET', 'https://me:TESTSECRET@example.org/a/image.tif', 'https://example.org/a/image.tif?v=3&design=2']) {
      S.rasterUrl = u; PV._test.saveSetup();
      const e = JSON.parse(localStorage.getItem('pv1:sess:setup')).list[0];
      out[u] = { secret: /TESTSECRET/.test(all()), url: e.data.rasterUrl, cut: e.data.rasterUrlCut };
    }
    return Object.values(out);
  });
  check(urls.slice(0, 4).every((x) => !x.secret && x.url === null && x.cut === true) && urls[4].url === 'https://example.org/a/image.tif?v=3&design=2' && !urls[4].cut, 'a raster opened from a signed link: its key is not kept in the browser; an ordinary URL is');
  await E(p, () => { PV.state.rasterUrl = 'https://example.org/a/image.tif?sig=TESTSECRET'; PV._test.saveSetup(); PV.state.rasterUrl = null; });
  const cutBar = await E(p, async () => { const e = PV.session.list('setup')[0]; e.data.rasterUrlCut = true; e.data.rasterUrl = null; await PV._test.setupResume(Object.assign({}, e, { id: 'cut1' })); return (document.getElementById('sessBar') || {}).innerText || ''; });
  check(/enter its URL again/.test(cutBar), 'coming back, the bar asks for the URL again: "' + cutBar.replace(/\s+/g, ' ').slice(0, 160) + '"');
  await close(p);

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  check(fs.readdirSync(DL).filter((f) => !/_project\.json$/.test(f)).length === 0, 'nothing but the project file of part 6 was downloaded');
  await browser.close();
  console.log(fails ? fails + ' of ' + n + ' FAILED' : 'ALL PASSED (' + n + ' checks)');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
