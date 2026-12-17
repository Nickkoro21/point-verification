// Point Verification: the ten fixes of 0.4.2, found by the real AI pilot of 0.4.0 (mocked Anthropic API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_ai_pilot_fixes.js      (needs puppeteer-core and Edge or Chrome)
// 1. The effort chosen after another model is kept. 2. Two runs of one AI interpreter id get a running number in Compare,
// each with its own record. 3. A coordinator's own project file opens again for the coordinator; anyone else's file for an
// interpreter. 6. The cost estimates against the costs measured in the pilot. 7. The assistant gets the money of the panel
// afresh with every question, with a clear name for the cap per run. 10. Six views fit the labelling page of a laptop.
// Findings 4, 5 and 10 (composite) are checked in e2e_composite.js, 8 in e2e_ai.js and 9 in e2e_compare.js.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', DIR = ROOT + '/tests/_shots/ai_pilot_fixes';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RAS = DEMO + '/sentinel2_l2a_lesvos_demo.tif', PTS = DIR + '/points.csv', CLS = DEMO + '/classes_demo.json';
const KEY = 'sk-ant-test-good-0123456789abcdef';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
fs.mkdirSync(DIR, { recursive: true });
/* 30 demo points that say their coordinate system */
fs.writeFileSync(PTS, 'point_id,x,y,crs\n' + fs.readFileSync(DEMO + '/points_demo_utm.csv', 'utf8').trim().split(/\r?\n/).slice(1, 31).map((l) => { const c = l.split(','); return [c[0], c[1], c[2], 'EPSG:32635'].join(','); }).join('\n') + '\n');

/* ---------- 6. the estimate against the pilot of 17/12/2026 (numbers from its run summaries and traces) ---------- */
/* each run: 50 points (19 for the second look), the fixed prefix the page counted, the tokens of one point (image 2460 + 90),
   and the cost Anthropic billed (the sum of the usage of every answer) */
const PILOT = [
  { run: 'Opus medium, drone image', model: 'claude-opus-5-5', effort: 'medium', n: 50, prefix: 1849, usd: 0.66684, old: '$0.68' },
  { run: 'Opus medium, drone image again', model: 'claude-opus-5-5', effort: 'medium', n: 50, prefix: 1849, usd: 0.67052, old: '$0.68' },
  { run: 'Opus medium, drone image with SWIR', model: 'claude-opus-5-5', effort: 'medium', n: 50, prefix: 1858, usd: 0.684763, old: '$0.68' },
  { run: 'Sonnet medium, drone image', model: 'claude-sonnet-5-5', effort: 'medium', n: 50, prefix: 1849, usd: 0.311065, old: '$0.38' },
  { run: 'Haiku medium, drone image', model: 'claude-haiku-5-5', effort: 'medium', n: 50, prefix: 1849, usd: 0.021393, old: '$0.02' },
  { run: 'Opus high, second look', model: 'claude-opus-5-5', effort: 'high', n: 19, prefix: 1849, usd: 0.308111, old: '$0.30' }
];
/* the review of 0.4.2 (17/12/2026), 10 to 20 points a run on the same drone image. warm: the run found its prefix already in
   the cache of an earlier run (no cache write), so the cost of a first run is the bill plus that write (1837 tokens) */
