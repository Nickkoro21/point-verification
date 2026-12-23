/* Point Verification: band roles, views, global stretch and chip rendering. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const R_ = PV.RAMPS;

  const ROLES = ['Red', 'Green', 'Blue', 'RedEdge', 'NIR', 'SWIR1', 'SWIR2', 'Thermal', 'nDSM', 'DEM', 'Other', 'Ignore'];

  /* suggest a role from a band name, e.g. "Red", "B04", "nir08", "SR_B5" */
  function suggestRole(name) {
    const n = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!n) return '';
    const rules = [
      [/^(red|r|b4red)$/, 'Red'], [/^(green|g)$/, 'Green'], [/^(blue|b)$/, 'Blue'],
      [/^(rededge\d?|re\d?|rededge1|redege|vnir)$/, 'RedEdge'], [/^(nir|nir08|nir1|nearinfrared|b8|b08)$/, 'NIR'],
      [/^(swir1|swir16|b11)$/, 'SWIR1'], [/^(swir2|swir22|b12)$/, 'SWIR2'],
      [/^(thermal|tir|lwir|lwir11|st|stb10|temperature|temp|lst)$/, 'Thermal'],
      [/^(ndsm|chm|heightaboveground|height)$/, 'nDSM'], [/^(dem|dsm|dtm|elevation|altitude)$/, 'DEM'],
      [/^b0?2$/, 'Blue'], [/^b0?3$/, 'Green'], [/^b0?4$/, 'Red'], [/^b0?5$/, 'RedEdge']
    ];
    for (const [re, role] of rules) if (re.test(n)) return role;
    return '';
  }

  /* An index of two bands, (a - b) / (a + b), from their reflectance. A negative reflectance (dark water, shadow: the
     offset of the provider keeps such values) counts as 0 in NDWI and NBR, for the index only, so the index stays between
     -1 and 1; where both are then 0 the index has no value (NaN). In the vegetation indices NDVI, NDRE and GNDVI (veg) a
     negative band gives no value at once: counted as 0 it would read as dense vegetation over the sea. Those three have no
     value either where the provider's mask of the scene says water (js/water.js). No value is not NoData: render() draws it
     in a colour of its own. */
  const nd = (a, b) => { if (a < 0) a = 0; if (b < 0) b = 0; const s = a + b; return s > 0 ? (a - b) / s : NaN; };
  const vi = (a, b) => (a < 0 || b < 0 ? NaN : nd(a, b));
  const NO_VALUE = [0, 0, 0];                               // the colour of a pixel without an index value (black)
  const VIEWS = [
    { k: 'rgb', name: 'True colour (RGB)', req: ['Red', 'Green', 'Blue'], rgb: ['Red', 'Green', 'Blue'] },
    { k: 'cir', name: 'False colour (NIR, Red, Green)', req: ['NIR', 'Red', 'Green'], rgb: ['NIR', 'Red', 'Green'] },
    { k: 'swir', name: 'Short-wave false colour (SWIR2, NIR, Red)', req: ['SWIR2', 'NIR', 'Red'], rgb: ['SWIR2', 'NIR', 'Red'] },
    { k: 'thermal', name: 'Thermal', req: ['Thermal'], band: 'Thermal', ramp: R_.magma },
    { k: 'ndsm', name: 'Height above ground (nDSM)', req: ['nDSM'], band: 'nDSM', ramp: R_.viridis, unit: 'm' },
    { k: 'dem', name: 'Elevation (DEM)', req: ['DEM'], band: 'DEM', ramp: R_.terrain, unit: 'm' },
    { k: 'ndvi', name: 'NDVI', req: ['NIR', 'Red'], veg: true, fn: (v) => vi(v.NIR, v.Red), ramp: R_.brbg },
    { k: 'ndre', name: 'NDRE', req: ['NIR', 'RedEdge'], veg: true, fn: (v) => vi(v.NIR, v.RedEdge), ramp: R_.brbg },
    { k: 'gndvi', name: 'GNDVI', req: ['NIR', 'Green'], veg: true, fn: (v) => vi(v.NIR, v.Green), ramp: R_.brbg },
    { k: 'ndwi', name: 'NDWI (water)', req: ['Green', 'NIR'], fn: (v) => nd(v.Green, v.NIR), ramp: R_.water },
    { k: 'nbr', name: 'NBR (burn ratio)', req: ['NIR', 'SWIR2'], fn: (v) => nd(v.NIR, v.SWIR2), ramp: R_.brbg }
  ];
  const ORDER = ['rgb', 'cir', 'thermal', 'ndsm', 'dem', 'ndvi', 'swir', 'ndre', 'nbr', 'ndwi', 'gndvi'];
  /* views shown at once: at most MAX (six fit the labelling page at 1366 px wide: chips of 149 px in a page of 1366 x 768,
     114 px in 1366 x 640, a browser window on a laptop screen); an image on its own starts with DEFAULT_N, so a sixth view
     is a choice, or the colour view that satellite bands added to the image make possible (js/composite.js) */
  const MAX = 6, DEFAULT_N = 5;

  const bandOf = (roles, role) => roles.indexOf(role);
  const available = (roles) => VIEWS.filter((v) => v.req.every((r) => bandOf(roles, r) >= 0));
  function defaults(roles) {
    const av = available(roles).map((v) => v.k);
    return ORDER.filter((k) => av.includes(k)).slice(0, DEFAULT_N);
  }

  /* the bands of an index view and how each becomes the number its formula takes: with the scale and offset of the band
     where they are known (reflectance), else the value as it is in the file. Without R (a caller that has no raster): as
     stored. NoData is always decided on the stored value, before any of this. */
  function inputs(V, roles, R) {
    const sc = R ? bandScales(R) : [];
    return V.req.map((r) => { const b = bandOf(roles, r), s = sc[b]; return { r, b, on: !!s, s: s ? s.scale : 1, o: s ? s.offset : 0 }; });
  }

  /* the water masks a vegetation index of this raster looks at (js/water.js): those of the scenes its bands come from.
     wet: for each mask an array of 0 and 1, or the values at one pixel; gives a test for pixel i */
  const masksOf = (V, roles, R) => (V.veg && PV.water ? PV.water.masksFor(R, V.req.map((r) => bandOf(roles, r))) : []);
  function waterAt(V, roles, R, wet) {
    const m = wet ? masksOf(V, roles, R).map((k) => wet[k]).filter(Boolean) : [];
    return m.length ? (i) => m.some((a) => a[i] === 1) : null;
  }

  /* global stretch from the image-wide sample: percentiles per band (stored values) and per index view (the values of
     inputs(): reflectance where the scale and offset of the bands are known). A pixel with a negative band stays out of
     the sample of an index: its index is the end of the range by rule (-1 or 1, or no value), not a measurement, and a
     sea of such pixels would take the ramp away from the land. So do the pixels of a vegetation index that are water by
     the provider's mask. Before 0.5.0 the same pixels stayed out as well, because
     their index fell outside -1 to 1. */
  function stretch(samples, roles, lo, hi, isND, R) {
    const band = samples.map((a) => {
      const v = a.filter((x) => !isND(x));
      const [p, q] = PV.percentiles(v, [lo, hi]);
      return [p, q === p ? p + 1e-6 : q];
    });
    const view = {}, none = [];
    for (const V of VIEWS) {
      if (!V.fn || !V.req.every((r) => bandOf(roles, r) >= 0)) continue;
      const inp = inputs(V, roles, R), vals = [], o = {}, wet = waterAt(V, roles, R, samples.water);
      const n = samples[0].length;
      for (let i = 0; i < n; i++) {
        let bad = false;
        if (wet && wet(i)) continue;
        for (let j = 0; j < inp.length; j++) { const t = inp[j], x = samples[t.b][i]; if (isND(x)) { bad = true; break; } const v = t.on ? x * t.s + t.o : x; if (v < 0) { bad = true; break; } o[t.r] = v; }
        if (bad) continue;
        const r = V.fn(o);
        if (r >= -1 && r <= 1) vals.push(r);   // a pixel without an index value (NaN) stays out
      }
      if (!vals.length) {                                   // the whole range; no pixel with a value at all: the checks say so
        view[V.k] = [-1, 1];
        let seen = false, value = false;
        for (let i = 0; i < n && !value; i++) {
          if ((wet && wet(i)) || inp.some((t) => isND(samples[t.b][i]))) continue;
          for (const t of inp) { const x = samples[t.b][i]; o[t.r] = t.on ? x * t.s + t.o : x; }
          seen = true; value = Number.isFinite(V.fn(o));
        }
        if (seen && !value) none.push(V.k);
        continue;
      }
      let [p, q] = PV.percentiles(vals, [lo, hi]);
      p = Math.max(-1, p); q = Math.min(1, q);
      view[V.k] = [p, q === p ? p + 1e-6 : q];
    }
    return Object.assign({ band, view, lo, hi }, none.length ? { no_index_value: none } : {});
  }
  /* A pixel without an index value whose bands of reflected light are all exactly 0 as stored: the empty border of an image
     that declares no NoData, not dark water. It stays the grey checker it always was. Gives a test for (band) => stored
     value; for an image with satellite bands added only the bands of the same source count */
  function emptyOf(V, roles, R) {
    const c = R && R.composite, side = (b) => (c ? b < c.base.bands : true), of = new Set(V.req.map((r) => side(bandOf(roles, r))));
    const l = roles.map((r, b) => b).filter((b) => REFLECTED.has(roles[b]) && of.has(side(b)));
    return (at) => l.every((b) => at(b) === 0);
  }

  /* draw one chip; ctx canvas is n x n; NoData pixels are drawn as a grey checker, pixels of an index view without a
     value (see nd, vi and the water mask above) in black, but an empty border of zeros as the checker (emptyOf). R: the raster, for the scale and offset of the bands of an index.
     Returns how many pixels had no index value, so the screen can say what the black means only where there is some. */
  function render(canvas, chip, V, roles, S, isND, R) {
    const n = chip.n, d = chip.data;
    canvas.width = canvas.height = n;
    const ctx = canvas.getContext('2d'), img = ctx.createImageData(n, n), px = img.data;
    const g = (v, b) => { const s = S.band[b]; let t = (v - s[0]) / (s[1] - s[0]); t = t < 0 ? 0 : t > 1 ? 1 : t; return 255 * t; };
    const rgbIdx = V.rgb ? V.rgb.map((r) => bandOf(roles, r)) : null;
    const bIdx = V.band ? bandOf(roles, V.band) : -1;
    const req = V.fn ? inputs(V, roles, R) : null;
    const vs = V.fn ? S.view[V.k] : bIdx >= 0 ? S.band[bIdx] : null;
    const o = {}, empty = V.fn ? emptyOf(V, roles, R) : null, wet = V.fn ? waterAt(V, roles, R, chip.water) : null;
    let noValue = 0;
    for (let i = 0, N = n * n; i < N; i++) {
      let r = 0, gg = 0, b = 0, bad = false, none = false;
      if (rgbIdx) {
        const a = d[rgbIdx[0]][i], c = d[rgbIdx[1]][i], e = d[rgbIdx[2]][i];
        if (isND(a) || isND(c) || isND(e)) bad = true; else { r = g(a, rgbIdx[0]); gg = g(c, rgbIdx[1]); b = g(e, rgbIdx[2]); }
      } else {
        let val;
        if (req) {
          for (let j = 0; j < req.length; j++) { const t = req[j], x = d[t.b][i]; if (isND(x)) { bad = true; break; } o[t.r] = t.on ? x * t.s + t.o : x; }
          if (!bad) { val = V.fn(o); if ((wet && wet(i)) || !Number.isFinite(val)) { if (empty((k) => d[k][i])) bad = true; else none = true; } }
        } else { val = d[bIdx][i]; if (isND(val) || !Number.isFinite(val)) bad = true; }
        if (none) { r = NO_VALUE[0]; gg = NO_VALUE[1]; b = NO_VALUE[2]; noValue++; }
        else if (!bad) { const c = PV.rampAt(V.ramp, (val - vs[0]) / (vs[1] - vs[0])); r = c[0]; gg = c[1]; b = c[2]; }
      }
      if (bad) { const k = ((i % n) + Math.floor(i / n)) & 1 ? 150 : 120; r = gg = b = k; }
      const q = i * 4; px[q] = r; px[q + 1] = gg; px[q + 2] = b; px[q + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return { noValue };
  }

  /* the index of a view at the point, as it is drawn: NaN where it has no value, null on NoData (and on an empty border) */
  function indexAt(V, vals, roles, isND, R) {
    const o = {};
    for (const t of inputs(V, roles, R)) { const x = vals[t.b]; if (isND(x)) return null; o[t.r] = t.on ? x * t.s + t.o : x; }
    const wet = waterAt(V, roles, R, vals.water && vals.water.map((x) => [x])), r = wet && wet(0) ? NaN : V.fn(o);
    return r !== r && emptyOf(V, roles, R)((b) => vals[b]) ? null : r;
  }
  /* why an index has no value at the point (indexAt gave NaN), in the words of the heading and of the AI's text */
  function noValueText(V, vals, roles, R) {
    const wet = waterAt(V, roles, R, vals.water && vals.water.map((x) => [x]));
    if (wet && wet(0)) return 'water, no value';
    return V.veg && inputs(V, roles, R).some((t) => (t.on ? vals[t.b] * t.s + t.o : vals[t.b]) < 0) ? 'below zero, no value' : 'no value';
  }
  /* what black means in an index view of this raster, in one sentence: the legend beside the range, the tooltip of the
     heading and the info button say the same. blackHelp adds, for the info button, where the mask comes from; '' where the
     view cannot have such pixels */
  function blackText(V, roles, R) {
    if (!V.veg) return 'Black: both bands are 0 or less as reflectance (very dark water or shadow), so the index has no value. It is not NoData.';
    return (masksOf(V, roles, R).length ? 'Black: water by the image provider\'s mask, or a band below 0 (very dark water or shadow)' : 'Black: a band is below 0 (very dark water or shadow)') + ', so the index has no value. It is not NoData.';
  }
  function blackHelp(V, roles, R) {
    if (!V.veg || !R || !V.req.every((r) => roles.includes(r))) return '';
    const m = masksOf(V, roles, R).length;
    return m ? blackText(V, roles, R) + ' The mask comes with the image, not from the map you assess.' : indexHow(V, roles, R).below0 || R.isFloat || /^Int/.test(R.dtype || '') ? blackText(V, roles, R) : '';
  }
  /* value of a view at the point, for the label next to each row. R: a single band is read with its scale and offset, as in
     the line "At the point"; an index is the number its image is drawn from (indexAt) */
  function valueText(V, vals, roles, isND, R) {
    if (V.rgb) return '';
    if (V.fn) { const r = indexAt(V, vals, roles, isND, R); return r === null ? 'NoData' : r === r ? PV.fmt(r) : noValueText(V, vals, roles, R); }
    const b = bandOf(roles, V.band), x = vals[b];
    return isND(x) ? 'NoData' : PV.fmt(shownValue(R, b, x), V.unit || '');
  }
  function rangeText(V, roles, S, R) {                      // without R: a single band in its stored values
    if (V.rgb) return '';
    const b = V.fn ? -1 : bandOf(roles, V.band);
    let s = V.fn ? S.view[V.k] : S.band[b];
    if (s && R && b >= 0) s = s.map((x) => shownValue(R, b, x));
    return s ? PV.fmt(s[0]) + ' to ' + PV.fmt(s[1]) + (V.unit ? ' ' + V.unit : '') : '';
  }

  /* ---------------- scale and offset of the bands ----------------
     Satellite products store reflectance packed as whole numbers: reflectance = value x scale + offset. A scale cancels in
     an index, an offset does not, so an index is always made from reflectance where the two numbers of its bands are known.
     Where they come from, in this order of trust:
       typed      the coordinator typed them (the bands of the user's own file that have a role of reflected light)
       product    the product metadata of the scene (Sentinel-2: MTD_MSIL2A.xml, read by js/stac.js)
       baseline   the processing baseline of the scene, only when its product metadata could not be read
       stac       raster:bands of the STAC item
       file       SCALE and OFFSET in the GDAL metadata of the GeoTIFF (as GDAL and "Save a copy as GeoTIFF" write them)
     Otherwise the band is read as it is stored, and the page never guesses from the range of the values or from a name. */
  const SRC = { typed: 'typed by the coordinator', product: 'the product metadata', baseline: 'the processing baseline', stac: 'the STAC item', file: 'the GeoTIFF metadata' };
  const REFLECTED = new Set(['Red', 'Green', 'Blue', 'RedEdge', 'NIR', 'SWIR1', 'SWIR2']);
  function fileScale(Rf, b) {
    if (!Rf || Rf.virtual || !Rf.img || !Rf.img.getGDALMetadata) return null;
    try {
      const md = Rf.img.getGDALMetadata(b) || {}, sc = parseFloat(md.SCALE), of = parseFloat(md.OFFSET);
      return Number.isFinite(sc) || Number.isFinite(of) ? { scale: Number.isFinite(sc) ? sc : 1, offset: Number.isFinite(of) ? of : 0, source: SRC.file } : null;
    } catch (e) { return null; }
  }
  /* the band of a source block (js/vraster.js, js/composite.js): scale_source as js/stac.js writes it; a block of before
     0.5.0 has none, and its numbers came from the STAC item */
  const BLOCK_SRC = { 'product metadata': SRC.product, 'processing baseline': SRC.baseline, 'STAC item': SRC.stac, 'GeoTIFF metadata': SRC.file };
  const sceneScale = (sb) => (sb && sb.scale != null ? { scale: +sb.scale, offset: +(sb.offset || 0), source: BLOCK_SRC[sb.scale_source] || SRC.stac } : null);
  /* the scale and offset of each band with their source, null for a band read as it is stored. A satellite image of Find
     imagery and its GeoTIFF copy opened for the project: the source record. Satellite bands added to an image
     (js/composite.js): their record; the bands of the user's own image: its file. Read once per raster (useTyped clears it). */
  function bandScales(R) {
    if (!R) return [];
    if (R._pvScales) return R._pvScales;
    const out = [], c = R.composite, nbB = c ? c.base.bands : 0, typed = Array.isArray(R.pvTyped) ? R.pvTyped : [];
    const blk = !c && R.source && Array.isArray(R.source.bands) ? R.source.bands : null;
    for (let b = 0; b < (R.nb || 0); b++) {
      let s = null;
      if (c && b >= nbB) s = sceneScale((c.satellite.bands || [])[b - nbB]);
      else if (typed[b]) s = { scale: +typed[b].scale, offset: +typed[b].offset, source: SRC.typed };
      else if (blk && blk[b] && blk[b].scale != null) s = sceneScale(blk[b]);
      else s = fileScale(c ? R.base : R, b);
      out.push(s && Number.isFinite(s.scale) && Number.isFinite(s.offset) && (s.scale !== 1 || s.offset !== 0) ? s : null);
    }
    R._pvScales = out;
    return out;
  }
  /* the scale and offset the coordinator typed (o: {scale, offset}, or null to take them away) go to the bands of the
     user's own file that have a role of reflected light; a thermal, height or other band keeps its own */
  function useTyped(R, roles, o) {
    if (!R) return;
    const ok = !!o && Number.isFinite(+o.scale) && +o.scale !== 0 && Number.isFinite(+o.offset), c = R.composite;
    const own = (b) => (c ? b < c.base.bands : !R.virtual);
    R.pvTyped = ok ? (roles || []).map((r, b) => (own(b) && REFLECTED.has(r) ? { scale: +o.scale, offset: +o.offset } : null)) : null;
    R._pvScales = null;
  }
  /* a band whose numbers are packed values of unknown scale when it is read as stored: whole numbers in a file, or the
     values of a provider that states no scale */
  function packed(R, b) {
    const c = R && R.composite;
    if (c) return b < c.base.bands ? !(R.base && R.base.isFloat) : true;
    return !!R && !R.isFloat;
  }
  /* may the coordinator type a scale and offset? Only for a band of the user's own file with a role of reflected light,
     stored as whole numbers, whose scale and offset nothing states */
  function typable(R, roles) {
    if (!R) return false;
    const c = R.composite, blk = !c && R.source && Array.isArray(R.source.bands) ? R.source.bands : null;
    return (roles || []).some((r, b) => REFLECTED.has(r) && (c ? b < c.base.bands : !R.virtual) && packed(R, b) && !(blk && blk[b] && blk[b].scale != null) && !fileScale(c ? R.base : R, b));
  }
  /* how the index of a view is made on this raster: 'reflectance' (every band with its scale and offset), 'file' (the values
     in the file) or 'mixed'; packed: a band read as stored holds packed values, so the heading says "(file values)";
     below0: a band has a negative offset, so its reflectance can be below 0 */
  function indexHow(V, roles, R) {
    const inp = inputs(V, roles, R), on = inp.filter((t) => t.on).length;
    return { how: on === inp.length ? 'reflectance' : on ? 'mixed' : 'file', packed: !!R && inp.some((t) => !t.on && t.b >= 0 && packed(R, t.b)), below0: inp.some((t) => t.on && t.o < 0) };
  }
  /* a value at the point as a person reads it on the labelling screen: with the band's scale and offset (reflectance, for
     example), else as stored */
  function shownValue(R, b, x) {
    const s = bandScales(R)[b];
    return s && Number.isFinite(x) ? x * s.scale + s.offset : x;
  }
  /* the scale and offset behind the index views these roles allow, as one short text: it is part of the key of the stretch,
     so a stretch made from other numbers is computed again. '' when every such band is read as stored */
  function valuesKey(R, roles) {
    const sc = bandScales(R), used = new Set();
    for (const V of VIEWS) if (V.fn && V.req.every((r) => bandOf(roles, r) >= 0)) V.req.forEach((r) => used.add(bandOf(roles, r)));
    return Array.from(used).sort((a, b) => a - b).filter((b) => sc[b]).map((b) => b + ':' + sc[b].scale + ',' + sc[b].offset).join(';');
  }
  const num = (x) => String(+(+x).toPrecision(10));
  /* the scale, offset and source of the bands of an index view in a few words; fallback: taken from the processing baseline */
  function howText(V, roles, R) {
    const sc = bandScales(R), bs = V.req.map((r) => ({ r, s: sc[bandOf(roles, r)] })).filter((x) => x.s);
    if (!bs.length) return { text: '', fallback: false };
    const one = (s) => 'scale ' + num(s.scale) + ', offset ' + num(s.offset) + ', ' + (s.source === SRC.typed ? s.source : 'from ' + s.source);
    const same = bs.every((x) => x.s.scale === bs[0].s.scale && x.s.offset === bs[0].s.offset && x.s.source === bs[0].s.source);
    return { text: same ? one(bs[0].s) : bs.map((x) => x.r + ' ' + one(x.s)).join('; '), fallback: bs.some((x) => x.s.source === SRC.baseline) };
  }
  /* the lines of the checks: how the index views in use are made. One line when they are all made the same way; an index
     that mixes the user's bands with satellite bands has its own warning (js/composite.js) */
  function indexLines(R, roles, views) {
    const groups = new Map();
    for (const k of views || []) {
      const V = VIEWS.find((v) => v.k === k); if (!V || !V.fn || !V.req.every((r) => bandOf(roles, r) >= 0)) continue;
      const h = indexHow(V, roles, R); if (h.how === 'mixed' && R.composite) continue;
      const t = h.how === 'file' ? { text: '', fallback: false } : howText(V, roles, R), key = h.how + '|' + t.text + '|' + h.packed;
      if (!groups.has(key)) groups.set(key, { how: h.how, packed: h.packed, text: t.text, fallback: t.fallback, names: [] });
      groups.get(key).names.push(V.name.replace(/ \(.*\)$/, ''));
    }
    const many = groups.size > 1;
    return Array.from(groups.values()).map((g) => (g.how === 'mixed' ? { how: g.how, packed: true, fallback: g.fallback, t: g.names.join(', ') + ': bands on two scales', d: 'Only one of its bands states a scale and offset. Prefer a colour view.' } : { how: g.how, packed: g.packed, fallback: g.fallback,
      t: (many ? g.names.join(', ') : 'Indices') + (g.how === 'reflectance' ? ': from reflectance' : ': from the values in the file'),
      d: g.how === 'reflectance' ? g.text.charAt(0).toUpperCase() + g.text.slice(1) + '.' + (g.fallback ? ' A fallback: the product metadata of the scene could not be read.' : '') : g.packed ? 'The image states no scale and offset.' : '' }));
  }
  /* for the project file and the record: how the index values were made, with which numbers per band and from where, so
     the result can be made again. typed: what the coordinator typed, if anything */
  const NEGATIVE_RULE = 'for an index only: in NDVI, NDRE and GNDVI a pixel with a negative reflectance in either band has no value; in NDWI and NBR a negative reflectance counts as 0, and where both bands are then 0 the index has no value. No value is drawn black';
  const WATER_RULE = 'NDVI, NDRE and GNDVI have no value where the mask of the image provider says water (drawn black); the mask is no band of the image and does not come from the map under assessment';
  const NODATA_RULE = 'decided on the stored value, before scale and offset';
  /* the entry of a mask that could not be read when the image was chosen, or null */
  const waterLost = (R) => { const s = R && (R.source || (R.composite && R.composite.satellite)), e = s && s.water_mask; return e && e.sha256 === null ? e : null; };
  function record(R, roles, views, typed) {
    const sc = bandScales(R), idx = {}, L = indexLines(R, roles, views);
    for (const k of views || []) { const V = VIEWS.find((v) => v.k === k); if (V && V.fn) idx[k] = { reflectance: 'reflectance', file: 'values in the file', mixed: 'reflectance and values in the file' }[indexHow(V, roles, R).how]; }
    const out = {
      key: valuesKey(R, roles), views: idx,
      summary: L.map((l) => l.t.replace(/^Indices: /, '') + (l.d && l.how === 'reflectance' ? ' (' + l.d.replace(/\.( A fallback.*)?$/, '').replace(/^S/, 's') + (l.fallback ? ', a fallback' : '') + ')' : '')).join('; '),
      formula: '(a - b) / (a + b), with a and b = stored value x scale + offset where a band has them',
      bands: roles.map((r, b) => (r === 'Ignore' ? null : { band: b + 1, name: (R.names && String(R.names[b] || '').trim()) || '', role: r, scale: sc[b] ? sc[b].scale : null, offset: sc[b] ? sc[b].offset : null, source: sc[b] ? sc[b].source : 'none: the value in the file' })).filter(Boolean),
      nodata: R.nodata == null ? null : R.nodata !== R.nodata ? 'NaN' : R.nodata, nodata_rule: NODATA_RULE, negative_reflectance: NEGATIVE_RULE
    };
    /* the masks in use with their checksums (js/water.js, settle): an interpreter gets the same black pixels or a message */
    const w = R.water && R.water.of.some((i) => i >= 0) ? R.water : null, lost = waterLost(R);
    if (R.waterBad) out.water = { rule: WATER_RULE, masks: R.waterWant };   // the project's stay, also in a file saved meanwhile
    else if (w) {
      const use = w.masks.filter((m, i) => w.of.includes(i)), veg = (views || []).map((k) => VIEWS.find((v) => v.k === k)).filter((V) => V && V.veg && masksOf(V, roles, R).length).map((V) => V.name);
      out.water = { rule: WATER_RULE, masks: use };
      if (veg.length) out.summary += '; water has no value in ' + veg.join(', ') + ', by the provider\'s mask (' + Array.from(new Set(use.map(PV.water.ruleText))).join(', ') + ')';
    } else if (lost) {
      out.water = { rule: WATER_RULE, masks: [], note: 'the mask ' + lost.note };
      if (Object.keys(idx).some((k) => VIEWS.find((v) => v.k === k).veg)) out.summary += '; the provider\'s water mask could not be read';
    }
    if (typed && Array.isArray(R.pvTyped)) out.typed = { scale: +typed.scale, offset: +typed.offset };
    return out;
  }
  /* the index stretches of a project file: a file whose index views come from reflectance keeps them under "index" and
     leaves "view" empty, so a copy of the app from before 0.5.0, which would draw the index of the stored values with them,
     fails to draw instead of showing wrong colours. In memory the stretch always has them under "view" */
  const stretchOut = (st, key) => (st && key ? Object.assign({}, st, { view: {}, index: st.view }) : st);
  const stretchIn = (st) => { if (!st || !st.index) return st || null; const o = Object.assign({}, st, { view: st.index }); delete o.index; return o; };
  /* the name of a band of role Other: its name in the file, else its number. Elevation added to a satellite image
     (js/elevation.js) goes by its own name too, DSM or DTM, because the role DEM does not say which of the two it is */
  const bandLabel = (R, role, b) => (role === 'Other' || (role === 'DEM' && R && R.source && R.source.elevation) ? (R && R.names && String(R.names[b] || '').trim()) || 'Band ' + (b + 1) : role);

  /* the name of a view on the page: the elevation view says what its band holds, DSM for the elevation added to a satellite image, as the values at the point do */
  const viewName = (v, R, roles) => (v.k === 'dem' && bandOf(roles, 'DEM') >= 0 ? v.name.replace('DEM', bandLabel(R, 'DEM', bandOf(roles, 'DEM'))) : v.name);

  PV.views = { viewName, ROLES, VIEWS, MAX, DEFAULT_N, suggestRole, available, defaults, stretch, render, valueText, rangeText, bandOf, bandScales, shownValue, bandLabel, byKey: (k) => VIEWS.find((v) => v.k === k),
    SRC, NO_VALUE, NEGATIVE_RULE, WATER_RULE, masksOf, waterLost, blackText, blackHelp, indexAt, indexHow, indexLines, howText, valuesKey, useTyped, typable, packed, record, stretchOut, stretchIn };
})();
