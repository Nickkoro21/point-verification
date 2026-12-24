// Point Verification: what the assistant does on a page: fields, buttons, cards, Undo, class lists (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_actions.js      (needs puppeteer-core and Edge or Chrome)
//   1  sample.html: several fields in one call without a card, one Undo that sets them back (also a number the page fills by
//      itself); values that do not fit; what the page says is in the result
//   2  the card: the sample is drawn only by a real click of the user, never by a script; Cancel changes nothing
//   3  fields that would clear a drawn sample: one card for all of them; no Undo afterwards
//   4  the class list: card, names and descriptions, the sampling record holds the descriptions
//   5  Stop, and a page that changes, while a card is open
//   6  index.html: web address in full on the card, class list and keys, the AI part and the start of labelling
//   7  compare.html: the confirmation of the mapping is only shown to the user; the whole way to the report
//   8  a plan from an empty page to the export by calls: the same files as the same plan made by hand with the same seed
// WHAT THIS DOES NOT PROVE: whether a model uses the tools well. The answers here are written by the test.
const fs = require('fs');
const T = require('./assistant_mock.js');
const { E, W, sleep, use, text, turn } = T, DEMO = T.DEMO;
const C = T.counter(), check = C.check, DIR = T.dir('assistant_actions');

(async () => {
  const browser = await T.launch({ width: 1366, height: 768 }), m = T.mock();
  const open = async (f) => { const p = await m.attach(await browser.newPage()); await p.evaluateOnNewDocument(() => { try { localStorage.setItem('pv1:basemap', 'none'); } catch (e) { /* none */ } }); await p.goto(T.url(f)); return p; };
  const file = async (p, sel, ...f) => (await p.$(sel)).uploadFile(...f.map((x) => DEMO + '/' + x));
  const step = async (p, i) => { await p.click('#stepList [data-step="' + i + '"]'); await sleep(200); };
  const set = (o) => use('set_fields', { changes: Object.entries(o).map(([id, value]) => ({ id, value })) });
  const D = (p) => E(p, 'JSON.stringify(PV.smpState.design)');
  /* the Undo of the last turn; earlier ones may stand in a folded line */
  const lastUndo = (p) => E(p, () => { const l = Array.from(document.querySelectorAll('#acLog [data-acundo]')).filter((b) => b.getClientRects().length), b = l[l.length - 1], q = Array.from(document.querySelectorAll('#acLog .acq, #acLog .acu')).pop(); document.querySelectorAll('[data-t]').forEach((x) => x.removeAttribute('data-t')); if (b && (!q || (q.compareDocumentPosition(b) & 4))) { b.dataset.t = '1'; return true; } return false; });
  const undo = async (p) => { if (!(await lastUndo(p))) throw new Error('no Undo'); await p.click('[data-t="1"]'); };
  const shot = (p, n) => p.screenshot({ path: DIR + '/' + n + '.png' });

  /* ---------- 1. fields ---------- */
  console.log('1. fields and Undo');
  let p = await open('sample.html'); await T.connect(p);
  let r = await turn(p, m, [use('press', { id: 'map.ready' }), set({ 'map.ready.source': 'ESA WorldCover 2020' }), use('press', { id: 'map.ready.draw' }), use('press', { id: 'map.ready.close' })]);
  check(r.res[0].j.page.controls.some((c) => c.id === 'map.ready.get') && r.res[1].j.results[0].to === 'ESA WorldCover 2020, 10 m' && !r.cards.length, 'a button is pressed without a card and the page comes back; a list takes the start of a choice');
  check(/for the user alone/.test(r.res[2].text) && !(await E(p, '!!document.querySelector(".leaflet-draw-guide")')) && r.res[3].j.page.controls_gone.includes('map.ready.get'), 'a control that is for the user alone is not pressed, it is marked');
  await file(p, '#mfile', 'worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.smpState.areaState === "done"');
  r = await turn(p, m, [use('go_to', { place: 'sample/4' })]);
  const d0 = await D(p), n0 = await p.$eval('#ntot', (e) => e.value);
  r = await turn(p, m, [set({ 'design.alloc': 'equal', 'design.se.choice': '0.02', 'design.n': '300', 'design.minper': '40', 'design.expected.10': '0,9', nope: '1', 'design.type': 'zigzag', 'map.file': 'x' })]);
  const by = (id) => r.res[0].j.results.find((x) => x.id === id);
  check(!r.cards.length && by('design.alloc').to === 'Equal' && +by('design.n').from > 0 && by('design.n').to === '300' && /^0\.02/.test(by('design.se.choice').to), 'one call sets the fields of a step in order, without a card: ' + r.res[0].j.results.filter((x) => x.result === 'set').map((x) => x.id + ' ' + x.from + ' to ' + x.to).join('; '));
  check(/no control with this id/.test(by('nope').result) && /takes one of: /.test(by('design.type').result) && /not on the screen/.test(by('design.minper').result) && /in sample\/1/.test(by('map.file').result), 'what does not fit is said for each field, and the rest is done');
  check(r.res[0].j.checks_changed.length > 0, 'the lines of the checks that changed come back: ' + r.res[0].j.checks_changed.map((x) => x.state + ' ' + x.title).join('; '));
  const L1 = await E(p, 'document.querySelector("#acLog").lastElementChild.previousElementSibling.innerText'); await shot(p, '1_fields');
  check(/^Set \d fields Undo$/.test(L1.replace(/\s+/g, ' ').trim()), 'the conversation has one quiet line: "' + L1.replace(/\s+/g, ' ').trim() + '"');
  await undo(p); await sleep(1500);
  check(await D(p) === d0 && await p.$eval('#ntot', (e) => e.value) === n0 && !(await p.$('#nauto')) && !(await lastUndo(p)), 'Undo sets all of them back, and the number of points comes from the formula again (' + n0 + ')');
  r = await turn(p, m, [set({ 'design.n': '-3' }), set({ 'design.n': '1e9' }), set({ 'design.n': '400' }), set({ 'design.n': '400' })]);
  check(/a number/.test(r.res[0].j.results[0].result) && /a number/.test(r.res[1].j.results[0].result) && r.res[3].j.results[0].result === 'It has this value already', 'numbers that make no sense are refused, a value that is there already is left alone');
  await p.$eval('#ntot', (e) => { e.value = '555'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(100);
  await undo(p); await sleep(600);
  check(await p.$eval('#ntot', (e) => e.value) === '555' && /page has changed/.test(await T.log(p)), 'a field the user changed since then is not touched by Undo');
  r = await turn(p, m, [use('set_fields', { changes: Array.from({ length: 13 }, () => ({ id: 'design.n', value: '1' })) }), use('set_fields', { changes: 'x' }), use('set_fields', { changes: [{ id: 'design.n', value: 5 }] })]);
  check(r.res.every((x) => x.err) && await p.$eval('#ntot', (e) => e.value) === '555', 'more than 12 fields, or input of another shape, is refused: ' + r.res.map((x) => x.text).join(' | '));

  /* ---------- 2. the card ---------- */
  console.log('2. the card');
  r = await turn(p, m, [set({ 'design.n': '300' }), use('go_to', { place: 'sample/6' }), use('press', { id: 'draw.run' })], [false]);
  check(r.cards.length === 1 && /^Draw 300 points in 8 classes with seed \d+\?$/.test(r.cards[0].title) && /chose not to/.test(r.res[2].text) && await E(p, 'PV.smpState.draw.state') !== 'done', 'Cancel: nothing is drawn, and the assistant is told. The card: "' + r.cards[0].title + '"');
  m.plan.push({ blocks: [use('press', { id: 'draw.run' })] }, { blocks: [text('Drawn.')] }); await T.ask(p, 'Draw', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await shot(p, '2_card');
  await E(p, () => { const b = document.querySelector('#acLog [data-acok]'); b.click(); b.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await sleep(400);
  check(await E(p, 'PV.smpState.draw.state') !== 'done' && !!(await p.$('#acLog [data-acok]')), 'a click made by a script does nothing');
  await T.yes(p); await T.idle(p); await sleep(100);
  const drawn = JSON.parse(m.bodies[m.bodies.length - 1].messages.slice(-1)[0].content[0].content);
  check(await E(p, 'PV.smpState.draw.state') === 'done' && /done|drawn/.test(JSON.stringify(drawn.page.data.draw)), 'the click of the user draws, and the result waits for the end: ' + JSON.stringify(drawn.page.data.draw).slice(0, 120));
  check(/^Draw 300 points in 8 classes with seed \d+\? Done\.$/m.test(await T.log(p)) && !(await p.$('#acLog .aicard')), 'an answered card is one quiet line');

  /* ---------- 3. what clears a sample ---------- */
  console.log('3. fields that clear the sample');
  r = await turn(p, m, [use('go_to', { place: 'sample/5' }), set({ 'limit.edge': '20', 'limit.spare.percent': '15' })], [false]);
  check(r.cards.length === 1 && r.cards[0].title === 'Change 2 fields?' && r.cards[0].text === 'The sample that is drawn is cleared.' && r.cards[0].lines.length === 2 && await E(p, 'PV.smpState.draw.state') === 'done', 'one card for both: ' + JSON.stringify(r.cards[0]));
  await shot(p, '3_after');
  r = await turn(p, m, [set({ 'limit.edge': '20', 'limit.spare.percent': '15' })], [true]);
  check(await E(p, 'PV.smpState.draw.state') !== 'done' && r.res[0].j.results.every((x) => x.result === 'set, the user approved it') && !(await lastUndo(p)), 'after the click both are set and the sample is cleared; no Undo is offered for that');

  /* ---------- 4. the class list ---------- */
  console.log('4. the class list');
  const LIST = [{ code: '10', name: 'Trees', description: 'Tree cover above 10 percent.' }, { code: '20', name: 'Shrubs', description: '' }, { code: '777', name: 'Nowhere', description: '' }];
  r = await turn(p, m, [use('set_class_list', { classes: LIST }), use('go_to', { place: 'sample/3' }), use('set_class_list', { classes: LIST }), use('set_class_list', { classes: [LIST[2]] })], [true]);
  const names = await E(p, 'PV.smpState.classes.map((c) => c.name + (c.guide ? ": " + c.guide : ""))');
  check(r.res[0].err && r.cards.length === 1 && r.cards[0].lines.join('|') === '10 Trees (now Tree cover): Tree cover above 10 percent.|20 Shrubs (now Shrubland)' && r.res[2].j.accepted === 2 && r.res[2].j.codes_not_on_the_map.join() === '777' && r.res[3].err, 'only on its step; the card shows the list; a code that is not on the map is named');
  check(names.join('|').startsWith('Trees: Tree cover above 10 percent.|Shrubs|Grassland'), 'the names are on the page, the classes that were not in the list keep theirs: ' + names.join(', '));
  r = await turn(p, m, [use('go_to', { place: 'sample/6' }), use('press', { id: 'draw.run' })], [true]); await W(p, 'PV._smp.exportReady()');
  await E(p, () => { window.__dl = {}; PV.download = (n, t) => { window.__dl[n] = t; }; });
  r = await turn(p, m, [use('press', { id: 'export.all' })], [true]); await sleep(1500);
  const dl = await E(p, 'window.__dl'), rec = JSON.parse(dl[Object.keys(dl).find((n) => /_sampling\.json$/.test(n))]);
  check(Object.keys(dl).length === 4 && rec.strata[0].name === 'Trees' && rec.strata[0].description === 'Tree cover above 10 percent.' && !('description' in rec.strata[1]), 'a card, then the four files; the sampling record holds the description of the class that has one');
  await p.reload(); await sleep(600);

  /* ---------- 5. Stop and changes while a card is open ---------- */
  console.log('5. Stop, and a page that changes while a card is open');
  p.close(); p = await open('sample.html'); await T.connect(p); await file(p, '#mfile', 'worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 5);
  m.plan.push({ blocks: [use('press', { id: 'draw.run' })] }, { blocks: [text('NEVER SHOWN')] }); let n = m.bodies.length; await T.ask(p, 'Draw', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await p.click('#acSend'); await T.idle(p); await sleep(200);
  check(!(await p.$('#acLog [data-acok]')) && m.bodies.length === n + 1 && await E(p, 'PV.smpState.draw.state') !== 'done', 'Stop closes the card, nothing is drawn, nothing more is sent'); m.plan.length = 0;
  m.plan.push({ blocks: [use('press', { id: 'draw.run' })] }, { blocks: [text('Then not.')] }); await T.ask(p, 'Draw', false); await W(p, 'document.querySelector("#acLog [data-acok]")'); await step(p, 1); await T.yes(p).catch(() => {}); await T.idle(p); await sleep(200);
  check(await E(p, 'PV.smpState.draw.state') !== 'done', 'the user has gone to another step: the click on the old card draws nothing'); m.plan.length = 0; await p.close();

  /* ---------- 6. Label points ---------- */
  console.log('6. index.html');
  p = await open('index.html'); await T.connect(p); await p.click('#pathCoord'); await sleep(200);
  r = await turn(p, m, [set({ 'raster.url': 'javascript:alert(1)' }), use('press', { id: 'raster.url.open' }), set({ 'raster.url': 'https://example.org/a.tif?q=1' }), use('press', { id: 'raster.url.open' })], [false]);
  check(r.cards.length === 1 && r.cards[0].text === 'https://example.org/a.tif?q=1' && /web address/.test(r.res[1].text) && !m.other.length, 'a web address is only opened after a card that shows it in full; another scheme is refused');
  await file(p, '#rfile', 'sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 2); await file(p, '#pfile', 'points_demo_wgs84.geojson'); await W(p, 'PV.state.built');
  r = await turn(p, m, [use('go_to', { place: 'label/5' }), use('set_class_list', { classes: [{ code: 'f', name: 'Forest', description: 'Trees.' }, { code: 'l', name: 'Lake', description: '' }, { code: 'f', name: 'Field', description: '' }] })], [true]);
  const cl = await E(p, 'PV.state.classes.map((c) => [c.name, c.key, c.guide || ""].join("/"))');
  check(cl.length === 3 && cl.includes('Forest/f/Trees.') && new Set(cl.map((x) => x.split('/')[1])).size === 3 && !cl.some((x) => /\/[lmhz]\//.test(x)), 'the class list of the labelling page; keys that are taken or reserved are replaced: ' + cl.join(', '));
  const back = await E(p, (t) => PV._test.parseClasses(t, 'x_sampling.json').map((c) => c.name + '/' + (c.guide || '')), JSON.stringify(rec));
  check(back.length === 8 && back.includes('Trees/Tree cover above 10 percent.') && back.includes('Shrubs/'), 'the sampling record of part 4 is read as a class list, with the description');
  await step(p, 3); await W(p, 'PV.state.check.state === "done"');
  r = await turn(p, m, [use('go_to', { place: 'label/6' }), set({ 'session.interp': 'interp-07' }), use('press', { id: 'ai.label' })]);
  check(await E(p, 'PV.state.interp') === 'interp-07' && await E(p, '!!document.querySelector("#aiMain")?.getClientRects().length') && await E(p, '!PV.aiRun || !(PV.aiRun.running && PV.aiRun.running())') && /Start button/.test(r.res[2].text), 'the part "Label with AI" is opened, not started');
  await shot(p, '6_ai'); await p.click('#aiBtn'); await p.click('#aiBtn'); await sleep(200); if (!(await E(p, '!!document.getElementById("acIn").getClientRects().length'))) { await E(p, () => { sessionStorage.removeItem('pv1:aipanel'); }); await p.click('#acChange').catch(() => {}); }
  await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"'); n = m.bodies.length;
  if (await E(p, '!!document.getElementById("acIn").getClientRects().length')) {
    r = await turn(p, m, [use('press', { id: 'session.start' })], [true]);
    check(r.cards.length === 1 && r.cards[0].title === 'Start labelling?' && await E(p, 'PV.assist.place()') === 'label/points' && m.bodies.length === n + 1, 'Start labelling after the click; the project conversation ends its turn there');
  } else check(false, 'the way back to the question box is there');
  await p.close();

  /* ---------- 7. Compare ---------- */
  console.log('7. compare.html');
  p = await open('compare.html'); await T.connect(p); await file(p, '#mfile', 'worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.cmpState.map'); await step(p, 1); await file(p, '#lfile', 'synthetic_labels_interp-A.csv', 'synthetic_record_interp-A.json', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-B.json'); await W(p, 'PV.cmpState.labels.length === 2 && PV.cmpState.records.length === 2'); await sleep(200);
  await step(p, 2); await W(p, 'PV.cmpState.sample.state === "done"');
  r = await turn(p, m, [use('go_to', { place: 'compare/4' }), use('press', { id: 'mapping.confirm' })]);
  check(!r.cards.length && !(await E(p, 'PV.cmpState.mappingConfirmed')) && await E(p, '!!document.querySelector("#confirmMap.acring")') && /user alone/.test(r.res[1].text), 'the mapping is confirmed by the user alone: the button only gets a ring'); await shot(p, '7_ring');
  m.plan.push({ blocks: [text('Seen, it is confirmed.')] }); await p.click('#confirmMap'); await W(p, '/Seen, it is confirmed/.test(document.getElementById("acLog").innerText)', 15000); await T.idle(p);      // it waited for this and goes on by itself (tests/e2e_assistant_trace.js)
  check(await E(p, 'PV.cmpState.mappingConfirmed') && !(await p.$('.acring')), 'the user presses it, and the ring is gone');
  r = await turn(p, m, [use('go_to', { place: 'compare/5' }), set({ 'design.kind': await E(p, 'document.querySelector("#dsrs") ? document.querySelector("#dsrs").value : "srs"') }), use('go_to', { place: 'compare/6' }), use('press', { id: 'report.html' })], [false]);
  check(r.res[2].j && r.res[2].j.place === 'compare/6', 'design set and the report step opened: ' + JSON.stringify(r.res[1].j ? r.res[1].j.results : r.res[1].text).slice(0, 160)); await W(p, 'PV.cmpState.html', 30000);
  r = await turn(p, m, [use('press', { id: 'report.html' })], [false]); check(r.cards.length === 1 && /^Save: (Draft r|R)eport \(HTML\)\?$/.test(r.cards[0].title) && /chose not/.test(r.res[0].text), 'a report is saved only after a card: "' + (r.cards[0] || {}).title + '"');
  r = await turn(p, m, [use('go_to', { place: 'compare/2' }), use('press', { id: 'labels.remove.1' }), use('press', { id: 'disagreements.open' })], [false]);
  check(r.cards.length === 1 && /^Remove the labels of interp-B\?$/.test(r.cards[0].title) && await E(p, 'PV.cmpState.labels.length') === 2 && await E(p, 'PV.assist.place()') === 'compare/disagreements', 'the card names whose labels would go: "' + (r.cards[0] || {}).title + '"; Resolve disagreements is reached by its button');

  await p.close();

  /* ---------- 8. the same plan, by hand and by calls ---------- */
  console.log('8. a whole plan by hand and by calls');
  const MAP = DEMO + '/worldcover_2021_v200_lesvos_demo.tif', catchFiles = (q) => E(q, () => { window.__dl = {}; PV.download = (n, t) => { window.__dl[n] = t; }; }), got = (q) => W(q, 'Object.keys(window.__dl).length === 4', 30000).then(() => E(q, 'window.__dl'));
  const setVal = (q, sel, v) => q.$eval(sel, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v));
  const q = await open('sample.html'); await catchFiles(q); await (await q.$('#mfile')).uploadFile(MAP); await W(q, 'PV.smpState.areaState === "done"');
  await step(q, 3); await setVal(q, '#alloc', 'equal'); await sleep(200); await setVal(q, '#ntot', 240); await sleep(200); await step(q, 4); await setVal(q, '#cedge', 20); await sleep(200); await step(q, 5); await setVal(q, '#seed', 24681); await sleep(200); await q.click('#draw'); await W(q, 'PV._smp.exportReady()'); await q.click('#dall'); const hand = await got(q); await q.close();
  p = await m.attach(await browser.newPage()); await p.evaluateOnNewDocument(() => { try { localStorage.setItem('pv1:basemap', 'none'); } catch (e) { /* none */ } window.showOpenFilePicker = undefined; }); await p.goto(T.url('sample.html')); await catchFiles(p); await T.connect(p);
  const pick = p.waitForFileChooser({ timeout: 30000 }).then((c) => c.accept([MAP]));
  r = await turn(p, m, [use('press', { id: 'map.file' }), use('go_to', { place: 'sample/4' }), set({ 'design.alloc': 'equal', 'design.n': '240' }), use('go_to', { place: 'sample/5' }), set({ 'limit.edge': '20' }), use('go_to', { place: 'sample/6' }), set({ 'draw.seed': '24681' }), use('press', { id: 'draw.run' }), use('press', { id: 'export.all' })], [true, true, true]); await pick;
  const calls = await got(p), flat = (t) => t.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TIME'), differ = Object.keys(hand).filter((n) => flat(hand[n]) !== flat(calls[n] || ''));
  check(r.cards.length === 3 && Object.keys(hand).sort().join() === Object.keys(calls).sort().join() && !differ.length && Object.values(hand)[0].split('\n').length > 200, 'three cards (file, draw, download), and the four files are the same as those made by hand with the same seed, but for the time' + (differ.length ? '. DIFFERENT: ' + differ.join(', ') : ''));

  const bad = m.bodies.flatMap((b) => T.pairs(b.messages)); check(!bad.length, 'in every body each call has exactly one result' + (bad.length ? ': ' + bad[0] : ''));
  check(!m.errs.length && !m.other.length, 'no JavaScript error, no other address' + (m.errs.concat(m.other).length ? ': ' + m.errs.concat(m.other).slice(0, 3).join(' | ') : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
