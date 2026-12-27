/* Point Verification: the "Find imagery" panel of the Raster step (index.html). AGPL-3.0-or-later
   One calm panel with three stages, one at a time: where, when and what; pick one image; bands and fetch. The image is
   read once into memory (js/vraster.js) and handed to the Raster step like an opened GeoTIFF. A project file keeps
   the source of the image, so an interpreter loads exactly the same pixels with one button (top()).
   Where no single tile of the satellite covers the area, the list offers images made of several tiles: of the same day,
   and where a day leaves a part uncovered, that part from the nearest date, said on the card (js/stac.js, mosaics).
   Hooks used by js/app.js: top(S) and entry(S) return HTML for the Raster step, wire(ctx) connects it after every
   render ({S, open(R), rerender}), checks(S) gives the lines of the checks ledger. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const esc = (s) => PV.esc(s);
  const $ = (id) => document.getElementById(id);

  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const today = new Date(), sixAgo = new Date(today.getFullYear(), today.getMonth() - 6, today.getDate());
  const U = {
    open: false, stage: 1, areaMode: 'draw', box: null, from: iso(sixAgo), to: iso(today), maxCloud: 20, src: 's2',
    res: null, sort: 'new', partial: false, item: null, sel: null, pixel: null, resampling: 'nearest',
    busy: false, prog: null, abort: null, msg: '', msgOk: false, drawing: false, mv: null, layers: {}, ctx: null, load: { busy: false, prog: null, msg: '' }
  };
  PV.stacState = U;   // for tests and the console

  /* ---------------- the panel after a reload ----------------
     The choices of the panel (source, dates, clouds, the way the area is given, the box drawn, the view of its map, the
     bands ticked, the pixel size) are kept for this tab (sessionStorage), so a reload of the page loses nothing that
     was set up. After a reload or Back the panel is open again if it was open, at its first stage: the list of a search
     is not kept, and Find images asks the catalogue again. A new visit of the page (a link, a typed address) is a new
     piece of work: the panel is closed and nothing is chosen, as on a first visit, so the box or the pixel size of an
     earlier project is never in the way of the next one.
     With no file open the page goes back to the Raster step by itself (js/app.js, boot). With points or an image open
     the start page shows the unfinished setup, as it always did (a click is needed before the browser reads files
     again), and the panel is open when that setup goes on. */
  const KEEP = 'pv1:panel:stac';
  const navType = () => { try { const n = performance.getEntriesByType('navigation')[0]; return n ? n.type : ''; } catch (e) { return ''; } };
  const okBox = (b) => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[2] > b[0] && b[3] > b[1] && Math.abs(b[1]) <= 90 && Math.abs(b[3]) <= 90;
  const okDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  function keep() {
    if (!U.ctx) return;
    try {
      const v = U.mv ? U.mv.map.getCenter() : null, panel = $('stacPanel');
      sessionStorage.setItem(KEEP, JSON.stringify({ v: 1, open: !!(U.open && panel && panel.offsetParent !== null), files: !!(U.ctx.S.R || U.ctx.S.P), src: U.src, areaMode: U.areaMode, box: U.box, from: U.from, to: U.to, maxCloud: U.maxCloud, sort: U.sort,
        sel: U.sel ? Array.from(U.sel) : null, selFor: U.selFor || null, pixel: U.pixel, resampling: U.resampling,
        view: v && U.mv.el.isConnected ? { lat: +v.lat.toFixed(6), lng: +v.lng.toFixed(6), z: U.mv.map.getZoom() } : U.view || null }));
    } catch (e) { /* storage blocked or full: the panel works as before, a reload starts it empty */ }
  }
  (function restore() {
    let k = null;
    try { k = JSON.parse(sessionStorage.getItem(KEEP) || 'null'); } catch (e) { k = null; }
    if (!k || k.v !== 1 || !/^(reload|back_forward)$/.test(navType())) return;
    if (PV.stac.source(k.src)) U.src = k.src;
    if (['draw', 'points', 'view', 'image'].includes(k.areaMode)) U.areaMode = k.areaMode;
    if (okBox(k.box)) U.box = k.box;
    if (okDate(k.from) && okDate(k.to)) { U.from = k.from; U.to = k.to; }
    if ([10, 20, 30, 50, 100].includes(k.maxCloud)) U.maxCloud = k.maxCloud;
    if (k.sort === 'cloud' || k.sort === 'new') U.sort = k.sort;
    if (Array.isArray(k.sel) && k.selFor === U.src && k.sel.every((i) => Number.isInteger(i) && i >= 0 && i < PV.stac.source(U.src).bands.length)) { U.sel = new Set(k.sel); U.selFor = k.selFor; if (Number.isFinite(k.pixel)) U.pixel = k.pixel; }
    if (k.resampling === 'bilinear') U.resampling = 'bilinear';
    if (k.view && [k.view.lat, k.view.lng, k.view.z].every(Number.isFinite)) U.view = k.view;
    U.open = !!k.open;
    U.restored = U.open && !k.files;
  })();
  window.addEventListener('pagehide', keep);
  /* was the panel open, with no file open, when the page was loaded again? (js/app.js goes back to the Raster step then) */
  const reopened = () => !!U.restored;

  /* ---------------- helpers ---------------- */
  const src = () => PV.stac.source(U.src);
  const fmtDate = (d) => { const t = new Date(d + 'T00:00:00Z'); return isNaN(t) ? d : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  function rangeText(a, b) {
    const A = fmtDate(a), B = fmtDate(b);
    return a.slice(0, 4) === b.slice(0, 4) ? A.replace(/\s\d{4}$/, '') + ' to ' + B : A + ' to ' + B;
  }
  const projSource = (S) => (S.project && S.project.raster && S.project.raster.source) || (S.resume && S.resume.project && S.resume.project.raster && S.resume.project.raster.source) || null;
  const projRaster = (S) => (S.project && S.project.raster) || (S.resume && S.resume.project && S.resume.project.raster) || null;
  /* the points in longitude and latitude, when their system is known and confirmed */
  function pointsLL(S) {
    if (!S.built || !S.built.pts.length) return { why: 'Open your points in step 3 first, or draw the area.' };
    if (!S.pointsCrs || S.pointsCrs.missingDef || !S.crsConfirmed) return { why: 'Confirm the coordinate system of your points in step 3 first.' };
    try {
      const tr = PV.crs.transformer(S.pointsCrs, PV.crs.fromEpsg(4326)), out = [];
      for (const p of S.built.pts) { const [lon, lat] = S.swap ? tr(p.y, p.x) : tr(p.x, p.y); if (Number.isFinite(lon) && Number.isFinite(lat)) out.push({ id: p.id, lon, lat, ok: true }); }
      return out.length ? { list: out } : { why: 'Your points cannot be placed on the map. Check their coordinate system in step 3.' };
    } catch (e) { return { why: 'Your points cannot be placed on the map. Check their coordinate system in step 3.' }; }
  }
  /* the box around the points, with a margin of half the widest chip, so zooming out never shows NoData */
  function pointsBox(S, list) {
    let w = 180, s = 90, e = -180, n = -90;
    for (const p of list) { if (p.lon < w) w = p.lon; if (p.lon > e) e = p.lon; if (p.lat < s) s = p.lat; if (p.lat > n) n = p.lat; }
    const px = src().px || 10, m = Math.max.apply(null, (S.mags || [1]).map((g) => (S.chipPx || 160) / g)) * px / 2;
    const mid = ((s + n) / 2) * Math.PI / 180, dLat = m / 110570, dLon = m / (111320 * Math.max(0.05, Math.cos(mid)));
    return [w - dLon, s - dLat, e + dLon, n + dLat];
  }
  /* the area to search, or a message saying what is missing */
  function area() {
    const S = U.ctx.S;
    if (U.areaMode === 'points') { const p = pointsLL(S); return p.list ? { box: pointsBox(S, p.list) } : { why: p.why }; }
    if (U.areaMode === 'image') { const b = PV.composite && PV.composite.imageBox(S); return b && b.box ? { box: b.box } : { why: (b && b.why) || 'Open your image in step 1 first, or draw the area.' }; }   // the footprint of the open image (js/composite.js)
    if (U.areaMode === 'view') {
      if (!U.mv) return { why: 'The map is not available. Choose Draw on the map.' };
      const b = U.mv.map.getBounds(), v = PV.wrapLonBox([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);   // a copy of the world gives longitudes past ±180
      return { box: [Math.max(-180, v[0]), Math.max(-85, v[1]), Math.min(180, v[2]), Math.min(85, v[3])] };
    }
    return U.box ? { box: PV.wrapLonBox(U.box) } : { why: 'Draw your area on the map first, or choose Around my points.' };
  }
  /* Rough limits before a scene is chosen. The limit is memory, so on the ground it is an area: rec, what fits with the
     recommended bands at the finest pixel of the source; least, with the fewest bands the panel offers in one press
     (true colour) at its coarsest pixel. An area between the two can be searched: the bands step offers what fits. */
  function roughFit(box) {
    const s = src(), B = PV.vraster.budget(), nb = s.bands.filter((b) => b.rec).length, few = Math.min(nb, s.bands.filter((b) => b.tc).length || 1), pc = s.px2 || s.px;
    const km2 = PV.stac.km2Of(box), down = (v) => (v >= 100 ? Math.floor(v / 10) * 10 : v);
    const rec = down(B / (nb * s.bytes) * s.px * s.px / 1e6), least = down(B / (few * s.bytes) * pc * pc / 1e6), [w, h] = PV.stac.sizeKm(box);
    const what = PV.stac.sizeText(box) + ', ' + PV.stac.km2Text(km2), bands = (n) => n + (n === 1 ? ' band' : ' bands');
    return { nb, km2, rec, least, fits: km2 <= rec * 1.02, some: km2 <= least * 1.02, small: Math.min(w, h) * 1000 / s.px < PV.vraster.MIN_PX, what,
      recText: s.short + ' with ' + bands(nb) + ' at ' + PV.vraster.fmtPx(s.px) + ' fits up to about ' + PV.stac.km2Text(rec),
      big: 'Your area is ' + what + '. With ' + bands(few) + ' at ' + PV.vraster.fmtPx(pc) + ', the least this panel offers, the page can hold about ' + PV.stac.km2Text(least) + '. Draw a smaller area.' };
  }
  const FAR = 2;                                              // so many times what fits is "far too large" (#stacMsg after a search that covers nothing whole)
  function setMsg(m, ok) { U.msg = m || ''; U.msgOk = !!ok; const el = $('stacMsg'); if (el) { el.className = msgClass(); el.textContent = U.msg; } }
  const msgClass = () => (U.msg ? (U.msgOk ? 'note' : 'note fail') : 'hidden');
  const msgBox = () => '<div id="stacMsg" class="' + msgClass() + '" role="status">' + esc(U.msg) + '</div>';

  /* ---------------- HTML for the Raster step ---------------- */
  /* a project (file or saved) whose image came from a catalogue: one card with one button */
  function top(S) {
    const blk = projSource(S), pr = projRaster(S);
    if (!blk) return PV.composite ? PV.composite.top(S) : '';           // a project that adds satellite bands to the user's image (js/composite.js)
    if (S.R && S.R.fingerprint === pr.fingerprint && (S.R.virtual || !wrongCopy(S.R, pr)) && !S.R.waterBad) return '';   // a GeoTIFF with other pixels keeps the card (js/tiffwrite.js)
    const L = U.load, d = blk.datetime ? fmtDate(blk.datetime.slice(0, 10)) : '';
    const size = PV.stac.sizeText(blk.area_lonlat);
    return '<div class="stacload" id="stacLoad"><div class="stacload-t"><b>This project uses a satellite image</b><span class="muted">' +
      esc([blk.platform, d, blk.mosaic ? PV.vraster.usedTiles(blk).length + ' tiles' + PV.vraster.otherDates(blk).map((e) => ', part of it of ' + fmtDate(e.date)).join('') : '', blk.bands.length + (blk.bands.length === 1 ? ' band' : ' bands'), blk.elevation && PV.elevation ? 'elevation (' + PV.elevation.short(blk.elevation) + ')' : '', size].filter(Boolean).join(', ') + ', from ' + blk.provider + '.') + '</span></div>' +
      (L.busy ? '' : '<button class="btn' + (S.R && S.role === 'coord' ? '' : ' pri') + '" id="stacLoadGo">Load it</button>') + '</div>' +
      (L.busy ? progHtml('stacL', L.prog) : '') + (L.msg ? '<div class="note fail" id="stacLoadMsg">' + esc(L.msg) + '</div>' : '') +
      (L.busy ? '' : '<p class="muted stacload-or">Or open a GeoTIFF copy of it below, if the coordinator gave you one.</p>');
  }
  function progHtml(id, p) {
    return '<div class="stac-prog" id="' + id + 'Prog"><div class="stac-prog-t"><span id="' + id + 'Pmsg">' + esc(p ? p.msg : 'Starting…') + '</span>' +
      '<button class="btn sm" id="' + id + 'Cancel">Cancel</button></div><div class="prog"><i id="' + id + 'Pbar" style="width:' + Math.round(100 * (p ? p.f : 0)) + '%"></i></div></div>';
  }
  /* the entry line under "or URL", and the panel when it is open */
  function entry(S) {
    if (S.role !== 'coord') return saveLine(S);
    const elv = PV.elevation && !U.open ? PV.elevation.entry(S) : '';   // "add elevation to this image" (js/elevation.js)
    return '<div class="or stac-or"><span class="muted">or</span><button type="button" class="lnk" id="stacOpen" aria-expanded="' + U.open + '" aria-controls="stacPanel">find free satellite imagery</button></div>' +
      (U.open ? '<section class="stac" id="stacPanel" aria-label="Find imagery"></section>' : elv + saveLine(S));
  }
  /* ---------------- a GeoTIFF copy of the image (js/tiffwrite.js) ---------------- */
  /* the line "Save a copy as GeoTIFF" under the Raster step, once a satellite image is in use. The user's image with
     satellite bands added (js/composite.js) gets it only where the copy goes to disk (js/tiffwrite.js, canStream); a small
     one is loaded again by the project file, as before */
  const saveLine = (S) => (PV.tiffwrite && S.R && S.R.virtual && (S.R.composite ? PV.tiffwrite.canStream(S.R) : PV.tiffwrite.canSave(S.R)) ? '<div class="or stac-or stac-save">' + PV.tiffwrite.linkHtml(true) + '</div>' : '');
  const wrongCopy = (R, pr) => !!(pr && pr.content_sha256 && R.contentSha && R.contentSha !== pr.content_sha256);
  /* a GeoTIFF opened for a project whose image came from a catalogue: when its grid matches, compare the pixels.
     The same pixels make it the project image (its source stays in the project); other pixels give "Not the project image".
     Called by js/app.js before the raster is taken. */
  async function checkCopy(S, R) {
    const pr = projRaster(S);
    if (!PV.tiffwrite || !R || R.virtual || !pr || !pr.source || !pr.content_sha256 || R.fingerprint !== pr.fingerprint) return;
    const st = $('rstat'); if (st) st.textContent = 'Checking the pixels against the project image…';
    if (await PV.tiffwrite.isCopyOf(R, pr)) {
      R.copyOf = pr.source; R.source = PV.stac.completeValues ? await PV.stac.completeValues(pr.source) : pr.source;   // a source record of before 0.5.0 may lack the scale of its bands (js/stac.js)
      if (R.tileMap && PV.vraster.mosaicFrom) R.mosaic = PV.vraster.mosaicFrom(pr.source, R.tileMap, R.W);            // a copy of an image of several tiles keeps the tile of every pixel (js/water.js)
    }
    else if (!R.contentSha) R.contentSha = 'unreadable';
  }

  /* ---------------- the panel ---------------- */
  function sourceOptions() {
    const o = (s) => '<option value="' + s.id + '"' + (s.id === U.src ? ' selected' : '') + '>' + esc(s.label) + '</option>';
    return PV.stac.SOURCES.filter((s) => !s.more).map(o).join('') + '<optgroup label="More sources">' + PV.stac.SOURCES.filter((s) => s.more).map(o).join('') + '</optgroup>';
  }
  function summary1() {
    const s = src(), a = area();
    return [s.short, s.dates ? rangeText(U.from, U.to) : '', s.clouds ? (U.maxCloud >= 100 ? 'any clouds' : 'clouds ≤ ' + U.maxCloud + ' %') : '', a.box ? PV.stac.sizeText(U.res ? U.res.area : a.box) : ''].filter(Boolean).join(' · ');
  }
  /* the clouds of an image: of its one scene, or from the least to the most cloudy of its tiles */
  const cloudText = (it) => (it.cloud == null ? '' : it.tiles && Math.round(it.cloudMin) !== Math.round(it.cloudMax) ? 'clouds ' + Math.round(it.cloudMin) + ' to ' + Math.round(it.cloudMax) + ' %' : 'clouds ' + Math.round(it.cloud) + ' %');
  /* the tiles of an image of several, in a few words; '' for a single scene. Each other date is named with its share */
  const shareText = (f) => Math.max(1, Math.round(100 * f.share)) + ' % of your area', whenText = (it, f) => (f.date === it.date ? f.platform + ' of the same day' : fmtDate(f.date));
  const fillText = (it, f) => shareText(f) + ' from ' + whenText(it, f);
  /* the same number of tiles as the size line, the progress and the name of the image say, and where each comes from */
  function tilesLine(it) {
    if (!it.tiles) return '';
    const day = it.parts.filter((q) => !q.fill).length, of = (f) => it.parts.filter((q) => q.fill && q.it.date === f.date && q.it.platform === f.platform).length;
    if (!it.fills.length) return day === 1 ? '1 tile of this day' : day + ' tiles of this day';
    return it.tiles.length + ' tiles: ' + day + ' of this day' + it.fills.map((f) => ', ' + of(f) + ' of ' + whenText(it, f) + ' (' + shareText(f) + ')').join('');
  }
  const otherDay = (it) => !!(it.tiles && it.fills.some((f) => f.date !== it.date));
  const itemLine = (it) => [fmtDate(it.date), it.platform, cloudText(it), tilesLine(it)].filter(Boolean).join(' · ');
  function stage1() {
    const S = U.ctx.S, pts = pointsLL(S), s = src();
    if (U.areaMode === 'points' && !pts.list) U.areaMode = 'draw';
    const img = !!(PV.composite && PV.composite.canAdd(S));          // "Around my image": the footprint of the open image (js/composite.js)
    if (U.areaMode === 'image' && !img) U.areaMode = 'draw';
    const radio = (v, t, dis) => '<label class="tog"><input type="radio" name="stacArea" value="' + v + '"' + (U.areaMode === v ? ' checked' : '') + (dis ? ' disabled' : '') + '> ' + t + '</label>';
    return '<div class="stac-r"><span class="stac-l">Area</span><div class="stac-v"><div class="row stac-radios" role="radiogroup" aria-label="Area">' +
      (img ? radio('image', 'Around my image') : '') + radio('draw', 'Draw on the map') + radio('points', 'Around my points', !pts.list) + radio('view', 'This map view') + '</div>' +
      (!pts.list ? '<div class="muted">Around my points: ' + esc(pts.why) + '</div>' : '') + '</div></div>' +
      '<div class="stac-map" id="stacMap"></div>' +
      '<div class="row stac-mapbar">' + (U.areaMode === 'draw' ? '<button type="button" class="btn sm" id="stacDraw">' + (U.drawing ? 'Drawing…' : U.box ? 'Draw again' : 'Draw area') + '</button>' : '') +
      '<span class="muted" id="stacAreaTxt" aria-live="polite">' + esc(areaText()) + '</span></div>' +
      '<div class="stac-r"><span class="stac-l">Image</span><div class="stac-v"><select class="inp" id="stacSrc" aria-label="Image">' + sourceOptions() + '</select></div></div>' +
      (s.dates ? '<div class="stac-r"><span class="stac-l">When</span><div class="stac-v row"><input class="inp" type="date" id="stacFrom" value="' + U.from + '" aria-label="From"> to <input class="inp" type="date" id="stacTo" value="' + U.to + '" aria-label="To">' +
        (s.clouds ? '<label class="row stac-cl">Clouds at most <select class="inp" id="stacCloud">' + [10, 20, 30, 50, 100].map((c) => '<option value="' + c + '"' + (c === U.maxCloud ? ' selected' : '') + '>' + (c === 100 ? 'any' : c + ' %') + '</option>').join('') + '</select></label>' : '') + '</div></div>' : '') +
      msgBox() + '<div class="foot"><button class="btn pri" id="stacFind"' + (U.busy ? ' disabled' : '') + '>' + (U.busy ? 'Searching…' : 'Find images') + '</button></div>';
  }
  function areaText() {
    if (U.drawing) return 'Drag on the map to draw your area. Esc stops.';
    const a = area();
    if (!a.box) return U.areaMode === 'draw' ? 'Press Draw area, then drag on the map. Zoom to your place first.' : a.why;
    const f = roughFit(a.box);
    if (f.fits) return 'Your area: ' + f.what + '. ' + f.recText + '.';
    if (f.some) return 'Your area: ' + f.what + '. ' + f.recText + ': with fewer bands or larger pixels your area fits. The page offers what fits after you pick an image.';
    return f.big.replace(/^Your area is /, 'Your area: ');
  }
  /* how many of the points open in step 3 a scene holds (its footprint in longitude and latitude); null without points */
  const ptsMemo = new WeakMap();
  function pointsIn(it) {
    const p = pointsLL(U.ctx.S); if (!p.list) return null;
    const key = p.list.length + '|' + p.list[0].lon + '|' + p.list[0].lat, m = ptsMemo.get(it);
    if (m && m.key === key) return m.v;
    const v = { n: p.list.filter((q) => PV.stac.inItem(it, q.lon, q.lat)).length, of: p.list.length };
    ptsMemo.set(it, { key, v });
    return v;
  }
  /* scenes that cover all of the area first, then those that hold every point, then the rest; each group in the order
     chosen (#41): "Fewest clouds" never puts a scene that misses part of the area above one that covers it */
  function rank(it) { if (it.cover >= 0.99) return otherDay(it) ? 1 : 0; const q = pointsIn(it); return q && q.n === q.of ? 2 : 3; }
  function sorted(list) {
    const l = list.slice();
    const order = U.sort === 'cloud' ? (a, b) => (a.cloud == null ? 999 : a.cloud) - (b.cloud == null ? 999 : b.cloud) || b.datetime.localeCompare(a.datetime) : (a, b) => b.datetime.localeCompare(a.datetime);
    l.sort((a, b) => rank(a) - rank(b) || order(a, b));
    return l;
  }
  /* the cover line of a scene card: the share of the area, and the points, which matter more when a scene covers part of it */
  function coverText(it) {
    const q = pointsIn(it), all = it.cover >= 0.99;
    const pts = !q || (all && q.n === q.of) ? '' : q.n === q.of ? ', all ' + q.of + ' points' : ', ' + q.n + ' of ' + q.of + ' points';
    return (all ? 'covers all of your area' : 'covers ' + Math.round(100 * it.cover) + ' % of your area') + pts;
  }
  function stage2() {
    const R = U.res, full = R.items.filter((it) => it.cover >= 0.99), part = R.items.filter((it) => it.cover < 0.99 && it.cover > 0);
    const shown = sorted(full.concat(U.partial ? part : []));
    let h = '<div class="stac-sum"><span>' + esc(summary1()) + '</span><button class="btn sm" id="stacBack1">Change</button></div><div class="stac-map" id="stacMap"></div>';
    if (shown.length) {
      h += '<div class="row stac-lh"><b>' + shown.length + (shown.length === 1 ? ' image. Pick it.' : ' images. Pick one.') + '</b>' +
        '<label class="muted stac-sort">Sort <select class="inp" id="stacSort"><option value="new"' + (U.sort === 'new' ? ' selected' : '') + '>Newest</option><option value="cloud"' + (U.sort === 'cloud' ? ' selected' : '') + '>Fewest clouds</option></select></label></div>' +
        (full.length && full.every(otherDay) ? '<div class="note" id="stacFillNote">No single day covers all of your area. These images fill the rest from the nearest date, and say how much.</div>' : '') +
        '<div class="stac-list" role="list">' + shown.map((it) => {
          const k = R.items.indexOf(it), cov = coverText(it), tl = tilesLine(it);
          return '<button type="button" class="scard" role="listitem" data-k="' + k + '" title="' + esc(it.id) + '">' + (it.thumb ? '<img loading="lazy" alt="" src="' + esc(it.thumb) + '">' : '<span class="sc-ph" aria-hidden="true"></span>') +
            '<span class="sc-t"><b>' + esc(fmtDate(it.date)) + '</b><span>' + [cloudText(it), cov].filter(Boolean).join(' · ') + '</span><span class="muted">' + esc(it.platform) + '</span>' +
            (tl ? '<span class="sc-tiles"' + (it.fills.length ? ' style="color:var(--warn)"' : '') + '>' + esc(tl) + '</span>' : '') + '</span></button>';
        }).join('') + '</div>';
    }
    const extra = [];
    if (part.length && !U.partial) extra.push('<button type="button" class="lnk" id="stacPart">Show ' + part.length + (part.length === 1 ? ' image that covers' : ' images that cover') + ' part of your area</button>');
    if (R.nextLink) extra.push('<button type="button" class="lnk" id="stacMore">Show more</button>');
    if (extra.length) h += '<div class="row stac-extra">' + extra.join('<span class="muted">·</span>') + '</div>';
    return h + msgBox();
  }
  function stage3() {
    const it = U.item, s = src(), f = it.f;
    const groups = new Map();
    s.bands.forEach((b, i) => { const px = PV.stac.nativePixel(f, b) || s.px; if (!groups.has(px)) groups.set(px, []); groups.get(px).push([b, i]); });
    const pxs = Array.from(groups.keys()).sort((a, b) => a - b), mixed = pxs.length > 1;
    const crs = PV.stac.crsFor(PV.stac.epsgOf(f, s.bands[0].asset));
    let h = '<div class="stac-sum"><span>' + esc(summary1()) + '</span><button class="btn sm" id="stacBack1">Change</button></div>' +
      '<div class="stac-sum"><span>' + esc(itemLine(it)) + '</span><button class="btn sm" id="stacBack2">Change</button></div>' +
      '<div class="stac-r"><span class="stac-l">Bands</span><div class="stac-v">' + pxs.map((px) => '<div class="stac-bands"><div class="row">' + groups.get(px).map(([b, i]) =>
        '<label class="tog"><input type="checkbox" data-b="' + i + '"' + (U.sel.has(i) ? ' checked' : '') + '> ' + esc(b.name.replace(/^RedEdge(\d)$/, 'Red edge $1').replace(/^SWIR(\d)$/, 'SWIR $1')) + '</label>').join('') +
        '</div><span class="muted">' + esc(PV.vraster.fmtPx(px, crs)) + '</span></div>').join('') +
      (s.bands.length > 1 ? '<div class="row stac-quick"><button type="button" class="lnk" id="stacRec">Recommended</button>' + (s.bands.some((b) => b.tc) ? '<span class="muted">·</span><button type="button" class="lnk" id="stacTc">Only true colour</button>' : '') + '</div>' : '') + '</div></div>';
    if (cmpOn()) h += PV.composite.optionsHtml(U);                    // an image is open: how the bands are fitted to it (js/composite.js)
    else if (mixed) {
      h += '<details class="stac-more" id="stacOpts"' + (U.optsOpen || (U.pixel && U.pixel !== pxs[0]) ? ' open' : '') + '><summary>More options <span class="muted">pixel size, how ' + esc(PV.vraster.fmtPx(pxs[pxs.length - 1], crs)) + ' bands are filled in</span></summary><div class="stac-more-b">' +
        '<div class="row"><label class="muted" for="stacPx">Pixel size</label><select class="inp" id="stacPx">' + pxs.map((px) => '<option value="' + px + '"' + ((U.pixel || pxs[0]) === px ? ' selected' : '') + '>' + esc(PV.vraster.fmtPx(px, crs)) + '</option>').join('') + '</select></div>' +
        '<div class="row"><label class="tog"><input type="radio" name="stacRs" value="nearest"' + (U.resampling !== 'bilinear' ? ' checked' : '') + '> Keep their pixels (nearest)</label>' +
        '<label class="tog"><input type="radio" name="stacRs" value="bilinear"' + (U.resampling === 'bilinear' ? ' checked' : '') + '> Smooth (bilinear)</label></div>' +
        '<div class="muted">Nearest shows each coarser pixel as it is, with no new values. Bilinear blends the four nearest pixels. Finer bands on a coarser pixel size take the mean.</div></div></details>';
    }
    if (otherDay(it)) h += '<div class="note warn" id="stacOther">' + esc('Part of this image is of another date: ' + it.fills.filter((x) => x.date !== it.date).map((x) => fillText(it, x)).join(', ') + '. The labelling screen says so at every point there, and the project file and the record name every tile with its date.') + '</div>';
    h += '<div class="muted" id="stacEst">' + esc(estText()) + '</div>' + msgBox() + '<div id="stacFit"></div>';
    h += U.busy ? progHtml('stacU', U.prog) : '<div class="foot">' + (cmpOn() ? '<button class="btn pri" id="stacAdd">Add these bands to my image</button><button class="btn" id="stacUse">Use this image</button>' : '<button class="btn pri" id="stacUse">Use this image</button>') + '</div>';
    return h;
  }
  const cmpOn = () => !!(PV.composite && U.ctx && PV.composite.canAdd(U.ctx.S));   // a raster from a file is open: its bands can take these (js/composite.js)
  function selBands() { const s = src(); return s.bands.filter((b, i) => U.sel.has(i)); }
  /* the size line under the bands; null when it does not fit (then the message says what to do) */
  function estimateNow() { return U.item && U.sel.size ? PV.vraster.estimate(src(), U.item, selBands(), U.res.area, U.pixel) : null; }
  function estText() {
    if (cmpOn()) return PV.composite.estText(U);
    if (!U.sel.size) return 'Choose at least one band.';
    const e = estimateNow(); if (!e) return '';
    if (!e.fits || e.small) return '';
    const mb = PV.vraster.mbText;
    return 'About ' + mb(e.dl) + ' to download, ' + mb(memOf(e)) + ' in memory. ' + e.W + ' × ' + e.H + ' pixels at ' + e.pixelText + (e.tiles > 1 ? ', from ' + e.tiles + ' tiles' : '') + '.' +
      (e.needs ? ' An image of this size needs a computer with ' + e.needs + ' of memory or more, also for every interpreter who loads it.' : '');
  }
  /* what an image takes in memory, as every line of this step says it: its bands, their overviews (a third more) and the
     water mask. The limit of the page is on the bands alone (js/vraster.js, budget), so it is said in the same measure:
     with the overviews, and with the largest mask of the choices on screen */
  const memOf = (e) => (e.mem + e.mask) * 1.33;
  const holdOf = (list) => (PV.vraster.budget() + Math.max.apply(null, [0].concat(list.map((e) => e.mask)))) * 1.33;
  /* What fits when the choice does not: each a button that sets the bands and the pixel size, with its size in memory.
     Tried in this order: the bands ticked at a larger pixel, the recommended bands at a larger pixel, true colour with
     near infrared, true colour, each at the finest pixel first. Only choices that fit are shown */
  function fitChoices() {
    const s = src(), it = U.item, f = it.f, all = s.bands.map((b, i) => i), px = Array.from(new Set(s.bands.map((b) => PV.stac.nativePixel(f, b) || s.px))).sort((a, b) => a - b);
    const sets = [['the bands ticked', all.filter((i) => U.sel.has(i))], ['the recommended bands', all.filter((i) => s.bands[i].rec)],
      ['true colour and near infrared', all.filter((i) => s.bands[i].tc || s.bands[i].name === 'NIR')], ['true colour', all.filter((i) => s.bands[i].tc)]];
    const out = [], seen = new Set(), now = Array.from(U.sel).sort((a, b) => a - b).join() + '@' + (U.pixel || px[0]);
    for (const p of px) for (const [name, idx] of sets) {
      if (!idx.length) continue;
      const key = idx.join() + '@' + p; if (seen.has(key) || key === now) continue; seen.add(key);
      const e = PV.vraster.estimate(s, it, idx.map((i) => s.bands[i]), U.res.area, p === px[0] ? null : p);
      if (!e || !e.fits || e.small) continue;
      out.push({ idx, pixel: p === px[0] ? null : p, mask: e.mask, text: (name === 'the bands ticked' || name === 'the recommended bands' ? idx.length + (idx.length === 1 ? ' band' : ' bands') : name[0].toUpperCase() + name.slice(1)) + ' at ' + e.pixelText + ', ' + PV.vraster.mbText(memOf(e)) });
      if (out.length >= 4) return out;
    }
    return out;
  }
  /* what every computer opens, not only this one: the limits are those of js/vraster.js (budget), for the recommended bands */
  function everyText() {
    const s = src(), V = PV.vraster, nb = s.bands.filter((b) => b.rec).length, km = (b) => { const v = b / (nb * s.bytes) * s.px * s.px / 1e6; return PV.stac.km2Text(v >= 100 ? Math.floor(v / 10) * 10 : v); };
    return 'For the interpreters: with ' + nb + (nb === 1 ? ' band' : ' bands') + ' at ' + V.fmtPx(s.px) + ' any computer opens about ' + km(V.BUDGET) + ', one with 8 GB of memory about ' + km(V.BUDGET_8GB) + ', one with 16 GB about ' + km(V.BUDGET_16GB) + ' (the last two in Edge or Chrome). ' +
      'A GeoTIFF copy of the image ("Save a copy as GeoTIFF" in step 1) opens on any computer, whatever its size: the page reads it piece by piece.';
  }
  function fitHtml(list) {
    const c = list || fitChoices();
    U.fitList = c;
    return c.length ? '<div class="note" id="stacFitBox"><b>What fits</b><div class="row">' + c.map((x, k) => '<button type="button" class="btn sm" data-fit="' + k + '">' + esc(x.text) + '</button>').join('') + '</div><div class="muted" id="stacFitAll">' + esc(everyText()) + '</div></div>'
      : '<div class="note fail" id="stacFitBox">Nothing of this source fits an area of this size. Go back and draw a smaller area.</div>';
  }
  function checkEstimate() {
    if (cmpOn()) {                                                  // the limits of adding the bands; "Use this image" checks its own when pressed
      const m = PV.composite.problem(U), add = $('stacAdd'), u = $('stacUse');
      if (!U.busy) setMsg(m);
      if (add) add.disabled = !U.sel.size || !!m;
      if (u) u.disabled = !U.sel.size;
      const el = $('stacEst'); if (el) el.textContent = estText();
      return;
    }
    const e = estimateNow(), use = $('stacUse'), fit = $('stacFit');
    let m = '', big = false, list = null;
    if (!U.sel.size) m = '';
    else if (e && !e.fits) { big = true; list = fitChoices(); m = 'Your area is ' + PV.stac.sizeText(U.res.area) + ': ' + e.nb + (e.nb === 1 ? ' band' : ' bands') + ' at ' + e.pixelText + ' need about ' + PV.vraster.mbText(memOf(e)) + ' of memory, and the page holds up to about ' + PV.vraster.mbText(holdOf([e].concat(list))) + ' ' + PV.vraster.where() + '.'; }
    else if (e && e.small) m = PV.vraster.tooSmallText;
    if (!U.busy) setMsg(m);
    if (use) use.disabled = !U.sel.size || !!m;
    const el = $('stacEst'); if (el) el.textContent = estText();
    if (fit) {
      fit.innerHTML = big && !U.busy ? fitHtml(list) : '';
      fit.querySelectorAll('[data-fit]').forEach((b) => (b.onclick = () => { const c = U.fitList[+b.dataset.fit]; U.sel = new Set(c.idx); U.pixel = c.pixel; U.msg = ''; paint(); }));
    }
  }

  function paint() {
    const host = $('stacPanel'); if (!host) return;
    const body = U.stage === 1 ? stage1() : U.stage === 2 ? stage2() : stage3();
    host.innerHTML = '<div class="stac-h"><div><b>Find imagery</b><div class="muted">Free satellite images from public catalogues. Only your area is downloaded.</div></div><button type="button" class="btn sm" id="stacClose">Close</button></div>' +
      body + '<div class="muted stac-priv">Searching sends your area and dates to the catalogue (Element 84 or Microsoft). Your points file is not sent.</div>';
    wirePanel();
    keep();
  }

  /* ---------------- the map of the panel (the same map and background as step 4) ---------------- */
  function mountMap() {
    const host = $('stacMap'); if (!host) return;
    if (!(PV.mapview && PV.mapview.ok())) { host.innerHTML = '<div class="note">The map is not available here. Use Around my points.</div>'; return; }
    const L = window.L, S = U.ctx.S;
    let first = false;
    if (!U.mv) {
      try { U.mv = PV.mapview.create(); first = true; } catch (e) { host.innerHTML = '<div class="note">The map is not available here. Use Around my points.</div>'; return; }
      const map = U.mv.map;
      map.on('moveend', () => { if (U.areaMode === 'view' && $('stacAreaTxt')) $('stacAreaTxt').textContent = areaText(); keep(); });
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
    const p = pointsLL(S);
    U.mv.setPoints(p.list || [], p.list ? 'stac' + p.list.length : 'none');
    showArea();
    /* The map goes to an area the page works out itself (around the points, around the image) when that way is chosen
       and when the area changes, also when the map was opened before on the whole world. A box the user drew, or the
       view the user chose, stays where the user left it. */
    const a = U.stage === 1 ? area() : { box: U.res && U.res.area };
    const key = (U.areaMode === 'points' || U.areaMode === 'image') && a.box ? U.areaMode + '|' + a.box.map((v) => v.toFixed(5)).join() : '';
    const fit = (b) => U.mv.map.fitBounds([[b[1], b[0]], [b[3], b[2]]], { padding: [20, 20], animate: false });
    if (first) {
      if (U.view && !key) U.mv.map.setView([U.view.lat, U.view.lng], U.view.z, { animate: false });   // the view of before the reload
      else if (a.box) fit(a.box);
      else if (p.list) U.mv.fitPoints();
      else if (S.R && S.rasterCrs && !S.rasterCrs.missingDef) { try { U.mv.map.fitBounds(L.latLngBounds(PV.mapview.footprint(S.R, S.rasterCrs)), { animate: false }); } catch (e) { /* stays on the world */ } }
    } else if (key && key !== U.fitKey) fit(a.box);
    U.fitKey = key;
  }
  function drawBox(ll) {
    const L = window.L, map = U.mv.map;
    if (U.layers.box) map.removeLayer(U.layers.box);
    U.layers.box = ll ? L.rectangle(ll, { color: '#2872fa', weight: 2, fillOpacity: 0.08, interactive: false }).addTo(map) : null;
  }
  function showArea() {
    if (!U.mv) return;
    const a = U.stage === 1 ? area() : { box: U.res && U.res.area }, L = window.L;
    if (U.areaMode === 'view' && U.stage === 1) drawBox(null);
    else drawBox(a.box ? [[a.box[1], a.box[0]], [a.box[3], a.box[2]]] : null);
    if (U.layers.foot) { U.mv.map.removeLayer(U.layers.foot); U.layers.foot = null; }
    if (U.hover && U.stage === 2) U.layers.foot = L.geoJSON({ type: 'GeometryCollection', geometries: (U.hover.tiles || [U.hover]).map((t) => t.f.geometry).filter(Boolean) }, { style: { color: '#192a3d', weight: 1.5, dashArray: '6 4', fill: false }, interactive: false }).addTo(U.mv.map);
  }
  function startDrawing() {
    if (!U.mv) return;
    U.drawing = true; U.mv.map.dragging.disable(); U.mv.map.boxZoom.disable();
    U.mv.el.classList.add('drawing');
    paint();
  }
  function stopDrawing() {
    U.drawing = false; U.dStart = null;
    if (U.mv) { U.mv.map.dragging.enable(); U.mv.el.classList.remove('drawing'); }
  }

  /* ---------------- actions ---------------- */
  async function find(append) {
    const a = append ? { box: U.res.area } : area(), s = src();
    if (!a.box) { setMsg(a.why); return; }
    if (!append && PV.crossesAntimeridian(a.box)) { setMsg('Draw an area that does not cross the 180° meridian.'); return; }
    if (s.dates && U.to < U.from) { setMsg('The end date is before the start date.'); return; }
    if (!append) {
      const f = roughFit(a.box);
      if (!f.some && U.areaMode !== 'image') { setMsg(f.big); return; }   // an area that fits with fewer bands or larger pixels is searched: the bands step offers what fits
      if (f.small && U.areaMode !== 'image') { setMsg(PV.vraster.tooSmallText); return; }   // bands added to an image take its pixels: a small image is fine
    }
    U.busy = true; setMsg('');
    if (!append) { const b = $('stacFind'); if (b) { b.disabled = true; b.textContent = 'Searching…'; } }
    try {
      const o = { from: U.from, to: U.to, maxCloud: s.clouds ? U.maxCloud : null };
      const r = append ? await PV.stac.more(s, U.res, a.box, o) : await PV.stac.search(s, a.box, o);
      /* every scene found so far; the list is made from them again, since a tile of a day can come with the next page.
         While more pages wait, the scenes of the oldest day are held back: its other tiles may not have come yet */
      const raw = (append ? U.res.raw || U.res.items : []).concat(r.items).filter((it, i, l) => l.findIndex((x) => x.id === it.id) === i);
      const last = raw.reduce((d, it) => (it.date < d ? it.date : d), '9999'), whole = r.nextLink && raw.some((it) => it.date !== last) ? raw.filter((it) => it.date !== last) : raw;
      const items = cmpOn() ? PV.stac.dedupe(whole) : PV.stac.mosaics(whole, a.box);   // bands added to an image of one's own come from one scene (js/composite.js)
      U.res = { raw, items, nextLink: r.nextLink, body: r.body, area: a.box, src: s.id };
      if (!append) { U.partial = false; U.hover = null; }
      U.busy = false;
      const full = items.filter((it) => it.cover >= 0.99).length, part = items.filter((it) => it.cover < 0.99 && it.cover > 0).length;
      if (!items.length || (!full && !part)) { U.stage = 1; paint(); setMsg(s.clouds && U.maxCloud < 100 ? 'No images for this area and dates with clouds at most ' + U.maxCloud + ' %. Widen the dates or allow more clouds.' : s.dates ? 'No images for this area and dates. Widen the dates.' : 'No images for this area. ' + (s.id === 'naip' ? 'NAIP covers the USA only.' : 'Draw another area.')); return; }
      U.stage = 2; paint();
      if (!full && !U.partial) {
        const f = roughFit(a.box);                            // an area far over the limit: its size is what to say first
        setMsg(U.areaMode !== 'image' && f.km2 > f.rec * FAR ? 'Your area is far too large: ' + f.what + '. ' + f.recText + '. Draw a smaller area' + (part ? ', or show the images that cover part of it.' : '.')
          : 'No image covers all of your area. Draw a smaller area, or show the images that cover part of it.');
      }
    } catch (e) {
      U.busy = false; paint();
      setMsg((e && e.userMsg) || 'The search failed: ' + ((e && e.message) || e));
    }
  }
  function pick(it) {
    U.item = it; U.stage = 3; U.msg = '';
    const s = src();
    if (!U.sel || U.selFor !== s.id) {
      U.sel = new Set(s.bands.map((b, i) => (b.rec ? i : -1)).filter((i) => i >= 0)); U.selFor = s.id; U.pixel = null;
      if (cmpOn()) U.sel = PV.composite.lacking(U.ctx.S, s) || U.sel;   // an image is open: the bands it lacks (js/composite.js)
    }
    paint();
  }
  async function use() {
    const s = src(), it = U.item, sel = selBands();
    if (!sel.length) return;
    U.busy = true; U.msg = ''; U.prog = { msg: 'Opening the band files…', f: 0 };
    const ac = new AbortController(); U.abort = ac;
    paint();
    const left = PV.timeLeft();
    const prog = (m, f) => { m += left(f, m); U.prog = { msg: m, f }; const t = $('stacUPmsg'), b = $('stacUPbar'); if (t) t.textContent = m; if (b) b.style.width = Math.round(100 * f) + '%'; };
    try {
      const blk = await PV.vraster.plan(s, it, sel, U.res.area, { pixel: U.pixel, resampling: U.resampling, signal: ac.signal, onProgress: prog });
      const R = await PV.vraster.build(blk, { signal: ac.signal, onProgress: prog });
      if (ac.signal.aborted) throw new DOMException('Stopped', 'AbortError');
      U.busy = false; U.abort = null; U.open = false; U.stage = 1; stopDrawing();
      await U.ctx.open(R);
      PV.toast('Image ready. Save the project file so other interpreters load the same image.', 5000);
    } catch (e) {
      U.busy = false; U.abort = null;
      const stopped = e && e.name === 'AbortError';
      if (stopped) PV.vraster.forget();                             // "Nothing was kept": also what an earlier try had read
      paint();
      setMsg(stopped ? 'Stopped. Nothing was kept.' : (e && e.userMsg && e.userMsg + PV.stac.insteadOf(s, e)) || (e instanceof RangeError ? 'Not enough memory for this area. Draw a smaller area or choose fewer bands.' : 'The image could not be read: ' + ((e && e.message) || e)));
      checkFit();
    }
  }
  /* after a message of use(): the choices that fit stay under it when the choice is too large */
  function checkFit() { const e = estimateNow(), fit = $('stacFit'); if (fit && e && !e.fits && !cmpOn()) { fit.innerHTML = fitHtml(); fit.querySelectorAll('[data-fit]').forEach((b) => (b.onclick = () => { const c = U.fitList[+b.dataset.fit]; U.sel = new Set(c.idx); U.pixel = c.pixel; U.msg = ''; paint(); })); } }
  /* an interpreter (or a continued project): build the image of the project file again */
  async function loadProject() {
    const S = U.ctx.S, blk = projSource(S); if (!blk || U.load.busy) return;
    const ac = new AbortController();
    U.load = { busy: true, prog: { msg: 'Opening the band files…', f: 0 }, msg: '', abort: ac };
    U.ctx.rerender();
    const left = PV.timeLeft();
    const prog = (m, f) => { m += left(f, m); U.load.prog = { msg: m, f }; const t = $('stacLPmsg'), b = $('stacLPbar'); if (t) t.textContent = m; if (b) b.style.width = Math.round(100 * f) + '%'; };
    try {
      const R = await PV.vraster.build(blk, { signal: ac.signal, onProgress: prog });
      U.load = { busy: false, prog: null, msg: '' };
      await U.ctx.open(R);
      if (R.contentSha === projRaster(S).content_sha256) PV.toast(R.waterBad ? 'The project image is loaded, without the water mask of the project. See the checks.' : 'The project image is loaded.', R.waterBad ? 6000 : 3000);
    } catch (e) {
      const stopped = e && e.name === 'AbortError';
      /* no room for it here (js/vraster.js, loadLimit): a GeoTIFF copy is read window by window and needs none */
      U.load = { busy: false, prog: null, msg: stopped ? 'Stopped. Nothing was kept.' : e && e.code === 'room' ? e.userMsg + ' A GeoTIFF copy of the image opens on any computer: ask the coordinator for one, and open it below.'
        : 'The image of this project could not be loaded: ' + String((e && e.userMsg) || (e && e.message) || e).replace(/\.$/, '') + '. Check your connection, or ask the coordinator for a GeoTIFF copy.' };
      PV.vraster._opened.clear();
      U.ctx.rerender();
    }
  }

  function wirePanel() {
    const on = (id, ev, fn) => { const el = $(id); if (el) el[ev] = fn; };
    on('stacClose', 'onclick', close);
    const host = $('stacPanel');
    host.onkeydown = (e) => { if (e.key === 'Escape') { if (U.drawing) { stopDrawing(); paint(); } else if (!U.busy) { close(); const b = $('stacOpen'); if (b) b.focus(); } } };
    if (U.stage === 1) {
      host.querySelectorAll('input[name="stacArea"]').forEach((r) => (r.onchange = () => { U.areaMode = r.value; stopDrawing(); setMsg(''); paint(); }));
      on('stacDraw', 'onclick', () => (U.drawing ? (stopDrawing(), paint()) : startDrawing()));
      on('stacSrc', 'onchange', (e) => { U.src = e.target.value; U.sel = null; setMsg(''); paint(); });
      on('stacFrom', 'onchange', (e) => { U.from = e.target.value; setMsg(''); });
      on('stacTo', 'onchange', (e) => { U.to = e.target.value; setMsg(''); });
      on('stacCloud', 'onchange', (e) => { U.maxCloud = +e.target.value; });
      on('stacFind', 'onclick', () => find(false));
      mountMap();
    } else if (U.stage === 2) {
      on('stacBack1', 'onclick', () => { U.stage = 1; U.msg = ''; paint(); });
      on('stacSort', 'onchange', (e) => { U.sort = e.target.value; paint(); });
      on('stacPart', 'onclick', () => { U.partial = true; U.msg = ''; paint(); });
      on('stacMore', 'onclick', () => find(true));
      host.querySelectorAll('.scard').forEach((c) => {
        const it = U.res.items[+c.dataset.k];
        c.onclick = () => pick(it);
        c.onmouseenter = c.onfocus = () => { U.hover = it; showArea(); };
        c.onmouseleave = c.onblur = () => { if (U.hover === it) { U.hover = null; showArea(); } };
      });
      mountMap();
    } else {
      on('stacBack1', 'onclick', () => { if (!U.busy) { U.stage = 1; U.msg = ''; paint(); } });
      on('stacBack2', 'onclick', () => { if (!U.busy) { U.stage = 2; U.msg = ''; paint(); } });
      host.querySelectorAll('[data-b]').forEach((c) => (c.onchange = () => { if (c.checked) U.sel.add(+c.dataset.b); else U.sel.delete(+c.dataset.b); checkEstimate(); }));
      const pickSet = (fn) => { U.sel = new Set(src().bands.map((b, i) => (fn(b) ? i : -1)).filter((i) => i >= 0)); paint(); };
      on('stacRec', 'onclick', () => pickSet((b) => b.rec));
      on('stacTc', 'onclick', () => pickSet((b) => b.tc));
      on('stacPx', 'onchange', (e) => { U.pixel = +e.target.value; checkEstimate(); });
      host.querySelectorAll('input[name="stacRs"]').forEach((r) => (r.onchange = () => { U.resampling = r.value; }));
      const det = $('stacOpts'); if (det) det.ontoggle = () => { U.optsOpen = det.open; };
      on('stacUse', 'onclick', use);
      on('stacUCancel', 'onclick', () => { if (U.abort) U.abort.abort(); });
      if (cmpOn()) PV.composite.wirePanel(host, U);                  // "Add these bands to my image" and its options (js/composite.js)
      checkEstimate();
    }
  }
  function close() { if (U.busy) return; stopDrawing(); U.open = false; PV.vraster.forget(); U.ctx.rerender(); keep(); }   // what a failed read had kept in memory goes with the panel

  /* the page starts clean with another work folder (js/app.js): the area, the list and the choices of the one before go */
  function clean() {
    stopDrawing(); PV.vraster.forget();
    Object.assign(U, { open: false, stage: 1, areaMode: 'draw', box: null, view: null, res: null, partial: false, item: null, sel: null, selFor: null, pixel: null, msg: '', msgOk: false, prog: null, load: { busy: false, prog: null, msg: '' } });
    if (PV.elevation) Object.assign(PV.elevation._U, { open: false, msg: '' });
    keep();
  }

  /* after every render of the Raster step */
  function wire(ctx) {
    U.ctx = ctx;
    if (PV.tiffwrite) PV.tiffwrite.current = () => ctx.S.R;      // the raster "Save a copy as GeoTIFF" saves
    const b = $('stacOpen');
    if (b) b.onclick = () => {
      U.open = !U.open; if (!U.open) stopDrawing();
      if (U.open && U.stage === 1 && U.areaMode === 'draw' && !U.box && PV.composite && PV.composite.canAdd(ctx.S)) U.areaMode = 'image';   // an image is open: around it
      else if (U.open && U.stage === 1 && U.areaMode === 'draw' && !U.box && pointsLL(ctx.S).list) U.areaMode = 'points';   // points are open: around them
      ctx.rerender(); if (U.open) { const p = $('stacPanel'); if (p) p.scrollIntoView({ block: 'nearest' }); }
      keep();
    };
    if ($('stacPanel')) paint();
    const g = $('stacLoadGo'); if (g) g.onclick = loadProject;
    const c = $('stacLCancel'); if (c) c.onclick = () => { if (U.load.abort) U.load.abort.abort(); };
    if (PV.elevation) PV.elevation.wire(ctx);
    if (PV.composite) PV.composite.wire(ctx);                       // the card of a project that adds satellite bands (js/composite.js)
  }

  /* ---------------- checks ledger (Raster group) ---------------- */
  function checks(S) {
    const out = [], R = S.R, pr = projRaster(S);
    if (R && R.virtual && R.source) {
      const s = R.source, d = s.datetime ? fmtDate(s.datetime.slice(0, 10)) : '';
      out.push({ st: 'pass', t: 'Satellite image from ' + s.provider.replace(/ \(.*\)$/, ''), d: [s.platform, d, s.cloud_cover != null ? 'clouds ' + Math.round(s.cloud_cover) + ' %' : ''].filter(Boolean).join(', ') + '. Held in memory: labelling needs no internet.',
        a: PV.tiffwrite && PV.tiffwrite.canSave(R) ? '<div class="d">' + PV.tiffwrite.linkHtml(false) + '</div>' : '' });   // shown by js/app.js after the line
      const px = PV.vraster.fmtPx(R.px, S.rasterCrs || R.crs);
      const coarse = s.bands.filter((b) => b.native_pixel > R.px * (1 + 1e-9)), fine = s.bands.filter((b) => b.native_pixel < R.px * (1 - 1e-9));
      out.push({ st: 'pass', t: R.nb + (R.nb === 1 ? ' band' : ' bands') + ' at ' + px,
        d: [coarse.length ? 'Bands of ' + PV.vraster.fmtPx(coarse[0].native_pixel, R.crs) + (s.resampling === 'bilinear' ? ' are smoothed (bilinear).' : ' keep their pixels (nearest).') : '', fine.length ? 'Finer bands take the mean of their pixels.' : ''].filter(Boolean).join(' ') });
    }
    /* an image of several tiles: each with its date and its share of the pixels; a warning where dates differ */
    const ms = R && R.source && R.source.mosaic ? R.source : null;
    if (ms) {
      const M = ms.mosaic, used = PV.vraster.usedTiles(ms), share = (t) => (t.pixels != null && M.pixels ? ' (' + (100 * t.pixels / M.pixels < 1 ? 'under 1' : Math.round(100 * t.pixels / M.pixels)) + ' % of the pixels)' : '');
      const others = PV.vraster.otherDates(ms), zones = new Set(used.map((t) => t.crs)).size > 1;
      out.push({ st: 'pass', t: 'Image made of ' + used.length + (used.length === 1 ? ' tile' : ' tiles'), d: used.map((t) => t.item + ', ' + fmtDate(String(t.datetime).slice(0, 10)) + share(t)).join('; ') + '. Where tiles overlap, the first in this list gives the pixel.' +
        (zones ? ' Tiles of another UTM zone are put on the grid of the first by nearest neighbour.' : '') + (M.no_tile ? ' ' + (100 * M.no_tile / M.pixels < 1 ? 'Under 1' : Math.round(100 * M.no_tile / M.pixels)) + ' % of the area has no pixels in any tile (NoData).' : '') });
      if (others.length) out.push({ st: 'warn', t: 'Part of the image is of another date', d: others.map((e) => (e.share == null ? 'A part' : (100 * e.share < 1 ? 'Under 1' : Math.round(100 * e.share)) + ' % of the pixels') + ' of ' + fmtDate(e.date)).join(', ') + ', the rest of ' + fmtDate(String(ms.datetime).slice(0, 10)) + '. ' +
        (R.mosaic ? 'The labelling screen shows the date at every point there.' : 'This copy of the image does not keep which part a point is on.') });
    }
    if (PV.elevation) PV.elevation.checks(S).forEach((c) => out.push(c));
    if (R && !R.virtual && R.copyOf) out.push({ st: 'pass', t: 'Copy of the project image', d: 'This GeoTIFF has the same pixels as the satellite image of the project.' });
    if (R && pr && pr.content_sha256 && R.fingerprint === pr.fingerprint && R.contentSha && R.contentSha !== pr.content_sha256)
      out.push({ st: 'fail', t: 'Not the project image', d: R.virtual ? 'The image differs from the one the project was set up with (the provider changed the file). Ask the coordinator.'
        : 'This GeoTIFF has other pixels than the image of the project. Press Load it above, or open the right copy.' });
    if (PV.composite) PV.composite.checks(S).forEach((c) => out.push(c));   // satellite bands added to the user's image (js/composite.js)
    return out;
  }

  /* the panel is open: its own action is the primary button of step 1, so js/app.js makes Continue plain */
  const isOpen = () => !!((U.open || (PV.elevation && PV.elevation.isOpen())) && U.ctx && U.ctx.S.role === 'coord');
  /* the images of the last search as they are listed, at most max of them, for the assistant (js/assist_pages.js) */
  function results(max) {
    const R = U.open && U.stage === 2 && U.res; if (!R) return null;
    const l = sorted(R.items.filter((it) => it.cover >= 0.99 || (U.partial && it.cover > 0)));
    return l.slice(0, max).map((it) => Object.assign({ control: 'image.pick.' + R.items.indexOf(it), date: it.date, clouds_percent: it.cloud == null ? undefined : Math.round(it.cloud), sensor: it.platform, area_covered_percent: Math.round(100 * it.cover) },
      it.tiles ? { tiles: it.tiles.length } : {}, it.tiles && it.fills.length ? { filled_from: it.fills.map((f) => ({ date: f.date, sensor: f.platform, area_percent: Math.max(1, Math.round(100 * f.share)) })) } : {}));
  }
  PV.stacpanel = { clean, results, top, entry, wire, checks, checkCopy, isOpen, reopened, load: loadProject, _U: U, _paint: paint };   // load: the image of a project or saved setup, read again from its record
})();