const REVIEW = [
  { run: 'Opus low', model: 'claude-opus-5-5', effort: 'low', n: 10, prefix: 1849, usd: 0.129292, old: '+6.4 %' },
  { run: 'Sonnet low', model: 'claude-sonnet-5-5', effort: 'low', n: 10, prefix: 1849, usd: 0.061362, warm: true, old: '+6.2 %' },
  { run: 'Sonnet medium', model: 'claude-sonnet-5-5', effort: 'medium', n: 20, prefix: 1849, usd: 0.127049, old: '+3.1 %' },
  { run: 'Sonnet high (its default)', model: 'claude-sonnet-5-5', effort: 'high', n: 15, prefix: 1849, usd: 0.09236, warm: true, old: '+21.8 %' },
  { run: 'Haiku low', model: 'claude-haiku-5-5', effort: 'low', n: 10, prefix: 1849, usd: 0.00329, warm: true, old: '+27.5 %' },
  { run: 'Haiku medium', model: 'claude-haiku-5-5', effort: 'medium', n: 10, prefix: 1849, usd: 0.004583, old: '+2.2 %' },
  { run: 'Haiku medium, with SWIR', model: 'claude-haiku-5-5', effort: 'medium', n: 10, prefix: 1997, usd: 0.004494, old: '+5.0 %' },
  { run: 'Haiku high', model: 'claude-haiku-5-5', effort: 'high', n: 10, prefix: 1849, usd: 0.004914, warm: true, old: '+28.9 %' }
];
function aiCore(stored) {
  const ls = new Map(), ss = new Map();
  if (stored) ls.set('pv1:aiset', JSON.stringify(stored));
  const store = (m) => ({ getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) });
  const box = { console, setTimeout, performance: { now: () => 0 }, location: { pathname: '/index.html' }, localStorage: store(ls), sessionStorage: store(ss), fetch: async () => { throw new Error('no network in this test'); } };
  box.window = box;
  vm.createContext(box);
  vm.runInContext(fs.readFileSync(ROOT + '/js/ai.js', 'utf8'), box);
  return { AI: box.PV.ai, ls };
}
function estimates() {
  const { AI } = aiCore();
  const out = PILOT.map((r) => { const e = AI.estimate({ model: r.model, n: r.n, prefix: r.prefix, perPoint: 2550, out: AI.outEstimate(r.model, r.effort) }); return Object.assign({ est: e.usd, upTo: e.upTo, over: e.usd / r.usd - 1 }, r); });
  out.forEach((r) => console.log('         ' + r.run.padEnd(36) + ' measured $' + r.usd.toFixed(4) + '  estimate $' + r.est.toFixed(4) + ' (' + (r.over >= 0 ? '+' : '') + (100 * r.over).toFixed(1) + ' %), shown ' + AI.money(r.est) + ' (0.4.1 showed ' + r.old + ')'));
  check(out.every((r) => r.over >= -0.025 && r.over <= 0.08), 'the estimates of the six pilot runs are within -2.5 % and +8 % of what Anthropic billed (0.4.1: Sonnet medium +22 %)');
  const son = out.find((r) => /Sonnet/.test(r.run));
  check(AI.outEstimate('claude-sonnet-5-5', 'medium') === 85 && son.over < 0.05, 'Sonnet medium: 85 output tokens a point as measured (0.4.1 assumed 150); the estimate is ' + (100 * son.over).toFixed(1) + ' % high');
  check(out.every((r) => r.upTo >= r.usd), 'every "up to" covers the cost that was billed');
  const rv = REVIEW.map((r) => {
    const m = AI.model(r.model), cold = r.usd + (r.warm ? (1837 * (m.cw - m.cr)) / 1e6 : 0);
    const e = AI.estimate({ model: r.model, n: r.n, prefix: r.prefix, perPoint: 2550, out: AI.outEstimate(r.model, r.effort) });
    return Object.assign({ est: e.usd, upTo: e.upTo, cold, over: e.usd / cold - 1 }, r);
  });
  rv.forEach((r) => console.log('         review: ' + r.run.padEnd(28) + ' first-run cost $' + r.cold.toFixed(4) + '  estimate $' + r.est.toFixed(4) + ' (' + (r.over >= 0 ? '+' : '') + (100 * r.over).toFixed(1) + ' %; the build that was reviewed, against the bill: ' + r.old + ')'));
  check(rv.every((r) => r.over >= -0.025 && r.over <= 0.08 && r.upTo >= r.cold), 'the estimates of the eight review runs (every effort of Opus, Sonnet and Haiku) are within -2.5 % and +8 % of their cost, and "up to" covers it');
  const p = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'].map((m) => AI.EFFORTS.map((e) => AI.outEstimate(m, e)));
  check(p.every((a) => a[0] <= a[1] && a[1] <= a[2]) && p[0][1] === 135 && p[0][2] === 260 && p[2][1] === 320, 'output tokens a point by model and effort (low, medium, high): ' + p.map((a) => a.join('/')).join(', '));
  /* finding 7: the cap per run has a clear name in storage; the field of 0.4.1 is still read */
  const old = aiCore({ model: 'claude-sonnet-5-5', effort: 'medium', cap: 0.7, image: 'standard' });
  old.AI.setSettings({ cap: 1.5 });
  const saved = JSON.parse(old.ls.get('pv1:aiset')), fresh = aiCore(saved);
  check(old.AI.settings.cap === 1.5 && saved.cap_per_run_usd === 1.5 && !('cap' in saved) && fresh.AI.settings.cap === 1.5 && aiCore({ cap: 0.7 }).AI.settings.cap === 0.7 && fresh.AI.effortOf() === 'medium',
    'the cap is stored as cap_per_run_usd; settings saved by 0.4.1 (cap: 0.7) are still read');
}

