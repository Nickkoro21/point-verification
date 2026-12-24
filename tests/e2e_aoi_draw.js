// Point Verification: an area of interest drawn on the map in step 2 of sample.html. AGPL-3.0-or-later
// Usage: node tests/e2e_aoi_draw.js        (needs puppeteer-core, Edge or Chrome, and the Python of tests/sampling_check.py)
// No network: every request that is not a local file is refused, and the map has no background.
// Part 1 runs js/aoidraw.js alone in Node (canonical geometry, validity). Part 2 draws four polygons with the mouse in a
// headless browser on the WorldCover demo (corners by click, closing by double-click and by a click on the first corner,
// Backspace, Esc, a line that would cross the outline), moves a corner, adds one on an edge, removes one, names the
// polygons, deletes one, and saves the GeoJSON and the GeoPackage. Part 3 draws a stratified sample inside the polygons,
// reads the record (the polygons inline, with their checksum) and the sampling plan, and runs tests/sampling_check.py
// without and with the saved files. Part 4 opens each file again (names, notes, the same checksum; the same points from
// the GeoPackage), a copy changed in another program, and a plain area file. Part 5 makes the same sample again from the
// sampling record alone. Part 6 has the limits (1 m², the 180° meridian, a copy of the world, 20 polygons), "Use the area
// of interest" of the ready-map panel, Skip, and a polygon map in UTM. Part 7 has what the review of 0.4.3 found: one
// primary button, the panel in view, the focus and the keys, a double-click that moves a little, the question before a
// file replaces polygons not saved, leaving the page, copies saved again by GDAL, and a sample inside overlapping polygons
// and polygons outside the map, checked by tests/sampling_check.py (the union of the polygons, pixel centres on an edge).
// Part 8 is tests/aoi_draw_gdal_check.py, which opens both files with GDAL/OGR.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DIR = ROOT + '/tests/_shots/aoi_draw', DEMO = ROOT + '/demo';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const TIF = DEMO + '/worldcover_2021_v200_lesvos_demo.tif', GPKG = DEMO + '/worldcover_demo.gpkg', PLAIN = DEMO + '/aoi_demo.geojson';
const STEM = 'worldcover_2021_v200_lesvos_demo', SEED = 20261217;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
fs.mkdirSync(DIR, { recursive: true });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/* the canonical geometry "pv-aoi-1", written here from its definition (README), not taken from the page */
function canonText(polys) {
  const fix = (v) => { const s = (+v).toFixed(7); return /^-0\.0+$/.test(s) ? s.slice(1) : s; };
  const ring = (pts) => {
    let r = pts.map((c) => [+(+c[0]).toFixed(7), +(+c[1]).toFixed(7)]);
    if (r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r = r.slice(0, -1);
    let a = 0; r.forEach((c, i) => { const d = r[(i + 1) % r.length]; a += c[0] * d[1] - d[0] * c[1]; });
    if (a < 0) r.reverse();
    let k = 0; r.forEach((c, i) => { if (c[0] < r[k][0] || (c[0] === r[k][0] && c[1] < r[k][1])) k = i; });
    r = r.slice(k).concat(r.slice(0, k)); r.push(r[0]);
    return r.map((c) => fix(c[0]) + ' ' + fix(c[1])).join(',');
  };
  return ['pv-aoi-1'].concat(polys.map(ring).sort()).join('\n');
}
const canonSha = (polys) => sha(Buffer.from(canonText(polys), 'utf8'));

(async () => {
  for (const f of fs.readdirSync(DIR)) if (/\.(geojson|gpkg|csv|json|html|png)$/.test(f)) fs.unlinkSync(DIR + '/' + f);

  /* ======================= 1. the functions alone, in Node ======================= */
  console.log('1. js/aoidraw.js in Node');
  globalThis.PV = { APP: 'Point Verification', VERSION: 'test' };
  require(ROOT + '/js/aoidraw.js');
  const AD = globalThis.PV.aoidraw;
  {
    const sq = [[26.5, 39.1], [26.52, 39.1], [26.52, 39.12], [26.5, 39.12]], tri = [[26.6, 39.0], [26.63, 39.01], [26.61, 39.03]];
    const base = await AD.checksum([{ ring: sq }, { ring: tri }]);
    const turned = await AD.checksum([{ ring: tri.slice(1).concat([tri[0]]) }, { ring: sq.slice().reverse() }]);
    const moved = await AD.checksum([{ ring: sq }, { ring: [[26.6, 39.0], [26.63, 39.01], [26.61, 39.0300001]] }]);
    check(base === canonSha([sq, tri]) && turned === base && moved !== base && /^pv-aoi-1\n26\.5000000 39\.1000000,26\.5200000 39\.1000000,/.test(AD.canonical([{ ring: sq }, { ring: tri }])),
      'canonical geometry pv-aoi-1: the checksum equals the one computed here from the definition, stays the same for another order of polygons, start corner and direction, and changes when a corner moves by 0.0000001°');
    check(AD.crosses([[0, 0], [1, 1], [1, 0], [0, 1]], true) && !AD.crosses(sq, true) && AD.ringProblem([[0, 0], [1, 1], [1, 0], [0, 1]]) === 'cross' && AD.ringProblem([[0, 0], [1, 1]]) === 'few' &&
      AD.ringProblem([[26.5, 39.1], [26.500001, 39.1], [26.500001, 39.100001]]) === 'small' && AD.ringProblem([[179, 10], [181, 10], [181, 11]]) === 'meridian' && AD.ringProblem(sq) === null &&
      AD.ringProblem([[-170, -80], [170, -80], [170, 80], [-170, 80]]) === 'wide' && AD.ringProblem([[-90, 60], [90, 60], [90, 61], [-90, 61]]) === 'wide' && AD.ringProblem([[0, 60], [89, 60], [89, 61], [0, 61]]) === null,
      'validity: a bow-tie crosses itself, two corners are too few, a triangle of 1 cm is too small, a ring past 180° is refused, a polygon wider than 90° of longitude is refused, a square is fine');
    const copy = AD.normalise([[386.5, 39.1], [386.5, 39.12], [386.52, 39.12], [386.52, 39.1]]);
    check(JSON.stringify(copy) === JSON.stringify([[26.52, 39.1], [26.52, 39.12], [26.5, 39.12], [26.5, 39.1]]) || (copy.every((c) => c[0] > 26 && c[0] < 27) && AD.canonical([{ ring: copy }]) === AD.canonical([{ ring: sq }])),
      'a ring drawn clockwise on a copy of the world (longitude 386.5) becomes the same polygon at 26.5, counterclockwise');
    check(JSON.stringify(AD.overlaps([{ ring: sq }, { ring: tri }, { ring: [[26.51, 39.11], [26.53, 39.11], [26.53, 39.13]] }])) === '[[0,2]]', 'overlap: only the two polygons that share ground are named');
    const a = AD.ringArea([[10, -0.5], [11, -0.5], [11, 0.5], [10, 0.5]]);
    check(Math.abs(a - 12309234582.503) < 0.05, 'geodesic area of 1° x 1° on the equator: ' + a.toFixed(3) + ' m² (GeographicLib 12,309,234,582.503 m²)');
  }

  /* ======================= the browser ======================= */
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: [], defaultViewport: { width: 1440, height: 1000 }, protocolTimeout: 600000, timeout: 180000 });
  const errs = [], asked = [];
  const arm = async (p) => { const cdp = await p.createCDPSession(); await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DIR.replace(/\//g, '\\') }); };
  async function openPage() {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) errs.push('console: ' + m.text()); });
    await p.setRequestInterception(true);
    p.on('request', (r) => { const u = r.url(); if (/^(file|data|blob|about):/.test(u)) r.continue(); else { asked.push(u); r.abort('blockedbyclient'); } });
    await arm(p);
    await p.goto('file:///' + ROOT + '/sample.html', { timeout: 120000 });
    await p.evaluate(() => { localStorage.setItem('pv1:basemap', 'none'); });
    await p.reload({ timeout: 120000 });
    return p;
  }
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 180000, polling: 100 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(250); };
  const setVal = async (p, sel, v) => { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v)); await sleep(150); };
  const visPri = (p) => E(p, '[...document.querySelectorAll(".btn.pri")].filter((e) => e.offsetParent && !e.disabled).map((e) => e.textContent.trim())');
  const shot = (p, name) => p.screenshot({ path: DIR + '/' + name + '.png', fullPage: false });
  const T = (p) => E(p, '(() => { const t = PV._smp.drawTool(); return t ? { drawing: t.T.drawing, ring: t.T.ring.length, sel: t.T.sel, corner: t.T.corner, msg: t.T.msg, n: t.T.polys.length } : null; })()');
  const txt = (p, id) => E(p, (i) => { const e = document.getElementById(i); return e && !e.classList.contains('hidden') ? e.textContent : ''; }, id);
  const settle = async (p) => { await sleep(120); await W(p, 'PV.smpState.areaState === "done" || PV.smpState.areaState === "idle"'); await sleep(150); };
  const polysOf = (p) => E(p, 'PV.smpState.drawn.polys.map((q) => ({ name: q.name, note: q.note, ring: q.ring, area: q.area }))');
  const aoiChecks = (p) => E(p, 'PV._smp.checks().filter((c) => c.g === "Area of interest").map((c) => c.st + " " + c.t + (c.d ? " (" + c.d + ")" : ""))');
  /* where a place of the map is in the window now (the page may have scrolled, and the step is drawn again after a change) */
  /* Leaflet counts container points from inside the border of the map (getMousePosition subtracts clientLeft and clientTop),
     so the border is added here; without it every click landed a pixel off, which the tolerance of 1.5 px could not always absorb */
  async function at(p, lon, lat) {
    await E(p, 'document.querySelector("#maphost .pvmap-map").scrollIntoView({ block: "center" })');
    const b = await (await p.$('#maphost .pvmap-map')).boundingBox();
    const q = await E(p, (lo, la) => { const m = PV._smp.drawTool().map, c = m.latLngToContainerPoint([la, lo]), k = m.getContainer(); return [c.x + k.clientLeft, c.y + k.clientTop]; }, lon, lat);
    return [b.x + q[0], b.y + q[1]];
  }
  const click = async (p, lon, lat, n) => { const [x, y] = await at(p, lon, lat); await p.mouse.click(x, y, n === 2 ? { count: 2 } : {}); await sleep(120); };
  const drag = async (p, from, to) => {
    const [x0, y0] = await at(p, from[0], from[1]); await p.mouse.move(x0, y0); await p.mouse.down(); await sleep(60);
    const [x1, y1] = await at(p, to[0], to[1]); await p.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 6 }); await p.mouse.move(x1, y1, { steps: 6 }); await sleep(60); await p.mouse.up(); await sleep(150);
  };
  /* draw one polygon with the mouse: Draw, a click on every corner, then close as asked */
  async function drawPoly(p, corners, close) {
    await p.click('#adDraw'); await sleep(120);
    for (let k = 0; k < corners.length; k++) await click(p, corners[k][0], corners[k][1], close === 'dbl' && k === corners.length - 1 ? 2 : 1);
    if (close === 'first') await click(p, corners[0][0], corners[0][1]);
    await settle(p);
  }
  async function download(p, button, name) {
    const file = DIR + '/' + name;
    if (fs.existsSync(file)) fs.unlinkSync(file);
    await p.click(button);
    for (let i = 0; i < 300 && !fs.existsSync(file); i++) await sleep(100);
    await sleep(300);
    return fs.existsSync(file) ? file : null;
  }
  const near = (a, b, tol) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;
  const haText = (m2) => { const v = m2 / 1e4; return v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : v >= 1 ? 1 : 3 }) + ' ha'; };   // areas as the page writes them
  function python(tag, script, args) {
    let out = '', ok = true;
    try { out = execFileSync(PY, ['-I', '-W', 'ignore', ROOT + '/tests/' + script].concat(args), { encoding: 'utf8', timeout: 900000 }); } catch (e) { ok = false; out = (e.stdout || '') + (e.stderr || ''); }
    const lines = out.split(/\r?\n/).filter(Boolean);
    lines.filter((l) => /FAIL|drawn on the map|area file|inline|geodesic|inside the area|class areas|GeoPackage|GeoJSON|warning|arcpy|Traceback|Error/.test(l)).forEach((l) => console.log('     py' + l));
    check(ok && /ALL CHECKS PASSED/.test(out), tag + ': ' + script + ', ' + (lines[lines.length - 1] || 'no output'));
  }

  /* ======================= 2. drawing with the mouse ======================= */
  console.log('2. drawing on the WorldCover demo (EPSG:4326)');
  let p = await openPage();
  await (await p.$('#mfile')).uploadFile(TIF); await W(p, 'PV.smpState.areaState === "done"');
  await step(p, 1);
  check(await E(p, '(() => { const b = document.getElementById("adOpen"); return !!b && b.tagName === "BUTTON" && b.className === "lnk" && b.textContent === "draw them on the map" && b.getAttribute("aria-expanded") === "false" && !document.getElementById("adPanel") && b.previousElementSibling.textContent === "or" && b.parentNode.previousElementSibling.id === "adrop"; })()'),
    'step 2 shows one closed text link "or draw them on the map" under "Choose the polygons"');
  check(JSON.stringify(await visPri(p)) === '["Choose the polygons"]', 'step 2 without an area of interest: Choose the polygons is the one primary button, Continue is plain: ' + JSON.stringify(await visPri(p)));
  check(await E(p, '/or polygons you draw on the map here/.test(document.querySelector(".gbox").innerText) && /can be saved as GeoJSON and as GeoPackage/.test(document.querySelector(".gbox").innerText)'), '"What goes here" names the polygons drawn on the map and the two files');
  const full = await E(p, 'PV.smpState.classes.reduce((a, c) => a + c.area, 0)');
  await p.click('#adOpen'); await W(p, '!!document.getElementById("adPanel") && !!PV._smp.drawTool()'); await sleep(300);
  check(JSON.stringify(await visPri(p)) === '["Continue"]' && await E(p, '!document.querySelector("#adPanel .btn.pri")'), 'with the panel open Continue is the one primary button (Choose the polygons is plain, no primary button in the panel): ' + JSON.stringify(await visPri(p)));
  check(await E(p, 'document.getElementById("adDraw").textContent === "Draw a polygon" && document.getElementById("adHint").textContent === "Press Draw a polygon, then click on the map. Zoom to your place first." && !!document.querySelector("#maphost .leaflet-top.leaflet-right .ad-tip #adHint") && !document.getElementById("adList") && !document.getElementById("adSave")'),
    'the panel: Draw a polygon, one line on the map that says what to do, no list and no save buttons before a polygon exists');
  check(await E(p, '!!document.querySelector("#adPanel [data-mv=base]") && !document.querySelector("#adPanel [data-mv=show]").disabled && PV._smp.mapStatus().overlay'), 'the map of the step is inside the panel, with its background list and the classified map on it');
  const view = await E(p, '(() => { const m = document.querySelector("#maphost .pvmap-map").getBoundingClientRect(), l = document.querySelector("#adPanel > .legend, #adPanel .pvmap-key:not(.hidden)"), d = document.getElementById("adDraw").getBoundingClientRect(), c = document.getElementById("adClose").getBoundingClientRect(); return { top: m.top, bottom: m.bottom, h: innerHeight, gap: l ? l.getBoundingClientRect().top - m.bottom : 0, row: Math.abs(d.top - c.top) < 2 }; })()');
  check(view.top >= 0 && view.bottom <= view.h && view.gap < 30 && view.row, 'opening the panel brings its map into view (top ' + Math.round(view.top) + ' px, bottom ' + Math.round(view.bottom) + ' of ' + view.h + '), with no gap under it (' + Math.round(view.gap) + ' px), and Draw a polygon sits beside Close');
  /* the places: fractions of the map extent */
  const bb = await E(p, 'PV.smpState.map.R.bbox');
  const P = (u, v) => [+(bb[0] + u * (bb[2] - bb[0])).toFixed(7), +(bb[1] + v * (bb[3] - bb[1])).toFixed(7)];
  const C1 = [P(0.10, 0.52), P(0.34, 0.54), P(0.36, 0.84), P(0.13, 0.86)], C2 = [P(0.40, 0.20), P(0.56, 0.17), P(0.62, 0.36), P(0.52, 0.47), P(0.41, 0.40)], C3 = [P(0.12, 0.12), P(0.32, 0.10), P(0.22, 0.38)], C4 = [P(0.25, 0.70), P(0.48, 0.70), P(0.48, 0.80), P(0.25, 0.80)];
  const tolDeg = await E(p, '(() => { const m = PV._smp.drawTool().map, a = m.containerPointToLatLng([100, 100]), b = m.containerPointToLatLng([101, 101]); return 1.6 * Math.max(Math.abs(a.lng - b.lng), Math.abs(a.lat - b.lat)); })()');   // about a pixel and a half

  /* polygon 1: Backspace, a line that would cross, closing with a double-click */
  const mapY = () => E(p, '(() => { const r = document.querySelector("#maphost .pvmap-map").getBoundingClientRect(); return Math.round(10 * (r.top + window.scrollY)) / 10; })()');   // where the map sits on the page
  await p.click('#adDraw'); await sleep(120);
  let t = await T(p);
  const ys = [await mapY()];
  check(await E(p, 'document.activeElement === PV._smp.drawTool().map.getContainer()'), 'Draw a polygon moves the focus to the map, so Enter or Space on the button cannot stop the drawing');
  check(t.drawing && await txt(p, 'adHint') === 'Click on the map to place the first corner. Esc stops.' && await E(p, 'document.getElementById("adDraw").textContent') === 'Stop drawing' && await E(p, 'document.querySelector("#maphost .leaflet-container").classList.contains("ad-drawing")'), 'Draw a polygon: the button reads Stop drawing and the hint asks for the first corner');
  await click(p, C1[0][0], C1[0][1]);
  check((await T(p)).ring === 1 && await txt(p, 'adHint') === 'Click to add corners. Backspace removes the last one, Esc cancels.', 'one corner: "' + (await txt(p, 'adHint')) + '"');
  ys.push(await mapY());
  await click(p, C1[1][0], C1[1][1]); await click(p, C1[2][0], C1[2][1]);
  check((await T(p)).ring === 3 && await txt(p, 'adHint') === 'Double-click, or click the first corner, to close the polygon. Backspace removes the last corner, Esc cancels.', 'three corners: "' + (await txt(p, 'adHint')) + '"');
  const wrong = P(0.60, 0.60);
  await click(p, wrong[0], wrong[1]);
  await p.keyboard.press('Backspace'); await sleep(120);
  check((await T(p)).ring === 3, 'Backspace removes the last corner (4 corners, then 3)');
  const crossing = P(0.22, 0.45);                              // from corner 3 to here the line would cut the first edge
  await click(p, crossing[0], crossing[1]);
  check((await T(p)).ring === 3 && await txt(p, 'adMsg') === 'This line would cross the outline. Click somewhere else.', 'a corner whose line would cross the outline is refused: "' + (await txt(p, 'adMsg')) + '"');
  ys.push(await mapY());
  await shot(p, '1_sketch');
  const free = P(0.05, 0.70);
  await click(p, free[0], free[1]); ys.push(await mapY()); await p.keyboard.press('Backspace'); await sleep(120); ys.push(await mapY());
  check((await T(p)).ring === 3 && !(await txt(p, 'adMsg')) && ys.every((y) => y === ys[0]), 'the map does not move on the page while a polygon is drawn (hint and message change on the map itself): top at ' + ys.join(', ') + ' px');
  await click(p, C1[3][0], C1[3][1], 2); await settle(p);
  let polys = await polysOf(p);
  t = await T(p);
  check(polys.length === 1 && polys[0].ring.length === 4 && C1.every((c, k) => polys[0].ring.some((r) => near(r, c, tolDeg))) && !t.drawing && t.sel === 0 && !(await txt(p, 'adMsg')),
    'a double-click places the last corner and closes the polygon: ' + (polys[0] ? polys[0].ring.length : 0) + ' corners where the mouse clicked (within a pixel and a half), selected');
  check(await mapY() === ys[0], 'the map stays in place when the button turns into Draw another polygon (the button keeps one width)');
  check(polys[0].ring.every((c) => c.every((v) => Math.abs(v * 1e7 - Math.round(v * 1e7)) < 1e-4)) && polys[0].ring.reduce((s, c, i, r) => s + c[0] * r[(i + 1) % 4][1] - r[(i + 1) % 4][0] * c[1], 0) > 0, 'corners are kept with 7 decimals, counterclockwise');
  let st = await E(p, '({ aoi: PV.smpState.aoi && { drawn: PV.smpState.aoi.drawn, name: PV.smpState.aoi.name, crs: PV.smpState.aoi.crs.code, n: PV.smpState.aoi.nPolys }, inside: !!(PV.smpState.areas && PV.smpState.areas.aoi), tot: PV.smpState.classes.reduce((a, c) => a + c.area, 0), btn: document.getElementById("adDraw").textContent, handles: document.querySelectorAll("#maphost .ad-h").length, mids: document.querySelectorAll("#maphost .ad-m").length, map: PV._smp.mapStatus() })');
  check(st.aoi && st.aoi.drawn && st.aoi.name === 'drawn on the map' && st.aoi.crs === '4326' && st.inside && st.tot < 0.2 * full && st.tot > 0, 'the polygon is the area of interest at once (EPSG:4326): the class areas are measured inside it, ' + (st.tot / 1e4).toFixed(1) + ' of ' + (full / 1e4).toFixed(1) + ' ha');
  check(Math.abs(st.tot - polys[0].area) < 0.03 * polys[0].area, 'map area inside (' + (st.tot / 1e4).toFixed(2) + ' ha, pixel centres) is close to the geodesic area of the polygon (' + (polys[0].area / 1e4).toFixed(2) + ' ha)');
  check(st.btn === 'Draw another polygon' && st.handles === 4 && st.mids === 4 && st.map.overlay && !st.map.aoi, 'the selected polygon shows 4 corners and 4 midpoints; the whole classified map stays in view while drawing');
  check(JSON.stringify(await aoiChecks(p)) === JSON.stringify(['pass 1 polygon drawn on the map (' + haText(polys[0].area) + ' in total. The sampling record keeps the polygons.)', 'pass EPSG:4326 WGS 84 (geographic) (drawn on the map)']), 'checks: ' + JSON.stringify(await aoiChecks(p)));

  /* Esc cancels the polygon in progress */
  await p.click('#adDraw'); await sleep(120); await click(p, C2[0][0], C2[0][1]); await click(p, C2[1][0], C2[1][1]);
  await p.keyboard.press('Escape'); await sleep(150);
  t = await T(p);
  check(!t.drawing && t.ring === 0 && t.n === 1 && await E(p, 'document.getElementById("adDraw").textContent') === 'Draw another polygon', 'Esc cancels the polygon in progress and keeps the first one');
  /* polygon 2: closed by a click on its first corner; a closing line that would cross is refused first */
  await p.click('#adDraw'); await sleep(120);
  for (const c of [C2[0], C2[1], C2[3], C2[2]]) await click(p, c[0], c[1]);                 // corners in an order whose closing line crosses
  await click(p, C2[0][0], C2[0][1]); await sleep(150);
  check((await T(p)).drawing && await txt(p, 'adMsg') === 'Closing here would cross the outline. Add a corner, or remove the last one with Backspace.', 'closing a ring that would cross itself is refused: "' + (await txt(p, 'adMsg')) + '"');
  await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace'); await sleep(120);
  for (const c of [C2[2], C2[3], C2[4]]) await click(p, c[0], c[1]);
  await click(p, C2[0][0], C2[0][1]); await settle(p);
  polys = await polysOf(p);
  check(polys.length === 2 && polys[1].ring.length === 5 && C2.every((c) => polys[1].ring.some((r) => near(r, c, tolDeg))), 'a click on the first corner closes polygon 2 (5 corners)');
  /* polygon 3, a triangle, and polygon 4 over polygon 1 */
  await drawPoly(p, C3, 'dbl'); await drawPoly(p, C4, 'first');
  polys = await polysOf(p);
  check(polys.length === 4 && polys[2].ring.length === 3 && polys[3].ring.length === 4, 'four polygons drawn with the mouse (4, 5, 3 and 4 corners)');
  check(await txt(p, 'adOver') === 'Polygons 1 and 4 overlap. The total counts the shared part twice; the sample does not.' && (await aoiChecks(p)).some((c) => /^warn Polygons overlap/.test(c)), 'two polygons that overlap: "' + (await txt(p, 'adOver')) + '", and a warning in the checks');
  await shot(p, '2_four');

  /* delete polygon 4: asks first */
  await p.click('#adDel3'); await sleep(150);
  check(await E(p, 'document.getElementById("adDelYes").textContent === "Delete polygon 4" && !!document.getElementById("adKeep") && PV.smpState.drawn.polys.length === 4'), 'Delete asks first: "Delete polygon 4" and "Keep"');
  await p.click('#adKeep'); await sleep(150);
  check(await E(p, 'PV.smpState.drawn.polys.length === 4 && !document.getElementById("adDelYes")'), 'Keep keeps it');
  await p.click('#adDel3'); await sleep(150); await p.click('#adDelYes'); await settle(p);
  check(await E(p, 'PV.smpState.drawn.polys.length === 3 && PV.smpState.aoi.nPolys === 3 && !document.getElementById("adOver")') && !(await aoiChecks(p)).some((c) => /overlap/.test(c)), 'polygon 4 deleted: 3 polygons, no overlap note');

  /* select polygon 2 by a click inside it, move a corner, try a move that would cross, add a corner, remove a corner */
  const before = await polysOf(p), sumBefore = await E(p, 'PV.smpState.drawn.sum');
  const inside2 = [(C2[0][0] + C2[2][0] + C2[3][0]) / 3, (C2[0][1] + C2[2][1] + C2[3][1]) / 3];
  await click(p, inside2[0], inside2[1]); await sleep(150);
  t = await T(p);
  check(t.sel === 1 && await E(p, 'document.querySelectorAll("#maphost .ad-h").length === 5 && document.querySelector("#adList tr.sel").dataset.ad === "1"') && /^Drag a corner to move it\./.test(await txt(p, 'adHint')), 'a click inside polygon 2 selects it: 5 corners to drag, its row marked, "' + (await txt(p, 'adHint')) + '"');
  const k2 = before[1].ring.findIndex((r) => near(r, C2[1], tolDeg)), target = P(0.60, 0.12);
  await drag(p, before[1].ring[k2], target); await settle(p);
  polys = await polysOf(p);
  check(near(polys[1].ring[k2], target, tolDeg) && polys[1].ring.length === 5 && polys[1].area > before[1].area && await E(p, 'PV.smpState.drawn.sum') !== sumBefore && await E(p, 'PV.smpState.aoi.geomSha === PV.smpState.drawn.sum'),
    'a corner dragged with the mouse moves there: area ' + (before[1].area / 1e4).toFixed(2) + ' → ' + (polys[1].area / 1e4).toFixed(2) + ' ha, new checksum, class areas measured again');
  const kept = polys[1].ring[k2].slice();
  await drag(p, polys[1].ring[k2], P(0.46, 0.50)); await sleep(250);                         // across the opposite edge
  polys = await polysOf(p);
  check(near(polys[1].ring[k2], kept, 1e-9) && await txt(p, 'adMsg') === 'That would make the outline cross itself, so the corner went back.', 'a move that would make the outline cross itself is undone: "' + (await txt(p, 'adMsg')) + '"');
  const e0 = polys[1].ring[0], e1 = polys[1].ring[1], mid = [(e0[0] + e1[0]) / 2, (e0[1] + e1[1]) / 2];
  await click(p, mid[0], mid[1]); await settle(p);
  polys = await polysOf(p);
  check(polys[1].ring.length === 6 && near(polys[1].ring[1], mid, 1e-7) && (await T(p)).corner === 1 && !(await txt(p, 'adMsg')), 'a click on the small square of an edge adds a corner there (6 corners), and selects it');
  check(/^Corner 2 is selected\. Press Delete to remove it/.test(await txt(p, 'adHint')), 'the hint: "' + (await txt(p, 'adHint')) + '"');
  await p.keyboard.press('Delete'); await settle(p);
  polys = await polysOf(p);
  check(polys[1].ring.length === 5 && near(polys[1].ring[0], e0, 1e-9) && near(polys[1].ring[1], e1, 1e-9), 'Delete removes the selected corner (5 corners again)');
  await click(p, polys[2].ring[0][0] + 0.3 * (polys[2].ring[1][0] - polys[2].ring[0][0]) + 0.3 * (polys[2].ring[2][0] - polys[2].ring[0][0]), polys[2].ring[0][1] + 0.3 * (polys[2].ring[1][1] - polys[2].ring[0][1]) + 0.3 * (polys[2].ring[2][1] - polys[2].ring[0][1])); await sleep(150);
  await click(p, polys[2].ring[0][0], polys[2].ring[0][1]); await sleep(120);                // a corner of the triangle
  await p.keyboard.press('Delete'); await sleep(200);
  check((await T(p)).sel === 2 && (await polysOf(p))[2].ring.length === 3 && await txt(p, 'adMsg') === 'A polygon needs at least 3 corners. Delete the polygon instead.', 'a triangle keeps its 3 corners: "' + (await txt(p, 'adMsg')) + '"');
  /* a corner dragged right across its polygon leaves a sound outline that runs the other way: it is kept, counterclockwise */
  const tri = (await polysOf(p))[2].ring, apex = tri.reduce((a, c) => (c[1] > a[1] ? c : a)), below = P(0.22, 0.03);
  await drag(p, apex, below); await settle(p);
  const tri2 = (await polysOf(p))[2].ring;
  check(tri2.length === 3 && tri2.some((c) => near(c, below, tolDeg)) && tri2.reduce((s, c, i, r) => s + c[0] * r[(i + 1) % 3][1] - r[(i + 1) % 3][0] * c[1], 0) > 0 && !(await txt(p, 'adMsg')) && (await T(p)).sel === 2,
    'a corner dragged right across its triangle is kept where it was dropped; the outline is counterclockwise again');
  await p.keyboard.press('Escape'); await sleep(120);
  check((await T(p)).sel === -1 && await txt(p, 'adHint') === 'Click a polygon to change it.' && await E(p, 'document.querySelectorAll("#maphost .ad-h").length === 0'), 'Esc lets go of the polygon: "' + (await txt(p, 'adHint')) + '"');

  /* names and notes, typed; the list and the total */
  const NAMES = [['North "block"', 'olive groves & pine, <steep>'], ['Coast', ''], ['', 'no name, only a note; with, a comma']];
  for (let i = 0; i < 3; i++) { if (NAMES[i][0]) { await p.click('#adName' + i); await p.keyboard.type(NAMES[i][0]); } if (NAMES[i][1]) { await p.click('#adNote' + i); await p.keyboard.type(NAMES[i][1]); } }
  await p.keyboard.press('Tab'); await sleep(250);
  polys = await polysOf(p);
  check(polys.every((q, i) => q.name === NAMES[i][0] && q.note === NAMES[i][1]) && await E(p, 'PV.smpState.aoi.feats.map((f) => f.attrs.name).join("|")') === NAMES.map((n) => n[0]).join('|'), 'a name and a note typed for each polygon are kept');
  const list = await E(p, '({ rows: [...document.querySelectorAll("#adList tr[data-ad]")].map((tr) => tr.children[3].textContent), total: document.getElementById("adTotal").textContent, inside: document.getElementById("adInside").textContent })');
  const totalM2 = polys.reduce((a, q) => a + q.area, 0);
  check(list.rows.every((r, i) => r === haText(polys[i].area)) && list.total === haText(totalM2) && /^Map pixels inside: [\d,.]+ ha in \d+ classes\.$/.test(list.inside), 'the list shows the area of each polygon (' + list.rows.join(', ') + '), the total (' + list.total + ') and "' + list.inside + '"');
  check(JSON.stringify(await visPri(p)) === '["Continue"]', 'still one primary button: ' + JSON.stringify(await visPri(p)));
  await E(p, 'document.getElementById("adPanel").scrollIntoView({ block: "start" })'); await sleep(200); await shot(p, '3_panel');

  /* the two files: one button, "Save the polygons", writes both */
  check(await E(p, 'document.querySelectorAll(".adsave button").length === 1 && document.getElementById("adSave").textContent === "Save the polygons" && !document.getElementById("adSave").classList.contains("pri")'), 'one save button, "Save the polygons", not a primary button');
  const gpName = DIR + '/' + STEM + '_aoi.gpkg';
  if (fs.existsSync(gpName)) fs.unlinkSync(gpName);
  const gjFile = await download(p, '#adSave', STEM + '_aoi.geojson');
  for (let i = 0; i < 300 && !fs.existsSync(gpName); i++) await sleep(100);
  await sleep(300);
  const gpFile = fs.existsSync(gpName) ? gpName : null;
  const toast1 = await E(p, 'document.getElementById("toast").textContent');
  check(!!gjFile && !!gpFile && toast1 === 'Saved: ' + STEM + '_aoi.geojson and ' + STEM + '_aoi.gpkg. Either opens here again with Choose the polygons.', 'Save the polygons writes ' + STEM + '_aoi.geojson and .gpkg with one click; toast "' + toast1 + '"');
  const sum = await E(p, 'PV.smpState.drawn.sum'), ver = await E(p, 'PV.VERSION');
  const gjText = fs.readFileSync(gjFile, 'utf8'), gj = JSON.parse(gjText), md = gj.metadata || {};
  check(gj.type === 'FeatureCollection' && !('crs' in gj) && gj.features.length === 3 && gj.features.every((f, i) => f.type === 'Feature' && f.geometry.type === 'Polygon' && f.geometry.coordinates.length === 1 &&
    JSON.stringify(Object.keys(f.properties)) === '["id","name","note","area_ha"]' && f.properties.id === i + 1 && f.properties.name === NAMES[i][0] && f.properties.note === NAMES[i][1] && f.properties.area_ha === +(polys[i].area / 1e4).toFixed(4) &&
    JSON.stringify(f.geometry.coordinates[0]) === JSON.stringify(polys[i].ring.concat([polys[i].ring[0]]))),
    'GeoJSON: a FeatureCollection without a crs member, one Feature per polygon with id, name, note, area_ha, closed rings equal to the polygons of the page');
  check(!/\d\.\d{8,}/.test(gjText.replace(/"metadata":\{[^\n]*\n/, '')) && (gjText.match(/\[-?\d+\.\d{7},-?\d+\.\d{7}\]/g) || []).length === polys.reduce((a, q) => a + q.ring.length + 1, 0), 'GeoJSON: every coordinate is written with exactly 7 decimals, longitude first');
  check(md.purpose === 'area of interest' && md.app === 'Point Verification' && md.app_version === ver && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(md.created_utc) && md.crs === 'EPSG:4326' && md.polygons === 3 && md.total_area_ha === +(totalM2 / 1e4).toFixed(4) && md.geometry_canonical === 'pv-aoi-1' && md.geometry_sha256 === sum,
    'GeoJSON metadata: purpose, app ' + md.app_version + ', created_utc, crs, ' + md.polygons + ' polygons, total ' + md.total_area_ha + ' ha, checksum of the geometry');
  check(sum === canonSha(polys.map((q) => q.ring)) && sum === canonSha(gj.features.map((f) => f.geometry.coordinates[0])), 'the checksum equals the SHA-256 of the canonical geometry computed here from the file: ' + sum);
  const gp = fs.readFileSync(gpFile);
  check(gp.slice(0, 16).toString('latin1') === 'SQLite format 3\u0000' && gp.readUInt32BE(68) === 0x47504b47 && gp.readUInt32BE(60) === 10200 && gp.length % 512 === 0, 'GeoPackage: an SQLite file with application id "GPKG" and version 10200 (' + gp.length + ' bytes)');
  fs.writeFileSync(DIR + '/manifest.json', JSON.stringify({ geojson: gjFile, gpkg: gpFile, app_version: ver, checksum: sum, total_m2: totalM2, polygons: polys.map((q, i) => ({ id: i + 1, name: q.name, note: q.note, ring: q.ring, area_m2: q.area })) }, null, 1));

  /* ======================= 3. a sample inside the drawn polygons ======================= */
  console.log('3. a sample inside the drawn polygons');
  async function drawAndSave(pg, tag) {
    await step(pg, 3); await setVal(pg, '#tse', '0.03');
    await step(pg, 5); await setVal(pg, '#seed', SEED);
    const blocked = await E(pg, 'PV._smp.blocking().map((c) => c.t).join(" | ")');
    check(!blocked, tag + ': nothing blocks the draw' + (blocked ? ' (' + blocked + ')' : ''));
    await pg.click('#draw');
    await W(pg, 'PV.smpState.draw.state === "done" || PV.smpState.draw.state === "error"', 300000);
    if (await pg.$('#sfew')) await pg.click('#sfew');
    await W(pg, 'PV._smp.exportReady()');
    const o = await E(pg, '({ csv: PV.smpState.out.csvName, gj: PV.smpState.out.gjName, json: PV.smpState.out.jsonName, int: PV.smpState.out.intName, n: PV.smpState.draw.nMain, ns: PV.smpState.draw.nSpare })');
    const f = { csv: await download(pg, '#dcsv', o.csv), gj: await download(pg, '#dgj', o.gj), json: await download(pg, '#djson', o.json), int: await download(pg, '#dint', o.int) };
    check(f.csv && f.gj && f.json && f.int, tag + ': ' + o.n + ' points and ' + o.ns + ' spare points drawn; downloaded the four files');
    const keep = {};
    for (const k of Object.keys(f)) { keep[k] = DIR + '/' + tag + '_' + path.basename(f[k]); fs.writeFileSync(keep[k], fs.readFileSync(f[k])); fs.unlinkSync(f[k]); }
    return keep;
  }
  const f1 = await drawAndSave(p, 'drawn');
  const rec = JSON.parse(fs.readFileSync(f1.json, 'utf8')), ra = rec.aoi || {}, rd = ra.drawn || {};
  check(ra.name === 'drawn on the map' && ra.sha256 === null && ra.crs.epsg === 4326 && ra.crs.source === 'drawn on the map' && rd.geometry_sha256 === sum && rd.geometry_canonical === 'pv-aoi-1' && rd.polygons === 3 && rd.total_area_ha === md.total_area_ha,
    'record: aoi "drawn on the map", no file SHA-256, EPSG:4326, and aoi.drawn with the checksum, 3 polygons, ' + rd.total_area_ha + ' ha');
  check(rd.geojson && JSON.stringify(rd.geojson.features) === JSON.stringify(gj.features) && rd.geojson.metadata.geometry_sha256 === sum && rd.geojson.metadata.created_utc === rec.created_utc && !('crs' in rd.geojson),
    'record: the polygons are held inline as the same GeoJSON features as the saved file (names, notes, areas)');
  const anote = rec.notes.find((n) => /area of interest/.test(n)) || '';
  check(/^Points were drawn only inside the area of interest: 3 polygons drawn on the map, [\d,.]+ ha \(geodesic, WGS 84\)\.$/.test(anote) && rec.notes.filter((n) => /area of interest/.test(n)).length === 1,
    'record note: "' + anote + '"');
  const csv1 = fs.readFileSync(f1.csv, 'utf8'), pts = csv1.trim().split('\n').slice(1).map((l) => l.split(',')), pip = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
  const per = polys.map((q) => pts.filter((c) => pip(q.ring, +c[1], +c[2])).length);
  check(pts.length > 30 && per.reduce((a, b) => a + b, 0) === pts.length && per.every((n) => n > 0), 'every one of the ' + pts.length + ' points lies inside one of the three polygons (' + per.join(', ') + ')');
  const plan = await E(p, '(() => { const d = document.querySelector("#pframe").contentDocument, sh = d.querySelector(".sheet"), mm = sh.offsetWidth / 210, k = Array.from(sh.children); return { aoi: [...d.querySelectorAll("table.kv tr")].map((tr) => tr.textContent).find((x) => /^Area of interest/.test(x)), files: [...d.querySelectorAll("table.files tr")].map((tr) => [...tr.children].map((td) => td.textContent)), used: (k[k.length - 1].getBoundingClientRect().bottom - sh.getBoundingClientRect().top) / mm + 14 }; })()');
  const frow = plan.files.find((r) => r[0] === 'drawn on the map') || [];
  check(/^Area of interestdrawn on the map, 3 polygons, [\d,.]+ ha$/.test(plan.aoi) && frow[1] === 'the area of interest (checksum of its geometry)' && frow[2] === sum && plan.used <= 287,
    'sampling plan: "' + plan.aoi.replace('Area of interest', 'Area of interest: ') + '", the checksum of the geometry in the files table, one A4 page (' + plan.used.toFixed(1) + ' mm of 297 used)');
  await step(p, 5); await sleep(600); await shot(p, '4_sample');
  check(await E(p, 'PV._smp.mapStatus().aoi && PV._smp.mapStatus().points === PV.smpState.draw.pts.length'), 'step 6 shows the outline of the drawn area and the points');
  python('drawn (polygons from the record)', 'sampling_check.py', ['--map', TIF, '--csv', f1.csv, '--geojson', f1.gj, '--record', f1.json, '--interpreters', f1.int, '--json', DIR + '/drawn_check.json']);
  python('drawn, with the saved GeoPackage', 'sampling_check.py', ['--map', TIF, '--csv', f1.csv, '--geojson', f1.gj, '--record', f1.json, '--interpreters', f1.int, '--aoi', gpFile]);
  python('drawn, with the saved GeoJSON', 'sampling_check.py', ['--map', TIF, '--csv', f1.csv, '--geojson', f1.gj, '--record', f1.json, '--interpreters', f1.int, '--aoi', gjFile]);
  /* a name changed after the points were drawn: the record is written again, the points stay */
  await step(p, 1); await sleep(200);
  await p.click('#adName1', { count: 3 }); await p.keyboard.type('Coast, east'); await p.keyboard.press('Tab'); await sleep(300);
  check(await E(p, 'PV.smpState.draw.state === "done" && PV.smpState.out.rec.aoi.drawn.geojson.features[1].properties.name === "Coast, east" && PV.smpState.drawn.polys[1].name === "Coast, east"'), 'a name changed after the draw keeps the points and writes the new name into the record');
  await p.click('#adName1', { count: 3 }); await p.keyboard.type('Coast'); await p.keyboard.press('Tab'); await sleep(300);
  /* Close keeps the area; the row then names it; Remove takes it away, the link brings the polygons back */
  await p.click('#adClose'); await sleep(300);
  st = await E(p, '({ panel: !!document.getElementById("adPanel"), fn: (document.querySelector("#adrop .fn") || {}).textContent, kind: [...document.querySelectorAll("table.kv td")].map((td) => td.textContent).join("|"), chg: !!document.querySelector("[data-chg=a1]"), aoi: !!PV.smpState.aoi, map: PV._smp.mapStatus().aoi, focus: document.activeElement.id })');
  check(!st.panel && st.fn === '3 polygons drawn on the map' && /Kind\|Drawn on the map, 3 polygons, [\d,.]+ ha\|Coordinate system\|.*EPSG:4326.*drawn on the map/.test(st.kind) && !st.chg && st.aoi && st.focus === 'adOpen', 'Close hides the tools and keeps the area: the row reads "' + st.fn + '", its system cannot be changed, the focus is back on the link');
  await W(p, 'PV._smp.mapStatus().aoi'); await sleep(200);
  check(JSON.stringify(await visPri(p)) === '["Continue"]', 'with a drawn area and the panel closed, Continue is the one primary button');
  await p.click('#arem'); await settle(p);
  check(await E(p, '!PV.smpState.aoi && PV.smpState.drawn.polys.length === 3 && !document.getElementById("adPanel") && PV.smpState.areaState === "done" && Math.abs(PV.smpState.classes.reduce((a, c) => a + c.area, 0) - ' + full + ') < 1'), 'Remove takes the area of interest away (the whole map again) and keeps the polygons in the page');
  await p.click('#adOpen'); await settle(p);
  check(await E(p, '!!PV.smpState.aoi && PV.smpState.aoi.drawn && PV.smpState.aoi.nPolys === 3 && PV.smpState.drawn.sum === "' + sum + '" && document.querySelectorAll("#adList tr[data-ad]").length === 3'), 'the link brings the three polygons back as the area of interest, with the same checksum');
  await p.close();

  /* ======================= 4. opening the files again ======================= */
  console.log('4. the saved files opened again');
  p = await openPage();
  await (await p.$('#mfile')).uploadFile(TIF); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 1);
  for (const [file, kind] of [[gjFile, 'GeoJSON'], [gpFile, 'GeoPackage']]) {
    await (await p.$('#afile')).uploadFile(file); await W(p, '!PV.smpState.aoiBusy && !!PV.smpState.aoi'); await settle(p);
    const r = await E(p, '({ polys: PV.smpState.drawn.polys.map((q) => ({ name: q.name, note: q.note, ring: q.ring, area: q.area })), sum: PV.smpState.drawn.sum, src: PV.smpState.drawn.src, aoi: { drawn: PV.smpState.aoi.drawn, name: PV.smpState.aoi.name, sha: PV.smpState.aoi.sha256, n: PV.smpState.aoi.nPolys }, panel: !!document.getElementById("adPanel"), rows: [...document.querySelectorAll("#adList tr[data-ad]")].map((tr) => [tr.querySelector("[data-adname]").value, tr.querySelector("[data-adnote]").value]), fn: document.querySelector("#adrop .fn").textContent })');
    const base = path.basename(file);
    check(r.aoi.drawn && r.panel && r.aoi.name === base && r.fn === base && r.aoi.sha === sha(fs.readFileSync(file)) && r.polys.length === 3 && JSON.stringify(r.rows) === JSON.stringify(NAMES) && JSON.stringify(r.polys.map((q) => q.ring)) === JSON.stringify(polys.map((q) => q.ring)) && r.polys.every((q, i) => q.area === polys[i].area),
      kind + ' opened with Choose the polygons: the same 3 polygons, corner for corner, with their names and notes, ready to change');
    check(r.sum === sum && r.src.match && await txt(p, 'adSrc') === 'Opened from ' + base + ', saved with Point Verification ' + ver + ' on ' + (await E(p, 'PV.smpState.drawn.src.saved')) + '. The checksum of the geometry matches.' && /^\d{4}-\d\d-\d\d$/.test(await E(p, 'PV.smpState.drawn.src.saved')), kind + ': the same checksum, "' + (await txt(p, 'adSrc')) + '"');
    check((await aoiChecks(p))[0].indexOf('pass 3 polygons drawn on the map (Opened from ' + base + '. ') === 0, kind + ' checks: ' + (await aoiChecks(p))[0]);
  }
  await shot(p, '5_reopened');
  /* the GeoPackage as the area of a sample: the record names the file, and the points are those of the first sample */
  const f2 = await drawAndSave(p, 'gpkg');
  const rec2 = JSON.parse(fs.readFileSync(f2.json, 'utf8'));
  check(rec2.aoi.name === path.basename(gpFile) && rec2.aoi.sha256 === sha(gp) && rec2.aoi.drawn.geometry_sha256 === sum && rec2.aoi.crs.source === 'from the GeoPackage' && rec2.notes.some((n) => n.indexOf('Points were drawn only inside the area of interest (' + path.basename(gpFile) + '): 3 polygons drawn on the map, ') === 0), 'sample with the GeoPackage opened again: the record names the file and its SHA-256, and holds the polygons with the same checksum');
  check(fs.readFileSync(f2.csv, 'utf8') === csv1 && fs.readFileSync(f2.int).equals(fs.readFileSync(f1.int)), 'the same seed gives the same points as with the polygons drawn by hand (points CSV and interpreters file identical)');
  python('GeoPackage opened again', 'sampling_check.py', ['--map', TIF, '--csv', f2.csv, '--geojson', f2.gj, '--record', f2.json, '--interpreters', f2.int, '--aoi', gpFile]);
  /* a change after opening: the polygons are no longer those of the file */
  await step(p, 1); await sleep(200);
  await p.click('#adNote1'); await p.keyboard.type('rocky'); await p.keyboard.press('Tab'); await sleep(300);
  check(await E(p, '!PV.smpState.drawn.src && PV.smpState.aoi.name === "drawn on the map" && document.querySelector("#adrop .fn").textContent === "3 polygons drawn on the map" && !document.getElementById("adSrc") && document.activeElement.id !== ""'), 'a note changed after opening: the area is "drawn on the map" again, no longer the file');
  /* a copy changed in another program: one corner moved, the metadata left as it was */
  const changed = JSON.parse(gjText); changed.features[0].geometry.coordinates[0][1][0] = +(changed.features[0].geometry.coordinates[0][1][0] + 0.0005).toFixed(7);
  fs.writeFileSync(DIR + '/changed_aoi.geojson', JSON.stringify(changed));
  /* the note typed above is not saved: the page asks before the file replaces the polygons */
  await (await p.$('#afile')).uploadFile(DIR + '/changed_aoi.geojson'); await W(p, '!PV.smpState.aoiBusy && !!document.getElementById("adAsk")'); await sleep(150);
  check(await txt(p, 'adAsk') === '3 polygons drawn here are not saved. Replace them with the 3 polygons of changed_aoi.geojson?ReplaceKeep the drawn ones' && await E(p, 'PV.smpState.drawn.polys[1].note === "rocky" && PV.smpState.aoi.name === "drawn on the map"'),
    'a file opened over polygons not saved asks first: "' + (await txt(p, 'adAsk')) + '"');
  await p.click('#adKeepD'); await sleep(200);
  check(await E(p, '!document.getElementById("adAsk") && PV.smpState.drawn.polys[1].note === "rocky" && !PV.smpState.drawn.src'), 'Keep the drawn ones leaves them as they were');
  await (await p.$('#afile')).uploadFile(DIR + '/changed_aoi.geojson'); await W(p, '!PV.smpState.aoiBusy && !!document.getElementById("adRepl")'); await sleep(150);
  await p.click('#adRepl'); await W(p, '!!PV.smpState.drawn.src'); await settle(p);
  check(await E(p, 'PV.smpState.aoi.drawn && PV.smpState.drawn.src.match === false && PV.smpState.drawn.sum !== "' + sum + '"') && await txt(p, 'adSrc') === 'The polygons of changed_aoi.geojson were changed after they were saved: the checksum in the file is not theirs now. They are used as they are.' && (await aoiChecks(p)).some((c) => /^warn Changed after it was saved/.test(c)),
    'a file changed in another program opens with a note and a warning: "' + (await txt(p, 'adSrc')) + '"');
  /* a plain area file stays a file; the polygons drawn before are still in the page */
  await (await p.$('#afile')).uploadFile(PLAIN); await W(p, '!PV.smpState.aoiBusy && !!PV.smpState.aoi && !PV.smpState.aoi.drawn'); await settle(p);
  st = await E(p, '({ panel: !!document.getElementById("adPanel"), fn: document.querySelector("#adrop .fn").textContent, kind: document.querySelector("table.kv td+td").textContent, chg: !!document.querySelector("[data-chg=a1]"), kept: PV.smpState.drawn.polys.length, pri: [...document.querySelectorAll(".btn.pri")].filter((e) => e.offsetParent).map((e) => e.textContent.trim()) })');
  check(!st.panel && st.fn === 'aoi_demo.geojson' && /^GeoJSON, \d+ polygons?$/.test(st.kind) && st.chg && st.kept === 3, 'a plain area file (aoi_demo.geojson) opens as before: a file, panel closed, its coordinate system can be changed');
  await p.click('#adOpen'); await settle(p);
  check(await E(p, 'PV.smpState.aoi.drawn && PV.smpState.aoi.nPolys === 3 && !!document.getElementById("adPanel") && document.querySelector("#adrop .fn").textContent === "3 polygons drawn on the map"') && await E(p, 'document.getElementById("toast").textContent') === 'The polygons drawn on the map are the area of interest again.',
    'the link then puts the polygons drawn before in the place of the file, and says so: "' + (await E(p, 'document.getElementById("toast").textContent')) + '"');
  /* a sampling record without drawn polygons */
  fs.writeFileSync(DIR + '/norec_sampling.json', JSON.stringify(Object.assign({}, rec, { aoi: { name: 'study.gpkg', sha256: 'ab', crs: { epsg: 4326 } } })));
  await (await p.$('#afile')).uploadFile(DIR + '/norec_sampling.json'); await W(p, '!PV.smpState.aoiBusy'); await sleep(200);
  check(await E(p, 'document.querySelector("#stepBody .err").textContent') === 'This sampling record holds no polygons drawn on the map. Open the area file it names: study.gpkg.', 'a sampling record of an area file given as the area: "' + (await E(p, 'document.querySelector("#stepBody .err").textContent')) + '"');
  await p.close();

  /* ======================= 5. the same sample from the sampling record alone ======================= */
  console.log('5. the sample made again from the sampling record alone');
  p = await openPage();
  await (await p.$('#mfile')).uploadFile(TIF); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 1);
  await (await p.$('#afile')).uploadFile(f1.json); await W(p, '!PV.smpState.aoiBusy && !!PV.smpState.aoi'); await settle(p);
  st = await E(p, '({ drawn: PV.smpState.aoi.drawn, name: PV.smpState.aoi.name, n: PV.smpState.drawn.polys.length, sum: PV.smpState.drawn.sum, src: PV.smpState.drawn.src, names: PV.smpState.drawn.polys.map((q) => q.name).join("|") })');
  check(st.drawn && st.name === 'drawn on the map' && st.n === 3 && st.sum === sum && st.src.kind === 'record' && st.src.match && st.names === NAMES.map((n) => n[0]).join('|') && /^Opened from .*_sampling\.json.*The checksum of the geometry matches\.$/.test(await txt(p, 'adSrc')),
    'the sampling record given as the area: its 3 polygons with names, the same checksum ("' + (await txt(p, 'adSrc')) + '")');
  const f3 = await drawAndSave(p, 'record');
  const rec3 = JSON.parse(fs.readFileSync(f3.json, 'utf8'));
  check(fs.readFileSync(f3.csv, 'utf8') === csv1 && fs.readFileSync(f3.gj).equals(fs.readFileSync(f1.gj)) && rec3.aoi.sha256 === null && rec3.aoi.drawn.geometry_sha256 === sum && JSON.stringify(rec3.strata) === JSON.stringify(rec.strata),
    'the sample is made again without any area file: the same points (CSV and GeoJSON identical), the same strata');

  /* ======================= 6. limits, the ready-map panel, Skip, a map in UTM ======================= */
  console.log('6. limits, the ready-map panel, Skip, a polygon map in UTM');
  await step(p, 1); await sleep(200);
  /* a polygon smaller than 1 m², at the deepest zoom */
  await E(p, '(() => { const m = PV._smp.drawTool().map; m.setView([' + C3[0][1] + ', ' + C3[0][0] + '], 22, { animate: false }); })()'); await sleep(300);
  const tiny = await E(p, '(() => { const m = PV._smp.drawTool().map, c = m.getSize(), f = (dx, dy) => { const q = m.containerPointToLatLng([c.x / 2 + dx, c.y / 2 + dy]); return [q.lng, q.lat]; }; return [f(0, 0), f(20, 0), f(10, 18)]; })()');
  await p.click('#adDraw'); await sleep(120); for (const c of tiny) await click(p, c[0], c[1]); await click(p, tiny[0][0], tiny[0][1]); await sleep(200);
  check((await T(p)).drawing && (await T(p)).n === 3 && await txt(p, 'adMsg') === 'This polygon is smaller than 1 m². Zoom in and draw it larger.', 'a polygon under 1 m² is refused: "' + (await txt(p, 'adMsg')) + '"');
  await p.keyboard.press('Escape'); await sleep(150);
  /* across the 180° meridian, and on a copy of the world */
  await E(p, 'PV._smp.drawTool().map.setView([10, 180], 7, { animate: false })'); await sleep(300);
  await drawPoly(p, [[179.6, 10.2], [180.4, 10.2], [180.0, 9.7]], 'first');
  check((await T(p)).drawing && await txt(p, 'adMsg') === 'Draw the polygon on one side of the 180° meridian.', 'a polygon across the 180° meridian is refused: "' + (await txt(p, 'adMsg')) + '"');
  await p.keyboard.press('Escape'); await sleep(150);
  const mid2 = [(bb[0] + bb[2]) / 2 + 360, (bb[1] + bb[3]) / 2];
  await E(p, 'PV._smp.drawTool().map.setView([' + mid2[1] + ', ' + mid2[0] + '], 13, { animate: false })'); await sleep(300);
  await drawPoly(p, [[mid2[0] - 0.01, mid2[1] - 0.008], [mid2[0] + 0.01, mid2[1] - 0.008], [mid2[0], mid2[1] + 0.008]], 'dbl');
  polys = await polysOf(p);
  check(polys.length === 4 && polys[3].ring.every((c) => c[0] > bb[0] && c[0] < bb[2]) && await E(p, 'PV.smpState.areaState === "done" && PV.smpState.aoi.nPolys === 4'), 'a polygon drawn on a copy of the world (longitude ' + mid2[0].toFixed(1) + '°) is kept at ' + polys[3].ring[0][0].toFixed(4) + '°, inside the map');
  check(await E(p, '(() => { const m = PV._smp.drawTool().map, q = PV.smpState.drawn.polys[3]; return q.ring.every((c) => m.getBounds().contains([c[1], c[0]])) && Math.abs(m.getCenter().lng - ' + (mid2[0] - 360) + ') < 0.05; })()'), 'the view moves with it: the polygon stays in sight');
  /* 20 polygons is the limit */
  await E(p, '(() => { const D = PV.smpState.drawn, q = D.polys[3]; while (D.polys.length < 20) D.polys.push({ name: "", note: "", ring: q.ring.map((c) => [c[0], c[1]]), area: q.area }); })()');
  await p.click('#adDraw'); await sleep(150);
  check(!(await T(p)).drawing && await txt(p, 'adMsg') === '20 polygons is the limit here. Bring more as a file.', 'the twenty-first polygon: "' + (await txt(p, 'adMsg')) + '"');
  await E(p, 'PV.smpState.drawn.polys.length = 4'); await p.click('#adDel3'); await sleep(150); await p.click('#adDelYes'); await settle(p);
  /* "Use the area of interest" in the ready-map panel of step 1 */
  await step(p, 0); await p.click('#lcOpen'); await W(p, '!!document.getElementById("lcPanel") && !!PV.lcState.mv'); await sleep(300);
  const radios = await E(p, '[...document.querySelectorAll("input[name=lcArea]")].map((r) => r.value + ":" + r.parentNode.textContent.trim())');
  await E(p, 'PV.lcState.mv.map.setView([10, 0], 2, {animate:false})'); await sleep(200);          // the map of the panel on the whole world
  await p.click('input[name=lcArea][value=aoi]'); await sleep(250);
  const lc = await E(p, '({ mode: PV.lcState.areaMode, txt: document.getElementById("lcAreaTxt").textContent, draw: !!document.getElementById("lcDraw"), box: !!PV.lcState.layers.box, pri: [...document.querySelectorAll(".btn.pri")].filter((e) => e.offsetParent && !e.disabled).map((e) => e.textContent.trim()) })');
  const ext = polys.slice(0, 3).reduce((b, q) => q.ring.reduce((b2, c) => [Math.min(b2[0], c[0]), Math.min(b2[1], c[1]), Math.max(b2[2], c[0]), Math.max(b2[3], c[1])], b), [180, 90, -180, -90]);
  const lcBox = await E(p, '(() => { const b = PV.lcState.layers.box.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; })()');
  check(radios.length === 4 && radios[3] === 'aoi:Use the area of interest' && lc.mode === 'aoi' && /^Your area: [\d.]+ × [\d.]+ km, [\d.,]+ km²\. This map fits up to about/.test(lc.txt) && !lc.draw && lcBox.every((v, i) => Math.abs(v - ext[i]) < 1e-9) && JSON.stringify(lc.pri) === '["Get the map"]',
    'the ready-map panel offers "Use the area of interest" as a fourth choice: the box around the drawn polygons, "' + lc.txt + '"');
  const lcView = await E(p, '(() => { const m = PV.lcState.mv.map, b = m.getBounds(), q = PV.lcState.layers.box.getBounds(); return { z: m.getZoom(), holds: b.contains(q), span: b.getEast() - b.getWest(), box: q.getEast() - q.getWest() }; })()');
  check(lcView.z >= 8 && lcView.holds && lcView.span < 12 * lcView.box, '0.7.0: the map of the panel goes to the area of interest when it is chosen (zoom 2 before, ' + lcView.z + ' now)');
  const small = await E(p, 'PV.landcover.areaProblem(PV.landcover.SOURCES[0], [26.5, 39.1, 26.504, 39.103], "aoi")');
  check(/^Your area is 0\.\d+ × 0\.\d+ km\. Choose Draw on the map and draw an area of at least 1 × 1 km: a sample needs room\.$/.test(small), 'an area of interest too small for a ready map: "' + small + '"');
  check(asked.length === 0, 'nothing was asked of the network in the whole test (' + asked.length + ' requests refused)');
  await p.click('#lcClose'); await sleep(200);
  /* Skip this step closes the panel and takes the area away */
  await step(p, 1); await sleep(200);
  check(await E(p, '!!document.getElementById("adPanel")'), 'back in step 2 the panel is open as it was left');
  /* a polygon in the sea leaves most classes out for a while: the picture still shows the whole map, and a class renamed before comes back with its name */
  await step(p, 2); await setVal(p, '[data-name="0"]', 'Forest (renamed)');
  const code0 = await E(p, 'PV.smpState.classes[0].code'), nAll = await E(p, 'PV.smpState.classes.length');
  await step(p, 1); await sleep(200);
  await E(p, (ring) => { const D = PV.smpState.drawn; D.polys.length = 0; D.polys.push({ name: '', note: '', ring }); return PV._smp.applyDrawn(); }, [P(0.80, 0.70), P(0.93, 0.70), P(0.93, 0.86), P(0.80, 0.86)]);
  await settle(p); await W(p, 'PV._smp.mapStatus().overlay'); await sleep(300);
  const sea = await E(p, async () => {
    const img = document.querySelector('#maphost img.pvmap-ovl'); await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data, set = new Set();
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    return { colours: set.size, codes: PV.smpState.classes.map((q) => q.code), rows: document.querySelectorAll('#adList tr[data-ad]').length };
  });
  check(sea.rows === 1 && sea.codes.length <= 3 && !sea.codes.includes(code0) && sea.colours >= nAll - 1, 'a polygon in the sea holds ' + sea.codes.length + ' of the ' + nAll + ' classes, and the picture of the map still shows the whole map (' + sea.colours + ' class colours)');
  await p.click('[data-guide-skip]'); await settle(p);
  check(await E(p, '!PV.smpState.aoi && !document.getElementById("adPanel") && PV.guide.isSkipped("sample", 1) && PV.smpState.drawn.polys.length === 1') && await E(p, 'PV._smp.checks().some((c) => /skipped/i.test(c.t))'), 'Skip this step closes the panel and takes the area away; the polygons stay in the page');
  check(await E(p, 'PV.smpState.classes.length === ' + nAll + ' && PV.smpState.classes.find((q) => q.code === "' + code0 + '").name === "Forest (renamed)"'), 'with the whole map back, the class renamed before the polygon left it out still has its name');
  await p.close();

  /* a polygon map in UTM 35N: the drawn polygon is reprojected like a file */
  p = await openPage();
  await (await p.$('#mfile')).uploadFile(GPKG); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 1);
  await p.click('#adOpen'); await W(p, '!!document.getElementById("adPanel") && !!PV._smp.drawTool()'); await sleep(300);
  const ub = await E(p, '(() => { const b = PV.smpState.map.bbox, t = PV.crs.transformer(PV.smpState.mapCrs, PV.crs.fromEpsg(4326)); const a = t(b[0], b[1]), c = t(b[2], b[3]); return [a[0], a[1], c[0], c[1]]; })()');
  const Q = (u, v) => [ub[0] + u * (ub[2] - ub[0]), ub[1] + v * (ub[3] - ub[1])];
  await drawPoly(p, [Q(0.15, 0.2), Q(0.5, 0.15), Q(0.55, 0.6), Q(0.3, 0.75), Q(0.12, 0.5)], 'dbl');
  st = await E(p, '({ n: PV.smpState.drawn.polys.length, area: PV.smpState.drawn.polys[0] && PV.smpState.drawn.polys[0].area, inside: PV.smpState.areas && PV.smpState.areas.aoi ? PV.smpState.classes.reduce((a, c) => a + c.area, 0) : 0, src: PV.smpState.areas && PV.smpState.areas.source })');
  check(st.n === 1 && st.inside > 0.5 * st.area && st.inside < 1.02 * st.area && (await aoiChecks(p)).some((c) => c === 'pass EPSG:4326 WGS 84 (geographic) (drawn on the map. Reprojected to the map system.)'),
    'a polygon drawn on a polygon map in EPSG:32635 is reprojected to the map system: ' + (st.inside / 1e4).toFixed(1) + ' ha of map inside, polygon ' + (st.area / 1e4).toFixed(1) + ' ha (geodesic)');
  await step(p, 3); await p.click('input[name="dtype"][value="simple-random"]'); await sleep(150); await setVal(p, '#ntot', 120);
  await step(p, 5); await setVal(p, '#seed', SEED); await p.click('#draw');
  await W(p, 'PV.smpState.draw.state === "done" || PV.smpState.draw.state === "error"', 300000); await W(p, 'PV._smp.exportReady()');
  const o4 = await E(p, '({ csv: PV.smpState.out.csvName, gj: PV.smpState.out.gjName, json: PV.smpState.out.jsonName, int: PV.smpState.out.intName })');
  const f4 = { csv: await download(p, '#dcsv', o4.csv), gj: await download(p, '#dgj', o4.gj), json: await download(p, '#djson', o4.json), int: await download(p, '#dint', o4.int) };
  check(f4.csv && f4.gj && f4.json && f4.int, 'simple random sample of 120 points inside the polygon drawn on the UTM map; files downloaded');
  python('UTM polygon map, polygon from the record', 'sampling_check.py', ['--map', GPKG, '--csv', f4.csv, '--geojson', f4.gj, '--record', f4.json, '--interpreters', f4.int]);
  await shot(p, '6_utm');
  await p.close();

  /* ======================= 7. what the review of 0.4.3 found ======================= */
  console.log('7. copies saved again by GDAL, the question before a replace, keys, leaving the page, overlaps and polygons outside the map');
  /* copies of the saved GeoPackage written again by GDAL (as QGIS "Save as" does): one GeoPackage, one GeoJSON */
  const cpG = DIR + '/gdal_copy_aoi.gpkg', cpJ = DIR + '/gdal_copy_aoi.geojson';
  for (const f of [cpG, cpJ]) if (fs.existsSync(f)) fs.unlinkSync(f);
  execFileSync(PY, ['-I', '-W', 'ignore', '-c', 'import sys\nfrom osgeo import gdal\ngdal.UseExceptions()\ngdal.VectorTranslate(sys.argv[2], sys.argv[1], format="GPKG")\ngdal.VectorTranslate(sys.argv[3], sys.argv[1], format="GeoJSON")', gpFile, cpG, cpJ], { encoding: 'utf8', timeout: 300000 });
  p = await openPage();
  await (await p.$('#mfile')).uploadFile(TIF); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 1);
  await (await p.$('#afile')).uploadFile(cpJ); await W(p, '!PV.smpState.aoiBusy && !!PV.smpState.aoi'); await settle(p);
  st = await E(p, '({ drawn: !!PV.smpState.aoi.drawn, n: PV.smpState.drawn.polys.length, names: PV.smpState.drawn.polys.map((q) => q.name), match: PV.smpState.drawn.src && PV.smpState.drawn.src.match, sum: PV.smpState.drawn.sum })');
  check(st.drawn && st.n === 3 && JSON.stringify(st.names) === JSON.stringify(NAMES.map((n) => n[0])) && st.match === null && st.sum === sum && await txt(p, 'adSrc') === 'Opened from gdal_copy_aoi.geojson. It was saved again in another program and holds no checksum, so the polygons cannot be checked against the ones saved here.' && !(await aoiChecks(p)).some((c) => /^warn/.test(c)),
    'a GeoJSON written again by GDAL lost the metadata but opens as the drawn polygons, by their fields name, note and area_ha: "' + (await txt(p, 'adSrc')) + '"');
  /* Draw a polygon: Enter on the map does not stop it; a double-click whose second click lands 6 px away adds no extra corner */
  await p.click('#adDraw'); await sleep(120); await p.keyboard.press('Enter'); await sleep(100);
  check((await T(p)).drawing, 'Enter right after Draw a polygon does not stop the drawing (the focus is on the map)');
  const J = [P(0.60, 0.55), P(0.75, 0.55), P(0.75, 0.68), P(0.60, 0.68)];
  for (const c of J.slice(0, 3)) await click(p, c[0], c[1]);
  { const [x, y] = await at(p, J[3][0], J[3][1]); await p.mouse.move(x, y); await p.mouse.down({ clickCount: 1 }); await p.mouse.up({ clickCount: 1 }); await p.mouse.move(x + 6, y); await p.mouse.down({ clickCount: 2 }); await p.mouse.up({ clickCount: 2 }); await settle(p); }
  polys = await polysOf(p);
  check(polys.length === 4 && polys[3].ring.length === 4 && !(await T(p)).drawing, 'a double-click whose second click lands 6 px from the first closes the polygon with 4 corners, not 5');
  /* leaving the page: asked while drawn polygons are not saved */
  const leave = () => E(p, '(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()');
  /* since 0.4.5 leaving also asks whenever a map is open (js/sample.js, leaveWhy): 'polygons' while drawn polygons are not saved, 'work' otherwise */
  const why = () => E(p, 'PV._smp.leaveWhy()');
  check(await leave() && await why() === 'polygons', 'leaving the page with a drawn polygon not saved asks first (beforeunload)');
  /* the question before a file replaces them: Keep, then Replace */
  await (await p.$('#afile')).uploadFile(cpG); await W(p, '!PV.smpState.aoiBusy && !!document.getElementById("adAsk")'); await sleep(150);
  check(await txt(p, 'adAsk') === '4 polygons drawn here are not saved. Replace them with the 3 polygons of gdal_copy_aoi.gpkg?ReplaceKeep the drawn ones' && JSON.stringify(await visPri(p)) === '["Continue"]', 'opening a file over polygons not saved asks first: "' + (await txt(p, 'adAsk')) + '"');
  await p.click('#adKeepD'); await sleep(200);
  check(await E(p, 'PV.smpState.drawn.polys.length === 4 && !document.getElementById("adAsk")'), 'Keep the drawn ones: the 4 polygons stay');
  await (await p.$('#afile')).uploadFile(cpG); await W(p, '!PV.smpState.aoiBusy && !!document.getElementById("adRepl")'); await sleep(150);
  await p.click('#adRepl'); await W(p, '!!PV.smpState.drawn.src'); await settle(p);
  st = await E(p, '({ n: PV.smpState.drawn.polys.length, names: PV.smpState.drawn.polys.map((q) => q.name), match: PV.smpState.drawn.src.match, sum: PV.smpState.drawn.sum, saved: PV.smpState.drawn.src.version })');
  check(st.n === 3 && JSON.stringify(st.names) === JSON.stringify(NAMES.map((n) => n[0])) && st.match === true && st.sum === sum && st.saved === ver && await why() === 'work',
    'Replace: the GeoPackage written again by GDAL opens with names and the same checksum, read from the metadata GDAL keeps; no polygon is left to lose on leaving (the page asks only because a map is open)');
  /* Delete on a selected polygon asks "Delete polygon N", Enter answers */
  await p.click('#adSel2'); await sleep(150); await p.keyboard.press('Delete'); await sleep(200);
  check(await E(p, 'document.activeElement.id === "adDelYes" && document.getElementById("adDelYes").textContent === "Delete polygon 3"'), 'Delete on a selected polygon asks "Delete polygon 3", with the focus on that button');
  await p.keyboard.press('Enter'); await settle(p);
  check(await E(p, 'PV.smpState.drawn.polys.length === 2') && await leave() && await why() === 'polygons', 'Enter deletes it; the change is not saved, so leaving the page asks first');
  /* overlapping polygons, one partly and one wholly outside the map, edges on the pixel-centre lines of the map */
  const R4 = [[P(0.05, 0.1), P(0.45, 0.1), P(0.45, 0.5), P(0.05, 0.5)], [P(0.3, 0.3), P(0.6, 0.3), P(0.6, 0.7), P(0.3, 0.7)], [P(0.8, 0.6), P(1.2, 0.6), P(1.2, 0.9), P(0.8, 0.9)], [P(1.3, 0.2), P(1.5, 0.2), P(1.5, 0.4)]];
  await E(p, (rs) => { const D = PV.smpState.drawn; D.polys.length = 0; rs.forEach((r, i) => D.polys.push({ name: 'P' + (i + 1), note: '', ring: PV.aoidraw.normalise(r) })); PV._smp.drawTool().setPolys(D.polys); D.dirty = true; return PV._smp.applyDrawn(); }, R4);
  await settle(p);
  const ac = await aoiChecks(p);
  check(ac.includes('warn Polygon 4 lies outside the map (It adds no points. Move it inside the dashed line, or delete it.)') && ac.some((c) => /^warn Polygons overlap/.test(c)) && /^Map pixels inside: /.test(await txt(p, 'adInside')),
    'a polygon wholly outside the map is named in the checks: ' + JSON.stringify(ac.filter((c) => /^warn/.test(c))));
  await shot(p, '7_outside');
  await step(p, 3); await setVal(p, '#tse', '0.03');
  await step(p, 4); await setVal(p, '#mindist', '30').catch(() => {});
  await step(p, 5); await setVal(p, '#seed', 4242);
  await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || PV.smpState.draw.state === "error"', 300000);
  if (await p.$('#sfew')) await p.click('#sfew');
  await W(p, 'PV._smp.exportReady()');
  const o7 = await E(p, '({ csv: PV.smpState.out.csvName, gj: PV.smpState.out.gjName, json: PV.smpState.out.jsonName, int: PV.smpState.out.intName })');
  const f7 = { csv: await download(p, '#dcsv', o7.csv), gj: await download(p, '#dgj', o7.gj), json: await download(p, '#djson', o7.json), int: await download(p, '#dint', o7.int) };
  for (const k of Object.keys(f7)) { const keep = DIR + '/over_' + path.basename(f7[k]); fs.writeFileSync(keep, fs.readFileSync(f7[k])); fs.unlinkSync(f7[k]); f7[k] = keep; }
  const rec7 = JSON.parse(fs.readFileSync(f7.json, 'utf8')), d7 = rec7.aoi.drawn, inside7 = await E(p, 'PV.smpState.classes.reduce((a, c) => a + c.area, 0)');
  const note7 = rec7.notes.find((n) => /overlap/.test(n)) || '';
  check(JSON.stringify(d7.overlaps) === '[[1,2]]' && JSON.stringify(d7.outside_map) === '[3,4]' && Math.abs(d7.map_area_inside_ha * 1e4 - inside7) < 1 && d7.map_area_inside_ha < d7.total_area_ha &&
    note7 === 'Polygons 1 and 2 overlap, so that total counts the shared ground twice; polygon 4 lies outside the map; polygon 3 lies partly outside the map. The map inside the polygons covers ' + haText(inside7).replace(' ha', '') + ' ha; a place inside two polygons counts once.' && await why() === '',   // '': the four files of step 6 are downloaded and nothing changed since, so leaving asks nothing (0.4.5)
    'record: overlaps [[1,2]], outside_map [3,4], the map inside ' + d7.map_area_inside_ha + ' ha of ' + d7.total_area_ha + ' ha drawn, and the note "' + note7 + '"; the record holds the polygons and the four files are downloaded, so leaving no longer asks');
  const plan7 = await E(p, '[...document.querySelector("#pframe").contentDocument.querySelectorAll("table.kv tr")].map((tr) => tr.textContent).find((x) => /^Area of interest/.test(x))');
  check(/^Area of interestdrawn on the map, 4 polygons, [\d,.]+ ha \([\d,.]+ ha of the map inside them; see the notes\)$/.test(plan7), 'sampling plan: "' + plan7 + '"');
  await p.close();
  python('overlapping polygons, edges on pixel centres, polygons outside the map', 'sampling_check.py', ['--map', TIF, '--csv', f7.csv, '--geojson', f7.gj, '--record', f7.json, '--interpreters', f7.int]);
  /* compare.html names the drawn polygons */
  p = await browser.newPage(); p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto('file:///' + ROOT + '/compare.html', { timeout: 120000 });
  const cmp = await E(p, (r) => { PV._cmp.S.sampling = { name: 'x_sampling.json', obj: r }; const a = PV._cmp.recordAreas(); return { how: a && a.how, row: PV.report.drawnAoiText(r.aoi.drawn).replace(/<[^>]+>/g, '') }; }, rec7);
  check(/They cover the area of interest drawn on the map \(4 polygons, geometry SHA-256 [0-9a-f]{12}…\) only\.$/.test(cmp.how) && cmp.row === ': 4 polygons, ' + (d7.total_area_ha).toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' ha, ' + d7.map_area_inside_ha.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' ha of the map inside them; SHA-256 of the geometry (pv-aoi-1) ' + d7.geometry_sha256,
    'compare.html: "' + cmp.how.replace(/^.*They cover/, 'They cover') + '"; report row "Area of interest: drawn on the map' + cmp.row.slice(0, 80) + '…"');
  await p.close();

  /* ======================= GDAL/OGR on the two files ======================= */
  console.log('8. the two files in GDAL/OGR');
  python('GeoJSON and GeoPackage', 'aoi_draw_gdal_check.py', [DIR + '/manifest.json']);

  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log(failures ? failures + ' CHECKS FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
