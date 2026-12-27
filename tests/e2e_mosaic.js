// Point Verification: images made of several tiles in "find free satellite imagery" (js/stac.js, js/vraster.js, js/stacpanel.js). AGPL-3.0-or-later
// Usage: node tests/e2e_mosaic.js [mock|live|all]      (default mock; needs puppeteer-core and Edge or Chrome)
//   mock  no network: the catalogues and the files are answered by the test, with small GeoTIFFs written here. Every
//         pixel of a tile says which tile it is and where it lies, so every pixel of an image the page builds is compared
//         with the rule (the pixel checksum of the array the test works out itself): tiles of the same day, a part from
//         the nearest date, a tile in the next UTM zone (exact transform with proj4), holes of one band and of all bands,
//         the water mask that follows the tiles, Landsat with signed addresses. Then the list of the panel, the sizes and
//         the choices that fit a whole island, the project file and the interpreter, Share, the record, the date at a
//         point on the labelling screen, the panel after a reload and on a new visit, the map that goes to the points, a
//         tile that fails (the tiles read before it are kept), and an image of one scene read in strips.
//   live  the real Earth Search, sparingly: a box of about 17 x 4 km in the west of Lesvos, which neither of the
//         Sentinel-2 tiles 35SMD and 35SLD covers alone, three bands.
// PV_PARTS=1,4 runs only these parts of the mock.
// The browser is launched without --allow-file-access-from-files (see tests/e2e_stac.js).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MODE = (process.argv[2] || 'mock').toLowerCase();
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/mosaic';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PARTS = process.env.PV_PARTS ? process.env.PV_PARTS.split(',').map(Number) : null, part = (n) => !PARTS || PARTS.includes(n);
const proj4 = require(ROOT + '/vendor/proj4-2.23.0.min.js');
const CLS = DEMO + '/classes_demo.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const asSent = (pr) => Object.assign({}, pr, { made_by: Object.assign({}, pr.made_by, { browser: 'f0f0f0f0f0f0f0f0' }) });
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
fs.mkdirSync(DIR, { recursive: true });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bytesOf = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const contentSha = (arrays) => sha(Buffer.from('pv-content-1|' + arrays.map((a) => sha(bytesOf(a))).join(',')));
const waterSha = (m, w, h) => sha(Buffer.from('pv-water-1|' + w + 'x' + h + '|' + sha(bytesOf(m))));
const UTM = (z) => '+proj=utm +zone=' + z + ' +datum=WGS84 +units=m +no_defs', LL = '+proj=longlat +datum=WGS84 +no_defs';
const toLL = (x, y, z) => proj4(UTM(z || 35), LL, [x, y]);

/* ---------------- a tiny GeoTIFF writer (uncompressed, strips of 16 rows, one band; as in tests/e2e_stac.js) ---------------- */
function tiff({ w, h, data, x0, y0, px, epsg, nodata }) {
  const bps = data.BYTES_PER_ELEMENT, rps = 16, ns = Math.ceil(h / rps), tags = [];
  const short = (v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeUInt16LE(x, 2 * i)); return b; };
  const long = (v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x, 4 * i)); return b; };
  const dbl = (v) => { const b = Buffer.alloc(8 * v.length); v.forEach((x, i) => b.writeDoubleLE(x, 8 * i)); return b; };
  const geo = [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg];
  tags.push([256, 3, 1, short([w])], [257, 3, 1, short([h])], [258, 3, 1, short([bps * 8])], [259, 3, 1, short([1])], [262, 3, 1, short([1])],
    [273, 4, ns, null], [277, 3, 1, short([1])], [278, 3, 1, short([rps])], [279, 4, ns, long(Array.from({ length: ns }, (_, i) => Math.min(rps, h - i * rps) * w * bps))],
    [284, 3, 1, short([1])], [339, 3, 1, short([1])], [33550, 12, 3, dbl([px, px, 0])], [33922, 12, 6, dbl([0, 0, 0, x0, y0, 0])], [34735, 3, geo.length, short(geo)]);
  if (nodata != null) { const s = Buffer.from(String(nodata) + '\0', 'ascii'); tags.push([42113, 2, s.length, s]); }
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
  return Buffer.concat([Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]), ifd].concat(extras, [bytesOf(data)]));
}

/* ---------------- the synthetic scenes ----------------
   The lattice of Sentinel-2 in UTM 35N (origin 399960, 4400040). gc, gr: column and row of a 10 m pixel on it.
   A pixel of a 10 m band holds base + (gc + 2 gr) mod 4000 + tag of the tile; a 20 m band base + (2 gc20 + 3 gr20) mod 4000
   + tag. So a value names its tile and its place. The area of the tests: x 456500 to 463000, y 4332000 to 4336500. */
const OX = 399960, OY = 4400040;
const BANDS = [['blue', 10, 1000], ['green', 10, 1100], ['red', 10, 1200], ['rededge1', 20, 2000], ['rededge2', 20, 2100], ['rededge3', 20, 2200], ['nir', 10, 1300], ['nir08', 20, 2300], ['swir16', 20, 2400], ['swir22', 20, 2500]];   // in the order of the panel
const AREA_UTM = [456500, 4332000, 463000, 4336500];
/* tiles: gc0, gr0 of the corner of the file, w, h in 10 m pixels, tag, and nd(gc, gr, band) = true where the file has NoData */
const edgeE = (gr) => 5830 + Math.floor((gr - 6000) / 8);                  // the edge of the strip of the satellite in tile E: a slanted line
const TILES = {
  /* E, 10 Oct: the east tile. NoData west of the edge of the strip; Blue alone has a hole inside the part W covers too;
     Red alone has another; one hole of all bands east of W */
  E: { gc0: 5800, gr0: 6000, w: 900, h: 1000, tag: 0, zone: 35, nd: (gc, gr, b) => gc < edgeE(gr) || (b === 'blue' && gc >= 5886 && gc < 5896 && gr >= 6400 && gr < 6420) || (b === 'red' && gc >= 5890 && gc < 5898 && gr >= 6440 && gr < 6460) || (gc >= 6000 && gc < 6040 && gr >= 6500 && gr < 6530) },
  /* W, 10 Oct: the west tile, 1 km over E */
  W: { gc0: 5100, gr0: 6000, w: 800, h: 1000, tag: 10000, zone: 35, nd: () => false },
  /* F, 8 Oct: a tile of another day, with a hole of all bands inside the part W covers */
  F: { gc0: 5800, gr0: 6000, w: 900, h: 1000, tag: 20000, zone: 35, nd: (gc, gr) => gc >= 5820 && gc < 5840 && gr >= 6600 && gr < 6620 },
  /* C, 5 Oct: one tile that covers all of the area */
  C: { gc0: 5600, gr0: 6000, w: 1000, h: 1000, tag: 40000, zone: 35, nd: () => false }
};
/* Z, 10 Oct: the west part of the area as a tile of UTM 34N (its own lattice, c and r from its corner) */
const zc = [[456000, 4331500], [459500, 4331500], [459500, 4337000], [456000, 4337000]].map((p) => proj4(UTM(35), UTM(34), p));
const ZX0 = Math.floor(Math.min.apply(null, zc.map((p) => p[0])) / 60) * 60 - 120, ZY0 = Math.ceil(Math.max.apply(null, zc.map((p) => p[1])) / 60) * 60 + 120;
const ZW = Math.ceil((Math.max.apply(null, zc.map((p) => p[0])) - ZX0) / 20) * 2 + 12, ZH = Math.ceil((ZY0 - Math.min.apply(null, zc.map((p) => p[1]))) / 20) * 2 + 12;
const ZTAG = 30000;
const v10 = (base, c, r, tag) => base + ((c + 2 * r) % 4000) + tag, v20 = (base, c, r, tag) => base + ((2 * c + 3 * r) % 4000) + tag;
/* the value of a band of a tile at a 10 m pixel of the lattice (0: NoData, or outside the file) */
function tileValue(k, band, gc, gr) {
  const [name, px, base] = band;
  if (k === 'Z') return 0;                                                   // read by its own lattice (zValue)
  const T = TILES[k];
  if (gc < T.gc0 || gr < T.gr0 || gc >= T.gc0 + T.w || gr >= T.gr0 + T.h) return 0;
  if (px === 10) return T.nd(gc, gr, name) ? 0 : v10(base, gc, gr, T.tag);
  const c2 = Math.floor(gc / 2), r2 = Math.floor(gr / 2);
  return T.nd(2 * c2, 2 * r2, name) ? 0 : v20(base, c2, r2, T.tag);
}
const zValue = (band, x34, y34) => {
  const [, px, base] = band, c = Math.floor((x34 - ZX0) / px), r = Math.floor((ZY0 - y34) / px), w = ZW * 10 / px, h = ZH * 10 / px;
  return c < 0 || r < 0 || c >= w || r >= h ? 0 : px === 10 ? v10(base, c, r, ZTAG) : v20(base, c, r, ZTAG);
};
/* the scene classification of a tile (20 m): class 6 (water) on a pattern of its own, so the mask names the tile too */
const SCL_MOD = { E: 5, W: 7, F: 3, C: 4, Z: 6 };
const sclValue = (k, c2, r2) => ((c2 + r2) % SCL_MOD[k] === 0 ? 6 : 4);
function fileOf(k, asset) {
  if (k === 'Z') {
    const px = asset === 'scl' ? 20 : BANDS.find((b) => b[0] === asset)[1], w = ZW * 10 / px, h = ZH * 10 / px;
    if (asset === 'scl') { const d = new Uint8Array(w * h); for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) d[r * w + c] = sclValue('Z', c, r); return tiff({ w, h, data: d, x0: ZX0, y0: ZY0, px: 20, epsg: 32634, nodata: 0 }); }
    const band = BANDS.find((b) => b[0] === asset), d = new Uint16Array(w * h);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) d[r * w + c] = px === 10 ? v10(band[2], c, r, ZTAG) : v20(band[2], c, r, ZTAG);
    return tiff({ w, h, data: d, x0: ZX0, y0: ZY0, px, epsg: 32634, nodata: 0 });
  }
  const T = TILES[k], x0 = OX + 10 * T.gc0, y0 = OY - 10 * T.gr0;
  if (asset === 'scl') {
    const w = T.w / 2, h = T.h / 2, d = new Uint8Array(w * h);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) d[r * w + c] = sclValue(k, T.gc0 / 2 + c, T.gr0 / 2 + r);
    return tiff({ w, h, data: d, x0, y0, px: 20, epsg: 32635, nodata: 0 });
  }
  const band = BANDS.find((b) => b[0] === asset), px = band[1], w = T.w * 10 / px, h = T.h * 10 / px, d = new Uint16Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) d[r * w + c] = tileValue(k, band, px === 10 ? T.gc0 + c : T.gc0 + 2 * c, px === 10 ? T.gr0 + r : T.gr0 + 2 * r);
  return tiff({ w, h, data: d, x0, y0, px, epsg: 32635, nodata: 0 });
}

/* The image the rule gives, worked out here. order: the tiles in the order they fill a pixel; sel: the bands; grid: of the
   page. Returns {arrays, idx, counts, water (the mask that follows the tiles)} */
function expected(order, sel, grid) {
  const W = grid.width, H = grid.height, p = grid.pixel, x0 = grid.origin[0], yt = grid.origin[1];
  const arrays = sel.map(() => new Uint16Array(W * H)), idx = new Uint8Array(W * H).fill(255), counts = order.map(() => 0), water = new Uint8Array(W * H);
  const to34 = proj4(UTM(35), UTM(34));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = x0 + (i + 0.5) * p, y = yt - (j + 0.5) * p, gc = Math.floor((x - OX) / 10), gr = Math.floor((OY - y) / 10), o = j * W + i;
    let z = null;
    const val = (k, band) => { if (k !== 'Z') return tileValue(k, band, gc, gr); z = z || to34.forward([x, y]); return zValue(band, z[0], z[1]); };
    for (let t = 0; t < order.length; t++) {
      if (!val(order[t], sel[0])) continue;                                  // the first band decides
      idx[o] = t; counts[t]++;
      sel.forEach((band, b) => { arrays[b][o] = val(order[t], band); });
      water[o] = order[t] === 'Z' ? (sclValue('Z', Math.floor((z[0] - ZX0) / 20), Math.floor((ZY0 - z[1]) / 20)) === 6 ? 1 : 0) : (sclValue(order[t], Math.floor(gc / 2), Math.floor(gr / 2)) === 6 ? 1 : 0);
      break;
    }
  }
  return { arrays, idx, counts, water };
}

