// Point Verification: the drawer of the assistant on the three pages (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_ui.js      (needs puppeteer-core and Edge or Chrome)
// At 1366 x 768 and 1920 x 1080: without a key nothing is sent and the pages are laid out as without the assistant; with one,
// one blue button, no sideways scroll, no dash used as a pause, the extras behind "Change", the Checks folded beside the open
// panel and back, the line about red checks, cards that only a real click can press, answers without links and pictures.
// Pictures of the drawer: tests/_shots/assistant_ui/.
const T = require('./assistant_mock.js');
const { E, W, sleep, use, text } = T, DEMO = T.DEMO;
const DIR = T.dir('assistant_ui'), C = T.counter(), check = C.check;

(async () => {
  const browser = await T.launch({ width: 1366, height: 768 }), m = T.mock();
  const open = async (f, ctx) => { const p = await m.attach(await (ctx || browser).newPage()); await p.goto(T.url(f)); await sleep(200); return p; };
  const size = async (p, w, h) => { await p.setViewport({ width: w, height: h }); await sleep(250); };
  const step = async (p, i) => { await p.click('#stepList [data-step="' + i + '"]'); await sleep(200); };
  const shot = (p, n) => p.screenshot({ path: DIR + '/' + n + '.png' });
  const layout = (p) => E(p, () => (scrollTo(0, 0), 1) && JSON.stringify([...document.querySelectorAll('header.app, main .screen.on, .setup > *, main .screen.on .path')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width].map(Math.round); })));
  const audit = (p) => E(p, () => {
    const vis = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden', d = document.getElementById('aiDrawer'), box = d.getBoundingClientRect();
    return { pri: [...document.querySelectorAll('.btn.pri')].filter(vis).length, dpri: [...d.querySelectorAll('.btn.pri')].filter(vis).length, wide: document.documentElement.scrollWidth - innerWidth, dash: (d.innerText.match(/[\u2013\u2014]/g) || []).length,
      out: [...d.querySelectorAll('button, input, select, textarea, a, p, li')].filter(vis).filter((e) => { const r = e.getBoundingClientRect(); return r.right > box.right + 1 || r.left < box.left - 1; }).map((e) => e.id || e.className || e.tagName),
      cut: [...d.querySelectorAll('#aiAsk button, #aiAsk textarea, #acCost, #acChange')].filter(vis).filter((e) => e.getBoundingClientRect().bottom > innerHeight).length, foot: document.getElementById('aiAsk').getBoundingClientRect().bottom <= innerHeight + 1 };
  });
  const good = (a) => a.dpri === 0 && a.pri <= 1 && a.wide <= 0 && !a.dash && !a.out.length && !a.cut && a.foot;
  const FILES = [['sample.html', 'sample'], ['index.html', 'label'], ['compare.html', 'compare']];

  /* ---------- 1. without a key ---------- */
  for (const [f, n] of FILES) {
    const p = await open(f); if (n === 'label') { await p.click('#pathCoord'); await sleep(200); }
    const a = await layout(p), st = await E(p, 'JSON.stringify([document.body.className, PV.layout.state()])');
    const b = await E(p, '({ hid: document.getElementById("aiDrawer").hidden, t: document.getElementById("aiBtn").innerText, ls: Object.keys(localStorage).filter((k) => /asset/.test(k)).length, ss: Object.keys(sessionStorage).filter((k) => /chat|ak|aiopen/.test(k)).length })');
    await E(p, 'document.getElementById("aiDrawer").remove()').catch(() => {});
    check(b.hid && b.t === 'AI' && !b.ls && !b.ss && await layout(p) === a && /aiopen/.test(st) === false && /"narrow":false/.test(st), n + ' without a key: the button says "AI", the panel is closed, the three columns have their place, nothing is stored');
    await p.reload(); if (n === 'label') { await p.click('#pathCoord').catch(() => {}); } await sleep(200); await p.click('#aiBtn'); await sleep(200);
    const o = await E(p, '({ t: document.querySelector("#aiDrawer .aid-h").innerText, b: document.getElementById("aiBody").innerText, ask: document.getElementById("aiAsk").getClientRects().length, tick: document.getElementById("aiRemember").checked, foot: document.getElementById("aiFoot").getClientRects().length })');
    check(/^AI/.test(o.t) && /Connect your Anthropic API key/.test(o.b) && !o.ask && o.tick && o.foot && !/[\u2013\u2014]/.test(o.b), n + ' without a key: the panel shows the key card, with "Remember until I close this tab" ticked, and no question box'); await shot(p, n + '_nokey'); await p.close();
  }
  check(!m.heads.length, 'without a key no request went to Anthropic');

  /* ---------- 2. a conversation, "Change" and a red check on each page, in two sizes ---------- */
  const setup = {
    sample: async (p) => { await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 3); await p.$eval('#ntot', (e) => { e.value = '4'; e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(200); },
    label: async (p) => { await p.click('#pathCoord'); await sleep(200); await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 4); await step(p, 5); },
    compare: async (p) => { await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.cmpState.map'); await step(p, 1); await (await p.$('#lfile')).uploadFile(...['labels_interp-A.csv', 'record_interp-A.json', 'labels_interp-B.csv', 'record_interp-B.json'].map((x) => DEMO + '/synthetic_' + x)); await W(p, 'PV.cmpState.labels.length === 2'); await step(p, 2); await W(p, 'PV.cmpState.sample.state === "done"'); await step(p, 3); }
  };
  for (const [f, n] of FILES) {
    const ctx = await browser.createBrowserContext(), p = await open(f, ctx);
    await setup[n](p); const three = await layout(p); await T.connect(p);
    const c0 = await E(p, '({ body: document.getElementById("aiBody").innerText, first: document.getElementById("acFirst").innerText, ex: document.querySelectorAll("[data-ask]").length, more: document.getElementById("aiMore").getClientRects().length, foot: document.getElementById("aiFoot").getClientRects().length, line: document.getElementById("aiAsk").innerText, title: document.getElementById("aiTitle").textContent, foc: document.activeElement.id })');
    check(c0.title === 'Assistant' && c0.ex === 3 && !c0.more && !c0.foot && /Change/.test(c0.line) && /^Ask the assistant/.test(c0.first) && c0.foc === 'acIn', n + ': one sentence, three examples, the question box and one small line; the rest is behind "Change"');
    await shot(p, n + '_1366_first');
    const red = await E(p, '({ n: document.querySelectorAll("main .screen.on aside.checks .ck.fail").length, t: document.getElementById("acRed").hidden ? "" : document.getElementById("acRed").innerText })'), n0 = m.bodies.length;
    check(red.n ? red.t === (red.n === 1 ? '1 thing blocks' : red.n + ' things block') + ' this step. Explain' : red.t === '', n + ': the red lines of the Checks: "' + red.t + '"');
    if (red.n) { m.plan.push({ blocks: [use('read_page', { part: 'checks' })] }, { blocks: [text('One line is red. **Fix it** like this:\n- go to the step\n- choose the value')] }); await p.click('#acWhy'); await sleep(60); await T.idle(p); await sleep(100); check(m.bodies.length === n0 + 2 && await E(p, 'document.getElementById("acRed").hidden'), n + ': "Explain" asks about them, and only then something is sent'); }
    m.plan.push({ blocks: [use('read_page', { part: 'now' }), use('explain', { topic: n + '/1' }), use('explain', { topic: n + '/2' }), use('explain', { topic: n + '/3' })] }, { blocks: [text('This step is about the plan. See <b>x</b> [a link](https://example.org) ![p](https://example.org/p.png).')] }); await T.ask(p, 'What do I do here?');
    const e1 = await E(p, '({ fold: [...document.querySelectorAll("#acLog details.act > summary")].map((x) => x.textContent), a: document.querySelectorAll("#acLog a, #acLog img, #acLog b b").length, raw: document.getElementById("acLog").innerText.includes("<b>x</b>") })');
    check(e1.fold.some((x) => /^\d+ steps$/.test(x)) && !e1.a && e1.raw, n + ': more than three lines of steps fold into one, and an answer shows no link, no picture and no HTML');
    for (const [w, h] of [[1366, 768], [1920, 1080]]) {
      await size(p, w, h); const a = await audit(p); check(good(a), n + ' at ' + w + ': a conversation, one blue button at most, nothing cut' + (good(a) ? '' : ' ' + JSON.stringify(a))); await shot(p, n + '_' + w + '_talk');
      await p.click('#acChange'); await sleep(150); const b = await audit(p), t = await E(p, '({ t: document.getElementById("aiMore").innerText, f: document.getElementById("aiFoot").innerText, lab: document.getElementById("aiLab") ? document.getElementById("aiLab").open : null })');
      check(good(b) && /Model/.test(t.t) && /Limit/.test(t.t) && /More about privacy/.test(t.t) && (n === 'sample' ? t.lab === null : t.lab === false) && /Forget key/.test(t.f) && /Assistant trace/.test(t.f), n + ' at ' + w + ': "Change" shows the model, the limit, and closed lines' + (good(b) ? '' : ' ' + JSON.stringify(b))); await shot(p, n + '_' + w + '_change');
      await p.click('#acChange'); await sleep(100);
    }
    /* the Checks beside the open panel */
    await size(p, 1366, 768);
    const L = () => E(p, '({ s: PV.layout.state(), cls: document.querySelector("#s-setup .setup").className, chk: document.querySelector("aside.checks").getClientRects().length, w: Math.round(document.querySelector("#s-setup .content").getBoundingClientRect().width), top: Math.round(document.querySelector("aside.checks").getBoundingClientRect().top), ls: localStorage.getItem("pv1:layout:" + ' + JSON.stringify(n) + ') })');
    const l1 = await L(); await p.click('.pv-show[data-side="r"]'); await sleep(150); const l2 = await L(); await p.click('.pv-hide[data-side="r"]'); await sleep(150); const l3 = await L(); await p.click('#aiClose'); await sleep(200); const l4 = await L();
    check(l1.s.fold && l1.s.narrow && !l1.chk && l1.w > 600 && l2.chk && !l2.s.fold && !l3.chk && l4.chk && !l4.s.narrow && !l4.ls && await layout(p) === three, n + ' at 1366: beside the panel the Checks fold to their rail, come back when asked, and stand where they were when the panel closes; nothing is saved as a choice' + (await layout(p) === three ? '' : ' ' + JSON.stringify([l1, l2, l3, l4, three, await layout(p)])));
    await p.click('#aiBtn'); await sleep(100); await p.reload(); await sleep(300); check(!(await E(p, 'document.getElementById("aiDrawer").hidden')) && await E(p, 'document.activeElement === document.body || !document.getElementById("aiDrawer").contains(document.activeElement)'), n + ': an open panel is open again after a reload, and does not take the focus');
    await ctx.close();
  }

  /* ---------- 3. AI labelling behind its line, the labelling screen, cards ---------- */
  const p = await open('index.html'); await p.click('#pathCoord'); await sleep(200);
  await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 2); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_wgs84.geojson'); await W(p, 'PV.state.built');
  await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(200); await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5); await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"');
  await T.connect(p); await p.click('#aiClose'); await p.click('[data-ai-open]'); await sleep(400);
  check(await E(p, 'document.getElementById("aiLab").open && /Label with AI|Describe the classes|Getting the points ready/.test(document.getElementById("aiLab").innerText)'), 'the line of the Session step opens the part "Label with AI" itself'); await shot(p, 'label_ai_part');
  await p.click('#aiLab > summary'); await sleep(100); check(await E(p, '!document.getElementById("aiLab").open && !document.querySelector("#aiLab .aicard")'), 'and its line closes it again'); await p.click('#acChange'); await sleep(100);
  await E(p, 'PV.state.interp = "interp-01"'); await step(p, 4); await step(p, 5);
  m.plan.push({ blocks: [use('go_to', { place: 'label/points' })] }, { blocks: [text('OK.')] }); await T.ask(p, 'Start', false); await W(p, 'document.querySelector("#acLog [data-acok]")', 20000);
  await shot(p, 'label_card');
  await E(p, 'document.querySelector("#acLog [data-acok]").click()'); await sleep(300); check(await E(p, 'PV.assist.place()') === 'label/6' && !!(await p.$('#acLog [data-acok]')), 'a click made by a script does not press a card');
  await step(p, 2); await T.yes(p); await T.idle(p); check(await E(p, 'PV.assist.place()') === 'label/3' && /The page changed, so nothing was done\./.test(await T.log(p)), 'a card made at another step does nothing');
  await step(p, 5); m.plan.push({ blocks: [use('go_to', { place: 'label/points' })] }); await T.ask(p, 'Start', false); await W(p, 'document.querySelector("#acLog [data-acok]")', 20000); const nb = m.bodies.length; await T.yes(p); await T.idle(p); await sleep(300);
  check(await E(p, 'PV.assist.place()') === 'label/points' && m.bodies.length === nb && await E(p, 'document.getElementById("aiDrawer").hidden'), 'Start from the setup: labelling opens, the panel closes, and the project conversation ends its turn');
  await W(p, 'document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .ld")'); await p.click('#aiBtn'); await sleep(300); await T.ask(p, 'What do the class names mean?');
  for (const [w, h] of [[1366, 768], [1920, 1080]]) { await size(p, w, h); await sleep(300); const a = await audit(p); check(a.dpri === 0 && a.wide <= 0 && !a.dash && !a.out.length && a.foot, 'labelling at ' + w + ': the panel beside the points, nothing cut' + (a.out.length ? ' ' + JSON.stringify(a) : '')); await shot(p, 'labelling_' + w); }
  await p.focus('#acIn'); await p.keyboard.type('1 h l '); await sleep(100); check(await E(p, 'Object.keys(PV.state.labels).length') === 0 && await E(p, 'document.getElementById("acIn").value') === '1 h l ', 'keys typed into the question box do not label a point');
  await p.keyboard.press('Escape'); await sleep(100); check(await E(p, 'document.getElementById("aiDrawer").hidden'), 'Esc in the panel closes it');
  await size(p, 390, 800); await p.click('#aiBtn'); await sleep(200); const a9 = await audit(p); check(a9.out.length === 0 && a9.foot, 'a narrow window: the panel takes the width and nothing is cut'); await shot(p, 'narrow');
  /* ---------- the width of the panel and the height of the question box ---------- */
  {
    const ctx = await browser.createBrowserContext(), q = await open('sample.html', ctx);
    await size(q, 1366, 768); await T.connect(q); await sleep(300);
    const box = () => E(q, '(() => { const t = document.getElementById("acIn"); return { h: Math.round(t.getBoundingClientRect().height), scroll: t.scrollHeight > t.clientHeight + 1, log: document.getElementById("aiBody").getBoundingClientRect().height }; })()');
    const put = async (v) => { await q.$eval('#acIn', (t, x) => { t.value = x; t.dispatchEvent(new Event('input', { bubbles: true })); }, v); await sleep(80); };
    const b0 = await box(); await put('one\ntwo\nthree\nfour\nfive\nsix'); const b1 = await box();
    await put(Array.from({ length: 60 }, (_, i) => 'line ' + i).join('\n')); const b2 = await box(); await shot(q, 'question_long');
    await put(''); const b3 = await box();
    check(b1.h > b0.h + 40 && !b1.scroll && b2.h <= 768 / 3 + 1 && b2.h >= 768 / 3 - 12 && b2.scroll && b2.log > 200 && b3.h === b0.h,
      'the question box grows with its text, stops at a third of the window and scrolls from there, and is small again when empty (' + [b0.h, b1.h, b2.h, b3.h].join(', ') + ' px)');
    const wid = () => E(q, '({ w: Math.round(document.getElementById("aiDrawer").getBoundingClientRect().width), m: parseFloat(getComputedStyle(document.querySelector("main")).marginRight), over: document.documentElement.scrollWidth - document.documentElement.clientWidth, kept: localStorage.getItem("pv1:aiw"), now: document.getElementById("aiSep").getAttribute("aria-valuenow") })');
    const w0 = await wid(), r = await E(q, '(() => { const b = document.getElementById("aiSep").getBoundingClientRect(); return { x: b.left + b.width / 2, y: 400 }; })()');
    await q.mouse.move(r.x, r.y); await q.mouse.down(); await q.mouse.move(r.x - 60, r.y, { steps: 4 }); await q.mouse.move(r.x - 150, r.y, { steps: 4 }); await q.mouse.up(); await sleep(300);
    const w1 = await wid(); await shot(q, 'panel_wide');
    check(w0.w === 380 && w0.kept === null && w1.w === 530 && w1.m === 530 && w1.over <= 0 && w1.kept === '530' && w1.now === '530', 'the left border of the panel drags: 380 px, then ' + w1.w + ' px, the page makes room, no sideways scroll, kept in this browser');
    await q.reload(); await sleep(400); const w2 = await wid();
    check(w2.w === 530 || (await E(q, 'getComputedStyle(document.documentElement).getPropertyValue("--ai-w").trim()')) === '530px', 'the width is there again after a reload');
    if (await q.$eval('#aiDrawer', (d) => d.hidden)) { await q.click('#aiBtn'); await sleep(200); }
    await q.focus('#aiSep'); await q.keyboard.press('Home'); await sleep(100); const k1 = await wid(); await q.keyboard.press('End'); await sleep(100); const k2 = await wid(); await q.keyboard.press('ArrowRight'); await sleep(100); const k3 = await wid();
    check(k1.w === 320 && k2.w === 683 && k3.w === 667 && k2.over <= 0, 'with the keys: Home the narrowest (320), End half the window (683), an arrow 16 px');
    await size(q, 1000, 700); await sleep(200); const n1 = await wid(); await size(q, 1366, 768); await sleep(200); const n2 = await wid();
    check(n1.w === 500 && n2.w === 667, 'a smaller window: at most half of it (' + n1.w + '), and the chosen width is back in the wide one (' + n2.w + ')');
    const r2 = await E(q, '(() => { const b = document.getElementById("aiSep").getBoundingClientRect(); return { x: b.left + b.width / 2, y: 400 }; })()');
    await q.mouse.click(r2.x, r2.y, { count: 2 }); await sleep(300); const d1 = await wid();
    check(d1.w === 380 && d1.kept === null, 'a double-click on the border: the default width, nothing kept');
    await ctx.close();
  }
  const words = await E(p, () => [PV.assist.examples().join(), PV.assist.systemText('project'), PV.assist.systemText('blind'), JSON.stringify(PV.assist.tools('project')), JSON.stringify(PV.assist.tools('blind'))].join('\n'));
  check(!/[\u2013\u2014]/.test(words), 'no dash used as a pause in the examples, the system texts and the tools');
  check(!m.errs.length, 'no JavaScript error' + (m.errs.length ? ': ' + m.errs.slice(0, 3).join(' | ') : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
