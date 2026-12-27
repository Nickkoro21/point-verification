// Point Verification: what the assistant costs, its limit, and answers that end badly (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_cost.js      (needs puppeteer-core and Edge or Chrome)
// Prices of the three models and the higher price of a long prompt, the limit of a conversation, its own settings beside those
// of the AI interpreter, Stop, refusal, max_tokens, schema_enforcement_failed, a lost connection, 429 and 529, a refused
// history, bad tool input, too many steps. After each of them the next request must be whole.
const T = require('./assistant_mock.js');
const { E, W, sleep, use, text, think } = T;
const C = T.counter(), check = C.check;
const PRICES = { 'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125], 'claude-sonnet-5-6': [2, 10, 0.1, 2.5], 'claude-opus-5-6': [4, 20, 0.2, 5] }, LONG = [0.5, 2.5, 0.05, 0.625];
const near = (a, b) => Math.abs(a - b) < 1e-9;

(async () => {
  const browser = await T.launch({ width: 1366, height: 900 }), m = T.mock();
  const p = await m.attach(await browser.newPage()); await p.goto(T.url('sample.html')); await T.connect(p);
  const spent = () => E(p, 'PV.aiChat._test.chat.spent'), msgs = () => E(p, 'PV.aiChat._test.chat.messages.length'), last = () => m.bodies[m.bodies.length - 1];
  const box = () => E(p, 'document.getElementById("acIn").value'), logText = () => T.log(p);
  const usd = (r, o) => ((o.in || 0) * r[0] + (o.out || 0) * r[1] + (o.cr || 0) * r[2] + (o.cw || 0) * r[3]) / 1e6;

  /* ---------- 1. the request and its price ---------- */
  const u1 = { in: 1200, out: 150, cr: 3000, cw: 800 };
  m.plan.push(Object.assign({ blocks: [text('Hello.')] }, u1)); await T.ask(p, 'Hello');
  const b = m.bodies[0];
  check(b.model === 'claude-sonnet-5-6' && b.stream === true && b.max_tokens === 4000 && b.output_config.effort === 'low' && b.cache_control.type === 'ephemeral' && b.cache_control.ttl === '1h' && b.system.length === 1 && b.system[0].cache_control.ttl === '1h' && b.tool_choice.type === 'auto' && !['temperature', 'top_p', 'top_k', 'thinking', 'fallbacks'].some((k) => k in b), 'the request: Sonnet 5.6, low effort, streamed, at most 4000 tokens, kept by the API for an hour (with a mark after the fixed text), without fields the models refuse');
  check(b.tools.map((t) => t.name).join() === 'read_page,explain,go_to,set_fields,press,offer_button,find_files,open_file,set_class_list,wait_for_user,show_on_map,propose_work_folder,read_image' && b.tools.every((t) => t.strict === true && t.eager_input_streaming === true && t.input_schema.additionalProperties === false && t.input_schema.required.join() === Object.keys(t.input_schema.properties).join()), 'thirteen tools with strict schemas: ' + b.tools.map((t) => t.name).join(', '));
  check(near(await spent(), usd(PRICES['claude-sonnet-5-6'], u1)), 'cost of the answer: ' + (await spent()).toFixed(7) + ' US dollars, as the price list says');
  check(/^\$0\.006 of \$1\.00 · Sonnet 5\.6$/.test(await E(p, 'document.getElementById("acCost").innerText')), 'the line under the question box: "' + (await E(p, 'document.getElementById("acCost").innerText')) + '"');
  const calc = await E(p, () => ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'].map((id) => [PV.ai.worstCost(id, 100000, 1000), PV.ai.worstCost(id, 100001, 1000), PV.ai.usageOf({ input_tokens: 60000, cache_read_input_tokens: 40001, output_tokens: 100 }, id).usd]));
  const WR = (r) => Math.max(r[0], r[3]), worst = (r, n) => (n * WR(r) + 1000 * r[1]) / 1e6, bill = (r) => (60000 * r[0] + 40001 * r[2] + 100 * r[1]) / 1e6;
  check(Object.values(PRICES).every((r, i) => near(calc[i][0], worst(r, 100000)) && near(calc[i][1], worst(i ? r : LONG, 100001)) && Math.abs(calc[i][2] - bill(i ? r : LONG)) < 1e-6), 'above 100 000 tokens Haiku 5.5 costs five times as much, in the bill and in the estimate; the other two do not change');

  const u2 = { in: 10, out: 100, cr: 4000, cw: 2000, cw1: 2000 }, s1 = await spent(); m.plan.push(Object.assign({ blocks: [text('Hour.')] }, u2)); await T.ask(p, 'Kept for an hour');
  check(near(await spent() - s1, (10 * 2 + 100 * 10 + 4000 * 0.1 + 2000 * 4) / 1e6) && near(await E(p, 'PV.ai.worstCost("claude-sonnet-5-6", 1000, 10, true)'), (1000 * 4 + 10 * 10) / 1e6), 'what is kept for an hour costs twice the price of input, in the bill and in the estimate: ' + (await spent() - s1).toFixed(6));

  /* ---------- 2. models and settings ---------- */
  await p.click('#acChange'); await sleep(100);
  check(await E(p, '[...document.querySelectorAll("#asModel option")].map((o) => o.value).join()') === 'claude-sonnet-5-6,claude-opus-5-6,claude-haiku-5-5', 'three models to choose from, the default first');
  for (const id of ['claude-opus-5-6', 'claude-haiku-5-5']) {
    await p.select('#asModel', id); await sleep(100); const s0 = await spent(); m.plan.push(Object.assign({ blocks: [text('Hi.')] }, u1)); await T.ask(p, 'Now with ' + id);
    check(last().model === id && near(await spent() - s0, usd(PRICES[id], u1)) && T.extendsBody(m.bodies[m.bodies.length - 2], last()), id + ': the same conversation goes on, at its own price');
  }
  await p.select('#asModel', 'claude-haiku-5-5');
  const set = await E(p, '({ a: JSON.parse(localStorage.getItem("pv1:asset")), i: PV.ai.settings.model, e: PV.ai.effortOf(), cap: PV.ai.settings.cap, list: PV.ai.MODELS.map((x) => x.id).join() })');
  check(set.a.model === 'claude-haiku-5-5' && set.a.cap === 1 && set.i === 'claude-sonnet-5-6' && set.e === 'medium' && set.cap === 2 && set.list === 'claude-sonnet-5-6,claude-opus-5-6,claude-haiku-5-5,claude-fable-5-2', 'the assistant has settings of its own; those of the AI interpreter are as before (' + set.i + ', ' + set.e + ', cap ' + set.cap + ')');

  /* ---------- 3. the limit ---------- */
  await p.$eval('#asCap', (e) => { e.value = '0.0005'; e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(100);
  await E(p, 'PV.ai.setAssist({ cap: 0.0005 })'); let n = m.bodies.length, k = await msgs();
  await T.ask(p, 'One question more');
  check(m.bodies.length === n && /could pass your limit/.test(await logText()) && await box() === 'One question more' && await msgs() === k, 'the next answer could pass the limit: nothing is sent, and the question is back in the box');
  await E(p, 'PV.ai.setAssist({ cap: 1 })'); m.plan.push({ blocks: [text('Now yes.')] }); await T.ask(p, 'One question more'); check(m.bodies.length === n + 1 && !T.pairs(last().messages).length, 'with a higher limit it goes on');
  await p.click('#acChange');

  /* ---------- 4. answers that end badly ---------- */
  const bad = async (what, plan, q, seen, o) => {
    o = o || {}; const n0 = m.bodies.length, k0 = await msgs(), s0 = await spent(), l0 = (await logText()).length; m.plan.push(...plan); await T.ask(p, q); const l = (await logText()).slice(l0 - 200);
    const ok = seen.test(l) && m.bodies.length - n0 === (o.calls || plan.length) && await msgs() === k0 + (o.kept || 0) && (o.kept ? true : await box() === q) && (o.free || await spent() > s0) && !(await E(p, 'PV.aiChat.busy()'));
    check(ok, what + (ok ? '' : ' :: ' + JSON.stringify([m.bodies.length - n0, await msgs() - k0, await box(), await spent() - s0, l.slice(-200)])));
    m.plan.length = 0; m.plan.push({ blocks: [text('Next.')] }); await T.ask(p, 'After ' + q); const e = T.pairs(last().messages); if (e.length || !(await logText()).endsWith('Next.')) check(false, 'the request after it is not whole: ' + e.join('; '));
  };
  await bad('refusal: said in one line, the question is back in the box, and the history is as before', [{ blocks: [text('')], stop: 'refusal' }], 'Odd', /declined to answer/);
  await bad('max_tokens after some text: the text stays, and a line says that it was cut', [{ blocks: [text('A long ans')], stop: 'max_tokens' }], 'Long', /cut off\. Ask a narrower/, { kept: 2 });
  await bad('max_tokens inside a call: the call does not run and is not kept', [{ blocks: [use('go_to', null, '{"place": "sam')], stop: 'max_tokens' }], 'Cut call', /cut off/);
  await bad('an end without any text or call is thrown away', [{ blocks: [think()], stop: 'end_turn' }], 'Nothing', /No complete answer/);
  await bad('calls with another end than tool_use do not run', [{ blocks: [use('go_to', { place: 'sample/5' })], stop: 'end_turn' }], 'Wrong end', /No complete answer/);
  check(await E(p, 'PV.assist.place()') === 'sample/1', 'none of those calls moved the page');
  await bad('schema_enforcement_failed: thrown away, asked for once more, and the second answer counts', [{ blocks: [use('go_to', { place: 'sample/6' })], stop: 'schema_enforcement_failed' }, { blocks: [text('Second try.')] }], 'Schema', /Second try/, { kept: 2 });
  await bad('schema_enforcement_failed twice: it ends there', [{ blocks: [text('x')], stop: 'schema_enforcement_failed' }, { blocks: [text('y')], stop: 'schema_enforcement_failed' }], 'Schema twice', /No complete answer/);
  await bad('the connection breaks in the middle: the part that came is billed and not kept', [{ blocks: [text('Half an answer')], cut: 3 }], 'Broken', /./);
  await bad('a refused history (400): the user is told to start a new conversation', [{ status: 400, error: { type: 'error', error: { type: 'invalid_request_error', message: 'messages.1: The block is bound to a different conversation' } } }], 'Refused', /cannot go on\. Press "New conversation"/, { free: true });
  await bad('529, then an answer: it waits and tries again by itself', [{ status: 529, headers: { 'retry-after': '1' } }, { blocks: [text('Now.')] }], 'Busy', /Now\./, { kept: 2 });

  /* ---------- 5. Stop ---------- */
  k = await msgs(); let free; m.plan.push({ blocks: [text('Too late')], hold: new Promise((r) => { free = r; }) }); n = m.bodies.length;
  await T.ask(p, 'Stop me', false); for (let i = 0; i < 60 && m.bodies.length === n; i++) await sleep(50);
  check(await E(p, 'document.getElementById("acSend").textContent') === 'Stop', 'while an answer comes, Send says Stop'); await p.click('#acSend'); await T.idle(p); free(); await sleep(200);
  check(/Stopped\./.test(await logText()) && !/Too late/.test(await logText()) && await msgs() === k && await box() === 'Stop me', 'Stop: the open request ends, nothing of it is kept, and the question is back');
  m.plan.push({ status: 429, headers: { 'retry-after': '20' }, error: { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } } }); n = m.bodies.length;
  await T.ask(p, 'Wait', false); for (let i = 0; i < 60 && m.bodies.length === n; i++) await sleep(50); await sleep(300); const wait = await logText(), t0 = Date.now(); await p.click('#acSend'); await T.idle(p);
  check(/Retrying in/.test(wait) && Date.now() - t0 < 3000 && m.bodies.length === n + 1, 'Stop also ends the wait after a 429');
  m.plan.length = 0; k = await msgs(); let go2; m.plan.push({ blocks: [use('go_to', { place: 'sample/3' })] }, { blocks: [text('never')], hold: new Promise((r) => { go2 = r; }) }); n = m.bodies.length;
  await T.ask(p, 'Two rounds', false); for (let i = 0; i < 100 && m.bodies.length < n + 2; i++) await sleep(50); await p.click('#acSend'); await T.idle(p); go2(); await sleep(150);
  check(await msgs() === k + 3, 'Stop in the second round: the first round stays, because its step was opened'); check(/Opened step 3/.test(await logText()) && await E(p, 'PV.assist.place()') === 'sample/3', 'its line stays in the conversation');
  m.plan.push({ blocks: [text('Whole.')] }); await T.ask(p, 'And now?'); check(!T.pairs(last().messages).length, 'and the request after it is whole');

  /* ---------- 6. bad tool input, too many steps, a key in the question ---------- */
  m.plan.push({ blocks: [use('go_to', { place: 'sample/9' }), use('explain', null, '{"topic": "Rep'), use('explain', { topic: 'x', more: 1 }), use('read_page', {})] }, { blocks: [text('Sorry.')] }); await T.ask(p, 'Do odd things');
  const res = last().messages[last().messages.length - 1].content;
  check(res.length === 4 && res.every((x) => x.is_error) && /must be one of/.test(res[0].content) && JSON.parse(res[1].content).INVALID_JSON && /unknown field more/.test(res[2].content) && /missing field part/.test(res[3].content), 'tool input outside the schema or not JSON does not run and comes back as an error');
  const back = last().messages[last().messages.length - 2].content; check(back.every((x) => x.type !== 'tool_use' || (x.input && typeof x.input === 'object' && !('_bad' in x))), 'the call with broken JSON goes back as a whole block');
  n = m.bodies.length; let part = 0; m.always = () => ({ blocks: [use('read_page', { part: part++ % 2 ? 'checks' : 'now' })] }); await T.ask(p, 'Look again and again'); m.always = null;
  check(m.bodies.length === n + 31 && /Stopped after 30 steps/.test(await logText()) && !!(await p.$('#acLog [data-acgo]')), 'a question ends after 30 steps, with one more request for a summary and a button to go on');
  n = m.bodies.length; m.always = () => ({ blocks: [use('read_page', { part: 'now' })] }); await T.ask(p, 'Turn in circles'); m.always = null; check(m.bodies.length === n + 3 && /same step three times in a row/.test(await logText()), 'the same step with the same result ends it at the third time');
  n = m.bodies.length; await T.ask(p, 'my key is sk-ant-abcdefgh12345678'); check(m.bodies.length === n && /looks like an API key/.test(await E(p, 'document.getElementById("acHint").innerText')), 'a question with a key in it is not sent');

  /* ---------- 6b. a long pause, another model: what the API does not keep any more is not paid again in full ---------- */
  { const z = await m.attach(await browser.newPage()); await z.goto(T.url('sample.html')); await T.connect(z); const chat = (js) => E(z, 'PV.aiChat._test.chats.project.' + js), folds = () => /earlier_messages/.test(JSON.stringify(last().messages));
    m.plan.push({ blocks: [text('One.')], in: 12000 }, { blocks: [text('Two.')], in: 12000 }); await T.ask(z, 'First'); const at = await chat('at'); check(Date.now() - at < 20000 && at > 0, 'the time of the last request is known'); await T.ask(z, 'Second'); check(last().messages.length === 5 && !folds(), 'soon after, the conversation is only added to');
    await E(z, 'PV.aiChat._test.chats.project.at = Date.now() - 50 * 60000'); m.plan.push({ blocks: [text('Three.')], in: 12000 }); await T.ask(z, 'After 50 minutes'); check(!folds(), 'after 50 minutes too: the API still has it');
    await E(z, 'PV.aiChat._test.chats.project.at = Date.now() - 61 * 60000'); m.plan.push({ blocks: [text('Four.')], in: 12000 }); await T.ask(z, 'After an hour'); check(folds() && last().messages.length === 3 && /Second/.test(JSON.stringify(last().messages)) && /To keep the cost low/.test(await T.log(z)), 'after more than an hour it goes on in its short form, and a line says so');
    m.plan.push({ blocks: [text('Five.')], in: 12000 }); await T.ask(z, 'Next'); check(last().messages.length === 5, 'and from there it is added to again'); await E(z, 'PV.ai.setAssist({ model: "claude-opus-5-6" })'); m.plan.push({ blocks: [text('Six.')], in: 900 }); await T.ask(z, 'Another model'); check(last().model === 'claude-opus-5-6' && last().messages.length === 3, 'another model has nothing of it: the short form too');
    await E(z, 'PV.ai.setAssist({ model: "claude-haiku-5-5" })'); m.plan.push({ blocks: [text('Seven.')] }); await T.ask(z, 'Small'); check(last().messages.length === 5, 'a small conversation is sent as it is'); await z.close(); await E(p, '1'); }

  /* ---------- 7. a key without Haiku; the trace ---------- */
  const tr = (await E(p, 'PV.ai.traceText("chat")')).trim().split('\n').map((x) => JSON.parse(x));
  check(near(tr.reduce((a, x) => a + (x.usd || 0), 0), await spent()) && !(await E(p, 'PV.ai.traceText()')).includes('"chat"') && !/Turn in circles|Hello/.test(JSON.stringify(tr)), 'the trace of the assistant: ' + tr.length + ' lines, their sum is the cost of the conversation, and no text of it');
  const q = await m.attach(await browser.newPage()); m.models = ['claude-sonnet-5-6', 'claude-opus-5-6']; await q.goto(T.url('sample.html')); await T.connect(q); m.plan.push({ blocks: [text('Hi.')] }); await T.ask(q, 'Hello');
  check(last().model === 'claude-sonnet-5-6' && /Sonnet 5\.6/.test(await E(q, 'document.getElementById("acCost").innerText')) && await E(q, 'PV.ai.assist.model') === 'claude-haiku-5-5', 'a key that may not use Haiku: the first model it may use, named under the question box');
  check(!m.errs.length && !m.other.length, 'no JavaScript error and no request to another address' + (m.errs.concat(m.other).length ? ': ' + m.errs.concat(m.other).slice(0, 3).join(' | ') : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
