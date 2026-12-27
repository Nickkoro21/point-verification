/* Point Verification: the work of sample.html and compare.html, kept in this browser. AGPL-3.0-or-later

   A reload, or leaving the page, used to lose everything on these two pages (and in the setup of index.html, page 'setup'). Each page now writes what the user set
   (never a file, never an API key) to localStorage as the user works, and offers it again on the next visit:
   "Continue where you left off". The files themselves stay on the computer: where the browser has the File System
   Access API (Edge, Chrome) the page keeps a handle to each file and opens it again after the browser asked once;
   elsewhere the page names the files to open again. Nothing leaves the browser.

     localStorage  pv1:sess:<page>      { list: [ { id, updated, title, step, sub, wf, data } ] }, newest first, at most MAX
                                        for each work folder (wf: { id, name } of the folder the work belongs to, js/workfolder.js)
     IndexedDB     pv1-sess / handles   key <page>:<id>, the file handles of that session (Chromium only)

   PV.session.list(page)                 the saved sessions, newest first
   PV.session.put(page, entry)           write or replace the session with entry.id
   PV.session.forget(page, id)           forget one session (id) or all of the page (no id), with their handles
   PV.session.newId()                    an id for a new session
   PV.session.saveHandles(page, id, o)   keep handles (any structure of FileSystemFileHandle); loadHandles gives them back
   PV.session.openHandles([h])           for each handle { file, handle } after the browser allowed reading, or
                                         { why: 'denied' | 'gone' | 'error', name }; every question is put inside the click
   PV.session.claim(page, id)            true when no other tab works on this session (this tab holds it from then on)
   PV.session.wireFiles(zone, input, onFiles, opts)   a file button with its drop zone; onFiles([{ file, handle }])
   PV.session.cardHtml(page) / wireCard(page, onContinue)   the card "Continue where you left off" and the list behind it
   PV.session.folder(wf)                 what a page saves as wf: the folder its work belongs to already, else the one in use now
   PV.session.rank(l, all)               { top, rest }: the entry to offer first and the others. With a work folder: its own newest
                                         one, else the newest that belongs to no folder; never one of another folder. all: every
                                         entry of the screen: where one of them is of the folder, work of no folder is not first
   PV.session.folderText(e)              'work folder X' for an entry of another folder than the one in use, else ''
   PV.session.enter(e)                   inside the click that continues e: its own folder is the work folder again. False: stop
   PV.session.onFolder(h)                what a page does when the user chooses another work folder: h.wf() the folder of the open work,
                                         h.set(wf), h.aside() saves it and names it ('' when nothing was open), h.clean() starts anew
   PV.session.barHtml(o)                 the bar that names the files to open again */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const esc = (s) => PV.esc(s);
  const MAX = 5, MAX_ALL = 20;                              // for one work folder (or for none), and for all of them together
  const KEY = (page) => 'pv1:sess:' + page;
  const FSA = typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function';

  /* ---------------- the saved state ---------------- */
  const V = 1;                                              // the layout of a saved session
  /* a session this version can continue: the layout, a step, and what each page reads first */
  const SHAPE = {
    sample: (d) => !!d.map && (d.map.kind === 'file' || d.map.kind === 'ready') && typeof d.map.name === 'string' && (d.map.kind === 'file' || !!d.map.source),
    compare: (d) => Array.isArray(d.files) && d.files.every((x) => x && typeof x.name === 'string' && typeof x.sha256 === 'string') && (d.map == null || ((d.map.kind === 'file' || d.map.kind === 'ready') && typeof d.map.name === 'string')),
    /* the setup of index.html: a project file (interpreter) or the settings in its shape (coordinator) */
    setup: (d) => (d.role === 'interp' ? !!d.project && d.project.kind === 'point-verification-project' && !!d.project.raster && !!d.project.points
      : !!d.pr && !!d.pr.raster && !!d.pr.points && ['roles', 'views', 'mags', 'classes'].every((k) => Array.isArray(d.pr[k])))
  };
  const good = (page, e) => { try { return Number.isFinite(+e.step) && +e.step >= 0 && (!SHAPE[page] || SHAPE[page](e.data)); } catch (x) { return false; } };
  function all(page) {
    try { const o = JSON.parse(localStorage.getItem(KEY(page)) || 'null'); return o && Array.isArray(o.list) ? o.list.filter((e) => e && e.id && e.data) : []; }
    catch (e) { return []; }
  }
  /* the sessions this version can continue. A session in a layout of another version is not shown and stays where it is;
     one in this layout that cannot be read (damaged) is not shown and goes with the next save. */
  const list = (page) => all(page).filter((e) => e.data.v === V && good(page, e));
  const others = (page) => all(page).filter((e) => e.data.v !== V);
  let told = false;                                         // the page said once that nothing can be kept
  function write(page, l) {
    const keep = l.concat(others(page));
    try { if (keep.length) localStorage.setItem(KEY(page), JSON.stringify({ list: keep })); else localStorage.removeItem(KEY(page)); return true; }
    catch (e) {                                             // storage full or blocked: the page works on without it, and says so once
      if (!told) { told = true; PV.toast('This browser cannot keep your work here (its storage is full or blocked). Download your files before you leave.', 12000); }
      return false;
    }
  }
  const sweep = (page) => all(page).filter((e) => e.data.v === V && !good(page, e)).forEach((e) => dropHandles(page, e.id));   // the handles of damaged sessions
  function put(page, entry) {
    sweep(page);
    const l = [entry].concat(list(page).filter((e) => e.id !== entry.id));
    const n = {}, keep = l.filter((e) => { const k = (e.wf && e.wf.id) || ''; n[k] = (n[k] || 0) + 1; return n[k] <= MAX; }).slice(0, MAX_ALL);      // the work of one folder never pushes out that of another
    if (!write(page, keep)) return false;
    l.filter((e) => !keep.includes(e)).forEach((e) => dropHandles(page, e.id));
    return true;
  }
  function forget(page, id) {
    sweep(page);
    const l = list(page);
    l.filter((e) => !id || e.id === id).forEach((e) => dropHandles(page, e.id));
    write(page, id ? l.filter((e) => e.id !== id) : []);
  }
  /* ---------------- the work folder an entry belongs to ---------------- */
  const inUse = () => (PV.workfolder && PV.workfolder.tag ? PV.workfolder.tag() : null);
  const folder = (wf) => wf || inUse() || null;
  function rank(l, all) {
    const F = inUse(), own = (e) => !!e.wf && e.wf.id === F.id;
    const top = (!F ? l[0] : l.find(own) || ((all || l).some(own) ? null : l.find((e) => !e.wf))) || null;
    return { top, rest: l.filter((e) => e !== top) };
  }
  const folderText = (e) => { const F = inUse(); return e.wf && e.wf.name && !(F && F.id === e.wf.id) ? 'work folder ' + e.wf.name : ''; };
  /* the same on every page: open work of another folder is saved with its own folder and the page starts clean; open work
     of no folder goes into the folder that was chosen */
  function onFolder(h) {
    document.addEventListener('pv-workfolder', (ev) => {
      const d = ev.detail || {}, now = inUse();
      if (!d.chosen || !now) return;
      const old = h.wf() || d.from;
      if (!old || old.id === now.id) { h.set(now); return; }
      h.set(old);
      const what = h.aside();
      if (what) d.kept = { what, name: old.name };
      h.clean(what);
    });
  }
  /* work of a folder that is gone goes on in the folder in use: it belongs to that one from now on */
  async function enter(e) {
    if (!e.wf || !PV.workfolder) return true;
    const r = await PV.workfolder.use(e.wf.id);
    if (r === 'gone') e.wf = null;
    return !!r;
  }
  const newId = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);

  /* ---------------- file handles (File System Access API, Chromium) ---------------- */
  function idb(mode, fn) {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((res, rej) => {
      const o = indexedDB.open('pv1-sess', 1);
      o.onupgradeneeded = () => o.result.createObjectStore('handles');
      o.onerror = () => rej(o.error);
      o.onsuccess = () => {
        const db = o.result, t = db.transaction('handles', mode);
        let q = null, out = null;
        try { q = fn(t.objectStore('handles')); } catch (e) { db.close(); rej(e); return; }      // e.g. a handle that cannot be stored
        if (q) q.onsuccess = () => { out = q.result; };
        t.oncomplete = () => { db.close(); res(out); };
        t.onerror = t.onabort = () => { db.close(); rej(t.error); };
      };
    }).catch(() => null);
  }
  const saveHandles = (page, id, o) => idb('readwrite', (st) => st.put(o, page + ':' + id));
  const loadHandles0 = (page, id) => idb('readonly', (st) => st.get(page + ':' + id));
  /* null: the store did not answer (a busy disk). Once more after a moment, still inside the click that may ask the user */
  const loadHandles = (page, id) => loadHandles0(page, id).then((h) => (h === null ? new Promise((r) => setTimeout(r, 250)).then(() => loadHandles0(page, id)) : h));
  const dropHandles = (page, id) => idb('readwrite', (st) => st.delete(page + ':' + id));
  /* The files behind remembered handles. The browser may ask the user, and asking needs a click that is a few seconds
     old at most: so every question is put at once, inside the click, before any file is read (asked one after the
     other with a file read in between, the later questions were refused). Returns one answer per handle, in order. */
  const whyNot = (e) => (e && e.name === 'NotFoundError' ? 'gone' : e && (e.name === 'SecurityError' || e.name === 'NotAllowedError') ? 'denied' : 'error');
  async function openHandles(hs) {
    if (PV.workfolder) hs = await PV.workfolder.fresh(hs);    // the files inside the work folder: one question for the whole folder (js/workfolder.js)
    const st = await Promise.all(hs.map((h) => (h.queryPermission ? h.queryPermission({ mode: 'read' }).catch(() => 'prompt') : 'granted')));
    const put = () => Promise.all(hs.map((h, i) => (st[i] === 'granted' || !h.requestPermission ? st[i] : h.requestPermission({ mode: 'read' }).catch((e) => ({ err: e })))));
    const ans = PV.workfolder && st.some((s) => s !== 'granted') ? await PV.workfolder.asking('files', put) : await put();   // the notice that points to the question of the browser
    const out = [];
    for (let i = 0; i < hs.length; i++) {
      const h = hs[i], a = ans[i];
      if (a !== 'granted') { out.push({ why: a && a.err ? whyNot(a.err) : 'denied', name: h.name }); continue; }
      try { out.push({ file: await h.getFile(), handle: h }); } catch (e) { out.push({ why: whyNot(e), name: h.name }); }
    }
    return out;
  }
  const openHandle = async (h) => (await openHandles([h]))[0];
  /* what the page says about the files that did not come back (rs: the answers of openHandles that have no file) */
  function handlesMsg(rs) {
    const gone = rs.filter((r) => r.why === 'gone'), rest = rs.filter((r) => r.why !== 'gone');
    const names = (l) => l.map((r) => r.name).join(', ');
    return [gone.length ? names(gone) + (gone.length === 1 ? ' is' : ' are') + ' no longer where ' + (gone.length === 1 ? 'it was' : 'they were') + '. Open ' + (gone.length === 1 ? 'it' : 'them') + ' with the button of ' + (gone.length === 1 ? 'its step' : 'their steps') + '.' : '',
      rest.length === 1 ? rest[0].name + ' is not open yet. Press Open the remembered files again, or open it in its step.'
      : rest.length ? rest.length + ' files are not open yet. Press Open the remembered files again, or open them in their steps.' : ''].filter(Boolean).join(' ');
  }

  /* one tab per session: two tabs that continued the same session wrote over each other without a word. A tab holds a
     lock on the session it works on (Web Locks, where the browser has them); a second tab that continues the same
     session is told, and saves its work as a session of its own. */
  const held = new Set();
  function claim(page, id) {
    const name = 'pv1-sess:' + page + ':' + id;
    if (held.has(name) || !(typeof navigator !== 'undefined' && navigator.locks && navigator.locks.request)) return Promise.resolve(true);
    return new Promise((res) => {
      try {
        navigator.locks.request(name, { ifAvailable: true }, (lock) => { if (!lock) { res(false); return null; } held.add(name); res(true); return new Promise(() => {}); }).catch(() => res(true));   // held until the tab closes
      } catch (e) { res(true); }
    });
  }

  /* ---------------- a file button and its drop zone ----------------
     The button is a <label> for a hidden file input. With the File System Access API a click on it opens the picker of
     that API, which gives a handle with each file; Enter and Space, other browsers and a refused picker use the plain
     input. A dropped file gives its handle where the browser has one. opts: { multiple, types } (types as the picker
     takes them; without them the plain input is always used). */
  let pickerOff = false;                                    // the picker failed once on this page: the plain input from then on
  function wireFiles(zone, inp, onFiles, opts) {
    if (!inp) return;
    opts = opts || {};
    inp.onchange = () => { if (inp.files.length) onFiles(Array.from(inp.files).map((file) => ({ file, handle: null }))); };
    inp._pvOpen = onFiles;                                    // a file offered from the work folder comes in with its handle (js/workfolder.js)
    const lab = inp.id ? document.querySelector('label[for="' + inp.id + '"]') : null;
    if (FSA && lab && opts.types) lab.addEventListener('click', async (e) => {
      if (e.target === inp || pickerOff || inp.disabled) return;
      e.preventDefault();
      try {
        const hs = await window.showOpenFilePicker({ types: opts.types, multiple: !!opts.multiple, id: opts.id });
        const got = []; for (const h of hs) got.push({ file: await h.getFile(), handle: h });
        if (got.length && !PV.emptyFile(got.map((x) => x.file), inp)) onFiles(got);
      } catch (err) { if (!(err && err.name === 'AbortError')) { console.warn('file picker', err); pickerOff = true; inp.click(); } }
    });
    if (!zone) return;
    zone.ondragover = (e) => { e.preventDefault(); zone.classList.add('over'); };
    zone.ondragleave = () => zone.classList.remove('over');
    zone.ondrop = (e) => {
      e.preventDefault(); zone.classList.remove('over');
      const files = Array.from(e.dataTransfer.files || []); if (!files.length) return;
      const items = Array.from(e.dataTransfer.items || []).filter((it) => it.kind === 'file');
      /* the handles have to be asked for inside the event */
      const hs = items.map((it) => (it.getAsFileSystemHandle ? it.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null)));
      Promise.all(hs).then((h) => onFiles(files.map((file, i) => ({ file, handle: h[i] && h[i].kind === 'file' && h[i].name === file.name ? h[i] : null }))));
    };
  }
  const TYPES = {
    map: [{ description: 'Classified map', accept: { 'image/tiff': ['.tif', '.tiff'], 'application/geo+json': ['.geojson', '.json'], 'application/zip': ['.zip'], 'application/geopackage+sqlite3': ['.gpkg'] } }],
    polygons: [{ description: 'Polygons', accept: { 'application/geo+json': ['.geojson', '.json'], 'application/zip': ['.zip'], 'application/geopackage+sqlite3': ['.gpkg'] } }],
    labels: [{ description: 'Labels, records and points', accept: { 'text/csv': ['.csv'], 'application/json': ['.json', '.geojson'] } }],
    record: [{ description: 'Sampling record', accept: { 'application/json': ['.json'] } }]
  };

  /* ---------------- what the user sees ---------------- */
  const when = (iso) => { const d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; };
  const line = (e) => esc(e.title || 'a saved session') + ', step ' + (Math.floor(+e.step) + 1);
  /* one calm card for the newest session, and the list behind "Saved in this browser". The button is a plain one: the
     primary button of the step stays the one that opens a file. */
  function cardHtml(page, also) {                           // also: what else the page keeps, in a few words
    const l = list(page); if (!l.length) return '';
    const top = rank(l).top, about = (e) => [when(e.updated), esc(e.sub || ''), esc(folderText(e))].filter(Boolean).join(' · ');
    return '<div class="sess" id="sess">' + (!top ? '' : '<div class="rcard"><div class="rinfo"><div class="muted">Continue where you left off</div><b class="rfiles">' + line(top) + '</b>' +
      '<div class="muted">' + about(top) + '</div></div>' +
      '<button class="btn" id="sessGo" data-sess-go="' + esc(top.id) + '">Continue</button></div>') +
      '<details class="savedlist" id="sessList"><summary>Saved in this browser (' + l.length + ')</summary>' +
      '<p class="muted">' + (also ? 'What you set on this page, the names and checksums of your files, and ' + esc(also) : 'What you set on this page, and the names and checksums of your files') + '. Your files stay on your computer; nothing is uploaded.</p><ul class="slist">' +
      l.map((e) => '<li data-sess="' + esc(e.id) + '"><div class="sinfo"><b>' + line(e) + '</b><span class="muted">' + about(e) + '</span></div>' +
        '<div class="sact"><button class="btn sm" data-sess-go="' + esc(e.id) + '">Continue</button><button class="btn sm" data-sess-del="' + esc(e.id) + '">Forget</button></div></li>').join('') +
      '</ul>' + (l.length > 1 ? '<div class="sall"><button class="btn sm" id="sessDelAll">Forget all</button></div>' : '') + '</details></div>';
  }
  /* forgetting asks once, in place */
  function ask(host, text, yes) {
    if (!host || host.querySelector('.sconf')) return;
    host.insertAdjacentHTML('beforeend', '<div class="sconf" role="alert"><span>' + esc(text) + '</span><button class="btn sm danger" data-yes>Forget</button><button class="btn sm" data-no>Keep</button></div>');
    const c = host.querySelector('.sconf');
    c.querySelector('[data-no]').onclick = () => c.remove();
    c.querySelector('[data-yes]').onclick = yes;
    c.querySelector('[data-yes]').focus();
  }
  function wireCard(page, onContinue, rerender) {
    const box = document.getElementById('sess'); if (!box) return;
    const l = list(page);
    box.querySelectorAll('[data-sess-go]').forEach((b) => (b.onclick = async () => { const e = l.find((x) => x.id === b.dataset.sessGo); if (e && (await enter(e))) onContinue(e); }));
    const again = () => { const open = document.getElementById('sessList') && document.getElementById('sessList').open; rerender(); const d = document.getElementById('sessList'); if (d && open) d.open = true; };
    box.querySelectorAll('[data-sess-del]').forEach((b) => (b.onclick = () => ask(b.closest('li'), 'Forget this saved session? Your files stay as they are.', () => { forget(page, b.dataset.sessDel); again(); PV.toast('Forgotten.'); })));
    const all = document.getElementById('sessDelAll');
    if (all) all.onclick = () => ask(all.parentElement, 'Forget all ' + l.length + ' saved sessions of this page? Your files stay as they are.', () => { forget(page); again(); PV.toast('All saved sessions forgotten.'); });
  }
  /* the bar of a session that is being continued. o: { title, items: [{ label, name, ok, where, okText, auto }], busy, msg, canOpen, retry, stop }
     auto: the page brings this one back by itself (a ready map), so it is not a file to open */
  function barHtml(o) {
    const left = o.items.filter((i) => !i.ok && !i.auto).length;
    return '<div class="resumebar" id="sessBar"><b>' + esc(o.title) + '</b> ' +
      (o.busy ? '<span id="sessBusy">' + esc(o.busy) + '</span>' : left ? 'Open ' + (left === 1 ? 'this file' : 'these files') + ' again; everything else is restored.' : o.items.every((i) => i.ok) ? 'Everything is restored.' : '') +
      '<ul>' + o.items.map((i) => '<li class="' + (i.ok ? 'ok' : '') + '"><span class="ic" aria-hidden="true">' + (i.ok ? '✓' : '·') + '</span><span class="lb">' + esc(i.label) + '</span> <b>' + esc(i.name) + '</b> <span class="muted">' + esc(i.ok ? i.okText || 'open' : i.where) + '</span></li>').join('') + '</ul>' +
      (o.msg ? '<div class="err" id="sessMsg" role="alert">' + esc(o.msg) + '</div>' : '') +
      '<div class="row">' + (o.canOpen && left && !o.busy ? '<button class="btn sm" id="sessOpen">Open the remembered files</button><span class="muted">The browser may ask first.</span>' : '') +
      (o.retry && !o.busy ? '<button class="btn sm" id="sessRetry">Try again</button>' : '') +
      '<button class="lnk" type="button" id="sessStop">' + esc(o.stop || 'Start new instead') + '</button></div></div>';
  }
  /* a file is the one a session names: the SHA-256 when both have one, else the grid of the raster and the size */
  function sameFile(saved, got) {
    if (saved.sha256 && got.sha256) return String(saved.sha256).toLowerCase() === String(got.sha256).toLowerCase();
    return !!saved.fingerprint && saved.fingerprint === got.fingerprint && saved.size === got.size;
  }

  PV.session = { onFolder, MAX, FSA, TYPES, list, put, forget, newId, saveHandles, loadHandles, dropHandles, openHandle, openHandles, handlesMsg, claim, wireFiles, cardHtml, wireCard, barHtml, sameFile, when, folder, rank, folderText, enter };
})();
