/* Point Verification: small helpers. AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  PV.VERSION = '0.4.4';
  PV.APP = 'Point Verification';
  PV.REPO = 'https://github.com/Nickkoro21/point-verification';

  PV.$ = (id) => document.getElementById(id);
  PV.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* mulberry32: small seeded generator, the same sequence in every browser */
  PV.rng = function (seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  /* Fisher-Yates with the seeded generator; returns a new array */
  PV.shuffle = function (arr, seed) {
    const a = arr.slice(), r = PV.rng(seed);
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  };
  PV.newSeed = () => 10000 + Math.floor(Math.random() * 89999);

  /* percentiles of a numeric array (copied into a Float64Array and sorted) */
  PV.percentiles = function (values, ps) {
    if (!values.length) return ps.map(() => NaN);
    const a = Float64Array.from(values).sort();
    return ps.map((p) => {
      const k = (a.length - 1) * p / 100, lo = Math.floor(k), hi = Math.ceil(k);
      return a[lo] + (a[hi] - a[lo]) * (k - lo);
    });
  };

  PV.sha256 = async function (buf) {
    if (!(window.crypto && crypto.subtle)) return 'unavailable';
    const h = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
  };

  PV.download = function (name, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };

  PV.toast = function (msg, ms) {
    const t = PV.$('toast'); if (!t) return;
    t.textContent = msg; t.classList.add('on');
    clearTimeout(PV._tt); PV._tt = setTimeout(() => t.classList.remove('on'), ms || 2200);
  };

  PV.fmt = function (v, unit) {
    if (v == null || Number.isNaN(v)) return 'n/a';
    const a = Math.abs(v);
    const s = a >= 1000 ? v.toFixed(0) : a >= 100 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3);
    return unit ? s + ' ' + unit : s;
  };
  PV.fmtLen = function (m, units) {
    if (units === 'degree') return (+m.toPrecision(3)) + '°';
    return m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' km' : m >= 10 ? m.toFixed(0) + ' m' : m.toFixed(1) + ' m';
  };
  PV.magLabel = (m) => (m >= 1 ? '×' + m : '×1/' + Math.round(1 / m));

  /* colour ramps (RGB stops) */
  PV.RAMPS = {
    magma: [[0, 0, 4], [59, 15, 112], [140, 41, 129], [222, 73, 104], [254, 159, 109], [252, 253, 191]],
    viridis: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],
    terrain: [[51, 102, 153], [0, 153, 102], [153, 204, 102], [230, 220, 150], [170, 130, 90], [250, 250, 250]],
    brbg: [[140, 81, 10], [216, 179, 101], [246, 232, 195], [199, 234, 229], [90, 180, 172], [1, 102, 94]],
    water: [[140, 81, 10], [216, 179, 101], [246, 246, 246], [146, 197, 222], [33, 102, 172]]
  };
  PV.rampAt = function (stops, t) {
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const n = stops.length - 1, i = Math.min(Math.floor(t * n), n - 1), f = t * n - i, a = stops[i], b = stops[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  };
  PV.rampCss = (stops) => 'linear-gradient(90deg,' + stops.map((c) => 'rgb(' + c.join(',') + ')').join(',') + ')';

  /* A longitude/latitude box [w, s, e, n] drawn on a copy of the world (the web map gives longitudes past ±180 there)
     moved by whole turns, so that its centre lies between -180 and 180. A box still past ±180 crosses the 180° meridian. */
  PV.wrapLonBox = function (a) {
    if (!a) return a;
    if (a[2] - a[0] >= 360) return [-180, a[1], 180, a[3]];
    const k = Math.round((a[0] + a[2]) / 720);
    return [a[0] - 360 * k, a[1], a[2] - 360 * k, a[3]];
  };
  PV.crossesAntimeridian = (a) => !!a && (a[0] < -180 || a[2] > 180 || a[2] <= a[0]);

  PV.readFileText = (file) => file.text();
  PV.readFileBuf = (file) => file.arrayBuffer();

  /* Keyboard: a file button is a <label> over a hidden file input, which Tab would skip. Every such label (and the
     project card of the start page) becomes a tab stop, and Enter or Space opens it as a click does. A label whose
     input is disabled (a locked step) is left alone. */
  if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined' && document.documentElement) {
    const SEL = 'label.btn, label.path';
    const one = (l) => { if (l.hasAttribute('tabindex') || (l.control && l.control.disabled)) return; l.setAttribute('tabindex', '0'); l.setAttribute('role', 'button'); };
    const mark = (root) => { if (root.matches && root.matches(SEL)) one(root); if (root.querySelectorAll) root.querySelectorAll(SEL).forEach(one); };
    new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) mark(n); }).observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => mark(document.documentElement));
    document.addEventListener('keydown', (e) => {
      const l = e.target;
      if ((e.key !== 'Enter' && e.key !== ' ') || !l || !l.matches || !l.matches(SEL) || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const c = l.control;
      if (c && c.type === 'file') { if (!c.disabled) c.click(); } else l.click();     // the file input itself: a label around its input would get the click twice
    });
  }
})();
