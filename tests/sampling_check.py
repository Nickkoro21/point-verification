# Point Verification: independent check of the files written by sample.html. AGPL-3.0-or-later
#
# Shares no code with the page. Reads the map with GDAL/OGR and recomputes with numpy what the page claims:
#   python tests/sampling_check.py --map MAP --csv X_sample.csv --geojson X_sample.geojson --record X_sampling.json [--interpreters X_sample_interpreters.csv] [--aoi AOI] [--json OUT]
#   python tests/sampling_check.py --selftest      (the sample-size example of Olofsson et al. 2014, section 5.1.1)
#   A sample drawn on a ready land cover map (map.source in the record): leave out --map and give --rebuild OUT.tif. The map
#   is then built again with GDAL from the tiles the record names (/vsicurl/, signed with an anonymous token of Planetary
#   Computer, read only), warped onto the target grid of the record by nearest, written to OUT.tif, and its pixel checksum
#   compared with the record; every other check then runs on it. With --map a GeoTIFF copy of that map is checked instead.
#   An area of interest drawn on the map (aoi.drawn in the record): the polygons are taken from the record itself, so --aoi
#   is not needed. Their checksum is computed here from the canonical geometry "pv-aoi-1", their areas with pyproj Geod.
#   With --aoi, a GeoJSON or GeoPackage saved by "Save the polygons" must hold the same geometry (same checksum).
# Needs numpy, GDAL, pyproj and scipy (the Python of ArcGIS Pro has them). Exit code 1 when a check fails.
import argparse, csv, hashlib, json, math, os, re, sys
import numpy as np

os.environ.setdefault("GDAL_PAM_ENABLED", "NO")   # reading the demo files must not leave .aux.xml files next to them

R_AUTHALIC = 6371007.181      # sphere with the surface area of the WGS 84 ellipsoid: pixel areas in degrees up to 0.4.0
WGS84_A, WGS84_F = 6378137.0, 1 / 298.257223563   # from 0.4.1 the page uses the exact area on the WGS 84 ellipsoid
FAILS, RESULTS = [], []


def row_areas_deg(top, bot, dlon_deg, sphere=False):
    """Ground area of pixel rows of a grid in degrees between latitudes top and bot (arrays, degrees), dlon_deg wide.
    The WGS 84 ellipsoid by Gauss-Legendre quadrature (5 points per row, exact to rounding for rows this thin) of
    dA = a^2 (1 - e^2) cos(p) / (1 - e^2 sin^2 p)^2 dp dlon, written independently of the closed form the page uses.
    sphere=True: the authalic sphere of records made with 0.4.0 or earlier."""
    top, bot, dl = np.asarray(top, float), np.asarray(bot, float), math.radians(abs(dlon_deg))
    if sphere:
        return R_AUTHALIC ** 2 * dl * np.abs(np.sin(np.radians(top)) - np.sin(np.radians(bot)))
    e2 = WGS84_F * (2 - WGS84_F)
    x, w = np.polynomial.legendre.leggauss(5)
    p1, p2 = np.radians(top), np.radians(bot)
    mid, half = (p1 + p2) / 2, (p1 - p2) / 2
    acc = np.zeros_like(mid)
    for xi, wi in zip(x, w):
        p = mid + half * xi
        acc += wi * np.cos(p) / (1 - e2 * np.sin(p) ** 2) ** 2
    return WGS84_A ** 2 * (1 - e2) * dl * np.abs(acc * half)


def old_sphere(rec):
    """Records made with 0.4.0 or earlier weighted rows in degrees on the authalic sphere."""
    m = re.match(r'(\d+)\.(\d+)\.(\d+)', str(rec.get('app_version', '')))
    return bool(m) and tuple(int(g) for g in m.groups()) < (0, 4, 1)


def check(ok, msg):
    RESULTS.append({'ok': bool(ok), 'msg': msg})
    if not ok:
        FAILS.append(msg)
    print(('   ok  ' if ok else ' FAIL  ') + msg)


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


# ------------------------------------------------------------------ formulas, written from the papers
def sample_size(W, U, se):
    """Olofsson et al. (2014) eq. 13: n = (sum W_i S_i / S(O))^2, S_i = sqrt(U_i (1 - U_i))."""
    s = sum(w * math.sqrt(u * (1 - u)) for w, u in zip(W, U))
    return max(1, math.ceil((s / se) ** 2 - 1e-9))


def sample_size_simple(W, U, se):
    """Cochran (1977): n = p (1 - p) / S^2 for a proportion p = sum W_i U_i."""
    p = sum(w * u for w, u in zip(W, U))
    return max(1, math.ceil(p * (1 - p) / se ** 2 - 1e-9))


def largest_remainder(shares, n):
    out = [int(math.floor(s + 1e-9)) for s in shares]
    order = sorted(range(len(shares)), key=lambda i: (-(shares[i] - math.floor(shares[i] + 1e-9)), i))
    left, k = n - sum(out), 0
    while left > 0 and order:
        out[order[k % len(order)]] += 1
        left -= 1
        k += 1
    return out


def with_floor(weights, n, m):
    """At least m in every class; the classes whose proportional share is larger share the rest by weight."""
    H = len(weights)
    fixed = [False] * H
    while True:
        n_free = n - m * sum(fixed)
        ws = sum(w for w, f in zip(weights, fixed) if not f)
        n_open = H - sum(fixed)
        share = [None if fixed[h] else (n_free * weights[h] / ws if ws > 0 else n_free / n_open) for h in range(H)]
        new = [h for h in range(H) if not fixed[h] and share[h] < m - 1e-9]
        if not new:
            free = [h for h in range(H) if not fixed[h]]
            lr = largest_remainder([share[h] for h in free], n_free)
            out = [m] * H
            for h, v in zip(free, lr):
                out[h] = v
            return out
        for h in new:
            fixed[h] = True


def allocate(kind, n, W, U, m):
    H = len(W)
    if kind == 'equal':
        return largest_remainder([n / H] * H, n)
    if kind == 'neyman':
        return with_floor([w * math.sqrt(u * (1 - u)) for w, u in zip(W, U)], n, m)
    return with_floor(list(W), n, m)          # proportional and compromise differ only in m


def geodesic_m(lon1, lat1, lon2, lat2):
    from pyproj import Geod
    return Geod(ellps='WGS84').inv(lon1, lat1, lon2, lat2)[2]


