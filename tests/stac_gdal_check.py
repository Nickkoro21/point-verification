# Point Verification: cross-check of the resampling of "find free satellite imagery" with GDAL. AGPL-3.0-or-later
# Usage (after `node tests/e2e_stac.js live`, which writes tests/_shots/stac/live_gdal_input.json):
#   "C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe" -I tests/stac_gdal_check.py
# It reads the same Earth Search files with GDAL (/vsicurl/, read only) on the same grid and compares:
#   Red (10 m on a 10 m grid)         must be identical
#   RedEdge1 (20 m), nearest          must be identical (an exact 2 x 2 copy, no shift)
#   RedEdge1 (20 m), bilinear         within 1 DN (rounding)
import base64
import json
import os
import sys

import numpy as np
from osgeo import gdal

gdal.UseExceptions()
gdal.SetConfigOption('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
gdal.SetConfigOption('CPL_VSIL_CURL_ALLOWED_EXTENSIONS', '.tif')

here = os.path.dirname(os.path.abspath(__file__))
src = os.path.join(here, '_shots', 'stac', 'live_gdal_input.json')
if not os.path.exists(src):
    sys.exit('Run "node tests/e2e_stac.js live" first: ' + src + ' is missing.')
d = json.load(open(src))
g = d['grid']
W, H, p = g['width'], g['height'], g['pixel']
x0, yt = g['origin']
bounds = (x0, yt - H * p, x0 + W * p, yt)


def page(b64):
    return np.frombuffer(base64.b64decode(b64), dtype='<u2').reshape(H, W).astype(np.int64)


def warp(href, alg):
    ds = gdal.Warp('/vsimem/pv_check.tif', '/vsicurl/' + href, outputBounds=bounds, xRes=p, yRes=p,
                   resampleAlg=alg, dstSRS=g['crs'], outputType=gdal.GDT_UInt16, multithread=False)
    a = ds.GetRasterBand(1).ReadAsArray().astype(np.int64)
    ds = None
    gdal.Unlink('/vsimem/pv_check.tif')
    return a


fails = 0


def report(name, a, b, tol):
    global fails
    diff = np.abs(a - b)
    ok = int(diff.max()) <= tol
    fails += 0 if ok else 1
    print(('   ok  ' if ok else ' FAIL  ') + '%s: %d x %d pixels, max difference %d DN, %d pixels differ (allowed %d DN)'
          % (name, W, H, int(diff.max()), int((diff > 0).sum()), tol))


print('grid', g['crs'], 'origin', g['origin'], 'pixel', p, 'size', W, 'x', H)
report('Red, 10 m copy', page(d['red']['data']), warp(d['red']['href'], 'near'), 0)
report('RedEdge1, 20 m by nearest', page(d['rededge1']['nearest']), warp(d['rededge1']['href'], 'near'), 0)
report('RedEdge1, 20 m by bilinear', page(d['rededge1']['bilinear']), warp(d['rededge1']['href'], 'bilinear'), 1)
print('ALL PASSED' if not fails else '%d FAILED' % fails)
sys.exit(1 if fails else 0)
