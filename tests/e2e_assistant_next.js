// Point Verification: the assistant offers the next step as a button, finds its way back in Find imagery, and keeps to the work folder (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_next.js [parts]      (needs puppeteer-core and Edge or Chrome; parts: for example 1,4)
//   1  Find imagery: from the list and from one image back to the area, a new search, the images that cover a part
//   2  a button for the next step: it holds nothing up, a real click does it, then the assistant goes on; never two at a time
//   3  from the export screen a button opens the comparison, with a warning and with nothing about the map
//   4  the work folder: a window that is closed is no "no"; a "no" stays one
//   5  a file that the work folder offers comes before the window of the computer, also while points are labelled
//   6  a saved project opens for its coordinator, who has Share; elevation is proposed for satellite images only; descriptions in English
//   7  after 12 steps: a summary and a button to go on
//   8  what the assistant waits for goes on after a question in between, and it is told that it asked already
//   9  the trace: a map that the user moved is one line, a map that the page moved is none
//  10  how it looks: a face and a robot, a green and a red frame
//  11  Resolve disagreements: its buttons, never a decision
// Not proven here: whether a model uses the button and the texts well. The windows of the browser for folders are stand-ins.
const fs = require('fs');
const T = require('./assistant_mock.js');
const { E, W, sleep, use, text, turn } = T, DEMO = T.DEMO, J = JSON.stringify;
const C = T.counter(), check = C.check, DIR = T.dir('assistant_next'), ONLY = (process.argv[2] || '').split(',').filter(Boolean);
const MAP = 'worldcover_2021_v200_lesvos_demo.tif', TIF = 'sentinel2_l2a_lesvos_demo.tif';
const HELP = () => {
  localStorage.setItem('pv1:basemap', 'none');
  const at = async (q) => { let d = await navigator.storage.getDirectory(); for (const x of q.split('/').filter(Boolean)) d = await d.getDirectoryHandle(x, { create: true }); return d; };
  window.showDirectoryPicker = async () => { window.__asked = (window.__asked || 0) + 1; window.__act = navigator.userActivation.isActive; if (!window.__pickName) throw new DOMException('The user aborted a request.', 'AbortError'); return at(window.__pickName); };
  window.__put = async (q, data) => { const i = q.lastIndexOf('/'), h = await (await at(q.slice(0, i))).getFileHandle(q.slice(i + 1), { create: true }), w = await h.createWritable(); await w.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))); await w.close(); };
};

