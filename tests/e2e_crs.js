// Point Verification: the coordinate system chooser for points that do not state theirs (index.html step 3). AGPL-3.0-or-later
// Usage: node tests/e2e_crs.js      (needs puppeteer-core and Edge or Chrome)
// It writes small points files from the demo points: one whose crs column says "custom" (as "Design a sample" writes
// for a map without an EPSG code), one with EPSG:32635 in that column. It checks that labelling stays blocked until
// the system is chosen, the three ways to choose it (confirm the suggestion, take the system of an open raster,
// type it), the error for a bad code, that a file which states its system opens without a question, that the
// project file keeps the chosen system, and the same drop-down in step 2 of compare.html. Part 8 compares Swiss LV95
// (EPSG:2056) and the NAD83 / UTM zones (EPSG:26901 to 26923) of the built-in list with GDAL, and opens an image in each.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = ROOT + '/tests/_shots', DIR = OUT + '/crs';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RAS = DEMO + '/sentinel2_l2a_lesvos_demo.tif', RASNAME = 'sentinel2_l2a_lesvos_demo.tif', CLS = DEMO + '/classes_demo.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };

/* ---- test files: the first 30 demo points (UTM 35N) with a crs column ---- */
fs.mkdirSync(DIR, { recursive: true });
const demo = fs.readFileSync(DEMO + '/points_demo_utm.csv', 'utf8').trim().split(/\r?\n/).slice(1, 31).map((l) => l.split(','));
const write = (name, crs) => fs.writeFileSync(DIR + '/' + name, 'point_id,x,y,crs\n' + demo.map((r) => [r[0], r[1], r[2], crs].join(',')).join('\n') + '\n');
write('points_custom.csv', 'custom');
write('points_epsg.csv', 'EPSG:32635');
const CUSTOM = DIR + '/points_custom.csv', EPSGF = DIR + '/points_epsg.csv';
/* labels for compare.html whose crs column says Custom (points labelled in a system without an EPSG code) */
const lab = fs.readFileSync(DEMO + '/synthetic_labels_interp-A.csv', 'utf8').replace(/,EPSG:32635,/g, ',Custom,');
fs.writeFileSync(DIR + '/labels_custom.csv', lab);

