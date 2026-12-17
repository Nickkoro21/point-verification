/* Point Verification: an area of interest drawn on the map (sample.html, step 2). AGPL-3.0-or-later

   Polygons are lists of corners in longitude and latitude (EPSG:4326), rounded to 7 decimals (about 1 cm):
     {name, note, ring: [[lon, lat], ...]}     ring: open (the first corner is not repeated), counterclockwise, no holes

   The first part is pure functions with no page, so tests can run them in Node:
     ringArea(ring)                 geodesic area in square metres on the WGS 84 ellipsoid (the edges are geodesics)
     ringProblem(ring)              null, or why the ring cannot be used: 'few' | 'cross' | 'meridian' | 'range' | 'wide' | 'small'
     normalise(ring)                rounded, moved onto -180..180, counterclockwise
     overlaps(polys)                [[i, j], ...] pairs of polygons that share ground
     canonical(polys)               the canonical text "pv-aoi-1" of the geometry (see below); checksum(polys) its SHA-256
     metadata(polys, sum, when)     the file-level metadata object
     geojsonObject / toGeojson      RFC 7946 FeatureCollection with the metadata as a foreign member
     toGpkg(SQL, polys, meta)       an OGC GeoPackage (bytes), written with sql.js, metadata in gpkg_metadata
     fromVector(V)                  the polygons of a file saved here, read by PV.mapclass.openVector (null for any other file);
                                    match: true, false (changed elsewhere) or null (no checksum left in the file)
     fromRecord(rec)                the polygons a sampling record holds inline
     toFeats(polys)                 the polygons as PV.mapclass features, so the page treats them like a file
   The second part, tool(map, cb), is the drawing tool on a Leaflet map.

   Canonical geometry "pv-aoi-1": one line per polygon, the lines sorted as text and joined with "\n" after the line
   "pv-aoi-1". A polygon is its rings joined with "|", the outer ring first, then the holes sorted as text. A ring is
   "lon lat,lon lat,..." with 7 decimals, closed (the first corner repeated at the end), the outer ring counterclockwise
   and holes clockwise, starting at the corner with the smallest longitude (then the smallest latitude). The checksum is
   the SHA-256 of that text in UTF-8. It does not depend on the order of the polygons, the corner a ring starts at or
   its direction, and it leaves out names and notes. */
