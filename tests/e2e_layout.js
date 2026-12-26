// Point Verification: end-to-end test of the three columns of the guided pages and of "Finish". AGPL-3.0-or-later
//   node tests/e2e_layout.js
// index.html (setup), sample.html and compare.html at 1366 x 768, 1920 x 1080 and 2560 x 1080: the steps about 20 %,
// the checks about 22 %, the centre takes the rest (no gap), no sideways scroll; the checks start at the top of their
// column and stay in view while the step scrolls. The two borders move with the mouse and with the keyboard, within
// their limits; either side column hides and comes back (with a visible, labelled button); widths and hidden columns
// come back after a reload, per page. A narrow setup area (900 px, the AI panel open at 1366 px) shows two columns with
// the checks under the step, and 700 px one column. "Finish" on the last step of each page: plain, where it goes, and
// its check mark once the files of the step are saved; one primary button per screen; leaving asks first until then.
// Last, the sampling record opened with "load the map of a sampling record" on compare.html keeps a file handle.
// Needs no network (every request that is not a local file is refused). Downloads go to tests/_shots/layout/dl.
// PV_PROFILE: a folder for the browser profile (default: a temporary one of puppeteer).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = path.join(__dirname, '_shots', 'layout'), DL = path.join(OUT, 'dl');
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };
const near = (a, b, d) => Math.abs(a - b) <= d;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  const opts = { executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1366, height: 768 }, protocolTimeout: 600000, timeout: 180000 };
  if (process.env.PV_PROFILE) { opts.userDataDir = path.join(process.env.PV_PROFILE, 'layout_' + Date.now()); fs.mkdirSync(opts.userDataDir, { recursive: true }); }
  const browser = await puppeteer.launch(opts);
  /* the download folder of the whole browser, set before any page opens and again after a page closes */
  const bs = await browser.target().createCDPSession();
  const began = [];
  bs.on('Browser.downloadWillBegin', (e) => began.push(e.suggestedFilename));
  const dlFolder = () => bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL.replace(/\//g, '\\'), eventsEnabled: true });
  await dlFolder();
  const errs = [], dialogs = [];
  let answer = 'accept';                                    // how the test answers "Leave site?"
  async function open(file, vp) {
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    if (vp) await p.setViewport(vp);
    p.on('pageerror', (e) => errs.push(file + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(file + ' console: ' + m.text()); });
    p.on('dialog', (d) => { dialogs.push(d.type()); (answer === 'accept' ? d.accept() : d.dismiss()).catch(() => {}); });
    await p.setRequestInterception(true);
    p.on('request', (r) => { if (/^(file|data|blob):/.test(r.url())) r.continue(); else r.abort('blockedbyclient'); });
    await p.goto('file:///' + ROOT + '/' + file, { timeout: 120000 });
    await p.evaluate(() => localStorage.setItem('pv1:basemap', 'none'));
    await sleep(300);
    return p;
  }
  const close = async (p) => { await p.close(); await dlFolder(); };
  const W = (p, e, ms) => p.waitForFunction(e, { timeout: ms || 120000, polling: 100 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(350); };
  const shot = (p, name) => p.screenshot({ path: path.join(OUT, name + '.png') });
  const COLS = () => {
    const r = (s) => { const e = document.querySelector(s); if (!e || !e.getClientRects().length || getComputedStyle(e).display === 'none') return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    return { su: r('#s-setup .setup'), steps: r('.setup > .steps'), content: r('.setup > .content'), checks: r('.setup > .checks'), h3: r('.setup > .checks h3'),
      showL: r('.pv-show[data-side="l"]'), showR: r('.pv-show[data-side="r"]'), wide: document.documentElement.scrollWidth - innerWidth, st: PV.layout.state(),
      seps: [...document.querySelectorAll('.pv-sep')].map((s) => ({ side: s.dataset.side, now: +s.getAttribute('aria-valuenow'), min: +s.getAttribute('aria-valuemin'), max: +s.getAttribute('aria-valuemax'), vis: !!s.getClientRects().length && getComputedStyle(s).display !== 'none' })),
      focus: document.activeElement ? (document.activeElement.className || '') + '|' + (document.activeElement.getAttribute('aria-label') || '') : '' };
  };
  const cols = (p) => E(p, COLS);
  const PRI = () => { const vis = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'; return [...document.querySelectorAll('.btn.pri')].filter((b) => vis(b) && !b.disabled && !b.closest('.aidrawer')).map((b) => b.textContent.trim()); };
  const pri = (p) => E(p, PRI);
  const pct = (c, k) => (100 * c[k].w) / c.su.w;

  /* the pages with something open, so that the steps are long enough to scroll */
  async function openWith(file, vp) {
    const p = await open(file, vp);
    await E(p, (f) => localStorage.removeItem('pv1:layout:' + f), file === 'index.html' ? 'label' : file.replace('.html', ''));
    if (file === 'sample.html') {
      await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif');
      await W(p, 'PV.smpState.areaState === "done"');
      await step(p, 3);
    } else if (file === 'compare.html') {
      await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV._cmp.S.map');
      await step(p, 1);
      await (await p.$('#lfile')).uploadFile(...['synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-A.json', 'synthetic_record_interp-B.json'].map((f) => DEMO + '/' + f));
      await W(p, 'PV._cmp.S.labels.length === 2'); await sleep(400);
    } else {
      await p.click('#pathCoord'); await sleep(300);
      await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R');
      await step(p, 2); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_wgs84.geojson'); await W(p, 'PV.state.built');
      await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(300);
    }
    await E(p, 'PV.layout.apply()'); await sleep(200);
    return p;
  }

  /* ---------- 1. three columns at three sizes, on the three pages ---------- */
  console.log('1. three columns at 1366 x 768, 1920 x 1080 and 2560 x 1080');
  for (const [w, h] of [[1366, 768], [1920, 1080], [2560, 1080]]) {
    for (const file of ['index.html', 'sample.html', 'compare.html']) {
      const p = await openWith(file, { width: w, height: h });
      await E(p, () => window.scrollTo(0, 0)); await sleep(150);
      const c = await cols(p);
      const gapL = c.content.l - c.steps.r, gapR = c.checks.l - c.content.r;
      check(!c.st.narrow && near(pct(c, 'steps'), 20, 0.6) && near(pct(c, 'checks'), 22, 0.6) && gapL >= 0 && gapL <= 10 && gapR >= 0 && gapR <= 10 && c.wide <= 0,
        file + ' ' + w + ' x ' + h + ': steps ' + Math.round(c.steps.w) + ' px (' + pct(c, 'steps').toFixed(1) + ' %), centre ' + Math.round(c.content.w) + ' px, checks ' + Math.round(c.checks.w) + ' px (' + pct(c, 'checks').toFixed(1) + ' %), gaps ' + Math.round(gapL) + ' and ' + Math.round(gapR) + ' px, no sideways scroll (' + c.wide + ')');
      check(near(c.checks.t, c.su.t, 1) && c.h3 && c.h3.t - c.checks.t < 40, file + ' ' + w + ': the checks start at the top of their column (' + Math.round(c.checks.t - c.su.t) + ' px)');
      await shot(p, file.replace('.html', '') + '_' + w);
      /* scrolled to the end: the step list and the checks stay at the top of the window */
      const tall = await E(p, 'document.documentElement.scrollHeight - innerHeight');
      if (tall > 150) {
        await E(p, () => window.scrollTo(0, document.documentElement.scrollHeight)); await sleep(250);
        const s = await cols(p), y = await E(p, 'Math.round(scrollY)');
        check(y > 100 && near(s.checks.t, 0, 1) && near(s.steps.t, 0, 1) && s.h3 && s.h3.t >= 0 && s.h3.t < 40, file + ' ' + w + ': scrolled ' + y + ' px, the steps and the checks stay at the top (' + Math.round(s.steps.t) + ', ' + Math.round(s.checks.t) + ' px)');
        if (w === 1366) await shot(p, file.replace('.html', '') + '_' + w + '_scrolled');
      } else check(true, file + ' ' + w + ': the step fits the window (nothing to scroll)');
      /* Resolve disagreements is a screen of its own, without side columns: its cards keep a width that is easy to read */
      if (file === 'compare.html' && w === 2560 && await p.$('[data-resolve]')) {
        await E(p, 'document.querySelector("[data-resolve]").click()'); await W(p, 'document.querySelector("#s-resolve.on")'); await sleep(300);
        const rw = await E(p, 'Math.round(document.getElementById("rsBody").getBoundingClientRect().width)');
        check(rw > 700 && rw <= 980, file + ' ' + w + ': the Resolve screen keeps its width (' + rw + ' px)');
      }
      await close(p);
    }
  }

  /* ---------- 2. the borders, by mouse and keyboard; hiding and showing; kept after a reload ---------- */
  console.log('2. the borders and the side columns (sample.html, 1366 x 768)');
  let p = await openWith('sample.html', { width: 1366, height: 768 });
  const sepAt = async (side) => E(p, (s) => { const b = document.querySelector('.pv-sep[data-side="' + s + '"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: 300 }; }, side);
  async function drag(side, toPct) {
    const a = await sepAt(side), su = (await cols(p)).su;
    const x = side === 'l' ? su.l + (su.w * toPct) / 100 : su.r - (su.w * toPct) / 100;
    await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move((a.x + x) / 2, a.y, { steps: 4 }); await p.mouse.move(x, a.y, { steps: 4 }); await p.mouse.up(); await sleep(250);
    return cols(p);
  }
  let c = await drag('l', 26);
  check(near(pct(c, 'steps'), 26, 0.4) && near(c.st.l, 26, 0.4) && c.seps[0].now === 26, 'mouse: the steps border follows the pointer to 26 % (' + pct(c, 'steps').toFixed(1) + ' %, aria-valuenow ' + c.seps[0].now + ')');
  /* taken anywhere in its gutter, the border moves as much as the pointer: it does not jump under it */
  const x0 = (await sepAt('l')).x;
  await p.mouse.move(x0 + 3, 300); await p.mouse.down(); await p.mouse.move(x0 - 20, 300, { steps: 4 }); await p.mouse.move(x0 - 37, 300, { steps: 4 }); await p.mouse.up(); await sleep(250);
  const moved = (await sepAt('l')).x - x0;
  check(near(moved, -40, 1), 'mouse: a drag of 40 px moves the border by 40 px (' + moved.toFixed(1) + ')');
  c = await drag('l', 45);
  check(c.st.l <= 30 && near(pct(c, 'steps'), c.seps[0].max, 0.6) && near(c.content.w, 640, 1.5), 'mouse: past its limit the steps column stops at ' + c.st.l.toFixed(1) + ' %: on this screen the centre keeps 640 px (' + Math.round(c.content.w) + ')');
  c = await drag('l', 4);
  check(near(c.st.l, 14, 0.01) && c.steps.w >= 170, 'mouse: the other way it stops at 14 % (' + Math.round(c.steps.w) + ' px)');
  c = await drag('r', 18);
  check(near(pct(c, 'checks'), 18, 0.4) && near(c.st.r, 18, 0.4), 'mouse: the checks border follows the pointer to 18 % (' + pct(c, 'checks').toFixed(1) + ' %)');
  c = await drag('r', 3);
  check(c.st.r >= 16 && c.checks.w >= 219, 'mouse: the checks column keeps at least 220 px (' + Math.round(c.checks.w) + ' px, ' + c.st.r.toFixed(1) + ' %)');
  c = await drag('r', 70);
  check(near(c.st.r, 32, 0.01) && c.wide <= 0, 'mouse: the checks column stops at 32 % (' + c.st.r + '), no sideways scroll');
  /* the keyboard */
  await E(p, () => document.querySelector('.pv-sep[data-side="l"]').focus());
  const kv = () => E(p, () => [...document.querySelectorAll('.pv-sep')].map((s) => +s.getAttribute('aria-valuenow')));
  const a0 = (await kv())[0];
  await p.keyboard.press('ArrowRight'); const a1 = (await kv())[0];
  await p.keyboard.down('Shift'); await p.keyboard.press('ArrowRight'); await p.keyboard.up('Shift'); const a2 = (await kv())[0];
  await p.keyboard.press('ArrowLeft'); const a3 = (await kv())[0];
  check(a1 === a0 + 1 && a2 === a1 + 5 && a3 === a2 - 1, 'keyboard on the steps border: ArrowRight +1, Shift + ArrowRight +5, ArrowLeft -1 (' + [a0, a1, a2, a3].join(', ') + ')');
  await p.keyboard.press('End'); const aEnd = await cols(p);
  await p.keyboard.press('Home'); const aHome = await cols(p);
  check(aEnd.seps[0].now === aEnd.seps[0].max && aHome.seps[0].now === aHome.seps[0].min && aHome.seps[0].min === 14, 'Home and End: the limits of the column (' + aHome.seps[0].min + ' to ' + aEnd.seps[0].max + ' %)');
  await E(p, () => document.querySelector('.pv-sep[data-side="r"]').focus());
  const r0 = (await kv())[1];
  await p.keyboard.press('ArrowLeft'); const r1 = (await kv())[1];
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight'); const r2 = (await kv())[1];
  check(r1 === Math.min(r0 + 1, 32) && r2 === r1 - 2, 'keyboard on the checks border: ArrowLeft widens the checks, ArrowRight narrows them (' + [r0, r1, r2].join(', ') + ')');
  const sepInfo = await E(p, () => [...document.querySelectorAll('.pv-sep')].map((s) => s.getAttribute('role') + '|' + s.getAttribute('aria-orientation') + '|' + s.tabIndex + '|' + s.getAttribute('aria-label')));
  check(sepInfo.join(';') === 'separator|vertical|0|Resize the steps column;separator|vertical|0|Resize the checks column', 'the borders are focusable separators with a name: ' + sepInfo.join('; '));
  /* set known widths, then a reload */
  await E(p, () => document.querySelector('.pv-sep[data-side="r"]').focus());
  await p.keyboard.press('Home'); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowLeft');      // the floor of 220 px (16.1 %) + 3; first, so that the steps have room
  await E(p, () => document.querySelector('.pv-sep[data-side="l"]').focus());
  await p.keyboard.press('Home'); for (let i = 0; i < 9; i++) await p.keyboard.press('ArrowRight');     // 23 %
  const before = (await cols(p)).st;
  answer = 'accept';
  await p.reload(); await sleep(600);
  let after = (await cols(p)).st;
  check(near(after.l, before.l, 0.05) && near(after.r, before.r, 0.05) && near(after.l, 23, 0.05), 'after a reload the widths come back (steps ' + after.l + ' %, checks ' + after.r + ' %)');
  /* the card of the saved session in step 1: the blue button that opens the map stays in view on a laptop screen */
  const CARD = () => { const b = [...document.querySelectorAll('#stepBody .btn.pri')].find((x) => /Choose the map/.test(x.textContent)), r = b && b.getBoundingClientRect(); return { card: !!document.getElementById('sess'), shut: !!document.querySelector('.gbox.shut'), bottom: r ? Math.round(r.bottom) : -1, h: innerHeight }; };
  const cs = await E(p, CARD);
  check(cs.card && cs.shut && cs.bottom > 0 && cs.bottom <= cs.h, 'sample.html at 1366 x 768 with the card "Continue where you left off": "What goes here" drawn closed, the blue "Choose the map" in view (bottom ' + cs.bottom + ' of ' + cs.h + ' px)');
  await shot(p, 'sample_card_1366');
  const stored = await E(p, 'localStorage.getItem("pv1:layout:sample")');
  check(/"l":23/.test(stored) && /"lh":false/.test(stored), 'kept in this browser as a page preference: pv1:layout:sample = ' + stored);
  /* hide and show */
  await p.click('.pv-hide.l'); await sleep(250);
  c = await cols(p);
  check(!c.steps && c.showL && c.showL.w >= 20 && /pv-show\|Show the steps/.test(c.focus) && (await E(p, 'document.querySelector(".pv-show[data-side=l]").innerText.replace(/\\s+/g, "")')) === '›Steps' && c.wide <= 0,
    'Hide the steps: the column goes, a rail "Steps" with "Show the steps" takes its place and has the focus (' + c.focus + ')');
  const wC = c.content.w;
  await p.click('.pv-hide.r'); await sleep(250);
  c = await cols(p);
  check(!c.checks && c.showR && /Show the checks/.test(c.focus) && c.content.w > wC + 150 && c.wide <= 0, 'Hide the checks: the rail "Checks", and the centre takes the room (' + Math.round(wC) + ' to ' + Math.round(c.content.w) + ' px)');
  await shot(p, 'sample_both_hidden');
  await p.reload(); await sleep(600);
  c = await cols(p);
  check(!c.steps && !c.checks && c.showL && c.showR, 'after a reload both columns are still hidden');
  await p.click('.pv-show[data-side="l"]'); await sleep(250);
  c = await cols(p);
  check(!!c.steps && near(pct(c, 'steps'), 23, 0.4) && /pv-hide l\|Hide the steps/.test(c.focus), 'Show the steps: back at its width, the focus on its Hide button');
  await E(p, () => document.querySelector('.pv-show[data-side="r"]').focus()); await p.keyboard.press('Enter'); await sleep(250);
  c = await cols(p);
  check(!!c.checks && /Hide the checks/.test(c.focus), 'Enter on "Show the checks" brings the checks back');
  await E(p, () => document.querySelector('.pv-sep[data-side="r"]').focus()); await p.keyboard.press('Enter'); await sleep(250);
  c = await cols(p);
  check(!c.checks && /Show the checks/.test(c.focus), 'Enter on the checks border hides the checks (the window splitter pattern)');
  await p.click('.pv-show[data-side="r"]'); await sleep(200);
  await p.mouse.click((await sepAt('l')).x, 300, { count: 2 }); await sleep(250);
  c = await cols(p);
  check(near(c.st.l, 20, 0.01), 'a double-click on the steps border gives the default width back (' + c.st.l + ' %)');
  /* both columns hidden: no white band is left behind the step */
  await p.click('.pv-hide.l'); await p.click('.pv-hide.r'); await sleep(250);
  check(await E(p, 'getComputedStyle(document.querySelector("#s-setup .setup")).backgroundImage') === 'none', 'both columns hidden: nothing of the old columns is drawn behind the step');
  await p.click('.pv-show[data-side="l"]'); await p.click('.pv-show[data-side="r"]'); await sleep(250);
  /* another page keeps its own widths */
  const q = await open('compare.html'); await sleep(300);
  const cc = await E(q, CARD);
  check(cc.card && cc.shut && cc.bottom > 0 && cc.bottom <= cc.h, 'compare.html at 1366 x 768 with the card: the blue "Choose the map" in view (bottom ' + cc.bottom + ' of ' + cc.h + ' px)');
  await shot(q, 'compare_card_1366');
  const cq = await cols(q);
  check(near(cq.st.l, 20, 0.01) && near(cq.st.r, 22, 0.01) && !cq.st.lh && !cq.st.rh, 'compare.html keeps its own widths (the defaults), not those of sample.html');
  await close(q);

  /* ---------- 3. narrow windows ---------- */
  console.log('3. narrow setup areas');
  await p.setViewport({ width: 900, height: 900 }); await sleep(500);
  c = await cols(p);
  check(c.st.narrow && near(c.steps.w, 190, 1) && c.checks.t >= c.content.b - 1 && c.seps.every((s) => !s.vis) && c.wide <= 0, '900 px: two columns, the steps 190 px, the checks under the step, no border to drag, no sideways scroll');
  await shot(p, 'sample_900');
  await p.click('.pv-hide.r'); await sleep(250);
  c = await cols(p);
  check(!c.checks && c.showR && c.showR.w > 500 && c.showR.h < 60, '900 px: hidden checks leave one line "Show the checks" across the page');
  await p.click('.pv-show[data-side="r"]'); await sleep(250);
  await p.setViewport({ width: 700, height: 900 }); await sleep(500);
  c = await cols(p);
  check(c.steps && c.content && c.checks && c.content.l < 40 && c.checks.t > c.content.t && c.wide <= 0 && !(await E(p, '[...document.querySelectorAll(".pv-gut, .pv-hide")].some((e) => e.getClientRects().length)')), '700 px: one column, as before (no borders or hide buttons), no sideways scroll');
  /* between: the centre keeps at least 640 px while there are three columns, else two columns */
  const mid = [];
  for (const w of [1366, 1240, 1130, 1090, 1000]) { await p.setViewport({ width: w, height: 768 }); await sleep(400); const k = await cols(p); mid.push({ w, n: k.st.narrow ? 2 : 3, c: Math.round(k.content.w), wide: k.wide }); }
  check(mid.map((m) => m.n).join('') === '33322' && mid.every((m) => m.c >= 640 && m.wide <= 0), 'three columns down to 1100 px, then two; the centre never under 640 px (' + mid.map((m) => m.w + ': ' + m.n + ' columns, centre ' + m.c).join('; ') + ')');
  await p.setViewport({ width: 1366, height: 768 }); await sleep(500);
  /* the AI panel takes 380 px of a 1366 px window: the setup area is then narrow */
  await E(p, () => { window.__rs = []; window.addEventListener('resize', () => window.__rs.push(PV.layout.state().narrow)); });
  await p.click('#aiBtn'); await sleep(500);
  check((await E(p, 'window.__rs')).slice(-1)[0] === true, 'the page tells its maps to fit after the change to two columns, not only before it');
  c = await cols(p);
  check(c.st.narrow && c.wide <= 0, 'with the AI panel open at 1366 px the setup area (' + Math.round(c.su.w) + ' px) shows two columns, no sideways scroll');
  await p.click('.aid-x'); await sleep(500);
  c = await cols(p);
  check(!c.st.narrow && !!c.checks && c.wide <= 0, 'closed again: three columns');
  await close(p);

  /* the tables of compare.html stay inside the centre at every width of the columns */
  p = await openWith('compare.html', { width: 1366, height: 768 });
  const over = () => E(p, () => { const c = document.querySelector('.setup > .content').getBoundingClientRect(), pad = parseFloat(getComputedStyle(document.querySelector('.setup > .content')).paddingRight); return [...document.querySelectorAll('#stepBody .pv-tw')].map((t) => ({ out: Math.round(t.getBoundingClientRect().right - (c.right - pad)), hid: t.scrollWidth - t.clientWidth, sc: getComputedStyle(t).overflowX })); });
  const tabs = [];
  for (const [w, l, r] of [[1366, 20, 22], [1366, 25, 25], [1366, 30, 32], [1130, 20, 22], [1090, 20, 22]]) {
    await p.setViewport({ width: w, height: 768 });
    await E(p, (l, r) => localStorage.setItem('pv1:layout:compare', JSON.stringify({ l, r, lh: false, rh: false })), l, r);
    await sleep(200);
    for (const i of [1, 3]) {
      if (i === 3) { await step(p, 2); await W(p, 'PV._cmp.S.sample.state === "done"'); }
      await step(p, i); const o = await over();
      tabs.push({ w, l, r, i, n: o.length, out: Math.max(...o.map((x) => x.out)), hid: Math.max(...o.map((x) => x.hid)), sc: o.every((x) => x.sc === 'auto') });
    }
  }
  check(tabs.every((t) => t.n > 0 && t.out <= 0 && t.sc), 'compare.html steps 2 and 4: no table runs under the checks; one that is wider than the centre scrolls in its own frame (' + tabs.map((t) => t.w + ' px ' + t.l + '/' + t.r + ' step ' + (t.i + 1) + ': ' + (t.hid > 0 ? 'scrolls ' + t.hid + ' px' : 'fits')).join('; ') + ')');
  check(tabs.filter((t) => t.i === 1).every((t) => t.hid <= 0), 'the table of interpreters fits without scrolling at all of them');
  await close(p);

  /* ---------- 4. Finish ---------- */
  console.log('4. Finish on the last step of each page');
  /* sample.html */
  p = await openWith('sample.html', { width: 1366, height: 768 });
  await step(p, 5);
  await p.$eval('#seed', (e) => { e.value = '4321'; e.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || !!document.getElementById("sfew")', 180000);
  if (await p.$('#sfew')) { await p.click('#sfew'); await W(p, 'PV.smpState.draw.state === "done" && !!PV.smpState.out', 180000); }
  await sleep(500);
  const recText = await E(p, () => PV._smp.outFiles(PV.smpState.out).json.text);     // a sampling record, for part 6
  let f = await E(p, () => { const b = document.getElementById('fin'); return b && { cls: b.className, text: b.textContent, foot: [...[...document.querySelectorAll('#stepBody > .foot')].pop().querySelectorAll('button')].map((x) => x.textContent), last: document.querySelector('#stepList li:last-child button').classList.contains('fin') }; });
  check(!!f && f.cls === 'btn fin' && f.foot.join(',') === 'Back,Finish' && !f.last, 'sample step 6: "Back" and a plain "Finish" in the foot, no check mark yet');
  check(JSON.stringify(await pri(p)) === '["Download all (4 files)"]', 'sample step 6: one primary button, Download all (4 files)');
  answer = 'dismiss'; dialogs.length = 0;
  await p.click('#fin'); await sleep(800);
  check(dialogs.join() === 'beforeunload' && /sample\.html/.test(p.url()), 'Finish before the files are saved: the browser asks "Leave site?" first (dismissed: the page stays)');
  const n0 = began.length;
  await p.click('#dall'); await sleep(2500);
  f = await E(p, () => ({ cls: document.getElementById('fin').className, before: getComputedStyle(document.getElementById('fin'), '::before').content, last: document.querySelector('#stepList li:last-child button').classList.contains('fin'), lastIc: getComputedStyle(document.querySelector('#stepList li:last-child button'), '::before').content, aria: document.getElementById('fin').getAttribute('aria-label') }));
  check(began.length - n0 === 4 && f.cls === 'btn fin ok' && /\u2713/.test(f.before) && f.last && /\u2713/.test(f.lastIc) && /files of this step are saved/.test(f.aria), 'after Download all (4 files): "✓ Finish", and a green check on step 6 in the list (' + (began.length - n0) + ' downloads)');
  await shot(p, 'sample_finish');
  answer = 'accept'; dialogs.length = 0;
  await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => null), p.click('#fin')]); await sleep(500);
  check(/index\.html$/.test(p.url()) && !dialogs.length && await E(p, '!!document.querySelector("#s-start.on")'), 'Finish goes to the start page, without asking (the four files are saved)');
  await close(p);
  /* compare.html */
  p = await openWith('compare.html', { width: 1366, height: 768 });
  await step(p, 2); await sleep(800); await step(p, 3); await p.click('#confirmMap'); await sleep(300);
  await step(p, 4); await p.click('#dstrat'); await W(p, '!!PV._cmp.S.areas', 60000).catch(() => {}); await sleep(300);
  await step(p, 5); await W(p, 'PV.cmpState.html', 120000); await sleep(600);
  f = await E(p, () => ({ cls: (document.getElementById('fin') || {}).className, foot: [...[...document.querySelectorAll('#stepBody > .foot')].pop().querySelectorAll('button')].map((x) => x.textContent) }));
  check(f.cls === 'btn fin' && f.foot.join(',') === 'Back,Finish' && (await pri(p)).length === 0, 'compare step 6, a draft: "Back" and a plain "Finish", no primary button');
  await p.click('#rall'); await sleep(2000);
  check(!(await E(p, 'document.getElementById("fin").classList.contains("ok")')), 'the draft files saved: no check mark (only the final report counts)');
  await p.click('#wack'); await W(p, 'PV.cmpState.html && !PV._cmp.isDraft()', 120000); await sleep(600);
  check(JSON.stringify(await pri(p)) === '["Download all (4 files)"]' && (await E(p, 'document.getElementById("fin").className')) === 'btn fin', 'warnings accepted: one primary button, Download all (4 files), and Finish still plain');
  answer = 'dismiss'; dialogs.length = 0;
  await p.click('#fin'); await sleep(800);
  check(dialogs.join() === 'beforeunload' && /compare\.html/.test(p.url()), 'Finish before the files of the final report are saved: the browser asks first (dismissed: the page stays)');
  const n1 = began.length;
  await p.click('#rall'); await sleep(2500);
  check(began.length - n1 === 4 && await E(p, 'document.getElementById("fin").classList.contains("ok") && document.querySelector("#stepList li:last-child button").classList.contains("fin") && PV._cmp.reportSaved()'), 'after Download all (4 files): "✓ Finish" and the green check on step 6');
  await step(p, 4); await step(p, 5); await W(p, 'PV.cmpState.html', 120000); await sleep(800);
  check(await E(p, 'document.getElementById("fin").classList.contains("ok")'), 'the report drawn again from the same files keeps the check mark');
  await shot(p, 'compare_finish');
  answer = 'accept'; dialogs.length = 0;
  await Promise.all([p.waitForNavigation({ timeout: 60000 }).catch(() => null), p.click('#fin')]); await sleep(500);
  check(/index\.html$/.test(p.url()) && !dialogs.length, 'Finish goes to the start page without asking (the files of the report are saved; the comparison stays in this browser)');
  await close(p);
  /* index.html: the last step of the setup, and the export screen */
  p = await openWith('index.html', { width: 1366, height: 768 });
  await step(p, 3); await W(p, 'PV.state.check.state === "done"');
  await step(p, 5); await p.type('#iid', 'lay-01'); await W(p, 'PV.state.stretchState === "done"'); await W(p, '!document.getElementById("startBtn").disabled', 30000);
  f = await E(p, () => ({ cls: (document.getElementById('fin') || {}).className, foot: [...[...document.querySelectorAll('#stepBody > .foot')].pop().querySelectorAll('button')].map((x) => x.textContent) }));
  check(f.cls === 'btn fin' && f.foot.join(',') === 'Back,Start labelling,Finish' && JSON.stringify(await pri(p)) === '["Start labelling"]', 'index.html step 6 (coordinator): "Finish" plain beside "Start labelling", the one primary button');
  const n2 = began.length;
  await p.click('#psave'); await sleep(1500);
  check(began.length - n2 === 1 && await E(p, 'document.getElementById("fin").classList.contains("ok") && PV._test.projectSaved()'), 'after Save project file: "✓ Finish"');
  await step(p, 4); await E(p, () => { const c = document.querySelector('[data-v]:not(:checked):not(:disabled)'); if (c) c.click(); }); await step(p, 5); await sleep(300);
  check(!(await E(p, 'document.getElementById("fin").classList.contains("ok")')), 'a setting changed after the save: the check mark goes (the file no longer holds the setup)');
  await p.click('#psave'); await sleep(1500);
  await shot(p, 'index_finish');
  await p.click('#fin'); await sleep(500);
  check(await E(p, () => !!document.querySelector('#s-start.on') && !PV.session.list('setup').some((e) => e.id === PV._test.SETUP.id) && !document.querySelector('[data-setup-go="' + PV._test.SETUP.id + '"]')), 'Finish goes to the start page; with the project file saved the setup is not kept as unfinished');
  await p.click('#pathCoord'); await sleep(300); await step(p, 5); await W(p, '!document.getElementById("startBtn").disabled', 30000);
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && PV.state.order.length'); await sleep(1500);
  await p.keyboard.press('2'); await p.keyboard.press('h'); await p.keyboard.press('Enter'); await sleep(500);
  await E(p, 'document.querySelector("#s-label .rail [data-go=done]").click()'); await sleep(300);
  f = await E(p, () => ({ all: [...document.querySelectorAll('#s-done button')].filter((b) => b.getClientRects().length).map((b) => b.textContent + (b.classList.contains('sm') ? ' (small)' : '')), fin: document.getElementById('dfin').className }));
  check(f.all.join(', ') === 'Download all (2 files), Labels (CSV) (small), Project record (JSON) (small), Back to labelling, Finish' && f.fin === 'btn fin' && JSON.stringify(await pri(p)) === '["Download all (2 files)"]',
    'the export screen: Download all (2 files), the single files small in their own row, Back to labelling and a plain Finish (' + f.all.join(', ') + ')');
  const sz = await E(p, () => ({ all: document.getElementById('dlall').getBoundingClientRect().height, one: document.getElementById('dlcsv').getBoundingClientRect().height, row: document.querySelector('#s-done .rbar.one .muted').textContent }));
  check(sz.one < sz.all && sz.row === 'Single files:', 'the single-file buttons are smaller than Download all (' + Math.round(sz.one) + ' and ' + Math.round(sz.all) + ' px), under "Single files:"');
  check(/^\d+ points have no label yet\.$/.test(await E(p, 'document.getElementById("dleft").textContent')), 'beside Finish: "' + (await E(p, 'document.getElementById("dleft").textContent')) + '" (the check mark means the files are saved, not that every point is labelled)');
  const n3 = began.length;
  await p.click('#dlall'); await sleep(2000);
  check(began.length - n3 === 2 && await E(p, 'document.getElementById("dfin").classList.contains("ok")'), 'after Download all (2 files): "✓ Finish"');
  await shot(p, 'index_export');
  await p.click('#dfin'); await sleep(400);
  check(await E(p, '!!document.querySelector("#s-start.on")'), 'Finish on the export screen goes to the start page');
  /* an interpreter goes on with Start labelling: no Finish in step 6 */
  const proj = await E(p, 'JSON.stringify(Object.assign(PV._test.projectObject(), { made_by: { role: "coordinator", browser: "f0f0f0f0f0f0f0f0" } }))');
  fs.writeFileSync(path.join(OUT, 'layout_project.json'), proj);
  await close(p);
  p = await open('index.html');
  await (await p.$('#projFile')).uploadFile(path.join(OUT, 'layout_project.json')); await W(p, 'document.querySelector("#s-setup.on")');
  await step(p, 5);
  check(!(await E(p, '!!document.getElementById("fin")')), 'an interpreter has no Finish in step 6: Start labelling is what comes next');
  await close(p);

  /* ---------- 5. a toast over a small button ---------- */
  console.log('5. a toast never lies over a control');
  p = await open('index.html', { width: 1366, height: 768 });
  const tp = await E(p, () => {
    const b = document.createElement('button'); b.className = 'btn sm'; b.textContent = 'Under the toast'; b.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:1'; document.body.appendChild(b);
    PV.toast('A message of a few words.'); const t = document.getElementById('toast'), r = t.getBoundingClientRect(), q = b.getBoundingClientRect();
    const out = { up: t.classList.contains('up'), overlap: r.top < q.bottom && r.bottom > q.top && r.left < q.right && r.right > q.left, pe: getComputedStyle(t).pointerEvents };
    b.remove(); PV.toast('Another message.');
    const s = t.getBoundingClientRect(); let hit = 0;
    for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.3, 0.7]) { const e = document.elementFromPoint(s.left + fx * s.width, s.top + fy * s.height); if (e && e.closest('button, a[href], input, select, textarea, label.btn')) hit++; }
    out.clear = hit === 0; return out;
  });
  check(tp.up && !tp.overlap && tp.pe === 'none' && tp.clear, 'a toast that would cover a button at the foot of the window shows at the top and takes no clicks; the next one covers no control either');
  await close(p);

  /* ---------- 6. the sampling record of "load the map of a sampling record" keeps its file handle ---------- */
  console.log('6. compare.html: "load the map of a sampling record" gives the record a file handle');
  p = await open('compare.html');
  /* the picker of the File System Access API cannot be driven headless: a stand-in gives a real handle of the private file system */
  await E(p, async (txt) => {
    const dir = await navigator.storage.getDirectory(), h = await dir.getFileHandle('layout_sampling.json', { create: true }), w = await h.createWritable();
    await w.write(new Blob([txt])); await w.close();
    window.showOpenFilePicker = async (o) => { window.__pick = o; return [h]; };
  }, recText);
  await p.click('#lcRecOpen'); await W(p, '!!PV._cmp.S.sampling', 30000);
  const rh = await E(p, () => ({ pick: window.__pick && window.__pick.types[0].description, multi: window.__pick && !!window.__pick.multiple, n: Object.keys(PV._cmp.SES.handles.files).length, name: PV._cmp.S.sampling.name }));
  check(rh.pick === 'Sampling record' && !rh.multi && rh.n === 1 && rh.name === 'layout_sampling.json', 'the link opens the picker for one sampling record, and the record keeps its handle (' + rh.n + ')');
  answer = 'accept';
  /* the handle is in the store of the browser before the reload (the first write takes over a second on a busy disk) */
  await p.waitForFunction(async () => { const h = await PV.session.loadHandles('compare', PV._cmp.SES.id); return !!h && Object.keys(h.files || {}).length === 1; }, { timeout: 120000, polling: 200 });
  await sleep(500); await p.reload(); await sleep(600);
  await p.click('#sessGo'); await W(p, '!PV._cmp.SES.resume && !!PV._cmp.S.sampling', 30000).catch(async () => console.log('         state: ' + await E(p, async () => { const S = PV._cmp.SES, L = PV.session.list('compare'), R = S.resume; const h = L[0] && await PV.session.loadHandles('compare', L[0].id); return JSON.stringify({ sessions: L.map((e) => e.id + ' ' + e.title + ' ' + e.data.files.length), handles: h && Object.keys(h.files || {}).length, resume: R && { msg: R.msg, busy: R.busy, asking: R.asking }, bar: (document.getElementById('sessBar') || {}).innerText }); })));
  check(await E(p, '!PV._cmp.SES.resume && !!PV._cmp.S.sampling && PV._cmp.S.sampling.name === "layout_sampling.json"'), 'after a reload, Continue brings the record back from its handle, with no file chosen');
  await close(p);

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
  const left = fs.readdirSync(DL).filter((x) => !/\.crdownload$/.test(x));
  console.log('  downloads in the test folder: ' + left.length);
  await browser.close();
  console.log(fails ? fails + ' of ' + n + ' FAILED' : 'ALL PASSED (' + n + ' checks)');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
