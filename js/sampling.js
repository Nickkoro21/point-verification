/* Point Verification: sampling design for accuracy assessment (sample size, allocation, drawing the points). AGPL-3.0-or-later

   Pure functions: no page and no files, so they can be tested on their own. Randomness comes only from the
   generator that the caller passes in (PV.rng(seed) of js/util.js): the same seed and inputs give the same points.

   References
     Olofsson et al. (2014) Remote Sensing of Environment 148:42-57, doi:10.1016/j.rse.2014.02.015
     Stehman (2009) International Journal of Remote Sensing 30(20):5243-5272, doi:10.1080/01431160903131000
     Cochran (1977) Sampling Techniques, 3rd edition (allocation and variance of a stratified mean)

   PV.sampling
     sdOf(U)                         S = sqrt(U (1 - U)), the standard deviation of a class with expected accuracy U
     sampleSize(W, U, se)            Olofsson et al. (2014) eq. 13: n = (sum W_i S_i / S(O))^2      -> {sumWS, raw, n}
     sampleSizeSimple(W, U, se)      simple random or systematic: n = p (1 - p) / S(O)^2, p = sum W_i U_i -> {p, raw, n}
     allocate(o)                     n per class; o = {type, n, W, U, m, custom}                    -> {n: [..], minPer}
     expectedSe(W, U, nh)            anticipated standard error of overall accuracy for an allocation
     packing(area_m2, d)             how many points can lie d metres apart in an area               -> {upper, typical}
     metric(o)                       distances in metres for a map in degrees or in a projected system
     inhibitor(d, M, x0, y0)         keeps the accepted points and answers "is this place d metres from all of them"
     gridSampler(o) / vectorSampler(o) / systematicNodes(o)    the three ways points are proposed
     toCsv(points, crsLabel, dec) / toGeojson(points, dec)     the two points files
     toInterpreterCsv(points, crsLabel, dec)                   the same points without class and draw order */
