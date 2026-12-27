// Point Verification: large copies written to a file, BigTIFF, and files with an alpha band or a mask. AGPL-3.0-or-later
// Usage: node tests/e2e_bigfiles.js             parts 0 to 5 (needs puppeteer-core, Edge or Chrome, git, and a Python with GDAL for the test rasters)
//        PV_BIG_PARTS=0,4 node tests/e2e_bigfiles.js    only some of the parts 0, 1, 2 (with 3), 3b, 4, while working on one
//        node tests/e2e_bigfiles.js virtual     part 6 only: a raster of 4.7 GB that exists nowhere, through the real builder (minutes of processor time)
// No network is used (every request that is not a local file is refused) and nothing reaches api.anthropic.com.
//   0  js/tiffwrite.js in Node: a file written piece by piece (streamer). Offsets beyond 4 GB with a sink that records
//      positions and lengths and stores no tile; BigTIFF directories read back by a reader of this test; the choice
//      between a classic TIFF and a BigTIFF at the 4 GB mark
//   1  byte for byte: every copy the page of 0.4.5 could make (the test rasters of tests/e2e_overviews.js through
//      "Build overviews", and images in memory through "Save a copy as GeoTIFF") is written by the code of 0.4.5, taken
//      from git, and by the code of today, in the same browser, and the two files are compared by SHA-256; the same
//      for the files with an alpha band or a mask that 0.4.8 could copy, against the code of 0.4.8
//   2  transparency: files with an alpha band or a mask of their own are offered the copy and built, also when they
//      declare NoData too and when the mask is in a band-interleaved file (the rule of the page, see transparency() in
//      js/overviews.js; tests/bigfiles_gdal_check.py works the rule out with numpy); a file with JPEG inside is still
//      not copied; the page reads the mask of its own copy
//   3  a copy too large to hold in memory goes to a folder the user chooses: asked once, progress and Cancel, read back
//      from the disk through its handle, the handle remembered; a cancelled, failed or damaged write leaves no file; a
//      closed window changes nothing; a file that is already in the folder, the original among them, is never touched:
//      the copy takes a free name; the browser asks before the page is left in the middle of a write; a browser without
//      the window keeps the message of 0.4.5; a saved session of sample.html comes back with the copy from its handle
//   4  "Save a copy as GeoTIFF" of an image above the limit to a folder, with Cancel; the user's image with satellite
//      bands added, which has no pixel checksum of its own: the copy is still read back and checked
//   5  the original files unchanged, nothing in the user's own downloads folder
//   6  (virtual) 13030 x 12612 pixels, 7 bands of Float32, made up on the fly: the real builder writes 6 GB of tiles
//      into the counting sink; BigTIFF, every offset in place, and the memory the browser held
// WHAT THIS DOES NOT PROVE. A headless browser cannot show the window that asks for a folder, so the test answers with a
// folder of the browser's private file system (real handles with real writable streams, but not a folder of the user).
// Not proven here: the window itself and the question whether the page may save there, a write into a folder of the user
// (the temporary .crswap file next to it, what security software does to a file that was just closed), the question the
// browser asks before it reads a remembered file again after a reload, and a real file above 4 GB. The private file
// system needs --allow-file-access-from-files on file://; the page itself does not use that file system.
// Why a folder and not the window "Save as": showSaveFilePicker() empties a file that exists before the page gets its
// handle (File System Access specification), so the original could be lost. The test makes sure it is never called.
// Every pair (file, copy) is listed in tests/_shots/bigfiles/manifest.json for tests/bigfiles_gdal_check.py.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { execFileSync, execFile } = require('child_process');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), OUT = ROOT + '/tests/_shots', DIR = OUT + '/bigfiles', FX = DIR + '/fixtures', FXO = OUT + '/overviews/fixtures', DL = DIR + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const BASE = process.env.PV_BASE_COMMIT || 'b8d0395';       // 0.4.5: the code whose files must stay as they are
const BASE8 = process.env.PV_BASE_COMMIT_ALPHA || '4132571';   // 0.4.8: the first that copies files with an alpha band or a mask
const PARTS = process.env.PV_BIG_PARTS ? process.env.PV_BIG_PARTS.split(',') : null, RUN = (k) => !PARTS || PARTS.indexOf(k) >= 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0, oks = 0;
const check = (ok, msg) => { if (ok) oks++; else failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); return ok; };
const sha256 = (f) => { const h = crypto.createHash('sha256'), fd = fs.openSync(f, 'r'), b = Buffer.alloc(1 << 22); for (let n; (n = fs.readSync(fd, b, 0, b.length, null)) > 0;) h.update(b.subarray(0, n)); fs.closeSync(fd); return h.digest('hex'); };
const DASH = /[\u2014\u2013]/;                               // no long dash in any text a person reads
const NOTE = 'to save a copy that has them, with statistics. Your file stays as it is.';
const GB = 1073741824;

/* ---------------- a small reader of TIFF directories, of this test only ---------------- */
/* at(pos, len): the bytes of the file at pos (a Buffer). Returns {big, dirs: [{at, tags: {tag: {type, count, values}}, next}]} */
function readDirs(at) {
  const h = at(0, 16), magic = h.readUInt16LE(2), big = magic === 43;
  if (h.toString('latin1', 0, 2) !== 'II' || (magic !== 42 && magic !== 43)) return { big: false, dirs: [], bad: 'no TIFF header' };
  const u64 = (b, o) => b.readUInt32LE(o) + b.readUInt32LE(o + 4) * 4294967296;
  if (big && (h.readUInt16LE(4) !== 8 || h.readUInt16LE(6) !== 0)) return { big, dirs: [], bad: 'BigTIFF header' };
  let p = big ? u64(h, 8) : h.readUInt32LE(4);
  const SZ = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8, 16: 8 }, dirs = [];
  while (p && dirs.length < 64) {
    const n = big ? u64(at(p, 8), 0) : at(p, 2).readUInt16LE(0), es = big ? 20 : 12, e0 = p + (big ? 8 : 2), body = at(e0, n * es + (big ? 8 : 4)), tags = {};
    for (let i = 0; i < n; i++) {
      const o = i * es, tag = body.readUInt16LE(o), type = body.readUInt16LE(o + 2), count = big ? u64(body, o + 4) : body.readUInt32LE(o + 4), len = count * SZ[type], inl = big ? 8 : 4, vo = o + (big ? 12 : 8);
      const src = len <= inl ? body.subarray(vo, vo + len) : at(big ? u64(body, vo) : body.readUInt32LE(vo), len), values = [];
      for (let k = 0; k < count && (type !== 2); k++) values.push(type === 3 ? src.readUInt16LE(2 * k) : type === 4 ? src.readUInt32LE(4 * k) : type === 16 ? u64(src, 8 * k) : type === 12 ? src.readDoubleLE(8 * k) : src[k]);
      tags[tag] = { type, count, values: type === 2 ? src.toString('latin1').replace(/\0+$/, '') : values };
    }
    const next = big ? u64(body, n * es) : body.readUInt32LE(n * es);
    dirs.push({ at: p, tags, next }); p = next;
  }
  return { big, dirs };
}
/* the same reader over what a counting sink kept: the header and the pieces up to its limit */
const keptReader = (header, kept) => (pos, len) => {
  if (pos === 0) return Buffer.from(header).subarray(0, len);
  for (const [p, b] of kept) if (pos >= p && pos + len <= p + b.length) return Buffer.from(b.buffer, b.byteOffset + (pos - p), len);
  throw new Error('bytes at ' + pos + ' were not kept');
};
/* every tile of every directory lies where the sink was told to write it, one after the other, and nothing overlaps */
function tilesInPlace(dirs, log) {
  const all = [];
  for (const d of dirs) { const o = d.tags[324].values, c = d.tags[325].values; if (o.length !== c.length) return 'offsets and counts differ in number'; o.forEach((v, i) => all.push([v, c[i]])); }
  all.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < all.length; i++) if (all[i - 1][0] + all[i - 1][1] !== all[i][0]) return 'a gap or an overlap at ' + all[i][0];
  if (all[0][0] !== 16) return 'the first tile is not at 16';
  const starts = new Set(log.map((l) => l[0]));
  return { n: all.length, first: all[0][0], last: all[all.length - 1][0], end: all[all.length - 1][0] + all[all.length - 1][1], onWrite: all.filter((a) => starts.has(a[0])).length };
}

