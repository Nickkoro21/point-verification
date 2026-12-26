// Point Verification: compare.html from the draft through Resolve disagreements and back to the report. AGPL-3.0-or-later
// Usage: node tests/e2e_compare_resolve.js      (needs puppeteer-core and Edge or Chrome; the assistant is mocked, no key, no network)
//   1  the sampling design stays as it was set (by hand and by the assistant) through Resolve and back, also after a reload,
//      and with a sampling record; the map class and the confirmed mapping stay when only the decided labels came in
//   2  a second click of a double click and the arrow keys change no design and confirm no mapping, also when the step stays
//   3  Resolve with the demo records shows the points; with records that hold no views it makes default views and says so;
//      with nothing to go by it names what is missing
//   4  the button "AI second look (blind)"
//   5  what the page says: the open checks have a button of their step, step 6 names its design and what Download all gives
const fs = require('fs');
const T = require('./assistant_mock.js');
const { E, W, sleep } = T, D = T.DEMO, DIR = T.dir('compare_resolve'), c = T.counter(), check = c.check;
const MAP = D + '/worldcover_2021_v200_lesvos_demo.tif', IMAGE = D + '/sentinel2_l2a_lesvos_demo.tif';
const LAB = ['A', 'B'].map((k) => D + '/synthetic_labels_interp-' + k + '.csv'), REC = ['A', 'B'].map((k) => D + '/synthetic_record_interp-' + k + '.json');
const design = (p) => E(p, 'PV.cmpState.design + " " + PV.cmpState.designFrom'), at = (p) => E(p, 'PV.cmpState.step + 1');
const step = async (p, i) => { await p.click('#stepList [data-step="' + (i - 1) + '"]'); await sleep(200); };
const open = async (b, m) => { const p = await b.newPage(); await m.attach(p); await p.goto(T.url('compare.html')); await sleep(300); return p; };
const add = async (p, files, n) => { await (await p.$('#lfile')).uploadFile(...files); await W(p, 'PV.cmpState.labels.length===' + n); await sleep(200); };
async function toStep5(p, files) {
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, 'PV.cmpState.map && !PV.cmpState.mapBusy'); await step(p, 2); await add(p, files || LAB.concat(REC), 2);
  await step(p, 3); await W(p, 'PV.cmpState.sample.state==="done"'); await step(p, 4); await p.click('#confirmMap'); await sleep(100); await step(p, 5);
}
const report = async (p) => { await step(p, 6); const bad = await E(p, 'Array.from(document.querySelectorAll("ul.open li")).map((e) => e.innerText).join(" | ")'); if (bad) throw new Error('the report is locked: ' + bad); await W(p, 'PV.cmpState.html', 60000); return E(p, '({ design: PV.cmpState.model.design.label, oa: PV.cmpState.model.interpreters.map((I) => (100 * I.est.overall.est).toFixed(1)).join() })'); };
/* four decisions by hand, then "Use the decided labels in this comparison" */
async function resolve(p) {
  await step(p, 2); await p.click('[data-resolve]'); await W(p, 'document.querySelector("#s-resolve.on")'); await p.$eval('#rsAdj', (e) => { e.value = ''; }); await p.type('#rsAdj', 'decider-01');
  for (let i = 0; i < 4; i++) await E(p, (i) => { const b = document.querySelectorAll('.rscard')[i].querySelector('[data-dec]:not(.sel)'); b.click(); }, i);
  await p.click('#rsUse'); await W(p, 'PV.cmpState.labels.length===3 && !document.querySelector("#s-resolve.on")'); await sleep(300);
}
/* a double click as the browser sends it: the second press carries the count 2, also when the page was drawn again in between */
const twice = async (p, x) => { await p.mouse.click(x.x, x.y); await sleep(80); await p.mouse.down({ clickCount: 2 }); await p.mouse.up({ clickCount: 2 }); };
const where = (p, q) => p.$eval(q, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });

