# Point Verification: satellite bands added to an own image (js/composite.js), checked against GDAL Warp. AGPL-3.0-or-later
#
#   python -I tests/composite_gdal_check.py [gdal_input.json]     after node tests/e2e_composite.js (default tests/_shots/composite/gdal_input.json)
#   python -I tests/composite_gdal_check.py --make-bases DIR       write the two own images the test uses (GDAL, new files only)
#
# For every grid of the test (an own image in UTM 35N, one in UTM 34N, and coarser grids of 25 m and 50 m) and every
# method (nearest, bilinear, cubic), the satellite pixels the page read (the same arrays, in a MEM dataset with their
# NoData) are warped by GDAL onto the same target grid, with an exact transform (errorThreshold=0), and compared with
# the values the page computed. Pixels where every band of the own image is NoData are left out (the page sets the
# satellite bands to NoData there on purpose; GDAL does not know the own image).
#
# Tolerance: nearest must be identical, and NoData must fall on the same pixels for every method. Bilinear and cubic
# may differ by at most 0.01 DN (Sentinel-2 DN of 1000 to 15000): both keep the result as Float32, whose last bit there
# is 0.0001 to 0.001, and with a change of system the two transforms (proj4 on a mesh, PROJ exact) differ by about
# 1e-7 m, so the last bits can differ. On the coarser grids GDAL estimates the scale of the kernel for each chunk from
# the window it reads; the check sets it to the ratio of the pixel sizes (warp options XSCALE and YSCALE), which is
# what the page uses. GDAL 3.12 takes the 2 x 2 and 4 x 4 formulas above half a source pixel per target pixel and the
# scaled kernel (GWKResample) from there down; both are compared.
import sys, os, json, base64
import numpy as np
from osgeo import gdal, osr
gdal.UseExceptions()


def make_bases(out):
    os.makedirs(out, exist_ok=True)

    def write(path, epsg, x0, y0, px, w, h, bands):
        if os.path.exists(path):
            print('exists, kept:', path); return
        ds = gdal.GetDriverByName('GTiff').Create(path, w, h, len(bands), gdal.GDT_Float32, ['TILED=YES', 'BLOCKXSIZE=128', 'BLOCKYSIZE=128', 'COMPRESS=NONE', 'INTERLEAVE=PIXEL'])
        ds.SetGeoTransform([x0, px, 0, y0, 0, -px])
        s = osr.SpatialReference(); s.ImportFromEPSG(epsg); ds.SetProjection(s.ExportToWkt())
        for i, (name, a) in enumerate(bands):
            b = ds.GetRasterBand(i + 1); b.WriteArray(a.astype(np.float32)); b.SetNoDataValue(-9999); b.SetDescription(name)
        ds = None
        print('written', path)

    # 600 x 500 px at 0.5 m in UTM 35N; the top-left 40 x 40 block is NoData in every band
    w, h = 600, 500
    c = np.arange(w)[None, :].repeat(h, 0); r = np.arange(h)[:, None].repeat(w, 1)
    red = 0.1 + 0.0001 * c; green = 0.2 + 0.0001 * r; nir = 0.4 + 0.00005 * (c + r)
    for a in (red, green, nir): a[:40, :40] = -9999
    write(os.path.join(out, 'base_utm35.tif'), 32635, 460003.3, 4334996.7, 0.5, w, h, [('Red', red), ('Green', green), ('NIR', nir)])
    # 400 x 300 px at 0.75 m in UTM 34N over the same place
    src = osr.SpatialReference(); src.ImportFromEPSG(32635); dst = osr.SpatialReference(); dst.ImportFromEPSG(32634)
    for s_ in (src, dst): s_.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    x34, y34, _ = osr.CoordinateTransformation(src, dst).TransformPoint(460020.0, 4334990.0)
    w2, h2 = 400, 300
    c2 = np.arange(w2)[None, :].repeat(h2, 0); r2 = np.arange(h2)[:, None].repeat(w2, 1)
    write(os.path.join(out, 'base_utm34.tif'), 32634, round(x34, 3), round(y34, 3), 0.75, w2, h2,
          [('Red', 0.1 + 0.0001 * c2), ('Green', 0.2 + 0.0001 * r2), ('NIR', 0.4 + 0.00005 * (c2 + r2))])


DT = {'Uint16Array': (np.uint16, gdal.GDT_UInt16), 'Int16Array': (np.int16, gdal.GDT_Int16), 'Uint8Array': (np.uint8, gdal.GDT_Byte),
      'Float32Array': (np.float32, gdal.GDT_Float32), 'Float64Array': (np.float64, gdal.GDT_Float64), 'Uint32Array': (np.uint32, gdal.GDT_UInt32), 'Int32Array': (np.int32, gdal.GDT_Int32)}


