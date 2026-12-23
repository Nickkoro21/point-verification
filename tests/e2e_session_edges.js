// Point Verification: the edges of the saved work of sample.html and compare.html, and of the download toast. AGPL-3.0-or-later
//   node tests/e2e_session_edges.js      (needs puppeteer-core and Edge or Chrome; no network, no API cost)
// What a review of 0.4.5 found and the page now handles:
//   1  remembered files: every question of the browser is put inside the one click, before any file is read (compare
//      with a map and four files, sample with a map and an area file); a file the user did not allow is named, the
//      others are kept, and a second press brings the rest
//   2  a browser that cannot keep the work (storage full or blocked) says so once
//   3  a damaged saved session is not offered and never stops the page; a session of another version is left alone
//   4  the same session continued in a second tab: that tab is told and saves its own copy
//   5  a file the browser can no longer read (it changed on the disk after it was chosen) is not called a wrong file;
//      with a remembered handle it is read again by itself
//   6  the bar of a session: the step of the next missing file opens, a map that the page reads again by itself is not
//      a file to open, and the copy with overviews is named as such
//   7  leaving sample.html no longer asks once the four files of step 6 are downloaded and nothing changed since
//   8  small things: the toast of several files is one short line, a file that changed is saved again at once, the
//      title of a printed frame comes back after two presses, a token request that hangs ends
// Part 1 is a SIMULATION of the rule of Chromium (a headless browser cannot show the real question): the handles are
// real handles of the private file system; queryPermission answers "prompt", and requestPermission throws when the
// page has no user activation at the moment of the call, else it is answered after a while, one question after the
// other. The browser runs with --allow-file-access-from-files, which that file system needs on file://.
// Downloads go to tests/_shots/session_edges/dl, never to the Downloads folder of the user.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/session_edges';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MAPNAME = 'worldcover_2021_v200_lesvos_demo.tif', MAP = DEMO + '/' + MAPNAME;
const LABELS = ['synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '   ok  ' : ' FAIL  ') + what); };
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR + '/dl', { recursive: true });
fs.mkdirSync(DIR + '/files', { recursive: true });
/* copies the test may touch (part 5 changes their time stamp) */
fs.writeFileSync(DIR + '/files/' + MAPNAME, fs.readFileSync(MAP));
fs.writeFileSync(DIR + '/files/' + LABELS[0], fs.readFileSync(DEMO + '/' + LABELS[0]));

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600000, timeout: 180000 });
  /* the download folder of the whole browser, set at launch on the browser itself. Set by a page it goes away with that page,
     at a moment nobody waits for, and a file saved just then lands in the Downloads folder of the user */
  const bs = await browser.target().createCDPSession();
  await bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: (DIR + '/dl').replace(/\//g, '\\') });
  const errs = [], dialogs = [], refused = [];
  async function openPage(file) {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => { dialogs.push(d.type()); d.accept().catch(() => {}); });     // "Leave site?": the test answers Leave
    await p.setRequestInterception(true);
    p.on('request', (r) => { try { const u = r.url(); if (/^(file|data|blob|about):/.test(u)) return r.continue(); refused.push(u); return r.abort('blockedbyclient'); } catch (e) { /* page closed */ } });
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    return p;
  }
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: Math.max(180000, ms || 0), polling: 100 });   // a loaded computer is slow, not wrong
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(300); };
  const setVal = async (p, sel, v) => { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v)); await sleep(250); };
  const text = (p, id) => E(p, (i) => { const e = document.getElementById(i); return e ? e.innerText.replace(/\s*\n\s*/g, ' | ') : ''; }, id);
  const toast = (p) => E(p, 'document.getElementById("toast").classList.contains("on") ? document.getElementById("toast").textContent : ""');
  const leaves = (p) => E(p, '(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()');
  const saved = (p, page) => E(p, (pg) => { const o = JSON.parse(localStorage.getItem('pv1:sess:' + pg) || 'null'); return o ? o.list : []; }, page);
  const clearAll = (p) => E(p, async () => { localStorage.removeItem('pv1:sess:sample'); localStorage.removeItem('pv1:sess:compare'); await new Promise((r) => { const q = indexedDB.deleteDatabase('pv1-sess'); q.onsuccess = q.onerror = q.onblocked = () => r(); }); });
  /* the handles of the session are in the store of the browser (a busy disk may take a while to write them) */
  const kept = (p, page, ses, want) => p.waitForFunction(async (pg, s, k) => { const h = await PV.session.loadHandles(pg, PV[s].SES.id); return !!h && !!h.map && (pg === 'compare' ? Object.keys(h.files || {}).length : h.aoi ? 1 : 0) === k; }, { timeout: 180000, polling: 200 }, page, ses, want);
  async function reload(p) { await sleep(700); await p.reload({ timeout: 120000 }); await sleep(400); }
  /* the newest saved session of a page, changed by the test. Leaving a page with an open map saves it once more, so
     the changed session is put in place after a first reload, and a second reload (nothing open now) shows it */
  async function plant(p, page, change) {
    await sleep(700);
    const keep = await E(p, (pg, fn) => { const o = JSON.parse(localStorage.getItem('pv1:sess:' + pg)); new Function('e', fn)(o.list[0]); return JSON.stringify(o); }, page, change);
    await p.reload({ timeout: 120000 }); await sleep(400);
    await E(p, (pg, k) => localStorage.setItem('pv1:sess:' + pg, k), page, keep);
    await p.reload({ timeout: 120000 }); await sleep(400);
  }
  const opfs = (p) => E(p, () => { window.__put = async (url, name) => { const dir = await navigator.storage.getDirectory(), b = await (await fetch(url)).blob(), h = await dir.getFileHandle(name, { create: true }), w = await h.createWritable(); await w.write(b); await w.close(); return h; }; });
  /* the rule of Chromium for the question about a remembered file, see the head of this file. deny: names answered Block */
  const rule = (p, ms, deny) => E(p, (ms, deny) => {
    const T = (window.__perm = { asked: [], granted: new Set(), deny: new Set(deny || []), queue: Promise.resolve(), reads: 0, readsAtLastAsk: 0 });
    FileSystemHandle.prototype.queryPermission = async function () { return T.granted.has(this.name) ? 'granted' : 'prompt'; };
    FileSystemHandle.prototype.requestPermission = async function () {
      const act = navigator.userActivation.isActive;
      T.asked.push({ name: this.name, activation: act }); T.readsAtLastAsk = T.reads;
      if (!act) throw new DOMException('User activation is required to request permissions.', 'SecurityError');
      const mine = (T.queue = T.queue.then(() => new Promise((r) => setTimeout(r, ms))));       // one question after the other
      await mine;
      if (T.deny.has(this.name)) return 'denied';
      T.granted.add(this.name); return 'granted';
    };
    const getFile = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = function () { T.reads++; return getFile.call(this); };
  }, ms, deny || []);

  /* ======================= 1. remembered files: every question inside the one click ======================= */
  console.log('1. remembered files: the questions of the browser (simulated rule of Chromium, 2 s per answer)');
  let p = await openPage('compare.html'); await clearAll(p); await opfs(p);
  await E(p, async (m, names) => { const hm = await window.__put('demo/' + m, m); await PV._cmp.openMap(await hm.getFile(), { handle: hm }); const got = []; for (const nm of names) { const h = await window.__put('demo/' + nm, nm); got.push({ file: await h.getFile(), handle: h }); } await PV._cmp.addLabelFiles(got); }, MAPNAME, LABELS);
  await W(p, 'PV._cmp.S.labels.length === 2 && !!PV._cmp.S.map'); await kept(p, 'compare', '_cmp', LABELS.length); await sleep(500);
  await reload(p); await rule(p, 2000);
  let t0 = Date.now();
  await p.click('#sessGo');
  /* the bar while the browser asks: read as soon as it says so (each answer takes 2 s), not after a fixed pause */
  await W(p, '/Opening the remembered files/.test((document.getElementById("sessBar") || {}).innerText || "")', 60000).catch(() => {});
  const mid = await text(p, 'sessBar');
  await W(p, '!PV._cmp.SES.resume', 60000);
  let q = await E(p, '({ asked: window.__perm.asked, readsAtLastAsk: window.__perm.readsAtLastAsk, labels: PV.cmpState.labels.length, map: !!PV.cmpState.map })');
  check(q.labels === 2 && q.map && q.asked.length === 5 && q.asked.every((a) => a.activation) && q.readsAtLastAsk === 0,
    'compare, a map and 4 files: restored with ONE press; ' + q.asked.length + ' questions, all put while the click counted and before any file was read (' + Math.round((Date.now() - t0) / 1000) + ' s)');
  check(/Opening the remembered files/.test(mid) && !/Open the remembered files \|/.test(mid), 'while the browser asks, the bar says "Opening the remembered files…" and offers no second button');
  /* two files answered Block: they are named, the three others are kept, a second press brings them */
  await reload(p); await rule(p, 300, [LABELS[1], LABELS[3]]);
  await p.click('#sessGo');
  await W(p, '!!document.getElementById("sessMsg") && !!document.getElementById("sessOpen")', 60000); await sleep(300);
  let bar = await text(p, 'sessBar');
  q = await E(p, '({ msg: document.getElementById("sessMsg").textContent, ticked: document.querySelectorAll("#sessBar li.ok").length, step: PV.cmpState.step })');
  check(q.msg === '2 files are not open yet. Press Open the remembered files again, or open them in their steps.' && q.ticked === 3 && new RegExp('· \\| Labels \\| ' + LABELS[1].replace(/\./g, '\\.') + ' \\| in step 2').test(bar),
    'two files not allowed: 3 of 5 are ticked, the list shows which two are missing, and the bar says what to do ("' + q.msg + '")');
  check(q.step === 1, 'the page shows step 2, where the missing files are opened');
  await p.screenshot({ path: DIR + '/1_compare_two_not_allowed.png' });
  await E(p, 'window.__perm.deny.clear()');
  await p.click('#sessOpen');
  await W(p, '!PV._cmp.SES.resume', 60000);
  check(await E(p, 'PV.cmpState.labels.length === 2 && window.__perm.asked.length === 7 && window.__perm.asked.every((a) => a.activation)'), 'a second press asks for the two only, and everything is restored');
  await p.close();

  p = await openPage('sample.html'); await clearAll(p); await opfs(p);
  await E(p, async (m, a) => { const hm = await window.__put('demo/' + m, m), ha = await window.__put('demo/' + a, a); await PV._smp.openMap(await hm.getFile(), { handle: hm }); window.__ha = ha; }, MAPNAME, 'aoi_demo.geojson');
  await W(p, 'PV.smpState.areaState === "done"');
  await E(p, async () => { await PV._smp.openAoi(await window.__ha.getFile(), { handle: window.__ha }); });
  await W(p, '!!PV.smpState.aoi && PV.smpState.areaState === "done"'); await kept(p, 'sample', '_smp', 1); await sleep(500);
  await reload(p); await rule(p, 3500);                      // slow answers: 7 s for the two, more than a click counts for
  await p.click('#sessGo');
  await W(p, '!PV._smp.SES.resume', 90000);
  q = await E(p, '({ asked: window.__perm.asked, readsAtLastAsk: window.__perm.readsAtLastAsk, aoi: PV.smpState.aoi && PV.smpState.aoi.name, map: PV.smpState.map && PV.smpState.map.name })');
  check(q.map === MAPNAME && q.aoi === 'aoi_demo.geojson' && q.asked.length === 2 && q.asked.every((a) => a.activation) && q.readsAtLastAsk === 0,
    'sample, a map and an area file, 3.5 s per answer: restored with ONE press; both questions put before the map was read');
  await p.close();

  /* the store of the handles answers late (a busy disk): the user has opened the map by hand meanwhile, and the points are
     being drawn again. The late answer must not start the restore a second time, which cancelled that drawing */
  p = await openPage('sample.html'); await clearAll(p);
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, 'PV.smpState.areaState === "done"');
  await step(p, 5); await setVal(p, '#seed', '31'); await p.click('#draw'); await W(p, 'PV._smp.exportReady()');
  const csv0 = await E(p, 'PV.smpState.out.csv');
  await reload(p);
  await E(p, () => { PV.session.loadHandles = () => new Promise((r) => { window.__late = () => r(null); });
    const t = setInterval(() => { if (PV.smpState.draw.state === 'running') { clearInterval(t); window.__wasDrawing = true; window.__late(); } }, 0); });
  await p.click('#sessGo'); await sleep(300);
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, '!PV._smp.SES.resume && PV.smpState.draw.state === "done" && !!PV.smpState.out'); await sleep(300);
  q = await E(p, '({ late: !!window.__wasDrawing, note: PV._smp.SES.note, csv: PV.smpState.out.csv, toast: document.getElementById("toast").textContent })');
  check(q.late && !q.note && q.csv === csv0 && q.toast === 'Everything is restored. The points are the same as before.', 'sample: the remembered files answer only while the points are drawn again: restored once, the same points ("' + q.toast + '"' + (q.late ? '' : ', the late answer did not come in time') + ')');
  await p.close();

  /* ======================= 2. the browser cannot keep the work ======================= */
  console.log('2. storage full or blocked');
  p = await openPage('sample.html'); await clearAll(p);
  await E(p, () => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).indexOf('pv1:sess:') === 0) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); return set.call(this, k, v); }; });
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, 'PV.smpState.areaState === "done"'); await sleep(900);
  let t1 = await toast(p);
  check(t1 === 'This browser cannot keep your work here (its storage is full or blocked). Download your files before you leave.', 'nothing can be saved: the page says so ("' + t1 + '")');
  await E(p, 'PV.toastOff()'); await step(p, 3); await setVal(p, '#ntot', '44'); await sleep(900);
  check(await toast(p) === '' && await leaves(p) && (await saved(p, 'sample')).length === 0 && await E(p, 'PV.smpState.design.nUser === 44'), 'said once; the page works on, and leaving still asks first');
  await p.close();

  /* ======================= 3. damaged sessions, and sessions of another version ======================= */
  console.log('3. damaged saved sessions');
  p = await openPage('sample.html'); await clearAll(p);
  const FUT = { id: 'fut1', updated: '2027-01-01T10:00:00.000Z', title: 'from a later version', step: 2, data: { v: 2, shape: 'unknown' } };
  await E(p, (fut) => {
    localStorage.setItem('pv1:sess:sample', JSON.stringify({ list: [
      { id: 'bad1', updated: '2026-12-20T10:00:00.000Z', title: 'no map', step: 1, data: { v: 1 } },
      { id: 'bad2', updated: '2026-12-20T10:00:00.000Z', title: 'no step', step: 'x', data: { v: 1, map: { kind: 'file', name: 'a.tif' } } },
      fut] }));
    localStorage.setItem('pv1:sess:compare', JSON.stringify({ list: [{ id: 'bad3', updated: '2026-12-20T10:00:00.000Z', title: 'no files', step: 0, data: { v: 1, map: { kind: 'file', name: 'a.tif' } } }, fut] }));
  }, FUT);
  await p.reload({ timeout: 120000 }); await sleep(400);
  check(!(await p.$('#sess')) && await E(p, 'PV.session.list("sample").length === 0 && PV.session.list("compare").length === 0'), 'sessions that cannot be read are not offered (no card, no "step NaN")');
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, 'PV.smpState.areaState === "done"'); await sleep(900);
  let L = await saved(p, 'sample');
  check(L.length === 2 && L[0].title === MAPNAME && JSON.stringify(L[1]) === JSON.stringify(FUT), 'the next save drops the damaged ones and leaves the session of another version where it was');
  /* a session whose shape is right and whose inside is not: Continue never stops the page */
  await plant(p, 'sample', 'e.data.drawn = { polys: "not a list" }; e.data.aoi = { kind: "drawn" };');
  await p.click('#sessGo'); await sleep(400);
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, '!PV._smp.SES.resume', 60000); await sleep(300);
  t1 = await toast(p);
  check(t1 === 'This saved session cannot be read. Forget it under "Saved in this browser".' && !(await p.$('#sessBar')), 'a session damaged inside: "' + t1 + '", and the bar goes');
  await W(p, 'PV.smpState.areaState === "done"');
  await step(p, 2);
  check(await E(p, '!!PV.smpState.map && PV.smpState.classes.length > 3 && document.querySelectorAll("[data-name]").length > 3'), 'the page goes on with the map that is open (step 3 lists its classes)');
  await p.close();
  p = await openPage('compare.html');
  check(!(await p.$('#sess')), 'compare.html: a session without its list of files is not offered');
  await p.close();

  /* ======================= 4. one session, two tabs ======================= */
  console.log('4. the same session in two tabs');
  p = await openPage('sample.html'); await clearAll(p);
  await p.close();
  const a = await openPage('sample.html');
  await (await a.$('#mfile')).uploadFile(MAP);
  await W(a, 'PV.smpState.areaState === "done"');
  await step(a, 3); await setVal(a, '#ntot', '46'); await sleep(900);
  const idA = await E(a, 'PV._smp.SES.id');
  const b = await openPage('sample.html');
  await b.click('#sessGo'); await sleep(300);
  await (await b.$('#mfile')).uploadFile(MAP);
  await W(b, '!PV._smp.SES.resume', 60000); await sleep(300);
  t1 = await toast(b);
  const idB = await E(b, 'PV._smp.SES.id');
  check(/This session is open in another tab too: this tab saves its own copy\.$/.test(t1) && idB !== idA && await E(b, 'PV.smpState.design.nUser === 46'), 'a second tab continues the session of the first: it is told ("' + t1 + '") and works on a copy');
  await step(b, 3); await setVal(b, '#ntot', '60'); await sleep(900);
  await a.bringToFront();                                     // a click needs the tab in front
  await step(a, 4); await sleep(900);                         // the first tab saves again
  L = await saved(a, 'sample');
  const ofA = L.find((e) => e.id === idA), ofB = L.find((e) => e.id === idB);
  check(L.length === 2 && ofA && ofB && ofA.data.design.nUser === 46 && ofB.data.design.nUser === 60, 'neither tab writes over the other: two saved sessions, n = 46 and n = 60');
  await a.close(); await b.close(); await sleep(500);
  p = await openPage('sample.html');
  await p.waitForFunction(async (id) => !(await navigator.locks.query()).held.some((l) => l.name === 'pv1-sess:sample:' + id), { timeout: 60000, polling: 200 }, idA);   // the lock of a closed tab goes a moment after it
  await E(p, (id) => { document.querySelector('#sessList [data-sess-go="' + id + '"]').click(); }, idA); await sleep(300);
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, '!PV._smp.SES.resume', 60000); await sleep(300);
  check(await E(p, 'PV._smp.SES.id') === idA && !/another tab/.test(await toast(p)), 'with the first tab closed, its session is continued as itself');
  await p.close();

  /* ======================= 5. a file the browser can no longer read ======================= */
  console.log('5. a file that changed on the disk after it was chosen');
  p = await openPage('sample.html'); await clearAll(p);
  /* a File object is taken first; then the time stamp of the file changes, as it does when other software touches a new file */
  const stale = async (pg, file) => {
    await E(pg, () => { let i = document.getElementById('__probe'); if (!i) { i = document.createElement('input'); i.type = 'file'; i.id = '__probe'; i.hidden = true; document.body.appendChild(i); } });
    await (await pg.$('#__probe')).uploadFile(file);
    await E(pg, () => { window.__stale = document.getElementById('__probe').files[0]; });
    const now = new Date(Date.now() + 5000); fs.utimesSync(file, now, now); await sleep(200);
    return E(pg, async () => { try { await window.__stale.slice(0, 8).arrayBuffer(); return 'readable'; } catch (e) { return e.name; } });
  };
  const how = await stale(p, DIR + '/files/' + MAPNAME);
  check(how === 'NotReadableError', 'the browser refuses the file it was handed once its time stamp changed (' + how + ')');
  await E(p, () => PV._smp.openMap(window.__stale)); await sleep(300);
  let err = await E(p, 'PV.smpState.mapErr');
  check(err === 'The browser could not read this file just now. Choose it again.' && !/GeoTIFF/.test(await text(p, 'stepBody').then((t) => (t.match(/The browser could not[^|]*/) || [''])[0])), 'sample.html says "' + err + '", not "This is not a GeoTIFF"');
  /* with a handle (the picker of the page gives one) the file is read again by itself */
  await (await p.$('#__probe')).uploadFile(DIR + '/files/' + MAPNAME);
  await E(p, () => { const fresh = document.getElementById('__probe').files[0]; return PV._smp.openMap(window.__stale, { handle: { name: fresh.name, getFile: async () => fresh } }); });
  await W(p, 'PV.smpState.areaState === "done"');
  check(await E(p, '!!PV.smpState.map && !PV.smpState.mapErr'), 'with a remembered handle the map opens at once: the page asks the handle for the file again');
  await p.close();
  p = await openPage('compare.html'); await clearAll(p);
  await stale(p, DIR + '/files/' + LABELS[0]);
  await step(p, 1);
  await E(p, () => PV._cmp.addLabelFiles([window.__stale])); await W(p, '!!PV.cmpState.labelsErr', 60000).catch(() => {}); await sleep(100);
  err = await E(p, 'PV.cmpState.labelsErr');
  check(new RegExp('^' + LABELS[0].replace(/[.]/g, '\\.') + ': The browser could not read this file just now\\. Choose it again\\.$').test(err), 'compare.html, a labels file: "' + err + '"');
  await p.close();

  /* ======================= 6. the bar of a session ======================= */
  console.log('6. the bar: the next missing file, a map read again by itself, the copy with overviews');
  p = await openPage('compare.html'); await clearAll(p);
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, '!!PV._cmp.S.map');
  await step(p, 1);
  await (await p.$('#lfile')).uploadFile(...LABELS.map((f) => DEMO + '/' + f)); await W(p, 'PV._cmp.S.labels.length === 2'); await sleep(900);
  await reload(p);
  const card = await text(p, 'sess');
  await E(p, 'document.getElementById("sessList").open = true');
  check(/What you set on this page, the names and checksums of your files, and the labels you decided in Resolve\. Your files stay on your computer; nothing is uploaded\./.test(await text(p, 'sessList')) && /^Continue where you left off/.test(card), 'compare.html, "Saved in this browser" says what is kept, the labels decided in Resolve too');
  await p.click('#sessGo'); await sleep(400);
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, 'document.querySelectorAll("#sessBar li.ok").length === 1 && !PV.cmpState.mapBusy', 60000); await sleep(300);
  check(await E(p, 'PV.cmpState.step === 1 && !!document.getElementById("lfile")') && /in step 2/.test(await text(p, 'sessBar')), 'after the map, the page opens step 2, where the bar says the other files go');
  await (await p.$('#lfile')).uploadFile(...LABELS.map((f) => DEMO + '/' + f));
  await W(p, '!PV._cmp.SES.resume', 60000);
  check(await E(p, 'PV.cmpState.labels.length === 2'), 'with the files of step 2 everything is restored');
  bar = await E(p, () => PV.session.barHtml({ title: 'Continue the saved comparison.', items: [{ label: 'Map', name: 'esa-worldcover-2021', ok: false, auto: true, where: 'built again from the sampling record' }, { label: 'Labels', name: 'a.csv', ok: true }] }).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
  check(!/Open this file again|Open these files again|Everything is restored/.test(bar) && /built again from the sampling record/.test(bar), 'a map the page builds again by itself is not called a file to open');
  await p.close();
  p = await openPage('sample.html'); await clearAll(p);
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, 'PV.smpState.areaState === "done"'); await sleep(900);
  /* the saved session as it is after "Build overviews": the map is the copy, made from another file */
  await plant(p, 'sample', 'const m = e.data.map; m.builtFrom = m.name; m.name = m.name.replace(/\\.tif$/, "_ovr.tif"); m.sha256 = "0".repeat(64); e.title = m.name;');
  await p.click('#sessGo'); await sleep(400);
  bar = await text(p, 'sessBar');
  check(/_ovr\.tif \| in step 1 \(the copy with overviews, saved to your downloads\)/.test(bar), 'the bar names the copy with overviews as the file to open: "' + (bar.match(/Map[^·✓]*downloads\)/) || [''])[0] + '"');
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, '!!document.getElementById("sessMsg")', 60000);
  const said = await E(p, 'document.getElementById("sessMsg").textContent');
  check(said === MAPNAME + ' is the file the copy was made from. Open the copy with overviews, ' + MAPNAME.replace(/\.tif$/, '_ovr.tif') + ', which the browser saved to your downloads.', 'the file the copy was made from is told apart: "' + said + '"');
  await p.close();

  /* ======================= 7. leaving sample.html after the files are downloaded ======================= */
  console.log('7. sample.html: leaving after Download all');
  p = await openPage('sample.html'); await clearAll(p);
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, 'PV.smpState.areaState === "done"');
  await step(p, 3); await setVal(p, '#ntot', '40');
  await step(p, 5); await setVal(p, '#seed', '4321');
  await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || !!document.getElementById("sfew")');
  if (await p.$('#sfew')) await p.click('#sfew');
  await W(p, 'PV._smp.exportReady()'); await sleep(400);
  check(await leaves(p) && await E(p, 'PV._smp.leaveWhy()') === 'work', 'points drawn, nothing downloaded: leaving asks first');
  await p.click('#dint'); await sleep(400);
  check(await leaves(p), 'one of the four files downloaded: leaving still asks');
  await E(p, 'document.getElementById("dall").scrollIntoView({ block: "end" })'); await sleep(200);
  await p.click('#dall'); await sleep(1500);
  t1 = await toast(p);
  const over = await E(p, '(() => { const t = document.getElementById("toast").getBoundingClientRect(), b = document.getElementById("dall").getBoundingClientRect(); return { h: Math.round(t.height), covers: !(t.bottom < b.top || t.top > b.bottom || t.right < b.left || t.left > b.right) }; })()');
  check(t1 === 'Saved 3 files to your downloads folder. One was already saved. If the browser asks, allow it.' && t1.length < 100 && over.h < 60 && !over.covers, 'the toast of several files is one short line (' + t1.length + ' characters, ' + over.h + ' px high) and does not cover the button, at 1366 × 768: "' + t1 + '"');
  await p.screenshot({ path: DIR + '/7_sample_download_all_1366.png' });
  check(!(await leaves(p)) && await E(p, 'PV._smp.leaveWhy()') === '', 'all four downloaded: leaving asks nothing (the link to the labelling page is the next step)');
  await sleep(900);
  await reload(p);
  await p.click('#sessGo'); await sleep(300);
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, '!PV._smp.SES.resume', 120000); await sleep(300);
  check(/The points are the same as before/.test(await toast(p)) && !(await leaves(p)), 'after a reload and Continue the same points are back, and leaving still asks nothing');
  await step(p, 5); await setVal(p, '#seed', '99'); await sleep(300);
  check(await leaves(p) && await E(p, 'PV._smp.leaveWhy()') === 'work', 'a change after the download (another seed): leaving asks again');
  await p.close();

  /* ======================= 8. small things ======================= */
  console.log('8. a changed file is saved again, the title of a printed frame, a token request that hangs');
  p = await openPage('sample.html'); await clearAll(p);
  const big = 'x'.repeat(60000), T8 = Date.now() - 1000;
  let r = await E(p, async (t) => { const one = await PV.save(null, [{ name: 'edges_changed.txt', text: t }]); const two = await PV.save(null, [{ name: 'edges_changed.txt', text: t.slice(0, 30011) + 'y' + t.slice(30012) }]); const three = await PV.save(null, [{ name: 'edges_changed.txt', text: t }]); return [one.saved.length, two.saved.length, three.saved.length, three.skipped.length]; }, big);
  check(JSON.stringify(r) === '[1,1,0,1]', 'a long file with one character changed is a new file and is saved at once; the unchanged one is "Already saved"');
  /* five more, each saved at the moment another page closes: every file in the folder of the test */
  for (let i = 0; i < 5; i++) { const q = await openPage('sample.html'); const gone = q.close(); await E(p, (j) => PV.save(null, [{ name: 'edges_closing_' + j + '.txt', text: 'x'.repeat(60000 + j) }]), i); await gone; }
  const landed = () => fs.readdirSync(DIR + '/dl').filter((f) => /^edges_c.*\.txt$/.test(f) && fs.statSync(DIR + '/dl/' + f).size >= 60000 && fs.statSync(DIR + '/dl/' + f).mtimeMs >= T8);
  for (let t = 0; t < 40 && landed().length < 6; t++) await sleep(250);
  check(landed().length === 6, 'the ' + landed().length + ' files saved here are all in the folder of the test, also the five saved while another page closed: ' + landed().join(', '));
  r = await E(p, async () => {
    const f = document.createElement('iframe'); f.srcdoc = '<title>Old title</title><p>x</p>'; document.body.appendChild(f);
    await new Promise((res) => (f.onload = res));
    const w = f.contentWindow; let calls = 0; w.print = () => { calls++; };            // a print window that stays open
    PV.printFrame(f, 'stem_sampling_plan'); PV.printFrame(f, 'stem_sampling_plan');
    const during = w.document.title; w.dispatchEvent(new Event('afterprint'));
    const out = { calls, during, after: w.document.title }; f.remove(); return out;
  });
  check(r.calls === 2 && r.during === 'stem_sampling_plan' && r.after === 'Old title', 'Print pressed twice: the title is "' + r.during + '" while printing and "' + r.after + '" afterwards');
  r = await E(p, async () => {
    const fetch0 = window.fetch, timeout0 = AbortSignal.timeout; let n = 0;
    AbortSignal.timeout = () => timeout0.call(AbortSignal, 400);
    window.fetch = (u, o) => { if (String(u).indexOf(PV.stac.PC_SAS) !== 0) return fetch0(u, o); n++; return new Promise((res, rej) => { if (o && o.signal) o.signal.addEventListener('abort', () => rej(o.signal.reason || new DOMException('aborted', 'AbortError'))); }); };
    const t = performance.now(), href = 'https://exampleacct.blob.core.windows.net/cont/a/b.tif';
    const one = await PV.stac.sign(href).then(() => 'signed', (e) => e.userMsg || String(e));
    const two = await PV.stac.sign(href).then(() => 'signed', (e) => e.userMsg || String(e));
    window.fetch = fetch0; AbortSignal.timeout = timeout0;
    return { one, two, n, ms: Math.round(performance.now() - t) };
  });
  check(r.n === 2 && r.ms < 5000 && r.one === 'Could not get access to the Planetary Computer files. Try again in a minute.' && r.two === r.one, 'a token request that never answers ends by itself, and the next try asks again (' + r.n + ' requests, ' + r.ms + ' ms with the time limit set to 0.4 s): "' + r.one + '"');
  await p.close();

  const real = errs.filter((e) => !/saved session/.test(e));
  check(!real.length, 'no page errors' + (real.length ? ': ' + real.slice(0, 4).join(' | ') : ''));
  check(refused.every((u) => /arcgisonline|openstreetmap|tile/.test(u)), 'no request leaves the computer except background map tiles, which the test refuses (' + refused.length + ' refused)');
  const home = (process.env.USERPROFILE || '').replace(/\\/g, '/') + '/Downloads';
  const stray = fs.existsSync(home) ? fs.readdirSync(home).filter((f) => { try { return Date.now() - fs.statSync(home + '/' + f).mtimeMs < 20 * 60000 && /worldcover_2021_v200_lesvos_demo_sampl|edges_c(hanged|losing)/.test(f); } catch (e) { return false; } }) : [];
  check(!stray.length, 'nothing was saved to the Downloads folder of the user' + (stray.length ? ': ' + stray.join(', ') : ''));
  await browser.close();
  console.log(fails ? fails + ' of ' + n + ' FAILED' : 'ALL PASSED (' + n + ' checks)');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
