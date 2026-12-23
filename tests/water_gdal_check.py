# Point Verification: water in the vegetation indices, an independent calculation with GDAL and numpy. AGPL-3.0-or-later
#
#   python tests/water_gdal_check.py --make           write the test scenes of tests/e2e_water.js
#   python tests/water_gdal_check.py --strip in out   save a GeoTIFF again with GDAL (its private tag does not come along)
#   python tests/water_gdal_check.py                  check what the page wrote (run e2e_water.js first)
#   python tests/water_gdal_check.py --live           the two demo scenes of e2e_water.js live, against the quality files of
#                                                     the providers read here by GDAL, and against ESA WorldCover
#
# In NDVI, NDRE and GNDVI a pixel has no value where either band has a negative reflectance, and where the mask of the
# provider says water: Sentinel-2 scene classification SCL = 6 (20 m), Landsat QA_PIXEL bit 7 (30 m). NDWI and NBR keep
# their rule. The mask is taken here from the quality file itself, at the centre of every pixel of the page's grid.
import json
import os
import sys

import numpy as np
from osgeo import gdal

sys.dont_write_bytecode = True                          # no __pycache__ beside the tests
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reflectance_gdal_check as rf  # noqa: E402  (the test images and the index rule of tests/reflectance_gdal_check.py)

OUT = os.path.join(rf.HERE, '_shots', 'water')
ND, NV = rf.NODATA_CODE, rf.NOVALUE_CODE
S2_FILES = (('B02', 'Blue'), ('B03', 'Green'), ('B04', 'Red'), ('B05', 'RedEdge'), ('B08', 'NIR'), ('B12', 'SWIR2'))
L9_FILES = (('blue', 'Blue'), ('green', 'Green'), ('red', 'Red'), ('nir08', 'NIR'), ('swir16', 'SWIR1'), ('swir22', 'SWIR2'))
REFL = {'landsat': rf.REFL['landsat'], 's2': rf.REFL['s2_offset']}
check = rf.check


def one(path, a, gt, wkt, nodata, dtype):
    """one band file as a catalogue serves it"""
    rf.write(path, [a], None, gt, wkt, nodata, dtype=dtype, overviews=False)


def make():
    os.makedirs(OUT, exist_ok=True)
    rng = np.random.default_rng(20261223)
    # Landsat: the packed demo image; water in QA_PIXEL where the demo image is dark in NIR, with the other bits as in a
    # real product (21952 clear water, 21824 clear land), some of them with more bits set
    ds, names, dn = rf.landsat_dn()
    i = {n: k for k, n in enumerate(names)}
    gt, wkt = ds.GetGeoTransform(), ds.GetProjection()
    d = os.path.join(OUT, 'landsat')
    os.makedirs(d, exist_ok=True)
    for asset, nm in L9_FILES:
        one(os.path.join(d, asset + '.tif'), dn[i[nm]], gt, wkt, 0, gdal.GDT_UInt16)
    water = dn[i['NIR']] < 9500
    water[60:70, 60:75] = True                             # a lake the pixels do not show: only the mask says so
    water[0:3, 100:110] = False
    water[30:40, 0:10] = False                             # red below 0 and not in the mask
    qa = np.where(water, 21952, 21824).astype(np.uint16)
    more = rng.random(qa.shape) < 0.1
    qa[more] |= 0x0008
    one(os.path.join(d, 'qa_pixel.tif'), qa, gt, wkt, 1, gdal.GDT_UInt16)
    qa2 = qa.copy()
    qa2[100:104, 100:104] ^= 128                           # the provider made its mask again: 16 pixels differ
    one(os.path.join(d, 'qa_pixel_changed.tif'), qa2, gt, wkt, 1, gdal.GDT_UInt16)
    # Sentinel-2 with the offset; SCL at 20 m in a file that starts 12 pixels further up and left than the bands
    ds, names, dn2, gt2 = rf.sentinel_dn(1000)
    i = {n: k for k, n in enumerate(names)}
    d = os.path.join(OUT, 's2')
    os.makedirs(d, exist_ok=True)
    wkt2 = ds.GetProjection()
    for asset, nm in S2_FILES:
        one(os.path.join(d, asset + '.tif'), dn2[i[nm]], gt2, wkt2, None, gdal.GDT_UInt16)
    h, w = dn2.shape[1] // 2, dn2.shape[2] // 2
    nir = dn2[i['NIR']].reshape(h, 2, w, 2).mean(axis=(1, 3))
    scl = np.where(nir < 1500, 6, np.where(rng.random((h, w)) < 0.5, 4, 5)).astype(np.uint8)
    scl[20:28, 40:52] = 6
    scl[rng.random((h, w)) < 0.02] = 3                     # cloud shadow: not water
    big = np.zeros((h + 24, w + 24), np.uint8)
    big[12:12 + h, 12:12 + w] = scl
    gs = (gt2[0] - 12 * 20, 20.0, 0.0, gt2[3] + 12 * 20, 0.0, -20.0)
    one(os.path.join(d, 'SCL.tif'), big, gs, wkt2, 0, gdal.GDT_Byte)
    # points of the test: the lake, a pixel below 0 that is not in the mask, sea that read as vegetation before, land
    refl = {nm: rf.REFL['landsat'](dn[k].astype(np.float64)) for nm, k in (('Red', names.index('Red')), ('NIR', names.index('NIR')))}
    old, good = rf.index(refl['NIR'], refl['Red'], False), (refl['NIR'] >= 0) & (refl['Red'] >= 0) & (dn[0] > 0)
    with np.errstate(invalid='ignore'):
        sea, land = np.argwhere(water & good & (old > 0.3)), np.argwhere(~water & good & (old > 0.3))
    pt = lambda a, f: [int(v) for v in a[int(len(a) * f)][::-1]]  # noqa: E731
    json.dump({'landsat': {'origin': [gt[0], gt[3]], 'pixel': gt[1], 'size': [int(dn.shape[2]), int(dn.shape[1])], 'points': {'lake': [67, 65], 'below': [5, 35], 'sea': pt(sea, 0.6), 'land1': pt(land, 0.1), 'land2': pt(land, 0.5), 'land3': pt(land, 0.97), 'corner': [262, 3]}},
               's2': {'origin': [gt2[0], gt2[3]], 'pixel': gt2[1], 'size': [int(dn2.shape[2]), int(dn2.shape[1])]}},
              open(os.path.join(OUT, 'scenes.json'), 'w'), indent=1)
    print('made the test scenes in ' + OUT)


