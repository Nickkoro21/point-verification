// Point Verification: checks of the fixes made for 0.3.0 and 0.4.0 (mocked Anthropic API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_release.js      (after tests/e2e_ai.js, whose label files and records it reuses)
// The assistant counts a broken or stopped answer against the cap and the tab; the assistant has its own trace; a project
// whose image came from "find free satellite imagery" can load it in Resolve disagreements; Continue of step 1 is a plain
// button until a raster is open, and while Find imagery is open (also with a raster, 0.4.0); a point whose retry does not fit under the cap is not sent again in the same run, in
// the AI interpreter and in the AI second look of Resolve disagreements.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..').replace(/\\/g, '/'), DEMO = ROOT + '/demo', AI = ROOT + '/tests/_shots/ai', OUT = ROOT + '/tests/_shots/release';
const EDGE = process.env.PV_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', RAS = DEMO + '/sentinel2_l2a_lesvos_demo.tif';
const KEY = 'sk-ant-test-good-0123456789abcdef';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { if (!ok) failures++; console.log((ok ? '   ok  ' : ' FAIL  ') + msg); };
fs.mkdirSync(OUT, { recursive: true });

/* a mock of api.anthropic.com inside the page: the models list, and streams that send message_start (40,000 input
   tokens) and then end without message_delta, break, or wait until the user presses Stop */
const FETCH_MOCK = `(() => {
  const real = window.fetch, enc = new TextEncoder();
  window.__streamMode = 'nodelta';
  const sse = (e) => enc.encode('event: ' + e.type + '\\ndata: ' + JSON.stringify(e) + '\\n\\n');
  window.fetch = async (url, o) => {
    url = String(url);
    if (!url.startsWith('https://api.anthropic.com')) return real(url, o);
    const H = { 'content-type': 'application/json', 'request-id': 'req_x' };
    if (/\\/v1\\/models/.test(url)) return new Response(JSON.stringify({ data: [{ id: 'claude-sonnet-5-6' }, { id: 'claude-opus-5-6' }, { id: 'claude-haiku-5-5' }], has_more: false }), { status: 200, headers: H });
    if (/count_tokens/.test(url)) return new Response(JSON.stringify({ input_tokens: 1000 }), { status: 200, headers: H });
    const mode = window.__streamMode, signal = o && o.signal;
    const body = new ReadableStream({ start(c) {
      c.enqueue(sse({ type: 'message_start', message: { id: 'msg_1', model: 'claude-sonnet-5-6', content: [], usage: { input_tokens: 40000, output_tokens: 1 } } }));
      if (mode === 'nodelta') { c.enqueue(sse({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })); c.enqueue(sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Half an answer' } })); c.close(); }
      else if (mode === 'break') setTimeout(() => c.error(new TypeError('network error')), 50);
      else if (signal) signal.addEventListener('abort', () => c.error(new DOMException('The user aborted a request.', 'AbortError')));
    } });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_s' } });
  };
})()`;