/* ---------------- the mocked catalogue ---------------- */
const ES_FILES = 'https://e84-mock.s3.us-west-2.amazonaws.com/';
const ring = (x0, y0, x1, y1, z) => { const c = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map((q) => toLL(q[0], q[1], z)); return { type: 'Polygon', coordinates: [c] }; };
function s2item(id, day, time, platform, cloud, geom, folder, o) {
  o = o || {};
  const assets = { thumbnail: { href: ES_FILES + folder + '/thumb.jpg', type: 'image/jpeg' }, scl: { href: ES_FILES + folder + '/scl.tif', type: 'image/tiff; application=geotiff', 'raster:bands': [{ nodata: 0, data_type: 'uint8', spatial_resolution: 20 }] } };
  for (const [a, px] of BANDS) assets[a] = { href: ES_FILES + folder + '/' + a + '.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized', 'raster:bands': [{ nodata: 0, data_type: 'uint16', spatial_resolution: px, scale: 0.0001, offset: o.offset != null ? o.offset : -0.1 }] };
  if (o.noScl) delete assets.scl;
  return { type: 'Feature', stac_version: '1.0.0', id, collection: 'sentinel-2-c1-l2a', bbox: [25.8, 38.7, 27.2, 39.8], geometry: geom,
    properties: { datetime: day + 'T' + time + 'Z', platform, 'eo:cloud_cover': cloud, 'proj:code': 'EPSG:' + (o.epsg || 32635) }, assets, links: [] };
}
const A = AREA_UTM, G_E = ring(458800, 4330040, 466960, 4340040), G_W = ring(450960, 4330040, 458960, 4340040), G_F = ring(457960, 4330040, 466960, 4340040), G_ALL = ring(455960, 4330040, 465960, 4340040), G_SMALL = ring(450960, 4330040, 458300, 4340040);
const IT = {
  E: s2item('S2A_T35SMD_20251010T090719_L2A', '2025-10-10', '09:09:46.785', 'sentinel-2a', 4.0, G_E, 'E'),
  W: s2item('S2A_T35SLD_20251010T090719_L2A', '2025-10-10', '09:09:50.100', 'sentinel-2a', 1.0, G_W, 'W'),
  F: s2item('S2B_T35SMD_20251008T091031_L2A', '2025-10-08', '09:19:12.000', 'sentinel-2b', 2.0, G_F, 'F'),
  C: s2item('S2C_T35SMD_20251005T090719_L2A', '2025-10-05', '09:09:40.000', 'sentinel-2c', 9.0, G_ALL, 'C'),
  P: s2item('S2A_T35SLD_20251002T091031_L2A', '2025-10-02', '09:19:10.000', 'sentinel-2a', 0.0, G_SMALL, 'W'),          // a day that covers a small part
  Z: s2item('S2A_T34SGJ_20251010T090719_L2A', '2025-10-10', '09:09:52.000', 'sentinel-2a', 1.5, G_W, 'Z', { epsg: 32634 }),
  Wx: s2item('S2A_T35SLD_20251010T090719_L2A', '2025-10-10', '09:09:50.100', 'sentinel-2a', 1.0, G_W, 'W', { offset: 0 }),   // values stored another way
  Wn: s2item('S2A_T35SLD_20251010T090719_L2A', '2025-10-10', '09:09:50.100', 'sentinel-2a', 1.0, G_W, 'W', { noScl: true })  // a tile without the quality file
};
const SEARCH = { normal: ['E', 'W', 'F', 'C', 'P'], zones: ['E', 'Z'], values: ['E', 'Wx'], noscl: ['E', 'Wn'], fill: ['E', 'W', 'F'], day: ['E', 'W'] };
/* Landsat: two scenes of one path and day, north and south, on the 30 m lattice of the catalogue */
const LS = { N: { x0: 455985, y0: 4337985, w: 260, h: 110, tag: 0 }, S: { x0: 455985, y0: 4335285, w: 260, h: 130, tag: 20000 } };
const LS_ASSETS = ['blue', 'green', 'red', 'nir08', 'swir16', 'swir22', 'lwir11'];
const lsValue = (k, i, c, r) => { const T = LS[k]; return c < 0 || r < 0 || c >= T.w || r >= T.h ? 0 : 5000 + 100 * i + ((c + r) % 3000) + T.tag; };
const lsFile = (k, a) => { const T = LS[k], q = a === 'qa_pixel', d = new Uint16Array(T.w * T.h), i = LS_ASSETS.indexOf(a); for (let r = 0; r < T.h; r++) for (let c = 0; c < T.w; c++) d[r * T.w + c] = q ? ((c + r) % (k === 'N' ? 4 : 6) === 0 ? 128 : 0) : lsValue(k, i, c, r); return tiff({ w: T.w, h: T.h, data: d, x0: T.x0, y0: T.y0, px: 30, epsg: 32635, nodata: q ? null : 0 }); };
const lsItem = (k, id, time, geom) => ({ type: 'Feature', stac_version: '1.0.0', id, collection: 'landsat-c2-l2', geometry: geom, bbox: [25.8, 38.7, 27.2, 39.8],
  properties: { datetime: '2025-10-02T' + time + 'Z', platform: 'landsat-9', 'eo:cloud_cover': k === 'N' ? 2.5 : 6.5, 'proj:epsg': 32635 },
  assets: Object.assign({ rendered_preview: { href: 'https://planetarycomputer.microsoft.com/api/data/v1/item/preview.png?collection=landsat-c2-l2&item=' + id, type: 'image/png' } },
    ...LS_ASSETS.concat(['qa_pixel']).map((a) => ({ [a]: { href: 'https://landsateuwest.blob.core.windows.net/landsat-c2/mock/' + k + '_' + a + '.TIF', type: 'image/tiff; application=geotiff', 'raster:bands': [a === 'qa_pixel' ? { data_type: 'uint16', spatial_resolution: 30 } : { scale: 2.75e-5, offset: -0.2, nodata: 0, data_type: 'uint16', spatial_resolution: 30 }] } }))), links: [] });
const LS_ITEMS = [lsItem('N', 'LC09_L2SP_181033_20251002_02_T1', '08:52:38', ring(455985, 4334685, 463785, 4337985)), lsItem('S', 'LC09_L2SP_181034_20251002_02_T1', '08:53:02', ring(455985, 4331385, 463785, 4335285))];

/* Sentinel-2 of Planetary Computer: the same two tiles of 10 Oct under the asset names and the storage of that catalogue.
   Its items state no scale: with no product metadata to read, the page takes it from the processing baseline (05.11) */
const PC_S2 = 'https://sentinel2l2a01.blob.core.windows.net/sentinel2-l2/mock/', PC_NAMES = ['B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B8A', 'B11', 'B12'];
const pcItem = (k, id, time, geom) => ({ type: 'Feature', stac_version: '1.0.0', id, collection: 'sentinel-2-l2a', bbox: [25.8, 38.7, 27.2, 39.8], geometry: geom,
  properties: { datetime: '2025-10-10T' + time + 'Z', platform: 'Sentinel-2A', 'eo:cloud_cover': k === 'E' ? 4 : 1, 'proj:epsg': 32635, 's2:processing_baseline': '05.11' },
  assets: Object.assign({ SCL: { href: PC_S2 + k + '/SCL.tif', type: 'image/tiff; application=geotiff', gsd: 20 } }, ...PC_NAMES.map((a, i) => ({ [a]: { href: PC_S2 + k + '/' + a + '.tif', type: 'image/tiff; application=geotiff; profile=cloud-optimized', gsd: BANDS[i][1] } }))), links: [] });
