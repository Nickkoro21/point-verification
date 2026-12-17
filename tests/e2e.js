// End-to-end test of Point Verification with the system Edge (headless). Usage:
//   node e2e.js <name> <raster> <points> <classes> [confirmCrs]
const puppeteer = require('puppeteer-core');
const path = require('path');
const [name, raster, points, classes, confirm] = process.argv.slice(2);
const OUT = path.join(__dirname, '_shots');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const t0 = Date.now(), lap = (m) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's  ' + m);

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 } });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = browser.newPage.bind(browser); browser.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const page = await browser.newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await page.goto('file:///' + path.resolve(__dirname, '..', 'index.html').replace(/\\/g, '/'));
  const S = (expr) => page.evaluate(expr);
  const waitFor = (expr, ms = 600000) => page.waitForFunction(expr, { timeout: ms, polling: 200 });
  const step = async (i) => { await page.click('[data-step="' + i + '"]'); await new Promise((r) => setTimeout(r, 150)); };

  await page.click('#pathCoord');
  const rin = await page.$('#rfile'); await rin.uploadFile(raster);
  await waitFor('PV.state.R || PV.state.rasterErr');
  lap('raster opened: ' + await S('PV.state.rasterErr || (PV.state.R.W+"x"+PV.state.R.H+" bands="+PV.state.R.nb+" "+PV.state.R.dtype+" ovr="+PV.state.R.ovr.length+" crs="+(PV.state.rasterCrs&&PV.state.rasterCrs.code)+" roles="+PV.state.roles.join(","))'));
  await page.screenshot({ path: path.join(OUT, name + '_1raster.png') });
  await step(2);
  const pin = await page.$('#pfile'); await pin.uploadFile(points);
  await waitFor('PV.state.built || PV.state.pointsErr');
  lap('points: ' + await S('PV.state.pointsErr || (PV.state.P.format+" n="+PV.state.built.pts.length+" crs="+(PV.state.pointsCrs&&PV.state.pointsCrs.code)+" confirmed="+PV.state.crsConfirmed+" id="+PV.state.P.idField)'));
  if (confirm) { await page.click('#pconf'); lap('confirmed points CRS'); }
  await page.screenshot({ path: path.join(OUT, name + '_3points.png') });
  await step(3);
  await waitFor('PV.state.check.state === "done" || PV.state.check.state === "error"');
  lap('check: ' + await S('PV.state.check.state==="error"?PV.state.check.msg:("inside="+PV.state.check.inside.length+" out="+PV.state.check.out.join("|")+" nodata="+PV.state.check.nodata.join("|")+" minDist="+(PV.state.check.minDist&&PV.state.check.minDist.toFixed(2)))'));
  await new Promise((r) => setTimeout(r, 800));
  await page.screenshot({ path: path.join(OUT, name + '_4crs.png') });
  await step(4);
  const cin = await page.$('#cfile'); await cin.uploadFile(classes);
  await new Promise((r) => setTimeout(r, 300));
  lap('classes: ' + await S('PV.state.classes.map(c=>c.key+"="+c.name).join(", ")') + ' views=' + await S('PV.state.views.join(",")'));
  await page.screenshot({ path: path.join(OUT, name + '_5classes.png') });
  await step(5);
  await page.type('#iid', 'interp-test');
  await waitFor('PV.state.stretchState === "done" || PV.state.stretchState === "error"');
  lap('stretch: ' + await S('PV.state.stretchState==="error"?PV.state.stretchMsg:PV.state.stretch.how'));
  await page.screenshot({ path: path.join(OUT, name + '_6session.png') });
  const blocked = await S('[...document.querySelectorAll(".ck.fail,.ck.pend")].map(e=>e.innerText.replace(/\\n/g," ")).join(" | ")');
  if (blocked) lap('BLOCKING: ' + blocked);
  await page.click('#startBtn');
  await waitFor('document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .ld")');
  lap('first point rendered: ' + await S('PV.$("lpos").textContent'));
  await page.screenshot({ path: path.join(OUT, name + '_7label.png') });
  for (let k = 0; k < 4; k++) {
    await page.keyboard.press(String(1 + (k % 3)));
    await page.keyboard.press(['h', 'm', 'l', 'h'][k]);
    await page.keyboard.press('Enter');
    await waitFor('!document.querySelector("#rows .ld")');
    lap('labelled, now ' + await S('PV.$("lpos").textContent'));
  }
  await page.keyboard.press('ArrowLeft');
  await waitFor('!document.querySelector("#rows .ld")');
  lap('back one: ' + await S('PV.$("lstatus").textContent'));
  await page.click('[data-go="done"]');
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: path.join(OUT, name + '_8done.png') });
  console.log(await S('PV.$("csvprev").textContent'));
  console.log('storeKey', await S('PV.state.storeKey'), 'saved', await S('Object.keys(JSON.parse(localStorage.getItem(PV.state.storeKey))).length'));
  console.log('ERRORS:', errs.length ? '\n  ' + errs.join('\n  ') : 'none');
  await browser.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