/* the AI interpreter in a vm with stubs: point A stops at max_tokens and its retry does not fit under the cap */
async function deferredRun() {
  const ls = new Map(), sent = [], labels = {}, win = {};
  const PV = (win.PV = { fmtLen: () => '1 m', magLabel: (m) => 'x' + m, views: { byKey: () => ({ name: 'RGB' }), rangeText: () => '' } });
  PV.ai = {
    settings: { model: 'claude-sonnet-5-6', image: 'standard', fallbacks: false, cap: 0.13 }, model: () => ({ effort: 'low' }), effortOf: () => 'low',
    worstCost: (id, inTok, maxTok) => (inTok * 5 + maxTok * 20) / 1e6, money: (u) => '$' + u.toFixed(2),
    bindTrace: () => {}, traceAdd: () => {}, emit: () => {}, learnOut: () => {}, outEstimate: () => 70, estimate: () => ({ usd: 0, upTo: 0 }), countTokens: async () => 1920,
    messages: async (body) => {
      const id = body.messages[0].content.find((c) => c.type === 'text').text.match(/Values at the point: (\w+)/)[1], mt = id === 'A';
      sent.push(id + ':' + body.max_tokens); await sleep(5);
      return { ok: true, usd: mt ? 0.03 : 0.01, tokens: { input: 1, output: 1, thinking: 0, cache_read: 0, cache_write: 0 }, stop: mt ? 'max_tokens' : 'end_turn', retries: 0,
        json: { content: [{ type: 'text', text: mt ? '{"label":"Tr' : JSON.stringify({ label: 'Tree', confidence: 'high', reason: 'x' }) }] } };
    }
  };
  const ctx = { order: ['A', 'B'], labels, storeKey: 'pv1:ai:test:ai-opus', mainIds: ['A', 'B'] };
  PV._ai = { prepare: async () => true, session: async () => ctx, replacements: () => [], point: (c, id) => ({ id, vals: id }), setLabel: (c, id, l) => { labels[id] = l; },
    view: () => ({ views: ['rgb'], mags: [1], classes: [{ name: 'Tree' }], unclear: false, roles: ['Red'], units: 'm', R: { px: 1 }, chipPx: 160 }) };
  PV.aiGrid = { layout: () => ({ chip: 160, w: 160, h: 160, tokens: 0 }), build: async () => ({ b64: '' }), valuesText: (r, v) => v, sha256b64: async () => 'h' };
  const box = { window: win, console, setTimeout, Promise, performance: { now: () => Date.now() },
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) } };
  vm.createContext(box);
  vm.runInContext(fs.readFileSync(ROOT + '/js/ai_interp.js', 'utf8'), box);
  const I = PV.aiInterp, wait = async () => { for (let i = 0; i < 200 && I.state().phase === 'running'; i++) await sleep(10); };
  await I.prepare(); I.start(); await wait();
  const st = I.state();
  check(st.phase === 'capped' && /could pass your cap of \$0\.13\. Raise the cap or stop here; 1 label is saved\./.test(st.msg) && sent.join(',') === 'A:3000,B:3000' && labels.B && !labels.A,
    'AI interpreter: a point whose retry does not fit under the cap is not sent again in the same run (' + sent.join(',') + '); the run ends as capped: "' + st.msg + '"');
  PV.ai.settings.cap = 1; I.resume(); await wait();
  check(sent.slice(2).join(',') === 'A:3000,A:6000', 'Resume tries that point again, and its retry now fits (' + sent.slice(2).join(',') + ')');
}

