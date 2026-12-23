// Point Verification: end-to-end test of sample.html, checked by an independent Python script. AGPL-3.0-or-later
// Usage: node tests/e2e_sample.js                 all runs on the demo data
//        node tests/e2e_sample.js big <map.tif>   only the timing of 500 points on a large class raster
// Needs puppeteer-core, Edge or Chrome, and a Python with numpy, GDAL, pyproj and scipy (tests/sampling_check.py).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = ROOT + '/tests/_shots';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PY = process.env.PV_PYTHON || 'C:/Program Files/ArcGIS/Pro/bin/Python/envs/arcgispro-py3/python.exe';
const TIF = DEMO + '/worldcover_2021_v200_lesvos_demo.tif', GPKG = DEMO + '/worldcover_demo.gpkg', AOI = DEMO + '/aoi_demo.geojson', S2 = DEMO + '/sentinel2_l2a_lesvos_demo.tif';
const SEED = 20261214;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(), lap = (m) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's  ' + m);
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1500, height: 1050 }, protocolTimeout: 600000 });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = [];
  async function openPage(file) {
    const page = await browser.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errs.push(file + ' console: ' + m.text()); });
    page.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    const cdp = await page.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT.replace(/\//g, '\\') });
    await page.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    return page;
  }
  const W = (page, expr, ms) => page.waitForFunction(expr, { timeout: ms || 180000, polling: 100 });
  const E = (page, expr) => page.evaluate(expr);
  const step = async (page, i) => { await page.click('[data-step="' + i + '"]'); await sleep(150); };
  /* type a value into an input of the page and fire its change event, as a user leaving the field does */
  const setVal = async (page, sel, v) => { await page.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v)); await sleep(120); };
  const shot = async (page, name) => { await page.screenshot({ path: OUT + '/' + name + '.png', fullPage: true }); };
  const failing = (page) => E(page, 'PV._smp.checks().filter(c=>c.st==="fail"||c.st==="pend").map(c=>c.g+": "+c.t).join(" | ")');
  async function download(page, button, name) {
    const file = OUT + '/' + name;
    if (fs.existsSync(file)) fs.unlinkSync(file);
    await page.click(button);
    /* up to 30 s: a busy disk can hold a download. The file is there before its last bytes are: its size must stay the same */
    for (let i = 0, size = 0, same = 0; i < 300 && same < 3; i++) { await sleep(100); const n = fs.existsSync(file) ? fs.statSync(file).size : 0; same = n > 0 && n === size ? same + 1 : 0; size = n; }
    return fs.existsSync(file) ? file : null;
  }
  async function downloads(page, tag) {
    const o = await E(page, '({csv:PV.smpState.out.csvName,gj:PV.smpState.out.gjName,json:PV.smpState.out.jsonName,int:PV.smpState.out.intName})');
    const f = { csv: await download(page, '#dcsv', o.csv), gj: await download(page, '#dgj', o.gj), json: await download(page, '#djson', o.json), int: await download(page, '#dint', o.int) };
    check(f.csv && f.gj && f.json && f.int, tag + ': downloaded ' + o.csv + ', ' + o.gj + ', ' + o.json + ', ' + o.int);
    /* the file for interpreters: the same points, ids and coordinates, the group and, for spare points, the order; no class; sorted by id; fingerprint in the record */
    if (f.csv && f.json && f.int) {
      const rec = JSON.parse(fs.readFileSync(f.json, 'utf8')), fh = fs.readFileSync(f.csv, 'utf8').trim().split('\n'), full = fh.slice(1).map((l) => l.split(',')), it = fs.readFileSync(f.int, 'utf8').trim().split('\n');
      /* full: point_id,x,y,crs,stratum_code,stratum_name,backup,order,group */
      const want = new Map(full.map((c) => [c[0], [c[0], c[1], c[2], c[3], c[6], c[8], c[6] === '1' ? c[7] : ''].join(',')]));
      const rows = it.slice(1), ids = rows.map((l) => l.split(',')[0]), main = ids.filter((id) => id[0] === 'P');
      const sorted = main.every((id, i) => i === 0 || main[i - 1] < id) && ids.slice(main.length).every((id) => id[0] === 'B');
      const sha = crypto.createHash('sha256').update(fs.readFileSync(f.int)).digest('hex');
      check(fh[0] === 'point_id,x,y,crs,stratum_code,stratum_name,backup,order,group' && it[0] === 'point_id,x,y,crs,backup,group,order' && rows.length === full.length && rows.every((l) => want.get(l.split(',')[0]) === l) && sorted && rec.points_interpreters && rec.points_interpreters.sha256 === sha && rec.points_interpreters.rows === rows.length,
        tag + ': the interpreters file holds the same ' + rows.length + ' points with id, x, y, crs, backup, group and (spare points only) order, no class, sorted by id, and the record carries its SHA-256');
      /* one opaque group code per stratum (one for the whole map without strata): never a class code or name */
      const strat = rec.design.type === 'stratified-random', gOf = new Map();
      full.forEach((c) => { const k = strat ? c[4] : ''; if (!gOf.has(k)) gOf.set(k, new Set()); gOf.get(k).add(c[8]); });
      const gcodes = Array.from(gOf.values()).map((g) => Array.from(g)[0]), names = new Set(rec.strata.map((t) => String(t.code)).concat(rec.strata.map((t) => t.name)));
      const byClass = Array.from(gOf.keys()).sort((a, b) => a - b).map((k) => Array.from(gOf.get(k))[0]);
      check(Array.from(gOf.values()).every((g) => g.size === 1) && new Set(gcodes).size === gcodes.length && gcodes.every((g) => /^G[A-Z]{3}$/.test(g) && !names.has(g)) && (!strat || byClass.length < 3 || byClass.join() !== byClass.slice().sort().join()),
        tag + ': group codes ' + byClass.join(' ') + ': one per ' + (strat ? 'stratum' : 'sample') + ', random letters, not a class code or name, not in the order of the classes');
      if (strat) {
        /* ids must not follow the classes: the numbers of the first class are not the first numbers */
        const first = full.filter((c) => c[4] === full[0][4] && c[6] === '0').map((c) => +c[0].slice(1)).sort((a, b) => a - b);
        check(first.length < 4 || first[first.length - 1] > first.length, tag + ': point ids do not follow the classes (the ' + first.length + ' points of the first class have numbers up to ' + first[first.length - 1] + ')');
      }
    }
    /* keep a copy per run: the next run of the same map writes the same names */
    const keep = {};
    for (const k of Object.keys(f)) { keep[k] = OUT + '/sample_' + tag + '_' + path.basename(f[k]); fs.writeFileSync(keep[k], fs.readFileSync(f[k])); }
    return keep;
  }
  function python(tag, map, f, aoi) {
    const args = ['-W', 'ignore', ROOT + '/tests/sampling_check.py', '--map', map, '--csv', f.csv, '--geojson', f.gj, '--record', f.json, '--interpreters', f.int, '--json', OUT + '/sample_' + tag + '_check.json'];
    if (aoi) args.push('--aoi', aoi);
    let out = '', ok = true;
    try { out = execFileSync(PY, args, { encoding: 'utf8' }); } catch (e) { ok = false; out = (e.stdout || '') + (e.stderr || ''); }
    const lines = out.split(/\r?\n/).filter(Boolean);
    lines.filter((l) => /FAIL|nearest pair|chi-square|spread of|largest relative|largest difference|eq\. 13|allocation recomputed|p \(1 - p\)|systematic:|group:|spare rule/.test(l)).forEach((l) => console.log('     py' + l));
    check(ok && /ALL CHECKS PASSED/.test(out), tag + ': sampling_check.py, ' + (lines[lines.length - 1] || 'no output'));
  }
  async function draw(page, tag) {
    await step(page, 5);
    await setVal(page, '#seed', SEED);
    const blocked = await failing(page);
    check(!/Map:|Classes:|Design:|Area of interest:/.test(blocked), tag + ': nothing blocks the draw' + (blocked ? ' (' + blocked + ')' : ''));
    await page.click('#draw');
    await W(page, 'PV.smpState.draw.state==="done"||PV.smpState.draw.state==="error"');
    check(await E(page, 'PV.smpState.draw.state') === 'done', tag + ': points drawn in ' + (await E(page, '(PV.smpState.draw.ms/1000).toFixed(2)')) + ' s');
    if (await page.$('#sfew')) { console.log('  note   ' + (await E(page, 'PV.smpState.draw.short.map(s=>s.name+" "+s.got+"/"+s.want).join(", ")')) + ': taking fewer in that class'); await page.click('#sfew'); await W(page, 'PV._smp.exportReady()'); }
    await W(page, 'PV._smp.exportReady()');
  }
  const sameFile = (a, b) => fs.readFileSync(a).equals(fs.readFileSync(b));

  /* ---------- class names from a class list file (step 3), in the formats of the labelling page plus a code column ---------- */
  async function classListPart() {
    const dir = OUT + '/classlist'; fs.mkdirSync(dir, { recursive: true });
    const pg = await openPage('sample.html');
    await (await pg.$('#mfile')).uploadFile(TIF); await W(pg, 'PV.smpState.areaState==="done"');
    await step(pg, 2);
    const codes = await E(pg, 'PV.smpState.classes.map((c) => c.code)');
    const load = async (name, text) => {
      fs.writeFileSync(dir + '/' + name, text);
      await (await pg.$('#clfile')).uploadFile(dir + '/' + name);
      await W(pg, '!!document.getElementById("clmsg") && document.getElementById("clmsg").textContent.indexOf(' + JSON.stringify(name) + ') >= 0', 20000).catch(() => {});
      return E(pg, '({ msg: (document.getElementById("clmsg") || {}).textContent || "", cls: (document.getElementById("clmsg") || {}).className || "", names: PV.smpState.classes.map((c) => c.name), led: PV._smp.checks().filter((c) => c.g === "Classes").map((c) => c.t).join(" | ") })');
    };
    const last = codes[codes.length - 1];
    let r = await load('codes.json', JSON.stringify({ classes: codes.slice(0, -1).map((c, i) => ({ code: +c, name: 'Json ' + c, key: String(i + 1) })).concat([{ code: 999, name: 'Not on the map' }]) }, null, 1));
    check(r.names.slice(0, -1).every((n, i) => n === 'Json ' + codes[i]) && r.names[r.names.length - 1] !== 'Not on the map' && /matched by the code column/.test(r.msg) && /Not on this map, so not used: 999/.test(r.msg) && new RegExp('No name in the list for code ' + last + ':').test(r.msg) && /warn/.test(r.cls),
      'class list JSON with a code column: ' + (codes.length - 1) + ' names set by code; the note names the code not on the map and the map code without a name: "' + r.msg + '"');
    r = await load('codes.csv', 'code,name\n' + codes.map((c) => c + ',Csv ' + c).join('\n') + '\n');
    check(r.names.every((n, i) => n === 'Csv ' + codes[i]) && /Names of \d+ classes from codes\.csv, matched by the code column\.$/.test(r.msg) && !/warn/.test(r.cls), 'class list CSV code,name: every name set, a plain note: "' + r.msg + '"');
    r = await load('nohead.csv', codes.map((c) => c + ',Bare ' + c).join('\n'));
    check(r.names.every((n, i) => n === 'Bare ' + codes[i]) && /by the code column/.test(r.msg), 'class list CSV without a header (code,name lines): every name set');
    r = await load('keys.json', JSON.stringify({ classes: codes.map((c) => ({ name: 'Key ' + c, key: c })) }));
    check(r.names.every((n, i) => n === 'Key ' + codes[i]) && /matched by key \(each key equals a map code\)/.test(r.msg), 'class list with keys equal to the map codes: matched by key');
    r = await load('order.csv', 'name,key\n' + codes.map((c, i) => 'Order ' + i + ',' + String.fromCharCode(97 + i)).join('\n'));
    check(r.names.every((n, i) => n === 'Order ' + i) && /matched by order/.test(r.msg) && /warn/.test(r.cls) && /Class names matched by order/.test(r.led), 'class list as on the labelling page (name,key), as many names as codes: matched by order, with a warning in the note and in the checks');
    r = await load('short.json', JSON.stringify({ classes: [{ name: 'Only' }, { name: 'Two' }] }));
    check(/cannot be matched to the \d+ codes of the map\. Add a code column/.test(r.msg) && r.names.every((n, i) => n === 'Order ' + i), 'two names without codes for ' + codes.length + ' codes: a clear error, the names stay: "' + r.msg + '"');
    r = await load('bad.json', '{"classes": oops}');
    check(/^This JSON file is damaged or cut off\.$/.test(r.msg), 'a broken JSON file: "' + r.msg + '"');
    await setVal(pg, '[data-name="0"]', 'Typed by hand');
    check(await E(pg, 'PV.smpState.classes[0].name === "Typed by hand"'), 'a name typed by hand after loading a list is kept');
    await shot(pg, 'sample_classlist');
    await pg.close();
  }
  if (process.argv[2] === 'classes') {
    await classListPart();
    console.log(errs.length ? 'PAGE ERRORS: ' + errs.join(' || ') : 'no page errors');
    console.log(failures ? failures + ' CHECKS FAILED' : 'ALL CHECKS PASSED');
    await browser.close();
    process.exit(failures || errs.length ? 1 : 0);
  }

  /* ---------- a map with small pixels and overviews (own data): 4 decimals, rounded cell size, class list, Python check ----------
     node tests/e2e_sample.js own <map.tif> <classes.json> <folder for the files> [n] [seed] */
  if (process.argv[2] === 'own') {
    const map = process.argv[3].replace(/\\/g, '/'), cls = process.argv[4].replace(/\\/g, '/'), dest = process.argv[5].replace(/\\/g, '/');
    const nOwn = +(process.argv[6] || 50), seedOwn = +(process.argv[7] || SEED);
    fs.mkdirSync(dest, { recursive: true });
    const page = await openPage('sample.html');
    await (await page.$('#mfile')).uploadFile(map);
    await W(page, 'PV.smpState.areaState==="done"||PV.smpState.areaState==="toolarge"||PV.smpState.areaState==="error"', 600000);
    const info = await E(page, '({ px: PV.smpState.map.R.px, exact: PV.smpState.grid.exact, level: PV.smpState.grid.level, fx: PV.smpState.grid.fx, nd: (Array.from(document.querySelectorAll("#stepBody table.kv tr")).find((r) => /NoData/.test(r.cells[0].textContent)) || { cells: [0, { textContent: "" }] }).cells[1].textContent, small: PV._smp.checks().filter((c) => c.t === "Small patches may be missed").map((c) => c.d)[0] || "" })');
    lap('own map: pixel ' + info.px + ' m, classes on ' + info.level + ' (cell ' + info.fx + ' px), NoData shown as "' + info.nd + '"');
    if (!info.exact) check(/covers \d+ × \d+ pixels\./.test(info.small), 'the cell of the overview is written as whole pixels: "' + (info.small.match(/covers [^.]*\./) || [''])[0] + '"');
    await step(page, 2);
    await (await page.$('#clfile')).uploadFile(cls);
    await W(page, '!!document.getElementById("clmsg")', 20000);
    const cl = await E(page, '({ msg: document.getElementById("clmsg").textContent, names: PV.smpState.classes.map((c) => c.code + "=" + c.name).join(", ") })');
    check(!/cannot|Not on this map|No name/.test(cl.msg), 'class list ' + path.basename(cls) + ': ' + cl.msg + ' (' + cl.names + ')');
    await step(page, 3); await setVal(page, '#ntot', nOwn);
    await step(page, 5); await setVal(page, '#seed', seedOwn);
    await page.click('#draw');
    await W(page, 'PV.smpState.draw.state==="done"||PV.smpState.draw.state==="error"', 600000);
    if (await page.$('#sfew')) { await page.click('#sfew'); }
    await W(page, 'PV._smp.exportReady()', 60000);
    const f = await downloads(page, 'own');
    const rows = fs.readFileSync(f.csv, 'utf8').trim().split('\n').slice(1).map((l) => l.split(','));
    const decs = new Set(rows.map((c) => (c[1].split('.')[1] || '').length));
    check(info.px >= 0.1 || (decs.size === 1 && decs.has(4)), 'x and y written with ' + Array.from(decs).join('/') + ' decimals for a ' + info.px.toFixed(4) + ' m pixel (4 below 10 cm)');
    const notes = JSON.parse(fs.readFileSync(f.json, 'utf8')).notes.join(' ');
    if (!info.exact) check(/one overview cell \(\d+ × \d+ pixels\)/.test(notes), 'record note gives the overview cell in whole pixels: "' + (notes.match(/one overview cell \([^)]*\)/) || [''])[0] + '"');
    for (const k of Object.keys(f)) fs.writeFileSync(dest + '/' + path.basename(f[k]).replace(/^sample_own_/, ''), fs.readFileSync(f[k]));
    python('own', map, f);
    await shot(page, 'sample_own');
    console.log(errs.length ? 'PAGE ERRORS: ' + errs.join(' || ') : 'no page errors');
    console.log(failures ? failures + ' CHECKS FAILED' : 'ALL CHECKS PASSED');
    await browser.close();
    process.exit(failures || errs.length ? 1 : 0);
  }

  /* ------------------------------------------------ scalability only ------------------------------------------------ */
  if (process.argv[2] === 'big') {
    const big = process.argv[3].replace(/\\/g, '/');
    const page = await openPage('sample.html');
    const tA = Date.now();
    await (await page.$('#mfile')).uploadFile(big);
    await W(page, 'PV.smpState.areaState==="done"||PV.smpState.areaState==="toolarge"||PV.smpState.areaState==="error"', 600000);
    lap('big raster: ' + (await E(page, 'PV.smpState.map.R.W+" x "+PV.smpState.map.R.H+" px, "+PV.smpState.map.R.ovr.length+" overviews; classes counted on "+PV.smpState.grid.level+" in "') + ((Date.now() - tA) / 1000).toFixed(1) + ' s'));
    console.log('         ' + await E(page, 'PV.smpState.classes.map(c=>c.code+": "+(100*c.shareAll).toFixed(3)+" %").join(", ")'));
    await step(page, 3);
    await setVal(page, '#ntot', 500);
    console.log('         allocation: ' + await E(page, '(()=>{const P=PV._smp.plan();return P.C.map((c,i)=>c.code+"="+P.nh[i]).join(", ")+" (n="+P.n+", m="+P.m+")"})()'));
    await step(page, 4);
    await setVal(page, '#cmin', process.argv[4] || 0);
    await draw(page, 'big');
    const d = await E(page, '({ms:PV.smpState.draw.ms,n:PV.smpState.draw.nMain,read:PV.smpState.draw.all.read,rej:PV.smpState.draw.all.rejClass,dist:PV.smpState.draw.all.rejDistance,level:PV.smpState.draw.level})');
    lap('big raster: ' + d.n + ' points in ' + (d.ms / 1000).toFixed(2) + ' s; ' + d.read + ' full-resolution reads, ' + d.rej + ' dropped for class (' + (100 * d.rej / Math.max(1, d.read)).toFixed(1) + ' %), ' + d.dist + ' dropped for distance; proposed on ' + d.level);
    const f = await downloads(page, 'big');
    await shot(page, 'sample_big');
    python('big', big, f);
    console.log(errs.length ? 'PAGE ERRORS: ' + errs.join(' || ') : 'no page errors');
    await browser.close();
    process.exit(failures || errs.length ? 1 : 0);
  }

  /* ---------- 0. the formulas against the published example of Olofsson et al. (2014) ---------- */
  let self = '';
  try { self = execFileSync(PY, ['-W', 'ignore', ROOT + '/tests/sampling_check.py', '--selftest'], { encoding: 'utf8' }); } catch (e) { self = (e.stdout || '') + (e.stderr || ''); }
  check(/SELFTEST PASSED/.test(self), 'sampling_check.py --selftest (Olofsson et al. 2014, n = 641)');
  let page = await openPage('sample.html');
  const ex = await E(page, `(()=>{const W=[0.02,0.015,0.32,0.645],U=[0.7,0.6,0.9,0.95],S=PV.sampling;
    return {n:S.sampleSize(W,U,0.01).n, prop:S.allocate({type:'proportional',n:641,W,U}).n, eq:S.allocate({type:'equal',n:641,W,U}).n,
      c100:S.allocate({type:'compromise',n:641,W,U,m:100}).n, c50:S.allocate({type:'compromise',n:641,W,U,m:50}).n, ney:S.allocate({type:'neyman',n:641,W,U}).n,
      se:S.expectedSe(W,U,[100,100,149,292]), m:S.defaultM(641,4), pack:S.packing(1e6,100)};})()`);
  check(ex.n === 641, 'page: Olofsson et al. (2014) eq. 13 gives n = ' + ex.n + ' for their example (paper: 641)');
  check(JSON.stringify(ex.prop) === '[13,10,205,413]', 'page: proportional allocation ' + ex.prop + ' (paper: 13, 10, 205, 413)');
  check(ex.c100[0] === 100 && ex.c100[1] === 100 && ex.c100[2] + ex.c100[3] === 441 && ex.c50.reduce((a, b) => a + b) === 641, 'page: compromise allocation ' + ex.c100 + ' with 100 per rare class, ' + ex.c50 + ' with 50 (paper: 100, 100, 149, 292 and 50, 50, 180, 361)');
  check(ex.ney.reduce((a, b) => a + b) === 641 && ex.eq.reduce((a, b) => a + b) === 641, 'page: Neyman ' + ex.ney + ' and equal ' + ex.eq + ' add up to 641');
  check(Math.round(ex.se * 1000) === 11, 'page: expected standard error of the paper\'s allocation 100, 100, 149, 292 is ' + ex.se.toFixed(4) + ' (paper: about 0.011)');
  check(ex.pack.upper === 116 && ex.pack.typical === 69, 'page: packing estimate for 100 ha at 100 m: at most ' + ex.pack.upper + ', about ' + ex.pack.typical + ' at random');

  /* ---------- 1. raster map in degrees: stratified, compromise, 100 m apart, 1 spare per class ---------- */
  const guideOk = await E(page, '!!document.querySelector(".gbox") && document.querySelectorAll("#stepList .gtag").length===6 && [...document.querySelectorAll("#stepList .gtag")].map(e=>e.textContent).join(",")');
  check(guideOk === 'Required,Optional,Check,Check,Check,Required', 'step list tags: ' + guideOk);
  await shot(page, 'sample_0_empty');
  async function runRaster(pg, tag, map) {
    await (await pg.$('#mfile')).uploadFile(map || TIF);
    await W(pg, 'PV.smpState.areaState==="done"');
    await W(pg, 'PV._smp.mapStatus().overlay');
    await step(pg, 1);
    await pg.click('[data-guide-skip]'); await sleep(150);
    await step(pg, 2); await step(pg, 3);
    await pg.select('#alloc', 'compromise'); await sleep(100);
    await step(pg, 4);
    await setVal(pg, '#cmin', 100); await setVal(pg, '#cbak', 1);
    await draw(pg, tag);
  }
  await (await page.$('#mfile')).uploadFile(TIF);
  await W(page, 'PV.smpState.areaState==="done"');
  await W(page, 'PV._smp.mapStatus().overlay');
  await sleep(1500);
  await shot(page, 'sample_1_map');
  const m1 = await E(page, '({crs:PV.smpState.mapCrs.code,src:PV.smpState.mapCrs.source,n:PV.smpState.classes.length,names:PV.smpState.classes.map(c=>c.name).join("|"),preset:PV.smpState.preset,map:PV._smp.mapStatus()})');
  check(m1.crs === '4326' && m1.n === 8 && /Tree cover\|Shrubland/.test(m1.names) && m1.preset, 'raster map: EPSG:' + m1.crs + ' (' + m1.src + '), ' + m1.n + ' classes named by the WorldCover preset because the file says WorldCover');
  check(m1.map.outline && m1.map.overlay, 'map: outline and class picture shown (' + m1.map.msg + ')');
  /* areas equal those of compare.html (PV.mapclass.rasterAreas) */
  const ar = await E(page, `(async()=>{const S=PV.smpState,A=await PV.mapclass.rasterAreas(S.map,S.mapCrs);let w=0;for(const c of S.classes){w=Math.max(w,Math.abs(c.area-A.byCode[c.code])/A.byCode[c.code]);}return {w,n:Object.keys(A.byCode).length,how:S.areas.how===A.how};})()`);
  check(ar.w < 1e-12 && ar.n === 8 && ar.how, 'class areas equal PV.mapclass.rasterAreas (the compare page): largest relative difference ' + ar.w.toExponential(2));
  /* step 2: optional, skip */
  await step(page, 1);
  check(await E(page, '!!document.querySelector("[data-guide-skip]")'), 'step 2 has a "Skip this step" button');
  await page.click('[data-guide-skip]'); await sleep(200);
  check(await E(page, 'document.querySelector("#stepList li:nth-child(2) button").classList.contains("skipped") && PV._smp.checks().some(c=>c.g==="Skipped")'), 'skipping step 2 marks it in the step list and in the checks');
  await shot(page, 'sample_2_aoi_skipped');
  /* step 3 */
  await step(page, 2);
  await shot(page, 'sample_3_classes');
  check(await E(page, 'document.querySelectorAll("#ctab [data-inc]").length') === 8, 'classes table: 8 rows with code, name, colour, area and share');
  /* step 4: default is stratified + compromise; the formula is shown */
  await step(page, 3);
  const p1 = await E(page, '(()=>{const P=PV._smp.plan();return {type:P.type,alloc:P.alloc,n:P.n,nf:P.size.n,nh:P.nh,m:P.m,se:P.seExp,W:P.W,sum:P.size.sumWS,eq:document.querySelector(".formula .eq").textContent};})()');
  check(p1.type === 'stratified-random' && p1.alloc === 'compromise' && p1.n === p1.nf && p1.m === 50 && Math.min.apply(null, p1.nh) === 50 && p1.nh.reduce((a, b) => a + b) === p1.n, 'design: stratified, compromise, n = ' + p1.n + ' from eq. 13, at least ' + p1.m + ' per class: ' + p1.nh.join(', '));
  check(p1.n === Math.ceil(Math.pow(p1.sum / 0.01, 2) - 1e-9) && p1.eq.includes(String(p1.n)), 'formula shown with its numbers: ' + p1.eq);
  await shot(page, 'sample_4_design');
  /* allocations switch and stay consistent */
  for (const k of ['proportional', 'equal', 'neyman', 'custom', 'compromise']) {
    await page.select('#alloc', k); await sleep(120);
    const q = await E(page, '(()=>{const P=PV._smp.plan();return {nh:P.nh,n:P.n};})()');
    check(q.nh.reduce((a, b) => a + b) === q.n, '  ' + k + ' allocation: ' + q.nh.join(', ') + ' = ' + q.n);
  }
  /* step 5 */
  await step(page, 4);
  check(await E(page, '/Use the pixel size \\(9\\.2\\d m\\)/.test(document.querySelector("#cpx").textContent)'), 'constraints: the pixel size is offered as minimum distance (' + (await E(page, 'document.querySelector("#cpx").textContent')) + ')');
  await setVal(page, '#cmin', 100); await setVal(page, '#cbak', 1);
  const f1 = await E(page, 'PV._smp.feasibility(PV._smp.plan()).map(f=>f.name+": "+f.want+" asked, about "+f.typical).join("; ")');
  console.log('         will they fit: ' + f1);
  check(await E(page, '!!document.querySelector("#ftab") && /expected to fit|fit in/.test(document.querySelector("#stepBody").textContent)'), 'constraints: the table says before drawing which classes may not reach their number');
  await shot(page, 'sample_5_constraints');
  /* step 6 */
  await draw(page, 'raster');
  await W(page, 'PV._smp.mapStatus().points>0');
  await sleep(600);
  await shot(page, 'sample_6_draw');
  const d1 = await E(page, '({n:PV.smpState.draw.nMain,b:PV.smpState.draw.nSpare,short:PV.smpState.draw.short.map(s=>s.name+" "+s.got+"/"+s.want),notes:PV.smpState.out.rec.notes,pts:PV._smp.mapStatus().points,pc:PV.smpState.draw.perClass.map(c=>c.code+":"+c.main+"+"+c.spare).join(" ")})');
  console.log('         drawn: ' + d1.pc + (d1.short.length ? '; short: ' + d1.short.join(', ') : ''));
  check(d1.pts === d1.n + d1.b, 'map: ' + d1.pts + ' points shown, coloured by stratum (' + d1.n + ' main, ' + d1.b + ' spare)');
  check(d1.short.length === 0 || d1.notes.some((n) => /^Only \d+ of \d+ points fit in .* at 100 m apart\./.test(n)), 'a class that cannot reach its number is said in one sentence and recorded: ' + (d1.notes.find((n) => /^Only /.test(n)) || 'none short'));
  const fr = await downloads(page, 'raster');
  /* the printed plan: the sheet on screen is A4 with the print margins as padding (14 mm); "used" is the height from the top
     of the page to the end of the last block plus the bottom margin, so 297 - used is the blank space left at the bottom */
  const planFacts = (pg) => E(pg, '(()=>{const d=document.querySelector("#pframe").contentDocument,sh=d.querySelector(".sheet"),mm=sh.offsetWidth/210,k=Array.from(sh.children);return {t:d.body.innerText,img:!!d.querySelector("img[src=\\"assets/rsgis_logo.png\\"]"),ok:d.querySelector("img").naturalWidth>0,used:(k[k.length-1].getBoundingClientRect().bottom-sh.getBoundingClientRect().top)/mm+14,h1:d.querySelector("h1").textContent,mapRow:d.querySelector("table.kv td+td").textContent,files:Array.from(d.querySelectorAll("table.files tr td:first-child")).map(td=>[td.textContent,td.title])};})()');
  const planPages = async (pg, tag) => {
    const pf = await browser.newPage(); await pf.goto('file:///' + ROOT + '/sample.html'); await pf.setContent(await E(pg, 'PV.smpState.out.html').then((h) => h.replace('<head>', '<head><base href="file:///' + ROOT + '/">')), { waitUntil: 'load' });
    await pf.pdf({ path: OUT + '/' + tag + '.pdf', format: 'A4', printBackground: true, preferCSSPageSize: true });
    const n = (fs.readFileSync(OUT + '/' + tag + '.pdf', 'latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    return { pf, n };
  };
  const plan = await planFacts(page);
  check(/Sampling plan/.test(plan.t) && /10\.1016\/j\.rse\.2014\.02\.015/.test(plan.t) && /10\.1080\/01431160903131000/.test(plan.t) && /Seed/.test(plan.t) && /CC BY 4\.0/.test(plan.t) && plan.img && plan.ok, 'sampling plan: design, formula, seed, both references, the map licence and the group logo');
  check(plan.used <= 280, 'sampling plan fits one A4 page with a visible bottom margin (' + plan.used.toFixed(1) + ' mm of 297 used, at most 280)');
  await page.pdf({ path: OUT + '/sample_plan_page.pdf', format: 'A4' }).catch(() => {});
  const { pf, n: pdfPages } = await planPages(page, 'sample_plan');
  check(pdfPages === 1, 'sampling plan prints on ' + pdfPages + ' page');
  await pf.setViewport({ width: 900, height: 1250 }); await pf.screenshot({ path: OUT + '/sample_plan.png', fullPage: true }); await pf.close();
  python('raster', TIF, fr);
  /* the same seed and inputs in a fresh page give the same bytes */
  const page2 = await openPage('sample.html');
  await runRaster(page2, 'raster again');
  const fr2 = await downloads(page2, 'raster2');
  check(sameFile(fr.csv, fr2.csv) && sameFile(fr.gj, fr2.gj) && sameFile(fr.int, fr2.int), 'same seed, same inputs, fresh page: CSV, GeoJSON and the interpreters file (with its group codes) are byte-identical');
  const strip = (f) => { const o = JSON.parse(fs.readFileSync(f, 'utf8')); delete o.created_utc; return JSON.stringify(o); };
  check(strip(fr.json) === strip(fr2.json), 'the sampling record is identical except for created_utc');
  await setVal(page2, '#seed', SEED + 1); await page2.click('#draw'); await W(page2, 'PV.smpState.draw.state==="done"&&PV.smpState.draw.seed===' + (SEED + 1));
  check(await E(page2, 'PV.smpState.out.csv') !== fs.readFileSync(fr.csv, 'utf8'), 'another seed gives other points');
  const g1 = new Set(fs.readFileSync(fr.int, 'utf8').trim().split('\n').slice(1).map((l) => l.split(',')[5])), g2 = new Set(await E(page2, 'PV.smpState.draw.pts.map(p=>p.group)'));
  check(Array.from(g2).every((g) => !g1.has(g)), 'another seed gives other group codes (' + Array.from(g1).slice(0, 3).join(' ') + ' … against ' + Array.from(g2).slice(0, 3).join(' ') + ' …)');
  await page2.close();

  /* ---------- 1b. the printed plan with 10 classes and a file name of 120 characters ---------- */
  {
    /* the demo map with classes 10 and 80 split in two (11 and 81 in the east half), saved under a long name */
    const LONG = OUT + '/' + 'lesvos_worldcover_2021_v200_ten_classes_with_a_deliberately_long_file_name_to_test_the_printed_sampling_plan_page_v2.tif';
    execFileSync(PY, ['-W', 'ignore', '-c', [
      'import sys', 'from osgeo import gdal', 'src = gdal.Open(sys.argv[1])', 'a = src.GetRasterBand(1).ReadAsArray()', 'h, w = a.shape', 'e = a[:, w // 2:]', 'e[e == 10] = 11', 'e[e == 80] = 81',
      'dst = gdal.GetDriverByName("GTiff").Create(sys.argv[2], w, h, 1, gdal.GDT_Byte, ["COMPRESS=DEFLATE"])', 'dst.SetGeoTransform(src.GetGeoTransform())', 'dst.SetProjection(src.GetProjection())',
      'dst.GetRasterBand(1).WriteArray(a)', 'dst.GetRasterBand(1).SetNoDataValue(0)', 'dst = None'
    ].join('\n'), TIF, LONG]);
    const name = path.basename(LONG), pl = await openPage('sample.html');
    await runRaster(pl, 'plan, 10 classes', LONG);
    const nc = await E(pl, 'PV.smpState.classes.length'), lp = await planFacts(pl);
    const { pf: lf, n: lpages } = await planPages(pl, 'sample_plan_long');
    await lf.setViewport({ width: 900, height: 1250 }); await lf.screenshot({ path: OUT + '/sample_plan_long.png', fullPage: true }); await lf.close();
    check(name.length === 120 && nc === 10 && lpages === 1 && lp.used <= 287, 'sampling plan with ' + nc + ' classes and a file name of ' + name.length + ' characters prints on ' + lpages + ' page (' + lp.used.toFixed(1) + ' mm of 297 used, at most 287)');
    check(lp.h1.length <= 64 && lp.h1.includes('…') && lp.mapRow.startsWith(name + ',') && lp.files.every(([t, full]) => t.length <= 60 && full.length >= t.length && (t === full || t.includes('…'))) && lp.files.some(([t]) => t.includes('…')) && /Long file names are shortened in this table \(…\)\. The sampling record holds them in full\./.test(lp.t),
      'a long name is shortened in the title (' + lp.h1.length + ' characters) and in the files table, says so, and stays in full in the "Classified map" row');
    check(!plan.t.includes('…') && !/Long file names are shortened/.test(plan.t), 'the demo names (' + TIF.split('/').pop().length + ' characters) are printed in full');
    await pl.close(); fs.unlinkSync(LONG);
  }

  /* ---------- 2. polygon map (EPSG:32635): simple random ---------- */
  page = await openPage('sample.html');
  await (await page.$('#mfile')).uploadFile(GPKG);
  await W(page, 'PV.smpState.areaState==="done"');
  const m2 = await E(page, '({crs:PV.smpState.mapCrs.code,field:PV.smpState.map.classField,n:PV.smpState.classes.length,src:PV.smpState.areas.source})');
  check(m2.crs === '32635' && m2.field === 'class_code' && m2.n === 8, 'polygon map: EPSG:' + m2.crs + ', class field "' + m2.field + '", ' + m2.n + ' classes, ' + m2.src);
  const av = await E(page, `(()=>{const S=PV.smpState,A=PV.mapclass.vectorAreas(S.map,S.mapCrs);let w=0;for(const c of S.classes)w=Math.max(w,Math.abs(c.area-A.byCode[c.code])/A.byCode[c.code]);return w;})()`);
  check(av < 1e-12, 'class areas equal PV.mapclass.vectorAreas (the compare page)');
  await step(page, 3);
  await page.click('input[name="dtype"][value="simple-random"]'); await sleep(150);
  const p2 = await E(page, '(()=>{const P=PV._smp.plan();return {n:P.n,p:P.size.p,eq:document.querySelector(".formula .eq").textContent};})()');
  check(p2.n === Math.ceil(p2.p * (1 - p2.p) / 1e-4 - 1e-9), 'simple random: n = p (1 - p) / S² = ' + p2.n + ' (' + p2.eq + ')');
  await setVal(page, '#ntot', 300);
  await step(page, 4);
  const srd = await E(page, '({total:PV._smp.sparePlan(PV._smp.plan()).total, pct:document.getElementById("cpct").value, mode:document.querySelector("input[name=cspm]:checked").value, note:document.getElementById("cspnote").textContent})');
  check(srd.total === 30 && srd.pct === '10' && srd.mode === 'percent' && /^30 spare points, from the whole map\./.test(srd.note), 'simple random: by default 10 % of n = 300 gives 30 spare points from the whole map (one group)');
  await setVal(page, '#cmin', 30); await setVal(page, '#cbak', 20);
  await draw(page, 'polygons');
  await W(page, 'PV._smp.mapStatus().points>0'); await sleep(800);
  await shot(page, 'sample_7_polygons');
  check(await E(page, 'PV.smpState.draw.nMain===300&&PV.smpState.draw.nSpare===20&&PV._smp.mapStatus().overlay'), 'simple random on polygons: 300 points and 20 spare, polygons drawn in class colours');
  const fv = await downloads(page, 'polygons');
  python('polygons', GPKG, fv);
  /* many points, so that the independent check can tell whether they are spread like the areas:
     points per class against class areas, and points per polygon against polygon areas within one class */
  await step(page, 3); await setVal(page, '#ntot', 6000);
  await step(page, 4); await setVal(page, '#cmin', 0); await setVal(page, '#cbak', 0);
  await draw(page, 'polygons, 6000 points');
  python('polygons_6000', GPKG, await downloads(page, 'polygons_6000'));
  await step(page, 3);
  await page.click('input[name="dtype"][value="stratified-random"]'); await sleep(150);
  await page.select('#alloc', 'equal'); await sleep(120);
  await setVal(page, '#ntot', 6400);
  await draw(page, 'polygons, stratified equal');
  check(await E(page, 'PV.smpState.draw.perClass.every(c=>c.main===800)'), 'stratified equal on polygons: 800 points in each of the 8 classes');
  python('polygons_equal', GPKG, await downloads(page, 'polygons_equal'));
  await page.close();

  /* ---------- 3. raster with an area of interest, an edge buffer and proportional allocation ---------- */
  page = await openPage('sample.html');
  await (await page.$('#mfile')).uploadFile(TIF);
  await W(page, 'PV.smpState.areaState==="done"');
  const before = await E(page, 'PV.smpState.classes.reduce((a,c)=>a+c.area,0)');
  await step(page, 1);
  await (await page.$('#afile')).uploadFile(AOI);
  await W(page, 'PV.smpState.aoi&&PV.smpState.areaState==="done"');
  await W(page, 'PV._smp.mapStatus().aoi');
  const m3 = await E(page, '({a:PV.smpState.classes.reduce((a,c)=>a+c.area,0),src:PV.smpState.areas.source,crs:PV.smpState.aoi.crs.code})');
  check(m3.a < before && m3.a > 0.2 * before && /inside the area of interest/.test(m3.src), 'area of interest: ' + (m3.a / 1e4).toFixed(0) + ' of ' + (before / 1e4).toFixed(0) + ' ha, ' + m3.src);
  await sleep(800); await shot(page, 'sample_8_aoi');
  await step(page, 2);
  /* leave out the smallest class, as a user would for a NoData-like code */
  const last = await E(page, 'PV.smpState.classes.length-1');
  await page.click('[data-inc="' + last + '"]'); await sleep(150);
  check(await E(page, 'PV._smp.plan().C.length') === last, 'a class can be left out of the sample');
  await step(page, 3);
  await page.select('#alloc', 'proportional'); await sleep(120);
  await setVal(page, '#ntot', 400);
  await step(page, 4); await setVal(page, '#cedge', 150);
  const ui = await E(page, '({pct:document.getElementById("cpct").value, mode:document.querySelector("input[name=cspm]:checked").value, note:document.getElementById("cspnote").textContent})');
  check(ui.pct === '10' && ui.mode === 'percent' && /Unclear/.test(ui.note) && /more accurate than it is/.test(ui.note), 'constraints: by default 10 % of the planned points of each class, at least 1; the step says they replace only points labelled Unclear, and why');
  await draw(page, 'aoi');
  await sleep(600); await shot(page, 'sample_9_aoi_draw');
  const fa = await downloads(page, 'aoi');
  {
    const ra = JSON.parse(fs.readFileSync(fa.json, 'utf8')), d = ra.design, rule = d.spare_rule;
    const per = ra.strata.map((t) => t.code + ': ' + t.n_planned + ' + ' + t.n_spare_planned);
    check(rule && rule.mode === 'percent' && rule.percent === 10 && rule.min_per_class === 1 && d.backups_per_class === null && ra.strata.every((t) => t.n_spare_planned === Math.max(1, Math.ceil(t.n_planned / 10 - 1e-9)) && t.n_backup <= t.n_spare_planned) && d.n_spare_planned === ra.strata.reduce((a, t) => a + t.n_spare_planned, 0),
      'record: spare_rule {percent 10, min_per_class 1}, backups_per_class null, spare points per class ' + per.join(', '));
    const ph = await E(page, 'PV.smpState.out.html');
    check(/spare points 10 % of the planned points of each class, at least 1 \(\d+ in total\), for Unclear points only/.test(ph), 'sampling plan: the spare rule and what the spare points are for');
  }
  python('aoi', TIF, fa, AOI);
  /* undo: removing the area of interest brings the whole map back */
  await step(page, 1); await page.click('#arem'); await W(page, '!PV.smpState.aoi&&PV.smpState.areaState==="done"');
  check(Math.abs(await E(page, 'PV.smpState.classes.reduce((a,c)=>a+c.area,0)') - before) < 1e-6 * before && await E(page, 'PV.smpState.draw.state') === 'idle', 'removing the area of interest restores the areas and clears the drawn points');
  await page.close();

  /* ---------- 4. systematic on the raster ---------- */
  page = await openPage('sample.html');
  await (await page.$('#mfile')).uploadFile(TIF);
  await W(page, 'PV.smpState.areaState==="done"');
  /* the choices offered before drawing when a class cannot hold its points */
  await step(page, 4); await setVal(page, '#cmin', 100); await setVal(page, '#cbak', 1);
  const offer = await E(page, '[...document.querySelectorAll("#ffew,#fdist,#fscale")].map(b=>b.textContent).join(" | ")');
  check(/Take fewer in th/.test(offer) && /Scale all classes down to \d+ %/.test(offer), 'before drawing, the choices are offered: ' + offer);
  await page.click('#ffew'); await sleep(200);
  const few = await E(page, '(()=>{const P=PV._smp.plan();return {alloc:P.alloc,nh:P.nh,tight:PV._smp.feasibility(P).filter(f=>f.want>Math.min(f.typical,f.cells==null?Infinity:f.cells)).length,note:PV.smpState.carry[0]};})()');
  check(few.alloc === 'custom' && few.tight === 0 && /^Fewer points were planned/.test(few.note), '"Take fewer in those classes only" lowers only those classes: ' + few.nh.join(', '));
  await draw(page, 'fewer');
  const fw = await E(page, '({short:PV.smpState.draw.short.length,notes:PV.smpState.out.rec.notes.filter(n=>/^Fewer points were planned/.test(n)).length,alloc:PV.smpState.out.rec.design.allocation})');
  check(fw.notes === 1 && fw.alloc === 'custom', 'the choice is written in the notes of the record (classes short after the draw: ' + fw.short + ')');
  const ff = await downloads(page, 'fewer');
  python('fewer', TIF, ff);
  await step(page, 0);
  /* changing the coordinate system is possible and is undone */
  await page.click('[data-chg="m1"]'); await page.type('#in-m1', 'EPSG:4258'); await page.click('#ap-m1');
  await W(page, 'PV.smpState.mapCrs.code==="4258"&&PV.smpState.areaState==="done"');
  check(await E(page, 'PV.smpState.mapCrs.source') === 'set by you', 'coordinate system can be changed (EPSG:4258, set by you)');
  await page.click('[data-chg="m1"]'); await page.type('#in-m1', '4326'); await page.click('#ap-m1');
  await W(page, 'PV.smpState.mapCrs.code==="4326"&&PV.smpState.areaState==="done"');
  await step(page, 3);
  await page.click('input[name="dtype"][value="systematic"]'); await sleep(150);
  await setVal(page, '#ntot', 250);
  await draw(page, 'systematic');
  await sleep(600); await shot(page, 'sample_10_systematic');
  const fs4 = await downloads(page, 'systematic');
  console.log('         systematic: ' + await E(page, 'PV.smpState.draw.nMain+" points for 250 asked, spacing "+PV.smpState.draw.P.spacing.toFixed(1)+" m"'));
  python('systematic', TIF, fs4);
  await page.close();

  /* ---------- 5. the points files open in index.html step 3 as they are ---------- */
  async function inLabel(file, tag, expectCrs, spares) {
    const pg = await openPage('index.html');
    await pg.click('#pathCoord');
    await (await pg.$('#rfile')).uploadFile(S2); await W(pg, 'PV.state.R');
    await pg.click('[data-step="2"]'); await sleep(150);
    await (await pg.$('#pfile')).uploadFile(file); await W(pg, 'PV.state.built');
    /* nothing is set or confirmed by hand: the file states its coordinate system */
    check(!(await pg.$('#pconf')), tag + ': no coordinate system to confirm (' + await E(pg, 'PV.state.pointsCrs&&PV.state.pointsCrs.source') + ')');
    const rows = fs.readFileSync(fr.csv, 'utf8').trim().split('\n').length - 1;
    const n = file === fv.csv ? 320 : rows;
    const st = await E(pg, '({n:PV.state.built.pts.length,crs:PV.state.pointsCrs&&PV.state.pointsCrs.code,conf:PV.state.crsConfirmed,id:PV.state.P.idField,fmt:PV.state.P.format})');
    check(st.n === n && st.crs === expectCrs && st.conf && st.id === 'point_id', tag + ': ' + st.n + ' points read (' + st.fmt + '), id field ' + st.id + ', EPSG:' + st.crs);
    await pg.click('[data-step="3"]'); await W(pg, 'PV.state.check.state==="done"');
    const io = await E(pg, '({i:PV.state.check.inside.length,o:PV.state.check.out.length})');
    check(io.i + io.o === n && io.i >= 0.85 * n, tag + ': ' + io.i + ' of ' + n + ' points fall on the Sentinel-2 demo raster (the WorldCover demo reaches a little further than it)');
    if (spares) {
      /* spare points (backup = 1) replace unclear points by default: the file has a group column; the record says so */
      await pg.click('[data-step="2"]'); await sleep(150);
      const sp = await E(pg, '({n:PV._test.spareIds().size,sel:document.getElementById("pspare").value,set:PV._test.labelSet().length,inside:PV.state.check.inside.filter((q)=>!PV._test.spareIds().has(q.id)).length,led:document.getElementById("checkList").innerText,proj:PV._test.projectObject().points.spares,group:PV.points.groupField(PV.state.P.fields)})');
      check(sp.n === spares && sp.sel === 'replace' && sp.group === 'group' && sp.set === sp.inside && sp.set < io.i && /spare points in the file/.test(sp.led) && /Used only to replace points labelled Unclear/.test(sp.led) && sp.proj === 'replace unclear', tag + ': ' + sp.n + ' spare points found, kept to replace unclear points by default (group column), ' + sp.set + ' points to label');
      await pg.select('#pspare', 'label'); await sleep(150);
      const sp2 = await E(pg, '({set:PV._test.labelSet().length,led:document.getElementById("checkList").innerText,proj:PV._test.projectObject().points.spares})');
      check(sp2.set === io.i && /Labelled like the other points/.test(sp2.led) && sp2.proj === 'labelled', tag + ': with "Label the spare points too" all ' + sp2.set + ' points on the raster are labelled');
      await pg.select('#pspare', 'out'); await sleep(150);
      const sp3 = await E(pg, '({set:PV._test.labelSet().length,led:document.getElementById("checkList").innerText,proj:PV._test.projectObject().points.spares})');
      check(sp3.set === sp.set && /Left out of labelling/.test(sp3.led) && sp3.proj === 'left out', tag + ': with "Leave them out" the ' + sp.n + ' spare points are left out');
    }
    await pg.screenshot({ path: OUT + '/sample_in_label_' + tag.replace(/\W+/g, '_') + '.png' });
    await pg.close();
  }
  const nSpare = JSON.parse(fs.readFileSync(fr.json, 'utf8')).strata.reduce((a, s) => a + s.n_backup, 0);
  await inLabel(fr.gj, 'GeoJSON from the raster map', '4326', nSpare);
  await inLabel(fr.csv, 'CSV from the raster map, crs column EPSG:4326', '4326', nSpare);
  await inLabel(fr.int, 'interpreters CSV from the raster map, crs column EPSG:4326', '4326', nSpare);
  await inLabel(fv.csv, 'CSV from the polygon map, crs column EPSG:32635', '32635');

  await classListPart();

  /* a multiband image given as the classified map is refused, and the draw stays locked */
  {
    const pg = await openPage('sample.html');
    await (await pg.$('#mfile')).uploadFile(S2); await W(pg, 'PV.smpState.map');
    const im = await E(pg, '({led:PV._smp.checks().filter((c)=>c.st==="fail").map((c)=>c.t+" | "+c.d).join(" || "),block:PV._smp.blocking().length})');
    check(/This looks like an image, not a classified map \| 7 bands of decimal values/.test(im.led) && im.block > 0, 'an image given as the map: ' + im.led);
    await pg.close();
  }

  console.log(errs.length ? 'PAGE ERRORS: ' + errs.join(' || ') : 'no page errors');
  check(!errs.length, 'no page errors');
  console.log(failures ? failures + ' CHECKS FAILED' : 'ALL CHECKS PASSED');
  await browser.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
