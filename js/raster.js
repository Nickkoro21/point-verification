/* Point Verification: windowed GeoTIFF reading with geotiff.js. AGPL-3.0-or-later
   Nothing is read whole: a local File is read with Blob.slice, a URL with HTTP range requests. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  const COMP = { 1: 'uncompressed', 5: 'LZW', 7: 'JPEG', 8: 'Deflate', 32946: 'Deflate', 50000: 'Zstandard', 34887: 'LERC', 32773: 'PackBits', 50001: 'WebP' };

  function dtypeOf(fd) {
    const fmt = (fd.SampleFormat && fd.SampleFormat[0]) || 1, bits = (fd.BitsPerSample && fd.BitsPerSample[0]) || 8;
    return ({ 1: 'UInt', 2: 'Int', 3: 'Float' }[fmt] || 'UInt') + bits;
  }

  function crsFromKeys(keys) {
    if (!keys) return null;
    const proj = keys.ProjectedCSTypeGeoKey, geog = keys.GeographicTypeGeoKey;
    if (proj && proj !== 32767) return PV.crs.fromEpsg(proj, 'from the file') || { code: String(proj), def: null, name: 'EPSG:' + proj, source: 'from the file', units: 'm', missingDef: true };
    /* a known EPSG code first; the ESRI string (ArcGIS writes one also for EPSG:4326) only when there is none */
    if (keys.GTModelTypeGeoKey === 2 && geog && geog !== 32767) { const c = PV.crs.fromEpsg(geog, 'from the file'); if (c) return c; }
    const cit = [keys.GTCitationGeoKey, keys.PCSCitationGeoKey, keys.GeogCitationGeoKey].filter(Boolean).join('|');
    const m = /ESRI PE String = (.*)$/s.exec(cit);
    if (m) { try { return PV.crs.fromText(m[1].split('|')[0], 'from the file (ESRI string)'); } catch (e) { /* fall through */ } }
    return null;
  }

  /* the corner of the first pixel, as GDAL gives it. A file marked PixelIsPoint (GTRasterTypeGeoKey 2: Landsat
     Collection 2, the Copernicus DEM) ties the centre of that pixel, so the corner is half a pixel up and to the left;
     geotiff.js getOrigin() returns the tie point as stored. */
  const isPoint = (img) => { try { const k = img.getGeoKeys && img.getGeoKeys(); return !!(k && k.GTRasterTypeGeoKey === 2); } catch (e) { return false; } };
  function originOf(img) {
    const o = img.getOrigin();
    if (!isPoint(img)) return o;
    const r = img.getResolution();
    return [o[0] - 0.5 * r[0], o[1] - 0.5 * r[1], o[2]];
  }

  /* NoData as people write it: the shortest number that gives the same value in the file's own precision,
     so a Float32 file shows 3.4e+38 instead of 3.3999999521443642e+38 */
  function nodataText(v, dtype) {
    if (v == null) return 'not declared';
    if (!Number.isFinite(v)) return String(v);
    if (dtype === 'Float32') {
      const f = Math.fround(v);
      for (let p = 1; p <= 9; p++) { const t = parseFloat(v.toPrecision(p)); if (Math.fround(t) === f) return String(t); }
    }
    return String(v);
  }

  /* Coarse preview of a large file without overviews: one pixel from the middle of every tile (or of every k-th
     tile), read with small range reads. Possible only for a local file that is tiled and uncompressed, where the
     byte offset of every pixel is known. The tiles are read in passes, each in file order: every 8th tile across
     and down, then every 4th, every 2nd, and the rest. When the time runs out the passes stop, and a tile not read
     takes the value of the nearest tile of an earlier pass; if even the first pass does not finish, null. */
  const COARSE_MAX_READS = 12000, COARSE_PARALLEL = 16;
  function canCoarse(R) {
    if (R && R.coarse) return R.coarse.can();                // satellite bands added to a file (js/composite.js): asks that file
    const fd = R && R.img && R.img.fileDirectory;
    if (!fd || !R.isFile || !R.blob || !R.tiled || fd.Compression !== 1 || !fd.TileOffsets || !fd.TileOffsets.length) return false;
    const bits = fd.BitsPerSample || [8];
    return bits.every((b) => b === bits[0]) && [8, 16, 32, 64].indexOf(bits[0]) >= 0 && !(bits[0] === 64 && !R.isFloat);
  }
  function coarseLevel(R, bands, opts) {
    opts = opts || {};
    if (R.coarse) return R.coarse.level(bands, opts);         // js/composite.js
    R._coarse = R._coarse || {};
    const key = bands.join(',');
    if (!R._coarse[key]) R._coarse[key] = readCoarse(R, bands, opts).catch((e) => { delete R._coarse[key]; throw e; });
    return R._coarse[key];
  }
  async function readCoarse(R, bands, opts) {
    const t0 = performance.now(), budget = opts.budgetMs || 15000;
    const fd = R.img.fileDirectory, tw = R.tileW, th = R.tileH, nb = R.nb, bps = fd.BitsPerSample[0] / 8;
    const planar = fd.PlanarConfiguration === 2, le = R.img.littleEndian;
    const nx = Math.ceil(R.W / tw), ny = Math.ceil(R.H / th), per = planar ? bands.length : 1;
    let k = 1;
    while (Math.ceil(nx / k) * Math.ceil(ny / k) * per > COARSE_MAX_READS) k++;
    const sw = Math.ceil(nx / k), sh = Math.ceil(ny / k), bw = k * tw, bh = k * th;
    const out = bands.map(() => new Float64Array(sw * sh).fill(NaN));
    const bmin = Math.min.apply(null, bands), bmax = Math.max.apply(null, bands);
    const STEPS = [8, 4, 2, 1], passOf = (i, j) => STEPS.findIndex((s) => i % s === 0 && j % s === 0);
    const passes = STEPS.map(() => []);
    for (let j = 0; j < sh; j++) for (let i = 0; i < sw; i++) {
      const col = Math.min(i * bw + Math.floor(bw / 2), R.W - 1), row = Math.min(j * bh + Math.floor(bh / 2), R.H - 1);
      const t = Math.floor(row / th) * nx + Math.floor(col / tw), pix = (row % th) * tw + (col % tw), o = j * sw + i, list = passes[passOf(i, j)];
      if (planar) bands.forEach((b, q) => list.push({ at: fd.TileOffsets[b * nx * ny + t] + pix * bps, len: bps, o, q: [q], b0: b }));
      else list.push({ at: fd.TileOffsets[t] + (pix * nb + bmin) * bps, len: (bmax - bmin + 1) * bps, o, q: bands.map((b, q) => q), b0: bmin });
    }
    passes.forEach((l) => l.sort((a, b) => a.at - b.at));
    const total = passes.reduce((a, l) => a + l.length, 0);
    const fmt = (fd.SampleFormat && fd.SampleFormat[0]) || 1;
    const get = (dv, off) => fmt === 3 ? (bps === 4 ? dv.getFloat32(off, le) : dv.getFloat64(off, le))
      : bps === 1 ? (fmt === 2 ? dv.getInt8(off) : dv.getUint8(off))
      : bps === 2 ? (fmt === 2 ? dv.getInt16(off, le) : dv.getUint16(off, le))
      : (fmt === 2 ? dv.getInt32(off, le) : dv.getUint32(off, le));
    const got = new Uint8Array(sw * sh);
    let done = 0, late = false;
    for (let p = 0; p < passes.length && !late; p++) {
      const reads = passes[p];
      for (let s = 0; s < reads.length; s += COARSE_PARALLEL) {
        const part = reads.slice(s, s + COARSE_PARALLEL);
        const bufs = await Promise.all(part.map((r) => R.blob.slice(r.at, r.at + r.len).arrayBuffer()));
        part.forEach((r, n) => {
          const dv = new DataView(bufs[n]);
          for (const q of r.q) out[q][r.o] = get(dv, ((planar ? r.b0 : bands[q]) - r.b0) * bps);
          got[r.o] = 1;
        });
        done += part.length;
        if (opts.onProgress) opts.onProgress(done / total);
        if (performance.now() - t0 > budget) { late = true; break; }   // too slow on this disk
      }
      if (late && p === 0) return null;                    // not even the first pass: the outline stays
    }
    /* a tile not read takes the value of the tile of an earlier pass that it lies next to */
    let filled = 0;
    if (late) for (let j = 0; j < sh; j++) for (let i = 0; i < sw; i++) {
      const o = j * sw + i; if (got[o]) continue;
      let src = o;
      for (const s of [2, 4, 8]) { const a = (j - j % s) * sw + (i - i % s); if (got[a]) { src = a; break; } }
      for (let q = 0; q < bands.length; q++) out[q][o] = out[q][src];
      filled++;
    }
    out.width = sw; out.height = sh;
    const share = Math.round((100 * (sw * sh - filled)) / (sw * sh));
    return {
      img: { getWidth: () => sw, getHeight: () => sh, readRasters: async () => out },
      factor: bw, W: sw * bw, H: sh * bh, ms: performance.now() - t0, reads: done, complete: !late,
      how: 'one pixel ' + (k === 1 ? 'per tile' : 'per ' + k + ' × ' + k + ' tiles') + (late ? ' from ' + share + ' % of them' : '') + ' (' + sw + ' × ' + sh + ' px), a coarse preview'
    };
  }

  /* A file changed or moved on the disk while it is open: the browser refuses every read from then on, and geotiff.js hands
     over the event of its reader, which says nothing. told(fn) runs a read and says it in words. */
  const told = async (fn) => { try { return await fn(); } catch (e) { if (e && !(e instanceof Error) && e.target && e.target.error) { const er = new Error(PV.CHANGED); er.unreadable = true; throw er; } throw e; } };
  /* how many reads of the open files run now, and when the last one ended: the small versions that the page makes in the
     background (js/levels.js) wait for them. Their own reads carry no mark here (R.quiet). */
  const reads = { n: 0, at: 0 };
  const noted = async (R, fn) => { if (R.quiet) return fn(); reads.n++; if (PV.levels) PV.levels.hold(); try { return await fn(); } finally { reads.n--; reads.at = Date.now(); } };
  const readable = async (file) => { try { await file.slice(0, 8).arrayBuffer(); return true; } catch (e) { return false; } };

  /* A file on a server, read by range requests: the client geotiff.js asks, and the first look at a file (probe). A web
     filter on the user's computer can answer a range now and then with status 204 and no bytes, and the same request works
     a little later. An answer without bytes, or one that is neither 200 nor 206 and no refusal (4xx), is asked for again
     after a short pause, for at most 6 s. So is a request that fails in the browser itself (its cache can refuse a read),
     twice, and every second try goes past the cache. silent: the network still gave nothing. The requests that follow at once are then
     not asked again, so that one band does not wait twice.
     bulk: for a file of which much is read at once (js/vraster.js). Such a file goes past the cache of the browser, which lets
     one range of an address through at a time and now and then refuses one (ERR_CACHE_OPERATION_NOT_SUPPORTED); a request that
     brings nothing for STALL_MS counts as lost; and what is lost is asked for again after longer pauses (LONGER.ms), so that
     a connection that drops for half a minute does not end the reading. onWait({k, of, ms, offline}) says so, onWait(null)
     that it goes on. renew(url) gives a new address when access is refused on the way (a token that ran out). */
  const AGAIN_MS = [300, 700, 1500, 2500], AGAIN_MAX = 6000, STALL_MS = 30000, LONGER = { ms: [2000, 5000, 10000, 20000] };
  /* the bytes of an answer, given up when nothing comes for STALL_MS (beat: called at every piece) */
  async function bytesOf(r, beat) {
    if (!beat || !r.body || !r.body.getReader) return r.arrayBuffer();
    const rd = r.body.getReader(), l = []; let n = 0;
    for (;;) { const p = await rd.read(); if (p.done) break; beat(); l.push(p.value); n += p.value.length; }
    const out = new Uint8Array(n); let at = 0; for (const a of l) { out.set(a, at); at += a.length; }
    return out.buffer;
  }
  function remote(url, bulk) {
    const pause = (ms, signal) => new Promise((ok, no) => {
      const end = () => { clearTimeout(t); no(new DOMException('Stopped', 'AbortError')); }, t = setTimeout(() => { if (signal) signal.removeEventListener('abort', end); ok(); }, ms);
      if (signal) { if (signal.aborted) end(); else signal.addEventListener('abort', end, { once: true }); }
    });
    const c = {
      url, silent: false, tired: 0,
      async request(o) {
        const t0 = Date.now();
        for (let k = 0; ; k++) {
          let r, data, clock = 0, still = false;
          const own = bulk ? new AbortController() : null, end = () => own.abort(), beat = own && (() => { clearTimeout(clock); clock = setTimeout(() => { still = true; end(); }, STALL_MS); });
          try {
            if (own) { if (o.signal) { if (o.signal.aborted) end(); else o.signal.addEventListener('abort', end, { once: true }); } beat(); }
            r = await fetch(c.url, { headers: o.headers, signal: own ? own.signal : o.signal, cache: k || bulk ? 'no-store' : 'default' });
            data = r.status === 206 ? await bytesOf(r, beat) : null;   // 200 is the whole file: never read here, only its length is looked at
          } catch (e) {
            if ((e && e.name === 'AbortError' && !(own && !(o.signal && o.signal.aborted))) || still || k >= 2 || navigator.onLine === false || Date.now() < c.tired) { c.tired = Date.now() + 1000; throw e; }
            await pause(AGAIN_MS[k], o.signal); continue;
          } finally { if (own) { clearTimeout(clock); if (o.signal) o.signal.removeEventListener('abort', end); } }
          const empty = data ? !data.byteLength : r.status === 200 ? r.headers.get('content-length') === '0' : r.status < 400;
          if (!empty && r.status < 500 && r.status !== 429) return { status: r.status, ok: r.ok, getHeader: (n) => r.headers.get(n), getData: async () => data || r.arrayBuffer() };
          if (k >= AGAIN_MS.length || navigator.onLine === false || Date.now() < c.tired || Date.now() - t0 + AGAIN_MS[k] > AGAIN_MAX) {
            c.silent = empty; c.tired = Date.now() + 1000;
            return { status: empty ? 0 : r.status, ok: false, getHeader: () => null, getData: async () => new ArrayBuffer(0) };
          }
          await pause(AGAIN_MS[k], o.signal);
        }
      },
      onWait: null, renew: null,
      /* a request of a bulk file: asked for again after the longer pauses when it is lost */
      async patient(o) {
        for (let k = 0, fresh = false; ; k++) {
          let r = null, err = null; const was = c.url;
          try {
            r = await c.request(o);
            if ((r.status === 401 || r.status === 403 || r.status === 409) && c.renew && !fresh) {      // the first of several requests that were refused brings the new address, the others take it
              if (c.url === was) { const u = await c.renew(was); if (c.url === was) c.url = u; }
              fresh = true; r = await c.request(o);
            }
          } catch (e) { if (o.signal && o.signal.aborted) throw new DOMException('Stopped', 'AbortError'); r = null; err = e; }
          if (r && r.status && r.status < 500 && r.status !== 429) { c.silent = false; if (k && c.onWait) c.onWait(null); return r; }
          if (k >= LONGER.ms.length) { if (err) throw err; return r; }
          if (c.onWait) c.onWait({ k: k + 1, of: LONGER.ms.length, ms: LONGER.ms[k], offline: navigator.onLine === false });
          await pause(LONGER.ms[k], o.signal);
        }
      },
      ask: (o) => (bulk ? c.patient(o) : c.request(o)),
      /* the status of a request for the first bytes; 0: no answer, or nothing in it (silent) */
      async probe(signal) {
        try { return (await c.ask({ headers: { Range: 'bytes=0-1' }, signal })).status; }
        catch (e) { if (e && e.name === 'AbortError') throw e; return 0; }
      },
      open: (signal) => GeoTIFF.GeoTIFF.fromSource(blocks(c), {}, signal)
    };
    return c;
  }
  /* What geotiff.js reads of a file on a server: the pieces it asks for ({offset, length}) out of blocks of 64 KB. The
     library has such a reader of its own, but it keeps 100 blocks (6.5 MB) and forgets a block before the tile that waits for
     it has taken it: with several bands read at once it fetched the same bytes up to 12 times, and at times it gave up with
     "Request failed" though every answer had come. Here a tile holds the blocks it waits for, whoever asked for them first, and
     only blocks that have arrived and are not waited for are let go. Blocks that lie side by side and are asked for in the same moment
     go in one request of at most RUN blocks, AT_ONCE requests at a time. */
  const BLOCK = 65536, KEEP = 100, RUN = 32, AT_ONCE = 6;
  function blocks(c) {
    const held = new Map(), line = []; let want = [], busy = 0;
    const stopped = (signal) => !!(signal && signal.aborted), over = () => new DOMException('Stopped', 'AbortError');
    async function get(run, signal) {
      if (stopped(signal)) throw over();
      const a = run[0].id * BLOCK, r = await c.ask({ headers: { Range: 'bytes=' + a + '-' + (a + run.length * BLOCK - 1) }, signal });
      if (r.status === 416 && a > 0) return new ArrayBuffer(0);     // past the end of the file: the reader asks for 1 KB for a directory, also for one that lies in the last bytes
      if (r.status !== 206) throw new Error(r.status ? 'the server answered ' + r.status : 'no answer');
      return r.getData();
    }
    function pump() {
      while (busy < AT_ONCE && line.length) {
        const { run, signal } = line.shift(); busy++;
        get(run, signal).then((d) => run.forEach((b, i) => { b.here = true; b.ok(d.slice(i * BLOCK, (i + 1) * BLOCK)); }), (e) => run.forEach((b) => { if (held.get(b.id) === b) held.delete(b.id); b.no(e); }))
          .then(() => { busy--; for (const [id, b] of held) { if (held.size <= KEEP) break; if (b.here) held.delete(id); } pump(); });
      }
    }
    function flush() {
      const by = new Map(); for (const b of want) { if (!by.has(b.signal)) by.set(b.signal, []); by.get(b.signal).push(b); }
      want = [];
      for (const [signal, l] of by) {
        l.sort((a, b) => a.id - b.id); let run = [];
        for (const b of l) { if (run.length && (b.id !== run[run.length - 1].id + 1 || run.length >= RUN)) { line.push({ run, signal }); run = []; } run.push(b); }
        line.push({ run, signal });
      }
      pump();
    }
    function block(id, signal) {
      let b = held.get(id);
      if (b) { held.delete(id); held.set(id, b); return b.bytes; }     // asked for last: let go last
      b = { id, signal, here: false }; b.bytes = new Promise((ok, no) => { b.ok = ok; b.no = no; }); b.bytes.catch(() => {});
      held.set(id, b);
      if (!want.length) setTimeout(flush, 0);
      want.push(b);
      return b.bytes;
    }
    async function piece(s, signal) {
      const first = Math.floor(s.offset / BLOCK), last = Math.floor((s.offset + Math.max(1, s.length) - 1) / BLOCK), out = new Uint8Array(s.length);
      for (;;) {
        if (stopped(signal)) throw over();
        const l = []; for (let id = first; id <= last; id++) l.push(block(id, signal));
        let got;
        try { got = await Promise.all(l); }
        catch (e) { if (e && e.name === 'AbortError' && !stopped(signal)) continue; throw stopped(signal) ? over() : e; }     // stopped by another reader, not by this one: asked for again
        if (stopped(signal)) throw over();
        got.forEach((d, i) => {
          const at = (first + i) * BLOCK - s.offset, from = Math.max(0, -at), n = Math.min(d.byteLength - from, s.length - Math.max(0, at));
          if (n > 0) out.set(new Uint8Array(d, from, n), Math.max(0, at));
        });
        return out.buffer;
      }
    }
    return { fileSize: null, fetch: (l, signal) => Promise.all(l.map((s) => piece(s, signal))), close: async () => { held.clear(); } };
  }
  const NOTHING = 'The network of this computer returned nothing';

  /* ---------------- "or URL": what is wrong with an address, and what to do ----------------
     The browser tells a page very little about a request that failed, so the page looks once more, only at the address the
     user gave: the status and the first bytes, and, where the browser refused the answer, whether the server is there at
     all (a request whose answer the page may not read). */
  const DOWNLOAD = ' Download the file and open it with Choose file.';
  /* before anything is asked of a server; '' when the text can be the address of a file */
  function badAddress(u) {
    if (/^([a-z]:[\\/]|\\\\|\/|file:)/i.test(u)) return 'This is a place on a computer, not an address on the web. Open the file with Choose file.';
    if (!/^https?:\/\/[^/]/i.test(u)) return 'This is not the address of a file. It starts with https:// and ends, as a rule, in .tif.';
    if (/^http:/i.test(u) && typeof location !== 'undefined' && location.protocol === 'https:' && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(u)) return 'The browser does not let this page read an address that starts with http://. Try it with https://.' + ' If the server has none, download the file and open it with Choose file.';
    return '';
  }
  async function whyNotUrl(url, net) {
    if (net.silent) return NOTHING + ' for this address. Try again in a minute.';
    let r = null;
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 15000), look = (o) => fetch(url, Object.assign({ signal: ac.signal, cache: 'no-store' }, o));
    try {
      try { r = await look({ headers: { Range: 'bytes=0-15' } }); } catch (e) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'You are offline. A file on the web needs the internet.';
        try { await look({ method: 'HEAD', mode: 'no-cors' }); } catch (x) { return 'No answer from this address. Check it, and your internet connection.'; }
        return 'The server of this address does not let web pages read its files (it sends no CORS header).' + DOWNLOAD;
      }
      const s = r.status;
      if (s === 404 || s === 410) return 'There is no file at this address (the server answers ' + s + '). Check it: capital and small letters count.';
      if (s === 401 || s === 403) return 'The server does not give this file to the page (it answers ' + s + '): it needs a sign-in, a permission or a key, or the link has expired.';
      if (s >= 400) return 'The server of this address answers with an error (' + s + '). Try again later.';
      if (/text\/html/i.test(r.headers.get('content-type') || '')) return 'This is the address of a web page, not a file. Use the address of the download itself, which ends, as a rule, in .tif.';
      if (s !== 206) return 'The server of this address only sends the whole file, and the page reads small parts of it (range requests).' + DOWNLOAD;
      const b = new Uint8Array(await r.arrayBuffer()), at = (i, x) => x.every((v, k) => b[i + k] === v);
      if (at(4, [0x6a, 0x50, 0x20, 0x20])) return 'This is a JPEG 2000 file, which the page cannot read. Use a GeoTIFF (.tif).';
      if (b[0] === 0x3c) return 'This is the address of a web page, not a file. Use the address of the download itself, which ends, as a rule, in .tif.';
      if (!at(0, [0x49, 0x49]) && !at(0, [0x4d, 0x4d])) return 'The file at this address is not a GeoTIFF. The page needs a .tif or .tiff file.';
      return 'The GeoTIFF at this address could not be read.' + DOWNLOAD;
    } catch (e) { return 'No answer from this address. Check it, and your internet connection.'; }
    finally { clearTimeout(t); ac.abort(); }                 // a server that sends the whole file is stopped here
  }

  /* ---------------- JPEG with its colours as YCbCr ----------------
     A GeoTIFF compressed as JPEG mostly keeps brightness and two colour differences (PhotometricInterpretation 6) in place
     of red, green and blue, and geotiff.js hands them over as they are. Every read of such an image is turned into red,
     green and blue here, with the numbers of the JPEG standard (JFIF), as GDAL does. Until 0.6.0 the page did not do it:
     a project of that time holds a stretch, and perhaps labels, made from the other numbers. So a project says that its
     colours were turned (raster.colours, colourMark), and for one that does not the image stays as it was then (off), with
     a warning in the checks. stored: true in the options of a read gives the numbers of the file, for a checksum. */
  const isYcc = (fd) => fd.PhotometricInterpretation === 6 && fd.Compression === 7;
  function asRgb(read, ycc) {
    return async (opts) => {
      const o = Object.assign({}, opts), stored = o.stored; delete o.stored;
      if (ycc.off || stored) return read(o);
      const want = o.samples && o.samples.length ? o.samples : [0, 1, 2], fill = o.fillValue == null ? 0 : o.fillValue; delete o.samples;
      /* past the edge of the image all three numbers are 0, which no colour gives (it would be far outside red, green and blue) */
      const d = await read(Object.assign(o, { fillValue: 0, interleave: false })), Y = d[0], B = d[1], R = d[2], n = Y.length;
      const rgb = [0, 1, 2].map(() => new Uint8ClampedArray(n));      // rounds, and keeps 0 to 255
      for (let i = 0; i < n; i++) {
        const y = Y[i], b = B[i] - 128, r = R[i] - 128;
        if (!y && b === -128 && r === -128) { rgb[0][i] = rgb[1][i] = rgb[2][i] = fill; continue; }
        rgb[0][i] = y + 1.402 * r; rgb[1][i] = y - 0.344136 * b - 0.714136 * r; rgb[2][i] = y + 1.772 * b;
      }
      const out = want.map((k) => new Uint8Array(rgb[k].buffer)); out.width = d.width; out.height = d.height;
      return out;
    };
  }
  const yccOf = (R) => { const b = R && R.composite ? R.base : R; return (b && b.ycc) || null; };      // satellite bands added to such an image: that of the image
  /* before an image is used with a project: as the project was made */
  function settleColours(R, pr) {
    const r = pr && pr.raster, want = r && (r.composite ? r.composite.base : r);
    if (R && R.ycc && want && want.fingerprint === R.fingerprint) R.ycc.off = r.colours !== 'rgb';
  }
  const colourMark = (R) => { const y = yccOf(R); return y && !y.off ? { colours: 'rgb' } : {}; };      // for the raster of a project file
  const oldColours = (R) => { const y = yccOf(R); return !!(y && y.off); };

  async function open(source) {
    const isFile = typeof source !== 'string';
    if (isFile && !source.size) { const er = new Error(PV.EMPTY); er.notTiff = true; throw er; }   // see PV.emptyFile (js/util.js)
    /* a file that is not a TIFF fails here with a message of the library ("Invalid byte order value"); the pages say it plainly */
    const wrong = isFile ? '' : badAddress(source); if (wrong) { const er = new Error(wrong); er.notTiff = true; throw er; }
    let tiff, img; const net = isFile ? null : remote(source);
    try {
      tiff = isFile ? await GeoTIFF.fromBlob(source) : await net.open();
      img = await tiff.getImage(0);
    } catch (e) {
      /* a file the browser can no longer read is not "not a GeoTIFF": a file that was just saved is often touched once
         more by other software, and the browser then refuses the copy it was handed. Choosing it again reads it. */
      if (isFile && !(await readable(source))) { const er = new Error(PV.UNREADABLE); er.unreadable = true; throw er; }
      if (net) console.warn('raster from an address: ' + ((e && e.message) || e));
      const err = new Error(isFile ? 'This is not a GeoTIFF. Use a .tif or .tiff file.' : await whyNotUrl(source, net));
      err.notTiff = true; throw err;
    }
    const fd = img.fileDirectory;
    const W = img.getWidth(), H = img.getHeight(), nb = img.getSamplesPerPixel();
    const n = await tiff.getImageCount();
    const ovr = [];
    let hasMask = false, mask = null;
    for (let i = 1; i < n; i++) {
      const o = await tiff.getImage(i);
      const t = o.fileDirectory.NewSubfileType || 0;
      if (t & 4) {                                           // transparency mask, not an overview
        hasMask = true;
        if (!(t & 1) && !mask && o.getWidth() === W && o.getHeight() === H && o.getSamplesPerPixel() === 1) mask = o;   // the mask of the full image
        continue;
      }
      if (o.getSamplesPerPixel() !== nb || o.getWidth() >= W) continue;
      ovr.push({ img: o, factor: W / o.getWidth() });
    }
    ovr.sort((a, b) => a.factor - b.factor);
    let origin, res, tie, rotated = false;
    try { tie = img.getOrigin(); origin = originOf(img); res = img.getResolution(); } catch (e) { throw new Error('This TIFF has no georeferencing (no tie point and pixel scale).'); }
    if (fd.ModelTransformation && (fd.ModelTransformation[1] || fd.ModelTransformation[4])) rotated = true;
    const names = [];
    for (let b = 0; b < nb; b++) {
      const md = img.getGDALMetadata(b) || {};
      names.push((md.DESCRIPTION || md.BandName || '').trim());
    }
    const nodata = img.getGDALNoData();
    const dtype = dtypeOf(fd);
    const R = {
      name: isFile ? source.name : source.split('/').pop().split('?')[0],
      size: isFile ? source.size : null, isFile, tiff, img, ovr, W, H, nb, names, nodata, dtype,
      isFloat: dtype.startsWith('Float'),
      tiled: !!fd.TileWidth, tileW: img.getTileWidth(), tileH: img.getTileHeight(),
      compression: COMP[fd.Compression] || ('code ' + fd.Compression),
      origin, res, rotated,
      px: Math.abs(res[0]), py: Math.abs(res[1]),
      crs: crsFromKeys(img.getGeoKeys()),
      bbox: [origin[0], origin[1] + res[1] * H, origin[0] + res[0] * W, origin[1]]
    };
    R.nodataText = nodataText(nodata, dtype);
    R.blob = isFile ? source : null;                       // for the coarse preview (one pixel per tile)
    R.fill = nodata != null ? nodata : (R.isFloat ? NaN : 0);
    /* the tie point as stored in the file, so a PixelIsPoint file keeps the fingerprint it had before 0.4.0 */
    R.fingerprint = [R.W, R.H, R.nb, R.dtype, tie[0].toFixed(4), tie[1].toFixed(4), R.px.toPrecision(8)].join('|');
    R.pixelIsPoint = isPoint(img);
    if (isFile) for (const o of [img, mask].concat(ovr.map((v) => v.img))) if (o) { const rr = o.readRasters.bind(o); o.readRasters = (opts) => noted(R, () => told(() => rr(opts))); }   // every read of the file, whoever asks
    if (dtype === 'UInt8' && nb === 3 && isYcc(fd)) {       // JPEG colours: every read gives red, green and blue
      R.ycc = { off: false };
      for (const o of [img].concat(ovr.map((v) => v.img))) if (isYcc(o.fileDirectory)) o.readRasters = asRgb(o.readRasters.bind(o), R.ycc);
    }
    R.hasMask = hasMask;                                   // js/overviews.js carries the mask into its copy
    R.mask = mask;                                         // the mask of the full image as an image of one band, or null
    if (PV.water) await PV.water.fromFile(R);              // the provider's water mask inside a GeoTIFF copy (js/water.js)
    return R;
  }

  /* The levels a picture of the whole image, or the class counts of a map (method 'mode'), may be read from: the overviews
     in the file, and the small versions the page made of a file that has none (js/levels.js). The images of the points and
     the stretch never ask here: they are part of a project, and must be the same in a browser that has no such versions. */
  function levelsOf(R, method) {
    const own = R.own && R.own.levels;
    return own && (!method || R.own.method === method) ? R.ovr.concat(own).sort((a, b) => a.factor - b.factor) : R.ovr;
  }

  /* the page is looking for them, or making them: a picture made now is only for the moment */
  const levelsSoon = (R) => !!(R && R.own && (R.own.state === 'look' || R.own.state === 'work'));

  /* while the page reads a large file for its small versions (js/levels.js): the rows made so far, and under them the coarse
     picture. null: none yet, or a band that is not in the file */
  function soFar(R, bands, coarse) {
    const p = levelsSoon(R) && R.own.part; if (!p || !p.rows || bands.some((b) => b >= p.bands.length)) return null;
    const { w, h, rows } = p, cw = coarse && coarse.img.getWidth(), ch = coarse && coarse.img.getHeight();
    return {
      factor: R.W / w, how: 'the part of the image read so far' + (coarse ? ', the rest from one pixel per tile' : ''),
      img: { getWidth: () => w, getHeight: () => h, readRasters: async () => {
        const under = coarse ? await coarse.img.readRasters({ samples: bands, interleave: false }) : null;
        return bands.map((b, k) => {
          const a = new Float64Array(w * h).fill(NaN); a.set(p.bands[b].subarray(0, rows * w));
          if (under) for (let y = rows; y < h; y++) { const r = Math.min(ch - 1, Math.floor((((y + 0.5) * R.H) / h / coarse.H) * ch)) * cw; for (let x = 0; x < w; x++) a[y * w + x] = under[k][r + Math.min(cw - 1, Math.floor((((x + 0.5) * R.W) / w / coarse.W) * cw))]; }
          return a;
        });
      } }
    };
  }

  /* ---------------- a small picture of the whole image (step 1 of index.html) ----------------
     From the smallest level that is large enough for it (an overview, a small version made by the page, or the image itself
     when it is small), else from one pixel per tile where the file allows that; null when the file would have to be read whole. True colour where the band
     roles give it, else the first band in grey; stretched 2 to 98 %, NoData left transparent. */
  const PREVIEW_PX = 520, PREVIEW_MAX = 2.2e6;             // the limit of the map of step 4 (js/mapview.js)
  const WEB_PX = 256, WEB_MAX = 8e6;                       // over the internet a smaller picture will do: at most 8 MB before compression
  async function preview(R, roles, o) {
    const rgb = ['Red', 'Green', 'Blue'].map((r) => roles.indexOf(r)), colour = rgb.every((i) => i >= 0 && i < R.nb), bands = colour ? rgb : [0];
    const web = !R.isFile && !R.virtual && !R.composite, per = R.nb * ((parseInt(String(R.dtype).replace(/^\D+/, ''), 10) || 8) / 8);
    const px = (l) => l.img.getWidth() * l.img.getHeight(), fit = [{ img: R.img, factor: 1 }].concat(levelsOf(R)).filter((l) => (web ? px(l) * per <= WEB_MAX : px(l) <= PREVIEW_MAX)).sort((a, b) => px(a) - px(b));
    let src = fit.find((l) => Math.max(l.img.getWidth(), l.img.getHeight()) >= (web ? WEB_PX : PREVIEW_PX)) || fit[fit.length - 1] || null;
    const coarse = !src && canCoarse(R) && !(o && o.noCoarse) ? await coarseLevel(R, bands, { budgetMs: 12000 }) : null;      // the time the map of step 4 gives it: the answer is kept for that map
    if (!src) src = soFar(R, bands, coarse) || coarse;
    if (!src) return null;
    const d = await src.img.readRasters({ samples: bands, interleave: false }), sw = src.img.getWidth(), sh = src.img.getHeight(), len = sw * sh;
    const st = bands.map((b, k) => {
      const v = [], step = Math.max(1, Math.floor(len / 100000)); for (let i = 0; i < len; i += step) if (!isND(R, d[k][i])) v.push(d[k][i]);
      const q = v.length ? PV.percentiles(v, [2, 98]) : [0, 1]; return [q[0], q[1] > q[0] ? q[1] : q[0] + 1e-6];
    });
    const f = Math.min(1, PREVIEW_PX / Math.max(sw, sh)), w = Math.max(1, Math.round(sw * f)), h = Math.max(1, Math.round(sh * f));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d'), im = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = Math.floor(((y + 0.5) * sh) / h) * sw + Math.floor(((x + 0.5) * sw) / w), o = 4 * (y * w + x);
      if (bands.every((b, k) => isND(R, d[k][i]))) continue;
      for (let k = 0; k < 3; k++) { const q = colour ? k : 0; im.data[o + k] = 255 * ((d[q][i] - st[q][0]) / (st[q][1] - st[q][0])); }      // clamped to 0..255 by the array itself, NaN as 0
      im.data[o + 3] = 255;
    }
    ctx.putImageData(im, 0, 0);
    /* a coarse picture stands for whole blocks of pixels, also past the edge of the image: its shape is that of the blocks */
    return { url: cv.toDataURL('image/png'), w, h, ratio: ((src.W || R.W) * R.px) / ((src.H || R.H) * R.py), colour, coarse: !!src.how, how: src.how || (src.factor === 1 ? 'the full image' : (src.own ? 'a small version 1/' : 'overview 1/') + Math.round(src.factor)) + ' (' + sw + ' × ' + sh + ' px)' };
  }

  /* map coordinates (raster CRS) to fractional pixel coordinates of the full-resolution image */
  const toPixel = (R, x, y) => [(x - R.origin[0]) / R.res[0], (y - R.origin[1]) / R.res[1]];

  const isND = (R, v) => v !== v || (R.nodata != null && (v === R.nodata || Math.fround(v) === Math.fround(R.nodata)));

  async function readPixel(R, col, row) {
    const c = Math.floor(col), r = Math.floor(row);
    const d = await R.img.readRasters({ window: [c, r, c + 1, r + 1], interleave: false });
    const vals = Array.from(d, (a) => a[0]);
    if (R.water) vals.water = (await R.water.read(-1, { window: [c, r, c + 1, r + 1] })).map((a) => a[0]);   // the water masks at the pixel (js/water.js)
    return vals;
  }
  /* a pixel counts as NoData only when every band is NoData */
  const pixelIsNoData = (R, vals) => vals.every((v) => isND(R, v));

  /* So close that fewer than four pixels of the file fill the chip (the levels above ×32): the chip is no longer a whole number of
     pixels wide. It is drawn from chipPx × chipPx spots around the point, each with the value of the pixel it lies in, so
     every pixel of the file has its true size and place and nothing is blurred. The point is in the middle. */
  async function readClose(R, col, row, mag, chipPx) {
    const w = chipPx / mag, x0 = col - w / 2, y0 = row - w / 2, c0 = Math.floor(x0), r0 = Math.floor(y0);
    const window = [c0, r0, Math.floor(x0 + w) + 1, Math.floor(y0 + w) + 1], opts = { window, interleave: false, fillValue: R.fill };
    const nx = window[2] - c0, n = chipPx, at = new Uint32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) at[y * n + x] = (Math.floor(y0 + ((y + 0.5) * w) / n) - r0) * nx + Math.floor(x0 + ((x + 0.5) * w) / n) - c0;
    const spread = (a) => { const o = new a.constructor(n * n); for (let i = 0; i < o.length; i++) o[i] = a[at[i]]; return o; };
    const [data, water] = await Promise.all([R.img.readRasters(opts), R.water ? R.water.read(-1, opts) : null]);
    return { data: Array.from(data, spread), n, water: water && Array.from(water, spread), cx: n / 2, cy: n / 2, extent: w * R.px, source: 'full resolution' };
  }

  /* One chip around (col,row): mag >= 1 reads native pixels, mag < 1 uses the best overview,
     or reads native pixels and keeps every k-th one when the file has no overviews. */
  async function readChip(R, col, row, mag, chipPx) {
    if (chipPx / mag < 4) return readClose(R, col, row, mag, chipPx);
    const nNative = Math.max(4, Math.round(chipPx / mag));
    let src = { img: R.img, factor: 1 };
    if (mag < 1) for (const o of R.ovr) if (o.factor <= 1 / mag + 1e-6) src = o;
    const f = src.factor;
    const nSrc = Math.max(2, Math.round(nNative / f));
    const c = col / f, r = row / f;
    const x0 = Math.floor(c) - Math.floor(nSrc / 2), y0 = Math.floor(r) - Math.floor(nSrc / 2);
    const outN = mag >= 1 ? nSrc : Math.min(nSrc, chipPx);
    const opts = { window: [x0, y0, x0 + nSrc, y0 + nSrc], interleave: false, fillValue: R.fill };
    if (outN !== nSrc) { opts.width = outN; opts.height = outN; opts.resampleMethod = 'nearest'; }
    const data = await src.img.readRasters(opts);
    return {
      data, n: outN, water: R.water ? await R.water.read(R.ovr.indexOf(src), opts) : null,
      cx: ((c - x0) / nSrc) * outN, cy: ((r - y0) / nSrc) * outN,   // point position inside the chip, in chip pixels
      extent: nNative * R.px, source: f === 1 ? 'full resolution' : 'overview 1/' + Math.round(f)
    };
  }

  /* Global stretch: one fixed sample for the whole image, so the same material looks the same at every point.
     Uses an overview when there is one; otherwise a seeded sample of tiles. Returns per-band sample arrays. */
  async function sampleImage(R, onProgress) {
    const per = R.nb, out = Array.from({ length: per }, () => []);
    const wet = R.water ? R.water.masks.map(() => []) : null;   // the water masks at the same pixels (js/water.js)
    if (wet) out.water = wet;
    const push = (bands, len, step, water) => {
      for (let i = 0; i < len; i += step) {
        let all = true;
        for (let b = 0; b < per; b++) if (!isND(R, bands[b][i])) { all = false; break; }
        if (all) continue;
        for (let b = 0; b < per; b++) out[b].push(bands[b][i]);
        if (wet) for (let k = 0; k < wet.length; k++) wet[k].push(water[k][i]);
      }
    };
    const ov = R.ovr.filter((o) => R.W / o.factor <= 2048);
    if (ov.length) {
      const o = ov[0];
      onProgress && onProgress(0.2, 'reading overview 1/' + Math.round(o.factor));
      const d = await o.img.readRasters({ interleave: false });
      const len = d[0].length;
      push(d, len, Math.max(1, Math.floor(len / 400000)), wet && (await R.water.read(R.ovr.indexOf(o), {})));
      return { samples: out, how: 'overview 1/' + Math.round(o.factor) + ' (' + o.img.getWidth() + ' × ' + o.img.getHeight() + ' px)' };
    }
    const bw = R.tiled ? R.tileW : 256, bh = R.tiled ? R.tileH : Math.min(256, R.tileH || 256);
    const nx = Math.ceil(R.W / bw), ny = Math.ceil(R.H / bh);
    const target = R.tiled ? 60 : 30, maxTry = target * 5, rnd = PV.rng(20261214);
    const picks = [], seen = new Set();
    while (picks.length < maxTry && seen.size < nx * ny) {
      const tx = Math.floor(rnd() * nx), ty = Math.floor(rnd() * ny), key = tx + ',' + ty;
      if (seen.has(key)) continue; seen.add(key); picks.push([tx, ty]);
    }
    /* read three tiles at a time, but accept them strictly in the seeded order: the sample is the same every run */
    let good = 0, tries = 0;
    const readTile = async ([tx, ty]) => {
      const x0 = tx * bw, y0 = ty * bh, window = [x0, y0, Math.min(x0 + bw, R.W), Math.min(y0 + bh, R.H)];
      return { d: await R.img.readRasters({ window, interleave: false }), w: wet && (await R.water.read(-1, { window })) };
    };
    for (let k = 0; k < picks.length && good < target; k += 3) {
      const batch = await Promise.all(picks.slice(k, k + 3).map(readTile));
      for (const { d, w } of batch) {
        if (good >= target) break;
        tries++;
        const before = out[0].length;
        push(d, d[0].length, 1, w);
        if (out[0].length > before) good++;
      }
      onProgress && onProgress(good / target, good + ' of ' + target + ' tiles');
    }
    return { samples: out, how: good + ' tiles of ' + bw + ' × ' + bh + ' px, seeded sample (' + tries + ' tried)' };
  }

  /* how to add overviews that stay inside the file. The GDAL of ArcGIS Pro sets TIFF_USE_OVR=YES, so a plain
     gdaladdo there writes a separate .ovr file, which a browser page cannot see. */
  const OVR_CMD = {
    image: 'gdaladdo --config TIFF_USE_OVR NO -r average image.tif',
    map: 'gdaladdo --config TIFF_USE_OVR NO -r mode map.tif',
    /* gdaladdo without levels builds again the levels a file already has: a file whose overviews are all too large
       loses them first */
    clean: 'gdaladdo --config TIFF_USE_OVR NO -clean map.tif'
  };
  /* the same command for the file that is open, its name in quotes (a name with spaces works in every shell) */
  const ovrCmd = (kind, name) => (name ? OVR_CMD[kind].replace(/ \S+\.tif$/, ' "' + String(name).replace(/"/g, '') + '"') : OVR_CMD[kind]);

  PV.raster = { open, remote, LONGER, settleColours, colourMark, oldColours, NOTHING, toPixel, readPixel, pixelIsNoData, readChip, preview, PREVIEW_PX, levelsOf, levelsSoon, reads, sampleImage, isND, nodataText, canCoarse, coarseLevel, originOf, isPoint, OVR_CMD, ovrCmd };
})();
