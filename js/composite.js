/* Point Verification: bands of a satellite image added to the user's own image, on the grid of that image. AGPL-3.0-or-later
   Nothing is made whole: the result is a raster with the interface of PV.raster.open() whose reads for a window take
   the user's bands from their GeoTIFF as before and compute the satellite bands for the same pixels on the fly, from
   the satellite pixels read once into memory at their own (native) resolution. A drone image of 4.6 GB stays a file.
     grid        the user's image: every pixel centre is taken into the system of the satellite image (proj4; on a
                 sparse mesh with an error check when the two systems differ) and resampled there
     nearest     the satellite pixel the centre falls in
     bilinear    2 x 2 around the centre, weights at pixel centres
     cubic       4 x 4 cubic convolution (Keys, a = -0.5), as GDAL "cubic"
     NoData      as the warp kernel of GDAL: NoData where the centre falls outside the satellite pixels read or on a
                 satellite NoData pixel; bilinear uses only valid neighbours (weights renormalised); cubic falls back to
                 bilinear when one of its 16 pixels is NoData or outside. Where every band of the user's image is
                 NoData the satellite bands are NoData too, so the points on valid pixels stay the same.
   A grid at least twice as coarse as the satellite (2 source pixels or more per pixel) uses the scaled kernel of GDAL
   instead (GWKResample; GDAL 3.12 switches there, checked with tests/composite_gdal_check.py).
   The project file keeps raster.composite: the user's file (fingerprint), the satellite source and windows, the
   method, the grid, the band list and a checksum of the satellite pixels as read (not of the resampled values).
   Hooks: js/stacpanel.js (Find imagery: "Add these bands to my image", the card of a project, the checks), js/app.js
   (project file, the line under the file name), js/raster.js (coarse preview), js/ai_judge.js, js/report.js. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const esc = (s) => PV.esc(s);
  const $ = (id) => document.getElementById(id);
  const BUDGET = 160e6, MARGIN = 3, PARALLEL = 4, MESH = 16, MESH_TOL = 1e-4, CACHE_MAX = 24;
  const METHODS = ['nearest', 'bilinear', 'cubic'];
  const CHANGED = 'The satellite bands differ from the ones the project was set up with (the provider changed the files). Ask the coordinator.';
  const fail = (m, c) => { const e = new Error(m); e.userMsg = m; e.code = c || ''; return e; };
  const stop = (signal) => { if (signal && signal.aborted) throw new DOMException('Stopped', 'AbortError'); };
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const fmtDate = (d) => { const t = new Date(String(d).slice(0, 10) + 'T00:00:00Z'); return isNaN(t) ? String(d) : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  /* a pixel size as people say it: 4.5 cm, 10 m, 0.5″ */
  const pxText = (p, crs) => (crs && crs.units === 'degree' ? +(p * 3600).toPrecision(3) + '″' : p < 1 ? +(p * 100).toPrecision(2) + ' cm' : +p.toPrecision(4) + ' m');
  const metres = (p, crs) => (crs && crs.units === 'degree' ? p * 111320 : p);
  const bandLabel = (n) => String(n).replace(/^RedEdge(\d)$/, 'Red edge $1').replace(/^SWIR(\d)$/, 'SWIR $1');
  function prefixOf(collection) {
    const c = String(collection || '');
    return /^sentinel-2/.test(c) ? 'S2' : /landsat|hls/.test(c) ? 'LS' : /naip/.test(c) ? 'NAIP' : /dem/.test(c) ? 'DEM' : /sentinel-1/.test(c) ? 'S1' : 'Sat';
  }
  async function pool(list, fn) {
    const out = new Array(list.length); let next = 0;
    const lane = async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); } };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length) }, lane));
    return out;
  }

  /* ---------------- resampling kernels (GDAL gdalwarpkernel.cpp) ----------------
     u, v: continuous pixel coordinates in the window read, 0 at the corner of its first pixel (GDAL dfSrcX).
     xs, ys: target pixels per source pixel (GDAL dfXScale, dfYScale). Returns the value, or NaN for NoData. */
  const kBil = (x) => { const a = Math.abs(x); return a <= 1 ? 1 - a : 0; };
  const kCub = (x) => { const a = Math.abs(x), x2 = x * x; return a <= 1 ? x2 * (1.5 * a - 2.5) + 1 : a <= 2 ? x2 * (-0.5 * a + 2.5) - 4 * a + 2 : 0; };
  function cubicWeights(x, w) {              // GWKCubicComputeWeights: Keys, a = -0.5
    const halfX = 0.5 * x, threeX = 3 * x, halfX2 = halfX * x;
    w[0] = halfX * (-1 + x * (2 - x)); w[1] = 1 + halfX2 * (-5 + threeX); w[2] = halfX * (1 + x * (4 - threeX)); w[3] = halfX2 * (-1 + x);
  }
  function sampler(b, method, xs, ys) {
    const a = b.data, w = b.w, h = b.h;
    const nd = b.nd == null ? null : a instanceof Float32Array ? Math.fround(b.nd) : b.nd;
    const bad = nd == null ? (v) => v !== v : (v) => v !== v || v === nd;
    function bil4(u, v) {
      const c = Math.floor(u - 0.5), r = Math.floor(v - 0.5), fx = u - 0.5 - c, fy = v - 0.5 - r;
      let s = 0, ws = 0;
      const add = (cc, rr, wt) => { if (cc >= 0 && rr >= 0 && cc < w && rr < h) { const x = a[rr * w + cc]; if (!bad(x)) { s += x * wt; ws += wt; } } };
      add(c, r, (1 - fx) * (1 - fy)); add(c + 1, r, fx * (1 - fy)); add(c, r + 1, (1 - fx) * fy); add(c + 1, r + 1, fx * fy);
      if (ws < 1e-6) return NaN;
      return s / ws;
    }
    const wx = new Float64Array(4), wy = new Float64Array(4), rowv = new Float64Array(4);
    function cub4(u, v) {
      const c = Math.floor(u - 0.5), r = Math.floor(v - 0.5);
      if (c - 1 < 0 || c + 2 >= w || r - 1 < 0 || r + 2 >= h) return bil4(u, v);     // at the edge of the window: bilinear
      cubicWeights(u - 0.5 - c, wx); cubicWeights(v - 0.5 - r, wy);
      for (let j = 0; j < 4; j++) {
        const o = (r - 1 + j) * w + c - 1, p0 = a[o], p1 = a[o + 1], p2 = a[o + 2], p3 = a[o + 3];
        if (bad(p0) || bad(p1) || bad(p2) || bad(p3)) return bil4(u, v);                // a NoData pixel in the kernel: bilinear
        rowv[j] = wx[0] * p0 + wx[1] * p1 + wx[2] * p2 + wx[3] * p3;
      }
      return wy[0] * rowv[0] + wy[1] * rowv[1] + wy[2] * rowv[2] + wy[3] * rowv[3];
    }
    /* GWKResample: a kernel widened by the scale when the target is coarser, weights renormalised over valid pixels */
    function general(u, v, K, rad) {
      const c = Math.floor(u - 0.5), r = Math.floor(v - 0.5), dX = u - 0.5 - c, dY = v - 0.5 - r;
      const nXR = xs < 1 ? Math.ceil(rad / xs) : rad, nYR = ys < 1 ? Math.ceil(rad / ys) : rad;
      let j = ((rad + 1) % 2) - nYR, jMax = nYR, iMin = ((rad + 1) % 2) - nXR, iMax = nXR;
      if (r + j < 0) j = -r; if (r + jMax >= h) jMax = h - r - 1;
      if (c + iMin < 0) iMin = -c; if (c + iMax >= w) iMax = w - c - 1;
      let s = 0, ws = 0;
      for (; j <= jMax; j++) {
        const wyv = K(ys < 1 ? (j - dY) * ys : j - dY), o = (r + j) * w + c;
        let rs = 0, rw = 0;
        for (let i = iMin; i <= iMax; i++) { const x = a[o + i]; if (bad(x)) continue; const wxv = K(xs < 1 ? (i - dX) * xs : i - dX); rs += x * wxv; rw += wxv; }
        s += rs * wyv; ws += rw * wyv;
      }
      if (ws < 1e-6) return NaN;
      return s / ws;
    }
    const four = xs > 0.5 && ys > 0.5;                         // as GDAL 3.12: the 4 x 4 (2 x 2) formula unless a target pixel spans 2 source pixels or more
    const kernel = method === 'nearest' ? null : method === 'cubic' ? (four ? cub4 : (u, v) => general(u, v, kCub, 2)) : (four ? bil4 : (u, v) => general(u, v, kBil, 1));
    return (u, v) => {
      if (!(u >= 0 && v >= 0)) return NaN;                     // outside the pixels read (also NaN coordinates)
      const c = Math.floor(u + 1e-10), r = Math.floor(v + 1e-10);
      if (c >= w || r >= h) return NaN;
      const x0 = a[r * w + c];
      if (bad(x0)) return NaN;                                  // the centre on a NoData pixel: NoData, as GDAL
      return kernel ? kernel(u, v) : x0;
    };
  }

  /* ---------------- opening the satellite files ---------------- */
  const opened = new Map();          // href -> header, for one add (plan, then read)
  /* why a band could not be read; net: its file (js/raster.js, remote), which knows when the network gave no bytes */
  const unread = (name, net) => (net && net.silent ? fail(PV.raster.NOTHING + ' for band ' + bandLabel(name) + '. Try again.', 'empty') : fail('Band ' + bandLabel(name) + ' could not be read. Try again.', 'band'));
  async function openFile(href, name, signing, signal) {
    if (opened.has(href)) return opened.get(href);
    let url = signing ? await PV.stac.sign(href) : href;
    let net = PV.raster.remote(url), st = await net.probe(signal);
    if ((st === 403 || st === 409) && signing) { url = await PV.stac.sign(href, url); net = PV.raster.remote(url); st = await net.probe(signal); }
    if (st === 403 || st === 409 || st === 401) throw fail('This image cannot be read right now (access refused). Pick another image.', 'access');
    if (navigator.onLine === false) throw fail('You are offline. Finding imagery needs the internet.', 'offline');
    if (!st || st >= 400) throw unread(name, net);
    let img;
    try { img = await (await net.open()).getImage(0); }
    catch (e) { if (e && e.name === 'AbortError') throw e; throw unread(name, net); }
    stop(signal);
    if (img.fileDirectory.Compression === 50000) throw fail('This image uses a compression the page cannot read yet (ZSTD). Pick another image.', 'zstd');
    const o = { img, net, origin: PV.raster.originOf(img), res: img.getResolution(), w: img.getWidth(), h: img.getHeight(), nodata: img.getGDALNoData() };   // a PixelIsPoint file placed as GDAL places it
    opened.set(href, o);
    return o;
  }
  const cleanHref = (h) => String(h || '').split('?')[0];

  /* ---------------- areas ---------------- */
  /* bounding box, in system `to`, of a densified outline of the box [x0, y0, x1, y1] given in system `from` */
  function boxIn(from, to, b, n) {
    const tr = PV.crs.transformer(from, to); n = n || 16;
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
  const meet = (a, b) => (a && b && Math.min(a[2], b[2]) > Math.max(a[0], b[0]) && Math.min(a[3], b[3]) > Math.max(a[1], b[1]) ? [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])] : null);
  const ll = () => PV.crs.fromEpsg(4326);
  const baseOf = (R) => (R && R.composite ? R.base : R);
  const crsOk = (c) => !!(c && c.def && !c.missingDef);
  /* the footprint of the open image in longitude and latitude ("Around my image" of Find imagery) */
  function imageBox(S) {
    const R = baseOf(S.R);
    if (!R) return null;
    if (!crsOk(S.rasterCrs)) return { why: 'Set the coordinate system of your image in step 1 first.' };
    try { const b = boxIn(S.rasterCrs, ll(), R.bbox, 24); return b ? { box: b } : { why: 'Your image cannot be placed on the map with its coordinate system.' }; }
    catch (e) { return { why: 'Your image cannot be placed on the map with its coordinate system.' }; }
  }
  /* bands can be added to an image from a file or a URL (or to the image of a composite), not rotated, with a known system */
  const canAdd = (S) => !!(S && S.role === 'coord' && S.R && (!S.R.virtual || S.R.composite) && !S.R.rotated && crsOk(S.rasterCrs));

  /* ---------------- the plan: which window of which satellite files ---------------- */
  function defaultMethod(base, crs, satPx) { return satPx / metres(base.px, crs) >= 2 ? 'bilinear' : 'nearest'; }
  /* src, it: the source and the scene of js/stac.js; sel: the chosen band entries; area: the search area (lon, lat);
     base: the user's raster; crs: its system. Opens the header of every band to take the grid from the file itself. */
  async function plan(src, it, sel, area, base, crs, o) {
    o = o || {};
    opened.clear();
    const f = it.f, code = PV.stac.epsgOf(f, sel[0].asset), scrs = code ? PV.stac.crsFor(code) : null;
    if (!scrs) throw fail('This image uses a coordinate system the page does not know' + (code ? ' (EPSG:' + code + ')' : '') + '. Pick another image.', 'crs');
    let done = 0;
    const heads = await pool(sel, async (b) => {
      const hd = await openFile(cleanHref(f.assets[b.asset].href), b.name, src.signing, o.signal);
      done++; if (o.onProgress) o.onProgress('Opening band ' + done + ' of ' + sel.length, done / sel.length * 0.3);
      return hd;
    });
    stop(o.signal);
    const region = meet(boxIn(crs, scrs, base.bbox), boxIn(ll(), scrs, area));
    if (!region) throw fail('Your area does not overlap your image. Choose Around my image.', 'outside');
    /* scale, offset and NoData of each band with their source, as for an image on its own (js/stac.js) */
    const vals = await PV.stac.bandValues(src, f, sel, { signal: o.signal });
    stop(o.signal);
    let bytes = 0;
    const bands = sel.map((b, i) => {
      const hd = heads[i], v = vals.bands[i], rx = hd.res[0], ry = hd.res[1];
      const c0 = Math.max(0, Math.floor((region[0] - hd.origin[0]) / rx) - MARGIN), c1 = Math.min(hd.w, Math.ceil((region[2] - hd.origin[0]) / rx) + MARGIN);
      const r0 = Math.max(0, Math.floor((region[3] - hd.origin[1]) / ry) - MARGIN), r1 = Math.min(hd.h, Math.ceil((region[1] - hd.origin[1]) / ry) + MARGIN);
      bytes += Math.max(0, c1 - c0) * Math.max(0, r1 - r0) * ((hd.img.fileDirectory.BitsPerSample || [16])[0] / 8);
      const sb = Object.assign({ name: b.name, asset: b.asset, href: cleanHref(f.assets[b.asset].href), index: b.index || 0, native_pixel: +Math.abs(rx).toPrecision(12),
        nodata: v.nodata != null ? v.nodata : hd.nodata != null ? hd.nodata : null, scale: v.scale != null ? v.scale : null, offset: v.offset != null ? v.offset : null,
        file_origin: [hd.origin[0], hd.origin[1]], file_pixel: [rx, ry], window: [c0, r0, c1, r1] }, v.source ? { scale_source: v.source } : {});
      if (PV.vraster.headerScale) PV.vraster.headerScale(sb, hd);
      return sb;
    });
    if (bands.some((b) => b.window[2] <= b.window[0] || b.window[3] <= b.window[1])) throw fail('This image does not cover your image. Pick another image.', 'outside');
    if (bytes > BUDGET) {
      const dens = bands.reduce((s, b, i) => s + ((heads[i].img.fileDirectory.BitsPerSample || [16])[0] / 8) / (b.native_pixel * b.native_pixel), 0);
      const side = Math.sqrt(BUDGET / dens) / 1000 * (scrs.units === 'degree' ? 111.32 : 1), over = meet(boxIn(crs, ll(), base.bbox), area);
      throw fail('Your area over your image is ' + (over ? PV.stac.sizeText(over) : 'large') + '. With ' + plural(sel.length, 'band') + ' the page can hold about ' + PV.stac.kmText(side) + ' × ' + PV.stac.kmText(side) + ' km of satellite pixels. Choose fewer bands, or draw a smaller area over your image.', 'big');
    }
    /* the water mask of the scene (js/water.js): its window like that of a band; a file that does not open is left out */
    let wm = PV.water && PV.water.entry(src, f, sel.map((b) => b.name), true);
    if (wm && wm.href) {
      const lim = PV.stac.limited(o.signal, 30000);
      try {
        const hd = await Promise.race([openFile(wm.href, 'water mask', src.signing, lim.signal), new Promise((_, no) => lim.signal.addEventListener('abort', () => no(new Error('no answer')), { once: true }))]), rx = hd.res[0], ry = hd.res[1];
        Object.assign(wm, { native_pixel: +Math.abs(rx).toPrecision(12), file_origin: [hd.origin[0], hd.origin[1]], file_pixel: [rx, ry],
          window: [Math.max(0, Math.floor((region[0] - hd.origin[0]) / rx) - MARGIN), Math.max(0, Math.floor((region[3] - hd.origin[1]) / ry) - MARGIN), Math.min(hd.w, Math.ceil((region[2] - hd.origin[0]) / rx) + MARGIN), Math.min(hd.h, Math.ceil((region[1] - hd.origin[1]) / ry) + MARGIN)] });
      } catch (e) { stop(o.signal); wm = PV.water.gone(wm); }
      finally { lim.done(); }
    }
    const p0 = f.properties || {};
    return Object.assign({ kind: 'stac', api: src.api, provider: src.provider, collection: src.collection, title: src.title, item: f.id,
      datetime: it.datetime || null, platform: it.platform || src.short, cloud_cover: it.cloud, signing: src.signing,
      area_lonlat: area.map((v) => +v.toFixed(6)), crs: 'EPSG:' + code, bands, licence: src.licence, credit: src.credit((it.datetime || p0.datetime || '').slice(0, 4)),
      values: vals.info }, wm ? { water_mask: wm } : {}, vals.info.processing_baseline ? { processing_baseline: vals.info.processing_baseline } : {});
  }

  /* ---------------- reading the satellite pixels once ---------------- */
  async function readSat(sat, o) {
    o = o || {};
    let done = 0;
    const out = await pool(sat.bands, async (b) => {
      stop(o.signal);
      const hd = await openFile(b.href, b.name, sat.signing, o.signal);
      const rx = hd.res[0], ry = hd.res[1], tol = 1e-6 * Math.abs(rx), win = b.window;
      if (b.file_origin && (Math.abs(hd.origin[0] - b.file_origin[0]) > tol || Math.abs(hd.origin[1] - b.file_origin[1]) > tol || Math.abs(rx - b.file_pixel[0]) > tol || Math.abs(ry - b.file_pixel[1]) > tol || win[2] > hd.w || win[3] > hd.h)) throw fail(CHANGED, 'changed');
      let d;
      try { d = await hd.img.readRasters({ window: win, samples: [b.index || 0], interleave: false, signal: o.signal }); }
      catch (e) {
        if ((e && e.name === 'AbortError') || (o.signal && o.signal.aborted)) throw new DOMException('Stopped', 'AbortError');
        if (e instanceof RangeError) throw fail('Not enough memory for this area. Choose fewer bands, or draw a smaller area over your image.', 'memory');
        throw navigator.onLine === false ? fail('You are offline. Finding imagery needs the internet.', 'band') : unread(b.name, hd.net);
      }
      done++; if (o.onProgress) o.onProgress('Reading band ' + done + ' of ' + sat.bands.length, 0.3 + 0.6 * done / sat.bands.length);
      return { name: b.name, data: d[0], w: win[2] - win[0], h: win[3] - win[1], c0: win[0], r0: win[1], ox: hd.origin[0], oy: hd.origin[1], rx, ry, nd: b.nodata != null ? b.nodata : hd.nodata };
    });
    if (o.onProgress) o.onProgress('Checking the pixels', 0.95);
    /* the water mask at its own pixels: null where it cannot be read, or where the provider moved the file */
    const water = sat.water_mask && PV.water ? await PV.water.fetchMask(sat.water_mask, async (signal) => {
      const e = sat.water_mask, win = e.window, hd = await openFile(e.href, 'water mask', sat.signing, signal), tol = 1e-6 * Math.abs(hd.res[0]);
      if (Math.abs(hd.origin[0] - e.file_origin[0]) > tol || Math.abs(hd.origin[1] - e.file_origin[1]) > tol || Math.abs(hd.res[0] - e.file_pixel[0]) > tol) return null;
      const d = await hd.img.readRasters({ window: win, samples: [0], interleave: false, signal });
      return { data: PV.water.bitsOf(d[0], e), w: win[2] - win[0], h: win[3] - win[1], c0: win[0], r0: win[1], ox: hd.origin[0], oy: hd.origin[1], rx: hd.res[0], ry: hd.res[1], nd: null };
    }, o.signal) : null;
    const parts = [];
    for (const s of out) parts.push(s.w + 'x' + s.h + ':' + (await PV.sha256(new Uint8Array(s.data.buffer, s.data.byteOffset, s.data.byteLength))));
    return { bands: out, water, sha: await PV.sha256(new TextEncoder().encode('pv-satellite-1|' + parts.join(','))) };
  }

  /* ---------------- the composite raster ---------------- */
  /* base: the user's raster; crs: its system; sat: the satellite block of the project; px: the pixels read (readSat) */
  function make(base, crs, sat, method, px, extra) {
    const scrs = PV.stac.crsFor(+String(sat.crs).replace(/^EPSG:/i, ''), 'from the catalogue');
    if (!scrs) throw fail('This image uses a coordinate system the page does not know (' + sat.crs + ').', 'crs');
    const nbB = base.nb, SB = px.bands, nS = SB.length, same = PV.crs.same(crs, scrs);
    const tr = same ? null : PV.crs.transformer(crs, scrs);
    const pre = prefixOf(sat.collection), short = (PV.stac.sourceOf(sat) || {}).short || sat.platform || 'Satellite';
    const dtype = base.dtype === 'Float32' ? 'Float32' : base.dtype + '+Float32';
    const isNDb = (v) => PV.raster.isND(base, v);
    const minPx = Math.min.apply(null, SB.map((b) => Math.min(Math.abs(b.rx), Math.abs(b.ry))));

    /* target pixels per source pixel at a level (fx, fy: full-resolution pixels per pixel of the level) */
    const scaleCache = new Map();
    function scales(fx, fy) {
      const k = fx + '|' + fy;
      if (scaleCache.has(k)) return scaleCache.get(k);
      const dx = base.res[0] * fx, dy = base.res[1] * fy;
      let s;
      if (same) s = SB.map((b) => [Math.abs(b.rx) / Math.abs(dx), Math.abs(b.ry) / Math.abs(dy)]);
      else {
        const cx = (base.bbox[0] + base.bbox[2]) / 2, cy = (base.bbox[1] + base.bbox[3]) / 2;
        const p0 = tr(cx, cy), p1 = tr(cx + dx, cy), p2 = tr(cx, cy + dy);
        s = SB.map((b) => [1 / Math.hypot((p1[0] - p0[0]) / b.rx, (p1[1] - p0[1]) / b.ry), 1 / Math.hypot((p2[0] - p0[0]) / b.rx, (p2[1] - p0[1]) / b.ry)]);
      }
      const smp = SB.map((b, k2) => sampler(b, method, s[k2][0], s[k2][1]));
      const v = { s, smp };
      scaleCache.set(k, v);
      return v;
    }
    /* map coordinates of the pixel centres, in the system of the satellite image: exact at the nodes of a mesh, linear
       in between, the mesh made finer until the error at the middle of every cell is under MESH_TOL source pixels */
    function meshXY(X, Y) {
      const ow = X.length, oh = Y.length, XS = new Float64Array(ow * oh), YS = new Float64Array(ow * oh);
      const exact = () => { for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) { const q = tr(X[i], Y[j]), p = j * ow + i; XS[p] = q[0]; YS[p] = q[1]; } return { XS, YS, exact: true }; };
      const x0 = X[0], x1 = X[ow - 1], y0 = Y[0], y1 = Y[oh - 1], tol = MESH_TOL * minPx;
      let step = MESH;                                         // output pixels between two nodes
      for (;;) {
        const nx = Math.max(1, Math.ceil((ow - 1) / step)), ny = Math.max(1, Math.ceil((oh - 1) / step));
        if (step < 1 || (nx + 1) * (ny + 1) * 2 >= ow * oh) return exact();
        const NX = new Float64Array((nx + 1) * (ny + 1)), NY = new Float64Array((nx + 1) * (ny + 1));
        const gx = (i) => x0 + (x1 - x0) * i / nx, gy = (j) => y0 + (y1 - y0) * j / ny;
        let finite = true;
        for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const q = tr(gx(i), gy(j)), p = j * (nx + 1) + i; NX[p] = q[0]; NY[p] = q[1]; if (!Number.isFinite(q[0]) || !Number.isFinite(q[1])) finite = false; }
        if (!finite) return exact();
        const at = (fi, fj, A) => {
          const i = Math.min(nx - 1, Math.floor(fi)), j = Math.min(ny - 1, Math.floor(fj)), ti = fi - i, tj = fj - j, p = j * (nx + 1) + i;
          return (A[p] * (1 - ti) + A[p + 1] * ti) * (1 - tj) + (A[p + nx + 1] * (1 - ti) + A[p + nx + 2] * ti) * tj;
        };
        let err = 0;
        for (let j = 0; j < ny && err <= tol; j++) for (let i = 0; i < nx; i++) {
          const q = tr(gx(i + 0.5), gy(j + 0.5));
          err = Math.max(err, Math.abs(q[0] - at(i + 0.5, j + 0.5, NX)), Math.abs(q[1] - at(i + 0.5, j + 0.5, NY)));
          if (err > tol) break;
        }
        if (err <= tol) {
          const FI = new Float64Array(ow), FJ = new Float64Array(oh);
          for (let i = 0; i < ow; i++) FI[i] = x1 === x0 ? 0 : (X[i] - x0) / (x1 - x0) * nx;
          for (let j = 0; j < oh; j++) FJ[j] = y1 === y0 ? 0 : (Y[j] - y0) / (y1 - y0) * ny;
          for (let j = 0; j < oh; j++) for (let i = 0; i < ow; i++) { const p = j * ow + i; XS[p] = at(FI[i], FJ[j], NX); YS[p] = at(FI[i], FJ[j], NY); }
          return { XS, YS, step, err };
        }
        step /= 2;
      }
    }
    /* the satellite bands at the pixels (cols x rows) of a level: one Float32Array per band, NaN for NoData. L, smps: other
       rasters of the scene and their samplers (the water mask) in place of the bands */
    function satAt(fx, fy, cols, rows, L, smps) {
      const ow = cols.length, oh = rows.length, n = ow * oh, sc = L ? { smp: smps } : scales(fx, fy), SB = L || px.bands;
      const X = new Float64Array(ow), Y = new Float64Array(oh);
      for (let i = 0; i < ow; i++) X[i] = base.origin[0] + (cols[i] + 0.5) * base.res[0] * fx;
      for (let j = 0; j < oh; j++) Y[j] = base.origin[1] + (rows[j] + 0.5) * base.res[1] * fy;
      const out = SB.map(() => new Float32Array(n));
      if (same) {
        SB.forEach((b, k) => {
          const smp = sc.smp[k], o = out[k], U = new Float64Array(ow);
          for (let i = 0; i < ow; i++) U[i] = (X[i] - b.ox) / b.rx - b.c0;
          for (let j = 0; j < oh; j++) { const v = (Y[j] - b.oy) / b.ry - b.r0, row = j * ow; for (let i = 0; i < ow; i++) o[row + i] = smp(U[i], v); }
        });
      } else {
        const m = meshXY(X, Y);
        SB.forEach((b, k) => { const smp = sc.smp[k], o = out[k]; for (let p = 0; p < n; p++) o[p] = smp((m.XS[p] - b.ox) / b.rx - b.c0, (m.YS[p] - b.oy) / b.ry - b.r0); });
      }
      return out;
    }
    /* the columns and rows of a level that a read of window win at ow x oh pixels shows: the same pixels the nearest
       resampling of geotiff.js picks for the user's bands (Math.round(x * in / out)), so both line up */
    function pick(win, ow, oh) {
      const ww = win[2] - win[0], wh = win[3] - win[1], cols = new Float64Array(ow), rows = new Float64Array(oh);
      for (let x = 0; x < ow; x++) cols[x] = win[0] + (ow === ww ? x : Math.min(Math.round((ww / ow) * x), ww - 1));
      for (let y = 0; y < oh; y++) rows[y] = win[1] + (oh === wh ? y : Math.min(Math.round((wh / oh) * y), wh - 1));
      return { cols, rows };
    }
    const cache = new Map();
    function cached(key, fn) {
      if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
      const v = fn(); cache.set(key, v);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      return v;
    }
    /* satellite values NaN where every band of the user's image is NoData */
    function masked(sat, bd, n) {
      const out = sat.map((a) => Float32Array.from(a));
      for (let p = 0; p < n; p++) {
        let all = true;
        for (let b = 0; b < nbB; b++) if (!isNDb(bd[b][p])) { all = false; break; }
        if (all) for (let k = 0; k < nS; k++) out[k][p] = NaN;
      }
      return out;
    }
    const allBase = Array.from({ length: nbB }, (_, i) => i);
    function level(img, fx, fy, lv) {
      return {
        getWidth: () => img.getWidth(), getHeight: () => img.getHeight(),
        getTileWidth: () => (img.getTileWidth ? img.getTileWidth() : 256), getTileHeight: () => (img.getTileHeight ? img.getTileHeight() : 256),
        getSamplesPerPixel: () => nbB + nS,
        readRasters: async (opts) => {
          opts = opts || {};
          const W = img.getWidth(), H = img.getHeight(), win = opts.window || [0, 0, W, H];
          const ow = opts.width || win[2] - win[0], oh = opts.height || win[3] - win[1];
          const samples = opts.samples || Array.from({ length: nbB + nS }, (_, i) => i);
          if (samples.every((s) => s < nbB)) return img.readRasters(Object.assign({}, opts, { samples }));
          const bd = await img.readRasters(Object.assign({}, opts, { samples: allBase, interleave: false }));
          const sat = cached(lv + '|' + win.join(',') + '|' + ow + '|' + oh, () => { const pk = pick(win, ow, oh); return satAt(fx, fy, pk.cols, pk.rows); });
          const ms = masked(sat, bd, ow * oh);
          const out = samples.map((s) => (s < nbB ? bd[s] : ms[s - nbB]));
          out.width = ow; out.height = oh;
          return out;
        }
      };
    }
    /* the coarse preview of step 4 (one pixel per tile of a file without overviews), with the satellite bands at the same pixels */
    async function coarse(bands, opts) {
      if (bands.every((b) => b < nbB)) return PV.raster.coarseLevel(base, bands, opts);
      const lv = await PV.raster.coarseLevel(base, allBase, opts);
      if (!lv) return null;
      const d = await lv.img.readRasters(), sw = lv.img.getWidth(), sh = lv.img.getHeight(), bw = lv.factor, bh = lv.H / sh;
      const cols = new Float64Array(sw), rows = new Float64Array(sh);
      for (let i = 0; i < sw; i++) cols[i] = Math.min(i * bw + Math.floor(bw / 2), base.W - 1);
      for (let j = 0; j < sh; j++) rows[j] = Math.min(j * bh + Math.floor(bh / 2), base.H - 1);
      const ms = masked(satAt(1, 1, cols, rows), d, sw * sh);
      const out = bands.map((b) => (b < nbB ? d[b] : ms[b - nbB]));
      out.width = sw; out.height = sh;
      return Object.assign({}, lv, { img: { getWidth: () => sw, getHeight: () => sh, readRasters: async () => out } });
    }

    /* the water masks (js/water.js): that of the user's image (a GeoTIFF copy of a scene) for its bands, that of this scene
       for the satellite bands, nearest neighbour at the same pixel centres */
    function waterOf(R) {
      const bw = base.water, g = px.water && px.water.got, nBase = bw ? bw.masks.length : 0;
      if (!bw && !g) return null;
      const smp = g ? [sampler(g, 'nearest', 1, 1)] : null;
      return {
        masks: (bw ? bw.masks : []).concat(g ? Object.assign(PV.water.infoOf(sat, px.water.entry, 'satellite'), { sha256: g.sha256, water_pixels: g.water_pixels }) : []),
        of: Array.from({ length: R.nb }, (_, b) => (b < nbB ? (bw ? bw.of[b] : -1) : g ? nBase : -1)),
        read: async (k, o) => {
          const out = bw ? await bw.read(k, o) : []; if (!g) return out;
          const im = k < 0 ? base.img : base.ovr[k].img, w = im.getWidth(), h = im.getHeight(), win = (o && o.window) || [0, 0, w, h], pk = pick(win, (o && o.width) || win[2] - win[0], (o && o.height) || win[3] - win[1]);
          return out.concat(Uint8Array.from(satAt(base.W / w, base.H / h, pk.cols, pk.rows, [g], smp)[0], (v) => (v === 1 ? 1 : 0)));
        }
      };
    }

    const name = base.name + ' + ' + (sat.platform || short) + (sat.datetime ? ' ' + sat.datetime.slice(0, 10) : '') + ' (' + plural(nS, 'band') + ')';
    const fingerprint = [base.W, base.H, nbB + nS, dtype, base.origin[0].toFixed(4), base.origin[1].toFixed(4), base.px.toPrecision(8)].join('|') + '|+' + method + ':' + px.sha.slice(0, 16);
    const block = {
      kind: 'composite', version: 1,
      base: { name: base.name, fingerprint: base.fingerprint, bands: nbB, names: base.names.slice(), dtype: base.dtype, size: base.size || null },
      target_grid: { of: 'base', crs, origin: base.origin.slice(), pixel: [base.res[0], base.res[1]], width: base.W, height: base.H },
      resampling: method,
      nodata: 'NaN in the satellite bands; also where every band of the base image is NoData',
      satellite: sat,
      bands: base.names.map((n, i) => ({ name: n || 'Band ' + (i + 1), from: 'image', band: i + 1 }))
        .concat(sat.bands.map((b, k) => ({ name: pre + ' ' + b.name, from: short, source_band: b.name, band: nbB + k + 1, native_pixel: b.native_pixel }))),
      satellite_sha256: px.sha,
      built_utc: (extra && extra.built_utc) || new Date().toISOString()
    };
    let ownOf = null, ownLv = null;
    const where = (base.isFile ? (base.size / 1e6).toFixed(1) + ' MB, read from disk, not uploaded' : 'read from the web with range requests') +
      '. Plus ' + plural(nS, short + ' band') + ' held in this tab; the project file loads them again';
    const R = {
      name, size: base.size, isFile: base.isFile, virtual: true, composite: block, base, satSha: px.sha, tiff: null,
      img: level(base.img, 1, 1, 0), ovr: base.ovr.map((o, k) => ({ img: level(o.img, base.W / o.img.getWidth(), base.H / o.img.getHeight(), k + 1), factor: o.factor })),
      W: base.W, H: base.H, nb: nbB + nS, names: base.names.map((n) => n).concat(sat.bands.map((b) => pre + ' ' + b.name)), nodata: base.nodata, dtype, isFloat: base.isFloat,
      tiled: base.tiled, tileW: base.tileW, tileH: base.tileH, compression: base.compression, origin: base.origin, res: base.res, rotated: base.rotated, px: base.px, py: base.py,
      crs, bbox: base.bbox, blob: null, nodataText: base.nodataText, fill: base.fill, fingerprint, where,
      coarse: { can: () => PV.raster.canCoarse(base), level: coarse },
      /* the small versions the page made of the user's image (js/levels.js), with the satellite bands at the same pixels */
      get own() {
        const o = base.own; if (!o || !o.levels) return o;
        if (ownOf !== o) { ownOf = o; ownLv = Object.assign({}, o, { levels: o.levels.map((l) => ({ own: true, factor: l.factor, img: level(l.img, base.W / l.img.getWidth(), base.H / l.img.getHeight(), 'own' + l.factor) })) }); }
        return ownLv;
      },
      _satAt: satAt, _mesh: same ? null : meshXY, _scales: scales, _sat: SB
    };
    if (PV.water) R.water = waterOf(R);
    return R;
  }

  /* the composite from a plan (coordinator) or from the block of a project file (interpreter) */
  async function build(base, crs, sat, method, o) {
    o = o || {};
    if (METHODS.indexOf(method) < 0) method = 'bilinear';
    try {
      const px = await readSat(sat, o);
      stop(o.signal);
      if (px.water) sat = Object.assign({}, sat, { water_mask: px.water.entry });   // with its checksum
      if (PV.stac.completeValues) sat = await PV.stac.completeValues(sat, { signal: o.signal });   // a block of before 0.5.0 without the scale of its bands (js/stac.js)
      return make(base, crs, sat, method, px, o);
    } finally { opened.clear(); }
  }
  /* the user's image of a project's composite: the image itself, or a composite made on it with other bands */
  const isBase = (R, c) => { const b = baseOf(R); return !!(b && c && c.base && b.fingerprint === c.base.fingerprint); };
  const isBaseOf = (R, pr) => !!(pr && pr.composite && isBase(R, pr.composite));
  /* one short message per failure when the bands of a project are read again; again: what the user does to try again */
  function loadMsg(e, again) {
    const c = e && e.code, b = /^Band (.+) could not be read/.exec(String((e && e.userMsg) || ''));
    if (c === 'offline') return 'You are offline. Connect to the internet and ' + again + '.';
    if (c === 'band' && b) return 'Satellite band ' + b[1] + ' could not be read. ' + again[0].toUpperCase() + again.slice(1) + '.';
    if (c === 'empty') return e.userMsg.replace(/Try again\.$/, again[0].toUpperCase() + again.slice(1) + '.');
    if (c === 'memory') return 'Not enough memory for the satellite bands. Close other tabs and ' + again + '.';
    if (c === 'access') return 'The satellite image cannot be read right now (access refused). Try again later, or ask the coordinator.';
    if (c === 'zstd' || c === 'crs') return 'This page cannot read the satellite image of this project. Ask the coordinator.';
    return 'The satellite bands of this project could not be loaded: ' + String((e && e.userMsg) || (e && e.message) || e).replace(/\.$/, '') + '. Ask the coordinator.';
  }
  /* the composite of a project again, on the user's copy of the image; the satellite pixels must give the same checksum.
     o.again: the action that tries again, as the page names it (default "press Load the bands again") */
  async function rebuild(base, c, o) {
    o = o || {};
    if (!isBase(base, c)) throw fail('This is not ' + c.base.name + ' of the project: its size, bands or position differ. Open ' + c.base.name + '.', 'base');
    let R;
    try { R = await build(baseOf(base), c.target_grid.crs, c.satellite, c.resampling, Object.assign({}, o, { built_utc: c.built_utc })); }
    catch (e) {
      if ((e && e.name === 'AbortError') || (e && e.code === 'changed')) throw e;
      throw fail(loadMsg(e, o.again || 'press Load the bands again'), e && e.code);
    }
    if (c.satellite_sha256 && R.satSha !== c.satellite_sha256) throw fail(CHANGED, 'changed');
    return R;
  }

  /* ---------------- Find imagery (js/stacpanel.js): stage 3 with an image open ---------------- */
  const srcOf = (U) => PV.stac.source(U.src);
  const selOf = (U) => srcOf(U).bands.filter((b, i) => U.sel && U.sel.has(i));
  function defaultOf(U) {
    const S = U.ctx.S, sel = selOf(U), f = U.item && U.item.f;
    const sp = f && sel.length ? Math.min.apply(null, sel.map((b) => PV.stac.nativePixel(f, b) || srcOf(U).px)) : srcOf(U).px;
    return defaultMethod(baseOf(S.R), S.rasterCrs, sp);
  }
  const methodOf = (U) => (U.cmpMethod && METHODS.indexOf(U.cmpMethod) >= 0 ? U.cmpMethod : defaultOf(U));
  /* the bands the user's image lacks, ticked by default: the first band of each role it has no band for (the views use
     one band per role; NIR narrow counts as NIR). null when it lacks none of them. */
  const roleOf = (name) => PV.views.suggestRole(name) || (/^nir/i.test(String(name)) ? 'NIR' : '');
  function lacking(S, src) {
    const have = new Set(S.roles.slice(0, baseOf(S.R).nb).filter((r) => r !== 'Other' && r !== 'Ignore'));
    const out = new Set();
    src.bands.forEach((b, i) => { const r = roleOf(b.name); if (r && !have.has(r)) { out.add(i); have.add(r); } });
    return out.size ? out : null;
  }
  function optionsHtml(U) {
    const m = methodOf(U), def = defaultOf(U);
    const opt = (v, t, d) => '<label class="tog"><input type="radio" name="cmpRs" value="' + v + '"' + (m === v ? ' checked' : '') + '> ' + t + (def === v ? ' <span class="muted">(default)</span>' : '') + '</label>' +
      '<div class="muted" style="margin:-4px 0 4px 24px">' + d + '</div>';
    return '<details class="stac-more" id="stacOpts"' + (U.optsOpen ? ' open' : '') + '><summary>More options <span class="muted">how satellite pixels are fitted to yours</span></summary><div class="stac-more-b">' +
      opt('nearest', 'Nearest', 'Each of your pixels takes the satellite pixel it falls in, so no new values and square satellite pixels.') +
      opt('bilinear', 'Bilinear', 'A smooth blend of the 4 nearest satellite pixels.') +
      opt('cubic', 'Cubic', 'A sharper blend of the 16 nearest satellite pixels (cubic convolution, as in GDAL).') + '</div></details>';
  }
  /* size before anything is read: the area over the image, at the native pixel of each band */
  function estimate(U) {
    const S = U.ctx.S, sel = selOf(U), f = U.item && U.item.f, R = baseOf(S.R);
    if (!sel.length || !f || !U.res) return null;
    const ib = imageBox(S); if (!ib || !ib.box) return { why: (ib && ib.why) || '' };
    const box = meet(ib.box, U.res.area);
    if (!box) return { why: 'Your area does not overlap your image. Choose Around my image.' };
    const [wk, hk] = PV.stac.sizeKm(box);
    let mem = 0, dl = 0; const t = srcOf(U).tile || 512;
    /* the tiles a window of wn x hn pixels touches on average, at about 0.3 of their raw size after compression (the
       drone image of the tests: 3 Sentinel-2 bands, 1.8 MB read), plus the header of each file */
    sel.forEach((b) => {
      const np = PV.stac.nativePixel(f, b) || srcOf(U).px, by = PV.stac.bytesOf(f, b), wn = wk * 1000 / np + 2 * MARGIN, hn = hk * 1000 / np + 2 * MARGIN;
      mem += wn * hn * by; dl += (wn / t + 1) * (hn / t + 1) * t * t * by * 0.3 + 65536;
    });
    if (mem > BUDGET) {
      const np = Math.min.apply(null, sel.map((b) => PV.stac.nativePixel(f, b) || srcOf(U).px)), side = Math.sqrt(BUDGET / (sel.length * 2)) * np / 1000;
      return { why: 'Your area over your image is ' + PV.stac.sizeText(box) + '. With ' + plural(sel.length, 'band') + ' the page can hold about ' + PV.stac.kmText(side) + ' × ' + PV.stac.kmText(side) + ' km of satellite pixels. Choose fewer bands, or draw a smaller area over your image.' };
    }
    const wm = srcOf(U).water;                              // the water mask read with them (js/water.js): classes pack to about a tenth
    if (wm && PV.water && PV.water.wanted(sel.map((b) => b.name), true)) dl += ((wk * 1000 / wm.px + 2 * MARGIN) / t + 1) * ((hk * 1000 / wm.px + 2 * MARGIN) / t + 1) * t * t * wm.bytes * 0.1 + 65536;
    return { dl, mem, W: R.W, H: R.H, px: pxText(R.px, S.rasterCrs) };
  }
  function estText(U) {
    if (!U.sel || !U.sel.size) return 'Choose at least one band.';
    const e = estimate(U); if (!e || e.why) return '';
    return 'About ' + (e.dl >= 1e6 ? Math.max(1, Math.round(e.dl / 1e6)) + ' MB' : 'less than 1 MB') + ' to download. Fitted to your ' + e.W + ' × ' + e.H + ' pixels of ' + e.px + ' by ' + methodOf(U) + '.';
  }
  const problem = (U) => { if (!U.sel || !U.sel.size) return ''; const e = estimate(U); return (e && e.why) || ''; };
  function setMsg(U, m) { U.msg = m || ''; U.msgOk = false; const el = $('stacMsg'); if (el) { el.className = m ? 'note fail' : 'hidden'; el.textContent = U.msg; } }
  /* "Add these bands to my image" */
  async function add(U) {
    const ctx = U.ctx, S = ctx.S, s = srcOf(U), it = U.item, sel = selOf(U);
    if (!sel.length || U.busy || !canAdd(S)) return;
    const base = baseOf(S.R), crs = S.rasterCrs, method = methodOf(U), paint = PV.stacpanel._paint;
    U.busy = true; U.msg = ''; U.prog = { msg: 'Opening the band files…', f: 0 };
    const ac = new AbortController(); U.abort = ac;
    paint();
    const prog = (m, f) => { U.prog = { msg: m, f }; const t = $('stacUPmsg'), b = $('stacUPbar'); if (t) t.textContent = m; if (b) b.style.width = Math.round(100 * f) + '%'; };
    try {
      const sat = await plan(s, it, sel, U.res.area, base, crs, { signal: ac.signal, onProgress: prog });
      const R = await build(base, crs, sat, method, { signal: ac.signal, onProgress: prog });
      if (ac.signal.aborted) throw new DOMException('Stopped', 'AbortError');
      U.busy = false; U.abort = null; U.open = false; U.stage = 1; U.drawing = false;
      if (U.mv) { try { U.mv.map.dragging.enable(); } catch (e) { /* the map is gone */ } }
      await openKeep(ctx, R);
      PV.toast('Bands added. Save the project file so interpreters get the same bands.', 5000);
    } catch (e) {
      opened.clear();
      U.busy = false; U.abort = null;
      paint();
      setMsg(U, e && e.name === 'AbortError' ? 'Stopped. Nothing was kept.' : (e && e.userMsg && e.userMsg + PV.stac.insteadOf(s, e)) || (e instanceof RangeError ? 'Not enough memory for this area. Choose fewer bands.' : 'The bands could not be added: ' + ((e && e.message) || e)));
    }
  }
  /* open the composite in step 1, keeping the remembered file of the user's image and its band roles */
  async function openKeep(ctx, R) {
    const S = ctx.S, h = S.handles.raster, url = S.rasterUrl, prev = S.R, roles = S.roles.slice();
    S.rolesLater = true; try { await ctx.open(R); } finally { S.rolesLater = false; }   // js/app.js fitViews
    S.handles.raster = h; S.rasterUrl = url;
    if (S.R !== R || S.project || (S.resume && R.fingerprint === S.resume.project.raster.fingerprint)) return;
    const nbB = R.base.nb, baseRoles = prev && baseOf(prev) === R.base ? roles.slice(0, nbB) : S.roles.slice(0, nbB);
    const used = new Set(baseRoles.filter((r) => r !== 'Other' && r !== 'Ignore'));
    S.roles = baseRoles.concat(R.composite.satellite.bands.map((b) => { const r = PV.views.suggestRole(b.name); if (r && !used.has(r)) { used.add(r); return r; } return 'Other'; }));
    if (!S.viewsTouched) S.views = viewsFor(baseRoles, S.roles, nbB); else if (ctx.fitViews) ctx.fitViews();
    ctx.rerender();
  }
  /* the default views of a composite: the defaults of its roles, without an index view that takes one band from each source
     (NDRE of your NIR and a satellite red edge: its bands are on different scales, and the checks warn when the user adds
     one), plus the first colour view the satellite bands make possible (for a drone image: the short-wave false colour) as
     a sixth view, so no view of the image alone is dropped for it. Rows in the order of the view list. */
  function viewsFor(baseRoles, roles, nbB) {
    const mixes = (k) => { const V = PV.views.byKey(k); if (!V || !V.fn) return false; const ix = V.req.map((r) => roles.indexOf(r)); return ix.some((i) => i >= nbB) && ix.some((i) => i >= 0 && i < nbB); };
    let v = PV.views.defaults(roles).filter((k) => !mixes(k));
    const before = new Set(PV.views.available(baseRoles).map((x) => x.k));
    const fresh = PV.views.available(roles).filter((x) => !before.has(x.k) && !x.fn);
    if (fresh.length && !v.some((k) => fresh.some((x) => x.k === k))) v = (v.length >= PV.views.MAX ? v.slice(0, PV.views.MAX - 1) : v).concat(fresh[0].k);
    return PV.views.VIEWS.map((x) => x.k).filter((k) => v.includes(k));
  }
  function wirePanel(host, U) {
    host.querySelectorAll('input[name="cmpRs"]').forEach((r) => (r.onchange = () => { U.cmpMethod = r.value; const el = $('stacEst'); if (el) el.textContent = estText(U); }));
    const b = $('stacAdd'); if (b) b.onclick = () => add(U);
  }

  /* ---------------- a project with a composite: the card of step 1 (interpreter, or continuing a saved project) ---------------- */
  const L = { busy: false, prog: null, msg: '', abort: null, mismatch: false };
  let CTX = null;
  const projRaster = (S) => (S.project && S.project.raster) || (S.resume && S.resume.project && S.resume.project.raster) || null;
  function what(c) {
    const s = c.satellite || {}, d = s.datetime ? fmtDate(s.datetime) : '';
    return [s.platform, d].filter(Boolean).join(', ') + ': ' + (s.bands || []).map((b) => bandLabel(b.name)).join(', ') + ', by ' + c.resampling + ', from ' + s.provider + '.';
  }
  function top(S) {
    const pr = projRaster(S);
    if (!pr || !pr.composite || (S.R && S.R.fingerprint === pr.fingerprint && !(S.R.waterBad && S.R.composite))) return '';   // without the water mask of the project the card stays, to try again
    if (L.msg && !L.busy && L.forR !== S.R) Object.assign(L, { msg: '', mismatch: false });   // another file opened since: the old message no longer applies
    const c = pr.composite, nm = c.base.name, ok = isBase(S.R, c);
    let h = '<div class="stacload" id="cmpLoad"><div class="stacload-t"><b>This project adds satellite bands to your image</b><span class="muted">' + esc(what(c)) + '</span></div>' +
      (ok && !L.busy && !L.mismatch ? '<button class="btn pri" id="cmpLoadGo">Load the bands</button>' : '') + '</div>';   // changed satellite files: the message says to ask the coordinator
    if (L.busy) h += '<div class="stac-prog" id="cmpLProg"><div class="stac-prog-t"><span id="cmpLPmsg">' + esc(L.prog ? L.prog.msg : 'Starting…') + '</span><button class="btn sm" id="cmpLCancel">Cancel</button></div><div class="prog"><i id="cmpLPbar" style="width:' + Math.round(100 * (L.prog ? L.prog.f : 0)) + '%"></i></div></div>';
    else if (L.msg) h += '<div class="note fail" id="cmpLoadMsg">' + esc(L.msg) + '</div>';
    else if (!S.R) h += '<p class="muted stacload-or">First open your copy of ' + esc(nm) + ' below.</p>';
    else if (!ok) h += '<div class="note fail" id="cmpLoadMsg">This is not ' + esc(nm) + ' of the project: its size, bands or position differ. Open ' + esc(nm) + '.</div>';
    return h;
  }
  async function load() {
    const ctx = CTX; if (!ctx || L.busy) return;
    const S = ctx.S, pr = projRaster(S); if (!pr || !pr.composite || !isBase(S.R, pr.composite)) return;
    const ac = new AbortController();
    Object.assign(L, { busy: true, prog: { msg: 'Opening the band files…', f: 0 }, msg: '', abort: ac, mismatch: false });
    ctx.rerender();
    const prog = (m, f) => { L.prog = { msg: m, f }; const t = $('cmpLPmsg'), b = $('cmpLPbar'); if (t) t.textContent = m; if (b) b.style.width = Math.round(100 * f) + '%'; };
    try {
      const R = await rebuild(S.R, pr.composite, { signal: ac.signal, onProgress: prog });
      Object.assign(L, { busy: false, prog: null, abort: null });
      await openKeep(ctx, R);
      PV.toast(S.R && S.R.waterBad ? 'The satellite bands are loaded, without the water mask of the project. See the checks.' : 'The satellite bands are loaded.', S.R && S.R.waterBad ? 6000 : 3000);
    } catch (e) {
      const stopped = e && e.name === 'AbortError';
      Object.assign(L, { busy: false, prog: null, abort: null, forR: S.R, mismatch: !!(e && e.code === 'changed'), msg: stopped ? 'Stopped. Nothing was kept.' : String((e && e.userMsg) || (e && e.message) || e) });
      opened.clear();
      ctx.rerender();
    }
  }
  function wire(ctx) {
    CTX = ctx;
    const pr = projRaster(ctx.S);
    if (!(pr && pr.composite)) Object.assign(L, { msg: '', mismatch: false });
    const g = $('cmpLoadGo'); if (g) g.onclick = load;
    const c = $('cmpLCancel'); if (c) c.onclick = () => { if (L.abort) L.abort.abort(); };
  }

  /* a value at the point as a person ("At the point") and the AI read it: a satellite band with its scale and offset
     (reflectance); a band of the user's own image with the scale and offset its file states or the coordinator typed,
     else as stored. One reader for every kind of image: js/views.js */
  const shownValue = (R, b, x) => PV.views.shownValue(R, b, x);

  /* ---------------- checks ledger (Raster group) ---------------- */
  function checks(S) {
    const out = [], R = S.R, pr = projRaster(S);
    if (R && R.composite) {
      const c = R.composite, s = c.satellite, nS = s.bands.length, d = s.datetime ? fmtDate(s.datetime) : '';
      out.push({ st: 'pass', t: plural(nS, 'satellite band') + ' added', d: [s.platform, d].filter(Boolean).join(', ') + ', from ' + String(s.provider).replace(/ \(.*\)$/, '') + ': ' + s.bands.map((b) => bandLabel(b.name)).join(', ') + '. Fitted to your pixels by ' + c.resampling + ' and held in memory; your file is read as before.' });
      if (S.rasterCrs && c.target_grid && c.target_grid.crs && !PV.crs.same(S.rasterCrs, c.target_grid.crs))
        out.push({ st: 'fail', t: 'Coordinate system changed after the bands were added', d: 'The satellite bands were fitted with ' + PV.crs.label(c.target_grid.crs) + '. Add them again in Find imagery.' });
      const nbB = R.base.nb, sc = s.bands[0] || {};
      for (const k of S.views) {
        const V = PV.views.byKey(k); if (!V || !V.fn) continue;
        const idx = V.req.map((r) => S.roles.indexOf(r));
        if (idx.some((i) => i >= nbB) && idx.some((i) => i >= 0 && i < nbB))
          out.push({ st: 'warn', t: V.name + ' mixes your bands and satellite bands', d: PV.views.indexHow(V, S.roles, R).how === 'reflectance' ? 'Both are reflectance here, but of two sensors on two dates. Prefer a colour view.' : 'An index needs its bands on one scale. ' + (sc.scale != null ? 'The satellite bands are reflectance here (scale ' + sc.scale + (sc.offset ? ', offset ' + sc.offset : '') + '); it is right only if your bands are reflectance too.' : 'The satellite values are kept as stored.') + ' Prefer a colour view.' });
      }
    }
    if (pr && pr.composite && R && R.fingerprint !== pr.fingerprint) {
      if (L.mismatch && L.forR === R) out.push({ st: 'fail', t: 'Not the project satellite bands', d: CHANGED });
      else if (isBase(R, pr.composite)) out.push({ st: 'pend', t: 'Load the satellite bands', d: 'Press Load the bands in step 1.' });
    }
    return out;
  }

  PV.composite = { canAdd, imageBox, lacking, optionsHtml, estText, problem, add, wirePanel, top, wire, checks, isBase, isBaseOf, rebuild, build, plan, make, readSat, shownValue, viewsFor,
    METHODS, CHANGED, _sampler: sampler, _L: L, _opened: opened };
})();
