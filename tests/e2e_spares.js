// Point Verification: spare points that replace unclear points on the labelling page (index.html). AGPL-3.0-or-later
// Usage: node tests/e2e_spares.js      (needs puppeteer-core and Edge or Chrome)
// It writes a small points file with two groups of spare points (from the demo points), labels points with the
// keyboard as an interpreter does, and checks the replacements, the withdrawals, an exhausted group, the labels CSV,
// the record, a page opened again later, and the project files and points files of 0.2.0.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = ROOT + '/tests/_shots', DIR = OUT + '/spares';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RAS = DEMO + '/sentinel2_l2a_lesvos_demo.tif';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };

/* ---- test files: 20 main points in two groups, 4 spare points written in a shuffled row order ---- */
fs.mkdirSync(DIR, { recursive: true });
const demo = fs.readFileSync(DEMO + '/points_demo_utm.csv', 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
const xy = (pid) => { const r = demo.find((c) => c[0] === pid); return [r[1], r[2]]; };
const GA = 'GKQW', GB = 'GZRT';
const mains = Array.from({ length: 20 }, (_, k) => ['P' + String(k + 1).padStart(3, '0')].concat(xy('D' + String(k + 1).padStart(3, '0')), [0, k < 10 ? GA : GB, '']));
/* B001 lies outside the raster (D061), so it can never be used; the draw order is in the order column, not in the rows */
const spares = [['B003', ...xy('D022'), 1, GA, 13], ['B004', ...xy('D023'), 1, GB, 11], ['B001', ...xy('D061'), 1, GA, 11], ['B002', ...xy('D021'), 1, GA, 12]];
const csv = (rows, cols) => cols.join(',') + '\n' + rows.map((r) => [r[0], r[1], r[2], 'EPSG:32635'].concat(r.slice(3, 3 + cols.length - 4)).join(',')).join('\n') + '\n';
fs.writeFileSync(DIR + '/spares_points.csv', csv(mains.concat(spares), ['point_id', 'x', 'y', 'crs', 'backup', 'group', 'order']));
fs.writeFileSync(DIR + '/old_points.csv', csv(mains.concat(spares), ['point_id', 'x', 'y', 'crs', 'backup']));          // an interpreters file of 0.2.0: no group
const classes = JSON.parse(fs.readFileSync(DEMO + '/classes_demo.json', 'utf8')).classes.concat([{ name: 'Other', key: '8' }]);
fs.writeFileSync(DIR + '/classes_other.json', JSON.stringify({ classes }));

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 }, timeout: 180000, protocolTimeout: 600000 });   // a loaded machine starts the browser slowly
  const errs = [];
  async function openPage() {
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await p.goto('file:///' + ROOT + '/index.html');
    return p;
  }
  const W = (p, e) => p.waitForFunction(e, { timeout: 120000, polling: 100 });
  const E = (p, e) => p.evaluate(e);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(150); };
  /* set up as coordinator or, with a project file, as interpreter */
  async function setup(points, opts) {
    const p = await openPage();
    if (opts.project) { await (await p.$('#projFile')).uploadFile(opts.project); await W(p, 'document.querySelector("#s-setup.on")'); }
    else await p.click('#pathCoord');
    await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
    await step(p, 2); await (await p.$('#pfile')).uploadFile(points); await W(p, 'PV.state.built');
    await step(p, 3); await W(p, 'PV.state.check.state==="done"');
    if (!opts.project) { await step(p, 4); await (await p.$('#cfile')).uploadFile(DIR + '/classes_other.json'); await sleep(200); }
    await step(p, 2);
    return p;
  }
  async function start(p, id) {
    await step(p, 5); await p.type('#iid', id); await W(p, 'PV.state.stretchState==="done"');
    await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && PV.state.order.length');
  }
  /* label one point with the keyboard: class key, confidence, Enter */
  async function label(p, id, key) {
    await E(p, 'PV.state.I=PV.state.order.indexOf(' + JSON.stringify(id) + '); PV._test.showPoint()');
    await sleep(60);
    await p.keyboard.press(key); await p.keyboard.press('h'); await p.keyboard.press('Enter');
    await sleep(120);
  }
  const state = (p) => E(p, '({order:PV.state.order.slice(), act:Array.from(PV._test.activeRepl()), log:PV.state.repl.log.map(e=>e.event+":"+e.point_id+">"+(e.replaced_by||"")), toast:document.getElementById("toast").textContent, without:PV._test.unclearWithoutSpare()})');
  const U = '9';   // the key of "Unclear" when classes use 1 to 8

  /* ---------- 1. coordinator: the default is "Use them to replace unclear points" ---------- */
  let p = await setup(DIR + '/spares_points.csv', {});
  const d = await E(p, '({sel:document.getElementById("pspare").value, opts:[...document.querySelectorAll("#pspare option")].map(o=>o.value+(o.disabled?"-":"")).join(","), mode:PV._test.spareMode(), set:PV._test.labelSet().length, inside:PV.state.check.inside.length, proj:PV._test.projectObject().points.spares, led:document.getElementById("checkList").innerText, txt:document.getElementById("stepBody").innerText})');
  check(d.sel === 'replace' && d.opts === 'replace,label,out' && d.mode === 'replace' && d.proj === 'replace unclear', 'a file with a group column: spare points replace unclear points by default (' + d.opts + '), project file says "' + d.proj + '"');
  check(d.inside === 23 && d.set === 20 && /Used only to replace points labelled Unclear/.test(d.led) && /next spare point of the same stratum/.test(d.txt), 'the 20 main points are labelled, the 3 spare points on the raster are kept back (B001 lies outside)');
  check(!/GKQW|GZRT/.test(await E(p, 'document.body.innerText')), 'the group codes are never shown on the page');
  await step(p, 5); await p.type('#iid', 'interp-07'); await W(p, 'PV.state.stretchState==="done"');
  const proj = await E(p, 'JSON.stringify(PV._test.projectObject())');
  fs.writeFileSync(DIR + '/spares_project.json', proj);
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && PV.state.order.length');
  let st = await state(p);
  check(st.order.length === 20 && st.order.every((id) => id[0] === 'P'), 'labelling starts with the 20 main points only');

  /* ---------- 2. labels that never call for a spare point ---------- */
  await label(p, 'P001', '1'); await label(p, 'P002', '8');
  st = await state(p);
  check(st.order.length === 20 && st.log.length === 0, 'a class ("Tree cover") and "Other" bring in no spare point');

  /* ---------- 3. Unclear: the next spare point of the same group, in draw order ---------- */
  await label(p, 'P003', U);
  st = await state(p);
  check(st.order.length === 21 && st.order[20] === 'B002' && st.log.join() === 'replaced:P003>B002' && /spare point was added/.test(st.toast), 'P003 Unclear: B002 is added at the end of the list (B001, first in draw order, lies outside the raster); "' + st.toast + '"');
  await label(p, 'B002', U);
  st = await state(p);
  check(st.order.slice(20).join() === 'B002,B003' && st.log[1] === 'replaced:B002>B003', 'the spare point B002 labelled Unclear is replaced in turn by B003, the next of its group');
  await label(p, 'P004', U);
  st = await state(p);
  check(st.order.length === 22 && st.log[2] === 'no spare left:P004>' && st.without.join() === 'P004' && /No spare point is left/.test(st.toast), 'P004 Unclear when its group has no spare point left: it stays Unclear and "no spare left" is logged');
  await label(p, 'P011', U);
  st = await state(p);
  check(st.order[22] === 'B004' && st.log[3] === 'replaced:P011>B004', 'P011 of the other group gets B004, the spare point of its own group');
  await label(p, 'B003', '3'); await label(p, 'B004', '4');
  await p.screenshot({ path: OUT + '/spares_label.png' });

  /* ---------- 4. the original point gets a class: its replacement is withdrawn ---------- */
  await label(p, 'P003', '2');
  st = await state(p);
  const act4 = new Map(st.act);
  check(st.log.slice(4, 6).join() === 'withdrawn:P003>B002,withdrawn:B002>B003' && act4.get('P004') === 'B002' && act4.get('B002') === 'B003' && st.without.length === 0,
    'P003 changed to Shrubland: B002 and the chain behind it are withdrawn, and P004, still waiting, gets B002 (Unclear, so B003 follows it): ' + st.act.map((a) => a.join('>')).join(' '));
  await label(p, 'P011', '7');
  st = await state(p);
  check(!st.order.includes('B004') && st.log[st.log.length - 1] === 'withdrawn:P011>B004' && /no longer needed/.test(st.toast), 'P011 changed to Water: B004 leaves the list; "' + st.toast + '"');

  /* ---------- 5. labels CSV and record ---------- */
  const out = await E(p, '({csv:PV._test.labelsCsv(), rec:JSON.parse(PV._test.recordJson())})');
  const lines = out.csv.trim().split(/\r?\n/), head = lines[0].split(','), col = (n) => head.indexOf(n);
  const rowOf = (id) => lines.find((l) => l.split(',')[0] === id).split(',');
  check(head.slice(0, 12).join() === 'point_id,label,confidence,timestamp_utc,interpreter_id,order,note,x,y,crs,replaces,used' && head.includes('attr_group'), 'labels CSV columns: ' + head.slice(0, 12).join(','));
  check(rowOf('B002')[col('replaces')] === 'P004' && rowOf('B002')[col('used')] === '1' && rowOf('B003')[col('replaces')] === 'B002' && rowOf('P004')[col('used')] === '1' && rowOf('P004')[col('label')] === 'Unclear',
    'labels CSV: B002 replaces P004, B003 replaces B002, both used; P004 stays in the file as Unclear');
  check(rowOf('P004')[col('confidence')] === '' && rowOf('P001')[col('confidence')] === 'high' && out.rec.labels.unclear === 2, 'labels CSV: Unclear asks no confidence, so its rows have an empty confidence (the "h" pressed after 9 is ignored); record labels.unclear = 2');
  check(rowOf('B004')[col('used')] === '0' && rowOf('B004')[col('label')] === 'Cropland' && rowOf('B004')[col('replaces')] === '' && rowOf('B004')[col('order')] === '' && lines.length === 1 + 23, 'labels CSV: the withdrawn B004 keeps its label, marked used = 0, after the ' + 22 + ' points of the list');
  const R = out.rec;
  check(R.points.spare_mode === 'replace unclear' && R.points.spare_points === 4 && R.points.spare_points_used.join() === 'B002,B003' && R.points.spare_points_left_out.sort().join() === 'B001,B004' && R.labels.not_used === 1,
    'record: spare mode, the spare points in use (B002, B003), the ones left (B001, B004), one label not used');
  const rp = R.replacements.map((r) => r.point_id + '>' + r.replaced_by + (r.withdrawn_utc ? ' withdrawn' : '') + ' ' + r.group);
  check(rp.join('; ') === 'P003>B002 withdrawn GKQW; B002>B003 withdrawn GKQW; P011>B004 withdrawn GZRT; P004>B002 GKQW; B002>B003 GKQW' && R.replacements.every((r) => r.at_utc),
    'record: every replacement with its group, time and withdrawal: ' + rp.join('; '));
  check(R.spares_exhausted.length === 1 && R.spares_exhausted[0].point_id === 'P004' && R.spares_exhausted[0].group === GA && R.unclear_without_spare.length === 0, 'record: "no spare left" for P004 is kept in spares_exhausted; no point is Unclear without a spare now');
  await p.click('[data-go="done"]'); await sleep(300);
  check(!/GKQW|GZRT/.test(await E(p, 'document.getElementById("csvprev").textContent')) && /replaces,used/.test(await E(p, 'document.getElementById("csvprev").textContent')), 'the preview of the export on the last screen shows replaces and used, and no group code');
  const order1 = st.order.join();
  await p.close();

  /* ---------- 6. the same interpreter opens the project again: labels and replacements come back ---------- */
  p = await setup(DIR + '/spares_points.csv', { project: DIR + '/spares_project.json' });
  check(await E(p, 'PV._test.spareMode()==="replace" && document.getElementById("pspare").disabled'), 'project file "replace unclear": the interpreter gets the same choice, locked');
  await start(p, 'interp-07');
  st = await state(p);
  check(st.order.join() === order1 && st.log.length === 9, 'opened again: the same list of ' + st.order.length + ' points and the same ' + st.log.length + ' log entries');
  await p.close();

  /* ---------- 7. project files of 0.2.0 ---------- */
  for (const [v, mode] of [[undefined, 'label'], ['left out', 'out'], ['labelled', 'label']]) {
    const pj = JSON.parse(proj); if (v === undefined) delete pj.points.spares; else pj.points.spares = v;
    fs.writeFileSync(DIR + '/old_project.json', JSON.stringify(pj));
    p = await setup(DIR + '/spares_points.csv', { project: DIR + '/old_project.json' });
    const o = await E(p, '({mode:PV._test.spareMode(), set:PV._test.labelSet().length, sel:document.getElementById("pspare").value})');
    check(o.mode === mode && o.sel === mode && o.set === (mode === 'label' ? 23 : 20), 'project file of 0.2.0 with points.spares ' + (v === undefined ? 'missing' : '"' + v + '"') + ': ' + (mode === 'label' ? '"Label the spare points too"' : '"Leave them out"') + ', ' + o.set + ' points to label');
    if (v === undefined) {
      await start(p, 'interp-08');
      await label(p, await E(p, 'PV.state.order[0]'), U);
      check(await E(p, 'PV.state.repl.log.length===0 && PV.state.order.length===23'), '  labelling every point: Unclear brings in nothing');
    }
    await p.close();
  }

  /* ---------- 8. a points file without a group column (0.2.0 interpreters file) ---------- */
  p = await setup(DIR + '/old_points.csv', {});
  const o8 = await E(p, '({mode:PV._test.spareMode(), can:PV._test.canReplace(), dis:document.querySelector("#pspare option[value=replace]").disabled, txt:document.getElementById("stepBody").innerText, set:PV._test.labelSet().length, proj:PV._test.projectObject().points.spares})');
  check(o8.mode === 'out' && !o8.can && o8.dis && /Replacing unclear points is not available for this file/.test(o8.txt) && o8.set === 20 && o8.proj === 'left out', 'a points file with no group column: the 0.2.0 default (left out), the replace choice is greyed out and says why');
  await p.close();

  /* ---------- 9. a spare point withdrawn before it was labelled: not in the labels CSV, as in labels.not_used ---------- */
  p = await setup(DIR + '/spares_points.csv', {});
  await start(p, 'interp-09');
  await label(p, 'P003', U); await label(p, 'P003', '2');
  const o9 = await E(p, '({log:PV.state.repl.log.map(e=>e.event+":"+e.point_id+">"+(e.replaced_by||"")).join(), csv:PV._test.labelsCsv(), rec:JSON.parse(PV._test.recordJson())})');
  check(o9.log === 'replaced:P003>B002,withdrawn:P003>B002' && !o9.csv.split(/\r?\n/).some((l) => l.split(',')[0] === 'B002') && o9.rec.labels.not_used === 0,
    'B002 withdrawn before it got a label: no row in the labels CSV, and labels.not_used is 0 in the record');
  await p.close();

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' || ') : ''));
  console.log(failures ? failures + ' CHECKS FAILED' : 'ALL CHECKS PASSED');
  await browser.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
