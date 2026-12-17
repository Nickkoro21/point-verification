const puppeteer = require('puppeteer-core'); const fs = require('fs'); const path = require('path');
const OUT = path.join(__dirname, '_shots'); const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RAS = path.resolve(__dirname, '..', 'demo') + '/' + 'landsat9_c2l2_lesvos_demo.tif', PTS = path.resolve(__dirname, '..', 'demo') + '/' + 'points_demo_latlon.csv', CLS = path.resolve(__dirname, '..', 'demo') + '/' + 'classes_demo.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', timeout: 180000, defaultViewport: { width: 1440, height: 1000 } });
  /* a loaded machine: up to 180 s for the browser and 120 s for a page to load (puppeteer waits 30 s by default) */
  { const np = b.newPage.bind(b); b.newPage = async () => { const pg = await np(); pg.setDefaultNavigationTimeout(120000); return pg; }; }
  const errs = []; const mk = async () => { const p = await b.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text())); await p.goto('file:///' + path.resolve(__dirname, '..', 'index.html').replace(/\\/g, '/')); return p; };
  const W = (p, e) => p.waitForFunction(e, { timeout: 120000, polling: 200 });
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(150); };
  // coordinator
  let p = await mk(); await p.click('#pathCoord');
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built');
  console.log('latlon csv:', await p.evaluate('PV.state.P.csv.mode+" "+PV.state.P.csv.xField+"/"+PV.state.P.csv.yField+" crs="+PV.state.pointsCrs.code+" conf="+PV.state.crsConfirmed'));
  await step(p, 3); await W(p, 'PV.state.check.state==="done"');
  console.log('correct:', await p.evaluate('PV.state.check.inside.length+" in, "+PV.state.check.out.length+" out"'));
  await p.click('#swap'); await W(p, 'PV.state.check.state==="done"');
  console.log('swapped:', await p.evaluate('PV.state.check.inside.length+" in, "+PV.state.check.out.length+" out; fail checks: "+[...document.querySelectorAll(".ck.fail")].map(e=>e.innerText.split("\\n")[0]).join(" | ")'));
  await p.screenshot({ path: path.join(OUT, 'swap.png') });
  await p.click('#swap'); await W(p, 'PV.state.check.state==="done"');
  await p.click('[data-chg="p4"]'); await p.type('#in-p4', 'EPSG:2100'); await p.click('#ap-p4'); await W(p, 'PV.state.check.state==="done"');
  console.log('as EPSG:2100:', await p.evaluate('PV.state.pointsCrs.code+": "+PV.state.check.inside.length+" in, "+PV.state.check.out.length+" out"'));
  await p.click('[data-chg="p4"]'); await p.type('#in-p4', '4326'); await p.click('#ap-p4'); await W(p, 'PV.state.check.state==="done"');
  console.log('back to 4326:', await p.evaluate('PV.state.check.inside.length+" in"'));
  await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(200);
  console.log('views:', await p.evaluate('PV.state.views.join(",")+" roles="+PV.state.roles.join(",")'));
  await step(p, 5); await p.type('#iid', 'coord-01'); await W(p, 'PV.state.stretchState==="done"');
  const proj = await p.evaluate('JSON.stringify(PV._test.projectObject())');
  const pj = path.join(__dirname, '_shots', 'test_project.json'); fs.writeFileSync(pj, proj);
  await p.click('#startBtn'); await W(p, '!document.querySelector("#rows .ld") && document.querySelectorAll("#rows canvas").length');
  const orderA = await p.evaluate('PV.state.order.join(",")'); const strA = await p.evaluate('JSON.stringify(PV.state.stretch.band)');
  await p.screenshot({ path: path.join(OUT, 'landsat_label.png') });
  // interpreter
  p = await mk();
  await (await p.$('#projFile')).uploadFile(pj); await W(p, 'document.querySelector("#s-setup.on")');
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built');
  await step(p, 3); await W(p, 'PV.state.check.state==="done"');
  console.log('interp step 4 locked inputs:', await p.evaluate('[...document.querySelectorAll("#stepBody input,#stepBody select")].map(e=>e.disabled).join(",")'));
  await step(p, 4); console.log('interp step 5 disabled:', await p.evaluate('[...document.querySelectorAll("#stepBody input")].every(e=>e.disabled)'));
  await p.screenshot({ path: path.join(OUT, 'interp5.png') });
  await step(p, 5); await p.type('#iid', 'interp-02'); await sleep(200);
  console.log('interp blocking:', await p.evaluate('[...document.querySelectorAll(".ck.fail,.ck.pend")].map(e=>e.innerText.split("\\n")[0]).join(" | ") || "none"'));
  await p.click('#startBtn'); await W(p, '!document.querySelector("#rows .ld") && document.querySelectorAll("#rows canvas").length');
  console.log('same order:', orderA === await p.evaluate('PV.state.order.join(",")'), 'same stretch:', strA === await p.evaluate('JSON.stringify(PV.state.stretch.band)'));
  // the key of the labels saved in this browser does not depend on the order of the classes (0.2.2)
  console.log('browser key independent of class order:', await p.evaluate('(async()=>{ const n=PV.state.classes.map(c=>c.name.trim()); const a=await PV._test.storeKeyOf(n.slice().sort()); return a===PV.state.storeKey && a===await PV._test.storeKeyOf(n.slice().reverse().sort()); })()'));
  // wrong points file for the project
  p = await mk(); await (await p.$('#projFile')).uploadFile(pj); await W(p, 'document.querySelector("#s-setup.on")');
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(path.resolve(__dirname, '..', 'demo') + '/' + 'points_demo_utm.csv'); await W(p, 'PV.state.built');
  console.log('wrong file checks:', await p.evaluate('[...document.querySelectorAll(".ck.fail")].map(e=>e.innerText.split("\\n")[0]).join(" | ")'));
  console.log('ERRORS:', errs.length ? errs.join(' || ') : 'none');
  await b.close();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
