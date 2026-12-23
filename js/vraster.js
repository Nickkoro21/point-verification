/* Point Verification: a satellite image read once into memory, with the interface of PV.raster.open(). AGPL-3.0-or-later
   Every band of the scene is a separate Cloud-Optimised GeoTIFF. The window of the user's area is read from each one
   at its own (native) resolution and put on one common grid by the page's own code, with pixel centres aligned:
   geotiff.js resampling shifts nearest by one output pixel and bilinear by a quarter of an input pixel. Then labelling
   needs no network, and a checksum of the pixels shows that every interpreter saw the same image.
     nearest   output pixel takes the source pixel its centre falls in (20 m to 10 m: an exact 2 x 2 copy)
     bilinear  weighted mean of the four source pixels around the centre; NoData if any of them is NoData
     average   for a band finer than the grid (10 m bands on a 20 m grid): mean of the valid source pixels */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const BUDGET = 160e6, MIN_PX = 32, OVR_STOP = 256, PARALLEL = 4;
  const fail = (m, c) => PV.stac.fail(m, c);
  const stop = (signal) => { if (signal && signal.aborted) throw new DOMException('Stopped', 'AbortError'); };

  /* ---------------- reading one band file ---------------- */
  const opened = new Map();          // unsigned href -> {img, url}; kept for the plan that is being built
  const kept = new Map();            // bands already read onto a grid, kept when another band fails, so a new try reads only the rest
  async function probe(url, signal) {
    try { const r = await fetch(url, { headers: { Range: 'bytes=0-1' }, signal }); return r.status; }
    catch (e) { if (e && e.name === 'AbortError') throw e; return 0; }
  }
  /* open the file of a band: sign it when needed, ask once more with a new token when access is refused */
  async function openBand(href, name, signing, signal) {
    const key = href;
    if (opened.has(key)) return opened.get(key);
    let url = signing ? await PV.stac.sign(href) : href;
    let st = await probe(url, signal);
    if ((st === 403 || st === 409) && signing) { url = await PV.stac.sign(href, url); st = await probe(url, signal); }
    if (st === 403 || st === 409 || st === 401) throw fail('This image cannot be read right now (access refused). Pick another image.', 'access');
    if (navigator.onLine === false) throw fail('You are offline. Finding imagery needs the internet.', 'offline');
    if (!st || st >= 400) throw fail('Band ' + name + ' could not be read. Try again; the bands already read are kept.', 'band');
    let img;
    try { img = await (await GeoTIFF.fromUrl(url, { allowFullFile: false })).getImage(0); }
    catch (e) { if (e && e.name === 'AbortError') throw e; throw fail('Band ' + name + ' could not be read. Try again; the bands already read are kept.', 'band'); }
    stop(signal);
    if (img.fileDirectory.Compression === 50000) throw fail('This image uses a compression the page cannot read yet (ZSTD). Pick another image.', 'zstd');
    /* origin: the corner as GDAL places it (a PixelIsPoint file, as Landsat C2 and the Copernicus DEM, half a pixel up
       and left of its tie point); tie: the tie point as stored, which projects made before 0.4.0 used */
    const o = { img, origin: PV.raster.originOf(img), tie: img.getOrigin(), res: img.getResolution(), w: img.getWidth(), h: img.getHeight(), nodata: img.getGDALNoData() };
    opened.set(key, o);
    return o;
  }
  const cleanHref = (h) => String(h || '').split('?')[0];

  /* ---------------- the plan: which window of which files, on which grid ---------------- */
  /* the area (longitude, latitude box) in the system of the image: a densified outline, not only four corners */
  function areaIn(crs, a) {
    const tr = PV.crs.transformer(PV.crs.fromEpsg(4326), crs), n = 16;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i <= n; i++) for (const [lo, la] of [[a[0] + (a[2] - a[0]) * i / n, a[1]], [a[0] + (a[2] - a[0]) * i / n, a[3]], [a[0], a[1] + (a[3] - a[1]) * i / n], [a[2], a[1] + (a[3] - a[1]) * i / n]]) {
      const [x, y] = tr(lo, la);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
  }
  const fmtPx = (p, crs) => (crs && crs.units === 'degree' ? (+(p * 3600).toPrecision(3)) + '″' : PV.fmt(p).replace(/\.0+$/, '') + ' m');
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

  /* Estimate before anything is read: output size, memory and download, from the catalogue only.
     it: a scene from PV.stac.search; sel: the chosen band entries of the source; pixel: output pixel or null. */
  function estimate(src, it, sel, area, pixel) {
    const f = it.f, code = PV.stac.epsgOf(f, sel[0] && sel[0].asset), crs = code ? PV.stac.crsFor(code) : null;
    if (!crs || !sel.length) return null;
    const pxs = sel.map((b) => PV.stac.nativePixel(f, b) || 10), p = pixel || Math.min.apply(null, pxs), coarse = Math.max.apply(null, pxs);
    const [x0, y0, x1, y1] = areaIn(crs, area);
    const W = Math.max(1, Math.round(Math.ceil((x1 - x0) / coarse) * coarse / p)), H = Math.max(1, Math.round(Math.ceil((y1 - y0) / coarse) * coarse / p));
    const bytes = sel.reduce((m, b) => Math.max(m, PV.stac.bytesOf(f, b)), 1), mem = W * H * sel.length * bytes;
    let dl = 0;
    sel.forEach((b, i) => {
      const r = pxs[i], wn = (W * p) / r, hn = (H * p) / r, t = src.tile || 512;
      dl += (Math.ceil(wn / t) + 1) * (Math.ceil(hn / t) + 1) * t * t * PV.stac.bytesOf(f, b) * 0.5;   // whole tiles, about half size after compression
    });
    /* the water mask read with it (js/water.js): classes pack to about a tenth; one byte per pixel in memory */
    const wm = src.water && PV.water && PV.water.wanted(sel.map((b) => b.name)) ? src.water : null;
    if (wm) { const t = src.tile || 512; dl += (Math.ceil(W * p / wm.px / t) + 1) * (Math.ceil(H * p / wm.px / t) + 1) * t * t * wm.bytes * 0.1; }
    const side = Math.sqrt(BUDGET / (sel.length * bytes)) * p;
    return { W, H, crs, pixel: p, mem, mask: wm ? W * H : 0, dl, nb: sel.length, fits: mem <= BUDGET, small: Math.min(W, H) < MIN_PX,
      limitText: crs.units === 'degree' ? '' : PV.stac.kmText(side / 1000) + ' × ' + PV.stac.kmText(side / 1000) + ' km', pixelText: fmtPx(p, crs) };
  }
  /* the message when the area does not fit: area size, what fits, what to do */
  function tooBigText(e, area) {
    return 'Your area is ' + PV.stac.sizeText(area) + '. With ' + plural(e.nb, 'band') + ' at ' + e.pixelText + ' the page can hold about ' + (e.limitText || 'a smaller area') + '. Draw a smaller area or choose fewer bands.';
  }
  const tooSmallText = 'Your area is smaller than ' + MIN_PX + ' pixels across. Draw a larger area.';

  /* The source block written to the project file: everything needed to build the same raster again, without a search.
     Opens the header of every chosen band (signing them when needed) to take the grid from the files themselves. */
  async function plan(src, it, sel, area, o) {
    o = o || {};
    opened.clear();
    const f = it.f, code = PV.stac.epsgOf(f, sel[0].asset), crs = code ? PV.stac.crsFor(code) : null;
    if (!crs) throw fail('This image uses a coordinate system the page does not know' + (code ? ' (EPSG:' + code + ')' : '') + '. Pick another image.', 'crs');
    /* scale, offset and NoData of each band with their source: the product metadata of the scene, else the STAC item (js/stac.js) */
    const vals = await PV.stac.bandValues(src, f, sel, { signal: o.signal });
    stop(o.signal);
    const bands = sel.map((b, i) => {
      const v = vals.bands[i];
      return Object.assign({ name: b.name, asset: b.asset, href: cleanHref(f.assets[b.asset].href), index: b.index || 0, native_pixel: null,
        nodata: v.nodata != null ? v.nodata : null, scale: v.scale != null ? v.scale : null, offset: v.offset != null ? v.offset : null }, v.source ? { scale_source: v.source } : {});
    });
    let done = 0;
    const heads = await pool(bands, async (b) => {
      const h = await openBand(b.href, b.name, src.signing, o.signal);
      done++; if (o.onProgress) o.onProgress('Opening band ' + done + ' of ' + bands.length, done / bands.length * 0.25);
      return h;
    });
    stop(o.signal);
    heads.forEach((h, i) => { bands[i].native_pixel = +Math.abs(h.res[0]).toPrecision(12); headerScale(bands[i], h); });
    /* the grid snaps to the coarsest band, so every band has a window of whole pixels (one 20 m pixel = 2 x 2 at 10 m) */
    let ci = 0; heads.forEach((h, i) => { if (Math.abs(h.res[0]) > Math.abs(heads[ci].res[0])) ci = i; });
    const hc = heads[ci], rc = Math.abs(hc.res[0]), ox = hc.origin[0], oy = hc.origin[1];
    const p = o.pixel || Math.min.apply(null, heads.map((h) => Math.abs(h.res[0])));
    let [ax0, ay0, ax1, ay1] = areaIn(crs, area);
    ax0 = Math.max(ax0, ox); ax1 = Math.min(ax1, ox + rc * hc.w); ay1 = Math.min(ay1, oy); ay0 = Math.max(ay0, oy - rc * hc.h);   // inside the file
    if (!(ax1 > ax0 && ay1 > ay0)) throw fail('No image covers all of your area. Draw a smaller area, or show the images that cover part of it.', 'outside');
    const x0 = ox + Math.floor((ax0 - ox) / rc + 1e-9) * rc, x1 = ox + Math.ceil((ax1 - ox) / rc - 1e-9) * rc;
    const yt = oy - Math.floor((oy - ay1) / rc + 1e-9) * rc, yb = oy - Math.ceil((oy - ay0) / rc - 1e-9) * rc;
    const W = Math.round((x1 - x0) / p), H = Math.round((yt - yb) / p);
    const bytes = Math.max.apply(null, heads.map((h) => (h.img.fileDirectory.BitsPerSample || [16])[0] / 8));
    const e = { nb: bands.length, pixelText: fmtPx(p, crs), limitText: crs.units === 'degree' ? '' : PV.stac.kmText(Math.sqrt(BUDGET / (bands.length * bytes)) * p / 1000) + ' × ' + PV.stac.kmText(Math.sqrt(BUDGET / (bands.length * bytes)) * p / 1000) + ' km' };
    if (W * H * bands.length * bytes > BUDGET) throw fail(tooBigText(e, area), 'big');
    if (Math.min(W, H) < MIN_PX) throw fail(tooSmallText, 'small');
    const mixed = bands.some((b) => b.native_pixel > p * (1 + 1e-9)), finer = bands.some((b) => b.native_pixel < p * (1 - 1e-9));
    const p0 = f.properties || {}, wm = PV.water && PV.water.entry(src, f, bands.map((b) => b.name));
    return Object.assign({
      kind: 'stac', api: src.api, provider: src.provider, collection: src.collection, title: src.title, item: f.id,
      datetime: it.datetime || null, platform: it.platform || src.short, cloud_cover: it.cloud, signing: src.signing,
      grid: { crs: 'EPSG:' + crs.code, origin: [x0, yt], pixel: p, width: W, height: H },
      pixel_is_point: 'as-gdal',                 // PixelIsPoint files placed as GDAL places them; a block without it (0.3.0) keeps their tie point
      area_lonlat: area.map((v) => +v.toFixed(6)),
      resampling: mixed ? (o.resampling === 'bilinear' ? 'bilinear' : 'nearest') : 'none', downsampling: finer ? 'average' : 'none',
      bands, licence: src.licence, credit: src.credit((it.datetime || p0.datetime || '').slice(0, 4)),
      values: vals.info                          // where the scale and offset of the bands were read (also the mark of a block of 0.5.0 or later)
    }, wm ? { water_mask: wm } : {}, vals.info.processing_baseline ? { processing_baseline: vals.info.processing_baseline } : {});   // water_mask: js/water.js; its checksum comes with the pixels
  }
  /* a band whose scale nobody stated so far: SCALE and OFFSET in the GDAL metadata of its file, when it has them */
  function headerScale(b, h) {
    if (b.scale != null || !h || !h.img || !h.img.getGDALMetadata) return;
    try {
      const md = h.img.getGDALMetadata(b.index || 0) || {}, sc = parseFloat(md.SCALE), of = parseFloat(md.OFFSET);
      if (Number.isFinite(sc) || Number.isFinite(of)) { b.scale = Number.isFinite(sc) ? sc : 1; b.offset = Number.isFinite(of) ? of : 0; b.scale_source = 'GeoTIFF metadata'; }
    } catch (e) { /* no metadata: read as stored */ }
  }

  /* run fn on every element, at most PARALLEL at a time, keeping the order of the results */
  async function pool(list, fn) {
    const out = new Array(list.length); let next = 0;
    const lane = async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); } };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length) }, lane));
    return out;
  }

  /* ---------------- resampling onto the grid (pixel centres aligned) ---------------- */
  function resampleBand(src, sw, sh, win, map, W, H, mode, nd, outNd, Ctor) {
    const out = new Ctor(W * H), isInt = !(out instanceof Float32Array || out instanceof Float64Array);
    const bad = (v) => v !== v || (nd != null && v === nd);
    const put = outNd != null ? outNd : (isInt ? 0 : NaN);
    const at = (c, r) => (c < 0 || r < 0 || c >= sw || r >= sh ? NaN : src[r * sw + c]);
    if (mode === 'average') {
      const k = map.k;
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        let s = 0, n = 0;
        const c0 = map.a0 + i * k - win[0], r0 = map.b0 + j * k - win[1];
        for (let r = r0; r < r0 + k; r++) for (let c = c0; c < c0 + k; c++) { const v = at(c, r); if (!bad(v)) { s += v; n++; } }
        out[j * W + i] = n ? (isInt ? Math.round(s / n) : s / n) : put;
      }
      return out;
    }
    const U = new Float64Array(W), V = new Float64Array(H);
    for (let i = 0; i < W; i++) U[i] = map.u0 + i * map.du - win[0];
    for (let j = 0; j < H; j++) V[j] = map.v0 + j * map.dv - win[1];
    if (mode === 'bilinear') {
      for (let j = 0; j < H; j++) {
        const v = V[j], r = Math.floor(v), fv = v - r;
        for (let i = 0; i < W; i++) {
          const u = U[i], c = Math.floor(u), fu = u - c;
          const a = at(c, r), b = at(c + 1, r), cc = at(c, r + 1), d = at(c + 1, r + 1);
          const wa = (1 - fu) * (1 - fv), wb = fu * (1 - fv), wc = (1 - fu) * fv, wd = fu * fv;
          if ((wa > 0 && bad(a)) || (wb > 0 && bad(b)) || (wc > 0 && bad(cc)) || (wd > 0 && bad(d))) { out[j * W + i] = put; continue; }
          const val = (wa > 0 ? wa * a : 0) + (wb > 0 ? wb * b : 0) + (wc > 0 ? wc * cc : 0) + (wd > 0 ? wd * d : 0);
          out[j * W + i] = isInt ? Math.round(val) : val;
        }
      }
      return out;
    }
    /* nearest (also the copy at the same resolution, where every centre falls on a source centre) */
    const C = new Int32Array(W), R = new Int32Array(H);
    for (let i = 0; i < W; i++) C[i] = Math.floor(U[i] + 0.5);
    for (let j = 0; j < H; j++) R[j] = Math.floor(V[j] + 0.5);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const v = at(C[i], R[j]);
      out[j * W + i] = bad(v) ? put : v;
    }
    return out;
  }

  /* ---------------- the raster in memory ---------------- */
  /* read like a GeoTIFFImage: window (outside the image takes fillValue), samples, and width/height with nearest
     sampling at pixel centres */
  function memImg(bands, w, h, nd) {
    return {
      getWidth: () => w, getHeight: () => h, getTileWidth: () => 256, getTileHeight: () => 256, getSamplesPerPixel: () => bands.length,
      readRasters: async (o) => {
        o = o || {};
        const win = o.window || [0, 0, w, h], ww = win[2] - win[0], wh = win[3] - win[1];
        const ow = o.width || ww, oh = o.height || wh, samples = o.samples || bands.map((_, i) => i);
        const fill = o.fillValue != null ? o.fillValue : nd != null ? nd : 0;
        const cx = new Int32Array(ow), cy = new Int32Array(oh);
        for (let x = 0; x < ow; x++) cx[x] = win[0] + (ow === ww ? x : Math.floor(((x + 0.5) * ww) / ow));
        for (let y = 0; y < oh; y++) cy[y] = win[1] + (oh === wh ? y : Math.floor(((y + 0.5) * wh) / oh));
        const out = samples.map((s) => {
          const a = bands[s], r = new a.constructor(ow * oh);
          for (let y = 0; y < oh; y++) {
            const sy = cy[y], row = sy * w;
            for (let x = 0; x < ow; x++) { const sx = cx[x]; r[y * ow + x] = sy < 0 || sy >= h || sx < 0 || sx >= w ? fill : a[row + sx]; }
          }
          return r;
        });
        out.width = ow; out.height = oh;
        return out;
      }
    };
  }
  /* the next overview: mean of each 2 x 2 block, NoData only when all four are NoData */
  function halve(bands, w, h, nd) {
    const w2 = Math.ceil(w / 2), h2 = Math.ceil(h / 2);
    const out = bands.map((a) => {
      const o = new a.constructor(w2 * h2), isInt = !(o instanceof Float32Array || o instanceof Float64Array);
      for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
        let s = 0, n = 0;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          const sx = 2 * x + dx, sy = 2 * y + dy; if (sx >= w || sy >= h) continue;
          const v = a[sy * w + sx]; if (v !== v || (nd != null && v === nd)) continue; s += v; n++;
        }
        o[y * w2 + x] = n ? (isInt ? Math.round(s / n) : s / n) : (nd != null ? nd : (isInt ? 0 : NaN));
      }
      return o;
    });
    return { bands: out, w: w2, h: h2 };
  }
  const DTYPE = (a) => (a instanceof Uint8Array ? 'UInt8' : a instanceof Int8Array ? 'Int8' : a instanceof Uint16Array ? 'UInt16' : a instanceof Int16Array ? 'Int16' :
    a instanceof Uint32Array ? 'UInt32' : a instanceof Int32Array ? 'Int32' : a instanceof Float64Array ? 'Float64' : 'Float32');
  /* SHA-256 of the pixels: one digest per band (its bytes, little-endian as stored), then a digest of the list */
  async function contentSha(bands) {
    const parts = [];
    for (const a of bands) parts.push(await PV.sha256(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)));
    return PV.sha256(new TextEncoder().encode('pv-content-1|' + parts.join(',')));
  }
  const nameOf = (blk) => {
    const s = PV.stac.sourceOf(blk), nb = blk.bands.length + (blk.elevation ? blk.elevation.bands.length : 0);
    return (blk.platform || (s && s.short) || 'Image') + (blk.datetime && (!s || s.dates) ? ' ' + blk.datetime.slice(0, 10) : '') + ' (' + plural(nb, 'band') + ')';
  };

  /* Build the raster from a source block (a new plan, or the block of a project file). o: {signal, onProgress} */
  async function build(blk, o) {
    o = o || {};
    const g = blk.grid, code = +String(g.crs).replace(/^EPSG:/i, ''), crs = PV.stac.crsFor(code, 'from the catalogue');
    if (!crs) throw fail('This image uses a coordinate system the page does not know (' + g.crs + ').', 'crs');
    const W = g.width, H = g.height, p = g.pixel, x0 = g.origin[0], yt = g.origin[1];
    if (W * H * blk.bands.length * 4 > BUDGET * 2.5) throw fail('Not enough memory for this area. Draw a smaller area or choose fewer bands.', 'memory');
    const outNd = blk.bands.map((b) => b.nodata).find((v) => v != null);
    let done = 0;
    let arrays;
    try {
      arrays = await pool(blk.bands, async (b) => {
        const kk = [b.href, b.index || 0, b.nodata, JSON.stringify(g), blk.resampling, blk.downsampling, blk.pixel_is_point || ''].join('|');
        if (kept.has(kk)) { done++; return kept.get(kk); }
        stop(o.signal);
        const h = await openBand(b.href, b.name, blk.signing, o.signal);
        stop(o.signal);
        const r = Math.abs(h.res[0]), ry = Math.abs(h.res[1]);
        if (b.native_pixel && Math.abs(r - b.native_pixel) > 1e-6 * r) throw fail('The image differs from the one the project was set up with (the provider changed the file). Ask the coordinator.', 'changed');
        const nd = b.nodata != null ? b.nodata : h.nodata;
        const ho = blk.pixel_is_point === 'as-gdal' ? h.origin : h.tie;   // the same pixels as when the block was made
        let mode, map, win;
        if (r < p * (1 - 1e-9)) {                     // finer than the grid: mean of k x k
          const k = Math.round(p / r), a0 = Math.round((x0 - ho[0]) / r), b0 = Math.round((ho[1] - yt) / ry);
          mode = 'average'; map = { k, a0, b0 }; win = [a0, b0, a0 + W * k, b0 + H * k];
        } else {
          mode = r > p * (1 + 1e-9) ? (blk.resampling === 'bilinear' ? 'bilinear' : 'nearest') : 'nearest';
          map = { u0: (x0 + 0.5 * p - ho[0]) / r - 0.5, du: p / r, v0: (ho[1] - (yt - 0.5 * p)) / ry - 0.5, dv: p / ry };
          const uL = map.u0, uR = map.u0 + (W - 1) * map.du, vT = map.v0, vB = map.v0 + (H - 1) * map.dv;
          win = [Math.floor(uL) - 1, Math.floor(vT) - 1, Math.ceil(uR) + 2, Math.ceil(vB) + 2];
        }
        let d;
        try { d = await h.img.readRasters({ window: win, samples: [b.index || 0], interleave: false, fillValue: nd != null ? nd : 0, signal: o.signal }); }
        catch (e) {
          if ((e && e.name === 'AbortError') || (o.signal && o.signal.aborted)) throw new DOMException('Stopped', 'AbortError');
          if (e instanceof RangeError) throw e;
          throw fail(navigator.onLine === false ? 'You are offline. Finding imagery needs the internet.' : 'Band ' + b.name + ' could not be read. Try again; the bands already read are kept.', 'band');
        }
        const a = d[0];
        stop(o.signal);
        const Ctor = a.constructor;
        const res = resampleBand(a, win[2] - win[0], win[3] - win[1], win, map, W, H, mode, nd, outNd != null ? outNd : nd, Ctor);
        kept.set(kk, res);
        done++; if (o.onProgress) o.onProgress('Reading band ' + done + ' of ' + blk.bands.length, 0.25 + 0.65 * done / blk.bands.length);
        return res;
      });
    } catch (e) {
      if (e && e.name === 'AbortError') { opened.clear(); kept.clear(); throw e; }
      if (e instanceof RangeError) throw fail('Not enough memory for this area. Draw a smaller area or choose fewer bands.', 'memory');
      throw e;
    }
    /* elevation added to the image (js/elevation.js): its bands are read again from the files of the block, on this grid */
    const el = blk.elevation ? await PV.elevation.read(blk.elevation, { crs, W, H, origin: [x0, yt], res: [p, -p], px: p }, o) : null;
    let wet = null;
    if (blk.water_mask && PV.water) { if (o.onProgress) o.onProgress('Reading the water mask', 0.9); wet = await waterOf(blk, o); stop(o.signal); blk = Object.assign({}, blk, { water_mask: wet.entry }); }
    const R = await assemble(blk, arrays, outNd, el, crs, o);
    if (wet && wet.got) PV.water.attach(R, wet.got.data, Object.assign(PV.water.infoOf(blk, wet.entry, 'image'), { sha256: wet.got.sha256, water_pixels: wet.got.water_pixels }), blk.bands.length);
    return R;
  }
  /* the water mask of a scene (js/water.js) on the grid of its block, nearest neighbour: {entry, got} */
  const waterOf = (blk, o) => PV.water.fetchMask(blk.water_mask, async (signal) => {
    const e = blk.water_mask, g = blk.grid, W = g.width, H = g.height, p = g.pixel, h = await openBand(e.href, 'water mask', blk.signing, signal), r = Math.abs(h.res[0]), ry = Math.abs(h.res[1]);
    const map = { u0: (g.origin[0] + 0.5 * p - h.origin[0]) / r - 0.5, du: p / r, v0: (h.origin[1] - (g.origin[1] - 0.5 * p)) / ry - 0.5, dv: p / ry };
    const win = [Math.floor(map.u0) - 1, Math.floor(map.v0) - 1, Math.ceil(map.u0 + (W - 1) * map.du) + 2, Math.ceil(map.v0 + (H - 1) * map.dv) + 2];
    const d = await h.img.readRasters({ window: win, samples: [0], interleave: false, fillValue: 0, signal });
    return { data: resampleBand(PV.water.bitsOf(d[0], e), win[2] - win[0], win[3] - win[1], win, map, W, H, 'nearest', null, 0, Uint8Array), w: W, h: H };
  }, o && o.signal);
  /* the raster in memory from the pixels of its bands. el: the elevation bands to join to them ({arrays, sha}), or null */
  async function assemble(blk, arrays, outNd, el, crs, o) {
    const g = blk.grid, W = g.width, H = g.height, p = g.pixel, x0 = g.origin[0], yt = g.origin[1];
    /* one data type for the raster: the bands' own when they agree, else Float32 */
    if (arrays.some((a) => a.constructor !== arrays[0].constructor)) arrays = arrays.map((a) => Float32Array.from(a));
    if (o.onProgress) o.onProgress('Checking the pixels', 0.92);
    let sha = await contentSha(arrays);
    if (el) {
      /* the raster becomes 32 bit floating point with NaN as NoData, because a height of 0 m is a value: the NoData of the
         image goes to NaN, and so do the heights where every band of the image is NoData. The project keeps the checksum of
         the image alone, of the elevation as read, and of the whole: the first two decide whether it is the same image,
         since the last digit of a fitted height can differ from browser to browser */
      if ((W * H * (arrays.length + el.arrays.length)) * 4 > BUDGET * 2.5) throw fail('Not enough memory for the elevation. Load a smaller area or choose fewer bands.', 'memory');
      const E = Object.assign({}, blk.elevation), same = E.image_sha256 === sha && E.pixels_sha256 === el.sha, was = E.content_sha256;
      Object.assign(E, { image: { dtype: DTYPE(arrays[0]), nodata: outNd != null && outNd === outNd ? outNd : null }, image_sha256: sha, pixels_sha256: el.sha });
      const n = W * H, seen = new Uint8Array(n), main = arrays.map((a) => { const f = new Float32Array(n); for (let i = 0; i < n; i++) { const v = a[i]; if (v !== v || v === outNd) f[i] = NaN; else { f[i] = v; seen[i] = 1; } } return f; });
      let valid = 0, high = 0; const first = el.arrays[0];
      for (let i = 0; i < n; i++) { if (!seen[i]) { for (const a of el.arrays) a[i] = NaN; continue; } valid++; if (first[i] === first[i]) high++; }
      if (valid && !high) throw fail((PV.elevation.source(E.id) || {}).none || 'There are no heights in this area.', 'none');
      E.with_height = valid ? +(high / valid).toFixed(4) : null;   // the share of the valid pixels of the image that have a height
      arrays = main.concat(el.arrays); outNd = NaN;
      sha = await contentSha(arrays);
      if (same && was) sha = was; else E.content_sha256 = sha;
      blk = Object.assign({}, blk, { elevation: E });
    }
    const ovr = [];
    let lv = { bands: arrays, w: W, h: H };
    while (Math.max(lv.w, lv.h) > OVR_STOP) { lv = halve(lv.bands, lv.w, lv.h, outNd); ovr.push({ img: memImg(lv.bands, lv.w, lv.h, outNd), factor: W / lv.w }); }
    opened.clear(); kept.clear();
    /* a block made before 0.5.0 for a source whose items state no scale: the numbers are read now (js/stac.js) */
    if (PV.stac.completeValues) blk = await PV.stac.completeValues(blk, { signal: o.signal });
    const dtype = DTYPE(arrays[0]), nodata = outNd != null ? outNd : null;
    const R = {
      name: nameOf(blk), size: null, isFile: false, virtual: true, tiff: null, img: memImg(arrays, W, H, nodata), ovr, W, H, nb: arrays.length,
      names: blk.bands.concat(blk.elevation ? blk.elevation.bands : []).map((b) => b.name), nodata, dtype, isFloat: dtype.startsWith('Float'), tiled: true, tileW: 256, tileH: 256, compression: 'held in memory',
      origin: [x0, yt], res: [p, -p], rotated: false, px: p, py: p, crs, bbox: [x0, yt - H * p, x0 + W * p, yt], blob: null,
      source: Object.assign({}, blk, { loaded_utc: new Date().toISOString() }), contentSha: sha, bytes: arrays.reduce((s, a) => s + a.byteLength, 0)
    };
    R.nodataText = PV.raster.nodataText(nodata, dtype);
    R.fill = nodata != null ? nodata : (R.isFloat ? NaN : 0);
    R.fingerprint = [R.W, R.H, R.nb, R.dtype, x0.toFixed(4), yt.toFixed(4), R.px.toPrecision(8)].join('|');
    return R;
  }

  /* the same image with the elevation of the block el (js/elevation.js, plan), or without any (el null). The image is not
     read again: its bands are taken from memory, in the type and with the NoData they were read with */
  async function withElevation(R, el, o) {
    const blk = Object.assign({}, R.source), n = blk.bands.length, old = blk.elevation;
    const d = await R.img.readRasters({ samples: Array.from({ length: n }, (_, i) => i), interleave: false });
    let arrays = Array.from(d), nd = R.nodata;
    if (old && old.image) {
      const T = { UInt8: Uint8Array, Int8: Int8Array, UInt16: Uint16Array, Int16: Int16Array, UInt32: Uint32Array, Int32: Int32Array, Float64: Float64Array }[old.image.dtype] || Float32Array, was = old.image.nodata, put = was != null ? was : /^Float/.test(old.image.dtype) ? NaN : 0;
      arrays = arrays.map((a) => { const t = new T(a.length); for (let i = 0; i < a.length; i++) t[i] = a[i] === a[i] ? a[i] : put; return t; });
      nd = was;
    }
    if (el) blk.elevation = el; else delete blk.elevation;
    const crs = PV.stac.crsFor(+String(blk.grid.crs).replace(/^EPSG:/i, ''), 'from the catalogue');
    const got = el ? await PV.elevation.read(el, PV.elevation.gridOf(R), o) : null, when = blk.loaded_utc;
    const R2 = await assemble(blk, arrays, nd != null ? nd : undefined, got, crs, o || {});
    if (when) R2.source.loaded_utc = when;                  // the moment the image was read
    if (R.water && R.water.full) PV.water.attach(R2, R.water.full, R.water.masks[0], n);   // the same water mask (js/water.js)
    return R2;
  }

  PV.vraster = { withElevation, estimate, plan, build, waterOf, tooBigText, tooSmallText, BUDGET, MIN_PX, _resampleBand: resampleBand, _memImg: memImg, _opened: opened, fmtPx, headerScale };
})();
