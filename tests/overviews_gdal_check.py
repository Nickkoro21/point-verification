# Point Verification: the copies made by "Build overviews" (js/overviews.js) checked with GDAL. AGPL-3.0-or-later
#
#   python tests/overviews_gdal_check.py --make DIR      write the small test rasters of tests/e2e_overviews.js into DIR
#   python tests/overviews_gdal_check.py [MANIFEST]      after tests/e2e_overviews.js (default tests/_shots/overviews/manifest.json)
#   python tests/overviews_gdal_check.py --arcpy         also open every copy with ArcGIS Pro (arcpy, read only)
#   python tests/overviews_gdal_check.py --pair ORIGINAL COPY image|map     one pair of files, without a manifest
#
# It shares no code with the page. For every pair (the file the page read, the copy it saved) it checks, opening the
# copy read only: the grid, the coordinate system, NoData, band names and colour table of the file; tiles of 256 x 256,
# Deflate, the predictor; every pixel of the full image equal to the file; the overviews against gdaladdo run on a copy
# of the file in a work folder (same levels and sizes, every pixel: mode and integer averages identical, floating point
# averages within 1e-6 of the value; the one known difference from GDAL 3.12 is counted, see below); the statistics
# stored in the copy returned by GDAL without computing anything, and equal to GDAL's own ComputeStatistics(False);
# that no warning was raised; and, when GDAL's validator is installed, that the layout is that of a COG.
#
# The known difference: for Int16 with a negative NoData and for NaN as NoData, gdaladdo -r mode of GDAL 3.12.2 writes 0
# where every pixel under an overview pixel is NoData. The page writes NoData there. Such files are compared level by
# level (gdaladdo with the single level 2 on each level of the copy), leaving out exactly those pixels.
import sys, os, json, math, shutil, subprocess, hashlib

try:
    import numpy as np
    from osgeo import gdal, osr
except Exception as e:                                        # pragma: no cover
    print('This check needs numpy and GDAL (the Python of ArcGIS Pro has both):', e); sys.exit(2)
gdal.UseExceptions()

HERE = os.path.dirname(os.path.abspath(__file__))
GDALADDO = os.path.join(os.path.dirname(sys.executable), 'Library', 'bin', 'gdaladdo.exe')
GT = {'uint8': 'Byte', 'uint16': 'UInt16', 'int16': 'Int16', 'uint32': 'UInt32', 'int32': 'Int32', 'float32': 'Float32', 'float64': 'Float64'}
fails = 0
oks = 0


def check(ok, msg):
    global fails, oks
    if ok: oks += 1
    else: fails += 1
    print(('   ok  ' if ok else ' FAIL  ') + msg)
    return ok


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 22), b''): h.update(b)
    return h.hexdigest()


# ------------------------------------------------------------------ the test rasters
def write(path, arr, nodata=None, epsg=32635, gt=(458000.0, 10.0, 0.0, 4336000.0, 0.0, -10.0), options=(), names=None, palette=None, point=False, scale=None, wkt=None, photometric=None):
    if os.path.exists(path): return path
    if arr.ndim == 2: arr = arr[None]
    nb, h, w = arr.shape
    opts = list(options)
    if photometric: opts.append('PHOTOMETRIC=' + photometric)
    ds = gdal.GetDriverByName('GTiff').Create(path, w, h, nb, gdal.GetDataTypeByName(GT[arr.dtype.name]), options=opts)
    if wkt: ds.SetProjection(wkt)
    elif epsg:
        sr = osr.SpatialReference(); sr.ImportFromEPSG(epsg); ds.SetProjection(sr.ExportToWkt())
    ds.SetGeoTransform(gt)
    if point: ds.SetMetadataItem('AREA_OR_POINT', 'Point')
    for b in range(nb):
        band = ds.GetRasterBand(b + 1)
        if nodata is not None: band.SetNoDataValue(nodata)
        if names: band.SetDescription(names[b])
        if scale: band.SetScale(scale[0]); band.SetOffset(scale[1])
        if palette is not None and b == 0:
            ct = gdal.ColorTable()
            for i, c in enumerate(palette): ct.SetColorEntry(i, tuple(c) + (255,))
            band.SetColorTable(ct)
    for b in range(nb): ds.GetRasterBand(b + 1).WriteArray(arr[b])
    ds = None
    return path


