// Point Verification: the zoom of the labelling screen, and step 1 and the work folder in the setup of index.html. AGPL-3.0-or-later
//   node tests/e2e_label_setup.js        all parts (needs puppeteer-core and Edge or Chrome)
//   PV_PARTS=1,4 node tests/e2e_label_setup.js    only some of them, while working on one
// The only network is a small server of the test on 127.0.0.1 (part 6); every other request is refused.
//   1  the zoom levels the interpreter chose stay at the next points, after a break and until they are reset; the record
//      counts the changes and lists the points labelled at other levels than those of the project
//   2  ×44, ×64, ×86, ×104 and ×128: the pixels of the image are drawn in their true size and place, without blur, under the crosshair,
//      on the screen and in the grid of an AI interpreter; the step 5 list; the older levels draw what they drew
//   3  the files offered from the work folder: a frame and real buttons, on the three pages; the classes of a sampling
//      record in "sample", of which only the names (and descriptions) of the classes go into the project
//   4  the preview of step 1: from an overview, a small file, a coarse one, and a file that cannot be read cheaply
//   5  the notice of the page while the browser asks about the folder: shown while it waits, gone after either answer
//   6  "or URL": a file on a server with range requests, and what the page says for a server without CORS or range
//      requests, a wrong address, a web page, another kind of file, a place on the computer
//   7  a GeoTIFF compressed as JPEG with YCbCr colours (most aerial and drone images on the web): the red, green and blue
//      GDAL reads, in the image, its overviews, the preview and past the edge; a project of an earlier version keeps the
//      pictures it was made with, and says so
// WHAT THIS DOES NOT PROVE. The question of the browser itself cannot be shown in a headless browser: the test holds the
// answer back in place of the user. The real public server of part 6 is not asked.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/label_setup', FX = DIR + '/fixtures', DL = DIR + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';      // GDAL, for the JPEG file of part 7
const PARTS = process.env.PV_PARTS ? process.env.PV_PARTS.split(',').map(Number) : null, part = (k) => !PARTS || PARTS.includes(k);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); return ok; };
const DASH = /[\u2014\u2013]/;

/* a GeoTIFF of bytes without overviews, EPSG:32635, 10 m: tiled (tile > 0) or in rows of 100, plain or Deflate */
function tif(W, H, nb, tile, deflate) {
  const val = (x, y, b) => (b === 0 ? (x >> 3) : b === 1 ? (y >> 3) : ((x + y) >> 4)) & 255, parts = [];
  const tw = tile || W, th = tile || 100, nx = Math.ceil(W / tw), ny = Math.ceil(H / th);
  for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) {
    const rows = tile ? th : Math.min(th, H - ty * th), d = Buffer.alloc(tw * rows * nb);
    for (let y = 0, i = 0; y < rows; y++) for (let x = 0; x < tw; x++) for (let b = 0; b < nb; b++) d[i++] = val(tx * tw + x, ty * th + y, b);
    parts.push(deflate ? zlib.deflateSync(d) : d);
  }
  const tags = [], add = (id, type, vals) => tags.push({ id, type, vals });
  add(256, 3, [W]); add(257, 3, [H]); add(258, 3, new Array(nb).fill(8)); add(259, 3, [deflate ? 8 : 1]); add(262, 3, [nb >= 3 ? 2 : 1]);
  if (!tile) add(273, 4, parts.map(() => 0)); add(277, 3, [nb]);
  if (tile) { add(284, 3, [1]); add(322, 3, [tile]); add(323, 3, [tile]); add(324, 4, parts.map(() => 0)); add(325, 4, parts.map((p) => p.length)); } else { add(278, 3, [100]); add(279, 4, parts.map((p) => p.length)); add(284, 3, [1]); }
  add(33550, 12, [10, 10, 0]); add(33922, 12, [0, 0, 0, 450000, 4340000, 0]); add(34735, 3, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 32635]);
  const size = { 3: 2, 4: 4, 12: 8 }, dir = Buffer.alloc(2 + tags.length * 12 + 4); let at = 8 + dir.length;
  tags.forEach((t) => { const b = t.vals.length * size[t.type]; if (b > 4) { t.off = at; at += b + (b & 1); } });
  let pos = at; const off = tags.find((t) => t.id === (tile ? 324 : 273)); off.vals = parts.map((p) => { const o = pos; pos += p.length; return o; });
  const out = Buffer.alloc(pos), put = (b, o, type, v) => (type === 3 ? b.writeUInt16LE(v, o) : type === 4 ? b.writeUInt32LE(v, o) : b.writeDoubleLE(v, o));
  out.write('II', 0); out.writeUInt16LE(42, 2); out.writeUInt32LE(8, 4); dir.writeUInt16LE(tags.length, 0);
  tags.forEach((t, i) => { const o = 2 + i * 12; dir.writeUInt16LE(t.id, o); dir.writeUInt16LE(t.type, o + 2); dir.writeUInt32LE(t.vals.length, o + 4); if (t.off) { dir.writeUInt32LE(t.off, o + 8); t.vals.forEach((v, k) => put(out, t.off + k * size[t.type], t.type, v)); } else t.vals.forEach((v, k) => put(dir, o + 8 + k * size[t.type], t.type, v)); });
  dir.copy(out, 8); parts.forEach((p, i) => p.copy(out, off.vals[i]));
  return out;
}

