/* Point Verification: the Esri World Imagery around a point, as a reference next to the project image. AGPL-3.0-or-later
   A satellite image of 10 to 30 m shows a building as one or two pixels. When it is on (step 5, js/columns.js), the labelling
   screen gets one more column: the World Imagery of the same ground as the image chips beside it, at every zoom level.
     tiles    <service>/tile/{z}/{y}/{x} (Web Mercator, 256 px, readable from any page). The zoom is the one whose pixels are
              about as fine as the screen, and never deeper than the imagery Esri has there. The tiles are turned and scaled
              onto the grid of the image with the affine map of its corners, so north and scale are those of the chips.
     date     the layer "Citations" (4) of the same service, asked for the place of the point: SRC_DATE, resolution and
              source of each imagery that lies there, with the zoom levels it is shown at (MinMapLevel, MaxMapLevel).
              Imagery below level 12 (15 m) has no date.
   Closer than its last tiles the imagery is enlarged, and draw() says so (enlarged: how many times).
   Nothing here can hold the labelling up: without a connection the column says so and the label is saved without it.
   The coordinates of a point go to Esri with these requests, as with the background map of step 4.
   The AI interpreter never gets this column (see "Views of the labelling screen" in the design notes). */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const SVC = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer';
  const NAME = 'Esri World Imagery', POWERED = 'Powered by Esri';
  const MIN_PX = 2, SAFE_ZOOM = 17, TOP_ZOOM = 23, TILE_MS = 20000, META_MS = 15000, KEEP = 60;
  const D2R = Math.PI / 180, EARTH = 40075016.686;

  /* the column helps where the pixels of the image are coarse: 2 m or more */
  const usable = (R, crs) => !!(R && crs && crs.def && !crs.missingDef && !R.rotated && R.px * (crs.units === 'degree' ? 111320 : 1) >= MIN_PX);

  /* ---------------- the date of the imagery at a place ---------------- */
  const isoOf = (v) => { const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(v == null ? '' : v)); return m && m[2] > '00' && m[2] < '13' ? m[1] + '-' + m[2] + '-' + m[3] : ''; };
  const numOf = (v) => (v == null || v === '' || v === 'Null' || !Number.isFinite(+v) ? null : +v);
  /* the attributes of one imagery, by field name (query) or by alias (identify) */
  function parseOne(a) {
    const g = (...k) => { for (const x of k) if (a[x] != null && a[x] !== 'Null') return a[x]; return null; };
    const lo = numOf(g('MinMapLevel', 'FROM_CACHE_LEVEL')), hi = numOf(g('MaxMapLevel', 'TO_CACHE_LEVEL'));
    return { date: isoOf(g('SRC_DATE', 'DATE (YYYYMMDD)')), res: numOf(g('SRC_RES', 'RESOLUTION (M)')), source: String(g('NICE_DESC', 'SOURCE') || ''), name: String(g('NICE_NAME', 'SOURCE_INFO') || ''),
      min: lo == null ? 0 : lo, max: hi == null ? 23 : hi, order: numOf(g('DrawOrder', 'DRAW_ORDER')) || 0, release: String(g('ReleaseName') || '') };
  }
  const metas = new Map();
  async function getJson(url) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), META_MS);
    try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); const j = await r.json(); if (j.error) throw new Error(j.error.message || 'error'); return j; } finally { clearTimeout(t); }
  }
  /* [{date, res, source, min, max, ...}] of the imagery at a place; [] when Esri says nothing about it, null when it cannot be asked */
  function meta(lon, lat) {
    const at = lon.toFixed(5) + ',' + lat.toFixed(5);
    if (metas.has(at)) return metas.get(at);
    const p = (async () => {
      const q = 'geometry=' + encodeURIComponent(at) + '&geometryType=esriGeometryPoint&f=json&returnGeometry=false';
      try {
        const j = await getJson(SVC + '/4/query?' + q + '&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=SRC_DATE,SRC_RES,NICE_NAME,NICE_DESC,MinMapLevel,MaxMapLevel,DrawOrder,ReleaseName');
        if (Array.isArray(j.features) && j.features.length) return j.features.map((f) => parseOne(f.attributes || {}));
      } catch (e) { if (navigator.onLine === false) return null; }
      /* the numbers of the layers are Esri's to change: then the whole service is asked, and the layer is found by its name */
      try {
        const d = 0.001, j = await getJson(SVC + '/identify?' + q + '&sr=4326&layers=all&tolerance=0&imageDisplay=400,400,96&mapExtent=' + [lon - d, lat - d, lon + d, lat + d].map((v) => v.toFixed(5)).join(','));
        return (j.results || []).filter((r) => r.layerName === 'Citations').map((r) => parseOne(r.attributes || {}));
      } catch (e) { return null; }
    })();
    metas.set(at, p); if (metas.size > 400) metas.delete(metas.keys().next().value);
    p.then((v) => { if (v === null) metas.delete(at); });
    return p;
  }
  /* the imagery that is drawn at a zoom: the topmost of those shown there, else the deepest one above it (enlarged) */
  function atZoom(list, z) {
    const l = (list || []).filter((m) => m.min <= z && z <= m.max).sort((a, b) => b.order - a.order)[0];
    return l || (list || []).filter((m) => m.max < z).sort((a, b) => b.max - a.max)[0] || null;
  }

  /* ---------------- tiles ---------------- */
  const tiles = new Map();
  function tile(z, x, y) {
    const n = 1 << z, k = z + '/' + y + '/' + (((x % n) + n) % n);
    if (y < 0 || y >= n) return Promise.resolve(null);
    if (tiles.has(k)) { const v = tiles.get(k); tiles.delete(k); tiles.set(k, v); return v; }
    const p = new Promise((res) => {
      const im = new Image(), t = setTimeout(() => { im.onload = im.onerror = null; im.src = ''; res(null); }, TILE_MS);
      im.crossOrigin = 'anonymous';
      im.onload = () => { clearTimeout(t); res(im); };
      im.onerror = () => { clearTimeout(t); res(null); };
      im.src = SVC + '/tile/' + k;
    });
    tiles.set(k, p); if (tiles.size > KEEP * 6) tiles.delete(tiles.keys().next().value);
    p.then((im) => { if (!im) tiles.delete(k); });          // asked for again next time
    return p;
  }
  /* longitude and latitude to 0..1 of the Web Mercator square */
  const merc = ([lon, lat]) => { const s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * D2R); return [lon / 360 + 0.5, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; };

  /* where the chip of a zoom level lies: its corners in longitude and latitude. The chip shows chipPx / mag pixels of the
     image; the window of js/raster.js starts on a whole pixel, and the crosshair is where the point falls in it */
  function placeOf(o) {
    const { R, tr, q, chip } = o, n = chip.extent / R.px, fx = chip.cx / chip.n, fy = chip.cy / chip.n;
    const X = (c) => R.origin[0] + c * R.res[0], Y = (r) => R.origin[1] + r * R.res[1], c0 = q.col - fx * n, r0 = q.row - fy * n;
    return { nw: tr(X(c0), Y(r0)), ne: tr(X(c0 + n), Y(r0)), sw: tr(X(c0), Y(r0 + n)), at: tr(X(q.col), Y(q.row)) };
  }
  /* draw the imagery of a chip on a canvas of side x side pixels. o: {R, tr: raster system to longitude and latitude, q: the
     point, chip: the chip of js/raster.js, canvas, side}. Gives {ok, z, date, res, source, release, enlarged, last}; ok false:
     no tile came; last: z is the deepest level Esri has there (it says so, or sent its grey tile), not a stop of this page */
  async function draw(o) {
    /* a place without imagery at this depth gets a grey tile with a text from Esri: the next zoom up is drawn instead */
    const grey = PV.mapview && PV.mapview.isPlaceholder;
    const P = placeOf(o), side = o.side || 320;
    if (!P.nw.concat(P.ne, P.sw).every(Number.isFinite)) return { ok: false };
    const list = await meta(P.at[0], P.at[1]);
    const a = merc(P.nw), b = merc(P.ne), c = merc(P.sw), across = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const deepest = list && list.length ? Math.max.apply(null, list.map((m) => m.max)) : SAFE_ZOOM;
    const want0 = Math.ceil(Math.log2(side / (256 * across)) - 0.35), z = Math.max(0, Math.min(deepest, TOP_ZOOM, o.maxZoom != null ? o.maxZoom : TOP_ZOOM, want0));
    const S = 256 * (1 << z), p = (m) => [m[0] * S, m[1] * S], A = p(a), u = [p(b)[0] - A[0], p(b)[1] - A[1]], v = [p(c)[0] - A[0], p(c)[1] - A[1]], det = u[0] * v[1] - u[1] * v[0];
    if (!(Math.abs(det) > 0)) return { ok: false };
    const xs = [A[0], A[0] + u[0], A[0] + v[0], A[0] + u[0] + v[0]], ys = [A[1], A[1] + u[1], A[1] + v[1], A[1] + u[1] + v[1]];
    const x0 = Math.floor(Math.min.apply(null, xs) / 256), x1 = Math.floor(Math.max.apply(null, xs) / 256), y0 = Math.floor(Math.min.apply(null, ys) / 256), y1 = Math.floor(Math.max.apply(null, ys) / 256);
    const want = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) want.push(tile(z, x, y).then((im) => ({ x, y, im })));
    const got = (await Promise.all(want)).filter((t) => t.im);
    if (o.live && !o.live()) return { ok: false, stale: true };
    if (!got.length) return { ok: false };
    if (grey && z > 1 && got.some((t) => grey(t.im))) return draw(Object.assign({}, o, { maxZoom: z - 1 }));
    const cv = o.canvas; cv.width = cv.height = side;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#2b2f36'; ctx.fillRect(0, 0, side, side);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.setTransform((side * v[1]) / det, (-side * u[1]) / det, (-side * v[0]) / det, (side * u[0]) / det, 0, 0);
    for (const t of got) ctx.drawImage(t.im, t.x * 256 - A[0], t.y * 256 - A[1], 256.4, 256.4);   // a little over the edge, so no line shows between two tiles
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const m = atZoom(list, z) || {};
    return { ok: true, z, whole: got.length === want.length, date: m.date || '', res: m.res != null ? m.res : null, source: m.source || '', release: m.release || '', known: !!list, last: !!(list && list.length) || o.maxZoom != null, enlarged: want0 > z ? +(side / (S * across)).toFixed(1) : 0 };
  }
  const day = (iso) => { const d = new Date(iso + 'T00:00:00Z'); return iso && !isNaN(d) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''; };
  /* the date of the project image: of the scene, or of the satellite bands added to it; '' for a file of the user */
  const imageDate = (R) => { const s = R && (R.source || (R.composite && R.composite.satellite)); return s && s.datetime ? String(s.datetime).slice(0, 10) : ''; };

  PV.refImagery = { NAME, POWERED, SVC, usable, meta, atZoom, draw, day, imageDate, placeOf, _parse: parseOne, _tiles: tiles, _metas: metas, EARTH };
})();
