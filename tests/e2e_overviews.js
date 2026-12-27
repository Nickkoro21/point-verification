// Point Verification: "Build overviews" (js/overviews.js), a copy of a GeoTIFF with overviews and statistics. AGPL-3.0-or-later
// Usage: node tests/e2e_overviews.js                 (needs puppeteer-core, Edge or Chrome, and a Python with GDAL for the test rasters)
//        node tests/e2e_overviews.js big <raster.tif> [image|map] [folder]    time and memory of one large raster
// No network is used (every request that is not a local file is refused) and nothing reaches api.anthropic.com.
//   0  js/overviews.js in Node: the levels of gdaladdo, the SHA-256 in pieces, the statistics (also a large mean, and
//      STATISTICS_VALID_PERCENT as GDAL writes it), C's %g, NoData rules
//   1  index.html: the link where a raster has no overviews (step 1, the checks, the map of step 4), files the page does
//      not copy, Cancel, progress while the page stays responsive, the download, the page going on with the copy (band
//      roles, coordinate system and views kept), the original file unchanged, the copy as the raster of a project; since
//      the review of 0.4.4: a failed copy said under the link with the command (not in the checks), the command in the
//      checks for a file the page cannot copy (also Zstandard), another file opened while a copy is built
//   2  every test image through the link of index.html
//   3  sample.html: a map above 40 million pixels without overviews, the command kept above the size limit, the copy,
//      a sample drawn on it and its record with the pixel checksum
//   4  compare.html: the original map, the copy and a changed map against that record; the areas measured after the build
//   5  the small test maps (mode), built in the page
//   6  compare.html, Resolve disagreements: the raster without overviews, the copy checked against the project
// Every pair (file, copy) is listed in tests/_shots/overviews/manifest.json for tests/overviews_gdal_check.py.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { execFileSync, execFile } = require('child_process');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = ROOT + '/tests/_shots', DIR = OUT + '/overviews', FX = DIR + '/fixtures', DL = DIR + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
const sha256 = (f) => { const h = crypto.createHash('sha256'), fd = fs.openSync(f, 'r'), b = Buffer.alloc(1 << 22); for (let n; (n = fs.readSync(fd, b, 0, b.length, null)) > 0;) h.update(b.subarray(0, n)); fs.closeSync(fd); return h.digest('hex'); };
const DASH = /[\u2014\u2013]/;                               // no long dash in any text a person reads
const NOTE = 'to save a copy that has them, with statistics. Your file stays as it is.';

