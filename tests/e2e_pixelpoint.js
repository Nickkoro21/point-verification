// Point Verification: GeoTIFF files marked PixelIsPoint (Landsat Collection 2, Copernicus DEM) placed as GDAL places them. AGPL-3.0-or-later
// Usage: node tests/e2e_pixelpoint.js      (no network; needs puppeteer-core, Edge or Chrome, git, and the Python of ArcGIS Pro for GDAL)
// A mocked Landsat band whose tie point is the centre of its first pixel (GTRasterTypeGeoKey 2), and the same pixels in a
// file marked PixelIsArea at the corner GDAL gives. Checked on index.html: js/raster.js (open), js/vraster.js (Find
// imagery: the grid and the pixels; a source block of 0.3.0, without pixel_is_point, gives its own pixels again, compared
// with the vraster.js of 0.3.0 taken from git), js/composite.js (bands added to an own image) and js/tiffwrite.js (the
// copy). Then tests/pixelpoint_gdal_check.py reads the provider file, the copy and the composite with GDAL.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DIR = ROOT + '/tests/_shots/pixelpoint';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const OLD = 'f812e70';                                   // 0.3.0, the public version before the fix
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
fs.mkdirSync(DIR, { recursive: true });

/* ---------------- a tiny GeoTIFF writer (uncompressed, strips of 16 rows, one band) ---------------- */
function tiff({ w, h, data, x0, y0, px, epsg, point, esri }) {
  const bps = data.BYTES_PER_ELEMENT, fmt = data instanceof Float32Array ? 3 : 1;
  const rps = 16, ns = Math.ceil(h / rps), tags = [];
  const short = (v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeUInt16LE(x, 2 * i)); return b; };
  const long = (v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x, 4 * i)); return b; };
  const dbl = (v) => { const b = Buffer.alloc(8 * v.length); v.forEach((x, i) => b.writeDoubleLE(x, 8 * i)); return b; };
  const pix = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  /* GTRasterTypeGeoKey: 1 area, 2 point. esri: a geographic file as ArcGIS writes it, GeographicTypeGeoKey and an ESRI PE string in GTCitationGeoKey */
  const cit = esri ? Buffer.from(esri + '|\0', 'ascii') : null;
  const geo = esri ? [1, 1, 0, 4, 1024, 0, 1, 2, 1025, 0, 1, 1, 1026, 34737, cit.length - 1, 0, 2048, 0, 1, epsg] : [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, point ? 2 : 1, 3072, 0, 1, epsg];
  if (cit) tags.push([34737, 2, cit.length, cit]);
  tags.push([256, 3, 1, short([w])], [257, 3, 1, short([h])], [258, 3, 1, short([bps * 8])], [259, 3, 1, short([1])], [262, 3, 1, short([1])],
    [273, 4, ns, null], [277, 3, 1, short([1])], [278, 3, 1, short([rps])], [279, 4, ns, long(Array.from({ length: ns }, (_, i) => Math.min(rps, h - i * rps) * w * bps))],
    [284, 3, 1, short([1])], [339, 3, 1, short([fmt])], [33550, 12, 3, dbl([px, px, 0])], [33922, 12, 6, dbl([0, 0, 0, x0, y0, 0])], [34735, 3, geo.length, short(geo)]);
  tags.sort((a, b) => a[0] - b[0]);
  const ifdSize = 2 + tags.length * 12 + 4;
  let extra = 8 + ifdSize;
  const extras = [];
  const dataStart = (() => { let e = extra; for (const t of tags) { const len = t[0] === 273 ? 4 * ns : t[3].length; if (len > 4) e += len + (len % 2); } return e; })();
  const offs = Array.from({ length: ns }, (_, i) => dataStart + i * rps * w * bps);
  const ifd = Buffer.alloc(ifdSize);
  ifd.writeUInt16LE(tags.length, 0);
  tags.forEach((t, i) => {
    const val = t[0] === 273 ? long(offs) : t[3], o = 2 + i * 12;
    ifd.writeUInt16LE(t[0], o); ifd.writeUInt16LE(t[1], o + 2); ifd.writeUInt32LE(t[2], o + 4);
    if (val.length <= 4) val.copy(ifd, o + 8);
    else { ifd.writeUInt32LE(extra, o + 8); extras.push(val); if (val.length % 2) extras.push(Buffer.alloc(1)); extra += val.length + (val.length % 2); }
  });
  ifd.writeUInt32LE(0, ifdSize - 4);
  return Buffer.concat([Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]), ifd].concat(extras, [pix]));
}