def at_centres(path, g):
    """the pixel of the file under the centre of each pixel of grid g (nearest neighbour), and which centres are inside"""
    ds = gdal.Open(path, gdal.GA_ReadOnly)
    a, gt = ds.ReadAsArray(), ds.GetGeoTransform()
    x = g['origin'][0] + (np.arange(g['width']) + 0.5) * g['pixel']
    y = g['origin'][1] - (np.arange(g['height']) + 0.5) * g['pixel']
    c, r = np.floor((x - gt[0]) / gt[1]).astype(int), np.floor((y - gt[3]) / gt[5]).astype(int)
    ok = np.logical_and.outer((r >= 0) & (r < a.shape[0]), (c >= 0) & (c < a.shape[1]))
    out = a[np.clip(r, 0, a.shape[0] - 1)][:, np.clip(c, 0, a.shape[1] - 1)]
    return np.where(ok, out, 0)


def is_water(kind, q):
    return (q == 6) if kind == 's2' else ((q >> 7) & 1) == 1


def scene(kind, g):
    """the bands (stored integers) and the mask of a test scene on grid g"""
    d = os.path.join(OUT, kind)
    dn = {nm: at_centres(os.path.join(d, a + '.tif'), g) for a, nm in (S2_FILES if kind == 's2' else L9_FILES)}
    return dn, is_water(kind, at_centres(os.path.join(d, 'SCL.tif' if kind == 's2' else 'qa_pixel.tif'), g))


def index(k, x, y):
    """x, y: (stored integers, kind, mask) of the two bands. NODATA_CODE, NOVALUE_CODE or the index"""
    a, b = REFL[x[1]](x[0].astype(np.float64)), REFL[y[1]](y[0].astype(np.float64))
    v = rf.index(a, b, k in rf.VEGETATION)
    if k in rf.VEGETATION:
        v = np.where(x[2] | y[2], np.nan, v)
    v = np.where(np.isnan(v), NV, v)
    return np.where((x[0] == 0) | (y[0] == 0), ND, v)


def compare(name, k, f, want):
    g = np.fromfile(os.path.join(OUT, f), dtype='<f8').reshape(want.shape)
    val = (want != ND) & (want != NV)
    diff = float(np.abs(g[val] - want[val]).max()) if val.any() and np.array_equal((g != ND) & (g != NV), val) else float('nan')
    check(np.array_equal(g == ND, want == ND) and np.array_equal(g == NV, want == NV) and diff < 1e-6,
          '%s %s: %d pixels, %d NoData, %d without a value (black), largest difference %.1e' % (name, k.upper(), want.size, int((want == ND).sum()), int((want == NV).sum()), diff))