const PC_ITEMS = [pcItem('E', 'S2A_MSIL2A_20251010T090719_R050_T35SMD_20251010T124811', '09:09:46.785', G_E), pcItem('W', 'S2A_MSIL2A_20251010T090719_R050_T35SLD_20251010T124811', '09:09:50.100', G_W)];
const mock = { search: 'normal', log: [], files: new Map(), tokens: 0, next: false, failTile: '' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPhfDwAEhgHBSyeZ6QAAAABJRU5ErkJggg==', 'base64');
function fileFor(u) {
  let key = null, make = null;
  const m = u.startsWith(ES_FILES) && /\/([A-Z])\/([a-z0-9]+)\.tif$/.exec(u);
  if (m) { key = m[1] + '|' + m[2]; make = () => fileOf(m[1], m[2]); }
  const pc = u.startsWith(PC_S2) && /\/([EW])\/([A-Z0-9]+)\.tif$/.exec(u);
  if (pc) { const asset = pc[2] === 'SCL' ? 'scl' : BANDS[PC_NAMES.indexOf(pc[2])][0]; key = pc[1] + '|' + asset; make = () => fileOf(pc[1], asset); }
  const l = /\/mock\/([NS])_([a-z0-9_]+)\.TIF$/.exec(u);
  if (l) { key = 'ls' + l[1] + '|' + l[2]; make = () => lsFile(l[1], l[2]); }
  if (!key) return null;
  if (!mock.files.has(key)) mock.files.set(key, make());
  return mock.files.get(key);
}
async function handle(req) {
  const url = req.url(), meth = req.method(), u = url.split('?')[0];
  if (/^(file|data|blob):/.test(url)) return req.continue();
  mock.log.push(meth + ' ' + u);
  if (meth === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
  const json = (o, status) => req.respond({ status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json' }, CORS), body: JSON.stringify(o) });
  if (u === 'https://earth-search.aws.element84.com/v1/search') {
    if (mock.search === 'paged') {                                           // two pages: the second tile of the oldest day comes with the second page
      const second = /"token":"p2"/.test(req.postData() || '');
      return json({ type: 'FeatureCollection', features: second ? [IT.W] : [IT.C0, IT.E], links: second ? [] : [{ rel: 'next', method: 'POST', href: u, body: { token: 'p2' }, merge: true }] });
    }
    return json({ type: 'FeatureCollection', features: SEARCH[mock.search].map((k) => IT[k]), links: [] });
  }
  if (u === 'https://planetarycomputer.microsoft.com/api/stac/v1/search') return json({ type: 'FeatureCollection', features: /sentinel-2-l2a/.test(req.postData() || '') ? PC_ITEMS : LS_ITEMS, links: [] });
  if (u.startsWith('https://planetarycomputer.microsoft.com/api/sas/v1/token/')) { mock.tokens++; return json({ token: 'st=mock&se=later&sig=t' + mock.tokens, 'msft:expiry': new Date(Date.now() + 45 * 60000).toISOString() }); }
  if (/thumb\.jpg$|preview\.jpg/.test(u)) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/png' }, CORS), body: PNG1 });
  if (/blob\.core\.windows\.net/.test(u) && !/sig=/.test(url)) return req.respond({ status: 409, headers: CORS, body: 'PublicAccessNotPermitted' });
  const f = fileFor(u);
  if (f) {
    if (mock.failTile && u.includes('/' + mock.failTile + '/')) return req.abort('failed');
    const rg = /bytes=(\d+)-(\d*)/.exec(req.headers().range || '');
    if (!rg) return req.respond({ status: 200, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes' }, CORS), body: f });
    const a = +rg[1], b = Math.min(rg[2] ? +rg[2] : f.length - 1, f.length - 1);
    return req.respond({ status: 206, headers: Object.assign({ 'Content-Type': 'image/tiff', 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes ' + a + '-' + b + '/' + f.length }, CORS), body: f.subarray(a, b + 1) });
  }
  return req.abort('blockedbyclient');                      // basemap tiles and anything else: nothing leaves the test
}
IT.C0 = s2item('S2C_T35SMD_20251012T090719_L2A', '2025-10-12', '09:09:40.000', 'sentinel-2c', 9.0, G_ALL, 'C');

/* the box of the tests in longitude and latitude: inside the area in UTM, so that the grid of the page is the area */
const BOX = (() => { const a = toLL(A[0] + 40, A[1] + 40), b = toLL(A[2] - 40, A[3] - 40); return [a[0], a[1], b[0], b[1]]; })();
/* points: on the tile of the day, on the part of another date, inside the hole filled from another date */
const PTS = DIR + '/points_mosaic.csv';
fs.writeFileSync(PTS, 'point_id,x,y,crs\n' + [['p-main', 460005, 4334005], ['p-other', 457205, 4334005], ['p-hole', OX + 58305, OY - 66105], ['p-main2', 461505, 4333005], ['p-other2', 457505, 4335005], ['p-main3', 462005, 4335505]].map((r) => r.join(',') + ',EPSG:32635').join('\n') + '\n');

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: [], defaultViewport: { width: 1440, height: 1000 } });
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = [];
  async function openPage(url, mocked) {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errs.push('console: ' + m.text()); });
    p.on('dialog', (d) => d.accept().catch(() => {}));         // "Leave site?" when a page with open files is loaded again
    if (mocked) { await p.setRequestInterception(true); p.on('request', (r) => handle(r).catch((e) => console.log('mock error', e.message))); }
    await p.goto(url || 'file:///' + ROOT + '/index.html');
    if (mocked) { await p.evaluateOnNewDocument(() => document.addEventListener('DOMContentLoaded', () => { if (window.PV && PV.raster) PV.raster.LONGER.ms = window.PV_LONGER || []; })); await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); if (PV.raster) PV.raster.LONGER.ms = []; }); }   // without the longer pauses before a lost request is asked for again (js/raster.js); part 10 of e2e_stac.js looks at them
    return p;
  }
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 150 });
  const E = (p, e, a) => p.evaluate(e, a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(150); };
  const msg = (p) => E(p, '(document.getElementById("stacMsg") || {}).textContent || ""');
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png', fullPage: true });
  /* a coordinator on step 1; budget: the memory the page may use for an image, fixed so the test reads the same on every computer */
  async function coordinator(mocked, pts, budget) {
    const p = await openPage(null, mocked);
    if (mocked) await p.reload();
    await E(p, (b) => { PV.vraster._budget = b; }, budget || 160e6);
    await p.click('#pathCoord');
    if (pts) { await step(p, 2); await (await p.$('#pfile')).uploadFile(pts); await W(p, 'PV.state.built && PV.state.crsConfirmed'); await step(p, 0); }
    return p;
  }
  const openPanel = async (p) => { await p.click('#stacOpen'); await W(p, '!!document.getElementById("stacPanel")'); await sleep(200); };
  const setBox = (p, box) => E(p, (b) => { const U = PV.stacState; U.areaMode = 'draw'; U.box = b; U.from = '2025-07-01'; U.to = '2025-10-15'; U.maxCloud = 20; U.stage = 1; PV.stacpanel._paint(); }, box || BOX);
  async function find(p) { await p.click('#stacFind'); await W(p, '!PV.stacState.busy'); await sleep(100); }
  async function useImage(p) { await p.click('#stacUse'); await W(p, '!PV.stacState.busy', 300000); await sleep(200); }
  const cards = (p) => E(p, () => [...document.querySelectorAll('.scard')].map((c) => ({ id: c.title, text: c.innerText.replace(/\s+/g, ' ').trim(), warn: !!c.querySelector('.sc-tiles[style]') })));
  const pick = async (p, re) => { const k = await E(p, (src) => { const c = [...document.querySelectorAll('.scard')].find((x) => new RegExp(src).test(x.title)); if (c) c.click(); return !!c; }, re.source); await sleep(200); return k; };
  const ticks = (p, names) => E(p, (want) => { [...document.querySelectorAll('[data-b]')].forEach((c) => { const on = want.includes(c.parentElement.textContent.trim()); if (c.checked !== on) { c.checked = on; c.dispatchEvent(new Event('change')); } }); }, names);
  /* the image open in the page: its checksum, its tiles and the tile of every pixel, the water mask */
  const image = (p) => E(p, async () => {
    const R = PV.state.R; if (!R) return null;
    const M = R.mosaic, s = R.source, cnt = M ? Array.from(new Set(M.idx)).sort() : null;
    const b64 = (u) => { let t = ''; for (let i = 0; i < u.length; i += 32768) t += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(t); };
    return { name: R.name, W: R.W, H: R.H, nb: R.nb, dtype: R.dtype, sha: R.contentSha, fp: R.fingerprint, grid: s.grid, mosaic: s.mosaic || null, item: s.item, datetime: s.datetime, credit: s.credit, bands: s.bands.map((b) => b.name),
      idx: M ? b64(M.idx) : null, seen: cnt, water: R.water ? { sha: R.water.masks[0].sha256, n: R.water.masks[0].water_pixels, full: b64(R.water.full) } : null, water_mask: s.water_mask || null };
  });
  const ledger = (p) => E(p, '[...document.querySelectorAll(".ck")].map((e) => (e.classList.contains("warn") ? "warn: " : e.classList.contains("fail") ? "fail: " : "pass: ") + e.innerText.replace(/\\s+/g, " ").trim().replace(/^[^A-Za-z]+/, ""))');
  const SEL4 = [BANDS[0], BANDS[1], BANDS[2], BANDS[6]], SEL10 = BANDS;
  const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

  /* ======================= MOCK ======================= */
  if (MODE === 'mock' || MODE === 'all') {
    console.log('MOCK (no network; catalogue and files answered by the test)');
    let p, proj1 = null;

    if (part(1)) {
      console.log('--- 1. the list of the panel: which tiles make an image');
      p = await coordinator(true, null);
      /* the rule alone, on footprints of the test */
      const unit = await E(p, ([gE, gW, gF, gAll, gSmall, box]) => {
        const mk = (id, day, platform, cloud, g, code) => { const f = { id, geometry: g, properties: { 'proj:code': 'EPSG:' + (code || 32635) } }; return { id, f, date: day, datetime: day + 'T09:00:00Z', platform, cloud, cover: PV.stac.coverage(g, box) }; };
        const items = [mk('E', '2025-10-10', 'Sentinel-2A', 4, gE), mk('W', '2025-10-10', 'Sentinel-2A', 1, gW), mk('F', '2025-10-08', 'Sentinel-2B', 2, gF), mk('C', '2025-10-05', 'Sentinel-2C', 9, gAll), mk('P', '2025-10-02', 'Sentinel-2A', 0, gSmall)];
        const sum = (l) => l.map((e) => ({ id: e.id, cover: +e.cover.toFixed(3), tiles: e.tiles ? e.tiles.map((t) => t.id).join('+') : '', own: e.own != null ? +e.own.toFixed(3) : null, fills: e.fills ? e.fills.map((f) => f.date + ':' + Math.round(100 * f.share)) : [] }));
        const a = sum(PV.stac.mosaics(items, box));
        /* a tile of the same day that adds nothing (the same ground in another zone) is left out; the tile of the grid system comes first among equals */
        const twin = sum(PV.stac.mosaics([mk('E', '2025-10-10', 'Sentinel-2A', 4, gE), mk('W', '2025-10-10', 'Sentinel-2A', 1, gW), mk('W34', '2025-10-10', 'Sentinel-2A', 1, gW, 32634)], box));
        /* a day that covers under half of the area gets no part of another date */
        const few = sum(PV.stac.mosaics([mk('P', '2025-10-02', 'Sentinel-2A', 0, gSmall), mk('E', '2025-10-10', 'Sentinel-2A', 4, gE)], box));
        const again = JSON.stringify(sum(PV.stac.mosaics(items.slice().reverse(), box)).sort((x, y) => (x.id < y.id ? -1 : 1))) === JSON.stringify(a.slice().sort((x, y) => (x.id < y.id ? -1 : 1)));
        return { a, twin, few, again };
      }, [G_E, G_W, G_F, G_ALL, G_SMALL, BOX]);
      const byId = (l, re) => l.find((e) => re.test(e.id));
      const d10 = byId(unit.a, /^E \+ W$/), d8 = byId(unit.a, /^F \+ W$/), d5 = byId(unit.a, /^C$/), d2 = byId(unit.a, /^P$/);
      check(!!d10 && d10.cover >= 0.99 && d10.tiles === 'E+W' && d10.own >= 0.99 && !d10.fills.length, 'two tiles of one day that cover the area together make one image, the tile that covers most first: ' + JSON.stringify(d10));
      check(!!d8 && d8.cover >= 0.99 && d8.tiles === 'F+W' && d8.own > 0.7 && d8.own < 0.85 && d8.fills.length === 1 && /^2025-10-10:2\d$/.test(d8.fills[0]), 'a day that leaves a part uncovered takes it from the nearest date, with its share: ' + JSON.stringify(d8));
      check(!!d5 && !d5.tiles && !!d2 && !d2.tiles && d2.cover < 0.5, 'a tile that covers all of the area stays a single scene, and a day that covers a small part stays as it is: ' + JSON.stringify([d5, d2]));
      check(unit.twin.length === 1 && unit.twin[0].tiles === 'E+W', 'the same ground as a tile of another UTM zone is not read twice: ' + JSON.stringify(unit.twin[0]));
      check(unit.few.length === 3 && unit.few[0].id === 'P' && !unit.few[0].tiles && unit.few[1].tiles === 'E+P' && unit.few[1].cover < 0.99 && unit.few[2].id === 'E' && !unit.few[2].tiles, 'a day that covers under half of the area is not filled from another date; the other day takes it as its part, and stays in the list alone too: ' + JSON.stringify(unit.few.map((e) => e.id + ' ' + e.cover)));
      check(unit.again, 'the list does not depend on the order in which the catalogue answers');
      /* the real answer of the catalogue for the whole of Lesvos in July 2025 (tests/mosaic_lesvos_search.json: ids, dates, footprints) */
      const real = JSON.parse(fs.readFileSync(ROOT + '/tests/mosaic_lesvos_search.json', 'utf8'));
      const lesvos = await E(p, ([feats, box]) => {
        const src = PV.stac.source('s2');
        const items = feats.map((f) => ({ id: f.id, f, date: f.properties.datetime.slice(0, 10), datetime: f.properties.datetime, platform: f.properties.platform, cloud: f.properties['eo:cloud_cover'], cover: PV.stac.coverage(f.geometry, box) }));
        const l = PV.stac.mosaics(items, box);
        return { n: items.length, single: items.filter((it) => it.cover >= 0.99).length, days: l.filter((e) => e.cover >= 0.99 && e.tiles && !e.fills.length).map((e) => e.date + ' ' + e.tiles.map((t) => t.id.slice(4, 10)).join('+')), filled: l.filter((e) => e.cover >= 0.99 && e.tiles && e.fills.length).length, part: l.filter((e) => e.cover < 0.99).length, src: src.short };
      }, [real.features, real.bbox]);
      check(lesvos.n === 36 && lesvos.single === 0 && lesvos.days.length === 9 && lesvos.days.every((d) => /T35SMD\+T35SLD$/.test(d)) && lesvos.filled === 9 && lesvos.part === 9,
        'the whole of Lesvos, July 2025, as the catalogue answered: no single tile covers it (' + lesvos.single + ' of ' + lesvos.n + '), ' + lesvos.days.length + ' days do with their two tiles 35SMD and 35SLD, ' + lesvos.filled + ' days need a part from the nearest date (and stay in the list alone, as images of a part)');

      /* the panel: sizes by area, the search, the cards */
      await openPanel(p); await setBox(p);
      const t1 = await E(p, 'document.getElementById("stacAreaTxt").textContent');
      check(/^Your area: 6\.4 × 4\.4 km, 2\d\.\d km²\. Sentinel-2 with 10 bands at 10 m fits up to about 800 km²\.$/.test(t1), 'the size of the area and of what fits, as areas: "' + t1 + '"');
      mock.log = []; await find(p);
      const c1 = await cards(p), head = await E(p, '(document.querySelector(".stac-lh b") || {}).textContent'), partLink = await E(p, '(document.getElementById("stacPart") || {}).textContent');
      check(c1.length === 3 && head === '3 images. Pick one.' && partLink === 'Show 2 images that cover part of your area', 'three images cover the area; the day that covers a small part, and the day of 8 Oct alone, wait behind the link: ' + head + ' / ' + partLink);
      check(/^S2A_T35SMD_20251010T090719_L2A \+ S2A_T35SLD_20251010T090719_L2A$/.test(c1[0].id) && /^10 Oct 2025 clouds 1 to 4 % · covers all of your area Sentinel-2A 2 tiles of this day$/.test(c1[0].text) && !c1[0].warn, 'the newest: two tiles of the same day, said on the card: "' + c1[0].text + '"');
      check(/^S2C_T35SMD_20251005/.test(c1[1].id) && /^5 Oct 2025 clouds 9 % · covers all of your area Sentinel-2C$/.test(c1[1].text), 'a single scene reads as before: "' + c1[1].text + '"');
      check(/^S2B_T35SMD_20251008T091031_L2A \+ S2A_T35SLD_20251010T090719_L2A$/.test(c1[2].id) && /^8 Oct 2025 clouds 1 to 2 % · covers all of your area Sentinel-2B 2 tiles: 1 of this day, 1 of 10 Oct 2025 \(2\d % of your area\)$/.test(c1[2].text) && c1[2].warn,
        'an image with a part of another date comes after the images of one date, and says the date and the share: "' + c1[2].text + '"');
      await p.select('#stacSort', 'cloud'); await sleep(150);
      const c1b = await cards(p);
      check(/20251005/.test(c1b[1].id) && /20251008/.test(c1b[2].id), 'Fewest clouds keeps the images of one date above the one filled from another date: ' + c1b.map((c) => c.id.slice(0, 19)).join(' | '));
      await p.select('#stacSort', 'new'); await sleep(150);
      const res = await E(p, 'PV.stacpanel.results(8)');
      check(res.length === 3 && res[0].tiles === 2 && !res[0].filled_from && res[2].tiles === 2 && res[2].filled_from.length === 1 && res[2].filled_from[0].date === '2025-10-10' && res[1].tiles === undefined, 'the list for the assistant names the tiles and the other date: ' + JSON.stringify(res[2]));
      await shot(p, '1_cards');
      /* a search in pages: the oldest day waits for the rest of its tiles */
      mock.search = 'paged'; await p.click('#stacBack1'); await sleep(150); await find(p);
      const pg1 = await cards(p), more1 = await E(p, '!!document.getElementById("stacMore")');
      await p.click('#stacMore'); await W(p, '!PV.stacState.busy'); await sleep(200);
      const pg2 = await cards(p);
      check(pg1.length === 1 && /20251012/.test(pg1[0].id) && more1 && pg2.length === 2 && /^S2A_T35SMD_20251010T090719_L2A \+ S2A_T35SLD_20251010T090719_L2A$/.test(pg2[1].id), 'a search in pages: the oldest day is held back until Show more brings its other tile (' + pg1.length + ' then ' + pg2.length + ' cards)');
      mock.search = 'normal';
      await p.close();
    }

    if (part(2)) {
      console.log('--- 2. tiles of the same day: every pixel by the rule, the water mask, the project file, the interpreter');
      p = await coordinator(true, PTS);
      await openPanel(p); await setBox(p); mock.search = 'day'; await find(p);
      const c2 = await cards(p);
      check(c2.length === 1 && /2 tiles of this day/.test(c2[0].text), 'one image of two tiles: "' + c2[0].text + '"');
      await pick(p, /^S2A_T35SMD_20251010/);
      const est = await E(p, 'document.getElementById("stacEst").textContent');
      check(/^About \d+ MB to download, \d+ MB in memory\. \d+ × \d+ pixels at 10 m, from 2 tiles\.$/.test(est) && !(await E(p, '!!document.getElementById("stacOther")')), 'the size line names the tiles, and nothing warns about another date: "' + est + '"');
      /* the progress, with a clock that runs 200 times as fast: a download of several minutes */
      await E(p, () => { window.__now = PV.timeLeft.now; PV.timeLeft.now = () => 200 * performance.now(); window.__said = []; window.__see = new MutationObserver(() => { const e = document.getElementById('stacUPmsg'), l = window.__said; if (e && l[l.length - 1] !== e.textContent) l.push(e.textContent); }); window.__see.observe(document.body, { childList: true, subtree: true, characterData: true }); });
      mock.log = []; await useImage(p);
      const said = await E(p, () => { PV.timeLeft.now = window.__now; window.__see.disconnect(); return window.__said; }), rd = said.filter((x) => /^Reading tile/.test(x));
      check(rd.length > 5 && rd.every((x) => /^Reading tile [12] of 2, band \d+ of 10(, (about \d+ (minutes?|hours)|less than a minute) left)?$/.test(x)) && rd.some((x) => / left$/.test(x)) && !said.some((x) => /^Opening.* left$/.test(x)), 'while it downloads, the time that is left stands beside the tile and the band: ' + rd.filter((x) => / left$/.test(x)).slice(0, 2).join(' | '));
      const im = await image(p);
      check(!!im && im.name === 'Sentinel-2A 2025-10-10, 2 tiles (10 bands)' && im.nb === 10 && im.dtype === 'UInt16', 'the image opens: ' + (im ? im.name + ', ' + im.W + ' × ' + im.H : await msg(p)));
      const ex = expected(['E', 'W'], SEL10, im.grid);
      check(im.sha === contentSha(ex.arrays), 'every pixel of the 10 bands is the one the rule gives (pixel checksum ' + im.sha.slice(0, 12) + ')');
      if (im.sha !== contentSha(ex.arrays)) {                                // which band, and where
        const got = await E(p, async () => { const d = await PV.state.R.img.readRasters({ interleave: false }); return d.map((a) => Array.from(a)); });
        ex.arrays.forEach((a, b) => { let n = 0, first = -1; for (let i = 0; i < a.length; i++) if (a[i] !== got[b][i]) { n++; if (first < 0) first = i; } if (n) console.log('        band ' + BANDS[b][0] + ': ' + n + ' pixels differ, first at col ' + (first % im.W) + ' row ' + Math.floor(first / im.W) + ': page ' + got[b][first] + ', rule ' + a[first] + ', tile ' + ex.idx[first]); });
      }
      check(same(Buffer.from(im.idx, 'base64'), ex.idx) && im.mosaic.tiles[0].pixels === ex.counts[0] && im.mosaic.tiles[1].pixels === ex.counts[1] && im.mosaic.no_tile === im.W * im.H - ex.counts[0] - ex.counts[1],
        'the tile of every pixel, and the counts in the source block: ' + im.mosaic.tiles.map((t) => t.item.slice(4, 10) + ' ' + t.pixels).join(', ') + ', no tile ' + im.mosaic.no_tile);
      /* the holes: Blue alone missing in E where W has it: the pixel is of W in every band; Red alone missing: stays E, Red NoData */
      const holes = await E(p, async ([ox, oy]) => {
        const R = PV.state.R, at = async (gc, gr) => { const col = Math.floor((ox + 10 * gc + 5 - R.origin[0]) / 10), row = Math.floor((R.origin[1] - (oy - 10 * gr - 5)) / 10); const d = await R.img.readRasters({ window: [col, row, col + 1, row + 1] }); return { tile: (R.mosaic.at(col, row) || { item: '    none  ' }).item.slice(4, 10), blue: d[0][0], red: d[2][0], re1: d[3][0] }; };
        return { blueHole: await at(5890, 6410), redHole: await at(5894, 6450), allHole: await at(6020, 6515), east: await at(6100, 6600), west: await at(5700, 6600), gap: await at(5915, 6790) };
      }, [OX, OY]);
      check(holes.blueHole.tile === 'T35SLD' && holes.blueHole.blue >= 11000 && holes.blueHole.red >= 11000 && holes.blueHole.re1 >= 12000, 'where the first band of a tile has no value the pixel is of the next tile, in every band: ' + JSON.stringify(holes.blueHole));
      check(holes.redHole.tile === 'T35SMD' && holes.redHole.red === 0 && holes.redHole.blue > 0 && holes.redHole.blue < 10000, 'where another band has no value the pixel stays with its tile and that band is NoData: bands of two tiles are never mixed (' + JSON.stringify(holes.redHole) + ')');
      check(holes.allHole.blue === 0 && holes.allHole.red === 0 && holes.gap.blue === 0 && holes.east.tile === 'T35SMD' && holes.west.tile === 'T35SLD', 'a hole no tile covers stays NoData; east of it tile 35SMD, west 35SLD');
      /* the water mask follows the tiles */
      const wm = im.water ? Buffer.from(im.water.full, 'base64') : null;
      check(!!wm && same(wm, ex.water) && im.water.sha === waterSha(ex.water, im.W, im.H) && im.water_mask.sha256 === im.water.sha, 'the water mask takes, for every pixel, the scene classification of its tile (' + (im.water ? im.water.n : 0) + ' water pixels, checksum as worked out here)');
      const reads = mock.log.filter((l) => /\.tif$/.test(l)).map((l) => l.split('/').slice(-2).join('/'));
      check(new Set(reads).size === 22 && reads.some((r) => r === 'W/scl.tif') && reads.some((r) => r === 'E/scl.tif'), 'the files read: 10 bands and the quality file of each of the 2 tiles (' + new Set(reads).size + ' files)');
      const ck = await ledger(p);
      check(ck.some((l) => /^pass: Image made of 2 tiles S2A_T35SMD_20251010T090719_L2A, 10 Oct 2025 \(\d+ % of the pixels\); S2A_T35SLD_20251010T090719_L2A, 10 Oct 2025 \(\d+ % of the pixels\)\. Where tiles overlap, the first in this list gives the pixel\./.test(l)) && !ck.some((l) => /another date/.test(l)),
        'the checks name every tile with its date and its share, and nothing warns: ' + (ck.find((l) => /Image made of/.test(l)) || '').slice(0, 150));
      check(im.credit === 'Contains modified Copernicus Sentinel data 2025', 'credit: ' + im.credit);
      await shot(p, '2_loaded');
      /* the project file and the record */
      await step(p, 3); await W(p, 'PV.state.check.state === "done"');
      await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(200);
      await step(p, 5); await p.type('#iid', 'coord-01'); await W(p, 'PV.state.stretchState === "done"');
      await E(p, 'window.__dl = []; PV.download = (name, text) => window.__dl.push({name, text})');
      await p.click('#psave'); await sleep(200);
      const proj = JSON.parse(await E(p, 'window.__dl[0].text')), s = proj.raster.source;
      proj1 = proj;
      check(s.mosaic && s.mosaic.rule === 'pv-mosaic-1' && s.mosaic.decided_by === 'Blue' && s.mosaic.tiles.length === 2 && s.mosaic.tiles.every((t) => t.item && t.datetime && t.crs === 'EPSG:32635' && t.hrefs.length === 10 && t.hrefs.every((h) => /^https:\/\//.test(h) && !h.includes('?')) && /scl\.tif$/.test(t.water)) && s.item === s.mosaic.tiles[0].item && proj.raster.content_sha256 === im.sha,
        'the project file names every tile with its date, its files and the rule, in the order they fill a pixel');
      fs.writeFileSync(DIR + '/project_day.json', JSON.stringify(asSent(proj), null, 2));
      /* labelling: no note about a date at any point */
      await p.click('#startBtn'); await W(p, 'document.getElementById("s-label").classList.contains("on") && document.querySelector(".chip canvas")', 30000).catch(() => {});
      const notes = await E(p, () => { const S = PV.state, out = []; for (const id of S.order) { const q = S.byId.get(id); out.push(PV.vraster.pointNote(S.R, q.col, q.row)); } return out; });
      check(notes.length === 6 && notes.every((n) => n === '') && !(await E(p, '!!document.getElementById("tileNote")')), 'labelling: no line about a date, since every tile is of the same day');
      const rec = JSON.parse(await E(p, 'PV._test.recordJson()'));
      check(rec.project.raster.source.mosaic.tiles.map((t) => t.item + ' ' + t.datetime.slice(0, 10) + ' ' + t.pixels).join() === s.mosaic.tiles.map((t) => t.item + ' ' + t.datetime.slice(0, 10) + ' ' + t.pixels).join() && rec.project.raster.content_sha256 === im.sha, 'the record names every tile with its date and its pixels');
      await p.close();
      /* the interpreter builds the same image from the project file */
      p = await openPage(null, true); await p.reload();
      await (await p.$('#projFile')).uploadFile(DIR + '/project_day.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
      const card = await E(p, '(document.getElementById("stacLoad") || {}).innerText');
      check(/Sentinel-2A, 10 Oct 2025, 2 tiles, 10 bands, [\d.]+ × [\d.]+ km, from Earth Search \(Element 84\)\./.test(card || ''), 'interpreter: the card names the tiles: ' + JSON.stringify((card || '').replace(/\s+/g, ' ').slice(0, 130)));
      await p.click('#stacLoadGo'); await W(p, 'PV.state.R || document.getElementById("stacLoadMsg")');
      const im2 = await image(p);
      check(!!im2 && im2.sha === im.sha && im2.fp === im.fp && im2.idx === im.idx && im2.water && im2.water.sha === im.water.sha && !(await ledger(p)).some((l) => /^fail/.test(l) && /image|water/i.test(l)), 'the interpreter gets the same pixels, the same tiles and the same water mask');
      /* the order of the answers of the network changes nothing: the same block built again, the bands of the second tile first */
      /* a large image is read in strips of rows: the same block read in strips of 96, 32 and 16 rows gives the same pixels and tiles */
      const again = await E(p, async () => { const out = []; for (const sz of [0, 130000, 45000, 1]) { PV.vraster._strip = sz; const R2 = await PV.vraster.build(JSON.parse(JSON.stringify(PV.state.R.source))); out.push(R2.contentSha + '|' + R2.source.mosaic.tiles.map((t) => t.pixels).join() + '|' + (R2.water ? R2.water.masks[0].sha256 : '')); } PV.vraster._strip = 0; return out; });
      check(again.length === 4 && again.every((x) => x === im.sha + '|' + im.mosaic.tiles.map((t) => t.pixels).join() + '|' + im.water.sha), 'built again in one piece and in strips of rows: the same pixels, tiles and water mask every time');
      /* a computer without the room for the image: one sentence, and nothing is read */
      const q2 = await openPage(null, true); await q2.reload();
      await (await q2.$('#projFile')).uploadFile(DIR + '/project_day.json'); await W(q2, 'document.getElementById("s-setup").classList.contains("on")');
      await E(q2, 'PV.vraster._budget = 2e6'); mock.log = [];
      await q2.click('#stacLoadGo'); await W(q2, 'PV.state.R || document.getElementById("stacLoadMsg")');
      const room = await E(q2, '(document.getElementById("stacLoadMsg") || {}).textContent');
      check(/^This image needs about 8 MB of memory, more than this computer has for it \(the page uses up to 3 MB here\)\. It needs a computer with 8 GB of memory or more\. A GeoTIFF copy of the image opens on any computer: ask the coordinator for one, and open it below\.$/.test(room || '') && !mock.log.some((l) => /\.tif$/.test(l)), 'an image larger than the computer has room for is not read, and the page says what to do: "' + room + '"');
      await q2.close();
      /* a tile that cannot be read: said plainly; the tiles read whole before it are kept, so a new try reads the rest only */
      await p.close();
      p = await openPage(null, true); await p.reload();
      await (await p.$('#projFile')).uploadFile(DIR + '/project_day.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
      const bandsOf = (k) => mock.log.filter((l) => new RegExp('/' + k + '/[a-z0-9]+\\.tif$').test(l) && !/scl\.tif$/.test(l)).length;
      mock.failTile = 'W'; mock.log = []; await p.click('#stacLoadGo'); await W(p, 'PV.state.R || document.getElementById("stacLoadMsg")'); mock.failTile = '';
      const lm = await E(p, '(document.getElementById("stacLoadMsg") || {}).textContent'), e1 = bandsOf('E');
      check(/^The image of this project could not be loaded: Band \w+ could not be read\. Try again; the tiles already read are kept\. Check your connection, or ask the coordinator for a GeoTIFF copy\.$/.test(lm || '') && !(await E(p, '!!PV.state.R')) && e1 >= 10, 'the second tile cannot be read: "' + lm + '"');
      mock.log = []; await p.click('#stacLoadGo'); await W(p, 'PV.state.R || document.getElementById("stacLoadMsg")');
      const im3 = await image(p), e2 = bandsOf('E'), w2 = bandsOf('W');
      check(!!im3 && e2 === 0 && w2 >= 10, 'the new try reads the tile that failed and nothing of the tile read before (requests for band files of the first tile: ' + e1 + ' in the failed try, ' + e2 + ' in the new one; of the second tile ' + w2 + ')');
      check(!!im3 && im3.sha === im.sha && im3.idx === im.idx && im3.mosaic.tiles.map((t) => t.pixels).join() === im.mosaic.tiles.map((t) => t.pixels).join() && !!im3.water && im3.water.sha === im.water.sha, 'and the image is the same as when everything is read in one go: pixels, tile of every pixel, water mask');
      /* the first tile fails: nothing is read yet, and the sentence promises nothing */
      await p.close();
      p = await openPage(null, true); await p.reload();
      await (await p.$('#projFile')).uploadFile(DIR + '/project_day.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
      mock.failTile = 'E'; await p.click('#stacLoadGo'); await W(p, 'PV.state.R || document.getElementById("stacLoadMsg")'); mock.failTile = '';
      const lm0 = await E(p, '(document.getElementById("stacLoadMsg") || {}).textContent');
      check(/^The image of this project could not be loaded: Band \w+ could not be read\. Try again\. Check your connection, or ask the coordinator for a GeoTIFF copy\.$/.test(lm0 || ''), 'the first tile cannot be read: nothing is kept and nothing is promised: "' + lm0 + '"');
      /* in the panel: the files are opened before anything is read, so a tile that fails there promises nothing either; the
         second try reads everything and gives the image of the rule */
      await p.close();
      p = await coordinator(true, null);
      await openPanel(p); await setBox(p); mock.search = 'day'; await find(p); await pick(p, /^S2A_T35SMD_20251010/);
      mock.failTile = 'W'; await useImage(p); mock.failTile = '';
      const pm = await msg(p);
      await useImage(p);
      const im4 = await image(p);
      check(/^Band \w+ could not be read\. Try again\.$/.test(pm) && !!im4 && im4.sha === im.sha, 'in the panel a tile that cannot be opened: "' + pm + '", and the second try gives the same image');
      await p.close();
      mock.search = 'normal';
    }

    if (part(3)) {
      console.log('--- 3. a part from the nearest date: the warning, the date at a point, the record');
      p = await coordinator(true, PTS);
      await openPanel(p); await setBox(p); mock.search = 'normal'; await find(p);
      await pick(p, /^S2B_T35SMD_20251008/);
      const warn = await E(p, '(document.getElementById("stacOther") || {}).textContent'), line = await E(p, 'document.querySelectorAll(".stac-sum span")[1].textContent');
      check(/^Part of this image is of another date: 2\d % of your area from 10 Oct 2025\. The labelling screen says so at every point there, and the project file and the record name every tile with its date\.$/.test(warn || ''), 'before the download a warning says the date and the share: "' + warn + '"');
      check(/^8 Oct 2025 · Sentinel-2B · clouds 1 to 2 % · 2 tiles: 1 of this day, 1 of 10 Oct 2025 \(2\d % of your area\)$/.test(line) && /, from 2 tiles\./.test(await E(p, 'document.getElementById("stacEst").textContent')), 'the line of the image counts the same tiles as the size line: "' + line + '"');
      await ticks(p, ['Blue', 'Green', 'Red', 'NIR']);
      await shot(p, '3_stage3_other_date');
      await useImage(p);
      const im = await image(p), ex = expected(['F', 'W'], SEL4, im ? im.grid : { width: 1, height: 1, pixel: 10, origin: [0, 0] });
      check(!!im && im.name === 'Sentinel-2B 2025-10-08, 2 tiles (4 bands)' && im.sha === contentSha(ex.arrays) && same(Buffer.from(im.idx, 'base64'), ex.idx), 'the image of 8 Oct with its part of 10 Oct: every pixel by the rule (' + (im ? im.name : await msg(p)) + ')');
      check(im.mosaic.tiles[1].other_date === true && im.mosaic.tiles[1].datetime.slice(0, 10) === '2025-10-10' && im.mosaic.tiles[0].other_date === undefined && im.credit === 'Contains modified Copernicus Sentinel data 2025', 'the source block marks the tile of the other date');
      const ck = await ledger(p), share = Math.round(100 * ex.counts[1] / (im.W * im.H));
      check(ck.some((l) => new RegExp('^warn: Part of the image is of another date ' + share + ' % of the pixels of 10 Oct 2025, the rest of 8 Oct 2025\\. The labelling screen shows the date at every point there\\.').test(l)), 'the checks warn, with the share counted on the pixels (' + share + ' %): ' + (ck.find((l) => /another date/.test(l)) || 'none'));
      /* elevation added to an image of several tiles (js/elevation.js reads the heights; here they are given by the test, so
         only what this file does with them is looked at): the tiles, the date at a point and the water mask stay, the
         checksum of the image alone is kept, and the block builds the same again, as a project file would */
      const elv = await E(p, async () => {
        const R = PV.state.R, n = R.W * R.H, read = PV.elevation.read, s = PV.elevation.source('cop30'), b64 = (u) => { let t = ''; for (let i = 0; i < u.length; i += 32768) t += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(t); };
        const at = (X, x, y) => PV.vraster.pointNote(X, Math.floor((x - X.origin[0]) / X.px), Math.floor((X.origin[1] - y) / X.px));
        PV.elevation.read = async () => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = 100 + (i % 500) / 4; return { arrays: [a], sha: 'ab'.repeat(32) }; };
        try {
          const el = { kind: 'elevation', id: s.id, title: s.title, collection: s.collection, provider: s.provider, model: s.model, native_pixel_m: s.px, resampling: 'bilinear', bands: s.bands.map((b) => ({ name: b.name, role: b.role })), credit: s.credit, licence: s.licence };
          const R2 = await PV.vraster.withElevation(R, el, {});
          const R3 = await PV.vraster.build(JSON.parse(JSON.stringify(R2.source)));
          const R4 = await PV.vraster.withElevation(R2, null, {});
          const sum = (X) => ({ name: X.name, nb: X.nb, dtype: X.dtype, sha: X.contentSha, image: X.source.elevation ? X.source.elevation.image_sha256 : null, idx: X.mosaic ? b64(X.mosaic.idx) : null, tiles: X.source.mosaic ? X.source.mosaic.tiles.map((t) => t.item + ' ' + t.pixels).join() : null, water: X.water ? X.water.masks[0].sha256 : null, other: at(X, 457205, 4334005), main: at(X, 460005, 4334005) });
          return { r: sum(R), r2: sum(R2), r3: sum(R3), r4: sum(R4) };
        } catch (e) { return { err: String((e && e.userMsg) || (e && e.stack) || e).slice(0, 400) }; } finally { PV.elevation.read = read; }
      });
      const OTHER3 = 'The image at this point is of 10 Oct 2025. The rest of the image is of 8 Oct 2025.';
      check(!elv.err && elv.r2.name === 'Sentinel-2B 2025-10-08, 2 tiles (5 bands)' && elv.r2.nb === 5 && elv.r2.dtype === 'Float32' && elv.r2.image === im.sha && elv.r2.idx === im.idx && elv.r2.tiles === elv.r.tiles && elv.r2.water === elv.r.water && elv.r2.other === OTHER3 && elv.r2.main === '',
        'elevation added to an image of several tiles: the tiles, the date at a point and the water mask stay, and the checksum of the image alone is kept (' + (elv.err || elv.r2.name) + ')');
      check(!elv.err && elv.r3.sha === elv.r2.sha && elv.r3.image === im.sha && elv.r3.idx === im.idx && elv.r3.tiles === elv.r.tiles && elv.r3.water === elv.r.water && elv.r3.other === OTHER3, 'built again from its source block, as a project file loads it: the same pixels, tiles and water mask');
      check(!elv.err && elv.r4.sha === im.sha && elv.r4.nb === 4 && elv.r4.idx === im.idx && elv.r4.other === OTHER3 && (await image(p)).sha === im.sha, 'elevation removed again: the image of before, with its tiles');
      await step(p, 3); await W(p, 'PV.state.check.state === "done"');
      await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(200);
      await step(p, 5); await p.type('#iid', 'coord-01'); await W(p, 'PV.state.stretchState === "done"');
      await E(p, 'window.__dl = []; PV.download = (name, text) => window.__dl.push({name, text})');
      await p.click('#psave'); await sleep(200);
      const proj = JSON.parse(await E(p, 'window.__dl[0].text'));
      fs.writeFileSync(DIR + '/project_fill.json', JSON.stringify(asSent(proj), null, 2));
      check((await E(p, '(document.getElementById("startBtn") || {}).disabled')) === false, 'a warning does not hold labelling back');
      await p.click('#startBtn'); await W(p, 'document.getElementById("s-label").classList.contains("on") && document.querySelector(".chip canvas")', 30000).catch(() => {});
      /* every point: the line is there exactly where the tile of the point is of the other date */
      const seen = {}, esri = {};
      const n = await E(p, 'PV.state.order.length');
      for (let i = 0; i < n; i++) {
        await E(p, (k) => { PV.state.I = k; return PV._test.showPoint(); }, i); await sleep(120);
        const r = await E(p, () => { const S = PV.state, id = S.order[S.I], e = document.getElementById('tileNote'), ref = document.querySelector('.mlab.ref'); return [id, e ? e.textContent : '', ref ? (/Your image: ([^P]+?)(Powered|$)/.exec(ref.innerText.replace(/\s+/g, ' ')) || [])[1] : null]; });
        seen[r[0]] = r[1]; esri[r[0]] = (r[2] || '').trim();
        if (r[0] === 'p-other') await shot(p, '3_label_other_date');
      }
      const OTHER = 'The image at this point is of 10 Oct 2025. The rest of the image is of 8 Oct 2025.';
      check(seen['p-other'] === OTHER && seen['p-other2'] === OTHER && seen['p-hole'] === OTHER, 'a point on the tile of the other date, and one in a hole filled from it, show that date: "' + seen['p-hole'] + '"');
      check(seen['p-main'] === '' && seen['p-main2'] === '' && seen['p-main3'] === '', 'a point on the tile of the day shows no line');
      check(esri['p-other'] === '10 Oct 2025' && esri['p-hole'] === '10 Oct 2025' && esri['p-main'] === '8 Oct 2025', 'the date of "Your image" beside Esri World Imagery is the one of the tile of the point: ' + JSON.stringify(esri));
      /* GeoTIFF copies of the image, for the interpreter below: as the page writes it, and as a version before 0.7.0 would have (without the tile of every pixel) */
      const b64 = (keep) => E(p, async (k) => { const R = PV.state.R, m = R.mosaic; if (!k) R.mosaic = null; const o = await PV.tiffwrite.write(R, {}); R.mosaic = m; const u = new Uint8Array(await o.blob.arrayBuffer()); let t = ''; for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(t); }, keep);
      fs.writeFileSync(DIR + '/copy_fill.tif', Buffer.from(await b64(true), 'base64')); fs.writeFileSync(DIR + '/copy_fill_plain.tif', Buffer.from(await b64(false), 'base64'));
      check(fs.readFileSync(DIR + '/copy_fill.tif').includes('<Item name="TILES">S2B_T35SMD_20251008T091031_L2A (8 Oct 2025), S2A_T35SLD_20251010T090719_L2A (10 Oct 2025)</Item>'), 'the metadata of the copy that other software reads (GDAL, QGIS) names every tile with its date');
      const rec = JSON.parse(await E(p, 'PV._test.recordJson()')), rt = rec.project.raster.source.mosaic.tiles;
      check(rt.length === 2 && rt[0].datetime.slice(0, 10) === '2025-10-08' && rt[1].datetime.slice(0, 10) === '2025-10-10' && rt[1].other_date === true && rt[0].pixels === ex.counts[0] && rt[1].pixels === ex.counts[1], 'the record names both tiles with their dates and their pixels: ' + rt.map((t) => t.item.slice(0, 19) + ' ' + t.pixels).join(', '));
      await p.close();
      /* the interpreter: the card says it, the same pixels, the same line at the same points */
      p = await openPage(null, true); await p.reload();
      await (await p.$('#projFile')).uploadFile(DIR + '/project_fill.json'); await W(p, 'document.getElementById("s-setup").classList.contains("on")');
      const card = await E(p, '(document.getElementById("stacLoad") || {}).innerText');
      check(/Sentinel-2B, 8 Oct 2025, 2 tiles, part of it of 10 Oct 2025, 4 bands/.test(card || ''), 'interpreter: the card says that a part is of another date: ' + JSON.stringify((card || '').replace(/\s+/g, ' ').slice(0, 140)));
      await p.click('#stacLoadGo'); await W(p, 'PV.state.R || document.getElementById("stacLoadMsg")');
      const im2 = await image(p);
      check(!!im2 && im2.sha === im.sha && im2.idx === im.idx, 'the interpreter gets the same pixels and the same tiles');
      await p.close();
      /* a GeoTIFF copy as the image of the project: the same pixels, and the tile of every pixel is in the copy */
      const copyAt = async (file) => {
        const q = await openPage(null, true); await q.reload();
        await (await q.$('#projFile')).uploadFile(DIR + '/project_fill.json'); await W(q, 'document.getElementById("s-setup").classList.contains("on")');
        await (await q.$('#rfile')).uploadFile(DIR + '/' + file); await W(q, 'PV.state.R && !PV.state.reading && !PV.state.R.virtual', 60000).catch(() => {}); await sleep(300);
        const out = await E(q, ([ox, oy]) => { const R = PV.state.R; if (!R) return null; const at = (x, y) => PV.vraster.pointNote(R, Math.floor((x - R.origin[0]) / R.px), Math.floor((R.origin[1] - y) / R.px));
          return { copy: !!R.copyOf, mosaic: !!R.mosaic, water: !!R.water, other: at(457205, 4334005), hole: at(ox + 58305, oy - 66105), main: at(460005, 4334005), card: !!document.getElementById('stacLoad') }; }, [OX, OY]);
        out.ck = await ledger(q);
        await q.close();
        return out;
      };
      const cp = await copyAt('copy_fill.tif');
      check(!!cp && cp.copy && !cp.card && cp.ck.some((l) => /^pass: Copy of the project image/.test(l)) && cp.water, 'a GeoTIFF copy of the image is taken as the image of the project (the same pixels), with its water mask');
      check(!!cp && cp.mosaic && cp.other === OTHER && cp.hole === OTHER && cp.main === '' && cp.ck.some((l) => /^warn: Part of the image is of another date .*The labelling screen shows the date at every point there\./.test(l)), 'the copy keeps the tile of every pixel: the same line at the same points');
      const old = await copyAt('copy_fill_plain.tif'), WORDS = 'Parts of this image are of 10 Oct 2025, the rest of 8 Oct 2025. This copy of the image does not keep which part a point is on.';
      check(!!old && old.copy && !old.mosaic && old.other === WORDS && old.main === WORDS && old.ck.some((l) => /^warn: Part of the image is of another date .*This copy of the image does not keep which part a point is on\./.test(l)), 'a copy without it says in words that parts are of another date: "' + (old && old.main) + '"');
    }

    if (part(4)) {
      console.log('--- 4. a tile in the next UTM zone, tiles that do not fit together, Landsat');
      p = await coordinator(true, null);
      await openPanel(p); await setBox(p); mock.search = 'zones'; await find(p);
      const c4 = await cards(p);
      check(c4.length === 1 && /S2A_T35SMD_20251010T090719_L2A \+ S2A_T34SGJ_20251010T090719_L2A/.test(c4[0].id) && /2 tiles of this day/.test(c4[0].text), 'tiles of two UTM zones of one day make one image: "' + (c4[0] || {}).text + '"');
      await pick(p, /^S2A_T35SMD/); await ticks(p, ['Blue', 'Red', 'Red edge 1', 'NIR']);
      await useImage(p);
      const sel = [BANDS[0], BANDS[2], BANDS[3], BANDS[6]];
      const im = await image(p), ex = expected(['E', 'Z'], sel, im ? im.grid : { width: 1, height: 1, pixel: 10, origin: [0, 0] });
      check(!!im && im.grid.crs === 'EPSG:32635' && im.mosaic.tiles[1].crs === 'EPSG:32634' && im.mosaic.tiles[1].pixels === ex.counts[1] && ex.counts[1] > 50000, 'the grid is the one of the first tile (UTM 35N); ' + (im ? im.mosaic.tiles[1].pixels : 0) + ' pixels come from the tile of UTM 34N');
      check(!!im && im.sha === contentSha(ex.arrays) && same(Buffer.from(im.idx, 'base64'), ex.idx), 'every pixel of it is the source pixel its centre falls in (exact transform, 10 m and 20 m bands): the checksum is the one worked out here with proj4');
      check(!!im && !!im.water && same(Buffer.from(im.water.full, 'base64'), ex.water), 'the water mask follows the tile of the other zone too');
      const ck = await ledger(p);
      check(ck.some((l) => /Image made of 2 tiles .*Tiles of another UTM zone are put on the grid of the first by nearest neighbour\./.test(l)), 'the checks say how the tile of the other zone was put on the grid');
      await shot(p, '4_zones');
      /* values stored another way: refused with the reason */
      await openPanel(p); await setBox(p); mock.search = 'values'; await find(p); await pick(p, /^S2A_T35SMD/); await useImage(p);
      check((await msg(p)) === 'The tiles of this image do not store their values in the same way (two tiles of 10 Oct 2025 come from two versions of the processing), so they cannot be put together. Pick another image.', 'tiles with another offset are not put together, and the date reads as on the rest of the page: "' + (await msg(p)) + '"');
      /* the wording of the refusal alone, with the files of the mock: tiles of two days, and a band with another pixel size */
      const refuse = await E(p, async () => {
        const U = PV.stacState, s = PV.stac.source('s2'), it = U.res.items.find((x) => x.tiles), out = {};
        const two = Object.assign({}, it, { tiles: it.tiles.map((t, k) => (k ? Object.assign({}, t, { date: '2025-10-08' }) : t)) });
        try { await PV.vraster.plan(s, two, s.bands.filter((b) => b.rec), U.res.area, {}); out.days = 'no refusal'; } catch (e) { out.days = (e && e.userMsg) || String(e); }
        /* the Red edge 1 band of the second tile answered by a 10 m file */
        const f2 = JSON.parse(JSON.stringify(it.tiles[1].f)); f2.assets.rededge1.href = f2.assets.blue.href;
        for (const a of Object.keys(f2.assets)) { const rb = f2.assets[a]['raster:bands']; if (rb && rb[0].offset != null) rb[0].offset = -0.1; }   // its values stored as the first tile stores them
        const px = Object.assign({}, it, { tiles: [it.tiles[0], Object.assign({}, it.tiles[1], { f: f2 })] });
        try { await PV.vraster.plan(s, px, s.bands.filter((b) => b.rec), U.res.area, {}); out.px = 'no refusal'; } catch (e) { out.px = (e && e.userMsg) || String(e); }
        return out;
      });
      check(refuse.days === 'The tiles of this image do not store their values in the same way (the tiles of 8 Oct 2025 and of 10 Oct 2025 come from two versions of the processing), so they cannot be put together. Pick another image.', 'tiles of two days: both dates are named: "' + refuse.days + '"');
      check(refuse.px === 'The tiles of this image do not have the same pixel size in band RedEdge1, so they cannot be put together. Pick another image.', 'a band with another pixel size in one tile is refused for that reason, not for the versions of the processing: "' + refuse.px + '"');
      /* a tile without the quality file: the image opens, without a water mask for anyone */
      await p.click('#stacBack1'); await sleep(150); mock.search = 'noscl'; await find(p); await pick(p, /^S2A_T35SMD/); await ticks(p, ['Blue', 'Green', 'Red', 'NIR']); await useImage(p);
      const im3 = await image(p);
      check(!!im3 && !im3.water && im3.water_mask && im3.water_mask.sha256 === null, 'a tile without the quality file: the image opens and nobody gets a water mask of a part of it');
      /* Landsat from Planetary Computer: two scenes of one path, signed addresses */
      await openPanel(p); await setBox(p); await p.select('#stacSrc', 'landsat'); await sleep(150); mock.tokens = 0; mock.log = [];
      await find(p);
      const cl = await cards(p);
      check(cl.length === 1 && /LC09_L2SP_181033_20251002_02_T1 \+ LC09_L2SP_181034_20251002_02_T1|LC09_L2SP_181034_20251002_02_T1 \+ LC09_L2SP_181033_20251002_02_T1/.test(cl[0].id) && /Landsat 9 2 tiles of this day$/.test(cl[0].text), 'Landsat: two scenes of one path and day make one image: "' + (cl[0] || {}).text + '"');
      await p.click('.scard'); await sleep(200); await useImage(p);
      const L = await image(p);
      const order = L ? L.mosaic.tiles.map((t) => (/181033/.test(t.item) ? 'N' : 'S')) : [];
      const exL = (() => {
        if (!L) return null;
        const g = L.grid, Wd = g.width, Hd = g.height, arr = [0, 1, 2, 3, 4, 5].map(() => new Uint16Array(Wd * Hd)), cnt = [0, 0];
        for (let j = 0; j < Hd; j++) for (let i = 0; i < Wd; i++) {
          const x = g.origin[0] + (i + 0.5) * 30, y = g.origin[1] - (j + 0.5) * 30;
          for (let t = 0; t < order.length; t++) { const T = LS[order[t]], c = Math.floor((x - T.x0) / 30), r = Math.floor((T.y0 - y) / 30); if (!lsValue(order[t], 0, c, r)) continue; cnt[t]++; for (let b = 0; b < 6; b++) arr[b][j * Wd + i] = lsValue(order[t], b, c, r); break; }
        }
        return { sha: contentSha(arr), cnt };
      })();
      check(!!L && L.name === 'Landsat 9 2025-10-02, 2 tiles (6 bands)' && L.sha === exL.sha && L.mosaic.tiles[0].pixels === exL.cnt[0] && L.mosaic.tiles[1].pixels === exL.cnt[1] && L.mosaic.tiles.every((t) => t.hrefs.every((h) => !h.includes('?'))), 'Landsat opens with every pixel by the rule, plain addresses kept: ' + (L ? L.name + ', ' + L.mosaic.tiles.map((t) => t.pixels).join(' + ') + ' pixels' : await msg(p)));
      check(!!L && !!L.water && mock.tokens >= 1 && !(await E(p, 'JSON.stringify(localStorage).includes("sig=") || JSON.stringify(sessionStorage).includes("sig=")')), 'its water mask (QA_PIXEL of each scene) is read with a token that is never stored');
      /* Sentinel-2 from Planetary Computer: the same two tiles give the same pixels as from Earth Search */
      await openPanel(p); await setBox(p); await p.select('#stacSrc', 's2pc'); await sleep(150); mock.tokens = 0;
      await find(p);
      const cp = await cards(p);
      check(cp.length === 1 && /T35SMD_20251010T124811 \+ S2A_MSIL2A_20251010T090719_R050_T35SLD/.test(cp[0].id) && /2 tiles of this day$/.test(cp[0].text), 'Sentinel-2 of Planetary Computer: two tiles of one day make one image: "' + (cp[0] || {}).text + '"');
      await p.click('.scard'); await sleep(200); await useImage(p);
      const P2 = await image(p), exP = expected(['E', 'W'], SEL10, P2 ? P2.grid : { width: 1, height: 1, pixel: 10, origin: [0, 0] });
      check(!!P2 && P2.name === 'Sentinel-2A 2025-10-10, 2 tiles (10 bands)' && P2.sha === contentSha(exP.arrays) && same(Buffer.from(P2.idx, 'base64'), exP.idx) && !!P2.water && same(Buffer.from(P2.water.full, 'base64'), exP.water) && mock.tokens >= 1,
        'it opens with every pixel and the water mask by the rule, read with signed addresses: ' + (P2 ? P2.name : await msg(p)));
      const pv = await E(p, '(() => { const s = PV.state.R.source; return { from: s.values && s.values.values_from, b: s.bands[0].scale + " " + s.bands[0].offset, plain: s.mosaic.tiles.every((t) => t.hrefs.every((h) => !h.includes("?"))) }; })()');
      check(pv.from === 'processing baseline' && pv.b === '0.0001 -0.1' && pv.plain, 'the scale and offset of its bands are the same for both tiles (' + pv.from + ': ' + pv.b + '), and the block keeps plain addresses');
      await p.close();
      mock.search = 'normal';
    }

    if (part(5)) {
      console.log('--- 5. a whole island: what limits it, and the choices that fit');
      /* the box of the whole of Lesvos around its points, as the user had it: 68 x 51 km */
      const LESVOS = [25.80, 38.93, 26.65, 39.42];
      const real = JSON.parse(fs.readFileSync(ROOT + '/tests/mosaic_lesvos_search.json', 'utf8'));
      /* the real footprints with the band assets of the mock catalogue (no file is read in this part) */
      IT.L1 = s2item('S2A_T35SMD_20250712T090443_L2A', '2025-07-12', '09:09:46.000', 'sentinel-2a', 0.8, real.features.find((f) => f.id === 'S2A_T35SMD_20250712T090443_L2A').geometry, 'E');
      IT.L2 = s2item('S2A_T35SLD_20250712T090443_L2A', '2025-07-12', '09:09:50.000', 'sentinel-2a', 0.0, real.features.find((f) => f.id === 'S2A_T35SLD_20250712T090443_L2A').geometry, 'W');
      for (const k of ['L1', 'L2']) for (const [a, px] of BANDS) IT[k].assets[a]['proj:transform'] = [px, 0, k === 'L1' ? 399960 : 300000, 0, -px, 4400040];
      SEARCH.lesvos = ['L1', 'L2'];
      for (const [budget, name] of [[160e6, 'a computer whose memory the browser does not report, or under 8 GB'], [400e6, 'a computer with 8 GB'], [900e6, 'a computer with 16 GB or more']]) {
        p = await coordinator(true, null, budget);
        await openPanel(p); await setBox(p, LESVOS);
        const t = await E(p, 'document.getElementById("stacAreaTxt").textContent');
        const rec = budget === 160e6 ? '800' : '2,000';
        if (budget === 900e6) {                                               // all ten bands of the whole island fit
          check(/^Your area: 73 × 54 km, 3,9\d\d km²\. Sentinel-2 with 10 bands at 10 m fits up to about 4,500 km²\.$/.test(t), name + ': the area fits with all bands: "' + t + '"');
          mock.search = 'lesvos'; await find(p); await p.click('.scard'); await sleep(250);
          const s9 = await E(p, () => ({ msg: document.getElementById('stacMsg').textContent, use: document.getElementById('stacUse').disabled, fit: document.querySelectorAll('#stacFit [data-fit]').length, est: document.getElementById('stacEst').textContent }));
          check(s9.msg === '' && !s9.use && s9.fit === 0 && /^About [\d,]+ MB to download, 1,1\d\d MB in memory\. 7390 × 5502 pixels at 10 m, from 2 tiles\. An image of this size needs a computer with 16 GB of memory or more, also for every interpreter who loads it\.$/.test(s9.est), 'ten bands at 10 m can be used, and the page says what computer they need: "' + s9.est + '"');
          await p.close(); continue;
        }
        check(new RegExp('^Your area: 73 × 54 km, 3,9\\d\\d km²\\. Sentinel-2 with 10 bands at 10 m fits up to about ' + rec + ' km²: with fewer bands or larger pixels your area fits\\. The page offers what fits after you pick an image\\.$').test(t), name + ': the panel says before the search that the area needs fewer bands or larger pixels: "' + t + '"');
        mock.search = 'lesvos'; mock.log = []; await find(p);
        const cs = await cards(p);
        check(cs.length === 1 && /2 tiles of this day/.test(cs[0].text) && /covers all of your area/.test(cs[0].text), 'the search is not refused any more, and the whole island is one image of two tiles: "' + (cs[0] || {}).text + '"');
        await p.click('.scard'); await sleep(250);
        const st = await E(p, () => ({ msg: document.getElementById('stacMsg').textContent, use: document.getElementById('stacUse').disabled, fit: [...document.querySelectorAll('#stacFit [data-fit]')].map((b) => b.textContent), est: document.getElementById('stacEst').textContent }));
        const mbOf = (t) => +(String(t || '').replace(/,/g, '').match(/(\d+) MB/g) || []).map((x) => parseInt(x, 10)).pop();
        const need = +((/need about ([\d,]+) MB/.exec(st.msg) || [])[1] || '').replace(/,/g, ''), hold = +((/holds up to about ([\d,]+) MB/.exec(st.msg) || [])[1] || '').replace(/,/g, '');
        check(/^Your area is 73 × 54 km: 10 bands at 10 m need about [\d,]+ MB of memory, and the page holds up to about [\d,]+ MB on this computer\.$/.test(st.msg) && st.use && need > hold && hold > budget / 1e6, 'ten bands at 10 m: the page says what they need and what it holds, and Use this image waits: "' + st.msg + '"');
        /* one measure on screen: what the image takes with its overviews and its water mask. No choice offered as fitting is larger than the limit just said */
        check(st.fit.length >= 1 && st.fit.every((x) => mbOf(x) <= hold), 'every choice offered as fitting is under the limit the line above it says (' + hold + ' MB): ' + st.fit.map(mbOf).join(', ') + ' MB');
        if (budget === 160e6) check(st.fit.length >= 1 && st.fit.every((x) => /at 20 m, \d+ MB$/.test(x)) && /^True colour and near infrared at 20 m, \d+ MB$/.test(st.fit[0]) && st.fit.some((x) => /^True colour at 20 m/.test(x)), 'what fits in 160 MB, each with its size: ' + JSON.stringify(st.fit));
        else check(st.fit.length >= 3 && st.fit.some((x) => /^10 bands at 20 m, \d+ MB$/.test(x)) && /^True colour and near infrared at 10 m, \d+ MB$/.test(st.fit[0]) && st.fit.some((x) => /^True colour at 10 m, \d+ MB$/.test(x)), 'what fits in 400 MB, each with its size: ' + JSON.stringify(st.fit));
        const every = await E(p, '(document.getElementById("stacFitAll") || {}).textContent');
        check(every === 'For the interpreters: with 10 bands at 10 m any computer opens about 800 km², one with 8 GB of memory about 2,000 km², one with 16 GB about 4,500 km² (the last two in Edge or Chrome). A GeoTIFF copy of the image ("Save a copy as GeoTIFF" in step 1) opens on any computer, whatever its size: the page reads it piece by piece.', 'and what every other computer opens: "' + every + '"');
        /* every choice offered fits, with the size it names */
        const all = await E(p, () => PV.stacState.fitList.map((c) => { const s = PV.stac.source('s2'), e = PV.vraster.estimate(s, PV.stacState.item, c.idx.map((i) => s.bands[i]), PV.stacState.res.area, c.pixel); return { text: c.text, fits: e.fits, mb: Math.round((e.mem + e.mask) * 1.33 / 1e6), W: e.W, H: e.H }; }));
        check(all.every((c) => c.fits && new RegExp(', ' + c.mb.toLocaleString('en') + ' MB$').test(c.text)), 'every choice fits, and its size is the one the estimate gives: ' + all.map((c) => c.mb + ' MB').join(', '));
        await shot(p, '5_fits_' + (budget / 1e6));
        await E(p, () => [...document.querySelectorAll('#stacFit [data-fit]')].find((b) => /at 20 m/.test(b.textContent)).click()); await sleep(250);
        const after = await E(p, () => ({ msg: document.getElementById('stacMsg').textContent, use: document.getElementById('stacUse').disabled, est: document.getElementById('stacEst').textContent, fit: document.querySelectorAll('#stacFit [data-fit]').length, px: (document.getElementById('stacPx') || {}).value, n: [...document.querySelectorAll('[data-b]')].filter((c) => c.checked).length }));
        check(after.msg === '' && !after.use && after.fit === 0 && /^About [\d,]+ MB to download, [\d,]+ MB in memory\. [\d,]+ × [\d,]+ pixels at 20 m, from 2 tiles\./.test(after.est) && after.px === '20', 'one press sets the bands and the pixel size, and the sizes are shown before the download: "' + after.est + '"');
        const pressed = st.fit.find((x) => /at 20 m/.test(x));
        check(mbOf(pressed) === +((/, ([\d,]+) MB in memory/.exec(after.est) || [])[1] || '').replace(/,/g, '') && (await E(p, '!!(document.getElementById("stacOpts") || {}).open')), 'the size line says the size the button said (' + mbOf(pressed) + ' MB), and the pixel size chosen is on screen under More options');
        check(budget === 160e6 ? !/8 GB/.test(after.est) : /An image of this size needs a computer with 8 GB of memory or more, also for every interpreter who loads it\.$/.test(after.est), budget === 160e6 ? 'no line about memory for an image of the usual size' : 'an image above the usual size says that every interpreter needs 8 GB too');
        check(mock.log.filter((l) => /\.tif$/.test(l)).length === 0, 'nothing of an image is read before Use this image');
        await p.close();
      }
      /* an area nothing fits: said before the search, with what the page holds at least */
      p = await coordinator(true, null);
      await openPanel(p); await setBox(p, [24.0, 37.5, 27.5, 40.0]); mock.log = [];
      await p.click('#stacFind'); await sleep(250);
      check(/^Your area is 30\d × 276 km, [\d,]+ km²\. With 3 bands at 20 m, the least this panel offers, the page can hold about 10,660 km²\. Draw a smaller area\.$/.test(await msg(p)) && mock.log.length === 0, 'an area that nothing fits is refused before the search, with the reason: "' + (await msg(p)) + '"');
      /* an area far over the limit that the search may take (few bands at 20 m would fit), and no image covers: its size is said first */
      await setBox(p, [25.9, 38.9, 26.9, 39.4]); mock.search = 'normal'; await find(p); const far = await msg(p);
      check(/^Your area is far too large: 86 × 55 km, 4,7\d\d km²\. Sentinel-2 with 10 bands at 10 m fits up to about 800 km²\. Draw a smaller area, or show the images that cover part of it\.$/.test(far) && (await E(p, '!!document.getElementById("stacPart")')), 'an area far over the limit that no image covers: "' + far + '"');
      /* the budget of the page follows the memory the browser reports */
      const bud = await E(p, () => { const keep = PV.vraster._budget; PV.vraster._budget = 0; const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'deviceMemory'); const out = {};
        for (const m of [undefined, 2, 4, 8, 16, 32]) { Object.defineProperty(navigator, 'deviceMemory', { value: m, configurable: true }); out[String(m)] = PV.vraster.budget() / 1e6 + '/' + PV.vraster.loadLimit() / 1e6; }
        delete navigator.deviceMemory; if (d) Object.defineProperty(Navigator.prototype, 'deviceMemory', d); PV.vraster._budget = keep; return out; });
      check(bud.undefined === '160/400' && bud['2'] === '160/160' && bud['4'] === '160/160' && bud['8'] === '400/400' && bud['16'] === '900/900' && bud['32'] === '900/900', 'the memory for a new image, and for the image of a project, by what the browser reports of the computer (MB): ' + JSON.stringify(bud));
      /* an interpreter in a browser that does not report the memory (Firefox, Safari), with a project image made on a large
         computer: the sentence says that the browser is silent, not that the computer is too small. Nothing is read */
      mock.log = [];
      const silent = await E(p, async () => {
        const keep = PV.vraster._budget; PV.vraster._budget = 0; const d = Object.getOwnPropertyDescriptor(Navigator.prototype, 'deviceMemory'), s = PV.stac.source('s2'), out = {};
        const blk = { kind: 'stac', api: s.api, collection: s.collection, grid: { crs: 'EPSG:32635', origin: [399960, 4400040], pixel: 10, width: 7390, height: 5502 }, bands: Array.from({ length: 10 }, (_, i) => ({ name: 'b' + i, href: 'https://e84-mock.s3.us-west-2.amazonaws.com/none/b' + i + '.tif' })) };
        for (const m of [undefined, 8]) { Object.defineProperty(navigator, 'deviceMemory', { value: m, configurable: true }); try { await PV.vraster.build(blk); out[String(m)] = 'read'; } catch (e) { out[String(m)] = (e && e.code) + ': ' + ((e && e.userMsg) || e); } out['where' + m] = PV.vraster.where(); }
        delete navigator.deviceMemory; if (d) Object.defineProperty(Navigator.prototype, 'deviceMemory', d); PV.vraster._budget = keep; return out;
      });
      check(silent.undefined === 'room: This image needs about 1,082 MB of memory, and this browser does not tell the page how much memory the computer has, so the page loads images up to 532 MB here. On a computer with 16 GB of memory or more, Chrome or Edge loads it.' && silent.whereundefined === 'in this browser' && mock.log.length === 0,
        'a browser that does not report the memory: "' + silent.undefined + '"');
      check(silent['8'] === 'room: This image needs about 1,082 MB of memory, more than this computer has for it (the page uses up to 532 MB here). It needs a computer with 16 GB of memory or more.' && silent.where8 === 'on this computer', 'a browser that reports 8 GB says it of the computer: "' + silent['8'] + '"');
      await p.close();
      mock.search = 'normal';
    }

    if (part(6)) {
      console.log('--- 6. Share and the report line with an image of several tiles');
      p = await openPage(null, true); await p.reload();
      const pr = JSON.parse(fs.readFileSync(DIR + '/project_fill.json', 'utf8'));
      const sh = await E(p, async ([proj, pts]) => {
        const out = {};
        const obj = { kind: 'point-verification-share', v: 1, version: PV.VERSION, project: Object.assign({}, proj, { for_role: 'interpreter' }), points: { name: proj.points.name, text: pts }, image: { kind: 'catalogue' } };
        delete obj.project.made_by;
        try { const code = await PV.share.code(obj); out.len = code.length; const back = await PV.share.read(code); out.same = JSON.stringify(back.project.raster.source.mosaic) === JSON.stringify(proj.raster.source.mosaic); } catch (e) { out.err = String((e && e.userMsg) || e); }
        try { await PV.share.check(obj); out.ok = true; } catch (e) { out.check = String((e && e.userMsg) || e); }
        return out;
      }, [pr, fs.readFileSync(PTS, 'utf8')]);
      check(sh.same === true && sh.len < 8000, 'a Share link holds the tiles of the image and comes back whole (' + sh.len + ' characters of at most 8,000)' + (sh.err ? ': ' + sh.err : ''));
      check(sh.ok === true, 'the checks of a shared project pass with the tiles in it' + (sh.check ? ': ' + sh.check : ''));
      await p.close();
      /* the line of the report about the imagery */
      p = await openPage('file:///' + ROOT + '/compare.html', true);
      const line = await E(p, (proj) => PV.report.imageryText(proj.raster), pr);
      check(/^Sentinel-2 L2A Collection 1, tiles S2B_T35SMD_20251008T091031_L2A \(8 Oct 2025\), S2A_T35SLD_20251010T090719_L2A \(10 Oct 2025\), Earth Search \(Element 84\); 4 bands at 10 m; pixel checksum [0-9a-f]{12}$/.test(line), 'the report names every tile with its date: "' + line + '"');
      const one = await E(p, (proj) => { const r = JSON.parse(JSON.stringify(proj.raster)); delete r.source.mosaic; return PV.report.imageryText(r); }, pr);
      check(/^Sentinel-2 L2A Collection 1, item S2B_T35SMD_20251008T091031_L2A, 8 Oct 2025, Earth Search \(Element 84\); 4 bands at 10 m; pixel checksum/.test(one), 'and an image of one scene reads as before: "' + one.slice(0, 110) + '"');
      await p.close();
    }

    if (part(7)) {
      console.log('--- 7. a reload keeps the panel, and the map goes to the points');
      /* nothing else open: the panel, its area and its choices are back after a reload */
      p = await coordinator(true, null); mock.log = [];
      await openPanel(p); await setBox(p);
      await E(p, () => { const a = document.getElementById('stacCloud'); a.value = '30'; a.dispatchEvent(new Event('change')); });
      await p.select('#stacSrc', 's2pc'); await sleep(150);
      await E(p, 'PV.stacState.mv.map.setView([39.15, 26.52], 12, {animate:false})'); await sleep(250);
      const before = await E(p, () => { const U = PV.stacState; return { src: U.src, box: U.box, from: U.from, to: U.to, cloud: U.maxCloud, c: U.mv.map.getCenter(), z: U.mv.map.getZoom(), txt: document.getElementById('stacAreaTxt').textContent }; });
      await p.reload(); await W(p, 'document.readyState === "complete"'); await sleep(700);
      await E(p, () => { PV.vraster._budget = 160e6; if (document.getElementById('stacPanel')) PV.stacpanel._paint(); });
      const after = await E(p, () => { const U = PV.stacState, pn = document.getElementById('stacPanel'); return { panel: !!pn && pn.offsetParent !== null, step: document.getElementById('s-setup').classList.contains('on'), src: (document.getElementById('stacSrc') || {}).value, box: U.box, from: (document.getElementById('stacFrom') || {}).value, to: (document.getElementById('stacTo') || {}).value, cloud: (document.getElementById('stacCloud') || {}).value, mode: U.areaMode, c: U.mv && U.mv.map.getCenter(), z: U.mv && U.mv.map.getZoom(), txt: (document.getElementById('stacAreaTxt') || {}).textContent, rect: !!U.layers.box }; });
      check(after.panel && after.step, 'after a reload the Raster step and the panel "Find imagery" are open again');
      check(after.src === 's2pc' && JSON.stringify(after.box) === JSON.stringify(before.box) && after.from === '2025-07-01' && after.to === '2025-10-15' && after.cloud === '30' && after.mode === 'draw' && after.rect && after.txt === before.txt, 'with the source, the dates, the clouds and the area that was drawn: "' + after.txt + '"');
      check(!!after.c && Math.abs(after.c.lat - before.c.lat) < 1e-3 && Math.abs(after.c.lng - before.c.lng) < 1e-3 && after.z === before.z, 'and its map shows the same place (zoom ' + after.z + ', centre within a pixel)');
      check(mock.log.filter((l) => /search|\.tif$/.test(l)).length === 0, 'the reload asks nothing of the catalogue');
      await shot(p, '7_after_reload');
      /* closed before the reload: it stays closed, and the choices are there when it is opened */
      await p.click('#stacClose'); await sleep(200);
      await p.reload(); await W(p, 'document.readyState === "complete"'); await sleep(500);
      const closed = await E(p, '({ start: document.getElementById("s-start").classList.contains("on"), panel: !!document.getElementById("stacPanel") })');
      await p.click('#pathCoord'); await sleep(200); await openPanel(p);
      const again = await E(p, '({ src: document.getElementById("stacSrc").value, box: PV.stacState.box })');
      check(closed.start && !closed.panel && again.src === 's2pc' && JSON.stringify(again.box) === JSON.stringify(before.box), 'a panel that was closed stays closed after a reload (the start page as before), and opens with the choices as they were');
      /* a pixel size chosen for a large area (a press on a choice of "What fits"): after a reload it is still the choice,
         and it is on screen (More options open), never a hidden setting */
      await p.select('#stacSrc', 's2'); await sleep(150); await setBox(p); mock.search = 'day'; await find(p); await pick(p, /^S2A_T35SMD_20251010/);
      await E(p, () => { const U = PV.stacState; U.pixel = 20; U.optsOpen = false; PV.stacpanel._paint(); }); await sleep(150);
      await p.reload(); await W(p, 'document.readyState === "complete"'); await sleep(700);
      await E(p, () => { PV.vraster._budget = 160e6; });
      await find(p); await pick(p, /^S2A_T35SMD_20251010/);
      const px1 = await E(p, () => ({ nav: performance.getEntriesByType('navigation')[0].type, px: (document.getElementById('stacPx') || {}).value, open: !!(document.getElementById('stacOpts') || {}).open, est: document.getElementById('stacEst').textContent }));
      check(px1.nav === 'reload' && px1.px === '20' && px1.open && /pixels at 20 m, from 2 tiles\.$/.test(px1.est), 'after a reload the pixel size chosen before is kept and shown (More options open): "' + px1.est + '"');
      /* a new visit of the page in the same tab (a link, not a reload) is a new piece of work: nothing of the last one is
         chosen. With points open the panel starts around them, and an image is planned at its finest pixel */
      await p.goto('file:///' + ROOT + '/sample.html'); await sleep(300);
      await p.goto('file:///' + ROOT + '/index.html'); await sleep(500);
      const nv = await E(p, () => { const U = PV.stacState; return { nav: performance.getEntriesByType('navigation')[0].type, stored: !!sessionStorage.getItem('pv1:panel:stac'), panel: !!document.getElementById('stacPanel'), box: U.box, src: U.src, pixel: U.pixel, sel: U.sel, mode: U.areaMode, cloud: U.maxCloud }; });
      check(nv.nav === 'navigate' && nv.stored && !nv.panel && nv.box === null && nv.src === 's2' && nv.pixel === null && nv.sel === null && nv.mode === 'draw' && nv.cloud === 20, 'a new visit of the page in the same tab starts with the panel closed and nothing chosen: ' + JSON.stringify(nv));
      await E(p, () => { PV.vraster._budget = 160e6; });
      await p.click('#pathCoord'); await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built && PV.state.crsConfirmed'); await step(p, 0);
      await openPanel(p);
      const nv2 = await E(p, () => { const U = PV.stacState; return { mode: U.areaMode, ticked: document.querySelector('input[name=stacArea][value=points]').checked, box: U.box, z: U.mv.map.getZoom(), txt: document.getElementById('stacAreaTxt').textContent }; });
      check(nv2.mode === 'points' && nv2.ticked && nv2.box === null && nv2.z >= 10 && /^Your area: /.test(nv2.txt), 'with points open the panel of the new visit starts on "Around my points", at the points, with no box of the visit before: ' + JSON.stringify(nv2));
      await E(p, () => { const U = PV.stacState; U.from = '2025-07-01'; U.to = '2025-10-15'; PV.stacpanel._paint(); }); await find(p);
      if (await p.$('#stacPart')) { await p.click('#stacPart'); await sleep(200); }   // the area around the points, with its margin, is a little larger than the files of the test
      const cv = await cards(p);
      await pick(p, /^S2A_T35SMD_20251010/);
      const px2 = await E(p, () => ({ px: (document.getElementById('stacPx') || {}).value, open: !!(document.getElementById('stacOpts') || {}).open, est: document.getElementById('stacEst').textContent }));
      check(cv.length === 1 && /covers \d+ % of your area, all 6 points Sentinel-2A 2 tiles of this day$/.test(cv[0].text) && px2.px === '10' && !px2.open && /pixels at 10 m, from 2 tiles\.$/.test(px2.est), 'the search runs around the points (every point inside) and the image is planned at 10 m again: "' + (cv[0] || {}).text + '" / "' + px2.est + '"');
      mock.search = 'normal';
      await p.close();
      /* a new tab starts empty */
      p = await coordinator(true, null);
      check(await E(p, '!document.getElementById("stacPanel") && PV.stacState.box === null && PV.stacState.src === "s2"'), 'another tab starts with the panel closed and empty');
      /* the map goes to the points: the panel was opened on the whole world, the points come later, then "Around my points" */
      await openPanel(p);
      const world = await E(p, 'PV.stacState.mv.map.getZoom()');
      await p.click('#stacClose'); await sleep(150);
      await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built && PV.state.crsConfirmed'); await step(p, 0);
      await openPanel(p);
      if (!(await E(p, 'document.querySelector("input[name=stacArea][value=points]").checked'))) { await p.click('input[name=stacArea][value=points]'); await sleep(250); }
      const fitted = await E(p, () => { const U = PV.stacState, b = U.mv.map.getBounds(), a = PV.stacState.ctx && document.getElementById('stacAreaTxt').textContent; const S = PV.state, tr = PV.crs.transformer(S.pointsCrs, PV.crs.fromEpsg(4326)); const ll = S.built.pts.map((q) => tr(q.x, q.y)); return { z: U.mv.map.getZoom(), inside: ll.every((q) => b.contains([q[1], q[0]])), span: b.getEast() - b.getWest(), txt: a }; });
      check(world <= 3 && fitted.z >= 10 && fitted.inside && fitted.span < 0.5, 'with "Around my points" the map of the panel shows the area of the points (zoom ' + world + ' before, ' + fitted.z + ' now, ' + fitted.span.toFixed(2) + '° wide): "' + fitted.txt + '"');
      /* a box drawn by hand stays where the user left the map */
      await p.click('input[name=stacArea][value=draw]'); await sleep(200);
      await E(p, 'PV.stacState.mv.map.setView([39.3, 26.2], 9, {animate:false})'); await sleep(200);
      await p.click('input[name=stacArea][value=view]'); await sleep(200);
      const stay = await E(p, 'PV.stacState.mv.map.getZoom()');
      await p.click('input[name=stacArea][value=points]'); await sleep(250);
      const back = await E(p, 'PV.stacState.mv.map.getZoom()');
      check(stay === 9 && back >= 10, 'the view the user chose stays as it is, and choosing "Around my points" again goes back to the points (zoom ' + stay + ', then ' + back + ')');
      await shot(p, '7_map_at_points');
      /* with points open the setup is kept by the browser: after a reload "Continue setup" brings the points back, and the panel is open */
      await E(p, 'PV._test.saveSetup()');
      await p.reload(); await W(p, 'document.readyState === "complete"'); await sleep(600);
      const st = await E(p, '({ start: document.getElementById("s-start").classList.contains("on"), card: !!document.querySelector("#setupCard [data-setup-go]") })');
      check(st.start && st.card, 'with points open a reload shows the start page with the unfinished setup, as before');
      await p.click('#setupCard [data-setup-go]'); await W(p, 'document.getElementById("s-setup").classList.contains("on")'); await sleep(300);
      await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built && !PV.state.resume', 30000).catch(() => {}); await sleep(400);
      const cont = await E(p, () => { const U = PV.stacState, pn = document.getElementById('stacPanel'); return { step: PV.state.step, panel: !!pn && pn.offsetParent !== null, mode: U.areaMode, z: U.mv && U.mv.map.getZoom(), txt: (document.getElementById('stacAreaTxt') || {}).textContent }; });
      check(cont.step === 0 && cont.panel && cont.mode === 'points' && cont.z >= 10 && /^Your area: /.test(cont.txt || ''), 'when that setup goes on and its points are back, the Raster step shows the panel open again, around the points: "' + cont.txt + '"');
      await p.close();
    }

    if (part(8)) {
      console.log('--- 8. an image of one scene is read in strips too: the same pixels, never a whole band at once');
      p = await coordinator(true, null);
      await openPanel(p); await setBox(p); mock.search = 'normal'; await find(p);
      const one = await E(p, async () => {
        const U = PV.stacState, s = PV.stac.source('s2'), it = U.res.items.find((x) => /^S2C_T35SMD_20251005/.test(x.id)), out = [];
        const sets = [['10 bands at 10 m, the 20 m bands by nearest', s.bands.filter((b) => b.rec), null, 'nearest'], ['4 bands at 20 m, the 10 m bands by their mean', s.bands.filter((b) => ['Blue', 'Red', 'RedEdge1', 'NIR'].includes(b.name)), 20, 'nearest'], ['10 bands at 10 m, the 20 m bands smoothed', s.bands.filter((b) => b.rec), null, 'bilinear']];
        for (const [label, sel, pixel, rs] of sets) {
          const blk = await PV.vraster.plan(s, it, sel, U.res.area, { pixel, resampling: rs }), runs = [];
          for (const sz of [0, 45000, 1]) {
            PV.vraster._strip = sz; PV.vraster._reads = []; const f = [], t = new Set();
            const R = await PV.vraster.build(JSON.parse(JSON.stringify(blk)), { onProgress: (m, q) => { f.push(q); t.add(m); } });
            runs.push({ steps: f.length, up: f.every((q, i) => !i || q >= f[i - 1] - 1e-9) && f.every((q) => q >= 0.25 && q <= 1), end: Math.max.apply(null, f.filter((q) => q < 0.9 + 1e-9)), said: Array.from(t).filter((m) => /^Reading band/.test(m)).join('|'), sz, sha: R.contentSha, water: R.water ? R.water.masks[0].sha256 : '', n: PV.vraster._reads.length, max: Math.max.apply(null, PV.vraster._reads) });
          }
          PV.vraster._strip = 0; PV.vraster._reads = null;
          out.push({ label, tiles: !!blk.mosaic, grid: blk.grid, rs: blk.resampling, ds: blk.downsampling, nb: sel.length, runs });
        }
        return out;
      });
      const g8 = one[0].grid, px8 = g8.width * g8.height, ex8 = expected(['C'], SEL10, g8);
      check(!one[0].tiles && one[0].runs[0].sha === contentSha(ex8.arrays) && one[0].runs[0].water === waterSha(ex8.water, g8.width, g8.height), 'one scene, read in one piece: every pixel of the 10 bands and the water mask as worked out here (' + g8.width + ' × ' + g8.height + ')');
      for (const c of one) {
        const r0 = c.runs[0], r1 = c.runs[2];
        check(c.runs.every((r) => r.sha === r0.sha && r.water === r0.water), c.label + ' (' + c.rs + '/' + c.ds + '): the same pixels and water mask in one piece and in strips of rows');
        check(c.runs.every((r) => r.up && Math.abs(r.end - 0.9) < 1e-6 && r.said === Array.from({ length: c.nb }, (_, i) => 'Reading band ' + (i + 1) + ' of ' + c.nb).join('|')) && r1.steps > r0.steps, '   the progress only goes up, by the strips read (' + r1.steps + ' steps, ' + r0.steps + ' in one piece), to the end of the reading');
        check(r0.n === c.nb && r1.n > 4 * c.nb && (c.rs === 'bilinear' ? r1.n > r0.n + 100 : r1.max * 8 < r0.max), '   read as ' + r0.n + ' windows in one piece (one per band, the largest of ' + r0.max + ' pixels of its file), ' + r1.n + ' in the smallest strips' + (c.rs === 'bilinear' ? ' (the smoothed bands stay in one piece)' : ', the largest of ' + r1.max + ' pixels'));
      }
      /* a band kept from a choice that failed does not stay in memory when another choice is read */
      const keptN = await E(p, async () => {
        const U = PV.stacState, s = PV.stac.source('s2'), it = U.res.items.find((x) => /^S2C_T35SMD_20251005/.test(x.id));
        const blk = await PV.vraster.plan(s, it, s.bands.filter((b) => b.rec), U.res.area, {});
        const bad = JSON.parse(JSON.stringify(blk)); bad.bands[9].href = 'https://e84-mock.s3.us-west-2.amazonaws.com/none/gone.tif';
        let first = ''; try { await PV.vraster.build(bad); } catch (e) { first = (e && e.userMsg) || String(e); }
        const k1 = PV.vraster._kept.size;
        const blk20 = await PV.vraster.plan(s, it, s.bands.filter((b) => b.tc), U.res.area, { pixel: 20 });
        const bad20 = JSON.parse(JSON.stringify(blk20)); bad20.bands[2].href = bad.bands[9].href;
        try { await PV.vraster.build(bad20); } catch (e) { /* the third band is gone */ }
        const k2 = PV.vraster._kept.size;
        const R = await PV.vraster.build(blk20);
        return { first, k1, k2, k3: PV.vraster._kept.size, nb: R.nb };
      });
      check(/^Band SWIR2 could not be read\. Try again; the bands already read are kept\.$/.test(keptN.first) && keptN.k1 === 9, 'a band that fails in an image of one scene: "' + keptN.first + '" (' + keptN.k1 + ' bands kept for the new try)');
      check(keptN.k2 === 2 && keptN.k3 === 0 && keptN.nb === 3, 'bands kept for one choice do not stay in memory when another choice is read (' + keptN.k2 + ' kept after a failed try of 3 other bands), and nothing is kept once an image is there');
      await p.close();
    }
  }

  /* ======================= LIVE ======================= */
  if (MODE === 'live' || MODE === 'all') {
    console.log('LIVE (Earth Search; about 17 x 4 km in the west of Lesvos, which no single Sentinel-2 tile covers)');
    const t0 = Date.now();
    const p = await coordinator(false, null);
    await openPanel(p);
    await E(p, () => { const U = PV.stacState; U.areaMode = 'draw'; U.box = [25.80, 39.19, 26.00, 39.23]; U.from = '2025-07-01'; U.to = '2025-07-31'; U.maxCloud = 20; PV.stacpanel._paint(); });
    await find(p);
    const cs = await cards(p), day = cs.find((c) => /2 tiles of this day/.test(c.text) && !c.warn);
    check(cs.length >= 1 && !!day, cs.length + ' images, among them tiles of one day put together: "' + (day ? day.text : (cs[0] || {}).text || await msg(p)) + '"');
    if (day) {
      await E(p, (id) => { [...document.querySelectorAll('.scard')].find((c) => c.title === id).click(); }, day.id); await sleep(250);
      await ticks(p, ['Red', 'NIR', 'SWIR 1']);
      const t1 = Date.now(); await useImage(p);
      const R = await E(p, async () => { const R = PV.state.R; if (!R) return null; const d = await R.img.readRasters({ interleave: false }); let nd = 0; for (let i = 0; i < d[0].length; i++) if (d[0][i] === 0) nd++; const M = R.source.mosaic; return { name: R.name, W: R.W, H: R.H, sha: R.contentSha, nd: nd / d[0].length, tiles: M.tiles.map((t) => t.item + ' ' + t.pixels), no: M.no_tile, water: !!R.water, src: R.source }; });
      check(!!R && R.tiles.length === 2 && R.src.mosaic.tiles.every((t) => t.pixels > 0) && R.nd < 0.01 && R.water, 'the image opens in ' + ((Date.now() - t1) / 1000).toFixed(1) + ' s: ' + (R ? R.name + ', ' + R.W + ' × ' + R.H + ', ' + R.tiles.join(', ') + ', NoData ' + (100 * R.nd).toFixed(2) + ' %' : await msg(p)));
      if (R) {
        const again = await E(p, async () => { const R2 = await PV.vraster.build(JSON.parse(JSON.stringify(PV.state.R.source))); return { sha: R2.contentSha, tiles: R2.source.mosaic.tiles.map((t) => t.pixels).join() }; });
        check(again.sha === R.sha && again.tiles === R.src.mosaic.tiles.map((t) => t.pixels).join(), 'built again from its source block: the same pixel checksum and the same tiles (' + R.sha.slice(0, 12) + ')');
        fs.writeFileSync(DIR + '/live_source.json', JSON.stringify(R.src, null, 2));
      }
    }
    await shot(p, 'live');
    await p.close();
    console.log('   live part took ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  }

  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
