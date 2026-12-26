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
   image. contentSha() gives the pixel checksum the same way js/vraster.js does, so a copy can stand for the image.
   A copy too large for that (above LIMIT) is written piece by piece to a new file in a folder the user chooses, where
   the browser can do that (the File System Access API of Edge and Chrome): streamer() takes the tiles as they are made, puts the
   directories after the last tile and writes the header last. Above 4 GB that file is a BigTIFF. */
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
  /* an entry: [tag, type, values]; type 2 (ASCII) and 7 (bytes) take the bytes, 3 SHORT, 4 LONG, 12 DOUBLE, 16 LONG8 take arrays.
     big: the directory of a BigTIFF (entries of 20 bytes, offsets of 8 bytes, values up to 8 bytes kept in the entry) */
  const TSIZE = { 2: 1, 7: 1, 3: 2, 4: 4, 12: 8, 16: 8 };
  const setU64 = (dv, at, v) => { dv.setUint32(at, v % 4294967296, true); dv.setUint32(at + 4, Math.floor(v / 4294967296), true); };
  const ascii = (s) => { const b = new TextEncoder().encode(String(s)), o = new Uint8Array(b.length + 1); o.set(b); return o; };
  const count = (e) => e[2].length;
  const byteLen = (e) => count(e) * TSIZE[e[1]];
  function ifdSize(entries, big) {
    let n = big ? 8 + entries.length * 20 + 8 : 2 + entries.length * 12 + 4;
    for (const e of entries) { const l = byteLen(e); if (l > (big ? 8 : 4)) n += l + (l & 1); }
    return n;
  }
  function writeVals(dv, at, e) {
    const [, type, v] = e;
    for (let i = 0; i < v.length; i++) {
      if (type === 2 || type === 7) dv.setUint8(at + i, v[i]);
      else if (type === 3) dv.setUint16(at + 2 * i, v[i], true);
      else if (type === 4) dv.setUint32(at + 4 * i, v[i], true);
      else if (type === 16) setU64(dv, at + 8 * i, v[i]);
      else dv.setFloat64(at + 8 * i, v[i], true);
    }
  }
  /* the directory at byte `at` of the file, with the offset of the next one (0: the last) */
  function ifdBytes(entries, at, next, big) {
    const size = ifdSize(entries, big), buf = new ArrayBuffer(size), dv = new DataView(buf);
    if (big) {
      setU64(dv, 0, entries.length);
      let extra = 8 + entries.length * 20 + 8;
      entries.forEach((e, i) => {
        const o = 8 + i * 20, l = byteLen(e);
        dv.setUint16(o, e[0], true); dv.setUint16(o + 2, e[1], true); setU64(dv, o + 4, count(e));
        if (l <= 8) writeVals(dv, o + 12, e);
        else { setU64(dv, o + 12, at + extra); writeVals(dv, extra, e); extra += l + (l & 1); }
      });
      setU64(dv, 8 + entries.length * 20, next);
      return buf;
    }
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
    if (s.mosaic && PV.vraster && PV.vraster.tilesText) item('TILES', PV.vraster.tilesText(s));   // an image of several tiles: each with its date, for other software too (js/vraster.js)
    if (s.elevation) { item('ELEVATION', s.elevation.title + (s.elevation.version ? ' v' + s.elevation.version : '')); item('ELEVATION_CREDIT', s.elevation.credit); item('ELEVATION_LICENCE', s.elevation.licence); }   // js/elevation.js
    item('CREDIT', s.credit); item('LICENCE', typeof s.licence === 'string' ? s.licence : null);
    item('PV_CONTENT_SHA256', R.contentSha);
    if (s.kind === 'landcover' && Array.isArray(s.classes)) item('PV_CLASSES', JSON.stringify(s.classes.map((c) => ({ code: c.code, name: c.name, colour: c.colour, include: c.include !== false }))));   // a ready land cover map (js/landcover.js)
    /* the scale and offset of each band as the page reads them (js/views.js): of the scene, of the satellite bands added
       to an image, and of the user's own bands where their file states them, so the copy gives the same index views */
    const known = PV.views && PV.views.bandScales ? PV.views.bandScales(R) : null;
    const bands = known ? known.map((x) => x || {}) : R.source ? s.bands || [] : R.composite ? new Array(R.composite.base.bands).fill({}).concat(s.bands || []) : [];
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
    const what = R.composite ? String(R.composite.base.name || 'image').replace(/\.[^.]+$/, '') + '_plus_' + (s.collection || 'satellite') : (s.collection || s.kind || 'image') + (s.elevation ? '_plus_' + s.elevation.collection : '');
    const parts = [what, date, g ? 'epsg' + g.code : '', num(R.origin[0]), num(R.origin[1]), px, R.W + 'x' + R.H];
    return parts.filter(Boolean).join('_').replace(/[^A-Za-z0-9._-]+/g, '-') + '.tif';
  }

  /* ---------------- tiles ---------------- */
  /* one tile: read all bands of the window, interleave by pixel, difference along the rows, compress. bytes: the tile as
     bytes, not as a Blob; keep(d): is given the bands as they were read */
  async function tileBlob(img, x, y, nb, T, fill, predictor, deflate, bytes, keep) {
    const d = await img.readRasters({ window: [x, y, x + TILE, y + TILE], interleave: false, fillValue: fill });
    if (keep) keep(d);
    const t = new T(TILE * TILE * nb);
    for (let b = 0; b < nb; b++) { const a = d[b]; for (let i = 0, j = b; i < TILE * TILE; i++, j += nb) t[j] = a[i]; }
    return bytes ? packBytes(t, nb, predictor, deflate) : packTile(t, nb, predictor, deflate);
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
  /* the same tile as bytes, for a file written piece by piece: no Blob is made, so nothing of a file of many gigabytes
     stays behind in the browser's store of Blobs */
  async function packBytes(t, nb, predictor, deflate) {
    if (predictor) predict(t, nb);
    const bytes = new Uint8Array(t.buffer);
    if (!deflate) return bytes;
    const cs = new CompressionStream('deflate'), w = cs.writable.getWriter();
    w.write(bytes); w.close();
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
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
     overview), cog (the tiles of the smallest overview first and those of the image last, the order of a COG), and
     mparts on a level: the tiles of its transparency mask (one bit per pixel), which get a directory of their own
     right after the level's.
     Directories first (their size does not depend on the offsets), then the tiles. */
  /* the entries of one directory. d: {l: the level, k: its number (0 is the image), mask: the mask of that level};
     big: offsets of 8 bytes (BigTIFF) */
  function entriesOf(f, d, offs, counts, big) {
    const nb = f.nb, l = d.l, k = d.k, ot = big ? 16 : 4;
    if (d.mask) return [[254, 4, [k ? 5 : 4]], [256, 4, [l.w]], [257, 4, [l.h]], [258, 3, [1]], [259, 3, [f.deflate ? 8 : 1]], [262, 3, [4]], [277, 3, [1]], [284, 3, [1]],
      [322, 3, [TILE]], [323, 3, [TILE]], [324, ot, offs], [325, 4, counts]];
    const photo = f.photometric != null ? f.photometric : f.cmap ? 3 : 1;
    const extra = f.extra || (nb > 1 ? new Array(nb - 1).fill(0) : []);
    const e = [[254, 4, [k ? 1 : 0]], [256, 4, [l.w]], [257, 4, [l.h]], [258, 3, new Array(nb).fill(f.bits)], [259, 3, [f.deflate ? 8 : 1]], [262, 3, [photo]], [277, 3, [nb]], [284, 3, [1]]];
    if (!k) e.push([305, 2, ascii((PV.APP || 'Point Verification') + ' ' + (PV.VERSION || ''))]);
    if (f.predictor) e.push([317, 3, [2]]);
    if (f.cmap) e.push([320, 3, f.cmap]);
    e.push([322, 3, [TILE]], [323, 3, [TILE]], [324, ot, offs], [325, 4, counts]);
    if (extra.length) e.push([338, 3, extra]);
    e.push([339, 3, new Array(nb).fill(f.fmt)]);
    if (!k) {
      e.push.apply(e, f.geo);
      if (f.meta) e.push([42112, 2, ascii(f.meta)]);
    } else if (f.ovrMeta) e.push([42112, 2, ascii(f.ovrMeta)]);
    if (f.nd != null) e.push([42113, 2, ascii(f.nd)]);
    if (!k && f.water) e.push([PV.water.TAG, 7, f.water]);    // the water mask of the scene, in a private tag other software passes over (js/water.js)
    return e;
  }
  /* the directories of a file in their order: every level, each followed by its mask where it has one */
  const dirsOf = (levels, has) => { const d = []; levels.forEach((l, k) => { d.push({ l, k, mask: false }); if (has(l)) d.push({ l, k, mask: true }); }); return d; };
  const zeros = (n) => new Array(n).fill(0);
  function assemble(f) {
    const levels = f.levels, dirs = dirsOf(levels, (l) => !!l.mparts);
    dirs.forEach((d) => { d.parts = d.mask ? d.l.mparts : d.l.parts; });
    const sizes = dirs.map((d) => ifdSize(entriesOf(f, d, zeros(d.parts.length), zeros(d.parts.length))));
    let at = 8 + sizes.reduce((a, b) => a + b, 0);
    const ifdAt = []; let p = 8; for (const s of sizes) { ifdAt.push(p); p += s; }
    const heads = [], tiles = [];
    const place = (d) => {
      d.offs = d.parts.map((b) => { const v = at; at += b.size; return v; });
      d.counts = d.parts.map((b) => b.size);
      tiles.push.apply(tiles, d.parts);
    };
    (f.cog ? levels.slice().reverse() : levels).forEach((l) => dirs.filter((d) => d.l === l).forEach(place));
    if (at > U32) throw fail('This image is too large for a GeoTIFF the page can write (over 4 GB). Draw a smaller area or choose fewer bands.', 'big');
    dirs.forEach((d, i) => { if (!d.mask) { d.l.offs = d.offs; d.l.counts = d.counts; } heads.push(ifdBytes(entriesOf(f, d, d.offs, d.counts), ifdAt[i], i + 1 < dirs.length ? ifdAt[i + 1] : 0)); });
    const hdr = new DataView(new ArrayBuffer(8));
    hdr.setUint8(0, 0x49); hdr.setUint8(1, 0x49); hdr.setUint16(2, 42, true); hdr.setUint32(4, 8, true);
    return new Blob([hdr.buffer].concat(heads, tiles), { type: 'image/tiff' });
  }

  /* ---------------- a file written piece by piece ---------------- */
  /* For a copy too large to hold in memory. f as for assemble(), but a level has no parts: it says how many tiles it
     has (l.nx, l.ny) and whether it has a mask (l.masked), and the tiles are handed over as they are made:
       put(k, mask, i0, blobs)   tiles i0, i0 + 1 ... of level k (or of its mask), written at once, in this order
       finish()                  the directories after the last tile, then the header; returns {bytes, bigtiff}
     16 bytes are kept for the header and filled last, so a file that was not finished does not open as a TIFF. The
     layout is BigTIFF when the file passes BIG_FROM bytes (4 GB), or when o.bigtiff says so; below that it is a
     classic TIFF (whose header takes 8 of the 16 bytes).
     sink: {write(blob or bytes): the next bytes of the file, head(bytes): the first 16 bytes, at the end} */
  function streamer(f, sink, o) {
    o = o || {};
    const dirs = dirsOf(f.levels, (l) => !!l.masked);
    dirs.forEach((d) => { const n = d.l.nx * d.l.ny; d.offs = new Array(n).fill(0); d.counts = new Array(n).fill(-1); });
    const find = (k, mask) => dirs.find((d) => d.k === k && d.mask === !!mask);
    let at = 16, done = false;
    async function put(k, mask, i0, blobs) {
      const d = find(k, mask);
      if (!d || done) throw new Error('no such directory');
      let n = 0;
      blobs.forEach((b, i) => { if (d.counts[i0 + i] !== -1 || i0 + i >= d.counts.length) throw new Error('tile written twice'); d.offs[i0 + i] = at + n; d.counts[i0 + i] = sizeOf(b); n += sizeOf(b); });
      at += n;
      if (blobs.length === 1) return sink.write(blobs[0]);
      if (!blobs.every((b) => b instanceof Uint8Array)) return sink.write(new Blob(blobs));
      const row = new Uint8Array(n); let o = 0;              // tiles given as bytes go out as bytes, in one piece
      for (const b of blobs) { row.set(b, o); o += b.length; }
      await sink.write(row);
    }
    async function finish() {
      if (dirs.some((d) => d.counts.indexOf(-1) >= 0)) throw new Error('the file is not complete');
      done = true;
      const layout = (big) => {
        const start = big ? Math.ceil(at / 8) * 8 : at + (at & 1), sizes = dirs.map((d) => { const s = ifdSize(entriesOf(f, d, d.offs, d.counts, big), big); return big ? Math.ceil(s / 8) * 8 : s; });
        return { start, sizes, end: start + sizes.reduce((a, b) => a + b, 0) };
      };
      let big = o.bigtiff === true, L = layout(big);
      if (!big && L.end > (PV.tiffwrite.BIG_FROM != null ? PV.tiffwrite.BIG_FROM : U32)) {
        if (o.bigtiff === false) throw fail('This image is too large for a GeoTIFF the page can write (over 4 GB). Draw a smaller area or choose fewer bands.', 'big');
        big = true; L = layout(true);
      }
      const pieces = [];
      if (L.start > at) pieces.push(new Uint8Array(L.start - at));
      let p = L.start;
      dirs.forEach((d, i) => {
        const b = ifdBytes(entriesOf(f, d, d.offs, d.counts, big), p, i + 1 < dirs.length ? p + L.sizes[i] : 0, big);
        pieces.push(b); if (L.sizes[i] > b.byteLength) pieces.push(new Uint8Array(L.sizes[i] - b.byteLength));
        p += L.sizes[i];
      });
      await sink.write(new Blob(pieces));
      const hdr = new DataView(new ArrayBuffer(16));
      hdr.setUint8(0, 0x49); hdr.setUint8(1, 0x49);
      if (big) { hdr.setUint16(2, 43, true); hdr.setUint16(4, 8, true); hdr.setUint16(6, 0, true); setU64(hdr, 8, L.start); }
      else { hdr.setUint16(2, 42, true); hdr.setUint32(4, L.start, true); }
      await sink.head(new Uint8Array(hdr.buffer));
      return { bytes: L.end, bigtiff: big, directories: dirs.length, first: L.start };
    }
    return { put, finish, bytes: () => at };
  }

  /* ---------------- where a streamed file goes ---------------- */
  const sizeOf = (d) => (d.size != null ? d.size : d.byteLength);
  /* a file on disk (File System Access API). The browser writes to a temporary file of its own and puts it in place of
     this one only when it is closed. */
  const DISK = 'The copy could not be written there. Check the free space of the disk, or choose another folder.';
  async function fileSink(handle) {
    /* what the disk refuses (no room, a file in use, no permission) is said in words of the page; the reason itself goes to the console */
    const io = async (fn) => { try { return await fn(); } catch (e) { console.error(e); throw fail(DISK, 'disk'); } };
    const w = await io(() => handle.createWritable());
    let pos = 16, open = true;
    return {
      kind: 'file', handle,
      write: (d) => { const p = pos; pos += sizeOf(d); return io(() => w.write({ type: 'write', position: p, data: d })); },
      head: (u8) => io(() => w.write({ type: 'write', position: 0, data: u8 })),
      close: async () => { open = false; await io(() => w.close()); },
      abort: async () => { if (!open) return; open = false; try { await w.abort(); } catch (e) { /* already closed */ } }
    };
  }
  /* the same file held in memory (small files only: the tests, and a browser asked for a BigTIFF of a small image) */
  function memSink() {
    const parts = []; let head = null;
    return { kind: 'memory', write: async (d) => { parts.push(d); }, head: async (u8) => { head = u8; }, close: async () => {}, abort: async () => { parts.length = 0; },
      blob: () => (head ? new Blob([head].concat(parts), { type: 'image/tiff' }) : null) };
  }
  /* no file at all: where every piece would go and how long it is, and the bytes of the pieces up to `keep` bytes long
     (the directories and the header), to check the layout of a file of many gigabytes without writing it */
  function countSink(keep) {
    const log = [], kept = []; let pos = 16, head = null;
    return { kind: 'count', log, kept,
      write: async (d) => { const n = sizeOf(d), p = pos; pos += n; log.push([p, n]); if (n <= (keep || 0)) kept.push([p, new Uint8Array(d.arrayBuffer ? await d.arrayBuffer() : d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d)]); },
      head: async (u8) => { head = u8.slice(); log.push([0, 16]); }, close: async () => {}, abort: async () => {},
      header: () => head, bytes: () => pos };
  }
  /* the browser can write to a folder the user chooses */
  const canPick = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
  /* Asks for the folder of the copy (inside the click) and begins a NEW file in it. Returns {handle, dir}, or null when
     the user closed the window or did not let the page write there. srcHandle: the file the copy is made from, when the
     page has its handle: the window opens in its folder.
     A folder, and not the window "Save as" (showSaveFilePicker): that one empties a file that is already there at the
     moment it is chosen, before the page can see which file it is, so the original itself could be lost. Here the page
     looks first and takes a name that is free (name_2.tif, name_3.tif ...): no file of the user is ever opened for
     writing, emptied or removed. */
  async function pick(name, srcHandle, kind) {
    /* with a work folder (js/workfolder.js) the copy goes to its subfolder (map or images) and nothing is asked again */
    if (PV.workfolder && PV.workfolder.active()) {
      const k = kind === 'map' ? 'map' : 'images', d = await PV.workfolder.dirFor(k);
      if (d) { const t = await begin(d, name); t.where = k + '/' + t.handle.name; return t; }
    }
    const o = { id: 'pv-copy', mode: 'readwrite' };
    let dir = null;
    if (srcHandle) o.startIn = srcHandle;
    for (;;) {
      const ask = () => window.showDirectoryPicker(o);
      try { dir = await (PV.workfolder ? PV.workfolder.asking('folder', ask) : ask()); break; }
      catch (e) {
        if (e && e.name === 'AbortError') return null;
        if (o.startIn) { delete o.startIn; continue; }       // a remembered handle the browser does not take any more
        console.error(e); throw fail('The browser could not open the window that asks where to save.', 'picker');
      }
    }
    return begin(dir, name);
  }
  /* a NEW file in the folder, under the first name that is free */
  async function begin(dir, name) {
    const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    try {
      for (let i = 1; ; i++) {
        const n = i === 1 ? name : stem + '_' + i + ext;
        let free = false;
        try { await dir.getFileHandle(n); } catch (e) { if (e && e.name === 'NotFoundError') free = true; else if (!(e && e.name === 'TypeMismatchError')) throw e; }   // a folder of that name is not free either
        if (!free) continue;
        const handle = await dir.getFileHandle(n, { create: true });
        if ((await handle.getFile()).size === 0) return { handle, dir };   // else another program made that file a moment ago: the next name
      }
    } catch (e) { console.error(e); throw fail(DISK, 'disk'); }
  }
  /* takes away the file pick() began: a write that was stopped, that failed, or whose check failed */
  async function discard(target) {
    if (!target) return;
    try { await target.dir.removeEntry(target.handle.name); return; } catch (e) { console.warn(e); }
    try { const w = await target.handle.createWritable(); await w.close(); } catch (e) { console.warn(e); }   // it cannot be removed: emptied, so that it does not look complete
  }
  /* closing or reloading the page would lose a write of several minutes: the browser asks first while one is running */
  const onLeave = (e) => { e.preventDefault(); e.returnValue = ''; };
  const guard = (on) => { if (on) window.addEventListener('beforeunload', onLeave); else window.removeEventListener('beforeunload', onLeave); };
  /* fn(blob) reads a file that was just written. Other software often touches such a file once more, and the browser then
     refuses the copy it was handed: asked again a moment later (reopen), it reads */
  const canRead = async (blob) => { try { await blob.slice(0, 8).arrayBuffer(); return true; } catch (e) { return false; } };
  async function readBack(blob, reopen, fn) {
    for (let turn = 0; ; turn++) {
      try { return await fn(blob); }
      catch (e) {
        if (!reopen || (e && (e.userMsg || e.code === 'cancel'))) throw e;
        if (turn >= 2 || (await canRead(blob))) { console.error(e); throw fail('The copy could not be read back. Try again, or choose another folder.', 'check'); }
        await new Promise((r) => setTimeout(r, 1500)); blob = await reopen();
      }
    }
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
  /* the size from which a copy goes to a folder the user chooses in place of the memory of the page (the tests lower it) */
  const streamFrom = () => (PV.tiffwrite.STREAM_FROM != null ? PV.tiffwrite.STREAM_FROM : PV.tiffwrite.LIMIT);
  const toFile = (R) => PV.tiffwrite.canPick() && rawOf(R, levelsOf(R)) > streamFrom();
  /* an image too large for canSave() that the browser can write to disk (js/stacpanel.js, for the user's image with
     satellite bands added, which is as large as that image) */
  const canStream = (R) => !!(R && R.img && typeof R.img.readRasters === 'function' && TYPES[R.dtype] && !R.rotated && epsgOf(R)) && toFile(R);
  /* o: {crs (else R.crs), overviews (default true), onProgress(f, text), check (default true when R.contentSha)}
     returns {blob, name, bytes, checked}
     With o.sink (see streamer) the file is written a row of tiles at a time and never held: o.ctl ({cancelled}) stops
     it, o.reopen() gives the finished file for the check, o.bigtiff forces that layout; returns {file, bytes, bigtiff}.
     An image without a pixel checksum (one with satellite bands added) gets one from the rows as they are written. */
  async function write(R, o) {
    const held = { sum: null };
    try { return await writeAll(R, o || {}, held); } finally { if (held.sum) held.sum.stop(); }
  }
  async function writeAll(R, o, held) {
    const prog = o.onProgress || (() => {}), stopped = () => { if (o.ctl && o.ctl.cancelled) throw fail('Stopped.', 'cancel'); };
    if (!R || !R.img || typeof R.img.readRasters !== 'function') throw fail('There is no image to save.', 'none');
    const ty = TYPES[R.dtype];
    if (!ty) throw fail('The page cannot save this data type (' + R.dtype + ') as GeoTIFF.', 'dtype');
    if (R.rotated) throw fail('The page cannot save a rotated image.', 'rotated');
    const geo = epsgOf(R, o.crs);
    if (!geo) throw fail('This image has no EPSG code, so the copy could not be placed on the map. Set the coordinate system in step 1 first.', 'crs');
    const [bits, fmt, T] = ty, nb = R.nb;
    const levels = levelsOf(R, o), raw = rawOf(R, levels);
    if (raw > LIMIT && !o.sink) throw fail('This image is too large to save in the browser (' + (raw / 1e9).toFixed(1) + ' GB). ' + (R.composite ? 'The project file loads it again instead.' : 'Draw a smaller area or choose fewer bands.'), 'big');
    const deflate = canDeflate(), predictor = deflate && fmt !== 3;
    const fill = R.nodata != null ? R.nodata : fmt === 3 ? NaN : 0;
    const total = levels.reduce((s, l) => s + Math.ceil(l.w / TILE) * Math.ceil(l.h / TILE), 0);
    let done = 0;
    prog(0, 'Writing the copy');
    for (const l of levels) { l.nx = Math.ceil(l.w / TILE); l.ny = Math.ceil(l.h / TILE); }
    /* the directories: the georeference, NoData, the metadata and the colour table */
    const meta = gdalMetadata(R), nd = R.nodata != null ? nodataStr(R.nodata, R.dtype) : null;
    const keys = [1, 1, 0, 3, 1024, 0, 1, geo.geographic ? 2 : 1, 1025, 0, 1, 1, geo.geographic ? 2048 : 3072, 0, 1, geo.code];
    /* a colour table for one band of 8-bit class codes (a ready land cover map): R.palette[v] = [r, g, b] or null */
    const pal = Array.isArray(R.palette) && nb === 1 && R.dtype === 'UInt8' ? R.palette : null;
    const cmap = pal ? [0, 1, 2].reduce((a, ch) => a.concat(Array.from({ length: 256 }, (_, v) => (pal[v] ? pal[v][ch] : 0) * 257)), []) : null;
    const F = { nb, bits, fmt, deflate, predictor, levels, nd, meta, cmap, geo: [[33550, 12, [R.px, R.py || R.px, 0]], [33922, 12, [0, 0, 0, R.origin[0], R.origin[1], 0]], [34735, 3, keys]] };
    if (PV.water && ((R.water && R.water.full) || R.mosaic)) F.water = await PV.water.encode(R);   // the water mask, and the tile of every pixel of an image of several tiles (js/water.js)
    const out = o.sink ? streamer(F, o.sink, { bigtiff: o.bigtiff }) : null;
    if (out && o.check !== false && !R.contentSha && PV.overviews) held.sum = await PV.overviews.rowHasher(nb, R.W * R.H * nb * (bits / 8), o.ctl);
    for (let k = 0; k < levels.length; k++) {
      const l = levels[k];
      try {
        if (out) {
          /* to a file: a row of tiles at a time, in the order of the file, and nothing is kept */
          for (let ty = 0; ty < l.ny; ty++) {
            const row = new Array(l.nx), y0 = ty * TILE, n = Math.min(TILE, l.h - y0);
            const strip = held.sum && !k ? Array.from({ length: nb }, () => new T(n * l.w)) : null;   // the same rows for the checksum
            await pool(l.nx, async (i) => {
              stopped();
              const x0 = i * TILE, cw = Math.min(TILE, l.w - x0);
              row[i] = await tileBlob(l.img, x0, y0, nb, T, fill, predictor, deflate, true, strip && ((d) => {
                for (let b = 0; b < nb; b++) { const a = d[b], s = strip[b]; for (let r = 0; r < n; r++) for (let c = 0, p = r * TILE, q = r * l.w + x0; c < cw; c++) s[q++] = a[p++]; }
              }));
              done++; prog(0.8 * done / total, 'Writing the copy');
            });
            if (strip) await held.sum.add(strip);
            await out.put(k, false, ty * l.nx, row);
          }
          continue;
        }
        l.parts = new Array(l.nx * l.ny);
        await pool(l.parts.length, async (i) => {
          l.parts[i] = await tileBlob(l.img, (i % l.nx) * TILE, Math.floor(i / l.nx) * TILE, nb, T, fill, predictor, deflate);
          done++; prog(0.8 * done / total, 'Writing the copy');
        });
      } catch (e) {
        if (e instanceof RangeError) throw fail('Not enough memory to save this image. Close other tabs and try again.', 'memory');
        throw e;
      }
    }
    /* in memory: directories first (their size does not depend on the offsets), then the tiles in order */
    let info = null, blob = null;
    if (out) { stopped(); info = await out.finish(); await o.sink.close(); stopped(); blob = o.reopen ? await o.reopen() : null; }
    else blob = assemble(F);
    levels.forEach((l) => { l.parts = null; });
    /* read the copy back and compare the pixel checksum */
    let checked = false;
    const want = R.contentSha || (held.sum ? await held.sum.hex() : null);
    if (o.check !== false && want && window.GeoTIFF && blob) {
      prog(0.8, 'Checking the copy');
      const step = (f) => prog(0.8 + 0.2 * f, 'Checking the copy');
      const sha = await readBack(blob, out ? o.reopen : null, async (b) => {
        blob = b;
        const tiff = await GeoTIFF.fromBlob(b), img = await tiff.getImage(0);
        if (F.water && !(await PV.water.decode(img))) return '';
        return out && PV.overviews ? PV.overviews.contentSha({ img, nb, W: R.W, H: R.H, dtype: R.dtype }, step, o.ctl) : contentSha({ img, nb }, step);
      });
      if (sha !== want) throw fail('The copy does not match the image in memory. Try again; if it happens again, load the image again first.', 'check');
      checked = true;
    }
    prog(1, 'Done');
    const res = { blob, name: fileName(R, o.crs), bytes: out ? info.bytes : blob.size, checked, compression: deflate ? 'deflate' : 'none', predictor: predictor ? 2 : 1, levels: levels.length };
    if (out) Object.assign(res, { blob: null, file: blob, bigtiff: info.bigtiff, streamed: true });
    return res;
  }

  /* ---------------- the link "Save a copy as GeoTIFF" (index.html) ---------------- */
  /* the page tells which raster to save: PV.tiffwrite.current = () => R */
  const UI = { busy: false, asking: false, f: 0, err: '', last: null, ctl: null };
  const ASKING = 'Choose a folder for the copy…';         // while the window of the browser is open
  const NOTE = 'Works offline, and stays the same even if the provider changes the file.';
  function inner(note) {
    if (UI.busy && UI.asking) return '<span class="muted" role="status">' + ASKING + '</span>';
    if (UI.busy && UI.ctl && UI.ctl.cancelled) return '<span class="muted" role="status">Stopping…</span>';
    if (UI.busy) return '<span class="muted" role="status">Saving a copy… ' + Math.round(100 * UI.f) + ' %</span>' + (UI.ctl ? ' <button type="button" class="lnk" data-pv-savestop>Cancel</button>' : '');
    return '<button type="button" class="lnk" data-pv-savecopy>Save a copy as GeoTIFF</button>' + (note ? ' <span class="muted">' + NOTE + '</span>' : '') +
      (UI.err ? ' <span class="note fail" role="alert">' + PV.esc(UI.err) + '</span>' : '');
  }
  /* note: true for the line under the Raster step (the reason in one line), false for the checks list */
  const linkHtml = (note) => '<span class="pv-savecopy" data-note="' + (note ? 1 : 0) + '">' + inner(note) + '</span>';
  const paintAll = () => document.querySelectorAll('.pv-savecopy').forEach((el) => { el.innerHTML = inner(el.dataset.note === '1'); });
  /* the subfolder of the work folder for "Save a copy as GeoTIFF": a ready land cover map on the sample and compare pages, an image elsewhere */
  const copyKind = () => (/(^|\/)(sample|compare)(\.html)?$/i.test(location.pathname) ? 'map' : 'images');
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
    UI.busy = true; UI.err = ''; UI.f = 0;
    /* an image too large to hold: the page asks once for a folder (inside the click) and writes the copy there */
    let target = null, sink = null;
    if (toFile(R)) {
      UI.asking = true; paintAll();
      try { target = await pick(fileName(R), null, copyKind()); } catch (e) { UI.err = (e && e.userMsg) || 'The copy could not be saved.'; }
      UI.asking = false;
      if (!target) { UI.busy = false; paintAll(); return; }  // the window was closed: nothing changes
      UI.ctl = { cancelled: false }; guard(true);
    }
    paintAll();
    try {
      if (target) sink = await PV.tiffwrite.fileSink(target.handle);
      const out = await write(R, { sink, ctl: UI.ctl, reopen: target ? () => target.handle.getFile() : null,
        onProgress: (f) => { UI.f = f; if (UI.ctl && UI.ctl.cancelled) return; const el = document.querySelectorAll('.pv-savecopy [role=status]'); el.forEach((x) => (x.textContent = 'Saving a copy… ' + Math.round(100 * f) + ' %')); } });
      if (target) out.name = target.handle.name;
      UI.last = out; UI.lastR = R; UI.lastAt = Date.now();
      /* a copy held in memory: into the work folder when there is one, else to the downloads */
      const put = !target && PV.workfolder && PV.workfolder.active() ? await PV.workfolder.writeBlob(copyKind(), out.name, out.blob) : null;
      if (put) out.name = put.name; else if (!target) download(out.name, out.blob);
      const at = (target && target.where) || (put && put.where);
      PV.toast('Copy saved: ' + (at ? at + ' in your work folder' : out.name) + '. It opens in step 1 like any GeoTIFF.', 6000);
    } catch (e) {
      /* nothing half written stays: the file this copy began is removed, finished or not */
      if (target) { if (sink) await sink.abort(); await discard(target); }
      if (!(e && e.code === 'cancel')) {
        console.error(e);
        UI.err = (e && e.userMsg) || 'The copy could not be saved: ' + ((e && e.message) || e) + '.';
      }
    }
    if (target) guard(false);
    UI.busy = false; UI.ctl = null; paintAll();
  }
  document.addEventListener('click', (e) => {
    const stop = e.target && e.target.closest && e.target.closest('[data-pv-savestop]');
    if (stop) { e.preventDefault(); if (UI.ctl) { UI.ctl.cancelled = true; paintAll(); } return; }
    const b = e.target && e.target.closest && e.target.closest('[data-pv-savecopy]');
    if (!b) return;
    e.preventDefault();
    save(PV.tiffwrite.current ? PV.tiffwrite.current() : PV.state && PV.state.R);
  });

  PV.tiffwrite = { write, contentSha, isCopyOf, fileName, canSave, canStream, linkHtml, save, current: null, canDeflate, LIMIT, _UI: UI,
    /* for js/overviews.js */
    assemble, packTile, packBytes, predict, download, ascii, TYPES, TILE, PARALLEL,
    /* a copy written to a folder the user chooses; STREAM_FROM and BIG_FROM are set by the tests only */
    streamer, fileSink, memSink, countSink, canPick, pick, discard, guard, readBack, ASKING, streamFrom, STREAM_FROM: null, BIG_FROM: null };
})();
