// Point Verification: end-to-end test of the basemap map in setup step 4. AGPL-3.0-or-later
// Usage: node e2e_map.js [name raster points [confirm]]   (defaults: the Sentinel-2 demo and the GeoJSON demo points)
// Checks: Leaflet map with footprint, warped raster preview (or the no-overview note), points, every basemap,
// the SVG fallback, that only tile servers are contacted, and that the page throws no errors.
// With the default demo data it also checks: deep zoom on the imagery (no "Map data not yet available" tiles),
// starting offline, tile servers that cannot be reached, a missing Leaflet script, and points that cannot be drawn.
// The basemap checks need an internet connection.
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const DEMO = path.resolve(__dirname, '..', 'demo').replace(/\\/g, '/');
const [name = 's2map', raster = DEMO + '/sentinel2_l2a_lesvos_demo.tif', points = DEMO + '/points_demo_wgs84.geojson', confirm] = process.argv.slice(2);
const OUT = path.join(__dirname, '_shots');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ALLOWED = ['server.arcgisonline.com', 'tile.openstreetmap.org'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), lap = (m) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's  ' + m);
const EXTRA = process.argv.length <= 2;   // the extra scenarios run with the demo data only
const fails = [];
const check = (ok, what) => { console.log((ok ? '  ok    ' : '  FAIL  ') + what); if (!ok) fails.push(what); };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 } });
  const page = await browser.newPage();
  const errs = [], hosts = {}, netFail = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); });
  page.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol)) hosts[u.hostname] = (hosts[u.hostname] || 0) + 1; });
  page.on('requestfailed', (r) => netFail.push(r.url().slice(0, 90)));
  await page.goto('file:///' + path.resolve(__dirname, '..', 'index.html').replace(/\\/g, '/'));
  const S = (expr) => page.evaluate(expr);
  const waitFor = (expr, ms = 120000) => page.waitForFunction(expr, { timeout: ms, polling: 100 });
  const step = async (i) => { await page.click('[data-step="' + i + '"]'); await sleep(150); };
  const tilesSettled = () => waitFor('(() => { const s = PV.state.map.status(); return !s.tilesBusy; })()', 40000).catch(() => lap('tiles did not settle in 40 s'));

  check(await S('!!window.L && !!PV.mapview && PV.mapview.ok()'), 'Leaflet ' + await S('window.L && L.version') + ' and PV.mapview loaded');
  check(await S('!!document.querySelector("#pathCompare[href=\\"compare.html\\"]") && !!document.querySelector("#about")'), 'start page: compare card and About section');
  check(await S('["aboutSrc","aboutBug","aboutIdea"].every((i) => /^https:\\/\\/github\\.com\\//.test(PV.$(i).href))'), 'About links point to the repository');
  await page.screenshot({ path: path.join(OUT, name + '_0start.png'), fullPage: true });
  check(Object.keys(hosts).length === 0, 'start page makes no network request');

  await page.click('#pathCoord');
  await (await page.$('#rfile')).uploadFile(raster);
  await waitFor('PV.state.R || PV.state.rasterErr');
  lap('raster: ' + await S('PV.state.rasterErr || (PV.state.R.W+"x"+PV.state.R.H+" bands="+PV.state.R.nb+" ovr="+PV.state.R.ovr.length+" size="+(PV.state.R.size/1e6).toFixed(0)+" MB crs="+(PV.state.rasterCrs&&PV.state.rasterCrs.code))'));
  await step(2);
  await (await page.$('#pfile')).uploadFile(points);
  await waitFor('PV.state.built || PV.state.pointsErr');
  if (confirm) await page.click('#pconf');
  check(Object.keys(hosts).length === 0, 'no network request before the map is shown');

  const t4 = Date.now();
  await step(3);
  await waitFor('PV.state.map && PV.state.map.status().footprint');
  const tFoot = Date.now() - t4;
  await waitFor('PV.state.check.state === "done" || PV.state.check.state === "error"');
  await waitFor('PV.state.map.status().overlay !== "building" && PV.state.map.status().points > 0');
  const tAll = Date.now() - t4;
  const hasSrc = await S('!!PV.mapview.pickSource(PV.state.R)');
  let st = await S('PV.state.map.status()');
  lap('step 4: footprint after ' + tFoot + ' ms, check + overlay + points after ' + tAll + ' ms');
  lap('map: ' + JSON.stringify(st));
  check(st.footprint, 'raster footprint drawn');
  check(tAll < 10000, 'step 4 ready in under 10 s (' + (tAll / 1000).toFixed(1) + ' s)');
  if (hasSrc) {
    check(st.overlay === 'ready', 'raster preview warped and shown (' + st.overlayHow + ')');
    const g = await S(`(async () => { const im = document.querySelector('img.pvmap-ovl'); await im.decode(); const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const x = c.getContext('2d'); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let op = 0, cornerA = d[3] + d[(c.width - 1) * 4 + 3]; for (let i = 3; i < d.length; i += 4) if (d[i]) op++; return { w: c.width, h: c.height, opaque: op / (d.length / 4), cornerA }; })()`);
    lap('overlay image ' + JSON.stringify(g));
    check(g.opaque > 0.5 && g.opaque <= 1, 'preview has data (' + (100 * g.opaque).toFixed(1) + ' % opaque pixels)');
  } else {
    check(st.overlay === 'none' && /needs overviews/.test(st.note), 'no overviews: outline only, with the note');
    check(await S('document.querySelector(\'[data-mv="show"]\').disabled'), 'raster toggle disabled without a preview');
    check(!(await S('!!PV.state.thumb')), 'no thumbnail was read from the file');
  }
  check(st.points === await S('PV.state.built.pts.length'), 'all ' + st.points + ' points on the map');
  check(await S('PV.state.check.inside.length + PV.state.check.out.length + PV.state.check.nodata.length === PV.state.built.pts.length && !!document.querySelector(".counts .count")'), 'counts panel still there');
  /* every point marker must sit where the check says: inside points within the footprint bounds */
  check(await S(`(() => { const m = PV.state.map.map, K = PV.state.check, R = PV.state.R; const tr = PV.crs.transformer(PV.state.rasterCrs, PV.crs.fromEpsg(4326)); let worst = 0; for (const q of K.placed) { const a = tr(q.X, q.Y), b = K.ll.find((p) => p.id === q.id); if (!Number.isFinite(b.lat)) continue; worst = Math.max(worst, m.distance([a[1], a[0]], [b.lat, b.lon])); } return worst < 1; })()`), 'marker positions agree with the positions on the raster (under 1 m)');

  await tilesSettled();
  for (const k of await S('PV.mapview.BASEMAPS.map((b) => b.k)')) {
    await page.select('[data-mv="base"]', k);
    await sleep(200); await tilesSettled(); await sleep(400);
    st = await S('PV.state.map.status()');
    const attr = await S('document.querySelector(".leaflet-control-attribution").innerText');
    lap('basemap ' + k + ': tiles ok=' + st.tilesOk + ' err=' + st.tilesErr + ' | ' + attr.replace(/\s+/g, ' '));
    check(st.basemap === k && (k === 'none' ? st.tilesOk + st.tilesErr === 0 : st.tilesOk > 0), 'basemap ' + k + (k === 'none' ? ' requests no tiles' : ' loaded tiles'));
    if (k === 'imagery') check(/Tiles © Esri: Esri, Maxar, Earthstar Geographics, and the GIS User Community/.test(attr), 'Esri World Imagery attribution');
    if (k === 'osm') check(/© OpenStreetMap contributors/.test(attr) && await S('!!document.querySelector(\'.leaflet-control-attribution a[href="https://www.openstreetmap.org/copyright"]\')'), 'OpenStreetMap attribution with link');
    if (k === 'light' || k === 'dark') check(/Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community/.test(attr), 'Esri canvas attribution');
    if (k === 'imagery' || k === 'light' || k === 'dark') check(/Powered by Esri/.test(attr) && await S('!!document.querySelector(\'.leaflet-control-attribution a[href="https://www.esri.com"]\')'), 'Esri basemap ' + k + ' says "Powered by Esri"');
    if (k === 'osm' || k === 'none') check(!/Powered by Esri/.test(attr), 'no "Powered by Esri" on ' + k);
    if (k === 'none') check(await S('localStorage.getItem("pv1:basemap") === "none"'), 'choice remembered in localStorage');
    await page.screenshot({ path: path.join(OUT, name + '_map_' + k + '.png') });
  }
  await page.select('[data-mv="base"]', 'imagery'); await tilesSettled();

  if (EXTRA) {   /* deep zoom over Mytilene town: Esri has no imagery at zoom 19 there and sends grey placeholder tiles */
    const view = await S('(() => { const m = PV.state.map.map; return { c: m.getCenter(), z: m.getZoom() }; })()');
    await page.click('[data-mv="show"]');
    for (const z of [19, 21]) {
      await S('PV.state.map.map.setView([39.105, 26.555], ' + z + ', { animate: false })');
      await sleep(300); await tilesSettled(); await sleep(600); await tilesSettled(); await sleep(300);
      const g = await S('(() => { const t = Array.from(document.querySelectorAll(".pvmap .leaflet-tile-pane img.leaflet-tile-loaded")); return { n: t.length, grey: t.filter((i) => PV.mapview.isPlaceholder(i)).length, native: PV.state.map.status().nativeZoom }; })()');
      lap('deep zoom ' + z + ': ' + JSON.stringify(g));
      check(g.n > 0 && g.grey === 0, 'zoom ' + z + ': imagery shows no placeholder tiles (tiles taken from zoom ' + g.native + ')');
      await page.screenshot({ path: path.join(OUT, name + '_map_deepzoom' + z + '.png') });
    }
    await page.click('[data-mv="show"]');
    await S('PV.state.map.map.setView(' + JSON.stringify([view.c.lat, view.c.lng]) + ', ' + view.z + ', { animate: false })'); await tilesSettled();
  }

  if (hasSrc) {
    await page.click('[data-mv="show"]');
    check(!(await S('!!document.querySelector("img.pvmap-ovl")')), 'raster toggle hides the preview');
    await page.click('[data-mv="show"]');
    await S('(() => { const r = document.querySelector(\'[data-mv="op"]\'); r.value = 40; r.dispatchEvent(new Event("input")); })()');
    check(await S('Math.abs(+getComputedStyle(document.querySelector("img.pvmap-ovl")).opacity - 0.4) < 0.01'), 'opacity slider sets 40 %');
    await sleep(300); await page.screenshot({ path: path.join(OUT, name + '_map_opacity40.png') });
    await S('(() => { const r = document.querySelector(\'[data-mv="op"]\'); r.value = 100; r.dispatchEvent(new Event("input")); })()');
  }

  /* swap the coordinates: the check runs again, the same map object is reused and the points move */
  const before = await S('JSON.stringify(PV.state.check.ll.slice(0, 2))');
  await page.click('#swap');
  await waitFor('PV.state.check.state === "done" && !!PV.state.check.ll && !!document.querySelector("#map .pvmap")');
  check(before !== await S('JSON.stringify(PV.state.check.ll.slice(0, 2))') && await S('PV.state.check.inside.length') === 0, 'swap: points move off the raster, map updated');
  check(await S('!!document.querySelector("#map .leaflet-container") && PV.state.map.status().footprint'), 'map survives the re-render');
  await page.click('[data-mv="fitp"]'); await sleep(300); await tilesSettled();
  await page.screenshot({ path: path.join(OUT, name + '_map_swapped.png') });
  await page.click('#swap');
  await waitFor('PV.state.check.state === "done" && PV.state.check.inside.length > 0 && !!PV.state.check.ll');
  await page.click('[data-mv="fitr"]'); await sleep(200);

  /* fallback: without Leaflet the SVG overview is used */
  await S('PV.mapview.off = true'); await step(2); await step(3);
  await waitFor('!!document.querySelector("#map > svg")');
  check(await S('!document.querySelector("#map .pvmap") && document.querySelectorAll("#map > svg circle").length === PV.state.built.pts.length'), 'fallback: SVG overview with all points when Leaflet is not available');
  await sleep(600); await page.screenshot({ path: path.join(OUT, name + '_map_fallback_svg.png') });
  await S('PV.mapview.off = false'); await step(2); await step(3);
  check(await S('!!document.querySelector("#map .pvmap") && !document.querySelector("#map > svg")'), 'Leaflet map comes back');

  if (hasSrc) {   /* once the stretch of the whole image exists, the preview uses it */
    await S('PV._test.computeStretch()'); await waitFor('PV.state.stretchState === "done"');
    await step(2); await step(3);
    await waitFor('/stretch of the whole image/.test(PV.state.map.status().note)', 20000).catch(() => {});
    check(await S('PV.state.map.status().overlay === "ready" && /stretch of the whole image/.test(PV.state.map.status().note)'), 'preview redrawn with the global stretch');
    await sleep(300); await page.screenshot({ path: path.join(OUT, name + '_map_globalstretch.png') });
  }

  if (EXTRA) {
    /* a second page with its own network conditions, taken to step 4 the same way */
    const scenario = async (label, prepare) => {
      const p = await browser.newPage(), e = [], h = {};
      p.on('pageerror', (x) => e.push('pageerror: ' + x.message));
      p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) e.push('console: ' + m.text()); });
      p.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol)) h[u.hostname] = (h[u.hostname] || 0) + 1; });
      await prepare(p);
      await p.goto('file:///' + path.resolve(__dirname, '..', 'index.html').replace(/\\/g, '/'));
      await p.click('#pathCoord');
      await (await p.$('#rfile')).uploadFile(raster);
      await p.waitForFunction('PV.state.R || PV.state.rasterErr', { timeout: 60000 });
      await p.click('[data-step="2"]'); await sleep(150);
      await (await p.$('#pfile')).uploadFile(points);
      await p.waitForFunction('PV.state.built || PV.state.pointsErr', { timeout: 60000 });
      await p.click('[data-step="3"]');
      await p.waitForFunction('PV.state.check.state === "done" || PV.state.check.state === "error"', { timeout: 60000 });
      return { p, e, h, done: async () => { check(e.length === 0, label + ': no page errors' + (e.length ? ':\n     ' + e.join('\n     ') : '')); await p.close(); } };
    };
    const abortWhen = (test) => async (p) => { await p.setRequestInterception(true); p.on('request', (r) => (test(r.url()) ? r.abort() : r.continue())); };

    let sc = await scenario('offline', (p) => p.setOfflineMode(true));
    await sc.p.waitForFunction('PV.state.map && PV.state.map.status().overlay === "ready" && PV.state.map.status().points > 0', { timeout: 30000 });
    let s2 = await sc.p.evaluate('PV.state.map.status()');
    lap('offline: ' + JSON.stringify(s2) + ' hosts ' + JSON.stringify(sc.h));
    check(s2.basemap === 'none' && Object.keys(sc.h).length === 0, 'offline start: background None, no network request');
    check(s2.footprint && s2.overlay === 'ready' && s2.points === 61, 'offline start: footprint, raster preview and points still shown');
    check(await sc.p.evaluate('localStorage.getItem("pv1:basemap") === "imagery"'), 'offline start: the saved background choice is kept');
    /* points that are not a place on Earth (projected metres read as degrees) are counted and reported */
    const dr = await sc.p.evaluate('(() => { const m = PV.mapview.create(); m.setPoints([{ id: "a", lat: 4331556.4, lon: 457731.1, ok: false }, { id: "b", lat: 39.1, lon: 26.5, ok: false }, { id: "c", lat: NaN, lon: 1, ok: false }], "t"); const s = m.status(); m.map.remove(); return s; })()');
    check(dr.points === 1 && dr.dropped === 2 && /2 points have coordinates that are not a place on Earth/.test(dr.note), 'points that cannot be drawn are counted in a note');
    await sc.p.screenshot({ path: path.join(OUT, name + '_map_offline.png') });
    await sc.done();

    sc = await scenario('tile servers blocked', abortWhen((u) => ALLOWED.some((a) => u.includes('//' + a + '/'))));
    await sc.p.waitForFunction('/cannot be reached/.test(PV.state.map.status().note) && PV.state.map.status().overlay === "ready"', { timeout: 30000 }).catch(() => {});
    s2 = await sc.p.evaluate('PV.state.map.status()');
    lap('blocked: ' + JSON.stringify(s2));
    check(/The background map cannot be reached/.test(s2.note) && s2.tilesOk === 0, 'tile servers unreachable: the note says so');
    check(s2.footprint && s2.overlay === 'ready' && s2.points === 61, 'tile servers unreachable: footprint, preview and points still shown');
    check(Object.keys(sc.h).every((x) => ALLOWED.includes(x)), 'tile servers unreachable: no other host tried');
    await sc.done();

    sc = await scenario('Leaflet script missing', abortWhen((u) => /vendor\/leaflet[^/]*\.js/.test(u)));
    await sc.p.waitForFunction('!!document.querySelector("#map > svg")', { timeout: 30000 }).catch(() => {});
    check(await sc.p.evaluate('!window.L && !document.querySelector("#map .pvmap") && document.querySelectorAll("#map > svg circle").length === 61 && document.querySelectorAll(".counts .count").length >= 3'), 'Leaflet script missing: SVG overview with all points and the counts');
    check(Object.keys(sc.h).length === 0, 'Leaflet script missing: no network request');
    await sc.done();
  }

  const others = Object.keys(hosts).filter((h) => !ALLOWED.includes(h));
  lap('network hosts: ' + JSON.stringify(hosts) + (netFail.length ? ' failed requests: ' + netFail.length + ' e.g. ' + netFail[0] : ''));
  check(others.length === 0, 'only tile servers were contacted' + (others.length ? ' (also: ' + others.join(', ') + ')' : ''));
  check(errs.length === 0, 'no page errors' + (errs.length ? ':\n     ' + errs.join('\n     ') : ''));
  await browser.close();
  console.log(fails.length ? 'FAILED: ' + fails.length + ' check(s)' : 'ALL CHECKS PASSED');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