/* ---------------- the files ----------------
   Landsat-like band, 30 m, 60 x 60: tie point (352200, 4423800) = centre of the first pixel, so GDAL puts its corner at
   (352185, 4423815), as the real LC08_L2SP_181033_20251010_02_T1. Value 1000 + 7c + 13r (each pixel its own value). */
const LS = { w: 60, h: 60, px: 30, tie: [352200, 4423800], corner: [352185, 4423815] };
const fLS = (c, r) => 1000 + 7 * c + 13 * r;
const lsData = new Uint16Array(LS.w * LS.h).map((_, k) => fLS(k % LS.w, Math.floor(k / LS.w)));
const POINT = DIR + '/ls_point.tif', AREA = DIR + '/ls_area.tif', BASE = DIR + '/base_1m.tif';
fs.writeFileSync(POINT, tiff({ w: LS.w, h: LS.h, data: lsData, x0: LS.tie[0], y0: LS.tie[1], px: 30, epsg: 32635, point: true }));
fs.writeFileSync(AREA, tiff({ w: LS.w, h: LS.h, data: lsData, x0: LS.corner[0], y0: LS.corner[1], px: 30, epsg: 32635, point: false }));
/* an own image, 1 m, 200 x 200, its corner off the 30 m grid */
const B = { w: 200, h: 200, x0: 352185 + 400.3, y0: 4423815 - 400.7 };
fs.writeFileSync(BASE, tiff({ w: B.w, h: B.h, data: new Float32Array(B.w * B.h).fill(0.25), x0: B.x0, y0: B.y0, px: 1, epsg: 32635, point: false }));
/* a geographic file as the GDAL of ArcGIS Pro writes it: EPSG:4326 in GeographicTypeGeoKey and an ESRI PE string as citation */
const GEO = DIR + '/wgs84_esri.tif';
fs.writeFileSync(GEO, tiff({ w: 20, h: 20, data: new Uint8Array(400).fill(7), x0: 26.3, y0: 39.1, px: 0.0001, epsg: 4326,
  esri: 'ESRI PE String = GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]' }));

const MOCK = 'https://pv-mock.example.net/landsat/';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
async function handle(req) {
  const url = req.url();
  if (/^(file|data|blob):/.test(url)) return req.continue();
  if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  if (url.split('?')[0] === MOCK + 'LC09_SR_B4.TIF') {
    const f = fs.readFileSync(POINT), rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || '');
    if (!rg) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes' }, CORS), body: f });
    const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : f.length - 1, f.length - 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }, CORS), body: f.subarray(a, b + 1) });
  }
  return req.abort('blockedbyclient');
}

