/* Point Verification: elevation added to a satellite image of Find imagery, as bands on its grid. AGPL-3.0-or-later
   Two free sources a browser can read without an account:
     cop30   Copernicus DEM GLO-30, from Microsoft Planetary Computer (the source "dem" of js/stac.js). A surface model:
             trees and buildings are part of the height, so no height above ground comes from it.
     gem15   GEM-15 v1.1 of Google (experimental, CC BY 4.0): a surface model (DSM) and a bare-earth terrain model (DTM)
             at 15 m, so also DSM minus DTM, the height above ground. Its catalogue is a tree of plain files with no
             search: gem-15/<10 degree cell>/<1 degree cell>/<1 degree cell>.json. The page asks for the file of each
             1 degree cell of the area by its name, one request per cell; only when a file is not there does it read the
             list of the 10 degree cell, to tell "no such cell" (outside the coverage) from a catalogue with other names.
   Both give heights in metres above the EGM2008 geoid. The windows are read once with range requests and put on the grid
   of the image by the kernels of js/composite.js (bilinear, as GDAL). A grid at least twice as coarse as the source
   reads the overview of that size (the mean of its pixels). The bands are 32 bit floating point, NaN where there is no
   height, and NaN where every band of the image is NoData, so the points on valid pixels stay the same.
   plan() makes the block that the project file keeps under raster.source.elevation: the files, windows, method, licence,
   and a checksum of the elevation pixels as read (as js/composite.js does: the fitted values could differ in the last
   digit in another browser). read() turns the block into the bands; js/vraster.js joins them to the image.
   Hooks: js/stacpanel.js (entry, wire, isOpen, checks), js/vraster.js (read), js/report.js, js/ai_judge.js. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const esc = (s) => PV.esc(s);
  const $ = (id) => document.getElementById(id);
  const BUDGET = 160e6, MARGIN = 3, PARALLEL = 4, STRIP = 256;
  const GEM = 'https://storage.googleapis.com/climate-and-sustainability/gem-15_v1.1.0/stac/gem-15/';
  const CHANGED = 'The elevation data differ from the ones the project was set up with (the provider changed the files). Ask the coordinator.';
  const fail = (m, c) => { const e = new Error(m); e.userMsg = m; e.code = c || ''; return e; };
  const stop = (signal) => { if (signal && signal.aborted) throw new DOMException('Stopped', 'AbortError'); };
  const cleanHref = (h) => String(h || '').split('?')[0];

  /* bands: what the image gets. layer: the layer of the files, or 'dsm - dtm' made from the two. role: suggested in the
     Bands step. tileMB: the average size of one tile on disk, for the estimate */
  const SOURCES = [
    { id: 'cop30', label: 'Copernicus DEM, 30 m', short: 'Copernicus DEM', title: 'Copernicus DEM GLO-30', version: '', provider: 'Microsoft Planetary Computer', collection: 'cop-dem-glo-30', px: 30, signing: 'planetary-computer',
      experimental: false, model: 'a surface model: trees and buildings are part of the height',
      line: 'Height of the surface, with trees and buildings.',
      bands: [{ name: 'DSM', layer: 'dsm', role: 'DEM' }], tile: 1024, tileMB: { dsm: 2.6 },
      licence: 'Copernicus DEM GLO-30, free and open', licence_url: 'https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM',
      credit: 'Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA',
      none: 'The Copernicus DEM has no heights here. It covers land; the open sea has none.', find: findCop },
    { id: 'gem15', label: 'GEM-15, 15 m, experimental', short: 'GEM-15', title: 'GEM-15: Near-Global Surface and Terrain Elevation Models (15m)', version: '1.1', provider: 'Google', collection: 'gem-15', px: 15, signing: null,
      experimental: true, model: 'a surface model (DSM) and a bare-earth terrain model (DTM)',
      line: 'Surface and bare ground, so also height above ground. It has gaps, and tall buildings and dense forest are less reliable.',
      bands: [{ name: 'DSM', layer: 'dsm', role: 'DEM' }, { name: 'DTM', layer: 'dtm', role: 'Other' }, { name: 'nDSM', layer: 'dsm - dtm', role: 'nDSM' }], tile: 512, tileMB: { dsm: 4.1, dtm: 0.9 },
      licence: 'CC BY 4.0', licence_url: 'https://creativecommons.org/licenses/by/4.0/', about: 'https://developers.google.com/earth-engine/datasets/catalog/projects_climate-and-sustainability_assets_gem-15_v1_1',
      credit: 'Elevation: GEM-15 v1.1 by Google, CC BY 4.0, fitted to the grid of the image',
      none: 'GEM-15 has no heights here. It leaves out water, snow, Russia, China, Mongolia, Greenland and Antarctica.', find: findGem }
  ];
  const source = (id) => SOURCES.find((s) => s.id === id) || null;

  /* ---------------- areas ---------------- */
  /* the outline of a box [x0, y0, x1, y1] of one system as a box in another, with points along the edges */
  function boxIn(from, to, b) {
    const tr = PV.crs.transformer(from, to), n = 16;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      for (const [x, y] of [[b[0] + (b[2] - b[0]) * t, b[1]], [b[0] + (b[2] - b[0]) * t, b[3]], [b[0], b[1] + (b[3] - b[1]) * t], [b[2], b[1] + (b[3] - b[1]) * t]]) {
        const [X, Y] = tr(x, y);
        if (!Number.isFinite(X) || !Number.isFinite(Y)) continue;
        if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
      }
    }
    return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
  }
  const lonlat = () => PV.crs.fromEpsg(4326);
  /* the grid the bands are fitted to: g = {crs, W, H, origin, res, px} of the image */
  const gridOf = (R) => ({ crs: R.crs, W: R.W, H: R.H, origin: R.origin.slice(), res: R.res.slice(), px: R.px });
  const gridBox = (g) => [g.origin[0], g.origin[1] + g.res[1] * g.H, g.origin[0] + g.res[0] * g.W, g.origin[1]];
  const metres = (g) => (g.crs && g.crs.units === 'degree' ? g.px * 111320 : g.px);

  /* ---------------- which files hold the heights of an area ---------------- */
  /* both give [{id, crs: 'EPSG:n', files: {layer: {href, index}}}] */
  async function findCop(area, o) {
    const s = PV.stac.source('dem'), r = await PV.stac.search(s, area, { signal: o.signal });
    return r.items.filter((it) => it.cover > 0 && it.f.assets && it.f.assets.data).sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((it) => ({ id: it.id, crs: 'EPSG:' + (PV.stac.epsgOf(it.f, 'data') || 4326), files: { dsm: { href: cleanHref(it.f.assets.data.href), index: 0 } } }));
  }
  const deg = (v) => (v < 0 ? 'm' + -v : String(v)), tens = (v) => Math.floor(v / 10) * 10;
  const signed = (v) => (v < 0 ? 'm' + -v : 'p' + v);
  const gemCell = (lon, lat) => ({ group: signed(tens(lat)) + '_' + signed(tens(lon)), name: 'w' + deg(lon) + 's' + deg(lat) });
  async function gemJson(path, signal) {                    // null: no such file in the catalogue
    if (navigator.onLine === false) throw fail('You are offline. Adding elevation needs the internet.', 'offline');
    let res;
    try { res = await fetch(GEM + path, { signal }); }
    catch (e) { if (e && e.name === 'AbortError') throw e; throw fail('The elevation catalogue did not answer. Try again in a minute.', 'network'); }
    if (res.status === 404 || res.status === 403) return null;   // a public bucket answers 403 for a missing file when it does not list its files
    if (!res.ok) throw fail('The elevation catalogue did not answer. Try again in a minute.', String(res.status));
    try { return await res.json(); } catch (e) { throw fail('The elevation catalogue sent an answer the page cannot read.', 'json'); }
  }
  async function findGem(area, o) {
    const cells = [], e = 1e-9, groups = new Map();
    for (let la = Math.floor(area[1]); la <= Math.floor(area[3] - e); la++) for (let lo = Math.floor(area[0]); lo <= Math.floor(area[2] - e); lo++) cells.push([lo, la]);
    const out = [];
    for (const [lo, la] of cells) {
      stop(o.signal);
      const c = gemCell(lo, la);
      let f = await gemJson(c.group + '/' + c.name + '/' + c.name + '.json', o.signal);
      if (!f) {                                             // not there: does the list of the 10 degree cell have the cell under another path?
        if (!groups.has(c.group)) groups.set(c.group, await gemJson(c.group + '/catalog.json', o.signal));
        const G = groups.get(c.group), l = G && (G.links || []).find((x) => x.rel === 'item' && x.title === c.name);
        if (l) f = await gemJson(c.group + '/' + String(l.href).replace(/^\.\//, ''), o.signal);
      }
      if (!f || !f.assets || !f.assets.dsm || !f.assets.dtm) continue;   // outside the coverage
      const file = (k) => { const a = f.assets[k], i = (a['raster:bands'] || []).findIndex((b) => b.name === k); return { href: cleanHref(a.href), index: i < 0 ? 0 : i }; };
      const code = PV.stac.epsgOf(f, 'dsm'); if (!code) continue;
      out.push({ id: f.id, crs: 'EPSG:' + code, files: { dsm: file('dsm'), dtm: file('dtm') } });
    }
    return out;
  }

  /* ---------------- the files ---------------- */
  const opened = new Map();          // href -> GeoTIFF of the plan and read that is running
  /* net: the file (js/raster.js, remote), which knows when the network gave no bytes */
  const unreadable = (net) => fail(navigator.onLine === false ? 'You are offline. Adding elevation needs the internet.' : net && net.silent ? PV.raster.NOTHING + ' for the elevation. Try again in a minute.' : 'The elevation could not be read. Try again in a minute.', 'band');
  /* the level of the file to read: the image, or its overview nearest to (never coarser than) the pixel of the grid */
  async function openFile(href, signing, wantPx, signal) {
    const key = href + '|' + (wantPx ? wantPx.m : 0);
    if (opened.has(key)) return opened.get(key);
    let url = signing ? await PV.stac.sign(href) : href, net = PV.raster.remote(url), st = await net.probe(signal);
    if ((st === 403 || st === 409) && signing) { url = await PV.stac.sign(href, url); net = PV.raster.remote(url); st = await net.probe(signal); }
    if (!st || st >= 400) throw unreadable(net);
    let tiff, img;
    try { tiff = await net.open(); img = await tiff.getImage(0); }
    catch (e) { if (e && e.name === 'AbortError') throw e; throw unreadable(net); }
    stop(signal);
    if (img.fileDirectory.Compression === 50000) throw fail('This elevation uses a compression the page cannot read yet (ZSTD).', 'zstd');
    const full = { img, origin: PV.raster.originOf(img), res: img.getResolution(), w: img.getWidth(), h: img.getHeight(), nodata: img.getGDALNoData(), factor: 1 };
    let o = full;
    const own = Math.abs(full.res[0]) * (wantPx && wantPx.deg ? 111320 : 1);
    if (wantPx && wantPx.m / own >= 2 - 1e-6) {
      try {
        for (let i = 1, n = await tiff.getImageCount(); i < n; i++) {
          const im = await tiff.getImage(i), f = full.w / im.getWidth(); if ((im.fileDirectory.NewSubfileType || 0) & 4) continue;
          if (f <= wantPx.m / own + 0.01 && f > o.factor) o = { img: im, origin: full.origin, res: [full.res[0] * f, full.res[1] * full.h / im.getHeight()], w: im.getWidth(), h: im.getHeight(), nodata: full.nodata, factor: f };
        }
      } catch (e) { if (e && e.name === 'AbortError') throw e; o = full; }   // the full size works as well
    }
    o.net = net;
    opened.set(key, o);
    return o;
  }
  async function pool(list, fn) {
    const out = new Array(list.length); let next = 0;
    const lane = async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); } };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length) }, lane));
    return out;
  }
  const wantOf = (g, crs) => ({ m: metres(g), deg: crs.units === 'degree' });

  /* ---------------- the plan: which windows of which files ---------------- */
  async function plan(R, id, o) {
    o = o || {}; opened.clear();
    const s = source(id), g = gridOf(R);
    const area = boxIn(g.crs, lonlat(), gridBox(g)); if (!area) throw fail('The image cannot be placed on the map.', 'crs');
    if (o.onProgress) o.onProgress('Looking for the elevation of your area', 0.05);
    const items = await s.find(area, o);
    stop(o.signal);
    if (!items.length) throw fail(s.none, 'none');
    const layers = Array.from(new Set(s.bands.flatMap((b) => b.layer.split(' - '))));
    let bytes = 0, done = 0;
    const list = await pool(items, async (it) => {
      const crs = PV.stac.crsFor(+it.crs.slice(5)); if (!crs) return null;
      const box = boxIn(g.crs, crs, gridBox(g)); if (!box) return null;
      const files = {};
      for (const l of layers) {
        const F = it.files[l], h = await openFile(F.href, s.signing, wantOf(g, crs), o.signal), rx = h.res[0], ry = h.res[1];
        const c0 = Math.max(0, Math.floor((box[0] - h.origin[0]) / rx) - MARGIN), c1 = Math.min(h.w, Math.ceil((box[2] - h.origin[0]) / rx) + MARGIN);
        const r0 = Math.max(0, Math.floor((box[3] - h.origin[1]) / ry) - MARGIN), r1 = Math.min(h.h, Math.ceil((box[1] - h.origin[1]) / ry) + MARGIN);
        if (c1 <= c0 || r1 <= r0) return null;              // the file does not reach the image
        bytes += (c1 - c0) * (r1 - r0) * 4;
        files[l] = { href: F.href, index: F.index, overview: Math.round(h.factor), origin: [h.origin[0], h.origin[1]], pixel: [rx, ry], window: [c0, r0, c1, r1] };
      }
      done++; if (o.onProgress) o.onProgress('Opening the elevation files', 0.05 + 0.2 * done / items.length);
      return { id: it.id, crs: it.crs, files };
    });
    stop(o.signal);
    const use = list.filter(Boolean);
    if (!use.length) throw fail(s.none, 'none');
    if (bytes > BUDGET) throw fail('The image is too large to add this elevation. Load a smaller area.', 'big');
    return { kind: 'elevation', id: s.id, title: s.title, version: s.version || undefined, collection: s.collection, provider: s.provider, experimental: s.experimental || undefined, model: s.model,
      height: 'metres above the EGM2008 geoid', native_pixel_m: s.px, signing: s.signing, resampling: 'bilinear',
      nodata: 'NaN: no height in the source, or every band of the image is NoData',
      bands: s.bands.map((b) => Object.assign({}, b)), items: use, licence: s.licence, licence_url: s.licence_url, about: s.about, credit: s.credit };
  }

  /* ---------------- the bands ---------------- */
  /* the block of plan() (or of a project file) -> {arrays: one Float32Array per band, sha: the checksum of the pixels as
     read}. g: the grid of the image (gridOf) */
  async function read(el, g, o) {
    o = o || {};
    const layers = Array.from(new Set(el.bands.flatMap((b) => b.layer.split(' - ')))), N = g.W * g.H, out = {}, parts = [];
    layers.forEach((l) => { out[l] = new Float32Array(N).fill(NaN); });
    let done = 0; const jobs = el.items.flatMap((it) => layers.map((l) => ({ it, l })));
    const got = await pool(jobs, async ({ it, l }) => {
      stop(o.signal);
      const crs = PV.stac.crsFor(+it.crs.slice(5)); if (!crs) throw fail('This elevation uses a coordinate system the page does not know (' + it.crs + ').', 'crs');
      const F = it.files[l], h = await openFile(F.href, el.signing, wantOf(g, crs), o.signal), win = F.window, tol = 1e-6 * Math.abs(F.pixel[0]);
      if (Math.abs(h.origin[0] - F.origin[0]) > tol || Math.abs(h.origin[1] - F.origin[1]) > tol || Math.abs(h.res[0] - F.pixel[0]) > tol || win[2] > h.w || win[3] > h.h) throw fail(CHANGED, 'changed');
      let d;
      try { d = await h.img.readRasters({ window: win, samples: [F.index || 0], interleave: false, signal: o.signal }); }
      catch (e) {
        if ((e && e.name === 'AbortError') || (o.signal && o.signal.aborted)) throw new DOMException('Stopped', 'AbortError');
        if (e instanceof RangeError) throw fail('Not enough memory for the elevation. Load a smaller area.', 'memory');
        throw unreadable(h.net);
      }
      done++; if (o.onProgress) o.onProgress('Reading the elevation', 0.25 + 0.55 * done / jobs.length);
      return { crs, l, data: d[0], w: win[2] - win[0], h: win[3] - win[1], c0: win[0], r0: win[1], ox: F.origin[0], oy: F.origin[1], rx: F.pixel[0], ry: F.pixel[1], nd: h.nodata };
    });
    opened.clear();
    for (const b of got) parts.push(b.w + 'x' + b.h + ':' + (await PV.sha256(new Uint8Array(b.data.buffer, b.data.byteOffset, b.data.byteLength))));
    const sha = await PV.sha256(new TextEncoder().encode('pv-elevation-1|' + parts.join(',')));
    if (el.pixels_sha256 && el.pixels_sha256 !== sha) throw fail(CHANGED, 'changed');
    /* onto the grid, file after file: a pixel takes the first file that has a height there. The kernels and the mesh of
       coordinates are those of js/composite.js, asked for strips of rows */
    const stub = { name: '', nb: 1, names: [''], dtype: 'Float32', isFloat: true, isFile: false, size: 0, nodata: null, nodataText: '', fill: NaN, tiled: true, tileW: 256, tileH: 256, compression: '', rotated: false, blob: null,
      W: g.W, H: g.H, origin: g.origin, res: g.res, px: g.px, py: Math.abs(g.res[1]), bbox: gridBox(g), fingerprint: '', ovr: [], img: { getWidth: () => g.W, getHeight: () => g.H } };
    const cols = Float64Array.from({ length: g.W }, (_, i) => i);
    let k = 0;
    for (const b of got) {
      const C = PV.composite.make(stub, g.crs, { collection: el.collection, crs: 'EPSG:' + b.crs.code, platform: el.title, bands: [{ name: b.l, native_pixel: Math.abs(b.rx) }] }, 'bilinear', { bands: [Object.assign({ name: b.l }, b)], sha: '' });
      const t = out[b.l];
      for (let y = 0; y < g.H; y += STRIP) {
        stop(o.signal);
        const n = Math.min(STRIP, g.H - y), a = C._satAt(1, 1, cols, Float64Array.from({ length: n }, (_, i) => y + i))[0], at = y * g.W;
        for (let i = 0; i < a.length; i++) if (a[i] === a[i] && t[at + i] !== t[at + i]) t[at + i] = a[i];
        await new Promise((r) => setTimeout(r, 0));         // the page stays alive
      }
      k++; if (o.onProgress) o.onProgress('Fitting the elevation to your image', 0.8 + 0.12 * k / got.length);
    }
    const arrays = el.bands.map((b) => {
      const [p, m] = b.layer.split(' - '); if (!m) return Float32Array.from(out[p]);
      const a = out[p], c = out[m], r = new Float32Array(N); for (let i = 0; i < N; i++) r[i] = a[i] - c[i]; return r;   // NaN where either is missing
    });
    return { arrays, sha };
  }

  /* ---------------- step 1: the line "add elevation" and its panel ---------------- */
  const U = { open: false, src: 'cop30', busy: false, prog: null, abort: null, msg: '', forR: null };
  let CTX = null;
  const ofImage = (R) => (R && R.source && R.source.elevation) || null;
  /* a satellite image of Find imagery held in this tab, open for its coordinator (elevation alone needs none); a saved
     project opened again is offered it once its files are back */
  const canAdd = (S) => !!(S && S.role === 'coord' && S.R && S.R.virtual && !S.R.composite && S.R.source && S.R.source.kind === 'stac' && !/dem/.test(String(S.R.source.collection)) && S.R.crs && !(S.resume && !S.resume.ready));
  /* what is about to be downloaded, from the tiles the window touches on average */
  function estimate(R, id) {
    const s = source(id), g = gridOf(R), px = Math.max(s.px, metres(g) / s.px >= 2 - 1e-6 ? s.px * Math.pow(2, Math.floor(Math.log2(metres(g) / s.px + 0.01))) : s.px);
    const w = g.W * metres(g) / px / s.tile, h = g.H * metres(g) / px / s.tile;
    return Object.keys(s.tileMB).reduce((a, l) => a + (w + 1) * (h + 1) * s.tileMB[l], 0);
  }
  const mbText = (mb) => (mb < 1 ? 'less than 1' : String(Math.round(mb < 10 ? mb : Math.round(mb / 5) * 5))) + ' MB';
  function entry(S) {
    if (!canAdd(S)) { U.open = U.open && U.busy; return ''; }
    const el = ofImage(S.R), s = el && source(el.id);
    if (!U.open) return '<div class="or stac-or"><span class="muted">' + (el ? 'elevation: ' + esc((s && s.short) || el.title) : 'or') + '</span><button type="button" class="lnk" id="elvOpen" aria-expanded="false">' + (el ? 'change' : 'add elevation to this image') + '</button></div>';
    return '<section class="stac" id="elvPanel" aria-label="Add elevation"><div class="stac-h"><div><b>Add elevation</b><div class="muted">Free elevation data as new bands on the grid of your image, in metres above sea level.</div></div><button type="button" class="btn sm" id="elvClose"' + (U.busy ? ' disabled' : '') + '>Close</button></div>' +
      SOURCES.map((x) => '<label class="tog elv"><input type="radio" name="elvSrc" value="' + x.id + '"' + (U.src === x.id ? ' checked' : '') + (U.busy ? ' disabled' : '') + '><span><b>' + esc(x.label) + '</b><span class="muted">' + esc(x.line) + '</span></span></label>').join('') +
      '<div class="muted" id="elvEst">' + esc(estText(S.R)) + '</div>' + (U.msg ? '<div class="note fail" id="elvMsg" role="status">' + esc(U.msg) + '</div>' : '') +
      (U.busy ? '<div class="stac-prog"><div class="stac-prog-t"><span id="elvPmsg">' + esc(U.prog ? U.prog.msg : 'Starting…') + '</span><button class="btn sm" id="elvCancel">Cancel</button></div><div class="prog"><i id="elvPbar" style="width:' + Math.round(100 * (U.prog ? U.prog.f : 0)) + '%"></i></div></div>'
        : '<div class="foot"><button class="btn pri" id="elvGo">' + (el ? 'Use this elevation' : 'Add elevation') + '</button>' + (el ? '<button class="btn" id="elvOff">Remove elevation</button>' : '') + '</div>') + '</section>';
  }
  const estText = (R) => { const s = source(U.src); return 'About ' + mbText(estimate(R, U.src)) + ' to download, from ' + s.provider + (s.id === 'gem15' ? ' (' + s.licence + ')' : '') + '. Only the area of your image is asked for.'; };
  async function run(work, done) {
    const S = CTX.S, ac = new AbortController();
    Object.assign(U, { busy: true, msg: '', prog: { msg: 'Starting…', f: 0 }, abort: ac }); CTX.rerender();
    const prog = (m, f) => { U.prog = { msg: m, f }; const t = $('elvPmsg'), b = $('elvPbar'); if (t) t.textContent = m; if (b) b.style.width = Math.round(100 * f) + '%'; };
    const R0 = S.R;
    try {
      const R = await work(R0, { signal: ac.signal, onProgress: prog });
      stop(ac.signal);
      if (S.R !== R0) throw new DOMException('Stopped', 'AbortError');   // another raster was opened meanwhile
      Object.assign(U, { busy: false, abort: null, open: false, prog: null });
      const out = (await openKeep(CTX, R, R0)) || [], names = out.map((k) => PV.views.byKey(k).name.replace(/ \(.*/, '')).join(', ');
      PV.toast(done + (names ? ' It takes the place of ' + names + ' among the views.' : ''), names ? 8000 : 5000);
    } catch (e) {
      opened.clear();
      const stopped = e && e.name === 'AbortError';
      Object.assign(U, { busy: false, abort: null, prog: null, msg: stopped ? 'Stopped. Nothing was changed.' : (e && e.userMsg) || (e instanceof RangeError ? 'Not enough memory for the elevation. Load a smaller area.' : 'The elevation could not be added: ' + ((e && e.message) || e)) });
      if (!stopped && !(e && e.userMsg)) console.error(e);
      CTX.rerender();
    }
  }
  const add = () => run(async (R0, o) => PV.vraster.withElevation(R0, await plan(R0, U.src, o), o), 'Elevation added. Save the project file so other interpreters load the same image.');
  const remove = () => run((R0, o) => PV.vraster.withElevation(R0, null, o), 'Elevation removed.');
  /* the image goes on with its roles and views; the elevation bands bring their own, and the elevation views are ticked
     where there is room */
  async function openKeep(ctx, R, R0) {
    const S = ctx.S, n = R.source.bands.length, roles = S.roles.slice(0, n), views = S.views.slice(), hadEl = !!ofImage(R0);
    if (S.resume && S.resume.ready && S.resume.own) S.resume = null;   // his own project file, opened to be changed: from here on a setup like any other
    S.rolesLater = true; try { await ctx.open(R); } finally { S.rolesLater = false; }   // js/app.js fitViews
    if (S.R !== R) return;
    const used = new Set(roles.filter((r) => r !== 'Other' && r !== 'Ignore')), el = ofImage(R);
    S.roles = roles.concat((el ? el.bands : []).map((b) => { if (b.role === 'Other' || used.has(b.role)) return 'Other'; used.add(b.role); return b.role; }));
    const av = PV.views.available(S.roles).map((v) => v.k);
    if (!S.viewsTouched) S.views = PV.views.defaults(S.roles);
    else {
      const v = views.filter((k) => av.includes(k)), max = PV.columns ? PV.columns.maxViews(S) : PV.views.MAX;
      if (!hadEl) for (const k of ['ndsm', 'dem']) if (av.includes(k) && !v.includes(k) && v.length < max) v.push(k);
      S.views = PV.views.VIEWS.map((x) => x.k).filter((k) => v.includes(k));
    }
    ctx.rerender();
    return views.filter((k) => av.includes(k) && !S.views.includes(k));   // left out to make room
  }
  function wire(ctx) {
    CTX = ctx;
    if (U.forR !== ctx.S.R && !U.busy) { U.forR = ctx.S.R; U.msg = ''; }
    const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
    on('elvOpen', () => { const el = ofImage(ctx.S.R); U.open = true; U.msg = ''; if (el) U.src = el.id; ctx.rerender(); const p = $('elvPanel'); if (p) p.scrollIntoView({ block: 'nearest' }); });
    on('elvClose', () => { if (!U.busy) { U.open = false; ctx.rerender(); } });
    on('elvGo', () => { const el = ofImage(ctx.S.R); if (el && el.id === U.src) { U.open = false; ctx.rerender(); return; } add(); });
    on('elvOff', remove);
    on('elvCancel', () => { if (U.abort) U.abort.abort(); });
    document.querySelectorAll('input[name="elvSrc"]').forEach((r) => (r.onchange = () => { U.src = r.value; U.msg = ''; const e = $('elvEst'), m = $('elvMsg'); if (e) e.textContent = estText(ctx.S.R); if (m) m.remove(); }));
  }

  /* ---------------- checks ledger, project card, report ---------------- */
  function checks(S) {
    const el = ofImage(S.R); if (!el) return [];
    const s = source(el.id) || {}, sh = el.with_height;
    return [{ st: sh != null && sh < 0.9 ? 'warn' : 'pass', t: 'Elevation from ' + (s.short || el.title),
      d: (el.id === 'gem15' ? 'Experimental, 15 m: surface (DSM), bare ground (DTM) and their difference, the height above ground (nDSM).' : 'A surface model, 30 m: trees and buildings are part of the height.') +
        (sh != null && sh < 0.995 ? ' ' + (sh < 0.01 ? 'Less than 1' : Math.floor(100 * sh)) + ' % of the image has a height.' : '') }];
  }
  const short = (el) => (el ? (source(el.id) || {}).short || el.title : '');
  /* for the report: one line */
  const text = (el) => (el ? el.title + (el.version ? ', version ' + el.version : '') + (el.experimental ? ' (experimental)' : '') + ', ' + el.model + ', ' + el.native_pixel_m + ' m, by ' + el.resampling + ' onto the grid of the image; bands ' + el.bands.map((b) => b.name).join(', ') + '; ' + el.licence : '');
  /* one more line for the info button of an elevation view: which model it shows */
  function helpLine(R, k) {
    const el = ofImage(R); if (!el) return '';
    if (k === 'dem') return 'Here: ' + short(el) + ', ' + (el.id === 'gem15' ? 'the surface (DSM), 15 m, experimental. A grey checker is a gap without a height, often water. For the bare ground give the band DTM the role DEM in step 2.' : 'a surface model, 30 m: trees and buildings are part of the height.');
    if (k === 'ndsm') return 'Here: DSM minus DTM of ' + short(el) + ', 15 m, experimental. A grey checker is a gap without a height, often water. Buildings above about 50 m and dense forest are less reliable.';
    return '';
  }

  PV.elevation = { SOURCES, source, plan, read, gridOf, entry, wire, checks, canAdd, isOpen: () => U.open, short, text, helpLine, CHANGED, estimate, _U: U, _gemCell: gemCell, _find: { cop30: findCop, gem15: findGem }, _opened: opened };
})();
