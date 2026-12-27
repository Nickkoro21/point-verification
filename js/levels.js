/* Point Verification: small versions of a large GeoTIFF that has no overviews, made by the page itself. AGPL-3.0-or-later
   A large file without overviews has nothing the page could draw or count quickly. The page then reads the file once in
   the background and keeps small versions of it, with the averages, the most common classes and the NoData rules of
   js/overviews.js: the same pixels a copy made with "Build overviews" would hold. It asks nothing and says it in one line.

     what for    an image: its picture in step 1 and on the map of step 4. A classified map: the class counts, the places of
                 a sample and the map figure, which need the levels of a map above 40 million pixels (js/mapclass.js).
     never for   the images of the points, the stretch and the class under a point. They are part of a project, and must be
                 the same in every browser, also in one that has not made its small versions yet (js/raster.js, levelsOf).
     how         in a worker (js/levels_worker.js), or in the page in short turns where the browser gives none (a page
                 opened from file://). Every read the page itself makes comes first.
     where       in the private storage of the browser (origin private file system), or in its database where that storage
                 is closed (file://); where both are, in memory for the visit. Found again by the size and the date of the
                 file, its grid and a sample of its bytes. At most LIMIT bytes, and never more than a tenth of what the
                 browser gives the page; the ones not used for longest go first.

   PV.levels.need(R, kind)     kind 'image' | 'map': the page can use small versions of this raster and has none
   PV.levels.ready(R, kind, o) a promise: true when R.own.levels is there, false when it could not be made. One job for a
                               raster, whoever asks. o.first(): run before the file is read, when nothing was found;
                               o.change(): the state changed (found, started, failed); o.grew(): more of R.own.part is there
   PV.levels.helps(R, kind)    nothing for the user to do: no command and no warning about overviews
   PV.levels.only(R)           stops the work for any other raster
   PV.levels.lineHtml(R)       the line for the page; it keeps itself up to date
   PV.levels.clear()           removes all that are kept in this browser
   R.own                       {state: 'look' | 'work' | 'ready' | 'none', f, method, levels, bytes, kept, part}
                               part, while the work on an image runs: {w, h, rows, bands} the version the preview will use, its
                               first rows filled in */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const V = 1, MAGIC = 'PVLEVEL' + V, DIR = 'pv-levels', USED = 'pv1:levels';
  const IMAGE_MAX = 4.2e6, IMAGE_BYTES = 120e6;            // the finest version of an image: pixels, and bytes for one with many bands
  const LIMIT = 1e9, SHARE = 0.1;                          // all versions kept in this browser
  const QUIET_MS = 250;                                    // after a read of the page the work waits this long
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const O = () => PV.overviews;
  const T = { stopped: () => { const e = new Error('Stopped.'); e.code = 'cancel'; return e; } };

  /* ---------------- which rasters ---------------- */
  const bytesOf = (R) => { const t = PV.tiffwrite && PV.tiffwrite.TYPES[R.dtype]; return t ? t[0] / 8 : 0; };
  const mapMax = () => (PV.mapclass ? PV.mapclass.AREA_MAX_PIXELS : 40e6);
  /* the most pixels a version may have, and the most the page reads without one */
  const cap = (R, kind) => (kind === 'map' ? mapMax() : Math.min(IMAGE_MAX, Math.floor(IMAGE_BYTES / (R.nb * bytesOf(R)))));
  const least = (kind) => (kind === 'map' ? mapMax() : PV.mapview ? PV.mapview.MAX_PX_FILE : 2.2e6);
  const px = (o) => o.img.getWidth() * o.img.getHeight();
  /* the page can make them: a file on this computer, in a form that can be read a few rows at a time */
  const readable = (R) => { const c = R.img.fileDirectory.Compression || 1; return !!O().LOSSLESS[c] || c === 7; };
  function can(R) {
    if (!R || !R.isFile || !R.blob || R.virtual || R.composite || !R.img || !R.img.fileDirectory || !O() || !bytesOf(R) || !O().TY[R.dtype]) return false;
    const fd = R.img.fileDirectory;
    if (!readable(R)) return false;
    if ([fd.BitsPerSample || [8], fd.SampleFormat || [1]].some((a) => Array.from(a).some((v) => v !== a[0]))) return false;
    return R.tiled || R.tileH <= 1024 || R.tileH * R.W * R.nb * bytesOf(R) <= 64e6;      // strips so tall that every read would take the file again
  }
  const small = (R, kind) => R.W * R.H <= least(kind) || R.ovr.some((o) => px(o) <= least(kind));
  /* the user has nothing to do about overviews: the file is small enough, or the page makes its own versions */
  function helps(R0, kind) {
    const R = fileOf(R0);
    return !!R && R.isFile && !!R.img && !!R.img.fileDirectory && readable(R) && !(R.own && R.own.state === 'none') && (small(R, kind) || can(R));
  }
  /* an image with satellite bands added to it (js/composite.js): the versions are those of its own file */
  const fileOf = (R) => (R && R.composite && R.base ? R.base : R);
  function need(R0, kind) {
    const R = fileOf(R0);
    return can(R) && !small(R, kind) && !(R.own && (R.own.state === 'ready' || R.own.state === 'none'));
  }

  /* ---------------- the levels as the page reads them ---------------- */
  /* a level in a Blob: one band after the other */
  function levelImg(blob, at, dtype, w, h, nb) {
    const A = O().TY[dtype], B = A.BYTES_PER_ELEMENT;
    return {
      getWidth: () => w, getHeight: () => h, getSamplesPerPixel: () => nb,
      readRasters: async (o) => {
        o = o || {};
        const [x0, y0, x1, y1] = o.window || [0, 0, w, h], cw = x1 - x0, ch = y1 - y0, ow = o.width || cw, oh = o.height || ch;
        const out = [];
        for (const b of o.samples || Array.from({ length: nb }, (_, i) => i)) {
          const from = at + (b * w * h + y0 * w) * B;
          let a = new A(await blob.slice(from, from + ch * w * B).arrayBuffer());
          if (cw !== w || ow !== cw || oh !== ch) {
            const c = new A(ow * oh);
            for (let r = 0; r < oh; r++) { const s = Math.floor(((r + 0.5) * ch) / oh) * w + x0; for (let i = 0; i < ow; i++) c[r * ow + i] = a[s + Math.floor(((i + 0.5) * cw) / ow)]; }
            a = c;
          }
          out.push(a);
        }
        out.width = ow; out.height = oh;
        return out;
      }
    };
  }
  /* one block of bytes: MAGIC, the length of the head, the head as JSON padded to 8 bytes, then the levels */
  function pack(R, key, out) {
    const nb = out.levels[0].bands.length, head = { v: V, key, dtype: out.dtype, method: out.method, nb, W: R.W, H: R.H, levels: [] };
    let at = 0;
    const parts = [];
    for (const l of out.levels) { head.levels.push([l.w, l.h, at]); for (const a of l.bands) { parts.push(a); at += a.byteLength; } }
    head.bytes = at;
    return { head, parts };
  }
  const headBytes = (head) => {
    const j = new TextEncoder().encode(JSON.stringify(head)), n = Math.ceil((12 + j.length) / 8) * 8, u = new Uint8Array(n).fill(32);
    u.set(new TextEncoder().encode(MAGIC), 0); new DataView(u.buffer).setUint32(8, n, true); u.set(j, 12);
    return u;
  };
  async function readHead(blob, key) {
    try {
      const b = await blob.slice(0, 4096).arrayBuffer(), n = new DataView(b).getUint32(8, true);
      if (new TextDecoder().decode(new Uint8Array(b, 0, 8)) !== MAGIC || n > 4096) return null;
      const h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 12, n - 12)));
      return h.v === V && h.key === key && h.levels.length && blob.size === n + h.bytes ? Object.assign(h, { from: n }) : null;
    } catch (e) { return null; }
  }
  const sumOf = async (blob, from) => PV.sha256(await blob.slice(from).arrayBuffer());
  /* blob: a copy of its own, never the file of the storage. Another tab may remove that file or write it again, and the
     browser then refuses every read of it here */
  function use(R, blob, head, kept) {
    R.own = { state: 'ready', f: 1, method: head.method, bytes: blob.size, kept, key: head.key,
      levels: head.levels.map(([w, h, at]) => ({ own: true, factor: R.W / w, img: levelImg(blob, head.from + at, head.dtype, w, h, head.nb) })) };
  }

  /* ---------------- the file again ---------------- */
  /* the size and the date of the file, its grid, what the values mean, and 18 pieces of its bytes from the first to the last */
  async function keyOf(R, kind) {
    const f = R.blob, n = f.size, PIECE = 4096, h = new (O().Sha256)();
    h.update(new TextEncoder().encode([V, kind, O().methodOf(R, kind), cap(R, kind), n, f.lastModified, R.fingerprint, R.nodata, R.compression, R.ycc && R.ycc.off ? 'ycc' : ''].join('|')));
    for (let i = 0; i < 18; i++) { const at = Math.max(0, Math.floor(((n - PIECE) * i) / 17)); h.update(new Uint8Array(await f.slice(at, at + PIECE).arrayBuffer())); }
    return h.hex();
  }

  /* ---------------- the storage ---------------- */
  const idb = (fn) => new Promise((ok, no) => {
    const q = indexedDB.open(DIR, 1);
    q.onupgradeneeded = () => q.result.createObjectStore('levels');
    q.onerror = () => no(q.error);
    q.onsuccess = () => { const db = q.result, t = db.transaction('levels', 'readwrite'), r = fn(t.objectStore('levels')); t.oncomplete = () => { db.close(); ok(r && r.result); }; t.onabort = t.onerror = () => { db.close(); no(t.error); }; };
  });
  /* the database, which a page opened from file:// has too */
  const DB = {
    get: (k) => idb((s) => s.get(k)), put: (k, blob) => idb((s) => s.put(blob, k)), del: (k) => idb((s) => s.delete(k)),
    list: async () => { const keys = await idb((s) => s.getAllKeys()), all = await idb((s) => s.getAll()); return keys.map((k, i) => ({ key: k, bytes: all[i].size, at: 0 })); }
  };
  const NAME = (k) => k + '.lev';
  const fsStore = (d) => ({
    get: async (k) => { try { return await (await d.getFileHandle(NAME(k))).getFile(); } catch (e) { return null; } },
    /* the browser puts the file in its place only when it is whole; one that was begun and left is empty and is not taken */
    put: async (k, blob) => { const h = await d.getFileHandle(NAME(k), { create: true }), w = await h.createWritable(); try { await w.write(blob); await w.close(); } catch (e) { try { await w.abort(); } catch (x) { /* already closed */ } throw e; } },
    del: (k) => d.removeEntry(NAME(k)),
    list: async () => { const out = []; for await (const [n, h] of d.entries()) if (/\.lev$/.test(n)) { const f = await h.getFile(); out.push({ key: n.slice(0, -4), bytes: f.size, at: f.lastModified }); } return out; }
  });
  let storeP = null;
  /* null: this browser keeps nothing (a private window, storage blocked) */
  const store = () => (storeP = storeP || (async () => {
    try { if (FileSystemFileHandle.prototype.createWritable) return fsStore(await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true })); } catch (e) { /* not for this page */ }
    try { await DB.list(); return DB; } catch (e) { return null; }
  })());
  const used = () => { try { return JSON.parse(localStorage.getItem(USED)) || {}; } catch (e) { return {}; } };
  const touch = (k, gone) => { try { const u = used(); if (gone) delete u[k]; else u[k] = Date.now(); localStorage.setItem(USED, JSON.stringify(u)); } catch (e) { /* the date of the file will do */ } };
  async function drop(key) { const s = await store(); if (s) { try { await s.del(key); } catch (e) { /* not there */ } } touch(key, true); }
  /* the blob as it is kept, or null when it does not fit: older ones go first */
  async function keep(key, blob) {
    const s = await store(); if (!s) return null;
    try {
      const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {}, quota = est.quota || Infinity, most = Math.min(PV.levels.LIMIT, quota * SHARE);
      if (blob.size > most) return null;
      const u = used(), l = (await s.list()).filter((e) => e.key !== key).sort((a, b) => (u[a.key] || a.at) - (u[b.key] || b.at));
      let sum = l.reduce((a, e) => a + e.bytes, 0), free = quota - (est.usage || 0);
      for (const e of l) if (!e.bytes || sum + blob.size > most || free < 2 * blob.size) { await drop(e.key); sum -= e.bytes; free += e.bytes; }
      if (free < 2 * blob.size) return null;
      await s.put(key, blob); touch(key);
      const f = await s.get(key);
      return f && f.size === blob.size ? f : null;
    } catch (e) { console.warn('small versions: kept in memory only', e); drop(key); return null; }
  }
  async function find(R, kind, key) {
    const s = await store(), f0 = s && (await s.get(key).catch(() => null)); if (!f0) return false;
    const f = await f0.arrayBuffer().then((b) => new Blob([b]), () => null); if (!f) return false;
    const h = await readHead(f, key);
    /* the classes of a sample come from them: checked whole before they are used */
    if (!h || (kind === 'map' && (await sumOf(f, h.from)) !== h.sum)) { await drop(key); return false; }
    touch(key); use(R, f, h, true);
    return true;
  }

  /* ---------------- the work ---------------- */
  let job = null;                                           // one at a time: the raster on screen
  /* the page copies or checks the whole file for Share, or builds a copy with overviews: two such jobs on one disk are slower than one after the other */
  const copying = () => { const a = PV.share && PV.share._U, b = O()._UI; return !!((a && a.busy) || (b && b.busy)); };
  const busy = () => { const r = PV.raster.reads; return r.n > 0 || Date.now() - r.at < QUIET_MS || copying(); };
  /* a read of the page has begun (js/raster.js): the worker waits until none runs */
  function hold() {
    const j = job; if (!j || !j.worker || j.held) return;
    j.held = true; j.worker.postMessage({ k: 'hold', on: true });
    const look = () => { if (job !== j || !j.worker) return; if (busy()) { setTimeout(look, 60); return; } j.held = false; j.worker.postMessage({ k: 'hold', on: false }); };
    setTimeout(look, QUIET_MS);
  }
  function inWorker(j, args) {
    return new Promise((ok, no) => {
      let w = null, here = false;
      const out = (fn, v) => { clearTimeout(t); clearInterval(copy); j.worker = null; j.end = null; if (w) w.terminate(); fn(v); };
      const none = () => out(ok, null);                     // the browser gives no worker: the page does it
      const t = setTimeout(() => { if (!here) none(); }, 10000), copy = setInterval(() => { if (copying()) hold(); }, 500);
      try { w = new Worker('js/levels_worker.js'); } catch (e) { none(); return; }
      j.end = () => out(no, T.stopped());
      w.onerror = (e) => { if (e.preventDefault) e.preventDefault(); if (here) out(no, new Error(e.message || 'worker')); else none(); };
      w.onmessage = (e) => {
        const m = e.data;
        if (m.here) { if (m.here !== PV.VERSION) { none(); return; } here = true; j.worker = w; w.postMessage(Object.assign({ k: 'go' }, args)); if (busy()) hold(); }
        else if (m.out) out(ok, m.out);
        else if (m.err) out(no, new Error(m.err));
        else if (m.rows) grew(j, m.rows);
        else { j.f = m.f; paint(); }
      };
    });
  }
  /* more rows of the version that the preview will use: the picture of step 1 fills in while the file is read */
  const PREVIEW = () => PV.raster.PREVIEW_PX;
  function grew(j, r) {
    const own = j.R.own; if (job !== j || !own || own.state !== 'work') return;
    const p = (own.part = own.part || { w: r.w, h: r.h, rows: 0, bands: r.bands.map((a) => new a.constructor(r.w * r.h)) });
    r.bands.forEach((a, b) => p.bands[b].set(a, r.y * r.w)); p.rows = r.y + r.n;
    j.asks.forEach((o) => { if (o.grew) o.grew(); });
  }
  /* in the page: turns of about 12 ms, each asked for behind everything else the page has to do */
  async function inPage(j, args) {
    const R = await PV.raster.open(j.R.blob); R.quiet = true; R.nodata = args.nodata; if (R.ycc) R.ycc.off = args.oldColours;
    let t = performance.now();
    /* in a tab nobody looks at, the browser wakes a timer once a second only; a message is not held back */
    const soon = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
    const rest = () => (document.hidden ? soon() : typeof scheduler !== 'undefined' && scheduler.postTask ? scheduler.postTask(() => {}, { priority: 'background' }) : sleep(0));
    return O().build(R, { raw: args.raw, bands: args.bands, kind: args.kind, show: args.show, onRows: (r) => grew(j, r), ctl: j.ctl, onProgress: (f) => { j.f = f; paint(); },
      turn: async () => { while (busy() && !j.ctl.cancelled) await sleep(60); if (performance.now() - t < 12) return; await rest(); t = performance.now(); } });
  }
  async function work(j) {
    const R = j.R, tell = () => { j.asks.forEach((o) => { if (o.change) o.change(); }); paint(); };
    try {
      const key = await keyOf(R, j.kind);
      if (await find(R, j.kind, key)) { if (!j.ctl.cancelled) tell(); return true; }
      if (j.ctl.cancelled) throw T.stopped();
      R.own.state = 'work'; tell();
      for (const o of j.asks) if (o.first) await o.first();
      if (j.ctl.cancelled) throw T.stopped();
      const args = { file: R.blob, nodata: R.nodata, oldColours: !!(R.ycc && R.ycc.off), raw: cap(R, j.kind), bands: j.kind === 'map' ? 1 : 0, kind: j.kind, show: j.kind === 'map' ? 0 : PREVIEW() };
      const out = (await inWorker(j, args)) || (await inPage(j, args));
      if (j.ctl.cancelled) throw T.stopped();
      const { head, parts } = pack(R, key, out), body = new Blob(parts);
      if (j.kind === 'map') head.sum = await sumOf(body, 0);
      const hb = headBytes(head), blob = new Blob([hb, body]), f = head.sum === 'unavailable' ? null : await keep(key, blob);
      if (j.ctl.cancelled) throw T.stopped();
      use(R, blob, Object.assign(head, { from: hb.length }), !!f);
      R.own.ms = out.ms; tell();
      return true;
    } catch (e) {
      if (e && e.code === 'cancel') { R.own = null; return false; }
      console.warn('small versions', e);
      R.own = { state: 'none' }; tell();
      return false;
    } finally { if (job === j) job = null; }
  }
  function ready(R0, kind, o) {
    const R = fileOf(R0);
    if (R && R.own && R.own.state === 'ready') return Promise.resolve(true);
    if (!need(R, kind)) return Promise.resolve(false);
    if (job && job.R === R) { if (o) job.asks.push(o); return job.p; }
    only(R);
    const j = { R, kind, f: 0, asks: o ? [o] : [], ctl: { cancelled: false }, worker: null, held: false };
    job = j; R.own = { state: 'look', f: 0 };
    j.p = work(j);
    return j.p;
  }
  function only(R0) {
    const j = job; if (!j || j.R === fileOf(R0)) return;
    j.ctl.cancelled = true; job = null; j.R.own = null;
    if (j.end) j.end();
  }

  /* ---------------- the line in the page ---------------- */
  const percent = () => (job ? Math.floor(100 * job.f) : 0);
  function inner(R) {
    const own = R && R.own; if (!own) return '';
    if (own.state === 'look' && job && job.R === R && job.kind === 'map') return '<span role="status">Opening the map…</span>';
    if (own.state === 'work' && job && job.R === R) return '<span role="status">' + (job.kind === 'map' ? 'Reading this large map once, to count its classes' : 'Preparing a sharper picture of this image in the background') + '… ' + percent() + ' %' + (job.kind === 'map' ? '' : '. You can go on.') + '</span>';
    if (own.state === 'ready' && own.kept) return 'Small versions of this file are kept in this browser (' + Math.max(1, Math.round(own.bytes / 1e6)) + ' MB), so that it opens faster next time. <button type="button" class="lnk" data-pv-levdel>Remove them</button>';
    return '';
  }
  let shown = null;                                         // the raster the line on screen speaks of
  const lineHtml = (R0) => { shown = fileOf(R0); return '<div class="pv-lev muted">' + inner(shown) + '</div>'; };
  function paint() {
    document.querySelectorAll('.pv-lev').forEach((el) => {
      const s = el.querySelector('[role=status]'), t = document.createElement('div'); t.innerHTML = inner(shown);
      const n = t.querySelector('[role=status]');
      if (s && n) { if (s.textContent !== n.textContent) s.textContent = n.textContent; } else if (el.innerHTML !== t.innerHTML) el.innerHTML = t.innerHTML;
    });
  }
  async function remove(R) {
    if (!R || !R.own || !R.own.key) return;
    /* what is on screen stays: the versions go on in memory until the page is closed */
    await drop(R.own.key);
    R.own.kept = false; paint();
    PV.toast('Removed from this browser.', 4000);
  }
  async function clear() {
    const s = await store(); if (!s) return;
    try { for (const e of await s.list()) await drop(e.key); } catch (e) { console.warn('small versions', e); }
    if (shown && shown.own && shown.own.kept) { shown.own.kept = false; paint(); }
  }
  if (typeof document !== 'undefined') document.addEventListener('click', (e) => { if (e.target && e.target.closest && e.target.closest('[data-pv-levdel]')) { e.preventDefault(); remove(shown); } });

  PV.levels = { need, ready, only, hold, helps, lineHtml, percent, clear, LIMIT,
    _: { keyOf, keep, find, store, drop, inPage, cap, job: () => job } };
})();