(async () => {
  const oldVraster = execFileSync('git', ['-C', ROOT, 'show', OLD + ':js/vraster.js'], { encoding: 'utf8' });
  /* no --allow-file-access-from-files (see tests/e2e_stac.js) */
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: [], defaultViewport: { width: 1280, height: 900 } });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const p = await browser.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.setRequestInterception(true); p.on('request', (r) => handle(r).catch((e) => console.log('mock error', e.message)));
  await p.goto('file:///' + ROOT + '/index.html');
  const b64 = (f) => fs.readFileSync(f).toString('base64');
  const out = await p.evaluate(async (files, LS, B, MOCK, oldCode) => {
    const file = (name, s) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i); return new File([u], name); };
    const enc = (a) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
    const fLS = (c, r) => 1000 + 7 * c + 13 * r;
    const o = {};
    /* 1. js/raster.js */
    const Rp = await PV.raster.open(file('ls_point.tif', files.point)), Ra = await PV.raster.open(file('ls_area.tif', files.area));
    o.open = { pOrigin: Rp.origin.slice(0, 2), aOrigin: Ra.origin.slice(0, 2), pPoint: Rp.pixelIsPoint, aPoint: Ra.pixelIsPoint, pFp: Rp.fingerprint, aFp: Ra.fingerprint, pBbox: Rp.bbox, aBbox: Ra.bbox };
    const xy = [352185 + 30 * 17 + 3, 4423815 - 30 * 23 - 29];                       // inside pixel (17, 23) of the provider grid
    const pp = PV.raster.toPixel(Rp, xy[0], xy[1]), pa = PV.raster.toPixel(Ra, xy[0], xy[1]);
    o.open.vp = (await PV.raster.readPixel(Rp, pp[0], pp[1]))[0]; o.open.va = (await PV.raster.readPixel(Ra, pa[0], pa[1]))[0]; o.open.exp = fLS(17, 23);
    const Rg = await PV.raster.open(file('wgs84_esri.tif', files.geo));
    o.geo = { code: Rg.crs && Rg.crs.code, name: Rg.crs && Rg.crs.name, source: Rg.crs && Rg.crs.source };
    /* 2. js/vraster.js: a Landsat-like source without signing, answered by the test */
    const src = Object.assign({}, PV.stac.source('landsat'), { signing: null });
    const f = { id: 'LC09_MOCK_POINT', type: 'Feature', properties: { datetime: '2025-10-02T08:52:38Z', 'proj:epsg': 32635, platform: 'landsat-9' },
      assets: { red: { href: MOCK + 'LC09_SR_B4.TIF', type: 'image/tiff', 'raster:bands': [{ data_type: 'uint16', spatial_resolution: 30, scale: 2.75e-5, offset: -0.2 }] } } };
    const it = { f, datetime: '2025-10-02T08:52:38Z', platform: 'Landsat 9', cloud: 1 };
    const sel = [{ name: 'Red', asset: 'red', rec: true, tc: true }];
    const tr = PV.crs.transformer(PV.crs.fromEpsg(32635), PV.crs.fromEpsg(4326));
    const a0 = tr(352185 + 300, 4423815 - 1500), a1 = tr(352185 + 1500, 4423815 - 300), area = [a0[0], a0[1], a1[0], a1[1]];
    const blk = await PV.vraster.plan(src, it, sel, area);
    const R = await PV.vraster.build(blk);
    const d = await R.img.readRasters({ samples: [0] });
    const c0 = (R.origin[0] - 352185) / 30, r0 = (4423815 - R.origin[1]) / 30;
    let bad = 0; for (let j = 0; j < R.H; j++) for (let i = 0; i < R.W; i++) if (d[0][j * R.W + i] !== fLS(c0 + i, r0 + j)) bad++;
    o.vr = { flag: blk.pixel_is_point, origin: R.origin, W: R.W, H: R.H, c0, r0, bad, sha: R.contentSha };
    /* 3. a source block of 0.3.0 (no pixel_is_point): the same pixels as the vraster.js of 0.3.0 gives */
    const keep = PV.vraster;
    (0, eval)(oldCode);
    const old = PV.vraster; PV.vraster = keep;
    const oblk = await old.plan(src, it, sel, area), oR = await old.build(oblk), nR = await PV.vraster.build(JSON.parse(JSON.stringify(oblk)));
    o.compat = { oldFlag: oblk.pixel_is_point || null, oldOrigin: oblk.grid.origin, oldSha: oR.contentSha, newSha: nR.contentSha, newFp: nR.fingerprint, oldFp: oR.fingerprint };
    /* 4. js/composite.js: the band added to an own image */
    const base = await PV.raster.open(file('base_1m.tif', files.base));
    const crs = PV.crs.fromEpsg(32635);
    const sat = await PV.composite.plan(src, it, sel, area, base, crs);
    const Rc = await PV.composite.build(base, crs, sat, 'nearest');
    const dc = await Rc.img.readRasters({ samples: [1] });
    let cbad = 0, cn = 0;
    for (let j = 0; j < B.h; j += 3) for (let i = 0; i < B.w; i += 3) {
      const x = B.x0 + i + 0.5, y = B.y0 - j - 0.5, c = Math.floor((x - 352185) / 30), r = Math.floor((4423815 - y) / 30);
      cn++; if (dc[0][j * B.w + i] !== fLS(c, r)) cbad++;
    }
    o.cmp = { fileOrigin: sat.bands[0].file_origin, bad: cbad, n: cn, data: enc(dc[0]) };
    /* 5. js/tiffwrite.js: the copy of the image of step 2 */
    const w = await PV.tiffwrite.write(R);
    const buf = new Uint8Array(await w.blob.arrayBuffer());
    o.copy = { name: w.name, checked: w.checked, data: enc(buf) };
    return o;
  }, { point: b64(POINT), area: b64(AREA), base: b64(BASE), geo: b64(GEO) }, LS, B, MOCK, oldVraster);

  const O = out.open;
  check(O.pPoint && !O.aPoint && O.pOrigin[0] === 352185 && O.pOrigin[1] === 4423815 && JSON.stringify(O.pOrigin) === JSON.stringify(O.aOrigin) && JSON.stringify(O.pBbox) === JSON.stringify(O.aBbox),
    'raster.js: the PixelIsPoint file has its corner where GDAL puts it (352185, 4423815), as the same pixels marked PixelIsArea: ' + JSON.stringify(O.pOrigin));
  check(O.vp === O.exp && O.va === O.exp, 'raster.js: a map position reads the same pixel in both files (' + O.vp + ', ' + O.va + ', expected ' + O.exp + ')');
  check(String(out.geo.code) === '4326' && out.geo.source === 'from the file', 'raster.js: EPSG:4326 with an ESRI PE string (as ArcGIS writes it) takes the EPSG code: ' + JSON.stringify(out.geo));
  check(/\|352200\.0000\|4423800\.0000\|/.test(O.pFp) && /\|352185\.0000\|4423815\.0000\|/.test(O.aFp), 'raster.js: the fingerprint keeps the tie point as stored, so projects made before 0.4.0 still match: ' + O.pFp);
  const V = out.vr;
  check(V.flag === 'as-gdal' && Number.isInteger(V.c0) && Number.isInteger(V.r0) && V.bad === 0, 'vraster.js: a new block snaps to the grid GDAL gives (origin ' + V.origin.join(', ') + ', ' + V.W + ' x ' + V.H + ') and every pixel is the provider pixel there (' + V.bad + ' differ)');
  const C = out.compat;
  check(!C.oldFlag && (C.oldOrigin[0] - 352200) % 30 === 0 && (4423800 - C.oldOrigin[1]) % 30 === 0 && C.oldSha === C.newSha && C.oldFp === C.newFp,
    'vraster.js: a block of 0.3.0 (tie point grid ' + C.oldOrigin.join(', ') + ') gives the same pixel checksum and fingerprint as the vraster.js of 0.3.0, so its projects still load');
  check(out.cmp.fileOrigin[0] === 352185 && out.cmp.fileOrigin[1] === 4423815 && out.cmp.bad === 0, 'composite.js: the satellite file placed as GDAL places it, and the band added to the own image takes the provider pixel under each centre (' + out.cmp.n + ' pixels, ' + out.cmp.bad + ' differ)');
  check(out.copy.checked && /^landsat-c2-l2_2025-10-02_epsg32635_\d+_\d+_30m_\d+x\d+\.tif$/.test(out.copy.name),'tiffwrite.js: the copy is written and checked: ' + out.copy.name);
  const COPY = DIR + '/copy.tif';
  fs.writeFileSync(COPY, Buffer.from(out.copy.data, 'base64'));
  fs.writeFileSync(DIR + '/composite_band.f32', Buffer.from(out.cmp.data, 'base64'));
  fs.writeFileSync(DIR + '/manifest.json', JSON.stringify({ provider: POINT, area: AREA, copy: COPY, composite: { data: DIR + '/composite_band.f32', x0: B.x0, y0: B.y0, w: B.w, h: B.h, px: 1, epsg: 32635 } }, null, 2));
  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();

  /* GDAL: the provider file, the copy and the composite band */
  if (fs.existsSync(PY)) {
    try { execFileSync(PY, ['-I', ROOT + '/tests/pixelpoint_gdal_check.py', DIR + '/manifest.json'], { stdio: 'inherit' }); check(true, 'GDAL: tests/pixelpoint_gdal_check.py passed'); }
    catch (e) { check(false, 'GDAL: tests/pixelpoint_gdal_check.py failed'); }
  } else console.log('   (no Python with GDAL at ' + PY + ': set PV_PYTHON to run tests/pixelpoint_gdal_check.py)');
  console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