/* longitude, latitude, x, y: from GDAL 3.12.2 (PROJ), two points in each system */
const GDAL = [
  [2056, 7.4386, 46.9511, 2599997.5325, 1200001.9164], [2056, 8.5417, 47.3769, 2683303.8937, 1247925.6279],
  [26901, -179.1, 38.21, 316142.8551, 4231200.0008], [26901, -175.7, 61.5, 569200.4685, 6819171.6540],
  [26909, -131.1, 38.21, 316142.8551, 4231200.0008], [26909, -127.7, 27.9, 627943.2981, 3086804.2007],
  [26910, -125.1, 38.21, 316142.8551, 4231200.0008], [26910, -121.7, 27.9, 627943.2981, 3086804.2007],
  [26911, -119.1, 38.21, 316142.8551, 4231200.0008], [26911, -115.7, 27.9, 627943.2981, 3086804.2007],
  [26917, -83.1, 38.21, 316142.8551, 4231200.0008], [26917, -79.7, 27.9, 627943.2981, 3086804.2007],
  [26919, -71.1, 38.21, 316142.8551, 4231200.0008], [26919, -67.7, 27.9, 627943.2981, 3086804.2007],
  [26923, -47.1, 38.21, 316142.8551, 4231200.0008], [26923, -43.7, 27.9, 627943.2981, 3086804.2007]
];
/* a small GeoTIFF: one 16-bit band, 80 x 60 pixels, with an EPSG code */
function tif(code, x0, y0, px) {
  const w = 80, h = 60, n = 12, geo = [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, code], at = 8 + 2 + n * 12 + 4, b = Buffer.alloc(at + 24 + 48 + 32 + w * h * 2);
  b.write('II', 0); b.writeUInt16LE(42, 2); b.writeUInt32LE(8, 4); b.writeUInt16LE(n, 8);
  [[256, 3, 1, w], [257, 3, 1, h], [258, 3, 1, 16], [259, 3, 1, 1], [262, 3, 1, 1], [273, 4, 1, at + 104], [277, 3, 1, 1], [278, 3, 1, h], [279, 4, 1, w * h * 2], [33550, 12, 3, at], [33922, 12, 6, at + 24], [34735, 3, 16, at + 72]].forEach(([id, ty, k, v], i) => { const o = 10 + i * 12; b.writeUInt16LE(id, o); b.writeUInt16LE(ty, o + 2); b.writeUInt32LE(k, o + 4); b.writeUInt32LE(v, o + 8); });
  [px, px, 0, 0, 0, 0, x0, y0, 0].forEach((v, i) => b.writeDoubleLE(v, at + i * 8)); geo.forEach((v, i) => b.writeUInt16LE(v, at + 72 + i * 2));
  for (let i = 0; i < w * h; i++) b.writeUInt16LE(500 + ((i * 7) % 900), at + 104 + i * 2);
  return b;
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 } });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = [];
  async function openPage(url) {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await p.goto('file:///' + ROOT + '/' + (url || 'index.html'));
    return p;
  }
  const W = (p, e) => p.waitForFunction(e, { timeout: 120000, polling: 150 });
  const E = (p, e) => p.evaluate(e);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(150); };
  const fails = (p) => E(p, '[...document.querySelectorAll(".ck.fail")].map((e) => e.innerText.replace(/\\s+/g, " ")).join(" | ")');
  async function coordinator(points, rasterFirst = true) {
    const p = await openPage(); await p.click('#pathCoord');
    if (rasterFirst) { await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R'); }
    await step(p, 2); await (await p.$('#pfile')).uploadFile(points); await W(p, 'PV.state.built');
    return p;
  }
  /* everything else ready (classes, interpreter id, stretch), so only the coordinate system can block Start */
  async function finishSetup(p) {
    await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(200);
    /* the step is drawn again when the stretch is ready: the id is typed after that, into the field that stays, and the
       test looks that it arrived (on a busy disk the field found by the test was replaced before the first key) */
    await step(p, 5); await W(p, 'PV.state.stretchState==="done"'); await sleep(250);
    for (let k = 0; k < 3 && await E(p, 'PV.state.interp') !== 'coord-01'; k++) { await p.$eval('#iid', (e) => { e.value = ''; }); await p.type('#iid', 'coord-01'); await sleep(200); }
  }

  /* 1. crs column "custom": blocked until a choice, then typed EPSG:32635 */
  let p = await coordinator(CUSTOM);
  console.log('1. crs column says "custom"');
  check(await E(p, '!!document.getElementById("pcrs")'), 'step 3 shows the coordinate system panel');
  check(/says "custom"/.test(await E(p, 'document.getElementById("pcrs").innerText')), 'the panel says why: ' + (await E(p, 'document.querySelector("#pcrs .muted").innerText')));
  check(await E(p, '!PV.state.crsConfirmed && PV.state.pointsCrs && PV.state.pointsCrs.source === "assumed: same as the raster"'), 'the system of the raster is only suggested, not used');
  check(await E(p, '!!document.getElementById("pconf")'), 'the one-click confirm of the suggestion is offered');
  check(!(await E(p, '!!document.querySelector("[data-chg=\\"p\\"]")')), 'no separate Change box while the panel is open');
  const opts = await E(p, '[...document.querySelectorAll("#pcand option")].map((o) => o.value + "=" + o.textContent)');
  check(opts.length === 2 && opts[1] === '0=EPSG:32635 WGS 84 / UTM zone 35N, from ' + RASNAME, 'the drop-down lists the raster system with its file name, once: ' + JSON.stringify(opts));
  let f = await fails(p);
  check(/Choose the points coordinate system/.test(f) && /"custom"/.test(f) && /Nothing is labelled until then/.test(f), 'the checks ledger blocks: ' + f);
  await step(p, 3); await sleep(400);
  check(await E(p, 'PV.state.check.state === "idle" && /Choose the points coordinate system in step 3 first/.test(document.getElementById("stepBody").innerText)'), 'step 4 does not place the points and says why');
  await finishSetup(p);
  check(await E(p, 'document.getElementById("startBtn").disabled'), 'Start labelling stays locked with everything else ready');
  /* the project file cannot carry a system nobody chose: interpreters cannot choose it themselves */
  await E(p, 'window.__dl = []; PV.__download = PV.download; PV.download = (name) => window.__dl.push(name)');
  await p.click('#psave'); await sleep(200);
  const sv = await E(p, '({dl: window.__dl.length, toast: document.getElementById("toast").textContent})');
  check(sv.dl === 0 && /Choose the points coordinate system in step 3 first/.test(sv.toast), 'Save project file is refused until the system is chosen: "' + sv.toast + '"');
  await E(p, 'PV.download = PV.__download');
  await step(p, 2);
  // bad input
  for (const [txt, re] of [['', /Type an EPSG code/], ['EPSG:99999', /EPSG:99999 is not in the built-in list/], ['not a system', /not a coordinate system proj4 can read/]]) {
    await E(p, 'document.getElementById("ptype").value = ""'); if (txt) await p.type('#ptype', txt);
    await p.click('#ptypego'); await sleep(150);
    const er = await E(p, 'document.getElementById("ptypeer").textContent');
    check(re.test(er) && !(await E(p, 'PV.state.crsConfirmed')), 'typing "' + txt + '" shows a clear error and confirms nothing: ' + er);
  }
  await E(p, 'document.getElementById("ptype").value = ""'); await p.type('#ptype', 'EPSG:32635');
  const reads = await E(p, 'document.getElementById("ptypeok").textContent');
  check(reads === 'Reads as EPSG:32635 WGS 84 / UTM zone 35N.', 'the typed code is resolved while typing: ' + reads);
  await p.click('#ptypego'); await sleep(200);
  check(await E(p, 'PV.state.crsConfirmed && PV.state.pointsCrs.code === "32635" && PV.state.pointsCrs.source === "set by you" && !document.getElementById("pcrs")'), 'Use sets EPSG:32635 and closes the panel');
  f = await fails(p);
  check(!/coordinate system/.test(f), 'no coordinate system check fails any more' + (f ? ' (' + f + ')' : ''));
  await step(p, 3); await W(p, 'PV.state.check.state==="done"');
  check(await E(p, 'PV.state.check.inside.length') === 30, 'step 4 places the points: ' + await E(p, 'PV.state.check.inside.length') + ' of 30 on valid pixels');
  await step(p, 5); await sleep(200);
  check(!(await E(p, 'document.getElementById("startBtn").disabled')), 'Start labelling opens once the system is chosen');
  const proj = await E(p, 'PV._test.projectObject()');
  check(proj.points.crs && proj.points.crs.code === '32635' && proj.points.crs.source === 'set by you', 'the project file keeps the chosen system (' + JSON.stringify({ code: proj.points.crs.code, source: proj.points.crs.source }) + ')');
  const pj = DIR + '/custom_project.json'; fs.writeFileSync(pj, JSON.stringify(proj));
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length');
  check(true, 'labelling starts');
  await p.close();

  /* 2. the drop-down: the system of the open raster */
  p = await coordinator(CUSTOM);
  console.log('2. take the system of an open raster');
  await p.select('#pcand', '0'); await sleep(200);
  check(await E(p, 'PV.state.crsConfirmed && PV.state.pointsCrs.code === "32635" && PV.state.pointsCrs.source === "set by you, from ' + RASNAME + '"'), 'choosing the raster entry sets its system: ' + await E(p, 'PV.state.pointsCrs.source'));
  await step(p, 3); await W(p, 'PV.state.check.state==="done"');
  check(await E(p, 'PV.state.check.inside.length') === 30, 'the points land on the raster');
  await p.close();

  /* 3. one-click confirm of the suggestion */
  p = await coordinator(CUSTOM);
  console.log('3. confirm the suggestion');
  await p.click('#pconf'); await sleep(200);
  check(await E(p, 'PV.state.crsConfirmed && PV.state.pointsCrs.code === "32635" && PV.state.pointsCrs.source === "confirmed by you: same as the raster" && !document.getElementById("pcrs")'), 'the tick confirms the suggested system: ' + await E(p, 'PV.state.pointsCrs.source'));
  await p.close();

  /* 4. points opened before the raster */
  p = await coordinator(CUSTOM, false);
  console.log('4. points before the raster');
  check(await E(p, 'PV.state.pointsCrs === null && document.getElementById("pcand").disabled && /No raster with a coordinate system is open yet/.test(document.getElementById("pcand").innerText) && !document.getElementById("pconf")'), 'the drop-down says no raster is open yet, and nothing is suggested');
  f = await fails(p);
  check(/Choose the points coordinate system/.test(f), 'the ledger asks for the system');
  await step(p, 0); await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R'); await step(p, 2);
  const opts4 = await E(p, '[...document.querySelectorAll("#pcand option")].map((o) => o.textContent)');
  check(opts4.length === 2 && opts4[1].includes(RASNAME), 'after the raster opens the drop-down lists it: ' + JSON.stringify(opts4));
  await p.close();

  /* 5. files that state their system open without a question */
  console.log('5. files that state their system');
  for (const [file, code, src] of [[EPSGF, '32635', 'from the crs column of the file'], [DEMO + '/points_demo_latlon.csv', '4326', 'longitude and latitude columns'],
    [DEMO + '/points_demo_wgs84.geojson', '4326', 'GeoJSON standard'], [DEMO + '/points_demo_utm.gpkg', '32635', 'from the GeoPackage']]) {
    p = await coordinator(file);
    const st = await E(p, '({conf: PV.state.crsConfirmed, code: PV.state.pointsCrs && PV.state.pointsCrs.code, src: PV.state.pointsCrs && PV.state.pointsCrs.source, panel: !!document.getElementById("pcrs")})');
    check(st.conf && !st.panel && st.code === code && st.src.startsWith(src), path.basename(file) + ' opens without a question (' + st.src + ')');
    /* 0.4.6: the kind of coordinates says what is true (#40), and a reprojection of the points is a tick (#34) */
    const ex = await E(p, '({ mode: (document.getElementById("pmode") || {}).value || "", opt: (document.querySelector("#pmode option[value=xy]") || {}).textContent || "", rp: [...document.querySelectorAll("#checkList .ck")].map((c) => c.className.replace("ck ", "") + ": " + c.querySelector("b").textContent).find((t) => / → /.test(t)) || "" })');
    if (/\.csv$/.test(file)) check(ex.opt === 'x and y (' + (code === '4326' ? 'longitude, latitude' : 'projected') + ')', path.basename(file) + ': the choice of x and y reads "' + ex.opt + '" (' + ex.mode + ' chosen)');
    if (code === '4326') check(ex.rp === 'pass: EPSG:4326 → EPSG:32635', path.basename(file) + ': the reprojection to the raster system is a tick, not a warning ("' + ex.rp + '")');
    await p.close();
  }
  /* a CSV without a crs column still gets the panel, with the suggestion (0.2.0 behaviour, now with the other two ways) */
  p = await coordinator(DEMO + '/points_demo_utm.csv');
  check(await E(p, '!PV.state.crsConfirmed && !!document.getElementById("pconf") && /does not say which coordinate system/.test(document.getElementById("pcrs").innerText)'), 'points_demo_utm.csv (no crs column) asks, and offers the suggestion');
  await p.close();

  /* 6. an interpreter with the project file is never asked */
  p = await openPage();
  console.log('6. interpreter with the project file');
  await (await p.$('#projFile')).uploadFile(pj); await W(p, 'document.querySelector("#s-setup.on")');
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(CUSTOM); await W(p, 'PV.state.built');
  check(await E(p, 'PV.state.crsConfirmed && PV.state.pointsCrs.code === "32635" && !document.getElementById("pcrs")'), 'the system comes from the project file, no panel');
  await p.close();

  /* 6b. a project file without a points system (as an older page could save it): the interpreter is told to ask for another */
  const pjNull = DIR + '/nullcrs_project.json', prNull = JSON.parse(fs.readFileSync(pj, 'utf8')); prNull.points.crs = null; fs.writeFileSync(pjNull, JSON.stringify(prNull));
  p = await openPage();
  await (await p.$('#projFile')).uploadFile(pjNull); await W(p, 'document.querySelector("#s-setup.on")');
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(CUSTOM); await W(p, 'PV.state.built');
  f = await fails(p);
  check(await E(p, '!PV.state.crsConfirmed && !document.getElementById("pcrs")') && /The project file does not say which coordinate system the points use/.test(f) && /Ask the coordinator/.test(f), 'a project without a points system blocks labelling and says to ask the coordinator: ' + f);
  await p.close();

  /* 7. compare.html: labels whose crs column says Custom, without a record */
  p = await openPage('compare.html');
  console.log('7. compare.html');
  const MAP = 'worldcover_2021_v200_lesvos_demo.tif';
  await (await p.$('#mfile')).uploadFile(DEMO + '/' + MAP); await W(p, 'PV.cmpState.map');
  await step(p, 1); await (await p.$('#lfile')).uploadFile(DIR + '/labels_custom.csv'); await W(p, 'PV.cmpState.labels.length === 1');
  await sleep(200);
  const cOpts = await E(p, '[...document.querySelectorAll("#pk-p2 option")].map((o) => o.textContent)');
  check(await E(p, 'PV.cmpState.pointsCrs === null && !document.getElementById("ed-p2").classList.contains("hidden")'), 'the unknown points system opens the edit box at once');
  check(cOpts.length === 2 && cOpts[1].startsWith('EPSG:4326') && cOpts[1].endsWith(', from ' + MAP), 'the drop-down lists the map system with its file name: ' + JSON.stringify(cOpts));
  await p.select('#pk-p2', '0'); await sleep(200);
  check(await E(p, 'PV.cmpState.pointsCrs && PV.cmpState.pointsCrs.code === "4326" && PV.cmpState.pointsCrs.source === "set by you, from ' + MAP + '"'), 'choosing it sets the points system');
  await E(p, 'document.querySelector("[data-chg=\\"p2\\"]").click()');
  await p.type('#in-p2', 'EPSG:32635'); await p.click('#ap-p2'); await sleep(200);
  check(await E(p, 'PV.cmpState.pointsCrs.code === "32635" && PV.cmpState.pointsCrs.source === "set by you"'), 'typing EPSG:32635 still works');
  await p.close();

  /* 8. Swiss LV95 and the NAD83 / UTM zones: against GDAL, and an image that names them */
  console.log('8. EPSG:2056 and EPSG:26901 to 26923');
  p = await openPage();
  const far = await p.evaluate((l) => l.map(([c, lo, la, x, y]) => { const w = PV.crs.fromEpsg(4326), s = PV.crs.fromEpsg(c), q = PV.crs.transformer(w, s)(lo, la), b = PV.crs.transformer(s, w)(x, y); return [Math.hypot(q[0] - x, q[1] - y), Math.hypot(b[0] - lo, b[1] - la) * 111000]; }), GDAL);
  check(far.every((d) => d[0] < 0.001 && d[1] < 0.005), GDAL.length + ' points in ' + new Set(GDAL.map((g) => g[0])).size + ' systems agree with GDAL both ways, to ' + (Math.max(...far.flat()) * 1000).toFixed(3) + ' mm');
  check(await E(p, 'Array.from({ length: 23 }, (q, i) => PV.crs.name(26901 + i)).every((n, i) => n === "NAD83 / UTM zone " + (i + 1) + "N") && !PV.crs.known(26900) && !PV.crs.known(26924) && PV.crs.name(2056) === "CH1903+ / LV95"'), 'their names, and no number beside them');
  await p.close();
  for (const [code, name, g] of [[2056, 'CH1903+ / LV95', GDAL[1]], [26910, 'NAD83 / UTM zone 10N', GDAL.find((q) => q[0] === 26910)]]) {
    const f = DIR + '/own_' + code + '.tif', pf = DIR + '/lonlat_' + code + '.csv'; fs.writeFileSync(f, tif(code, Math.round(g[3]) - 40, Math.round(g[4]) + 30, 1)); fs.writeFileSync(pf, 'point_id,x,y,crs\n1,' + g[1] + ',' + g[2] + ',EPSG:4326\n');
    p = await openPage(); await p.click('#pathCoord'); await (await p.$('#rfile')).uploadFile(f); await W(p, 'PV.state.R'); const t = await E(p, 'document.getElementById("stepBody").innerText.replace(/\\s+/g, " ")');
    check(await E(p, 'PV.state.rasterCrs.code === "' + code + '" && !PV.state.rasterCrs.missingDef') && t.includes('EPSG:' + code) && t.includes(name) && !/not built in|not in the built-in list/.test(t), 'an image in EPSG:' + code + ' opens and is named: ' + name);
    await step(p, 2); await (await p.$('#pfile')).uploadFile(pf); await W(p, 'PV.state.built'); await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    const at = await E(p, '(() => { const R = PV.state.R, q = PV.crs.transformer(PV.state.pointsCrs, PV.state.rasterCrs)(' + g[1] + ', ' + g[2] + '); return [q[0], q[1], PV.state.check.inside.length]; })()');
    check(at[2] === 1 && Math.hypot(at[0] - g[3], at[1] - g[4]) < 0.001, 'a point in longitude and latitude lands on it, at the place GDAL gives');
    await p.close();
  }

  console.log('page errors: ' + (errs.length ? errs.join(' || ') : 'none'));
  if (errs.length) failures++;
  await browser.close();
  console.log(failures ? 'FAILED: ' + failures : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
