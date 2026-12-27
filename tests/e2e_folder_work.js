// Point Verification: the work of each work folder (js/workfolder.js, js/session.js). AGPL-3.0-or-later
// Usage: node tests/e2e_folder_work.js            all parts (needs puppeteer-core and Edge or Chrome)
//        PV_FW_PARTS=1,3 node tests/e2e_folder_work.js    only some of the parts 1 to 8, while working on one
// No network is used: every request that is not a local file is refused.
//   1  index.html: another folder is chosen: the setup starts clean (image, points, classes, seed), the one that was open is
//      kept with its folder and said; that folder again, or "Continue setup" in the other one, brings all of it back;
//      reload, the same folder again, two folders with the same name, work of no folder, classes only
//   2  labelling: a class that is not saved is asked about first; the labels stay with their folder
//   3  sample.html: the same with a sample, its points come back with the same seed; a polygon that is not closed is asked about
//   4  compare.html: the same with a comparison, also from "Resolve disagreements"
//   5  a folder does not change while a file is still being read; two tabs with two folders; a folder that waits to be connected
//   6  another image in a setup with classes and points: the page says so, "Keep them" and "Start clean"
//   7  the panel stands out while it waits for the folder
//   8  the second click of a double click and the arrow keys change nothing in the steps of sample.html and index.html
// The folder window and the question of a new visit are played by the test, as in tests/e2e_workfolder.js (see its header).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/folder_work', DL = DIR + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PARTS = process.env.PV_FW_PARTS ? process.env.PV_FW_PARTS.split(',') : null, RUN = (k) => !PARTS || PARTS.indexOf(String(k)) >= 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0, oks = 0;
const check = (ok, msg) => { if (ok) oks++; else failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); return ok; };
const b64 = (f) => fs.readFileSync(f).toString('base64');

/* in every page, before its scripts: the folder window answered by the private file system, helpers to look into that
   file system, and the question of a new visit, played while localStorage.__wfLock is set ('1': allowed when asked,
   'deny': refused). A handle that comes out of a folder that was allowed is allowed; one that comes out of the storage
   of the page says "prompt" until it is asked. */
const HELP = () => {
  window.__picks = []; window.__opens = []; window.__asked = { dir: 0, file: 0 };
  window.__real = typeof window.showDirectoryPicker;
  window.__root = () => navigator.storage.getDirectory();
  window.__dirAt = async (p, create) => { let d = await window.__root(); for (const part of String(p).split('/').filter(Boolean)) d = await d.getDirectoryHandle(part, { create: !!create }); return d; };
  window.__ls = async (p) => { let d; try { d = await window.__dirAt(p); } catch (e) { return null; } const out = []; for await (const [n, h] of d.entries()) out.push(h.kind === 'directory' ? n + '/' : n); return out.sort(); };
  window.__file = async (p) => { const i = p.lastIndexOf('/'); return (await (await window.__dirAt(p.slice(0, i))).getFileHandle(p.slice(i + 1))).getFile(); };
  window.__text = async (p) => (await window.__file(p)).text();
  window.__sha = async (p) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await (await window.__file(p)).arrayBuffer()))).map((x) => x.toString(16).padStart(2, '0')).join('');
  window.__shaText = async (t) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await new Blob([t]).arrayBuffer()))).map((x) => x.toString(16).padStart(2, '0')).join('');
  window.__put = async (p, data) => { const i = p.lastIndexOf('/'), d = await window.__dirAt(p.slice(0, i), true), h = await d.getFileHandle(p.slice(i + 1), { create: true }), w = await h.createWritable(); await w.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))); await w.close(); };
  window.__tree = async (p) => { const out = {}; const walk = async (q) => { for (const n of await window.__ls(q)) { if (n.endsWith('/')) await walk(q + '/' + n.slice(0, -1)); else out[(q + '/' + n).slice(p.length + 1)] = await window.__sha(q + '/' + n); } }; await walk(p); return out; };
  if (window.__noPicker) { window.showDirectoryPicker = undefined; return; }
  window.showDirectoryPicker = async (o) => { window.__picks.push({ mode: o && o.mode, id: o && o.id }); if (!window.__pickName) throw new DOMException('The user aborted a request.', 'AbortError'); return window.__dirAt(window.__pickName, true); };
  const lock = () => { try { return localStorage.getItem('__wfLock') || ''; } catch (e) { return ''; } };
  const D = FileSystemDirectoryHandle.prototype, F = FileSystemFileHandle.prototype;
  const dq = D.queryPermission, dr = D.requestPermission, fq = F.queryPermission, fr = F.requestPermission, gf = D.getFileHandle, gd = D.getDirectoryHandle;
  D.getFileHandle = async function (n, o) { const h = await gf.call(this, n, o); h.__ok = true; return h; };
  D.getDirectoryHandle = async function (n, o) { const h = await gd.call(this, n, o); h.__ok = true; return h; };
  D.queryPermission = function (o) { return lock() && !this.__ok ? Promise.resolve('prompt') : dq.call(this, o); };
  D.requestPermission = function (o) { if (!lock() || this.__ok) return dr.call(this, o); window.__asked.dir++; if (lock() === 'deny') return Promise.resolve('denied'); this.__ok = true; return Promise.resolve('granted'); };
  F.queryPermission = function (o) { return lock() && !this.__ok ? Promise.resolve('prompt') : fq.call(this, o); };
  F.requestPermission = function (o) { if (!lock() || this.__ok) return fr.call(this, o); window.__asked.file++; this.__ok = true; return Promise.resolve('granted'); };
};
/* a small GeoTIFF without overviews: 900 x 700, three bands of one byte, rows of 100, EPSG:32635, 10 m */
function plainTif() {
  const W = 900, H = 700, rows = 100, n = H / rows, strip = W * 3 * rows, data = Buffer.alloc(W * H * 3);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++) { data[i++] = (x * 3 + y) & 255; data[i++] = (x + y * 2) & 255; data[i++] = ((x >> 3) * (y >> 3)) & 255; }
  const tags = [], add = (id, type, vals) => tags.push({ id, type, vals });
  add(256, 3, [W]); add(257, 3, [H]); add(258, 3, [8, 8, 8]); add(259, 3, [1]); add(262, 3, [2]); add(273, 4, null); add(277, 3, [3]); add(278, 3, [rows]); add(279, 4, new Array(n).fill(strip)); add(284, 3, [1]);
  add(33550, 12, [10, 10, 0]); add(33922, 12, [0, 0, 0, 450000, 4330000, 0]); add(34735, 3, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 32635]);
  const size = { 3: 2, 4: 4, 12: 8 }, dir = Buffer.alloc(2 + tags.length * 12 + 4); let at = 8 + dir.length;
  tags.forEach((t) => { const c = t.vals ? t.vals.length : n, b = c * size[t.type]; if (b > 4) { t.off = at; at += b + (b & 1); } });
  const first = at + (at & 1), out = Buffer.alloc(first + data.length);
  tags.find((t) => t.id === 273).vals = Array.from({ length: n }, (_, i) => first + i * strip);
  out.write('II', 0); out.writeUInt16LE(42, 2); out.writeUInt32LE(8, 4); dir.writeUInt16LE(tags.length, 0);
  const put = (b, o, type, v) => (type === 3 ? b.writeUInt16LE(v, o) : type === 4 ? b.writeUInt32LE(v, o) : b.writeDoubleLE(v, o));
  tags.forEach((t, i) => { const o = 2 + i * 12; dir.writeUInt16LE(t.id, o); dir.writeUInt16LE(t.type, o + 2); dir.writeUInt32LE(t.vals.length, o + 4); if (t.off) { dir.writeUInt32LE(t.off, o + 8); t.vals.forEach((v, k) => put(out, t.off + k * size[t.type], t.type, v)); } else t.vals.forEach((v, k) => put(dir, o + 8 + k * size[t.type], t.type, v)); });
  dir.copy(out, 8); data.copy(out, first);
  return out;
}

