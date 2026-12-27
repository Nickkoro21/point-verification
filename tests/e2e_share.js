// Point Verification: sharing a labelling project (js/share.js). AGPL-3.0-or-later
// Usage: node tests/e2e_share.js                 parts 1 to 10, no network: the catalogue and Anthropic are answered here
//        PV_SHARE_PARTS=1,3 node tests/e2e_share.js     only some of them (part 1 always runs: it makes the link)
//        node tests/e2e_share.js live            the real catalogue: a project file saved by the page (PV_SHARE_PROJECT)
//                                                with its points for interpreters (PV_SHARE_POINTS), sent as a link
// The coordinator and each interpreter work in a browser context of their own (separate storage), as on two computers.
//   1  the coordinator, a satellite image: a points file that names the map class is not shared; the page makes the one
//      for interpreters (byte for byte the file of "Design a sample") and the link; what is in the link
//   2  the interpreter: the link opens one screen, the image is read again and checked, an id is typed, labelling starts;
//      a reload goes on from the start page; the record names the same image and the same points file
//   3  links that cannot be opened (cut, damaged, newer, with a column too many, with code in a value) say what to do and
//      change nothing in a browser with work in it; an image that changed at the provider, a connection that fails
//   4  a link opened in a tab with work open: asked first, and the work comes back
//   5  many points: a small file instead of the link, opened by "Open project file"
//   6  an image of the coordinator: the folder for the interpreters, with and without the image, what is in it, and the
//      interpreter who opens it; a browser without the folder window; the coordinator who tries it in the same browser and
//      gets the work folder back; a work folder that was moved
//      also an image from a public address (a link), from an address with a key in it (never shared), and an image of
//      the coordinator with satellite bands added; an image that was replaced at its address, or in the small file, is
//      refused by its pixels; which addresses are never shared; columns "group" and "order" that may name the map class
//   9  the copy of a large image, on a disk made slow: the progress and the time left, "Finishing" after the last byte,
//      labels loaded and removed under it, Cancel in the middle and at the end, a full disk, a page that was closed, and
//      a folder left by a copy that was stopped
//  10  the clipboard (the whole link, and a short phrase that is the link); an image of two tiles, which 0.6.0 (from git,
//      PV_SHARE_BASE) says is of a newer version; what an image needs on the interpreter's computer; the join screen in the middle
//  11  from a public GitHub repository (js/repo.js): the folder to upload, the short link, the check of the repository, the
//      interpreter who opens it, a saved project continued, and what is said when something is missing or was changed
//   7  the key file: in no storage, link, file, folder or log, and gone after a reload
//   8  the interface at 1366 x 768 and 1920 x 1080
// NOT PROVEN HERE: the folder window (answered by the browser's private file system, as in e2e_workfolder.js), how a mail
// or chat program treats a long link, and a folder that was zipped and unpacked. The steps by hand are in the design note.
const puppeteer = require('puppeteer-core');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DIR = ROOT + '/tests/_shots/share', DL = DIR + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', LIVE = process.argv[2] === 'live';
const PARTS = process.env.PV_SHARE_PARTS ? process.env.PV_SHARE_PARTS.split(',') : null, RUN = (k) => !LIVE && (!PARTS || PARTS.includes(String(k)));
const USER_DL = path.join(os.homedir(), 'Downloads');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0, oks = 0;
const check = (ok, msg) => { if (ok) oks++; else failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); return ok; };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const KEY = 'sk-ant-madeup-' + 'k'.repeat(6) + '-NotARealKey-0123456789', DASH = /[\u2014\u2013]/;
const lsDl = () => (fs.existsSync(DL) ? fs.readdirSync(DL).filter((f) => !/\.crdownload$|\.tmp$/i.test(f)).sort() : []);
const userDl = () => { try { const l = fs.readdirSync(USER_DL); return l.length + '|' + l.map((f) => [f, fs.statSync(path.join(USER_DL, f)).mtimeMs]).sort((a, b) => b[1] - a[1])[0][0]; } catch (e) { return '-1'; } };
async function waitDl(name) { for (let i = 0; i < 900; i++) { if (lsDl().includes(name)) { try { const t = fs.readFileSync(DL + '/' + name, 'utf8'); if (t.length) return t; } catch (e) { /* not yet */ } } await sleep(100); } return null; }
const unpack = (link) => { const c = link.split('#share=')[1].split('.'); return JSON.parse(zlib.inflateRawSync(Buffer.from(c[1], 'base64url')).toString('utf8')); };
const pack = (o) => { const z = zlib.deflateRawSync(Buffer.from(JSON.stringify(o))); return 'share=1.' + z.toString('base64url') + '.' + sha(z).slice(0, 8); };

/* ---------------- a GeoTIFF of 16-bit bands: uncompressed, one strip, EPSG:32635 ---------------- */
function tif(w, h, bands, x0, y0, px) {
  const nb = bands.length, t = [], add = (id, ty, v) => t.push({ id, ty, v }), size = { 3: 2, 4: 4, 12: 8 };
  const data = Buffer.alloc(w * h * nb * 2);
  for (let i = 0, k = 0; i < w * h; i++) for (let b = 0; b < nb; b++, k += 2) data.writeUInt16LE(bands[b](i % w, Math.floor(i / w)) & 65535, k);
  add(256, 3, [w]); add(257, 3, [h]); add(258, 3, bands.map(() => 16)); add(259, 3, [1]); add(262, 3, [1]); add(273, 4, [0]); add(277, 3, [nb]); add(278, 3, [h]); add(279, 4, [data.length]); add(284, 3, [1]);
  add(33550, 12, [px, px, 0]); add(33922, 12, [0, 0, 0, x0, y0, 0]); add(34735, 3, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 32635]);
  let at = 8 + 2 + t.length * 12 + 4;
  t.forEach((q) => { const n = q.v.length * size[q.ty]; if (n > 4) { q.off = at; at += n + (n & 1); } });
  t.find((q) => q.id === 273).v = [at];
  const out = Buffer.alloc(at + data.length), put = (o, ty, v) => (ty === 3 ? out.writeUInt16LE(v, o) : ty === 4 ? out.writeUInt32LE(v, o) : out.writeDoubleLE(v, o));
  out.write('II', 0); out.writeUInt16LE(42, 2); out.writeUInt32LE(8, 4); out.writeUInt16LE(t.length, 8);
  t.forEach((q, i) => { const o = 10 + i * 12; out.writeUInt16LE(q.id, o); out.writeUInt16LE(q.ty, o + 2); out.writeUInt32LE(q.v.length, o + 4); if (q.off) out.writeUInt32LE(q.off, o + 8); q.v.forEach((v, k) => put((q.off || o + 8) + k * size[q.ty], q.ty, v)); });
  data.copy(out, at);
  return out;
}
/* ---------------- the catalogue: four bands of 10 m, 400 x 360 pixels ---------------- */
const X0 = 455000, Y0 = 4337000, HOST = 'https://e84-mock.s3.us-west-2.amazonaws.com/A/', BANDS = [['Blue', 'blue'], ['Green', 'green'], ['Red', 'red'], ['NIR', 'nir']];
const bandFile = (k, changed) => tif(400, 360, [(c, r) => 1000 + 300 * k + ((c * 7 + r * 3) % 900) + (changed && c === 200 && r === 200 ? 1 : 0)], X0, Y0, 10);
const FILES = {}, CHANGED = {};
/* two tiles of one image: the first has no data in its left part, which the second fills */
const MHOST = 'https://e84-mock.s3.us-west-2.amazonaws.com/', MFILES = {};
BANDS.forEach(([, a], k) => { MFILES['M1' + a] = tif(400, 360, [(c, r) => (c < 120 ? 0 : 1000 + 300 * k + ((c * 7 + r * 3) % 900))], X0, Y0, 10); MFILES['M2' + a] = tif(400, 360, [(c, r) => 5000 + 300 * k + ((c * 5 + r) % 900)], X0, Y0, 10); });
BANDS.forEach(([, a], k) => { FILES[a] = bandFile(k, false); CHANGED[a] = bandFile(k, true); });
const BLOCK = { kind: 'stac', api: 'https://earth-search.aws.element84.com/v1', provider: 'Earth Search (Element 84)', collection: 'sentinel-2-c1-l2a', title: 'Sentinel-2 L2A Collection 1', item: 'S2A_T35SMD_20251010T090719_L2A',
  datetime: '2025-10-10T09:09:46.785Z', platform: 'Sentinel-2A', cloud_cover: 5.2, signing: null, grid: { crs: 'EPSG:32635', origin: [X0, Y0], pixel: 10, width: 400, height: 360 }, pixel_is_point: 'as-gdal', area_lonlat: [26.48, 39.15, 26.53, 39.18],
  resampling: 'none', downsampling: 'none', bands: BANDS.map(([name, asset]) => ({ name, asset, href: HOST + asset + '.tif', index: 0, native_pixel: 10, nodata: 0, scale: 0.0001, offset: -0.1 })), licence: 'Copernicus Sentinel data, free and open', credit: 'Contains modified Copernicus Sentinel data 2025' };
const net = { api: {}, changed: false, down: false, delay: 0, log: [], auth: [], gh: {} };      // gh: the files of public repositories, by their address after raw.githubusercontent.com/
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
async function answer(r) {
  const u = r.url();
  if (/^(file|data|blob|about):/.test(u)) return r.continue();
  net.log.push(r.method() + ' ' + u);
  if (LIVE) return r.continue();
  if (r.method() === 'OPTIONS') return r.respond({ status: 204, headers: CORS, body: '' });
  if (u.startsWith('https://api.anthropic.com/v1/models')) { net.auth.push(r.headers().authorization || ''); return r.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify({ data: [{ id: 'claude-sonnet-5-6' }, { id: 'claude-haiku-5-5' }] }) }); }
  if (u.startsWith('https://img.example.org/')) { if (net.down) return r.abort('failed'); return bytes(r, own(net.other || 0)); }
  if (u.startsWith('https://api.github.com/repos/')) return net.down ? r.abort('failed') : r.respond({ status: net.api[u.slice(29)] || 404, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: '{}' });      // net.api: which repositories are there
  if (u.startsWith('https://raw.githubusercontent.com/')) { if (net.down) return r.abort('failed'); const g = net.gh[decodeURIComponent(u.slice(34).split('?')[0])], ms = /\.json/.test(u) ? net.ghDelay : net.ghImage; if (ms) await sleep(ms); return r.respond({ status: g ? 200 : 404, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/octet-stream' }, body: g || '404: Not Found' }); }
  const M = u.startsWith(MHOST) && /\/M([12])\/([a-z]+)\.tif/.exec(u);
  if (M) return bytes(r, MFILES['M' + M[1] + M[2]]);
  const a = u.startsWith(HOST) && (/\/([a-z]+)\.tif/.exec(u) || [])[1], f = a && (net.changed ? CHANGED : FILES)[a];
  if (!f || net.down) return r.abort('failed');
  if (net.delay) await sleep(net.delay);
  return bytes(r, f);
}
function bytes(r, f) {
  const g = /bytes=(\d+)-(\d*)/.exec(r.headers().range || ''), s = g ? +g[1] : 0, e = Math.min(g && g[2] ? +g[2] : f.length - 1, f.length - 1);
  return r.respond({ status: g ? 206 : 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + s + '-' + e + '/' + f.length }, CORS), body: f.subarray(s, e + 1) });
}
/* the image of the coordinator: three bands without names, 500 x 420 pixels of 8 m; d: other pixels, the same grid */
const own = (d) => tif(500, 420, [(c) => 200 + d + (c % 700), (c, r) => 300 + (r % 600), (c, r) => 400 + ((c + r) % 500)], X0, Y0, 8);
/* in every page: the folder window answered by the private file system (as in tests/e2e_workfolder.js) */
const HELP = () => {
  window.__dirAt = async (p, create) => { let d = await navigator.storage.getDirectory(); for (const q of String(p).split('/').filter(Boolean)) d = await d.getDirectoryHandle(q, { create: !!create }); return d; };
  window.__put = async (p, data) => { const i = p.lastIndexOf('/'), d = await window.__dirAt(p.slice(0, i), true), h = await d.getFileHandle(p.slice(i + 1), { create: true }), w = await h.createWritable(); await w.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))); await w.close(); };
  window.__dump = async (p) => {
    const out = {};
    const walk = async (d, at) => { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') { out[at + n + '/'] = ''; await walk(h, at + n + '/'); } else { const u = new Uint8Array(await (await h.getFile()).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); out[at + n] = btoa(s); } } };
    await walk(await window.__dirAt(p), ''); return out;
  };
  /* everything the page keeps: localStorage, sessionStorage, every IndexedDB store, cookies, the address and its history state */
  window.__kept = async () => {
    const out = { ls: JSON.stringify(localStorage), ss: JSON.stringify(sessionStorage), url: location.href, st: JSON.stringify(history.state), ck: '', db: '' };
    try { out.ck = document.cookie; } catch (e) { /* file:// */ }
    for (const d of await indexedDB.databases()) await new Promise((res) => {
      const o = indexedDB.open(d.name); o.onerror = () => res();
      o.onsuccess = () => {
        const db = o.result, names = Array.from(db.objectStoreNames); if (!names.length) { db.close(); res(); return; }
        const t = db.transaction(names, 'readonly');
        names.forEach((n) => { t.objectStore(n).getAll().onsuccess = (e) => { out.db += n + JSON.stringify(e.target.result); }; t.objectStore(n).getAllKeys().onsuccess = (e) => { out.db += JSON.stringify(e.target.result); }; });
        t.oncomplete = () => { db.close(); res(); };
      };
    });
    return out;
  };
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__clip = t; window.__clipHtml = null; },
    write: async (l) => { if (window.__noRich) throw new DOMException('test', 'NotAllowedError'); const t = async (k) => (await l[0].getType(k)).text(); window.__clipHtml = await t('text/html'); window.__clip = await t('text/plain'); } }, configurable: true });
  if (window.__noPicker) { window.showDirectoryPicker = undefined; window.showOpenFilePicker = undefined; return; }
  window.__picks = [];
  window.showDirectoryPicker = async (o) => { window.__picks.push(o && o.mode); if (!window.__pickName) throw new DOMException('The user aborted a request.', 'AbortError'); return window.__dirAt(window.__pickName, true); };
};
const AUDIT = () => { const vis = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'; return { pri: [...document.querySelectorAll('.btn.pri')].filter((b) => vis(b) && !b.closest('.aidrawer')).map((b) => b.textContent.trim()), wide: document.documentElement.scrollWidth - innerWidth, dash: /[\u2014\u2013]/.test(document.body.innerText) }; };
/* what this browser holds of the user's work, as one text */
const WORK = () => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (/^pv1:([0-9a-f]{16}|projects|sess)/.test(k)) o[k] = localStorage.getItem(k); } return JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]])); };

