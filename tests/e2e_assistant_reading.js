// Point Verification: what the assistant reads from a page that is still at work, and what the user sees of it (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_reading.js      (needs puppeteer-core and Edge or Chrome)
//   1  go_to gives the page when its work is done (map class at the points, report, points on the raster); in between a text says so
//   2  a long conversation starts again with all messages of the user, and says that older answers are gone
//   3  labelling: how to zoom and what a view shows can be read, also in the labelling conversation
//   4  a field that the page changed by itself is told apart, and a yes on a card is told
//   5  the words on cards: the class, the file that fits, how many files, how many points should fit
//   6  a question sent while the assistant is busy waits, and is sent after it
//   7  steps that fold do not hide what was set, and numbered lists keep their numbers; tables and *words* read well
//   8  Resolve disagreements: how to show the images, whether they are shown, and that the labels are in sight
//   9  the note of the settings on a model that can reach the limit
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
    await step(p, 5); await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"'); await E(p, () => { window.__dl = []; PV.download = (n, d) => window.__dl.push(d); document.querySelector('#psave').click(); }); await W(p, 'window.__dl.length');
    const pj = JSON.parse(await E(p, 'window.__dl[0]')); pj.points.crs = pj.raster.crs; fs.writeFileSync(T.dir('assistant_reading') + '/p_project.json', JSON.stringify(pj));      // for part 8: the labels of the demo have UTM coordinates
    await val(p, '#iid', 'int-1'); await E(p, 'document.querySelector("#startBtn").click()'); await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length');
    await sleep(300); await p.click('#aiBtn'); await sleep(200); r = await turn(p, m, [use('explain', { topic: 'label/points' }), use('read_page', { part: 'now' })]);      // the panel closes when labelling starts
    check(/\+/.test(r.res[0].text) && /zoom/i.test(r.res[0].text) && /at once|at the same time/i.test(r.res[0].text), 'the help text says how to zoom, and that all views are on screen at once');
    const v = r.res[1].j.data.views || [], id = (v.find((y) => y.info) || {}).info; check(id && v.every((y) => Object.keys(y).every((k) => /^(name|info)$/.test(k))), 'the labelling conversation gets the views with the id of their info text: ' + JSON.stringify(v).slice(0, 200));
    if (id) { r = await turn(p, m, [use('explain', { topic: id })]); check(!r.res[0].err && r.res[0].text.length > 60, 'and can read it: ' + r.res[0].text.slice(0, 80)); }
    /* the fold of the labelling conversation: nothing of the project conversation, and no list of what was done */
    await E(p, () => { const L = PV.aiChat._test.chats; L.project.log.push({ k: 'user', t: 'PLANSECRET' }, { k: 'tool', t: 'Set Points in PLANSECRET: 165', set: true }, { k: 'card', state: 'ok', title: 'Draw PLANSECRET?', done: 'Done.' }); L.blind.log.push({ k: 'tool', t: 'Set Interpreter id: int-1', set: true }); PV.aiChat._test.setFold(100); });
    r = await turn(p, m, [use('read_page', { part: 'now' })]); r = await turn(p, m, [use('read_page', { part: 'now' })]);
    const bl = m.bodies.slice(-4), folded = bl.filter((b) => /earlier_messages/.test(JSON.stringify(b.messages))); await E(p, 'PV.aiChat._test.setFold(60000)');
    check(folded.length > 0 && !/PLANSECRET|165/.test(JSON.stringify(bl)) && !/done_in_the_app/.test(JSON.stringify(bl)), 'a labelling conversation that starts again gets nothing of the project conversation, and no list of what was done');
    check(/cannot see/i.test(bl[0].system[0].text) && /never say that it was not said/i.test(bl[0].system[0].text), 'its fixed text says that the project has another conversation, and not to deny what was read there');
    await p.close();
  });

  await part('4. sample.html: what changed, and who said yes', async () => {
    p = await open('sample.html'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 3);
    r = await turn(p, m, [set(['design.n', '300'])]); const o = r.res[0].j; const also = o.also_changed || [];
    check(o.results.length === 1 && also.some((y) => y.id === 'design.minper' && y.from !== y.to) && !also.some((y) => y.id === 'design.n'), 'a value that the page changed because of the call is told apart: ' + JSON.stringify(also).slice(0, 160));
    const D = await E(p, 'PV.assist.state("project").data.design'); check(o.design_now && o.design_now.points === D.points && o.design_now.expected_standard_error === D.expected_standard_error, 'in step 4 the result has the total and the expected standard error: ' + JSON.stringify(o.design_now));
    await E(p, 'document.querySelector("#stepList [data-step=\\"5\\"]").click()'); await sleep(200); r = await turn(p, m, [use('press', { id: 'draw.run' })], [true]);
    check(/user approved/i.test(r.res[0].text), 'a button after a yes: the result says that the user approved it');
    r = await turn(p, m, [set(['draw.seed', '4242'])], [true]); check(/user approved/i.test(r.res[0].text), 'a field after a yes too: ' + r.res[0].text.slice(0, 160));
    r = await turn(p, m, [set(['draw.seed', '4243'])]); check(!r.cards.length && !/user approved/i.test(r.res[0].text), 'and nothing of the kind without a card');
  });

  await part('5. the words on cards', async () => {
    r = await turn(p, m, [use('press', { id: 'draw.run' })], [true]); check(!/fit/.test(said(r)), 'points that fit: the card says nothing about it: ' + said(r));
    r = await turn(p, m, [use('press', { id: 'export.all' })], [false]); check(/\b\d files\b/.test(said(r)), 'Download all says how many files: ' + said(r));
    const fn = await E(p, 'Object.values(PV._smp.outFiles(PV.smpState.out)).map((f) => f.name)'); check(fn.length === 4 && fn.every((f) => said(r).includes(f)), 'and names them');
    await step(p, 2);
    const inc = await E(p, 'PV.assist.state("project").controls.filter((c) => /^class.include/.test(c.id)).map((c) => c.id)'), nm = await E(p, 'PV.smpState.classes[1].name');
    r = await turn(p, m, [set([inc[1], 'off'])], [false]); check(said(r).includes(nm), 'leaving a class out names it: ' + said(r));
    await step(p, 4); r = await turn(p, m, [set(['limit.distance', '900'])], [true]); await step(p, 5); r = await turn(p, m, [use('press', { id: 'draw.run' })], [false]);
    check(/About [\d,]+ of them should fit/.test(said(r)), 'more points than fit: the card says how many should: ' + said(r)); await p.close();
    p = await open('index.html'); await E(p, 'document.querySelector("#pathCoord").click()'); await step(p, 2); r = await turn(p, m, [use('press', { id: 'points.file' })], [false]);
    check(/points for interpreters/i.test(said(r)) && /not the full/i.test(said(r)), 'the points of the labelling page: the card says which file fits: ' + said(r)); await p.close();
    /* the labels of the comparison: what is still missing */
    p = await open('compare.html'); await file(p, '#mfile', MAP); await W(p, 'PV.cmpState.map'); await step(p, 1);
    r = await turn(p, m, [use('press', { id: 'labels.add' })], [false]); const c1 = said(r); check(/_labels\.csv/.test(c1) && /_record\.json/.test(c1) && /_sampling\.json/.test(c1), 'labels and records: the card says which files are missing: ' + c1);
    await file(p, '#lfile', 'synthetic_labels_interp-A.csv'); await W(p, 'PV.cmpState.labels.length === 1'); await sleep(200); r = await turn(p, m, [use('press', { id: 'labels.add' })], [false]); const c2 = said(r);
    check(/interp-A/.test(c2) && /_record\.json/.test(c2) && /_sampling\.json/.test(c2) && c2 !== c1, 'with one labels file open it names whose, and asks for its record and the sampling record: ' + c2);
    await file(p, '#lfile', 'synthetic_record_interp-A.json'); await W(p, 'PV.cmpState.labels[0].record'); await sleep(200); r = await turn(p, m, [use('press', { id: 'labels.add' })], [false]);
    check(!/_record\.json/.test(said(r)) && /_sampling\.json/.test(said(r)), 'and with the record only the rest: ' + said(r)); await p.close();
    /* a class list of which one description changes */
    p = await open('sample.html'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 2);
    const cl = await E(p, 'PV.smpState.classes.map((c) => ({ code: String(c.code), name: c.name, description: c.guide || "" }))'), L2 = cl.map((c, i) => (i === 1 ? Object.assign({}, c, { description: 'Bushes below 5 m.' }) : c));
    r = await turn(p, m, [use('set_class_list', { classes: L2 })], [true]);
    check(r.cards.length === 1 && r.cards[0].lines.length === 1 && /Bushes below 5 m/.test(r.cards[0].lines[0]) && new RegExp((cl.length - 1) + ' other classes stay as they are').test(r.cards[0].text) && await E(p, 'PV.smpState.classes[1].guide') === 'Bushes below 5 m.', 'one description changes: the card shows that class and says that the others stay: ' + JSON.stringify(r.cards));
    r = await turn(p, m, [use('set_class_list', { classes: L2 })]); check(!r.cards.length && /already/.test(r.res[0].text), 'the same list again: no card'); await p.close();
    p = await open('index.html'); await E(p, 'document.querySelector("#pathCoord").click()'); await step(p, 4); await file(p, '#cfile', 'classes_demo.json'); await sleep(300);
    const c0 = await E(p, 'PV.state.classes.map((c) => ({ code: c.key, name: c.name, description: c.guide || "" }))'), L3 = c0.slice(1).concat({ code: 'n', name: 'Snow', description: '' });
    r = await turn(p, m, [use('set_class_list', { classes: L3 })], [true]); const w = JSON.stringify(r.cards);
    check(r.cards.length === 1 && r.cards[0].lines.length === 2 && /Snow/.test(w) && w.includes('Taken out: ' + c0[0].name) && (await E(p, 'PV.state.classes.length')) === c0.length, 'the whole list of step 5: what is new and what is taken out: ' + w + (r.cards.length ? '' : ' ' + r.res[0].text.slice(0, 300))); await p.close();
  });

  await part('6. a question while the assistant is busy', async () => {
    p = await open('sample.html'); await p.setViewport({ width: 1366, height: 768 }); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 5);
    for (let i = 0; i < 5; i++) { m.plan.push({ blocks: [text('A longer answer that fills the panel. '.repeat(6))] }); await T.ask(p, 'Question ' + i); }
    const type = async (t) => { await p.click('#acIn', { clickCount: 3 }); await p.type('#acIn', t); await p.keyboard.press('Enter'); await sleep(100); }, box = () => E(p, 'document.getElementById("acIn").value'), hint = () => E(p, '(() => { const h = document.getElementById("acHint"); return h.hidden ? "" : h.textContent; })()');
    const asked = () => E(p, 'PV.aiChat._test.chat.log.filter((e) => e.k === "user").map((e) => e.t)');
    m.plan.push({ blocks: [use('press', { id: 'draw.run' })] }, { blocks: [text('Drawn.')] }, { blocks: [text('Second answer.')] });
    await T.ask(p, 'Draw them.', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await type('And what is next?');
    check(await box() === 'And what is next?' && /card/i.test(await hint()), 'typed while a card is open: the text stays, and a line says when it is sent: "' + await hint() + '"');
    const seen = () => E(p, '["[data-acok]", "[data-acno]"].every((s) => { const b = document.querySelector("#acLog " + s), q = b.getBoundingClientRect(), t = document.elementFromPoint(q.left + q.width / 2, q.bottom - 3); return !!t && (t === b || b.contains(t)); })');
    await sleep(200); check(await seen(), 'and the buttons of the card stay in sight above that line');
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
    const shown = async (t) => { m.plan.length = 0; m.plan.push({ blocks: [text(t)] }); await T.ask(p, 'Show it.'); return E(p, '(() => { const e = [...document.querySelectorAll("#acLog .aca")].slice(-1)[0]; return { text: e.innerText, rows: [...e.querySelectorAll("tr")].map((r) => [...r.children].map((c) => c.tagName + " " + c.textContent)), em: [...e.querySelectorAll("i")].map((i) => i.textContent), b: [...e.querySelectorAll("b")].map((i) => i.textContent), code: [...e.querySelectorAll("code")].map((i) => i.textContent) }; })()'); };
    x = await shown('Press *Draw* or **Stop**, not `a*b*c`. Also 5 * 3 * 2 and 2*3*4.\n* a bullet'); check(x.em.join() === 'Draw' && x.b.join() === 'Stop' && x.code.join() === 'a*b*c' && /5 \* 3 \* 2 and 2\*3\*4/.test(x.text) && !/\*Draw/.test(x.text), 'a *word* is slanted and shows no asterisks; sums and code keep theirs: ' + JSON.stringify(x));
    x = await shown('Add the labels (*_labels.csv), the record (*_record.json) and *.tif, *.csv files. Then press *Draw*.'); check(x.em.join() === 'Draw' && /\(\*_labels\.csv\), the record \(\*_record\.json\) and \*\.tif, \*\.csv files/.test(x.text), 'the star of a file name stays: ' + JSON.stringify(x.text));
    x = await shown('| Class | Points |\n|---|---:|\n| Trees | **165** |\n| Water | 40 |'); check(JSON.stringify(x.rows) === JSON.stringify([['TH Class', 'TH Points'], ['TD Trees', 'TD 165'], ['TD Water', 'TD 40']]) && !/\|/.test(x.text), 'a table is a table: ' + JSON.stringify(x.rows));
    x = await shown('Two people:\n\n| | int-1 | int-2 |\n|---|---|---|\n\n- one'); check(!/\||---/.test(x.text) && /int-1/.test(x.text) && !x.rows.length, 'a head without rows is a plain line: ' + JSON.stringify(x.text));
    x = await shown('| Trees | 165 |\n| Water | <img src=x> |'); check(x.rows.length === 2 && x.rows[0][0] === 'TD Trees' && x.rows[1][1] === 'TD <img src=x>', 'rows without a head read as rows, and text stays text: ' + JSON.stringify(x.rows));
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
    /* what the app did is kept too: numbers that only an answer had said were lost */
    await E(p, () => { PV.aiChat.reset(); PV.aiChat._test.setFold(60000); }); await step(p, 3); r = await turn(p, m, [set(['design.n', '165'])]); await step(p, 5); r = await turn(p, m, [use('press', { id: 'draw.run' })], [true]); r = await turn(p, m, [use('press', { id: 'export.all' })], [false]);
    for (let i = 0; i < 7; i++) { m.plan.push({ blocks: [text('Fine.')] }); await T.ask(p, 'Another ' + i); }
    await E(p, () => PV.aiChat._test.chat.log.push({ k: 'card', state: 'ok', title: 'Open the raster?', lines: ['https://example.org/a.tif?sig=TOPSECRET'], done: 'Done.' })); await E(p, 'PV.aiChat._test.setFold(100)'); m.plan.push({ blocks: [text('Yes.')] }); await T.ask(p, 'How many points?');
    const b3 = m.bodies[m.bodies.length - 1].messages, M3 = JSON.parse(b3[b3.length - 1].content[0].content).earlier_messages, K = M3.done_in_the_app || [];
    check(K.some((t) => /Number of points n: 165/.test(t)) && K.some((t) => /Draw 165 points/.test(t)) && !K.some((t) => /Download all/.test(t)) && /done_in_the_app/.test(M3.note), 'what was set and approved is kept, what was refused is not: ' + JSON.stringify(K));
    check(K.length > 0 && !/TOPSECRET/.test(JSON.stringify(M3)) && K.some((t) => /example\.org\/a\.tif/.test(t)), 'an address goes without the part after the question mark');
    await E(p, () => { const c = PV.aiChat._test.chat; for (let i = 0; i < 90; i++) c.log.push({ k: 'tool', set: true, t: 'Set Field ' + i + ': ' + 'v'.repeat(200) }); }); m.plan.push({ blocks: [text('Yes.')] }); await T.ask(p, 'And now?'); const b4 = m.bodies[m.bodies.length - 1].messages, K4 = JSON.parse(b4[b4.length - 1].content[0].content).earlier_messages.done_in_the_app || [];
    check(K4.length > 5 && K4.join('').length <= 4000 && /Field 89/.test(K4[K4.length - 1]), 'and the list stays short, the newest last (' + K4.join('').length + ' characters)'); await p.close();
  });

  await part('8. Resolve disagreements', async () => {
    p = await open('compare.html'); await file(p, '#mfile', MAP); await W(p, 'PV.cmpState.map'); await step(p, 1); await file(p, '#lfile', 'synthetic_labels_interp-A.csv', 'synthetic_labels_interp-B.csv'); await W(p, 'PV.cmpState.labels.length === 2'); await sleep(200);
    await E(p, 'PV.aiJudge.open()'); await sleep(300); const now = async () => (await turn(p, m, [use('read_page', { part: 'now' }), use('explain', { topic: 'compare/disagreements' })])).res; r = await now(); let d = r[0].j.data;
    check(d.raster_open === false && d.images_shown === false, 'the assistant is told that no images are shown: ' + JSON.stringify(d));
    check(/"Open the raster"/.test(r[1].text) && /project record/.test(r[1].text) && /project file/.test(r[1].text) && /"Use the decided labels in this comparison"/.test(r[1].text), 'the help text says how the images come on screen, and what to do at the end');
    const sys = m.bodies[m.bodies.length - 1].system[0].text; check(/not blind/.test(r[1].text) && /map class/.test(r[1].text) && /Resolve disagreements[^\n]*not blind[^\n]*map class/.test(sys), 'and that the labels are in sight, so only the map class stays hidden; the fixed text says the same');
    await file(p, '#rsFiles', 'sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.aiJudge.summary().raster_open'); await sleep(400); d = (await now())[0].j.data; check(d.raster_open === true && d.images_shown === false, 'a raster without the settings of the project: open, but no images: ' + JSON.stringify(d));
    await (await p.$('#rsFiles')).uploadFile(T.dir('assistant_reading') + '/p_project.json'); await W(p, 'document.querySelector("#s-resolve .rscard .rsimg img")', 60000); d = (await now())[0].j.data; check(d.raster_open === true && d.images_shown === true && Object.keys(d).sort().join() === 'images_shown,points_left_to_decide,raster_open', 'with the project file the images are there, and nothing else is told: ' + JSON.stringify(d)); await p.close();
  });

  await part('9. the settings', async () => {
    p = await open('sample.html'); const opt = async (cap) => { await E(p, (c) => PV.ai.setAssist({ cap: c }), cap); await sleep(150); return E(p, 'document.querySelector("#asModel").selectedOptions[0].textContent + " / " + (document.querySelector("#asLong") || {}).textContent'); };
    await p.click('#acChange'); await sleep(200); const o0 = await opt(1); await E(p, 'PV.ai.setAssist({ model: "claude-opus-5-6" })'); const o1 = await opt(1), o2 = await opt(0.5), o3 = await opt(5);
    check(!/pass/.test(o0) && /twice the price/.test(o1) && /A long session can pass \$1\.00/.test(o1) && /pass \$0\.50/.test(o2) && /twice the price/.test(o3) && !/pass/.test(o3) && !/\{/.test(o0 + o1 + o2 + o3), 'Opus: a long session can pass the limit of the user; with a high limit the note does not say so: ' + [o0, o1, o2, o3].join(' | ')); await p.close();
  });

  check(!m.errs.length, 'no page errors' + (m.errs.length ? ': ' + m.errs.slice(0, 3).join(' | ') : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
