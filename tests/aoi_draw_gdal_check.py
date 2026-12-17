# Point Verification: the two files of "Save as GeoJSON" and "Save as GeoPackage" (sample.html, step 2) opened with GDAL/OGR.
# AGPL-3.0-or-later
#
# Shares no code with the page. Run after tests/e2e_aoi_draw.js, which writes the manifest:
#   python -I tests/aoi_draw_gdal_check.py [tests/_shots/aoi_draw/manifest.json] [--arcpy]
# The manifest names the two files and holds what the page had: every polygon with its corners, name, note and area in
# square metres at full precision, and the checksum of the geometry.
# Checks, for both files: GDAL opens them without a warning; one layer of polygons in EPSG:4326 with the fields id, name,
# note, area_ha; every polygon valid and simple (GEOS), counterclockwise, with the corners, name and note of the page;
# area_ha against pyproj Geod and GDAL GeodesicArea on WGS 84; the checksum of the canonical geometry "pv-aoi-1",
# computed here from the geometry OGR reads. For the GeoJSON: RFC 7946 (no crs member, closed rings) and the file-level
# metadata. For the GeoPackage: the SQLite header, the tables the standard asks for, the metadata in gpkg_metadata and
# gpkg_metadata_reference, the validator of GDAL (validate_gpkg.py) when it is installed, and SQLite's own checks.
# --arcpy also opens both files with ArcGIS Pro (arcpy), when it is there and licensed.
# Needs GDAL and pyproj (the Python of ArcGIS Pro has them; it is only read). Exit code 1 when a check fails.
import hashlib, json, os, sqlite3, struct, sys

FAILS, N = [], [0]


def check(ok, msg):
    N[0] += 1
    if not ok:
        FAILS.append(msg)
    print(('   ok  ' if ok else ' FAIL  ') + msg)


def canonical_geometry(polys):
    """The canonical text 'pv-aoi-1', written from its definition: polys is a list of polygons, each a list of rings."""
    def fix(v):
        s = '%.7f' % v
        return s[1:] if s.startswith('-') and float(s) == 0 else s

    def ring_text(pts, outer):
        r = [(float('%.7f' % float(p[0])), float('%.7f' % float(p[1]))) for p in pts]
        if len(r) > 1 and r[0] == r[-1]:
            r = r[:-1]
        twice = 0.0
        for i in range(len(r)):
            x1, y1 = r[i]; x2, y2 = r[(i + 1) % len(r)]
            twice += x1 * y2 - x2 * y1
        if (twice < 0) == outer:
            r.reverse()
        k = min(range(len(r)), key=lambda i: r[i])
        r = r[k:] + r[:k]
        r.append(r[0])
        return ','.join('%s %s' % (fix(x), fix(y)) for x, y in r)
    lines = sorted('|'.join([ring_text(p[0], True)] + sorted(ring_text(h, False) for h in p[1:])) for p in polys)
    return '\n'.join(['pv-aoi-1'] + lines)


