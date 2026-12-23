# Point Verification: index views from reflectance, an independent calculation with GDAL and numpy. AGPL-3.0-or-later
#
#   python tests/reflectance_gdal_check.py --make [--drone image.tif]   write the test images of tests/e2e_reflectance.js
#   python tests/reflectance_gdal_check.py                              check what the page wrote (run e2e_reflectance.js first)
#
# The test images hold surface reflectance packed as whole numbers, the way the providers store it, made from the two
# demo images (which are reflectance in floating point):
#   Landsat Collection 2 Level-2          DN = (reflectance + 0.2) / 0.0000275      reflectance = DN x 0.0000275 - 0.2
#                                         temperature in kelvin = DN x 0.00341802 + 149
#   Sentinel-2 L2A, baseline 04.00 on     DN = reflectance x 10000 + 1000           reflectance = (DN - 1000) / 10000
#   Sentinel-2 L2A, earlier baselines     DN = reflectance x 10000                  reflectance = DN / 10000
# DN 0 is NoData. An index (a - b) / (a + b) is computed here from the stored integers with the formula of the provider,
# never with the code of the page. In NDVI, NDRE and GNDVI a pixel with a negative reflectance in either band has no value;
# in NDWI and NBR a negative reflectance counts as 0, and where both bands are then 0 the index has no value. The check compares, for every pixel of every image, the index the page computed, the stretch it took from the
# overview, and the scale and offset in the GeoTIFF copy the page saved.
import json
import os
import sys

import numpy as np
from osgeo import gdal, osr

gdal.UseExceptions()
gdal.SetConfigOption('GDAL_PAM_ENABLED', 'NO')          # never write .aux.xml beside a file that is read
gdal.SetConfigOption('TIFF_USE_OVR', 'NO')              # overviews inside the file (the GDAL of ArcGIS Pro writes .ovr files otherwise)

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DEMO = os.path.join(ROOT, 'demo')
OUT = os.path.join(HERE, '_shots', 'reflectance')
NODATA_CODE, NOVALUE_CODE = -9999.0, 9999.0            # in the files of expected and computed values: NoData, no index value

INDICES = {'ndvi': ('NIR', 'Red'), 'ndre': ('NIR', 'RedEdge'), 'gndvi': ('NIR', 'Green'), 'ndwi': ('Green', 'NIR'), 'nbr': ('NIR', 'SWIR2')}
VEGETATION = ('ndvi', 'ndre', 'gndvi')                  # a negative band: no value (it would read as dense vegetation over the sea)
L_SCALE, L_OFFSET = 0.0000275, -0.2
T_SCALE, T_OFFSET = 0.00341802, 149.0

fails = 0
count = 0


def check(ok, what):
    global fails, count
    count += 1
    if not ok:
        fails += 1
    print(('  ok    ' if ok else '  FAIL  ') + what)


def read(path):
    ds = gdal.Open(path, gdal.GA_ReadOnly)
    names = [ds.GetRasterBand(i + 1).GetDescription() for i in range(ds.RasterCount)]
    arr = np.stack([ds.GetRasterBand(i + 1).ReadAsArray() for i in range(ds.RasterCount)])
    nd = ds.GetRasterBand(1).GetNoDataValue()
    return ds, names, arr, nd


def write(path, arrays, names, gt, wkt, nodata, scale=None, offset=None, dtype=gdal.GDT_UInt16, overviews=True):
    h, w = arrays[0].shape
    ds = gdal.GetDriverByName('GTiff').Create(path, w, h, len(arrays), dtype, ['TILED=YES', 'BLOCKXSIZE=128', 'BLOCKYSIZE=128', 'COMPRESS=DEFLATE'])
    ds.SetGeoTransform(gt)
    ds.SetProjection(wkt)
    for k, a in enumerate(arrays):
        b = ds.GetRasterBand(k + 1)
        b.WriteArray(a)
        if nodata is not None:
            b.SetNoDataValue(nodata)
        if names:
            b.SetDescription(names[k])
        if scale is not None and scale[k] is not None:
            b.SetScale(scale[k])
        if offset is not None and offset[k] is not None:
            b.SetOffset(offset[k])
    if overviews:
        gdal.SetConfigOption('COMPRESS_OVERVIEW', 'DEFLATE')
        ds.BuildOverviews('AVERAGE', [2, 4])
    ds = None


