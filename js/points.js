/* Point Verification: points from CSV, GeoJSON, Shapefile (.zip) and GeoPackage. AGPL-3.0-or-later
   parse(file) returns {format, fields, rows:[{attrs, xy}], crs, layers?, csv?}. Coordinates stay in the file's own
   system here; reprojection to the raster happens later, after the user has seen and confirmed both systems. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  const lc = (s) => String(s).toLowerCase().trim();
  const ID_NAMES = ['point_id', 'pointid', 'pid', 'id', 'fid', 'objectid', 'name'];
  const X_NAMES = ['x', 'easting', 'east', 'x_coord', 'xcoord', 'point_x'];
  const Y_NAMES = ['y', 'northing', 'north', 'y_coord', 'ycoord', 'point_y'];
  const LON_NAMES = ['lon', 'long', 'lng', 'longitude', 'lon_dd'];
  const LAT_NAMES = ['lat', 'latitude', 'lat_dd'];
  const pick = (fields, names) => { for (const n of names) { const f = fields.find((x) => lc(x) === n); if (f) return f; } return ''; };

  function guessId(fields) { return pick(fields, ID_NAMES); }

  async function parseCsv(file, buf) {
    const text = new TextDecoder('utf-8').decode(buf).replace(/^﻿/, '');
    const res = Papa.parse(text, { header: true, skipEmptyLines: 'greedy', dynamicTyping: false });
    if (!res.meta.fields || !res.meta.fields.length) throw new Error('The CSV has no header row.');
    const fields = res.meta.fields.filter((f) => f !== '');
    const lon = pick(fields, LON_NAMES), lat = pick(fields, LAT_NAMES), x = pick(fields, X_NAMES), y = pick(fields, Y_NAMES);
    const csv = lon && lat ? { mode: 'lonlat', xField: lon, yField: lat } : { mode: 'xy', xField: x, yField: y };
    return { format: 'CSV', fields, rows: res.data.map((r) => ({ attrs: r, xy: null })), crs: csv.mode === 'xy' ? csvCrsColumn(fields, res.data) : null, csv,
      crsText: csvCrsText(fields, res.data), parseErrors: res.errors.length };
  }
  /* what the crs column says, for the message when the app cannot use it: the value when every row holds the same
     one (for example "custom", written by "Design a sample" for a map without an EPSG code), "" otherwise */
  function csvCrsText(fields, data) {
    const f = fields.find((x) => lc(x) === 'crs'); if (!f) return '';
    const vals = new Set(data.map((r) => String(r[f] == null ? '' : r[f]).trim()));
    return vals.size === 1 ? vals.values().next().value : '';
  }
  /* a CSV can state its coordinate system in a column named crs (the points files of "Design a sample" do).
     It counts only when every row holds the same value and that value is a system the app can read. */
  function csvCrsColumn(fields, data) {
    const f = fields.find((x) => lc(x) === 'crs'); if (!f) return null;
    const vals = new Set(data.map((r) => String(r[f] == null ? '' : r[f]).trim()));
    if (vals.size !== 1) return null;
    const v = vals.values().next().value, src = 'from the crs column of the file';
    if (!v) return null;
    const m = /^(?:EPSG:{1,2})?(\d{4,6})$/i.exec(v);
    if (m) return PV.crs.fromEpsg(m[1], src) || { code: m[1], def: null, name: 'EPSG:' + m[1], source: src, missingDef: true };
    if (!/[=\[]/.test(v)) return null;                                  // not WKT and not PROJ text
    try { return PV.crs.fromText(v, src); } catch (e) { return null; }
  }
  /* spare points of a sample: the rows whose "backup" field says 1 (the points files of "Design a sample") */
  function spareField(fields) { return fields.find((x) => lc(x) === 'backup') || ''; }
  const isSpare = (v) => /^(1|true|yes)$/i.test(String(v == null ? '' : v).trim());
  /* the field that ties spare points to the points they may replace: "group" (an opaque code per stratum, in every
     points file of "Design a sample" from 0.2.1), or stratum_code (the full points file of 0.2.0). '' when there is none */
  function groupField(fields) { return fields.find((x) => lc(x) === 'group') || fields.find((x) => lc(x) === 'stratum_code') || ''; }
  /* the draw order of the spare points within their group */
  function orderField(fields) { return fields.find((x) => lc(x) === 'order') || ''; }

  function geojsonCrs(gj) {
    const n = gj && gj.crs && gj.crs.properties && gj.crs.properties.name;
    if (!n) return PV.crs.fromEpsg(4326, 'GeoJSON standard (RFC 7946)');
    const m = /EPSG:{1,2}(\d+)/i.exec(n);
    if (m && m[1] !== '4326') return PV.crs.fromEpsg(m[1], 'from the file (crs member)') || { code: m[1], def: null, name: 'EPSG:' + m[1], source: 'from the file (crs member)', missingDef: true };
    return PV.crs.fromEpsg(4326, n.includes('CRS84') ? 'from the file (CRS84)' : 'GeoJSON standard (RFC 7946)');
  }
  function pointOf(g) {
    if (!g) return null;
    if (g.type === 'Point') return g.coordinates;
    if (g.type === 'MultiPoint' && g.coordinates.length) return g.coordinates[0];
    return null;
  }
  function fromFeatures(features) {
    const fields = new Set(); let skipped = 0;
    const rows = [];
    for (const f of features) {
      const p = pointOf(f.geometry);
      if (!p) { skipped++; continue; }
      const attrs = Object.assign({}, f.properties || {});
      if (f.id != null && attrs.id == null) attrs.id = f.id;
      Object.keys(attrs).forEach((k) => fields.add(k));
      rows.push({ attrs, xy: [+p[0], +p[1]] });
    }
    return { fields: Array.from(fields), rows, skipped };
  }

  async function parseGeojson(file, buf) {
    const gj = JSON.parse(new TextDecoder('utf-8').decode(buf));
    const feats = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : [];
    const r = fromFeatures(feats);
    if (!r.rows.length) throw new Error('No point features in this GeoJSON.');
    return Object.assign({ format: 'GeoJSON', crs: geojsonCrs(gj) }, r);
  }

  /* zip central directory keeps file names uncompressed: enough to see whether a .prj is inside */
  function zipHasPrj(buf) {
    const s = new TextDecoder('latin1').decode(new Uint8Array(buf));
    return /\.prj/i.test(s);
  }
  async function parseShpZip(file, buf) {
    let gj = await shp(buf);
    if (Array.isArray(gj)) gj = gj.find((g) => g.features.some((f) => pointOf(f.geometry))) || gj[0];
    const r = fromFeatures(gj.features || []);
    if (!r.rows.length) throw new Error('No point features in this Shapefile.');
    const crs = zipHasPrj(buf) ? PV.crs.fromEpsg(4326, '.prj (the Shapefile reader converted the points to WGS 84)') : null;
    return Object.assign({ format: 'Shapefile (.zip)', crs }, r);
  }

  /* GeoPackage geometry blob: "GP" header, optional envelope, then WKB */
  function gpkgPoint(blob) {
    if (!blob || blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) return null;
    const flags = blob[3], env = (flags >> 1) & 7, empty = (flags >> 4) & 1;
    if (empty) return null;
    const envLen = [0, 32, 48, 48, 64][env] || 0;
    const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    let o = 8 + envLen;
    const readPt = (off) => {
      const le = dv.getUint8(off) === 1, type = dv.getUint32(off + 1, le) & 0xffff;
      const base = type % 1000;
      if (base === 1) return [dv.getFloat64(off + 5, le), dv.getFloat64(off + 13, le)];
      if (base === 4) { const n = dv.getUint32(off + 5, le); return n ? readPt(off + 9) : null; }
      return null;
    };
    return readPt(o);
  }
  let sqlPromise = null;
  function loadSql() {
    if (sqlPromise) return sqlPromise;
    sqlPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/sql-wasm-inline-1.17.0.js';
      s.onload = () => initSqlJs().then(resolve, reject);
      s.onerror = () => reject(new Error('Could not load the GeoPackage reader (vendor/sql-wasm-inline-1.17.0.js).'));
      document.head.appendChild(s);
    });
    return sqlPromise;
  }
  const q = (db, sql, params) => { const st = db.prepare(sql); if (params) st.bind(params); const out = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out; };
  async function parseGpkg(file, buf, layer) {
    const SQL = await loadSql();
    const db = new SQL.Database(new Uint8Array(buf));
    try {
      const layers = q(db, "SELECT c.table_name AS t, g.column_name AS g, g.srs_id AS s, g.geometry_type_name AS gt FROM gpkg_contents c JOIN gpkg_geometry_columns g ON g.table_name=c.table_name WHERE c.data_type='features'");
      if (!layers.length) throw new Error('No feature layers in this GeoPackage.');
      const L = layers.find((l) => l.t === layer) || layers.find((l) => /POINT/i.test(l.gt)) || layers[0];
      const srs = q(db, 'SELECT organization AS o, organization_coordsys_id AS c, definition AS d FROM gpkg_spatial_ref_sys WHERE srs_id=?', [L.s])[0];
      let crs = null;
      if (srs && L.s > 0) {
        if (lc(srs.o) === 'epsg') crs = PV.crs.fromEpsg(srs.c, 'from the GeoPackage');
        if (!crs && srs.d && srs.d !== 'undefined') { try { crs = PV.crs.fromText(srs.d, 'from the GeoPackage', lc(srs.o) === 'epsg' ? String(srs.c) : null); } catch (e) { crs = null; } }
      }
      const raw = q(db, 'SELECT * FROM "' + String(L.t).replace(/"/g, '""') + '"');
      const fields = raw.length ? Object.keys(raw[0]).filter((k) => k !== L.g) : [];
      let skipped = 0;
      const rows = [];
      for (const r of raw) {
        const p = gpkgPoint(r[L.g]);
        if (!p) { skipped++; continue; }
        const attrs = {}; fields.forEach((k) => { attrs[k] = r[k]; });
        rows.push({ attrs, xy: p });
      }
      if (!rows.length) throw new Error('Layer "' + L.t + '" has no point geometries. Choose a point layer.');
      return { format: 'GeoPackage', layer: L.t, layers: layers.map((l) => l.t + (/POINT/i.test(l.gt) ? '' : ' (' + String(l.gt).toLowerCase() + ')')), layerNames: layers.map((l) => l.t), fields, rows, skipped, crs };
    } finally { db.close(); }
  }

  async function parse(file, opts) {
    const buf = await file.arrayBuffer();
    const name = lc(file.name);
    let P;
    if (name.endsWith('.csv') || name.endsWith('.txt') || name.endsWith('.tsv')) P = await parseCsv(file, buf);
    else if (name.endsWith('.geojson') || name.endsWith('.json')) P = await parseGeojson(file, buf);
    else if (name.endsWith('.zip')) P = await parseShpZip(file, buf);
    else if (name.endsWith('.gpkg')) P = await parseGpkg(file, buf, opts && opts.layer);
    else throw new Error('Unknown points format. Use CSV, GeoJSON, a zipped Shapefile or a GeoPackage.');
    P.name = file.name; P.file = file;
    P.sha256 = await PV.sha256(buf);
    P.idField = guessId(P.fields);
    return P;
  }

  /* rows -> [{id, x, y, attrs}] in the file's own coordinates; for CSV uses the chosen columns */
  function build(P) {
    const out = [], bad = [];
    const seen = new Map();
    P.rows.forEach((r, i) => {
      let xy = r.xy;
      if (P.format === 'CSV') {
        const xs = r.attrs[P.csv.xField], ys = r.attrs[P.csv.yField];
        const x = parseFloat(String(xs).replace(',', '.')), y = parseFloat(String(ys).replace(',', '.'));
        xy = Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
      }
      const id = P.idField ? String(r.attrs[P.idField]) : 'P' + String(i + 1).padStart(4, '0');
      if (!xy) { bad.push(id); return; }
      seen.set(id, (seen.get(id) || 0) + 1);
      out.push({ id, x: xy[0], y: xy[1], attrs: r.attrs, row: i });
    });
    const dupIds = Array.from(seen).filter(([, n]) => n > 1).map(([k]) => k);
    const key = (p) => p.x + ',' + p.y, xyc = new Map();
    out.forEach((p) => xyc.set(key(p), (xyc.get(key(p)) || 0) + 1));
    const dupXY = out.filter((p) => xyc.get(key(p)) > 1).map((p) => p.id);
    return { pts: out, bad, dupIds, dupXY };
  }

  PV.points = { parse, build, spareField, isSpare, groupField, orderField, X_NAMES, LON_NAMES };
})();
