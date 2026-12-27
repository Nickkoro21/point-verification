/* Point Verification: "or use a ready land cover map" (sample.html) and "Load the map of the sampling record" (compare.html). AGPL-3.0-or-later
   One calm panel in step 1 of sample.html, in the style of "find free satellite imagery" (js/stacpanel.js): which map,
   which area, one button. The map is read by js/landcover.js and handed to the page like an opened file. On
   compare.html a card offers to build the map of a sampling record again, and checks its pixels against the record.
   Hooks: entry(S) returns HTML for step 1 of sample.html, wire(ctx) connects it after every render ({S, use(M, aoiFile,
   keepAoi), rerender, aoiBox()}); compareTop(S), compareEntry(S) and wireCompare(ctx) ({S, addFiles(files), useMap(M), rerender}) do the
   same on compare.html. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const esc = (s) => PV.esc(s);
  const $ = (id) => document.getElementById(id);
  const LC = () => PV.landcover;

  const U = { open: false, src: 'wc2021', areaMode: 'draw', box: null, file: null, fileBox: null, busy: false, prog: null, abort: null, msg: '', drawing: false, mv: null, layers: {}, ctx: null,
    c: { busy: false, prog: null, abort: null, msg: '', ok: false, ctx: null } };
  PV.lcState = U;   // for tests and the console

  /* ---- the panel after a reload ----
     The choices of the panel (map, way of giving the area, the box drawn, the view of its map) are kept for this tab
     (sessionStorage), so a reload of the page loses nothing that was set up. After a reload or Back the panel is open
     again if it was open. A new visit of the page (a link, a typed address) is a new piece of work: the panel is closed
     and nothing is chosen, as on a first visit, so the box of an earlier map is never in the way of the next one. An area
     file is a file of the computer and is not kept: it has to be chosen again. */
  const KEEP = 'pv1:panel:lc';
  const navType = () => { try { const n = performance.getEntriesByType('navigation')[0]; return n ? n.type : ''; } catch (e) { return ''; } };
  const okBox = (b) => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[2] > b[0] && b[3] > b[1] && Math.abs(b[1]) <= 90 && Math.abs(b[3]) <= 90;
  function keep() {
    if (!U.ctx) return;                                        // compare.html has no such panel
    try {
      const v = U.mv ? U.mv.map.getCenter() : null, panel = $('lcPanel');
      sessionStorage.setItem(KEEP, JSON.stringify({ v: 1, open: !!(U.open && panel && panel.offsetParent !== null), src: U.src, areaMode: U.areaMode === 'file' ? 'draw' : U.areaMode, box: U.box,
        view: v && U.mv.el.isConnected ? { lat: +v.lat.toFixed(6), lng: +v.lng.toFixed(6), z: U.mv.map.getZoom() } : U.view || null }));
    } catch (e) { /* storage blocked or full: the panel works as before, a reload starts it empty */ }
  }
  (function restore() {
    let k = null;
    try { k = JSON.parse(sessionStorage.getItem(KEEP) || 'null'); } catch (e) { k = null; }
    if (!k || k.v !== 1 || !/^(reload|back_forward)$/.test(navType())) return;
    if (PV.landcover && PV.landcover.source(k.src)) U.src = k.src;
    if (['draw', 'view', 'aoi'].includes(k.areaMode)) U.areaMode = k.areaMode;
    if (okBox(k.box)) U.box = k.box;
    if (k.view && [k.view.lat, k.view.lng, k.view.z].every(Number.isFinite)) U.view = k.view;
    U.open = !!k.open;
    U.restored = U.open;
  })();
  window.addEventListener('pagehide', keep);

  const src = () => LC().source(U.src) || LC().SOURCES[0];
  function setMsg(m) { U.msg = m || ''; const el = $('lcMsg'); if (el) { el.className = U.msg ? 'note fail' : 'hidden'; el.textContent = U.msg; } }
  const msgBox = () => '<div id="lcMsg" class="' + (U.msg ? 'note fail' : 'hidden') + '" role="status">' + esc(U.msg) + '</div>';
  function progHtml(id, p) {
    return '<div class="stac-prog" id="' + id + 'Prog"><div class="stac-prog-t"><span id="' + id + 'Pmsg">' + esc(p ? p.msg : 'Starting…') + '</span>' +
      '<button class="btn sm" id="' + id + 'Cancel">Cancel</button></div><div class="prog"><i id="' + id + 'Pbar" style="width:' + Math.round(100 * (p ? p.f : 0)) + '%"></i></div></div>';
  }
  const progress = (id, holder) => (m, f) => { holder.prog = { msg: m, f }; const t = $(id + 'Pmsg'), b = $(id + 'Pbar'); if (t) t.textContent = m; if (b) b.style.width = Math.round(100 * f) + '%'; };

  /* ================================ sample.html ================================ */
  /* the area to read, or a message saying what is missing. Boxes are moved onto -180..180 first: panning past the
     180° meridian shows a copy of the world, where the web map gives longitudes past ±180 */
  function area() {
    if (U.areaMode === 'view') {
      if (!U.mv) return { why: 'The map is not available. Open an area file instead.' };
      const b = U.mv.map.getBounds(), v = PV.wrapLonBox([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
      return { box: [Math.max(-180, v[0]), Math.max(-85, v[1]), Math.min(180, v[2]), Math.min(85, v[3])] };
    }
    if (U.areaMode === 'file') return U.fileBox ? { box: PV.wrapLonBox(U.fileBox) } : { why: 'Choose an area file first: GeoJSON, a zipped Shapefile or a GeoPackage.' };
    if (U.areaMode === 'aoi') { const b = aoiBox(); return b ? { box: PV.wrapLonBox(b) } : { why: 'There is no area of interest now. Draw your area on the map.' }; }
    return U.box ? { box: PV.wrapLonBox(U.box) } : { why: 'Draw your area on the map first, or choose This map view.' };
  }
  /* the box around the area of interest of step 2 (a file or polygons drawn on the map), when there is one */
  const aoiBox = () => (U.ctx && U.ctx.aoiBox ? U.ctx.aoiBox() : null);
  function areaText() {
    if (U.drawing) return 'Drag on the map to draw your area. Esc stops.';
    const a = area();
    if (!a.box) return U.areaMode === 'draw' ? 'Press Draw area, then drag on the map. Zoom to your place first. ' + LC().limitText(src(), U.mv ? U.mv.map.getCenter().lat : 0) : a.why;
    return LC().areaText(src(), a.box);
  }
  /* the line under the map file input: the entry, the panel when open, and "Save a copy as GeoTIFF" for a ready map */
  function entry(S) {
    const M = S.map;
    return '<div class="or stac-or"><span class="muted">or</span><button type="button" class="lnk" id="lcOpen" aria-expanded="' + U.open + '" aria-controls="lcPanel">use a ready land cover map</button></div>' +
      (U.open ? '<section class="stac" id="lcPanel" aria-label="Ready land cover map"></section>' : M && M.source && M.R && PV.tiffwrite && PV.tiffwrite.canSave(M.R) ? '<div class="or stac-or stac-save">' + PV.tiffwrite.linkHtml(true) + '</div>' : '');
  }
  function sourceOptions() {
    const o = (s) => '<option value="' + s.id + '"' + (s.id === U.src ? ' selected' : '') + '>' + esc(s.label) + '</option>';
    return LC().SOURCES.filter((s) => !s.more).map(o).join('') + '<optgroup label="Esri land cover, 10 m">' + LC().SOURCES.filter((s) => s.more).map(o).join('') + '</optgroup>';
  }
  function body() {
    const radio = (v, t) => '<label class="tog"><input type="radio" name="lcArea" value="' + v + '"' + (U.areaMode === v ? ' checked' : '') + (U.busy ? ' disabled' : '') + '> ' + t + '</label>';
    const hasAoi = !!aoiBox();
    if (U.areaMode === 'aoi' && !hasAoi) U.areaMode = 'draw';
    let h = '<div class="stac-r"><span class="stac-l">Map</span><div class="stac-v"><select class="inp" id="lcSrc" aria-label="Map"' + (U.busy ? ' disabled' : '') + '>' + sourceOptions() + '</select></div></div>' +
      '<div class="stac-r"><span class="stac-l">Area</span><div class="stac-v"><div class="row stac-radios" role="radiogroup" aria-label="Area">' + radio('draw', 'Draw on the map') + radio('view', 'This map view') + radio('file', 'Open an area file') + (hasAoi ? radio('aoi', 'Use the area of interest') : '') + '</div>' +
      (U.areaMode === 'file' ? '<div class="row" style="margin-top:4px"><label class="btn sm" for="lcFile">Choose a file</label><input type="file" id="lcFile" accept=".geojson,.json,.zip,.gpkg" hidden><span class="muted">' +
        (U.file ? esc(U.file.name) + '. Its polygons also become the area of interest of step 2.' : 'GeoJSON, zipped Shapefile or GeoPackage. Its polygons also become the area of interest of step 2.') + '</span></div>' : '') + '</div></div>' +
      '<div class="stac-map" id="lcMap"></div>' +
      '<div class="row stac-mapbar">' + (U.areaMode === 'draw' && !U.busy ? '<button type="button" class="btn sm" id="lcDraw">' + (U.drawing ? 'Drawing…' : U.box ? 'Draw again' : 'Draw area') + '</button>' : '') +
      '<span class="muted" id="lcAreaTxt" aria-live="polite">' + esc(areaText()) + '</span></div>' + msgBox();
    h += U.busy ? progHtml('lcU', U.prog) : '<div class="foot"><button class="btn pri" id="lcGet">Get the map</button></div>';
    return h;
  }
  function paint() {
    const host = $('lcPanel'); if (!host) return;
    host.innerHTML = '<div class="stac-h"><div><b>Ready land cover map</b><div class="muted">Free global land cover maps. Only your area is downloaded.</div></div><button type="button" class="btn sm" id="lcClose">Close</button></div>' +
      body() + '<div class="muted stac-priv">Getting the map sends your area to Microsoft Planetary Computer. Your files are not sent.</div>';
    wirePanel();
    keep();
  }
  /* ---- the map of the panel ---- */
  function mountMap() {
    const host = $('lcMap'); if (!host) return;
    if (!(PV.mapview && PV.mapview.ok())) { host.innerHTML = '<div class="note">The map is not available here. Open an area file instead.</div>'; return; }
    const L = window.L;
    let first = false;
    if (!U.mv) {
      try { U.mv = PV.mapview.create(); first = true; } catch (e) { host.innerHTML = '<div class="note">The map is not available here. Open an area file instead.</div>'; return; }
      const map = U.mv.map;
      map.on('moveend', () => { if ((U.areaMode === 'view' || !area().box) && $('lcAreaTxt')) $('lcAreaTxt').textContent = areaText(); keep(); });
      map.on('mousedown', (e) => { if (!U.drawing) return; U.dStart = e.latlng; L.DomEvent.preventDefault(e.originalEvent); });
      map.on('mousemove', (e) => { if (!U.drawing || !U.dStart) return; drawBox([U.dStart, e.latlng]); });
      map.on('mouseup', (e) => {
        if (!U.drawing || !U.dStart) return;
        const a = U.dStart, b = e.latlng; U.dStart = null;
        if (Math.abs(a.lat - b.lat) < 1e-6 || Math.abs(a.lng - b.lng) < 1e-6) return;     // a click, not a box
        const raw = [Math.min(a.lng, b.lng), Math.min(a.lat, b.lat), Math.max(a.lng, b.lng), Math.max(a.lat, b.lat)];
        U.box = PV.wrapLonBox(raw);
        const sh = U.box[0] - raw[0];
        if (sh) { const c = map.getCenter(); map.setView([c.lat, c.lng + sh], map.getZoom(), { animate: false }); }   // drawn on a copy of the world: show the same place on the main copy
        stopDrawing(); setMsg(''); paint();
      });
    }
    host.appendChild(U.mv.el);
    U.mv.attached();
    showArea();
    const S = U.ctx && U.ctx.S, a = area();
    /* the map goes to an area that the page knows itself (a file, the area of interest), when it is chosen and when it
       changes; a box the user drew, or the view the user chose, stays where the user left it */
    const key = (U.areaMode === 'file' || U.areaMode === 'aoi') && a.box ? U.areaMode + '|' + a.box.map((v) => v.toFixed(5)).join() : '';
    const fit = (b) => U.mv.map.fitBounds([[b[1], b[0]], [b[3], b[2]]], { padding: [20, 20], animate: false });
    if (first) {
      if (U.view) U.mv.map.setView([U.view.lat, U.view.lng], U.view.z, { animate: false });   // the view of before the reload
      else if (a.box) fit(a.box);
      else if (S && S.map && S.mapCrs && !S.mapCrs.missingDef && S.map.kind === 'raster') { try { U.mv.map.fitBounds(L.latLngBounds(PV.mapview.footprint(S.map.R, S.mapCrs)), { animate: false }); } catch (e) { /* stays on the world */ } }
      if (U.view && key) U.fitKey = key;
      if ($('lcAreaTxt')) $('lcAreaTxt').textContent = areaText();
    }
    if (key && key !== U.fitKey && !(first && U.view)) fit(a.box);
    U.fitKey = key;
  }
  function drawBox(ll) {
    const L = window.L, map = U.mv.map;
    if (U.layers.box) map.removeLayer(U.layers.box);
    U.layers.box = ll ? L.rectangle(ll, { color: '#2872fa', weight: 2, fillOpacity: 0.08, interactive: false }).addTo(map) : null;
  }
  function showArea() {
    if (!U.mv) return;
    const a = area();
    if (U.areaMode === 'view') drawBox(null);
    else drawBox(a.box ? [[a.box[1], a.box[0]], [a.box[3], a.box[2]]] : null);
  }
  function startDrawing() { if (!U.mv) return; U.drawing = true; U.mv.map.dragging.disable(); U.mv.map.boxZoom.disable(); U.mv.el.classList.add('drawing'); paint(); }
  function stopDrawing() { U.drawing = false; U.dStart = null; if (U.mv) { U.mv.map.dragging.enable(); U.mv.el.classList.remove('drawing'); } }

  /* an area file: the box of its polygons in longitude and latitude */
  async function readAreaFile(file) {
    setMsg('');
    try {
      const V = await PV.mapclass.openVector(file);
      if (!V.crs || V.crs.missingDef) throw new Error('This file does not say its coordinate system. Use GeoJSON, or a zipped Shapefile with its .prj.');
      const tr = PV.crs.transformer(V.crs, PV.crs.fromEpsg(4326));
      let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      for (const f of V.feats) for (const rings of f.polys) { const r = rings[0]; for (let i = 0; i < r.length; i += 2) { const [lo, la] = tr(r[i], r[i + 1]); if (lo < w) w = lo; if (lo > e) e = lo; if (la < s) s = la; if (la > n) n = la; } }
      if (![w, s, e, n].every(Number.isFinite) || Math.abs(s) > 90 || Math.abs(n) > 90) throw new Error('The polygons of this file cannot be placed on the map. Check its coordinate system.');
      U.file = file; U.fileBox = PV.wrapLonBox([w, s, e, n]);
      paint();
      const fb = U.fileBox;
      if (U.mv) U.mv.map.fitBounds([[fb[1], fb[0]], [fb[3], fb[2]]], { padding: [20, 20], animate: false });
    } catch (err) { U.file = null; U.fileBox = null; paint(); setMsg((err && err.message) || String(err)); }
  }
  async function get() {
    const a = area(), s = src();
    if (!a.box) { setMsg(a.why); return; }
    const bad = LC().areaProblem(s, a.box, U.areaMode); if (bad) { setMsg(bad); return; }
    const ac = new AbortController();
    U.busy = true; U.quiet = false; U.msg = ''; U.abort = ac; U.prog = { msg: 'Finding the tiles', f: 0 }; stopDrawing(); paint();
    const prog = progress('lcU', U);
    try {
      const blk = await LC().plan(s, a.box, { signal: ac.signal, onProgress: prog, from: U.areaMode === 'file' && U.file ? 'file:' + U.file.name : U.areaMode === 'view' ? 'view' : U.areaMode === 'aoi' ? 'aoi' : 'drawn' });
      const R = await LC().build(blk, { signal: ac.signal, onProgress: prog });
      if (ac.signal.aborted) throw new DOMException('Stopped', 'AbortError');
      U.busy = false; U.abort = null; U.open = false;
      await U.ctx.use(LC().asMap(R), U.areaMode === 'file' ? U.file : null, U.areaMode === 'aoi');   // the area of interest stays when the map was read for it
      PV.toast('Map ready. The sampling record keeps where it came from, so Compare can load it again.', 5000);
    } catch (e) {
      U.busy = false; U.abort = null;
      if (U.quiet) { U.quiet = false; U.msg = ''; return; }    // a map file was opened by hand meanwhile: it stays, nothing to say
      const stopped = e && e.name === 'AbortError';
      paint();
      setMsg(stopped ? 'Stopped. Nothing was kept.' : (e && e.userMsg) || 'The map could not be read: ' + ((e && e.message) || e) + '.');
    }
  }
  function wirePanel() {
    const on = (id, ev, fn) => { const el = $(id); if (el) el[ev] = fn; };
    on('lcClose', 'onclick', close);
    const host = $('lcPanel');
    host.onkeydown = (e) => { if (e.key === 'Escape') { if (U.drawing) { stopDrawing(); paint(); } else if (!U.busy) { close(); const b = $('lcOpen'); if (b) b.focus(); } } };
    host.querySelectorAll('input[name="lcArea"]').forEach((r) => (r.onchange = () => { U.areaMode = r.value; stopDrawing(); setMsg(''); paint(); }));
    on('lcDraw', 'onclick', () => (U.drawing ? (stopDrawing(), paint()) : startDrawing()));
    on('lcSrc', 'onchange', (e) => { U.src = e.target.value; setMsg(''); const t = $('lcAreaTxt'); if (t) t.textContent = areaText(); });
    on('lcFile', 'onchange', (e) => { const f = e.target.files[0]; if (f) readAreaFile(f); });
    on('lcGet', 'onclick', get);
    on('lcUCancel', 'onclick', () => { if (U.abort) U.abort.abort(); });
    mountMap();
  }
  function close() { if (U.busy) return; stopDrawing(); U.open = false; if (U.ctx) U.ctx.rerender(); keep(); }
  /* after every render of step 1 */
  function wire(ctx) {
    U.ctx = ctx;
    if (PV.tiffwrite) PV.tiffwrite.current = () => (ctx.S.map && ctx.S.map.source ? ctx.S.map.R : null);   // the map "Save a copy as GeoTIFF" saves
    const b = $('lcOpen');
    if (b) b.onclick = () => { U.open = !U.open; if (!U.open) stopDrawing(); ctx.rerender(); if (U.open) { const p = $('lcPanel'); if (p) p.scrollIntoView({ block: 'nearest' }); } keep(); };
    if ($('lcPanel')) paint();
  }
  /* the panel is open: its own button is the one primary button of the step */
  const isOpen = () => !!U.open;
  /* a map file was opened by hand: a ready map still being built is dropped, so it never replaces that file */
  function stopBuild() {
    if (U.busy && U.abort) { U.quiet = true; U.busy = false; U.open = false; stopDrawing(); U.abort.abort(); }
  }

  /* ================================ compare.html ================================ */
  const recOf = (S) => (S.sampling && S.sampling.obj && S.sampling.obj.map ? S.sampling.obj.map : null);
  const recSource = (S) => { const m = recOf(S); return m && m.source && m.source.kind === 'landcover' && Array.isArray(m.source.items) ? m.source : null; };
  const isRecordMap = (S) => !!(S.map && recOf(S) && recOf(S).content_sha256 && S.map.contentSha === recOf(S).content_sha256);
  /* the map was built again and its pixels differ from the record: building it once more gives the same, so the card
     only warns and says what to do; Continue is the next action */
  const DIFF = 'The map built now differs from the one the sample was drawn on: the provider changed the files. Continue with this map, or open the GeoTIFF copy saved with the sample below.';
  const builtDiffers = (S) => !!(U.c.diff && !U.c.busy && S.map && S.map.source && S.map.contentSha === U.c.diff);
  /* the card: a sampling record of a ready map, and the map opened here is not that map (or none is open) */
  function compareTop(S) {
    const blk = recSource(S), C = U.c;
    if (!blk || (isRecordMap(S) && !C.msg)) return '';
    const head = '<div class="stacload" id="lcLoad"><div class="stacload-t"><b>This sampling record uses a ready land cover map</b><span class="muted">' + esc(LC().summary(blk)) + '.</span></div>';
    if (builtDiffers(S)) return head + '</div><div class="note warn" id="lcLoadMsg" role="status">' + esc(DIFF) + '</div>';
    return head + (C.busy ? '' : '<button class="btn pri" id="lcLoadGo">Load the map of the sampling record</button>') + '</div>' +
      (C.busy ? progHtml('lcC', C.prog) : '') + (C.msg ? '<div class="note fail" id="lcLoadMsg">' + esc(C.msg) + '</div>' : '') +
      (C.busy ? '' : '<p class="muted stacload-or">Or open a GeoTIFF copy of it below, if one was saved.</p>');
  }
  /* the card asks to load the map: then its button is the one primary button of the step */
  const cardShown = (S) => !!(recSource(S) && (!isRecordMap(S) || U.c.msg) && !builtDiffers(S));
  /* the entry when no map and no such record is open: pick the sampling record, the map is built from it */
  function compareEntry(S) {
    if (S.map || recSource(S)) return U.c.msg && !recSource(S) ? '<div class="note fail" id="lcLoadMsg">' + esc(U.c.msg) + '</div>' : '';
    return '<div class="or stac-or"><span class="muted">or</span><label class="lnk" for="lcRecFile" id="lcRecOpen">load the map of a sampling record</label><input type="file" id="lcRecFile" accept=".json" hidden></div>' +
      (U.c.msg ? '<div class="note fail" id="lcLoadMsg">' + esc(U.c.msg) + '</div>' : '');
  }
  async function loadRecordMap() {
    const ctx = U.c.ctx, S = ctx.S, blk = recSource(S), want = recOf(S).content_sha256;
    if (!blk || U.c.busy) return;
    const ac = new AbortController();
    Object.assign(U.c, { busy: true, quiet: false, prog: { msg: 'Finding the tiles', f: 0 }, msg: '', diff: null, abort: ac, ok: false });
    ctx.rerender();
    try {
      const R = await LC().build(blk, { signal: ac.signal, onProgress: progress('lcC', U.c) });
      if (ac.signal.aborted) throw new DOMException('Stopped', 'AbortError');
      Object.assign(U.c, { busy: false, abort: null, prog: null });
      const ok = !!want && R.contentSha === want;
      U.c.msg = ''; U.c.diff = ok ? null : R.contentSha;       // differs: the card warns (DIFF) and Continue leads on
      U.c.ok = ok;
      await ctx.useMap(LC().asMap(R));
      if (ok) PV.toast('The map of the sampling record is loaded. Its pixels match the record.', 4000);
    } catch (e) {
      if (U.c.quiet) { Object.assign(U.c, { quiet: false, busy: false, abort: null, prog: null }); return; }   // a map file was opened by hand meanwhile
      const stopped = e && e.name === 'AbortError';
      Object.assign(U.c, { busy: false, abort: null, prog: null, msg: stopped ? 'Stopped. Nothing was kept.' : 'The map of the sampling record could not be built: ' + String((e && e.userMsg) || (e && e.message) || e).replace(/\.$/, '') + '. Check your connection, or open a GeoTIFF copy of the map.' });
      ctx.rerender();
    }
  }
  function wireCompare(ctx) {
    U.c.ctx = ctx;
    const g = $('lcLoadGo'); if (g) g.onclick = loadRecordMap;
    const c = $('lcCCancel'); if (c) c.onclick = () => { if (U.c.abort) U.c.abort.abort(); };
    const f = $('lcRecFile');
    /* the record gets a file handle where the browser gives one (js/session.js), so a saved comparison opens it again by itself */
    const got = async (list) => {
      const it = list && list[0]; if (!it) return;
      U.c.msg = '';
      await ctx.addFiles([it]);
      if (recSource(ctx.S)) { loadRecordMap(); return; }
      U.c.msg = ctx.S.sampling ? 'This sampling record was made on a map file, not on a ready map. Open that map file above.' : 'This is not a sampling record (*_sampling.json). Choose the sampling record of the sample.';
      ctx.rerender();
    };
    if (f && PV.session) PV.session.wireFiles(null, f, got, { types: PV.session.TYPES.record, id: 'pv-labels' });
    else if (f) f.onchange = () => { if (f.files[0]) got([{ file: f.files[0], handle: null }]); };
  }
  /* a map file was opened by hand: the message of an earlier build goes, and a build still running is dropped, so it
     never replaces that file */
  function clearCompare() {
    U.c.msg = ''; U.c.diff = null;
    if (U.c.busy && U.c.abort) { Object.assign(U.c, { quiet: true, busy: false, prog: null }); U.c.abort.abort(); }
  }

  /* sample.html starts clean with another work folder: the box and the area file of the map before go */
  function clean() {
    stopBuild();
    Object.assign(U, { open: false, areaMode: 'draw', box: null, file: null, fileBox: null, msg: '', drawing: false, view: null });
    keep();
  }

  PV.lcpanel = { clean, entry, wire, isOpen, stopBuild, compareTop, compareEntry, wireCompare, cardShown, clearCompare, isRecordMap, recSource, loadRecordMap, _U: U, _paint: paint };
})();