def blobs(rng, h, w, k, cell):
    """class codes in patches: a coarse random grid enlarged, with single pixels flipped"""
    g = rng.integers(0, k, (h // cell + 2, w // cell + 2))
    a = np.kron(g, np.ones((cell, cell), dtype=g.dtype))[:h, :w]
    flip = rng.random((h, w)) < 0.03
    a[flip] = rng.integers(0, k, int(flip.sum()))
    return a


def make(d):
    os.makedirs(d, exist_ok=True)
    rng = np.random.default_rng(20261218)
    T = ['TILED=YES', 'BLOCKXSIZE=256', 'BLOCKYSIZE=256']
    out = {}
    # images
    a = rng.integers(1, 256, (3, 777, 1001)).astype('uint8'); a[:, :90, :140] = 0; a[:, 300:303, 500:507] = 0
    out['img_u8_rgb'] = write(os.path.join(d, 'img_u8_rgb_1001x777.tif'), a, 0, options=T + ['COMPRESS=DEFLATE'], names=['Red', 'Green', 'Blue'], photometric='RGB')
    a = rng.integers(0, 65536, (4, 500, 600)).astype('uint16')
    out['img_u16_strips'] = write(os.path.join(d, 'img_u16_600x500.tif'), a, None, options=['COMPRESS=LZW', 'BLOCKYSIZE=8'], names=['Blue', 'Green', 'Red', 'NIR'], scale=(0.0001, -0.1))
    a = rng.integers(-2000, 2000, (300, 513)).astype('int16'); a[100:180, 200:330] = -32768; a[rng.random((300, 513)) < 0.2] = -32768
    out['img_i16_nd'] = write(os.path.join(d, 'img_i16_513x300.tif'), a, -32768, options=['TILED=YES', 'BLOCKXSIZE=128', 'BLOCKYSIZE=128'])
    a = (rng.random((2, 777, 1001)) * 1000).astype('float32'); a[:, 400:520, 100:260] = -9999; a[0][rng.random((777, 1001)) < 0.1] = -9999
    out['img_f32_nd'] = write(os.path.join(d, 'img_f32_1001x777.tif'), a, -9999.0, options=['TILED=YES', 'BLOCKXSIZE=512', 'BLOCKYSIZE=512', 'COMPRESS=DEFLATE', 'PREDICTOR=3'], names=['nDSM', 'Thermal'])
    a = (rng.random((300, 614)) * 50 + 1e6).astype('float32'); a[rng.random((300, 614)) < 0.3] = np.nan; a[:64, :64] = np.nan
    out['img_f32_nan'] = write(os.path.join(d, 'img_f32nan_614x300.tif'), a, float('nan'), options=T + ['COMPRESS=DEFLATE'])
    a = (rng.random((777, 600)) * 1000).astype('float32')
    out['img_f32_plain'] = write(os.path.join(d, 'img_f32_600x777.tif'), a, None, options=T, point=True)
    a = rng.integers(-2**31, 2**31, (500, 614)).astype('int32')
    out['img_i32'] = write(os.path.join(d, 'img_i32_614x500.tif'), a, None, options=T + ['COMPRESS=DEFLATE'])
    a = rng.random((601, 515)) * 1e6
    out['img_f64'] = write(os.path.join(d, 'img_f64_515x601.tif'), a, None, options=T + ['COMPRESS=DEFLATE'], epsg=4326, gt=(26.3, 0.0001, 0.0, 39.2, 0.0, -0.0001))
    # maps of class codes
    pal = [(0, 0, 0)] + [tuple(int(x) for x in rng.integers(30, 255, 3)) for _ in range(7)]
    a = (blobs(rng, 777, 1001, 7, 9) + 1).astype('uint8'); a[:70, :] = 255
    out['map_u8_palette'] = write(os.path.join(d, 'map_u8_1001x777.tif'), a, 255, options=['COMPRESS=DEFLATE'], palette=pal + [(0, 0, 0)] * 248)
    a = blobs(rng, 1200, 2049, 6, 5).astype('uint8')
    out['map_u8_nd0'] = write(os.path.join(d, 'map_u8_2049x1200.tif'), a, 0, options=T + ['COMPRESS=DEFLATE'])
    a = blobs(rng, 500, 600, 5, 3).astype('int16'); a[a == 0] = -1; a[200:260, 100:190] = -1
    out['map_i16_neg'] = write(os.path.join(d, 'map_i16_600x500.tif'), a, -1, options=T + ['COMPRESS=DEFLATE'])
    a = (blobs(rng, 2000, 300, 9, 4) * 1000).astype('uint16')
    out['map_u16'] = write(os.path.join(d, 'map_u16_300x2000.tif'), a, None, options=T)
    # a system without an EPSG code (an ESRI text in the file), as ArcGIS writes for a custom system
    wkt = 'PROJCS["Custom_TM",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",123456.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",26.5],PARAMETER["Scale_Factor",0.9999],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]'
    a = blobs(rng, 400, 700, 4, 6).astype('uint8')
    out['map_u8_custom'] = write(os.path.join(d, 'map_u8_custom_700x400.tif'), a, None, options=T + ['COMPRESS=DEFLATE'], epsg=None, wkt=wkt, gt=(120000.0, 2.5, 0.0, 4330000.0, 0.0, -2.5))
    # files the page does not copy
    a = rng.integers(0, 256, (4, 400, 600)).astype('uint8')
    out['no_alpha'] = write(os.path.join(d, 'rgba_600x400.tif'), a, None, options=T + ['COMPRESS=DEFLATE', 'ALPHA=YES'], photometric='RGB')
    out['no_jpeg'] = write(os.path.join(d, 'jpeg_600x400.tif'), a[:3], None, options=T + ['COMPRESS=JPEG'], photometric='RGB')
    out['no_small'] = write(os.path.join(d, 'small_256x200.tif'), a[0, :200, :256], None, options=T)
    p = os.path.join(d, 'with_ovr_600x400.tif')
    if not os.path.exists(p):
        write(p, a[0], None, options=T + ['COMPRESS=DEFLATE'])
        ds = gdal.Open(p, gdal.GA_Update); gdal.SetConfigOption('TIFF_USE_OVR', 'NO'); ds.BuildOverviews('AVERAGE', [2]); ds = None; gdal.SetConfigOption('TIFF_USE_OVR', None)
    out['no_has'] = p
    # a map above 40 million pixels (sample.html and compare.html cannot count it without overviews); it packs to about 1 MB
    p = os.path.join(d, 'map_big_7000x6000.tif')
    if not os.path.exists(p):
        a = (blobs(rng, 6000, 7000, 6, 40) + 1).astype('uint8'); a[:, :300] = 0
        write(p, a, 0, options=T + ['COMPRESS=DEFLATE'])
    out['map_big'] = p
    # the same map with one other class in one pixel: not the map of a sampling record made from map_big
    q = os.path.join(d, 'map_big_changed_7000x6000.tif')
    if not os.path.exists(q):
        shutil.copyfile(p, q)
        ds = gdal.Open(q, gdal.GA_Update); b = ds.GetRasterBand(1); v = int(b.ReadAsArray(3500, 3000, 1, 1)[0, 0]); b.WriteArray(np.array([[v % 6 + 1]], dtype='uint8'), 3500, 3000); ds = None
    out['map_big_changed'] = q
    # the Sentinel-2 demo image without its overviews (the demo points and the synthetic labels fall on it)
    demo = os.path.join(os.path.dirname(HERE), 'demo', 'sentinel2_l2a_lesvos_demo.tif')
    q = os.path.join(d, 's2_demo_noovr.tif')
    if not os.path.exists(q) and os.path.exists(demo):
        gdal.Translate(q, demo, creationOptions=['TILED=YES', 'BLOCKXSIZE=256', 'BLOCKYSIZE=256', 'COMPRESS=DEFLATE', 'PREDICTOR=3'])
    if os.path.exists(q): out['s2_noovr'] = q
    # 0.4.4 review: rasters so narrow that the width of the overviews stays 1 (gdaladdo makes those levels from the full
    # image), and a compression geotiff.js cannot read (Zstandard: not offered). A generator of their own, so the files
    # above keep their pixels.
    r2 = np.random.default_rng(20261219)
    out['img_narrow'] = write(os.path.join(d, 'img_f32_narrow_3x5000.tif'), r2.normal(100, 20, (5000, 3)).astype('float32'), None, options=['COMPRESS=DEFLATE'])
    a = r2.integers(1, 7, (10000, 10)).astype('uint8'); a[:300, :] = 0
    out['map_narrow'] = write(os.path.join(d, 'map_u8_narrow_10x10000.tif'), a, 0, options=['COMPRESS=DEFLATE'])
    out['no_zstd'] = write(os.path.join(d, 'zstd_600x400.tif'), r2.integers(0, 65535, (400, 600)).astype('uint16'), None, options=T + ['COMPRESS=ZSTD'])
    for k, v in out.items(): print(k, os.path.basename(v), os.path.getsize(v))
    return out


# ------------------------------------------------------------------ the checks
def read(ds, k=None):
    """all bands of the image (k None) or of overview k, as one array"""
    bands = [ds.GetRasterBand(b + 1) for b in range(ds.RasterCount)]
    return np.stack([(b if k is None else b.GetOverview(k)).ReadAsArray() for b in bands])


def same(a, b):
    return (a == b) | ((a != a) & (b != b))


def is_nodata(a, nd):
    if nd is None: return np.zeros(a.shape, dtype=bool)
    if nd != nd: return a != a
    if a.dtype.kind == 'f':
        t = a.dtype.type
        with np.errstate(over='ignore', invalid='ignore'):
            return (a == t(nd)) | (np.abs(a - t(nd)) < np.finfo(t).eps * np.abs(a + t(nd)) * 2)
    return a == nd


def addo(path, method, levels=()):
    r = subprocess.run([GDALADDO, '--config', 'TIFF_USE_OVR', 'NO', '-r', method, path] + [str(l) for l in levels], capture_output=True, text=True)
    if r.returncode: raise RuntimeError('gdaladdo: ' + r.stderr.strip())


def tag_text(path):
    b = open(path, 'rb').read(1 << 20)
    i = b.find(b'<GDALMetadata'); j = b.find(b'</GDALMetadata>', i)
    return b[i:j + 15].decode('utf8', 'replace') if i >= 0 else ''


def cog_errors(path):
    try:
        from osgeo_utils.samples import validate_cloud_optimized_geotiff as v
    except Exception:
        return None
    try:
        res = v.validate(path, full_check=True)
        return list(res[1]), list(res[0])
    except Exception as e:
        return [str(e)], []


def pair(name, original, copy, kind, work, expect_sha=None, method=None):
    print('--- ' + name + ': ' + os.path.basename(original) + ' -> ' + os.path.basename(copy) + ' (' + kind + ')')
    warnings = []
    gdal.PushErrorHandler(lambda cls, num, msg: warnings.append(msg))
    try:
        o = gdal.Open(original); c = gdal.Open(copy)
        ob = o.GetRasterBand(1); cb = c.GetRasterBand(1)
        nb = o.RasterCount
        method = method or ('mode' if kind == 'map' or ob.GetColorTable() is not None else 'average')
        check(c.RasterXSize == o.RasterXSize and c.RasterYSize == o.RasterYSize and c.RasterCount == nb and cb.DataType == ob.DataType,
              'size, bands and data type: %d x %d, %d band(s), %s' % (c.RasterXSize, c.RasterYSize, nb, gdal.GetDataTypeName(cb.DataType)))
        check(c.GetGeoTransform() == o.GetGeoTransform(), 'geotransform exactly that of the file: %s' % (c.GetGeoTransform(),))
        so = o.GetSpatialRef(); sc = c.GetSpatialRef()
        check((so is None and sc is None) or (so is not None and sc is not None and so.IsSame(sc) and so.ExportToWkt() == sc.ExportToWkt()),
              'coordinate system as in the file (%s)' % ('none' if sc is None else (sc.GetAuthorityCode(None) and 'EPSG:' + sc.GetAuthorityCode(None)) or sc.GetName()))
        check(c.GetMetadataItem('AREA_OR_POINT') == o.GetMetadataItem('AREA_OR_POINT'), 'pixel is %s, as in the file' % c.GetMetadataItem('AREA_OR_POINT'))
        ndo = [o.GetRasterBand(b + 1).GetNoDataValue() for b in range(nb)]; ndc = [c.GetRasterBand(b + 1).GetNoDataValue() for b in range(nb)]
        check(all((x is None and y is None) or (x is not None and y is not None and (x == y or (x != x and y != y))) for x, y in zip(ndo, ndc)), 'NoData as in the file: %s' % ndc[0])
        st = c.GetMetadata('IMAGE_STRUCTURE'); isint = np.issubdtype(np.dtype(gdal.GetDataTypeName(cb.DataType).lower().replace('byte', 'uint8')), np.integer)
        check(cb.GetBlockSize() == [256, 256] and st.get('COMPRESSION') == 'DEFLATE' and (nb == 1 or st.get('INTERLEAVE') == 'PIXEL') and st.get('PREDICTOR', '1') == ('2' if isint else '1'),
              'tiles of 256 x 256, Deflate, predictor %s%s' % (st.get('PREDICTOR', '1'), '' if nb == 1 else ', pixel interleaved'))
        check([o.GetRasterBand(b + 1).GetDescription() for b in range(nb)] == [c.GetRasterBand(b + 1).GetDescription() for b in range(nb)] and
              [(o.GetRasterBand(b + 1).GetScale(), o.GetRasterBand(b + 1).GetOffset()) for b in range(nb)] == [(c.GetRasterBand(b + 1).GetScale(), c.GetRasterBand(b + 1).GetOffset()) for b in range(nb)],
              'band names, scale and offset as in the file: %s' % ', '.join(c.GetRasterBand(b + 1).GetDescription() or '(none)' for b in range(nb)))
        cto = ob.GetColorTable(); ctc = cb.GetColorTable()
        check((cto is None and ctc is None) or (cto is not None and ctc is not None and cto.GetCount() == ctc.GetCount() and all(cto.GetColorEntry(i) == ctc.GetColorEntry(i) for i in range(cto.GetCount()))),
              'colour table as in the file (%s)' % ('none' if ctc is None else '%d entries' % ctc.GetCount()))
        check([o.GetRasterBand(b + 1).GetColorInterpretation() for b in range(nb)] == [c.GetRasterBand(b + 1).GetColorInterpretation() for b in range(nb)],
              'colour interpretation of the bands as in the file: %s' % ', '.join(gdal.GetColorInterpretationName(c.GetRasterBand(b + 1).GetColorInterpretation()) for b in range(nb)))
        A = read(o); B = read(c)
        d = ~same(A, B)
        check(not d.any(), 'every pixel of the full image equals the file (%d pixels, %d differ)' % (A.size, int(d.sum())))
        if expect_sha: check(c.GetMetadataItem('PV_CONTENT_SHA256') == expect_sha, 'pixel checksum of the page in the metadata: %s…' % str(c.GetMetadataItem('PV_CONTENT_SHA256'))[:16])
        check(c.GetMetadataItem('PV_OVERVIEWS') == method, 'the metadata name the resampling: %s' % c.GetMetadataItem('PV_OVERVIEWS'))

        # ---- overviews against gdaladdo on a copy of the file
        ref = os.path.join(work, 'ref_' + os.path.basename(original))
        shutil.copyfile(original, ref)
        addo(ref, method)
        g = gdal.Open(ref)
        gn = g.GetRasterBand(1).GetOverviewCount(); cn = cb.GetOverviewCount()
        gs = [(g.GetRasterBand(1).GetOverview(k).XSize, g.GetRasterBand(1).GetOverview(k).YSize) for k in range(gn)]
        cs = [(cb.GetOverview(k).XSize, cb.GetOverview(k).YSize) for k in range(cn)]
        check(cn == gn and cs == gs and cn > 0, 'overview levels as gdaladdo makes them by default: %s' % ', '.join('%d x %d' % s for s in cs))
        check(all(c.GetRasterBand(b + 1).GetOverview(k).GetBlockSize() == [256, 256] and c.GetRasterBand(b + 1).GetOverview(k).GetMetadataItem('RESAMPLING') == method.upper() for b in range(nb) for k in range(cn)),
              'every overview: tiles of 256 x 256, RESAMPLING=%s as gdaladdo writes it' % method.upper())
        nd = ndo[0]
        dt = A.dtype
        quirk = method == 'mode' and nd is not None and ((dt == np.int16 and nd < 0) or nd != nd)
        prev = A
        for k in range(min(cn, gn)):
            P = read(c, k)
            if not quirk:
                G = read(g, k)
            else:
                # level by level: gdaladdo with the single level 2 on the level before, as the page made it
                tmp = os.path.join(work, 'lvl_%d_' % k + os.path.basename(original))
                drv = gdal.GetDriverByName('GTiff').Create(tmp, prev.shape[2], prev.shape[1], nb, cb.DataType, options=['TILED=YES', 'COMPRESS=DEFLATE'])
                for b in range(nb):
                    drv.GetRasterBand(b + 1).SetNoDataValue(nd); drv.GetRasterBand(b + 1).WriteArray(prev[b])
                drv = None
                addo(tmp, method, [2])
                t = gdal.Open(tmp); G = read(t, 0); t = None
                os.remove(tmp)
            diff = ~same(P, G)
            if quirk:
                # where every pixel of the window is NoData the page writes NoData and GDAL 3.12 writes 0
                known = diff & is_nodata(P, nd) & (G == 0)
                # such a pixel must indeed have only NoData under it: its 2 x 2 (or wider) window of the level before
                ys, xs = np.nonzero(known.any(axis=0))
                ok_win = True
                for y, x in list(zip(ys, xs))[:2000]:
                    win = prev[:, int(y * prev.shape[1] / P.shape[1] + 1e-8): int(math.ceil((y + 1) * prev.shape[1] / P.shape[1] - 1e-8)), int(x * prev.shape[2] / P.shape[2] + 1e-8): int(math.ceil((x + 1) * prev.shape[2] / P.shape[2] - 1e-8))]
                    if not is_nodata(win[known[:, y, x]], nd).all(): ok_win = False; break
                rest = diff & ~known
                check(not rest.any() and ok_win, 'overview %d (%d x %d), mode: identical to gdaladdo, except %d pixels with only NoData under them, where GDAL 3.12 writes 0 and the page NoData' % (k + 1, P.shape[2], P.shape[1], int(known.sum())))
            elif dt.kind == 'f' and method == 'average':
                with np.errstate(invalid='ignore', over='ignore'):
                    far = diff & ~(np.abs(P.astype('float64') - G.astype('float64')) <= 1e-6 * np.maximum(1.0, np.abs(G.astype('float64'))))
                check(not far.any(), 'overview %d (%d x %d), average: within 1e-6 of gdaladdo in every pixel; %d of %d identical bit for bit' % (k + 1, P.shape[2], P.shape[1], int(P.size - diff.sum()), P.size))
            else:
                check(not diff.any(), 'overview %d (%d x %d), %s: identical to gdaladdo in every pixel (%d pixels, %d differ)' % (k + 1, P.shape[2], P.shape[1], method, P.size, int(diff.sum())))
            # NoData: an overview pixel is NoData only when every pixel under it is
            if nd is not None and not (quirk and False):
                for b in range(nb):
                    pn = is_nodata(P[b], nd)
                    src = is_nodata(prev[b], nd)
                    h2, w2 = P[b].shape; h1, w1 = prev[b].shape
                    if h1 == 2 * h2 and w1 == 2 * w2:
                        allnd = src.reshape(h2, 2, w2, 2).all(axis=(1, 3))
                        if not (pn == allnd).all():
                            check(False, 'overview %d band %d: NoData exactly where all four pixels under it are NoData' % (k + 1, b + 1)); break
                else:
                    if prev.shape[1] == 2 * P.shape[1] and prev.shape[2] == 2 * P.shape[2]: check(True, 'overview %d: NoData exactly where all four pixels under it are NoData' % (k + 1))
            prev = P
        g = None

        # ---- statistics: stored, exact, and read by GDAL without computing
        ref2 = os.path.join(work, 'stat_' + os.path.basename(original))
        shutil.copyfile(original, ref2)
        s = gdal.Open(ref2, gdal.GA_Update)
        txt = tag_text(copy)
        check('STATISTICS_APPROXIMATE' not in txt and 'STATISTICS_MINIMUM' in txt, 'statistics are items of GDAL_METADATA, with no STATISTICS_APPROXIMATE (GDAL 3.12 writes that only for approximate ones)')
        allok = True; line = []
        for b in range(nb):
            band = c.GetRasterBand(b + 1); md = band.GetMetadata()
            try: gstat = s.GetRasterBand(b + 1).ComputeStatistics(False)
            except Exception: gstat = None
            gmd = s.GetRasterBand(b + 1).GetMetadata()
            if gstat is None:
                ok = md.get('STATISTICS_VALID_PERCENT') == '0' and 'STATISTICS_MINIMUM' not in md
                allok = allok and ok; line.append('band %d no valid pixel' % (b + 1)); continue
            try: stored = band.GetStatistics(False, False)      # approx_ok False, force False: nothing is computed
            except Exception as e: stored = None
            ok = stored is not None and all(k in md for k in ('STATISTICS_MINIMUM', 'STATISTICS_MAXIMUM', 'STATISTICS_MEAN', 'STATISTICS_STDDEV', 'STATISTICS_VALID_PERCENT'))
            if ok:
                ok = [float(md['STATISTICS_MINIMUM']), float(md['STATISTICS_MAXIMUM']), float(md['STATISTICS_MEAN']), float(md['STATISTICS_STDDEV'])] == list(stored)
                tol = lambda x, y: abs(x - y) <= 1e-9 * max(1.0, abs(y))
                ok = ok and stored[0] == float(gmd['STATISTICS_MINIMUM']) and stored[1] == float(gmd['STATISTICS_MAXIMUM']) and tol(stored[2], gstat[2]) and tol(stored[3], gstat[3])   # minimum and maximum: the same text as GDAL writes (%.14g)
                ok = ok and abs(float(md['STATISTICS_VALID_PERCENT']) - float(gmd['STATISTICS_VALID_PERCENT'])) <= 0.0101
                # and against numpy, on every valid pixel
                v = A[b][~(is_nodata(A[b], ndo[b]) | (A[b] != A[b]))].astype('float64')
                near = lambda x, y: abs(x - y) <= 1e-13 * abs(y)                   # the 14 digits of the text
                ok = ok and v.size > 0 and near(stored[0], v.min()) and near(stored[1], v.max()) and tol(stored[2], v.mean()) and tol(stored[3], v.std())
                line.append('band %d min %s max %s mean %s std %s valid %s %%' % (b + 1, md['STATISTICS_MINIMUM'], md['STATISTICS_MAXIMUM'], md['STATISTICS_MEAN'], md['STATISTICS_STDDEV'], md['STATISTICS_VALID_PERCENT']))
            allok = allok and ok
        check(allok, 'GetStatistics(approx_ok=False, force=False) returns the stored statistics, equal to ComputeStatistics(False) of GDAL and to numpy on every valid pixel: ' + '; '.join(line))
        s = None
        check(not os.path.exists(copy + '.aux.xml') and not os.path.exists(copy + '.ovr'), 'nothing was written next to the copy (no .aux.xml, no .ovr)')
        cg = cog_errors(copy)
        if cg is None: print('   --  the COG validator of GDAL (osgeo_utils) is not installed: layout not validated')
        else: check(not cg[0], 'validate_cloud_optimized_geotiff: a valid COG layout' + (' (' + '; '.join(cg[0]) + ')' if cg[0] else '') + (' [warnings: ' + '; '.join(cg[1]) + ']' if cg[1] else ''))
        o = None; c = None
    finally:
        gdal.PopErrorHandler()
    check(not warnings, 'GDAL raised no warning' + ('' if not warnings else ': ' + ' | '.join(warnings[:3])))


def approximate_flag(work):
    """why the page writes no STATISTICS_APPROXIMATE item: with the item present, whatever its value, GDAL does not return stored statistics as exact"""
    p = os.path.join(work, 'flag.tif')
    for val, expect in ((None, True), ('NO', False), ('YES', False)):
        ds = gdal.GetDriverByName('GTiff').Create(p, 300, 300, 1, gdal.GDT_Byte)
        b = ds.GetRasterBand(1); b.Fill(7)
        for k, v in (('STATISTICS_MINIMUM', '7'), ('STATISTICS_MAXIMUM', '7'), ('STATISTICS_MEAN', '7'), ('STATISTICS_STDDEV', '0')): b.SetMetadataItem(k, v)
        if val: b.SetMetadataItem('STATISTICS_APPROXIMATE', val)
        ds = None
        ds = gdal.Open(p)
        try: got = ds.GetRasterBand(1).GetStatistics(False, False); ok = got is not None and list(got) == [7.0, 7.0, 7.0, 0.0]
        except Exception: ok = False
        ds = None; os.remove(p)
        check(ok == expect, 'GDAL %s: stored statistics %s STATISTICS_APPROXIMATE%s are %sreturned as exact' % (gdal.__version__, 'without' if val is None else 'with', '' if val is None else '=' + val, '' if ok else 'not '))


def arcpy_check(cases, work):
    """ArcGIS Pro: the statistics are read from the copy as it is (read only). Whether it finds the pyramids is asked on a
    duplicate in the work folder, for a raster large enough for ArcGIS Pro to build pyramids at all (it builds none for a
    small one): Build Pyramids, told to skip existing ones, must write no .ovr file and leave the duplicate as it is. The
    same on a duplicate of the file the page read must write an .ovr file: the control."""
    try:
        import arcpy
    except Exception as e:
        print('   --  arcpy is not available here (%s): skipped' % str(e).splitlines()[0]); return
    ver = arcpy.GetInstallInfo()['Version']
    near = lambda x, y: abs(x - y) <= 1e-9 * max(1.0, abs(y))

    def pyramids(src, tag):
        dup = os.path.join(work, tag + '_' + os.path.basename(src))
        shutil.copyfile(src, dup)
        h = sha256(dup)
        arcpy.management.BuildPyramids(dup, skip_existing='SKIP_EXISTING')
        made = sorted(f for f in os.listdir(work) if f.startswith(tag + '_') and f != os.path.basename(dup))
        same = sha256(dup) == h
        for f in made + [os.path.basename(dup)]: os.remove(os.path.join(work, f))
        return [f for f in made if f.lower().endswith('.ovr')], same

    asked = False
    for c in cases:
        name, copy = c['name'], c['copy']
        try:
            folder = os.path.dirname(copy); before = sorted(os.listdir(folder)); h0 = sha256(copy)
            ds = gdal.Open(copy); nb = ds.RasterCount; large = max(ds.RasterXSize, ds.RasterYSize) >= 3000
            want = [ds.GetRasterBand(b + 1).GetMetadata() for b in range(nb)]
            ds = None
            r = arcpy.Raster(copy)
            st = r.getStatistics()
            ok = r.bandCount == nb and len(st) == nb
            for b in range(nb if ok else 0):
                if 'STATISTICS_MINIMUM' not in want[b]: continue
                ok = ok and near(st[b]['min'], float(want[b]['STATISTICS_MINIMUM'])) and near(st[b]['max'], float(want[b]['STATISTICS_MAXIMUM'])) and near(st[b]['mean'], float(want[b]['STATISTICS_MEAN'])) and \
                    near(st[b]['standardDeviation'], float(want[b]['STATISTICS_STDDEV'])) and st[b].get('skipX', 1) == 1 and st[b].get('skipY', 1) == 1
            del r
            check(ok and sorted(os.listdir(folder)) == before and sha256(copy) == h0,
                  'arcpy %s reads %s: %d band(s), the statistics of the file, as exact ones (band 1: min %s, max %s, mean %s, std %s); the file and its folder are untouched' % (
                      ver, name, nb, st and st[0].get('min'), st and st[0].get('max'), st and st[0].get('mean'), st and st[0].get('standardDeviation')))
            if large:
                asked = True
                o = arcpy.Raster(c['original']); none = not o.getStatistics(); del o
                ovr, same = pyramids(copy, 'arc')
                ovr0, same0 = pyramids(c['original'], 'ctl')
                check(not ovr and same, 'arcpy %s, %s: Build Pyramids with "skip existing" writes no .ovr file for a duplicate of the copy and leaves it as it is, so ArcGIS Pro finds the pyramids inside the file' % (ver, name))
                check(none and bool(ovr0), 'control, the file the page read (%s): arcpy finds no statistics in it, and Build Pyramids does write an .ovr file for it (%s)' % (os.path.basename(c['original']), ', '.join(x.split('_', 1)[1] for x in ovr0) or 'none'))
        except Exception as e:
            check(False, 'arcpy with %s: %s' % (name, str(e).splitlines()[0]))
    if not asked: print('   --  no pair is large enough (3000 pixels on a side) for ArcGIS Pro to build pyramids: not asked whether it finds them')


def main(argv):
    if '--make' in argv:
        make(argv[argv.index('--make') + 1]); return 0
    work = None
    if '--pair' in argv:
        i = argv.index('--pair'); orig, copy, kind = argv[i + 1], argv[i + 2], argv[i + 3]
        work = os.path.join(os.path.dirname(os.path.abspath(copy)), 'gdal_work'); os.makedirs(work, exist_ok=True)
        cases = [{'name': os.path.basename(orig), 'original': orig, 'copy': copy, 'kind': kind}]
    else:
        args = [a for a in argv[1:] if not a.startswith('--')]
        mf = args[0] if args else os.path.join(HERE, '_shots', 'overviews', 'manifest.json')
        if not os.path.exists(mf): print('No manifest: run tests/e2e_overviews.js first (' + mf + ')'); return 2
        m = json.load(open(mf, encoding='utf8'))
        cases = m['cases']
        work = os.path.join(os.path.dirname(os.path.abspath(mf)), 'gdal_work'); os.makedirs(work, exist_ok=True)
    print('GDAL ' + gdal.__version__ + ', ' + str(len(cases)) + ' pair(s)')
    for cse in cases:
        if cse.get('original_sha256'): check(sha256(cse['original']) == cse['original_sha256'], cse['name'] + ': the file the page read is unchanged, byte for byte (SHA-256 as before the build)')
        pair(cse['name'], cse['original'], cse['copy'], cse['kind'], work, cse.get('content_sha256'), cse.get('method'))
    print('--- GDAL and the STATISTICS_APPROXIMATE item')
    approximate_flag(work)
    if '--arcpy' in argv:
        print('--- ArcGIS Pro (arcpy, read only)')
        arcpy_check(cases, work)
    shutil.rmtree(work, ignore_errors=True)
    print(('ALL CHECKS PASSED' if not fails else 'FAILED') + ': %d ok, %d failed' % (oks, fails))
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
