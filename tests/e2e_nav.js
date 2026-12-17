// Point Verification: end-to-end test of the browser's Back and Forward buttons and of the step list that stays in view. AGPL-3.0-or-later
//   node tests/e2e_nav.js
// On sample.html, compare.html and index.html: every step is a history entry with a hash (#step-1 ...; on index.html
// also the start screen without a hash, #label and #done). Back and Forward move between them without reloading, so the
// files that are open stay open. Labelling cannot be reached with Forward while a check blocks it. index.html#prepare
// opens "Prepare your files". The step list stays at the top of the window while a long step scrolls.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = path.join(__dirname, '_shots');
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MAP = DEMO + '/worldcover_2021_v200_lesvos_demo.tif', RAS = DEMO + '/sentinel2_l2a_lesvos_demo.tif', PTS = DEMO + '/points_demo_wgs84.geojson', CLS = DEMO + '/classes_demo.json';
const LABELS = DEMO + '/synthetic_labels_interp-A.csv';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 900 }, protocolTimeout: 300000 });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = [];
  const open = async (file) => {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(file + ' console: ' + m.text()); });
    await p.goto('file:///' + ROOT + '/' + file);
    return p;
  };
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 120000, polling: 100 });
  const E = (p, e) => p.evaluate(e);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(200); };
  /* Back and Forward of the browser; a reload would show in the navigation counter of the page */
  const back = async (p) => { await p.goBack({ timeout: 3000 }).catch(() => {}); await sleep(300); };
  const fwd = async (p) => { await p.goForward({ timeout: 3000 }).catch(() => {}); await sleep(300); };
  const where = (p) => E(p, '({ hash: location.hash, cur: (document.querySelector("#stepList button.cur") || {}).dataset ? +document.querySelector("#stepList button.cur").dataset.step : null, screen: (document.querySelector(".screen.on") || {}).id || "", nav: performance.getEntriesByType("navigation").length, mark: window.__mark || 0 })');
  /* the step list keeps its place at the top of the window while the page scrolls */
  async function sticky(p, label) {
    await E(p, 'window.scrollTo(0, document.documentElement.scrollHeight)'); await sleep(200);
    const s = await E(p, '(() => { const r = document.querySelector(".steps").getBoundingClientRect(); return { top: Math.round(r.top), h: Math.round(r.height), scrolled: Math.round(window.scrollY), page: document.documentElement.scrollHeight, view: innerHeight, btn: document.querySelector("#stepList button").getBoundingClientRect().top }; })()');
    check(s.scrolled > 100 && Math.abs(s.top) <= 1 && s.btn >= 0 && s.btn < 120, label + ': the step list stays at the top while the page scrolls (scrolled ' + s.scrolled + ' px, list at ' + s.top + ' px)');
    await p.screenshot({ path: path.join(OUT, 'nav_sticky_' + label.replace(/\W+/g, '_') + '.png') });
    await E(p, 'window.scrollTo(0, 0)');
  }

  /* ---------- sample.html ---------- */
  console.log('sample.html');
  let p = await open('sample.html');
  await E(p, 'window.__mark = 1');                             // gone after a reload
  let w = await where(p);
  check(w.hash === '#step-1' && w.cur === 0, 'opens on step 1 with #step-1 (' + w.hash + ')');
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, 'PV.smpState.areaState === "done"');
  await step(p, 2);
  await p.click('#fw'); await sleep(200);
  w = await where(p);
  check(w.hash === '#step-4' && w.cur === 3, 'step 3 then Continue: #step-4');
  await back(p); w = await where(p);
  check(w.hash === '#step-3' && w.cur === 2 && w.mark === 1, 'Back: step 3, the page was not reloaded');
  await back(p); w = await where(p);
  check(w.hash === '#step-1' && w.cur === 0, 'Back again: step 1');
  check(await E(p, '!!PV.smpState.map && PV.smpState.map.name === "worldcover_2021_v200_lesvos_demo.tif" && PV.smpState.classes.length > 2'), 'the map stays open, with its classes');
  await fwd(p); await fwd(p); w = await where(p);
  check(w.hash === '#step-4' && w.cur === 3 && w.mark === 1, 'Forward twice: step 4 again, the design shows (' + await E(p, 'document.querySelector("#stepBody h2").textContent') + ')');
  check(await E(p, '!!document.getElementById("dtab")'), 'step 4 shows its table, so the class areas are still there');
  await step(p, 2);
  check(await E(p, '(() => { const k = document.querySelector(".pvmap-key"); return !!k && !k.classList.contains("hidden") && /Dashed line: the edge of the map file/.test(k.textContent); })()'), 'the map has a one-line key for the dashed outline (the edge of the map file)');
  await sticky(p, 'sample.html step 3');
  await p.close();

  /* ---------- compare.html ---------- */
  console.log('compare.html');
  p = await open('compare.html');
  await E(p, 'window.__mark = 1');
  w = await where(p);
  check(w.hash === '#step-1' && w.cur === 0, 'opens on step 1 with #step-1');
  await (await p.$('#mfile')).uploadFile(MAP);
  await W(p, 'PV._cmp.S.map || PV._cmp.S.mapErr');
  await step(p, 1);
  await (await p.$('#lfile')).uploadFile(LABELS);
  await sleep(800);
  await step(p, 3);
  w = await where(p);
  check(w.hash === '#step-4' && w.cur === 3, 'step 2, then step 4: #step-4');
  await back(p); w = await where(p);
  check(w.hash === '#step-2' && w.cur === 1 && w.mark === 1, 'Back: step 2, not reloaded');
  check(await E(p, '!!PV._cmp.S.map && PV._cmp.S.map.name === "worldcover_2021_v200_lesvos_demo.tif"'), 'the map stays open');
  check(await E(p, 'JSON.stringify(PV._cmp.S).indexOf("synthetic_labels_interp-A.csv") >= 0'), 'the labels file stays open');
  await back(p); w = await where(p);
  check(w.hash === '#step-1' && w.cur === 0, 'Back again: step 1');
  await fwd(p); w = await where(p);
  check(w.hash === '#step-2' && w.cur === 1, 'Forward: step 2');
  await sticky(p, 'compare.html step 2');
  await p.close();

  /* ---------- index.html ---------- */
  console.log('index.html');
  p = await open('index.html');
  await E(p, 'window.__mark = 1');
  w = await where(p);
  check(w.hash === '' && w.screen === 's-start', 'start screen, no hash');
  await p.click('#pathCoord'); await sleep(200);
  w = await where(p);
  check(w.hash === '#step-1' && w.screen === 's-setup', 'Set up a labelling project: #step-1');
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built');
  w = await where(p);
  check(w.hash === '#step-3', 'step 3: #step-3');
  await back(p); w = await where(p);
  check(w.hash === '#step-1' && w.cur === 0 && w.screen === 's-setup' && w.mark === 1, 'Back: step 1, not reloaded');
  check(await E(p, '!!PV.state.R && !!PV.state.built'), 'raster and points stay open');
  await back(p); w = await where(p);
  check(w.hash === '' && w.screen === 's-start', 'Back again: the start screen');
  await fwd(p); w = await where(p);
  check(w.hash === '#step-1' && w.screen === 's-setup' && w.cur === 0, 'Forward: setup step 1');
  await fwd(p); w = await where(p);
  check(w.hash === '#step-3' && w.cur === 2, 'Forward: step 3');
  check(await E(p, '!!PV.state.R && !!PV.state.built'), 'raster and points still open');
  await step(p, 3); await W(p, 'PV.state.check.state === "done"');
  await sticky(p, 'index.html step 4');
  await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(300);
  await step(p, 5); await p.type('#iid', 'nav-01'); await W(p, 'PV.state.stretchState === "done"');
  await W(p, '!!document.getElementById("startBtn") && !document.getElementById("startBtn").disabled', 30000).catch(() => {});
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && PV.state.order.length');
  w = await where(p);
  check(w.hash === '#label' && w.screen === 's-label', 'Start labelling: #label');
  const order = await E(p, 'PV.state.order.join(",")');
  await back(p); w = await where(p);
  check(w.hash === '#step-6' && w.screen === 's-setup' && w.cur === 5 && w.mark === 1, 'Back from labelling: setup step 6, not reloaded');
  await fwd(p); await W(p, 'document.querySelector("#s-label.on") && PV.state.order.length', 20000).catch(() => {});
  w = await where(p);
  check(w.hash === '#label' && w.screen === 's-label' && order === await E(p, 'PV.state.order.join(",")'), 'Forward: labelling again, the same order of points');
  await E(p, 'document.querySelector("#s-label .rail [data-go=done]").click()'); await sleep(300);
  w = await where(p);
  check(w.hash === '#done' && w.screen === 's-done', 'Finish and export: #done');
  await back(p); w = await where(p);
  check(w.hash === '#label' && w.screen === 's-label', 'Back: labelling');
  /* labelling is locked while a check blocks it: Forward does not open it */
  await back(p); w = await where(p);
  check(w.hash === '#step-6' && w.cur === 5, 'Back: step 6');
  await p.$eval('#iid', (e) => { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); });
  await sleep(300);
  const blocked = await E(p, '!!document.getElementById("startBtn") && document.getElementById("startBtn").disabled');
  await fwd(p); w = await where(p);
  check(blocked && w.screen === 's-setup' && w.hash === '#step-6', 'without an interpreter id, Forward does not open labelling (stays on #step-6)');
  await p.close();

  p = await open('index.html#prepare');
  await sleep(400);
  const prep = await E(p, '(() => { const d = document.getElementById("prepare"); return { open: d && d.open, text: d ? d.innerText : "", hash: location.hash, top: d ? Math.round(d.getBoundingClientRect().top) : null }; })()');
  check(prep.open && prep.hash === '#prepare' && prep.top < 400, 'index.html#prepare opens "Prepare your files" and shows it');
  await p.screenshot({ path: path.join(OUT, 'nav_prepare.png') });
  await p.close();

  check(errs.length === 0, 'no page errors' + (errs.length ? ':\n     ' + errs.join('\n     ') : ''));
  await browser.close();
  console.log(fails ? 'FAILED: ' + fails + ' of ' + n + ' checks' : 'ALL ' + n + ' CHECKS PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
