// Point Verification: the small versions of a large GeoTIFF that the page makes itself (js/levels.js). AGPL-3.0-or-later
// Usage: node tests/e2e_levels.js                (needs puppeteer-core, Edge or Chrome, and a Python with GDAL for the test rasters)
//        PV_PARTS=1,3 node tests/e2e_levels.js   some parts only
// No network is used: the pages come from this computer (a small server on 127.0.0.1, or file://) and every other request is refused.
//   1  index.html over http: one quiet line, no question, the picture gets sharp by itself in step 1 and on the map of step 4; the
//      versions are the overviews of a copy made with "Build overviews", pixel for pixel; the images of the points and the stretch
//      are the same with and without them; the reads of the page come first; found again after a reload; Remove them; a file of the
//      same name with another date or other bytes is not taken for the first; another file opened during the work; the limit
//   2  the same from file://, where the browser gives no worker and no private file system
//   3  storage closed: in memory for the visit; no worker; a tab in the background; when it fails, the page as before, with the link
//   4  sample.html and compare.html: a map above 40 million pixels is counted, sampled and drawn without a question, with the numbers
//      and the points of the copy
//   5  the picture of step 1 fills in while the file is read; the work rests while Share copies; another tab removes what is kept;
//      "Build overviews" pressed during the work, in index.html and compare.html
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DIR = ROOT + '/tests/_shots/levels', FX = DIR + '/fixtures', PORT = 8797;
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const PARTS = (process.env.PV_PARTS || '1,2,3,4,5').split(',').map(Number);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0, oks = 0;
const check = (ok, msg) => { if (ok) oks++; else failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
const DASH = /[\u2014\u2013]/;
const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 100 });
const E = (p, e, ...a) => p.evaluate(e, ...a);

const MAKE = `
import sys, numpy as np
from osgeo import gdal, osr
gdal.UseExceptions(); d = sys.argv[1]; rng = np.random.default_rng(7)
s = osr.SpatialReference(); s.ImportFromEPSG(32635); wkt = s.ExportToWkt()
def write(name, a, nodata, opts, t):
    a = a if a.ndim == 3 else a[None]
    ds = gdal.GetDriverByName('GTiff').Create(d + '/' + name, a.shape[2], a.shape[1], a.shape[0], t, opts)
    ds.SetProjection(wkt); ds.SetGeoTransform((400000, 1, 0, 4330000, 0, -1))
    for i in range(a.shape[0]):
        ds.GetRasterBand(i + 1).WriteArray(a[i])
        if nodata is not None: ds.GetRasterBand(i + 1).SetNoDataValue(nodata)
    ds = None
def image(h, w, nb, lo, hi):
    y, x = np.mgrid[0:h, 0:w]; out = []
    for b in range(nb):
        v = np.sin(x / (90.0 + 30 * b)) * np.cos(y / (70.0 + 20 * b)) * 0.5 + 0.5
        out.append(lo + (hi - lo) * (0.85 * v + 0.15 * rng.random((h, w))))
    return np.stack(out)
a = image(2500, 3100, 4, 200, 9000).astype(np.uint16); a[:, :700, :500] = 0
write('image.tif', a, 0, ['TILED=YES', 'BLOCKXSIZE=256', 'BLOCKYSIZE=256', 'PHOTOMETRIC=MINISBLACK'], gdal.GDT_UInt16)
b = image(2000, 1800, 3, 1, 250).astype(np.uint8)
write('second.tif', b, None, ['COMPRESS=LZW', 'PHOTOMETRIC=RGB'], gdal.GDT_Byte)
c = image(5200, 5600, 4, 200, 9000).astype(np.uint16)
write('slow.tif', c, 0, ['TILED=YES', 'COMPRESS=DEFLATE', 'PHOTOMETRIC=MINISBLACK'], gdal.GDT_UInt16)
m = np.kron(rng.choice(np.array([1, 2, 3, 4, 5, 6]), (300, 350), p=[.4, .25, .15, .1, .07, .03]), np.ones((20, 20))).astype(np.uint8)
n = rng.random(m.shape) < 0.08; m[n] = rng.integers(1, 7, int(n.sum())); m[:900, :1300] = 0
write('map.tif', m, 0, ['COMPRESS=LZW', 'PHOTOMETRIC=MINISBLACK'], gdal.GDT_Byte)
`;

