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
  /* the cyan crosshair of the labelling screen, with its dark outline; for a person, whose picture is made smaller to fit the
     page, a white line in a wide black one, so it shows on dark and on light ground */
  function cross(ctx, x, y, s, person) {
    const r = 0.032 * s, a = 0.06 * s, b = 0.16 * s;
    const draw = (col, lw) => {
      ctx.strokeStyle = col; ctx.lineWidth = lw;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y - a); ctx.lineTo(x, y - b); ctx.moveTo(x, y + a); ctx.lineTo(x, y + b);
      ctx.moveTo(x - a, y); ctx.lineTo(x - b, y); ctx.moveTo(x + a, y); ctx.lineTo(x + b, y);
      ctx.stroke();
    };
    if (person) { draw('#000', 8); draw('#fff', 3.5); return; }
    draw('#000', 4); draw('#00e5ff', 2);
  }

  /* one point: read its chips at the zoom levels of the project, draw every view with the global stretch and put them
     on one white grid (rows = views, columns = zoom levels). Chips are enlarged with nearest neighbour, so the grid
     adds no detail the chip does not have. Returns {b64, w, h, chip, tokens}.
     o.person: the same grid for the eyes of a person (js/ai_judge.js): larger words, the other crosshair and, with
     person.esri (raster system to longitude and latitude), one more row with Esri World Imagery. Never sent to the AI. */
  async function build(o) {
    const V = o.views.map(PV.views.byKey), L = layout(V.length, o.mags.length, o.size);
    const chips = await Promise.all(o.mags.map((m) => PV.raster.readChip(o.R, o.q.col, o.q.row, m, o.chipPx)));
    const cv = document.createElement('canvas');
    const person = o.person || null, esri = (person && person.esri) || null, F = person ? 19 : 0;
    cv.width = L.w; cv.height = L.h + (esri ? L.chip + GAP : 0);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = '#192a3d'; ctx.textBaseline = 'middle';
    ctx.font = '600 ' + (F || 15) + 'px Segoe UI, Roboto, Helvetica, Arial, sans-serif';
    o.mags.forEach((m, j) => {
      const x = LAB_W + j * (L.chip + GAP) + L.chip / 2;
      ctx.textAlign = 'center';
      ctx.fillText(PV.magLabel(m).replace('×', 'x') + ', ' + PV.fmtLen((o.chipPx / m) * o.R.px, o.units) + ' across', x, HEAD_H / 2);
    });
    const tmp = document.createElement('canvas');
    const label = (text, y0) => {
      ctx.textAlign = 'left'; ctx.fillStyle = '#192a3d'; ctx.font = '600 ' + (F || 14) + 'px Segoe UI, Roboto, Helvetica, Arial, sans-serif';
      const lines = wrap(ctx, text, LAB_W - 14, person ? 6 : 4);
      lines.forEach((t, k) => ctx.fillText(t, 6, y0 + L.chip / 2 + (k - (lines.length - 1) / 2) * (person ? 24 : 18)));
    };
    V.forEach((v, i) => {
      const y0 = HEAD_H + i * (L.chip + GAP);
      label(v.name, y0);
      chips.forEach((chip, j) => {
        PV.views.render(tmp, chip, v, o.roles, o.stretch, o.isND, o.R);   // the same index image a person sees: from reflectance where the image states its scale and offset
        const x0 = LAB_W + j * (L.chip + GAP);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tmp, 0, 0, chip.n, chip.n, x0, y0, L.chip, L.chip);
        cross(ctx, x0 + (chip.cx / chip.n) * L.chip, y0 + (chip.cy / chip.n) * L.chip, L.chip, !!person);
      });
    });
    if (esri) {
      const RI = PV.refImagery, y0 = HEAD_H + V.length * (L.chip + GAP); let best = null;
      for (let j = 0; j < chips.length; j++) {
        const chip = chips[j], x0 = LAB_W + j * (L.chip + GAP), one = document.createElement('canvas');
        const r = await RI.draw({ R: o.R, tr: esri, q: o.q, chip, canvas: one, side: L.chip }).catch(() => ({ ok: false }));
        if (!r.ok) { ctx.fillStyle = '#5f7186'; ctx.textAlign = 'center'; ctx.font = F + 'px Segoe UI, Roboto, Helvetica, Arial, sans-serif'; ctx.fillText('Not available now', x0 + L.chip / 2, y0 + L.chip / 2); continue; }
        ctx.drawImage(one, x0, y0); if (!best || r.z > best.z) best = r;
        cross(ctx, x0 + (chip.cx / chip.n) * L.chip, y0 + (chip.cy / chip.n) * L.chip, L.chip, true);
      }
      label(RI.NAME + (best && best.date ? ', ' + RI.day(best.date) : '') + '. ' + RI.POWERED, y0);
    }
    const url = cv.toDataURL('image/png');
    return { b64: url.slice(url.indexOf(',') + 1), w: cv.width, h: cv.height, chip: L.chip, tokens: L.tokens };
  }

  /* the values at the point for the AI interpreter: what a person reads in the line "At the point" (js/views.js). A band
     with the scale and offset the image states (reflectance, for an image of Find imagery, satellite bands added to an
     image, a GeoTIFF with them, or the two numbers the coordinator typed), else as stored; under the name a person sees:
     the role, and for a band without a role its name in the file. Without R (a caller that has no raster): as stored. */
  const bandName = (R, r, b) => (R ? String(PV.views.bandLabel(R, r, b)).replace(/[\s,;:.]+/g, ' ').trim().slice(0, 40) || 'Band ' + (b + 1) : r === 'Other' ? 'Band ' + (b + 1) : r);
  function valuesText(roles, vals, isND, R) {
    const num = (x) => { const a = Math.abs(x); return a >= 1000 ? x.toFixed(1) : String(+x.toPrecision(5)); };
    return roles.map((r, b) => [r, b]).filter(([r]) => r !== 'Ignore')
      .map(([r, b]) => bandName(R, r, b) + ' ' + (isND(vals[b]) ? 'NoData' : num(R ? PV.views.shownValue(R, b, vals[b]) : vals[b]))).join(', ');
  }
  /* the index views of the project at the point, as a person reads them in the headings of the views ('' without one) */
  function indexText(views, roles, vals, isND, R) {
    const t = (views || []).map(PV.views.byKey).filter((V) => V && V.fn).map((V) => V.name.replace(/ \(.*\)$/, '') + ' ' + PV.views.valueText(V, vals, roles, isND, R));
    return t.join(t.some((x) => x.includes(',')) ? '; ' : ', ');      // "NDVI water, no value; NDWI 0.31"
  }

  async function sha256b64(b64) {
    const bin = atob(b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return PV.sha256(u.buffer);
  }

  PV.aiGrid = { layout, build, valuesText, indexText, bandName, sha256b64, CHIP };
})();
