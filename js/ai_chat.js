/* Point Verification: the assistant in the AI panel: two conversations that go with the user from page to page. AGPL-3.0-or-later

   The place of the user decides which conversation is on screen (js/assist.js): "project" or "blind" (while points are
   labelled or disagreements are resolved). Each has its own messages, texts, tools, lines on screen and slot in the
   sessionStorage of the tab; nothing is ever copied from one to the other. The key is in neither.

   What is sent: the fixed text and tools of the conversation, unchanged from its first question on, then the messages, only
   ever added at the end. What a page holds goes in tool results only. Answers go back exactly as they came. */
(function () {
  'use strict';
  const PV = (window.PV = window.PV || {});
  const $ = (id) => document.getElementById(id), esc = (s) => PV.esc(s);
  const AI = () => PV.ai, A = PV.assist;
  const MAX_TOKENS = 4000, MAX_ROUNDS = 12, EFFORT = 'low', V = 4, CARD_MS = 600;
  const SLOT = { project: 'pv1:chat:project', blind: 'pv1:chat:blind' };
  const PICTURE = 1600;                                      // tokens of one picture of at most 1000 x 1000 px, rounded up
  const CHARS = 2;                                           // characters per token, for text not counted yet: low on purpose, Greek needs about this many
  let foldAt = 60000;                                        // tokens: a longer conversation goes on without its older messages
  const LAST = 6, LAST_CHARS = 1500;                         // the exchanges that a shortened conversation keeps, as plain text
  const OLD_CHARS = 400, OLD_ALL = 8000;                     // of the older ones only what the user wrote: of each message, and of all together
  const OLD_NOTE = 'This conversation was shortened. The answers before the last ' + LAST + ' exchanges were cut; of what came before only the messages of the user are here. When the user asks about something that is not here, say so: do not say that it was never said.';
  const APP_CHARS = 240, APP_ALL = 4000;                     // and in the project conversation the app's own lines of what was set or approved: of each, and of all together
  const APP_NOTE = ' done_in_the_app lists what was set or approved, the newest last. Take numbers from there or from the page; the page may have changed since.';
  const SEPARATE = 'This is a separate conversation. While points are labelled, the assistant does not know the map or the sampling plan.';
  const MOVED = 'The user moved to a place with a conversation of its own. Nothing about that place is known here.';
  const RELOADED = 'The page changed before this ran.';

  const fresh = (kind) => ({ kind, system: null, tools: null, model: '', messages: [], log: [], spent: 0, keep: { allowNames: false, pictures: 0 }, ctx: 0, seen: 0, lastState: '', earlier: null, pending: null, goOn: false });
  const chats = { project: fresh('project'), blind: fresh('blind') };
  const cur = () => chats[A.kind()];
  const files = { project: {}, blind: {} };                  // the names find_files gave, by control; only for as long as the page is open
  let busy = null, abort = null, stopped = false, queued = false, runs = 0, seq = 0, noStore = false, root = null, form = null, redSeen = '';

  /* ---------------- the slots of the tab ---------------- */
  function save(c) {
    try {
      const log = c.log.filter((e) => (e.k !== 'card' || e.state !== 'open') && !e.wait).map((e) => ({ k: e.k, t: e.t, set: e.set, lines: e.lines, title: e.title, state: e.state, done: e.done, no: e.no }));
      sessionStorage.setItem(SLOT[c.kind], JSON.stringify({ v: V, system: c.system, tools: c.tools, model: c.model, messages: c.messages, log, spent: c.spent, keep: c.keep, ctx: c.ctx, seen: c.seen, lastState: c.lastState, earlier: c.earlier, pending: c.pending, goOn: c.goOn }));
    } catch (e) {
      try { sessionStorage.removeItem(SLOT[c.kind]); } catch (x) { /* blocked */ }      // an older state would come back with less spent
      if (!noStore) { noStore = true; say(c, { k: 'note', t: 'This browser does not keep the conversation. It ends when you leave this page.' }); }
    }
  }
  function load(kind) {
    let o = null;
    try { o = JSON.parse(sessionStorage.getItem(SLOT[kind]) || 'null'); } catch (e) { o = null; }
    if (!o || o.v !== V || !Array.isArray(o.messages) || !Array.isArray(o.log)) return;
    const c = Object.assign(chats[kind], o); delete c.v; c.kind = kind;
    /* a call that has no result: the page was left while it ran */
    const last = c.messages[c.messages.length - 1], open = last && last.role === 'assistant' ? last.content.filter((b) => b.type === 'tool_use') : [];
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
      } else if (typeof v !== 'string') return name + ' must be a string';
      return s.enum && !s.enum.includes(v) ? name + ' must be one of ' + s.enum.join(', ') : '';
    };
    return bad(tool.input_schema, input, 'the input');
  }
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  function pageText(c) { const s = A.state(c.kind); return s ? JSON.stringify(s) : null; }
  /* this conversation's side of an action (js/assist_act.js). A quiet line tells the user when the page needs a while */
  async function side(c, fn) {
    let w = null;
    const io = { keep: c.keep, files: files[c.kind], stopped: () => stopped, ask: (o) => card(c, o), wait: () => { if (!w) w = say(c, { k: 'tool', t: 'Waiting for the page…', wait: true }); } };
    try { return await fn(io); } finally { if (w) unsay(c, w); }
  }
  function acting(name) {
    return (c, i) => side(c, async (io) => {
      const r = await PV.assistAct[name](c.kind, i, io);
      try { const p = r.text && JSON.parse(r.text); if (p && p.page) c.lastState = JSON.stringify(p.page); } catch (e) { /* a plain text */ }
      return r;
    });
  }
  const RUN = {
    set_fields: acting('setFields'), press: acting('press'), find_files: acting('findFiles'), open_file: acting('openFile'), set_class_list: acting('setClassList'), read_image: acting('readImage'),
    /* a page that is at work is read when it is done: a half-made page would be read again and again */
    read_page: async (c, i) => {
      if (PV.assistAct.busy()) await side(c, (io) => PV.assistAct.settle(io));
      if (i.part === 'checks') { const s = A.checks(c.kind); return s ? { text: JSON.stringify(s), did: 'Read the checks' } : { moved: true }; }
      const t = pageText(c); if (t == null) return { moved: true };
      c.lastState = t; return { text: t, did: 'Looked at the page' };
    },
    explain: (c, i) => { const r = A.explain(i.topic, c.kind); return r.error ? r : { text: r.text, did: 'Read the help text' }; },
    go_to: async (c, i) => {
      const r = A.goTo(i.place, c.kind), did = 'Opened ' + A.titleOf(i.place);
      if (r.error) return r;
      if (r.leave) return (await card(c, { title: r.title, text: r.text, ok: 'Open', done: 'Opened.', no: 'Not opened.' })) ? { leave: r.leave, place: i.place } : { text: 'The user chose to stay on this page.' };
      if (r.ask && !(await card(c, { title: r.ask, text: r.text, ok: 'Start', done: 'Started.', no: 'Not started.', onOk: r.go }))) return { text: 'The user chose not to.' };
      const late = await side(c, (io) => PV.assistAct.settle(io)), t = pageText(c); if (t == null) return { moved: true, did };      // the page draws its step, and may read or compute something for it
      const note = [r.text, late ? PV.assistAct.LATER : ''].filter(Boolean).join(' ');
      c.lastState = t; return { text: note ? JSON.stringify({ note, page: JSON.parse(t) }) : t, did };
    }
  };
  async function runTool(c, u, bad) {
    const tool = c.tools.find((t) => t.name === u.name);
    if (bad != null) return { error: JSON.stringify({ INVALID_JSON: String(bad).slice(0, 400) }) };
    if (!tool || !RUN[u.name]) return { error: 'No tool named ' + A.clean(u.name, 40) + '.' };
    const why = invalid(tool, u.input);
    if (why) return { error: 'Invalid input: ' + why + '.' };
    try { return await RUN[u.name](c, u.input); } catch (e) { console.error(e); return { error: c.kind === 'blind' ? 'The tool failed.' : 'The tool failed: ' + A.clean((e && e.message) || e) }; }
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
    const l = c.log.filter((e) => (e.k === 'tool' && e.set) || (e.k === 'card' && e.state === 'ok' && e.done !== PV.assistAct.WINDOW))
      .map((e) => ((e.k === 'card' ? 'Approved: ' + e.title : e.t) + (e.lines ? ' ' + e.lines.join('; ') : '')).replace(/(https?:\/\/[^\s?#]+)[?#][^\s;]*/g, '$1')).map((t) => (t.length > APP_CHARS ? t.slice(0, APP_CHARS - 1) + '…' : t));
    let n = 0, i = l.length; while (i > 0 && n + l[i - 1].length <= APP_ALL) n += l[--i].length;
    return l.slice(i);
  }
  /* a long conversation starts again in its slot: the fixed texts, and in the first result as plain text its last exchanges and
     what the user wrote before them, and in the project conversation what was set and approved. What the user said is what
     was agreed; the page itself is read anew */
  function fold(c) {
    const ex = [];
    for (const e of c.log) {
      if (e.k === 'user') ex.push({ user: e.t.slice(0, LAST_CHARS), assistant: '' });
      else if (e.k === 'bot' && ex.length) { const x = ex[ex.length - 1]; x.assistant = (x.assistant + '\n' + e.t).trim().slice(0, LAST_CHARS); }
    }
    let old = ex.slice(0, -LAST).map((x) => (x.user.length > OLD_CHARS ? x.user.slice(0, OLD_CHARS) + '…' : x.user));
    const most = old.length ? Math.floor(OLD_ALL / old.length) : 0;      // too many: all of them shorter, and the short ones whole, before any is left out
    if (old.join('').length > OLD_ALL) old = old.map((t) => (t.length > most ? t.slice(0, Math.max(20, most - 1)) + '…' : t)).slice(-Math.floor(OLD_ALL / 21));
    const did = c.kind === 'project' ? doneLines(c) : [];
    Object.assign(c, { system: null, tools: null, messages: [], ctx: 0, seen: 0, lastState: '', earlier: Object.assign({ note: OLD_NOTE + (did.length ? APP_NOTE : ''), older_messages_of_the_user: old }, did.length ? { done_in_the_app: did } : {}, { last_exchanges: ex.slice(-LAST) }) });
    say(c, { k: 'note', t: 'This conversation is long: older answers are no longer sent to the assistant, your own messages are.' });
  }
  async function ask(text) {
    text = String(text || '').trim(); queued = false;
    if (busy) return;
    if (!text) { hint('Type a question first.'); return; }
    if (!AI().connected()) { hint('Connect your Anthropic API key first.'); return; }
    if (/sk-ant-[A-Za-z0-9_-]{8,}/.test(text)) { hint('This looks like an API key. Do not put it in a question.'); return; }
    const c = cur(); hint('');
    c.goOn = false;
    if (c.ctx > foldAt) fold(c);
    if (!c.system) { c.system = A.systemText(c.kind); c.tools = A.tools(c.kind); }
    const q = { text, start: c.messages.length, state: c.lastState };
    c.messages.push({ role: 'user', content: [{ type: 'text', text }] });
    /* the page changed since the assistant last saw it: the app reads it for the assistant, as a call with its result */
    const t = pageText(c);
    if (t != null && (t !== c.lastState || c.earlier)) {
      const id = 'toolu_app_' + Math.random().toString(36).slice(2, 12) + (++seq);
      c.messages.push({ role: 'assistant', content: [{ type: 'tool_use', id, name: 'read_page', input: { part: 'now' } }] },
        { role: 'user', content: [result(id, c.earlier ? JSON.stringify({ earlier_messages: c.earlier, page: JSON.parse(t) }) : t)] });
      c.lastState = t;
    }
    q.line = say(c, { k: 'user', t: text });
    if ($('acIn')) { $('acIn').value = ''; fit(); }
    await turn(c, q);
  }
  /* the rounds of one question. q: the question, which is taken back when its first round fails; null when a turn goes on
     after a change of page. A round that fails takes only itself back: what earlier rounds did has happened */
  async function turn(c, q) {
    busy = c; stopped = false; abort = new AbortController(); refresh();
    const mine = ++runs, over = () => mine !== runs;                             // the page was left (pagehide): this turn does and stores nothing more
    const takeBack = () => { if (!q) return; c.messages.length = q.start; c.lastState = q.state; if ($('acIn') && cur() === c && !$('acIn').value) { $('acIn').value = q.text; fit(); } };
    const end = (t, first) => { unqueue(); if (first) takeBack(); say(c, { k: 'err', t }); };
    const left = (first) => { unqueue(); if (first) takeBack(); say(c, { k: 'note', t: 'Stopped: you moved to another part of the app.' }); };
    let again = false;
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const first = round === 0;
        if (A.kind() !== c.kind) return left(first);
        const model = AI().assistModel(), cap = AI().assist.cap;
        const body = { model, max_tokens: MAX_TOKENS, system: [{ type: 'text', text: c.system }], tools: c.tools, tool_choice: { type: 'auto' }, messages: c.messages, output_config: { effort: EFFORT }, cache_control: { type: 'ephemeral' } };
        if (c.spent + AI().worstCost(model, nextTokens(c), MAX_TOKENS) > cap) return end('The next answer could pass your limit of ' + AI().money(cap) + '. Raise the limit under Change, or start a new conversation.', first);
        const bot = say(c, { k: 'bot', t: '' });
        const r = await AI().stream(body, { signal: abort.signal, onWait: (s, m) => { bot.wait = m + ' Retrying in ' + s + ' s…'; paintEntry(c, bot); } }, (t) => { bot.wait = ''; bot.t += t; paintEntry(c, bot); });
        if (over()) return;
        bot.wait = '';
        c.spent += r.usd || 0; c.model = model;                                      // a broken or stopped answer is billed too
        const calls = [];
        const trace = () => AI().traceAdd({ action: 'chat', model, served_model: r.served || '', effort: EFFORT, input_tokens: r.tokens.input, output_tokens: r.tokens.output, thinking_tokens: r.tokens.thinking,
          cache_read_tokens: r.tokens.cache_read, cache_write_tokens: r.tokens.cache_write, usd: r.usd, ms: r.ms, status: r.status || (r.ok ? 200 : r.kind === 'network' ? 0 : ''), stop_reason: r.stop || '', refusal_category: r.refusal || '',
          retries: r.retries || 0, request_id: r.requestId || '', question_chars: first && q ? q.text.length : 0, answer_chars: bot.t.length, error: r.ok ? '' : r.kind, tool_calls: calls });
        const drop = (t) => { trace(); unsay(c, bot); return t == null ? left(first) : end(t, first); };
        if (A.kind() !== c.kind) return drop(null);
        if (!r.ok) return drop(r.kind === 'abort' ? 'Stopped.' : errText(r));
        const content = r.message.content, uses = content.filter((b) => b.type === 'tool_use'), stop = r.stop;
        if (stop === 'schema_enforcement_failed' && !again) { again = true; trace(); unsay(c, bot); round--; continue; }   // the answer is thrown away and asked for once more
        if (stop === 'refusal') return drop('The model declined to answer this. Ask in another way.');
        const cut = stop === 'max_tokens' || stop === 'model_context_window_exceeded';
        /* calls run only when the answer ended to make them. Any other end with calls, or without text, is thrown away */
        if (stop === 'tool_use' ? !uses.length : uses.length || !bot.t.trim() || stop === 'schema_enforcement_failed') return drop(cut ? 'The answer was cut off. Ask a narrower question.' : 'No complete answer came. Ask again.');
        const bad = {};
        content.forEach((b) => { if (b._bad != null) { bad[b.id] = b._bad; delete b._bad; } });
        if (!bot.t.trim()) unsay(c, bot); else paintEntry(c, bot);
        const keep = (results) => {                                                  // a call and its result are stored together
          c.messages.push({ role: 'assistant', content }); c.seen = c.messages.length;
          c.ctx = r.tokens.input + r.tokens.cache_read + r.tokens.cache_write + r.tokens.output;
          if (results) c.messages.push({ role: 'user', content: results });
          c.earlier = null; save(c);
        };
        if (!uses.length) {
          trace(); keep(null);
          if (cut) { if (stop !== 'max_tokens') c.ctx = Math.max(c.ctx, foldAt + 1); say(c, { k: 'err', t: 'The answer was cut off. Ask a narrower question.' }); }
          return;
        }
        const results = []; let moved = false;
        for (let i = 0; i < uses.length; i++) {
          const u = uses[i];
          if (moved || stopped) { results.push(result(u.id, moved ? MOVED : 'The user pressed Stop before this ran.', true)); calls.push({ name: u.name, ok: false }); continue; }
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
        }
        trace(); keep(results);
        if (moved) return;
        if (stopped) return end('Stopped.');
      }
      say(c, { k: 'err', t: 'Stopped after ' + MAX_ROUNDS + ' steps. Ask again to go on.' });
    } finally {
      if (!over()) {
        busy = null; abort = null;
        closeCards(c); save(c);
        paint(); refresh();
        if (queued) { unqueue(); if (!stopped && cur() === c && $('acIn') && $('acIn').value.trim()) setTimeout(() => ask($('acIn').value), 0); }
      }
    }
  }
  function stop() { stopped = true; if (abort) abort.abort(); Object.values(chats).forEach(closeCards); }
  function reset() {
    if (busy) return;
    const k = A.kind(); chats[k] = fresh(k); files[k] = {};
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
      const r = A.goTo(p.place, 'project'), s = A.state('project');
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

  /* ---------------- a card that waits for the user ---------------- */
  /* its texts are written by the app. It counts only at the place where it was made, only for a real click, and not in the
     moment it appears */
  function card(c, o) {
    return new Promise((resolve) => { say(c, { k: 'card', title: o.title, text: o.text || '', lines: o.lines, ok: o.ok || 'OK', done: o.done || 'Done.', no: o.no || 'Cancelled.', onOk: o.onOk, at: A.place(), shown: Date.now(), resolve, state: 'open' }); });
  }
  function closeCards(c) { c.log.filter((e) => e.k === 'card' && e.state === 'open').forEach((e) => { e.state = 'no'; paintEntry(c, e); e.resolve(false); }); }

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
    if (e.k === 'card' && e.state !== 'open') {                   // answered: one quiet line, with what was approved behind it
      const t = esc(/[.?]$/.test(e.title) ? e.title : e.title + '.') + ' ' + esc(e.state === 'ok' ? e.done : e.no);
      return e.lines && e.state === 'ok' ? more(t, e.lines) : '<div class="act muted">' + t + '</div>';
    }
    if (e.k === 'card') return '<div class="aicard acc"><b>' + esc(e.title) + '</b>' + (e.text ? '<p class="muted">' + esc(e.text) + '</p>' : '') + (e.lines ? '<ul class="aclist">' + e.lines.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' : '') +
        '<div class="airow"><button class="btn" type="button" data-acok>' + esc(e.ok) + '</button><button class="btn" type="button" data-acno>Cancel</button></div></div>';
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
    if (e.k !== 'card' || e.state !== 'open') return;
    el.querySelector('[data-acok]').onclick = (ev) => {
      if (!ev.isTrusted || e.state !== 'open') return;
      if (Date.now() - e.shown < CARD_MS) return;             // the second half of a double click on the card before it
      const here = A.place() === e.at, ok = here && !(e.onOk && e.onOk() === false);      // inside the click, so the browser may open a window of its own
      e.state = ok ? 'ok' : 'no'; if (!ok) e.no = 'The page changed, so nothing was done.';      // the card no longer says what would happen
      paintEntry(c, e); e.resolve(ok);
    };
    el.querySelector('[data-acno]').onclick = () => { e.state = 'no'; paintEntry(c, e); e.resolve(false); };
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
    form.innerHTML = '<div class="acred muted" id="acRed" hidden><span></span> <button class="lnk" type="button" id="acWhy">Explain</button></div>' +
      '<div class="note" id="acHint" role="status" hidden></div>' +
      '<div class="acform"><textarea class="inp" id="acIn" rows="2" maxlength="2000" placeholder="Your question" aria-label="Your question to the assistant"></textarea><button class="btn" type="button" id="acSend">Send</button></div>' +
      '<div class="acline muted"><span id="acCost"></span><button class="lnk" type="button" id="acChange" aria-expanded="false" aria-controls="aiMore">Change</button></div>';
    $('acSend').onclick = () => (busy ? stop() : ask($('acIn').value));
    $('acIn').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (busy) later(); else ask($('acIn').value); } };
    $('acIn').oninput = () => { unqueue(); fit(); };   // still being written: Enter again
    window.addEventListener('resize', fit);     // the panel opens, or the window changes
    $('acWhy').onclick = () => { redSeen = red().join('|'); ask('What blocks this step, and how do I fix it?'); };
    paint(); refresh();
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
    const m = AI().ASSIST.find((x) => x.id === AI().assistModel()) || AI().ASSIST[0];
    $('acCost').textContent = AI().money(c.spent) + ' of ' + AI().money(AI().assist.cap) + ' · ' + m.name;
    const R = red(), show = R.length > 0 && !busy && R.join('|') !== redSeen;
    $('acRed').hidden = !show;
    if (show) $('acRed').firstElementChild.textContent = R.length === 1 ? '1 thing blocks this step.' : R.length + ' things block this step.';
  }
  /* another screen, or another role: a request of the other conversation ends, its cards close, the right one shows */
  function moved() {
    if (busy && A.kind() !== busy.kind) { if (abort) abort.abort(); closeCards(busy); }
    refresh();
  }

  load('project'); load('blind');
  A.onPlace(moved);
  AI().on(goOn);
  if (document.readyState === 'complete') setTimeout(arrive, 0); else window.addEventListener('load', () => setTimeout(arrive, 0));

  PV.aiChat = { mount, refresh: moved, ask, stop, reset, fit, busy: () => !!busy, pending: () => !!chats.project.pending || chats.project.goOn,
    _test: { get chat() { return cur(); }, chats, invalid, systemText: () => A.systemText(A.kind()), toolList: () => A.tools(A.kind()), setFold: (n) => { foldAt = n; },
      explainStep: (i) => A.explain(A.page() + '/' + ((PV._smp || PV._cmp || PV._ai).steps.indexOf(i.step) + 1), A.kind()) } };
})();
