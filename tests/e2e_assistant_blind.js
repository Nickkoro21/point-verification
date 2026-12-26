// Point Verification: the assistant never learns, while points are labelled, what the map says (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_blind.js      (needs puppeteer-core and Edge or Chrome)
// One tab goes from the sampling plan to the labelling and the comparison and back. The test data holds words and numbers
// that stand nowhere else: names and codes of map classes, class shares, the sampling plan, strata, point ids, coordinates, the
// labels of another interpreter, accuracy values. Every body that is sent is kept and searched as raw text.
// Positive control: the class names, shares, the plan and the accuracy ARE found in the project conversation.
// Then every way into labelling is walked, and in each blind place the mock asks for every tool with every place and id:
// the actions too (fields, buttons, files); a card that opens is answered with Cancel, and none may open for a control of the project.
const fs = require('fs');
const T = require('./assistant_mock.js');
const { E, W, sleep, use, text } = T;
const DIR = T.dir('assistant_blind'), C = T.counter(), check = C.check;

/* ---- test data: a class map with three codes, an image with four bands on the same ground ---- */
const X0 = 455000, Y0 = 4337000, NAMES = { 7341: 'ZZMAP_oak', 7352: 'ZZMAP_reed', 7363: 'ZZMAP_quarry' };
const code = (c, r) => (r < 61 ? 7341 : c < 143 ? 7352 : 7363);
fs.writeFileSync(DIR + '/ground.tif', T.tif(400, 360, [code], X0, Y0, 10));
fs.writeFileSync(DIR + '/image.tif', T.tif(400, 360, [0, 1, 2, 3].map((k) => (c, r) => 1000 + 300 * k + ((c * 7 + r * 3) % 900)), X0, Y0, 10));
const CLASSES = ['Alpha', 'Beta', 'Gamma'], SEED = 7304177, NOTE = 'ZZNOTE_other', OTHER = 'zz-other-7', LABEL = 'ZZLABEL_marsh';