# ------------------------------------------------------------------ self-test
def selftest():
    W, U = [0.02, 0.015, 0.32, 0.645], [0.70, 0.60, 0.90, 0.95]
    n = sample_size(W, U, 0.01)
    check(n == 641, 'Olofsson et al. (2014) section 5.1.1: n = 641 for S(O) = 0.01; computed %d' % n)
    prop = allocate('proportional', 641, W, U, 2)
    check(prop == [13, 10, 205, 413], 'proportional allocation of Table 5: 13, 10, 205, 413; computed %s' % prop)
    eq = allocate('equal', 641, W, U, 0)
    check(sorted(eq) == [160, 160, 160, 161], 'equal allocation: 160 per class in the paper (640 points); computed %s for 641' % eq)
    for m, paper in ((100, [100, 100, 149, 292]), (75, [75, 75, 165, 326]), (50, [50, 50, 180, 361])):
        a = allocate('compromise', 641, W, U, m)
        check(a[:2] == paper[:2] and sum(a) == 641 and max(abs(x - y) for x, y in zip(a, paper)) <= 3,
              'compromise with %d in the rare classes: paper %s, computed %s (the paper rounds the two large classes by hand)' % (m, paper, a))
    e2 = WGS84_F * (2 - WGS84_F); e = math.sqrt(e2)
    earth = 2 * math.pi * WGS84_A ** 2 * (1 + (1 - e2) / (2 * e) * math.log((1 + e) / (1 - e)))   # surface of the WGS 84 ellipsoid
    tops = 90 - 0.1 * np.arange(1800)
    got = float(row_areas_deg(tops, tops - 0.1, 360).sum())
    check(abs(got - earth) <= 1e-12 * earth, 'pixel areas in degrees: 1800 rows of 0.1° around the globe sum to the surface of the WGS 84 ellipsoid, %.6f km2 (formula %.6f km2)' % (got / 1e6, earth / 1e6))
    from osgeo import ogr
    sq = lambda x0, y0, x1, y1: ogr.CreateGeometryFromWkt('POLYGON ((%g %g,%g %g,%g %g,%g %g,%g %g))' % (x0, y0, x1, y0, x1, y1, x0, y1, x0, y0))
    multi = ogr.Geometry(ogr.wkbMultiPolygon); multi.AddGeometry(sq(0, 0, 2, 2)); multi.AddGeometry(sq(1, 0, 3, 2))
    u, pt = aoi_union([sq(0, 0, 2, 2), sq(1, 0, 3, 2)]), ogr.CreateGeometryFromWkt('POINT (2 1)')
    check(u.IsValid() and u.Contains(pt) and abs(u.GetArea() - 6) < 1e-12 and not multi.IsValid(),
          'two overlapping polygons as the area of interest: their union is valid, 6 square units, and holds a point on the edge of one that lies inside the other (as one MultiPolygon they would be invalid)')
    return not FAILS


# ------------------------------------------------------------------ a ready land cover map, built again with GDAL
def content_sha(arr):
    """The pixel checksum as the page computes it: SHA-256 of the bytes of the band, then of 'pv-content-1|' + that digest."""
    one = hashlib.sha256(np.ascontiguousarray(arr, dtype=np.uint8).tobytes()).hexdigest()
    return hashlib.sha256(('pv-content-1|' + one).encode('ascii')).hexdigest()


