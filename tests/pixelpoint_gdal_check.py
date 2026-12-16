# Point Verification: files marked PixelIsPoint, checked with GDAL. AGPL-3.0-or-later
# Usage (after node tests/e2e_pixelpoint.js, which writes the files and the manifest; read only):
#   "C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe" -I tests/pixelpoint_gdal_check.py [manifest.json]
# 1. GDAL reads the mocked provider file as PixelIsPoint and puts its corner half a pixel up and left of the tie point.
# 2. The copy the page saved ("Save a copy as GeoTIFF") is PixelIsArea on the provider grid, and every pixel equals the
#    provider pixel at the same place (the copy is where the provider file is, not 15 m away).
# 3. The band the page added to an own image (nearest) equals gdal.Warp of the provider file onto that image's grid.
import sys, os, json
import numpy as np
from osgeo import gdal
gdal.UseExceptions()

here = os.path.dirname(os.path.abspath(__file__))
src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, '_shots', 'pixelpoint', 'manifest.json')
if not os.path.exists(src):
    sys.exit('Run "node tests/e2e_pixelpoint.js" first: ' + src + ' is missing.')
m = json.load(open(src))
fails = 0


def check(ok, msg):
    global fails
    fails += 0 if ok else 1
    print(('   ok  ' if ok else ' FAIL  ') + msg)


prov = gdal.Open(m['provider'])
gp = prov.GetGeoTransform()
check(prov.GetMetadataItem('AREA_OR_POINT') == 'Point' and gp[0] == 352185 and gp[3] == 4423815,
      'GDAL %s: the provider file is %s, corner (%g, %g)' % (gdal.__version__, prov.GetMetadataItem('AREA_OR_POINT'), gp[0], gp[3]))
area = gdal.Open(m['area'])
check(area.GetGeoTransform() == gp and np.array_equal(area.ReadAsArray(), prov.ReadAsArray()), 'the PixelIsArea twin has the same geotransform and pixels')

cp = gdal.Open(m['copy'])
gc = cp.GetGeoTransform()
dx, dy = (gc[0] - gp[0]) / gp[1], (gc[3] - gp[3]) / gp[5]
on_grid = abs(dx - round(dx)) < 1e-9 and abs(dy - round(dy)) < 1e-9
check(cp.GetMetadataItem('AREA_OR_POINT') == 'Area' and gc[1] == gp[1] and gc[5] == gp[5] and on_grid,
      'the copy is PixelIsArea on the provider grid: corner (%g, %g), %g x %g pixels from the provider corner' % (gc[0], gc[3], dx, dy))
if on_grid:
    a = cp.GetRasterBand(1).ReadAsArray()
    b = prov.GetRasterBand(1).ReadAsArray(int(round(dx)), int(round(dy)), cp.RasterXSize, cp.RasterYSize)
    check(np.array_equal(a, b), 'every pixel of the copy (%d x %d) equals the provider pixel at the same place' % (cp.RasterXSize, cp.RasterYSize))

c = m['composite']
page = np.fromfile(c['data'], dtype='<f4').reshape(c['h'], c['w'])
ds = gdal.Warp('/vsimem/pv_pp.tif', m['provider'], outputBounds=(c['x0'], c['y0'] - c['h'] * c['px'], c['x0'] + c['w'] * c['px'], c['y0']),
               xRes=c['px'], yRes=c['px'], resampleAlg='near', dstSRS='EPSG:%d' % c['epsg'], outputType=gdal.GDT_Float32, errorThreshold=0)
g = ds.GetRasterBand(1).ReadAsArray()
ds = None
gdal.Unlink('/vsimem/pv_pp.tif')
diff = np.abs(page - g)
check(float(diff.max()) == 0, 'the band added to the own image (%d x %d, nearest) equals gdal.Warp of the provider file: %d pixels differ'
      % (c['w'], c['h'], int((diff > 0).sum())))
print('ALL PASSED' if not fails else '%d FAILED' % fails)
sys.exit(1 if fails else 0)