/* ---------------- the large raster: time and memory ---------------- */
async function big(file, kind, outDir) {
  file = path.resolve(file).replace(/\\/g, '/'); outDir = path.resolve(outDir || DIR + '/big').replace(/\\/g, '/');
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) if (/_ovr( \(\d+\))?\.tif$|\.crdownload$/.test(f)) fs.rmSync(outDir + '/' + f);   // the copies of an earlier run of this measurement
  const sha0 = sha256(file);
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, protocolTimeout: 3600000, args: [], defaultViewport: { width: 1366, height: 768 } });
  const p = await browser.newPage(); p.setDefaultNavigationTimeout(120000);
  p.on('pageerror', (e) => console.log('pageerror: ' + e.message));
  const cdp = await p.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: outDir.replace(/\//g, '\\') });
  await p.setRequestInterception(true); p.on('request', (r) => (/^(file|data|blob):/.test(r.url()) ? r.continue() : r.abort('blockedbyclient')));
  await p.goto('file:///' + ROOT + (kind === 'map' ? '/sample.html' : '/index.html'));
  /* the memory of the browser and its processes (working set), every second */
  const pid = browser.process().pid; let peak = 0, base = 0, stop = false; const series = [];
  const sample = () => new Promise((res) => execFile('powershell', ['-NoProfile', '-Command', "$all = Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\"; $ids = @(" + pid + "); $n = 0; while ($n -ne $ids.Count) { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | Sort-Object -Unique) }; ($all | Where-Object { $ids -contains $_.ProcessId } | Measure-Object WorkingSetSize -Sum).Sum"], (e, out) => res(e ? 0 : +String(out).trim() || 0)));
  base = await sample();
  const loop = (async () => { while (!stop) { const v = await sample(); if (v) { series.push(v); if (v > peak) peak = v; } await sleep(1000); } })();
  if (kind !== 'map') await p.click('#pathCoord');
  const t0 = Date.now();
  await (await p.$(kind === 'map' ? '#mfile' : '#rfile')).uploadFile(file);
  const HOST = kind === 'map' ? 'map' : 'image';
  await p.waitForFunction(kind === 'map' ? '(PV.smpState.map && PV.smpState.areaState !== "running" && PV.smpState.areaState !== "idle") || PV.smpState.mapErr' : '!!PV.state.R || PV.state.rasterErr', { timeout: 600000, polling: 250 });
  const info = await p.evaluate((kind) => { const R = kind === 'map' ? PV.smpState.map.R : PV.state.R; return { W: R.W, H: R.H, nb: R.nb, dtype: R.dtype, size: R.size, tiled: R.tiled, tile: [R.tileW, R.tileH], comp: R.compression, why: PV.overviews.refusal(R), nodata: R.nodata }; }, kind);
  console.log('raster: ' + info.W + ' x ' + info.H + ', ' + info.nb + ' band(s), ' + info.dtype + ', ' + (info.size / 1e9).toFixed(3) + ' GB on disk, ' + (info.tiled ? 'tiles ' + info.tile.join(' x ') : 'strips') + ', ' + info.comp + ', NoData ' + info.nodata + '; opened in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  if (info.why) { console.log('the page does not offer the copy: ' + info.why); stop = true; await loop; await browser.close(); return 1; }
  await p.evaluate(() => { window.__beat = []; window.__prog = []; window.__heap = 0; let last = performance.now();
    window.__iv = setInterval(() => { const t = performance.now(); window.__beat.push(t - last); last = t; const U = PV.overviews._UI; window.__prog.push([Math.round(t), U.text, +U.f.toFixed(4)]); if (performance.memory && performance.memory.usedJSHeapSize > window.__heap) window.__heap = performance.memory.usedJSHeapSize; }, 50); });
  const t1 = Date.now();
  await p.click('[data-pv-ovr="' + HOST + '"]');
  await p.waitForFunction('!PV.overviews._UI.busy', { timeout: 3600000, polling: 500 });
  const t2 = Date.now();
  const r = await p.evaluate(() => { clearInterval(window.__iv); const U = PV.overviews._UI, o = U.last || {}; const b = window.__beat.slice().sort((x, y) => x - y);
    const firstCheck = window.__prog.find((x) => x[1] === 'Checking the copy'), start = window.__prog.find((x) => x[1] === 'Building overviews');
    const gaps = (text) => { const g = []; for (let i = 1; i < window.__prog.length; i++) if (window.__prog[i][1] === text && window.__prog[i - 1][1] === text) g.push(window.__prog[i][0] - window.__prog[i - 1][0]); g.sort((x, y) => x - y); return g.length ? { n: g.length, median: g[Math.floor(g.length / 2)], p99: g[Math.floor(g.length * 0.99)], max: g[g.length - 1] } : null; };
    return { err: U.err, gapsBuild: gaps('Building overviews'), gapsCheck: gaps('Checking the copy'), helpers: o.helpers, name: o.name, bytes: o.bytes, ms: o.ms, method: o.method, sizes: o.sizes, sha: o.contentSha, checked: o.checked, stats: o.stats, maxGap: b[b.length - 1], p99: b[Math.floor(b.length * 0.99)], median: b[Math.floor(b.length / 2)], beats: b.length, heap: window.__heap,
      buildMs: firstCheck && start ? firstCheck[0] - start[0] : null, checkMs: firstCheck ? window.__prog[window.__prog.length - 1][0] - firstCheck[0] : null }; });
  if (r.err || !r.name) { console.log('FAIL: ' + (r.err || 'no copy')); stop = true; await loop; await browser.close(); return 1; }
  let f = outDir + '/' + r.name; const tw = Date.now();
  while (!(fs.existsSync(f) && fs.statSync(f).size === r.bytes) && Date.now() - tw < 600000) await sleep(500);
  const t3 = Date.now();
  await sleep(1500); stop = true; await loop;
  const cont = await p.evaluate((kind) => { const R = kind === 'map' ? PV.smpState.map.R : PV.state.R; return { name: R.name, ovr: R.ovr.length }; }, kind);
  console.log('copy: ' + r.name + ', ' + (r.bytes / 1e9).toFixed(3) + ' GB, ' + r.method + ', overviews ' + r.sizes.map((s) => s.join(' x ')).join(', ') + ', read back and checked: ' + r.checked);
  console.log('time: ' + ((t2 - t1) / 1000).toFixed(1) + ' s from the click to the end (reading, overviews, statistics and packing ' + (r.buildMs / 1000).toFixed(1) + ' s; checking the copy ' + (r.checkMs / 1000).toFixed(1) + ' s); the download was on disk ' + ((t3 - t2) / 1000).toFixed(1) + ' s later');
  console.log('memory: working set of the browser and its processes ' + (base / 1e6).toFixed(0) + ' MB before, peak ' + (peak / 1e6).toFixed(0) + ' MB (' + series.length + ' readings); JavaScript heap peak ' + (r.heap / 1e6).toFixed(0) + ' MB');
  console.log('page: a timer of 50 ms ran ' + r.beats + ' times during the build; median gap ' + r.median.toFixed(0) + ' ms, 99 % under ' + r.p99.toFixed(0) + ' ms, longest ' + r.maxGap.toFixed(0) + ' ms' +
    (r.gapsBuild && r.gapsCheck ? ' (while building: 99 % under ' + r.gapsBuild.p99 + ' ms, longest ' + r.gapsBuild.max + ' ms; while checking: 99 % under ' + r.gapsCheck.p99 + ' ms, longest ' + r.gapsCheck.max + ' ms); ' + r.helpers + ' Deflate workers' : ''));
  console.log('the page goes on with ' + cont.name + ' (' + cont.ovr + ' overviews); the original is unchanged: ' + (sha256(file) === sha0));
  console.log('statistics of band 1: ' + JSON.stringify(r.stats[0]));
  fs.writeFileSync(outDir + '/manifest.json', JSON.stringify({ cases: [{ name: path.basename(file), original: file, copy: f, kind: kind === 'map' ? 'map' : 'image', method: r.method, content_sha256: r.sha, original_sha256: sha0 }] }, null, 1));
  fs.writeFileSync(outDir + '/measure.json', JSON.stringify({ info, result: r, seconds: { total: (t2 - t1) / 1000, build: r.buildMs / 1000, check: r.checkMs / 1000, download: (t3 - t2) / 1000 }, memory: { before: base, peak, series }, when: new Date().toISOString() }, null, 1));
  await browser.close();
  return 0;
}

/* ---------------- 0. js/overviews.js in Node ---------------- */
function unit() {
  console.log('--- 0. js/overviews.js in Node');
  const ctx = { window: {}, TextEncoder, console, Math, BigUint64Array, BigInt, setTimeout }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(ROOT + '/js/overviews.js', 'utf8'), ctx);
  const O = ctx.window.PV.overviews;
  /* the levels gdaladdo 3.12.2 makes without a list (measured): both sides at most 256 */
  const LV = { '1001x777': '501x389 251x195', '600x500': '300x250 150x125', '257x100': '129x50', '256x256': '', '300x2000': '150x1000 75x500 38x250', '5000x130': '2500x65 1250x33 625x17 313x9 157x5', '513x513': '257x257 129x129' };
  check(Object.keys(LV).every((k) => { const [w, h] = k.split('x').map(Number); return O.levels(w, h).map((l) => l.w + 'x' + l.h).join(' ') === LV[k]; }), 'levels as gdaladdo makes them by default, for ' + Object.keys(LV).join(', '));
  /* SHA-256 in pieces of odd sizes against Node */
  let ok = true;
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 65537, 3000001]) {
    const b = crypto.randomBytes(n), want = crypto.createHash('sha256').update(b).digest('hex'), h = new O.Sha256();
    for (let at = 0, k = 1; at < n; at += k, k = (k * 7 + 3) % 4099 + 1) h.update(new Uint8Array(b.buffer, b.byteOffset + at, Math.min(k, n - at)));
    if (h.hex() !== want) ok = false;
  }
  check(ok && O.shaText('abc') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'SHA-256 fed in pieces equals Node for 12 lengths, and the test vector "abc"');
  /* C's %.14g and %.4g, as GDAL prints statistics (values taken from GDAL 3.12.2) */
  const G = [[0.025611795485019684, 14, '0.02561179548502'], [999.9969482421875, 14, '999.99694824219'], [500.77661151775146, 14, '500.77661151775'], [9.417521505383775e-05, 14, '9.4175215053838e-05'], [199, 14, '199'], [-500, 14, '-500'],
    [0.9766666666666666, 14, '0.97666666666667'], [75.0375, 4, '75.04'], [100, 4, '100'], [99.52, 4, '99.52'], [1e20, 14, '1e+20'], [123456789012345678, 14, '1.2345678901235e+17'], [0, 14, '0']];
  check(G.every(([v, p, t]) => O.gfmt(v, p) === t), 'numbers printed as C prints %.14g and %.4g: ' + G.slice(0, 4).map((g) => g[2]).join(', ') + ' …');
  /* statistics: exact on a known array, and a large mean with a small spread */
  const a = new Float64Array(200000); let s = 0; for (let i = 0; i < a.length; i++) { a[i] = 1e9 + (i % 7) * 0.25; s += (i % 7) * 0.25; }
  const st = new O.Stats('Float64', null); for (let at = 0; at < a.length; at += 3333) st.add(a, at, Math.min(a.length, at + 3333));
  const r = st.result(), m = s / a.length; let q = 0; for (let i = 0; i < a.length; i++) q += ((i % 7) * 0.25 - m) ** 2;
  check(r.valid === a.length && r.min === 1e9 && r.max === 1e9 + 1.5 && Math.abs(r.mean - (1e9 + m)) < 1e-6 && Math.abs(r.std - Math.sqrt(q / a.length)) < 1e-9, 'statistics of 200,000 values near 1e9 in pieces: mean ' + r.mean + ', standard deviation ' + r.std + ' (expected ' + Math.sqrt(q / a.length) + ')');
  const u = new Uint8Array([0, 0, 5, 7, 9, 0]), su = new O.Stats('UInt8', 0); su.add(u, 0, 6);
  const ru = su.result(), it = O.statItems(2, ru).join('');
  check(ru.valid === 3 && ru.min === 5 && ru.max === 9 && ru.mean === 7 && Math.abs(ru.std - Math.sqrt(8 / 3)) < 1e-12 && /name="STATISTICS_VALID_PERCENT" sample="2">50</.test(it) && !/APPROXIMATE/.test(it) && /STATISTICS_STDDEV" sample="2">1\.6329931618555</.test(it),
    'NoData left out of the statistics; the items GDAL writes, with no STATISTICS_APPROXIMATE: ' + it.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
  /* a large mean with a small spread in Float64 (review of 0.4.4): 1e12 + k / 4, exact values from integer sums */
  { const w = 517, h = 389, N = w * h, f = new Float64Array(N); let S1 = 0n, S2 = 0n;
    for (let i = 0; i < N; i++) { const k = (i * 7919) % 13; f[i] = 1e12 + k * 0.25; S1 += BigInt(k); S2 += BigInt(k * k); }
    const st2 = new O.Stats('Float64', null); for (let at = 0; at < N; at += 32 * w) st2.add(f, at, Math.min(N, at + 32 * w));
    const r2 = st2.result(), meanK = Number(S1) / N, varK = (Number(S2) - Number(S1) * Number(S1) / N) / N, mean = 1e12 + meanK / 4, std = Math.sqrt(varK) / 4;
    const it2 = O.statItems(0, r2).join('');
    check(Math.abs(r2.std - std) / std < 1e-9 && Math.abs(r2.mean - mean) < 2e-4 && it2.includes('>' + O.gfmt(mean, 14) + '<'), 'statistics of 1e12 + k / 4 (517 x 389 pixels, Float64) in strips: standard deviation ' + r2.std + ' (exact ' + std + ', relative error ' + (Math.abs(r2.std - std) / std).toExponential(1) + '), mean written ' + O.gfmt(r2.mean, 14) + ' (exact ' + O.gfmt(mean, 14) + ')'); }
  const VP = [[0, 100, '0'], [100000, 100000, '100'], [99999, 100000, '99.999'], [201112, 201113, '99.999'], [99996, 100000, '99.999'], [1, 100000, '0.001'], [3, 4, '75'], [9952, 10000, '99.52']];
  check(VP.every(([v, t, x]) => O.validText({ valid: v, total: t }) === x), 'STATISTICS_VALID_PERCENT as GDAL 3.12 writes it: 100 only when every pixel is valid, else 99.999 where %.4g gives 100 (' + VP.map((x) => x[0] + '/' + x[1] + ' ' + x[2]).join(', ') + ')');
  const none = new O.Stats('UInt8', 0); none.add(new Uint8Array(4), 0, 4);
  check(O.statItems(0, none.result()).join('') === '<Item name="STATISTICS_VALID_PERCENT" sample="0">0</Item>', 'a band with no valid pixel gets only STATISTICS_VALID_PERCENT = 0');
  /* NoData as GDAL's mask sees it */
  const f32 = O.ndTest(O.noData('Float32', -9999)), ulp = 0.0009765625;
  check(O.noData('UInt8', -9999) === null && O.noData('Int16', 1.5) === null && f32(-9999) && f32(Math.fround(-9999 + ulp)) && f32(Math.fround(-9999 - 3 * ulp)) && !f32(Math.fround(-9999 + 8 * ulp)) && !f32(-9998) && O.ndTest(O.noData('Float32', NaN))(NaN) && !O.ndTest(O.noData('Float32', NaN))(0),
    'NoData: outside the range of an integer band it is ignored; a floating point value a few ULP from it counts, as in GDAL; NaN when NoData is NaN');
  check(O.replacement('UInt8', 255) === 254 && O.replacement('UInt8', 7) === 8 && O.replacement('Int16', -32768) === -32767 && O.replacement('Float32', -9999) === Math.fround(-9999 + ulp), 'the value written when an average lands on NoData: the next one (255 gives 254)');
  /* two small windows by hand: mean with half rounded up, and the mode with a tie */
  const X = O.axis(4, 2), Y = O.axis(2, 1), d8 = new Uint8Array(2), d16 = new Int16Array(2);
  O.average('UInt8', new Uint8Array([1, 2, 10, 0, 2, 1, 0, 0]), 0, X, Y, 0, 1, d8, null);
  O.average('Int16', new Int16Array([-1, -2, 3, 0, -2, -1, 0, -1]), 0, X, Y, 0, 1, d16, null);
  const m8 = new Uint8Array(2); O.mode('UInt8', new Uint8Array([4, 5, 9, 9, 5, 4, 9, 3]), 0, X, Y, 0, 1, m8, null);
  const n8 = new Uint8Array(2); O.mode('UInt8', new Uint8Array([0, 0, 0, 3, 0, 0, 3, 7]), 0, X, Y, 0, 1, n8, 0);
  check(d8[0] === 2 && d8[1] === 3 && d16[0] === -2 && d16[1] === 1 && m8[0] === 5 && m8[1] === 9 && n8[0] === 0 && n8[1] === 3,
    'average: (1+2+2+1)/4 = 1.5 gives 2 and (10+0+0+0)/4 = 2.5 gives 3 for Byte, -1.5 gives -2 and 0.5 gives 1 for Int16; mode: of 4, 5 / 5, 4 the value that is met twice first (5), NoData is left out, all NoData gives NoData');
}

