// Point Verification: end-to-end test of the rules of the interface on all three pages. AGPL-3.0-or-later
//   node tests/e2e_ui_rules.js
// With the demo data, in every step of sample.html, compare.html and index.html: at most one primary (blue) button,
// every visible form control has a label a screen reader can read, the page does not scroll sideways at 1366 px and
// no text holds a long dash. The file buttons (labels over a hidden file input) are tab stops, and Enter or Space
// opens the file dialog. On the labelling page a resize (the window, or the AI panel) keeps a class, a confidence
// and a note that are not saved yet. Needs no network: every request that is not a local file is refused.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = path.join(__dirname, '_shots', 'ui_rules');
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };

/* what one screen shows: the primary buttons that can be pressed, the controls without a label, sideways overflow, long dashes */
const AUDIT = () => {
  const vis = (e) => { if (!e || !e.getClientRects().length) return false; const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none'; };
  const named = (e) => !!(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.title || (e.id && document.querySelector('label[for="' + CSS.escape(e.id) + '"]')) || e.closest('label'));
  const inAi = (e) => !!e.closest('#aiMain, .aidrawer, #aiPanel');
  return {
    pri: [...document.querySelectorAll('.btn.pri')].filter((b) => vis(b) && !b.disabled && !inAi(b)).map((b) => b.textContent.trim().replace(/\s+/g, ' ')),
    unl: [...document.querySelectorAll('input, select, textarea')].filter((e) => vis(e) && e.type !== 'hidden' && e.type !== 'file' && !named(e)).map((e) => e.tagName.toLowerCase() + '#' + (e.id || e.className)),
    wide: document.documentElement.scrollWidth - innerWidth, dash: /[\u2014\u2013]/.test(document.body.innerText)
  };
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: [], defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600000, timeout: 180000 });
  const errs = [], net = [];
  const open = async (file) => {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    await p.setRequestInterception(true);
    p.on('request', (r) => { if (/^(file|data|blob):/.test(r.url())) r.continue(); else { net.push(r.url()); r.abort('blockedbyclient'); } });
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    await sleep(300);
    return p;
  };
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 120000, polling: 100 });
  const E = (p, e) => p.evaluate(e);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(300); };
  /* one screen: the rule, and the one primary button it should have (null: none) */
  async function screen(p, name, want) {
    const a = await p.evaluate(AUDIT);
    const priOk = want === undefined ? a.pri.length <= 1 : want === null ? a.pri.length === 0 : a.pri.length === 1 && a.pri[0] === want;
    check(priOk && !a.unl.length && a.wide <= 0 && !a.dash, name + ': ' + (a.pri.length ? 'primary button "' + a.pri.join('", "') + '"' : 'no primary button') + ', every control labelled, no sideways scroll, no long dash' +
      (a.unl.length ? ' | without a label: ' + a.unl.join(', ') : '') + (a.wide > 0 ? ' | ' + a.wide + ' px too wide' : '') + (a.dash ? ' | long dash' : ''));
  }
  const foc = (p) => p.evaluate(() => { const a = document.activeElement; return { tag: a.tagName, f: a.getAttribute('for') || '', role: a.getAttribute('role') || '', text: (a.textContent || '').trim().slice(0, 30), ring: getComputedStyle(a).outlineStyle }; });
  async function tabTo(p, test, max) { for (let i = 0; i < (max || 80); i++) { await p.keyboard.press('Tab'); const a = await foc(p); if (test(a)) return a; } return null; }
  /* the first wait on a page switches on the interception of the file dialog: it gets a moment before the key is pressed,
     or on a loaded machine the dialog opens before the test can see it */
  async function opens(p, key) { const w = p.waitForFileChooser({ timeout: 10000 }).catch(() => null); await sleep(250); await p.keyboard.press(key); return w; }

  /* ---------- sample.html ---------- */
  console.log('sample.html');
  let p = await open('sample.html');
  await screen(p, 'step 1, no map', 'Choose the map');
  let a = await tabTo(p, (x) => x.tag === 'LABEL' && x.f === 'mfile');
  check(!!a && a.role === 'button' && a.ring === 'solid', 'Tab reaches "Choose the map", shown with a focus ring');
  let fc = a ? await opens(p, 'Enter') : null;
  check(!!fc, 'Enter on it opens the file dialog');
  if (fc) await fc.accept([DEMO + '/worldcover_2021_v200_lesvos_demo.tif']); else await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif');
  await W(p, 'PV.smpState.areaState === "done"');
  fc = null;
  await screen(p, 'step 1, map open', 'Continue');
  await step(p, 1); await screen(p, 'step 2, no area', 'Choose the polygons');
  await sleep(900);                                     // the map of the step is set up; a step drawn again would drop the focus
  for (let i = 0; i < 3 && !fc; i++) { await E(p, 'document.activeElement.blur()'); a = await tabTo(p, (x) => x.tag === 'LABEL' && x.f === 'afile'); fc = a ? await opens(p, ' ') : null; }
  check(!!fc, 'step 2: Space on "Choose the polygons" opens the file dialog');
  if (fc) await fc.accept([DEMO + '/aoi_demo.geojson']); else await (await p.$('#afile')).uploadFile(DEMO + '/aoi_demo.geojson');
  await W(p, '!!PV.smpState.aoi && PV.smpState.areaState === "done"');
  await screen(p, 'step 2, area open', 'Continue');
  await step(p, 2); await screen(p, 'step 3', 'Continue');
  await step(p, 3); await screen(p, 'step 4', 'Continue');
  await step(p, 4); await screen(p, 'step 5', 'Continue');
  await step(p, 5); await screen(p, 'step 6, before the draw', 'Draw the points');
  await p.$eval('#seed', (e) => { e.value = '4321'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || !!document.getElementById("sfew")', 180000);
  if (await p.$('#sfew')) { await screen(p, 'step 6, a class is short', 'Take fewer in that class only'); await p.click('#sfew'); await W(p, 'PV.smpState.draw.state === "done" && !!PV.smpState.out', 180000); }
  await sleep(400);
  await screen(p, 'step 6, points drawn', 'Download all (4 files)');                 // since 0.4.5: one button saves the four files
  check(await E(p, '["draw", "dint", "dcsv", "dgj", "djson", "dprint"].every((id) => { const b = document.getElementById(id); return !!b && !b.classList.contains("pri"); })'), 'step 6: Draw again, the four single files and the plan are plain buttons');
  await p.screenshot({ path: path.join(OUT, 'sample_step6.png') });
  await p.close();

  /* ---------- compare.html ---------- */
  console.log('compare.html');
  p = await open('compare.html');
  await screen(p, 'step 1, no map', 'Choose the map');
  await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV._cmp.S.map || PV._cmp.S.mapErr'); await sleep(300);
  await screen(p, 'step 1, map open', 'Continue');
  await step(p, 1); await screen(p, 'step 2, no labels', 'Choose labels and records');
  a = await tabTo(p, (x) => x.tag === 'LABEL' && x.f === 'lfile');
  fc = a ? await opens(p, 'Enter') : null;
  check(!!fc && fc.isMultiple(), 'step 2: Enter on "Choose labels and records" opens the file dialog, for several files');
  const L = ['synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'].map((f) => DEMO + '/' + f);
  if (fc) await fc.accept(L); else await (await p.$('#lfile')).uploadFile(...L);
  await W(p, 'PV._cmp.S.labels.length === 2'); await sleep(600);
  await screen(p, 'step 2, labels open', 'Continue');
  await step(p, 2); await sleep(1200); await screen(p, 'step 3', 'Continue');
  await step(p, 3); await sleep(300); await screen(p, 'step 4, mapping not confirmed', 'I have checked this mapping');
  const wd = await E(p, 'Math.min(...[...document.querySelectorAll(".maptab input[data-nm]")].map((i) => i.getBoundingClientRect().width))');
  check(wd >= 150, 'step 4: the name of a map class has room to be read (' + Math.round(wd) + ' px)');
  await p.click('#confirmMap'); await sleep(300);
  await screen(p, 'step 4, mapping confirmed', 'Continue');
  check(await E(p, 'document.getElementById("confirmMap").textContent === "Mapping confirmed" && !document.getElementById("confirmMap").classList.contains("pri")'), 'step 4: "Mapping confirmed" is a plain button then');
  await step(p, 4); await screen(p, 'step 5, no design chosen');
  await p.click('#dstrat'); await W(p, '!!PV._cmp.S.areas', 60000).catch(() => {}); await sleep(300);
  await screen(p, 'step 5, stratified', 'Continue');
  await step(p, 5); await W(p, 'PV.cmpState.html', 120000); await sleep(600);
  await screen(p, 'step 6, report, warnings not accepted', null);                    // since 0.4.5: no primary button on a draft, the tick comes first
  await p.click('#wack'); await W(p, 'PV.cmpState.html && !PV._cmp.isDraft()', 120000); await sleep(600);
  await screen(p, 'step 6, report, warnings accepted', 'Download all (3 files)');
  await p.close();

  /* ---------- index.html ---------- */
  console.log('index.html');
  p = await open('index.html');
  await screen(p, 'start page', null);
  a = await tabTo(p, (x) => x.tag === 'LABEL' && x.f === 'projFile', 30);
  fc = a ? await opens(p, 'Enter') : null;
  check(!!fc, 'start page: Tab reaches the card "Label points for a project" and Enter opens the file dialog');
  if (fc) await fc.cancel();
  await p.click('#pathCoord'); await sleep(300);
  await screen(p, 'step 1, no raster', null);
  await E(p, 'document.activeElement.blur()');
  a = await tabTo(p, (x) => x.tag === 'LABEL' && /^Choose file/.test(x.text));
  fc = a ? await opens(p, 'Enter') : null;
  check(!!fc, 'step 1: Enter on "Choose file" opens the file dialog');
  if (fc) await fc.accept([DEMO + '/sentinel2_l2a_lesvos_demo.tif']); else await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif');
  await W(p, 'PV.state.R'); await sleep(300);
  await screen(p, 'step 1, raster open', 'Continue');
  await step(p, 1); await screen(p, 'step 2', 'Continue');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_wgs84.geojson'); await W(p, 'PV.state.built'); await sleep(300);
  await screen(p, 'step 3', 'Continue');
  await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await screen(p, 'step 4', 'Continue');
  await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(300);
  await screen(p, 'step 5', 'Continue');
  await step(p, 5); await p.type('#iid', 'ui-01'); await W(p, 'PV.state.stretchState === "done"');
  await W(p, '!document.getElementById("startBtn").disabled', 30000);
  await screen(p, 'step 6', 'Start labelling');
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && PV.state.order.length'); await sleep(1500);
  await screen(p, 'labelling', null);
  /* a class and a note not saved yet stay through a resize; so do the confidence and the question to save */
  await p.keyboard.press('2'); await sleep(100);
  await p.click('#lnote'); await p.keyboard.type('seen from the road'); await p.keyboard.press('Escape');
  await p.setViewport({ width: 1500, height: 800 }); await sleep(800);
  let st = await E(p, '({ pend: PV.state.pend, note: document.getElementById("lnote").value, sel: document.querySelector("#lcls .cb.sel") ? document.querySelector("#lcls .cb.sel").getAttribute("data-l") : "" })');
  check(st.pend && st.pend.l === 'Shrubland' && st.note === 'seen from the road' && st.sel === 'Shrubland', 'a resize keeps the class chosen and the note typed, before they are saved (' + JSON.stringify(st.pend) + ', "' + st.note + '")');
  await p.keyboard.press('m'); await sleep(150);
  await p.setViewport({ width: 1366, height: 768 }); await sleep(800);
  st = await E(p, '({ pend: PV.state.pend, ask: document.getElementById("lconfirm").classList.contains("on"), note: document.getElementById("lnote").value })');
  check(st.pend && st.pend.c === 'medium' && st.ask && st.note === 'seen from the road', 'and the confidence with the question to save it');
  await screen(p, 'labelling, the question to save', 'Save (Enter)');
  await p.keyboard.press('Enter'); await sleep(600);
  const saved = await E(p, 'JSON.stringify(Object.values(PV.state.labels)[0] || null)');
  check(/"label":"Shrubland","confidence":"medium","note":"seen from the road"/.test(saved), 'Enter saves them: ' + saved);
  await E(p, 'document.querySelector("#s-label .rail [data-go=done]").click()'); await sleep(300);
  await screen(p, 'export', 'Download all (2 files)');                               // since 0.4.5: labels and record with one button
  await p.close();

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  check(net.every((u) => /arcgisonline|openstreetmap|tile/.test(u)), 'no request leaves the computer except the background map tiles, which the test refuses (' + net.length + ' refused)' + (net.find((u) => !/arcgisonline|openstreetmap|tile/.test(u)) ? ': ' + net.find((u) => !/arcgisonline|openstreetmap|tile/.test(u)) : ''));
  await browser.close();
  console.log(fails ? fails + ' of ' + n + ' FAILED' : 'ALL PASSED (' + n + ' checks)');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