def landsat_dn():
    """the Landsat demo image as the provider stores it, with a few pixels set by hand (see MARKS)"""
    ds, names, a, nd = read(os.path.join(DEMO, 'landsat9_c2l2_lesvos_demo.tif'))
    bad = np.any(a == nd, axis=0) | np.any(~np.isfinite(a), axis=0)
    dn = np.zeros(a.shape, dtype=np.uint16)
    for k, nm in enumerate(names):
        if nm == 'Thermal':
            v = np.round((a[k].astype(np.float64) + 273.15 - T_OFFSET) / T_SCALE)
        else:
            v = np.round((a[k].astype(np.float64) - L_OFFSET) / L_SCALE)
        dn[k] = np.clip(v, 1, 65535).astype(np.uint16)
    dn[:, bad] = 0
    i = {nm: k for k, nm in enumerate(names)}
    dn[:, 0:10, 0:10] = 0                                         # a block of NoData
    dn[i['Red'], 20:30, 0:10] = 7000; dn[i['NIR'], 20:30, 0:10] = 7100; dn[i['Green'], 20:30, 0:10] = 7050; dn[i['SWIR2'], 20:30, 0:10] = 7200   # every band below 0: no index value
    dn[i['Red'], 30:40, 0:10] = 7000; dn[i['NIR'], 30:40, 0:10] = 8000     # red below 0, NIR above: NDVI has no value (counted as 0 it would be 1)
    dn[i['Red'], 40:50, 0:10] = 8000; dn[i['NIR'], 40:50, 0:10] = 7000     # NIR below 0, red above: NDVI has no value; NBR = -1
    dn[i['NIR'], 50, 0] = 20545; dn[i['Red'], 50, 0] = 10655               # reflectance 0.365 and 0.093: NDVI 0.594, from the integers 0.317
    dn[i['NIR'], 51, 0] = 0                                                # one band NoData only: the index is NoData there
    return ds, names, dn


MARKS = {'nodata': [5, 5], 'novalue': [5, 25], 'plus1': [5, 35], 'minus1': [5, 45], 'usgs': [0, 50], 'nodata_one_band': [0, 51]}   # [column, row]


def sentinel_dn(offset):
    """a window of the Sentinel-2 demo image as the provider stores it, with (1000) or without (0) the offset"""
    ds, names, a, nd = read(os.path.join(DEMO, 'sentinel2_l2a_lesvos_demo.tif'))
    a = a[:, 250:550, 250:550]
    bad = np.any(a == nd, axis=0) | np.any(~np.isfinite(a), axis=0)
    dn = np.clip(np.round(a.astype(np.float64) * 10000 + offset), 1, 32767).astype(np.uint16)
    dn[:, bad] = 0
    i = {nm: k for k, nm in enumerate(names)}
    dn[:, 0:10, 0:10] = 0
    if offset:
        dn[i['Red'], 20:30, 0:10] = 990; dn[i['NIR'], 20:30, 0:10] = 960; dn[i['Green'], 20:30, 0:10] = 1000; dn[i['RedEdge'], 20:30, 0:10] = 999; dn[i['SWIR2'], 20:30, 0:10] = 900   # at or below 0
        dn[i['Red'], 30:40, 0:10] = 990; dn[i['NIR'], 30:40, 0:10] = 1500
    gt = list(ds.GetGeoTransform())
    gt[0] += 250 * gt[1]
    gt[3] += 250 * gt[5]
    return ds, names, dn, gt


def index(a, b, vegetation):
    """(a - b) / (a + b) of two reflectances; no value is NaN: for a vegetation index where a band is negative, for the
    others a negative band counts as 0; both 0 gives no value"""
    if vegetation:
        s = a + b
        with np.errstate(divide='ignore', invalid='ignore'):
            return np.where((a >= 0) & (b >= 0) & (s > 0), (a - b) / s, np.nan)
    a = np.where(a < 0, 0.0, a)
    b = np.where(b < 0, 0.0, b)
    s = a + b
    with np.errstate(divide='ignore', invalid='ignore'):
        return np.where(s > 0, (a - b) / s, np.nan)


def expected(dn, names, refl, nodata=0):
    """per index: float64 image, NODATA_CODE where a band of the index is NoData, NOVALUE_CODE where it has no value"""
    out = {}
    i = {nm: k for k, nm in enumerate(names)}
    for k, (x, y) in INDICES.items():
        if x not in i or y not in i:
            continue
        a, b = dn[i[x]], dn[i[y]]
        v = index(refl(a.astype(np.float64)), refl(b.astype(np.float64)), k in VEGETATION)
        v = np.where(np.isnan(v), NOVALUE_CODE, v)
        v = np.where((a == nodata) | (b == nodata), NODATA_CODE, v)
        out[k] = v
    return out