(function () {
  'use strict';
  const G = typeof window !== 'undefined' ? window : globalThis;
  const PV = (G.PV = G.PV || {});

  const DEC = 7, MAX_POLYS = 20, MAX_CORNERS = 500, MAX_WIDTH = 90, MIN_AREA_M2 = 1, CANON = 'pv-aoi-1', PURPOSE = 'area of interest', TABLE = 'area_of_interest';
  const WGS_A = 6378137, WGS_F = 1 / 298.257223563, E2 = WGS_F * (2 - WGS_F), E1 = Math.sqrt(E2), B2 = WGS_A * WGS_A * (1 - E2), D2R = Math.PI / 180;
  const r7 = (v) => +(+v).toFixed(DEC);
  const fix = (v) => { const s = (+v).toFixed(DEC); return /^-0\.0+$/.test(s) ? s.slice(1) : s; };   // "-0.0000000" is written as "0.0000000"

  /* ------------------------------------------------ geodesic area ------------------------------------------------
     The area of a polygon on the ellipsoid is |∮ Q(φ) dλ|, where Q(φ) = (b²/2) q(φ) is the area between the equator
     and latitude φ per radian of longitude, q(φ) = sin φ / (1 - e² sin² φ) + atanh(e sin φ) / e. Along a geodesic,
     with β the reduced latitude and σ the arc on the auxiliary sphere (sin β = cos α0 sin σ), Bessel's equation gives
     dλ = sqrt(1 - e² cos² β) sin α0 / cos² β dσ. Each edge is solved as an inverse geodesic problem (Vincenty 1975)
     and integrated by Gauss-Legendre quadrature. Q(φ0) of a latitude inside the polygon is subtracted first: its
     integral around a closed outline is zero, and the difference keeps full precision for a polygon of a few metres. */
  const GLX = [0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363];
  const GLW = [0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];
  /* q(φ1) - q(φ0) from the sines of the two latitudes, without cancellation */
  const dq = (s1, s0) => { const ds = s1 - s0; return ds * (1 + E2 * s1 * s0) / ((1 - E2 * s1 * s1) * (1 - E2 * s0 * s0)) + Math.atanh(E1 * ds / (1 - E2 * s1 * s0)) / E1; };
  function inverse(lon1, lat1, lon2, lat2) {
    const L = (lon2 - lon1) * D2R, U1 = Math.atan((1 - WGS_F) * Math.tan(lat1 * D2R)), U2 = Math.atan((1 - WGS_F) * Math.tan(lat2 * D2R));
    const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
    let lam = L, sinS = 0, sig = 0, sinA = 0, cos2A = 1, p = 0, q = 0;
    for (let it = 0; it < 200; it++) {
      const sl = Math.sin(lam), cl = Math.cos(lam);
      p = cU2 * sl; q = cU1 * sU2 - sU1 * cU2 * cl;
      sinS = Math.hypot(p, q); if (sinS === 0) return null;                 // the same place twice
      const cosS = sU1 * sU2 + cU1 * cU2 * cl;
      sig = Math.atan2(sinS, cosS); sinA = cU1 * cU2 * sl / sinS; cos2A = 1 - sinA * sinA;
      const c2 = cos2A > 0 ? cosS - 2 * sU1 * sU2 / cos2A : 0, C = WGS_F / 16 * cos2A * (4 + WGS_F * (4 - 3 * cos2A));
      const next = L + (1 - C) * WGS_F * sinA * (sig + C * sinS * (c2 + C * cosS * (-1 + 2 * c2 * c2)));
      const d = Math.abs(next - lam); lam = next;
      if (d < 1e-15) break;
    }
    return { sinA0: sinA, cosA0: Math.sqrt(Math.max(0, cos2A)), sig1: Math.atan2(sU1, q / sinS * cU1), sig12: sig };   // q / sinS = cos α1
  }
  /* the integral of (Q - Q0) dλ along the geodesic from one corner to the next */
  function edgeIntegral(a, b, s0) {
    const g = inverse(a[0], a[1], b[0], b[1]);
    if (!g || g.sinA0 === 0) return 0;                                       // a meridian: dλ is zero
    const n = Math.max(1, Math.ceil(g.sig12 / 0.02)), h = g.sig12 / n, k1 = (1 - WGS_F) * (1 - WGS_F);
    let sum = 0;
    for (let k = 0; k < n; k++) {
      const mid = g.sig1 + (k + 0.5) * h;
      for (let i = 0; i < 8; i++) {
        const sg = mid + 0.5 * h * (i < 4 ? -GLX[i] : GLX[i - 4]), sb = g.cosA0 * Math.sin(sg), cb2 = 1 - sb * sb;
        sum += GLW[i < 4 ? i : i - 4] * dq(sb / Math.sqrt(sb * sb + k1 * cb2), s0) * Math.sqrt(1 - E2 * cb2) / cb2;
      }
    }
    return 0.5 * h * sum * g.sinA0 * B2 / 2;
  }
  function ringArea(ring) {
    const n = ring.length; if (n < 3) return 0;
    let lat = 0; for (const c of ring) lat += c[1];
    const s0 = Math.sin(lat / n * D2R);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += edgeIntegral(ring[i], ring[(i + 1) % n], s0);
    return Math.abs(sum);
  }

  /* ------------------------------------------------ validity ------------------------------------------------ */
  const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const within = (a, b, c) => Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);
  /* two segments share a place (their ends included) */
  function segHit(a, b, c, d) {
    const d1 = orient(c, d, a), d2 = orient(c, d, b), d3 = orient(a, b, c), d4 = orient(a, b, d);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    return (d1 === 0 && within(c, d, a)) || (d2 === 0 && within(c, d, b)) || (d3 === 0 && within(a, b, c)) || (d4 === 0 && within(a, b, d));
  }
  /* true when the outline touches or crosses itself. closed: the edge from the last corner back to the first counts */
  function crosses(ring, closed) {
    const n = ring.length, m = closed ? n : n - 1;                          // number of edges
    for (let i = 0; i < m; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      if (a[0] === b[0] && a[1] === b[1]) return true;
      for (let j = i + 1; j < m; j++) {
        const c = ring[j], d = ring[(j + 1) % n];
        const next = j === i + 1, wrap = closed && i === 0 && j === m - 1;  // neighbours share one corner
        if (next || wrap) {
          const [p, s, t] = next ? [a, b, d] : [c, a, b];                    // p -> s -> t, s shared
          if (orient(p, s, t) === 0 && (s[0] - p[0]) * (t[0] - s[0]) + (s[1] - p[1]) * (t[1] - s[1]) < 0) return true;   // folds back on itself
          if (n === 3 && orient(p, s, t) === 0) return true;
          continue;
        }
        if (segHit(a, b, c, d)) return true;
      }
    }
    return false;
  }
  const signedPlane = (ring) => { let s = 0; for (let i = 0, n = ring.length; i < n; i++) { const a = ring[i], b = ring[(i + 1) % n]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
  /* corners rounded, repeated corners dropped, moved by whole turns onto -180..180, counterclockwise */
  function normalise(ring) {
    let r = ring.map((c) => [r7(c[0]), r7(c[1])]).filter((c, i, a) => i === 0 || c[0] !== a[i - 1][0] || c[1] !== a[i - 1][1]);
    if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
    if (r.length) {
      let lo = Infinity, hi = -Infinity; for (const c of r) { if (c[0] < lo) lo = c[0]; if (c[0] > hi) hi = c[0]; }
      const k = Math.round((lo + hi) / 720);                                // drawn on a copy of the world
      if (k) r = r.map((c) => [r7(c[0] - 360 * k), c[1]]);
    }
    if (signedPlane(r) < 0) r.reverse();
    return r;
  }
  function ringProblem(ring) {
    if (ring.length < 3) return 'few';
    if (ring.some((c) => !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || Math.abs(c[1]) > 89)) return 'range';
    if (ring.some((c) => c[0] < -180 || c[0] > 180)) return 'meridian';
    /* the edges are geodesics for the area: on a polygon wider than 90° of longitude they part far from the lines drawn on the map */
    const b = boxOf(ring); if (b[2] - b[0] > MAX_WIDTH) return 'wide';
    if (crosses(ring, true)) return 'cross';
    if (!(ringArea(ring) >= MIN_AREA_M2)) return 'small';
    return null;
  }
  const PROBLEM = {
    few: 'A polygon needs at least 3 corners.',
    cross: 'The outline would cross itself.',
    meridian: 'Draw the polygon on one side of the 180° meridian.',
    range: 'Draw the polygon between 89° south and 89° north.',
    wide: 'Draw a polygon less than 90° of longitude wide. A larger area can come as a file.',
    small: 'This polygon is smaller than 1 m². Zoom in and draw it larger.'
  };
  const inRing = (ring, x, y) => { let inside = false; for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside; } return inside; };
  function ringsOverlap(p, q) {
    for (let i = 0; i < p.length; i++) for (let j = 0; j < q.length; j++) if (segHit(p[i], p[(i + 1) % p.length], q[j], q[(j + 1) % q.length])) return true;
    return inRing(q, p[0][0], p[0][1]) || inRing(p, q[0][0], q[0][1]);
  }
  const boxOf = (ring) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const c of ring) { if (c[0] < x0) x0 = c[0]; if (c[0] > x1) x1 = c[0]; if (c[1] < y0) y0 = c[1]; if (c[1] > y1) y1 = c[1]; } return [x0, y0, x1, y1]; };
  function overlaps(polys) {
    const out = [], box = polys.map((p) => boxOf(p.ring));
    for (let i = 0; i < polys.length; i++) for (let j = i + 1; j < polys.length; j++) {
      const a = box[i], b = box[j];
      if (a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]) continue;      // apart: nothing to test
      if (ringsOverlap(polys[i].ring, polys[j].ring)) out.push([i, j]);
    }
    return out;
  }

  /* ------------------------------------------------ canonical geometry ------------------------------------------------ */
  /* one ring as canonical text; pts: [[lon, lat], ...] open or closed; outer: counterclockwise, else clockwise */
  function canonRing(pts, outer) {
    let r = pts.map((c) => [r7(c[0]), r7(c[1])]);
    if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
    if ((signedPlane(r) < 0) === !!outer) r.reverse();
    let k = 0; for (let i = 1; i < r.length; i++) if (r[i][0] < r[k][0] || (r[i][0] === r[k][0] && r[i][1] < r[k][1])) k = i;
    r = r.slice(k).concat(r.slice(0, k)); r.push(r[0]);
    return r.map((c) => fix(c[0]) + ' ' + fix(c[1])).join(',');
  }
  /* list: polygons, each a list of rings of [lon, lat] (the first ring is the outline) */
  const canonicalRings = (list) => [CANON].concat(list.map((rings) => [canonRing(rings[0], true)].concat(rings.slice(1).map((h) => canonRing(h, false)).sort()).join('|')).sort()).join('\n');
  const canonical = (polys) => canonicalRings(polys.map((p) => [p.ring]));
  async function sha256Text(text) {
    const u8 = new TextEncoder().encode(text);
    if (PV.sha256) return PV.sha256(u8);
    return require('crypto').createHash('sha256').update(u8).digest('hex');   // Node, for the tests
  }
  const checksum = (polys) => sha256Text(canonical(polys));

  /* ------------------------------------------------ the two files ------------------------------------------------ */
  const areaHa = (m2) => +(m2 / 1e4).toFixed(4);
  const areaOf = (p) => (p.area != null ? p.area : ringArea(p.ring));
  const totalArea = (polys) => polys.reduce((a, p) => a + areaOf(p), 0);
  function metadata(polys, sum, when) {
    return { purpose: PURPOSE, app: PV.APP || 'Point Verification', app_version: PV.VERSION || '', created_utc: when || new Date().toISOString(),
      crs: 'EPSG:4326', axis_order: 'longitude, latitude', polygons: polys.length, total_area_ha: areaHa(totalArea(polys)),
      area_method: 'geodesic area on the WGS 84 ellipsoid', geometry_sha256: sum, geometry_canonical: CANON };
  }
  const props = (p, i) => ({ id: i + 1, name: String(p.name || ''), note: String(p.note || ''), area_ha: areaHa(areaOf(p)) });
  const closed = (ring) => ring.concat([ring[0]]);
  /* RFC 7946: longitude then latitude in WGS 84, no crs member, outer rings counterclockwise. The coordinates are
     numbers of exactly 7 decimals, so the object and the text hold the same values. */
  function geojsonObject(polys, meta) {
    return { type: 'FeatureCollection', name: TABLE, metadata: meta,
      features: polys.map((p, i) => ({ type: 'Feature', properties: props(p, i), geometry: { type: 'Polygon', coordinates: [closed(p.ring).map((c) => [r7(c[0]), r7(c[1])])] } })) };
  }
  function toGeojson(polys, meta) {
    const f = polys.map((p, i) => '{"type":"Feature","properties":' + JSON.stringify(props(p, i)) + ',"geometry":{"type":"Polygon","coordinates":[[' + closed(p.ring).map((c) => '[' + fix(c[0]) + ',' + fix(c[1]) + ']').join(',') + ']]}}');
    return '{"type":"FeatureCollection","name":' + JSON.stringify(TABLE) + ',\n"metadata":' + JSON.stringify(meta) + ',\n"features":[\n' + f.join(',\n') + '\n]}\n';
  }

  /* GeoPackage geometry: the header "GP" (version 0, little endian, envelope of x and y), then WKB of a Polygon */
  function gpkgBlob(ring) {
    const pts = closed(ring), n = pts.length, buf = new ArrayBuffer(40 + 9 + 4 + 16 * n), dv = new DataView(buf);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of pts) { if (c[0] < x0) x0 = c[0]; if (c[0] > x1) x1 = c[0]; if (c[1] < y0) y0 = c[1]; if (c[1] > y1) y1 = c[1]; }
    dv.setUint8(0, 0x47); dv.setUint8(1, 0x50); dv.setUint8(2, 0); dv.setUint8(3, 0x03); dv.setInt32(4, 4326, true);
    [x0, x1, y0, y1].forEach((v, i) => dv.setFloat64(8 + 8 * i, v, true));
    dv.setUint8(40, 1); dv.setUint32(41, 3, true); dv.setUint32(45, 1, true); dv.setUint32(49, n, true);
    pts.forEach((c, i) => { dv.setFloat64(53 + 16 * i, c[0], true); dv.setFloat64(61 + 16 * i, c[1], true); });
    return new Uint8Array(buf);
  }
  const WKT_4326 = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AXIS["Latitude",NORTH],AXIS["Longitude",EAST],AUTHORITY["EPSG","4326"]]';
  const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /* An OGC GeoPackage (version 1.2) with one feature table. SQL: the sql.js module (PV.mapclass.loadSql()). The table
     definitions are those of the specification (Annex C, and F.8 for the metadata extension). */
  function toGpkg(SQL, polys, meta) {
    const db = new SQL.Database();
    try {
      const when = String(meta.created_utc).replace(/(\.\d+)?Z$/, (m, f) => (f ? (f + '000').slice(0, 4) : '.000') + 'Z');
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of polys) for (const c of p.ring) { if (c[0] < x0) x0 = c[0]; if (c[0] > x1) x1 = c[0]; if (c[1] < y0) y0 = c[1]; if (c[1] > y1) y1 = c[1]; }
      db.run('PRAGMA application_id = 1196444487; PRAGMA user_version = 10200;' +
        'CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER NOT NULL PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);' +
        "CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER, CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));" +
        'CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name), CONSTRAINT uk_gc_table_name UNIQUE (table_name), CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name), CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys (srs_id));' +
        'CREATE TABLE gpkg_extensions (table_name TEXT, column_name TEXT, extension_name TEXT NOT NULL, definition TEXT NOT NULL, scope TEXT NOT NULL, CONSTRAINT ge_tce UNIQUE (table_name, column_name, extension_name));' +
        "CREATE TABLE gpkg_metadata (id INTEGER CONSTRAINT m_pk PRIMARY KEY ASC NOT NULL, md_scope TEXT NOT NULL DEFAULT 'dataset', md_standard_uri TEXT NOT NULL, mime_type TEXT NOT NULL DEFAULT 'text/xml', metadata TEXT NOT NULL DEFAULT '');" +
        "CREATE TABLE gpkg_metadata_reference (reference_scope TEXT NOT NULL, table_name TEXT, column_name TEXT, row_id_value INTEGER, timestamp DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), md_file_id INTEGER NOT NULL, md_parent_id INTEGER, CONSTRAINT crmr_mfi_fk FOREIGN KEY (md_file_id) REFERENCES gpkg_metadata(id), CONSTRAINT crmr_mpi_fk FOREIGN KEY (md_parent_id) REFERENCES gpkg_metadata(id));" +
        'CREATE TABLE "' + TABLE + '" (fid INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom POLYGON, id INTEGER, name TEXT, note TEXT, area_ha DOUBLE);');
      const srs = db.prepare('INSERT INTO gpkg_spatial_ref_sys VALUES (?,?,?,?,?,?)');
      srs.run(['WGS 84 geodetic', 4326, 'EPSG', 4326, WKT_4326, 'longitude/latitude coordinates in decimal degrees on the WGS 84 spheroid']);
      srs.run(['Undefined Cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined Cartesian coordinate reference system']);
      srs.run(['Undefined geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined geographic coordinate reference system']);
      srs.free();
      db.run('INSERT INTO gpkg_contents VALUES (?,?,?,?,?,?,?,?,?,?)', [TABLE, 'features', 'Area of interest', 'Area of interest drawn with ' + meta.app + ' ' + meta.app_version, when, x0, y0, x1, y1, 4326]);
      db.run('INSERT INTO gpkg_geometry_columns VALUES (?,?,?,?,?,?)', [TABLE, 'geom', 'POLYGON', 4326, 0, 0]);
      const ins = db.prepare('INSERT INTO "' + TABLE + '" (geom, id, name, note, area_ha) VALUES (?,?,?,?,?)');
      polys.forEach((p, i) => { const a = props(p, i); ins.run([gpkgBlob(p.ring), a.id, a.name, a.note, a.area_ha]); });
      ins.free();
      const ext = 'http://www.geopackage.org/spec120/#extension_metadata';
      db.run('INSERT INTO gpkg_extensions VALUES (?,NULL,?,?,?)', ['gpkg_metadata', 'gpkg_metadata', ext, 'read-write']);
      db.run('INSERT INTO gpkg_extensions VALUES (?,NULL,?,?,?)', ['gpkg_metadata_reference', 'gpkg_metadata', ext, 'read-write']);
      /* 1: the metadata object as JSON, the one this page reads back; 2: the same items as GDAL metadata of the layer */
      const mdi = Object.keys(meta).map((k) => '<MDI key="' + xml(k.toUpperCase()) + '">' + xml(meta[k]) + '</MDI>').join('');
      db.run('INSERT INTO gpkg_metadata VALUES (1,?,?,?,?)', ['dataset', (PV.REPO || 'point-verification') + '#area-of-interest', 'application/json', JSON.stringify(meta)]);
      db.run('INSERT INTO gpkg_metadata VALUES (2,?,?,?,?)', ['dataset', 'http://gdal.org', 'text/xml', '<GDALMultiDomainMetadata><Metadata>' + mdi + '</Metadata></GDALMultiDomainMetadata>']);
      db.run('INSERT INTO gpkg_metadata_reference VALUES (?,?,NULL,NULL,?,?,NULL)', ['table', TABLE, when, 1]);
      db.run('INSERT INTO gpkg_metadata_reference VALUES (?,?,NULL,NULL,?,?,NULL)', ['table', TABLE, when, 2]);
      return db.export();
    } finally { db.close(); }
  }

  /* ------------------------------------------------ reading back ------------------------------------------------ */
  const isOurs = (m) => !!m && typeof m === 'object' && m.purpose === PURPOSE && m.app === (PV.APP || 'Point Verification');
  const flat = (r) => { const out = []; for (let i = 0; i + 1 < r.length; i += 2) out.push([r[i], r[i + 1]]); return out; };
  /* [{name, note, ring}] from features that are simple polygons; null when one of them is not */
  function polysOf(list) {
    const out = [];
    for (const f of list) {
      const ring = normalise(f.ring);
      if (ring.length > MAX_CORNERS || ringProblem(ring)) return null;
      out.push({ name: f.name == null ? '' : String(f.name), note: f.note == null ? '' : String(f.note), ring, area: ringArea(ring) });
    }
    return out.length && out.length <= MAX_POLYS ? out : null;
  }
  /* V: a file read by PV.mapclass.openVector. The polygons, when the file was saved here and still holds polygons this
     page can draw (EPSG:4326, one outline each); else null and the file stays a plain area file. A copy saved again in
     another program (ArcGIS Pro Export Features, a GeoJSON written by GDAL) may have lost the metadata: a file in
     EPSG:4326 whose features carry the fields name, note and area_ha is taken as one of these, with match null (no
     checksum to compare). */
  const FIELDS = ['name', 'note', 'area_ha'];
  async function fromVector(V) {
    const m = V && V.aoiMeta, ours = isOurs(m);
    if (!V || !V.crs || String(V.crs.code) !== '4326' || !V.feats.length) return null;
    if (!ours && !V.feats.every((f) => FIELDS.every((k) => k in f.attrs))) return null;
    if (V.feats.some((f) => f.polys.length !== 1 || f.polys[0].length !== 1)) return null;
    const list = V.feats.map((f, i) => ({ id: +f.attrs.id || i + 1, name: f.attrs.name, note: f.attrs.note, ring: flat(f.polys[0][0]) })).sort((a, b) => a.id - b.id);
    const polys = polysOf(list); if (!polys) return null;
    if (!ours || !m.geometry_sha256) return { polys, meta: ours ? m : null, match: null };
    const exact = await sha256Text(canonicalRings(V.feats.map((f) => f.polys[0].map(flat))));   // the file as it is, before any rounding here
    return { polys, meta: m, match: exact === m.geometry_sha256 };
  }
  /* the polygons a sampling record holds inline (aoi.drawn.geojson) */
  async function fromRecord(rec) {
    const d = rec && rec.aoi && rec.aoi.drawn, gj = d && d.geojson;
    if (!gj || !Array.isArray(gj.features)) return null;
    if (gj.features.some((f) => !f.geometry || f.geometry.type !== 'Polygon' || f.geometry.coordinates.length !== 1)) return null;
    const polys = polysOf(gj.features.map((f) => ({ name: (f.properties || {}).name, note: (f.properties || {}).note, ring: f.geometry.coordinates[0].map((c) => [+c[0], +c[1]]) })));
    if (!polys) return null;
    return { polys, meta: gj.metadata || null, match: (await checksum(polys)) === d.geometry_sha256 };
  }
  /* the polygons as features of PV.mapclass (closed rings as flat arrays), so the page uses them like those of a file */
  function toFeats(polys) {
    return polys.map((p, i) => {
      const c = closed(p.ring), r = new Float64Array(c.length * 2);
      c.forEach((v, k) => { r[2 * k] = v[0]; r[2 * k + 1] = v[1]; });
      return { attrs: props(p, i), polys: [[r]] };
    });
  }

  /* ------------------------------------------------ the drawing tool ------------------------------------------------
     tool(map, cb): map is a Leaflet map; cb = {change(why), state(), ask(i)} is told when the polygons changed (a polygon
     closed, a corner moved, added or removed, a polygon deleted), when only the drawing or the selection did, and when
     Delete was pressed on a selected polygon (the page asks before it deletes).
     T.polys is the page's list of polygons (setPolys), changed in place and shown while the tool is on. */
  function tool(map, cb) {
    const L = G.L;
    const T = { on: false, polys: [], sel: -1, corner: -1, drawing: false, ring: [], msg: '' };
    const shapes = L.layerGroup(), handles = L.layerGroup(), sketch = L.layerGroup();
    let rubber = null;
    const ll = (c) => [c[1], c[0]];
    /* What to do next, and why a move was refused, are written on the map itself (top right): text beside the map would
       move the map when it changes, between the two clicks of a double-click. Clicks go through it. */
    const tip = L.control({ position: 'topright' });
    tip.onAdd = () => { const d = L.DomUtil.create('div', 'ad-tip'); d.setAttribute('role', 'status'); d.setAttribute('aria-live', 'polite'); d.innerHTML = '<span id="adHint"></span><span id="adMsg" class="hidden"></span>'; return d; };
    function state() {
      const d = tip.getContainer();
      if (d) { d.firstChild.textContent = hint(); d.lastChild.textContent = T.msg; d.lastChild.className = T.msg ? '' : 'hidden'; }
      cb.state();
    }
    const say = (m) => { T.msg = m || ''; state(); };
    const icon = (cls, size, html) => L.divIcon({ className: cls, iconSize: [size, size], iconAnchor: [size / 2, size / 2], html: html || '' });
    const px = (c) => map.latLngToContainerPoint(ll(c));
    const centre = (ring) => { let x = 0, y = 0; for (const c of ring) { x += c[0]; y += c[1]; } return [x / ring.length, y / ring.length]; };

    function drawShapes() {
      shapes.clearLayers();
      T.polys.forEach((p, i) => {
        const sel = i === T.sel, pts = p.ring.map(ll);
        const under = L.polygon(pts, { color: '#fff', weight: sel ? 6.5 : 5.5, opacity: 0.9, fill: false, interactive: false });   // a white line under the blue one: the outline shows on any background
        const s = L.polygon(pts, { color: '#2872fa', weight: sel ? 3.5 : 2.5, fillColor: '#2872fa', fillOpacity: sel ? 0.16 : 0.08, bubblingMouseEvents: true });
        s.on('click', (e) => { if (T.drawing) return; L.DomEvent.stopPropagation(e); select(i); });
        under._adIx = s._adIx = i; under.addTo(shapes); s.addTo(shapes);
        L.marker(ll(centre(p.ring)), { icon: icon('ad-num' + (sel ? ' sel' : ''), 22, String(i + 1)), interactive: false, keyboard: false }).addTo(shapes);
      });
    }
    function drawHandles() {
      handles.clearLayers();
      const p = T.polys[T.sel]; if (!p || T.drawing) return;
      const n = p.ring.length;
      p.ring.forEach((c, k) => {
        const m = L.marker(ll(c), { icon: icon('ad-h' + (k === T.corner ? ' act' : ''), 14), draggable: true, keyboard: false, title: 'Corner ' + (k + 1), zIndexOffset: 1000 });
        let before = null;
        m.on('dragstart', () => { before = p.ring.map((v) => v.slice()); T.corner = k; });
        m.on('drag', () => { const q = m.getLatLng(); p.ring[k] = [q.lng, q.lat]; redrawOne(T.sel); });
        m.on('dragend', () => {
          const q = m.getLatLng(), ring = p.ring.map((v) => v.slice()); ring[k] = [r7(q.lng), r7(q.lat)];
          const bad = ringProblem(ring);
          if (bad) { p.ring = before; say(bad === 'cross' ? 'That would make the outline cross itself, so the corner went back.' : PROBLEM[bad]); refresh(); return; }
          if (signedPlane(ring) < 0) { ring.reverse(); T.corner = ring.length - 1 - k; }   // dragged right across: a sound outline that runs the other way
          p.ring = ring; p.area = ringArea(ring); T.msg = ''; refresh(); cb.change('move');
        });
        m.on('click', () => { T.corner = k; drawHandles(); state(); });
        m.addTo(handles);
        if (n < MAX_CORNERS) {
          const d = p.ring[(k + 1) % n], mid = [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2];
          const h = L.marker(ll(mid), { icon: icon('ad-m', 10), keyboard: false, title: 'Add a corner here' });
          h.on('click', () => {
            const ring = p.ring.map((v) => v.slice()); ring.splice(k + 1, 0, [r7(mid[0]), r7(mid[1])]);
            if (ringProblem(ring)) return;
            p.ring = ring; p.area = ringArea(ring); T.corner = k + 1; T.msg = ''; refresh(); cb.change('add');
          });
          h.addTo(handles);
        }
      });
    }
    /* while a corner is dragged only its polygon is drawn again */
    function redrawOne(i) { const pts = T.polys[i].ring.map(ll); shapes.eachLayer((s) => { if (s._adIx === i) s.setLatLngs(pts); }); }
    function drawSketch(cursor) {
      sketch.clearLayers(); rubber = null;
      if (!T.drawing || !T.ring.length) return;
      L.polyline(T.ring.map(ll), { color: '#fff', weight: 5.5, opacity: 0.9, interactive: false }).addTo(sketch);
      L.polyline(T.ring.map(ll), { color: '#2872fa', weight: 2.5, interactive: false }).addTo(sketch);
      T.ring.forEach((c, k) => L.marker(ll(c), { icon: icon('ad-h' + (k === 0 ? ' first' : ''), 14), interactive: false, keyboard: false }).addTo(sketch));
      if (cursor) rubber = L.polyline([ll(T.ring[T.ring.length - 1]), cursor], { color: '#2872fa', weight: 1.5, dashArray: '5 5', interactive: false }).addTo(sketch);
    }
    function refresh() { if (!T.on) return; drawShapes(); drawHandles(); drawSketch(); state(); }

    function select(i) { T.sel = i >= 0 && i < T.polys.length ? i : -1; T.corner = -1; T.msg = ''; refresh(); }
    function start() {
      if (T.polys.length >= MAX_POLYS) { say(MAX_POLYS + ' polygons is the limit here. Bring more as a file.'); return; }
      T.drawing = true; T.ring = []; T.sel = -1; T.corner = -1; T.msg = '';
      map.doubleClickZoom.disable(); map.getContainer().classList.add('ad-drawing'); refresh();
      const box = map.getContainer(); if (!box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1');
      box.focus({ preventScroll: true });                                     // the focus leaves the button: Enter or Space there would stop again
    }
    function stop() {
      const was = T.drawing; T.drawing = false; T.ring = [];
      if (was) { map.getContainer().classList.remove('ad-drawing'); setTimeout(() => { if (!T.drawing) map.doubleClickZoom.enable(); }, 300); }   // not during the double-click that closed the polygon
    }
    function finish() {
      if (T.ring.length < 3) { say(PROBLEM.few); return; }
      const ring = normalise(T.ring), bad = crosses(T.ring, true) ? 'cross' : ringProblem(ring);
      if (bad) { say(bad === 'cross' ? 'Closing here would cross the outline. Add a corner, or remove the last one with Backspace.' : PROBLEM[bad]); return; }
      const b = boxOf(T.ring), turns = Math.round((b[0] + b[2]) / 720);     // drawn on a copy of the world: normalise keeps it on -180..180
      T.polys.push({ name: '', note: '', ring, area: ringArea(ring) });
      stop(); T.sel = T.polys.length - 1; T.corner = -1; T.msg = '';
      if (turns) { const c = map.getCenter(); map.setView([c.lat, c.lng - 360 * turns], map.getZoom(), { animate: false }); }   // the view goes with it
      refresh(); cb.change('close');
    }
    function onClick(e) {
      if (!T.on) return;
      if (!T.drawing) { if (T.sel >= 0) select(-1); return; }
      const n = T.ring.length, at = e.containerPoint;
      if (n >= 3 && at.distanceTo(px(T.ring[0])) <= 12) { finish(); return; }
      if (n && at.distanceTo(px(T.ring[n - 1])) <= 8) return;               // the second click of a double-click (a pen or a finger moves a little)
      if (n >= MAX_CORNERS) { say(MAX_CORNERS + ' corners is the limit for one polygon.'); return; }
      const c = [r7(e.latlng.lng), r7(e.latlng.lat)];
      if (Math.abs(c[1]) > 89) { say(PROBLEM.range); return; }
      if (n && crosses(T.ring.concat([c]), false)) { say('This line would cross the outline. Click somewhere else.'); return; }
      T.ring.push(c); T.msg = ''; drawSketch(e.latlng); state();
    }
    function onDbl(e) {
      if (!(T.on && T.drawing)) return;
      L.DomEvent.stop(e.originalEvent || e);
      const n = T.ring.length;                                               // a corner that the double-click left next to the one before it
      if (n >= 4 && px(T.ring[n - 1]).distanceTo(px(T.ring[n - 2])) <= 10) T.ring.pop();
      finish();
    }
    function onMove(e) { if (T.on && T.drawing && T.ring.length) { if (rubber) rubber.setLatLngs([ll(T.ring[T.ring.length - 1]), e.latlng]); else drawSketch(e.latlng); } }
    /* Esc, Backspace and Delete, unless the user is typing in a field */
    function onKey(e) {
      if (!T.on || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
      if (T.drawing) {
        if (e.key === 'Escape') { stop(); T.msg = ''; refresh(); e.preventDefault(); }
        else if (e.key === 'Backspace') { T.ring.pop(); T.msg = ''; drawSketch(); state(); e.preventDefault(); }
        else if (e.key === 'Enter' && T.ring.length >= 3) { finish(); e.preventDefault(); }
        return;
      }
      if (T.sel < 0) return;
      if (e.key === 'Escape') { select(-1); e.preventDefault(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && T.corner >= 0) { removeCorner(); e.preventDefault(); }
      else if (e.key === 'Delete' && cb.ask) { cb.ask(T.sel); e.preventDefault(); }   // no corner selected: the page asks "Delete polygon N"?
    }
    function removeCorner() {
      const p = T.polys[T.sel]; if (!p || T.corner < 0) return;
      if (p.ring.length <= 3) { say('A polygon needs at least 3 corners. Delete the polygon instead.'); return; }
      const ring = p.ring.map((v) => v.slice()); ring.splice(T.corner, 1);
      const bad = ringProblem(ring);
      if (bad) { say(bad === 'cross' ? 'Without this corner the outline would cross itself.' : PROBLEM[bad]); return; }
      if (signedPlane(ring) < 0) ring.reverse();
      p.ring = ring; p.area = ringArea(ring); T.corner = -1; T.msg = ''; refresh(); cb.change('remove');
    }
    function remove(i) {
      if (!(i >= 0 && i < T.polys.length)) return;
      T.polys.splice(i, 1); T.sel = -1; T.corner = -1; T.msg = ''; refresh(); cb.change('delete');
    }
    /* list: the page's own array; the tool changes it in place */
    function setPolys(list) { stop(); T.polys = list; list.forEach((p) => { if (p.area == null) p.area = ringArea(p.ring); }); T.sel = -1; T.corner = -1; T.msg = ''; refresh(); }
    function show(on) {
      if (on === T.on) { if (on) refresh(); return; }
      T.on = on;
      if (on) {
        shapes.addTo(map); handles.addTo(map); sketch.addTo(map); tip.addTo(map);
        map.on('click', onClick); map.on('dblclick', onDbl); map.on('mousemove', onMove); document.addEventListener('keydown', onKey);
        refresh();
      } else {
        stop(); T.sel = -1; T.corner = -1;
        map.off('click', onClick); map.off('dblclick', onDbl); map.off('mousemove', onMove); document.removeEventListener('keydown', onKey);
        map.removeLayer(shapes); map.removeLayer(handles); map.removeLayer(sketch); tip.remove(); map.doubleClickZoom.enable();
      }
    }
    function fit() {
      const pts = [].concat.apply([], T.polys.map((p) => p.ring.map(ll)));
      if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.15), { animate: false });
    }
    /* bring a polygon into view when part of it is outside the map window */
    function reveal(i) {
      const p = T.polys[i]; if (!p || !T.on) return;
      const b = L.latLngBounds(p.ring.map(ll));
      if (!map.getBounds().contains(b)) map.fitBounds(b.pad(0.4), { animate: false });
    }
    /* what to do next, in one line */
    function hint() {
      if (T.drawing) {
        const n = T.ring.length;
        return n === 0 ? 'Click on the map to place the first corner. Esc stops.' : n < 3 ? 'Click to add corners. Backspace removes the last one, Esc cancels.'
          : 'Double-click, or click the first corner, to close the polygon. Backspace removes the last corner, Esc cancels.';   // also Enter
      }
      if (T.sel >= 0) return T.corner >= 0 ? 'Corner ' + (T.corner + 1) + ' is selected. Press Delete to remove it, or drag it to move it.' : 'Drag a corner to move it. Click a small square on an edge to add a corner. Click a corner, then press Delete, to remove it.';
      return T.polys.length ? 'Click a polygon to change it.' : 'Press Draw a polygon, then click on the map. Zoom to your place first.';
    }
    return { T, map, show, start, stop: () => { stop(); T.msg = ''; refresh(); }, finish, select, remove, removeCorner, setPolys, fit, reveal, hint, refresh };
  }

  PV.aoidraw = { DEC, MAX_POLYS, MAX_CORNERS, MAX_WIDTH, CANON, PURPOSE, TABLE, PROBLEM, ringArea, ringProblem, crosses, normalise, overlaps, canonical, canonicalRings, checksum, sha256Text, areaHa, totalArea,
    metadata, geojsonObject, toGeojson, toGpkg, gpkgBlob, isOurs, fromVector, fromRecord, toFeats, tool };
})();
