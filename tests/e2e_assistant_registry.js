// Point Verification: every control of the three pages is known to the assistant's tables, or on the list of those that are not for it. AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_registry.js      (needs puppeteer-core and Edge or Chrome)
// The three pages are walked step by step, empty and with the demo data, with their panels open. A control that is neither in a
// table of js/assist_pages.js nor in its list NOT_FOR fails the test, so that a new button is not forgotten. An entry of a
// table that is never on screen must say when it is ("when"). The label of an entry holds the words that the page shows on
// that control, so that the assistant names what the user can find. No request leaves the page.
const T = require('./assistant_mock.js');
const { E, W, sleep } = T, DEMO = T.DEMO;
const C = T.counter(), check = C.check;

(async () => {
  const browser = await T.launch({ width: 1500, height: 1000 }), m = T.mock();
  const open = async (f) => { const p = await m.attach(await browser.newPage()); await p.evaluateOnNewDocument(() => { try { localStorage.setItem('pv1:basemap', 'none'); } catch (e) { /* none */ } }); await p.goto(T.url(f)); await sleep(150); return p; };
  const step = async (p, i) => { await p.click('#stepList [data-step="' + i + '"]'); await sleep(250); };
  const file = async (p, sel, ...f) => (await p.$(sel)).uploadFile(...f.map((x) => DEMO + '/' + x));
  const seen = {}, unknown = {}, off = [], names = {};
  /* what is on screen now: the entries found, and the controls nobody knows */
  async function look(p, what) {
    const r = await E(p, () => {
      const pl = PV.assist.place(), found = PV.assist.find(pl), known = new Set(found.flatMap((f) => f.els)), not = PV.assistPages.NOT_FOR.map((x) => x[0]).join(', ');
      const shown = (e) => e.type === 'file' || e.getClientRects().length > 0;
      const ctl = [...document.querySelectorAll('main .screen.on :is(button, input, select, textarea, a[href], [role="button"], [contenteditable="true"])')].filter(shown);
      const bad = ctl.filter((e) => !known.has(e) && !known.has(e.control) && !e.closest(not)).map((e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.attributes].filter((a) => /^(data-|name|class|type)/.test(a.name)).map((a) => '[' + a.name + '=' + a.value.slice(0, 30) + ']').join('') + ' "' + (e.textContent || '').trim().slice(0, 30) + '"');
      const both = found.filter((f) => f.id !== 'project.file' && f.els.some((e) => e.closest(not)))      /* that one stands inside a card of the start page */
       .map((f) => f.id);
      /* the words on a control: of its button, its label (without the list in it) or its aria-label. Radio buttons have one label each and the group none */
      const flat = (s) => (s || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}%]+/gu, ' ').trim().split(' ').filter((w) => w && !/^\d+$/.test(w)), sub = (a, b) => a.length > 0 && a.every((w) => b.includes(w));
      const textOf = (e) => { const c = e.cloneNode(true); c.querySelectorAll('select, .ibtn, .muted').forEach((x) => x.remove()); return c.textContent; };
      const odd = found.filter((f) => PV.assist.shown(f) && f.els[0].type !== 'radio').map((f) => { const e = f.els[0], l = e.closest('label') || (e.id && document.querySelector('label[for="' + e.id + '"]')), says = (f.entry.kind === 'press' ? [textOf(e), e.getAttribute('aria-label')] : [l && textOf(l), l && l.textContent, e.getAttribute('aria-label')]).map(flat).filter((w) => w.length), L = flat((f.key !== '' && e.getAttribute('aria-label')) || f.entry.label); return { id: f.entry.id, ok: !says.length || says.some((s) => sub(s, L) || sub(L, s)), t: f.entry.step + ' ' + f.entry.id + ' "' + f.entry.label + '" / "' + says.map((s) => s.join(' ').slice(0, 60)).join('" / "') + '"' }; });
      return { odd, pl, ids: [...new Set(found.map((f) => f.entry.id))], bad, both, n: ctl.length, st: !!(PV.assist.state('project') || PV.assist.state('blind')) };
    });
    r.ids.forEach((i) => { seen[i] = 1; }); r.odd.forEach((o) => { if (o.ok) names[o.id] = ''; else if (names[o.id] !== '') names[o.id] = o.t; });      // a button may say something else later (Draw again)
    r.bad.forEach((b) => { (unknown[b] = unknown[b] || []).push(what); }); if (r.both.length) off.push(what + ': ' + r.both.join(', '));
    if (!r.st) off.push(what + ': no state');
    console.log('   --   ' + what + ' (' + r.pl + '): ' + r.n + ' controls, ' + r.ids.length + ' entries' + (r.bad.length ? ', NOT KNOWN: ' + r.bad.join(' | ') : ''));
  }
  const all = async (p, what, to) => { for (let i = 0; i < 6; i++) { if (to && !to(i)) continue; await step(p, i); await look(p, what + ', step ' + (i + 1)); } };
  const press = async (p, sel) => { if (await p.$(sel)) { await p.click(sel); await sleep(300); return true; } console.log('   --   not there: ' + sel); return false; };

  /* ---------- Design a sample ---------- */
  let p = await open('sample.html'); await all(p, 'sample, empty');
  await step(p, 0); if (await press(p, '#lcOpen')) { await look(p, 'sample, ready maps'); await p.select('#lcSrc', await E(p, 'document.querySelector("#lcSrc").options[0].value')).catch(() => {}); for (const v of await E(p, '[...document.querySelectorAll(\'input[name="lcArea"]\')].map((x) => x.value)')) { await p.click('input[name="lcArea"][value="' + v + '"]').catch(() => {}); await sleep(200); await look(p, 'sample, ready maps, area ' + v); } await press(p, '#lcClose'); }
  await file(p, '#mfile', 'worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.smpState.areaState === "done"'); await all(p, 'sample, map open');
  await step(p, 0); if (await press(p, '[data-chg="m1"]')) await look(p, 'sample, change of the system');
  await step(p, 1); if (await press(p, '#adOpen')) { await look(p, 'sample, drawing'); await press(p, '#adClose'); }
  await file(p, '#afile', 'aoi_demo.geojson'); await W(p, 'PV.smpState.aoi && PV.smpState.areaState === "done"'); await look(p, 'sample, area open');
  await step(p, 3); for (const v of await E(p, '[...document.querySelectorAll(\'input[name="dtype"]\')].map((x) => x.value)')) { await p.click('input[name="dtype"][value="' + v + '"]'); await sleep(200); await look(p, 'sample, design ' + v); }
  await p.click('input[name="dtype"]'); await sleep(200); for (const v of await E(p, '[...document.querySelectorAll("#alloc option")].map((x) => x.value)')) { await p.select('#alloc', v); await sleep(200); await look(p, 'sample, allocation ' + v); }
  await step(p, 4); for (const v of ['number', 'percent']) { await p.click('input[name="cspm"][value="' + v + '"]').catch(() => {}); await sleep(150); await look(p, 'sample, spare points by ' + v); }
  await step(p, 5); await p.click('#draw'); await W(p, '/done|error/.test(PV.smpState.draw.state)'); if (await p.$('#sfew')) { await look(p, 'sample, too few places'); await p.click('#sfew'); } await W(p, 'PV._smp.exportReady()'); await look(p, 'sample, drawn'); await p.close();
  p = await open('sample.html'); await file(p, '#mfile', 'worldcover_demo.gpkg'); await W(p, 'PV.smpState.areaState === "done"'); await all(p, 'sample, polygon map', (i) => i < 3); await p.close();

  /* ---------- Label points ---------- */
  p = await open('index.html'); await look(p, 'start page'); await press(p, '#pathCoord'); await all(p, 'label, empty');
  await step(p, 0); if (await press(p, '#stacOpen')) {
    await look(p, 'label, Find imagery'); T.imagery(m, [{ day: '2025-10-10', west: 25.8, south: 38.7, east: 27.2, north: 39.8 }, { day: '2025-10-05', west: 25.8, south: 38.7, east: 26.53, north: 39.8 }, { day: '2025-10-03', west: 25.8, south: 38.7, east: 26.6, north: 39.8 }]);
    await E(p, 'PV.stacState.box = [26.4, 39.0, 26.7, 39.2]; PV.stacpanel._paint()'); await press(p, '#stacFind'); await W(p, 'PV.stacState.stage === 2'); await look(p, 'label, the images found'); await press(p, '#stacPart'); await look(p, 'label, also those of a part');
    await press(p, '.scard'); await look(p, 'label, one image'); m.route = null; await press(p, '#stacClose');
  }
  await file(p, '#rfile', 'sentinel2_l2a_lesvos_demo.tif'); await W(p, 'PV.state.R'); await step(p, 0); await look(p, 'label, raster open');
  if (await press(p, '[data-chg="r"]')) await look(p, 'label, change of the system'); if (await press(p, '#elvOpen')) { await look(p, 'label, Add elevation'); await press(p, '#elvClose'); }
  await step(p, 2); await file(p, '#pfile', 'points_demo_wgs84.geojson'); await W(p, 'PV.state.built'); await step(p, 4); await file(p, '#cfile', 'classes_demo.json'); await sleep(300);
  await step(p, 3); await W(p, 'PV.state.check.state === "done"'); await all(p, 'label, all open'); await step(p, 5); await W(p, 'PV.state.stretch && PV.state.stretchState !== "running"'); await look(p, 'label, ready');
  if (await press(p, '#pshare')) { await sleep(500); await look(p, 'label, Share'); }
  await E(p, 'PV.state.interp = "interp-01"'); await step(p, 4); await step(p, 5); await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && document.querySelectorAll("#rows canvas").length'); await sleep(300); await look(p, 'labelling'); await p.keyboard.press('1'); await sleep(400);
  await E(p, 'PV.go("done")'); await sleep(200); await look(p, 'export');
  await p.reload(); await W(p, 'document.querySelector("#resume .rcard [data-resume]")'); await sleep(200); await look(p, 'start page, with saved labels'); await press(p, '#resume .rcard [data-resume]'); await look(p, 'label, saved labels continued'); await p.close();

  /* ---------- Compare and report ---------- */
  p = await open('compare.html'); await all(p, 'compare, empty'); await step(p, 0); await file(p, '#mfile', 'worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.cmpState.map');
  await step(p, 1); await file(p, '#lfile', 'synthetic_labels_interp-A.csv', 'synthetic_record_interp-A.json', 'synthetic_labels_interp-B.csv', 'synthetic_record_interp-B.json'); await W(p, 'PV.cmpState.labels.length === 2 && PV.cmpState.records.length === 2'); await sleep(200);
  await step(p, 2); await W(p, 'PV.cmpState.sample.state === "done"'); await all(p, 'compare, files open', (i) => i < 5);
  await step(p, 1); if (await press(p, '[data-chg="p2"]')) await look(p, 'compare, change of the system');
  await step(p, 3); await press(p, '#confirmMap'); await look(p, 'compare, mapping confirmed'); await step(p, 4); for (const id of ['#dsrs', '#dstrat']) { await press(p, id); await sleep(300); await look(p, 'compare, design ' + id); }
  for (const v of await E(p, '[...document.querySelectorAll(\'input[name="asrc"]\')].map((x) => x.value)')) { await p.click('input[name="asrc"][value="' + v + '"]').catch(() => {}); await sleep(200); await look(p, 'compare, areas ' + v); }
  await press(p, 'input[name="asrc"]'); await press(p, '#dsrs'); await step(p, 5); await W(p, 'PV.cmpState.html'); await sleep(300); await look(p, 'compare, report');
  await E(p, 'PV.aiJudge.open()'); await sleep(300); await look(p, 'Resolve disagreements');

  /* ---------- the tables themselves ---------- */
  const t = await E(p, () => { const A = PV.assistPages, all = Object.entries(A.TABLE).flatMap(([pg, l]) => l.map((e) => ({ pg, id: e.id, step: e.step, kind: e.kind, label: e.label, cls: typeof e.cls === 'function' ? 'fn' : e.cls, see: e.see, info: e.info || '', help: !e.info || !!PV.help.TEXTS[e.info], when: e.when || '', says: typeof e.says }))); return { all, not: A.NOT_FOR, text: JSON.stringify([all, A.NOT_FOR, A.PLACES, PV.assist.systemText('project'), PV.assist.systemText('blind'), PV.assist.tools('project'), PV.assist.tools('blind')]) }; });
  const bad = Object.entries(unknown).map(([k, v]) => k + ' (' + v[0] + ')');
  check(!bad.length, 'every control on ' + 'the three pages is in a table or on the list of those not for the assistant' + (bad.length ? ': ' + bad.length + ' are not. ' + bad.slice(0, 40).join(' | ') : ''));
  check(!off.length, 'no control is in both, and every place has a state' + (off.length ? ': ' + off.join(' | ') : ''));
  const later = { 'design.measure': 'it says Measure again here, because the areas are measured by then', 'image.pick': 'the words are the date and the clouds of an image', 'image.band': 'the words are the name of a band, which the assistant gets too' }, named = Object.keys(names).filter((id) => names[id] && !later[id]).map((id) => names[id]); check(!named.length, 'the label of every entry on screen holds the words that the page shows there' + (named.length ? ': ' + named.length + ' do not. ' + named.join(' | ') : ''));
  const never = t.all.filter((e) => !seen[e.id]), noWhen = never.filter((e) => !e.when);
  check(!noWhen.length, (t.all.length - never.length) + ' of ' + t.all.length + ' entries were on screen; the others say when they are' + (noWhen.length ? '. WITHOUT: ' + noWhen.map((e) => e.id).join(', ') : ''));
  console.log('   --   never on screen here: ' + never.map((e) => e.id + ' (' + e.when + ')').join(', '));
  const ids = t.all.map((e) => e.pg + ':' + e.id), dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  const odd = t.all.filter((e) => !(e.label && (/^((sample|label|compare)\/[1-6]|label\/export|compare\/disagreements)$/.test(e.step) && e.step.startsWith(e.pg) || (e.step === 'start' && e.pg === 'label')) && /^(field|press|file)$/.test(e.kind) && /^(now|ask|person|fn)$/.test(e.cls) && /^(project|blind|both)$/.test(e.see) && e.help)).map((e) => JSON.stringify(e));
  check(!dup.length && !odd.length, 'every entry has one id, a step, a kind, a label, who acts, who may see it, and a help text that exists' + (dup.length ? ': twice ' + dup.join(', ') : '') + (odd.length ? ': ' + odd.slice(0, 5).join(' ') : ''));
  check(t.all.filter((e) => e.cls === 'ask').every((e) => e.says === 'function'), 'every entry that asks first can say what it will do' + ': ' + t.all.filter((e) => e.cls === 'ask' && e.says !== 'function').map((e) => e.id).join(', '));
  check(!/[\u2013\u2014]/.test(t.text) && t.not.every((x) => x.length === 2 && x[1]), 'no dash is used as a pause in the texts for the model, and every control left out has its reason');
  check(!m.heads.length && !m.errs.length, 'without a key nothing was sent to Anthropic, and there was no JavaScript error' + (m.errs.length ? ': ' + m.errs.slice(0, 3).join(' | ') : '')); if (m.other.length) console.log('   --   other addresses asked for (refused): ' + [...new Set(m.other.map((u) => new URL(u).host))].join(', '));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
