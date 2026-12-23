// Point Verification: end-to-end test of the step guidance and the start page. AGPL-3.0-or-later
//   node tests/e2e_guide.js
// Checks the start page (four path cards, the "What you need" table), then every setup step of index.html: a status
// tag in the step list, the "What goes here" box with accepted formats and demo files that exist, no Skip button on
// steps that are not optional, the collapse that is remembered, the tags of an interpreter's project, and the Skip
// button of an optional step (index.html has none, so one is mounted with PV.guide.box for the test).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '_shots');
const ROOT = path.resolve(__dirname, '..');
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const DEMO = path.join(ROOT, 'demo');
const RAS = path.join(DEMO, 'sentinel2_l2a_lesvos_demo.tif'), PTS = path.join(DEMO, 'points_demo_wgs84.geojson'), CLS = path.join(DEMO, 'classes_demo.json');
const URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (ok, what) => { n++; if (!ok) fails++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };

(async () => {
  if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 } });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = [];
  const open = async () => {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await p.goto(URL);
    return p;
  };
  const W = (p, e) => p.waitForFunction(e, { timeout: 120000, polling: 200 });
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(150); };
  const shot = (p, name, full) => p.screenshot({ path: path.join(OUT, 'guide_' + name + '.png'), fullPage: !!full });

  /* ---------- start page ---------- */
  console.log('Start page');
  let page = await open();
  await page.evaluate('localStorage.removeItem("pv1:guide:label:collapsed")');
  const start = await page.evaluate(() => ({
    cards: Array.from(document.querySelectorAll('#s-start .paths .path')).map((c) => ({ id: c.id || c.getAttribute('for'), h: c.querySelector('h3').textContent, href: c.getAttribute('href'), go: c.querySelector('.go').textContent })),
    head: Array.from(document.querySelectorAll('table.needs thead th')).map((t) => t.textContent),
    rows: Array.from(document.querySelectorAll('table.needs tbody tr')).map((r) => ({ path: r.querySelector('th').textContent, cells: Array.from(r.querySelectorAll('td')).map((t) => t.textContent.trim()) })),
    text: document.getElementById('s-start').innerText,
    wide: document.documentElement.scrollWidth > document.documentElement.clientWidth
  }));
  check(start.cards.length === 4, 'four path cards: ' + start.cards.map((c) => c.h).join(' | '));
  const sample = start.cards.find((c) => c.id === 'pathSample');
  check(!!sample && sample.href === 'sample.html' && sample.h === 'Design a sample', 'card "Design a sample" links to sample.html');
  check(start.cards.some((c) => c.id === 'pathCompare' && c.href === 'compare.html') && start.cards.some((c) => c.id === 'pathCoord') && start.cards.some((c) => c.id === 'projFile'), 'the three earlier cards are still there');
  check(start.head.join('|') === 'Path|Required|Optional|Accepted formats|You get', '"What you need" table has the five columns');
  check(start.rows.length === 4 && start.rows.every((r) => r.cells.length === 4 && r.cells.every((c) => c.length > 5)), 'table has four paths, every cell filled: ' + start.rows.map((r) => r.path).join(' | '));
  check(['Design a sample', 'Label points', 'Continue a project as a second interpreter', 'Compare a map with the labels'].every((t) => start.rows.some((r) => r.path === t)), 'the four paths are named as in the README');
  check(!/\u2014/.test(start.text), 'no em-dash on the start page');
  check(!start.wide, 'start page does not scroll sideways at 1440 px');
  const nums = await page.evaluate(() => Array.from(document.querySelectorAll('#s-start .paths .path .pn')).map((e) => e.textContent));
  check(nums.join() === '1,2,3,4', 'the four paths are numbered 1 to 4 in reading order');
  const prep = await page.evaluate(() => { const d = document.getElementById('prepare'); return d ? { open: d.open, sum: d.querySelector('summary').textContent, text: d.textContent } : null; });
  check(!!prep && !prep.open && /^Prepare your files/.test(prep.sum), '"Prepare your files" is there, closed until asked for');
  check(!!prep && /gdal_translate -of COG -co RESAMPLING=AVERAGE/.test(prep.text) && /gdal_translate -of COG -co RESAMPLING=MODE/.test(prep.text) && /gdaladdo --config TIFF_USE_OVR NO -r mode/.test(prep.text) && /Copy Raster with the format COG/.test(prep.text) && /code,name/.test(prep.text), '"Prepare your files" gives the COG and gdaladdo commands (with TIFF_USE_OVR NO), the ArcGIS Pro tool and the class list formats');
  await shot(page, 'start', true);
  await page.setViewport({ width: 420, height: 900 }); await sleep(200);
  check(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1'), 'start page does not scroll sideways at 420 px (the table scrolls inside its own frame)');
  await shot(page, 'start_narrow', true);
  await page.setViewport({ width: 1440, height: 1000 });

  /* ---------- setup steps, coordinator ---------- */
  console.log('Setup steps (coordinator)');
  await page.click('#pathCoord'); await sleep(200);
  const NAMES = ['Raster', 'Bands', 'Points', 'Coordinate systems', 'Classes and views', 'Session'];
  const EXPECT = ['Required', 'Check', 'Required', 'Check', 'Required', 'Required'];
  const FILES = { 0: ['.tif', '.tiff'], 2: ['.csv', '.geojson', '.zip', '.gpkg'], 4: ['.json', '.csv'] };
  const readStep = (p) => p.evaluate(() => {
    const b = document.querySelector('#stepBody .gbox');
    const dl = {}; if (b) b.querySelectorAll('dt').forEach((dt) => { dl[dt.textContent] = dt.nextElementSibling.innerText; });
    return {
      list: Array.from(document.querySelectorAll('#stepList [data-step]')).map((x) => ({ name: x.querySelector('.gstep-n') && x.querySelector('.gstep-n').textContent, tags: Array.from(x.querySelectorAll('.gtag')).map((t) => t.textContent), extra: x.querySelector('.gstep-x') ? x.querySelector('.gstep-x').textContent : '' })),
      boxes: document.querySelectorAll('#stepBody .gbox').length,
      first: b ? (b.previousElementSibling ? b.previousElementSibling.tagName + (b.previousElementSibling.className ? '.' + b.previousElementSibling.className.split(' ')[0] : '') : 'none') : '',
      title: b ? b.querySelector('[data-guide-toggle]').innerText.trim() : '', tag: b ? b.querySelector('.gbox-h .gtag').textContent : '',
      purpose: b ? b.querySelector('.gbox-p').textContent : '', dl, skip: b ? b.querySelectorAll('[data-guide-skip]').length : -1,
      demo: b ? Array.from(b.querySelectorAll('dd.gtry a')).map((a) => a.getAttribute('href')) : [],
      text: b ? b.innerText : '', legend: document.querySelectorAll('#stepLegend .gtag').length
    };
  });
  const checkSteps = async (p, expect, label) => {
    for (let i = 0; i < 6; i++) {
      await step(p, i);
      const g = await readStep(p);
      if (i === 0) {
        check(g.list.length === 6 && g.list.every((s, k) => s.name === NAMES[k] && s.tags.length === 1), label + ': every step in the list has one tag');
        check(g.list.map((s) => s.tags[0]).join(',') === expect.join(','), label + ': tags are ' + g.list.map((s) => s.tags[0]).join(', '));
        check(g.legend === 3, label + ': the step list explains the three tags');
      }
      check(g.boxes === 1 && g.title === 'What goes here' && g.tag === expect[i] && g.purpose.length > 20, label + ' step ' + (i + 1) + ' ' + NAMES[i] + ': box with tag ' + g.tag + ', after ' + g.first);
      check(g.skip === 0, label + ' step ' + (i + 1) + ': no Skip button (' + g.tag + ')');
      check(!/\u2014/.test(g.text), label + ' step ' + (i + 1) + ': no em-dash');
      if (FILES[i] && label === 'interpreter' && i !== 4) check(!g.dl['Accepted files'] && !g.demo.length && /^Open the /.test(g.dl['What to do'] || ''), label + ' step ' + (i + 1) + ': the box says which file to open, not the formats and demo files of the coordinator: ' + g.dl['What to do']);
      else if (FILES[i] && label === 'coordinator') {
        const acc = g.dl['Accepted files'] || '';
        check(FILES[i].every((x) => acc.includes(x)) && !!g.dl['The file needs'], label + ' step ' + (i + 1) + ': accepted files name ' + FILES[i].join(', ') + ' and say what the file needs');
        check(g.demo.length > 0 && g.demo.every((h) => /^demo\//.test(h) && fs.existsSync(path.join(ROOT, decodeURI(h)))), label + ' step ' + (i + 1) + ': "Try it with" names demo files that exist: ' + g.demo.map((h) => h.slice(5)).join(', '));
      } else check(!!g.dl['What to do'], label + ' step ' + (i + 1) + ': says what to do');
    }
  };
  await checkSteps(page, EXPECT, 'coordinator');
  await step(page, 0); await shot(page, 'step1_raster');
  await step(page, 2); await shot(page, 'step3_points');
  await step(page, 4); await shot(page, 'step5_classes');

  /* ---------- the box stays in place while the step is used ---------- */
  console.log('With files open');
  await step(page, 0);
  await (await page.$('#rfile')).uploadFile(RAS); await W(page, 'PV.state.R');
  check(await page.evaluate('document.querySelectorAll("#stepBody .gbox").length === 1 && !!document.querySelector("#stepBody table.kv")'), 'raster open: one box above the raster table');
  await shot(page, 'step1_raster_open');
  await step(page, 1); await shot(page, 'step2_bands');
  await step(page, 2); await (await page.$('#pfile')).uploadFile(PTS); await W(page, 'PV.state.built');
  await step(page, 3); await W(page, 'PV.state.check.state==="done"');
  check(await page.evaluate('document.querySelectorAll("#stepBody .gbox").length === 1 && !!document.getElementById("map")'), 'coordinate systems: one box above the map');
  await sleep(1500); await shot(page, 'step4_crs');
  await step(page, 4); await (await page.$('#cfile')).uploadFile(CLS); await sleep(300);
  await step(page, 5); await page.type('#iid', 'coord-01'); await W(page, 'PV.state.stretchState==="done"');
  await page.waitForFunction('!document.getElementById("startBtn").disabled', { timeout: 10000, polling: 100 }).catch(() => {});
  await shot(page, 'step6_session');
  const open_ = await page.evaluate('Array.from(document.querySelectorAll(".ck.fail,.ck.pend")).map((e) => e.innerText.replace(/\\s+/g, " ")).join(" | ")');
  check(await page.evaluate('!document.getElementById("startBtn").disabled') && !open_, 'Start is unlocked with the demo files: the guidance blocks nothing' + (open_ ? ' (open checks: ' + open_ + ')' : ''));
  const project = await page.evaluate('JSON.stringify(PV._test.projectObject())');

  /* ---------- collapse is remembered ---------- */
  console.log('Collapse');
  await step(page, 0);
  const vis = () => page.evaluate('(() => { const b = document.querySelector("#stepBody .gbox"); return { shut: b.classList.contains("shut"), body: b.querySelector(".gbox-b").offsetHeight > 0, exp: b.querySelector("[data-guide-toggle]").getAttribute("aria-expanded") }; })()');
  let v = await vis();
  check(!v.shut && v.body && v.exp === 'true', 'box is open at first');
  await page.click('#stepBody [data-guide-toggle]'); v = await vis();
  check(v.shut && !v.body && v.exp === 'false', 'a click closes it');
  await shot(page, 'collapsed');
  await step(page, 2); v = await vis();
  check(v.shut && !v.body, 'it stays closed on another step');
  check(await page.evaluate('localStorage.getItem("pv1:guide:label:collapsed") === "1"'), 'the choice is stored per page in localStorage');
  const page2 = await open(); await page2.click('#pathCoord'); await sleep(200);
  check(await page2.evaluate('document.querySelector("#stepBody .gbox").classList.contains("shut")'), 'it is still closed after the page is opened again');
  await page2.click('#stepBody [data-guide-toggle]');
  check(await page2.evaluate('!document.querySelector("#stepBody .gbox").classList.contains("shut") && localStorage.getItem("pv1:guide:label:collapsed") === null'), 'a second click opens it and clears the stored choice');

  /* ---------- Skip: only on optional steps ---------- */
  console.log('Skip');
  await page2.evaluate(() => {
    window.__skips = [];
    PV.guide.onSkip((pg, st, on) => window.__skips.push(pg + '/' + st + '/' + on));
    const host = document.createElement('div'); host.id = 'guideTest';
    host.innerHTML = PV.guide.box({ page: 'guide-test', step: 'aoi', name: 'Area of interest', status: 'optional', purpose: 'A test step that can be skipped.', accepts: ['GeoJSON (.geojson)'], needs: 'one polygon' }) +
      PV.guide.box({ page: 'guide-test', step: 'map', name: 'Map', status: 'required', purpose: 'A test step that cannot be skipped.', accepts: ['GeoTIFF (.tif)'] }) +
      PV.guide.box({ page: 'guide-test', step: 'crs', name: 'Systems', status: 'check', purpose: 'A test step that is filled in.', todo: 'Review it.' });
    document.getElementById('stepBody').appendChild(host);
  });
  let sk = await page2.evaluate(() => Array.from(document.querySelectorAll('#guideTest .gbox')).map((b) => ({ tag: b.querySelector('.gtag').textContent, skip: Array.from(b.querySelectorAll('[data-guide-skip]')).map((x) => x.textContent) })));
  check(sk[0].tag === 'Optional' && sk[0].skip.join() === 'Skip this step', 'an optional step has the button "Skip this step"');
  check(sk[1].skip.length === 0 && sk[2].skip.length === 0, 'required and check steps have no Skip button');
  await page2.click('#guideTest [data-guide-skip]');
  sk = await page2.evaluate(() => { const b = document.querySelector('#guideTest .gbox'); return { tag: b.querySelector('.gtag').textContent, btn: b.querySelector('[data-guide-skip]').textContent, cls: b.classList.contains('skipped'), is: PV.guide.isSkipped('guide-test', 'aoi'), led: PV.guide.ledger('guide-test'), list: PV.guide.stepLabel('Area of interest', 'optional', { skipped: PV.guide.isSkipped('guide-test', 'aoi') }), calls: window.__skips.join() }; });
  check(sk.is && sk.cls && sk.tag === 'Skipped' && sk.btn === 'Undo skip', 'a click marks the step as skipped; the button turns to "Undo skip"');
  check(sk.calls === 'guide-test/aoi/true', 'the page is told: onSkip(' + sk.calls + ')');
  check(sk.led.length === 1 && sk.led[0].t === 'Area of interest skipped' && sk.led[0].st === 'pass' && />Skipped</.test(sk.list), 'ledger line "' + (sk.led[0] && sk.led[0].t) + '" and the tag "Skipped" for the step list');
  await page2.evaluate('document.getElementById("guideTest").scrollIntoView()'); await shot(page2, 'skip_component');
  await page2.click('#guideTest [data-guide-skip]');
  sk = await page2.evaluate(() => ({ is: PV.guide.isSkipped('guide-test', 'aoi'), tag: document.querySelector('#guideTest .gtag').textContent, led: PV.guide.ledger('guide-test').length, calls: window.__skips.join() }));
  check(!sk.is && sk.tag === 'Optional' && sk.led === 0 && sk.calls === 'guide-test/aoi/true,guide-test/aoi/false', '"Undo skip" brings the step back');
  /* how index.html shows a skipped step in its own step list and checks ledger (it has no optional step today) */
  await page2.evaluate('PV.guide.setSkipped("label", 1, true, "Bands")'); await step(page2, 0);
  sk = await page2.evaluate(() => ({ b: document.querySelector('#stepList [data-step="1"]').className, tag: document.querySelector('#stepList [data-step="1"] .gtag').textContent, ck: Array.from(document.querySelectorAll('#checkList .ck b')).map((x) => x.textContent) }));
  check(/skipped/.test(sk.b) && sk.tag === 'Skipped' && sk.ck.includes('Bands skipped'), 'index.html marks a skipped step in the step list and in the checks ledger');
  await shot(page2, 'skip_in_page');
  await page2.evaluate('PV.guide.clearSkipped("label")'); await step(page2, 0);
  check(await page2.evaluate('document.querySelector(\'#stepList [data-step="1"] .gtag\').textContent === "Check" && !Array.from(document.querySelectorAll("#checkList .ck b")).some((x) => /skipped/.test(x.textContent))'), 'and takes the mark away again');
  /* wrong files get a plain message that names what is accepted */
  await (await page2.$('#rfile')).uploadFile(PTS); await W(page2, 'PV.state.rasterErr');
  const wr = await page2.evaluate('PV.state.rasterErr');
  check(wr === 'This is not a GeoTIFF. Use a .tif or .tiff file.', 'a points file given as the raster: "' + wr + '"');
  const empty = path.join(OUT, 'empty.tif'); fs.writeFileSync(empty, '');
  await (await page2.$('#rfile')).uploadFile(empty); await W(page2, 'document.querySelector("[data-emptyfile]")');
  const we = await page2.evaluate('document.querySelector("[data-emptyfile]").textContent');
  check(we === 'The browser sees this file as empty. Choose it again.', 'a file of 0 bytes: "' + we + '"');
  const wc = await page2.evaluate((csv, many) => { const t = (text, name) => { try { return 'accepted ' + PV._test.parseClasses(text, name).length; } catch (e) { return e.message; } }; return [t(csv, 'points.csv'), t(many, 'many.csv'), t('Tree,1\nBuilding,2\nWater', 'ok.csv')]; },
    fs.readFileSync(path.join(DEMO, 'points_demo_utm.csv'), 'utf8'), Array.from({ length: 31 }, (_, i) => 'Class ' + (i + 1)).join('\n'));
  check(/does not look like a class list: it has \d+ columns/.test(wc[0]) && /at most 30/.test(wc[1]) && wc[2] === 'accepted 3', 'a points CSV given as the class list is refused ("' + wc[0] + '"), and so is a list of 31 classes; a real list still loads');
  /* a class list with a header is read by its header, as sample.html reads it */
  const cl = await page2.evaluate(async () => {
    const keep = PV.state.classes, t = (text, name) => { try { return PV._test.parseClasses(text, name || 'c.csv').map((c) => c.key + ':' + c.name + (c.guide ? '=' + c.guide : '')).join(' '); } catch (e) { return e.message; } };
    const o = { code: t('code,name\n10,Tree cover\n20,Shrubland\n80,Water'), value: t('Value,Label\r\n1,Tree\r\n2,Water\r\n'), key: t('code,name,key\n10,Tree,t\n80,Water,w'), swap: t('name,code\nTree,1\nWater,2'), long: t('name,code\nTree,10\nWater,80'),
      desc: t('code,name,description\n10,Tree,"Crowns, any height"\n80,Water,Sea and lakes'), desc2: t('class,description\nTree,Crowns\nWater,Sea'), bare: t('10,Tree\n80,Water'), only: t('code,value\n10,20\n30,40'),
      old1: t('name,key\nTree,t\nWater,w'), old2: t('Tree\nWater'), old3: t('class\nTree\nWater'), old4: t('Tree,1\nBuilding,2\nWater'), old5: t('Tree,t\nWater,w'),
      json: t('[{"name":"Tree","key":"t","guide":"Crowns"},{"name":"Water","key":"w"}]', 'c.json'), pts: t('id,label,x,y\n1,Tree,2,3\n2,Water,4,5'), four: t('a,b,c,d\n1,2,3,4\n5,6,7,8') };
    PV.state.classes = keep; return o;
  });
  check(cl.code === '1:Tree cover 2:Shrubland 3:Water' && cl.value === '1:Tree 2:Water' && cl.key === 't:Tree w:Water' && cl.swap === '1:Tree 2:Water' && cl.long === '1:Tree 2:Water' && cl.bare === '1:Tree 2:Water', 'a class list with a code column gives its names, not its codes: "' + cl.code + '"; a code of one character is the key, a key column wins: ' + JSON.stringify([cl.value, cl.key, cl.swap, cl.long, cl.bare]));
  check(cl.desc === '1:Tree=Crowns, any height 2:Water=Sea and lakes' && cl.desc2 === '1:Tree=Crowns 2:Water=Sea' && cl.json === 't:Tree=Crowns w:Water', 'a description column goes to the class guide: "' + cl.desc + '"');
  check(cl.old1 === 't:Tree w:Water' && cl.old2 === '1:Tree 2:Water' && cl.old3 === '1:Tree 2:Water' && cl.old4 === '1:Tree 2:Building 3:Water' && cl.old5 === 't:Tree w:Water', 'the lists that worked before read the same: ' + JSON.stringify([cl.old1, cl.old2, cl.old3, cl.old4, cl.old5]));
  check(/it has 4 columns/.test(cl.pts) && /it has 4 columns/.test(cl.four) && /has no name column/.test(cl.only), 'files that are no class list are refused as before: "' + cl.pts + '"; two columns of codes: "' + cl.only + '"');
  fs.writeFileSync(path.join(OUT, 'classes_code_name.csv'), 'code,name,description\n10,Tree cover,Crowns\n80,Water,Sea and lakes\n');
  await step(page2, 4); await (await page2.$('#cfile')).uploadFile(path.join(OUT, 'classes_code_name.csv')); await W(page2, 'PV.state.classes.length === 2'); await sleep(300);
  const cu = await page2.evaluate(() => ({ c: PV.state.classes.map((c) => c.name + '/' + c.guide).join('|'), t: (document.querySelector('.toast, #toast') || {}).textContent || '', page: document.getElementById('stepBody').innerHTML.includes('Tree cover') }));
  check(cu.c === 'Tree cover/Crowns|Water/Sea and lakes' && cu.page && /2 class descriptions read too/.test(cu.t), 'chosen on the page: "' + cu.c + '"; the page says "' + cu.t + '"');
  await page2.close();

  /* ---------- interpreter: steps from the project file ---------- */
  console.log('Setup steps (interpreter)');
  const page3 = await open();
  await page3.evaluate((pr) => { PV._test.applyProject(JSON.parse(pr)); PV.go('setup'); }, project);
  await sleep(200);
  await checkSteps(page3, ['Required', 'Check', 'Required', 'Check', 'Check', 'Required'], 'interpreter');
  const g3 = await readStep(page3);
  check([1, 3, 4].every((i) => g3.list[i].extra === 'from project') && [0, 2, 5].every((i) => !g3.list[i].extra), 'locked steps say "from project" next to the tag');
  await step(page3, 4); await shot(page3, 'interp_step5');

  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' || ') : ''));
  console.log('\n' + (n - fails) + ' of ' + n + ' checks passed' + (fails ? ', ' + fails + ' FAILED' : ''));
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
