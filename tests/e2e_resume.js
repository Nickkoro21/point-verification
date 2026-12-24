// Point Verification: saved projects, continuing them, labels from another computer, zoom on the chips and Unclear
// without confidence, on the labelling page (index.html). AGPL-3.0-or-later
// Usage: node tests/e2e_resume.js      (needs puppeteer-core and Edge or Chrome)
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = ROOT + '/tests/_shots', DIR = OUT + '/resume';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RAS = DEMO + '/landsat9_c2l2_lesvos_demo.tif', PTS = DEMO + '/points_demo_latlon.csv', CLS = DEMO + '/classes_demo.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
fs.mkdirSync(DIR, { recursive: true });

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 } });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = [];
  async function openPage(ctx) {
    const p = await (ctx || browser).newPage(); p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    const cdp = await p.createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', Object.assign({ behavior: 'allow', downloadPath: DIR.replace(/\//g, '\\') }, ctx && ctx.id ? { browserContextId: ctx.id } : {}));      // a context of its own has its own folder, else the file lands in the Downloads of the user
    await p.goto('file:///' + ROOT + '/index.html');
    return p;
  }
  const W = (p, e) => p.waitForFunction(e, { timeout: 120000, polling: 100 });
  const E = (p, e) => p.evaluate(e);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(150); };
  const chipsReady = (p) => W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .ld")');
  async function setupCoord(p, interp) {
    await p.click('#pathCoord');
    await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
    await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built');
    await step(p, 3); await W(p, 'PV.state.check.state==="done"');
    await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(200);
    await step(p, 5); await p.type('#iid', interp); await W(p, 'PV.state.stretchState==="done"');
  }
  async function label(p, key, conf) {
    await p.keyboard.press(key); if (conf) await p.keyboard.press(conf); await p.keyboard.press('Enter'); await sleep(150); await chipsReady(p);
  }

  /* ---------- 1. class list in key order (finding 10) ---------- */
  let p = await openPage();
  await setupCoord(p, 'interp-01');
  await step(p, 4);
  const keys = () => E(p, 'PV.state.classes.map(c=>c.key).join("")');
  check(await keys() === '1234567', 'the class list loaded from the demo file is in key order: ' + await keys());
  await p.click('[data-cx="2"]'); await sleep(150);                                  // remove Grassland (key 3)
  check(await keys() === '124567', 'after removing a class the list stays in key order: ' + await keys());
  await p.click('#cadd'); await sleep(150);
  const add = await E(p, '({keys:PV.state.classes.map(c=>c.key).join(""), focus:document.activeElement && document.activeElement.dataset.cn})');
  check(add.keys === '1234567' && add.focus === '2', 'a new class gets the free key 3, goes to its place in key order and its name field has the focus');
  await p.type('[data-cn="2"]', 'Grassland');
  const k0 = await p.$('[data-ck="0"]'); await k0.click({ count: 3 }); await k0.type('q'); await p.click('#stepBody h2');  // Tree cover gets key q
  await sleep(200);
  check(await keys() === '234567q' && await E(p, 'PV.state.classes[6].name') === 'Tree cover', 'a class whose key changes to Q moves to the end: ' + await keys());
  await p.screenshot({ path: OUT + '/resume_classes.png' });

  /* ---------- 2. labels, Unclear without confidence (14), zoom (12, 13) ---------- */
  await step(p, 5);
  await p.click('#startBtn'); await chipsReady(p);
  const key1 = await E(p, 'PV.state.storeKey');
  await label(p, '2', 'h');                                                             // Shrubland, high
  await p.keyboard.press('9'); await sleep(100);                                         // Unclear
  const unc = await E(p, '({dis:document.getElementById("lconf").classList.contains("dis"), conf:document.getElementById("lconfirm").classList.contains("on"), q:document.querySelector("#lconfirm .q").innerText})');
  check(unc.dis && unc.conf && unc.q === 'You chose Unclear.', 'key 9 (Unclear) asks for no confidence: the confidence buttons are off and the question is "' + unc.q + '"');
  await p.keyboard.press('h');                                                           // ignored for Unclear
  await p.keyboard.press('Enter'); await sleep(150); await chipsReady(p);
  const uncId = await E(p, 'PV.state.order[1]');
  const u = await E(p, '({l:PV.state.labels[' + JSON.stringify(uncId) + ']})');
  check(u.l && u.l.label === 'Unclear' && u.l.confidence === '', 'Unclear is saved with an empty confidence');
  await E(p, 'PV.state.I=1; PV._test.showPoint()'); await chipsReady(p);
  check(await E(p, 'document.getElementById("lstatus").textContent') === 'Saved: Unclear', 'its status line says "Saved: Unclear", without a confidence');
  await E(p, 'PV.state.I=2; PV._test.showPoint()'); await chipsReady(p);

  /* zoom on the third point */
  const z0 = await E(p, '({zoom:PV.state.zoom.slice(), mags:PV.state.mags.slice(), heads:[...document.querySelectorAll("#rows [data-zh]")].length, btns:document.querySelectorAll("#rows .zb").length, reset:!!document.getElementById("zreset")})');
  check(z0.zoom.join() === z0.mags.join() && z0.heads === 3 && z0.btns === 6 && !z0.reset, 'every point opens at the zoom levels of the project (' + z0.mags.join(', ') + '), with − and + by each of the 3 levels and no Reset button');
  await p.click('[data-zj="0"][data-zd="1"]'); await chipsReady(p);
  const z1 = await E(p, '({zoom:PV.state.zoom.slice(), w:document.querySelector("#rows canvas[data-j=\\"0\\"]").width, head:document.querySelector("[data-zh=\\"0\\"]").innerText, reset:!!document.getElementById("zreset"), plusOff:document.querySelector("[data-zj=\\"0\\"][data-zd=\\"1\\"]").disabled})');
  check(z1.zoom[0] === 8 && z1.w === 20 && /×8/.test(z1.head) && z1.reset && z1.plusOff, '+ on the first level: ×8, the chip is read again (20 × 20 pixels), + is now off (×8 is the largest) and Reset zoom shows');
  const box = await (await p.$('#rows canvas[data-j="2"]')).boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.mouse.wheel({ deltaY: 120 }); await sleep(200); await chipsReady(p);
  check(await E(p, 'PV.state.zoom[2]') === z0.mags[2] / 2, 'the mouse wheel on a chip of the third level zooms it out one step (×' + await E(p, 'PV.state.zoom[2]') + ')');
  await p.keyboard.down('Control'); await p.mouse.wheel({ deltaY: -120 }); await p.keyboard.up('Control'); await sleep(200); await chipsReady(p);
  check(await E(p, 'PV.state.zoom[2]') === z0.mags[2], 'Ctrl + wheel on a chip zooms the chip back in, not the page');
  const zid = await E(p, 'PV.state.order[2]');
  await p.screenshot({ path: OUT + '/resume_zoom.png' });
  await p.click('#zreset'); await chipsReady(p);
  check(await E(p, 'PV.state.zoom.join()') === z0.mags.join() && !(await E(p, '!!document.getElementById("zreset")')), 'Reset zoom goes back to the project levels');
  await label(p, '4', 'm');
  check(await E(p, 'PV.state.zoom.join()') === z0.mags.join(), 'the next point opens at the project levels again');
  const rec = JSON.parse(await E(p, 'PV._test.recordJson()'));
  check(rec.zoom && rec.zoom.default_levels.join() === z0.mags.join() && rec.zoom.per_point[zid] === 4 && rec.zoom.points_zoomed === 1 && rec.zoom.changes === 4 && rec.labels.unclear === 1,
    'record: zoom.default_levels, 4 zoom changes on ' + zid + ' (+, wheel, Ctrl + wheel, Reset), labels.unclear = 1');
  const csv1 = await E(p, 'PV._test.labelsCsv()');
  const row = (csv, id) => csv.trim().split(/\r?\n/).find((l) => l.split(',')[0] === id).split(',');
  check(row(csv1, uncId)[1] === 'Unclear' && row(csv1, uncId)[2] === '', 'labels CSV: the Unclear row has an empty confidence');
  check(/3 labels not exported yet/.test(await E(p, 'document.getElementById("lexp").textContent')), 'the bar says "' + await E(p, 'document.getElementById("lexp").textContent') + '"');

  /* ---------- 3. the start page: the card and the list (23, 24) ---------- */
  await p.click('#brand'); await sleep(300);
  check(/Export them at the end of each sitting/.test(await E(p, 'document.getElementById("toast").textContent')), 'leaving the labelling screen with labels not exported: a short reminder to export');
  const card = await E(p, '({txt:document.querySelector("#resume .rcard").innerText, first:document.getElementById("resume").nextElementSibling.classList.contains("paths"), n:document.querySelectorAll("#savedList li").length, open:document.getElementById("savedList").open})');
  check(/points_demo_latlon\.csv on landsat9_c2l2_lesvos_demo\.tif/.test(card.txt) && /interp-01/.test(card.txt) && /3 of \d+ labelled/.test(card.txt) && /Continue/.test(card.txt), 'start page card: files, interpreter, date, "3 of N labelled" and Continue: ' + card.txt.replace(/\n/g, ' | '));
  check(card.first === true && card.n === 1 && !card.open, 'the card sits above the four paths; the list "Saved in this browser (1)" is closed');
  await p.screenshot({ path: OUT + '/resume_start.png' });

  /* ---------- 4. continue (17) ---------- */
  await p.click('#resume .rcard [data-resume]'); await sleep(300);
  const b1 = await E(p, '({bar:document.getElementById("resumeBar") && document.getElementById("resumeBar").innerText, step:PV.state.step, interp:PV.state.interp, role:PV.state.role})');
  check(b1.bar && /Open these two files again; everything else is restored\. 3 labels are waiting/.test(b1.bar) && /landsat9_c2l2_lesvos_demo\.tif/.test(b1.bar) && /points_demo_latlon\.csv/.test(b1.bar) && b1.step === 0 && b1.interp === 'interp-01' && b1.role === 'coord',
    'Continue opens step 1 with the banner "Open these two files again; everything else is restored. 3 labels are waiting." and the interpreter id restored');
  await p.screenshot({ path: OUT + '/resume_banner.png' });
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R && PV.state.step===2');
  check(/✓\s*Raster/.test(await E(p, 'document.getElementById("resumeBar").innerText')), 'the raster opens: ticked in the banner, and the page moves on to the points step');
  await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.step===5 && PV.state.check.state==="done"');
  const s5 = await E(p, '({bar:!!document.getElementById("resumeBar"), note:document.getElementById("stepBody").innerText, cls:PV.state.classes.map(c=>c.key+c.name).join(","), block:[...document.querySelectorAll(".ck.fail,.ck.pend")].map(e=>e.innerText.split("\\n")[0]).join(" | ")})');
  check(!s5.bar && /Everything is restored\. 3 labels are waiting/.test(s5.note) && s5.cls.startsWith('2Shrubland') && !s5.block, 'both files open: straight to Session, nothing blocks, the classes come back as they were (' + s5.cls + ')');
  await p.click('#startBtn'); await chipsReady(p);
  const back = await E(p, '({key:PV.state.storeKey, n:Object.keys(PV.state.labels).length, I:PV.state.I})');
  check(back.key === key1 && back.n === 3 && back.I === 3, 'labelling starts with the 3 labels, at the first point without one');

  /* ---------- 5. order of classes and labels saved by 0.2.1 (16) ---------- */
  await E(p, "PV.go('setup')"); await step(p, 4);
  const k6 = await p.$('[data-ck="6"]'); await k6.click({ count: 3 }); await k6.type('1'); await p.click('#stepBody h2'); await sleep(200);   // Tree cover back to key 1: the order changes
  check(await keys() === '1234567', 'the class order changes (Tree cover back to key 1)');
  await step(p, 5); await p.click('#startBtn'); await chipsReady(p);
  check(await E(p, 'PV.state.storeKey') === key1 && await E(p, 'Object.keys(PV.state.labels).length') === 3, 'another class order: the same browser key, and the 3 labels are still there');
  /* labels written as 0.2.1 wrote them: the key joined the class names in the order of the list, here a shuffled one */
  const old = await E(p, `(async()=>{ const names=['Water','Grassland','Tree cover','Built-up','Shrubland','Bare or sparse','Cropland'];
    const k = await PV._test.storeKeyOf(names); const ids = PV.state.order.slice(5,7);
    localStorage.setItem(k, JSON.stringify({[ids[0]]:{label:'Water',confidence:'high',note:'',ts:'2026-12-15T20:00:00.000Z',order:6},[ids[1]]:{label:'Cropland',confidence:'low',note:'',ts:'2026-12-15T20:01:00.000Z',order:7}}));
    return {k, ids}; })()`);
  check(await E(p, 'PV._test.savedProjects().some(e=>e.old && e.key===' + JSON.stringify(old.k) + ')'), 'labels saved by 0.2.1 show in the saved list as an older save');
  await E(p, "PV.go('setup')"); await step(p, 5); await p.click('#startBtn'); await chipsReady(p);
  const mig = await E(p, '({n:Object.keys(PV.state.labels).length, a:PV.state.labels[' + JSON.stringify(old.ids[0]) + '], gone:localStorage.getItem(' + JSON.stringify(old.k) + ')===null, kept:Object.keys(JSON.parse(localStorage.getItem(PV.state.storeKey))).length})');
  check(mig.n === 5 && mig.a && mig.a.label === 'Water' && mig.gone && mig.kept === 5, 'opened again: the 2 labels saved under the old key (another class order) are found and moved to the new key, the old key is gone');
  const csvAll = await E(p, 'PV._test.labelsCsv()'), recAll = await E(p, 'PV._test.recordJson()');
  fs.writeFileSync(DIR + '/points_demo_latlon_interp-01_labels.csv', csvAll);
  fs.writeFileSync(DIR + '/points_demo_latlon_interp-01_record.json', recAll);
  await p.click('[data-go="done"]'); await sleep(200);
  await p.click('#dlcsv'); await sleep(500);
  await p.click('#s-done [data-go="label"]'); await chipsReady(p);
  check(await E(p, 'document.getElementById("lexp").textContent') === 'All labels exported', 'after Download labels (CSV) the bar says "All labels exported"');

  /* ---------- 6. labels from another computer (15): a fresh browser profile ---------- */
  const ctx = await browser.createBrowserContext();
  let q = await openPage(ctx);
  check(await E(q, 'document.getElementById("resume").innerHTML') === '', 'another computer (a fresh browser profile): nothing saved, no card');
  await setupCoord(q, 'interp-02');
  const imp = async (files) => {
    await E(q, '["limperr","limpok"].forEach((i)=>{const e=document.getElementById(i); if(e) e.remove();})');   // wait for the new message, not a fixed time (a busy disk)
    const el = await q.$('#limp'); await el.uploadFile(...files);
    await W(q, '!!(document.getElementById("limperr")||document.getElementById("limpok"))').catch(() => {}); await sleep(100); return E(q, '({err:(document.getElementById("limperr")||{}).textContent||"", ok:(document.getElementById("limpok")||{}).textContent||""})'); };
  /* a file that Edge has just downloaded reaches the next page with size 0 now and then (seen in 1 of 14 runs): written once more by the test, it does not */
  { const got = DIR + '/points_demo_latlon_interp-01_labels.csv'; fs.writeFileSync(got, fs.readFileSync(got)); }
  let r = await imp([DIR + '/points_demo_latlon_interp-01_labels.csv']);
  check(/These labels are of "interp-01", and the interpreter id here is "interp-02"\. Type interp-01/.test(r.err), 'another interpreter id: "' + r.err + '"');
  await q.click('#iid', { count: 3 }); await q.type('#iid', 'interp-01');
  const bad = csvAll.replace(/\r\n([^,]+),/, '\r\nZZ99,');
  fs.writeFileSync(DIR + '/wrong_labels.csv', bad);
  r = await imp([DIR + '/wrong_labels.csv']);
  check(/1 labelled point is not in points_demo_latlon\.csv \(ZZ99\)/.test(r.err), 'a point id that is not in the points file: "' + r.err + '"');
  const recW = JSON.parse(recAll); recW.project.points.sha256 = 'f'.repeat(64); fs.writeFileSync(DIR + '/wrong_record.json', JSON.stringify(recW));
  r = await imp([DIR + '/points_demo_latlon_interp-01_labels.csv', DIR + '/wrong_record.json']);
  check(/made on another points file/.test(r.err), 'a record of another points file (SHA-256): "' + r.err + '"');
  r = await imp([DIR + '/points_demo_latlon_interp-01_labels.csv', DIR + '/points_demo_latlon_interp-01_record.json']);
  check(/^5 labels from points_demo_latlon_interp-01_labels\.csv \(points file checked with the record\) are added when you start labelling\. The seed of the record is used/.test(r.ok) && !r.err, 'the right labels file and record: "' + r.ok + '"');
  check(/5 labels to add/.test(await E(q, 'document.getElementById("checkList").innerText')), 'the checks list says the labels will be added');
  await q.screenshot({ path: OUT + '/resume_import.png' });
  await q.click('#startBtn'); await chipsReady(q);
  const im = await E(q, '({n:Object.keys(PV.state.labels).length, toast:document.getElementById("toast").textContent, u:PV.state.labels[' + JSON.stringify(uncId) + '], csv:PV._test.labelsCsv()})');
  check(im.n === 5 && /5 labels added from points_demo_latlon_interp-01_labels\.csv/.test(im.toast) && im.u.label === 'Unclear' && im.u.confidence === '', 'labelling starts with the 5 labels: "' + im.toast + '"');
  const strip = (c) => c.trim().split(/\r?\n/).map((l) => l.split(',').slice(0, 7).join(',')).join('\n');
  check(strip(im.csv) === strip(csvAll), 'the labels CSV on the second computer equals the one exported on the first (point, label, confidence, time, interpreter, order, note)');
  await q.close(); await ctx.close();

  /* ---------- 7. continuing as an interpreter, and files the browser remembers (17) ---------- */
  await E(p, "PV.go('setup')"); await step(p, 5);
  const proj = await E(p, 'JSON.stringify(PV._test.projectObject())'); fs.writeFileSync(DIR + '/resume_project.json', proj);
  let i = await openPage();
  await (await i.$('#projFile')).uploadFile(DIR + '/resume_project.json'); await W(i, 'document.querySelector("#s-setup.on")');
  await (await i.$('#rfile')).uploadFile(RAS); await W(i, 'PV.state.R');
  await step(i, 2); await (await i.$('#pfile')).uploadFile(PTS); await W(i, 'PV.state.built');
  await step(i, 3); await W(i, 'PV.state.check.state==="done"');
  await step(i, 5); await i.type('#iid', 'interp-03'); await i.click('#startBtn'); await chipsReady(i);
  await label(i, '3', 'l'); await label(i, '5', 'h');
  await i.click('#brand'); await sleep(300);
  const list2 = await E(i, 'PV._test.savedProjects().map(e=>(e.old?"old ":"")+e.interp+" "+e.n)');
  check(list2[0] === 'interp-03 2' && list2.includes('interp-01 5'), 'the newest project is on the card, all of them in the list: ' + list2.join(', '));
  await i.click('#resume .rcard [data-resume]'); await sleep(300);
  check(await E(i, 'PV.state.role==="interp" && !!PV.state.project && PV.state.interp==="interp-03"'), 'an interpreter continues as interpreter, with the project settings locked');
  /* the handles the browser keeps (Chromium); here two stand-ins that give the files after a permission */
  const b64r = fs.readFileSync(RAS).toString('base64'), b64p = fs.readFileSync(PTS).toString('base64');
  await E(i, `(()=>{ const mk=(b64,name,type)=>{ const bin=atob(b64), a=new Uint8Array(bin.length); for(let k=0;k<bin.length;k++)a[k]=bin.charCodeAt(k); const f=new File([a],name,{type}); window.__asked=(window.__asked||0);
      return {kind:'file', name, queryPermission:async()=>'prompt', requestPermission:async()=>{window.__asked++; return 'granted';}, getFile:async()=>f}; };
    PV.state.resume.handles={raster:mk(${JSON.stringify(b64r)},'landsat9_c2l2_lesvos_demo.tif','image/tiff'), points:mk(${JSON.stringify(b64p)},'points_demo_latlon.csv','text/csv')}; PV.go('setup'); })()`);
  check(await E(i, '!!document.getElementById("rsmOpen")'), 'with files the browser remembers, the banner offers "Open the remembered files"');
  await i.click('#rsmOpen'); await W(i, 'PV.state.step===5 && PV.state.check.state==="done"');
  check(await E(i, 'window.__asked') === 2 && await E(i, '!document.querySelector(".ck.fail,.ck.pend")'), 'one click: the browser asks for each file, both open, and the page is at Session with nothing blocking');
  await i.click('#startBtn'); await chipsReady(i);
  check(await E(i, 'Object.keys(PV.state.labels).length') === 2, 'the 2 labels of interp-03 are back');

  /* ---------- 8. deleting saved projects (24) ---------- */
  await i.click('#brand'); await sleep(300);
  await E(i, 'localStorage.setItem("pv1:0123456789abcdef:interp-09", JSON.stringify({P1:{label:"Water",confidence:"high",ts:"2026-12-01T10:00:00Z"}}))');
  await E(i, 'PV._test.renderStart()');
  await i.click('#savedList summary'); await sleep(100);
  const l3 = await E(i, '[...document.querySelectorAll("#savedList li")].map(li=>li.innerText.replace(/\\n/g," "))');
  check(l3.length === 3 && l3.some((t) => /Labels of interp-09.*1 label.*earlier version/.test(t) && !/Continue/.test(t)), 'an older save without details is listed with Delete only: ' + l3.find((t) => /interp-09/.test(t)));
  await i.screenshot({ path: OUT + '/resume_saved.png' });
  await i.click('#savedList li[data-key="pv1:0123456789abcdef:interp-09"] [data-del]'); await sleep(100);
  const cf = await E(i, 'document.querySelector("#savedList .sconf").innerText');
  check(/Delete the label of interp-09 from this browser\? This cannot be undone\. Export your labels first/.test(cf), 'Delete asks first: "' + cf.replace(/\n/g, ' ') + '"');
  await i.click('#savedList .sconf [data-no]'); await sleep(100);
  check(await E(i, 'localStorage.getItem("pv1:0123456789abcdef:interp-09")!==null && !document.querySelector("#savedList .sconf")'), 'Keep leaves it as it was');
  await i.click('#savedList li[data-key="pv1:0123456789abcdef:interp-09"] [data-del]'); await sleep(100);
  await i.click('#savedList .sconf [data-yes]'); await sleep(200);
  check(await E(i, 'localStorage.getItem("pv1:0123456789abcdef:interp-09")===null && document.querySelectorAll("#savedList li").length===2 && document.getElementById("savedList").open'), 'Delete removes that save only; the list stays open with the other 2');
  await E(i, 'localStorage.setItem("pv1:guide:label:collapsed","1"); localStorage.setItem("pv1:adj:aaaa-bbbb","{}"); localStorage.setItem("pv1:aitrace:judge:aaaa-bbbb","[]"); localStorage.setItem("pv1:aiset","{}"); localStorage.setItem("pv1:ai:0123456789abcdef:ai-opus-5-5","{}"); localStorage.setItem("pv1:aitrace:0123456789abcdef:ai-opus-5-5","[]")');
  await i.click('#delAll'); await sleep(100);
  check(/Delete all 2 saved projects and their labels, with the labels of the AI interpreter/.test(await E(i, 'document.querySelector(".sall .sconf").innerText')), 'Delete all asks first, with the number of projects and the AI labels');
  await i.click('.sall .sconf [data-yes]'); await sleep(200);
  const left = await E(i, 'Object.keys(localStorage).filter(k=>k.startsWith("pv1:")).sort().join(",")');
  check(await E(i, 'document.getElementById("resume").innerHTML') === '' && left.split(',').every((k) => /^pv1:(guide:|basemap$|aiset$|aiOut$|adj:|aitrace:judge:)/.test(k)) && left.includes('pv1:guide:label:collapsed') && left.includes('pv1:adj:aaaa-bbbb') && left.includes('pv1:aiset') && !left.includes('pv1:ai:'), 'Delete all: no card, no list; only the page preferences, the AI settings and the decisions of compare.html stay (' + left + ')');

  /* ---------- 9. the path of an interpreter with a project file: which file is needed, and nothing typed is lost ---------- */
  const cq = await browser.createBrowserContext(); q = await openPage(cq); const txt = (s) => E(q, '(document.querySelector(' + JSON.stringify(s) + ')||{innerText:""}).innerText');
  const cks = () => E(q, '[...document.querySelectorAll(".ck")].map((e) => e.innerText.replace(/\\n/g, " ")).join(" | ")');
  await (await q.$('#projFile')).uploadFile(CLS); await sleep(200);
  check(/ends in _project\.json/.test(await txt('#projErr')), 'another JSON as the project file: ' + await txt('#projErr'));
  await (await q.$('#projFile')).uploadFile(DIR + '/resume_project.json'); await W(q, 'document.querySelector("#s-setup.on")');
  check(/Open landsat9_c2l2_lesvos_demo\.tif, the image of this project/.test(await txt('#stepBody .sub')) && !/overviews|CORS/.test(await txt('#stepBody .gbox')), 'step 1 names the image to open, and its help is for an interpreter');
  await (await q.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(q, 'PV.state.R'); await sleep(200);
  check(/Not the project raster [^|]*This project needs landsat9_c2l2_lesvos_demo\.tif/.test(await cks()), 'the wrong raster: the check names the right one');
  await step(q, 2);
  check(/Open points_demo_latlon\.csv, the points file of this project/.test(await txt('#stepBody .sub')) && !/Shapefile/.test(await txt('#stepBody .gbox')), 'step 3 names the points file to open');
  fs.writeFileSync(DIR + '/other_points.csv', 'name,lat,lon\r\nA,39.13,26.51\r\nB,39.12,26.53\r\nC,39.11,26.52\r\n');
  await (await q.$('#pfile')).uploadFile(DIR + '/other_points.csv'); await W(q, 'PV.state.built'); await sleep(200);
  const wp = await cks(), wb = await txt('#stepBody');
  check(/Not the project points file This project needs points_demo_latlon\.csv\. Open it in step 3\./.test(wp) && !/not unique|another id field/.test(wp) && !/undefined/.test(wp + wb), 'the wrong points file: the check names the right one, and neither "undefined" nor another id field is spoken of');
  await (await q.$('#pfile')).uploadFile(PTS); await W(q, 'PV.state.P.name === "points_demo_latlon.csv"');
  await step(q, 0); await (await q.$('#rfile')).uploadFile(RAS); await W(q, 'PV.state.R.name === "landsat9_c2l2_lesvos_demo.tif"');
  await step(q, 3); await W(q, 'PV.state.check.state==="done"');
  await E(q, 'PV.state.esri = true'); await step(q, 5);
  check(/sends the place of each point to Esri/.test(await txt('#esriNote')) && await E(q, 'document.getElementById("esriNote").nextElementSibling.classList.contains("foot")'), 'with the Esri column on, the sentence about Esri stands above Start');
  await E(q, 'PV.state.esri = false'); await step(q, 4); await step(q, 5);
  check(await E(q, '!document.getElementById("esriNote")'), 'and not without the column');
  await q.type('#iid', 'interp-05'); await W(q, 'PV.state.stretchState==="done"'); await q.click('#startBtn'); await chipsReady(q);
  const rail = () => E(q, '({pos:document.getElementById("lpos").textContent, note:document.getElementById("lnote").value, sel:[...document.querySelectorAll("#lcls .sel, #lconf .sel")].map((b)=>b.dataset.l||b.dataset.c).join(" "), ask:document.getElementById("lconfirm").classList.contains("on"), st:document.getElementById("lstatus").textContent, n:Object.keys(PV.state.labels).length, toast:document.getElementById("toast").textContent})');
  const off = () => E(q, 'document.getElementById("toast").textContent = ""');
  /* a note alone, with the mouse */
  await q.type('#lnote', 'near a road'); await q.click('#lnext'); await chipsReady(q);
  const d1 = await rail(); await q.click('#lprev'); await chipsReady(q); const d2 = await rail();
  check(/Point 1 is not saved yet\./.test(d1.toast) && d1.note === '' && d1.n === 0 && d2.note === 'near a road' && /not saved yet/.test(d2.st), 'a note typed before a class is kept over Next and Previous: ' + JSON.stringify([d1.toast, d2.note, d2.st]));
  /* a class and a confidence, not saved, with the keys and with the mouse */
  await q.evaluate(() => document.activeElement.blur()); await q.keyboard.press('2'); await q.keyboard.press('h'); await off();
  await q.keyboard.press('ArrowRight'); await chipsReady(q); const d3 = await rail(); await q.keyboard.press('ArrowLeft'); await chipsReady(q); const d4 = await rail();
  check(d3.pos.startsWith('Point 2 ') && d3.sel === '' && !d3.ask && /Point 1 is not saved yet/.test(d3.toast) && d4.sel === 'Shrubland high' && d4.ask && d4.note === 'near a road', 'a class and confidence not saved are kept over the arrow keys, and Save is offered again: ' + JSON.stringify([d3.toast, d4.sel]));
  await q.click('#lnext'); await chipsReady(q); await q.click('#lprev'); await chipsReady(q);
  check((await rail()).sel === 'Shrubland high', 'and over the buttons');
  await E(q, 'PV.go("done")'); await sleep(200);
  const noLab = await E(q, '({csv:PV._test.labelsCsv(), rec:PV._test.recordJson(), ls:JSON.stringify(localStorage)})');
  check(!/near a road|Shrubland,/.test(noLab.csv) && !/near a road/.test(noLab.rec + noLab.ls) && JSON.parse(noLab.rec).labels.done === 0, 'what is not saved is in no export, no count and not in the browser storage');
  await q.click('#s-done [data-go="label"]'); await chipsReady(q);
  check((await rail()).sel === 'Shrubland high', 'it is still there after the export screen');
  /* a double click on Save: the second click may land on Previous */
  await q.keyboard.press('Enter'); await sleep(150); await chipsReady(q);
  const s1 = await rail(); check(s1.n === 1 && s1.pos.startsWith('Point 2 ') && s1.note === '' && s1.sel === '', 'Enter saves it, with the note, and goes on: ' + s1.pos);
  await q.keyboard.press('3'); await q.keyboard.press('m'); await sleep(100);
  const by = await (await q.$('#cfy')).boundingBox(); await q.mouse.click(by.x + by.width / 2, by.y + by.height / 2); 
  await E(q, '(() => { const b = document.getElementById("lprev"); b.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 })); })()'); await sleep(150); await chipsReady(q);
  const s2 = await rail(); check(s2.n === 2 && s2.pos.startsWith('Point 3 '), 'a click on Previous right after a click on Save does nothing: ' + s2.pos);
  await sleep(500); await q.click('#lprev'); await chipsReady(q); check((await rail()).pos.startsWith('Point 2 '), 'a moment later Previous works');
  /* another class for a saved point, left without saving: the saved label stays */
  await q.keyboard.press('7'); await q.click('#lnext'); await chipsReady(q);
  const kept = await E(q, 'PV.state.labels[PV.state.order[1]].label'); await q.click('#lprev'); await chipsReady(q); const s3 = await rail();
  check(kept === 'Grassland' && s3.sel === 'Water' && /^Saved: Grassland, medium confidence\. Your change is not saved yet/.test(s3.st), 'a change of a saved label is kept the same way, and the saved label stays: ' + s3.st);
  /* the two files for the coordinator */
  await E(q, 'PV.go("done")'); await sleep(200); const send0 = await txt('#dsend');
  await q.click('#dlall'); await sleep(600);
  check(send0 === '' && /send the two files, labels and project record, to your coordinator/.test(await txt('#dsend')), 'after the export an interpreter reads: ' + await txt('#dsend'));
  await q.screenshot({ path: OUT + '/resume_send.png' }); await q.click('#dfin'); await sleep(200);
  check(/to your coordinator/.test(await txt('#toast')), 'Finish says it once more');
  await cq.close();

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' || ') : ''));
  console.log(failures ? failures + ' CHECKS FAILED' : 'ALL CHECKS PASSED');
  await browser.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
