// Point Verification: the assistant knows what the user did on the page, waits for the page and goes on by itself (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_trace.js      (needs puppeteer-core and Edge or Chrome)
//   1  the trace: buttons, choices, files, drawings, steps, reload, messages; what goes with a question, once; no typed text, no file name;
//      nothing the assistant did itself; without a key nothing is kept; "New conversation" and "Forget key" empty it
//   2  the assistant reads what the panels say: an area that is too large is refused before anything is pressed
//   3  an action that starts a download gives the page when it is ready; Stop ends the wait
//   4  the assistant asks for one thing and goes on by itself when it is done, once; not with text in the box, not with the panel closed, not after "Do not wait"
//   5  a card that replaces a map or an image says what is replaced and what is cleared
//   6  the map of a panel goes to a named place
//   7  the work folder: proposed once, the window opens inside the click, saves say where the files went
//   8  Copy puts the conversation on the clipboard
//   9  labelling: the trace holds fixed words only, there is no going on by itself, and the way out of the export screen is told
// Not proven here: the windows of the browser for files and folders. Ready maps and images are made by the test, without a network.
const fs = require('fs');
const T = require('./assistant_mock.js');
const { E, W, sleep, use, text, turn } = T, DEMO = T.DEMO;
const C = T.counter(), check = C.check, DIR = T.dir('assistant_trace');
const MAP = 'worldcover_2021_v200_lesvos_demo.tif', J = JSON.stringify;