(async () => {
  const browser = await T.launch({ width: 1500, height: 1000 }), m = T.mock();
  const open = async (f) => { const p = await m.attach(await browser.newPage()); await p.evaluateOnNewDocument(HELP); await p.goto(T.url(f)); await sleep(250); return p; };
  const file = async (p, sel, ...f) => (await p.$(sel)).uploadFile(...f.map((x) => (/[\\/]/.test(x) ? x : DEMO + '/' + x)));
  /* the page draws its step list again when a reading of its own ends: a click that met a line that was gone is made once more */
  const step = async (p, i) => { for (let n = 0; n < 6; n++) { await p.click('#stepList [data-step="' + i + '"]').catch((e) => { if (!/detached|not clickable/.test(e.message)) throw e; }); await sleep(300); if (await E(p, 'PV.assist.place()').then((x) => x.endsWith('/' + (i + 1)))) return; } throw new Error('step ' + (i + 1) + ' did not open'); };
  const put = (p, to, data) => E(p, ([a, b]) => window.__put(a, b), [to, (Buffer.isBuffer(data) ? data : fs.readFileSync(data)).toString('base64')]);
  const folder = (p, n, role) => E(p, ([a, r]) => { window.__pickName = a; return PV.workfolder.choose(r); }, [n, role]).then(() => W(p, 'PV.workfolder.state() === "on"'));
  /* the step list is drawn again when a reading of the page ends: a click in that moment would meet a node that is gone */
  const calm = (p) => E(p, () => new Promise((ok) => { let t = setTimeout(ok, 900); const see = new MutationObserver(() => { clearTimeout(t); t = setTimeout(ok, 900); }); see.observe(document.getElementById('stepList'), { childList: true }); }));
  const part = async (n, name, fn) => { if (ONLY.length && !ONLY.includes(String(n))) return; console.log(n + '. ' + name); try { await fn(); } catch (e) { check(false, 'this part ended early: ' + String((e && e.stack) || e).split('\n').slice(0, 3).join(' ')); m.plan.length = 0; m.route = null; } };
  const log = (p) => T.log(p), last = () => m.bodies[m.bodies.length - 1];
  const words = (b) => b.messages.filter((y) => y.role === 'user' && y.content[0].type === 'text').pop().content[0].text;
  const offer = (what) => use('offer_button', { what }), shown = (p) => E(p, () => [...document.querySelectorAll('#acLog .acoffer')].map((e) => ({ title: (e.querySelector('b') || {}).innerText || '', text: (e.querySelector('p') || {}).innerText || '', seen: e.getClientRects().length > 0, btn: e.querySelector('[data-acgo]').innerText, off: e.querySelector('[data-acgo]').disabled })));
  const take = async (p) => { await sleep(700); await p.click('#acLog [data-acgo]'); };
  /* the button is pressed and the assistant answers once more */
  const takeAnd = async (p, t) => { const n = m.bodies.length; m.plan.push({ blocks: [text(t)] }); await take(p); await W(p, 'document.getElementById("acLog").innerText.includes(' + J(t) + ')', 20000); await T.idle(p); await sleep(60); return { n: m.bodies.length - n, said: words(last()) }; };
  /* index.html, ready to start as its coordinator */
  async function ready(p) {
    await p.click('#pathCoord'); await sleep(200); await file(p, '#rfile', TIF); await W(p, 'PV.state.R'); await step(p, 2); await file(p, '#pfile', 'points_demo_wgs84.geojson'); await W(p, 'PV.state.built'); await step(p, 4); await file(p, '#cfile', 'classes_demo.json'); await sleep(300);
    await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5); await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"'); await p.type('#iid', 'interp-01'); await p.keyboard.press('Tab'); await calm(p);
  }
  let p, r, x, n;

  await part(1, 'Find imagery, back to the area', async () => {
    p = await open('index.html'); await p.click('#pathCoord'); await T.connect(p);
    T.imagery(m, [{ day: '2025-10-10', west: 25.8, south: 38.7, east: 26.53, north: 39.8 }, { day: '2025-10-05', west: 25.8, south: 38.7, east: 26.6, north: 39.8 }]);
    await p.click('#stacOpen'); await sleep(300); await E(p, 'PV.stacState.box = [26.4, 39.0, 26.7, 39.2]; PV.stacpanel._paint()'); await p.click('#stacFind'); await W(p, 'PV.stacState.stage === 2');
    check(/No image covers all of your area/.test(await E(p, 'document.getElementById("stacMsg").textContent')), 'the page as in the joint test: a list with no image that covers the area');
    /* closed and opened again, the panel keeps its list: the way back is a button */
    r = await turn(p, m, [use('press', { id: 'image.close' }), use('press', { id: 'image.search' }), use('set_fields', { changes: [{ id: 'image.area', value: 'view' }] })]);
    check(/press image\.change\.search\)/.test(r.res[2].j.results[0].result), 'a field of the search is asked for from the list: the answer names the button that goes back: ' + r.res[2].text);
    r = await turn(p, m, [use('press', { id: 'image.change.search' }), use('set_fields', { changes: [{ id: 'image.area', value: 'view' }] }), use('show_on_map', { place: 'West Lesvos', west: 25.95, south: 39.1, east: 26.1, north: 39.2 }), use('press', { id: 'image.find' })]);
    x = r.res[3].j && r.res[3].j.page; check(r.went && r.res.every((y) => !y.err) && m.searches.length === 2 && x && x.data.images_found.length === 2 && x.data.images_found.every((y) => y.area_covered_percent === 100) && await E(p, 'PV.stacState.stage === 2'), 'the assistant goes back, changes the area and searches again, in one turn: ' + (x ? J(x.data.images_found).slice(0, 160) : J(r.res).slice(0, 500)));
    check(/Pressed "Change \(the area, the source or the dates of the search\)"/.test(await E(p, 'document.getElementById("acLog").textContent')), 'its line says which "Change" it was');
    const pick = x.data.images_found[0].control; r = await turn(p, m, [use('press', { id: pick }), use('read_page', { part: 'now' }), use('press', { id: 'image.change.image' }), use('press', { id: pick }), use('press', { id: 'image.change.search' })]);
    check(r.res.every((y) => !y.err) && r.res[1].j.controls.some((c) => c.label === 'Band Red') && await E(p, 'PV.stacState.stage === 1'), 'from one image to the list, and from one image to the area; the bands have their names');
    await E(p, 'PV.stacState.areaMode = "draw"; PV.stacState.box = [26.4, 39.0, 26.7, 39.2]; PV.stacpanel._paint()'); r = await turn(p, m, [use('press', { id: 'image.find' }), use('press', { id: 'image.part' })]);
    check(r.res[1].j && r.res[1].j.page.data.images_found.length === 2 && await E(p, 'document.querySelectorAll(".scard").length === 2'), 'the images that cover a part are listed on its own press');
    await p.click('#stacBack1'); await sleep(200); m.plan.push({ blocks: [text('Seen.')] }); await T.ask(p, 'What did I do?'); check(/pressed image\.change\.search .{0,6}Change \(the area/.test(J(last())), 'the user pressed it: the trace says which one');
    check(/Never tell the user to load the page again/.test(last().system[0].text), 'the fixed text: a reload is never the way out'); m.route = null; await p.close();
  });

  await part(2, 'a button for the next step', async () => {
    p = await open('index.html'); await ready(p); await T.connect(p); await E(p, () => { window.__saved = []; const s = PV.save; PV.download = (name) => { window.__saved.push(name); }; });
    r = await turn(p, m, [offer('session.project')]); x = await shown(p);
    check(r.went && !r.cards.length && /in the conversation now/.test(r.res[0].text) && x.length === 1 && x[0].btn === 'Save project file' && x[0].title === 'Save the project file?' && !x[0].off, 'the button stands in the conversation and nothing waits for it: ' + J(x));
    check((await log(p)).trim().endsWith('Save project file'), 'it stands under the last words of the assistant'); await p.screenshot({ path: DIR + '/2_offer.png' });
    await E(p, 'document.querySelector("#acLog [data-acgo]").click()'); await sleep(300); check(!(await E(p, 'window.__saved.length')) && (await shown(p)).length === 1, 'a script cannot press it');
    x = await takeAnd(p, 'It is saved.');
    check(await E(p, 'window.__saved.length') === 1 && x.n === 1 && /pressed the button that you offered, session\.project "Save project file"/.test(x.said) && /saved_as/.test(x.said) && /_project\.json/.test(x.said), 'the user presses it: the file is saved and the assistant goes on, once, and knows where the file went: ' + x.said.slice(0, 330));
    check(!T.pairs(last().messages).length && !(await shown(p)).length && /Save the project file\? Done\./.test(await log(p)) && !(await E(p, '[...document.querySelectorAll("#acLog .acq")].some((e) => /Written by the app/.test(e.innerText))')), 'the button became one line, and the text of the app is not shown as if the user wrote it');
    /* one at a time; gone with the next question; not for a field, not for a control of the user alone */
    r = await turn(p, m, [offer('session.project'), offer('label/5')]); x = await shown(p); check(x.length === 1 && x[0].title === 'Open step 5 of "Label points"?', 'a second button takes the place of the first: ' + J(x));
    m.plan.push({ blocks: [text('Something else.')] }); await T.ask(p, 'A question'); x = await shown(p); check(x.length === 1 && !x[0].off && (await log(p)).trim().endsWith('Open it') && /Your button .{0,4}Open it.{0,4} is still in the conversation/.test(J(last())), 'a question in between: the button stays, under the new answer, and the assistant is told that it is there');
    await step(p, 4); m.plan.push({ blocks: [text('Something else.')] }); await T.ask(p, 'And here?'); check(!(await shown(p)).length, 'on another step it goes with the next answer'); await step(p, 5);
    r = await turn(p, m, [offer('session.interp'), offer('nowhere'), offer('label/6')]); check(r.res.every((y) => y.err) && /use set_fields/.test(r.res[0].text) && !(await shown(p)).length, 'no button for a field, for something that is not there, or for the step on screen: ' + r.res.map((y) => y.text).join(' | '));
    r = await turn(p, m, [offer('ai.label')]); check(/shows what a run costs/.test(r.res[0].text) && !(await shown(p)).length, 'a control for the person alone is shown to the user, as before'); await E(p, 'document.getElementById("acChange").click()');
    r = await turn(p, m, [offer('label/5')]); x = await takeAnd(p, 'Here are the classes.'); check(await E(p, 'PV.assist.place()') === 'label/5' && /label\/5 is open/.test(x.said), 'a step: it opens at the click: ' + x.said);
    /* the page is not the one the button was made on */
    await turn(p, m, [offer('class.add')]); await calm(p); await step(p, 5); x = await shown(p); check(x.length === 1 && !x[0].seen, 'the user is on another step by now: the button is not shown there'); await calm(p); await step(p, 4); x = await shown(p); check(x.length === 1 && x[0].seen, 'and it is there again on its own step');
    await calm(p); await E(p, 'document.getElementById("cadd").disabled = true'); n = m.bodies.length; await take(p); await sleep(400); check(m.bodies.length === n && !(await shown(p)).length && /locked now|page changed, so nothing was done/.test(await log(p)), 'the button of the page cannot be pressed any more: nothing is done, and the line says so'); await calm(p); await step(p, 5); await calm(p);
    /* done on the page itself */
    await turn(p, m, [offer('session.share')]); await p.click('#pshare'); await sleep(400); check(!(await shown(p)).length && /Done on the page\./.test(await log(p)), 'the user pressed the button of the page instead: the one in the conversation is done');
    await p.click('#pshare'); await sleep(200);
    /* a file: the window opens inside the click */
    await step(p, 4); await turn(p, m, [offer('class.file')]); x = await shown(p); m.plan.push({ blocks: [text('Classes read.')] });
    await Promise.all([p.waitForFileChooser({ timeout: 20000 }).then((c) => c.accept([DEMO + '/classes_demo.json'])), take(p)]); await W(p, '/Classes read/.test(document.getElementById("acLog").innerText)', 20000); await T.idle(p); check(x[0].btn === 'Choose file' && /takes the place of the list/.test(x[0].text), 'a file: the window of the browser opens inside the click, and the button says what is replaced: ' + J(x));
    /* starting to label: another conversation */
    await step(p, 5); await turn(p, m, [offer('session.start')]); n = m.bodies.length; await take(p); await W(p, 'document.querySelector("#s-label.on")'); await sleep(600); check(m.bodies.length === n && await E(p, 'PV.aiChat._test.chats.project.messages.slice(-1)[0].content[0].text.includes("session.start")') && !/session\.start|offered/.test(await E(p, 'JSON.stringify(PV.aiChat._test.chats.blind.messages)')), 'Start labelling: the labelling begins, no turn is started, and the labelling conversation hears nothing'); await p.close();
    /* another page */
    p = await open('index.html'); await ready(p); await T.connect(p); await turn(p, m, [offer('compare/1')]); await p.click('#acIn'); m.dialog = (d) => d.dismiss(); n = m.bodies.length; const len = await E(p, 'PV.aiChat._test.chat.messages.length'); await take(p); await sleep(4600); m.dialog = null;
    check(/index\.html/.test(p.url()) && /Not opened\./.test(await log(p)) && await E(p, 'PV.aiChat._test.chat.messages.length') === len && await E(p, '!PV.aiChat._test.chat.pending && !PV.aiChat.busy()'), 'another page while files are open: the browser asks, the user stays, and nothing is left behind'); m.plan.push({ blocks: [text('Still here.')] }); await T.ask(p, 'And now?'); check(!T.pairs(last().messages).length, 'the conversation goes on'); m.dialog = (d) => d.accept(); await p.close();
    p = await open('sample.html'); await T.connect(p); await turn(p, m, [offer('compare/1')]); x = await shown(p); m.plan.push({ blocks: [text('The comparison is open.')] }); await sleep(700); await Promise.all([p.waitForNavigation(), p.click('#acLog [data-acgo]')]); await W(p, 'window.PV && PV.aiChat && !PV.aiChat.busy() && /The comparison is open/.test((document.getElementById("acLog") || {}).innerText || "")', 20000);
    check(/another page/.test(x[0].text) && /compare\.html/.test(p.url()) && !T.pairs(last().messages).length && JSON.parse(last().messages.slice(-1)[0].content[0].content).page.place === 'compare/1', 'another page: it opens, and the conversation goes on there'); await p.close();
  });

  await part(3, 'from the export screen to the comparison', async () => {
    p = await open('index.html'); await ready(p); await T.connect(p); m.plan.push({ blocks: [text('A project.')] }); await T.ask(p, 'ZZPROJECT question'); await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length'); await sleep(300);
    if (await E(p, 'document.getElementById("aiDrawer").hidden')) await p.click('#aiBtn'); await sleep(200); r = await turn(p, m, [offer('compare/1')]); check(r.res[0].err && /label\/export only/.test(r.res[0].text) && !(await shown(p)).length, 'not while points are labelled: ' + r.res[0].text);
    await E(p, 'PV.go("done")'); await sleep(300); const from = m.bodies.length; r = await turn(p, m, [offer('compare/1'), offer('compare/3'), offer('sample/4')], [], 'ZZBLIND take me to Compare'); x = await shown(p); const left = await E(p, 'PV.state.order.filter((i) => !PV.state.labels[i]).length');
    check(!r.res[0].err && r.res[1].err && r.res[2].err && x.length === 1 && x[0].btn === 'Open Compare and report' && x[0].text.startsWith(left + ' points have no label yet. Seeing the map there ends blind labelling for them.'), 'one button, with the warning: ' + J(x));
    check(!/worldcover|stratum|strata|accuracy|class of the map/i.test(r.res.map((y) => y.text).join(' ')), 'the model is told nothing about the map: ' + r.res[0].text); await p.screenshot({ path: DIR + '/3_export.png' });
    n = m.bodies.length; m.dialog = (d) => d.accept(); await sleep(700); await Promise.all([p.waitForNavigation(), p.click('#acLog [data-acgo]')]); await W(p, 'window.PV && PV.aiChat && PV.ai.connected()', 15000); await sleep(900);
    x = await log(p); check(/compare\.html/.test(p.url()) && await E(p, '!document.getElementById("aiDrawer").hidden && PV.assist.kind() === "project"') && /ZZPROJECT/.test(x) && /You opened Compare and report\. Ask here/.test(x) && !/ZZBLIND/.test(x) && m.bodies.length === n, 'the comparison opens with the conversation of the project, a line of the app, no request, and nothing of the labelling conversation');
    m.plan.push({ blocks: [text('Ready.')] }); await T.ask(p, 'Set it up'); check(!/ZZBLIND/.test(J(last())) && !m.raw.slice(from, n).some((y) => /ZZPROJECT/.test(y)), 'neither conversation learns what was said in the other'); await p.close();
    /* pressed on the page itself, also in the labelling conversation */
    p = await open('index.html'); await ready(p); await T.connect(p); await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on")'); await E(p, 'PV.download = () => {}; PV.go("done")'); await sleep(400); if (await E(p, 'document.getElementById("aiDrawer").hidden')) await p.click('#aiBtn'); await turn(p, m, [offer('done.all')]); x = await shown(p); n = m.bodies.length; await p.click('#dlall'); await sleep(400);
    check(x.length === 1 && !(await shown(p)).length && /Done on the page\./.test(await log(p)) && m.bodies.length === n, 'the user pressed "Download all" on the page: the button in the conversation is done, and nothing is sent'); await p.close();
    /* an interpreter is told that the files go to the coordinator */
    p = await open('index.html'); await T.connect(p); await E(p, 'PV.state.role = "interp"; PV.go("done")').catch(() => {}); await sleep(200); r = await turn(p, m, [offer('compare/1')]); x = await shown(p); check(/an interpreter sends the two files/.test((x[0] || {}).text || ''), 'an interpreter: ' + J(x)); await p.close();
  });

  await part(4, 'the work folder after a closed window', async () => {
    p = await open('index.html'); x = await E(p, 'PV.assist.state("project").work_folder'); check(/propose_work_folder/.test(x) && /only label/.test(x) && !x.endsWith('…'), 'the state says the whole of it, not cut at 120 characters: ' + x); await p.close();
    p = await open('sample.html'); await T.connect(p); r = await turn(p, m, [use('propose_work_folder', { purpose: 'assessment' })], [true]); x = await shown(p);
    check(r.cards.length === 1 && !/not to\./.test(r.res[0].text) && /not a no/.test(r.res[0].text) && /"Work folder" at the top/.test(r.res[0].text) && x.length === 1 && x[0].btn === 'Choose or make the folder' && /paste its path into the address bar/.test(x[0].text), 'the window was closed: a button that opens it again, and the button of the page is named: ' + J(x));
    m.plan.push({ blocks: [text('Fine.')] }); await T.ask(p, 'D:\\my_folder, I want this one'); check(/closed the window without a folder/.test(J(last())) && /given a path: propose_work_folder/.test(J(last())), 'the user writes a path: the state says that the folder may be proposed again');
    r = await turn(p, m, [use('propose_work_folder', { purpose: 'assessment' })], [true]); check(r.cards.length === 1 && /paste its path into the address bar/.test(r.cards[0].text) && await E(p, 'window.__asked') === 2, 'and it is: ' + r.cards[0].text.slice(-110));
    await E(p, 'window.__pickName = "nx_work"'); x = await takeAnd(p, 'The folder is there.'); check(await E(p, 'PV.workfolder.state() === "on" && window.__act === true && PV.workfolder.name() === "nx_work"') && /window for the work folder/.test(x.said) && /ready/.test(x.said), 'the button in the conversation: the window opens inside the click, and the folder is set: ' + x.said.slice(0, 200));
    await E(p, () => PV.workfolder.forget()); await p.close();
    /* the folder for labelling only: its button belongs to the start page; and the user may take the button of the page */
    p = await open('index.html'); await T.connect(p); await turn(p, m, [use('propose_work_folder', { purpose: 'labelling' })], [true]); await p.click('#pathCoord'); await sleep(200); x = await shown(p);
    check(x.length === 1 && !x[0].seen && await E(p, 'PV.workfolder.state() === "none"'), 'a folder for labelling only is not made from another step: its button is not shown there'); await p.close();
    p = await open('sample.html'); await T.connect(p); await turn(p, m, [use('propose_work_folder', { purpose: 'assessment' })], [true]); await folder(p, 'nx_page', 'coord'); await sleep(200); check(!(await shown(p)).length && /Done on the page\./.test(await log(p)), 'the folder was chosen on the page: the button is done'); await E(p, () => PV.workfolder.forget()); await p.close();
    p = await open('sample.html'); await T.connect(p); await turn(p, m, [use('propose_work_folder', { purpose: 'assessment' })], [false]); r = await turn(p, m, [use('propose_work_folder', { purpose: 'assessment' })]);
    check(!r.cards.length && !(await shown(p)).length && /said no/.test(r.res[0].text) && await E(p, 'document.getElementById("wfChip").classList.contains("acring")'), 'after a no there is no second card; the button of the page is marked: ' + r.res[0].text); await p.close();
  });

  await part(5, 'files of the work folder first', async () => {
    p = await open('index.html'); await folder(p, 'nx_lab', 'interp'); await put(p, 'nx_lab/project/pts_interpreters.csv', DEMO + '/points_demo_latlon.csv'); await put(p, 'nx_lab/project/pts_sample.csv', DEMO + '/points_demo_latlon.csv'); await sleep(1700);
    await ready(p); fs.writeFileSync(DIR + '/p_project.json', J(await E(p, 'PV._test.projectObject()'))); await p.goto(T.url('index.html')); await sleep(300); await file(p, '#projFile', DIR + '/p_project.json'); await W(p, 'document.querySelector("#s-setup.on")'); await W(p, 'PV.workfolder.state() === "on"'); await T.connect(p);
    check(await E(p, 'PV.assist.kind()') === 'blind', 'the labelling conversation of an interpreter'); r = await turn(p, m, [use('go_to', { place: 'label/3' }), use('press', { id: 'points.file' }), offer('points.file')]);
    check(!r.cards.length && r.res[1].err && /has a file that fits here/.test(r.res[1].text) && r.res[2].err && !(await shown(p)).length && !/pts_/.test(J(last())), 'no window of the computer: the assistant is sent to the file of the folder, without its name: ' + r.res[1].text);
    r = await turn(p, m, [use('find_files', { field: 'points.file' }), use('open_file', { field: 'points.file', name: 'pts_interpreters.csv' })], [true]); check(r.cards.length === 1 && await E(p, 'PV.state.P && PV.state.P.name === "pts_interpreters.csv"') && !/pts_sample/.test(J(last())), 'it is opened from there, and the full points stay unnamed');
    r = await turn(p, m, [use('press', { id: 'points.file' })], [false]); check(r.cards.length === 1 && /choose the file/.test(r.cards[0].title), 'after find_files the window may be opened: none of them was the right one');
    r = await turn(p, m, [use('go_to', { place: 'label/1' }), use('press', { id: 'raster.file' })], [false]); check(r.cards.length === 1, 'nothing in the folder fits: the window, as before');
    await E(p, () => PV.workfolder.forget()); await p.close();
  });

  await part(6, 'the coordinator, elevation, English descriptions', async () => {
    p = await open('index.html'); await folder(p, 'nx_coord', 'coord'); if (!fs.existsSync(DIR + '/p_project.json')) { await ready(p); fs.writeFileSync(DIR + '/p_project.json', J(await E(p, 'PV._test.projectObject()'))); await p.goto(T.url('index.html')); await sleep(300); await W(p, 'PV.workfolder.state() === "on"'); } await put(p, 'nx_coord/project/a_project.json', DIR + '/p_project.json'); await sleep(1700); await T.connect(p);
    r = await turn(p, m, [use('go_to', { place: 'label/1' }), use('find_files', { field: 'project.own' }), use('open_file', { field: 'project.own', name: 'a_project.json' })], [true, true], 'Open the project of the folder and take me to Share');
    check(r.cards.length === 2 && /as its coordinator/.test(r.cards[1].title) && await E(p, 'PV.state.role === "coord" && PV.assist.kind() === "project" && !!PV.state.resume'), 'the project opens for its coordinator, in the conversation of the project: ' + J(r.cards[1]));
    check(/only the coordinator has "Share"/.test(last().system[0].text) && /project\.own/.test(last().system[0].text), 'the fixed text says which way leads to Share');
    await file(p, '#rfile', TIF); await W(p, 'PV.state.R'); await step(p, 2); await file(p, '#pfile', 'points_demo_wgs84.geojson'); await W(p, 'PV.state.built'); await step(p, 5); await calm(p); check(await E(p, '!!document.getElementById("pshare")'), 'and Share is there in step 6');
    x = await E(p, 'PV.assist.state("project").data.raster'); check(x.elevation === 'not to be proposed for this image', 'a file of the user: ' + x.elevation);
    x = await E(p, () => { const R0 = PV.state.R; PV.state.resume = null; PV.state.R = Object.assign(Object.create(Object.getPrototypeOf(R0)), R0, { virtual: true, crs: PV.state.rasterCrs, source: { kind: 'stac', provider: 'Test', collection: 'sentinel-2-c1-l2a', bands: [] } }); const a = PV.assist.state('project').data.raster.elevation; PV.state.R.source.elevation = { id: 'gem15', title: 'GEM' }; const b = PV.assist.state('project').data.raster.elevation; PV.state.R = R0; return [a, b]; });
    check(/can be added/.test(x[0]) && x[1] === 'added: GEM-15' && /GEM-15 first/.test(last().system[0].text) && /Never propose elevation for a file of the user, such as a drone image/.test(last().system[0].text), 'a satellite image of Find imagery: ' + J(x));
    /* English */
    await step(p, 4); n = await E(p, 'JSON.stringify(PV.state.classes)'); const cls = (d) => use('set_class_list', { classes: [{ code: '1', name: 'Water', description: d }, { code: '2', name: 'Trees', description: 'Woody plants above 5 m.' }] });
    r = await turn(p, m, [cls('Θάλασσα, λίμνες και ποτάμια.')]); check(!r.cards.length && r.res[0].err && /always in English/.test(r.res[0].text) && /Water/.test(r.res[0].text) && await E(p, 'JSON.stringify(PV.state.classes)') === n, 'a description in Greek is sent back, and no card opens: ' + r.res[0].text);
    r = await turn(p, m, [cls('Sea, lakes and rivers wider than 10 μm.')], [true]); check(r.cards.length === 1 && !r.res[0].err && await E(p, 'PV.state.classes[0].guide') === 'Sea, lakes and rivers wider than 10 μm.', 'in English it goes on the card');
    await E(p, 'PV._ai.setGuide(0, "Κείμενο του χρήστη")'); r = await turn(p, m, [cls('Κείμενο του χρήστη')]); check(!r.res[0].err, 'a text that the user wrote on the page stays as it is'); check(last().tools.find((t) => t.name === 'set_class_list').description.includes('these always in English') && /descriptions are always in English, whatever language/.test(last().system[0].text), 'the tool and the fixed text ask for English');
    m.dialog = (d) => d.accept(); await p.goto(T.url('index.html')); await W(p, 'PV.workfolder.state() === "on" && PV.assist.place() === "start"'); await sleep(300); r = await turn(p, m, [use('find_files', { field: 'project.file' })]); check(/without "Share".{0,60}project\.own in label\/1/.test((r.res[0].j || {}).about_this_control || ''), 'on the start page: before it opens the project there, the assistant is told that this way has no Share: ' + r.res[0].text);
    await E(p, () => PV.workfolder.forget()); await p.close();
  });

  await part(7, 'after 12 steps', async () => {
    p = await open('sample.html'); await T.connect(p); const look = () => ({ blocks: [use('read_page', { part: 'now' })] }); n = m.bodies.length; m.plan.push(...Array.from({ length: 12 }, look), { blocks: [text('Done: twelve looks. Not done: the map. Next: choose it.')] }); await T.ask(p, 'Do a lot');
    x = await shown(p); check(m.bodies.length === n + 13 && /12 steps are done/.test(words(last())) && /Call no tool now/.test(words(last())) && /Done: twelve looks/.test(await log(p)) && x.length === 1 && x[0].btn === 'Continue', 'the assistant writes a summary, and a button goes on: ' + J(x)); await p.screenshot({ path: DIR + '/7_steps.png' });
    check(!T.pairs(last().messages).length && J(last().tools) === J(m.bodies[n].tools) && !(await E(p, '[...document.querySelectorAll("#acLog .acq")].some((e) => /Written by the app/.test(e.innerText))')), 'the conversation stays whole, with the same tools, and that request is not shown');
    x = await takeAnd(p, 'Going on.'); check(x.n === 1 && /pressed Continue/.test(x.said) && !T.pairs(last().messages).length, 'Continue starts the next turn: ' + x.said);
    n = m.bodies.length; m.plan.push(...Array.from({ length: 13 }, look)); await T.ask(p, 'And again'); check(m.bodies.length === n + 13 && /Stopped after 12 steps\./.test(await log(p)) && (await shown(p)).length === 1, 'an assistant that asks for one more tool instead: it does not run, a line says so, and the button is there');
    check(!/Call no tool now/.test(J(await E(p, 'PV.aiChat._test.chat.messages.slice(-1)'))), 'without a summary the order to call no tool does not stay in the conversation');
    x = await takeAnd(p, 'Here.'); check(!T.pairs(last().messages).length && !m.errs.length, 'and the conversation goes on after it');
    m.plan.push(...Array.from({ length: 12 }, look), { blocks: [text('Done: A. Next: B.'), offer('sample/2')] }); await T.ask(p, 'Once more'); x = await shown(p); check(/Done: A\. Next: B\./.test(await log(p)) && x.length === 1 && x[0].btn === 'Continue', 'a summary with a call after it: the words stay, the call does not run'); x = await takeAnd(p, 'Well.'); check(!T.pairs(last().messages).length, 'and every call still has its result'); await p.close();
  });

  await part(8, 'a question while the assistant waits', async () => {
    p = await open('sample.html'); await T.connect(p); await p.click('#lcOpen'); await sleep(400); await turn(p, m, [use('press', { id: 'map.ready.draw' })]); const waits = () => E(p, '!document.getElementById("acWait").hidden');
    check(await waits(), 'it waits for the area'); m.plan.push({ blocks: [text('A sample is a set of points.')] }); await T.ask(p, 'What is a sample?'); x = J(last());
    check(/asked_already/.test(x) && /the area is drawn\. Do not say it again/.test(x) && await waits(), 'another question: the assistant is told that it asked already, and the wait goes on'); check(/Say it once: when your last answer said it already/.test(last().system[0].text), 'the fixed text says so too');
    n = m.bodies.length; m.plan.push({ blocks: [text('I see the area.')] }); await p.click('#lcDraw'); const b = await (await p.$('#lcMap .leaflet-container')).boundingBox(); await p.mouse.move(b.x + 80, b.y + 60); await p.mouse.down(); await p.mouse.move(b.x + 160, b.y + 120, { steps: 5 }); await p.mouse.up(); await W(p, '/I see the area/.test(document.getElementById("acLog").innerText)', 15000); await T.idle(p); check(m.bodies.length === n + 1 && !(await waits()), 'the area is drawn: the assistant goes on, once');
    m.plan.push({ blocks: [text('Fine.')] }); await T.ask(p, 'And now?'); check(!/asked_already/.test(J(last().messages.slice(-3))) && !(await waits()), 'what is done is not told as open');
    await turn(p, m, [use('press', { id: 'map.ready.draw' })]); await p.click('#acNoWait'); m.plan.push({ blocks: [text('Fine.')] }); await T.ask(p, 'And now?'); check(!(await waits()), '"Do not wait" ends it for good');
    /* the thing is done, and the page still reads the file, when the user writes */
    await turn(p, m, [use('wait_for_user', { what: 'map.file' })]); await E(p, 'window.__slow = PV.assistPages.BUSY.sample; PV.assistPages.BUSY.sample = () => true'); await file(p, '#mfile', MAP); await W(p, 'PV._smp.S.map'); await sleep(300); n = m.bodies.length; m.plan.push({ blocks: [text('Some seconds.')] }); await T.ask(p, 'How long does this take?'); x = J(last()); await E(p, 'PV.assistPages.BUSY.sample = window.__slow'); await sleep(900);
    check(m.bodies.length === n + 1 && !/asked_already/.test(J(last().messages.slice(-2))) && /chose a file/.test(x) && !(await waits()), 'a file was chosen and a question is asked while the page reads it: it is not told as open, and one answer comes, not two'); await p.close();
  });

  await part(9, 'the map of a panel', async () => {
    p = await open('sample.html'); await T.connect(p); const did = async () => { const k = m.bodies.length; m.plan.push({ blocks: [text('Fine.')] }); await T.ask(p, 'And now?'); const b = m.bodies[k]; for (let i = b.messages.length - 1; i > 0; i--) { const y = b.messages[i].content[0]; if (y.type === 'tool_result') return JSON.parse(y.content).user_did || []; if (b.messages[i].role === 'user') return []; } return []; };
    await p.click('#lcOpen'); await sleep(500); await did(); await E(p, 'PV.lcState.mv.map.setView([39.1, 26.3], 9, { animate: false })'); await sleep(400); check(!(await did()).some((y) => /moved the map/.test(y)), 'a map that the page moves is not told');
    const b = await (await p.$('#lcMap .leaflet-container')).boundingBox(), drag = async (dx, dy) => { await p.mouse.move(b.x + 200, b.y + 120); await p.mouse.down(); await p.mouse.move(b.x + 200 + dx, b.y + 120 + dy, { steps: 6 }); await p.mouse.up(); await sleep(250); };
    await drag(-60, 0); await drag(0, 40); await drag(-40, 10); await sleep(2200); x = await E(p, 'PV.assistTrace._test.lists.project.l.filter((e) => e.do === "moved").length'); r = (await did()).filter((y) => /moved the map/.test(y)); const at = await E(p, '(() => { const c = PV.lcState.mv.map.getCenter(); return [c.lat.toFixed(2), c.lng.toFixed(2)]; })()');
    check(x === 1 && r.length === 1 && r[0].includes('now around ' + at[0] + ', ' + at[1]) && /about [\d.]+ km wide/.test(r[0]) && !/times/.test(r[0]), 'three drags are one line, with the place where the map came to rest: ' + J(r));
    await drag(80, 0); r = (await did()).filter((y) => /moved the map/.test(y)); check(r.length === 1, 'a question right after the move holds it too: ' + J(r));
    await drag(60, 0); await p.click('input[name="lcArea"][value="view"]'); await sleep(200); r = await did(); check(r.findIndex((y) => /moved the map/.test(y)) === 0 && r.findIndex((y) => /map\.ready\.area/.test(y)) > 0, 'it stands before what was done after it: ' + J(r));
    r = await turn(p, m, [use('show_on_map', { place: 'Lesvos', west: 25.8, south: 38.9, east: 26.65, north: 39.42 })]); await sleep(1500); check(!(await did()).some((y) => /moved the map/.test(y)), 'nor a move of the assistant');
    await p.mouse.move(b.x + 200, b.y + 120); await p.mouse.down(); await p.mouse.up(); await sleep(1500); check(!(await did()).some((y) => /moved the map/.test(y)), 'a click that moves nothing is none'); await p.close();
  });

  await part(10, 'how it looks', async () => {
    p = await open('sample.html'); await T.connect(p); m.plan.push({ blocks: [text('An answer of the assistant, long enough to take two lines in the panel beside the page.')] }); await T.ask(p, 'A question of the user'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 0);
    m.plan.push({ blocks: [use('press', { id: 'map.file' })] }, { blocks: [text('Fine.')] }); await T.ask(p, 'Another map', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await sleep(200);
    x = await E(p, () => { const c = (s, q) => getComputedStyle(document.querySelector(s), q || null), v = (n) => { const e = document.createElement('i'); e.style.color = 'var(' + n + ')'; document.body.appendChild(e); const t = getComputedStyle(e).color; e.remove(); return t; }, d = document.getElementById('acLog'), r = d.getBoundingClientRect(); return { user: c('#acLog .acq', '::before').content, bot: c('#acLog .aca', '::before').content, yes: c('#acLog [data-acok]').borderTopColor === v('--pass'), no: c('#acLog [data-acno]').borderTopColor === v('--fail'), w: c('#acLog [data-acok]').borderTopWidth, wide: d.scrollWidth <= d.clientWidth + 1, left: document.querySelector('#acLog .acq').getBoundingClientRect().left - 28 >= r.left }; });
    check(/\u{1F642}/u.test(x.user) && /\u{1F916}/u.test(x.bot) && !/[\u{1F300}-\u{1FAFF}]/u.test(await log(p)) && x.left && x.wide, 'a face beside the words of the user, a robot beside those of the assistant; they are not part of the text: ' + J([x.user, x.bot]));
    check(x.yes && x.no && x.w === '2px', 'the frame of the yes is green, that of the no is red'); await p.hover('#acLog [data-acno]'); check(await E(p, 'getComputedStyle(document.querySelector("#acLog [data-acno]")).borderTopColor') === await E(p, '(() => { const e = document.createElement("i"); e.style.color = "var(--fail)"; document.body.appendChild(e); const t = getComputedStyle(e).color; e.remove(); return t; })()'), 'also under the mouse');
    await p.screenshot({ path: DIR + '/10_look.png' }); await p.click('#acLog [data-acno]'); await T.idle(p); await p.close();
  });

  await part(11, 'Resolve disagreements', async () => {
    p = await open('compare.html'); await file(p, '#mfile', MAP); await W(p, 'PV.cmpState.map'); await step(p, 1); await file(p, '#lfile', 'synthetic_labels_interp-A.csv', 'synthetic_record_interp-A.json', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-B.json'); await W(p, 'PV.cmpState.labels.length === 2 && PV.cmpState.records.length === 2'); await step(p, 2); await W(p, 'PV.cmpState.sample.state === "done"');
    await T.connect(p); await E(p, 'PV.aiJudge.open()'); await sleep(300); r = await turn(p, m, [use('read_page', { part: 'now' }), use('press', { id: 'resolve.use' }), use('explain', { topic: 'compare/disagreements' })]); x = r.res[0].j.controls.map((c) => c.id);
    check(['resolve.back', 'resolve.id', 'resolve.raster', 'resolve.ai', 'resolve.use', 'resolve.all', 'resolve.labels', 'resolve.decisions'].every((y) => x.includes(y)) && x.every((y) => /^resolve\./.test(y)), 'the assistant knows the controls of the screen: ' + x.join(', '));
    check(r.res[1].err && !r.cards.length && /not typed yet/.test(r.res[1].text), 'without an id nothing is pressed: ' + r.res[1].text); check(/The button "AI second look \(blind\)" on the page opens it/.test(r.res[2].text), 'and it knows where the AI second look is');
    r = await turn(p, m, [use('set_fields', { changes: [{ id: 'resolve.id', value: 'decider-01' }] }), use('press', { id: 'resolve.raster' })], [true].slice(1)); check(await E(p, 'document.getElementById("rsAdj").value === "decider-01"') && r.cards.length === 1 && /Raster of the project/.test(r.cards[0].title), 'it can fill in the id, and the raster has its card: ' + J(r.cards[0]));
    const known = await E(p, 'PV.assist.find("compare/disagreements").flatMap((f) => f.els).some((e) => e.closest(".rscard"))'); check(!known && !/interp-A|interp-B/.test(J(last().messages)), 'never a decision, and no label is told');
    await p.click('.rscard [data-dec]'); await sleep(200); r = await turn(p, m, [offer('resolve.use')]); x = await shown(p); n = m.bodies.length; await take(p); await W(p, 'PV.cmpState.labels.length === 3', 20000); await sleep(600); check(x[0].btn === 'Use the decided labels in this comparison' && m.bodies.length === n && await E(p, 'PV.assist.kind()') === 'project', 'the button in the conversation adds the decided labels; the page is back at the comparison, with its own conversation: ' + J(x));
    await E(p, 'PV.aiJudge.open()'); await sleep(300); m.plan.push({ blocks: [use('press', { id: 'resolve.back' })] }); await T.ask(p, 'Take me back', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await T.yes(p); await W(p, 'PV.assist.kind() === "project"', 10000); await T.idle(p); m.plan.length = 0; check(await E(p, 'PV.assist.place()') === 'compare/2', 'and it can go back, after a yes'); await p.close();
  });

  check(!m.bodies.some((b) => T.pairs(b.messages).length), 'all ' + m.bodies.length + ' bodies: every call has exactly one result');
  check(!m.raw.some((y) => y.includes(T.KEY)), 'the key is in no body');
  check(!m.errs.length && !m.other.filter((u) => !/arcgisonline|openstreetmap|planetarycomputer|e84-mock/.test(u)).length, 'no JavaScript error' + (m.errs.length ? ': ' + m.errs.slice(0, 3).join(' | ') : '') + (m.other.length ? ' (refused: ' + [...new Set(m.other.map((u) => new URL(u).host))].join(', ') + ')' : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
