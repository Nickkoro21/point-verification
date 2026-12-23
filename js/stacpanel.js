/* Point Verification: the "Find imagery" panel of the Raster step (index.html). AGPL-3.0-or-later
   One calm panel with three stages, one at a time: where, when and what; pick one image; bands and fetch. The image is
   read once into memory (js/vraster.js) and handed to the Raster step like an opened GeoTIFF. A project file keeps
   the source of the image, so an interpreter loads exactly the same pixels with one button (top()).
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
  /* rough limits before a scene is chosen: the recommended bands at the finest pixel of the source */
  function roughFit(box) {
    const s = src(), nb = s.bands.filter((b) => b.rec).length, side = Math.sqrt(PV.vraster.BUDGET / (nb * s.bytes)) * s.px / 1000;
    const [w, h] = PV.stac.sizeKm(box);
    return { nb, side, fits: w <= side * 1.02 && h <= side * 1.02, small: Math.min(w, h) * 1000 / s.px < PV.vraster.MIN_PX,
      big: 'Your area is ' + PV.stac.sizeText(box) + '. With ' + nb + (nb === 1 ? ' band' : ' bands') + ' at ' + PV.vraster.fmtPx(s.px) + ' the page can hold about ' + PV.stac.kmText(side) + ' × ' + PV.stac.kmText(side) + ' km. Draw a smaller area or choose fewer bands.' };
  }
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
      esc([blk.platform, d, blk.bands.length + (blk.bands.length === 1 ? ' band' : ' bands'), blk.elevation && PV.elevation ? 'elevation (' + PV.elevation.short(blk.elevation) + ')' : '', size].filter(Boolean).join(', ') + ', from ' + blk.provider + '.') + '</span></div>' +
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
    if (await PV.tiffwrite.isCopyOf(R, pr)) { R.copyOf = pr.source; R.source = PV.stac.completeValues ? await PV.stac.completeValues(pr.source) : pr.source; }   // a source record of before 0.5.0 may lack the scale of its bands (js/stac.js)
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
  const itemLine = (it) => [fmtDate(it.date), it.platform, it.cloud != null ? 'clouds ' + Math.round(it.cloud) + ' %' : ''].filter(Boolean).join(' · ');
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
    return 'Your area: ' + PV.stac.sizeText(a.box) + '. Up to about ' + PV.stac.kmText(f.side) + ' × ' + PV.stac.kmText(f.side) + ' km with ' + src().short + '.';
  }
  /* how many of the points open in step 3 a scene holds (its footprint in longitude and latitude); null without points */
  const ptsMemo = new WeakMap();
  function pointsIn(it) {
    const p = pointsLL(U.ctx.S); if (!p.list) return null;
    const key = p.list.length + '|' + p.list[0].lon + '|' + p.list[0].lat, m = ptsMemo.get(it);
    if (m && m.key === key) return m.v;
    const v = { n: p.list.filter((q) => PV.stac.inGeom(it.f.geometry, q.lon, q.lat)).length, of: p.list.length };
    ptsMemo.set(it, { key, v });
    return v;
  }
  /* scenes that cover all of the area first, then those that hold every point, then the rest; each group in the order
     chosen (#41): "Fewest clouds" never puts a scene that misses part of the area above one that covers it */
  function rank(it) { if (it.cover >= 0.99) return 0; const q = pointsIn(it); return q && q.n === q.of ? 1 : 2; }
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
        '<div class="stac-list" role="list">' + shown.map((it) => {
          const k = R.items.indexOf(it), cov = coverText(it);
          return '<button type="button" class="scard" role="listitem" data-k="' + k + '" title="' + esc(it.id) + '">' + (it.thumb ? '<img loading="lazy" alt="" src="' + esc(it.thumb) + '">' : '<span class="sc-ph" aria-hidden="true"></span>') +
            '<span class="sc-t"><b>' + esc(fmtDate(it.date)) + '</b><span>' + [it.cloud != null ? 'clouds ' + Math.round(it.cloud) + ' %' : '', cov].filter(Boolean).join(' · ') + '</span><span class="muted">' + esc(it.platform) + '</span></span></button>';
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
      h += '<details class="stac-more" id="stacOpts"' + (U.optsOpen ? ' open' : '') + '><summary>More options <span class="muted">pixel size, how ' + esc(PV.vraster.fmtPx(pxs[pxs.length - 1], crs)) + ' bands are filled in</span></summary><div class="stac-more-b">' +
        '<div class="row"><label class="muted" for="stacPx">Pixel size</label><select class="inp" id="stacPx">' + pxs.map((px) => '<option value="' + px + '"' + ((U.pixel || pxs[0]) === px ? ' selected' : '') + '>' + esc(PV.vraster.fmtPx(px, crs)) + '</option>').join('') + '</select></div>' +
        '<div class="row"><label class="tog"><input type="radio" name="stacRs" value="nearest"' + (U.resampling !== 'bilinear' ? ' checked' : '') + '> Keep their pixels (nearest)</label>' +
        '<label class="tog"><input type="radio" name="stacRs" value="bilinear"' + (U.resampling === 'bilinear' ? ' checked' : '') + '> Smooth (bilinear)</label></div>' +
        '<div class="muted">Nearest shows each coarser pixel as it is, with no new values. Bilinear blends the four nearest pixels. Finer bands on a coarser pixel size take the mean.</div></div></details>';
    }
    h += '<div class="muted" id="stacEst">' + esc(estText()) + '</div>' + msgBox();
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
    const mb = (b) => (b >= 1e6 ? Math.max(1, Math.round(b / 1e6)) + ' MB' : 'less than 1 MB');
    return 'About ' + mb(e.dl) + ' to download, ' + mb((e.mem + e.mask) * 1.33) + ' in memory. ' + e.W + ' × ' + e.H + ' pixels at ' + e.pixelText + '.';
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
    const e = estimateNow(), use = $('stacUse');
    let m = '';
    if (!U.sel.size) m = '';
    else if (e && !e.fits) m = PV.vraster.tooBigText(e, U.res.area);
    else if (e && e.small) m = PV.vraster.tooSmallText;
    if (!U.busy) setMsg(m);
    if (use) use.disabled = !U.sel.size || !!m;
    const el = $('stacEst'); if (el) el.textContent = estText();
  }

  function paint() {
    const host = $('stacPanel'); if (!host) return;
    const body = U.stage === 1 ? stage1() : U.stage === 2 ? stage2() : stage3();
    host.innerHTML = '<div class="stac-h"><div><b>Find imagery</b><div class="muted">Free satellite images from public catalogues. Only your area is downloaded.</div></div><button type="button" class="btn sm" id="stacClose">Close</button></div>' +
      body + '<div class="muted stac-priv">Searching sends your area and dates to the catalogue (Element 84 or Microsoft). Your points file is not sent.</div>';
    wirePanel();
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
      map.on('moveend', () => { if (U.areaMode === 'view' && $('stacAreaTxt')) $('stacAreaTxt').textContent = areaText(); });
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
    if (first) {
      const a = area();
      if (a.box) U.mv.map.fitBounds([[a.box[1], a.box[0]], [a.box[3], a.box[2]]], { padding: [20, 20], animate: false });
      else if (p.list) U.mv.fitPoints();
      else if (S.R && S.rasterCrs && !S.rasterCrs.missingDef) { try { U.mv.map.fitBounds(L.latLngBounds(PV.mapview.footprint(S.R, S.rasterCrs)), { animate: false }); } catch (e) { /* stays on the world */ } }
    }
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
    if (U.hover && U.stage === 2) U.layers.foot = L.geoJSON(U.hover.f.geometry, { style: { color: '#192a3d', weight: 1.5, dashArray: '6 4', fill: false }, interactive: false }).addTo(U.mv.map);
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
      if (!f.fits) { setMsg(f.big); return; }
      if (f.small && U.areaMode !== 'image') { setMsg(PV.vraster.tooSmallText); return; }   // bands added to an image take its pixels: a small image is fine
    }
    U.busy = true; setMsg('');
    if (!append) { const b = $('stacFind'); if (b) { b.disabled = true; b.textContent = 'Searching…'; } }
    try {
      const o = { from: U.from, to: U.to, maxCloud: s.clouds ? U.maxCloud : null };
      const r = append ? await PV.stac.more(s, U.res, a.box, o) : await PV.stac.search(s, a.box, o);
      const items = PV.stac.dedupe((append ? U.res.items : []).concat(r.items));
      U.res = { items, nextLink: r.nextLink, body: r.body, area: a.box, src: s.id };
      if (!append) { U.partial = false; U.hover = null; }
      U.busy = false;
      const full = items.filter((it) => it.cover >= 0.99).length, part = items.filter((it) => it.cover < 0.99 && it.cover > 0).length;
      if (!items.length || (!full && !part)) { U.stage = 1; paint(); setMsg(s.clouds && U.maxCloud < 100 ? 'No images for this area and dates with clouds at most ' + U.maxCloud + ' %. Widen the dates or allow more clouds.' : s.dates ? 'No images for this area and dates. Widen the dates.' : 'No images for this area. ' + (s.id === 'naip' ? 'NAIP covers the USA only.' : 'Draw another area.')); return; }
      U.stage = 2; paint();
      if (!full && !U.partial) setMsg('No image covers all of your area. Draw a smaller area, or show the images that cover part of it.');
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
    const prog = (m, f) => { U.prog = { msg: m, f }; const t = $('stacUPmsg'), b = $('stacUPbar'); if (t) t.textContent = m; if (b) b.style.width = Math.round(100 * f) + '%'; };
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
      if (stopped) PV.vraster._opened.clear();
      paint();
      setMsg(stopped ? 'Stopped. Nothing was kept.' : (e && e.userMsg && e.userMsg + PV.stac.insteadOf(s, e)) || (e instanceof RangeError ? 'Not enough memory for this area. Draw a smaller area or choose fewer bands.' : 'The image could not be read: ' + ((e && e.message) || e)));
    }
  }
  /* an interpreter (or a continued project): build the image of the project file again */
  async function loadProject() {
    const S = U.ctx.S, blk = projSource(S); if (!blk || U.load.busy) return;
    const ac = new AbortController();
    U.load = { busy: true, prog: { msg: 'Opening the band files…', f: 0 }, msg: '', abort: ac };
    U.ctx.rerender();
    const prog = (m, f) => { U.load.prog = { msg: m, f }; const t = $('stacLPmsg'), b = $('stacLPbar'); if (t) t.textContent = m; if (b) b.style.width = Math.round(100 * f) + '%'; };
    try {
      const R = await PV.vraster.build(blk, { signal: ac.signal, onProgress: prog });
      U.load = { busy: false, prog: null, msg: '' };
      await U.ctx.open(R);
      if (R.contentSha === projRaster(S).content_sha256) PV.toast(R.waterBad ? 'The project image is loaded, without the water mask of the project. See the checks.' : 'The project image is loaded.', R.waterBad ? 6000 : 3000);
    } catch (e) {
      const stopped = e && e.name === 'AbortError';
      U.load = { busy: false, prog: null, msg: stopped ? 'Stopped. Nothing was kept.' : 'The image of this project could not be loaded: ' + String((e && e.userMsg) || (e && e.message) || e).replace(/\.$/, '') + '. Check your connection, or ask the coordinator for a GeoTIFF copy.' };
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
  function close() { if (U.busy) return; stopDrawing(); U.open = false; U.ctx.rerender(); }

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
    return l.slice(0, max).map((it) => ({ control: 'image.pick.' + R.items.indexOf(it), date: it.date, clouds_percent: it.cloud == null ? undefined : Math.round(it.cloud), sensor: it.platform, area_covered_percent: Math.round(100 * it.cover) }));
  }
  PV.stacpanel = { results, top, entry, wire, checks, checkCopy, isOpen, load: loadProject, _U: U, _paint: paint };   // load: the image of a project or saved setup, read again from its record
})();
