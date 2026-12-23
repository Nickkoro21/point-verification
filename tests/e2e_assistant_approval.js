// Point Verification: what a yes on a card covers (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_approval.js      (needs puppeteer-core and Edge or Chrome)
//   1  the page changed while a card was open: the click does nothing when the words of the card no longer hold (button, field,
//      class list, file of the work folder)
//   2  work that would be cleared or replaced asks first and says what goes; where nothing is lost there is no card
//   3  rows of the class list keep their name: a list that is sorted again, or a row that is gone, does not shift the others
//   4  one card for several fields keeps the second line of each, and covers only what it shows; the rest has its line and Undo
//   5  a card that just appeared does not take the second half of a double click
//   6  an empty file among several does not hold back the others
const fs = require('fs');
const T = require('./assistant_mock.js');
const { E, W, sleep, use, text, turn } = T, DEMO = T.DEMO;
const C = T.counter(), check = C.check, DIR = T.dir('assistant_approval');

/* a work folder in the private storage of the browser: the page takes its handles as those of a chosen folder */
const HELP = () => {
  try { localStorage.setItem('pv1:basemap', 'none'); } catch (e) { /* none */ }
  const at = async (p, make) => { let d = await navigator.storage.getDirectory(); for (const x of p.split('/').filter(Boolean)) d = await d.getDirectoryHandle(x, { create: !!make }); return d; };
  window.showDirectoryPicker = async () => at(window.__pickName, true);
  window.__put = async (p, data) => { const i = p.lastIndexOf('/'), h = await (await at(p.slice(0, i), true)).getFileHandle(p.slice(i + 1), { create: true }), w = await h.createWritable(); await w.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))); await w.close(); };
};

