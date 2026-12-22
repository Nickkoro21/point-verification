/* Point Verification: save an image held in memory as a GeoTIFF file, in the browser. AGPL-3.0-or-later
   For an image from "Find imagery" (js/vraster.js) or any raster with the same read interface as PV.raster.open():
   R.img.readRasters({window, samples, interleave: false, fillValue}), R.W, R.H, R.nb, R.dtype, R.nodata, R.origin,
   R.px, R.py, R.crs (EPSG code), R.names, and optional R.ovr (overviews), R.source, R.contentSha.
     layout       tiles of 256 x 256, pixel interleaved, little-endian, the overviews held in memory as reduced images
     compression  Deflate (TIFF code 8, the zlib stream of CompressionStream('deflate')); horizontal differencing
                  (predictor 2) for integer types, none for floating point; uncompressed where the browser has no
                  CompressionStream
     georeference ModelPixelScale + ModelTiepoint (pixel is area: the tie point is the corner of the first pixel, so
                  the geotransform is the raster's exactly) and GeoKeys with the EPSG code; NoData in GDAL_NODATA;
                  band names, scale and offset and the source in GDAL_METADATA
   The file is a Blob of parts (headers, then one compressed part per tile), so memory stays near one copy of the
   image. contentSha() gives the pixel checksum the same way js/vraster.js does, so a copy can stand for the image. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const TILE = 256, LIMIT = 1.5e9, PARALLEL = 4, U32 = 4294967295;
  const fail = (m, c) => { const e = new Error(m); e.userMsg = m; e.code = c || ''; return e; };
  /* dtype: bits, SampleFormat (1 unsigned, 2 signed, 3 floating point), array type */
  const TYPES = { UInt8: [8, 1, Uint8Array], Int8: [8, 2, Int8Array], UInt16: [16, 1, Uint16Array], Int16: [16, 2, Int16Array],
    UInt32: [32, 1, Uint32Array], Int32: [32, 2, Int32Array], Float32: [32, 3, Float32Array], Float64: [64, 3, Float64Array] };
  const canDeflate = () => typeof CompressionStream === 'function';

  /* ---------------- the pixel checksum (as js/vraster.js): one SHA-256 per band, then one of the list ---------------- */
  async function contentSha(R, onProgress) {
    const parts = [];
    for (let b = 0; b < R.nb; b++) {
      const d = await R.img.readRasters({ samples: [b], interleave: false });
      const a = d[0];
      parts.push(await PV.sha256(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)));
      if (onProgress) onProgress((b + 1) / R.nb);
    }
    return PV.sha256(new TextEncoder().encode('pv-content-1|' + parts.join(',')));
  }
  /* a GeoTIFF that stands for the image of a project: same grid and same pixels. rec: the raster block of a project */
  async function isCopyOf(R, rec, onProgress) {
    if (!R || !rec || !rec.content_sha256 || R.fingerprint !== rec.fingerprint) return false;
    if (R.W * R.H * R.nb * ((TYPES[R.dtype] || [64])[0] / 8) > LIMIT) return false;
    try { R.contentSha = await contentSha(R, onProgress); } catch (e) { console.error(e); return false; }
    return R.contentSha === rec.content_sha256;
  }

  /* ---------------- TIFF directory ---------------- */
  /* an entry: [tag, type, values]; type 2 (ASCII) takes a string, 3 SHORT, 4 LONG, 12 DOUBLE take arrays */
  const TSIZE = { 2: 1, 3: 2, 4: 4, 12: 8 };
  const ascii = (s) => { const b = new TextEncoder().encode(String(s)), o = new Uint8Array(b.length + 1); o.set(b); return o; };
  const count = (e) => e[2].length;
  const byteLen = (e) => count(e) * TSIZE[e[1]];
  function ifdSize(entries) {
    let n = 2 + entries.length * 12 + 4;
    for (const e of entries) { const l = byteLen(e); if (l > 4) n += l + (l & 1); }
    return n;
  }
  function writeVals(dv, at, e) {
    const [, type, v] = e;
    for (let i = 0; i < v.length; i++) {
      if (type === 2) dv.setUint8(at + i, v[i]);
      else if (type === 3) dv.setUint16(at + 2 * i, v[i], true);
      else if (type === 4) dv.setUint32(at + 4 * i, v[i], true);
      else dv.setFloat64(at + 8 * i, v[i], true);
    }
  }
  /* the directory at byte `at` of the file, with the offset of the next one (0: the last) */
  function ifdBytes(entries, at, next) {
    const size = ifdSize(entries), buf = new ArrayBuffer(size), dv = new DataView(buf);
    dv.setUint16(0, entries.length, true);
    let extra = 2 + entries.length * 12 + 4;
    entries.forEach((e, i) => {
      const o = 2 + i * 12, l = byteLen(e);
      dv.setUint16(o, e[0], true); dv.setUint16(o + 2, e[1], true); dv.setUint32(o + 4, count(e), true);
      if (l <= 4) writeVals(dv, o + 8, e);
      else { dv.setUint32(o + 8, at + extra, true); writeVals(dv, extra, e); extra += l + (l & 1); }
    });
    dv.setUint32(2 + entries.length * 12, next, true);
    return buf;
  }

  /* ---------------- georeference and metadata ---------------- */
  function epsgOf(R, crs) {
    const c = crs || R.crs, code = c && +String(c.code || '').replace(/^EPSG:/i, '');
    if (!Number.isInteger(code) || code <= 0 || code > 65535 || code === 32767) return null;   // a GeoKey holds a SHORT; 32767 means "user-defined"
    return { code, geographic: c.units === 'degree' };
  }
  const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /* the satellite source: of the image itself (js/vraster.js), or of the bands added to the user's image (js/composite.js) */
  const sourceOf = (R) => R.source || (R.composite && R.composite.satellite) || {};
  function gdalMetadata(R) {
    const items = [], s = sourceOf(R), item = (name, v, b, role) => {
      if (v == null || v === '') return;
      items.push('<Item name="' + name + '"' + (b != null ? ' sample="' + b + '" role="' + role + '"' : '') + '>' + xmlEsc(v) + '</Item>');
    };
    item('PROVIDER', s.provider); item('COLLECTION', s.collection); item('ITEM', s.item || (Array.isArray(s.items) ? s.items.map((x) => x.id).join(', ') : null)); item('DATETIME', s.datetime);
    item('CREDIT', s.credit); item('LICENCE', typeof s.licence === 'string' ? s.licence : null);
    item('PV_CONTENT_SHA256', R.contentSha);
    if (s.kind === 'landcover' && Array.isArray(s.classes)) item('PV_CLASSES', JSON.stringify(s.classes.map((c) => ({ code: c.code, name: c.name, colour: c.colour, include: c.include !== false }))));   // a ready land cover map (js/landcover.js)
    const bands = R.source ? s.bands || [] : R.composite ? new Array(R.composite.base.bands).fill({}).concat(s.bands || []) : [];
    for (let b = 0; b < R.nb; b++) {
      item('DESCRIPTION', (R.names && R.names[b]) || '', b, 'description');
      const sb = bands[b] || {};
      if (sb.scale != null && sb.scale !== 1) item('SCALE', sb.scale, b, 'scale');
      if (sb.offset != null && sb.offset !== 0) item('OFFSET', sb.offset, b, 'offset');
    }
    return items.length ? '<GDALMetadata>\n' + items.map((i) => '  ' + i).join('\n') + '\n</GDALMetadata>\n' : '';
  }
  const nodataStr = (v, dtype) => (v !== v ? 'nan' : PV.raster && PV.raster.nodataText ? PV.raster.nodataText(v, dtype) : String(v));

  /* a file name from the collection, the date and the grid: sentinel-2-c1-l2a_2025-10-10_epsg32635_457960_4336040_10m_400x450.tif;
     an annual land cover map takes its year, and the origin in degrees to about 100 m: esa-worldcover_2021_epsg4326_26.319_39.013_… */
  function fileName(R, crs) {
    const s = sourceOf(R), g = epsgOf(R, crs), deg = g && g.geographic, lc = s.kind === 'landcover';
    const num = (v) => (deg ? (+v.toFixed(lc ? 3 : 6)).toString() : String(Math.round(v)));
    const px = deg ? (+R.px.toPrecision(4)) + 'deg' : (+R.px.toPrecision(6)) + 'm';
    const date = lc && s.year ? String(s.year) : s.datetime ? String(s.datetime).slice(0, 10) : s.date_from && s.date_to ? s.date_from + '_' + s.date_to : '';
    const what = R.composite ? String(R.composite.base.name || 'image').replace(/\.[^.]+$/, '') + '_plus_' + (s.collection || 'satellite') : s.collection || s.kind || 'image';
    const parts = [what, date, g ? 'epsg' + g.code : '', num(R.origin[0]), num(R.origin[1]), px, R.W + 'x' + R.H];
    return parts.filter(Boolean).join('_').replace(/[^A-Za-z0-9._-]+/g, '-') + '.tif';
  }

  /* ---------------- tiles ---------------- */
  /* one tile: read all bands of the window, interleave by pixel, difference along the rows, compress */
  async function tileBlob(img, x, y, nb, T, fill, predictor, deflate) {
    const d = await img.readRasters({ window: [x, y, x + TILE, y + TILE], interleave: false, fillValue: fill });
    const t = new T(TILE * TILE * nb);
    for (let b = 0; b < nb; b++) { const a = d[b]; for (let i = 0, j = b; i < TILE * TILE; i++, j += nb) t[j] = a[i]; }
    return packTile(t, nb, predictor, deflate);
  }
  /* horizontal differencing of one tile, pixel interleaved, in place */
  function predict(t, nb) {
    const row = TILE * nb;
    for (let r = 0; r < TILE; r++) { const s = r * row; for (let i = s + row - 1; i >= s + nb; i--) t[i] -= t[i - nb]; }   // wraps like the type, as the reader adds it back
  }
  /* t: one tile, pixel interleaved (it is changed in place) */
  function packTile(t, nb, predictor, deflate) {
    if (predictor) predict(t, nb);
    const bytes = new Uint8Array(t.buffer);
    if (!deflate) return new Blob([bytes]);
    return new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).blob();
  }
  async function pool(n, fn) {
    let next = 0;
    const lane = async () => { while (next < n) { const i = next++; await fn(i); } };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, n) }, lane));
  }

  /* ---------------- the file from its tiles ---------------- */
  /* f: {nb, bits, fmt (SampleFormat), deflate, predictor, levels: [{w, h, parts: one Blob per tile}], nd (NoData as text, or
     null), meta (GDAL_METADATA of the image, or ''), geo (the georeference entries of the image), cmap (ColorMap or null)},
     and, for a copy of a file (js/overviews.js): photometric, extra (ExtraSamples), ovrMeta (GDAL_METADATA of every
     overview), cog (the tiles of the smallest overview first and those of the image last, the order of a COG).
     Directories first (their size does not depend on the offsets), then the tiles. */
  function assemble(f) {
    const nb = f.nb, levels = f.levels, photo = f.photometric != null ? f.photometric : f.cmap ? 3 : 1;
    const extra = f.extra || (nb > 1 ? new Array(nb - 1).fill(0) : []);
    const entriesOf = (l, k, offs, counts) => {
      const e = [[254, 4, [k ? 1 : 0]], [256, 4, [l.w]], [257, 4, [l.h]], [258, 3, new Array(nb).fill(f.bits)], [259, 3, [f.deflate ? 8 : 1]], [262, 3, [photo]], [277, 3, [nb]], [284, 3, [1]]];
      if (!k) e.push([305, 2, ascii((PV.APP || 'Point Verification') + ' ' + (PV.VERSION || ''))]);
      if (f.predictor) e.push([317, 3, [2]]);
      if (f.cmap) e.push([320, 3, f.cmap]);
      e.push([322, 3, [TILE]], [323, 3, [TILE]], [324, 4, offs], [325, 4, counts]);
      if (extra.length) e.push([338, 3, extra]);
      e.push([339, 3, new Array(nb).fill(f.fmt)]);
      if (!k) {
        e.push.apply(e, f.geo);
        if (f.meta) e.push([42112, 2, ascii(f.meta)]);
      } else if (f.ovrMeta) e.push([42112, 2, ascii(f.ovrMeta)]);
      if (f.nd != null) e.push([42113, 2, ascii(f.nd)]);
      return e;
    };
    const zeros = (n) => new Array(n).fill(0);
    const sizes = levels.map((l, k) => ifdSize(entriesOf(l, k, zeros(l.parts.length), zeros(l.parts.length))));
    let at = 8 + sizes.reduce((a, b) => a + b, 0);
    const ifdAt = []; let p = 8; for (const s of sizes) { ifdAt.push(p); p += s; }
    const heads = [], tiles = [];
    (f.cog ? levels.slice().reverse() : levels).forEach((l) => {
      l.offs = l.parts.map((b) => { const v = at; at += b.size; return v; });
      l.counts = l.parts.map((b) => b.size);
      tiles.push.apply(tiles, l.parts);
    });
    if (at > U32) throw fail('This image is too large for a GeoTIFF the page can write (over 4 GB). Draw a smaller area or choose fewer bands.', 'big');
    levels.forEach((l, k) => heads.push(ifdBytes(entriesOf(l, k, l.offs, l.counts), ifdAt[k], k + 1 < levels.length ? ifdAt[k + 1] : 0)));
    const hdr = new DataView(new ArrayBuffer(8));
    hdr.setUint8(0, 0x49); hdr.setUint8(1, 0x49); hdr.setUint16(2, 42, true); hdr.setUint32(4, 8, true);
    return new Blob([hdr.buffer].concat(heads, tiles), { type: 'image/tiff' });
  }

  /* ---------------- the file ---------------- */
  /* the full image and its overviews (each smaller than the one before, with the same bands), and their size in memory */
  function levelsOf(R, o) {
    const levels = [{ img: R.img, w: R.W, h: R.H }];
    if (!o || o.overviews !== false) for (const v of (R.ovr || []).slice().sort((a, b) => a.factor - b.factor)) {
      const w = v.img.getWidth(), h = v.img.getHeight();
      if (w < levels[levels.length - 1].w && (!v.img.getSamplesPerPixel || v.img.getSamplesPerPixel() === R.nb)) levels.push({ img: v.img, w, h });
    }
    return levels;
  }
  const rawOf = (R, levels) => levels.reduce((s, l) => s + Math.ceil(l.w / TILE) * Math.ceil(l.h / TILE) * TILE * TILE * (TYPES[R.dtype][0] / 8) * R.nb, 0);
  /* whether write() would take this raster: the pages show the link only then */
  const canSave = (R) => !!(R && R.img && typeof R.img.readRasters === 'function' && TYPES[R.dtype] && !R.rotated && epsgOf(R) && rawOf(R, levelsOf(R)) <= LIMIT);
  /* o: {crs (else R.crs), overviews (default true), onProgress(f, text), check (default true when R.contentSha)}
     returns {blob, name, bytes, checked} */
  async function write(R, o) {
    o = o || {};
    const prog = o.onProgress || (() => {});
    if (!R || !R.img || typeof R.img.readRasters !== 'function') throw fail('There is no image to save.', 'none');
    const ty = TYPES[R.dtype];
    if (!ty) throw fail('The page cannot save this data type (' + R.dtype + ') as GeoTIFF.', 'dtype');
    if (R.rotated) throw fail('The page cannot save a rotated image.', 'rotated');
    const geo = epsgOf(R, o.crs);
    if (!geo) throw fail('This image has no EPSG code, so the copy could not be placed on the map. Set the coordinate system in step 1 first.', 'crs');
    const [bits, fmt, T] = ty, nb = R.nb;
    const levels = levelsOf(R, o), raw = rawOf(R, levels);
    if (raw > LIMIT) throw fail('This image is too large to save in the browser (' + (raw / 1e9).toFixed(1) + ' GB). ' + (R.composite ? 'The project file loads it again instead.' : 'Draw a smaller area or choose fewer bands.'), 'big');
    const deflate = canDeflate(), predictor = deflate && fmt !== 3;
    const fill = R.nodata != null ? R.nodata : fmt === 3 ? NaN : 0;
    const total = levels.reduce((s, l) => s + Math.ceil(l.w / TILE) * Math.ceil(l.h / TILE), 0);
    let done = 0;
    prog(0, 'Writing the copy');
    for (const l of levels) {
      l.nx = Math.ceil(l.w / TILE); l.ny = Math.ceil(l.h / TILE); l.parts = new Array(l.nx * l.ny);
      try {
        await pool(l.parts.length, async (i) => {
          l.parts[i] = await tileBlob(l.img, (i % l.nx) * TILE, Math.floor(i / l.nx) * TILE, nb, T, fill, predictor, deflate);
          done++; prog(0.8 * done / total, 'Writing the copy');
        });
      } catch (e) {
        if (e instanceof RangeError) throw fail('Not enough memory to save this image. Close other tabs and try again.', 'memory');
        throw e;
      }
    }
    /* directories first (their size does not depend on the offsets), then the tiles in order */
    const meta = gdalMetadata(R), nd = R.nodata != null ? nodataStr(R.nodata, R.dtype) : null;
    const keys = [1, 1, 0, 3, 1024, 0, 1, geo.geographic ? 2 : 1, 1025, 0, 1, 1, geo.geographic ? 2048 : 3072, 0, 1, geo.code];
    /* a colour table for one band of 8-bit class codes (a ready land cover map): R.palette[v] = [r, g, b] or null */
    const pal = Array.isArray(R.palette) && nb === 1 && R.dtype === 'UInt8' ? R.palette : null;
    const cmap = pal ? [0, 1, 2].reduce((a, ch) => a.concat(Array.from({ length: 256 }, (_, v) => (pal[v] ? pal[v][ch] : 0) * 257)), []) : null;
    const blob = assemble({ nb, bits, fmt, deflate, predictor, levels, nd, meta, cmap, geo: [[33550, 12, [R.px, R.py || R.px, 0]], [33922, 12, [0, 0, 0, R.origin[0], R.origin[1], 0]], [34735, 3, keys]] });
    levels.forEach((l) => { l.parts = null; });
    /* read the copy back and compare the pixel checksum */
    let checked = false;
    if (o.check !== false && R.contentSha && window.GeoTIFF) {
      prog(0.8, 'Checking the copy');
      const tiff = await GeoTIFF.fromBlob(blob), img = await tiff.getImage(0);
      const sha = await contentSha({ img, nb }, (f) => prog(0.8 + 0.2 * f, 'Checking the copy'));
      if (sha !== R.contentSha) throw fail('The copy does not match the image in memory. Try again; if it happens again, load the image again first.', 'check');
      checked = true;
    }
    prog(1, 'Done');
    return { blob, name: fileName(R, o.crs), bytes: blob.size, checked, compression: deflate ? 'deflate' : 'none', predictor: predictor ? 2 : 1, levels: levels.length };
  }

  /* ---------------- the link "Save a copy as GeoTIFF" (index.html) ---------------- */
  /* the page tells which raster to save: PV.tiffwrite.current = () => R */
  const UI = { busy: false, f: 0, err: '', last: null };
  const NOTE = 'Works offline, and stays the same even if the provider changes the file.';
  function inner(note) {
    if (UI.busy) return '<span class="muted" role="status">Saving a copy… ' + Math.round(100 * UI.f) + ' %</span>';
    return '<button type="button" class="lnk" data-pv-savecopy>Save a copy as GeoTIFF</button>' + (note ? ' <span class="muted">' + NOTE + '</span>' : '') +
      (UI.err ? ' <span class="note fail" role="alert">' + PV.esc(UI.err) + '</span>' : '');
  }
  /* note: true for the line under the Raster step (the reason in one line), false for the checks list */
  const linkHtml = (note) => '<span class="pv-savecopy" data-note="' + (note ? 1 : 0) + '">' + inner(note) + '</span>';
  const paintAll = () => document.querySelectorAll('.pv-savecopy').forEach((el) => { el.innerHTML = inner(el.dataset.note === '1'); });
  function download(name, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
  }
  async function save(R) {
    if (UI.busy || !R) return;
    /* the copy of this raster was saved a moment ago: a second click saves no second file (as PV.save in js/util.js) */
    if (UI.last && UI.lastR === R && Date.now() - UI.lastAt < (PV.SAVE_GUARD_MS || 5000)) { PV.toast('Already saved: ' + UI.last.name, 3500); return; }
    UI.busy = true; UI.err = ''; UI.f = 0; paintAll();
    try {
      const out = await write(R, { onProgress: (f) => { UI.f = f; const el = document.querySelectorAll('.pv-savecopy [role=status]'); el.forEach((x) => (x.textContent = 'Saving a copy… ' + Math.round(100 * f) + ' %')); } });
      UI.last = out; UI.lastR = R; UI.lastAt = Date.now();
      download(out.name, out.blob);
      PV.toast('Copy saved: ' + out.name + '. It opens in step 1 like any GeoTIFF.', 6000);
    } catch (e) {
      console.error(e);
      UI.err = (e && e.userMsg) || 'The copy could not be saved: ' + ((e && e.message) || e) + '.';
    }
    UI.busy = false; paintAll();
  }
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('[data-pv-savecopy]');
    if (!b) return;
    e.preventDefault();
    save(PV.tiffwrite.current ? PV.tiffwrite.current() : PV.state && PV.state.R);
  });

  PV.tiffwrite = { write, contentSha, isCopyOf, fileName, canSave, linkHtml, save, current: null, canDeflate, LIMIT, _UI: UI,
    /* for js/overviews.js */
    assemble, packTile, predict, download, ascii, TYPES, TILE, PARALLEL };
})();
