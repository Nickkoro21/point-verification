# Point Verification: copies of files with transparency, and copies written piece by piece, checked with GDAL. AGPL-3.0-or-later
#
#   python tests/bigfiles_gdal_check.py --make DIR      write the small test rasters of tests/e2e_bigfiles.js into DIR
#   python tests/bigfiles_gdal_check.py [MANIFEST]      after tests/e2e_bigfiles.js (default tests/_shots/bigfiles/manifest.json)
#   python tests/bigfiles_gdal_check.py --pair ORIGINAL COPY image|map     one pair of files, without a manifest
#
# It shares no code with the page. For every pair (the file the page read, the copy it saved) it opens the copy read
# only and compares it with what GDAL itself makes of the same file: gdaladdo -r average (or -r mode for a map of class
# codes) run on a copy of the file in a work folder, and ComputeStatistics(False) of the file.
#   transparency   an alpha band stays an alpha band (ExtraSamples), a mask stays a mask of one bit inside the file; the
#                  mask flags GDAL reports for every band are those of the file
#   full image     every pixel of every band, and of the mask, equal to the file
#   overviews      the same levels; every band of every level against gdaladdo (integers identical; floating point
#                  within 1e-6 of the value, with the count of pixels identical bit for bit); the mask of every level
#                  identical to the one gdaladdo writes
#   statistics     stored in the copy, returned by GDAL without computing, equal to ComputeStatistics(False) of the file
#                  (which counts the valid pixels only, and every pixel of an alpha band)
#   the rule       a case marked "rule" is one where the page has a rule of its own (NoData declared together with an
#                  alpha band or a mask) or another order of work than GDAL (a mask in a band-interleaved file): its
#                  overviews, masks and statistics are computed here with numpy, from the rule as it is written in
#                  js/overviews.js (transparency), and compared with the copy; how far gdaladdo lies from it is printed
#   layout         a case marked "bigtiff" starts with the BigTIFF signature (43) and opens like any GeoTIFF; a case with
#                  "same_as" has, in every band, level and mask, the pixels of the copy the page made in memory
# What gdaladdo does with transparency was measured first (GDAL 3.12.2, see the notes in js/overviews.js, transparency):
#   an average leaves out the pixels a mask marks, or those where the alpha band is 0 when that band is the last of 2 or
#   of 4 bands of 8 or 16 bits; an alpha band in any other place is averaged like the others and leaves nothing out;
#   the alpha band is averaged over its own non-zero values; the mask of a level is valid where any pixel under it is;
#   -r mode ignores transparency and reduces the mask like a band.
import sys, os, json, shutil, struct, subprocess, hashlib

try:
    import numpy as np
    from osgeo import gdal, osr
except Exception as e:                                        # pragma: no cover
    print('This check needs numpy and GDAL (the Python of ArcGIS Pro has both):', e); sys.exit(2)
gdal.UseExceptions()

HERE = os.path.dirname(os.path.abspath(__file__))
GDALADDO = os.path.join(os.path.dirname(sys.executable), 'Library', 'bin', 'gdaladdo.exe')
GT = {'uint8': 'Byte', 'uint16': 'UInt16', 'int16': 'Int16', 'float32': 'Float32'}
fails = 0
oks = 0


def check(ok, msg):
    global fails, oks
    if ok: oks += 1
    else: fails += 1
    print(('   ok  ' if ok else ' FAIL  ') + msg)
    return ok


# ------------------------------------------------------------------ the test rasters
def write(path, arr, alpha=None, mask=None, nodata=None, options=(), photometric='MINISBLACK', names=None, palette=None):
    """arr: bands x rows x columns. alpha: the number of the band that is an alpha band (0-based). mask: rows x columns,
    0 where the pixel is not valid (written as a mask inside the file)."""
    if os.path.exists(path): return path
    nb, h, w = arr.shape
    opts = list(options) + ['PHOTOMETRIC=' + photometric] + ([] if alpha is not None else ['ALPHA=NO'])
    gdal.SetConfigOption('GDAL_TIFF_INTERNAL_MASK', 'YES')
    ds = gdal.GetDriverByName('GTiff').Create(path, w, h, nb, gdal.GetDataTypeByName(GT[arr.dtype.name]), options=opts)
    sr = osr.SpatialReference(); sr.ImportFromEPSG(32635); ds.SetProjection(sr.ExportToWkt())
    ds.SetGeoTransform((458000.0, 0.05, 0.0, 4336000.0, 0.0, -0.05))
    if alpha is not None: ds.GetRasterBand(alpha + 1).SetColorInterpretation(gdal.GCI_AlphaBand)
    for b in range(nb):
        band = ds.GetRasterBand(b + 1)
        if nodata is not None: band.SetNoDataValue(nodata)
        if names: band.SetDescription(names[b])
        if palette is not None and b == 0:
            ct = gdal.ColorTable()
            for i, c in enumerate(palette): ct.SetColorEntry(i, tuple(c) + (255,))
            band.SetColorTable(ct)
    for b in range(nb): ds.GetRasterBand(b + 1).WriteArray(arr[b])
    if mask is not None:
        ds.CreateMaskBand(gdal.GMF_PER_DATASET)
        ds.GetRasterBand(1).GetMaskBand().WriteArray(np.where(mask, 255, 0).astype('uint8'))
    ds = None
    return path