(async () => {
  const browser = await T.launch({ width: 1366, height: 768 }), m = T.mock();
  const open = async (f) => { const p = await m.attach(await browser.newPage()); await p.evaluateOnNewDocument(HELP); await p.goto(T.url(f)); await sleep(200); return p; };
  const file = async (p, sel, ...f) => (await p.$(sel)).uploadFile(...f.map((x) => (/^[A-Z]:/i.test(x) ? x : DEMO + '/' + x)));
  const step = async (p, i) => { await E(p, (n) => document.querySelector('#stepList [data-step="' + n + '"]').click(), i); await sleep(250); };
  const set = (...l) => use('set_fields', { changes: l.map(([id, value]) => ({ id, value })) });
  const val = async (p, sel, v) => { await E(p, ([s, x]) => { const e = document.querySelector(s); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [sel, String(v)]); await sleep(200); };
  const S = (p, e) => E(p, e);
  const card = (p) => W(p, 'document.querySelector("#acLog [data-acok]")', 15000).then(() => E(p, 'document.querySelector("#acLog .aicard.acc").innerText.replace(/\\s+/g, " ").trim()'));
  const yes = async (p) => { await sleep(700); await p.click('#acLog [data-acok]'); await T.idle(p); await sleep(150); };
  const last = () => m.bodies[m.bodies.length - 1].messages.slice(-1)[0].content.map((x) => x.content).join(' ');
  /* one call whose card stays open while do() changes the page, then the click on the card. Gives the card and the result */
  const meanwhile = async (p, uses, fn) => { m.plan.push({ blocks: uses }, { blocks: [text('Done.')] }); await T.ask(p, 'Please go on.', false); const c = await card(p); await fn(); await yes(p); const r = { card: c, res: last() }; m.plan.length = 0; return r; };
  const folder = async (p, name, files) => { await E(p, (n) => { window.__pickName = n; return PV.workfolder.choose('coord'); }, name); await W(p, 'PV.workfolder.state() === "on"'); for (const [k, f] of Object.entries(files)) await E(p, ([a, d]) => window.__put(a, d), [name + '/' + k, fs.readFileSync(f).toString('base64')]); await sleep(1800); };
  const CHANGED = /page changed while the card was open/, titles = (r) => r.cards.map((c) => c.title + (c.text ? ' ' + c.text : '')).join(' | ');
  const part = async (name, fn) => { console.log(name); try { await fn(); } catch (e) { check(false, 'this part ended early: ' + String((e && e.message) || e).split('\n')[0]); m.plan.length = 0; } };
  const MAP = 'worldcover_2021_v200_lesvos_demo.tif';
  let p, r, x;

  await part('1. sample.html: a card and a page that changed', async () => {
    p = await open('sample.html'); await folder(p, 'ap_s', { 'map/area.geojson': DEMO + '/aoi_demo.geojson', 'map/other_map.tif': DEMO + '/' + MAP }); await T.connect(p);
    await file(p, '#mfile', MAP); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 5); await val(p, '#seed', 111);
    x = await meanwhile(p, [use('press', { id: 'draw.run' })], () => val(p, '#seed', 777));
    check(/seed 111/.test(x.card) && await S(p, 'PV.smpState.draw.state') !== 'done' && CHANGED.test(x.res), 'the seed changed under the card: nothing is drawn. The card: "' + x.card + '"; the result: ' + x.res.slice(0, 80));
    await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done"');
    x = await meanwhile(p, [use('press', { id: 'draw.run' })], async () => { await val(p, '#seed', 778); await val(p, '#seed', 777); });
    check(/replaces the sample/.test(x.card) && await S(p, 'PV.smpState.draw.state') !== 'done' && CHANGED.test(x.res), 'the same when only the second line of the card no longer holds');
    x = await meanwhile(p, [use('press', { id: 'draw.run' })], () => sleep(50));
    check(await S(p, 'PV.smpState.draw.state') === 'done' && await S(p, 'PV.smpState.draw.seed') === 777, 'a page that did not change: the click draws what the card says');
    await step(p, 2); x = await meanwhile(p, [use('set_class_list', { classes: [{ code: '10', name: 'Trees', description: '' }] })], async () => { await val(p, '[data-name="1"]', 'By hand'); });
    check(/sample that is drawn is cleared/.test(x.card) && await S(p, 'PV.smpState.classes.find((c) => c.code === "10").name') !== 'Trees' && CHANGED.test(x.res), 'a class list: the sample was cleared by hand while the card was open, so the list is not used');
    x = await meanwhile(p, [set(['class.name.0', 'A']), set(['class.include.0', 'off'])].slice(0, 0).concat(use('set_class_list', { classes: [{ code: '10', name: 'Trees', description: '' }] })), () => sleep(50));
    check(await S(p, 'PV.smpState.classes.find((c) => c.code === "10").name') === 'Trees', 'and without a change it is');
  });

  await part('2. sample.html: work that would be lost', async () => {
    await step(p, 2); await val(p, '[data-name="0"]', 'My own forest');
    r = await turn(p, m, [use('press', { id: 'class.preset' })], [false]);
    check(r.cards.length === 1 && /names/i.test(r.cards[0].text) && await S(p, 'PV.smpState.classes[0].name') === 'My own forest', 'the names of ESA WorldCover over typed names ask first: "' + titles(r) + '"');
    await step(p, 1); const ll = await S(p, '(() => { const S = PV._smp.S, B = S.map.R.bbox, w = B[2] - B[0], h = B[3] - B[1]; return [[.2,.2],[.6,.2],[.6,.6],[.2,.6]].map(([a, c]) => { const q = [B[0] + a * w, B[1] + c * h]; return S.mapCrs.units === "degree" ? q : proj4(S.mapCrs.def, "WGS84", q); }); })()');
    r = await turn(p, m, [use('press', { id: 'area.draw' })]); check(!r.cards.length && await S(p, 'PV.smpState.drawn.open'), 'with nothing drawn yet the panel opens without a card'); await turn(p, m, [use('press', { id: 'area.draw' })]);
    await E(p, async (q) => { const D = PV._smp.S.drawn; D.polys = [{ name: 'mine', note: '', ring: q }]; D.dirty = false; await PV._smp.applyDrawn(); }, ll); await W(p, 'PV.smpState.areaState === "done"');
    await file(p, '#afile', 'aoi_demo.geojson'); await sleep(600); await W(p, 'PV.smpState.areaState === "done" && !PV.smpState.aoiBusy'); await step(p, 5); await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done"'); await step(p, 1);
    r = await turn(p, m, [use('press', { id: 'area.draw' })], [false]);
    check(r.cards.length === 1 && /aoi_demo\.geojson/.test(r.cards[0].text) && /sample that is drawn is cleared/.test(r.cards[0].text) && await S(p, 'PV.smpState.draw.state') === 'done' && await S(p, 'PV.smpState.aoi.name') === 'aoi_demo.geojson', 'polygons drawn earlier in the place of the open file ask first: "' + titles(r) + '"');
    await E(p, 'PV._smp.S.drawn.polys = []'); await p.click('#arem'); await sleep(300); await W(p, 'PV.smpState.areaState === "done"');
    r = await turn(p, m, [use('find_files', { field: 'area.file' }), use('open_file', { field: 'area.file', name: 'area.geojson' })], [true]); await W(p, 'PV.smpState.areaState === "done" && !PV.smpState.aoiBusy');
    check(r.cards.length === 1 && await S(p, 'PV.smpState.aoi.name') === 'area.geojson', 'an area where nothing is open and nothing drawn: no card (the one card is for the names of the files)');
    await p.click('#arem'); await sleep(300); await W(p, 'PV.smpState.areaState === "done"'); await step(p, 5); await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done"'); await step(p, 1);
    r = await turn(p, m, [use('open_file', { field: 'area.file', name: 'area.geojson' })], [false]);
    check(r.cards.length === 1 && /sample that is drawn is cleared/.test(r.cards[0].text) && await S(p, 'PV.smpState.draw.state') === 'done', 'an area file with a sample drawn asks first: "' + titles(r) + '"');
    await step(p, 0); x = await meanwhile(p, [use('find_files', { field: 'map.file' }), use('open_file', { field: 'map.file', name: 'other_map.tif' })], async () => { await sleep(100); });
    check(/other_map/.test(x.card) === true, 'a map in the place of the open one asks: "' + x.card + '"'); await W(p, 'PV.smpState.areaState === "done"');
    x = await meanwhile(p, [use('open_file', { field: 'map.file', name: 'other_map.tif' })], async () => { await file(p, '#mfile', MAP); await sleep(400); await W(p, 'PV.smpState.areaState === "done"'); });
    check(await S(p, 'PV.smpState.map.name') === MAP && CHANGED.test(x.res), 'another map was opened by hand under the card: the file is not opened. The result: ' + x.res.slice(0, 80));
  });

  await part('3. sample.html: what a yes covers', async () => {
    await step(p, 3); await val(p, '#alloc', 'equal'); await step(p, 5); await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done"'); await step(p, 3);
    r = await turn(p, m, [set(['design.alloc', 'Compromise'], ['design.minper', '77'])], [true]); const L = (await T.log(p)).split('\n').slice(-6).join(' ');
    check(r.cards.length === 1 && /Compromise/.test(r.cards[0].title) && await S(p, '+document.querySelector("#mper").value') === 77 && /Set At least this many points per class: 77/.test(L) && /Undo/.test(L), 'a field that shows up only after the change was not on the card: it has its own line and Undo. The end of the conversation: "' + L.replace(/\s+/g, ' ') + '"');
    const ub = await p.$$('#acLog [data-acundo]'); if (ub.length) { await ub[ub.length - 1].click(); await sleep(900); }
    check(await S(p, '+document.querySelector("#mper").value') !== 77 && await S(p, 'PV.smpState.design.alloc') === 'compromise', 'that Undo takes back only this field, not what the card allowed');
    await p.close();
  });

  await part('4. index.html: the class list', async () => {
    p = await open('index.html'); await T.connect(p); await p.click('#pathCoord'); await sleep(200); await file(p, '#rfile', 'sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 2); await file(p, '#pfile', 'points_demo_wgs84.geojson'); await W(p, 'PV.state.built'); await step(p, 4);
    const four = async (n) => { await E(p, (k) => PV._ai.setClasses(['Alpha', 'Beta', 'Gamma', 'Delta'].slice(0, k).map((name, i) => ({ name, key: String(i + 1) }))), n || 4); await sleep(150); }, cls = () => S(p, 'PV.state.classes.map((c) => c.key + ":" + c.name).join(" ")');
    const row = async (name, what) => 'class.' + what + '.' + (await E(p, (n) => { const l = PV.assist.find('label/5').filter((f) => f.entry.id === 'class.name'); return (l.find((f) => f.els[0].value === n) || {}).key; }, name));
    await four(); r = await turn(p, m, [use('press', { id: await row('Alpha', 'remove') }), use('press', { id: await row('Beta', 'remove') })], [true, true]);
    check(r.cards.length === 2 && /Alpha/.test(r.cards[0].title) && /Beta/.test(r.cards[1].title) && await cls() === '3:Gamma 4:Delta', 'two classes removed in one answer: a card with each name, and these two are gone: "' + titles(r) + '", left ' + await cls());
    await four(3); const a = [await row('Alpha', 'key'), await row('Alpha', 'name'), await row('Beta', 'key'), await row('Beta', 'name')];
    r = await turn(p, m, [set([a[0], '7'], [a[1], 'Alpha new'], [a[2], '8'], [a[3], 'Beta new'])]);
    check(!r.cards.length && await cls() === '3:Gamma 7:Alpha new 8:Beta new' && r.res[0].j.results.every((y) => y.result === 'set'), 'key and name of two rows in one call, while the list sorts itself: ' + await cls());
    const u = (await p.$$('#acLog [data-acundo]')).pop(); if (u) { await u.click(); await sleep(1500); } check(await cls() === '1:Alpha 2:Beta 3:Gamma', 'Undo gives the same list as before: ' + await cls());
    await E(p, () => { PV.state.labels = { P1: { label: 'Alpha' } }; }); r = await turn(p, m, [set([await row('Alpha', 'key'), '7'], [await row('Alpha', 'name'), 'Alpha new'], [await row('Beta', 'key'), '8'], [await row('Beta', 'name'), 'Beta new'])], [true]);
    check(r.cards.length === 1 && r.cards[0].lines.length === 4 && await cls() === '3:Gamma 7:Alpha new 8:Beta new', 'the same after one card, with points labelled: ' + await cls()); await E(p, () => { PV.state.labels = {}; });
    await four(); const id = await row('Alpha', 'remove'); x = await meanwhile(p, [use('press', { id })], () => E(p, () => document.querySelector('[data-cx="0"]').click()));
    check(await cls() === '2:Beta 3:Gamma 4:Delta', 'the class was removed by hand under the card: no other class goes. Left: ' + await cls());
    const old = await row('Beta', 'name'); await four(2); r = await turn(p, m, [set([old, 'Wrong row'])]); check(await cls() === '1:Alpha 2:Beta' && r.res[0].j.results[0].result !== 'set', 'an id of a list that was replaced meets no row of the new one: ' + r.res[0].j.results[0].result);
  });

  await part('5. index.html: what a card says', async () => {
    const lo = await S(p, 'PV.state.lo');
    if (await S(p, 'PV.state.esri')) await p.click('#vesri');
    r = await turn(p, m, [set(['stretch.low', '4'], ['views.esri', 'on'], ['stretch.high', '95'])], [true]); const L = (await T.log(p)).split('\n').slice(-6).join(' ');
    check(r.cards.length === 1 && /place of each point is then sent to Esri/.test(r.cards[0].text), 'one card for several fields still says where the points go: "' + titles(r) + '"');
    check(/Set Stretch from, percent: 4/.test(L) && /Undo/.test(L) && r.cards[0].lines.length === 2, 'the field that was set before the card has its line and Undo: "' + L.replace(/\s+/g, ' ') + '"');
    const u = (await p.$$('#acLog [data-acundo]')).pop(); if (u) { await u.click(); await sleep(700); } check(await S(p, 'PV.state.lo') === lo && await S(p, 'PV.state.hi') === 95 && await S(p, 'PV.state.esri'), 'that Undo takes back this field alone');
    r = await turn(p, m, [use('press', { id: 'class.remove.nothing' }), use('go_to', { place: 'label/1' }), set(['raster.url', 'https://example.org/other.tif']), use('press', { id: 'raster.url.open' })], [false]);
    check(r.cards.length === 1 && /sentinel2_l2a_lesvos_demo\.tif/.test(r.cards[0].text) && (r.cards[0].text + r.cards[0].lines.join()).includes('https://example.org/other.tif'), 'an address in the place of the open raster names both: "' + titles(r) + ' ' + ((r.cards[0] || {}).lines || []).join() + '"');
    const says = await S(p, '(() => { const f = PV.assistPages.TABLE.index || PV.assistPages.TABLE.label, w = (id) => { const e = f.find((q) => q.id === id); return typeof e.cls === "function" && e.cls.why ? e.cls() + " " + e.cls.why() : String(typeof e.cls === "function" ? e.cls() : e.cls); }; return [w("image.use"), w("class.file")]; })()');
    check(/^ask .*sentinel2/.test(says[0]) && /^ask .*list that is there/.test(says[1]), 'an image that is found, and a class list, in the place of the open one say so too: ' + says.join(' | '));
  });

  await part('6. a double click', async () => {
    await step(p, 4); await E(p, () => PV._ai.setClasses(['Alpha', 'Beta', 'Gamma', 'Delta'].map((name, i) => ({ name, key: String(i + 1) })))); await sleep(150);
    const ids = await E(p, () => PV.assist.find('label/5').filter((f) => f.entry.id === 'class.remove').slice(0, 2).map((f) => f.id));
    m.plan.push({ blocks: ids.map((id) => use('press', { id })) }, { blocks: [text('ok')] }); await T.ask(p, 'Remove two', false); await card(p); await sleep(700);
    const b = await (await p.$('#acLog [data-acok]')).boundingBox(), at = [b.x + b.width / 2, b.y + b.height / 2];
    await p.mouse.click(...at); await W(p, 'document.querySelector("#acLog [data-acok]") && PV.state.classes.length === 3', 5000); await sleep(60); await p.click('#acLog [data-acok]'); await sleep(200);
    check(await S(p, 'PV.state.classes.length') === 3 && !!(await p.$('#acLog [data-acok]')), 'a click right after the second card came up does not count'); await p.screenshot({ path: DIR + '/6_second_card.png' });
    await sleep(700); await p.click('#acLog [data-acok]'); await T.idle(p); check(await S(p, 'PV.state.classes.length') === 2, 'a click a moment later does'); m.plan.length = 0; await p.close();
  });

  await part('7. compare.html', async () => {
    const q = await open('sample.html'); await file(q, '#mfile', MAP); await W(q, 'PV.smpState.areaState === "done"'); const recs = {};
    for (const s of [111, 222]) { await step(q, 5); await val(q, '#seed', s); await q.click('#draw'); await W(q, 'PV.smpState.draw.state === "done" && PV._smp.exportReady()'); recs[s] = DIR + '/s' + s + '_sampling.json'; fs.writeFileSync(recs[s], await E(q, 'PV.smpState.out.json')); } await q.close();
    p = await open('compare.html'); await folder(p, 'ap_c', { 'sample/s222_sampling.json': recs[222], 'labels/synthetic_labels_interp-B.csv': DEMO + '/synthetic_labels_interp-B.csv', 'sample/renamed.json': recs[222] }); await T.connect(p);
    await file(p, '#mfile', MAP); await W(p, 'PV.cmpState.map'); await step(p, 1); await file(p, '#lfile', 'synthetic_labels_interp-A.csv', 'synthetic_record_interp-A.json', recs[111]); await W(p, 'PV.cmpState.labels.length === 1 && PV.cmpState.sampling'); await sleep(200);
    await step(p, 4); await E(p, () => Array.from(document.querySelectorAll('[name="design"]')).find((e) => e.value === 'srs').click()); await sleep(200); await step(p, 1);
    r = await turn(p, m, [use('find_files', { field: 'labels.add' }), use('open_file', { field: 'labels.add', name: 'synthetic_labels_interp-B.csv' })], [true]); await sleep(300);
    check(r.cards.length === 1 && await S(p, 'PV.cmpState.labels.length') === 2, 'labels that are added take nothing away: no card but the one for the names of the files');
    for (const n of ['s222_sampling.json', 'renamed.json']) { r = await turn(p, m, [use('open_file', { field: 'labels.add', name: n })], [false]); check(r.cards.length === 1 && /s111_sampling\.json/.test(r.cards[0].text) && /design/i.test(r.cards[0].text) && await S(p, 'PV.cmpState.sampling.name') === 's111_sampling.json' && await S(p, 'PV.cmpState.design') === 'srs', 'a second sampling record (' + n + ') asks first: "' + titles(r) + '"'); }
    x = await meanwhile(p, [use('press', { id: 'labels.remove.0' })], () => E(p, () => document.querySelector('[data-rm="0"]').click()));
    check(/Remove the labels of interp-A/.test(x.card) && await S(p, 'PV.cmpState.labels.map((l) => l.interp).join()') === 'interp-B' && /not on the screen|page changed/.test(x.res), 'interp-A was removed by hand under its card: interp-B stays');
    await file(p, '#lfile', 'synthetic_labels_interp-A.csv'); await W(p, 'PV.cmpState.labels.length === 2'); await step(p, 2); await W(p, 'PV.cmpState.sample.state === "done"'); await step(p, 3); await val(p, '[data-nm]', 'My name'); const code = await S(p, 'document.querySelector("[data-nm]").dataset.nm');
    for (const id of ['mapping.preset', 'mapping.recorded']) {
      if (id === 'mapping.recorded') { r = await turn(p, m, [use('press', { id: 'mapping.preset' })], [true]); check(await E(p, (c) => PV.cmpState.codeNames[c], code) !== 'My name', 'after a yes the names are replaced'); r = await turn(p, m, [use('press', { id })]); check(!r.cards.length && /^sampling|record/.test(await E(p, (c) => PV.cmpState.nameSrc[c], code)), 'names that came from a button are replaced without a card'); await turn(p, m, [use('press', { id: 'mapping.preset' })]); await val(p, '[data-nm]', 'My name'); }
      r = await turn(p, m, [use('press', { id })], [false]); check(r.cards.length === 1 && /typed/.test(r.cards[0].text) && await E(p, (c) => PV.cmpState.codeNames[c], code) === 'My name', id + ' over a typed name asks first: "' + titles(r) + '"' + (r.res[0].err ? ' ' + r.res[0].text : '')); }
    const says = await S(p, 'PV.assistPages.TABLE.compare.filter((e) => /^map\\.(field|layer)$/.test(e.id)).map((e) => (typeof e.cls === "function" && e.cls.why ? e.cls() + " " + e.cls.why() : "")).join(" | ")');
    check((says.match(/ask .*names/g) || []).length === 1 && says.split(' | ').every((t) => /^ask .*names/.test(t)), 'another layer or class field says what starts again: ' + says);
  });

  await part('8. an empty file', async () => {
    fs.writeFileSync(DIR + '/empty.csv', ''); await step(p, 1); await E(p, () => { document.querySelectorAll('[data-rm]').forEach(() => document.querySelector('[data-rm]').click()); }); await sleep(200);
    await file(p, '#lfile', 'synthetic_labels_interp-A.csv', DIR + '/empty.csv'); await sleep(700); let t = await S(p, 'document.querySelector("main .screen.on").innerText');
    check(await S(p, 'PV.cmpState.labels.length') === 1 && /empty\.csv: The browser sees this file as empty/.test(t), 'several files, one of them empty: the good one opens and the empty one is named: ' + (/[^\n]*sees this file as empty[^\n]*/.exec(t) || ['nothing'])[0]);
    await file(p, '#lfile', DIR + '/empty.csv'); await sleep(400); check(/sees this file as empty/.test(await S(p, 'document.querySelector("main .screen.on").innerText')) && await S(p, 'PV.cmpState.labels.length') === 1, 'an empty file alone goes no further, as before'); await p.close();
    p = await open('index.html'); await p.click('#pathCoord'); await sleep(200); await file(p, '#rfile', 'sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 2);
    const drop = (names) => E(p, (l) => { const z = document.querySelector('#pfile').closest('.drop'), d = new DataTransfer(), g = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { id: 'a' }, geometry: { type: 'Point', coordinates: [26.3, 39.2] } }] }); l.forEach((n) => d.items.add(new File(/cpg/.test(n) ? [] : [g], n))); z.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d })); }, names);
    await drop(['new.geojson', 'new.cpg']); await sleep(700); check(await S(p, 'PV.state.P && PV.state.P.name') === 'new.geojson', 'a button for one file takes the first file: an empty one beside it does not matter');
    await drop(['b.cpg', 'c.geojson']); await sleep(500); check(await S(p, 'PV.state.P && PV.state.P.name') === 'new.geojson' && /sees this file as empty/.test(await S(p, 'document.querySelector("main .screen.on").innerText')), 'and an empty first file is said');
  });

  check(!m.errs.length && !m.other.length, 'no JavaScript error, no other address' + (m.errs.concat(m.other).length ? ': ' + m.errs.concat(m.other).slice(0, 3).join(' | ') : ''));
  const bad = m.bodies.flatMap((b) => T.pairs(b.messages)); check(!bad.length, 'in every body each call has exactly one result' + (bad.length ? ': ' + bad[0] : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