/* ---------------- the server of part 6: the first part of the path says how it behaves ---------------- */
const WEB = { log: [] };
const server = http.createServer((q, s) => {
  const [, how, name] = q.url.split('?')[0].split('/'); WEB.log.push(q.method + ' ' + q.url + (q.headers.range ? ' ' + q.headers.range : ''));
  const cors = how === 'nocors' ? {} : { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': '*' };
  const end = (code, h, b) => { s.writeHead(code, Object.assign({}, cors, h)); s.end(q.method === 'HEAD' ? undefined : b); };
  if (q.method === 'OPTIONS') return end(204, {}, '');
  if (/^\d{3}$/.test(how)) return end(+how, { 'Content-Type': 'text/plain' }, 'no');
  if (how === 'page') return end(200, { 'Content-Type': 'text/html; charset=utf-8' }, '<!doctype html><title>Download</title><p>Download the file</p>');
  let b; try { b = fs.readFileSync(FX + '/' + name); } catch (e) { return end(404, {}, 'no'); }
  const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
  if (!m || how === 'norange') return end(200, { 'Content-Type': 'image/tiff', 'Content-Length': b.length }, b);
  const a = +m[1], z = Math.min(b.length - 1, m[2] ? +m[2] : b.length - 1);
  if (a >= b.length) return end(416, { 'Content-Range': 'bytes */' + b.length }, '');
  end(206, { 'Content-Type': 'image/tiff', 'Content-Range': 'bytes ' + a + '-' + z + '/' + b.length, 'Content-Length': z - a + 1 }, b.subarray(a, z + 1));
});

/* in every page, before its scripts: the folder window answered by the private file system of the browser; __hold keeps
   an answer back until the test gives it (__answer) */
const HELP = () => {
  const root = () => navigator.storage.getDirectory();
  window.__dirAt = async (p) => { let d = await root(); for (const x of String(p).split('/').filter(Boolean)) d = await d.getDirectoryHandle(x, { create: true }); return d; };
  window.__put = async (p, data) => { const i = p.lastIndexOf('/'), h = await (await window.__dirAt(p.slice(0, i))).getFileHandle(p.slice(i + 1), { create: true }), w = await h.createWritable(); await w.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))); await w.close(); };
  window.__wait = () => (window.__hold ? new Promise((r) => { window.__answer = (v) => { window.__answer = null; r(v); }; }) : Promise.resolve('granted'));
  window.showDirectoryPicker = async () => { const a = await window.__wait(); if (a !== 'granted') throw new DOMException('The user aborted a request.', 'AbortError'); return window.__dirAt(window.__pickName); };
  const D = FileSystemDirectoryHandle.prototype, dq = D.queryPermission;
  D.queryPermission = function (o) { return window.__locked ? Promise.resolve('prompt') : dq.call(this, o); };
  D.requestPermission = async function () { const a = await window.__wait(); if (a === 'granted') window.__locked = false; return a; };
};