def verify():
    p = os.path.join(OUT, 'page.json')
    if not os.path.exists(p):
        print('Nothing to check: run node tests/e2e_water.js first.')
        sys.exit(2)
    page = json.load(open(p))
    print('1. every pixel of every index of a scene, against the files of the catalogue')
    for s in page['scenes']:
        dn, water = scene(s['kind'], s['grid'])
        check(int(water.sum()) == s['water_pixels'], '%s: %d of %d pixels are water by the quality file, as the page counts (%d)' % (s['name'], int(water.sum()), water.size, s['water_pixels']))
        for k, f in s['index'].items():
            x, y = rf.INDICES[k]
            compare(s['name'], k, f, index(k, (dn[x], s['kind'], water), (dn[y], s['kind'], water)))
        for k, st in (s.get('stretch') or {}).items():
            # the stretch of the page is taken from its first overview: means of 2 x 2 stored values, water where at least half is
            x, y = rf.INDICES[k]
            hv = lambda a: halve(a)  # noqa: E731
            a, b, m = hv(dn[x]), hv(dn[y]), half_mask(water)
            ra, rb = REFL[s['kind']](a), REFL[s['kind']](b)
            ok = (a != 0) & (b != 0) & (ra >= 0) & (rb >= 0) & (ra + rb > 0)
            if k in rf.VEGETATION:
                ok &= ~m
            v = (ra[ok] - rb[ok]) / (ra[ok] + rb[ok])
            lo, hi = np.percentile(v, [2, 98])
            check(abs(st[0] - lo) < 1e-9 and abs(st[1] - hi) < 1e-9, '%s %s: stretch %.4f to %.4f, the 2nd and 98th percentile of the first overview without the pixels that have no value' % (s['name'], k.upper(), st[0], st[1]))
    print('2. an image with bands of a second scene: each pixel takes the mask of the scene its values come from')
    c = page['composite']
    s2, w2 = scene('s2', c['grid'])
    l9, w9 = scene('landsat', c['grid'])
    # where every band of the user's image is NoData the added bands are NoData too (js/composite.js)
    empty = np.all([s2[nm] == 0 for nm in ('Green', 'Red', 'NIR')], axis=0)
    l9 = {nm: np.where(empty, 0, v) for nm, v in l9.items()}
    side = {'s2': (s2, 's2', w2), 'landsat': (l9, 'landsat', w9)}
    for e in c['index']:
        x, y = rf.INDICES[e['k']]
        a, b = side[e['from'][0]], side[e['from'][1]]
        compare('%s of %s and %s' % ('index', e['from'][0], e['from'][1]), e['k'], e['file'], index(e['k'], (a[0][x], a[1], a[2]), (b[0][y], b[1], b[2])))
    check(int((w2 != w9).sum()) > 0, 'the two masks differ in %d of %d pixels, so the check can tell them apart' % (int((w2 != w9).sum()), w2.size))
    print('3. the GeoTIFF copy')
    for f in page['copies']:
        warn = []
        gdal.PushErrorHandler(lambda c_, n_, m_: warn.append(m_))
        ds = gdal.Open(os.path.join(OUT, f['file']), gdal.GA_ReadOnly)
        a = ds.ReadAsArray()
        gdal.PopErrorHandler()
        g = f['grid']
        dn, _ = scene(f['kind'], g)
        names = [ds.GetRasterBand(b + 1).GetDescription() for b in range(ds.RasterCount)]
        ref = {'RedEdge1': 'RedEdge'}
        same = all(np.array_equal(a[b], dn[ref.get(n, n)]) for b, n in enumerate(names))
        check(not warn and ds.RasterCount == f['bands'] and same and not ds.GetSubDatasets() and ds.GetRasterBand(1).GetMaskFlags() == gdal.GMF_NODATA,
              '%s: GDAL opens it without a warning, sees its %d bands with the integers of the catalogue, and no other band, mask or subdataset' % (f['file'], ds.RasterCount))
    done()