def geometry_sha(polys):
    return hashlib.sha256(canonical_geometry(polys).encode('utf-8')).hexdigest()


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    here = os.path.dirname(os.path.abspath(__file__))
    man_path = args[0] if args else os.path.join(here, '_shots', 'aoi_draw', 'manifest.json')
    man = json.load(open(man_path, encoding='utf-8'))
    from osgeo import gdal, ogr, osr
    from pyproj import Geod
    msgs = []
    gdal.PushErrorHandler(lambda cls, num, msg: msgs.append('%s %s: %s' % ({2: 'warning', 3: 'error', 4: 'fatal'}.get(cls, 'debug'), num, msg)))
    gdal.UseExceptions(); ogr.UseExceptions(); osr.UseExceptions()
    geod = Geod(ellps='WGS84')
    P = man['polygons']
    want_sum = man['checksum']

    # ---- the page's own numbers, before any file
    check(geometry_sha([[p['ring']] for p in P]) == want_sum, 'the checksum of the page equals the canonical geometry pv-aoi-1 computed here from its corners: %s' % want_sum)
    worst_abs = worst_rel = 0.0
    for p in P:
        a = abs(geod.polygon_area_perimeter([c[0] for c in p['ring']], [c[1] for c in p['ring']])[0])
        worst_abs = max(worst_abs, abs(p['area_m2'] - a)); worst_rel = max(worst_rel, abs(p['area_m2'] - a) / a)
    check(all(abs(p['area_m2'] - abs(geod.polygon_area_perimeter([c[0] for c in p['ring']], [c[1] for c in p['ring']])[0])) <= 1e-3 + 1e-9 * p['area_m2'] for p in P),
          'geodesic area of the page at full precision against pyproj Geod (WGS 84), %d polygons: largest difference %.2e m2 (relative %.1e); allowed 0.001 m2 + 1e-9' % (len(P), worst_abs, worst_rel))

    for kind in ('geojson', 'gpkg'):
        path = man[kind]; name = os.path.basename(path); tag = 'GeoJSON' if kind == 'geojson' else 'GeoPackage'
        before = len(msgs)
        ds = gdal.OpenEx(path, gdal.OF_VECTOR)
        check(ds is not None and ds.GetDriver().ShortName == ('GeoJSON' if kind == 'geojson' else 'GPKG') and ds.GetLayerCount() == 1, '%s: GDAL %s opens %s with the %s driver, one layer' % (tag, gdal.__version__, name, ds.GetDriver().ShortName))
        lyr = ds.GetLayer(0); srs = lyr.GetSpatialRef()
        check(lyr.GetName() == 'area_of_interest' and ogr.GT_Flatten(lyr.GetGeomType()) == ogr.wkbPolygon and lyr.GetFeatureCount() == len(P), '%s: layer "%s" of %d polygons' % (tag, lyr.GetName(), lyr.GetFeatureCount()))
        check(srs is not None and srs.GetAuthorityName(None) == 'EPSG' and srs.GetAuthorityCode(None) == '4326' and srs.IsGeographic() == 1 and abs(srs.GetSemiMajor() - 6378137.0) < 1e-6 and abs(srs.GetInvFlattening() - 298.257223563) < 1e-9,
              '%s: coordinate system EPSG:4326 (WGS 84), longitude then latitude in the file' % tag)
        fields = [(d.GetName(), d.GetFieldTypeName(d.GetType())) for d in lyr.schema]
        check([f[0] for f in fields] == ['id', 'name', 'note', 'area_ha'] and fields[0][1] in ('Integer', 'Integer64') and fields[1][1] == 'String' and fields[2][1] == 'String' and fields[3][1] == 'Real', '%s: fields %s' % (tag, ', '.join('%s (%s)' % f for f in fields)))
        feats = sorted(((f.GetField('id'), f) for f in lyr), key=lambda t: t[0])
        ok_geom = ok_attr = ok_ring = True
        worst = worst_g = total = 0.0
        rings = []
        for (fid, f), p in zip(feats, P):
            g = f.GetGeometryRef()
            pts = [pt[:2] for pt in g.GetGeometryRef(0).GetPoints()]
            rings.append([pts])
            signed = geod.polygon_area_perimeter([c[0] for c in pts], [c[1] for c in pts])[0]
            ok_geom = ok_geom and g.GetGeometryCount() == 1 and g.IsValid() and g.IsSimple() and not g.IsEmpty() and pts[0] == pts[-1] and signed > 0   # pyproj: positive for counterclockwise
            ok_ring = ok_ring and len(pts) == len(p['ring']) + 1 and all(abs(a[0] - b[0]) == 0 and abs(a[1] - b[1]) == 0 for a, b in zip(pts, p['ring'] + [p['ring'][0]]))
            ok_attr = ok_attr and fid == p['id'] and f.GetField('name') == p['name'] and f.GetField('note') == p['note']
            worst = max(worst, abs(f.GetField('area_ha') * 1e4 - abs(signed)))
            g.AssignSpatialReference(srs)
            worst_g = max(worst_g, abs(abs(g.GeodesicArea()) - abs(signed)) / abs(signed))
            total += abs(signed)
        check(ok_geom, '%s: every polygon is valid and simple (GEOS), one closed outline, counterclockwise' % tag)
        check(ok_ring, '%s: the corners OGR reads equal those of the page exactly (7 decimals)' % tag)
        check(ok_attr, '%s: id, name and note equal those typed on the page (%s)' % (tag, '; '.join(repr(p['name']) for p in P)))
        check(worst <= 0.5 + 1e-9 * total and worst_g < 1e-9, '%s: area_ha equals the geodesic area of pyproj Geod within the 1 m2 it is written to (largest difference %.3f m2); GDAL GeodesicArea agrees with pyproj to %.1e' % (tag, worst, worst_g))
        got = geometry_sha(rings)
        check(got == want_sum, '%s: the checksum of the canonical geometry of what OGR reads equals the page: %s' % (tag, got))
        lmd = lyr.GetMetadata()
        ds = None

        if kind == 'geojson':
            raw = open(path, encoding='utf-8').read(); gj = json.loads(raw); md = gj.get('metadata') or {}
            check(gj.get('type') == 'FeatureCollection' and 'crs' not in gj and all(f['type'] == 'Feature' and f['geometry']['type'] == 'Polygon' and list(f['properties'].keys()) == ['id', 'name', 'note', 'area_ha'] for f in gj['features'])
                  and all(abs(c[0]) <= 180 and abs(c[1]) <= 90 for f in gj['features'] for c in f['geometry']['coordinates'][0]), 'GeoJSON: RFC 7946 FeatureCollection, no crs member, positions as longitude, latitude')
            check(md.get('purpose') == 'area of interest' and md.get('app') == 'Point Verification' and md.get('app_version') == man['app_version'] and md.get('crs') == 'EPSG:4326' and md.get('polygons') == len(P)
                  and abs(md.get('total_area_ha', 0) * 1e4 - total) <= 0.5 + 1e-9 * total and md.get('geometry_sha256') == want_sum and md.get('geometry_canonical') == 'pv-aoi-1' and str(md.get('created_utc', '')).endswith('Z'),
                  'GeoJSON: file-level metadata (purpose, app %s, created_utc %s, crs, %d polygons, total %.4f ha, checksum)' % (md.get('app_version'), md.get('created_utc'), md.get('polygons', 0), md.get('total_area_ha', 0)))
            gj_md = md
        else:
            head = open(path, 'rb').read(100)
            check(head[:16] == b'SQLite format 3\x00' and struct.unpack('>I', head[68:72])[0] == 0x47504B47 and struct.unpack('>I', head[60:64])[0] == 10200, 'GeoPackage: SQLite 3 file, application id "GPKG", user version 10200 (GeoPackage 1.2)')
            db = sqlite3.connect('file:' + path.replace('\\', '/') + '?mode=ro', uri=True)
            q = lambda sql, *a: db.execute(sql, a).fetchall()
            tables = set(r[0] for r in q("SELECT name FROM sqlite_master WHERE type='table'"))
            check({'gpkg_spatial_ref_sys', 'gpkg_contents', 'gpkg_geometry_columns', 'gpkg_extensions', 'gpkg_metadata', 'gpkg_metadata_reference', 'area_of_interest'} <= tables, 'GeoPackage: tables %s' % ', '.join(sorted(t for t in tables if not t.startswith('sqlite_'))))
            srs_rows = dict((r[0], r[1:]) for r in q('SELECT srs_id, organization, organization_coordsys_id, definition FROM gpkg_spatial_ref_sys'))
            s2 = osr.SpatialReference(); s2.ImportFromWkt(srs_rows[4326][2])
            check(set(srs_rows) >= {4326, -1, 0} and srs_rows[4326][0].upper() == 'EPSG' and srs_rows[4326][1] == 4326 and s2.GetAuthorityCode(None) == '4326' and srs_rows[-1][2] == 'undefined' and srs_rows[0][2] == 'undefined', 'GeoPackage: gpkg_spatial_ref_sys holds EPSG:4326 (its definition is read by PROJ) and the two undefined systems')
            c = q("SELECT table_name, data_type, identifier, last_change, min_x, min_y, max_x, max_y, srs_id FROM gpkg_contents")
            xs = [pt[0] for r in rings for pt in r[0]]; ys = [pt[1] for r in rings for pt in r[0]]
            check(len(c) == 1 and c[0][0] == 'area_of_interest' and c[0][1] == 'features' and c[0][8] == 4326 and c[0][4:8] == (min(xs), min(ys), max(xs), max(ys)) and c[0][3].endswith('Z') and 'T' in c[0][3], 'GeoPackage: gpkg_contents names the feature table, its extent and EPSG:4326 (last_change %s)' % c[0][3])
            gc = q('SELECT table_name, column_name, geometry_type_name, srs_id, z, m FROM gpkg_geometry_columns')
            check(gc == [('area_of_interest', 'geom', 'POLYGON', 4326, 0, 0)], 'GeoPackage: gpkg_geometry_columns: %s' % (gc,))
            blob = q('SELECT geom FROM area_of_interest ORDER BY id')[0][0]
            check(blob[:2] == b'GP' and blob[2] == 0 and blob[3] == 3 and struct.unpack('<i', blob[4:8])[0] == 4326 and blob[40] == 1 and struct.unpack('<I', blob[41:45])[0] == 3, 'GeoPackage: geometry as GeoPackage binary (header "GP", little endian, envelope, srs 4326) with WKB Polygon')
            ext = q("SELECT table_name, extension_name, scope FROM gpkg_extensions ORDER BY table_name")
            check(ext == [('gpkg_metadata', 'gpkg_metadata', 'read-write'), ('gpkg_metadata_reference', 'gpkg_metadata', 'read-write')], 'GeoPackage: the metadata extension is registered in gpkg_extensions')
            mrows = q('SELECT m.id, m.md_scope, m.md_standard_uri, m.mime_type, m.metadata, r.reference_scope, r.table_name, r.column_name, r.row_id_value, r.timestamp FROM gpkg_metadata m JOIN gpkg_metadata_reference r ON r.md_file_id = m.id ORDER BY m.id')
            jm = [r for r in mrows if r[3] == 'application/json']
            md = json.loads(jm[0][4]) if jm else {}
            check(len(mrows) == 2 and len(jm) == 1 and all(r[1] == 'dataset' and r[5] == 'table' and r[6] == 'area_of_interest' and r[7] is None and r[8] is None and r[9].endswith('Z') for r in mrows),
                  'GeoPackage: gpkg_metadata holds the metadata (JSON, and the same items for GDAL), tied to the table in gpkg_metadata_reference')
            same = all(md.get(k) == gj_md.get(k) for k in gj_md if k != 'created_utc')
            check(same and md.get('geometry_sha256') == want_sum and str(md.get('created_utc', '')).endswith('Z'), 'GeoPackage: the metadata equals that of the GeoJSON (purpose, app, crs, polygons, total area, checksum; created_utc %s)' % md.get('created_utc'))
            check(lmd.get('PURPOSE') == 'area of interest' and lmd.get('GEOMETRY_SHA256') == want_sum and lmd.get('APP') == 'Point Verification' and lmd.get('CRS') == 'EPSG:4326' and any(k.startswith('GPKG_METADATA_ITEM_') for k in lmd),
                  'GeoPackage: GDAL shows the metadata on the layer (PURPOSE, APP, CRS, TOTAL_AREA_HA %s, GEOMETRY_SHA256)' % lmd.get('TOTAL_AREA_HA'))
            check(q('PRAGMA integrity_check') == [('ok',)] and q('PRAGMA foreign_key_check') == [], 'GeoPackage: SQLite integrity_check ok, no broken foreign key')
            db.close()
            try:
                from osgeo_utils.samples import validate_gpkg
                bad = validate_gpkg.check(path, abort_at_first_error=False, verbose=False, extra_checks=True, warning_as_error=True)
                check(not bad, 'GeoPackage: validate_gpkg.py of GDAL (extra checks, warnings as errors) finds %s' % ('nothing' if not bad else bad))
            except ImportError:
                print('       validate_gpkg.py of GDAL is not installed here: skipped')
        new = msgs[before:]
        check(not new, '%s: GDAL gave no warning and no error%s' % (tag, '' if not new else ': ' + ' | '.join(new)))

    if '--arcpy' in sys.argv:
        try:
            import arcpy
        except Exception as e:                      # not installed, or no licence
            print('       arcpy is not available here (%s): skipped' % str(e).split('\n')[0])
            arcpy = None
        if arcpy is not None:
            for kind, src in (('GeoPackage', man['gpkg'] + '\\main.area_of_interest'),):
                d = arcpy.Describe(src)
                rows = sorted(arcpy.da.SearchCursor(src, ['id', 'name', 'note', 'area_ha', 'SHAPE@']), key=lambda r: r[0])
                worst = max(abs(r[4].getArea('GEODESIC', 'SQUAREMETERS') - p['area_m2']) / p['area_m2'] for r, p in zip(rows, P))
                check(d.shapeType == 'Polygon' and d.spatialReference.factoryCode == 4326 and len(rows) == len(P) and all(r[1] == p['name'] and r[2] == p['note'] for r, p in zip(rows, P)) and worst < 1e-6 and arcpy.GetMessages(1) == '',
                      'arcpy %s opens the %s: %d polygons in EPSG:4326 with names and notes; its geodesic area agrees with the page to %.1e; no warning' % (arcpy.GetInstallInfo()['Version'], kind, len(rows), worst))
            fs = arcpy.conversion.JSONToFeatures(man['geojson'], 'memory\\aoi_from_geojson', 'POLYGON')
            rows = sorted(arcpy.da.SearchCursor('memory\\aoi_from_geojson', ['id', 'name', 'note', 'SHAPE@']), key=lambda r: r[0])
            worst = max(abs(r[3].getArea('GEODESIC', 'SQUAREMETERS') - p['area_m2']) / p['area_m2'] for r, p in zip(rows, P))
            check(len(rows) == len(P) and all(r[1] == p['name'] and r[2] == p['note'] for r, p in zip(rows, P)) and worst < 1e-6 and arcpy.Describe('memory\\aoi_from_geojson').spatialReference.factoryCode == 4326 and fs.maxSeverity == 0,
                  'arcpy reads the GeoJSON (JSON To Features): %d polygons in EPSG:4326 with names and notes; geodesic area agrees to %.1e; no warning' % (len(rows), worst))
            arcpy.management.Delete('memory\\aoi_from_geojson')

    print(('ALL CHECKS PASSED' if not FAILS else '%d CHECKS FAILED' % len(FAILS)) + ' (%d checks)' % N[0])
    return 0 if not FAILS else 1


if __name__ == '__main__':
    sys.exit(main())
