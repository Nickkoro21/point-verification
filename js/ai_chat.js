/* Point Verification: the assistant in the AI panel: two conversations that go with the user from page to page. AGPL-3.0-or-later

   The place of the user decides which conversation is on screen (js/assist.js): "project" or "blind" (while points are
   labelled or disagreements are resolved). Each has its own messages, texts, tools, lines on screen and slot in the
   sessionStorage of the tab; nothing is ever copied from one to the other. The key is in neither.

   What is sent: the fixed text and tools of the conversation, unchanged from its first question on, then the messages, only
   ever added at the end. What a page holds goes in tool results only. Answers go back exactly as they came.

   What it costs. The API keeps what was sent and reads it again at a small part of the price, but only for a time: with the
   usual five minutes a long conversation was paid anew after every longer pause, and people work on the page between two
   questions. So it is asked to keep it for an hour (TTL), which costs a little more when a text is sent for the first time.
   After more than that hour, or with another model, all of it would be paid again: then, and when it is long (foldAt), the
   conversation goes on in a short form (fold). The fixed text and tools have a mark of their own, so a short form and a new
   conversation find them there.

   Going on by itself. When the assistant asked the user to do one thing (io.expect), c.wait names it, and when the trace of the
   page (js/assist_trace.js) shows that it happened, one more turn starts, with a line that says so. Only in the project
   conversation, once for each wait; Stop, "Do not wait" or anything typed ends it. With the panel closed nothing is sent: in a
   narrow window the user must close it to reach the page, so the turn starts when the panel is opened again (opened). A page
   that is loaded again has lost its files, so that ends the wait too, and a line says so.
   A question in between does not end it: when the answer is there and the thing is still open, the wait goes on (c.asked), and
   the assistant is told that it asked for it already, so it does not say it again.

   The next step as a button. The assistant may put one button into the conversation (js/assist_act.js, offer). It holds nothing
   up. A real click of the user does it (take), and in the project conversation the next turn starts with what came of it. The
   button stays under the last answer, is shown while its step is on screen, and goes with a new button and when the page is left.
   It says what the page says: when the words there change ("3 draft files", then "3 files") it takes the new ones, and a click that
   comes in that moment does nothing, so the user has read what is done (renew).

   After MAX_ROUNDS steps the assistant is asked once for a short summary, without tools, and a button "Continue" goes on. The same
   call with the same result SAME times in a row is a circle: the turn ends there. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const $ = (id) => document.getElementById(id), esc = (s) => PV.esc(s);
  const AI = () => PV.ai, A = PV.assist;
  const MAX_TOKENS = 4000, MAX_ROUNDS = 30, SAME = 3, EFFORT = 'low', V = 5, CARD_MS = 600;
  const SLOT = { project: 'pv1:chat:project', blind: 'pv1:chat:blind' };
  const BESIDE = 1100;                                       // px: in a narrower window the panel lies over the page (css/ai.css)
  const PICTURE = 1600;                                      // tokens of one picture of at most 1000 x 1000 px, rounded up
  const CHARS = 2;                                           // characters per token, for text not counted yet: low on purpose, Greek needs about this many
  const TTL = { type: 'ephemeral', ttl: '1h' }, WARM = 55 * 60000;      // the API counts the hour from the start of a request
  let foldAt = 30000, coldAt = 9000;                         // tokens: a longer conversation goes on without its older messages; coldAt: when nothing of it is kept by the API any more
  const LAST = 6, LAST_CHARS = 1500, MID_CHARS = 600;        // the exchanges that a shortened conversation keeps, as plain text; MID_CHARS: all but the last two
  const OLD_CHARS = 400, OLD_ALL = 5000;                     // of the older ones only what the user wrote: of each message, and of all together
  const OLD_NOTE = 'This conversation was shortened. The answers before the last ' + LAST + ' exchanges were cut; of what came before only the messages of the user are here. When the user asks about something that is not here, say so: do not say that it was never said.';
  const APP_CHARS = 240, APP_ALL = 3000;                     // and in the project conversation the app's own lines of what was set or approved: of each, and of all together
  const APP_NOTE = ' done_in_the_app lists what was set or approved, the newest last. Take numbers from there or from the page; the page may have changed since.';
  const CIRCLE = 'Stopped: the assistant did the same step three times in a row, and nothing changed. Say what it should do instead, or do this step on the page.';
  const NEWWORDS = 'The page has changed, and this button with it. Read it and press it again.', ATWORK = 'The page is still at work. Press the button again in a moment.';
  const SEPARATE = 'This is a separate conversation. While points are labelled, the assistant does not know the map or the sampling plan.';
  const MOVED = 'The user moved to a place with a conversation of its own. Nothing about that place is known here.';
  const RELOADED = 'The page changed before this ran.';
  const LAST_STEP = '(Written by the app: ' + MAX_ROUNDS + ' steps are done, the most for one question. Call no tool now. Write a short summary in the language of the user, at most four short lines: what is done, what is not done, and what comes next. Under it the app shows a button "Continue".)';

  const fresh = (kind) => ({ kind, system: null, tools: null, model: '', messages: [], log: [], spent: 0, keep: { allowNames: false, pictures: 0, folder: false }, wait: null, asked: null, at: 0, ctx: 0, seen: 0, lastState: '', earlier: null, pending: null, goOn: false });
  const chats = { project: fresh('project'), blind: fresh('blind') };
  const cur = () => chats[A.kind()], TR = () => PV.assistTrace;
  const said = { project: {}, blind: {} };                    // what the user answered in this turn (js/assist_act.js, io.said)
  const files = { project: {}, blind: {} };                  // the names find_files gave, by control; only for as long as the page is open
  let busy = null, abort = null, stopped = false, queued = false, runs = 0, seq = 0, noStore = false, root = null, form = null, redSeen = '';

  /* ---------------- the slots of the tab ---------------- */
  function save(c) {
    try {
      const log = c.log.filter((e) => ((e.k !== 'card' && e.k !== 'offer') || e.state !== 'open') && !e.wait).map((e) => ({ k: e.k, t: e.t, set: e.set, lines: e.lines, title: e.title, state: e.state, done: e.done, no: e.no, act: e.act }));
      sessionStorage.setItem(SLOT[c.kind], JSON.stringify({ v: V, system: c.system, tools: c.tools, model: c.model, messages: c.messages, log, spent: c.spent, keep: c.keep, at: c.at, ctx: c.ctx, seen: c.seen, lastState: c.lastState, earlier: c.earlier, pending: c.pending, goOn: c.goOn, waits: !!c.wait }));
    } catch (e) {
      try { sessionStorage.removeItem(SLOT[c.kind]); } catch (x) { /* blocked */ }      // an older state would come back with less spent
      if (!noStore) { noStore = true; say(c, { k: 'note', t: 'This browser does not keep the conversation. It ends when you leave this page.' }); }
    }
  }
  function load(kind) {
    let o = null;
    try { o = JSON.parse(sessionStorage.getItem(SLOT[kind]) || 'null'); } catch (e) { o = null; }
    if (!o || o.v !== V || !Array.isArray(o.messages) || !Array.isArray(o.log)) return;
    const c = Object.assign(chats[kind], o); delete c.v; c.kind = kind; if (kind === 'project') { A.flags.folderAsked = !!(c.keep && c.keep.folder); A.flags.folderClosed = !!c.keep && c.keep.folder === 'closed'; }
    /* a call that has no result: the page was left while it ran */
    const last = c.messages[c.messages.length - 1], open = last && last.role === 'assistant' ? last.content.filter((b) => b.type === 'tool_use') : [];
    if (c.waits && !c.pending) { c.log.push({ k: 'note', t: 'The page was left or loaded again, so the assistant no longer waits for this. Write to it to go on.' }); delete c.waits; save(c); }
    delete c.waits;
    if (open.length && !c.pending) c.messages.push({ role: 'user', content: open.map((u) => result(u.id, RELOADED, true)) });
  }
  const result = (id, content, isErr) => ({ type: 'tool_result', tool_use_id: id, content, is_error: !!isErr });

  /* ---------------- the tools ---------------- */
  /* the input of a tool, checked against its schema before it runs (the inputs stream in and are not checked by the API) */
  function invalid(tool, input) {
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const bad = (s, v, name) => {
      if (s.type === 'object') {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return name + ' is not an object';
        for (const k of Object.keys(v)) if (!has(s.properties, k)) return 'unknown field ' + A.clean(k, 40);
        for (const k of s.required) if (!has(v, k)) return 'missing field ' + k;
        for (const [k, p] of Object.entries(s.properties)) { const w = bad(p, v[k], k); if (w) return w; }
      } else if (s.type === 'array') {
        if (!Array.isArray(v)) return name + ' must be a list';
        for (const x of v) { const w = bad(s.items, x, 'an item of ' + name); if (w) return w; }
      } else if (s.type === 'number') { if (typeof v !== 'number' || !Number.isFinite(v)) return name + ' must be a number'; }
      else if (typeof v !== 'string') return name + ' must be a string';
      return s.enum && !s.enum.includes(v) ? name + ' must be one of ' + s.enum.join(', ') : '';
    };
    return bad(tool.input_schema, input, 'the input');
  }
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  function pageText(c) { const s = A.state(c.kind); return s ? JSON.stringify(s) : null; }
  /* the state of the page for a result: whole the first time, then what changed since the assistant last saw this page. The
     labelling conversation gets it whole: it is short */
  function slim(c, now) {
    const was = c.kind === 'project' && c.lastState ? JSON.parse(c.lastState) : null; c.lastState = JSON.stringify(now);
    return was ? A.changes(was, now) : now;
  }
  /* what the user did since the assistant last heard of it, put in front of a state of the page (an object) */
  function withDid(c, o) { const did = TR() ? TR().news(c.kind) : []; if (TR()) TR().mark(c.kind); return did && did.length ? Object.assign({ user_did: did }, o) : o; }
  /* this conversation's side of an action (js/assist_act.js). A quiet line tells the user when the page needs a while */
  async function side(c, fn) {
    let w = null;
    const io = { keep: c.keep, files: files[c.kind], said: said[c.kind], tell: (t) => say(c, { k: 'tool', t }), stopped: () => stopped, ask: (o) => card(c, o), expect: (id, what) => { c.wait = { id, what, from: TR() ? TR().seq('project') : 0 }; }, wait: () => { if (!w) w = say(c, { k: 'tool', t: 'Waiting for the page…', wait: true }); } };
    try { return await fn(io); } finally { if (w) unsay(c, w); }
  }
  function acting(name) {
    return (c, i) => side(c, async (io) => {
      const r = await PV.assistAct[name](c.kind, i, io);
      if (r.offer) putOffer(c, r.offer);
      try { const p = r.text && JSON.parse(r.text); if (p && p.page) { p.page = slim(c, p.page); r.text = JSON.stringify(p); } } catch (e) { /* a plain text */ }
      return r;
    });
  }
  const RUN = {
    set_fields: acting('setFields'), press: acting('press'), find_files: acting('findFiles'), open_file: acting('openFile'), set_class_list: acting('setClassList'), read_image: acting('readImage'), wait_for_user: acting('waitForUser'), show_on_map: acting('showOnMap'), propose_work_folder: acting('workFolder'), offer_button: acting('offer'),
    /* a page that is at work is read when it is done: a half-made page would be read again and again */
    read_page: async (c, i) => {
      if (PV.assistAct.busy()) await side(c, (io) => PV.assistAct.settle(io));
      if (i.part === 'checks') { const s = A.checks(c.kind); return s ? { text: JSON.stringify(s), did: 'Read the checks' } : { moved: true }; }
      const t = pageText(c); if (t == null) return { moved: true };
      c.lastState = t; return { text: JSON.stringify(withDid(c, JSON.parse(t))), did: 'Looked at the page' };
    },
    explain: (c, i) => { const r = A.explain(i.topic, c.kind); return r.error ? r : { text: r.text, did: 'Read the help text' }; },
    go_to: async (c, i) => {
      const r = A.goTo(i.place, c.kind), did = 'Opened ' + A.titleOf(i.place);
      if (r.error) return r;
      if (r.leave) return (await card(c, { title: r.title, text: r.text, ok: 'Open', done: 'Opened.', no: 'Not opened.' })) ? { leave: r.leave, place: i.place } : { text: 'The user chose to stay on this page.' };
      if (r.ask && !(await card(c, { title: r.ask, text: r.text, ok: 'Start', done: 'Started.', no: 'Not started.', onOk: r.go }))) return { text: 'The user chose not to.' };
      const late = await side(c, (io) => PV.assistAct.settle(io)), t = pageText(c); if (t == null) return { moved: true, did };      // the page draws its step, and may read or compute something for it
      const note = [r.text, late ? PV.assistAct.LATER : ''].filter(Boolean).join(' ');
      const s = slim(c, JSON.parse(t)); return { text: JSON.stringify(note ? { note, page: s } : s), did };
    }
  };
  async function runTool(c, u, bad) {
    const tool = c.tools.find((t) => t.name === u.name);
    if (bad != null) return { error: JSON.stringify({ INVALID_JSON: String(bad).slice(0, 400) }) };
    if (!tool || !RUN[u.name]) return { error: 'No tool named ' + A.clean(u.name, 40) + '.' };
    const why = invalid(tool, u.input);
    if (why) return { error: 'Invalid input: ' + why + '.' };
    if (TR()) TR().hush(true);
    try {
      /* an image of Find imagery that the user loaded: the question about elevation comes before the next steps */
      const first = c.kind === 'project' && PV.assistAct.elevationFirst(u.name, u.input) ? await side(c, (io) => PV.assistAct.elevation(c.kind, io)) : '';
      if (stopped) return { error: 'The user pressed Stop before this ran.' }; if (A.kind() !== c.kind) return { moved: true };
      const r = await RUN[u.name](c, u.input); return first ? withFirst(r, first) : r;
    } catch (e) { console.error(e); return { error: c.kind === 'blind' ? 'The tool failed.' : 'The tool failed: ' + A.clean((e && e.message) || e) }; }
    finally { if (TR()) TR().hush(false); }
  }

  /* a result with what came of the elevation in front */
  function withFirst(r, t) {
    if (r.error) return Object.assign(r, { error: t + ' ' + r.error });
    if (r.text != null) try { r.text = JSON.stringify(Object.assign({ elevation: t }, JSON.parse(r.text))); } catch (e) { r.text = t + ' ' + r.text; }
    return r;
  }

  /* ---------------- a question and its rounds ---------------- */
  function errText(r) {
    if (r.kind === 'busy') return 'Anthropic is busy. Ask again in a moment.';
    if (r.kind === 'rate') return 'Anthropic asks us to slow down. Ask again in a minute.';
    if (/bound to a different conversation/.test(r.msg || '')) return 'This conversation cannot go on. Press "New conversation".';
    return r.msg || 'Something went wrong. Ask again.';
  }
  /* the tokens of the next request: those counted by the last answer, and what was added since */
  function nextTokens(c) {
    let pics = 0;
    const add = JSON.stringify(c.messages.slice(c.ctx ? c.seen : 0), (k, v) => (v && v.type === 'base64' ? (pics++, 0) : v)).length + (c.ctx ? 0 : c.system.length + JSON.stringify(c.tools).length);
    return c.ctx + Math.ceil(add / CHARS) + pics * PICTURE + (c.ctx ? 0 : 400);
  }
  /* the app's own lines: fields that were set, cards that the user approved. An address loses what follows a question mark: it can hold a password */
  function doneLines(c) {
    const l = c.log.filter((e) => (e.k === 'tool' && e.set) || (/^(card|offer)$/.test(e.k) && e.state === 'ok' && e.act !== 'more' && e.done !== PV.assistAct.WINDOW))
      .map((e) => ((e.k !== 'tool' ? 'Approved: ' + e.title : e.t) + (e.lines ? ' ' + e.lines.join('; ') : '')).replace(/(https?:\/\/[^\s?#]+)[?#][^\s;]*/g, '$1')).map((t) => (t.length > APP_CHARS ? t.slice(0, APP_CHARS - 1) + '…' : t));
    let n = 0, i = l.length; while (i > 0 && n + l[i - 1].length <= APP_ALL) n += l[--i].length;
    return l.slice(i);
  }
  /* a long conversation starts again in its slot: the fixed texts, and in the first result as plain text its last exchanges and
     what the user wrote before them, and in the project conversation what was set and approved. What the user said is what
     was agreed; the page itself is read anew */
  function fold(c) {
    const ex = [];
    for (const e of c.log) {
      if (e.k === 'user' || e.go) ex.push({ user: e.t.slice(0, LAST_CHARS), assistant: '' });
      else if (e.k === 'bot' && ex.length) { const x = ex[ex.length - 1]; x.assistant = (x.assistant + '\n' + e.t).trim().slice(0, LAST_CHARS); }
    }
    const mid = (t) => (t.length > MID_CHARS ? t.slice(0, MID_CHARS) + '…' : t); ex.slice(-LAST, -2).forEach((x) => { x.user = mid(x.user); x.assistant = mid(x.assistant); });
    let old = ex.slice(0, -LAST).map((x) => (x.user.length > OLD_CHARS ? x.user.slice(0, OLD_CHARS) + '…' : x.user));
    const most = old.length ? Math.floor(OLD_ALL / old.length) : 0;      // too many: all of them shorter, and the short ones whole, before any is left out
    if (old.join('').length > OLD_ALL) old = old.map((t) => (t.length > most ? t.slice(0, Math.max(20, most - 1)) + '…' : t)).slice(-Math.floor(OLD_ALL / 21));
    const did = c.kind === 'project' ? doneLines(c) : [];
    Object.assign(c, { system: null, tools: null, messages: [], ctx: 0, seen: 0, lastState: '', earlier: Object.assign({ note: OLD_NOTE + (did.length ? APP_NOTE : ''), older_messages_of_the_user: old }, did.length ? { done_in_the_app: did } : {}, { last_exchanges: ex.slice(-LAST) }) });
    say(c, { k: 'note', t: 'To keep the cost low, older answers are no longer sent to the assistant, your own messages are.' });
  }
  async function ask(text) {
    text = String(text || '').trim(); queued = false;
    if (busy) return;
    if (!text) { hint('Type a question first.'); return; }
    if (!AI().connected()) { hint('Connect your Anthropic API key first.'); return; }
    if (/sk-ant-[A-Za-z0-9_-]{8,}/.test(text)) { hint('This looks like an API key. Do not put it in a question.'); return; }
    const c = cur(); hint('');
    c.goOn = false; if (c.wait) c.asked = notYet(c.wait); c.wait = null; clearOffers(c, (e) => e.act === 'more');
    const q = question(c, text);
    q.line = say(c, { k: 'user', t: text });
    if ($('acIn')) { $('acIn').value = ''; fit(); }
    await turn(c, q);
  }
  /* adds a question to the conversation, with what the assistant has not seen yet: the page and what the user did there */
  function question(c, text) {
    const cold = c.ctx > coldAt && (Date.now() - (c.at || 0) > WARM || (c.model && c.model !== AI().assistModel()));
    if (c.ctx > foldAt || cold) fold(c);
    if (!c.system) { c.system = A.systemText(c.kind); c.tools = A.tools(c.kind); }
    const q = { text, start: c.messages.length, state: c.lastState, told: TR() ? TR().told(c.kind) : 0 };
    c.messages.push({ role: 'user', content: [{ type: 'text', text }] });
    /* the page changed since the assistant last saw it, or the user did something: the app reads it for the assistant, as a call
       with its result. Of a page that it has seen, only what changed */
    const t = pageText(c); if (t == null) return q;
    const now = JSON.parse(t), was = c.lastState && !c.earlier ? JSON.parse(c.lastState) : null, same = !!was && t === c.lastState;
    const b = c.kind === 'project' && offerHere(c), open = c.asked && stillOpen(c) ? { asked_already: 'You asked for this in an earlier answer and it is still open: the assistant goes on when ' + c.asked.what + '. Do not say it again.' }
      : b ? { asked_already: 'Your button "' + b.btn + '" is still in the conversation. Do not offer it or speak of it again, unless the user asks about it.' } : null;
    const o = withDid(c, same ? { place: now.place, page: 'as before' } : was && c.kind === 'project' ? A.changes(was, now) : now);
    if (open) Object.assign(o, open);
    if (!same || c.earlier || o.user_did || open) {
      const id = 'toolu_app_' + Math.random().toString(36).slice(2, 12) + (++seq), did = o.user_did; if (c.earlier) delete o.user_did;
      c.messages.push({ role: 'assistant', content: [{ type: 'tool_use', id, name: 'read_page', input: { part: 'now' } }] },
        { role: 'user', content: [result(id, JSON.stringify(c.earlier ? Object.assign({ earlier_messages: c.earlier }, did ? { user_did: did } : {}, { page: o }) : o))] });
      c.lastState = t;
    }
    return q;
  }

  /* ---------------- going on by itself ---------------- */
  /* an entry of the trace, and what the assistant waits for */
  function fits(e, w) {
    if (!w || e.s <= w.from || e.id !== w.id) return false;
    const T = (PV.assistPages.TABLE[A.page()] || []).find((x) => x.id === w.id || (x.keys && w.id.startsWith(x.id + '.')));
    return !(T && T.drawn ? e.do !== 'drew' : T && T.kind === 'file' ? e.do !== 'file' : false);
  }
  function happened(e, k) {
    const c = chats[k], w = c.wait;
    if (e.do === 'opened') refresh();                          // another step: an offered button of that step comes or goes
    /* an offered button that the user pressed on the page itself is done */
    const o = c.log.find((x) => x.k === 'offer' && x.state === 'open' && (x.act === 'folder' ? e.id === 'work.folder' : x.act === 'press' && x.ctl === e.id && e.do !== 'set'));
    if (o) { o.state = 'ok'; o.done = 'Done on the page.'; paintEntry(c, o); }
    if (k !== 'project') return;                               // the labelling conversation waits for nothing
    if (fits(e, c.asked)) c.asked = null;
    if (!w || w.hit || !fits(e, w)) return;
    w.hit = e; if (!busy) after(c);
  }
  /* what the assistant asked for before the last question, while it is still there to be done: its control is on the step on screen */
  const stillOpen = (c) => c.kind === 'project' && A.kind() === 'project' && A.find(A.place()).some((f) => f.id === c.asked.id);
  /* the answer is there and nothing new was asked for: the wait goes on */
  function waitOn(c) { if (c.asked && !c.wait && !stopped && !openOffer(c) && stillOpen(c)) c.wait = c.asked; c.asked = null; }
  async function after(c) {
    const w = c.wait; if (!w || !w.hit) return;
    /* the click is still on its way through the page, and may start work there */
    await nap(150); await PV.assistAct.settle({ stopped: () => c.wait !== w, wait: () => {} }, true);
    if (c.wait !== w || busy || !PV.aiUi || !PV.aiUi.isOpen()) return;
    c.wait = null; c.asked = null; save(c); refresh();
    if (A.kind() !== 'project' || !AI().connected() || ($('acIn') && $('acIn').value.trim())) return;
    const t = 'You ' + w.hit.say + '.', q = question(c, '(Written by the app: the user did what you asked for, ' + w.hit.t + '. Go on from here.)');
    q.auto = true; q.line = say(c, { k: 'note', t, go: true });
    await turn(c, q);
  }
  /* a wait that may go on after a question in between: not when the thing was done already and the page only reads it */
  const notYet = (w) => (w.hit ? null : w);
  /* typed: the user is writing, and the wait may go on after the answer. Not typed: "Do not wait" */
  function noWait(typed) { const c = chats.project; if (typed !== true) c.asked = null; if (c.wait) { if (typed === true) c.asked = notYet(c.wait); c.wait = null; save(c); refresh(); } }
  /* the panel was opened (js/ai_ui.js): what the user did while it was closed may be what the assistant waits for */
  function opened() { if (!busy) after(chats.project); }
  /* the rounds of one question. q: the question, which is taken back when its first round fails; null when a turn goes on
     after a change of page. A round that fails takes only itself back: what earlier rounds did has happened */
  async function turn(c, q) {
    busy = c; stopped = false; abort = new AbortController(); refresh();
    const mine = ++runs, over = () => mine !== runs;                             // the page was left (pagehide): this turn does and stores nothing more
    const takeBack = () => { if (!q) return; c.messages.length = q.start; c.lastState = q.state; if (TR()) TR().mark(c.kind, q.told); if (!q.auto && $('acIn') && cur() === c && !$('acIn').value) { $('acIn').value = q.text; fit(); } };
    const end = (t, first) => { unqueue(); if (first) takeBack(); say(c, { k: 'err', t }); };
    const left = (first) => { unqueue(); if (first) takeBack(); say(c, { k: 'note', t: 'Stopped: you moved to another part of the app.' }); };
    let again = false, more = false, sig = '', times = 0; if (q && !q.auto) said[c.kind] = {};                        // a no lasts until the user writes again
    try {
      for (let round = 0; round <= MAX_ROUNDS; round++) {
        const first = round === 0, sum = round === MAX_ROUNDS;                       // sum: the steps are used up, and the assistant only says how far it came
        if (A.kind() !== c.kind) return left(first);
        const model = AI().assistModel(), cap = AI().assist.cap;
        const body = { model, max_tokens: MAX_TOKENS, system: [{ type: 'text', text: c.system, cache_control: TTL }], tools: c.tools, tool_choice: { type: 'auto' }, messages: c.messages, output_config: { effort: EFFORT }, cache_control: TTL };
        const unasked = () => { if (sum) c.messages.pop(); };                        // no summary came: "Call no tool now" must not stand before the next question
        if (sum) { more = true; c.messages.push({ role: 'user', content: [{ type: 'text', text: LAST_STEP }] }); }
        if (c.spent + AI().worstCost(model, nextTokens(c), MAX_TOKENS, true) > cap) { more = false; unasked(); return end('The next answer could pass your limit of ' + AI().money(cap) + '. Raise the limit under Change, or start a new conversation.', first); }
        const bot = say(c, { k: 'bot', t: '' }), t0 = Date.now();
        const r = await AI().stream(body, { signal: abort.signal, onWait: (s, m) => { bot.wait = m + ' Retrying in ' + s + ' s…'; paintEntry(c, bot); } }, (t) => { bot.wait = ''; bot.t += t; paintEntry(c, bot); });
        if (over()) return;
        bot.wait = '';
        c.spent += r.usd || 0; c.model = model;                                      // a broken or stopped answer is billed too
        const calls = [];
        const trace = () => AI().traceAdd({ action: 'chat', model, served_model: r.served || '', effort: EFFORT, input_tokens: r.tokens.input, output_tokens: r.tokens.output, thinking_tokens: r.tokens.thinking,
          cache_read_tokens: r.tokens.cache_read, cache_write_tokens: r.tokens.cache_write, usd: r.usd, ms: r.ms, status: r.status || (r.ok ? 200 : r.kind === 'network' ? 0 : ''), stop_reason: r.stop || '', refusal_category: r.refusal || '',
          retries: r.retries || 0, request_id: r.requestId || '', question_chars: first && q ? q.text.length : 0, answer_chars: bot.t.length, error: r.ok ? '' : r.kind, tool_calls: calls });
        const drop = (t) => { trace(); unsay(c, bot); unasked(); return t == null ? left(first) : end(t, first); };
        if (A.kind() !== c.kind) return drop(null);
        if (!r.ok) return drop(r.kind === 'abort' ? 'Stopped.' : errText(r));
        let content = r.message.content; const uses = content.filter((b) => b.type === 'tool_use'), stop = r.stop;
        if (stop === 'schema_enforcement_failed' && !again) { again = true; trace(); unsay(c, bot); unasked(); round--; continue; }   // the answer is thrown away and asked for once more
        if (stop === 'refusal') return drop('The model declined to answer this. Ask in another way.');
        if (sum && uses.length && !bot.t.trim()) return drop('Stopped after ' + MAX_ROUNDS + ' steps.');      // it wanted to go on: the button does that
        const words = sum && uses.length > 0; if (words) content = content.filter((b) => b.type !== 'tool_use');      // a summary with a call after it: the words stay, the call does not run
        const cut = stop === 'max_tokens' || stop === 'model_context_window_exceeded';
        /* calls run only when the answer ended to make them. Any other end with calls, or without text, is thrown away */
        if (!words && (stop === 'tool_use' ? !uses.length : uses.length || !bot.t.trim() || stop === 'schema_enforcement_failed')) return drop(cut ? 'The answer was cut off. Ask a narrower question.' : 'No complete answer came. Ask again.');
        const bad = {};
        content.forEach((b) => { if (b._bad != null) { bad[b.id] = b._bad; delete b._bad; } });
        if (!bot.t.trim()) unsay(c, bot); else paintEntry(c, bot);
        const keep = (results) => {                                                  // a call and its result are stored together
          c.at = t0;
          c.messages.push({ role: 'assistant', content }); c.seen = c.messages.length;
          c.ctx = r.tokens.input + r.tokens.cache_read + r.tokens.cache_write + r.tokens.output;
          if (results) c.messages.push({ role: 'user', content: results });
          c.earlier = null; save(c);
        };
        if (words || !uses.length) {
          trace(); keep(null);
          if (cut) { if (stop !== 'max_tokens') c.ctx = Math.max(c.ctx, foldAt + 1); say(c, { k: 'err', t: 'The answer was cut off. Ask a narrower question.' }); }
          return;
        }
        const results = []; let moved = false, circle = false;
        for (let i = 0; i < uses.length; i++) {
          const u = uses[i];
          if (moved || stopped || circle) { results.push(result(u.id, moved ? MOVED : circle ? 'Not done: the turn ended, because the same step was repeated.' : 'The user pressed Stop before this ran.', true)); calls.push({ name: u.name, ok: false }); continue; }
          let out = await runTool(c, u, bad[u.id]); if (over()) return;
          if (out.leave) {
            c.pending = { id: u.id, place: out.place, done: results.slice(), rest: uses.slice(i + 1).map((x) => x.id) };
            const n = c.messages.length; c.messages.push({ role: 'assistant', content });
            const was = [c.ctx, c.seen, c.earlier]; c.ctx = r.tokens.input + r.tokens.cache_read + r.tokens.cache_write + r.tokens.output; c.seen = c.messages.length; c.earlier = null;
            save(c);
            window.dispatchEvent(new Event('pv:assist-leave'));                       // the panel stays open on the next page (js/ai_ui.js)
            location.href = out.leave;
            await nap(4000); if (over()) return;                                     // still here: the user chose to stay when the browser asked
            c.pending = null; c.messages.length = n; [c.ctx, c.seen, c.earlier] = was;
            out = { text: 'The user stayed on this page.' };
          }
          if (out.moved || A.kind() !== c.kind) moved = true;
          calls.push({ name: u.name, ok: !out.error });
          if (out.did) say(c, Object.assign({ k: 'tool', undo: out.undo, set: !!out.undo }, typeof out.did === 'string' ? { t: out.did } : { t: out.did.title, lines: out.did.lines }));
          results.push(moved ? result(u.id, MOVED) : result(u.id, out.error || out.content || out.text, !!out.error));
          const is = JSON.stringify([u.name, u.input, out.error || out.content || out.text]); times = is === sig ? times + 1 : 1; sig = is; circle = times >= SAME;
        }
        trace(); keep(results);
        if (moved) return;
        if (stopped) return end('Stopped.');
        if (circle) return end(CIRCLE);
      }
    } finally {
      if (!over()) {
        busy = null; abort = null;
        closeCards(c); if (stopped) { c.wait = null; c.asked = null; }
        if (more && !stopped && A.kind() === c.kind) putOffer(c, { act: 'more', btn: 'Continue', card: { title: 'Go on from here?', text: MAX_ROUNDS + ' steps are done, the most for one question.' } });
        clearOffers(c, (e) => !inPlace(e));
        const o = openOffer(c); if (o) c.log = c.log.filter((e) => e !== o).concat(o);      // the button stands under the last words
        waitOn(c); save(c);
        paint(); refresh();
        if (c.wait && c.wait.hit) setTimeout(() => after(c), 0);                     // it happened while the assistant was still writing
        sendQueued(c);
      }
    }
  }
  /* the text that was entered while the assistant was busy */
  function sendQueued(c) { if (queued) { unqueue(); if (!stopped && cur() === c && $('acIn') && $('acIn').value.trim()) setTimeout(() => ask($('acIn').value), 0); } }
  function stop() { stopped = true; chats.project.wait = chats.project.asked = null; if (abort) abort.abort(); Object.values(chats).forEach(closeCards); }
  function reset() {
    if (busy) return;
    const k = A.kind(); chats[k] = fresh(k); files[k] = {}; if (TR()) TR().clear(k); if (k === 'project') A.flags.folderAsked = A.flags.folderClosed = false;
    try { sessionStorage.removeItem(SLOT[k]); } catch (e) { /* blocked */ }
    paint(); refresh(); hint('');
  }

  /* the page was changed by go_to: here the call gets its result, then the answer goes on */
  function arrive() {
    const c = chats.project, p = c.pending;
    if (!p) return;
    c.pending = null;
    let text = RELOADED, bad = true;
    if (A.kind() === 'project') {
      if (TR()) TR().hush(true); const r = A.goTo(p.place, 'project'), s = A.state('project'); if (TR()) TR().hush(false);      // the assistant opened it, not the user
      if (s) { bad = !!r.error; text = JSON.stringify({ note: (r.error ? r.error + ' ' : '') + 'This is a new page load: files that were open on this page before are closed. Saved work can be continued on the page.', page: s }); c.lastState = JSON.stringify(s); }
    }
    c.messages.push({ role: 'user', content: p.done.concat([result(p.id, text, bad)], p.rest.map((id) => result(id, RELOADED, true))) });
    c.goOn = A.kind() === 'project'; save(c);
    if (c.goOn && !AI().hasKey()) say(c, { k: 'note', t: 'Connect your key again to go on.' });
    goOn();
  }
  function goOn() {
    const c = chats.project;
    if (!c.goOn || busy || !AI().connected() || A.kind() !== 'project') return;
    c.goOn = false; turn(c, null);
  }

  /* The browser may keep a page that was left in memory and show it again with Back. The conversation went on elsewhere
     meanwhile: the turn of the page ends when it is left, and a page that comes back takes what the tab has now */
  function hidden() {
    if (!busy) return;
    const c = busy, a = abort; runs++; busy = null; abort = null; queued = false;
    if (a) a.abort(); closeCards(c);
  }
  function back(e) {
    if (!e.persisted) return;
    if (!noStore) for (const k of Object.keys(chats)) {
      chats[k] = fresh(k); files[k] = {}; load(k);
      const c = chats[k], p = c.pending; c.pending = null; c.goOn = false;
      if (p) { c.messages.push({ role: 'user', content: p.done.concat([p.id].concat(p.rest).map((id) => result(id, RELOADED, true))) }); save(c); }
    }
    paint(); refresh();
  }
  window.addEventListener('pagehide', hidden); window.addEventListener('pageshow', back);

  /* ---------------- the next step as a button ---------------- */
  /* buttons that do not belong to one step. The folder for labelling only is made from the start page alone (js/assist_act.js, workFolder) */
  const anywhere = (e) => e.act === 'more' || (e.act === 'folder' && e.purpose !== 'labelling');
  const openOffer = (c) => c.log.find((e) => e.k === 'offer' && e.state === 'open');
  const inPlace = (e) => anywhere(e) || e.at === A.place(), offerHere = (c) => { const e = openOffer(c); return e && inPlace(e) ? e : null; };
  function putOffer(c, o) {
    clearOffers(c);
    const file = o.btn === 'Choose file' || o.act === 'folder';
    say(c, { k: 'offer', state: 'open', at: A.place(), shown: Date.now(), act: o.act, ctl: o.id, name: o.name, place: o.place, purpose: o.purpose, btn: o.btn, title: o.card.title, text: o.card.text || '', lines: o.card.lines,
      done: o.act === 'more' ? 'Going on.' : o.place ? 'Opened.' : file ? PV.assistAct.WINDOW : 'Done.' });
  }
  /* one button at a time: its line goes. which: only these */
  function clearOffers(c, which) { c.log.filter((e) => e.k === 'offer' && e.state === 'open' && (!which || which(e))).forEach((e) => unsay(c, e)); }
  /* the words of an offered button against the page as it is now. '': the same; 'new': it has the new ones; 'gone': it cannot be pressed now */
  function renew(c, e) {
    if (!/^(press|leave)$/.test(e.act)) return '';
    let n = null; try { n = A.kind() === c.kind && inPlace(e) ? PV.assistAct.offerNow(c.kind, { act: e.act, id: e.ctl, btn: e.btn, name: e.name }) : null; } catch (x) { console.error(x); }
    if (!n) return 'gone';
    const now = { btn: n.btn, name: n.name, title: n.card.title, text: n.card.text || '', lines: n.card.lines }; if (Object.keys(now).every((q) => String(now[q] || '') === String(e[q] || ''))) return '';
    Object.assign(e, now, { shown: Date.now(), fresh: true }); paintEntry(c, e); save(c); return 'new';
  }
  /* the page changed: the open button follows it, once the page is calm */
  let tRenew = 0;
  const follow = () => { if (!tRenew) tRenew = setTimeout(() => { tRenew = 0; const c = cur(), e = !busy && openOffer(c); if (!e || !inPlace(e)) return; if (PV.assistAct.busy()) follow(); else renew(c, e); }, 300); };
  /* the click on an offered button. Everything up to the press runs inside it, so that the browser may open a window of its own,
     and the page must still say what the button said */
  async function take(c, e) {
    if (!AI().connected()) { hint('Connect your Anthropic API key first.'); return; }
    const now = renew(c, e); if (now === 'new') { hint(NEWWORDS); return; }
    if (now === 'gone' && A.kind() === c.kind && inPlace(e) && PV.assistAct.busy()) { hint(ATWORK); return; }
    hint(''); e.fresh = false;
    const near = inPlace(e) && (e.act !== 'press' || A.find(A.place()).some((f) => f.id === e.ctl && A.shown(f))); let changed = false, out = null, el = '';
    e.state = 'ok';
    const no = (t) => { e.state = 'no'; e.no = t || 'The page changed, so nothing was done.'; paintEntry(c, e); save(c); refresh(); };
    if (A.kind() !== c.kind || !near) return no();
    if (e.act === 'leave') return leaveBlind(c, e);
    if (e.act === 'more') { paintEntry(c, e); return go(c, 'the user pressed Continue. Go on with what is not done yet.', 'You pressed “Continue”.'); }
    if (e.act === 'go' && A.isAway(e.place)) { paintEntry(c, e); return away(c, e); }
    c.wait = c.asked = null; busy = c; stopped = false; runs++; const mine = runs; if (TR()) TR().hush(true);
    try {
      if (e.act === 'go') { const r = A.goTo(e.place, c.kind); if (r.go) r.go(); out = r.error ? { error: r.error } : {}; }
      else {
        const run = side(c, (io) => {
          io.given = true;
          io.ask = (o) => { const same = e.act !== 'press' || (o.title === e.title && (o.text || '') === e.text && String(o.lines || '') === String(e.lines || '')), ok = same && !(o.onOk && o.onOk() === false); changed = !ok; return Promise.resolve(ok); };
          return e.act === 'folder' ? PV.assistAct.workFolder(c.kind, { purpose: e.purpose }, io) : PV.assistAct.press(c.kind, { id: e.ctl }, io);
        });
        paint(); refresh(); out = await run;
        /* an image was loaded with this click: elevation is a question of its own, with its own card */
        if (!changed && !out.error && !stopped && mine === runs && A.kind() === c.kind) el = await side(c, (io) => PV.assistAct.elevation(c.kind, io));
      }
      await PV.assistAct.settle({ stopped: () => stopped, wait: () => {} }, true);
    } catch (x) { console.error(x); out = { error: 'The page could not do it.' }; }
    finally { if (TR()) TR().hush(false); if (mine === runs) busy = null; }
    if (mine !== runs) return;                                  // the page was left meanwhile
    if (changed) return no();
    if (out.error) return no(out.error);
    if (el) out = withFirst(out, el);
    const said = e.act === 'press' ? 'the user pressed the button that you offered, ' + e.ctl + ' "' + e.name + '"' : e.act === 'folder' ? 'the user pressed the button that you offered and the window for the work folder was opened' : 'the user pressed the button that you offered and ' + e.place + ' is open';
    paintEntry(c, e); if (out.offer && c.kind === 'project') putOffer(c, out.offer);
    /* the labelling conversation does not go on by itself, and one that is not on screen now cannot: it is told for later */
    if (stopped || c.kind === 'blind' || A.kind() !== c.kind) { c.messages.push({ role: 'user', content: [{ type: 'text', text: '(Written by the app: ' + said + '.)' }] }); save(c); paint(); refresh(); sendQueued(c); return; }
    let note = ''; if (e.act !== 'go') { try { const j = JSON.parse(out.text); delete j.page; note = Object.keys(j).length ? ' ' + JSON.stringify(j) : ''; } catch (x) { note = out.text ? ' ' + out.text : ''; } }
    return go(c, said + '.' + note + ' Go on from here.', '');
  }
  /* a turn that the app starts because the user pressed something */
  async function go(c, text, t) {
    if (!AI().connected()) { hint('Connect your Anthropic API key first.'); return; }
    const q = question(c, '(Written by the app: ' + text + ')'); q.auto = true; if (t) q.line = say(c, { k: 'note', t, go: true });
    await turn(c, q);
  }
  /* leaves the page with the panel open on the next one. True: still here, because the user chose to stay when the browser asked */
  async function gone(c, url) {
    busy = c; const mine = ++runs; paint(); refresh();
    window.dispatchEvent(new Event('pv:assist-leave')); location.href = url;
    await nap(4000); if (mine !== runs) return false;
    busy = null; refresh(); return true;
  }
  /* another page of the project conversation: as if go_to was called and allowed, so arrive() goes on there */
  async function away(c, e) {
    const n = c.messages.length, r = A.goTo(e.place, c.kind); if (!r.leave) { e.state = 'no'; e.no = r.error || 'Not opened.'; paintEntry(c, e); return; }
    const id = 'toolu_app_' + Math.random().toString(36).slice(2, 12) + (++seq);
    c.messages.push({ role: 'user', content: [{ type: 'text', text: '(Written by the app: the user pressed the button that you offered.)' }] }, { role: 'assistant', content: [{ type: 'tool_use', id, name: 'go_to', input: { place: e.place } }] });
    c.pending = { id, place: e.place, done: [], rest: [] }; save(c);
    if (!(await gone(c, r.leave))) return;
    c.pending = null; c.messages.length = n; e.state = 'no'; e.no = 'Not opened.'; save(c); paint();
  }
  /* from the export screen to the comparison: the conversation of the project is on screen there, with one line of the app and
     nothing of this conversation */
  async function leaveBlind(c, e) {
    const p = chats.project, line = { k: 'note', t: 'You opened Compare and report. Ask here to set up the comparison.' };
    paintEntry(c, e); save(c); p.log.push(line); save(p);
    if (!(await gone(c, A.FILES.compare))) return;
    p.log = p.log.filter((x) => x !== line); save(p); e.state = 'no'; e.no = 'Not opened.'; save(c); paint();
  }

  /* ---------------- a card that waits for the user ---------------- */
  /* its texts are written by the app. It counts only at the place where it was made, only for a real click, and not in the
     moment it appears. While it is open the user may act in the page, so the trace listens; from the answer on it is the
     assistant again, and what onOk does is its doing */
  function card(c, o) {
    if (TR()) TR().hush(false);
    return new Promise((resolve) => { say(c, { k: 'card', title: o.title, text: o.text || '', lines: o.lines, ok: o.ok || 'OK', done: o.done || 'Done.', no: o.no || 'Cancelled.', cancel: o.cancel || 'Cancel', onOk: o.onOk, at: o.anywhere ? '' : A.place(), shown: Date.now(), resolve, state: 'open' }); });
  }
  function answer(c, e, ok) { e.state = ok ? 'ok' : 'no'; if (ok == null) e.no = 'Not answered.'; paintEntry(c, e); e.resolve(ok); }      // null: closed without an answer
  function closeCards(c) { c.log.filter((e) => e.k === 'card' && e.state === 'open').forEach((e) => { if (TR()) TR().hush(true); answer(c, e, null); }); }

  /* ---------------- drawing ---------------- */
  /* simple text: paragraphs, lists (a numbered one keeps its numbers), tables, bold, slanted and code. No links and no images, so an answer cannot open or load an address */
  function md(t) {
    const marks = (s) => s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^\p{L}\p{N}*])\*([^\s*_.](?:[^*]*[^\s*])?)\*(?![\p{L}\p{N}*_])/gu, '$1<i>$2</i>');
    const inline = (s) => esc(s).split(/`([^`]+)`/).map((x, i) => (i % 2 ? '<code>' + x + '</code>' : marks(x))).join('');
    /* lines that begin with | : a head only where the line under it says so; a head or a line alone is a plain line */
    const isRule = (l) => /^[\s|:-]*-[\s|:-]*$/.test(l), cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
    const table = (L) => {
      const head = L.length > 1 && isRule(L[1]), rows = L.filter((l) => !isRule(l)).map(cells).filter((r, i) => (head && !i) || r.some(Boolean));
      if (rows.length < 2) return rows.length ? '<p>' + rows[0].filter(Boolean).map(inline).join(', ') + '</p>' : '';
      return '<table>' + rows.map((r, i) => '<tr>' + r.map((x) => { const g = head && !i && rows[0].some(Boolean) ? 'th' : 'td'; return '<' + g + '>' + inline(x) + '</' + g + '>'; }).join('') + '</tr>').join('') + '</table>';
    };
    const out = []; let list = null, tag = '', tab = [];
    const shut = () => { if (list) out.push('<' + tag + '>' + list.join('') + '</' + tag + '>'); list = null; };
    for (const line of String(t).split('\n').concat('')) {
      if (/^\s*\|/.test(line)) { shut(); tab.push(line); continue; }
      if (tab.length) { out.push(table(tab)); tab = []; }
      const m = /^\s*(?:[-*•]|(\d{1,4})[.)])\s+(.*)$/.exec(line);
      if (m) { const g = m[1] ? 'ol' : 'ul'; if (g !== tag) shut(); if (!list) list = []; tag = g; list.push('<li' + (m[1] ? ' value="' + (+m[1]) + '"' : '') + '>' + inline(m[2]) + '</li>'); continue; }
      shut();
      if (line.trim()) out.push('<p>' + inline(line) + '</p>');
    }
    shut();
    return out.join('');
  }
  const more = (head, lines) => '<details class="act muted"><summary>' + head + '</summary><ul>' + lines.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul></details>';
  function entryHtml(e) {
    if (e.k === 'user') return '<div class="acq">' + esc(e.t) + '</div>';
    if (e.k === 'bot') return '<div class="aca">' + (e.t ? md(e.t) : '<p class="muted">' + esc(e.wait || 'Thinking…') + '</p>') + (e.t && e.wait ? '<p class="muted">' + esc(e.wait) + '</p>' : '') + '</div>';
    if (e.k === 'tool') {
      const undo = e.undo ? ' <button class="lnk" type="button" data-acundo>Undo</button>' : '';
      return e.lines ? more(esc(e.t) + undo, e.lines) : '<div class="act muted">' + esc(e.t) + undo + '</div>';
    }
    if (e.k === 'note') return '<div class="acn muted">' + esc(e.t) + '</div>';
    if (e.k === 'err') return '<div class="note warn" role="alert">' + esc(e.t) + '</div>';
    if ((e.k === 'card' || e.k === 'offer') && e.state !== 'open') {                   // answered: one quiet line, with what was approved behind it
      const t = esc(/[.?]$/.test(e.title) ? e.title : e.title + '.') + ' ' + esc(e.state === 'ok' ? e.done : e.no);
      return e.lines && e.lines.length && e.state === 'ok' ? more(t, e.lines) : '<div class="act muted">' + t + '</div>';
    }
    if (e.k === 'offer') return '<div class="aicard acc acoffer">' + (e.title.replace(/[?.]$/, '') === e.btn ? '' : '<b>' + esc(e.title) + '</b>') + (e.text ? '<p class="muted">' + esc(e.text) + '</p>' : '') + (e.lines && e.lines.length ? '<ul class="aclist">' + e.lines.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' : '') +
        '<div class="airow"><button class="btn acyes" type="button" data-acgo' + (busy ? ' disabled' : '') + '>' + esc(e.btn) + '</button></div></div>';
    if (e.k === 'card') return '<div class="aicard acc"><b>' + esc(e.title) + '</b>' + (e.text ? '<p class="muted">' + esc(e.text) + '</p>' : '') + (e.lines ? '<ul class="aclist">' + e.lines.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' : '') +
        '<div class="airow"><button class="btn acyes" type="button" data-acok>' + esc(e.ok) + '</button><button class="btn acno" type="button" data-acno>' + esc(e.cancel) + '</button></div></div>';
    return '';
  }
  function wireEntry(c, e, el) {
    const u = el.querySelector('[data-acundo]');
    if (u) u.onclick = async (ev) => {
      ev.preventDefault(); if (busy || !e.undo) return;
      const f = e.undo; e.undo = null; u.disabled = true;
      let t = ''; try { t = await f(); } catch (x) { console.error(x); }
      if (t === 'Undone.') { e.t = 'Undone: ' + e.t.replace(/^Set /, ''); } else e.t += '. ' + (t || 'Not undone: this is another part of the app.');
      paintEntry(c, e); save(c); refresh();
    };
    if (e.k === 'offer' && e.state === 'open') {
      const b = el.querySelector('[data-acgo]'); b.onclick = (ev) => { if (!ev.isTrusted || busy || e.state !== 'open') return; if (Date.now() - e.shown < CARD_MS) { if (e.fresh) hint(NEWWORDS); return; } take(c, e); };
      return;
    }
    if (e.k !== 'card' || e.state !== 'open') return;
    el.querySelector('[data-acok]').onclick = (ev) => {
      if (!ev.isTrusted || e.state !== 'open') return;
      if (Date.now() - e.shown < CARD_MS) return;             // the second half of a double click on the card before it
      if (TR()) TR().hush(true);
      const here = !e.at || A.place() === e.at, ok = here && !(e.onOk && e.onOk() === false);      // inside the click, so the browser may open a window of its own
      if (!ok) e.no = 'The page changed, so nothing was done.';      // the card no longer says what would happen
      answer(c, e, ok);
    };
    el.querySelector('[data-acno]').onclick = () => { if (e.state !== 'open') return; if (TR()) TR().hush(true); answer(c, e, false); };
  }
  const FOLD_LINES = 3;                                      // more lines of what was done in a row fold into one; what was set stays in sight under it, with its Undo
  function paint() {
    const log = $('acLog'); if (!log) return;
    const c = cur(); log.innerHTML = c.kind === 'blind' ? '<div class="acn muted">' + esc(SEPARATE) + '</div>' : '';
    log.dataset.kind = c.kind;
    for (let i = 0; i < c.log.length; i++) {
      let n = 0; while (c.log[i + n] && c.log[i + n].k === 'tool') n++;
      let run = c.log.slice(i, i + Math.max(1, n)), box = null; const quiet = run.filter((e) => !e.set);
      if (n > FOLD_LINES && quiet.length > 1) { box = document.createElement('details'); box.className = 'act muted'; box.innerHTML = '<summary>' + quiet.length + ' steps</summary>'; log.appendChild(box); run = quiet.concat(run.filter((e) => e.set)); }
      for (const e of run) { const d = document.createElement('div'); if (!e.id) e.id = 'ace' + (++seq); d.id = e.id; d.innerHTML = entryHtml(e); (box && !e.set ? box : log).appendChild(d); wireEntry(c, e, d); }
      i += Math.max(1, n) - 1;
    }
    scroll();
  }
  function say(c, e) { e.id = 'ace' + (++seq); c.log.push(e); if (cur() === c) paint(); refresh(); return e; }
  function unsay(c, e) { c.log = c.log.filter((x) => x !== e); const d = $(e.id); if (d) d.remove(); }
  function paintEntry(c, e) { const d = $(e.id); if (!d || cur() !== c) return; d.innerHTML = entryHtml(e); wireEntry(c, e, d); scroll(); }
  function scroll() { const log = $('acLog'); if (log && log.lastElementChild && cur().log.length) log.lastElementChild.scrollIntoView({ block: 'nearest' }); }
  /* the open card with its buttons, whatever else takes room in the panel */
  function showCard() { const b = document.querySelector('#acLog [data-acok]'); if (b) { b.closest('.aicard').scrollIntoView({ block: 'nearest' }); b.parentElement.scrollIntoView({ block: 'nearest' }); } }
  function hint(t) { const h = $('acHint'); if (h) { h.textContent = t; h.hidden = !t; } }

  /* el: the conversation; box: the part under it that stays in place (question, cost, model) */
  function mount(el, box) {
    root = el; form = box; if (!root || !form) return;
    root.innerHTML = '<div id="acLog" class="aclog" aria-live="polite"></div>' +
      '<div id="acFirst"><p class="acintro">Ask the assistant about this page, or let it set things up with you. It asks before it replaces, downloads or saves anything.</p><div class="acsugg" id="acSugg"></div></div>';
    form.innerHTML = '<div class="acred muted" id="acWait" hidden><span></span> <button class="lnk" type="button" id="acNoWait">Do not wait</button></div><div class="acred muted" id="acRed" hidden><span></span> <button class="lnk" type="button" id="acWhy">Explain</button></div>' +
      '<div class="note" id="acHint" role="status" hidden></div>' +
      '<div class="acform"><textarea class="inp" id="acIn" rows="2" maxlength="2000" placeholder="Your question" aria-label="Your question to the assistant"></textarea><button class="btn" type="button" id="acSend">Send</button></div>' +
      '<div class="acline muted"><span id="acCost"></span><button class="lnk" type="button" id="acChange" aria-expanded="false" aria-controls="aiMore">Change</button></div>';
    $('acSend').onclick = () => (busy ? stop() : ask($('acIn').value));
    $('acIn').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (busy) later(); else ask($('acIn').value); } };
    $('acNoWait').onclick = () => noWait();
    $('acIn').oninput = () => { unqueue(); noWait(true); fit(); };   // still being written: Enter again
    window.addEventListener('resize', fit);     // the panel opens, or the window changes
    $('acWhy').onclick = () => { redSeen = red().join('|'); ask('What blocks this step, and how do I fix it?'); };
    paint(); refresh();
    const main = document.querySelector('main'); if (main && window.MutationObserver) new MutationObserver(follow).observe(main, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'class'] });
  }
  /* the question box grows with its text, up to a third of the window; a longer text scrolls in it */
  function fit() {
    const t = $('acIn'); if (!t) return;
    if (!t.getClientRects().length) { t.style.height = ''; return; }          // the panel is closed: nothing to measure
    t.style.height = 'auto';
    const need = t.scrollHeight + t.offsetHeight - t.clientHeight, most = Math.max(60, Math.floor(window.innerHeight / 3));
    t.style.height = Math.min(need, most) + 'px';
    if (need <= most) t.scrollTop = 0;
  }
  /* Enter while the assistant is busy: the text stays in the box and goes when the answer is there. Stop, an error or a change of the text keeps it here */
  function later() {
    if (!$('acIn').value.trim()) return;
    queued = true; hint(busy.log.some((e) => e.k === 'card' && e.state === 'open') ? 'Answer the card first. Your text is sent after that.' : 'Your text is sent when this answer is done.');
    showCard();                                              // the line takes room from the conversation above it
  }
  function unqueue() { if (queued) { queued = false; hint(''); } }
  /* the red lines of the Checks column, as the page shows them */
  const red = () => Array.from(document.querySelectorAll('main .screen.on aside.checks .ck.fail .t > b')).map((b) => b.textContent);
  function refresh() {
    if (!root || !$('acSend')) return;
    const c = cur(), first = !c.log.length;
    if ($('acLog').dataset.kind !== c.kind) paint();
    const off = openOffer(c), at = off && $(off.id); if (at) at.hidden = !inPlace(off);      // on another step its button would do nothing; back on its own it is there again
    $('acSend').textContent = busy ? 'Stop' : 'Send';
    $('acFirst').hidden = !first;
    if (first) {
      const ex = A.examples(), sig = ex.join('|');
      if ($('acSugg').dataset.sig !== sig) {
        $('acSugg').dataset.sig = sig;
        $('acSugg').innerHTML = ex.map((t) => '<button class="btn sm" type="button" data-ask="' + esc(t) + '">' + esc(t) + '</button>').join('');
        $('acSugg').querySelectorAll('[data-ask]').forEach((b) => (b.onclick = () => ask(b.dataset.ask)));
      }
    }
    if ($('acNew')) $('acNew').hidden = first || !!busy;
    if ($('acCopy')) $('acCopy').hidden = first;
    const m = AI().ASSIST.find((x) => x.id === AI().assistModel()) || AI().ASSIST[0];
    $('acCost').textContent = AI().money(c.spent) + ' of ' + AI().money(AI().assist.cap) + ' · ' + m.name;
    const w = c.wait && !busy && !c.wait.hit; $('acWait').hidden = !w;
    if (w) $('acWait').firstElementChild.textContent = 'The assistant goes on when ' + c.wait.what + '.' + (window.innerWidth < BESIDE ? ' If this panel is in the way, close it. The assistant goes on when you open it again.' : '');
    const R = red(), show = R.length > 0 && !w && !busy && R.join('|') !== redSeen;
    $('acRed').hidden = !show;
    if (show) $('acRed').firstElementChild.textContent = R.length === 1 ? '1 thing blocks this step.' : R.length + ' things block this step.';
  }
  /* another screen, or another role: a request of the other conversation ends, its cards close, the right one shows */
  function moved() {
    if (busy && A.kind() !== busy.kind) { if (abort) abort.abort(); closeCards(busy); }
    refresh();
  }

  /* the conversation on screen as plain text: questions, answers, what was done and the cards with their outcome */
  function plainText() {
    const c = cur(), body = c.log.map((e) => {
      const more = e.lines ? e.lines.map((l) => '\n  - ' + l).join('') : '';
      if (e.k === 'user') return 'You: ' + e.t;
      if (e.k === 'bot') return e.t ? 'Assistant: ' + e.t : '';
      if (e.k === 'tool') return e.wait ? '' : '[' + e.t + ']' + more;
      if (e.k === 'card' || e.k === 'offer') return '[' + (e.k === 'offer' ? 'Button' : 'Card') + ': ' + (/[.?]$/.test(e.title) ? e.title : e.title + '.') + (e.text ? ' ' + e.text : '') + ' ' + (e.state === 'open' ? (e.k === 'offer' ? 'Not pressed yet.' : 'Not answered yet.') : e.state === 'ok' ? e.done : e.no) + ']' + more;
      return '[' + e.t + ']';
    }).filter(Boolean);
    const m = AI().ASSIST.find((x) => x.id === (c.model || AI().assistModel()));
    return ['Point Verification ' + PV.VERSION + ', ' + (c.kind === 'blind' ? 'conversation with the assistant while labelling' : 'conversation with the assistant'), (m ? m.name + ', ' : '') + AI().money(c.spent)].join('\n').concat('\n\n', body.join('\n\n'), '\n').replace(/sk-ant-[A-Za-z0-9_-]+/g, '(a key was here)');
  }
  async function copy(btn) {
    const t = plainText(); let ok = false;
    try { await navigator.clipboard.writeText(t); ok = true; } catch (e) {      // blocked, or not there: the old way
      const x = document.createElement('textarea'); x.value = t; x.style.cssText = 'position:fixed;left:-9999px'; document.body.appendChild(x); x.select(); try { ok = document.execCommand('copy'); } catch (er) { ok = false; } x.remove();
    }
    hint(ok ? '' : 'This browser does not allow copying here. Select the text of the conversation instead.');
    if (btn) { btn.textContent = ok ? 'Copied' : 'Copy'; clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = 'Copy'; }, 2000); btn.focus({ preventScroll: true }); }
    return ok;
  }

  load('project'); load('blind');
  if (TR()) TR().on(happened);
  A.onPlace(moved);
  AI().on(goOn);
  if (document.readyState === 'complete') setTimeout(arrive, 0); else window.addEventListener('load', () => setTimeout(arrive, 0));

  PV.aiChat = { mount, refresh: moved, opened, ask, stop, reset, fit, copy, plainText, busy: () => !!busy, pending: () => !!chats.project.pending || chats.project.goOn,
    _test: { get chat() { return cur(); }, chats, invalid, systemText: () => A.systemText(A.kind()), toolList: () => A.tools(A.kind()), setFold: (n, m) => { foldAt = n; if (m != null) coldAt = m; }, WARM,
      explainStep: (i) => A.explain(A.page() + '/' + ((PV._smp || PV._cmp || PV._ai).steps.indexOf(i.step) + 1), A.kind()) } };
})();