(async () => {
  fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(FX, { recursive: true }); fs.mkdirSync(DL, { recursive: true });
  const opts = { executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600000, timeout: 180000 };
  if (process.env.PV_PROFILE) { opts.userDataDir = path.join(process.env.PV_PROFILE, 'label_setup_' + Date.now()); fs.mkdirSync(opts.userDataDir, { recursive: true }); }
  const browser = await puppeteer.launch(opts), errs = [];
  const bs = await browser.target().createCDPSession(), arm = () => bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
  await arm();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const SITE = 'http://127.0.0.1:' + server.address().port;
  async function open(file) {
    const p = await browser.newPage(); p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|CORS policy/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));
    await p.evaluateOnNewDocument(HELP);
    await p.setRequestInterception(true);
    p.on('request', (r) => (/^(file|data|blob):/.test(r.url()) || r.url().startsWith(SITE) ? r.continue() : r.abort('blockedbyclient')));
    await p.goto('file:///' + ROOT + '/' + file);
    await p.evaluate(() => localStorage.setItem('pv1:basemap', 'none')); await p.evaluate(() => PV.workfolder.ready());
    await sleep(200); return p;
  }
  const shut = async (p) => { await p.close({ runBeforeUnload: false }); await arm(); };
  const E = (p, f, ...a) => p.evaluate(f, ...a), W = (p, f, ...a) => p.waitForFunction(f, { timeout: 60000, polling: 60 }, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(200); };
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png' });
  const drawn = (p) => W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .chip:not(.ref) .ld")');
  const label = async (p, k) => { await p.keyboard.press(k); await p.keyboard.press('h'); await sleep(60); await p.keyboard.press('Enter'); await sleep(150); await drawn(p); };
  async function coordinator() {
    const p = await open('index.html'); await p.click('#pathCoord');
    await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, '!!PV.state.R'); await sleep(150);
    await step(p, 2); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_utm.csv'); await W(p, '!!PV.state.built'); await sleep(150);
    await E(p, () => { const c = document.getElementById('pconf'); if (c) c.click(); }); await sleep(100);
    await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await W(p, 'PV.state.classes.length > 2'); await sleep(150);
    return p;
  }
  async function start(p, id) {
    await step(p, 5); await W(p, 'PV.state.stretchState === "done"'); await sleep(150);
    await p.$eval('#iid', (e) => { e.value = ''; }); await p.type('#iid', id); await sleep(150);
    await W(p, '!document.getElementById("startBtn").disabled'); await p.click('#startBtn'); await drawn(p); await sleep(150);
  }
  const zoomOf = (p) => E(p, 'PV.state.zoom.join()'), here = (p) => E(p, 'PV.state.order[PV.state.I]'), record = (p) => E(p, () => JSON.parse(PV._test.recordJson()));
  const plus = async (p, j, k) => { for (let i = 0; i < k; i++) { await p.click('[data-zj="' + j + '"][data-zd="1"]'); await sleep(60); } await drawn(p); };

  /* ======================= 1. the zoom stays ======================= */
  if (part(1)) {
    console.log('1. the zoom the interpreter chose stays');
    const p = await coordinator(); await start(p, 'zoom-01');
    const id1 = await here(p), z0 = await zoomOf(p);
    await label(p, '1');
    const id2 = await here(p); await plus(p, 0, 3);
    check(z0 === '4,1,0.25' && (await zoomOf(p)) === '32,1,0.25', 'a point opens at the levels of the project (' + z0 + '); + three times takes the first level to ×32');
    await label(p, '2');
    const id3 = await here(p), s3 = await E(p, () => ({ z: PV.state.zoom.join(), head: document.querySelector('[data-zh="0"]').innerText.replace(/\s+/g, ' '), w: document.querySelector('#rows canvas[data-j="0"]').width, corner: document.getElementById('zcorner').innerText }));
    check(id3 !== id2 && s3.z === '32,1,0.25' && /×32/.test(s3.head) && s3.w === 5 && s3.corner === 'Reset zoom', 'the next point opens at the zoom of the interpreter: ' + s3.z + ', image of ' + s3.w + ' pixels, "' + s3.corner + '" stays');
    await p.click('#lnext'); await sleep(100); await drawn(p); await p.click('#lprev'); await sleep(100); await drawn(p);
    check((await zoomOf(p)) === '32,1,0.25', 'also with Next and Previous');
    await label(p, '3');
    /* a break: the project continued in this browser */
    await E(p, () => PV.go('setup')); await sleep(200); await start(p, 'zoom-01');
    check((await zoomOf(p)) === '32,1,0.25', 'the zoom is there again when the project is continued');
    await E(p, () => PV.go('setup')); await sleep(200); await start(p, 'zoom-02');
    check((await zoomOf(p)) === '4,1,0.25', 'another interpreter starts at the levels of the project');
    await E(p, () => PV.go('setup')); await sleep(200); await start(p, 'zoom-01');
    const id4 = await here(p); await p.click('#zreset'); await drawn(p);
    check((await zoomOf(p)) === '4,1,0.25' && !(await p.$('#zreset')), 'the Reset button brings the levels of the project back');
    await label(p, '1'); check((await zoomOf(p)) === '4,1,0.25', 'and they stay at the next point');
    const r = (await record(p)).zoom;
    check(r.per_point[id2] === 3 && r.per_point[id4] === 1 && r.points_zoomed === 2 && !(id3 in r.per_point), 'the record counts the changes where they were made: ' + JSON.stringify(r.per_point));
    const L = r.levels_per_point || {};
    check(Object.keys(L).sort().join() === [id2, id3].sort().join() && L[id3].join() === '32,1,0.25' && !(id1 in L), 'and lists the points labelled at other levels than those of the project: ' + JSON.stringify(L));
    /* the coordinator changes the levels of the project: they win */
    await plus(p, 0, 1); await E(p, () => PV.go('setup')); await sleep(200); await step(p, 4); await p.select('[data-m="0"]', '2'); await sleep(150); await start(p, 'zoom-01');
    check((await zoomOf(p)) === '2,1,0.25', 'new levels of the project are used, not the ones kept before');
    await shut(p);
  }

  /* ======================= 2. ×44 to ×128 ======================= */
  if (part(2)) {
    console.log('2. the closest levels');
    const p = await coordinator();
    const list = await E(p, () => [...document.querySelector('[data-m="0"]').options].map((o) => o.textContent).join(' '));
    check(list === '×128 ×104 ×86 ×64 ×44 ×32 ×16 ×8 ×4 ×2 ×1 ×1/2 ×1/4 ×1/8', 'step 5 offers ' + list);
    await start(p, 'close-01'); await plus(p, 0, 3);
    for (const m of [44, 64, 86, 104, 128]) {
      await plus(p, 0, 1);
      const r = await E(p, async () => {
        const S = PV.state, R = S.R, q = S.byId.get(S.order[S.I]), m = S.zoom[0], cv = document.querySelector('#rows canvas[data-v="rgb"][data-j="0"]'), n = cv.width, d = cv.getContext('2d').getImageData(0, 0, n, n).data;
        /* every pixel of the drawing against the pixel of the file that lies there, worked out here from the coordinates */
        const w = 160 / m, x0 = q.col - w / 2, y0 = q.row - w / 2, c0 = Math.floor(x0), r0 = Math.floor(y0), k = 6;
        const nat = await R.img.readRasters({ window: [c0, r0, c0 + k, r0 + k], interleave: false }), one = document.createElement('canvas'), V = PV.views.byKey('rgb');
        PV.views.render(one, { n: k, data: nat, water: null }, V, S.roles, S.stretch, (v) => PV.raster.isND(R, v), R);
        const o = one.getContext('2d').getImageData(0, 0, k, k).data; let bad = 0; const cols = new Set();
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = 4 * (y * n + x), b = 4 * ((Math.floor(y0 + (y + 0.5) * w / n) - r0) * k + Math.floor(x0 + (x + 0.5) * w / n) - c0); for (let t = 0; t < 3; t++) if (d[a + t] !== o[b + t]) { bad++; break; } cols.add(d[a] + ',' + d[a + 1] + ',' + d[a + 2]); }
        const c = document.querySelector('#rows canvas[data-v="rgb"][data-j="0"]').parentElement.querySelector('circle'), chip = await PV.raster.readChip(R, q.col, q.row, m, 160);
        return { m, n, bad, cols: cols.size, cx: +c.getAttribute('cx'), cy: +c.getAttribute('cy'), ext: chip.extent, head: document.querySelector('[data-zh="0"]').innerText.replace(/\s+/g, ' '), css: getComputedStyle(cv).imageRendering, off: document.querySelector('[data-zj="0"][data-zd="1"]').disabled };
      });
      check(r.m === m && r.bad === 0 && r.cols <= (m === 44 ? 25 : m === 64 ? 16 : 9) && r.css === 'pixelated', '×' + m + ': every spot of the drawing is the pixel of the file that lies there (' + r.n + ' × ' + r.n + ' spots, ' + r.bad + ' wrong, ' + r.cols + ' colours), without blur');
      check(Math.abs(r.ext - 1600 / m) < 1e-9 && r.cx === 50 && r.cy === 50 && r.head.includes('×' + m) && r.off === (m === 128), 'it shows ' + r.ext + ' m, as its heading says (' + r.head.trim() + '), the point under the crosshair' + (m === 128 ? '; ×128 is the closest' : ''));
      await shot(p, '2_x' + m + '_1366');
    }
    const old = await E(p, async () => {
      const S = PV.state, q = S.byId.get(S.order[S.I]), out = [];
      for (const m of [32, 16, 4, 1, 0.25, 0.125]) { const c = await PV.raster.readChip(S.R, q.col, q.row, m, 160); out.push([m, c.n, Math.round(c.extent)].join(':')); }
      return out.join(' ');
    });
    check(old === '32:5:50 16:10:100 4:40:400 1:160:1600 0.25:160:6400 0.125:160:12800', 'the other levels read the windows they read before: ' + old);
    /* as levels of the project, for an AI interpreter as well */
    const g = await E(p, async () => { const S = PV.state, q = S.byId.get(S.order[S.I]), r = await PV.aiGrid.build({ R: S.R, q, views: ['rgb'], mags: [128, 104, 86, 44], chipPx: 160, roles: S.roles, stretch: S.stretch, isND: (v) => PV.raster.isND(S.R, v), units: 'm' }); return r.w > 300 && r.b64.length > 500; });
    check(g, 'the image grid of an AI interpreter takes these levels too');
    await E(p, () => PV.go('setup')); await sleep(200); await step(p, 4); await p.select('[data-m="0"]', '128'); await sleep(150);
    check((await E(p, 'PV.state.mags.join()')) === '128,1,0.25' && /×128: 13 m across/.test(await E(p, 'document.getElementById("stepBody").innerText')), 'step 5 takes ×128 and says how much ground it shows');
    const sh = await E(p, () => { const t = (m) => { try { PV.share.typed(Object.assign(JSON.parse(JSON.stringify(PV._test.projectObject())), { mags: m })); return true; } catch (e) { return false; } }; return [t([128, 64, 1]), t([256, 1])].join(); });
    check(sh === 'true,false', 'a shared project may hold these levels, and none beyond them');
    await shut(p);
  }

  /* ======================= 3. the offers of the work folder ======================= */
  const b64 = (x) => Buffer.from(x).toString('base64');
  const folder = async (p, name) => { await E(p, async (nm) => { window.__pickName = nm; await PV.workfolder.take(await window.__dirAt(nm), 'coord'); }, name); await sleep(300); };
  if (part(3)) {
    console.log('3. the files offered from the work folder');
    const SAMPLING = { kind: 'point-verification-sampling', version: '0.7.0', seed: 7, design: { type: 'stratified' }, strata: [
      { code: '1', name: 'Water', area_m2: 123456, share: 0.0421, expected_ua: 0.9, n_planned: 20, n_drawn: 20, n_backup: 2 },
      { code: '2', name: 'Trees', description: 'Tree cover above 10 percent.', area_m2: 654321, share: 0.6012, expected_ua: 0.8, n_planned: 77, n_drawn: 77, n_backup: 8 },
      { code: '11', name: 'Rangeland', area_m2: 222222, share: 0.3567, expected_ua: 0.7, n_planned: 23, n_drawn: 23, n_backup: 2 }], excluded: [], map: { name: 'secret_map.tif' } };
    const p = await open('index.html');
    await E(p, async (a) => { for (const [f, d] of a) await window.__put(f, d); }, [['pv_e3/images/plain.tif', b64(tif(300, 200, 3, 0))], ['pv_e3/project/points.csv', b64(fs.readFileSync(DEMO + '/points_demo_utm.csv'))], ['pv_e3/sample/sampling.json', b64(JSON.stringify(SAMPLING))], ['pv_e3/sample/sample.csv', b64('point_id,x,y,stratum_code\nA,1,2,1\n')], ['pv_e3/sample/notes.json', b64('{"classes":["no","never"]}')], ['pv_e3/map/map.tif', b64(tif(300, 200, 1, 0))]]);
    await folder(p, 'pv_e3');
    await p.click('#pathCoord'); await W(p, '!!document.querySelector("#wfo-rfile [data-wf-open]")'); await sleep(200);
    const look = (id) => E(p, (i) => { const e = document.getElementById('wfo-' + i), b = e.querySelector('[data-wf-open]'), s = getComputedStyle(e), t = getComputedStyle(b), l = e.querySelector('.wflead'); return { frame: parseFloat(s.borderTopWidth), left: parseFloat(s.borderLeftWidth), col: s.borderTopColor, back: s.backgroundColor, btn: b.classList.contains('btn'), bw: parseFloat(t.borderTopWidth), bold: +t.fontWeight, h: Math.round(b.getBoundingClientRect().height), lead: l ? +getComputedStyle(l).fontWeight : 0, text: e.innerText.replace(/\s+/g, ' ').trim(), pri: document.querySelectorAll('#stepBody .btn.pri').length, wide: document.documentElement.scrollWidth - innerWidth }; }, id);
    const good = (o) => o.frame >= 1 && o.left >= 3 && o.back !== 'rgba(0, 0, 0, 0)' && o.btn && o.bw >= 1 && o.bold >= 600 && o.lead >= 600 && o.h >= 24 && o.wide <= 0 && !DASH.test(o.text);
    const a1 = await look('rfile'); await shot(p, '3_offer_step1_1366');
    check(good(a1) && a1.pri === 0 && /^In your work folder \(images\): plain\.tif$/.test(a1.text), 'step 1: a framed line with a real button: "' + a1.text + '"' + (good(a1) ? '' : ' ' + JSON.stringify(a1)));
    await p.click('#wfo-rfile [data-wf-open]'); await W(p, '!!PV.state.R'); await sleep(300); await W(p, '!!document.querySelector("#wfo-rfile [data-wf-open]")');
    check(good(await look('rfile')), 'and the same under the file button once a file is open');
    await step(p, 4); await W(p, '!!document.querySelector("#wfo-cfile [data-wf-open]")'); await sleep(200);
    const a5 = await look('cfile'); await shot(p, '3_offer_step5_1366');
    check(good(a5) && /sampling\.json/.test(a5.text) && !/sample\.csv|notes\.json|points\.csv/.test(a5.text), 'step 5 offers the sampling record of "sample" for its classes, and nothing else of that folder: "' + a5.text + '"');
    await p.click('#wfo-cfile [data-wf-open]'); await W(p, 'PV.state.classes.length === 3'); await sleep(200);
    const c = await E(p, () => ({ cls: PV.state.classes, keys: PV.state.classes.map((x) => Object.keys(x).sort().join('+')), all: JSON.stringify([PV.state.classes, Object.assign({}, localStorage)]) + document.body.innerText }));
    check(c.cls.map((x) => x.name).join() === 'Water,Trees,Rangeland' && c.cls.every((x) => x.key.length === 1) && c.keys.every((k) => /^(guide\+)?key\+name$/.test(k)), 'the classes come in with their names and keys only: ' + c.cls.map((x) => x.key + ' ' + x.name).join(', '));
    await sleep(700);
    const kept = await E(p, () => JSON.stringify(Object.assign({}, localStorage)) + document.getElementById('stepBody').innerText);
    check(!/123456|654321|222222|0\.0421|0\.6012|n_planned|strat|secret_map|area_m2/.test(c.all + kept), 'nothing of the sizes, the plan or the map of the sample is kept or shown');
    await shut(p);
    /* the folder of an interpreter has no "sample", and a stray one is not looked into */
    { const q = await open('index.html'); await E(q, async (d) => { await window.__put('pv_e3i/sample/sampling.json', d); await PV.workfolder.take(await window.__dirAt('pv_e3i'), 'interp'); }, b64(JSON.stringify(SAMPLING)));
      const l = await E(q, async () => (await PV.workfolder.found(PV.workfolder.INPUTS.cfile)).map((x) => x.name)); check(!l.length, 'in the folder of an interpreter no sampling record is offered'); await shut(q); }
    for (const [f, id, ready] of [['sample.html', 'mfile', 'map.tif'], ['compare.html', 'mfile', 'map.tif']]) {
      const q = await open(f); await folder(q, 'pv_e3'); await W(q, (i) => !!document.querySelector('#wfo-' + i + ' [data-wf-open]'), id); await sleep(200);
      const o = await E(q, (i) => { const e = document.getElementById('wfo-' + i), b = e.querySelector('[data-wf-open]'), s = getComputedStyle(e); return { frame: parseFloat(s.borderTopWidth), left: parseFloat(s.borderLeftWidth), btn: b.classList.contains('btn'), text: e.innerText.replace(/\s+/g, ' ').trim(), wide: document.documentElement.scrollWidth - innerWidth }; }, id);
      check(o.frame >= 1 && o.left >= 3 && o.btn && o.text.includes(ready) && o.wide <= 0, f + ' shows them the same way: "' + o.text + '"'); await shot(q, '3_offer_' + f.replace('.html', '') + '_1366'); await shut(q);
    }
  }

  /* ======================= 4. the preview of step 1 ======================= */
  const PREV = () => { const e = document.getElementById('rprev'), i = e && e.querySelector('img'); return { there: !!e, img: !!(i && i.naturalWidth), w: i ? i.naturalWidth : 0, h: i ? i.naturalHeight : 0, text: e ? e.innerText.replace(/\s+/g, ' ').trim() : '', link: !!document.querySelector('#stepBody [data-pv-ovr]'), seen: !!i && i.getBoundingClientRect().bottom + scrollY <= innerHeight, wide: document.documentElement.scrollWidth - innerWidth }; };
  const prevDone = (p) => W(p, () => { const e = document.getElementById('rprev'); return !!e && !e.querySelector('[data-busy]') && (!e.querySelector('img') || e.querySelector('img').complete); });
  if (part(4)) {
    console.log('4. the preview of step 1');
    fs.writeFileSync(FX + '/small.tif', tif(900, 700, 3, 0)); fs.writeFileSync(FX + '/coarse.tif', tif(4096, 3072, 3, 128)); fs.writeFileSync(FX + '/packed.tif', tif(4096, 3072, 3, 256, true));
    const p = await open('index.html'); await p.click('#pathCoord');
    check(!(await E(p, PREV)).there, 'without a raster there is no preview');
    const load = async (f) => { await (await p.$('#rfile')).uploadFile(f); await W(p, (nm) => PV.state.R && PV.state.R.name === nm, path.basename(f)); await prevDone(p); await sleep(100); return E(p, PREV); };
    const a = await load(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await shot(p, '4_preview_1366');
    check(a.img && Math.max(a.w, a.h) <= 640 && /^sentinel2_l2a_lesvos_demo\.tif True colour, from /.test(a.text) && a.seen && a.wide <= 0 && !DASH.test(a.text), 'a satellite image: ' + a.w + ' × ' + a.h + ' px, in view without scrolling, "' + a.text + '"');
    const asp = await E(p, () => (PV.state.R.W / PV.state.R.H) / (document.querySelector('#rprev img').clientWidth / document.querySelector('#rprev img').clientHeight));
    check(Math.abs(asp - 1) < 0.05, 'in the shape of the image');
    const b = await load(FX + '/small.tif');
    check(b.img && /^small\.tif Band 1 in grey, from the full image/.test(b.text), 'a small file without overviews and without band names: "' + b.text + '"');
    await step(p, 1); for (const [i, r] of [[0, 'Red'], [1, 'Green'], [2, 'Blue']]) await p.select('.role[data-i="' + i + '"]', r); await step(p, 0); await prevDone(p);
    check(/True colour, from the full image/.test((await E(p, PREV)).text), 'once the band roles are set it is in colour');
    const px = await E(p, async () => { const i = document.querySelector('#rprev img'), c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const at = (u, v) => Array.from(x.getImageData(Math.floor(u * c.width), Math.floor(v * c.height), 1, 1).data); return { tl: at(0.02, 0.02), tr: at(0.98, 0.02), bl: at(0.02, 0.98) }; });
    check(px.tl[0] < 40 && px.tr[0] > 215 && px.tr[1] < 40 && px.bl[1] > 215 && px.bl[0] < 40, 'the right way round, band by band: ' + JSON.stringify(px));
    /* large files without overviews: the page makes small versions itself (js/levels.js, tests/e2e_levels.js) */
    for (const n of ['coarse', 'packed']) {
      await load(FX + '/' + n + '.tif'); await W(p, 'PV.state.R.own && PV.state.R.own.state === "ready"'); await sleep(300); await prevDone(p); const v = await E(p, PREV);
      check(v.img && Math.max(v.w, v.h) >= 512 && /from a small version 1\/\d/.test(v.text) && !/coarse preview|Build overviews/.test(v.text), 'a large ' + (n === 'coarse' ? 'tiled' : 'compressed') + ' file without overviews: the picture is sharp by itself: "' + v.text + '"');
    }
    /* and where they cannot be made */
    await E(p, () => { window.__need = PV.levels.need; window.__helps = PV.levels.helps; PV.levels.need = () => false; PV.levels.helps = () => false; });
    const c = await load(FX + '/coarse.tif'); await shot(p, '4_preview_coarse_1366');
    check(c.img && c.w === 32 && c.h === 24 && /one pixel per tile/.test(c.text) && /coarse/.test(c.text) && c.link, 'a large tiled file without overviews: a coarse preview, and "Build overviews" beside it: "' + c.text + '"');
    const d = await load(FX + '/packed.tif'); await shot(p, '4_preview_none_1366');
    check(d.there && !d.img && /Build overviews/.test(d.text) && d.link && !DASH.test(d.text), 'a compressed file that would have to be read whole: "' + d.text + '"');
    await E(p, () => { PV.levels.need = window.__need; PV.levels.helps = window.__helps; });
    /* another file opened at once: the preview is that of the file on screen */
    await (await p.$('#rfile')).uploadFile(FX + '/coarse.tif'); await sleep(30); await (await p.$('#rfile')).uploadFile(FX + '/small.tif'); await W(p, 'PV.state.R && !PV._ai.reading()'); await sleep(400); await prevDone(p);
    const f = await E(p, () => [PV.state.R.name, document.getElementById('rprev').innerText].join('|'));
    check(/^small\.tif\|.*full image/s.test(f) || /^coarse\.tif\|.*(one pixel per tile|small version|on its way|when the image has been read)/s.test(f), 'two files opened one after the other: the preview belongs to the file that is open (' + f.replace(/\s+/g, ' ') + ')');
    await shut(p);
  }

  /* ======================= 5. while the browser asks ======================= */
  if (part(5)) {
    console.log('5. the notice while the browser asks about the folder');
    const ASK = () => { const e = document.getElementById('wfAsk'); if (!e) return null; const b = e.querySelector('.wfask-b').getBoundingClientRect(), t = document.elementFromPoint(innerWidth / 2, innerHeight - 5); return { text: e.innerText.replace(/\s+/g, ' ').trim(), mid: Math.abs(b.left + b.width / 2 - innerWidth / 2) < 12 && b.top > 40 && b.bottom < innerHeight, over: !!t && e.contains(t), live: e.querySelector('[aria-live], [role="status"], [role="alert"]') ? 1 : 0, arrow: !!e.querySelector('svg') }; };
    for (const file of ['index.html', 'compare.html']) {
      const p = await open(file); await E(p, async () => { await PV.workfolder.forget(); window.__pickName = 'pv_e5'; window.__hold = true; });
      if (file === 'index.html') { await p.click('#wfStart [data-wf-setup]'); await sleep(100); await p.click('#wfStart [data-wf-pick]'); } else { await p.click('#wfChip'); await sleep(100); await p.click('#wfPop [data-wf-pick]'); }
      await sleep(500); const a = await E(p, ASK); await shot(p, '5_ask_' + file.replace('.html', '') + '_1366');
      check(a && a.mid && a.over && a.arrow && a.live && /top of the window/.test(a.text) && /Allow/.test(a.text) && !DASH.test(a.text), file + ': while the window for the folder and the question wait, a notice in the middle points to it: "' + (a && a.text) + '"');
      await E(p, () => window.__answer('denied')); await sleep(300);
      check(!(await E(p, ASK)) && (await E(p, 'PV.workfolder.state()')) === 'none', 'closed or refused: the notice goes, and nothing changed');
      await p.click('[data-wf-pick]'); await sleep(400); await E(p, () => window.__answer('granted')); await W(p, 'PV.workfolder.state() === "on"'); await sleep(200);
      check(!(await E(p, ASK)), 'allowed: the notice goes and the folder is connected');
      await shut(p);
    }
    /* a later visit: "Connect it" asks for the permission only */
    const p = await open('index.html'); await E(p, () => { window.__hold = true; window.__locked = true; PV.workfolder._ST.state = 'locked'; });
    await E(p, () => { const b = document.createElement('button'); b.id = 'tConnect'; b.dataset.wfConnect = ''; b.textContent = 'x'; document.body.prepend(b); });
    await p.click('#tConnect'); await sleep(500); const c = await E(p, ASK); await shot(p, '5_ask_connect_1366');
    check(c && /^Press Allow at the top of the window/.test(c.text) && !/hoose/.test(c.text), 'Connect it: "' + (c && c.text) + '"');
    await E(p, () => window.__answer('denied')); await sleep(300);
    check(!(await E(p, ASK)) && (await E(p, 'PV.workfolder.state()')) === 'locked', 'refused: the notice goes, the folder stays unconnected');
    await p.click('#tConnect'); await sleep(400); await p.click('#wfAsk [data-wf-hide]'); await sleep(100);
    check(!(await E(p, ASK)), 'the notice can be put away, so the page never stays behind it');
    await E(p, () => window.__answer('granted')); await W(p, 'PV.workfolder.state() === "on"');
    /* no question: no notice */
    await E(p, () => { window.__hold = false; window.__seen = 0; new MutationObserver(() => { if (document.getElementById('wfAsk')) window.__seen++; }).observe(document.body, { childList: true }); PV.workfolder._ST.state = 'locked'; });
    await p.click('#tConnect'); await sleep(600);
    check((await E(p, 'window.__seen')) === 0 && (await E(p, 'PV.workfolder.state()')) === 'on', 'where the browser does not ask, no notice flashes');
    await shut(p);
  }

  /* ======================= 6. or URL ======================= */
  if (part(6)) {
    console.log('6. a raster from an address');
    fs.writeFileSync(FX + '/plain.tif', tif(900, 700, 3, 0)); fs.writeFileSync(FX + '/cog.tif', fs.readFileSync(DEMO + '/sentinel2_l2a_lesvos_demo.tif'));
    fs.writeFileSync(FX + '/scan.jp2', Buffer.concat([Buffer.from([0, 0, 0, 12, 0x6a, 0x50, 0x20, 0x20, 13, 10, 0x87, 10]), Buffer.alloc(4000)])); fs.writeFileSync(FX + '/photo.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(4000)]));
    const p = await open('index.html'); await p.click('#pathCoord'); await sleep(200);
    const go = async (u, enter) => { await p.$eval('#rurl', (e) => { e.value = ''; }); await p.type('#rurl', u); if (enter) await p.keyboard.press('Enter'); else await p.click('#rurlgo'); await sleep(150); await W(p, '!PV._ai.reading()'); await sleep(200); return E(p, () => ({ R: PV.state.R && PV.state.R.name, err: PV.state.rasterErr, note: [...document.querySelectorAll('#stepBody .note.fail')].map((x) => x.innerText).join(' '), url: document.getElementById('rurl').value })); };
    const bad = async (u, re, what) => { const r = await go(u); check(!r.R && re.test(r.err) && r.note.includes(r.err) && r.url === u && !DASH.test(r.err), what + ': "' + r.err + '"' + (r.url === u ? '' : ' (the address is gone from its field)')); };
    await bad(SITE + '/nocors/cog.tif', /does not let web pages read/i, 'a server without CORS');
    await shot(p, '6_nocors_1366');
    await bad(SITE + '/norange/cog.tif', /only sends the whole file/i, 'a server without range requests');
    await bad(SITE + '/404/x.tif', /no file at this address.*404/i, 'a wrong address');
    await bad(SITE + '/403/x.tif', /403.*(sign-in|permission|key)/i, 'a file that needs a permission');
    await bad(SITE + '/page/x.tif', /web page, not a file/i, 'the page around a download');
    await bad(SITE + '/ok/photo.png', /not a GeoTIFF/i, 'another kind of file');
    await bad(SITE + '/ok/scan.jp2', /JPEG 2000/i, 'a JPEG 2000 file');
    await bad('http://127.0.0.1:9/x.tif', /no answer/i, 'a server that is not there');
    const sec = await go(SITE + '/404/x.tif?X-Amz-Signature=abc'); check(sec.err && sec.url === '', 'an address with a key in it does not stay on the page');
    const asked = WEB.log.length;
    await bad('D:\\images\\my image.tif', /Choose file/i, 'a place on the computer'); await bad('example.org/x.tif', /https:\/\//i, 'an address without https://');
    check(WEB.log.length === asked, 'and for those two nothing is asked of any server');
    const c = await go(SITE + '/ok/plain.tif'), ck = await E(p, () => document.getElementById('checkList').innerText);
    check(c.R === 'plain.tif' && !c.err && /Not a Cloud-Optimised GeoTIFF/.test(ck), 'a plain GeoTIFF on a server opens, and the checks say that it is slow over the internet');
    WEB.log.length = 0; const g = await go(SITE + '/ok/cog.tif', true);
    const ck2 = await E(p, () => document.getElementById('checkList').innerText), size = fs.statSync(FX + '/cog.tif').size, most = Math.max(...WEB.log.map((l) => { const m = /bytes=(\d+)-(\d+)/.exec(l); return m ? m[2] - m[1] + 1 : 0; }));
    check(g.R === 'cog.tif' && !g.err && g.url === '' && WEB.log.length > 0 && WEB.log.every((l) => /^GET .* bytes=/.test(l)) && most < size / 2, 'a Cloud-Optimised GeoTIFF opens with Enter, by range requests only (' + WEB.log.length + ', the largest ' + most + ' of ' + size + ' bytes)');
    check(!/Not a Cloud-Optimised GeoTIFF/.test(ck2), 'and nothing is said against it'); await prevDone(p); check((await E(p, PREV)).img, 'with its preview');
    check(/A URL to try, .*: https:\/\/\S+\/TCI\.tif/.test(await E(p, 'document.querySelector("#stepBody .gbox").textContent')) && (await E(p, 'document.documentElement.scrollWidth - innerWidth')) <= 0, '"What goes here" gives an address to try');
    await shut(p);
  }

  /* ======================= 7. JPEG with YCbCr colours ======================= */
  if (part(7)) {
    console.log('7. the colours of a JPEG file');
    /* squares of 100 pixels in known colours with a soft slope over them, two overviews; GDAL then reads the finished file */
    const code = `import sys,json
import numpy as np
from osgeo import gdal, osr
gdal.UseExceptions()
gdal.SetConfigOption('TIFF_USE_OVR','NO'); f=sys.argv[1]; r=np.random.default_rng(5); W,H=900,700
a=np.repeat(np.repeat(r.integers(20,226,(3,7,9)),100,1),100,2)+(np.arange(W)%100)[None,None,:]//10
a=np.clip(a,0,255).astype('uint8')
d=gdal.GetDriverByName('GTiff').Create(f,W,H,3,gdal.GDT_Byte,['COMPRESS=JPEG','PHOTOMETRIC=YCBCR','TILED=YES','JPEG_QUALITY=92'])
s=osr.SpatialReference(); s.ImportFromEPSG(32635); d.SetProjection(s.ExportToWkt()); d.SetGeoTransform([450000,10,0,4340000,0,-10])
d.WriteArray(a); d.BuildOverviews('AVERAGE',[2,4]); d=None
d=gdal.Open(f); o=[]
for y in range(0,700,50):
  for x in range(0,900,50):
    if x%100==50 and y%100==50: o.append([x,y]+[int(v) for v in d.ReadAsArray(x,y,1,1).ravel()]+[int(d.GetRasterBand(b).GetOverview(0).ReadAsArray(x//2,y//2,1,1)[0,0]) for b in (1,2,3)])
print(json.dumps(o))`;
    const truth = JSON.parse(execFileSync(PY, ['-I', '-W', 'ignore', '-c', code, FX + '/ycc.tif']).toString());
    fs.writeFileSync(FX + '/ycc_points.csv', 'id,x,y\n' + truth.slice(0, 12).map((t, i) => ['J' + i, 450000 + (t[0] + 0.5) * 10, 4340000 - (t[1] + 0.5) * 10].join()).join('\n') + '\nEDGE,450015,4339985\n');
    const p = await open('index.html'); await p.click('#pathCoord');
    const values = () => E(p, async (T) => {
      const R = PV.state.R; let bad = 0, raw = 0, ovr = 0, most = 0; const o = R.ovr[0].img;
      for (const t of T) {
        const v = await PV.raster.readPixel(R, t[0], t[1]), w = await o.readRasters({ window: [t[0] >> 1, t[1] >> 1, (t[0] >> 1) + 1, (t[1] >> 1) + 1], samples: [2, 0], interleave: false });
        const e = Math.max(...[0, 1, 2].map((k) => Math.abs(v[k] - t[2 + k]))); most = Math.max(most, e); if (e > 3) bad++; if (Math.abs(w[0][0] - t[7]) > 3 || Math.abs(w[1][0] - t[5]) > 3) ovr++;
        const s = await R.img.readRasters({ window: [t[0], t[1], t[0] + 1, t[1] + 1], interleave: false, stored: true }), y = 0.299 * t[2] + 0.587 * t[3] + 0.114 * t[4]; if (Math.abs(s[0][0] - y) > 3) raw++;
      }
      const c = await PV.raster.readChip(R, 1, 1, 4, 160), t = document.getElementById('checkList').innerText;
      return { n: T.length, bad, ovr, raw, most, out: [c.data[0][0], c.data[1][0], c.data[2][0], c.data[1].constructor.name].join(), old: /not the real ones/.test(t), txt: t };
    }, truth);
    await (await p.$('#rfile')).uploadFile(FX + '/ycc.tif'); await W(p, '!!PV.state.R'); await prevDone(p); await sleep(150);
    const a = await values();
    check(a.n > 30 && a.bad === 0 && a.ovr === 0 && a.raw === 0, 'the page reads the red, green and blue that GDAL reads: ' + a.n + ' places, the largest difference ' + a.most + ' of 255; the same in an overview, and the numbers of the file for a checksum');
    check(a.out === '0,0,0,Uint8Array' && !a.old, 'past the edge the image is empty and not green, and the checks have nothing to say');
    await step(p, 1); for (const [i, r] of [[0, 'Red'], [1, 'Green'], [2, 'Blue']]) await p.select('.role[data-i="' + i + '"]', r); await step(p, 0); await prevDone(p);
    const seen = await E(p, async (T) => {      // the preview stretches each band, so it keeps the order of the values and not the values
      const i = document.querySelector('#rprev img'), c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); let r = 1;
      for (let k = 0; k < 3; k++) { const a = T.map((t) => t[2 + k]), b = T.map((t) => x.getImageData(Math.floor((t[0] + 0.5) * c.width / 900), Math.floor((t[1] + 0.5) * c.height / 700), 1, 1).data[k]), m = (v) => v.reduce((q, w) => q + w, 0) / v.length, ma = m(a), mb = m(b); let ab = 0, aa = 0, bb = 0; a.forEach((v, j) => { ab += (v - ma) * (b[j] - mb); aa += (v - ma) ** 2; bb += (b[j] - mb) ** 2; }); r = Math.min(r, ab / Math.sqrt(aa * bb)); }
      return r;
    }, truth);
    check(seen > 0.97, 'the preview shows these colours (each band goes with that of GDAL, r = ' + seen.toFixed(3) + ' or more)'); await shot(p, '7_jpeg_1366');
    await step(p, 2); await (await p.$('#pfile')).uploadFile(FX + '/ycc_points.csv'); await W(p, '!!PV.state.P'); await sleep(200);
    await E(p, () => { const c = document.getElementById('pconf'); if (c) c.click(); }); await sleep(150);
    await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await W(p, 'PV.state.classes.length > 2'); await sleep(150);
    await start(p, 'jpeg-01');
    const pr = await E(p, () => ({ o: PV._test.projectObject(), typed: !!PV.share.typed(PV._test.projectObject()) }));
    check(pr.o.raster.colours === 'rgb' && pr.typed, 'the project file says that its colours are red, green and blue');
    await shut(p);
    /* the project file opened again; then the same as an earlier version wrote it, without that word */
    for (const old of [false, true]) {
      const q = await open('index.html'), o = JSON.parse(JSON.stringify(pr.o)); if (old) { delete o.raster.colours; o.version = '0.6.0'; }
      fs.writeFileSync(FX + '/ycc_project.json', JSON.stringify(o)); await (await q.$('#projFile')).uploadFile(FX + '/ycc_project.json'); await W(q, '!!document.querySelector("#s-setup.on #rfile")'); await sleep(150);
      await (await q.$('#rfile')).uploadFile(FX + '/ycc.tif'); await W(q, '!!PV.state.R'); await sleep(300);
      const v = await E(q, async (t) => ({ v: Array.from(await PV.raster.readPixel(PV.state.R, t[0], t[1])), t: document.getElementById('checkList').innerText, m: PV.raster.colourMark(PV.state.R).colours || '' }), truth[3]);
      const near = Math.max(...[0, 1, 2].map((k) => Math.abs(v.v[k] - truth[3][2 + k])));
      if (!old) check(near <= 3 && !/not the real ones/.test(v.t) && v.m === 'rgb', 'the project opened again shows the same colours (' + v.v.join(', ') + ')');
      else {
        check(near > 10 && /not the real ones/.test(v.t) && v.m === '' && !DASH.test(v.t), 'a project of 0.6.0 keeps the pictures it was made with (' + v.v.join(', ') + ' for ' + truth[3].slice(2, 5).join(', ') + '), and the checks say so');
        await E(q, () => PV.go('start')); await sleep(150); await q.click('#pathCoord'); await sleep(200); await (await q.$('#rfile')).uploadFile(FX + '/ycc.tif'); await W(q, '!!PV.state.R'); await sleep(200);
        const w = await E(q, async (t) => Array.from(await PV.raster.readPixel(PV.state.R, t[0], t[1])), truth[3]);
        check(Math.max(...[0, 1, 2].map((k) => Math.abs(w[k] - truth[3][2 + k]))) <= 3, 'and a new project with the same file has the real colours');
      }
      await shut(q);
    }
  }

  check(!errs.length, 'no error in the console' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close(); server.close(); fs.rmSync(DL, { recursive: true, force: true });
  if (opts.userDataDir) { await sleep(500); try { fs.rmSync(opts.userDataDir, { recursive: true, force: true }); } catch (e) { /* a busy file: the temporary folder goes later */ } }
  console.log(fails ? '\n' + fails + ' of ' + n + ' checks FAILED' : '\nALL PASSED: ' + n + ' checks'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
