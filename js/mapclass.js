/* Point Verification: the classified map (raster codes or polygons), class areas and the class under a point. AGPL-3.0-or-later
   Uses PV.raster, PV.crs and the vendor libraries; edits none of them. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  const AREA_MAX_PIXELS = 40e6;          // count class areas on the first raster level with at most this many pixels
  const capOf = (R) => Math.max(AREA_MAX_PIXELS, (R && R.exactMax) || 0);   // a ready land cover map is held in memory and counted whole (js/landcover.js)
  const AUTHALIC_RADIUS_M = 6371007.181; // sphere with the surface area of the WGS 84 ellipsoid (pixel areas in degrees up to 0.4.0)
  const WGS84_A = 6378137, WGS84_F = 1 / 298.257223563;   // pixel areas in degrees from 0.4.1: the WGS 84 ellipsoid
  const DEG_AREA_TEXT = 'each row weighted by its exact pixel area on the WGS 84 ellipsoid, because the grid is in degrees';
  const HASH_MAX_BYTES = 256 * 1024 * 1024;

  /* names and colours of ESA WorldCover (v100 and v200), from the product user manual */
  const WORLDCOVER = {
    10: ['Tree cover', '#006400'], 20: ['Shrubland', '#ffbb22'], 30: ['Grassland', '#ffff4c'], 40: ['Cropland', '#f096ff'],
    50: ['Built-up', '#fa0000'], 60: ['Bare / sparse vegetation', '#b4b4b4'], 70: ['Snow and ice', '#f0f0f0'],
    80: ['Permanent water bodies', '#0064c8'], 90: ['Herbaceous wetland', '#0096a0'], 95: ['Mangroves', '#00cf75'],
    100: ['Moss and lichen', '#fae6a0']
  };

  async function hashFile(file) {
    if (file.size > HASH_MAX_BYTES) return null;
    return PV.sha256(await file.arrayBuffer());
  }

  /* ------------------------------------------------ raster ------------------------------------------------ */
  async function openRaster(file) {
    const R = await PV.raster.open(file);
    const fd = R.img.fileDirectory, palette = {};
    if (fd.ColorMap) {
      const cm = fd.ColorMap, n = cm.length / 3;
      for (let i = 0; i < n; i++) palette[i] = 'rgb(' + (cm[i] >> 8) + ',' + (cm[n + i] >> 8) + ',' + (cm[2 * n + i] >> 8) + ')';
    }
    /* a file that carries both an EPSG code and an ESRI text for a geographic system: prefer the code, it has a name people know */
    let crs = R.crs;
    try {
      const k = R.img.getGeoKeys() || {}, g = k.GeographicTypeGeoKey;
      if (crs && !crs.code && k.GTModelTypeGeoKey === 2 && g && g !== 32767 && PV.crs.known(g)) crs = PV.crs.fromEpsg(g, 'from the file');
    } catch (e) { /* keep what PV.raster found */ }
    return { kind: 'raster', name: R.name, size: R.size, R, crs, palette, hasPalette: !!fd.ColorMap, sha256: await hashFile(file) };
  }

  /* class code under each point; pts are [{id, mx, my}] in map coordinates. Adds .code (string) and .status */
  async function sampleRaster(M, pts, onProgress) {
    const R = M.R, BATCH = 8;
    for (let k = 0; k < pts.length; k += BATCH) {
      await Promise.all(pts.slice(k, k + BATCH).map(async (p) => {
        const [c, r] = PV.raster.toPixel(R, p.mx, p.my);
        if (!(c >= 0 && r >= 0 && c < R.W && r < R.H)) { p.status = 'outside'; p.code = null; return; }
        const v = (await PV.raster.readPixel(R, c, r))[0];
        if (PV.raster.isND(R, v)) { p.status = 'nodata'; p.code = null; return; }
        p.status = 'ok'; p.code = String(v);
      }));
      onProgress && onProgress(Math.min(1, (k + BATCH) / pts.length));
    }
  }

  /* Area of the zone of the WGS 84 ellipsoid between latitudes p1 and p2 (radians), dlon radians wide:
     (b²/2)·dlon·|q(p1) - q(p2)|, q(p) = sin p/(1 - e² sin² p) + atanh(e sin p)/e. The difference of q is taken in a
     form without cancellation, so a row of 10 m pixels keeps full precision. */
  function zoneArea(p1, p2, dlon) {
    const e2 = WGS84_F * (2 - WGS84_F), e = Math.sqrt(e2), b2 = WGS84_A * WGS84_A * (1 - e2);
    const s1 = Math.sin(p1), s2 = Math.sin(p2), ds = 2 * Math.cos((p1 + p2) / 2) * Math.sin((p1 - p2) / 2);
    const dq = ds * (1 + e2 * s1 * s2) / ((1 - e2 * s1 * s1) * (1 - e2 * s2 * s2)) + Math.atanh(e * ds / (1 - e2 * s1 * s2)) / e;
    return b2 / 2 * dlon * Math.abs(dq);
  }
  /* area of one pixel row: square metres for a projected grid, the zone of the WGS 84 ellipsoid for a grid in degrees */
  function rowAreaFn(R, crs, factor) {
    const dx = Math.abs(R.res[0]) * factor, dy = Math.abs(R.res[1]) * factor;
    if (crs && crs.units === 'degree') {
      const rad = Math.PI / 180, top = R.origin[1];
      return (row) => zoneArea((top - row * dy) * rad, (top - (row + 1) * dy) * rad, dx * rad);
    }
    const a = dx * dy;
    return () => a;
  }

  /* areas by class code, by counting pixels of the full raster or of an overview */
  async function rasterAreas(M, crs, onProgress) {
    const R = M.R;
    let src = { img: R.img, factor: 1 };
    if (R.W * R.H > capOf(R)) {
      src = null;
      for (const o of PV.raster.levelsOf(R, 'mode')) if (o.img.getWidth() * o.img.getHeight() <= AREA_MAX_PIXELS) { src = o; break; }
      if (!src) return null;   // too large and no overviews: js/levels.js makes them, or the areas have to be typed
    }
    const w = src.img.getWidth(), h = src.img.getHeight(), f = src.factor;
    const rowArea = rowAreaFn(R, crs, f), area = new Map(), count = new Map();
    const STRIP = Math.max(1, Math.floor(4e6 / w));
    for (let y0 = 0; y0 < h; y0 += STRIP) {
      const y1 = Math.min(h, y0 + STRIP);
      const d = (await src.img.readRasters({ window: [0, y0, w, y1], interleave: false }))[0];
      for (let y = y0; y < y1; y++) {
        const a = rowArea(y), off = (y - y0) * w;
        let last = NaN, la = 0, lc = 0;                 // run-length: neighbouring pixels are mostly the same class
        for (let x = 0; x < w; x++) {
          const v = d[off + x];
          if (v !== last) {
            if (lc) { area.set(last, (area.get(last) || 0) + la); count.set(last, (count.get(last) || 0) + lc); }
            last = v; la = 0; lc = 0;
          }
          la += a; lc++;
        }
        if (lc) { area.set(last, (area.get(last) || 0) + la); count.set(last, (count.get(last) || 0) + lc); }
      }
      onProgress && onProgress(y1 / h);
      await new Promise((r) => setTimeout(r, 0));
    }
    const byCode = {}, pixels = {};
    for (const [v, a] of area) { if (PV.raster.isND(R, v)) continue; byCode[String(v)] = a; pixels[String(v)] = count.get(v); }
    const geo = crs && crs.units === 'degree';
    return {
      byCode, pixels, unit: 'm2', approximate: f !== 1,
      level: f === 1 ? 'full resolution' : 'overview 1/' + Math.round(f),
      how: 'Pixels counted at ' + (f === 1 ? 'full resolution' : 'overview 1/' + Math.round(f) + ' (' + w + ' × ' + h + ' px), an approximation') +
        (geo ? '; ' + DEG_AREA_TEXT : '; pixel area ' + PV.fmt(Math.abs(R.res[0] * R.res[1])) + ' m²') + '.'
    };
  }

  /* ------------------------------------------------ vector ------------------------------------------------ */
  let sqlPromise = null;
  function loadSql() {
    if (sqlPromise) return sqlPromise;
    sqlPromise = new Promise((resolve, reject) => {
      if (window.initSqlJs) { window.initSqlJs().then(resolve, reject); return; }
      const s = document.createElement('script');
      s.src = 'vendor/sql-wasm-inline-1.17.0.js';
      s.onload = () => window.initSqlJs().then(resolve, reject);
      s.onerror = () => reject(new Error('Could not load the GeoPackage reader (vendor/sql-wasm-inline-1.17.0.js).'));
      document.head.appendChild(s);
    });
    return sqlPromise;
  }
  const q = (db, sql, params) => { const st = db.prepare(sql); if (params) st.bind(params); const out = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out; };

  /* GeoPackage geometry blob -> list of polygons, each a list of rings ([x0, y0, x1, y1, ...]) */
  function gpkgPolygons(blob) {
    if (!blob || blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) return [];
    const flags = blob[3], env = (flags >> 1) & 7;
    if ((flags >> 4) & 1) return [];
    const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    let o = 8 + ([0, 32, 48, 48, 64][env] || 0);
    const out = [];
    function geom() {
      const le = dv.getUint8(o) === 1; let type = dv.getUint32(o + 1, le); o += 5;
      const ewkbZ = type & 0x80000000, ewkbM = type & 0x40000000; type &= 0x0fffffff;
      const base = type % 1000, fam = Math.floor(type / 1000);
      const stride = 2 + (fam === 1 || fam === 2 ? 1 : fam === 3 ? 2 : 0) + (ewkbZ ? 1 : 0) + (ewkbM ? 1 : 0);
      if (base === 3) {
        const nr = dv.getUint32(o, le); o += 4; const rings = [];
        for (let r = 0; r < nr; r++) {
          const np = dv.getUint32(o, le); o += 4; const ring = new Float64Array(np * 2);
          for (let i = 0; i < np; i++) { ring[2 * i] = dv.getFloat64(o, le); ring[2 * i + 1] = dv.getFloat64(o + 8, le); o += 8 * stride; }
          rings.push(ring);
        }
        if (rings.length) out.push(rings);
      } else if (base === 6 || base === 7) {
        const n = dv.getUint32(o, le); o += 4;
        for (let i = 0; i < n; i++) geom();
      } else throw new Error('not a polygon geometry (WKB type ' + type + ')');
    }
    geom();
    return out;
  }
  /* the JSON metadata that refers to a table of a GeoPackage (gpkg_metadata, mime type application/json), or null.
     A copy saved again by GDAL (QGIS "Save as", ogr2ogr) keeps only GDAL's own row (text/xml, <MDI key="...">), which
     holds the JSON as GPKG_METADATA_ITEM_n, or at least its items with the keys in capitals: these are read too. */
  function gpkgJsonMetadata(db, table) {
    try {
      if (!q(db, "SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='gpkg_metadata_reference'").length) return null;
      const rows = q(db, "SELECT m.metadata AS j, m.mime_type AS t FROM gpkg_metadata m JOIN gpkg_metadata_reference r ON r.md_file_id = m.id WHERE r.table_name = ? ORDER BY m.id", [table]);
      for (const r of rows) if (r.t === 'application/json') { const j = JSON.parse(r.j); if (j && typeof j === 'object') return j; }
      const unxml = (v) => v.replace(/&(lt|gt|quot|apos|amp);/g, (m, k) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[k]));
      for (const r of rows) {
        if (typeof r.j !== 'string' || r.j.indexOf('<MDI') < 0) continue;
        const items = {}, re = /<MDI key="([^"]+)">([\s\S]*?)<\/MDI>/g; let m;
        while ((m = re.exec(r.j))) items[unxml(m[1])] = unxml(m[2]);
        for (const k of Object.keys(items)) if (/^GPKG_METADATA_ITEM_\d+$/.test(k)) { try { const j = JSON.parse(items[k]); if (j && typeof j === 'object' && j.purpose) return j; } catch (e) { /* not JSON */ } }
        if (items.PURPOSE) { const j = {}; for (const k of Object.keys(items)) j[k.toLowerCase()] = /^(POLYGONS|TOTAL_AREA_HA)$/.test(k) && Number.isFinite(+items[k]) ? +items[k] : items[k]; return j; }
      }
    } catch (e) { /* no metadata this page can read */ }
    return null;
  }
  function geojsonPolygons(g) {
    if (!g) return [];
    const ring = (r) => { const a = new Float64Array(r.length * 2); r.forEach((p, i) => { a[2 * i] = +p[0]; a[2 * i + 1] = +p[1]; }); return a; };
    if (g.type === 'Polygon') return [g.coordinates.map(ring)];
    if (g.type === 'MultiPolygon') return g.coordinates.map((p) => p.map(ring));
    if (g.type === 'GeometryCollection') return [].concat.apply([], (g.geometries || []).map(geojsonPolygons));
    return [];
  }
  function geojsonCrs(gj) {
    const n = gj && gj.crs && gj.crs.properties && gj.crs.properties.name;
    if (!n) return PV.crs.fromEpsg(4326, 'GeoJSON standard (RFC 7946)');
    const m = /EPSG:{1,2}(\d+)/i.exec(n);
    if (m && m[1] !== '4326') return PV.crs.fromEpsg(m[1], 'from the file (crs member)') || { code: m[1], def: null, name: 'EPSG:' + m[1], source: 'from the file (crs member)', missingDef: true };
    return PV.crs.fromEpsg(4326, n.includes('CRS84') ? 'from the file (CRS84)' : 'GeoJSON standard (RFC 7946)');
  }
  function fromGeojsonFeatures(features) {
    const feats = [], fields = new Set(); let skipped = 0;
    for (const f of features) {
      const polys = geojsonPolygons(f.geometry);
      if (!polys.length) { skipped++; continue; }
      const attrs = f.properties || {};
      Object.keys(attrs).forEach((k) => fields.add(k));
      feats.push({ attrs, polys });
    }
    return { feats, fields: Array.from(fields), skipped };
  }

  async function openVector(file, opts) {
    const buf = await file.arrayBuffer(), name = file.name.toLowerCase();
    let V;
    if (name.endsWith('.geojson') || name.endsWith('.json')) {
      const gj = PV.json(new TextDecoder('utf-8').decode(buf));
      const list = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : [];
      /* aoiMeta: the file-level metadata of an area of interest saved by sample.html (js/aoidraw.js) */
      V = Object.assign({ format: 'GeoJSON', crs: geojsonCrs(gj), aoiMeta: gj.metadata && typeof gj.metadata === 'object' ? gj.metadata : null }, fromGeojsonFeatures(list));
    } else if (name.endsWith('.zip')) {
      let gj = await shp(buf);
      if (Array.isArray(gj)) gj = gj.find((g) => g.features.some((f) => geojsonPolygons(f.geometry).length)) || gj[0];
      const hasPrj = /\.prj/i.test(new TextDecoder('latin1').decode(new Uint8Array(buf)));
      V = Object.assign({ format: 'Shapefile (.zip)', crs: hasPrj ? PV.crs.fromEpsg(4326, '.prj (the Shapefile reader converted the polygons to WGS 84)') : null }, fromGeojsonFeatures(gj.features || []));
    } else if (name.endsWith('.gpkg')) {
      const SQL = await loadSql(), db = new SQL.Database(PV.sqlite(buf));
      try {
        const layers = q(db, "SELECT c.table_name AS t, g.column_name AS g, g.srs_id AS s, g.geometry_type_name AS gt FROM gpkg_contents c JOIN gpkg_geometry_columns g ON g.table_name=c.table_name WHERE c.data_type='features'");
        if (!layers.length) throw new Error('No feature layers in this GeoPackage.');
        const L = layers.find((l) => l.t === (opts && opts.layer)) || layers.find((l) => /POLYGON|GEOMETRY/i.test(l.gt)) || layers[0];
        const srs = q(db, 'SELECT organization AS o, organization_coordsys_id AS c, definition AS d FROM gpkg_spatial_ref_sys WHERE srs_id=?', [L.s])[0];
        let crs = null;
        if (srs && L.s > 0) {
          const epsg = String(srs.o).toLowerCase() === 'epsg';
          if (epsg) crs = PV.crs.fromEpsg(srs.c, 'from the GeoPackage');
          if (!crs && srs.d && srs.d !== 'undefined') { try { crs = PV.crs.fromText(srs.d, 'from the GeoPackage', epsg ? String(srs.c) : null); } catch (e) { crs = null; } }
        }
        const raw = q(db, 'SELECT * FROM "' + String(L.t).replace(/"/g, '""') + '"');
        const fields = raw.length ? Object.keys(raw[0]).filter((k) => k !== L.g) : [];
        const feats = []; let skipped = 0;
        for (const r of raw) {
          let polys = [];
          try { polys = gpkgPolygons(r[L.g]); } catch (e) { polys = []; }
          if (!polys.length) { skipped++; continue; }
          const attrs = {}; fields.forEach((k) => { attrs[k] = r[k]; });
          feats.push({ attrs, polys });
        }
        V = { format: 'GeoPackage', layer: L.t, layerNames: layers.map((l) => l.t), fields, feats, skipped, crs, aoiMeta: gpkgJsonMetadata(db, L.t) };
      } finally { db.close(); }
    } else throw new Error('Unknown map format. Use a GeoTIFF, or polygons as GeoJSON, a zipped Shapefile or a GeoPackage.');
    if (!V.feats.length) throw new Error('No polygons in this file.');
    for (const f of V.feats) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const poly of f.polys) { const r = poly[0]; for (let i = 0; i < r.length; i += 2) { if (r[i] < x0) x0 = r[i]; if (r[i] > x1) x1 = r[i]; if (r[i + 1] < y0) y0 = r[i + 1]; if (r[i + 1] > y1) y1 = r[i + 1]; } }
      f.bbox = [x0, y0, x1, y1];
    }
    const b = V.feats.reduce((a, f) => [Math.min(a[0], f.bbox[0]), Math.min(a[1], f.bbox[1]), Math.max(a[2], f.bbox[2]), Math.max(a[3], f.bbox[3])], [Infinity, Infinity, -Infinity, -Infinity]);
    const guess = V.fields.find((f) => /^(class|class_?code|class_?name|code|gridcode|label|category|lc|landcover|land_cover|value|dn)$/i.test(f)) || '';
    return Object.assign(V, { kind: 'vector', name: file.name, size: file.size, bbox: b, classField: guess, sha256: await PV.sha256(buf) });
  }

  function inRing(r, x, y) {
    let inside = false;
    for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function inPolys(polys, x, y) {
    for (const rings of polys) {
      if (!inRing(rings[0], x, y)) continue;
      let hole = false;
      for (let k = 1; k < rings.length; k++) if (inRing(rings[k], x, y)) { hole = true; break; }
      if (!hole) return true;
    }
    return false;
  }
  /* class of the polygon under each point; a point on several polygons takes the first and is counted in .overlaps */
  function sampleVector(V, pts) {
    const b = V.bbox; let overlaps = 0;
    for (const p of pts) {
      p.code = null;
      if (!(p.mx >= b[0] && p.mx <= b[2] && p.my >= b[1] && p.my <= b[3])) { p.status = 'outside'; continue; }
      let hits = 0;
      for (const f of V.feats) {
        const fb = f.bbox;
        if (p.mx < fb[0] || p.mx > fb[2] || p.my < fb[1] || p.my > fb[3]) continue;
        if (inPolys(f.polys, p.mx, p.my)) { hits++; if (hits === 1) { const v = f.attrs[V.classField]; p.code = v == null || v === '' ? null : String(v); } }
      }
      if (hits > 1) overlaps++;
      p.status = hits === 0 ? 'nopolygon' : p.code == null ? 'nodata' : 'ok';
    }
    return { overlaps };
  }
  /* share of test locations (a regular grid over the extent) that lie on more than one polygon, among those on any polygon */
  const OVERLAP_PROBE_N = 2500;
  function overlapProbe(V) {
    const b = V.bbox, k = Math.round(Math.sqrt(OVERLAP_PROBE_N)), pts = [];
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) pts.push({ mx: b[0] + (i + 0.5) * (b[2] - b[0]) / k, my: b[1] + (j + 0.5) * (b[3] - b[1]) / k });
    const r = sampleVector(V, pts), on = pts.filter((p) => p.status !== 'outside' && p.status !== 'nopolygon').length;
    return on ? r.overlaps / on : 0;
  }
  const ringArea = (r, tx) => {
    let s = 0, n = r.length / 2;
    let px, py, x0, y0;
    for (let i = 0; i < n; i++) {
      let x = r[2 * i], y = r[2 * i + 1];
      if (tx) { const t = tx(x, y); x = t[0]; y = t[1]; }
      if (i === 0) { x0 = x; y0 = y; } else s += (px - x0) * (y - y0) - (x - x0) * (py - y0);
      px = x; py = y;
    }
    return Math.abs(s) / 2;
  };
  /* polygon areas by class: planar in a projected system; from degrees, through an equal-area projection */
  function vectorAreas(V, crs) {
    let tx = null, how = 'Planar polygon areas (outer rings minus holes) in ' + (crs.code ? PV.crs.label(crs) : crs.name || 'a custom system') + '.';
    if (crs && crs.units === 'degree') {
      const lon = (V.bbox[0] + V.bbox[2]) / 2, lat = (V.bbox[1] + V.bbox[3]) / 2;
      const def = '+proj=laea +lat_0=' + lat.toFixed(6) + ' +lon_0=' + lon.toFixed(6) + ' +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs';
      const t = proj4(crs.def, def); tx = (x, y) => t.forward([x, y]);
      how = 'The polygons are in degrees (' + (crs.code ? PV.crs.label(crs) : crs.name || 'a custom system') + '), so their areas were measured after projecting them to a Lambert azimuthal equal-area projection centred on the map (' + def + ').';
    }
    const byCode = {}, features = {};
    for (const f of V.feats) {
      const v = f.attrs[V.classField]; if (v == null || v === '') continue;
      let a = 0;
      for (const rings of f.polys) { a += ringArea(rings[0], tx); for (let k = 1; k < rings.length; k++) a -= ringArea(rings[k], tx); }
      byCode[String(v)] = (byCode[String(v)] || 0) + a; features[String(v)] = (features[String(v)] || 0) + 1;
    }
    return { byCode, features, unit: 'm2', approximate: false, level: 'polygons', how };
  }

  const pixelText = (px, crs) => (crs && crs.units === 'degree' ? (+px.toPrecision(6)) + '°' : PV.fmt(px) + ' m');

  /* ------------------------------------------------ for sample.html ------------------------------------------------ */
  /* The class codes of a raster as a grid of class indexes, read on the level that rasterAreas counts on (the full
     image, or the first overview with at most maxPixels pixels). Returns null when the raster is too large and has no
     overviews. idx[row * w + col] is an index into codes, or NONE on NoData. */
  async function classGrid(M, onProgress, maxPixels) {
    const R = M.R, cap = maxPixels || capOf(R);
    let src = { img: R.img, factor: 1 };
    if (R.W * R.H > cap) {
      src = null;
      for (const o of PV.raster.levelsOf(R, 'mode')) if (o.img.getWidth() * o.img.getHeight() <= cap) { src = o; break; }
      if (!src) return null;
    }
    const w = src.img.getWidth(), h = src.img.getHeight();
    let idx = new Uint8Array(w * h), NONE = 255;
    const values = [], lookup = new Map(), count = [];
    const STRIP = Math.max(1, Math.floor(4e6 / w));
    for (let y0 = 0; y0 < h; y0 += STRIP) {
      const y1 = Math.min(h, y0 + STRIP);
      const d = (await src.img.readRasters({ window: [0, y0, w, y1], interleave: false }))[0];
      let last = NaN, li = NONE;
      for (let i = 0, n = d.length, o = y0 * w; i < n; i++) {
        const v = d[i];
        if (v !== last) {
          last = v;
          if (PV.raster.isND(R, v)) li = NONE;
          else {
            let k = lookup.get(v);
            if (k === undefined) {
              k = values.length;
              if (k >= 65535) throw new Error('This raster has more than 65,000 different values. It does not look like a map of class codes.');
              if (k >= 255 && NONE === 255) { const big = new Uint16Array(w * h); for (let j = 0; j < o + i; j++) big[j] = idx[j] === 255 ? 65535 : idx[j]; idx = big; NONE = 65535; }
              values.push(v); lookup.set(v, k); count.push(0);
            }
            li = k;
          }
        }
        idx[o + i] = li;
        if (li !== NONE) count[li]++;
      }
      onProgress && onProgress(y1 / h);
      await new Promise((r) => setTimeout(r, 0));
    }
    const f = src.factor;
    return { w, h, factor: f, fx: R.W / w, fy: R.H / h, idx, NONE, values, codes: values.map(String), count, exact: f === 1, own: !!src.own,
      level: f === 1 ? 'full resolution' : 'overview 1/' + Math.round(f) };
  }

  PV.mapclass = { pixelText, AREA_MAX_PIXELS, AUTHALIC_RADIUS_M, DEG_AREA_TEXT, zoneArea, HASH_MAX_BYTES, WORLDCOVER, hashFile, openRaster, sampleRaster, rasterAreas, openVector, sampleVector, vectorAreas, overlapProbe, OVERLAP_PROBE_N,
    /* added for sample.html */
    classGrid, rowAreaFn, inRing, inPolys, ringArea, geojsonPolygons, loadSql };
})();