const server = http.createServer((q, s) => {
  const f = ROOT + decodeURIComponent(q.url.split('?')[0]);
  fs.readFile(f, (e, b) => {
    if (e || !f.startsWith(ROOT)) { s.writeHead(404); s.end(); return; }
    s.writeHead(200, { 'cache-control': 'no-store', 'content-type': /\.js$/.test(f) ? 'text/javascript' : /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.css$/.test(f) ? 'text/css' : 'application/octet-stream' }); s.end(b);
  });
});

(async () => {
  fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(FX, { recursive: true });
  fs.writeFileSync(DIR + '/make.py', MAKE);
  execFileSync(PY, ['-I', DIR + '/make.py', FX], { encoding: 'utf8' });
  fs.writeFileSync(DIR + '/points.csv', 'point_id,x,y,crs\n' + Array.from({ length: 12 }, (_, i) => 'P' + (i + 1) + ',' + (400650 + i * 190) + ',' + (4329100 - i * 120) + ',EPSG:32635').join('\n') + '\n');
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, protocolTimeout: 600000, defaultViewport: { width: 1366, height: 768 } });
  const errs = [], HTTP = 'http://localhost:' + PORT + '/', FILE = 'file:///' + ROOT + '/';
  async function open(page, base, before) {
    const p = await browser.newPage(); p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errs.push('console: ' + m.text()); });
    if (before) await p.evaluateOnNewDocument(before);
    await p.setRequestInterception(true);
    p.on('request', (r) => (/^(file|data|blob):/.test(r.url()) || r.url().startsWith(HTTP) ? r.continue() : r.abort('blockedbyclient')));
    await p.goto(base + page);
    await E(p, () => localStorage.setItem('pv1:basemap', 'none'));
    await p.reload();
    if (page === 'index.html') { await p.click('#pathCoord'); await p.waitForSelector('#rfile'); }
    return p;
  }
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(200); };
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png' });
  const send = async (p, sel, file) => (await p.$(sel)).uploadFile(file);
  const send2 = async (p, sel, files) => (await p.$(sel)).uploadFile(...files);
  const own = 'PV.state.R && PV.state.R.own && PV.state.R.own.state';
  const line = (p) => E(p, () => [...document.querySelectorAll('.pv-lev')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()).join('|'));
  /* the page notes which states its raster went through, and what the line said */
  const watch = (p) => E(p, () => { window.__seen = []; window.__lines = []; clearInterval(window.__w); window.__w = setInterval(() => { const R = PV.state.R, s = R && R.own ? R.own.state : '-', l = document.querySelector('.pv-lev'); if (__seen[__seen.length - 1] !== s) __seen.push(s); if (l && l.innerText) __lines.push(l.innerText); }, 10); });
  /* the levels against the overviews of a copy, every band and every pixel */
  const asCopy = (p, get, kind) => E(p, async (get, kind) => {
    const R = (0, eval)(get), c = await PV.overviews.build(R, { kind, check: false }), Q = await PV.raster.open(new File([c.blob], 'copy.tif')), out = [];
    for (const l of R.own.levels) {
      const w = l.img.getWidth(), h = l.img.getHeight(), m = Q.ovr.find((o) => o.img.getWidth() === w && o.img.getHeight() === h);
      if (!m) { out.push(w + 'x' + h + ' missing'); continue; }
      const a = await l.img.readRasters({ interleave: false }), d = await m.img.readRasters({ interleave: false }); let bad = 0;
      a.forEach((x, b) => { for (let i = 0; i < x.length; i++) if (!Object.is(x[i], d[b][i])) bad++; });
      out.push(w + 'x' + h + 'x' + a.length + ':' + bad);
    }
    return { all: out, method: c.method };
  }, get, kind);
  /* what a project depends on: the stretch, and the images of points at every zoom level */
  const numbers = (p) => E(p, async () => {
    const R = PV.state.R, sum = async (a) => PV.sha256(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength)), out = [];
    const s = await PV.raster.sampleImage(R); out.push(s.how); for (const b of s.samples) out.push(await sum(Float64Array.from(b)));
    for (const m of [2, 1, 0.5, 0.25, 0.125, 0.0625]) { const c = await PV.raster.readChip(R, 1400, 1200, m, 160); out.push(m + ' ' + c.source + ' ' + c.n + ' ' + (await Promise.all(Array.from(c.data, (a) => sum(a)))).join()); }
    return out;
  });
  const both = [];

  for (const [part, base, where] of [[1, HTTP, 'http'], [2, FILE, 'file']]) {
    if (!PARTS.includes(part)) continue;
    console.log('--- ' + part + '. index.html from ' + where + '://');
    let p = await open('index.html', base);
    /* the numbers of the page without any small version */
    await E(p, () => { window.__need = PV.levels.need; });
    await watch(p); await send(p, '#rfile', FX + '/image.tif');
    await W(p, own + ' === "ready"'); await sleep(400);
    const a = await E(p, () => ({ seen: __seen, lines: [...new Set(__lines)], R: PV.state.R.own, kept: PV.state.R.own.kept, n: PV.state.R.own.levels.map((l) => l.img.getWidth() + 'x' + l.img.getHeight()), ovr: PV.state.R.ovr.length, prev: document.querySelector('#rprev').innerText.replace(/\s+/g, ' '), pic: !!document.querySelector('#rprev canvas, #rprev img'), checks: document.body.innerText }));
    check(a.seen.join().endsWith('look,work,ready') && a.kept && a.ovr === 0, 'opened, the versions are made and kept without a question (' + a.seen.join(' > ') + ')');
    check(a.n.join() === '1550x1250,775x625,388x313,194x157', 'the versions: ' + a.n.join(', '));
    check(a.lines.every((l) => /^(Preparing a sharper picture of this image in the background… \d+ %\. You can go on\.|Small versions of this file are kept in this browser \(\d+ MB\), so that it opens faster next time\. Remove them)$/.test(l)), 'one quiet line: "' + a.lines[0] + '" ... "' + a.lines[a.lines.length - 1] + '"');
    check(a.pic && /True colour|small version/.test(a.prev) && /small version 1\/\d/.test(a.prev) && !/coarse/.test(a.prev), 'the preview: "' + a.prev + '"');
    check(/No overviews\s+None are needed/.test(a.checks) && !/gdaladdo/.test(a.checks), 'the check asks for nothing');
    check(await E(p, () => { const b = document.querySelector('[data-pv-ovr="image"]'); return !!b && b.offsetParent !== null && /for ArcGIS or QGIS\. This page does not need it\./.test(b.parentElement.innerText); }), '"Build overviews" stays as a link for ArcGIS or QGIS');
    check(!DASH.test(a.checks), 'no long dash in the text of the page');
    await shot(p, part + '_step1');
    const same = await asCopy(p, 'PV.state.R', 'image');
    check(same.method === 'average' && same.all.length === 4 && same.all.every((s) => /x4:0$/.test(s)), 'every pixel as in a copy made with "Build overviews": ' + same.all.join(', '));

    /* the numbers of a project: with the versions, and with none */
    const w1 = await numbers(p);
    const w0 = await E(p, () => { PV.state.R.__own = PV.state.R.own; PV.state.R.own = null; }).then(() => numbers(p));
    await E(p, () => { PV.state.R.own = PV.state.R.__own; });
    check(w1.length > 7 && JSON.stringify(w0) === JSON.stringify(w1), 'the stretch and the images of the points are the same with and without them (' + w1.length + ' checksums)');
    both.push(JSON.stringify(w1));

    /* step 4 */
    await step(p, 2); await send(p, '#pfile', DIR + '/points.csv'); await W(p, 'PV.state.built && PV.state.crsConfirmed');
    await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await sleep(300);
    if (await E(p, '!!PV.state.map')) {
      await W(p, 'PV.state.map.status().overlay !== "building"', 60000);
      const m = await E(p, () => ({ o: PV.state.map.status().overlay, note: document.querySelector('.pvmap-note') ? document.querySelector('.pvmap-note').innerText.replace(/\s+/g, ' ') : '' }));
      check(m.o === 'on' || m.o === 'ready' || m.o === 'shown' ? !/coarse|Build overviews|gdaladdo|outline/.test(m.note) : false, 'the map of step 4 shows the image (' + m.o + '): "' + m.note.slice(0, 120) + '"');
      await shot(p, part + '_step4');
    } else check(false, 'the map of step 4 opened');
    await p.close();

    /* found again */
    p = await open('index.html', base);
    await watch(p); await send(p, '#rfile', FX + '/image.tif'); await W(p, own + ' === "ready"'); await sleep(200);
    const again = await E(p, () => ({ seen: __seen.join(' > '), kept: PV.state.R.own.kept }));
    check(!/work/.test(again.seen) && again.kept, 'opened again after a reload: found, not made again (' + again.seen + ')');
    check((await asCopy(p, 'PV.state.R', 'image')).all.every((s) => /:0$/.test(s)), 'and still the pixels of the copy');
    /* the same name, other bytes or another date */
    const alt = async (how) => { const f = DIR + '/' + how + '/image.tif'; fs.mkdirSync(path.dirname(f), { recursive: true }); const b = fs.readFileSync(FX + '/image.tif'); if (how === 'bytes') b[b.length - 100] ^= 255; fs.writeFileSync(f, b); const t = fs.statSync(FX + '/image.tif').mtime; if (how === 'bytes') fs.utimesSync(f, t, t); else fs.utimesSync(f, new Date(+t + 60000), new Date(+t + 60000)); return f; };
    for (const how of ['date', 'bytes']) {
      const f = await alt(how);
      await watch(p); await send(p, '#rfile', f); await W(p, own + ' === "work" || (' + own + ' === "ready" && window.__seen.includes("work"))', 60000).then(() => true, () => false);
      await W(p, own + ' === "ready"');
      check(/work/.test((await E(p, '__seen')).join()), 'the same name with ' + (how === 'date' ? 'another date' : 'other bytes') + ': made anew, the old one is not taken');
    }
    /* Remove them */
    await W(p, () => !!document.querySelector('[data-pv-levdel]'));
    const size = () => E(p, async () => (await (await PV.levels._.store()).list()).length);
    const n0 = await size(); await p.click('[data-pv-levdel]'); await sleep(600);
    check(n0 === 3 && (await size()) === 2 && !(await E(p, () => !!document.querySelector('[data-pv-levdel]'))) && (await E(p, own)) === 'ready', '"Remove them": ' + n0 + ' files kept, then ' + (await size()) + '; the picture on screen stays');
    /* the limit: the one not used for longest goes first */
    const lim = await E(p, async () => { const s = await PV.levels._.store(), l = await s.list(), keep = PV.levels.LIMIT; localStorage.setItem('pv1:levels', JSON.stringify({ [l[0].key]: 1, [l[1].key]: 2 })); PV.levels.LIMIT = l[1].bytes + 5e5; const f = await PV.levels._.keep('abc', new Blob([new Uint8Array(4e5)])); const k = (await s.list()).map((x) => x.key), r = { ok: !!f, first: k.includes(l[0].key), second: k.includes(l[1].key), n: k.length }; const big = await PV.levels._.keep('def', new Blob([new Uint8Array(l[1].bytes + 6e5)])); r.big = !!big; r.after = (await s.list()).length; PV.levels.LIMIT = keep; await PV.levels._.drop('abc'); return r; });
    check(lim.ok && !lim.first && lim.second && lim.n === 2 && !lim.big && lim.after === 2, 'the limit: the oldest goes for a new one, one larger than the limit is not kept and pushes nobody out');

    /* another file during the work, and the reads of the page first */
    await watch(p); await send(p, '#rfile', FX + '/slow.tif'); await W(p, own + ' === "work"', 60000);
    const pr = await E(p, async () => { const R = PV.state.R, j = PV.levels._.job(), t = [], f = []; for (let i = 0; i < 6; i++) { const s = performance.now(), f0 = j.f; await PV.raster.readChip(R, 500 + 700 * i, 900 + 500 * i, 0.25, 160); t.push(Math.round(performance.now() - s)); f.push(+(j.f - f0).toFixed(3)); } return { t, f, held: !!j.held, state: R.own && R.own.state }; });
    check(pr.t.every((t) => t < 3000), 'images of points are read during the work: ' + pr.t.join(', ') + ' ms' + (where === 'http' ? ', the worker waits' : ''));
    if (where === 'http') check(pr.held || pr.state === 'ready', 'the worker was told to wait');
    const wasWork = (await E(p, own)) === 'work';
    await E(p, () => { window.__R1 = PV.state.R; });
    await send(p, '#rfile', FX + '/second.tif'); await W(p, 'PV.state.R && PV.state.R.name === "second.tif" && PV.state.R.own && PV.state.R.own.state === "ready"');
    check(wasWork && (await E(p, '!window.__R1.own && !PV.levels._.job()')) && (await E(p, 'PV.state.R.own.levels[0].img.getSamplesPerPixel()')) === 3, 'another file opened during the work: the first is given up, the second gets its own');
    await p.close();
  }
  if (both.length === 2) check(both[0] === both[1], 'the numbers are the same from http and from file');

  if (PARTS.includes(3)) {
    console.log('--- 3. no storage, no worker');
    let p = await open('index.html', HTTP, () => { StorageManager.prototype.getDirectory = () => Promise.reject(new DOMException('no', 'SecurityError')); IDBFactory.prototype.open = () => { throw new DOMException('no', 'SecurityError'); }; });
    await watch(p); await send(p, '#rfile', FX + '/image.tif'); await W(p, own + ' === "ready"'); await sleep(300);
    check(!(await E(p, 'PV.state.R.own.kept')) && (await line(p)) === '' && /small version 1\//.test(await E(p, () => document.querySelector('#rprev').innerText)), 'storage closed: in memory for the visit, the preview is sharp, the line is gone');
    await p.close();
    p = await open('index.html', HTTP, () => { window.Worker = function () { throw new Error('no workers'); }; });
    await watch(p); await send(p, '#rfile', FX + '/second.tif'); await W(p, own + ' === "ready"');
    check(true, 'no worker: the page makes them itself');
    await p.close();
    p = await open('index.html', FILE);
    { const q = await browser.newPage(); await q.goto('about:blank'); await send(p, '#rfile', FX + '/slow.tif'); await q.bringToFront(); const t0 = Date.now(); let st = ''; while (!/ready|none/.test(st) && Date.now() - t0 < 60000) { await sleep(500); st = await E(p, own) || ''; } check(st === 'ready' && (await E(p, 'document.hidden')), 'from file://, in a tab nobody looks at: the work goes on (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)'); await q.close(); }
    await p.close();
    p = await open('index.html', HTTP);
    await E(p, () => { PV.overviews.build = () => Promise.reject(new Error('test')); window.Worker = function () { throw new Error('no workers'); }; console.warn = () => {}; });
    await send(p, '#rfile', DIR + '/fail.tif').catch(() => {});
    fs.writeFileSync(DIR + '/fail.tif', fs.readFileSync(FX + '/image.tif'));
    await send(p, '#rfile', DIR + '/fail.tif'); await W(p, own + ' === "none"'); await sleep(500);
    const f = await E(p, () => ({ t: document.body.innerText, link: !!document.querySelector('[data-pv-ovr="image"]'), lev: document.querySelector('.pv-lev') ? document.querySelector('.pv-lev').innerText : '' }));
    check(f.link && f.lev === '' && /No overviews/.test(f.t) && !/None are needed/.test(f.t), 'when they cannot be made: the page as before, with the warning and the link');
    await p.close();
  }

  if (PARTS.includes(4)) {
    console.log('--- 4. a classified map above 40 million pixels');
    const draw = async (p) => {
      await step(p, 5); await p.$eval('#seed', (e) => { e.value = '4242'; e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(200);
      await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || PV.smpState.draw.state === "error"', 600000);
      if (await p.$('#sfew')) await p.click('#sfew');
      await W(p, '!!PV.smpState.out', 60000).catch(() => {});
      return E(p, () => ({ st: PV.smpState.draw.state, csv: PV.smpState.out && PV.smpState.out.csv, rec: PV.smpState.out && PV.smpState.out.json }));
    };
    const areas = (p) => E(p, () => ({ st: PV.smpState.areaState, level: PV.smpState.grid && PV.smpState.grid.level, own: PV.smpState.grid && PV.smpState.grid.own, cls: JSON.stringify(PV.smpState.classes.map((c) => { const o = {}; for (const k in c) if (typeof c[k] !== 'object') o[k] = c[k]; return o; })), count: JSON.stringify(PV.smpState.grid && Array.from(PV.smpState.grid.count)) }));
    const res = {};
    for (const [base, where] of [[HTTP, 'http'], [FILE, 'file']]) {
      const p = await open('sample.html', base);
      await E(p, () => { window.__txt = new Set(); setInterval(() => { document.querySelectorAll('.pv-lev').forEach((e) => { if (e.innerText) __txt.add(e.innerText.replace(/\d+/g, 'N')); }); if (document.querySelector('#stepBody .note.fail')) __txt.add('FAIL NOTE'); }, 15); });
      await send(p, '#mfile', FX + '/map.tif'); await W(p, 'PV.smpState.areaState === "done" || PV.smpState.areaState === "toolarge" || PV.smpState.areaState === "error"', 300000); await sleep(400);
      res[where] = await areas(p);
      const t = await E(p, () => ({ txt: [...__txt], body: document.body.innerText }));
      check(res[where].st === 'done' && res[where].own && !t.txt.includes('FAIL NOTE') && t.txt.some((x) => /^Reading this large map once, to count its classes… N %$/.test(x)), where + ': counted without a question, on ' + res[where].level + ' ("' + t.txt.join('", "') + '")');
      check(!/Add overviews|open it again|Press Build/.test(t.body) && !DASH.test(t.body), where + ': nothing asks for a copy, no long dash');
      await shot(p, '4_sample_' + where);
      if (where === 'http') {
        const same = await asCopy(p, 'PV.smpState.map.R', 'map');
        check(same.method === 'mode' && same.all.every((s) => /:0$/.test(s)), 'every pixel as in the copy: ' + same.all.join(', '));
        /* the copy on disk, for the next page */
        const b64 = await E(p, async () => { const c = await PV.overviews.build(PV.smpState.map.R, { kind: 'map', check: false }), u = new Uint8Array(await c.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); });
        fs.writeFileSync(DIR + '/map_copy.tif', Buffer.from(b64, 'base64'));
      }
      res[where].draw = await draw(p);
      await p.close();
    }
    let p = await open('sample.html', HTTP);
    await send(p, '#mfile', DIR + '/map_copy.tif'); await W(p, 'PV.smpState.areaState === "done"', 300000);
    const c = await areas(p); c.draw = await draw(p); await p.close();
    check(!c.own && c.count === res.http.count && c.count === res.file.count && c.cls === res.http.cls && c.cls === res.file.cls, 'the classes and their areas are those of the copy, from http and from file');
    check(c.draw.st === 'done' && !!c.draw.csv && c.draw.csv === res.http.draw.csv && c.draw.csv === res.file.draw.csv, 'the same seed gives the same points as on the copy (' + (c.draw.csv || '').trim().split('\n').length + ' lines)');
    fs.writeFileSync(DIR + '/rec_own.json', res.http.draw.rec || ''); fs.writeFileSync(DIR + '/rec_copy.json', c.draw.rec || '');

    /* compare.html */
    const cmp = {}, user = {}; let busyLine = '';
    fs.writeFileSync(DIR + '/points_copy.csv', c.draw.csv || '');
    for (const [name, file] of [['own', FX + '/map.tif'], ['copy', DIR + '/map_copy.tif']]) {
      p = await open('compare.html', HTTP);
      if (name === 'own') await E(p, async () => { const l = await (await PV.levels._.store()).list(); window.__had = l.length; for (const x of l) await PV.levels._.drop(x.key); const O = Worker; window.Worker = class extends O { postMessage(m, t) { if (m && m.k === 'go') setTimeout(() => super.postMessage(m), 8000); else super.postMessage(m, t); } }; });     // a slow start
      await send(p, '#mfile', file); await W(p, 'PV.cmpState.map', 180000);
      /* as a user: the record and the labels, then step 5 at once, while the versions are still being made */
      await step(p, 1); await send2(p, '#lfile', [DIR + '/rec_copy.json', DIR + '/points_copy.csv']); await sleep(400);
      await step(p, 4);
      await E(p, () => { const r = document.getElementById('dstrat'); if (r && !r.checked) r.click(); }); await sleep(150);
      await E(p, () => { const r = document.getElementById('acomp'); if (r) r.click(); }); await sleep(150);
      if (!(await E(p, 'PV.cmpState.areasState === "running" || !!PV.cmpState.areas'))) await p.click('#areasBtn');
      if (name === 'own') { busyLine = await line(p); }
      await W(p, 'PV.cmpState.areasState !== "running" && PV.cmpState.areasState !== "idle"', 180000);
      user[name] = await E(p, async () => { const S = PV.cmpState; await PV._cmp.ensureFigure(); return { st: S.areasState, src: S.areaSource, by: JSON.stringify(S.areas && S.areas.byCode), png: S.fig && S.fig.png, why: S.fig && S.fig.why }; });
      await step(p, 0);
      const t = await E(p, () => document.querySelector('#stepBody').innerText);
      check(!/gdaladdo|too large/.test(t), name + ': step 1 of compare.html asks for nothing');
      if (name === 'own') await shot(p, '4_compare');
      cmp[name] = await E(p, async () => { const S = PV.cmpState, A = await PV.mapclass.rasterAreas(S.map, S.mapCrs, () => {}); return JSON.stringify(A, (k, v) => (v instanceof Map ? [...v] : /own|level/.test(k) ? undefined : v)); });
      await p.close();
    }
    check(/^Reading this large map once/.test(busyLine) && user.own.st === 'done' && user.copy.st === 'done' && user.own.by && user.own.by === user.copy.by, 'step 5 measures them without a question ("' + busyLine + '"), with the result of the copy');
    check(!!user.own.png && user.own.png === user.copy.png, 'the map figure of the report is the same picture as from the copy (' + Math.round((user.own.png || '').length / 1000) + ' KB)' + (user.own.why || ''));
    check(cmp.own.length > 20 && cmp.own === cmp.copy, 'compare.html: the areas of the classes are those of the copy');
  }

  if (PARTS.includes(5)) {
    console.log('--- 5. during the work');
    const DL = DIR + '/downloads'; fs.mkdirSync(DL, { recursive: true });
    const cdp = await browser.target().createCDPSession(); await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
    for (const [base, where] of [[HTTP, 'http'], [FILE, 'file']]) {
      const p = await open('index.html', base), q = await open('index.html', base);
      await E(q, () => PV.levels.clear()); await p.bringToFront();
      await E(p, () => { window.__cap = []; window.__pct = 0; window.__w5 = setInterval(() => { const c = document.querySelector('#rprev'), t = c ? c.innerText.replace(/\s+/g, ' ') : ''; if (t && __cap[__cap.length - 1] !== t) __cap.push(t); const m = /(\d+) %/.exec((document.querySelector('.pv-lev') || {}).innerText || ''); if (m) __pct = Math.max(__pct, +m[1]); }, 30); });
      await send(p, '#rfile', FX + '/slow.tif'); await W(p, own + ' === "work" && PV.levels._.job() && PV.levels._.job().f > 0', 60000);
      await E(p, () => { PV.share._U.busy = 'Copying the image'; }); await sleep(1500);
      const f = [await E(p, () => PV.levels._.job().f), await sleep(1500), await E(p, () => PV.levels._.job().f)];
      check(f[0] === f[2] && f[0] < 1, where + ': the work rests while Share copies the file (' + f[0].toFixed(2) + ')');
      await E(p, () => { PV.share._U.busy = ''; });
      await W(p, own + ' === "ready"'); await sleep(500);
      const c = await E(p, () => ({ cap: __cap, pct: __pct }));
      check(c.cap.some((t) => /from the part of the image read so far\. A sharper one is on its way\./.test(t)) && /small version 1\//.test(c.cap[c.cap.length - 1]), where + ': the picture fills in while the file is read: "' + c.cap.join('" > "') + '"');
      check(c.pct >= 90, where + ': the percentage goes up to the end (' + c.pct + ' % seen last)');
      /* what is kept goes, in another tab: this one goes on */
      await E(q, () => PV.levels.clear()); const left = await E(q, async () => (await (await PV.levels._.store()).list()).length);
      await step(p, 2); await send(p, '#pfile', DIR + '/points.csv'); await W(p, 'PV.state.built'); await step(p, 3); await W(p, 'PV.state.map && !/building/.test(PV.state.map.status().overlay)', 60000); await sleep(300);
      const n = await E(p, () => PV.state.map.status().overlay + ' ' + document.querySelector('.pvmap-note').innerText.replace(/\s+/g, ' '));
      check(left === 0 && /^ready.*small version/.test(n), where + ': removed in another tab, the map of step 4 is still drawn here: "' + n.slice(0, 90) + '"');
      await q.close(); await p.close();
    }
    /* "Build overviews" while the page makes its own */
    let p = await open('index.html', HTTP);
    await E(p, () => { const O = Worker; window.Worker = class extends O { postMessage(m, t) { if (m && m.k === 'go' && m.show) setTimeout(() => { try { super.postMessage(m); } catch (e) { /* ended */ } }, 6000); else super.postMessage(m, t); } }; });     // a slow start
    await send(p, '#rfile', FX + '/second.tif'); await W(p, own + ' === "work"', 60000); await W(p, () => !!document.querySelector('[data-pv-ovr="image"]'));
    await p.click('[data-pv-ovr="image"]'); await W(p, 'PV.state.R && PV.state.R.ovr.length > 0', 120000); await sleep(400);
    let t = await E(p, () => ({ job: !!PV.levels._.job(), lev: (document.querySelector('.pv-lev') || {}).innerText, prev: document.querySelector('#rprev').innerText.replace(/\s+/g, ' ') }));
    check(!t.job && !t.lev && /overview 1\/|full image/.test(t.prev), '"Build overviews" during the work: the copy is open and the work for the file has ended ("' + t.prev + '")');
    await p.close();
    p = await open('compare.html', HTTP);
    await E(p, async () => { await PV.levels.clear(); const O = Worker; window.Worker = class extends O { postMessage(m, t) { if (m && m.k === 'go' && m.kind === 'map') setTimeout(() => { try { super.postMessage(m); } catch (e) { /* ended */ } }, 60000); else super.postMessage(m, t); } }; });
    await send(p, '#mfile', FX + '/map.tif'); await W(p, 'PV.cmpState.map && PV.cmpState.map.R.own && PV.cmpState.map.R.own.state === "work"', 60000);
    await step(p, 4); await E(p, () => { const r = document.getElementById('dstrat'); if (r && !r.checked) r.click(); }); await sleep(150); await E(p, () => { const r = document.getElementById('acomp'); if (r) r.click(); }); await sleep(150);
    if (!(await E(p, 'PV.cmpState.areasState === "running"'))) await p.click('#areasBtn');
    await E(p, () => PV.overviews.start('map')); await W(p, 'PV.cmpState.map.R.ovr.length > 0', 120000); await W(p, 'PV.cmpState.areasState !== "running" && !PV.overviews._UI.busy', 60000);
    t = await E(p, () => ({ st: PV.cmpState.areasState, job: !!PV.levels._.job() }));
    check(t.st === 'done' && !t.job, 'compare.html: a copy built while the areas wait for the small versions: they are measured on the copy (' + t.st + ')');
    await p.close();
    /* "Delete all" on the start page */
    p = await open('index.html', HTTP);
    const kept = () => E(p, async () => (await (await PV.levels._.store()).list()).length);
    await E(p, async () => { await PV.levels._.keep('abc', new Blob([new Uint8Array(1000)])); localStorage.setItem('pv1:0123456789abcdef:interp-01', JSON.stringify({ P1: { label: 'x', ts: '2026-12-27T10:00:00Z' } })); });
    await p.reload(); await W(p, () => !!document.getElementById('delAll')); const k0 = await kept();
    await E(p, () => document.getElementById('delAll').click()); await sleep(200); await E(p, () => document.querySelector('[data-yes]').click()); await sleep(800);
    check(k0 > 0 && (await kept()) === 0, '"Delete all" on the start page removes the small versions too (' + k0 + ')');
    await p.close(); fs.rmSync(DL, { recursive: true, force: true });
  }

  check(!errs.length, 'no error in any page' + (errs.length ? ': ' + [...new Set(errs)].join(' | ').slice(0, 400) : ''));
  await browser.close(); server.close();
  for (const f of ['slow.tif', 'image.tif', 'second.tif', 'map.tif']) fs.rmSync(FX + '/' + f, { force: true });
  for (const d of ['date', 'bytes']) fs.rmSync(DIR + '/' + d, { recursive: true, force: true });
  for (const f of ['fail.tif', 'map_copy.tif']) fs.rmSync(DIR + '/' + f, { force: true });
  console.log('\n' + oks + ' ok, ' + failures + ' fail');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
