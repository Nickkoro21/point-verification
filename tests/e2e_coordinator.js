// Point Verification: what a coordinator ran into in the set-up (index.html) and on the sample page: views that a new image
// cannot show, "Forget" of an unfinished setup, tables that are not UTF-8, the map class in the points file, an edge buffer
// that leaves no room, a file that changes on the disk. AGPL-3.0-or-later
// Usage: node tests/e2e_coordinator.js      (needs puppeteer-core and Edge or Chrome; no network)
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/coordinator';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const S2 = DEMO + '/sentinel2_l2a_lesvos_demo.tif', L9 = DEMO + '/landsat9_c2l2_lesvos_demo.tif', MAP = DEMO + '/worldcover_2021_v200_lesvos_demo.tif', AOI = DEMO + '/aoi_demo.geojson';
const PTS = DEMO + '/points_demo_latlon.csv', CLS = DEMO + '/classes_demo.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
/* a part that breaks off is one failure, and the next part still runs */
const part = async (name, fn) => { try { await fn(); } catch (e) { check(false, name + ' broke off: ' + (e && e.message)); } };
fs.mkdirSync(DIR, { recursive: true });
/* "code,name" with Greek names in Windows-1253, as a Greek Excel saves it; and one French name in Windows-1252 */
const gr = (s) => Buffer.from(Array.from(s).map((c) => { const u = c.codePointAt(0); return u < 128 ? u : u >= 0x384 && u <= 0x3ce ? u - 0x2d0 : 63; }));
const file = (name, data) => { const f = DIR + '/' + name; fs.writeFileSync(f, data); return f; };

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1366, height: 768 } });
  const errs = [];
  async function openPage(name, hash) {
    const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await p.goto('file:///' + ROOT + '/' + name + (hash || ''));
    await p.evaluate('window.__dl = []; PV.download = (n, t) => { window.__dl.push({ n, t }); }; window.__toasts = []; { const t0 = PV.toast; PV.toast = (m, ms) => { window.__toasts.push(m); t0(m, ms); }; }');
    return p;
  }
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 60000, polling: 100 });
  const E = (p, e) => p.evaluate(e);
  const step = async (p, i) => { await p.evaluate((k) => document.querySelector('[data-step="' + k + '"]').click(), i); await sleep(200); };
  const up = async (p, sel, ...f) => (await p.$(sel)).uploadFile(...f);
  const toasts = (p) => E(p, 'window.__toasts.splice(0).join(" / ")');
  const coord = async (ras) => { const p = await openPage('index.html'); await p.click('#pathCoord'); if (ras) { await up(p, '#rfile', ras); await W(p, 'PV.state.R && !PV.state.reading'); } return p; };
  const ck = (p, g) => E(p, '[...document.querySelectorAll("#checkList .ck")].map((e) => e.className.replace("ck ", "") + " " + e.innerText.replace(/\\s+/g, " ")).join("\\n")');
  const shots = async (p, name) => { for (const [w, h] of [[1366, 768], [1920, 1080]]) { await p.setViewport({ width: w, height: h }); await sleep(250); await p.screenshot({ path: DIR + '/' + name + '_' + w + '.png' }); } await p.setViewport({ width: 1366, height: 768 }); };

  await part('C1', async () => {
    const p = await coord(S2);
    await step(p, 4); const v0 = await E(p, 'PV.state.views.join()');
    await p.evaluate(() => { document.querySelector('[data-v="ndwi"]').click(); }); await sleep(100);
    if (!(await E(p, 'PV.state.views.includes("ndwi")'))) { await p.evaluate(() => { document.querySelector('[data-v="rgb"]').click(); document.querySelector('[data-v="ndwi"]').click(); }); }
    const v1 = await E(p, 'PV.state.views.slice()'); await toasts(p);
    await step(p, 0); await up(p, '#rfile', L9); await W(p, 'PV.state.R.name.startsWith("landsat9") && !PV.state.reading'); await sleep(200);
    const r = await E(p, '({ v: PV.state.views.slice(), av: PV.views.available(PV.state.roles).map((v) => v.k) })'), t = await toasts(p);
    check(v1.includes('ndre') && !r.av.includes('ndre') && r.v.join() === v1.filter((k) => r.av.includes(k)).join(), 'another image: the views it cannot show go, the others and their order stay (' + v0 + ' > ' + v1.join() + ' > ' + r.v.join() + ')');
    check(/^This image has no bands for NDRE, so it is not among the views\.$/.test(t), 'one short line names them: ' + t);
    await step(p, 4); await shots(p, 'views');
    await E(p, 'PV.state.views = PV.state.views.concat("ndre"); document.querySelector(\'[data-step="3"]\').click(); document.querySelector(\'[data-step="4"]\').click();'); await sleep(200);
    check(/fail No bands for NDRE|fail ✕ No bands for NDRE/.test(await ck(p)) && await E(p, '!document.querySelector(\'[data-v="ndre"]\').disabled'), 'a view without its bands is a failed check, not one of the number of views, and can be unticked');
    await p.browserContext().close();
    /* none left: the usual views */
    const q = await coord(S2); await step(q, 4);
    await q.evaluate(() => { document.querySelectorAll('[data-v]').forEach((e) => { if (e.checked !== (e.dataset.v === 'ndre')) e.click(); }); }); await sleep(100);
    const only = await E(q, 'PV.state.views.join()'); await step(q, 0); await up(q, '#rfile', L9); await W(q, 'PV.state.R.name.startsWith("landsat9") && !PV.state.reading'); await sleep(200);
    check(only === 'ndre' && await E(q, 'PV.state.views.join() === PV.views.defaults(PV.state.roles).join() && PV.state.views.length > 1'), 'with none left the image gets its usual views');
    await q.browserContext().close();
    /* an interpreter whose project asks for a view its own image cannot show (a project saved before the repair) */
    const a = await coord(L9); await step(a, 2); await up(a, '#pfile', PTS); await W(a, 'PV.state.built'); await step(a, 3); await W(a, 'PV.state.check.state === "done"'); await step(a, 4); await up(a, '#cfile', CLS); await sleep(200); await step(a, 5); await W(a, 'PV.state.stretchState === "done"');
    await a.click('#psave'); await W(a, 'window.__dl.length');
    const pr = JSON.parse(await E(a, 'window.__dl[0].t')); pr.views = ['rgb', 'ndre']; pr.created = '2026-12-01T00:00:00.000Z'; await a.browserContext().close();
    const b = await openPage('index.html'); await up(b, '#projFile', file('old_project.json', JSON.stringify(pr))); await W(b, 'PV.state.project'); await up(b, '#rfile', L9); await W(b, 'PV.state.R && !PV.state.reading'); await sleep(200);
    const c = await ck(b);
    check(/warn ! No bands for NDRE The project asks for this view, but its image cannot show it\. Tell the coordinator\./.test(c), 'an interpreter is told of a view the image of the project cannot show, and can still label with the others');
    await b.browserContext().close();
  });

  await part('C2', async () => {
    const p = await coord(S2); await step(p, 2); await up(p, '#pfile', PTS); await W(p, 'PV.state.built'); await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    await sleep(1500); await E(p, 'PV.go("start")'); await sleep(300);
    await p.click('#setupCard [data-setup-del]'); await sleep(200);
    const r = await E(p, '(() => { const c = document.getElementById("setupCard").getBoundingClientRect(), i = document.querySelector("#setupCard .rinfo").getBoundingClientRect(), q = document.querySelector("#setupCard .sconf").getBoundingClientRect(); return { h: Math.round(c.height), w: Math.round(i.width), under: q.top >= i.bottom - 1, wide: q.width > c.width * 0.9 }; })()');
    check(r.h < 220 && r.w > 300 && r.under && r.wide, '"Forget" asks on a line of its own under the card: ' + JSON.stringify(r));
    await E(p, 'document.getElementById("setupCard").scrollIntoView({ block: "center" })'); await shots(p, 'forget');
    await p.browserContext().close();
  });

  await part('C3', async () => {
    const f = file('classes_1253.csv', gr('code,name\n10,Δάσος\n20,Θαμνώνες\n30,Λιβάδι\n80,Νερό\n')), w = file('classes_1252.csv', Buffer.from('name\nForêt\nPré\nEau\n', 'latin1')), u = file('classes_utf8.csv', 'name\nΔάσος\nΝερό\n');
    const p = await coord(); await step(p, 4); await up(p, '#cfile', f); await sleep(300);
    const t = await toasts(p);
    check(await E(p, 'PV.state.classes.map((c) => c.name).join()') === 'Δάσος,Θαμνώνες,Λιβάδι,Νερό' && /classes_1253\.csv is not in UTF-8\. It was read as Greek \(Windows-1253\)\./.test(t), 'a class list of a Greek Excel gives its names, and the page says how it was read: ' + t);
    await up(p, '#cfile', w); await sleep(300); const t2 = await toasts(p);
    check(await E(p, 'PV.state.classes.map((c) => c.name).join()') === 'Forêt,Pré,Eau' && /Western European \(Windows-1252\)/.test(t2), 'one accent in a word is not Greek: ' + t2);
    await up(p, '#cfile', u); await sleep(300);
    check(await E(p, 'PV.state.classes.map((c) => c.name).join()') === 'Δάσος,Νερό' && !/UTF-8/.test(await toasts(p)), 'a UTF-8 file is read as before, without a word');
    await step(p, 2); await up(p, '#pfile', file('points_1253.csv', gr('point_id,x,y,crs\nΣημείο1,457731.129,4331556.454,EPSG:32635\nΣημείο2,457831.129,4331656.454,EPSG:32635\n'))); await W(p, 'PV.state.built');
    check(await E(p, 'PV.state.built.pts[0].id') === 'Σημείο1' && /points_1253\.csv is not in UTF-8/.test(await toasts(p)), 'the points file goes through the same reading');
    await p.browserContext().close();
    const s = await openPage('sample.html'); await up(s, '#mfile', MAP); await W(s, 'PV._smp.S.areaState === "done"'); await step(s, 2); await up(s, '#clfile', f); await sleep(300);
    check(/Δάσος/.test(await E(s, 'PV._smp.S.classes.map((c) => c.name).join()')) && /Windows-1253/.test(await toasts(s)), 'and the sample page reads it the same way');
    await s.browserContext().close();
    const c = await openPage('compare.html'); await E(c, 'PV.cmpState && 1');
    const lab = gr('point_id,label,confidence,timestamp_utc,interpreter_id,order,note,x,y,crs\nD1,Δάσος,high,2026-12-01T10:00:00Z,interp-01,1,,457731,4331556,EPSG:32635\n');
    await step(c, 1); await up(c, '#lfile', file('g_labels.csv', lab)); await W(c, 'PV.cmpState.labels.length === 1');
    check(await E(c, 'PV.cmpState.labels[0].rows.get("D1").label') === 'Δάσος' && /g_labels\.csv is not in UTF-8/.test(await E(c, 'PV.cmpState.labelsNote')), 'Compare reads a labels file saved by Excel, and says so');
    await c.browserContext().close();
  });

  await part('C4, C5', async () => {
    const rows = ['P001,457731.1,4331556.4', 'P002,457831.1,4331656.4', 'P003,457931.1,4331756.4'];
    const full = file('my_sample.csv', 'point_id,x,y,crs,stratum_code,stratum_name\n' + rows.map((r, i) => r + ',EPSG:32635,' + (i + 1) * 10 + ',Class ' + i).join('\n') + '\n');
    const p = await coord(S2); await step(p, 2); await up(p, '#pfile', full); await W(p, 'PV.state.built'); await sleep(200);
    const c = await ck(p);
    check(/warn ! Not for interpreters as it is stratum_code, stratum_name may name the map class of a point\. Step 3 makes a points file without them\. If you label alone, leave it\./.test(c), 'step 3 warns that the points file holds the map class, before "Save project file" or Share');
    await E(p, 'document.getElementById("ptsTold").scrollIntoView({ block: "center" })'); await shots(p, 'told');
    await p.click('#ptsClean'); await W(p, 'window.__dl.length && PV.state.P.name !== "my_sample.csv"'); await sleep(300);
    const r = await E(p, '({ f: PV.state.P.fields.join(), n: PV.state.built.pts.length, told: !!document.getElementById("ptsTold") })');
    check(!/stratum/.test(r.f) && r.n === 3 && !r.told && !/Not for interpreters/.test(await ck(p)), 'one click makes the file without them, as in Share, and the project uses it (' + r.f + ')');
    /* C5 */
    await step(p, 3); await p.click('#swap'); await sleep(300); const s1 = await E(p, 'PV.state.swap');
    await step(p, 2); await up(p, '#pfile', full); await W(p, 'PV.state.P.name === "my_sample.csv"'); await sleep(200);
    await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    check(s1 === true && await E(p, 'PV.state.swap') === false, '"Swap the two coordinates" does not stay for the next points file');
    await step(p, 4); await up(p, '#cfile', CLS); await sleep(200); await step(p, 5); await W(p, 'PV.state.stretchState === "done"'); await p.type('#iid', 'interp-01'); await sleep(200);
    check(await E(p, '!document.getElementById("startBtn").disabled'), 'and the warning does not stop a coordinator who works alone (' + (await ck(p)).split('\n').filter((x) => /^(fail|pend)/.test(x)).join('; ') + ')');
    await p.browserContext().close();
  });

  await part('C6', async () => {
    const p = await openPage('sample.html'); await up(p, '#mfile', MAP); await W(p, 'PV._smp.S.areaState === "done"');
    const buffer = async (m) => { await step(p, 4); await p.$eval('#cedge', (e, v) => { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, m); await sleep(300); };
    const fits = () => E(p, '[...document.querySelectorAll("#ftab tbody tr")].map((r) => r.lastElementChild.innerText).join()');
    await buffer(99999);
    const c = await ck(p), f1 = await fits(); await E(p, '(document.querySelector("#stepBody .note.fail") || document.body).scrollIntoView({ block: "center" })'); await shots(p, 'buffer');
    await step(p, 5);
    check(/fail ✕ The edge buffer leaves no room No place of the map is 100 km|fail ✕ The edge buffer leaves no room No place of the map is /.test(c) && !/\bfits\b/.test(f1.replace(/may not fit/g, '')) && await E(p, 'document.getElementById("draw").disabled'), 'an edge buffer that leaves no place is stopped before the draw, with the reason (' + (c.match(/No place of the map[^\n]*/) || [''])[0] + ')');
    /* a buffer that empties one class and leaves others */
    const lim = await E(p, '(() => { const b = PV._smp.S.map.R.bbox; return Math.floor((b[3] - b[1]) * 111000 / 2) - 400; })()');
    await buffer(lim); const f2 = await fits(), c2 = await ck(p);
    check(/may not fit/.test(f2) && /Some points may not fit/.test(c2) && /from the edge/.test(c2), 'with a buffer of ' + lim + ' m "Will the points fit?" counts what the buffer leaves: ' + f2);
    await step(p, 5); const t0 = Date.now(); await p.click('#draw'); await W(p, 'PV._smp.S.draw.state === "done" || PV._smp.S.draw.state === "error"', 120000); const s = (Date.now() - t0) / 1000; await sleep(200);
    const box = await E(p, '(document.getElementById("shortbox") || { innerText: "" }).innerText.replace(/\\s+/g, " ")');
    check(s < 25 && /the edge buffer of [\d.,]+ k?m leaves no more room/.test(box) && !/no more pixels/.test(box), 'the draw ends after ' + s.toFixed(1) + ' s and names the buffer: ' + box.slice(0, 160));
    await buffer(0); const f3 = await fits();
    check(!/may not/.test(f3), 'without a buffer everything fits as before');
    /* with an area of interest: 1.5 times its half width cannot fit */
    await step(p, 1); await up(p, '#afile', AOI); await W(p, 'PV._smp.S.aoi && PV._smp.S.areaState === "done"'); await buffer(150); const c4 = await ck(p); await buffer(50000);
    check(!/leaves no room/.test(c4) && /No place of the map inside the area of interest is/.test(await ck(p)), 'the same inside an area of interest');
    /* C15: the preview of the plan is as wide as its frame; C16: the link opens the set-up */
    await buffer(0); await step(p, 5); await p.click('#draw'); await W(p, 'document.getElementById("pframe")'); await sleep(1200);
    const z = await E(p, '(() => { const f = document.getElementById("pframe"), d = f.contentDocument.documentElement; return { w: d.clientWidth, s: d.scrollWidth, sheet: Math.round(f.contentDocument.querySelector(".sheet").getBoundingClientRect().right) }; })()');
    check(z.s <= z.w + 1 && z.sheet <= z.w + 1, 'the sampling plan is not cut at the right at 1366 px: ' + JSON.stringify(z));
    await E(p, 'document.getElementById("pframe").scrollIntoView()'); await shots(p, 'plan');
    const href = await E(p, '[...document.querySelectorAll("#fnote a")].map((a) => a.getAttribute("href")).join()');
    const q = await openPage(href.split('#')[0], '#' + (href.split('#')[1] || ''));
    check(await E(q, '!!document.querySelector("#s-setup.on") && PV.state.role === "coord"'), 'the link to "Set up a labelling project" opens the set-up: ' + href);
    await q.browserContext().close(); await p.browserContext().close();
  });

  await part('C7', async () => {
    const f = file('changing.tif', fs.readFileSync(S2)), p = await coord(f);
    fs.writeFileSync(f, Buffer.concat([fs.readFileSync(S2), Buffer.alloc(64)])); await sleep(300);      // saved again by another program
    await step(p, 2); await up(p, '#pfile', PTS); await W(p, 'PV.state.built'); await step(p, 3); await W(p, '["done", "error"].includes(PV.state.check.state)'); await sleep(500);
    const m = await E(p, 'PV.state.check.msg || ""');
    check(/The file has changed on the disk since it was opened\. Open it again in step 1\./.test(m) && !/ProgressEvent/.test(m), 'a raster saved again while it is open: ' + m);
    await step(p, 0); await up(p, '#rfile', f); await W(p, 'PV.state.R && !PV.state.reading'); await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    await W(p, 'PV.state.map && PV.state.map.status().overlay === "ready"', 15000).catch(() => {});
    check(await E(p, 'PV.state.map.status().overlay') === 'ready', 'opened again, the points are placed and the preview is drawn (' + await E(p, 'PV.state.map.status().overlay') + ')');
    await p.browserContext().close();
  });

  await part('small ones', async () => {
    const p = await coord(S2);
    /* C10 */
    await step(p, 4); await toasts(p);
    await p.select('[data-m="1"]', '4'); await sleep(200);
    check(await E(p, 'PV.state.mags.join()') === '4,1,0.25' && await E(p, 'document.querySelector(\'[data-m="1"]\').value') === '1' && /already one of the zoom levels/.test(await toasts(p)), 'a zoom level that is there already is not taken twice');
    await p.$eval('#slo', (e) => { e.value = '98'; }); await p.$eval('#shi', (e) => { e.value = '2'; e.dispatchEvent(new Event('change', { bubbles: true })); });
    check(await E(p, '[document.getElementById("slo").value, document.getElementById("shi").value, PV.state.lo, PV.state.hi].join()') === '20,80,20,80', 'the stretch fields show what is used');
    /* C11 */
    await up(p, '#cfile', file('dup.csv', 'name\nForest\nforest\nWater\n')); await sleep(200);
    check(/fail ✕ Class names must be unique/.test(await ck(p)), 'set-up: the same class name twice, capitals or not, is refused');
    /* C12 */
    await up(p, '#cfile', file('cut.json', '{"classes": [')); await sleep(200);
    const e1 = await E(p, 'document.getElementById("cerr").innerText');
    await step(p, 2); await up(p, '#pfile', file('cut.geojson', '{"type": "FeatureColl')); await W(p, 'PV.state.pointsErr'); const e2 = await E(p, 'PV.state.pointsErr');
    await up(p, '#pfile', file('fake.gpkg', 'not a database')); await W(p, '/Geo/.test(PV.state.pointsErr)'); const e3 = await E(p, 'PV.state.pointsErr');
    check(e1 === 'This JSON file is damaged or cut off.' && e2 === e1 && e3 === 'This is not a GeoPackage, or it is damaged.', 'damaged files in plain words: ' + [e1, e2, e3].join(' | '));
    /* C13, C17 */
    await up(p, '#pfile', file('one.csv', 'point_id,x,y,crs\nP1,457731.1,4331556.4,EPSG:32635\n')); await W(p, 'PV.state.built'); await up(p, '#cfile', CLS).catch(() => {}); await step(p, 4); await up(p, '#cfile', CLS); await sleep(200); await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5); await W(p, 'PV.state.stretchState === "done"'); await sleep(200);
    const c = await ck(p), col = await E(p, '!/fail/.test(document.getElementById("lockmsg").getAttribute("style"))');
    check(/pend · Interpreter id missing/.test(c) && col && await E(p, 'document.getElementById("startBtn").disabled'), 'step 6 of a coordinator without an id: neutral, and Start stays locked (' + col + ' ' + c.split('\n').filter((x) => /^(fail|pend)/.test(x)).join('; ') + ')');
    check(/1 point read/.test(c), 'one point is "1 point"');
    await shots(p, 'session');
    await p.browserContext().close();
    const s = await openPage('sample.html'); await up(s, '#mfile', MAP); await W(s, 'PV._smp.S.areaState === "done"');
    await step(s, 1); await up(s, '#afile', file('notes.txt', 'x')); await sleep(300); const ae = await E(s, 'PV._smp.S.aoiErr');
    check(/^The area of interest has to be polygons \(GeoJSON, zipped Shapefile or GeoPackage\)\.$/.test(ae), 'the area field names only what it takes: ' + ae);
    await E(s, 'PV._smp.S.aoiErr = ""'); await step(s, 3); await s.$eval('[data-u]', (e) => { e.value = '90'; e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(200);
    check(await E(s, 'PV._smp.S.classes.find((c) => c.include).U') === 0.9, 'an expected accuracy of 90 is 0.90');
    await step(s, 2); await s.evaluate(() => { const S = PV._smp.S, c = S.classes.filter((x) => x.include); c[1].name = c[0].name.toUpperCase(); }); await step(s, 3);
    check(/fail ✕ Class names must be unique/.test(await ck(s)), 'sample page: the same rule for class names');
    await s.browserContext().close();
  });

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ').slice(0, 400) : ''));
  await browser.close();
  console.log(failures ? failures + ' FAILED' : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