def halve(a):
    """the mean of 2 x 2 stored values, NoData (0) left out, rounded as the page does (half up)"""
    h, w = a.shape
    p = np.zeros((h + h % 2, w + w % 2))
    p[:h, :w] = a
    q = p.reshape(p.shape[0] // 2, 2, p.shape[1] // 2, 2)
    n = (q != 0).sum(axis=(1, 3))
    s = q.sum(axis=(1, 3))
    return np.where(n > 0, np.floor(s / np.maximum(n, 1) + 0.5), 0)


def half_mask(m):
    h, w = m.shape
    p, one_ = np.zeros((h + h % 2, w + w % 2)), np.zeros((h + h % 2, w + w % 2))
    p[:h, :w] = m
    one_[:h, :w] = 1
    r = lambda x: x.reshape(p.shape[0] // 2, 2, p.shape[1] // 2, 2).sum(axis=(1, 3))  # noqa: E731
    return 2 * r(p) >= r(one_)


def live():
    page = json.load(open(os.path.join(OUT, 'live.json')))
    gdal.SetConfigOption('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
    gdal.SetConfigOption('GDAL_HTTP_TIMEOUT', '60')
    import urllib.parse
    import urllib.request
    for s in page['scenes']:
        g, b = s['grid'], s['mask']
        href = b['href']
        if 'blob.core.windows.net' in href:
            href = json.load(urllib.request.urlopen('https://planetarycomputer.microsoft.com/api/sas/v1/sign?href=' + urllib.parse.quote(href, safe=''), timeout=60))['href']
        bounds = [g['origin'][0], g['origin'][1] - g['height'] * g['pixel'], g['origin'][0] + g['width'] * g['pixel'], g['origin'][1]]

        def warp(src, a):
            return gdal.Warp('', src, format='MEM', outputBounds=bounds, width=g['width'], height=g['height'], dstSRS=g['crs'], resampleAlg='near').ReadAsArray()
        q = warp('/vsicurl/' + href, 0)
        want = is_water('s2' if 'class' in b else 'landsat', q)
        got = np.fromfile(os.path.join(OUT, s['files']['mask']), dtype=np.uint8).reshape(want.shape) == 1
        n = got.size
        check(np.array_equal(got, want), '%s: the mask of the page is the one GDAL reads from %s, all %d pixels; water %.1f %%' % (s['name'], b['asset'], n, 100 * got.mean()))
        wc = warp(os.path.join(rf.DEMO, 'worldcover_2021_v200_lesvos_demo.tif'), 0) == 80
        red, nir = [np.fromfile(os.path.join(OUT, s['files'][k]), dtype='<f8').reshape(want.shape) for k in ('Red', 'NIR')]
        page_v = np.fromfile(os.path.join(OUT, s['files']['ndvi']), dtype='<f8').reshape(want.shape)
        # the numbers below are for the window of the demo images (267 x 30 m, 800 x 10 m), which the window of the page holds
        r0, c0, k = round((g['origin'][1] - 4338210) / g['pixel']), round((455070 - g['origin'][0]) / g['pixel']), 267 if g['pixel'] == 30 else 800
        cut = lambda a: a[r0:r0 + k, c0:c0 + k]  # noqa: E731
        assert r0 >= 0 and c0 >= 0 and cut(got).shape == (k, k)
        got, wc, red, nir, page_v = cut(got), cut(wc), cut(red), cut(nir), cut(page_v)
        n = got.size
        neg, old = (red < 0) | (nir < 0), rf.index(nir, red, False)
        with np.errstate(invalid='ignore'):
            rest = got & ~neg & np.isfinite(old)
            high = old > 0.3
        print('         in the window of the demo image (%d x %d): mask water %.1f %%, WorldCover water %.1f %%, agreement with the mask %.2f %%; %.1f %% of the pixels have a negative band, %.2f %% of them in the mask' % (k, k, 100 * got.mean(), 100 * wc.mean(), 100 * (wc == got).mean(), 100 * neg.mean(), 100 * (got[neg].mean() if neg.any() else 1)))
        print('         of the masked water without a negative band %.1f %% read NDVI above 0.3 before; mask water that is land in WorldCover with NDVI above 0.3: %d of %d pixels' % (100 * high[rest].mean(), int((got & ~wc & high).sum()), n))
        check(np.array_equal(page_v == NV, (neg | got) & (page_v != ND)), '%s: NDVI has no value exactly where a band is negative or the mask says water: %.1f %% of the pixels' % (s['name'], 100 * (page_v == NV).mean()))
        sea = wc & (page_v != ND)
        with np.errstate(invalid='ignore'):
            before, after = (high & sea).sum(), ((page_v > 0.3) & (page_v <= 1) & sea).sum()
        check(after < 0.02 * sea.sum(), '%s: WorldCover water that reads NDVI above 0.3: %.1f %% before, %.2f %% now' % (s['name'], 100 * before / sea.sum(), 100 * after / sea.sum()))
    done()


def done():
    print('\n' + ('ALL %d CHECKS PASSED' % rf.count if not rf.fails else 'FAILED: %d of %d checks' % (rf.fails, rf.count)))
    sys.exit(1 if rf.fails else 0)


if __name__ == '__main__':
    if '--make' in sys.argv:
        make()
    elif '--strip' in sys.argv:
        k = sys.argv.index('--strip')
        gdal.Translate(sys.argv[k + 2], sys.argv[k + 1], creationOptions=['TILED=YES', 'BLOCKXSIZE=256', 'BLOCKYSIZE=256', 'COMPRESS=DEFLATE'])
    elif '--live' in sys.argv:
        live()
    else:
        verify()
