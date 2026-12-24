/* Point Verification: the provider's own water mask of a satellite image, for the index views of vegetation. AGPL-3.0-or-later
   In NDVI, NDRE and GNDVI water has no value and is drawn black (js/views.js): over water the index of two very small
   reflectances can take any value, also that of dense vegetation. Which pixels are water is read from the quality file
   the provider gives with the scene, never from the map under assessment:
     Sentinel-2 L2A                  scene classification SCL, class 6, 20 m
     Landsat Collection 2 Level-2    QA_PIXEL, bit 7, 30 m
   The mask is one bit per pixel on the grid of the image (nearest neighbour). It is not a band: the band list, the
   pixels, their checksum and the fingerprint of the image are the same with it and without it. In an image of several
   tiles the mask follows the tiles: every pixel takes the quality file of the tile it came from (js/vraster.js).

   Two interpreters of one project must see the same pixels black, so the project decides, not the network of the day:
   the project file holds the checksum of every mask in use (index_values.water), and settle() compares it with the mask
   of the image that was opened. The same: used. Missing or different: labelling waits (js/app.js) while a view that needs
   it is on. A project without a mask (its coordinator could not read it, or it was made before 0.5.0): nobody gets one.

   R.water, on a raster of js/raster.js, js/vraster.js or js/composite.js:
     masks  [{of: 'image' or 'satellite', asset, class or bit, sha256, water_pixels, pixels, ...}]
     of     for each band the number of its mask in that list (-1: none)
     read   (k, opts) => one Uint8Array (1 = water) per mask, for the pixels readRasters(opts) gives at overview k (-1: full size) */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const TAG = 65010, NAME = 'PVWater', WAIT_MS = 30000;
  /* a tag of the private range: GDAL and versions of the page that do not know it pass over it */
  if (window.GeoTIFF && GeoTIFF.globals && GeoTIFF.globals.fieldTagNames) GeoTIFF.globals.fieldTagNames[TAG] = NAME;

  /* ---------------- which images have one ---------------- */
  /* is a vegetation index possible with these bands of the scene? alone: NIR with Red, Green or RedEdge; added to the
     user's image: any of the four, since the other band can be the user's */
  function wanted(names, added) {
    const r = new Set((names || []).map((n) => PV.views.suggestRole(n))), any = r.has('Red') || r.has('Green') || r.has('RedEdge');
    return added ? any || r.has('NIR') : any && r.has('NIR');
  }
  /* the entry of the source block: file and rule, without a checksum until it has been read. null: this source has no
     such file or no use for it. added: bands added to the user's image */
  function entry(src, f, names, added) {
    const w = src && src.water; if (!w || !wanted(names, added)) return null;
    const a = f && f.assets && f.assets[w.asset], e = { asset: w.asset, href: a && a.href ? String(a.href).split('?')[0] : null };
    if (w.bit != null) e.bit = w.bit; else e.class = w.class;
    return a && a.href ? e : gone(e);
  }
  /* the entry of a mask that could not be read when the image was chosen: every later load leaves it out too */
  const gone = (e) => Object.assign({}, e, { sha256: null, note: 'could not be read when the image was chosen, so no one uses it' });
  const test = (e) => (e.bit != null ? (v) => (v >> e.bit) & 1 : (v) => (v === e.class ? 1 : 0));
  const bitsOf = (a, e) => { const t = test(e), o = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) o[i] = t(a[i]); return o; };
  const sum = (m) => { let n = 0; for (let i = 0; i < m.length; i++) n += m[i]; return n; };
  const shaOf = async (m, w, h) => PV.sha256(new TextEncoder().encode('pv-water-1|' + w + 'x' + h + '|' + (await PV.sha256(m))));
  const ruleText = (e) => (/^scl$/i.test(e.asset) ? 'SCL' : /^qa_pixel$/i.test(e.asset) ? 'QA_PIXEL' : e.asset) + (e.bit != null ? ' bit ' + e.bit : ' class ' + e.class);
  const infoOf = (blk, e, of) => Object.assign({ of, provider: blk.provider, collection: blk.collection, item: blk.item, asset: e.asset }, e.bit != null ? { bit: e.bit } : { class: e.class }, { sha256: e.sha256, water_pixels: e.water_pixels, pixels: e.pixels });
  /* read a mask with fn(signal), which gives {data (0/1), w, h}, for an entry that waits for it: a new one (no checksum yet)
     or one of a project (its checksum is expected). Never an error: the image loads without it. Returns {entry, got}.
     ms: how long to wait for it (an image of several tiles reads one quality file per tile) */
  async function fetchMask(e, fn, signal, ms) {
    if (!e || e.sha256 === null) return { entry: e, got: null };
    const lim = PV.stac.limited(signal, ms || WAIT_MS);
    let got = null;
    /* a read that does not answer is given up too, also where the library does not watch the signal */
    try { got = await Promise.race([fn(lim.signal), new Promise((_, no) => lim.signal.addEventListener('abort', () => no(new Error('no answer')), { once: true }))]); }
    catch (x) { if (signal && signal.aborted) throw new DOMException('Stopped', 'AbortError'); got = null; }
    finally { lim.done(); }
    if (!got) return { entry: e.sha256 ? e : gone(e), got: null };
    const sha = await shaOf(got.data, got.w, got.h), n = sum(got.data);
    return { entry: e.sha256 ? e : Object.assign({}, e, { sha256: sha, water_pixels: n, pixels: got.data.length }), got: Object.assign(got, { sha256: sha, water_pixels: n }) };
  }

  /* ---------------- the mask of an image on its own ---------------- */
  /* an overview pixel is water when at least half of the pixels it stands for are */
  function levelOf(m, W, H, w, h) {
    const f = Math.pow(2, Math.round(Math.log2(W / w))), o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let j = y * f, je = Math.min(H, j + f); j < je; j++) for (let i = x * f, ie = Math.min(W, i + f); i < ie; i++) { s += m[j * W + i]; n++; }
      o[y * w + x] = n && 2 * s >= n ? 1 : 0;
    }
    return o;
  }
  /* m: the mask on the full grid of R; info: its entry in R.water.masks; bands: the bands it belongs to (the first ones).
     The pixels are picked as the image itself picks them: js/vraster.js for an image in memory, geotiff.js for a file */
  function attach(R, m, info, bands) {
    const levels = new Map();
    const level = (k) => {
      if (k < 0) return { a: m, w: R.W, h: R.H };
      if (!levels.has(k)) { const o = R.ovr[k].img, w = o.getWidth(), h = o.getHeight(); levels.set(k, { a: levelOf(m, R.W, R.H, w, h), w, h }); }
      return levels.get(k);
    };
    const inMem = !!R.virtual;
    R.water = {
      masks: [info], of: Array.from({ length: R.nb }, (_, b) => (b < bands ? 0 : -1)), full: m,
      read: async (k, o) => {
        const l = level(k), win = (o && o.window) || [0, 0, l.w, l.h], ww = win[2] - win[0], wh = win[3] - win[1], ow = (o && o.width) || ww, oh = (o && o.height) || wh;
        const at = (i, n, len, from) => from + (n === len ? i : inMem ? Math.floor(((i + 0.5) * len) / n) : Math.min(Math.round((len / n) * i), len - 1));
        const out = new Uint8Array(ow * oh);
        for (let y = 0; y < oh; y++) { const r = at(y, oh, wh, win[1]); if (r < 0 || r >= l.h) continue; for (let x = 0; x < ow; x++) { const c = at(x, ow, ww, win[0]); if (c >= 0 && c < l.w) out[y * ow + x] = l.a[r * l.w + c]; } }
        return [out];
      }
    };
    return R;
  }

  /* ---------------- the mask inside a GeoTIFF copy (js/tiffwrite.js) ----------------
     One private tag of the first directory: a line of JSON, then the bits of the mask row by row, deflated. The copy of
     an image of several tiles (js/vraster.js) holds, after the mask or without one, the number of the tile of every
     pixel (one byte each, deflated), so the labelling screen can say the date at a point with the copy too. */
  const pipe = async (u, s) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(s)).arrayBuffer());
  const tileSha = async (a, w, h) => PV.sha256(new TextEncoder().encode('pv-tiles-1|' + w + 'x' + h + '|' + (await PV.sha256(a))));
  async function encode(R) {
    const w = R.water, i = w && w.full && w.masks[0], idx = R.mosaic && R.mosaic.idx; if (!i && !idx) return null;
    const z = typeof CompressionStream === 'function', pack = async (u) => (z ? pipe(u, new CompressionStream('deflate')) : u);
    let body = new Uint8Array(0), tiles = null;
    if (i) {
      const bits = new Uint8Array(Math.ceil(w.full.length / 8));
      for (let k = 0; k < w.full.length; k++) if (w.full[k]) bits[k >> 3] |= 128 >> (k & 7);
      body = await pack(bits);
    }
    if (idx) tiles = await pack(idx);
    const head = new TextEncoder().encode(JSON.stringify(Object.assign({ pv_water: 1, width: R.W, height: R.H, bands: i ? w.of.filter((x) => x >= 0).length : 0, enc: z ? 'deflate' : 'raw', mask: i || null },
      tiles ? { mask_bytes: body.length, tiles: { sha256: await tileSha(idx, R.W, R.H) } } : {})) + '\n');
    const out = new Uint8Array(head.length + body.length + (tiles ? tiles.length : 0)); out.set(head); out.set(body, head.length); if (tiles) out.set(tiles, head.length + body.length);
    return out;
  }
  /* {m, info, bands, tiles} of the first directory of a file, or null: no such tag, or one that does not hold what it
     says. m: the mask (null when the copy has none); tiles: the tile of every pixel (null for an image of one scene) */
  async function decode(img) {
    const t = img && img.fileDirectory && img.fileDirectory[NAME]; if (!t || !t.length) return null;
    try {
      const u = Uint8Array.from(t), nl = u.indexOf(10), h = JSON.parse(new TextDecoder().decode(u.subarray(0, nl))), all = u.slice(nl + 1), W = img.getWidth(), H = img.getHeight();
      if (h.pv_water !== 1 || h.width !== W || h.height !== H || (!h.mask && !h.tiles)) return null;
      const cut = h.tiles ? h.mask_bytes || 0 : all.length, unpack = async (b) => (h.enc === 'deflate' ? pipe(b, new DecompressionStream('deflate')) : b);
      let m = null, tiles = null;
      if (h.mask) {
        const bits = await unpack(all.subarray(0, cut)); m = new Uint8Array(W * H);
        for (let k = 0; k < m.length; k++) m[k] = (bits[k >> 3] >> (7 - (k & 7))) & 1;
        if ((await shaOf(m, W, H)) !== h.mask.sha256) return null;
      }
      if (h.tiles) { tiles = await unpack(all.subarray(cut)); if (tiles.length !== W * H || (await tileSha(tiles, W, H)) !== h.tiles.sha256) return null; }
      return { m, info: h.mask || null, bands: h.bands, tiles };
    } catch (e) { return null; }
  }
  /* a file just opened (js/raster.js). R.tileMap: the tile of every pixel, for a copy of an image of several tiles; it
     becomes R.mosaic once the file is known to be the image of the project (js/stacpanel.js, checkCopy) */
  async function fromFile(R) { const d = await decode(R.img); if (d && d.m) attach(R, d.m, d.info, d.bands); if (d && d.tiles) R.tileMap = d.tiles; return R; }

  /* ---------------- the project decides ---------------- */
  const expected = (pr) => { const m = pr && pr.index_values && pr.index_values.water && pr.index_values.water.masks; return Array.isArray(m) ? m.filter((x) => x && x.sha256) : []; };
  /* Bring the masks of the open image R in line with the project pr. R.waterBad says why labelling waits: 'missing' or
     'changed'. A GeoTIFF copy that has lost its mask (saved again by other software) gets it from the catalogue, if it can */
  async function settle(R, pr) {
    const want = expected(pr);
    if (R.waterOwn === undefined) R.waterOwn = R.water || null;   // as the image came: another project may follow (compare.html)
    R.water = R.waterOwn; R.waterBad = ''; R.waterWant = want;
    if (!want.length) { R.water = null; return R; }
    const have = () => (R.water ? R.water.masks : []), hit = (w) => have().some((m) => m.of === w.of && m.sha256 === w.sha256);
    if (!want.every(hit) && !R.virtual && R.copyOf && R.source && R.source.water_mask && PV.vraster && PV.vraster.waterOf) {
      try { const g = await PV.vraster.waterOf(R.source, {}); if (g.got) attach(R, g.got.data, Object.assign(infoOf(R.source, g.entry, 'image'), { sha256: g.got.sha256, water_pixels: g.got.water_pixels }), R.source.bands.length); R.waterOwn = R.water; } catch (e) { /* stays missing */ }
      if (PV.vraster._opened) PV.vraster._opened.clear();
    }
    if (!want.every(hit)) { R.waterBad = want.some((w) => have().some((m) => m.of === w.of) && !hit(w)) ? 'changed' : 'missing'; R.water = null; return R; }
    if (have().length > want.length) { const keep = R.water, ok = keep.masks.map((m) => want.some((w) => w.of === m.of)); R.water = Object.assign({}, keep, { of: keep.of.map((i) => (i >= 0 && ok[i] ? i : -1)) }); }
    return R;
  }
  /* the message of R.waterBad (js/app.js; js/ai_judge.js: judge, which has its own words for trying again) */
  function badText(R, judge) {
    const copy = !R.virtual, how = judge ? (R.composite ? 'Open the raster again' : 'Press Load the project image') : 'Press ' + (R.composite ? 'Load the bands' : 'Load it') + ' in step 1';
    if (R.waterBad === 'changed') return 'The provider\'s water mask is not the one of the project, so other pixels would be black here. ' + (R.composite || (copy && !R.copyOf) ? 'Ask the coordinator.' : 'Ask the coordinator for a GeoTIFF copy of the image.');
    return 'The project draws water black by the provider\'s mask, and ' + (copy ? 'this file does not have it. ' + (R.copyOf ? how + ', or open the copy the coordinator saved.' : 'Ask the coordinator for the original file.') : 'it could not be read now. ' + how + ' to try again.');
  }

  /* the masks behind a view: their numbers in R.water.masks (js/views.js) */
  const masksFor = (R, bands) => (R && R.water ? Array.from(new Set(bands.map((b) => R.water.of[b]))).filter((i) => i >= 0) : []);
  /* a satellite image of the kind that has a mask, in a file without one: a copy saved before 0.5.0, or made elsewhere
     (known by the collection or the scene its GDAL metadata names) */
  function lostBy(R) {
    if (!R || R.virtual || R.water || !PV.stac || !R.img || !R.img.getGDALMetadata) return null;
    try {
      const m = R.img.getGDALMetadata() || {}, c = m.COLLECTION, it = String(m.ITEM || ''), id = /^L[CEOT]0\d_L2S[PR]_/.test(it) ? 'landsat' : /^S2[A-D]_.*L2A/.test(it) ? 's2' : '';
      return PV.stac.SOURCES.find((s) => s.water && (c ? s.collection === c : s.id === id)) || null;
    } catch (e) { return null; }
  }

  PV.water = { TAG, NAME, wanted, entry, gone, bitsOf, shaOf, fetchMask, infoOf, attach, levelOf, encode, decode, fromFile, expected, settle, badText, masksFor, lostBy, ruleText };
})();
