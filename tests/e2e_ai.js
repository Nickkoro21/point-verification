// Point Verification: the AI interpreter on index.html with a mocked Anthropic API (no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_ai.js      (needs puppeteer-core and Edge or Chrome)
// Every request to api.anthropic.com is answered by the test (request interception). It checks the key card (paste, .env
// file, wrong keys, remember in this tab, forget), the setup card, the class descriptions, the cost estimate, a pilot with a
// refusal, an answer cut off, a label in lower case, answers that do not fit and an Unclear point replaced by a spare point,
// that no request carries a point id, coordinates, the coordinate system or a group, the labels CSV, the record and the
// trace, retries after 429, 529 and a lost connection, the cost cap, and the AI labels next to a person's in compare.html.
// Then Resolve disagreements in compare.html (a blind AI second look, decisions only by a click, the decided labels and the
// Adjudication section of the report), and the assistant (streamed answers, a tool loop with thinking blocks sent back,
// confirmation before every write, no write without a folder, an image sent only after Send, refusal, cap, bad tool input,
// start_ai_labelling that starts nothing without Start, and a browser without folder access).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', OUT = ROOT + '/tests/_shots', DIR = OUT + '/ai';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const RAS = DEMO + '/sentinel2_l2a_lesvos_demo.tif';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };

/* ---- test files: 34 main points in two groups and 3 spare points (from the demo points) ---- */
fs.mkdirSync(DIR, { recursive: true });
const demo = fs.readFileSync(DEMO + '/points_demo_utm.csv', 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
const xy = (pid) => { const r = demo.find((c) => c[0] === pid); return [r[1], r[2]]; };
const GA = 'GKQW', GB = 'GZRT';
const mains = Array.from({ length: 34 }, (_, k) => ['P' + String(k + 1).padStart(3, '0')].concat(xy('D' + String(k + 1).padStart(3, '0')), [0, k % 2 ? GB : GA, '']));
const spares = [['B001', ...xy('D035'), 1, GA, 1], ['B002', ...xy('D036'), 1, GB, 2], ['B003', ...xy('D037'), 1, GA, 3]];
const rows = mains.concat(spares);
fs.writeFileSync(DIR + '/ai_points.csv', 'point_id,x,y,crs,backup,group,order\n' + rows.map((r) => [r[0], r[1], r[2], 'EPSG:32635', r[3], r[4], r[5]].join(',')).join('\n') + '\n');
const COORDS = rows.flatMap((r) => [r[1], r[2]]);
const KEY = 'sk-ant-test-good-0123456789abcdef', BAD = 'sk-ant-test-bad-0123456789abcdef', CORS = 'sk-ant-test-cors-0123456789abcdef';
fs.writeFileSync(DIR + '/key.env', '# my keys\nOTHER_TOKEN=abc\nexport ANTHROPIC_API_KEY="' + KEY + '"   # the test key\n');
fs.writeFileSync(DIR + '/nokey.env', 'OPENAI=xyz\n');
const CLASSES = JSON.parse(fs.readFileSync(DEMO + '/classes_demo.json', 'utf8')).classes.map((c) => c.name);

/* ---- the mock of the Anthropic API ---- */
const PRICE = { in: 4, out: 20, cr: 0.2, cw: 5 };      // claude-opus-5-5
const M = { bodies: [], answers: {}, valuesToId: {}, models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], calls: 0, cacheWritten: false, usd: 0, queue: [], seen: [] };
const CORS_H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-expose-headers': '*' };
function reply(req, status, json, extra) {
  return req.respond({ status, headers: Object.assign({}, CORS_H, { 'content-type': 'application/json', 'request-id': 'req_test_' + (++M.calls) }, extra || {}), body: JSON.stringify(json) });
}
function message(text, o) {
  o = o || {};
  const cw = M.cacheWritten ? 0 : 1884, cr = M.cacheWritten ? 1884 : 0, out = o.out || 70;
  M.cacheWritten = true;
  M.usd += (2512 * PRICE.in + out * PRICE.out + cr * PRICE.cr + cw * PRICE.cw) / 1e6;
  return { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }],
    stop_reason: o.stop || 'end_turn', stop_details: o.stop === 'refusal' ? { type: 'refusal', category: 'cyber', explanation: '' } : null,
    usage: { input_tokens: 2512, output_tokens: out, cache_read_input_tokens: cr, cache_creation_input_tokens: cw, output_tokens_details: { thinking_tokens: 0 } } };
}
const answer = (label, conf) => JSON.stringify({ label, confidence: conf || 'high', reason: 'Test answer from the mock.' });
/* the assistant: server-sent events for one planned answer {blocks: [{type:'thinking'} | {type:'text', text} | {type:'tool_use', name, input, raw}], stop} */
const CH = { bodies: [], plan: [], usd: 0, tid: 0, n: 0, sent: [] };
function chatReply(req, body) {
  CH.bodies.push(body);
  const plan = CH.plan.shift() || { blocks: [{ type: 'text', text: 'OK.' }] };
  const n = ++CH.n, cw = n === 1 ? 1500 : 0, cr = n === 1 ? 0 : 1500, out = plan.out || 40;
  const ev = [{ type: 'message_start', message: { id: 'msg_chat_' + n, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 900, output_tokens: 1, cache_read_input_tokens: cr, cache_creation_input_tokens: cw } } }];
  const blocks = [];
  plan.blocks.forEach((b, i) => {
    if (b.type === 'thinking') { ev.push({ type: 'content_block_start', index: i, content_block: { type: 'thinking', thinking: '', signature: '' } }, { type: 'content_block_delta', index: i, delta: { type: 'signature_delta', signature: 'sig-' + n + '-' + i } }); blocks.push({ type: 'thinking', thinking: '', signature: 'sig-' + n + '-' + i }); }
    else if (b.type === 'text') { const h = Math.ceil(b.text.length / 2); ev.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text.slice(0, h) } }, { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text.slice(h) } }); blocks.push({ type: 'text', text: b.text }); }
    else { const id = 'toolu_' + (++CH.tid), raw = b.raw != null ? b.raw : JSON.stringify(b.input), h = Math.ceil(raw.length / 2); ev.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id, name: b.name, input: {} } }, { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: raw.slice(0, h) } }, { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: raw.slice(h) } }); blocks.push({ type: 'tool_use', id, name: b.name }); }
    ev.push({ type: 'content_block_stop', index: i });
  });
  ev.push({ type: 'message_delta', delta: { stop_reason: plan.stop || (plan.blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'), stop_details: plan.stop === 'refusal' ? { type: 'refusal', category: 'cyber', explanation: '' } : null }, usage: { output_tokens: out } }, { type: 'message_stop' });
  CH.usd += (900 * PRICE.in + out * PRICE.out + cr * PRICE.cr + cw * PRICE.cw) / 1e6;
  CH.sent.push(blocks);
  return req.respond({ status: 200, headers: Object.assign({}, CORS_H, { 'content-type': 'text/event-stream', 'request-id': 'req_chat_' + n }), body: ev.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join('') });
}
/* an in-memory folder for the File System Access API (the page sees it as the folder "results") */
const FAKE_FS = `(() => {
  const files = new Map();
  const fh = (name) => ({ kind: 'file', name,
    getFile: async () => { if (!files.has(name)) throw new DOMException('not found', 'NotFoundError'); return new File([files.get(name)], name, { type: /\\.png$/.test(name) ? 'image/png' : 'text/plain' }); },
    createWritable: async () => { let buf = ''; return { write: async (t) => { buf = t; }, close: async () => { files.set(name, buf); window.__fsWrites.push(name); } }; } });
  const dir = { kind: 'directory', name: 'results', queryPermission: async () => 'granted', requestPermission: async () => 'granted',
    getFileHandle: async (name, o) => { if (!files.has(name) && !(o && o.create)) throw new DOMException('not found', 'NotFoundError'); return fh(name); },
    entries: async function* () { for (const k of files.keys()) yield [k, fh(k)]; } };
  window.__fs = files; window.__fsWrites = []; window.__picks = 0;
  window.showDirectoryPicker = async () => { window.__picks++; return dir; };
})()`;
async function attachMock(page) {
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('https://api.anthropic.com')) return req.continue();
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS_H, body: '' });
    const auth = req.headers().authorization || '', hdr = req.headers();
    M.seen.push({ url: u, auth: auth.slice(0, 20), browser: hdr['anthropic-dangerous-direct-browser-access'], version: hdr['anthropic-version'] });
    if (/test-cors/.test(auth)) return reply(req, 401, { type: 'error', error: { type: 'authentication_error', message: 'CORS requests are not allowed for this Organization because of its settings.' } });
    if (!auth.includes(KEY)) return reply(req, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    if (/\/v1\/models/.test(u)) return reply(req, 200, { data: M.models.map((id) => ({ id, type: 'model' })), has_more: false });
    const body = JSON.parse(req.postData() || '{}');
    if (body.stream) return chatReply(req, body);          // the assistant streams; everything else answers in one piece
    if (/count_tokens/.test(u)) return reply(req, 200, { input_tokens: 1904 });
    /* messages: an injected failure first, then the answer planned for this point (found by its values, never by an id) */
    M.bodies.push(body);
    const q = M.fail || M.queue.shift();
    if (q === 'abort') return req.abort('internetdisconnected');
    if (q && q.status) return reply(req, q.status, q.json || { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, q.headers);
    const txt = (body.messages[0].content.find((c) => c.type === 'text') || {}).text || '';
    const id = M.valuesToId[txt.replace(/^Values at the point: /, '').split('.\n')[0]] || '?';
    const plan = (M.answers[id] || []).shift();
    if (plan && plan.stop === 'refusal') return reply(req, 200, message('', { stop: 'refusal', out: 5 }));
    if (plan && plan.stop === 'max_tokens') return reply(req, 200, message('{"label":"Tr', { stop: 'max_tokens', out: body.max_tokens }));
    if (plan && plan.text != null) return reply(req, 200, message(plan.text));
    const lab = plan && plan.label ? plan.label : CLASSES[(id.charCodeAt(3) || 0) % CLASSES.length];
    return reply(req, 200, message(answer(lab, plan && plan.conf)));
  });
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 }, timeout: 180000, protocolTimeout: 600000 });   // a loaded machine starts the browser slowly
  const errs = [];
  async function openPage(url) {
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text())) errs.push('console: ' + m.text()); });
    await attachMock(p);
    await p.goto('file:///' + ROOT + '/' + (url || 'index.html'));
    await p.evaluate(() => { window.__dl = []; PV.download = (name, text) => window.__dl.push({ name, text }); });
    return p;
  }
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 120000, polling: 100 }).catch(async (err) => {
    const log = await p.evaluate('(document.getElementById("acLog") || {}).innerText || ""').catch(() => '');      // what the assistant showed, to see why
    if (log) console.log('--- assistant log ---\n' + log.slice(-1500) + '\n--- last tool results ---\n' + CH.bodies.slice(-3).map((b) => JSON.stringify(b.messages.slice(-1)[0].content, (k, v) => (k === 'data' ? '<image>' : v)).slice(0, 400)).join('\n'));
    throw err;
  });
  const E = (p, e) => p.evaluate(e);
  const step = async (p, i) => { await p.click('[data-step="' + i + '"]'); await sleep(150); };
  const body = (p) => E(p, 'document.getElementById("aiBody").innerText');
  const leak = async (p) => E(p, '(() => { const k = ' + JSON.stringify(KEY) + '; const ls = Object.keys(localStorage).some((x) => (localStorage.getItem(x) || "").includes(k)); const dom = document.documentElement.outerHTML.includes(k); const inp = [...document.querySelectorAll("input")].some((i) => i.value.includes(k)); const pv = JSON.stringify(Object.keys(PV)).includes(k); const files = (window.__dl || []).some((f) => String(f.text).includes(k)); return { ls, dom, inp, pv, files }; })()');

  /* ---------- 1. the key ---------- */
  let p = await openPage();
  await p.click('#aiBtn'); await sleep(200);
  check(/Connect your Anthropic API key/.test(await body(p)) && /Remember until I close this tab/.test(await body(p)), 'the AI button opens the drawer with the key card');
  await p.screenshot({ path: DIR + '/ai_1_key.png' });
  await p.click('#aiConnect'); await sleep(150);
  check(/Paste your key, or open a key file\./.test(await body(p)), 'empty key: "Paste your key, or open a key file."');
  await p.type('#aiKey', 'hello'); await p.click('#aiConnect'); await sleep(150);
  check(/This does not look like an Anthropic API key\. It starts with sk-ant-\./.test(await body(p)), 'a value that is not a key is refused before any request');
  await p.type('#aiKey', BAD); await p.click('#aiConnect'); await W(p, '/did not accept/.test(document.getElementById("aiBody").innerText)', 10000);
  check(/Anthropic did not accept this key\. Check it in the Claude Console, or paste it again\./.test(await body(p)) && await E(p, '!document.getElementById("aiKey").value'), '401: "Anthropic did not accept this key", and the field is emptied');
  await p.type('#aiKey', CORS); await p.click('#aiConnect'); await W(p, '/blocks requests from a browser/.test(document.getElementById("aiBody").innerText)', 10000);
  check(true, '401 CORS: "Your Anthropic organisation blocks requests from a browser…"');
  await (await p.$('#aiKeyFile')).uploadFile(DIR + '/nokey.env'); await W(p, '/No line ANTHROPIC_API_KEY/.test(document.getElementById("aiBody").innerText)', 10000);
  check(true, 'a key file without the line: "No line ANTHROPIC_API_KEY=... in this file."');
  await p.click('#aiRemember');
  await (await p.$('#aiKeyFile')).uploadFile(DIR + '/key.env'); await W(p, 'PV.ai.connected()', 10000); await sleep(150);
  const k1 = await E(p, '({ ss: sessionStorage.getItem("pv1:ak") === ' + JSON.stringify(KEY) + ', btn: document.getElementById("aiBtn").innerText, body: document.getElementById("aiBody").innerText })');
  check(k1.ss && /Claude Opus 5\.5 · Medium effort · Cap \$2\.00 per run/.test(k1.body), '.env file with comments, export and quotes: connected, remembered in sessionStorage, settings line "' + k1.body.split('\n')[0] + '"');
  const sh = M.seen.find((s) => /models/.test(s.url) && s.auth.includes('Bearer'));
  check(!!sh && sh.browser === 'true' && sh.version === '2026-10-21', 'requests carry Authorization: Bearer, anthropic-version 2026-10-21 and the direct browser access header');
  await p.click('#aiChange'); await sleep(150);
  check(await E(p, 'document.querySelector(\'input[value="claude-fable-5-2"]\').disabled && /not available for this key/.test(document.getElementById("aiBody").innerText)'), 'a model missing from the key\'s list is offered but disabled: "not available for this key"');
  await p.screenshot({ path: DIR + '/ai_1_settings.png' });
  await p.click('#aiDone'); await sleep(100);
  let lk = await leak(p);
  check(!lk.ls && !lk.dom && !lk.inp && !lk.pv, 'the key is in no localStorage value, no DOM, no input and not on PV');
  await p.reload(); await p.evaluate(() => { window.__dl = []; PV.download = (name, text) => window.__dl.push({ name, text }); });
  await p.click('#aiBtn'); await W(p, 'PV.ai.connected()', 10000);
  check(true, 'after a reload the remembered key is checked again and connected');
  await p.click('#aiForget'); await sleep(150);
  check(await E(p, 'sessionStorage.getItem("pv1:ak") === null && !PV.ai.hasKey()') && /Connect your Anthropic API key/.test(await body(p)), 'Forget key removes it from the tab and from sessionStorage');
  await p.type('#aiKey', KEY); await p.click('#aiConnect'); await W(p, 'PV.ai.connected()', 10000);
  check(await E(p, 'sessionStorage.getItem("pv1:ak") === null'), 'without "Remember" the key is kept in memory only');

  /* ---------- 2. setup card, then the project ---------- */
  await sleep(200);
  const b0 = await body(p);
  check(/Finish the setup first/.test(b0) && /Open a raster/.test(b0) && /Go to Raster/.test(b0), 'before the setup: "Finish the setup first" lists what is missing, with one button');
  await p.screenshot({ path: DIR + '/ai_2_setup_first.png' });
  await p.click('#aiGoStep'); await sleep(200);
  check(await E(p, 'document.querySelector("#s-setup.on") && PV.state.step === 0'), 'the button goes to the step that needs work');
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R');
  await step(p, 2); await (await p.$('#pfile')).uploadFile(DIR + '/ai_points.csv'); await W(p, 'PV.state.built');
  await step(p, 4); await (await p.$('#cfile')).uploadFile(DEMO + '/classes_demo.json'); await sleep(300);
  await step(p, 5); await sleep(300);
  check(await E(p, '!!document.querySelector("[data-ai-open]") && /Or let an AI model label these points/.test(document.getElementById("stepBody").innerText)'), 'the Session step has one line that opens the drawer');
  await W(p, '/Describe the classes/.test(document.getElementById("aiBody").innerText)', 60000);
  check(await E(p, 'PV.state.check.state === "done" && !!PV.state.stretch'), 'the AI card checks the points and computes the stretch itself (step 4 was never opened)');
  await p.screenshot({ path: DIR + '/ai_3_guide.png' });
  await p.type('[data-gi="0"]', 'Woody vegetation with a crown, dark green, rough texture.');
  await p.click('#aiGuideSave'); await W(p, '/Label with AI/.test(document.getElementById("aiBody").innerText)', 30000);
  check(await E(p, 'PV._test.projectObject().classes[0].guide === "Woody vegetation with a crown, dark green, rough texture." && !("guide" in PV._test.projectObject().classes[1])'), 'class descriptions go into the project file (classes[].guide)');
  /* a project file with descriptions: an interpreter gets them, and the seed and settings stay those of the project */
  const projObj = await E(p, 'PV._test.projectObject()');
  fs.writeFileSync(DIR + '/ai_project.json', JSON.stringify(projObj));
  const ip = await openPage();
  await (await ip.$('#projFile')).uploadFile(DIR + '/ai_project.json'); await W(ip, 'document.querySelector("#s-setup.on")');
  const ipS = await E(ip, '({ seed: PV.state.seed, note: PV.state.note, unclear: PV.state.unclear, guide: PV.state.classes[0].guide, n: PV.state.classes.length, role: PV.state.role })');
  check(ipS.seed === projObj.seed && ipS.note === projObj.note && ipS.unclear === projObj.unclear && ipS.guide === projObj.classes[0].guide && ipS.n === 7 && ipS.role === 'interp', 'opened as a project file: seed ' + ipS.seed + ', note and Unclear settings and the class descriptions come with it');
  await ip.close();
  await W(p, 'PV.aiInterp.state().prefixCounted', 10000);
  const est = await E(p, '(() => { const P = PV.aiInterp.params(); return { prefix: P.prefix, per: P.perPoint, lay: P.lay, text: document.getElementById("aiBody").innerText, pilot: document.getElementById("aiPilot").value, n: PV.aiInterp.counts().allLeft, money: PV.ai.money }; })()');
  const usd5 = ((1884 * 5 + 4 * 1884 * 0.2 + 5 * est.per * 4 + 5 * 135 * 20) / 1e6) * 1.03;      // Opus medium: 135 output tokens a point (pilot of 17/12), 3 % for retries and spare points
  const money = (u) => '$' + (u >= 0.995 ? u.toFixed(2) : u >= 0.01 ? u.toFixed(2) : u.toFixed(3));
  check(est.prefix === 1884 && est.per === est.lay.tokens + 90 && est.n === 34 && est.pilot === '25', 'estimate inputs: prefix 1884 tokens from count_tokens, ' + est.per + ' tokens per point (image ' + est.lay.w + ' x ' + est.lay.h + '), 34 points, pilot 25 by default');
  await p.$eval('#aiPilot', (el) => { el.value = '5'; el.dispatchEvent(new Event('change')); }); await sleep(200);
  const t5 = await body(p);
  check(t5.includes('About ' + money(usd5) + ' for 5 points') && /Cap: \$2\.00 per run/.test(t5), 'the estimate for a pilot of 5 equals the formula: ' + (t5.match(/About[^\n]*/) || [''])[0]);
  await p.screenshot({ path: DIR + '/ai_4_estimate.png' });

  /* ---------- 3. the pilot: refusal, cut-off answer, lower case, answers that do not fit, Unclear -> spare point ---------- */
  const pts = await E(p, '(() => { const c = PV.aiInterp._test.ctx(), v = PV._ai.view(); return { main: c.mainIds.slice(), vals: [...c.byId.values()].map((q) => [q.id, PV.aiGrid.valuesText(v.roles, q.vals, v.isND)]) }; })()');
  pts.vals.forEach(([id, t]) => (M.valuesToId[t] = id));
  const pilot = pts.main.slice(0, 5);
  const groupOf = (id) => rows.find((r) => r[0] === id)[4];
  const spareFor = spares.filter((s) => s[4] === groupOf(pilot[0])).sort((a, b) => a[5] - b[5])[0][0];
  M.answers[pilot[0]] = [{ label: 'Unclear' }];
  M.answers[pilot[1]] = [{ stop: 'refusal' }];
  M.answers[pilot[2]] = [{ stop: 'max_tokens' }, { label: 'Water', conf: 'medium' }];
  M.answers[pilot[3]] = [{ text: answer('grassland') }];
  M.answers[pilot[4]] = [{ text: 'not json at all' }, { text: answer('Lava field') }];
  M.answers[spareFor] = [{ label: 'Cropland' }];
  const nb0 = M.bodies.length;
  const dp = await E(p, '[...document.querySelectorAll("#aiDrawer .btn.pri")].filter((b) => b.offsetParent && !b.disabled).map((b) => b.textContent.trim())');
  check(JSON.stringify(dp) === '["Start"]' && (await E(p, '!!document.getElementById("acSend") && !!document.getElementById("acSend").offsetParent')), 'the AI drawer has one primary button (Start); Ask stays plain beside it (D-05 of the 0.4.3 dry run): ' + JSON.stringify(dp));
  await p.click('#aiStart');
  await W(p, '["done","paused","capped"].includes(PV.aiInterp.state().phase)', 60000); await sleep(200);
  const r3 = await E(p, '(() => { const c = PV.aiInterp._test.ctx(); return { st: PV.aiInterp.state(), labels: c.labels, order: c.order.slice(), text: document.getElementById("aiBody").innerText }; })()');
  const pb = M.bodies.slice(nb0);
  check(r3.st.phase === 'done' && pb.length === 8, 'pilot of 5 done with 8 requests (Unclear, refusal, cut off + retry, lower case, 2 answers that do not fit, the spare point)');
  check(r3.labels[pilot[0]] && r3.labels[pilot[0]].label === 'Unclear' && r3.labels[pilot[0]].confidence === '' && r3.order.includes(spareFor) && r3.labels[spareFor] && r3.labels[spareFor].label === 'Cropland', 'Unclear (no confidence) brings in the next spare point of the same group (' + spareFor + '), and the AI labels it too');
  check(!r3.labels[pilot[1]] && r3.st.declined === 1 && /The model declined 1 point\. It has no AI label; a person can label it\./.test(r3.text), 'refusal: the point has no label and the card says "The model declined 1 point…"');
  check(r3.labels[pilot[2]] && r3.labels[pilot[2]].label === 'Water' && pb.some((b) => b.max_tokens === 6000), 'stop_reason max_tokens: one retry with max_tokens 6000');
  check(r3.labels[pilot[3]] && r3.labels[pilot[3]].label === 'Grassland', 'a label in lower case ("grassland") is matched to the class "Grassland"');
  check(!r3.labels[pilot[4]] && r3.st.invalid === 1 && /answer that does not fit, twice/.test(r3.text), 'an answer that is not JSON, then a class that does not exist: left without a label');
  check(r3.labels[pilot[2]].note === 'Test answer from the mock.', 'the reason of the model goes into the note');
  /* what was sent */
  const sent = JSON.stringify(pb, (k, v) => (k === 'data' ? '<image>' : v));     // base64 can hold any short letter and digit run by chance
  const idHit = rows.map((r) => r[0]).filter((id) => sent.includes(id)), coHit = COORDS.filter((c) => sent.includes(c));
  check(!idHit.length && !coHit.length && !/EPSG|32635|GKQW|GZRT|backup|"group"/i.test(sent), 'no request carries a point id, a coordinate, the coordinate system, a group or the spare flag' + (idHit.length || coHit.length ? ' (' + idHit.concat(coHit).join(',') + ')' : ''));
  const b1 = pb[0], en = b1.output_config.format.schema.properties.label.enum;
  check(JSON.stringify(en) === JSON.stringify(CLASSES.concat(['Unclear'])) && b1.output_config.effort === 'medium' && !('temperature' in b1) && !('thinking' in b1) && b1.max_tokens === 3000, 'structured output: the 7 classes + Unclear, effort medium, max_tokens 3000, no temperature or thinking parameter');
  check(b1.system.length === 2 && b1.system[1].cache_control && b1.system[1].cache_control.type === 'ephemeral' && /Woody vegetation with a crown/.test(b1.system[1].text) && /Labelling protocol/.test(b1.system[1].text), 'the protocol (with the class description) is the cached part of the system prompt');
  const img = b1.messages[0].content.find((c) => c.type === 'image'), png = Buffer.from(img.source.data, 'base64');
  const pw = png.readUInt32BE(16), ph = png.readUInt32BE(20);
  check(img.source.media_type === 'image/png' && pw === est.lay.w && ph === est.lay.h && b1.messages.length === 1, 'one PNG grid per request (' + pw + ' x ' + ph + ' px), one user message, no history');
  fs.writeFileSync(DIR + '/ai_grid_sample.png', png);
  check(new Set(pb.map((b) => M.valuesToId[(b.messages[0].content.find((c) => c.type === 'text').text).replace(/^Values at the point: /, '').split('.\n')[0]])).size === 6, 'the 5 pilot points and the spare point were sent, nothing else');
  await p.screenshot({ path: DIR + '/ai_5_pilot_done.png' });

  /* ---------- 4. files ---------- */
  await p.click('#aiDlLabels'); await p.click('#aiDlRecord'); await p.click('#aiTrace'); await sleep(400);
  const dl = await E(p, 'window.__dl.slice()');
  const csv = dl.find((f) => /_labels\.csv$/.test(f.name)), rec = dl.find((f) => /_record\.json$/.test(f.name)), tr = dl.find((f) => /_trace\.jsonl$/.test(f.name));
  check(csv && csv.name === 'ai_points_ai-opus-5-5_labels.csv' && rec && rec.name === 'ai_points_ai-opus-5-5_record.json' && tr && tr.name === 'ai_points_ai-opus-5-5_trace.jsonl', 'file names: ' + dl.map((f) => f.name).join(', '));
  const head = csv.text.split('\r\n')[0];
  check(head === 'point_id,label,confidence,timestamp_utc,interpreter_id,order,note,x,y,crs,replaces,used,attr_x,attr_y,attr_crs,attr_backup,attr_group,attr_order', 'the labels CSV has the columns of a person\'s labels CSV');
  const lines = csv.text.trim().split('\r\n').slice(1).map((l) => l.split(','));
  check(lines.length === 35 && lines.every((l) => l[4] === 'ai-opus-5-5') && lines.filter((l) => l[1]).length === 4 && lines.find((l) => l[0] === spareFor)[10] === pilot[0], '35 rows (34 points + the spare point in use, which replaces ' + pilot[0] + '), 4 labelled, interpreter_id ai-opus-5-5');
  const R = JSON.parse(rec.text), T = tr.text.trim().split('\n').map((l) => JSON.parse(l));
  const tusd = T.reduce((a, e) => a + e.usd, 0);
  check(R.kind === 'point-verification-record' && R.interpreter_id === 'ai-opus-5-5' && R.ai && R.ai.model === 'claude-opus-5-5' && R.ai.effort === 'medium' && R.ai.requests === 8 && R.ai.declined[0] === pilot[1] && R.ai.invalid[0] === pilot[4] && R.ai.deterministic === false && R.ai.zoom_fixed === true && /^[0-9a-f]{64}$/.test(R.ai.protocol_sha256), 'the record is a normal record with an "ai" block: model, effort, 8 requests, declined and invalid points, hashes of prompt, protocol and schema');
  check(Math.abs(R.ai.cost_usd - M.usd) < 1e-5 && Math.abs(tusd - M.usd) < 1e-5 && R.ai.tokens.cache_write === 1884 && R.ai.tokens.cache_read === 1884 * 7, 'cost from the usage of each answer: record ' + R.ai.cost_usd.toFixed(6) + ' = trace ' + tusd.toFixed(6) + ' = mock ' + M.usd.toFixed(6) + ' USD; the cache was written once and read 7 times');
  check(T.length === 8 && T.every((e) => e.action === 'interpret' && /^[0-9a-f]{64}$/.test(e.image_sha256) && !('image' in e)) && T.filter((e) => e.stop_reason === 'refusal').length === 1, 'the trace: one line per request, with the image hash only');
  check(R.project.classes[0].guide && /Labelling protocol/.test(R.ai.protocol_text), 'the record keeps the class descriptions and the protocol text');
  lk = await leak(p);
  check(!lk.ls && !lk.dom && !lk.inp && !lk.files && !JSON.stringify(dl).includes(KEY), 'the key is in none of the files and nowhere in the page');
  fs.writeFileSync(DIR + '/' + csv.name, csv.text); fs.writeFileSync(DIR + '/' + rec.name, rec.text);

  /* ---------- 5. the rest: 429, 529, a lost connection, then the cap ---------- */
  await E(p, 'window.__dl = []');
  M.queue.push({ status: 429, headers: { 'retry-after': '1' }, json: { type: 'error', error: { type: 'rate_limit_error', message: 'rate' } } });
  await p.click('#aiChange'); await p.$eval('#aiCap', (el) => (el.value = '0.2')); await p.click('#aiDone'); await sleep(200);
  check(/Cap \$0\.20 per run/.test(await body(p)) && /This is more than your cap/.test(await body(p)), 'a cap below the estimate is said before the start');
  const nb1 = M.bodies.length;
  await p.click('#aiContinue');
  await W(p, '/slow down\\. Retrying in 1 s/.test(document.getElementById("aiBody").innerText)', 10000);
  check(true, '429 with retry-after: "Anthropic asks us to slow down. Retrying in 1 s…"');
  await W(p, 'PV.aiInterp.state().phase !== "running"', 60000);
  const r5 = await E(p, '({ st: PV.aiInterp.state(), text: document.getElementById("aiBody").innerText })');
  check(r5.st.phase === 'capped' && r5.st.spentRun <= 0.2 && /The next point could pass your cap of \$0\.20\. Raise the cap or stop here; \d+ labels are saved\./.test(r5.text), 'the cap stops the run before it is passed: spent ' + r5.st.spentRun.toFixed(4) + ' of $0.20 (' + (M.bodies.length - nb1) + ' requests)');
  await p.screenshot({ path: DIR + '/ai_6_capped.png' });
  M.fail = { status: 529 };                        // every request answers 529 until the run pauses
  await p.click('#aiChange2'); await p.$eval('#aiCap', (el) => (el.value = '5')); await p.click('#aiDone'); await sleep(150);
  await p.click('#aiResume');
  await W(p, 'PV.aiInterp.state().phase === "paused"', 30000);
  const busy = M.bodies.length;
  check(/Anthropic is busy\. The run is paused; press Resume to try again\./.test(await body(p)), '529 again and again (three retries with a growing wait): paused, "Anthropic is busy…"');
  M.fail = 'abort';
  await p.click('#aiResume');
  await W(p, 'PV.aiInterp.state().phase === "paused"', 30000);
  check(/Could not reach api\.anthropic\.com\. Check your connection; the run is paused\./.test(await body(p)), 'a lost connection: paused, "Could not reach api.anthropic.com…"');
  M.fail = null;
  await p.click('#aiResume');
  await W(p, 'PV.aiInterp.state().phase === "done"', 60000); await sleep(200);
  const r6 = await E(p, '({ c: PV.aiInterp.counts(), text: document.getElementById("aiBody").innerText, btn: document.getElementById("aiBtn").innerText })');
  check(r6.c.allLeft === 0 && r6.c.allDone === 33 && /AI labels: 33 of 35 points/.test(r6.text) && !/Continue with the remaining/.test(r6.text), 'Resume finishes the run: 33 of 35 points have an AI label (1 declined, 1 that did not fit); nothing is sent twice');
  const sentAgain = M.bodies.slice(nb1).map((b) => M.valuesToId[(b.messages[0].content.find((c) => c.type === 'text').text).replace(/^Values at the point: /, '').split('.\n')[0]]);
  check(!sentAgain.some((id) => pilot.includes(id) || id === spareFor), 'the points of the pilot are not sent again');
  await p.screenshot({ path: DIR + '/ai_7_done.png' });
  await p.click('#aiDlLabels'); await p.click('#aiDlRecord'); await sleep(300);
  const dl2 = await E(p, 'window.__dl.slice()');
  dl2.forEach((f) => fs.writeFileSync(DIR + '/' + f.name, f.text));

  /* ---------- 6. a person labels a few points; both open in compare.html ---------- */
  await p.click('#aiClose');
  await step(p, 5); await p.type('#iid', 'interp-h'); await sleep(200);
  await p.click('#startBtn'); await W(p, 'document.querySelector("#s-label.on") && PV.state.order.length');
  const human = await E(p, 'PV.state.order.slice(0, 5)');
  check(JSON.stringify(human) === JSON.stringify(pilot), 'a person gets the points in the same random order as the AI interpreter');
  for (const k of ['1', '3', '1', '7', '3', '5']) { await p.keyboard.press(k); await p.keyboard.press('h'); await p.keyboard.press('Enter'); await sleep(120); }
  check(await E(p, '!!document.getElementById("lguide") && /Woody vegetation/.test(document.getElementById("lguide").textContent)'), 'the person sees the same class descriptions under "Class guide"');
  await p.screenshot({ path: DIR + '/ai_8_person_guide.png' });
  fs.writeFileSync(DIR + '/ai_points_interp-h_labels.csv', await E(p, 'PV._test.labelsCsv()'));
  fs.writeFileSync(DIR + '/ai_points_interp-h_record.json', await E(p, 'PV._test.recordJson()'));
  check(await E(p, '!Object.keys(localStorage).some((k) => /^pv1:projects$/.test(k) && /ai-opus/.test(localStorage.getItem(k)))'), 'the AI interpreter is not listed as a saved project on the start page');

  const c = await openPage('compare.html');
  await (await c.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(c, 'PV.cmpState.map || PV.cmpState.mapErr');
  await step(c, 1);
  await (await c.$('#lfile')).uploadFile(DIR + '/ai_points_ai-opus-5-5_labels.csv', DIR + '/ai_points_ai-opus-5-5_record.json', DIR + '/ai_points_interp-h_labels.csv', DIR + '/ai_points_interp-h_record.json');
  await W(c, 'PV.cmpState.labels.length===2 && PV.cmpState.records.length===2', 30000); await sleep(300);
  const cl = await E(c, '({ ids: PV.cmpState.labels.map((L) => L.interp), err: PV.cmpState.labelsErr, fails: PV._cmp.checks().filter((x) => x.st === "fail").map((x) => x.t) })');
  check(cl.ids.join(',') === 'ai-opus-5-5,interp-h' && !cl.err && !cl.fails.length, 'compare.html reads the AI labels and record as one more interpreter, next to the person (' + cl.ids.join(', ') + ')');
  await step(c, 2); await W(c, 'PV.cmpState.sample.state==="done"||PV.cmpState.sample.state==="error"'); await sleep(200);
  await step(c, 3); await c.click('#confirmMap'); await sleep(150);
  await step(c, 4); await c.click('#dsrs'); await sleep(300);
  await step(c, 5); await W(c, 'PV.cmpState.html', 60000); await sleep(800);
  const rp = await E(c, '(() => { const M = PV.cmpState.model; const g = M.agreement[0]; return { n: M.interpreters.length, common: g && g.common, a: g && g.a, b: g && g.b, body: document.getElementById("rframe").contentDocument.body.innerText }; })()');
  check(rp.n === 2 && rp.a === 'ai-opus-5-5' && rp.b === 'interp-h' && rp.common >= 3, 'the report computes agreement between the AI interpreter and the person on their common points (' + rp.common + ')');
  check(/AI interpreter/.test(rp.body) && /Claude Opus 5\.5/.test(rp.body), 'the report names the AI interpreter and its model');
  await c.screenshot({ path: DIR + '/ai_9_compare.png' });

  /* ---------- 7. Resolve disagreements in compare.html: a person decides, a blind AI second look helps ---------- */
  const rd = (f) => fs.readFileSync(DIR + '/' + f, 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
  const labA = new Map(rd('ai_points_ai-opus-5-5_labels.csv').map((r) => [r[0], r[1]])), labH = new Map(rd('ai_points_interp-h_labels.csv').map((r) => [r[0], r[1]]));
  const disIds = [...labA.keys()].filter((id) => labA.get(id) && labH.get(id) && labA.get(id).toLowerCase() !== labH.get(id).toLowerCase()).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  await step(c, 1); await sleep(200);
  const l7 = await E(c, 'document.getElementById("stepBody").innerText');
  check(disIds.length >= 3 && l7.includes('Interpreters disagree on ' + disIds.length + ' points.') && /Resolve them/.test(l7), 'step 2 has one line: "Interpreters disagree on ' + disIds.length + ' points. Resolve them"');
  await c.click('#aiBtn'); await sleep(200);
  await c.type('#aiKey', KEY); await c.click('#aiConnect'); await W(c, 'PV.ai.connected()', 10000); await sleep(300);
  const j0 = await body(c);
  check(/Second look at \d+ disagreements/.test(j0) && /Open the raster in Resolve disagreements first/.test(j0) && /Ask the assistant/.test(j0), 'compare.html: the AI panel offers the second look (the raster first) and the assistant');
  await c.screenshot({ path: DIR + '/ai_10_compare_panel.png' });
  await c.click('#ajOpen'); await W(c, 'document.querySelector("#s-resolve.on")', 5000); await sleep(200);
  const r7 = await E(c, '({ cards: document.querySelectorAll(".rscard").length, imgs: document.querySelectorAll(".rscard img").length, guide: !!document.querySelector("#s-resolve .gbox"), sel: document.querySelectorAll(".rsdec .cb.sel").length })');
  check(r7.cards === disIds.length && r7.imgs === 0 && r7.guide && r7.sel === 0, 'Resolve disagreements: one card per point (' + r7.cards + '), a "What goes here" box, nothing decided, no images before the raster');
  await c.click('#rc-' + disIds[0] + ' [data-dec]'); await sleep(200);
  check(await E(c, '!Object.keys(PV.aiJudge._test.J.decisions).length && /Type your id first/.test(document.getElementById("toast").textContent)'), 'a decision without an id is refused: "Type your id first: a pseudonym, never a name."');
  await c.type('#rsAdj', 'adj-01');
  await (await c.$('#rsFiles')).uploadFile(RAS);
  await W(c, 'document.querySelectorAll(".rscard img").length + document.querySelectorAll(".rscard .rsimg .note").length >= ' + disIds.length, 60000);
  const r7b = await E(c, '({ from: (document.querySelector(".rsfrom") || {}).innerText, err: (document.querySelector("#rsBody .err") || {}).innerText })');
  check(!r7b.err && /from the record of/.test(r7b.from || ''), 'the raster opens; views, zoom levels and stretch come from a project record of step 2 ("' + r7b.from + '")');
  await W(c, '/About \\$/.test(document.getElementById("aiBody").innerText)', 10000);
  const j1 = await body(c);
  check(/Claude Opus 5\.5, high effort\. About \$[\d.]+ for \d+ points/.test(j1) && /Claude Opus 5\.5 · High effort/.test(j1) && /Same model as ai-opus-5-5\. A model tends to side with its own labels; choose another model under Change\./.test(j1), 'the second look: Claude Opus 5.5 at high effort by default, with an estimate, and one line that it is the model of ai-opus-5-5 (at another effort)' + (process.env.PV_DEBUG ? ' [' + j1 + ']' : ''));
  await E(c, 'PV.ai.setSettings({ effort: "medium" })'); await sleep(300);
  check(/Same model as ai-opus-5-5\./.test(await body(c)), 'at medium effort too: "Same model as ai-opus-5-5. A model tends to side with its own labels; choose another model under Change."');
  await E(c, 'PV.ai.setSettings({ model: "claude-sonnet-5-5", effort: "" })'); await sleep(300);
  check(!/Same model as/.test(await body(c)), 'with another model (Sonnet) the line goes');
  await E(c, 'PV.ai.setSettings({ model: "claude-opus-5-5" })'); await sleep(300);
  await E(c, 'PV.ai.setSettings({ effort: "" })'); await sleep(300);
  const ansLab = {};
  disIds.forEach((id, k) => { ansLab[id] = CLASSES[(k + 2) % CLASSES.length]; M.answers[id] = [k === 1 ? { stop: 'refusal' } : { label: ansLab[id], conf: 'medium' }]; });
  const nbJ = M.bodies.length, usdJ0 = M.usd;
  await c.click('#ajStart');
  await W(c, 'PV.aiJudge.state().phase === "done"', 60000); await sleep(300);
  const jb = M.bodies.slice(nbJ), usdJ = M.usd - usdJ0;
  const jsent = JSON.stringify(jb, (k, v) => (k === 'data' ? '<image>' : v));
  const leakIds = rows.map((r) => r[0]).filter((id) => jsent.includes(id)), leakCo = COORDS.filter((x) => jsent.includes(x));
  check(jb.length === disIds.length && jb.every((b) => b.output_config.effort === 'high' && b.messages.length === 1 && b.messages[0].content[0].type === 'image'), 'one request per disagreement (' + jb.length + '), with the image grid, effort high, no history');
  check(!leakIds.length && !leakCo.length && !/interp-h|ai-opus-5-5|Test answer from the mock|EPSG|32635/.test(jsent), 'blind: no request carries a label of an interpreter, an interpreter id, a note, a point id, a coordinate or the coordinate system');
  check(jb[0].system[0].text === b1.system[0].text && jb[0].system[1].text === b1.system[1].text && JSON.stringify(jb[0].output_config.format) === JSON.stringify(b1.output_config.format), 'the second look uses the same prompt, protocol and schema as the AI interpreter');
  const r7c = await E(c, '(() => { const J = PV.aiJudge._test.J; return { second: J.second, sel: document.querySelectorAll(".rsdec .cb.sel").length, marks: document.querySelectorAll(".rsdec .aimark").length, declined: /declined this point/.test(document.getElementById("rsBody").innerText), dec: Object.keys(J.decisions).length }; })()');
  check(Object.keys(r7c.second).length === disIds.length && r7c.second[disIds[1]].declined && r7c.declined && r7c.second[disIds[0]].label === ansLab[disIds[0]], 'every point has its second look; the refusal shows as "declined this point"' + (process.env.PV_DEBUG ? ' [' + JSON.stringify(r7c) + ']' : ''));
  check(r7c.sel === 0 && r7c.dec === 0 && r7c.marks === disIds.length - 1, 'the AI decides nothing: no class is selected; the class it chose carries an "AI" mark');
  await c.screenshot({ path: DIR + '/ai_11_resolve.png', fullPage: true });
  const decided = {};
  for (const [k, id] of disIds.slice(0, -1).entries()) { const lab = k === 0 ? ansLab[id] : labH.get(id); decided[id] = lab; await c.click('#rc-' + id + ' [data-dec="' + lab + '"]'); await sleep(120); }
  const prog = await E(c, 'document.getElementById("rsProg").innerText');
  check(prog.includes((disIds.length - 1) + ' of ' + disIds.length + ' decided'), 'only clicks decide: "' + prog.trim() + '"');
  await E(c, 'window.__dl = []');
  await c.click('#rsDlL'); await c.click('#rsDlD'); await sleep(500);
  const dl7 = await E(c, 'window.__dl.slice()');
  const dcsv = dl7.find((f) => /_labels\.csv$/.test(f.name)), djson = dl7.find((f) => /_decisions\.json$/.test(f.name));
  const dmap = new Map(dcsv.text.trim().split('\r\n').slice(1).map((l) => l.split(',')).map((r) => [r[0], r]));
  check(dcsv.name === 'ai_points_decided-adj-01_labels.csv' && [...dmap.values()].every((r) => r[4] === 'decided-adj-01') && Object.entries(decided).every(([id, lab]) => dmap.get(id)[1] === lab) && dmap.get(disIds[disIds.length - 1])[1] === '', 'decided labels CSV: interpreter decided-adj-01, the decision at each decided point, no label where nothing is decided yet');
  const agreeId = [...labA.keys()].find((id) => labA.get(id) && labA.get(id) === labH.get(id)), soloId = [...labA.keys()].find((id) => labA.get(id) && !labH.get(id));
  check((!agreeId || dmap.get(agreeId)[1] === labA.get(agreeId)) && !!soloId && dmap.get(soloId)[1] === labA.get(soloId), 'where only one interpreter gave a label (' + soloId + ')' + (agreeId ? ' or both gave the same (' + agreeId + ')' : '') + ', that label');
  const DJ = JSON.parse(djson.text);
  check(djson.name === 'ai_points_decided-adj-01_decisions.json' && DJ.kind === 'point-verification-decisions' && DJ.blind === false && DJ.points.length === disIds.length && DJ.points[0].ai_second_look.label === ansLab[disIds[0]] && DJ.points[0].decision.adjudicator === 'adj-01' && DJ.ai.blind === true && Math.abs(DJ.ai.cost_usd - usdJ) < 1e-5 && /^[0-9a-f]{64}$/.test(DJ.ai.protocol_sha256), 'decisions JSON: every label, the AI second look, the decision and who made it; AI cost ' + DJ.ai.cost_usd.toFixed(6) + ' = mock ' + usdJ.toFixed(6) + ' USD');
  await c.click('#rsUse'); await W(c, 'PV.cmpState.labels.length === 3', 10000); await sleep(300);
  const r7d = await E(c, '({ ids: PV.cmpState.labels.map((L) => L.interp), setup: !!document.querySelector("#s-setup.on"), step: PV.cmpState.step, text: document.getElementById("stepBody").innerText })');
  check(r7d.ids.includes('decided-adj-01') && r7d.setup && r7d.step === 1 && r7d.text.includes('Interpreters disagree on ' + disIds.length + ' points.'), '"Use the decided labels in this comparison" adds interpreter decided-adj-01 and goes back to step 2; the decided labels are not counted as a disagreement');
  await step(c, 2); await W(c, 'PV.cmpState.sample.state==="done"||PV.cmpState.sample.state==="error"', 30000); await sleep(200);
  await step(c, 3); if (await c.$('#confirmMap')) await c.click('#confirmMap'); await sleep(150);
  await step(c, 4); if (await c.$('#dsrs')) await c.click('#dsrs'); await sleep(300);
  await step(c, 5); await W(c, 'PV.cmpState.html', 60000); await sleep(800);
  const rep7 = await E(c, 'document.getElementById("rframe").contentDocument.body.innerText');
  const looked = Object.keys(decided).filter((id) => id !== disIds[1]), agreed = looked.filter((id) => decided[id] === ansLab[id]).length;
  check(/Adjudication/.test(rep7) && /decided by adj-01, a person/.test(rep7) && /not blind/.test(rep7) && rep7.includes('The decision matched it at ' + agreed + ' of ' + looked.length + ' points') && /as interpreter decided-adj-01/.test(rep7), 'the report has an Adjudication section: who decided, not blind, the blind second look, matched at ' + agreed + ' of ' + looked.length + ' points');

  /* ---------- 8. the assistant ---------- */
  await E(c, FAKE_FS);
  await E(c, 'new Promise((res) => { const cv = document.createElement("canvas"); cv.width = 300; cv.height = 200; const x = cv.getContext("2d"); x.fillStyle = "#4a7"; x.fillRect(0, 0, 300, 200); cv.toBlob((b) => { window.__fs.set("photo.png", b); res(); }, "image/png"); })');
  await E(c, 'PV.aiUi.open()'); await sleep(200);
  check(await E(c, '!document.getElementById("aiChat").hidden && document.querySelectorAll("[data-ask]").length === 2'), 'the assistant sits under the main card of the panel, with two suggestions');
  CH.plan.push({ blocks: [{ type: 'thinking' }, { type: 'text', text: 'Let me look at the checks.' }, { type: 'tool_use', name: 'get_app_state', input: {} }] },
    { blocks: [{ type: 'thinking' }, { type: 'tool_use', name: 'go_to_step', input: { step: 'Report' } }] },
    { blocks: [{ type: 'text', text: 'Your setup is complete. **Check** the mapping:\n- step 4 is open\n- then build the report' }] });
  const nc0 = CH.bodies.length;
  await c.click('[data-ask="Check my setup and tell me what to fix."]');
  await W(c, '!PV.aiChat.busy() && /Your setup is complete/.test(document.getElementById("acLog").innerText)', 20000); await sleep(200);
  const cb = CH.bodies.slice(nc0);
  const t1 = await E(c, '({ log: document.getElementById("acLog").innerText, step: PV.cmpState.step, html: document.getElementById("acLog").innerHTML })');
  check(cb.length === 3 && t1.step === 5 && /Looked at the steps and checks/.test(t1.log) && /Opened the step Report/.test(t1.log) && /<li>step 4 is open<\/li>/.test(t1.html), 'a tool loop of 3 requests: get_app_state, go_to_step (the page moves to Report), then the answer with its list');
  const b0c = cb[0];
  check(b0c.stream === true && b0c.model === 'claude-opus-5-5' && b0c.output_config.effort === 'low' && b0c.tool_choice.type === 'auto' && b0c.cache_control.type === 'ephemeral' && b0c.max_tokens === 8000 && !('temperature' in b0c) && !('thinking' in b0c) && b0c.tools.every((t) => t.strict === true && t.eager_input_streaming === true && t.input_schema.additionalProperties === false), 'request: streamed, effort low, tool_choice auto, strict tools with eager input streaming, cache_control, no temperature or thinking parameter');
  check(b0c.tools.map((t) => t.name).join(',') === 'get_app_state,explain_step,go_to_step,open_disagreements,open_folder,list_folder,read_image,write_result', 'tools on compare.html: ' + b0c.tools.map((t) => t.name).join(', '));
  const am = cb[1].messages[1], tr1 = cb[1].messages[2].content[0], appS = JSON.parse(tr1.content);
  check(am.role === 'assistant' && am.content.length === 3 && am.content[0].type === 'thinking' && am.content[0].signature === CH.sent[nc0][0].signature && am.content[1].text === 'Let me look at the checks.' && am.content[2].id === CH.sent[nc0][2].id && tr1.type === 'tool_result' && tr1.tool_use_id === CH.sent[nc0][2].id, 'the answer goes back unchanged, thinking block and signature included, followed by the tool result');
  check(appS.page === 'Compare and report' && appS.checks.length > 3 && appS.files.labels.length === 3 && !COORDS.some((x) => tr1.content.includes(x)), 'get_app_state: page, steps, the lines of Checks and the file names; no coordinates');
  await W(c, 'PV.cmpState.html', 60000);                 // the report step builds the report again
  CH.plan.push({ blocks: [{ type: 'tool_use', name: 'write_result', input: { kind: 'report', name: '' } }] }, { blocks: [{ type: 'text', text: 'I need a folder first.' }] });
  const nc1 = CH.bodies.length;
  await c.type('#acIn', 'Save the report to my folder'); await c.keyboard.press('Enter');
  await W(c, '!PV.aiChat.busy() && /I need a folder first/.test(document.getElementById("acLog").innerText)', 20000);
  const wr0 = CH.bodies[nc1 + 1].messages.slice(-1)[0].content[0];
  check(wr0.is_error === true && /No folder is allowed, so nothing was written/.test(wr0.content) && await E(c, 'window.__fsWrites.length === 0 && window.__picks === 0 && !document.querySelector("#acLog [data-acok]")'), 'write_result without a folder is refused: nothing written, no dialog, an error result for the model');
  CH.plan.push({ blocks: [{ type: 'tool_use', name: 'open_folder', input: {} }] }, { blocks: [{ type: 'tool_use', name: 'write_result', input: { kind: 'report', name: '' } }] },
    { blocks: [{ type: 'tool_use', name: 'write_result', input: { kind: 'report', name: '' } }] }, { blocks: [{ type: 'tool_use', name: 'write_result', input: { kind: 'tables', name: 'tables.csv' } }] }, { blocks: [{ type: 'text', text: 'Done.' }] });
  await c.type('#acIn', 'Use a folder'); await c.keyboard.press('Enter');
  await W(c, '/Allow access to a folder/.test(document.getElementById("acLog").innerText)', 10000);
  check(await E(c, 'window.__picks === 0'), 'open_folder shows a card first; the folder dialog opens only on the click');
  await c.click('#acLog [data-acok]');
  const lastCard = '[...document.querySelectorAll("#acLog .acc")].pop().innerText';
  /* since 0.4.5 the file of a report whose warnings are not accepted is named _DRAFT, also when the assistant writes it */
  const drf = await E(c, 'PV.cmpState.model.meta.draft ? "_DRAFT" : ""');
  await W(c, 'document.querySelectorAll("#acLog [data-acok]").length === 1 && /Write .*_ACCURACY_REPORT' + drf + '\\.html \\([\\d.]+ [KM]B\\) to the folder "results"\\?/.test(' + lastCard + ')', 10000);
  check(await E(c, 'window.__picks === 1 && window.__fsWrites.length === 0') && drf === '_DRAFT', 'before Write nothing is written: "' + (await E(c, lastCard)).split('\n')[0] + '"');
  await c.screenshot({ path: DIR + '/ai_12_confirm_write.png' });
  await c.click('#acLog [data-acno]');
  await W(c, 'document.querySelectorAll("#acLog [data-acok]").length === 1 && /ACCURACY_REPORT/.test(' + lastCard + ')', 10000);
  check(await E(c, 'window.__fsWrites.length === 0'), 'Cancel: nothing written');
  await c.click('#acLog [data-acok]');
  await W(c, 'window.__fsWrites.length === 1 && document.querySelectorAll("#acLog [data-acok]").length === 1 && /tables\\.csv/.test(' + lastCard + ')', 10000);
  await c.click('#acLog [data-acok]');
  await W(c, '!PV.aiChat.busy() && /Done\\./.test(document.getElementById("acLog").innerText)', 20000);
  const fsw = await E(c, '({ writes: window.__fsWrites.slice(), report: window.__fs.get(window.__fsWrites[0]) === PV.cmpState.html, tables: (window.__fs.get("tables.csv") || "").length })');
  const msgs3 = JSON.stringify(CH.bodies[CH.bodies.length - 1].messages);
  check(fsw.writes.length === 2 && fsw.report && fsw.tables > 100 && msgs3.includes('The user chose not to write') && msgs3.includes('Wrote tables.csv'), 'Write: the files hold what the page made (' + fsw.writes.join(', ') + '); the model is told about the Cancel and the writes');
  CH.plan.push({ blocks: [{ type: 'tool_use', name: 'write_result', input: { kind: 'report', name: '' } }] }, { blocks: [{ type: 'tool_use', name: 'read_image', input: { name: 'photo.png' } }] }, { blocks: [{ type: 'text', text: 'A green field.' }] });
  await c.type('#acIn', 'Again, and look at photo.png'); await c.keyboard.press('Enter');
  await W(c, 'document.querySelectorAll("#acLog [data-acok]").length === 1', 10000);
  check(/It replaces the file of that name that is there now/.test(await E(c, lastCard)), 'writing over a file says so: "It replaces the file of that name that is there now"');
  await c.click('#acLog [data-acno]');
  await W(c, 'document.querySelectorAll("#acLog [data-acok]").length === 1 && /Send photo\\.png to Anthropic\\?/.test(' + lastCard + ')', 10000);
  const nImg = CH.bodies.length;
  await c.click('#acLog [data-acok]');
  await W(c, '!PV.aiChat.busy() && /A green field/.test(document.getElementById("acLog").innerText)', 20000);
  const imgRes = CH.bodies[nImg].messages.slice(-1)[0].content[0];
  check(Array.isArray(imgRes.content) && imgRes.content[1].type === 'image' && imgRes.content[1].source.media_type === 'image/png' && /300 x 200 px/.test(imgRes.content[0].text) && await E(c, 'window.__fsWrites.length === 2'), 'read_image: after Send the image goes to the model as an image block (300 x 200 px); the cancelled overwrite wrote nothing');
  const lenBefore = await E(c, 'PV.aiChat._test.chat.messages.length');
  CH.plan.push({ blocks: [{ type: 'text', text: '' }], stop: 'refusal' });
  await c.type('#acIn', 'Something odd'); await c.keyboard.press('Enter');
  await W(c, '!PV.aiChat.busy() && /The model declined to answer this/.test(document.getElementById("acLog").innerText)', 20000);
  check(await E(c, 'PV.aiChat._test.chat.messages.length') === lenBefore && await E(c, 'document.getElementById("acIn").value') === 'Something odd', 'refusal: "The model declined to answer this. Ask in another way."; the history stays as it was and the question is back in the box');
  await E(c, 'document.getElementById("acIn").value = ""');
  CH.plan.push({ blocks: [{ type: 'tool_use', name: 'go_to_step', input: { step: 'Nowhere' } }, { type: 'tool_use', name: 'explain_step', raw: '{"step": "Rep' }] }, { blocks: [{ type: 'text', text: 'Sorry.' }] });
  const nBad = CH.bodies.length;
  await c.type('#acIn', 'Go somewhere'); await c.keyboard.press('Enter');
  await W(c, '!PV.aiChat.busy() && /Sorry\\./.test(document.getElementById("acLog").innerText)', 20000);
  const badRes = CH.bodies[nBad + 1].messages.slice(-1)[0].content;
  check(badRes.length === 2 && badRes[0].is_error && /step must be one of/.test(badRes[0].content) && badRes[1].is_error && /INVALID_JSON/.test(badRes[1].content), 'a tool input outside the schema and one that is not JSON do not run; both come back as errors in one message');
  await E(c, 'PV.ai.setSettings({ cap: 0.001 })');
  const nCap = CH.bodies.length;
  await c.type('#acIn', 'One more'); await c.keyboard.press('Enter'); await sleep(500);
  check(CH.bodies.length === nCap && /The next answer could pass your cap of \$0\.001/.test(await E(c, 'document.getElementById("acLog").innerText')), 'the cap: no request is sent when the next answer could pass it');
  await E(c, 'PV.ai.setSettings({ cap: 2 }); document.getElementById("acIn").value = ""');
  const ctr = (await E(c, 'PV.ai.traceText("chat")')).trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.action === 'chat');
  check(!(await E(c, 'PV.ai.traceText()')).includes('"action":"chat"'), 'the assistant has its own trace: the trace of the second look holds no assistant request');
  const ctrUsd = ctr.reduce((a, e) => a + e.usd, 0);
  check(ctr.length === CH.bodies.length - nc0 && Math.abs(ctrUsd - CH.usd) < 1e-6 && ctr.some((e) => e.tool_calls.some((t) => t.name === 'write_result' && t.ok)) && !JSON.stringify(ctr).includes('green field') && !JSON.stringify(ctr).includes('Check my setup'), 'trace: one line per assistant request with tool names, tokens and cost (' + ctrUsd.toFixed(6) + ' = mock ' + CH.usd.toFixed(6) + ' USD), never the text');
  lk = await leak(c);
  check(!lk.ls && !lk.dom && !lk.inp && !lk.pv && !lk.files && !(await E(c, 'JSON.stringify([...window.__fs.values()].filter((v) => typeof v === "string"))')).includes(KEY), 'the key is in no file of the folder, no download and nowhere in the page');
  await c.screenshot({ path: DIR + '/ai_13_assistant.png' });

  /* start_ai_labelling on the labelling page: a card with the cost, and nothing starts before Start */
  const q = await openPage();
  await (await q.$('#projFile')).uploadFile(DIR + '/ai_project.json'); await W(q, 'document.querySelector("#s-setup.on")');
  await (await q.$('#rfile')).uploadFile(RAS); await W(q, 'PV.state.R');
  await step(q, 2); await (await q.$('#pfile')).uploadFile(DIR + '/ai_points.csv'); await W(q, 'PV.state.built');
  await q.click('#aiBtn'); await sleep(200);
  await q.type('#aiKey', KEY); await q.click('#aiConnect'); await W(q, 'PV.ai.connected()', 10000);
  await E(q, 'PV.ai.setSettings({ model: "claude-haiku-5-5" })'); await sleep(300);
  CH.plan.push({ blocks: [{ type: 'tool_use', name: 'start_ai_labelling', input: { points: 'pilot' } }] }, { blocks: [{ type: 'text', text: 'Not started.' }] },
    { blocks: [{ type: 'tool_use', name: 'start_ai_labelling', input: { points: 'pilot' } }] }, { blocks: [{ type: 'text', text: 'Started.' }] });
  await q.type('#acIn', 'Label the points with AI'); await q.keyboard.press('Enter');
  await W(q, '/Label 25 points with Claude Haiku 5\\.5\\?/.test(document.getElementById("acLog").innerText)', 60000);
  const sq = await E(q, '({ phase: PV.aiInterp.state().phase, card: [...document.querySelectorAll("#acLog .acc")].pop().innerText })');
  check(sq.phase === 'idle' && /About \$[\d.]+ \(up to \$[\d.]+\)\. Cap: \$2\.00 per run\./.test(sq.card), 'start_ai_labelling: a card with the points and the cost ("' + (sq.card.match(/About[^\n]*/) || [''])[0] + '"); nothing has started');
  await q.click('#acLog [data-acno]');
  await W(q, '!PV.aiChat.busy() && /Not started\\./.test(document.getElementById("acLog").innerText)', 20000);
  check(await E(q, 'PV.aiInterp.state().phase') === 'idle', 'Not now: the run does not start');
  const nbQ = M.bodies.length;
  await q.type('#acIn', 'Yes, label them'); await q.keyboard.press('Enter');
  await W(q, 'document.querySelectorAll("#acLog [data-acok]").length === 1', 20000);
  await q.click('#acLog [data-acok]');
  await W(q, 'PV.aiInterp.state().phase === "done"', 60000); await sleep(200);
  const qb = M.bodies.slice(nbQ);
  check(qb.length >= 25 && qb.every((b) => b.model === 'claude-haiku-5-5') && await E(q, 'PV.aiInterp.state().id') === 'ai-haiku-5-5', 'Start: the AI interpreter labels the pilot with Claude Haiku 5.5 (' + qb.length + ' requests, id ai-haiku-5-5)');
  await E(q, 'PV.ai.setSettings({ model: "claude-opus-5-5" })');
  await q.close();

  /* a browser without folder access: no folder tools; explain_step on sample.html */
  const sp = await browser.newPage();
  sp.setDefaultNavigationTimeout(120000);
  sp.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await sp.evaluateOnNewDocument(() => { try { Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true }); } catch (e) { /* ignore */ } });
  await attachMock(sp);
  await sp.goto('file:///' + ROOT + '/sample.html');
  await sp.click('#aiBtn'); await sleep(200);
  await sp.type('#aiKey', KEY); await sp.click('#aiConnect'); await W(sp, 'PV.ai.connected()', 10000); await sleep(200);
  const sb0 = await body(sp);
  check(/Low effort/.test(sb0) && !/Second look|Label with AI/.test(sb0) && /Ask the assistant/.test(sb0), 'sample.html: the panel holds only the assistant (low effort by default)');
  CH.plan.push({ blocks: [{ type: 'tool_use', name: 'explain_step', input: { step: 'Design' } }] }, { blocks: [{ type: 'text', text: 'Choose the design.' }] });
  const nS = CH.bodies.length;
  await sp.type('#acIn', 'What is the Design step?'); await sp.keyboard.press('Enter');
  await W(sp, '!PV.aiChat.busy() && /Choose the design/.test(document.getElementById("acLog").innerText)', 20000);
  const sTools = CH.bodies[nS].tools.map((t) => t.name), sRes = CH.bodies[nS + 1].messages.slice(-1)[0].content[0].content;
  check(sTools.join(',') === 'get_app_state,explain_step,go_to_step' && /^Design \(check\)/.test(sRes) && /What to do|Good to know/.test(sRes), 'without folder access the folder tools are not offered (' + sTools.join(', ') + '); explain_step returns the "What goes here" text of Design');
  await sp.screenshot({ path: DIR + '/ai_14_sample_assistant.png' });
  await sp.close();

  check(!errs.length, 'no JavaScript errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
  await browser.close();
  console.log(failures ? '\n' + failures + ' FAILED' : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