/* ---------------- 0. js/tiffwrite.js in Node ---------------- */
async function unit() {
  console.log('--- 0. js/tiffwrite.js in Node: a file written piece by piece');
  const ctx = { window: {}, document: { addEventListener() {} }, TextEncoder, console, Math, Blob, Uint8Array, setTimeout }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(ROOT + '/js/tiffwrite.js', 'utf8'), ctx);
  const TW = ctx.window.PV.tiffwrite;
  const geo = [[33550, 12, [10, 10, 0]], [33922, 12, [0, 0, 0, 458000, 4336000, 0]], [34735, 3, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 32635]]];
  /* a file of made-up tiles: only their sizes exist. tile(k, i): the size of tile i of level k */
  async function made(dims, tile, opt) {
    const levels = dims.map(([w, h]) => ({ w, h, nx: Math.ceil(w / 256), ny: Math.ceil(h / 256), masked: !!(opt && opt.masked) }));
    const F = { nb: 7, bits: 32, fmt: 3, deflate: true, predictor: false, levels, nd: '-9999', geo, meta: '<GDALMetadata>\n  <Item name="PV_OVERVIEWS">average</Item>\n</GDALMetadata>\n', ovrMeta: '<GDALMetadata></GDALMetadata>', cog: true };
    const sink = TW.countSink(1 << 20), st = TW.streamer(F, sink, { bigtiff: opt && opt.bigtiff });   // keeps only pieces up to 1 MB: the directories
    /* the order of the builder: a row of tiles of the image, then the rows of the levels below that are complete */
    for (let ty = 0; ty < levels[0].ny; ty++) for (let k = 0; k < levels.length; k++) {
      const l = levels[k], every = 1 << k;
      if (k && (ty + 1) % every && ty + 1 < levels[0].ny) continue;
      const row = k ? Math.min(l.ny - 1, Math.floor(ty / every)) : ty;
      if (l.done === undefined) l.done = -1;
      for (let r = l.done + 1; r <= row; r++) { for (let tx = 0; tx < l.nx; tx++) { await st.put(k, false, r * l.nx + tx, [{ size: tile(k, r * l.nx + tx) }]); if (l.masked) await st.put(k, true, r * l.nx + tx, [{ size: 40 + (tx % 7) }]); } l.done = r; }
    }
    for (let k = 1; k < levels.length; k++) { const l = levels[k]; for (let r = (l.done === undefined ? 0 : l.done + 1); r < l.ny; r++) for (let tx = 0; tx < l.nx; tx++) { await st.put(k, false, r * l.nx + tx, [{ size: tile(k, r * l.nx + tx) }]); if (l.masked) await st.put(k, true, r * l.nx + tx, [{ size: 41 }]); } }
    const info = await st.finish();
    return { info, sink, levels, dirs: readDirs(keptReader(sink.header(), sink.kept)) };
  }
  /* the user's drone image: 13030 x 12612, 7 bands of Float32, tiles that hardly pack (1.83 MB each) */
  const DR = [[13030, 12612], [6515, 6306], [3258, 3153], [1629, 1577], [815, 789], [408, 395], [204, 198]];
  const a = await made(DR, (k, i) => 1830000 + ((i * 7919 + k * 13) % 5000));
  const pl = tilesInPlace(a.dirs.dirs, a.sink.log), d0 = a.dirs.dirs[0];
  check(a.info.bigtiff && a.dirs.big && a.info.bytes > 4 * GB && a.dirs.dirs.length === 7, 'a copy of 13030 x 12612 pixels, 7 bands: ' + (a.info.bytes / GB).toFixed(2) + ' GB, written as a BigTIFF with ' + a.dirs.dirs.length + ' directories; no tile was stored, ' + a.sink.log.length + ' writes were recorded');
  check(typeof pl === 'object' && pl.n === 51 * 50 + 26 * 25 + 13 * 13 + 7 * 7 + 4 * 4 + 2 * 2 + 1 && pl.onWrite === pl.n && pl.last > 4 * GB && pl.end <= d0.at,
    'every one of the ' + pl.n + ' tiles lies where it was written, one after the other from byte 16; the last one starts at byte ' + pl.last + ' (' + (pl.last / GB).toFixed(2) + ' GB, beyond 4 GB) and the directories follow at ' + d0.at + (typeof pl === 'string' ? ' | ' + pl : ''));
  check(d0.tags[324].type === 16 && d0.tags[325].type === 4 && d0.tags[256].values[0] === 13030 && d0.tags[257].values[0] === 12612 && d0.tags[322].values[0] === 256 && d0.tags[259].values[0] === 8 && d0.tags[277].values[0] === 7 && d0.tags[339].values.every((v) => v === 3) &&
    d0.tags[42113].values === '-9999' && /PV_OVERVIEWS/.test(d0.tags[42112].values) && d0.tags[33550].values[0] === 10 && d0.tags[34735].values[15] === 32635,
    'the first directory: offsets of 8 bytes (LONG8), sizes of the image and the tiles, Deflate, 7 bands of floating point, NoData, the metadata and the georeference');
  check(a.dirs.dirs.every((d, i) => d.tags[254].values[0] === (i ? 1 : 0) && d.tags[256].values[0] === DR[i][0] && d.at % 8 === 0) && a.dirs.dirs[6].next === 0 && a.sink.log[a.sink.log.length - 1][0] === 0,
    'the overviews follow as reduced images, each directory on a boundary of 8 bytes; the header is the last thing written');
  const hd = Buffer.from(a.sink.header());
  check(hd.readUInt16LE(2) === 43 && hd.readUInt16LE(4) === 8 && hd.readUInt32LE(8) + hd.readUInt32LE(12) * 4294967296 === d0.at, 'the header: II, 43, offsets of 8 bytes, the first directory at ' + d0.at);
  /* the same image packed to a tenth: below 4 GB, a classic TIFF */
  const b = await made(DR, (k, i) => 180000 + (i % 977));
  const plb = tilesInPlace(b.dirs.dirs, b.sink.log);
  check(!b.info.bigtiff && !b.dirs.big && b.info.bytes < 4 * GB && b.dirs.dirs[0].tags[324].type === 4 && typeof plb === 'object' && plb.onWrite === plb.n && Buffer.from(b.sink.header()).readUInt16LE(2) === 42,
    'the same image where it packs well: ' + (b.info.bytes / GB).toFixed(2) + ' GB, a classic TIFF with offsets of 4 bytes, every tile in place');
  /* just under and just over the mark: one tile makes the difference */
  const one = [[256, 512]], under = await made(one, (k, i) => (i ? 4294967295 - 2147480000 - 16 - 2000 : 2147480000)), over = await made(one, (k, i) => (i ? 4294967295 - 2147480000 - 16 - 100 : 2147480000));
  check(!under.info.bigtiff && under.info.bytes <= 4294967295 && over.info.bigtiff && over.info.bytes > 4294967295 && over.info.first < 4294967295,
    'the mark is the size of the whole file: ' + under.info.bytes + ' bytes stay a classic TIFF; tiles that end at byte ' + over.info.first + ' with directories that pass 4294967295 become a BigTIFF of ' + over.info.bytes + ' bytes');
  /* forced on a small file, with masks: the directories of a level and of its mask, in turn */
  const m = await made([[600, 500], [300, 250]], (k, i) => 5000 + i, { bigtiff: true, masked: true });
  check(m.info.bigtiff && m.dirs.dirs.length === 4 && m.dirs.dirs.map((d) => d.tags[254].values[0]).join() === '0,4,1,5' && m.dirs.dirs[1].tags[258].values[0] === 1 && m.dirs.dirs[1].tags[262].values[0] === 4 && m.dirs.dirs[1].tags[277].values[0] === 1 && typeof tilesInPlace(m.dirs.dirs, m.sink.log) === 'object',
    'a BigTIFF asked for a small file with masks: 4 directories (image, its mask, overview, its mask; subfile types ' + m.dirs.dirs.map((d) => d.tags[254].values[0]).join(', ') + '), masks of 1 bit');
  /* a file that was not finished has no header: the first 16 bytes are never written before the end */
  const levels = [{ w: 600, h: 500, nx: 3, ny: 2 }], sink = TW.countSink(1 << 20), st = TW.streamer({ nb: 1, bits: 8, fmt: 1, deflate: true, predictor: true, levels, geo, nd: null, meta: '' }, sink);
  await st.put(0, false, 0, [{ size: 100 }, { size: 120 }].map((x) => new Blob([new Uint8Array(x.size)])));
  let threw = ''; try { await st.finish(); } catch (e) { threw = e.message; }
  check(sink.header() === null && sink.log.every((l) => l[0] >= 16) && threw === 'the file is not complete', 'a file with tiles missing is not finished: nothing is written before byte 16 and no header exists');
}

