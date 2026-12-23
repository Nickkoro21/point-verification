# Point Verification: elevation added to a satellite image, checked with GDAL and numpy. AGPL-3.0-or-later
#
#   python tests/elevation_gdal_check.py --make    write the test files of tests/e2e_elevation.js
#   python tests/elevation_gdal_check.py           check what the page made from them (run e2e_elevation.js first)
#   python tests/elevation_gdal_check.py --live    check the live part (run e2e_elevation.js live first; needs the network)
#
# The files stand for the real ones: a Sentinel-2 scene (one 16 bit file per band, UTM 35N), the Copernicus DEM (one file
# per 1 degree cell, EPSG:4326, 1 arc second, the pixel tied at its centre) and GEM-15 (one file per 1 degree cell in a UTM
# zone, 15 m, NaN as NoData; the surface file has five bands, the terrain file one; overviews by average). The image lies on
# the corner of four cells, so every source is put together from several files, and one GEM-15 cell is in another UTM zone.
# The check warps the same files with gdal.Warp (bilinear) onto the grid of the image, one after the other as the page does,
# and compares every pixel of every elevation band. It shares no code with the page.
import json
import os
import sys

import numpy as np
from osgeo import gdal, osr

gdal.UseExceptions()
gdal.SetConfigOption('GDAL_PAM_ENABLED', 'NO')
gdal.SetConfigOption('TIFF_USE_OVR', 'NO')
gdal.SetConfigOption('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '_shots', 'elevation')
SRC = os.path.join(OUT, 'src')
LON0, LAT0 = 27.0, 39.0                                 # the corner of the four cells, on the central meridian of UTM 35

fails = 0
count = 0


def check(ok, what):
    global fails, count
    count += 1
    if not ok:
        fails += 1
    print(('  ok    ' if ok else '  FAIL  ') + what)


def srs(epsg):
    s = osr.SpatialReference()
    s.ImportFromEPSG(epsg)
    s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return s


def write(path, arrays, gt, epsg, nodata, dtype, opts, overviews=None, point=False, resampling='AVERAGE'):
    h, w = arrays[0].shape
    ds = gdal.GetDriverByName('GTiff').Create(path, w, h, len(arrays), dtype, opts)
    ds.SetGeoTransform(gt)
    ds.SetSpatialRef(srs(epsg))
    if point:
        ds.SetMetadataItem('AREA_OR_POINT', 'Point')
    for i, a in enumerate(arrays):
        ds.GetRasterBand(i + 1).WriteArray(a)
        if nodata is not None:
            ds.GetRasterBand(i + 1).SetNoDataValue(nodata)
    ds.FlushCache()
    if overviews:
        ds.BuildOverviews(resampling, overviews)
    ds = None


def terrain(lon, lat):
    """bare ground (m) as a smooth function of the place, so neighbouring files agree"""
    x, y = (lon - LON0) * 86000, (lat - LAT0) * 111000
    return 120 + 45 * np.sin(x / 1300.0) * np.cos(y / 1700.0) + 0.012 * x - 0.006 * y + 6 * np.sin(x / 90.0) * np.sin(y / 70.0)


def cover(lon, lat):
    """height of what stands on it (m): fields 0, woods 4 to 11, blocks of buildings 9 or 18"""
    x, y = (lon - LON0) * 86000, (lat - LAT0) * 111000
    wood = np.where(np.sin(x / 700.0 + 1) * np.sin(y / 500.0) > 0.35, 7 + 4 * np.sin(x / 23.0) * np.sin(y / 31.0), 0)
    block = np.where((np.mod(x, 900) < 60) & (np.mod(y, 700) < 90), np.where(np.mod(np.floor(x / 900), 2) == 0, 9.0, 18.0), 0)
    return np.maximum(wood, block)


def lonlat(gt, w, h, epsg):
    c, r = np.meshgrid(np.arange(w) + 0.5, np.arange(h) + 0.5)
    X, Y = gt[0] + c * gt[1], gt[3] + r * gt[5]
    if epsg == 4326:
        return X, Y
    tr = osr.CoordinateTransformation(srs(epsg), srs(4326))
    p = np.array(tr.TransformPoints(np.column_stack([X.ravel(), Y.ravel()]).tolist()))
    return p[:, 0].reshape(h, w), p[:, 1].reshape(h, w)


def make():
    os.makedirs(SRC, exist_ok=True)
    tiled = ['TILED=YES', 'BLOCKXSIZE=256', 'BLOCKYSIZE=256', 'COMPRESS=DEFLATE']
    man = {'s2': {}, 'ls': {}, 'cop': [], 'gem': []}
    rng = np.random.default_rng(49)
    # the scenes: 13 x 13 km around the corner, 10 m (Sentinel-2) and 30 m (Landsat)
    for key, px, names, base in (('s2', 10, ['blue', 'green', 'red', 'nir'], [1500, 1700, 1900, 3800]), ('ls', 30, ['blue', 'green', 'red', 'nir08'], [9000, 9500, 10500, 19000])):
        n = 13200 // px
        gt = (493380.0, float(px), 0.0, 4323420.0, 0.0, -float(px))
        for nm, b in zip(names, base):
            a = (b + 300 * rng.random((n, n)) + np.linspace(0, 400, n)[None, :]).astype(np.uint16)
            a[: 2 * n // 5, : 3 * n // 8] = 0               # a corner without data: the edge of the swath
            write(os.path.join(SRC, key + '_' + nm + '.tif'), [a], gt, 32635, 0, gdal.GDT_UInt16, tiled)
        man[key] = {'origin': [gt[0], gt[3]], 'pixel': px, 'size': n}
    # Copernicus: four cells, only the part near the corner; the south-west one has the sea (exactly 0 m)
    s = 1 / 3600.0
    for lon, lat in ((26, 38), (27, 38), (26, 39), (27, 39)):
        w = h = 400
        x0 = LON0 - 400 * s if lon == 26 else LON0
        y1 = LAT0 + 400 * s if lat == 39 else LAT0
        gt = (x0 - s / 2, s, 0.0, y1 + s / 2, 0.0, -s)       # tied at the centre: the corner lies half a pixel up and left
        lo, la = lonlat(gt, w, h, 4326)
        z = (terrain(lo, la) + 0.7 * cover(lo, la)).astype(np.float32)
        if lon == 26 and lat == 38:
            z[150:, :260] = 0.0
        name = 'Copernicus_DSM_COG_10_N%02d_00_E%03d_00_DEM' % (lat, lon)
        write(os.path.join(SRC, name + '.tif'), [z], gt, 4326, None, gdal.GDT_Float32, tiled, point=True)
        man['cop'].append({'id': name, 'lon': lon, 'lat': lat})
    # GEM-15: three cells (the fourth is not in the catalogue), the eastern ones in zone 36 as if the cell belonged there
    for lon, lat in ((26, 38), (26, 39), (27, 39)):
        epsg = 32636 if lon == 27 else 32635
        tr = osr.CoordinateTransformation(srs(4326), srs(epsg))
        cx, cy, _ = tr.TransformPoint(LON0, LAT0)
        gx, gy = np.floor(cx / 15) * 15, np.floor(cy / 15) * 15
        n = 1024
        gt = (gx - (n * 15 if lon == 26 else 60 * 15), 15.0, 0.0, gy + (n * 15 - 60 * 15 if lat == 39 else 60 * 15), 0.0, -15.0)
        lo, la = lonlat(gt, n, n, epsg)
        inside = (lo >= lon) & (lo < lon + 1) & (la >= lat) & (la < lat + 1)   # NaN outside the cell, as in the real files
        dtm = np.where(inside, terrain(lo, la), np.nan)
        dsm = dtm + cover(lo, la)
        if lon == 26 and lat == 39:                         # a lake: no height in either model
            void = (lo - 26.975) ** 2 * 0.6 + (la - 39.03) ** 2 < 0.007 ** 2
            dtm[void] = np.nan
            dsm[void] = np.nan
        dtm, dsm = dtm.astype(np.float32), dsm.astype(np.float32)
        name = 'w%ds%d' % (lon, lat)
        o5 = ['TILED=YES', 'BLOCKXSIZE=512', 'BLOCKYSIZE=512', 'COMPRESS=DEFLATE', 'INTERLEAVE=PIXEL']
        write(os.path.join(SRC, 'gem_' + name + '_dsm.tif'), [dsm, dsm - 1, dsm, dsm + 1, np.where(inside, 0.5, np.nan).astype(np.float32)], gt, epsg, float('nan'), gdal.GDT_Float32, o5, [2, 4])
        write(os.path.join(SRC, 'gem_' + name + '_dtm.tif'), [dtm], gt, epsg, float('nan'), gdal.GDT_Float32, o5, [2, 4])
        man['gem'].append({'name': name, 'lon': lon, 'lat': lat, 'epsg': epsg})
    # the points: a lattice around the corner, some in the corner without data
    tr = osr.CoordinateTransformation(srs(32635), srs(4326))
    with open(os.path.join(OUT, 'points.csv'), 'w', newline='\n') as f:
        f.write('pid,lat,lon\n')
        k = 0
        for y in range(4316600 - 2200, 4316600 + 2300, 1100):
            for x in range(500000 - 2150, 500000 + 2300, 1100):
                lo, la, _ = tr.TransformPoint(x, y)
                k += 1
                f.write('E%02d,%.7f,%.7f\n' % (k, la, lo))
    with open(os.path.join(OUT, 'manifest.json'), 'w', newline='\n') as f:
        json.dump(man, f, indent=1)
    print('  made  ' + SRC)


def warp(path, layer_index, overview, grid, epsg_out):
    """one file on the grid of the image: GDAL bilinear, NaN outside and on NoData"""
    oo = ['OVERVIEW_LEVEL=%d' % (int(np.log2(overview)) - 1)] if overview > 1 else []
    src = gdal.OpenEx(path, gdal.OF_RASTER, open_options=oo)
    # one band as a dataset of its own, so that the NoData of the others cannot touch it
    one = gdal.Translate('', src, format='MEM', bandList=[layer_index + 1], srcWin=grid.get('srcwin'))
    x0, y0 = grid['origin']
    px, w, h = grid['pixel'], grid['width'], grid['height']
    nd = one.GetRasterBand(1).GetNoDataValue()
    out = gdal.Warp('', one, format='MEM', dstSRS='EPSG:%d' % epsg_out, outputBounds=(x0, y0 - h * px, x0 + w * px, y0), width=w, height=h, resampleAlg='bilinear',
                    srcNodata=nd, dstNodata=float('nan'), outputType=gdal.GDT_Float32, errorThreshold=0, multithread=False, warpOptions=['SAMPLE_GRID=NO'])
    return out.GetRasterBand(1).ReadAsArray()


def expected(block, path_of):
    """the elevation layers from the files of the block, file after file: a pixel takes the first file with a height"""
    g = block['grid']
    grid = {'origin': g['origin'], 'pixel': g['pixel'], 'width': g['width'], 'height': g['height']}
    epsg = int(g['crs'].split(':')[1])
    out = {}
    for it in block['elevation']['items']:
        for lay, f in it['files'].items():
            a = warp(path_of(f['href'], it), f['index'], f['overview'], grid, epsg)
            if lay not in out:
                out[lay] = a
            else:
                m = np.isnan(out[lay])
                out[lay][m] = a[m]
    return out


def compare(name, page, exp, tol):
    a, b = np.isfinite(page), np.isfinite(exp)
    both = a & b
    d = np.abs(page[both].astype(np.float64) - exp[both].astype(np.float64))
    # the edge between a height and none may fall on either side of a pixel centre by the rounding of a coordinate
    check(int((a != b).sum()) <= 2 and both.sum() > 0, '%s: a height where GDAL has one, none elsewhere (%d pixels with a height, %d without; %d differ)' % (name, int(a.sum()), int((~a).sum()), int((a != b).sum())))
    check(d.max() <= tol, '%s: every height equals GDAL bilinear, largest difference %.4f m, mean %.6f m (allowed %.3f)' % (name, d.max(), d.mean(), tol))


def run(which):
    path = os.path.join(OUT, 'page_%s.json' % which)
    if not os.path.exists(path):
        print('  SKIP  ' + path + ' is not there: run node tests/e2e_elevation.js' + (' live' if which == 'live' else '') + ' first')
        return
    page = json.load(open(path))
    for it in page['cases']:
        blk = it['source']
        el = blk['elevation']
        W, H = blk['grid']['width'], blk['grid']['height']
        print(it['name'] + ': ' + str(W) + ' x ' + str(H) + ' px at ' + str(blk['grid']['pixel']) + ' m, ' + str(len(el['items'])) + ' files of ' + el['title'])
        raw = np.fromfile(os.path.join(OUT, it['file']), dtype='<f4').reshape(-1, H, W)
        nb = len(blk['bands'])
        if which == 'live':
            def path_of(href, item):
                if 'storage.googleapis' in href:
                    return '/vsicurl/' + href
                return '/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/%s/%s.tif' % (item['id'], item['id'])   # the same product from another host
        else:
            def path_of(href, item):
                return os.path.join(SRC, os.path.basename(href) if 'Copernicus' in href else 'gem_%s_%s.tif' % (item['id'].split('_')[1], 'dsm' if '/dsm/' in href else 'dtm'))
        exp = expected(blk, path_of)
        none = np.all(~np.isfinite(raw[:nb]), axis=0)       # where the image itself has no data the page has no height
        if which != 'live':
            check(int(none.sum()) > 1000, 'the corner of the image without data: %d pixels' % int(none.sum()))
        for i, b in enumerate(el['bands']):
            parts = b['layer'].split(' - ')
            e = exp[parts[0]].astype(np.float64) - (exp[parts[1]].astype(np.float64) if len(parts) > 1 else 0)
            e[none] = np.nan
            compare(it['name'] + ', band ' + b['name'], raw[nb + i], e, 0.02)
        if 'copy' in it:
            ds = gdal.Open(os.path.join(OUT, it['copy']))
            nm = [ds.GetRasterBand(i + 1).GetDescription() for i in range(ds.RasterCount)]
            nd = [ds.GetRasterBand(i + 1).GetNoDataValue() for i in range(ds.RasterCount)]
            sc = [ds.GetRasterBand(i + 1).GetScale() for i in range(ds.RasterCount)]
            want = [b['name'] for b in blk['bands'] + el['bands']]
            check(nm == want and all(x is not None and np.isnan(x) for x in nd), 'the GeoTIFF copy: bands %s, NoData nan' % ', '.join(nm))
            check(all(x is not None and abs(x - 0.0001) < 1e-12 for x in sc[:nb]) and all(x in (None, 1.0) for x in sc[nb:]), 'the scale is on the bands of the image, not on the heights: %s' % sc)
            a = ds.ReadAsArray()
            check(a.shape == raw.shape and np.array_equal(np.nan_to_num(a, nan=-1e9), np.nan_to_num(raw, nan=-1e9)), 'the pixels of the copy are the pixels of the page, every band')
            md = ds.GetMetadata()
            check(md.get('ELEVATION', '').startswith('GEM-15') and 'Google' in md.get('ELEVATION_CREDIT', '') and md.get('ELEVATION_LICENCE') == 'CC BY 4.0', 'the copy names the elevation, its credit and its licence: %s; %s' % (md.get('ELEVATION'), md.get('ELEVATION_LICENCE')))


if '--make' in sys.argv:
    make()
else:
    run('live' if '--live' in sys.argv else 'mock')
    print(('%d of %d checks FAILED' % (fails, count)) if fails else 'all %d checks passed' % count)
    sys.exit(1 if fails or not count else 0)