/* ---------- the mock of the Anthropic API inside the page: models, count_tokens, labels and the assistant's streams ---------- */
const CORS_H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-expose-headers': '*' };
const CH = { bodies: [], plan: [], n: 0 };
function chatReply(req, body) {
  CH.bodies.push(body);
  const plan = CH.plan.shift() || { blocks: [{ type: 'text', text: 'OK.' }] }, n = ++CH.n;
  const ev = [{ type: 'message_start', message: { id: 'msg_chat_' + n, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 900, output_tokens: 1, cache_read_input_tokens: n === 1 ? 0 : 1500, cache_creation_input_tokens: n === 1 ? 1500 : 0 } } }];
  plan.blocks.forEach((b, i) => {
    if (b.type === 'text') ev.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text } });
    else ev.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: 'toolu_' + n + '_' + i, name: b.name, input: {} } }, { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input || {}) } });
    ev.push({ type: 'content_block_stop', index: i });
  });
  ev.push({ type: 'message_delta', delta: { stop_reason: plan.blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 40 } }, { type: 'message_stop' });
  return req.respond({ status: 200, headers: Object.assign({}, CORS_H, { 'content-type': 'text/event-stream', 'request-id': 'req_chat_' + n }), body: ev.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join('') });
}
async function attachMock(page) {
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('https://api.anthropic.com')) return req.continue();
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS_H, body: '' });
    const json = (o) => req.respond({ status: 200, headers: Object.assign({}, CORS_H, { 'content-type': 'application/json', 'request-id': 'req_x' }), body: JSON.stringify(o) });
    if (/\/v1\/models/.test(u)) return json({ data: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'].map((id) => ({ id, type: 'model' })), has_more: false });
    if (/count_tokens/.test(u)) return json({ input_tokens: 1904 });
    const body = JSON.parse(req.postData() || '{}');
    if (body.stream) return chatReply(req, body);
    return json({ id: 'msg_x', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify({ label: 'Grassland', confidence: 'medium', reason: 'Mock.' }) }], stop_reason: 'end_turn', usage: { input_tokens: 2512, output_tokens: 70, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
  });
}

