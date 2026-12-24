// Point Verification: the assistant and files: the work folder, pictures, and files the browser sees as empty (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_files.js      (needs puppeteer-core and Edge or Chrome)
//   1  without a work folder: the assistant says so; a file button opens the browser's window inside the click on the card
//   2  with one: names are told after one yes in a conversation, never content; only names it was given can be opened;
//      what is open is replaced after a card only
//   3  pictures: one card for each, at most 1000 pixels, at most three in a conversation, never in the labelling conversation
//   4  while labelling: only files of the typed interpreter id are named for the labels, and no name of the sampling plan
//   5  every file button of the three pages says so when a file has no bytes, by the window and by dropping, and keeps
//      what was open; a file with bytes goes on as before
// WHAT THIS DOES NOT PROVE: the folder and file windows of the browser. The folder is one of the browser's private file system.
const fs = require('fs');
const T = require('./assistant_mock.js');
const { E, W, sleep, use, text, turn } = T, DEMO = T.DEMO;
const C = T.counter(), check = C.check, DIR = T.dir('assistant_files');
const EMPTY = 'The browser sees this file as empty. Choose it again.';
const HELP = () => {
  localStorage.setItem('pv1:basemap', 'none');
  const at = async (p, make) => { let d = await navigator.storage.getDirectory(); for (const x of p.split('/').filter(Boolean)) d = await d.getDirectoryHandle(x, { create: !!make }); return d; };
  window.showDirectoryPicker = async () => { if (!window.__pickName) throw new DOMException('The user aborted a request.', 'AbortError'); return at(window.__pickName, true); };
  window.__put = async (p, data) => { const i = p.lastIndexOf('/'), h = await (await at(p.slice(0, i), true)).getFileHandle(p.slice(i + 1), { create: true }), w = await h.createWritable(); await w.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))); await w.close(); };
  window.__pic = async (p, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#386'; g.fillRect(0, 0, w, h); await window.__put(p, c.toDataURL('image/png').split(',')[1]); };
};

