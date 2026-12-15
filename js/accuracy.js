/* Point Verification: accuracy and agreement estimators (no DOM, no files). AGPL-3.0-or-later
   One estimator serves both designs. A sample unit is {stratum, map, ref}. Each stratum h has a weight W_h
   (its share of the map area) and n_h units. For a 0/1 variable y:
     mean      Y = sum_h W_h * ybar_h              V(Y) = sum_h W_h^2 * s2_yh / n_h
     ratio     R = Y / X                           V(R) = (1/X^2) * sum_h W_h^2 * (s2_yh + R^2 s2_xh - 2 R s_xyh) / n_h
   (Stehman 2014, Int. J. Remote Sensing 35:4923-4939). When the strata are the map classes these are exactly
   equations 1 to 10 of Olofsson et al. (2014, Remote Sensing of Environment 148:42-57). Simple random sampling
   is the same estimator with one stratum of weight 1. No finite population correction is applied. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  const Z95 = 1.959963984540054;   // standard normal quantile for a two-sided 95 % interval
  const MIN_STRATUM_N = 2;         // a stratum needs two units before it can add to a variance

  const ci = (est, se) => (est == null || se == null ? { est, se, lo: null, hi: null }
    : { est, se, lo: Math.max(0, est - Z95 * se), hi: Math.min(1, est + Z95 * se) });

  /* units: [{stratum, map, ref}], weights: {stratum: W} (any positive scale; normalised here),
     classes: ordered class names used for rows (map) and columns (reference) */
  function estimate(units, weights, classes) {
    const q = classes.length, ix = new Map(classes.map((c, i) => [c, i]));
    const by = new Map();
    for (const u of units) { if (!by.has(u.stratum)) by.set(u.stratum, []); by.get(u.stratum).push(u); }
    const strata = Array.from(by.keys());
    let wsum = 0;
    for (const h of strata) wsum += weights[h];
    const H = strata.map((h) => ({ key: h, W: weights[h] / wsum, n: by.get(h).length, units: by.get(h) }));
    const small = H.filter((h) => h.n < MIN_STRATUM_N).map((h) => h.key);

    const zero = () => Array.from({ length: q }, () => new Array(q).fill(0));
    const counts = zero(), prop = zero();
    for (const h of H) {
      const c = zero();
      for (const u of h.units) c[ix.get(u.map)][ix.get(u.ref)]++;
      for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) { counts[i][j] += c[i][j]; prop[i][j] += h.W * c[i][j] / h.n; }
    }
    /* stratum sums of y, x and their squares and product, for 0/1 or small integer variables */
    function moments(h, y, x) {
      let sy = 0, sx = 0, syy = 0, sxx = 0, sxy = 0;
      for (const u of h.units) { const a = y(u), b = x ? x(u) : 0; sy += a; sx += b; syy += a * a; sxx += b * b; sxy += a * b; }
      const n = h.n, my = sy / n, mx = sx / n;
      const d = n - 1;
      return { my, mx, vy: d > 0 ? (syy - n * my * my) / d : 0, vx: d > 0 ? (sxx - n * mx * mx) / d : 0, cxy: d > 0 ? (sxy - n * my * mx) / d : 0 };
    }
    function mean(y) {
      let Y = 0, V = 0;
      for (const h of H) { const m = moments(h, y); Y += h.W * m.my; V += h.W * h.W * m.vy / h.n; }
      return ci(Y, Math.sqrt(Math.max(0, V)));
    }
    function ratio(y, x) {
      let Y = 0, X = 0; const M = [];
      for (const h of H) { const m = moments(h, y, x); M.push(m); Y += h.W * m.my; X += h.W * m.mx; }
      if (!(X > 0)) return ci(null, null);
      const R = Y / X; let V = 0;
      H.forEach((h, k) => { const m = M[k]; V += h.W * h.W * (m.vy + R * R * m.vx - 2 * R * m.cxy) / h.n; });
      return ci(R, Math.sqrt(Math.max(0, V)) / X);
    }
    const overall = mean((u) => (u.map === u.ref ? 1 : 0));
    const perClass = classes.map((c, k) => {
      const hit = (u) => (u.map === c && u.ref === c ? 1 : 0), isMap = (u) => (u.map === c ? 1 : 0), isRef = (u) => (u.ref === c ? 1 : 0);
      let nMap = 0, nRef = 0;
      for (let j = 0; j < q; j++) { nMap += counts[k][j]; nRef += counts[j][k]; }
      return {
        name: c, nMap, nRef,
        ua: ratio(hit, isMap), pa: ratio(hit, isRef),
        f1: ratio((u) => 2 * hit(u), (u) => isMap(u) + isRef(u)),
        mapShare: mean(isMap).est, refShare: mean(isRef)
      };
    });
    return { n: units.length, classes, counts, prop, overall, perClass,
      strata: H.map((h) => ({ key: h.key, W: h.W, n: h.n })), smallStrata: small, kappa: kappa(prop, units.length) };
  }

  /* Cohen's kappa from a square table (counts or proportions). The standard error is the delta-method one
     printed in Congalton and Green (2019); it assumes simple random sampling with n units. */
  function kappa(table, n) {
    const q = table.length; let tot = 0;
    for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) tot += table[i][j];
    if (!(tot > 0)) return { po: null, pe: null, est: null, se: null, lo: null, hi: null };
    const p = table.map((r) => r.map((v) => v / tot));
    const row = p.map((r) => r.reduce((a, b) => a + b, 0)), col = p[0].map((_, j) => p.reduce((a, r) => a + r[j], 0));
    let t1 = 0, t2 = 0, t3 = 0, t4 = 0;
    for (let i = 0; i < q; i++) {
      t1 += p[i][i]; t2 += row[i] * col[i]; t3 += p[i][i] * (row[i] + col[i]);
      for (let j = 0; j < q; j++) t4 += p[i][j] * (row[j] + col[i]) * (row[j] + col[i]);
    }
    if (1 - t2 <= 0) return { po: t1, pe: t2, est: null, se: null, lo: null, hi: null };
    const k = (t1 - t2) / (1 - t2);
    const v = (t1 * (1 - t1) / Math.pow(1 - t2, 2) + 2 * (1 - t1) * (2 * t1 * t2 - t3) / Math.pow(1 - t2, 3) +
      Math.pow(1 - t1, 2) * (t4 - 4 * t2 * t2) / Math.pow(1 - t2, 4)) / n;
    const se = Math.sqrt(Math.max(0, v));
    return { po: t1, pe: t2, est: k, se, lo: Math.max(-1, k - Z95 * se), hi: Math.min(1, k + Z95 * se) };
  }

  /* agreement between two label lists over the same points: pairs = [[a, b], ...] */
  function agreement(pairs, classes) {
    const ix = new Map(classes.map((c, i) => [c, i])), q = classes.length;
    const m = Array.from({ length: q }, () => new Array(q).fill(0));
    let agree = 0;
    for (const [a, b] of pairs) { m[ix.get(a)][ix.get(b)]++; if (a === b) agree++; }
    const n = pairs.length;
    const pa = n ? agree / n : null;
    return { n, agree, percent: pa, percentCi: n > 1 ? ci(pa, Math.sqrt(pa * (1 - pa) / (n - 1))) : ci(pa, null), matrix: m, kappa: kappa(m, n) };
  }

  PV.accuracy = { Z95, MIN_STRATUM_N, estimate, kappa, agreement, ci };
})();