def rebuild(src, out):
    """Warp every tile of the record onto its target grid (nearest, exact transform), the first tile with a class wins,
    as the page does; writes out (GeoTIFF) and returns (path, array)."""
    import urllib.request
    from osgeo import gdal, osr
    gdal.UseExceptions()
    gdal.SetConfigOption('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
    tokens = {}

    def signed(href):
        m = re.match(r'https://([a-z0-9]+)\.blob\.core\.windows\.net/([^/?#]+)/', href)
        if not m or src.get('signing') != 'planetary-computer':
            return href
        key = m.group(1) + '/' + m.group(2)
        if key not in tokens:
            with urllib.request.urlopen('https://planetarycomputer.microsoft.com/api/sas/v1/token/' + key, timeout=60) as r:
                tokens[key] = json.load(r)['token']
        return href + '?' + tokens[key]
    g = src['target_grid']
    W, H = int(g['width']), int(g['height'])
    gt = (g['origin'][0], g['pixel'][0], 0.0, g['origin'][1], 0.0, g['pixel'][1])
    srs = osr.SpatialReference(); srs.ImportFromEPSG(int(str(g['crs']).split(':')[-1]))
    acc = np.zeros((H, W), np.uint8)
    for it in src['items']:
        mem = gdal.GetDriverByName('MEM').Create('', W, H, 1, gdal.GDT_Byte)
        mem.SetGeoTransform(gt); mem.SetProjection(srs.ExportToWkt())
        b = mem.GetRasterBand(1); b.SetNoDataValue(0); b.Fill(0)
        gdal.Warp(mem, '/vsicurl/' + signed(it['href']), resampleAlg='near', errorThreshold=0, srcNodata=0, dstNodata=0, multithread=False)
        a = mem.GetRasterBand(1).ReadAsArray()
        acc = np.where(acc == 0, a, acc)
    drv = gdal.GetDriverByName('GTiff')
    ds = drv.Create(out, W, H, 1, gdal.GDT_Byte, ['COMPRESS=DEFLATE', 'TILED=YES'])
    ds.SetGeoTransform(gt); ds.SetProjection(srs.ExportToWkt())
    ds.GetRasterBand(1).SetNoDataValue(0); ds.GetRasterBand(1).WriteArray(acc)
    ds.FlushCache(); ds = None
    return out, acc


# ------------------------------------------------------------------ an area of interest drawn on the map
def canonical_geometry(polys):
    """The canonical text 'pv-aoi-1' of polygons, written from its definition (README), not from the page's code.
    polys: list of polygons, each a list of rings of (lon, lat); the first ring is the outline."""
    def fix(v):
        s = '%.7f' % v
        return s[1:] if s.startswith('-') and float(s) == 0 else s

    def ring_text(pts, outer):
        r = [(float('%.7f' % float(x)), float('%.7f' % float(y))) for x, y in pts]
        if len(r) > 1 and r[0] == r[-1]:
            r = r[:-1]
        twice = 0.0
        for i in range(len(r)):
            x1, y1 = r[i]; x2, y2 = r[(i + 1) % len(r)]
            twice += x1 * y2 - x2 * y1
        if (twice < 0) == outer:                # outline counterclockwise, holes clockwise
            r.reverse()
        k = min(range(len(r)), key=lambda i: r[i])   # start at the smallest longitude, then the smallest latitude
        r = r[k:] + r[:k]
        r.append(r[0])
        return ','.join('%s %s' % (fix(x), fix(y)) for x, y in r)
    lines = sorted('|'.join([ring_text(p[0], True)] + sorted(ring_text(h, False) for h in p[1:])) for p in polys)
    return '\n'.join(['pv-aoi-1'] + lines)


def geometry_sha(polys):
    return hashlib.sha256(canonical_geometry(polys).encode('utf-8')).hexdigest()


def ogr_polygons(path):
    """The polygons of the first layer of a vector file as lists of rings of (x, y), and its spatial reference."""
    from osgeo import ogr
    ds = ogr.Open(path); lyr = ds.GetLayer(0); out = []
    for f in lyr:
        g = f.GetGeometryRef()
        parts = [g] if ogr.GT_Flatten(g.GetGeometryType()) == ogr.wkbPolygon else [g.GetGeometryRef(k) for k in range(g.GetGeometryCount())]
        for p in parts:
            out.append([[pt[:2] for pt in p.GetGeometryRef(k).GetPoints()] for k in range(p.GetGeometryCount())])
    srs = lyr.GetSpatialRef()
    return out, (srs.GetAuthorityCode(None) if srs else None)


def aoi_union(geoms):
    """The area of interest as one valid MultiPolygon: the union of its polygons. The page takes a place that lies inside
    any of them, once; overlapping parts of one MultiPolygon would make an invalid geometry, on which GEOS can answer
    Contains wrongly for a point on the edge of one polygon that lies inside another."""
    from osgeo import ogr
    u = None
    for g in geoms:
        g = g.Clone(); g.FlattenTo2D()
        parts = [g] if g.GetGeometryType() == ogr.wkbPolygon else [g.GetGeometryRef(k).Clone() for k in range(g.GetGeometryCount())]
        for q in parts:
            if not q.IsValid():
                q = q.MakeValid()
            u = q if u is None else u.Union(q)
    return ogr.ForceToMultiPolygon(u)


def check_drawn_aoi(rec, aoi_path):
    """aoi.drawn of a sampling record: polygons drawn on the map, held inline as GeoJSON with a checksum of their geometry."""
    from osgeo import ogr
    from pyproj import Geod
    aoi, d = rec['aoi'], rec['aoi']['drawn']
    gj = d['geojson']; feats = gj['features']; md = gj.get('metadata') or {}
    polys = [f['geometry']['coordinates'] for f in feats]
    got = geometry_sha(polys)
    check(d.get('geometry_canonical') == 'pv-aoi-1' and got == d['geometry_sha256'] == md.get('geometry_sha256'),
          'area of interest drawn on the map: %d polygons held in the record; the checksum of their canonical geometry (pv-aoi-1), computed here, equals the record: %s' % (len(polys), got))
    check(gj.get('type') == 'FeatureCollection' and 'crs' not in gj and aoi['crs']['epsg'] == 4326 and md.get('crs') == 'EPSG:4326' and md.get('purpose') == 'area of interest'
          and all(f['geometry']['type'] == 'Polygon' and len(f['geometry']['coordinates']) == 1 for f in feats),
          'the inline polygons are GeoJSON in EPSG:4326 (RFC 7946: no crs member, one outline each), purpose "area of interest"')
    ok_valid, ok_ccw, worst, total = True, True, 0.0, 0.0
    geod = Geod(ellps='WGS84')
    for i, f in enumerate(feats):
        ring = f['geometry']['coordinates'][0]
        g = ogr.CreateGeometryFromJson(json.dumps(f['geometry']))
        ok_valid = ok_valid and g.IsValid() and g.IsSimple() and ring[0] == ring[-1] and len(ring) >= 4
        signed, _ = geod.polygon_area_perimeter([p[0] for p in ring], [p[1] for p in ring])
        ok_ccw = ok_ccw and signed > 0                # pyproj: positive for a counterclockwise ring
        total += abs(signed)
        worst = max(worst, abs(f['properties']['area_ha'] * 1e4 - abs(signed)))
        ok_valid = ok_valid and f['properties'].get('id') == i + 1 and isinstance(f['properties'].get('name'), str) and isinstance(f['properties'].get('note'), str)
    check(ok_valid and ok_ccw, 'every inline polygon is valid and simple (GEOS), closed, counterclockwise, with id, name and note')
    check(worst <= 0.5 + 1e-9 * total and abs(d['total_area_ha'] * 1e4 - total) <= 0.5 + 1e-9 * total and d['polygons'] == len(feats) and md.get('total_area_ha') == d['total_area_ha'],
          'area_ha of every polygon equals the geodesic area of pyproj Geod on WGS 84 (largest difference %.3f m2, written to 1 m2); total %.4f ha' % (worst, total / 1e4))
    if aoi_path:
        fp, code = ogr_polygons(aoi_path)
        fsum = geometry_sha(fp) if str(code) == '4326' else 'not EPSG:4326'
        check(fsum == d['geometry_sha256'], 'the area file %s holds the same geometry as the record (checksum of the canonical geometry %s)' % (aoi_path.replace('\\', '/').split('/')[-1], fsum))
        check(aoi['sha256'] is None or sha256(aoi_path) == aoi['sha256'], 'SHA-256 of the area file equals the record' if aoi['sha256'] else 'the polygons were drawn on the map, so the record names no area file (sha256 null)')


def check_drawn_place(d, srs, ext):
    """aoi.drawn.overlaps and outside_map: the pairs of polygons that overlap, and the polygons not wholly inside the extent
    of the map (x0, x1, y0, y1 in the map system), recomputed with OGR."""
    from osgeo import ogr, osr
    s84 = osr.SpatialReference(); s84.ImportFromEPSG(4326); s84.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    t = osr.SpatialReference(); t.ImportFromWkt(srs.ExportToWkt()); t.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    ct = osr.CoordinateTransformation(s84, t)
    g84 = [ogr.CreateGeometryFromJson(json.dumps(f['geometry'])) for f in d['geojson']['features']]
    share = {(i + 1, j + 1) for i in range(len(g84)) for j in range(i + 1, len(g84)) if g84[i].Intersection(g84[j]).GetArea() > 0}
    touch = {(i + 1, j + 1) for i in range(len(g84)) for j in range(i + 1, len(g84)) if g84[i].Intersects(g84[j])}
    listed = {tuple(q) for q in d.get('overlaps', [])}
    check(share <= listed <= touch, 'aoi.drawn.overlaps %s: every pair of polygons that shares ground is listed (%s), and no pair that does not meet' % (sorted(listed), sorted(share)))
    out = []
    for i, g in enumerate(g84):
        gm = g.Clone(); gm.Transform(ct)
        p = gm.GetGeometryRef(0).GetPoints()
        if any(x < ext[0] or x > ext[1] or y < ext[2] or y > ext[3] for x, y in (q[:2] for q in p)):
            out.append(i + 1)
    check(sorted(d.get('outside_map', [])) == out, 'aoi.drawn.outside_map %s: the polygons not wholly inside the extent of the map, recomputed %s' % (d.get('outside_map', []), out))


# ------------------------------------------------------------------ the files
def read_points(path):
    with open(path, newline='', encoding='utf-8') as f:
        rd = csv.reader(f)
        head = next(rd)
        rows = [dict(zip(head, r)) for r in rd if r]
    return head, rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--selftest', action='store_true')
    ap.add_argument('--map'); ap.add_argument('--csv'); ap.add_argument('--geojson'); ap.add_argument('--record'); ap.add_argument('--aoi'); ap.add_argument('--json'); ap.add_argument('--interpreters')
    ap.add_argument('--rebuild', help='a ready land cover map: write the map built again with GDAL here (and check it)')
    a = ap.parse_args()
    if a.selftest:
        ok = selftest()
        print('SELFTEST ' + ('PASSED' if ok else 'FAILED'))
        return 0 if ok else 1

    from osgeo import gdal, ogr, osr
    from pyproj import Transformer, CRS
    gdal.UseExceptions()
    rec = json.load(open(a.record, encoding='utf-8'))
    head, rows = read_points(a.csv)
    gj = json.load(open(a.geojson, encoding='utf-8'))
    D, strata = rec['design'], rec['strata']
    by_code = {s['code']: s for s in strata}
    info = {}

    # ---- 1. record and hashes
    check(rec.get('kind') == 'point-verification-sampling' and rec.get('version') == 1, 'record kind and version')
    check(head == ['point_id', 'x', 'y', 'crs', 'stratum_code', 'stratum_name', 'backup', 'order', 'group'], 'CSV columns: ' + ','.join(head))
    check(sha256(a.csv) == rec['points_file']['sha256'], 'SHA-256 of the points CSV equals the record')
    check(sha256(a.geojson) == rec['points_geojson']['sha256'], 'SHA-256 of the points GeoJSON equals the record')
    lc = rec['map'].get('source')
    if lc:
        # ---- 0. a ready land cover map: plain addresses only, built again with GDAL (or a GeoTIFF copy given as --map)
        text = json.dumps(rec)
        check(lc.get('kind') == 'landcover' and lc.get('resampling') == 'nearest' and all('?' not in it['href'] for it in lc['items']) and 'sig=' not in text and 'skoid=' not in text,
              'ready map %s (%s, %d tiles): nearest, plain addresses, no token anywhere in the record' % (lc.get('title'), lc.get('collection'), len(lc['items'])))
        tg = lc['target_grid']
        check(rec['map']['crs']['epsg'] == int(str(tg['crs']).split(':')[-1]) and abs(rec['map']['pixel_size'][0] - abs(tg['pixel'][0])) < 1e-15 and rec['map']['sha256'] is None,
              'target grid %s %d x %d px of %.10g, as the map block of the record says' % (tg['crs'], tg['width'], tg['height'], abs(tg['pixel'][0])))
        if not a.map:
            if not a.rebuild:
                check(False, 'a ready map needs --rebuild OUT.tif (or --map with a GeoTIFF copy)')
                return 1
            a.map, built = rebuild(lc, a.rebuild)
            print('       map built again with GDAL: ' + a.map)
            got = content_sha(built)
            check(got == rec['map']['content_sha256'], 'pixel checksum of the map built again with GDAL (Warp, nearest, errorThreshold 0) equals the record: %s' % got)
        else:
            cds = gdal.Open(a.map); cb = cds.GetRasterBand(1).ReadAsArray()
            got = content_sha(cb) if cb.dtype == np.uint8 else 'not 8-bit'
            check(got == rec['map']['content_sha256'], 'pixel checksum of the GeoTIFF copy %s equals the record: %s' % (a.map.replace('\\', '/').split('/')[-1], got))
            cds = None
        codes_lc = set(str(c['code']) for c in lc.get('classes', []))
        check(set(s['code'] for s in strata) <= codes_lc, 'every stratum is a class of the class table of the map (%s)' % ', '.join(sorted(codes_lc, key=lambda v: int(v))))
    else:
        check(rec['map']['sha256'] is None or sha256(a.map) == rec['map']['sha256'], 'SHA-256 of the map equals the record' + (' (not computed by the page: large file)' if rec['map']['sha256'] is None else ''))
    drawn = (rec.get('aoi') or {}).get('drawn')      # polygons drawn on the map: held in the record itself
    if drawn:
        check_drawn_aoi(rec, a.aoi)
    elif a.aoi:
        check(rec['aoi'] is not None and sha256(a.aoi) == rec['aoi']['sha256'], 'SHA-256 of the area of interest equals the record')
    else:
        check(rec['aoi'] is None, 'no area of interest in the record')
    check(len(rows) == rec['points_file']['rows'], 'rows in the CSV: %d' % len(rows))
    ids = [r['point_id'] for r in rows]
    check(len(set(ids)) == len(ids), 'point ids are unique')

    # ---- coordinate system of the map
    is_raster = rec['map']['type'] == 'raster'
    if is_raster:
        ds = gdal.Open(a.map)
        srs = ds.GetSpatialRef()
    else:
        vds = ogr.Open(a.map)
        lyr = vds.GetLayer(0)
        srs = lyr.GetSpatialRef()
    crs = CRS.from_wkt(srs.ExportToWkt())
    geographic = crs.is_geographic
    epsg = crs.to_epsg(min_confidence=20)
    rec_epsg = rec['map']['crs']['epsg']
    if epsg is None and rec_epsg is not None and CRS.from_epsg(rec_epsg).equals(crs, ignore_axis_order=True):
        epsg = rec_epsg
    label = set(r['crs'] for r in rows)
    check(label == {('EPSG:%s' % rec_epsg) if rec_epsg else 'custom'} and rec_epsg in (epsg, None),
          'crs column %s, record EPSG %s, coordinate system of the map file read by PROJ: EPSG %s' % (sorted(label), rec_epsg, epsg))
    X = np.array([float(r['x']) for r in rows]); Y = np.array([float(r['y']) for r in rows])
    backup = np.array([int(r['backup']) for r in rows])
    codes = [r['stratum_code'] for r in rows]

    # ---- 2. GeoJSON: the same points in longitude and latitude
    feats = gj['features']
    check(len(feats) == len(rows) and 'crs' not in gj, 'GeoJSON has the same number of points and no crs member (RFC 7946)')
    to84 = Transformer.from_crs(crs, 'EPSG:4326', always_xy=True)
    lon, lat = to84.transform(X, Y)
    glon = np.array([f['geometry']['coordinates'][0] for f in feats]); glat = np.array([f['geometry']['coordinates'][1] for f in feats])
    dmax = float(np.max(np.hypot((glon - lon) * np.cos(np.radians(lat)), glat - lat)) * 111320) if len(rows) else 0.0
    check(dmax < 0.05, 'GeoJSON coordinates equal the CSV coordinates reprojected with PROJ: largest difference %.4f m' % dmax)
    same = all(f['properties']['point_id'] == r['point_id'] and str(f['properties']['stratum_code']) == r['stratum_code'] and int(f['properties']['backup']) == int(r['backup']) and int(f['properties']['order']) == int(r['order']) and str(f['properties']['group']) == r['group'] for f, r in zip(feats, rows))
    check(same, 'GeoJSON properties equal the CSV columns')

    # ---- 3. every point lies in its stated stratum, at full resolution, and not on NoData
    aoi_geom = None
    if a.aoi or drawn:
        if a.aoi:
            ads = ogr.Open(a.aoi); al = ads.GetLayer(0)
            asrs = al.GetSpatialRef() or srs
            geoms = [f.GetGeometryRef().Clone() for f in al]
        else:                                    # no file: the polygons of the record, in longitude and latitude
            asrs = osr.SpatialReference(); asrs.ImportFromEPSG(4326)
            geoms = [ogr.CreateGeometryFromJson(json.dumps(f['geometry'])) for f in drawn['geojson']['features']]
        tsrs = osr.SpatialReference(); tsrs.ImportFromWkt(srs.ExportToWkt())
        asrs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER); tsrs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        ct = osr.CoordinateTransformation(asrs, tsrs)
        for g in geoms:
            g.Transform(ct)
        aoi_geom = aoi_union(geoms)
    if is_raster:
        gt = ds.GetGeoTransform(); band = ds.GetRasterBand(1); nd = band.GetNoDataValue()
        W_, H_ = ds.RasterXSize, ds.RasterYSize
        col = np.floor((X - gt[0]) / gt[1]).astype(np.int64); row = np.floor((Y - gt[3]) / gt[5]).astype(np.int64)
        inside = bool(np.all((col >= 0) & (col < W_) & (row >= 0) & (row < H_)))
        check(inside, 'every point is inside the raster')
        small = W_ * H_ <= 60e6
        arr = band.ReadAsArray() if small else None
        val = arr[row, col] if small else np.array([band.ReadAsArray(int(c), int(r), 1, 1)[0, 0] for c, r in zip(col, row)])
        ok_cls = [str(int(v)) == c for v, c in zip(val, codes)]
        check(all(ok_cls), 'the map class at full resolution equals stratum_code for every point (%d of %d)' % (sum(ok_cls), len(rows)))
        check(nd is None or not np.any(val == nd), 'no point on NoData (%s)' % nd)
        cx = gt[0] + (col + 0.5) * gt[1]; cy = gt[3] + (row + 0.5) * gt[5]
        off = float(np.max(np.maximum(np.abs(X - cx) / abs(gt[1]), np.abs(Y - cy) / abs(gt[5]))))
        # the CSV rounds x and y to a number of decimals: a centre can be off by half of the last decimal, which is a
        # visible share of a small pixel (0.0005 m of a 4.5 cm pixel is 0.011 pixel)
        ndec = max([len(r[k].split('.')[1]) if '.' in r[k] else 0 for r in rows for k in ('x', 'y')] or [0])
        tol = max(1e-3, 0.5 * 10 ** -ndec / min(abs(gt[1]), abs(gt[5])) + 1e-6)
        check(off <= tol, 'points sit on pixel centres: largest offset %.2e pixel, tolerance %.2e (half of the last of %d decimals)' % (off, tol, ndec))
        check(len(set(zip(col.tolist(), row.tolist()))) == len(rows), 'no pixel is used twice')
        check(rec['map']['pixel_size'] is not None and abs(rec['map']['pixel_size'][0] - abs(gt[1])) < 1e-12 * max(1, abs(gt[1])), 'pixel size in the record equals the file')
    else:
        field = rec['map']['class_field']
        ok_cls = []
        pt_fid = []
        for x, y, c in zip(X, Y, codes):
            pt = ogr.Geometry(ogr.wkbPoint); pt.AddPoint_2D(float(x), float(y))
            lyr.SetSpatialFilter(pt)
            hits = sorted((f.GetFID(), str(f.GetField(field))) for f in lyr if f.GetGeometryRef().Contains(pt))
            ok_cls.append(bool(hits) and hits[0][1] == c)
            pt_fid.append(hits[0][0] if hits else None)
        lyr.SetSpatialFilter(None)
        check(all(ok_cls), 'the polygon under every point has the class in stratum_code (%d of %d)' % (sum(ok_cls), len(rows)))
    names_ok = all(by_code[c]['name'] == r['stratum_name'] for c, r in zip(codes, rows) if c in by_code) and all(c in by_code for c in codes)
    check(names_ok, 'every stratum_code is a stratum of the record, with its name')

    # ---- 4. area of interest and edge buffer
    def to_local(xs, ys, lon0, lat0):
        t = Transformer.from_crs(crs, '+proj=aeqd +lat_0=%.8f +lon_0=%.8f +datum=WGS84 +units=m' % (lat0, lon0), always_xy=True)
        return t.transform(xs, ys)
    if aoi_geom is not None:
        ins = []
        for x, y in zip(X, Y):
            pt = ogr.Geometry(ogr.wkbPoint); pt.AddPoint_2D(float(x), float(y)); ins.append(aoi_geom.Contains(pt))
        check(all(ins), 'every point is inside the area of interest (%d of %d)' % (sum(ins), len(rows)))
    buf = D['edge_buffer_m']
    if buf > 0 and len(rows):
        if is_raster:
            bx0, bx1 = gt[0], gt[0] + gt[1] * W_; by1, by0 = gt[3], gt[3] + gt[5] * H_
        else:
            bx0, bx1, by0, by1 = lyr.GetExtent()
        if geographic:
            de = [min(geodesic_m(x, y, bx0, y), geodesic_m(x, y, bx1, y), geodesic_m(x, y, x, by0), geodesic_m(x, y, x, by1)) for x, y in zip(X, Y)]
        else:
            de = np.minimum.reduce([X - bx0, bx1 - X, Y - by0, by1 - Y]).tolist()
        check(min(de) >= buf * (1 - 2e-3), 'edge buffer %.6g m from the map extent: nearest point at %.2f m' % (buf, min(de)))
        if aoi_geom is not None:
            env = aoi_geom.GetEnvelope(); lon0, lat0 = to84.transform((env[0] + env[1]) / 2, (env[2] + env[3]) / 2)
            bnd = aoi_geom.GetBoundary()
            loc = ogr.Geometry(ogr.wkbMultiLineString)
            for k in range(bnd.GetGeometryCount()):
                ln = bnd.GetGeometryRef(k); p = np.array(ln.GetPoints())[:, :2]
                lx, ly = to_local(p[:, 0], p[:, 1], lon0, lat0)
                g2 = ogr.Geometry(ogr.wkbLineString)
                for u, v in zip(lx, ly):
                    g2.AddPoint_2D(float(u), float(v))
                loc.AddGeometry(g2)
            px, py = to_local(X, Y, lon0, lat0)
            da = []
            for u, v in zip(px, py):
                pt = ogr.Geometry(ogr.wkbPoint); pt.AddPoint_2D(float(u), float(v)); da.append(pt.Distance(loc))
            check(min(da) >= buf * (1 - 5e-3), 'edge buffer %.6g m from the edge of the area of interest: nearest point at %.2f m' % (buf, min(da)))

    # ---- 5. minimum distance between all points (main and spare)
    dmin = D['min_distance_m']
    if len(rows) > 1 and D['type'] != 'systematic':
        i, j = np.triu_indices(len(rows), 1)
        if geographic:
            from pyproj import Geod
            dist = np.array(Geod(ellps='WGS84').inv(X[i], Y[i], X[j], Y[j])[2])
        else:
            dist = np.hypot(X[i] - X[j], Y[i] - Y[j])
        nearest = float(dist.min())
        info['nearest_pair_m'] = nearest
        check(nearest >= dmin * (1 - 1e-4), 'pairwise distance (%s): nearest pair %.3f m, minimum asked %.6g m, %d pairs' % ('WGS 84 geodesic' if geographic else 'map plane', nearest, dmin, len(dist)))

    # ---- 6. counts per stratum equal the plan
    short_notes = [n for n in rec['notes'] if n.startswith('Only ')]
    rule = D.get('spare_rule') or {'mode': 'number', 'number': D['backups_per_class']}
    def spares_for(n):                          # the spare rule of the record, recomputed
        if rule['mode'] == 'none':
            return 0
        if rule['mode'] == 'number':
            return int(rule['number'])
        return max(int(rule['min_per_class']), math.ceil(rule['percent'] * n / 100 - 1e-9)) if n > 0 and rule['percent'] > 0 else 0
    strat = D['type'] == 'stratified-random'
    for s in strata:
        m = sum(1 for c, b in zip(codes, backup) if c == s['code'] and b == 0); bk = sum(1 for c, b in zip(codes, backup) if c == s['code'] and b == 1)
        ok = m == s['n_drawn'] and bk == s['n_backup']
        if D['type'] == 'stratified-random':
            spw = s.get('n_spare_planned', D['backups_per_class'])
            check(spw == spares_for(s['n_planned']), 'stratum %s: %d spare points planned, as the spare rule (%s) gives for %d points' % (s['code'], spw, rule['mode'], s['n_planned']))
            want = s['n_planned'] + spw
            full = m == s['n_planned'] and bk == spw
            noted = any((' in ' + s['name']) in n and ('Only %d of %d' % (m + bk, want)) in n for n in short_notes)
            ok = ok and (full or (m + bk < want and noted))
            check(ok, 'stratum %s %s: %d of %d planned, %d of %d spare%s' % (s['code'], s['name'], m, s['n_planned'], bk, spw, '' if full else ' (shortfall, stated in the notes)'))
        else:
            ok = ok and s['n_planned'] is None
            check(ok, 'class %s %s: %d points, %d spare (not a stratum in this design)' % (s['code'], s['name'], m, bk))
        if strat:
            orders = sorted(int(r['order']) for r in rows if r['stratum_code'] == s['code'])
            omain = sorted(int(r['order']) for r in rows if r['stratum_code'] == s['code'] and r['backup'] == '0')
            check(orders == list(range(1, m + bk + 1)) and omain == list(range(1, m + 1)), 'stratum %s: order runs 1 to %d, spare points after the main ones' % (s['code'], m + bk))
    n_main = int(np.sum(backup == 0))
    if not strat:
        orders = sorted(int(r['order']) for r in rows)
        omain = sorted(int(r['order']) for r in rows if r['backup'] == '0')
        check(orders == list(range(1, len(rows) + 1)) and omain == list(range(1, n_main + 1)), 'no strata: order runs 1 to %d over the whole map, spare points after the main ones' % len(rows))
    # ---- groups of spare points: one opaque code per stratum (one for the whole map without strata)
    groups = {}
    for r in rows:
        groups.setdefault(r['stratum_code'] if strat else '', set()).add(r['group'])
    gcodes = [next(iter(g)) for g in groups.values()]
    names = set(str(s['code']) for s in strata) | set(str(s['name']) for s in strata)
    check(all(len(g) == 1 for g in groups.values()) and len(set(gcodes)) == len(gcodes) and all(re.fullmatch(r'G[A-Z]{3}', g) for g in gcodes) and not (set(gcodes) & names),
          'group: %s, one code of random letters per %s, never a class code or name' % (', '.join(sorted(set(gcodes))), 'stratum' if strat else 'sample (the whole map)'))
    if strat and len(gcodes) > 2:
        in_class_order = [g for _, g in sorted(((int(c) if re.fullmatch(r'-?\d+', str(c)) else c), next(iter(groups[c]))) for c in groups)]
        check(in_class_order != sorted(in_class_order), 'group codes sorted are not in the order of the class codes (%s)' % ' '.join(in_class_order))
    if strat and 'n_spare_planned' in D:
        check(D['n_spare_planned'] == sum(s.get('n_spare_planned') or 0 for s in strata), 'n_spare_planned of the design equals the sum over the strata: %d' % D['n_spare_planned'])
    # ---- the file for interpreters: the same points without the class, group for every point, order for spare points
    if a.interpreters:
        ih, irows = read_points(a.interpreters)
        check(ih == ['point_id', 'x', 'y', 'crs', 'backup', 'group', 'order'], 'interpreters file columns: ' + ','.join(ih))
        check(sha256(a.interpreters) == rec['points_interpreters']['sha256'] and len(irows) == rec['points_interpreters']['rows'], 'SHA-256 and rows of the interpreters file equal the record')
        full = {r['point_id']: r for r in rows}
        same = len(irows) == len(rows) and all(r['point_id'] in full and all(r[k] == full[r['point_id']][k] for k in ('x', 'y', 'crs', 'backup', 'group')) and r['order'] == (full[r['point_id']]['order'] if r['backup'] == '1' else '') for r in irows)
        key = [(int(r['backup']), r['point_id']) for r in irows]
        check(same and key == sorted(key), 'interpreters file: the same %d points, the same group, order for the spare points only, sorted by id (main points first)' % len(irows))
    check(n_main == D['n_total'], 'n_total in the record equals the main points in the CSV: %d' % n_main)
    if D['type'] == 'simple-random':
        check(n_main == D['n_planned_total'] or bool(short_notes), 'simple random: %d points drawn, %d planned' % (n_main, D['n_planned_total']))
        spw = D.get('n_spare_planned', D['backups_per_class'])
        check(spw == spares_for(D['n_planned_total']), 'simple random: %d spare points planned, as the spare rule (%s) gives for %d points' % (spw, rule['mode'], D['n_planned_total']))
        check(int(np.sum(backup == 1)) == spw or bool(short_notes), 'simple random: %d spare points' % int(np.sum(backup == 1)))

    # ---- 7. sample size and allocation recomputed from the formulas
    Wr = [s['share'] for s in strata]; Ur = [s['expected_ua'] for s in strata]
    check(abs(sum(Wr) - 1) < 1e-9, 'shares add up to 1')
    se = D.get('target_se_oa')
    if D['type'] == 'stratified-random':
        if se is not None:
            n13 = sample_size(Wr, Ur, se)
            check(n13 == D['n_formula'] and D['n_planned_total'] == n13, 'Olofsson et al. (2014) eq. 13 recomputed: n = %d (record %d, planned %d)' % (n13, D['n_formula'], D['n_planned_total']))
        if D['allocation'] != 'custom':
            mine = allocate(D['allocation'], D['n_planned_total'], Wr, Ur, D['min_per_class'])
            check(mine == [s['n_planned'] for s in strata], '%s allocation recomputed: %s (record %s)' % (D['allocation'], mine, [s['n_planned'] for s in strata]))
        else:
            check(sum(s['n_planned'] for s in strata) == D['n_planned_total'], 'custom allocation: the planned numbers add up to %d' % D['n_planned_total'])
        v = sum(w * w * u * (1 - u) / s['n_planned'] for w, u, s in zip(Wr, Ur, strata) if s['n_planned'] > 0)
        if D.get('expected_se_oa') is not None:
            check(abs(math.sqrt(v) - D['expected_se_oa']) < 1e-12, 'expected standard error of overall accuracy recomputed: %.6f' % math.sqrt(v))
    elif se is not None:
        ns = sample_size_simple(Wr, Ur, se)
        check(ns == D['n_formula'] and D['n_planned_total'] == ns, 'n = p (1 - p) / S^2 recomputed: %d (record %d)' % (ns, D['n_formula']))
    else:
        check(D['n_planned_total'] >= 1, 'n typed by the user: %d (the formula gives %d)' % (D['n_planned_total'], D['n_formula']))

    # ---- 8. class areas against an independent count
    approx = 'approximate' in rec['area_source']
    area, tie_area = {}, {}
    tie = None
    cls_grid = None            # (array of codes, geotransform) for the uniformity check
    if is_raster:
        if W_ * H_ <= 60e6:
            A = arr
            keep = np.ones(A.shape, bool) if nd is None else (A != nd)
            tie = np.zeros(A.shape, bool)
            if aoi_geom is not None:
                mem = gdal.GetDriverByName('MEM').Create('', W_, H_, 1, gdal.GDT_Byte); mem.SetGeoTransform(gt); mem.SetProjection(srs.ExportToWkt())
                vm = gdal.GetDriverByName('MEM').Create('', 0, 0, 0, gdal.GDT_Unknown); vl = vm.CreateLayer('a', srs, ogr.wkbMultiPolygon)
                ft = ogr.Feature(vl.GetLayerDefn()); ft.SetGeometry(aoi_geom); vl.CreateFeature(ft)
                gdal.RasterizeLayer(mem, [1], vl, burn_values=[1])
                keep &= mem.GetRasterBand(1).ReadAsArray() == 1
                # pixels whose centre lies exactly on the outline of the area of interest: GDAL may count them inside, the
                # page counts them outside. They are found here (the outline burnt with ALL_TOUCHED, then each centre
                # measured against it) and allowed as a difference of the class areas, not more.
                bm = gdal.GetDriverByName('MEM').Create('', W_, H_, 1, gdal.GDT_Byte); bm.SetGeoTransform(gt); bm.SetProjection(srs.ExportToWkt())
                bl = vm.CreateLayer('b', srs, ogr.wkbMultiLineString); fb = ogr.Feature(bl.GetLayerDefn()); bnd0 = aoi_geom.GetBoundary(); fb.SetGeometry(bnd0); bl.CreateFeature(fb)
                gdal.RasterizeLayer(bm, [1], bl, burn_values=[1], options=['ALL_TOUCHED=TRUE'])
                eps = 1e-6 * min(abs(gt[1]), abs(gt[5]))
                for r_, c_ in zip(*np.nonzero(bm.GetRasterBand(1).ReadAsArray() == 1)):
                    pt = ogr.Geometry(ogr.wkbPoint); pt.AddPoint_2D(gt[0] + (c_ + 0.5) * gt[1], gt[3] + (r_ + 0.5) * gt[5])
                    if bnd0.Distance(pt) <= eps:
                        tie[r_, c_] = True
            if geographic:
                top = gt[3] + np.arange(H_) * gt[5]; bot = top + gt[5]
                roww = row_areas_deg(top, bot, gt[1], old_sphere(rec))
            else:
                roww = np.full(H_, abs(gt[1] * gt[5]))
            wgrid = np.broadcast_to(roww[:, None], A.shape)
            for v in np.unique(A[keep]):
                area[str(int(v))] = float(np.sum(wgrid[keep & (A == v)]))
                tie_area[str(int(v))] = float(np.sum(wgrid[keep & tie & (A == v)]))
            cls_grid = (A, keep, roww)
        else:
            # a large raster: counted at full resolution strip by strip (no area of interest, whole-number codes 0 to 65535)
            info['areas'] = 'counted at full resolution in strips'
            acc = np.zeros(65536)
            for r0 in range(0, H_, 2000):
                S_ = band.ReadAsArray(0, r0, W_, min(2000, H_ - r0)).astype(np.int64)
                if geographic:
                    top = gt[3] + (r0 + np.arange(S_.shape[0])) * gt[5]; bot = top + gt[5]
                    rw = row_areas_deg(top, bot, gt[1], old_sphere(rec))
                    acc += np.bincount(S_.ravel(), weights=np.repeat(rw, W_), minlength=65536)
                else:
                    acc += np.bincount(S_.ravel(), minlength=65536) * abs(gt[1] * gt[5])
            for v in np.nonzero(acc)[0]:
                if nd is None or v != nd:
                    area[str(int(v))] = float(acc[v])
    else:
        # polygons in degrees are measured after projecting them to the equal-area projection the page names in its record
        ea = None
        if geographic:
            e = lyr.GetExtent()
            lsrs = osr.SpatialReference(); lsrs.ImportFromProj4('+proj=laea +lat_0=%.6f +lon_0=%.6f +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs' % ((e[2] + e[3]) / 2, (e[0] + e[1]) / 2))
            s2 = osr.SpatialReference(); s2.ImportFromWkt(srs.ExportToWkt()); s2.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
            ea = osr.CoordinateTransformation(s2, lsrs)
        lyr.ResetReading()
        feat_info = {}                          # feature id -> (class, area, share of its extent that it fills)
        for f in lyr:
            v = f.GetField(field)
            if v is None:
                continue
            g = f.GetGeometryRef().Clone()
            if aoi_geom is not None:
                g = g.Intersection(aoi_geom)
                if g is None or g.IsEmpty():
                    continue
            if ea is not None:
                g.Transform(ea)
            area[str(v)] = area.get(str(v), 0.0) + g.GetArea()
            en = g.GetEnvelope(); ext = (en[1] - en[0]) * (en[3] - en[2])
            feat_info[f.GetFID()] = (str(v), g.GetArea(), g.GetArea() / ext if ext > 0 else 1.0)
    if is_raster and geographic and not old_sphere(rec):
        # the row areas against GDAL: the geodesic area of the outline of the whole grid, its parallels densified
        # (a parallel is not a geodesic; 2000 points per parallel leave an error far below 1e-7)
        xa, xb, ya, yb = gt[0], gt[0] + W_ * gt[1], gt[3], gt[3] + H_ * gt[5]
        ring = ogr.Geometry(ogr.wkbLinearRing)
        for i in range(2001):
            ring.AddPoint_2D(xa + (xb - xa) * i / 2000, yb)
        for i in range(2001):
            ring.AddPoint_2D(xb - (xb - xa) * i / 2000, ya)
        ring.AddPoint_2D(xa, yb)
        poly = ogr.Geometry(ogr.wkbPolygon); poly.AddGeometry(ring)
        s84 = osr.SpatialReference(); s84.ImportFromEPSG(4326); s84.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER); poly.AssignSpatialReference(s84)
        g_area = abs(poly.GeodesicArea())
        tops = gt[3] + np.arange(H_) * gt[5]
        r_area = float(row_areas_deg(tops, tops + gt[5], gt[1]).sum()) * W_
        check(abs(r_area - g_area) <= 1e-7 * g_area, 'pixel areas of the grid in degrees: the rows sum to %.1f m2, GDAL GeodesicArea of the outline %.1f m2 (relative difference %.1e, allowed 1e-7)' % (r_area, g_area, abs(r_area - g_area) / g_area))
    listed = {s['code']: s['area_m2'] for s in strata}
    for e in rec.get('excluded', []):
        listed[e['code']] = e['area_m2']
    tol = 1e-9 if (is_raster or not geographic) else 1e-6
    # with an area of interest a pixel whose centre lies on its edge may be counted either way: allow 3 pixels per class
    slack = 3 * abs(gt[1] * gt[5]) * (111320.0 ** 2 if geographic else 1) if (is_raster and aoi_geom is not None) else 0.0
    worst, worst_code, bad = 0.0, '', False
    for c, v in listed.items():
        ref = area.get(c, 0.0)
        d = abs(v - ref) / max(ref, 1e-9)
        if d > worst:
            worst, worst_code = d, c
        if abs(v - ref) > tol * ref + slack + tie_area.get(c, 0.0):
            bad = True
    if approx:
        # areas counted on an overview or on test places: no exact bound exists; the shares must agree within 1 percentage point
        ta, tb = sum(listed.values()), sum(area.get(c, 0.0) for c in listed)
        dsh = max(abs(v / ta - area.get(c, 0.0) / tb) for c, v in listed.items())
        check(set(listed) <= set(area) and dsh <= 0.01, 'class areas (%s): %d classes, largest difference of a share from the independent count %.3f percentage points (largest relative difference of an area %.1f %%, class %s); allowed 1 point' % (rec['area_source'], len(listed), 100 * dsh, 100 * worst, worst_code))
    else:
        nt = int(tie.sum()) if tie is not None else 0
        check(set(listed) == set(area) and not bad, 'class areas (%s): %d classes, largest relative difference from the independent count %.2e (class %s), tolerance %.0e%s' % (rec['area_source'], len(listed), worst, worst_code, tol,
              ', plus %d pixels whose centre lies exactly on the outline of the area of interest' % nt if nt else ''))
    if drawn and 'map_area_inside_ha' in drawn:
        check(abs(drawn['map_area_inside_ha'] * 1e4 - sum(listed.values())) <= 1.0, 'aoi.drawn.map_area_inside_ha (%.4f ha) is the sum of the class areas of the record (%.4f ha)' % (drawn['map_area_inside_ha'], sum(listed.values()) / 1e4))
        check_drawn_place(drawn, srs, (gt[0], gt[0] + gt[1] * W_, min(gt[3], gt[3] + gt[5] * H_), max(gt[3], gt[3] + gt[5] * H_)) if is_raster else lyr.GetExtent())
    tot = sum(listed[s['code']] for s in strata)
    check(max(abs(s['share'] - s['area_m2'] / tot) for s in strata) < 1e-12, 'shares equal area over the total area of the classes in the sample')

    # ---- 9. are the points of the largest stratum spread like the stratum itself? (chi-square over blocks of the map)
    if cls_grid is not None and D['type'] != 'systematic':
        from scipy.stats import chi2
        A, keep, roww = cls_grid
        big = max(strata, key=lambda s: sum(1 for c in codes if c == s['code']))
        sel = [k for k, c in enumerate(codes) if c == big['code']]
        K = 4
        rb = np.minimum((row[sel] * K) // H_, K - 1); cb = np.minimum((col[sel] * K) // W_, K - 1)
        obs = np.zeros((K, K)); np.add.at(obs, (rb, cb), 1)
        m = keep & (A == int(big['code']))
        # the same block rule for pixels as for the points above: block = floor(index * K / size)
        rr = np.minimum((np.arange(H_) * K) // H_, K - 1); cc = np.minimum((np.arange(W_) * K) // W_, K - 1)
        exp = np.zeros((K, K))
        colsum = np.zeros((H_, K))
        for bj in range(K):
            colsum[:, bj] = np.sum(m[:, cc == bj], axis=1) * roww
        for bi in range(K):
            exp[bi, :] = colsum[rr == bi, :].sum(axis=0)
        exp = exp.ravel() * len(sel) / exp.sum(); obs = obs.ravel()
        order = np.argsort(exp); eo, oo = [], []
        accE = accO = 0.0
        for k in order:                         # merge small blocks until each holds at least 5 expected points
            accE += exp[k]; accO += obs[k]
            if accE >= 5:
                eo.append(accE); oo.append(accO); accE = accO = 0.0
        if accE > 0 and eo:
            eo[-1] += accE; oo[-1] += accO
        if len(eo) >= 3:
            stat = float(sum((o - e) ** 2 / e for o, e in zip(oo, eo))); df = len(eo) - 1; p = float(chi2.sf(stat, df))
            info['uniformity'] = {'stratum': big['code'], 'n': len(sel), 'chi2': stat, 'df': df, 'p': p}
            check(p > 0.001, 'spread of the %d points of stratum %s %s over %d blocks of the map: chi-square %.2f, %d degrees of freedom, p = %.3f (a sanity check, not a proof)' % (len(sel), big['code'], big['name'], len(eo), stat, df, p))
    # ---- 9b. polygon maps: are the points spread like the areas? These two checks catch a sampler that favours
    #          compact polygons over sprawling ones (points per area must not depend on the shape of a polygon).
    #          Only without an edge buffer, because the areas of the record include that strip.
    if not is_raster and D['type'] != 'systematic' and not D['edge_buffer_m']:
        from scipy.stats import chi2
        main_ix = [k for k in range(len(rows)) if backup[k] == 0]

        def chi(obs, exp):
            order = np.argsort(exp); eo, oo = [], []
            accE = accO = 0.0
            for k in order:                     # merge small cells until each holds at least 5 expected points
                accE += exp[k]; accO += obs[k]
                if accE >= 5:
                    eo.append(accE); oo.append(accO); accE = accO = 0.0
            if accE > 0 and eo:
                eo[-1] += accE; oo[-1] += accO
            if len(eo) < 2:
                return None
            stat = float(sum((o - e) ** 2 / e for o, e in zip(oo, eo)))
            return stat, len(eo) - 1, float(chi2.sf(stat, len(eo) - 1))
        if D['type'] == 'simple-random' and len(main_ix) >= 200:
            cs = [s['code'] for s in strata]; tot_a = sum(area.get(c, 0.0) for c in cs)
            obs = np.array([sum(1 for k in main_ix if codes[k] == c) for c in cs], dtype=float)
            exp = np.array([area.get(c, 0.0) / tot_a * len(main_ix) for c in cs])
            r = chi(obs, exp)
            if r:
                worst_c = int(np.argmax(np.abs(obs - exp) / len(main_ix)))
                info['class_uniformity'] = {'n': len(main_ix), 'chi2': r[0], 'df': r[1], 'p': r[2]}
                check(r[2] > 0.001, 'simple random on polygons: points per class against the class areas of an independent measurement, %d points: chi-square %.2f, %d degrees of freedom, p = %.3f (largest difference of a share %.2f percentage points, class %s)' % (len(main_ix), r[0], r[1], r[2], 100 * abs(obs[worst_c] - exp[worst_c]) / len(main_ix), cs[worst_c]))
        # within one class of many polygons: the polygons sorted by how much of their extent they fill, cut into
        # groups of equal area; every group must hold its share of the points
        per = {}
        for k in main_ix:
            per[codes[k]] = per.get(codes[k], 0) + 1
        cand = [c for c in per if sum(1 for v in feat_info.values() if v[0] == c) >= 16 and per[c] >= 150]
        if cand:
            # the class where the test has most power: many points, and no single polygon that holds most of the area
            def power(c):
                aa = [v[1] for v in feat_info.values() if v[0] == c]
                return per[c] * (1 - max(aa) / sum(aa))
            c0 = max(cand, key=power)
            fl = sorted(((fid, v[1], v[2]) for fid, v in feat_info.items() if v[0] == c0 and v[1] > 0), key=lambda t: (t[2], t[0]))
            tot_a = sum(t[1] for t in fl); G = int(min(8, max(2, per[c0] // 40)))
            grp, acc = {}, 0.0
            for fid, a_, _ in fl:
                grp[fid] = min(G - 1, int(G * (acc + a_ / 2) / tot_a)); acc += a_
            exp = np.zeros(G); obs = np.zeros(G)
            for fid, a_, _ in fl:
                exp[grp[fid]] += a_
            sel = [k for k in main_ix if codes[k] == c0 and pt_fid[k] in grp]
            for k in sel:
                obs[grp[pt_fid[k]]] += 1
            exp = exp / tot_a * len(sel)
            r = chi(obs, exp)
            if r:
                info['polygon_uniformity'] = {'stratum': c0, 'n': len(sel), 'polygons': len(fl), 'groups': G, 'chi2': r[0], 'df': r[1], 'p': r[2]}
                check(r[2] > 0.001, 'spread of the %d points of class %s over its %d polygons, in %d groups from sprawling to compact polygons: chi-square %.2f, %d degrees of freedom, p = %.3f; the least compact group holds %d points for %.1f expected' % (len(sel), c0, len(fl), G, r[0], r[1], r[2], obs[0], exp[0]))
    if D['type'] == 'systematic' and len(rows) > 3:
        if geographic:
            from pyproj import Geod
            i, j = np.triu_indices(len(rows), 1); dist = np.array(Geod(ellps='WGS84').inv(X[i], Y[i], X[j], Y[j])[2])
        else:
            i, j = np.triu_indices(len(rows), 1); dist = np.hypot(X[i] - X[j], Y[i] - Y[j])
        M = np.full((len(rows), len(rows)), np.inf); M[i, j] = dist; M[j, i] = dist
        nn = float(np.median(M.min(axis=1))); sp = D['spacing_m']
        pxm = (abs(gt[5]) * 111000 if geographic else abs(gt[1])) if is_raster else 0
        check(abs(nn - sp) <= 0.02 * sp + 1.5 * pxm, 'systematic: median distance to the nearest point %.2f m, grid spacing %.2f m' % (nn, sp))
        A_tot = sum(s['area_m2'] for s in strata)
        check(abs(sp - math.sqrt(A_tot / D['n_planned_total'])) < 1e-6 * sp, 'systematic: spacing equals the square root of area over n (%.3f m)' % sp)
        check(abs(n_main - D['n_planned_total']) <= max(10, 0.15 * D['n_planned_total']), 'systematic: %d points for %d asked' % (n_main, D['n_planned_total']))

    print(('ALL CHECKS PASSED' if not FAILS else '%d CHECKS FAILED' % len(FAILS)) + ' (%d checks)' % len(RESULTS))
    if a.json:
        json.dump({'ok': not FAILS, 'checks': RESULTS, 'info': info}, open(a.json, 'w', encoding='utf-8'), indent=1)
    return 0 if not FAILS else 1


if __name__ == '__main__':
    sys.exit(main())