(async () => {
  fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  const before = userDl(), errs = [], logs = [];
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, protocolTimeout: 600000, args: LIVE ? [] : ['--allow-file-access-from-files'], defaultViewport: { width: 1366, height: 768 } });
  /* the folder of the downloads for the WHOLE browser and for every context, before any page opens, and again after a page closes */
  const bs = await browser.target().createCDPSession(), ids = [undefined];
  const armDl = async () => { for (const browserContextId of ids) await bs.send('Browser.setDownloadBehavior', Object.assign({ behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') }, browserContextId ? { browserContextId } : {})); };
  await armDl();
  async function person() { const c = await browser.createBrowserContext(); ids.push(c.id); await armDl(); return c; }
  async function open(ctx, hash, o) {
    const p = await ctx.newPage(); await armDl();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { logs.push(m.text()); if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push('console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));
    if (o && o.noPicker) await p.evaluateOnNewDocument(() => { window.__noPicker = true; });
    await p.evaluateOnNewDocument(HELP);
    await p.setRequestInterception(true); p.on('request', (r) => answer(r).catch(() => {}));
    await p.goto('file:///' + ((o && o.root) || ROOT) + '/' + ((o && o.file) || 'index.html') + (hash ? '#' + hash : ''), { timeout: 120000 });
    await p.evaluate(() => { try { localStorage.setItem('pv1:basemap', 'none'); } catch (e) { /* none */ } });
    await sleep(300);
    return p;
  }
  const shut = async (p) => { await p.close({ runBeforeUnload: false }); await armDl(); };
  const E = (p, e, ...a) => p.evaluate(e, ...a), W = (p, e, ms, ...a) => p.waitForFunction(e, { timeout: ms || 120000, polling: 100 }, ...a);
  const shot = (p, n) => p.screenshot({ path: DIR + '/' + n + '.png' });
  const txt = (p, sel) => E(p, (s) => { const e = document.querySelector(s); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; }, sel);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(300); };
  const LABELLING = 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .chip:not(.ref) .ld")';
  const label = async (p, k) => { await p.keyboard.press(k); await sleep(100); await p.keyboard.press('h'); await sleep(100); await p.keyboard.press('Enter'); await sleep(200); await W(p, LABELLING); };
  const joined = (p) => W(p, 'document.querySelector("#s-join.on") && !!document.querySelector(".jok")');
  const toastOn = (p) => E(p, 'document.getElementById("toast").classList.contains("on")');
  const quiet = (p) => W(p, '!document.getElementById("toast").classList.contains("on")', 20000);      // the message of an earlier step is gone
  const setId = async (p, id) => { await p.focus('#jId'); await p.keyboard.down('Control'); await p.keyboard.press('a'); await p.keyboard.up('Control'); await p.keyboard.type(id); };
  const input = async (p, sel, name, data) => { const f = DIR + '/' + name; fs.writeFileSync(f, data); await (await p.$(sel)).uploadFile(f); };

  /* a coordinator in step 6: image, points, classes, stretch */
  async function setup(ctx, o) {
    const p = await open(ctx, '', o);
    await p.click('#pathCoord'); await sleep(200);
    if (o.url) { await p.type('#rurl', o.url); await p.click('#rurlgo'); }
    else if (o.block) await E(p, async (b) => { await PV._test.openRaster(await PV.vraster.build(b, {})); }, o.block); else await input(p, '#rfile', o.image, o.data);
    await W(p, '!!PV.state.R');
    if (o.add) await E(p, async (it) => {                     // satellite bands added to the image, as "Add these bands to my image" does
      const s = PV.stac.source('s2'), base = PV.state.R, crs = PV.state.rasterCrs, sat = await PV.composite.plan(s, it, s.bands.filter((b) => b.name === 'NIR'), PV.composite.imageBox(PV.state).box, base, crs, {});
      await PV._test.openRaster(await PV.composite.build(base, crs, sat, 'nearest', {}));
    }, o.add);
    if (!o.block) { await step(p, 1); for (const [i, r] of ['Red', 'Green', 'Blue'].entries()) await p.select('select.role[data-i="' + i + '"]', r); }   // a file without band names
    await step(p, 2);
    await input(p, '#pfile', o.points, o.csv); await W(p, '!!PV.state.P'); await sleep(200);
    await E(p, () => { Object.assign(PV.state, { classes: [{ name: 'Alpha', key: '1' }, { name: 'Beta', key: '2' }, { name: 'Gamma', key: '3', guide: 'Bare ground <5 % cover' }], seed: 4711 }); });
    await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5);
    await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"'); await sleep(400);
    return p;
  }
  const share = async (p) => { if (!(await p.$('#sharePanel'))) await p.click('#pshare'); await W(p, '!!document.getElementById("sharePanel") && !/Getting it ready/.test(document.getElementById("sharePanel").innerText)'); await sleep(200); };

  /* ---------------- the points of a sample, with strata whose names and codes are found nowhere else ---------------- */
  const STRATA = [{ code: 90417, name: 'Kappastratum wood', group: 'GBCD' }, { code: 90523, name: 'Lambdastratum scrub', group: 'GFGH' }, { code: 90631, name: 'Omegastratum water', group: 'GKLM' }];
  const mk = (n, spares) => Array.from({ length: n + spares }, (_, i) => {
    const s = STRATA[i % 3], b = i >= n ? 1 : 0;
    return { id: (b ? 'B' : 'P') + String(b ? i - n + 1 : i + 1).padStart(3, '0'), x: X0 + 400 + ((i * 397) % 3200) + 0.125, y: Y0 - 400 - ((i * 251) % 2800) - 0.375, code: s.code, name: s.name, group: s.group, backup: b, order: i + 1 };
  });
  const LEAK = /stratum|90417|90523|90631|\bsampling|_sampling/i;     // not "resampling", a word of every image record
  const leaks = (t) => (String(t).match(LEAK) || []).concat(String(t).includes('sk-ant-') ? ['key'] : []);

  if (LIVE) {                                                 // the real catalogue, with a project the page saved
    const pr = JSON.parse(fs.readFileSync(process.env.PV_SHARE_PROJECT, 'utf8')), csv = fs.readFileSync(process.env.PV_SHARE_POINTS, 'utf8'); delete pr.made_by;
    const c = pack({ kind: 'point-verification-share', v: 1, version: pr.version, project: pr, points: { name: pr.points.name, text: csv }, image: { kind: 'catalogue' } });
    const p = await open(await person(), c), t0 = Date.now(); await W(p, 'document.querySelector("#s-join.on")'); await setId(p, 'interp-live');
    await W(p, '!!document.querySelector(".jok") || !!document.getElementById("jMsg")', 300000);
    check(!(await p.$('#jMsg')), 'live: the image of ' + pr.raster.name + ' is read again from ' + pr.raster.source.provider + ' in ' + Math.round((Date.now() - t0) / 1000) + ' s ' + (await txt(p, '#jMsg')));
    check(await E(p, (s) => !!PV.state.R && PV.state.R.contentSha === s, pr.raster.content_sha256), 'live: its pixels have the SHA-256 of the project');
    if (!failures) { await p.click('#jStart'); await W(p, LABELLING); check(true, 'live: the labelling screen opens; the link has ' + c.length + ' characters after the "#" for ' + pr.points.count + ' points'); await shot(p, 'live_label'); }
    await shut(p);
  }

  /* ======================= 1. the coordinator, a satellite image ======================= */
  let LINK = '', FULL = '', INT = '', A = null;
  if (!LIVE) {
    console.log('--- 1. the coordinator, a satellite image from the catalogue');
    const C1 = await person(), q = await open(C1, '', { file: 'sample.html' });
    [FULL, INT] = await E(q, (l) => [PV.sampling.toCsv(l, 'EPSG:32635', 3), PV.sampling.toInterpreterCsv(l, 'EPSG:32635', 3)], mk(24, 6)); await shut(q);
    A = await setup(C1, { block: BLOCK, points: 'testmap_sample.csv', csv: FULL });
    await share(A);
    const t1 = await txt(A, '#sharePanel');
    check(/^Share this project ?i Interpreters must not see every column of your points file: stratum_code, stratum_name, order may name the map class of a point\. Make a points file without them The project then uses it\. Your file stays as it is\.$/.test(t1) && !(await A.$('#shLink')), 'a points file that names the map class is not shared: "' + t1.slice(20, 160) + '"');
    await shot(A, '1_columns_1366');
    await A.click('#shPts'); await W(A, '!!document.getElementById("shLink")'); await sleep(300);
    const made = await waitDl('testmap_sample_interpreters.csv');
    check(made === INT, 'the page makes the points file for interpreters, byte for byte the one of "Design a sample" (' + INT.length + ' bytes)');
    const s1 = await E(A, () => ({ name: PV.state.P.name, sha: PV.state.P.sha256, crs: PV.state.pointsCrs.code, ok: PV.state.crsConfirmed, fields: PV.state.P.fields, n: PV.state.check.inside.length, set: PV._test.labelSet().length, toast: document.getElementById('toast').textContent }));
    check(s1.name === 'testmap_sample_interpreters.csv' && s1.sha === sha(INT) && s1.crs === '32635' && s1.ok && !s1.fields.some((f) => /stratum/.test(f)) && s1.n === 30 && s1.set === 24, 'and the project uses it, so its labels and those of the interpreters are on one file: "' + s1.toast + '"');
    LINK = await E(A, 'document.getElementById("shLink").value');
    const len = await txt(A, '#shLen'), o = unpack(LINK);
    check(LINK.startsWith('https://nickkoro21.github.io/point-verification/#share=1.') && /\.[0-9a-f]{8}$/.test(LINK), 'from a file:// page the link goes to the public page, with everything after the "#"');
    check(len === LINK.length.toLocaleString('en') + ' characters: short enough for one mail or chat message.', 'its length is said: "' + len + '"');
    await quiet(A); await A.click('#shCopy'); await sleep(200);
    check((await E(A, 'window.__clip')) === LINK && (await txt(A, '#shCopy')).endsWith('Copied') && !(await toastOn(A)) && (await txt(A, '#shLen')) === len, 'Copy the link copies it whole; the button says so, and no message covers the length of the link');
    check(Object.keys(o).sort().join() === 'image,kind,points,project,v,version' && o.points.text === INT && o.project.points.sha256 === sha(INT) && o.project.for_role === 'interpreter' && !('made_by' in o.project), 'the link holds the project, the points for interpreters and nothing else');
    check(!leaks(JSON.stringify(o)).length && !leaks(LINK).length && leaks(FULL).length > 0, 'blind: no stratum code, stratum name, sampling record or key in the link, packed or unpacked');
    check(!net.log.some((u) => /share=|Kappastratum/.test(u)), 'nothing of the project was sent to a server');
    const au = await E(A, AUDIT);
    check(au.pri.length === 1 && au.wide <= 0 && !au.dash, 'step 6 keeps one blue button (' + au.pri.join() + ')');
    await shot(A, '1_link_1366'); await A.setViewport({ width: 1920, height: 1080 }); await sleep(400); await shot(A, '1_link_1920'); await A.setViewport({ width: 1366, height: 768 }); await sleep(300);
    /* a change of the setup makes another link; saving the project file still works */
    await step(A, 4); await E(A, () => { PV.state.note = false; }); await step(A, 5); await W(A, '!!document.getElementById("shLink")'); await W(A, (l) => document.getElementById('shLink').value !== l, 30000, LINK);
    check(unpack(await E(A, 'document.getElementById("shLink").value')).project.note === false, 'a changed setting makes a new link at once');
    await E(A, () => { PV.state.note = true; }); await step(A, 4); await step(A, 5); await W(A, '!!document.getElementById("shLink")'); await sleep(500);
    await A.click('#psave'); const pj = await waitDl('testmap_sample_interpreters_s2_project.json');
    check(!!pj && JSON.parse(pj).made_by.role === 'coordinator', 'Save project file works as before');
  }
  const HASH = LINK.split('#')[1];

  /* ======================= 2. the interpreter ======================= */
  if (RUN(2)) {
    console.log('--- 2. the interpreter opens the link');
    const I1 = await person();
    net.log.length = 0; net.delay = 1200;
    let p = await open(I1, HASH);
    await W(p, 'document.querySelector("#s-join.on")');
    const j0 = await txt(p, '#joinBody');
    check(/^Shared project 24 points on Sentinel-2A 2025-10-10 \(4 bands\) For every point you see the views of the project and choose one of 3 classes: Alpha, Beta, Gamma\. Everything is set up\./.test(j0), 'one screen says what it is: "' + j0.slice(0, 150) + '…"');
    check(!(await p.$eval('#jStart', (b) => !b.disabled)), 'Start labelling waits for an id');
    await shot(p, '2_join_loading_1366');
    await setId(p, 'interp-07'); await p.click('#jStart'); await sleep(200);
    check(/starts as soon as the image is ready/.test(await txt(p, '#jHint')), 'pressed before the image is there, it says so and waits');
    await W(p, LABELLING); net.delay = 0;
    const l = await E(p, () => ({ order: PV.state.order.slice(), sha: PV.state.R.contentSha, psha: PV.state.P.sha256, views: PV.state.views, guide: (document.getElementById('lguide') || {}).textContent, int: document.getElementById('lint').textContent, pos: document.getElementById('lpos').textContent }));
    const c = await E(A, () => ({ sha: PV.state.R.contentSha, views: PV.state.views, order: PV.shuffle(PV._test.labelSet().map((q) => q.id), PV.state.seed) }));
    check(l.pos === 'Point 1 of 24' && l.int === 'interp-07', 'labelling opens by itself when the image is ready: ' + l.pos + ', ' + l.int);
    check(l.sha === c.sha && l.psha === sha(INT) && JSON.stringify(l.views) === JSON.stringify(c.views) && JSON.stringify(l.order) === JSON.stringify(c.order), 'the same pixels (SHA-256), the same points file, views and order as the coordinator');
    check(/Bare ground <5 % cover/.test(l.guide || ''), 'a class description with "<" is shown as text');
    const urls = net.log.map((u) => u.split(' ')[1]), esri = urls.filter((u) => /^https:\/\/[a-z]+\.arcgisonline\.com\//.test(u)), bands = urls.filter((u) => u.startsWith(HOST));     // the column is on from the start for an image of the catalogue
    check(bands.length > 0 && bands.length + esri.length === urls.length && !urls.some((u) => /share=/.test(u)), 'the only requests are the reads of the image bands (' + bands.length + ') and of Esri World Imagery (' + esri.length + ')');
    check(await E(A, 'PV.state.esri') === true && /The column Esri World Imagery needs the internet and sends the place of each point to Esri\./.test(j0), 'and the first screen says, before the start, that the place of each point goes to Esri');
    await label(p, '1'); await label(p, '2'); await label(p, '3');
    const url = await E(p, 'location.hash');
    check(url === '#label', 'the address no longer holds the project (' + url + ')');
    await p.reload({ timeout: 120000 }); await sleep(500);
    const card = await txt(p, '#resume .rcard');
    check(/testmap_sample_interpreters\.csv on Sentinel-2A/.test(card) && /3 of 24 labelled/.test(card) && /Continue as interp-07$/.test(card), 'after a reload the start page offers it: "' + card + '"');
    await p.click('#resume [data-resume]'); await joined(p);
    check((await txt(p, '#jStart')) === 'Continue labelling' && /^3 of 24 labels of interp-07 are in this browser/.test(await txt(p, '#jHint')) && (await p.$eval('#jId', (e) => e.value)) === 'interp-07', 'Continue comes back to the same screen: no file to open, the id filled in');
    await shot(p, '2_join_continue_1366');
    await p.click('#jStart'); await W(p, LABELLING);
    check((await txt(p, '#lpos')) === 'Point 4 of 24' && (await txt(p, '#ldone')) === '3 labelled', 'labelling goes on at point 4');
    await p.click('[data-go="done"]'); await sleep(300); await p.click('#dlall');
    const rec = JSON.parse((await waitDl('testmap_sample_interpreters_interp-07_record.json')) || '{}'), lab = await waitDl('testmap_sample_interpreters_interp-07_labels.csv');
    check(rec.project && rec.project.raster.content_sha256 === c.sha && rec.project.points.sha256 === sha(INT) && rec.interpreter_id === 'interp-07' && !leaks(lab).length, 'the labels and the record are those of any interpreter: the same image and points checksums, no map class');
    /* the link once more in the same browser: the labels are found */
    await shut(p); p = await open(I1, HASH); await joined(p);
    check((await p.$eval('#jId', (e) => e.value)) === 'interp-07' && (await txt(p, '#jStart')) === 'Continue labelling', 'the same link opened again finds the labels of this browser');
    await setId(p, 'interp-08'); check((await txt(p, '#jStart')) === 'Start labelling', 'another person on the same computer types another id');
    await E(p, () => { Object.assign(PV.state, { typed: { scale: 1 }, typedOpen: true, idxUp: {}, idxEarlier: {}, esri: true }); });      // settings a shared project may bring
    await p.click('#jLeave'); await sleep(300);
    check(await E(p, () => ['typed', 'idxUp', 'idxEarlier'].every((k) => PV.state[k] === null) && ['typedOpen', 'esri'].every((k) => PV.state[k] === false)), 'Not now: no setting of the shared project is left for the next setup');
    const st = await E(p, () => ({ start: !!document.querySelector('#s-start.on'), card: (document.getElementById('shareCard') || {}).innerText, R: !!PV.state.R, role: PV.state.role, setups: PV.session.list('setup').length }));
    check(st.start && /24 points on Sentinel-2A/.test(st.card || '') && !st.R && st.role === 'coord' && st.setups === 0, 'Not now: the start page, with the shared project on a card and no unfinished setup left behind');
    await p.click('#shAgain'); await joined(p); check(true, 'the card opens it again');
    await p.goBack(); await sleep(400); check(await E(p, '!!document.querySelector("#s-start.on")'), 'Back leaves the screen');
    await p.goForward(); await joined(p); check(true, 'and Forward returns to it');
    { const b = await open(I1, ''); await E(b, (h) => { location.hash = '#' + h; }, HASH); await joined(b); await b.goBack(); await sleep(500); check(await E(b, '!!document.querySelector("#s-start.on")'), 'a link pasted in a tab on the start page: Back once returns to it'); await shut(b); }
    await p.reload({ timeout: 120000 }); await joined(p); check(true, 'a reload of the screen opens the project of the link again');
    await shut(p);
  }

  /* ======================= 3. links that cannot be opened ======================= */
  if (RUN(3)) {
    console.log('--- 3. links that cannot be opened, and work in this browser');
    const X = await person(); let p = await setup(X, { block: BLOCK, points: 'mine.csv', csv: INT });
    await p.type('#iid', 'interp-01'); await W(p, '!document.getElementById("startBtn").disabled'); await p.click('#startBtn'); await W(p, LABELLING); await label(p, '1'); await label(p, '2');
    const keep = await E(p, WORK);
    await shut(p);
    const o = unpack(LINK), mod = (fn) => { const c = JSON.parse(JSON.stringify(o)); fn(c); return c; }, points = (c, t) => { c.points.text = t; c.project.points.sha256 = sha(t); };
    const IMGX = '<img src=x onerror="window.__xss=1">';
    const CASES = [
      ['cut by a mail program', HASH.slice(0, 1800), /^The shared project was not opened\. This link is not complete\. A mail or chat program may have cut it\. Copy the whole link/],
      ['cut in its last characters', HASH.slice(0, -3), /This link is not complete/],
      ['with one character changed', HASH.slice(0, 900) + (HASH[900] === 'A' ? 'B' : 'A') + HASH.slice(901), /This link is not complete/],
      ['of a newer version', HASH.replace('share=1.', 'share=3.'), /shared by a newer version of the app\. Reload this page to get the newest version/],
      ['with a view this version does not know', pack(mod((c) => { c.version = '9.9.0'; c.project.version = '9.9.0'; c.project.views = ['rgb', 'nextyear']; })), /newer version of the app \(9\.9\.0\)/],
      ['with a column that names the map class', pack(mod((c) => points(c, FULL))), /hold more than an interpreter may see \(stratum_code, stratum_name, order\)\. Ask the coordinator to press Share again\./],
      ['with code where a number belongs', pack(mod((c) => { c.project.seed = IMGX; })), /This shared project is damaged/],
      ['with code in a text of the image', pack(mod((c) => { c.project.raster.source.provider = IMGX; })), /This shared project is damaged/],
      ['with points that are not those of the project', pack(mod((c) => { c.points.text += 'P999,455500,4336000,EPSG:32635,0,GBCD,\n'; })), /This shared project is damaged/],
      ['with an image from an address that is no catalogue', pack(mod((c) => { c.project.raster.source.api = 'https://example.org/stac'; })), /does not know the catalogue/],
      ['that is no link of the page', 'share=hello', /This link is not complete/]
    ];
    for (const [what, h, re] of CASES) {
      p = await open(X, h); await W(p, '!!document.querySelector("#shareCard .note")', 30000);
      const t = await txt(p, '#shareCard'), w = await E(p, WORK), k = await E(p, () => ({ on: !!document.querySelector('#s-start.on'), res: document.querySelector('#resume .rcard').innerText, xss: window.__xss }));
      check(re.test(t) && k.on && !k.xss && w === keep && /Continue as interp-01/.test(k.res), 'a link ' + what + ': "' + t.slice(35, 150) + '…"; the saved work is byte for byte as it was');
      if (what === 'cut by a mail program') await shot(p, '3_cut_1366');
      await shut(p);
    }
    p = await open(X, pack(mod((c) => { c.project.classes[0].name = 'Alpha' + IMGX; c.project.raster.name = 'Image <b>x</b>'; }))); await joined(p);
    check(!(await E(p, 'window.__xss')) && /Image <b>x<\/b>/.test(await txt(p, '#joinBody h1')), 'a name with code in it is shown as text');
    await shut(p);
    p = await open(X, 'share=' + HASH.slice(6, 500) + '%0D%0A%20' + HASH.slice(500)); await joined(p); check(true, 'line breaks that a mail program put into the link do no harm'); await shut(p);
    /* the provider changed the image */
    net.changed = true; p = await open(X, HASH); await W(p, '!!document.getElementById("jMsg")');
    check(/The catalogue gives another image than the project was set up with \(its pixels changed\)\. Ask the coordinator for a GeoTIFF copy and choose it here\./.test(await txt(p, '#jMsg')) && (await p.$eval('#jStart', (b) => b.disabled)), 'an image that changed at the provider is found by its checksum: "' + (await txt(p, '#jMsg')) + '"');
    net.changed = false; await shut(p);
    /* no connection, then again */
    net.down = true; p = await open(X, HASH); await W(p, '!!document.getElementById("jMsg")'); await setId(p, 'interp-09');
    const m = await txt(p, '#jMsg'); await shot(p, '3_offline_1366'); net.down = false; await p.click('#jAgain'); await joined(p);
    check(/^The image could not be read from the catalogue\. Check your connection and try again\. Try again Choose the image$/.test(m) && !(await p.$eval('#jStart', (b) => b.disabled)), 'a connection that fails: "' + m + '", and Try again loads it');
    await shut(p);
  }

  /* ======================= 4. a link in a tab with work open ======================= */
  if (RUN(4)) {
    console.log('--- 4. a link opened in a tab with work open');
    const X = await person(), p = await setup(X, { block: BLOCK, points: 'mine.csv', csv: INT });
    const paste = (h) => E(p, (x) => { location.hash = '#' + x; }, h);
    await paste(HASH); await W(p, 'document.querySelector("#s-join.on")');
    const t = await txt(p, '#joinBody');
    check(/^24 points on Sentinel-2A 2025-10-10 \(4 bands\) You have a setup open in this tab\. It is saved in this browser: you find it on the start page when you come back\. Open the shared project Back to my work$/.test(t), 'a setup is open: asked first: "' + t.slice(47) + '"');
    await shot(p, '4_ask_1366');
    await p.click('#jBack'); await sleep(300);
    check(await E(p, '!!document.querySelector("#s-setup.on") && PV.state.role === "coord" && !!PV.state.R && !!PV.state.P'), 'Back to my work: the setup as it was');
    await paste(HASH.slice(0, 700)); await sleep(600);
    check((await E(p, '!!document.querySelector("#s-setup.on")')) && /This link is not complete/.test(await txt(p, '#toast')), 'a damaged link in this tab: a message, and the setup stays');
    await paste(HASH); await W(p, 'document.querySelector("#s-join.on") && !!document.getElementById("jOpen")'); await p.click('#jOpen'); await joined(p);
    await setId(p, 'interp-10'); await p.click('#jStart'); await W(p, LABELLING); await label(p, '1');
    await E(p, () => PV.go('start')); await sleep(300);
    const s = await E(p, () => ({ setup: (document.getElementById('setupCard') || {}).innerText, top: document.querySelector('#resume .rcard').innerText }));
    check(/mine\.csv on Sentinel-2A/.test(s.setup || '') && /Continue as interp-10/.test(s.top), 'afterwards the start page has both: the shared project, and the unfinished setup that was open');
    await p.click('#resume [data-resume]'); await joined(p); await p.click('#jStart'); await W(p, LABELLING);
    await paste(HASH); await W(p, 'document.querySelector("#s-join.on") && !!document.getElementById("jBack")');
    check(/You have labels open in this tab\. They are saved in this browser/.test(await txt(p, '#joinBody')), 'while labelling it asks too');
    await p.click('#jBack'); await W(p, LABELLING); check((await txt(p, '#ldone')) === '1 labelled', 'and Back to my work returns to the labels');
    await E(p, () => PV.go('start')); await sleep(200);
    await p.click('[data-setup-go]'); await W(p, 'document.querySelector("#s-setup.on")'); await sleep(500); check(await E(p, 'PV.state.role === "coord"'), 'the unfinished setup can be continued');
    await shut(p);
  }

  /* ======================= 5. many points ======================= */
  if (RUN(5)) {
    console.log('--- 5. many points: a small file');
    const X = await person(), q = await open(X, '', { file: 'sample.html' });
    const wide = (n) => mk(n, 0).map((x, i) => Object.assign(x, { x: X0 + 400 + ((i * 7919113) % 3200000) / 1000, y: Y0 - 400 - ((i * 6007993) % 2800000) / 1000 }));
    const [many, some] = await E(q, (a, b) => [PV.sampling.toInterpreterCsv(a, 'EPSG:32635', 3), PV.sampling.toInterpreterCsv(b, 'EPSG:32635', 3)], wide(1500), wide(250)); await shut(q);
    let p = await setup(X, { block: BLOCK, points: 'some.csv', csv: some }); await share(p);
    const l4 = await txt(p, '#shLen'); check(/^[4-7],\d{3} characters: send it by mail\. Some chats split a message this long\.$/.test(l4), '250 points: "' + l4 + '"'); await shut(p);
    p = await setup(X, { block: BLOCK, points: 'many.csv', csv: many }); await share(p);
    const t = await txt(p, '#sharePanel');
    check(/With 1,500 points the link would be [\d,]+ characters long, too long for some mail programs\. Send a small file instead\. Save the file to send The interpreter opens it with "Open project file" on https:\/\/nickkoro21\.github\.io\/point-verification\/ The page of each interpreter loads the image into memory \(2 MB\)\. That works on any computer\. Or share it from a public GitHub repository, with a short link$/.test(t) && !(await p.$('#shLink')), '1,500 points: "' + t.slice(21, 170) + '"');
    await shot(p, '5_long_1366');
    await p.click('#shFile'); const f = await waitDl('many_share.json');
    check(!!f && !leaks(f).length && JSON.parse(f).points.text === many, 'the file holds the project and the points (' + Math.round((f || '').length / 1000) + ' KB), nothing that names the map class');
    await shut(p);
    const Y = await person(); p = await open(Y, ''); await input(p, '#projFile', 'many_share.json', f); await W(p, 'document.querySelector("#s-join.on")'); await joined(p);
    await setId(p, 'interp-11'); await p.click('#jStart'); await W(p, LABELLING); await label(p, '2');
    check((await txt(p, '#lpos')) === 'Point 2 of 1500', '"Open project file" opens it on the same screen, and labelling starts');
    await p.reload({ timeout: 120000 }); await sleep(400); await p.click('#resume [data-resume]'); await joined(p); check((await txt(p, '#jStart')) === 'Continue labelling', 'and it comes back after a reload without the file');
    await E(p, () => PV.go('start')); await sleep(300); await input(p, '#projFile', 'broken_share.json', f.slice(0, 5000)); await sleep(500);
    check(/not a Point Verification project file/.test(await txt(p, '#projErr')), 'a damaged file says so');
    await shut(p);
  }

  /* ======================= 6. an image of the coordinator: a folder ======================= */
  const IMG = own(0), OTHER = own(1), ELSE = tif(300, 300, [(c) => c, (c) => c, (c) => c], X0, Y0, 8);
  const toDisk = (d, tree) => { fs.mkdirSync(d, { recursive: true }); for (const k of Object.keys(tree)) { if (k.endsWith('/')) fs.mkdirSync(d + '/' + k, { recursive: true }); else { fs.mkdirSync(path.dirname(d + '/' + k), { recursive: true }); fs.writeFileSync(d + '/' + k, Buffer.from(tree[k], 'base64')); } } };
  const dec = (k, T) => Buffer.from(T[k] || '', 'base64').toString('utf8');
  let WITH = null, WITHOUT = null;
  if (RUN(6) || RUN(7)) {
    console.log('--- 6. an image of the coordinator: a folder for the interpreters');
    const X = await person(); let p = await setup(X, { image: 'own image.tif', data: IMG, points: 'points.csv', csv: INT });
    await E(p, async (d) => { window.__pickName = 'pv_coord'; await PV.workfolder.choose('coord'); await window.__put('pv_coord/sample/sample.csv', d); }, Buffer.from(FULL).toString('base64')); await W(p, 'PV.workfolder.state() === "on"');
    await share(p);
    const t = await txt(p, '#sharePanel');
    check(/The image own image\.tif is your own file, so the project is shared as a folder: for_interpreters\. A GeoTIFF opens on any computer, whatever its size: the page reads it piece by piece\. Put a copy of the image in it \(1 MB\) Make the folder In your work folder pv_coord\. Or save one small file, and send it with the image Or share it from a public GitHub repository, with a short link$/.test(t) && !(await p.$eval('#shImg', (e) => e.checked)), 'the image is copied only when asked: "' + t.slice(21) + '"');
    await shot(p, '6_folder_1366');
    const n0 = await E(p, 'window.__picks.length'), before6 = await E(p, 'window.__dump("pv_coord")'); await quiet(p);
    await p.click('#shDir'); await W(p, '!!document.getElementById("shMade")');
    WITHOUT = await E(p, 'window.__dump("pv_coord/for_interpreters")');
    const after6 = await E(p, 'window.__dump("pv_coord")');
    check((await E(p, 'window.__picks.length')) === n0 && Object.keys(before6).every((k) => after6[k] === before6[k]), 'it is written in the work folder without a question, and no file that was there changes');
    check(Object.keys(WITHOUT).sort().join() === 'CHECKLIST.md,CHECKLIST.pdf,README.md,README.pdf,START_HERE.md,images/,images/README.md,images/README.pdf,labels/,labels/README.md,labels/README.pdf,project/,project/README.md,project/README.pdf,project/points.csv,project/points_project.json', 'in it: ' + Object.keys(WITHOUT).sort().join(' '));
    check(['README', 'CHECKLIST', 'images/README', 'labels/README', 'project/README'].every((n) => ['.md', '.pdf'].every((x) => Buffer.from(WITHOUT[n + x], 'base64').equals(fs.readFileSync(ROOT + '/workfolder/interpreter/' + n + x)))), 'its guides are those of an interpreter, byte for byte');
    const rd = dec('START_HERE.md', WITHOUT), prj = JSON.parse(dec('project/points_project.json', WITHOUT));
    check(dec('project/points.csv', WITHOUT) === INT && prj.kind === 'point-verification-project' && prj.raster.file.sha256 === sha(IMG) && prj.raster.file.size === IMG.length && !('made_by' in prj), 'the points for interpreters as they are, and the project file with the size and SHA-256 of the image');
    check(/^# Start here\n/.test(rd) && rd.includes('**The image is NOT in this folder.** Put it in `images` first: `own image.tif`, ' + IMG.length.toLocaleString('en') + ' bytes.') && rd.includes(sha(IMG)) && /press \*\*open a shared folder\*\* and choose this folder/.test(rd) && !DASH.test(rd), 'START_HERE.md says what to do and which image to put there');
    const allText = (T) => Object.keys(T).filter((k) => !/\.tif$/.test(k)).map((k) => k + '\n' + dec(k, T)).join('\n');
    check(!leaks(allText(WITHOUT)).length && leaks(dec('sample/sample.csv', after6)).length > 0, 'blind: no stratum code or name, sampling record or key in any file of the folder');
    check(/^✓ Done: pv_coord\/for_interpreters In it: the project, the points and the guides\. Made in (less than a second|\d+ seconds?)\. The image is not in it: the interpreter puts own image\.tif in its folder "images"\. Send the whole folder to each interpreter \(as a zip, or on a drive\)\.$/.test(await txt(p, '#shMade')), 'the panel says what to send: "' + (await txt(p, '#shMade')) + '"');
    check(!(await toastOn(p)), 'and no message covers it'); await shot(p, '6_made_1366');
    /* green, with the button that made it stepping back */
    const look6 = () => E(p, () => { const m = document.getElementById('shMade'), d = document.getElementById('shDir'); return { bg: m && getComputedStyle(m).backgroundColor, head: m && getComputedStyle(m.querySelector('b')).color, cls: d && d.className, t: d && d.textContent }; });
    const k6 = await look6(); check(k6.bg === 'rgb(230, 244, 238)' && k6.head === 'rgb(22, 121, 79)' && k6.cls === 'lnk' && k6.t === 'Make the folder again', 'the line is green and the button is a quiet line now: ' + JSON.stringify(k6));
    /* the same project again: the page asks, and writes nothing before the answer */
    const same6 = async () => JSON.stringify(await E(p, 'window.__dump("pv_coord")')) === JSON.stringify(after6), ask6 = async () => { await p.click('#shDir'); await W(p, '!!document.getElementById("shAsk")'); return txt(p, '#shAsk'); };
    let a6 = await ask6(); await shot(p, '6_ask_1366');
    check(/^It is there already\. Make it again\? The folder pv_coord\/for_interpreters holds this same project, made on \d+ [A-Z][a-z]+ \d{4} at \d\d:\d\d\. Making it again writes the project and the points over the same files\. Anything else in the folder stays\. Keep it Make it again$/.test(a6) && (await same6()) && !(await p.$('#shDir')) && (await E(p, 'document.activeElement.id')) === 'shKeep', 'the same project again: "' + a6 + '", nothing is written, and Keep it has the focus');
    await p.keyboard.press('Enter'); await W(p, '!!document.getElementById("shMade")'); check(/^✓ Already there: pv_coord\/for_interpreters In it: .* Nothing was written\./.test(await txt(p, '#shMade')) && (await same6()) && !(await p.$('#shAsk')), 'Keep it: "' + (await txt(p, '#shMade')).slice(0, 110) + '…"');
    /* made again: what is damaged is whole again, what someone added stays */
    await E(p, async (d) => { await window.__put('pv_coord/for_interpreters/project/points.csv', d); await window.__put('pv_coord/for_interpreters/labels/interp-01_labels.csv', d); }, Buffer.from('damaged').toString('base64'));
    await ask6(); await p.click('#shRedo'); await W(p, '/^✓ Done: /.test((document.getElementById("shMade") || {}).innerText || "")');
    const r6 = await E(p, 'window.__dump("pv_coord/for_interpreters")'), noL = (o) => Object.keys(o).filter((k) => k !== 'labels/interp-01_labels.csv').sort(), noT = (t) => t.replace(/"(created|loaded_utc)": "[^"]*"/g, '');
    check(dec('labels/interp-01_labels.csv', r6) === 'damaged' && dec('project/points.csv', r6) === INT && noL(r6).join() === noL(WITHOUT).join() && noL(r6).every((k) => r6[k] === WITHOUT[k] || (k === 'project/points_project.json' && noT(dec(k, r6)) === noT(dec(k, WITHOUT)))), 'Make it again: the project and the points are written again, the labels that someone put there stay, and no second START_HERE.md');
    await E(p, async () => { await (await window.__dirAt('pv_coord/for_interpreters/labels')).removeEntry('interp-01_labels.csv'); }); Object.assign(after6, await E(p, 'window.__dump("pv_coord")'));
    await p.click('#shImg'); check((await look6()).cls === 'btn', 'with another choice for the image the button is a button again'); await p.click('#shDir'); await W(p, '/^✓ Done: pv_coord\\/for_interpreters_2\\s+In it/.test((document.getElementById("shMade") || {}).innerText || "")');
    WITH = await E(p, 'window.__dump("pv_coord/for_interpreters_2")'); const a2 = await E(p, 'window.__dump("pv_coord")');
    check(sha(Buffer.from(WITH['images/own image.tif'], 'base64')) === sha(IMG) && Object.keys(after6).every((k) => a2[k] === after6[k]) && /The image `own image\.tif` is in `images`\./.test(dec('START_HERE.md', WITH)), 'with a copy of the image: a second folder, the image byte for byte, the first folder as it was');
    check(/^✓ Done: pv_coord\/for_interpreters_2 In it: the image own image\.tif \(1 MB\), the project, the points and the guides\. Made in /.test(await txt(p, '#shMade')), 'it says that the image is in it, and where: "' + (await txt(p, '#shMade')) + '"'); await shot(p, '6_made_image_1366');
    /* the same with the image: Cancel while it is written again leaves the one that was there */
    const two6 = () => E(p, 'window.__dump("pv_coord/for_interpreters_2")');
    await E(p, () => { const w = FileSystemFileHandle.prototype.createWritable; window.__cw0 = w; FileSystemFileHandle.prototype.createWritable = async function (...a) { const s = await w.apply(this, a); if (/\.tif$/.test(this.name)) { window.__slow0 = true; await new Promise((r) => setTimeout(r, 1200)); } return s; }; });
    await ask6(); await p.click('#shRedo'); await W(p, 'window.__slow0 && !!document.getElementById("shCancel")'); await p.click('#shCancel'); await W(p, '!!document.querySelector("#sharePanel .note.fail")');
    check((await txt(p, '#sharePanel .note.fail')) === 'Stopped. The folder pv_coord/for_interpreters_2 is as it was.' && JSON.stringify(await two6()) === JSON.stringify(WITH), 'Cancel while the image is written again: "' + (await txt(p, '#sharePanel .note.fail')) + '", and it is, byte for byte');
    await E(p, () => { FileSystemFileHandle.prototype.createWritable = window.__cw0; }); await E(p, async () => window.__put('pv_coord/for_interpreters_2/images/own image.tif', btoa('x'.repeat(99)))); a6 = await ask6();
    check(/The image in it does not have the size of yours: make it again before you send it\./.test(a6), 'an image that is not whole is named in the question'); await p.click('#shRedo'); await W(p, '/^✓ Done: pv_coord\\/for_interpreters_2/.test((document.getElementById("shMade") || {}).innerText || "")');
    WITH = await two6(); Object.assign(a2, await E(p, 'window.__dump("pv_coord")')); check(sha(Buffer.from(WITH['images/own image.tif'], 'base64')) === sha(IMG), 'a damaged image in the folder is whole after "Make it again"');
    /* a copy that is stopped leaves no folder that opens as a project */
    await E(p, () => { PV.state.note = false; const w = FileSystemFileHandle.prototype.createWritable; window.__cw = w; FileSystemFileHandle.prototype.createWritable = async function (...a) { const s = await w.apply(this, a); if (/\.tif$/.test(this.name)) { window.__slow = true; await new Promise((r) => setTimeout(r, 1500)); } return s; }; });
    await step(p, 4); await step(p, 5); await W(p, '!!document.getElementById("shDir")'); await sleep(800);
    await p.click('#shDir'); await W(p, 'window.__slow && !!document.getElementById("shCancel")'); await p.click('#shCancel'); await W(p, '/Stopped/.test(document.getElementById("sharePanel").innerText)');
    const a3 = await E(p, 'window.__dump("pv_coord")');
    check(/Stopped\. The folder was not made\./.test(await txt(p, '#sharePanel')) && !Object.keys(a3).some((k) => /^for_interpreters_3\/.*\.(json|tif|csv)$/.test(k)) && Object.keys(a2).every((k) => a3[k] === a2[k]), 'Cancel while the image is copied: the part is removed, and the folder holds no project');
    await E(p, () => { FileSystemFileHandle.prototype.createWritable = window.__cw; }); await p.click('#shDir'); await W(p, '/^✓ Done: pv_coord\\/for_interpreters_3\\s+In it/.test((document.getElementById("shMade") || {}).innerText || "")'); check(true, 'made again, it takes the same number');
    await p.click('#shFile'); await W(p, '/_share\\.json/.test(document.getElementById("toast").textContent)');
    const sf = await E(p, 'window.__dump("pv_coord/project")'), one = Object.keys(sf).find((k) => /_share\.json$/.test(k));
    check(one === 'points_share.json' && !leaks(dec(one, sf)).length && JSON.parse(dec(one, sf)).project.raster.file.sha256 === sha(IMG), 'or one small file, saved in "project", with the SHA-256 of the image: ' + one);
    const SHAREFILE = Buffer.from(sf[one], 'base64');
    await E(p, () => { window.__pickName = 'pv_coord'; PV.go('start'); }); await sleep(300); await p.click('#shareFolder'); await W(p, '!!document.querySelector("#shareCard .note")');
    check(/pv_coord is the folder of the whole assessment: its files name the map class of the points\. Ask the coordinator for the folder for_interpreters, which Share makes\./.test(await txt(p, '#shareCard')) && (await E(p, 'PV.workfolder.name()')) === 'pv_coord', 'the folder of the whole assessment is not opened as a shared one: "' + (await txt(p, '#shareCard')).slice(35, 160) + '…"');
    /* the coordinator tries the shared folder in the same browser: the folder of the assessment makes way for this labelling only */
    await E(p, () => { window.__pickName = 'pv_coord/for_interpreters_2'; }); await p.click('#shareFolder'); await joined(p);
    check(/Your labels are saved in for_interpreters_2\/labels\. Your work folder pv_coord is used again when you go back to the start page\./.test(await txt(p, '#joinBody')), 'the coordinator tries it in the same browser: the screen says that the work folder comes back');
    await shot(p, '6_try_1366'); await setId(p, 'interp-00'); await p.click('#jStart'); await W(p, LABELLING); await W(p, 'PV.workfolder.name() === "for_interpreters_2"'); await label(p, '1');
    const wfNow = () => ({ n: PV.workfolder.name(), r: PV.workfolder.role(), s: PV.workfolder.state() }), q6 = await open(X, '', { file: 'sample.html' }); await W(q6, 'PV.workfolder.active()'); const o6 = await E(q6, wfNow); await shut(q6);
    await p.click('[data-go="done"]'); await sleep(200); await p.click('#dlall'); await W(p, '/work folder/.test(document.getElementById("toast").textContent)');
    const l6 = Object.keys(await E(p, 'window.__dump("pv_coord")')).filter((k) => /interp-00_(labels|record)/.test(k));
    await E(p, () => PV.go('start')); await W(p, 'PV.workfolder.name() === "pv_coord"'); const b6 = await E(p, wfNow);
    check(o6.n === 'pv_coord' && o6.r === 'coord' && b6.r === 'coord' && b6.s === 'on' && l6.length === 2 && l6.every((k) => k.startsWith('for_interpreters_2/labels/')), 'its labels go to the shared folder; the other pages keep pv_coord, and this one has it back on the start page');
    await p.reload({ timeout: 120000 }); await W(p, 'PV.workfolder.active()'); check((await E(p, 'PV.workfolder.name()')) === 'pv_coord', 'and after a reload');
    const st6 = await E(p, async () => { const d = await window.__dirAt('pv_coord/for_interpreters_2'); await PV.workfolder.take(d, 'interp', true); const n = PV.workfolder.name(); await PV.workfolder.forget(); return n + ' ' + PV.workfolder.name(); });
    await p.reload({ timeout: 120000 }); await W(p, 'PV.workfolder.active()'); check(st6 === 'for_interpreters_2 pv_coord' && (await E(p, 'PV.workfolder.name()')) === 'pv_coord', '"Stop using it" on the shared folder gives the work folder back, and forgets nothing');
    await shut(p);
    /* the work folder was moved while the panel was open */
    p = await open(X, ''); await E(p, async () => { window.__pickName = 'pv_moved'; await PV.workfolder.choose('coord'); }); await shut(p);
    p = await setup(X, { image: 'own image.tif', data: IMG, points: 'points.csv', csv: INT }); await share(p);
    await E(p, async () => { await (await navigator.storage.getDirectory()).removeEntry('pv_moved', { recursive: true }); }); await p.click('#shDir'); await W(p, '!!document.querySelector("#sharePanel .note.fail")');
    const mv = await txt(p, '#sharePanel .note.fail'); await shot(p, '6_moved_1366'); await E(p, () => { window.__pickName = 'pv_moved2'; }); await p.click('#sharePanel [data-wf-pick]'); await W(p, 'PV.workfolder.name() === "pv_moved2"'); await sleep(200);
    check(mv === 'The work folder is not where it was. Choose it again, then press Make the folder. Choose it again' && !(await p.$('#sharePanel .note.fail')) && /In your work folder pv_moved2\./.test(await txt(p, '#sharePanel')), 'a work folder that was moved: "' + mv + '"');
    await p.click('#shDir'); await W(p, '/^✓ Done: pv_moved2\\/for_interpreters\\s+In it/.test((document.getElementById("shMade") || {}).innerText || "")'); check(true, 'chosen again, the folder is made there, from the setup that is still open');
    await shut(p);

    if (RUN(6)) {
      /* the interpreter: the folder with the image */
      const Y = await person(); p = await open(Y, '');
      const fill = (T, name) => E(p, async (t2, n) => { for (const k of Object.keys(t2)) { if (k.endsWith('/')) await window.__dirAt(n + '/' + k, true); else await window.__put(n + '/' + k, t2[k]); } window.__pickName = n; }, T, name);
      await shot(p, '6_start_1366');
      await E(p, async () => { await window.__dirAt('empty', true); window.__pickName = 'empty'; }); await p.click('#shareFolder'); await W(p, '!!document.querySelector("#shareCard .note")');
      check(/This folder holds no shared project\. Choose the folder the coordinator sent/.test(await txt(p, '#shareCard')), 'a folder without a project says what to choose');
      await fill(WITH, 'zip/for_interpreters_2'); await E(p, () => { window.__pickName = 'zip'; });
      await p.click('#shareFolder'); await joined(p);
      const jt = await txt(p, '#joinBody');
      check(/^Shared project 24 points on own image\.tif/.test(jt) && /Your labels are saved in for_interpreters_2\/labels\./.test(jt) && !(await E(p, 'PV.workfolder.active()')), 'one click opens the folder (also when a zip unpacked it into another one): image, points and settings are there');
      await shot(p, '6_join_1366');
      await setId(p, 'interp-12'); await p.click('#jStart'); await W(p, LABELLING); await W(p, 'PV.workfolder.name() === "for_interpreters_2" && PV.workfolder.role() === "interp"'); await label(p, '1'); await label(p, '3');
      await p.click('[data-go="done"]'); await sleep(200); await p.click('#dlall'); await W(p, '/work folder/.test(document.getElementById("toast").textContent)');
      const tr = await E(p, 'window.__dump("zip/for_interpreters_2")');
      check(!!tr['labels/points_interp-12_labels.csv'] && !!tr['labels/points_interp-12_record.json'] && Object.keys(WITH).every((k) => tr[k] === WITH[k]), 'the labels go to its folder "labels", and nothing the coordinator sent changes');
      await p.reload({ timeout: 120000 }); await sleep(500); await p.click('#resume [data-resume]'); await W(p, '!!document.getElementById("rsmOpen")'); await p.click('#rsmOpen'); await W(p, '!!document.getElementById("startBtn") && !document.getElementById("startBtn").disabled'); check(true, 'after a reload its image and points come back from the folder');
      await shut(p);
      /* without the image */
      const Z = await person(); p = await open(Z, ''); await fill(WITHOUT, 'for_interpreters'); await p.click('#shareFolder'); await W(p, '!!document.getElementById("jNeed")');
      const nd = await txt(p, '#jNeed');
      check(/^This project needs the image own image\.tif \(1 MB\) from the coordinator\. Put it in the folder "images" of for_interpreters, or choose it here\. Choose the image$/.test(nd) && (await p.$eval('#jStart', (b) => b.disabled)), 'the image is missing: "' + nd + '"');
      await setId(p, 'interp-13'); await shot(p, '6_need_1366');
      await input(p, '#jFile', 'elsewhere.tif', ELSE); await W(p, '!!document.getElementById("jMsg")');
      check(/^elsewhere\.tif is not the image of the project \(own image\.tif\): its size, bands or position differ\. Choose own image\.tif\./.test(await txt(p, '#jMsg')), 'another image: "' + (await txt(p, '#jMsg')) + '"');
      await input(p, '#jFile', 'own image.tif', OTHER); await W(p, '/checksum/.test((document.getElementById("jMsg") || {}).innerText || "")');
      check(/has other contents than the image of the project \(its checksum differs\)/.test(await txt(p, '#jMsg')) && (await p.$eval('#jStart', (b) => b.disabled)), 'the same name, size and position but other pixels: found by the checksum');
      await shut(p);
      p = await open(Z, ''); await E(p, () => { window.__pickName = 'for_interpreters'; }); await p.click('#shareFolder'); await W(p, '!!document.getElementById("jNeed")');
      await E(p, (d) => window.__put('for_interpreters/images/own image.tif', d), IMG.toString('base64')); await E(p, () => window.dispatchEvent(new Event('focus'))); await joined(p); check(true, 'the image put into the folder is found when the interpreter comes back to the page');
      await shut(p);
      /* a browser without the folder window: the coordinator sends one file, the interpreter opens it or a folder */
      const F = await person(); p = await setup(F, { image: 'own image.tif', data: IMG, points: 'points.csv', csv: INT, noPicker: true }); await share(p);
      check(/The image own image\.tif is your own file\. Save the project as one small file, and send it with the image\. Save the file to send Or share it from a public GitHub repository, with a short link$/.test(await txt(p, '#sharePanel')), 'Firefox and Safari, the coordinator: one small file, sent with the image');
      await p.click('#shFile'); const ff = JSON.parse((await waitDl('points_share.json')) || '{}'); check(ff.project && ff.project.raster.file.sha256 === sha(IMG) && ff.project.raster.file.size === IMG.length && (fs.renameSync(DL + '/points_share.json', DL + '/points_share_own.json'), true), 'the small file holds the size and SHA-256 of the image'); await shut(p);
      const G = await person(); p = await open(G, '', { noPicker: true }); await input(p, '#projFile', 'points_share.json', SHAREFILE); await W(p, '!!document.getElementById("jNeed")'); await setId(p, 'interp-14');
      await input(p, '#jFile', 'own image.tif', OTHER); await W(p, '!!document.getElementById("jMsg")'); check(/its checksum differs/.test(await txt(p, '#jMsg')) && (await p.$eval('#jStart', (b) => b.disabled)), 'the interpreter chooses an image with other pixels on the same grid: refused');
      await input(p, '#jFile', 'own image.tif', IMG); await joined(p); await p.click('#jStart'); await W(p, LABELLING); check(true, 'the interpreter opens the file, chooses the image and starts');
      await label(p, '1'); await p.reload({ timeout: 120000 }); await sleep(400); await p.click('#resume [data-resume]'); await W(p, '!!document.getElementById("jNeed")'); await input(p, '#jFile', 'own image.tif', IMG); await joined(p); check((await txt(p, '#jStart')) === 'Continue labelling', 'after a reload only the image is asked for'); await shut(p);
      const d2 = DIR + '/folder_input/for_interpreters_2'; toDisk(d2, WITH); p = await open(G, '', { noPicker: true });
      await (await p.$('#shareDirIn')).uploadFile(d2); await joined(p); check(/24 points on own image\.tif/.test(await txt(p, '#joinBody')), 'a shared folder opens there too, through the folder input'); await shut(p);
    }
  }

  if (RUN(6)) {
    console.log('--- 6b. an image from an address, and an image with satellite bands');
    let p = await setup(await person(), { url: 'https://img.example.org/pub/area.tif', points: 'points.csv', csv: INT }); await share(p);
    const l = await E(p, '(document.getElementById("shLink") || {}).value || ""'), o = l ? unpack(l) : {};
    check(!!l && o.image.kind === 'url' && o.image.url === 'https://img.example.org/pub/area.tif', 'an image at a public address: a link, with the address of the image');
    check(/^[0-9a-f]{64}$/.test(o.image.pixels || '') && o.image.pixels === (await E(p, async (d) => PV.share.pixels(await PV.raster.open(new File([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))], 'copy.tif'))), IMG.toString('base64'))), 'and a checksum of a sample of its pixels, the same for a copy of the file');
    const adr = await E(p, (l2) => l2.map((u) => PV.share.forAll(u)), ['https://img.example.org/a.tif', 'https://img.example.org/a.tif?raw=true', 'http://img.example.org/a.tif', 'http://192.168.1.20/a.tif', 'https://10.0.0.5/a.tif', 'https://172.20.1.1/a.tif', 'https://100.64.0.9/a.tif', 'https://[fd00::1]/a.tif', 'https://localhost/a.tif', 'https://gis-server/a.tif', 'https://nas.local/a.tif', 'https://img.example.org/a.tif?k=abcdef0123456789', 'blob:null/1']);
    check(adr.join() === 'true,true' + ',false'.repeat(11), 'not shared as a link: http, a private network, a server name without a dot, a long value after the "?"');
    /* columns that tie spare points to the others only as "Design a sample" writes them */
    const cols = await E(p, (l3) => l3.map((c) => PV.share.extraOf(c, { idField: 'point_id', csv: { xField: 'x', yField: 'y' } }).join()), ['point_id,x,y,crs,order\nP1,1,2,E,90417\nP2,1,3,E,90523\n', 'point_id,x,y,crs,group\nP1,1,2,E,GRSS\nP2,1,3,E,GRVL\n', 'point_id,x,y,crs,backup,group,order\nP1,1,2,E,0,GBCD,90417\nB1,1,3,E,1,GBCD,4\n', 'point_id,x,y,crs,backup,group,order\nP1,1,2,E,0,GBCD,\nB1,1,3,E,1,GBCD,4\n', 'point_id,x,y,crs,backup,group\nP1,1,2,E,scrub,GBCD\n']);
    check(cols.join('|') === 'order|group|order||backup,group', 'a column "order" or "group" that may name the map class is found: "' + cols.join('|') + '"'); await shut(p);
    p = await setup(await person(), { block: BLOCK, points: 'soil.csv', csv: 'point_id,x,y,crs,order\n' + Array.from({ length: 12 }, (_, i) => ['S' + i, X0 + 500 + i * 100, Y0 - 500 - i * 100, 'EPSG:32635', 90417 + (i % 3)].join(',')).join('\n') + '\n' }); await share(p);
    const so = await txt(p, '#sharePanel'); await p.click('#shPts'); await W(p, '!!document.getElementById("shLink")'); const sl = unpack(await E(p, 'document.getElementById("shLink").value'));
    check(/every column of your points file: order may name the map class of a point\./.test(so) && sl.points.text.startsWith('point_id,x,y,crs\n') && !leaks(JSON.stringify(sl)).length, 'a soil order in a column "order" is left out of the link'); await shut(p);
    p = await open(await person(), l.split('#')[1]); await joined(p); await setId(p, 'interp-17'); await p.click('#jStart'); await W(p, LABELLING); check(true, 'the interpreter reads the image from that address and starts'); await shut(p);
    net.down = true; p = await open(await person(), l.split('#')[1]); await W(p, '!!document.getElementById("jMsg")'); const m = await txt(p, '#jMsg'); net.down = false; await p.click('#jAgain'); await joined(p);
    check(/Try again Choose the image$/.test(m), 'when it does not answer: "' + m.slice(0, 120) + '…", and Try again reads it'); await shut(p);
    net.other = 1; p = await open(await person(), l.split('#')[1]); await setId(p, 'interp-19'); await W(p, '!!document.getElementById("jMsg")'); const mo = await txt(p, '#jMsg'); net.other = 0;
    check(/^The image at its address is not the one the project was set up with \(its pixels changed\)\. Ask the coordinator for the image file and choose it here\. Choose the image$/.test(mo) && (await p.$eval('#jStart', (b) => b.disabled)), 'an image that was replaced at its address, on the same grid: "' + mo + '"'); await shot(p, '6_replaced_1366');
    await input(p, '#jFile', 'other.tif', OTHER); await W(p, '/^other\\.tif lies/.test((document.getElementById("jMsg") || {}).innerText || "")'); await input(p, '#jFile', 'area copy.tif', IMG); await joined(p); check(true, 'another file is refused too, and the right one is taken'); await shut(p);
    p = await setup(await person(), { url: 'https://img.example.org/pub/area.tif?X-Amz-Signature=secretpart0123', points: 'points.csv', csv: INT }); await share(p);
    const t = await txt(p, '#sharePanel'); await p.click('#shFile'); await W(p, '/points_share/.test(document.getElementById("toast").textContent)'); const f = await waitDl('points_share.json');
    check(/The image area\.tif was opened from an address that others cannot use\. Save the project as one small file, and send it with the image\. Save the file to send$/.test(t) && !!f && !f.includes('secretpart') && !f.includes('Amz') && /^[0-9a-f]{64}$/.test(JSON.parse(f).image.pixels), 'an address with a key in it is never shared: "' + t.slice(21) + '"'); await shut(p);
    /* satellite bands added to the image of the coordinator */
    const IT = { f: { id: BLOCK.item, properties: { datetime: BLOCK.datetime, 'proj:epsg': 32635 }, assets: { nir: { href: HOST + 'nir.tif', 'raster:bands': [{ nodata: 0, data_type: 'uint16', spatial_resolution: 10, scale: 0.0001, offset: -0.1 }] } } }, datetime: BLOCK.datetime, platform: 'Sentinel-2A', cloud: 5.2 };
    const X = await person(); p = await setup(X, { image: 'own image.tif', data: IMG, add: IT, points: 'points.csv', csv: INT });
    await E(p, () => { window.__pickName = 'here'; }); await share(p); await p.click('#shImg'); await p.click('#shDir'); await W(p, '!!document.getElementById("shMade")');
    const cs = await E(p, () => ({ fp: PV.state.R.fingerprint, nb: PV.state.R.nb })), T = await E(p, 'window.__dump("here/for_interpreters")'), pc = JSON.parse(dec('project/points_project.json', T));
    check(cs.nb === 4 && !!pc.raster.composite && pc.raster.file.sha256 === sha(IMG) && !!T['images/own image.tif'] && Object.keys(T).filter((k) => /tif$/.test(k)).length === 1, 'an image with a satellite band added: the folder holds the image of the coordinator, and the project the record of the band');
    await shut(p); net.down = true;
    const Y = await person(); p = await open(Y, ''); await E(p, async (t2) => { for (const k of Object.keys(t2)) { if (k.endsWith('/')) await window.__dirAt('got/' + k, true); else await window.__put('got/' + k, t2[k]); } window.__pickName = 'got'; }, T);
    await p.click('#shareFolder'); await W(p, '!!document.getElementById("jMsg")'); const mc = await txt(p, '#jMsg'); net.down = false; await p.click('#jAgain'); await joined(p);
    check(/^Satellite band NIR could not be read\. Try again\. Try again$/.test(mc) && (await E(p, 'PV.state.R.fingerprint')) === cs.fp, 'the interpreter: the image from the folder, the band from the catalogue; a connection that fails: "' + mc + '"');
    await setId(p, 'interp-18'); await p.click('#jStart'); await W(p, LABELLING); check(true, 'and labelling starts'); await shut(p);
  }

  /* ======================= 9. the copy of the image ======================= */
  if (RUN(9)) {
    console.log('--- 9. the copy of the image: progress, Cancel, a redraw of the step under it, a folder that was not finished');
    const X = await person(), LAB = 'point_id,x,y,label,confidence,interpreter_id\n' + INT.split('\n').slice(1, 4).map((l) => l.split(',')).map((c) => [c[0], c[1], c[2], 'Alpha', 'high', 'interp-01'].join(',')).join('\n') + '\n', b64 = (s) => Buffer.from(s).toString('base64');
    let p = await setup(X, { image: 'own image.tif', data: IMG, points: 'points.csv', csv: INT });
    await E(p, async (d) => { window.__pickName = 'pv_slow'; await PV.workfolder.choose('coord'); await window.__put('pv_slow/labels/points_interp-01_labels.csv', d); }, b64(LAB)); await W(p, 'PV.workfolder.state() === "on"');
    /* a slow disk: every write of the image takes __slow.write ms and its closing (the check of the browser) __slow.close ms */
    const SLOW = () => {
      const make = FileSystemFileHandle.prototype.createWritable; window.__slow = { write: 0, close: 0, n: 0, sizes: [], closing: 0, closed: 0, aborted: 0, fail: 0 };
      FileSystemFileHandle.prototype.createWritable = async function (...a) {
        const w = await make.apply(this, a), s = window.__slow, nap = (ms) => new Promise((r) => setTimeout(r, ms)); if (!/\.tif$/.test(this.name)) return w;
        const o = new WritableStream({
          write: async (d) => { s.n++; s.sizes.push(d.byteLength != null ? d.byteLength : d.size); await nap(s.write); if (s.fail && s.n >= s.fail) { await w.abort(); throw new DOMException('test: the disk is full', 'QuotaExceededError'); } await w.write(d); },
          close: async () => { s.closing++; await nap(s.close); await w.close(); s.closed++; }, abort: async () => { s.aborted++; await w.abort(); } });
        o.write = (d) => { const q = o.getWriter(), r = q.write(d); q.releaseLock(); return r; };      // as the browser's own: the stream is free again at once
        return o;
      };
      window.__bar = () => { const e = document.getElementById('shPmsg'), b = document.getElementById('shPbar'); return e ? { t: e.textContent, w: b ? b.style.width : '', cancel: !!document.getElementById('shCancel') } : null; };
    };
    await E(p, SLOW); await share(p); if (!(await p.$eval('#shImg', (e) => e.checked))) await p.click('#shImg');
    const slow = (o) => E(p, (x) => Object.assign(window.__slow, { n: 0, sizes: [], closing: 0, closed: 0, aborted: 0, fail: 0 }, x, window.PV.share._piece = x.piece || 65536), o), bar = () => E(p, 'window.__bar()'), tree = () => E(p, 'window.__dump("pv_slow")').then((t) => Object.keys(t).filter((k) => /^for_interpreters/.test(k)));
    await slow({ write: 40, close: 6000 });
    await p.click('#shDir'); await W(p, 'window.__slow.n > 0'); const b1 = await bar(); await W(p, 'window.__slow.closing > 0'); await sleep(400);
    const b2 = await bar(); console.log('       ' + JSON.stringify([b1, b2]));
    check(/^Copying the image: /.test(b1.t) && b1.cancel, 'while it copies: "' + b1.t + '", with Cancel');
    check(/^Finishing/.test(b2.t) && b2.w === '100%', 'after the last byte, while the browser still closes the file: "' + b2.t + '"');
    /* the user loads the labels the page offers, and takes them away again (scenario of 25/12) */
    await W(p, '!!document.querySelector("#wfo-limp [data-wf-open]")'); await p.click('#wfo-limp [data-wf-open]'); await W(p, '!!document.getElementById("limpx")'); const b3 = await bar();
    await p.click('#limpx'); await W(p, '!document.getElementById("limpx")'); const b4 = await bar();
    check([b3, b4].every((b) => b && b.t === b2.t && b.w === '100%'), 'labels loaded and removed meanwhile: the progress stays as it was ("' + (b4 || {}).t + '", ' + (b4 || {}).w + ')');
    await p.click('#shCancel'); await sleep(300); const b5 = await bar();
    check(!!b5 && /^Stopping/.test(b5.t) && !b5.cancel, 'Cancel answers at once: "' + (b5 || {}).t + '"');
    await W(p, '!window.__bar()', 60000); const s1 = await txt(p, '#sharePanel .note.fail'), t1 = await tree();
    check(/^Stopped\. The folder was not made\.$/.test(s1) && !t1.length, 'and then: "' + s1 + '", nothing of it on the disk' + (t1.length ? ': ' + t1.join(' ') : ''));
    /* Cancel in the middle, while the disk is busy with a piece */
    await slow({ write: 2500 }); await p.click('#shDir'); await W(p, 'window.__slow.n > 0'); const tc = Date.now(); await p.click('#shCancel'); const b6 = await bar(), ms6 = Date.now() - tc;
    await W(p, '!window.__bar()', 60000); const t2 = await tree(), n6 = await E(p, 'window.__slow');
    check(b6.t === 'Stopping…' && ms6 < 1500 && !t2.length && n6.aborted === 1 && !n6.closed && n6.n <= 2, 'Cancel in the middle: "' + b6.t + '" in ' + ms6 + ' ms, nothing more is written, and nothing is left');
    /* the disk is full: said, and nothing half made stays */
    await slow({ write: 5, fail: 4 }); await p.click('#shDir'); await W(p, '/not enough room/.test((document.querySelector("#sharePanel .note.fail") || {}).innerText || "")'); const t3 = await tree();
    check(!t3.length, 'a disk that is full: "' + (await txt(p, '#sharePanel .note.fail')) + '", and nothing is left');
    /* the folder of 25/12: an empty image, the browser's file beside it, no project; the page was loaded again meanwhile */
    await slow({}); await E(p, async (d) => { await window.__put('pv_slow/for_interpreters/images/own image.tif', ''); await window.__put('pv_slow/for_interpreters/images/own image.tif.crswap', d); }, b64('half of the image'));
    await slow({ write: 60, close: 1500 }); await p.click('#shDir'); await W(p, 'window.__slow.n > 1'); const half = await tree();
    check(half.includes('for_interpreters/NOT_FINISHED.txt') && !half.some((k) => /for_interpreters_2|\.\d\.crswap|project/.test(k)), 'a folder left by a copy that was stopped is cleaned and used again, and says that it is not finished: ' + half.join(' '));
    /* closed and opened again, and another step: the copy goes on and its progress is there */
    await p.click('#pshare'); await sleep(150); check(!(await p.$('#sharePanel')), 'the panel closes while it copies'); await p.click('#pshare'); const b7 = await bar();
    await step(p, 4); await step(p, 5); const b8 = await bar(); await shot(p, '9_copying_1366');
    check([b7, b8].every((b) => b && /^(Copying|Finishing)/.test(b.t) && parseInt(b.w, 10) > 0 && b.cancel), 'opened again, and after another step, it shows where the copy is: ' + JSON.stringify([b7, b8]));
    await step(p, 4); await W(p, '/^Made pv_slow\\/for_interpreters\\./.test(document.getElementById("toast").textContent)'); check(true, 'done while another step is open: a message says so');
    await step(p, 5); await W(p, '!!document.getElementById("shMade")'); const T9 = await E(p, 'window.__dump("pv_slow/for_interpreters")');
    check(sha(Buffer.from(T9['images/own image.tif'], 'base64')) === sha(IMG) && !!T9['project/points_project.json'] && !Object.keys(T9).some((k) => /NOT_FINISHED|crswap/.test(k)), 'the finished folder: the image byte for byte, the project, and the note gone');
    /* the pieces, and the time that is left */
    await E(p, () => { PV.state.note = false; }); await step(p, 4); await step(p, 5); await W(p, '!!document.getElementById("shDir")'); await sleep(500);
    await E(p, () => { window.__now = PV.timeLeft.now; const t0 = performance.now(); PV.timeLeft.now = () => t0 + 200 * (performance.now() - t0); }); await slow({ write: 150 }); await p.click('#shDir');
    await W(p, '/ left$/.test((window.__bar() || {}).t || "")', 20000); const b9 = await bar(); await shot(p, '9_left_1366');
    check(/^Copying the image: \d+ KB of 1 MB, (about \d+ minutes?|less than a minute) left$/.test(b9.t), 'the time that is left stands beside the progress: "' + b9.t + '"'); await W(p, '!!document.getElementById("shMade")'); await E(p, () => { PV.timeLeft.now = window.__now; });
    await E(p, () => { PV.state.note = true; PV.state.unclear = false; }); await step(p, 4); await step(p, 5); await W(p, '!!document.getElementById("shDir")'); await sleep(500);
    await slow({}); await E(p, () => { window.PV.share._piece = 0; }); await p.click('#shDir'); await W(p, '!!document.getElementById("shMade")'); const sz = await E(p, '({ s: window.__slow.sizes, p: PV.share.PIECE })');
    check(sz.p === 16 * 1024 * 1024 && sz.s.length === 1 && sz.s[0] === IMG.length, 'the image goes over in pieces of 16 MB (one for this image), not in those of 64 KB the browser reads');
    const words = await E(p, () => { const real = PV.timeLeft.now, out = []; let t = 0; PV.timeLeft.now = () => t; const run = (total, at, text) => { const l = PV.timeLeft(); let s = ''; for (t = 0; t <= at; t += 1000) s = l(t / total, text || 'Reading band 1 of 10'); return s; };
      out.push(run(1200e3, 5e3), run(1200e3, 60e3), run(5400e3, 60e3), run(4 * 3600e3, 60e3), run(120e3, 60e3), run(100e3, 70e3), run(24e3, 12e3), run(1200e3, 60e3, 'Opening band 3 of 10')); PV.timeLeft.now = real; return out; });
    check(JSON.stringify(words) === JSON.stringify(['', ', about 20 minutes left', ', about 90 minutes left', ', about 4 hours left', ', about 1 minute left', ', less than a minute left', '', '']), 'its words: ' + JSON.stringify(words));
    /* the page is closed in the middle: the note stays, the folder does not open as a project, and an image someone put there is not touched */
    await E(p, () => { PV.state.seed = 99; }); await step(p, 4); await step(p, 5); await W(p, '!!document.getElementById("shDir")'); await sleep(500); await slow({ write: 400 }); await p.click('#shDir'); await W(p, 'window.__slow.n > 1');
    await p.reload({ timeout: 120000 }); await sleep(500); const left = (await tree()).filter((k) => /^for_interpreters_4\//.test(k));
    check(left.includes('for_interpreters_4/NOT_FINISHED.txt') && !left.some((k) => /project\.json/.test(k)), 'the page closed in the middle of a copy: ' + left.join(' '));
    await E(p, () => { window.__pickName = 'pv_slow/for_interpreters_4'; PV.go('start'); }); await p.click('#shareFolder'); await W(p, '!!document.querySelector("#shareCard .note")');
    check(/This folder is not finished: the copy of the image was stopped\. Ask the coordinator to make it again\./.test(await txt(p, '#shareCard')), 'opened as a shared folder it says so: "' + (await txt(p, '#shareCard')).slice(35, 140) + '…"');
    const keepIt = await E(p, async (d) => { await window.__put('pv_slow/for_interpreters_4/images/own image.tif', d); return Object.keys(await window.__dump('pv_slow/for_interpreters_4')); }, IMG.toString('base64')); await shut(p);
    p = await setup(X, { image: 'own image.tif', data: IMG, points: 'points.csv', csv: INT }); await W(p, 'PV.workfolder.state() === "on"'); await E(p, () => { PV.state.seed = 99; }); await step(p, 4); await step(p, 5); await share(p);
    if (!(await p.$eval('#shImg', (e) => e.checked))) await p.click('#shImg'); await p.click('#shDir'); await W(p, '!!document.getElementById("shMade")'); const t5 = await E(p, 'window.__dump("pv_slow")');
    check(/^✓ Done: pv_slow\/for_interpreters_5 In it/.test(await txt(p, '#shMade')) && keepIt.every((k) => ('for_interpreters_4/' + k) in t5) && sha(Buffer.from(t5['for_interpreters_4/images/own image.tif'], 'base64')) === sha(IMG), 'an image that someone put into such a folder stays: the next folder is made beside it');
    /* a copy that runs in another tab: its folder is left alone */
    const two = await E(p, async (d) => {
      await window.__put('pv_slow/for_interpreters_6/NOT_FINISHED.txt', d); const dir = await window.__dirAt('pv_slow/for_interpreters_6/images', true), h = await dir.getFileHandle('own image.tif', { create: true }), w = await h.createWritable(); await w.write(new Uint8Array(1000)); window.__other = { w, h };
      PV.state.seed = 100; const out = []; for await (const [n] of dir.entries()) out.push(n); return out.sort().join();
    }, b64('copying')); await step(p, 4); await step(p, 5); await W(p, '!!document.getElementById("shDir")'); await sleep(500); await p.click('#shDir'); await W(p, '!!document.getElementById("shMade")');
    const t6 = Object.keys(await E(p, 'window.__dump("pv_slow/for_interpreters_6")')).filter((k) => /own image/.test(k)).map((k) => k.split('/').pop()).sort().join(), sz6 = await E(p, async () => { await window.__other.w.close(); return (await window.__other.h.getFile()).size; });
    check(/^✓ Done: pv_slow\/for_interpreters_7 In it/.test(await txt(p, '#shMade')) && t6 === two && sz6 === 1000, 'a copy that still runs in another tab is not disturbed: ' + t6 + ', and the next number is taken');
    /* the setup changes while the image is copied: the folder is that of the click, and the panel says so; closing the page asks first */
    await E(p, () => { const l = (window.__leave = new Set()), on = window.addEventListener, off = window.removeEventListener; window.addEventListener = function (k, h, o) { if (k === 'beforeunload') l.add(h); return on.call(window, k, h, o); }; window.removeEventListener = function (k, h, o) { if (k === 'beforeunload') l.delete(h); return off.call(window, k, h, o); }; });
    const asks = () => E(p, () => { const e = new Event('beforeunload', { cancelable: true }); window.__leave.forEach((h) => h(e)); return e.defaultPrevented; }), again = async (seed) => { await E(p, (n) => { PV.state.seed = n; }, seed); await step(p, 4); await step(p, 5); };
    await again(101); await W(p, '!!document.getElementById("shDir")'); await sleep(500); await E(p, SLOW); await slow({ write: 150 }); const q0 = await asks(); await p.click('#shDir'); await W(p, 'window.__slow.n > 1'); const q1 = await asks();
    await E(p, () => { PV.tiffwrite.guard(true); PV.tiffwrite.guard(false); }); const q2 = await asks(); await again(102); await W(p, '!window.__bar()', 60000); await W(p, '!!document.getElementById("shMade")', 20000).catch(() => {}); const m8 = (await txt(p, '#shMade')) + ' ' + (await txt(p, '#shMadeWarn')), q3 = await asks();
    const f8 = await E(p, 'window.__dump("pv_slow/for_interpreters_8")'), text8 = (k) => Buffer.from(f8[k] || '', 'base64').toString();
    check(/^✓ Done: pv_slow\/for_interpreters_8 In it.* You changed the setup meanwhile: this folder holds the settings from before\. For the new ones, make the folder again\.$/.test(m8) && (await p.$eval('#shDir', (e) => e.className === 'btn')) && JSON.parse(text8('project/points_project.json') || '{}').seed === 101, 'the setup changed while the image was copied: "' + m8 + '"');
    check(!q0 && q1 && q2 && !q3, 'the copy makes the page ask before it closes, also when another copy ends meanwhile, and stops asking when it is done (the page asks for an unsaved setup by itself)');
    check(/and reads it piece by piece: a large image opens on any computer\./.test(text8('START_HERE.md')), 'START_HERE.md says that a large image opens on any computer');
    /* the page closed in the last moment: the folder is whole and only its note is still there */
    await again(101); await W(p, '!!document.getElementById("shDir")'); await sleep(500); await E(p, (d) => window.__put('pv_slow/for_interpreters_8/NOT_FINISHED.txt', d), b64('not finished')); await p.click('#shDir'); await W(p, '!!document.getElementById("shKeep")'); await p.click('#shKeep'); await W(p, '!!document.getElementById("shMade")');
    check(/^✓ Already there: pv_slow\/for_interpreters_8 In it: /.test(await txt(p, '#shMade')) && !(await tree()).some((k) => /^for_interpreters_8\/NOT_FINISHED/.test(k)), 'a whole folder that still held the note is found again, and the note goes');
    await shut(p);
  }

  /* ======================= 10. the clipboard, the format of a share, the memory of the interpreter ======================= */
  if (RUN(10)) {
    console.log('--- 10. the link as a short phrase, a project an older page does not know, what an image needs');
    const X = await person(); let p = await setup(X, { block: BLOCK, points: 'points.csv', csv: INT }); await share(p); await quiet(p);
    const link = await E(p, 'document.getElementById("shLink").value'); await p.click('#shCopy'); await sleep(200);
    const c1 = await E(p, '({ t: window.__clip, h: window.__clipHtml })'), look = (h) => E(p, (x) => { const d = new DOMParser().parseFromString(x, 'text/html'), a = d.querySelectorAll('a'); return { n: a.length, href: a[0].href, words: d.body.textContent }; }, h), h1 = await look(c1.h);
    check(c1.t === link && h1.n === 1 && h1.href === link && h1.words === 'Open the labelling project: 24 points on Sentinel-2A 2025-10-10 (4 bands)', 'Copy the link: as text the whole link, as HTML the phrase "' + h1.words + '" that is the same link');
    check(/Pasted in a mail or a document it is one short line that is a link\. Pasted as plain text it is the whole link\./.test(await txt(p, '#shHow')), 'and the panel says so: "' + (await txt(p, '#shHow')) + '"');
    /* a browser that refuses the two forms: the copy command takes both. The event is stopped here, before the clipboard of the computer */
    const c2 = await E(p, async () => { window.__noRich = true; const got = {}, real = document.execCommand; document.execCommand = (k) => { const e = new Event('copy', { bubbles: true, cancelable: true }); e.clipboardData = { setData: (t, v) => { got[t] = v; } }; document.activeElement.dispatchEvent(e); return k === 'copy' && e.defaultPrevented; }; document.getElementById('shCopy').click(); await new Promise((r) => setTimeout(r, 300)); document.execCommand = real; window.__noRich = false; return got; });
    check(c2['text/plain'] === link && (await look(c2['text/html'] || '<a>')).href === link && /Copied/.test(await txt(p, '#shCopy')), 'a browser that refuses this way: the copy command gives the same two forms');
    check((await E(p, (l) => PV.share.read(l), link)).v === 1 && link.includes('#share=1.'), 'an image of one tile is still sent in the format that 0.6.0 reads');
    check(/^The page of each interpreter loads the image into memory \(2 MB\)\. That works on any computer\.$/.test(await txt(p, '#shMem')), 'what the interpreter needs: "' + (await txt(p, '#shMem')) + '"');
    const big = await E(p, () => { const R = PV.state.R, b = R.bytes, out = []; for (const n of [160e6, 161e6, 401e6]) { R.bytes = n; PV.share._U.state && document.getElementById('pshare').click(); document.getElementById('pshare').click(); out.push(n); } R.bytes = 500e6; return out; }); await share(p); const mem = await txt(p, '#shMem'); await shot(p, '10_memory_1366');
    check(big.length === 3 && /^The page of each interpreter loads the image into memory \(665 MB\)\. That needs a computer with 16 GB of memory or more\. For any other computer, press "Save a copy as GeoTIFF" in step 1 and send the copy too: it opens on any computer, whatever its size: the page reads it piece by piece\.$/.test(mem), 'a large one: "' + mem + '"');
    await shut(p);

    /* an image of two tiles: the second fills what the first does not have */
    const tile = (k, other) => Object.assign({ item: 'S2A_T35SM' + 'DE'[k - 1] + '_20251010T090719_L2A', datetime: BLOCK.datetime, platform: 'Sentinel-2A', cloud_cover: 5, crs: 'EPSG:32635', hrefs: BANDS.map(([, a]) => MHOST + 'M' + k + '/' + a + '.tif') }, other ? { other_date: true } : {});
    const MOS = Object.assign({}, JSON.parse(JSON.stringify(BLOCK)), { mosaic: { rule: 'pv-mosaic-1', decided_by: 'Blue', tiles: [tile(1), tile(2, true)] } }); MOS.bands.forEach((b, i) => { b.href = MOS.mosaic.tiles[0].hrefs[i]; });
    p = await setup(X, { block: MOS, points: 'points.csv', csv: INT }); await share(p); const l2 = await E(p, 'document.getElementById("shLink").value'), o2 = unpack(l2), fp = await E(p, 'PV.state.R.contentSha');
    check(l2.includes('#share=2.') && o2.v === 2 && o2.project.raster.source.mosaic.tiles.length === 2, 'an image of two tiles is sent in format 2');
    await E(p, () => { PV.state.mags = [128, 1, 0.25]; }); await step(p, 4); await step(p, 5); await sleep(900); const o3 = await E(p, async () => { const o = await PV.share.read(document.getElementById('shLink').value); await PV.share.check(o); return { v: o.v, m: o.project.mags }; });
    check(o3.v === 2 && o3.m[0] === 128 && (await E(p, () => PV.share.formatOf({ mags: [128, 1], raster: {} }) === 2 && PV.share.formatOf({ mags: [1], raster: { colours: 'rgb' } }) === 2 && PV.share.formatOf({ mags: [44, 1], raster: {} }) === 2 && PV.share.formatOf({ mags: [64, 32, 1], raster: {} }) === 1)), 'a zoom level of ×128 is accepted, and asks for format 2 too, as a JPEG image with its colours turned does');
    const copyOpen = await E(p, async () => { const R = PV.state.R, b = R.bytes; delete R.bytes; R.virtual = false; const el = document.getElementById('pshare'); el.click(); el.click(); await new Promise((r) => setTimeout(r, 900)); const t = document.getElementById('shMem').textContent; R.bytes = b; R.virtual = true; return t; });
    check(/^The page of each interpreter loads the image into memory \(\d+ MB\)\. That works on any computer\.$/.test(copyOpen), 'a coordinator who has a GeoTIFF copy open still sends a link to the catalogue: "' + copyOpen + '"'); await shut(p);
    p = await open(await person(), l2.split('#')[1]); await joined(p); check((await E(p, 'PV.state.R.contentSha')) === fp, 'this version opens it: the same pixels'); await setId(p, 'interp-21'); await p.click('#jStart'); await W(p, LABELLING); await shut(p);
    /* the public 0.6.0, from git */
    const BASE = process.env.PV_SHARE_BASE || '47bd3aa', OLD = ROOT + '/tests/_shots/share_v060'; let old = true;
    try { fs.rmSync(OLD, { recursive: true, force: true }); fs.mkdirSync(OLD, { recursive: true }); const tar = OLD + '/code.tar', { execFileSync } = require('child_process'); execFileSync('git', ['-C', ROOT, 'archive', '-o', tar, BASE, 'index.html', 'js', 'css', 'vendor', 'assets']); const b = fs.readFileSync(tar);
      for (let at = 0; at + 512 <= b.length && b[at];) { const str = (a, n) => b.toString('utf8', at + a, at + a + n).replace(/\0.*$/s, ''), name = (str(345, 155) ? str(345, 155) + '/' : '') + str(0, 100), size = parseInt(str(124, 12), 8) || 0, type = String.fromCharCode(b[at + 156]); if (type === '5') fs.mkdirSync(OLD + '/' + name, { recursive: true }); else if (type === '0') { fs.mkdirSync(path.dirname(OLD + '/' + name), { recursive: true }); fs.writeFileSync(OLD + '/' + name, b.subarray(at + 512, at + 512 + size)); } at += 512 + Math.ceil(size / 512) * 512; }
    } catch (e) { old = false; console.log('       skipped, the code of ' + BASE + ' is not in this copy of the repository: ' + e.message.split('\n')[0]); }
    if (old) {
      p = await open(await person(), l2.split('#')[1], { root: OLD }); await W(p, '!!document.querySelector("#shareCard .note") || !!document.getElementById("jMsg")'); const v = await E(p, 'PV.VERSION'), m = await txt(p, '#shareCard');
      check(v === '0.6.0' && /This project was shared by a newer version of the app\. Reload this page to get the newest version, then open it again\./.test(m), 'the page of 0.6.0 says of the image of two tiles: "' + m.slice(35, 160) + '…"'); await shut(p);
      const as1 = JSON.parse(JSON.stringify(o2)); as1.v = 1; p = await open(await person(), pack(as1), { root: OLD }); await W(p, '!!document.getElementById("jMsg")'); console.log('       in format 1 it would have said: "' + (await txt(p, '#jMsg')) + '"'); await shut(p);
      p = await open(await person(), '', { root: OLD }); await input(p, '#projFile', 'two_tiles_share.json', JSON.stringify(o2)); await W(p, '!!document.querySelector("#shareCard .note")'); check(/newer version of the app \(0\.9\.0\)/.test(await txt(p, '#shareCard')), 'and of the small file: "' + (await txt(p, '#shareCard')).slice(35, 130) + '…"'); await shut(p);
      /* a link of 0.6.0 opens here: its project is made by the old page itself */
      const pr6 = Object.assign(unpack(link), { version: '0.6.0' }); pr6.project.version = '0.6.0'; p = await open(await person(), pack(pr6)); await joined(p); check(true, 'a link of 0.6.0 opens here as before'); await shut(p);
      p = await open(await person(), HASH, { root: OLD }); await joined(p); check((await E(p, 'PV.VERSION')) === '0.6.0', 'and a link of today with an image of one tile opens in 0.6.0'); await shut(p);
    }
    /* the screen of the interpreter stands in the middle of the window */
    p = await open(await person(), HASH); await joined(p); const mid = [];
    for (const w of [1366, 1880, 2560]) { await p.setViewport({ width: w, height: 900 }); await sleep(200); mid.push(await E(p, () => { const r = document.getElementById('joinBody').getBoundingClientRect(); return [Math.round(r.left), Math.round(document.documentElement.clientWidth - r.right)]; })); }
    check(mid.every(([a, b]) => a > 0 && Math.abs(a - b) <= 1), 'the join screen has the same margin on the left and on the right at 1366, 1880 and 2560 px: ' + mid.map((q) => q.join(' and ')).join('; ')); await shut(p);
  }

  /* ======================= 7. the key file ======================= */
  /* ======================= 11. a public GitHub repository ======================= */
  if (RUN(11)) {
    console.log('--- 11. from a public GitHub repository');
    const SITE = 'https://nickkoro21.github.io/point-verification/', AT = 'test-lab/forest.points/HEAD/area1/', LINKG = SITE + '#github=test-lab/forest.points/area1', body = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o));
    const X = await person(); let p = await setup(X, { image: 'own image.tif', data: IMG, points: 'points.csv', csv: INT });
    const names = await E(p, () => ['a/b', 'https://github.com/a/b', 'github.com/a/b.git', 'https://github.com/a/b/tree/main/x/y', 'a/b/x', 'a', '', 'a/..', 'a/b/../c', '-a/b', 'a/b c', 'a/b/<x>', 'a/b%2F..%2Fc', 'https://evil.example/a/b/c/d/e/f/g/h'].map((t) => { const q = PV.repo.parse(t); return q ? q.id : null; }));
    check(JSON.stringify(names) === JSON.stringify(['a/b', 'a/b', 'a/b', 'a/b/x/y', 'a/b/x', null, null, null, null, null, null, null, null, null]), 'a repository is read from its name or its address, and nothing else is taken for one: ' + JSON.stringify(names));
    await E(p, async () => { window.__pickName = 'pv_git'; await PV.workfolder.choose('coord'); }); await W(p, 'PV.workfolder.state() === "on"');
    await share(p);
    check((await txt(p, '#shGit')) === 'Or share it from a public GitHub repository, with a short link' && !(await p.$('#shRepo')), 'the panel offers it in one quiet line');
    const n11 = (await browser.pages()).length - 1; await p.click('#shGit'); const g0 = await txt(p, '.sh-git');
    check(/Everybody on the internet can see a public repository: the image, the classes and the place of every point\. Use it only for an image that you may publish, and a repository that does not hold the classified map, the sample or the sampling record: they name the map class of the points\./.test(g0), 'before anything is made it says that everybody can see it, and what must not be there');
    const steps11 = () => p.$$eval('#shGitSteps li', (l) => l.map((e) => ({ done: e.classList.contains('done'), n: e.querySelector('.sh-n').textContent, t: e.querySelector('b').textContent }))), href = (id) => p.$eval(id, (e) => [e.getAttribute('href'), e.target, e.rel].join(' '));
    check(JSON.stringify((await steps11()).map((q) => q.n + ' ' + q.t + ' ' + q.done)) === JSON.stringify(['1 Make the repository false', '2 Make the folder and upload it false', '3 Check the repository false']) && (await p.$eval('#shGitCheck', (e) => e.disabled)) && !(await p.$('#shLink2')) && /The link to send appears here when the project is found in the repository\./.test(g0), 'three steps, none done, and no link yet'); await shot(p, '11_steps_1366');
    await p.click('#shGitNew'); check((await browser.pages()).length === 1 + n11 && /Type the repository first/.test(await txt(p, '.sh-git .note.fail')) && (await E(p, 'document.activeElement.id')) === 'shRepo', 'the first button without a name: it says what is missing, and opens nothing');
    await p.focus('#shGitNew'); await p.keyboard.press('Enter'); check((await browser.pages()).length === 1 + n11 && (await E(p, 'document.activeElement.id')) === 'shRepo', 'the same with the Enter key');
    await p.type('#shRepo', 'forest'); await p.click('#shGitMake'); await W(p, '!!document.querySelector(".sh-git .note.fail")');
    check(/^Type the repository as GitHub shows it: your-name\/repository\./.test(await txt(p, '.sh-git .note.fail')) && !Object.keys(await E(p, 'window.__dump("pv_git")')).some((k) => /for_github/.test(k)), 'a name that is no repository: it says how to type it, and no folder is made');
    await p.$eval('#shRepo', (e) => { e.value = ''; }); await p.type('#shRepo', 'https://github.com/test-lab/forest.points/tree/main/area1');
    check((await href('#shGitNew')) === 'https://github.com/new?owner=test-lab&name=forest.points&visibility=public _blank noopener' && (await E(p, 'document.activeElement.id')) === 'shRepo' && !net.log.some((u) => /api\.github|raw\.github/.test(u)), 'the first button opens the page that makes this repository, in a new tab; while the name is typed nothing is asked of GitHub');
    /* pressed, and back in this tab. The test itself does not open the page of GitHub */
    await E(p, () => document.addEventListener('click', (e) => { if (e.target.id === 'shGitNew') { window.__opened = !e.defaultPrevented; e.preventDefault(); } })); await p.click('#shGitNew'); check(await E(p, 'window.__opened === true'), 'pressed, the browser would open it'); await E(p, () => window.dispatchEvent(new Event('focus')));
    await W(p, '!!document.getElementById("shGitThere")'); check((await txt(p, '#shGitThere')) === 'GitHub shows no public repository test-lab/forest.points yet.' && !(await steps11())[0].done, 'back without it: "' + (await txt(p, '#shGitThere')) + '"');
    net.api['test-lab/forest.points'] = 200; await sleep(2100); await E(p, () => window.dispatchEvent(new Event('focus'))); await W(p, '!!document.querySelector("#shGitSteps li.done")');
    check((await txt(p, '#shGitSteps li')) === '✓ Make the repository test-lab/forest.points is on GitHub, and public.', 'back again when it was made: the first step has its check mark'); await p.click('#shGitMake'); await W(p, '!!document.getElementById("shGitMade")');
    const T11 = await E(p, 'window.__dump("pv_git/for_github")'), D = {}; check(Object.keys(T11).every((k) => k.startsWith('area1/')), 'the folder "area1" of the address is in it, ready to be dropped: nothing has to be renamed'); for (const k of Object.keys(T11)) if (k !== 'area1/') D[k.slice(6)] = T11[k];
    const J11 = JSON.parse(dec('project_share.json', D)), md = dec('README.md', D);
    check(Object.keys(D).sort().join() === 'README.md,images/,images/own image.tif,project_share.json' && sha(Buffer.from(D['images/own image.tif'], 'base64')) === sha(IMG), 'the folder holds the project, a README and the image byte for byte: ' + Object.keys(D).sort().join(' '));
    check(J11.kind === 'point-verification-share' && J11.points.text === INT && J11.project.raster.file.sha256 === sha(IMG) && J11.image.github === 'test-lab/forest.points/area1' && !('made_by' in J11.project), 'the project file has the points for interpreters and the checksum of the image');
    check(md.includes('**[Open the labelling project](' + LINKG + ')**') && /pseudonym, not a name/.test(md) && /Do not add the classified map, the sample or the sampling record/.test(md) && /under which licence/.test(md) && !DASH.test(md), 'README.md has the link, what to do, and what the coordinator must not add');
    check(!leaks(JSON.stringify(J11)).length && !/stratum|90417|sk-ant-/i.test(md), 'blind: no stratum code or name and no key in the files that become public');
    check(/^✓ Done: pv_git\/for_github In it: the image own image\.tif \(1 MB\), the project and a README\. Made in /.test(await txt(p, '#shGitMade')) && (await p.$eval('#shGitMake', (e) => e.className + ' ' + e.textContent)) === 'lnk Make the folder again', 'the folder is ready, in green: "' + (await txt(p, '#shGitMade')) + '"');
    const up = await txt(p, '#shGitUpText'); check(up === 'Open the upload page and the folder "for_github" side by side. Drag the folder "area1", which is inside it, onto the page. Then press "Commit changes". Drag, do not use "choose your files": it leaves out the folder "area1".' && (await href('#shGitUp')) === 'https://github.com/test-lab/forest.points/upload _blank noopener', 'what to do on GitHub: "' + up + '"');
    check(!(await p.$('#shLink2')) && !(await txt(p, '#sharePanel')).includes(LINKG), 'the link is not there before the repository was checked'); await shot(p, '11_made_1366');
    const seenG = async () => { await p.click('#shGitCheck'); await W(p, '!!document.getElementById("shGitSeen")'); return txt(p, '#shGitSeen'); };
    let t = await seenG(); check(/^Nothing is there yet: project_share\.json was not found/.test(t) && /up to 5 minutes/.test(t), 'before the upload the check says so: "' + t.slice(0, 90) + '…"');
    net.gh[AT + 'project_share.json'] = body(dec('project_share.json', D)); t = await seenG(); check(/^The image own image\.tif is not in the folder "images"/.test(t), 'the image forgotten: "' + t.slice(0, 80) + '…"');
    net.gh[AT + 'images/own image.tif'] = body('version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 1\n'); t = await seenG(); check(/Git LFS/.test(t), 'an image kept with Git LFS is named');
    net.gh[AT + 'images/own image.tif'] = IMG; t = await seenG(); check(t === '✓ The repository is ready: the project and the image are there. You can send the link.', 'after the upload: "' + t + '"');
    check((await steps11()).every((q) => q.done && q.n === '✓') && !(await p.$('#shGitUp')), 'all three steps have their check mark');
    check((await p.$eval('#shLink2', (e) => e.value)) === LINKG && LINKG.length < 110, 'the link is short (' + LINKG.length + ' characters): ' + LINKG);
    await p.click('#shGitCopy'); await sleep(200); check((await E(p, 'window.__clip')) === LINKG && /<a href="[^"]*#github=test-lab\/forest\.points\/area1">/.test(await E(p, 'window.__clipHtml')), 'Copy the link copies it, as text and as a phrase that is a link');
    await shot(p, '11_ready_1366');
    { const o = JSON.parse(JSON.stringify(J11)); o.project.seed = 1; net.gh[AT + 'project_share.json'] = body(o); t = await seenG(); check(/^The repository holds another version of the project\./.test(t), 'an older project in the repository is seen'); check(!(await p.$('#shLink2')), 'and the link goes again'); net.gh[AT + 'project_share.json'] = body(dec('project_share.json', D)); }
    const f11 = () => E(p, 'window.__dump("pv_git")'), was11 = JSON.stringify(await f11());
    await p.click('#shGitMake'); await W(p, '!!document.getElementById("shGitAsk")'); const g3 = await txt(p, '#shGitAsk'); await shot(p, '11_ask_1366');
    check(/^It is there already\. Make it again\? The folder pv_git\/for_github holds this same project, made on .*\. Making it again writes the project, README\.md and the image over the same files\. Anything else in the folder stays\. Keep it Make it again$/.test(g3) && JSON.stringify(await f11()) === was11, 'the same project again: "' + g3 + '"');
    await p.click('#shGitKeep'); await W(p, '/^✓ Already there: /.test((document.getElementById("shGitMade") || {}).innerText || "")'); check(JSON.stringify(await f11()) === was11, 'Keep it: nothing is written, and the steps go on');
    await E(p, async (d) => { await window.__put('pv_git/for_github/area1/images/own image.tif', d); }, IMG.subarray(0, IMG.length).map((v, i) => (i > 9000 ? 7 : v)).toString('base64')); await p.click('#shGitMake'); await W(p, '!!document.getElementById("shGitRedo")'); await p.click('#shGitRedo'); await W(p, '/^✓ Done: /.test((document.getElementById("shGitMade") || {}).innerText || "")');
    const n3 = await f11(); check(Object.keys(n3).join() === Object.keys(JSON.parse(was11)).join() && n3['for_github/area1/images/own image.tif'] === T11['area1/images/own image.tif'], 'Make it again: the files are written over, the image is whole, and no second folder');
    await p.$eval('#shRepo', (e) => { e.value = ''; }); await p.type('#shRepo', 'test-lab/other'); await E(p, () => { window.__wn = PV.workfolder.writeNew; PV.workfolder.writeNew = async () => { throw new DOMException('full', 'QuotaExceededError'); }; }); await p.click('#shGitMake'); await W(p, '!!document.querySelector(".sh-git .note.fail")');
    check(/You changed the repository\. Make the folder again/.test(await txt(p, '#shGitOld')) && /not enough room/.test(await txt(p, '.sh-git .note.fail')) && !Object.keys(await E(p, 'window.__dump("pv_git")')).some((k) => /for_github_2/.test(k)), 'a disk that is full: it says so, and no half folder stays'); await E(p, () => { PV.workfolder.writeNew = window.__wn; });
    await p.click('#shGitMake'); await W(p, '!!document.getElementById("shGitMade")'); await E(p, () => { PV.share._U.state.image.size = 40e6; }); await p.click('#shGit'); await p.click('#shGit');
    check(/^The image has 40 MB, and the upload page takes files up to 25 MB\. Use GitHub Desktop or git: /.test(await txt(p, '#shGitUpText')) && (await p.$eval('#shGitUp', (e) => e.textContent)) === 'Open the repository' && (await href('#shGitUp')) === 'https://github.com/test-lab/other _blank noopener', 'an image the upload page does not take: "' + (await txt(p, '#shGitUpText')).slice(0, 120) + '…"');
    /* another work folder: the page starts clean, and so does Share; back in the first folder the setup goes on, and nothing is taken for made */
    await E(p, async () => { window.__pickName = 'pv_git_b'; await PV.workfolder.choose('coord'); }); await W(p, 'PV.workfolder.name() === "pv_git_b" && document.getElementById("s-start").classList.contains("on")');
    const was2 = await E(p, () => { const U = PV.share._U; return [U.open, U.made, U.ask, U.git.made, U.git.text, JSON.stringify(U.git.there)]; }); check(JSON.stringify(was2) === JSON.stringify([false, null, null, null, '', '{}']), 'another work folder: the panel of Share starts clean: ' + JSON.stringify(was2));
    await E(p, async () => { window.__pickName = 'pv_git'; await PV.workfolder.choose('coord'); }); await W(p, 'PV.workfolder.name() === "pv_git" && !!document.querySelector("#setupCard [data-setup-go]")'); await p.click('#setupCard [data-setup-go]');
    await W(p, 'document.getElementById("s-setup").classList.contains("on")'); await sleep(500);
    if (await E(p, () => !PV.state.R)) { await input(p, '#rfile', 'own image.tif', IMG); await W(p, '!!PV.state.R'); await sleep(300); }
    if (await E(p, () => !PV.state.P)) { await E(p, () => { PV.state.step = 2; PV.go('setup'); }); await input(p, '#pfile', 'points.csv', INT); await W(p, '!!PV.state.P'); await sleep(300); }
    await share(p); check(!(await p.$('#shMade')) && (await txt(p, '#shDir')) === 'Make the folder', 'back in the first folder: the setup goes on, and no folder is said to be made in this visit');
    await p.click('#shGit'); await p.type('#shRepo', 'test-lab/again'); await sleep(200); check((await steps11()).length === 3 && (await href('#shGitNew')).includes('name=again'), 'and the three steps for GitHub work there again');
    await E(p, () => { PV.share._U.state.image.size = 4.63e9; }); await p.click('#shGit'); await p.click('#shGit');
    check(/^GitHub takes files up to 100 MB, and this image has 4\.63 GB\./.test(await txt(p, '#shGitBig')) && !(await p.$('#shRepo')), 'an image that is too large for GitHub: "' + (await txt(p, '#shGitBig')) + '"');
    await shut(p);

    /* the interpreter */
    const Y = await person(); net.log.length = 0; p = await open(Y, 'github=test-lab/forest.points/area1'); await joined(p);
    check(/The image is ready and is the one of the project\./.test(await txt(p, '#joinBody')) && /^#github=test-lab\/forest\.points\/area1$/.test(await E(p, 'location.hash')), 'the short link opens the same screen; the image was loaded and its checksum is that of the project');
    const asked11 = net.log.filter((u) => !/arcgisonline/.test(u)); check(asked11.length === 2 && asked11.every((u) => u.startsWith('GET https://raw.githubusercontent.com/test-lab/forest.points/HEAD/area1/')), 'two files are read and nothing else: ' + asked11.map((u) => u.split('/').pop()).join(', '));
    await shot(p, '11_join_1366');
    await setId(p, 'interp-11'); await p.click('#jStart'); await W(p, LABELLING); await label(p, '1'); await label(p, '2');
    check(net.log.filter((u) => /raw\.github/.test(u)).length === 2, 'labelling asks GitHub nothing more');
    await p.reload({ timeout: 120000 }); await sleep(500); await p.click('#resume [data-resume]'); await joined(p);
    check((await txt(p, '#jStart')) === 'Continue labelling' && /^2 of 24 labels of interp-11/.test(await txt(p, '#jHint')), 'after a reload the start page offers it, and Continue loads the image from the repository again');
    await p.click('#jStart'); await W(p, LABELLING); check((await txt(p, '#lpos')) === 'Point 3 of 24', 'labelling goes on at point 3'); await shut(p);

    /* what can be wrong */
    const bad11 = async (hash) => { const q = await open(await person(), hash); await W(q, '!!document.querySelector("#shareCard .note.fail") || !!document.getElementById("jMsg")'); const x = [(await txt(q, '#shareCard .note.fail')) || (await txt(q, '#jMsg')), await q.$$eval('#jMsg .btn', (l) => l.map((b) => b.textContent))]; return [q, ...x]; };
    let r1 = await bad11('github=test-lab/nothing'); check(/There is no labelling project at github\.com\/test-lab\/nothing\. The repository may be private/.test(r1[1]) && /Your own work in this browser is as it was/.test(r1[1]), 'no such repository: "' + r1[1].slice(0, 120) + '…"'); await shut(r1[0]);
    r1 = await bad11('github=../../x'); check(/This link names no GitHub repository/.test(r1[1]), 'a link that names none'); await shut(r1[0]);
    { const o = JSON.parse(JSON.stringify(J11)); o.points.text = o.points.text.replace('point_id,x,y,crs', 'point_id,x,y,stratum'); o.project.points.sha256 = sha(o.points.text); net.gh['test-lab/leaky/HEAD/project_share.json'] = body(o); r1 = await bad11('github=test-lab/leaky'); check(/hold more than an interpreter may see \(stratum\)/.test(r1[1]), 'a repository whose points name the map class is not opened'); await shut(r1[0]); }
    { const o = JSON.parse(JSON.stringify(J11)); o.image.name = '../../x.tif'; net.gh['test-lab/odd/HEAD/project_share.json'] = body(o); r1 = await bad11('github=test-lab/odd'); check(/names no image that can be read/.test(r1[1]), 'an image name that leads elsewhere is refused'); await shut(r1[0]); }
    net.gh[AT + 'images/own image.tif'] = own(1); r1 = await bad11('github=test-lab/forest.points/area1'); check(/The image in the repository is not the one of the project\. After an upload GitHub may give the old image for up to 5 minutes more/.test(r1[1]) && JSON.stringify(r1[2]) === '["Try again","Choose the image"]', 'an image with the same size and other pixels is refused, with "Try again": "' + r1[1].slice(0, 90) + '…"'); await shut(r1[0]);
    net.gh[AT + 'images/own image.tif'] = IMG;
    /* leaving, going back, and answers that come late */
    const V = await person(); p = await open(V, 'github=test-lab/forest.points/area1'); await joined(p); await setId(p, 'interp-12'); await p.click('#jStart'); await W(p, LABELLING); const n12 = net.log.filter((u) => /raw\.github/.test(u)).length;
    await p.goBack(); await joined(p); await sleep(700);
    check((await p.$eval('#jId', (e) => e.value)) === 'interp-12' && net.log.filter((u) => /raw\.github/.test(u)).length === n12, 'Back from labelling shows the same screen with the id, and GitHub is not asked again');
    await p.click('#jStart'); await W(p, LABELLING); await sleep(500); check(await E(p, '!!document.querySelector("#s-label.on")'), 'and labelling goes on'); await p.goBack(); await joined(p); await p.goBack(); await sleep(400);
    check(await E(p, '!!document.querySelector("#s-start.on") && !location.hash'), 'Back once more is the plain start page'); await shut(p);
    net.ghDelay = 2500; p = await open(await person(), 'github=test-lab/forest.points/area1'); check(/^Reading the project from github\.com\/test-lab\/forest\.points\/area1/.test(await txt(p, '#shareCard')) && /#github=/.test(await E(p, 'location.href')), 'while GitHub answers the start page says so, and the link stays in the address'); 
    await E(p, (h) => { location.hash = '#' + h; }, HASH); net.ghDelay = 2500; await joined(p); await sleep(3200);
    check(/on Sentinel-2A/.test(await txt(p, '#joinBody')), 'another shared project opened meanwhile stays: the late answer of GitHub is dropped'); await shut(p);
    net.ghDelay = 0; net.ghImage = 2500; p = await open(await person(), 'github=test-lab/forest.points/area1'); await W(p, 'document.querySelector("#s-join.on") && /Loading the image from GitHub/.test(document.getElementById("joinBody").innerText)'); await p.click('#brand'); await sleep(200); await p.click('#pathCoord'); await sleep(200);
    await input(p, '#rfile', 'else.tif', ELSE); await W(p, '!!PV.state.R'); await sleep(3500); const mine = await E(p, () => ({ n: PV.state.R.name, role: PV.state.role, pr: !!PV.state.project, scr: document.querySelector('.screen.on').id }));
    check(mine.n === 'else.tif' && mine.role === 'coord' && !mine.pr && mine.scr === 's-setup', 'the screen was left while the image was loading: the own work started meanwhile keeps its own image (' + mine.n + ')'); await shut(p); net.ghImage = 0;
    { const f = net.gh[AT + 'project_share.json']; delete net.gh[AT + 'project_share.json']; const q = await person(); r1 = [await open(q, 'github=test-lab/forest.points/area1')]; await W(r1[0], '!!document.getElementById("shRetry")'); check(/#github=test-lab/.test(await E(r1[0], 'location.href')), 'not there yet: "Try again" stands beside it, and a reload keeps the link');
      net.gh[AT + 'project_share.json'] = f; await r1[0].click('#shRetry'); await joined(r1[0]); check(true, 'Try again opens the project once it is there'); await shut(r1[0]); }
    delete net.gh[AT + 'images/own image.tif']; r1 = await bad11('github=test-lab/forest.points/area1'); check(/The image own image\.tif is not in the folder "images"/.test(r1[1]) && JSON.stringify(r1[2]) === '["Try again","Choose the image"]', 'the image is missing: it says so, with "Try again" and "Choose the image"');
    net.gh[AT + 'images/own image.tif'] = IMG; await r1[0].click('#jAgain'); await joined(r1[0]); check(true, 'Try again opens it once the image is there'); await shut(r1[0]);

    /* a satellite image: only the project lies in the repository */
    p = await setup(await person(), { block: BLOCK, points: 'testmap_sample_interpreters.csv', csv: INT }); await share(p); check((await txt(p, '#shGit')) === 'Or share a shorter link, from a public GitHub repository', 'with a satellite image it is offered as a shorter link');
    await E(p, () => { window.__pickName = 'pv_git2'; }); await p.click('#shGit'); await p.type('#shRepo', 'test-lab/sat'); await p.keyboard.press('Enter'); await W(p, '!!document.getElementById("shGitMade")');
    const D2 = await E(p, 'window.__dump("pv_git2/for_github")'); check(Object.keys(D2).sort().join() === 'README.md,project_share.json' && !/own image/.test(dec('README.md', D2)), 'the folder holds the project and the README only'); await shut(p);
    net.gh['test-lab/sat/HEAD/project_share.json'] = body(dec('project_share.json', D2)); p = await open(await person(), 'github=test-lab/sat'); await joined(p); check(/The image is ready and is the one of the project/.test(await txt(p, '#joinBody')), 'and the interpreter\'s page reads the image from its catalogue'); await shut(p);
  }

  if (RUN(7)) {
    console.log('--- 7. the key of the interpreter');
    const X = await person(), p = await open(X, HASH); await joined(p);
    check(!(await p.$eval('#jAi', (d) => d.open)), 'the AI assistant is one closed line'); await p.click('#jAi summary'); await sleep(200);
    const t = await txt(p, '#jAi'); check(/Use a separate key with a spending limit\./.test(t) && /gone when you close it/.test(t), 'one line recommends a separate key: "' + t.slice(0, 210) + '"'); await shot(p, '7_key_1366');
    await input(p, '#jKey', 'nokey.env', 'OTHER=1\n'); await W(p, '/No line/.test(document.getElementById("jKeyMsg").textContent)'); check(true, 'a file without a key says so');
    await input(p, '#jKey', 'test.env', '# mine\nANTHROPIC_API_KEY=' + KEY + '\nOTHER=1\n'); await W(p, 'PV.ai.connected()'); await sleep(300);
    check((await txt(p, '#jKeyOk')) === 'Connected. Open it with the AI button at the top.' && net.auth.length === 1 && net.auth[0] === 'Bearer ' + KEY, 'the key is checked with Anthropic only (answered by the test), and the page says Connected');
    await setId(p, 'interp-15'); await p.click('#jStart'); await W(p, LABELLING); await label(p, '1'); await p.click('[data-go="done"]'); await sleep(200); await p.click('#dlall'); await waitDl('testmap_sample_interpreters_interp-15_record.json');
    const k = await E(p, 'window.__kept()'), all = JSON.stringify(k);
    check(k.ls.length > 100 && k.db.length > 0 && !all.includes('sk-ant') && !all.includes('NotARealKey'), 'the key is in no storage of the page (local, session, IndexedDB, cookies) and not in the address (' + all.length + ' characters searched)');
    const files = []; (function walk(d) { for (const n of fs.readdirSync(d)) { const f = d + '/' + n; if (fs.statSync(f).isDirectory()) walk(f); else if (n !== 'test.env' && !/\.(png|tif)$/.test(n)) files.push(f); } })(DIR);
    const T = [WITH, WITHOUT].map((x) => Object.keys(x).filter((n) => !/\.tif$/.test(n)).map((n) => dec(n, x)).join('\n')).join('\n');
    check(files.length > 3 && ![...files.map((f) => fs.readFileSync(f, 'utf8')), ...logs, ...net.log, LINK, JSON.stringify(unpack(LINK)), T].some((s) => s.includes('NotARealKey') || s.includes('sk-ant')),
      'nor in a saved file (' + files.length + ' searched), a link, a folder, a message of the console or an address that was asked for');
    await p.reload({ timeout: 120000 }); await sleep(400); check(!(await E(p, 'PV.ai.hasKey()')), 'after a reload it is gone'); await shut(p);
    /* a key typed into a class description by mistake is not shared */
    await A.bringToFront(); await E(A, (key) => { PV.state.classes[0].guide = 'key ' + key; }, KEY); await step(A, 4); await step(A, 5); await W(A, '/looks like an API key/.test((document.getElementById("sharePanel") || {}).innerText || "")');
    check(!(await A.$('#shLink')), 'a key that stands in a text of the project stops the sharing: "' + (await txt(A, '#sharePanel')).slice(21) + '"');
    await E(A, () => { delete PV.state.classes[0].guide; });
  }

  /* ======================= 8. the interface ======================= */
  if (RUN(8)) {
    console.log('--- 8. the interface');
    for (const [w, h] of [[1366, 768], [1920, 1080]]) {
      const X = await person(), p = await open(X, HASH); await p.setViewport({ width: w, height: h }); await joined(p); await setId(p, 'interp-16'); await sleep(200);
      const au = await E(p, AUDIT), v = await E(p, () => ({ b: document.getElementById('jStart').getBoundingClientRect().bottom, h: innerHeight, words: document.getElementById('joinBody').innerText.split(/\s+/).length, aa: document.activeElement.id }));
      check(au.pri.length === 1 && au.pri[0] === 'Start labelling' && au.wide <= 0 && !au.dash && v.b < v.h && v.aa === 'jId', w + ' x ' + h + ': one blue button, in view without scrolling, no sideways scroll, no long dash (' + v.words + ' words)');
      await shot(p, '8_join_' + w); await p.keyboard.press('Enter'); await W(p, LABELLING); check(true, 'Enter in the id field starts');
      await E(p, () => PV.go('start')); await sleep(300); const a2 = await E(p, AUDIT); check(a2.pri.length <= 1 && a2.wide <= 0 && !a2.dash, w + ' x ' + h + ': the start page keeps its rules'); await shot(p, '8_start_' + w);
      await E(p, () => document.getElementById('shareFolder').scrollIntoView({ block: 'center' })); await sleep(200); await shot(p, '8_card_' + w); await shut(p);
    }
  }

  if (A) await shut(A);
  check(!errs.length, 'no error in the pages' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  await browser.close();
  check(userDl() === before, 'nothing of the test is in the downloads folder of the user');
  console.log(failures ? failures + ' FAILED, ' + oks + ' ok' : 'ALL PASSED: ' + oks + ' ok');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(' FAIL  ' + ((e && e.stack) || e)); process.exit(2); });
