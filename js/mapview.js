/* Point Verification: basemap map (Leaflet) with the user's raster warped on top and the points. AGPL-3.0-or-later
   Only background map tiles come from the network. The raster preview is built in the browser from the
   smallest suitable overview and warped to Web Mercator with proj4; the user's files are never uploaded. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});

  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  const tile = (svc) => ESRI + svc + '/MapServer/tile/{z}/{y}/{x}';
  /* Esri asks for "Powered by Esri" next to the data attribution of its basemaps */
  const POWERED = 'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> | ';
  const ESRI_CANVAS = POWERED + 'Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community';
  /* maxNative: deepest zoom the provider serves; deeper zooms enlarge those tiles and request nothing more.
     probe: where Esri has no imagery at a zoom it sends a grey "Map data not yet available" tile instead of an
     error; such tiles are recognised and the layer steps back one zoom, so real imagery is enlarged instead. */
  const BASEMAPS = [
    { k: 'imagery', name: 'Satellite imagery (Esri)', attr: POWERED + 'Tiles © Esri: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
      layers: [{ url: tile('World_Imagery'), maxNative: 19, probe: true }] },
    { k: 'osm', name: 'OpenStreetMap', attr: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
      layers: [{ url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxNative: 19 }] },
    { k: 'light', name: 'Light gray canvas (Esri)', attr: ESRI_CANVAS,
      layers: [{ url: tile('Canvas/World_Light_Gray_Base'), maxNative: 16 }, { url: tile('Canvas/World_Light_Gray_Reference'), maxNative: 16 }] },
    { k: 'dark', name: 'Dark gray canvas (Esri)', attr: ESRI_CANVAS,
      layers: [{ url: tile('Canvas/World_Dark_Gray_Base'), maxNative: 16 }, { url: tile('Canvas/World_Dark_Gray_Reference'), maxNative: 16 }] },
    { k: 'none', name: 'None (white, works offline)', attr: '', layers: [] }
  ];
  const STORE = 'pv1:basemap', DEFAULT = 'imagery';
  const MAX_PX_FILE = 2.2e6, MAX_PX_URL = 1.1e6, MAX_OUT = 1536, GRID = 16, COARSE_BUDGET_MS = 12000;
  const KEY_RASTER = 'Dashed line: the edge of the raster file. NoData inside it is not drawn.';
  const RAD = 6378137, D2R = Math.PI / 180, MAXLAT = 85.05, MIN_NATIVE = 12;

  /* true for Esri's "no data here" tile: flat grey (204) at the corners and edges, where its text never reaches */
  let probeCtx = null;
  function isPlaceholder(img) {
    try {
      if (!probeCtx) { const c = document.createElement('canvas'); c.width = c.height = 256; probeCtx = c.getContext('2d', { willReadFrequently: true }); }
      probeCtx.drawImage(img, 0, 0, 256, 256);
      for (const [x, y] of [[2, 2], [253, 2], [2, 253], [253, 253], [128, 12], [128, 244], [12, 128], [244, 128]]) {
        const d = probeCtx.getImageData(x, y, 1, 1).data;
        if (d[0] !== d[1] || d[1] !== d[2] || d[0] < 201 || d[0] > 207) return false;
      }
      return true;
    } catch (e) { return false; }   // pixels not readable: leave the layer as it is
  }

  const savedBasemap = () => {
    let k = null; try { k = localStorage.getItem(STORE); } catch (e) { /* storage blocked */ }
    return BASEMAPS.some((b) => b.k === k) ? k : DEFAULT;
  };
  const wgs84 = () => PV.crs.fromEpsg(4326);
  const mercX = (lon) => RAD * lon * D2R;
  const mercY = (lat) => RAD * Math.log(Math.tan(Math.PI / 4 + (lat * D2R) / 2));
  const lonOf = (x) => x / RAD / D2R;
  const latOf = (y) => (2 * Math.atan(Math.exp(y / RAD)) - Math.PI / 2) / D2R;

  /* outline of the raster as [lat, lon] pairs; the edges are densified because straight grid edges curve on the map */
  function footprint(R, crs, seg) {
    seg = seg || 24;
    const [x0, y0, x1, y1] = R.bbox, tr = PV.crs.transformer(crs, wgs84()), ring = [];
    const edge = (ax, ay, bx, by) => { for (let i = 0; i < seg; i++) { const t = i / seg; ring.push([ax + (bx - ax) * t, ay + (by - ay) * t]); } };
    edge(x0, y1, x1, y1); edge(x1, y1, x1, y0); edge(x1, y0, x0, y0); edge(x0, y0, x0, y1);
    const out = [];
    for (const [x, y] of ring) {
      const [lon, lat] = tr(x, y);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error('The raster extent cannot be placed on the map with this coordinate system.');
      out.push([Math.max(-MAXLAT, Math.min(MAXLAT, lat)), lon]);
    }
    return out;
  }

  /* the finest level that is small enough to read whole: an overview, or the image itself when it is small. The small
     versions the page makes of a file without overviews (js/levels.js) are all small enough: the finest one is taken */
  function pickSource(R) {
    const cap = R.isFile ? MAX_PX_FILE : MAX_PX_URL;
    const levels = [{ img: R.img, factor: 1 }].concat(PV.raster && PV.raster.levelsOf ? PV.raster.levelsOf(R) : R.ovr);
    for (const l of levels) if (l.own || l.img.getWidth() * l.img.getHeight() <= cap) return l;
    return null;
  }

  /* Preview of the raster in Web Mercator. Every output pixel is mapped back to a raster pixel (nearest
     neighbour); the back-projection is computed with proj4 on a coarse grid and interpolated in between. */
  async function buildPreview(R, crs, o) {
    const rgb = ['Red', 'Green', 'Blue'].map((r) => o.roles.indexOf(r));
    const colour = rgb.every((i) => i >= 0 && i < R.nb), bands = colour ? rgb : [0];
    /* no overview small enough: a coarse preview from one pixel per tile, when the file allows it (null when too slow) */
    let src = pickSource(R);
    if (!src && PV.raster.canCoarse && PV.raster.canCoarse(R)) src = await PV.raster.coarseLevel(R, bands, { budgetMs: PV.raster.levelsSoon(R) ? 4000 : COARSE_BUDGET_MS });
    if (!src) return null;
    const d = await src.img.readRasters({ samples: bands, interleave: false });
    const sw = d.width, sh = d.height, n = sw * sh, nd = (v) => PV.raster.isND(R, v);
    const useGlobal = !!(o.stretch && bands.every((b) => o.stretch.band[b] && Number.isFinite(o.stretch.band[b][0])));
    const st = bands.map((b, k) => {
      if (useGlobal) return o.stretch.band[b];
      const step = Math.max(1, Math.floor(n / 150000)), v = [];
      for (let i = 0; i < n; i += step) if (!nd(d[k][i])) v.push(d[k][i]);
      const [p, q] = PV.percentiles(v, [2, 98]);
      return [p, q > p ? q : p + 1e-6];
    });
    const srcPx = new Uint32Array(n), s8 = new Uint8Array(srcPx.buffer);   // RGBA bytes, alpha 0 = NoData
    for (let i = 0; i < n; i++) {
      let bad = true;
      for (let k = 0; k < bands.length; k++) if (!nd(d[k][i])) { bad = false; break; }
      if (bad) continue;
      for (let k = 0; k < 3; k++) {
        const kk = colour ? k : 0, s = st[kk];
        let t = (d[kk][i] - s[0]) / (s[1] - s[0]); t = t > 0 ? (t < 1 ? t : 1) : 0;   // NaN in one band draws as 0
        s8[i * 4 + k] = 255 * t;
      }
      s8[i * 4 + 3] = 255;
    }
    const ring = footprint(R, crs, 48);
    let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
    for (const [la, lo] of ring) { if (la < la0) la0 = la; if (la > la1) la1 = la; if (lo < lo0) lo0 = lo; if (lo > lo1) lo1 = lo; }
    const mx0 = mercX(lo0), mx1 = mercX(lo1), my0 = mercY(la0), my1 = mercY(la1);
    const asp = (mx1 - mx0) / (my1 - my0), maxDim = Math.min(MAX_OUT, Math.max(256, Math.round(Math.max(sw, sh) * 1.15)));
    const W = Math.max(1, asp >= 1 ? maxDim : Math.round(maxDim * asp)), H = Math.max(1, asp >= 1 ? Math.round(maxDim / asp) : maxDim);
    const gx = Math.ceil(W / GRID) + 1, gy = Math.ceil(H / GRID) + 1;
    const fc = new Float64Array(gx * gy), fr = new Float64Array(gx * gy);
    const inv = PV.crs.transformer(wgs84(), crs), kx = sw / (src.W || R.W), ky = sh / (src.H || R.H);
    for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
      const lon = lonOf(mx0 + ((i * GRID) / W) * (mx1 - mx0)), lat = latOf(my1 - ((j * GRID) / H) * (my1 - my0));
      let c = NaN, r = NaN;
      try { const [X, Y] = inv(lon, lat); const p = PV.raster.toPixel(R, X, Y); c = p[0] * kx; r = p[1] * ky; } catch (e) { /* outside the projection's domain */ }
      fc[j * gx + i] = c; fr[j * gx + i] = r;
    }
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d'), im = ctx.createImageData(W, H), out = new Uint32Array(im.data.buffer);
    for (let y = 0; y < H; y++) {
      const v = (y + 0.5) / GRID, j = Math.floor(v), fv = v - j, a = j * gx, b = a + gx;
      for (let x = 0; x < W; x++) {
        const u = (x + 0.5) / GRID, i = Math.floor(u), fu = u - i;
        const c = (fc[a + i] * (1 - fu) + fc[a + i + 1] * fu) * (1 - fv) + (fc[b + i] * (1 - fu) + fc[b + i + 1] * fu) * fv;
        const r = (fr[a + i] * (1 - fu) + fr[a + i + 1] * fu) * (1 - fv) + (fr[b + i] * (1 - fu) + fr[b + i + 1] * fu) * fv;
        if (c >= 0 && r >= 0 && c < sw && r < sh) out[y * W + x] = srcPx[Math.floor(r) * sw + Math.floor(c)];   // false for NaN too
      }
    }
    ctx.putImageData(im, 0, 0);
    return {
      url: cv.toDataURL('image/png'), bounds: [[la0, lo0], [la1, lo1]], width: W, height: H, colour, useGlobal,
      how: src.how || ((src.factor === 1 ? 'the full image' : (src.own ? 'a small version 1/' : 'overview 1/') + Math.round(src.factor)) + ' (' + sw + ' × ' + sh + ' px)'), coarse: !!src.how
    };
  }

  /* One map. The element (inst.el) can be taken out of the page and put back: call attached() after every insert. */
  function create() {
    const L = window.L;
    const el = document.createElement('div'); el.className = 'pvmap';
    el.innerHTML = '<div class="pvmap-bar"><label>Background <select class="inp free" data-mv="base">' + BASEMAPS.map((b) => '<option value="' + b.k + '">' + b.name + '</option>').join('') + '</select></label>' +
      '<label class="tog"><input type="checkbox" class="free" data-mv="show" checked> My raster</label>' +
      '<label class="pvmap-op">Opacity <input type="range" class="free" data-mv="op" min="0" max="100" step="5" value="100" aria-label="Opacity of my raster"></label>' +
      '<span class="pvmap-fit"><button type="button" class="btn sm" data-mv="fitr">Zoom to raster</button><button type="button" class="btn sm" data-mv="fitp">Zoom to points</button></span></div>' +
      '<div class="pvmap-map" role="application" aria-label="Map of the raster extent and the points"></div>' +
      '<div class="pvmap-note muted" aria-live="polite"></div><div class="pvmap-key legend hidden"><span><i class="outl"></i><span class="pvmap-keyt"></span></span></div>';
    const q = (k) => el.querySelector('[data-mv="' + k + '"]');
    const map = L.map(el.querySelector('.pvmap-map'), { preferCanvas: true, maxZoom: 22, zoomSnap: 0.5, worldCopyJump: false, attributionControl: false });
    L.control.attribution({ prefix: '<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>' }).addTo(map);
    L.control.scale({ imperial: false }).addTo(map);
    map.createPane('pvraster').style.zIndex = 350;      // above the tiles, below outline and points
    map.setView([20, 0], 2);
    const st = { base: null, baseLayers: [], tilesOk: 0, tilesErr: 0, tilesBusy: 0, geoKey: '', prevKey: '', overlay: 'none', overlayHow: '', msg: '', cmd: '', rasterBounds: null, pointBounds: null, nPoints: 0, far: 0, dropped: 0, nativeZoom: null, pointsKey: null, pendingFit: null, token: 0 };
    let outline = null, overlay = null;
    const points = L.layerGroup().addTo(map);

    function note() {
      const parts = [];
      if (st.msg) parts.push(st.msg);
      if (st.far) parts.push(st.far + (st.far === 1 ? ' point is' : ' points are') + ' far from the raster: Zoom to points shows ' + (st.far === 1 ? 'it.' : 'them.'));
      if (st.dropped) parts.push(st.dropped + (st.dropped === 1 ? ' point has' : ' points have') + ' coordinates that are not a place on Earth in this coordinate system, so ' + (st.dropped === 1 ? 'it' : 'they') + ' cannot be drawn on the map. Check the coordinate system of the points.');
      if (st.base !== 'none') parts.push(st.tilesErr && !st.tilesOk ? 'The background map cannot be reached. Everything else works; choose None to hide it.' : 'Background tiles come from Esri or OpenStreetMap: they see the area you view, never your files.');
      const n = el.querySelector('.pvmap-note');
      n.textContent = parts.join(' ');
      /* the command that adds overviews inside the file, on its own line so it can be copied */
      if (st.cmd) n.insertAdjacentHTML('beforeend', st.ovr ? '<div class="pvmap-cmd">' + PV.overviews.linkHtml(st.ovr, false) + '</div>'      // the page can build them (js/overviews.js)
        : PV.help ? '<div class="pvmap-cmd">To add overviews inside the file (see "Prepare your files" on the start page):' + PV.help.cmd(st.cmd) + '</div>'   // with Copy and where to run it (#14)
        : '<div class="pvmap-cmd">To add overviews inside the file: <code>' + PV.esc(st.cmd) + '</code> <span>(see "Prepare your files" on the start page)</span></div>');
    }
    /* the one-line key of the dashed outline; null hides it */
    function showKey(text) {
      const k = el.querySelector('.pvmap-key');
      k.classList.toggle('hidden', !text);
      k.querySelector('.pvmap-keyt').textContent = text || '';
    }
    function setBasemap(k, remember) {
      const B = BASEMAPS.find((b) => b.k === k) || BASEMAPS[0];
      st.baseLayers.forEach((l) => map.removeLayer(l));
      st.base = B.k; st.nativeZoom = B.layers.length ? B.layers[0].maxNative : null; st.tilesOk = 0; st.tilesErr = 0; st.tilesBusy = 0;
      st.baseLayers = B.layers.map((d, i) => {
        const opt = { maxNativeZoom: d.maxNative, maxZoom: 22, attribution: i === 0 ? B.attr : '' };
        if (d.probe) opt.crossOrigin = 'anonymous';      // needed to look at the pixels of a tile
        const l = L.tileLayer(d.url, opt);
        if (d.probe) l.on('tileload', (e) => {
          const z = e.coords.z;
          if (z <= MIN_NATIVE || z > l.options.maxNativeZoom || !isPlaceholder(e.tile)) return;
          l.options.maxNativeZoom = z - 1; st.nativeZoom = z - 1;
          setTimeout(() => { if (map.hasLayer(l)) l.redraw(); }, 0);
        });
        st.tilesBusy++;
        l.on('tileload', () => { st.tilesOk++; });
        l.on('tileerror', () => { st.tilesErr++; note(); });
        l.on('loading', () => { l._pvBusy = true; });
        l.on('load', () => { l._pvBusy = false; note(); });
        l._pvBusy = true;
        return l.addTo(map);
      });
      q('base').value = B.k;
      if (remember) { try { localStorage.setItem(STORE, B.k); } catch (e) { /* storage blocked */ } }
      note();
    }
    function fit(b) {
      if (!b || !b.isValid()) return;
      const s = map.getSize();
      if (!el.isConnected || !s.x || !s.y) { st.pendingFit = b; return; }
      st.pendingFit = null;
      map.fitBounds(b, { padding: [18, 18], animate: false });
    }
    function dropOverlay() { if (overlay) { map.removeLayer(overlay); overlay = null; } st.overlay = 'none'; st.overlayHow = ''; syncControls(); }
    function syncControls() {
      const has = !!overlay;
      q('show').disabled = !has; q('op').disabled = !has || !q('show').checked;
      q('fitr').disabled = !st.rasterBounds; q('fitp').disabled = !st.pointBounds;
    }
    q('base').onchange = (e) => setBasemap(e.target.value, true);
    q('show').onchange = (e) => { if (overlay) { if (e.target.checked) overlay.addTo(map); else map.removeLayer(overlay); } syncControls(); };
    q('op').oninput = (e) => { if (overlay) overlay.setOpacity(+e.target.value / 100); };
    q('fitr').onclick = () => fit(st.rasterBounds);
    q('fitp').onclick = () => fit(st.pointBounds);

    /* R: PV.raster object, crs: its system, o: {roles, stretch (global stretch or null), ovr (the name the page gave
       js/overviews.js for this raster: the note then offers "Build overviews" in place of the command)} */
    function setRaster(R, crs, o) {
      st.ovr = o && o.ovr && PV.overviews && PV.overviews.can(R) ? o.ovr : '';
      const usable = R && crs && crs.def && !crs.missingDef && !R.rotated;
      const geoKey = usable ? R.fingerprint + '|' + R.name + '|' + crs.def : '';
      if (geoKey !== st.geoKey) {
        st.geoKey = geoKey; st.prevKey = ''; st.token++; st.rasterBounds = null; st.cmd = '';
        if (outline) { map.removeLayer(outline); outline = null; }
        showKey(null);
        dropOverlay();
        if (usable) {
          try {
            const ring = footprint(R, crs);
            outline = L.featureGroup([
              L.polygon(ring, { color: '#fff', weight: 3.5, fill: false, interactive: false }),
              L.polygon(ring, { color: '#192a3d', weight: 1.5, dashArray: '6 4', fill: false, interactive: false })
            ]).addTo(map);
            st.rasterBounds = outline.getBounds();
            showKey(KEY_RASTER);
            fit(st.rasterBounds);
          } catch (e) { st.geoKey = ''; st.msg = e.message; syncControls(); note(); return; }
        }
      }
      if (!st.geoKey) { st.msg = R ? 'Set the raster coordinate system in step 1 to see it on the map.' : ''; syncControls(); note(); return; }
      const sk = o.stretch ? o.stretch.band.map((b) => b.join(':')).join(',') : 'own';
      const soon = () => !!(R && PV.raster.levelsSoon && PV.raster.levelsSoon(R));      // small versions are being made (js/levels.js): the page calls again when they are there
      const prevKey = geoKey + '|' + o.roles.join(',') + '|' + sk + '|' + (R.own && !soon() ? R.own.state : '');
      if (prevKey === st.prevKey && st.prevR === R) { syncControls(); return; }   // the same file opened again is drawn again: it may have failed before
      st.prevKey = prevKey; st.prevR = R;
      const token = ++st.token;
      const coarse = !pickSource(R) && !!(PV.raster.canCoarse && PV.raster.canCoarse(R));
      const outlineOnly = (slow) => {
        dropOverlay();
        if (soon()) { st.msg = 'Only the outline of your raster is shown for now: its picture comes when the page has read the file.'; st.cmd = ''; note(); return; }
        st.msg = R.ovr.length
          ? 'Only the outline of your raster is shown: the smallest overview in the file is still too large for a preview.'
          : 'Only the outline of your raster is shown: a preview on the map needs overviews in the file' + (slow ? ', and reading a coarse preview without them took too long.' : '.');
        st.cmd = PV.raster.OVR_CMD ? PV.raster.ovrCmd('image', R.name) : '';
        note();
      };
      st.cmd = '';
      if (!pickSource(R) && !coarse) { outlineOnly(false); return; }
      st.overlay = 'building'; st.msg = coarse ? 'Preparing a coarse preview of your raster (the file has no overviews, so one pixel of each tile is read)…' : 'Preparing the preview of your raster…'; note();
      buildPreview(R, crs, o).then((p) => {
        if (token !== st.token) return;
        if (!p) { outlineOnly(true); return; }
        const op = +q('op').value / 100;
        if (overlay) map.removeLayer(overlay);
        overlay = L.imageOverlay(p.url, p.bounds, { opacity: op, pane: 'pvraster', className: 'pvmap-ovl', interactive: false });
        if (q('show').checked) overlay.addTo(map);
        st.overlay = 'ready'; st.overlayHow = p.how; st.cmd = p.coarse && !soon() && PV.raster.OVR_CMD ? PV.raster.ovrCmd('image', R.name) : '';
        st.msg = 'Your raster: ' + (p.colour ? 'true colour' : 'band 1 in grey') + ' from ' + p.how + ', ' + (p.useGlobal ? 'with the stretch of the whole image' : 'stretched 2 to 98 %') + ', reprojected in your browser.' + (p.coarse && soon() ? ' A sharper one is on its way.' : '');
        syncControls(); note();
      }).catch((e) => {
        if (token !== st.token) return;
        console.warn('map preview', e);
        dropOverlay(); st.overlay = 'error'; st.msg = 'The preview of your raster could not be made; the outline is still correct.'; note();
      });
    }
    /* list: [{id, lat, lon, ok}]; key: anything that changes when the list does */
    function setPoints(list, key) {
      if (key !== undefined && key === st.pointsKey) return;
      st.pointsKey = key; points.clearLayers();
      const good = (list || []).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 360);
      st.dropped = (list || []).length - good.length;
      const tips = good.length <= 5000, ll = [];
      for (const ok of [true, false]) for (const p of good) {      // points left out are drawn last, on top
        if (p.ok !== ok) continue;
        const m = L.circleMarker([p.lat, p.lon], ok ? { radius: 4, color: '#fff', weight: 1, fillColor: '#2872fa', fillOpacity: 1 } : { radius: 5, color: '#fff', weight: 1.5, fillColor: '#b3261e', fillOpacity: 1 });
        if (tips) m.bindTooltip(PV.esc(p.id) + (ok ? '' : ' (left out)'), { direction: 'top', offset: [0, -4] });
        m.addTo(points); ll.push([p.lat, p.lon]);
      }
      st.nPoints = good.length;
      st.pointBounds = ll.length ? L.latLngBounds(ll).pad(0.05) : null;
      /* show raster and points together when they are close; otherwise stay on the raster and say so */
      st.far = 0;
      if (st.rasterBounds && ll.length) {
        const near = st.rasterBounds.pad(0.75), all = L.latLngBounds(st.rasterBounds.getSouthWest(), st.rasterBounds.getNorthEast());
        for (const p of ll) { if (near.contains(p)) all.extend(p); else st.far++; }
        fit(all.pad(0.03));
      }
      syncControls(); note();
    }
    function attached() {
      map.invalidateSize(false);
      if (st.pendingFit) fit(st.pendingFit);
    }
    function status() {
      return { basemap: st.base, tilesOk: st.tilesOk, tilesErr: st.tilesErr, tilesBusy: st.baseLayers.some((l) => l._pvBusy), overlay: st.overlay, overlayHow: st.overlayHow,
        footprint: !!outline, points: st.nPoints, far: st.far, dropped: st.dropped, nativeZoom: st.nativeZoom, zoom: map.getZoom(), note: el.querySelector('.pvmap-note').textContent };
    }
    /* offline at start: no tile requests this time; the saved choice is kept */
    setBasemap(navigator.onLine === false ? 'none' : savedBasemap(), false);
    syncControls();
    return { el, map, setBasemap: (k) => setBasemap(k, true), setRaster, setPoints, fitRaster: () => fit(st.rasterBounds), fitPoints: () => fit(st.pointBounds), attached, status, showKey };
  }

  /* true when the map can show more than the outline: an overview small enough, or a coarse preview from the tiles */
  const canPreview = (R) => !!pickSource(R) || !!(PV.raster.canCoarse && PV.raster.canCoarse(R));

  PV.mapview = { MAX_PX_FILE, BASEMAPS, off: false, ok: () => !!window.L && !PV.mapview.off, create, footprint, pickSource, canPreview, buildPreview, isPlaceholder, KEY_RASTER };
})();