def srs(epsg):
    s = osr.SpatialReference(); s.ImportFromEPSG(int(epsg)); return s.ExportToWkt()


def check(path):
    data = json.load(open(path))
    fails = 0
    for case in data['cases']:
        g = case['grid']; W, H = g['W'], g['H']
        mask = np.frombuffer(base64.b64decode(case['mask']), dtype=np.uint8).reshape(H, W).astype(bool)
        coarse = case['name'].startswith('coarse')
        for bi, bname in enumerate(case['bands']):
            s = [x for x in case['sat'] if x['name'] == bname][0]
            npt, gdt = DT[s['dtype']]
            arr = np.frombuffer(base64.b64decode(s['data']), dtype=npt).reshape(s['h'], s['w'])
            src = gdal.GetDriverByName('MEM').Create('', s['w'], s['h'], 1, gdt)
            src.SetGeoTransform([s['origin'][0], s['res'][0], 0, s['origin'][1], 0, s['res'][1]]); src.SetProjection(srs(s['crs']))
            if s['nodata'] is not None: src.GetRasterBand(1).SetNoDataValue(float(s['nodata']))   # before the pixels: in GDAL 3.12 a MEM band set to NoData afterwards is cleared
            src.GetRasterBand(1).WriteArray(arr)
            for m in ('nearest', 'bilinear', 'cubic'):
                page = np.frombuffer(base64.b64decode(case['methods'][m][bi]), dtype=np.float32).reshape(H, W)
                dst = gdal.GetDriverByName('MEM').Create('', W, H, 1, gdal.GDT_Float32)
                dst.SetGeoTransform([g['origin'][0], g['res'][0], 0, g['origin'][1], 0, g['res'][1]]); dst.SetProjection(srs(g['crs']))
                dst.GetRasterBand(1).SetNoDataValue(float('nan')); dst.GetRasterBand(1).Fill(float('nan'))
                wo = ['INIT_DEST=NO_DATA']
                if coarse:   # the scale of the kernel from the pixel sizes, as the page takes it (GDAL estimates it per chunk otherwise)
                    wo += ['XSCALE=%r' % (abs(s['res'][0]) / abs(g['res'][0])), 'YSCALE=%r' % (abs(s['res'][1]) / abs(g['res'][1]))]
                gdal.Warp(dst, src, options=gdal.WarpOptions(resampleAlg={'nearest': 'near'}.get(m, m), errorThreshold=0, dstNodata=float('nan'),
                                                            srcNodata=None if s['nodata'] is None else float(s['nodata']), warpOptions=wo))
                ref = dst.GetRasterBand(1).ReadAsArray().astype(np.float32)
                use = ~mask
                pn, rn = np.isnan(page) & use, np.isnan(ref) & use
                both = use & ~np.isnan(page) & ~np.isnan(ref)
                diff = np.abs(page[both].astype(np.float64) - ref[both].astype(np.float64))
                mx = float(diff.max()) if diff.size else 0.0
                tol = 0.0 if m == 'nearest' else 0.01
                nd_ok = np.array_equal(pn, rn)
                ok = nd_ok and mx <= tol
                if not ok: fails += 1
                where = ''
                if not nd_ok:
                    bad = np.argwhere(pn != rn)
                    where = ', NoData differs at %d pixels, e.g. row/col %s (page %s, GDAL %s)' % (len(bad), bad[0].tolist(), page[tuple(bad[0])], ref[tuple(bad[0])])
                elif diff.size and mx > tol:
                    k = np.argmax(np.abs(np.where(both, page.astype(np.float64) - ref, 0)))
                    where = ', worst at row/col %s' % (list(np.unravel_index(k, page.shape)),)
                print('%s  %-8s %-8s %-8s %7d px compared, NoData %s, largest difference %.6f DN (tolerance %g)%s' % (
                    'ok  ' if ok else 'FAIL', case['name'], bname, m, int(both.sum()), 'same' if nd_ok else 'DIFFERS', mx, tol, where))
    print('gdal', gdal.__version__)
    print('ALL PASSED' if not fails else '%d FAILED' % fails)
    return 1 if fails else 0


if __name__ == '__main__':
    if len(sys.argv) > 2 and sys.argv[1] == '--make-bases':
        make_bases(sys.argv[2]); sys.exit(0)
    here = os.path.dirname(os.path.abspath(__file__))
    sys.exit(check(sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, '_shots', 'composite', 'gdal_input.json')))