/* ---------------- the browser ---------------- */
async function main(mode) {
  fs.mkdirSync(DL, { recursive: true }); fs.mkdirSync(FX, { recursive: true });
  for (const d of [DL, DIR]) for (const f of fs.readdirSync(d)) if (/\.(tif|json|png|crdownload)$/.test(f) && fs.statSync(d + '/' + f).isFile()) fs.rmSync(d + '/' + f);   // the files of an earlier run of this test, in its own folders
  const userDl = path.join(os.homedir(), 'Downloads'), listDl = () => (fs.existsSync(userDl) ? fs.readdirSync(userDl).sort().join('|') : ''), userDl0 = listDl();
  const manifest = { cases: [] }, saveManifest = () => fs.writeFileSync(DIR + '/manifest.json', JSON.stringify(manifest, null, 1));
  if (mode !== 'virtual' && RUN('0')) await unit();

  /* the test rasters, written by GDAL when they are missing */
  const TR = ['mask_rgba_f32_600x400.tif', 'rgba_u8_1001x777.tif', 'graya_u16_600x500.tif', 'rgba_u8_band_613x511.tif', 'ms7a_f32_601x403.tif', 'ms4a_u16_601x400.tif', 'rgba_f32_601x403.tif', 'mask_u8_rgb_1001x777.tif', 'mask_f32_7b_613x511.tif', 'mask_u16_513x300.tif', 'mask_rgba_u8_600x400.tif', 'map_u8_mask_1001x777.tif', 'map_u8_alpha_600x500.tif'];
  /* NoData together with an alpha band or a mask, and a mask in a band-interleaved file (since 0.5.0): the rule of the page */
  const RULE = ['rgba_nodata_600x400.tif', 'mask_nodata_600x400.tif', 'mask_band_600x400.tif', 'nd_rgba_u8_255_1001x777.tif', 'nd_rgba_u8_m10000_601x403.tif', 'nd_ms7a_f32_613x511.tif', 'nd_ms5a_u16_601x400.tif', 'nd_rgba_f32_nan_601x403.tif', 'nd_rgba_f32_huge_600x400.tif', 'nd_mask_i16_601x403.tif',
    'nd_mask_f32_band_613x511.tif', 'nd_mask_rgba_u8_600x400.tif', 'mask_band_u8_2003x1555.tif', 'map_u8_nd_mask_601x500.tif', 'map_u8_nd_alpha_600x500.tif'], NEW = TR.concat(RULE);
  const NO = [['jpeg_mask_nodata_600x400.tif', 'JPEG inside, with a mask and NoData']];
  const PLAIN = ['img_f32_1700x1300.tif', 'map_u8_2100x1500.tif'];
  const OLD = ['img_u8_rgb_1001x777.tif', 'img_u16_600x500.tif', 'img_i16_513x300.tif', 'img_f32_1001x777.tif', 'img_f32nan_614x300.tif', 'img_f32_600x777.tif', 'img_i32_614x500.tif', 'img_f64_515x601.tif', 'map_u8_1001x777.tif', 'map_u8_2049x1200.tif', 'map_i16_600x500.tif',
    'map_u16_300x2000.tif', 'map_u8_custom_700x400.tif', 'map_big_7000x6000.tif', 's2_demo_noovr.tif', 'img_f32_narrow_3x5000.tif', 'map_u8_narrow_10x10000.tif'];
  const before = {};
  if (mode !== 'virtual') {
    const mk = (script, dir, need) => { if (!need.every((f) => fs.existsSync(dir + '/' + f))) { try { execFileSync(PY, ['-I', ROOT + '/tests/' + script, '--make', dir], { encoding: 'utf8' }); } catch (e) { console.log(' FAIL  the test rasters could not be written with GDAL (' + PY + '): ' + String(e.message).split('\n')[0]); process.exit(2); } } };
    mk('bigfiles_gdal_check.py', FX, NEW.concat(NO.map((x) => x[0]), PLAIN)); mk('overviews_gdal_check.py', FXO, OLD);
    check(NEW.concat(NO.map((x) => x[0]), PLAIN).every((f) => fs.existsSync(FX + '/' + f)) && OLD.every((f) => fs.existsSync(FXO + '/' + f)), 'test rasters in tests/_shots/bigfiles/fixtures and tests/_shots/overviews/fixtures (written by the two GDAL scripts with --make)');
    for (const f of NEW.concat(NO.map((x) => x[0]), PLAIN)) before[FX + '/' + f] = sha256(FX + '/' + f);
    for (const f of OLD) before[FXO + '/' + f] = sha256(FXO + '/' + f);
  }

  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, protocolTimeout: 1800000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1366, height: 768 } });
  /* downloads of the whole browser go to the folder of the test, before any page is open, and again after a page closes */
  const bs = await browser.target().createCDPSession();
  const armDl = () => bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
  await armDl();
  const errs = [], dialogs = [];
  async function openPage(page) {
    const p = await browser.newPage(); p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    /* the page writes the technical reason of a failed copy to the console: the two failures this test makes itself are expected there */
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_|test: |The copy could not be written there|The copy could not be read back|incorrect data check|incorrect header check|invalid (block|stored|distance|code|literal)|unexpected end of/.test(m.text())) errs.push('console: ' + m.text()); });
    p.on('dialog', (d) => { dialogs.push(d.type()); d.accept().catch(() => {}); });
    await p.setRequestInterception(true);
    p.on('request', (r) => { const u = r.url(); if (/^(file|data|blob|about):/.test(u)) return r.continue(); if (/anthropic/.test(u)) errs.push('a request to ' + u); return r.abort('blockedbyclient'); });
    await p.goto('file:///' + ROOT + '/' + page, { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    await p.reload({ timeout: 120000 });
    /* the page as it is where it cannot make small versions of its own (js/levels.js, tests/e2e_levels.js): the link is then the way */
    await p.evaluate(() => { PV.levels.need = () => false; PV.levels.helps = () => false; });
    return p;
  }
  const closePage = async (p) => { await p.close(); await armDl(); };
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 180000, polling: 150 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  /* a picture of the part of the page the test is about: the link, its message, or the line of the file */
  const shot = async (p, name) => { await E(p, () => { const e = document.querySelector('.screen.on .pv-ovr-err') || document.querySelector('.screen.on .pv-ovr') || document.querySelector('#__save') || document.getElementById('rdrop') || document.querySelector('.screen.on table.kv'); if (e) e.scrollIntoView({ block: 'center' }); }); await p.screenshot({ path: DIR + '/' + name + '.png', fullPage: false }); };
  const pri = (p) => E(p, () => [...document.querySelectorAll('.screen.on .btn.pri, .screen.on button.pri')].filter((b) => b.offsetParent && !b.disabled && !b.closest('#aiDrawer')).map((b) => b.innerText.trim()));
  const toast = (p) => E(p, () => document.getElementById('toast').textContent);
  const stepText = (p) => E(p, () => document.getElementById('stepBody').innerText.replace(/\s+/g, ' '));
  /* a download complete on disk: read once from here and wait a moment, as other software still touches a new file */
  async function waitFile(name, size, ms) {
    const f = DL + '/' + name, t0 = Date.now();
    while (Date.now() - t0 < (ms || 180000)) {
      if (fs.existsSync(f) && fs.statSync(f).size === size) { try { fs.readFileSync(f).length; } catch (e) { /* once more below */ } await sleep(700); return f; }
      await sleep(250);
    }
    return null;
  }
  /* helpers inside a page: a hidden file input of the test, files of the test folder as File objects, the browser's
     private file system in place of the folder of the user, and a blob saved to the folder of the test under a name */
  async function arm(p) {
    await E(p, () => {
      const i = document.createElement('input'); i.type = 'file'; i.id = '__tf'; i.multiple = true; i.style.display = 'none'; document.body.appendChild(i);
      window.__file = (name) => [...document.getElementById('__tf').files].find((f) => f.name === name);
      window.__sha = async (blob) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))).map((b) => b.toString(16).padStart(2, '0')).join('');
      window.__dir = () => navigator.storage.getDirectory();
      window.__ls = async () => { const out = {}; for await (const [n, h] of (await window.__dir()).entries()) out[n] = h.kind === 'file' ? (await h.getFile()).size : -1; return out; };
      window.__put = async (file, name) => { const h = await (await window.__dir()).getFileHandle(name || file.name, { create: true }), w = await h.createWritable(); await w.write(file); await w.close(); return h; };
      window.__picks = []; window.__saveAs = 0; window.__realPick = window.showDirectoryPicker;
      /* the answer of the window: the root folder of the private file system */
      window.__fakePick = async (o) => { const s = document.querySelector('.screen.on [role=status], #__save [role=status]'); window.__picks.push({ id: o.id, mode: o.mode, startIn: o.startIn ? o.startIn.name : '', shown: s ? s.textContent : '' }); return window.__dir(); };
      window.showDirectoryPicker = window.__fakePick;
      window.showSaveFilePicker = async () => { window.__saveAs++; throw new Error('test: the window "Save as" must not be used'); };
      window.__save = (name, blob) => PV.tiffwrite.download(name, blob);
    });
  }
  const give = async (p, files) => { await (await p.$('#__tf')).uploadFile(...files); };
  async function pull(p, name, expr) {                       // a blob of the page, saved under `name` in the folder of the test
    const size = await E(p, new Function('name', 'return (async () => { const b = await (' + expr + '); window.__save(name, b); return b.size; })()'), name);
    return waitFile(name, size);
  }

  if (mode === 'virtual') { await virtual(browser, openPage, E, W); await browser.close(); return done(errs, [], userDl0, listDl); }

  /* =============================== 1. byte for byte with 0.4.5 =============================== */
  console.log('--- 1. byte for byte: the code of 0.4.5 (git ' + BASE + ') and the code of today write the same files');
  let old = null;
  try { old = { tw: execFileSync('git', ['-C', ROOT, 'show', BASE + ':js/tiffwrite.js'], { encoding: 'utf8', maxBuffer: 1 << 26 }), ov: execFileSync('git', ['-C', ROOT, 'show', BASE + ':js/overviews.js'], { encoding: 'utf8', maxBuffer: 1 << 26 }) }; } catch (e) { old = null; }
  let p = await openPage('index.html'); await arm(p);
  check(await E(p, '!!PV.overviews && !!PV.tiffwrite.streamer && typeof PV.overviews.transparency === "function"'), 'index.html loads js/tiffwrite.js and js/overviews.js of today');
  if (!RUN('1')) console.log('  (part 1 left out)');
  else if (!old) console.log(' skipped  the code of ' + BASE + ' is not in this checkout (no git, or a shallow clone): the comparison needs it');
  else {
    /* the code of 0.4.5 beside the page's own, in a scope of its own: its PV is not the page's */
    await E(p, (o) => {
      const w = { PV: { esc: PV.esc, toast() {}, sha256: PV.sha256, APP: PV.APP, VERSION: PV.VERSION, raster: PV.raster, SAVE_GUARD_MS: 5000 }, GeoTIFF: window.GeoTIFF };
      const d = { addEventListener() {}, querySelectorAll: () => [] };
      new Function('window', 'document', o.tw)(w, d); new Function('window', 'document', o.ov)(w, d);
      window.__old = w.PV;
    }, old);
    check(await E(p, '!!window.__old.overviews.build && !window.__old.tiffwrite.streamer && window.__old.tiffwrite !== PV.tiffwrite'), 'the code of 0.4.5 runs beside it (it has no streamer)');
    await give(p, OLD.map((f) => FXO + '/' + f).concat(PLAIN.map((f) => FX + '/' + f)));
    let same = 0, bytes = 0; const diff = [];
    for (const f of OLD.concat(PLAIN)) {
      const r = await E(p, async (name) => {
        const kind = /^map_/.test(name) ? 'map' : 'image', file = window.__file(name);
        const Ra = await PV.raster.open(file), Rb = await PV.raster.open(file);
        if (PV.overviews.refusal(Ra) || window.__old.overviews.refusal(Rb)) return { skip: PV.overviews.refusal(Ra) + '/' + window.__old.overviews.refusal(Rb) };
        const a = await PV.overviews.build(Ra, { kind }), b = await window.__old.overviews.build(Rb, { kind });
        return { a: await window.__sha(a.blob), b: await window.__sha(b.blob), na: a.blob.size, nb: b.blob.size, sha: a.contentSha === b.contentSha, stats: JSON.stringify(a.stats) === JSON.stringify(b.stats), helpers: a.helpers };
      }, f);
      if (r.skip) { diff.push(f + ' not copied (' + r.skip + ')'); continue; }
      if (r.a === r.b && r.na === r.nb && r.sha && r.stats) { same++; bytes += r.na; } else diff.push(f + ' ' + r.na + ' / ' + r.nb + ' bytes');
    }
    check(same === OLD.length + PLAIN.length && !diff.length, '"Build overviews": ' + same + ' of ' + (OLD.length + PLAIN.length) + ' copies are the same file byte for byte (SHA-256 of ' + (bytes / 1e6).toFixed(1) + ' MB), with the same pixel checksum and statistics' + (diff.length ? ' | differ: ' + diff.join('; ') : ''));
    /* "Save a copy as GeoTIFF": images held in memory, of every kind the writer takes */
    const cases = [{ name: 'u8', dtype: 'UInt8', nb: 3, W: 300, H: 260, epsg: 32635, x0: 458000, y0: 4336000, px: 10, nd: 0 }, { name: 'i16', dtype: 'Int16', nb: 1, W: 513, H: 257, epsg: 32635, x0: 458000, y0: 4336000, px: 20, nd: -32768 },
      { name: 'u16ovr', dtype: 'UInt16', nb: 4, W: 700, H: 600, epsg: 32635, x0: 458000, y0: 4336000, px: 10, nd: 0, ovr: true }, { name: 'u32', dtype: 'UInt32', nb: 2, W: 256, H: 256, epsg: 2100, x0: 700000, y0: 4350000, px: 30, nd: null },
      { name: 'f32geo', dtype: 'Float32', nb: 2, W: 400, H: 450, epsg: 4326, x0: 26.3, y0: 39.2, px: 0.0001, nd: NaN }, { name: 'f64', dtype: 'Float64', nb: 1, W: 130, H: 520, epsg: 32635, x0: 458000, y0: 4336000, px: 5, nd: -9999.5 },
      { name: 'lc', dtype: 'UInt8', nb: 1, W: 600, H: 500, epsg: 4326, x0: 26.3, y0: 39.2, px: 0.00008333, nd: 0, lc: true }, { name: 'composite', dtype: 'Float32', nb: 3, W: 300, H: 260, epsg: 2100, x0: 700000, y0: 4350000, px: 0.5, nd: null, composite: true }];
    await E(p, () => {
      window.__mem = async (c) => {
        const T = PV.tiffwrite.TYPES[c.dtype][2];
        const val = (b, x, y) => (c.dtype === 'Float32' ? ((x === y || (x + 3 * y) % 101 === 0) && c.nd !== null ? NaN : Math.fround(Math.sin(x / 7) * 1e3 + y * 0.001 - b)) : c.dtype === 'Float64' ? (x % 50 === 0 ? -9999.5 : Math.cos(x * y) * 1e-7 + x * 1e10)
          : c.dtype === 'Int16' ? ((x * 37 + y * 101 + b * 7) % 65536) - 32768 : c.dtype === 'UInt16' ? (x * 257 + y * 3 + b * 1000) % 65536 : c.dtype === 'UInt32' ? (x * 2654435761 + y * 40503 + b) % 4294967296 : c.lc ? [10, 20, 30, 40, 50, 60, 80, 0][(Math.floor(x / 9) + Math.floor(y / 7)) % 8] : (x * 3 + y * 5 + b * 60) % 256);
        const bands = Array.from({ length: c.nb }, (_, b) => { const a = new T(c.W * c.H); for (let y = 0; y < c.H; y++) for (let x = 0; x < c.W; x++) a[y * c.W + x] = val(b, x, y); return a; });
        const names = Array.from({ length: c.nb }, (_, b) => ['Blue', 'Green', 'Red', 'NIR'][b] || 'Band ' + (b + 1)), ovr = [];
        if (c.ovr) { const w2 = Math.ceil(c.W / 2), h2 = Math.ceil(c.H / 2), ob = bands.map((a) => { const o = new T(w2 * h2); for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) o[y * w2 + x] = a[2 * y * c.W + 2 * x]; return o; }); ovr.push({ img: PV.vraster._memImg(ob, w2, h2, c.nd), factor: c.W / w2 }); }
        const R = { name: 'unit ' + c.name, virtual: true, img: PV.vraster._memImg(bands, c.W, c.H, c.nd), ovr, W: c.W, H: c.H, nb: c.nb, names, nodata: c.nd, dtype: c.dtype, origin: [c.x0, c.y0], res: [c.px, -c.px], px: c.px, py: c.px, crs: PV.crs.fromEpsg(c.epsg),
          source: { kind: c.lc ? 'landcover' : 'stac', collection: 'unit-' + c.name, year: 2021, datetime: '2025-01-02T10:00:00Z', provider: 'Test', credit: 'Test credit', licence: 'CC BY 4.0', bands: names.map((n) => ({ name: n, scale: 0.0001, offset: -0.1 })),
            classes: c.lc ? [10, 20, 30, 40, 50, 60, 80].map((v) => ({ code: v, name: 'Class ' + v, colour: '#' + (v * 1000).toString(16).padStart(6, '0') })) : undefined } };
        if (c.lc) { R.palette = new Array(256).fill(null); [10, 20, 30, 40, 50, 60, 80].forEach((v) => { R.palette[v] = [v, 255 - v, (v * 3) % 256]; }); }
        if (c.composite) { delete R.source; R.composite = { kind: 'composite', base: { name: 'drone_ortho.tif', bands: 2 }, satellite: { provider: 'Earth Search (Element 84)', collection: 'sentinel-2-c1-l2a', item: 'S2A_T35SMD_20251010T090719_L2A', datetime: '2025-10-10T09:09:46.785Z', bands: [{ name: 'NIR', scale: 0.0001, offset: -0.1 }] } }; }
        R.fingerprint = [R.W, R.H, R.nb, R.dtype, c.x0.toFixed(4), c.y0.toFixed(4), R.px.toPrecision(8)].join('|');
        if (!c.composite) R.contentSha = await PV.tiffwrite.contentSha(R);
        return R;
      };
    });
    let sameW = 0; const diffW = [];
    for (const c of cases) {
      const r = await E(p, async (c) => { const R = await window.__mem(c), a = await PV.tiffwrite.write(R), b = await window.__old.tiffwrite.write(R); return { a: await window.__sha(a.blob), b: await window.__sha(b.blob), name: a.name === b.name, checked: a.checked === b.checked, n: a.blob.size }; }, c);
      if (r.a === r.b && r.name && r.checked) sameW++; else diffW.push(c.name);
    }
    check(sameW === cases.length, '"Save a copy as GeoTIFF": ' + sameW + ' of ' + cases.length + ' images in memory (' + cases.map((c) => c.name).join(', ') + ') give the same file byte for byte, under the same name' + (diffW.length ? ' | differ: ' + diffW.join(', ') : ''));
  }

  if (RUN('1')) {
    let o8 = null; try { o8 = ['js/tiffwrite.js', 'js/overviews.js'].map((f) => execFileSync('git', ['-C', ROOT, 'show', BASE8 + ':' + f], { encoding: 'utf8', maxBuffer: 1 << 26 })); } catch (e) { o8 = null; }
    if (!o8) console.log(' skipped  the code of ' + BASE8 + ' is not in this checkout: the files with transparency are not compared');
    else {
      await E(p, (o) => { const w = { PV: Object.create(PV), GeoTIFF: window.GeoTIFF }, d = { addEventListener() {}, querySelectorAll: () => [] }; o.forEach((t) => new Function('window', 'document', t)(w, d)); window.__old8 = w.PV; }, o8);
      await give(p, TR.concat(RULE).map((f) => FX + '/' + f));
      const diff = []; let bytes = 0, refused = 0;
      for (const f of TR) {
        const r = await E(p, async (name) => { const kind = /^map_/.test(name) ? 'map' : 'image', file = window.__file(name), a = await PV.overviews.build(await PV.raster.open(file), { kind }), b = await window.__old8.overviews.build(await PV.raster.open(file), { kind }); return { a: await window.__sha(a.blob), b: await window.__sha(b.blob), n: b.blob.size, stats: JSON.stringify(a.stats) === JSON.stringify(b.stats) }; }, f);
        bytes += r.n; if (r.a !== r.b || !r.stats) diff.push(f);
      }
      for (const f of RULE) if (await E(p, async (name) => window.__old8.overviews.refusal(await PV.raster.open(window.__file(name))), f)) refused++;
      check(!diff.length && await E(p, 'window.__old8.overviews !== PV.overviews'), '"Build overviews": the ' + TR.length + ' files with an alpha band or a mask that 0.4.8 copied give the same file byte for byte (SHA-256 of ' + (bytes / 1e6).toFixed(1) + ' MB)' + (diff.length ? ' | differ: ' + diff.join(', ') : ''));
      check(refused === RULE.length, 'and the ' + RULE.length + ' files copied since then are those 0.4.8 refused (' + refused + ')');
    }
  }

  /* =============================== 2. transparency =============================== */
  const made = {};
  if (RUN('2')) {
  console.log('--- 2. files with an alpha band or a mask of their own');
  await p.click('#pathCoord');
  await give(p, NEW.concat(NO.map((x) => x[0]), PLAIN).map((f) => FX + '/' + f));
  /* through the link of step 1: an RGBA image */
  await (await p.$('#rfile')).uploadFile(FX + '/rgba_u8_1001x777.tif'); await W(p, 'PV.state.R && PV.state.R.name === "rgba_u8_1001x777.tif"');
  const l1 = await E(p, () => ({ why: PV.overviews.refusal(PV.state.R), links: [...document.querySelectorAll('#stepBody .pv-ovr')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()), tr: PV.overviews.transparency(PV.state.R) }));
  check(l1.why === '' && l1.links.length === 1 && l1.links[0] === 'Build overviews ' + NOTE && l1.tr.src === 'alpha' && JSON.stringify(await pri(p)) === '["Continue"]', 'an RGBA image is offered the copy with the words of every other file; Continue stays the one primary button: "' + l1.links[0] + '"');
  await E(p, () => { PV.overviews._UI.last = null; document.querySelector('#stepBody [data-pv-ovr]').click(); });
  await W(p, '!PV.overviews._UI.busy && !!PV.overviews._UI.last && !!PV.state.R && !!PV.state.R.builtFrom');   // and the page has taken the copy
  const u1 = await E(p, () => { const o = PV.overviews._UI.last, R = PV.state.R; return { name: o.name, bytes: o.bytes, checked: o.checked, tr: o.transparency, stats: o.stats.map((s) => +s.valid_percent.toFixed(2)), R: R.name, ovr: R.ovr.length, from: R.builtFrom, line: document.querySelector('#rdrop .muted').innerText, picks: window.__picks.length, toast: document.getElementById('toast').textContent }; });
  const f1 = await waitFile(u1.name, u1.bytes);
  check(u1.checked && u1.tr.by === 'alpha' && u1.tr.alpha.join() === '3' && u1.stats[0] === u1.stats[1] && u1.stats[0] < 100 && u1.stats[3] === 100 && !!f1, 'built in the page: ' + u1.name + ', the colour bands count ' + u1.stats[0] + ' % of the pixels as valid and the alpha band all of them');
  check(u1.R === u1.name && u1.ovr === 2 && u1.from === 'rgba_u8_1001x777.tif' && u1.line === 'Copy of rgba_u8_1001x777.tif with overviews, in your downloads. rgba_u8_1001x777.tif is unchanged.' && u1.picks === 0 && u1.toast === 'Saved ' + u1.name + '. The page uses it now.',
    'a copy that fits in memory is saved as before, to the downloads, and nothing asks where: "' + u1.line + '"');
  if (f1) manifest.cases.push({ name: 'rgba_u8 (the link of step 1)', original: FX + '/rgba_u8_1001x777.tif', copy: f1, kind: 'image', bigtiff: false, cog: true });
  await shot(p, '2_rgba_copy_step1');
  /* every file with transparency, built by the page */
  for (const f of NEW) {
    const kind = /^map_/.test(f) ? 'map' : 'image';
    const r = await E(p, async (name, kind) => {
      const R = await PV.raster.open(window.__file(name)), why = PV.overviews.refusal(R); if (why) return { why };
      const o = await PV.overviews.build(R, { kind }); window.__made = window.__made || {}; window.__made[name] = o.blob;
      const C = await PV.raster.open(new File([o.blob], o.name));
      return { why, name: o.name, bytes: o.bytes, method: o.method, levels: o.levels, checked: o.checked, sha: o.contentSha, tr: o.transparency, hasMask: C.hasMask, mask: !!C.mask, ovr: C.ovr.length, again: PV.overviews.refusal(C), extra: C.img.fileDirectory.ExtraSamples ? Array.from(C.img.fileDirectory.ExtraSamples).join() : '', src: R.img.fileDirectory.ExtraSamples ? Array.from(R.img.fileDirectory.ExtraSamples).join() : '' };
    }, f, kind);
    const file = r.why ? null : await pull(p, 'mem_' + r.name, 'window.__made[' + JSON.stringify(f) + ']');
    check(r.why === '' && r.checked && !!file && r.ovr === r.levels && r.again === 'has' && r.extra === r.src && r.hasMask === r.tr.mask && r.mask === r.tr.mask,
      f + ': ' + r.method + ', ' + r.levels + ' levels, valid pixels taken from ' + (r.tr.by === 'none' ? 'nothing (the alpha band is a band like the others)' : r.tr.by === 'mask' ? 'the mask' : 'the alpha band') + (r.tr.mask ? '; the page reads the mask of its own copy' : '') + (r.extra ? '; ExtraSamples ' + r.extra + ' as in the file' : '') + (r.why ? ' NOT COPIED: ' + r.why : ''));
    if (file) { made[f] = file; manifest.cases.push({ name: f.replace(/\.tif$/, ''), original: FX + '/' + f, copy: file, kind, method: r.method, content_sha256: r.sha, bigtiff: false, cog: true, rule: RULE.indexOf(f) >= 0 || undefined, nodata: /huge/.test(f) ? -Number.MAX_VALUE : undefined }); }
  }
  for (const f of PLAIN) {                                   // the copies in memory the streamed ones are compared with
    const r = await E(p, async (name) => { const R = await PV.raster.open(window.__file(name)), o = await PV.overviews.build(R, { kind: /^map_/.test(name) ? 'map' : 'image' }); window.__made[name] = o.blob; return { name: o.name, sha: o.contentSha, method: o.method }; }, f);
    const file = await pull(p, 'mem_' + r.name, 'window.__made[' + JSON.stringify(f) + ']');
    if (file) { made[f] = file; manifest.cases.push({ name: f.replace(/\.tif$/, ''), original: FX + '/' + f, copy: file, kind: /^map_/.test(f) ? 'map' : 'image', method: r.method, content_sha256: r.sha, bigtiff: false, cog: true }); }
  }
  saveManifest();
  /* the files the page still does not copy: no link, and the check gives the command */
  /* a drone orthophoto with NoData and an alpha band is offered the copy like any other file, without one more word */
  await (await p.$('#rfile')).uploadFile(FX + '/nd_ms7a_f32_613x511.tif'); await W(p, 'PV.state.R && PV.state.R.name === "nd_ms7a_f32_613x511.tif"');
  const l2 = await E(p, () => ({ links: [...document.querySelectorAll('#stepBody .pv-ovr')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()), ck: [...document.querySelectorAll('#checkList .ck')].map((c) => c.innerText.replace(/\s+/g, ' ')).find((c) => /No overviews/.test(c)) || '' }));
  check(l2.links.length === 1 && l2.links[0] === 'Build overviews ' + NOTE && !/gdaladdo/.test(l2.ck), 'an orthophoto with NoData and an alpha band is offered the copy with the words of every other file: "' + l2.links[0] + '"');
  await shot(p, '2_nodata_alpha_step1');
  for (const [f, what] of NO) {
    await (await p.$('#rfile')).uploadFile(FX + '/' + f); await W(p, 'PV.state.R && PV.state.R.name === ' + JSON.stringify(f));
    const r = await E(p, () => ({ why: PV.overviews.refusal(PV.state.R), links: document.querySelectorAll('.pv-ovr').length, ck: [...document.querySelectorAll('#checkList .ck')].map((c) => c.innerText.replace(/\s+/g, ' ')).find((c) => /No overviews/.test(c)) || '' }));
    check(r.why === 'lossy' && r.links === 0 && /The page cannot copy this file\. Add overviews inside it: gdaladdo --config TIFF_USE_OVR NO -r average /.test(r.ck), f + ' (' + what + '): not offered, and the check "No overviews" gives the gdaladdo command');
  }

  /* =============================== 3. a copy written to a folder the user chooses =============================== */
  console.log('--- 3. a copy too large to hold in memory: written to a folder the user chooses');
  const api = await E(p, () => ({ proto: location.protocol, real: typeof window.__realPick, can: PV.tiffwrite.canPick(), secure: window.isSecureContext, writable: typeof FileSystemWritableFileStream, remove: typeof FileSystemHandle.prototype.remove }));
  check(api.proto === 'file:' && api.real === 'function' && api.can && api.writable === 'function', 'a page opened from file:// has showDirectoryPicker and the writable stream (secure context: ' + api.secure + '; a handle can be removed: ' + (api.remove === 'function') + ')');
  /* a browser without that window: above the limit the page says what 0.4.5 said */
  await (await p.$('#rfile')).uploadFile(FX + '/img_f32_1700x1300.tif'); await W(p, 'PV.state.R && PV.state.R.name === "img_f32_1700x1300.tif"');
  const noApi = await E(p, () => { const keep = PV.tiffwrite.canPick; PV.tiffwrite.STREAM_FROM = 0; PV.tiffwrite.canPick = () => false; const h = PV.overviews.checkHint(PV.state.R), why = PV.overviews.refusal(PV.state.R); PV.tiffwrite.canPick = keep; return { why, text: h.text, cmd: h.cmd, with: PV.overviews.refusal(PV.state.R) }; });
  check(noApi.why === 'big' && noApi.text === 'Too large to copy here. Add overviews inside it:' && /^gdaladdo --config TIFF_USE_OVR NO -r average /.test(noApi.cmd) && noApi.with === '', 'in a browser without that window a file above the limit keeps the words of 0.4.5 ("' + noApi.text + '" and the command); with it the copy is offered');
  /* the window closed without a choice, or the page not allowed to save there (the browser answers the same): nothing changes */
  await (await p.$('#rfile')).uploadFile(FX + '/img_f32_1700x1300.tif'); await W(p, 'PV.state.R && PV.state.R.name === "img_f32_1700x1300.tif" && !!document.querySelector("#stepBody [data-pv-ovr]")');
  await E(p, () => { window.showDirectoryPicker = async () => { window.__picks.push('closed'); throw new DOMException('The user aborted a request.', 'AbortError'); }; document.querySelector('#stepBody [data-pv-ovr]').click(); });
  await sleep(600);
  const ab = await E(p, async () => ({ busy: PV.overviews._UI.busy, err: PV.overviews._UI.err, link: !!document.querySelector('#stepBody [data-pv-ovr]'), R: PV.state.R.name, picks: window.__picks.length, ls: Object.keys(await window.__ls()).length }));
  check(!ab.busy && !ab.err && ab.link && ab.R === 'img_f32_1700x1300.tif' && ab.picks === 1 && ab.ls === 0, 'the window closed without a choice: no message, no file, the link is there as before');
  /* cancelled while the tiles are written: the new file goes away */
  await E(p, () => {
    window.showDirectoryPicker = window.__fakePick; window.__picks = []; window.__real = PV.tiffwrite.fileSink; window.__seen = [];
    PV.tiffwrite.fileSink = async (h) => { const s = await window.__real(h), w = s.write.bind(s); let n = 0; s.write = async (d) => { await w(d); if (++n === 2) { const st = document.querySelector('[role=status]'); window.__seen.push(st ? st.textContent : '', !!document.querySelector('[data-pv-ovrstop]')); document.querySelector('[data-pv-ovrstop]').click(); const st2 = document.querySelector('[role=status]'); window.__seen.push(st2 ? st2.textContent : '', !!document.querySelector('[data-pv-ovrstop]')); window.__seen.push(window.__leave()); } }; return s; };
    window.__leave = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };   // whether the browser would ask before the page is left
    /* the question of this copy alone: the page may ask for reasons of its own as well */
    window.__guards = []; const add = window.addEventListener, rem = window.removeEventListener;
    window.addEventListener = function (t, f) { if (t === 'beforeunload') window.__guards.push(['on', f]); return add.apply(window, arguments); };
    window.removeEventListener = function (t, f) { if (t === 'beforeunload') window.__guards.push(['off', f]); return rem.apply(window, arguments); };
    document.querySelector('#stepBody [data-pv-ovr]').click();
  });
  await W(p, '!PV.overviews._UI.busy');
  const cn = await E(p, async () => ({ err: PV.overviews._UI.err, R: PV.state.R.name, link: !!document.querySelector('#stepBody [data-pv-ovr]'), ls: await window.__ls(), picks: window.__picks, seen: window.__seen, guards: window.__guards.map((g) => g[0]).join(), sameGuard: new Set(window.__guards.map((g) => g[1])).size === 1 }));
  check(!cn.err && cn.R === 'img_f32_1700x1300.tif' && cn.link && Object.keys(cn.ls).length === 0 && cn.picks.length === 1 && /^Building overviews… \d+ %$/.test(cn.seen[0]) && cn.seen[1] === true,
    'Cancel while the tiles are written ("' + cn.seen[0] + '" with Cancel beside it): the file that was begun is gone, no message, the page keeps the file it had');
  check(cn.picks[0].id === 'pv-copy' && cn.picks[0].mode === 'readwrite' && cn.picks[0].shown === 'Choose a folder for the copy…', 'the page asks once, for a folder it may save in; while the window is open it says "' + cn.picks[0].shown + '"');
  check(cn.seen[2] === 'Stopping…' && cn.seen[3] === false, 'after Cancel the page says "' + cn.seen[2] + '" until the write has stopped, with no button');
  check(cn.guards === 'on,off' && cn.sameGuard && cn.seen[4] === true, 'the browser asks before the page is closed or reloaded while the copy is written; the question is taken away when the write has stopped');
  /* cancelled while the browser puts the finished file in its place (close() of many gigabytes takes a while) */
  await E(p, () => { PV.tiffwrite.fileSink = async (h) => { const s = await window.__real(h), c = s.close.bind(s); s.close = async () => { document.querySelector('[data-pv-ovrstop]').click(); await c(); window.__closed = (await h.getFile()).size; }; return s; }; document.querySelector('#stepBody [data-pv-ovr]').click(); });
  await W(p, '!PV.overviews._UI.busy');
  const cc = await E(p, async () => ({ err: PV.overviews._UI.err, ls: await window.__ls(), closed: window.__closed, R: PV.state.R.name }));
  check(!cc.err && cc.closed > 1e6 && Object.keys(cc.ls).length === 0 && cc.R === 'img_f32_1700x1300.tif', 'Cancel while the file is closed: the finished file (' + (cc.closed / 1e6).toFixed(1) + ' MB) is removed all the same');
  /* files that are already in the folder: the original itself, and one with the name of the copy. Neither is touched, with
     and without a handle of the original, after Cancel and after a whole copy */
  const FN = 'img_f32_1700x1300.tif', CN = 'img_f32_1700x1300_ovr.tif';
  await E(p, async (FN, CN) => {
    window.__src = await window.__put(window.__file(FN)); window.__early = await window.__put(new File([new Uint8Array(1234).fill(7)], CN));
    window.__untouched = async () => { const f = await window.__early.getFile(), b = new Uint8Array(await f.arrayBuffer()), g = await window.__src.getFile(); return b.length === 1234 && b.every((v) => v === 7) && f.lastModified === window.__t0[0] && g.lastModified === window.__t0[1] && await window.__sha(g) === await window.__sha(window.__file(FN)); };
    window.__t0 = [(await window.__early.getFile()).lastModified, (await window.__src.getFile()).lastModified];
  }, FN, CN);
  for (const [handle, cancel] of [[true, true], [false, true], [true, false], [false, false]]) {
    await E(p, (handle, cancel) => {
      window.__picks = []; PV.overviews._UI.last = null; PV.state.handles.raster = handle ? window.__src : null;
      PV.tiffwrite.fileSink = !cancel ? window.__real : async (h) => { window.__begun = h.name; const s = await window.__real(h), w = s.write.bind(s); s.write = async (d) => { await w(d); PV.overviews._UI.ctl.cancelled = true; }; return s; };
      document.querySelector('#stepBody [data-pv-ovr]').click();
    }, handle, cancel);
    await W(p, cancel ? '!PV.overviews._UI.busy' : '!PV.overviews._UI.busy && !!PV.overviews._UI.last && !!PV.state.R && !!PV.state.R.builtFrom');
    const r = await E(p, async () => ({ ls: Object.keys(await window.__ls()).sort().join(), ok: await window.__untouched(), begun: window.__begun, startIn: window.__picks[0].startIn, n: window.__picks.length, err: PV.overviews._UI.err, R: PV.state.R.name, last: PV.overviews._UI.last && PV.overviews._UI.last.name }));
    const N2 = 'img_f32_1700x1300_ovr_2.tif';
    check(r.ok && !r.err && r.n === 1 && r.startIn === (handle ? FN : '') && (cancel ? r.begun === N2 && r.ls === [FN, CN].sort().join() && r.R === FN : r.R === N2 && r.last === N2 && r.ls === [FN, CN, N2].sort().join()),
      'the folder holds the original and another ' + CN + ', the page has ' + (handle ? 'the handle of the original (the window opens in its folder)' : 'no handle of the original') + ', ' + (cancel ? 'Cancel' : 'the whole copy') + ': both files stay byte for byte, the copy goes to ' + N2 + (cancel ? ', which is gone again' : ''));
    if (!cancel) {                                          // back to the file without overviews
      await E(p, async () => { PV.state.handles.raster = null; await (await window.__dir()).removeEntry('img_f32_1700x1300_ovr_2.tif'); });
      await (await p.$('#rfile')).uploadFile(FX + '/' + FN); await W(p, 'PV.state.R && PV.state.R.name === "img_f32_1700x1300.tif" && !!document.querySelector("#stepBody [data-pv-ovr]")');
    }
  }
  /* a folder with the name of the copy, and a folder the disk does not let the page write in */
  const od = await E(p, async (CN) => {
    const d = await window.__dir(); await d.removeEntry(CN); await d.removeEntry('img_f32_1700x1300.tif'); await d.getDirectoryHandle(CN, { create: true });
    const t = await PV.tiffwrite.pick(CN, null), name = t.handle.name; await PV.tiffwrite.discard(t); await d.removeEntry(CN);
    const keep = window.showDirectoryPicker; let msg = '';
    window.showDirectoryPicker = async () => ({ getFileHandle: async (n, o) => { throw o && o.create ? new DOMException('test: read-only', 'NoModificationAllowedError') : new DOMException('test: none', 'NotFoundError'); } });
    try { await PV.tiffwrite.pick(CN, null); } catch (e) { msg = e.userMsg; }
    window.showDirectoryPicker = keep;
    return { name, msg, ls: Object.keys(await window.__ls()).length };
  }, CN);
  check(od.name === 'img_f32_1700x1300_ovr_2.tif' && od.msg === 'The copy could not be written there. Check the free space of the disk, or choose another folder.' && od.ls === 0, 'a folder named like the copy is not a free name either (' + od.name + '); a folder the page cannot write in: "' + od.msg + '"');
  /* the disk fails in the middle: a short message with the command, and no file */
  await E(p, async () => {
    window.__picks = [];
    PV.tiffwrite.fileSink = window.__real;
    /* the writable stream of the browser itself refuses its third write, as a full disk would */
    const cw = FileSystemFileHandle.prototype.createWritable; window.__cw = cw;
    FileSystemFileHandle.prototype.createWritable = async function () { const w = await cw.apply(this, arguments), wr = w.write.bind(w); let n = 0; w.write = async (d) => { if (++n === 3) throw new DOMException('test: the disk is full', 'QuotaExceededError'); return wr(d); }; return w; };
    document.querySelector('#stepBody [data-pv-ovr]').click();
  });
  await W(p, '!PV.overviews._UI.busy');
  const fl = await E(p, async () => { FileSystemFileHandle.prototype.createWritable = window.__cw; return { err: PV.overviews._UI.err, cmd: PV.overviews._UI.errCmd, shown: (document.querySelector('#stepBody .pv-ovr-err') || {}).innerText || '', ls: await window.__ls(), R: PV.state.R.name, checks: document.getElementById('checkList').innerText, link: !!document.querySelector('#stepBody [data-pv-ovr]') }; });
  check(fl.err === 'The copy could not be written there. Check the free space of the disk, or choose another folder.' && fl.cmd === '' && fl.shown === fl.err && Object.keys(fl.ls).length === 0 && fl.R === 'img_f32_1700x1300.tif' && fl.link && !/could not be written/.test(fl.checks),
    'a disk that refuses a write in the middle: "' + fl.err + '" under the link (not in the checks), no file is left, and the link is there to try again');
  await shot(p, '3_write_failed');
  /* a file that was written but does not read back as the pixels of the original: removed */
  await E(p, () => {
    window.__picks = [];
    PV.tiffwrite.fileSink = async (h) => { const s = await window.__real(h), w = s.write.bind(s); let n = 0; s.write = async (d) => { if (++n === 2) { const u = d instanceof Uint8Array ? d.slice() : new Uint8Array(await d.arrayBuffer()); for (let i = 2000; i < 2400; i++) u[i] ^= 255; return w(u); } return w(d); }; return s; };
    document.querySelector('#stepBody [data-pv-ovr]').click();
  });
  await W(p, '!PV.overviews._UI.busy');
  const dm = await E(p, async () => ({ err: PV.overviews._UI.err, cmd: PV.overviews._UI.errCmd, ls: await window.__ls(), R: PV.state.R.name }));
  check(dm.err === 'The copy could not be read back. Try again, or choose another folder.' && dm.cmd === '' && Object.keys(dm.ls).length === 0 && dm.R === 'img_f32_1700x1300.tif', 'a file whose bytes were damaged on the way does not pass the check after writing and is removed: "' + dm.err + '"');
  await E(p, () => { PV.tiffwrite.fileSink = window.__real; });

  /* the copy itself: written piece by piece, read back from the disk, the page goes on with it through its handle */
  await E(p, () => { window.__picks = []; PV.overviews._UI.last = null; window.__beat = []; window.__texts = new Set(); let t = performance.now(); window.__iv = setInterval(() => { const n = performance.now(); window.__beat.push(n - t); t = n; const s = document.querySelector('.pv-ovr [role=status]'); if (s) window.__texts.add(s.textContent.replace(/\d+ %/, 'N %')); }, 50); document.querySelector('#stepBody [data-pv-ovr]').click(); });
  await sleep(250); await shot(p, '3_progress_with_cancel');
  await W(p, '!PV.overviews._UI.busy && !!PV.overviews._UI.last && !!PV.state.R && !!PV.state.R.builtFrom');   // and the page has taken the copy
  const s3 = await E(p, async () => {
    clearInterval(window.__iv);
    const o = PV.overviews._UI.last, R = PV.state.R, h = PV.state.handles.raster, ls = await window.__ls();
    return { name: o.name, bytes: o.bytes, streamed: o.streamed, bigtiff: o.bigtiff, checked: o.checked, kept: o.blob === null && o.file === null, sha: o.contentSha, R: R.name, ovr: R.ovr.length, from: R.builtFrom, saved: R.builtSaved, isFile: R.blob instanceof File, size: R.size,
      handle: !!h && h.name, same: !!h && R.blob.size === (await h.getFile()).size, line: document.querySelector('#rdrop .muted').innerText, toast: document.getElementById('toast').textContent, picks: window.__picks.length, ls, texts: [...window.__texts], maxGap: Math.round(Math.max.apply(null, window.__beat)), roles: PV.state.roles.join(), saveAs: window.__saveAs };
  });
  check(s3.streamed && !s3.bigtiff && s3.checked && s3.kept && s3.picks === 1 && s3.ls[s3.name] === s3.bytes && Object.keys(s3.ls).length === 1, 'written to the chosen folder a row of tiles at a time: ' + s3.name + ', ' + (s3.bytes / 1e6).toFixed(1) + ' MB, a classic TIFF, read back from the disk and checked; the page asked once and holds no copy of it');
  check(s3.R === s3.name && s3.ovr === 3 && s3.from === 'img_f32_1700x1300.tif' && s3.saved === 'file' && s3.isFile && s3.handle === s3.name && s3.same && s3.size === s3.bytes, 'the page goes on with the copy read from the disk through its handle (' + s3.ovr + ' overviews), and keeps the handle for the next visit');
  check(s3.line === 'Copy of img_f32_1700x1300.tif with overviews, where you saved it. img_f32_1700x1300.tif is unchanged.' && s3.toast === 'Saved ' + s3.name + '. The page uses it now.' && !DASH.test(s3.line + s3.toast) && JSON.stringify(await pri(p)) === '["Continue"]',
    'the line of the file says where the copy is: "' + s3.line + '"; one primary button');
  check(s3.texts.indexOf('Building overviews… N %') >= 0 && s3.texts.indexOf('Checking the copy… N %') >= 0 && s3.saveAs === 0, 'progress while it works: ' + s3.texts.join(' | ') + ' (the longest pause of a 50 ms timer of the page: ' + s3.maxGap + ' ms); the window "Save as", which empties a file that is chosen, was never asked for');
  check(fs.readdirSync(DL).filter((f) => f === s3.name).length === 0, 'nothing went to the downloads: the copy is only where it was saved');
  await shot(p, '3_streamed_copy_step1');
  const fs3 = await pull(p, 'stream_' + s3.name, 'PV.state.handles.raster.getFile()');
  if (fs3) manifest.cases.push({ name: 'img_f32_1700x1300, written to a file (the link of step 1)', original: FX + '/img_f32_1700x1300.tif', copy: fs3, kind: 'image', content_sha256: s3.sha, bigtiff: false, same_as: made['img_f32_1700x1300.tif'], cog: false });
  /* the BigTIFF layout asked for small files: with a mask, with an alpha band, and a map; read by the page's own reader */
  for (const f of ['mask_f32_7b_613x511.tif', 'rgba_u8_1001x777.tif', 'nd_mask_f32_band_613x511.tif', 'map_u8_2100x1500.tif']) {
    const kind = /^map_/.test(f) ? 'map' : 'image';
    const r = await E(p, async (name, kind) => {
      const TW = PV.tiffwrite; TW.BIG_FROM = 0;
      try {
        const R = await PV.raster.open(window.__file(name)), h = await (await window.__dir()).getFileHandle('big_' + name, { create: true }), sink = await TW.fileSink(h);
        const o = await PV.overviews.build(R, { kind, sink, reopen: () => h.getFile() });
        const file = await h.getFile(), C = await PV.raster.open(file), head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
        const px = await PV.raster.readPixel(C, 100, 100), px0 = await PV.raster.readPixel(R, 100, 100), deep = C.ovr[C.ovr.length - 1].img, dv = await deep.readRasters({ window: [0, 0, 2, 2], interleave: false });
        window.__bigh = window.__bigh || {}; window.__bigh[name] = h;
        return { bigtiff: o.bigtiff, streamed: o.streamed, checked: o.checked, bytes: o.bytes, size: file.size, magic: head[2], sha: o.contentSha, method: o.method, big: C.tiff.bigTiff, ovr: C.ovr.length, levels: o.levels, hasMask: C.hasMask, mask: !!C.mask, fp: C.fingerprint === R.fingerprint, px: JSON.stringify(px) === JSON.stringify(px0), deep: dv[0].length === 4 };
      } finally { TW.BIG_FROM = null; }
    }, f, kind);
    const file = await pull(p, 'big_' + f.replace(/\.tif$/, '_ovr.tif'), 'window.__bigh[' + JSON.stringify(f) + '].getFile()');
    check(r.bigtiff && r.streamed && r.checked && r.magic === 43 && r.big === true && r.size === r.bytes && r.ovr === r.levels && r.fp && r.px && r.deep && !!file,
      f + ' as a BigTIFF (' + (r.bytes / 1e6).toFixed(2) + ' MB): the page reads it with its own reader, ' + r.ovr + ' overviews' + (r.hasMask ? ', the mask' : '') + ', the same pixel under a point, the same fingerprint');
    if (file) manifest.cases.push({ name: f.replace(/\.tif$/, '') + ', BigTIFF', original: FX + '/' + f, copy: file, kind, method: r.method, content_sha256: r.sha, bigtiff: true, same_as: made[f], cog: false, rule: RULE.indexOf(f) >= 0 || undefined });
  }
  saveManifest();
  await E(p, () => { PV.tiffwrite.STREAM_FROM = null; });
  }
  await closePage(p);

  /* a saved session of sample.html comes back with the copy, from its handle */
  if (RUN('3b')) {
  console.log('--- 3b. sample.html: the copy written to a folder, and the session that remembers it');
  p = await openPage('sample.html'); await arm(p);
  await give(p, [FXO + '/map_big_7000x6000.tif']);
  await E(p, async () => { const h = await window.__put(window.__file('map_big_7000x6000.tif')); window.__maph = h; await PV._smp.openMap(await h.getFile(), { handle: h }); });
  await W(p, 'PV.smpState.map && PV.smpState.areaState === "toolarge"', 240000);
  const m0 = await E(p, () => ({ note: (document.getElementById('ovrNote') || {}).innerText || '', can: PV.overviews.can(PV.smpState.map.R) }));
  check(m0.can && m0.note === 'The map is too large to read whole and has no overviews. Build overviews ' + NOTE, 'a map above 40 million pixels: the note offers the link as before');
  await E(p, () => { PV.tiffwrite.STREAM_FROM = 0; window.__picks = []; PV.overviews._UI.last = null; document.querySelector('[data-pv-ovr="map"]').click(); });
  await W(p, '!PV.overviews._UI.busy && !!PV.overviews._UI.last', 600000);
  await W(p, 'PV.smpState.map && PV.smpState.map.builtFrom && PV.smpState.areaState !== "running" && PV.smpState.areaState !== "idle"', 600000);
  const m1 = await E(p, async () => { const o = PV.overviews._UI.last, M = PV.smpState.map, h = PV._smp.SES.handles.map; PV._smp.saveSession(); return { name: o.name, streamed: o.streamed, method: o.method, bytes: o.bytes, M: M.name, from: M.builtFrom, saved: M.builtSaved, ovr: M.R.ovr.length, state: PV.smpState.areaState, handle: h && h.name, picks: window.__picks.map((x) => x.startIn).join(), classes: PV.smpState.classes.length }; });
  check(m1.streamed && m1.method === 'mode' && m1.M === m1.name && m1.from === 'map_big_7000x6000.tif' && m1.saved === 'file' && m1.ovr > 0 && m1.state === 'done' && m1.handle === m1.name && m1.picks === 'map_big_7000x6000.tif' && m1.classes > 1,
    'sample.html: ' + m1.name + ' written to the chosen folder (' + (m1.bytes / 1e6).toFixed(1) + ' MB, mode); the page counts its ' + m1.classes + ' classes on an overview and holds the handle of the copy; the window opened in the folder of the map');
  await sleep(900);
  const sv = await E(p, () => { const l = JSON.parse(localStorage.getItem('pv1:sess:sample') || '{"list":[]}').list; return l[0] ? l[0].data.map : null; });
  check(!!sv && sv.name === m1.name && sv.builtFrom === 'map_big_7000x6000.tif' && sv.builtSaved === 'file', 'the saved session names the copy and that it was saved where the user chose');
  await sleep(700); await p.reload({ timeout: 120000 }); await sleep(400); await arm(p);
  await W(p, '!!document.getElementById("sessGo")', 60000).catch(() => {});
  const card = await E(p, () => !!document.getElementById('sessGo'));
  if (card) await p.click('#sessGo');
  await W(p, '!PV._smp.SES.resume && PV.smpState.map && PV.smpState.areaState === "done"', 300000).catch(() => {});
  const m2 = await E(p, () => { const M = PV.smpState.map, RS = PV._smp.SES.resume; return { M: M && M.name, from: M && M.builtFrom, saved: M && M.builtSaved, ovr: M ? M.R.ovr.length : -1, handle: PV._smp.SES.handles.map && PV._smp.SES.handles.map.name, row: [...document.querySelectorAll('#stepBody table.kv tr')].map((r) => r.innerText.replace(/\s+/g, ' ')).find((t) => /^File/.test(t)) || '',
    why: M ? '' : JSON.stringify({ resume: !!RS, msg: RS && RS.msg, busy: RS && RS.busy, state: PV.smpState.areaState, err: PV.smpState.mapErr, toast: document.getElementById('toast').textContent, bar: (document.getElementById('sessBar') || {}).innerText || '' }) }; });
  check(card && m2.M === m1.name && m2.from === 'map_big_7000x6000.tif' && m2.saved === 'file' && m2.ovr > 0 && m2.handle === m1.name && /Copy of map_big_7000x6000\.tif with overviews, where you saved it\. map_big_7000x6000\.tif is unchanged\./.test(m2.row),
    'after a reload, Continue brings the copy back from its handle, no file is chosen: "' + m2.row + '"' + (m2.why ? ' | the page: ' + m2.why : ''));
  await shot(p, '3b_sample_continued');
  await closePage(p);
  }

  /* =============================== 4. "Save a copy as GeoTIFF" to a file =============================== */
  if (RUN('4')) {
  console.log('--- 4. "Save a copy as GeoTIFF": an image above the limit goes to a folder');
  p = await openPage('index.html'); await arm(p);
  await p.click('#pathCoord');
  await E(p, async () => { const d = await window.__dir(); for (const n of Object.keys(await window.__ls())) await d.removeEntry(n); });   // the files the parts before left in the private file system
  const cs = await E(p, async () => {
    const TW = PV.tiffwrite, T = Float32Array, W = 700, H = 600, nb = 3;
    const bands = Array.from({ length: nb }, (_, b) => { const a = new T(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) a[y * W + x] = Math.fround(Math.sin(x / 9 + b) * 100 + y * 0.01); return a; });
    const R = { name: 'unit big', virtual: true, img: PV.vraster._memImg(bands, W, H, null), ovr: [], W, H, nb, names: ['Red', 'NIR', 'S2 SWIR1'], nodata: null, dtype: 'Float32', origin: [458000, 4336000], res: [0.05, -0.05], px: 0.05, py: 0.05, crs: PV.crs.fromEpsg(32635),
      composite: { kind: 'composite', base: { name: 'drone_ortho.tif', bands: 2 }, satellite: { provider: 'Earth Search (Element 84)', collection: 'sentinel-2-c1-l2a', item: 'S2A_T35SMD_20251010T090719_L2A', datetime: '2025-10-10T09:09:46.785Z', bands: [{ name: 'SWIR1', scale: 0.0001, offset: -0.1 }] } } };
    R.contentSha = await TW.contentSha(R); window.__R = R;
    const huge = Object.assign({}, R, { W: 60000, H: 60000 }), keep = TW.canPick, out = { can: [TW.canSave(R), TW.canStream(R), TW.canSave(huge), TW.canStream(huge)].join() };
    TW.canPick = () => false; out.without = [TW.canStream(R), TW.canStream(huge)].join(); out.lineWithout = PV.stacpanel.entry({ role: 'interp', R: huge }); TW.canPick = keep;
    out.line = PV.stacpanel.entry({ role: 'interp', R }); out.lineHuge = PV.stacpanel.entry({ role: 'interp', R: huge });
    try { await TW.write(huge); out.big = 'no error'; } catch (e) { out.big = e.userMsg; }
    const mem = await TW.write(R); window.__memCopy = mem.blob; out.memName = mem.name; out.memChecked = mem.checked;
    /* the link itself, as the Raster step shows it */
    const host = document.createElement('div'); host.id = '__save'; host.innerHTML = TW.linkHtml(true); document.getElementById('stepBody').appendChild(host); TW.current = () => window.__R;
    return out;
  });
  check(cs.can === 'true,false,false,true' && cs.without === 'false,false' && !/data-pv-savecopy/.test(cs.line) && !/data-pv-savecopy/.test(cs.lineWithout) && /data-pv-savecopy/.test(cs.lineHuge) && /^This image is too large to save in the browser \(\d+\.\d GB\)\. The project file loads it again instead\.$/.test(cs.big),
    'the user\'s image with satellite bands added gets the link "Save a copy as GeoTIFF" only above the limit, where the browser can write to a folder; a small one shows no line, as before, and write() without a file still says: "' + cs.big + '"');
  /* below the limit: as before, to the downloads, and no Cancel */
  await E(p, () => { window.__picks = []; PV.tiffwrite._UI.last = null; document.querySelector('#__save [data-pv-savecopy]').click(); });
  await W(p, '!PV.tiffwrite._UI.busy && !!PV.tiffwrite._UI.last');
  const small = await E(p, () => ({ name: PV.tiffwrite._UI.last.name, bytes: PV.tiffwrite._UI.last.bytes, streamed: !!PV.tiffwrite._UI.last.streamed, picks: window.__picks.length, toast: document.getElementById('toast').textContent }));
  const fsm = await waitFile(small.name, small.bytes);
  check(!small.streamed && small.picks === 0 && !!fsm && small.toast === 'Copy saved: ' + small.name + '. It opens in step 1 like any GeoTIFF.', 'below the limit the copy is saved as before, to the downloads: ' + small.name);
  /* above it (the limit lowered for the test): asked once, Cancel, then the whole copy */
  await E(p, () => { PV.tiffwrite.STREAM_FROM = 0; PV.tiffwrite._UI.last = null; window.__picks = []; window.__real = PV.tiffwrite.fileSink; window.__seen = [];
    PV.tiffwrite.fileSink = async (h) => { const s = await window.__real(h), w = s.write.bind(s); let n = 0; s.write = async (d) => { await w(d); if (++n === 1) { window.__seen.push(document.querySelector('#__save [role=status]').textContent, !!document.querySelector('[data-pv-savestop]')); document.querySelector('[data-pv-savestop]').click(); } }; return s; };
    document.querySelector('#__save [data-pv-savecopy]').click(); });
  await W(p, '!PV.tiffwrite._UI.busy');
  const c4 = await E(p, async () => ({ err: PV.tiffwrite._UI.err, last: PV.tiffwrite._UI.last, ls: await window.__ls(), seen: window.__seen, link: !!document.querySelector('#__save [data-pv-savecopy]') }));
  check(!c4.err && !c4.last && Object.keys(c4.ls).length === 0 && /^Saving a copy… \d+ %$/.test(c4.seen[0]) && c4.seen[1] === true && c4.link, 'above the limit: "' + c4.seen[0] + '" with Cancel beside it; cancelled, no file is left and no message');
  await E(p, () => { PV.tiffwrite.fileSink = window.__real; window.__picks = []; document.querySelector('#__save [data-pv-savecopy]').click(); });
  await W(p, '!PV.tiffwrite._UI.busy && !!PV.tiffwrite._UI.last');
  const b4 = await E(p, async () => { const o = PV.tiffwrite._UI.last, ls = await window.__ls(), h = await (await window.__dir()).getFileHandle(o.name), C = await PV.raster.open(await h.getFile()); window.__h4 = h;
    return { name: o.name, bytes: o.bytes, streamed: o.streamed, bigtiff: o.bigtiff, checked: o.checked, ls, picks: window.__picks, toast: document.getElementById('toast').textContent, err: PV.tiffwrite._UI.err, names: C.names.join(), fp: C.fingerprint === window.__R.fingerprint || C.W === 700 }; });
  check(b4.streamed && !b4.bigtiff && b4.checked && b4.ls[b4.name] === b4.bytes && b4.picks.length === 1 && b4.name === cs.memName && b4.picks[0].mode === 'readwrite' && b4.picks[0].shown === 'Choose a folder for the copy…' && b4.toast === 'Copy saved: ' + b4.name + '. It opens in step 1 like any GeoTIFF.' && b4.names === 'Red,NIR,S2 SWIR1',
    'the copy written to the chosen folder: ' + b4.name + ', ' + (b4.bytes / 1e6).toFixed(2) + ' MB, read back from the disk with the same pixel checksum; band names ' + b4.names);
  /* the user's image with satellite bands added has no pixel checksum: one is made of the rows as they are written, and the
     copy is read back all the same. The whole copy; damaged on the way; cancelled after the last row, and while it closes */
  const nc = await E(p, async () => {
    const TW = PV.tiffwrite, d = await window.__dir(), want = window.__R.contentSha, name0 = TW._UI.last.name, out = {};
    delete window.__R.contentSha; for (const n of Object.keys(await window.__ls())) if (n !== name0) await d.removeEntry(n);
    const go = async (sink) => { TW._UI.last = null; TW._UI.err = ''; TW.fileSink = sink || window.__real; await TW.save(window.__R); TW.fileSink = window.__real; const l = TW._UI.last; return { err: TW._UI.err, name: l && l.name, checked: l && l.checked, ls: Object.keys(await window.__ls()).join(), size0: (await window.__ls())[name0] }; };
    const wrap = (f) => async (h) => { const s = await window.__real(h); f(s, s.write.bind(s), s.close.bind(s)); return s; };
    out.whole = await go(); const C = await PV.raster.open(await (await d.getFileHandle(out.whole.name)).getFile()); out.same = await TW.contentSha(C) === want; out.meta = /PV_CONTENT_SHA256/.test(C.img.fileDirectory.GDAL_METADATA || ''); await d.removeEntry(out.whole.name);
    out.damaged = await go(wrap((s, w) => { let n = 0; s.write = async (x) => { if (++n === 2) { const u = x.slice(); for (let i = 2000; i < 2400; i++) u[i] ^= 255; return w(u); } return w(x); }; }));
    out.lastRow = await go(wrap((s, w) => { let n = 0; s.write = async (x) => { await w(x); if (++n === 3) TW._UI.ctl.cancelled = true; }; }));   // 600 rows: 3 rows of tiles
    out.closing = await go(wrap((s, w, c) => { s.close = async () => { TW._UI.ctl.cancelled = true; await c(); }; }));
    window.__R.contentSha = want; out.name0 = name0; return out;
  });
  const n2 = nc.name0.replace(/\.tif$/, '_2.tif'), left = (r) => r.ls === nc.name0 && r.size0 === b4.bytes;
  check(nc.whole.name === n2 && nc.whole.checked && nc.same && !nc.meta && nc.whole.size0 === b4.bytes, 'without a pixel checksum of its own the image gets one from the rows as they are written, and the copy is checked against it (' + nc.whole.name + ': the first copy in the folder stays)');
  check(nc.damaged.err === 'The copy could not be read back. Try again, or choose another folder.' && !nc.damaged.name && left(nc.damaged), 'such a copy damaged on the way is found and removed: "' + nc.damaged.err + '"');
  check(!nc.lastRow.err && !nc.lastRow.name && left(nc.lastRow) && !nc.closing.err && !nc.closing.name && left(nc.closing), 'Cancel after the last row of tiles, and Cancel while the file is closed: no copy stays, no message');
  const f4a = await pull(p, 'plain_mem.tif', 'window.__memCopy'), f4b = await pull(p, 'plain_stream.tif', 'window.__h4.getFile()');
  const f4c = await (async () => { await E(p, async () => { const TW = PV.tiffwrite, h = await (await window.__dir()).getFileHandle('plain_big.tif', { create: true }), sink = await TW.fileSink(h); window.__o5 = await TW.write(window.__R, { sink, reopen: () => h.getFile(), bigtiff: true }); window.__h5 = h; }); return pull(p, 'plain_big.tif', 'window.__h5.getFile()'); })();
  check(await E(p, 'window.__o5.bigtiff && window.__o5.checked && window.__o5.streamed'), 'the same image as a BigTIFF, read back and checked by the page');
  if (f4a && f4b && f4c) { manifest.plain = [{ name: 'Save a copy as GeoTIFF, written to a file', copy: f4b, same_as: f4a, bigtiff: false }, { name: 'Save a copy as GeoTIFF, BigTIFF', copy: f4c, same_as: f4a, bigtiff: true }]; }
  saveManifest();
  await closePage(p);
  }

  await browser.close();
  /* =============================== 5. what was left alone =============================== */
  console.log('--- 5. what was left alone');
  check(Object.keys(before).every((f) => sha256(f) === before[f]), 'the ' + Object.keys(before).length + ' test rasters are unchanged, byte for byte');
  return done(errs, manifest.cases, userDl0, listDl);
}