(async () => {
  fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, protocolTimeout: 600000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1366, height: 768 } });
  const bs = await browser.target().createCDPSession();
  const armDl = () => bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
  await armDl();
  const errs = [], net = [];
  let ctx = null;                                             // each part has its own storage
  const part = async (k, title, fn) => { if (!RUN(k)) return; console.log('--- ' + k + '. ' + title); ctx = await browser.createBrowserContext(); try { await fn(); } catch (e) { for (const p of await ctx.pages()) await p.screenshot({ path: DIR + '/stopped_' + k + '.png' }).catch(() => {}); check(false, 'part ' + k + ' stopped: ' + (e.stack || e).toString().split('\n').slice(0, 3).join(' ')); } await ctx.close().catch(() => {}); await armDl(); };
  async function open(file) {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));
    await p.evaluateOnNewDocument(HELP);
    await p.setRequestInterception(true);
    p.on('request', (r) => { if (/^(file|data|blob|about):/.test(r.url())) r.continue(); else { net.push(r.url()); r.abort('blockedbyclient'); } });
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 }); await E(p, () => { localStorage.setItem('pv1:basemap', 'none'); }); await ready(p);
    return p;
  }
  const ready = async (p) => { await E(p, () => PV.workfolder.ready()); await sleep(300); };
  const reload = async (p) => { await p.reload({ timeout: 120000 }); await ready(p); };
  const shut = (p) => p.close({ runBeforeUnload: false });
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 60000, polling: 100 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await E(p, (n) => document.querySelector('#stepList [data-step="' + n + '"]').click(), i); await sleep(250); };
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png' });
  const toast = (p) => E(p, 'document.getElementById("toast").classList.contains("on") ? document.getElementById("toast").textContent : ""');
  const text = (p, sel) => E(p, (s) => { const e = document.querySelector(s); return e && e.getClientRects().length ? e.innerText.replace(/\s+/g, ' ').trim() : ''; }, sel);
  const put = (p, files) => E(p, async (l) => { for (const [f, d] of l) await window.__put(f, d); }, files);
  const take = async (p, id, cond) => { await p.waitForSelector('#wfo-' + id + ' [data-wf-open]', { timeout: 30000 }); await p.click('#wfo-' + id + ' [data-wf-open]'); await W(p, cond); await sleep(500); };
  /* the folder is chosen with the mouse, on the start page or in the panel of the header; sure: also yes to losing something */
  async function choose(p, name, sure) {
    await E(p, (n) => { window.__pickName = n; }, name);
    const start = await E(p, () => { const c = document.getElementById('wfStart'); return !!c && c.getClientRects().length > 0; }), root = start ? '#wfStart' : '#wfPop';
    if (!start && !(await p.$('#wfPop'))) { await p.click('#wfChip'); await sleep(100); }
    if (!(await p.$(root + ' [data-wf-pick]'))) { await p.click(root + ' [data-wf-setup], ' + root + ' [data-wf-change]'); await sleep(150); }
    const n = await E(p, 'PV.workfolder._UI.answered'); await p.click(root + ' [data-wf-pick]');
    await p.waitForFunction((k) => PV.workfolder._UI.answered > k, { timeout: 60000, polling: 100 }, n); await sleep(500);
    for (let i = 0; i < 2; i++) if ((await p.$(root + ' [data-wf-yes]')) && (sure || !(await E(p, 'PV.workfolder._UI.ask.lost')))) { await p.click(root + ' [data-wf-yes]'); await sleep(700); }      // a folder with files in it is asked about first
    if (!start && !(await E(p, 'PV.workfolder._UI.ask')) && (await p.$('#wfPop'))) { await sleep(300); await p.click('#wfChip'); await sleep(150); }      // the panel is closed again
  }
  const seen = (p) => E(p, () => { const S = PV.state; return { folder: PV.workfolder.name(), screen: document.querySelector('.screen.on').id, R: S.R ? S.R.name : '', P: S.P ? S.P.name : '', n: S.classes.length, seed: S.seed, saved: PV.session.list('setup').map((e) => e.title + ' @' + ((e.wf && e.wf.name) || '')) }; });
  const TIF = b64(DEMO + '/landsat9_c2l2_lesvos_demo.tif'), PTS = b64(DEMO + '/points_demo_wgs84.geojson'), CLS = b64(DEMO + '/classes_demo.json'), OTHER = plainTif().toString('base64');
  /* a whole setup in the folder that is chosen, with the files of the folder */
  async function setup(p, to) {
    await p.click('#pathCoord'); await take(p, 'rfile', 'PV.state.R'); await step(p, 2); await take(p, 'pfile', 'PV.state.built'); await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 4); await take(p, 'cfile', 'PV.state.classes.length > 1');
    if (to != null) await step(p, to); await sleep(600);
  }
  const home = async (p) => { await p.click('#brand'); await sleep(500); };
  const LABELLING = 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .ld")';

  /* ======================= 1. the setup ======================= */
  await part(1, 'another folder: the setup starts clean, and comes back with its folder', async () => {
    let p = await open('index.html');
    await put(p, [['fA/images/landsat.tif', TIF], ['fA/project/points.geojson', PTS], ['fA/project/classes.json', CLS], ['fB/images/other.tif', OTHER], ['x/same/images/one.tif', OTHER], ['y/same/images/two.tif', TIF]]);
    await choose(p, 'fA'); await setup(p); const a = await seen(p); await home(p);
    check(a.R === 'landsat.tif' && a.P === 'points.geojson' && a.n === 7, 'a setup in the folder fA: ' + a.P + ' on ' + a.R + ', ' + a.n + ' classes, seed ' + a.seed);
    await choose(p, 'fA'); const s1 = await seen(p);
    check(s1.R === a.R && s1.n === 7 && s1.seed === a.seed && !(await p.$('#wfKept')), 'the same folder chosen again changes nothing');
    await choose(p, 'fB'); const b = await seen(p), said = await text(p, '#wfKept'), t = await toast(p);
    check(b.folder === 'fB' && !b.R && !b.P && b.n === 0 && b.seed !== a.seed && b.screen === 's-start', 'fB chosen: no image, no points, no classes, another seed (' + b.seed + '), and the start page');
    check(said === 'The setup of points.geojson on landsat.tif is kept with the folder fA. Choose that folder again to go on with it.' && t.includes(said), 'and the page says where the setup is: "' + said + '"');
    check(!(await p.$('#setupCard')) && b.saved.join() === 'points.geojson on landsat.tif @fA', 'the setup of fA is not offered first in fB'); await shot(p, '1_fB_1366');
    await p.click('#setupList summary'); await sleep(100); const l = await text(p, '#setupList');
    check(/^Unfinished setups \(1\) points\.geojson on landsat\.tif.*work folder fA/.test(l), 'it is in the list below, with its folder: "' + l + '"');
    await p.click('#pathCoord'); await sleep(400); const c = await seen(p);
    check(!c.R && c.n === 0 && (await p.$('#wfo-rfile [data-wf-open]')), 'step 1 is empty and offers the image of fB'); await take(p, 'rfile', 'PV.state.R');
    await step(p, 4); check((await E(p, 'PV.state.classes.length')) === 0 && !(await p.$('#carried')), 'the image of fB is open, and no class of fA came along'); await sleep(500);
    /* after a reload the folder is known a moment later than the page: its own setup is first */
    await reload(p); const card = await text(p, '#setupCard');
    check(/^Unfinished setup other\.tif/.test(card) && !/work folder/.test(card) && /Other unfinished setups \(1\)/.test(await text(p, '#setupList')), 'after a reload in fB its own setup is offered first: "' + card + '"');
    /* back to fA: a clear Continue, no silent jump */
    await choose(p, 'fA'); const back = await text(p, '#setupCard'), s2 = await seen(p);
    check(/^Unfinished setup points\.geojson on landsat\.tif/.test(back) && s2.screen === 's-start' && !s2.R, 'fA chosen again: the start page offers its setup: "' + back + '"'); await shot(p, '1_fA_again_1366');
    await p.click('#setupCard [data-setup-go]'); await W(p, 'PV.state.R && PV.state.built && !PV.state.resume'); await sleep(400); const d = await seen(p);
    check(d.folder === 'fA' && d.R === a.R && d.P === a.P && d.n === 7 && d.seed === a.seed, 'Continue setup brings back the image, the points, the classes and the seed ' + d.seed);
    /* Continue of the work of another folder: its folder comes with it */
    await home(p); await choose(p, 'fB'); await p.click('#setupList summary'); await sleep(100);
    await E(p, () => { const l = [...document.querySelectorAll('#setupList li')].find((x) => /landsat/.test(x.textContent)); l.querySelector('[data-setup-go]').setAttribute('data-t', '1'); }); await p.click('[data-t]');
    await W(p, 'PV.state.R && PV.state.built && !PV.state.resume'); await sleep(300); const e = await seen(p);
    check(e.folder === 'fA' && e.R === 'landsat.tif' && e.n === 7, 'Continue setup of fA, pressed while fB is the folder, goes on in fA'); await home(p);
    /* two folders with the same name are two folders */
    await choose(p, 'x/same'); await p.click('#pathCoord'); await take(p, 'rfile', 'PV.state.R'); await home(p); await choose(p, 'y/same', true); const f = await seen(p);
    check(f.folder === 'same' && !f.R, 'two folders with the same name are told apart'); await shut(p);
  });
  await part('1b', 'work of no folder', async () => {
    const p = await open('index.html'); await p.click('#pathCoord'); await (await p.$('#rfile')).uploadFile(DEMO + '/landsat9_c2l2_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await W(p, 'PV.state.classes.length > 1'); await sleep(600);
    const a = await seen(p); await home(p); await choose(p, 'n1', true); const b = await seen(p);
    check(b.folder === 'n1' && b.R === a.R && b.n === a.n && b.seed === a.seed && !(await p.$('#wfKept')), 'the first folder takes the setup that was open without one, as before'); await sleep(600);
    check((await seen(p)).saved.join() === a.R + ' @n1', 'and the setup belongs to it from now on');
    await choose(p, 'n2', true); check(!(await seen(p)).R, 'so the next folder starts clean');
    /* classes only: nothing is lost */
    await p.click('#pathCoord'); await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await W(p, 'PV.state.classes.length > 1'); await sleep(300); await home(p); await choose(p, 'n1', true);
    check((await text(p, '#wfKept')).startsWith('The setup with your classes is kept with the folder n2.'), 'a class list typed before any file is kept too: "' + (await text(p, '#wfKept')) + '"');
    await choose(p, 'n2', true); await p.click('#setupCard [data-setup-go]'); await sleep(600); const c = await seen(p);
    check(c.n === 7 && c.screen === 's-setup' && (await E(p, 'PV.state.resume === null')), 'and comes back with n2');
    /* no folder any more: the work stays open and keeps its folder */
    await home(p); await p.click('#wfStart [data-wf-stop]'); await sleep(400); check((await seen(p)).n === 7, 'Stop using it leaves the open work as it is'); await choose(p, 'n1', true); check((await seen(p)).n === 0, 'and the next folder still starts clean');
    /* a folder that was dropped while nothing was open has no part in the work that starts after it */
    await p.click('#wfStart [data-wf-stop]'); await sleep(400); await p.click('#pathCoord'); await step(p, 0); await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await sleep(700);
    check((await seen(p)).saved[0] === 'sentinel2_l2a_lesvos_demo.tif @', 'work started after Stop using it belongs to no folder: ' + (await seen(p)).saved[0]); await shut(p);
  });

  /* ======================= 2. labelling ======================= */
  await part(2, 'labelling in progress', async () => {
    const p = await open('index.html'); await put(p, [['fA/images/landsat.tif', TIF], ['fA/project/points.geojson', PTS], ['fA/project/classes.json', CLS], ['fB/images/other.tif', OTHER]]);
    await choose(p, 'fA'); await setup(p, 5); await p.type('#iid', 'interp-01'); await W(p, '!document.getElementById("startBtn").disabled'); await p.click('#startBtn'); await W(p, LABELLING);
    for (let i = 0; i < 2; i++) { await p.keyboard.press('1'); await sleep(80); await p.keyboard.press('h'); await sleep(80); await p.keyboard.press('Enter'); await sleep(300); await W(p, LABELLING); }
    await p.keyboard.press('2'); await sleep(200); const key = await E(p, 'PV.state.storeKey'), kept = await E(p, (k) => localStorage.getItem(k), key), I = await E(p, 'PV.state.I');
    await choose(p, 'fB'); const q = await text(p, '#wfPop');
    check(/One point has a class or a note that is not saved yet\. Go back and save it first, or change the folder without it\. The labels you saved are kept\./.test(q) && (await E(p, 'PV.workfolder.name()')) === 'fA', 'a class that is not saved: the page asks first, and the folder is still fA'); await shot(p, '2_ask_1366');
    await p.click('#wfPop [data-wf-back]'); await sleep(200); check((await E(p, 'document.querySelector(".screen.on").id')) === 's-label' && (await E(p, 'PV.state.I')) === I && (await E(p, '!!PV.state.pend')), 'Stay goes on labelling at the same point');
    await choose(p, 'fB', true); const b = await seen(p);
    check(b.folder === 'fB' && b.screen === 's-start' && !b.R && (await E(p, 'Object.keys(PV.state.labels).length')) === 0 && /^Your labelling of points\.geojson on landsat\.tif is kept with the folder fA\./.test(await text(p, '#wfKept')), 'Change the folder: the start page of fB, clean: "' + (await text(p, '#wfKept')) + '"');
    check((await E(p, (k) => localStorage.getItem(k), key)) === kept && !(await p.$('#resume .rcard')) && /work folder fA/.test(await E(p, 'document.getElementById("resume").textContent')), 'the labels are kept as they were, in the list, with their folder'); await shot(p, '2_fB_1366');
    await choose(p, 'fA'); check(await p.$('#resume .rcard [data-resume]'), 'fA again: "Continue where you left off" is offered'); await p.click('#resume .rcard [data-resume]'); await sleep(900);
    await p.click('#rsmOpen'); await W(p, 'document.getElementById("startBtn") && !document.getElementById("startBtn").disabled'); await p.click('#startBtn'); await W(p, LABELLING);
    check((await E(p, 'Object.keys(PV.state.labels).length')) === 2 && (await E(p, 'PV.state.storeKey')) === key, 'and the labelling goes on with its 2 labels');
    /* a class that is not saved, and Continue on work of another folder: said first, done when pressed again */
    await choose(p, 'fB', true); await p.click('#pathCoord'); await take(p, 'rfile', 'PV.state.R'); await home(p); await choose(p, 'fA'); await p.click('#resume .rcard [data-resume]'); await sleep(900); await p.click('#rsmOpen'); await W(p, 'document.getElementById("startBtn") && !document.getElementById("startBtn").disabled'); await p.click('#startBtn'); await W(p, LABELLING);
    await p.keyboard.press('2'); await sleep(200); await home(p); await p.click('#setupList summary'); await sleep(100); await p.click('#setupList [data-setup-go]'); await sleep(500); const f1 = await seen(p), t1 = await toast(p);
    check(f1.folder === 'fA' && f1.screen === 's-start' && /^One point has a class or a note that is not saved yet\. .* Press Continue again to go on without it\.$/.test(t1), 'Continue on the setup of fB with a class that is not saved: said first'); await p.click('#setupList [data-setup-go]'); await sleep(900); check((await seen(p)).folder === 'fB', 'pressed again, it goes on in fB'); await shut(p);
  });

  /* ======================= 3. the sample ======================= */
  await part(3, 'sample.html', async () => {
    const p = await open('sample.html'); await put(p, [['fA/map/worldcover.tif', b64(DEMO + '/worldcover_2021_v200_lesvos_demo.tif')], ['fA/map/x_aoi.geojson', b64(DEMO + '/aoi_demo.geojson')]]);
    const S = () => E(p, () => { const S = PV.smpState; return { folder: PV.workfolder.name(), step: S.step, map: S.map ? S.map.name : '', aoi: S.aoi ? S.aoi.name : '', n: S.classes.length, seed: S.seed, draw: S.draw.state, sha: S.out ? S.out.rec.points_file.sha256 : '', type: S.design.type, saved: PV.session.list('sample').map((e) => e.title + ' @' + ((e.wf && e.wf.name) || '')) }; });
    await choose(p, 'fA'); await take(p, 'mfile', 'PV.smpState.areaState === "done"'); await step(p, 3); await p.click('input[name="dtype"][value="simple-random"]'); await sleep(200); await step(p, 5); await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done"'); await sleep(600); const a = await S();
    await choose(p, 'fB'); const b = await S();
    check(b.folder === 'fB' && b.step === 0 && !b.map && b.n === 0 && b.draw === 'idle' && b.seed !== a.seed && b.type === 'stratified-random', 'fB chosen with a sample drawn: step 1, clean, another seed');
    check(/The sample of worldcover\.tif is kept with the folder fA/.test(await toast(p)), 'and the page says where the sample is');
    const li = await E(p, 'document.getElementById("stepBody").innerText.replace(/\\s+/g, " ")');
    check(/work folder fA/.test(await E(p, 'document.getElementById("stepBody").textContent')) && !/Continue where you left off/.test(li), 'the sample of fA is only in the list there'); await shot(p, '3_fB_1366');
    await step(p, 1); check(!(await E(p, () => [...document.querySelectorAll('.leaflet-container')].some((e) => e.getClientRects().length))), 'the map of fA is not shown any more'); await step(p, 0);
    await choose(p, 'fA'); await shot(p, '3_fA_1366'); await p.click('[data-sess-go]'); await W(p, 'PV.smpState.draw.state === "done" && !PV._smp.SES.resume'); await sleep(400); const c = await S();
    check(c.map === a.map && c.seed === a.seed && c.type === 'simple-random' && c.sha === a.sha, 'fA again, Continue: the same map, seed ' + c.seed + ' and points, byte for byte');
    check(c.saved.join() === 'worldcover.tif @fA', 'one saved sample, of fA: ' + c.saved.join());
    /* a polygon that is not closed */
    await step(p, 1); const dr = await p.$('#adOpen, #drawOpen, [id*="draw" i].btn'); if (dr) { await dr.click(); await sleep(500); }
    const ok = await E(p, () => { const T = PV._smp.drawTool() && PV._smp.drawTool().T; if (!T) return false; T.drawing = true; T.ring = [[26.3, 39.1], [26.4, 39.1]]; return true; });
    if (ok) { await choose(p, 'fB'); check(/The polygon you are drawing is not closed yet\./.test(await text(p, '#wfPop')), 'a polygon that is not closed is asked about'); await p.click('#wfPop [data-wf-back]'); check((await S()).map === a.map, 'Stay changes nothing'); } else check(false, 'the drawing tool opened');
    await shut(p);
  });

  /* ======================= 4. the comparison ======================= */
  await part(4, 'compare.html', async () => {
    const p = await open('compare.html'); await put(p, [['fA/map/worldcover.tif', b64(DEMO + '/worldcover_2021_v200_lesvos_demo.tif')]].concat(['synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'].map((f) => ['fA/labels/' + f, b64(DEMO + '/' + f)])));
    const S = () => E(p, () => { const S = PV.cmpState; return { folder: PV.workfolder.name(), step: S.step, map: S.map ? S.map.name : '', labels: S.labels.length, records: S.records.length, design: S.design, ok: S.mappingConfirmed, resolve: !!document.querySelector('#s-resolve.on'), saved: PV.session.list('compare').map((e) => e.title + ' @' + ((e.wf && e.wf.name) || '')) }; });
    await choose(p, 'fA'); await take(p, 'mfile', 'PV.cmpState.map'); await step(p, 1); await p.waitForSelector('#wfo-lfile [data-wf-all]'); await p.click('#wfo-lfile [data-wf-all]'); await W(p, 'PV.cmpState.labels.length === 2'); await sleep(300); await step(p, 2); await W(p, 'PV.cmpState.sample.state === "done"'); await step(p, 4); await p.click('input[name="design"][value="srs"]'); await sleep(600); const a = await S();
    await E(p, () => PV.aiJudge.open()); await sleep(300); await choose(p, 'fB'); const b = await S();
    check(b.folder === 'fB' && b.step === 0 && !b.map && !b.labels && !b.records && !b.design && !b.resolve, 'fB chosen while "Resolve disagreements" is open: step 1, clean'); await shot(p, '4_fB_1366');
    check(/The comparison of worldcover\.tif is kept with the folder fA/.test(await toast(p)) && b.saved.join() === 'worldcover.tif @fA', 'the page says where the comparison is');
    await choose(p, 'fA'); await p.click('[data-sess-go]'); await W(p, 'PV.cmpState.labels.length === 2 && PV.cmpState.sample.state === "done" && !PV._cmp.SES.resume'); await sleep(300); const c = await S();
    check(c.map === a.map && c.labels === 2 && c.records === a.records && c.design === 'srs', 'fA again, Continue: the map, the labels, the records and the design are back'); await shut(p);
  });

  /* ======================= 5. the edges ======================= */
  await part(5, 'work that still runs, two tabs, a folder that is not connected', async () => {
    const p = await open('index.html'); await put(p, [['fA/images/landsat.tif', TIF], ['fA/project/points.geojson', PTS], ['fA/project/classes.json', CLS]]); await choose(p, 'fA'); await setup(p); await home(p);
    await E(p, () => { PV.state.reading = 1; }); await p.click('#wfStart [data-wf-change]'); await sleep(100); await E(p, () => { window.__pickName = 'fB'; }); const n0 = await E(p, 'window.__picks.length'); await p.click('#wfStart [data-wf-pick]'); await sleep(300);
    const no = await text(p, '#wfStart .err'); check(/^The folder was not changed, because a file is still being opened\. Wait until it is ready/.test(no) && (await E(p, 'window.__picks.length')) === n0 && (await seen(p)).folder === 'fA', 'while a file is read the folder stays, and the page says why: "' + no + '"');
    await E(p, () => { PV.state.reading = 0; }); await p.click('#wfStart [data-wf-back]'); await sleep(200);
    /* each piece of work that would come into the clean page late holds the folder */
    const holds = await E(p, async () => {
      const flags = { share: PV.share._U, overviews: PV.overviews._UI, copy: PV.tiffwrite._UI, imagery: PV.stacState, project_image: PV.stacState.load, elevation: PV.elevation._U, bands: PV.composite._L }, out = []; window.__pickName = 'fB';
      for (const k of Object.keys(flags)) { const o = flags[k], was = o.busy, n = window.__picks.length; o.busy = true; await PV.workfolder.choose('coord'); if (window.__picks.length !== n || PV.workfolder.name() !== 'fA' || !/^The folder was not changed, because/.test(PV.workfolder._UI.err)) out.push(k); o.busy = was; }
      return out; });
    check(!holds.length, 'the same while Share, a copy, imagery, elevation or satellite bands are at work' + (holds.length ? ': not for ' + holds.join(', ') : '')); await p.click('#wfStart [data-wf-back]'); await sleep(200);
    /* the folder was moved or renamed: chosen again from the line that says so, it is the same work */
    const g = await open('index.html'); await choose(g, 'm1'); await g.click('#pathCoord'); await (await g.$('#rfile')).uploadFile(DEMO + '/landsat9_c2l2_lesvos_demo.tif'); await W(g, 'PV.state.R'); await sleep(500);
    const moved = async () => { await E(g, async () => { const d = await window.__root(), n = PV.workfolder.name(); for (let k = 0; ; k++) { try { await d.removeEntry(n, { recursive: true }); break; } catch (e) { if (k >= 50) throw e; await new Promise((r) => setTimeout(r, 100)); } } PV.workfolder.lost(); }); await g.click('#brand'); await sleep(400); };
    await moved(); await E(g, () => { window.__pickName = 'm2'; }); await g.click('#wfStart [data-wf-pick]'); await W(g, 'PV.workfolder.name() === "m2"'); await sleep(700); const m2 = await seen(g);
    check(m2.R === 'landsat9_c2l2_lesvos_demo.tif' && !(await g.$('#wfKept')) && m2.saved.some((x) => x.endsWith('@m2')), 'a folder that was moved, chosen again: the open setup goes on in it');
    await moved(); await g.click('#wfStart [data-wf-change]'); await sleep(150); await choose(g, 'm3'); check(!(await seen(g)).R, 'but "Change the folder" to another one starts clean'); await shut(g); await choose(p, 'fA');
    /* another tab goes to fB: this one keeps its work and its folder */
    const q = await open('index.html'); check(/^Unfinished setup points\.geojson/.test(await text(q, '#setupCard')), 'a second tab offers the setup of fA'); await choose(q, 'fB'); await q.click('#pathCoord'); await sleep(300); check(!(await seen(q)).R, 'and starts clean in fB'); await q.click('#brand'); await sleep(300);
    await p.bringToFront(); await p.click('#pathCoord'); await step(p, 5); await E(p, () => PV._test.saveSetup()); const a = await seen(p); check(a.folder === 'fA' && a.R === 'landsat.tif' && a.saved.includes('points.geojson on landsat.tif @fA'), 'the first tab is still at work in fA, and its setup belongs to fA'); await shut(q);
    /* a new visit: the folder waits for the question of the browser */
    await choose(p, 'fA'); await E(p, () => localStorage.setItem('__wfLock', '1')); await reload(p);
    check((await E(p, 'PV.workfolder.state()')) === 'locked' && /^Unfinished setup points\.geojson on landsat\.tif/.test(await text(p, '#setupCard')), 'a folder that is not connected yet: its setup is offered first all the same');
    await p.click('#setupCard [data-setup-go]'); await W(p, 'PV.state.R && PV.state.built && !PV.state.resume'); check((await E(p, 'window.__asked.dir')) === 1 && (await seen(p)).folder === 'fA', 'Continue asks for the folder once and goes on');
    await home(p); await choose(p, 'fB', true); await E(p, () => localStorage.setItem('__wfLock', 'deny')); await reload(p); await p.click('#setupList summary'); await sleep(100); await p.click('#setupList [data-setup-go]'); await sleep(600);
    check((await seen(p)).screen === 's-start' && /belongs to the folder fA, and the browser did not allow it/.test(await toast(p)), 'the folder refused: the page stays and says so: "' + (await toast(p)) + '"'); await shut(p);
  });

  /* ======================= 6. another image in the same setup ======================= */
  await part(6, 'another image in a setup with classes and points', async () => {
    const other = DIR + '/other_image.tif'; fs.writeFileSync(other, plainTif());
    const p = await open('index.html'), start = async () => { await p.click('#pathCoord'); await step(p, 0); await (await p.$('#rfile')).uploadFile(DEMO + '/landsat9_c2l2_lesvos_demo.tif'); await W(p, 'PV.state.R && !PV.state.reading'); await step(p, 2); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_wgs84.geojson'); await W(p, 'PV.state.built && !PV.state.reading'); await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await W(p, 'PV.state.classes.length > 1'); await sleep(600); };
    const image = async (f) => { await step(p, 0); await (await p.$('#rfile')).uploadFile(f); await sleep(200); await W(p, '!PV.state.reading'); await sleep(700); };
    await start(); const a = await seen(p); check(!(await p.$('#carried')), 'nothing is said about the first image'); await image(DEMO + '/landsat9_c2l2_lesvos_demo.tif'); check(!(await p.$('#carried')), 'nor about the same image again');
    await image(other); const t = await text(p, '#carried');
    check(/^The classes and the points of this setup come from another image\. You set 7 classes \(Tree cover, .*\) and the points file points_demo_wgs84\.geojson with landsat9_c2l2_lesvos_demo\.tif, and the image is now other_image\.tif\. Start clean leaves only the image here, and the setup on landsat9_c2l2_lesvos_demo\.tif stays on the start page\. Keep them goes on with this setup in its place\. Start clean Keep them$/.test(t), 'another image: "' + t + '"'); await shot(p, '6_carried_1366');
    const pri = await E(p, () => [...document.querySelectorAll('#s-setup .btn.pri')].filter((b) => b.getClientRects().length && !b.disabled).length); check(pri <= 1, 'one blue button at most (' + pri + ')');
    await step(p, 4); check(await p.$('#carried'), 'the line is on every step until it is answered');
    await p.click('#keepSet'); await sleep(700); const k = await seen(p); check(!(await p.$('#carried')) && k.n === 7 && k.P && k.saved.length === 1, 'Keep them: the line goes, classes and points stay, one saved setup');
    await image(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); check(await p.$('#carried'), 'a third image is said too'); await step(p, 2); await p.click('#cleanSet'); await sleep(700); const c = await seen(p);
    check(c.R === 'sentinel2_l2a_lesvos_demo.tif' && !c.P && c.n === 0 && c.seed !== a.seed && !(await p.$('#carried')) && /Only the image is left in this setup\. The setup on other_image\.tif is on the start page/.test(await toast(p)), 'Start clean: only the image is left, with a new seed (' + (await toast(p)) + ')');
    await home(p); check(c.saved.length === 2 && /points_demo_wgs84\.geojson on other_image\.tif/.test(await E(p, 'document.getElementById("resume").textContent')), 'and the setup of the image before is still on the start page: ' + (await seen(p)).saved.join(', '));
    await p.click('#pathCoord'); await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await W(p, 'PV.state.classes.length > 1'); await image(other); check(/^The classes of this setup come from another image\. You set 7 classes/.test(await text(p, '#carried')), 'with classes only the line names the classes');
    await image(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); check(!(await p.$('#carried')), 'back to the image they were set on: the line goes'); await shut(p);
  });

  /* ======================= 7. the panel that waits ======================= */
  await part(7, 'the panel stands out while it waits', async () => {
    const p = await open('index.html'), look = (sel) => E(p, (s) => { const c = getComputedStyle(document.querySelector(s)), b = ['Top', 'Right', 'Bottom', 'Left']; return b.map((x) => c['border' + x + 'Width'] + ' ' + c['border' + x + 'Color']).join(', '); }, sel), BLUE = Array(4).fill('2px rgb(40, 114, 250)').join(', ');
    check((await look('#wfStart')) !== BLUE, 'quiet before the button is pressed'); await p.click('#wfStart [data-wf-setup]'); await sleep(150); check((await look('#wfStart')) === BLUE, '"Set up a work folder": a blue frame all around: ' + (await look('#wfStart'))); await shot(p, '7_setup_1366');
    await p.click('#wfStart [data-wf-back]'); await sleep(100); check((await look('#wfStart')) !== BLUE, 'Cancel: quiet again'); await choose(p, 'fA'); check((await look('#wfStart')) !== BLUE, 'quiet once the folder is chosen');
    await p.click('#wfStart [data-wf-change]'); await sleep(150); check((await look('#wfStart')) === BLUE, '"Change the folder": the frame again'); await shot(p, '7_change_1366'); await p.click('#wfStart [data-wf-back]');
    const q = await open('sample.html'); await q.click('#wfChip'); await sleep(100); const w0 = await E(q, 'document.getElementById("wfPop").className'); await q.click('#wfPop [data-wf-change]'); await sleep(150);
    check(!/waits/.test(w0) && /waits/.test(await E(q, 'document.getElementById("wfPop").className')), 'and in the panel under the button of the header'); await shot(q, '7_pop_1366'); await shut(q); await shut(p);
  });

  /* ======================= 8. a double click and the arrow keys ======================= */
  await part(8, 'a double click and the arrow keys', async () => {
    const pages = [['sample.html', async (p) => { await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.smpState.areaState === "done"'); }, () => { const S = PV.smpState; return JSON.stringify([S.design, S.cons, S.seed, S.classes.map((c) => c.include)]); }, () => PV.smpState.step],
      ['index.html', async (p) => { await p.click('#pathCoord'); await (await p.$('#rfile')).uploadFile(DEMO + '/landsat9_c2l2_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 2); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_wgs84.geojson'); await W(p, 'PV.state.built'); await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await W(p, 'PV.state.classes.length > 1'); await sleep(500); },
        () => { const S = PV.state; return JSON.stringify([S.roles, S.views, S.mags, S.classes, S.swap, S.esri, S.unclear, S.note, S.seed, document.querySelector('.screen.on').id]); }, () => PV.state.step]];
    for (const [file, prep, state, at] of pages) {
      const p = await open(file); await prep(p); let n = 0; const bad = [];
      for (const h of [620, 768]) { await p.setViewport({ width: 1366, height: h });
        for (let st = 0; st < 5; st++) for (let y = 0; y < 1500; y += 60) {
          await E(p, (s) => document.querySelector('#stepList [data-step="' + s + '"]').click(), st); if ((await E(p, (v) => { scrollTo(0, v); return scrollY; }, y)) < y) break; await sleep(40);
          const x = await E(p, () => { const b = document.getElementById('fw').getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, e = document.elementFromPoint(x, y); return e && e.id === 'fw' ? { x, y } : null; }); if (!x) continue;
          const was = await E(p, state); await p.mouse.click(x.x, x.y); await sleep(80); await p.mouse.down({ clickCount: 2 }); await p.mouse.up({ clickCount: 2 }); await sleep(60); n++;
          if ((await E(p, at)) !== st + 1 || (await E(p, state)) !== was) bad.push('step ' + (st + 1) + ' at ' + y + ' of ' + h);
        } }
      check(n > 12 && !bad.length, file + ': ' + n + ' double clicks on Continue go one step and change nothing' + (bad.length ? ': ' + bad.join('; ') : '')); await p.setViewport({ width: 1366, height: 768 });
      if (file === 'sample.html') {
        for (const [st, name] of [[3, 'dtype'], [4, 'cspm']]) {
          await step(p, st); if (name === 'cspm' && !(await p.$('input[name="cspm"]'))) { check(false, 'the choice of the spare points is there'); continue; }
          const v = () => E(p, (k) => document.querySelector('input[name="' + k + '"]:checked').value, name), a = await v(); await p.click('input[name="' + name + '"]:checked'); await sleep(50); await p.keyboard.press('ArrowDown'); await sleep(150); check((await v()) === a, 'an arrow key after a click on the chosen ' + name + ' changes nothing (' + a + ')');
          await p.focus('input[name="' + name + '"]:checked'); await p.keyboard.press('ArrowDown'); const same = await v(); await p.keyboard.press('Space'); await sleep(200); check(same === a && (await v()) !== a && (await E(p, 'document.activeElement.name')) === name, 'with the keyboard the arrow moves and Space chooses: ' + (await v()) + ', the focus stays');
          const l = await E(p, (k) => { const r = [...document.querySelectorAll('input[name="' + k + '"]')][0].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, name); await p.mouse.click(l.x, l.y); await sleep(200); check((await v()) === (name === 'dtype' ? 'stratified-random' : 'percent'), 'a click chooses as before');
        }
        await step(p, 5); const s0 = await E(p, 'PV.smpState.seed'), r = await E(p, () => { const b = document.getElementById('newseed'); b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; });
        await p.mouse.click(r.x, r.y); await sleep(60); const s1 = await E(p, 'PV.smpState.seed'); await p.mouse.down({ clickCount: 2 }); await p.mouse.up({ clickCount: 2 }); await sleep(100); check(s1 !== s0 && (await E(p, 'PV.smpState.seed')) !== s1, 'New seed pressed twice in a row works twice');
      }
      await shut(p);
    }
  });

  await browser.close();
  check(errs.length === 0, 'no page error' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  check(net.length === 0, 'no request left the computer' + (net.length ? ': ' + net.slice(0, 3).join(', ') : ''));
  console.log('\n' + (failures ? 'FAILED: ' + failures + ' of ' + (oks + failures) + ' checks' : 'ALL PASSED: ' + oks + ' checks'));
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
