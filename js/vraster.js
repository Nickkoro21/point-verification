/* Point Verification: a satellite image read once into memory, with the interface of PV.raster.open(). AGPL-3.0-or-later
   Every band of the scene is a separate Cloud-Optimised GeoTIFF. The window of the user's area is read from each one
   at its own (native) resolution and put on one common grid by the page's own code, with pixel centres aligned:
   geotiff.js resampling shifts nearest by one output pixel and bilinear by a quarter of an input pixel. Then labelling
   needs no network, and a checksum of the pixels shows that every interpreter saw the same image.
     nearest   output pixel takes the source pixel its centre falls in (20 m to 10 m: an exact 2 x 2 copy)
     bilinear  weighted mean of the four source pixels around the centre; NoData if any of them is NoData
     average   for a band finer than the grid (10 m bands on a 20 m grid): mean of the valid source pixels

   An image of several tiles (a mosaic, rule "pv-mosaic-1"). The source block lists the tiles in the order in which they
   fill a pixel (js/stac.js: the tile that covers most of the area, the other tiles of its day, then tiles of other dates,
   the nearest date first). The tiles are taken one after the other:
     1. the first band of the block decides: a pixel of the grid that no earlier tile has, and where this band of this
        tile has a value, belongs to this tile;
     2. every other band of that pixel is read from the same tile, also where it is NoData there. A pixel is one
        acquisition: bands of two dates are never mixed in it;
     3. the water mask of the pixel is the one of its tile.
   A tile on the grid of the image is read as a single scene is (nearest, bilinear or average, as the block says). A tile
   in another coordinate system (the next UTM zone) is put on the grid by nearest neighbour, with an exact transform of
   every pixel centre. Nothing here depends on the order in which the network answers, so the same block gives the same
   pixels and the same checksum for everyone. R.mosaic keeps which tile every pixel came from. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  /* How much the bands of an image may take in memory, at full size (the overviews add a third, the tile of every pixel
     and the water mask a byte per pixel each). By what the browser reports of the computer (navigator.deviceMemory, in
     Chrome and Edge): 160 MB under 8 GB or where nothing is reported (Firefox, Safari), 400 MB from 8 GB, 900 MB from
     16 GB. Large bands are read in strips and a few at a time (an image of one scene and an image of several tiles
     alike), so little more than the image itself is in memory while it is read.
     An image of a project is loaded only where the computer has the room for it (loadLimit): a browser that reports its
     memory, up to its own budget; one that reports nothing, up to the budget of 8 GB. */
  const BUDGET = 160e6, BUDGET_8GB = 400e6, BUDGET_16GB = 900e6, MIN_PX = 32, OVR_STOP = 256, PARALLEL = 4, READ_AT_ONCE = 96e6;
  const reported = () => (typeof navigator !== 'undefined' && navigator.deviceMemory > 0 ? navigator.deviceMemory : 0);
  const budget = () => (PV.vraster && PV.vraster._budget) || (reported() >= 16 ? BUDGET_16GB : reported() >= 8 ? BUDGET_8GB : BUDGET);
  const loadLimit = () => (PV.vraster && PV.vraster._budget) || (reported() ? budget() : BUDGET_8GB);
  /* the bytes that an image with elevation may take: its bands are 32 bit then. As much as an image of a project (at least 400 MB, as before 0.9.0) */
  const elevationRoom = () => Math.max(BUDGET * 2.5, loadLimit());
  /* the computer an image of so many bytes needs, in words; '' for an image of the usual size */
  const needs = (mem) => (mem > BUDGET_8GB ? '16 GB' : mem > BUDGET ? '8 GB' : '');
  /* whose limit the budget is, in words: of the computer where the browser reports its memory, else of the browser */
  const where = () => (reported() ? 'on this computer' : 'in this browser');
  const MOSAIC_RULE = 'pv-mosaic-1', NONE = 255, MAX_TILES = 16;
  const fail = (m, c) => PV.stac.fail(m, c);
  const stop = (signal) => { if (signal && signal.aborted) throw new DOMException('Stopped', 'AbortError'); };

  /* ---------------- reading one band file ---------------- */
  const opened = new Map();          // unsigned href -> {img, url}; kept for the plan that is being built
  const kept = new Map();            // bands already read onto a grid, kept when another band fails, so a new try reads only the rest
  const begun = new Map();           // files read in part when the reading failed: {arrays, row}, so a new try goes on from that row of the grid
  const opening = new Map();         // href -> {p, signal}: a file that is being opened, so that bands lying in one file open it once
  let keptTiles = null;              // the same for an image of several tiles: the tiles read whole before a later one failed (mosaicArrays)
  /* what is kept goes: after Cancel, when the panel is closed, and when another image is read */
  const forget = () => { opened.clear(); kept.clear(); begun.clear(); keptTiles = null; };
  /* why a band could not be read; net: its file (js/raster.js, remote), which knows when the network gave no bytes;
     keeps: what a new try finds already read. The bands, for an image of one scene; for an image of several tiles the
     tiles read whole ('tiles'), or nothing while none is ('none'); for bands that lie in one file (name: their names) the
     part of it that was read ('part'): the sentence never promises what is not there */
  const unread = (name, net, keeps) => {
    const many = Array.isArray(name) && name.length > 1, names = many ? 'ands ' + name.slice(0, -1).join(', ') + ' and ' + name[name.length - 1] : 'and ' + name;
    const again = ' Try again' + (keeps === 'none' ? '.' : keeps === 'part' ? '; the part already read is kept.' : '; the ' + (keeps === 'tiles' ? 'tiles' : 'bands') + ' already read are kept.');
    return net && net.silent ? fail(PV.raster.NOTHING + ' for b' + names + '.' + again, 'empty') : fail('B' + names + ' could not be read.' + again, 'band');
  };
  /* The progress line of the plan or the build that runs. While a file waits for the network (js/raster.js, remote, bulk) it
     says so in place of what is read, and goes back to that when the bytes come again. Several requests wait at once: the line
     follows the one that is furthest (k), so that its count does not jump back and forth */
  let line = null;
  function told(o) {
    const l = (line = { msg: '', f: 0, k: 0, say: o.onProgress || (() => {}) });
    return Object.assign({}, o, { onProgress: (m, f) => { l.msg = m; l.f = f; l.k = 0; l.say(m, f); } });
  }
  const waits = (w) => { if (!line || (w && w.k <= line.k)) return; line.k = w ? w.k : 0; line.say(w ? (w.offline ? 'This computer is offline.' : 'No answer from the server.') + ' Trying again in ' + Math.max(1, Math.round(w.ms / 1000)) + ' s (' + w.k + ' of ' + w.of + ')' : line.msg || 'Reading the image', line.f); };
  /* open the file of a band: sign it when needed, ask once more with a new token when access is refused */
  async function openBand(href, name, signing, signal, keeps) {
    if (opened.has(href)) return opened.get(href);
    const now = opening.get(href); if (now && now.signal === signal) return now.p;
    const me = { signal, p: openFile(href, name, signing, signal, keeps) };
    opening.set(href, me);
    try { return await me.p; } finally { if (opening.get(href) === me) opening.delete(href); }
  }
  async function openFile(href, name, signing, signal, keeps) {
    const key = href, bulk = name !== MASK;                    // an image without its water mask is still an image: no long wait for the mask
    const at = (u) => { const n = PV.raster.remote(u, bulk); n.onWait = waits; return n; };
    let url = signing ? await PV.stac.sign(href) : href;
    let net = at(url), st = await net.probe(signal);
    if ((st === 403 || st === 409) && signing) { url = await PV.stac.sign(href, url); net = at(url); st = await net.probe(signal); }
    if (st === 403 || st === 409 || st === 401) throw fail('This image cannot be read right now (access refused). Pick another image.', 'access');
    if (navigator.onLine === false) throw fail('You are offline. Finding imagery needs the internet.', 'offline');
    if (!st || st >= 400) throw unread(name, net, keeps);
    if (signing) net.renew = (u) => PV.stac.sign(href, u);     // a token that runs out while the pixels are read
    let img;
    try { img = await (await net.open(signal)).getImage(0); }
    catch (e) { if (e && e.name === 'AbortError') throw e; throw unread(name, net, keeps); }
    stop(signal);
    if (img.fileDirectory.Compression === 50000) throw fail('This image uses a compression the page cannot read yet (ZSTD). Pick another image.', 'zstd');
    /* origin: the corner as GDAL places it (a PixelIsPoint file, as Landsat C2 and the Copernicus DEM, half a pixel up
       and left of its tie point); tie: the tie point as stored, which projects made before 0.4.0 used */
    const o = { img, net, origin: PV.raster.originOf(img), tie: img.getOrigin(), res: img.getResolution(), w: img.getWidth(), h: img.getHeight(), nodata: img.getGDALNoData() };
    opened.set(key, o);
    return o;
  }
  const MASK = 'water mask';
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
      dl += (Math.ceil(wn / t) + 1) * (Math.ceil(hn / t) + 1) * t * t * PV.stac.bytesOf(f, b) * 0.5;   // whole tiles, about half size after compression (measured: 290 MB read for 4 Sentinel-2 bands of 40 million pixels over Lesvos, 293 MB by this estimate)
    });
    /* the water mask read with it (js/water.js): classes pack to about a tenth; one byte per pixel in memory */
    const wm = src.water && PV.water && PV.water.wanted(sel.map((b) => b.name)) ? src.water : null;
    if (wm) { const t = src.tile || 512; dl += (Math.ceil(W * p / wm.px / t) + 1) * (Math.ceil(H * p / wm.px / t) + 1) * t * t * wm.bytes * 0.1; }
    const nt = it.tiles ? it.tiles.length : 1;
    if (nt > 1) dl *= 1 + 0.1 * (nt - 1);                       // tiles overlap, and each is read for a box around its part
    return { W, H, crs, pixel: p, mem, mask: wm ? W * H : 0, dl, nb: sel.length, tiles: nt, fits: mem <= budget(), small: Math.min(W, H) < MIN_PX, needs: needs(mem),
      limitText: crs.units === 'degree' ? '' : km2Fit(sel.length, bytes, p), pixelText: fmtPx(p, crs) };
  }
  /* the ground that fits with so many bands at a pixel size: an area, because the limit is a number of pixels */
  const km2Fit = (nb, bytes, p) => { const v = budget() / (nb * bytes) * p * p / 1e6; return PV.stac.km2Text(v >= 100 ? Math.floor(v / 10) * 10 : v); };
  const mbText = (b) => (b >= 1e6 ? Math.max(1, Math.round(b / 1e6)).toLocaleString('en') + ' MB' : 'less than 1 MB');
  /* the message when the area does not fit: area size, what fits, what to do */
  function tooBigText(e, area) {
    return 'Your area is ' + PV.stac.sizeText(area) + ', ' + PV.stac.km2Text(PV.stac.km2Of(area)) + '. With ' + plural(e.nb, 'band') + ' at ' + e.pixelText + ' the page can hold about ' + (e.limitText || 'a smaller area') + '. Draw a smaller area, choose fewer bands or a larger pixel size.';
  }
  const tooSmallText = 'Your area is smaller than ' + MIN_PX + ' pixels across. Draw a larger area.';

  /* The source block written to the project file: everything needed to build the same raster again, without a search.
     Opens the header of every chosen band (signing them when needed) to take the grid from the files themselves. */
  async function plan(src, it, sel, area, o) {
    o = told(o || {});
    opened.clear();
    const f = it.f, code = PV.stac.epsgOf(f, sel[0].asset), crs = code ? PV.stac.crsFor(code) : null;
    if (!crs) throw fail('This image uses a coordinate system the page does not know' + (code ? ' (EPSG:' + code + ')' : '') + '. Pick another image.', 'crs');
    const tiles = it.tiles && it.tiles.length > 1 ? it.tiles : null, nt = tiles ? tiles.length : 1;   // an image of several tiles (js/stac.js, mosaics)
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
      const h = await openBand(b.href, b.name, src.signing, o.signal, tiles ? 'none' : '');   // of several tiles nothing is read yet
      done++; if (o.onProgress) o.onProgress(tiles ? 'Opening the files of tile 1 of ' + nt : 'Opening band ' + done + ' of ' + bands.length, done / (bands.length * nt) * 0.25);
      return h;
    });
    stop(o.signal);
    heads.forEach((h, i) => { bands[i].native_pixel = +Math.abs(h.res[0]).toPrecision(12); headerScale(bands[i], h); });
    /* the grid snaps to the coarsest band, so every band has a window of whole pixels (one 20 m pixel = 2 x 2 at 10 m) */
    let ci = 0; heads.forEach((h, i) => { if (Math.abs(h.res[0]) > Math.abs(heads[ci].res[0])) ci = i; });
    const hc = heads[ci], rc = Math.abs(hc.res[0]), ox = hc.origin[0], oy = hc.origin[1];
    const p = o.pixel || Math.min.apply(null, heads.map((h) => Math.abs(h.res[0])));
    /* the other tiles: the same bands of each, their values stored the same way, their files opened */
    const more = [], ext = [[ox, oy - rc * hc.h, ox + rc * hc.w, oy]];
    if (tiles) for (let k = 1; k < nt; k++) {
      const t = tiles[k], tf = t.f, tcode = PV.stac.epsgOf(tf, sel[0].asset), tcrs = tcode ? PV.stac.crsFor(tcode) : null;
      if (!tcrs) throw fail('A tile of this image uses a coordinate system the page does not know' + (tcode ? ' (EPSG:' + tcode + ')' : '') + '. Pick another image.', 'crs');
      const tv = await PV.stac.bandValues(src, tf, sel, { signal: o.signal });
      stop(o.signal);
      const hrefs = sel.map((b) => cleanHref(tf.assets[b.asset].href));
      const th = await pool(hrefs, async (h, i) => {
        const hd = await openBand(h, bands[i].name, src.signing, o.signal, 'none');
        done++; if (o.onProgress) o.onProgress('Opening the files of tile ' + (k + 1) + ' of ' + nt, done / (bands.length * nt) * 0.25);
        return hd;
      });
      stop(o.signal);
      bands.forEach((b, i) => {
        const v = tv.bands[i], probe = { scale: v.scale != null ? v.scale : null, offset: v.offset != null ? v.offset : null, index: b.index };
        headerScale(probe, th[i]);
        /* one pixel size, scale and offset for a band of the image: a tile that stores it another way cannot be part of it */
        if (Math.abs(Math.abs(th[i].res[0]) - b.native_pixel) > 1e-6 * b.native_pixel)
          throw fail('The tiles of this image do not have the same pixel size in band ' + b.name + ', so they cannot be put together. Pick another image.', 'values');
        if (!sameNum(probe.scale, b.scale) || !sameNum(probe.offset, b.offset))
          throw fail('The tiles of this image do not store their values in the same way (' + (t.date === it.date ? 'two tiles of ' + dayText(it.date) : 'the tiles of ' + dayText(t.date) + ' and of ' + dayText(it.date)) + ' come from two versions of the processing), so they cannot be put together. Pick another image.', 'values');
      });
      ext.push(extentIn(crs, tcrs, th[ci]));
      const wt = PV.water && PV.water.entry(src, tf, bands.map((b) => b.name));
      more.push(Object.assign({ item: tf.id, datetime: t.datetime || null, platform: t.platform || src.short, cloud_cover: t.cloud, crs: 'EPSG:' + tcrs.code, hrefs },
        it.parts && it.parts[k] && it.parts[k].fill ? { other_date: true } : {}, wt && wt.href ? { water: wt.href } : {}));
    }
    let [ax0, ay0, ax1, ay1] = areaIn(crs, area);
    /* inside the files: of the one scene, or of all the tiles together */
    ax0 = Math.max(ax0, Math.min.apply(null, ext.map((e) => e[0]))); ax1 = Math.min(ax1, Math.max.apply(null, ext.map((e) => e[2])));
    ay1 = Math.min(ay1, Math.max.apply(null, ext.map((e) => e[3]))); ay0 = Math.max(ay0, Math.min.apply(null, ext.map((e) => e[1])));
    if (!(ax1 > ax0 && ay1 > ay0)) throw fail('No image covers all of your area. Draw a smaller area, or show the images that cover part of it.', 'outside');
    const x0 = ox + Math.floor((ax0 - ox) / rc + 1e-9) * rc, x1 = ox + Math.ceil((ax1 - ox) / rc - 1e-9) * rc;
    const yt = oy - Math.floor((oy - ay1) / rc + 1e-9) * rc, yb = oy - Math.ceil((oy - ay0) / rc - 1e-9) * rc;
    const W = Math.round((x1 - x0) / p), H = Math.round((yt - yb) / p);
    const bytes = Math.max.apply(null, heads.map((h) => (h.img.fileDirectory.BitsPerSample || [16])[0] / 8));
    const e = { nb: bands.length, pixelText: fmtPx(p, crs), limitText: crs.units === 'degree' ? '' : km2Fit(bands.length, bytes, p) };
    if (W * H * bands.length * bytes > budget()) throw fail(tooBigText(e, area), 'big');
    if (Math.min(W, H) < MIN_PX) throw fail(tooSmallText, 'small');
    const mixed = bands.some((b) => b.native_pixel > p * (1 + 1e-9)), finer = bands.some((b) => b.native_pixel < p * (1 - 1e-9));
    const p0 = f.properties || {};
    let wm = PV.water && PV.water.entry(src, f, bands.map((b) => b.name));
    if (wm && wm.href && more.some((t) => !t.water)) wm = PV.water.gone(wm);   // a tile without the quality file: no mask for anyone, rather than a mask for a part
    const first = tiles ? Object.assign({ item: f.id, datetime: it.datetime || null, platform: it.platform || src.short, cloud_cover: tiles[0].cloud, crs: 'EPSG:' + crs.code, hrefs: bands.map((b) => b.href) }, wm && wm.href ? { water: wm.href } : {}) : null;
    return Object.assign({
      kind: 'stac', api: src.api, provider: src.provider, collection: src.collection, title: src.title, item: f.id,
      datetime: it.datetime || null, platform: it.platform || src.short, cloud_cover: tiles ? tiles[0].cloud : it.cloud, signing: src.signing,
      grid: { crs: 'EPSG:' + crs.code, origin: [x0, yt], pixel: p, width: W, height: H },
      pixel_is_point: 'as-gdal',                 // PixelIsPoint files placed as GDAL places them; a block without it (0.3.0) keeps their tie point
      area_lonlat: area.map((v) => +v.toFixed(6)),
      resampling: mixed ? (o.resampling === 'bilinear' ? 'bilinear' : 'nearest') : 'none', downsampling: finer ? 'average' : 'none',
      bands, licence: src.licence, credit: creditOf(src, [it.datetime || p0.datetime || ''].concat(more.map((t) => t.datetime || ''))),
      values: vals.info                          // where the scale and offset of the bands were read (also the mark of a block of 0.5.0 or later)
    }, tiles ? { mosaic: { rule: MOSAIC_RULE, decided_by: bands[0].name, tiles: [first].concat(more) } } : {},   // the tiles in the order in which they fill a pixel; their pixel counts come with the pixels
      wm ? { water_mask: wm } : {}, vals.info.processing_baseline ? { processing_baseline: vals.info.processing_baseline } : {});   // water_mask: js/water.js; its checksum comes with the pixels
  }
  const sameNum = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b)));
  /* the credit line of the source for the years of its tiles ("... data 2024, 2025") */
  const creditOf = (src, dts) => src.credit(Array.from(new Set(dts.map((d) => String(d).slice(0, 4)).filter(Boolean))).sort().join(', '));
  /* the box of a band file in the system of the grid (crs): its own box, or the box of its outline when the file is in
     another system (tcrs) */
  function extentIn(crs, tcrs, h) {
    const r = Math.abs(h.res[0]), ry = Math.abs(h.res[1]), b = [h.origin[0], h.origin[1] - ry * h.h, h.origin[0] + r * h.w, h.origin[1]];
    if (PV.crs.same(crs, tcrs)) return b;
    const tr = PV.crs.transformer(tcrs, crs), n = 32;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i <= n; i++) for (const [u, v] of [[i / n, 0], [i / n, 1], [0, i / n], [1, i / n]]) {
      const [x, y] = tr(b[0] + u * (b[2] - b[0]), b[1] + v * (b[3] - b[1]));
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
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
  async function pool(list, fn, lanes) {
    const out = new Array(list.length); let next = 0;
    const lane = async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); } };
    await Promise.all(Array.from({ length: Math.min(lanes || PARALLEL, list.length) }, lane));
    return out;
  }
  /* how many bands are read at the same time: four small ones, one large one. While a band is read its window is in
     memory twice (as stored, and on the grid); px: pixels of the window on the grid */
  const lanesFor = (px, bytes) => Math.max(1, Math.min(PARALLEL, Math.floor(READ_AT_ONCE / Math.max(1, 2 * px * (bytes || 2)))));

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
  /* the tiles of a block that gave pixels (all of them before the pixels are read) */
  const usedTiles = (blk) => (blk && blk.mosaic ? blk.mosaic.tiles.filter((t) => t.pixels == null || t.pixels > 0) : []);
  const nameOf = (blk) => {
    const s = PV.stac.sourceOf(blk), nb = blk.bands.length + (blk.elevation ? blk.elevation.bands.length : 0);
    return (blk.platform || (s && s.short) || 'Image') + (blk.datetime && (!s || s.dates) ? ' ' + blk.datetime.slice(0, 10) : '') + (blk.mosaic ? ', ' + plural(usedTiles(blk).length, 'tile') : '') + ' (' + plural(nb, 'band') + ')';
  };

  /* Build the raster from a source block (a new plan, or the block of a project file). o: {signal, onProgress} */
  async function build(blk, o) {
    o = told(o || {});
    const g = blk.grid, code = +String(g.crs).replace(/^EPSG:/i, ''), crs = PV.stac.crsFor(code, 'from the catalogue');
    if (!crs) throw fail('This image uses a coordinate system the page does not know (' + g.crs + ').', 'crs');
    const W = g.width, H = g.height, p = g.pixel, x0 = g.origin[0], yt = g.origin[1];
    if (!(W > 0 && H > 0)) throw fail('Not enough memory for this area. Draw a smaller area or choose fewer bands.', 'memory');
    /* an image larger than this computer has room for is not read at all: better a sentence than a tab that stops. The
       sizes are said as the size line of the panel says them: the bands, their overviews and the water mask. A browser
       that does not report the memory of the computer says so, and not that the computer is too small */
    const size = W * H * blk.bands.length * (((PV.stac.sourceOf(blk) || {}).bytes) || 2), mask = blk.water_mask ? W * H : 0, pc = needs(size / 1.25) || '8 GB';
    if (size > loadLimit() * 1.25) throw fail('This image needs about ' + mbText((size + mask) * 1.33) + ' of memory, ' + (reported() ? 'more than this computer has for it (the page uses up to ' + mbText((loadLimit() + mask) * 1.33) + ' here). It needs a computer with ' + pc + ' of memory or more.'
      : 'and this browser does not tell the page how much memory the computer has, so the page loads images up to ' + mbText((loadLimit() + mask) * 1.33) + ' here. On a computer with ' + pc + ' of memory or more, Chrome or Edge loads it.'), 'room');
    const outNd = blk.bands.map((b) => b.nodata).find((v) => v != null);
    if (keptTiles && !(blk.mosaic && keptTiles.key === tilesKey(blk))) keptTiles = null;   // kept for another image: its memory goes first
    let arrays, mos = null;
    if (blk.mosaic) { mos = await mosaicArrays(blk, crs, outNd, o); arrays = mos.arrays; blk = mos.blk; }
    else try { arrays = await sceneArrays(blk, crs, outNd, o); }
    catch (e) {
      if (e && e.name === 'AbortError') { forget(); throw e; }
      if (e instanceof RangeError) throw fail('Not enough memory for this area. Draw a smaller area or choose fewer bands.', 'memory');
      throw e;
    }
    /* elevation added to the image (js/elevation.js): its bands are read again from the files of the block, on this grid */
    const el = blk.elevation ? await PV.elevation.read(blk.elevation, { crs, W, H, origin: [x0, yt], res: [p, -p], px: p }, o) : null;
    let wet = null;
    if (blk.water_mask && PV.water) { if (o.onProgress) o.onProgress('Reading the water mask', 0.9); wet = await waterOf(blk, o, mos); stop(o.signal); blk = Object.assign({}, blk, { water_mask: wet.entry }); }
    const R = await assemble(blk, arrays, outNd, el, crs, o);
    if (wet && wet.got) PV.water.attach(R, wet.got.data, Object.assign(PV.water.infoOf(blk, wet.entry, 'image'), { sha256: wet.got.sha256, water_pixels: wet.got.water_pixels }), blk.bands.length);
    if (mos) R.mosaic = mosaicOf(R.source, mos.idx, W);      // which tile every pixel came from
    return R;
  }

  /* ---------------- an image of several tiles ---------------- */
  /* the tile of every pixel, for the labelling screen: at(col, row) gives the entry of the tile in the source block */
  const mosaicOf = (src, idx, W) => ({ idx, W, tiles: src.mosaic.tiles, at: (col, row) => src.mosaic.tiles[idx[Math.floor(row) * W + Math.floor(col)]] || null });
  /* the same for a GeoTIFF copy of the image, which holds the tile of every pixel (js/water.js): only when the pixels of
     every tile count up to what the source block says, else nothing (the copy then says the dates in words) */
  function mosaicFrom(src, idx, W) {
    const M = src && src.mosaic; if (!M || !idx || idx.length % W) return null;
    const n = M.tiles.map(() => 0);
    for (let i = 0; i < idx.length; i++) { const k = idx[i]; if (k === NONE) continue; if (k >= n.length) return null; n[k]++; }
    return M.tiles.every((t, k) => t.pixels == null || t.pixels === n[k]) ? mosaicOf(src, idx, W) : null;
  }
  /* the part of the grid a band file can give: [i0, j0, i1, j1) in pixels of the grid, or null */
  function rectOf(G, h) {
    const e = extentIn(G.crs, G.tcrs, h), p = G.p;
    const i0 = Math.max(0, Math.floor((e[0] - G.x0) / p + 1e-9)), i1 = Math.min(G.W, Math.ceil((e[2] - G.x0) / p - 1e-9));
    const j0 = Math.max(0, Math.floor((G.yt - e[3]) / p + 1e-9)), j1 = Math.min(G.H, Math.ceil((G.yt - e[1]) / p - 1e-9));
    return i1 > i0 && j1 > j0 ? [i0, j0, i1, j1] : null;
  }
  /* One band of one tile on a part of the grid (rect). G: the grid and the tile ({W, H, p, x0, yt, crs, tcrs, same,
     maps}); h: the opened file; b: the band entry, or a list of entries that lie in this one file (their tiles are fetched
     once; see together); how: {resampling, pixel_is_point}. Gives the values of the rect, row by row, NoData where the file
     has none (a list of them for a list of bands), or null when the file holds nothing of it */
  async function readOnGrid(G, h, b, how, rect, signal) {
    const bs = Array.isArray(b) ? b : [b], out = await readBands(G, h, bs, how, rect, signal);
    return out && (bs === b ? out : out[0]);
  }
  /* the bands of a block that lie in one file (NAIP: four bands in every tile of the file), as lists of their places in it */
  function together(bands, hrefs) {
    const by = new Map();
    bands.forEach((b, i) => { const k = hrefs[i] + '|' + b.nodata; if (!by.has(k)) by.set(k, []); by.get(k).push(i); });
    return Array.from(by.values());
  }
  async function readBands(G, h, bs, how, rect, signal) {
    const b = bs[0];
    const [i0, j0, i1, j1] = rect, w = i1 - i0, hh = j1 - j0, p = G.p, r = Math.abs(h.res[0]), ry = Math.abs(h.res[1]);
    const nd = b.nodata != null ? b.nodata : h.nodata, ho = how.pixel_is_point === 'as-gdal' ? h.origin : h.tie;
    const X0 = G.x0 + i0 * p, YT = G.yt - j0 * p;
    const read = async (win) => {
      if (PV.vraster._reads) PV.vraster._reads.push((win[2] - win[0]) * (win[3] - win[1]));   // the tests look at the size of every window read
      try { return (await h.img.readRasters({ window: win, samples: bs.map((q) => q.index || 0), interleave: false, fillValue: nd != null ? nd : 0, signal })); }
      catch (e) {
        if ((e && e.name === 'AbortError') || (signal && signal.aborted)) throw new DOMException('Stopped', 'AbortError');
        if (e instanceof RangeError) throw e;
        throw navigator.onLine === false ? fail('You are offline. Finding imagery needs the internet.', 'band') : unread(bs.length > 1 ? bs.map((q) => q.name) : b.name, h.net, bs.length > 1 && !G.keeps ? 'part' : G.keeps);
      }
    };
    if (G.same) {
      let mode, map, win;
      if (r < p * (1 - 1e-9)) {                     // finer than the grid: mean of k x k
        const k = Math.round(p / r), a0 = Math.round((X0 - ho[0]) / r), b0 = Math.round((ho[1] - YT) / ry);
        mode = 'average'; map = { k, a0, b0 }; win = [a0, b0, a0 + w * k, b0 + hh * k];
      } else {
        mode = r > p * (1 + 1e-9) ? (how.resampling === 'bilinear' ? 'bilinear' : 'nearest') : 'nearest';
        map = { u0: (X0 + 0.5 * p - ho[0]) / r - 0.5, du: p / r, v0: (ho[1] - (YT - 0.5 * p)) / ry - 0.5, dv: p / ry };
        /* nearest: only the rows and columns that are taken, so that a strip of the grid reads whole rows of the tiles
           of the file and none twice; bilinear needs the pixels around */
        win = mode === 'nearest' ? [Math.floor(map.u0 + 0.5), Math.floor(map.v0 + 0.5), Math.floor(map.u0 + (w - 1) * map.du + 0.5) + 1, Math.floor(map.v0 + (hh - 1) * map.dv + 0.5) + 1]
          : [Math.floor(map.u0) - 1, Math.floor(map.v0) - 1, Math.ceil(map.u0 + (w - 1) * map.du) + 2, Math.ceil(map.v0 + (hh - 1) * map.dv) + 2];
      }
      const l = await read(win);
      stop(signal);
      return bs.map((q, i) => { const d = l[i]; l[i] = null; return resampleBand(d, win[2] - win[0], win[3] - win[1], win, map, w, hh, mode, nd, G.outNd != null ? G.outNd : nd, d.constructor); });
    }
    /* another system: every pixel takes the source pixel its centre falls in. The place of every centre is worked out once
       for the files of one pixel size and one rect, and kept while the tile is read */
    const key = [r, ry, ho[0], ho[1], rect.join()].join('|');
    let m = G.maps.get(key);
    if (!m) {
      const tr = PV.crs.transformer(G.crs, G.tcrs), col = (x) => Math.floor((x - ho[0]) / r), row = (y) => Math.floor((ho[1] - y) / ry);
      /* the window of the file: the outline of the rect in the file, which bounds everything inside it */
      let c0 = Infinity, c1 = -Infinity, r0 = Infinity, r1 = -Infinity;
      const edge = (i, j) => { const q = tr(X0 + (i + 0.5) * p, YT - (j + 0.5) * p), c = col(q[0]), rr = row(q[1]); if (c < c0) c0 = c; if (c > c1) c1 = c; if (rr < r0) r0 = rr; if (rr > r1) r1 = rr; };
      for (let i = 0; i < w; i++) { edge(i, 0); edge(i, hh - 1); }
      for (let j = 0; j < hh; j++) { edge(0, j); edge(w - 1, j); }
      c0 = Math.max(0, c0 - 1); r0 = Math.max(0, r0 - 1); c1 = Math.min(h.w - 1, c1 + 1); r1 = Math.min(h.h - 1, r1 + 1);
      if (!(c1 >= c0 && r1 >= r0)) { G.maps.set(key, { none: true }); return null; }
      const ww = c1 - c0 + 1, at = new Int32Array(w * hh);
      for (let j = 0; j < hh; j++) {
        const y = YT - (j + 0.5) * p, o = j * w;
        for (let i = 0; i < w; i++) {
          const q = tr(X0 + (i + 0.5) * p, y), c = col(q[0]), rr = row(q[1]);
          at[o + i] = c < c0 || c > c1 || rr < r0 || rr > r1 ? -1 : (rr - r0) * ww + (c - c0);
        }
        if (j % 128 === 127) { await new Promise((ok) => setTimeout(ok, 0)); stop(signal); }
      }
      m = { at, win: [c0, r0, c1 + 1, r1 + 1] };
      if (G.maps.size >= 2) G.maps.clear();                  // at most two pixel sizes are kept (10 m and 20 m)
      G.maps.set(key, m);
    }
    if (m.none) return null;
    G.at = m.at;                                               // below 0: outside the file (mosaicArrays)
    const l = await read(m.win);
    stop(signal);
    return bs.map((q, j) => {
      const d = l[j], out = new d.constructor(w * hh), isInt = !(out instanceof Float32Array || out instanceof Float64Array), put = G.outNd != null ? G.outNd : nd != null ? nd : (isInt ? 0 : NaN), at = m.at;
      for (let i = 0, n = w * hh; i < n; i++) { const k = at[i]; if (k < 0) { out[i] = put; continue; } const v = d[k]; out[i] = v !== v || (nd != null && v === nd) ? put : v; }
      return out;
    });
  }
  /* A part of the grid cut into strips of rows, so that a large band is never in memory twice: each strip takes whole
     rows of the tiles inside the file (about STRIP bytes as stored), and no tile of the file is read for two strips.
     A band that is smoothed (bilinear) or lies in another system is read in one piece: these are the small ones */
  const STRIP = 16e6;
  function stripsOf(G, h, b, how, rect) {
    const max = (PV.vraster && PV.vraster._strip) || STRIP;      // the tests cut small images into strips too
    const [i0, j0, i1, j1] = rect, w = i1 - i0, hh = j1 - j0, p = G.p, r = Math.abs(h.res[0]), ry = Math.abs(h.res[1]);
    if (!G.same || (r > p * (1 + 1e-9) && how.resampling === 'bilinear')) return [rect];
    const ho = how.pixel_is_point === 'as-gdal' ? h.origin : h.tie, YT = G.yt - j0 * p, th = Math.max(1, h.img.getTileHeight() || 256), bytes = ((h.img.fileDirectory.BitsPerSample || [16])[0] / 8) || 2;
    const per = Math.max(1, Math.floor(max / (Math.max(1, w * p / r) * bytes * th))) * th;            // rows of the file in one strip
    const fine = r < p * (1 - 1e-9), k = Math.round(p / r), b0 = Math.round((ho[1] - YT) / ry), v0 = (ho[1] - (YT - 0.5 * p)) / ry - 0.5, dv = p / ry;
    const row = (j) => (fine ? b0 + j * k : Math.floor(v0 + j * dv + 0.5)), out = [];
    let ja = 0, g = Math.floor(row(0) / per);
    for (let j = 1; j <= hh; j++) { const q = j < hh ? Math.floor(row(j) / per) : NaN; if (q !== g) { out.push([i0, j0 + ja, i1, j0 + j]); ja = j; g = q; } }
    return out;
  }
  /* The bands of a block of one scene on its grid. Each band is read in strips of rows (stripsOf), as the tiles of an
     image of several are, so a large band is never in memory twice; the pixels are the same as when a band is read in
     one piece. Bands that lie in one file are read together (together). A band read before is kept when another fails
     (kept), and so is the part of a band that was read (begun), so a new try reads only the rest */
  async function sceneArrays(blk, crs, outNd, o) {
    const g = blk.grid, W = g.width, H = g.height, nb = blk.bands.length, all = [0, 0, W, H];
    const G = { W, H, p: g.pixel, x0: g.origin[0], yt: g.origin[1], crs, tcrs: crs, same: true, outNd, maps: new Map() };
    const keyOf = (b) => [b.href, b.index || 0, b.nodata, JSON.stringify(g), blk.resampling, blk.downsampling, blk.pixel_is_point || ''].join('|');
    const mine = new Set(blk.bands.map(keyOf));
    for (const k of Array.from(kept.keys())) if (!mine.has(k)) kept.delete(k);   // bands kept for another choice of area, bands or pixel size
    const files = together(blk.bands, blk.bands.map((b) => b.href)), fileKey = (l) => l.map((i) => keyOf(blk.bands[i])).join('||'), ours = new Set(files.map(fileKey));
    for (const k of Array.from(begun.keys())) if (!ours.has(k)) begun.delete(k);
    let done = 0, read = 0;
    const part1 = shares(blk), out = new Array(nb), tick = (q, k, n) => { read += q; if (o.onProgress) o.onProgress((n > 1 ? 'Reading bands ' + k + ' to ' + (k + n - 1) : 'Reading band ' + Math.min(nb, k)) + ' of ' + nb, 0.25 + 0.65 * Math.min(1, read)); };
    await allOrStop(files, o.signal, async (l, signal) => {
      const bs = l.map((i) => blk.bands[i]), b = bs[0], keys = bs.map(keyOf), n = l.length, share = l.reduce((a, i) => a + part1[i], 0);
      if (keys.every((k) => kept.has(k))) { done += n; read += share; l.forEach((i, j) => { out[i] = kept.get(keys[j]); }); return; }
      stop(signal);
      const h = await openBand(b.href, n > 1 ? bs.map((q) => q.name) : b.name, blk.signing, signal, n > 1 ? 'part' : '');
      stop(signal);
      const r = Math.abs(h.res[0]);
      if (b.native_pixel && Math.abs(r - b.native_pixel) > 1e-6 * r) throw fail('The image differs from the one the project was set up with (the provider changed the file). Ask the coordinator.', 'changed');
      const fk = fileKey(l), was = begun.get(fk);
      let a = was ? was.arrays : null, left = share;
      for (const part of stripsOf(G, h, b, blk, all)) {
        const q = share * (part[3] - part[1]) / H;
        if (was && part[3] <= was.row) { left -= q; read += q; continue; }   // read before the reading failed
        const d = await readOnGrid(G, h, bs, blk, part, signal);
        if (part[1] === 0 && part[3] === H) { a = d; break; }               // a band read in one piece is the band
        if (!a) a = d.map((x) => new x.constructor(W * H));
        d.forEach((x, j) => a[j].set(x, part[1] * W));                      // a strip is whole rows of the grid
        begun.set(fk, { arrays: a, row: part[3] });
        if (part[3] < H) { left -= q; tick(q, done + 1, n); }
        await new Promise((ok) => setTimeout(ok, 0)); stop(signal);
      }
      opened.delete(b.href);                                                // the file is done: what the reader keeps of it goes
      begun.delete(fk);
      l.forEach((i, j) => { kept.set(keys[j], a[j]); out[i] = a[j]; });
      done += n; tick(left, n > 1 ? done - n + 1 : done, n);
    }, blk.resampling === 'bilinear' ? lanesFor(W * H, 2) : PARALLEL);     // strips are small, so four bands at a time; with bilinear the coarser bands are read in one piece
    return out;
  }
  /* pool, for files of one image: when one fails the others stop too, and the error is given once they have. Before, they went
     on reading behind the message, in the way of the next try */
  async function allOrStop(list, signal, fn, lanes) {
    const ac = new AbortController(), end = () => ac.abort(); let first = null;
    if (signal) { if (signal.aborted) end(); else signal.addEventListener('abort', end, { once: true }); }
    try { await pool(list, async (x) => { if (first) return; try { await fn(x, ac.signal); } catch (e) { if (!first) { first = e; end(); } } }, lanes); }
    finally { if (signal) signal.removeEventListener('abort', end); }
    if (signal && signal.aborted) throw new DOMException('Stopped', 'AbortError');
    if (first) throw first;
  }
  /* the share of the reading that each band is: the pixels it has on the ground of the image. The progress goes by it, and
     by the strips read of a band, so the time that is left can be told from it (js/stacpanel.js) */
  const shares = (blk) => { const w = blk.bands.map((b) => (b.native_pixel ? (blk.grid.pixel / b.native_pixel) ** 2 : 1)), sum = w.reduce((a, c) => a + c, 0); return w.map((v) => v / sum); };
  /* what makes the pixels of an image of several tiles: the tiles read for one such image are kept only for the same */
  const tilesKey = (blk) => JSON.stringify([blk.grid, blk.resampling, blk.downsampling, blk.pixel_is_point || '', blk.bands.map((b) => [b.index || 0, b.nodata]), blk.mosaic.tiles.map((t) => [t.crs || '', t.hrefs])]);
  /* The bands of a block of several tiles, and which tile every pixel came from (the rule at the top of this file).
     Gives {arrays, idx, boxes, blk}: blk is the block with the number of pixels each tile gave.
     When a tile cannot be read (the network), the tiles read whole before it are kept (keptTiles) and the pixels of the
     tile that failed are taken back, so a new try of the same image reads that tile and the ones after it only. A tile
     gives the same pixels whenever it is read, so the image is the same as when everything is read in one go */
  async function mosaicArrays(blk, crs, outNd, o) {
    const g = blk.grid, W = g.width, H = g.height, p = g.pixel, nb = blk.bands.length, M = blk.mosaic, tiles = M && M.tiles;
    if (!M || M.rule !== MOSAIC_RULE || !Array.isArray(tiles) || !tiles.length || tiles.length > MAX_TILES || !tiles.every((t) => t && Array.isArray(t.hrefs) && t.hrefs.length === nb && t.hrefs.every((u) => /^https:\/\//.test(u))))
      throw fail('The image of this project is put together in a way this version of the page does not know. Load the page again to get the newest version.', 'newer');
    const prog = o.onProgress || (() => {});
    const key = tilesKey(blk), was = keptTiles && keptTiles.key === key ? keptTiles : null;
    keptTiles = null;
    let idx = was ? was.idx : null, cur = was ? was.next : 0;
    const arrays = was ? was.arrays : new Array(nb).fill(null), counts = was ? was.counts : tiles.map(() => 0), boxes = was ? was.boxes : tiles.map(() => null);
    const putOf = (a) => (outNd != null ? outNd : a instanceof Float32Array || a instanceof Float64Array ? NaN : 0);
    try {
      if (!idx) idx = new Uint8Array(W * H).fill(NONE);
      let left = W * H - counts.reduce((a, c) => a + c, 0), steps = cur * nb;
      const part1 = shares(blk);
      let read = cur;
      const say = (k, n, q) => { read += q; prog('Reading tile ' + (k + 1) + ' of ' + tiles.length + ', band ' + n + ' of ' + nb, 0.25 + 0.65 * Math.min(1, read / tiles.length)); return q; };
      const tick = (k, q) => { steps++; say(k, ((steps - 1) % nb) + 1, q); }, bit = (k, q) => say(k, (steps % nb) + 1, q);      // a band that is read; a strip of one
      const band = (i, d) => { if (!arrays[i]) { const a = new d.constructor(W * H), put = putOf(a); if (put !== 0) a.fill(put); arrays[i] = a; } return arrays[i]; };
      for (let k = cur; k < tiles.length; k++) {
        const T = tiles[k];
        cur = k;
        if (!left) { steps += nb; read++; continue; }                  // every pixel has its tile: the rest is not read
        stop(o.signal);
        const tcrs = PV.stac.crsFor(+String(T.crs || g.crs).replace(/^EPSG:/i, ''), 'from the catalogue');
        if (!tcrs) throw fail('A tile of this image uses a coordinate system the page does not know (' + T.crs + ').', 'crs');
        const G = { W, H, p, x0: g.origin[0], yt: g.origin[1], crs, tcrs, same: PV.crs.same(crs, tcrs), outNd, maps: new Map(), keeps: k > 0 ? 'tiles' : 'none' };
        const open = async (i, signal) => {
          const b = blk.bands[i], h = await openBand(T.hrefs[i], b.name, blk.signing, signal, G.keeps);
          stop(signal);
          if (b.native_pixel && Math.abs(Math.abs(h.res[0]) - b.native_pixel) > 1e-6 * b.native_pixel) throw fail('The image differs from the one the project was set up with (the provider changed the file). Ask the coordinator.', 'changed');
          return h;
        };
        /* 1. the first band decides which pixels are of this tile */
        const h0 = await open(0, o.signal), rect = rectOf(G, h0);
        const lead = together(blk.bands, T.hrefs)[0], lb = lead.map((i) => blk.bands[i]), q0 = lead.reduce((a, i) => a + part1[i], 0);   // the first band, and the others that lie in its file: read with it
        if (!rect) { steps += nb; read++; continue; }
        const nd0 = outNd != null ? outNd : blk.bands[0].nodata != null ? blk.bands[0].nodata : h0.nodata;
        let n = 0, bi0 = W, bj0 = H, bi1 = -1, bj1 = -1, a0 = arrays[0], rest = q0;
        for (const part of stripsOf(G, h0, blk.bands[0], blk, rect)) {
          const ds = await readOnGrid(G, h0, lb, blk, part, o.signal);
          if (!ds) continue;
          const d0 = ds[0]; a0 = band(0, d0);
          const rw = part[2] - part[0], at0 = G.same ? null : G.at;
          for (let j = part[1]; j < part[3]; j++) {
            const o1 = j * W, o2 = (j - part[1]) * rw - part[0];
            for (let i = part[0]; i < part[2]; i++) {
              if (idx[o1 + i] !== NONE) continue;
              const v = d0[o2 + i];
              if (v !== v || (nd0 != null && v === nd0) || (at0 && at0[o2 + i] < 0)) continue;
              idx[o1 + i] = k; a0[o1 + i] = v; n++;
              if (i < bi0) bi0 = i; if (i > bi1) bi1 = i; if (j < bj0) bj0 = j; if (j > bj1) bj1 = j;
            }
          }
          for (let q = 1; q < lead.length; q++) {
            const a = band(lead[q], ds[q]), d = ds[q];
            for (let j = part[1]; j < part[3]; j++) { const o1 = j * W, o2 = (j - part[1]) * rw - part[0]; for (let c = part[0]; c < part[2]; c++) if (idx[o1 + c] === k) a[o1 + c] = d[o2 + c]; }
          }
          await new Promise((ok) => setTimeout(ok, 0)); stop(o.signal);
          if (part[3] < rect[3]) rest -= bit(k, q0 * (part[3] - part[1]) / (rect[3] - rect[1]));
        }
        opened.delete(T.hrefs[0]);                             // the file is done: what the reader keeps of it goes
        steps += lead.length - 1; tick(k, rest);
        if (!n) { steps += nb - lead.length; read += 1 - q0; continue; }
        counts[k] = n; left -= n;
        const box = (boxes[k] = [bi0, bj0, bi1 + 1, bj1 + 1]);
        /* 2. its other bands, for the box around those pixels */
        await allOrStop(blk.bands.map((b, i) => i).filter((i) => !lead.includes(i)), o.signal, async (i, signal) => {
          const b = blk.bands[i], h = await open(i, signal);
          let rest1 = part1[i];
          for (const part of stripsOf(G, h, b, blk, box)) {
            const d = await readOnGrid(G, h, b, blk, part, signal);
            if (!d) continue;
            const a = band(i, d), pw = part[2] - part[0];
            for (let j = part[1]; j < part[3]; j++) { const o1 = j * W, o2 = (j - part[1]) * pw - part[0]; for (let c = part[0]; c < part[2]; c++) if (idx[o1 + c] === k) a[o1 + c] = d[o2 + c]; }
            await new Promise((ok) => setTimeout(ok, 0)); stop(signal);
            if (part[3] < box[3]) rest1 -= bit(k, part1[i] * (part[3] - part[1]) / (box[3] - box[1]));
          }
          opened.delete(T.hrefs[i]);
          tick(k, rest1);
        }, G.same && blk.resampling !== 'bilinear' ? PARALLEL : 1);   // strips are small, so four bands at a time; a band read in one piece (another system, bilinear) goes alone
        G.maps.clear();
        await new Promise((ok) => setTimeout(ok, 0));
      }
      if (left === W * H) throw fail('No image covers all of your area. Draw a smaller area, or show the images that cover part of it.', 'outside');
      for (let i = 0; i < nb; i++) if (!arrays[i]) arrays[i] = new arrays[0].constructor(W * H).fill(outNd != null ? outNd : 0);   // a band no tile could give
    } catch (e) {
      opened.clear();
      if (e && e.name === 'AbortError') throw e;
      if (e instanceof RangeError) throw fail('Not enough memory for this area. Draw a smaller area or choose fewer bands.', 'memory');
      if (idx && cur > 0 && e && (e.code === 'band' || e.code === 'empty')) {
        /* the tile that failed is taken back whole: its pixels belong to no tile again and hold NoData */
        for (let i = 0, n = W * H; i < n; i++) if (idx[i] === cur) { idx[i] = NONE; for (const a of arrays) if (a) a[i] = putOf(a); }
        counts[cur] = 0; boxes[cur] = null;
        keptTiles = { key, arrays, idx, counts, boxes, next: cur };
      }
      throw e;
    }
    const total = W * H, used = counts.reduce((a, c) => a + c, 0);
    return { arrays, idx, boxes, counts, blk: Object.assign({}, blk, { mosaic: Object.assign({}, M, { tiles: tiles.map((t, k) => Object.assign({}, t, { pixels: counts[k] })), pixels: total, no_tile: total - used }) }) };
  }
  /* what the checks, the card of a project and the labelling screen say about the tiles of an image */
  const dayText = (d) => { const t = new Date(String(d).slice(0, 10) + 'T00:00:00Z'); return isNaN(t) ? String(d).slice(0, 10) : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  const dayOf = (t) => String((t && t.datetime) || '').slice(0, 10);
  /* the dates of an image other than its own, each with the share of the pixels that came from it (null before the pixels are read) */
  function otherDates(src) {
    const M = src && src.mosaic; if (!M) return [];
    const main = dayOf(M.tiles[0]), by = new Map();
    for (const t of M.tiles) { const d = dayOf(t); if (!d || d === main) continue; const e = by.get(d) || { date: d, pixels: 0, known: true }; if (t.pixels == null) e.known = false; else e.pixels += t.pixels; by.set(d, e); }
    return Array.from(by.values()).map((e) => ({ date: e.date, share: e.known && M.pixels ? e.pixels / M.pixels : null })).filter((e) => e.share === null || e.share > 0);
  }
  /* the tiles of an image in words, each with its date: for the record, the report and the checks */
  const tilesText = (src) => usedTiles(src).map((t) => t.item + ' (' + dayText(t.datetime) + ')').join(', ');
  /* The line of the labelling screen for a point (column and row of the image): empty unless the point lies on a tile of
     another date than the image. A GeoTIFF copy holds the pixels and not the tile of each: it says so once, in words */
  function pointNote(R, col, row) {
    const src = R && (R.source || R.copyOf), M = src && src.mosaic; if (!M) return '';
    const main = dayOf(M.tiles[0]), others = otherDates(src);
    if (!others.length) return '';
    if (!R.mosaic) return 'Parts of this image are of ' + others.map((e) => dayText(e.date)).join(' and ') + ', the rest of ' + dayText(main) + '. This copy of the image does not keep which part a point is on.';
    const t = R.mosaic.at(col, row), d = dayOf(t);
    return d && d !== main ? 'The image at this point is of ' + dayText(d) + '. The rest of the image is of ' + dayText(main) + '.' : '';
  }

  /* the water mask of a scene (js/water.js) on the grid of its block, nearest neighbour: {entry, got}. mos: the tiles of
     an image of several (mosaicArrays); without it such an image has no mask to read (a GeoTIFF copy) */
  const waterOf = (blk, o, mos) => (blk.mosaic ? waterOfTiles(blk, o, mos) : PV.water.fetchMask(blk.water_mask, async (signal) => {
    const e = blk.water_mask, g = blk.grid, W = g.width, H = g.height, p = g.pixel, h = await openBand(e.href, MASK, blk.signing, signal), r = Math.abs(h.res[0]), ry = Math.abs(h.res[1]);
    const map = { u0: (g.origin[0] + 0.5 * p - h.origin[0]) / r - 0.5, du: p / r, v0: (h.origin[1] - (g.origin[1] - 0.5 * p)) / ry - 0.5, dv: p / ry };
    const win = [Math.floor(map.u0) - 1, Math.floor(map.v0) - 1, Math.ceil(map.u0 + (W - 1) * map.du) + 2, Math.ceil(map.v0 + (H - 1) * map.dv) + 2];
    const d = await h.img.readRasters({ window: win, samples: [0], interleave: false, fillValue: 0, signal });
    return { data: resampleBand(PV.water.bitsOf(d[0], e), win[2] - win[0], win[3] - win[1], win, map, W, H, 'nearest', null, 0, Uint8Array), w: W, h: H };
  }, o && o.signal));
  /* the mask follows the tiles: every pixel takes the quality file of the tile it came from */
  const waterOfTiles = (blk, o, mos) => PV.water.fetchMask(blk.water_mask, async (signal) => {
    if (!mos || !mos.idx) return null;
    const e = blk.water_mask, g = blk.grid, W = g.width, H = g.height, crs = PV.stac.crsFor(+String(g.crs).replace(/^EPSG:/i, ''), 'from the catalogue'), tiles = blk.mosaic.tiles, data = new Uint8Array(W * H), idx = mos.idx;
    for (let k = 0; k < tiles.length; k++) {
      const T = tiles[k], box = mos.boxes[k]; if (!box) continue;
      if (!T.water) return null;
      const tcrs = PV.stac.crsFor(+String(T.crs || g.crs).replace(/^EPSG:/i, ''), 'from the catalogue');
      const G = { W, H, p: g.pixel, x0: g.origin[0], yt: g.origin[1], crs, tcrs, same: PV.crs.same(crs, tcrs), outNd: null, maps: new Map() };
      const h = await openBand(T.water, MASK, blk.signing, signal);
      const d = await readOnGrid(G, h, { name: 'water mask', index: 0, nodata: null }, { resampling: 'nearest', pixel_is_point: 'as-gdal' }, box, signal);
      if (!d) continue;
      const bits = PV.water.bitsOf(d, e), bw = box[2] - box[0];
      for (let j = box[1]; j < box[3]; j++) { const o1 = j * W, o2 = (j - box[1]) * bw - box[0]; for (let i = box[0]; i < box[2]; i++) if (idx[o1 + i] === k) data[o1 + i] = bits[o2 + i]; }
    }
    return { data, w: W, h: H };
  }, o && o.signal, 60000 + 30000 * blk.mosaic.tiles.length);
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
      if ((W * H * (arrays.length + el.arrays.length)) * 4 > elevationRoom()) throw fail('Not enough memory for the elevation. Load a smaller area or choose fewer bands.', 'memory');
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
    forget();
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
    if (R.mosaic) R2.mosaic = R.mosaic;                    // and the same tiles
    return R2;
  }

  PV.vraster = { withElevation, estimate, plan, build, forget, where, waterOf, tooBigText, tooSmallText, BUDGET, BUDGET_8GB, BUDGET_16GB, budget, loadLimit, elevationRoom, needs, km2Fit, mbText, MIN_PX, MOSAIC_RULE, otherDates, tilesText, usedTiles, pointNote, dayText, mosaicFrom,
    _resampleBand: resampleBand, _memImg: memImg, _opened: opened, _kept: kept, fmtPx, headerScale };
})();
