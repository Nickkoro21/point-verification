// Point Verification: the conversation of the assistant goes from page to page and stays whole (mocked API, no key, no cost). AGPL-3.0-or-later
// Usage: node tests/e2e_assistant_memory.js      (needs puppeteer-core and Edge or Chrome)
// For every body: each call has exactly one result, and the body begins with the bytes of the one before (the API refuses a
// changed history). Then: three pages, a reload, a new conversation, go_to to another page (also when the user stays, without
// a kept key, and when the page was left in the middle), a long conversation that is shortened, blocked storage, the key.
const T = require('./assistant_mock.js');
const { E, W, sleep, use, text, think } = T;
const C = T.counter(), check = C.check, SLOT = 'pv1:chat:project';

(async () => {
  const browser = await T.launch({ width: 1366, height: 900 }), m = T.mock();
  const open = async (f, ctx, before) => { const p = await m.attach(await (ctx || browser).newPage()); if (before) await p.evaluateOnNewDocument(before); await p.goto(T.url(f)); await sleep(150); return p; };
  const last = () => m.bodies[m.bodies.length - 1], lastMsg = () => last().messages[last().messages.length - 1];
  /* every body since n extends the one before it */
  const chain = (n) => { let ok = true; for (let i = n + 1; i < m.bodies.length; i++) ok = ok && T.extendsBody(m.bodies[i - 1], m.bodies[i]); return ok && !m.bodies.slice(n).some((b) => T.pairs(b.messages).length); };
  const slot = (p) => E(p, 'JSON.parse(sessionStorage.getItem("' + SLOT + '"))');
  const go = async (p, place, answer) => { m.plan.push({ blocks: [think(), use('go_to', { place })] }, { blocks: [text(answer)] }); await T.ask(p, 'Take me to ' + place, false); await W(p, 'document.querySelector("#acLog [data-acok]")', 20000); };
  const arrived = (p, answer) => W(p, 'window.PV && PV.aiChat && !PV.aiChat.busy() && document.getElementById("acLog") && document.getElementById("acLog").innerText.includes(' + JSON.stringify(answer) + ')', 30000);

  /* ---------- 1. three pages ---------- */
  let p = await open('sample.html');
  await T.connect(p);
  m.plan.push({ blocks: [think(), text('I look.'), use('read_page', { part: 'checks' }), use('explain', { topic: 'sample/4' })] }, { blocks: [think(), text('A stratified sample is usual.')] });
  await T.ask(p, 'Which design do I need?');
  const b0 = m.bodies[0], b1 = m.bodies[1];
  check(b0.messages.length === 3 && b0.messages[0].content[0].text === 'Which design do I need?' && b0.messages[1].content[0].name === 'read_page' && b0.messages[2].content[0].type === 'tool_result', 'the first request: the question, then the state of the page as a call with its result');
  check(JSON.stringify(b1.messages[3].content) === JSON.stringify(m.sent[0]) && b1.messages[4].content.length === 2, 'the answer goes back exactly as it came, with its thinking block, and both results in one message');
  m.plan.push({ blocks: [text('Yes.')] }); await T.ask(p, 'Sure?');
  check(last().messages.length === 7 && lastMsg().content[0].text === 'Sure?', 'the page has not changed since: no state is sent again');
  await p.click('#stepList [data-step="2"]'); await sleep(200); m.plan.push({ blocks: [text('Step 3.')] }); await T.ask(p, 'And here?');
  check(last().messages.slice(-2)[0].content[0].name === 'read_page' && /sample\/3/.test(lastMsg().content[0].content), 'on another step the new state goes along');
  await go(p, 'label/1', 'Welcome to the labels.');
  check(await E(p, 'location.pathname.endsWith("sample.html")') && /another page/.test(await E(p, 'document.querySelector("#acLog .acc").innerText')), 'go_to another page asks first, and says that files may have to be opened again');
  await p.click('#acLog [data-acok]'); await arrived(p, 'Welcome to the labels.');
  const s1 = await slot(p);
  check(await E(p, 'location.pathname.endsWith("index.html") && PV.assist.place() === "label/1" && !document.getElementById("aiDrawer").hidden') && /new page load/.test(lastMsg().content[0].content) && /label\/1/.test(lastMsg().content[0].content) && s1.pending === null, 'the next page opens on the step, answers the call with its own state, and the conversation goes on by itself');
  await go(p, 'compare/2', 'Here are the labels files.'); await p.click('#acLog [data-acok]'); await arrived(p, 'Here are the labels files.');
  check(await E(p, 'location.pathname.endsWith("compare.html") && PV.assist.place() === "compare/2"') && /Which design do I need/.test(await T.log(p)), 'the third page: the whole conversation is still on screen');
  check(chain(0), 'over the three pages each of the ' + m.bodies.length + ' bodies begins with the bytes of the one before, and each call has exactly one result');

  /* ---------- 2. reload, back, new conversation ---------- */
  const n2 = m.bodies.length;
  await p.reload(); await sleep(400); await W(p, 'PV.ai.connected()', 15000);
  check(/Which design do I need/.test(await T.log(p)) && !(await E(p, 'PV.aiChat.busy()')) && m.bodies.length === n2, 'a reload keeps the key, the open panel and the conversation, and sends nothing by itself');
  m.plan.push({ blocks: [text('Still here.')] }); await T.ask(p, 'Do you remember?');
  check(chain(0) && last().messages.length > 12, 'the next question adds to the same history');
  await go(p, 'sample/1', 'Not opened.'); const spent = (await slot(p)).spent;
  await E(p, 'document.querySelector("#acLog [data-acno]").click()'); await T.idle(p);
  check(await E(p, 'location.pathname.endsWith("compare.html")') && /chose to stay/.test(lastMsg().content[0].content), 'Cancel: the page stays, and the assistant is told');
  await p.click('#acNew'); await sleep(100);
  check(await E(p, 'sessionStorage.getItem("' + SLOT + '") === null && document.getElementById("acLog").innerText === "" && document.querySelectorAll("[data-ask]").length === 3') && spent > 0 && /^\$0\.00 of \$1\.00/.test(await E(p, 'document.getElementById("acCost").innerText')), 'New conversation: the slot is empty, the limit counts from zero, and the examples are back');
  m.plan.push({ blocks: [text('New.')] }); await T.ask(p, 'A new start'); check(last().messages.length === 3, 'the next request holds nothing of the old conversation');

  /* ---------- 3. the user stays when the browser asks; the page left in the middle ---------- */
  const n3 = m.bodies.length;
  await E(p, () => { window.onbeforeunload = (e) => { e.preventDefault(); return 'x'; }; });
  let asked = 0; m.dialog = (d) => { asked++; return d.type() === 'beforeunload' ? d.dismiss() : d.accept(); };
  await go(p, 'label/3', 'You stayed.'); await p.click('#acLog [data-acok]'); await arrived(p, 'You stayed.');
  check(asked === 1 && /stayed on this page/.test(lastMsg().content[0].content) && (await slot(p)).pending === null && chain(n3 - 1), 'the page asked before it was left and the user stayed: the call gets that as its result');
  await E(p, () => { window.onbeforeunload = null; }); m.dialog = null;
  m.plan.push({ blocks: [text('One.')] }); await T.ask(p, 'One more');
  await E(p, (k) => { const o = JSON.parse(sessionStorage.getItem(k)); o.messages.push({ role: 'user', content: [{ type: 'text', text: 'cut' }] }, { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_cut', name: 'read_page', input: { part: 'now' } }] }); sessionStorage.setItem(k, JSON.stringify(o)); }, SLOT);
  await p.reload(); await W(p, 'PV.ai.connected()', 15000); m.plan.push({ blocks: [text('Fine.')] }); await T.ask(p, 'Go on');
  const cut = last().messages.flatMap((x) => x.content).find((b) => b.tool_use_id === 'toolu_cut');
  check(cut && cut.is_error && cut.content === 'The page changed before this ran.' && !T.pairs(last().messages).length, 'a call that was open when the page was left gets the result "The page changed before this ran."');
  await E(p, (k) => sessionStorage.setItem(k, '{"v":0,"messages":"x"}'), SLOT); await p.reload(); await sleep(300);
  check(await E(p, 'PV.aiChat._test.chats.project.messages.length === 0') && !m.errs.length, 'a slot that cannot be read is left out, without an error');

  /* ---------- 4. a long conversation ---------- */
  await W(p, 'PV.ai.connected()', 15000);
  for (let i = 1; i <= 8; i++) { m.plan.push({ blocks: [text('Answer number ' + i + '.')], in: 100 + 100 * i }); await T.ask(p, 'Question number ' + i); }
  const spent4 = await E(p, 'PV.aiChat._test.chats.project.spent'); await E(p, 'PV.aiChat._test.setFold(800)');
  m.plan.push({ blocks: [text('Shorter now.')], in: 300 }); await T.ask(p, 'Question number 9');
  const f = JSON.parse(last().messages[2].content[0].content);
  check(last().messages.length === 3 && last().messages[0].content[0].text === 'Question number 9' && f.earlier_messages.length === 6 && f.earlier_messages[0].user === 'Question number 3' && f.earlier_messages[5].assistant === 'Answer number 8.' && f.page.place, 'over the limit the conversation starts again: the last six exchanges as plain text in the first result, with the state of the page');
  check(/Older messages are no longer sent to the assistant\./.test(await T.log(p)) && /Question number 1/.test(await T.log(p)) && await E(p, 'PV.aiChat._test.chats.project.spent') > spent4, 'the screen says so and keeps every line; the cost goes on counting');
  m.plan.push({ blocks: [text('Ten.')], in: 300 }); const n4 = m.bodies.length; await T.ask(p, 'Question number 10'); check(T.extendsBody(m.bodies[n4 - 1], m.bodies[n4]), 'the shortened conversation is only added to again');

  /* ---------- 5. the key: kept for the tab, not kept, forgotten ---------- */
  const kept = () => E(p, 'JSON.stringify([sessionStorage.getItem("pv1:ak"), Object.keys(localStorage).map((k) => localStorage.getItem(k)), ["pv1:chat:project", "pv1:chat:blind"].map((k) => sessionStorage.getItem(k)), document.documentElement.outerHTML, PV.ai.traceText(), PV.ai.traceText("chat")].map((x) => JSON.stringify(x || "").includes(' + JSON.stringify(T.KEY) + ')))');
  check(await kept() === '[true,false,false,false,false,false]', 'the key is in its own slot of the tab only: not in localStorage, the conversations, the page or the traces');
  await p.click('#acChange'); await sleep(100); await p.click('#aiForget'); await sleep(150);
  check(!(await E(p, 'PV.ai.hasKey()')) && /"\[?false|^\[false/.test(await kept()) && (await slot(p)).messages.length > 0 && await E(p, 'document.getElementById("aiAsk").hidden'), 'Forget key removes it; the conversation stays, without a question box');
  await p.click('#aiRemember'); await T.connect(p);
  check(await E(p, 'sessionStorage.getItem("pv1:ak") === null && PV.ai.assist.keep === false') && /Question number 9/.test(await T.log(p)), 'without "Remember" the key is in the memory of the page only, and the conversation is back');
  await go(p, 'label/2', 'Never.'); m.plan.length = 0; await p.click('#acLog [data-acok]'); await W(p, 'location.pathname.endsWith("index.html") && window.PV && PV.assist && PV.assist.place() === "label/2" && document.getElementById("aiKey")', 20000); await sleep(200);
  check(await E(p, '!document.getElementById("aiDrawer").hidden && document.getElementById("aiRemember").checked === false'), 'then another page asks for the key again, and the choice is remembered');
  const n5 = m.bodies.length; m.plan.push({ blocks: [text('Here again.')] }); await T.connect(p); await arrived(p, 'Here again.');
  check(m.bodies.length === n5 + 1 && !T.pairs(last().messages).length && /label\/2/.test(lastMsg().content[0].content), 'after the key the answer goes on where it stopped');
  await E(p, 'PV.ai.setAssist({ keep: true })'); await p.close();

  /* ---------- 6. two tabs, and a browser that blocks the storage ---------- */
  const q = await open('sample.html'); await T.connect(q); check(await E(q, 'PV.aiChat._test.chats.project.messages.length === 0'), 'another tab has a conversation of its own'); await q.close();
  const s = await open('sample.html', null, () => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (this === window.sessionStorage) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); }; });
  await T.connect(s); m.plan.push({ blocks: [text('Works.')] }, { blocks: [text('Works again.')] }); const n6 = m.bodies.length; await T.ask(s, 'One'); await T.ask(s, 'Two');
  const ls = await T.log(s);
  check(/Works again\./.test(ls) && ls.split('does not keep the conversation').length === 2 && T.extendsBody(m.bodies[n6], m.bodies[n6 + 1]), 'storage blocked: the conversation works in the page, and one line says that it is not kept');

  check(!m.bodies.some((b) => T.pairs(b.messages).length), 'all ' + m.bodies.length + ' bodies: every call has exactly one result');
  check(!m.raw.some((x) => x.includes(T.KEY)) && !m.say.some((x) => x.includes(T.KEY)), 'the key is in no body and in no message of the console');
  check(!m.errs.length && !m.other.length, 'no JavaScript error and no request to another address' + (m.errs.concat(m.other).length ? ': ' + m.errs.concat(m.other).slice(0, 3).join(' | ') : ''));
  await C.end(browser);
})().catch((e) => { console.error(e); process.exit(2); });
