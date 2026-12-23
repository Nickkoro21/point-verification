// Point Verification: what the assistant reads from a page that is still at work, and what the user sees of it (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_reading.js      (needs puppeteer-core and Edge or Chrome)
//   1  go_to gives the page when its work is done (map class at the points, report, points on the raster); in between a text says so
//   2  a long conversation starts again with all messages of the user, and says that older answers are gone
//   3  labelling: how to zoom and what a view shows can be read, also in the labelling conversation
//   4  a field that the page changed by itself is told apart, and a yes on a card is told
//   5  the words on cards: the class, the file that fits, how many files, how many points should fit
//   6  a question sent while the assistant is busy waits, and is sent after it
//   7  steps that fold do not hide what was set, and numbered lists keep their numbers
const fs = require('fs');
const T = require('./assistant_mock.js');
const { E, W, sleep, use, text, turn } = T, DEMO = T.DEMO;
const C = T.counter(), check = C.check;

(async () => {
  const browser = await T.launch({ width: 1366, height: 900 }), m = T.mock();
  const open = async (f) => { const p = await m.attach(await browser.newPage()); await p.evaluateOnNewDocument(() => { try { localStorage.setItem('pv1:basemap', 'none'); } catch (e) { /* none */ } }); await p.goto(T.url(f)); await sleep(200); await T.connect(p); return p; };
  const file = async (p, sel, ...f) => (await p.$(sel)).uploadFile(...f.map((x) => DEMO + '/' + x));
  const step = async (p, i) => { await E(p, (n) => document.querySelector('#stepList [data-step="' + n + '"]').click(), i); await sleep(250); };
  const set = (...l) => use('set_fields', { changes: l.map(([id, value]) => ({ id, value })) }), go = (place) => use('go_to', { place });
  const val = (p, sel, v) => E(p, ([s, x]) => { const e = document.querySelector(s); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [sel, String(v)]);
  const part = async (name, fn) => { console.log(name); try { await fn(); } catch (e) { check(false, 'this part ended early: ' + String((e && e.message) || e).split('\n')[0]); m.plan.length = 0; } };
  const said = (r) => r.cards.map((c) => [c.title, c.text, ...c.lines].join(' ')).join(' | ');
  const MAP = 'worldcover_2021_v200_lesvos_demo.tif', NOTYET = /not (built|checked|computed|read)|waiting/;
  let p, r, x;

  await part('1. compare.html and index.html: a page that is still at work', async () => {
    p = await open('compare.html'); await file(p, '#mfile', MAP); await W(p, 'PV.cmpState.map');
    await step(p, 1); await file(p, '#lfile', 'synthetic_labels_interp-A.csv', 'synthetic_record_interp-A.json', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-B.json'); await W(p, 'PV.cmpState.labels.length === 2 && PV.cmpState.records.length === 2'); await sleep(200);
    x = await E(p, () => { PV._cmp.goStep(2); return JSON.stringify(PV.assist.state('project')); });
    check(/still at work/.test(x), 'the map class is being read at the points: the state says that the page is at work');
    await W(p, 'PV.cmpState.sample.state === "done"'); await E(p, 'PV.cmpState.sample.state = "idle"'); await step(p, 1); await E(p, 'PV.cmpState.sample.state = "idle"');
    r = await turn(p, m, [go('compare/3')]); check(r.res[0].j && r.res[0].j.place === 'compare/3' && !r.res[0].j.lines.some((l) => /Reading the map class|not read yet/.test(l.title)) && !/still at work/.test(r.res[0].text), 'go_to step 3 gives the page with the map class read: ' + JSON.stringify(r.res[0].j && r.res[0].j.lines).slice(0, 160));
    await step(p, 3); await E(p, 'document.querySelector("#confirmMap").click()'); await sleep(200); await step(p, 4); await E(p, 'document.querySelector("#dsrs").click()'); await sleep(200);
    r = await turn(p, m, [go('compare/6')]); check(r.res[0].j && r.res[0].j.data.report && Array.isArray(r.res[0].j.data.report.interpreters), 'go_to step 6 gives the report with its results: ' + JSON.stringify(r.res[0].j && r.res[0].j.data.report).slice(0, 120));
    await step(p, 4); x = await E(p, () => { PV._cmp.goStep(5); return PV.assist.state('project').data.report; });
    check(x === 'being computed', 'while it is computed the state says so: ' + JSON.stringify(x).slice(0, 80));
    r = await turn(p, m, [use('read_page', { part: 'now' })]); check(Array.isArray((r.res[0].j.data.report || {}).interpreters), 'and read_page waits for it');
    x = await E(p, () => { PV._cmp.goStep(0); PV.cmpState.model = null; PV.cmpState.html = ''; return PV.assist.state('project').data.report; }); check(/^not built/.test(x) && !/being/.test(x), 'a report that cannot be built yet is not called computed: ' + x); await p.close();

    p = await open('index.html'); await E(p, 'document.querySelector("#pathCoord").click()'); await file(p, '#rfile', 'sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 2); await file(p, '#pfile', 'points_demo_wgs84.geojson'); await W(p, 'PV.state.built');
    r = await turn(p, m, [go('label/4')]); check(r.res[0].j && typeof r.res[0].j.data.points.on_valid_pixels === 'number', 'go_to step 4 gives the number of points on valid pixels: ' + JSON.stringify(r.res[0].j && r.res[0].j.data.points).slice(0, 200));
    x = await E(p, () => { PV.state.check = Object.assign({}, PV.state.check, { state: 'running' }); const t = PV.assist.state('project').data.points.on_valid_pixels; PV.state.check.state = 'done'; return t; }); check(x === 'being checked', 'while they are checked the state says so: ' + x);
  });

  await part('3. labelling: zoom and views', async () => {
    await step(p, 4); const rec = T.dir('assistant_reading') + '/made_up_sampling.json'; fs.writeFileSync(rec, JSON.stringify({ kind: 'point-verification-sampling', strata: [{ code: '1', name: 'Forest' }, { code: '2', name: 'Fields' }], excluded: [{ code: '3', name: 'Sea' }] }));
    await (await p.$('#cfile')).uploadFile(rec); await sleep(400); x = await E(p, 'document.getElementById("toast").textContent + "|" + PV.state.classes.map((c) => c.name).join()');
    check(/leaves it out: Sea\. Add what can occur/.test(x) && /Forest,Fields$/.test(x), 'classes from a sampling record: the page names the class that the sample leaves out: ' + x);
    await file(p, '#cfile', 'classes_demo.json'); await sleep(300); x = await E(p, 'PV.assist.state("project").data.views');
    check(x.length > 1 && x.every((v) => v.name) && x.some((v) => v.info), 'the views of the project come with the id of their info text: ' + JSON.stringify(x).slice(0, 200));
    check(/every class/i.test(JSON.stringify(await E(p, 'PV.assist.state("project").data.class_list_rule || ""'))), 'step 5 says which classes the list needs');
    await step(p, 5); await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"'); await val(p, '#iid', 'int-1'); await E(p, 'document.querySelector("#startBtn").click()'); await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length');
    await sleep(300); await p.click('#aiBtn'); await sleep(200); r = await turn(p, m, [use('explain', { topic: 'label/points' }), use('read_page', { part: 'now' })]);      // the panel closes when labelling starts
    check(/\+/.test(r.res[0].text) && /zoom/i.test(r.res[0].text) && /at once|at the same time/i.test(r.res[0].text), 'the help text says how to zoom, and that all views are on screen at once');
    const v = r.res[1].j.data.views || [], id = (v.find((y) => y.info) || {}).info; check(id && v.every((y) => Object.keys(y).every((k) => /^(name|info)$/.test(k))), 'the labelling conversation gets the views with the id of their info text: ' + JSON.stringify(v).slice(0, 200));
    if (id) { r = await turn(p, m, [use('explain', { topic: id })]); check(!r.res[0].err && r.res[0].text.length > 60, 'and can read it: ' + r.res[0].text.slice(0, 80)); }
    await p.close();
  });

  await part('4. sample.html: what changed, and who said yes', async () => {
    p = await open('sample.html'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 3);
    r = await turn(p, m, [set(['design.n', '300'])]); const o = r.res[0].j; const also = o.also_changed || [];
    check(o.results.length === 1 && also.some((y) => y.id === 'design.minper' && y.from !== y.to) && !also.some((y) => y.id === 'design.n'), 'a value that the page changed because of the call is told apart: ' + JSON.stringify(also).slice(0, 160));
    await E(p, 'document.querySelector("#stepList [data-step=\\"5\\"]").click()'); await sleep(200); r = await turn(p, m, [use('press', { id: 'draw.run' })], [true]);
    check(/user approved/i.test(r.res[0].text), 'a button after a yes: the result says that the user approved it');
    r = await turn(p, m, [set(['draw.seed', '4242'])], [true]); check(/user approved/i.test(r.res[0].text), 'a field after a yes too: ' + r.res[0].text.slice(0, 160));
    r = await turn(p, m, [set(['draw.seed', '4243'])]); check(!r.cards.length && !/user approved/i.test(r.res[0].text), 'and nothing of the kind without a card');
  });

  await part('5. the words on cards', async () => {
    r = await turn(p, m, [use('press', { id: 'draw.run' })], [true]); check(!/fit/.test(said(r)), 'points that fit: the card says nothing about it: ' + said(r));
    r = await turn(p, m, [use('press', { id: 'export.all' })], [false]); check(/\b\d files\b/.test(said(r)), 'Download all says how many files: ' + said(r));
    await step(p, 2);
    const inc = await E(p, 'PV.assist.state("project").controls.filter((c) => /^class.include/.test(c.id)).map((c) => c.id)'), nm = await E(p, 'PV.smpState.classes[1].name');
    r = await turn(p, m, [set([inc[1], 'off'])], [false]); check(said(r).includes(nm), 'leaving a class out names it: ' + said(r));
    await step(p, 4); r = await turn(p, m, [set(['limit.distance', '900'])], [true]); await step(p, 5); r = await turn(p, m, [use('press', { id: 'draw.run' })], [false]);
    check(/About [\d,]+ of them should fit/.test(said(r)), 'more points than fit: the card says how many should: ' + said(r)); await p.close();
    p = await open('index.html'); await E(p, 'document.querySelector("#pathCoord").click()'); await step(p, 2); r = await turn(p, m, [use('press', { id: 'points.file' })], [false]);
    check(/points for interpreters/i.test(said(r)) && /not the full/i.test(said(r)), 'the points of the labelling page: the card says which file fits: ' + said(r)); await p.close();
  });

  await part('6. a question while the assistant is busy', async () => {
    p = await open('sample.html'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 5);
    const type = async (t) => { await p.click('#acIn', { clickCount: 3 }); await p.type('#acIn', t); await p.keyboard.press('Enter'); await sleep(100); }, box = () => E(p, 'document.getElementById("acIn").value'), hint = () => E(p, '(() => { const h = document.getElementById("acHint"); return h.hidden ? "" : h.textContent; })()');
    const asked = () => E(p, 'PV.aiChat._test.chat.log.filter((e) => e.k === "user").map((e) => e.t)');
    m.plan.push({ blocks: [use('press', { id: 'draw.run' })] }, { blocks: [text('Drawn.')] }, { blocks: [text('Second answer.')] });
    await T.ask(p, 'Draw them.', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await type('And what is next?');
    check(await box() === 'And what is next?' && /card/i.test(await hint()), 'typed while a card is open: the text stays, and a line says when it is sent: "' + await hint() + '"');
    await T.yes(p); await sleep(300); await W(p, '!PV.aiChat.busy()'); await sleep(500); await W(p, '!PV.aiChat.busy()');
    check((await asked()).slice(-1)[0] === 'And what is next?' && await box() === '' && await hint() === '', 'after the card and the answer it is sent');
    m.plan.length = 0; m.plan.push({ blocks: [use('press', { id: 'draw.run' })] }); await T.ask(p, 'Again.', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await type('Do not send'); await p.click('#acSend'); await sleep(600);
    check((await asked()).slice(-1)[0] === 'Again.' && await box() === 'Do not send', 'after Stop it stays in the box');
    m.plan.length = 0; let free; m.plan.push({ blocks: [text('One.')], hold: new Promise((k) => { free = k; }) }); await T.ask(p, 'Slow one.', false); await type('Half a'); await p.type('#acIn', ' sentence'); free(); await sleep(600); await W(p, '!PV.aiChat.busy()');
    check((await asked()).slice(-1)[0] === 'Slow one.' && await box() === 'Half a sentence' && await hint() === '', 'text that is still being edited is not sent by itself');
    m.plan.length = 0; m.plan.push({ status: 400, error: { type: 'error', error: { type: 'invalid_request_error', message: 'A made-up error' } }, hold: new Promise((k) => { free = k; }) }); const n0 = (await asked()).length; await T.ask(p, 'One that fails.', false); await type('Wait for it'); free(); await sleep(600); await W(p, '!PV.aiChat.busy()'); await sleep(300);
    check((await asked()).length === n0 + 1 && await box() === 'Wait for it' && await hint() === '', 'after an error it stays in the box, and the line goes');
  });

  await part('7. folded steps and lists', async () => {
    await E(p, 'PV.smpState.draw = { state: "idle" }'); await step(p, 3); m.plan.length = 0;
    m.plan.push({ blocks: [use('read_page', { part: 'now' }), use('read_page', { part: 'checks' }), use('explain', { topic: 'design.se' })] }, { blocks: [set(['design.n', '321']), use('read_page', { part: 'now' })] }, { blocks: [text('Do this:\n\n1. First\n2. Second\n\nand then\n\n3. Third\n- a bullet')] });
    await T.ask(p, 'Set 321 points.');
    x = await E(p, () => { const L = document.getElementById('acLog'), see = (e) => e.getClientRects().length > 0 && !e.closest('details:not([open]) > :not(summary)'), u = [...L.querySelectorAll('[data-acundo]')].filter(see); return { fold: [...L.querySelectorAll('details > summary')].map((s) => s.textContent), undo: u.map((b) => b.parentElement.textContent), li: [...L.querySelectorAll('.aca li')].map((l) => l.parentElement.tagName + ' ' + l.value + ' ' + l.textContent) }; });
    check(x.fold.some((t) => /steps/.test(t)) && x.undo.some((t) => /321/.test(t)), 'the steps fold, and what was set stays in sight with its Undo: ' + JSON.stringify([x.fold, x.undo]));
    check(x.li.join('; ') === 'OL 1 First; OL 2 Second; OL 3 Third; UL 0 a bullet', 'a numbered list keeps its numbers: ' + x.li.join('; '));
    await E(p, '[...document.querySelectorAll("#acLog [data-acundo]")].slice(-1)[0].click()'); await sleep(500); check(await E(p, 'PV.smpState.design.nUser') !== 321, 'and Undo works there');
  });

  await part('2. a long conversation', async () => {
    await E(p, 'PV.aiChat.reset()'); m.plan.length = 0;
    for (let i = 1; i <= 9; i++) { m.plan.push({ blocks: [text('Answer number ' + i + '.')] }); await T.ask(p, i === 1 ? 'We agree that trees over 10 percent count as Tree cover.' : 'Question number ' + i); }
    await E(p, (t) => { const L = PV.aiChat._test.chat.log.filter((e) => e.k === 'user'); L[1].t = t; }, 'x'.repeat(1900)); await E(p, 'PV.aiChat._test.setFold(100)');
    m.plan.push({ blocks: [text('Yes.')] }); await T.ask(p, 'What did we agree?');
    const b = m.bodies[m.bodies.length - 1].messages, f = JSON.parse(b[b.length - 1].content[0].content), M = f.earlier_messages;
    check(M && Array.isArray(M.older_messages_of_the_user) && M.older_messages_of_the_user.length === 3 && /10 percent/.test(M.older_messages_of_the_user[0]) && M.last_exchanges.length === 6 && M.last_exchanges[5].assistant === 'Answer number 9.', 'every message of the user is kept, with the last six exchanges: ' + JSON.stringify(M).slice(0, 200));
    check(M && M.older_messages_of_the_user[1].length < 700 && /answers .*(cut|left out)/i.test(M.note) && /say so/i.test(M.note), 'long ones are cut, and a note says that older answers are gone');
    await E(p, () => { const c = PV.aiChat._test.chat; for (let i = 0; i < 80; i++) c.log.unshift({ k: 'user', t: 'old ' + i + ' ' + 'y'.repeat(400) }, { k: 'bot', t: 'z' }); });
    m.plan.push({ blocks: [text('Yes.')] }); await T.ask(p, 'And now?'); const b2 = m.bodies[m.bodies.length - 1].messages, M2 = JSON.parse(b2[b2.length - 1].content[0].content).earlier_messages;
    check(M2.older_messages_of_the_user.join('').length <= 8000 && /10 percent/.test(M2.older_messages_of_the_user.join()), 'and all of them together stay short (' + M2.older_messages_of_the_user.join('').length + ' characters)');
  });

  check(!m.errs.length, 'no page errors' + (m.errs.length ? ': ' + m.errs.slice(0, 3).join(' | ') : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