def stretches(dn, names, refl, nodata=0):
    """per index: the 2nd and 98th percentile of its values over the pixels where both bands are data and neither
    reflectance is negative (a pixel with a negative band is the end of the range by rule, not a measurement)"""
    out = {}
    i = {nm: k for k, nm in enumerate(names)}
    for k, (x, y) in INDICES.items():
        if x not in i or y not in i:
            continue
        a, b = dn[i[x]], dn[i[y]]
        ra, rb = refl(a.astype(np.float64)), refl(b.astype(np.float64))
        ok = (a != nodata) & (b != nodata) & (ra >= 0) & (rb >= 0) & (ra + rb > 0)
        if not ok.any():
            out[k] = [-1.0, 1.0]
            continue
        v = (ra[ok] - rb[ok]) / (ra[ok] + rb[ok])
        p, q = np.percentile(v, [2, 98])
        out[k] = [float(max(-1.0, p)), float(min(1.0, q))]
    return out


def overview_dn(path):
    ds = gdal.Open(path, gdal.GA_ReadOnly)
    return np.stack([ds.GetRasterBand(i + 1).GetOverview(0).ReadAsArray() for i in range(ds.RasterCount)])


REFL = {
    'landsat': lambda dn: dn * L_SCALE + L_OFFSET,
    's2_offset': lambda dn: (dn + -1000.0) / 10000.0,
    's2_plain': lambda dn: dn / 10000.0,
}
IMAGES = {'l9_packed.tif': 'landsat', 'l9_plain.tif': 'landsat', 's2_offset.tif': 's2_offset', 's2_no_offset.tif': 's2_plain'}


def make(drone):
    os.makedirs(OUT, exist_ok=True)
    info = {'marks': MARKS, 'images': {}, 'codes': {'nodata': NODATA_CODE, 'novalue': NOVALUE_CODE}}
    ds, names, dn = landsat_dn()
    gt, wkt = ds.GetGeoTransform(), ds.GetProjection()
    sc = [T_SCALE if n == 'Thermal' else L_SCALE for n in names]
    of = [T_OFFSET if n == 'Thermal' else L_OFFSET for n in names]
    write(os.path.join(OUT, 'l9_packed.tif'), dn, names, gt, wkt, 0, sc, of)
    write(os.path.join(OUT, 'l9_plain.tif'), dn, names, gt, wkt, 0)
    for off, name in ((1000, 's2_offset.tif'), (0, 's2_no_offset.tif')):
        ds2, n2, d2, gt2 = sentinel_dn(off)
        write(os.path.join(OUT, name), d2, n2, gt2, ds2.GetProjection(), 0, [0.0001] * len(n2), ([-0.1] * len(n2)) if off else None)
        # the same pixels as single-band files, as a catalogue serves a scene (Planetary Computer names): no NoData tag in
        # the files with the offset, as in the newer products
        folder = os.path.join(OUT, 'pc_offset' if off else 'pc_no_offset')
        os.makedirs(folder, exist_ok=True)
        i = {nm: k for k, nm in enumerate(n2)}
        for asset, src in (('B02', 'Blue'), ('B03', 'Green'), ('B04', 'Red'), ('B05', 'RedEdge'), ('B06', 'RedEdge'), ('B07', 'RedEdge'), ('B08', 'NIR'), ('B8A', 'NIR'), ('B11', 'SWIR1'), ('B12', 'SWIR2')):
            write(os.path.join(folder, asset + '.tif'), [d2[i[src]]], None, gt2, ds2.GetProjection(), None if off else 0, overviews=False)
        info['images'][name] = {'names': n2, 'width': int(d2.shape[2]), 'height': int(d2.shape[1]), 'origin': [gt2[0], gt2[3]], 'pixel': gt2[1], 'epsg': 32635}
    info['images']['l9_packed.tif'] = {'names': names, 'width': int(dn.shape[2]), 'height': int(dn.shape[1]), 'origin': [gt[0], gt[3]], 'pixel': gt[1], 'epsg': 32635}
    info['images']['l9_plain.tif'] = dict(info['images']['l9_packed.tif'])
    # what the page must compute
    for name, kind in IMAGES.items():
        _, nm, d, _ = read(os.path.join(OUT, name))
        exp = expected(d, nm, REFL[kind])
        info['images'][name]['stretch'] = stretches(overview_dn(os.path.join(OUT, name)), nm, REFL[kind])
        info['images'][name]['counts_plus_minus_one'] = {k: int(((v == 1.0) | (v == -1.0)).sum()) for k, v in exp.items()}
        info['images'][name]['counts'] = {k: {'nodata': int((v == NODATA_CODE).sum()), 'novalue': int((v == NOVALUE_CODE).sum())} for k, v in exp.items()}
        for k, v in exp.items():
            v.astype('<f8').tofile(os.path.join(OUT, 'expected_' + name.replace('.tif', '') + '_' + k + '.bin'))
    # the index of the stored integers of the Landsat image, as 0.4.8 drew it (for the old project of the test)
    _, nm, d, _ = read(os.path.join(OUT, 'l9_packed.tif'))
    ovd = overview_dn(os.path.join(OUT, 'l9_packed.tif')).astype(np.float64)
    i = {n: k for k, n in enumerate(nm)}
    ok = (ovd[i['NIR']] != 0) & (ovd[i['Red']] != 0)
    raw = (ovd[i['NIR']][ok] - ovd[i['Red']][ok]) / (ovd[i['NIR']][ok] + ovd[i['Red']][ok])
    info['images']['l9_packed.tif']['stretch_of_stored_integers'] = {'ndvi': [float(np.percentile(raw, 2)), float(np.percentile(raw, 98))]}
    if drone and os.path.exists(drone):
        # a window of a drone image in reflectance (floating point), copied as it is: bands, names, NoData
        src = gdal.Open(drone, gdal.GA_ReadOnly)
        w = h = 600
        x0, y0 = (src.RasterXSize - w) // 2, (src.RasterYSize - h) // 2
        gdal.Translate(os.path.join(OUT, 'drone_window.tif'), src, srcWin=[x0, y0, w, h], creationOptions=['TILED=YES', 'BLOCKXSIZE=128', 'BLOCKYSIZE=128', 'COMPRESS=DEFLATE'])
        d = gdal.Open(os.path.join(OUT, 'drone_window.tif'), gdal.GA_Update)
        d.BuildOverviews('AVERAGE', [2, 4])
        d = None
        info['drone'] = 'drone_window.tif'
    json.dump(info, open(os.path.join(OUT, 'expected.json'), 'w'), indent=1)
    print('made the test images in ' + OUT)


