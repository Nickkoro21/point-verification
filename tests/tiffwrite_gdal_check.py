# Point Verification: cross-check of "Save a copy as GeoTIFF" (js/tiffwrite.js) with GDAL. AGPL-3.0-or-later
# Usage (after `node tests/e2e_tiffwrite.js`, which writes tests/_shots/tiffwrite/manifest.json):
#   "C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe" -I tests/tiffwrite_gdal_check.py
# For every file the browser wrote it checks, with GDAL only reading: band count, data type, size, geotransform,
# EPSG code, NoData, compression (Deflate, predictor 2 for integers), tiles of 256 x 256, overviews, band names, scale
# and offset, that GDAL reports no warning, and that every pixel equals the source array saved by the test (.raw).
import json
import math
import os
import sys

import numpy as np
from osgeo import gdal, osr

gdal.UseExceptions()
here = os.path.dirname(os.path.abspath(__file__))
base = os.path.join(here, '_shots', 'tiffwrite')
src = os.path.join(base, 'manifest.json')
if not os.path.exists(src):
    sys.exit('Run "node tests/e2e_tiffwrite.js" first: ' + src + ' is missing.')
cases = json.load(open(src))['cases']
NP = {'UInt8': '<u1', 'Int8': '<i1', 'UInt16': '<u2', 'Int16': '<i2', 'UInt32': '<u4', 'Int32': '<i4', 'Float32': '<f4', 'Float64': '<f8'}
GD = {'UInt8': 'Byte', 'Int8': 'Int8', 'UInt16': 'UInt16', 'Int16': 'Int16', 'UInt32': 'UInt32', 'Int32': 'Int32', 'Float32': 'Float32', 'Float64': 'Float64'}
fails = 0


def check(ok, msg):
    global fails
    fails += 0 if ok else 1
    print(('   ok  ' if ok else ' FAIL  ') + msg)


print('GDAL', gdal.__version__)
for c in cases:
    path = os.path.join(base, c['tif'])
    print(c['name'] + ': ' + c['tif'])
    warnings = []
    gdal.PushErrorHandler(lambda cls, no, msg: warnings.append(msg))
    try:
        ds = gdal.Open(path)
        arr = ds.ReadAsArray()
        b1 = ds.GetRasterBand(1)
        ovr = b1.GetOverviewCount()
        if ovr:
            b1.GetOverview(ovr - 1).ReadAsArray()
    finally:
        gdal.PopErrorHandler()
    W, H, nb = c['W'], c['H'], c['nb']
    dt = gdal.GetDataTypeName(b1.DataType)
    check(ds.RasterCount == nb and ds.RasterXSize == W and ds.RasterYSize == H and dt == GD[c['dtype']],
          '%d bands, %d x %d, %s' % (ds.RasterCount, ds.RasterXSize, ds.RasterYSize, dt))
    gt = ds.GetGeoTransform()
    check(list(gt) == c['gt'], 'geotransform %s' % (gt,))
    srs = osr.SpatialReference(wkt=ds.GetProjection())
    srs.AutoIdentifyEPSG()
    code = srs.GetAuthorityCode(None)
    check(code is not None and int(code) == c['epsg'], 'EPSG:%s' % code)
    nd = b1.GetNoDataValue()
    want = c['nodata']
    nd_ok = (want is None and nd is None) or (want == 'nan' and nd is not None and math.isnan(nd)) or \
            (isinstance(want, (int, float)) and nd is not None and nd == want)
    check(nd_ok and all(ds.GetRasterBand(i + 1).GetNoDataValue() == nd or (nd is not None and math.isnan(nd)) for i in range(nb)),
          'NoData %s (expected %s)' % (nd, want))
    st = ds.GetMetadata('IMAGE_STRUCTURE')
    pred = st.get('PREDICTOR', '1')
    check(st.get('COMPRESSION') == 'DEFLATE' and pred == str(c['predictor']) and st.get('INTERLEAVE') in ('PIXEL', 'BAND') and b1.GetBlockSize() == [256, 256],
          'Deflate, predictor %s, blocks %s, interleave %s' % (pred, b1.GetBlockSize(), st.get('INTERLEAVE')))
    check(ovr == c['overviews'], '%d overviews (expected %d)' % (ovr, c['overviews']))
    names = [ds.GetRasterBand(i + 1).GetDescription() for i in range(nb)]
    check(names == c['names'], 'band names %s' % names)
    if c.get('scale'):
        sc = [ds.GetRasterBand(i + 1).GetScale() for i in range(nb)]
        of = [ds.GetRasterBand(i + 1).GetOffset() for i in range(nb)]
        check(sc == [s if s is not None else 1.0 for s in c['scale']] and of == [o if o is not None else 0.0 for o in c['offset']], 'scale %s, offset %s' % (sc[0], of[0]))
    check(not warnings, 'no GDAL warnings' + ('' if not warnings else ': ' + ' | '.join(warnings[:3])))
    ref = np.fromfile(os.path.join(base, c['raw']), dtype=NP[c['dtype']]).reshape(nb, H, W)
    got = arr.reshape(nb, H, W)
    if c['dtype'].startswith('Float'):
        same = np.array_equal(ref.view(NP[c['dtype']].replace('f', 'u')), got.astype(NP[c['dtype']]).view(NP[c['dtype']].replace('f', 'u')))   # bit for bit, NaN and -0 included
        nan = int(np.isnan(ref).sum())
        check(same, 'every pixel equal, bit for bit (%d pixels, %d of them NaN)' % (ref.size, nan))
    else:
        diff = int((ref != got).sum())
        check(diff == 0, 'every pixel equal (%d pixels, %d differ)' % (ref.size, diff))
    ds = None

print('ALL PASSED' if not fails else '%d FAILED' % fails)
sys.exit(1 if fails else 0)