function done(errs, cases, userDl0, listDl) {
  check(listDl() === userDl0, 'nothing was written to the downloads folder of the user');
  check(!errs.length, 'no page error' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  console.log((failures ? failures + ' CHECK(S) FAILED' : 'ALL PASSED') + ' (' + oks + ' ok' + (cases.length ? '; ' + cases.length + ' copies listed in tests/_shots/bigfiles/manifest.json for tests/bigfiles_gdal_check.py' : '') + ')');
  return failures ? 1 : 0;
}

/* =============================== 6. a raster of 4.7 GB that exists nowhere =============================== */
async function virtual(browser, openPage, E, W) {
  console.log('--- 6. 13030 x 12612 pixels, 7 bands of Float32, made up on the fly, through the real builder into a sink that counts');
  const p = await openPage('index.html');
  const pid = browser.process().pid; let peak = 0, stop = false; const series = [];
  const sample = () => new Promise((res) => execFile('powershell', ['-NoProfile', '-Command', "$all = Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\"; $ids = @(" + pid + "); $n = 0; while ($n -ne $ids.Count) { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | Select-Object -Unique) }; ($all | Where-Object { $ids -contains $_.ProcessId } | Measure-Object WorkingSetSize -Sum).Sum"], (e, out) => res(e ? 0 : +String(out).trim() || 0)));
  const base = await sample();
  const loop = (async () => { while (!stop) { const v = await sample(); if (v) { series.push(v); if (v > peak) peak = v; } await sleep(2000); } })();
  const t0 = Date.now();
  await E(p, () => {
    const W = 13030, H = 12612, nb = 7, TW = PV.tiffwrite;
    /* the image as a file would give it: any window of any band, computed from the position (a gradient with texture and a NoData corner) */
    const img = { fileDirectory: { BitsPerSample: new Array(nb).fill(32), SampleFormat: new Array(nb).fill(3), Compression: 1, PhotometricInterpretation: 1, PlanarConfiguration: 1, ExtraSamples: new Array(nb - 1).fill(0), ModelPixelScale: [0.045, 0.045, 0], ModelTiepoint: [0, 0, 0, 458788.02, 4334454.14, 0],
        GeoKeyDirectory: [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 32635], GDAL_NODATA: '-9999\0', GDAL_METADATA: '<GDALMetadata>\n  <Item name="DESCRIPTION" sample="0" role="description">Red</Item>\n</GDALMetadata>\n' },
      getTileWidth: () => 256, getTileHeight: () => 256, getWidth: () => W, getHeight: () => H, getSamplesPerPixel: () => nb,
      readRasters: async (o) => { const [x0, y0, x1, y1] = o.window, w = x1 - x0, h = y1 - y0, out = [];
        for (let b = 0; b < nb; b++) { const a = new Float32Array(w * h), k = 0.001 * (b + 1); for (let y = 0; y < h; y++) { const yy = y0 + y, row = y * w, nd = yy < 700; for (let x = 0; x < w; x++) { const xx = x0 + x; a[row + x] = nd && xx < 900 ? -9999 : ((xx * 31 + yy * 17 + b * 7) % 1013) * k + yy * 1e-5; } } out.push(a); }
        return out; } };
    const R = { name: 'virtual_13030x12612_7band.tif', isFile: true, blob: { size: 4.6e9, name: 'virtual_13030x12612_7band.tif' }, img, ovr: [], W, H, nb, dtype: 'Float32', nodata: -9999, tiled: true, tileW: 256, tileH: 256, rotated: false, hasMask: false, mask: null };
    window.__v = { state: 'running', heap: 0, beat: [] };
    let t = performance.now(); const iv = setInterval(() => { const n = performance.now(); window.__v.beat.push(n - t); t = n; if (performance.memory && performance.memory.usedJSHeapSize > window.__v.heap) window.__v.heap = performance.memory.usedJSHeapSize; }, 100);
    const why = PV.overviews.refusal(R), toFile = PV.overviews.toFile(R);
    const deflate = TW.canDeflate; TW.canDeflate = () => false;     // the tiles are not packed: the file passes 4 GB for certain, and the test spends its time on the rest
    const sink = TW.countSink(1 << 20);                   // keeps only pieces up to 1 MB (the directories), never a row of tiles
    PV.overviews.build(R, { kind: 'image', sink, check: false, onProgress: (f) => { window.__v.f = f; } }).then((o) => {
      clearInterval(iv); TW.canDeflate = deflate;
      window.__v = Object.assign(window.__v, { state: 'done', why, toFile, out: { bytes: o.bytes, bigtiff: o.bigtiff, streamed: o.streamed, levels: o.levels, sizes: o.sizes, sha: o.contentSha, stats: o.stats[0], ms: o.ms, helpers: o.helpers, compression: o.compression },
        log: sink.log, header: Array.from(sink.header()), kept: sink.kept.map(([pos, b]) => [pos, btoa(String.fromCharCode.apply(null, b.subarray(0, Math.min(b.length, 60000))))]), keptLen: sink.kept.map(([pos, b]) => b.length) });
    }, (e) => { clearInterval(iv); TW.canDeflate = deflate; window.__v.state = 'failed: ' + (e && e.message); });
  });
  await W(p, 'window.__v.state !== "running"', 1700000);
  stop = true; await loop;
  const v = await E(p, () => window.__v);
  if (v.state !== 'done') { check(false, 'the build of the virtual raster: ' + v.state); await p.close(); return; }
  const o = v.out, secs = (Date.now() - t0) / 1000;
  check(v.why === '' && v.toFile && o.streamed && o.bigtiff && o.bytes > 4 * GB && o.levels === 6, 'the page takes it (no refusal), sends it to a file and writes ' + (o.bytes / GB).toFixed(2) + ' GB as a BigTIFF with ' + o.levels + ' overviews (' + o.sizes.map((s) => s.join(' x ')).join(', ') + ') in ' + secs.toFixed(0) + ' s, tiles not packed, ' + o.helpers + ' workers');
  /* the directories as the sink received them (the last piece before the header) */
  const dirPiece = v.kept[v.kept.length - 1], bytes = Buffer.from(dirPiece[1], 'base64');
  let dirs = null; try { dirs = readDirs((pos, len) => (pos === 0 ? Buffer.from(v.header).subarray(0, len) : bytes.subarray(pos - dirPiece[0], pos - dirPiece[0] + len))); } catch (e) { dirs = { dirs: [], bad: e.message }; }
  const pl = dirs.dirs.length ? tilesInPlace(dirs.dirs, v.log) : dirs.bad;
  const tile = 256 * 256 * 7 * 4;
  check(dirs.big && dirs.dirs.length === 7 && typeof pl === 'object' && pl.n === 51 * 50 + 26 * 25 + 13 * 13 + 7 * 7 + 4 * 4 + 2 * 2 + 1 && pl.last > 4 * GB && dirs.dirs.every((d) => d.tags[325].values.every((c) => c === tile)) && pl.end <= dirs.dirs[0].at,
    'the directories the sink received: 7, with ' + (typeof pl === 'object' ? pl.n : '?') + ' tiles of ' + tile + ' bytes one after the other from byte 16; the last tile starts at byte ' + (typeof pl === 'object' ? pl.last + ' (' + (pl.last / GB).toFixed(2) + ' GB)' : pl));
  /* written in order: every write starts where the one before ended, and the header came last */
  let ordered = true, at = 16; for (const [pos, len] of v.log.slice(0, -1)) { if (pos !== at) { ordered = false; break; } at += len; }
  const largest = Math.max.apply(null, v.log.map((l) => l[1]));
  check(ordered && v.log[v.log.length - 1][0] === 0 && at === o.bytes, v.log.length + ' writes, each where the one before ended, up to byte ' + at + '; the header last; the largest single write ' + (largest / 1e6).toFixed(0) + ' MB (one row of tiles)');
  const sorted = v.beat.slice().sort((a, b) => a - b);
  check(v.heap < 1.2e9 && peak - base < 3e9, 'memory while ' + (o.bytes / GB).toFixed(1) + ' GB went through: JavaScript heap at most ' + (v.heap / 1e6).toFixed(0) + ' MB; the browser and its processes ' + (base / 1e6).toFixed(0) + ' MB before, ' + (peak / 1e6).toFixed(0) + ' MB at the peak (' + series.length + ' readings)');
  console.log('        the page: a 100 ms timer, 99 % of the pauses under ' + Math.round(sorted[Math.floor(sorted.length * 0.99)]) + ' ms, longest ' + Math.round(sorted[sorted.length - 1]) + ' ms; band 1: ' + JSON.stringify(o.stats) + '; pixel checksum ' + o.sha.slice(0, 16) + '…');
  await p.close();
}

const mode = process.argv[2] || '';
main(mode).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
