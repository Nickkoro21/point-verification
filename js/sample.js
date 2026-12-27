/* Point Verification: sampling design page. State, steps and checks for designing a sample of points on a classified map. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = window.PV, $ = PV.$, esc = PV.esc, MC = PV.mapclass, SP = PV.sampling, AD = PV.aoidraw, GPAGE = 'sample';

  const STEPS = ['Classified map', 'Area of interest', 'Classes', 'Design', 'Constraints', 'Draw and export'];
  const STATUS = ['required', 'optional', 'check', 'check', 'check', 'required'];   // the design has defaults: the points can be drawn without opening it
  const DESIGNS = { 'stratified-random': 'Stratified random', 'simple-random': 'Simple random', systematic: 'Systematic' };
  const ALLOCS = { compromise: 'Compromise', proportional: 'Proportional', equal: 'Equal', neyman: 'Neyman', custom: 'Custom' };
  const COLOURS = ['#2872fa', '#e8833a', '#2e9d6b', '#c4425a', '#8a63d2', '#b79a20', '#3aa6b9', '#7a5c44', '#d264b6', '#6f8f2f', '#5b6b7f', '#d9a441'];
  const REFS = [
    'Olofsson, P., Foody, G.M., Herold, M., Stehman, S.V., Woodcock, C.E., Wulder, M.A. (2014). Good practices for estimating area and assessing accuracy of land change. <i>Remote Sensing of Environment</i> 148:42-57. doi:10.1016/j.rse.2014.02.015',
    'Stehman, S.V. (2009). Sampling designs for accuracy assessment of land cover. <i>International Journal of Remote Sensing</i> 30(20):5243-5272. doi:10.1080/01431160903131000',
    'Cochran, W.G. (1977). <i>Sampling Techniques</i>, 3rd edition. Wiley, New York.'
  ];
  const DEFAULT_U = 0.85, DEFAULT_SE = 0.01, VECTOR_DRAW_MAX = 400000, PROBE = 500;
  const SPARE_PCT = 10, SPARE_MIN = 1;   // default spare points: 10 % of the planned points of each class (of n for a simple random sample), at least 1

  /* everything that belongs to one sample; another work folder begins again from here */
  const fresh = () => ({
    step: 0, visited: new Set([0]),
    map: null, mapCrs: null, mapErr: '', mapBusy: false,
    aoi: null, aoiErr: '', aoiBusy: false,
    drawn: { open: false, polys: [], sum: '', over: [], src: null, ask: -1, err: '', dirty: false, pending: null },   // polygons drawn on the map in step 2 (js/aoidraw.js); over: pairs that overlap; src: the file or record they were opened from, while unchanged; dirty: changed since the last save or sampling record; pending: a file that would replace them, waiting for an answer
    grid: null, mask: null, rowArea: null, vec: null, areas: null, areaState: 'idle', areaMsg: '',
    classes: [], preset: false, classList: null,   // classList: {file, how, n, unknown, missing, err} after "Load names from a class list"
    design: { type: 'stratified-random', alloc: 'compromise', targetSe: DEFAULT_SE, nUser: null, mUser: null, custom: {} },
    cons: { minDist: 0, edge: 0, backups: 0, spareMode: 'percent', sparePct: SPARE_PCT },   // spareMode 'percent' (sparePct, at least SPARE_MIN) or 'number' (backups)
    seed: PV.newSeed(), carry: [],
    draw: { state: 'idle' }, out: null
  });
  const S = fresh();
  PV.smpState = S;
  /* the work of this page as the browser keeps it (js/session.js): the id of the session, the handles of its files, a
     session that is being continued (resume) and a note about what came back differently */
  const SS = PV.session, PAGE = 'sample';
  const freshSes = () => ({ id: SS.newId(), wf: null, handles: { map: null, aoi: null }, hDirty: false, resume: null, t: 0, note: '', saved: { json: null, keys: new Set() } });
  const SES = freshSes();   // saved: the files of step 6 that were downloaded; wf: the work folder of this sample
  let token = 0, drawToken = 0;
  /* step 4: the one line that says what the page changed by itself after the last change of the user (#9), and "Own value"
     chosen in the list of target standard errors (#8); both only for this visit of the step */
  let autoLine = null, seOwn = false;
  /* code -> every class this map has shown, as last set (name, colour, in the sample, expected accuracy). An area of
     interest drawn on the map changes with every corner: a class that it leaves out for a while comes back as it was. */
  let seen = {};

  /* ---------------------------------------------- small helpers ---------------------------------------------- */
  const num = (v) => parseFloat(String(v).replace(',', '.'));
  const numLike = (a) => a.every((c) => /^-?\d+(\.\d+)?$/.test(c));
  const sortCodes = (list) => (numLike(list) ? list.slice().sort((a, b) => a - b) : list.slice().sort());
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  const crsLong = (c) => (c.code ? 'EPSG:' + c.code + ' ' + c.name : c.name || 'Custom system');
  const crsShort = (c) => (c.code ? 'EPSG:' + c.code : 'custom');
  const sizeText = (b) => (b == null ? '' : b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : b >= 1e3 ? (b / 1e3).toFixed(1) + ' kB' : b + ' B');
  const ha = (m2) => { const v = m2 / 1e4, s = v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : v >= 1 ? 1 : 3 }); return v > 0 && +s === 0 ? PV.haText(m2, 3) : s; };   // never a false zero (#27)
  const pct = (v, d) => (100 * v).toFixed(d == null ? 2 : d) + ' %';
  const int = (v) => Math.round(v).toLocaleString('en-US');
  const metres = (v) => (+(+v).toFixed(3)) + ' m';
  const sig = (v, d) => (Number.isFinite(v) ? (+v.toPrecision(d || 4)).toString() : 'n/a');
  /* the size of one overview cell in pixels: 4.0006 reads as 4 */
  const roundish = (v) => (Math.abs(v - Math.round(v)) < 0.01 * Math.max(1, v) ? String(Math.round(v)) : String(+v.toFixed(1)));
  const cellText = (g) => roundish(g.fx) + ' × ' + roundish(g.fy);
  /* decimals of x and y in the points files: 8 for degrees, 3 for metres (1 mm), 4 when the pixel is under 10 cm,
     so that a point written to the file still lies on the centre of its pixel */
  function coordDecimals() {
    if (isDeg()) return 8;
    const px = S.map && S.map.kind === 'raster' ? Math.min(S.map.R.px, S.map.R.py) * toMeter() : null;
    return px != null && px < 0.1 ? Math.max(4, Math.ceil(-Math.log10(px)) + 2) : 3;
  }
  const toHex = (c) => {
    if (!c) return null;
    if (/^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase();
    const m = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(c);
    return m ? '#' + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, '0')).join('') : null;
  };
  const stem = () => (S.map ? S.map.stem || S.map.name.replace(/\.[^.]+$/, '') : 'map');   // stem: a ready land cover map (js/landcover.js)
  const crsOk = () => !!(S.mapCrs && S.mapCrs.def && !S.mapCrs.missingDef);
  const isDeg = () => !!(S.mapCrs && S.mapCrs.units === 'degree');
  const mapBbox = () => (S.map.kind === 'raster' ? S.map.R.bbox : S.map.bbox);
  function toMeter() {
    if (isDeg()) return 1;
    try { const p = proj4.Proj(S.mapCrs.def); return p.to_meter || 1; } catch (e) { return 1; }
  }
  /* true when the file itself points to ESA WorldCover: its name or its GDAL metadata */
  function declaresWorldCover() {
    const M = S.map; if (!M) return false;
    let text = M.name || '';
    if (M.kind === 'raster') { try { const md = M.R.img.getGDALMetadata(); if (md) text += ' ' + Object.keys(md).map((k) => md[k]).join(' '); } catch (e) { /* no metadata */ } }
    else text += ' ' + (M.layer || '');
    return /world[\s_-]?cover/i.test(text);
  }
  /* the class table of a ready land cover map (js/landcover.js), or the one its GeoTIFF copy carries (js/tiffwrite.js) */
  function classTable() {
    const M = S.map; if (!M) return [];
    if (M.source && Array.isArray(M.source.classes)) return M.source.classes;
    if (M.kind !== 'raster') return [];
    try {
      const md = M.R.img.getGDALMetadata() || {};   // geotiff.js gives the item text as written in the XML, entities included
      const t = md.PV_CLASSES ? String(md.PV_CLASSES).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : '', j = t ? JSON.parse(t) : null;
      return Array.isArray(j) ? j.filter((c) => c && c.code != null && c.name) : [];
    } catch (e) { return []; }
  }
  /* a licence or source note that the map file carries in its GDAL metadata */
  function mapLicence() {
    const M = S.map; if (!M || M.kind !== 'raster') return '';
    if (M.source && PV.landcover) return PV.landcover.creditLine(M.source);   // a ready land cover map
    try { const md = M.R.img.getGDALMetadata() || {}; return [md.SOURCE || md.CREDIT, md.LICENCE || md.LICENSE].filter(Boolean).join('. '); } catch (e) { return ''; }
  }

  /* ---------------------------------------------- derived ---------------------------------------------- */
  const included = () => S.classes.filter((c) => c.include && c.area > 0);
  /* everything the design step shows and the draw uses */
  function plan() {
    const C = included(); if (!C.length) return null;
    const D = S.design, tot = C.reduce((a, c) => a + c.area, 0), W = C.map((c) => c.area / tot), U = C.map((c) => c.U);
    const strat = D.type === 'stratified-random';
    const size = strat ? SP.sampleSize(W, U, D.targetSe) : SP.sampleSizeSimple(W, U, D.targetSe);
    let n = D.nUser != null ? D.nUser : size.n, nh = null, m = null, minPer = 0;
    if (strat) {
      if (D.alloc === 'custom') { nh = C.map((c) => Math.max(0, Math.round(+D.custom[c.code] || 0))); n = nh.reduce((a, b) => a + b, 0); }
      else {
        const a = SP.allocate({ type: D.alloc, n, W, U, m: D.alloc === 'compromise' ? (D.mUser != null ? D.mUser : SP.defaultM(n, C.length)) : null });
        nh = a.n; minPer = a.minPer; if (D.alloc === 'compromise') m = a.minPer;
      }
    }
    const p = W.reduce((a, w, i) => a + w * U[i], 0);
    const seExp = strat ? SP.expectedSe(W, U, nh) : (n > 0 ? Math.sqrt(p * (1 - p) / n) : NaN);
    const spacing = D.type === 'systematic' && n > 0 ? Math.sqrt(tot / n) : null;
    return { C, tot, W, U, size, n, nh, m, minPer, seExp, strat, p, spacing, type: D.type, alloc: strat ? D.alloc : null };
  }
  /* step 4 (#9): what a change of the user moved by itself. n follows the formula (target error, expected accuracies,
     design) unless the user typed it; "at least … points per class" follows n unless typed, and is never more than n per class */
  function designSnap() { const P = S.areaState === 'done' ? plan() : null; return P ? { n: P.n, m: P.m, H: P.C.length, alloc: P.alloc, nUser: S.design.nUser, mUser: S.design.mUser } : null; }
  function autoText(a, b, what, typed) {
    if (!a || !b) return null;
    const mMoved = a.alloc === 'compromise' && b.alloc === 'compromise' && a.m !== b.m && what !== 'mauto' && !(what === 'mper' && b.m === typed);
    const nMoved = a.n !== b.n && !['ntot', 'nauto', 'cn'].includes(what);
    const capped = b.alloc === 'compromise' && b.mUser != null && b.m < b.mUser;
    const mText = capped ? '"At least" is ' + b.m + ' per class, not ' + b.mUser + ': n = ' + int(b.n) + ' shared by ' + b.H + ' classes allows no more.'
      : b.mUser != null && b.m === b.mUser ? '"At least" is your ' + b.m + ' per class again: n = ' + int(b.n) + ' leaves room for it.'
      : '"At least" went from ' + a.m + ' to ' + b.m + ' per class: by default it is n ÷ (2 × ' + b.H + ' classes), at most 50.';
    if (nMoved) {
      const why = what === 'tse' ? 'the formula follows the target standard error' : what === 'u' ? 'the formula follows the expected accuracies'
        : what === 'dtype' ? (a.nUser != null ? 'a new design starts from the formula' : 'the formula of this design') : what === 'alloc' && a.alloc === 'custom' ? (b.nUser != null ? 'the number you typed' : 'the formula') + ' again, not the sum of the classes' : 'the formula';
      return { at: 'size', text: 'n went from ' + int(a.n) + ' to ' + int(b.n) + (mMoved ? ' and "at least" from ' + a.m + ' to ' + b.m + ' per class' : '') + ': ' + why + '.' };
    }
    if (mMoved) return { at: what === 'mper' ? 'alloc' : 'size', text: mText };
    return null;
  }
  /* spare points for a group of n planned points: a percentage (at least SPARE_MIN), or a fixed number as in 0.2.0 */
  function spareOne(n, cons) {
    const c = cons || S.cons;
    if (c.spareMode === 'number') return Math.max(0, Math.round(c.backups) || 0);
    return n > 0 && c.sparePct > 0 ? Math.max(SPARE_MIN, Math.ceil(c.sparePct * n / 100 - 1e-9)) : 0;
  }
  /* the spare points planned: per class for a stratified sample, one group (the whole map) for a simple random
     sample, none for a systematic sample (they would break the grid) */
  function sparePlan(P, cons) {
    if (!P || P.type === 'systematic') return { per: null, total: 0 };
    if (P.strat) { const per = P.nh.map((n) => spareOne(n, cons)); return { per, total: per.reduce((a, b) => a + b, 0) }; }
    return { per: null, total: spareOne(P.n, cons) };
  }
  /* the spare rule in words, for the checks, the steps and the sampling plan */
  function spareText(P, cons) {
    const c = cons || S.cons, sp = sparePlan(P, c);
    if (!P || P.type === 'systematic') return 'none';
    if (!sp.total) return 'none';
    const rule = c.spareMode === 'number' ? (P.strat ? c.backups + ' per class' : c.backups + ' in total') : (+c.sparePct.toFixed(2)) + ' % of the planned points' + (P.strat ? ' of each class' : '') + ', at least ' + SPARE_MIN;
    return rule + (c.spareMode === 'number' ? '' : ' (' + sp.total + ' in total)');
  }
  /* for a raster: how many d x d blocks of the map hold each class. A class in many small patches can take about
     one point in every third block, however small its area is. */
  let blockCache = { key: '', val: null };
  function blocks(d) {
    const g = S.grid;
    if (!g || !(d > 0) || !S.map || S.map.kind !== 'raster') return null;
    const key = d + '|' + token + '|' + g.w + '|' + (S.mask ? 1 : 0);
    if (blockCache.key === key) return blockCache.val;
    const R = S.map.R, Mt = SP.metric({ degree: isDeg(), toMeter: toMeter(), latMaxAbs: 0 }), yc = (R.bbox[1] + R.bbox[3]) / 2;
    const bx = Math.max(1, d / (Math.abs(R.res[0]) * g.fx * Mt.mx(yc))), by = Math.max(1, d / (Math.abs(R.res[1]) * g.fy * Mt.my(yc)));
    const nbx = Math.ceil(g.w / bx), nby = Math.ceil(g.h / by), nb = nbx * nby, K = g.codes.length;
    let val = null;
    if (nb * K <= 6e7) {
      const seen = new Uint8Array(nb * K), count = new Array(K).fill(0);
      for (let r = 0; r < g.h; r++) {
        const b0 = Math.floor(r / by) * nbx;
        for (let c = 0, p = r * g.w; c < g.w; c++, p++) {
          const k = g.idx[p]; if (k === g.NONE || (S.mask && !(S.mask[p] & 1))) continue;
          const q = k * nb + b0 + Math.floor(c / bx);
          if (!seen[q]) { seen[q] = 1; count[k]++; }
        }
      }
      val = {}; g.codes.forEach((c, k) => { val[c] = count[k]; });
    }
    blockCache = { key, val };
    return val;
  }
  /* the distance of a place to the edge of the map and of the area of interest, in metres, for the edge buffer */
  function edgeMetres(bbox, A, Mt) {
    return (x, y, least) => {
      const kx = Mt.mx(y), ky = Mt.my(y), d = Math.min((x - bbox[0]) * kx, (bbox[2] - x) * kx, (y - bbox[1]) * ky, (bbox[3] - y) * ky);
      return A && d >= (least || 0) ? Math.min(d, SP.edgeDistance(A.polys, x, y, kx, ky)) : d;
    };
  }
  const metric = (bbox) => SP.metric({ degree: isDeg(), toMeter: toMeter(), latMaxAbs: Math.max(Math.abs(bbox[1]), Math.abs(bbox[3])) });
  /* What the edge buffer leaves of the map: left(code) is the part of a class (0 to 1), looked at in places spread evenly
     over it (every pixel of a small map without an area of interest); none: there is no place that far from the edge. */
  let roomCache = { key: null, val: null };
  function bufferRoom() {
    const b = S.cons.edge; if (!(b > 0) || S.areaState !== 'done') return null;
    const g = S.map.kind === 'raster' ? S.grid : null, A = S.areas.aoi, key = S.areas;
    if (roomCache.key === key && roomCache.b === b) return roomCache.val;
    const bbox = mapBbox(), Mt = metric(bbox), dist = edgeMetres(bbox, A, Mt), n = A ? 2e4 : 1e6;
    const R = g ? S.map.R : null, B = g || !A ? bbox : [Math.max(bbox[0], A.bbox[0]), Math.max(bbox[1], A.bbox[1]), Math.min(bbox[2], A.bbox[2]), Math.min(bbox[3], A.bbox[3])];
    const w = g ? g.w : 150, h = g ? g.h : 150, dx = g ? g.fx * R.res[0] : (B[2] - B[0]) / w, dy = g ? g.fy * R.res[1] : (B[1] - B[3]) / h, x0 = g ? R.origin[0] : B[0], y0 = g ? R.origin[1] : B[3];
    const inside = g && S.mask ? S.mask.reduce((a, v) => a + (v & 1), 0) : w * h, step = Math.max(1, Math.ceil(Math.sqrt(inside / n)));
    const ym = (bbox[1] + bbox[3]) / 2, cell = Math.hypot(step * dx * Mt.mx(ym), step * dy * Mt.my(ym)), all = new Map(), ok = new Map();
    let near = false, tot = 0, sum = 0;
    for (let r = Math.floor(step / 2); r < h; r += step) for (let c = Math.floor(step / 2); c < w; c += step) {
      const x = x0 + (c + 0.5) * dx, y = y0 + (r + 0.5) * dy, p = r * w + c;
      let code = null;
      if (g && S.mask && !(S.mask[p] & 3)) continue;           // outside the area of interest
      if (g) { if (g.idx[p] !== g.NONE && !(S.mask && !(S.mask[p] & 1))) code = g.codes[g.idx[p]]; } else if (!A || SP.inPolys(A.polys, x, y)) { const t = S.vec.classAt(x, y); if (t && t.ci >= 0) code = S.vec.codes[t.ci]; }
      if (near && code == null) continue;
      const d = dist(x, y, b - cell); if (d >= b - cell && (!A || SP.inPolys(A.polys, x, y))) near = true;   // a place far enough from the edge has one of these places within a cell of it
      if (code == null) continue;
      code = String(code); tot++; all.set(code, (all.get(code) || 0) + 1);
      if (d >= b) { sum++; ok.set(code, (ok.get(code) || 0) + 1); }
    }
    const val = { none: !near || (step === 1 && !!g && g.exact && !sum), left: (code) => (code != null && all.get(String(code)) ? (ok.get(String(code)) || 0) / all.get(String(code)) : tot ? sum / tot : 1) };
    roomCache = { key, b, val };
    return val;
  }
  /* per class: how many points are asked for and how many are likely to fit at the minimum distance */
  function feasibility(P) {
    const d = S.cons.minDist;
    if (!P) return [];
    const sp = sparePlan(P), room = bufferRoom(), left = (c) => (room ? room.left(c) : 1);
    if (!P.strat) {
      const want = P.n + sp.total, pk = SP.packing(P.tot * left(null), d);
      return [{ name: 'the map', code: '', want, area: P.tot, typical: pk.typical, upper: pk.upper, cells: left(null) > 0 ? null : 0 }];
    }
    const bl = blocks(d);
    return P.C.map((c, i) => { const f = left(c.code), pk = SP.packing(c.area * f, d), typ = bl && bl[c.code] != null ? Math.max(pk.typical, Math.round(0.35 * bl[c.code] * f)) : pk.typical; return { name: c.name, code: c.code, want: P.nh[i] + sp.per[i], area: c.area, typical: typ, upper: pk.upper, cells: c.pixels != null && S.grid && S.grid.exact ? Math.round(c.pixels * f) : f > 0 ? null : 0 }; });
  }
  const noRoom = () => 'No place of the map' + (S.areas.aoi ? ' inside the area of interest' : '') + ' is ' + metres(S.cons.edge) + ' from the edge. Set a smaller edge buffer in step 5.';
  const tight = (f) => f.want > f.typical || (f.cells != null && f.want > f.cells);
  /* a distance at which every class should reach its number, rounded down to something readable */
  function easierDistance(P) {
    const d0 = S.cons.minDist, keep = S.cons.minDist;
    if (!(d0 > 0) || feasibility(P).some((f) => f.cells != null && f.want > f.cells)) return null;   // a class with too few pixels: no distance helps
    let found = null;
    try {
      for (let k = 1, d = d0; k <= 10 && !found; k++) {
        d = +(d * 0.75).toPrecision(2); S.cons.minDist = d;
        if (!feasibility(P).some(tight)) found = d;
      }
    } finally { S.cons.minDist = keep; }
    const px = pixelMetres();
    return found != null && (px == null || found >= px) ? found : null;   // a distance below the pixel size means nothing on a raster
  }
  /* a projected coordinate system on a map whose numbers can only be longitude and latitude: the usual sign of a wrong choice in step 1 */
  function looksLikeDegrees() {
    const M = S.map; if (!M || !S.mapCrs || S.mapCrs.missingDef || isDeg()) return false;
    const b = M.kind === 'raster' ? M.R.bbox : M.bbox; if (!b || !b.every(Number.isFinite)) return false;
    const inRange = b[0] >= -180 && b[2] <= 180 && b[1] >= -90 && b[3] <= 90;
    return inRange && (M.kind !== 'raster' || (Math.abs(M.R.res[0]) < 1 && Math.abs(M.R.res[1]) < 1));
  }
  /* the largest number of points the page draws; above it the browser would run out of memory or time */
  const N_MAX = 1000000;
  /* the pixel size of a raster map in metres (north-south for a grid in degrees) */
  function pixelMetres() {
    const R = S.map && S.map.kind === 'raster' ? S.map.R : null; if (!R) return null;
    return isDeg() ? Math.abs(R.res[1]) * SP.metric({ degree: true, latMaxAbs: 0 }).my((R.bbox[1] + R.bbox[3]) / 2) : R.px * toMeter();
  }
  const fitLimit = (f) => Math.max(0, Math.min(f.want, f.typical, f.cells != null ? f.cells : Infinity));

  function invalidateDraw() { drawToken++; S.draw = { state: 'idle' }; S.out = null; }
  function invalidateAreas() { if (PV.levels) PV.levels.only(S.map && S.map.kind === 'raster' ? S.map.R : null); token++; S.grid = null; S.mask = null; S.vec = null; S.areas = null; S.areaState = 'idle'; S.areaMsg = ''; invalidateDraw(); }
  function userChange() { S.carry = []; invalidateDraw(); }

  /* ---------------------------------------------- loading ---------------------------------------------- */
  async function openMap(file, opts) {
    opts = opts || {};
    let RS = SES.resume;
    const want = RS && RS.data.map.kind === 'file' && !RS.got.map ? RS.data.map : null;   // a saved session waits for its map (see "the work kept in this browser")
    if (RS && !want) { resumeStop(); RS = null; }   // another map opened by hand while a session was coming back: this is new work
    if (PV.lcpanel) PV.lcpanel.stopBuild();   // a ready map still being built never replaces the file opened here
    const built = !!opts.built;                // the copy with overviews of the map that was open: what the user set stays
    const sameHandle = S.map && S.map.file === file ? SES.handles.map : null;   // the same file read again (another layer)
    S.mapErr = ''; S.mapBusy = true; if (RS) RS.msg = ''; rerender();
    let M = null, err = '';
    try {
      const isTif = /\.tiff?$/i.test(file.name);
      M = await PV.readAgain(file, opts.handle, async (f) => { const m = isTif ? await MC.openRaster(f) : await MC.openVector(f, want && want.layer && !opts.layer ? { layer: want.layer } : opts); m.file = f; return m; });
    } catch (e) { err = e.message || String(e); }
    if (SES.resume !== RS) { S.mapBusy = false; return; }                      // the session was dropped while the file was read
    if (want && !(M && SS.sameFile(want, fileId(M)))) {                         // not the map of the saved session: nothing changes
      S.mapBusy = false; RS.msg = M ? notTheFile(file.name, want, 'map') : file.name + ' could not be read' + (err === PV.UNREADABLE ? ' just now. Choose it again.' : ': ' + err);
      rerender(); return;
    }
    gridCache = { M: null, g: null }; if (!built) seen = {};
    if (M) {
      S.map = M; S.mapCrs = M.crs || null; SES.handles.map = opts.handle || sameHandle || (want && RS.handles && RS.handles.map) || null; SES.hDirty = true;
      /* the copy with overviews of the map that was open (js/overviews.js): the same pixels, so the coordinate system set here stays */
      if (built && M.kind === 'raster') { M.contentSha = opts.built.sha; M.builtFrom = opts.built.from; M.builtSaved = opts.built.saved || ''; if (opts.built.crs) S.mapCrs = opts.built.crs; }
      if (!(built && M.kind === 'raster')) { S.classes = []; S.preset = false; S.classList = null; S.design.custom = {}; S.design.nUser = null; S.design.mUser = null; S.carry = []; }
    } else { S.map = null; S.mapCrs = null; S.mapErr = err; }
    if (!want) SES.note = '';
    invalidateAreas();
    S.mapBusy = false;
    if (want) { RS.got.map = true; await resumeGo(); return; }
    rerender();
    measure();
  }
  /* "Build overviews" for a raster map too large to read whole: the page goes on with the copy */
  const canOvr = () => !!(PV.overviews && S.map && S.map.kind === 'raster' && PV.overviews.can(S.map.R));
  const someOvr = () => !!(S.map && S.map.kind === 'raster' && S.map.R.ovr && S.map.R.ovr.length);   // overviews, but none small enough to read
  if (PV.overviews) PV.overviews.host('map', { kind: 'map', current: () => (S.map && S.map.kind === 'raster' ? S.map.R : null), handle: () => SES.handles.map,
    use: async (file, out, R0, handle) => { await openMap(file, { built: { sha: out.contentSha, from: R0.name, crs: S.mapCrs, saved: out.saved }, handle: handle || null }); return !!(S.map && S.map.builtFrom); } });
  /* a ready land cover map (js/lcpanel.js): taken like an opened file; an area file becomes the area of interest too */
  async function useReadyMap(M, aoiFile, keepAoi) {
    if (SES.resume) resumeStop();              // a new map: the saved session that was coming back is left as it is
    gridCache = { M: null, g: null }; seen = {};
    S.mapErr = ''; S.map = M; S.mapCrs = M.crs || null; SES.handles.map = null; SES.hDirty = true; SES.note = '';
    S.classes = []; S.preset = false; S.classList = null; S.design.custom = {}; S.design.nUser = null; S.design.mUser = null; S.carry = [];
    if (!aoiFile && !keepAoi && S.aoi && S.aoi.fromReadyMap) { S.aoi = null; S.aoiErr = ''; }   // the area file of an earlier ready map does not belong to this one
    invalidateAreas(); rerender();
    if (aoiFile) { await openAoi(aoiFile); if (S.aoi) S.aoi.fromReadyMap = true; } else measure();
  }
  /* a sampling record given as the area of interest: the polygons drawn on the map that it holds inline */
  async function recordPolygons(file) {
    if (!/\.json$/i.test(file.name) || file.size > 50e6) return null;
    let j = null; try { j = JSON.parse(await file.text()); } catch (e) { return null; }   // not JSON: the vector reader says why
    if (!j || j.kind !== 'point-verification-sampling') return null;
    const own = AD ? await AD.fromRecord(j) : null;
    if (!own) throw new Error(j.aoi ? 'This sampling record holds no polygons drawn on the map. Open the area file it names: ' + j.aoi.name + '.' : 'This sampling record has no area of interest.');
    return own;
  }
  const plainAoi = (V) => ({ name: V.name, size: V.size, sha256: V.sha256, format: V.format, feats: V.feats, nPolys: V.feats.reduce((a, f) => a + f.polys.length, 0), crs: V.crs || null, assumed: !V.crs });
  async function openAoi(file, opts) {
    const RS = SES.resume, want = RS && RS.data.aoi && RS.data.aoi.kind === 'file' && !RS.got.aoi ? RS.data.aoi : null;   // a saved session waits for its area file
    if (want) {
      S.aoiBusy = true; RS.msg = ''; rerender();
      let V = null, err = '';
      try { V = await PV.readAgain(file, opts && opts.handle, (f) => MC.openVector(f)); } catch (e) { err = e.message || String(e); }
      S.aoiBusy = false;
      if (SES.resume !== RS) return;
      if (!(V && SS.sameFile(want, V))) { RS.msg = V ? notTheFile(file.name, want, 'area of interest') : file.name + ' could not be read' + (err === PV.UNREADABLE ? ' just now. Choose it again.' : ': ' + err); rerender(); return; }
      S.aoi = plainAoi(V); S.aoiErr = '';
      if (want.crs) { S.aoi.crs = want.crs; S.aoi.assumed = false; }
      if (want.fromReadyMap) S.aoi.fromReadyMap = true;
      S.drawn.open = false; SES.handles.aoi = (opts && opts.handle) || (RS.handles && RS.handles.aoi) || null; SES.hDirty = true;
      RS.got.aoi = true; await resumeGo(); return;
    }
    S.aoiErr = ''; S.aoiBusy = true; rerender();
    try {
      if (!/\.(geojson|json|zip|gpkg)$/i.test(file.name)) throw new Error('The area of interest has to be polygons (GeoJSON, zipped Shapefile or GeoPackage)' + (/\.tiff?$/i.test(file.name) ? ', not a raster' : '') + '.');
      const rec = await recordPolygons(file), V = rec ? null : await PV.readAgain(file, opts && opts.handle, (f) => MC.openVector(f));
      const own = rec || (AD ? await AD.fromVector(V) : null);   // polygons saved here: they open as drawn polygons, with their names and notes
      S.drawn.pending = null;
      if (own && S.drawn.dirty && S.drawn.polys.length) {           // polygons drawn here and not saved: ask before they are replaced
        S.drawn.pending = { file, own, rec: !!rec, V }; S.aoiBusy = false; rerender(); return;
      }
      if (own) { await takeOwn(file, own, !!rec, V); SES.handles.aoi = null; }
      else {
        S.aoi = plainAoi(V);
        S.drawn.open = false; SES.handles.aoi = (opts && opts.handle) || null;
      }
      SES.hDirty = true;
      PV.guide.setSkipped(GPAGE, 1, false);
    } catch (e) { S.aoi = null; S.aoiErr = e.message || String(e); S.drawn.open = false; }
    S.aoiBusy = false; S.carry = []; invalidateAreas(); rerender();
    measure();
  }
  /* the polygons of a file saved here, or of a sampling record, in the place of those drawn in the page */
  async function takeOwn(file, own, rec, V) {
    const D = S.drawn;
    D.polys.length = 0; own.polys.forEach((p) => D.polys.push(p));
    D.src = { kind: rec ? 'record' : 'file', name: file.name, size: file.size, sha256: rec ? null : V.sha256, crsSource: rec ? 'from the sampling record' : V.crs.source, match: own.match,
      version: own.meta ? own.meta.app_version : '', saved: own.meta ? String(own.meta.created_utc || '').slice(0, 10) : '' };
    D.open = true; D.ask = -1; D.err = ''; D.dirty = false; D.pending = null;
    if (DT) DT.setPolys(D.polys);
    await drawnAoi();
  }
  /* the answer to "Replace the polygons drawn here?" */
  async function answerPending(replace) {
    const D = S.drawn, q = D.pending; D.pending = null;
    if (!q || !replace) { rerender(); return; }
    S.aoiErr = '';
    await takeOwn(q.file, q.own, q.rec, q.V);
    PV.guide.setSkipped(GPAGE, 1, false);
    S.carry = []; invalidateAreas(); rerender(); measure();
  }
  /* Remove takes the area of interest away. Polygons drawn on the map stay in the page: the link brings them back. */
  function removeAoi() { S.aoi = null; S.aoiErr = ''; S.drawn.open = false; S.carry = []; SES.handles.aoi = null; SES.hDirty = true; invalidateAreas(); rerender(); measure(); }

  /* ---- an area of interest drawn on the map (js/aoidraw.js) ---- */
  let DT = null, drawnTok = 0;                             // the drawing tool on the map of the step
  const drawOn = () => S.step === 1 && S.drawn.open && !!S.map;
  /* step 2: Choose the polygons is the primary button while there is nothing to continue with */
  const aoiLeads = () => !!S.map && !S.aoi && !S.drawn.open && !PV.guide.isSkipped(GPAGE, 1);
  const drawingAoi = () => !!(S.aoi && S.aoi.drawn) && drawOn();   // the drawing tool shows the polygons itself
  /* the drawn polygons as the area of interest: the same object a file gives, so the rest of the page needs no second path */
  async function drawnAoi() {
    const D = S.drawn, my = ++drawnTok, sum = D.polys.length ? await AD.checksum(D.polys) : '';
    if (my !== drawnTok) return false;
    D.sum = sum; D.over = AD.overlaps(D.polys);
    const f = D.src && D.src.kind === 'file' ? D.src : null;
    if (D.polys.length) S.aoi = { drawn: true, name: f ? f.name : 'drawn on the map', size: f ? f.size : null, sha256: f ? f.sha256 : sum, geomSha: sum, format: f ? 'Saved here' : 'Drawn on the map',
      feats: AD.toFeats(D.polys), nPolys: D.polys.length, crs: PV.crs.fromEpsg(4326, D.src ? D.src.crsSource : 'drawn on the map'), assumed: false };
    else if (S.aoi && S.aoi.drawn) S.aoi = null;
    return true;
  }
  /* after every change made with the drawing tool (a polygon closed, a corner moved, added or removed, a polygon deleted) */
  async function applyDrawn() {
    const D = S.drawn; D.src = null; D.ask = -1; D.err = '';                 // changed here: no longer the file it was opened from
    if (!(await drawnAoi())) return;
    if (D.polys.length) PV.guide.setSkipped(GPAGE, 1, false);
    S.aoiErr = ''; S.carry = []; invalidateAreas(); rerender(); measure();
  }
  /* a name or a note changed: the geometry and the points stay, the record of a sample already drawn is written again */
  async function renameDrawn() {
    const D = S.drawn, had = !!D.src; D.src = null; D.dirty = true;
    if (!(S.aoi && S.aoi.drawn)) return;
    if (had) { S.aoi.name = 'drawn on the map'; S.aoi.size = null; S.aoi.sha256 = D.sum; S.aoi.format = 'Drawn on the map'; S.aoi.crs = PV.crs.fromEpsg(4326, 'drawn on the map'); }
    S.aoi.feats.forEach((f, i) => { f.attrs.name = D.polys[i].name; f.attrs.note = D.polys[i].note; });
    if (S.draw.state === 'done' && S.out) await buildOut();
    setTimeout(had ? rerender : renderChecks, 0);          // after the focus has moved on: drawing the step again inside the change event would drop it
  }
  function drawTool() {
    if (DT || !AD || !mapView()) return DT;
    DT = AD.tool(MV.map, { change: () => { S.drawn.dirty = true; applyDrawn(); }, state: syncDrawBar, ask: (i) => { S.drawn.ask = i; rerender(); const b = $('adDelYes'); if (b) b.focus({ preventScroll: true }); } });
    DT.setPolys(S.drawn.polys);
    return DT;
  }
  /* the button of the drawing tool and the marked row, without drawing the step again (the tool writes its own hint on the map) */
  function syncDrawBar() {
    if (!DT) return;
    const T = DT.T, b = $('adDraw'), m = $('adErr');
    if (b) b.textContent = T.drawing ? 'Stop drawing' : T.polys.length ? 'Draw another polygon' : 'Draw a polygon';
    if (m) { m.className = S.drawn.err ? 'note fail' : 'hidden'; m.textContent = S.drawn.err; }
    document.querySelectorAll('#adList tr[data-ad]').forEach((tr) => tr.classList.toggle('sel', +tr.dataset.ad === T.sel));
  }
  /* "Save the polygons" writes both files, GeoJSON then GeoPackage (kind 'geojson' or 'gpkg' writes one). Both are made
     before either is downloaded, so an error leaves no half-saved pair. The browser may ask once to allow several downloads. */
  async function saveDrawn(kind) {
    const D = S.drawn; if (!D.polys.length) return;
    try {
      const sum = await AD.checksum(D.polys), meta = AD.metadata(D.polys, sum), files = [];
      const same = sum + '|' + JSON.stringify(D.polys.map((p) => [p.name, p.note]));   // the files hold the moment they were written: the same polygons, names and notes are the same file
      if (kind !== 'gpkg') files.push({ name: stem() + '_aoi.geojson', text: AD.toGeojson(D.polys, meta), mime: 'application/geo+json;charset=utf-8', same });
      if (kind !== 'geojson') files.push({ name: stem() + '_aoi.gpkg', text: AD.toGpkg(await MC.loadSql(), D.polys, meta), mime: 'application/geopackage+sqlite3', same });
      D.err = ''; D.dirty = false;
      PV.save($('adSave'), files, { ms: 6000, say: (names) => 'Saved: ' + names.join(' and ') + '. ' + (names.length > 1 ? 'Either opens' : 'It opens') + ' here again with Choose the polygons.' });
    } catch (e) { D.err = 'The polygons could not be saved: ' + (e.message || e) + '.'; }
    syncDrawBar();
  }
  const aoiCrs = () => (S.aoi ? S.aoi.crs || (S.mapCrs ? Object.assign({}, S.mapCrs, { source: 'assumed: same as the map' }) : null) : null);
  /* the polygons of the area of interest in the coordinate system of the map */
  function aoiPolys() {
    const c = aoiCrs(); if (!S.aoi || !c || c.missingDef || !crsOk()) return null;
    const tr = PV.crs.transformer(c, S.mapCrs), out = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const f of S.aoi.feats) for (const rings of f.polys) {
      out.push(rings.map((r) => {
        const a = new Float64Array(r.length);
        for (let i = 0; i < r.length; i += 2) { const t = tr(r[i], r[i + 1]); a[i] = t[0]; a[i + 1] = t[1]; if (t[0] < x0) x0 = t[0]; if (t[0] > x1) x1 = t[0]; if (t[1] < y0) y0 = t[1]; if (t[1] > y1) y1 = t[1]; }
        return a;
      }));
    }
    if (![x0, y0, x1, y1].every(Number.isFinite)) throw new Error('The area of interest cannot be placed on the map with these coordinate systems.');
    return { polys: out, bbox: [x0, y0, x1, y1] };
  }

  /* polygons drawn on the map that lie wholly (out) or partly (part) outside the extent of the map: lists of numbers from 1 */
  function drawnPlace() {
    const res = { out: [], part: [] };
    if (!(S.aoi && S.aoi.drawn && S.map)) return res;
    let A = null; try { A = aoiPolys(); } catch (e) { return res; }
    const b = mapBbox(); if (!A || !b) return res;
    A.polys.forEach((rings, i) => {
      const r = rings[0]; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, off = false;
      for (let k = 0; k < r.length; k += 2) {
        const x = r[k], y = r[k + 1];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) off = true;
      }
      if (x1 <= b[0] || x0 >= b[2] || y1 <= b[1] || y0 >= b[3]) res.out.push(i + 1); else if (off) res.part.push(i + 1);
    });
    return res;
  }
  const numList = (a) => (a.length === 1 ? 'polygon ' + a[0] : 'polygons ' + a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const insideLabel = () => (S.map && S.map.kind === 'raster' ? 'Map pixels inside' : 'Map area inside');   // pixel centres, not the outline of the polygons
  /* the box around the area of interest in longitude and latitude [w, s, e, n], for "Use the area of interest" of the ready-map panel */
  function aoiLonLatBox() {
    const c = aoiCrs(); if (!S.aoi || !c || c.missingDef) return null;
    try {
      const tr = PV.crs.transformer(c, PV.crs.fromEpsg(4326)); let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
      for (const f of S.aoi.feats) for (const rings of f.polys) { const r = rings[0]; for (let i = 0; i < r.length; i += 2) { const t = tr(r[i], r[i + 1]); if (t[0] < w) w = t[0]; if (t[0] > e) e = t[0]; if (t[1] < s) s = t[1]; if (t[1] > n) n = t[1]; } }
      return [w, s, e, n].every(Number.isFinite) && Math.abs(s) <= 90 && Math.abs(n) <= 90 ? [w, s, e, n] : null;
    } catch (e) { return null; }
  }

  /* feature lookup for polygon maps: the class at a place is the class of the first feature found there, as in compare.html */
  function prepVector(V, crs) {
    const codes = sortCodes(Array.from(new Set(V.feats.map((f) => f.attrs[V.classField]).filter((v) => v != null && v !== '').map(String))));
    const ci = new Map(codes.map((c, i) => [c, i]));
    let tx = null;
    if (crs.units === 'degree') {
      const lon = (V.bbox[0] + V.bbox[2]) / 2, lat = (V.bbox[1] + V.bbox[3]) / 2;
      const t = proj4(crs.def, '+proj=laea +lat_0=' + lat.toFixed(6) + ' +lon_0=' + lon.toFixed(6) + ' +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs');
      tx = (x, y) => t.forward([x, y]);
    }
    const parts = [], N = 64, b = V.bbox, cw = (b[2] - b[0]) / N || 1, chh = (b[3] - b[1]) / N || 1, cells = Array.from({ length: N * N }, () => []);
    const clamp = (v) => (v < 0 ? 0 : v >= N ? N - 1 : v);
    V.feats.forEach((f, fi) => {
      const v = f.attrs[V.classField], k = v == null || v === '' ? -1 : ci.get(String(v));
      for (const rings of f.polys) {
        const r = rings[0]; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = 0; i < r.length; i += 2) { if (r[i] < x0) x0 = r[i]; if (r[i] > x1) x1 = r[i]; if (r[i + 1] < y0) y0 = r[i + 1]; if (r[i + 1] > y1) y1 = r[i + 1]; }
        let a = MC.ringArea(r, tx); for (let h = 1; h < rings.length; h++) a -= MC.ringArea(rings[h], tx);
        if (a > 0) parts.push({ rings, bbox: [x0, y0, x1, y1], w: a, fi, ci: k });
      }
      const fb = f.bbox;
      for (let j = clamp(Math.floor((fb[1] - b[1]) / chh)); j <= clamp(Math.floor((fb[3] - b[1]) / chh)); j++)
        for (let i = clamp(Math.floor((fb[0] - b[0]) / cw)); i <= clamp(Math.floor((fb[2] - b[0]) / cw)); i++) cells[j * N + i].push(fi);
    });
    function classAt(x, y) {
      if (!(x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3])) return null;
      const list = cells[clamp(Math.floor((y - b[1]) / chh)) * N + clamp(Math.floor((x - b[0]) / cw))];
      for (const fi of list) {
        const f = V.feats[fi], fb = f.bbox;
        if (x < fb[0] || x > fb[2] || y < fb[1] || y > fb[3]) continue;
        if (MC.inPolys(f.polys, x, y)) { const v = f.attrs[V.classField]; return { fi, ci: v == null || v === '' ? -1 : ci.get(String(v)) }; }
      }
      return null;
    }
    return { codes, parts, classAt };
  }

  /* class areas, restricted to the area of interest when there is one. The class grid of a raster does not depend on
     the area of interest, so it is read once per map: a polygon drawn on the map measures again after every change. */
  let gridCache = { M: null, g: null };
  async function measure() {
    const M = S.map;
    if (!M || !crsOk() || (M.kind === 'vector' && !M.classField) || (M.kind === 'raster' && M.R.rotated)) { renderChecks(); return; }
    const my = ++token;
    S.areaState = 'running'; S.areaMsg = ''; rerender();
    try {
      const A = aoiPolys();
      if (S.aoi && !A) throw new Error('Set the coordinate system of the area of interest in step 2.');
      const byCode = {}, pixels = {};
      let how, approximate, source;
      if (M.kind === 'raster') {
        const R = M.R, count = () => MC.classGrid(M, (f) => { const e = $('aprog'); if (e && my === token) e.style.width = (f * 100) + '%'; });
        let g = gridCache.M === M ? gridCache.g : await count();
        if (my !== token) return;
        /* a map too large to read whole, without overviews: the page makes its own small versions, as a copy with overviews has them (js/levels.js) */
        if (!g && PV.levels && PV.levels.need(R, 'map')) {
          const made = PV.levels.ready(R, 'map'); rerender();
          const ok = await made; if (my !== token) return;
          rerender(); if (ok) g = await count();
          if (my !== token) return;
        }
        if (!g) { S.areaState = 'toolarge'; rerender(); return; }
        gridCache = { M, g };
        const rowArea = MC.rowAreaFn(R, S.mapCrs, g.factor);
        const mask = A ? SP.polygonMask(A.polys, { x0: R.origin[0], y0: R.origin[1], dx: R.res[0] * g.fx, dy: R.res[1] * g.fy, w: g.w, h: g.h }) : null;
        const area = new Float64Array(g.codes.length), cnt = new Float64Array(g.codes.length);
        for (let r = 0; r < g.h; r++) {
          const a = rowArea(r);
          for (let c = 0, p = r * g.w; c < g.w; c++, p++) { const k = g.idx[p]; if (k === g.NONE || (mask && !(mask[p] & 1))) continue; area[k] += a; cnt[k]++; }
        }
        g.codes.forEach((c, k) => { if (cnt[k] > 0) { byCode[c] = area[k]; pixels[c] = cnt[k]; } });
        S.grid = g; S.mask = mask; S.rowArea = rowArea;
        approximate = !g.exact;
        source = (g.exact ? 'pixel count at full resolution' : 'pixel count at ' + g.level + ', approximate') + (A ? ', inside the area of interest' : '');
        how = 'Pixels counted at ' + (g.exact ? 'full resolution' : g.level + ' (' + g.w + ' × ' + g.h + ' px), an approximation') +
          (isDeg() ? '; ' + MC.DEG_AREA_TEXT : '; pixel area ' + PV.fmt(Math.abs(R.res[0] * R.res[1])) + ' m²') +
          (A ? '; only pixels whose centre is inside the area of interest' : '') + '.';
      } else {
        const vec = prepVector(M, S.mapCrs);
        S.vec = vec;
        if (!A) {
          const VA = MC.vectorAreas(M, S.mapCrs);
          Object.assign(byCode, VA.byCode); how = VA.how; approximate = false; source = 'polygon areas';
        } else {
          /* polygons against polygons: counted on a grid of test places over the area of interest */
          const mb = M.bbox, b = [Math.max(mb[0], A.bbox[0]), Math.max(mb[1], A.bbox[1]), Math.min(mb[2], A.bbox[2]), Math.min(mb[3], A.bbox[3])];
          if (b[2] > b[0] && b[3] > b[1]) {
            const dx = (b[2] - b[0]) / PROBE, dy = (b[3] - b[1]) / PROBE, Mt = SP.metric({ degree: isDeg(), toMeter: toMeter(), latMaxAbs: 0 });
            const mask = SP.polygonMask(A.polys, { x0: b[0], y0: b[1], dx, dy, w: PROBE, h: PROBE });
            for (let r = 0; r < PROBE; r++) {
              const y = b[1] + (r + 0.5) * dy, a = dx * Mt.mx(y) * dy * Mt.my(y);
              for (let c = 0; c < PROBE; c++) {
                if (!(mask[r * PROBE + c] & 1)) continue;
                const hit = vec.classAt(b[0] + (c + 0.5) * dx, y);
                if (hit && hit.ci >= 0) byCode[vec.codes[hit.ci]] = (byCode[vec.codes[hit.ci]] || 0) + a;
              }
              if (r % 50 === 0) { await new Promise((res) => setTimeout(res, 0)); if (my !== token) return; }
            }
          }
          approximate = true; source = 'polygon areas inside the area of interest, counted on a grid of ' + PROBE + ' × ' + PROBE + ' test places, approximate';
          how = 'Polygon areas inside the area of interest, counted on a grid of ' + PROBE + ' × ' + PROBE + ' test places over the area of interest: an approximation.';
        }
      }
      if (my !== token) return;
      S.areas = { byCode, pixels, how, approximate, source, aoi: A };
      mergeClasses();
      S.areaState = 'done';
    } catch (e) { if (my !== token) return; S.areaState = 'error'; S.areaMsg = e.message || String(e); }
    rerender();
  }
  /* the class table: codes found now, with what the user set before kept by code */
  function mergeClasses() {
    const old = new Map(Object.keys(seen).map((k) => [k, seen[k]]).concat(S.classes.map((c) => [c.code, c]))), M = S.map;
    const codes = sortCodes(Object.keys(S.areas.byCode));
    const allWc = codes.length >= 2 && codes.every((c) => MC.WORLDCOVER[c]);
    if (allWc && declaresWorldCover() && !S.classes.length && !M.source) S.preset = true;
    const total = codes.reduce((a, c) => a + S.areas.byCode[c], 0);
    const table = new Map(classTable().map((c) => [String(c.code), c]));   // the class table of a ready land cover map, or of its GeoTIFF copy
    S.classes = codes.map((code, i) => {
      const o = old.get(code), wc = S.preset && MC.WORLDCOVER[code], t = table.get(code);
      const fileCol = M.kind === 'raster' && M.hasPalette ? toHex(M.palette[code]) : null;
      return {
        code, name: o ? o.name : t ? t.name : wc ? wc[0] : code, nameSrc: o ? o.nameSrc : t ? 'source' : wc ? 'preset' : '',
        colour: o ? o.colour : fileCol || (wc ? wc[1] : COLOURS[i % COLOURS.length]),
        area: S.areas.byCode[code], pixels: S.areas.pixels[code] != null ? S.areas.pixels[code] : null, shareAll: total > 0 ? S.areas.byCode[code] / total : 0,
        include: o ? o.include : t ? t.include !== false : true, auto: !o && t ? t.include === false : o ? o.auto : false, U: o ? o.U : DEFAULT_U, guide: o ? o.guide : undefined
      };
    });
    S.classes.forEach((c) => { seen[c.code] = c; });
  }
  /* class names from a class list file, in the formats of the labelling page (JSON, or CSV with one class per line),
     plus an optional code column that ties each name to a map code. guide: the description of a class, if the list has one */
  function readClassList(text, fname) {
    let list = [];
    const str = (v) => (v == null ? '' : String(v).trim());
    if (/\.json$/i.test(fname) || /^\s*[[{]/.test(text)) {
      let j = PV.json(text);
      if (j && !Array.isArray(j)) j = j.classes;
      if (!Array.isArray(j)) throw new Error('This JSON file has no list of classes. Use {"classes": [{"code": 1, "name": "Tree"}, ...]}.');
      list = j.map((c) => (typeof c === 'string' ? { name: c } : c && typeof c === 'object' ? { name: c.name || c.label || c.class, code: c.code != null ? c.code : c.value, key: c.key, guide: c.description || c.guide } : {}));
    } else {
      const rows = Papa.parse(text.trim(), { skipEmptyLines: true }).data.map((r) => r.map(str));
      const head = (rows[0] || []).map((h) => h.toLowerCase());
      if (head.some((h) => /^(name|class|label|code|value|key)$/.test(h))) {
        const ix = (re) => head.findIndex((h) => re.test(h)), ni = ix(/^(name|class|label)$/), ci = ix(/^(code|value)$/), ki = ix(/^key$/), gi = ix(/^(description|guide)$/);
        if (ni < 0) throw new Error('This CSV has no name column. Use the columns code,name.');
        list = rows.slice(1).map((r) => ({ name: r[ni], code: ci >= 0 ? r[ci] : null, key: ki >= 0 ? r[ki] : null, guide: gi >= 0 ? r[gi] : null }));
      } else list = rows.map((r) => (/^-?\d+$/.test(r[0]) && r[1] && !/^-?\d+$/.test(r[1]) ? { code: r[0], name: r[1] } : { name: r[0], key: r[1] }));
    }
    list = list.map((c) => ({ name: str(c.name), code: str(c.code) || null, key: str(c.key) || null, guide: str(c.guide) })).filter((c) => c.name);
    if (!list.length) throw new Error('No class names were found in this file.');
    return list;
  }
  /* match the names to the codes of the map: by a code column, else by keys that equal the codes, else by order */
  function applyClassList(list, fname) {
    const norm = (v) => (/^-?\d+(\.\d+)?$/.test(v) ? String(+v) : v), byCode = new Map(S.classes.map((c) => [norm(c.code), c]));
    let how, pairs;
    if (list.some((c) => c.code != null)) { how = 'code'; pairs = list.filter((c) => c.code != null).map((c) => [byCode.get(norm(c.code)), c, c.code]); }
    else if (list.some((c) => c.key != null && byCode.has(norm(c.key)))) { how = 'key'; pairs = list.filter((c) => c.key != null).map((c) => [byCode.get(norm(c.key)), c, c.key]); }
    else if (list.length === S.classes.length) { how = 'order'; pairs = S.classes.map((cl, i) => [cl, list[i], cl.code]); }
    else throw new Error('The ' + plural(list.length, 'name') + ' in ' + fname + ' cannot be matched to the ' + plural(S.classes.length, 'code') + ' of the map. Add a code column to the file (code,name).');
    const used = pairs.filter((p) => p[0]);
    used.forEach(([cl, c]) => { cl.name = c.name; cl.nameSrc = 'list'; if (c.guide) cl.guide = c.guide; else delete cl.guide; });
    S.classList = { file: fname, how, n: used.length, unknown: pairs.filter((p) => !p[0]).map((p) => p[2]), missing: S.classes.filter((cl) => !used.some((p) => p[0] === cl)).map((cl) => cl.code), err: '' };
    invalidateDraw();
  }
  function applyPreset() {
    for (const c of Object.keys(seen).map((k) => seen[k])) if (MC.WORLDCOVER[c.code]) { c.name = MC.WORLDCOVER[c.code][0]; c.nameSrc = 'preset'; if (!(S.map.kind === 'raster' && S.map.hasPalette)) c.colour = MC.WORLDCOVER[c.code][1]; }
    S.preset = true; invalidateDraw();
  }

  /* ---------------------------------------------- drawing the points ---------------------------------------------- */
  async function runDraw() {
    const P = plan(), M = S.map;
    if (!P || !crsOk() || S.areaState !== 'done' || !(P.n > 0)) return;
    const my = ++drawToken, t0 = performance.now();
    if (!SES.resume) SES.note = '';
    S.out = null; S.draw = { state: 'running', msg: 'Preparing' }; rerender();
    let last = 0;
    const prog = async (text, f) => {
      if (my !== drawToken) throw new Error('@cancelled');
      if (performance.now() - last < 40 && text === S.draw.msg) return;      // a pause every time made a long search last minutes
      last = performance.now();
      S.draw.msg = text; const e = $('dprog'), t = $('dmsg'); if (e) e.style.width = (100 * f) + '%'; if (t) t.textContent = text;
      await new Promise((r) => setTimeout(r, 0));
    };
    try {
      const deg = isDeg(), bbox = mapBbox(), A = S.areas.aoi, cons = Object.assign({}, S.cons);
      const Mt = metric(bbox);
      const inhib = SP.inhibitor(P.type === 'systematic' ? 0 : cons.minDist, Mt, bbox[0], bbox[1]);
      const rng = PV.rng(S.seed), buf = cons.edge, sp = sparePlan(P, cons);
      const dist = edgeMetres(bbox, A, Mt), accept = (x, y) => !(buf > 0 && dist(x, y, buf) < buf) && (!A || SP.inPolys(A.polys, x, y));
      const C = P.C, codeIx = new Map(C.map((c, i) => [c.code, i]));
      const stats = C.map(() => ({ proposed: 0, read: 0, rejClass: 0, rejDistance: 0, rejArea: 0, rejDuplicate: 0, exhausted: false }));
      const all = { proposed: 0, read: 0, rejClass: 0, rejDistance: 0, rejArea: 0, rejDuplicate: 0 };
      const addStats = (to, st) => { for (const k of ['proposed', 'read', 'rejClass', 'rejDistance', 'rejArea', 'rejDuplicate']) to[k] += st[k] || 0; if (st.exhausted) to.exhausted = true; };
      const main = C.map(() => []), spare = C.map(() => []), seq = [];
      let sampler, classIx;                                   // classIx: index in the sampler's class list -> index in C
      const R = M.kind === 'raster' ? M.R : null;
      const readClass = async (col, row) => { const v = (await PV.raster.readPixel(R, col, row))[0]; return PV.raster.isND(R, v) ? null : String(v); };
      if (R) {
        const g = S.grid;
        classIx = g.codes.map((c) => (codeIx.has(c) ? codeIx.get(c) : -1));
        if (P.type !== 'systematic') sampler = SP.gridSampler({ grid: g, W: R.W, H: R.H, origin: R.origin, res: R.res, include: classIx.map((i) => i >= 0), mask: S.mask, rowWeight: S.rowArea, accept, readClass, rng, inhib });
      } else {
        classIx = S.vec.codes.map((c) => (codeIx.has(c) ? codeIx.get(c) : -1));
        const parts = S.vec.parts.map((p) => (p.ci >= 0 && classIx[p.ci] >= 0 ? p : Object.assign({}, p, { ci: -1 })));
        if (P.type !== 'systematic') sampler = SP.vectorSampler({ parts, classAt: S.vec.classAt, degree: deg, accept, rng, inhib });
      }
      const samplerIx = (i) => classIx.indexOf(i);
      const take = (st, into, isSpare) => { for (const p of st.pts) { const i = classIx[p.ci]; p.backup = isSpare ? 1 : 0; into[i].push(p); seq.push(p); } };
      let nodes = null;
      if (P.type === 'stratified-random') {
        /* the smallest classes first: with a minimum distance, the points of a large class would otherwise take their room */
        const order = C.map((c, i) => i).sort((a, b) => C[a].area - C[b].area || a - b);
        let done = 0; const totalWant = P.n + sp.total;
        for (const i of order) {
          const st = await sampler.draw(samplerIx(i), P.nh[i], (f) => prog('Drawing ' + C[i].name, (done + f * P.nh[i]) / totalWant));
          take(st, main, false); addStats(stats[i], st); addStats(all, st); done += P.nh[i];
        }
        if (sp.total > 0) for (const i of order) {
          const want = sp.per[i];
          const st = await sampler.draw(samplerIx(i), want, (f) => prog('Spare points for ' + C[i].name, (done + f * want) / totalWant));
          take(st, spare, true); addStats(stats[i], st); addStats(all, st); done += want;
        }
      } else if (P.type === 'simple-random') {
        const tw = P.n + sp.total;
        const st = await sampler.draw(-1, P.n, (f) => prog('Drawing points', f * P.n / tw));
        take(st, main, false); addStats(all, st);
        if (sp.total > 0) { const s2 = await sampler.draw(-1, sp.total, (f) => prog('Spare points', (P.n + f * sp.total) / tw)); take(s2, spare, true); addStats(all, s2); }
      } else {
        const ab = A ? [Math.max(bbox[0], A.bbox[0]), Math.max(bbox[1], A.bbox[1]), Math.min(bbox[2], A.bbox[2]), Math.min(bbox[3], A.bbox[3])] : bbox;
        nodes = ab[2] > ab[0] && ab[3] > ab[1] ? SP.systematicNodes({ bbox: ab, spacing: P.spacing, M: Mt, rng }) : [];
        const g = S.grid;
        for (let k = 0; k < nodes.length; k++) {
          let [x, y] = nodes[k], i = -1;
          if (k % 200 === 0) await prog('Checking the grid nodes', k / nodes.length);
          if (R) {
            const col = Math.floor((x - R.origin[0]) / R.res[0]), row = Math.floor((y - R.origin[1]) / R.res[1]);
            if (!(col >= 0 && row >= 0 && col < R.W && row < R.H)) continue;
            x = R.origin[0] + (col + 0.5) * R.res[0]; y = R.origin[1] + (row + 0.5) * R.res[1];
            if (!accept(x, y)) { all.rejArea++; continue; }
            all.proposed++;
            if (g.exact) { const q = g.idx[row * g.w + col]; i = q === g.NONE ? -1 : classIx[q]; }
            else { all.read++; const code = await readClass(col, row); i = code != null && codeIx.has(code) ? codeIx.get(code) : -1; }
          } else {
            if (!accept(x, y)) { all.rejArea++; continue; }
            all.proposed++;
            const hit = S.vec.classAt(x, y); i = hit && hit.ci >= 0 ? classIx[hit.ci] : -1;
          }
          if (i < 0) { all.rejClass++; continue; }
          const p = { x, y, backup: 0 }; main[i].push(p); seq.push(p);
        }
      }
      if (my !== drawToken) return;

      /* the list as it is written: by class for a stratified sample, in the order drawn otherwise; spare points last */
      const to84 = PV.crs.transformer(S.mapCrs, PV.crs.fromEpsg(4326));
      const nMain = main.reduce((a, l) => a + l.length, 0), nSpare = spare.reduce((a, l) => a + l.length, 0);
      const wd = Math.max(3, String(Math.max(nMain, nSpare)).length);
      C.forEach((c, i) => { main[i].forEach((p, k) => { p.ci = i; p.order = k + 1; }); spare[i].forEach((p, k) => { p.ci = i; p.order = main[i].length + k + 1; }); });
      /* without strata the whole map is one group: the order is the order of drawing over the whole map */
      if (!P.strat) { let k = 0; seq.filter((p) => !p.backup).forEach((p) => { p.order = ++k; }); seq.filter((p) => p.backup).forEach((p) => { p.order = ++k; }); }
      const gcodes = SP.groupCodes(P.strat ? C.length : 1, S.seed);
      const mainList = P.strat ? [].concat.apply([], main) : seq.filter((p) => !p.backup);
      const spareList = P.strat ? [].concat.apply([], spare) : seq.filter((p) => p.backup);
      const pts = [];
      const push = (p, id) => {
        const ll = to84(p.x, p.y);
        pts.push({ id, x: p.x, y: p.y, code: C[p.ci].code, name: C[p.ci].name, ci: p.ci, backup: p.backup, order: p.order, group: gcodes[P.strat ? p.ci : 0], lon: ll[0], lat: ll[1] });
      };
      /* point ids. In a stratified sample the list is written class by class, so numbers that follow the list would
         give the class away (P001 to P010 all "Tree cover"). The numbers are therefore dealt out in a random order
         fixed by the seed; the interpreters' file, sorted by id, then says nothing about the class of a point. */
      const numbers = (n, salt) => { const a = Array.from({ length: n }, (_, k) => k + 1); return P.strat ? PV.shuffle(a, (S.seed + salt) >>> 0) : a; };
      const nMainIds = numbers(mainList.length, 104729), nSpareIds = numbers(spareList.length, 1299709);
      mainList.forEach((p, k) => push(p, 'P' + String(nMainIds[k]).padStart(wd, '0')));
      spareList.forEach((p, k) => push(p, 'B' + String(nSpareIds[k]).padStart(wd, '0')));

      const short = [];
      if (P.strat) C.forEach((c, i) => {
        const want = P.nh[i] + sp.per[i], got = main[i].length + spare[i].length;
        if (got < want) short.push({ code: c.code, name: c.name, want, got, exhausted: !!stats[i].exhausted, edge: stats[i].rejArea ? cons.edge : 0 });
      });
      else if (P.type === 'simple-random' && nMain + nSpare < P.n + sp.total) short.push({ code: '', name: 'the map', want: P.n + sp.total, got: nMain + nSpare, exhausted: false, edge: all.rejArea ? cons.edge : 0 });
      S.draw = {
        state: 'done', P, cons, sp, seed: S.seed, pts, nMain, nSpare, perClass: C.map((c, i) => ({ code: c.code, main: main[i].length, spare: spare[i].length, stats: stats[i] })),
        all, short, choice: short.length ? null : 'none', nodes: nodes ? nodes.length : null, ms: performance.now() - t0, created: new Date().toISOString(),
        exact: R ? S.grid.exact : true, level: R ? S.grid.level : 'polygons'
      };
      await buildOut();
    } catch (e) {
      if (my !== drawToken || e.message === '@cancelled') return;
      console.error(e);
      S.draw = { state: 'error', msg: e.message || String(e) };
    }
    rerender();
  }
  const shortSentence = (s, d) => 'Only ' + s.got + ' of ' + s.want + ' points fit in ' + s.name + (d > 0 ? ' at ' + metres(d) + ' apart' + (s.edge ? ' and ' + metres(s.edge) + ' from the edge' : '') : s.edge ? ': the edge buffer of ' + metres(s.edge) + ' leaves no more room' : ': it has no more pixels') + '.';

  /* notes of the record: plain sentences about approximations and about what was reduced */
  function notes() {
    const D = S.draw, P = D.P, out = S.carry.slice(), M = S.map;
    if (M.source) {   // a ready land cover map (js/landcover.js)
      const B = M.source, n = B.items.length;
      out.push('The map is ' + B.title + ', read from ' + B.provider + ' (' + n + (n === 1 ? ' tile' : ' tiles') + ') for an area of ' + PV.landcover.sizeText(B.area_lonlat) + ', ' +
        (B.aligned ? 'on its own grid, not resampled.' : 'with tiles of another coordinate system fitted onto the grid of ' + B.target_grid.crs + ' by nearest neighbour, which never makes new class values.') +
        ' The record holds the tile addresses and a pixel checksum, so Compare can build the same map again.');
      out.push('Map source and licence: ' + PV.landcover.creditLine(B) + '.');
    }
    if (M.kind === 'raster') {
      out.push('Every point sits on the centre of a map pixel, and no pixel is used twice.');
      if (isDeg()) out.push('The map grid is in degrees: pixels were chosen in proportion to their ground area, and distances measured on the WGS 84 ellipsoid.');
      if (!D.exact) {
        out.push('The map is too large to read whole. Class areas were counted, and places were proposed, on ' + D.level + (S.grid.own ? ' made by the page from the file (each cell holds the most common class of the pixels under it)' : ' of the file') + '; the class of every proposed place was then read at full resolution.');
        if (D.all.read > 0) out.push(int(D.all.rejClass) + ' of ' + int(D.all.read) + ' places read at full resolution (' + pct(D.all.rejClass / D.all.read, 1) + ') were dropped because the class there differed from the overview or was NoData.');
        out.push('Pixels of a class that the overview shows as another class could not be proposed, so the sample is close to, but not exactly, uniform within each class.');
        out.push('This matters most for a class made of patches smaller than one overview cell (' + cellText(S.grid) + ' pixels): the overview can miss most of it, so its area in this record can be wrong by half or more, and only the patches that the overview shows can receive points. When such a class matters, build the overviews with nearest-neighbour resampling, or sample a smaller map that is read at full resolution.');
      }
    } else {
      out.push('Points are random places inside the polygons of each class, every place of a class with the same chance whatever the shape or size of its polygon; where polygons overlap, the first polygon in the file gives the class.');
      if (S.areas.aoi) out.push('Class areas inside the area of interest are approximate (counted on a grid of ' + PROBE + ' × ' + PROBE + ' test places). The points themselves were tested against the exact polygons.');
    }
    const ex = S.classes.filter((c) => !c.include);
    if (ex.length) out.push('Left out of the sample' + (ex.every((c) => c.auto) ? ' (not land cover, left out by default): ' : ' by the user: ') + ex.map((c) => (c.name === c.code ? c.code : c.code + ' ' + c.name)).join(', ') + '. Shares and numbers of points refer to the other classes only.');
    if (S.areas.aoi && S.aoi.drawn) {
      out.push('Points were drawn only inside the area of interest' + (S.aoi.name === 'drawn on the map' ? '' : ' (' + S.aoi.name + ')') + ': ' + plural(S.aoi.nPolys, 'polygon') + ' drawn on the map, ' + ha(AD.totalArea(S.drawn.polys)) +
        ' ha (geodesic, WGS 84).');   // the class areas inside it: the row "Class areas" of the plan
      /* overlaps and parts outside the map: the total of the polygons is then not the ground that was sampled */
      const ov = S.drawn.over, pl = drawnPlace(), bits = [];
      if (ov.length) bits.push((ov.length === 1 ? 'polygons ' : 'the pairs of polygons ') + ov.map((q) => (q[0] + 1) + ' and ' + (q[1] + 1)).join(', ') + ' overlap, so that total counts the shared ground twice');
      if (pl.out.length) bits.push(numList(pl.out) + (pl.out.length === 1 ? ' lies' : ' lie') + ' outside the map');
      if (pl.part.length) bits.push(numList(pl.part) + (pl.part.length === 1 ? ' lies' : ' lie') + ' partly outside the map');
      if (bits.length) { const t = bits.join('; '); out.push(t.charAt(0).toUpperCase() + t.slice(1) + '. The map inside the polygons covers ' + ha(S.classes.reduce((a, c) => a + c.area, 0)) + ' ha' + (ov.length ? '; a place inside two polygons counts once' : '') + '.'); }
    } else if (S.areas.aoi) out.push('Points were drawn only inside the area of interest (' + S.aoi.name + '); the class areas are those inside it.');
    if (D.cons.edge > 0) out.push('No point lies within ' + metres(D.cons.edge) + ' of the edge of the map extent' + (S.areas.aoi ? ' or of the area of interest' : '') + '. The class areas still include that strip.');
    if (P.type === 'systematic') {
      out.push('Systematic sample: a square grid with a random start and a spacing of ' + metres(+P.spacing.toFixed(2)) + ' (square root of the area divided by n). ' + int(D.nMain) + ' of its ' + int(D.nodes) + ' nodes fall on a class of the sample; the number asked for was ' + int(P.n) + '.');
      if (D.cons.minDist > 0 || (D.cons.spareMode === 'number' && D.cons.backups > 0)) out.push('The minimum distance and the spare points do not apply to a systematic sample: the grid sets the distance, and spare points would break it.');
    }
    if (!P.strat) out.push('The classes are not strata in this design: n_planned is empty, and stratum_code is the map class at each point.');
    if (P.type === 'simple-random' && D.sp.total > 0) out.push(D.sp.total + ' spare points were drawn after the main points, from the whole map' + (D.cons.spareMode === 'number' ? '' : ' (' + (+D.cons.sparePct.toFixed(2)) + ' % of n, at least ' + SPARE_MIN + ')') + '.');
    if (P.strat && P.alloc === 'compromise') out.push('Compromise allocation: at least ' + P.m + ' points in every class, the rest in proportion to class area among the larger classes.');
    if (P.strat && (P.alloc === 'proportional' || P.alloc === 'neyman') && P.minPer > 0) out.push('Every class received at least ' + P.minPer + ' points so that its variance can be estimated.');
    if (S.design.nUser != null && P.alloc !== 'custom') out.push('The sample size was set by the user to ' + P.n + '; the formula gives ' + P.size.n + '.');
    for (const s of D.short) out.push(shortSentence(s, D.cons.minDist) + (D.choice === 'fewer' ? ' The user chose to take fewer points there and keep the other classes as planned.' : ''));
    if (M.sha256 == null && !M.source) out.push('The map file is larger than ' + Math.round(MC.HASH_MAX_BYTES / 1048576) + ' MB, so its SHA-256 was not computed.');
    return out;
  }
  /* the area of interest in the record. Polygons drawn on the map are held inline (aoi.drawn), as the GeoJSON that
     "Save the polygons" writes, with the checksum of their geometry: the sample can be made again without a file. sha256
     is that of a file, so it is null unless the polygons were opened from a file and not changed since. */
  function aoiRecord(when) {
    const c = aoiCrs(), A = S.aoi, fromFile = !A.drawn || !!(S.drawn.src && S.drawn.src.kind === 'file');
    const o = { name: A.name, sha256: fromFile ? A.sha256 : null, crs: { epsg: c.code ? +c.code : null, text: c.def || null, source: c.source || '' } };
    if (A.drawn) {
      const meta = AD.metadata(S.drawn.polys, A.geomSha, when);
      const pl = drawnPlace();
      /* total_area_ha: the sum of the polygons; map_area_inside_ha: the map inside them, what was sampled (overlaps once, nothing outside the map) */
      o.drawn = { geometry_sha256: A.geomSha, geometry_canonical: AD.CANON, polygons: A.nPolys, total_area_ha: meta.total_area_ha, map_area_inside_ha: +(S.classes.reduce((a, c) => a + c.area, 0) / 1e4).toFixed(4),
        overlaps: S.drawn.over.map((q) => [q[0] + 1, q[1] + 1]), outside_map: pl.out.concat(pl.part).sort((a, b) => a - b), geojson: AD.geojsonObject(S.drawn.polys, meta) };
    }
    return o;
  }
  async function buildOut() {
    const D = S.draw, P = D.P, M = S.map, name = stem(), crsLabel = crsShort(S.mapCrs), dec = coordDecimals();
    const csv = SP.toCsv(D.pts, crsLabel, dec), geojson = SP.toGeojson(D.pts, crsLabel, dec, name + '_sample');
    const enc = new TextEncoder(), csvName = name + '_sample.csv', gjName = name + '_sample.geojson', intName = name + '_sample_interpreters.csv';
    const intCsv = SP.toInterpreterCsv(D.pts, crsLabel, dec);
    const rec = {
      kind: 'point-verification-sampling', version: 1, app: PV.APP, app_version: PV.VERSION, created_utc: D.created, seed: D.seed,
      map: { name: M.name, size: M.size, sha256: M.sha256 == null ? null : M.sha256, type: M.kind, crs: { epsg: S.mapCrs.code ? +S.mapCrs.code : null, text: S.mapCrs.def || null, source: S.mapCrs.source || '' },
        class_field: M.kind === 'vector' ? M.classField : null, pixel_size: M.kind === 'raster' ? [Math.abs(M.R.res[0]), Math.abs(M.R.res[1])] : null },
      aoi: S.areas.aoi ? aoiRecord(D.created) : null,
      design: { type: P.type, allocation: P.alloc, n_total: D.nMain, target_se_oa: S.design.nUser == null && P.alloc !== 'custom' ? S.design.targetSe : null,
        min_distance_m: P.type === 'systematic' ? 0 : D.cons.minDist, edge_buffer_m: D.cons.edge,
        backups_per_class: P.type === 'systematic' ? 0 : D.cons.spareMode === 'number' ? D.cons.backups : P.strat ? null : D.sp.total,
        spare_rule: P.type === 'systematic' ? { mode: 'none', percent: null, min_per_class: null, number: null }
          : D.cons.spareMode === 'number' ? { mode: 'number', percent: null, min_per_class: null, number: D.cons.backups } : { mode: 'percent', percent: D.cons.sparePct, min_per_class: SPARE_MIN, number: null },
        n_spare_planned: D.sp.total,
        n_planned_total: P.n, n_formula: P.size.n, min_per_class: P.strat ? P.minPer : null, expected_se_oa: Number.isFinite(P.seExp) ? P.seExp : null, spacing_m: P.spacing },
      area_source: S.areas.source,
      strata: P.C.map((c, i) => ({ code: c.code, name: c.name, description: c.guide || undefined, area_m2: c.area, share: P.W[i], expected_ua: c.U, n_planned: P.strat ? P.nh[i] : null, n_drawn: D.perClass[i].main, n_spare_planned: P.strat ? D.sp.per[i] : null, n_backup: D.perClass[i].spare })),
      excluded: S.classes.filter((c) => !c.include).map((c) => ({ code: c.code, name: c.name, area_m2: c.area })),
      points_file: { name: csvName, sha256: await PV.sha256(enc.encode(csv)), rows: D.pts.length },
      points_geojson: { name: gjName, sha256: await PV.sha256(enc.encode(geojson)), rows: D.pts.length },
      points_interpreters: { name: intName, sha256: await PV.sha256(enc.encode(intCsv)), rows: D.pts.length },
      notes: notes()
    };
    /* a ready land cover map: the checksum of its pixels and everything needed to build it again (js/landcover.js) */
    if (M.source) { rec.map.content_sha256 = M.contentSha; rec.map.source = PV.landcover.recordSource(M); }
    /* a copy with overviews built here: the checksum of its pixels, which are those of the file it was made from */
    else if (M.kind === 'raster' && /^[0-9a-f]{64}$/.test(M.contentSha || '')) rec.map.content_sha256 = M.contentSha;
    const o = { name, csvName, gjName, intName, intCsv, jsonName: name + '_sampling.json', wf: 0, csv, geojson, rec, json: JSON.stringify(rec, null, 2) + '\n' };
    /* with a work folder the names are short, and carry the number of the first set that is free there, so that the
       record and the plan name the files as they are saved (js/workfolder.js) */
    const WF = PV.workfolder;
    for (let k = 1; WF && WF.names() && k <= 500; k++) {
      const n = WF.names(k);
      Object.assign(o, { csvName: n.csv, gjName: n.gj, intName: n.int, jsonName: n.json, wf: k });
      rec.points_file.name = n.csv; rec.points_geojson.name = n.gj; rec.points_interpreters.name = n.int; o.json = JSON.stringify(rec, null, 2) + '\n';
      if (await WF.fits(Object.values(outFiles(o)))) break;
    }
    if (S.draw !== D) return;                                 // drawn again, or something changed, while the folder was read
    o.html = planHtml(rec);
    S.out = o;
  }
  /* The names of the files follow the work folder: it was set, connected or dropped after the points were drawn, or holds
     other files under these names by now. Files that were saved stay saved under their new names. True: they changed */
  let syncing = null;
  const syncOut = () => syncing || (syncing = (async () => {
    const o = S.out, WF = PV.workfolder;
    if (!o || S.draw.state !== 'done' || (!!o.wf === !!(WF && WF.names()) && (!o.wf || (await WF.fits(Object.values(outFiles(o))))))) return false;
    const kept = SES.saved.json === o.json;
    await buildOut();
    if (S.out === o || !S.out) return false;
    if (kept) SES.saved.json = S.out.json;
    if (S.step === 5) rerender();
    return true;
  })().finally(() => { syncing = null; }));
  /* what the user decides when a class did not reach its number */
  /* the new values that the two "draw again" choices would use, so that the buttons can name them before the click.
     dist: a lower minimum distance, never 0 and never below the pixel size of a raster; null when no lower distance
     can be proposed. scale: the share of the planned numbers; null when a class received no point at all (fewer
     points elsewhere would not help it) or when the share would round to nothing. */
  function shortFix(D) {
    const ratio = Math.min.apply(null, D.short.map((s) => s.got / s.want)), d0 = D.cons.minDist, px = pixelMetres();
    let dist = null;
    if (d0 > 0) {
      let nd = ratio > 0 ? +(d0 * Math.sqrt(ratio) * 0.9).toPrecision(2) : null;
      if (nd == null || !(nd > 0)) nd = easierDistance(D.P);                 // the estimate of step 5
      if (nd != null && px != null && nd < px) nd = +px.toPrecision(3) < d0 ? +px.toPrecision(3) : null;
      if (nd != null && nd > 0 && nd < d0) dist = nd;
    }
    return { dist, scale: ratio >= 0.01 && ratio < 1 ? ratio : null };
  }
  async function resolveShort(how) {
    const D = S.draw, P = D.P; if (D.state !== 'done' || !D.short.length) return;
    const list = D.short.map((s) => shortSentence(s, D.cons.minDist)).join(' '), fix = shortFix(D);
    if (how === 'fewer') { D.choice = 'fewer'; await buildOut(); rerender(); return; }
    if (how === 'distance') {
      const nd = fix.dist; if (nd == null) return;
      S.carry.push(list + ' The minimum distance was lowered from ' + metres(D.cons.minDist) + ' to ' + metres(nd) + ' and the points were drawn again.');
      S.cons.minDist = nd;
    } else {
      const f = fix.scale; if (f == null) return;
      S.carry.push(list + ' All classes were scaled down to ' + pct(f, 0) + ' of their planned number and the points were drawn again.');
      if (P.strat) { S.design.alloc = 'custom'; S.design.custom = {}; P.C.forEach((c, i) => { S.design.custom[c.code] = Math.max(1, Math.floor(P.nh[i] * f)); }); if (S.cons.spareMode === 'number') S.cons.backups = Math.floor(S.cons.backups * f); }
      else S.design.nUser = Math.max(1, Math.floor(P.n * f));
    }
    invalidateDraw(); await runDraw();
  }

  /* ---------------------------------------------- the printable plan ---------------------------------------------- */
  const PLAN_CSS = [
    ':root{--ink:#192a3d;--slate:#3A4F66;--muted:#5f7186;--rule:#cfd8df;--mist:#e1e8ed;--haze:#f2f5f7;--aegean:#2872fa}',
    '@page{size:A4;margin:14mm 15mm}*{box-sizing:border-box}',
    'html{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}',
    'body{margin:0;color:var(--slate);font:8.3pt/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}',
    'h1{font-size:17pt;font-weight:700;color:var(--ink);margin:0;line-height:1.15;overflow-wrap:anywhere}h1.long{font-size:11.5pt}',
    'h2{font-size:9.6pt;font-weight:650;color:var(--ink);margin:1.8mm 0 .8mm;padding-bottom:.5mm;border-bottom:1pt solid var(--ink)}',
    'p{margin:0 0 1.2mm}a{color:inherit;text-decoration:none}.muted{color:var(--muted)}p.cut{margin:.6mm 0 0;font-size:7.4pt}',
    '.head{display:flex;gap:6mm;align-items:center;margin-bottom:2mm}.head img{height:11mm}.head .t{flex:1}.head .d{text-align:right;white-space:nowrap;font-size:8pt;color:var(--ink);font-weight:600}',
    '.kind{font-size:8pt;font-weight:700;letter-spacing:.06em;color:var(--muted)}',
    'table{border-collapse:collapse;width:100%;margin:.4mm 0 .8mm;font-size:7.8pt}',
    'th,td{padding:.45mm 1.6mm;text-align:left;vertical-align:top;border-bottom:.4pt solid var(--rule);overflow-wrap:anywhere}',
    'thead th{background:var(--mist);color:var(--ink);font-weight:650;font-size:7.6pt;border-bottom:.8pt solid var(--ink)}',
    'td.r,th.r{text-align:right;font-variant-numeric:tabular-nums}table.kv td:first-child{width:27%;color:var(--muted)}',
    'tr.tot td{border-top:.8pt solid var(--ink);color:var(--ink);font-weight:600}',
    '.sw{display:inline-block;width:7pt;height:7pt;border-radius:1.5pt;margin-right:3pt;vertical-align:-1pt;border:.4pt solid rgba(0,0,0,.25)}',
    '.f{border-left:2.5pt solid var(--aegean);background:var(--haze);padding:.8mm 3mm;margin:.8mm 0 1mm;color:var(--ink)}.f .eq{font-size:9.5pt;font-weight:600}.f .eq .fw{font-weight:400;font-size:8.3pt}.nw{white-space:nowrap}',
    'math{font-family:"Cambria Math",math}.f .eq math{font-size:9pt}',   /* the formula in MathML (#6): inline fractions, so the plan keeps to one page */
    '.sha{font:5.6pt/1.3 ui-monospace,Consolas,"Courier New",monospace;overflow-wrap:anywhere;width:45%}table.files td:first-child{width:31%}',
    'ul{margin:0;padding-left:4mm}li{margin-bottom:.5mm}ol{margin:0;padding-left:4.5mm}.cols{display:grid;grid-template-columns:1fr 1fr;gap:0 6mm}',
    '.foot{margin-top:2.2mm;padding-top:1mm;border-top:.4pt solid var(--rule);font-size:7.4pt;color:var(--muted)}',
    /* a browser without page margin boxes (Firefox) prints a head of its own, with the title and "about:srcdoc", unless the page margin
       is too small for it: the margin comes back as padding on every page (as in js/report.js) */
    '@supports (not at-rule(@top-left)) and (box-decoration-break:clone){@page{margin:3mm 3mm 7mm}@media print{body{padding:11mm 12mm 7mm;box-decoration-break:clone}}}',
    '@media screen{html{background:#dfe5ea}body{padding:10px 0 30px}.sheet{zoom:var(--fit,1);background:#fff;width:210mm;min-height:297mm;margin:14px auto;padding:14mm 15mm;box-shadow:0 1px 6px rgba(25,42,61,.25)}}'
  ].join('\n');
  /* the sample size formula (#6) as MathML, which the browser draws itself: fraction, subscripts and root, on the screen
     (big: fractions at full size) and in the printed plan (inline fractions, so that the plan keeps to one A4 page) */
  function formulaHtml(P, D, big) {
    const se = S.design.targetSe;
    if (P.alloc === 'custom') return '<div class="f"><div class="eq">n = ' + int(P.n) + ', typed per class by the user</div>The formula of Olofsson et al. (2014, eq. 13) gives ' + int(P.size.n) + ' for a standard error of ' + sig(se) + '.</div>';
    /* eq. 13 written as n = (Σ W_i S_i)² / S(Ô)², the same as (Σ W_i S_i / S(Ô))² without the tall brackets, and the definition
       of S_i on the same line: the plan keeps to one A4 page */
    const M = PV.help.M, strat = P.strat, x = (a) => M.sub(M.i(a), M.i('i')), m = (body) => M.math(body);
    const SO = M.row(M.i('S'), M.o('(', true), M.hat(M.i('O')), M.o(')', true));                     // S(Ô)
    const two = (a) => M.sup(a, M.n('2'));
    const eq = strat
      ? M.math(M.i('n') + M.o('=') + M.frac(two(M.row(M.o('(', true), M.o('∑') + x('W') + x('S'), M.o(')', true))), two(SO)) + M.o('=') + M.frac(two(M.n(P.size.sumWS.toFixed(4))), two(M.n(sig(se)))) + M.o('=') + M.n(P.size.raw.toFixed(1)),
        'n = (Σ W_i S_i)² / S(Ô)² = ' + P.size.sumWS.toFixed(4) + '² / ' + sig(se) + '² = ' + P.size.raw.toFixed(1), big) + ', rounded up to ' + int(P.size.n) +
        '<span class="fw"> (Olofsson et al. 2014, eq. 13), <span class="nw">where ' + m(x('S') + M.o('=') + M.sqrt(x('U') + M.o('(', true) + M.n('1') + M.o('−') + x('U') + M.o(')', true))) + '</span></span>'
      : M.math(M.i('n') + M.o('=') + M.frac(M.i('p') + M.o('(', true) + M.n('1') + M.o('−') + M.i('p') + M.o(')', true), two(SO)) + M.o('=') +
        M.frac(M.n(P.size.p.toFixed(4)) + M.o('×') + M.n((1 - P.size.p).toFixed(4)), two(M.n(sig(se)))) + M.o('=') + M.n(P.size.raw.toFixed(1)),
        'n = p (1 − p) / S(Ô)² = ' + P.size.p.toFixed(4) + ' × ' + (1 - P.size.p).toFixed(4) + ' / ' + sig(se) + '² = ' + P.size.raw.toFixed(1), big) + ', rounded up to ' + int(P.size.n) +
        '<span class="fw"> (sample size for a proportion, Cochran 1977), <span class="nw">where ' + m(M.i('p') + M.o('=') + M.o('∑') + x('W') + x('U')) + '</span></span>';
    const what = strat
      ? m(x('W')) + ' is the area share of class i, ' + m(x('U')) + ' its expected user\'s accuracy and ' + m(SO) + ' = ' + sig(se) + ' the target standard error of overall accuracy.'
      : m(M.i('p')) + ' is the expected overall accuracy and ' + m(SO) + ' = ' + sig(se) + ' its target standard error.';
    const used = S.design.nUser != null ? ' The user set n = ' + int(P.n) + ' instead.' : '';
    return '<div class="f"><div class="eq">' + eq + '</div>' + what + used + (Number.isFinite(P.seExp) ? ' With the numbers below the expected standard error is ' + P.seExp.toFixed(4) + '.' : '') + '</div>';
  }
  /* a long file name in the plan keeps its start and its end (the suffix that tells the files apart); the full names stay in
     the "Classified map" row, in the sampling record and in the files themselves */
  const PLAN_TITLE_MAX = 64, PLAN_FILE_MAX = 60;
  const cutName = (n, max) => (n.length <= max ? n : n.slice(0, max - 31).replace(/[\s_.-]+$/, '') + '…' + n.slice(-30));
  function planHtml(rec) {
    const D = S.draw, P = D.P, M = S.map, lic = mapLicence();
    let cut = false;
    const fname = (n) => { const t = cutName(n, PLAN_FILE_MAX); if (t !== n) cut = true; return '<td title="' + esc(n) + '">' + esc(t) + '</td>'; };
    const d = new Date(rec.created_utc), date = d.toISOString().slice(0, 10) + ' ' + d.toISOString().slice(11, 16) + ' UTC';
    const design = DESIGNS[P.type] + (P.strat ? ' by map class, ' + ALLOCS[P.alloc].toLowerCase() + ' allocation' : P.type === 'systematic' ? ', square grid with a random start' : '');
    const cls = new Map(S.classes.map((c) => [c.code, c]));
    let h = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sampling plan: ' + esc(M.name) + '</title><style>' + PLAN_CSS + '</style></head><body><div class="sheet">' +
      '<div class="head"><img src="assets/rsgis_logo.png" alt="Remote Sensing and GIS research group, University of the Aegean"><div class="t"><div class="kind">Sampling plan</div><h1' + (M.name.length > 26 ? ' class="long"' : '') + (M.name.length > PLAN_TITLE_MAX ? ' title="' + esc(M.name) + '"' : '') + '>' + esc(cutName(M.name, PLAN_TITLE_MAX)) + '</h1></div><div class="d">' + date + '</div></div>' +
      '<table class="kv"><tbody>' +
      '<tr><td>Classified map</td><td>' + esc(M.name) + ', ' + (M.kind === 'raster' ? 'raster ' + M.R.W + ' × ' + M.R.H + ' px, pixel ' + esc(MC.pixelText(M.R.px, S.mapCrs)) : 'polygons, class field "' + esc(M.classField) + '"') + ', ' + esc(crsLong(S.mapCrs)) + '</td></tr>' +
      (lic ? '<tr><td>Map source and licence</td><td>' + esc(lic) + '</td></tr>' : '') +
      '<tr><td>Area of interest</td><td>' + (rec.aoi ? esc(rec.aoi.name) + (rec.aoi.drawn ? ', ' + plural(rec.aoi.drawn.polygons, 'polygon') + ', ' + ha(rec.aoi.drawn.total_area_ha * 1e4) + ' ha' +
        (rec.aoi.drawn.overlaps.length || rec.aoi.drawn.outside_map.length ? ' (' + ha(rec.aoi.drawn.map_area_inside_ha * 1e4) + ' ha of the map inside them; see the notes)' : '') : '') : 'none: the whole map') + '</td></tr>' +
      '<tr><td>Design</td><td><b>' + esc(design) + '</b>, ' + int(D.nMain) + ' points' + (D.nSpare ? ' and ' + int(D.nSpare) + ' spare points' : '') + '</td></tr>' +
      '<tr><td>Constraints</td><td>Minimum distance ' + (rec.design.min_distance_m > 0 ? metres(rec.design.min_distance_m) : 'none') + '; edge buffer ' + (rec.design.edge_buffer_m > 0 ? metres(rec.design.edge_buffer_m) : 'none') + '; NoData never sampled; spare points ' + esc(spareText(P, D.cons)) + (D.sp.total > 0 ? ', for Unclear points only' : '') + '</td></tr>' +
      '<tr><td>Seed</td><td>' + rec.seed + ' <span class="muted">(the same seed and inputs give the same points)</span></td></tr>' +
      '<tr><td>Class areas</td><td>' + esc(rec.area_source) + '</td></tr></tbody></table>' +
      '<h2>Sample size</h2>' + formulaHtml(P, D) +
      '<h2>Points per class</h2><table><thead><tr><th>Class</th><th class="r">Area (ha)</th><th class="r">Share W</th><th class="r">Expected U</th><th class="r">Planned</th><th class="r">Drawn</th><th class="r">Spare</th></tr></thead><tbody>' +
      rec.strata.map((s) => '<tr><td><i class="sw" style="background:' + esc(cls.get(s.code).colour) + '"></i>' + esc(s.name === s.code ? s.code : s.code + ' ' + s.name) + '</td><td class="r">' + ha(s.area_m2) + '</td><td class="r">' + pct(s.share) + '</td><td class="r">' + s.expected_ua.toFixed(2) + '</td><td class="r">' + (s.n_planned == null ? '' : int(s.n_planned)) + '</td><td class="r">' + int(s.n_drawn) + '</td><td class="r">' + int(s.n_backup) + '</td></tr>').join('') +
      '<tr class="tot"><td>Total</td><td class="r">' + ha(P.tot) + '</td><td class="r">100.00 %</td><td class="r"></td><td class="r">' + int(P.n) + '</td><td class="r">' + int(D.nMain) + '</td><td class="r">' + int(D.nSpare) + '</td></tr></tbody></table>' +
      '<h2>Files</h2><table class="files"><tbody>' +
      '<tr>' + fname(rec.points_file.name) + '<td>' + int(rec.points_file.rows) + ' points, x and y in ' + esc(crsLong(S.mapCrs)) + '</td><td class="sha">' + esc(rec.points_file.sha256) + '</td></tr>' +
      '<tr>' + fname(rec.points_geojson.name) + '<td>the same points in longitude and latitude (WGS 84)</td><td class="sha">' + esc(rec.points_geojson.sha256) + '</td></tr>' +
      '<tr>' + fname(rec.points_interpreters.name) + '<td>for interpreters: ids and coordinates, no map class</td><td class="sha">' + esc(rec.points_interpreters.sha256) + '</td></tr>' +
      (M.source ? '<tr>' + fname(M.name) + '<td>the map, built from ' + M.source.items.length + (M.source.items.length === 1 ? ' tile' : ' tiles') + ' of ' + esc(M.source.collection) + ' (pixel checksum)</td><td class="sha">' + esc(M.contentSha) + '</td></tr>'
        : '<tr>' + fname(M.name) + '<td>the map, ' + sizeText(M.size) + '</td><td class="sha">' + esc(rec.map.sha256 || 'not computed') + '</td></tr>') +
      (rec.aoi ? (rec.aoi.sha256 ? '<tr>' + fname(rec.aoi.name) + '<td>the area of interest</td><td class="sha">' + esc(rec.aoi.sha256) + '</td></tr>'
        : '<tr><td>' + esc(rec.aoi.name) + '</td><td>the area of interest (checksum of its geometry)</td><td class="sha">' + esc(rec.aoi.drawn.geometry_sha256) + '</td></tr>') : '') + '</tbody></table>' +
      (cut ? '<p class="muted cut">Long file names are shortened in this table (…). The sampling record holds them in full.</p>' : '') +
      '<h2>Notes</h2><ul>' + rec.notes.filter((n) => !(lic && /^Map source and licence: /.test(n))).map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul>' +   // the licence has its row above
      '<h2>References</h2><ol>' + REFS.slice(0, P.strat ? 2 : 3).map((r) => '<li>' + r + '</li>').join('') + '</ol>' +
      '<div class="foot">Made with ' + esc(PV.APP) + ' ' + esc(PV.VERSION) + ', free software (AGPL-3.0-or-later), ' + esc(PV.REPO) + '. Remote Sensing and GIS research group, Department of Geography, University of the Aegean. The map stayed on the computer of the user; this plan was built in the browser.</div>' +
      '</div></body></html>';
    return h;
  }

  /* ---------------------------------------------- checks ---------------------------------------------- */
  function checks() {
    const C = [], add = (g, st, t, d) => C.push({ g, st, t, d: d || '' });
    const M = S.map;
    if (!M) add('Map', S.mapErr ? 'fail' : 'pend', S.mapErr ? 'Map not readable' : 'Open a classified map', S.mapErr);
    else if (M.kind === 'raster') {
      const R = M.R;
      if (M.source) add('Map', 'pass', M.source.title + ' from Planetary Computer', R.W + ' × ' + R.H + ' px, ' + PV.landcover.sizeText(M.source.area_lonlat) + ', held in memory. ' + M.source.licence + '.');   // a ready land cover map
      else add('Map', 'pass', 'GeoTIFF readable', R.W + ' × ' + R.H + ' px, ' + R.dtype + (R.nb > 1 ? ', ' + R.nb + ' bands' : ''));
      if (R.nb > 1) add('Map', 'warn', 'More than one band', 'Band 1 is read as the class code.');
      if (R.isFloat && R.nb > 1) add('Map', 'fail', 'This looks like an image, not a classified map', R.nb + ' bands of decimal values. Open a map with one band of whole-number class codes.');
      else add('Map', R.isFloat ? 'warn' : 'pass', R.isFloat ? 'Decimal values, not class codes' : 'Whole-number class codes', R.isFloat ? 'A classified map normally stores whole numbers. Each distinct value is treated as a class.' : '');
      if (R.rotated) add('Map', 'fail', 'Rotated grid', 'Rotated or sheared rasters are not supported. Warp it to a north-up grid first.');
      add('Map', R.nodata != null ? 'pass' : 'warn', R.nodata != null ? 'NoData ' + PV.raster.nodataText(R.nodata, R.dtype) : 'No NoData value declared', R.nodata != null ? 'No point is placed on it.' : 'Every value counts as a class, also 0. Leave it out in step 3 if it is not a class.');
    } else {
      add('Map', 'pass', M.format + ' readable', plural(M.feats.length, 'polygon') + (M.layer ? ', layer ' + M.layer : '') + (M.skipped ? ', ' + M.skipped + ' features without polygons ignored' : ''));
      add('Map', M.classField ? 'pass' : 'fail', M.classField ? 'Class field "' + M.classField + '"' : 'Choose the class field', M.classField ? '' : 'The field that holds the class of each polygon (step 1).');
    }
    if (M) {
      if (!S.mapCrs) add('Map', 'fail', 'No coordinate system', 'Set it in step 1 (EPSG code, WKT or PROJ).');
      else if (S.mapCrs.missingDef) add('Map', 'fail', 'EPSG:' + S.mapCrs.code + ' not built in', 'Paste its WKT or PROJ text in step 1.');
      else {
        add('Map', 'pass', crsLong(S.mapCrs), S.mapCrs.source);
        if (looksLikeDegrees()) add('Map', 'warn', 'The coordinates look like degrees', 'The coordinate system is projected (' + crsShort(S.mapCrs) + '), but the map extent lies between -180 and 180 across and between -90 and 90 up, ' + (M.kind === 'raster' ? 'with pixels smaller than one map unit' : 'as longitude and latitude do') + '. Areas and distances would then be wrong by many orders of magnitude. If the file is in longitude and latitude, set EPSG:4326 (or its own geographic system) in step 1.');
        if (!isDeg() && toMeter() !== 1) add('Map', 'warn', 'Map units are not metres', 'One map unit is ' + sig(toMeter(), 6) + ' m. Distances are converted; class areas are in square map units, which does not change their shares.');
      }
      if (M.sha256 == null && !M.source) add('Map', 'warn', 'SHA-256 not computed', 'The file is larger than ' + Math.round(MC.HASH_MAX_BYTES / 1048576) + ' MB. The sampling record says so.');
    }

    if (PV.guide.isSkipped(GPAGE, 1)) PV.guide.ledger(GPAGE).forEach((c) => add(c.g, c.st, c.t, c.d));
    else if (S.aoiErr) add('Area of interest', 'fail', 'Area of interest not readable', S.aoiErr + ' Open another file, or skip this step.');
    else if (S.aoi) {
      const c = aoiCrs();
      if (S.aoi.drawn) {                                    // drawn on the map, or opened from a file saved here
        const src = S.drawn.src;
        add('Area of interest', 'pass', plural(S.aoi.nPolys, 'polygon') + ' drawn on the map', (src ? 'Opened from ' + src.name + '. ' : '') + ha(AD.totalArea(S.drawn.polys)) + ' ha in total. The sampling record keeps the polygons.');
        if (src && src.match === false) add('Area of interest', 'warn', 'Changed after it was saved', 'The checksum in ' + src.name + ' is not that of its polygons now: they were changed in another program. They are used as they are.');
        if (S.drawn.over.length) add('Area of interest', 'warn', 'Polygons overlap', 'The total area counts the shared part twice. The sample does not: a place is inside the area of interest once.');
        const pl = S.areaState === 'done' && S.classes.length ? drawnPlace() : { out: [] };
        if (pl.out.length) { const t = numList(pl.out); add('Area of interest', 'warn', t.charAt(0).toUpperCase() + t.slice(1) + (pl.out.length === 1 ? ' lies' : ' lie') + ' outside the map', (pl.out.length === 1 ? 'It adds' : 'They add') + ' no points. Move ' + (pl.out.length === 1 ? 'it' : 'them') + ' inside the dashed line, or delete ' + (pl.out.length === 1 ? 'it' : 'them') + '.'); }
      } else add('Area of interest', 'pass', S.aoi.format + ' readable', plural(S.aoi.nPolys, 'polygon') + ' in ' + S.aoi.name);
      if (!c) add('Area of interest', 'fail', 'No coordinate system', 'Set the coordinate system of the map first.');
      else if (c.missingDef) add('Area of interest', 'fail', 'EPSG:' + c.code + ' not built in', 'Paste its WKT or PROJ text in step 2.');
      else if (S.aoi.assumed && !S.aoi.crs) add('Area of interest', 'warn', 'Coordinate system assumed', 'The file does not name one, so the system of the map is used. Set it in step 2 if that is wrong.');
      else add('Area of interest', 'pass', crsLong(c), c.source + (S.mapCrs && !PV.crs.same(c, S.mapCrs) ? '. Reprojected to the map system.' : ''));
    } else add('Area of interest', 'pass', 'No area of interest', 'Points may fall anywhere on the map. This step is optional.');

    const inc = included();
    if (S.areaState === 'running') add('Classes', 'pend', 'Measuring the class areas', '');
    else if (S.areaState === 'error') add('Classes', 'fail', 'Class areas could not be measured', S.areaMsg);
    else if (S.areaState === 'toolarge') add('Classes', 'fail', someOvr() ? 'The map is too large to read, and so are its overviews' : 'The map is too large to read and has no overviews', canOvr() ? 'Press Build overviews in step 1.' : someOvr() ? 'Remove them and add new ones inside the file, then open it again: ' + PV.raster.ovrCmd('clean', M.name) + ', then ' + PV.raster.ovrCmd('map', M.name) + '.' : 'Add overviews inside the file, then open it again: ' + PV.raster.ovrCmd('map', M.name) + '. See "Prepare your files" on the start page.');
    else if (S.areaState === 'done') {
      add('Classes', S.areas.approximate ? 'warn' : 'pass', 'Class areas measured', S.areas.how);
      if (S.grid && !S.grid.exact && M.kind === 'raster') add('Classes', 'warn', 'Small patches may be missed', 'One cell of ' + S.grid.level + ' covers ' + cellText(S.grid) + ' pixels. A class made of patches smaller than that can lose half of its area or more here, and only the patches the overview shows can receive points. If such a class matters, build the overviews with nearest-neighbour resampling (gdaladdo --config TIFF_USE_OVR NO -r nearest) or use a smaller map.');
      if (!S.classes.length) add('Classes', 'fail', S.aoi && S.aoi.drawn ? 'The polygons lie outside the map' : S.aoi ? 'The area of interest does not overlap the map' : 'No class found on the map',
        S.aoi && S.aoi.drawn ? 'Draw them inside the dashed line in step 2.' : S.aoi ? 'Most likely a wrong coordinate system for one of the two files.' : '');
      else {
        const ex = S.classes.filter((c) => !c.include), nm = inc.map((c) => c.name.trim().toLowerCase()), dn = inc.find((c, i) => nm.indexOf(nm[i]) !== i);
        if (dn) add('Classes', 'fail', 'Class names must be unique', '"' + dn.name + '" is there twice. Give each class its own name in step 3.');   // the rule of the labelling page
        if (S.classes.some((c) => c.nameSrc === 'source')) add('Classes', 'pass', 'Class names from ' + (M.source ? M.source.title : 'the file'), 'From the class table of the map. You can rename classes in step 3.');
        const named = (l) => l.map((c) => c.code + (c.name !== c.code ? ' ' + c.name : '')).join(', ') + '.';
        const leftOut = (l) => { const page = l.filter((c) => c.auto), you = l.filter((c) => !c.auto); return [you.length ? 'Left out by you: ' + named(you) + ' It can still be the class of a point: keep it in the class list for labelling.' : '', page.length ? 'Left out because it is not land cover (tick it in step 3 to include it): ' + named(page) : ''].filter(Boolean).join(' '); };
        add('Classes', inc.length ? (ex.length ? 'warn' : 'pass') : 'fail', inc.length ? plural(inc.length, 'class', 'classes') + ' in the sample' : 'No class left in the sample', ex.length ? leftOut(ex) : '');
        if (S.classList && S.classList.how === 'order' && S.classes.some((c) => c.nameSrc === 'list')) add('Classes', 'warn', 'Class names matched by order', 'The list ' + S.classList.file + ' has no code column. Check in step 3 that each name sits on the right code.');
        if (S.classes.some((c) => c.nameSrc === 'preset')) add('Classes', 'warn', 'Names from the ESA WorldCover preset', (declaresWorldCover() ? 'The file points to ESA WorldCover' : 'You asked for the preset') + '. Check the names in step 3.');
        const frac = M.kind === 'raster' ? S.classes.find((c) => Number.isFinite(+c.code) && !Number.isInteger(+c.code)) : null;
        if (frac || (M.kind === 'raster' && S.classes.length > 256)) add('Classes', 'fail', 'This looks like an image, not a classified map', (frac ? 'The raster holds decimal values such as ' + frac.code + '. ' : 'The raster holds ' + S.classes.length + ' different values. ') + 'Open a map of whole-number class codes.');
        else if (S.classes.length > 60) add('Classes', 'warn', S.classes.length + ' different values', 'This is many for a classified map. Check that the file holds class codes.');
      }
    } else if (M) add('Classes', 'pend', 'Class areas not measured yet', 'They are measured as soon as the map has a coordinate system' + (M.kind === 'vector' ? ' and a class field.' : '.'));

    const P = S.areaState === 'done' ? plan() : null;
    if (P) {
      const D = S.design;
      if (!(D.targetSe > 0 && D.targetSe < 0.5)) add('Design', 'fail', 'Target standard error out of range', 'Use a value between 0 and 0.5, for example 0.01.');
      else if (!(P.n > 0)) add('Design', 'fail', 'No points asked for', 'Set the number of points in step 4.');
      else if (P.n > N_MAX) add('Design', 'fail', 'Too many points', int(P.n) + ' points were asked for; this page draws at most ' + int(N_MAX) + '. Set a smaller number in step 4.');
      else {
        add('Design', 'pass', DESIGNS[P.type] + (P.strat ? ', ' + ALLOCS[P.alloc].toLowerCase() + ' allocation' : '') + ', n = ' + int(P.n), P.type === 'systematic' ? 'Grid spacing ' + metres(+P.spacing.toFixed(1)) + '. The number of points drawn depends on where the grid falls.' : 'The formula gives ' + int(P.size.n) + ' for a standard error of ' + sig(D.targetSe) + '.');
        const npx = S.grid && S.grid.exact && S.map.kind === 'raster' ? P.C.reduce((a, c) => a + (c.pixels || 0), 0) : null;
        if (npx != null && P.n > npx) add('Design', 'fail', 'More points than pixels', int(P.n) + ' points were asked for, but the classes of the sample have ' + int(npx) + ' pixels and no pixel is used twice. Set a smaller number in step 4.');
        else if (npx != null && P.n > 0.2 * npx) add('Design', 'warn', 'The sample is a large part of the map', int(P.n) + ' points on ' + int(npx) + ' pixels (' + pct(P.n / npx, 0) + '). Check the number of points in step 4.');
        if (D.nUser != null && P.alloc !== 'custom' && P.n < P.size.n) add('Design', 'warn', 'Fewer points than the formula gives', 'Expected standard error of overall accuracy ' + (Number.isFinite(P.seExp) ? P.seExp.toFixed(4) : 'n/a') + ', target ' + sig(D.targetSe) + '.');
        if (P.strat) {
          const zero = P.C.filter((c, i) => P.nh[i] < 2);
          if (zero.length) add('Design', 'warn', 'Fewer than 2 points in a class', zero.map((c) => c.name).join(', ') + '. The variance of a class cannot be estimated from one point.');
          else { const few = P.C.filter((c, i) => P.nh[i] < 20); if (few.length) add('Design', 'warn', 'Fewer than 20 points in ' + plural(few.length, 'class', 'classes'), few.map((c) => c.name).join(', ') + '. Their accuracies will have wide intervals. The compromise allocation gives small classes more points.'); }
          if (P.C.length < 2) add('Design', 'warn', 'Only one class', 'A stratified sample with one class is a simple random sample.');
        }
      }
      const cons = S.cons, F = feasibility(P), bad = F.filter(tight), room = bufferRoom();
      if (room && room.none) add('Constraints', 'fail', 'The edge buffer leaves no room', noRoom());
      if (P.type === 'systematic') add('Constraints', 'pass', 'Edge buffer ' + (cons.edge > 0 ? metres(cons.edge) : 'none'), 'Minimum distance and spare points do not apply to a systematic sample.');
      else {
        add('Constraints', 'pass', 'Minimum distance ' + (cons.minDist > 0 ? metres(cons.minDist) : 'none') + ', edge buffer ' + (cons.edge > 0 ? metres(cons.edge) : 'none'), 'Spare points: ' + spareText(P) + '. NoData is never sampled.');
        if (bad.length && !(room && room.none)) add('Constraints', 'warn', 'Some points may not fit', bad.map((f) => (f.cells != null && f.want > f.cells ? f.name + ' has ' + (room ? 'about ' : '') + int(f.cells) + ' pixels ' + (room ? metres(cons.edge) + ' from the edge ' : '') + 'for ' + f.want + ' points' : 'about ' + Math.min(f.want, f.typical) + ' of ' + f.want + ' fit in ' + f.name + ' at ' + metres(cons.minDist) + ' apart')).join('; ') + '. Step 5 offers the choices.');
      }
      const D2 = S.draw;
      if (D2.state === 'running') add('Draw', 'pend', 'Drawing the points', D2.msg || '');
      else if (D2.state === 'error') add('Draw', 'fail', 'The points could not be drawn', D2.msg);
      else if (D2.state === 'done') {
        add('Draw', D2.pts.length ? 'pass' : 'fail', int(D2.nMain) + ' points drawn' + (D2.nSpare ? ' and ' + int(D2.nSpare) + ' spare' : ''), 'Seed ' + D2.seed + ', ' + (D2.ms / 1000).toFixed(1) + ' s.');
        if (D2.short.length) add('Draw', D2.choice ? 'warn' : 'fail', D2.choice ? 'Fewer points than planned in ' + plural(D2.short.length, 'class', 'classes') : 'Choose what to do about the points that did not fit', D2.short.map((s) => shortSentence(s, D2.cons.minDist)).join(' ') + (D2.choice ? ' You chose to take fewer there. The record says so.' : ''));
        if (!D2.exact && D2.all.read > 0) add('Draw', 'warn', 'Proposed on ' + D2.level, pct(D2.all.rejClass / D2.all.read, 1) + ' of the places read at full resolution had another class and were dropped.');
      } else add('Draw', 'pend', 'Points not drawn yet', 'Open step 6 and press Draw the points.');
    }
    return C;
  }
  const blocking = () => checks().filter((c) => c.g !== 'Draw' && (c.st === 'fail' || c.st === 'pend'));
  const exportReady = () => S.draw.state === 'done' && !!S.out && S.draw.pts.length > 0 && !!S.draw.choice;
  function renderChecks() {
    saveSoon();                                            // what the user set is kept in this browser (see below)
    let g = '';
    $('checkList').innerHTML = checks().map((c) => {
      const head = c.g !== g ? '<div class="ckgroup">' + c.g + '</div>' : ''; g = c.g;
      const ic = { pass: '✓', warn: '!', fail: '✕', pend: '·' }[c.st];
      return head + '<div class="ck ' + c.st + '"><span class="ic" aria-label="' + c.st + '">' + ic + '</span><div class="t"><b>' + esc(c.t) + '</b>' + (c.d ? '<div class="d">' + esc(c.d) + '</div>' : '') + '</div></div>';
    }).join('');
  }

  /* ---------------------------------------------- the map ---------------------------------------------- */
  let MV = null;
  const layers = { outline: null, overlay: null, aoi: null, points: null, key: {}, bounds: null, pbounds: null, msg: '' };
  function mapView() {
    if (MV || !PV.mapview.ok()) return MV;
    MV = PV.mapview.create();
    const q = (k) => MV.el.querySelector('[data-mv="' + k + '"]');
    q('show').parentNode.lastChild.textContent = ' My map';
    q('fitr').textContent = 'Zoom to the map';
    q('show').onchange = () => { if (layers.overlay) { if (q('show').checked) layers.overlay.addTo(MV.map); else MV.map.removeLayer(layers.overlay); } syncBar(); };
    q('op').oninput = () => setOpacity(+q('op').value / 100);
    q('fitr').onclick = () => fitTo(layers.bounds);
    q('fitp').onclick = () => fitTo(layers.pbounds);
    q('op').value = 70;
    MV.el.insertAdjacentHTML('beforeend', '<div class="muted" id="mapmsg"></div>');
    return MV;
  }
  function syncBar() {
    if (!MV) return;
    const q = (k) => MV.el.querySelector('[data-mv="' + k + '"]');
    q('show').disabled = !layers.overlay; q('op').disabled = !layers.overlay || !q('show').checked;
    q('fitr').disabled = !layers.bounds; q('fitp').disabled = !layers.pbounds;
    const m = MV.el.querySelector('#mapmsg'); if (m) m.textContent = layers.msg;
  }
  function setOpacity(v) {
    const o = layers.overlay; if (!o) return;
    if (o.setOpacity) o.setOpacity(v); else o.setStyle({ fillOpacity: v, opacity: Math.min(1, v + 0.1) });
  }
  function fitTo(b) {
    if (!MV || !b || !b.isValid()) return;
    const s = MV.map.getSize(); if (!MV.el.isConnected || !s.x || !s.y) return;
    MV.map.fitBounds(b, { padding: [18, 18], animate: false });
  }
  const drop = (k) => { if (layers[k]) { MV.map.removeLayer(layers[k]); layers[k] = null; } };
  /* the class picture of a raster for the map: the colours of the classes, on a copy small enough to warp */
  async function rasterOverlay(my) {
    const R = S.map.R, g = S.grid, step = Math.max(1, Math.ceil(Math.sqrt(g.w * g.h / 1.4e6))), sw = Math.floor(g.w / step), sh = Math.floor(g.h / step);
    if (!sw || !sh) return null;
    /* while polygons are drawn on the map, the whole map stays in view: no mask, and also the classes that are not inside the polygons */
    const whole = drawingAoi(), mask = whole ? null : S.mask, cols = {};
    (whole ? Object.keys(seen).map((k) => seen[k]) : S.classes).forEach((c) => { cols[c.code] = c.colour; });
    const rgb = Object.keys(cols).reduce((m, code) => { const hx = toHex(cols[code]) || '#888888'; m[code] = [parseInt(hx.slice(1, 3), 16), parseInt(hx.slice(3, 5), 16), parseInt(hx.slice(5, 7), 16)]; return m; }, {});
    const lut = g.codes.map((c) => rgb[c] || null);
    const bands = [new Int16Array(sw * sh), new Int16Array(sw * sh), new Int16Array(sw * sh)];
    const off = Math.floor(step / 2);
    for (let r = 0; r < sh; r++) for (let c = 0; c < sw; c++) {
      const k = g.idx[(r * step + off) * g.w + c * step + off], col = k === g.NONE ? null : lut[k], o = r * sw + c;
      if (!col || (mask && !(mask[(r * step + off) * g.w + c * step + off] & 1))) { bands[0][o] = bands[1][o] = bands[2][o] = -1; continue; }
      bands[0][o] = col[0]; bands[1][o] = col[1]; bands[2][o] = col[2];
    }
    bands.width = sw; bands.height = sh;
    const img = { getWidth: () => sw, getHeight: () => sh, readRasters: async () => bands };
    const proxy = { isFile: true, img, ovr: [], nb: 3, nodata: -1, W: sw * step * g.fx, H: sh * step * g.fy, origin: R.origin, res: R.res, bbox: R.bbox };
    const p = await PV.mapview.buildPreview(proxy, S.mapCrs, { roles: ['Red', 'Green', 'Blue'], stretch: { band: [[0, 255], [0, 255], [0, 255]] } });
    if (my !== token || !p) return null;
    return window.L.imageOverlay(p.url, p.bounds, { opacity: 0.7, pane: 'pvraster', className: 'pvmap-ovl', interactive: false });
  }
  function ringsLatLng(polys, tr) {
    return polys.map((rings) => rings.map((r) => { const a = []; for (let i = 0; i < r.length; i += 2) { const t = tr(r[i], r[i + 1]); if (Number.isFinite(t[0]) && Number.isFinite(t[1])) a.push([Math.max(-85, Math.min(85, t[1])), t[0]]); } return a; }));
  }
  /* bring the map layers in line with the state; cheap when nothing changed */
  async function updateMap() {
    if (!mapView()) return;
    const L = window.L, M = S.map, K = layers.key, my = token;
    const geoKey = M && crsOk() ? M.name + '|' + M.size + '|' + (M.contentSha || '') + '|' + S.mapCrs.def + '|' + (M.classField || '') : '';   // contentSha: two ready maps can share a name
    if (geoKey !== K.geo) {
      K.geo = geoKey; K.ovl = ''; drop('outline'); drop('overlay'); layers.bounds = null; layers.msg = ''; MV.showKey(null);
      if (geoKey) {
        try {
          const ring = M.kind === 'raster' ? PV.mapview.footprint(M.R, S.mapCrs) : (() => { const b = M.bbox, tr = PV.crs.transformer(S.mapCrs, PV.crs.fromEpsg(4326)); return [[b[0], b[3]], [b[2], b[3]], [b[2], b[1]], [b[0], b[1]]].map((p) => { const t = tr(p[0], p[1]); return [t[1], t[0]]; }); })();
          layers.outline = L.featureGroup([L.polygon(ring, { color: '#fff', weight: 3.5, fill: false, interactive: false }), L.polygon(ring, { color: '#192a3d', weight: 1.5, dashArray: '6 4', fill: false, interactive: false })]).addTo(MV.map);
          layers.bounds = layers.outline.getBounds(); fitTo(layers.bounds);
          MV.showKey(M.kind === 'raster' ? 'Dashed line: the edge of the map' + (M.source ? '' : ' file') + '. NoData inside it is not drawn.' : 'Dashed line: the extent of the polygons in the file.');
        } catch (e) { layers.msg = e.message; }
      }
    }
    const ovlKey = geoKey && S.areaState === 'done' ? geoKey + '|' + (drawingAoi() ? 'drawing|' + Object.keys(seen).map((k) => k + seen[k].colour).join(',') : (S.aoi ? S.aoi.sha256 : '') + '|' + S.classes.map((c) => c.code + c.colour).join(',')) : '';
    if (ovlKey !== K.ovl) {
      K.ovl = ovlKey; drop('overlay');
      if (ovlKey) {
        try {
          if (M.kind === 'raster') {
            const o = await rasterOverlay(my);
            if (my !== token || K.ovl !== ovlKey) return;
            layers.overlay = o; layers.msg = 'Your map in its class colours, from ' + S.grid.level + ', reprojected in your browser.';
          } else {
            const nv = M.feats.reduce((a, f) => a + f.polys.reduce((b, rings) => b + rings[0].length / 2, 0), 0);
            if (nv <= VECTOR_DRAW_MAX) {
              const tr = PV.crs.transformer(S.mapCrs, PV.crs.fromEpsg(4326)), col = new Map(S.classes.map((c) => [c.code, c.colour])), grp = [];
              for (const f of M.feats) { const v = f.attrs[M.classField], c = v == null ? null : col.get(String(v)); if (!c) continue; grp.push(L.polygon(ringsLatLng(f.polys, tr), { stroke: false, fillColor: c, fillOpacity: 0.7, interactive: false })); }
              layers.overlay = L.featureGroup(grp); layers.msg = 'Your polygons in their class colours.';
            } else layers.msg = 'Only the extent of your map is shown: it has too many vertices to draw here.';
          }
          const q = (k) => MV.el.querySelector('[data-mv="' + k + '"]');
          if (layers.overlay) { if (q('show').checked) layers.overlay.addTo(MV.map); setOpacity(+q('op').value / 100); }
        } catch (e) { console.warn('map preview', e); layers.msg = 'The picture of your map could not be made; the outline is still correct.'; }
      }
    }
    const A = S.areaState === 'done' && S.areas.aoi && !drawingAoi() ? S.areas.aoi : null, aoiKey = A ? S.aoi.sha256 + '|' + geoKey + '|' + (aoiCrs().def || '') : '';   // while the drawing tool is on, it shows the polygons
    if (aoiKey !== K.aoi) {
      K.aoi = aoiKey; drop('aoi');
      if (A) { const tr = PV.crs.transformer(S.mapCrs, PV.crs.fromEpsg(4326)); layers.aoi = L.polygon(ringsLatLng(A.polys, tr), { color: '#2872fa', weight: 2.5, fill: false, interactive: false }).addTo(MV.map); }
    }
    const D = S.draw, ptsKey = D.state === 'done' ? D.created + '|' + D.pts.length + '|' + S.classes.map((c) => c.colour).join(',') : '';
    if (ptsKey !== K.pts) {
      K.pts = ptsKey; drop('points'); layers.pbounds = null;
      if (ptsKey && D.pts.length) {
        const grp = [], ll = [], tips = D.pts.length <= 5000, col = D.P.C.map((c) => c.colour);
        for (const p of D.pts) {
          const m = L.circleMarker([p.lat, p.lon], p.backup ? { radius: 4.5, color: col[p.ci], weight: 2, fillColor: '#fff', fillOpacity: 1 } : { radius: 4.5, color: '#192a3d', weight: 1, fillColor: col[p.ci], fillOpacity: 1 });
          if (tips) m.bindTooltip(esc(p.id) + ' ' + esc(p.name) + (p.backup ? ' (spare)' : ''), { direction: 'top', offset: [0, -4] });
          grp.push(m); ll.push([p.lat, p.lon]);
        }
        layers.points = L.featureGroup(grp).addTo(MV.map); layers.pbounds = L.latLngBounds(ll).pad(0.05);
      }
    }
    syncBar();
  }
  function mountMap() {
    const host = $('maphost'); if (!host) return;
    if (!mapView()) { host.innerHTML = '<div class="note">The map cannot be shown here (the map library did not load). Everything else works.</div>'; return; }
    host.appendChild(MV.el); MV.attached();
    updateMap().then(() => { if (MV.el.isConnected && layers.bounds && layers.key.fit !== layers.key.geo) { layers.key.fit = layers.key.geo; fitTo(layers.bounds); } });
  }
  const mapStatus = () => ({ ready: !!MV, outline: !!layers.outline, overlay: !!layers.overlay, aoi: !!layers.aoi, points: layers.points ? layers.points.getLayers().length : 0, msg: layers.msg, base: MV ? MV.status() : null });

  /* ---------------------------------------------- the work kept in this browser ----------------------------------------------
     From the moment a map is open, what the user set is written to this browser after every change (js/session.js): the
     map by name and checksum (a ready land cover map by its record), the area of interest (a file by name and checksum,
     drawn polygons whole), classes, design, constraints, seed, and whether points were drawn. The points themselves are
     not kept: the same seed and inputs give them again, and their checksum is compared with the one saved. */
  const fileId = (M) => ({ sha256: M.sha256, size: M.size, fingerprint: M.kind === 'raster' ? M.R.fingerprint : null });
  const notTheFile = (got, want, what) => (want.builtFrom && got === want.builtFrom ? got + ' is the file the copy was made from. Open the copy with overviews, ' + want.name + (want.builtSaved === 'file' ? ', from the folder you saved it in.' : ', which the browser saved to your downloads.')
    : got + ' is not the ' + what + ' of the saved session' + (got === want.name ? ': it has the same name but other contents.' : '. Open ' + want.name + '.'));
  const userCrs = (c) => (c && /set by you/.test(c.source || '') ? { code: c.code || null, def: c.def || null, name: c.name || '', units: c.units || '', source: c.source } : null);
  function saveSession() {                                          // false: the browser could not keep it
    const M = S.map;
    if (SES.resume || !M || S.mapBusy) return;                      // nothing to keep yet, or a session is still coming back
    SES.wf = SS.folder(SES.wf);
    const D = S.drawn, A = S.aoi, dr = S.draw, U = PV.lcState || {};
    const data = {
      v: 1, app_version: PV.VERSION, step: S.step, visited: Array.from(S.visited),
      map: M.source ? { kind: 'ready', name: M.name, source: PV.landcover.recordSource(M), contentSha: M.contentSha }
        : { kind: 'file', name: M.name, size: M.size, sha256: M.sha256 == null ? null : M.sha256, type: M.kind, fingerprint: M.kind === 'raster' ? M.R.fingerprint : null, layer: M.layer || null, classField: M.classField || null,
          contentSha: M.contentSha || null, builtFrom: M.builtFrom || null, builtSaved: M.builtSaved || null },
      mapCrs: userCrs(S.mapCrs),
      aoi: !A ? null : A.drawn ? { kind: 'drawn' } : { kind: 'file', name: A.name, size: A.size, sha256: A.sha256, crs: userCrs(A.crs), fromReadyMap: !!A.fromReadyMap },
      drawn: { open: D.open, dirty: D.dirty, src: D.src, polys: D.polys.map((p) => ({ name: p.name, note: p.note, ring: p.ring })) },
      skipped: PV.guide.skipped(GPAGE),
      seen: Object.keys(seen).reduce((o, k) => { const c = seen[k]; o[k] = { name: c.name, nameSrc: c.nameSrc, colour: c.colour, include: c.include, auto: c.auto, U: c.U, guide: c.guide }; return o; }, {}),
      preset: S.preset, classList: S.classList, design: S.design, cons: S.cons, seed: S.seed, carry: S.carry,
      draw: dr.state === 'done' && S.out ? { seed: dr.seed, created: dr.created, choice: dr.choice, n: dr.pts.length, sha256: S.out.rec.points_file.sha256, saved: filesSaved() } : null,
      lc: { src: U.src, areaMode: U.areaMode, box: U.box }
    };
    if (!SS.put(PAGE, { id: SES.id, updated: new Date().toISOString(), title: M.name, step: S.step, sub: dr.state === 'done' ? plural(dr.nMain, 'point') + ' drawn' : 'no points drawn yet', wf: SES.wf || undefined, data })) return false;
    SS.claim(PAGE, SES.id);                                         // one tab per session (js/session.js)
    if (SES.hDirty) { SES.hDirty = false; SS.saveHandles(PAGE, SES.id, { map: SES.handles.map, aoi: SES.handles.aoi }); }
  }
  const saveSoon = () => { clearTimeout(SES.t); SES.t = setTimeout(saveSession, SES.hDirty ? 0 : 400); };   // at once when a file came with a new handle: it is written well before a reload can come
  window.addEventListener('pagehide', () => { clearTimeout(SES.t); saveSession(); });

  /* "Continue": the session e comes back. The click is what lets the browser ask to read the remembered files. */
  async function resumeStart(e) {
    const RS = (SES.resume = { id: e.id, data: e.data, got: {}, msg: '', busy: '', retry: false, handles: null, applied: false, asking: false, aoiFile: null, aoiAsk: null, triedAoi: false });
    SES.wf = e.wf || null;
    try {
      S.step = 0; rerender();
      RS.handles = await SS.loadHandles(PAGE, e.id);
      if (SES.resume !== RS) return;
      if (e.data.map.kind !== 'ready') { await resumeOpen(); return; }
      /* a ready map takes a while to read: the browser is asked about the area file now, while the click still counts */
      const h = RS.handles, d = e.data;
      if (h && h.aoi && d.aoi && d.aoi.kind === 'file') RS.aoiAsk = SS.openHandle(h.aoi);
      await resumeReady();
    } catch (err) { resumeBroken(RS, err); }
  }
  /* The remembered files, as far as the browser lets the page read them. The browser asks about each file, and asking
     needs a click that is a few seconds old at most: the map and the area file are asked for together, before either is read. */
  async function resumeOpen() {
    const RS = SES.resume, h = RS && RS.handles;
    if (!RS || RS.asking) return;
    const d = RS.data, ask = [], areaLeft = () => !!d.aoi && d.aoi.kind === 'file' && !RS.got.aoi;
    /* a map the user opened by hand goes on by itself (openMap): only an area file still to come needs another round here. A
       second round beside the first one would cancel the drawing of the points (the store of the handles can answer late) */
    if (h && h.map && !RS.got.map && d.map.kind === 'file') ask.push({ h: h.map, map: true });
    if (h && h.aoi && !RS.got.aoi && !RS.aoiFile && d.aoi && d.aoi.kind === 'file') ask.push({ h: h.aoi });
    if (!ask.length) { if (RS.got.map && areaLeft()) await resumeGo(); else rerender(); return; }
    RS.asking = true; RS.msg = ''; RS.busy = 'Opening the remembered files…'; rerender();
    let rs;
    try { rs = await SS.openHandles(ask.map((a) => a.h)); } finally { RS.asking = false; RS.busy = ''; }
    if (SES.resume !== RS) return;
    const no = SS.handlesMsg(rs.filter((r) => !r.file));
    let mapFile = null;
    ask.forEach((a, i) => { if (!rs[i].file) return; if (a.map) mapFile = rs[i].file; else RS.aoiFile = rs[i].file; });
    if (mapFile) await openMap(mapFile, { handle: h.map });         // goes on to the area file by itself
    else if (RS.got.map && areaLeft()) await resumeGo();
    else rerender();
    if (SES.resume === RS && no && !RS.msg.includes(no)) { RS.msg = [RS.msg, no].filter(Boolean).join(' '); rerender(); }   // said last, so that a file that did come back does not take the message away
  }
  /* a ready land cover map is read again from its record (js/landcover.js) */
  async function resumeReady() {
    const RS = SES.resume, d = RS.data, ac = new AbortController();
    Object.assign(RS, { busy: 'Reading the map again from ' + (d.map.source.provider || 'the catalogue') + '…', msg: '', retry: false, abort: ac }); rerender();
    try {
      const R = await PV.landcover.build(d.map.source, { signal: ac.signal, onProgress: (m) => { const e = $('sessBusy'); if (e) e.textContent = m + '…'; } });
      if (SES.resume !== RS) return;
      const M = PV.landcover.asMap(R);
      RS.changed = !!d.map.contentSha && M.contentSha !== d.map.contentSha;
      if (!RS.changed && d.map.source.loaded_utc) M.source.loaded_utc = d.map.source.loaded_utc;   // the same pixels: the record keeps the moment the map of the sample was read
      gridCache = { M: null, g: null }; seen = {};
      S.mapErr = ''; S.map = M; S.mapCrs = M.crs || null; SES.handles.map = null; SES.hDirty = true;
      S.classes = []; S.preset = false; S.classList = null; S.carry = [];
      invalidateAreas();
      RS.got.map = true; await resumeGo();
    } catch (e) {
      if (SES.resume !== RS) return;
      /* a message of the reader already says what to do; anything else is most likely the connection */
      Object.assign(RS, { busy: '', retry: true, msg: 'The map could not be read again: ' + (e && e.userMsg ? e.userMsg : String((e && e.message) || e).replace(/\.$/, '') + '. Check your connection.') }); rerender();
    }
  }
  /* a saved session this page cannot read (damaged): it is dropped, and the page goes on with what is open */
  function resumeBroken(RS, err) {
    console.warn('saved session', err);
    if (SES.resume !== RS) return;
    resumeStop(); rerender(); if (S.map) measure();
    PV.toast('This saved session cannot be read. Forget it under "Saved in this browser".', 7000);
  }
  /* the map is open: the settings go back in; then the area file, the class areas, and the points drawn again */
  async function resumeGo() { const RS = SES.resume; if (!RS) return; try { await resumeSteps(RS); } catch (err) { resumeBroken(RS, err); } }
  async function resumeSteps(RS) {
    const d = RS.data, M = S.map, D = S.drawn;
    if (!M) return;
    if (!RS.applied) {
      RS.applied = true;
      if (M.kind === 'vector' && d.map.classField && M.fields.includes(d.map.classField)) M.classField = d.map.classField;
      if (!M.source && d.mapCrs) S.mapCrs = d.mapCrs;
      if (!M.source && M.kind === 'raster' && d.map.contentSha && !M.contentSha) { M.contentSha = d.map.contentSha; M.builtFrom = d.map.builtFrom || null; M.builtSaved = d.map.builtSaved || ''; }   // a copy with overviews built here
      seen = {}; Object.keys(d.seen || {}).forEach((k) => { seen[k] = Object.assign({ code: k }, d.seen[k]); });
      S.classes = []; S.preset = !!d.preset; S.classList = d.classList || null;
      S.design = Object.assign({ type: 'stratified-random', alloc: 'compromise', targetSe: DEFAULT_SE, nUser: null, mUser: null, custom: {} }, d.design);
      S.cons = Object.assign({ minDist: 0, edge: 0, backups: 0, spareMode: 'percent', sparePct: SPARE_PCT }, d.cons);
      S.seed = d.seed >>> 0; S.carry = (d.carry || []).slice();
      (d.skipped || []).forEach((s) => PV.guide.setSkipped(GPAGE, s.step, true, s.name));
      const okRing = (r) => Array.isArray(r) && r.length >= 3 && r.every((q) => Array.isArray(q) && q.length >= 2 && Number.isFinite(q[0]) && Number.isFinite(q[1]));
      D.polys.length = 0; ((d.drawn && d.drawn.polys) || []).filter((p) => p && okRing(p.ring)).forEach((p) => D.polys.push({ name: p.name || '', note: p.note || '', ring: p.ring, area: AD.ringArea(p.ring) }));
      Object.assign(D, { src: (d.drawn && d.drawn.src) || null, open: !!(d.drawn && d.drawn.open), dirty: !!(d.drawn && d.drawn.dirty), ask: -1, err: '', pending: null });
      if (DT) DT.setPolys(D.polys);
      if (d.aoi && d.aoi.kind === 'drawn' && D.polys.length) await drawnAoi();
      if (PV.lcState && d.lc) Object.assign(PV.lcState, { src: d.lc.src || PV.lcState.src, areaMode: d.lc.areaMode === 'file' ? 'draw' : d.lc.areaMode || 'draw', box: d.lc.box || null });
    }
    if (d.aoi && d.aoi.kind === 'file' && !RS.got.aoi) {               // the area file: from its handle, else the user opens it in step 2
      if (RS.aoiAsk) {                                                // the browser was asked with the click (resumeStart)
        const q = RS.aoiAsk; RS.aoiAsk = null; rerender();
        const r = await q;
        if (SES.resume !== RS) return;
        if (r.file) RS.aoiFile = r.file; else RS.msg = SS.handlesMsg([r]);
      }
      if (!RS.aoiFile && !RS.triedAoi && RS.handles && RS.handles.aoi) {   // a map opened by hand: the area file comes by itself where the browser needs no question
        RS.triedAoi = true; rerender();
        const hh = RS.handles.aoi; let st = 'prompt';
        try { st = hh.queryPermission ? await hh.queryPermission({ mode: 'read' }) : 'granted'; } catch (e) { st = 'prompt'; }
        if (SES.resume !== RS) return;
        if (st === 'granted') { const r = await SS.openHandle(hh); if (SES.resume !== RS) return; if (r.file) RS.aoiFile = r.file; }
      }
      if (RS.aoiFile) { const f = RS.aoiFile; RS.aoiFile = null; await openAoi(f, { handle: RS.handles && RS.handles.aoi }); return; }
      RS.busy = ''; S.step = 1; rerender(); measure(); return;
    }
    RS.busy = 'Measuring the class areas…'; rerender();
    await measure();
    if (SES.resume !== RS) return;
    let same = null;
    if (d.draw && S.areaState === 'done' && !blocking().length) {
      RS.busy = 'Drawing the points again with seed ' + d.draw.seed + '…'; S.seed = d.draw.seed >>> 0; rerender();
      await runDraw();
      if (SES.resume !== RS) return;
      if (S.draw.state === 'done') {
        S.draw.created = d.draw.created;
        if (S.draw.short.length && d.draw.choice) S.draw.choice = d.draw.choice;
        await buildOut();
        same = S.out.rec.points_file.sha256 === d.draw.sha256;
      }
    }
    const mine = await SS.claim(PAGE, RS.id);                       // false: another tab works on this session
    if (SES.resume !== RS) return;
    if (mine) SES.id = RS.id; else SES.hDirty = true;
    SES.resume = null;
    if (same && d.draw.saved && S.out) SES.saved = { json: S.out.json, keys: new Set(OUT_KEYS) };   // the same files as those that were downloaded
    SES.note = RS.changed ? 'The map read now differs from the one you had: the provider changed the files. The class areas and the points may differ too. Use the files you saved then, or save these again.'
      : same === false ? 'The points drawn now are not the ones you had (' + d.draw.n + ' points, seed ' + d.draw.seed + '): the page or the map changed since. Use the files you saved then, or save these again.'
      : d.draw && same === null ? 'The points could not be drawn again as they were. Check the steps, then draw them again.' : '';
    S.step = Math.max(0, Math.min(STEPS.length - 1, +d.step || 0)); S.visited = new Set((d.visited || []).concat([0, S.step]));
    rerender(); window.scrollTo(0, 0);
    PV.toast((SES.note ? 'Restored, but not as it was. See the note in step 6.' : 'Everything is restored.' + (same ? ' The points are the same as before.' : '')) + (mine ? '' : ' This session is open in another tab too: this tab saves its own copy.'), mine ? 5000 : 9000);
  }
  /* the session that was coming back is left as it is saved; the page goes on with what is open */
  function resumeStop() {
    const RS = SES.resume; if (!RS) return;
    if (RS.abort) RS.abort.abort();
    SES.resume = null;
  }
  /* another work folder was chosen (js/workfolder.js): this sample stays with its own folder, and the page starts clean */
  function cleanPage() {
    token++; drawToken++; drawnTok++; clearTimeout(SES.t); resumeStop();
    if (DT) DT.stop();
    Object.assign(S, fresh()); Object.assign(SES, freshSes());
    if (DT) DT.setPolys(S.drawn.polys);
    gridCache = { M: null, g: null }; seen = {}; autoLine = null; seOwn = false;
    PV.guide.clearSkipped(GPAGE);
    if (PV.lcpanel) PV.lcpanel.clean();
    rerender();
  }
  PV.workfolder.page({
    busy: () => (S.mapBusy || S.aoiBusy || (SES.resume && SES.resume.busy) ? 'a file is still being read' : S.draw.state === 'running' ? 'the points are still being drawn' : ''),
    lost: () => {
      const T = DT && DT.T;
      if (T && T.drawing && T.ring.length) return 'The polygon you are drawing is not closed yet. If you change the folder now, it is lost.';
      return saveSession() === false ? 'This browser cannot keep the sample that is open (its storage is full or blocked). If you change the folder now, it is lost. Save its files first.' : '';
    }
  });
  SS.onFolder({
    wf: () => SES.wf, set: (wf) => { SES.wf = S.map || SES.resume ? wf : null; saveSoon(); },
    aside: () => { clearTimeout(SES.t); const m = SES.resume ? SES.resume.data.map : S.map; saveSession(); return m ? 'The sample of ' + m.name : ''; },
    clean: cleanPage
  });
  /* the top of a step: the bar of a session that is coming back, or the card of a saved one while no map is open */
  function sessTop() {
    const RS = SES.resume;
    if (RS) {
      const d = RS.data, items = [{ label: 'Map', name: d.map.name, ok: !!RS.got.map, auto: d.map.kind === 'ready',
        where: d.map.kind === 'ready' ? 'read again from the catalogue' : d.map.builtFrom ? 'in step 1 (the copy with overviews, ' + (d.map.builtSaved === 'file' ? 'where you saved it)' : 'saved to your downloads)') : 'in step 1',
        okText: d.map.kind === 'file' && !d.map.sha256 ? 'open, checked by its grid and size' : 'open' }];
      if (d.aoi && d.aoi.kind === 'file') items.push({ label: 'Area of interest', name: d.aoi.name, ok: !!RS.got.aoi, where: 'in step 2' });
      return SS.barHtml({ title: 'Continue the saved sample.', items, busy: RS.busy, msg: RS.msg, retry: RS.retry,
        canOpen: !!(RS.handles && ((RS.handles.map && !RS.got.map && d.map.kind === 'file') || (RS.handles.aoi && RS.got.map && !RS.got.aoi && !RS.aoiAsk && d.aoi && d.aoi.kind === 'file'))), stop: RS.got.map ? 'Go on without it' : 'Start new instead' });
    }
    return S.step === 0 && !S.map && !S.mapBusy && !(PV.lcpanel && PV.lcpanel.isOpen()) ? SS.cardHtml(PAGE) : '';
  }
  function wireSess() {
    SS.wireCard(PAGE, resumeStart, rerender);
    const on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    on('sessOpen', () => resumeOpen());
    on('sessRetry', () => resumeReady());
    on('sessStop', () => { resumeStop(); rerender(); if (S.map) measure(); });
  }
  /* the four files of step 6 were downloaded, and nothing changed since: the work is in those files */
  const OUT_KEYS = ['int', 'csv', 'gj', 'json'];
  const filesSaved = () => !!S.out && S.draw.state === 'done' && SES.saved.json === S.out.json && OUT_KEYS.every((k) => SES.saved.keys.has(k));
  /* why leaving the page asks first: a polygon being drawn, polygons not saved, or work that a reload would close. It
     does not ask once the files of step 6 are downloaded (the link to the labelling page is the next thing to press). */
  const leaveWhy = () => { const T = DT && DT.T; return T && T.drawing && T.ring.length ? 'drawing' : S.drawn.dirty && S.drawn.polys.length ? 'polygons' : S.map && !filesSaved() ? 'work' : ''; };

  /* ---------------------------------------------- rendering ---------------------------------------------- */
  let shownStep = -1;
  function renderStep() {
    S.visited.add(S.step);
    if (S.step !== shownStep) { autoLine = null; seOwn = false; shownStep = S.step; }   // the line of step 4 belongs to the change just made there
    $('stepList').innerHTML = STEPS.map((n, i) => {
      const sk = PV.guide.isSkipped(GPAGE, i);
      return '<li><button class="' + (i === S.step ? 'cur ' : '') + (S.visited.has(i) && i !== S.step ? 'done' : '') + (sk ? ' skipped' : '') + '" data-step="' + i + '">' + PV.guide.stepLabel(n, STATUS[i], { skipped: sk }) + '</button></li>';
    }).join('');
    $('stepLegend').innerHTML = PV.guide.legend();
    $('stepList').querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => { S.step = +b.dataset.step; renderStep(); window.scrollTo(0, 0); }));
    if (MV && MV.el.parentNode) MV.el.parentNode.removeChild(MV.el);
    const body = BODY[S.step]();
    const cut = body.indexOf('</p>') + 4, top = sessTop(), last = S.step === STEPS.length - 1;
    /* while a saved session waits (its card, or the bar of one coming back) the "What goes here" box is drawn closed, so the
       button that opens the map stays in view on a laptop screen */
    $('stepBody').innerHTML = top + body.slice(0, cut) + PV.guide.box(Object.assign({ page: GPAGE, step: S.step, name: STEPS[S.step], status: STATUS[S.step], shut: !!top }, GUIDE[S.step])) + body.slice(cut) +
      '<div class="foot">' + (S.step > 0 ? '<button class="btn" id="bk">Back</button>' : '') + (!last ? '<button class="btn' + ((S.step === 0 && (!S.map || (PV.lcpanel && PV.lcpanel.isOpen()))) || (S.step === 1 && aoiLeads()) ? '' : ' pri') + '" id="fw">Continue</button>' : PV.layout ? PV.layout.finish(filesSaved()) : '') + '</div>';   // step 1: plain until a map is open, and while the ready-map panel is open; step 2: plain while Choose the polygons leads
    if ($('bk')) $('bk').onclick = () => { S.step--; renderStep(); window.scrollTo(0, 0); };
    if ($('fw')) $('fw').onclick = () => { S.step++; renderStep(); window.scrollTo(0, 0); };
    /* Finish: the start page. Leaving asks first unless the four files of step 6 are saved (leaveWhy) */
    if ($('fin')) $('fin').onclick = () => { location.href = 'index.html'; };
    if (PV.layout) { PV.layout.markFinish(filesSaved()); PV.layout.tables($('stepBody')); }
    WIRE[S.step]();
    wireSess();
    mountMap();
    if (drawOn() && $('maphost') && drawTool()) DT.show(true); else if (DT) DT.show(false);   // the drawing tool of step 2
    renderChecks();
  }
  /* a field or button of the drawing panel (ids adXxx) that had the focus keeps it */
  const rerender = () => {
    const y = window.scrollY, a = document.activeElement, id = a && /^ad[A-Z]/.test(a.id || '') ? a.id : '', sel = id && a.tagName === 'INPUT' ? [a.selectionStart, a.selectionEnd] : null;
    renderStep(); window.scrollTo(0, y);
    const e = id ? $(id) : null;
    if (e) { e.focus({ preventScroll: true }); if (sel && e.setSelectionRange) e.setSelectionRange(sel[0], sel[1]); }
  };
  /* fixed: the system of a ready land cover map comes with the map itself, so it cannot be changed */
  function crsRow(c, id, fixed) {
    const head = !c ? '<div class="crsrow"><b>not set</b> <span class="src assumed">unknown</span><button class="btn sm" data-chg="' + id + '">Set</button></div>'
      : '<div class="crsrow"><b>' + esc(c.code ? PV.crs.label(c) : c.name) + '</b> ' + (c.code ? esc(c.name) : '') + ' <span class="src' + (/set by you|assumed/.test(c.source) ? ' assumed' : '') + '">' + esc(c.source) + '</span>' + (fixed ? '' : '<button class="btn sm" data-chg="' + id + '">Change</button>') + '</div>';
    if (c && fixed) return head;
    return head + '<div class="edit hidden" id="ed-' + id + '"><div class="muted">EPSG code, WKT or PROJ text. The text of a .prj file works too.</div>' +
      '<div class="row" style="margin-top:6px"><input class="inp" style="flex:1" id="in-' + id + '" placeholder="EPSG:32635"><button class="btn sm" id="ap-' + id + '">Apply</button></div><div class="err" id="er-' + id + '"></div></div>';
  }
  function wireCrs(id, set) {
    const b = document.querySelector('[data-chg="' + id + '"]'); if (!b) return;
    b.onclick = () => $('ed-' + id).classList.toggle('hidden');
    $('ap-' + id).onclick = () => { try { set(PV.crs.parseUser($('in-' + id).value)); } catch (e) { $('er-' + id).textContent = e.message; } };
  }
  const sw = (c) => '<i class="sw" style="background:' + esc(c) + '"></i>';
  const mapHost = (legend) => '<div class="map" style="margin-top:16px"><div id="maphost"></div>' + (legend || '') + '</div>';
  const classLegend = (spare) => (S.classes.length ? '<div class="legend">' + S.classes.filter((c) => c.include).map((c) => '<span>' + sw(c.colour) + esc(c.name) + '</span>').join('') +
    (S.aoi ? '<span><i class="sw" style="background:none;border:2px solid #2872fa"></i>Area of interest</span>' : '') + (spare ? '<span><i class="sw" style="background:#fff;border:2px solid #5f7186;border-radius:50%"></i>Spare point</span>' : '') + '</div>' : '');
  const areaBusy = () => (S.areaState === 'running' && S.map.kind === 'raster' && PV.levels && PV.raster.levelsSoon(S.map.R) ? '<div class="note" id="levNote">' + PV.levels.lineHtml(S.map.R) + '</div>'
    : S.areaState === 'running' ? '<div class="note">Measuring the class areas…<div class="prog"><i id="aprog"></i></div></div>' : S.areaState === 'error' ? '<div class="err">' + esc(S.areaMsg) + '</div>'
    : S.areaState === 'toolarge' && canOvr() ? '<div class="note fail" id="ovrNote">The map is too large to read whole and has no overviews. ' + PV.overviews.linkHtml('map', true) + '</div>'
    : S.areaState === 'toolarge' && someOvr() ? '<div class="note fail">The map is too large to read whole, and so are its overviews. Remove them and add new ones inside the file, then open it again:' + PV.help.cmd([PV.raster.ovrCmd('clean', S.map.name), PV.raster.ovrCmd('map', S.map.name)]) + '</div>'
    : S.areaState === 'toolarge' ? '<div class="note fail">The map is too large to read whole and has no overviews. Add overviews inside the file (see "Prepare your files" on the <a href="index.html#prepare" target="_blank" rel="noopener">start page</a>), then open it again:' + PV.help.cmd(PV.raster.ovrCmd('map', S.map.name)) + '</div>' : '');
  /* the small versions the page made of a large map, and the quiet way to a copy with overviews for other programs */
  const ownLine = (M) => (M.kind === 'raster' && M.R.own && M.R.own.state === 'ready' ? PV.levels.lineHtml(M.R) + (canOvr() ? '<p class="muted" id="ovrLink">' + PV.overviews.linkHtml('map', true) + '</p>' : '') : '');
  const needMap = () => '<div class="note">Open the classified map in step 1 first.</div>';
  /* what "Load names from a class list" did, in one or two short lines */
  function classListNote() {
    const L = S.classList; if (!L) return '';
    if (L.err) return '<div class="err" id="clmsg">' + esc(L.err) + '</div>';
    const by = { code: 'by the code column', key: 'by key (each key equals a map code)', order: 'by order: the first name went to the smallest code' }[L.how];
    let extra = '';
    if (L.unknown.length) extra += ' Not on this map, so not used: ' + L.unknown.join(', ') + '.';
    if (L.missing.length) extra += ' No name in the list for code ' + L.missing.join(', ') + ': type it, or untick it if it is not a class.';
    return '<div class="note' + (L.how === 'order' || L.missing.length ? ' warn' : '') + '" id="clmsg">Names of ' + plural(L.n, 'class', 'classes') + ' from ' + esc(L.file) + ', matched ' + by + '.' + (L.how === 'order' ? ' Check that each name sits on the right code.' : '') + esc(extra) + '</div>';
  }

  /* step 2, "draw them on the map": the map of the step with the drawing tool (js/aoidraw.js), the list of polygons and the two files */
  function drawPanel() {
    const D = S.drawn, P = D.polys, T = DT ? DT.T : null, src = D.src;
    let h = '<section class="adraw" id="adPanel" aria-label="Draw the area of interest">' +
      '<div class="stac-h"><div><b>Draw the area of interest</b><div class="muted">One polygon or several, on any background. They are kept in longitude and latitude (EPSG:4326).</div></div>' +
      '<div class="row adbtns"><button type="button" class="btn sm" id="adDraw">' + (T && T.drawing ? 'Stop drawing' : P.length ? 'Draw another polygon' : 'Draw a polygon') + '</button><button type="button" class="btn sm" id="adClose">Close</button></div></div>' +
      '<div id="maphost"></div>' + classLegend();   // nothing above the map changes its height while a polygon is drawn
    if (!P.length) return h + '</section>';
    const ov = D.over;
    h += '<table class="kv adlist" id="adList"><tbody>' + P.map((p, i) => '<tr data-ad="' + i + '"' + (T && T.sel === i ? ' class="sel"' : '') + '>' +
      '<td><button type="button" class="ad-n" id="adSel' + i + '" data-adsel="' + i + '" title="Show polygon ' + (i + 1) + ' on the map" aria-label="Select polygon ' + (i + 1) + ' on the map">' + (i + 1) + '</button></td>' +
      '<td><input class="inp" id="adName' + i + '" data-adname="' + i + '" maxlength="80" placeholder="Name" value="' + esc(p.name) + '" aria-label="Name of polygon ' + (i + 1) + '"></td>' +
      '<td><input class="inp" id="adNote' + i + '" data-adnote="' + i + '" maxlength="240" placeholder="Note" value="' + esc(p.note) + '" aria-label="Note for polygon ' + (i + 1) + '"></td>' +
      '<td class="r num" title="Geodesic area on the WGS 84 ellipsoid">' + ha(p.area) + ' ha</td>' +
      '<td class="r">' + (D.ask === i ? '<button type="button" class="btn sm danger" id="adDelYes" data-addel2="' + i + '">Delete polygon ' + (i + 1) + '</button> <button type="button" class="btn sm" id="adKeep">Keep</button>' : '<button type="button" class="btn sm" id="adDel' + i + '" data-addel="' + i + '">Delete</button>') + '</td></tr>').join('') +
      (P.length > 1 ? '<tr class="tot"><td></td><td colspan="2"><b>Total</b></td><td class="r num" title="Geodesic area on the WGS 84 ellipsoid"><b id="adTotal">' + ha(AD.totalArea(P)) + ' ha</b></td><td></td></tr>' : '') + '</tbody></table>';
    if (ov.length) h += '<div class="note warn" id="adOver">Polygons ' + (ov[0][0] + 1) + ' and ' + (ov[0][1] + 1) + ' overlap' + (ov.length > 1 ? ', and so do ' + plural(ov.length - 1, 'more pair') : '') + '. The total counts the shared part twice; the sample does not.</div>';
    if (src) h += src.match ? '<p class="muted" id="adSrc">Opened from ' + esc(src.name) + (src.saved ? ', saved with ' + esc(PV.APP) + ' ' + esc(src.version) + ' on ' + esc(src.saved) : '') + '. The checksum of the geometry matches.</p>'
      : src.match === null ? '<p class="muted" id="adSrc">Opened from ' + esc(src.name) + '. It was saved again in another program and holds no checksum, so the polygons cannot be checked against the ones saved here.</p>'
      : '<div class="note warn" id="adSrc">The polygons of ' + esc(src.name) + ' were changed after they were saved: the checksum in the file is not theirs now. They are used as they are.</div>';
    if (S.areaState === 'done' && S.areas.aoi && S.aoi && S.aoi.drawn) h += S.classes.length ? '<p class="muted" id="adInside">' + insideLabel() + ': ' + ha(S.classes.reduce((a, c) => a + c.area, 0)) + ' ha in ' + plural(S.classes.length, 'class', 'classes') + '.</p>'
      : '<div class="note warn" id="adInside">These polygons do not overlap the map.</div>';
    return h + '<div class="row adsave"><button type="button" class="btn sm" id="adSave">Save the polygons</button><span class="muted">Saves a GeoJSON and a GeoPackage with the names, notes, areas and a checksum. Either opens here again.</span></div><div id="adErr" class="hidden" role="status"></div></section>';
  }

  const GUIDE = [
    { purpose: 'The map whose accuracy you want to assess. The points are drawn on it.',
      accepts: ['GeoTIFF of class codes (.tif, .tiff)', 'GeoJSON polygons (.geojson, .json)', 'zipped Shapefile (.zip)', 'GeoPackage (.gpkg)', 'or a free global land cover map found here (ESA WorldCover, Esri land cover)'],
      needs: ['A raster: one band of whole-number class codes. A colour table in the file is used for the class colours.', 'Polygons: one field that holds the class of each polygon.'],
      tryWith: [{ file: 'worldcover_2021_v200_lesvos_demo.tif', note: 'ESA WorldCover 2021, CC BY 4.0' }, { file: 'worldcover_demo.gpkg', note: 'the same ESA WorldCover map as polygons, CC BY 4.0' }],
      limits: ['The file stays on your computer. Only background map tiles come from the network.', 'The classes of a raster above ' + (MC.AREA_MAX_PIXELS / 1e6) + ' million pixels are counted on an overview, and each point is checked at full resolution. If the file has no overviews, the page reads it once and makes its own, which takes from a few seconds to a few minutes.', 'A zipped Shapefile should hold the .shp, .dbf and .prj.', 'A ready land cover map is read for your area only, up to ' + Math.round(PV.landcover.MAX_PX / 1e6) + ' million pixels (about ' + Math.floor(Math.sqrt(PV.landcover.MAX_PX) / 100) + ' × ' + Math.floor(Math.sqrt(PV.landcover.MAX_PX) / 100) + ' km for pixels of 10 m; the panel says what fits in your place), on its own grid; the sampling record keeps where it came from.'] },
    { purpose: 'Polygons that limit where points may fall, for example a study area inside a larger map.',
      accepts: ['GeoJSON (.geojson, .json)', 'zipped Shapefile (.zip)', 'GeoPackage (.gpkg)', 'or polygons you draw on the map here'],
      needs: 'One or more polygons. Together they are the area of interest; attributes are not used, except the names and notes of polygons saved here.',
      tryWith: [{ file: 'aoi_demo.geojson', note: 'a part of the demo map' }],
      limits: ['Class areas and shares are then measured inside the area only.', 'It may be in another coordinate system than the map: it is reprojected.', 'Polygons drawn here can be saved as GeoJSON and as GeoPackage, with their names, notes and areas. The sampling record keeps them too.'] },
    { purpose: 'The classes found on the map, with their areas. The shares decide how many points each class gets.',
      todo: ['Check the names and correct them if needed, or load them from a class list.', 'Untick a value that is not a class of the map, for example a NoData-like code or clouds. It gets no points and does not count in the shares.'],
      limits: ['Areas are counted like in Compare: pixels of the raster (weighted by latitude when the grid is in degrees), or polygon areas.', 'A class list is matched by its code column (code,name), else by keys that equal the map codes, else by order.'] },
    { purpose: 'How the points are chosen and how many.',
      todo: ['Choose the design. Stratified random by map class is the usual choice for accuracy assessment (Olofsson et al. 2014).', 'Set the expected accuracy of each class and the standard error you aim for; the page computes the number of points. You can type your own number.'],
      limits: ['Simple random and systematic samples give rare classes very few points.'] },
    { purpose: 'Practical limits on where points may fall. The defaults are fine for most maps.',
      todo: ['A minimum distance keeps points apart; use it when points close together would not be independent.', 'An edge buffer keeps points away from the edge of the map.', 'Spare points replace points that the interpreter labels Unclear. By default there are 10 % of the planned points of each class, at least 1; you can set a percentage or a fixed number instead.'],
      limits: ['NoData is never sampled.', 'A large minimum distance can make a small class run out of room: the table shows how many points should fit.'] },
    { purpose: 'Draw the points and save them with the record of how they were made.',
      todo: 'Press Draw the points, look at them on the map, then download the files.',
      gives: ['<map>_sample_interpreters.csv: the file for the people who label. It holds point ids and coordinates, never the map class, and opens as it is in step 3 of "Set up a labelling project". Its group column, a code made of random letters, tells the labelling page which spare points may replace a point.', '<map>_sample.csv and <map>_sample.geojson: the full points files, with the map class of every point (stratum_code, stratum_name). They are for you and for Compare; do not hand them to interpreters.', '<map>_sampling.json: the sampling record. Compare reads it, so keep it with the full points file.', 'A one-page sampling plan to print or save as PDF.'],
      limits: ['The same seed and the same inputs always give the same points.'] }
  ];

  const BODY = [
    /* 1 map */
    () => {
      const M = S.map;
      let h = '<h2>Classified map</h2><p class="sub muted">The map you want to assess: a GeoTIFF whose pixel values are class codes, or polygons with a class field. It stays on your computer.</p>' +
        '<div class="drop" id="mdrop"><label class="btn' + (M || (PV.lcpanel && PV.lcpanel.isOpen()) ? '' : ' pri') + '" for="mfile">Choose the map</label><input type="file" id="mfile" accept=".tif,.tiff,.geojson,.json,.zip,.gpkg" hidden>' +
        '<span class="muted">or drop the file here</span>' + (M ? '<span class="fn">' + esc(M.name) + '</span>' : '') + '</div>' +
        (PV.lcpanel ? PV.lcpanel.entry(S) : '');   // "or use a ready land cover map" (js/lcpanel.js)
      if (S.mapBusy) h += '<div class="note">Reading the map…</div>';
      if (S.mapErr) h += '<div class="err">' + esc(S.mapErr) + '</div>';
      if (!M) return h;
      h += '<table class="kv"><tbody>';
      if (M.kind === 'raster') {
        const R = M.R;
        h += '<tr><td class="k">Kind</td><td>Raster, ' + R.W + ' × ' + R.H + ' px, ' + esc(R.dtype) + ', ' + esc(R.compression) + (R.tiled ? ', tiled ' + R.tileW + ' × ' + R.tileH : '') + '</td></tr>' +
          '<tr><td class="k">Pixel size</td><td class="num">' + esc(MC.pixelText(R.px, S.mapCrs)) + '</td></tr>' +
          '<tr><td class="k">NoData</td><td>' + PV.raster.nodataText(R.nodata, R.dtype) + '</td></tr>' +
          '<tr><td class="k">Overviews</td><td>' + (R.ovr.length ? plural(R.ovr.length, 'level') : 'none') + '</td></tr>' +
          '<tr><td class="k">Colour table</td><td>' + (M.hasPalette ? 'yes, used for the class colours' : 'none') + '</td></tr>';
      } else {
        h += '<tr><td class="k">Kind</td><td>Polygons, ' + esc(M.format) + ', ' + plural(M.feats.length, 'feature') + '</td></tr>';
        if (M.layerNames && M.layerNames.length > 1) h += '<tr><td class="k">Layer</td><td><select class="inp" id="mlayer" aria-label="Layer">' + M.layerNames.map((l) => '<option' + (l === M.layer ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></td></tr>';
        else if (M.layer) h += '<tr><td class="k">Layer</td><td>' + esc(M.layer) + '</td></tr>';
        h += '<tr><td class="k">Class field</td><td><select class="inp" id="mfield" aria-label="Class field"><option value="">choose…</option>' + M.fields.map((f) => '<option' + (f === M.classField ? ' selected' : '') + '>' + esc(f) + '</option>').join('') + '</select> <span class="muted">the field that holds the class of each polygon</span></td></tr>';
      }
      const lic = mapLicence();
      h += (M.source ? '<tr><td class="k">Source</td><td>' + esc(PV.landcover.summary(M.source)) + ', held in memory</td></tr><tr><td class="k">Licence</td><td>' + esc(lic) + '</td></tr>'
        : '<tr><td class="k">File</td><td>' + esc(M.name) + ', ' + sizeText(M.size) + (M.builtFrom ? ' <span class="muted">(' + esc(PV.overviews.copyLine(M)) + ')</span>' : '') + '</td></tr>' + (lic ? '<tr><td class="k">Source and licence</td><td>' + esc(lic) + ' <span class="muted">(from the file)</span></td></tr>' : '')) +
        '<tr><td class="k">Coordinate system</td><td>' + crsRow(S.mapCrs, 'm1', !!M.source) + '</td></tr></tbody></table>' + areaBusy() + ownLine(M) + mapHost(classLegend());
      return h;
    },
    /* 2 area of interest */
    () => {
      const A = S.aoi, sk = PV.guide.isSkipped(GPAGE, 1), D = S.drawn, canDraw = !!AD && PV.mapview.ok(), fromFile = !!A && (!A.drawn || !!(D.src && D.src.kind === 'file'));
      let h = '<h2>Area of interest</h2><p class="sub muted">Optional. Polygons that limit where points may fall. Without them the whole map is sampled.</p>';
      if (!S.map) return h + needMap();
      /* one primary button: Choose the polygons until there is an area of interest (or the step is skipped, or the drawing panel is open), then Continue */
      h += '<div class="drop" id="adrop"><label class="btn' + (aoiLeads() ? ' pri' : '') + '" for="afile">Choose the polygons</label><input type="file" id="afile" accept=".geojson,.json,.zip,.gpkg" hidden>' +
        '<span class="muted">or drop the file here</span>' + (A ? '<span class="fn">' + esc(fromFile ? A.name : plural(A.nPolys, 'polygon') + ' drawn on the map') + '</span><button class="btn sm" id="arem">Remove</button>' : '') + '</div>' +
        (canDraw ? '<div class="or stac-or"><span class="muted">or</span><button type="button" class="lnk" id="adOpen" aria-expanded="' + D.open + '" aria-controls="adPanel">draw them on the map</button></div>' : '');
      if (S.aoiBusy) h += '<div class="note">Reading the polygons…</div>';
      if (S.aoiErr) h += '<div class="err">' + esc(S.aoiErr) + '</div>';
      if (D.pending) h += '<div class="note warn" id="adAsk">' + plural(D.polys.length, 'polygon') + ' drawn here ' + (D.polys.length === 1 ? 'is' : 'are') + ' not saved. Replace ' + (D.polys.length === 1 ? 'it' : 'them') + ' with the ' + plural(D.pending.own.polys.length, 'polygon') + ' of ' + esc(D.pending.file.name) + '?' +
        '<div class="row" style="margin-top:8px"><button type="button" class="btn sm" id="adRepl">Replace</button><button type="button" class="btn sm" id="adKeepD">Keep the drawn ones</button></div></div>';
      if (sk && !A) h += '<div class="note">Skipped: points may fall anywhere on the map.</div>';
      if (D.open && canDraw) return h + drawPanel() + areaBusy();
      if (A) {
        h += '<table class="kv"><tbody><tr><td class="k">Kind</td><td>' + (A.drawn ? (fromFile ? 'Saved from this page, ' : 'Drawn on the map, ') + plural(A.nPolys, 'polygon') + ', ' + ha(AD.totalArea(D.polys)) + ' ha' : esc(A.format) + ', ' + plural(A.nPolys, 'polygon')) + '</td></tr>' +
          (fromFile ? '<tr><td class="k">File</td><td>' + esc(A.name) + ', ' + sizeText(A.size) + '</td></tr>' : '') +
          '<tr><td class="k">Coordinate system</td><td>' + crsRow(aoiCrs(), 'a1', !!A.drawn) + '</td></tr>';
        if (S.areaState === 'done' && S.areas.aoi) { const t = S.classes.reduce((a, c) => a + c.area, 0); h += '<tr><td class="k">' + insideLabel() + '</td><td class="num">' + ha(t) + ' ha in ' + plural(S.classes.length, 'class', 'classes') + '</td></tr>'; }
        h += '</tbody></table>';
      }
      return h + areaBusy() + mapHost(classLegend());
    },
    /* 3 classes */
    () => {
      let h = '<h2>Classes</h2><p class="sub muted">The values found on the map' + (S.aoi ? ', inside the area of interest' : '') + '. Check the names, and untick anything that is not a class.</p>';
      if (!S.map) return h + needMap();
      if (S.areaState !== 'done') return h + (areaBusy() || '<div class="note">The classes appear here once the map has a coordinate system' + (S.map.kind === 'vector' ? ' and a class field' : '') + ' (step 1).</div>');
      if (!S.classes.length) return h + '<div class="note fail">' + (S.aoi && S.aoi.drawn ? 'The polygons drawn in step 2 lie outside the map.' : S.aoi ? 'The area of interest does not overlap the map.' : 'No class was found on the map.') + '</div>';
      const inc = included(), tot = inc.reduce((a, c) => a + c.area, 0), canPreset = !S.map.source && S.classes.every((c) => MC.WORLDCOVER[c.code]) && S.classes.some((c) => c.nameSrc !== 'preset');
      h += '<table class="kv" id="ctab"><thead><tr><th>In the sample</th><th>Code</th><th>Name</th><th>Colour</th><th class="r">Area (ha)</th><th class="r">Share</th></tr></thead><tbody>' +
        S.classes.map((c, i) => '<tr' + (c.include ? '' : ' class="nop"') + '><td><input type="checkbox" data-inc="' + i + '"' + (c.include ? ' checked' : '') + ' aria-label="Include ' + esc(c.name) + '"></td><td class="num">' + esc(c.code) + '</td>' +
          '<td><input class="inp" data-name="' + i + '" value="' + esc(c.name) + '" aria-label="Name of class ' + esc(c.code) + '">' + (c.nameSrc === 'preset' ? ' <span class="src assumed">preset</span>' : c.nameSrc === 'source' ? ' <span class="src">from the map</span>' : '') + (c.guide ? '<div class="muted cdesc">' + esc(c.guide) + '</div>' : '') + '</td>' +
          '<td><input type="color" data-col="' + i + '" value="' + esc(toHex(c.colour) || '#888888') + '" aria-label="Colour of ' + esc(c.name) + '"></td>' +
          '<td class="r num">' + ha(c.area) + '</td><td class="r num">' + (c.include && tot > 0 ? pct(c.area / tot) : '<span class="muted">left out</span>') + '</td></tr>').join('') +
        '<tr><td></td><td></td><td><b>Total in the sample</b></td><td></td><td class="r num"><b>' + ha(tot) + '</b></td><td class="r num"><b>' + (inc.length ? '100.00 %' : '') + '</b></td></tr></tbody></table>' +
        '<p class="muted" style="margin-top:8px">' + esc(S.areas.how) + '</p>' +
        (canPreset ? '<div class="row"><button class="btn sm" id="preset">Use the ESA WorldCover names</button><span class="muted">The codes on this map are all ESA WorldCover codes.</span></div>' : '') +
        '<div class="row" style="margin-top:8px"><label class="btn sm" for="clfile">Load names from a class list</label><input type="file" id="clfile" accept=".json,.csv,.txt" hidden><span class="muted">JSON or CSV, as on the labelling page.</span></div>' + classListNote();
      return h + mapHost(classLegend());
    },
    /* 4 design */
    () => {
      let h = '<h2>Design</h2><p class="sub muted">How the points are chosen, and how many. The numbers update as you type.</p>';
      const P = S.areaState === 'done' ? plan() : null;
      if (!P) return h + (S.map ? areaBusy() || '<div class="note">Finish steps 1 and 3 first: the design needs the class areas.</div>' : needMap());
      const D = S.design, opt = (k, t, d) => '<label class="sopt' + (D.type === k ? ' sel' : '') + '"><input type="radio" name="dtype" value="' + k + '"' + (D.type === k ? ' checked' : '') + '><span><b>' + t + '</b><span class="muted">' + d + '</span></span></label>';
      h += opt('stratified-random', 'Stratified random, by map class', 'Each map class gets its own random points. Rare classes get enough points for a useful estimate. Recommended (Olofsson et al. 2014).') +
        opt('simple-random', 'Simple random', 'Every place on the map has the same chance. Simple to analyse; rare classes get few points.') +
        opt('systematic', 'Systematic', 'A square grid of points with a random start. Even coverage of the map; rare classes get few points.');
      const HB = (id) => PV.help.btn(id), line = (at) => (autoLine && autoLine.at === at ? '<p class="autonote" id="autoNote" role="status">' + esc(autoLine.text) + '</p>' : '');
      if (P.strat) {
        h += '<h3 style="margin-top:18px">Allocation' + HB('design.alloc') + '</h3><div class="row" style="margin-top:6px"><select class="inp" id="alloc" aria-label="Allocation">' + Object.keys(ALLOCS).map((k) => '<option value="' + k + '"' + (D.alloc === k ? ' selected' : '') + '>' + ALLOCS[k] + '</option>').join('') + '</select>' +
          (D.alloc === 'compromise' ? '<label class="row">at least <input class="inp n" id="mper" type="number" min="1" step="1" value="' + P.m + '"> points per class</label>' + HB('design.minper') + (D.mUser != null ? '<button class="btn sm" id="mauto">Use the default</button>' : '') : '') + '</div>' + line('alloc') + '<p class="muted" style="margin-top:6px">' +
          { compromise: 'Every class gets at least that many points; the rest goes to the larger classes in proportion to their area. This is the kind of allocation Olofsson et al. (2014) recommend. The default is 50, or less when the sample is small.',
            proportional: 'Points in proportion to class area (at least 2 per class). Best for overall accuracy; rare classes get very few points.',
            equal: 'The same number of points in every class. Best for user\'s accuracy of each class; overall accuracy is less precise.',
            neyman: 'Points in proportion to W × S, area share times the standard deviation expected in the class (at least 2 per class). The most precise overall accuracy for a given n.',
            custom: 'Type the number of points of each class in the table below.' }[D.alloc] + '</p>';
      }
      /* the target standard error: the usual values, each with a word on what it means, or an own value (#8). The field #tse
         stays in the page, hidden while a listed value is chosen */
      const own = seOwn || !PV.help.SE_CHOICES.some((c) => c.v === D.targetSe);
      h += '<h3 style="margin-top:18px">Sample size</h3><div class="row" style="margin-top:6px"><label class="row">Target standard error of overall accuracy <select class="inp" id="tseSel">' +
        PV.help.SE_CHOICES.map((c) => '<option value="' + c.v + '"' + (!own && c.v === D.targetSe ? ' selected' : '') + '>' + c.v + ' (' + esc(c.t) + ')</option>').join('') + '<option value="own"' + (own ? ' selected' : '') + '>Own value</option></select></label>' +
        '<input class="inp n" id="tse" type="number" min="0.001" max="0.2" step="0.001" value="' + D.targetSe + '" aria-label="Own target standard error of overall accuracy"' + (own ? '' : ' hidden') + '>' + HB('design.se') +
        '<label class="row">Number of points n <input class="inp n" id="ntot" type="number" min="1" step="1" value="' + P.n + '"' + (P.alloc === 'custom' ? ' disabled' : '') + '></label>' + HB('design.n') + (D.nUser != null && P.alloc !== 'custom' ? '<button class="btn sm" id="nauto">Use the formula (' + int(P.size.n) + ')</button>' : '') + '</div>' + line('size') +
        '<div class="formula">' + formulaHtml(P, null, true).replace(/^<div class="f">|<\/div>$/g, '') + '</div>';
      h += '<table class="kv" id="dtab"><thead><tr><th>Class</th><th class="r">Share W</th><th class="r">Expected accuracy U' + HB('design.u') + '</th><th class="r">S = √(U(1−U))</th>' + (P.strat ? '<th class="r">Points n</th>' : '<th class="r">Points expected</th>') + '</tr></thead><tbody>' +
        P.C.map((c, i) => '<tr><td>' + sw(c.colour) + esc(c.name) + '</td><td class="r num">' + pct(P.W[i]) + '</td><td class="r"><input class="inp n" type="number" min="0.01" max="0.99" step="0.01" data-u="' + esc(c.code) + '" value="' + c.U + '" aria-label="Expected accuracy of ' + esc(c.name) + '"></td><td class="r num">' + SP.sdOf(c.U).toFixed(3) + '</td><td class="r num">' +
          (P.strat ? (P.alloc === 'custom' ? '<input class="inp n" type="number" min="0" step="1" data-cn="' + esc(c.code) + '" value="' + P.nh[i] + '" aria-label="Points in ' + esc(c.name) + '">' : '<b>' + int(P.nh[i]) + '</b>') : '<span class="muted">about ' + (P.n * P.W[i] < 10 ? (P.n * P.W[i]).toFixed(1) : int(P.n * P.W[i])) + '</span>') + '</td></tr>').join('') +
        '<tr><td><b>Total</b></td><td class="r num">100.00 %</td><td></td><td></td><td class="r num"><b id="ntotal">' + int(P.n) + '</b></td></tr></tbody></table>' +
        (P.type === 'systematic' ? '<p class="muted" style="margin-top:8px">Grid spacing: ' + metres(+P.spacing.toFixed(1)) + ', the square root of the area divided by n.</p>' : '');   // what U means: the info button of its column (js/help.js)
      return h;
    },
    /* 5 constraints */
    () => {
      let h = '<h2>Constraints</h2><p class="sub muted">Limits on where points may fall. Leave the defaults unless you have a reason.</p>';
      const P = S.areaState === 'done' ? plan() : null;
      if (!P) return h + (S.map ? areaBusy() || '<div class="note">Finish steps 1, 3 and 4 first.</div>' : needMap());
      const c = S.cons, sys = P.type === 'systematic', R = S.map.kind === 'raster' ? S.map.R : null;
      const pxm = pixelMetres();
      h += '<table class="kv"><tbody>' +
        '<tr><td class="k">Minimum distance between points</td><td><div class="row"><input class="inp n" id="cmin" aria-label="Minimum distance between points, in metres" type="number" min="0" step="any" value="' + c.minDist + '"' + (sys ? ' disabled' : '') + '> m' +
        (pxm >= 0.01 && !sys ? '<button class="btn sm" id="cpx">Use the pixel size (' + metres(+pxm.toPrecision(3)) + ')</button>' : '') + '</div><div class="muted">' + (sys ? 'Not used: the grid of a systematic sample sets the distance (' + metres(+P.spacing.toFixed(1)) + ').' : '0 means no limit. Spare points keep the distance too.') + '</div></td></tr>' +
        '<tr><td class="k">Edge buffer</td><td><div class="row"><input class="inp n" id="cedge" aria-label="Edge buffer, in metres" type="number" min="0" step="any" value="' + c.edge + '"> m</div><div class="muted">No point closer than this to the edge of the map extent' + (S.aoi ? ' or of the area of interest' : '') + '. 0 means no buffer.</div></td></tr>' +
        '<tr><td class="k">Spare points</td><td>' + (sys ? '<div class="row"><input class="inp n" id="cpct" type="number" value="' + c.sparePct + '" disabled> %</div><div class="muted">Not used with a systematic sample: spare points would break the grid.</div>'
          : '<label class="row" style="margin-bottom:6px"><input type="radio" name="cspm" value="percent"' + (c.spareMode !== 'number' ? ' checked' : '') + '><input class="inp n" id="cpct" type="number" min="0" max="100" step="any" value="' + c.sparePct + '"> % of the planned points' + (P.strat ? ' of each class' : '') + ', at least ' + SPARE_MIN + '</label>' +
            '<label class="row"><input type="radio" name="cspm" value="number"' + (c.spareMode === 'number' ? ' checked' : '') + '><input class="inp n" id="cbak" type="number" min="0" step="1" value="' + c.backups + '"> ' + (P.strat ? 'per class' : 'in total') + '</label>' +
            '<div class="muted" id="cspnote" style="margin-top:6px">' + (sparePlan(P).total ? esc(sparePlan(P).total + ' spare points' + (P.strat ? ': ' + P.C.map((cl, i) => cl.name + ' ' + sparePlan(P).per[i]).join(', ') : ', from the whole map') + '.') + ' ' : 'No spare points. ') +
            'They are drawn after the main points and marked backup = 1. The labelling page uses them to replace points that the interpreter labels Unclear (not visible, for example under cloud or shadow, or with missing data): the next spare point of the same ' + (P.strat ? 'class' : 'sample') + ', in the order drawn. Other labels never call for a spare point, because replacing points where the map looks wrong would make the map look more accurate than it is.</div>') + '</td></tr>' +
        '<tr><td class="k">NoData</td><td>Never sampled.' + (R && R.nodata == null ? ' <span class="muted">This file declares no NoData value: untick such a code in step 3.</span>' : '') + '</td></tr></tbody></table>';
      if (!sys) {
        const F = feasibility(P), bad = F.filter(tight), room = bufferRoom();
        h += '<h3 style="margin-top:18px">Will the points fit?</h3><table class="kv" id="ftab"><thead><tr><th>' + (P.strat ? 'Class' : 'Where') + '</th><th class="r">Area (ha)</th><th class="r">Points asked</th><th class="r">Should fit, about</th><th></th></tr></thead><tbody>' +
          F.map((f) => { const lim = Math.min(f.typical, f.cells != null ? f.cells : Infinity); return '<tr><td>' + esc(f.name) + '</td><td class="r num">' + ha(f.area) + '</td><td class="r num">' + int(f.want) + '</td><td class="r num">' + (Number.isFinite(lim) ? int(lim) : 'no limit') + '</td><td>' + (tight(f) ? '<span class="tag warn">may not fit</span>' : '<span class="tag pass">fits</span>') + '</td></tr>'; }).join('') + '</tbody></table>' +
          '<p class="muted" style="margin-top:8px">' + (c.minDist > 0 ? 'Points placed at random ' + metres(c.minDist) + ' apart fill about 0.70 × area / distance² places before no room is left (the densest possible packing holds 1.15 × area / distance²). A class in many small patches can hold more: on a raster the estimate is then one point for every three blocks of that size that hold the class. It is an estimate; the draw in step 6 gives the real number.' : 'Without a minimum distance a class can take as many points as it has pixels' + (c.edge > 0 ? ' away from the edge' : '') + '.') + '</p>';
        if (room && room.none) h += '<div class="note fail">' + esc(noRoom()) + '</div>';
        else if (bad.length) {
          const nd = c.minDist > 0 ? easierDistance(P) : null, sf = Math.min.apply(null, F.map((x) => fitLimit(x) / x.want).concat([1]));
          h += '<div class="note warn">' + bad.map((f) => (f.cells != null && f.want > f.cells && !(f.want > f.typical) ? 'Only ' + (room ? 'about ' : '') + int(f.cells) + ' of ' + f.want + ' points fit in ' + esc(f.name) + (room ? ': the edge buffer of ' + metres(c.edge) + ' leaves no more room.' : ': it has no more pixels.') : 'About ' + Math.min(f.want, f.typical) + ' of ' + f.want + ' points are expected to fit in ' + esc(f.name) + ' at ' + metres(c.minDist) + ' apart.')).join(' ') +
            ' This is an estimate: you can leave it and see what the draw gives. Or choose now:<div class="row" style="margin-top:8px">' + (P.strat ? '<button class="btn sm" id="ffew">Take fewer in ' + (bad.length === 1 ? 'that class' : 'those classes') + ' only</button>' : '') + (nd ? '<button class="btn sm" id="fdist">Lower the distance to ' + metres(nd) + '</button>' : '') + (sf > 0 ? '<button class="btn sm" id="fscale">Scale all classes down to ' + pct(sf, 0) + '</button>' : '') + '</div></div>';
        }
      }
      return h;
    },
    /* 6 draw and export */
    () => {
      let h = '<h2>Draw and export</h2><p class="sub muted">Draw the points, check them on the map and save the files.</p>';
      const P = S.areaState === 'done' ? plan() : null;
      if (!P) return h + (S.map ? areaBusy() || '<div class="note">Finish the earlier steps first.</div>' : needMap());
      const B = blocking(), D = S.draw;
      h += '<div class="confirmrow"><label class="row">Seed <input class="inp n" id="seed" type="number" min="0" step="1" value="' + S.seed + '" style="width:110px"></label><button class="btn sm" id="newseed">New seed</button>' +
        '<button class="btn' + (D.state === 'done' && S.out ? '' : ' pri') + '" id="draw"' + (B.length || D.state === 'running' ? ' disabled' : '') + '>' + (D.state === 'done' ? 'Draw again' : 'Draw the points') + '</button>' +
        '<span class="muted">' + esc(DESIGNS[P.type]) + ', ' + int(P.n) + ' points' + (sparePlan(P).total > 0 ? ' and ' + sparePlan(P).total + ' spare' : '') + '. The seed fixes the random numbers: write it down, or keep the record.</span></div>';
      if (B.length) h += '<div class="note warn">Not ready yet: ' + esc(B.map((c) => c.t).join('; ')) + '.</div>';
      if (D.state === 'running') h += '<div class="note"><span id="dmsg">' + esc(D.msg || 'Drawing') + '</span>…<div class="prog"><i id="dprog"></i></div></div>';
      if (D.state === 'error') h += '<div class="note fail">' + esc(D.msg) + '</div>';
      if (SES.note) h += '<div class="note warn" id="sessNote">' + esc(SES.note) + '</div>';
      if (D.state === 'done') {
        const P2 = D.P;
        if (D.short.length) {
          h += '<div class="note ' + (D.choice ? '' : 'warn') + '" id="shortbox">' + D.short.map((s) => esc(shortSentence(s, D.cons.minDist))).join(' ');
          if (!D.pts.length) h += D.cons.edge > 0 || D.cons.minDist > 0 ? ' Set ' + (D.cons.minDist > 0 ? 'a lower minimum distance' + (D.cons.edge > 0 ? ' or a smaller edge buffer' : '') : 'a smaller edge buffer') + ' in step 5.' : '';     // taking fewer of nothing gives nothing
          else if (!D.choice) {
            const fix = shortFix(D), none = D.short.some((s) => s.got === 0);
            h += ' Choose what to do:<div class="row" style="margin-top:8px"><button class="btn sm pri" id="sfew">Take fewer in ' + (D.short.length === 1 ? 'that class' : 'those classes') + ' only</button>' +
              (fix.dist != null ? '<button class="btn sm" id="sdist">Lower the distance to ' + metres(fix.dist) + ' and draw again</button>' : '') +
              (fix.scale != null ? '<button class="btn sm" id="sscale">Scale all classes down to ' + pct(fix.scale, 0) + ' and draw again</button>' : '') + '</div>' +
              (none ? '<div class="muted" style="margin-top:6px">A class received no point at all, so taking fewer points everywhere would not help it. ' + (fix.dist != null ? 'A lower distance may.' : 'Set a lower minimum distance or a smaller edge buffer in step 5, or leave the class out in step 3.') + '</div>' : '');
          }
          else h += ' You chose to take fewer there; the record says so.';
          h += '</div>';
        }
        h += '<table class="kv" id="rtab"><thead><tr><th>Class</th><th class="r">Planned</th><th class="r">Drawn</th><th class="r">Spare</th></tr></thead><tbody>' +
          P2.C.map((c, i) => '<tr><td>' + sw(c.colour) + esc(c.name) + '</td><td class="r num">' + (P2.strat ? int(P2.nh[i]) : '') + '</td><td class="r num">' + int(D.perClass[i].main) + '</td><td class="r num">' + int(D.perClass[i].spare) + '</td></tr>').join('') +
          '<tr><td><b>Total</b></td><td class="r num"><b>' + int(P2.n) + '</b></td><td class="r num"><b>' + int(D.nMain) + '</b></td><td class="r num"><b>' + int(D.nSpare) + '</b></td></tr></tbody></table>';
      }
      h += mapHost(classLegend(D.state === 'done' && D.nSpare > 0));
      if (D.state === 'done' && S.out) {
        const ok = exportReady();
        const dis = ok ? '' : ' disabled';
        /* one primary button: Download all saves the four files one after the other; the single files are small buttons under it */
        h += '<h3 style="margin-top:20px">Files</h3><div class="rbar" style="margin-top:8px"><button class="btn' + (ok ? ' pri' : '') + '" id="dall"' + dis + '>Download all (4 files)</button><button class="btn" id="dprint"' + dis + '>Print the sampling plan</button><span class="muted" style="align-self:center">' + PV.PDF_HINT + '</span></div>' +
          '<div class="rbar one"><span class="muted">Single files:</span><button class="btn sm" id="dint"' + dis + '>Points for interpreters (CSV)</button><button class="btn sm" id="dcsv"' + dis + '>Full points (CSV)</button><button class="btn sm" id="dgj"' + dis + '>Full points (GeoJSON)</button><button class="btn sm" id="djson"' + dis + '>Sampling record (JSON)</button></div>' +
          '<p class="muted" id="fnote"><b>' + esc(S.out.intName) + '</b> is the file for the people who label: point ids and coordinates in the order of the ids, without the map class. Its group column (random letters, one code per stratum) only tells which spare points may replace a point. The size of a group can hint at its class, so keep the sampling plan and the sampling record away from the interpreters too. Open it in step 3 of <a href="index.html#setup">Set up a labelling project</a>; ' + (S.mapCrs.code ? 'it needs no settings there, because its crs column names the coordinate system (' + esc(crsShort(S.mapCrs)) + ').' : 'the map has a coordinate system without an EPSG code, so set the system of the points there by hand, or use the GeoJSON.') + '</p>' +
          '<p class="muted">' + esc(S.out.csvName) + ' and ' + esc(S.out.gjName) + ' are the full points files. They name the map class of every point (stratum_code, stratum_name), so keep them away from interpreters: labelling is blind only if the interpreter does not know what the map says. Keep them, with ' + esc(S.out.jsonName) + ', for <a href="compare.html">Compare</a>.</p>' +
          (ok ? '<iframe id="pframe" class="rframe" title="Sampling plan preview"></iframe>' : '');
      }
      return h;
    }
  ];

  /* the four files of step 6, and the title that names the PDF of the plan: <map>_sampling_plan */
  const outFiles = (o) => ({ int: { name: o.intName, text: o.intCsv, mime: 'text/csv;charset=utf-8' }, csv: { name: o.csvName, text: o.csv, mime: 'text/csv;charset=utf-8' },
    gj: { name: o.gjName, text: o.geojson, mime: 'application/geo+json;charset=utf-8' }, json: { name: o.jsonName, text: o.json, mime: 'application/json;charset=utf-8' } });
  const planTitle = () => stem() + '_sampling_plan';
  const intIn = (id, min) => { const v = Math.round(num($(id).value)); return Number.isFinite(v) && v >= min ? v : null; };
  const WIRE = [
    () => {
      SS.wireFiles($('mdrop'), $('mfile'), (f) => openMap(f[0].file, { handle: f[0].handle }), { types: SS.TYPES.map, id: 'pv-map' });
      if (PV.lcpanel) PV.lcpanel.wire({ S, use: useReadyMap, rerender, aoiBox: aoiLonLatBox });   // "or use a ready land cover map"
      wireCrs('m1', (c) => { S.mapCrs = c; S.carry = []; invalidateAreas(); rerender(); measure(); });
      if ($('mfield')) $('mfield').onchange = (e) => { S.map.classField = e.target.value; seen = {}; S.classes = []; S.preset = false; S.classList = null; S.carry = []; invalidateAreas(); rerender(); measure(); };
      if ($('mlayer')) $('mlayer').onchange = (e) => openMap(S.map.file, { layer: e.target.value });
    },
    () => {
      SS.wireFiles($('adrop'), $('afile'), (f) => openAoi(f[0].file, { handle: f[0].handle }), { types: SS.TYPES.polygons, id: 'pv-aoi' });
      if ($('arem')) $('arem').onclick = removeAoi;
      wireCrs('a1', (c) => { S.aoi.crs = c; S.aoi.assumed = false; S.carry = []; invalidateAreas(); rerender(); measure(); });
      /* "draw them on the map" */
      const D = S.drawn, on = (id, fn) => { const e = $(id); if (e) e.onclick = fn; }, all = (sel, fn) => document.querySelectorAll(sel).forEach(fn);
      on('adOpen', () => {
        D.open = !D.open; D.ask = -1;
        if (D.open && D.polys.length && !(S.aoi && S.aoi.drawn)) {                 // the polygons drawn before are the area of interest again
          const file = !!S.aoi;
          applyDrawn().then(() => { if (file) PV.toast('The polygons drawn on the map are the area of interest again.', 5000); });
          return;
        }
        rerender();
        const p = $('adPanel'); if (p) window.scrollTo(0, Math.max(0, p.getBoundingClientRect().top + window.scrollY - 12));   // the panel and its map in view
      });
      on('adClose', () => { D.open = false; rerender(); const b = $('adOpen'); if (b) b.focus(); });
      on('adRepl', () => answerPending(true));
      on('adKeepD', () => answerPending(false));
      on('adDraw', () => { const t = drawTool(); if (!t) return; if (t.T.drawing) t.stop(); else t.start(); });
      on('adSave', () => saveDrawn());
      on('adKeep', () => { D.ask = -1; rerender(); });
      all('[data-adsel]', (e) => (e.onclick = () => { const t = drawTool(); if (t) { t.select(+e.dataset.adsel); t.reveal(+e.dataset.adsel); } }));
      all('[data-addel]', (e) => (e.onclick = () => { D.ask = +e.dataset.addel; rerender(); }));
      all('[data-addel2]', (e) => (e.onclick = () => { const t = drawTool(); if (t) t.remove(+e.dataset.addel2); }));
      all('[data-adname],[data-adnote]', (e) => {
        const name = e.dataset.adname != null, i = +(name ? e.dataset.adname : e.dataset.adnote);
        e.oninput = () => { D.polys[i][name ? 'name' : 'note'] = e.value; };
        e.onchange = () => { D.polys[i][name ? 'name' : 'note'] = e.value.trim(); renameDrawn(); };
      });
      syncDrawBar();
    },
    () => {
      document.querySelectorAll('[data-inc]').forEach((e) => (e.onchange = () => { S.classes[+e.dataset.inc].include = e.checked; S.classes[+e.dataset.inc].auto = false; userChange(); rerender(); }));
      document.querySelectorAll('[data-name]').forEach((e) => (e.onchange = () => { const c = S.classes[+e.dataset.name]; c.name = e.value.trim() || c.code; c.nameSrc = 'user'; invalidateDraw(); rerender(); }));
      document.querySelectorAll('[data-col]').forEach((e) => (e.onchange = () => { S.classes[+e.dataset.col].colour = e.value; if (S.draw.state === 'done' && S.out) buildOut(); rerender(); }));
      if ($('preset')) $('preset').onclick = () => { applyPreset(); rerender(); };
      if ($('clfile')) $('clfile').onchange = async (e) => {
        const f = e.target.files[0]; if (!f) return;
        try { const { text, note } = await PV.fileText(f); applyClassList(readClassList(text, f.name), f.name); if (note) PV.toast(note, 7000); } catch (err) { S.classList = { file: f.name, err: err.message || String(err) }; }
        rerender();
      };
    },
    () => {
      const D = S.design;
      /* every change of the step goes through tweak: the line under the fields then says what the page changed by itself */
      const tweak = (what, fn, typed) => { const a = designSnap(); fn(); autoLine = autoText(a, designSnap(), what, typed); userChange(); rerender(); };
      PV.radios('dtype', (e) => tweak('dtype', () => { D.type = e.value; D.nUser = null; }));
      if ($('alloc')) $('alloc').onchange = (e) => tweak('alloc', () => {
        if (e.target.value === 'custom') { const P = plan(); D.custom = {}; P.C.forEach((c, i) => { D.custom[c.code] = P.nh[i]; }); }
        D.alloc = e.target.value;
      });
      if ($('mper')) $('mper').onchange = () => { const v = intIn('mper', 1); tweak('mper', () => { D.mUser = v; }, v); };
      if ($('mauto')) $('mauto').onclick = () => tweak('mauto', () => { D.mUser = null; });
      if ($('tseSel')) $('tseSel').onchange = (e) => {
        if (e.target.value === 'own') { seOwn = true; rerender(); const t = $('tse'); if (t) { t.focus(); t.select(); } return; }   // the number stays until the user types another
        seOwn = false; tweak('tse', () => { D.targetSe = +e.target.value; });
      };
      if ($('tse')) $('tse').onchange = () => { const v = num($('tse').value); tweak('tse', () => { if (v > 0 && v < 0.5) D.targetSe = v; }); };
      if ($('ntot')) $('ntot').onchange = () => { const v = intIn('ntot', 1); tweak('ntot', () => { D.nUser = v; }); };
      if ($('nauto')) $('nauto').onclick = () => tweak('nauto', () => { D.nUser = null; });
      document.querySelectorAll('[data-u]').forEach((e) => (e.onchange = () => { const t = num(e.value), v = t > 1 && t < 100 ? t / 100 : t, c = S.classes.find((x) => x.code === e.dataset.u);   // 90 is 90 %
         tweak('u', () => { if (v > 0 && v < 1) c.U = v; }); }));
      document.querySelectorAll('[data-cn]').forEach((e) => (e.onchange = () => { const v = Math.round(num(e.value)); tweak('cn', () => { D.custom[e.dataset.cn] = Number.isFinite(v) && v >= 0 ? v : 0; }); }));
    },
    () => {
      const c = S.cons, pos = (id) => { const v = num($(id).value); return Number.isFinite(v) && v >= 0 ? v : 0; };
      if ($('cmin')) $('cmin').onchange = () => { c.minDist = pos('cmin'); userChange(); rerender(); };
      if ($('cedge')) $('cedge').onchange = () => { c.edge = pos('cedge'); userChange(); rerender(); };
      if ($('cbak')) $('cbak').onchange = () => { c.backups = Math.round(pos('cbak')); c.spareMode = 'number'; userChange(); rerender(); };
      if ($('cpct') && !$('cpct').disabled) $('cpct').onchange = () => { c.sparePct = Math.min(100, pos('cpct')); c.spareMode = 'percent'; userChange(); rerender(); };
      PV.radios('cspm', (e) => { c.spareMode = e.value === 'number' ? 'number' : 'percent'; userChange(); rerender(); });
      if ($('cpx')) $('cpx').onclick = () => { const m = /\(([\d.]+) m\)/.exec($('cpx').textContent); c.minDist = m ? +m[1] : c.minDist; userChange(); rerender(); };
      if ($('fdist')) $('fdist').onclick = () => { const P = plan(), nd = easierDistance(P); S.carry = ['The minimum distance was lowered from ' + metres(c.minDist) + ' to ' + metres(nd) + ' so that every class can reach its number of points.']; c.minDist = nd; invalidateDraw(); rerender(); };
      if ($('ffew')) $('ffew').onclick = () => {
        const P = plan(), F = feasibility(P), cut = [];
        S.design.custom = {};
        /* the largest number of main points that fits together with its spare points */
        const fitMain = (lim) => { let n = lim; while (n > 1 && n + spareOne(n) > lim) n--; return Math.max(1, n); };
        P.C.forEach((cl, i) => { const f = F[i], n = tight(f) ? fitMain(fitLimit(f)) : P.nh[i]; if (n < P.nh[i]) cut.push(cl.name + ' from ' + P.nh[i] + ' to ' + n); S.design.custom[cl.code] = n; });
        S.design.alloc = 'custom';
        S.carry = ['Fewer points were planned in the classes that could not hold their number at ' + metres(c.minDist) + ' apart (' + cut.join('; ') + '); the other classes keep the number of the ' + ALLOCS[P.alloc].toLowerCase() + ' allocation.'];
        invalidateDraw(); rerender();
      };
      if ($('fscale')) $('fscale').onclick = () => {
        const P = plan(), F = feasibility(P), f = Math.min.apply(null, F.map((x) => fitLimit(x) / x.want).concat([1]));
        S.carry = ['All classes were scaled down to ' + pct(f, 0) + ' of their planned number so that the points fit at ' + metres(c.minDist) + ' apart.'];
        if (P.strat) { S.design.alloc = 'custom'; S.design.custom = {}; P.C.forEach((cl, i) => { S.design.custom[cl.code] = Math.max(1, Math.floor(P.nh[i] * f)); }); if (c.spareMode === 'number') c.backups = Math.floor(c.backups * f); }
        else S.design.nUser = Math.max(1, Math.floor(P.n * f));
        invalidateDraw(); rerender();
      };
    },
    () => {
      if ($('seed')) $('seed').onchange = () => { const v = intIn('seed', 0); if (v != null) S.seed = v >>> 0; invalidateDraw(); rerender(); };
      if ($('newseed')) $('newseed').onclick = () => { S.seed = PV.newSeed(); invalidateDraw(); rerender(); };
      if ($('draw')) $('draw').onclick = () => runDraw();
      if ($('sfew')) $('sfew').onclick = () => resolveShort('fewer');
      if ($('sdist')) $('sdist').onclick = () => resolveShort('distance');
      if ($('sscale')) $('sscale').onclick = () => resolveShort('scale');
      const o = S.out;
      const dl = (id, keys) => { if ($(id)) $(id).onclick = async (e) => {
        let o = S.out, btn = e.currentTarget;
        if (o.wf) {                                           // the work folder: its question inside this click, then the names that are free there
          await PV.workfolder.unlock(); await syncOut();
          o = S.out; if (!o) return;
          btn = $(id) || btn;
        }
        const F = outFiles(o);
        PV.save(btn, keys.map((k) => F[k]), { number: o.wf });
        if (keys.includes('json') && o.rec && o.rec.aoi && o.rec.aoi.drawn) S.drawn.dirty = false;   // the record holds the drawn polygons
        if (SES.saved.json !== o.json) SES.saved = { json: o.json, keys: new Set() };
        keys.forEach((k) => SES.saved.keys.add(k)); saveSoon();
        if (PV.layout) PV.layout.markFinish(filesSaved());           // the check mark of Finish once the four files are saved
      }; };
      dl('dall', ['int', 'csv', 'gj', 'json']); dl('dint', ['int']); dl('dcsv', ['csv']); dl('dgj', ['gj']); dl('djson', ['json']);
      /* a sheet wider than the frame is shown smaller, never cut; the print keeps its size */
      if ($('pframe')) { const f = $('pframe'), fit = () => { const d = f.contentDocument, s = d && d.querySelector('.sheet'); if (s) d.documentElement.style.setProperty('--fit', Math.min(1, (d.documentElement.clientWidth - 8) / 794)); }; f.onload = () => { fit(); f.contentWindow.addEventListener('resize', fit); }; f.srcdoc = o.html; }
      if ($('dprint')) $('dprint').onclick = () => PV.printFrame($('pframe'), planTitle());   // the PDF is named like the other files
    }
  ];

  /* ---------------------------------------------- start ---------------------------------------------- */
  /* leaving the page asks first from the moment a map is open: a reload closes the files, and "Continue where you left
     off" has to open them again. Also while a polygon is drawn, and with drawn polygons changed since the last save. */
  window.addEventListener('beforeunload', (e) => { if (leaveWhy()) { e.preventDefault(); e.returnValue = ''; } });
  PV.guide.onSkip((page, step, on) => {
    if (page !== GPAGE) return;
    if (on) S.drawn.open = false;
    if (on && S.aoi) { removeAoi(); return; }
    rerender();
  });
  document.addEventListener('pv-workfolder', () => { syncOut(); if (S.step === 0 && !S.map && !S.mapBusy && !SES.resume) rerender(); });      // the saved sample of this folder first
  PV.clickGuard(() => String(S.step));
  $('vtag').textContent = 'v' + PV.VERSION;
  $('src').href = PV.REPO; $('issue').href = PV.REPO + '/issues/new';
  renderStep();
  if (PV.layout) PV.layout.mount('sample');               // the three columns, their borders and widths (js/layout.js)
  PV.guide.history();                                     // Back and Forward of the browser move between the steps

  PV._smp = { setClasses: (list) => { applyClassList(list, 'the assistant'); rerender(); }, S, SES, saveSession, resumeStart, leaveWhy, filesSaved, outFiles, planTitle, sparePlan, openMap, useReadyMap, openAoi, removeAoi, drawTool: () => DT, applyDrawn, saveDrawn, measure, runDraw, resolveShort, plan, feasibility, checks, blocking, exportReady, mapStatus, goStep: (i) => { S.step = i; renderStep(); },
    steps: STEPS, specs: () => GUIDE.map((g, i) => Object.assign({ status: STATUS[i] }, g)) };     // for the assistant (js/assist.js)
})();