def verify():
    p = os.path.join(OUT, 'page.json')
    if not os.path.exists(p):
        print('Nothing to check: run node tests/e2e_reflectance.js first (it writes tests/_shots/reflectance/page.json).')
        sys.exit(2)
    page = json.load(open(p))
    print('1. the provider formulas')
    check(abs((20545 * L_SCALE + L_OFFSET) - 0.3649875) < 1e-12 and abs((10655 * L_SCALE + L_OFFSET) - 0.0930125) < 1e-12, 'Landsat DN 20545 and 10655 are reflectance 0.365 and 0.093 (DN x 0.0000275 - 0.2)')
    nir, red = 20545 * L_SCALE + L_OFFSET, 10655 * L_SCALE + L_OFFSET
    check(abs((nir - red) / (nir + red) - 0.594) < 5e-4 and abs((20545 - 10655) / (20545 + 10655) - 0.317) < 5e-4, 'their NDVI is 0.594 from reflectance and 0.317 from the integers')
    check(abs(18639 * L_SCALE + L_OFFSET - 0.3125725) < 1e-12 and abs(44947 * T_SCALE + T_OFFSET - 302.6298) < 1e-3, 'the two examples of the USGS: 18639 is reflectance 0.313, 44947 is 302.6 K')
    print('2. every pixel of every index: the page against the stored integers and the formula of the provider')
    for name, kind in IMAGES.items():
        _, nm, d, _ = read(os.path.join(OUT, name))
        exp = expected(d, nm, REFL[kind])
        got = page['images'].get(name)
        if got is None:
            check(False, name + ': the page wrote nothing for it')
            continue
        for k, v in exp.items():
            f = os.path.join(OUT, 'page_' + name.replace('.tif', '') + '_' + k + '.bin')
            if not os.path.exists(f):
                check(False, name + ' ' + k + ': no file of the page')
                continue
            g = np.fromfile(f, dtype='<f8').reshape(v.shape)
            same_nd = np.array_equal(g == NODATA_CODE, v == NODATA_CODE)
            same_nv = np.array_equal(g == NOVALUE_CODE, v == NOVALUE_CODE)
            val = (v != NODATA_CODE) & (v != NOVALUE_CODE)
            diff = float(np.abs(g[val] - v[val]).max()) if val.any() else 0.0
            check(same_nd and same_nv and diff < 1e-9, '%s %s: %d pixels, %d NoData, %d without a value, largest difference %.1e' % (name, k.upper(), v.size, int((v == NODATA_CODE).sum()), int((v == NOVALUE_CODE).sum()), diff))
        ov = stretches(overview_dn(os.path.join(OUT, name)), nm, REFL[kind])
        for k, s in (got.get('stretch') or {}).items():
            if k not in ov:
                continue
            want = ov[k]
            check(abs(s[0] - want[0]) < 1e-9 and abs(s[1] - want[1]) < 1e-9, '%s %s: stretch %.4f to %.4f, as the 2nd and 98th percentile of the overview' % (name, k.upper(), s[0], s[1]))
    print('3. where both reflectances are 0 or less, and where one band is NoData')
    _, nm, d, _ = read(os.path.join(OUT, 'l9_packed.tif'))
    both = expected(d, nm, REFL['landsat'])
    exp, nbr = both['ndvi'], both['nbr']
    m = MARKS
    check(exp[m['novalue'][1], m['novalue'][0]] == NOVALUE_CODE and exp[m['plus1'][1], m['plus1'][0]] == NOVALUE_CODE and exp[m['minus1'][1], m['minus1'][0]] == NOVALUE_CODE
          and nbr[m['novalue'][1], m['novalue'][0]] == NOVALUE_CODE and nbr[m['minus1'][1], m['minus1'][0]] == -1.0,
          'Landsat NDVI: no value where red, NIR or both are below 0; NBR: no value where both bands are, -1 where NIR alone is')
    check(exp[m['nodata'][1], m['nodata'][0]] == NODATA_CODE and exp[m['nodata_one_band'][1], m['nodata_one_band'][0]] == NODATA_CODE and abs(exp[m['usgs'][1], m['usgs'][0]] - 0.594) < 5e-4,
          'DN 0 in one band of the index is NoData, decided before the scale; the pixel of DN 20545 and 10655 reads 0.594')
    print('4. the GeoTIFF copy of a scene that the page saved')
    for c in page.get('copies', []):
        f = os.path.join(OUT, c['file'])
        if not os.path.exists(f):
            check(False, c['file'] + ': not found')
            continue
        ds = gdal.Open(f, gdal.GA_ReadOnly)
        sc = [ds.GetRasterBand(i + 1).GetScale() for i in range(ds.RasterCount)]
        of = [ds.GetRasterBand(i + 1).GetOffset() for i in range(ds.RasterCount)]
        nd = [ds.GetRasterBand(i + 1).GetNoDataValue() for i in range(ds.RasterCount)]
        want_of = c['offset']
        check(all(abs((s or 1) - c['scale']) < 1e-15 for s in sc) and all(abs((o or 0) - want_of) < 1e-15 for o in of) and all(n == c['nodata'] for n in nd),
              '%s: GDAL reads scale %s, offset %s and NoData %s in each of its %d bands' % (c['file'], sc[0], of[0], nd[0], ds.RasterCount))
        names = [ds.GetRasterBand(i + 1).GetDescription() for i in range(ds.RasterCount)]
        a = np.stack([ds.GetRasterBand(i + 1).ReadAsArray() for i in range(ds.RasterCount)])
        i = {n: k for k, n in enumerate(names)}
        refl = (lambda x: (x + c['add_offset']) / 10000.0)
        v = index(refl(a[i['NIR']].astype(np.float64)), refl(a[i['Red']].astype(np.float64)), True)
        v = np.where(np.isnan(v), NOVALUE_CODE, v)
        v = np.where((a[i['NIR']] == 0) | (a[i['Red']] == 0), NODATA_CODE, v)
        g = np.fromfile(os.path.join(OUT, c['ndvi']), dtype='<f8').reshape(v.shape)
        val = (v != NODATA_CODE) & (v != NOVALUE_CODE)
        check(np.array_equal(g == NODATA_CODE, v == NODATA_CODE) and np.array_equal(g == NOVALUE_CODE, v == NOVALUE_CODE) and float(np.abs(g[val] - v[val]).max()) < 1e-9,
              '%s: NDVI of every pixel from its integers and (DN %+d) / 10000 is the NDVI the page drew from the live scene' % (c['file'], c['add_offset']))
    print('\n' + ('ALL %d CHECKS PASSED' % count if not fails else 'FAILED: %d of %d checks' % (fails, count)))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    if '--make' in sys.argv:
        make(sys.argv[sys.argv.index('--drone') + 1] if '--drone' in sys.argv else '')
    else:
        verify()
