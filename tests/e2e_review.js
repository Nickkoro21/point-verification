// Point Verification: regression checks for the review of 0.2.2 (labels of another interpreter, the start card on a
// shared computer, keys while the confirm is open, labels not exported, Back to the export screen, the wheel on a
// laptop screen, zoom from another computer, and three texts of the report). AGPL-3.0-or-later
// Usage: node tests/e2e_review.js      (needs puppeteer-core and Edge or Chrome)
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = ROOT + '/tests/_shots', DIR = OUT + '/review';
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
  async function openPage(ctx, page) {
    const p = await (ctx || browser).newPage(); p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await p.goto('file:///' + ROOT + '/' + (page || 'index.html'));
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
    await step(p, 5); if (interp) await p.type('#iid', interp); await W(p, 'PV.state.stretchState==="done"');
  }
  async function label(p, key, conf) {
    await p.keyboard.press(key); if (conf) await p.keyboard.press(conf); await p.keyboard.press('Enter'); await sleep(150); await chipsReady(p);
  }
  const retype = async (p, sel, text) => { await p.click(sel, { count: 3 }); await p.keyboard.press('Backspace'); if (text) await p.type(sel, text); await sleep(150); };
  const fails = (p) => E(p, '[...document.querySelectorAll("#checkList .ck.fail")].map(e=>e.innerText.replace(/\\n/g," | ")).join(" || ")');

  /* ---------- 1. keys while the confirm is open (review 3) and the wheel on a laptop screen (review 6) ---------- */
  let p = await openPage();
  await setupCoord(p, 'interp-01');
  await p.click('#startBtn'); await chipsReady(p);
  const ids = await E(p, 'PV.state.order.slice(0,3)');
  await p.keyboard.press('9'); await sleep(80); await p.keyboard.press('2'); await sleep(80); await p.keyboard.press('h'); await sleep(80); await p.keyboard.press('Enter'); await sleep(200); await chipsReady(p);
  const l0 = await E(p, 'PV.state.labels[' + JSON.stringify(ids[0]) + ']');
  check(l0 && l0.label === 'Shrubland' && l0.confidence === 'high', 'keys 9, 2, h, Enter: the class key pressed while the Unclear confirm is open changes the choice, so Shrubland with high is saved (' + JSON.stringify(l0 && { label: l0.label, confidence: l0.confidence }) + ')');

  await p.setViewport({ width: 1366, height: 768 }); await sleep(400); await chipsReady(p);
  const lay = await E(p, '({doc:document.documentElement.scrollHeight, win:innerHeight})');
  const z0 = await E(p, 'JSON.stringify({zoom:PV.state.zoom, zooms:PV.state.zooms})');
  let box = await (await p.$('#rows canvas[data-j="0"]')).boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.mouse.wheel({ deltaY: 120 }); await sleep(400);
  const w1 = await E(p, '({y:scrollY, z:JSON.stringify({zoom:PV.state.zoom, zooms:PV.state.zooms})})');
  check(lay.doc > lay.win && w1.y > 0 && w1.z === z0, 'at 1366 × 768 (page ' + lay.doc + ' px, window ' + lay.win + ' px) the plain wheel over a chip scrolls the page (scrollY ' + w1.y + ') and changes no zoom, so nothing is written as a zoom change');
  box = await (await p.$('#rows canvas[data-j="0"]')).boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.keyboard.down('Control'); await p.mouse.wheel({ deltaY: -120 }); await p.keyboard.up('Control'); await sleep(300); await chipsReady(p);
  const w2 = await E(p, '({z0:PV.state.zoom[0], m0:PV.state.mags[0], n:PV.state.zooms[' + JSON.stringify(ids[1]) + ']})');
  check(w2.z0 === w2.m0 * 2 && w2.n === 1, 'Ctrl + wheel over the chip still zooms it (×' + w2.z0 + ') and the record counts one change on this point');
  check(/Ctrl/.test(await E(p, 'document.querySelector("#s-label .keys").innerText')), 'the key help names Ctrl + wheel');
  await p.setViewport({ width: 1440, height: 1000 }); await sleep(300); await chipsReady(p);
  await label(p, '4', 'm'); await label(p, '3', 'l');
  const csv = await E(p, 'PV._test.labelsCsv()'), rec = await E(p, 'PV._test.recordJson()');
  fs.writeFileSync(DIR + '/points_demo_latlon_interp-01_labels.csv', csv);
  fs.writeFileSync(DIR + '/points_demo_latlon_interp-01_record.json', rec);
  check(JSON.parse(rec).zoom.per_point[ids[1]] === 1, 'the record of the first computer has zoom.per_point ' + JSON.stringify(JSON.parse(rec).zoom.per_point));

  /* ---------- 2. the start card names whose labels it continues (review 2); Back cannot bring old #done (review 5) ---------- */
  await p.click('[data-go="done"]'); await sleep(200);
  check(await E(p, '!!document.querySelector("#s-done.on")'), 'Finish and export opens the export screen');
  await p.click('#brand'); await sleep(300);
  const btn = await E(p, 'document.querySelector("#resume .rcard [data-resume]").textContent');
  check(btn === 'Continue as interp-01', 'the big button of the start card says "' + btn + '", so a second interpreter on the same computer sees whose labels it opens');
  await p.click('#resume .rcard [data-resume]'); await sleep(300);
  check(await E(p, 'PV.state.order.length===0 && PV.state.storeKey===""'), 'continuing a project clears the labelling session of the files that were open');
  await p.goBack(); await sleep(300); await p.goBack(); await sleep(300);
  const nav = await E(p, '({done:!!document.querySelector("#s-done.on"), scr:document.querySelector(".screen.on").id, hash:location.hash})');
  check(!nav.done, 'Back, Back does not bring the export screen of the previous session back (now on ' + nav.scr + (nav.hash ? ' ' + nav.hash : '') + ')');
  await p.close();

  /* ---------- 3. labels of another interpreter (review 1, 7) and their zoom (review 9): a fresh browser profile ---------- */
  let ctx = await browser.createBrowserContext();
  let q = await openPage(ctx);
  await setupCoord(q, '');
  const imp = async (files) => {
    await E(q, '["limperr","limpok"].forEach((i)=>{const e=document.getElementById(i); if(e) e.remove();})');
    const el = await q.$('#limp'); await el.uploadFile(...files);
    await W(q, '!!(document.getElementById("limperr")||document.getElementById("limpok"))').catch(() => {}); await sleep(100);
  };
  const msg = () => E(q, '({err:(document.getElementById("limperr")||{}).textContent||"", ok:(document.getElementById("limpok")||{}).textContent||"", x:!!document.getElementById("limpx"), start:document.getElementById("startBtn").disabled, iid:document.getElementById("iid").value})');
  const FILES = [DIR + '/points_demo_latlon_interp-01_labels.csv', DIR + '/points_demo_latlon_interp-01_record.json'];
  await imp(FILES);
  let m = await msg();
  check(/^3 labels from/.test(m.ok) && m.iid === 'interp-01' && !m.start, 'no interpreter id yet: the labels file gives it (interp-01), 3 labels wait and Start is open');
  await retype(q, '#iid', 'interp-02');
  m = await msg();
  let f = await fails(q);
  check(/The loaded labels are of "interp-01" \| Type interp-01 as interpreter id, or remove the loaded labels in step 6\./.test(f) && m.start, 'the id changed to interp-02 after loading: the checks say "' + f + '" and Start is locked');
  check(/These labels are of "interp-01"\. Type interp-01 as interpreter id to add them, or remove them\./.test(m.err) && m.x, 'step 6 says the same under the button, with Remove: "' + m.err + '"');
  await retype(q, '#iid', 'interp-01');
  m = await msg();
  check(/^3 labels from/.test(m.ok) && !m.err && !m.start && !(await fails(q)), 'typing interp-01 again: the labels are back to be added and Start opens');
  await q.click('#limpx'); await sleep(200);
  m = await msg();
  check(!m.ok && !m.err && await E(q, 'PV.state.importLab===null') && !/labels to add/.test(await E(q, 'document.getElementById("checkList").innerText')), 'Remove takes the loaded labels away');
  await retype(q, '#iid', 'interp-02');
  await imp(FILES);
  m = await msg();
  check(/Type interp-01 as interpreter id to add them\.$/.test(m.err), 'loading the labels of interp-01 as interp-02 is refused: "' + m.err + '"');
  await retype(q, '#iid', 'interp-01');
  await W(q, '!!document.getElementById("limpok")').catch(() => {}); await sleep(150);
  m = await msg();
  check(/^3 labels from points_demo_latlon_interp-01_labels\.csv/.test(m.ok) && !m.err && !m.start && /3 labels to add/.test(await E(q, 'document.getElementById("checkList").innerText')), 'typing the id the message asks for reads the same files again: no stale error, the labels wait ("' + m.ok + '")');
  await q.click('#startBtn'); await chipsReady(q);
  const st = await E(q, '({key:PV.state.storeKey, n:Object.keys(PV.state.labels).length, exp:document.getElementById("lexp").textContent, rec:JSON.parse(PV._test.recordJson()), csv:PV._test.labelsCsv()})');
  check(/:interp-01$/.test(st.key) && st.n === 3 && !/interp-02/.test(st.csv), 'labelling starts under interp-01 with the 3 labels; interp-02 appears nowhere in the labels CSV');
  check(st.exp === 'All labels exported', 'labels that came from an exported labels file count as exported: "' + st.exp + '"');
  check(st.rec.zoom.per_point[ids[1]] === 1 && st.rec.zoom.points_zoomed === 1, 'the zoom change made on the first computer is kept in the record of the second (zoom.per_point ' + JSON.stringify(st.rec.zoom.per_point) + ')');
  await label(q, '5', 'h');
  check(await E(q, 'document.getElementById("lexp").textContent') === '1 label not exported yet', 'a new label on the second computer: "1 label not exported yet"');
  await q.close(); await ctx.close();

  /* ---------- 4. labels saved before the project index existed count as not exported (review 4) ---------- */
  ctx = await browser.createBrowserContext();
  q = await openPage(ctx);
  await setupCoord(q, 'interp-05');
  const old = await E(q, `(async()=>{ const names=PV.state.classes.map(c=>c.name), sorted=names.slice().sort();
    const k=await PV._test.storeKeyOf(names), k2=await PV._test.storeKeyOf(sorted); const ids=PV._test.labelSet().slice(0,4).map(x=>x.id), o={};
    ids.forEach((id,i)=>{ o[id]={label:names[i],confidence:'high',note:'',ts:'2026-12-15T20:0'+i+':00.000Z',order:i+1}; });
    localStorage.setItem(k, JSON.stringify(o)); return {differ:k!==k2, index:localStorage.getItem('pv1:projects')}; })()`);
  check(old.differ && old.index === null, 'a fresh profile with 4 labels under the key of 0.2.1 (class names in list order) and no project index');
  await q.click('#startBtn'); await chipsReady(q);
  const ex = await E(q, '({n:Object.keys(PV.state.labels).length, exp:document.getElementById("lexp").textContent, warn:document.getElementById("lexp").classList.contains("warn")})');
  check(ex.n === 4 && ex.exp === '4 labels not exported yet' && ex.warn, 'the 4 labels are moved in and the bar says "' + ex.exp + '", not "All labels exported"');
  await q.click('#brand'); await sleep(300);
  check(/Export them at the end of each sitting/.test(await E(q, 'document.getElementById("toast").textContent')), 'leaving the labelling screen shows the reminder to export');
  await q.close(); await ctx.close();

  /* ---------- 5. the report: a zero-width interval and one point (review 8, 10, 11) ---------- */
  const A = fs.readFileSync(DEMO + '/synthetic_labels_interp-A.csv', 'utf8').trim().split(/\r?\n/), head = A[0].split(',');
  const cols = (l) => { const out = []; let cur = '', qq = false; for (const ch of l) { if (qq) { if (ch === '"') qq = false; else cur += ch; } else if (ch === '"') qq = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
  const rows = A.slice(1).map(cols), iL = head.indexOf('label'), iC = head.indexOf('confidence'), iI = head.indexOf('interpreter_id'), iN = head.indexOf('note');
  let c = await openPage(null, 'compare.html');
  await (await c.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(c, 'PV.cmpState.map || PV.cmpState.mapErr');
  await step(c, 1); await (await c.$('#lfile')).uploadFile(DEMO + '/synthetic_labels_interp-A.csv'); await W(c, 'PV.cmpState.labels.length===1'); await sleep(200);
  await step(c, 2); await W(c, 'PV.cmpState.sample.state==="done"'); await step(c, 3); await sleep(200);
  const at = await E(c, 'PV.cmpState.sample.pts.filter(p=>p.status==="ok" && typeof PV.cmpState.mapping[p.code]==="string" && PV.cmpState.refClasses.includes(PV.cmpState.mapping[p.code])).map(p=>[p.id, PV.cmpState.mapping[p.code]])');
  await c.close();
  const write = (name, who, keep) => {
    const out = [head.join(',')].concat(rows.map((r) => { const x = r.slice(); x[iI] = who; x[iN] = ''; if (keep.has(x[0])) { x[iL] = keep.get(x[0]); x[iC] = 'high'; } else { x[iL] = ''; x[iC] = ''; } return x.join(','); }));
    fs.writeFileSync(DIR + '/' + name, out.join('\r\n') + '\r\n');
  };
  write('review_labels_interp-T.csv', 'interp-T', new Map(at.slice(0, 2)));      // 2 labels, both as the map says: a zero-width interval
  write('review_labels_interp-O.csv', 'interp-O', new Map(at.slice(2, 3)));      // 1 label
  /* project records give the full class list, so every map class has a reference class to count as */
  for (const who of ['interp-T', 'interp-O']) {
    const r = JSON.parse(fs.readFileSync(DEMO + '/synthetic_record_interp-A.json', 'utf8'));
    r.interpreter_id = who; delete r.synthetic; delete r.synthetic_note;
    fs.writeFileSync(DIR + '/review_record_' + who + '.json', JSON.stringify(r));
  }
  c = await openPage(null, 'compare.html');
  await (await c.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(c, 'PV.cmpState.map || PV.cmpState.mapErr');
  await step(c, 1); await (await c.$('#lfile')).uploadFile(DIR + '/review_labels_interp-T.csv', DIR + '/review_labels_interp-O.csv', DIR + '/review_record_interp-T.json', DIR + '/review_record_interp-O.json');
  await W(c, 'PV.cmpState.labels.length===2 && PV.cmpState.records.length===2'); await sleep(200);
  await step(c, 2); await W(c, 'PV.cmpState.sample.state==="done"'); await step(c, 3); await sleep(200);
  await c.click('#confirmMap'); await sleep(150);
  await step(c, 4); await c.click('#dsrs'); await sleep(200);
  await step(c, 5);
  const open = await E(c, 'PV._cmp.checks().filter(k=>k.st==="fail"||k.st==="pend").map(k=>k.g+": "+k.t).join(" | ")');
  if (open) console.log('         open checks: ' + open);
  await W(c, 'PV.cmpState.html'); await sleep(800);
  const R =await E(c, '(()=>{ const d=document.getElementById("rframe").contentDocument, k=(i)=>{const s=d.getElementById("sec-interp-"+i); return s?s.innerText:"";}; return {summary:d.getElementById("sec-summary").innerText, i0:k(0), i1:k(1), row:(document.getElementById("wrow")||{}).innerText||"", body:d.body.innerText}; })()');
  const T = R.summary.split(/\n/).find((l) => /Against interp-T/.test(l)) || '';
  check(/100\.0 % \(95 % confidence interval 100\.0 to 100\.0\), from 2 of 60 points/.test(T) && R.summary.includes('Zero-width interval: the labelled points all agreed with the map, or all disagreed. This is not certainty; more points are needed.'), 'page 1: the interval 100.0 to 100.0 of interp-T carries the line "Zero-width interval: … This is not certainty; more points are needed."');
  check(/95 % CI not estimable · 1 point used/.test(R.summary) && !/\b1 points\b/.test(R.body), 'one point: the tile says "1 point used", and "1 points" is printed nowhere');
  const sec = [R.i0, R.i1].find((t) => /Map against interp-O/.test(t)) || '';
  const oa1 = (sec.split(/\n/).find((l) => /^Overall accuracy/.test(l)) || '');
  check(/from 1 point\./.test(oa1), 'the section of interp-O says "' + oa1 + '"');
  check(/Until you tick this, page 1 of the report also says they are not accepted\./.test(R.row) && !/also a draft/.test(R.row), 'labelling not finished and warnings not accepted: the line under the tick box says what page 1 shows ("' + R.row.replace(/\n/g, ' ') + '")');
  await c.screenshot({ path: OUT + '/review_report.png' });
  await c.close();

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' || ') : ''));
  console.log(failures ? failures + ' CHECKS FAILED' : 'ALL CHECKS PASSED');
  await browser.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