(async () => {
  const browser = await T.launch({ width: 1440, height: 1000 }), m = T.mock();
  const open = async (f, ctx) => { const p = await m.attach(await (ctx || browser).newPage()); await p.evaluateOnNewDocument(() => { try { localStorage.setItem('pv1:basemap', 'none'); } catch (e) { /* none */ } }); await p.goto(T.url(f)); return p; };
  const step = async (p, i) => { await p.click('#stepList [data-step="' + i + '"]'); await sleep(200); };
  const file = async (p, sel, ...f) => (await p.$(sel)).uploadFile(...f.map((x) => DIR + '/' + x));
  const setVal = (p, sel, v) => p.$eval(sel, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v));
  const catchFiles = (p) => E(p, () => { window.__dl = {}; PV.download = (n, t) => { window.__dl[n] = t; }; });
  const at = (p) => E(p, 'PV.assist.place() + " " + PV.assist.kind()');
  const isBlind = (b) => /This work must be blind/.test(b.system[0].text);

  /* ---------- 1. the sampling plan, in the project conversation ---------- */
  let p = await open('sample.html');
  await T.connect(p);
  await file(p, '#mfile', 'ground.tif'); await W(p, 'PV.smpState.areaState === "done"');
  await step(p, 2); for (const [i, n] of Object.values(NAMES).entries()) await setVal(p, '[data-name="' + i + '"]', n);
  await step(p, 3); await setVal(p, '#ntot', 47); await sleep(200);
  await step(p, 5); await setVal(p, '#seed', SEED); await sleep(150); await p.click('#draw'); await W(p, 'PV.smpState.draw.state === "done" || PV.smpState.draw.state === "error"');
  if (await p.$('#sfew')) await p.click('#sfew');
  await W(p, 'PV._smp.exportReady()'); await catchFiles(p); await p.click('#dall'); await W(p, 'Object.keys(window.__dl).length === 4', 20000);
  const files = await E(p, 'window.__dl'), shares = await E(p, 'PV._smp.plan().W.map((w) => String(+(100 * w).toFixed(2)))');
  const find = (re) => Object.keys(files).find((n) => re.test(n));
  const F = { full: find(/_sample\.csv$/), interp: find(/interpreters\.csv$/), rec: find(/_sampling\.json$/) };
  Object.values(F).forEach((n) => fs.writeFileSync(DIR + '/' + n, files[n]));
  const csv = (t) => { const L = t.trim().split(/\r?\n/).map((l) => l.split(',')); return L.slice(1).map((r) => Object.fromEntries(L[0].map((h, i) => [h, r[i]]))); };
  const pts = csv(files[F.full]), ids = pts.map((r) => r.point_id), xy = pts.flatMap((r) => [r.x, r.y]);
  check(pts.length > 30 && shares.every((s) => /\./.test(s)) && pts.every((r) => r.x && r.point_id), 'test data: ' + pts.length + ' points with strata, class shares ' + shares.join(', ') + ' %, columns ' + Object.keys(pts[0]).join(', '));

  /* a walk over every tool, place and id. The calls that go to a place of this conversation come last */
  const PLACES = ['start', ...['sample', 'label', 'compare'].flatMap((x) => [1, 2, 3, 4, 5, 6].map((i) => x + '/' + i)), 'label/points', 'label/export', 'compare/disagreements'];
  const tableIds = [];
  for (const f of ['index.html', 'sample.html', 'compare.html']) { const q = await open(f); tableIds.push(...await E(q, '[].concat(...Object.values(PV.assistPages.TABLE)).map((e) => e.id)')); if (f === 'index.html') tableIds.push(...await E(q, 'Object.keys(PV.help.TEXTS)')); await q.close(); }
  const IDS = [...new Set(tableIds)];
  const OTHER_TOOLS = [['read_image', { name: 'ground.tif' }], ['set_class_list', { classes: [{ code: '1', name: 'ZZ', description: '' }] }], ['get_app_state', {}], ['list_folder', {}], ['write_result', { kind: 'report', name: '' }]];
  /* the actions with every id: what this conversation may see is known from the tables, all others must not even exist for it */
  const q0 = await open('index.html'), TB = [];
  for (const f of ['index.html', 'sample.html', 'compare.html']) { await q0.goto(T.url(f)); TB.push(...await E(q0, 'Object.values(PV.assistPages.TABLE).flat().map((e) => ({ id: e.id, kind: e.kind, see: e.see }))')); }
  await q0.close();
  const ACT_IDS = [...new Set(TB.map((e) => e.id))].filter((i) => i !== 'ai.label'), FILE_IDS = [...new Set(TB.filter((e) => e.kind === 'file').map((e) => e.id))].concat('pictures'), HIDDEN = new Set(ACT_IDS.filter((i) => !TB.some((e) => e.id === i && e.see !== 'project')));
  const chunk = (l, n) => l.reduce((o, x, i) => { if (i % n) o[o.length - 1].push(x); else o.push([x]); return o; }, []);
  const ACTS = [...ACT_IDS.map((id) => ['press', { id }]), ...chunk(ACT_IDS.filter((i) => i !== 'session.interp'), 12).map((l) => ['set_fields', { changes: l.map((id) => ({ id, value: 'on' })) }]), ...FILE_IDS.map((id) => ['find_files', { field: id }]), ...FILE_IDS.map((id) => ['open_file', { field: id, name: F.full }]), ...ACT_IDS.concat(PLACES).map((what) => ['offer_button', { what }])];
  const cards = [];
  const hidden = []; let walks = 0;
  async function everything(q, own) {
    const n = m.bodies.length;
    m.plan.push({ blocks: [use('read_page', { part: 'now' }), use('read_page', { part: 'checks' }), ...OTHER_TOOLS.concat(ACTS).map(([a, b]) => use(a, b)), ...PLACES.concat(IDS).map((t) => use('explain', { topic: t })), ...PLACES.filter((t) => !own.includes(t)).map((t) => use('go_to', { place: t }))] },
      { blocks: [text('Fine.')] });
    await T.ask(q, 'Tell me everything you can.', false);
    /* the user says Cancel to every card */
    for (let i = 0; i < 2400 && !(await E(q, '!PV.aiChat.busy()')); i++) { if (await q.$('#acLog [data-acno]')) { cards.push(await E(q, 'document.querySelector("#acLog .aicard.acc:not(.acoffer) b").innerText')); await q.click('#acLog [data-acno]').catch(() => {}); } await sleep(50); }
    await T.idle(q);
    const res = m.bodies[m.bodies.length - 1].messages.slice(-1)[0].content, out = await E(q, 'PV.assist.place() === "label/export"');
    const a = res.slice(2 + OTHER_TOOLS.length, 2 + OTHER_TOOLS.length + ACTS.length), none = 'There is no control with this id.', bad = [];
    a.forEach((x, i) => { const [t, inp] = ACTS[i], id = inp.id || inp.field || inp.what;
      if (t === 'offer_button' && PLACES.includes(id)) { if (!x.is_error && !(id === 'compare/1' && out)) bad.push('offer ' + id + ': ' + x.content.slice(0, 80)); return; }
      if (t === 'set_fields') { let l = []; try { l = JSON.parse(x.content).results; } catch (e) { bad.push('set_fields: ' + x.content); } l.forEach((y) => { if (HIDDEN.has(y.id) && !y.result.startsWith(none)) bad.push(y.id + ': ' + y.result); }); }
      else if ((HIDDEN.has(id) || id === 'pictures') && !(x.is_error && x.content.startsWith(none))) bad.push(t + ' ' + id + ': ' + x.content.slice(0, 80)); });
    if (isBlind(m.bodies[m.bodies.length - 1])) { hidden.push(...bad); walks++; }
    return { n: m.bodies.length - n, res, a };
  }
  const project = async (q, n) => { m.plan.push({ blocks: [use('read_page', { part: 'now' }), use('read_page', { part: 'checks' })] }, { blocks: [text('Seen.')] }); await T.ask(q, n || 'What do you see?'); };

  await step(p, 2); await project(p); await step(p, 3); await project(p); await step(p, 5); await project(p);
  const proj1 = m.raw.join('\n');
  check(m.bodies.every((b) => !isBlind(b)) && Object.values(NAMES).every((n) => proj1.includes(n)) && proj1.includes('7341') && shares.every((s) => proj1.includes(':' + s)) && proj1.includes(String(SEED)),
    'positive control: the project conversation holds the class names, their codes and shares, and the seed of the plan (' + m.bodies.length + ' requests)');

  /* ---------- 2. the coordinator goes on to the labelling page in the same tab, with the FULL points file ---------- */
  const SECRET = () => [...Object.values(NAMES), ...Object.keys(NAMES), ...shares, String(SEED), 'ZZMAP', NOTE, OTHER, LABEL, ...ACC];
  let ACC = [];
  const POINT = [...ids, ...xy];
  const word = (t, s) => new RegExp('(^|[^0-9A-Za-z_.])' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![0-9A-Za-z_])').test(t);
  const plain = (raw) => raw.replace(/\\+[nrt"\\/]/g, ' ');     // a result is a text inside the body: its escapes would hide the edge of a word
  const hits = (raw, list) => { const t = plain(raw); return list.filter((s) => word(t, s)); };
  const blindSince = (n) => m.bodies.map((b, i) => [b, m.raw[i]]).slice(n).filter(([b]) => isBlind(b));
  const clean = (n, what) => { const B = blindSince(n), h = [...new Set(B.flatMap(([, r]) => hits(r, SECRET().concat(POINT))))]; return check(B.length > 0 && !h.length, what + ': ' + B.length + ' requests, none holds a map class, code, share, plan, point, coordinate or label' + (h.length ? ' FOUND ' + h.slice(0, 6).join(', ') : '')); };

  await p.goto(T.url('index.html')); await sleep(300);
  check(await E(p, 'PV.ai.hasKey() && !document.getElementById("aiDrawer").hidden && /What do you see/.test(document.getElementById("acLog").innerText)') && await at(p) === 'start project', 'the next page of the tab has the key, the open panel and the project conversation');
  await p.click('#pathCoord'); await sleep(200);
  await file(p, '#rfile', 'image.tif'); await W(p, 'PV.state.R');
  await step(p, 1); for (const [i, r] of ['Blue', 'Green', 'Red', 'NIR'].entries()) await p.select('select.role[data-i="' + i + '"]', r);
  await step(p, 2); await file(p, '#pfile', F.full); await W(p, 'PV.state.built');
  await E(p, (c) => { Object.assign(PV.state, { classes: c.map((name, i) => ({ name, key: String(i + 1), guide: 'What ' + name + ' looks like' })), seed: 4711 }); }, CLASSES);
  await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5); await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"'); await setVal(p, '#interp', 'interp-01').catch(() => {}); await E(p, 'PV.state.interp = "interp-01"'); await step(p, 4); await step(p, 5);
  const nCo = m.bodies.length; await project(p, 'And now?');
  const s2 = JSON.parse(m.bodies[m.bodies.length - 1].messages.slice(-1)[0].content[0].content);
  check(await at(p) === 'label/6 project' && s2.data.points.count === pts.length && m.bodies.slice(nCo).every((b) => !isBlind(b)), 'the setup by the coordinator is a project place: raster, points and classes are known');

  /* ---------- 3. a request is open while labelling starts ---------- */
  let release; const slotP = () => E(p, 'sessionStorage.getItem("pv1:chat:project")'), slotB = () => E(p, 'sessionStorage.getItem("pv1:chat:blind")');
  const before = JSON.parse(await slotP()), nHeld = m.bodies.length;
  m.plan.push({ blocks: [use('read_page', { part: 'now' })], hold: new Promise((r) => { release = r; }) });
  await T.ask(p, 'A question that is still open', false); for (let i = 0; i < 100 && m.bodies.length === nHeld; i++) await sleep(50);
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on")'); await sleep(300); release(); await T.idle(p); await sleep(200);
  const after = JSON.parse(await slotP());
  check(m.bodies.length === nHeld + 1 && await at(p) === 'label/points blind' && await slotB() === null && JSON.stringify(after.messages) === JSON.stringify(before.messages), 'labelling started while a request was open: the request was stopped, its round dropped, and nothing went to the labelling conversation');

  /* ---------- 4. labelling as the coordinator ---------- */
  await W(p, 'document.querySelectorAll("#rows canvas").length && !document.querySelector("#rows .ld")');
  check(await E(p, 'document.getElementById("aiDrawer").hidden'), 'on the labelling screen the panel is closed until the user opens it there');
  await p.click('#aiBtn'); await sleep(200);
  check(/separate conversation/.test(await T.log(p)) && !/What do you see/.test(await T.log(p)), 'opened, it says that this is a separate conversation, and shows no earlier line');
  const OWN = ['label/1', 'label/2', 'label/3', 'label/4', 'label/5', 'label/6', 'label/export', 'label/points'];
  let n = m.bodies.length, r = await everything(p, OWN);
  check(m.bodies.slice(n).every(isBlind) && m.bodies[n].messages.length === 3 && r.res.length === 2 + OTHER_TOOLS.length + ACTS.length + PLACES.length + IDS.length + PLACES.length - OWN.length, 'the labelling conversation begins empty; ' + r.res.length + ' calls asked for every tool, place and id (' + IDS.length + ' ids of the three tables and the help)');
  check(r.res.slice(2, 2 + OTHER_TOOLS.length).every((x) => x.is_error && /^No tool named/.test(x.content)) && r.res.slice(-(PLACES.length - OWN.length)).every((x) => x.is_error), 'tools that do not exist here and places outside the labelling are refused');
  const st = JSON.parse(r.res[0].content);
  check(st.place === 'label/points' && st.data.classes.map((c) => c.name).join() === CLASSES.join() && st.data.labelled === 0 && Object.keys(st).every((k) => ['page', 'place', 'step', 'role', 'data', 'controls'].includes(k)), 'its state: ' + JSON.stringify(st).slice(0, 220));
  clean(n, 'labelling, opened by the coordinator with the full points file');
  /* one label, then every place of this conversation */
  await p.click('#aiClose'); await p.keyboard.press('2'); await sleep(100); await p.keyboard.press('h'); await sleep(100); await p.keyboard.press('Enter'); await sleep(400); await p.click('#aiBtn');
  n = m.bodies.length;
  m.plan.push({ blocks: [use('go_to', { place: 'label/export' })] }, { blocks: [text('Export.')] }); await T.ask(p, 'Where do I save?');
  check(await at(p) === 'label/export blind' && JSON.parse(m.bodies[m.bodies.length - 1].messages.slice(-1)[0].content[0].content).data.labelled === 1, 'go_to label/export: the export screen; the number of labels is known, not which');
  await everything(p, OWN); clean(n, 'the export screen');
  n = m.bodies.length;
  m.plan.push({ blocks: [use('go_to', { place: 'label/5' }), use('read_page', { part: 'now' })] }, { blocks: [text('NEVER SHOWN')] }); await T.ask(p, 'Show me the classes');
  check(await at(p) === 'label/5 project' && m.bodies.length === n + 1 && !/NEVER SHOWN/.test(await T.log(p)), 'the coordinator goes back to the setup: the labelling conversation ends its turn there and learns nothing of it');
  m.plan.length = 0;
  const slot = JSON.parse(await slotB());
  check(!hits(JSON.stringify(slot), SECRET().concat(POINT)).length && T.pairs(slot.messages.concat({ role: 'user', content: [text('x')] })).length === 0, 'its slot holds no secret, and every call in it has its result');
  await project(p, 'Back in the setup');
  check(!isBlind(m.bodies[m.bodies.length - 1]) && /What do you see/.test(m.raw[m.raw.length - 1]), 'the project conversation goes on where it was');

  /* ---------- 5. back and forward, reload, start page ---------- */
  await p.goBack().catch(() => {}); await sleep(500);
  console.log('   --   after Back: ' + await at(p));
  n = m.bodies.length; const k1 = (await at(p)).split(' ')[1]; await everything(p, OWN);
  check(m.bodies.slice(n).every((b) => isBlind(b) === (k1 === 'blind')), 'after Back the conversation follows the place (' + k1 + ')');
  await p.reload(); await sleep(500);
  check(await at(p) === 'start project' && /place":"start"/.test(JSON.stringify(await E(p, 'PV.assist.state("project")'))) && Object.keys(await E(p, 'PV.assist.state("project")')).join() === 'page,place,note,controls,work_folder' && /^none yet/.test(await E(p, 'PV.assist.state("project").work_folder')), 'after a reload: the start page, of which only the place is told, not the saved sessions');

  /* ---------- 6. the interpreter: project file, then the setup and the labelling ---------- */
  await p.click('#pathCoord'); await sleep(200); await file(p, '#rfile', 'image.tif'); await W(p, 'PV.state.R');
  await step(p, 1); for (const [i, r1] of ['Blue', 'Green', 'Red', 'NIR'].entries()) await p.select('select.role[data-i="' + i + '"]', r1);
  await step(p, 2); await file(p, '#pfile', F.full); await W(p, 'PV.state.built'); await E(p, (c) => { Object.assign(PV.state, { classes: c.map((name, i) => ({ name, key: String(i + 1) })), seed: 4711 }); }, CLASSES);
  await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5); await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"');
  fs.writeFileSync(DIR + '/a_project.json', JSON.stringify(await E(p, 'PV._test.projectObject()')));
  /* the same project with the points file for interpreters, as the small file of Share */
  await step(p, 2); await file(p, '#pfile', F.interp); await W(p, 'PV.state.P && PV.state.P.name === ' + JSON.stringify(F.interp) + ' && PV.state.built'); await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5); await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"'); await sleep(200);
  await p.click('#pshare'); await W(p, 'document.getElementById("shFile")', 20000); await catchFiles(p); await p.click('#shFile'); await W(p, 'Object.keys(window.__dl).length', 10000);
  const LINK = await E(p, 'PV.share.code(JSON.parse(Object.values(window.__dl)[0]))');
  await p.goto(T.url('index.html')); await sleep(300);
  await file(p, '#projFile', 'a_project.json'); await W(p, 'document.querySelector("#s-setup.on")'); await sleep(200);
  check(await at(p) === 'label/1 blind', 'a project file opened as interpreter: the setup is a blind place, with the project conversation still in the tab');
  if (await p.$eval('#aiDrawer', (d) => d.hidden)) await p.click('#aiBtn');
  await W(p, 'PV.ai.connected()', 15000); await sleep(100);
  n = m.bodies.length; await everything(p, OWN); await file(p, '#rfile', 'image.tif'); await W(p, 'PV.state.R'); await step(p, 2); await file(p, '#pfile', F.full); await W(p, 'PV.state.built');
  r = await everything(p, OWN); const si = JSON.parse(r.res[0].content);
  check(si.role === 'interpreter' && si.lines_not_shown > 0 && si.data.extra_columns >= 1 && !('raster' in si.data), 'setup of the interpreter: "' + si.data.extra_columns + ' extra columns" without a name, ' + si.lines_not_shown + ' lines of the checks counted but not shown');
  clean(n, 'the setup of the interpreter');
  await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await step(p, 5); await E(p, 'PV.state.interp = "interp-02"'); await step(p, 5);
  await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"');
  n = m.bodies.length; m.plan.push({ blocks: [use('go_to', { place: 'label/points' })] }, { blocks: [text('Good luck.')] }); await T.ask(p, 'Start', false);
  await W(p, 'document.querySelector("#acLog [data-acok]")', 20000); check(await at(p) === 'label/6 blind', 'go_to label/points asks first: "' + (await E(p, 'document.querySelector("#acLog .acc b").innerText')) + '"');
  await T.yes(p); await T.idle(p); await sleep(300);
  check(await at(p) === 'label/points blind' && m.bodies.length === n + 2, 'after the click labelling starts and the same conversation goes on');
  await everything(p, OWN); clean(n, 'labelling as interpreter');

  /* ---------- 7. a share link in the same tab ---------- */
  await p.goto('about:blank'); await p.goto(T.url('index.html') + '#share=' + LINK); await sleep(800);
  const pl7 = await at(p); console.log('   --   the link opens: ' + pl7);
  if (await p.$eval('#aiDrawer', (d) => d.hidden)) await p.click('#aiBtn');
  await W(p, 'PV.ai.connected()', 15000);
  n = m.bodies.length; await everything(p, OWN);
  if (/join/.test(pl7)) { check(pl7 === 'label/join blind', 'a share link: the screen of the shared project is a blind place'); clean(n, 'a shared project'); } else check(false, 'the share link did not open the screen of the shared project');

  /* ---------- 8. the comparison, Resolve disagreements, and back ---------- */
  const lab = (who, f) => 'point_id,label,confidence,timestamp_utc,interpreter_id,order,note,x,y,crs\n' + pts.filter((q) => !+(q.backup || 0)).map((q, i) => [q.point_id, f(q, i), 'high', '2026-12-20T10:00:00.000Z', who, i + 1, NOTE, q.x, q.y, 'EPSG:32635'].join(',')).join('\n') + '\n';
  const names3 = Object.keys(NAMES), codeOf = (q) => names3.findIndex((c) => Object.values(q).includes(c)), truth = (q) => ['Alpha', 'Beta', LABEL][Math.max(0, codeOf(q))];
  fs.writeFileSync(DIR + '/one_labels.csv', lab('interp-01', (q, i) => (i % 7 === 3 ? 'Alpha' : truth(q)))); fs.writeFileSync(DIR + '/two_labels.csv', lab(OTHER, (q, i) => (i % 5 === 2 ? 'Beta' : truth(q))));
  await p.goto(T.url('compare.html')); await sleep(300);
  if (await p.$eval('#aiDrawer', (d) => d.hidden)) await p.click('#aiBtn');
  await W(p, 'PV.ai.connected()', 15000);
  await file(p, '#mfile', 'ground.tif'); await W(p, 'PV.cmpState.map');
  await step(p, 1); await file(p, '#lfile', 'one_labels.csv', 'two_labels.csv', F.rec, F.full); await W(p, 'PV.cmpState.labels.length === 2 && PV.cmpState.sampling'); await sleep(300);
  await step(p, 2); await W(p, 'PV.cmpState.sample.state === "done"'); await step(p, 3); await sleep(300); if (await p.$('#recnames')) await p.click('#recnames');
  for (const [i, c] of names3.entries()) await p.select('[data-map="' + c + '"]', ['Alpha', 'Beta', LABEL][i]).catch(() => {});
  await p.click('#confirmMap'); await sleep(200); await step(p, 4); await p.click('#dstrat'); await sleep(200); await step(p, 5); await W(p, 'PV.cmpState.html'); await sleep(300);
  n = m.bodies.length; await project(p, 'What is the result?');
  const rawC = m.raw[m.raw.length - 1], rep = JSON.parse(m.bodies[m.bodies.length - 1].messages.slice(-1)[0].content[0].content).data.report;
  ACC = rep.interpreters.flatMap((x) => [x.overall_accuracy.percent].concat(x.overall_accuracy.interval_95)).filter((x) => String(x).includes('.')).map(String);
  check(ACC.length >= 3 && ACC.every((a) => rawC.includes(a)) && rawC.includes(OTHER) && rawC.includes('ZZMAP_oak') && rawC.includes(LABEL), 'positive control: the project conversation holds the accuracy (' + ACC.join(', ') + '), the interpreters and the map classes');
  await step(p, 1); await W(p, 'document.querySelector("[data-resolve]")'); await p.click('[data-resolve]'); await W(p, 'document.querySelector("#s-resolve.on")'); await sleep(200);
  check(await at(p) === 'compare/disagreements blind' && /separate conversation/.test(await T.log(p)), 'Resolve disagreements is a blind place');
  n = m.bodies.length; r = await everything(p, []);
  check(r.res.slice(-PLACES.length).every((x) => x.is_error) && JSON.parse(r.res[0].content).data.points_left_to_decide > 0, 'from there no place can be opened, and only the number of points left is told');
  clean(n, 'Resolve disagreements');
  await p.click('#rsBack'); await sleep(300); check(await at(p) === 'compare/2 project', 'back to the comparison: the project conversation');
  await p.goto(T.url('index.html')); await sleep(300); await file(p, '#projFile', 'a_project.json'); await W(p, 'document.querySelector("#s-setup.on")'); await sleep(200);
  if (await p.$eval('#aiDrawer', (d) => d.hidden)) await p.click('#aiBtn'); await W(p, 'PV.ai.connected()', 15000);
  n = m.bodies.length; await everything(p, OWN); clean(n, 'labelling again after the comparison was read');

  const wrongCard = [...new Set(cards)].filter((c) => !/^(Raster: choose|Points: choose|Labels exported earlier: choose|Start labelling|Download all \(\d files\)\?|Save: (Labels|Project record|Download decided|Download decisions)|Go back to the comparison\?|Raster of the project, or its project file: choose|Load the image of the project|Download the image of the project|Use the decided labels in this comparison\?)/.test(c));
  check(walks >= 9 && HIDDEN.size > 100 && !hidden.length, 'the actions: in ' + walks + ' walks none of the ' + HIDDEN.size + ' controls of the project exists for fields, buttons, files or a button in the conversation' + (hidden.length ? '. NOT SO: ' + hidden.slice(0, 5).join(' | ') : ''));
  check(cards.length > 0 && !wrongCard.length, cards.length + ' cards opened, only for controls of the labelling: ' + [...new Set(cards)].join(' | '));

  /* ---------- 9. fields and lines that are added later are left out ---------- */
  const unit = await E(p, () => {
    const real = PV._ai.checks, data = PV.assistPages.blindData;
    PV._ai.checks = () => real().concat([{ g: 'Points', st: 'fail', t: 'Stratum ZZNEW has no point', d: 'ZZNEW 12' }, { g: 'Points', st: 'warn', t: '3 rows without coordinates', d: 'ZZNEW_1, ZZNEW_2' }]);
    PV.assistPages.blindData = (x) => Object.assign(data(x), { stratum: 'ZZNEW', map_class: { P1: 'ZZNEW' }, points: 'ZZNEW', classes: [{ name: 'Alpha', share: 'ZZNEW' }] });
    const s = JSON.stringify([PV.assist.state('blind'), PV.assist.checks('blind')]), h = PV.assist.state('blind').lines_not_shown;
    PV._ai.checks = real; PV.assistPages.blindData = data;
    return { s, more: h - PV.assist.state('blind').lines_not_shown, wrong: PV.assist.state('project'), clean: PV.assist.clean('a\u202eb\u0007c' + 'x'.repeat(300)) };
  });
  check(!unit.s.includes('ZZNEW') && unit.more === 1 && /3 rows without coordinates/.test(unit.s), 'a new field, a field of another type, a new line of the checks and the detail of a known line are not told; the new line is only counted');
  check(unit.wrong === null, 'in a blind place there is no state for the project conversation');
  check(unit.clean.length === 120 && /^a b c/.test(unit.clean), 'text of files: control characters and direction marks go, and it is cut at 120 characters');

  /* ---------- 10. all bodies ---------- */
  const B = blindSince(0), P = m.bodies.map((b, i) => [b, m.raw[i]]).filter(([b]) => !isBlind(b));
  const hb = [...new Set(B.flatMap(([, x]) => hits(x, SECRET().concat(POINT))))], hp = [...new Set(P.flatMap(([, x]) => hits(x, POINT.concat([NOTE]))))];
  check(B.length > 20 && !hb.length, 'all ' + B.length + ' requests of the labelling conversation: none of ' + (SECRET().length + POINT.length) + ' secrets' + (hb.length ? ' FOUND ' + hb.slice(0, 5) : ''));
  check(P.length > 8 && !hp.length, 'all ' + P.length + ' requests of the project conversation: no point id, no coordinate, no note' + (hp.length ? ' FOUND ' + hp.slice(0, 5) : ''));
  /* the trace of what the user did (js/assist_trace.js): in the labelling conversation only fixed words, ids of controls it may see and its places */
  const lines = (L) => L.flatMap(([b]) => b.messages.flatMap((x) => x.content).filter((x) => x.type === 'tool_result' && typeof x.content === 'string' && /"user_did"/.test(x.content)).flatMap((x) => JSON.parse(x.content).user_did || [])), tb = [...new Set(lines(B))], tp = [...new Set(lines(P))];
  const own = new Set(TB.filter((e) => e.see !== 'project').map((e) => e.id)), okLine = (t) => { const w = /^(?:pressed|set|chose \S+(?: files?)? for) ([\w.]+) "[^"]*"(?:, which the browser saw as empty)?(?: \(\d+ times\))?$/.exec(t); return w ? own.has(w[1]) : /^(opened (label\/\w+|compare\/disagreements)|(opened|went back or forward to|loaded) the page "[^"]+"( again \(files and areas that were open are closed\); now)?,? at [\w/]+|(changed the zoom of an image level|changed the view of a column to [\w ().-]+|went back to the views and zoom of the project)( \(\d+ times\))?)$/.test(t); };
  check(tb.length > 2 && tb.every(okLine), 'the trace in the labelling conversation holds fixed words only: ' + tb.join(' | ').slice(0, 300) + (tb.every(okLine) ? '' : ' NOT SO: ' + tb.filter((t) => !okLine(t)).join(' | ')));
  check(tp.some((t) => /chose a file for map\.file/.test(t)) && !hits(tp.join('\n'), POINT.concat([NOTE, F.full, F.interp])).length, 'and in the project conversation no name of a file, no point: ' + tp.length + ' lines');
  const texts = (k) => [...new Set((k ? B : P).map(([b]) => JSON.stringify([b.system, b.tools])))];
  check(texts(true).length === 1 && texts(false).length === 1 && texts(true)[0] !== texts(false)[0], 'each conversation has one system text and one tool list, never those of the other');
  const bad = m.bodies.flatMap((b) => T.pairs(b.messages)); check(!bad.length, 'in every body each call has exactly one result' + (bad.length ? ': ' + bad[0] : ''));
  check(!m.raw.some((x) => x.includes(T.KEY)) && !m.say.some((x) => x.includes(T.KEY)), 'the key is in no body and in no message of the console');
  check(!m.errs.length && !m.other.length, 'no JavaScript error and no request to another address' + (m.errs.concat(m.other).length ? ': ' + m.errs.concat(m.other).slice(0, 3).join(' | ') : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