(async () => {
  const b = await T.launch({ width: 1500, height: 1000 }), m = T.mock();
  /* a double click that goes wrong can land on a download button of step 6: whatever is saved stays in the folder of this test */
  const DL = DIR + '/dl'; fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  await (await b.target().createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\') });

  console.log('1. the design through Resolve and back');
  let p = await open(b, m); await T.connect(p); await toStep5(p);
  const r = await T.turn(p, m, [T.use('set_fields', { changes: [{ id: 'design.kind', value: 'srs' }] })], []);
  check(r.went && await design(p) === 'srs user', 'the assistant sets "Simple random, or unknown": ' + await design(p));
  const d1 = await report(p); check(d1.design === 'Simple random or unknown' || /^Simple random/.test(d1.design), 'the draft says ' + d1.design + ' (' + d1.oa + ')');
  await resolve(p);
  const s1 = await E(p, '({ d: PV.cmpState.design, s: PV.cmpState.sample.state, c: PV.cmpState.mappingConfirmed, open: PV._cmp.blocking() })');
  check(s1.d === 'srs' && s1.s === 'done' && s1.c && !s1.open, 'with the decided labels in, the design, the map class at the points and the confirmed mapping are as before: ' + JSON.stringify(s1));
  const d2 = await report(p); check(d2.design === d1.design && d2.oa.startsWith(d1.oa + ','), 'the report opens at once with the same design: ' + d2.design + ' (' + d2.oa + ')');
  /* the same way once more through every step, pressing the option that is chosen already */
  for (const i of [3, 4]) { await step(p, i); await p.click('#fw'); await sleep(200); }
  check(await at(p) === 5 && await design(p) === 'srs user', 'through steps 3 and 4 to step 5: ' + await design(p));
  await p.click('#dsrs'); await sleep(100); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowRight'); await sleep(300);
  check(await design(p) === 'srs user' && await E(p, 'document.activeElement === document.body'), 'pressing the chosen option and then the arrow keys leaves the design as it is: ' + await design(p));
  await p.click('.dopt.sel b'); await sleep(100); await p.keyboard.press('ArrowDown'); await sleep(200);
  check(await design(p) === 'srs user', 'the same with a press on its words');
  const d3 = await report(p); check(d3.design === d1.design && d3.oa === d2.oa, 'the final report: ' + d3.design + ' (' + d3.oa + ')');
  check(/Sampling design of this report: Simple random, or unknown, as chosen in step 5\./.test(await E(p, 'document.getElementById("rdesign").innerText')), 'step 6 names the design of the report');
  /* the keyboard alone */
  await step(p, 5); await p.focus('#dsrs'); await p.keyboard.press('ArrowDown'); await sleep(100);
  const k1 = await design(p), f1 = await E(p, 'document.activeElement.id'); await p.keyboard.press('Space'); await W(p, 'PV.cmpState.areasState==="done"'); await sleep(200);
  check(k1 === 'srs user' && f1 === 'dstrat' && await design(p) === 'strat user', 'with the keyboard the arrow keys move and Space chooses');
  check(/The sampling design is now "Stratified random by map class"\. It was "Simple random, or unknown"\./.test(await E(p, 'document.getElementById("toast").textContent')), 'a design that replaces another one is said in a message');
  await p.click('#dsrs'); await sleep(200);
  /* a reload with the decided labels: they are kept in the browser, the files are chosen again */
  await E(p, 'PV._cmp.saveSession()'); await p.reload(); await sleep(400); await p.click('#sessGo'); await sleep(300);
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, 'PV._cmp.SES.resume && PV._cmp.SES.resume.got.map'); await sleep(200); await (await p.$('#lfile')).uploadFile(...LAB, ...REC); await W(p, '!PV._cmp.SES.resume && PV.cmpState.labels.length===3'); await sleep(300);
  check(await design(p) === 'srs user' && await E(p, 'PV.cmpState.mappingConfirmed'), 'a continued session has the design and the confirmation: ' + await design(p));
  /* other points: read again by itself, and a changed mapping is confirmed again */
  const few = DIR + '/other_labels_interp-C.csv', csv = fs.readFileSync(LAB[0], 'utf8').trim().split(/\r?\n/);
  fs.writeFileSync(few, [csv[0]].concat(csv.slice(1).map((l, i) => l.replace(/,interp-A,/, ',interp-C,').replace(/^D(\d+)/, i ? 'D$1' : 'X$1'))).join('\r\n') + '\r\n');
  await step(p, 2); await add(p, [few], 4); await W(p, 'PV.cmpState.sample.state==="done"');
  check(await E(p, 'PV.cmpState.sample.pts.length === 61 && PV.cmpState.mappingConfirmed') && await design(p) === 'srs user', 'labels with another point: the map is read again by itself, the same mapping stays confirmed');
  const odd = DIR + '/odd_labels_interp-D.csv'; fs.writeFileSync(odd, [csv[0]].concat(csv.slice(1).map((l) => l.replace(/,interp-A,/, ',interp-D,').replace(/,Water,/, ',Sea,'))).join('\r\n') + '\r\n');
  await add(p, [odd], 5); check(await E(p, 'PV.cmpState.sample.state==="done" && !PV.cmpState.mappingConfirmed'), 'labels with a class that was not there: the mapping has to be confirmed again');
  await step(p, 6); const li = await E(p, 'Array.from(document.querySelectorAll("ul.open li")).map((e) => e.innerText)');
  check(li.length > 0 && li.every((t) => /Open step \d$/.test(t)) && li.some((t) => /Confirm the class mapping Open step 4$/.test(t)), 'the open checks have a button each: ' + li.join(' | '));
  await E(p, 'Array.from(document.querySelectorAll("ul.open li")).find((e) => /Confirm the class mapping/.test(e.innerText)).querySelector("button").setAttribute("id", "t1")'); await p.click('#t1'); await sleep(200);
  check(await at(p) === 4 && !(await p.$('#mapOk')), 'the button opens step 4, which does not say that the mapping is confirmed');
  await p.click('#confirmMap'); await sleep(200); check(/You have confirmed this mapping/.test(await E(p, 'document.getElementById("mapOk").innerText')) && await E(p, 'document.getElementById("mapOk").getBoundingClientRect().bottom < innerHeight'), 'once confirmed, step 4 says so at the top');
  await p.screenshot({ path: DIR + '/step4_confirmed.png' });
  /* more files while the map is still read for the ones before, and another map while a confirmation waits for that reading */
  const slow = (p) => E(p, '(() => { const o = PV.mapclass.sampleRaster; PV.mapclass.sampleRaster = async (...a) => { await new Promise((r) => setTimeout(r, 1200)); return o(...a); }; })()');
  const more = (id) => { const f = DIR + '/more_labels_' + id + '.csv'; fs.writeFileSync(f, [csv[0]].concat(csv.slice(1).map((l, i) => l.replace(/,interp-A,/, ',' + id + ',').replace(/^D(\d+)/, i ? 'D$1' : id + '$1'))).join('\r\n') + '\r\n'); return f; };
  await slow(p); await step(p, 2); await (await p.$('#lfile')).uploadFile(more('interp-E')); await W(p, 'PV.cmpState.labels.length===6');
  const mid = await E(p, 'PV.cmpState.sample.state'); await (await p.$('#lfile')).uploadFile(more('interp-F')); await W(p, 'PV.cmpState.labels.length===7'); await sleep(3000);
  check(mid === 'running' && await E(p, 'PV.cmpState.sample.state==="done" && PV.cmpState.sample.pts.length===63 && PV.cmpState.mappingConfirmed'), 'a file that comes while the map is read: read again for all points, the mapping stays confirmed');
  await (await p.$('#lfile')).uploadFile(more('interp-G')); await W(p, 'PV.cmpState.labels.length===8 && PV.cmpState.sample.state==="running"'); await step(p, 1);
  const other = DIR + '/another_worldcover_map.tif'; fs.writeFileSync(other, fs.readFileSync(MAP)); await (await p.$('#mfile')).uploadFile(other); await W(p, 'PV.cmpState.map.name==="another_worldcover_map.tif" && !PV.cmpState.mapBusy'); await sleep(200); await step(p, 3); await W(p, 'PV.cmpState.sample.state==="done"');
  check(await E(p, '!PV.cmpState.mappingConfirmed'), 'another map opened meanwhile has to be confirmed itself'); await p.close();
  /* with a sampling record the design comes from it and stays */
  const F = await b.newPage(); await m.attach(F); await F.goto(T.url('compare.html')); await sleep(300); await toStep5(F);
  const codes = await E(F, 'Array.from(new Set(PV.cmpState.sample.pts.filter((x) => x.status === "ok").map((x) => x.code)))'), rec = DIR + '/made_up_sampling.json';
  fs.writeFileSync(rec, JSON.stringify({ kind: 'point-verification-sampling', version: 1, app: 'Point Verification', app_version: '0', seed: 7, map: { name: 'worldcover_2021_v200_lesvos_demo.tif', sha256: await E(F, 'PV.cmpState.map.sha256') },
    design: { type: 'stratified-random', allocation: 'equal', n_total: 60 }, area_source: 'exact', strata: codes.map((k) => ({ code: k, area_m2: 1e6 })) }));
  await F.click('#dsrs'); await step(F, 2); await (await F.$('#lfile')).uploadFile(rec); await W(F, 'PV.cmpState.sampling'); await sleep(200); const q1 = await design(F);
  await step(F, 4); if (!(await E(F, 'PV.cmpState.mappingConfirmed'))) await F.click('#confirmMap'); await resolve(F); const q2 = await design(F), rq = await report(F);
  check(q1 === 'strat record' && q2 === q1 && /^Stratified/.test(rq.design) && /set from the sampling record in step 5/.test(await E(F, 'document.getElementById("rdesign").innerText')), 'a sampling record sets the design, and it stays through Resolve: ' + q2 + ', ' + rq.design);
  await F.close();

  console.log('2. a double click on Continue');
  for (const [w, h] of [[1366, 700], [1366, 650], [2000, 1050]]) {
    p = await b.newPage(); await p.setViewport({ width: w, height: h }); await m.attach(p); await p.goto(T.url('compare.html')); await sleep(300); await toStep5(p); await p.click('#dsrs'); await sleep(150);
    let far = 0, wrong = [];
    for (const from of [3, 4, 5]) for (let up = 0; up <= 600; up += 60) {
      await E(p, (i) => { const S = PV.cmpState; S.design = 'srs'; S.mappingConfirmed = i !== 3; PV._cmp.goStep(i - 1); }, from); await sleep(60);
      await E(p, (u) => scrollTo(0, document.documentElement.scrollHeight - innerHeight - u), up); await sleep(40);
      const x = await where(p, '#fw'); if (x.y > h - 4 || x.y < 60) continue;
      await twice(p, x); await sleep(120); far++;
      const s = await E(p, '({ at: PV.cmpState.step + 1, d: PV.cmpState.design, c: PV.cmpState.mappingConfirmed })');
      if (s.at !== from + 1 || s.d !== 'srs' || s.c !== (from !== 3)) wrong.push(from + ' up ' + up + ' ' + JSON.stringify(s));
    }
    check(far > 5 && !wrong.length, w + ' x ' + h + ': ' + far + ' double clicks on Continue go one step and change nothing' + (wrong.length ? ': ' + wrong.join('; ') : ''));
    if (w === 1366 && h === 700) {      // two single clicks are two steps
      await E(p, 'PV._cmp.goStep(1)'); for (let i = 0; i < 2; i++) { const x = await p.$('#fw'); await x.click(); await sleep(150); } check(await at(p) === 4, 'two single clicks go two steps');
    }
    /* a choice draws the same step again from its top: the second click must not reach what is under the pointer then */
    let n2 = 0; const bad2 = [];
    for (const [q, i, set, want] of [['#dsrs', 5, 'S.design="strat";S.areaSource="computed"', 'srs computed'], ['#dstrat', 5, 'S.design="srs";S.areaSource="computed"', 'strat computed'], ['#atyped', 5, 'S.design="strat";S.areaSource="computed"', 'strat typed'], ['#acomp', 5, 'S.design="strat";S.areaSource="typed"', 'strat computed'], ['#confirmMap', 4, 'S.design="srs";S.areaSource="computed";S.mappingConfirmed=false', 'srs computed']]) for (let up = 0; up <= 700; up += 70) {
      await E(p, '(() => { const S = PV.cmpState; S.mappingConfirmed = true; ' + set + '; PV._cmp.goStep(' + (i - 1) + '); scrollTo(0, ' + up + '); })()'); await sleep(80);
      const x = await p.$eval(q, (e) => { const r = (e.closest('label') || e).getBoundingClientRect(); return { x: r.x + Math.min(r.width / 2, 200), y: r.y + r.height / 2, up: scrollY }; }); if (x.y > h - 4 || x.y < 70 || x.up < up) continue;
      await twice(p, x); await sleep(150); n2++;
      const s = await E(p, 'PV.cmpState.step + 1 + " " + PV.cmpState.design + " " + PV.cmpState.areaSource + " " + PV.cmpState.mappingConfirmed'); if (s !== i + ' ' + want + ' true') bad2.push(q + ' at ' + up + ': ' + s);
    }
    check(n2 > 8 && !bad2.length, w + ' x ' + h + ': ' + n2 + ' double clicks on a choice of steps 4 and 5 do what one click does' + (bad2.length ? ': ' + bad2.join('; ') : ''));
    if (w === 1366 && h === 700) {      // the areas bring classes without points after the confirmation
      await E(p, 'PV._cmp.goStep(3)'); await p.click('#confirmMap'); await sleep(100); const t1 = await E(p, 'document.getElementById("mapOk").innerText');
      await E(p, '(() => { const S = PV.cmpState; S.areas = null; S.areasState = "idle"; PV._cmp.refreshMapping(); PV._cmp.goStep(3); })()'); await p.click('#confirmMap'); await sleep(100); await step(p, 5); await E(p, 'PV._cmp.computeAreas()'); await step(p, 4);
      const t2 = await E(p, '({ note: document.getElementById("mapOk").innerText, none: Array.from(document.querySelectorAll(".maptab tr.nop .tag")).map((e) => e.innerText) })');
      check(/Nothing in it has changed since/.test(t1) && /Since then the class areas were measured, which added map classes 40 Cropland, .* No point lies there/.test(t2.note) && t2.none.length > 0 && !t2.none.some((x) => /, confirmed/.test(x)) && t2.none.some((x) => /, not reviewed/.test(x)), 'classes that came with the areas are named, and are not said to be confirmed: ' + t2.none.join(' | '));
    }
    await p.close();
  }

  await sleep(500); check(!fs.readdirSync(DL).length, 'and none of them saves a file of step 6' + fs.readdirSync(DL).map((f) => ' ' + f).join());

  console.log('3. the images of Resolve');
  const shown = (p) => E(p, '({ imgs: document.querySelectorAll(".rscard .rsimg img").length, cards: document.querySelectorAll(".rscard").length, from: (document.querySelector(".rsfrom") || {}).innerText || "", warn: (document.getElementById("rsNoProj") || {}).innerText || "", err: (document.querySelector("#rsBody .err") || {}).innerText || "" })');
  const load = async (records, image) => {
    const p = await open(b, m); await step(p, 2); await add(p, LAB.concat(records), 2); await p.click('[data-resolve]'); await W(p, 'document.querySelector("#s-resolve.on")');
    await (await p.$('#rsFiles')).uploadFile(...[].concat(image || IMAGE)); await W(p, '(() => { const J = PV.aiJudge._test.J; return !J.loading && !J.verifying && !J.imgBusy && (J.R || J.fileErr); })()', 90000); await sleep(400);
    await W(p, '!PV.aiJudge._test.J.imgBusy', 90000); return p;
  };
  p = await load(REC); let v = await shown(p);
  check(v.cards === 22 && v.imgs === 22 && !v.warn && !v.err && /^Views, zoom levels and stretch from the record of interp-[AB]\.$/.test(v.from), 'the demo records draw all ' + v.imgs + ' points: "' + v.from + '" ' + v.err);
  const own = await E(p, `(async () => { const J = PV.aiJudge._test.J, pr = J.project, s = await PV.raster.sampleImage(J.R), t = PV.views.stretch(s.samples, pr.roles, 2, 98, (x) => PV.raster.isND(J.R, x), J.R), far = [];
    t.band.forEach((a, i) => a.forEach((x, k) => far.push(Math.abs(x - pr.stretch.band[i][k])))); Object.keys(pr.stretch.view).forEach((k) => t.view[k].forEach((x, i) => far.push(Math.abs(x - pr.stretch.view[k][i]))));
    return { far: Math.max(...far), n: far.length, views: pr.views.join() === PV.views.defaults(pr.roles).join() }; })()`);
  check(own.n === 24 && own.far < 2e-6 && own.views, 'the stretch and the views of the demo records are the ones the page itself makes (largest difference ' + own.far.toExponential(1) + ' in ' + own.n + ' numbers)');
  await p.screenshot({ path: DIR + '/resolve_demo.png' });
  const synth = REC.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))); check(synth.every((o) => o.synthetic === true && /testing/.test(o.synthetic_note)), 'the demo records stay marked as synthetic');

  console.log('4. the button of the second look');
  check(await p.$eval('#rsAi', (e) => e.innerText) === 'AI second look (blind)' && await E(p, 'document.getElementById("aiDrawer").hidden'), 'Resolve has the button "AI second look (blind)"');
  await p.click('#rsAi'); await sleep(200); check(await p.$('#aiKey') !== null, 'without a key it opens the panel, which asks for one');
  await T.connect(p); await sleep(400); await W(p, '/About \\$/.test(document.getElementById("aiMain").innerText)', 15000);
  check(await E(p, 'document.getElementById("aiLab").open && /Second look at 22 disagreements/.test(document.getElementById("aiMain").innerText) && !!document.getElementById("ajStart")') && !m.bodies.some((x) => JSON.stringify(x).includes('image/png')), 'with a key the part "AI second look" is open with its cost and Start; nothing was sent');
  await E(p, 'PV.aiUi.close ? PV.aiUi.close() : document.getElementById("aiClose").click()'); await sleep(200); await p.click('#rsAi'); await sleep(200); check(await E(p, '!document.getElementById("aiDrawer").hidden && document.getElementById("aiLab").open'), 'pressed again it brings the part back');
  await p.screenshot({ path: DIR + '/resolve_second_look.png' }); await p.close();

  console.log('5. records without views');
  const cut = (name, change) => synth.map((o, i) => { const x = JSON.parse(JSON.stringify(o)), f = DIR + '/' + name + '_record_interp-' + 'AB'[i] + '.json'; change(x.project); fs.writeFileSync(f, JSON.stringify(x)); return f; });
  const bareOf = (pr) => { ['roles', 'views', 'mags', 'chipPx', 'stretch', 'index_values', 'lo', 'hi', 'created'].forEach((k) => delete pr[k]); };
  p = await load(cut('old', (pr) => { bareOf(pr); pr.raster = { name: pr.raster.name, pixel: 10 }; })); v = await shown(p);
  check(v.imgs === 22 && !v.warn && !v.err && /default views for its bands\. The interpreters may have seen others\. The record holds no checksum of the image, only its name, which fits\./.test(v.from), 'records of 0.1.0: the points are drawn with default views, and the page says so: "' + v.from + '"');
  const J5 = await E(p, 'PV.aiJudge._test.decisionsJson().then((t) => JSON.parse(t).project_settings_from)'); check(/^the default views for the bands of sentinel2/.test(J5), 'the decisions file says where the views came from: ' + J5);
  /* a whole record added later takes over */
  await p.click('#rsBack'); await sleep(200); await (await p.$('#lfile')).uploadFile(REC[0]); await sleep(500); await p.click('[data-resolve]'); await W(p, 'PV.aiJudge._test.J.projFrom === "the record of interp-A" && !PV.aiJudge._test.J.imgBusy', 60000); await sleep(300); v = await shown(p);
  check(v.imgs === 22 && /^Views, zoom levels and stretch from the record of interp-A\./.test(v.from), 'a complete record that comes later gives its own views: "' + v.from + '"'); await p.close();
  p = await load(cut('fp', bareOf), D + '/landsat9_c2l2_lesvos_demo.tif'); v = await shown(p);
  check(v.imgs === 0 && v.err === 'This is not the raster of the project. Open sentinel2_l2a_lesvos_demo.tif.', 'a record without views that names another image: "' + v.err + '"'); await p.close();
  p = await load(cut('old', (pr) => { bareOf(pr); pr.raster = { name: 'x.tif' }; }), MAP); v = await shown(p);
  check(v.imgs === 0 && v.warn === 'The project records of step 2 do not hold the views of the image, and the page has no default views for the bands of worldcover_2021_v200_lesvos_demo.tif. Drop the project file (*_project.json) here to draw the points.', 'an image whose bands have no known names: "' + v.warn + '"'); await p.close();
  p = await load(cut('old', (pr) => { bareOf(pr); pr.raster = { name: 'my_image.tif' }; })); v = await shown(p);
  check(v.imgs === 22 && /names another file, my_image\.tif\. Check that this is the image they used\./.test(v.from) && await E(p, '!!document.querySelector(".rsfrom.warn")'), 'a record that names another file and holds no checksum: the points are drawn, with a warning'); await p.close();
  const broken = DIR + '/broken.tif'; fs.writeFileSync(broken, fs.readFileSync(IMAGE).subarray(0, 60000));
  p = await load(cut('old', (pr) => { bareOf(pr); pr.raster = { name: 'broken.tif' }; }), broken); v = await shown(p);
  check(v.imgs === 0 && /^The pixels of broken\.tif cannot be read\./.test(v.err) && !(await p.$('#rsLoadMsg')), 'a file that is not complete: "' + v.err + '"'); await p.close();
  p = await load(cut('none', (pr) => { bareOf(pr); delete pr.raster; })); v = await shown(p);
  check(v.imgs === 0 && /^The project records of step 2 do not hold the views of the image\. Drop the project file/.test(v.warn), 'records without an image: "' + v.warn + '"'); await p.close();
  p = await load([]); v = await shown(p); check(v.imgs === 0 && /^Add a project record in step 2, or drop the project file here, to draw the points\.$/.test(v.warn), 'no record at all: "' + v.warn + '"');
  await p.close();

  console.log('6. what step 6 says about its files');
  p = await open(b, m); await toStep5(p); await p.click('#dsrs'); await sleep(150); await report(p); await sleep(300);
  const what = await E(p, 'document.getElementById("rwhat").innerText'); check(what === '"Download all" saves the report as HTML and as Markdown, and the tables as CSV. The Markdown file is the same report as plain text, for a language model. The PDF comes from "Print or save the draft as PDF".', 'step 6: ' + what);
  await p.screenshot({ path: DIR + '/step6.png' });
  await p.click('#wack'); await W(p, 'PV.cmpState.html', 60000); await sleep(300); check(/The PDF comes from "Print or save as PDF"\.$/.test(await E(p, 'document.getElementById("rwhat").innerText')), 'the name of the button follows the one on the page');
  check(!/[\u2013\u2014]/.test(await E(p, 'document.getElementById("stepBody").innerText')), 'no dash used as a pause');
  await p.close();
  check(!m.errs.length, 'no errors on the page' + (m.errs.length ? ': ' + m.errs.join(' | ') : ''));
  await c.end(b);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
