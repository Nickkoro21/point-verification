// Point Verification: the work folder (js/workfolder.js). AGPL-3.0-or-later
// Usage: node tests/e2e_workfolder.js            all parts (needs puppeteer-core and Edge or Chrome)
//        PV_WF_PARTS=1,3 node tests/e2e_workfolder.js    only some of the parts 1 to 8, while working on one
// No network is used: every request that is not a local file is refused.
//   1  without a work folder nothing changes: results go to the downloads, no file is offered; a browser without the
//      folder window says so in one quiet line and works as before
//   2  the folder is made: the window is asked once, the subfolders of the task and their guides, the structure shown
//      once; a folder with other things in it, or made for the other task, is asked about first and nothing in it
//      changes; a folder for labelling only has no folder that names the map class, and no file that names it is ever
//      written there; the page remembers the folder after a reload, on every page
//   3  sample.html: the map offered from "map", the file window opened there, short names, every result in its
//      subfolder and nothing in the downloads; a result made again never changes a file (byte for byte), the new set
//      takes one number and its record names its files so; two quick clicks save once; the points are those of the page
//      without a work folder, byte for byte; nothing in "project" names the map class
//   4  index.html: image, points and class list offered from their subfolders (the last version of a result, the earlier
//      ones behind it), the project file saved in "project", every kind of result in its subfolder under a short name,
//      the large copy of 0.4.8 without a second question, the project file offered on the start page; labels exported,
//      labelled on and exported again (the first files stay as they are); the same work as an interpreter, in a folder
//      for labelling only, from the project file to the labels
//   5  one permission: after a reload the folder waits for one question; a saved setup comes back with one question
//      for the folder and none per file (without a work folder: one per file); the file windows open in the subfolder
//      while it waits; a refused folder, or one that is gone, falls back to the downloads and says so
//   6  compare.html: map, labels and records offered from their subfolders, the report saved in "report"
//   7  the rules of the interface at 1366 x 768 and 1920 x 1080 (one blue button, no sideways scroll, no long dash),
//      and nothing of the test in the user's own downloads folder
//   8  the guides (README and CHECKLIST, as Markdown and as PDF): the PDFs have the words of the Markdown (needs pdfjs-dist 3),
//      the script js/workfolder_pack.js and the two zips hold the same files, the steps and buttons they name are those of
//      the pages, nothing in the guides of an interpreter names what is kept from one; a folder of 0.6.0, chosen again or
//      remembered, gets the guides and keeps every file; a page that cannot load them still makes the folder; the zips
//      are saved from the panel and from a browser without the folder window
// WHAT THIS DOES NOT PROVE. A headless browser cannot show the window that asks for a folder, so the test answers with
// a folder of the browser's private file system (real handles, real writes, but not a folder of the user), and that
// file system never asks for permission, so the question of a new visit is played by the test (part 5: the handles
// that come out of the page's storage say "prompt" until they are asked). Not proven here: the folder window itself
// and the folders the browser refuses (Desktop, Documents, a drive), the real question after a reload and whether the
// browser then lets the files inside the folder through without a question of their own, the option "Allow on every
// visit", a write into a folder of the user (the temporary .crswap file, security software), and the file window that
// opens in a subfolder (startIn is checked as an argument only). The steps of a check by hand are in the design note.
// The private file system needs --allow-file-access-from-files on file://; the page itself does not use it.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/workfolder', DL = DIR + '/dl';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PARTS = process.env.PV_WF_PARTS ? process.env.PV_WF_PARTS.split(',') : null, RUN = (k) => !PARTS || PARTS.indexOf(String(k)) >= 0;
const USER_DL = path.join(os.homedir(), 'Downloads');
const COORD = ['map', 'images', 'project', 'sample', 'labels', 'report'], INTERP = ['images', 'project', 'labels'];
const ROOTS = ['README.md', 'README.pdf', 'CHECKLIST.md', 'CHECKLIST.pdf'], GUIDES = (dirs) => ROOTS.concat(...dirs.map((d) => [d + '/README.md', d + '/README.pdf']));
const NOGUIDE = (l) => l.filter((f) => !/(^|\/)(README|CHECKLIST)(_\d+)?\.(md|pdf)$/.test(f));      // the files of a folder without its guides
const SRC = (role, f) => fs.readFileSync(ROOT + '/workfolder/' + (role === 'interp' ? 'interpreter' : 'coordinator') + '/' + f);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0, oks = 0;
const check = (ok, msg) => { if (ok) oks++; else failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); return ok; };
const same = (a, b) => JSON.stringify(a.slice().sort()) === JSON.stringify(b.slice().sort());
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const DASH = /[\u2014\u2013]/;
const b64 = (f) => fs.readFileSync(f).toString('base64');
const lsDl = () => (fs.existsSync(DL) ? fs.readdirSync(DL).filter((f) => !/\.crdownload$|\.tmp$/i.test(f)).sort() : []);
const userDl = () => { try { const l = fs.readdirSync(USER_DL); return { n: l.length, newest: l.map((f) => ({ f, t: fs.statSync(path.join(USER_DL, f)).mtimeMs })).sort((a, b) => b.t - a.t)[0] }; } catch (e) { return { n: -1, newest: null }; } };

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
/* what one screen shows: the primary buttons that can be pressed, sideways overflow, long dashes (as tests/e2e_ui_rules.js) */
const AUDIT = () => {
  const vis = (e) => { if (!e || !e.getClientRects().length) return false; const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none'; };
  return { pri: [...document.querySelectorAll('.btn.pri')].filter((b) => vis(b) && !b.disabled && !b.closest('#aiMain, .aidrawer, #aiPanel')).map((b) => b.textContent.trim()),
    wide: document.documentElement.scrollWidth - innerWidth, dash: /[\u2014\u2013]/.test(document.body.innerText) };
};

(async () => {
  fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  const before = userDl();
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, protocolTimeout: 600000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1366, height: 768 } });
  /* the folder of the downloads for the WHOLE browser, before any page opens, and again after a page closes */
  const bs = await browser.target().createCDPSession();
  const armDl = () => bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });
  await armDl();
  const errs = [], net = [];
  let blockPack = false;                                      // part 8: js/workfolder_pack.js cannot be loaded
  async function open(file, o) {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));       // "Leave site?" when a page with open files is closed or reloaded
    if (o && o.noPicker) await p.evaluateOnNewDocument(() => { window.__noPicker = true; });
    await p.evaluateOnNewDocument(HELP);
    await p.setRequestInterception(true);
    p.on('request', (r) => { if (blockPack && /workfolder_pack\.js$/.test(r.url())) r.abort('failed'); else if (/^(file|data|blob|about):/.test(r.url())) r.continue(); else { net.push(r.url()); r.abort('blockedbyclient'); } });
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    await p.evaluate(() => (PV.workfolder ? PV.workfolder.ready() : null));
    await sleep(300);
    return p;
  }
  const shut = async (p) => { await p.close({ runBeforeUnload: false }); await armDl(); };
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 120000, polling: 100 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(300); };
  const toast = (p) => E(p, 'document.getElementById("toast").classList.contains("on") ? document.getElementById("toast").textContent : ""');
  const setVal = async (p, sel, v) => { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v)); await sleep(200); };
  const shot = async (p, name) => { await p.screenshot({ path: DIR + '/' + name + '.png' }); };
  const offers = (p, id) => E(p, (i) => { const e = document.getElementById('wfo-' + i); return e && !e.hidden ? { text: e.innerText.replace(/\s+/g, ' ').trim(), files: [...e.querySelectorAll('[data-wf-open]')].map((b) => b.textContent) } : null; }, id);
  const waitOffer = (p, id, name) => p.waitForFunction((i, n) => { const e = document.getElementById('wfo-' + i); return !!e && [...e.querySelectorAll('[data-wf-open]')].some((b) => b.textContent === n); }, { timeout: 30000, polling: 100 }, id, name);
  const state = (p) => E(p, '({ state: PV.workfolder.state(), name: PV.workfolder.name(), role: PV.workfolder.role(), active: PV.workfolder.active() })');
  const LABELLING = 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .ld")';
  const label = async (p, k) => { await p.keyboard.press(k); await sleep(100); await p.keyboard.press('h'); await sleep(100); await p.keyboard.press('Enter'); await sleep(200); await W(p, LABELLING); };      // class, confidence, next point
  /* choose a folder through the card of the start page or the panel of the header */
  async function chooseHere(p, name, role) {
    await E(p, (n) => { window.__pickName = n; }, name);
    const onStart = await E(p, () => { const c = document.getElementById('wfStart'); return !!c && c.getClientRects().length > 0; });
    if (onStart) { if (await p.$('#wfStart [data-wf-setup]')) await p.click('#wfStart [data-wf-setup]'); else if (await p.$('#wfStart [data-wf-change]')) await p.click('#wfStart [data-wf-change]'); }
    else { if (!(await p.$('#wfPop'))) await p.click('#wfChip'); if (await p.$('#wfPop [data-wf-change]')) await p.click('#wfPop [data-wf-change]'); }
    await sleep(150);
    const root = onStart ? '#wfStart' : '#wfPop';
    await p.click(root + ' input[name=wfRole][value=' + (role || 'coord') + ']');
    const n = await E(p, 'PV.workfolder._UI.answered');
    await p.click(root + ' [data-wf-pick]');
    await p.waitForFunction((k) => PV.workfolder._UI.answered > k, { timeout: 120000, polling: 100 }, n);      // the window answered, the folder looked at (a busy disk takes its time)
    await sleep(400);
  }

  /* ======================= 1. without a work folder ======================= */
  if (RUN(1)) {
    console.log('--- 1. without a work folder nothing changes');
    let p = await open('index.html');
    const a = await E(p, () => ({ proto: location.protocol, secure: window.isSecureContext, real: window.__real, can: PV.workfolder.can(), active: PV.workfolder.active(), chip: document.getElementById('wfChip') && document.getElementById('wfChip').innerText,
      card: document.getElementById('wfStart').innerText.replace(/\s+/g, ' ').trim(), btn: [...document.querySelectorAll('#wfStart button')].map((b) => b.className + '|' + b.textContent), offers: document.querySelectorAll('.wfoffer:not([hidden])').length,
      above: (() => { const c = document.getElementById('wfStart'), q = document.querySelector('#s-start .paths'); return c.previousElementSibling.className === 'lede' && !!(c.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING); })(), h: Math.round(document.getElementById('wfStart').getBoundingClientRect().height), radios: document.querySelectorAll('input[name=wfRole]').length }));
    check(a.proto === 'file:' && a.real === 'function' && a.can && a.secure, 'a page opened from file:// has the folder window (showDirectoryPicker: ' + a.real + ', secure context: ' + a.secure + ')');
    check(!a.active && a.chip === 'Work folder' && a.offers === 0, 'no work folder is set: the header says "Work folder" and no file is offered');
    check(/^Work folder \(optional\): one folder for an assessment\. Your files are found there and every result is saved in its place\. Set up a work folder$/.test(a.card) && same(a.btn, ['btn|Set up a work folder']) && a.above && a.h <= 80 && a.radios === 0,
      'the start page has one quiet line above the four paths (' + a.h + ' px), with a plain button: "' + a.card + '"');
    const au = await E(p, AUDIT);
    check(au.pri.length <= 1 && au.wide <= 0 && !au.dash, 'the start page keeps its rules (blue buttons: ' + au.pri.length + ', sideways ' + au.wide + ' px)');
    await shot(p, '1_start_none_1366');
    /* a result goes to the downloads, with the signs of 0.4.5 */
    await E(p, () => { window.__r = null; PV.save(null, [{ name: 'wf_test_labels.csv', text: 'point_id,label\nP1,Tree\n', mime: 'text/csv;charset=utf-8' }]).then((r) => { window.__r = r; }); });
    for (let i = 0; i < 100 && !lsDl().includes('wf_test_labels.csv'); i++) await sleep(100);
    check(lsDl().includes('wf_test_labels.csv') && (await toast(p)) === 'Saved: wf_test_labels.csv' && (await E(p, 'window.__r && !window.__r.folder')), 'PV.save writes to the downloads as before: "' + (await toast(p)) + '"');
    check((await E(p, 'window.__picks.length')) === 0, 'nothing asked for a folder');
    await shut(p);
    /* a browser without the folder window (Firefox, Safari) */
    p = await open('index.html', { noPicker: true });
    const n = await E(p, () => ({ can: PV.workfolder.can(), chip: !!document.getElementById('wfChip'), card: document.getElementById('wfStart').innerText.trim(), under: document.getElementById('wfStart').previousElementSibling.className, buttons: document.querySelectorAll('#wfStart button, #wfStart input').length }));
    check(!n.can && !n.chip && n.buttons === 0 && n.under === 'paths' && /^Work folder: this browser cannot give a page a folder to read and save in, so files are opened one by one and results go to your downloads\. Edge and Chrome can\.\s+Here you can work with a ready folder: a zip with the subfolders, a checklist and a guide for each, for the whole assessment or labelling only\.$/.test(n.card),
      'without the folder window: two quiet lines under the four paths say why and offer the ready folder, no button: "' + n.card.replace(/\s+/g, ' ') + '"');
    await E(p, () => PV.save(null, [{ name: 'wf_test_nopicker.csv', text: 'a\n' }]));
    for (let i = 0; i < 100 && !lsDl().includes('wf_test_nopicker.csv'); i++) await sleep(100);
    check(lsDl().includes('wf_test_nopicker.csv') && (await toast(p)) === 'Saved: wf_test_nopicker.csv', 'and results go to the downloads');
    await shot(p, '1_start_nopicker_1366');
    await shut(p);
    for (const f of ['sample.html', 'compare.html']) {
      p = await open(f, { noPicker: true });
      check(!(await E(p, '!!document.getElementById("wfChip") || !!document.getElementById("wfStart") || document.querySelectorAll(".wfoffer").length > 0')), f + ' without the folder window shows nothing of the work folder');
      await shut(p);
    }
  }

  /* ======================= 2. the folder is made ======================= */
  let MADE = '';
  if (RUN(2) || RUN(3) || RUN(4) || RUN(5) || RUN(6) || RUN(7)) {
    console.log('--- 2. the folder is made');
    let p = await open('index.html');
    /* the window closed: nothing happens */
    await E(p, () => { window.__pickName = ''; });
    await p.click('#wfStart [data-wf-setup]'); await sleep(150);
    const ch = await E(p, () => ({ text: document.getElementById('wfStart').innerText.replace(/\s+/g, ' ').trim(), radios: [...document.querySelectorAll('#wfStart input[name=wfRole]')].map((r) => r.value + (r.checked ? '*' : '')), pri: document.querySelectorAll('#wfStart .btn.pri').length }));
    check(same(ch.radios, ['coord*', 'interp']) && ch.pri === 0 && /^Work folder ?i One folder for an assessment: the page makes its subfolders, finds your files there and saves every result in its place\. The whole assessment: sample, labelling, comparison \(6 folders\) Labelling only, as an interpreter \(3 folders\) Choose or make the folder Cancel The browser asks once to let the page read and save there\. Or take the empty folder as a zip and unzip it where you want it: the whole assessment or labelling only\.$/.test(ch.text), 'the card asks which task the folder is for: "' + ch.text.slice(0, 150) + '…"');
    await shot(p, '2_start_choose_1366');
    await p.click('#wfStart [data-wf-pick]'); await sleep(400);
    check((await E(p, 'window.__picks.length')) === 1 && !(await state(p)).active && (await E(p, 'window.__ls("")')).filter((n) => /^wf_/.test(n)).length === 0, 'a closed folder window changes nothing');
    /* a folder with other things in it is asked about first */
    await E(p, () => window.__put('wf_other/thesis.docx', btoa('not a file of the page')));
    const otherSha = await E(p, 'window.__sha("wf_other/thesis.docx")');
    await E(p, () => { window.__pickName = 'wf_other'; });
    await p.click('#wfStart [data-wf-pick]'); await W(p, '!!document.querySelector("#wfStart [data-wf-yes]")'); await sleep(200);
    const ask = await E(p, () => document.getElementById('wfStart').innerText.replace(/\s+/g, ' ').trim());
    check(/^Work folder wf_other already holds 1 item\. The page would add 6 folders and their guides \(README, CHECKLIST\) to it and change nothing that is there\. Make them here Choose another folder Cancel$/.test(ask) && same(await E(p, 'window.__ls("wf_other")'), ['thesis.docx']) && !(await state(p)).active,
      'a folder that holds other things is asked about first, and nothing is made yet: "' + ask + '"');
    await shot(p, '2_start_ask_1366');
    await p.click('#wfStart [data-wf-back]'); await sleep(200);
    check(same(await E(p, 'window.__ls("wf_other")'), ['thesis.docx']) && !(await state(p)).active, 'Cancel leaves the folder as it was');
    /* the folder of a whole assessment */
    await chooseHere(p, 'wf_coord', 'coord');
    await W(p, 'PV.workfolder.state() === "on" && /^Work folder ready/.test(document.getElementById("toast").textContent)');
    const made = await E(p, 'window.__ls("wf_coord")');
    MADE = await E(p, 'window.__tree("wf_coord")');
    check(same(made, ROOTS.concat(COORD.map((d) => d + '/'))) && same(Object.keys(MADE), GUIDES(COORD)), 'the folder of a whole assessment: ' + made.join(' ') + ', and a README in every subfolder');
    check(GUIDES(COORD).every((f) => MADE[f] === sha(SRC('coord', f))), 'the guides are the files of the repository, byte for byte (' + GUIDES(COORD).length + ' files); what they say is checked in part 8');
    const card = await E(p, () => ({ text: document.getElementById('wfStart').innerText.replace(/\s+/g, ' ').trim(), open: document.querySelector('#wfStart [data-wf-tree]').getAttribute('aria-expanded'), rows: [...document.querySelectorAll('#wfStart .wftree th')].map((t) => t.textContent), chip: document.getElementById('wfChip').innerText, toast: document.getElementById('toast').textContent }));
    check(card.open === 'true' && same(card.rows, COORD.concat('README', 'CHECKLIST')) && card.chip === 'Work folder: wf_coord' && card.toast === 'Work folder ready: wf_coord. Results are saved there from now on.',
      'the structure is shown once, in eight short rows, and the header names the folder: "' + card.toast + '"');
    check(/^Work folder: wf_coord the whole assessment ?i What goes where Change the folder Stop using it map You put the classified map/.test(card.text) && /README Guide How to work with the folder\. Each folder has its own README with the details\. CHECKLIST Guide What to do in every step, and the files it needs\. Both guides are there as Markdown and as PDF\.$/.test(card.text), 'the card: "' + card.text.slice(0, 100) + '…"');
    /* the small "i" beside the title says the rest, in the words of js/help.js */
    await p.click('#wfStart .ibtn'); await sleep(200);
    const ip = await E(p, () => { const e = document.querySelector('.ipop:not([hidden])'); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
    check(/^Work folder One folder on your computer for one assessment\./.test(ip) && /never changed: a result made again with other contents is saved beside it with a number \(sample_2\.csv\)\./.test(ip) && /asks once in a visit/.test(ip), 'the info button explains it in three lines: "' + ip.slice(0, 70) + '…"');
    await p.keyboard.press('Escape'); await sleep(150);
    const au = await E(p, AUDIT);
    check(au.pri.length <= 1 && au.wide <= 0 && !au.dash, 'the start page keeps its rules with the structure open (sideways ' + au.wide + ' px)');
    await shot(p, '2_start_made_1366');
    await p.setViewport({ width: 1920, height: 1080 }); await sleep(300); await shot(p, '2_start_made_1920'); await p.setViewport({ width: 1366, height: 768 });
    /* the same folder chosen again: no question, and nothing is written again */
    await chooseHere(p, 'wf_coord', 'coord'); await sleep(300);
    check(JSON.stringify(await E(p, 'window.__tree("wf_coord")')) === JSON.stringify(MADE) && same(await E(p, 'window.__ls("wf_coord")'), made) && !(await p.$('#wfStart [data-wf-yes]')), 'a work folder chosen again is taken as it is, without a question');
    /* "Make them here" in the folder with other things: its file stays byte for byte */
    await chooseHere(p, 'wf_other', 'coord');
    await p.click('#wfStart [data-wf-yes]'); await W(p, 'PV.workfolder.name() === "wf_other"');
    check((await E(p, 'window.__sha("wf_other/thesis.docx")')) === otherSha && (await E(p, 'window.__ls("wf_other")')).length === 11, 'Make them here adds the folders beside what was there, which stays byte for byte');
    /* labelling only */
    await chooseHere(p, 'wf_interp', 'interp'); await W(p, 'PV.workfolder.name() === "wf_interp"');
    const mi = await E(p, 'window.__ls("wf_interp")'), ri = await E(p, 'window.__tree("wf_interp")');
    check(same(mi, ROOTS.concat(INTERP.map((d) => d + '/'))) && same(Object.keys(ri), GUIDES(INTERP)) && GUIDES(INTERP).every((f) => ri[f] === sha(SRC('interp', f))), 'a folder for labelling only: ' + mi.join(' ') + ', with the guides of an interpreter, byte for byte');
    const ci = await E(p, () => [...document.querySelectorAll('#wfStart .wftree th')].map((t) => t.textContent));
    check(same(ci, INTERP.concat('README', 'CHECKLIST')) && (await state(p)).role === 'interp', 'the card of an interpreter shows three folders');
    await shot(p, '2_start_interp_1366');
    /* a folder made for the other task is asked about first. A whole assessment is no folder for an interpreter */
    const cBefore = await E(p, 'window.__tree("wf_coord")'), iBefore = await E(p, 'window.__tree("wf_interp")');
    await chooseHere(p, 'wf_coord', 'interp');
    const m1 = await E(p, () => document.getElementById('wfStart').innerText.replace(/\s+/g, ' ').trim());
    check(m1 === 'Work folder wf_coord is the folder of a whole assessment. Its files name the map class of the points, so an interpreter needs another folder. Choose another folder Use it for the whole assessment Cancel' && (await state(p)).name === 'wf_interp', 'the folder of a whole assessment is not taken for labelling only: "' + m1 + '"');
    await shot(p, '2_start_notblind_1366');
    await p.click('#wfStart [data-wf-yes]'); await W(p, 'PV.workfolder.name() === "wf_coord"');
    check((await state(p)).role === 'coord' && JSON.stringify(await E(p, 'window.__tree("wf_coord")')) === JSON.stringify(cBefore), 'Use it for the whole assessment takes it as what it is, and nothing in it changes');
    /* an interpreter's folder that becomes the folder of the whole assessment keeps its guides; the new ones stand beside them */
    await chooseHere(p, 'wf_interp', 'coord');
    const m2 = await E(p, () => document.getElementById('wfStart').innerText.replace(/\s+/g, ' ').trim());
    check(m2 === 'Work folder wf_interp was made for labelling only. The page would add the folders map, sample and report and their guides to it and change nothing that is there. Add them Choose another folder Cancel', 'a folder for labelling only is asked about before it becomes one of a whole assessment: "' + m2 + '"');
    await p.click('#wfStart [data-wf-back]'); await sleep(200);
    check(JSON.stringify(await E(p, 'window.__tree("wf_interp")')) === JSON.stringify(iBefore) && same(await E(p, 'window.__ls("wf_interp")'), mi), 'Cancel leaves it as it was');
    await E(p, () => window.__put('wf_grow/README.md', btoa('notes of another program')));
    await chooseHere(p, 'wf_grow', 'interp'); await p.click('#wfStart [data-wf-yes]'); await W(p, 'PV.workfolder.name() === "wf_grow"');
    await chooseHere(p, 'wf_grow', 'coord'); await p.click('#wfStart [data-wf-yes]'); await W(p, 'PV.workfolder.name() === "wf_grow" && PV.workfolder.role() === "coord"');
    const g = await E(p, async () => { const t = (n) => window.__text('wf_grow/' + n), h = (n) => window.__sha('wf_grow/' + n); return { l: await window.__ls('wf_grow'), a: await t('README.md'), b: await h('README_2.md'), bp: await h('README_2.pdf'), c: await h('README_3.md'), cp: await h('README_3.pdf'), k: await h('CHECKLIST.md'), k2: await h('CHECKLIST_2.md'), i: await h('images/README.md'), i2: await h('images/README_2.md') }; });
    check(same(g.l, ['README.md', 'README_2.md', 'README_2.pdf', 'README_3.md', 'README_3.pdf', 'CHECKLIST.md', 'CHECKLIST.pdf', 'CHECKLIST_2.md', 'CHECKLIST_2.pdf'].concat(COORD.map((d) => d + '/'))) && g.a === 'notes of another program' && g.b === sha(SRC('interp', 'README.md')) && g.bp === sha(SRC('interp', 'README.pdf')) &&
      g.c === sha(SRC('coord', 'README.md')) && g.cp === sha(SRC('coord', 'README.pdf')) && g.k === sha(SRC('interp', 'CHECKLIST.md')) && g.k2 === sha(SRC('coord', 'CHECKLIST.md')) && g.i === sha(SRC('interp', 'images/README.md')) && g.i2 === sha(SRC('coord', 'images/README.md')),
      'a README.md that is there is never replaced: the guide takes the next free number, the same for its Markdown and its PDF (README_2, README_3)');
    /* nothing that names the map class is written into an interpreter's folder, whatever page is open */
    await chooseHere(p, 'wf_interp', 'interp'); await W(p, 'PV.workfolder.name() === "wf_interp"');
    const nb = await E(p, async () => {
      const n0 = window.__picks.length; window.__pickName = '';
      const t = await PV.tiffwrite.pick('map_ovr.tif', null, 'map'), w = await PV.workfolder.writeBlob('map', 'map_ovr.tif', new Blob(['x']));
      const r = await PV.save(null, [{ name: 'q_interp-11_sample.csv', text: 'point_id,stratum_code\nP1,10\n' }]);
      return { asked: window.__picks.length - n0, t, w, folder: !!r.folder, names: PV.workfolder.names(1), toast: document.getElementById('toast').textContent, l: await window.__ls('wf_interp') };
    });
    for (let i = 0; i < 100 && !lsDl().includes('q_interp-11_sample.csv'); i++) await sleep(100);
    check(nb.asked === 1 && nb.t === null && nb.w === null && !nb.folder && nb.names === null && same(nb.l, mi) && lsDl().includes('q_interp-11_sample.csv') && nb.toast === 'The work folder is for labelling only. Saved to your downloads instead: q_interp-11_sample.csv',
      'blind: a full sample, a report or a map never goes into the folder of an interpreter: "' + nb.toast + '"');
    /* Stop using it: forgotten, and nothing on the disk changes */
    await p.click('#wfStart [data-wf-stop]'); await W(p, '/no longer used/.test(document.getElementById("toast").textContent)');
    check(!(await state(p)).active && same(await E(p, 'window.__ls("wf_interp")'), mi) && (await toast(p)) === 'The work folder is no longer used. The folder and its files stay as they are.', 'Stop using it forgets the folder and leaves it as it is');
    /* back to the folder of the assessment; the page remembers it after a reload, on every page */
    await chooseHere(p, 'wf_coord', 'coord'); await W(p, 'PV.workfolder.name() === "wf_coord"');
    await p.reload({ timeout: 120000 }); await E(p, () => PV.workfolder.ready()); await sleep(300);
    const back = await E(p, () => ({ st: PV.workfolder.state(), name: PV.workfolder.name(), open: !!document.querySelector('#wfStart .wftree'), chip: document.getElementById('wfChip').innerText, picks: window.__picks.length }));
    check(back.st === 'on' && back.name === 'wf_coord' && !back.open && back.chip === 'Work folder: wf_coord' && back.picks === 0, 'after a reload the folder is remembered without the folder window, and the structure stays closed');
    await shut(p);
    for (const f of ['sample.html', 'compare.html']) {
      p = await open(f);
      const s = await E(p, () => ({ st: PV.workfolder.state(), chip: document.getElementById('wfChip').innerText, card: !!document.getElementById('wfStart') }));
      await p.click('#wfChip'); await sleep(200);
      const pop = await E(p, () => { const e = document.getElementById('wfPop'); if (!e) return null; const r = e.getBoundingClientRect(); return { text: e.innerText.replace(/\s+/g, ' ').trim(), in: r.left >= 0 && r.right <= innerWidth && r.top >= 0, exp: document.getElementById('wfChip').getAttribute('aria-expanded') }; });
      check(s.st === 'on' && s.chip === 'Work folder: wf_coord' && !s.card && pop && pop.in && pop.exp === 'true' && /^Work folder: wf_coord the whole assessment ?i What goes where Change the folder Stop using it$/.test(pop.text), f + ': the header names the folder and opens the same panel');
      if (f === 'sample.html') await shot(p, '2_sample_panel_1366');
      await p.keyboard.press('Escape'); await sleep(150);
      check(!(await p.$('#wfPop')) && (await E(p, 'document.activeElement.id')) === 'wfChip', f + ': Esc closes the panel and the focus goes back to the button');
      await shut(p);
    }
  }

  /* ======================= 3. sample.html ======================= */
  const MAPN = 'worldcover_2021_v200_lesvos_demo.tif';
  let SET1 = null;
  if (RUN(3)) {
    console.log('--- 3. sample.html with a work folder');
    const p = await open('sample.html');
    await E(p, () => { const t = PV.toast; window.__toasts = []; PV.toast = (m, ms) => { window.__toasts.push(m); return t(m, ms); }; });      // every message, also one that the next replaces at once
    const none = await offers(p, 'mfile');
    check(none === null, 'an empty "map" folder offers nothing');
    await E(p, (d) => window.__put('wf_coord/map/worldcover_2021_v200_lesvos_demo.tif', d), b64(DEMO + '/' + MAPN));
    await E(p, (d) => window.__put('wf_coord/map/lesvos_aoi.geojson', d), b64(DEMO + '/aoi_demo.geojson'));
    await E(p, () => window.dispatchEvent(new Event('focus')));          // the user comes back from the file manager
    await waitOffer(p, 'mfile', MAPN);
    const of = await offers(p, 'mfile');
    const inView = await E(p, () => { const a = document.getElementById('wfo-mfile').getBoundingClientRect(), b = document.querySelector('.gbox').getBoundingClientRect(); return a.top > 0 && a.bottom <= b.top && a.bottom < innerHeight; });
    check(inView && of.text === 'In your work folder (map): ' + MAPN && same(of.files, [MAPN]), 'the map put in "map" is offered by name at the head of the step, the area file is not offered as a map: "' + of.text + '"');
    const au0 = await E(p, AUDIT);
    check(au0.pri.length === 1 && au0.wide <= 0 && !au0.dash, 'step 1 keeps one blue button (' + au0.pri.join(', ') + ')');
    await shot(p, '3_sample_offer_1366');
    /* the file window of the button opens in the subfolder */
    await E(p, () => { window.showOpenFilePicker = async (o) => { window.__opens.push({ startIn: o.startIn && o.startIn.name, kind: o.startIn && o.startIn.kind, multiple: o.multiple, ext: o.types && o.types[0] && Object.values(o.types[0].accept)[0] }); throw new DOMException('The user aborted a request.', 'AbortError'); }; });
    await p.click('label[for=mfile]'); await sleep(300);
    const op = await E(p, 'window.__opens');
    check(op.length === 1 && op[0].startIn === 'map' && op[0].kind === 'directory' && op[0].multiple === false && same(op[0].ext, ['.tif', '.tiff', '.geojson', '.json', '.zip', '.gpkg']), 'Choose the map opens the file window in "map", with the file types of the button');
    /* one click uses the offered file, with its handle */
    await p.click('#wfo-mfile [data-wf-open]');
    await W(p, 'PV.smpState.map && PV.smpState.areaState === "done"', 120000); await sleep(400);
    const mp = await E(p, () => ({ name: PV.smpState.map.name, handle: !!(PV._smp.SES.handles.map && PV._smp.SES.handles.map.kind === 'file'), hname: PV._smp.SES.handles.map && PV._smp.SES.handles.map.name }));
    check(mp.name === MAPN && mp.handle && mp.hname === MAPN, 'one click opens it, and the page keeps its handle for the saved session');
    await step(p, 1); await sleep(400);
    await waitOffer(p, 'afile', 'lesvos_aoi.geojson');
    check(same((await offers(p, 'afile')).files, ['lesvos_aoi.geojson']), 'step 2 offers the polygons of "map"');
    await step(p, 3); await setVal(p, '#ntot', 40);
    await step(p, 5); await setVal(p, '#seed', 4321);
    await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || !!document.getElementById("sfew")', 180000);
    if (await p.$('#sfew')) await p.click('#sfew');
    await W(p, 'PV._smp.exportReady()', 180000); await sleep(500);
    const o1 = await E(p, () => { const o = PV.smpState.out; return { names: [o.intName, o.csvName, o.gjName, o.jsonName], rec: [o.rec.points_interpreters.name, o.rec.points_file.name, o.rec.points_geojson.name], sha: [o.rec.points_interpreters.sha256, o.rec.points_file.sha256, o.rec.points_geojson.sha256], int: o.intCsv, csv: o.csv, gj: o.geojson, json: o.json, plan: /sample\.csv/.test(o.html) && /points\.csv/.test(o.html), strata: o.rec.strata.map((s) => s.name), codes: o.rec.strata.map((s) => String(s.code)) }; });
    check(same(o1.names, ['points.csv', 'sample.csv', 'sample.geojson', 'sampling.json']) && same(o1.rec, ['points.csv', 'sample.csv', 'sample.geojson']) && o1.plan, 'in a work folder the four files have short names, and the record and the plan name them so: ' + o1.names.join(', '));
    const dl0 = lsDl();
    await p.click('#dall');
    await W(p, 'document.getElementById("toast").classList.contains("on") && /work folder/.test(document.getElementById("toast").textContent)');
    const t1 = await toast(p);
    const tree1 = await E(p, 'window.__tree("wf_coord")');
    check(t1 === 'Saved 4 files in your work folder (project, sample).', 'Download all says where: "' + t1 + '"');
    check(tree1['project/points.csv'] === sha(o1.int) && tree1['sample/sample.csv'] === sha(o1.csv) && tree1['sample/sample.geojson'] === sha(o1.gj) && tree1['sample/sampling.json'] === sha(o1.json), 'the four files are in "project" and "sample", byte for byte what the page made');
    await sleep(1200);
    check(same(lsDl(), dl0), 'and nothing went to the downloads');
    check(await E(p, () => { const b = document.getElementById('dall'); return b.classList.contains('dl-ok') && PV._smp.filesSaved(); }), 'the button shows its check mark and the page counts the four files as saved');
    await shot(p, '3_sample_saved_1366');
    await p.setViewport({ width: 1920, height: 1080 }); await sleep(300); await shot(p, '3_sample_saved_1920'); await p.setViewport({ width: 1366, height: 768 }); await sleep(200);
    SET1 = { int: o1.int, csv: o1.csv, gj: o1.gj, json: o1.json };
    /* the same result again: nothing is written */
    await sleep(300); await p.click('#dall'); await W(p, '/^Already/.test(document.getElementById("toast").textContent)');
    check(tree1['project/' + o1.rec[0]] === o1.sha[0] && tree1['sample/' + o1.rec[1]] === o1.sha[1] && tree1['sample/' + o1.rec[2]] === o1.sha[2], 'the names and checksums in the sampling record are those of the files in the folder');
    check((await toast(p)) === 'Already in your work folder: these 4 files' && JSON.stringify(await E(p, 'window.__tree("wf_coord")')) === JSON.stringify(tree1), 'a second Download all writes nothing: "' + (await toast(p)) + '"');
    /* a result made again: another seed. No file changes; the new set takes one number */
    await setVal(p, '#seed', 999);
    await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || !!document.getElementById("sfew")', 180000);
    if (await p.$('#sfew')) await p.click('#sfew');
    await W(p, 'PV._smp.exportReady() && PV.smpState.out.rec.seed === 999', 180000); await sleep(500);
    const o2 = await E(p, () => { const o = PV.smpState.out; return { names: [o.intName, o.csvName, o.gjName, o.jsonName], rec: [o.rec.points_interpreters.name, o.rec.points_file.name, o.rec.points_geojson.name], sha: [o.rec.points_interpreters.sha256, o.rec.points_file.sha256, o.rec.points_geojson.sha256], plan: /sample_2\.csv/.test(o.html) && /points_2\.csv/.test(o.html), note: document.getElementById('fnote').innerText, int: o.intCsv, csv: o.csv, gj: o.geojson, json: o.json }; });
    check(same(o2.names, ['points_2.csv', 'sample_2.csv', 'sample_2.geojson', 'sampling_2.json']) && same(o2.rec, ['points_2.csv', 'sample_2.csv', 'sample_2.geojson']) && o2.plan && /^points_2\.csv /.test(o2.note), 'another seed: the page, the record and the plan name the files of the new set before they are saved: ' + o2.names.join(', '));
    await E(p, () => { window.__toasts = []; const b = document.getElementById('dall'); b.click(); b.click(); });      // two quick clicks save once
    await W(p, 'window.__toasts.length === 2');
    const t2 = await E(p, 'window.__toasts[0]'), t2b = await E(p, 'window.__toasts[1]'), tree2 = await E(p, 'window.__tree("wf_coord")');
    check(tree2['project/' + o2.rec[0]] === o2.sha[0] && tree2['sample/' + o2.rec[1]] === o2.sha[1] && tree2['sample/' + o2.rec[2]] === o2.sha[2], 'the record of the second set names the files of the second set, with their checksums');
    check(t2 === 'Saved 4 files in your work folder (project, sample) with the number 2. The files that were there were kept.', 'a new sample with another seed is saved beside the first: "' + t2 + '"');
    check(Object.keys(tree1).every((k) => tree2[k] === tree1[k]), 'every file that was in the folder is byte for byte the same (' + Object.keys(tree1).length + ' files compared by SHA-256)');
    check(tree2['project/points_2.csv'] === sha(o2.int) && tree2['sample/sample_2.csv'] === sha(o2.csv) && tree2['sample/sample_2.geojson'] === sha(o2.gj) && tree2['sample/sampling_2.json'] === sha(o2.json) && Object.keys(tree2).length === Object.keys(tree1).length + 4 && o2.int !== o1.int,
      'the new set is whole under one number, and two quick clicks saved it once: points_2.csv, sample_2.csv, sample_2.geojson, sampling_2.json');
    check(t2b === 'Already in your work folder: these 4 files', 'the second of two quick clicks finds the files there: "' + t2b + '"');
    await sleep(300); await p.click('#djson'); await W(p, 'window.__toasts.length === 3');
    check((await toast(p)) === 'Already in your work folder: sample/sampling_2.json' && Object.keys(await E(p, 'window.__tree("wf_coord")')).length === Object.keys(tree2).length, 'a single file of that set is found there: "' + (await toast(p)) + '"');
    /* blind: nothing in "project" names the map class of a point */
    const proj = await E(p, async () => { const out = {}; for (const n of (await window.__ls('wf_coord/project')).filter((f) => !/^README/.test(f))) out[n] = await window.__text('wf_coord/project/' + n); return out; });
    const head = (t) => t.split(/\r?\n/)[0];
    const leaks = Object.keys(proj).filter((n) => /stratum/i.test(proj[n]) || o1.strata.some((s) => proj[n].includes(s)) || head(proj[n]) !== 'point_id,x,y,crs,backup,group,order');
    const full = await E(p, 'window.__text("wf_coord/sample/sample.csv")');
    check(same(Object.keys(proj), ['points.csv', 'points_2.csv']) && !leaks.length && /stratum_code,stratum_name/.test(head(full)) && o1.strata.some((s) => full.includes(s)),
      'blind: "project" holds only the points for interpreters (no stratum column, none of the ' + o1.strata.length + ' class names); the files that name the map class are in "sample"');
    /* the points are those of the page without a work folder, byte for byte; the long names come back */
    await p.click('#wfChip'); await sleep(200); await p.click('#wfPop [data-wf-stop]');
    await W(p, '!PV.workfolder.active() && PV.smpState.out && PV.smpState.out.wf === 0'); await sleep(300);
    const o3 = await E(p, () => { const o = PV.smpState.out; return { names: [o.intName, o.csvName, o.gjName, o.jsonName], int: o.intCsv, csv: o.csv, gj: o.geojson }; });
    const stem = MAPN.replace(/\.tif$/, '');
    check(same(o3.names, [stem + '_sample_interpreters.csv', stem + '_sample.csv', stem + '_sample.geojson', stem + '_sampling.json']) && o3.int === o2.int && o3.csv === o2.csv && o3.gj === o2.gj,
      'without the work folder the same draw has the names of 0.4.8 and the same three points files, byte for byte');
    check((await offers(p, 'mfile')) === null && (await E(p, 'document.querySelectorAll(".wfoffer:not([hidden])").length')) === 0, 'and no file is offered any more');
    await E(p, () => { window.__pickName = 'wf_coord'; return PV.workfolder.choose('coord'); }); await W(p, 'PV.workfolder.state() === "on" && PV.smpState.out.wf === 2');
    check((await E(p, 'PV.smpState.out.csvName')) === 'sample_2.csv' && (await E(p, 'PV._smp.filesSaved()')), 'the folder chosen again: the short names again, those of the set that is there, still counted as saved');
    /* the first seed again: its files are there, so the first names come back and nothing new is written */
    await setVal(p, '#seed', 4321); await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || !!document.getElementById("sfew")', 180000);
    if (await p.$('#sfew')) await p.click('#sfew');
    await W(p, 'PV._smp.exportReady() && PV.smpState.out.rec.seed === 4321', 180000);
    check((await E(p, 'PV.smpState.out.csv')) === SET1.csv && (await E(p, 'PV.smpState.out.csvName')) === 'sample_3.csv', 'the first seed gives the first points again, byte for byte; its record has a new time, so the set would be number 3 and nothing is replaced');
    await shut(p);
  }

  /* ======================= 4. index.html ======================= */
  if (RUN(4)) {
    console.log('--- 4. index.html with a work folder');
    let p = await open('index.html');
    await E(p, (a, b, c) => Promise.all([window.__put('wf_coord/images/landsat9_c2l2_lesvos_demo.tif', a), window.__put('wf_coord/project/points_demo_wgs84.geojson', b), window.__put('wf_coord/project/classes_demo.json', c)]),
      b64(DEMO + '/landsat9_c2l2_lesvos_demo.tif'), b64(DEMO + '/points_demo_wgs84.geojson'), b64(DEMO + '/classes_demo.json'));
    await E(p, () => window.dispatchEvent(new Event('focus')));          // the user comes back from the file manager
    await p.click('#pathCoord'); await W(p, 'document.querySelector("#s-setup.on")');
    await waitOffer(p, 'rfile', 'landsat9_c2l2_lesvos_demo.tif');
    const r = await offers(p, 'rfile');
    check(r.text === 'In your work folder (images): landsat9_c2l2_lesvos_demo.tif', 'step 1 offers the image of "images": "' + r.text + '"');
    const au = await E(p, AUDIT);
    check(au.pri.length <= 1 && au.wide <= 0 && !au.dash, 'step 1 keeps its rules (blue buttons: ' + au.pri.length + ')');
    await shot(p, '4_index_raster_offer_1366');
    await E(p, () => { window.showOpenFilePicker = async (o) => { window.__opens.push({ startIn: o.startIn && o.startIn.name }); throw new DOMException('The user aborted a request.', 'AbortError'); }; });
    await p.click('#rdrop label.btn'); await sleep(300);
    check(same((await E(p, 'window.__opens')).map((x) => x.startIn), ['images']), 'Choose file opens the file window in "images"');
    await p.click('#wfo-rfile [data-wf-open]'); await W(p, 'PV.state.R', 120000); await sleep(300);
    check(await E(p, 'PV.state.R.name === "landsat9_c2l2_lesvos_demo.tif" && !!PV.state.handles.raster && PV.state.handles.raster.kind === "file"'), 'one click opens the image, with its handle');
    await step(p, 2); await waitOffer(p, 'pfile', 'points_demo_wgs84.geojson');
    const pf = await offers(p, 'pfile');
    check(pf.files.includes('points_demo_wgs84.geojson') && !pf.files.some((n) => /class|_project/.test(n)) && /^In your work folder \(project\):/.test(pf.text), 'step 3 offers the points files of "project", not the class list: ' + pf.files.join(', '));
    /* two versions of one result: the last one is named, the earlier one is one click behind it */
    if (await E(p, 'window.__ls("wf_coord/project")').then((l) => l.includes('points_2.csv'))) {
      check(pf.files.includes('points_2.csv') && !pf.files.includes('points.csv') && / 1 earlier version$/.test(pf.text), 'of points.csv and points_2.csv the last one is offered: "' + pf.text + '"');
      await shot(p, '4_index_points_offer_1366');
      await p.click('#wfo-pfile [data-wf-older]'); await sleep(300);
      const po = await offers(p, 'pfile');
      check(po.files.includes('points.csv') && /hide the earlier version$/.test(po.text), 'the earlier version shows when it is asked for');
      await p.click('#wfo-pfile [data-wf-older]'); await sleep(300);
      check(!(await offers(p, 'pfile')).files.includes('points.csv'), 'and goes again');
    }
    await E(p, () => [...document.querySelectorAll('#wfo-pfile [data-wf-open]')].find((b) => b.textContent === 'points_demo_wgs84.geojson').click());
    await W(p, 'PV.state.built && PV.state.P && PV.state.P.name === "points_demo_wgs84.geojson"'); await sleep(300);
    check(await E(p, '!!PV.state.handles.points && PV.state.handles.points.name === "points_demo_wgs84.geojson"'), 'one click opens the points, with their handle');
    await step(p, 3); await W(p, 'PV.state.check.state === "done"', 120000);
    await step(p, 4); await waitOffer(p, 'cfile', 'classes_demo.json');
    const cf = await offers(p, 'cfile');
    check(cf.files[0] === 'classes_demo.json' && cf.files.slice(1).every((n) => /^sampling(_\d+)?\.json$/.test(n)) && cf.files.length <= 2, 'step 5 offers the class list first, then the sampling record for the names of its classes, and nothing else of "sample": ' + cf.files.join(', '));
    await p.click('#wfo-cfile [data-wf-open]'); await W(p, 'PV.state.classes.length >= 2'); await sleep(300);
    check((await E(p, 'PV.state.classes.length')) >= 2, 'one click loads the classes (a plain file button takes the file as a chosen one)');
    await step(p, 5); await W(p, 'PV.state.stretchState !== "running" && !!PV.state.stretch', 120000); await sleep(300);
    await p.click('#psave'); await W(p, '/work folder/.test(document.getElementById("toast").textContent)');
    const tp = await toast(p);
    check(tp === 'Saved in your work folder: project/points_demo_wgs84_project.json' && (await E(p, 'window.__ls("wf_coord/project")')).includes('points_demo_wgs84_project.json'), 'Save project file: "' + tp + '"');
    await sleep(300); await p.click('#psave'); await sleep(900);
    check((await toast(p)) === 'Already in your work folder: project/points_demo_wgs84_project.json' && !(await E(p, 'window.__ls("wf_coord/project")')).some((n) => /_project_2/.test(n)), 'the same project saved again makes no second file, although its text holds the time');
    /* labels: exported, labelled on, exported again */
    await p.type('#iid', 'interp-01'); await sleep(300);
    await p.click('#startBtn'); await W(p, LABELLING); await label(p, '1');
    const lh = await E(p, () => { const c = document.getElementById('wfChip').getBoundingClientRect(), h = document.querySelector('header.app').getBoundingClientRect(); return { in: c.right <= innerWidth && c.bottom <= h.bottom, h: Math.round(h.height), offers: document.querySelectorAll('#s-label .wfoffer').length, wide: document.documentElement.scrollWidth - innerWidth }; });
    check(lh.in && lh.h <= 74 && !lh.offers && lh.wide <= 0, 'the labelling screen gets nothing but the button in the header (' + lh.h + ' px high as before)');
    await shot(p, '4_label_1366');
    await E(p, 'document.querySelector("#s-label .rail [data-go=done]").click()'); await sleep(300);
    await p.click('#dlall'); await W(p, '/labels/.test(document.getElementById("toast").textContent) && /^Saved/.test(document.getElementById("toast").textContent)');
    const tl = await toast(p), L1 = await E(p, 'window.__tree("wf_coord/labels")'), stemL = 'points_demo_wgs84_interp-01';
    check(tl === 'Saved 2 files in your work folder (labels).' && same(NOGUIDE(Object.keys(L1)), [stemL + '_labels.csv', stemL + '_record.json']), 'the labels and the record of an interpreter go to "labels": "' + tl + '"');
    await shot(p, '4_export_1366');
    await p.click('#s-done [data-go="label"]'); await W(p, LABELLING); await label(p, '2');
    await E(p, 'document.querySelector("#s-label .rail [data-go=done]").click()'); await sleep(300);
    await p.click('#dlall'); await W(p, '/with the number 2/.test(document.getElementById("toast").textContent)');
    const L2 = await E(p, 'window.__tree("wf_coord/labels")');
    check(Object.keys(L1).every((k) => L2[k] === L1[k]) && same(Object.keys(L2), Object.keys(L1).concat([stemL + '_labels_2.csv', stemL + '_record_2.json'])) && L2[stemL + '_labels_2.csv'] !== L1[stemL + '_labels.csv'], 'labelled on and exported again: the first two files are byte for byte the same, the new ones stand beside them with the number 2');
    await E(p, "PV.go('setup')"); await sleep(300); await step(p, 5);
    /* every kind of result in its subfolder */
    const where = await E(p, async () => (await PV.save(null, ['m_s_interp-01_labels.csv', 'm_s_interp-01_record.json', 'm_s_ai-opus-5-5_trace.jsonl', 'point-verification_assistant_trace.jsonl', 'm_decided-x_decisions.json', 'm_2026-12-23_ACCURACY_REPORT.html', 'm_2026-12-23_TABLES_DRAFT.csv', 'm_2026-12-23_DISAGREEMENTS.csv',
      'm_2026-12-23_ACCURACY_REPORT.md', 'm_aoi.gpkg', 'm_2026-12-23_ACCURACY_REPORT_DRAFT.html', 'm_sample_interpreters.csv', 'm_sample.csv', 'm_sample.geojson', 'm_sampling.json', 'notes.txt'].map((name) => ({ name, text: 'test ' + name })))).where);
    check(same(where, ['labels/m_s_interp-01_labels.csv', 'labels/m_s_interp-01_record.json', 'labels/m_s_ai-opus-5-5_trace.jsonl', 'labels/point-verification_assistant_trace.jsonl', 'labels/decided-x_decisions.json', 'report/accuracy_report.html', 'report/tables_draft.csv',
      'report/disagreements.csv', 'report/accuracy_report.md', 'map/aoi.gpkg', 'report/accuracy_report_draft.html', 'project/m_sample_interpreters.csv', 'sample/m_sample.csv', 'sample/m_sample.geojson', 'sample/m_sampling.json', 'notes.txt']), 'every kind of result goes to its subfolder, a report, an area and decisions under a short name (16 names)');
    /* step 6, labels from another computer: one click brings the labels of an interpreter with their record */
    await E(p, async () => { for (const n of ['points_interp-07_labels.csv', 'points_interp-07_labels_2.csv', 'points_interp-07_record.json', 'points_interp-07_record_2.json']) await window.__put('wf_coord/labels/' + n, btoa('x')); });
    await E(p, () => { const l = document.querySelector('#s-setup details.imp, #s-setup details:not([open]) #limp'); const d = l && l.closest('details'); if (d) d.open = true; window.dispatchEvent(new Event('focus')); });
    await waitOffer(p, 'limp', 'points_interp-07_labels_2.csv');
    const li = await offers(p, 'limp');
    check(li.files.includes('points_interp-07_labels_2.csv') && !li.files.some((n) => /record|labels\.csv$/.test(n) && /interp-07/.test(n)) && /points_interp-07_labels_2\.csv ?\+ record/.test(li.text), 'step 6 offers the last labels of each interpreter, each with its record: "' + li.text + '"');
    await E(p, () => [...document.querySelectorAll('#wfo-limp [data-wf-open]')].find((b) => b.textContent === 'points_interp-07_labels_2.csv').click()); await sleep(600);
    check(same(await E(p, '(PV.state.importFiles || []).map((f) => f.name)'), ['points_interp-07_labels_2.csv', 'points_interp-07_record_2.json']), 'one click hands both files to the page');
    /* the large copy of 0.4.8 goes to the folder without a second question; a name that is taken is never reused */
    const big = await E(p, async () => {
      const n0 = window.__picks.length, a = await PV.tiffwrite.pick('big_copy.tif', null, 'images'), b = await PV.tiffwrite.pick('big_copy.tif', null, 'images'), c = await PV.tiffwrite.pick('map_ovr.tif', null, 'map');
      const out = { asked: window.__picks.length - n0, names: [a.handle.name, b.handle.name, c.handle.name], dirs: [a.dir.name, b.dir.name, c.dir.name] };
      for (const t of [a, b, c]) await PV.tiffwrite.discard(t);
      const w1 = await PV.workfolder.writeBlob('images', 'small_copy.tif', new Blob([new Uint8Array([73, 73, 42, 0])])), w2 = await PV.workfolder.writeBlob('images', 'small_copy.tif', new Blob([new Uint8Array([1, 2, 3])]));
      out.small = [w1.where, w2.where, (await w1.handle.getFile()).size, (await w2.handle.getFile()).size];
      return out;
    });
    check(big.asked === 0 && same(big.names, ['big_copy.tif', 'big_copy_2.tif', 'map_ovr.tif']) && same(big.dirs, ['images', 'images', 'map']), 'a large copy begins in "images" or "map" without the folder window, under a free name: ' + big.names.join(', '));
    check(JSON.stringify(big.small) === JSON.stringify(['images/small_copy.tif', 'images/small_copy_2.tif', 4, 3]), 'a copy held in memory is written there too, and never over a file: ' + big.small.slice(0, 2).join(', '));
    /* "Build overviews": the copy goes into "images", the page goes on with it, the original stays as it is */
    await E(p, "PV.go('start')"); await E(p, (d) => window.__put('wf_coord/images/plain_rgb.tif', d), plainTif().toString('base64'));
    await E(p, () => { window.dispatchEvent(new Event('focus')); }); await p.click('#pathCoord'); await step(p, 0);
    const openPlain = async () => { await waitOffer(p, 'rfile', 'plain_rgb.tif'); await E(p, () => [...document.querySelectorAll('#wfo-rfile [data-wf-open]')].find((b) => b.textContent === 'plain_rgb.tif').click()); await W(p, 'PV.state.R && PV.state.R.name === "plain_rgb.tif" && !!document.querySelector("[data-pv-ovr]")', 120000); await sleep(300); };
    await openPlain();
    const s0 = await E(p, 'window.__sha("wf_coord/images/plain_rgb.tif")'), dl4 = lsDl(), pk = await E(p, 'window.__picks.length');
    await p.click('[data-pv-ovr]'); await W(p, 'PV.state.R && /_ovr/.test(PV.state.R.name) && !PV.overviews._UI.busy', 120000);
    const o4 = await E(p, async () => ({ toast: document.getElementById('toast').textContent, name: PV.state.R.name, n: PV.state.R.ovr.length, h: PV.state.handles.raster && PV.state.handles.raster.name, l: await window.__ls('wf_coord/images'), line: document.getElementById('stepBody').innerText.includes('Copy of plain_rgb.tif with overviews, where you saved it.') }));
    check(o4.toast === 'Saved images/plain_rgb_ovr.tif in your work folder. The page uses it now.' && o4.name === 'plain_rgb_ovr.tif' && o4.h === 'plain_rgb_ovr.tif' && o4.n > 0 && o4.line && o4.l.includes('plain_rgb_ovr.tif'), 'Build overviews saves its copy in "images" and the page keeps its handle: "' + o4.toast + '"');
    await E(p, () => { PV.tiffwrite.STREAM_FROM = 0; }); await openPlain();        // as for a large file: written to the disk piece by piece
    await p.click('[data-pv-ovr]'); await W(p, 'PV.state.R && PV.state.R.name === "plain_rgb_ovr_2.tif" && !PV.overviews._UI.busy', 120000);
    const o5 = await E(p, async () => { PV.tiffwrite.STREAM_FROM = null; return { toast: document.getElementById('toast').textContent, a: await window.__sha('wf_coord/images/plain_rgb_ovr.tif'), n: PV.state.R.ovr.length }; });
    check(o5.toast === 'Saved images/plain_rgb_ovr_2.tif in your work folder. The page uses it now.' && o5.n > 0 && (await E(p, 'window.__picks.length')) === pk, 'a large copy, written piece by piece, goes there too without the folder window, beside the first: "' + o5.toast + '"');
    check((await E(p, 'window.__sha("wf_coord/images/plain_rgb.tif")')) === s0 && same(lsDl(), dl4), 'the original is byte for byte as it was, and nothing went to the downloads');
    await E(p, () => window.dispatchEvent(new Event('focus'))); await waitOffer(p, 'rfile', 'plain_rgb_ovr_2.tif');
    check(/plain_rgb_ovr\.tif ?copy with overviews/.test((await offers(p, 'rfile')).text), 'a copy is named as one beside the original, whose name it shares');
    await shot(p, '4_index_copy_offer_1366');
    await shut(p);
    /* the start page offers the project file of the folder */
    p = await open('index.html');
    await waitOffer(p, 'projFile', 'points_demo_wgs84_project.json');
    const pj = await offers(p, 'projFile');
    check(/^Project file in it: points_demo_wgs84_project\.json$/.test(pj.text), 'the card of the start page offers the project file: "' + pj.text + '"');
    await shot(p, '4_start_project_offer_1366');
    await p.click('#wfo-projFile [data-wf-open]'); await W(p, 'document.querySelector("#s-setup.on")'); await sleep(300);
    check(await E(p, '!!PV.state.resume && PV.state.resume.project.points.name === "points_demo_wgs84.geojson"'), 'one click opens the project');
    /* the same work as an interpreter: a folder for labelling only, with the files the coordinator gave */
    await E(p, async () => { const o = await window.__dirAt('wf_given', true); for (const [k, n] of [['images', 'landsat9_c2l2_lesvos_demo.tif'], ['project', 'points_demo_wgs84.geojson'], ['project', 'points_demo_wgs84_project.json']]) {
      const d = await o.getDirectoryHandle(k, { create: true }), w = await (await d.getFileHandle(n, { create: true })).createWritable(); await w.write(await window.__file('wf_coord/' + k + '/' + n)); await w.close(); }
      localStorage.removeItem('pv1:browser'); });                              // another computer: the project is not one of this browser
    await shut(p);
    p = await open('index.html');
    await chooseHere(p, 'wf_given', 'interp'); await p.click('#wfStart [data-wf-yes]'); await W(p, 'PV.workfolder.name() === "wf_given" && PV.workfolder.role() === "interp"');
    await waitOffer(p, 'projFile', 'points_demo_wgs84_project.json'); await p.click('#wfo-projFile [data-wf-open]'); await W(p, 'document.querySelector("#s-setup.on") && PV.state.role === "interp"');
    await waitOffer(p, 'rfile', 'landsat9_c2l2_lesvos_demo.tif'); await shot(p, '4_interp_raster_1366');
    await p.click('#wfo-rfile [data-wf-open]'); await W(p, 'PV.state.R', 120000); await sleep(300);
    await step(p, 2); await waitOffer(p, 'pfile', 'points_demo_wgs84.geojson');
    check(same((await offers(p, 'pfile')).files, ['points_demo_wgs84.geojson']), 'an interpreter opens the project file, the image and the points with one click each');
    await p.click('#wfo-pfile [data-wf-open]'); await W(p, 'PV.state.built', 120000); await step(p, 3); await W(p, 'PV.state.check.state === "done"', 120000);
    await step(p, 5); await p.click('#iid', { count: 3 }); await p.type('#iid', 'interp-02'); await sleep(300);
    await p.click('#startBtn'); await W(p, LABELLING); await label(p, '1');
    await E(p, 'document.querySelector("#s-label .rail [data-go=done]").click()'); await sleep(300);
    await p.click('#dlall'); await W(p, '/^Saved 2 files in your work folder/.test(document.getElementById("toast").textContent)');
    const gv = Object.keys(await E(p, 'window.__tree("wf_given")'));
    check(same(NOGUIDE(gv), ['images/landsat9_c2l2_lesvos_demo.tif', 'project/points_demo_wgs84.geojson', 'project/points_demo_wgs84_project.json', 'labels/points_demo_wgs84_interp-02_labels.csv', 'labels/points_demo_wgs84_interp-02_record.json']) && same(await E(p, 'window.__ls("wf_given")'), ROOTS.concat(INTERP.map((d) => d + '/'))),
      'and finds the two files to send back in "labels"; the folder has no map, sample or report');
    await E(p, () => { window.__pickName = 'wf_coord'; return PV.workfolder.choose('coord'); }); await W(p, 'PV.workfolder.name() === "wf_coord"');
    await shut(p);
  }

  /* ======================= 5. one permission ======================= */
  if (RUN(5)) {
    console.log('--- 5. one question for the whole folder');
    let p = await open('index.html');
    await E(p, (a, b) => Promise.all([window.__put('wf_coord/images/landsat9_c2l2_lesvos_demo.tif', a), window.__put('wf_coord/project/points_demo_wgs84.geojson', b)]), b64(DEMO + '/landsat9_c2l2_lesvos_demo.tif'), b64(DEMO + '/points_demo_wgs84.geojson'));
    await E(p, () => { try { localStorage.removeItem('pv1:sess:setup'); } catch (e) { /* none */ } window.dispatchEvent(new Event('focus')); });
    await p.click('#pathCoord'); await W(p, 'document.querySelector("#s-setup.on")');
    await waitOffer(p, 'rfile', 'landsat9_c2l2_lesvos_demo.tif'); await p.click('#wfo-rfile [data-wf-open]'); await W(p, 'PV.state.R', 120000);
    await step(p, 2); await waitOffer(p, 'pfile', 'points_demo_wgs84.geojson');
    await E(p, () => [...document.querySelectorAll('#wfo-pfile [data-wf-open]')].find((b) => b.textContent === 'points_demo_wgs84.geojson').click());
    await W(p, 'PV.state.built'); await sleep(1500);                    // the setup is kept in the browser, with the two handles
    await W(p, '(PV.session.list("setup")[0] || {}).id'); await sleep(600);
    /* a new visit: the folder waits for its one question */
    await E(p, () => localStorage.setItem('__wfLock', '1'));
    await p.reload({ timeout: 120000 }); await E(p, () => PV.workfolder.ready()); await sleep(400);
    const lk = await E(p, () => ({ st: PV.workfolder.state(), active: PV.workfolder.active(), chip: document.getElementById('wfChip').innerText.trim(), dot: !!document.querySelector('#wfChip .wfdot'), card: document.getElementById('wfStart').innerText.replace(/\s+/g, ' ').trim(), asked: window.__asked }));
    check(lk.st === 'locked' && lk.active && lk.dot && /Not connected in this visit\. Connect it The browser asks once, for the whole folder\./.test(lk.card) && lk.asked.dir === 0, 'after a reload the folder is remembered and waits: "Not connected in this visit. Connect it"');
    await shot(p, '5_start_locked_1366');
    /* the file windows open in the subfolder while the folder waits, without its question */
    await p.click('#pathCoord'); await W(p, 'document.querySelector("#s-setup.on")'); await sleep(400);
    await E(p, () => { window.__realOpen = window.showOpenFilePicker; window.showOpenFilePicker = async (o) => { window.__opens.push(o.startIn && o.startIn.name); throw new DOMException('The user aborted a request.', 'AbortError'); }; });
    await p.click('#rdrop label.btn'); await sleep(300);
    check(same(await E(p, 'window.__opens'), ['images']) && (await E(p, 'window.__asked.dir')) === 0 && (await state(p)).state === 'locked', 'the file window opens in "images" also while the folder waits, and nothing is asked for it');
    await p.click('#brand'); await W(p, 'document.querySelector("#s-start.on")'); await sleep(300);
    /* the saved setup comes back: one question for the folder, none per file */
    await p.click('#setupCard [data-setup-go]'); await W(p, 'document.querySelector("#s-setup.on")');
    await W(p, 'PV.state.R && PV.state.P && PV.state.built', 120000); await sleep(500);
    const as = await E(p, '({ a: window.__asked, st: PV.workfolder.state(), r: PV.state.R.name, pt: PV.state.P.name })');
    check(as.a.dir === 1 && as.a.file === 0 && as.st === 'on' && as.r === 'landsat9_c2l2_lesvos_demo.tif' && as.pt === 'points_demo_wgs84.geojson', 'Continue setup brings both files back with one question for the folder and none per file (folder ' + as.a.dir + ', files ' + as.a.file + ')');
    /* the same without a work folder: one question per file, as in 0.4.8 */
    await sleep(1500);
    await E(p, () => PV.workfolder.forget()); await sleep(300);
    await p.reload({ timeout: 120000 }); await E(p, () => PV.workfolder.ready()); await sleep(400);
    await p.click('#setupCard [data-setup-go]'); await W(p, 'document.querySelector("#s-setup.on")');
    await W(p, 'PV.state.R && PV.state.P && PV.state.built', 120000); await sleep(500);
    const an = await E(p, 'window.__asked');
    check(an.dir === 0 && an.file === 2, 'without a work folder the same setup asks once per file (files ' + an.file + ')');
    /* a save while the folder waits asks inside the click, once; a refused folder falls back to the downloads and says so */
    await E(p, () => { window.__pickName = 'wf_coord'; localStorage.removeItem('__wfLock'); return PV.workfolder.choose('coord'); }); await W(p, 'PV.workfolder.state() === "on"');
    await E(p, () => localStorage.setItem('__wfLock', '1'));
    await p.reload({ timeout: 120000 }); await E(p, () => PV.workfolder.ready()); await sleep(400);
    const sv = await E(p, async () => { const r = await PV.save(null, [{ name: 'q_interp-09_labels.csv', text: 'one question\n' }]); return { r, asked: window.__asked, st: PV.workfolder.state(), toast: document.getElementById('toast').textContent }; });
    check(sv.asked.dir === 1 && sv.st === 'on' && sv.r.folder && sv.toast === 'Saved in your work folder: labels/q_interp-09_labels.csv', 'a save in a new visit asks once and writes into the folder: "' + sv.toast + '"');
    await E(p, () => localStorage.setItem('__wfLock', 'deny'));
    await p.reload({ timeout: 120000 }); await E(p, () => PV.workfolder.ready()); await sleep(400);
    const dn0 = lsDl();
    await E(p, () => { PV.save(null, [{ name: 'q_interp-10_labels.csv', text: 'refused\n' }]); });
    for (let i = 0; i < 100 && !lsDl().includes('q_interp-10_labels.csv'); i++) await sleep(100);
    const dn = await E(p, '({ toast: document.getElementById("toast").textContent, st: PV.workfolder.state(), there: null })');
    check(lsDl().includes('q_interp-10_labels.csv') && lsDl().length === dn0.length + 1 && dn.st === 'locked' && dn.toast === 'The work folder is not connected. Saved to your downloads instead: q_interp-10_labels.csv' && !(await E(p, 'window.__ls("wf_coord/labels")')).includes('q_interp-10_labels.csv'),
      'a refused folder: the file goes to the downloads and the page says so: "' + dn.toast + '"');
    await p.click('#pathCoord'); await W(p, 'document.querySelector("#s-setup.on")'); await sleep(600);
    const lo = await E(p, () => { const e = document.getElementById('wfo-rfile'); return e && !e.hidden ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
    check(lo === 'Your work folder wf_coord is not connected in this visit. Connect it', 'under a file button the waiting folder is one line: "' + lo + '"');
    await E(p, () => localStorage.setItem('__wfLock', '1'));
    await p.click('#wfo-rfile [data-wf-connect]'); await W(p, 'PV.workfolder.state() === "on"'); await waitOffer(p, 'rfile', 'landsat9_c2l2_lesvos_demo.tif');
    check(true, 'Connect it opens the folder and the files are offered');
    await E(p, () => { localStorage.removeItem('__wfLock'); localStorage.removeItem('pv1:sess:setup'); });
    /* a subfolder the user removed is made again; a folder that is gone is said, and the file goes to the downloads */
    await E(p, async () => { window.__pickName = 'wf_gone'; await PV.workfolder.choose('coord'); }); await W(p, 'PV.workfolder.name() === "wf_gone" && PV.workfolder.state() === "on"');
    const rm = await E(p, async () => { await (await window.__dirAt('wf_gone')).removeEntry('labels', { recursive: true }); const r = await PV.save(null, [{ name: 'q_interp-12_labels.csv', text: 'x\n' }]); return { w: r.where, l: await window.__ls('wf_gone/labels') }; });
    check(rm.w && rm.w[0] === 'labels/q_interp-12_labels.csv' && same(rm.l, ['q_interp-12_labels.csv']), 'a subfolder that was removed meanwhile is made again and the file is saved in it');
    /* the browser refuses to remove a private folder for a moment after a file in it was written: tried again, for 5 s at most */
    await E(p, async () => { for (let k = 0; ; k++) { try { await (await window.__root()).removeEntry('wf_gone', { recursive: true }); break; } catch (e) { if (k >= 50 || e.name !== 'InvalidModificationError') throw e; console.log('wf_gone is busy, try ' + (k + 1)); await new Promise((r) => setTimeout(r, 100)); } } PV.save(null, [{ name: 'q_interp-13_labels.csv', text: 'y\n' }]); });
    for (let i = 0; i < 100 && !lsDl().includes('q_interp-13_labels.csv'); i++) await sleep(100);
    const gn = await E(p, () => { document.getElementById('wfChip').click(); return { toast: document.getElementById('toast').textContent, panel: document.getElementById('wfPop').innerText.replace(/\s+/g, ' ').trim(), dot: !!document.querySelector('#wfChip .wfdot') }; });
    check(lsDl().includes('q_interp-13_labels.csv') && gn.toast === 'The work folder is not where it was. Saved to your downloads instead: q_interp-13_labels.csv' && gn.dot && /This folder is not where it was: moved, renamed, or on a drive that is not connected\. Choose it again/.test(gn.panel), 'a folder that is gone: "' + gn.toast + '", and the panel says what to do');
    await E(p, async () => { window.__pickName = 'wf_coord'; await PV.workfolder.choose('coord'); }); await W(p, 'PV.workfolder.name() === "wf_coord"');
    check(await E(p, '!PV.workfolder._ST.gone && !document.querySelector("#wfChip .wfdot")'), 'choosing the folder again clears it');
    await shut(p);
  }

  /* ======================= 6. compare.html ======================= */
  if (RUN(6)) {
    console.log('--- 6. compare.html with a work folder');
    const p = await open('compare.html');
    await E(p, () => { window.__pickName = 'wf_cmp'; return PV.workfolder.choose('coord'); }); await W(p, 'PV.workfolder.name() === "wf_cmp"');
    const L = ['synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'];
    await E(p, (m, l, names) => Promise.all([window.__put('wf_cmp/map/worldcover_2021_v200_lesvos_demo.tif', m)].concat(names.map((n, i) => window.__put('wf_cmp/labels/' + n, l[i])))), b64(DEMO + '/' + MAPN), L.map((n) => b64(DEMO + '/' + n)), L);
    await E(p, () => window.dispatchEvent(new Event('focus')));
    await waitOffer(p, 'mfile', MAPN);
    await p.click('#wfo-mfile [data-wf-open]'); await W(p, 'PV._cmp.S.map', 120000); await sleep(300);
    check(await E(p, (n) => PV._cmp.S.map.name === n, MAPN), 'step 1 offers the map of "map" and one click opens it');
    await step(p, 1); await waitOffer(p, 'lfile', L[0]);
    const lf = await offers(p, 'lfile');
    check(/^In your work folder \(labels, sample\): all 4 files synthetic_labels_interp-[AB]\.csv ?\+ record synthetic_labels_interp-[AB]\.csv ?\+ record$/.test(lf.text) && same(lf.files, L.slice(0, 2)), 'step 2 offers the labels of "labels", each with its record: "' + lf.text + '"');
    await shot(p, '6_compare_offer_1366');
    await p.click('#wfo-lfile [data-wf-all]'); await W(p, 'PV._cmp.S.labels.length === 2', 60000); await sleep(500);
    check(await E(p, 'PV._cmp.S.labels.length === 2 && PV._cmp.S.labels.every((l) => !!l.record)'), '"all 4" adds the two interpreters with their records');
    await step(p, 2); await W(p, 'PV._cmp.S.sample.state === "done"', 120000);
    await step(p, 3); await p.click('#confirmMap'); await sleep(300);
    await step(p, 4); await p.click('#dstrat'); await W(p, '!!PV._cmp.S.areas', 60000); await sleep(300);
    await step(p, 5); await W(p, 'PV.cmpState.html', 120000); await sleep(600);
    const names = await E(p, 'Object.values(PV._cmp.reportFiles()).map((f) => f.name)');
    await p.click('#rall'); await W(p, '/work folder/.test(document.getElementById("toast").textContent)');
    const tr = await toast(p), rep = await E(p, 'window.__ls("wf_cmp/report")');
    check(same(NOGUIDE(rep), ['accuracy_report.html', 'accuracy_report.md', 'disagreements.csv', 'tables.csv'].map((n) => (/_DRAFT/.test(names[0]) ? n.replace('.', '_draft.') : n))) && names.length === 4 && new RegExp('^Saved 4 (draft )?files in your work folder \\(report\\)\\.$').test(tr), 'Download all of the report writes its ' + names.length + ' files into "report" under short names (' + rep.join(', ') + '): "' + tr + '"');
    /* Resolve disagreements: the image is offered, the decided labels and the decisions go to "labels" */
    await E(p, (a) => window.__put('wf_cmp/images/landsat9_c2l2_lesvos_demo.tif', a), b64(DEMO + '/landsat9_c2l2_lesvos_demo.tif'));
    await step(p, 1); await sleep(300); await p.click('[data-resolve]'); await W(p, 'document.querySelector("#s-resolve.on") && document.querySelectorAll(".rscard").length > 0');
    await E(p, () => window.dispatchEvent(new Event('focus'))); await waitOffer(p, 'rsFiles', 'landsat9_c2l2_lesvos_demo.tif');
    check((await offers(p, 'rsFiles')).text === 'In your work folder (images): landsat9_c2l2_lesvos_demo.tif', 'Resolve disagreements offers the image of "images"');
    await shot(p, '6_resolve_offer_1366');
    await p.type('#rsAdj', 'Adj-01'); await sleep(150); await p.click('#rsDlA'); await W(p, '/\\(labels\\)/.test(document.getElementById("toast").textContent)');
    const dl6 = (await E(p, 'window.__ls("wf_cmp/labels")')).filter((n) => !L.includes(n) && !/^README/.test(n));
    check(same(dl6, ['decided-Adj-01_decisions.json', 'decided-Adj-01_labels.csv']), 'and saves the decided labels and the decisions in "labels" under short names: ' + dl6.join(', '));
    await p.click('#rsBack'); await sleep(300); await step(p, 1); await waitOffer(p, 'lfile', 'decided-Adj-01_labels.csv');
    const l6 = await offers(p, 'lfile');
    check(/: all 4 files /.test(l6.text) && l6.files.includes('decided-Adj-01_labels.csv'), 'the decided labels are offered by name, and "all" keeps to the interpreters: "' + l6.text + '"');
    await shut(p);
  }

  /* ======================= 7. the rules of the interface, and the user's downloads ======================= */
  if (RUN(7)) {
    console.log('--- 7. the interface at two sizes, and the downloads folder of the user');
    for (const [w, h] of [[1366, 768], [1920, 1080]]) {
      const p = await open('index.html');
      await p.setViewport({ width: w, height: h }); await sleep(300);
      await E(p, () => { window.__pickName = 'wf_coord'; return PV.workfolder.choose('coord'); }); await W(p, 'PV.workfolder.name() === "wf_coord" && PV.workfolder.state() === "on"'); await sleep(400);
      let a = await E(p, AUDIT);
      const g = await E(p, () => { const c = document.getElementById('wfChip').getBoundingClientRect(), l = document.querySelector('header.app .grpl').getBoundingClientRect(), b = document.getElementById('brand').getBoundingClientRect(); return { chipRight: c.right <= l.left + 1, afterBrand: c.left >= b.right, h: Math.round(document.querySelector('header.app').getBoundingClientRect().height) }; });
      check(a.pri.length <= 1 && a.wide <= 0 && !a.dash && g.chipRight && g.afterBrand, 'start page at ' + w + ' x ' + h + ': one blue button at most, no sideways scroll, the folder button sits beside the logo (header ' + g.h + ' px)');
      await shot(p, '7_start_' + w);
      await p.click('#pathCoord'); await W(p, 'document.querySelector("#s-setup.on")'); await sleep(900);
      a = await E(p, AUDIT);
      check(a.pri.length <= 1 && a.wide <= 0 && !a.dash, 'setup step 1 at ' + w + ' x ' + h + ' with the offered files (sideways ' + a.wide + ' px)');
      await p.click('#wfChip'); await sleep(250);
      const pop = await E(p, () => { const r = document.getElementById('wfPop').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width <= 562; });
      check(pop, 'the panel of the header fits the window at ' + w + ' px');
      await shot(p, '7_setup_panel_' + w);
      await shut(p);
    }
    /* a narrow window and a long folder name: the header keeps its height and the panel stays inside */
    for (const f of ['index.html', 'compare.html']) {
    const q = await open(f);
    await E(q, () => { window.__pickName = 'wf_a_long_folder_name_for_an_assessment_of_a_coastal_map'; return PV.workfolder.choose('coord'); }); await W(q, 'PV.workfolder.state() === "on" && /^wf_a_long/.test(PV.workfolder.name())');
    const nw = [];
    for (const w of [1024, 900]) {
      await q.setViewport({ width: w, height: 700 }); await sleep(300); if (f !== 'index.html' && !(await q.$('#wfPop'))) await q.click('#wfChip'); await sleep(200);
      nw.push(await E(q, () => { const c = document.getElementById('wfChip'), h = document.querySelector('header.app'), r = document.getElementById(document.getElementById('wfPop') ? 'wfPop' : 'wfStart').getBoundingClientRect(), a = h.getBoundingClientRect().height; c.style.display = 'none'; const b = h.getBoundingClientRect().height; c.style.display = ''; return { a: Math.round(a), b: Math.round(b), in: r.left >= 0 && r.right <= innerWidth, title: c.title, wide: document.documentElement.scrollWidth - innerWidth }; }));
      await q.keyboard.press('Escape'); await sleep(150);
    }
    check(nw.every((x) => x.a === x.b && x.in && x.wide <= 0 && /^wf_a_long_folder_name_for_an_assessment_of_a_coastal_map\. /.test(x.title)), f + ' at 1024 and 900 px: a long folder name is cut in the button (its tooltip has it whole), the header stays ' + nw.map((x) => x.a).join(' and ') + ' px high and the panel fits');
    await shut(q);
    }
    const texts = [fs.readFileSync(ROOT + '/js/workfolder.js', 'utf8'), fs.readFileSync(ROOT + '/css/workfolder.css', 'utf8'), fs.readFileSync(__filename, 'utf8').replace(/\\u2014\\u2013/g, '')];
    check(!texts.some((t) => DASH.test(t)) && !/\r/.test(texts[0] + texts[1]), 'no long dash in the new files, and line feeds only');
  }

  /* ======================= 8. the guides, the script that carries them and the two zips ======================= */
  if (RUN(8)) {
    console.log('--- 8. the guides (README and CHECKLIST), as Markdown and as PDF');
    const ALLG = [['coord', COORD], ['interp', INTERP]].map(([r, d]) => [r, GUIDES(d)]), MD = [].concat(...ALLG.map(([r, l]) => l.filter((f) => /\.md$/.test(f)).map((f) => [r, f, SRC(r, f).toString('utf8').replace(/\r\n/g, '\n')])));
    const built = spawnSync(process.execPath, [ROOT + '/tools/make_workfolder.js', '--check'], { encoding: 'utf8' });
    check(built.status === 0, 'tools/make_workfolder.js --check: ' + (built.stdout + built.stderr).trim().replace(/\s+/g, ' ').slice(0, 300));
    /* the PDFs, read with another library: the words of the Markdown, no more and no less */
    let pdfjs = null; try { pdfjs = require('pdfjs-dist/legacy/build/pdf.js'); } catch (e) { console.log('  skip   the words of the PDFs: pdfjs-dist 3 is not installed'); }
    if (pdfjs) {
      const off = [], long = [];
      const words = (t) => t.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).sort().join(' ');
      const plain = (t) => t.split('\n').filter((l) => !/^\|[-|]+\|$/.test(l)).map((l) => l.replace(/^#+ /, '').replace(/^- (\[ \] )?/, '').replace(/^\d+\. /, '').replace(/\|/g, ' ')).join('\n').replace(/\*\*|`/g, '');
      for (const [r, f, t] of MD) {
        const d = await pdfjs.getDocument({ data: new Uint8Array(SRC(r, f.replace(/md$/, 'pdf'))), verbosity: 0 }).promise, title = /^# (.+)$/m.exec(t)[1]; let s = '';
        for (let i = 1; i <= d.numPages; i++) {
          const p = await d.getPage(i), v = p.view;
          if (Math.abs(v[2] - 595) > 1.5 || Math.abs(v[3] - 842) > 1.5) off.push(r + '/' + f + ' is not A4');
          s += (await p.getTextContent()).items.map((x) => x.str + (x.hasEOL ? ' ' : '')).join('').replace(title + 'Page ' + i + ' of ' + d.numPages, ' ').replace(title + ' Page ' + i + ' of ' + d.numPages, ' ') + ' ';
        }
        s = s.replace(/^\s*Point Verification/, ' ').replace(/(^| )[\u2022\u25cf] ?/g, ' ').replace(/(^| )[1-9]\. (?=(In|Save) )/g, ' ');      // the head of the page and the marks of the lists
        const a = words(s), b = words(plain(t)); if (a !== b) { const A = a.split(' '), B = b.split(' '); off.push(r + '/' + f + ': only in the PDF "' + A.filter((w) => !B.includes(w)).slice(0, 6).join(' ') + '", only in the Markdown "' + B.filter((w) => !A.includes(w)).slice(0, 6).join(' ') + '", ' + A.length + ' and ' + B.length + ' words'); }
        if (d.numPages > (/^(README|CHECKLIST)/.test(f) ? 2 : 1)) long.push(r + '/' + f + ': ' + d.numPages);
      }
      check(!off.length, 'every PDF has the words of its Markdown, on A4 (' + MD.length + ' guides)' + (off.length ? ': ' + off.slice(0, 4).join(' | ') : ''));
      check(!long.length, 'the guides are short: two pages at most in the folder itself, one page in a subfolder' + (long.length ? ': ' + long.join(', ') : ''));
    }
    /* the script and the zips hold the files of the repository */
    const box = { window: {} }; vm.runInNewContext(fs.readFileSync(ROOT + '/js/workfolder_pack.js', 'utf8'), box);
    const K = box.window.PV.workfolderPack;
    check(ALLG.every(([r, l]) => same(Object.keys(K[r]).flatMap((t) => [t + '.md', t + '.pdf']), l) && Object.keys(K[r]).every((t) => K[r][t].md === MD.find((m) => m[0] === r && m[1] === t + '.md')[2] && Buffer.from(K[r][t].pdf, 'base64').equals(SRC(r, t + '.pdf')))), 'js/workfolder_pack.js holds the same files, for both tasks');
    const unzip = (b) => { const out = {}, e = b.lastIndexOf(Buffer.from('PK\x05\x06')); let at = b.readUInt32LE(e + 16); for (let i = 0; i < b.readUInt16LE(e + 10); i++) { const n = b.readUInt16LE(at + 28), name = b.toString('utf8', at + 46, at + 46 + n), h = b.readUInt32LE(at + 42), from = h + 30 + b.readUInt16LE(h + 26) + b.readUInt16LE(h + 28), size = b.readUInt32LE(at + 20), data = b.subarray(from, from + size); out[name] = b.readUInt16LE(at + 10) === 8 ? zlib.inflateRawSync(data) : data; at += 46 + n + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32); } return out; };
    const ZIPS = { coord: 'point_verification_work_folder.zip', interp: 'point_verification_labelling_folder.zip' }, Z = {};
    for (const [r, l] of ALLG) { Z[r] = unzip(fs.readFileSync(ROOT + '/workfolder/' + ZIPS[r])); check(same(Object.keys(Z[r]), l) && l.every((f) => Buffer.from(/md$/.test(f) ? SRC(r, f).toString('utf8').replace(/\r\n/g, '\n') : SRC(r, f)).equals(Z[r][f])), ZIPS[r] + ' holds the subfolders and the same files (' + l.length + ')'); }
    /* the words: plain, blind for an interpreter, and the names the pages use */
    check(!MD.some((m) => DASH.test(m[2]) || /\r/.test(m[2])), 'no long dash in the guides');
    const told = MD.filter((m) => m[0] === 'interp' && /\b(classified|maps?|samples?|sampling|strat\w*|reports?|disagree\w*|accuracy)\b/i.test(m[2]));
    check(!told.length, 'the guides of an interpreter say nothing about a map, a sample or a report' + (told.length ? ': ' + told.map((m) => m[1] + ' "' + /\b(classified|maps?|samples?|sampling|strat\w*|reports?|disagree\w*|accuracy)\b/i.exec(m[2])[0] + '"').join(', ') : ''));
    const code = fs.readdirSync(ROOT + '/js').filter((f) => /\.js$/.test(f) && f !== 'workfolder_pack.js').map((f) => 'js/' + f).concat('index.html', 'sample.html', 'compare.html').map((f) => fs.readFileSync(ROOT + '/' + f, 'utf8')).join('\n');
    const named = new Set(); MD.forEach((m) => { for (const q of m[2].matchAll(/(?:press|choose|then|with|the) \*\*([^*]+)\*\*/gi)) named.add(q[1]); });
    const unknown = Array.from(named).filter((n) => !code.includes(n));
    check(named.size >= 20 && !unknown.length, 'the ' + named.size + ' buttons the guides name are on the pages' + (unknown.length ? ', but not: ' + unknown.join(', ') : ''));
    const CL = MD.find((m) => m[0] === 'coord' && m[1] === 'CHECKLIST.md')[2], stepsIn = (h) => Array.from(CL.split('\n## ').find((s) => s.startsWith(h)).matchAll(/\*\*(\d)\. ([^*]+?)\.?\*\*/g)).map((q) => q[2]);
    for (const [f, h] of [['sample.html', 'A.'], ['index.html', 'B.'], ['compare.html', 'D.']]) {
      const p = await open(f); if (f === 'index.html') { await p.click('#pathCoord'); await W(p, 'document.querySelector("#s-setup.on")'); }
      const on = await E(p, () => [...document.querySelectorAll('#stepList button')].map((b) => b.innerText)), l = stepsIn(h);
      check(l.length === 6 && on.length === 6 && l.every((n, i) => on[i].includes(n)), 'the checklist has the six steps of ' + f + ', by their names: ' + l.join(', ')); await shut(p);
    }
    /* a folder of 0.6.0, chosen again: taken without a question, its README.txt and its files stay, the guides are added */
    let p = await open('index.html');
    const OLD = 'Point Verification work folder\r\nMade by Point Verification 0.6.0 on 2026-12-23.\r\n\r\nOne folder for one accuracy assessment.\r\n';
    const old = (n) => E(p, async (n2, t) => { for (const d of ['map', 'images', 'project', 'sample', 'labels', 'report']) await window.__dirAt(n2 + '/' + d, true); await window.__put(n2 + '/README.txt', btoa(t)); await window.__put(n2 + '/sample/sample.csv', btoa('mine')); }, n, OLD);
    await old('wf_old'); await chooseHere(p, 'wf_old', 'coord'); await W(p, 'PV.workfolder.name() === "wf_old"');
    let t = await E(p, 'window.__tree("wf_old")');
    check(!(await p.$('#wfStart [data-wf-yes]')) && t['README.txt'] === sha(OLD) && t['sample/sample.csv'] === sha('mine') && same(Object.keys(t), GUIDES(COORD).concat('README.txt', 'sample/sample.csv')) && GUIDES(COORD).every((f) => t[f] === sha(SRC('coord', f))), 'a folder made by 0.6.0 and chosen again gets the guides; its README.txt and its files stay as they are');
    check(JSON.stringify(await E(p, async () => [(await PV.workfolder.list('sample')).map((x) => x.name), await PV.workfolder.list('project')])) === '[["sample.csv"],[]]', 'the guides are never listed as files of the user');
    await chooseHere(p, 'wf_old', 'interp'); check(/is the folder of a whole assessment/.test(await E(p, 'document.getElementById("wfStart").innerText')), 'and it is still not taken for labelling only'); await p.click('#wfStart [data-wf-back]');
    /* a guide the user wrote in is left alone, also without its PDF */
    await E(p, async () => { const d = await window.__dirAt('wf_old'), f = await window.__text('wf_old/CHECKLIST.md'); await d.removeEntry('CHECKLIST.pdf'); await window.__put('wf_old/CHECKLIST.md', btoa(f.replace('- [ ]', '- [x]'))); });
    const mine = await E(p, 'window.__tree("wf_old")'); await chooseHere(p, 'wf_old', 'coord'); await sleep(300);
    check(JSON.stringify(await E(p, 'window.__tree("wf_old")')) === JSON.stringify(mine), 'a checklist the user ticked is theirs: chosen again, nothing is written over it or beside it');
    /* the same folder, only remembered: the guides come by themselves once, and not again after the user removed one */
    const REC = (g) => new Promise((res) => { const o = indexedDB.open('pv1-wf', 1); o.onsuccess = () => { const d = o.result, s = d.transaction('kv', 'readwrite').objectStore('kv'), q = s.get('folder'); q.onsuccess = () => { const r = q.result; if (g === 'drop') { delete r.guides; s.put(r, 'folder').onsuccess = () => { d.close(); res(null); }; } else { d.close(); res(r.guides); } }; }; });
    await old('wf_old2'); await E(p, () => window.__dirAt('wf_old2').then((d) => { window.__pickName = 'wf_old2'; return d; }).then(() => PV.workfolder.choose('coord')));
    await E(p, async () => { const d = await window.__dirAt('wf_old2'); for (const n of ['README.md', 'README.pdf', 'CHECKLIST.md', 'CHECKLIST.pdf']) await d.removeEntry(n); for (const k of ['map', 'images', 'project', 'sample', 'labels', 'report']) { const s = await d.getDirectoryHandle(k); await s.removeEntry('README.md'); await s.removeEntry('README.pdf'); } });
    await E(p, REC, 'drop'); check(same(Object.keys(await E(p, 'window.__tree("wf_old2")')), ['README.txt', 'sample/sample.csv']), 'the folder as 0.6.0 left it');
    await p.reload({ timeout: 120000 }); await E(p, () => PV.workfolder.ready()); await W(p, '/^Guides added/.test(document.getElementById("toast").textContent)', 30000);
    t = await E(p, 'window.__tree("wf_old2")');
    check(same(Object.keys(t), GUIDES(COORD).concat('README.txt', 'sample/sample.csv')) && t['README.txt'] === sha(OLD) && (await E(p, REC)) === 1, 'a remembered folder of 0.6.0 gets the guides on the next visit: "' + (await toast(p)) + '"');
    await E(p, () => window.__dirAt('wf_old2').then((d) => d.removeEntry('README.pdf')));
    await p.reload({ timeout: 120000 }); await E(p, () => PV.workfolder.ready()); await sleep(2500);
    check(!(await E(p, 'window.__ls("wf_old2")')).includes('README.pdf') && !(await toast(p)), 'once: a guide the user removes afterwards does not come back by itself');
    /* the script cannot be loaded (the connection is gone since the page was opened): the folder is made all the same */
    blockPack = true; await p.reload({ timeout: 120000 }); await E(p, () => PV.workfolder.ready());
    await chooseHere(p, 'wf_offline', 'interp'); await W(p, 'PV.workfolder.name() === "wf_offline"');
    check(same(await E(p, 'window.__ls("wf_offline")'), INTERP.map((d) => d + '/')) && /could not be loaded and are added on a later visit\.$/.test(await toast(p)) && (await E(p, REC)) === 0, 'without the script the folder is made and used, and the page says what is missing: "' + (await toast(p)) + '"');
    blockPack = false; await p.reload({ timeout: 120000 }); await E(p, () => PV.workfolder.ready()); await W(p, '/^Guides added/.test(document.getElementById("toast").textContent)', 30000);
    check(same(Object.keys(await E(p, 'window.__tree("wf_offline")')), GUIDES(INTERP)), 'and they are added on the next visit');
    /* the ready folder: the zip, unpacked and chosen, is a work folder at once */
    await E(p, async (f) => { for (const k of Object.keys(f)) await window.__put('wf_zip/' + k, f[k]); }, Object.fromEntries(Object.entries(Z.coord).map(([k, v]) => [k, v.toString('base64')])));
    const z0 = await E(p, 'window.__tree("wf_zip")'); await chooseHere(p, 'wf_zip', 'coord'); await W(p, 'PV.workfolder.name() === "wf_zip"');
    check(!(await p.$('#wfStart [data-wf-yes]')) && JSON.stringify(await E(p, 'window.__tree("wf_zip")')) === JSON.stringify(z0), 'the zip, unpacked and chosen with the button, is taken as a work folder without a question, and nothing is written in it');
    await p.click('#wfStart [data-wf-change]'); await sleep(200); await shot(p, '8_choose_zip_1366');
    const got = async (n) => { for (let i = 0; i < 100 && !lsDl().includes(n); i++) await sleep(100); await sleep(300); return lsDl().includes(n) && fs.readFileSync(DL + '/' + n).equals(fs.readFileSync(ROOT + '/workfolder/' + n)); };
    await p.click('#wfStart [data-wf-zip=coord]'); check(await got(ZIPS.coord), 'the panel gives the folder of a whole assessment as a zip, byte for byte'); await shut(p);
    p = await open('index.html', { noPicker: true }); await p.click('#wfStart [data-wf-zip=interp]');
    check(await got(ZIPS.interp) && (await E(p, 'document.querySelector("#s-start.on") !== null')), 'a browser without the folder window gives the folder for labelling, and the page stays where it was'); await shot(p, '8_nopicker_1366'); await shut(p);
  }

  await browser.close();
  const after = userDl();
  check(before.n === after.n && (before.newest && before.newest.f) === (after.newest && after.newest.f), 'the downloads folder of the user is as it was (' + after.n + ' files, the newest one from ' + (after.newest ? new Date(after.newest.t).toISOString().slice(0, 16) : 'never') + ')');
  check(lsDl().every((f) => /^(wf_test_|q_interp-1[013]|point_verification_(work|labelling)_folder\.zip$)/.test(f)), 'the test folder of the downloads holds only what parts 1, 2, 5 and 8 sent there on purpose: ' + (lsDl().join(', ') || 'nothing'));
  check(errs.length === 0, 'no page error' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  check(net.length === 0, 'no request left the computer' + (net.length ? ': ' + net.slice(0, 3).join(', ') : ''));
  console.log('\n' + (failures ? 'FAILED: ' + failures + ' of ' + (oks + failures) + ' checks' : 'ALL PASSED: ' + oks + ' checks'));
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