(async () => {
  const browser = await T.launch({ width: 1500, height: 1000 }), m = T.mock();
  const open = async (f, pre) => { const p = await m.attach(await browser.newPage()); await p.evaluateOnNewDocument(() => { try { localStorage.setItem('pv1:basemap', 'none'); } catch (e) { /* none */ } }); if (pre) await p.evaluateOnNewDocument(pre); await p.goto(T.url(f)); await sleep(250); return p; };
  const file = async (p, sel, ...f) => (await p.$(sel)).uploadFile(...f.map((x) => (/[\\/]/.test(x) ? x : DEMO + '/' + x)));
  const step = async (p, i) => { await p.click('#stepList [data-step="' + i + '"]'); await sleep(300); };
  /* as a user does it: a script that sets a value sends events the trace does not count */
  const fill = async (p, sel, v) => { await p.click(sel); await p.keyboard.down('Control'); await p.keyboard.press('a'); await p.keyboard.up('Control'); await p.keyboard.type(v); await p.keyboard.press('Tab'); await sleep(300); };
  const pick = async (p, sel) => { await p.focus(sel); await p.keyboard.press('ArrowDown'); await sleep(400); };
  const part = async (name, fn) => { console.log(name); try { await fn(); } catch (e) { check(false, 'this part ended early: ' + String((e && e.stack) || e).split('\n').slice(0, 3).join(' ')); m.plan.length = 0; } };
  const last = () => m.bodies[m.bodies.length - 1], content = (b) => b.messages[b.messages.length - 1].content[0].content;
  /* the state that the app sent with the last question of the user */
  const sentWith = (b) => { for (let i = b.messages.length - 1; i > 0; i--) { const x = b.messages[i].content[0]; if (x.type === 'tool_result' && /^toolu_app_/.test(x.tool_use_id)) return JSON.parse(x.content); if (b.messages[i].role === 'user' && x.type === 'text') return null; } return null; };
  const say = async (p, q) => { const n = m.bodies.length; m.plan.push({ blocks: [text('Fine.')] }); await T.ask(p, q || 'And now?'); return sentWith(m.bodies[n]); };
  const did = async (p, q) => ((await say(p, q)) || {}).user_did || [];
  const log = (p) => T.log(p);
  /* a ready map without a network: the demo raster under another name, after a while */
  const readyMaps = (p, ms) => E(p, (t) => {
    const R0 = PV.smpState.map.R, L = PV.landcover; window.__n = 0;
    L.plan = async (s) => ({ s }); L.build = async (blk, o) => { window.__n++; o.onProgress('Reading the tiles', 0.5); for (let i = 0; i < t / 50; i++) { await new Promise((r) => setTimeout(r, 50)); if (o.signal.aborted) throw new DOMException('Stopped', 'AbortError'); } return Object.assign(Object.create(Object.getPrototypeOf(R0)), R0, { name: 'Ready ' + blk.s.label, source: { id: blk.s.id, title: blk.s.label, provider: 'Test', credit: 'Test', licence: 'none', area_lonlat: [26.2, 39.0, 26.4, 39.1], classes: [], items: [{}] } }); };
  }, ms);
  const box = (p, b) => E(p, (x) => { PV.lcState.box = x; PV.lcpanel._paint(); }, b);
  let p, r, d, x;

  await part('1. the trace', async () => {
    p = await open('sample.html');
    await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 3); await pick(p, '#alloc');
    check(await E(p, 'sessionStorage.getItem("pv1:trace:project") === null && PV.assistTrace.seq("project") === 0'), 'without a key nothing is kept');
    await T.connect(p); d = await did(p, 'Hello'); check(!d.length, 'connecting a key starts an empty list: ' + J(d));
    await step(p, 2); await fill(p, '[data-name="0"]', 'SECRETNAME');
    await p.click('[data-inc="1"]'); await sleep(300); await step(p, 3); await fill(p, '#ntot', '77'); await pick(p, '#alloc');
    d = await did(p); const t = d.join(' | ');
    check(/opened sample\/3/.test(t) && /opened sample\/4/.test(t) && /set class\.include\.1 "[^"]*" to off/.test(t) && /set design\.n "Number of points n" to 77/.test(t) && /set design\.alloc "Allocation" to \w/.test(t), 'steps, a tick box, a number and a list are told with the id and the words of the control: ' + t);
    check(/set class\.name\.0/.test(t) && !/SECRETNAME/.test(t), 'a text that was typed is named without the text');
    check(!(await did(p)).length && !/user_did/.test(J(sentWith(last()) || {})), 'what was told is not told again');
    r = await turn(p, m, [use('set_fields', { changes: [{ id: 'design.n', value: '88' }] }), use('go_to', { place: 'sample/5' })]); d = await did(p); check(!d.length, 'what the assistant did itself is not in it: ' + J(d));
    await step(p, 3); await did(p); const other = await E(p, '[...document.querySelectorAll(\'input[name="dtype"]\')].find((e) => !e.checked).value'); r = await turn(p, m, [use('set_fields', { changes: [{ id: 'design.type', value: other }] })]); d = await did(p); check(await E(p, 'PV.smpState.design.type') === other && !d.length, 'nor a choice between buttons that it made: ' + J(d));
    const un = await p.$$('#acLog [data-acundo]'); await un[un.length - 1].click(); await sleep(600); d = await did(p); check(await E(p, 'PV.smpState.design.type') !== other && !d.some((y) => /design\.type/.test(y)), 'nor "Undo": ' + J(d)); await step(p, 4); await did(p);
    for (let i = 0; i < 3; i++) { await p.click('#cpx').catch(() => {}); await sleep(150); } d = await did(p); check(d.length === 1 && /pressed limit\.distance\.pixels .*\(3 times\)/.test(d[0]), 'a repeat is one line with a count: ' + J(d));
    await E(p, 'document.querySelector("#stepList [data-step=\\"5\\"]").click()'); await sleep(200); await E(p, 'document.getElementById("newseed").click()'); await sleep(200); d = await did(p); check(!d.some((y) => /pressed/.test(y)), 'a click made by a script is not the user: ' + J(d));
    await step(p, 0); await file(p, '#mfile', DEMO + '/points_demo_utm.csv'); await sleep(900); d = (await did(p)).join(' | '); const s0 = sentWith(last());
    check(/chose a file for map\.file "Classified map"/.test(d) && !/points_demo/.test(d) && (s0.page_says || []).some((y) => y.kind === 'error'), 'a wrong file: that it was chosen, without its name, and the message of the page in its state: ' + d + ' ' + J(s0.page_says));
    await p.reload(); await sleep(500); await W(p, 'PV.ai.connected()', 15000); d = await did(p); check(d.some((y) => /loaded the page "Design a sample" again/.test(y)), 'a reload is told: ' + J(d));
    await p.goto(T.url('compare.html')); await sleep(400); await W(p, 'PV.ai.connected()', 15000); d = await did(p); check(d.some((y) => /opened the page "Compare and report"/.test(y)), 'and that the user opened another page');
    for (let i = 0; i < 60; i++) await E(p, (k) => PV.assistTrace._test.add('project', { do: 'x', id: 'made.up' + k, t: 'made up ' + k + ' ' + 'y'.repeat(100) }), i); x = await E(p, '({ n: PV.assistTrace._test.lists.project.l.length, t: PV.assistTrace.news("project") })');
    check(x.n === 40 && x.t.length <= 20 && x.t.join('').length <= 1500 && /made up 59/.test(x.t[x.t.length - 1]), 'the list is bounded: 40 kept, ' + x.t.length + ' told (' + x.t.join('').length + ' characters), the newest last');
    await p.click('#acNew'); await sleep(100); check(await E(p, 'sessionStorage.getItem("pv1:trace:project") === null && PV.assistTrace.news("project").length === 0'), '"New conversation" empties it');
    await step(p, 1); await E(p, 'PV.assistTrace._test.add("blind", { do: "x", id: "", t: "x" })'); check(await E(p, '!!sessionStorage.getItem("pv1:trace:project")'), '(there is something again)');
    await p.click('#acChange'); await sleep(100); await p.click('#aiForget'); await sleep(200); check(await E(p, 'Object.keys(sessionStorage).every((k) => !/^pv1:trace/.test(k)) && !PV.assistTrace.news("project").length'), '"Forget key" empties both lists'); await p.close();
    /* what it costs */
    p = await open('sample.html'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await T.connect(p); await did(p, 'Hello'); await step(p, 3); const full = J(await E(p, 'PV.assist.state("project")')).length; await say(p);
    await fill(p, '#ntot', '99'); x = await say(p);
    check(x.only_what_changed && x.place === 'sample/4' && x.data.design.points === 99 && !x.data.map && J(x).length < full * 0.6, 'on a step that the assistant has seen only what changed goes along: ' + J(x).length + ' characters, the whole page has ' + full);
    r = await turn(p, m, [use('go_to', { place: 'sample/5' }), use('go_to', { place: 'sample/4' })]); x = r.res.map((y) => y.j); check(x.every((y) => y.only_what_changed && !y.steps && !(y.data || {}).classes && y.controls.length) && x[1].controls.some((c) => c.id === 'design.n' && c.value === '99'), 'another step of the same page: its controls whole, of the data only what changed: ' + r.res.map((y) => y.text.length).join(' and ') + ' characters');
    m.plan.push({ blocks: [use('go_to', { place: 'label/3' })] }, { blocks: [text('Here we are.')] }); await T.ask(p, 'Go to the points', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await Promise.all([p.waitForNavigation(), T.yes(p)]); await W(p, 'window.PV && PV.aiChat && !PV.aiChat.busy() && !PV.aiChat.pending() && /Here we are/.test(document.getElementById("acLog").innerText)', 20000);
    x = JSON.parse(content(last())).page; check(x.place === 'label/3' && x.steps && x.data && !x.only_what_changed, 'another page is told whole'); d = await did(p); check(!d.length, 'a page that the assistant opened is not a page that the user opened: ' + J(d)); await p.close();
  });

  await part('2. what the panels say', async () => {
    p = await open('sample.html'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await T.connect(p); await step(p, 0); await readyMaps(p, 300);
    r = await turn(p, m, [use('press', { id: 'map.ready' })]); let pg = r.res[0].j.page; check((pg.page_says || []).some((y) => /Press Draw area/.test(y.text)), 'the status line of the ready maps is told: ' + J(pg.page_says));
    r = await turn(p, m, [use('press', { id: 'map.ready.get' })]); check(!r.cards.length && r.res[0].err && /No area is drawn yet/.test(r.res[0].text), 'without an area nothing is pressed, and the assistant is told why: ' + r.res[0].text);
    await box(p, [25.8, 38.9, 26.62, 39.42]); r = await turn(p, m, [use('read_page', { part: 'now' }), use('press', { id: 'map.ready.get' })]);
    const line = (r.res[0].j.page_says || []).map((y) => y.text).join(' '); check(/Your area: \d+ × \d+ km/.test(line), 'the line about the size of the area is told before: ' + line);
    if (await E(p, 'PV.landcover.areaProblem(PV.landcover.source(PV.lcState.src), PV.lcState.box, "draw")')) check(!r.cards.length && r.res[1].err && /would refuse it: Your area is/.test(r.res[1].text) && /press map\.ready\.draw/.test(r.res[1].text) && await E(p, 'window.__n') === 0, 'an area that is too large: no card, nothing is pressed, and the words of the page come back: ' + r.res[1].text);
    else console.log('   --   this area fits by now');
    await box(p, [20, 30, 40, 50]); await p.click('#lcGet'); await sleep(300); d = await say(p); check((d.page_says || []).some((y) => y.kind === 'error' && /Your area is/.test(y.text)) && (d.user_did || []).some((y) => /pressed map\.ready\.get "Get the map"/.test(y)), 'the user pressed it: the red line of the panel and the press are told: ' + J([d.page_says, d.user_did]).slice(0, 400));
    x = await E(p, () => { const b = document.createElement('button'); b.innerHTML = '<span><b>17 Jul 2023</b><span>clouds 0 % · covers all</span><span>Landsat 8</span></span>'; const c = document.createElement('p'); c.innerHTML = 'Press <b>Draw</b>, then <i>wait</i>.'; return [PV.assist.words(b), PV.assist.words(c)]; });
    check(x[0] === '17 Jul 2023, clouds 0 % · covers all, Landsat 8' && x[1] === 'Press Draw, then wait.', 'the parts of a list entry are apart: "' + x[0] + '"');
    pg = await E(p, 'PV.assist.state("project").controls.filter((c) => c.id === "map.ready.draw").map((c) => c.label)'); check(pg[0] === 'Draw again', 'a button is named as the page names it now: ' + pg[0]); await p.close();

    p = await open('index.html'); await p.click('#pathCoord'); await sleep(200); await T.connect(p); await p.click('#stacOpen'); await sleep(300); await p.click('#stacFind'); await sleep(300); d = await say(p);
    check((d.page_says || []).some((y) => y.kind === 'error' && /Draw your area on the map first/.test(y.text)) && (d.page_says || []).some((y) => /Around my points: Open your points in step 3 first/.test(y.text)), 'Find imagery: the red line, and why "Around my points" cannot be chosen: ' + J(d.page_says)); await p.close();
  });

  await part('3. waiting for the page', async () => {
    p = await open('sample.html'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await T.connect(p); await step(p, 0); await readyMaps(p, 6500); await p.click('#lcOpen'); await sleep(300); await box(p, [26.2, 39.0, 26.4, 39.1]);
    const t0 = Date.now(); r = await turn(p, m, [use('press', { id: 'map.ready.get' })], [true]); const pg = r.res[0].j && r.res[0].j.page;
    check(Date.now() - t0 > 6000 && pg && /^Ready /.test(pg.data.map.name) && Array.isArray(pg.data.classes) && !/still at work/.test(r.res[0].text), 'a download of 6.5 s: the result comes with the finished page: ' + J(pg && pg.data.map).slice(0, 120));
    await p.click('#lcOpen'); await sleep(300); m.plan.push({ blocks: [use('press', { id: 'map.ready.get' })] }); await T.ask(p, 'Once more', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await T.yes(p); await sleep(2200);
    check(/Waiting for the page/.test(await log(p)), 'a line says that it waits'); const t1 = Date.now(); await p.click('#acSend'); await T.idle(p); check(Date.now() - t1 < 1500 && /Stopped\./.test(await log(p)), 'Stop ends the wait');
    await W(p, '!PV.lcState.busy && PV.smpState.areaState === "done"', 20000); await sleep(600); d = await did(p); check(d.some((y) => /finished loading \(\d+ s\)/.test(y)), 'and that the loading ended is told with the next question: ' + J(d)); await p.close();
  });

  await part('4. going on by itself', async () => {
    p = await open('compare.html'); await file(p, '#mfile', MAP); await W(p, 'PV.cmpState.map'); await step(p, 1); await file(p, '#lfile', 'synthetic_labels_interp-A.csv', 'synthetic_record_interp-A.json'); await W(p, 'PV.cmpState.labels.length === 1'); await step(p, 2); await W(p, 'PV.cmpState.sample.state === "done"'); await step(p, 3); await T.connect(p);
    r = await turn(p, m, [use('press', { id: 'mapping.confirm' })]); let n = m.bodies.length;
    check(/starts your next turn/.test(r.res[0].text) && /goes on when you have pressed “I have checked this mapping”\./.test(await E(p, 'document.getElementById("acWait").innerText')), 'a control for the user alone is marked, and a line says what the assistant waits for');
    m.plan.push({ blocks: [text('The mapping is confirmed.')] }); await p.click('#confirmMap'); await W(p, '/The mapping is confirmed/.test(document.getElementById("acLog").innerText)', 15000); await T.idle(p);
    x = last(); const q = x.messages.filter((y) => y.role === 'user' && y.content[0].type === 'text').pop().content[0].text;
    check(m.bodies.length === n + 1 && /Written by the app/.test(q) && /pressed mapping\.confirm/.test(q) && sentWith(x).data.class_mapping.confirmed_by_the_user === true && /You pressed “I have checked this mapping”\./.test(await log(p)), 'the user pressed it: one more turn by itself, with the page as it is now and a line on screen');
    check(!T.pairs(x.messages).length && !(await E(p, '[...document.querySelectorAll("#acLog .acq")].some((e) => /Written by the app/.test(e.innerText))')), 'the conversation stays whole, and that text is not shown as if the user wrote it');
    n = m.bodies.length; await p.click('#confirmMap').catch(() => {}); await sleep(900); check(m.bodies.length === n, 'only once for each wait');
    const again = async (what) => { await E(p, 'PV.cmpState.mappingConfirmed = false; PV._cmp.goStep(3)'); await sleep(200); await turn(p, m, [use('press', { id: 'mapping.confirm' })]); n = m.bodies.length; await what(); await p.click('#confirmMap'); await sleep(1200); return m.bodies.length - n; };
    check(await again(() => p.click('#acNoWait')) === 0, '"Do not wait" ends it'); check(await again(() => p.type('#acIn', 'x')) === 0, 'so does anything typed'); await p.$eval('#acIn', (e) => { e.value = ''; });
    /* the panel is closed when it happens (in a narrow window it lies over the control): nothing is sent, and it goes on when the panel is open again */
    await p.setViewport({ width: 700, height: 900 }); await E(p, 'PV.cmpState.mappingConfirmed = false; PV._cmp.goStep(3)'); await sleep(200); await turn(p, m, [use('press', { id: 'mapping.confirm' })]); n = m.bodies.length;
    x = await E(p, () => { const b0 = document.getElementById('confirmMap'); b0.scrollIntoView({ block: 'center' }); const q0 = b0.getBoundingClientRect(), t = document.elementFromPoint(q0.left + q0.width / 2, q0.top + q0.height / 2); return { under: !b0.contains(t), line: document.getElementById('acWait').innerText }; });
    check(x.under && /If this panel is in the way, close it\. The assistant goes on when you open it again\./.test(x.line), 'a narrow window: the panel lies over the control, and the line says to close it: ' + x.line);
    await p.click('#aiClose'); await sleep(300); await p.click('#confirmMap'); await sleep(1200); check(m.bodies.length === n, 'with the panel closed nothing is sent');
    m.plan.push({ blocks: [text('Seen after the panel came back.')] }); await p.click('#aiBtn'); await W(p, '/Seen after the panel came back/.test(document.getElementById("acLog").innerText)', 8000).catch(() => {}); await T.idle(p); m.plan.length = 0;
    check(m.bodies.length === n + 1 && /You pressed “I have checked this mapping”\.\s+Seen after/.test(await log(p)) && await E(p, '!PV.aiChat._test.chat.wait'), 'the panel is opened again: the assistant goes on, once'); await p.setViewport({ width: 1500, height: 1000 }); await sleep(200);
    await E(p, 'PV.ai.setAssist({ cap: 0.0001 })'); n = m.bodies.length; await E(p, 'PV.cmpState.mappingConfirmed = false; PV._cmp.goStep(3); PV.aiChat._test.chat.wait = { id: "mapping.confirm", name: "x", from: 0 }'); await sleep(200); await p.click('#confirmMap'); await sleep(1500);
    check(m.bodies.length === n && /could pass your limit/.test(await log(p)) && await E(p, 'document.getElementById("acIn").value') === '', 'the limit of the conversation holds for it too, and nothing is put into the question box'); await E(p, 'PV.ai.setAssist({ cap: 1 })');
    /* done while the assistant is still writing */
    await E(p, 'PV.cmpState.mappingConfirmed = false; PV._cmp.goStep(3)'); await sleep(200); let free; m.plan.push({ blocks: [use('wait_for_user', { what: 'mapping.confirm' })] }, { blocks: [text('Please press it.')], hold: new Promise((k) => { free = k; }) }, { blocks: [text('Thank you, seen.')] }); n = m.bodies.length;
    await T.ask(p, 'What now?', false); for (let i = 0; i < 100 && m.bodies.length < n + 2; i++) await sleep(50); await p.click('#confirmMap'); await sleep(300); free(); await W(p, '/Thank you, seen/.test(document.getElementById("acLog").innerText)', 15000); check(m.bodies.length === n + 3, 'done before the assistant had finished its sentence: it goes on after it'); await T.idle(p);
    r = await turn(p, m, [use('wait_for_user', { what: 'nowhere' }), use('wait_for_user', { what: 'map.ready.draw' })]); check(r.res.every((y) => y.err), 'it can only wait for a control of the step on screen');
    /* a reload closes the files, so the wait ends: it is said */
    await turn(p, m, [use('press', { id: 'mapping.confirm' })]).catch(() => {}); await E(p, 'PV.cmpState.mappingConfirmed = false; PV._cmp.goStep(3)'); await sleep(200); await turn(p, m, [use('press', { id: 'mapping.confirm' })]); await p.reload(); await sleep(600); x = await log(p); check(/no longer waits/.test(x) && await E(p, 'document.getElementById("acWait").hidden'), 'a reload ends the wait, and the conversation says so: ' + x.slice(-140).replace(/\n/g, ' / ')); await p.reload(); await sleep(500); check((await log(p)).split('no longer waits').length === 2, 'once'); await p.close();
    /* an area: done when it is drawn */
    p = await open('sample.html'); await T.connect(p); await p.click('#lcOpen'); await sleep(400); r = await turn(p, m, [use('press', { id: 'map.ready.draw' })]); n = m.bodies.length; x = await E(p, 'document.getElementById("acWait").innerText'); check(/goes on when the area is drawn\./.test(x) && !/Draw area/.test(x), 'a drawing: the line names what it waits for, not the button: ' + x); m.plan.push({ blocks: [text('I see the area.')] });
    await p.click('#lcDraw'); await sleep(700); check(m.bodies.length === n, 'Draw area is pressed: not done yet');
    const b = await (await p.$('#lcMap .leaflet-container')).boundingBox(); await p.mouse.move(b.x + 80, b.y + 60); await p.mouse.down(); await p.mouse.move(b.x + 160, b.y + 120, { steps: 5 }); await p.mouse.up(); await W(p, '/I see the area/.test(document.getElementById("acLog").innerText)', 15000); await T.idle(p);
    check(m.bodies.length === n + 1 && /You drew an area on the map\./.test(await log(p)) && /Your area: /.test(J(sentWith(last()).page_says)), 'the area is drawn: the assistant goes on, and knows its size: ' + J(sentWith(last()).page_says).slice(0, 160)); await p.close();
  });

  await part('4b. who did it', async () => {
    p = await open('sample.html'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await T.connect(p); await did(p, 'Hello'); await step(p, 2); await did(p);
    /* the assistant sets a tick box right after a press of the user, in the turn that starts by itself */
    await turn(p, m, [use('wait_for_user', { what: 'class.include.0' })]); check(/goes on when you have set “/.test(await E(p, 'document.getElementById("acWait").innerText')), 'a field: the line says that it is set'); m.plan.push({ blocks: [use('set_fields', { changes: [{ id: 'class.include.1', value: 'off' }] })] }, { blocks: [text('One more is out.')] });
    await p.click('[data-inc="0"]'); await W(p, '/One more is out/.test(document.getElementById("acLog").innerText)', 15000); await T.idle(p); x = await E(p, 'PV.assistTrace._test.lists.project.l.map((e) => e.t)'); d = await did(p);
    check(await E(p, '!document.querySelector(\'[data-inc="1"]\').checked') && x.some((y) => /class\.include\.0/.test(y)) && !x.concat(d).some((y) => /class\.include\.1/.test(y)), 'a tick box that the assistant sets a moment after a press of the user is not told as done by the user: ' + J(x.slice(-3)));
    /* a number typed in the page and then a click into the panel: the change comes after that click */
    await step(p, 3); await did(p); await p.click('#ntot'); await p.keyboard.down('Control'); await p.keyboard.press('a'); await p.keyboard.up('Control'); await p.keyboard.type('91'); await p.click('#acIn'); await sleep(300); d = await did(p); check(d.some((y) => /set design\.n .* to 91/.test(y)), 'a number typed just before a click into the panel is told: ' + J(d));
    /* a card is open, or a download runs, and the user goes on in the page */
    await step(p, 0); await did(p); m.plan.push({ blocks: [use('press', { id: 'map.file' })] }, { blocks: [text('As you wish.')] }); await T.ask(p, 'Another map', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await step(p, 2); await p.click('[data-inc="1"]'); await sleep(200); await step(p, 3); await p.click('#acLog [data-acno]'); await T.idle(p); await sleep(200); d = (await did(p)).join(' | ');
    check(/opened sample\/3 \| set class\.include\.1 .* \| opened sample\/4/.test(d), 'steps opened while a card is open are told: ' + d);
    await step(p, 0); await readyMaps(p, 5000); await p.click('#lcOpen'); await sleep(300); await box(p, [26.2, 39.0, 26.4, 39.1]); await did(p); m.plan.push({ blocks: [use('press', { id: 'map.ready.get' })] }, { blocks: [text('It is there.')] }); await T.ask(p, 'Get it', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await T.yes(p); await sleep(1800); const at1 = await E(p, 'PV.assist.place()'); await step(p, 1); await T.idle(p); await sleep(300); d = (await did(p)).join(' | ');
    check(at1 === 'sample/1' && /opened sample\/2/.test(d) && !/pressed map\.ready\.get/.test(d), 'a step opened while the assistant waits for a download is told, the press of the assistant is not: ' + d); await p.close();
    p = await open('compare.html'); await T.connect(p); await file(p, '#mfile', MAP); await W(p, 'PV.cmpState.map'); await step(p, 5); x = (await E(p, 'PV.assist.says()')).map((y) => y.text).join(' || '); check(/Still open: \w/.test(x) && !/[:.],/.test(x), 'a line of the page: no comma after a colon or a full stop: ' + x.slice(0, 200)); await p.close();
  });

  await part('5. a card that replaces', async () => {
    p = await open('sample.html'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await T.connect(p); await readyMaps(p, 100); await step(p, 2); await p.click('[data-inc="1"]'); await sleep(200); await step(p, 3); await fill(p, '#ntot', '60'); await step(p, 0); await p.click('#lcOpen'); await sleep(300); await box(p, [26.2, 39.0, 26.4, 39.1]);
    r = await turn(p, m, [use('press', { id: 'map.ready.get' })], [false]); x = r.cards[0] || {};
    check(/replace the map that is open/.test(x.title) && x.text.includes(MAP) && /Cleared with it: the classes you left out and the numbers typed in step 4\./.test(x.text), 'a ready map over an open one: ' + J(x)); await p.close();
    p = await open('index.html'); await p.click('#pathCoord'); await T.connect(p); await file(p, '#rfile', 'sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); r = await turn(p, m, [use('press', { id: 'raster.file' })], [false]); x = r.cards[0] || {};
    check(/It takes the place of "sentinel2/.test(x.text) && /band roles, the coordinate system and the stretch/.test(x.text) && /Points and classes stay/.test(x.text), 'another raster over the open one: ' + J(x));
    check(x.title === 'Raster: choose the file that replaces the image that is open', 'the title of a file card says that it replaces: ' + x.title);
    await p.$eval('#rurl', (e) => { e.value = 'https://example.org/a.tif'; }); r = await turn(p, m, [use('press', { id: 'raster.url.open' })], [false]); check((r.cards[0] || {}).title === 'Open this address and replace the image that is open?', 'so does the card of an address: ' + (r.cards[0] || {}).title); await p.close();
    p = await open('index.html'); await p.click('#pathCoord'); await T.connect(p); r = await turn(p, m, [use('press', { id: 'raster.file' })], [false]); check((r.cards[0] || {}).title === 'Raster: choose the file', 'nothing is open: no word about it: ' + (r.cards[0] || {}).title); await p.close();
  });

  await part('6. the map goes to a place', async () => {
    p = await open('sample.html'); await T.connect(p); const L = { place: 'Lesvos', west: 25.8, south: 38.9, east: 26.65, north: 39.42 };
    r = await turn(p, m, [use('show_on_map', L)]); check(r.res[0].err && /No map for an area is open/.test(r.res[0].text), 'without a map there is nothing to move');
    await p.click('#lcOpen'); await sleep(400); r = await turn(p, m, [use('show_on_map', L), use('show_on_map', Object.assign({}, L, { west: 27 })), use('show_on_map', Object.assign({}, L, { west: 'x' }))]);
    x = await E(p, '(() => { const b = PV.lcState.mv.map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; })()');
    check(x[0] <= 25.8 && x[1] <= 38.9 && x[2] >= 26.65 && x[3] >= 39.42 && x[2] - x[0] < 4 && !(await E(p, 'PV.lcState.box')) && /approximate/.test(r.res[0].text) && /Moved the map to "Lesvos"/.test(await log(p)), 'the ready maps show the place, and no area is chosen: ' + x.map((y) => y.toFixed(2)));
    check(r.res[1].err && r.res[2].err, 'a box that is none is refused'); await p.close();
    p = await open('index.html'); await p.click('#pathCoord'); await T.connect(p); await p.click('#stacOpen'); await sleep(400); r = await turn(p, m, [use('show_on_map', L)]); check(!r.res[0].err && await E(p, 'PV.stacState.mv.map.getBounds().contains([39.15, 26.2]) && PV.stacState.mv.map.getZoom() > 7'), 'Find imagery too'); await p.close();
    p = await open('sample.html'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await T.connect(p); await step(p, 1); await p.click('#adOpen'); await sleep(400); r = await turn(p, m, [use('show_on_map', L)]); check(!r.res[0].err, 'and the drawing of the area of interest'); await p.close();
  });

  await part('7. the work folder', async () => {
    const HELP = () => { const at = async (q) => (await navigator.storage.getDirectory()).getDirectoryHandle(q, { create: true }); window.showDirectoryPicker = async () => { window.__act = navigator.userActivation.isActive; if (window.__no) throw new DOMException('no', 'AbortError'); return at('tr_work'); }; };
    /* the start page: a person who only labels gets the folder for labelling */
    p = await open('index.html', HELP); await T.connect(p); d = await say(p, 'Hello'); check(/labelling/.test(d.work_folder || ''), 'on the start page the state says that there are two kinds of work folder: ' + d.work_folder);
    r = await turn(p, m, [use('propose_work_folder', { purpose: 'labelling' })], [true]); await sleep(300); x = await E(p, async () => { const d1 = await (await navigator.storage.getDirectory()).getDirectoryHandle('tr_work'), l = []; for await (const [n0, h] of d1.entries()) if (h.kind === 'directory') l.push(n0); return { role: PV.workfolder.role(), l: l.sort().join() }; });
    check(x.role === 'interp' && x.l === 'images,labels,project' && /labelling/.test(r.cards[0].text) && r.res[0].j && !r.res[0].j.subfolders.map, 'a folder for labelling only: ' + J([x, r.cards[0].text]));
    await E(p, async () => { await PV.workfolder.forget(); await (await navigator.storage.getDirectory()).removeEntry('tr_work', { recursive: true }); }); await p.close();
    p = await open('sample.html', HELP); await T.connect(p); d = await say(p, 'Hello'); check(/propose_work_folder now/.test(d.work_folder || ''), 'the first state says that there is no work folder yet');
    r = await turn(p, m, [use('propose_work_folder', { purpose: 'assessment' })], [false]); check(r.cards.length === 1 && /work folder/i.test(r.cards[0].title) && /changes or removes nothing/.test(r.cards[0].text) && /do not propose it again/.test(r.res[0].text), 'a card proposes it: ' + J(r.cards[0]));
    r = await turn(p, m, [use('propose_work_folder', { purpose: 'assessment' }), use('read_page', { part: 'now' })]); check(!r.cards.length && /proposed already/.test(r.res[0].text) && !r.res[1].j.work_folder, 'after a no it is not proposed again');
    await p.click('#acNew'); await sleep(100); r = await turn(p, m, [use('propose_work_folder', { purpose: 'assessment' })], [true]); await sleep(200);
    check(await E(p, 'window.__act === true && PV.workfolder.state() === "on" && PV.workfolder.role() === "coord"') && r.res[0].j && r.res[0].j.subfolders && /classified map/.test(r.res[0].j.subfolders.map), 'the folder window opens inside the click, and the assistant learns what goes where: ' + r.res[0].text.slice(0, 260));
    await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 5); r = await turn(p, m, [use('press', { id: 'draw.run' })], [true]); if (await p.$('#sfew')) { await p.click('#sfew'); await sleep(300); } await W(p, 'PV._smp.exportReady()'); r = await turn(p, m, [use('press', { id: 'export.all' })], [true]); x = r.res[0].j && r.res[0].j.saved_as;
    check(x && /work folder/.test(x.in) && x.files.some((y) => /^sample\/sample\.csv$/.test(y)) && x.files.some((y) => /^project\/points\.csv$/.test(y)), 'after a save it knows where each file went: ' + J(x));
    x = await E(p, async () => { const d1 = await (await navigator.storage.getDirectory()).getDirectoryHandle('tr_work'); const l = []; for await (const [n] of d1.entries()) l.push(n); return l; }); check(['map', 'images', 'project', 'sample', 'labels', 'report'].every((y) => x.includes(y)), 'the folder has its subfolders: ' + x.sort().join(', ')); await p.close();
    p = await open('sample.html', () => { window.showDirectoryPicker = undefined; }); await T.connect(p); d = await say(p, 'Hello'); r = await turn(p, m, [use('propose_work_folder', { purpose: 'assessment' })]); check(!d.work_folder && !r.cards.length && /cannot give a page a folder/.test(r.res[0].text), 'a browser without the folder window: nothing is proposed'); await p.close();
  });

  await part('8. Copy', async () => {
    p = await open('sample.html'); await T.connect(p); check(await E(p, 'document.getElementById("acCopy").hidden'), 'nothing to copy yet: no button'); await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 3);
    m.plan.push({ blocks: [use('set_fields', { changes: [{ id: 'design.n', value: '165' }] }), use('press', { id: 'map.file' })] }, { blocks: [text('**Done**, 165 points.')] }); await T.ask(p, 'Take 165 points'); await step(p, 0); await turn(p, m, [use('press', { id: 'map.file' })], [false]);
    await E(p, () => { window.__clip = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__clip = t; } } }); }); await p.screenshot({ path: DIR + '/copy.png' }); await p.click('#acCopy'); await sleep(150); x = await E(p, 'window.__clip');
    check(/You: Take 165 points/.test(x) && /Assistant: \*\*Done\*\*, 165 points\./.test(x) && /\[Set Number of points n: 165\]/.test(x) && /\[Card: Classified map: choose the file that replaces the map that is open\. It takes .*Cancelled\.\]/.test(x) && !x.includes(T.KEY) && await E(p, 'document.getElementById("acCopy").textContent') === 'Copied', 'questions, answers, what was done and the cards with their outcome: ' + J(x).slice(0, 400));
    await E(p, () => { PV.aiChat._test.chat.log.push({ k: 'bot', t: 'sk-ant-abcdefgh12345678' }); }); check(!/sk-ant/.test(await E(p, 'PV.aiChat.plainText()')), 'never a key');
    /* the head of the panel at its smallest */
    await E(p, () => { localStorage.setItem('pv1:aiw', '320'); }); await p.reload(); await sleep(500); await W(p, 'PV.ai.connected()', 15000); const rows = (t) => E(p, (w) => { if (w) document.getElementById('acCopy').textContent = w; const k = [...document.querySelectorAll('#aiDrawer .aid-h > *')].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect()), d0 = document.getElementById('aiDrawer').getBoundingClientRect(); return { panel: Math.round(d0.width), one: Math.max(...k.map((q) => q.top)) < Math.min(...k.map((q) => q.bottom)), shown: k.length, inside: k.every((q) => q.right <= d0.right) }; }, t);
    x = [await rows(), await rows('Copied')]; await p.screenshot({ path: DIR + '/head320.png' }); check(x.every((y) => y.panel === 320 && y.one && y.inside && y.shown === 5), 'a panel of 320 px: title, Copy, New conversation and Close stand in one row, also with "Copied": ' + J(x));
    await E(p, () => { document.getElementById('acCopy').textContent = 'Copy'; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('no'); } } }); document.execCommand = () => false; }); await p.click('#acCopy'); await sleep(200);
    check(await E(p, 'document.getElementById("acCopy").textContent') === 'Copy' && /does not allow copying/.test(await E(p, 'document.getElementById("acHint").innerText')), 'when the browser does not allow it, a line says so'); await E(p, () => localStorage.removeItem('pv1:aiw')); await p.close();
  });

  await part('9. labelling', async () => {
    p = await open('index.html'); await T.connect(p); await p.click('#pathCoord'); await sleep(200); await file(p, '#rfile', 'sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 2); await file(p, '#pfile', 'points_demo_wgs84.geojson'); await W(p, 'PV.state.built'); await step(p, 4); await file(p, '#cfile', 'classes_demo.json'); await sleep(300); await p.click('#vopen').catch(() => {}); await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5); await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"');
    await p.type('#iid', 'interp-01'); await p.keyboard.press('Tab'); await sleep(200); r = await turn(p, m, [use('press', { id: 'session.start' })], [false]); check(/"Save project file" or "Share"/.test(r.cards[0].text), 'before Start, a coordinator is told about the project file: ' + J(r.cards[0]));
    await E(p, () => { PV.download = () => {}; }); await p.click('#psave'); await sleep(300); r = await turn(p, m, [use('press', { id: 'session.start' })], [false]); check(!/Save project file/.test(r.cards[0].text), 'and not when it was saved');
    d = await did(p); check(!d.some((y) => /interp-01/.test(y)), 'the id that was typed is not in the trace: ' + J(d).slice(0, 200));
    x = await E(p, 'document.getElementById("aiPriv").textContent'); check(/notes leave out what you type in a text field and the name of a file you choose/.test(x) && /can hold the name of a file or a class/.test(x) && !/never notes a text that you type or the name of a file/.test(x), 'the privacy text says what the notes hold, also that a message of the page can name a file or a class');
    await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length'); await sleep(400); const names = await E(p, 'PV.state.classes.map((c) => c.name)');
    await p.click('#lcls button'); await sleep(150); await p.keyboard.press('h'); await sleep(150); const z = await p.$('.zb:not([disabled])'); if (z) await z.click(); await sleep(200); const v = await p.$('#s-label [data-col="0"]'); const keys = async (sel) => { await p.focus(sel); await p.keyboard.press('ArrowDown'); await sleep(250); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await sleep(400); };      // a closed list opens with the first arrow
    if (v) { await keys('#s-label [data-col="0"]'); const vx = await p.$('#rows .vx:not(:disabled)'); if (vx) { await vx.click(); await sleep(400); } await keys('#s-label [data-col="+"]'); }
    await p.click('#aiBtn'); await sleep(200); const n = m.bodies.length; d = await say(p, 'What do I do here?'); x = J(d);
    check(d.place === 'label/points' && (d.user_did || []).some((y) => /changed the zoom/.test(y)) && (!v || ['changed the view of a column to \\w', 'closed a column', 'added a column to \\w'].every((w) => (d.user_did || []).some((y) => new RegExp(w).test(y)))), 'how the images are shown is told in fixed words: ' + J(d.user_did));
    check(!names.some((c) => (d.user_did || []).join(' ').includes(c)) && !/pressed|label button|confidence|high|sentinel2|points_demo/i.test((d.user_did || []).join(' ')), 'a label, its confidence, a file or a point is not');
    await p.keyboard.press('Escape'); await sleep(100); if (await E(p, '!!document.querySelector("#aiDrawer[hidden]")')) await p.click('#aiBtn'); await E(p, 'PV.go("done")'); await sleep(300);
    r = await turn(p, m, [use('press', { id: 'done.finish' }), use('explain', { topic: 'label/export' })]); check(/for the user alone/.test(r.res[0].text) && !/next turn when/.test(r.res[0].text) && await E(p, '!PV.aiChat._test.chats.blind.wait'), 'Finish is marked; the labelling conversation does not go on by itself');
    check(/Compare and report/.test(r.res[1].text) && /blind check/.test(r.res[1].text), 'the help text of the export screen names the way to the comparison'); const sys = last().system[0].text; check(/do not refuse/.test(sys) && /leave the decision to the user/.test(sys) && !/while points are open\./.test(sys), 'and the fixed text leaves the decision to the user');
    const tl = last().tools.map((y) => y.name); check(!tl.some((y) => /wait_for_user|show_on_map|propose_work_folder/.test(y)) && m.bodies.slice(n).every((b) => /This work must be blind/.test(b.system[0].text)), 'the three new tools are not offered there: ' + tl.join(', ')); await p.close();
  });

  check(!m.bodies.some((b) => T.pairs(b.messages).length), 'all ' + m.bodies.length + ' bodies: every call has exactly one result');
  check(!m.raw.some((y) => y.includes(T.KEY)), 'the key is in no body');
  check(!m.errs.length && !m.other.filter((u) => !/arcgisonline|openstreetmap|earth-search|planetarycomputer/.test(u)).length, 'no JavaScript error' + (m.errs.length ? ': ' + m.errs.slice(0, 3).join(' | ') : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
