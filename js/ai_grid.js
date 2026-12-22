/* Point Verification: the image grid an AI interpreter sees for one point (views x zoom levels, same chips as a person). AGPL-3.0-or-later */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  const MAX_SIDE = 2576, MAX_TOKENS = 4784;            // larger images are scaled down by the API
  const LAB_W = 170, HEAD_H = 40, GAP = 4;
  const CHIP = { standard: 320, small: 224 };

  /* the size of the grid for nv views and nm zoom levels: chips shrink until the image fits the limits */
  function layout(nv, nm, size) {
    let c = CHIP[size] || CHIP.standard;
    const dims = (c) => ({ w: LAB_W + nm * (c + GAP), h: HEAD_H + nv * (c + GAP) });
    for (; c > 96; c -= 8) { const d = dims(c); if (Math.max(d.w, d.h) <= MAX_SIDE && PV.ai.imageTokens(d.w, d.h) <= MAX_TOKENS) break; }
    const d = dims(c);
    return { chip: c, w: d.w, h: d.h, tokens: PV.ai.imageTokens(d.w, d.h) };
  }

  /* text wrapped into a box of width w, at most maxLines lines */
  function wrap(ctx, text, w, maxLines) {
    const words = String(text).split(/\s+/), lines = [];
    let cur = '';
    for (const wd of words) {
      const t = cur ? cur + ' ' + wd : wd;
      if (ctx.measureText(t).width <= w || !cur) cur = t; else { lines.push(cur); cur = wd; }
    }
    if (cur) lines.push(cur);
    return lines.slice(0, maxLines);
  }
  /* the cyan crosshair of the labelling screen, with its dark outline */
  function cross(ctx, x, y, s) {
    const r = 0.032 * s, a = 0.06 * s, b = 0.16 * s;
    const draw = (col, lw) => {
      ctx.strokeStyle = col; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y - a); ctx.lineTo(x, y - b); ctx.moveTo(x, y + a); ctx.lineTo(x, y + b);
      ctx.moveTo(x - a, y); ctx.lineTo(x - b, y); ctx.moveTo(x + a, y); ctx.lineTo(x + b, y);
      ctx.stroke();
    };
    draw('#000', 4); draw('#00e5ff', 2);
  }

  /* one point: read its chips at the zoom levels of the project, draw every view with the global stretch and put them
     on one white grid (rows = views, columns = zoom levels). Chips are enlarged with nearest neighbour, so the grid
     adds no detail the chip does not have. Returns {b64, w, h, chip, tokens}. */
  async function build(o) {
    const V = o.views.map(PV.views.byKey), L = layout(V.length, o.mags.length, o.size);
    const chips = await Promise.all(o.mags.map((m) => PV.raster.readChip(o.R, o.q.col, o.q.row, m, o.chipPx)));
    const cv = document.createElement('canvas');
    cv.width = L.w; cv.height = L.h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, L.w, L.h);
    ctx.fillStyle = '#192a3d'; ctx.textBaseline = 'middle';
    ctx.font = '600 15px Segoe UI, Roboto, Helvetica, Arial, sans-serif';
    o.mags.forEach((m, j) => {
      const x = LAB_W + j * (L.chip + GAP) + L.chip / 2;
      ctx.textAlign = 'center';
      ctx.fillText(PV.magLabel(m).replace('×', 'x') + ', ' + PV.fmtLen((o.chipPx / m) * o.R.px, o.units) + ' across', x, HEAD_H / 2);
    });
    const tmp = document.createElement('canvas');
    V.forEach((v, i) => {
      const y0 = HEAD_H + i * (L.chip + GAP);
      ctx.textAlign = 'left'; ctx.fillStyle = '#192a3d'; ctx.font = '600 14px Segoe UI, Roboto, Helvetica, Arial, sans-serif';
      const lines = wrap(ctx, v.name, LAB_W - 14, 4);
      lines.forEach((t, k) => ctx.fillText(t, 6, y0 + L.chip / 2 + (k - (lines.length - 1) / 2) * 18));
      chips.forEach((chip, j) => {
        PV.views.render(tmp, chip, v, o.roles, o.stretch, o.isND);
        const x0 = LAB_W + j * (L.chip + GAP);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tmp, 0, 0, chip.n, chip.n, x0, y0, L.chip, L.chip);
        cross(ctx, x0 + (chip.cx / chip.n) * L.chip, y0 + (chip.cy / chip.n) * L.chip, L.chip);
      });
    });
    const url = cv.toDataURL('image/png');
    return { b64: url.slice(url.indexOf(',') + 1), w: L.w, h: L.h, chip: L.chip, tokens: L.tokens };
  }

  /* the values at the point for the AI interpreter */
  /* R (optional): satellite bands added to an image (js/composite.js) are stored as the provider's digital numbers;
     their scale and offset turn them into reflectance, the scale of the image's own bands (the same for a person). Other
     bands go as stored, as the protocol says; since 0.4.6 the "At the point" line of a person also applies a scale and
     offset that a whole image states (js/views.js, shownValue), which the AI requests do not yet do. */
  function valuesText(roles, vals, isND, R) {
    const num = (x) => { const a = Math.abs(x); return a >= 1000 ? x.toFixed(1) : String(+x.toPrecision(5)); };
    const val = (b) => (PV.composite && R ? PV.composite.shownValue(R, b, vals[b]) : vals[b]);
    return roles.map((r, b) => [r, b]).filter(([r]) => r !== 'Ignore')
      .map(([r, b]) => (r === 'Other' ? 'Band ' + (b + 1) : r) + ' ' + (isND(vals[b]) ? 'NoData' : num(val(b)))).join(', ');
  }

  async function sha256b64(b64) {
    const bin = atob(b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return PV.sha256(u.buffer);
  }

  PV.aiGrid = { layout, build, valuesText, sha256b64, CHIP };
})();