(async () => {
  const browser = await T.launch({ width: 1366, height: 900 }), m = T.mock();
  const open = async (f) => { const p = await m.attach(await browser.newPage()); await p.evaluateOnNewDocument(HELP); await p.goto(T.url(f)); await sleep(200); return p; };
  const step = async (p, i) => { await E(p, (k) => document.querySelector('#stepList [data-step="' + k + '"]').click(), i); await sleep(200); };
  const put = (p, to, data) => E(p, ([a, b]) => window.__put(a, b), [to, Buffer.isBuffer(data) ? data.toString('base64') : fs.readFileSync(data).toString('base64')]);
  const choose = (p, n, role) => E(p, ([a, r]) => { window.__pickName = a; return PV.workfolder.choose(r); }, [n, role]).then(() => W(p, 'PV.workfolder.state() === "on"'));
  const find = (f) => use('find_files', { field: f }), openF = (f, n) => use('open_file', { field: f, name: n });

  /* ---------- 1. no folder ---------- */
  console.log('1. without a work folder');
  let p = await m.attach(await browser.newPage()); await p.evaluateOnNewDocument(HELP); await p.evaluateOnNewDocument(() => { window.showOpenFilePicker = undefined; }); await p.goto(T.url('sample.html')); await sleep(200); await T.connect(p);
  let r = await turn(p, m, [find('map.file'), find('pictures'), openF('map.file', 'a.tif')]);
  check(!r.cards.length && /No work folder/.test(r.res[0].text) && /No work folder/.test(r.res[1].text) && r.res[2].err, 'no card, and the assistant is told that there is no work folder');
  const MAP = DEMO + '/worldcover_2021_v200_lesvos_demo.tif';
  const [ch, t1] = await Promise.all([p.waitForFileChooser({ timeout: 20000 }).then(async (c) => { await c.accept([MAP]); return c; }), turn(p, m, [use('press', { id: 'map.file' })], [true])]);
  check(!!ch && t1.cards.length === 1 && t1.cards[0].title === 'Classified map: choose the file' && t1.cards[0].ok === 'Choose file' && t1.cards[0].text === '' && t1.res[0].j.page.data.map.name === 'worldcover_2021_v200_lesvos_demo.tif' && t1.res[0].j.page.data.classes.length === 8, 'the button of the card opens the file window; the result comes when the map is read: ' + (t1.res[0].j ? t1.res[0].j.page.data.classes.length : t1.res[0].text) + ' classes');
  const [c2, t2] = await Promise.all([p.waitForFileChooser({ timeout: 20000 }).then((c) => c.cancel().then(() => c)), turn(p, m, [use('press', { id: 'map.file' })], [true])]);
  check(!!c2 && t2.cards[0].text === 'It takes the place of "worldcover_2021_v200_lesvos_demo.tif".' && t2.res[0].text === 'No file was chosen.' && await E(p, '!!PV.smpState.map'), 'the window closed without a file: nothing changed. The card: "' + t2.cards[0].text + '"');
  await p.close();
  /* the other window of the browser, which gives handles: it needs the click of the user too */
  p = await open('sample.html'); await put(p, 'af_pick/m.tif', MAP); await T.connect(p);
  await E(p, () => { window.showOpenFilePicker = async () => { window.__act = navigator.userActivation.isActive; let d = await navigator.storage.getDirectory(); d = await d.getDirectoryHandle('af_pick'); return [await d.getFileHandle('m.tif')]; }; });
  r = await turn(p, m, [use('press', { id: 'map.file' })], [true]);
  check(await E(p, 'window.__act') === true && r.res[0].j && r.res[0].j.page.data.map.name === 'm.tif', 'the window that gives handles opens inside the click too: ' + (r.res[0].j ? r.res[0].j.page.data.map.name : r.res[0].text));
  await p.close();

  /* ---------- 2. with a folder ---------- */
  console.log('2. with a work folder');
  p = await open('sample.html'); await choose(p, 'af_coord', 'coord');
  await put(p, 'af_coord/map/old_map.tif', MAP); await sleep(30); await put(p, 'af_coord/map/new_map.tif', MAP); await put(p, 'af_coord/map/notes.txt', Buffer.from('SECRETCONTENT')); await put(p, 'af_coord/map/broken.tif', Buffer.from('not a tif at all')); await put(p, 'af_coord/images/photo.png', Buffer.from('x')); await E(p, async () => { await window.__pic('af_coord/images/field one.png', 3000, 1500); await window.__pic('af_coord/images/two.png', 200, 100); await window.__pic('af_coord/images/three.png', 1000, 1000); await window.__pic('af_coord/images/four.png', 50, 50); }); await W(p, 'PV.workfolder.list("map").then((l) => l.length === 4)'); await sleep(1700);      // the page keeps the list of a folder for a moment
  await T.connect(p);
  r = await turn(p, m, [find('map.file')], [false]); check(r.cards.length === 1 && r.cards[0].title === 'Let the assistant see file names?' && !/old_map/.test(m.raw[m.raw.length - 1]), 'the names are told only after a yes: "' + r.cards[0].text + '"');
  r = await turn(p, m, [openF('map.file', 'new_map.tif'), find('map.file'), find('map.file'), openF('map.file', 'nowhere.tif'), openF('map.file', '../images/two.png'), openF('map.file', 'broken.tif'), openF('map.file', 'notes.txt')], [true]);
  const names = r.res[1].j.files.map((f) => f.name);
  check(r.res[0].err && r.cards.length === 1 && names.includes('new_map.tif') && names.includes('old_map.tif') && !names.includes('notes.txt') && r.res[1].j.files.every((f) => /KB|MB/.test(f.size) && /^\d{4}-/.test(f.date)) && r.res[2].j.files.length === names.length, 'one yes is enough for the conversation; only files that fit: ' + JSON.stringify(r.res[1].j.files[0]));
  check([3, 4, 6].every((i) => r.res[i].err && /has not given this name/.test(r.res[i].text)), 'a name that was not given, a path, or a file that is there but does not fit, opens nothing');
  check(r.res[5].j && !!r.res[5].j.error_on_the_page && !(await E(p, 'PV.smpState.map')), 'a file that is no map: the message of the page comes back: "' + (r.res[5].j || {}).error_on_the_page + '"' + (r.res[5].j && r.res[5].j.error_on_the_page ? '' : r.res[5].text.slice(0, 700)));
  r = await turn(p, m, [openF('map.file', 'new_map.tif'), openF('map.file', 'old_map.tif')], [false]);
  check(r.res[0].j.page.data.map.name === 'new_map.tif' && r.res[0].j.page.data.classes.length === 8 && r.cards.length === 1 && r.cards[0].title === 'Open the map "old_map.tif" and replace the map that is open?' && r.cards[0].text === 'It takes the place of "new_map.tif".' && await E(p, 'PV.smpState.map.name') === 'new_map.tif', 'the first map opens without a card and is read to the end; the next one asks: "' + r.cards[0].title + ' ' + r.cards[0].text + '"');
  check(!m.raw.some((x) => x.includes('SECRETCONTENT')), 'no content of a file was sent');

  /* ---------- 3. pictures ---------- */
  console.log('3. pictures');
  const pic = (n) => use('read_image', { name: n });
  r = await turn(p, m, [pic('field one.png'), find('pictures'), pic('field one.png'), pic('two.png'), pic('photo.png'), pic('two.png'), pic('three.png'), pic('four.png')], [true, false, true, true, true]);
  const im = r.res[2].content, sizes = await E(p, (d) => new Promise((ok) => { const i = new Image(); i.onload = () => ok([i.width, i.height]); i.src = 'data:image/jpeg;base64,' + d; }), im[0].source.data);
  check(r.res[0].err && r.cards.length === 5 && im[0].type === 'image' && im[0].source.media_type === 'image/jpeg' && sizes.join() === '1000,500', 'a picture after its card, at most 1000 pixels (3000 x 1500 went as ' + sizes.join(' x ') + '): "' + r.cards[0].title + ' ' + r.cards[0].text + '"');
  check(/chose not/.test(r.res[3].text) && r.res[4].err && Array.isArray(r.res[5].content) && Array.isArray(r.res[6].content) && r.res[7].err && /At most 3/.test(r.res[7].text), 'Cancel sends none; one that cannot be read is said; after three no more');
  const slot = await E(p, 'sessionStorage.getItem("pv1:chat:project")'); check(slot && slot.length < 4e6, 'the conversation still fits its place in the tab (' + Math.round(slot.length / 1000) + ' KB)');
  await p.reload(); await sleep(500); await W(p, 'PV.ai.connected()', 15000).catch(() => {}); r = await turn(p, m, [find('pictures'), pic('two.png')]);
  check(r.res[1].err && /At most 3/.test(r.res[1].text), 'a reload does not start the count again');
  await p.close();

  /* ---------- 4. while labelling ---------- */
  console.log('4. the labelling conversation');
  p = await open('index.html');
  await choose(p, 'af_lab', 'interp'); await W(p, 'PV.workfolder.name() === "af_lab"');
  for (const n of ['s_interp-01_labels.csv', 's_interp-02_labels.csv']) await put(p, 'af_lab/labels/' + n, Buffer.from('point_id,label\n'));
  await put(p, 'af_lab/project/pts_interpreters.csv', DEMO + '/points_demo_latlon.csv'); await put(p, 'af_lab/project/pts_sample.csv', DEMO + '/points_demo_latlon.csv');
  await p.click('#pathCoord'); await sleep(200); await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 2); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_wgs84.geojson'); await W(p, 'PV.state.built'); await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(300); await step(p, 3); await W(p, 'PV.state.check.state === "done"');
  const pr = JSON.stringify(await E(p, 'PV._test.projectObject()')); fs.writeFileSync(DIR + '/p_project.json', pr);
  await p.goto(T.url('index.html')); await sleep(300); await (await p.$('#projFile')).uploadFile(DIR + '/p_project.json'); await W(p, 'document.querySelector("#s-setup.on")'); await T.connect(p); await W(p, 'PV.workfolder.state() === "on"');
  check(await E(p, 'PV.assist.kind()') === 'blind', 'the project was opened as an interpreter: the labelling conversation');
  r = await turn(p, m, [use('go_to', { place: 'label/3' }), find('points.file')], [true]);
  check(r.res[1].j && r.res[1].j.files.map((f) => f.name).join() === 'pts_interpreters.csv', 'the full points file of the sampling plan is not named: ' + r.res[1].text.slice(0, 160));
  const n4 = m.bodies.length; await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_wgs84.geojson'); await (async () => { await step(p, 0); await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 3); await W(p, 'PV.state.check.state === "done"'); })(); await E(p, 'PV.state.interp = ""');
  r = await turn(p, m, [use('go_to', { place: 'label/6' }), find('session.labels'), use('set_fields', { changes: [{ id: 'session.interp', value: 'interp-01' }] }), find('session.labels'), use('read_image', { name: 'two.png' })]);
  check(/not typed yet/.test(r.res[1].text) && r.res[3].j && r.res[3].j.files.map((f) => f.name).join() === 's_interp-01_labels.csv' && r.res[4].err && /No tool named/.test(r.res[4].text) && !m.raw.slice(n4).some((x) => /interp-02|pts_sample/.test(x)), 'labels are named only for the typed id, never those of another one; there is no tool for pictures: ' + r.res[3].text.slice(0, 120));
  await p.close();

  /* ---------- 5. files with no bytes ---------- */
  console.log('5. a file the browser sees as empty');
  fs.writeFileSync(DIR + '/empty.tif', ''); fs.writeFileSync(DIR + '/empty.json', ''); fs.writeFileSync(DIR + '/empty.csv', '');
  const told = (q) => E(q, () => ({ t: Array.from(document.querySelectorAll('[data-emptyfile]')).map((e) => e.textContent).concat(document.getElementById('toast') && document.getElementById('toast').classList.contains('on') ? [document.getElementById('toast').textContent] : []), n: document.querySelectorAll('[data-emptyfile]').length }));
  const seen = [];
  async function empties(q, what, ids) {
    for (const id of ids) {
      const h = await q.$('#' + id); if (!h) { seen.push(what + ' #' + id + ': not on the page'); continue; }
      await E(q, () => { const t = document.getElementById('toast'); if (t) t.classList.remove('on'); document.querySelectorAll('[data-emptyfile]').forEach((e) => e.remove()); window.__chg = 0; });
      await E(q, (i) => document.getElementById(i).addEventListener('change', () => { window.__chg++; }), id);
      const acc = await E(q, (i) => document.getElementById(i).accept || '', id);
      await h.uploadFile(DIR + '/empty.' + (/tif/.test(acc) ? 'tif' : /json/.test(acc) ? 'json' : 'csv')); await sleep(80);
      const t = await told(q), chg = await E(q, 'window.__chg'); if (!(t.t.length === 1 && t.t[0] === EMPTY && chg === 0)) seen.push(what + ' #' + id + ': ' + JSON.stringify(t) + ' changes ' + chg); else ok5++;
    }
  }
  let ok5 = 0;
  p = await open('sample.html'); await empties(p, 'sample', ['mfile']); await p.click('#lcOpen'); await sleep(300); await p.click('input[name="lcArea"][value="file"]'); await sleep(200); await empties(p, 'sample', ['lcFile']); await p.click('#lcClose');
  await (await p.$('#mfile')).uploadFile(MAP); await W(p, 'PV.smpState.areaState === "done"'); check(await E(p, '!document.querySelector("[data-emptyfile]")'), 'the line goes when a file with bytes is chosen');
  await step(p, 0); await empties(p, 'sample, map open', ['mfile']); check(await E(p, 'PV.smpState.map.name') === 'worldcover_2021_v200_lesvos_demo.tif', 'the map that was open stays'); await p.screenshot({ path: DIR + '/5_empty.png' });
  const drop = await E(p, () => { document.querySelectorAll('[data-emptyfile]').forEach((e) => e.remove()); const z = document.querySelector('#mfile').closest('.drop'), d = new DataTransfer(); d.items.add(new File([], 'x.tif')); z.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d })); return { t: (document.querySelector('[data-emptyfile]') || {}).textContent, map: PV.smpState.map.name }; });
  check(drop.t === EMPTY && drop.map === 'worldcover_2021_v200_lesvos_demo.tif', 'dropped: the same words, and the map stays');
  await step(p, 1); await empties(p, 'sample', ['afile']); await step(p, 2); await empties(p, 'sample', ['clfile']); await p.close();
  p = await open('index.html'); await empties(p, 'start', ['projFile']); await p.click('#pathCoord'); await sleep(200); await empties(p, 'label', ['rfile']); await (await p.$('#rfile')).uploadFile(DEMO + '/sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 2); await empties(p, 'label', ['pfile']); await (await p.$('#pfile')).uploadFile(DEMO + '/points_demo_wgs84.geojson'); await W(p, 'PV.state.built'); await step(p, 4); await empties(p, 'label', ['cfile']); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(300); await step(p, 5); await empties(p, 'label', ['limp']); await p.close();
  p = await open('compare.html'); await empties(p, 'compare', ['mfile']); await (await p.$('#mfile')).uploadFile(MAP); await W(p, 'PV.cmpState.map'); await step(p, 1); await empties(p, 'compare', ['lfile']);
  await (await p.$('#lfile')).uploadFile(...['A', 'B'].flatMap((k) => [DEMO + '/synthetic_labels_interp-' + k + '.csv', DEMO + '/synthetic_record_interp-' + k + '.json'])); await W(p, 'PV.cmpState.labels.length === 2 && PV.cmpState.records.length === 2'); await step(p, 2); await W(p, 'PV.cmpState.sample.state === "done"'); await E(p, 'PV.aiJudge.open()'); await sleep(300); await empties(p, 'Resolve disagreements', ['rsFiles']);
  check(ok5 === 13 && !seen.length, ok5 + ' file buttons say "' + EMPTY + '" and the page does nothing with the file' + (seen.length ? '. NOT SO: ' + seen.join(' | ') : ''));
  const all = await E(p, () => Array.from(document.querySelectorAll('input[type="file"]')).map((e) => e.id)); console.log('   --   file inputs on this page: ' + all.join(', '));

  const bad = m.bodies.flatMap((b) => T.pairs(b.messages)); check(!bad.length, 'in every body each call has exactly one result' + (bad.length ? ': ' + bad[0] : ''));
  check(!m.errs.length && !m.other.length, 'no JavaScript error, no other address' + (m.errs.concat(m.other).length ? ': ' + m.errs.concat(m.other).slice(0, 3).join(' | ') : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