(async () => {
  await deferredRun();
  if (!fs.existsSync(AI + '/ai_points_interp-h_record.json')) { console.log(' FAIL  run tests/e2e_ai.js first: its files in tests/_shots/ai are missing'); process.exit(1); }
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--allow-file-access-from-files'], defaultViewport: { width: 1440, height: 1000 }, timeout: 180000, protocolTimeout: 600000 });   // a loaded machine starts the browser slowly
  const errs = [];
  const open = async (url) => {
    const p = await browser.newPage();
    p.setDefaultNavigationTimeout(120000);
    p.on('pageerror', (e) => errs.push(url + ' pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(url + ' console: ' + m.text()); });
    await p.evaluateOnNewDocument(FETCH_MOCK);
    if (!/sample/.test(url)) await p.evaluateOnNewDocument(() => { try { sessionStorage.setItem('pv1:aipanel', 'lab'); } catch (e) { /* none */ } });   // the part of the panel with the AI interpreter is open
    await p.goto('file:///' + ROOT + '/' + url);
    await p.evaluate(() => { window.__dl = []; PV.download = (name, text) => window.__dl.push({ name, text }); });
    return p;
  };
  const E = (p, e) => p.evaluate(e);
  const W = (p, e, t) => p.waitForFunction(e, { timeout: t || 30000, polling: 100 });
  const connect = async (p) => { await p.click('#aiBtn'); await sleep(200); await p.type('#aiKey', KEY); await p.click('#aiConnect'); await W(p, 'PV.ai.connected()'); await sleep(400); };

  /* ---------- 1. the assistant: broken and stopped answers are billed, so they count ---------- */
  let p = await open('sample.html');
  check(await E(p, 'PV.VERSION') === '0.6.0', 'PV.VERSION is 0.6.0');
  await connect(p);
  const ask = async (mode, stopIt) => {
    await E(p, 'window.__streamMode = ' + JSON.stringify(mode));
    await p.type('#acIn', 'Question ' + mode); await p.keyboard.press('Enter');
    if (stopIt) { await sleep(300); await p.click('#acSend'); }
    await W(p, '!PV.aiChat.busy()'); await sleep(200);
    return E(p, '({ tab: PV.ai.spent(), chat: PV.aiChat._test.chat.spent, log: document.getElementById("acLog").innerText })');
  };
  const per = (40000 * 2 + 1 * 10) / 1e6, near = (a, b) => Math.abs(a - b) < 1e-5;       // Sonnet 5.6, the model of the assistant
  const a = await ask('nodelta');
  check(near(a.tab, per) && near(a.chat, per), 'an answer that ends before message_delta counts in the tab and the conversation (' + a.tab + ', ' + a.chat + ')');
  const b = await ask('break');
  check(near(b.tab, 2 * per) && near(b.chat, 2 * per) && /broke during the answer/.test(b.log), 'a connection that breaks after message_start counts too (' + b.tab + ', ' + b.chat + ')');
  const c = await ask('hang', true);
  check(near(c.tab, 3 * per) && near(c.chat, 3 * per), 'Stop after message_start counts too (' + c.tab + ', ' + c.chat + ')');
  const tr = await E(p, '({ main: PV.ai.traceText(), chat: PV.ai.traceText("chat") })');
  const lines = tr.chat.trim().split('\n').map((l) => JSON.parse(l));
  check(tr.main === '' && lines.length === 3 && lines.every((l) => l.action === 'chat') && near(lines.reduce((s, l) => s + l.usd, 0), 3 * per), 'the assistant has its own trace: 3 lines with their cost, none in the trace of a run');
  await p.click('#acChange'); await sleep(1500);          // the foot of the panel is behind "Change"
  const foot = await E(p, 'document.getElementById("aiFoot").innerText');
  check(/Assistant trace/.test(foot) && !/Download trace/.test(foot), 'the foot of the panel offers "Assistant trace" only (' + foot.replace(/\n/g, ' | ') + ')');
  await p.click('#aiChatTrace'); await sleep(100);
  const dl = await E(p, 'window.__dl.slice(-1)[0]');
  check(dl && dl.name === 'point-verification_assistant_trace.jsonl' && dl.text.trim().split('\n').length === 3 && !dl.text.includes(KEY) && !dl.text.includes('Question'), '"Assistant trace" downloads its own file, without the key or the text');
  await E(p, 'PV.ai.setAssist({ cap: 0.01 }); window.__streamMode = "nodelta"');
  await p.type('#acIn', 'Again'); await p.keyboard.press('Enter'); await sleep(500);
  check(/could pass your limit of \$0\.01/.test(await E(p, 'document.getElementById("acLog").innerText')), 'the cap holds over the billed answers: the next one is refused at a limit of $0.01');
  await p.close();

  /* ---------- 2. Continue of step 1 is plain until a raster is open ---------- */
  p = await open('index.html');
  await E(p, 'location.hash = "#step-1"'); await sleep(400);
  check(await E(p, '(document.getElementById("fw") || {}).className') === 'btn', 'step 1 without a raster: Continue is a plain button');
  if (await E(p, '!!document.getElementById("stacOpen")')) { await p.click('#stacOpen'); await sleep(300); }
  const pri = await E(p, '[...document.querySelectorAll("#stepBody .btn.pri")].map((b) => b.innerText)');
  check(!pri.includes('Continue') && pri.length <= 1, 'with Find imagery open, its own action is the only primary button (' + pri.join(', ') + ')');
  await p.screenshot({ path: OUT + '/step1_find_open.png' });
  await (await p.$('#rfile')).uploadFile(RAS); await W(p, 'PV.state.R'); await sleep(300);
  await p.click('[data-step="0"]'); await sleep(200);
  if (!(await E(p, '!!document.getElementById("stacPanel")'))) { await p.click('#stacOpen'); await sleep(300); }
  const pri2 = await E(p, '[...document.querySelectorAll("#stepBody .btn.pri")].map((b) => b.innerText)');
  check(await E(p, '!!document.getElementById("stacPanel")') && pri2.length === 1 && pri2[0] === 'Find images', 'with a raster and Find imagery open, Find images is the only primary button (' + pri2.join(', ') + ')');
  await p.screenshot({ path: OUT + '/step1_raster_find_open.png' });
  await p.click('#stacClose'); await sleep(300);
  check(await E(p, 'document.getElementById("fw").className') === 'btn pri', 'with a raster open and Find imagery closed, Continue is primary again');
  await p.close();

  /* ---------- 3. Resolve disagreements for a project whose image came from Find imagery ---------- */
  const src = { grid: { crs: 'EPSG:32635', width: 10, height: 10, pixel: 10, origin: [458000, 4336000] }, bands: [{ name: 'Red', href: 'https://example.invalid/B04.tif' }], resampling: 'nearest' };
  const files = [];
  for (const f of ['ai_points_ai-sonnet-5-6', 'ai_points_interp-h']) {
    const r = JSON.parse(fs.readFileSync(AI + '/' + f + '_record.json', 'utf8'));
    r.project.raster.source = src; r.project.raster.content_sha256 = 'sha-good';
    fs.writeFileSync(OUT + '/' + f + '_record.json', JSON.stringify(r)); fs.writeFileSync(OUT + '/' + f + '_labels.csv', fs.readFileSync(AI + '/' + f + '_labels.csv'));
    files.push(OUT + '/' + f + '_labels.csv', OUT + '/' + f + '_record.json');
  }
  p = await open('compare.html');
  check(await E(p, '!!PV.vraster && !!PV.stac'), 'compare.html loads js/stac.js and js/vraster.js');
  await (await p.$('#mfile')).uploadFile(DEMO + '/worldcover_2021_v200_lesvos_demo.tif'); await W(p, 'PV.cmpState.map || PV.cmpState.mapErr');
  await p.click('[data-step="1"]'); await sleep(200);
  await (await p.$('#lfile')).uploadFile(...files); await sleep(1500);
  await connect(p);
  check(/Load the project image in Resolve disagreements first/.test(await E(p, 'document.getElementById("aiBody").innerText')), 'the AI card says "Load the project image in Resolve disagreements first"');
  await p.click('#ajOpen'); await W(p, 'document.querySelector("#s-resolve.on")', 5000); await sleep(300);
  const r0 = await E(p, '({ btn: !!document.getElementById("rsLoadImg"), txt: document.getElementById("rsDrop").innerText, aj: !!document.getElementById("ajOpen") })');
  check(r0.btn && /read again from the free catalogue/.test(r0.txt) && !/Open the raster/.test(r0.txt) && !r0.aj, 'Resolve: one "Load the project image" button in place of "Open the raster"; the AI card no longer offers to open the screen that is open');
  await p.screenshot({ path: OUT + '/resolve_catalogue.png' });
  await E(p, 'PV.vraster.build = async () => { throw new Error("Failed to fetch"); }');
  await p.click('#rsLoadImg'); await sleep(400);
  const e1 = await E(p, '(document.querySelector("#rsBody .err") || {}).innerText || ""');
  check(/^The project image could not be loaded: Failed to fetch\. Check your connection, or ask the coordinator for a GeoTIFF copy\.$/.test(e1), 'a load failure says what to do: "' + e1 + '"');
  await p.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = '__t'; i.hidden = true; document.body.appendChild(i); });
  await (await p.$('#__t')).uploadFile(RAS);
  await E(p, 'PV.vraster.build = async () => { const R = await PV.raster.open(document.getElementById("__t").files[0]); R.contentSha = "sha-other"; return R; }');
  await p.click('#rsLoadImg'); await sleep(1500);
  const e2 = await E(p, '(document.querySelector("#rsBody .err") || {}).innerText || ""');
  check(/not the project image \(its pixels changed\)/.test(e2) && !(await E(p, '!!PV.aiJudge._test.J.R')), 'an image whose pixels changed is refused: "' + e2 + '"');
  await E(p, 'PV.vraster.build = async () => { const R = await PV.raster.open(document.getElementById("__t").files[0]); R.contentSha = "sha-good"; return R; }');
  await p.click('#rsLoadImg');
  await W(p, 'document.querySelectorAll(".rscard img").length + document.querySelectorAll(".rscard .rsimg .note").length >= document.querySelectorAll(".rscard").length', 60000).catch(() => {});
  const r3 = await E(p, '({ R: !!PV.aiJudge._test.J.R, imgs: document.querySelectorAll(".rscard img").length, cards: document.querySelectorAll(".rscard").length, err: (document.querySelector("#rsBody .err") || {}).innerText || "" })');
  check(r3.R && r3.imgs > 0 && !r3.err, 'the project image loads and the points are drawn (' + r3.imgs + ' images on ' + r3.cards + ' cards)');
  await sleep(1500);
  check(/Second look at \d+ disagreements/.test(await E(p, 'document.getElementById("aiBody").innerText')) && await E(p, '!!document.getElementById("ajStart")'), 'the AI card then offers Start');
  await p.screenshot({ path: OUT + '/resolve_catalogue_loaded.png' });

  /* ---------- 4. the AI second look (js/ai_judge.js): a point whose retry does not fit under the cap is set aside ---------- */
  /* PV.ai.messages is replaced in the page, so no request leaves it. The first point sent stops at max_tokens whenever it
     is sent with 3000 tokens and answers with 6000; every other point answers at once. The worst cost of a request is
     max_tokens / 1e5 dollars: a first try reserves $0.03, a retry $0.06. With a cap of $0.08 the retry of the first point
     ($0.03 spent + $0.03 reserved + $0.03 more) does not fit, while every other point ($0.0001 each) does. */
  await E(p, `(() => {
    const names = PV.aiJudge._test.params().names; let first = null;
    window.__judge = [];
    PV.ai.worstCost = (id, inTok, maxTok) => maxTok / 1e5;
    PV.ai.setSettings({ cap: 0.08 });
    PV.ai.messages = async (body) => {
      const key = JSON.stringify(body.messages[0].content);
      if (first == null) first = key;
      const cut = key === first && body.max_tokens < 6000;
      window.__judge.push((key === first ? 'A' : 'x') + ':' + body.max_tokens);
      await new Promise((r) => setTimeout(r, 5));
      return { ok: true, usd: cut ? 0.03 : 0.0001, tokens: { input: 1, output: 1, thinking: 0, cache_read: 0, cache_write: 0 }, stop: cut ? 'max_tokens' : 'end_turn', retries: 0,
        json: { content: [{ type: 'text', text: cut ? '{"label":"' : JSON.stringify({ label: names[0], confidence: 'high', reason: 'test' }) }] } };
    };
  })()`);
  await sleep(300);
  await E(p, 'document.getElementById("ajStart").click()');
  await W(p, '["capped", "done", "paused"].includes(PV.aiJudge.state().phase)', 30000).catch(() => {});
  await sleep(300);
  const judgeState = () => E(p, `(() => {
    const J = PV.aiJudge._test.J, run = J.run || {}, d = PV.aiJudge._test.split().dis;
    return { phase: run.phase, msg: run.msg || '', sent: window.__judge.slice(), deferred: [...(run.deferred || [])], looks: Object.keys(J.second).length,
      missing: d.filter((q) => !J.second[q.id] && !(J.imgs[q.id] && J.imgs[q.id].out)).map((q) => q.id), second: J.second,
      card: document.getElementById('aiBody').innerText, raise: (document.getElementById('ajRaise') || {}).className || '', resume: (document.getElementById('ajResume') || {}).className || '' };
  })()`);
  const j1 = await judgeState();
  const others = j1.sent.filter((s) => s[0] === 'x');
  check(j1.phase === 'capped' && j1.sent[0] === 'A:3000' && j1.sent.filter((s) => s[0] === 'A').length === 1 && others.length === j1.looks && others.length > 0 && others.every((s) => s === 'x:3000'),
    'second look: the point whose retry does not fit under the cap is not sent again in the same run, the other ' + others.length + ' points are (' + j1.sent.slice(0, 4).join(',') + (j1.sent.length > 4 ? ',…' : '') + ')');
  check(j1.deferred.length === 1 && JSON.stringify(j1.missing) === JSON.stringify(j1.deferred) && !j1.second[j1.deferred[0]],
    'second look: that point is set aside without a second look, and it is the only point left (' + j1.deferred.join(',') + ')');
  check(new RegExp('^The next point could pass your cap of \\$0\\.08\\. Raise the cap or stop here; ' + j1.looks + ' second looks? saved\\.$').test(j1.msg) && /Stopped at your cap/.test(j1.card) && j1.raise === 'btn pri' && j1.resume === 'btn',
    'second look: the run ends as capped: "' + j1.msg + '", with Raise the cap as the one primary button and Resume plain');
  await p.screenshot({ path: OUT + '/resolve_second_look_capped.png' });
  await E(p, 'PV.ai.setSettings({ cap: 1 })'); await sleep(300);
  await E(p, 'document.getElementById("ajResume").click()');
  await W(p, 'PV.aiJudge.state().phase === "done"', 30000).catch(() => {});
  const j2 = await judgeState(), names = await E(p, 'PV.aiJudge._test.params().names');
  check(j2.phase === 'done' && j2.sent.slice(j1.sent.length).join(',') === 'A:3000,A:6000' && !j2.deferred.length && !j2.missing.length && j2.second[j1.deferred[0]] && j2.second[j1.deferred[0]].label === names[0],
    'second look: Resume with a higher cap clears the point set aside and tries it again, and its retry now fits (' + j2.sent.slice(j1.sent.length).join(',') + ')');
  await p.close();

  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' || ') : ''));
  console.log(failures ? failures + ' CHECKS FAILED' : 'ALL CHECKS PASSED');
  await browser.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