(async () => {
  console.log('--- 6. cost estimates against the pilot ---');
  estimates();

  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 }, timeout: 180000, protocolTimeout: 600000 });
  const errs = [];
  async function openPage(url) {
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push((url || 'index.html') + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push((url || 'index.html') + ' console: ' + m.text()); });
    await attachMock(p);
    await p.goto('file:///' + ROOT + '/' + (url || 'index.html'));
    await p.evaluate(() => { window.__dl = []; PV.download = (name, text) => window.__dl.push({ name, text }); });
    return p;
  }
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 100 });
  const E = (p, e, ...a) => p.evaluate(e, ...a);
  const step = async (p, i) => { await p.evaluate((k) => document.querySelector('#stepList [data-step="' + k + '"]').click(), i); await sleep(200); };
  const body = (p) => E(p, 'document.getElementById("aiBody").innerText');
  const setup = async (p) => {
    await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
    await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); await W(p, 'PV.state.built');
    await step(p, 3); await W(p, 'PV.state.check.state === "done"');
    await step(p, 4); await (await p.$('#cfile')).uploadFile(CLS); await sleep(300);
  };

  /* ---------- 1. the effort chosen after another model is kept ---------- */
  console.log('--- 1. model, then effort ---');
  let p = await openPage();
  await p.click('#pathCoord'); await sleep(200);
  await setup(p);
  await step(p, 5); await W(p, 'PV.state.stretchState === "done"');
  await p.click('#aiBtn'); await sleep(200);
  await p.type('#aiKey', KEY); await p.click('#aiConnect'); await W(p, 'PV.ai.connected()', 10000); await sleep(300);
  const pickModel = (id) => E(p, (v) => { const r = document.querySelector('input[name="aiModel"][value="' + v + '"]'); r.checked = true; r.dispatchEvent(new Event('change')); }, id);
  const pickEffort = (e) => p.select('#aiEffort', e);
  await p.click('#aiChange'); await sleep(150);
  await pickModel('claude-sonnet-5-5');
  const e0 = await E(p, '({ v: document.getElementById("aiEffort").value, opts: [...document.getElementById("aiEffort").options].map((o) => o.textContent) })');
  await pickEffort('medium'); await p.click('#aiDone'); await sleep(300);
  const s1 = await E(p, '({ e: PV.ai.effortOf(), set: PV.ai.settings.effort, model: PV.ai.settings.model, line: document.querySelector(".aiset span").innerText })');
  check(e0.v === 'high' && e0.opts.join(',') === 'Low,Medium,High (default)' && s1.model === 'claude-sonnet-5-5' && s1.e === 'medium' && s1.set === 'medium' && /Claude Sonnet 5\.5 · Medium effort/.test(s1.line),
    'Sonnet, then Medium: the effort stays medium ("' + s1.line + '"); 0.4.1 ran it at high');
  await W(p, '/Label with AI|Describe the classes/.test(document.getElementById("aiBody").innerText)', 60000);
  if (await E(p, '!!document.getElementById("aiGuideSkip")')) { await p.click('#aiGuideSkip'); await sleep(200); }
  await W(p, 'PV.aiInterp.state().id && /About \\$/.test(document.getElementById("aiBody").innerText)', 30000);
  const st1 = await E(p, '({ id: PV.aiInterp.state().id, effort: PV.aiInterp.params().effort })');
  check(st1.id === 'ai-sonnet-5-5-medium' && st1.effort === 'medium', 'the run and its estimate use medium: interpreter id ' + st1.id);
  await p.click('#aiChange'); await sleep(150);
  await pickEffort('low'); await pickModel('claude-opus-5-5');
  const e2 = await E(p, '({ v: document.getElementById("aiEffort").value, opts: [...document.getElementById("aiEffort").options].map((o) => o.textContent) })');
  await p.click('#aiDone'); await sleep(300);
  check(e2.v === 'low' && e2.opts.join(',') === 'Low,Medium (default),High' && await E(p, 'PV.ai.effortOf()') === 'low', 'Low, then Opus: the effort chosen first stays low; the list marks the default of Opus (' + e2.opts.join(', ') + ')');
  await p.click('#aiChange'); await sleep(150);
  await pickEffort('medium'); await p.click('#aiDone'); await sleep(300);
  check(await E(p, 'PV.ai.settings.effort === "" && PV.ai.effortOf() === "medium"'), 'the default effort of a model is not kept as a choice, so the next model starts at its own default');
  await p.screenshot({ path: DIR + '/1_effort.png' });
  /* an effort saved earlier (not chosen in this editor) is kept too when the model changes (review of 0.4.2) */
  const effortAfter = async (models) => { await p.click('#aiChange'); await sleep(150); for (const m of models) await pickModel(m); await p.click('#aiDone'); await sleep(300); return E(p, '({ e: PV.ai.effortOf(), m: PV.ai.settings.model })'); };
  await p.click('#aiChange'); await sleep(150); await pickModel('claude-sonnet-5-5'); await pickEffort('medium'); await p.click('#aiDone'); await sleep(300);
  const k1 = await effortAfter(['claude-opus-5-5', 'claude-sonnet-5-5']);
  check(k1.m === 'claude-sonnet-5-5' && k1.e === 'medium', 'saved Sonnet medium, then Opus and Sonnet again without touching the effort: still ' + k1.e);
  await p.click('#aiChange'); await sleep(150); await pickModel('claude-opus-5-5'); await pickEffort('low'); await p.click('#aiDone'); await sleep(300);
  const k2 = await effortAfter(['claude-haiku-5-5']);
  check(k2.m === 'claude-haiku-5-5' && k2.e === 'low', 'saved Opus low, then Haiku: still ' + k2.e);
  await p.click('#aiChange'); await sleep(150); await pickModel('claude-opus-5-5'); await pickEffort('medium'); await p.click('#aiDone'); await sleep(300);
  check(await E(p, 'PV.ai.settings.model === "claude-opus-5-5" && PV.ai.settings.effort === ""'), 'back to Opus at its default effort for the next checks');

  /* ---------- 7. the assistant: the money of the panel afresh with every question ---------- */
  console.log('--- 7. the assistant and the cap ---');
  await E(p, 'PV.ai.setSettings({ cap: 0.5 })'); await sleep(200);
  CH.plan.push({ blocks: [{ type: 'tool_use', name: 'get_app_state', input: {} }] }, { blocks: [{ type: 'text', text: 'The cap is $0.50 per run.' }] }, { blocks: [{ type: 'text', text: 'Still $0.50 per run.' }] });
  const n0 = CH.bodies.length;
  await p.type('#acIn', 'How much can I spend?'); await p.keyboard.press('Enter');
  await W(p, '!PV.aiChat.busy() && /The cap is/.test(document.getElementById("acLog").innerText)', 20000);
  const spent1 = await E(p, 'PV.ai.spent()');
  await p.type('#acIn', 'And now?'); await p.keyboard.press('Enter');
  await W(p, '!PV.aiChat.busy() && /Still/.test(document.getElementById("acLog").innerText)', 20000);
  const b1 = CH.bodies[n0], b2 = CH.bodies[n0 + 1], b3 = CH.bodies[n0 + 2];
  const st0 = JSON.parse(b1.messages[0].content[1].text), q2 = b3.messages[b3.messages.length - 1].content, st2 = JSON.parse(q2[1].text);
  const app = JSON.parse(b2.messages[2].content[0].content);
  check(b1.messages[0].content[0].text === 'How much can I spend?' && st0.page_state_now && st0.cost_cap_per_run_usd === 0.5 && /each AI labelling run, each second look and each chat with the assistant on its own; not the tab/.test(st0.cost_cap_applies_to) && 'spent_in_this_tab_usd' in st0,
    'every question carries the page state of that moment: the cost cap per run ($0.50, "' + st0.cost_cap_applies_to + '") and the money spent');
  check(q2[0].text === 'And now?' && Math.abs(st2.spent_in_this_tab_usd - Math.round(spent1 * 1e4) / 1e4) < 1e-9 && st2.spent_in_this_tab_usd > st0.spent_in_this_tab_usd && st2.spent_in_this_chat_usd > 0,
    'the next question carries the new spend ($' + st2.spent_in_this_tab_usd + ' in the tab, $' + st2.spent_in_this_chat_usd + ' in this chat; it was $' + st0.spent_in_this_tab_usd + '), not the old one');
  check(app.ai && app.ai.cost_cap_per_run_usd === 0.5 && 'spent_in_this_tab_usd' in app.ai && !('cap_usd' in app.ai) && !('spent_in_tab_usd' in app.ai) && app.ai_interpreter && 'spent_in_this_run_usd' in app.ai_interpreter,
    'get_app_state names the cap cost_cap_per_run_usd (no cap_usd), and gives the spend of the tab, the chat and the AI run: ' + JSON.stringify(app.ai).slice(0, 160));
  const ar = app.ai_interpreter || {};
  check(['this_run', 'points_in_this_run', 'labelled_in_this_run', 'left_in_project'].every((k) => k in ar) && ar.points_in_this_run <= ar.points,
    'the AI run says what it was asked to label, so a finished pilot is not taken for a run that stopped early: ' + JSON.stringify(ar));
  check(/The cost cap is per run: each AI labelling run, each second look and each chat with you has its own cap/.test(b1.system[0].text) && /It is not a limit of the tab or of the account/.test(b1.system[0].text) && /never repeat a number from an earlier answer/.test(b1.system[0].text),
    'the instructions of the assistant name the cap per run and say never to repeat a number from an earlier answer');
  check(JSON.stringify(b1.system) === JSON.stringify(b3.system), 'the instructions stay the same between questions (the prompt cache holds)');
  await p.screenshot({ path: DIR + '/7_assistant.png' });
  await p.click('#aiClose'); await sleep(100);

  /* ---------- 3. the coordinator's own project file opens for the coordinator ---------- */
  console.log('--- 3. reopening a project file ---');
  await step(p, 5); await p.type('#iid', 'coord-01'); await sleep(150);
  await E(p, 'window.__dl = []'); await p.click('#psave'); await sleep(300);
  const own = JSON.parse(await E(p, 'window.__dl[0].text')), mark = await E(p, 'localStorage.getItem("pv1:browser")');
  check(own.for_role === 'interpreter' && own.made_by && own.made_by.role === 'coordinator' && own.made_by.browser === mark && /^[0-9a-f]{16}$/.test(mark), 'the project file says it is for interpreters, made by a coordinator in this browser (a random mark, no personal data)');
  const write = (name, obj) => { fs.writeFileSync(DIR + '/' + name, JSON.stringify(obj, null, 2)); return DIR + '/' + name; };
  const fOwn = write('own_project.json', own);
  const fOther = write('other_project.json', Object.assign({}, own, { made_by: { role: 'coordinator', browser: '0123456789abcdef' } }));
  const legacy = Object.assign({}, own); delete legacy.made_by; delete legacy.for_role;
  const fLegacy = write('legacy_own_project.json', legacy), fLegacyOther = write('legacy_other_project.json', Object.assign({}, legacy, { created: '2026-01-01T00:00:00.000Z' }));
  const openFile = async (q, f) => { await E(q, 'PV.go("start")'); await sleep(200); await (await q.$('#projFile')).uploadFile(f); await W(q, 'document.querySelector("#s-setup.on")'); await sleep(300); };
  const view = (q) => E(q, () => ({ role: PV.state.role, project: !!PV.state.project, bar: (document.getElementById('resumeBar') || {}).innerText || '', interp: !!document.getElementById('rsmInterp'), find: !!document.getElementById('stacOpen'),
    pri: [...document.querySelectorAll('#stepBody .btn.pri')].map((b) => b.innerText), own: !!document.getElementById('coordProj') }));
  await openFile(p, fOwn);
  const v1 = await view(p);
  check(v1.role === 'coord' && !v1.project && /^Your project file is open to change\. Open these two files again; everything else is restored\./.test(v1.bar) && v1.interp && v1.find,
    'the own project file opens for the coordinator: "' + v1.bar.split('\n')[0] + '", with Find imagery');
  await p.screenshot({ path: DIR + '/3_own_file.png' });
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R'); await sleep(200);
  await (await p.$('#pfile')).uploadFile(PTS).catch(async () => { await step(p, 2); await (await p.$('#pfile')).uploadFile(PTS); });
  await W(p, 'PV.state.step === 5', 30000).catch(() => {});
  const v1b = await E(p, '({ step: PV.state.step, n: PV.state.classes.length, seed: PV.state.seed, role: PV.state.role })');
  await step(p, 4);
  const free = await E(p, '[...document.querySelectorAll("[data-v]")].some((c) => !c.disabled)');
  check(v1b.step === 5 && v1b.n === own.classes.length && v1b.seed === own.seed && v1b.role === 'coord' && free, 'with the two files open the settings come back (seed ' + v1b.seed + ', ' + v1b.n + ' classes) and the coordinator can change them');
  await openFile(p, fOwn);
  await p.click('#rsmInterp'); await sleep(300);
  const v2 = await view(p);
  check(v2.role === 'interp' && v2.project && !v2.bar && !v2.find, '"Label it as an interpreter instead" opens the same file as an interpreter (locked settings, no Find imagery)');
  await openFile(p, fOther);
  const v3 = await view(p);
  check(v3.role === 'interp' && v3.project && !v3.interp && !/Your project file/.test(v3.bar), 'a project file saved in another browser opens for an interpreter, as before, with no extra line');
  await openFile(p, fLegacy);
  const v4 = await view(p);
  check(v4.role === 'coord' && v4.interp, 'a file of 0.4.1 without a mark that is the project file saved last in this browser opens for the coordinator');
  await openFile(p, fLegacyOther);
  check((await view(p)).role === 'interp', 'a file of 0.4.1 without a mark that this browser did not save last opens for an interpreter');
  /* on another computer: "Open its project file" in step 1 of Set up a labelling project */
  await E(p, 'PV.go("start")'); await sleep(200);
  await p.click('#pathCoord'); await sleep(300);
  const st5 = await E(p, '({ txt: document.getElementById("stepBody").innerText, pri: [...document.querySelectorAll("#stepBody .btn.pri")].length })');
  check(/Changing a project you saved\? Open its project file/.test(st5.txt) && st5.pri === 0, 'step 1 of a new setup offers one quiet line: "Changing a project you saved? Open its project file" (no extra primary button)');
  await (await p.$('#coordProj')).uploadFile(fOther); await W(p, '!!document.getElementById("resumeBar")', 10000); await sleep(200);
  const v5 = await view(p);
  check(v5.role === 'coord' && /Your project file is open to change/.test(v5.bar) && !v5.own, 'there a project file from anywhere opens for the coordinator');
  /* Delete all on the start page forgets the mark of this browser too: on a shared computer, the file opens for an interpreter after it */
  await E(p, 'PV.go("start")'); await sleep(300);
  await E(p, '(() => { const d = document.getElementById("savedList"); if (d) d.open = true; })()'); await sleep(100);
  const hasDel = await E(p, '!!document.getElementById("delAll")');
  if (hasDel) { await p.click('#delAll'); await sleep(100); await p.click('.sconf [data-yes]'); await sleep(300); }
  const markGone = await E(p, 'localStorage.getItem("pv1:browser") === null');
  await openFile(p, fOwn);
  const v6 = await view(p);
  check(hasDel && markGone && v6.role === 'interp' && v6.project && !v6.interp, 'after Delete all the mark of this browser is gone, and the same project file opens for an interpreter');
  await p.close();

  /* ---------- 10. six views on the labelling page of a laptop ---------- */
  console.log('--- 10. six views ---');
  p = await openPage();
  await p.click('#pathCoord'); await sleep(200);
  await setup(p);
  const tick = (k) => E(p, (v) => { const c = document.querySelector('[data-v="' + v + '"]'); c.checked = true; c.dispatchEvent(new Event('change')); return PV.state.views.slice(); }, k);
  const v5views = await E(p, 'PV.state.views.slice()');
  const six = await tick('nbr');
  const ck6 = await E(p, 'document.getElementById("checkList").innerText');
  const seven = await tick('gndvi');
  const toast = await E(p, 'document.getElementById("toast").textContent');
  check(v5views.length === 5 && six.length === 6 && /6 of at most 6 views/.test(ck6) && seven.length === 6 && toast === 'At most 6 views at once.' && /\(up to 6\)/.test(await E(p, 'document.getElementById("stepBody").innerText')),
    'an image starts with 5 views; a sixth can be added (' + six.join(', ') + '), a seventh is refused: "' + toast + '"');
  await step(p, 5); await p.type('#iid', 'interp-06'); await W(p, 'PV.state.stretchState === "done"');
  const layout = async (w, h, tag) => {
    await p.setViewport({ width: w, height: h });
    await sleep(500);
    await W(p, '!document.querySelector("#rows .ld") && document.querySelectorAll("#rows canvas").length', 60000);
    await sleep(400);
    const m = await E(p, () => {
      const rows = document.getElementById('rows'), rail = document.querySelector('.rail'), mx = document.querySelector('.matrix'), r = rows.getBoundingClientRect();
      return { cs: parseFloat(rows.style.getPropertyValue('--cs')), canvases: rows.querySelectorAll('canvas').length, right: r.right, railLeft: rail.getBoundingClientRect().left,
        hscroll: document.documentElement.scrollWidth > window.innerWidth + 1, mxOverflow: mx.scrollWidth > mx.clientWidth + 1, byView: !!rows.querySelector('.colh'), views: PV.state.views.length };
    });
    await p.screenshot({ path: DIR + '/10_labelling_' + tag + '.png' });
    return m;
  };
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on")');
  const l6 = await layout(1366, 768, '1366x768_6views'), l6b = await layout(1280, 720, '1280x720_6views'), l6c = await layout(1366, 640, '1366x640_6views');      // 640: the page of a browser window on a screen 768 px high
  check(l6.views === 6 && l6.canvases === 18 && l6.cs >= 96 && !l6.hscroll && !l6.mxOverflow && l6.right <= l6.railLeft + 1,
    '1366 x 768 (a laptop): 6 views x 3 zoom levels, chips of ' + l6.cs + ' px, ' + (l6.byView ? 'a row per view' : 'a column per view') + ', nothing runs under the class panel and no sideways scrolling');
  check(l6b.canvases === 18 && l6b.cs >= 96 && !l6b.hscroll && !l6b.mxOverflow && l6b.right <= l6b.railLeft + 1, '1280 x 720: still fits, chips of ' + l6b.cs + ' px');
  check(l6c.canvases === 18 && l6c.cs >= 96 && !l6c.hscroll && !l6c.mxOverflow && l6c.right <= l6c.railLeft + 1, '1366 x 640 (the page of a browser window on a laptop screen of 768 px): fits, chips of ' + l6c.cs + ' px');
  const l6d = await layout(1024, 768, '1024x768_6views');
  check(l6d.canvases === 18 && l6d.cs >= 88 && !l6d.hscroll && !l6d.mxOverflow && l6d.right <= l6d.railLeft + 1, '1024 x 768: six views still fit, chips of ' + l6d.cs + ' px (review of 0.4.2: the sixth column was cut by 4 px)');
  await p.setViewport({ width: 1366, height: 768 }); await sleep(400);
  await E(p, 'PV.aiUi.open()'); await sleep(700);
  const l6e = await layout(1366, 768, '1366x768_6views_ai_panel');
  await E(p, 'PV.aiUi.close()'); await sleep(700);
  const l6f = await layout(1366, 768, '1366x768_6views_ai_closed');
  check(l6e.canvases === 18 && l6e.cs < l6.cs && !l6e.hscroll && !l6e.mxOverflow && l6e.right <= l6e.railLeft + 1 && l6f.cs === l6.cs,
    'with the AI panel open the chips shrink to fit beside it (' + l6e.cs + ' px), and grow back when it closes (' + l6f.cs + ' px)');
  await E(p, 'PV.go("setup")'); await sleep(200); await step(p, 4);
  await E(p, () => { const c = document.querySelector('[data-v="nbr"]'); c.checked = false; c.dispatchEvent(new Event('change')); });
  await step(p, 5); await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on")');
  const l5 = await layout(1366, 768, '1366x768_5views');
  console.log('         chips at 1366 x 768: ' + l5.cs + ' px with 5 views, ' + l6.cs + ' px with 6 views');
  check(l6.cs >= l5.cs - 25, 'a sixth view costs the chips at most a little (' + l5.cs + ' px with 5 views, ' + l6.cs + ' px with 6)');
  await p.setViewport({ width: 1440, height: 1000 });
  await p.close();

  /* ---------- 2. two runs of one AI interpreter id in Compare ---------- */
  console.log('--- 2. two runs of one AI id in Compare ---');
  const syn = fs.readFileSync(DEMO + '/synthetic_labels_interp-A.csv', 'utf8').trim().split(/\r?\n/), head = syn[0].split(','), ci = head.indexOf('interpreter_id'), ti = head.indexOf('timestamp_utc');
  const runLabels = (day, n) => [syn[0]].concat(syn.slice(1, 1 + (n || syn.length)).map((l, k) => { const c = l.split(','); c[ci] = 'ai-opus-5-5'; c[ti] = '2026-12-' + day + 'T09:' + String(10 + Math.floor(k / 60)).padStart(2, '0') + ':' + String(k % 60).padStart(2, '0') + '.000Z'; return c.join(','); })).join('\n') + '\n';
  const rec0 = JSON.parse(fs.readFileSync(DEMO + '/synthetic_record_interp-A.json', 'utf8'));
  const runRecord = (day) => JSON.stringify(Object.assign({}, rec0, { interpreter_id: 'ai-opus-5-5', exported: '2026-12-' + day + 'T10:00:00.000Z', ai: { model: 'claude-opus-5-5', model_name: 'Claude Opus 5.5', effort: 'medium', started_utc: '2026-12-' + day + 'T09:00:00.000Z', finished_utc: '2026-12-' + day + 'T09:59:00.000Z', cost_usd: 0.5 } }));
  for (const [d, day] of [['run1', '15'], ['run2', '16']]) {
    fs.mkdirSync(DIR + '/' + d, { recursive: true });
    fs.writeFileSync(DIR + '/' + d + '/demo_ai-opus-5-5_labels.csv', runLabels(day, d === 'run1' ? syn.length - 6 : 0));
    fs.writeFileSync(DIR + '/' + d + '/demo_ai-opus-5-5_record.json', runRecord(day));
  }
  fs.mkdirSync(DIR + '/run1_later', { recursive: true });
  fs.writeFileSync(DIR + '/run1_later/demo_ai-opus-5-5_labels.csv', runLabels('15'));      // the same run exported again after the rest of its points
  const L1 = DIR + '/run1/demo_ai-opus-5-5_labels.csv', R1 = DIR + '/run1/demo_ai-opus-5-5_record.json', L2 = DIR + '/run2/demo_ai-opus-5-5_labels.csv', R2 = DIR + '/run2/demo_ai-opus-5-5_record.json';
  const cmp = async (batches) => {
    const c = await openPage('compare.html');
    await (await c.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(c, 'PV.cmpState.map || PV.cmpState.mapErr');
    await step(c, 1);
    let nl = 0, nr = 0;
    for (const b of batches) {
      nl += b.filter((x) => /\.csv$/.test(x)).length; nr += b.filter((x) => /\.json$/.test(x)).length;
      await (await c.$('#lfile')).uploadFile(...b); await W(c, 'PV.cmpState.labels.length === ' + nl + ' && PV.cmpState.records.length === ' + nr, 30000); await sleep(300);
    }
    const r = await E(c, () => ({ ids: PV.cmpState.labels.map((L) => L.interp), recs: PV.cmpState.labels.map((L) => (L.record ? L.record.obj.exported.slice(0, 10) : null)), note: PV.cmpState.labelsNote, runs: PV.cmpState.runsNote, fails: PV._cmp.checks().filter((x) => x.st === 'fail').map((x) => x.t),
      warns: PV._cmp.checks().filter((x) => x.st === 'warn').map((x) => x.t), passes: PV._cmp.checks().filter((x) => x.st === 'pass').map((x) => x.t + ' | ' + (x.d || '')) }));
    return { c, r };
  };
  let { c, r } = await cmp([[L1, R1], [L2, R2]]);
  const runsLine = r.passes.find((t) => /^2 interpreters: ai-opus-5-5, ai-opus-5-5-2 \|/.test(t)) || '';
  check(r.ids.join(',') === 'ai-opus-5-5,ai-opus-5-5-2' && r.recs.join(',') === '2026-12-15,2026-12-16' && r.runs === '2 runs of ai-opus-5-5 are shown as ai-opus-5-5 and ai-opus-5-5-2, oldest first.' && runsLine.includes(r.runs) && !r.note && !r.warns.some((t) => /replaced/.test(t)) && !r.fails.some((t) => /not distinct/.test(t)),
    'a second run with the same AI id (another day, no label in common) is kept as ai-opus-5-5-2 with its own record, said in the pass line of the interpreters, not as a warning: "' + r.runs + '"');
  await (await c.$('#lfile')).uploadFile(DIR + '/run1_later/demo_ai-opus-5-5_labels.csv'); await W(c, '/replaced/.test(PV.cmpState.labelsNote || "")', 30000); await sleep(300);
  const r2 = await E(c, () => ({ ids: PV.cmpState.labels.map((L) => L.interp), note: PV.cmpState.labelsNote }));
  const r2rec = await E(c, () => PV.cmpState.labels.map((L) => (L.record ? L.record.obj.exported.slice(0, 10) : null)).join(','));
  check(r2.ids.join(',') === 'ai-opus-5-5-2,ai-opus-5-5' && /replaced the file of the same name and interpreter opened before/.test(r2.note) && r2rec === '2026-12-16,2026-12-15', 'a later export of the first run (same labels) replaces it, as before, and keeps its record: ' + r2.ids.join(', '));
  await step(c, 2); await W(c, 'PV.cmpState.sample.state==="done"||PV.cmpState.sample.state==="error"'); await sleep(200);
  await step(c, 3); if (await c.$('#confirmMap')) await c.click('#confirmMap'); await sleep(150);
  await step(c, 4); if (await c.$('#dsrs')) await c.click('#dsrs'); await sleep(300);
  await step(c, 5); await W(c, 'PV.cmpState.html', 60000); await sleep(600);
  const rep = await E(c, '(() => { const M = PV.cmpState.model; return { n: M.interpreters.length, ids: M.interpreters.map((x) => x.id) }; })()');
  check(rep.n === 2 && rep.ids.includes('ai-opus-5-5') && rep.ids.includes('ai-opus-5-5-2'), 'the report counts both runs as two interpreters (' + rep.ids.join(', ') + ')');
  await c.close();
  ({ c, r } = await cmp([[L1, L2, R2, R1]]));
  check(r.ids.join(',') === 'ai-opus-5-5,ai-opus-5-5-2' && r.recs.join(',') === '2026-12-15,2026-12-16', 'both runs in one batch, records in any order: each record goes with the run whose labels it was exported after (' + r.recs.join(', ') + ')');
  await c.close();
  /* review of 0.4.2: the running numbers do not depend on the order the files come in, and records opened before their labels are all kept */
  ({ c, r } = await cmp([[L2, R2], [L1, R1]]));
  check(r.ids.join(',') === 'ai-opus-5-5-2,ai-opus-5-5' && r.recs.join(',') === '2026-12-16,2026-12-15', 'the later run opened first is still ai-opus-5-5-2: the oldest run keeps the plain id whatever the order (' + r.ids.join(', ') + ')');
  await c.close();
  ({ c, r } = await cmp([[R2, R1], [L1, L2]]));
  check(r.ids.join(',') === 'ai-opus-5-5,ai-opus-5-5-2' && r.recs.join(',') === '2026-12-15,2026-12-16' && !r.warns.some((t) => /record has no labels file/.test(t)), 'both records opened before any labels are kept, and each goes with its own run when the labels come (' + r.recs.join(', ') + ')');
  await c.close();

  check(!errs.length, 'no JavaScript errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log(failures ? '\n' + failures + ' FAILED' : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