def holes(rng, h, w, p=0.3, cell=23):
    """True where a pixel is valid: large patches that are not, an empty border, and single pixels flipped"""
    g = rng.random((h // cell + 2, w // cell + 2)) < p
    m = np.kron(g, np.ones((cell, cell), dtype=bool))[:h, :w]
    m[:, : w // 9] = True; m[: h // 11, :] = True
    m ^= rng.random((h, w)) < 0.03
    return ~m


def alpha_of(rng, valid, top, dtype):
    """an alpha band: 0 where not valid, the top value where valid, and partly transparent in a fifth of the valid pixels"""
    part = rng.random(valid.shape) < 0.2
    a = np.where(valid, top, 0).astype('float64')
    a = np.where(valid & part, np.floor(rng.random(valid.shape) * (top - 1)) + 1 if top > 1 else rng.random(valid.shape) * 0.9 + 0.05, a)
    return a.astype(dtype)


def blobs(rng, h, w, k, cell):
    g = rng.integers(0, k, (h // cell + 2, w // cell + 2))
    a = np.kron(g, np.ones((cell, cell), dtype=g.dtype))[:h, :w]
    flip = rng.random((h, w)) < 0.03
    a[flip] = rng.integers(0, k, int(flip.sum()))
    return a


def make(d):
    os.makedirs(d, exist_ok=True)
    rng = np.random.default_rng(20261222)
    T = ['TILED=YES', 'BLOCKXSIZE=256', 'BLOCKYSIZE=256']
    out = {}
    j = lambda n: os.path.join(d, n)
    # ---- an alpha band that GDAL takes as the mask: the last of 4 or of 2 bands, 8 or 16 bits
    v = holes(rng, 777, 1001); a = rng.integers(0, 256, (4, 777, 1001)).astype('uint8'); a[3] = alpha_of(rng, v, 255, 'uint8')
    out['rgba_u8'] = write(j('rgba_u8_1001x777.tif'), a, alpha=3, options=T + ['COMPRESS=DEFLATE'], photometric='RGB', names=['Red', 'Green', 'Blue', 'Alpha'])
    v = holes(rng, 500, 600); a = rng.integers(0, 65536, (2, 500, 600)).astype('uint16'); a[1] = alpha_of(rng, v, 65535, 'uint16')
    out['graya_u16'] = write(j('graya_u16_600x500.tif'), a, alpha=1, options=['COMPRESS=LZW', 'BLOCKYSIZE=8'])
    v = holes(rng, 511, 613); a = rng.integers(0, 256, (4, 511, 613)).astype('uint8'); a[3] = alpha_of(rng, v, 255, 'uint8')
    out['rgba_u8_band'] = write(j('rgba_u8_band_613x511.tif'), a, alpha=3, options=T + ['COMPRESS=DEFLATE', 'INTERLEAVE=BAND'], photometric='RGB')
    # ---- an alpha band GDAL does not take as a mask: not the last of 2 or 4 bands, or floating point
    v = holes(rng, 403, 601); a = rng.random((8, 403, 601)).astype('float32'); a[7] = alpha_of(rng, v, 1, 'float32')
    out['ms7a_f32'] = write(j('ms7a_f32_601x403.tif'), a, alpha=7, options=T + ['COMPRESS=DEFLATE'], names=['Blue', 'Green', 'Red', 'RedEdge', 'NIR', 'nDSM', 'Thermal', 'Alpha'])
    v = holes(rng, 400, 601); a = rng.integers(0, 65536, (5, 400, 601)).astype('uint16'); a[4] = alpha_of(rng, v, 65535, 'uint16')
    out['ms4a_u16'] = write(j('ms4a_u16_601x400.tif'), a, alpha=4, options=T)
    v = holes(rng, 403, 601); a = (rng.random((4, 403, 601)) * 100).astype('float32'); a[3] = alpha_of(rng, v, 1, 'float32')
    out['rgba_f32'] = write(j('rgba_f32_601x403.tif'), a, alpha=3, options=T + ['COMPRESS=DEFLATE'])
    # ---- a mask inside the file
    v = holes(rng, 777, 1001); a = rng.integers(0, 256, (3, 777, 1001)).astype('uint8')
    out['mask_u8_rgb'] = write(j('mask_u8_rgb_1001x777.tif'), a, mask=v, options=T + ['COMPRESS=DEFLATE'], photometric='RGB', names=['Red', 'Green', 'Blue'])
    v = holes(rng, 511, 613); a = (rng.random((7, 511, 613)) * 0.8).astype('float32')
    out['mask_f32_7b'] = write(j('mask_f32_7b_613x511.tif'), a, mask=v, options=['TILED=YES', 'BLOCKXSIZE=128', 'BLOCKYSIZE=128'], names=['Blue', 'Green', 'Red', 'RedEdge', 'NIR', 'nDSM', 'Thermal'])
    v = holes(rng, 300, 513); a = rng.integers(0, 65536, (1, 300, 513)).astype('uint16')
    out['mask_u16'] = write(j('mask_u16_513x300.tif'), a, mask=v, options=['COMPRESS=DEFLATE', 'BLOCKYSIZE=16'])
    v = holes(rng, 400, 600); v2 = holes(rng, 400, 600); a = rng.integers(0, 256, (4, 400, 600)).astype('uint8'); a[3] = alpha_of(rng, v2, 255, 'uint8')
    out['mask_rgba_u8'] = write(j('mask_rgba_u8_600x400.tif'), a, alpha=3, mask=v, options=T + ['COMPRESS=DEFLATE'], photometric='RGB')
    # ---- maps of class codes: the most common value takes no account of transparency
    v = holes(rng, 777, 1001, cell=31); a = (blobs(rng, 777, 1001, 7, 9) + 1).astype('uint8')[None]
    out['map_u8_mask'] = write(j('map_u8_mask_1001x777.tif'), a, mask=v, options=T + ['COMPRESS=DEFLATE'])
    v = holes(rng, 500, 600); a = np.stack([(blobs(rng, 500, 600, 6, 7) + 1).astype('uint8'), alpha_of(rng, v, 255, 'uint8')])
    out['map_u8_alpha'] = write(j('map_u8_alpha_600x500.tif'), a, alpha=1, options=T + ['COMPRESS=DEFLATE'])
    # ---- files the page does not copy: NoData together with an alpha band or a mask, and a mask with the bands one after the other
    v = holes(rng, 400, 600); a = rng.integers(1, 256, (4, 400, 600)).astype('uint8'); a[3] = alpha_of(rng, v, 255, 'uint8')
    out['no_alpha_nodata'] = write(j('rgba_nodata_600x400.tif'), a, alpha=3, nodata=0, options=T + ['COMPRESS=DEFLATE'], photometric='RGB')
    out['no_mask_nodata'] = write(j('mask_nodata_600x400.tif'), a[:3], mask=v, nodata=0, options=T + ['COMPRESS=DEFLATE'], photometric='RGB')
    out['no_mask_band'] = write(j('mask_band_600x400.tif'), a[:3], mask=v, options=T + ['COMPRESS=DEFLATE', 'INTERLEAVE=BAND'], photometric='RGB')
    # ---- images without transparency, for the copy written piece by piece (the same pixels as the copy made in memory)
    a = (rng.random((3, 1300, 1700)) * 1000).astype('float32'); a[:, 400:620, 100:460] = -9999; a[0][rng.random((1300, 1700)) < 0.1] = -9999
    out['img_f32_nd'] = write(j('img_f32_1700x1300.tif'), a, nodata=-9999.0, options=['TILED=YES', 'BLOCKXSIZE=512', 'BLOCKYSIZE=512', 'COMPRESS=DEFLATE'], names=['Red', 'NIR', 'nDSM'])
    a = (blobs(rng, 1500, 2100, 6, 11) + 1).astype('uint8'); a[:, :200] = 0
    out['map_u8_nd'] = write(j('map_u8_2100x1500.tif'), a[None], nodata=0, options=T + ['COMPRESS=DEFLATE'])
    # ---- a mask, and an alpha band of floating point: averaged over its own values that round to a byte above 0
    # (added last, so the files above keep their pixels)
    v = holes(rng, 400, 600); v2 = holes(rng, 400, 600); a = (rng.random((4, 400, 600)) * 100).astype('float32'); a[3] = alpha_of(rng, v2, 1, 'float32')
    out['mask_rgba_f32'] = write(j('mask_rgba_f32_600x400.tif'), a, alpha=3, mask=v, options=T + ['COMPRESS=DEFLATE'])
    # ---- NoData together with an alpha band or a mask, as drone orthophotos have them (the rule of the page)
    def patches(shape):                                       # where a band holds NoData: patches and single pixels, another set in every band
        return np.stack([~holes(rng, shape[1], shape[2], p=0.12, cell=17) for _ in range(shape[0])])
    def ortho(name, dtype, shape, nodata, top, alpha=True, mask=False, put=None, span=None, **kw):
        nb, h, w = shape; v = holes(rng, h, w)
        a = (rng.random((nb, h, w)) * (span or top)).astype(dtype) if np.dtype(dtype).kind == 'f' else rng.integers(np.iinfo(dtype).min, np.iinfo(dtype).max + 1, (nb, h, w)).astype(dtype)
        if put is not None: a[patches(shape)] = put
        if alpha: a[nb - 1] = alpha_of(rng, v, top, dtype)
        out[name] = write(j(name + '_%dx%d.tif' % (w, h)), a, alpha=nb - 1 if alpha else None, mask=v if mask else None, nodata=nodata, **kw)
    ortho('nd_rgba_u8_255', 'uint8', (4, 777, 1001), 255, 255, put=255, options=T + ['COMPRESS=DEFLATE'], photometric='RGB', names=['Red', 'Green', 'Blue', 'Alpha'])
    ortho('nd_rgba_u8_m10000', 'uint8', (4, 403, 601), -10000, 255, options=T + ['COMPRESS=LZW'], photometric='RGB')
    ortho('nd_ms7a_f32', 'float32', (8, 511, 613), -10000, 1, put=-10000, options=T + ['COMPRESS=DEFLATE'])
    ortho('nd_ms5a_u16', 'uint16', (6, 400, 601), 65535, 65535, put=65535, options=T)
    ortho('nd_rgba_f32_nan', 'float32', (4, 403, 601), float('nan'), 1, put=np.nan, options=T)
    ortho('nd_rgba_f32_huge', 'float32', (4, 400, 600), None, 1, options=T)
    ortho('nd_mask_i16', 'int16', (2, 403, 601), -32768, 0, alpha=False, mask=True, put=-32768, options=T)
    ortho('nd_mask_f32_band', 'float32', (3, 511, 613), -9999, 1, alpha=False, mask=True, put=-9999, span=100, options=T + ['INTERLEAVE=BAND', 'COMPRESS=DEFLATE'])
    ortho('nd_mask_rgba_u8', 'uint8', (4, 400, 600), 0, 255, mask=True, put=0, options=T + ['COMPRESS=DEFLATE'], photometric='RGB')
    ortho('mask_band_u8', 'uint8', (3, 1555, 2003), None, 255, alpha=False, mask=True, options=T + ['INTERLEAVE=BAND', 'COMPRESS=DEFLATE'], photometric='RGB')
    # a NoData value that Float32 cannot hold (the smallest Float64, which some programs write): GDAL does not write it, so it goes into the file as text
    p = out['nd_rgba_f32_huge']; tag_nodata(p, '-1.7976931348623157e+308')
    v = holes(rng, 500, 601, cell=31); a = (blobs(rng, 500, 601, 7, 9)).astype('uint8')[None]
    out['map_u8_nd_mask'] = write(j('map_u8_nd_mask_601x500.tif'), a, mask=v, nodata=0, options=T + ['COMPRESS=DEFLATE'])
    a = np.stack([(blobs(rng, 500, 600, 6, 7)).astype('uint8'), alpha_of(rng, v[:, :600], 255, 'uint8')])
    out['map_u8_nd_alpha'] = write(j('map_u8_nd_alpha_600x500.tif'), a, alpha=1, nodata=0, options=T + ['COMPRESS=DEFLATE'])
    # ---- a file the page still does not copy: JPEG inside, with a mask and NoData
    a = rng.integers(1, 256, (3, 400, 600)).astype('uint8')
    out['no_jpeg_mask'] = write(j('jpeg_mask_nodata_600x400.tif'), a, mask=holes(rng, 400, 600), nodata=0, options=T + ['COMPRESS=JPEG', 'PHOTOMETRIC=YCBCR'])
    for k, p in out.items(): print(k, os.path.basename(p), os.path.getsize(p))
    return out


def tag_nodata(path, text):
    """appends a directory with GDAL_NODATA to a small classic TIFF that has none (little-endian, one directory)"""
    d = bytearray(open(path, 'rb').read())
    if text.encode() in d: return
    at = struct.unpack_from('<I', d, 4)[0]; n = struct.unpack_from('<H', d, at)[0]
    es = [bytes(d[at + 2 + 12 * i: at + 14 + 12 * i]) for i in range(n)]; nxt = bytes(d[at + 2 + 12 * n: at + 6 + 12 * n])
    t = text.encode() + b'\0'; d += b'\0' * (len(d) & 1); where = len(d); d += t + b'\0' * (len(t) & 1); new = len(d)
    es.append(struct.pack('<HHII', 42113, 2, len(t), where)); es.sort(key=lambda e: struct.unpack_from('<H', e)[0])
    d += struct.pack('<H', len(es)) + b''.join(es) + nxt
    struct.pack_into('<I', d, 4, new); open(path, 'wb').write(d)


# ------------------------------------------------------------------ the rule of the page, with numpy
def weights(n, m):
    """m x n: the share of every pixel that lies under each pixel of the level below"""
    r = n / m; lo = np.arange(m) * r; hi = lo + r; i = np.arange(n)
    w = np.minimum(hi[:, None], i + 1) - np.maximum(lo[:, None], i)
    w[w < 1e-7] = 0
    return w


def reduce_mean(a, count, nd, dt):
    """the mean of the pixels that count; nd (or 0) where none does; a mean equal to nd moves to the next value. Also: True
    where the mean lies so near a half that the last digit of a sum decides the rounding"""
    h, w = a.shape; y = weights(h, (h + 1) // 2); x = weights(w, (w + 1) // 2)
    c = count.astype('float64'); den = y @ c @ x.T
    num = y @ np.where(count, a, 0).astype('float64') @ x.T
    none = ((y > 0).astype('float64') @ c @ (x > 0).astype('float64').T) == 0
    with np.errstate(divide='ignore', invalid='ignore'): v = num / den
    v[none] = 0; near = np.zeros(v.shape, dtype=bool)
    if dt.kind != 'f':
        near = np.abs(v - np.floor(v) - 0.5) < (1e-9 if dt.name in ('uint8', 'uint16') else 5e-3)
        v = np.where(v >= 0, np.floor(v + 0.5), np.ceil(v - 0.5))
        if nd is not None: v[v == nd] = nd - 1 if nd == np.iinfo(dt).max else nd + 1
    else:
        v = v.astype(dt)
        if nd is not None and nd == nd: v[v == dt.type(nd)] = np.nextafter(dt.type(nd), dt.type(np.inf))
    v[none] = 0 if nd is None else nd
    return v.astype(dt), none, near & ~none


def reduce_mode(a, count, nd):
    """the value met most often among the pixels that count, read row by row; of several, the one that reached the count first"""
    h, w = a.shape; H = (h + 1) // 2; Wd = (w + 1) // 2; out = np.empty((H, Wd), dtype=a.dtype); none = np.zeros((H, Wd), dtype=bool)
    win = lambda n, m: [(int(np.floor(i * n / m + 1e-8)), min(n, max(int(np.ceil((i + 1) * n / m - 1e-8)), int(np.floor(i * n / m + 1e-8)) + 1))) for i in range(m)]
    X = win(w, Wd); A = a.tolist(); C = count.tolist()
    for q, (y0, y1) in enumerate(win(h, H)):
        for p, (x0, x1) in enumerate(X):
            seen = {}; best = None
            for y in range(y0, y1):
                for x in range(x0, x1):
                    if C[y][x]:
                        v = A[y][x]; seen[v] = seen.get(v, 0) + 1
                        if best is None or seen[v] > seen[best]: best = v
            if best is None: none[q, p] = True; out[q, p] = 0 if nd is None else nd
            else: out[q, p] = best
    return out, none


def fits(nd, dt):
    if nd is None: return None
    if dt.kind == 'f':
        with np.errstate(over='ignore'): return nd if nd != nd or np.isfinite(np.float64(nd).astype(dt)) else None
    return int(nd) if nd == nd and nd == int(nd) and np.iinfo(dt).min <= nd <= np.iinfo(dt).max else None


def rule(name, o, c, g, ref2, method, tag):
    """the overviews, masks and statistics of the copy c of the file o against the rule: a pixel counts when the mask, or else the
    alpha band, says it is valid and it is not NoData in its band; alpha band and mask are reduced on their own. g: gdaladdo"""
    A = bands(o); nb, H, W = A.shape; dt = A.dtype
    al = [b for b in range(nb) if o.GetRasterBand(b + 1).GetColorInterpretation() == gdal.GCI_AlphaBand]
    nd = fits(tag, dt); has = (o.GetRasterBand(1).GetMaskFlags() & 2) != 0 and not al or has_mask(o)
    solid = lambda a: a >= 0.5 if dt.kind == 'f' else a > 0
    isnd = lambda a: np.zeros(a.shape, dtype=bool) if nd is None else a != a if nd != nd else a == dt.type(nd)
    V = file_mask(o) if has else solid(A[al[-1]])
    # ---- statistics
    bad = []; line = []
    for b in range(nb):
        a = A[b].astype('float64'); u = np.ones(a.shape, dtype=bool) if b in al else V & ~isnd(A[b]) & ~np.isnan(a)
        md = c.GetRasterBand(b + 1).GetMetadata(); x = a[u]
        if x.size == 0: ok = md.get('STATISTICS_VALID_PERCENT') == '0' and 'STATISTICS_MEAN' not in md
        else:
            near = lambda k, v: abs(float(md['STATISTICS_' + k]) - v) <= 1e-9 * max(1.0, abs(v))
            ok = near('MINIMUM', x.min()) and near('MAXIMUM', x.max()) and near('MEAN', x.mean()) and near('STDDEV', x.std()) and abs(float(md['STATISTICS_VALID_PERCENT']) - 100 * x.size / a.size) <= 0.0101
        if not ok: bad.append(b + 1)
        if len(line) < 3: line.append('band %d mean %s, valid %s %%' % (b + 1, md.get('STATISTICS_MEAN'), md.get('STATISTICS_VALID_PERCENT')))
    check(not bad, 'the rule: statistics over the pixels that count (every pixel of an alpha band): ' + '; '.join(line) + (' | wrong in bands %s' % bad if bad else ''))
    s = gdal.Open(ref2, gdal.GA_Update); far = []
    for b in range(nb):
        try: far.append('%.6g / %.6g' % (float(c.GetRasterBand(b + 1).GetMetadataItem('STATISTICS_MEAN') or 'nan'), s.GetRasterBand(b + 1).ComputeStatistics(False)[2]))
        except Exception: far.append('no statistics from GDAL')
    s = None
    print('        measured: mean of each band, the copy / ComputeStatistics of GDAL: ' + ', '.join(far))
    # ---- every level from the one before
    n = c.GetRasterBand(1).GetOverviewCount()
    for k in range(n):
        P = bands(c, k); new = []; off = []; shown = True; loose = 0
        for b in range(nb):
            if b in al:
                if method == 'average': v, none, near = reduce_mean(A[b], solid(A[b]), None, dt)
                else: v, none = reduce_mode(A[b], np.ones(A[b].shape, dtype=bool), None); near = np.zeros(v.shape, dtype=bool)
            else:
                u = V & ~isnd(A[b])
                if method == 'average': v, none, near = reduce_mean(A[b], u, nd, dt)
                else: v, none = reduce_mode(A[b], u, nd); near = np.zeros(v.shape, dtype=bool)
                if nd is not None and not has:                # what GDAL itself says of these pixels, read back from the copy
                    shown = shown and not (c.GetRasterBand(b + 1).GetOverview(k).GetMaskBand().ReadAsArray()[none]).any()
            d = ~same(v, P[b])
            if dt.kind == 'f':
                with np.errstate(invalid='ignore'): d &= ~(np.abs(v.astype('float64') - P[b]) <= 1e-6 * np.maximum(1.0, np.abs(v.astype('float64'))))
            else: loose += int((d & near).sum()); d &= ~(near & (np.abs(v.astype('float64') - P[b]) <= 1))
            off.append(int(d.sum())); new.append(P[b])
        M = None
        if has:
            h, w = V.shape
            M = ((weights(h, (h + 1) // 2) > 0).astype('float64') @ V @ (weights(w, (w + 1) // 2) > 0).astype('float64').T) > 0 if method == 'average' else reduce_mode(V.astype('uint8'), np.ones(V.shape, dtype=bool), None)[0] > 0
            mc = file_mask(c, k)
            check(bool((M == mc).all()), 'the rule: the mask of overview %d (%d of %d pixels valid)' % (k + 1, int(mc.sum()), mc.size))
        check(not any(off), 'the rule: overview %d (%d x %d), %s, NoData %s: every pixel of every band as numpy makes it from the level before%s%s' % (k + 1, P.shape[2], P.shape[1], method, tag, '' if not loose else ' (%d on a half, one step apart)' % loose, '' if not any(off) else ' | differing per band %s' % off))
        if nd is not None and not has: check(shown, 'the rule: GDAL shows every pixel of overview %d that has nothing to count as NoData' % (k + 1))
        G = bands(g, k); df = ~same(P, G)
        with np.errstate(invalid='ignore', over='ignore'): big = [('%d (up to %.4g)' % (int(df[b].sum()), float(np.nanmax(np.abs(P[b].astype('float64') - G[b].astype('float64'))[df[b]]))) if df[b].any() else '0') for b in range(nb)]
        print('        measured: overview %d, pixels that differ from gdaladdo per band, of %d: %s' % (k + 1, P[0].size, ', '.join(big)) + ('' if not has else '; mask %d' % int((file_mask(g, k) != mc).sum())))
        A = np.stack(new); V = M if has else solid(A[al[-1]])


def has_mask(ds):
    """a mask of its own inside the file, also where GDAL reports NoData or an alpha band for the bands"""
    return ds.GetRasterBand(1).GetMaskFlags() == gdal.GMF_PER_DATASET


def file_mask(ds, k=None): return mask_of(ds, k) != 0


# ------------------------------------------------------------------ the checks
def bands(ds, k=None):
    bs = [ds.GetRasterBand(b + 1) for b in range(ds.RasterCount)]
    return np.stack([(b if k is None else b.GetOverview(k)).ReadAsArray() for b in bs])


def mask_of(ds, k=None):
    b = ds.GetRasterBand(1)
    return (b if k is None else b.GetOverview(k)).GetMaskBand().ReadAsArray()


def same(a, b):
    return (a == b) | ((a != a) & (b != b))


def addo(path, method):
    r = subprocess.run([GDALADDO, '--config', 'TIFF_USE_OVR', 'NO', '--config', 'GDAL_TIFF_INTERNAL_MASK', 'YES', '-r', method, path], capture_output=True, text=True)
    if r.returncode: raise RuntimeError('gdaladdo: ' + r.stderr.strip())


def tiff_kind(path):
    with open(path, 'rb') as f: h = f.read(16)
    return 'BigTIFF' if h[:4] == b'II\x2b\x00' else 'TIFF' if h[:4] == b'II\x2a\x00' else 'not a TIFF'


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


def pair(name, original, copy, kind, work, case=None):
    case = case or {}
    print('--- ' + name + ': ' + os.path.basename(original) + ' -> ' + os.path.basename(copy) + ' (' + kind + ')')
    warnings = []
    gdal.PushErrorHandler(lambda cls, num, msg: warnings.append(msg))
    try:
        o = gdal.Open(original); c = gdal.Open(copy)
        nb = o.RasterCount; ob = o.GetRasterBand(1); cb = c.GetRasterBand(1)
        method = case.get('method') or ('mode' if kind == 'map' or ob.GetColorTable() is not None else 'average')
        tk = tiff_kind(copy)
        if case.get('bigtiff') is not None: check(tk == ('BigTIFF' if case['bigtiff'] else 'TIFF'), 'the file is a %s (%.2f MB)' % (tk, os.path.getsize(copy) / 1e6))
        check(c.RasterXSize == o.RasterXSize and c.RasterYSize == o.RasterYSize and c.RasterCount == nb and cb.DataType == ob.DataType and c.GetGeoTransform() == o.GetGeoTransform(),
              'size, bands, data type and geotransform of the file: %d x %d, %d band(s), %s' % (c.RasterXSize, c.RasterYSize, nb, gdal.GetDataTypeName(cb.DataType)))
        st = c.GetMetadata('IMAGE_STRUCTURE')
        check(cb.GetBlockSize() == [256, 256] and st.get('COMPRESSION') == 'DEFLATE' and (nb == 1 or st.get('INTERLEAVE') == 'PIXEL'), 'tiles of 256 x 256, Deflate%s' % ('' if nb == 1 else ', pixel interleaved'))
        ci = lambda d: [gdal.GetColorInterpretationName(d.GetRasterBand(b + 1).GetColorInterpretation()) for b in range(nb)]
        fl = lambda d: [d.GetRasterBand(b + 1).GetMaskFlags() for b in range(nb)]
        check(ci(c) == ci(o), 'colour interpretation of the bands as in the file: %s' % ', '.join(ci(c)))
        check(fl(c) == fl(o), 'the mask flags GDAL reports for the bands are those of the file: %s (2 a mask of the file, 4 + 2 an alpha band, 8 NoData, 1 all valid)' % fl(c))
        ndo = [o.GetRasterBand(b + 1).GetNoDataValue() for b in range(nb)]; ndc = [c.GetRasterBand(b + 1).GetNoDataValue() for b in range(nb)]
        check(all((x is None and y is None) or (x is not None and y is not None and (x == y or (x != x and y != y))) for x, y in zip(ndo, ndc)), 'NoData as in the file: %s' % ndc[0])
        check([o.GetRasterBand(b + 1).GetDescription() for b in range(nb)] == [c.GetRasterBand(b + 1).GetDescription() for b in range(nb)], 'band names as in the file: %s' % ', '.join(c.GetRasterBand(b + 1).GetDescription() or '(none)' for b in range(nb)))
        A = bands(o); B = bands(c)
        check(bool(same(A, B).all()), 'every pixel of the full image equals the file (%d pixels)' % A.size)
        masked = (fl(o)[0] & 2) != 0 and (fl(o)[0] & 4) == 0
        if masked:
            mo = mask_of(o); mc = mask_of(c)
            check(bool(((mo != 0) == (mc != 0)).all()), 'the mask of the full image equals that of the file (%d of %d pixels valid)' % (int((mc != 0).sum()), mc.size))
        if case.get('content_sha256'): check(c.GetMetadataItem('PV_CONTENT_SHA256') == case['content_sha256'], 'pixel checksum of the page in the metadata: %s…' % str(c.GetMetadataItem('PV_CONTENT_SHA256'))[:16])
        check(c.GetMetadataItem('PV_OVERVIEWS') == method, 'the metadata name the resampling: %s' % c.GetMetadataItem('PV_OVERVIEWS'))

        # ---- the overviews against gdaladdo on a copy of the file
        ref = os.path.join(work, 'ref_' + os.path.basename(original))
        shutil.copyfile(original, ref)
        addo(ref, method)
        g = gdal.Open(ref)
        gn = g.GetRasterBand(1).GetOverviewCount(); cn = cb.GetOverviewCount()
        gs = [(g.GetRasterBand(1).GetOverview(k).XSize, g.GetRasterBand(1).GetOverview(k).YSize) for k in range(gn)]
        cs = [(cb.GetOverview(k).XSize, cb.GetOverview(k).YSize) for k in range(cn)]
        check(cn == gn and cs == gs and cn > 0, 'overview levels as gdaladdo makes them by default: %s' % ', '.join('%d x %d' % s for s in cs))
        isf = A.dtype.kind == 'f'
        ref2 = os.path.join(work, 'stat_' + os.path.basename(original))
        shutil.copyfile(original, ref2)
        if case.get('rule'):
            rule(name, o, c, g, ref2, method, case.get('nodata') if case.get('nodata') is not None else ndo[0])
        for k in range(min(cn, gn) if not case.get('rule') else 0):
            P = bands(c, k); G = bands(g, k)
            diff = ~same(P, G)
            if isf and method == 'average':
                with np.errstate(invalid='ignore', over='ignore'):
                    far = diff & ~(np.abs(P.astype('float64') - G.astype('float64')) <= 1e-6 * np.maximum(1.0, np.abs(G.astype('float64'))))
                check(not far.any(), 'overview %d (%d x %d), average: within 1e-6 of gdaladdo in every pixel of every band; %d of %d identical bit for bit' % (k + 1, P.shape[2], P.shape[1], int(P.size - diff.sum()), P.size))
            else:
                per = [int(diff[b].sum()) for b in range(nb)]
                check(not diff.any(), 'overview %d (%d x %d), %s: every band identical to gdaladdo (%d pixels; differing per band: %s)' % (k + 1, P.shape[2], P.shape[1], method, P.size, per))
            if masked:
                mg = mask_of(g, k); mc = mask_of(c, k)
                d = (mg != 0) != (mc != 0)
                check(not d.any(), 'overview %d: its mask identical to the one gdaladdo writes (%d of %d pixels valid; %d differ)' % (k + 1, int((mc != 0).sum()), mc.size, int(d.sum())))
        g = None

        # ---- statistics: stored in the copy, and those GDAL computes for the file
        s = gdal.Open(ref2, gdal.GA_Update)
        allok = True; line = []
        for b in range(nb if not case.get('rule') else 0):
            band = c.GetRasterBand(b + 1); md = band.GetMetadata()
            try: gstat = s.GetRasterBand(b + 1).ComputeStatistics(False)
            except Exception: gstat = None
            gmd = s.GetRasterBand(b + 1).GetMetadata()
            if gstat is None:
                ok = md.get('STATISTICS_VALID_PERCENT') == '0' and 'STATISTICS_MINIMUM' not in md
                allok = allok and ok; line.append('band %d no valid pixel' % (b + 1)); continue
            try: stored = band.GetStatistics(False, False)      # nothing is computed
            except Exception: stored = None
            ok = stored is not None and all(q in md for q in ('STATISTICS_MINIMUM', 'STATISTICS_MAXIMUM', 'STATISTICS_MEAN', 'STATISTICS_STDDEV', 'STATISTICS_VALID_PERCENT'))
            if ok:
                tol = lambda x, y: abs(x - y) <= 1e-9 * max(1.0, abs(y))
                ok = stored[0] == float(gmd['STATISTICS_MINIMUM']) and stored[1] == float(gmd['STATISTICS_MAXIMUM']) and tol(stored[2], gstat[2]) and tol(stored[3], gstat[3])
                ok = ok and abs(float(md['STATISTICS_VALID_PERCENT']) - float(gmd['STATISTICS_VALID_PERCENT'])) <= 0.0101
                line.append('band %d mean %s (GDAL %s) valid %s %% (GDAL %s)' % (b + 1, md['STATISTICS_MEAN'], gmd['STATISTICS_MEAN'], md['STATISTICS_VALID_PERCENT'], gmd['STATISTICS_VALID_PERCENT']))
            allok = allok and ok
        s = None
        if not case.get('rule'): check(allok, 'statistics stored in the copy equal ComputeStatistics(False) of the file, over the pixels GDAL counts: ' + '; '.join(line[:4]) + (' …' if len(line) > 4 else ''))
        for f in (ref2, ref2 + '.aux.xml', ref):
            if os.path.exists(f): os.remove(f)

        # ---- the same pixels as another copy of the same file (the one the page made in memory)
        if case.get('same_as') and os.path.exists(case['same_as']):
            m = gdal.Open(case['same_as']); ok = True
            ok = ok and bool(same(bands(m), B).all())
            for k in range(cn): ok = ok and bool(same(bands(m, k), bands(c, k)).all())
            if masked:
                ok = ok and bool((mask_of(m) == mask_of(c)).all())
                for k in range(cn): ok = ok and bool((mask_of(m, k) == mask_of(c, k)).all())
            check(ok and m.GetRasterBand(1).GetOverviewCount() == cn and m.GetMetadata() == c.GetMetadata() and all(m.GetRasterBand(b + 1).GetMetadata() == c.GetRasterBand(b + 1).GetMetadata() for b in range(nb)),
                  'the same pixels, masks, overviews and metadata as %s (%s), the copy the page made in memory' % (os.path.basename(case['same_as']), tiff_kind(case['same_as'])))
            m = None
        cog = cog_errors(copy)
        if cog is not None and case.get('cog') is not None:
            check((len(cog[0]) == 0) == bool(case['cog']), 'validate_cloud_optimized_geotiff: %s' % ('a valid COG' if not cog[0] else 'not in the order of a COG, as expected for a file written piece by piece: ' + cog[0][0][:110]))
        o = None; c = None
    finally:
        gdal.PopErrorHandler()
    check(not warnings, 'GDAL raised no warning' + ('' if not warnings else ': ' + '; '.join(sorted(set(warnings)))[:300]))


def plain(case):
    """a copy of an image held in memory ("Save a copy as GeoTIFF") written to a file: the same as the copy made in memory"""
    print('--- ' + case['name'] + ': ' + os.path.basename(case['copy']))
    warnings = []
    gdal.PushErrorHandler(lambda cls, num, msg: warnings.append(msg))
    try:
        c = gdal.Open(case['copy']); m = gdal.Open(case['same_as']); nb = c.RasterCount
        tk = tiff_kind(case['copy'])
        check(tk == ('BigTIFF' if case.get('bigtiff') else 'TIFF'), 'the file is a %s (%.2f MB)' % (tk, os.path.getsize(case['copy']) / 1e6))
        check(c.RasterXSize == m.RasterXSize and c.RasterYSize == m.RasterYSize and nb == m.RasterCount and c.GetGeoTransform() == m.GetGeoTransform() and c.GetSpatialRef().IsSame(m.GetSpatialRef()) and c.GetRasterBand(1).GetBlockSize() == [256, 256],
              'size, bands, georeference and tiles of the copy made in memory: %d x %d, %d bands' % (c.RasterXSize, c.RasterYSize, nb))
        check(bool(same(bands(c), bands(m)).all()), 'every pixel equals the copy made in memory')
        check(c.GetMetadata() == m.GetMetadata() and all(c.GetRasterBand(b + 1).GetMetadata() == m.GetRasterBand(b + 1).GetMetadata() and c.GetRasterBand(b + 1).GetDescription() == m.GetRasterBand(b + 1).GetDescription() for b in range(nb)),
              'the same metadata and band names: %s' % ', '.join(c.GetRasterBand(b + 1).GetDescription() for b in range(nb)))
    finally:
        gdal.PopErrorHandler()
    check(not warnings, 'GDAL raised no warning' + ('' if not warnings else ': ' + '; '.join(sorted(set(warnings)))[:300]))


def main(argv):
    if len(argv) > 1 and argv[1] == '--make':
        make(argv[2]); return 0
    if len(argv) > 1 and argv[1] == '--pair':
        work = os.path.join(os.path.dirname(os.path.abspath(argv[3])), '_gdal_work'); os.makedirs(work, exist_ok=True)
        pair('pair', argv[2], argv[3], argv[4] if len(argv) > 4 else 'image', work)
    else:
        mf = argv[1] if len(argv) > 1 else os.path.join(HERE, '_shots', 'bigfiles', 'manifest.json')
        if not os.path.exists(mf): print('No manifest at ' + mf + ': run tests/e2e_bigfiles.js first.'); return 2
        m = json.load(open(mf, encoding='utf8'))
        work = os.path.join(os.path.dirname(os.path.abspath(mf)), '_gdal_work'); os.makedirs(work, exist_ok=True)
        print('GDAL ' + gdal.__version__ + ', ' + str(len(m['cases'])) + ' copies from ' + mf)
        for case in m['cases']:
            if not os.path.exists(case['copy']): check(False, case['name'] + ': the copy is missing (' + case['copy'] + ')'); continue
            pair(case['name'], case['original'], case['copy'], case.get('kind', 'image'), work, case)
        for case in m.get('plain', []): plain(case)
    print(('ALL CHECKS PASSED' if fails == 0 else str(fails) + ' CHECK(S) FAILED') + ': ' + str(oks) + ' ok, ' + str(fails) + ' failed')
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
