/* Point Verification: the work folder. AGPL-3.0-or-later

   One folder for one assessment (Edge and Chrome: showDirectoryPicker, read and write). The page makes a small, fixed
   set of subfolders in it with their guides (README and CHECKLIST, as Markdown and as PDF), remembers the folder
   (IndexedDB pv1-wf, the handle only), offers the files it finds in the matching subfolder under every file button, opens the file windows there, and writes every result
   into its subfolder. Everything is optional: without a work folder, and in a browser that has no such folder window
   (Firefox, Safari), the pages work as before and results go to the downloads.

     map       you      the classified map, an area of interest          coordinator only
     images    you      the images to label on
     project   both     points and class list; the points for interpreters and the project file
     sample    page     the full sample and its record                    coordinator only: names the map class
     labels    page     labels and records (and the labels you receive)
     report    page     the report and its tables                         coordinator only

   An interpreter's folder has images, project and labels only, so nothing in it names the map class of a point: a file
   that does (a sample, a report) is never written there and goes to the downloads.

   No file that is in the folder is ever opened for writing, emptied or removed. A result with the name and the bytes of
   a file that is there is not written again. With the same name and other bytes it takes the next free number
   (sample_2.csv); files saved together take the same number, so a set stays a set.

   PV.workfolder.can()                 the browser has the folder window
   PV.workfolder.active()              a work folder is set (it may still wait for the one question of this visit)
   PV.workfolder.state()               'none' | 'locked' | 'on'
   PV.workfolder.names(k)              the names of set k of the sample files in this folder, null: use the long names
   PV.workfolder.fits(files)           true when these files can be saved under their own names (free, or there with these bytes)
   PV.workfolder.save(btn, files, opts, fallback)   what PV.save does, into the folder (js/util.js calls it)
   PV.workfolder.writeBlob(key, name, blob)         a copy held in memory, into a subfolder under a free name
   PV.workfolder.dirFor(key)           the handle of a subfolder after the user allowed the folder, else null
   PV.workfolder.fresh(handles)        remembered file handles; those inside the folder come back with one question
   PV.workfolder.make(dir, role, extra)  the subfolders and their guides in any folder handle; extra: the lines of START_HERE.md (js/share.js)
   PV.workfolder.writeNew(dir, name, bytes)  a new file; never over one that is there
   PV.workfolder.take(dir, role, lent) use this folder from now on; lent: in this tab only, until giveBack() (js/share.js)
   PV.workfolder.giveBack()            the folder that made way for a lent one is the work folder again
   PV.workfolder.lost()                the folder was found missing: the panel offers to choose it again
   PV.workfolder.tag()                 { id, name } of the folder that new work belongs to (not a lent one), null without one: the pages
                                       keep it with every setup, sample, comparison and labelling they save (js/session.js)
   PV.workfolder.use(id)               back to a folder that was used before, by its id, inside a click: true when it is the work folder
                                       (or nothing had to change), false when the page should stop, 'gone' when it is not on the disk
   PV.workfolder.page({ busy, lost })  what a page says before the folder changes: busy() names work that still runs (the folder
                                       stays), lost() names what could not be kept (the user is asked)
   PV.workfolder.asking(kind, fn)      fn asks the browser for a folder or a permission: a notice points to its question while it waits
   The event "pv-workfolder" on document says that the folder was set, connected or dropped. Its detail has chosen: true
   when the user chose the folder (lent: true while a shared folder is used in place of the user's own), with from, the tag of the one before: every page then puts the work of another folder
   aside, saved, and starts clean; it says in detail.kept what that was and the name of its folder ({ what, name }), and the panel tells the user. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const esc = (s) => PV.esc(s);
  const CAN = typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
  const $ = (id) => document.getElementById(id);

  /* ---------------- the layout ---------------- */
  const DIRS = {
    map: { coord: ['You put', 'the classified map, and an area of interest if you have one'] },
    images: { coord: ['You put', 'the images to label on'], interp: ['You put', 'the image you were given'] },
    project: { coord: ['Both', 'the points and class list you bring. The page saves the points for interpreters and the project file here'], interp: ['You put', 'the project file and the points file you were given'] },
    sample: { coord: ['The page saves', 'the full sample and the sampling record. Not for interpreters'] },
    labels: { coord: ['The page saves', 'the labels and the record of each interpreter. Put the labels you receive here too'], interp: ['The page saves', 'your labels and your record. Send these two files back'] },
    report: { coord: ['The page saves', 'the accuracy report and its tables'] }
  };
  const ROLES = { coord: ['map', 'images', 'project', 'sample', 'labels', 'report'], interp: ['images', 'project', 'labels'] };
  const ROLE_TEXT = { coord: 'The whole assessment: sample, labelling, comparison', interp: 'Labelling only, as an interpreter' };
  /* The guides: README and CHECKLIST in the folder, a README in every subfolder, each as Markdown and as PDF. They are
     written in workfolder/ and packed by tools/make_workfolder.js into js/workfolder_pack.js, which is loaded only when a
     folder needs them. The first line of README.md says which task a folder was made for. A folder made before 0.7.0 has a
     README.txt instead; it stays, and the guides are added beside it. GUIDES goes up when a new guide is added, so that the
     folders that are remembered get it too. */
  const GUIDES = 1, START = 'START_HERE.md', HEAD = { coord: '# Point Verification work folder: the whole assessment', interp: '# Point Verification work folder: labelling only' };
  const ZIP = { coord: 'workfolder/point_verification_work_folder.zip', interp: 'workfolder/point_verification_labelling_folder.zip' };
  const README = 'README.txt', NOTE = 'Point Verification work folder';      // of 0.5.0 and 0.6.0
  const NOTE_INTERP = 'One folder for the labelling of one project.';
  /* in a work folder the sample page names its files without the name of the map: the folder is one assessment */
  const NAMES = { csv: 'sample.csv', gj: 'sample.geojson', json: 'sampling.json', int: 'points.csv' };
  /* where a result goes, from its name (the pages name their files; a file may also say f.dir itself), and the shorter
     name it has there: the folder is one assessment, so the name of the map and the date are left out */
  const ROUTE = [
    [/(^|_)sample_interpreters(_\d+)?\.csv$|^points(_\d+)?\.csv$/i, 'project'],
    [/_project(_\d+)?\.json$/i, 'project'],
    [/(^|_)sample(_\d+)?\.(csv|geojson)$|(^|_)sampling(_\d+)?\.json$/i, 'sample'],
    [/(^|_)aoi(_\d+)?\.(geojson|gpkg)$/i, 'map'],
    [/_(labels|record|trace|decisions)(_\d+)?\.(csv|json|jsonl)$/i, 'labels'],
    [/(^|_)(accuracy_report|tables|disagreements)(_draft)?(_\d+)?\.(html|md|csv)$/i, 'report']
  ];
  const SHORT = /^.+_(aoi\.(?:geojson|gpkg)|ACCURACY_REPORT(?:_DRAFT)?\.(?:html|md)|(?:TABLES|DISAGREEMENTS)(?:_DRAFT)?\.csv)$/;
  const keyOf = (f) => { if (f.dir != null) return f.dir; for (const [re, k] of ROUTE) if (re.test(f.name)) return k; return ''; };
  const DECIDED = /^.+_(decided-.+_(?:labels\.csv|decisions\.json))$/;      // of Resolve disagreements: the id of the person stays as typed
  const nameIn = (f) => { const m = SHORT.exec(f.name), d = !m && DECIDED.exec(f.name); return m ? m[1].toLowerCase() : d ? d[1] : f.name; };
  const mine = (key) => !key || ROLES[ST.role].includes(key);  // an interpreter's folder takes nothing that names the map class

  /* ---------------- the folder the page remembers ---------------- */
  const ST = { dir: null, id: '', name: '', role: 'coord', state: 'none', gone: false, sub: {}, keep: {}, guides: 0, ready: null };   // guides: the number of the guides that are in it. keep: the remembered subfolders, to open a file window in them before the folder is connected
  const UI = { open: false, choose: false, role: 'coord', ask: null, tree: false, older: new Set(), err: '', busy: false, answered: 0, kept: null };   // kept: { what, name } the work that was put aside with the last change, and its folder
  function idb(mode, fn) {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((res, rej) => {
      const o = indexedDB.open('pv1-wf', 1);
      o.onupgradeneeded = () => o.result.createObjectStore('kv');
      o.onerror = () => rej(o.error);
      o.onsuccess = () => {
        const db = o.result, t = db.transaction('kv', mode);
        let q = null, out = null;
        try { q = fn(t.objectStore('kv')); } catch (e) { db.close(); rej(e); return; }
        if (q) q.onsuccess = () => { out = q.result; };
        t.oncomplete = () => { db.close(); res(out); };
        t.onerror = t.onabort = () => { db.close(); rej(t.error); };
      };
    }).catch(() => null);
  }
  const fire = (more) => { const detail = Object.assign({ state: ST.state, name: ST.name, role: ST.role, lent: !!OWN }, more); try { document.dispatchEvent(new CustomEvent('pv-workfolder', { detail })); } catch (e) { /* no listeners */ } if (more && more.chosen) UI.kept = detail.kept || null; paint(); decorateSoon(); return detail; };

  /* ---------------- which folder is which ----------------
     Every folder that was used has an id, kept with its handle (the entry "known", the last one used first). Work that
     is saved carries the id of its folder, so that it is offered when that folder is chosen again. Two handles are the
     same folder when the browser says so (isSameEntry), never by their name: two folders can have the same one, and a
     folder that was moved or renamed is another one, unless the user chooses it again when the page says that it is gone. */
  const KNOWN_MAX = 60;
  const newId = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  const known = async () => ((await idb('readonly', (s) => s.get('known'))) || []).filter((k) => k && k.id && k.dir);
  const sameDir = async (a, b) => { try { return !!a && !!b && (await a.isSameEntry(b)); } catch (e) { return false; } };
  let refind = false;                                         // "Choose it again", after the folder was moved or renamed: the open work goes on in the one that is chosen
  async function idOf(dir) {
    if (ST.id && (await sameDir(ST.dir, dir))) return ST.id;
    for (const k of await known()) if (await sameDir(k.dir, dir)) return k.id;
    return refind && ST.id && !OWN ? ST.id : newId();
  }
  const entry = () => ({ id: ST.id, dir: ST.dir, role: ST.role, name: ST.name, sub: ST.keep, guides: ST.guides, made: new Date().toISOString() });
  async function remember() {
    const o = entry(), l = [o].concat((await known()).filter((k) => k.id !== o.id)).slice(0, KNOWN_MAX);
    await idb('readwrite', (s) => { s.put(o, 'folder'); return s.put(l, 'known'); });
  }
  let turning = 0;                                            // a folder is being made ready: work saved meanwhile gets its tag with the next save
  const tag = () => { const F = OWN || ST; return turning || !F.id || F.state === 'none' ? null : { id: F.id, name: F.name }; };
  /* before the folder changes: work that still runs keeps it, and what cannot be kept is asked about */
  let HOST = { busy: () => '', lost: () => '' };
  function running() {
    const on = (o) => !!(o && o.busy), P = PV;
    if (P.share && on(P.share._U)) return 'Share is still at work';
    if ((P.overviews && on(P.overviews._UI)) || (P.tiffwrite && on(P.tiffwrite._UI))) return 'a copy of a file is still being saved';
    if (on(P.stacState) || (P.stacState && on(P.stacState.load)) || (P.elevation && on(P.elevation._U)) || (P.composite && on(P.composite._L)) || (P.lcState && (on(P.lcState) || on(P.lcState.c)))) return 'an image or a map is still being read';
    return HOST.busy() || '';
  }
  const stay = () => { const r = running(); return r ? 'The folder was not changed, because ' + r + '. Wait until it is ready, or cancel it, and try again.' : ''; };
  const allowed = async (h, ask) => {
    try {
      let p = h.queryPermission ? await h.queryPermission({ mode: 'readwrite' }) : 'granted';
      if (p !== 'granted' && ask && h.requestPermission) p = await asking('allow', () => h.requestPermission({ mode: 'readwrite' }));
      return p === 'granted';
    } catch (e) { return false; }
  };
  /* The question of the browser itself (may this page read and save there?) stands at the top of its window and is easy to
     miss, and a page can neither move it nor see it. So while an answer is awaited the page darkens and says in the middle
     where to look; the notice goes with the answer, whichever it is. kind: 'folder' (a window to choose the folder comes
     first), 'allow' (the folder is known) or 'files' (files the browser remembers). fn runs at once, inside the click that
     lets the browser ask; an answer that is there within a moment shows no notice. */
  const ASKS = {
    folder: ['First choose the folder, then press Allow at the top of the window', ['In the window that opened, choose the folder or make a new one.', 'The browser then asks at the top of this window if the page may save in it. Allow it, or the folder cannot be used.']],
    allow: ['Press Allow at the top of the window', ['The browser asks there if the page may read and save in your folder. This page waits for your answer.']],
    files: ['Press Allow at the top of the window', ['The browser asks there if the page may read your files again. This page waits for your answer.']]
  };
  let waiting = [];
  function paintAsk() {
    const w = waiting.filter((x) => x.due && !x.hidden).pop();
    let el = $('wfAsk');
    if (!w) { if (el) el.remove(); return; }
    if (el && el._w === w) return;
    if (!el) { el = document.createElement('div'); el.id = 'wfAsk'; document.body.appendChild(el); }
    el._w = w;
    const [t, l] = ASKS[w.kind];
    el.innerHTML = '<div class="wfask-b" role="alert"><svg width="54" height="54" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 21V4M5 11l7-7 7 7"/></svg><b>' + t + '</b>' +
      (l.length > 1 ? '<ol>' + l.map((x) => '<li>' + x + '</li>').join('') + '</ol>' : '<p>' + l[0] + '</p>') + '<button type="button" class="lnk" data-wf-hide>Hide this message</button></div>';
  }
  async function asking(kind, fn) {
    const w = { kind, due: false, hidden: false }, t = setTimeout(() => { w.due = true; paintAsk(); }, 200);
    waiting.push(w);
    try { return await fn(); } finally { clearTimeout(t); waiting = waiting.filter((x) => x !== w); paintAsk(); }
  }
  /* the one question of a visit: asked inside the click that needs the folder. True when the page may read and save there */
  let unlocking = null;
  function unlock() {
    if (!ST.dir) return Promise.resolve(false);
    if (unlocking) return unlocking;
    unlocking = allowed(ST.dir, true).then((ok) => {
      unlocking = null;
      const was = ST.state; ST.state = ok ? 'on' : 'locked';
      if (!ok) ST.sub = {};
      if (was !== ST.state) { cache.clear(); fire(); topUp(); }
      return ok;
    });
    return unlocking;
  }
  async function subdir(key) {
    if (!key) return ST.dir;
    if (!ST.sub[key]) ST.sub[key] = await ST.dir.getDirectoryHandle(key, { create: true });
    return ST.sub[key];
  }
  /* the folder on the disk is not where it was (moved, renamed, a drive that is not connected), or is there again */
  const setGone = (on) => { if (ST.gone !== on) { ST.gone = on; paint(); } };
  const lost = (e) => !!e && e.name === 'NotFoundError';
  /* fn once more after the subfolders are looked up again: the user may have removed or renamed one of them meanwhile */
  async function again(fn) {
    try { return await fn(); } catch (e) { if (!lost(e)) throw e; ST.sub = {}; return fn(); }
  }
  const dirFor = async (key) => { try { return mine(key) && (await unlock()) ? await subdir(key) : null; } catch (e) { console.warn('work folder', e); return null; } };
  async function has(dir, name) {
    try { await dir.getFileHandle(name); return true; }
    catch (e) { if (e && e.name === 'NotFoundError') return false; if (e && e.name === 'TypeMismatchError') return true; throw e; }
  }
  const firstLine = (b) => new TextDecoder().decode(b.subarray(0, 400)).split(/\r?\n/)[0].trim();
  /* the task a README says the folder was made for; '' for a README of another program */
  const noteOf = (b) => {
    if (!b || b === 'taken') return '';
    const l = firstLine(b), r = Object.keys(HEAD).find((k) => HEAD[k] === l);
    return r || (l === NOTE ? (new TextDecoder().decode(b.subarray(0, 4000)).includes(NOTE_INTERP) ? 'interp' : 'coord') : '');
  };
  /* the script with the guides, once. Null when it cannot be loaded (offline since the page was opened): asked again next time */
  let packing = null;
  function pack() {
    if (PV.workfolderPack) return Promise.resolve(PV.workfolderPack);
    if (!packing) packing = new Promise((res) => {
      const s = document.createElement('script'); s.src = 'js/workfolder_pack.js';
      s.onload = () => res(PV.workfolderPack || null);
      s.onerror = () => { s.remove(); packing = null; console.warn('work folder: js/workfolder_pack.js could not be loaded'); res(null); };
      document.head.appendChild(s);
    });
    return packing;
  }
  /* One guide, its Markdown and its PDF under the same number. A file of that name that is there is never changed: one of
     another program, or of the other task, stays, and the guide takes the next free number (README_2.md, README_2.pdf).
     The guide itself, also one the user wrote in or one of another version, counts as there. */
  async function putGuide(dir, name, g) {
    const md = new TextEncoder().encode(g.md), pdf = Uint8Array.from(atob(g.pdf), (c) => c.charCodeAt(0)), head = firstLine(md);
    for (let k = 1; k <= 500; k++) {
      const n = numbered(name + '.md', k), p = numbered(name + '.pdf', k), cur = await bytesAt(dir, n), had = await bytesAt(dir, p, pdf.length);
      const mine = !!cur && cur !== 'taken' && firstLine(cur) === head;
      if (mine && !(had === null && same(cur, md))) return;
      if (!mine && (cur !== null || (had !== null && (had === 'taken' || !same(had, pdf))))) continue;
      if (!mine) await writeNew(dir, n, md);
      if (had === null) await writeNew(dir, p, pdf);
      return;
    }
  }
  /* true when every guide of the task is in the folder */
  async function putGuides(dir, role, sub) {
    const P = await pack(); if (!P) return false;
    await Promise.all(Object.keys(P[role]).map((t) => { const i = t.indexOf('/'); return putGuide(i < 0 ? dir : sub[t.slice(0, i)], t.slice(i + 1), P[role][t]); }));
    return true;
  }
  async function makeDirs(dir, role) {
    const sub = {};
    for (const k of ROLES[role]) sub[k] = await dir.getDirectoryHandle(k, { create: true });
    return sub;
  }
  /* the subfolders of a task and the guides, in any folder: nothing that is there is changed. extra: what to do with this
     one project (js/share.js), in a file of its own, so that README.md and README.pdf stay the same words */
  async function make(dir, role, extra) {
    const sub = await makeDirs(dir, role), told = await putGuides(dir, role, sub);
    if (extra) {
      const b = new TextEncoder().encode(['# Start here', '', ...extra].concat(told ? ['Every step is in `CHECKLIST`, and `README` says how the folder works. Both are here as Markdown and as PDF.', ''] : [], 'Made by ' + PV.APP + ' ' + PV.VERSION + ' on ' + new Date().toISOString().slice(0, 10) + '.', '').join('\n'));
      for (let k = 1; k <= 500; k++) if ((await bytesAt(dir, numbered(START, k))) === null) { await writeNew(dir, numbered(START, k), b); break; }
    }
    return sub;
  }
  /* a remembered folder that was made before there were guides (or without the internet) gets them once, a moment after it
     is connected, so that a save that asked for the folder comes first */
  let topping = 0;
  function topUp() {
    clearTimeout(topping);
    if (ST.state !== 'on' || ST.guides === GUIDES || OWN) return;
    topping = setTimeout(() => inTurn(async () => {
      const { dir, role } = ST;
      if (ST.state !== 'on' || ST.guides === GUIDES || OWN) return;
      try { if (!(await putGuides(dir, role, await makeDirs(dir, role)))) return; } catch (e) { console.warn('work folder', e); return; }
      if (ST.dir !== dir) return;
      ST.guides = GUIDES;
      const o = await idb('readonly', (s) => s.get('folder'));
      if (o && o.dir && (await o.dir.isSameEntry(dir))) await idb('readwrite', (s) => s.put(Object.assign(o, { guides: GUIDES }), 'folder'));
      const l = await known(), k = l.find((x) => x.id === ST.id); if (k) { k.guides = GUIDES; await idb('readwrite', (s) => s.put(l, 'known')); }
      if (!$('toast').classList.contains('on')) PV.toast('Guides added to your work folder: README and CHECKLIST, as Markdown and as PDF.', 5000);
    }), 1500);
  }
  /* what a folder holds before the page makes anything in it: how many things, and the task it was made for when it is
     a work folder already ('' when it is not) */
  async function look(dir) {
    let n = 0, was = '';
    const names = new Set();
    for await (const [name] of dir.entries()) { n++; names.add(name); if (n >= 500) break; }
    for (const n of ['README.md', README]) for (let k = 1; k <= 20 && names.has(numbered(n, k)); k++) { const r = noteOf(await bytesAt(dir, numbered(n, k))); if (r) was = was === 'coord' ? was : r; }
    if (was && ['map', 'sample', 'report'].some((d) => names.has(d))) was = 'coord';      // it names the map class, whatever the text says
    return { n, was };
  }
  let OWN = null;                                             // the folder that is remembered, while a lent one is used
  async function take(dir, role, lent, chosen) {
    let sub, told, id;
    turning++;
    try { sub = await makeDirs(dir, role); told = await putGuides(dir, role, sub); id = await idOf(dir); } finally { turning--; }
    const from = tag();
    OWN = lent ? OWN || Object.assign({}, ST) : null;
    Object.assign(ST, { dir, id, name: dir.name, role, state: 'on', gone: false, sub, keep: sub, guides: told ? GUIDES : 0 });
    cache.clear(); wrote.clear(); UI.older.clear();
    Object.assign(UI, { choose: false, ask: null, tree: true, err: '', busy: false });
    refind = false;
    fire(chosen ? { chosen: true, from } : undefined);
    if (lent) { PV.toast('Your labels are saved in ' + dir.name + '.', 3000); return; }      // the rest was said before Start (js/share.js)
    await remember();
    PV.toast('Work folder ready: ' + dir.name + '. Results are saved there from now on.' + (told ? '' : ' Its guides (README, CHECKLIST) could not be loaded and are added on a later visit.') + (UI.kept ? ' ' + keptText() : ''), UI.kept ? 9000 : told ? 5000 : 7000);
  }
  const keptText = () => UI.kept.what + ' is kept with the folder ' + UI.kept.name + '. Choose that folder again to go on with it.';
  /* a folder that was used before, by its id: the work the user goes on with belongs to it. Nothing is made in it now; what
     is missing (a subfolder, a guide) comes with the first use, so that the questions about files follow inside the click */
  let told = '';                                              // the work whose Continue said already what would be lost
  async function use(id) {
    const now = tag();
    if (!CAN || !id || !now || now.id === id) return true;                          // no folder is used: the work goes on without one, as before
    const no = stay(); if (no) { PV.toast(no, 7000); return false; }
    const lost = HOST.lost();
    if (lost && told !== id) { told = id; PV.toast(lost + ' Press Continue again to go on without it.', 12000); return false; }
    const k = (await known()).find((x) => x.id === id);
    if (!k) return 'gone';
    if (!(await allowed(k.dir, true))) { PV.toast('This work belongs to the folder ' + k.name + ', and the browser did not allow it. Press Continue again to be asked again.', 7000); return false; }
    try { await k.dir.entries().next(); } catch (e) { console.warn('work folder', e); PV.toast('The folder ' + k.name + ' of this work is not where it was. The work goes on in ' + ST.name + '.', 7000); return 'gone'; }
    OWN = null; told = '';
    Object.assign(ST, { dir: k.dir, id: k.id, name: k.name, role: k.role === 'interp' ? 'interp' : 'coord', state: 'on', gone: false, sub: {}, keep: k.sub || {}, guides: k.guides || 0 });
    cache.clear(); wrote.clear(); UI.older.clear();
    Object.assign(UI, { choose: false, ask: null, tree: false, err: '', role: ST.role });
    fire({ chosen: true, from: now }); topUp();
    PV.toast('Work folder: ' + ST.name + '. ' + (UI.kept ? keptText() : 'This work belongs to it.'), UI.kept ? 9000 : 4000);
    await remember();
    return true;
  }
  /* after a save that still runs: its files stay together */
  const giveBack = () => (OWN ? inTurn(() => { if (!OWN) return; Object.assign(ST, OWN); OWN = null; cache.clear(); wrote.clear(); UI.older.clear(); Object.assign(UI, { choose: false, ask: null, tree: false, err: '' }); fire(); }) : Promise.resolve());
  /* the window that asks for the folder, inside the click */
  async function choose(role) {
    if (!CAN || UI.busy) return;
    let dir = null;
    UI.err = stay(); if (UI.err) { UI.choose = true; UI.answered++; paint(); return; }
    try { dir = await asking('folder', () => window.showDirectoryPicker({ id: 'pv-work', mode: 'readwrite' })); }
    catch (e) { if (!(e && e.name === 'AbortError')) { console.warn('work folder', e); UI.err = 'The browser could not open the window that asks for a folder.'; paint(); } return; }
    UI.busy = true;
    try {
      const seen = await look(dir);
      if (seen.n && seen.was !== role) { UI.ask = { dir, role, n: seen.n, was: seen.was }; UI.open = true; }      // other things in it, or made for the other task: asked first
      else await change(dir, role);
    } catch (e) { console.warn('work folder', e); UI.err = /TypeMismatch/.test(e && e.name) ? 'This folder has a file with the name of one of the folders to make. Choose another folder.' : 'The page could not make the folders there. Choose another folder.'; }
    UI.busy = false; UI.answered++; paint();
  }
  /* the folder the user chose, unless work still runs, or something open cannot be kept: that is asked first (sure) */
  async function change(dir, role, sure) {
    UI.err = stay(); if (UI.err) { UI.ask = null; UI.choose = true; paint(); return; }
    const now = tag(), other = now ? now.id !== (await idOf(dir)) : false, lost = other && !sure ? HOST.lost() : '';
    if (lost) { UI.ask = { dir, role, lost }; UI.open = true; paint(); return; }
    await take(dir, role, false, true);
  }
  async function forget() {
    if (OWN) { await giveBack(); PV.toast('Your work folder is ' + ST.name + ' again.', 4000); return; }
    Object.assign(ST, { dir: null, id: '', name: '', state: 'none', gone: false, sub: {}, keep: {} });
    Object.assign(UI, { choose: false, ask: null, tree: false, err: '', kept: null });
    cache.clear(); wrote.clear(); fire();
    await idb('readwrite', (s) => s.delete('folder'));
    PV.toast('The work folder is no longer used. The folder and its files stay as they are.', 5000);
  }

  /* ---------------- saving ---------------- */
  const numbered = (name, k) => { if (k === 1) return name; const d = name.lastIndexOf('.'); return d > 0 ? name.slice(0, d) + '_' + k + name.slice(d) : name + '_' + k; };
  const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
  /* the bytes of a file that is there: null when there is none, 'taken' for a folder of that name, a file of another size
     than the one asked for, or one that another program keeps from being read */
  async function bytesAt(dir, name, size) {
    let h;
    try { h = await dir.getFileHandle(name); }
    catch (e) { if (e && e.name === 'NotFoundError') { await dir.entries().next(); return null; } if (e && e.name === 'TypeMismatchError') return 'taken'; throw e; }   // the look at the folder tells a free name from a folder that is gone
    try { const f = await h.getFile(); return size != null && f.size !== size ? 'taken' : new Uint8Array(await f.arrayBuffer()); }
    catch (e) { if (e && e.name === 'NotReadableError') return 'taken'; throw e; }
  }
  /* a NEW file with these bytes: never called for a name that is taken */
  async function writeNew(dir, name, bytes) {
    const h = await dir.getFileHandle(name, { create: true });
    if ((await h.getFile()).size !== 0) throw new Error('taken');   // made by another program a moment ago: not ours to write
    try {
      const w = await h.createWritable(); await w.write(bytes); await w.close();
      if ((await h.getFile()).size !== (bytes.size != null ? bytes.size : bytes.length)) throw new Error('short write');
    } catch (e) { try { await dir.removeEntry(name); } catch (x) { /* the file this call began */ } throw e; }
    return h;
  }
  /* what this tab wrote: a file whose text holds the moment of the export (f.same) is the same file while f.same is */
  const wrote = new Map();
  const bytesOf = async (f) => new Uint8Array(await new Blob([f.text], { type: f.mime || 'text/plain;charset=utf-8' }).arrayBuffer());
  /* one save after the other: a second click while the first still writes finds its files there */
  let chain = Promise.resolve();
  const inTurn = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  /* the names of the sample files, set k. Null without a work folder, and in the folder of an interpreter */
  const names = (k) => { if (ST.state === 'none' || ST.role !== 'coord') return null; const o = {}; for (const q of Object.keys(NAMES)) o[q] = numbered(NAMES[q], k || 1); return o; };
  /* can these files be saved under their own names? True when each name is free or its file has these bytes, and when the
     folder cannot be looked into just now */
  async function fits(files) {
    if (ST.state !== 'on') return true;
    try {
      for (const f of files) {
        if (!mine(keyOf(f))) continue;
        const b = await bytesOf(f), cur = await again(async () => bytesAt(await subdir(keyOf(f)), nameIn(f), b.length));
        if (cur !== null && (cur === 'taken' || !same(cur, b))) return false;
      }
    } catch (e) { console.warn('work folder', e); }
    return true;
  }
  async function putAll(files) {
    const items = [], had = [];
    for (const f of files) {
      const key = keyOf(f), name = nameIn(f), w = wrote.get(key + '/' + name), dir = await subdir(key);
      if (f.same != null && w && w.same === String(f.same) && (await has(dir, w.n))) { had.push({ f, key, n: w.n }); continue; }
      items.push({ f, key, name, dir, bytes: await bytesOf(f) });
    }
    /* the number of the set: the first one under which every file is free, or is there already with these bytes */
    let k = 1, plan = [];
    for (; items.length; k++) {
      plan = [];
      for (const it of items) {
        const n = numbered(it.name, k), cur = await bytesAt(it.dir, n, it.bytes.length);
        if (cur === null) plan.push({ it, n, write: true });
        else if (cur !== 'taken' && same(cur, it.bytes)) plan.push({ it, n, write: false });
        else { plan = null; break; }
      }
      if (plan) break;
      if (k > 500) throw new Error('no free name');
    }
    const done = [];
    for (const p of plan) {
      if (p.write) { await writeNew(p.it.dir, p.n, p.it.bytes); done.push({ f: p.it.f, key: p.it.key, n: p.n }); } else had.push({ f: p.it.f, key: p.it.key, n: p.n });
      if (p.it.f.same != null) wrote.set(p.it.key + '/' + p.it.name, { same: String(p.it.f.same), n: p.n });
    }
    return { done, had, k: done.length ? k : 1 };
  }
  /* PV.save into the folder. fallback(btn, files, opts): the downloads, when the folder cannot take the files.
     opts.number: the number the files carry already (the sample page names its set itself) */
  async function save(btn, files, opts, fallback) {
    opts = opts || {};
    const down = (why) => fallback(btn, files, Object.assign({}, opts, { ms: 7000, say: (l) => 'The work folder ' + why + '. Saved to your downloads instead' + (l.length === 1 ? ': ' + l[0] : ' (' + l.length + ' files). ' + PV.SAVE_SEVERAL) }));
    if (!files.length) return { saved: [], skipped: [] };
    if (files.some((f) => !mine(keyOf(f)))) return down('is for labelling only');
    if (!(await unlock())) return down('is not connected');
    let res;
    try { res = await inTurn(() => again(() => putAll(files))); setGone(false); }
    catch (e) {
      console.warn('work folder', e);
      if (lost(e)) { setGone(true); return down('is not where it was'); }
      if (e && e.name === 'NotAllowedError') { ST.state = 'locked'; ST.sub = {}; fire(); return down('is not connected'); }      // taken back in the browser during the visit
      return down('could not be written');
    }
    cache.clear(); decorateSoon();
    const at = (x) => (x.key ? x.key + '/' : '') + x.n, d = res.done, h = res.had, no = Math.max(res.k, opts.number || 1);
    const keys = Array.from(new Set(d.map((x) => x.key || ST.name)));
    const say = !d.length ? 'Already in your work folder: ' + (h.length === 1 ? at(h[0]) : 'these ' + h.length + ' files')
      : d.length === 1 ? 'Saved in your work folder: ' + at(d[0]) + (no > 1 ? '. The file that was there was kept.' : '') + (h.length ? ' ' + (h.length === 1 ? 'The other file was' : 'The other ' + h.length + ' were') + ' already there.' : '')
      : 'Saved ' + d.length + ' ' + (opts.what || 'files') + ' in your work folder (' + keys.join(', ') + ')' + (no > 1 ? ' with the number ' + no + '. The files that were there were kept.' : '.') + (h.length ? ' ' + (h.length === 1 ? 'One was' : h.length + ' were') + ' already there.' : '');
    PV.toast(say, opts.ms || (d.length > 1 || no > 1 ? 6000 : 3500));
    const tEl = $('toast');
    if (btn && tEl && btn.getBoundingClientRect) {              // never over the button that was pressed (as PV.save)
      const a = tEl.getBoundingClientRect(), b = btn.getBoundingClientRect();
      if (a.width && b.width && a.left < b.right + 8 && a.right > b.left - 8 && a.top < b.bottom + 8 && a.bottom > b.top - 8) tEl.classList.add('up');
    }
    if (btn && d.length) { btn.classList.add('dl-ok'); clearTimeout(btn._savedT); btn._savedT = setTimeout(() => btn.classList.remove('dl-ok'), PV.SAVE_GUARD_MS || 5000); }
    return { saved: d.map((x) => x.f.name), skipped: h.map((x) => x.f.name), where: d.concat(h).map(at), number: no, folder: true };
  }
  /* a copy the page holds in memory (a GeoTIFF): into a subfolder under a name that is free. Null: use the downloads */
  async function writeBlob(key, name, blob) {
    try {
      const dir = await dirFor(key); if (!dir) return null;
      return await inTurn(async () => {
        for (let k = 1; k <= 500; k++) {
          const n = numbered(name, k);
          if (await has(dir, n)) continue;
          const handle = await writeNew(dir, n, blob);
          cache.clear(); decorateSoon();
          return { handle, name: n, where: (key ? key + '/' : '') + n };
        }
        return null;
      });
    } catch (e) { console.warn('work folder', e); }
    return null;
  }

  /* ---------------- remembered files that lie in the folder ----------------
     A saved session keeps a handle for each of its files, and the browser may ask about every one of them. The handles
     that lie inside the work folder are taken again from the folder, after its one question; the others stay as they
     are. Called inside the click, before any other question (js/session.js openHandles, js/app.js openRemembered). */
  async function fresh(hs) {
    if (!ST.dir || !hs || !hs.length || typeof ST.dir.resolve !== 'function') return hs;
    const where = (h) => (h && h.kind === 'file' ? ST.dir.resolve(h).catch(() => undefined) : Promise.resolve(null));
    let at = await Promise.all(hs.map(where));
    if (!at.some((p) => p) && !at.some((p) => p === undefined)) return hs;       // none of them is in the folder
    if (!(await unlock())) return hs;
    if (at.some((p) => p === undefined)) at = await Promise.all(hs.map(where));  // asked again now that the folder is open
    const out = hs.slice();
    for (let i = 0; i < hs.length; i++) {
      const p = at[i]; if (!p || !p.length) continue;
      try { let d = ST.dir; for (const part of p.slice(0, -1)) d = await d.getDirectoryHandle(part); out[i] = await d.getFileHandle(p[p.length - 1]); } catch (e) { /* moved since: the old handle answers */ }
    }
    return out;
  }

  /* ---------------- the files the folder offers ---------------- */
  const X = (s) => new RegExp('\\.(' + s + ')$', 'i');
  const POLY = { dirs: ['map'], ext: X('geojson|json|zip|gpkg'), first: /(^|_)aoi(_\d+)?\./i }, CLS = { dirs: ['project'], ext: X('json|csv|txt'), not: /(_(project|share)(_\d+)?\.json$|^points|sample)/i };
  const PROJ = { dirs: ['project'], ext: /project(_\d+)?\.json$/i }, SAMPLING = /(^|_)sampling(_\d+)?\.json$/i;
  /* the files that belong with a file and open with it: the record of a labels file, the full points of a sampling record
     (the first name that is there) */
  const withRecord = (n) => (/labels.*\.csv$/i.test(n) ? [n.replace(/labels(?!.*labels)/i, 'record').replace(/\.csv$/i, '.json')] : []);
  const withAll = (n) => (/(^|_)sampling\.json$/i.test(n) ? ['.csv', '.geojson'].map((e) => n.replace(/sampling\.json$/i, 'sample' + e)) : withRecord(n));
  /* every file input of the three pages, by its id: the subfolders it looks in and the files it takes. top: the file the
     step is about; until one is open (the function says so) its offer stands at the head of the step, before the guide */
  const INPUTS = {
    rfile: { dirs: ['images'], ext: X('tif|tiff'), top: () => !!PV.state && !PV.state.R },
    pfile: { dirs: ['project'], ext: X('csv|txt|tsv|geojson|json|zip|gpkg'), not: /(_(project|share)(_\d+)?\.json$|class)/i, top: () => !!PV.state && !PV.state.P },
    /* the classes of a project also from the sampling record: the page takes the names of its classes and nothing else of it
       (parseClasses in js/app.js). No other file of "sample", which names the map class of the points, is offered here */
    cfile: { dirs: ['project', 'sample'], ext: CLS.ext, not: /(_(project|share)(_\d+)?\.json$|^points|(^|_)sample)/i, only: { sample: SAMPLING }, first: /^(?!.*sampling(_\d+)?\.json$)/i, tag: (x) => (x.key === 'sample' ? 'the classes of your sample' : '') },
    clfile: CLS, coordProj: PROJ,
    projFile: { into: 'wfProj', lead: 'Project file in it:', dirs: ['project'], ext: /(project|share)(_\d+)?\.json$/i },
    limp: { dirs: ['labels'], ext: /_(labels|record)(_\d+)?\.(csv|json)$/i, mates: withRecord, main: /labels.*\.csv$/i },
    mfile: { dirs: ['map'], ext: X('tif|tiff|geojson|json|zip|gpkg'), not: /(^|_)aoi(_\d+)?\./i, top: () => (PV.smpState ? !PV.smpState.map : !!PV.cmpState && !PV.cmpState.map) },
    afile: POLY, lcFile: POLY,
    lfile: { dirs: ['labels', 'sample'], ext: X('csv|json|geojson'), not: /_(trace|decisions)/i, mates: withAll, many: true, apart: /(^|_)decided-/i, top: () => !!PV.cmpState && !PV.cmpState.labels.length },
    lcRecFile: { dirs: ['sample'], ext: /sampling(_\d+)?\.json$/i },
    rsFiles: { dirs: ['images'], ext: X('tif|tiff') }
  };
  const SHOW = 4, SHOW_MANY = 8, GUIDE = /^(README|CHECKLIST)(_\d+)?\.(md|pdf)$/i;      // GUIDE: files of the page itself, never listed as files of the user
  const cache = new Map();                                    // key -> { t, list }: a folder is listed again after a moment
  async function list(key) {
    const c = cache.get(key);
    if (c && Date.now() - c.t < 1500) return c.list;
    const out = [];
    try {
      const dir = await subdir(key);
      let n = 0;
      for await (const [name, h] of dir.entries()) {
        if (h.kind !== 'file' || /\.crswap$/i.test(name) || GUIDE.test(name)) continue;      // the browser's own file while it writes; the file itself is empty until then
        if (++n > 300) break;
        try { const f = await h.getFile(); if (f.size) out.push({ key, name, handle: h, size: f.size, t: f.lastModified }); } catch (e) { /* cannot be read just now */ }
      }
      setGone(false);
    } catch (e) { if (!ST.gone) console.warn('work folder', e); if (lost(e)) { if (ST.sub[key]) ST.sub = {}; else setGone(true); } }
    out.sort((a, b) => b.t - a.t || a.name.localeCompare(b.name));
    cache.set(key, { t: Date.now(), list: out });
    return out;
  }
  /* What a button offers, newest first. The versions of one result (points.csv, points_2.csv) are one entry: the last one,
     with the earlier ones behind it; only names the page gives to its results count as versions, so a user's own site.tif
     and site_2.tif stay two files. A file that belongs with another opens with it and is not named apart. */
  async function found(cfg) {
    let all = [];
    for (const k of cfg.dirs) if (ROLES[ST.role].includes(k)) all = all.concat(await list(k));
    all = all.filter((x) => cfg.ext.test(x.name) && !(cfg.not && cfg.not.test(x.name)) && !(cfg.only && cfg.only[x.key] && !cfg.only[x.key].test(x.name)));
    const there = new Set(all.map((x) => x.key + '/' + x.name)), fam = new Map();
    for (const x of all) {
      const m = /^(.*)_(\d+)(\.[^.]+)$/.exec(x.name), v = m && +m[2] >= 2 && keyOf(x) && there.has(x.key + '/' + m[1] + m[3]);
      const base = v ? m[1] + m[3] : x.name, id = x.key + '/' + base;
      if (!fam.has(id)) fam.set(id, { key: x.key, base, l: [], used: false });
      fam.get(id).l.push(Object.assign({ no: v ? +m[2] : 1 }, x));
    }
    fam.forEach((g) => g.l.sort((a, b) => b.no - a.no));
    if (cfg.mates) fam.forEach((g) => {
      const hs = cfg.mates(g.base).map((n) => fam.get(g.key + '/' + n)).filter(Boolean); if (!hs.length) return;
      hs.forEach((h) => (h.used = true));
      g.l.forEach((x) => (x.mate = hs[0].l.find((y) => y.no === x.no) || hs[0].l[0]));      // of the same export, else the last one
    });
    const out = Array.from(fam.values()).filter((g) => !g.used && !(cfg.main && !cfg.main.test(g.base))).map((g) => Object.assign({}, g.l[0], { older: g.l.slice(1) }));
    return out.sort((a, b) => (cfg.first ? cfg.first.test(b.name) - cfg.first.test(a.name) : 0) || b.t - a.t);
  }
  /* what "all" opens: not the decided labels of Resolve disagreements, which would count as one more interpreter (apart) */
  const allOf = (cfg, l) => l.filter((x) => !(cfg.apart && cfg.apart.test(x.name))).reduce((a, x) => a.concat(pathsOf(x)), []);
  const pathsOf = (x) => [x.key + '/' + x.name].concat(x.mate ? [x.mate.key + '/' + x.mate.name] : []);
  const sizeText = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
  const whenText = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  function offerHtml(id, cfg, l) {
    const dirs = cfg.dirs.filter((k) => ROLES[ST.role].includes(k)).join(', ');
    if (ST.state === 'locked') return cfg.into ? '' : '<span class="wflead">Your work folder ' + esc(ST.name) + ' is not connected in this visit.</span> <button type="button" class="btn sm wfbtn" data-wf-connect>Connect it</button>';
    if (!l.length) return '';
    const max = cfg.many ? SHOW_MANY : SHOW, more = l.length - max, shown = l.slice(0, max), older = shown.reduce((a, x) => a.concat(x.older), []), open = UI.older.has(id) && older.length > 0;
    const one = (x) => '<span class="wfone"><button type="button" class="btn sm wfbtn" data-wf-open="' + esc(id) + '" data-wf-file="' + esc(pathsOf(x).join('\n')) + '" title="' + esc(x.key + ', ' + sizeText(x.size) + ', ' + whenText(x.t) + (x.mate ? ', with ' + x.mate.name : '')) + '">' + esc(x.name) + '</button>' +
      (x.mate ? '<span class="muted wfplus">+ ' + (/\.json$/i.test(x.name) ? 'points' : 'record') + '</span>' : /_ovr(_\d+)?\.tiff?$/i.test(x.name) ? '<span class="muted wfplus">copy with overviews</span>' : cfg.tag && cfg.tag(x) ? '<span class="muted wfplus">' + cfg.tag(x) + '</span>' : '') + '</span>';
    const all = allOf(cfg, l);
    return '<span class="wflead">' + esc(cfg.lead || 'In your work folder (' + dirs + '):') + '</span> ' +
      (cfg.many && all.length > 1 ? '<button type="button" class="btn sm wfbtn" data-wf-all="' + esc(id) + '">all ' + all.length + ' files</button> ' : '') +
      shown.map(one).join(' ') + (open ? ' ' + older.map(one).join(' ') : '') +
      (more > 0 ? ' <span class="muted">and ' + more + ' more, newest first</span>' : '') +
      (older.length ? ' <button type="button" class="lnk wfold" data-wf-older="' + esc(id) + '" aria-expanded="' + open + '">' + (open ? 'hide the earlier ' + (older.length === 1 ? 'version' : 'versions') : older.length + ' earlier ' + (older.length === 1 ? 'version' : 'versions')) + '</button>' : '');
  }
  const hostOf = (inp, cfg) => {
    if (cfg.into) return { into: $(cfg.into) };
    const box = cfg.top && cfg.top() && document.querySelector('#stepBody .gbox');
    if (box) return { before: box };
    const lab = inp.closest('label') || (inp.id && document.querySelector('label[for="' + inp.id + '"]'));
    return { after: inp.closest('.drop') || (lab && (lab.closest('.row, p, .or') || lab)) || inp.parentElement };
  };
  let decT = 0, lookT = 0, decorating = false;
  const decorateSoon = () => { clearTimeout(decT); decT = setTimeout(decorate, 80); };
  async function decorate() {
    if (decorating) { decorateSoon(); return; }
    decorating = true;
    let shown = 0;
    try {
      for (const id of Object.keys(INPUTS)) {
        const cfg = INPUTS[id], inp = $(id), old = $('wfo-' + id);
        if (!inp || inp.type !== 'file' || inp.disabled || ST.state === 'none') { if (old) old.remove(); continue; }
        const at = hostOf(inp, cfg), seen = at.into || at.before || at.after;
        if (!seen || !seen.getClientRects().length) continue;                         // a screen that is not shown: nothing is listed for it
        shown++;
        const l = ST.state === 'on' ? await found(cfg) : [];
        if (!$(id)) continue;                                                          // the step was drawn again meanwhile
        const html = offerHtml(id, cfg, l), host = hostOf($(id), cfg);
        let el = $('wfo-' + id);
        if (cfg.into && !host.into) continue;
        if (host.into) { if (!el) { el = document.createElement('div'); el.id = 'wfo-' + id; el.className = 'wfoffer'; host.into.appendChild(el); } }
        else if (host.before) { if (!el || el.nextElementSibling !== host.before) { if (el) el.remove(); el = document.createElement('div'); el.id = 'wfo-' + id; el.className = 'wfoffer top'; host.before.insertAdjacentElement('beforebegin', el); } }
        else if (!host.after || !host.after.isConnected) continue;
        else if (!el || el.previousElementSibling !== host.after || el.classList.contains('top')) { if (el) el.remove(); el = document.createElement('div'); el.id = 'wfo-' + id; el.className = 'wfoffer'; host.after.insertAdjacentElement('afterend', el); }
        if (el._html !== html) { el._html = html; el.innerHTML = html; }       // written only when it changed: the focus stays where it is
        el.hidden = !html;
      }
    } finally { decorating = false; }
    /* while a file button is on screen the folder is looked at again every few seconds: a file the user just put there shows up */
    clearTimeout(lookT);
    if (shown && ST.state === 'on') lookT = setTimeout(lookAgain, 5000);
  }
  /* not while the page is hidden: it looks when the user comes back (the focus of the window, below) */
  function lookAgain() { if (document.visibilityState === 'hidden') lookT = setTimeout(lookAgain, 5000); else decorate(); }
  /* a file of the folder goes to the page as a chosen file does: with its handle where the page keeps handles */
  function deliver(inp, items) {
    if (!items.length || PV.emptyFile(items.map((x) => x.file), inp)) return;
    if (typeof inp._pvOpen === 'function') { inp._pvOpen(items); return; }
    const dt = new DataTransfer();
    items.forEach((x) => dt.items.add(x.file));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const handleAt = async (p) => { const i = p.indexOf('/'); return (await subdir(p.slice(0, i))).getFileHandle(p.slice(i + 1)); };
  const fileAt = async (p) => (await handleAt(p)).getFile();
  async function openOffer(id, paths) {
    const inp = $(id), cfg = INPUTS[id]; if (!inp || !cfg || inp.disabled) return false;
    const items = [];
    try {
      for (const p of paths) { const h = await handleAt(p); items.push({ file: await h.getFile(), handle: h }); }
    } catch (e) { console.warn('work folder', e); cache.clear(); decorateSoon(); PV.toast('That file is no longer in the work folder.', 4000); return false; }
    deliver($(id) || inp, items);
    return true;
  }
  /* The file window of a button opens in its subfolder, also while the folder waits for its question: a remembered handle
     is enough to name the place, and the file the user picks there comes with its own permission. */
  async function pickIn(inp, cfg) {
    const exts = String(inp.accept || '').split(',').map((s) => s.trim()).filter((s) => /^\.[a-z0-9]{1,16}$/i.test(s));
    const base = { multiple: !!inp.multiple };
    if (exts.length) base.types = [{ description: 'Files', accept: { 'application/octet-stream': exts } }];
    let hs = null;
    try {
      const key = cfg.dirs.find((k) => ROLES[ST.role].includes(k)) || '', sub = ST.state === 'on' ? await subdir(key).catch(() => ST.dir) : ST.keep[key] || ST.dir;
      try { hs = await window.showOpenFilePicker(Object.assign({ startIn: sub }, base)); }
      catch (e) { if (e && e.name === 'AbortError') return; hs = await window.showOpenFilePicker(base); }
    } catch (e) { if (!(e && e.name === 'AbortError')) { console.warn('work folder', e); inp.click(); } return; }
    const items = [];
    for (const h of hs) items.push({ file: await h.getFile(), handle: h });
    deliver(inp, items);
  }

  /* ---------------- what the user sees ---------------- */
  function treeHtml(role) {
    return '<table class="wftree"><tbody>' + ROLES[role].map((k) => { const d = DIRS[k][role] || DIRS[k].coord; return '<tr><th scope="row">' + k + '</th><td class="muted">' + d[0] + '</td><td>' + esc(d[1]) + '.</td></tr>'; }).join('') +
      '<tr><th scope="row">README</th><td class="muted">Guide</td><td>How to work with the folder. Each folder has its own README with the details.</td></tr>' +
      '<tr><th scope="row">CHECKLIST</th><td class="muted">Guide</td><td>What to do in every step, and the files it needs. Both guides are there as Markdown and as PDF.</td></tr></tbody></table>';
  }
  function askHtml() {
    const A = UI.ask, nm = esc(A.dir.name), other = '<button type="button" class="btn sm" data-wf-pick>Choose another folder</button>', back = '<button type="button" class="lnk" data-wf-back>Cancel</button>';
    const yes = (t) => '<button type="button" class="btn sm" data-wf-yes>' + t + '</button>';
    if (A.lost) return '<b>Work folder</b><p>' + esc(A.lost) + '</p><div class="row">' + yes('Change the folder') + '<button type="button" class="lnk" data-wf-back>Stay with ' + esc(ST.name) + '</button></div>';
    if (A.was === 'coord') return '<b>Work folder</b><p>' + nm + ' is the folder of a whole assessment. Its files name the map class of the points, so an interpreter needs another folder.</p><div class="row">' + other + yes('Use it for the whole assessment') + back + '</div>';
    if (A.was) return '<b>Work folder</b><p>' + nm + ' was made for labelling only. The page would add the folders map, sample and report and their guides to it and change nothing that is there.</p><div class="row">' + yes('Add them') + other + back + '</div>';
    return '<b>Work folder</b><p>' + nm + ' already holds ' + A.n + (A.n === 1 ? ' item' : ' items') + '. The page would add ' + ROLES[A.role].length + ' folders and their guides (README, CHECKLIST) to it and change nothing that is there.</p><div class="row">' + yes('Make them here') + other + back + '</div>';
  }
  function bodyHtml() {
    if (UI.ask) return askHtml();
    const info = PV.help && PV.help.btn ? PV.help.btn('workfolder') : '';
    if (ST.state === 'none' || UI.choose) return '<b>Work folder</b>' + info + '<p class="muted">One folder for an assessment: the page makes its subfolders, finds your files there and saves every result in its place.</p>' +
      Object.keys(ROLES).map((r) => '<label class="tog"><input type="radio" name="wfRole" value="' + r + '"' + (UI.role === r ? ' checked' : '') + '> ' + ROLE_TEXT[r] + ' <span class="muted">(' + ROLES[r].length + ' folders)</span></label>').join('') +
      '<div class="row"><button type="button" class="btn" data-wf-pick>Choose or make the folder</button><button type="button" class="lnk" data-wf-back>Cancel</button><span class="muted">The browser asks once to let the page read and save there.</span></div>' +
      '<p class="muted wfzip">Or take the empty folder as a zip and unzip it where you want it: ' + zipLinks() + '.</p>' +
      (UI.err ? '<div class="err" role="alert">' + esc(UI.err) + '</div>' : '');
    return '<div class="wfline"><div><b>Work folder: ' + esc(ST.name) + '</b> <span class="muted">' + (ST.role === 'interp' ? 'labelling only' : 'the whole assessment') + '</span>' + info + '</div>' +
      '<div class="wfacts"><button type="button" class="lnk" data-wf-tree aria-expanded="' + UI.tree + '">What goes where</button><button type="button" class="lnk" data-wf-change>Change the folder</button><button type="button" class="lnk" data-wf-stop>Stop using it</button></div></div>' +
      (ST.gone ? '<div class="row"><span>This folder is not where it was: moved, renamed, or on a drive that is not connected.</span><button type="button" class="btn sm" data-wf-pick>Choose it again</button></div>'
        : ST.state === 'locked' ? '<div class="row"><span>Not connected in this visit.</span><button type="button" class="btn sm" data-wf-connect>Connect it</button><span class="muted">The browser asks once, for the whole folder.</span></div>' : '') +
      (UI.kept ? '<p class="wfkept" id="wfKept">' + esc(keptText()) + '</p>' : '') +
      (UI.tree ? treeHtml(ST.role) : '') + '<div class="wfproj" id="wfProjSlot"></div>';
  }
  const waits = () => CAN && (UI.choose || !!UI.ask);          // the panel is open and waits for the user to choose the folder: it stands out
  /* the ready folders: plain files of the site, made by tools/make_workfolder.js */
  const zipLink = (role, text) => '<a href="' + ZIP[role] + '" download target="_blank" rel="noopener" data-wf-zip="' + role + '">' + text + '</a>';
  const zipLinks = () => zipLink('coord', 'the whole assessment') + ' or ' + zipLink('interp', 'labelling only');
  const NOFOLDER = 'Work folder: this browser cannot give a page a folder to read and save in, so files are opened one by one and results go to your downloads. Edge and Chrome can.';
  function paint() {
    /* the start page: one quiet line above the saved work and the four paths, because the folder comes first; in a
       browser that cannot, one line under them that says why */
    const paths = document.querySelector('#s-start .paths');
    let card = $('wfStart');
    if (paths && !card) {
      card = document.createElement('section'); card.id = 'wfStart'; card.className = CAN ? 'wfcard' : 'wfcard no'; card.setAttribute('aria-label', 'Work folder');
      const saved = $('resume'), top = saved && saved.nextElementSibling === paths ? saved : paths;
      if (CAN) paths.parentNode.insertBefore(card, top); else paths.insertAdjacentElement('afterend', card);
    }
    if (card) {
      const html = !CAN ? '<p class="muted" id="wfNo">' + NOFOLDER + '</p><p class="muted wfzip">Here you can work with a ready folder: a zip with the subfolders, a checklist and a guide for each, for ' + zipLinks() + '.</p>'
        : ST.state === 'none' && !UI.choose && !UI.ask ? '<div class="wfline"><div><b>Work folder</b> <span class="muted">(optional): one folder for an assessment. Your files are found there and every result is saved in its place.</span></div><button type="button" class="btn" data-wf-setup>Set up a work folder</button></div>'
        : '<div class="wfbody">' + bodyHtml() + '</div>';
      card.classList.toggle('waits', waits());
      if (card._html !== html) { card._html = html; card.innerHTML = html; const slot = card.querySelector('#wfProjSlot'); if (slot) slot.id = 'wfProj'; decorateSoon(); }
    }
    if (!CAN) return;
    /* every page: a quiet button in the header, and the same panel under it */
    const head = document.querySelector('header.app');
    let chip = $('wfChip');
    if (head && !chip) {
      chip = document.createElement('button'); chip.type = 'button'; chip.id = 'wfChip'; chip.className = 'btn wfchip'; chip.setAttribute('aria-haspopup', 'dialog');
      const right = head.querySelector('.aibtn') || head.querySelector('.grpl');
      if (right) head.insertBefore(chip, right); else head.appendChild(chip);
    }
    if (chip) {
      const t = ST.state === 'none' ? 'Work folder' : 'Work folder: <b>' + esc(ST.name) + '</b>' + (ST.state === 'locked' || ST.gone ? ' <span class="wfdot" aria-hidden="true"></span>' : '');
      if (chip._html !== t) { chip._html = t; chip.innerHTML = t; }
      chip.title = ST.state === 'none' ? 'Choose one folder for the files of an assessment' : ST.name + '. ' + (ST.gone ? 'This folder is not where it was' : ST.state === 'locked' ? 'Not connected in this visit' : 'Results are saved in this folder');
      chip.setAttribute('aria-expanded', String(UI.open));
    }
    let pop = $('wfPop');
    const onStart = !!(card && card.getClientRects().length);                 // on the start page the card is the panel
    if (UI.open && !onStart) {
      if (!pop) { pop = document.createElement('div'); pop.id = 'wfPop'; pop.className = 'wfpop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Work folder'); document.body.appendChild(pop); }
      const html = '<div class="wfbody">' + bodyHtml().replace('id="wfProjSlot"', '') + '</div>';
      if (pop._html !== html) { pop._html = html; pop.innerHTML = html; }
      pop.classList.toggle('waits', waits());
      const r = chip.getBoundingClientRect();
      pop.style.top = Math.round(r.bottom + 6 + window.scrollY) + 'px';
      const w = document.documentElement.clientWidth;          // under the button, and inside the window when it is narrow
      pop.style.right = Math.max(8, Math.min(Math.round(w - r.right), w - pop.offsetWidth - 8)) + 'px';
    } else if (pop) { pop.remove(); }
  }
  const roleNow = (root) => { const r = (root || document).querySelector('input[name=wfRole]:checked'); if (r) UI.role = r.value; return UI.role; };
  if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
    const t = e.target; if (!t || !t.closest) return;
    const hit = (sel) => t.closest(sel);
    if (hit('#wfChip')) {
      const card = $('wfStart');
      if (card && card.getClientRects().length) { if (ST.state === 'none') UI.choose = true; paint(); card.scrollIntoView({ block: 'center' }); const f = card.querySelector('button, input'); if (f) f.focus({ preventScroll: true }); }
      else { UI.open = !UI.open; paint(); }
      return;
    }
    if (hit('[data-wf-hide]')) { waiting.forEach((w) => { w.hidden = true; }); paintAsk(); return; }
    if (hit('[data-wf-setup]')) { UI.choose = true; paint(); const f = document.querySelector('#wfStart input[name=wfRole]'); if (f) f.focus(); return; }
    if (hit('[data-wf-pick]')) { if (!UI.ask) refind = ST.gone && !UI.choose; const role = UI.ask ? UI.ask.role : roleNow(t.closest('.wfbody')); UI.ask = null; choose(role); return; }
    if (hit('[data-wf-yes]')) { const a = UI.ask; if (a) change(a.dir, a.was === 'coord' ? 'coord' : a.role, !!a.lost).catch((x) => { console.warn('work folder', x); UI.ask = null; UI.err = 'The page could not make the folders there. Choose another folder.'; UI.choose = true; paint(); }); return; }
    if (hit('[data-wf-back]')) { UI.ask = null; UI.choose = false; UI.err = ''; if (ST.state === 'none') UI.open = false; paint(); return; }
    if (hit('[data-wf-tree]')) { UI.tree = !UI.tree; paint(); const b = document.querySelector('.wfbody [data-wf-tree]'); if (b) b.focus({ preventScroll: true }); return; }
    if (hit('[data-wf-older]')) { const id = hit('[data-wf-older]').dataset.wfOlder; if (UI.older.has(id)) UI.older.delete(id); else UI.older.add(id); decorate().then(() => { const b = document.querySelector('#wfo-' + id + ' [data-wf-older]'); if (b) b.focus({ preventScroll: true }); }); return; }
    if (hit('[data-wf-change]')) { UI.choose = true; UI.role = ST.role; paint(); return; }
    if (hit('[data-wf-stop]')) { forget(); return; }
    if (hit('[data-wf-connect]')) { unlock().then((ok) => { if (!ok) PV.toast('The browser did not allow the folder. Press Connect it again, or choose the folder again.', 6000); }); return; }
    const one = hit('[data-wf-open]'), all = hit('[data-wf-all]');
    if (one) { openOffer(one.dataset.wfOpen, one.dataset.wfFile.split('\n')); return; }
    if (all) { const id = all.dataset.wfAll; found(INPUTS[id]).then((l) => openOffer(id, allOf(INPUTS[id], l))); return; }
    if (UI.open && !hit('#wfPop')) { UI.open = false; paint(); }
    /* a file button: its window opens in the subfolder of the work folder (a click on the button; Enter and Space keep the plain window) */
    const lab = t.closest('button') ? null : t.closest('label');       // a button on a card that is a label acts for itself (Open a shared folder)
    if (lab && ST.state !== 'none' && t.tagName !== 'INPUT' && typeof window.showOpenFilePicker === 'function') {
      const inp = lab.control || (lab.htmlFor && $(lab.htmlFor)), cfg = inp && inp.type === 'file' && INPUTS[inp.id];
      if (cfg && !inp.disabled) { e.preventDefault(); e.stopImmediatePropagation(); pickIn(inp, cfg); }
    }
  }, true);
  if (typeof document !== 'undefined') {
    document.addEventListener('change', (e) => { if (e.target && e.target.name === 'wfRole') UI.role = e.target.value; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && UI.open) { UI.open = false; paint(); const c = $('wfChip'); if (c) c.focus(); } });
    /* the user put a file in the folder and came back to the page: the folder is listed again */
    window.addEventListener('focus', () => { if (ST.state === 'on') { cache.clear(); decorateSoon(); } });
    if (typeof MutationObserver !== 'undefined') new MutationObserver((ms) => {
      if (ST.state === 'none') return;
      for (const m of ms) {
        if (!m.addedNodes.length || (m.target.closest && m.target.closest('.wfoffer, #wfPop, #wfStart, #toast, #wfChip, #wfAsk'))) continue;
        if (Array.from(m.addedNodes).every((n) => n.nodeType !== 1 || /^(wfChip|wfPop|wfStart|wfAsk)$/.test(n.id) || (n.classList && n.classList.contains('wfoffer')))) continue;
        decorateSoon(); return;
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  /* ---------------- start ---------------- */
  ST.ready = (async () => {
    if (typeof document === 'undefined') return;
    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    paint();
    if (!CAN) return;
    const o = await idb('readonly', (s) => s.get('folder'));
    if (o && o.dir && o.dir.kind === 'directory') {
      Object.assign(ST, { dir: o.dir, name: o.name || o.dir.name, role: o.role === 'interp' ? 'interp' : 'coord', keep: o.sub || {}, guides: o.guides || 0, id: o.id || (await idOf(o.dir)), state: (await allowed(o.dir, false)) ? 'on' : 'locked' });
      UI.role = ST.role;
      fire();
      if (!o.id) await remember();                            // a folder remembered by 0.8.0 or earlier has no id yet
      topUp();
    }
  })();

  PV.workfolder = { can: () => CAN, active: () => ST.state !== 'none', state: () => ST.state, name: () => ST.name, role: () => ST.role, ready: () => ST.ready,
    tag, use, page: (h) => { HOST = Object.assign(HOST, h); }, asking, save, writeBlob, writeNew, dirFor, fits, names, fresh, make, take, giveBack, lost: () => setGone(true), unlock, forget, choose, list, found, openOffer, fileAt, pathsOf, keyOf, nameIn, numbered, NAMES, DIRS, ROLES, ZIP, INPUTS, NOFOLDER, _ST: ST, _UI: UI, _decorate: decorate };
})();
