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

  const nd = (a, b) => (a - b) / (a + b);
  const VIEWS = [
    { k: 'rgb', name: 'True colour (RGB)', req: ['Red', 'Green', 'Blue'], rgb: ['Red', 'Green', 'Blue'] },
    { k: 'cir', name: 'False colour (NIR, Red, Green)', req: ['NIR', 'Red', 'Green'], rgb: ['NIR', 'Red', 'Green'] },
    { k: 'swir', name: 'Short-wave false colour (SWIR2, NIR, Red)', req: ['SWIR2', 'NIR', 'Red'], rgb: ['SWIR2', 'NIR', 'Red'] },
    { k: 'thermal', name: 'Thermal', req: ['Thermal'], band: 'Thermal', ramp: R_.magma },
    { k: 'ndsm', name: 'Height above ground (nDSM)', req: ['nDSM'], band: 'nDSM', ramp: R_.viridis, unit: 'm' },
    { k: 'dem', name: 'Elevation (DEM)', req: ['DEM'], band: 'DEM', ramp: R_.terrain, unit: 'm' },
    { k: 'ndvi', name: 'NDVI', req: ['NIR', 'Red'], fn: (v) => nd(v.NIR, v.Red), ramp: R_.brbg },
    { k: 'ndre', name: 'NDRE', req: ['NIR', 'RedEdge'], fn: (v) => nd(v.NIR, v.RedEdge), ramp: R_.brbg },
    { k: 'gndvi', name: 'GNDVI', req: ['NIR', 'Green'], fn: (v) => nd(v.NIR, v.Green), ramp: R_.brbg },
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

  /* global stretch from the image-wide sample: percentiles per band and per index view */
  function stretch(samples, roles, lo, hi, isND) {
    const band = samples.map((a) => {
      const v = a.filter((x) => !isND(x));
      const [p, q] = PV.percentiles(v, [lo, hi]);
      return [p, q === p ? p + 1e-6 : q];
    });
    const view = {};
    for (const V of VIEWS) {
      if (!V.fn || !V.req.every((r) => bandOf(roles, r) >= 0)) continue;
      const idx = V.req.map((r) => bandOf(roles, r)), vals = [], o = {};
      const n = samples[0].length;
      for (let i = 0; i < n; i++) {
        let bad = false;
        for (let j = 0; j < idx.length; j++) { const x = samples[idx[j]][i]; if (isND(x)) { bad = true; break; } o[V.req[j]] = x; }
        if (bad) continue;
        const r = V.fn(o);
        if (r >= -1 && r <= 1) vals.push(r);   // outside [-1, 1] only with negative or near-zero reflectance (e.g. dark water): not a valid index value
      }
      let [p, q] = PV.percentiles(vals, [lo, hi]);
      p = Math.max(-1, p); q = Math.min(1, q);
      view[V.k] = [p, q === p ? p + 1e-6 : q];
    }
    return { band, view, lo, hi };
  }

  /* draw one chip; ctx canvas is n x n; NoData pixels are drawn as a grey checker */
  function render(canvas, chip, V, roles, S, isND) {
    const n = chip.n, d = chip.data;
    canvas.width = canvas.height = n;
    const ctx = canvas.getContext('2d'), img = ctx.createImageData(n, n), px = img.data;
    const g = (v, b) => { const s = S.band[b]; let t = (v - s[0]) / (s[1] - s[0]); t = t < 0 ? 0 : t > 1 ? 1 : t; return 255 * t; };
    const rgbIdx = V.rgb ? V.rgb.map((r) => bandOf(roles, r)) : null;
    const bIdx = V.band ? bandOf(roles, V.band) : -1;
    const req = V.fn ? V.req.map((r) => bandOf(roles, r)) : null;
    const vs = V.fn ? S.view[V.k] : bIdx >= 0 ? S.band[bIdx] : null;
    const o = {};
    for (let i = 0, N = n * n; i < N; i++) {
      let r = 0, gg = 0, b = 0, bad = false;
      if (rgbIdx) {
        const a = d[rgbIdx[0]][i], c = d[rgbIdx[1]][i], e = d[rgbIdx[2]][i];
        if (isND(a) || isND(c) || isND(e)) bad = true; else { r = g(a, rgbIdx[0]); gg = g(c, rgbIdx[1]); b = g(e, rgbIdx[2]); }
      } else {
        let val;
        if (req) {
          for (let j = 0; j < req.length; j++) { const x = d[req[j]][i]; if (isND(x)) { bad = true; break; } o[V.req[j]] = x; }
          if (!bad) val = V.fn(o);
        } else { val = d[bIdx][i]; if (isND(val)) bad = true; }
        if (!bad && !Number.isFinite(val)) bad = true;
        if (!bad) { const c = PV.rampAt(V.ramp, (val - vs[0]) / (vs[1] - vs[0])); r = c[0]; gg = c[1]; b = c[2]; }
      }
      if (bad) { const k = ((i % n) + Math.floor(i / n)) & 1 ? 150 : 120; r = gg = b = k; }
      const q = i * 4; px[q] = r; px[q + 1] = gg; px[q + 2] = b; px[q + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  /* value of a view at the point, for the label next to each row. R: a single band is read with its scale and offset, as in
     the line "At the point"; an index is computed from the stored values, as it is drawn (offsetOf says where that matters) */
  function valueText(V, vals, roles, isND, R) {
    if (V.rgb) return '';
    if (V.fn) {
      const o = {};
      for (const r of V.req) { const x = vals[bandOf(roles, r)]; if (isND(x)) return 'NoData'; o[r] = x; }
      return PV.fmt(V.fn(o));
    }
    const b = bandOf(roles, V.band), x = vals[b];
    return isND(x) ? 'NoData' : PV.fmt(shownValue(R, b, x), V.unit || '');
  }
  function rangeText(V, roles, S, R) {                      // without R (the AI requests): the stored values
    if (V.rgb) return '';
    const b = V.fn ? -1 : bandOf(roles, V.band);
    let s = V.fn ? S.view[V.k] : S.band[b];
    if (s && R && b >= 0) s = s.map((x) => shownValue(R, b, x));
    return s ? PV.fmt(s[0]) + ' to ' + PV.fmt(s[1]) + (V.unit ? ' ' + V.unit : '') : '';
  }

  /* the scale and offset of each band, where the image states them (#38): a satellite image of Find imagery (its source
     record) or a GeoTIFF with SCALE and OFFSET in its GDAL metadata (as GDAL and "Save a copy as GeoTIFF" write them).
     The bands of a composite are js/composite.js's. null for a band stored as it is. Read once per raster. */
  function bandScales(R) {
    if (!R) return [];
    if (R._pvScales) return R._pvScales;
    const out = [];
    for (let b = 0; b < (R.nb || 0); b++) {
      let s = null;
      const sb = !R.composite && R.source && Array.isArray(R.source.bands) ? R.source.bands[b] : null;
      if (sb && sb.scale != null) s = { scale: +sb.scale, offset: +(sb.offset || 0) };
      else if (!R.composite && !R.virtual && R.img && R.img.getGDALMetadata) {
        try {
          const md = R.img.getGDALMetadata(b) || {}, sc = parseFloat(md.SCALE), of = parseFloat(md.OFFSET);
          if (Number.isFinite(sc) || Number.isFinite(of)) s = { scale: Number.isFinite(sc) ? sc : 1, offset: Number.isFinite(of) ? of : 0 };
        } catch (e) { s = null; }
      }
      out.push(s && Number.isFinite(s.scale) && Number.isFinite(s.offset) && (s.scale !== 1 || s.offset !== 0) ? s : null);
    }
    R._pvScales = out;
    return out;
  }
  /* a value at the point as a person reads it on the labelling screen: with the band's scale and offset (reflectance, for
     example), else as stored */
  function shownValue(R, b, x) {
    if (R && R.composite && PV.composite) return PV.composite.shownValue(R, b, x);
    const s = bandScales(R)[b];
    return s && Number.isFinite(x) ? x * s.scale + s.offset : x;
  }
  /* the offset of the bands of an index view, when they are stored with one: a negative offset pulls the index of the stored
     values towards 0. null where it does not matter. In a composite only an index of satellite bands alone has one (an
     index that mixes the two sources gets a warning of its own, js/composite.js) */
  function offsetOf(V, R, roles) {
    if (!R || !V.fn) return null;
    const c = R.composite, idx = V.req.map((r) => bandOf(roles, r));
    if (c) {
      const sat = idx.map((i) => (i >= c.base.bands ? (c.satellite.bands || [])[i - c.base.bands] : null));
      const s = sat.every(Boolean) && sat.find((x) => +x.offset);
      return s ? +s.offset : null;
    }
    const sc = bandScales(R), s = idx.map((i) => sc[i]).find((x) => x && x.offset);   // a band the image does not have is no reason to stay silent (step 5 lists every view)
    return s ? s.offset : null;
  }
  /* the index at the point from the values with scale and offset (reflectance), for the tooltip next to the stored one */
  function indexShown(V, vals, roles, isND, R) {
    const o = {};
    for (const r of V.req) { const b = bandOf(roles, r), x = vals[b]; if (isND(x)) return NaN; o[r] = shownValue(R, b, x); }
    return V.fn(o);
  }
  /* the name of a band of role Other: its name in the file, else its number */
  const bandLabel = (R, role, b) => (role === 'Other' ? (R && R.names && String(R.names[b] || '').trim()) || 'Band ' + (b + 1) : role);

  PV.views = { ROLES, VIEWS, MAX, DEFAULT_N, suggestRole, available, defaults, stretch, render, valueText, rangeText, bandOf, bandScales, shownValue, offsetOf, indexShown, bandLabel, byKey: (k) => VIEWS.find((v) => v.k === k) };
})();