/* ---------------- the browser parts ---------------- */
async function main() {
  fs.mkdirSync(DL, { recursive: true });
  /* the files of an earlier run (only its own kinds, only in its own folders) */
  const clear = (d) => { if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) { const q = d + '/' + f; if (fs.statSync(q).isDirectory()) clear(q); else if (/\.(tif|json|csv|geojson|crdownload|png)$/.test(f)) fs.rmSync(q); } };
  clear(DL); for (const f of fs.readdirSync(DIR)) if (/\.(json|csv|png)$/.test(f)) fs.rmSync(DIR + '/' + f);
  if (fs.existsSync(DIR + '/api')) clear(DIR + '/api');
  /* the test rasters, written by GDAL when they are missing */
  const need = ['img_u8_rgb_1001x777.tif', 'img_u16_600x500.tif', 'img_i16_513x300.tif', 'img_f32_1001x777.tif', 'img_f32nan_614x300.tif', 'img_f32_600x777.tif', 'img_i32_614x500.tif', 'img_f64_515x601.tif', 'map_u8_1001x777.tif', 'map_u8_2049x1200.tif', 'map_i16_600x500.tif',
    'map_u16_300x2000.tif', 'map_u8_custom_700x400.tif', 'rgba_600x400.tif', 'jpeg_600x400.tif', 'small_256x200.tif', 'with_ovr_600x400.tif', 'map_big_7000x6000.tif', 'map_big_changed_7000x6000.tif', 's2_demo_noovr.tif',
    'img_f32_narrow_3x5000.tif', 'map_u8_narrow_10x10000.tif', 'zstd_600x400.tif'];
  if (!need.every((f) => fs.existsSync(FX + '/' + f))) {
    try { execFileSync(PY, ['-I', ROOT + '/tests/overviews_gdal_check.py', '--make', FX], { encoding: 'utf8' }); } catch (e) { console.log(' FAIL  the test rasters could not be written with GDAL (' + PY + '): ' + String(e.message).split('\n')[0]); process.exit(2); }
  }
  check(need.every((f) => fs.existsSync(FX + '/' + f)), 'test rasters in ' + FX.replace(ROOT + '/', '') + ' (written by tests/overviews_gdal_check.py --make)');
  const before = {}; for (const f of need) before[f] = sha256(FX + '/' + f);
  const userDl = path.join(os.homedir(), 'Downloads'), userDl0 = fs.existsSync(userDl) ? fs.readdirSync(userDl).sort().join('|') : '';
  const manifest = { cases: [] }, saveManifest = () => fs.writeFileSync(DIR + '/manifest.json', JSON.stringify(manifest, null, 1));
  /* the demo points with the column that names their coordinate system, so the page asks nothing */
  const PTS = DIR + '/points.csv';
  fs.writeFileSync(PTS, 'point_id,x,y,crs\n' + fs.readFileSync(DEMO + '/points_demo_utm.csv', 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(',')).map((r) => [r[0], r[1], r[2], 'EPSG:32635'].join(',')).join('\n') + '\n');
  unit();

  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, protocolTimeout: 600000, args: [], defaultViewport: { width: 1366, height: 768 } });
  const errs = [];
  const arm = async (p, sub) => { fs.mkdirSync(DL + '/' + sub, { recursive: true }); const cdp = await p.createCDPSession(); await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: (DL + '/' + sub).replace(/\//g, '\\') }); };
  async function openPage(page, sub) {
    const p = await browser.newPage(); p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errs.push('console: ' + m.text()); });
    await arm(p, sub);
    await p.setRequestInterception(true);
    p.on('request', (r) => { const u = r.url(); if (/^(file|data|blob):/.test(u)) return r.continue(); if (/anthropic/.test(u)) errs.push('a request to ' + u); return r.abort('blockedbyclient'); });
    await p.goto('file:///' + ROOT + '/' + page);
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    await p.reload();
    /* the page as it is where it cannot make small versions of its own (js/levels.js; tests/e2e_levels.js has the rest): the link is then the way */
    await p.evaluate(() => { PV.levels.need = () => false; PV.levels.helps = () => false; });
    return p;
  }
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 150 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(200); };
  const shot = (p, name, whole) => p.screenshot({ path: DIR + '/' + name + '.png', fullPage: whole !== false });
  const pri = (p) => E(p, () => [...document.querySelectorAll('.screen.on .btn.pri, .screen.on button.pri')].filter((b) => b.offsetParent && !b.disabled && !b.closest('#aiDrawer')).map((b) => b.innerText.trim()));
  const dashFree = async (p, where) => { const t = await E(p, () => document.body.innerText); check(!DASH.test(t), where + ': no long dash in the text of the page'); };
  /* a download complete on disk; the test works on a copy, as the browser still touches the file for a moment */
  async function waitFile(sub, name, size, ms) {
    const f = DL + '/' + sub + '/' + name, t0 = Date.now();
    while (Date.now() - t0 < (ms || 120000)) {
      if (fs.existsSync(f) && fs.statSync(f).size === size) { await sleep(800); const c = DL + '/' + sub + '/copy_' + name; if (size < 1e9) fs.writeFileSync(c, fs.readFileSync(f)); else fs.copyFileSync(f, c); return c; }
      await sleep(250);
    }
    return null;
  }
  const UI = (p) => E(p, () => { const U = PV.overviews._UI, o = U.last; return { busy: U.busy, err: U.err, f: U.f, text: U.text, last: o && { name: o.name, bytes: o.bytes, method: o.method, levels: o.levels, sizes: o.sizes, sha: o.contentSha, checked: o.checked, ms: o.ms } }; });
  const toast = (p) => E(p, () => document.getElementById('toast').textContent);
  /* press the link of a host and wait for the copy; returns what the page reports and the file on disk */
  async function buildWith(p, host, sub, ms) {
    await E(p, () => { PV.overviews._UI.last = null; });
    await E(p, (h) => { const b = document.querySelector('.screen.on [data-pv-ovr="' + h + '"]') || document.querySelector('[data-pv-ovr="' + h + '"]'); b.click(); }, host);
    await W(p, '!PV.overviews._UI.busy', ms || 300000);
    const u = await UI(p);
    const file = u.last ? await waitFile(sub, u.last.name, u.last.bytes) : null;
    return Object.assign(u, { file });
  }
  const links = (p) => E(p, () => [...document.querySelectorAll('.pv-ovr')].filter((e) => e.offsetParent).map((e) => ({ host: e.dataset.host, text: e.innerText.replace(/\s+/g, ' ').trim(), in: e.closest('#checkList') ? 'checks' : e.closest('.pvmap-note') ? 'map' : 'step' })));

  const WHERE = 'Run it in the OSGeo4W Shell of QGIS, or in a shell where GDAL is installed, in the folder of the file.';   // under every command (js/help.js, 0.4.6)
  /* =============================== 1. index.html =============================== */
  console.log('--- 1. index.html: an image without overviews');
  const S2 = FX + '/s2_demo_noovr.tif';
  let p = await openPage('index.html', 'index');
  check(await E(p, '!!PV.overviews && typeof PV.overviews.build === "function" && !!PV.tiffwrite.assemble'), 'index.html loads js/overviews.js');
  await p.click('#pathCoord');
  await (await p.$('#rfile')).uploadFile(S2); await W(p, '!!PV.state.R');
  let L = await links(p);
  const ck = await E(p, () => [...document.querySelectorAll('#checkList .ck')].map((c) => c.className.replace('ck ', '') + ': ' + c.innerText.replace(/\s+/g, ' ').trim()));
  check(L.length === 1 && L[0].in === 'step' && L[0].text === 'Build overviews ' + NOTE && L[0].host === 'image',
    'step 1 offers "Build overviews" with one line of what it does; the checks have no second link: ' + JSON.stringify(L.map((l) => l.in + ': ' + l.text)));
  check(ck.some((c) => /^warn: ! No overviews The stretch comes from a fixed sample of tiles; the context view reads more data\. Build overviews in step 1 saves a copy that has them\.$/.test(c)), 'the check "No overviews" keeps its text and names the step, in plain text');
  check(await E(p, () => { const b = document.querySelector('#stepBody [data-pv-ovr]'); return b.tagName === 'BUTTON' && b.classList.contains('lnk') && !b.classList.contains('btn'); }) && JSON.stringify(await pri(p)) === '["Continue"]', 'the link is a quiet text link; Continue is the one primary button');
  check(!/gdaladdo/.test(await E(p, () => document.getElementById('stepBody').innerText)), 'no gdaladdo command in step 1');
  await shot(p, '1_index_step1_offer');
  await dashFree(p, 'index.html step 1');

  /* files the page does not copy: no link, everything else as before */
  /* since 0.4.8 an alpha band no longer keeps the copy away (tests/e2e_bigfiles.js builds such copies and has the file that is still refused as 'alpha') */
  await (await p.$('#rfile')).uploadFile(FX + '/rgba_600x400.tif'); await W(p, 'PV.state.R && PV.state.R.name === "rgba_600x400.tif"');
  check(await E(p, () => PV.overviews.refusal(PV.state.R) === '' && document.querySelectorAll('#stepBody .pv-ovr').length === 1), 'rgba_600x400.tif: a file with an alpha band is offered the copy');
  for (const [f, why] of [['jpeg_600x400.tif', 'lossy'], ['zstd_600x400.tif', 'codec'], ['small_256x200.tif', 'small'], ['with_ovr_600x400.tif', 'has']]) {
    await (await p.$('#rfile')).uploadFile(FX + '/' + f); await W(p, 'PV.state.R && PV.state.R.name === ' + JSON.stringify(f));
    const r = await E(p, () => ({ why: PV.overviews.refusal(PV.state.R), links: document.querySelectorAll('.pv-ovr').length, no: /No overviews/.test(document.getElementById('checkList').innerText), cmd: ([...document.querySelectorAll('#checkList .ck')].map((c) => c.innerText.replace(/\s+/g, ' ')).find((c) => /No overviews/.test(c)) || '').trim(), copy: document.querySelectorAll('#checkList .ck [data-copy]').length }));
    const wantCmd = why === 'alpha' || why === 'lossy' || why === 'codec';
    check(r.why === why && r.links === 0 && r.no === (why !== 'has') && (!wantCmd || (r.cmd.endsWith('The page cannot copy this file. Add overviews inside it: gdaladdo --config TIFF_USE_OVR NO -r average "' + f + '" Copy ' + WHERE) && r.copy === 1)),
      f + ': not offered (' + r.why + '), no link' + (why !== 'has' ? ', the check "No overviews" as before' : '') + (wantCmd ? ', with the gdaladdo command of this file in the checks, its Copy button and where to run it (0.4.6)' : ''));
  }
  /* above the size the page can hold, in a browser that cannot write to a folder the user chooses (since 0.4.8 Edge and
     Chrome write such a copy to disk, tests/e2e_bigfiles.js): the checks give the command (review of 0.4.4) */
  await E(p, () => { window.__lim = PV.tiffwrite.LIMIT; PV.tiffwrite.LIMIT = 1e6; window.__pick = PV.tiffwrite.canPick; PV.tiffwrite.canPick = () => false; });
  await (await p.$('#rfile')).uploadFile(S2); await W(p, 'PV.state.R && PV.state.R.name === "s2_demo_noovr.tif"');
  const big1 = await E(p, () => ({ why: PV.overviews.refusal(PV.state.R), links: document.querySelectorAll('.pv-ovr').length, ck: [...document.querySelectorAll('#checkList .ck')].map((c) => c.innerText.replace(/\s+/g, ' ')).find((c) => /No overviews/.test(c)) || '' }));
  check(big1.why === 'big' && big1.links === 0 && big1.ck.trim().endsWith('Too large to copy here. Add overviews inside it: gdaladdo --config TIFF_USE_OVR NO -r average "s2_demo_noovr.tif" Copy ' + WHERE), 'a file above the size limit: no link, and the check "No overviews" gives the gdaladdo command with the name of the file, Copy and where to run it: "' + big1.ck + '"');
  await E(p, () => { PV.tiffwrite.LIMIT = window.__lim; });
  await (await p.$('#rfile')).uploadFile(S2); await W(p, 'PV.state.R && PV.state.R.name === "s2_demo_noovr.tif" && !!document.querySelector("#stepBody [data-pv-ovr]")');
  await E(p, () => { PV.tiffwrite.canPick = window.__pick; });

  /* a copy that fails (review of 0.4.4): one short message under the link in step 1, with the command; not in the checks;
     the reason itself only in the console. The pixels of the open file are made unreadable for this. */
  await E(p, () => { PV.state.R.img.readRasters = () => Promise.reject(new Error('test: unreadable tile')); document.querySelector('#stepBody [data-pv-ovr]').click(); });
  await W(p, '!PV.overviews._UI.busy', 60000); await sleep(300);
  const e1 = await E(p, () => { const a = [...document.querySelectorAll('.pv-ovr [role=alert]')]; return { n: a.length, inStep: a.filter((x) => x.closest('#stepBody')).length, inChecks: a.filter((x) => x.closest('#checkList')).length, text: a.map((x) => x.innerText.replace(/\s+/g, ' ').trim()), block: a.length ? getComputedStyle(a[0]).display : '', link: document.querySelectorAll('#stepBody [data-pv-ovr]').length }; });
  check(e1.n === 1 && e1.inStep === 1 && e1.inChecks === 0 && e1.text[0] === 'This file could not be copied here. Add overviews inside it instead: gdaladdo --config TIFF_USE_OVR NO -r average "s2_demo_noovr.tif" Copy ' + WHERE && e1.block === 'block' && e1.link === 1 && !fs.readdirSync(DL + '/index').length,
    'a failed copy: one message under the link, on a line of its own, with the command; not in the checks, no technical text, nothing saved: "' + e1.text[0] + '"');
  await shot(p, '1_index_step1_error');
  for (let i = errs.length - 1; i >= 0; i--) if (/test: unreadable tile/.test(errs[i])) errs.splice(i, 1);   // the console error of this check
  await (await p.$('#rfile')).uploadFile(S2); await W(p, 'PV.state.R && PV.state.R.name === "s2_demo_noovr.tif" && !!document.querySelector("#stepBody [data-pv-ovr]")'); await sleep(300);
  check((await E(p, 'document.querySelectorAll(".pv-ovr [role=alert]").length')) === 0, 'the file opened again: the message is gone');

  /* the band roles, the coordinate system and a view chosen by the user, before the build (s2_demo_noovr.tif is open) */
  await sleep(500); await p.evaluate(() => window.scrollTo(0, 0));
  await step(p, 1);
  await E(p, () => { const s = document.querySelector('select.role[data-i="6"]'); s.value = 'Other'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await step(p, 0);
  const R0 = await E(p, async () => { const R = PV.state.R; return { fp: R.fingerprint, sha: await PV.tiffwrite.contentSha(R), roles: PV.state.roles.slice(), crs: PV.state.rasterCrs.code, views: PV.state.views.slice(), names: R.names.slice(), nodata: R.nodata }; });
  check(R0.roles[6] === 'Other' && R0.roles[0] === 'Blue', 'band 7 given the role Other by hand before the build (roles: ' + R0.roles.join(', ') + ')');

  /* Cancel: pressed at once, nothing is saved and the page stays as it was */
  await E(p, () => { PV.overviews._UI.last = null; document.querySelector('#stepBody [data-pv-ovr]').click(); });
  const busy = await E(p, () => ({ status: [...document.querySelectorAll('.pv-ovr [role=status]')].map((e) => e.textContent), stop: document.querySelectorAll('[data-pv-ovrstop]').length, link: document.querySelectorAll('[data-pv-ovr]').length }));
  check(busy.status.length === 1 && /^Building overviews… \d+ %$/.test(busy.status[0]) && busy.stop === 1 && busy.link === 0, 'while it builds, the link gives way to "' + busy.status[0] + '" and Cancel');
  await E(p, () => document.querySelector('#stepBody [data-pv-ovrstop]').click());
  await W(p, '!PV.overviews._UI.busy', 60000); await sleep(400);
  const c1 = await E(p, () => ({ last: PV.overviews._UI.last, err: PV.overviews._UI.err, name: PV.state.R.name, link: document.querySelectorAll('#stepBody [data-pv-ovr]').length, alert: document.querySelectorAll('.pv-ovr [role=alert]').length }));
  check(!c1.last && !c1.err && c1.name === 's2_demo_noovr.tif' && c1.link === 1 && c1.alert === 0 && !fs.readdirSync(DL + '/index').length, 'Cancel: no copy, no message, no download, the file still open and the link back');


  /* build: progress, a responsive page, the download */
  await E(p, () => { window.__beat = []; window.__prog = []; let last = performance.now(); window.__iv = setInterval(() => { const t = performance.now(); window.__beat.push(t - last); last = t; const U = PV.overviews._UI; if (U.busy) window.__prog.push(U.text + '|' + U.f.toFixed(3)); }, 20); });
  const b1 = await buildWith(p, 'image', 'index');
  const beat = await E(p, () => { clearInterval(window.__iv); const b = window.__beat.slice().sort((x, y) => x - y), pr = window.__prog.map((s) => s.split('|')); let mono = true; for (let i = 1; i < pr.length; i++) if (+pr[i][1] < +pr[i - 1][1]) mono = false;
    return { n: b.length, max: b[b.length - 1], p99: b[Math.floor(b.length * 0.99)], texts: [...new Set(pr.map((x) => x[0]))], mono, seen: pr.length }; });
  check(!b1.err && b1.last && b1.last.name === 's2_demo_noovr_ovr.tif' && b1.last.method === 'average' && b1.last.checked && JSON.stringify(b1.last.sizes) === '[[400,400],[200,200]]',
    'the copy is built in ' + (b1.last ? b1.last.ms : '?') + ' ms: ' + (b1.last && b1.last.name) + ', average, overviews 400 x 400 and 200 x 200, read back and checked');
  check(beat.mono && beat.texts.join(', ') === 'Building overviews, Checking the copy' && beat.seen >= 3, 'the progress only goes up, through "Building overviews" and "Checking the copy" (' + beat.seen + ' readings)');
  check(beat.max < 1000, 'the page stays responsive: a timer of 20 ms ran ' + beat.n + ' times, longest gap ' + Math.round(beat.max) + ' ms, 99 % under ' + Math.round(beat.p99) + ' ms');
  check(!!b1.file && fs.statSync(b1.file).size === b1.last.bytes, 'the copy is downloaded to the test folder: ' + b1.last.name + ', ' + (b1.last.bytes / 1e6).toFixed(1) + ' MB');
  const tt = await toast(p);
  check(tt === 'Saved s2_demo_noovr_ovr.tif. The page uses it now.', 'the toast says what was saved, in one line: "' + tt + '"');
  await sleep(300);
  const A1 = await E(p, async () => { const R = PV.state.R; return { name: R.name, ovr: R.ovr.map((o) => o.img.getWidth() + 'x' + o.img.getHeight()), from: R.builtFrom, fp: R.fingerprint, sha: await PV.tiffwrite.contentSha(R), roles: PV.state.roles.slice(), crs: PV.state.rasterCrs.code, views: PV.state.views.slice(), names: R.names.slice(), nodata: R.nodata,
    line: document.querySelector('#rdrop .muted').innerText, dropH: document.getElementById('rdrop').offsetHeight, btnTop: document.querySelector('#rdrop label.btn').getBoundingClientRect().top - document.querySelector('#rdrop .fn').getBoundingClientRect().top, layout: [...document.querySelectorAll('#stepBody table.kv td')].map((t) => t.innerText).find((t) => /overviews/.test(t)), links: document.querySelectorAll('.pv-ovr').length, checks: document.getElementById('checkList').innerText.replace(/\s+/g, ' '), handle: PV.state.handles.raster }; });
  check(A1.name === 's2_demo_noovr_ovr.tif' && A1.ovr.join(',') === '400x400,200x200' && A1.from === 's2_demo_noovr.tif' && A1.links === 0 && /2 overview levels/.test(A1.checks) && !/No overviews/.test(A1.checks),
    'the page goes on with the copy: ' + A1.name + ', ' + A1.layout);
  check(A1.line === 'Copy of s2_demo_noovr.tif with overviews, in your downloads. s2_demo_noovr.tif is unchanged.', 'the line under the file name: "' + A1.line + '"');
  check(A1.dropH < 110 && Math.abs(A1.btnTop) < 40, 'the box of the file keeps its layout: ' + A1.dropH + ' px tall, Choose file beside the name');
  check(A1.fp === R0.fp && A1.sha === R0.sha && A1.sha === b1.last.sha, 'same fingerprint and same pixel checksum as the file (' + A1.sha.slice(0, 16) + '…)');
  check(JSON.stringify(A1.roles) === JSON.stringify(R0.roles) && A1.crs === R0.crs && JSON.stringify(A1.views) === JSON.stringify(R0.views) && JSON.stringify(A1.names) === JSON.stringify(R0.names) && A1.nodata === R0.nodata,
    'band roles (with the one set by hand), coordinate system, views, band names and NoData are kept');
  check(sha256(S2) === before['s2_demo_noovr.tif'], 'the original file is unchanged, byte for byte');
  check(JSON.stringify(await pri(p)) === '["Continue"]', 'still one primary button (Continue)');
  await shot(p, '1_index_step1_copy');
  manifest.cases.push({ name: 's2_demo_noovr (index.html)', original: S2, copy: b1.file, kind: 'image', method: 'average', content_sha256: b1.last.sha, original_sha256: before['s2_demo_noovr.tif'] }); saveManifest();

  /* the project file made with the copy, and the map of step 4 with a preview from an overview */
  await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built && PV.state.crsConfirmed');
  await step(p, 3); await W(p, 'PV.state.check.state === "done"', 120000);
  await W(p, '!PV.state.map || PV.state.map.status().overlay !== "building"', 60000).catch(() => {});
  const m4 = await E(p, () => ({ note: (document.querySelector('.pvmap-note') || {}).innerText || '', inside: PV.state.check.inside.length }));
  check(m4.inside > 0 && !/gdaladdo|Build overviews/.test(m4.note), 'step 4 with the copy: ' + m4.inside + ' points on valid pixels, the map note asks for nothing (' + (m4.note.split('.')[0] || 'no map') + ')');
  await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(300);
  await step(p, 5); await p.type('#iid', 'coord-01'); await W(p, 'PV.state.stretchState === "done"', 120000);
  const how = await E(p, 'PV.state.stretch.how');
  check(/overview 1\/2 \(400 × 400 px\)/.test(how), 'the stretch now comes from an overview of the copy: ' + how);
  await E(p, 'window.__dl = []; PV.download = (name, text) => window.__dl.push({name, text})');
  await p.click('#psave'); await sleep(300);
  const proj = JSON.parse(await E(p, 'window.__dl[0].text'));
  check(proj.raster.name === 's2_demo_noovr_ovr.tif' && proj.raster.fingerprint === R0.fp, 'the project file names the copy and carries the fingerprint both files share');
  fs.writeFileSync(DIR + '/project.json', JSON.stringify(Object.assign({}, proj, { made_by: Object.assign({}, proj.made_by, { browser: 'f0f0f0f0f0f0f0f0' }) }), null, 1));
  await p.close();

  /* the map of step 4 of a file too large to draw whole (2.5 million pixels, packed): the note offers the link in place of the command */
  p = await openPage('index.html', 'step4');
  await p.click('#pathCoord');
  const M4 = FX + '/map_u8_2049x1200.tif';
  await (await p.$('#rfile')).uploadFile(M4); await W(p, '!!PV.state.R');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built && PV.state.crsConfirmed');
  await step(p, 3); await W(p, 'PV.state.check.state === "done"', 120000); await sleep(500);
  if (await E(p, '!!PV.state.map')) {
    const n4 = await E(p, () => ({ note: document.querySelector('.pvmap-note').innerText.replace(/\s+/g, ' ').trim(), links: [...document.querySelectorAll('.pvmap-note .pv-ovr')].map((e) => e.innerText.trim()), overlay: PV.state.map.status().overlay }));
    check(/^Only the outline of your raster is shown: a preview on the map needs overviews in the file\./.test(n4.note) && n4.links.join() === 'Build overviews' && !/gdaladdo/.test(n4.note), 'step 4: the note of the map offers the link in place of the command: "' + n4.note + '"');
    check(JSON.stringify(await pri(p)) === '["Continue"]', 'step 4: Continue is the one primary button');
    await shot(p, '1_index_step4_offer');
    const b4 = await buildWith(p, 'image', 'step4');
    await W(p, 'PV.state.check.state === "done" && PV.state.map.status().overlay === "ready"', 120000).catch(() => {});
    const a4 = await E(p, () => ({ name: PV.state.R.name, note: document.querySelector('.pvmap-note').innerText.replace(/\s+/g, ' ').trim(), overlay: PV.state.map.status().overlay, inside: PV.state.check.inside.length, step: PV.state.step }));
    check(!b4.err && a4.name === 'map_u8_2049x1200_ovr.tif' && a4.overlay === 'ready' && /^Your raster: band 1 in grey from overview 1\/\d+/.test(a4.note) && a4.step === 3 && a4.inside > 0,
      'after the build the page stays on step 4 and draws the preview from an overview of the copy: "' + a4.note.split(',')[0] + '"');
    await shot(p, '1_index_step4_copy');
    if (b4.file) manifest.cases.push({ name: 'map_u8_2049x1200 as an image (index.html step 4)', original: M4, copy: b4.file, kind: 'image', method: 'average', content_sha256: b4.last.sha, original_sha256: before['map_u8_2049x1200.tif'] });
  } else console.log('  note   the map of step 4 is not available here (no Leaflet): the note is not tested');
  await p.close();

  /* an interpreter opens the project with the copy, and with the original: both are the raster of the project */
  for (const [f, label] of [[b1.file, 'the copy'], [S2, 'the original file']]) {
    p = await openPage('index.html', 'index');
    await (await p.$('#projFile')).uploadFile(DIR + '/project.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
    /* a file copied by Windows has a size of 0 for the browser until something has opened it: choose it again */
    for (let k = 0; k < 4; k++) {
      await (await p.$('#rfile')).uploadFile(f); await W(p, '!!PV.state.R || !!PV.state.rasterErr');
      if (await E(p, '!!PV.state.R')) break;
      await sleep(1500);
    }
    await W(p, '!!PV.state.R', 5000); await sleep(300);
    const I = await E(p, () => ({ checks: document.getElementById('checkList').innerText.replace(/\s+/g, ' '), roles: PV.state.roles.slice(), links: [...document.querySelectorAll('.pv-ovr')].length, ovr: PV.state.R.ovr.length }));
    check(!/Not the project raster/.test(I.checks) && JSON.stringify(I.roles) === JSON.stringify(proj.roles) && (I.ovr ? I.links === 0 : I.links > 0), 'interpreter with ' + label + ': it is the raster of the project (roles from the project' + (I.ovr ? '' : '; the link is offered') + ')');
    if (!I.ovr) {
      /* the interpreter builds the copy too: the roles of the project stay */
      await arm(p, 'interp');
      const bi = await buildWith(p, 'image', 'interp');
      const J = await E(p, () => ({ name: PV.state.R.name, roles: PV.state.roles.slice(), checks: document.getElementById('checkList').innerText.replace(/\s+/g, ' ') }));
      check(!bi.err && J.name === 's2_demo_noovr_ovr.tif' && JSON.stringify(J.roles) === JSON.stringify(proj.roles) && !/Not the project raster/.test(J.checks) && bi.last.sha === b1.last.sha,
        'interpreter: the copy built here is the raster of the project, with the same pixel checksum as the coordinator\'s copy');
      check(!!bi.file && sha256(bi.file) === sha256(b1.file), 'two builds of the same file give the same bytes (SHA-256 ' + sha256(b1.file).slice(0, 12) + '…)');
    }
    await p.close();
  }
  /* a project whose image came from a catalogue names it by the checksum of its pixels: the copy passes, a changed copy does not */
  p = await openPage('index.html', 'index');
  await E(p, () => { const i = document.createElement('input'); i.type = 'file'; i.id = '__tf'; i.hidden = true; i.multiple = true; document.body.appendChild(i); });
  await (await p.$('#__tf')).uploadFile(b1.file, FX + '/img_u8_rgb_1001x777.tif');
  const cat = await E(p, async (fp, sha) => {
    const f = document.getElementById('__tf').files, R = await PV.raster.open(f[0]), X = await PV.raster.open(f[1]);
    const pr = { fingerprint: fp, content_sha256: sha, source: { kind: 'stac' } }, S = { project: { raster: pr }, role: 'interp' };
    await PV.stacpanel.checkCopy(S, R);
    const wrong = { fingerprint: fp, content_sha256: sha.replace(/^./, (c) => (c === '0' ? '1' : '0')), source: { kind: 'stac' } }, R2 = await PV.raster.open(f[0]);
    await PV.stacpanel.checkCopy({ project: { raster: wrong }, role: 'interp' }, R2);
    return { copyOf: !!R.copyOf, sha: R.contentSha === sha, wrong: !!R2.copyOf, other: await PV.tiffwrite.isCopyOf(X, pr), big: await PV.overviews.contentSha(R) === sha };
  }, R0.fp, R0.sha);
  check(cat.copyOf && cat.sha && !cat.wrong && !cat.other && cat.big, 'a project that names its image by the pixel checksum: the copy is "Copy of the project image", another checksum and another raster are not; the checksum read in strips is the same');
  await p.close();

  /* another file opened while a copy is built (review of 0.4.4): the progress names the file it is for, the page keeps the
     file now open, and the toast says which file was copied */
  {
    const BIGI = FX + '/map_big_7000x6000.tif', OTHER = FX + '/img_u8_rgb_1001x777.tif';
    p = await openPage('index.html', 'switch');
    await p.click('#pathCoord');
    await (await p.$('#rfile')).uploadFile(BIGI); await W(p, 'PV.state.R && PV.state.R.name === "map_big_7000x6000.tif"');
    await E(p, () => { PV.overviews._UI.last = null; document.querySelector('#stepBody [data-pv-ovr]').click(); });
    await W(p, 'PV.overviews._UI.f > 0.02', 120000);
    await (await p.$('#rfile')).uploadFile(OTHER); await W(p, 'PV.state.R && PV.state.R.name === "img_u8_rgb_1001x777.tif"', 120000); await sleep(300);
    const sw = await E(p, () => ({ busy: PV.overviews._UI.busy, status: [...document.querySelectorAll('#stepBody .pv-ovr [role=status]')].map((e) => e.textContent) }));
    await W(p, '!PV.overviews._UI.busy', 600000); await sleep(300);
    const sw2 = await E(p, () => ({ name: PV.state.R.name, toast: document.getElementById('toast').textContent, last: PV.overviews._UI.last && PV.overviews._UI.last.name, link: document.querySelectorAll('#stepBody [data-pv-ovr]').length }));
    check(!sw.busy || (sw.status.length === 1 && /^(Building overviews|Checking the copy) \(map_big_7000x6000\.tif\)… \d+ %$/.test(sw.status[0])), 'another file opened during the build: the progress names the file it is for: "' + (sw.status[0] || 'already done') + '"');
    check(sw2.name === 'img_u8_rgb_1001x777.tif' && sw2.last === 'map_big_7000x6000_ovr.tif' && sw2.toast === 'Saved map_big_7000x6000_ovr.tif, a copy of map_big_7000x6000.tif with overviews. map_big_7000x6000.tif is unchanged.' && sw2.link === 1,
      'the page keeps the file now open, and the toast names the file copied: "' + sw2.toast + '"');
    await p.close();
  }

  /* =============================== 2. every test image through the link =============================== */
  console.log('--- 2. index.html: every test image');
  p = await openPage('index.html', 'images');
  await p.click('#pathCoord');
  for (const f of need.filter((x) => /^img_/.test(x))) {
    await (await p.$('#rfile')).uploadFile(FX + '/' + f); await W(p, 'PV.state.R && PV.state.R.name === ' + JSON.stringify(f));
    const o = await E(p, async () => ({ fp: PV.state.R.fingerprint, sha: await PV.tiffwrite.contentSha(PV.state.R), crs: PV.state.rasterCrs && PV.state.rasterCrs.code }));
    const b = await buildWith(p, 'image', 'images');
    const a = b.last ? await E(p, async () => ({ name: PV.state.R.name, fp: PV.state.R.fingerprint, sha: await PV.tiffwrite.contentSha(PV.state.R), ovr: PV.state.R.ovr.length, crs: PV.state.rasterCrs && PV.state.rasterCrs.code })) : {};
    check(!b.err && !!b.file && a.name === f.replace('.tif', '_ovr.tif') && a.fp === o.fp && a.sha === o.sha && a.sha === b.last.sha && a.ovr === b.last.levels && a.crs === o.crs && sha256(FX + '/' + f) === before[f],
      f + ': ' + (b.last ? b.last.method + ', ' + b.last.sizes.map((s) => s.join(' x ')).join(', ') + ', ' + b.last.ms + ' ms' : b.err) + '; same pixels, the page goes on with the copy, the original unchanged');
    if (b.file) manifest.cases.push({ name: f, original: FX + '/' + f, copy: b.file, kind: 'image', method: b.last.method, content_sha256: b.last.sha, original_sha256: before[f] });
  }
  saveManifest();
  await p.close();

  /* =============================== 3. sample.html =============================== */
  console.log('--- 3. sample.html: a map above 40 million pixels without overviews');
  const BIG = FX + '/map_big_7000x6000.tif';
  p = await openPage('sample.html', 'sample');
  await (await p.$('#mfile')).uploadFile(BIG); await W(p, 'PV.smpState.areaState === "toolarge"', 180000);
  let n3 = await E(p, () => ({ note: document.getElementById('ovrNote') ? document.getElementById('ovrNote').innerText.replace(/\s+/g, ' ').trim() : '', cls: (document.getElementById('ovrNote') || {}).className, checks: PV._smp.checks().filter((c) => c.g === 'Classes').map((c) => c.st + ': ' + c.t + ' | ' + c.d), cmds: document.querySelectorAll('#stepBody .pvmap-cmd').length }));
  check(n3.note === 'The map is too large to read whole and has no overviews. Build overviews ' + NOTE && n3.cmds === 0, 'the note offers the link in place of the command: "' + n3.note + '"');
  check(n3.checks.join() === 'fail: The map is too large to read and has no overviews | Press Build overviews in step 1.', 'the check says what to do: ' + n3.checks.join());
  check((await pri(p)).length <= 1, 'at most one primary button (' + (await pri(p)).join(', ') + ')');
  await shot(p, '3_sample_offer');
  await dashFree(p, 'sample.html step 1');
  /* above the size the page can write, the command stays as before */
  await E(p, () => { window.__lim = PV.tiffwrite.LIMIT; PV.tiffwrite.LIMIT = 1e6; window.__pick = PV.tiffwrite.canPick; PV.tiffwrite.canPick = () => false; PV._smp.goStep(0); });   // a browser without the window that asks for a folder
  const cmd = await E(p, () => ({ body: [...document.querySelectorAll('#stepBody .note.fail')].map((n) => n.innerText).join(' ').replace(/\s+/g, ' '), links: document.querySelectorAll('.pv-ovr').length, why: PV.overviews.refusal(PV.smpState.map.R), checks: PV._smp.checks().filter((c) => c.g === 'Classes').map((c) => c.d).join() }));
  check(cmd.why === 'big' && cmd.links === 0 && cmd.body.includes('Add overviews inside the file (see "Prepare your files" on the start page), then open it again: gdaladdo --config TIFF_USE_OVR NO -r mode "map_big_7000x6000.tif" Copy ' + WHERE) && cmd.checks.includes('gdaladdo --config TIFF_USE_OVR NO -r mode "map_big_7000x6000.tif"'),
    'a file above the size limit keeps the gdaladdo command, in the note and in the checks, and gets no link');
  await E(p, () => { PV.tiffwrite.LIMIT = window.__lim; PV.tiffwrite.canPick = window.__pick; PV._smp.goStep(0); });
  /* Cancel in the middle, then the build */
  await E(p, () => { window.__now = PV.timeLeft.now; PV.timeLeft.now = () => 200 * performance.now(); PV.overviews._UI.last = null; document.querySelector('[data-pv-ovr="map"]').click(); });   // a clock that runs 200 times as fast: a build of several minutes
  await W(p, 'PV.overviews._UI.f > 0.15', 120000);
  const mid = await E(p, () => { const s = document.querySelector('.pv-ovr [role=status]').textContent; document.querySelector('[data-pv-ovrstop]').click(); return s; });
  await W(p, '!PV.overviews._UI.busy', 60000); await sleep(300); await E(p, () => { PV.timeLeft.now = window.__now; });
  check(/^Building overviews… \d+ %, (about \d+ (minutes?|hours)|less than a minute) left$/.test(mid) && !(await UI(p)).last && !(await UI(p)).err && (await E(p, 'PV.smpState.areaState')) === 'toolarge' && !fs.readdirSync(DL + '/sample').length, 'Cancel at "' + mid + '": nothing saved, the note and the link are back');
  await E(p, () => { window.__beat = []; let last = performance.now(); window.__iv = setInterval(() => { const t = performance.now(); window.__beat.push(t - last); last = t; }, 20); });
  const b3 = await buildWith(p, 'map', 'sample', 600000);
  const beat3 = await E(p, () => { clearInterval(window.__iv); const b = window.__beat.slice().sort((x, y) => x - y); return { n: b.length, max: b[b.length - 1], p99: b[Math.floor(b.length * 0.99)] }; });
  check(!b3.err && b3.last && b3.last.method === 'mode' && b3.last.checked && !!b3.file, 'the copy of the map (42 million pixels) is built in ' + (b3.last ? (b3.last.ms / 1000).toFixed(1) : '?') + ' s: mode, ' + (b3.last ? b3.last.sizes.map((s) => s.join(' x ')).join(', ') : b3.err));
  check(beat3.max < 1500, 'the page stays responsive during the build: longest gap of a 20 ms timer ' + Math.round(beat3.max) + ' ms, 99 % under ' + Math.round(beat3.p99) + ' ms (' + beat3.n + ' ticks)');
  await W(p, 'PV.smpState.areaState === "done" || PV.smpState.areaState === "error" || PV.smpState.areaState === "toolarge"', 180000);
  const A3 = await E(p, () => { const S = PV.smpState, M = S.map; return { name: M.name, state: S.areaState, from: M.builtFrom, sha: M.contentSha, ovr: M.R.ovr.length, classes: S.classes.map((c) => c.code).join(','), level: S.grid && S.grid.level, file: [...document.querySelectorAll('#stepBody table.kv tr')].map((t) => t.innerText.replace(/\s+/g, ' ')).find((t) => /^File/.test(t)), note: !!document.getElementById('ovrNote') }; });
  check(A3.name === 'map_big_7000x6000_ovr.tif' && A3.state === 'done' && A3.ovr === 5 && A3.sha === b3.last.sha && !A3.note && A3.classes === '1,2,3,4,5,6', 'the page goes on with the copy and measures the classes on ' + A3.level + ': codes ' + A3.classes);
  check(/^File map_big_7000x6000_ovr\.tif, .* \(Copy of map_big_7000x6000\.tif with overviews, in your downloads\. map_big_7000x6000\.tif is unchanged\.\)$/.test(A3.file), 'the File row says what the copy is: "' + A3.file + '"');
  check(sha256(BIG) === before['map_big_7000x6000.tif'], 'the original map is unchanged, byte for byte');
  await shot(p, '3_sample_copy');
  manifest.cases.push({ name: 'map_big (sample.html)', original: BIG, copy: b3.file, kind: 'map', method: 'mode', content_sha256: b3.last.sha, original_sha256: before['map_big_7000x6000.tif'] }); saveManifest();
  /* a sample on the copy: the record names the copy and holds the checksum of its pixels */
  await step(p, 5);
  await p.$eval('#seed', (e) => { e.value = '4242'; e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(200);
  await p.click('#draw');
  await W(p, 'PV.smpState.draw.state === "done" || PV.smpState.draw.state === "error"', 600000);
  if (await p.$('#sfew')) { await p.click('#sfew'); }
  await W(p, 'PV._smp.exportReady()', 120000).catch(() => {});
  const out3 = await E(p, () => { const o = PV.smpState.out; return o ? { json: o.json, csv: o.csv, jsonName: o.jsonName, csvName: o.csvName } : null; });
  const rec = out3 ? JSON.parse(out3.json) : { map: {} };
  check(!!out3 && rec.map.name === 'map_big_7000x6000_ovr.tif' && rec.map.content_sha256 === b3.last.sha && rec.map.sha256 === sha256(b3.file) && !rec.map.source,
    'the sampling record names the copy, with its SHA-256 and the checksum of its pixels (' + String(rec.map.content_sha256).slice(0, 16) + '…)');
  if (out3) { fs.writeFileSync(DIR + '/' + out3.jsonName, out3.json); fs.writeFileSync(DIR + '/' + out3.csvName, out3.csv); }
  check((await pri(p)).length <= 1, 'step 6: at most one primary button');
  await p.close();
  const REC = out3 ? DIR + '/' + out3.jsonName : null, CSV = out3 ? DIR + '/' + out3.csvName : null;

  /* =============================== 4. compare.html =============================== */
  console.log('--- 4. compare.html: the original, the copy and a changed map against the record');
  const ledger = (q) => E(q, () => PV._cmp.checks().map((c) => c.st + ' ' + c.g + ': ' + c.t + ' (' + c.d + ')'));
  if (REC) {
    p = await openPage('compare.html', 'compare');
    await (await p.$('#mfile')).uploadFile(BIG); await W(p, 'PV.cmpState.map || PV.cmpState.mapErr', 180000);
    const n4 = await E(p, () => ({ note: document.getElementById('ovrNote') ? document.getElementById('ovrNote').innerText.replace(/\s+/g, ' ').trim() : '', cls: (document.getElementById('ovrNote') || {}).className }));
    check(n4.note === 'This map is too large to count or draw without overviews. Build overviews ' + NOTE && n4.cls === 'note', 'step 1 says it in one grey note with the link: "' + n4.note + '"');
    check(JSON.stringify(await pri(p)) === '["Continue"]', 'Continue is the one primary button');
    await shot(p, '4_compare_step1_offer');
    await dashFree(p, 'compare.html step 1');
    await step(p, 1); await (await p.$('#lfile')).uploadFile(REC, CSV); await sleep(800);
    await W(p, '!PV.cmpState.map.shaBusy && !!PV.cmpState.map.contentSha', 180000);
    let led = await ledger(p);
    check(led.some((l) => l === 'pass Sampling record: Made from this map (The map opened here (map_big_7000x6000.tif) has the pixels of the map in the record, in another file: the same pixel checksum.)'),
      'the original map against the record made on the copy: "Made from this map", by the pixel checksum');
    /* step 5: the areas cannot be measured; the line offers the build, and then they are measured */
    await step(p, 4);
    await E(p, () => { const r = document.getElementById('dstrat'); if (r && !r.checked) r.click(); }); await sleep(200);
    await E(p, () => { const r = document.getElementById('acomp'); if (r) r.click(); }); await sleep(200);
    await p.click('#areasBtn'); await W(p, 'PV.cmpState.areasState !== "running"', 180000); await sleep(200);
    const s5 = await E(p, () => ({ state: PV.cmpState.areasState, src: PV.cmpState.areaSource, line: document.getElementById('ovrAreas') ? document.getElementById('ovrAreas').innerText.replace(/\s+/g, ' ').trim() : '' }));
    check(s5.state === 'toolarge' && s5.src === 'typed' && s5.line === 'To measure the areas instead: Build overviews ' + NOTE, 'step 5: the map is too large to count, and one line offers the build: "' + s5.line + '"');
    led = await ledger(p);
    check(led.some((l) => /^fail Sampling design: Map too large to count, type the areas \(Type the area of each map class in step 5, or build overviews there and measure them\.\)$/.test(l)), 'the check names both ways');
    await shot(p, '4_compare_step5_offer');
    const map0 = await E(p, () => ({ names: PV.cmpState.codeNames, mapping: PV.cmpState.mapping, sample: PV.cmpState.sample.state }));
    const b4 = await buildWith(p, 'map', 'compare', 600000);
    await W(p, 'PV.cmpState.areasState === "done" || PV.cmpState.areasState === "error" || PV.cmpState.areasState === "toolarge"', 180000); await sleep(300);
    const A4 = await E(p, () => { const S = PV.cmpState, M = S.map; return { name: M.name, from: M.builtFrom, sha: M.contentSha, file: M.sha256, ovr: M.R.ovr.length, state: S.areasState, src: S.areaSource, level: S.areas && S.areas.level, codes: S.areas && Object.keys(S.areas.byCode).join(','), names: S.codeNames, mapping: S.mapping, sample: S.sample.state }; });
    check(!b4.err && A4.name === 'map_big_7000x6000_ovr.tif' && A4.ovr === 5 && A4.sha === b3.last.sha && A4.state === 'done' && A4.src === 'computed' && A4.codes === '1,2,3,4,5,6',
      'after the build the page goes on with the copy and measures the areas itself, on ' + A4.level);
    check(Object.keys(map0.names).every((k) => A4.names[k] === map0.names[k]) && Object.keys(map0.mapping).every((k) => A4.mapping[k] === map0.mapping[k]) && A4.sample === map0.sample,
      'the class names and the mapping set so far are kept (' + Object.keys(map0.names).length + ' names, ' + Object.keys(map0.mapping).length + ' rows; the class under each point: ' + A4.sample + ')');
    check(!!b4.file && sha256(b4.file) === sha256(b3.file) && A4.file === rec.map.sha256, 'the copy built here has the bytes of the one built on sample.html');
    led = await ledger(p);
    check(led.some((l) => /^pass Sampling record: Made from this map \(The SHA-256 of the map in the record is the one of the map opened here\.\)$/.test(l)), 'the copy against the record: the same file');
    check(sha256(BIG) === before['map_big_7000x6000.tif'], 'the original map is unchanged, byte for byte');
    await step(p, 0);
    const f4 = await E(p, () => ({ note: !!document.getElementById('ovrNote'), file: [...document.querySelectorAll('#stepBody table.kv tr')].map((t) => t.innerText.replace(/\s+/g, ' ')).find((t) => /^File/.test(t)) }));
    check(!f4.note && /\(Copy of map_big_7000x6000\.tif with overviews, in your downloads\. map_big_7000x6000\.tif is unchanged\.\)$/.test(f4.file), 'step 1 now names the copy, and the note is gone');
    await shot(p, '4_compare_step1_copy');
    await p.close();
    /* the copy from disk in a new page, and a map with one changed pixel */
    p = await openPage('compare.html', 'compare');
    await (await p.$('#mfile')).uploadFile(b3.file); await W(p, 'PV.cmpState.map || PV.cmpState.mapErr', 180000);
    check(!(await E(p, '!!document.getElementById("ovrNote")')) && (await E(p, 'PV.cmpState.map.R.ovr.length')) === 5, 'the copy opened from disk: 5 overviews, no note');
    await step(p, 1); await (await p.$('#lfile')).uploadFile(REC, CSV); await sleep(1200);
    for (let i = 0; i < 240 && !(await ledger(p)).some((l) => /^pass Sampling record: Made from this map/.test(l)); i++) await sleep(250);      // the checksum of the map takes longer on a busy machine
    led = await ledger(p);
    check(led.some((l) => /^pass Sampling record: Made from this map/.test(l)), 'the copy opened from disk is the map of the record');
    await step(p, 0);
    await (await p.$('#mfile')).uploadFile(FX + '/map_big_changed_7000x6000.tif'); await W(p, 'PV.cmpState.map && PV.cmpState.map.name === "map_big_changed_7000x6000.tif"', 180000);
    await W(p, '!PV.cmpState.map.shaBusy && !!PV.cmpState.map.contentSha', 180000);
    led = await ledger(p);
    check(led.some((l) => l === 'warn Sampling record: The sampling record was made from another map (map_big_changed_7000x6000.tif has other pixels than the map of the record (map_big_7000x6000_ovr.tif). The strata and class areas of the record may not fit this map.)'),
      'a map with one other pixel is not the map of the record: ' + (led.find((l) => /Sampling record: The sampling record was made/.test(l)) || led.filter((l) => /Sampling record/.test(l)).join(' | ')));
    await p.close();
  }

  /* =============================== 5. the small test maps =============================== */
  console.log('--- 5. the test maps (mode), built in the page');
  fs.mkdirSync(DIR + '/api', { recursive: true });
  p = await openPage('sample.html', 'api');
  await E(p, () => { const i = document.createElement('input'); i.type = 'file'; i.id = '__tf'; i.hidden = true; document.body.appendChild(i); });
  for (const f of need.filter((x) => /^map_(u8|i16|u16)_/.test(x))) {
    await (await p.$('#__tf')).uploadFile(FX + '/' + f);
    await W(p, '(document.getElementById("__tf").files[0] || {}).name === ' + JSON.stringify(f), 10000);
    const r = await E(p, async () => {
      const M = await PV.mapclass.openRaster(document.getElementById('__tf').files[0]), R = M.R;
      const out = await PV.overviews.build(R, { kind: 'map' });
      window.__blob = out.blob;
      const C = await PV.mapclass.openRaster(new File([out.blob], out.name));
      return { name: out.name, bytes: out.bytes, method: out.method, sizes: out.sizes, sha: out.contentSha, same: (await PV.tiffwrite.contentSha(R)) === out.contentSha && (await PV.tiffwrite.contentSha(C.R)) === out.contentSha, fp: C.R.fingerprint === R.fingerprint, pal: JSON.stringify(C.palette) === JSON.stringify(M.palette) && C.hasPalette === M.hasPalette, hasPal: M.hasPalette, ms: out.ms };
    });
    const dst = DIR + '/api/' + r.name, fd = fs.openSync(dst, 'w');
    for (let a = 0; a < r.bytes; a += 8e6) fs.writeSync(fd, Buffer.from(await E(p, async (a, b) => { const u = new Uint8Array(await window.__blob.slice(a, b).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); }, a, Math.min(r.bytes, a + 8e6)), 'base64'));
    fs.closeSync(fd);
    check(r.method === 'mode' && r.same && r.fp && r.pal && sha256(FX + '/' + f) === before[f], f + ': mode, ' + r.sizes.map((s) => s.join(' x ')).join(', ') + ', ' + r.ms + ' ms; same pixels and grid' + (r.hasPal ? ', the colour table kept' : ''));
    manifest.cases.push({ name: f, original: FX + '/' + f, copy: dst, kind: 'map', method: 'mode', content_sha256: r.sha, original_sha256: before[f] });
  }
  /* an image with a colour table takes mode too, whatever the page */
  const palMode = await E(p, async () => { const R = (await PV.mapclass.openRaster(document.getElementById('__tf').files[0])).R; return PV.overviews.methodOf(R, 'image'); });
  await (await p.$('#__tf')).uploadFile(FX + '/map_u8_1001x777.tif'); await sleep(300);
  const palMode2 = await E(p, async () => { const R = (await PV.mapclass.openRaster(document.getElementById('__tf').files[0])).R; return PV.overviews.methodOf(R, 'image'); });
  check(palMode === 'average' && palMode2 === 'mode', 'a file with a colour table is reduced by mode also where the page asks for average');
  saveManifest();
  await p.close();

  /* =============================== 6. Resolve disagreements =============================== */
  console.log('--- 6. compare.html, Resolve disagreements');
  const recFiles = [];
  for (const k of ['A', 'B']) {
    const r = JSON.parse(fs.readFileSync(DEMO + '/synthetic_record_interp-' + k + '.json', 'utf8'));
    for (const key of ['raster', 'roles', 'views', 'mags', 'chipPx', 'stretch', 'lo', 'hi']) r.project[key] = proj[key];
    fs.writeFileSync(DIR + '/synthetic_record_interp-' + k + '.json', JSON.stringify(r)); fs.writeFileSync(DIR + '/synthetic_labels_interp-' + k + '.csv', fs.readFileSync(DEMO + '/synthetic_labels_interp-' + k + '.csv'));
    recFiles.push(DIR + '/synthetic_labels_interp-' + k + '.csv', DIR + '/synthetic_record_interp-' + k + '.json');
  }
  p = await openPage('compare.html', 'resolve');
  await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.cmpState.map || PV.cmpState.mapErr');
  check(!(await E(p, '!!document.getElementById("ovrNote")')), 'compare.html: a small map with overviews gets no note');
  await step(p, 1); await (await p.$('#lfile')).uploadFile(...recFiles); await sleep(1500);
  await W(p, '!!document.querySelector("[data-resolve]")', 30000);
  await p.click('[data-resolve]'); await W(p, 'document.querySelector("#s-resolve.on")', 5000); await sleep(300);
  const JS = 'PV.aiJudge._test.J';
  await (await p.$('#rsFiles')).uploadFile(S2);
  await W(p, '!!' + JS + '.R && !' + JS + '.loading && !' + JS + '.verifying', 60000); await sleep(300);
  await W(p, 'document.querySelectorAll(".rscard img").length + document.querySelectorAll(".rscard .rsimg .note").length >= document.querySelectorAll(".rscard").length', 120000).catch(() => {});
  const r6 = await E(p, () => ({ line: document.getElementById('rsOvr') ? document.getElementById('rsOvr').innerText.replace(/\s+/g, ' ').trim() : '', err: (document.querySelector('#rsBody .err') || {}).innerText || '', imgs: document.querySelectorAll('.rscard img').length }));
  check(r6.line === 'This raster has no overviews, so the wide views read more data. Build overviews ' + NOTE && !r6.err && r6.imgs > 0, 'Resolve: one quiet line under the raster: "' + r6.line + '"');
  const pr6 = await pri(p);
  check(pr6.length <= 1, 'Resolve: at most one primary button (' + pr6.join(', ') + ')');
  await shot(p, '6_resolve_offer', false);                  // the top of the page: the cards below it are many
  await dashFree(p, 'Resolve disagreements');
  const first6 = await E(p, () => (document.querySelector('.rscard img') || {}).src || '');
  const b6 = await buildWith(p, 'resolve', 'resolve');
  await W(p, '!' + JS + '.loading && !' + JS + '.verifying && !' + JS + '.imgBusy', 120000).catch(() => {});
  await W(p, 'document.querySelectorAll(".rscard img").length + document.querySelectorAll(".rscard .rsimg .note").length >= document.querySelectorAll(".rscard").length', 120000).catch(() => {});
  const a6 = await E(p, () => { const J = PV.aiJudge._test.J; return { name: J.R && J.R.name, ovr: J.R && J.R.ovr.length, ok: J.okR === J.R, err: (document.querySelector('#rsBody .err') || {}).innerText || '', line: !!document.getElementById('rsOvr'), imgs: document.querySelectorAll('.rscard img').length, fn: (document.querySelector('#rsDrop .fn') || {}).innerText, first: (document.querySelector('.rscard img') || {}).src || '' }; });
  check(!b6.err && a6.name === 's2_demo_noovr_ovr.tif' && a6.ovr === 2 && a6.ok && !a6.err && !a6.line && a6.imgs === r6.imgs && a6.fn === 's2_demo_noovr_ovr.tif',
    'Resolve goes on with the copy, checked against the project: ' + a6.imgs + ' points drawn again, the line is gone');
  check(!!b6.file && sha256(b6.file) === sha256(b1.file), 'the copy built in Resolve has the bytes of the one built on index.html');
  check(a6.first.length > 100, 'the images of the points are drawn from the copy');
  await shot(p, '6_resolve_copy', false);
  await p.close();

  /* =============================== the end =============================== */
  check(need.every((f) => sha256(FX + '/' + f) === before[f]), 'every test raster is unchanged at the end, byte for byte (' + need.length + ' files)');
  const userDl1 = fs.existsSync(userDl) ? fs.readdirSync(userDl).sort().join('|') : '';
  check(userDl0 === userDl1, 'nothing was written to the Downloads folder of the user');
  check(errs.length === 0, 'no page error and no request to the AI' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  saveManifest();
  await browser.close();
  console.log(manifest.cases.length + ' pairs listed in ' + (DIR + '/manifest.json').replace(ROOT + '/', '') + ' for tests/overviews_gdal_check.py');
  console.log(failures ? 'FAILED: ' + failures + ' check(s)' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
}

if (process.argv[2] === 'big') big(process.argv[3], process.argv[4] || 'image', process.argv[5]).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
else main().catch((e) => { console.error(e); process.exit(2); });
