/* Point Verification: the small versions of a large GeoTIFF, made beside the page (js/levels.js). AGPL-3.0-or-later
   A worker with the reader and the overview builder of the page. It gets the file, reads it once and sends back the
   levels. While the page reads the same disk it waits (hold). A page opened from file:// gets no such worker and does the
   work itself, in short turns. */
'use strict';
self.window = self;
importScripts('../vendor/geotiff-2.1.3.min.js', '../vendor/proj4-2.23.0.min.js', 'util.js', 'crs.js', 'raster.js');
self.document = { addEventListener() { /* no page here, no clicks */ } };
importScripts('tiffwrite.js', 'overviews.js');
delete self.document;
let held = false; const wake = [];
onmessage = async (e) => {
  const m = e.data;
  if (m.k === 'hold') { held = m.on; if (!held) wake.splice(0).forEach((f) => f()); return; }
  try {
    const R = await PV.raster.open(m.file);
    R.quiet = true; R.nodata = m.nodata; if (R.ycc) R.ycc.off = m.oldColours;
    let said = 0;
    const out = await PV.overviews.build(R, { raw: m.raw, bands: m.bands, kind: m.kind, show: m.show,
      onRows: (r) => { const bands = r.bands.map((a) => a.slice()); postMessage({ rows: Object.assign({}, r, { bands }) }, bands.map((a) => a.buffer)); },
      turn: async () => { while (held) await new Promise((r) => wake.push(r)); },
      onProgress: (f) => { const t = Date.now(); if (t - said > 200) { said = t; postMessage({ f }); } } });
    const bufs = [];
    out.levels.forEach((l) => l.bands.forEach((a) => bufs.push(a.buffer)));
    postMessage({ out }, bufs);
  } catch (err) { postMessage({ err: (err && err.message) || String(err) }); }
};
postMessage({ here: PV.VERSION });