(function () {
  'use strict';
  const G = typeof window !== 'undefined' ? window : globalThis;
  const PV = (G.PV = G.PV || {});

  /* ------------------------------------------------ sample size ------------------------------------------------ */
  const sdOf = (U) => Math.sqrt(Math.max(0, U * (1 - U)));
  const ceilN = (v) => Math.max(1, Math.ceil(v - 1e-9));

  function sampleSize(W, U, se) {
    let sumWS = 0;
    for (let i = 0; i < W.length; i++) sumWS += W[i] * sdOf(U[i]);
    const raw = (sumWS / se) * (sumWS / se);
    return { sumWS, raw, n: ceilN(raw) };
  }
  function sampleSizeSimple(W, U, se) {
    let p = 0;
    for (let i = 0; i < W.length; i++) p += W[i] * U[i];
    const raw = p * (1 - p) / (se * se);
    return { p, raw, n: ceilN(raw) };
  }

  /* whole numbers that add up to n, as close to the shares as possible (largest remainders; ties go to the earlier class) */
  function largestRemainder(shares, n) {
    const out = shares.map((s) => Math.floor(s + 1e-9));
    let left = n - out.reduce((a, b) => a + b, 0);
    const order = shares.map((s, i) => [s - Math.floor(s + 1e-9), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) out[order[k][1]]++;
    return out;
  }
  /* every class gets at least minPer; the classes whose share is larger share the rest in proportion to their weight */
  function withFloor(weights, n, minPer) {
    const H = weights.length, fixed = new Array(H).fill(false);
    for (;;) {
      const nFixed = fixed.filter(Boolean).length, nFree = n - minPer * nFixed;
      let ws = 0; for (let h = 0; h < H; h++) if (!fixed[h]) ws += weights[h];
      let changed = false;
      for (let h = 0; h < H; h++) {
        if (fixed[h]) continue;
        const share = ws > 0 ? nFree * weights[h] / ws : nFree / (H - nFixed);
        if (share < minPer - 1e-9) { fixed[h] = true; changed = true; }
      }
      if (!changed) {
        const free = []; for (let h = 0; h < H; h++) if (!fixed[h]) free.push(h);
        const lr = largestRemainder(free.map((h) => (ws > 0 ? nFree * weights[h] / ws : nFree / free.length)), nFree);
        const out = new Array(H).fill(minPer);
        free.forEach((h, k) => { out[h] = lr[k]; });
        return out;
      }
    }
  }
  /* the default "at least m per class" of the compromise allocation: 50, or less when n is small */
  const defaultM = (n, H) => Math.max(1, Math.min(50, Math.floor(n / (2 * H))));

  /* o = {type: 'proportional' | 'equal' | 'compromise' | 'neyman' | 'custom', n, W: [shares], U: [expected accuracies],
          m: least per class (compromise), custom: [n per class]}
     proportional and neyman also give every class at least 2 points, so that its variance can be estimated */
  function allocate(o) {
    const H = o.W.length, n = Math.max(0, Math.round(o.n));
    if (o.type === 'custom') return { n: o.custom.map((v) => Math.max(0, Math.round(+v || 0))), minPer: 0 };
    if (o.type === 'equal') return { n: largestRemainder(o.W.map(() => n / H), n), minPer: 0 };
    const cap = Math.floor(n / H);
    if (o.type === 'compromise') {
      const m = Math.max(0, Math.min(cap, Math.round(o.m == null ? defaultM(n, H) : o.m)));
      return { n: withFloor(o.W, n, m), minPer: m };
    }
    const minPer = Math.min(2, cap);
    if (o.type === 'neyman') return { n: withFloor(o.W.map((w, i) => w * sdOf(o.U[i])), n, minPer), minPer };
    return { n: withFloor(o.W, n, minPer), minPer };
  }
  /* sqrt(sum W_h^2 U_h (1 - U_h) / n_h): the stratified standard error of overall accuracy that the allocation should give */
  function expectedSe(W, U, nh) {
    let v = 0;
    for (let i = 0; i < W.length; i++) {
      if (W[i] <= 0) continue;
      if (!(nh[i] > 0)) return NaN;
      v += W[i] * W[i] * U[i] * (1 - U[i]) / nh[i];
    }
    return Math.sqrt(v);
  }

  /* Points d metres apart in an area: no arrangement holds more than the hexagonal packing, 2 A / (sqrt(3) d^2);
     points placed at random one after the other stop near 0.547 of the densest packing of discs (random sequential
     adsorption), that is about 0.70 A / d^2. Both ignore the shape of the area: a class made of many small patches
     can hold more. */
  function packing(area, d) {
    if (!(d > 0)) return { upper: Infinity, typical: Infinity };
    return { upper: Math.floor(2 * area / (Math.sqrt(3) * d * d)) + 1, typical: Math.floor(0.547 * 4 * area / (Math.PI * d * d)) };
  }

  /* ------------------------------------------------ distances ------------------------------------------------ */
  const WGS_A = 6378137, WGS_E2 = 0.0066943799901413165, D2R = Math.PI / 180;
  const radiusM = (lat) => { const s = Math.sin(lat * D2R); return WGS_A * (1 - WGS_E2) / Math.pow(1 - WGS_E2 * s * s, 1.5); };   // meridian
  const radiusN = (lat) => { const s = Math.sin(lat * D2R); return WGS_A / Math.sqrt(1 - WGS_E2 * s * s); };                      // prime vertical
  /* o = {degree: bool, toMeter: metres per map unit (projected), latMaxAbs: largest |latitude| of the map (degrees)}
     A map in degrees: distances on the WGS 84 ellipsoid from the radii of curvature at the mean latitude of the
     two points (exact to better than 1 in 100,000 for points a few kilometres apart).
     A projected map: straight-line distance in the map's own coordinates. */
  function metric(o) {
    if (!o.degree) {
      const k = o.toMeter || 1;
      return { degree: false, mx: () => k, my: () => k, dist: (x1, y1, x2, y2) => k * Math.hypot(x2 - x1, y2 - y1), cellX: (d) => d / k, cellY: (d) => d / k };
    }
    const mx = (lat) => radiusN(lat) * Math.cos(lat * D2R) * D2R, my = (lat) => radiusM(lat) * D2R;
    const latMax = Math.min(89, Math.abs(o.latMaxAbs || 0));
    return {
      degree: true, mx, my,
      dist: (x1, y1, x2, y2) => { const m = (y1 + y2) / 2; return Math.hypot((x2 - x1) * mx(m), (y2 - y1) * my(m)); },
      /* a cell of the search grid is at least d metres wide and high everywhere on the map */
      cellX: (d) => d / mx(latMax), cellY: (d) => d / my(0)
    };
  }
  /* accepted points in a grid of cells at least d wide: only the 3 x 3 cells around a place have to be looked at */
  function inhibitor(d, M, x0, y0) {
    const on = d > 0, cx = on ? M.cellX(d) : 1, cy = on ? M.cellY(d) : 1, cells = new Map();
    const lim = d * (1 - 1e-12);
    let count = 0;
    const key = (ix, iy) => (ix + 2) * 67108864 + (iy + 2);
    return {
      d, on,
      get size() { return count; },
      ok(x, y) {
        if (!on) return true;
        const ix = Math.floor((x - x0) / cx), iy = Math.floor((y - y0) / cy);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
          const c = cells.get(key(ix + a, iy + b));
          if (c) for (let i = 0; i < c.length; i += 2) if (M.dist(x, y, c[i], c[i + 1]) < lim) return false;
        }
        return true;
      },
      add(x, y) {
        count++;
        if (!on) return;
        const k = key(Math.floor((x - x0) / cx), Math.floor((y - y0) / cy));
        const c = cells.get(k); if (c) c.push(x, y); else cells.set(k, [x, y]);
      }
    };
  }

  /* ------------------------------------------------ polygons ------------------------------------------------ */
  function inRing(r, x, y) {
    let inside = false;
    for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  /* polys: list of polygons, each a list of rings (flat x, y arrays); the first ring is the outline, the others are holes */
  function inPolys(polys, x, y) {
    for (const rings of polys) {
      if (!inRing(rings[0], x, y)) continue;
      let hole = false;
      for (let k = 1; k < rings.length; k++) if (inRing(rings[k], x, y)) { hole = true; break; }
      if (!hole) return true;
    }
    return false;
  }
  /* distance from a place to the nearest polygon edge, in metres; kx and ky are metres per map unit at that place */
  function edgeDistance(polys, x, y, kx, ky) {
    let best = Infinity;
    for (const rings of polys) for (const r of rings) {
      for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
        const ax = (r[j] - x) * kx, ay = (r[j + 1] - y) * ky, bx = (r[i] - x) * kx, by = (r[i + 1] - y) * ky;
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
        let t = L > 0 ? -(ax * dx + ay * dy) / L : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = ax + t * dx, py = ay + t * dy, dd = px * px + py * py;
        if (dd < best) best = dd;
      }
    }
    return Math.sqrt(best);
  }
  /* Mark the cells of a grid against polygons. geo = {x0, y0, dx, dy, w, h}: cell (c, r) has its centre at
     x0 + (c + 0.5) dx, y0 + (r + 0.5) dy (dy is negative for a north-up raster).
     bit 1: the centre of the cell is inside (the rule GDAL uses to burn polygons into a raster);
     bit 2: the cell may hold places that are inside (bit 1, or a polygon edge passes through it or next to it). */
  function polygonMask(polys, geo) {
    const { x0, y0, dx, dy, w, h } = geo, mask = new Uint8Array(w * h), edge = new Uint8Array(w * h);
    const xs = [];
    for (const rings of polys) {
      let ymin = Infinity, ymax = -Infinity;
      for (const r of rings) for (let i = 1; i < r.length; i += 2) { if (r[i] < ymin) ymin = r[i]; if (r[i] > ymax) ymax = r[i]; }
      let ra = Math.floor((ymin - y0) / dy - 0.5), rb = Math.floor((ymax - y0) / dy - 0.5);
      if (ra > rb) { const t = ra; ra = rb; rb = t; }
      ra = Math.max(0, ra - 1); rb = Math.min(h - 1, rb + 1);
      for (let row = ra; row <= rb; row++) {
        const y = y0 + (row + 0.5) * dy; xs.length = 0;
        for (const r of rings) for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
          const yi = r[i + 1], yj = r[j + 1];
          if ((yi > y) !== (yj > y)) xs.push((r[j] - r[i]) * (y - yi) / (yj - yi) + r[i]);
        }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          /* centres with xs[k] < x < xs[k + 1]: the even-odd rule covers holes as well */
          let ca = Math.ceil((xs[k] - x0) / dx - 0.5), cb = Math.floor((xs[k + 1] - x0) / dx - 0.5);
          if (x0 + (ca + 0.5) * dx <= xs[k]) ca++;
          if (x0 + (cb + 0.5) * dx >= xs[k + 1]) cb--;
          ca = Math.max(0, ca); cb = Math.min(w - 1, cb);
          for (let c = ca, o = row * w; c <= cb; c++) mask[o + c] |= 1;
        }
      }
      /* cells that an edge passes through */
      for (const r of rings) for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
        const c0 = (r[j] - x0) / dx, r0 = (r[j + 1] - y0) / dy, c1 = (r[i] - x0) / dx, r1 = (r[i + 1] - y0) / dy;
        const steps = Math.max(1, Math.ceil(2 * Math.max(Math.abs(c1 - c0), Math.abs(r1 - r0))));
        if (Math.max(c0, c1) < -1 || Math.max(r0, r1) < -1 || Math.min(c0, c1) > w || Math.min(r0, r1) > h) continue;
        for (let s = 0; s <= steps; s++) {
          const c = Math.floor(c0 + (c1 - c0) * s / steps), rr = Math.floor(r0 + (r1 - r0) * s / steps);
          if (c >= 0 && rr >= 0 && c < w && rr < h) edge[rr * w + c] = 1;
        }
      }
    }
    for (let r = 0; r < h; r++) for (let c = 0, o = r * w; c < w; c++) {
      if (mask[o + c] & 1) { mask[o + c] |= 2; continue; }
      let near = false;
      for (let a = -1; a <= 1 && !near; a++) { const rr = r + a; if (rr < 0 || rr >= h) continue; for (let b = -1; b <= 1; b++) { const cc = c + b; if (cc >= 0 && cc < w && edge[rr * w + cc]) { near = true; break; } } }
      if (near) mask[o + c] |= 2;
    }
    return mask;
  }

  /* first index whose cumulative weight is above u */
  function pickCum(cum, u) {
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] > u) hi = mid; else lo = mid + 1; }
    return lo;
  }

  /* ------------------------------------------------ raster maps ------------------------------------------------ */
  /* Proposes places on a raster of class codes and keeps those that pass every test.
     o = { grid: {w, h, idx, NONE, codes, fx, fy, exact}   class indexes on the level that was read (PV.mapclass.classGrid)
           W, H, origin: [x, y], res: [dx, dy]              the full-resolution raster
           include: [bool per class index]                  classes that may receive points
           mask: Uint8Array or null                         from polygonMask (the area of interest), on the grid
           rowWeight(row)                                   relative ground area of one cell of that grid row
           accept(x, y)                                     the exact tests that do not depend on the class (area of interest, edge buffer)
           readClass(col, row) -> Promise<code or null>     the class at full resolution; used only when the grid is an overview
           rng, inhib }
     A place is proposed like this: a grid cell of the class with a chance proportional to its ground area, then a
     random position inside it, then the centre of the full-resolution pixel under that position. Every pixel of a
     class has the same chance (weighted by its ground area on a map in degrees). On an overview the class is read
     again at full resolution and the place is dropped when it differs: the pixels of the class that the overview
     shows as another class are never proposed, which is the stated approximation.
     draw(ci, want, onProgress): ci is a class index, or -1 for "any included class". */
  function gridSampler(o) {
    const g = o.grid, w = g.w, h = g.h, idx = g.idx, K = g.codes.length, inc = o.include, mask = o.mask;
    const cnt = new Uint32Array((K + 1) * h);                 // cells per class and row; the last block is "any included class"
    for (let r = 0; r < h; r++) for (let c = 0, p = r * w; c < w; c++, p++) {
      const k = idx[p];
      if (k === g.NONE || !inc[k] || (mask && !(mask[p] & 2))) continue;
      cnt[k * h + r]++; cnt[K * h + r]++;
    }
    const cum = [], total = [], cells = [];
    for (let k = 0; k <= K; k++) {
      const a = new Float64Array(h); let s = 0, n = 0;
      for (let r = 0; r < h; r++) { const q = cnt[k * h + r]; n += q; s += q * o.rowWeight(r); a[r] = s; }
      cum.push(a); total.push(s); cells.push(n);
    }
    let wMax = 0; for (let r = 0; r < h; r++) wMax = Math.max(wMax, o.rowWeight(r));
    const taken = new Set();
    const eligible = (p, ci) => { const k = idx[p]; return k !== g.NONE && inc[k] && (ci < 0 || k === ci) && (!mask || (mask[p] & 2) !== 0); };
    /* the full-resolution pixel under a random position in grid cell (c, r) */
    function place(c, r) {
      const col = Math.min(o.W - 1, Math.floor((c + o.rng()) * g.fx)), row = Math.min(o.H - 1, Math.floor((r + o.rng()) * g.fy));
      return { col, row, x: o.origin[0] + (col + 0.5) * o.res[0], y: o.origin[1] + (row + 0.5) * o.res[1] };
    }
    async function test(q, c, r, ci, st) {
      const key = q.row * o.W + q.col;
      if (taken.has(key)) { st.rejDuplicate++; return false; }
      if (!o.accept(q.x, q.y)) { st.rejArea++; return false; }
      if (!o.inhib.ok(q.x, q.y)) { st.rejDistance++; return false; }
      let k = idx[r * w + c];
      if (!g.exact) {
        st.read++;
        const code = await o.readClass(q.col, q.row);
        k = code == null ? -1 : g.codes.indexOf(code);
        if (k < 0 || !inc[k] || (ci >= 0 && k !== ci)) { st.rejClass++; return false; }
      }
      taken.add(key); o.inhib.add(q.x, q.y);
      st.pts.push({ x: q.x, y: q.y, col: q.col, row: q.row, ci: k });
      return true;
    }
    async function draw(ci, want, onProgress) {
      const kk = ci < 0 ? K : ci, st = { pts: [], proposed: 0, read: 0, rejDuplicate: 0, rejArea: 0, rejDistance: 0, rejClass: 0, exhausted: false, scanned: false };
      if (!(total[kk] > 0) || want <= 0) { st.exhausted = !(total[kk] > 0); return st; }
      const failCap = 3000 + 30 * want;
      let fails = 0, tick = 0;
      while (st.pts.length < want && fails < failCap) {
        const r = pickCum(cum[kk], o.rng() * total[kk]);
        let n = Math.floor(o.rng() * cnt[kk * h + r]), c = -1;
        for (let x = 0, p = r * w; x < w; x++, p++) if (eligible(p, ci) && n-- === 0) { c = x; break; }
        if (c < 0) { fails++; continue; }
        st.proposed++;
        if (await test(place(c, r), c, r, ci, st)) fails = 0; else fails++;
        if (onProgress && ++tick % 64 === 0) await onProgress(st.pts.length / want);
      }
      if (st.pts.length >= want) return st;
      /* many misses in a row: list the cells that can still take a point and go through them in random order */
      if (cells[kk] > 8e6) return st;
      st.scanned = true;
      let list = new Uint32Array(cells[kk]), m = 0;
      for (let r = 0; r < h; r++) {
        if (!cnt[kk * h + r]) continue;
        const y = o.origin[1] + (r + 0.5) * g.fy * o.res[1];
        for (let c = 0, p = r * w; c < w; c++, p++) {
          if (!eligible(p, ci)) continue;
          if (g.exact && (taken.has(r * o.W + c) || !o.inhib.ok(o.origin[0] + (c + 0.5) * o.res[0], y))) continue;
          list[m++] = p;
        }
      }
      while (m > 0 && st.pts.length < want) {
        const i = Math.floor(o.rng() * m), p = list[i], r = Math.floor(p / w), c = p - r * w;
        if (o.rng() * wMax > o.rowWeight(r)) continue;          // keeps the chance proportional to ground area
        list[i] = list[--m];
        st.proposed++;
        await test(place(c, r), c, r, ci, st);
        if (onProgress && ++tick % 64 === 0) await onProgress(st.pts.length / want);
      }
      st.exhausted = g.exact && m === 0 && st.pts.length < want;
      list = null;
      return st;
    }
    /* the class index of the grid cell over a full-resolution pixel (exact grids only) */
    const classOfPixel = (col, row) => { const k = idx[Math.floor(row / g.fy) * w + Math.floor(col / g.fx)]; return k === g.NONE ? -1 : k; };
    return { draw, cells, total, taken, classOfPixel };
  }

  /* ------------------------------------------------ polygon maps ------------------------------------------------ */
  /* o = { parts: [{rings, bbox, w, fi, ci}]   one entry per polygon: its rings, extent, ground area, feature and class index
           classAt(x, y) -> {fi, ci} or null   the feature that gives the class at a place (the first one found, as in compare.html)
           degree: bool                        the map is in degrees: latitudes are drawn so that equal areas have equal chances
           accept(x, y), rng, inhib }
     A place is proposed like this: a polygon with a chance proportional to the area of its EXTENT (bounding box; on a
     map in degrees the equal-area measure, longitude span x difference of sin latitude), then one random place in
     that extent, kept when it is inside the polygon and that polygon is the one that gives the class there. A miss
     starts again from a new choice of polygon. Every place of the class then has the same chance: the chance of a
     place inside polygon i is (extent_i / sum of extents) x (1 / extent_i), which does not depend on i. Choosing the
     polygon by its own area and trying once in its extent would NOT be uniform (compact polygons would get more
     points per area than sprawling ones). */
  function vectorSampler(o) {
    const byClass = new Map();
    /* the measure of an extent that is proportional to its ground area */
    const extent = (b) => Math.max(0, (b[2] - b[0]) * (o.degree ? Math.sin(b[3] * D2R) - Math.sin(b[1] * D2R) : b[3] - b[1]));
    function group(ci) {
      let gp = byClass.get(ci);
      if (!gp) {
        const list = o.parts.filter((p) => (ci < 0 ? p.ci >= 0 : p.ci === ci)), cum = new Float64Array(list.length);
        let s = 0, area = 0; list.forEach((p, i) => { s += extent(p.bbox); cum[i] = s; area += p.w; });
        byClass.set(ci, (gp = { list, cum, total: s, area }));
      }
      return gp;
    }
    async function draw(ci, want, onProgress) {
      const gp = group(ci), st = { pts: [], proposed: 0, read: 0, rejDuplicate: 0, rejArea: 0, rejDistance: 0, rejClass: 0, rejOutside: 0, exhausted: false, scanned: false };
      if (!(gp.total > 0) || want <= 0) { st.exhausted = !(gp.total > 0); return st; }
      const failCap = 5000 + 50 * want, hardCap = 2e6 + 5000 * want;
      let fails = 0, tick = 0;
      while (st.pts.length < want && fails < failCap && st.proposed < hardCap) {
        const part = gp.list[pickCum(gp.cum, o.rng() * gp.total)], b = part.bbox;
        const x = b[0] + o.rng() * (b[2] - b[0]), u = o.rng();
        let y;
        if (o.degree) { const s0 = Math.sin(b[1] * D2R), s1 = Math.sin(b[3] * D2R); y = Math.asin(s0 + u * (s1 - s0)) / D2R; }
        else y = b[1] + u * (b[3] - b[1]);
        st.proposed++;
        if (onProgress && ++tick % 256 === 0) await onProgress(st.pts.length / want);
        if (!inPolys([part.rings], x, y)) { st.rejOutside++; continue; }
        const hit = o.classAt(x, y);
        if (!hit || hit.fi !== part.fi) { st.rejClass++; continue; }
        if (!o.accept(x, y)) { st.rejArea++; fails++; continue; }
        if (!o.inhib.ok(x, y)) { st.rejDistance++; fails++; continue; }
        o.inhib.add(x, y); fails = 0;
        st.pts.push({ x, y, ci: part.ci });
      }
      return st;
    }
    return { draw, total: (ci) => group(ci).area };
  }

  /* ------------------------------------------------ systematic ------------------------------------------------ */
  /* The nodes of a square grid with a random start over an extent. o = {bbox: [x0, y0, x1, y1], spacing (metres), M (metric), rng}
     On a map in degrees the rows are `spacing` apart in latitude and the nodes of a row are `spacing` apart along
     that row, so the density of nodes per ground area is the same everywhere. */
  function systematicNodes(o) {
    const b = o.bbox, M = o.M, u1 = o.rng(), u2 = o.rng(), out = [];
    const yc = (b[1] + b[3]) / 2, sy = o.spacing / M.my(yc);
    const ny = Math.ceil((b[3] - b[1]) / sy) + 1;
    for (let j = 0; j < ny; j++) {
      const y = b[1] + (u2 + j) * sy; if (y > b[3]) break;
      const sx = o.spacing / M.mx(M.degree ? y : yc);
      if (!(sx > 0) || (b[2] - b[0]) / sx * ny > 2e7) throw new Error('The grid would have more than 20 million nodes. Use a larger spacing (fewer points per area).');
      for (let i = 0; ; i++) { const x = b[0] + (u1 + i) * sx; if (x > b[2]) break; out.push([x, y]); }
    }
    return out;
  }

  /* ------------------------------------------------ files ------------------------------------------------ */
  const csvCell = (v) => { const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  /* opaque codes for the groups of spare points (one per stratum, or one for the whole map). They are random
     letters fixed by the seed: not the class code, not its name, and not in the order of the classes, so the
     interpreters' file can say which points share a stratum without saying which class it is. */
  function groupCodes(n, seed) {
    const r = PV.rng((seed ^ 0x5bd1e995) >>> 0), L = 'BCDFGHJKLMNPQRSTVWXZ', out = [], used = new Set();
    while (out.length < n) {
      let c = 'G'; for (let k = 0; k < 3; k++) c += L[Math.floor(r() * L.length)];
      if (!used.has(c)) { used.add(c); out.push(c); }
    }
    return out;
  }
  /* points: [{id, x, y, code, name, backup (0 or 1), order, group, lon, lat}]
     order: the draw order within the stratum (stratified) or over the whole map (other designs), spare points after the main ones */
  function toCsv(points, crsLabel, dec) {
    const rows = ['point_id,x,y,crs,stratum_code,stratum_name,backup,order,group'];
    for (const p of points) rows.push([p.id, p.x.toFixed(dec), p.y.toFixed(dec), crsLabel, p.code, p.name, p.backup, p.order, p.group].map(csvCell).join(','));
    return rows.join('\n') + '\n';
  }
  /* the file for the people who label: no class, rows in the order of the point ids. group (opaque) tells which
     spare points may replace a point; order is given for spare points only, so that they are used in the order drawn */
  function toInterpreterCsv(points, crsLabel, dec) {
    const rows = ['point_id,x,y,crs,backup,group,order'];
    const sorted = points.slice().sort((a, b) => (a.backup - b.backup) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const p of sorted) rows.push([p.id, p.x.toFixed(dec), p.y.toFixed(dec), crsLabel, p.backup, p.group, p.backup ? p.order : ''].map(csvCell).join(','));
    return rows.join('\n') + '\n';
  }
  function toGeojson(points, crsLabel, dec, name) {
    const f = points.map((p) => '{"type":"Feature","geometry":{"type":"Point","coordinates":[' + p.lon.toFixed(8) + ',' + p.lat.toFixed(8) + ']},"properties":' +
      JSON.stringify({ point_id: p.id, x: +p.x.toFixed(dec), y: +p.y.toFixed(dec), crs: crsLabel, stratum_code: p.code, stratum_name: p.name, backup: p.backup, order: p.order, group: p.group }) + '}');
    return '{"type":"FeatureCollection","name":' + JSON.stringify(name || 'sample') + ',"features":[\n' + f.join(',\n') + '\n]}\n';
  }

  PV.sampling = { sdOf, sampleSize, sampleSizeSimple, largestRemainder, withFloor, defaultM, allocate, expectedSe, packing,
    metric, inhibitor, inRing, inPolys, edgeDistance, polygonMask, pickCum, gridSampler, vectorSampler, systematicNodes, groupCodes, toCsv, toInterpreterCsv, toGeojson };
})();
