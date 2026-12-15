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
    const cit = [keys.GTCitationGeoKey, keys.PCSCitationGeoKey, keys.GeogCitationGeoKey].filter(Boolean).join('|');
    const m = /ESRI PE String = (.*)$/s.exec(cit);
    if (m) { try { return PV.crs.fromText(m[1].split('|')[0], 'from the file (ESRI string)'); } catch (e) { /* fall through */ } }
    if (keys.GTModelTypeGeoKey === 2 && geog && geog !== 32767) return PV.crs.fromEpsg(geog, 'from the file');
    return null;
  }

  async function open(source) {
    const isFile = typeof source !== 'string';
    /* a file that is not a TIFF fails here with a message of the library ("Invalid byte order value"); the pages say it plainly */
    let tiff, img;
    try {
      tiff = isFile ? await GeoTIFF.fromBlob(source) : await GeoTIFF.fromUrl(source, { allowFullFile: false });
      img = await tiff.getImage(0);
    } catch (e) {
      const err = new Error(isFile ? 'This is not a GeoTIFF. Use a .tif or .tiff file.' : 'This address does not give a GeoTIFF the page can read (' + ((e && e.message) || e) + '). It needs a .tif or .tiff file on a server that allows range requests and CORS.');
      err.notTiff = true; throw err;
    }
    const fd = img.fileDirectory;
    const W = img.getWidth(), H = img.getHeight(), nb = img.getSamplesPerPixel();
    const n = await tiff.getImageCount();
    const ovr = [];
    for (let i = 1; i < n; i++) {
      const o = await tiff.getImage(i);
      const t = o.fileDirectory.NewSubfileType || 0;
      if (t & 4) continue;                                  // transparency mask, not an overview
      if (o.getSamplesPerPixel() !== nb || o.getWidth() >= W) continue;
      ovr.push({ img: o, factor: W / o.getWidth() });
    }
    ovr.sort((a, b) => a.factor - b.factor);
    let origin, res, rotated = false;
    try { origin = img.getOrigin(); res = img.getResolution(); } catch (e) { throw new Error('This TIFF has no georeferencing (no tie point and pixel scale).'); }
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
    R.fill = nodata != null ? nodata : (R.isFloat ? NaN : 0);
    R.fingerprint = [R.W, R.H, R.nb, R.dtype, origin[0].toFixed(4), origin[1].toFixed(4), R.px.toPrecision(8)].join('|');
    return R;
  }

  /* map coordinates (raster CRS) to fractional pixel coordinates of the full-resolution image */
  const toPixel = (R, x, y) => [(x - R.origin[0]) / R.res[0], (y - R.origin[1]) / R.res[1]];

  const isND = (R, v) => v !== v || (R.nodata != null && (v === R.nodata || Math.fround(v) === Math.fround(R.nodata)));

  async function readPixel(R, col, row) {
    const c = Math.floor(col), r = Math.floor(row);
    const d = await R.img.readRasters({ window: [c, r, c + 1, r + 1], interleave: false });
    return Array.from(d, (a) => a[0]);
  }
  /* a pixel counts as NoData only when every band is NoData */
  const pixelIsNoData = (R, vals) => vals.every((v) => isND(R, v));

  /* One chip around (col,row): mag >= 1 reads native pixels, mag < 1 uses the best overview,
     or reads native pixels and keeps every k-th one when the file has no overviews. */
  async function readChip(R, col, row, mag, chipPx) {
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
      data, n: outN,
      cx: ((c - x0) / nSrc) * outN, cy: ((r - y0) / nSrc) * outN,   // point position inside the chip, in chip pixels
      extent: nNative * R.px, source: f === 1 ? 'full resolution' : 'overview 1/' + Math.round(f)
    };
  }

  /* Global stretch: one fixed sample for the whole image, so the same material looks the same at every point.
     Uses an overview when there is one; otherwise a seeded sample of tiles. Returns per-band sample arrays. */
  async function sampleImage(R, onProgress) {
    const per = R.nb, out = Array.from({ length: per }, () => []);
    const push = (bands, len, step) => {
      for (let i = 0; i < len; i += step) {
        let all = true;
        for (let b = 0; b < per; b++) if (!isND(R, bands[b][i])) { all = false; break; }
        if (all) continue;
        for (let b = 0; b < per; b++) out[b].push(bands[b][i]);
      }
    };
    const ov = R.ovr.filter((o) => R.W / o.factor <= 2048);
    if (ov.length) {
      const o = ov[0];
      onProgress && onProgress(0.2, 'reading overview 1/' + Math.round(o.factor));
      const d = await o.img.readRasters({ interleave: false });
      const len = d[0].length;
      push(d, len, Math.max(1, Math.floor(len / 400000)));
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
    const readTile = ([tx, ty]) => {
      const x0 = tx * bw, y0 = ty * bh;
      return R.img.readRasters({ window: [x0, y0, Math.min(x0 + bw, R.W), Math.min(y0 + bh, R.H)], interleave: false });
    };
    for (let k = 0; k < picks.length && good < target; k += 3) {
      const batch = await Promise.all(picks.slice(k, k + 3).map(readTile));
      for (const d of batch) {
        if (good >= target) break;
        tries++;
        const before = out[0].length;
        push(d, d[0].length, 1);
        if (out[0].length > before) good++;
      }
      onProgress && onProgress(good / target, good + ' of ' + target + ' tiles');
    }
    return { samples: out, how: good + ' tiles of ' + bw + ' × ' + bh + ' px, seeded sample (' + tries + ' tried)' };
  }

  PV.raster = { open, toPixel, readPixel, pixelIsNoData, readChip, sampleImage, isND };
})();
