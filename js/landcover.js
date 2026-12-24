/* Point Verification: free global land cover maps (ESA WorldCover, Esri land cover) read for one area. AGPL-3.0-or-later
   For sample.html ("or use a ready land cover map") and compare.html ("Load the map of the sampling record"). The maps
   are Cloud-Optimised GeoTIFFs on Microsoft Planetary Computer, read from the browser without an account (a short-lived
   anonymous token, see js/stac.js). Only the window of the user's area is read, once, into memory, and handed to the
   page with the read interface of PV.raster.open().
     grid       the map keeps its own grid: tiles on one grid (always for ESA WorldCover, in EPSG:4326, and for Esri land
                cover inside one UTM zone) are copied into one window, pixel for pixel. sample.html weights the rows of a
                grid in degrees by their area on the ground, so no resampling is needed.
     resample   only where tiles have different grids (Esri land cover across two UTM zones): every pixel of the grid of
                the zone of the area centre takes the class of the source pixel its centre falls in (nearest; never a
                method that makes new values), with an exact transform per pixel.
     overlap    a pixel keeps the first tile that has a class there: tiles on the target grid first.
   The sampling record keeps the source block (plain addresses, never a token) and a checksum of the pixels, so the same
   map can be built again and checked. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  const PC = 'https://planetarycomputer.microsoft.com/api/stac/v1', PC_NAME = 'Microsoft Planetary Computer';
  /* MAX_PX: the largest window, held in memory once as one byte per pixel (64 MB), plus the class grid of sample.html of
     the same size. A ready map is always counted whole, also above the size where a file of the user is counted on an
     overview (PV.mapclass.AREA_MAX_PIXELS): R.exactMax says so to js/mapclass.js. It was 40 million pixels until 0.6.0,
     which the whole of Lesvos (67 x 46 km, 46 million pixels of ESA WorldCover) did not fit. */
  const MAX_PX = 64e6, MIN_PX = 100, PARALLEL = 4, ND = 0, OVR_STOP = 1024;
  const WC = [[10, 'Tree cover', '#006400'], [20, 'Shrubland', '#ffbb22'], [30, 'Grassland', '#ffff4c'], [40, 'Cropland', '#f096ff'], [50, 'Built-up', '#fa0000'],
    [60, 'Bare / sparse vegetation', '#b4b4b4'], [70, 'Snow and ice', '#f0f0f0'], [80, 'Permanent water bodies', '#0064c8'], [90, 'Herbaceous wetland', '#0096a0'],
    [95, 'Mangroves', '#00cf75'], [100, 'Moss and lichen', '#fae6a0']];
  /* Esri / Impact Observatory: the colours of the colour table of the files. Clouds is not land cover: left out by default */
  const IO = [[1, 'Water', '#419bdf'], [2, 'Trees', '#397d49'], [4, 'Flooded vegetation', '#7a87c6'], [5, 'Crops', '#e49635'], [7, 'Built area', '#c4281b'],
    [8, 'Bare ground', '#a59b8f'], [9, 'Snow/ice', '#a8ebff'], [10, 'Clouds', '#616161', true], [11, 'Rangeland', '#e3e2c3']];
  const wc = (y, v, doi) => ({ id: 'wc' + y, label: 'ESA WorldCover ' + y + ', 10 m', title: 'ESA WorldCover ' + y, short: 'esa-worldcover-' + y, collection: 'esa-worldcover', asset: 'map',
    year: y, version: v, deg: true, px: 1 / 12000, table: WC, licence: 'CC BY 4.0', doi,
    credit: '© ESA WorldCover project ' + y + ' / Contains modified Copernicus Sentinel data (' + y + ') processed by ESA WorldCover consortium' });
  const io = (y) => ({ id: 'io' + y, more: true, label: 'Esri land cover ' + y + ', 10 m', title: 'Esri land cover ' + y, short: 'esri-land-cover-' + y, collection: 'io-lulc-annual-v02', asset: 'data',
    year: y, deg: false, px: 10, table: IO, licence: 'CC BY 4.0', doi: null,
    credit: 'Esri 10 m annual land use and land cover ' + y + ', Impact Observatory, Microsoft and Esri' });
  const SOURCES = [wc(2021, '2.0.0', '10.5281/zenodo.7254221'), wc(2020, '1.0.0', '10.5281/zenodo.5571936')].concat([2023, 2022, 2021, 2020, 2019, 2018, 2017].map(io));
  const source = (id) => SOURCES.find((s) => s.id === id) || null;
  const sourceOf = (blk) => (blk ? SOURCES.find((s) => s.collection === blk.collection && s.year === blk.year) || null : null);

  /* ---------------- errors: one short sentence for the page ---------------- */
  function fail(msg, code) { const e = new Error(msg); e.userMsg = msg; e.code = code || ''; return e; }
  const offline = () => navigator.onLine === false;
  const OFFLINE = 'You are offline. Getting a ready map needs the internet.';
  const stop = (signal) => { if (signal && signal.aborted) throw new DOMException('Stopped', 'AbortError'); };
  async function fetchJson(url, opt) {
    if (offline()) throw fail(OFFLINE, 'offline');
    let res;
    try { res = await fetch(url, opt); }
    catch (e) { if (e && e.name === 'AbortError') throw e; throw fail(offline() ? OFFLINE : 'The catalogue did not answer. Try again in a minute.', 'network'); }
    if (res.status === 429) throw fail('The catalogue asks to slow down. Try again in a minute.', '429');
    if (res.status >= 500) throw fail('The catalogue did not answer. Try again in a minute.', String(res.status));
    if (!res.ok) throw fail('The catalogue refused the search (HTTP ' + res.status + ').', String(res.status));
    try { return await res.json(); } catch (e) { throw fail('The catalogue sent an answer the page cannot read.', 'json'); }
  }

  /* ---------------- sizes and limits ---------------- */
  const sizeKm = (a) => { const mid = ((a[1] + a[3]) / 2) * Math.PI / 180; return [Math.abs(a[2] - a[0]) * 111.32 * Math.cos(mid), Math.abs(a[3] - a[1]) * 110.57]; };
  const kmText = (k) => (k >= 10 ? String(Math.round(k)) : k >= 1 ? String(+k.toFixed(1)) : String(+k.toFixed(2)));
  const sizeText = (a) => { const [w, h] = sizeKm(a); return kmText(w) + ' × ' + kmText(h) + ' km'; };
  /* pixels of the map across and down the area, from the nominal pixel of the source (before anything is read) */
  function pixelsOf(src, a) {
    const [w, h] = sizeKm(a);
    if (!src.deg) return [w * 1000 / src.px, h * 1000 / src.px];
    return [Math.abs(a[2] - a[0]) / src.px, Math.abs(a[3] - a[1]) / src.px];
  }
  /* The limit is a number of pixels, so on the ground it is an area, not a side: a long rectangle fits where a square of
     the same width does not. km2Max: the area the page can hold at a latitude, in square km (a grid in degrees has
     smaller pixels away from the equator) */
  function km2Max(src, lat) {
    const mid = Math.min(80, Math.abs(lat)) * Math.PI / 180;
    return MAX_PX * (src.deg ? src.px * 111320 * Math.cos(mid) * src.px * 110574 : src.px * src.px) / 1e6;
  }
  const km2Of = (a) => { const [w, h] = sizeKm(a); return w * h; };
  const num = (v) => Math.round(v).toLocaleString('en');
  /* an area in words: whole square km; the limit rounded down to tens, so the page never promises more than fits */
  const km2Text = (v) => (v >= 100 ? num(v) : v >= 10 ? String(+v.toFixed(1)) : String(+v.toFixed(2))) + ' km²';
  const limitKm2 = (src, lat) => { const v = km2Max(src, lat); return num(v >= 1000 ? Math.floor(v / 10) * 10 : Math.floor(v)) + ' km²'; };
  const midLat = (a) => (a[1] + a[3]) / 2;
  /* what fits, said before an area is drawn (lat: the latitude the map of the panel shows) */
  const limitText = (src, lat) => 'This map fits up to about ' + limitKm2(src, lat) + (src.deg ? ' at this latitude.' : '.');
  /* null when the area fits, else the message that says what to do. a: a box already moved onto -180..180
     (PV.wrapLonBox); how: 'draw', 'view' (this map view), 'file' (an area file) or 'aoi' (the area of interest of step 2), for the
     action the message names */
  const SMALLER = { draw: 'Draw a smaller area.', view: 'Zoom in, or draw a smaller area.', file: 'Use a smaller area file, or draw an area.', aoi: 'Choose Draw on the map and draw a smaller area.' };
  const LARGER = { draw: 'Draw an area', view: 'Zoom out, or draw an area', file: 'Use a larger area file, or draw an area', aoi: 'Choose Draw on the map and draw an area' };
  function areaProblem(src, a, how) {
    how = how === 'view' || how === 'file' || how === 'aoi' ? how : 'draw';
    if (PV.crossesAntimeridian(a)) return 'Draw an area that does not cross the 180° meridian.';
    const [nx, ny] = pixelsOf(src, a);
    if (nx * ny > MAX_PX) {
      /* the two areas come from the same count of pixels, so that an area a little over the limit never reads as under it */
      const lim = km2Max(src, midLat(a)), mine = lim * (nx * ny) / MAX_PX, close = nx * ny <= MAX_PX * 1.1;
      return 'Your area is ' + sizeText(a) + ', ' + (close ? num(Math.ceil(mine)) + ' km²' : km2Text(mine)) + '. The page can hold about ' + (close ? num(Math.floor(lim)) + ' km²' : limitKm2(src, midLat(a))) + ' of this map here. ' + SMALLER[how];
    }
    if (Math.min(nx, ny) < MIN_PX) { const m = kmText(MIN_PX * (src.deg ? 10 : src.px) / 1000); return 'Your area is ' + sizeText(a) + '. ' + LARGER[how] + ' of at least ' + m + ' × ' + m + ' km: a sample needs room.'; }
    return null;
  }
  const howOf = (from) => (/^file:/.test(from || '') ? 'file' : from === 'view' ? 'view' : from === 'aoi' ? 'aoi' : 'draw');
  const areaText = (src, a) => 'Your area: ' + sizeText(a) + ', ' + km2Text(km2Of(a)) + '. This map fits up to about ' + limitKm2(src, midLat(a)) + ' here.';

  /* ---------------- search ---------------- */
  /* the tiles of one map that touch the area: [{id, href, code, bbox, f}] */
  async function search(src, a, signal) {
    const body = { collections: [src.collection], bbox: a.map((v) => +v.toFixed(6)), limit: 100,
      datetime: src.year + '-01-01T00:00:00Z/' + src.year + '-12-31T23:59:59Z' };
    const res = await fetchJson(PC + '/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    const feats = Array.isArray(res && res.features) ? res.features : [], seen = new Set();
    return feats.filter((f) => {
      const p = (f && f.properties) || {}, dt = String(p.start_datetime || p.datetime || '');
      if (!f || seen.has(f.id) || !f.assets || !f.assets[src.asset] || dt.slice(0, 4) !== String(src.year)) return false;
      if (src.version && p['esa_worldcover:product_version'] && String(p['esa_worldcover:product_version']) !== src.version) return false;
      seen.add(f.id); return true;
    }).map((f) => {
      const p = f.properties || {}, as = f.assets[src.asset], code = +String(as['proj:epsg'] || p['proj:epsg'] || as['proj:code'] || p['proj:code'] || '').replace(/^EPSG:/i, '') || null;
      return { id: f.id, href: String(as.href || '').split('?')[0], code, bbox: f.bbox, f, datetime: p.start_datetime || p.datetime || null };
    });
  }
  /* the class table of the map: names from the catalogue (classification:classes or file:values), colours from its
     colour hints, else the built-in table; the NoData value is not a class */
  function classesOf(src, f) {
    const as = (f && f.assets && f.assets[src.asset]) || {}, built = new Map(src.table.map((t) => [String(t[0]), t])), out = new Map();
    for (const c of as['classification:classes'] || []) {
      if (c == null || c.value == null || +c.value === ND) continue;
      const t = built.get(String(c.value)), hint = /^[0-9a-f]{6}$/i.test(c['color-hint'] || '') ? '#' + c['color-hint'].toLowerCase() : null;
      out.set(String(c.value), { code: String(c.value), name: String(c.description || c.name || (t && t[1]) || c.value), colour: hint || (t ? t[2] : '#888888'), include: !(t && t[3]) });
    }
    for (const v of as['file:values'] || []) for (const x of (v && v.values) || []) {
      if (+x === ND || out.has(String(x))) continue;
      const t = built.get(String(x));
      out.set(String(x), { code: String(x), name: String(v.summary || (t && t[1]) || x), colour: t ? t[2] : '#888888', include: !(t && t[3]) });
    }
    for (const t of src.table) if (!out.has(String(t[0]))) out.set(String(t[0]), { code: String(t[0]), name: t[1], colour: t[2], include: !t[3] });
    return Array.from(out.values()).sort((x, y) => +x.code - +y.code);
  }

  /* ---------------- reading the files ---------------- */
  const heads = new Map();                    // unsigned href -> header, kept while one map is being made
  const TILE_FAIL = 'A tile of the map could not be read. Try again in a minute.';
  /* the user's signal with a time limit, so a stalled request ends in a message instead of a progress bar that runs on */
  const REQ_MS = 60000, READ_MS = 180000;
  function timed(signal, ms) {
    if (typeof AbortSignal === 'undefined' || !AbortSignal.timeout) return signal;
    const t = AbortSignal.timeout(ms);
    return !signal ? t : AbortSignal.any ? AbortSignal.any([signal, t]) : signal;
  }
  const wait = (ms, signal) => new Promise((ok) => setTimeout(ok, ms)).then(() => stop(signal));
  async function probe(url, signal) {
    try { const r = await fetch(url, { headers: { Range: 'bytes=0-1' }, signal: timed(signal, REQ_MS) }); return r.status; }
    catch (e) { stop(signal); return 0; }                      // stopped by the user: AbortError; out of time or a network error: 0
  }
  /* one transient failure is tried once more, with a new signature, before the build ends */
  async function openTile(href, signing, signal) {
    if (heads.has(href)) return heads.get(href);
    try { return await openTile1(href, signing, signal, null); }
    catch (e) {
      if (!e || !e.retry || (signal && signal.aborted) || offline()) throw e;
      await wait(1500, signal);
      return openTile1(href, signing, signal, e.retry);
    }
  }
  async function openTile1(href, signing, signal, stale) {
    let url = signing ? await PV.stac.sign(href, typeof stale === 'string' ? stale : null) : href;
    let st = await probe(url, signal);
    if ((st === 403 || st === 409) && signing) { url = await PV.stac.sign(href, url); st = await probe(url, signal); }
    if (st === 401 || st === 403 || st === 409) throw fail('The map files cannot be read right now (access refused). Try again in a minute.', 'access');
    if (offline()) throw fail(OFFLINE, 'offline');
    if (!st || st >= 400) { const e = fail(TILE_FAIL, 'tile'); e.retry = url; throw e; }
    let img;
    try { img = await (await GeoTIFF.fromUrl(url, { allowFullFile: false }, timed(signal, REQ_MS))).getImage(0); }
    catch (e) { stop(signal); const f = fail(TILE_FAIL, 'tile'); f.retry = url; throw f; }
    stop(signal);
    if (img.getSamplesPerPixel() !== 1 || (img.fileDirectory.BitsPerSample || [8])[0] !== 8) throw fail('This map is not stored as one band of class codes. Choose another map.', 'format');
    const o = img.getOrigin(), r = img.getResolution(), k = img.getGeoKeys() || {};
    const code = k.ProjectedCSTypeGeoKey && k.ProjectedCSTypeGeoKey !== 32767 ? k.ProjectedCSTypeGeoKey : k.GeographicTypeGeoKey && k.GeographicTypeGeoKey !== 32767 ? k.GeographicTypeGeoKey : null;
    const origin = PV.raster && PV.raster.originOf ? PV.raster.originOf(img) : o;
    const h = { img, code, origin: [origin[0], origin[1]], pixel: [r[0], r[1]], width: img.getWidth(), height: img.getHeight(), nodata: img.getGDALNoData() };
    heads.set(href, h);
    return h;
  }
  async function pool(list, fn) {
    const out = new Array(list.length); let next = 0;
    const lane = async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); } };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length) }, lane));
    return out;
  }
  const crsOf = (code) => (PV.stac && PV.stac.crsFor ? PV.stac.crsFor(code, 'from the catalogue') : PV.crs.fromEpsg(code, 'from the catalogue'));

  /* the box (lon/lat) in a system: a densified outline */
  function boxIn(crs, a) {
    const tr = PV.crs.transformer(PV.crs.fromEpsg(4326), crs), n = 16;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i <= n; i++) for (const [lo, la] of [[a[0] + (a[2] - a[0]) * i / n, a[1]], [a[0] + (a[2] - a[0]) * i / n, a[3]], [a[0], a[1] + (a[3] - a[1]) * i / n], [a[2], a[1] + (a[3] - a[1]) * i / n]]) {
      const [x, y] = tr(lo, la);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
  }
  const aligned = (a, b) => {
    if (a.code !== b.code || Math.abs(a.pixel[0] - b.pixel[0]) > 1e-9 * Math.abs(a.pixel[0]) || Math.abs(a.pixel[1] - b.pixel[1]) > 1e-9 * Math.abs(a.pixel[1])) return false;
    const fx = (b.origin[0] - a.origin[0]) / a.pixel[0], fy = (b.origin[1] - a.origin[1]) / a.pixel[1];
    return Math.abs(fx - Math.round(fx)) < 1e-6 && Math.abs(fy - Math.round(fy)) < 1e-6;
  };

  /* The source block: the tiles, the grid of the window and the class table. Opens the header of every tile (signed),
     so the grid comes from the files themselves. area: [w, s, e, n]; o: {signal, onProgress, from: 'drawn'|'view'|'aoi'|'file:name'} */
  async function plan(src, area, o) {
    o = o || {};
    const prog = o.onProgress || (() => {}), how = howOf(o.from);
    area = PV.wrapLonBox(area);                                  // a box drawn on a copy of the world
    const bad = areaProblem(src, area, how); if (bad) throw fail(bad, PV.crossesAntimeridian(area) ? 'meridian' : 'size');
    heads.clear();
    prog('Finding the tiles', 0.02);
    const items = await search(src, area, o.signal);
    stop(o.signal);
    if (!items.length) throw fail('No map tiles cover your area (open sea, or outside the map). Draw another area.', 'none');
    let done = 0;
    const H = await pool(items, async (it) => { const h = await openTile(it.href, 'planetary-computer', o.signal); done++; prog('Opening tile ' + done + ' of ' + items.length, 0.02 + 0.08 * done / items.length); return h; });
    stop(o.signal);
    items.forEach((it, i) => { it.h = H[i]; it.code = H[i].code || it.code; });
    if (items.some((it) => !it.code || !crsOf(it.code))) throw fail('This map uses a coordinate system the page does not know. Choose another map.', 'crs');
    /* the target grid: the grid of the tiles when they share one; else the UTM zone of the area centre */
    const lon = (area[0] + area[2]) / 2, lat = (area[1] + area[3]) / 2;
    let ref = items[0].h;
    const one = items.every((it) => aligned(ref, it.h));
    if (!one) {
      const zone = Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1)), want = (lat >= 0 ? 32600 : 32700) + zone;
      const hit = items.find((it) => it.code === want);
      if (hit) ref = hit.h;
    }
    const crs = crsOf(ref.code), px = Math.abs(ref.pixel[0]), py = Math.abs(ref.pixel[1]), ox = ref.origin[0], oy = ref.origin[1];
    const [x0, y0, x1, y1] = crs.units === 'degree' ? area : boxIn(crs, area);
    const c0 = Math.floor((x0 - ox) / px + 1e-6), c1 = Math.ceil((x1 - ox) / px - 1e-6), r0 = Math.floor((oy - y1) / py + 1e-6), r1 = Math.ceil((oy - y0) / py - 1e-6);   // outward to pixel edges; 1e-6 pixel absorbs rounding
    const W = c1 - c0, Hh = r1 - r0;
    if (W * Hh > MAX_PX || Math.min(W, Hh) < MIN_PX) throw fail(areaProblem(src, area, how) || (W * Hh > MAX_PX ? 'Your area is a little too large for this map. ' + SMALLER[how] : 'Your area is a little too small for a sample. ' + LARGER[how] + ' a little larger.'), 'size');
    /* tiles on the target grid first, then the others; inside each group by id: the first one with a class wins */
    items.sort((a, b) => (aligned(ref, a.h) ? 0 : 1) - (aligned(ref, b.h) ? 0 : 1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const ring = [[area[0], area[1]], [area[2], area[1]], [area[2], area[3]], [area[0], area[3]], [area[0], area[1]]].map((p) => p.map((v) => +v.toFixed(6)));
    return {
      kind: 'landcover', version: 1, api: PC, provider: PC_NAME, collection: src.collection, title: src.title, year: src.year, signing: 'planetary-computer',
      datetime: items[0].datetime,
      items: items.map((it) => ({ id: it.id, href: it.href, crs: 'EPSG:' + it.code, origin: it.h.origin.slice(), pixel: it.h.pixel.slice(0, 2), width: it.h.width, height: it.h.height })),
      area_lonlat: area.map((v) => +v.toFixed(6)), area_polygon: { type: 'Polygon', coordinates: [ring] }, area_from: o.from || 'drawn',
      target_grid: { crs: 'EPSG:' + ref.code, origin: [ox + c0 * px, oy - r0 * py], pixel: [px, -py], width: W, height: Hh },
      resampling: 'nearest', aligned: items.every((it) => aligned(ref, it.h)), nodata: ND,
      classes: classesOf(src, items[0].f).map((c) => ({ code: c.code, name: c.name, colour: c.colour, include: c.include })),
      licence: src.licence, credit: src.credit, doi: src.doi
    };
  }

  /* ---------------- putting one tile on the target grid ----------------
     T: {crs, x0, y0, px, py (positive), W, H, data}; s: {crs, x0, y0, px, py, w, h, data, nd}. Fills only pixels that are
     still NoData. On the same grid a copy; otherwise nearest with an exact transform of every pixel centre. */
  async function paint(T, s, onRows) {
    const fx = (s.x0 - T.x0) / T.px, fy = (T.y0 - s.y0) / T.py;
    const copy = PV.crs.same(T.crs, s.crs) && Math.abs(s.px - T.px) <= 1e-9 * T.px && Math.abs(s.py - T.py) <= 1e-9 * T.py && Math.abs(fx - Math.round(fx)) < 1e-6 && Math.abs(fy - Math.round(fy)) < 1e-6;
    const nd = s.nd, D = T.data;
    if (copy) {
      const dx = Math.round(fx), dy = Math.round(fy);
      for (let r = Math.max(0, -dy), r1 = Math.min(s.h, T.H - dy); r < r1; r++) {
        const o = (r + dy) * T.W + dx, so = r * s.w;
        for (let c = Math.max(0, -dx), c1 = Math.min(s.w, T.W - dx); c < c1; c++) { const v = s.data[so + c]; if (v !== nd && v !== ND && D[o + c] === ND) D[o + c] = v; }
      }
      return 'copy';
    }
    const t = PV.crs.transformer(T.crs, s.crs);
    for (let j = 0; j < T.H; j++) {
      const y = T.y0 - (j + 0.5) * T.py, o = j * T.W;
      for (let i = 0; i < T.W; i++) {
        if (D[o + i] !== ND) continue;
        const p = t(T.x0 + (i + 0.5) * T.px, y);
        const c = Math.floor((p[0] - s.x0) / s.px), r = Math.floor((s.y0 - p[1]) / s.py);
        if (c < 0 || r < 0 || c >= s.w || r >= s.h) continue;
        const v = s.data[r * s.w + c]; if (v !== nd && v !== ND) D[o + i] = v;
      }
      if (onRows && j % 64 === 63) await onRows(j / T.H);
    }
    return 'nearest';
  }
  /* the window of a tile that the target grid needs, in its own pixels (clipped to the file); null when none */
  function windowOf(T, h) {
    const hp = { x0: h.origin[0], y0: h.origin[1], px: Math.abs(h.pixel[0]), py: Math.abs(h.pixel[1]) }, crs = crsOf(h.code);
    let bx;
    if (PV.crs.same(T.crs, crs)) bx = [T.x0, T.y0 - T.H * T.py, T.x0 + T.W * T.px, T.y0];
    else {
      const tr = PV.crs.transformer(T.crs, crs), n = 32;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let k = 0; k <= n; k++) for (const [u, v] of [[k / n, 0], [k / n, 1], [0, k / n], [1, k / n]]) {
        const [x, y] = tr(T.x0 + u * T.W * T.px, T.y0 - v * T.H * T.py);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      bx = [x0, y0, x1, y1];
    }
    const m = PV.crs.same(T.crs, crs) ? 0 : 2;
    const c0 = Math.max(0, Math.floor((bx[0] - hp.x0) / hp.px + 1e-9) - m), c1 = Math.min(h.width, Math.ceil((bx[2] - hp.x0) / hp.px - 1e-9) + m);
    const r0 = Math.max(0, Math.floor((hp.y0 - bx[3]) / hp.py + 1e-9) - m), r1 = Math.min(h.height, Math.ceil((hp.y0 - bx[1]) / hp.py - 1e-9) + m);
    if (!(c1 > c0 && r1 > r0)) return null;
    return { win: [c0, r0, c1, r1], crs, x0: hp.x0 + c0 * hp.px, y0: hp.y0 - r0 * hp.py, px: hp.px, py: hp.py };
  }

  /* ---------------- the map in memory ---------------- */
  /* read like a GeoTIFFImage: window (outside the image takes fillValue), and width/height by nearest at pixel centres */
  function memImg(a, w, h) {
    return {
      getWidth: () => w, getHeight: () => h, getTileWidth: () => 256, getTileHeight: () => 256, getSamplesPerPixel: () => 1,
      readRasters: async (o) => {
        o = o || {};
        const win = o.window || [0, 0, w, h], ww = win[2] - win[0], wh = win[3] - win[1], ow = o.width || ww, oh = o.height || wh;
        const fill = o.fillValue != null ? o.fillValue : ND, r = new Uint8Array(ow * oh);
        for (let y = 0; y < oh; y++) {
          const sy = win[1] + (oh === wh ? y : Math.floor(((y + 0.5) * wh) / oh)), row = sy * w;
          for (let x = 0; x < ow; x++) { const sx = win[0] + (ow === ww ? x : Math.floor(((x + 0.5) * ww) / ow)); r[y * ow + x] = sy < 0 || sy >= h || sx < 0 || sx >= w ? fill : a[row + sx]; }
        }
        const out = (o.samples || [0]).map(() => r);
        out.width = ow; out.height = oh;
        return out;
      }
    };
  }
  /* a smaller level of a map of class codes: every pixel takes the class at its centre (nearest), never a mix */
  function thin(a, w, h, f) {
    const w2 = Math.ceil(w / f), h2 = Math.ceil(h / f), o = new Uint8Array(w2 * h2);
    for (let y = 0; y < h2; y++) { const row = Math.min(h - 1, Math.floor((y + 0.5) * f)) * w; for (let x = 0; x < w2; x++) o[y * w2 + x] = a[row + Math.min(w - 1, Math.floor((x + 0.5) * f))]; }
    return { a: o, w: w2, h: h2 };
  }
  /* Levels for the pictures of a map larger than a file may be without overviews (the preview on the map, the figure of
     the report). The class areas and the sample never use them: they read every pixel (R.exactMax). */
  function levels(data, W, H) {
    const cap = (PV.mapclass && PV.mapclass.AREA_MAX_PIXELS) || 40e6, out = [];
    if (W * H <= cap) return out;
    for (let f = 2; Math.max(W, H) / (f / 2) > OVR_STOP; f *= 2) { const l = thin(data, W, H, f); out.push({ img: memImg(l.a, l.w, l.h), factor: W / l.w }); }
    return out;
  }
  async function contentSha(a) {
    const one = await PV.sha256(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    return PV.sha256(new TextEncoder().encode('pv-content-1|' + one));
  }
  /* the centre of the area to about 1 km, for the name of the map and its files */
  const latLon = (a) => { const la = (a[1] + a[3]) / 2, lo = (a[0] + a[2]) / 2; return [Math.abs(la).toFixed(2) + (la >= 0 ? ' N' : ' S'), Math.abs(lo).toFixed(2) + (lo >= 0 ? ' E' : ' W')]; };
  const hex = (c) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c || ''); return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null; };

  /* Build the map from a source block (a new plan, or the block of a sampling record). o: {signal, onProgress} */
  async function build(blk, o) {
    o = o || {};
    const prog = o.onProgress || (() => {});
    const g = blk.target_grid, crs = crsOf(+String(g.crs).replace(/^EPSG:/i, ''));
    if (!crs) throw fail('This map uses a coordinate system the page does not know (' + g.crs + ').', 'crs');
    const W = g.width, H = g.height;
    if (!(W > 0 && H > 0) || W * H > MAX_PX * 1.01) throw fail('Your area is too large for this map. Draw a smaller area.', 'size');
    let data;
    try { data = new Uint8Array(W * H); } catch (e) { throw fail('Not enough memory for this area. Draw a smaller area.', 'memory'); }
    const T = { crs, x0: g.origin[0], y0: g.origin[1], px: Math.abs(g.pixel[0]), py: Math.abs(g.pixel[1]), W, H, data };
    const how = [];
    try {
      for (let k = 0; k < blk.items.length; k++) {
        const it = blk.items[k];
        stop(o.signal);
        prog('Reading tile ' + (k + 1) + ' of ' + blk.items.length, 0.1 + 0.75 * k / blk.items.length);
        const h = await openTile(it.href, blk.signing, o.signal);
        if (Math.abs(Math.abs(h.pixel[0]) - Math.abs(it.pixel[0])) > 1e-9 * Math.abs(it.pixel[0]) || h.width !== it.width || h.height !== it.height ||
          Math.abs(h.origin[0] - it.origin[0]) > 1e-6 * Math.abs(it.pixel[0]) || Math.abs(h.origin[1] - it.origin[1]) > 1e-6 * Math.abs(it.pixel[1]))
          throw fail('A tile of the map is not the one the sample was made with (the provider changed the files).', 'changed');
        const w = windowOf(T, h);
        if (!w) continue;
        let d;
        try { d = await h.img.readRasters({ window: w.win, samples: [0], interleave: false, fillValue: ND, signal: timed(o.signal, READ_MS) }); }
        catch (e) {
          if (o.signal && o.signal.aborted) throw new DOMException('Stopped', 'AbortError');
          if (e instanceof RangeError) throw e;
          throw fail(offline() ? OFFLINE : TILE_FAIL, 'tile');   // a read error, or out of time
        }
        stop(o.signal);
        const s = { crs: w.crs, x0: w.x0, y0: w.y0, px: w.px, py: w.py, w: w.win[2] - w.win[0], h: w.win[3] - w.win[1], data: d[0], nd: h.nodata != null ? h.nodata : blk.nodata };
        how.push(await paint(T, s, async (f) => { prog('Fitting tile ' + (k + 1) + ' of ' + blk.items.length + ' onto the grid', 0.1 + 0.75 * (k + f) / blk.items.length); await new Promise((r) => setTimeout(r, 0)); stop(o.signal); }));
      }
    } catch (e) {
      heads.clear();
      if (e && e.name === 'AbortError') throw e;
      if (e instanceof RangeError) throw fail('Not enough memory for this area. Draw a smaller area.', 'memory');
      throw e;
    }
    heads.clear();
    let any = false; for (let i = 0; i < data.length; i++) if (data[i] !== ND) { any = true; break; }
    if (!any) throw fail('Your area holds only NoData (sea, or no map there). Draw another area.', 'empty');
    prog('Checking the pixels', 0.9);
    const sha = await contentSha(data);
    const src = sourceOf(blk), [la, lo] = latLon(blk.area_lonlat);
    const pal = new Array(256).fill(null);
    for (const c of blk.classes || []) { const v = +c.code; if (v >= 0 && v < 256) pal[v] = hex(c.colour); }
    const R = {
      name: (blk.title || 'Land cover') + ', ' + sizeText(blk.area_lonlat) + ' around ' + la + ', ' + lo, size: null, isFile: false, virtual: true, landcover: true, tiff: null,
      img: memImg(data, W, H), ovr: levels(data, W, H), exactMax: W * H, W, H, nb: 1, names: [blk.title || 'Land cover'], nodata: ND, dtype: 'UInt8', isFloat: false, tiled: false, tileW: 256, tileH: 256,
      compression: 'held in memory', origin: [T.x0, T.y0], res: [T.px, -T.py], rotated: false, px: T.px, py: T.py, crs, bbox: [T.x0, T.y0 - H * T.py, T.x0 + W * T.px, T.y0], blob: null,
      source: Object.assign({}, blk, { loaded_utc: new Date().toISOString() }), contentSha: sha, bytes: data.byteLength, palette: pal, resampled: how.includes('nearest')
    };
    R.stem = ((src && src.short) || 'land-cover') + '_' + la.replace(/ /, '') + '_' + lo.replace(/ /, '');
    R.nodataText = PV.raster ? PV.raster.nodataText(ND, 'UInt8') : '0';
    R.fill = ND;
    R.fingerprint = [W, H, 1, 'UInt8', T.x0.toFixed(4), T.y0.toFixed(4), T.px.toPrecision(8)].join('|');
    prog('Done', 1);
    return R;
  }
  /* the map object of sample.html and compare.html (as PV.mapclass.openRaster gives for a file) */
  function asMap(R) {
    const palette = {};
    for (const c of R.source.classes || []) palette[c.code] = c.colour;
    return { kind: 'raster', name: R.name, stem: R.stem, size: null, R, crs: R.crs, palette, hasPalette: true, sha256: null, source: R.source, contentSha: R.contentSha, file: null };
  }
  /* the source block as the sampling record keeps it */
  const recordSource = (M) => JSON.parse(JSON.stringify(M.source));
  /* one line about where the map came from, for the pages and the sampling plan */
  const creditLine = (blk) => (blk ? blk.credit + '. ' + blk.licence + (blk.doi ? ', doi:' + blk.doi : '') : '');
  const summary = (blk) => [blk.title, sizeText(blk.area_lonlat), blk.items.length + (blk.items.length === 1 ? ' tile' : ' tiles') + ' from ' + blk.provider].join(', ');

  PV.landcover = { SOURCES, source, sourceOf, search, plan, build, asMap, recordSource, creditLine, summary, areaProblem, areaText, limitText, km2Max, sizeText, sizeKm, kmText, classesOf, contentSha,
    MAX_PX, MIN_PX, PC, _paint: paint, _memImg: memImg, _heads: heads };
})();
