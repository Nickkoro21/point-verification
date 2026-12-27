/* Point Verification: overviews and statistics for a GeoTIFF that has none, built in the browser. AGPL-3.0-or-later
   The file is read once, 256 rows at a time, and a copy is written with js/tiffwrite.js: the same pixels, tiled 256 x 256,
   Deflate, with internal overviews and band statistics. The original file is never changed.
     levels      2, 4, 8 ... until the whole overview fits one tile of 256 (the default of gdaladdo)
     resampling  'average' for an image, 'mode' for a map of class codes, each level made from the one before it (as
                 GDAL does; a level whose width stays 1 is made from the full image, as GDAL does too), with the windows,
                 the weights, the rounding and the NoData rules of GDAL 3.12 (gdaladdo -r average / -r mode).
                 NoData pixels are left out; a pixel of an overview is NoData only when every pixel under it is.
     statistics  minimum, maximum, mean and standard deviation of every valid pixel of each band (never a sample),
                 written as GDAL writes them (STATISTICS_* items in GDAL_METADATA)
     checksum    the pixel checksum of js/tiffwrite.js, computed while reading, and again from the finished copy
     transparency  an alpha band or a mask inside the file, as gdaladdo takes them (see transparency() below): the
                 average leaves out the transparent pixels, the alpha band and the mask are reduced as GDAL reduces
                 them, and the statistics count the valid pixels only. With NoData declared as well the page has a
                 rule of its own: a pixel counts when it is valid and not NoData in its band
   Memory stays near two strips of 256 rows whatever the size of the file. A copy too large to hold in memory is
   written to a file the user chooses, a row of tiles at a time (js/tiffwrite.js, streamer). */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const TILE = 256, MIN = 256;
  const TY = { UInt8: Uint8Array, Int8: Int8Array, UInt16: Uint16Array, Int16: Int16Array, UInt32: Uint32Array, Int32: Int32Array, Float32: Float32Array, Float64: Float64Array };
  const RANGE = { UInt8: [0, 255], Int8: [-128, 127], UInt16: [0, 65535], Int16: [-32768, 32767], UInt32: [0, 4294967295], Int32: [-2147483648, 2147483647] };
  const fr = Math.fround;
  const fail = (m, c) => { const e = new Error(m); e.userMsg = m; e.code = c || ''; return e; };

  /* ---------------- levels ---------------- */
  /* as gdaladdo without a list of levels: powers of two while the level before is wider or taller than 256 */
  function levels(W, H) {
    const out = [];
    for (let f = 1; Math.ceil(W / f) > MIN || Math.ceil(H / f) > MIN;) { f *= 2; out.push({ factor: f, w: Math.ceil(W / f), h: Math.ceil(H / f) }); }
    return out;
  }

  /* ---------------- windows ---------------- */
  /* n pixels onto m: pixel i takes the source pixels a[i] .. b[i] - 1, the first with weight lw[i] and the last with rw[i]
     (GDAL: overview.cpp, GDALResampleChunk_AverageOrRMS). unit: every window is two whole pixels. */
  function axis(n, m) {
    const a = new Int32Array(m), b = new Int32Array(m), lw = new Float64Array(m), rw = new Float64Array(m), full = new Float64Array(m), r = n / m;
    let two = true, last = -1;
    for (let i = 0; i < m; i++) {
      const o1 = i * r, o2 = (i + 1) * r;
      let x0 = Math.floor(o1 + 1e-8), x1 = Math.ceil(o2 - 1e-8);
      if (x1 === x0) x1++;
      if (x1 > n) x1 = n;
      a[i] = x0; b[i] = x1;
      lw[i] = x1 === x0 + 1 ? 1 : 1 - (o1 - x0);
      rw[i] = 1 - (x1 - o2);
      full[i] = lw[i];
      if (x0 + 1 < x1) { full[i] += x1 - x0 - 2; full[i] += rw[i]; }
      if (x1 - x0 !== 2 || (last >= 0 && last !== x0)) two = false;
      last = x1;
    }
    return { n, m, a, b, lw, rw, full, two, unit: n === 2 * m };
  }

  /* ---------------- NoData ---------------- */
  /* the NoData value of a band as GDAL uses it for its mask: an integer band ignores a value outside its range, a
     floating point band takes a value within 2 ULP as NoData (ARE_REAL_EQUAL), and NaN when NoData is NaN */
  function noData(dtype, nodata) {
    if (nodata == null) return null;
    const rg = RANGE[dtype];
    if (rg) return Number.isInteger(nodata) && nodata >= rg[0] && nodata <= rg[1] ? { v: nodata, int: true } : null;
    if (nodata !== nodata) return { v: NaN, nan: true };
    return dtype === 'Float32' ? { v: fr(nodata), f32: true } : { v: nodata, f64: true };
  }
  const EPS32 = fr(1.1920928955078125e-7), EPS64 = 2.220446049250313e-16;
  /* is(v): the pixel is NoData */
  function ndTest(nd) {
    if (!nd) return () => false;
    const k = nd.v;
    if (nd.int) return (v) => v === k;
    if (nd.nan) return (v) => v !== v;
    if (nd.f32) return (v) => v === k || fr(Math.abs(fr(v - k))) < fr(fr(EPS32 * fr(Math.abs(fr(v + k)))) * 2);
    return (v) => v === k || Math.abs(v - k) < EPS64 * Math.abs(v + k) * 2;
  }
  /* what GDAL writes when an average happens to equal NoData (GDALGetNoDataReplacementValue) */
  function replacement(dtype, k) {
    const rg = RANGE[dtype];
    if (rg) return k === rg[1] ? k - 1 : k + 1;
    if (dtype === 'Float32') {
      const f = new Float32Array([k]), u = new Uint32Array(f.buffer);
      if (k === 0) return fr(1.401298464324817e-45);
      const up = k < 3.4028234663852886e+38;              // towards the largest float; the largest itself steps down
      if ((k > 0) === up) u[0]++; else u[0]--;
      return f[0];
    }
    const d = new Float64Array([k]), q = new BigUint64Array(d.buffer);
    if (k === 0) return 5e-324;
    const up = k < Number.MAX_VALUE;
    if ((k > 0) === up) q[0]++; else q[0]--;
    return d[0];
  }

  /* ---------------- average ---------------- */
  /* how a data type is averaged in GDAL: Byte and UInt16 in their own type (rounded half up), Int8, Int16 and Float32
     in Float32, the others in Float64; an integer result is then rounded half away from zero when it is stored */
  const WORK = { UInt8: 'u', UInt16: 'u', Int8: 'f', Int16: 'f', Float32: 'f', UInt32: 'd', Int32: 'd', Float64: 'd' };
  function storer(dtype) {
    const rg = RANGE[dtype], w = WORK[dtype];
    if (!rg) return null;
    if (w === 'f') return (v) => { if (v !== v) return 0; const t = v >= 0 ? fr(v + 0.5) : fr(v - 0.5); return t <= rg[0] ? rg[0] : t >= rg[1] ? rg[1] : Math.trunc(t); };
    return (v) => { if (v !== v) return 0; const t = v >= 0 ? v + 0.5 : v - 0.5; return t <= rg[0] ? rg[0] : t >= rg[1] ? rg[1] : Math.trunc(t); };
  }
  /* rows j0 .. j1 - 1 of the level below, written to dst (row j0 first), from src, whose first row is row y0 of the
     level above and whose rows are X.n pixels wide. valid (optional): one byte per pixel of src, 0 where the pixel is
     transparent (an alpha band or a mask); those pixels are left out, and a pixel with none under it gets 0 (or the
     NoData value). GDAL then takes the weighted way for every window, also for two by two. */
  function average(dtype, src, y0, X, Y, j0, j1, dst, nodata, valid) {
    const sw = X.n, dw = X.m, w = WORK[dtype], nd = noData(dtype, nodata), isND = ndTest(nd), store = storer(dtype);
    const ndv = nd ? nd.v : 0, rep = nd && !nd.nan ? (w === 'f' ? fr(replacement(dtype, nd.v)) : replacement(dtype, nd.v)) : 0;
    const xa = X.a, xb = X.b, lw = X.lw, rw = X.rw, fx = X.full;
    /* the result in the working type, NoData replaced, then as the band stores it */
    const put = (o, v) => {
      if (w === 'u') { let t = Math.trunc(v + 0.5); if (nd && t === ndv) t = rep; dst[o] = t; return; }
      if (w === 'f') v = fr(v);
      if (nd && v === ndv) v = rep;
      dst[o] = store ? store(v) : v;
    };
    for (let j = j0; j < j1; j++) {
      const ya = Y.a[j], yb = Y.b[j], o0 = (j - j0) * dw, r0 = (ya - y0) * sw;
      if (valid) {
        const bw = Y.lw[j], tw = Y.rw[j], ny = yb - ya;
        for (let i = 0; i < dw; i++) {
          const x0 = xa[i], x1 = xb[i];
          let total = 0, weight = 0, count = 0;
          for (let k = 0, row = r0; k < ny; k++, row += sw) {
            let line = 0, lineW = 0;
            if (valid[row + x0]) { count++; lineW = lw[i]; line = src[row + x0] * lw[i]; }
            if (x0 + 1 < x1) {
              for (let x = x0 + 1; x + 1 < x1; x++) if (valid[row + x]) { count++; lineW += 1; line += src[row + x]; }
              if (valid[row + x1 - 1]) { count++; lineW += rw[i]; line += src[row + x1 - 1] * rw[i]; }
            }
            const wy = k === 0 ? bw : k === ny - 1 ? tw : 1;
            total += line * wy; weight += lineW * wy;
          }
          if (!count) dst[o0 + i] = ndv; else put(o0 + i, total / weight);
        }
        continue;
      }
      if (!nd && X.two && yb === ya + 2) {
        /* no NoData, two by two: GDAL adds the four pixels without weights (also when the last row counts a little less) */
        const r1 = r0 + sw;
        if (w === 'u') for (let i = 0, s = r0, t = r1; i < dw; i++, s += 2, t += 2) dst[o0 + i] = (src[s] + src[s + 1] + src[t] + src[t + 1] + 2) >> 2;
        else if (w === 'f') {
          /* four pixels at a time take one order of adding, the rest of the row another (GDAL built with SSE2) */
          const body = dw & ~3;
          for (let i = 0, s = r0, t = r1; i < dw; i++, s += 2, t += 2) {
            const a = fr(src[s] * 0.25), b = fr(src[s + 1] * 0.25), c = fr(src[t] * 0.25), d = fr(src[t + 1] * 0.25);
            const v = i < body ? fr(fr(a + c) + fr(b + d)) : fr(fr(fr(a + b) + c) + d);
            dst[o0 + i] = store ? store(v) : v;
          }
        } else {
          const body = dw & ~1;
          for (let i = 0, s = r0, t = r1; i < dw; i++, s += 2, t += 2) {
            const a = src[s] * 0.25, b = src[s + 1] * 0.25, c = src[t] * 0.25, d = src[t + 1] * 0.25;
            const v = i < body ? (a + c) + (b + d) : ((a + b) + c) + d;
            dst[o0 + i] = store ? store(v) : v;
          }
        }
        continue;
      }
      const bw = Y.lw[j], tw = Y.rw[j], fy = Y.full[j], ny = yb - ya;
      if (!nd) {
        /* floating point work: every pixel is first divided by the number of pixels in the window (so a sum cannot
           overflow), and the result multiplied back, in this order */
        const scaled = w !== 'u';
        for (let i = 0; i < dw; i++) {
          const x0 = xa[i], x1 = xb[i], mul = scaled ? ny * (x1 - x0) : 1, inv = 1 / mul;
          let total = 0;
          for (let k = 0, row = r0; k < ny; k++, row += sw) {
            let line = src[row + x0] * inv * lw[i];
            if (x0 + 1 < x1) { for (let x = x0 + 1; x + 1 < x1; x++) line += src[row + x] * inv; line += src[row + x1 - 1] * inv * rw[i]; }
            total += line * (k === 0 ? bw : k === ny - 1 ? tw : 1);
          }
          put(o0 + i, scaled ? mul * (total / (fx[i] * fy)) : total / (fx[i] * fy));
        }
        continue;
      }
      for (let i = 0; i < dw; i++) {
        const x0 = xa[i], x1 = xb[i];
        let total = 0, weight = 0, count = 0;
        for (let k = 0, row = r0; k < ny; k++, row += sw) {
          let line = 0, lineW = 0, v = src[row + x0];
          if (!isND(v)) { count++; lineW = lw[i]; line = v * lw[i]; }
          if (x0 + 1 < x1) {
            for (let x = x0 + 1; x + 1 < x1; x++) { v = src[row + x]; if (!isND(v)) { count++; lineW += 1; line += v; } }
            v = src[row + x1 - 1];
            if (!isND(v)) { count++; lineW += rw[i]; line += v * rw[i]; }
          }
          const wy = k === 0 ? bw : k === ny - 1 ? tw : 1;
          total += line * wy; weight += lineW * wy;
        }
        if (!count) dst[o0 + i] = ndv; else put(o0 + i, total / weight);
      }
    }
  }

  /* ---------------- mode ---------------- */
  /* the value met most often in the window, read row by row; of several, the one that reached that count first.
     NaN counts as one value. (GDAL writes 0 where every pixel is NoData for Int16 with a negative NoData and for NaN as
     NoData; this writes NoData there, as for every other type.) valid (optional): one byte per pixel of src, 0 where the
     pixel does not count, in place of the NoData test. */
  function mode(dtype, src, y0, X, Y, j0, j1, dst, nodata, valid) {
    const sw = X.n, dw = X.m, nd = noData(dtype, nodata), isND = ndTest(nd), ndv = nd ? nd.v : 0;
    const flt = dtype === 'Float32' || dtype === 'Float64', eq = flt ? (a, b) => a === b || (a !== a && b !== b) : (a, b) => a === b;
    const xa = X.a, xb = X.b, vals = new Float64Array(16), sums = new Int32Array(16);
    for (let j = j0; j < j1; j++) {
      const ya = Y.a[j], yb = Y.b[j], o0 = (j - j0) * dw, r0 = (ya - y0) * sw;
      if (!nd && !valid && X.unit && yb === ya + 2) {
        const r1 = r0 + sw;
        for (let i = 0, s = r0, t = r1; i < dw; i++, s += 2, t += 2) {
          const a = src[s], b = src[s + 1], c = src[t], d = src[t + 1];
          dst[o0 + i] = eq(a, b) ? a : eq(c, a) ? a : eq(c, b) ? b : eq(d, a) ? a : eq(d, b) ? b : eq(d, c) ? c : a;
        }
        continue;
      }
      for (let i = 0; i < dw; i++) {
        const x0 = xa[i], x1 = xb[i];
        let n = 0, best = -1;
        for (let y = ya, row = r0; y < yb; y++, row += sw) for (let x = x0; x < x1; x++) {
          const v = src[row + x];
          if (valid ? !valid[row + x] : isND(v)) continue;
          let k = 0;
          for (; k < n; k++) if (eq(vals[k], v)) { if (++sums[k] > sums[best]) best = k; break; }
          if (k === n) { vals[n] = v; sums[n] = 1; if (best < 0) best = n; n++; }
        }
        dst[o0 + i] = best < 0 ? ndv : vals[best];
      }
    }
  }
  const REDUCE = { average, mode };
  /* the mask of a level from the mask of the level above, where the overviews are averages: a pixel is valid when any
     pixel under it is (GDAL averages the mask over its own valid pixels, which gives this) */
  function anyValid(src, y0, X, Y, j0, j1) {
    const sw = X.n, dw = X.m, out = new Uint8Array((j1 - j0) * dw);
    for (let j = j0; j < j1; j++) {
      const ya = Y.a[j], yb = Y.b[j], o0 = (j - j0) * dw;
      for (let i = 0; i < dw; i++) {
        const x0 = X.a[i], x1 = X.b[i];
        let any = 0;
        for (let y = ya, row = (ya - y0) * sw; y < yb && !any; y++, row += sw) for (let x = x0; x < x1; x++) if (src[row + x]) { any = 1; break; }
        out[o0 + i] = any;
      }
    }
    return out;
  }
  /* which pixels of a band count as present when the band is its own mask (an alpha band): GDAL reads it as bytes, so
     a value that rounds to 0 or lies below it is transparent */
  function nonZero(a, n, flt) {
    const out = new Uint8Array(n);
    if (flt) { for (let i = 0; i < n; i++) if (a[i] >= 0.5) out[i] = 1; } else for (let i = 0; i < n; i++) if (a[i] > 0) out[i] = 1;
    return out;
  }
  /* which pixels of a band count under the rule for a file that declares NoData too: valid (the mask or the alpha band
     says so) and not NoData in this band */
  function counting(a, n, valid, dtype, nodata) {
    const isND = ndTest(noData(dtype, nodata)), out = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (valid[i] && !isND(a[i])) out[i] = 1;
    return out;
  }

  /* ---------------- SHA-256 that takes the bytes in pieces ---------------- */
  const K = new Int32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function Sha256() {
    this.h = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    this.w = new Int32Array(64); this.buf = new Uint8Array(64); this.fill = 0; this.bytes = 0;
  }
  Sha256.prototype.block = function (p, at) {
    const w = this.w, h = this.h;
    for (let i = 0; i < 16; i++, at += 4) w[i] = (p[at] << 24) | (p[at + 1] << 16) | (p[at + 2] << 8) | p[at + 3];
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      w[i] = (w[i - 16] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + w[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], q = h[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (q + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      q = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0; h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + q) | 0;
  };
  Sha256.prototype.update = function (u8) {
    let at = 0; const n = u8.length;
    this.bytes += n;
    if (this.fill) {
      const take = Math.min(64 - this.fill, n);
      this.buf.set(u8.subarray(0, take), this.fill); this.fill += take; at = take;
      if (this.fill < 64) return this;
      this.block(this.buf, 0); this.fill = 0;
    }
    for (; at + 64 <= n; at += 64) this.block(u8, at);
    if (at < n) { this.buf.set(u8.subarray(at), 0); this.fill = n - at; }
    return this;
  };
  Sha256.prototype.hex = function () {
    const bits = this.bytes * 8, pad = new Uint8Array(((this.fill + 9 + 63) & ~63) - this.fill);
    pad[0] = 0x80;
    const dv = new DataView(pad.buffer);
    dv.setUint32(pad.length - 8, Math.floor(bits / 4294967296)); dv.setUint32(pad.length - 4, bits >>> 0);
    const keep = this.bytes; this.update(pad); this.bytes = keep;
    return Array.from(this.h, (x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  };
  const bytesOf = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const shaText = (s) => new Sha256().update(new TextEncoder().encode(s)).hex();
  /* the pixel checksum of js/tiffwrite.js from the checksums of the bands */
  const contentOf = (bandHex) => shaText('pv-content-1|' + bandHex.join(','));

  /* ---------------- statistics ---------------- */
  /* every valid pixel of a band: count, minimum, maximum, mean and the sum of squared distances from the mean. The values
     are taken as distances from the first valid one (k), so a large mean with a small spread costs no digits; a piece is
     measured around its own mean (two passes), and the pieces are joined exactly. */
  function Stats(dtype, nodata) {
    this.isND = ndTest(noData(dtype, nodata)); this.flt = dtype === 'Float32' || dtype === 'Float64'; this.hasND = !!noData(dtype, nodata);
    this.n = 0; this.total = 0; this.min = Infinity; this.max = -Infinity; this.k = null; this.mean = 0; this.m2 = 0;
  }
  /* valid (optional): one byte per pixel of a, 0 where the pixel is transparent and is left out */
  Stats.prototype.add = function (a, from, to, valid) {
    if (valid) return this.addValid(a, from, to, valid);
    const isND = this.isND, skip = this.hasND || this.flt;
    this.total += to - from;
    if (this.k === null) for (let i = from; i < to; i++) { const v = a[i]; if (!skip || !(v !== v || isND(v))) { this.k = v; break; } }
    if (this.k === null) return;
    const k = this.k;
    let n = 0, s = 0, lo = this.min, hi = this.max;
    if (!skip) { n = to - from; for (let i = from; i < to; i++) { const v = a[i]; s += v - k; if (v < lo) lo = v; if (v > hi) hi = v; } }
    else for (let i = from; i < to; i++) { const v = a[i]; if (v !== v || isND(v)) continue; n++; s += v - k; if (v < lo) lo = v; if (v > hi) hi = v; }
    if (!n) return;
    const m0 = s / n;
    let q = 0, e = 0;
    if (!skip) for (let i = from; i < to; i++) { const d = (a[i] - k) - m0; q += d * d; e += d; }
    else for (let i = from; i < to; i++) { const v = a[i]; if (v !== v || isND(v)) continue; const d = (v - k) - m0; q += d * d; e += d; }
    const mean = m0 + e / n;                                // the mean of the piece (from k), corrected by the small distances
    q -= e * e / n;                                         // and the squares taken around it
    const N = this.n + n, dm = mean - this.mean;
    this.m2 += q + dm * dm * this.n * n / N;
    this.mean += dm * n / N;
    this.n = N; this.min = lo; this.max = hi;
  };
  Stats.prototype.addValid = function (a, from, to, valid) {
    this.total += to - from;
    if (this.k === null) for (let i = from; i < to; i++) { const v = a[i]; if (valid[i] && v === v) { this.k = v; break; } }
    if (this.k === null) return;
    const k = this.k;
    let n = 0, s = 0, lo = this.min, hi = this.max;
    for (let i = from; i < to; i++) { const v = a[i]; if (!valid[i] || v !== v) continue; n++; s += v - k; if (v < lo) lo = v; if (v > hi) hi = v; }
    if (!n) return;
    const m0 = s / n;
    let q = 0, e = 0;
    for (let i = from; i < to; i++) { const v = a[i]; if (!valid[i] || v !== v) continue; const d = (v - k) - m0; q += d * d; e += d; }
    const mean = m0 + e / n;
    q -= e * e / n;
    const N = this.n + n, dm = mean - this.mean;
    this.m2 += q + dm * dm * this.n * n / N;
    this.mean += dm * n / N;
    this.n = N; this.min = lo; this.max = hi;
  };
  /* C's %.<p>g */
  function gfmt(v, p) {
    if (!Number.isFinite(v)) return v !== v ? 'nan' : v > 0 ? 'inf' : '-inf';
    if (v === 0) return '0';
    const e = v.toExponential(p - 1), m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(e), x = +m[4];
    if (x < -4 || x >= p) { const frac = (m[3] || '').replace(/0+$/, ''); return m[1] + m[2] + (frac ? '.' + frac : '') + 'e' + (x < 0 ? '-' : '+') + String(Math.abs(x)).padStart(2, '0'); }
    const t = v.toFixed(Math.max(0, p - 1 - x));
    return t.indexOf('.') >= 0 ? t.replace(/0+$/, '').replace(/\.$/, '') : t;
  }
  Stats.prototype.result = function () {
    const pct = this.total ? 100 * this.n / this.total : 0;
    if (!this.n) return { valid: 0, total: this.total, valid_percent: 0 };
    return { valid: this.n, total: this.total, valid_percent: pct, min: this.min, max: this.max, mean: this.k + this.mean, std: Math.sqrt(this.m2 / this.n) };
  };
  /* STATISTICS_VALID_PERCENT as GDAL 3.12 writes it (GDALRasterBand::SetValidPercent): 100 only when every pixel is valid,
     so a share that %.4g would print as 100 is written 99.999 */
  function validText(r) {
    if (!r.valid) return '0';
    if (r.valid === r.total) return '100';
    const t = gfmt(100 * r.valid / r.total, 4);
    return t === '100' ? '99.999' : t;
  }
  /* the items GDAL 3.12 writes for exact statistics of band b (it writes STATISTICS_APPROXIMATE only when they are not) */
  function statItems(b, r) {
    const it = (k, v) => '<Item name="STATISTICS_' + k + '" sample="' + b + '">' + v + '</Item>';
    if (!r.valid) return [it('VALID_PERCENT', '0')];
    return [it('MINIMUM', gfmt(r.min, 14)), it('MAXIMUM', gfmt(r.max, 14)), it('MEAN', gfmt(r.mean, 14)), it('STDDEV', gfmt(r.std, 14)), it('VALID_PERCENT', validText(r))];
  }

  /* ---------------- which files the page can do this for ---------------- */
  const LOSSLESS = { 1: 1, 5: 1, 8: 1, 32946: 1, 32773: 1, 34887: 1 };   // none, LZW, Deflate, PackBits, LERC: read by geotiff.js here
  const LOSSY = { 6: 1, 7: 1, 34892: 1, 50001: 1 };       // JPEG (old and new), lossy JPEG, WebP
  const STRIP_MAX = 400e6;                                // the largest strip of 256 rows held in memory, in bytes
  const rawBytes = (R, lv) => lv.reduce((s, l) => s + Math.ceil(l.w / TILE) * Math.ceil(l.h / TILE), 0) * TILE * TILE * (PV.tiffwrite.TYPES[R.dtype][0] / 8) * R.nb;
  /* Transparency inside a file, as GDAL 3.12 takes it when it builds overviews and statistics (measured with gdaladdo
     and ComputeStatistics, see tests/bigfiles_gdal_check.py). null when the file has neither an alpha band nor a mask.
       alpha[b]  band b is an alpha band (ExtraSamples 1 or 2)
       mask      the file has a mask of its own (one bit per pixel, in a directory of its own)
       src       what says which pixels of the other bands are valid: 'mask'; or 'alpha', which GDAL takes only when the
                 alpha band is the last of 2 or of 4 bands and holds 8 or 16 bits; or null: an alpha band in any other
                 place is a band like the others, and nothing is left out
       at        the alpha band that is asked (the last one of the file)
       plain     the file declares NoData together with an alpha band or a mask. GDAL has no single rule there (its
                 averages and its statistics leave out different pixels, and it damages the alpha band when NoData is not
                 0), so the page keeps one of its own, for averages, for the most common value and for the statistics: a
                 pixel counts when the mask, or else the alpha band wherever it stands, says it is valid AND it is not
                 NoData in its band. With nothing to count, a pixel of an overview holds NoData (0 when the data type
                 cannot hold the NoData value; the mask or the alpha band says there that it is transparent). The alpha
                 band and the mask are reduced as without NoData, and NoData is never applied to them.
       why       why the page does not copy the file: a mask the page cannot read
     A mask in a file with its bands stored one after the other: GDAL then builds every level from the full image, the
     page builds it from the level before, as for every other file.
     With src, an average leaves out the pixels that are not valid, and an alpha band is averaged over its own non-zero
     values; the mask of a level is valid where any pixel under it is. The most common value (mode, for class maps)
     ignores transparency, as GDAL's does, and reduces the mask like a band. Statistics: the valid pixels of every band
     but the alpha band, which counts all its pixels. */
  function transparency(R) {
    const fd = R.img.fileDirectory, nb = R.nb, ex = fd.ExtraSamples ? Array.from(fd.ExtraSamples) : [], alpha = new Array(nb).fill(false);
    let any = false;
    ex.forEach((v, i) => { const b = nb - ex.length + i; if ((v === 1 || v === 2) && b >= 0) { alpha[b] = true; any = true; } });
    if (!any && !R.hasMask) return null;
    const ph = fd.PhotometricInterpretation == null ? 1 : fd.PhotometricInterpretation;
    const nd = R.nodata != null || (typeof fd.GDAL_NODATA === 'string' && fd.GDAL_NODATA.replace(/\0+$/, '').trim() !== '');
    const mfd = R.mask && R.mask.fileDirectory;
    const why = R.hasMask && (!mfd || !LOSSLESS[mfd.Compression || 1]) ? 'alpha' : any && ex.length !== nb - (ph === 2 ? 3 : 1) ? 'layout' : '';
    const src = R.hasMask ? 'mask' : nd || ((nb === 2 || nb === 4) && alpha[nb - 1] && (R.dtype === 'UInt8' || R.dtype === 'UInt16')) ? 'alpha' : null;
    return { alpha, any, mask: !!R.hasMask, src, at: alpha.lastIndexOf(true), plain: nd, why, extra: ex };
  }
  /* the copy is larger than the page holds in memory: it goes to a folder the user chooses, where the browser can do that */
  const toFile = (R) => rawBytes(R, [{ w: R.W, h: R.H }].concat(levels(R.W, R.H))) > PV.tiffwrite.streamFrom();
  /* '' when the copy can be built here, else why not: 'has' (it has overviews), 'small' (it needs none), 'big' (above the
     size the page can hold, in a browser that cannot write to a folder the user chooses), and what a copy would not keep
     as it is: 'alpha' (transparency the page does not copy, see transparency()), 'lossy' (JPEG or WebP inside), 'codec'
     (a compression the page cannot read, such as Zstandard), 'type', 'layout', 'source' (not a file on this computer) */
  function refusal(R) {
    const TW = PV.tiffwrite;
    if (!R || !TW || !R.img || !R.img.fileDirectory || !R.isFile || !R.blob || R.virtual || R.composite) return 'source';
    if (R.ovr && R.ovr.length) return 'has';
    const lv = levels(R.W, R.H);
    if (!lv.length) return 'small';
    const fd = R.img.fileDirectory, ty = TW.TYPES[R.dtype];
    const bits = fd.BitsPerSample ? Array.from(fd.BitsPerSample) : [8], fmts = fd.SampleFormat ? Array.from(fd.SampleFormat) : [1];
    if (!ty || !TY[R.dtype] || bits.some((b) => b !== bits[0]) || fmts.some((f) => f !== fmts[0])) return 'type';
    const tr = transparency(R);
    if (tr && tr.why) return tr.why;
    if (LOSSY[fd.Compression]) return 'lossy';
    if (!LOSSLESS[fd.Compression || 1]) return 'codec';
    const ph = fd.PhotometricInterpretation == null ? 1 : fd.PhotometricInterpretation;
    if (!(ph === 0 || ph === 1 || (ph === 2 && R.nb >= 3) || (ph === 3 && fd.ColorMap && R.nb === 1))) return 'layout';
    if (R.rotated || !((fd.ModelPixelScale && fd.ModelTiepoint) || fd.ModelTransformation)) return 'layout';
    if (typeof fd.GeoAsciiParams === 'string' && /[^\x00-\x7f]/.test(fd.GeoAsciiParams)) return 'layout';
    const px = (ty[0] / 8) * R.nb;
    if (!R.tiled && R.tileH > 1024 && R.tileH * R.W * px > 64e6) return 'layout';   // strips so tall that every read would take the file again
    if (TILE * R.W * px > STRIP_MAX || (toFile(R) && !TW.canPick())) return 'big';
    return '';
  }
  const can = (R) => refusal(R) === '';
  /* a map of class codes, and any file with a colour table, takes the most common value; an image the mean */
  const methodOf = (R, kind) => (kind === 'map' || (R.img.fileDirectory && R.img.fileDirectory.ColorMap) ? 'mode' : 'average');

  /* ---------------- giving the page its turn ---------------- */
  const waiting = [];
  let port = null;
  function tick() {
    if (!port && typeof MessageChannel === 'function') { const ch = new MessageChannel(); ch.port1.onmessage = () => { const f = waiting.shift(); if (f) f(); }; port = ch.port2; }
    return new Promise((r) => { if (port) { waiting.push(r); port.postMessage(0); } else setTimeout(r, 0); });   // a message is not slowed down in a background tab
  }
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  /* between pieces of work: lets the page draw and take a click about every 30 ms, and stops when Cancel was pressed */
  async function breathe(st) {
    if (st.ctl && st.ctl.cancelled) throw fail('Stopped.', 'cancel');
    if (st.turn) return st.turn();                          // work in the background (js/levels.js) has its own way of making room
    if (now() - st.t < 30) return;
    await tick(); st.t = now();
    if (st.ctl && st.ctl.cancelled) throw fail('Stopped.', 'cancel');
  }
  const HASH_PIECE = 4 << 20;
  async function hashInto(h, a, st) {
    const u = bytesOf(a);
    for (let at = 0; at < u.length; at += HASH_PIECE) { h.update(u.subarray(at, Math.min(u.length, at + HASH_PIECE))); await breathe(st); }
  }

  /* ---------------- work beside the page ---------------- */
  /* Deflate and SHA-256 are most of the work, and in the page they would hold up everything else. They run in workers
     made from the text below (a worker from a Blob runs from file:// too): several for Deflate, one for the checksums,
     which takes the pieces of a band in the order they are sent. A tile is given to Deflate in one piece, so the same
     tile packs to the same bytes every time. Without workers the page does the work itself, in small pieces. */
  const workerText = () => 'const K = new Int32Array([' + Array.from(K).join(',') + ']);\n' + Sha256.toString() + '\n' +
    ['block', 'update', 'hex'].map((m) => 'Sha256.prototype.' + m + ' = ' + Sha256.prototype[m].toString() + ';').join('\n') + '\nconst H = {};\n' +
    'onmessage = async (e) => { const m = e.data;\n' +
    '  if (m.k === "hash") { (H[m.h] = H[m.h] || new Sha256()).update(new Uint8Array(m.buf)); postMessage({ id: m.id }); }\n' +
    '  else if (m.k === "hex") { const x = (H[m.h] || new Sha256()).hex(); delete H[m.h]; postMessage({ id: m.id, hex: x }); }\n' +
    '  else if (m.k === "zip") { try { const cs = new CompressionStream("deflate"), w = cs.writable.getWriter(); w.write(new Uint8Array(m.buf)); w.close();\n' +
    '    const out = await new Response(cs.readable).arrayBuffer(); postMessage({ id: m.id, buf: out }, [out]); } catch (err) { postMessage({ id: m.id, err: String(err && err.message || err) }); } } };';
  const HASH_AHEAD = 96e6;                                // bytes sent to the checksum worker and not yet taken in
  const HELP_FROM = 16e6;                                 // bytes of pixels from which workers are worth starting
  /* n Deflate workers and one for checksums, or null when the browser gives none */
  async function helpers(n) {
    if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL === 'undefined' || !URL.createObjectURL) return null;
    let url = null; const all = [];
    const stop = () => { all.forEach((w) => w.stop()); if (url) URL.revokeObjectURL(url); url = null; };
    try {
      url = URL.createObjectURL(new Blob([workerText()], { type: 'text/javascript' }));
      const make = () => {
        const w = new Worker(url), wait = new Map(); let seq = 0, dead = null;
        const fail1 = (e) => { dead = e; for (const f of wait.values()) f[1](e); wait.clear(); };
        w.onmessage = (e) => { const f = wait.get(e.data.id); if (!f) return; wait.delete(e.data.id); if (e.data.err) f[1](new Error(e.data.err)); else f[0](e.data); };
        w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); fail1(new Error((e && e.message) || 'worker failed')); };
        const o = { ask: (msg, transfer) => new Promise((res, rej) => { if (dead) return rej(dead); msg.id = ++seq; wait.set(msg.id, [res, rej]); w.postMessage(msg, transfer || []); }), stop: () => { w.terminate(); fail1(new Error('stopped')); } };
        all.push(o); return o;
      };
      const hw = make(), zw = Array.from({ length: n }, make);
      /* a worker that cannot start says so only later: ask each one for something small first */
      const late = new Promise((_, rej) => setTimeout(() => rej(new Error('no answer')), 8000));
      const first = await Promise.race([Promise.all([hw.ask({ k: 'hex', h: 'probe' })].concat(zw.map((w) => w.ask({ k: 'zip', buf: new Uint8Array(8).buffer }, [])))), late]);
      if (first[0].hex !== shaText('')) throw new Error('checksum worker');
      let ahead = 0, bad = null;
      return {
        n, stop,
        /* one tile (its bytes are given away) packed by worker i */
        zip: async (i, bytes) => new Blob([(await zw[i % n].ask({ k: 'zip', buf: bytes.buffer }, [bytes.buffer])).buf]),
        /* the same, kept as bytes: for a copy written to a file as it is made, which is never a Blob */
        bytes: async (i, bytes) => new Uint8Array((await zw[i % n].ask({ k: 'zip', buf: bytes.buffer }, [bytes.buffer])).buf),
        /* the next piece of the bytes hashed under the name h; waits only when the worker falls far behind */
        hash: async (h, a) => {
          if (bad) throw bad;
          const u = bytesOf(a).slice(), len = u.length;
          ahead += len;
          const done = hw.ask({ k: 'hash', h, buf: u.buffer }, [u.buffer]).then(() => { ahead -= len; }, (e) => { bad = e; });
          if (ahead > HASH_AHEAD) await done;
        },
        hex: async (h) => { if (bad) throw bad; return (await hw.ask({ k: 'hex', h })).hex; }
      };
    } catch (e) { stop(); return null; }
  }
  const helperCount = () => Math.max(2, Math.min(6, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4) - 2));
  /* rows read at a time: whole tiles of the file when they are 512 or 1024 rows tall, so that none is unpacked twice */
  const rowsAtOnce = (R, px) => (R.tiled && R.tileH > TILE && R.tileH <= 1024 && R.tileH % TILE === 0 && R.tileH * R.W * px <= STRIP_MAX ? R.tileH : TILE);
  /* Rows y0 .. y1 - 1 of every band, one array per band. geotiff.js unpacks every tile of a window in one go, which for a
     whole strip of a wide image holds the page up for most of a second; so the window is read in pieces of whole tiles
     across (or of whole strips down, for a file in strips), each about PIECE bytes of pixels, with the page given its turn
     between them. */
  const PIECE = 4e6;
  async function readStrip(img, T, W, nb, y0, y1, st) {
    const n = y1 - y0, one = n * nb * T.BYTES_PER_ELEMENT;
    if (one * W <= PIECE) return Array.from(await img.readRasters({ window: [0, y0, W, y1], interleave: false }));
    const out = Array.from({ length: nb }, () => new T(n * W));
    const tw = Math.max(1, Math.min(W, img.getTileWidth())), th = Math.max(1, img.getTileHeight());
    if (tw >= W) {
      const rows = Math.max(th, Math.floor(PIECE / (W * nb * T.BYTES_PER_ELEMENT) / th) * th);
      for (let r = y0; r < y1; r += rows) {
        const d = await img.readRasters({ window: [0, r, W, Math.min(y1, r + rows)], interleave: false });
        for (let b = 0; b < nb; b++) out[b].set(d[b], (r - y0) * W);
        await breathe(st);
      }
      return out;
    }
    const cols = Math.max(tw, Math.floor(PIECE / one / tw) * tw);
    for (let x = 0; x < W; x += cols) {
      const x1 = Math.min(W, x + cols), cw = x1 - x, d = await img.readRasters({ window: [x, y0, x1, y1], interleave: false });
      for (let b = 0; b < nb; b++) { const a = d[b], o = out[b]; for (let r = 0; r < n; r++) o.set(a.subarray(r * cw, (r + 1) * cw), r * W + x); }
      await breathe(st);
    }
    return out;
  }

  /* the pixel checksum of js/tiffwrite.js (PV.tiffwrite.contentSha), a strip at a time: for a raster of any size */
  async function contentSha(R, onProgress, ctl, help) {
    const nb = R.nb || R.img.getSamplesPerPixel(), W = R.W || R.img.getWidth(), H = R.H || R.img.getHeight();
    const own = help === undefined, P = !own ? help : W * H * nb > HELP_FROM ? await helpers(0) : null, tag = 'c' + (++tagSeq) + ':';
    const hs = P ? null : Array.from({ length: nb }, () => new Sha256()), st = { t: now(), ctl };
    const T = TY[R.dtype] || (await R.img.readRasters({ window: [0, 0, 1, 1], interleave: false }))[0].constructor;
    const step = Math.max(1, Math.min(H, Math.floor(32e6 / Math.max(1, W * nb * T.BYTES_PER_ELEMENT) / TILE) * TILE || TILE));
    try {
      for (let y0 = 0; y0 < H; y0 += step) {
        const d = await readStrip(R.img, T, W, nb, y0, Math.min(H, y0 + step), st);
        for (let b = 0; b < nb; b++) { if (P) await P.hash(tag + b, d[b]); else await hashInto(hs[b], d[b], st); }
        await breathe(st);
        if (onProgress) onProgress(Math.min(H, y0 + step) / H);
      }
      const hex = [];
      for (let b = 0; b < nb; b++) hex.push(P ? await P.hex(tag + b) : hs[b].hex());
      return contentOf(hex);
    } finally { if (own && P) P.stop(); }
  }
  /* the same checksum of rows handed over one after the other, from the first to the last: add([one array per band]),
     then hex(). For an image that js/tiffwrite.js writes to disk and that has no checksum of its own */
  async function rowHasher(nb, bytes, ctl) {
    const P = bytes > HELP_FROM ? await helpers(0) : null, tag = 'r' + (++tagSeq) + ':', hs = P ? null : Array.from({ length: nb }, () => new Sha256()), st = { t: now(), ctl };
    return {
      add: async (bands) => { for (let b = 0; b < nb; b++) { if (P) await P.hash(tag + b, bands[b]); else await hashInto(hs[b], bands[b], st); } },
      hex: async () => { const hex = []; for (let b = 0; b < nb; b++) hex.push(P ? await P.hex(tag + b) : hs[b].hex()); return contentOf(hex); },
      stop: () => { if (P) P.stop(); }
    };
  }
  let tagSeq = 0;

  /* ---------------- the copy ---------------- */
  const REDUCE_AT_ONCE = 1e6;                             // pixels of a level made in one go
  const RAW_STRIP = 24e6;                                 // bytes of pixels read at once when only the overviews are wanted
  const READ = 0.6, WRITE = 0.72;                         // shares of the progress bar: reading and packing, the file, the check
  /* o: {kind: 'image' | 'map', onProgress(f, text), ctl: {cancelled}, check (default true)}
     returns {blob, name, bytes, method, levels, contentSha, stats, checked, ms}
     With o.sink (js/tiffwrite.js, streamer) the copy is written a row of tiles at a time and never held in memory;
     o.reopen() then gives the finished file for the check, o.bigtiff forces that layout; returns {file, bigtiff} with
     blob null.
     With o.raw (js/levels.js) no copy is made: the overviews themselves come back as arrays, those of at most o.raw
     pixels, made by the same steps, so they are the ones a copy would hold. Returns {method, levels: [{w, h, bands}]};
     o.bands: how many bands to keep, o.turn(): called between pieces of work, o.onRows({w, h, y, n, bands}): new rows of the
     smallest level with a side of at least o.show pixels. No checksum, statistics or check then. */
  async function build(R, o) {
    o = o || {};
    const raw = o.raw || 0, TW = PV.tiffwrite, why = raw ? '' : refusal(R), prog = o.onProgress || (() => {}), t0 = now();
    if (why) throw fail(why === 'big' ? 'This file is too large for the page to copy.' : why === 'has' || why === 'small' ? 'This file needs no overviews.' : 'The page cannot copy this file as it is.', why);
    const fd = R.img.fileDirectory, [bits, fmt] = TW.TYPES[R.dtype], T = TY[R.dtype], nb = R.nb, W = R.W, H = R.H, px = (bits / 8) * nb;
    const method = methodOf(R, o.kind), reduce = REDUCE[method], tr = transparency(R), plain = !!(tr && tr.plain);
    /* under the rule for NoData with transparency a pixel with nothing to count is written as NoData: a value beyond Float32, which
       would be stored as infinity, is taken as one the data type cannot hold */
    const nodata = plain && R.dtype === 'Float32' && Number.isFinite(R.nodata) && !Number.isFinite(fr(R.nodata)) ? null : R.nodata, ndx = noData(R.dtype, nodata);
    const deflate = TW.canDeflate(), predictor = deflate && fmt !== 3, fill = ndx ? ndx.v : fmt === 3 ? NaN : 0;
    const st = { t: now(), ctl: o.ctl || null, turn: raw && o.turn ? o.turn : null };
    const lv = [{ w: W, h: H }].concat(levels(W, H));
    /* transparency (see transparency()): masked, the file has a mask to carry through the levels; byValid, the average
       leaves out what is not valid; carry, the valid pixels of every level are passed on with its rows; plain, the file
       declares NoData too and the rule of the page holds */
    const masked = !!(tr && tr.mask), byValid = !!(tr && tr.src && method === 'average'), carry = masked || byValid || plain;
    const flt = fmt === 3, own = (b) => byValid && tr.alpha[b] && !(tr.src === 'alpha' && b === tr.at);
    /* each level is made from the one before it, as gdaladdo makes them; a level as wide as the one before (both 1 pixel,
       in a raster much taller than wide) gdaladdo 3.12 makes from the full image, and so does this. pend, py0 and pn:
       rows of the source level kept for the next call, where the windows of two calls overlap */
    lv.forEach((l, k) => {
      l.nx = Math.ceil(l.w / TILE); l.ny = Math.ceil(l.h / TILE); l.masked = masked;
      if (!o.sink) { l.parts = new Array(l.nx * l.ny); if (masked) l.mparts = new Array(l.nx * l.ny); }
      if (raw && k && l.w * l.h <= raw) l.keep = Array.from({ length: Math.min(nb, o.bands || nb) }, () => new T(l.w * l.h));
      l.got = 0; l.ty = 0; l.tb = null; l.tv = null; l.tn = 0; l.pend = null; l.vpend = null; l.py0 = 0; l.pn = 0; l.next = 0;
      if (k) { l.src = k > 1 && l.w === lv[k - 1].w ? 0 : k - 1; l.X = axis(lv[l.src].w, l.w); l.Y = axis(lv[l.src].h, l.h); }
    });
    const kept = lv.filter((l) => l.keep), show = raw && o.show && o.onRows ? kept.filter((l) => Math.max(l.w, l.h) >= o.show).pop() || kept[0] : null;
    const kids = lv.map((_, k) => lv.map((c, j) => j).filter((j) => j && lv[j].src === k));
    /* the file: held as parts and put together at the end, or written as the tiles come (o.sink) */
    const F = { nb, bits, fmt, deflate, predictor, levels: lv, cog: true };
    const file = o.sink ? TW.streamer(F, o.sink, { bigtiff: o.bigtiff }) : null;
    /* a tile for a file written as it is made: bytes, never a Blob (the browser keeps Blobs in a store of its own, and a
       file of many gigabytes would pass through it) */
    const pack = async (i, t, n1, pred) => {
      if (P && deflate) { if (pred) TW.predict(t, n1); return P.bytes(i, new Uint8Array(t.buffer)); }
      return TW.packBytes(t, n1, pred, deflate);
    };
    /* one row of tiles of a level, from n rows of each band; valid: the mask of those rows, packed one bit per pixel */
    async function tiles(l, bands, n, valid) {
      const row = l.ty++, w = l.w, got = file ? new Array(l.nx) : null, mgot = file && masked ? new Array(l.nx) : null;
      let next = 0;
      const lane = async (i) => {
        while (next < l.nx) {
          const tx = next++, x0 = tx * TILE, cw = Math.min(TILE, w - x0), t = new T(TILE * TILE * nb);
          if (fill !== 0 && (cw < TILE || n < TILE)) t.fill(fill);
          for (let b = 0; b < nb; b++) { const a = bands[b]; for (let r = 0; r < n; r++) { let s = r * w + x0, q = r * TILE * nb + b; for (let c = 0; c < cw; c++, q += nb) t[q] = a[s++]; } }
          let part;
          if (file) part = await pack(i, t, nb, predictor);
          else if (P && deflate) { if (predictor) TW.predict(t, nb); part = await P.zip(i, new Uint8Array(t.buffer)); }
          else part = await TW.packTile(t, nb, predictor, deflate);
          if (file) got[tx] = part; else l.parts[row * l.nx + tx] = part;
          if (masked) {
            const m = new Uint8Array(TILE * TILE / 8);
            for (let r = 0; r < n; r++) { const s0 = r * w + x0, q0 = r * (TILE / 8); for (let c = 0; c < cw; c++) if (valid[s0 + c]) m[q0 + (c >> 3)] |= 128 >> (c & 7); }
            const mp = file ? await pack(i, m, 1, false) : P && deflate ? await P.zip(i, m) : await TW.packTile(m, 1, false, deflate);
            if (file) mgot[tx] = mp; else l.mparts[row * l.nx + tx] = mp;
          }
          await breathe(st);
        }
      };
      await Promise.all(Array.from({ length: Math.min(P && deflate ? P.n : TW.PARALLEL, l.nx) }, (_, i) => lane(i)));
      if (file) { await file.put(lv.indexOf(l), false, row * l.nx, got); if (masked) await file.put(lv.indexOf(l), true, row * l.nx, mgot); }
    }
    /* n new rows of level k: into its tiles, and on to the levels made from it as far as their windows are complete.
       valid: which pixels of those rows are valid (only when the file has transparency that counts, see above) */
    async function feed(k, bands, n, valid) {
      const l = lv[k], w = l.w, first = l.got;
      l.got += n;
      if (raw) {
        if (l.keep) l.keep.forEach((a, b) => a.set(bands[b].subarray(0, n * w), first * w));
        if (l === show) o.onRows({ w, h: l.h, y: first, n, bands: l.keep.map((a) => a.subarray(first * w, (first + n) * w)) });
      }
      else if (k === 0) await tiles(l, bands, n, valid);
      else for (let at = 0; at < n;) {
        if (!l.tb) { l.tb = bands.map(() => new T(TILE * w)); l.tn = 0; if (masked) l.tv = new Uint8Array(TILE * w); }
        const take = Math.min(n - at, TILE - l.tn);
        for (let b = 0; b < nb; b++) l.tb[b].set(bands[b].subarray(at * w, (at + take) * w), l.tn * w);
        if (masked) l.tv.set(valid.subarray(at * w, (at + take) * w), l.tn * w);
        l.tn += take; at += take;
        if (l.tn === TILE || l.got - (n - at) === l.h) { await tiles(l, l.tb, l.tn, l.tv); l.tn = 0; }
      }
      for (const j of kids[k]) {
        const c = lv[j];
        let src = bands, vsrc = valid, y0 = first, rows = n;
        if (c.pn) {                                         // rows kept from the call before: windows can overlap
          src = bands.map((a, b) => { const t = new T((c.pn + n) * w); t.set(c.pend[b], 0); t.set(a.subarray(0, n * w), c.pn * w); return t; });
          if (valid) { vsrc = new Uint8Array((c.pn + n) * w); vsrc.set(c.vpend, 0); vsrc.set(valid.subarray(0, n * w), c.pn * w); }
          y0 = c.py0; rows = c.pn + n;
        }
        const have = y0 + rows;
        let j1 = c.next;
        while (j1 < c.h && c.Y.b[j1] <= have) j1++;
        const from = j1 < c.h ? c.Y.a[j1] : have;            // the first row the next call still needs
        let out = null, vout = null;
        if (j1 > c.next) {
          out = [];
          for (let b = 0; b < nb; b++) {
            const d = new T((j1 - c.next) * c.w), some = Math.max(1, Math.floor(REDUCE_AT_ONCE / c.w));      // a wide raster a few rows at a time: a row does not depend on the others
            const red = async (fn, nd1, ok) => { for (let a = c.next; a < j1; a += some) { fn(R.dtype, src[b], y0, c.X, c.Y, a, Math.min(j1, a + some), d.subarray((a - c.next) * c.w), nd1, ok); await breathe(st); } };
            if (plain && tr.alpha[b]) await red(reduce, null, byValid ? nonZero(src[b], rows * w, flt) : null);   // the alpha band: its own values, no NoData
            else if (plain) await red(reduce, nodata, counting(src[b], rows * w, vsrc, R.dtype, nodata));
            else if (byValid) await red(average, nodata, own(b) ? nonZero(src[b], rows * w, flt) : vsrc);   // an alpha band over its own non-zero values
            else await red(reduce, nodata);
            out.push(d);
          }
          /* the valid pixels of the new rows: of an average, where any pixel under them is valid (the mask), or where the
             new alpha is not zero; the most common value reduces the mask like a band */
          if (valid) {
            if (!masked) vout = nonZero(out[tr.at], out[tr.at].length, flt);
            else if (byValid) vout = anyValid(vsrc, y0, c.X, c.Y, c.next, j1);
            else { vout = new Uint8Array((j1 - c.next) * c.w); mode('UInt8', vsrc, y0, c.X, c.Y, c.next, j1, vout, null); }
          }
        }
        c.pend = from < have ? src.map((a) => a.slice((from - y0) * w, rows * w)) : null; c.py0 = from; c.pn = have - from;
        c.vpend = valid && from < have ? vsrc.slice((from - y0) * w, rows * w) : null;
        if (out) { const n1 = j1 - c.next; c.next = j1; await feed(j, out, n1, vout); }
      }
    }
    const P = !raw && W * H * px > HELP_FROM ? await helpers(helperCount()) : null, tag = 'b' + (++tagSeq) + ':';   // a small file is done before workers have started
    const hs = P ? null : Array.from({ length: nb }, () => new Sha256()), stats = Array.from({ length: nb }, (_, b) => new Stats(R.dtype, plain && tr.alpha[b] ? null : nodata));
    /* without a copy fewer rows will do, down to one row of tiles: less memory, and shorter turns */
    let step = rowsAtOnce(R, px);
    if (raw && step === TILE) for (const least = R.tiled ? (TILE % R.tileH ? TILE : R.tileH) : Math.max(32, R.tileH); step / 2 >= least && step * W * px > RAW_STRIP;) step /= 2;
    prog(0, 'Building overviews');
    try {
      for (let y0 = 0; y0 < H; y0 += step) {
        const y1 = Math.min(H, y0 + step);
        const d = await readStrip(R.img, T, W, nb, y0, y1, st);
        const dm = masked ? (await readStrip(R.mask, Uint8Array, W, 1, y0, y1, st))[0] : null;     // the mask of the same rows
        await breathe(st);
        for (let r0 = 0; r0 < y1 - y0; r0 += TILE) {
          const n = Math.min(TILE, y1 - y0 - r0), part = step === TILE ? d : Array.from(d, (a) => a.subarray(r0 * W, (r0 + n) * W));
          /* which pixels are valid: the mask, or the alpha band where GDAL takes it for one */
          const v0 = !tr || !tr.src ? null : masked ? (step === TILE ? dm : dm.subarray(r0 * W, (r0 + n) * W)) : nonZero(part[tr.at], n * W, flt);
          for (let b = 0; b < nb && !raw; b++) {
            const vs = !v0 || tr.alpha[b] ? null : plain ? counting(part[b], n * W, v0, R.dtype, nodata) : v0;       // the alpha band counts all its pixels
            if (P) await P.hash(tag + b, part[b]); else await hashInto(hs[b], part[b], st);
            for (let r = 0; r < n; r += 32) { stats[b].add(part[b], r * W, Math.min(n, r + 32) * W, vs); await breathe(st); }
          }
          await feed(0, Array.from(part), n, carry ? v0 : null);
          prog((raw ? 1 : READ) * (y0 + r0 + n) / H, 'Building overviews');
        }
      }
    } catch (e) {
      if (P) P.stop();
      if (e instanceof RangeError) throw fail('Not enough memory to build the overviews. Close other tabs and try again.', 'memory');
      throw e;
    }
    if (raw) return { method, dtype: R.dtype, levels: lv.filter((l) => l.keep).map((l) => ({ w: l.w, h: l.h, bands: l.keep })), ms: Math.round(now() - t0) };
    let sha, blob = null, checked = false, info = null;
    try {
    const hex = [];
    for (let b = 0; b < nb; b++) hex.push(P ? await P.hex(tag + b) : hs[b].hex());
    sha = contentOf(hex);
    const res = stats.map((s) => s.result());
    /* the directories: the georeference, NoData, colour table and metadata of the file as they are, and what is new */
    const geo = [], dbl = (tag, v) => { if (v && v.length) geo.push([tag, 12, Array.from(v)]); };
    dbl(33550, fd.ModelPixelScale); dbl(33922, fd.ModelTiepoint); dbl(34264, fd.ModelTransformation);
    if (fd.GeoKeyDirectory && fd.GeoKeyDirectory.length) geo.push([34735, 3, Array.from(fd.GeoKeyDirectory)]);
    dbl(34736, fd.GeoDoubleParams);
    if (typeof fd.GeoAsciiParams === 'string' && fd.GeoAsciiParams.replace(/\0+$/, '')) geo.push([34737, 2, TW.ascii(fd.GeoAsciiParams.replace(/\0+$/, ''))]);
    const old = typeof fd.GDAL_METADATA === 'string' ? fd.GDAL_METADATA : '';
    const items = (old.match(/<Item\b[^>]*?(?:\/>|>[\s\S]*?<\/Item>)/g) || []).filter((it) => !/\bname="(STATISTICS_\w*|PV_CONTENT_SHA256|PV_OVERVIEWS)"/.test(it.slice(0, it.indexOf('>'))));
    items.push('<Item name="PV_CONTENT_SHA256">' + sha + '</Item>', '<Item name="PV_OVERVIEWS">' + method + '</Item>');
    res.forEach((r, b) => items.push.apply(items, statItems(b, r)));
    const ph = fd.PhotometricInterpretation, photometric = ph === 3 ? 3 : ph === 2 ? 2 : ph === 0 ? 0 : 1;
    const ndText = typeof fd.GDAL_NODATA === 'string' ? fd.GDAL_NODATA.replace(/\0+$/, '').trim() : '';
    prog(READ, 'Building overviews');
    Object.assign(F, { nd: ndText || null, geo, photometric,
      meta: '<GDALMetadata>\n' + items.map((i) => '  ' + i).join('\n') + '\n</GDALMetadata>\n',
      ovrMeta: '<GDALMetadata>' + Array.from({ length: nb }, (_, b) => '<Item name="RESAMPLING" sample="' + b + '">' + method.toUpperCase() + '</Item>').join('') + '</GDALMetadata>',
      cmap: photometric === 3 ? Array.from(fd.ColorMap) : null,
      extra: tr && tr.any ? tr.extra : new Array(photometric === 2 ? nb - 3 : photometric === 3 ? 0 : nb - 1).fill(0) });   // an alpha band stays one
    if (file) {
      const stopped = () => { if (st.ctl && st.ctl.cancelled) throw fail('Stopped.', 'cancel'); };
      stopped(); prog(READ, 'Saving the copy');             // the browser puts the file in its place: for many gigabytes this takes a while
      info = await file.finish(); await o.sink.close(); stopped();
      blob = o.reopen ? await o.reopen() : null;
    }
    else blob = TW.assemble(F);
    lv.forEach((l) => { l.parts = null; l.mparts = null; l.tb = null; l.tv = null; l.pend = null; l.vpend = null; });
    /* read the copy back: the same pixels, and the overviews in place */
    if (o.check !== false && window.GeoTIFF && blob) {
      prog(WRITE, 'Checking the copy');
      let n = 0;
      const back = await TW.readBack(blob, file ? o.reopen : null, async (f1) => {
        blob = f1;
        const tiff = await GeoTIFF.fromBlob(f1), img = await tiff.getImage(0);
        n = await tiff.getImageCount();
        return contentSha({ img, nb, W, H, dtype: R.dtype }, (f) => prog(WRITE + (1 - WRITE) * f, 'Checking the copy'), st.ctl, P);
      });
      if (back !== sha || n !== lv.length * (masked ? 2 : 1)) { blob = null; throw fail('The copy does not match the file. Try again; if it happens again, the file may be damaged.', 'check'); }
      checked = true;
    }
    prog(1, 'Done');
    const out = { blob, name: R.name.replace(/\.tiff?$/i, '') + '_ovr.tif', bytes: file ? info.bytes : blob.size, method, levels: lv.length - 1, sizes: lv.slice(1).map((l) => [l.w, l.h]), contentSha: sha, stats: res, checked,
      compression: deflate ? 'deflate' : 'none', predictor: predictor ? 2 : 1, ms: Math.round(now() - t0), helpers: P ? P.n : 0 };
    if (tr) out.transparency = { mask: tr.mask, alpha: tr.alpha.map((a, b) => (a ? b : -1)).filter((b) => b >= 0), by: tr.src || 'none' };
    if (file) Object.assign(out, { blob: null, file: blob, bigtiff: info.bigtiff, streamed: true });
    return out;
    } finally { if (P) P.stop(); }
  }

  /* ---------------- the link "Build overviews" ---------------- */
  /* a page says which raster the link is for and what to do with the copy:
       PV.overviews.host('image', {kind: 'image' | 'map', current: () => R, use: async (file, out, R) => {}})
     and puts linkHtml('image', note) where it tells the user that the file has no overviews (only when can(R)).
     use() opens the copy in place of the file; it returns false when the page did not take it. A message that the copy
     failed is shown under the link (never in the checks, which name the step instead). */
  const UI = { busy: false, asking: false, host: '', R: null, name: '', f: 0, text: '', err: '', errCmd: '', errHost: '', errR: null, ctl: null, last: null, left: '' };
  const HOSTS = {};
  const NOTE = 'to save a copy that has them, with statistics. Your file stays as it is.';
  /* the page made its own small versions, or needs none (js/levels.js): the copy is for other programs */
  const NOTE_OWN = 'saves a copy of this file with overviews and statistics, for ArcGIS or QGIS. This page does not need it.';
  const noteOf = (host) => { const h = HOSTS[host], R = h && h.current(); return PV.levels && R && PV.levels.helps(R, h.kind) ? NOTE_OWN : NOTE; };
  /* the progress; named by its file where the page now shows another one */
  const statusText = (host) => {
    if (UI.asking) return PV.tiffwrite.ASKING;
    if (UI.ctl && UI.ctl.cancelled) return 'Stopping…';
    const Hh = HOSTS[host], mine = UI.host === host && !!Hh && Hh.current() === UI.R;
    return UI.text + (mine ? '' : ' (' + UI.name + ')') + '… ' + Math.round(100 * UI.f) + ' %' + UI.left;
  };
  function inner(host, note) {
    if (UI.busy) return '<span class="muted" role="status">' + PV.esc(statusText(host)) + '</span>' + (UI.asking || (UI.ctl && UI.ctl.cancelled) ? '' : ' <button type="button" class="lnk" data-pv-ovrstop>Cancel</button>');
    return '<button type="button" class="lnk" data-pv-ovr="' + PV.esc(host) + '">Build overviews</button>' + (note ? ' <span class="muted">' + noteOf(host) + '</span>' : '') +
      (UI.err && UI.errHost === host && HOSTS[host] && HOSTS[host].current() === UI.errR ? '<span class="note fail pv-ovr-err" role="alert">' + PV.esc(UI.err) + (UI.errCmd ? (PV.help ? PV.help.cmd(UI.errCmd) : '<span class="pvmap-cmd"><code>' + PV.esc(UI.errCmd) + '</code></span>') : '') + '</span>' : '');
  }
  const linkHtml = (host, note) => '<span class="pv-ovr" data-host="' + PV.esc(host) + '" data-note="' + (note ? 1 : 0) + '">' + inner(host, note) + '</span>';
  const paintAll = () => document.querySelectorAll('.pv-ovr').forEach((el) => { el.innerHTML = inner(el.dataset.host, el.dataset.note === '1'); });
  const paintStatus = () => document.querySelectorAll('.pv-ovr').forEach((el) => { const s = el.querySelector('[role=status]'); if (s) s.textContent = statusText(el.dataset.host); });
  /* where a copy is: the browser saved a small one to the downloads; a large one was written where the user chose
     (builtSaved 'file', set by the page that took the copy) */
  const whereText = (o) => (o && o.builtSaved === 'file' ? 'where you saved it' : 'in your downloads');
  /* one line for the page, where it names the file it now reads: what the file is, and that the original is unchanged */
  const copyLine = (R) => (R && R.builtFrom ? 'Copy of ' + R.builtFrom + ' with overviews, ' + whereText(R) + '. ' + R.builtFrom + ' is unchanged.' : '');
  /* a line for the checks of a raster without overviews: where to build them, or the command for a file the page cannot copy */
  function checkHint(R) {
    const why = refusal(R);
    if (!why) return { text: 'Build overviews in step 1 saves a copy that has them.', cmd: '' };
    if (why === 'has' || why === 'small' || why === 'source') return null;
    return { text: (why === 'big' ? 'Too large to copy here.' : 'The page cannot copy this file.') + ' Add overviews inside it:', cmd: PV.raster && PV.raster.OVR_CMD ? PV.raster.ovrCmd('image', R.name) : '' };
  }
  async function start(host) {
    const Hh = HOSTS[host], R = Hh && Hh.current();
    if (UI.busy || !R || !can(R)) return;
    Object.assign(UI, { busy: true, host, R, name: R.name, err: '', errCmd: '', f: 0, text: 'Building overviews', left: '', ctl: { cancelled: false } });
    const left = PV.timeLeft();
    /* a copy too large to hold in memory: the page asks once for a folder (inside the click) and writes it there, under
       a name that is free in it */
    const TW = PV.tiffwrite;
    let target = null, sink = null;
    if (toFile(R)) {
      let why = '';
      UI.asking = true; paintAll();
      try { target = await TW.pick(R.name.replace(/\.tiff?$/i, '') + '_ovr.tif', Hh.handle ? Hh.handle() : null, Hh.kind === 'map' ? 'map' : 'images'); } catch (e) { why = (e && e.userMsg) || 'The browser could not open the window that asks where to save.'; }
      UI.asking = false;
      if (!target) { Object.assign(UI, { busy: false, ctl: null, R: null }, why ? { err: why, errCmd: '', errHost: host, errR: R } : {}); paintAll(); return; }   // the window was closed: nothing changes
      TW.guard(true);
    }
    paintAll();
    try {
      if (target) sink = await TW.fileSink(target.handle);
      const out = await build(R, { kind: Hh.kind, ctl: UI.ctl, sink, reopen: target ? () => target.handle.getFile() : null, onProgress: (f, text) => { UI.f = f; UI.text = text; UI.left = left(f, text); paintStatus(); } });
      /* a copy held in memory: into the work folder when there is one (js/workfolder.js), else to the downloads */
      const put = !target && PV.workfolder && PV.workfolder.active() ? await PV.workfolder.writeBlob(Hh.kind === 'map' ? 'map' : 'images', out.name, out.blob) : null;
      if (put) out.name = put.name;
      const file = target ? out.file : new File([out.blob], out.name, { type: 'image/tiff' });
      if (target) { out.name = file.name; out.saved = 'file'; }   // read from the disk through its handle: the page holds no copy of it
      else if (put) out.saved = 'file';                       // in the folder, with a handle the page can keep
      else PV.tiffwrite.download(out.name, out.blob);
      UI.last = Object.assign({}, out, { blob: null, file: null });      // the page holds the file; nothing else keeps the copy in memory
      UI.busy = false;                                      // the page draws the copy without a progress line
      let used = false;
      if (Hh.current() === R) { try { used = (await Hh.use(file, out, R, target ? target.handle : put ? put.handle : null)) !== false; } catch (e) { console.error(e); } }
      const at = (target && target.where) || (put && put.where), nm = at ? at + ' in your work folder' : out.name;
      PV.toast(used ? 'Saved ' + nm + '. The page uses it now.' : 'Saved ' + nm + ', a copy of ' + R.name + ' with overviews. ' + R.name + ' is unchanged.', 9000);
    } catch (e) {
      /* nothing half written stays: the file this copy began is removed, also a finished one that failed its check or was cancelled during it */
      if (target) { if (sink) await sink.abort(); await TW.discard(target); }
      if (!(e && e.code === 'cancel')) {
        console.error(e);                                    // the technical reason stays in the console
        UI.err = (e && e.userMsg) || 'This file could not be copied here. Add overviews inside it instead:';
        UI.errCmd = e && e.userMsg ? '' : PV.raster && PV.raster.OVR_CMD ? PV.raster.ovrCmd(Hh.kind === 'map' ? 'map' : 'image', R.name) : '';
        UI.errHost = host; UI.errR = R;
      }
    }
    if (target) TW.guard(false);
    UI.busy = false; UI.ctl = null; UI.R = null; paintAll();
  }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    const stop = t.closest('[data-pv-ovrstop]'), go = t.closest('[data-pv-ovr]');
    if (stop) { e.preventDefault(); if (UI.ctl) { UI.ctl.cancelled = true; paintAll(); } }
    else if (go) { e.preventDefault(); start(go.dataset.pvOvr); }
  });

  PV.overviews = { levels, axis, average, mode, REDUCE, noData, ndTest, replacement, Sha256, shaText, contentOf, bytesOf, Stats, statItems, gfmt, TY, TILE,
    validText, refusal, can, methodOf, contentSha, rowHasher, build, linkHtml, copyLine, checkHint, start, host: (name, h) => { HOSTS[name] = h; }, NOTE, NOTE_OWN, _UI: UI,
    transparency, anyValid, nonZero, counting, toFile, whereText, LOSSLESS };
})();
